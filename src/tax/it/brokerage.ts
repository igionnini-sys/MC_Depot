import type { Asset } from '../../engine/types';
import type { WithdrawalResult } from '../../engine/taxEngine';
import params from '../params/it.json';

type Treatment = NonNullable<Asset['italianTaxTreatment']>;
export interface ItalianPositionRule {
  key: string;
  name: string;
  weight: number;
  returnIndex: number;
  treatment: Treatment;
  governmentShare: number;
  distributionYield: number;
}
export interface ItalianPortfolioProfile { positions: readonly ItalianPositionRule[] }

const DEFAULT_WRAPPERS = params.brokerage.defaultWrapperByAsset as Record<string, { treatment: Treatment } | undefined>;

export function computeItalianPortfolioProfile(assets: Asset[]): ItalianPortfolioProfile {
  const total = assets.reduce((sum, asset) => sum + Math.max(0, asset.allocation), 0);
  const positions: ItalianPositionRule[] = [];
  assets.forEach((asset, returnIndex) => {
    if (asset.allocation <= 0 || total <= 0) return;
    const treatment: Treatment = asset.italianTaxTreatment
      ?? DEFAULT_WRAPPERS[asset.name]?.treatment
      ?? (asset.name === 'Cash' ? 'cash' : 'fund');
    const governmentShare = treatment === 'governmentBond' ? 1 : treatment === 'fund'
      ? Math.max(0, Math.min(1, (asset.italianGovernmentShare ?? 0) / 100)) : 0;
    positions.push({
      key: `${asset.name}|${treatment}|${governmentShare}`,
      name: asset.name,
      treatment,
      governmentShare,
      weight: asset.allocation / total,
      returnIndex,
      distributionYield: Math.max(0, (asset.distributionYield ?? 0) / 100),
    });
  });
  return { positions };
}

interface Position { rule: ItalianPositionRule; value: number; basis: number; target: number; factor: number }
interface LossBucket { year: number; amount: number }
const EMPTY: WithdrawalResult = { grossWithdrawal: 0, netWithdrawal: 0, taxesOwed: 0, capitalGains: 0, costBasisSold: 0 };
const EPS = 1e-9;
const ORDINARY = params.brokerage.capitalGainsTaxRate.value;
const GOV_FACTOR = params.brokerage.governmentBondTaxRate.value / ORDINARY;

/** One administered account: weighted average cost per instrument and dated loss buckets. */
export class ItalianPositionBrokerage {
  private positions: Position[] = [];
  private scratch = new Float64Array(8);
  private losses: LossBucket[] = [];
  private year: number;
  private cash = 0;
  private readonly profile: ItalianPortfolioProfile;
  private activeProfile: ItalianPortfolioProfile | undefined;
  private realized = 0;
  private basisSold = 0;
  private taxesOnSales = 0;
  totalContributions = 0;
  totalWithdrawals = 0;
  totalTaxesPaid = 0;
  totalCapitalGainsRealized = 0;

  constructor(profile: ItalianPortfolioProfile, startYear: number) {
    this.profile = profile;
    this.year = startYear;
    this.useProfile(profile);
  }

  get portfolioValue(): number {
    let total = this.cash;
    for (let i = 0; i < this.positions.length; i++) total += this.positions[i].value;
    return total;
  }

  private ensureScratch(): Float64Array {
    if (this.scratch.length < this.positions.length) {
      this.scratch = new Float64Array(Math.max(this.positions.length, this.scratch.length * 2));
    }
    return this.scratch;
  }

  private useProfile(profile: ItalianPortfolioProfile): void {
    if (this.activeProfile === profile) return;
    this.activeProfile = profile;
    for (let i = 0; i < this.positions.length; i++) this.positions[i].target = 0;
    for (let r = 0; r < profile.positions.length; r++) {
      const rule = profile.positions[r];
      const factor = 1 - rule.governmentShare * (1 - GOV_FACTOR);
      let position = this.positions.find((p) => p.rule.key === rule.key);
      if (!position) {
        position = { rule, value: 0, basis: 0, target: 0, factor };
        this.positions.push(position);
      }
      position.rule = rule;
      position.target = rule.weight;
      position.factor = factor;
    }
    this.ensureScratch();
  }

