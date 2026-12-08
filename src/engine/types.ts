import type { TaxSettings } from '../tax/types';

/** Asset as used by the editor and the engine. All percentages are in % (7.5 = 7.5%). */
export interface Asset {
  name: string;
  allocation: number;
  ter: number;
  /** Arithmetic mean annual nominal return before TER and tax; not CAGR. */
  return: number;
  /** Target standard deviation of the annual returns after clipping, before TER. */
  volatility: number;
  min_return: number;
  max_return: number;
  /** German legal wrapper; omitted uses the explicitly documented category default. */
  germanTaxTreatment?: 'equityFund' | 'mixedFund' | 'bondFund' | 'realEstateFund' | 'foreignRealEstateFund' | 'cash' | 'security' | 'goldDelivery';
  /** Annual distributed income in %, included in (not added to) the total return. */
  distributionYield?: number;
  /** Italian tax wrapper; omitted defaults to a fund, or bank cash for Cash. */
  italianTaxTreatment?: 'fund' | 'security' | 'governmentBond' | 'cash';
  /** Estimated qualifying government-bond share of a fund's gains and distributions (%). */
  italianGovernmentShare?: number;
}

export interface SimulationParams extends Partial<TaxSettings> {
  initialAmount: number;
  yearsToRetirement: number;
  yearsRetired: number;
  annualContribution: number;
  adjustContributionInflation: boolean;
  /** Annual inflation in % (2.5 = 2.5%). */
  inflation: number;
  useRealWithdrawal: boolean;
  /** Annual withdrawal; today's purchasing power if useRealWithdrawal. */
  withdrawal: number;
  /** Capital gains tax rate in %. */
  capitalGainsTaxRate: number;
  nSimulations: number;
}

export interface CorrelationSettings {
  enabled: boolean;
  /** Full correlation matrix ordered as `assets`; sub-matrices are extracted per phase. */
  assets: string[];
  matrix: number[][];
}

export interface SimulationRequest {
  params: SimulationParams;
  accumulationAssets: Asset[];
  retirementAssets: Asset[];
  correlation: CorrelationSettings | null;
  seed?: number;
  /** Skip the per-year trajectory (faster; used by searches that only need success rates). */
  lite?: boolean;
}

export interface TaxDetails {
  totalContributions: number;
  totalWithdrawals: number;
  totalTaxesPaid: number;
  totalCapitalGainsRealized: number;
  averageAnnualTax: number;
  totalYearsWithWithdrawals: number;
  finalWithdrawal: number;
  brokerageFinalValue?: number;
  pensionFinalValue?: number;
  brokerageTaxesPaid?: number;
  pensionTaxesPaid?: number;
  stateSubsidiesReceived?: number;
  extraTaxRefundsReceived?: number;
}

export interface SummaryStats {
  mean: number;
  median: number;
  min: number;
  max: number;
  std: number;
}

export interface ContainerTaxBreakdown {
  brokerageFinalMean: number;
  brokerageFinalMedian: number;
  pensionFinalMean: number;
  pensionFinalMedian: number;
  brokerageTaxesMean: number;
  pensionTaxesMean: number;
  stateSubsidiesMean: number;
  extraTaxRefundsMean: number;
  /** Medians across simulations: the values shown in the results. */
  brokerageTaxesMedian: number;
  pensionTaxesMedian: number;
  stateSubsidiesMedian: number;
  extraTaxRefundsMedian: number;
}

export interface TaxAnalysis {
  totalTaxes: SummaryStats;
  effectiveTaxRate: SummaryStats;
  avgFinalWithdrawal: number;
  containers?: ContainerTaxBreakdown;
}

export interface TrajectoryPercentiles {
  /** Nominal portfolio percentiles per year (index 0 = start, index yearsToRetirement = end of accumulation). */
  p10: Float64Array;
  p25: Float64Array;
  p50: Float64Array;
  p75: Float64Array;
  p90: Float64Array;
}

export interface SimulationResults {
  /** 1 only when every scheduled withdrawal was funded (including exact final depletion). */
  success: Uint8Array;
  /** Number of retirement years whose requested withdrawal was not funded. */
  shortfallYears: Uint16Array;
  /** End-of-accumulation value in today's euros. */
  accumulation: Float64Array;
  /** End-of-accumulation value, nominal. */
  accumulationNominal: Float64Array;
  /** Portfolio value at the end of retirement, nominal. */
  final: Float64Array;
  /** Average net (after-tax) withdrawal per simulation (today's euros if useRealWithdrawal, else nominal). */
  realWithdrawal: Float64Array;
  taxAnalysis: TaxAnalysis;
  correlationUsed: boolean;
  /** Yearly nominal wealth percentiles across accumulation and retirement. */
  trajectory: TrajectoryPercentiles;
}
