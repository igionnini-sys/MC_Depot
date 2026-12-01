import { taxLimitFactor } from '../common/limits';
import type { WithdrawalResult } from '../../engine/taxEngine';
import type { SimulationParams } from '../../engine/types';
import itParams from '../params/it.json';
import type { ContributionSplitMode, ItPayoutMode, TaxSession } from '../types';
import { ItalianPositionBrokerage, type ItalianPortfolioProfile } from './brokerage';

const EMPTY_WITHDRAWAL: WithdrawalResult = {
  grossWithdrawal: 0,
  netWithdrawal: 0,
  capitalGains: 0,
  taxesOwed: 0,
  costBasisSold: 0,
};

/**
 * Computes the Italian supplementary pension fund payout tax rate (Art. 11 D.Lgs. 252/2005 as amended by L. 199/2025):
 * - 'defined' (standard: lump sum, lifelong annuity, ISTAT fixed-duration annuity, RITA):
 *   15% up to 15 years of participation, reduced by 0.30% per year beyond 15, down to 9% (at 35+ years).
 * - 'fractional' (erogazione frazionata ≥ 5 years freely chosen):
 *   20% up to 15 years of participation, reduced by 0.25% per year beyond 15, down to 15% (at 35+ years).
 */
export function italianPensionPayoutTaxRate(participationYears: number, mode: ItPayoutMode = 'defined'): number {
  const p = mode === 'fractional' ? itParams.pensionFund.payoutTax.fractional : itParams.pensionFund.payoutTax.standard;
  const extraYears = Math.max(0, Math.trunc(participationYears) - p.thresholdYears);
  const rate = p.baseRate - extraYears * p.reductionPerYearAfter15;
  return Math.max(p.minRate, Math.min(p.baseRate, rate));
}

/**
 * Duration in whole years of the Italian fixed-duration annuity (rendita a durata definita, L. 199/2025 & COVIP 25/06/2026):
 * residual ISTAT unisex life expectancy at the payout start age, floored to whole years.
 */
export function italianDefinedDurationYears(accessStartAge: number): number {
  const table = itParams.pensionFund.definedDurationYearsByAge;
  const age = Math.trunc(accessStartAge);
  if (age < table.minAge) return table.years[0] + (table.minAge - age);
  const idx = Math.min(table.years.length - 1, age - table.minAge);
  return Math.max(1, table.years[idx]);
}

/** Maximum initial lump-sum share of the pension fund (50% before 2026; 60% from 2026 under L. 199/2025). */
export function italianMaxLumpSumShare(calendarYear: number): number {
  return calendarYear < 2026
    ? itParams.pensionFund.lumpSumMaxShare.before2026
    : itParams.pensionFund.lumpSumMaxShare.from2026;
}

/** Default age at which the fund pays out: the statutory old-age pension age (pensione di vecchiaia). */
export const IT_DEFAULT_PENSION_ACCESS_AGE = 67;

/** Age from which the supplementary fund pays its benefits. */
export function italianPensionAccessAge(params: Pick<SimulationParams, 'itPensionAccessAge'>): number {
  const age = params.itPensionAccessAge;
  return typeof age === 'number' && Number.isFinite(age) ? age : IT_DEFAULT_PENSION_ACCESS_AGE;
}

/** Ordinary annual deduction limit; future years use the latest enacted value. */
export function italianPensionDeductionLimit(calendarYear: number): number {
  return calendarYear < 2026 ? itParams.pensionFund.deductibilityCap.before2026 : itParams.pensionFund.deductibilityCap.from2026;
}

