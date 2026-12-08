/**
 * Monte Carlo engine: port of simulation_engine.py (independent assets) and
 * correlation_engine.py (correlated assets).
 * All internal portfolio values, returns, contributions and withdrawals are computed
 * in nominal euros; deflation to today's purchasing power happens at the boundaries.
 */
import { createNormal, createRng, isPositiveSemiDefinite, nearestCorrelationMatrix, psdFactor } from './random';
import { fitCensoredNormal } from './returns';
import { CORRELATION_ASSETS, DEFAULT_CORRELATION_MATRIX } from '../config';
import { mean, max, min, percentile, percentileSorted, std } from './stats';
import { computePortfolioTaxProfile, type PortfolioTaxProfile } from '../tax/de';
import { computeNlPortfolioCashShare } from '../tax/nl';
import { computeItalianPortfolioProfile, type ItalianPortfolioProfile } from '../tax/it/brokerage';
import { createTaxSession } from '../tax/registry';
export { taxLimitFactor } from '../tax/common/limits';
import type { Asset, SimulationRequest, SimulationResults, SummaryStats, TaxAnalysis, TaxDetails, TrajectoryPercentiles } from './types';

/**
 * Multiplier for fixed statutory tax limits (allowances, caps, brackets) at `yearFromStart` (0 = first year).
 * Returns 1 when `indexTaxLimitsToInflation` is false/omitted; otherwise compounds by `taxLimitsInflationRate ?? inflation`.
 */

interface PhaseData {
  mean: number[];
  vol: number[];
  alloc: number[];
  minR: number[];
  maxR: number[];
  ter: number[];
  /** Lower-triangular factor of the correlation matrix, or null for independent draws. */
  factor: number[][] | null;
}

function phaseData(assets: Asset[], corr: number[][] | null): PhaseData {
  const fitted = assets.map((a) => fitCensoredNormal(a.return / 100, a.volatility / 100, a.min_return / 100, a.max_return / 100));
  return {
    mean: fitted.map((a) => a.mean),
    vol: fitted.map((a) => a.sd),
    alloc: assets.map((a) => a.allocation / 100),
    minR: assets.map((a) => a.min_return / 100),
    maxR: assets.map((a) => a.max_return / 100),
    ter: assets.map((a) => a.ter / 100),
    factor: corr ? psdFactor(corr) : null,
  };
}

export function defaultCorrelationMatrix(names: string[]): number[][] {
  return names.map((a, i) =>
    names.map((b, j) => {
      if (i === j) return 1;
      const ai = CORRELATION_ASSETS.indexOf(a), bi = CORRELATION_ASSETS.indexOf(b);
      return ai >= 0 && bi >= 0 ? DEFAULT_CORRELATION_MATRIX[ai][bi] : 0;
    }),
  );
}

/** Sub-matrix for `names` taken from a full matrix ordered as `allNames`; symmetrised and made PSD. */
export function correlationSubmatrix(allNames: string[], full: number[][], names: string[]): number[][] {
  const idx = names.map((n) => allNames.indexOf(n));
  let m = idx.some((i) => i < 0)
    ? defaultCorrelationMatrix(names)
    : idx.map((i) => idx.map((j) => full[i][j]));
  m = m.map((row, i) => row.map((x, j) => (x + m[j][i]) / 2));
  return isPositiveSemiDefinite(m) ? m : nearestCorrelationMatrix(m);
}

interface SingleResult {
  shortfallYears: number;
  accumulationNominal: number;
  accumulationReal: number;
  final: number;
  avgNetWithdrawal: number;
  tax: TaxDetails;
}

export type ProgressFn = (done: number, total: number) => void;

