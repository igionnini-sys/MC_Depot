import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../state/store';
import { runSimulation } from './simulation';
import { sustainableWithdrawals } from './sustainable';
import type { Asset, SimulationParams, SimulationRequest } from './types';

const fixed = (ret: number): Asset => ({ name: 'Stocks', allocation: 100, ter: 0, return: ret, volatility: 0, min_return: ret, max_return: ret });
const request = (params: Partial<SimulationParams>, asset: Asset): SimulationRequest => ({
  params: { ...DEFAULT_PARAMS, taxCountry: 'simplified', capitalGainsTaxRate: 0, inflation: 0, ...params },
  accumulationAssets: [asset], retirementAssets: [asset], correlation: null, seed: 9,
});

describe('maximum sustainable withdrawal', () => {
  it('matches the annuity formula when markets are certain', () => {
    // 100,000 at 5% for 20 years, withdrawn at each year end: W = C (1+r)^n r / ((1+r)^n - 1).
    const req = request({ initialAmount: 100000, annualContribution: 0, yearsToRetirement: 0, yearsRetired: 20, nSimulations: 50 }, fixed(5));
    const exact = (100000 * 1.05 ** 20 * 0.05) / (1.05 ** 20 - 1);
    const { values } = sustainableWithdrawals(req);
    expect(values.map((v) => v.percentile)).toEqual([5, 10, 50]);
    for (const v of values) {
      expect(v.annual).toBeLessThanOrEqual(exact + 1);
      expect(v.annual).toBeGreaterThan(exact - 130);
    }
  });

  it('spreads the capital evenly with zero returns, so the portfolio closes at zero', () => {
    const req = request({ initialAmount: 60000, annualContribution: 0, yearsToRetirement: 0, yearsRetired: 30, nSimulations: 20 }, fixed(0));
    const [p5] = sustainableWithdrawals(req).values;
    expect(p5.annual).toBeGreaterThan(2000 - 130);
    expect(p5.annual).toBeLessThanOrEqual(2000);
  });

  it('orders the percentiles and each one is funded by the expected share of scenarios', () => {
    const risky: Asset = { name: 'Stocks', allocation: 100, ter: 0.2, return: 7, volatility: 16, min_return: -45, max_return: 50 };
    const req: SimulationRequest = {
      params: { ...DEFAULT_PARAMS, taxCountry: 'it', yearsToRetirement: 20, yearsRetired: 25, nSimulations: 600 },
      accumulationAssets: [risky], retirementAssets: [risky], correlation: null, seed: 4,
    };
    const { values, scenarios } = sustainableWithdrawals(req);
    expect(scenarios).toBe(600);
    const [p5, p10, p50] = values;
    expect(p5.annual).toBeGreaterThan(0);
    expect(p5.annual).toBeLessThanOrEqual(p10.annual);
    expect(p10.annual).toBeLessThan(p50.annual);
    const rate = (w: number) => {
      const r = runSimulation({ ...req, lite: true, params: { ...req.params, withdrawal: w } });
      return r.success.reduce((a, b) => a + b, 0) / r.success.length;
    };
    expect(rate(p5.annual)).toBeGreaterThanOrEqual(0.95);
    expect(rate(p50.annual)).toBeGreaterThanOrEqual(0.5);
    expect(rate(p50.annual + 600)).toBeLessThan(0.5);
  });

  it('keeps each scenario on the same markets whatever the withdrawal', () => {
    const risky: Asset = { name: 'Stocks', allocation: 100, ter: 0, return: 6, volatility: 18, min_return: -45, max_return: 50 };
    const base = request({ yearsToRetirement: 10, yearsRetired: 25, nSimulations: 300, capitalGainsTaxRate: 26 }, risky);
    const low = runSimulation({ ...base, params: { ...base.params, withdrawal: 1000 } });
    const high = runSimulation({ ...base, params: { ...base.params, withdrawal: 40000 } });
    // Accumulation is untouched by the withdrawal: identical values mean identical random draws per scenario.
    expect(Array.from(high.accumulationNominal)).toEqual(Array.from(low.accumulationNominal));
  });
});