/** Resolves the manual annual pension contribution in €, avoiding the German €1,800 AVD default when unset. */
export function italianManualPensionContribution(
  params: Partial<Pick<SimulationParams, 'itManualPensionContribution' | 'manualAvdContribution' | 'startYear'>>,
  calendarYear = params.startYear ?? 2027,
): number {
  if (typeof params.itManualPensionContribution === 'number' && Number.isFinite(params.itManualPensionContribution)) {
    return Math.max(0, params.itManualPensionContribution);
  }
  if (params.manualAvdContribution === 0) return 0;
  if (typeof params.manualAvdContribution === 'number' && Number.isFinite(params.manualAvdContribution) && params.manualAvdContribution !== 1800) {
    return Math.max(0, params.manualAvdContribution);
  }
  return italianPensionDeductionLimit(calendarYear);
}

/** Auto targets the deduction limit; manual can also allocate non-deductible contributions. */
export function splitItalianContribution(
  totalContribution: number,
  mode: ContributionSplitMode = 'auto',
  manualPensionContribution = 5300,
  limitFactor = 1,
  calendarYear = 2026,
): { pensionContribution: number; brokerageContribution: number } {
  const total = Math.max(0, totalContribution);
  if (total <= 0) return { pensionContribution: 0, brokerageContribution: 0 };
  const cap = italianPensionDeductionLimit(calendarYear) * limitFactor;
  const desired = mode === 'manual' ? Math.max(0, manualPensionContribution) : cap;
  const pensionContribution = Math.min(total, desired);
  const brokerageContribution = Math.max(0, total - pensionContribution);
  return { pensionContribution, brokerageContribution };
}

function addWithdrawals(a: WithdrawalResult, b: WithdrawalResult): WithdrawalResult {
  if (a.grossWithdrawal <= 0) return b;
  if (b.grossWithdrawal <= 0) return a;
  return {
    grossWithdrawal: a.grossWithdrawal + b.grossWithdrawal,
    netWithdrawal: a.netWithdrawal + b.netWithdrawal,
    capitalGains: a.capitalGains + b.capitalGains,
    taxesOwed: a.taxesOwed + b.taxesOwed,
    costBasisSold: a.costBasisSold + b.costBasisSold,
  };
}

/**
 * Stateful Italian Supplementary Pension Fund container (Fondo Pensione Complementare, D.Lgs. 252/2005):
 * Annual results and participation are individual approximations of a fund-level calculation.
 * Payouts are assumed to satisfy the requirements for pension benefits.
 */
export class ItalianPensionFundContainer {
  private value = 0;
  private deductibleBalance = 0;
  private nonDeductibleBalance = 0;
  private taxedReturnBalance = 0;
  private lossCarry = 0;
  private contributions = 0;
  private taxRefunds = 0;
  private yearsParticipated: number;
  private membershipStarted: boolean;

  constructor(priorYears = 0, private readonly governmentShare = 0) {
    this.yearsParticipated = Math.max(0, Math.floor(priorYears));
    this.membershipStarted = this.yearsParticipated > 0;
  }

  totalWithdrawals = 0;
  totalTaxesPaid = 0;
  totalCapitalGainsRealized = 0;

  get portfolioValue(): number {
    return this.value;
  }
  get totalContributions(): number {
    return this.contributions;
  }
  get totalTaxRefunds(): number {
    return this.taxRefunds;
  }
  get participationYears(): number {
    return this.yearsParticipated;
  }

  /** Open membership continues accruing participation seniority even without new contributions (Art. 11 D.Lgs. 252/2005). */
  advanceParticipationYear(): void {
    if (this.membershipStarted && this.value > 1e-9) {
      this.yearsParticipated++;
    }
  }

  applyReturn(annualReturn: number, countParticipation = true): number {
    if (countParticipation && this.membershipStarted) this.yearsParticipated++;
    const grossResult = Math.max(-this.value, this.value * annualReturn);
    if (grossResult < 0) {
      this.lossCarry -= grossResult;
      this.taxedReturnBalance += grossResult;
      this.value += grossResult;
      return this.value;
    }
    const offset = Math.min(this.lossCarry, grossResult);
    this.lossCarry -= offset;
    const share = Math.max(0, Math.min(1, this.governmentShare));
    const rate = itParams.pensionFund.returnTax.ordinaryRate * (1 - share) + itParams.pensionFund.returnTax.governmentRate * share;
    const tax = (grossResult - offset) * rate;
    this.value += grossResult - tax;
    this.taxedReturnBalance += grossResult - tax;
    this.totalTaxesPaid += tax;
    return this.value;
  }