export function runSimulation(req: SimulationRequest, onProgress?: ProgressFn): SimulationResults {
  const { params: p, accumulationAssets, retirementAssets, correlation } = req;
  if (p.taxCountry === 'de' && (p.startYear ?? 2027) < 2025) {
    throw new RangeError('German annual tax tables are supported from 2025. Select a start year of 2025 or later.');
  }
  const useCorr = !!correlation?.enabled;
  const accCorr = useCorr ? correlationSubmatrix(correlation!.assets, correlation!.matrix, accumulationAssets.map((a) => a.name)) : null;
  const retCorr = useCorr ? correlationSubmatrix(correlation!.assets, correlation!.matrix, retirementAssets.map((a) => a.name)) : null;
  const acc = phaseData(accumulationAssets, accCorr);
  const ret = phaseData(retirementAssets, retCorr);
  const accTaxProfile = computePortfolioTaxProfile(accumulationAssets);
  const retTaxProfile = computePortfolioTaxProfile(retirementAssets);
  const accCashShare = computeNlPortfolioCashShare(accumulationAssets);
  const retCashShare = computeNlPortfolioCashShare(retirementAssets);
  const itAccProfile = p.taxCountry === 'it' ? computeItalianPortfolioProfile(accumulationAssets) : undefined;
  const itRetProfile = p.taxCountry === 'it' ? computeItalianPortfolioProfile(retirementAssets) : undefined;

  const normal = createNormal(createRng(req.seed));
  const n = p.nSimulations;
  const totalYears = Math.max(0, Math.trunc(p.yearsToRetirement)) + Math.max(0, Math.trunc(p.yearsRetired));
  const out = {
    success: new Uint8Array(n),
    shortfallYears: new Uint16Array(n),
    accumulation: new Float64Array(n),
    accumulationNominal: new Float64Array(n),
    final: new Float64Array(n),
    realWithdrawal: new Float64Array(n),
  };
  // Yearly columns for t = 1..totalYears (t = 0 is deterministic initialAmount).
  // `lite` runs (used by searches over the withdrawal) skip the per-year trajectory.
  const yearlyCols: Float64Array[] | undefined = req.lite ? undefined : Array.from({ length: totalYears }, () => new Float64Array(n));
  const taxesPaid = new Float64Array(n);
  const effectiveRates = new Float64Array(n);
  const finalWithdrawals = new Float64Array(n);
  const hasContainers = !!p.taxCountry && p.taxCountry !== 'simplified';
  const brokFinals = hasContainers ? new Float64Array(n) : null;
  const pensFinals = hasContainers ? new Float64Array(n) : null;
  const brokTaxes = hasContainers ? new Float64Array(n) : null;
  const pensTaxes = hasContainers ? new Float64Array(n) : null;
  const subsidies = hasContainers ? new Float64Array(n) : null;
  const extraRefunds = hasContainers ? new Float64Array(n) : null;

  const step = Math.max(1, Math.floor(n / 100));
  for (let s = 0; s < n; s++) {
    if (onProgress && s % step === 0) onProgress(s, n);
    const r = simulateOne(p, acc, ret, normal, accTaxProfile, retTaxProfile, accCashShare, retCashShare, itAccProfile, itRetProfile, yearlyCols, s);
    out.success[s] = r.shortfallYears === 0 ? 1 : 0;
    out.shortfallYears[s] = r.shortfallYears;
    out.accumulation[s] = r.accumulationReal;
    out.accumulationNominal[s] = r.accumulationNominal;
    out.final[s] = r.final;
    out.realWithdrawal[s] = r.avgNetWithdrawal;
    taxesPaid[s] = r.tax.totalTaxesPaid;
    effectiveRates[s] = r.tax.totalWithdrawals > 0 ? (r.tax.totalTaxesPaid / r.tax.totalWithdrawals) * 100 : 0;
    finalWithdrawals[s] = r.tax.finalWithdrawal;
    if (brokFinals && pensFinals && brokTaxes && pensTaxes && subsidies && extraRefunds) {
      brokFinals[s] = r.tax.brokerageFinalValue ?? 0;
      pensFinals[s] = r.tax.pensionFinalValue ?? 0;
      brokTaxes[s] = r.tax.brokerageTaxesPaid ?? 0;
      pensTaxes[s] = r.tax.pensionTaxesPaid ?? 0;
      subsidies[s] = r.tax.stateSubsidiesReceived ?? 0;
      extraRefunds[s] = r.tax.extraTaxRefundsReceived ?? 0;
    }
  }
  onProgress?.(n, n);

  const trajectory: TrajectoryPercentiles = {
    p10: new Float64Array(totalYears + 1),
    p25: new Float64Array(totalYears + 1),
    p50: new Float64Array(totalYears + 1),
    p75: new Float64Array(totalYears + 1),
    p90: new Float64Array(totalYears + 1),
  };
  trajectory.p10[0] = trajectory.p25[0] = trajectory.p50[0] = trajectory.p75[0] = trajectory.p90[0] = p.initialAmount;
  for (let y = 0; yearlyCols && y < totalYears; y++) {
    const col = yearlyCols[y];
    col.sort();
    trajectory.p10[y + 1] = percentileSorted(col, 10);
    trajectory.p25[y + 1] = percentileSorted(col, 25);
    trajectory.p50[y + 1] = percentileSorted(col, 50);
    trajectory.p75[y + 1] = percentileSorted(col, 75);
    trajectory.p90[y + 1] = percentileSorted(col, 90);
  }

  const taxAnalysis: TaxAnalysis = {
    totalTaxes: summary(taxesPaid),
    effectiveTaxRate: summary(effectiveRates),
    avgFinalWithdrawal: mean(finalWithdrawals),
    containers:
      brokFinals && pensFinals && brokTaxes && pensTaxes && subsidies && extraRefunds && n > 0
        ? {
            brokerageFinalMean: mean(brokFinals),
            brokerageFinalMedian: percentile(brokFinals, 50),
            pensionFinalMean: mean(pensFinals),
            pensionFinalMedian: percentile(pensFinals, 50),
            brokerageTaxesMean: mean(brokTaxes),
            pensionTaxesMean: mean(pensTaxes),
            stateSubsidiesMean: mean(subsidies),
            extraTaxRefundsMean: mean(extraRefunds),
            brokerageTaxesMedian: percentile(brokTaxes, 50),
            pensionTaxesMedian: percentile(pensTaxes, 50),
            stateSubsidiesMedian: percentile(subsidies, 50),
            extraTaxRefundsMedian: percentile(extraRefunds, 50),
          }
        : undefined,
  };
  return { ...out, taxAnalysis, correlationUsed: useCorr, trajectory };
}

