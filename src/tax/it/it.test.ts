import { describe, expect, it } from 'vitest';
import { runSimulation } from '../../engine/simulation';
import type { Asset } from '../../engine/types';
import { DEFAULT_PARAMS } from '../../state/store';
import {
  ItalianPensionFundContainer,
  italianPensionDeductionLimit,
  italianPensionPayoutTaxRate,
  ItalyTaxSession,
  splitItalianContribution,
} from './index';
import { computeItalianPortfolioProfile, ItalianPositionBrokerage } from './brokerage';

describe('Italy tax engine — Step 5 acceptance tests', () => {
  it('computes pension fund payout tax rate (15%→9% standard, 20%→15% fractional)', () => {
    expect(italianPensionPayoutTaxRate(10)).toBeCloseTo(0.15, 6);
    expect(italianPensionPayoutTaxRate(15)).toBeCloseTo(0.15, 6);
    expect(italianPensionPayoutTaxRate(25)).toBeCloseTo(0.12, 6);
    expect(italianPensionPayoutTaxRate(35)).toBeCloseTo(0.09, 6);
    expect(italianPensionPayoutTaxRate(45)).toBeCloseTo(0.09, 6);
    expect(italianPensionPayoutTaxRate(15, 'fractional')).toBeCloseTo(0.20, 6);
    expect(italianPensionPayoutTaxRate(25, 'fractional')).toBeCloseTo(0.175, 6);
    expect(italianPensionPayoutTaxRate(35, 'fractional')).toBeCloseTo(0.15, 6);
  });

  it('applies 0.20% stamp duty before end-of-year contribution and 26% capital gains tax with gross-up', () => {
    const rule = computeItalianPortfolioProfile([{ name: 'Stocks', allocation: 100, ter: 0, return: 0,
      volatility: 0, min_return: -100, max_return: 100, italianTaxTreatment: 'security' }]);
    const brok = new ItalianPositionBrokerage(rule, 2027);
    brok.addContribution(100000);
    // Paying the 220 € duty also realizes a small taxable capital gain.
    brok.startYear(2027, rule, [0.1]);
    expect(brok.totalTaxesPaid).toBeGreaterThan(220);
    expect(brok.portfolioValue).toBeCloseTo(110000 - brok.totalTaxesPaid, 5);

    // Net withdrawal of 10,000 € via gross-up
    const w = brok.withdrawNet(10000);
    expect(w.netWithdrawal).toBeCloseTo(10000, 2);
    expect(w.grossWithdrawal).toBeGreaterThan(10000);
  });

  it('uses calendar-year deduction limits and keeps manually allocated excess in the fund', () => {
    expect(italianPensionDeductionLimit(2025)).toBe(5164.57);
    expect(italianPensionDeductionLimit(2026)).toBe(5300);
    const split = splitItalianContribution(8000, 'auto');
    expect(split.pensionContribution).toBeCloseTo(5300, 2);
    expect(split.brokerageContribution).toBeCloseTo(2700, 2);
    expect(splitItalianContribution(8000, 'manual', 8000).pensionContribution).toBe(8000);

    const pf = new ItalianPensionFundContainer();
    pf.addContributionFast(8000, 38, 5300);
    expect(pf.portfolioValue).toBeCloseTo(8000, 2);
    expect(pf.totalTaxRefunds).toBeCloseTo(5300 * 0.38, 2);
  });

  it('runs ItalyTaxSession in full simulation and populates container breakdown', () => {
    const session = new ItalyTaxSession({
      ...DEFAULT_PARAMS,
      taxCountry: 'it',
      annualContribution: 8000,
      accumulationMarginalTaxRate: 38,
    });
    session.onAccumulationYear(0.05, 8000, 0);
    expect(session.pensionFund.portfolioValue).toBeCloseTo(5300, 2);
    // 2,700 € of savings above the deductible limit plus the reinvested IRPEF saving (5,300 € × 38%).
    expect(session.brokerage.portfolioValue).toBeCloseTo(2700 + 5300 * 0.38, 2);

    const stocks: Asset = {
      name: 'Stocks',
      allocation: 100,
      ter: 0.2,
      return: 7,
      volatility: 14,
      min_return: -35,
      max_return: 40,
    };
    const res = runSimulation({
      params: { ...DEFAULT_PARAMS, taxCountry: 'it', nSimulations: 50, annualContribution: 8000 },
      accumulationAssets: [stocks],
      retirementAssets: [stocks],
      correlation: null,
      seed: 77,
    });
    expect(res.taxAnalysis.containers).toBeDefined();
    expect(res.taxAnalysis.containers!.extraTaxRefundsMean).toBeGreaterThan(0);
    expect(res.taxAnalysis.containers!.pensionFinalMean + res.taxAnalysis.containers!.brokerageFinalMean).toBeGreaterThan(0);
  });

  it('uses the year of each contribution across the 2026 change', () => {
    const session = new ItalyTaxSession({ ...DEFAULT_PARAMS, taxCountry: 'it', startYear: 2025 });
    session.onAccumulationYear(0, 8000, 0);
    session.onAccumulationYear(0, 8000, 1);
    expect(session.pensionFund.totalContributions).toBeCloseTo(5164.57 + 5300, 2);
  });

  it('taxes fund returns annually and excludes non-deducted contributions and net returns from the payout base', () => {
    const pf = new ItalianPensionFundContainer();
    pf.addContributionFast(8000, 35, 5300);
    pf.applyReturn(0.1);
    expect(pf.portfolioValue).toBeCloseTo(8640, 2);
    expect(pf.totalTaxesPaid).toBeCloseTo(160, 2);
    const payout = pf.withdrawGross(8640);
    expect(payout.taxesOwed).toBeCloseTo(5300 * 0.15, 2);
    expect(pf.totalContributions).toBe(8000);
  });

  it('calculates a partial net payout using the taxable share and preserves cumulative contributions', () => {
    const pf = new ItalianPensionFundContainer();
    pf.addContributionFast(8000, 35, 5300);
    pf.applyReturn(0.1);
    const result = pf.withdrawNet(2500);
    expect(result.netWithdrawal).toBeCloseTo(2500, 6);
    expect(result.taxesOwed).toBeCloseTo(result.grossWithdrawal * (5300 / 8640) * 0.15, 6);
    expect(pf.totalContributions).toBe(8000);
  });

  it('uses the assumed public-bond share in the fund return tax', () => {
    const pf = new ItalianPensionFundContainer(0, 1);
    pf.addContributionFast(1000, 35);
    pf.applyReturn(0.1);
    expect(pf.totalTaxesPaid).toBeCloseTo(12.5, 2);
  });

  it('does not tax a contribution at payout when it was not deducted', () => {
    const pf = new ItalianPensionFundContainer();
    pf.addContributionFast(1000, 0, 5300, 0);
    expect(pf.totalTaxRefunds).toBe(0);
    expect(pf.withdrawGross(1000).taxesOwed).toBe(0);
  });

  it('carries an annual fund loss against a later return without treating recovered principal as tax-exempt gains', () => {
    const pf = new ItalianPensionFundContainer();
    pf.addContributionFast(1000, 35);
    pf.applyReturn(-0.5);
    pf.applyReturn(1);
    expect(pf.totalTaxesPaid).toBe(0);
    expect(pf.withdrawGross(1000).taxesOwed).toBeCloseTo(150, 2);
  });

  it('does not treat the fund as freely accessible before five years of participation', () => {
    const session = new ItalyTaxSession({ ...DEFAULT_PARAMS, taxCountry: 'it', accumulationMarginalTaxRate: 0 });
    session.onAccumulationYear(0, 1000, 0);
    session.applyRetirementReturn(0);
    expect(session.withdraw(1000).netWithdrawal).toBe(0);
    expect(session.pensionFund.portfolioValue).toBe(1000);
  });

  it('waits for the access age even with enough participation years', () => {
    const session = new ItalyTaxSession({ ...DEFAULT_PARAMS, taxCountry: 'it', itPriorPensionYears: 5,
      currentAge: 60, yearsToRetirement: 1, itPensionAccessAge: 67, itPensionPayoutMode: 'fractional', itPensionPayoutYears: 5, accumulationMarginalTaxRate: 0 });
    session.onAccumulationYear(0, 1000, 0);
    // Retired at 61: ages 61–66 receive nothing from the fund.
    for (let year = 0; year < 6; year++) {
      session.applyRetirementReturn(0, year);
      expect(session.withdraw(1000, year).netWithdrawal).toBe(0);
    }
    expect(session.pensionFund.portfolioValue).toBe(1000);
    // At 67 the first of five installments is paid.
    session.applyRetirementReturn(0, 6);
    expect(session.withdraw(1000, 6).netWithdrawal).toBeGreaterThan(0);
    expect(session.pensionFund.portfolioValue).toBeCloseTo(800, 6);
  });

  it('pays only the scheduled installment and reinvests any surplus without counting a new external contribution', () => {
    const session = new ItalyTaxSession({ ...DEFAULT_PARAMS, taxCountry: 'it', itPriorPensionYears: 5,
      itPensionPayoutMode: 'fractional', itPensionPayoutYears: 5, accumulationMarginalTaxRate: 0 });
    session.onAccumulationYear(0, 5000, 0);
    session.applyRetirementReturn(0);
    const first = session.withdraw(100, 0);
    expect(first.netWithdrawal).toBeCloseTo(100, 6);
    expect(session.pensionFund.portfolioValue).toBeCloseTo(4000, 6);
    // Fractional payout under L. 199/2025: 1,000 € gross taxed at 20% = 800 € net; 100 € spent, 700 € reinvested.
    expect(session.brokerage.portfolioValue).toBeCloseTo(700, 6);
    expect(session.totalContributions).toBe(5000);
    expect(session.totalWithdrawals).toBeCloseTo(300, 6);
    session.applyRetirementReturn(0);
    const second = session.withdraw(10000, 1);
    expect(session.pensionFund.portfolioValue).toBeCloseTo(3000, 6);
    expect(second.netWithdrawal).toBeLessThan(2000);
  });

  it('pays five annual installments and does not allow the 2026 payout before its introduction', () => {
    const session = new ItalyTaxSession({ ...DEFAULT_PARAMS, taxCountry: 'it', startYear: 2025, yearsToRetirement: 0,
      currentAge: 67, itPriorPensionYears: 5, itPensionPayoutMode: 'fractional', itPensionPayoutYears: 5 });
    session.pensionFund.addContributionFast(5000, 0, 5300, 0);
    session.applyRetirementReturn(0);
    expect(session.withdraw(10000, 0).netWithdrawal).toBe(0);
    for (let year = 1; year <= 5; year++) {
      session.applyRetirementReturn(0);
      expect(session.withdraw(10000, year).netWithdrawal).toBeCloseTo(1000, 5);
    }
    expect(session.pensionFund.portfolioValue).toBeCloseTo(0, 6);
  });

  it('reinvests an installment even when no spending is requested', () => {
    const session = new ItalyTaxSession({ ...DEFAULT_PARAMS, taxCountry: 'it', itPriorPensionYears: 5,
      itPensionPayoutMode: 'fractional', itPensionPayoutYears: 5, accumulationMarginalTaxRate: 0 });
    session.onAccumulationYear(0, 5000, 0);
    session.applyRetirementReturn(0);
    expect(session.withdraw(0, 0).netWithdrawal).toBe(0);
    expect(session.brokerage.portfolioValue).toBeCloseTo(800, 6);
    expect(session.pensionFund.portfolioValue).toBeCloseTo(4000, 6);
    expect(session.totalContributions).toBe(5000);
  });

  it('reflects the access age and installment limits in full simulation success', () => {
    const asset: Asset = { name: 'Stocks', allocation: 100, ter: 0, return: 0, volatility: 0, min_return: 0, max_return: 0 };
    const params = { ...DEFAULT_PARAMS, taxCountry: 'it' as const, nSimulations: 1, currentAge: 66, yearsToRetirement: 1,
      yearsRetired: 1, annualContribution: 5000, inflation: 0, withdrawal: 750, itPriorPensionYears: 5,
      itPensionPayoutMode: 'fractional' as const, itPensionPayoutYears: 5, itPensionAccessAge: 70, accumulationMarginalTaxRate: 0 };
    const request = { params, accumulationAssets: [asset], retirementAssets: [asset], correlation: null, seed: 1 };
    expect(runSimulation(request).success[0]).toBe(0);
    expect(runSimulation({ ...request, params: { ...params, itPensionAccessAge: 67 } }).success[0]).toBe(1);
    expect(runSimulation({ ...request, params: { ...params, withdrawal: 850, itPensionAccessAge: 67 } }).success[0]).toBe(0);
  });

  it('reinvests the IRPEF saved by the deduction in the brokerage account', () => {
    const session = new ItalyTaxSession({ ...DEFAULT_PARAMS, taxCountry: 'it', startYear: 2027, accumulationMarginalTaxRate: 33 });
    session.onAccumulationYear(0, 5000, 0);
    expect(session.pensionFund.portfolioValue).toBe(5000);
    expect(session.brokerage.portfolioValue).toBeCloseTo(1650, 6);
    expect(session.extraTaxRefundsReceived).toBeCloseTo(1650, 6);
    // The refund is the saver's own money coming back, not a new external contribution.
    expect(session.totalContributions).toBe(5000);
  });

  it('pays the fund by default at the statutory age, so savings in it are not locked', () => {
    const asset: Asset = { name: 'Stocks', allocation: 100, ter: 0, return: 0, volatility: 0, min_return: 0, max_return: 0 };
    const params = { ...DEFAULT_PARAMS, taxCountry: 'it' as const, nSimulations: 1, currentAge: 37, yearsToRetirement: 30,
      yearsRetired: 20, annualContribution: 5000, initialAmount: 0, inflation: 0, withdrawal: 6000 };
    const r = runSimulation({ params, accumulationAssets: [asset], retirementAssets: [asset], correlation: null, seed: 1 });
    expect(r.success[0]).toBe(1);
    expect(r.taxAnalysis.containers!.pensionFinalMedian).toBeCloseTo(0, 6);
  });
});

