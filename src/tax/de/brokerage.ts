import type { WithdrawalResult } from '../../engine/taxEngine';
import type { Asset } from '../../engine/types';
import deParams from '../params/de.json';
import type { FilingStatus, KirchensteuerRate } from '../types';
import { GermanCapitalIncomeLedger } from './ledger';

export interface AssetTaxRule { rate: number; isFund: boolean }
export interface PortfolioTaxAsset extends AssetTaxRule {
  name: string; weight: number; returnIndex: number;
  treatment: NonNullable<Asset['germanTaxTreatment']>; distributionYield: number;
}
export interface PortfolioTaxProfile {
  weightedTeilfreistellung: number; fundShare: number; fundTeilfreistellung: number;
  positions?: readonly PortfolioTaxAsset[];
}
export interface VorabpauschaleResult {
  basisertrag: number; actualGain: number; grossVorabpauschale: number;
  afterTeilfreistellung: number; allowanceUsed: number; taxableVorabpauschale: number; taxOwed: number;
}

export function abgeltungsteuerCombinedRate(church: KirchensteuerRate = 'none'): number {
  const s = deParams.brokerage.abgeltungsteuerRate.value;
  const k = church === 'none' ? 0 : deParams.brokerage.kirchensteuerRates[church];
  return s / (1 + s * k) * (1 + deParams.brokerage.solidaritaetszuschlagRate.value + k);
}
export function sparerPauschbetragForYear(status: FilingStatus = 'single', factor = 1): number {
  return deParams.brokerage.sparerPauschbetrag[status] * factor;
}
export function basiszinsForYear(year: number, override?: number): number {
  if (override !== undefined) return override;
  const table = deParams.brokerage.basiszinsByYear;
  return (table.years as Record<string, { value: number }>)[year]?.value ?? table.default.value;
}

const FUND_RATES = deParams.brokerage.fundExemptions.rates;
export function computePortfolioTaxProfile(assets: Asset[], overrides?: Record<string, Partial<AssetTaxRule>>): PortfolioTaxProfile {
  const defaults = deParams.brokerage.teilfreistellungByAsset as Record<string, AssetTaxRule | undefined>;
  const positions: PortfolioTaxAsset[] = [];
  const total = assets.reduce((s, a) => s + Math.max(0, a.allocation), 0);
  let tf = 0, funds = 0, fundTF = 0;
  assets.forEach((a, returnIndex) => {
    if (a.allocation <= 0 || total <= 0) return;
    const d = defaults[a.name];
    const treatment = a.germanTaxTreatment ?? (a.name === 'Cash' ? 'cash'
      : d?.isFund === false ? 'security' : (d?.rate ?? 0) >= .3 ? 'equityFund' : 'bondFund');
    const explicitRate = treatment in FUND_RATES ? FUND_RATES[treatment as keyof typeof FUND_RATES] : 0;
    const rate = overrides?.[a.name]?.rate ?? explicitRate;
    const isFund = overrides?.[a.name]?.isFund ?? treatment in FUND_RATES;
    const weight = a.allocation / total;
    positions.push({ name: a.name, returnIndex, treatment, weight, rate, isFund, distributionYield: Math.max(0, a.distributionYield ?? 0) / 100 });
    tf += weight * rate;
    if (isFund) { funds += weight; fundTF += weight * rate; }
  });
  return { weightedTeilfreistellung: tf, fundShare: funds, fundTeilfreistellung: funds > 0 ? fundTF / funds : 0, positions };
}

/** Pure §18 computation; distributions are part of total return, acquisition month is 1..12. */
export function computeVorabpauschale(
  start: number, end: number, basiszins: number, fundShare: number, exemption: number,
  allowance: number, rate: number, distributions = 0, acquisitionMonth = 1,
): VorabpauschaleResult {
  const share = Math.max(0, Math.min(1, fundShare));
  const basisertrag = Math.max(0, start * share * basiszins * deParams.brokerage.basisertragFactor.value);
  const actualGain = (end - start) * share + distributions;
  const gross = Math.max(0, Math.min(basisertrag, actualGain) - distributions)
    * (13 - Math.max(1, Math.min(12, acquisitionMonth))) / 12;
  const afterTF = gross * (1 - Math.max(0, Math.min(1, exemption)));
  const used = Math.min(Math.max(0, allowance), afterTF);
  return { basisertrag, actualGain, grossVorabpauschale: gross, afterTeilfreistellung: afterTF,
    allowanceUsed: used, taxableVorabpauschale: afterTF - used, taxOwed: (afterTF - used) * rate };
}

