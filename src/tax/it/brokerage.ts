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

export function computeItalianPortfolioProfile(assets: Asset[]): ItalianPortfolioProfile {
  const total = assets.reduce((sum, asset) => sum + Math.max(0, asset.allocation), 0);
  const positions: ItalianPositionRule[] = [];
  assets.forEach((asset, returnIndex) => {
    if (asset.allocation <= 0 || total <= 0) return;
    const treatment = asset.italianTaxTreatment ?? (asset.name === 'Cash' ? 'cash' : 'fund');
    const governmentShare = treatment === 'governmentBond' ? 1 : treatment === 'fund'
      ? Math.max(0, Math.min(1, (asset.italianGovernmentShare ?? 0) / 100)) : 0;
    positions.push({ key: `${asset.name}|${treatment}`, name: asset.name, treatment, governmentShare,
      weight: asset.allocation / total, returnIndex, distributionYield: Math.max(0, (asset.distributionYield ?? 0) / 100) });
  });
  return { positions };
}

interface Position { rule: ItalianPositionRule; value: number; basis: number; target: number }
interface LossBucket { year: number; amount: number }
const EMPTY: WithdrawalResult = { grossWithdrawal: 0, netWithdrawal: 0, taxesOwed: 0, capitalGains: 0, costBasisSold: 0 };
const EPS = 1e-9;
const ORDINARY = params.brokerage.capitalGainsTaxRate.value;
const GOV_FACTOR = params.brokerage.governmentBondTaxRate.value / ORDINARY;

/** One administered account: weighted average cost per instrument and dated loss buckets. */
export class ItalianPositionBrokerage {
  private positions: Position[] = [];
  private losses: LossBucket[] = [];
  private year: number;
  private cash = 0;
  private readonly profile: ItalianPortfolioProfile;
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
    for (const p of this.positions) total += p.value;
    return total;
  }

  private useProfile(profile: ItalianPortfolioProfile): void {
    for (const p of this.positions) p.target = 0;
    for (const rule of profile.positions) {
      let position = this.positions.find((p) => p.rule.key === rule.key);
      if (!position) {
        position = { rule, value: 0, basis: 0, target: 0 };
        this.positions.push(position);
      }
      position.rule = rule;
      position.target = rule.weight;
    }
  }

  private factor(rule: ItalianPositionRule): number {
    return 1 - rule.governmentShare * (1 - GOV_FACTOR);
  }

  private recordLoss(amount: number): void {
    if (amount <= EPS) return;
    let bucket = this.losses.find((b) => b.year === this.year);
    if (!bucket) { bucket = { year: this.year, amount: 0 }; this.losses.push(bucket); }
    bucket.amount += amount;
  }

  private consumeLoss(amount: number): number {
    let remaining = amount;
    for (const bucket of this.losses) {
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
    const normalized = gain * this.factor(p.rule);
    let tax = 0;
    if (gain < 0 && p.rule.treatment !== 'cash') this.recordLoss(-normalized);
    if (gain > 0) {
      if (p.rule.treatment === 'fund') tax = normalized * ORDINARY;
      else if (p.rule.treatment !== 'cash') tax = this.consumeLoss(normalized) * ORDINARY;
    }
    p.value = Math.max(0, p.value - gross);
    p.basis = Math.max(0, p.basis - basis);
    this.cash += gross - tax;
    this.taxesOnSales += tax;
    this.totalTaxesPaid += tax;
    this.realized += Math.max(0, gain);
    this.totalCapitalGainsRealized += Math.max(0, gain);
    this.basisSold += basis;
  }

  /** Sell loss positions first within the same simulated event, then gains. */
  private sellFraction(fraction: number): void {
    const f = Math.min(1, Math.max(0, fraction));
    const amounts = this.positions.map((p) => p.value * f);
    for (let pass = 0; pass < 2; pass++) {
      this.positions.forEach((p, i) => {
        const loss = p.value < p.basis;
        if ((pass === 0) === loss) this.sell(p, amounts[i]);
      });
    }
  }

  private investCash(): void {
    const amount = this.cash;
    if (amount <= EPS) return;
    let weight = 0;
    for (const p of this.positions) weight += p.target;
    if (weight <= 0) return;
    this.cash = 0;
    for (const p of this.positions) if (p.target > 0) {
      const add = amount * p.target / weight;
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
    // Sales incur tax, so target values change slightly after each pass.
    for (let iteration = 0; iteration < 12; iteration++) {
      const total = this.portfolioValue;
      if (total <= EPS) break;
      let excess = 0;
      const amounts = this.positions.map((p) => Math.max(0, p.value - total * p.target));
      for (let pass = 0; pass < 2; pass++) this.positions.forEach((p, i) => {
        if ((pass === 0) === (p.value < p.basis)) { excess += amounts[i]; this.sell(p, amounts[i]); }
      });
      const newTotal = this.portfolioValue;
      let deficit = 0;
      for (const p of this.positions) deficit += Math.max(0, newTotal * p.target - p.value);
      if (deficit > EPS && this.cash > EPS) {
        const available = this.cash;
        for (const p of this.positions) {
          const need = Math.max(0, newTotal * p.target - p.value);
          const add = Math.min(this.cash, available * need / deficit);
          p.value += add; p.basis += add; this.cash -= add;
        }
      }
      if (excess < Math.max(1e-7, total * 1e-10)) break;
    }
    this.investCash();
  }

  /** Returns the net amount raised, including sales needed to finance taxes. */
  private raiseNet(target: number): number {
    const desired = Math.max(0, target);
    for (let i = 0; i < 48 && this.cash + 1e-7 < desired; i++) {
      const invested = this.portfolioValue - this.cash;
      if (invested <= EPS) break;
      this.sellFraction(Math.min(1, (desired - this.cash) / invested));
    }
    const paid = Math.min(desired, this.cash);
    this.cash -= paid;
    return paid;
  }

  startYear(year: number, profile = this.profile, assetReturns?: readonly number[], annualReturn = 0): void {
    this.year = year;
    this.losses = this.losses.filter((bucket) => year - bucket.year <= 4 && bucket.amount > EPS);
    this.rebalance(profile);
    for (const p of this.positions) {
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
      const tax = distribution * this.factor(p.rule) * ORDINARY;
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
