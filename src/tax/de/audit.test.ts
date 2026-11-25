import { describe, expect, it } from 'vitest';
import { runSimulation } from '../../engine/simulation';
import type { Asset, SimulationParams } from '../../engine/types';
import { DEFAULT_PARAMS } from '../../state/store';
import { computeGermanBasicIncomeTax, computeGermanIncomeTax, germanSolidaritySurcharge, grossUpGermanIncomeTax } from '../common/progressive';
import { AltersvorsorgedepotContainer } from './altersvorsorgedepot';
import { basiszinsForYear, computePortfolioTaxProfile, GermanBrokerageContainer, type PortfolioTaxProfile } from './brokerage';
import { computeAvdSubsidyAndGuenstigerpruefung } from './guenstigerpruefung';
import { GermanyTaxSession } from './index';

const flat: Asset = { name: 'Stocks', allocation: 100, return: 0, volatility: 0, ter: 0, min_return: -100, max_return: 200 };
const plain: PortfolioTaxProfile = { weightedTeilfreistellung: 0, fundShare: 0, fundTeilfreistellung: 0 };
const equity: PortfolioTaxProfile = { weightedTeilfreistellung: .3, fundShare: 1, fundTeilfreistellung: .3 };
const params: SimulationParams = {
  ...DEFAULT_PARAMS, taxCountry: 'de', startYear: 2027, currentAge: 30, nSimulations: 1,
  initialAmount: 0, yearsToRetirement: 1, yearsRetired: 5, annualContribution: 1800,
  adjustContributionInflation: false, inflation: 0, useRealWithdrawal: false,
  withdrawal: 1000, accumulationMarginalTaxRate: 30, contributionSplitMode: 'manual', manualAvdContribution: 1800,
};
const simulate = (patch: Partial<SimulationParams>) => runSimulation({
  params: { ...params, ...patch }, accumulationAssets: [flat], retirementAssets: [flat], correlation: null, seed: 1,
});