const EMPTY: WithdrawalResult = { grossWithdrawal: 0, netWithdrawal: 0, capitalGains: 0, taxesOwed: 0, costBasisSold: 0 };
interface Position {
  targetWeight: number;
  key: string; rule: PortfolioTaxAsset; value: number; count: number; head: number;
  values: Float64Array; bases: Float64Array; vorab: Float64Array; pending: Float64Array;
  years: Float64Array; months: Float64Array; vpPerEndEuro: number;
}
export interface GermanBrokerageOptions {
  kirchensteuer?: KirchensteuerRate; filingStatus?: FilingStatus; useFifo?: boolean;
  capacity?: number; profile?: PortfolioTaxProfile;
  calendarYear?: number;
  accumulationMarginalRate?: number;
}

/** FIFO per legal instrument, one shared annual assessment, cash-funded tax payments. */
export class GermanBrokerageContainer {
  readonly combinedTaxRate: number;
  readonly filingStatus: FilingStatus;
  readonly useFifo: boolean;
  private readonly ledger: GermanCapitalIncomeLedger;
  private readonly capacity: number;
  private positions: Position[] = [];
  private profile: PortfolioTaxProfile;
  private cash = 0;
  private calendarYear = 2026;
  private eventMonth = 1;
  private accrued = false;
  private lastBasis = 0;
  private lastGain = 0;
  private lastPrivate = 0;
  private lastEconomicGain = 0;
  private lastGrossVorab = 0;
  private lastAfterTF = 0;
  totalContributions = 0;
  totalWithdrawals = 0;
  totalTaxesPaid = 0;
  totalCapitalGainsRealized = 0;

  constructor(opts: GermanBrokerageOptions = {}) {
    this.calendarYear = opts.calendarYear ?? 2026;
    const church = opts.kirchensteuer ?? 'none';
    this.combinedTaxRate = abgeltungsteuerCombinedRate(church);
    this.filingStatus = opts.filingStatus ?? 'single';
    this.useFifo = opts.useFifo ?? true;
    this.capacity = opts.capacity ?? 128;
    this.ledger = new GermanCapitalIncomeLedger(this.combinedTaxRate, this.filingStatus, church, opts.accumulationMarginalRate ?? 0);
    this.profile = opts.profile ?? { weightedTeilfreistellung: .3, fundShare: 1, fundTeilfreistellung: .3 };
    this.ensurePositions(this.profile);
  }

  private rules(profile: PortfolioTaxProfile): readonly PortfolioTaxAsset[] {
    return profile.positions ?? [{
      name: '__portfolio', weight: 1, returnIndex: 0, rate: profile.weightedTeilfreistellung,
      isFund: profile.fundShare > 0, treatment: profile.fundShare > 0 ? 'equityFund' : 'security', distributionYield: 0,
    }];
  }
  private ensurePositions(profile: PortfolioTaxProfile): void {
    for (const rule of this.rules(profile)) {
      const key = rule.name + ':' + rule.treatment;
      const existing = this.positions.find(p => p.key === key);
      if (existing) { existing.rule = rule; existing.targetWeight = rule.weight; continue; }
      // Compatibility for the standalone aggregate-container API before its first return.
      const initial = this.positions.length === 1 && this.positions[0].rule.name === '__portfolio' && !this.accrued;
      if (initial && !profile.positions) { this.positions[0].rule = rule; this.positions[0].key = key; this.positions[0].targetWeight = rule.weight; continue; }
      this.positions.push({ key, rule, targetWeight: rule.weight, value: 0, count: 0, head: 0,
        values: new Float64Array(this.capacity), bases: new Float64Array(this.capacity),
        vorab: new Float64Array(this.capacity), pending: new Float64Array(this.capacity),
        years: new Float64Array(this.capacity), months: new Float64Array(this.capacity), vpPerEndEuro: 0 });
    }
  }
  private weight(position: Position, profile = this.profile): number {
    if (profile === this.profile) return position.targetWeight;
    return this.rules(profile).find(r => r.name + ':' + r.treatment === position.key)?.weight ?? 0;
  }
  get portfolioValue(): number {
    let value = this.cash;
    for (let i = 0; i < this.positions.length; i++) value += this.positions[i].value;
    return value;
  }
  get costBasis(): number {
    let n = this.cash;
    for (const p of this.positions) for (let i = p.head; i < p.count; i++) n += p.bases[i];
    return n;
  }
  get accumulatedVorabpauschale(): number {
    let n = 0;
    for (const p of this.positions) for (let i = p.head; i < p.count; i++) n += p.vorab[i];
    return n;
  }
  get pendingVorabpauschale(): number {
    let n = 0;
    for (const p of this.positions) for (let i = p.head; i < p.count; i++) n += p.pending[i];
    return n;
  }
  get allowanceRemaining(): number { return this.ledger.allowanceRemaining; }
  get lossCarryforward(): number { return this.ledger.lossCarryforward; }

