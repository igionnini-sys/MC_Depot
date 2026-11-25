import deParams from '../params/de.json';
import type { FilingStatus, KirchensteuerRate } from '../types';

export interface TaxBracket { upTo: number | null; rate: number }

export function computeBracketTax(income: number, brackets: readonly TaxBracket[], limitFactor = 1): number {
  let tax = 0, prev = 0;
  for (const b of brackets) {
    const upper = b.upTo === null ? Infinity : b.upTo * limitFactor;
    if (income > prev) tax += Math.max(0, Math.min(income, upper) - prev) * b.rate;
    prev = upper;
    if (income <= upper) break;
  }
  return tax;
}

type GermanTariff = typeof deParams.incomeTaxTariff.years['2026'];

/** Future years retain the latest enacted schedule; inflation scaling is a planning assumption. */
export function germanTariffForYear(calendarYear = 2026): GermanTariff {
  if (calendarYear < 2025) throw new RangeError('German income-tax tables are available from 2025.');
  return calendarYear === 2025 ? deParams.incomeTaxTariff.years['2025'] : deParams.incomeTaxTariff.years['2026'];
}

export function computeGermanBasicIncomeTax(
  taxableIncome: number, filingStatus: FilingStatus = 'single', limitFactor = 1, calendarYear = 2026,
): number {
  if (taxableIncome <= 0) return 0;
  const z = germanTariffForYear(calendarYear);
  const split = filingStatus === 'couple' ? 2 : 1;
  const x = Math.floor(Math.max(0, taxableIncome) / split) / limitFactor;
  let tax: number;
  if (x <= z.grundfreibetrag) return 0;
  if (x <= z.zone2Upper) {
    const y = (x - z.grundfreibetrag) / 10000;
    tax = (z.zone2A * y + z.zone2B) * y;
  } else if (x <= z.zone3Upper) {
    const y = (x - z.zone2Upper) / 10000;
    tax = (z.zone3A * y + z.zone3B) * y + z.zone3C;
  } else if (x <= z.zone4Upper) {
    tax = z.zone4Rate * x - z.zone4Offset;
  } else {
    tax = z.zone5Rate * x - z.zone5Offset;
  }
  return split * Math.floor(Math.max(0, tax * limitFactor));
}

export function germanSolidaritySurcharge(
  incomeTax: number, filingStatus: FilingStatus = 'single', limitFactor = 1, calendarYear = 2026,
): number {
  if (incomeTax <= 0) return 0;
  const allowance = germanTariffForYear(calendarYear).soliAllowance * limitFactor * (filingStatus === 'couple' ? 2 : 1);
  const soli = deParams.solidarity;
  return Math.floor(Math.max(0, Math.min(incomeTax * soli.rate, (incomeTax - allowance) * soli.transitionRate)) * 100 + 1e-8) / 100;
}

/** §32a EStG including statutory rounding, Soli relief zone and optional church tax. */
export function computeGermanIncomeTax(
  taxableIncome: number, filingStatus: FilingStatus = 'single', kirchensteuer: KirchensteuerRate = 'none',
  limitFactor = 1, calendarYear = 2026,
): number {
  const est = computeGermanBasicIncomeTax(taxableIncome, filingStatus, limitFactor, calendarYear);
  const k = kirchensteuer === 'none' ? 0 : deParams.brokerage.kirchensteuerRates[kirchensteuer];
  return est * (1 + k) + germanSolidaritySurcharge(est, filingStatus, limitFactor, calendarYear);
}

export function computeIncrementalGermanIncomeTax(
  baseIncome: number, additionalIncome: number, filingStatus: FilingStatus = 'single',
  kirchensteuer: KirchensteuerRate = 'none', limitFactor = 1, calendarYear = 2026,
): number {
  const base = Math.max(0, baseIncome);
  return additionalIncome <= 0 ? 0 : Math.max(0,
    computeGermanIncomeTax(base + additionalIncome, filingStatus, kirchensteuer, limitFactor, calendarYear)
    - computeGermanIncomeTax(base, filingStatus, kirchensteuer, limitFactor, calendarYear));
}

/**
 * Inverts the rounded tariff by monotone fixed-point iteration. A plain bisection is
 * unsuitable at euro tax-rounding jumps, where net(gross) can briefly decrease.
 */
export function grossUpGermanIncomeTax(
  targetNet: number, maxGross: number, baseIncome: number, filingStatus: FilingStatus = 'single',
  kirchensteuer: KirchensteuerRate = 'none', limitFactor = 1, calendarYear = 2026, taxableShare = 1,
): number {
  if (targetNet <= 0 || maxGross <= 0) return 0;
  const base = Math.max(0, baseIncome);
  const baseTax = computeGermanIncomeTax(base, filingStatus, kirchensteuer, limitFactor, calendarYear);
  let gross = Math.min(targetNet, maxGross);
  for (let i = 0; i < 48; i++) {
    const tax = computeGermanIncomeTax(base + gross * taxableShare, filingStatus, kirchensteuer, limitFactor, calendarYear) - baseTax;
    const next = Math.min(maxGross, targetNet + tax);
    if (Math.abs(next - gross) < 1e-7) return next;
    gross = next;
  }
  return gross;
}
