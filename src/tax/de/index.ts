import type { WithdrawalResult } from '../../engine/taxEngine';
import type { SimulationParams } from '../../engine/types';
import { taxLimitFactor } from '../common/limits';
import deParams from '../params/de.json';
import type { TaxSession } from '../types';
import { AltersvorsorgedepotContainer, AVD_DEFAULT_ANNUITY_MONTHLY_PER_10K, splitAnnualContribution } from './altersvorsorgedepot';
import { GermanBrokerageContainer, type PortfolioTaxProfile } from './brokerage';

export {
  AltersvorsorgedepotContainer, AVD_DEFAULT_ANNUITY_MONTHLY_PER_10K, avdErtragsanteil, splitAnnualContribution,
  type AvdContainerOptions, type ContributionSplitResult,
} from './altersvorsorgedepot';
export {
  abgeltungsteuerCombinedRate, basiszinsForYear, computePortfolioTaxProfile, computeVorabpauschale,
  GermanBrokerageContainer, sparerPauschbetragForYear,
  type AssetTaxRule, type GermanBrokerageOptions, type PortfolioTaxProfile, type VorabpauschaleResult,
} from './brokerage';
export { computeAvdSubsidyAndGuenstigerpruefung, type AvdSubsidyResult } from './guenstigerpruefung';
import { basiszinsForYear } from './brokerage';

const DEFAULT_PROFILE: PortfolioTaxProfile = { weightedTeilfreistellung: .3, fundShare: 1, fundTeilfreistellung: .3 };
const EMPTY: WithdrawalResult = { grossWithdrawal: 0, netWithdrawal: 0, capitalGains: 0, taxesOwed: 0, costBasisSold: 0 };

/** One taxpayer's ordinary depot and one certified pension contract. */
export class GermanyTaxSession implements TaxSession {
  readonly brokerage: GermanBrokerageContainer;
  readonly avd: AltersvorsorgedepotContainer;
  private pensionCash = 0;
  private spendingGross = 0;
  private pensionPayment: WithdrawalResult = EMPTY;
  private readonly payoutAge: number;
  private readonly payoutEndAge: number;

  constructor(
    private readonly params: SimulationParams,
    private readonly accProfile: PortfolioTaxProfile = DEFAULT_PROFILE,
    private readonly retProfile: PortfolioTaxProfile = DEFAULT_PROFILE,
  ) {
    const options = { kirchensteuer: params.kirchensteuer ?? 'none', filingStatus: params.filingStatus ?? 'single' } as const;
    this.brokerage = new GermanBrokerageContainer({
      ...options, profile: accProfile, useFifo: true, calendarYear: params.startYear ?? 2027,
      accumulationMarginalRate: Math.max(0, Math.min(1, (params.accumulationMarginalTaxRate ?? 35) / 100)),
      capacity: 2 * (Math.trunc(params.yearsToRetirement) + Math.trunc(params.yearsRetired) + 4),
    });
    this.avd = new AltersvorsorgedepotContainer(options);
    const rules = deParams.altersvorsorgedepot;
    const earliest = params.deStatutoryPensionAge ?? rules.minPayoutAge.value;
    this.payoutAge = Math.max(earliest, Math.min(rules.maxPayoutStartAge.value,
      params.dePayoutStartAge ?? Math.max(rules.minPayoutAge.value, (params.currentAge ?? 30) + params.yearsToRetirement)));
    this.payoutEndAge = Math.max(rules.minPayoutEndAge.value, params.dePayoutEndAge ?? rules.minPayoutEndAge.value);
  }
  get portfolioValue(): number { return this.brokerage.portfolioValue + this.avd.portfolioValue + this.pensionCash; }
  get totalContributions(): number { return this.brokerage.totalContributions + this.avd.totalContributions; }
  get totalWithdrawals(): number { return this.spendingGross; }
  get totalTaxesPaid(): number { return this.brokerage.totalTaxesPaid + this.avd.totalTaxesPaid; }
  get totalCapitalGainsRealized(): number { return this.brokerage.totalCapitalGainsRealized + this.avd.totalCapitalGainsRealized; }
  get brokerageFinalValue(): number { return this.brokerage.portfolioValue + this.pensionCash; }
  get pensionFinalValue(): number { return this.avd.portfolioValue; }
  get brokerageTaxesPaid(): number { return this.brokerage.totalTaxesPaid; }
  get pensionTaxesPaid(): number { return this.avd.totalTaxesPaid; }
  get stateSubsidiesReceived(): number { return this.avd.totalZulagen; }
  get extraTaxRefundsReceived(): number { return this.avd.totalExtraTaxRefunds; }

  addInitialAmount(amount: number): void { this.brokerage.addContribution(amount, true, 1); }

  private otherIncome(index: number): number {
    const base = Math.max(0, this.params.otherRetirementIncome ?? 0);
    return this.params.useRealWithdrawal ? base * (1 + this.params.inflation / 100) ** index : base;
  }
  get hasLifetimeIncome(): boolean { return this.avd.hasLifetimeAnnuity; }

