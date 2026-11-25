import type { WithdrawalResult } from '../../engine/taxEngine';
import { computeIncrementalGermanIncomeTax, grossUpGermanIncomeTax } from '../common/progressive';
import deParams from '../params/de.json';
import type { ContributionSplitMode, FilingStatus, KirchensteuerRate } from '../types';
import { computeAvdSubsidyAndGuenstigerpruefung, type AvdSubsidyResult } from './guenstigerpruefung';

const EMPTY: WithdrawalResult = { grossWithdrawal: 0, netWithdrawal: 0, capitalGains: 0, taxesOwed: 0, costBasisSold: 0 };
export interface ContributionSplitResult { avdOwnContribution: number; brokerageContribution: number }

export function splitAnnualContribution(
  totalContribution: number, calendarYear: number, mode: ContributionSplitMode = 'auto',
  manualAvdContribution = 1800, limitFactor = 1,
): ContributionSplitResult {
  const total = Math.max(0, totalContribution);
  const avd = deParams.altersvorsorgedepot;
  const own = calendarYear < avd.effectiveYear.value ? 0
    : Math.min(total, avd.maxAnnualContribution.value * limitFactor,
      mode === 'manual' ? Math.max(0, manualAvdContribution) : total);
  return { avdOwnContribution: own, brokerageContribution: total - own };
}

export interface AvdContainerOptions { filingStatus?: FilingStatus; kirchensteuer?: KirchensteuerRate }

/** Separate §22 Nr.5 funded and unfunded capital, with a lifetime contribution counter. */
export class AltersvorsorgedepotContainer {
  readonly filingStatus: FilingStatus;
  readonly kirchensteuer: KirchensteuerRate;
  private fundedValue = 0;
  private unfundedValue = 0;
  private unfundedBasis = 0;
  private remainingOwnBasis = 0;
  private contributions = 0;
  private zulagen = 0;
  private extraRefunds = 0;
  private taxableThisYear = 0;
  private ownThisYear = 0;
  private calendarYear = 2027;
  private age = 65;
  private firstContributionYear = Infinity;
  private bonusClaimed = false;
  private payoutStarted = false;
  private lumpSumUsed = false;
  private payoutInitialCapital = 0;
  private payoutEndAge = 85;
  private lastRecalculationAge = -Infinity;
  private installment = 0;
  private lumpSumDue = 0;
  private unfundedTaxableFraction = 1;

  totalWithdrawals = 0;
  totalTaxesPaid = 0;
  totalCapitalGainsRealized = 0;

  constructor(opts: AvdContainerOptions = {}) {
    this.filingStatus = opts.filingStatus ?? 'single';
    this.kirchensteuer = opts.kirchensteuer ?? 'none';
  }
  get portfolioValue(): number { return this.fundedValue + this.unfundedValue; }
  get totalContributions(): number { return this.contributions; }
  get totalZulagen(): number { return this.zulagen; }
  get totalExtraTaxRefunds(): number { return this.extraRefunds; }
  get taxablePayoutThisYear(): number { return this.taxableThisYear; }
  get minPayoutAge(): number { return deParams.altersvorsorgedepot.minPayoutAge.value; }
  get maxLumpSumShare(): number { return deParams.altersvorsorgedepot.maxLumpSumShare.value; }
  get isPayingOut(): boolean { return this.payoutStarted; }
  get scheduledGross(): number { return Math.min(this.portfolioValue, this.installment + this.lumpSumDue); }

  startNewTaxYear(calendarYear = this.calendarYear, age = this.age): void {
    this.calendarYear = calendarYear;
    this.age = age;
    this.taxableThisYear = 0;
    this.ownThisYear = 0;
    this.lumpSumDue = 0;
  }

  applyReturn(annualReturn: number): number {
    const factor = Math.max(0, 1 + annualReturn);
    this.fundedValue *= factor;
    this.unfundedValue *= factor;
    return this.portfolioValue;
  }

  addContribution(
    requestedOwnContribution: number, childrenCount = 0, marginalTaxRatePercent = 0, limitFactor = 1,
    subsidyEligible = true, currentAge = this.age,
  ): AvdSubsidyResult {
    const avd = deParams.altersvorsorgedepot;
    // The session contributes once at year end. Reject additional calls instead of granting allowances twice.
    if (this.ownThisYear > 0 || this.payoutStarted || this.calendarYear < avd.effectiveYear.value) {
      return { ...computeAvdSubsidyAndGuenstigerpruefung(0), excessContribution: Math.max(0, requestedOwnContribution) };
    }
    const bonus = !this.bonusClaimed && currentAge < avd.zulage.youngSaverMaxAge;
    const result = computeAvdSubsidyAndGuenstigerpruefung(
      requestedOwnContribution, childrenCount, marginalTaxRatePercent, limitFactor, true, subsidyEligible, bonus,
    );
    const own = result.eligibleOwnContribution;
    if (own > 0) {
      const subsidizedOwn = subsidyEligible && (result.totalZulage > 0 || result.extraTaxRefund > 0)
        ? Math.min(own, avd.guenstigerpruefung.maxSubsidizedOwnContribution * limitFactor) : 0;
      this.firstContributionYear = Math.min(this.firstContributionYear, this.calendarYear);
      this.ownThisYear += own;
      this.contributions += own;
      this.remainingOwnBasis += own;
      this.fundedValue += subsidizedOwn + result.totalZulage;
      this.unfundedValue += own - subsidizedOwn;
      this.unfundedBasis += own - subsidizedOwn;
      this.zulagen += result.totalZulage;
      this.extraRefunds += result.extraTaxRefund;
      if (bonus && result.baseZulage > 0) this.bonusClaimed = true;
    }
    return result;
  }

