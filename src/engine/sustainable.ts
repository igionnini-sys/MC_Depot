/**
 * Maximum sustainable withdrawal: the highest constant withdrawal (same basis as `params.withdrawal`:
 * today's money when `useRealWithdrawal`, net of tax in country regimes) that empties the portfolio
 * exactly at the end of the plan.
 *
 * Every scenario has its own maximum. Its p-th percentile is the withdrawal that (100 − p)% of the
 * scenarios can pay in full, so it is found by searching the withdrawal whose success rate is 1 − p/100,
 * always on the same scenarios (fixed seed, aligned random stream).
 */
import { runSimulation } from './simulation';
import type { SimulationRequest } from './types';

export interface SustainableWithdrawal {
  /** Percentile of the per-scenario maximum (5 = paid in full by 95% of the scenarios). */
  percentile: number;
  /** Annual withdrawal on the same basis as `params.withdrawal`. */
  annual: number;
}

export interface SustainableResult {
  values: SustainableWithdrawal[];
  scenarios: number;
}

export interface SustainableOptions {
  percentiles?: number[];
  /** Scenarios used by the search (fewer than the main run keeps it fast). */
  maxSimulations?: number;
  /** Search precision on the annual amount, in EUR. */
  tolerance?: number;
  onProgress?: (done: number, total: number) => void;
}

export function sustainableWithdrawals(req: SimulationRequest, opts: SustainableOptions = {}): SustainableResult {
  const percentiles = [...(opts.percentiles ?? [5, 10, 50])].sort((a, b) => a - b);
  const p = req.params;
  const scenarios = Math.max(1, Math.min(p.nSimulations, opts.maxSimulations ?? 1000));
  if (Math.trunc(p.yearsRetired) <= 0) return { values: [], scenarios };

  const seed = req.seed ?? ((Math.random() * 2 ** 32) >>> 0);
  const tolerance = opts.tolerance ?? 120;
  const cache = new Map<number, number>();
  let evaluations = 0;
  const expected = 12 + percentiles.length * 12;
  const successRate = (annual: number): number => {
    const key = Math.round(annual);
    const known = cache.get(key);
    if (known !== undefined) return known;
    const r = runSimulation({ ...req, seed, lite: true, params: { ...p, nSimulations: scenarios, withdrawal: key } });
    let ok = 0;
    for (let i = 0; i < r.success.length; i++) ok += r.success[i];
    const rate = ok / r.success.length;
    cache.set(key, rate);
    opts.onProgress?.(Math.min(++evaluations, expected - 1), expected);
    return rate;
  };

  // Upper bound that fails even the least demanding target.
  const lowestNeed = 1 - percentiles[percentiles.length - 1] / 100;
  let hi = Math.max(1200, p.withdrawal);
  for (let i = 0; i < 30 && successRate(hi) >= lowestNeed; i++) hi *= 2;

  const values: SustainableWithdrawal[] = [];
  for (const pct of percentiles) {
    const need = 1 - pct / 100;
    // Tightest known bracket: success(lo) >= need > success(top).
    let lo = 0;
    let top = hi;
    for (const [w, rate] of cache) {
      if (rate >= need && w > lo) lo = w;
      if (rate < need && w < top) top = w;
    }
    while (top - lo > Math.max(tolerance, lo * 0.01)) {
      // Interpolate on the success rates of the bracket (they fall roughly linearly), kept away from the
      // edges so the bracket always shrinks by at least a quarter.
      const rLo = successRate(lo);
      const rTop = successRate(top);
      const t = rLo > rTop ? (rLo - need) / (rLo - rTop) : 0.5;
      const mid = lo + (top - lo) * Math.min(0.75, Math.max(0.25, t));
      if (successRate(mid) >= need) lo = mid;
      else top = mid;
    }
    values.push({ percentile: pct, annual: Math.round(lo) });
  }
  opts.onProgress?.(expected, expected);
  return { values, scenarios };
}