  /** Contributions above the annual deduction limit remain invested and are treated as non-deducted. */
  addContributionFast(
    requestedAmount: number,
    marginalTaxRatePercent: number,
    annualDeductionLimit = 5300,
    deductibleShare = 1,
  ): void {
    if (requestedAmount <= 0) return;
    const eligible = Math.min(requestedAmount, Math.max(0, annualDeductionLimit)) * Math.max(0, Math.min(1, deductibleShare));

    const marginalRate = Math.max(0, Math.min(1, marginalTaxRatePercent * 0.01));
    const irpefSaving = eligible * marginalRate;

    this.value += requestedAmount;
    this.contributions += requestedAmount;
    this.deductibleBalance += eligible;
    this.nonDeductibleBalance += requestedAmount - eligible;
    this.taxRefunds += irpefSaving;
    if (!this.membershipStarted) {
      this.membershipStarted = true;
      this.yearsParticipated = 1;
    }
  }

  withdrawGross(requestedGross: number, mode: ItPayoutMode = 'defined'): WithdrawalResult {
    if (requestedGross <= 0 || this.value <= 0) return EMPTY_WITHDRAWAL;
    const clamped = Math.min(requestedGross, this.value);
    const full = clamped >= this.value - 1e-12;
    const gross = full ? this.value : clamped;
    const ratio = full ? 1 : gross / this.value;

    const posTaxedReturns = Math.max(0, this.taxedReturnBalance);
    const exempt = Math.min(this.value, this.nonDeductibleBalance + posTaxedReturns);
    const nonDedUsed = Math.min(this.value, this.nonDeductibleBalance) * ratio;
    const taxablePortion = Math.max(0, gross - exempt * ratio);
    const basisSold = Math.min(this.value, this.deductibleBalance + this.nonDeductibleBalance) * ratio;
    const gainPortion = Math.min(this.value, posTaxedReturns) * ratio;

    const rate = italianPensionPayoutTaxRate(this.yearsParticipated, mode);
    const taxes = taxablePortion * rate;

    if (full) {
      this.value = 0;
      this.deductibleBalance = 0;
      this.nonDeductibleBalance = 0;
      this.taxedReturnBalance = 0;
      this.lossCarry = 0;
    } else {
      this.value = Math.max(0, this.value - gross);
      this.deductibleBalance *= 1 - ratio;
      this.nonDeductibleBalance = Math.max(0, this.nonDeductibleBalance - nonDedUsed);
      this.taxedReturnBalance *= 1 - ratio;
      this.lossCarry *= 1 - ratio;
    }

    this.totalWithdrawals += gross;
    this.totalTaxesPaid += taxes;
    this.totalCapitalGainsRealized += gainPortion;

    return {
      grossWithdrawal: gross,
      netWithdrawal: Math.max(0, gross - taxes),
      capitalGains: gainPortion,
      taxesOwed: taxes,
      costBasisSold: basisSold,
    };
  }

  withdrawNet(targetNet: number, mode: ItPayoutMode = 'defined'): WithdrawalResult {
    if (targetNet <= 0 || this.value <= 0) return EMPTY_WITHDRAWAL;
    const rate = italianPensionPayoutTaxRate(this.yearsParticipated, mode);
    const exempt = Math.min(this.value, this.nonDeductibleBalance + Math.max(0, this.taxedReturnBalance));
    const taxableShare = 1 - exempt / this.value;
    const gross = Math.min(this.value, targetNet / (1 - rate * taxableShare));
    return this.withdrawGross(gross, mode);
  }
}

