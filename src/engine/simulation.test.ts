import { describe, expect, it } from 'vitest';
import { createNormal, createRng, isPositiveSemiDefinite, nearestCorrelationMatrix, psdFactor } from './random';
import { correlationSubmatrix, runSimulation, taxLimitFactor } from './simulation';
import { cagr, conditionalVaR, histogram, histogram2d, max, mean, min, percentile, std, totalDeposited, totalDepositedReal, valueAtRisk } from './stats';
import { TaxEngine } from './taxEngine';
import type { Asset, SimulationParams } from './types';
import { DEFAULT_PARAMS, initialState, isAllocationValid, migrateState, reducer, STORAGE_KEY, totalAllocation } from '../state/store';
import { createTaxSession, TAX_REGIMES } from '../tax/registry';

const stocks: Asset = { name: 'Stocks', allocation: 100, ter: 0, return: 7.5, volatility: 14.6, min_return: -37, max_return: 45 };

const base: SimulationParams = {
  initialAmount: 0, yearsToRetirement: 40, yearsRetired: 25, annualContribution: 6000,
  adjustContributionInflation: true, inflation: 2.5, useRealWithdrawal: true, withdrawal: 12000,
  capitalGainsTaxRate: 26, nSimulations: 2000,
};

describe('stats', () => {
  it('percentile matches numpy linear interpolation', () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([1, 2, 3, 4, 5], 10)).toBeCloseTo(1.4);
  });
  it('VaR / CVaR', () => {
    const v = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(valueAtRisk(v)).toBeCloseTo(5.95);
    expect(conditionalVaR(v)).toBeCloseTo(3);
  });
  it('total deposited (nominal and real)', () => {
    expect(totalDeposited(1000, 100, 3, false, 2)).toBe(1300);
    expect(totalDeposited(0, 100, 2, true, 10)).toBeCloseTo(210);
    // At 0% real return (nominal == inflation), real accumulation matches totalDepositedReal identically.
    for (const adjust of [true, false]) {
      const flatRealZero: Asset = { ...stocks, volatility: 0, return: 2.5, ter: 0 };
      const p: SimulationParams = {
        ...base,
        nSimulations: 1,
        initialAmount: 5000,
        annualContribution: 3000,
        adjustContributionInflation: adjust,
        inflation: 2.5,
        yearsToRetirement: 15,
        yearsRetired: 0,
      };
      const r = runSimulation({ params: p, accumulationAssets: [flatRealZero], retirementAssets: [flatRealZero], correlation: null, seed: 1 });
      const depReal = totalDepositedReal(p.initialAmount, p.annualContribution, p.yearsToRetirement, adjust, p.inflation);
      expect(r.accumulation[0]).toBeCloseTo(depReal, 6);
      expect(cagr(r.accumulation[0], depReal, p.yearsToRetirement)).toBeCloseTo(0, 6);
    }
  });
  it('handles empty arrays safely in min, max, histogram, and histogram2d', () => {
    expect(min([])).toBe(0);
    expect(max([])).toBe(0);
    const h = histogram([], 10);
    expect(h).toHaveLength(10);
    expect(h.every((b) => Number.isFinite(b.x0) && Number.isFinite(b.x1) && b.count === 0)).toBe(true);
    const h2 = histogram2d([], [], 5);
    expect(h2.cells).toEqual([]);
    expect(Number.isFinite(h2.wx) && Number.isFinite(h2.wy)).toBe(true);
  });
});

describe('random', () => {
  it('normal sampler has mean 0 and sd 1', () => {
    const n = createNormal(createRng(1));
    const x = Array.from({ length: 50000 }, n);
    expect(Math.abs(mean(x))).toBeLessThan(0.02);
    expect(std(x)).toBeCloseTo(1, 1);
  });
  it('factors a PSD matrix', () => {
    const m = [[1, 0.5], [0.5, 1]];
    const L = psdFactor(m);
    expect(L[1][0] * L[0][0]).toBeCloseTo(0.5);
  });
  it('repairs a non-PSD matrix', () => {
    const bad = [[1, 0.9, -0.9], [0.9, 1, 0.9], [-0.9, 0.9, 1]];
    expect(isPositiveSemiDefinite(bad)).toBe(false);
    const fixed = nearestCorrelationMatrix(bad);
    expect(isPositiveSemiDefinite(fixed)).toBe(true);
    expect(fixed[0][0]).toBeCloseTo(1);
  });
});

