import { describe, expect, it } from 'vitest';
import { runSimulation } from '../../engine/simulation';
import type { Asset, SimulationParams } from '../../engine/types';
import { DEFAULT_PARAMS } from '../../state/store';
import {
  italianDefinedDurationYears,
  italianManualPensionContribution,
  italianMaxLumpSumShare,
  ItalianPensionFundContainer,
  italianPensionPayoutTaxRate,
  ItalyTaxSession,
} from './index';
import { computeItalianPortfolioProfile, ItalianPositionBrokerage } from './brokerage';

const zeroAsset = (name: string, allocation = 100, extra: Partial<Asset> = {}): Asset => ({
  name,
  allocation,
  ter: 0,
  return: 0,
  volatility: 0,
  min_return: -100,
  max_return: 200,
  ...extra,
});

describe('Italian audit regressions against statutory rules (review 2026-12-01)', () => {
  it('distinguishes standard (15%→9%) from L. 199/2025 fractional payout (20%→15%) rates', () => {
    // Standard (capital, lifelong annuity, ISTAT fixed-duration annuity, RITA): 15% - 0.30%/yr after 15y -> 9%
    expect(italianPensionPayoutTaxRate(5, 'defined')).toBeCloseTo(0.15, 6);
    expect(italianPensionPayoutTaxRate(15, 'defined')).toBeCloseTo(0.15, 6);
    expect(italianPensionPayoutTaxRate(20, 'defined')).toBeCloseTo(0.135, 6);
    expect(italianPensionPayoutTaxRate(35, 'defined')).toBeCloseTo(0.09, 6);
    expect(italianPensionPayoutTaxRate(50, 'defined')).toBeCloseTo(0.09, 6);

    // Erogazione frazionata (free duration ≥ 5y, L. 199/2025): 20% - 0.25%/yr after 15y -> 15%
    expect(italianPensionPayoutTaxRate(5, 'fractional')).toBeCloseTo(0.20, 6);
    expect(italianPensionPayoutTaxRate(15, 'fractional')).toBeCloseTo(0.20, 6);
    expect(italianPensionPayoutTaxRate(20, 'fractional')).toBeCloseTo(0.1875, 6);
    expect(italianPensionPayoutTaxRate(35, 'fractional')).toBeCloseTo(0.15, 6);
    expect(italianPensionPayoutTaxRate(50, 'fractional')).toBeCloseTo(0.15, 6);
  });

  it('uses ISTAT floored residual life expectancy for rendita a durata definita (COVIP 25/06/2026)', () => {
    expect(italianDefinedDurationYears(65)).toBe(21);
    expect(italianDefinedDurationYears(67)).toBe(19);
    expect(italianDefinedDurationYears(70)).toBe(17);

    const session = new ItalyTaxSession({
      ...DEFAULT_PARAMS,
      taxCountry: 'it',
      startYear: 2027,
      currentAge: 67,
      yearsToRetirement: 0,
      itPriorPensionYears: 15,
      itPensionAccessAge: 67,
      itPensionPayoutMode: 'defined',
      accumulationMarginalTaxRate: 0,
    });
    session.pensionFund.addContributionFast(19000, 0, 19000, 1);

    // 19 annual installments at age 67; first year at 15 years of participation -> 15% tax (1,000 * 0.85 = 850 net).
    session.applyRetirementReturn(0, 0);
    const first = session.withdraw(10000, 0);
    expect(first.netWithdrawal).toBeCloseTo(850, 6);
    expect(session.pensionFund.portfolioValue).toBeCloseTo(18000, 6);

    // Remaining 18 installments deplete the fund completely, with seniority continuing to accrue (rate drops below 15%).
    for (let y = 1; y < 19; y++) {
      session.applyRetirementReturn(0, y);
      const w = session.withdraw(10000, y);
      expect(w.netWithdrawal).toBeGreaterThan(850); // 16+ years of participation -> rate < 15%!
    }
    expect(session.pensionFund.portfolioValue).toBeCloseTo(0, 9);
  });

  it('supports up to 60% initial lump sum from 2026 taxed at 15%→9% even when combined with 20%→15% fractional installments', () => {
    expect(italianMaxLumpSumShare(2025)).toBeCloseTo(0.50, 6);
    expect(italianMaxLumpSumShare(2026)).toBeCloseTo(0.60, 6);

    const session = new ItalyTaxSession({
      ...DEFAULT_PARAMS,
      taxCountry: 'it',
      startYear: 2027,
      currentAge: 67,
      yearsToRetirement: 0,
      itPriorPensionYears: 15,
      itPensionAccessAge: 67,
      itPensionPayoutMode: 'fractional',
      itPensionPayoutYears: 5,
      itLumpSumPercent: 80, // Capped at statutory 60%!
      accumulationMarginalTaxRate: 0,
    });
    session.pensionFund.addContributionFast(10000, 0, 10000, 1);

    session.applyRetirementReturn(0, 0);
    const w0 = session.withdraw(20000, 0);
    // 60% lump sum = 6,000 € taxed at 15% (900 € tax -> 5,100 € net).
    // Remaining 4,000 € / 5 years = 800 € first fractional installment taxed at 20% (160 € tax -> 640 € net).
    expect(w0.taxesOwed).toBeCloseTo(900 + 160, 6);
    expect(w0.netWithdrawal).toBeCloseTo(5100 + 640, 6);
    expect(session.pensionFund.portfolioValue).toBeCloseTo(3200, 6);
  });

  it('continues accruing pension participation years during an early-retirement waiting period', () => {
    // Joins fund at 58, retires early at 62 after 4 years of contributions (< 5 years), waits until 67.
    const session = new ItalyTaxSession({
      ...DEFAULT_PARAMS,
      taxCountry: 'it',
      startYear: 2027,
      currentAge: 58,
      yearsToRetirement: 4,
      itPriorPensionYears: 0,
      itPensionAccessAge: 67,
      itPensionPayoutMode: 'defined',
      accumulationMarginalTaxRate: 0,
    });
    for (let y = 0; y < 4; y++) {
      session.onAccumulationYear(0, 1000, y);
    }
    expect(session.pensionFund.participationYears).toBe(4);

    // Ages 62..66 (5 gap years: ret y = 0..4): no payout yet, but membership stays open and accrues seniority.
    for (let y = 0; y < 5; y++) {
      session.applyRetirementReturn(0, y);
      expect(session.withdraw(10000, y).netWithdrawal).toBe(0);
    }
    // At age 67 (ret y = 5), participation has reached 9 years (>= 5), so the fund unlocks!
    session.applyRetirementReturn(0, 5);
    expect(session.pensionFund.participationYears).toBe(9);
    const wAt67 = session.withdraw(10000, 5);
    expect(wAt67.netWithdrawal).toBeGreaterThan(0);
  });

  it('defaults Gold and Commodities to ETC/securities (offsetting ETF losses) while Stocks/Bond/REIT default to funds', () => {
    const prof = computeItalianPortfolioProfile([
      zeroAsset('Stocks', 20),
      zeroAsset('Bond', 20),
      zeroAsset('REIT', 20),
      zeroAsset('Gold', 20),
      zeroAsset('Commodities', 10),
      zeroAsset('Cash', 10),
    ]);
    const byName = Object.fromEntries(prof.positions.map((p) => [p.name, p.treatment]));
    expect(byName).toEqual({
      Stocks: 'fund',
      Bond: 'fund',
      REIT: 'fund',
      Gold: 'security',
      Commodities: 'security',
      Cash: 'cash',
    });

    // Realize €500 loss on an equity ETF, then earn €500 gain on Gold (default ETC): loss offsets the Gold gain!
    const etfRule = computeItalianPortfolioProfile([zeroAsset('Stocks', 100)]);
    const goldRule = computeItalianPortfolioProfile([zeroAsset('Gold', 100)]);
    const account = new ItalianPositionBrokerage(etfRule, 2027);
    account.addContribution(1000);
    account.startYear(2027, etfRule, [-0.5]); // ETF drops to 500 (-500 loss), minus 0.20% duty -> 499
    account.withdrawNet(10000); // Realizes the ~500 ETF loss into zainetto fiscale
    account.addContribution(500);
    account.startYear(2028, goldRule, [1.0]); // Gold doubles 500 -> 1,000 (+500 gain); 2 € stamp duty
    const out = account.withdrawNet(10000);
    // Entire ~500 Gold gain is sheltered by the prior ETF loss -> zero capital-gains tax on withdrawal!
    expect(out.taxesOwed).toBeCloseTo(0, 5);
    expect(out.netWithdrawal).toBeCloseTo(998, 4);
  });

  it('rebalances drifted positions via contributions and withdrawals before triggering taxable sales', () => {
    const assets = [zeroAsset('Stocks', 50), zeroAsset('Bond', 50)];
    const rule = computeItalianPortfolioProfile(assets);
    const account = new ItalianPositionBrokerage(rule, 2027);
    account.addContribution(1000); // 500 Stocks, 500 Bond
    // Stocks +20% (600), Bond 0% (500); stamp duty = 2.20 €
    account.startYear(2027, rule, [0.2, 0]);
    const taxesAfterDuty = account.totalTaxesPaid;

    // Fresh contribution of 200 € is directed into underweight Bond so 2028 startYear needs ZERO rebalancing sales!
    account.addContribution(200);
    account.startYear(2028, rule, [0, 0]);
    const expected2028DutyOnly = (account.portfolioValue / (1 - 0.002)) * 0.002;
    // Only the 2028 stamp duty (plus tiny gain on selling for duty) was paid — no 26% tax on a €50 Stocks rebalance!
    expect(account.totalTaxesPaid - taxesAfterDuty).toBeLessThan(expected2028DutyOnly + 0.5);
  });

  it('realizes latent 26% gains when switching Bond governmentShare between accumulation and retirement', () => {
    const corpBond = computeItalianPortfolioProfile([zeroAsset('Bond', 100, { italianGovernmentShare: 0 })]);
    const btpBond = computeItalianPortfolioProfile([zeroAsset('Bond', 100, { italianGovernmentShare: 100 })]);
    const account = new ItalianPositionBrokerage(corpBond, 2027);
    account.addContribution(1000);
    account.startYear(2027, corpBond, [1.0]); // Doubles to ~1,996 (latent gain ~998 accrued at 26% regime)
    const taxesBeforeSwitch = account.totalTaxesPaid;

    // Switching in 2028 to a 100% white-list fund sells the corporate bond fund at 26% (~259 € tax), not 12.5%!
    account.startYear(2028, btpBond, [0]);
    expect(account.totalTaxesPaid - taxesBeforeSwitch).toBeGreaterThan(250);
  });

  it('preserves unrecovered non-deducted pension contributions across partial withdrawals in a drawdown', () => {
    // €8,000 non-deducted + €2,000 deducted = €10,000
    const pf = new ItalianPensionFundContainer(15);
    pf.addContributionFast(10000, 33, 2000, 1);
    pf.applyReturn(-0.5, false); // Value = €5,000 (-€5,000 loss)

    // Withdraw €2,500 at the bottom: 100% exempt (uses €2,500 of the €8,000 non-deducted pool, leaving €5,500).
    const w1 = pf.withdrawGross(2500);
    expect(w1.taxesOwed).toBe(0);

    // Remaining €2,500 doubles (+100% -> €5,000; offset by lossCarry -> €0 return tax).
    pf.applyReturn(1.0, false);
    expect(pf.portfolioValue).toBeCloseTo(5000, 6);

    // Total withdrawn across w1 + w2 = €7,500 <= €8,000 non-deducted contributions -> w2 must also owe €0 tax!
    const w2 = pf.withdrawGross(5000);
    expect(w2.taxesOwed).toBeCloseTo(0, 6);
  });

  it('defaults manual Italian pension contribution to the statutory cap instead of the €1,800 German AVD default', () => {
    const baseParams: SimulationParams = { ...DEFAULT_PARAMS, taxCountry: 'it', startYear: 2027 };
    expect(italianManualPensionContribution(baseParams)).toBe(5300);
    expect(italianManualPensionContribution({ ...baseParams, startYear: 2025 }, 2025)).toBe(5164.57);
    expect(italianManualPensionContribution({ ...baseParams, itManualPensionContribution: 1800 })).toBe(1800);
    expect(italianManualPensionContribution({ ...baseParams, manualAvdContribution: 0 })).toBe(0);
  });

  it('runs 10,000 Italian Monte Carlo simulations within performance budget', () => {
    const params: SimulationParams = {
      ...DEFAULT_PARAMS,
      taxCountry: 'it',
      nSimulations: 10000,
      yearsToRetirement: 30,
      yearsRetired: 25,
      annualContribution: 7200,
      withdrawal: 15000,
    };
    const assets = [
      zeroAsset('Stocks', 60, { return: 7, volatility: 16, ter: 0.2 }),
      zeroAsset('Bond', 30, { return: 3.2, volatility: 6.3, ter: 0.1, italianGovernmentShare: 50 }),
      zeroAsset('Gold', 10, { return: 5, volatility: 16, ter: 0.12 }),
    ];
    const t0 = performance.now();
    const res = runSimulation({ params, accumulationAssets: assets, retirementAssets: assets, correlation: null, seed: 42 });
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(1500);
    expect(Number.isFinite(res.taxAnalysis.totalTaxes.median)).toBe(true);
    expect(res.taxAnalysis.totalTaxes.min).toBeGreaterThanOrEqual(0);
  });
});