export class ItalyTaxSession implements TaxSession {
  private readonly params: SimulationParams;
  private payoutStartIndex: number | undefined;
  private payoutDuration = 0;
  private retiredYears = 0;
  private spendingGross = 0;
  readonly brokerage: ItalianPositionBrokerage;
  readonly pensionFund: ItalianPensionFundContainer;
  private readonly accumulationProfile: ItalianPortfolioProfile;
  private readonly retirementProfile: ItalianPortfolioProfile;

  constructor(params: SimulationParams, accumulationProfile?: ItalianPortfolioProfile, retirementProfile?: ItalianPortfolioProfile) {
    this.params = params;
    this.accumulationProfile = accumulationProfile ?? { positions: [{ key: 'portfolio|security|0', name: 'portfolio',
      weight: 1, returnIndex: 0, treatment: 'security', governmentShare: 0, distributionYield: 0 }] };
    this.retirementProfile = retirementProfile ?? this.accumulationProfile;
    this.brokerage = new ItalianPositionBrokerage(this.accumulationProfile, params.startYear ?? 2027);
    this.pensionFund = new ItalianPensionFundContainer(params.itPriorPensionYears ?? 0, (params.itPensionGovernmentShare ?? 0) / 100);
  }

  get portfolioValue(): number {
    return this.brokerage.portfolioValue + this.pensionFund.portfolioValue;
  }
  get totalContributions(): number {
    return this.brokerage.totalContributions + this.pensionFund.totalContributions;
  }
  get totalWithdrawals(): number {
    return this.spendingGross;
  }
  get totalTaxesPaid(): number {
    return this.brokerage.totalTaxesPaid + this.pensionFund.totalTaxesPaid;
  }
  get totalCapitalGainsRealized(): number {
    return this.brokerage.totalCapitalGainsRealized + this.pensionFund.totalCapitalGainsRealized;
  }
  get brokerageFinalValue(): number {
    return this.brokerage.portfolioValue;
  }
  get pensionFinalValue(): number {
    return this.pensionFund.portfolioValue;
  }
  get brokerageTaxesPaid(): number {
    return this.brokerage.totalTaxesPaid;
  }
  get pensionTaxesPaid(): number {
    return this.pensionFund.totalTaxesPaid;
  }
  get stateSubsidiesReceived(): number {
    return 0;
  }
  get extraTaxRefundsReceived(): number {
    return this.pensionFund.totalTaxRefunds;
  }

  addInitialAmount(amount: number): void {
    if (amount > 0) this.brokerage.addContribution(amount);
  }

  onAccumulationYear(annualReturn: number, contribution: number, yearIndex: number, assetReturns?: readonly number[]): void {
    const limitFactor = taxLimitFactor(this.params, yearIndex);

    // 1) Annual returns + 2) 0.20% stamp duty on brokerage (before end-of-year contribution)
    this.brokerage.startYear((this.params.startYear ?? 2027) + yearIndex, this.accumulationProfile, assetReturns, annualReturn);
    this.pensionFund.applyReturn(annualReturn);

    // 3) End-of-year contributions; only the deduction, not the payment, is capped.
    if (contribution > 0) {
      const calendarYear = (this.params.startYear ?? 2027) + yearIndex;
      const cap = italianPensionDeductionLimit(calendarYear) * limitFactor;
      const manualAmount = italianManualPensionContribution(this.params, calendarYear);
      const { pensionContribution: pensionOwn, brokerageContribution: brokContrib } = splitItalianContribution(
        contribution, this.params.contributionSplitMode, manualAmount, limitFactor, calendarYear,
      );
      if (pensionOwn > 0) {
        const refundsBefore = this.pensionFund.totalTaxRefunds;
        this.pensionFund.addContributionFast(
          pensionOwn,
          this.params.accumulationMarginalTaxRate ?? 33,
          cap,
          (this.params.itPensionDeductibleShare ?? 100) / 100,
        );
        // The IRPEF saved through the deduction is money back to the saver: keep it invested, not lost.
        const refund = this.pensionFund.totalTaxRefunds - refundsBefore;
        if (refund > 0 && itParams.pensionFund.taxRefund.reinvestInBrokerage) this.brokerage.addContribution(refund, false);
      }
      if (brokContrib > 0) {
        this.brokerage.addContribution(brokContrib);
      }
    }
  }