describe('tax engine', () => {
  it('taxes only the gain portion', () => {
    const t = new TaxEngine(26);
    t.addContribution(100000);
    t.applyReturns(1); // value 200k, basis 100k
    const w = t.withdraw(10000);
    expect(w.capitalGains).toBeCloseTo(5000);
    expect(w.taxesOwed).toBeCloseTo(1300);
    expect(w.netWithdrawal).toBeCloseTo(8700);
    expect(t.portfolioValue).toBeCloseTo(190000);
  });
});

describe('simulation', () => {
  it('deterministic with zero volatility', () => {
    const flat: Asset = { ...stocks, volatility: 0, return: 5, ter: 0 };
    const r = runSimulation({
      params: { ...base, nSimulations: 3, yearsRetired: 0, annualContribution: 0, initialAmount: 1000, yearsToRetirement: 10 },
      accumulationAssets: [flat], retirementAssets: [flat], correlation: null, seed: 1,
    });
    expect(r.accumulationNominal[0]).toBeCloseTo(1000 * 1.05 ** 10);
    expect(r.final[0]).toBeCloseTo(1000 * 1.05 ** 10);
    expect(r.trajectory.p50.length).toBe(11);
    expect(r.trajectory.p50[0]).toBe(1000);
    expect(r.trajectory.p50[5]).toBeCloseTo(1000 * 1.05 ** 5);
    expect(r.trajectory.p50[10]).toBeCloseTo(1000 * 1.05 ** 10);
    expect(r.trajectory.p10[10]).toBeCloseTo(r.trajectory.p90[10]);
  });

  it('trajectory percentiles are monotonic and match end-of-phase medians', () => {
    const r = runSimulation({
      params: { ...base, nSimulations: 400, yearsToRetirement: 15, yearsRetired: 10 },
      accumulationAssets: [stocks], retirementAssets: [stocks], correlation: null, seed: 99,
    });
    expect(r.trajectory.p50.length).toBe(26);
    for (let i = 0; i < r.trajectory.p50.length; i++) {
      expect(r.trajectory.p10[i]).toBeLessThanOrEqual(r.trajectory.p25[i] + 1e-6);
      expect(r.trajectory.p25[i]).toBeLessThanOrEqual(r.trajectory.p50[i] + 1e-6);
      expect(r.trajectory.p50[i]).toBeLessThanOrEqual(r.trajectory.p75[i] + 1e-6);
      expect(r.trajectory.p75[i]).toBeLessThanOrEqual(r.trajectory.p90[i] + 1e-6);
    }
    expect(r.trajectory.p50[15]).toBeCloseTo(percentile(r.accumulationNominal, 50), 6);
    expect(r.trajectory.p50[25]).toBeCloseTo(percentile(r.final, 50), 6);
  });

  it('deterministic retirement uses nominal returns without double-counting inflation', () => {
    const flat: Asset = { ...stocks, volatility: 0, return: 10, ter: 0 };
    const params: SimulationParams = {
      ...base,
      nSimulations: 1,
      initialAmount: 10000,
      annualContribution: 0,
      yearsToRetirement: 2,
      yearsRetired: 1,
      inflation: 2,
      useRealWithdrawal: true,
      withdrawal: 1000,
      capitalGainsTaxRate: 26,
    };
    const indep = runSimulation({ params, accumulationAssets: [flat], retirementAssets: [flat], correlation: null, seed: 1 });
    const corr = runSimulation({
      params,
      accumulationAssets: [flat],
      retirementAssets: [flat],
      correlation: { enabled: true, assets: ['Stocks'], matrix: [[1]] },
      seed: 1,
    });
    // Accumulation: 10,000 * 1.10^2 = 12,100 nominal; 12,100 / 1.02^2 = 11,630.14 real.
    expect(indep.accumulationNominal[0]).toBeCloseTo(12100, 2);
    expect(indep.accumulation[0]).toBeCloseTo(12100 / 1.02 ** 2, 2);
    // Retirement year 0: 12,100 * 1.10 = 13,310 nominal; withdrawal = 1,000 * 1.02^2 = 1,040.40 -> final = 12,269.60.
    expect(indep.final[0]).toBeCloseTo(13310 - 1040.4, 2);
    // Real net withdrawal in today's purchasing power: 1,000 * (1 - 0.26 * (3,310 / 13,310)) = 935.34.
    expect(indep.realWithdrawal[0]).toBeCloseTo(1000 * (1 - 0.26 * (3310 / 13310)), 2);
    // Independent and correlated engines use identical nominal retirement math.
    expect(corr.final[0]).toBeCloseTo(indep.final[0], 6);
  });

  it('indexes tax limits to inflation only when enabled', () => {
    expect(taxLimitFactor({ inflation: 2.5 }, 10)).toBe(1);
    expect(taxLimitFactor({ inflation: 2.5, indexTaxLimitsToInflation: false }, 10)).toBe(1);
    expect(taxLimitFactor({ inflation: 2.5, indexTaxLimitsToInflation: true }, 0)).toBe(1);
    expect(taxLimitFactor({ inflation: 2.5, indexTaxLimitsToInflation: true }, 10)).toBeCloseTo(1.025 ** 10, 8);
    expect(
      taxLimitFactor({ inflation: 2.5, indexTaxLimitsToInflation: true, taxLimitsInflationRate: 1.5 }, 10),
    ).toBeCloseTo(1.015 ** 10, 8);
  });

  it('is reproducible with a seed and gives a plausible success rate', () => {
    const req = { params: base, accumulationAssets: [stocks], retirementAssets: [stocks], correlation: null, seed: 42 };
    const a = runSimulation(req);
    const b = runSimulation(req);
    expect(a.final[10]).toBe(b.final[10]);
    const success = Array.from(a.final).filter((x) => x > 0).length / a.final.length;
    expect(success).toBeGreaterThan(0.2);
    expect(success).toBeLessThan(1);
  });

  it('correlated draws honour the matrix', () => {
    const bond: Asset = { name: 'Bond', allocation: 0, ter: 0, return: 3, volatility: 5, min_return: -100, max_return: 100 };
    const m = correlationSubmatrix(['Stocks', 'Bond'], [[1, 0.8], [0.8, 1]], ['Stocks', 'Bond']);
    expect(m[0][1]).toBe(0.8);
    const r = runSimulation({
      params: { ...base, nSimulations: 500 },
      accumulationAssets: [{ ...stocks, allocation: 50 }, { ...bond, allocation: 50 }],
      retirementAssets: [{ ...stocks, allocation: 50 }, { ...bond, allocation: 50 }],
      correlation: { enabled: true, assets: ['Stocks', 'Bond'], matrix: [[1, 0.8], [0.8, 1]] },
      seed: 7,
    });
    expect(r.correlationUsed).toBe(true);
    expect(r.accumulation.length).toBe(500);
  });

  it('simplified tax regime via registry is bit-for-bit identical with fixed seed', () => {
    const legacy = runSimulation({
      params: { ...base, nSimulations: 200 },
      accumulationAssets: [stocks],
      retirementAssets: [stocks],
      correlation: null,
      seed: 42,
    });
    const simplified = runSimulation({
      params: { ...DEFAULT_PARAMS, ...base, taxCountry: 'simplified', nSimulations: 200 },
      accumulationAssets: [stocks],
      retirementAssets: [stocks],
      correlation: null,
      seed: 42,
    });
    expect(Array.from(simplified.accumulationNominal)).toEqual(Array.from(legacy.accumulationNominal));
    expect(Array.from(simplified.final)).toEqual(Array.from(legacy.final));
    expect(Array.from(simplified.realWithdrawal)).toEqual(Array.from(legacy.realWithdrawal));
    expect(simplified.taxAnalysis.totalTaxes.mean).toBe(legacy.taxAnalysis.totalTaxes.mean);
  });

  it('migrates v1 state to v2 and populates default tax settings', () => {
    expect(STORAGE_KEY).toBe('finret.state.v2');
    expect(TAX_REGIMES.find((r) => r.code === 'simplified')?.implemented).toBe(true);
    const v1 = {
      params: {
        initialAmount: 5000,
        yearsToRetirement: 30,
        yearsRetired: 20,
        annualContribution: 4000,
        adjustContributionInflation: false,
        inflation: 3.2,
        useRealWithdrawal: true,
        withdrawal: 15000,
        capitalGainsTaxRate: 26,
        nSimulations: 5000,
      },
    };
    const migrated = migrateState(v1);
    expect(migrated.params.initialAmount).toBe(5000);
    expect(migrated.params.taxCountry).toBe('simplified');
    expect(migrated.params.currentAge).toBe(30);
    expect(migrated.params.startYear).toBe(2027);
    expect(migrated.params.filingStatus).toBe('single');
    expect(migrated.params.kirchensteuer).toBe('none');
    expect(migrated.params.childrenCount).toBe(0);
    expect(migrated.params.contributionSplitMode).toBe('auto');
    expect(migrated.params.taxLimitsInflationRate).toBe(3.2);
    const session = createTaxSession(migrated.params);
    session.addInitialAmount(1000);
    expect(session.portfolioValue).toBe(1000);
  });
});

