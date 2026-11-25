import { describe, expect, it } from 'vitest';
import type { Asset } from '../../engine/types';
import { computeItalianPortfolioProfile, ItalianPositionBrokerage } from './brokerage';
import { runSimulation } from '../../engine/simulation';
import { DEFAULT_PARAMS } from '../../state/store';

function profile(treatment: NonNullable<Asset['italianTaxTreatment']>, governmentShare = 0) {
  return computeItalianPortfolioProfile([{ name: 'Test', allocation: 100, ter: 0, return: 0,
    volatility: 0, min_return: -100, max_return: 100, italianTaxTreatment: treatment,
    italianGovernmentShare: governmentShare }]);
}

function realizeLoss(account: ItalianPositionBrokerage, rule = profile('security')) {
  account.addContribution(1000);
  account.startYear(2027, rule, [-0.5]);
  expect(account.withdrawNet(10000).netWithdrawal).toBeCloseTo(499, 4);
}

describe('Italian administered brokerage', () => {
  it('taxes bank interest annually and finances the 0.20% duty', () => {
    const rule = profile('cash');
    const account = new ItalianPositionBrokerage(rule, 2027);
    account.addContribution(1000);
    account.startYear(2027, rule, [0.1]);
    expect(account.portfolioValue).toBeCloseTo(1071.852, 4);
    expect(account.totalTaxesPaid).toBeCloseTo(28.148, 4);
  });

  it('uses loss realized up to the fourth following year against ordinary security gains', () => {
    const rule = profile('security');
    const account = new ItalianPositionBrokerage(rule, 2027);
    realizeLoss(account, rule);
    account.addContribution(1000);
    account.startYear(2031, rule, [1]);
    expect(account.withdrawNet(10000).netWithdrawal).toBeCloseTo(1866, 3);
  });

  it('expires an unused loss after the fourth following year', () => {
    const rule = profile('security');
    const account = new ItalianPositionBrokerage(rule, 2027);
    realizeLoss(account, rule);
    account.addContribution(1000);
    account.startYear(2032, rule, [1]);
    expect(account.withdrawNet(10000).netWithdrawal).toBeCloseTo(1736, 3);
  });

  it('does not offset fund income with realized losses', () => {
    const security = profile('security'), fund = profile('fund');
    const account = new ItalianPositionBrokerage(security, 2027);
    realizeLoss(account, security);
    account.startYear(2028, fund, [0]);
    account.addContribution(1000);
    account.startYear(2029, fund, [1]);
    expect(account.withdrawNet(10000).netWithdrawal).toBeCloseTo(1736, 3);
  });

  it('applies the reduced rate to eligible bonds and the selected share of fund income', () => {
    for (const rule of [profile('governmentBond'), profile('fund', 100)]) {
      const account = new ItalianPositionBrokerage(rule, 2027);
      account.addContribution(1000);
      account.startYear(2027, rule, [1]);
      expect(account.withdrawNet(10000).netWithdrawal).toBeCloseTo(1871, 3);
    }
  });

  it('normalizes the public-bond portion of a fund loss before offsetting a security gain', () => {
    const fund = profile('fund', 100), security = profile('security');
    const account = new ItalianPositionBrokerage(fund, 2027);
    realizeLoss(account, fund);
    account.startYear(2028, security, [0]);
    account.addContribution(1000);
    account.startYear(2029, security, [1]);
    expect(account.withdrawNet(10000).netWithdrawal).toBeCloseTo(1798.5, 3);
  });

  it('taxes distributions when paid and reinvests the net without adding return twice', () => {
    const asset: Asset = { name: 'ETF', allocation: 100, ter: 0, return: 0, volatility: 0,
      min_return: -100, max_return: 100, italianTaxTreatment: 'fund', distributionYield: 10 };
    const rule = computeItalianPortfolioProfile([asset]);
    const account = new ItalianPositionBrokerage(rule, 2027);
    account.addContribution(1000);
    account.startYear(2027, rule, [0]);
    expect(account.portfolioValue).toBeCloseTo(972.052, 4);
    expect(account.totalTaxesPaid).toBeCloseTo(27.948, 4);
    expect(account.totalContributions).toBe(1000);
  });

  it('realizes gains when returning drifted positions to their target weights', () => {
    const assets: Asset[] = ['A', 'B'].map((name) => ({ name, allocation: 50, ter: 0, return: 0,
      volatility: 0, min_return: -100, max_return: 100, italianTaxTreatment: 'security' }));
    const rule = computeItalianPortfolioProfile(assets);
    const account = new ItalianPositionBrokerage(rule, 2027);
    account.addContribution(1000);
    account.startYear(2027, rule, [1, 0]);
    const before = account.totalTaxesPaid;
    account.startYear(2028, rule, [0, 0]);
    expect(account.totalTaxesPaid - before).toBeGreaterThan(20);
    expect(account.totalCapitalGainsRealized).toBeGreaterThan(100);
  });

  it('passes instrument classification and asset returns through the simulation', () => {
    const asset: Asset = { name: 'Test', allocation: 100, ter: 0, return: 100, volatility: 0,
      min_return: 100, max_return: 100, italianTaxTreatment: 'security' };
    const request = { params: { ...DEFAULT_PARAMS, taxCountry: 'it' as const, nSimulations: 1,
      initialAmount: 1000, annualContribution: 0, yearsToRetirement: 1, yearsRetired: 1,
      withdrawal: 10000, useRealWithdrawal: false }, accumulationAssets: [asset], retirementAssets: [asset],
      correlation: null, seed: 3 };
    const ordinary = runSimulation(request);
    const bond = { ...asset, italianTaxTreatment: 'governmentBond' as const };
    const reduced = runSimulation({ ...request, accumulationAssets: [bond], retirementAssets: [bond] });
    expect(reduced.realWithdrawal[0]).toBeGreaterThan(ordinary.realWithdrawal[0]);
    expect(reduced.taxAnalysis.totalTaxes.mean).toBeLessThan(ordinary.taxAnalysis.totalTaxes.mean);
  });
});
