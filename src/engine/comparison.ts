/**
 * Multi-portfolio comparison engine.
 *
 * All candidate allocations are aligned onto the same ordered union of active assets and
 * evaluated with the exact same RNG seed (`Common Random Numbers`), so every allocation
 * faces identical asset returns in every year of every Monte Carlo scenario.
 */
import { CORRELATION_ASSETS } from '../config';
import { runSimulation } from './simulation';
import { cagr, conditionalVaR, percentile, percentileStats, probabilityBelow, totalDeposited, totalDepositedReal, valueAtRisk, type PercentileStats } from './stats';
import { sustainableWithdrawals } from './sustainable';
import type { Asset, CorrelationSettings, SimulationParams, TrajectoryPercentiles } from './types';

export interface ComparisonCandidate {
  id: string;
  label: string;
  accumulationAssets: Asset[];
  retirementAssets: Asset[];
}

export interface ComparisonRequest {
  params: SimulationParams;
  candidates: ComparisonCandidate[];
  correlation: CorrelationSettings | null;
  seed?: number;
  /** Compute p10 and p50 sustainable monthly withdrawals per candidate when yearsRetired > 0 (default true). */
  includeSustainable?: boolean;
  /** Scenarios used for the sustainable withdrawal search per candidate (default 400). */
  sustainableScenarios?: number;
}

export interface ComparisonItemResult {
  id: string;
  label: string;
  twoPhase: boolean;
  successRate: number;
  failedCount: number;
  medianShortfallWhenFailed: number;
  accumulationNominal: PercentileStats;
  accumulationReal: PercentileStats;
  finalNominal: PercentileStats;
  finalReal: PercentileStats;
  cagrAccMedian: number;
  cagrAccRealMedian: number;
  var5AccNominal: number;
  cvar5AccNominal: number;
  var5AccReal: number;
  cvar5AccReal: number;
  lossProbAcc: number;
  medianTotalTaxes: number;
  medianEffectiveTaxRate: number;
  medianNetWithdrawal: number;
  /** Annual sustainable withdrawal funded in 90% of scenarios (10th percentile), if computed. */
  sustainableAnnualP10?: number;
  /** Annual sustainable withdrawal funded in 50% of scenarios (median), if computed. */
  sustainableAnnualP50?: number;
  trajectory: TrajectoryPercentiles;
}

export interface ComparisonResults {
  items: ComparisonItemResult[];
  params: SimulationParams;
  totalDeposited: number;
  totalDepositedReal: number;
  correlationUsed: boolean;
  seed: number;
}

export type ComparisonProgressFn = (done: number, total: number, candidateIndex: number, candidateCount: number) => void;

function orderedUnionNames(candidates: ComparisonCandidate[]): string[] {
  const active = new Set<string>();
  for (const c of candidates) {
    for (const a of c.accumulationAssets) if (a.allocation > 0) active.add(a.name);
    for (const a of c.retirementAssets) if (a.allocation > 0) active.add(a.name);
  }
  const ordered = CORRELATION_ASSETS.filter((n) => active.has(n));
  for (const n of active) {
    if (!ordered.includes(n)) ordered.push(n);
  }
  return ordered;
}

/** Pads and orders an asset list to `names` using fallback characteristics from `referencePool` so RNG streams align. */
function alignAssetList(assets: Asset[], names: string[], referencePool: Map<string, Asset>): Asset[] {
  const byName = new Map(assets.map((a) => [a.name, a]));
  return names.map((name) => {
    const found = byName.get(name);
    if (found) return { ...found };
    const ref = referencePool.get(name);
    return ref
      ? { ...ref, allocation: 0 }
      : { name, allocation: 0, ter: 0, return: 0, volatility: 0, min_return: 0, max_return: 0 };
  });
}

function isTwoPhaseCandidate(acc: Asset[], ret: Asset[]): boolean {
  const mapA = new Map(acc.filter((a) => a.allocation > 0).map((a) => [a.name, a]));
  const activeR = ret.filter((a) => a.allocation > 0);
  if (mapA.size !== activeR.length) return true;
  for (const r of activeR) {
    const a = mapA.get(r.name);
    if (!a || Math.abs(a.allocation - r.allocation) > 0.01 || a.italianTaxTreatment !== r.italianTaxTreatment || a.germanTaxTreatment !== r.germanTaxTreatment) {
      return true;
    }
  }
  return false;
}

/**
 * Aligns all candidates onto the same ordered asset universe so Common Random Numbers (CRN)
 * gives identical asset-by-asset market returns in every scenario and year.
 */
export function alignCandidatesForComparison(candidates: ComparisonCandidate[]): ComparisonCandidate[] {
  const names = orderedUnionNames(candidates);
  const pool = new Map<string, Asset>();
  for (const c of candidates) {
    for (const a of [...c.accumulationAssets, ...c.retirementAssets]) {
      if (!pool.has(a.name)) pool.set(a.name, a);
    }
  }
  return candidates.map((c) => ({
    ...c,
    accumulationAssets: alignAssetList(c.accumulationAssets, names, pool),
    retirementAssets: alignAssetList(c.retirementAssets, names, pool),
  }));
}