describe('portfolio floor', () => {
  const minOf = (a: ArrayLike<number>) => Math.min(...Array.from(a));

  it('never reports a portfolio below zero, even when withdrawals exhaust it', () => {
    const risky: Asset = { name: 'Stocks', allocation: 100, ter: 0.3, return: 7, volatility: 16, min_return: -45, max_return: 50 };
    for (const taxCountry of ['simplified', 'de', 'it', 'nl'] as const) {
      const r = runSimulation({
        params: { ...DEFAULT_PARAMS, taxCountry, yearsToRetirement: 10, yearsRetired: 30, withdrawal: 60000, nSimulations: 400 },
        accumulationAssets: [risky], retirementAssets: [risky], correlation: null, seed: 11,
      });
      expect(minOf(r.final), taxCountry).toBeGreaterThanOrEqual(0);
      expect(minOf(r.accumulationNominal), taxCountry).toBeGreaterThanOrEqual(0);
      expect(minOf(r.trajectory.p10), taxCountry).toBeGreaterThanOrEqual(0);
      // The plan is clearly unaffordable: most scenarios end exactly at zero. Pension containers (DE/IT)
      // can keep capital that their payout rules do not release, so only fully liquid regimes are checked.
      if (taxCountry === 'simplified' || taxCountry === 'nl') expect(percentile(r.final, 50), taxCountry).toBe(0);
      const c = r.taxAnalysis.containers;
      if (c) expect(c.brokerageTaxesMedian, taxCountry).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('store invariants', () => {
  it('balances allocations to exact 100.00 and clamps dependent DE params', () => {
    let s = initialState();
    s = reducer(s, { type: 'resetAllocations', phase: 'accumulation' });
    s = reducer(s, { type: 'updateAsset', phase: 'accumulation', index: 0, patch: { allocation: 10 } });
    s = reducer(s, { type: 'updateAsset', phase: 'accumulation', index: 1, patch: { allocation: 20 } });
    s = reducer(s, { type: 'updateAsset', phase: 'accumulation', index: 2, patch: { allocation: 5 } });
    s = reducer(s, { type: 'balanceAllocations', phase: 'accumulation' });
    expect(totalAllocation(s.assets.accumulation)).toBe(100);
    expect(isAllocationValid(s.assets.accumulation)).toBe(true);

    s = reducer(s, { type: 'param', key: 'startYear', value: 2022 });
    s = reducer(s, { type: 'param', key: 'taxCountry', value: 'de' });
    expect(s.params.startYear).toBe(2025);

    s = reducer(s, { type: 'param', key: 'deStatutoryPensionAge', value: 62 });
    s = reducer(s, { type: 'param', key: 'dePayoutStartAge', value: 62 });
    s = reducer(s, { type: 'param', key: 'deStatutoryPensionAge', value: undefined });
    expect(s.params.dePayoutStartAge).toBe(65);
  });
});