  applyRetirementReturn(annualReturn: number, yearIndex = 0, assetReturns?: readonly number[]): number {
    if (this.retiredYears++ > 0) {
      this.pensionFund.advanceParticipationYear();
    }
    const year = (this.params.startYear ?? 2027) + Math.trunc(this.params.yearsToRetirement) + yearIndex;
    this.brokerage.startYear(year, this.retirementProfile, assetReturns, annualReturn);
    this.pensionFund.applyReturn(annualReturn, false);
    return this.portfolioValue;
  }

  withdraw(requestedNetAmount: number, yearIndex = 0): WithdrawalResult {
    const requested = Math.max(0, requestedNetAmount);
    const calendarYear = (this.params.startYear ?? 2027) + Math.trunc(this.params.yearsToRetirement) + yearIndex;
    const age = (this.params.currentAge ?? 30) + Math.trunc(this.params.yearsToRetirement) + yearIndex;
    const payoutMode: ItPayoutMode = this.params.itPensionPayoutMode ?? 'defined';

    // Benefits start once the statutory pension requirements are met (access age) with at least five years
    // of participation. Both 2026 reforms (1 July 2026 fixed-duration annuity, 31 October 2026 fractional payout)
    // are active by year-end 2026.
    const eligible = age >= italianPensionAccessAge(this.params) && this.pensionFund.participationYears >= 5 && calendarYear >= 2026;
    let lumpSum = EMPTY_WITHDRAWAL;
    if (eligible && this.payoutStartIndex === undefined && this.pensionFund.portfolioValue > 0) {
      this.payoutStartIndex = yearIndex;
      this.payoutDuration = payoutMode === 'defined'
        ? italianDefinedDurationYears(age)
        : Math.max(5, Math.trunc(this.params.itPensionPayoutYears ?? 20));
      const maxLumpShare = italianMaxLumpSumShare(calendarYear);
      const lumpShare = Math.max(0, Math.min(maxLumpShare, (this.params.itLumpSumPercent ?? 0) / 100));
      if (lumpShare > 0) {
        // Capital lump sum (up to 60% from 2026) always enjoys the 15%→9% standard rate (Art. 11 c. 6 D.Lgs. 252/2005).
        lumpSum = this.pensionFund.withdrawGross(this.pensionFund.portfolioValue * lumpShare, 'defined');
      }
    }

    const remaining = this.payoutStartIndex === undefined ? 0 : this.payoutDuration - (yearIndex - this.payoutStartIndex);
    const installment = remaining > 0 && this.pensionFund.portfolioValue > 0
      ? this.pensionFund.withdrawGross(this.pensionFund.portfolioValue / remaining, payoutMode)
      : EMPTY_WITHDRAWAL;
    const pension = addWithdrawals(lumpSum, installment);

    const spentPension = Math.min(requested, pension.netWithdrawal);
    const surplus = pension.netWithdrawal - spentPension;
    if (surplus > 0) this.brokerage.addContribution(surplus, false);
    const brokerage = this.brokerage.withdrawNet(requested - spentPension);
    const result: WithdrawalResult = {
      grossWithdrawal: spentPension + pension.taxesOwed + brokerage.grossWithdrawal,
      netWithdrawal: spentPension + brokerage.netWithdrawal,
      taxesOwed: pension.taxesOwed + brokerage.taxesOwed,
      capitalGains: pension.capitalGains + brokerage.capitalGains,
      costBasisSold: pension.costBasisSold + brokerage.costBasisSold,
    };
    this.spendingGross += result.grossWithdrawal;
    return result;
  }
}