  startNewTaxYear(factor = 1, calendarYear = this.calendarYear + 1, otherIncome?: number): void {
    this.calendarYear = calendarYear;
    this.eventMonth = 1;
    this.accrued = false;
    this.ledger.startYear(factor, calendarYear, otherIncome);
    let taxable = 0;
    for (const p of this.positions) {
      p.vpPerEndEuro = 0;
      for (let i = p.head; i < p.count; i++) {
        p.vorab[i] += p.pending[i];
        taxable += p.pending[i] * (1 - p.rule.rate);
        p.pending[i] = 0;
      }
    }
    this.payTax(this.ledger.record(taxable));
  }
  setOtherIncome(income: number): void { this.payTax(this.ledger.setOtherIncome(income)); }
  consumeAllowance(amount: number): number {
    const used = Math.min(Math.max(0, amount), this.allowanceRemaining);
    this.payTax(this.ledger.record(used));
    return used;
  }

  private buy(p: Position, amount: number, month: number): void {
    if (amount <= 1e-9) return;
    if (p.count >= p.values.length) {
      for (const key of ['values', 'bases', 'vorab', 'pending', 'years', 'months'] as const) {
        const next = new Float64Array(p[key].length * 2);
        next.set(p[key]); p[key] = next;
      }
    }
    const i = p.count++;
    p.values[i] = p.bases[i] = amount;
    p.years[i] = this.calendarYear;
    p.months[i] = month;
    p.pending[i] = month === 12 ? amount * p.vpPerEndEuro / 12 : 0;
    p.value += amount;
  }
  addContribution(amount: number, external = true, month = this.accrued ? 12 : 1): void {
    if (amount <= 0) return;
    if (external) this.totalContributions += amount;
    for (const p of this.positions) this.buy(p, amount * this.weight(p), month);
  }

  private sell(p: Position, gross: number): void {
    let rem = Math.min(gross, p.value);
    const proportional = p.value > 0 ? rem / p.value : 0;
    for (let i = p.head; i < p.count && rem > 1e-9; i++) {
      const v = p.values[i];
      if (v <= 0) continue;
      const take = this.useFifo ? Math.min(v, rem) : v * proportional;
      const fraction = take / v;
      const basis = p.bases[i] * fraction;
      const raw = take - basis - p.vorab[i] * fraction;
      this.lastBasis += basis;
      this.lastEconomicGain += take - basis;
      if (p.rule.treatment === 'goldDelivery') {
        // Annual events occur at year end; December acquisitions represent the beginning of December.
        const heldMonths = (this.calendarYear - p.years[i]) * 12 + this.eventMonth - p.months[i];
        if (heldMonths <= deParams.brokerage.privateSales.holdingPeriodYears * 12) this.lastPrivate += take - basis;
      } else this.lastGain += raw * (1 - p.rule.rate);
      p.values[i] -= take;
      p.bases[i] -= basis;
      p.vorab[i] *= 1 - fraction;
      p.pending[i] *= 1 - fraction;
      p.value -= take;
      rem -= take;
      if (p.values[i] < 1e-8 && i === p.head) p.head++;
    }
    p.value = Math.max(0, p.value);
  }
  private resetSale(): void { this.lastBasis = this.lastGain = this.lastPrivate = this.lastEconomicGain = 0; }