export function runPortfolioComparison(req: ComparisonRequest, onProgress?: ComparisonProgressFn): ComparisonResults {
  const { params: p, correlation } = req;
  const seed = req.seed ?? ((Math.random() * 2 ** 32) >>> 0);
  const aligned = alignCandidatesForComparison(req.candidates);
  const count = aligned.length;
  const wantSustainable = (req.includeSustainable ?? true) && Math.trunc(p.yearsRetired) > 0;
  const sustainScenarios = req.sustainableScenarios ?? 400;

  const simStepsPerCandidate = p.nSimulations;
  const sustainStepsPerCandidate = wantSustainable ? Math.round(p.nSimulations * 0.25) : 0;
  const stepsPerCandidate = simStepsPerCandidate + sustainStepsPerCandidate;
  const totalSteps = Math.max(1, count * stepsPerCandidate);

  const deposited = totalDeposited(p.initialAmount, p.annualContribution, p.yearsToRetirement, p.adjustContributionInflation, p.inflation);
  const depositedReal = totalDepositedReal(p.initialAmount, p.annualContribution, p.yearsToRetirement, p.adjustContributionInflation, p.inflation);
  const inflation = p.inflation / 100;
  const finalDeflator = (1 + inflation) ** (p.yearsToRetirement + p.yearsRetired);

  const items: ComparisonItemResult[] = [];

  for (let idx = 0; idx < count; idx++) {
    const cand = aligned[idx];
    const baseDone = idx * stepsPerCandidate;
    const simReq = {
      params: p,
      accumulationAssets: cand.accumulationAssets,
      retirementAssets: cand.retirementAssets,
      correlation,
      seed,
    };

    const r = runSimulation(simReq, (done) => {
      onProgress?.(baseDone + done, totalSteps, idx, count);
    });

    let successes = 0;
    const shortfalls: number[] = [];
    const finalReal = new Float64Array(r.final.length);
    for (let i = 0; i < r.final.length; i++) {
      successes += r.success[i];
      const sf = r.shortfallYears[i] ?? 0;
      if (sf > 0) shortfalls.push(sf);
      finalReal[i] = r.final[i] / finalDeflator;
    }

    const accNom = percentileStats(r.accumulationNominal);
    const accReal = percentileStats(r.accumulation);
    const finNom = percentileStats(r.final);
    const finReal = percentileStats(finalReal);

    let sustainableAnnualP10: number | undefined;
    let sustainableAnnualP50: number | undefined;
    if (wantSustainable) {
      const sust = sustainableWithdrawals(simReq, {
        percentiles: [10, 50],
        maxSimulations: sustainScenarios,
        onProgress: (sd, st) => {
          onProgress?.(baseDone + simStepsPerCandidate + Math.round((sd / Math.max(1, st)) * sustainStepsPerCandidate), totalSteps, idx, count);
        },
      });
      sustainableAnnualP10 = sust.values.find((v) => v.percentile === 10)?.annual;
      sustainableAnnualP50 = sust.values.find((v) => v.percentile === 50)?.annual;
    }

    items.push({
      id: cand.id,
      label: cand.label,
      twoPhase: isTwoPhaseCandidate(req.candidates[idx].accumulationAssets, req.candidates[idx].retirementAssets),
      successRate: r.final.length > 0 ? (successes / r.final.length) * 100 : 0,
      failedCount: shortfalls.length,
      medianShortfallWhenFailed: shortfalls.length > 0 ? percentile(shortfalls, 50) : 0,
      accumulationNominal: accNom,
      accumulationReal: accReal,
      finalNominal: finNom,
      finalReal: finReal,
      cagrAccMedian: p.yearsToRetirement > 0 && deposited > 0 ? cagr(accNom.median, deposited, p.yearsToRetirement) : 0,
      cagrAccRealMedian: p.yearsToRetirement > 0 && depositedReal > 0 ? cagr(accReal.median, depositedReal, p.yearsToRetirement) : 0,
      var5AccNominal: valueAtRisk(r.accumulationNominal),
      cvar5AccNominal: conditionalVaR(r.accumulationNominal),
      var5AccReal: valueAtRisk(r.accumulation),
      cvar5AccReal: conditionalVaR(r.accumulation),
      lossProbAcc: deposited > 0 ? probabilityBelow(r.accumulationNominal, deposited) : 0,
      medianTotalTaxes: r.taxAnalysis.totalTaxes.median,
      medianEffectiveTaxRate: r.taxAnalysis.effectiveTaxRate.median,
      medianNetWithdrawal: percentile(r.realWithdrawal, 50),
      sustainableAnnualP10,
      sustainableAnnualP50,
      trajectory: r.trajectory,
    });
  }

  onProgress?.(totalSteps, totalSteps, count, count);
  return {
    items,
    params: p,
    totalDeposited: deposited,
    totalDepositedReal: depositedReal,
    correlationUsed: !!correlation?.enabled,
    seed,
  };
}