function summary(v: Float64Array): SummaryStats {
  return { mean: mean(v), median: percentile(v, 50), min: min(v), max: max(v), std: std(v) };
}

/** Weighted portfolio return for one year: capped asset returns minus TER. */
function yearReturn(d: PhaseData, normal: () => number, z: number[], corr: number[]): number {
  const k = d.mean.length;
  for (let i = 0; i < k; i++) z[i] = normal();
  if (d.factor) {
    for (let i = 0; i < k; i++) {
      let s = 0;
      const row = d.factor[i];
      // Full product: Cholesky factors are zero above the diagonal, eigen factors are dense.
      for (let j = 0; j < k; j++) s += row[j] * z[j];
      corr[i] = s;
    }
  } else {
    for (let i = 0; i < k; i++) corr[i] = z[i];
  }
  let total = 0;
  for (let i = 0; i < k; i++) {
    const raw = d.mean[i] + d.vol[i] * corr[i];
    const capped = Math.max(Math.min(raw, d.maxR[i]), d.minR[i]);
    total += (capped - d.ter[i]) * d.alloc[i];
    corr[i] = capped - d.ter[i];
  }
  return total;
}

function simulateOne(
  p: SimulationRequest['params'],
  acc: PhaseData,
  ret: PhaseData,
  normal: () => number,
  accTaxProfile: PortfolioTaxProfile,
  retTaxProfile: PortfolioTaxProfile,
  accCashShare = 0,
  retCashShare = 0,
  itAccProfile?: ItalianPortfolioProfile,
  itRetProfile?: ItalianPortfolioProfile,
  yearlyCols?: Float64Array[],
  simIndex = 0,
): SingleResult {
  const inflation = p.inflation / 100;
  const yearsAcc = Math.trunc(p.yearsToRetirement);
  const yearsRet = Math.trunc(p.yearsRetired);
  const tax = createTaxSession(p, accTaxProfile, retTaxProfile, accCashShare, retCashShare, itAccProfile, itRetProfile);
  const zA = new Array<number>(acc.mean.length), cA = new Array<number>(acc.mean.length);
  const zR = new Array<number>(ret.mean.length), cR = new Array<number>(ret.mean.length);

  if (p.initialAmount > 0) tax.addInitialAmount(p.initialAmount);
  let contribution = p.annualContribution;

  // Accumulation: returns → annual taxes → end-of-year contribution.
  for (let y = 0; y < yearsAcc; y++) {
    tax.onAccumulationYear(yearReturn(acc, normal, zA, cA), contribution, y, cA);
    if (yearlyCols) yearlyCols[y][simIndex] = Math.max(0, tax.portfolioValue);
    if (p.adjustContributionInflation) contribution *= 1 + inflation;
  }

  const accumulationNominal = tax.portfolioValue;
  const accumulationReal = accumulationNominal / (1 + inflation) ** p.yearsToRetirement;

  let totalNet = 0;
  let withdrawals = 0;
  let taxSum = 0;
  let lastNetWithdrawal = 0;
  let shortfallYears = 0;
  let drawnYears = 0;
  for (let y = 0; y < yearsRet; y++) {
    const taxBeforeYear = tax.totalTaxesPaid;
    const nominal = yearReturn(ret, normal, zR, cR);
    drawnYears = y + 1;
    const value = tax.applyRetirementReturn(nominal, y, cR);
    if (value <= 0 && !tax.hasLifetimeIncome) {
      taxSum += tax.totalTaxesPaid - taxBeforeYear;
      if (p.withdrawal > 0) shortfallYears += yearsRet - y;
      break;
    }

    const deflator = (1 + inflation) ** (p.yearsToRetirement + y);
    const amount = p.useRealWithdrawal ? p.withdrawal * deflator : p.withdrawal;
    const w = tax.withdraw(amount, y);
    // The historical simplified regime accepts a gross target; country regimes accept net.
    const delivered = (p.taxCountry ?? 'simplified') === 'simplified' ? w.grossWithdrawal : w.netWithdrawal;
    if (delivered + 0.01 < amount) shortfallYears++;
    totalNet += p.useRealWithdrawal ? w.netWithdrawal / deflator : w.netWithdrawal;
    taxSum += tax.totalTaxesPaid - taxBeforeYear;
    if (w.grossWithdrawal > 0) withdrawals++;
    if (y === yearsRet - 1) lastNetWithdrawal = w.netWithdrawal;
    if (yearlyCols) yearlyCols[yearsAcc + y][simIndex] = Math.max(0, tax.portfolioValue);
    // An empty portfolio ends the plan, unless a lifelong annuity keeps paying in the following years.
    if (tax.portfolioValue <= 0 && !tax.hasLifetimeIncome) {
      if (p.withdrawal > 0) shortfallYears += yearsRet - y - 1;
      break;
    }
  }
  // Draw the returns of the years a depleted plan skips, so every scenario consumes the same random numbers
  // whatever the withdrawal: scenario k then faces the same markets in every run with the same seed.
  for (let y = drawnYears; y < yearsRet; y++) yearReturn(ret, normal, zR, cR);

  return {
    shortfallYears,
    accumulationNominal,
    accumulationReal,
    final: tax.portfolioValue,
    avgNetWithdrawal: yearsRet > 0 ? totalNet / yearsRet : 0,
    tax: {
      totalContributions: tax.totalContributions,
      totalWithdrawals: tax.totalWithdrawals,
      totalTaxesPaid: tax.totalTaxesPaid,
      totalCapitalGainsRealized: tax.totalCapitalGainsRealized,
      averageAnnualTax: yearsRet > 0 ? taxSum / yearsRet : 0,
      totalYearsWithWithdrawals: withdrawals,
      finalWithdrawal: lastNetWithdrawal,
      brokerageFinalValue: tax.brokerageFinalValue,
      pensionFinalValue: tax.pensionFinalValue,
      brokerageTaxesPaid: tax.brokerageTaxesPaid,
      pensionTaxesPaid: tax.pensionTaxesPaid,
      stateSubsidiesReceived: tax.stateSubsidiesReceived,
      extraTaxRefundsReceived: tax.extraTaxRefundsReceived,
    },
  };
}