  private recordLoss(amount: number): void {
    if (amount <= EPS) return;
    for (let i = 0; i < this.losses.length; i++) {
      if (this.losses[i].year === this.year) {
        this.losses[i].amount += amount;
        return;
      }
    }
    this.losses.push({ year: this.year, amount });
  }

  private consumeLoss(amount: number): number {
    let remaining = amount;
    for (let i = 0; i < this.losses.length; i++) {
      const bucket = this.losses[i];
      if (bucket.year > this.year || this.year - bucket.year > 4) continue;
      const used = Math.min(bucket.amount, remaining);
      bucket.amount -= used;
      remaining -= used;
      if (remaining <= EPS) break;
    }
    return Math.max(0, remaining);
  }

  private sell(p: Position, requested: number): void {
    if (requested <= EPS || p.value <= EPS) return;
    const gross = Math.min(requested, p.value);
    const ratio = gross / p.value;
    const basis = p.basis * ratio;
    const gain = gross - basis;
    const normalized = gain * p.factor;
    let tax = 0;
    const treatment = p.rule.treatment;
    if (gain < 0 && treatment !== 'cash') this.recordLoss(-normalized);
    if (gain > 0) {
      if (treatment === 'fund') tax = normalized * ORDINARY;
      else if (treatment !== 'cash') tax = this.consumeLoss(normalized) * ORDINARY;
    }
    p.value = Math.max(0, p.value - gross);
    p.basis = Math.max(0, p.basis - basis);
    this.cash += gross - tax;
    this.taxesOnSales += tax;
    this.totalTaxesPaid += tax;
    if (gain > 0) {
      this.realized += gain;
      this.totalCapitalGainsRealized += gain;
    }
    this.basisSold += basis;
  }

