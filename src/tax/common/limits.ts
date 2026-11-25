import type { SimulationParams } from '../../engine/types';

/** Optional planning assumption, independent of enacted annual tax tables. */
export function taxLimitFactor(
  p: Pick<SimulationParams, 'inflation' | 'indexTaxLimitsToInflation' | 'taxLimitsInflationRate'>,
  yearFromStart: number,
): number {
  return p.indexTaxLimitsToInflation && yearFromStart > 0
    ? (1 + (p.taxLimitsInflationRate ?? p.inflation) / 100) ** yearFromStart
    : 1;
}
