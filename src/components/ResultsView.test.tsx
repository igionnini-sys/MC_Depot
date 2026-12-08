import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { runSimulation } from '../engine/simulation';
import { cagr, percentile, totalDeposited, totalDepositedReal } from '../engine/stats';
import type { Asset, SimulationParams } from '../engine/types';
import { I18nProvider, makeI18n } from '../i18n';
import { DEFAULT_PARAMS } from '../state/store';
import { ResultsView } from './ResultsView';

const flatZeroReal: Asset = {
  name: 'Stocks',
  allocation: 100,
  ter: 0,
  return: 2.5,
  volatility: 0,
  min_return: 2.5,
  max_return: 2.5,
};

function renderResults(yearsRetired: number) {
  const params: SimulationParams = {
    ...DEFAULT_PARAMS,
    taxCountry: 'simplified',
    nSimulations: 10,
    initialAmount: 5000,
    annualContribution: 3000,
    adjustContributionInflation: true,
    inflation: 2.5,
    yearsToRetirement: 15,
    yearsRetired,
    withdrawal: 1000,
    useRealWithdrawal: true,
  };
  const results = runSimulation({
    params,
    accumulationAssets: [flatZeroReal],
    retirementAssets: [flatZeroReal],
    correlation: null,
    seed: 1,
  });
  const dep = totalDeposited(params.initialAmount, params.annualContribution, params.yearsToRetirement, params.adjustContributionInflation, params.inflation);
  const depReal = totalDepositedReal(params.initialAmount, params.annualContribution, params.yearsToRetirement, params.adjustContributionInflation, params.inflation);
  const bundle = {
    results,
    params,
    totalDeposited: dep,
    totalDepositedReal: depReal,
  };
  const html = renderToStaticMarkup(
    <I18nProvider lang="it">
      <ResultsView bundle={bundle} />
    </I18nProvider>,
  );
  return { html, results, dep, depReal };
}

describe('ResultsView regression checks', () => {
  it('computes 0.00% real CAGR at zero real return and uses country-agnostic effective tax help copy', () => {
    const { html, results, dep } = renderResults(25);
    const itI18n = makeI18n('it');
    const enI18n = makeI18n('en');

    // Nominal CAGR is positive while real CAGR matches 0,00% against real deposited capital.
    const nominalCagr = cagr(percentile(results.accumulationNominal, 50), dep, 15);
    expect(nominalCagr).toBeGreaterThan(0);
    expect(html).toContain(`${itI18n.num(nominalCagr, 2)}%`);
    expect(html).toContain('0,00%');

    expect(itI18n.t('avg_effective_tax_rate_help').toLowerCase()).not.toContain('bollo');
    expect(enI18n.t('avg_effective_tax_rate_help').toLowerCase()).not.toContain('stamp duty');

    // Withdrawal progression table includes year 25 when yearsRetired === 25.
    expect(html).toContain('>25<');
  });

  it('includes the final retirement year in the withdrawal progression table beyond 25 years', () => {
    const { html } = renderResults(30);
    expect(html).toContain('>26<');
    expect(html).toContain('>30<');
  });
});