  /**
   * Sell `requestedGross` across positions by trimming overweight positions first toward target weights
   * (minimizing unnecessary future rebalancing sales); within the event, realize losses before gains.
   */
  private sellGross(requestedGross: number): void {
    const n = this.positions.length;
    let invested = 0;
    let weightSum = 0;
    for (let i = 0; i < n; i++) {
      invested += this.positions[i].value;
      weightSum += this.positions[i].target;
    }
    if (invested <= EPS || requestedGross <= EPS) return;
    const gross = Math.min(invested, requestedGross);
    const remainingTotal = Math.max(0, invested - gross);
    const buf = this.ensureScratch();
    let excessSum = 0;
    for (let i = 0; i < n; i++) {
      const p = this.positions[i];
      const targetVal = weightSum > 0 ? remainingTotal * (p.target / weightSum) : 0;
      const ex = Math.max(0, p.value - targetVal);
      buf[i] = ex;
      excessSum += ex;
    }
    for (let i = 0; i < n; i++) {
      buf[i] = excessSum > EPS ? (gross * buf[i]) / excessSum : (gross * this.positions[i].value) / invested;
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const p = this.positions[i];
        if ((pass === 0) === (p.value < p.basis)) this.sell(p, buf[i]);
      }
    }
  }

  /** Allocate available cash to underweight positions first before proportional allocation. */
  private investCash(): void {
    const amount = this.cash;
    if (amount <= EPS) return;
    const n = this.positions.length;
    let weightSum = 0;
    let invested = 0;
    for (let i = 0; i < n; i++) {
      weightSum += this.positions[i].target;
      invested += this.positions[i].value;
    }
    if (weightSum <= 0) return;
    const nextTotal = invested + amount;
    const buf = this.ensureScratch();
    let deficitSum = 0;
    for (let i = 0; i < n; i++) {
      const p = this.positions[i];
      if (p.target <= 0) {
        buf[i] = 0;
        continue;
      }
      const d = Math.max(0, nextTotal * (p.target / weightSum) - p.value);
      buf[i] = d;
      deficitSum += d;
    }
    this.cash = 0;
    for (let i = 0; i < n; i++) {
      const p = this.positions[i];
      if (p.target <= 0) continue;
      const add = deficitSum > EPS ? (amount * buf[i]) / deficitSum : (amount * p.target) / weightSum;
      p.value += add;
      p.basis += add;
    }
  }

  addContribution(amount: number, external = true): void {
    if (amount <= 0) return;
    this.cash += amount;
    if (external) this.totalContributions += amount;
    this.investCash();
  }

  private rebalance(profile: ItalianPortfolioProfile): void {
    this.useProfile(profile);
    const n = this.positions.length;
    if (n <= 1) {
      this.investCash();
      return;
    }
    const buf = this.ensureScratch();
    // Sales incur tax, so target values change slightly after each pass.
    for (let iteration = 0; iteration < 12; iteration++) {
      const total = this.portfolioValue;
      if (total <= EPS) break;
      let excess = 0;
      for (let i = 0; i < n; i++) {
        const p = this.positions[i];
        buf[i] = Math.max(0, p.value - total * p.target);
        excess += buf[i];
      }
      if (excess < Math.max(1e-7, total * 1e-10)) break;
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < n; i++) {
          const p = this.positions[i];
          if (buf[i] > EPS && (pass === 0) === (p.value < p.basis)) this.sell(p, buf[i]);
        }
      }
      const newTotal = this.portfolioValue;
      let deficit = 0;
      for (let i = 0; i < n; i++) deficit += Math.max(0, newTotal * this.positions[i].target - this.positions[i].value);
      if (deficit > EPS && this.cash > EPS) {
        const available = this.cash;
        for (let i = 0; i < n; i++) {
          const p = this.positions[i];
          const need = Math.max(0, newTotal * p.target - p.value);
          if (need <= EPS) continue;
          const add = Math.min(this.cash, (available * need) / deficit);
          p.value += add;
          p.basis += add;
          this.cash -= add;
        }
      }
    }
    this.investCash();
  }

  /** Returns the net amount raised, including sales needed to finance taxes. */
  private raiseNet(target: number): number {
    const desired = Math.max(0, target);
    for (let i = 0; i < 48 && this.cash + 1e-7 < desired; i++) {
      const invested = this.portfolioValue - this.cash;
      if (invested <= EPS) break;
      this.sellGross(Math.min(invested, desired - this.cash));
    }
    const paid = Math.min(desired, this.cash);
    this.cash -= paid;
    return paid;
  }

  private pruneLosses(year: number): void {
    if (this.losses.length === 0) return;
    let write = 0;
    for (let i = 0; i < this.losses.length; i++) {
      const b = this.losses[i];
      if (year - b.year <= 4 && b.amount > EPS) this.losses[write++] = b;
    }
    this.losses.length = write;
  }

  startYear(year: number, profile = this.profile, assetReturns?: readonly number[], annualReturn = 0): void {
    this.year = year;
    this.pruneLosses(year);
    this.rebalance(profile);
    for (let i = 0; i < this.positions.length; i++) {
      const p = this.positions[i];
      if (p.value <= EPS || p.target <= 0) continue;
      const opening = p.value;
      const ret = assetReturns?.[p.rule.returnIndex] ?? annualReturn;
      const after = Math.max(0, opening * (1 + ret));
      if (p.rule.treatment === 'cash') {
        const interest = Math.max(0, after - opening);
        const tax = interest * ORDINARY;
        p.value = after - tax;
        p.basis = p.value;
        this.totalTaxesPaid += tax;
        continue;
      }
      const distribution = Math.min(after, opening * p.rule.distributionYield);
      const tax = distribution * p.factor * ORDINARY;
      p.value = after - distribution;
      this.cash += distribution - tax;
      this.totalTaxesPaid += tax;
    }
    // Convention: year-end duty, financed by sales when distributions are insufficient.
    const duty = this.portfolioValue * params.brokerage.stampDutyRate.value;
    const paid = this.raiseNet(duty);
    this.totalTaxesPaid += paid;
    this.investCash();
  }

  withdrawNet(target: number): WithdrawalResult {
    if (target <= 0 || this.portfolioValue <= 0) return EMPTY;
    this.realized = 0; this.basisSold = 0; this.taxesOnSales = 0;
    const net = this.raiseNet(target);
    const tax = this.taxesOnSales;
    const result = { grossWithdrawal: net + tax, netWithdrawal: net, taxesOwed: tax,
      capitalGains: this.realized, costBasisSold: this.basisSold };
    this.totalWithdrawals += result.grossWithdrawal;
    return result;
  }
}