  private payPension(age: number, year: number, otherIncome: number, factor: number): WithdrawalResult {
    if (age < this.payoutAge) return EMPTY;
    this.avd.preparePayout(age, year, this.payoutEndAge, (this.params.deLumpSumPercent ?? 0) / 100,
      this.params.dePayoutMode ?? 'plan', this.params.deAnnuityMonthlyPer10k ?? AVD_DEFAULT_ANNUITY_MONTHLY_PER_10K, factor);
    const capital = this.avd.withdrawGross(this.avd.scheduledGross, otherIncome, factor);
    const annuity = this.avd.payAnnuity(otherIncome, factor);
    if (annuity.grossWithdrawal <= 0) return capital;
    return {
      grossWithdrawal: capital.grossWithdrawal + annuity.grossWithdrawal,
      netWithdrawal: capital.netWithdrawal + annuity.netWithdrawal,
      capitalGains: capital.capitalGains + annuity.capitalGains,
      taxesOwed: capital.taxesOwed + annuity.taxesOwed,
      costBasisSold: capital.costBasisSold + annuity.costBasisSold,
    };
  }

  onAccumulationYear(annualReturn: number, contribution: number, yearIndex: number, assetReturns?: readonly number[]): void {
    const year = (this.params.startYear ?? 2027) + yearIndex;
    const age = (this.params.currentAge ?? 30) + yearIndex;
    const factor = taxLimitFactor(this.params, yearIndex);
    this.avd.startNewTaxYear(year, age);
    // Accumulation earnings are unknown: retain withholding rather than assume zero other income.
    this.brokerage.startNewTaxYear(factor, year);
    this.brokerage.accrueYearFast(annualReturn, basiszinsForYear(year), this.accProfile, assetReturns);
    this.avd.applyReturn(annualReturn);
    const pension = this.payPension(age, year, this.otherIncome(yearIndex), factor);
    if (pension.netWithdrawal > 0) this.brokerage.addContribution(pension.netWithdrawal, false);
    const split = splitAnnualContribution(contribution, year, this.params.contributionSplitMode,
      this.params.manualAvdContribution ?? 1800, factor);
    let brokerage = split.brokerageContribution;
    if (split.avdOwnContribution > 0 && !this.avd.isPayingOut) {
      let children = 0;
      for (let i = 0; i < (this.params.childrenCount ?? 0); i++) {
        if (yearIndex < (this.params.deChildEligibilityYears?.[i] ?? 18)) children++;
      }
      const result = this.avd.addContribution(split.avdOwnContribution, children,
        this.params.accumulationMarginalTaxRate ?? 35, factor, this.params.deSubsidyEligible ?? true, age);
      brokerage += result.excessContribution;
      if (deParams.altersvorsorgedepot.guenstigerpruefung.reinvestTaxRefundInBrokerage) {
        this.brokerage.addContribution(result.extraTaxRefund, false);
      }
    } else brokerage += split.avdOwnContribution;
    this.brokerage.addContribution(brokerage);
  }

  applyRetirementReturn(annualReturn: number, yearIndex: number, assetReturns?: readonly number[]): number {
    if (this.pensionCash > 0) this.brokerage.addContribution(this.pensionCash, false);
    this.pensionCash = 0;
    const index = Math.trunc(this.params.yearsToRetirement) + yearIndex;
    const year = (this.params.startYear ?? 2027) + index;
    const age = (this.params.currentAge ?? 30) + index;
    const factor = taxLimitFactor(this.params, index);
    const other = this.otherIncome(index);
    this.avd.startNewTaxYear(year, age);
    this.brokerage.startNewTaxYear(factor, year, other);
    this.brokerage.accrueYearFast(annualReturn, basiszinsForYear(year), this.retProfile, assetReturns);
    this.avd.applyReturn(annualReturn);
    this.pensionPayment = this.payPension(age, year, other, factor);
    this.pensionCash = this.pensionPayment.netWithdrawal;
    this.brokerage.setOtherIncome(other + this.avd.taxablePayoutThisYear);
    return this.portfolioValue;
  }

  withdraw(requestedNet: number, _yearIndex = 0): WithdrawalResult {
    const requested = Math.max(0, requestedNet);
    const pensionSpent = Math.min(requested, this.pensionCash);
    const brokerage = this.brokerage.withdrawNet(Math.max(0, requested - pensionSpent), this.retProfile);
    const surplus = this.pensionCash - pensionSpent;
    if (surplus > 0) this.brokerage.addContribution(surplus, false);
    this.pensionCash = 0;
    const pension = this.pensionPayment;
    this.pensionPayment = EMPTY;
    const result = {
      grossWithdrawal: pensionSpent + pension.taxesOwed + brokerage.grossWithdrawal,
      netWithdrawal: pensionSpent + brokerage.netWithdrawal,
      capitalGains: pension.capitalGains + brokerage.capitalGains,
      taxesOwed: pension.taxesOwed + brokerage.taxesOwed,
      costBasisSold: pension.costBasisSold + brokerage.costBasisSold,
    };
    this.spendingGross += result.grossWithdrawal;
    return result;
  }
}