  /** Tax funding sells actual units; it never treats a tax payment as a fall in fund NAV. */
  private payTax(delta: number): void {
    this.totalTaxesPaid += delta;
    this.cash -= delta;
    let taxRateEstimate = 0;
    for (let attempt = 0; this.cash < -1e-10 && attempt < 40; attempt++) {
      const invested = this.positions.reduce((sum, p) => sum + p.value, 0);
      if (invested <= 1e-9) break;
      const rawGross = taxRateEstimate > 0 ? -this.cash / (1 - taxRateEstimate) : -this.cash;
      const gross = Math.min(invested, rawGross);
      this.resetSale();
      for (const p of this.positions) this.sell(p, gross * p.value / invested);
      this.cash += gross;
      const extraTax = this.ledger.record(this.lastGain, this.lastPrivate);
      this.totalCapitalGainsRealized += Math.max(0, this.lastEconomicGain);
      this.totalTaxesPaid += extraTax;
      this.cash -= extraTax;
      taxRateEstimate = gross > 1e-9 && extraTax > 0 ? Math.min(0.49, extraTax / gross) : 0;
    }
    if (Math.abs(this.cash) < 1e-10) this.cash = 0;
  }
  private reinvestCash(): void {
    if (this.cash <= 1e-8) return;
    const cash = this.cash;
    this.cash = 0;
    this.addContribution(cash, false);
  }

  rebalanceTo(profile: PortfolioTaxProfile): void {
    if (profile !== this.profile) {
      for (const p of this.positions) p.targetWeight = 0;
      this.ensurePositions(profile);
      this.profile = profile;
    }
    if (this.positions.length === 1 && this.positions[0].targetWeight === 1) {
      if (this.cash > 1e-8) { this.buy(this.positions[0], this.cash, this.accrued ? 12 : 1); this.cash = 0; }
      return;
    }
    // Tax on sales changes target values; converge before buying any replacement units.
    for (let attempt = 0; attempt < 12; attempt++) {
      const total = this.portfolioValue;
      this.resetSale();
      let sold = 0;
      for (const p of this.positions) {
        const amount = Math.max(0, p.value - total * this.weight(p));
        if (amount > .001) { this.sell(p, amount); sold += amount; }
      }
      if (sold <= .001) break;
      this.totalCapitalGainsRealized += Math.max(0, this.lastEconomicGain);
      this.cash += sold;
      this.payTax(this.ledger.record(this.lastGain, this.lastPrivate));
    }
    const total = this.portfolioValue;
    for (const p of this.positions) {
      const amount = Math.min(Math.max(0, this.cash), Math.max(0, total * this.weight(p) - p.value));
      this.buy(p, amount, this.accrued ? 12 : 1);
      this.cash -= amount;
    }
  }

  accrueYearFast(annualReturn: number, basiszins: number, profile: PortfolioTaxProfile, assetReturns?: readonly number[]): void {
    this.rebalanceTo(profile);
    let income = 0;
    this.lastGrossVorab = this.lastAfterTF = 0;
    for (const p of this.positions) {
      const r = assetReturns?.[p.rule.returnIndex] ?? annualReturn;
      const yieldRate = p.rule.treatment === 'cash' ? Math.max(0, r) : p.rule.distributionYield;
      const priceFactor = Math.max(0, 1 + r - yieldRate);
      const start = p.value;
      const distribution = start * yieldRate;
      this.cash += distribution;
      income += distribution * (1 - p.rule.rate);
      p.value = 0;
      const vpRate = p.rule.isFund
        ? Math.max(0, Math.min(Math.max(0, basiszins) * deParams.brokerage.basisertragFactor.value, r) - yieldRate) : 0;
      p.vpPerEndEuro = priceFactor > 0 ? vpRate / priceFactor : 0;
      for (let i = p.head; i < p.count; i++) {
        const before = p.values[i];
        p.values[i] *= priceFactor;
        // Bank cash has no latent capital gain; negative interest lowers the cash principal.
        if (p.rule.treatment === 'cash') p.bases[i] = p.values[i];
        p.pending[i] = before * vpRate;
        this.lastGrossVorab += p.pending[i];
        this.lastAfterTF += p.pending[i] * (1 - p.rule.rate);
        p.value += p.values[i];
      }
    }
    this.accrued = true;
    this.eventMonth = 13 - 1e-6;
    this.payTax(this.ledger.record(income));
    this.reinvestCash();
  }

