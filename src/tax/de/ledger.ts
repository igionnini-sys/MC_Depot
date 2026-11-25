import { computeGermanIncomeTax } from '../common/progressive';
import deParams from '../params/de.json';
import type { FilingStatus, KirchensteuerRate } from '../types';

/** One annual assessment shared by all instruments in the simulated taxpayer's depot. */
export class GermanCapitalIncomeLedger {
  private carry = 0;
  private privateCarry = 0;
  private income = 0;
  private privateIncome = 0;
  private assessed = 0;
  private year = 2026;
  private factor = 1;
  private otherIncome: number | undefined;
  private baseTax = 0;

  constructor(
    readonly rate: number, readonly filingStatus: FilingStatus,
    readonly church: KirchensteuerRate,
    readonly unknownIncomeMarginalRate = 0,
  ) {}

  get allowance(): number {
    return deParams.brokerage.sparerPauschbetrag[this.filingStatus] * this.factor;
  }
  get allowanceRemaining(): number { return Math.max(0, this.allowance - Math.max(0, this.income - this.carry)); }
  get lossCarryforward(): number { return Math.max(0, this.carry - this.income); }

  startYear(factor = 1, year = 2026, otherIncome?: number): void {
    this.carry = Math.max(0, this.carry - this.income);
    this.privateCarry = Math.max(0, this.privateCarry - this.privateIncome);
    this.income = this.privateIncome = this.assessed = 0;
    this.factor = factor;
    this.year = year;
    this.otherIncome = otherIncome;
    this.baseTax = otherIncome === undefined ? 0 : computeGermanIncomeTax(Math.max(0, otherIncome), this.filingStatus, this.church, factor, year);
  }

  private tax(income: number, privateIncome: number): number {
    const taxable = Math.max(0, income - this.carry - this.allowance);
    const privateNet = Math.max(0, privateIncome - this.privateCarry);
    const privateTaxable = privateNet >= deParams.brokerage.privateSales.annualExemption * this.factor ? privateNet : 0;
    if (taxable <= 0 && privateTaxable <= 0) return 0;
    const base = Math.max(0, this.otherIncome ?? 0);
    const privateBaseTax = privateTaxable > 0
      ? computeGermanIncomeTax(base + privateTaxable, this.filingStatus, this.church, this.factor, this.year) : this.baseTax;
    const privateTax = this.otherIncome === undefined ? privateTaxable * this.unknownIncomeMarginalRate
      : privateTaxable > 0 ? privateBaseTax - this.baseTax : 0;
    const flat = taxable * this.rate;
    const capitalTax = this.otherIncome === undefined ? flat : Math.min(flat,
      Math.max(0, computeGermanIncomeTax(base + privateTaxable + taxable, this.filingStatus, this.church, this.factor, this.year) - privateBaseTax));
    return privateTax + capitalTax;
  }

  preview(income: number, privateIncome = 0): number {
    return this.tax(this.income + income, this.privateIncome + privateIncome) - this.assessed;
  }

  record(income: number, privateIncome = 0): number {
    this.income += income;
    this.privateIncome += privateIncome;
    const tax = this.tax(this.income, this.privateIncome);
    const delta = tax - this.assessed;
    this.assessed = tax;
    return delta;
  }

  setOtherIncome(otherIncome: number): number {
    if (otherIncome === this.otherIncome) return 0;
    this.otherIncome = Math.max(0, otherIncome);
    this.baseTax = computeGermanIncomeTax(this.otherIncome, this.filingStatus, this.church, this.factor, this.year);
    const tax = this.tax(this.income, this.privateIncome);
    const delta = tax - this.assessed;
    this.assessed = tax;
    return delta;
  }
}