  addContributionFast(
    own: number, childrenCount: number, marginalRate: number, limitFactor: number,
    subsidyEligible = true, currentAge = this.age,
  ): number {
    return this.addContribution(own, childrenCount, marginalRate, limitFactor, subsidyEligible, currentAge).excessContribution;
  }

  /** Annual aggregation of the statutory monthly plan; installments reset at most every three years. */
  preparePayout(age: number, calendarYear: number, endAge = 85, lumpSumShare = 0): void {
    this.age = age;
    this.calendarYear = calendarYear;
    const rules = deParams.altersvorsorgedepot;
    if (!this.payoutStarted) {
      this.payoutStarted = true;
      this.payoutInitialCapital = this.portfolioValue;
      this.payoutEndAge = Math.max(rules.minPayoutEndAge.value, endAge, age + 1);
      const unfunded = rules.unsubsidizedPayout;
      this.unfundedTaxableFraction = age >= unfunded.minimumAge
        && calendarYear - this.firstContributionYear >= unfunded.minimumContractYears
        ? unfunded.taxableGainShare : 1;
      if (lumpSumShare > 0) {
        this.lumpSumDue = this.payoutInitialCapital * Math.min(lumpSumShare, this.maxLumpSumShare);
        this.lumpSumUsed = true;
      }
    }
    if (age >= this.payoutEndAge - 1) {
      this.installment = Math.max(0, this.portfolioValue - this.lumpSumDue);
    } else if (age - this.lastRecalculationAge >= rules.payoutRecalculationYears.value) {
      this.installment = rules.payoutCapitalFactor.value * Math.max(0, this.portfolioValue - this.lumpSumDue)
        / Math.max(1, this.payoutEndAge - age);
      this.lastRecalculationAge = age;
    }
  }

  private taxableShare(): number {
    if (this.portfolioValue <= 0) return 0;
    const qualification = this.payoutStarted ? this.unfundedTaxableFraction
      : this.calendarYear - this.firstContributionYear >= deParams.altersvorsorgedepot.unsubsidizedPayout.minimumContractYears
        && this.age >= deParams.altersvorsorgedepot.unsubsidizedPayout.minimumAge
        ? deParams.altersvorsorgedepot.unsubsidizedPayout.taxableGainShare : 1;
    return (this.fundedValue + Math.max(0, this.unfundedValue - this.unfundedBasis) * qualification) / this.portfolioValue;
  }

  withdrawGross(requestedGross: number, otherTaxableIncome = 0, limitFactor = 1): WithdrawalResult {
    const value = this.portfolioValue;
    if (requestedGross <= 0 || value <= 0 || (this.age < this.minPayoutAge && !this.payoutStarted)) return EMPTY;
    const gross = Math.min(requestedGross, value);
    const ratio = gross / value;
    const basisSold = this.remainingOwnBasis * ratio;
    const taxable = gross * this.taxableShare();
    const taxesOwed = computeIncrementalGermanIncomeTax(
      Math.max(0, otherTaxableIncome) + this.taxableThisYear, taxable,
      this.filingStatus, this.kirchensteuer, limitFactor, this.calendarYear,
    );
    this.fundedValue *= 1 - ratio;
    this.unfundedValue *= 1 - ratio;
    this.unfundedBasis *= 1 - ratio;
    this.remainingOwnBasis *= 1 - ratio;
    this.taxableThisYear += taxable;
    this.totalWithdrawals += gross;
    this.totalTaxesPaid += taxesOwed;
    const capitalGains = Math.max(0, gross - basisSold);
    this.totalCapitalGainsRealized += capitalGains;
    this.lumpSumDue = 0;
    return { grossWithdrawal: gross, netWithdrawal: gross - taxesOwed, capitalGains, taxesOwed, costBasisSold: basisSold };
  }

  withdrawLumpSum(requestedShare: number, otherTaxableIncome = 0, limitFactor = 1): WithdrawalResult {
    if (this.lumpSumUsed || this.totalWithdrawals > 0 || requestedShare <= 0) return EMPTY;
    this.lumpSumUsed = true;
    this.payoutInitialCapital = this.portfolioValue;
    return this.withdrawGross(this.payoutInitialCapital * Math.min(requestedShare, this.maxLumpSumShare), otherTaxableIncome, limitFactor);
  }

  withdrawNet(targetNet: number, otherTaxableIncome = 0, limitFactor = 1): WithdrawalResult {
    const gross = grossUpGermanIncomeTax(
      targetNet, this.portfolioValue, Math.max(0, otherTaxableIncome) + this.taxableThisYear,
      this.filingStatus, this.kirchensteuer, limitFactor, this.calendarYear, this.taxableShare(),
    );
    return this.withdrawGross(gross, otherTaxableIncome, limitFactor);
  }
}