  /** Diagnostic maturity-year amount; tax is actually assessed next January in startNewTaxYear. */
  applyReturnAndVorabpauschale(annualReturn: number, basiszins: number, profile: PortfolioTaxProfile): VorabpauschaleResult {
    const start = this.portfolioValue;
    this.accrueYearFast(annualReturn, basiszins, profile);
    const used = Math.min(this.allowanceRemaining, this.lastAfterTF);
    return { basisertrag: start * profile.fundShare * Math.max(0, basiszins) * deParams.brokerage.basisertragFactor.value,
      actualGain: start * annualReturn * profile.fundShare, grossVorabpauschale: this.lastGrossVorab,
      afterTeilfreistellung: this.lastAfterTF, allowanceUsed: used,
      taxableVorabpauschale: this.lastAfterTF - used, taxOwed: (this.lastAfterTF - used) * this.combinedTaxRate };
  }

  private preview(gross: number): number {
    const invested = this.positions.reduce((s, p) => s + p.value, 0);
    const fromInvested = Math.max(0, gross - Math.max(0, this.cash));
    let gain = 0, privateGain = 0;
    for (const p of this.positions) {
      let rem = invested > 0 ? fromInvested * p.value / invested : 0;
      const proportional = p.value > 0 ? rem / p.value : 0;
      for (let i = p.head; i < p.count && rem > 1e-9; i++) {
        const v = p.values[i];
        if (v <= 0) continue;
        const take = this.useFifo ? Math.min(v, rem) : v * proportional;
        const fraction = take / v;
        if (p.rule.treatment === 'goldDelivery') {
          const held = (this.calendarYear - p.years[i]) * 12 + this.eventMonth - p.months[i];
          if (held <= 12 * deParams.brokerage.privateSales.holdingPeriodYears) privateGain += take - p.bases[i] * fraction;
        } else gain += (take - (p.bases[i] + p.vorab[i]) * fraction) * (1 - p.rule.rate);
        rem -= take;
      }
    }
    return gross - this.ledger.preview(gain, privateGain);
  }

  withdrawGross(requestedGross: number, _profile = this.profile): WithdrawalResult {
    this.eventMonth = 13 - 1e-6;
    if (requestedGross <= 0 || this.portfolioValue <= 0) return EMPTY;
    const gross = Math.min(requestedGross, this.portfolioValue);
    const fromCash = Math.min(Math.max(0, this.cash), gross);
    this.cash -= fromCash;
    const invested = this.positions.reduce((s, p) => s + p.value, 0);
    this.resetSale();
    for (const p of this.positions) this.sell(p, invested > 0 ? (gross - fromCash) * p.value / invested : 0);
    const basis = this.lastBasis + fromCash;
    const gains = this.lastEconomicGain;
    const tax = this.ledger.record(this.lastGain, this.lastPrivate);
    this.totalWithdrawals += gross;
    this.totalTaxesPaid += tax;
    this.totalCapitalGainsRealized += Math.max(0, gains);
    return { grossWithdrawal: gross, netWithdrawal: Math.max(0, gross - tax), capitalGains: Math.max(0, gains),
      taxesOwed: tax, costBasisSold: basis };
  }

  withdrawNet(targetNet: number, profile = this.profile): WithdrawalResult {
    this.eventMonth = 13 - 1e-6;
    const max = this.portfolioValue;
    if (targetNet <= 0 || max <= 0) return EMPTY;
    if (this.preview(max) <= targetNet) return this.withdrawGross(max, profile);
    // Starting at the target gives the least fixed point even at rounded progressive-tax jumps.
    let gross = Math.min(targetNet, max);
    for (let i = 0; i < 48; i++) {
      const net = this.preview(gross);
      if (net > gross + 1e-7) {
        // A deep realized loss can refund many euros per euro sold. Fixed-point
        // iteration is not a contraction there; net proceeds increase monotonically.
        let lo = 0, hi = gross;
        if (net < targetNet) { lo = gross; hi = max; }
        for (let j = 0; j < 48; j++) {
          const mid = (lo + hi) / 2;
          if (this.preview(mid) < targetNet) lo = mid;
          else hi = mid;
        }
        return this.withdrawGross(hi, profile);
      }
      const next = Math.min(max, Math.max(0, targetNet + gross - net));
      if (Math.abs(next - gross) < 1e-5) break;
      gross = next;
    }
    return this.withdrawGross(gross, profile);
  }
}