describe('German audit regressions against statutory examples (review 2026-11-25)', () => {
  it('uses the published 2026 Basiszins and dated exact income-tax tariffs', () => {
    expect(basiszinsForYear(2026)).toBe(.032);
    expect(computeGermanBasicIncomeTax(12348, 'single', 1, 2026)).toBe(0);
    expect(computeGermanBasicIncomeTax(12348.99, 'single', 1, 2026)).toBe(0);
    expect(computeGermanBasicIncomeTax(40000, 'single', 1, 2025)).toBe(7320);
    expect(computeGermanBasicIncomeTax(40000, 'single', 1, 2026)).toBe(7209);
    expect(computeGermanBasicIncomeTax(40000, 'couple', 1, 2026)).toBe(3140);
    expect(computeGermanIncomeTax(100000)).toBeCloseTo(32115.16, 2); // Soli still in its relief zone.
  });

  it('applies the Soli exemption and transition zone', () => {
    expect(germanSolidaritySurcharge(20350)).toBe(0);
    expect(germanSolidaritySurcharge(20351)).toBe(.11);
    expect(germanSolidaritySurcharge(25000)).toBeCloseTo(553.35, 2);
    expect(germanSolidaritySurcharge(40700, 'couple')).toBe(0);
  });

  it('grosses up correctly across rounding jumps, splitting, Soli and church tax', () => {
    for (const filing of ['single', 'couple'] as const) for (const church of ['none', '8', '9'] as const) {
      for (const base of [0, 12348, 40000, 100000, 300000]) for (const net of [100, 10000, 100000]) {
        const gross = grossUpGermanIncomeTax(net, 1e7, base, filing, church);
        const received = gross - (computeGermanIncomeTax(base + gross, filing, church) - computeGermanIncomeTax(base, filing, church));
        expect(received).toBeCloseTo(net, 4);
      }
    }
  });

  it('caps deduction at 1800 plus allowances even when own contributions are 6840', () => {
    const r = computeAvdSubsidyAndGuenstigerpruefung(6840, 0, 30);
    expect(r.deductionBase).toBe(2340);
    expect(r.extraTaxRefund).toBe(162);
    expect(computeAvdSubsidyAndGuenstigerpruefung(120, 1).childZulage).toBe(120);
    expect(computeAvdSubsidyAndGuenstigerpruefung(119.99, 1).totalZulage).toBe(0);
    expect(computeAvdSubsidyAndGuenstigerpruefung(1800, 1, 30, 1, true, false).totalBenefit).toBe(0);
  });

  it('reinvests the tax refund without counting it as investor contributions', () => {
    const s = new GermanyTaxSession(params);
    s.onAccumulationYear(0, 1800, 0);
    expect(s.extraTaxRefundsReceived).toBe(162);
    expect(s.brokerageFinalValue).toBe(162);
    expect(s.portfolioValue).toBe(2502);
    expect(s.totalContributions).toBe(1800);
  });

  it('expires child eligibility and awards the young-saver bonus only once', () => {
    const s = new GermanyTaxSession({ ...params, childrenCount: 1, deChildEligibilityYears: [1] });
    s.onAccumulationYear(0, 1800, 0);
    s.onAccumulationYear(0, 1800, 1);
    expect(s.stateSubsidiesReceived).toBe(1380);
    const young = new GermanyTaxSession({ ...params, currentAge: 24 });
    young.onAccumulationYear(0, 1800, 0);
    young.onAccumulationYear(0, 1800, 1);
    expect(young.stateSubsidiesReceived).toBe(1280);
  });

  it('taxes only the funded component when unfunded contributions have no gain', () => {
    const avd = new AltersvorsorgedepotContainer();
    avd.startNewTaxYear(2027, 40);
    avd.addContribution(6840);
    avd.startNewTaxYear(2052, 65);
    const w = avd.withdrawGross(7380, 40000);
    // 2026 projected tariff: T(42340) - T(40000), on funded capital 1800 + 540 only.
    expect(w.taxesOwed).toBe(750);
    expect(avd.totalContributions).toBe(6840);
  });

  it('applies the 12-year/age-62 rule to gains on the unfunded component', () => {
    const avd = new AltersvorsorgedepotContainer();
    avd.startNewTaxYear(2027, 40);
    avd.addContribution(6840);
    avd.applyReturn(1);
    avd.startNewTaxYear(2052, 65);
    avd.preparePayout(65, 2052);
    avd.withdrawGross(14760, 40000);
    expect(avd.taxablePayoutThisYear).toBeCloseTo(7200, 8); // 4680 funded + 50% of the 5040 unfunded gain.
  });

  it('does not count inaccessible pension capital as a successful early-retirement plan', () => {
    const r = simulate({ accumulationMarginalTaxRate: 0 });
    expect(r.final[0]).toBe(2340);
    expect(r.realWithdrawal[0]).toBe(0);
    expect(r.success[0]).toBe(0);
    expect(r.shortfallYears[0]).toBe(5);
  });

  it('counts exact final depletion as success and missing later payments as failure', () => {
    const exact = simulate({ initialAmount: 1000, annualContribution: 0, yearsToRetirement: 0, yearsRetired: 1 });
    expect(exact.final[0]).toBe(0);
    expect(exact.success[0]).toBe(1);
    const short = simulate({ initialAmount: 1000, annualContribution: 0, yearsToRetirement: 0, yearsRetired: 3 });
    expect(short.success[0]).toBe(0);
    expect(short.shortfallYears[0]).toBe(2);
    expect(short.realWithdrawal[0]).toBeCloseTo(1000 / 3);
  });

  it('preserves realized losses across tax years', () => {
    const depot = new GermanBrokerageContainer({ profile: plain });
    depot.addContribution(10000);
    depot.accrueYearFast(-.2, 0, plain);
    depot.withdrawGross(4000, plain);
    expect(depot.lossCarryforward).toBe(1000);
    depot.startNewTaxYear();
    depot.accrueYearFast(1.5, 0, plain);
    const sale = depot.withdrawGross(depot.portfolioValue, plain);
    expect(sale.taxesOwed).toBe(791.25);
  });

  it('refunds tax already assessed when a later same-year sale realizes a loss', () => {
    const depot = new GermanBrokerageContainer({ profile: plain, useFifo: true });
    depot.addContribution(10000);
    depot.accrueYearFast(1, 0, plain);
    depot.withdrawGross(10000, plain); // 5000 gain: (5000-1000)*26.375% = 1055
    expect(depot.totalTaxesPaid).toBe(1055);
    depot.accrueYearFast(-.75, 0, plain);
    const loss = depot.withdrawGross(depot.portfolioValue, plain);
    expect(loss.taxesOwed).toBeCloseTo(-659.375, 4);
    expect(depot.totalTaxesPaid).toBeCloseTo(395.625, 4);
  });

  it('taxes bank interest annually and reinvests only the net interest', () => {
    const cash = computePortfolioTaxProfile([{ ...flat, name: 'Cash' }]);
    const s = new GermanyTaxSession({ ...params, startYear: 2026, annualContribution: 0 }, cash, cash);
    s.addInitialAmount(100000);
    s.onAccumulationYear(.05, 0, 0);
    expect(s.totalTaxesPaid).toBe(1055);
    expect(s.portfolioValue).toBe(103945);
    expect(s.brokerage.costBasis).toBe(103945);
  });

  it('assesses Vorabpauschale independently for profitable and losing funds, next January', () => {
    const profile = computePortfolioTaxProfile([{ ...flat, allocation: 50 }, { ...flat, name: 'Bond', allocation: 50 }]);
    const depot = new GermanBrokerageContainer({ profile, calendarYear: 2026 });
    depot.addContribution(100000);
    depot.startNewTaxYear(1, 2026);
    depot.accrueYearFast(0, .032, profile, [.1, -.1]);
    expect(depot.pendingVorabpauschale).toBe(1120);
    expect(depot.totalTaxesPaid).toBe(0);
    depot.startNewTaxYear(1, 2027);
    expect(depot.pendingVorabpauschale).toBe(0);
    expect(depot.accumulatedVorabpauschale).toBe(1120);
    expect(depot.allowanceRemaining).toBe(216);
  });

  it('prorates December fund purchases instead of fully exempting them', () => {
    const depot = new GermanBrokerageContainer({ profile: equity, calendarYear: 2026 });
    depot.startNewTaxYear(1, 2026);
    depot.accrueYearFast(.05, .032, equity);
    depot.addContribution(100000);
    expect(depot.pendingVorabpauschale).toBeCloseTo(100000 / 1.05 * .032 * .7 / 12, 7);
    expect(depot.totalTaxesPaid).toBe(0);
  });

  it('funds advance taxes by real sales without deducting the tax from latent capital gains', () => {
    const depot = new GermanBrokerageContainer({ profile: equity, calendarYear: 2026 });
    depot.addContribution(100000);
    depot.startNewTaxYear(1, 2026);
    depot.accrueYearFast(.05, .032, equity);
    expect(depot.portfolioValue).toBe(105000);
    depot.startNewTaxYear(1, 2027);
    expect(depot.totalTaxesPaid).toBeGreaterThanOrEqual(149.81);
    expect(depot.costBasis).toBeLessThan(100000);
    expect(depot.portfolioValue + depot.totalTaxesPaid).toBeCloseTo(105000, 7);
  });

  it('does not tax the same minimum fund gain twice on sale', () => {
    const depot = new GermanBrokerageContainer({ profile: equity, calendarYear: 2026 });
    depot.addContribution(100000);
    depot.startNewTaxYear(1, 2026);
    depot.accrueYearFast(.01, .032, equity);
    depot.startNewTaxYear(1, 2027);
    expect(depot.withdrawGross(depot.portfolioValue, equity).taxesOwed).toBe(0);
  });

  it('uses progressive taxation where it is more favorable for retirement capital income', () => {
    const depot = new GermanBrokerageContainer({ profile: plain });
    depot.addContribution(10000);
    depot.accrueYearFast(1, 0, plain);
    depot.startNewTaxYear(1, 2027, 0);
    const w = depot.withdrawGross(20000, plain);
    expect(w.taxesOwed).toBe(0); // 10000 gain - 1000 allowance < 12348 basic exemption.
  });

  it('taxes distributions annually without adding them again to total return', () => {
    const profile = computePortfolioTaxProfile([{ ...flat, distributionYield: 5 }]);
    const depot = new GermanBrokerageContainer({ profile });
    depot.addContribution(100000);
    depot.accrueYearFast(.05, .032, profile);
    expect(depot.totalTaxesPaid).toBeCloseTo(659.375, 5); // (5000 * .7 - 1000) * .26375
    expect(depot.portfolioValue).toBeCloseTo(105000 - 659.375, 5);
    expect(depot.pendingVorabpauschale).toBe(0);
  });

  it('realizes tax when switching the retirement allocation to bank cash', () => {
    const stocks = computePortfolioTaxProfile([flat]);
    const cash = computePortfolioTaxProfile([{ ...flat, name: 'Cash' }]);
    const s = new GermanyTaxSession({ ...params, annualContribution: 0, yearsToRetirement: 1 }, stocks, cash);
    s.addInitialAmount(100000);
    s.onAccumulationYear(1, 0, 0);
    s.applyRetirementReturn(0, 0);
    expect(s.totalTaxesPaid).toBeGreaterThan(15000);
    expect(s.brokerage.costBasis).toBeCloseTo(s.brokerage.portfolioValue, 2);
  });

  it('distinguishes qualifying long-held gold from ordinary ETCs', () => {
    const gold = computePortfolioTaxProfile([{ ...flat, name: 'Gold', germanTaxTreatment: 'goldDelivery' }]);
    const depot = new GermanBrokerageContainer({ profile: gold, calendarYear: 2026 });
    depot.addContribution(100000);
    depot.startNewTaxYear(1, 2026, 40000);
    depot.accrueYearFast(.1, .032, gold);
    depot.startNewTaxYear(1, 2027, 40000);
    expect(depot.withdrawGross(depot.portfolioValue, gold).taxesOwed).toBe(0);
  });

  it('caps the one-off payment once and schedules the remaining capital until at least age 85', () => {
    const avd = new AltersvorsorgedepotContainer();
    avd.addContribution(1800);
    avd.applyReturn(100000 / 2340 - 1);
    const first = avd.withdrawLumpSum(.5);
    expect(first.grossWithdrawal).toBeCloseTo(30000);
    expect(avd.withdrawLumpSum(.3).grossWithdrawal).toBe(0);
    const plan = new AltersvorsorgedepotContainer();
    plan.addContribution(1800);
    plan.applyReturn(100000 / 2340 - 1);
    plan.preparePayout(65, 2027, 85, .3);
    expect(plan.scheduledGross).toBeCloseTo(32800); // 30000 once + .8 * 70000 / 20
    plan.withdrawGross(plan.scheduledGross);
    plan.startNewTaxYear(2028, 66);
    plan.preparePayout(66, 2028, 85, .3);
    expect(plan.scheduledGross).toBeCloseTo(2800);
  });

  it('reinvests compulsory pension payments in excess of requested spending', () => {
    const s = new GermanyTaxSession({ ...params, currentAge: 64, dePayoutStartAge: 65, accumulationMarginalTaxRate: 0 });
    s.onAccumulationYear(0, 1800, 0);
    s.applyRetirementReturn(0, 0);
    const w = s.withdraw(0);
    expect(w.netWithdrawal).toBe(0);
    expect(s.avd.totalWithdrawals).toBeCloseTo(93.6); // .8 * 2340 / 20
    expect(s.brokerage.portfolioValue).toBeCloseTo(93.6);
    expect(s.totalContributions).toBe(1800);
    expect(s.portfolioValue).toBeCloseTo(2340);
    expect(s.totalWithdrawals).toBe(0); // Internal pension-to-depot transfers are not spending.
  });

  it('applies exemption rates to each instrument gain instead of allocation-weighted gains', () => {
    const profile = computePortfolioTaxProfile([{ ...flat, allocation: 50 }, { ...flat, name: 'Bond', allocation: 50 }]);
    const depot = new GermanBrokerageContainer({ profile });
    depot.addContribution(100000);
    depot.accrueYearFast(.5, .032, profile, [1, 0]);
    expect(depot.withdrawGross(depot.portfolioValue, profile).taxesOwed).toBe(8967.5);
  });

  it('delivers a net target when a sale refunds earlier same-year tax', () => {
    const depot = new GermanBrokerageContainer({ profile: plain });
    depot.addContribution(10000);
    depot.accrueYearFast(1, 0, plain);
    depot.withdrawGross(10000, plain);
    depot.accrueYearFast(-.75, 0, plain);
    expect(depot.withdrawNet(1000, plain).netWithdrawal).toBeCloseTo(1000, 2);
  });

  it('grosses down a deep loss refund without oscillating or overspending the net target', () => {
    const depot = new GermanBrokerageContainer({ profile: plain });
    depot.addContribution(100000);
    depot.accrueYearFast(1, 0, plain);
    depot.withdrawGross(100000, plain);
    depot.accrueYearFast(-.99, 0, plain);
    const withdrawal = depot.withdrawNet(1000, plain);
    expect(withdrawal.grossWithdrawal).toBeLessThan(100);
    expect(withdrawal.netWithdrawal).toBeCloseTo(1000, 2);
  });

  it('uses the following year allowance for advance fund income', () => {
    const depot = new GermanBrokerageContainer({ profile: equity, calendarYear: 2026 });
    depot.addContribution(100000);
    depot.startNewTaxYear(1, 2026);
    depot.accrueYearFast(.05, .032, equity);
    depot.startNewTaxYear(2, 2027);
    expect(depot.totalTaxesPaid).toBe(0);
    expect(depot.allowanceRemaining).toBe(432);
  });

  it('taxes short-held qualifying gold as private-sale income using the known retirement income', () => {
    const profile = computePortfolioTaxProfile([{ ...flat, name: 'Gold', germanTaxTreatment: 'goldDelivery' }]);
    const depot = new GermanBrokerageContainer({ profile, calendarYear: 2026 });
    depot.addContribution(100000);
    depot.startNewTaxYear(1, 2026, 40000);
    depot.accrueYearFast(.1, .032, profile);
    expect(depot.withdrawGross(depot.portfolioValue, profile).taxesOwed).toBe(3339);
  });

  it('allows the confirmed early statutory-pension exception and forces latest start at 70', () => {
    const early = new GermanyTaxSession({ ...params, currentAge: 62, dePayoutStartAge: 63,
      deStatutoryPensionAge: 63, accumulationMarginalTaxRate: 0 });
    early.onAccumulationYear(0, 1800, 0);
    early.applyRetirementReturn(0, 0);
    expect(early.avd.totalWithdrawals).toBeGreaterThan(0);
    const latest = new GermanyTaxSession({ ...params, currentAge: 69, dePayoutStartAge: 90,
      accumulationMarginalTaxRate: 0 });
    latest.onAccumulationYear(0, 1800, 0);
    latest.applyRetirementReturn(0, 0);
    expect(latest.avd.totalWithdrawals).toBeGreaterThan(0);
  });

  it('conserves money across mandatory payouts, reinvestments, subsidies and taxes', () => {
    const r = simulate({ currentAge: 64, initialAmount: 100000, annualContribution: 1000,
      manualAvdContribution: 1000, yearsToRetirement: 3 });
    const containers = r.taxAnalysis.containers!;
    const expected = 103000 + containers.stateSubsidiesMean + containers.extraTaxRefundsMean
      - 5 * 1000 - r.taxAnalysis.totalTaxes.mean;
    expect(r.success[0]).toBe(1);
    expect(r.final[0]).toBeCloseTo(expected, 7);
  });

  it('rejects unsupported historical years instead of silently applying a later tariff', () => {
    expect(() => simulate({ startYear: 2024 })).toThrow('from 2025');
  });
});
