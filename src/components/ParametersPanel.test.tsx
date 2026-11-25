import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider, makeI18n } from '../i18n';
import { initialState } from '../state/store';
import type { CountryCode } from '../tax/types';
import { ParametersPanel } from './ParametersPanel';

function renderCountry(country: CountryCode, manual = false) {
  const state = initialState();
  state.params.taxCountry = country;
  state.params.contributionSplitMode = manual ? 'manual' : 'auto';
  return renderToStaticMarkup(
    <I18nProvider lang="it"><ParametersPanel state={state} dispatch={() => {}} /></I18nProvider>,
  );
}

describe('country-specific tax profile', () => {
  const t = makeI18n('it').t;
  const hasLabel = (html: string, label: string) => html.includes(`>${label}<`);

  it('shows the simple capital gains rate without unused personal fields', () => {
    const html = renderCountry('simplified');
    expect(hasLabel(html, t('capital_gains_tax_rate'))).toBe(true);
    expect(hasLabel(html, t('kirchensteuer'))).toBe(false);
    expect(hasLabel(html, t('index_tax_limits'))).toBe(false);
  });

  it('shows German tax and AVD settings only for Germany', () => {
    const html = renderCountry('de', true);
    expect(hasLabel(html, t('kirchensteuer'))).toBe(true);
    expect(hasLabel(html, t('children_count'))).toBe(true);
    expect(hasLabel(html, t('manual_avd_contribution'))).toBe(true);
    expect(hasLabel(html, t('it_manual_pension_contribution'))).toBe(false);
  });

  it('shows Italian pension settings without German personal fields', () => {
    const html = renderCountry('it', true);
    expect(hasLabel(html, t('acc_marginal_tax_rate'))).toBe(true);
    expect(hasLabel(html, t('it_manual_pension_contribution'))).toBe(true);
    expect(hasLabel(html, t('kirchensteuer'))).toBe(false);
    expect(hasLabel(html, t('children_count'))).toBe(false);
    expect(hasLabel(html, t('other_retirement_income'))).toBe(false);
  });

  it('shows the Dutch Box 3 allowance without pension contribution settings', () => {
    const html = renderCountry('nl', true);
    expect(hasLabel(html, t('nl_filing_status'))).toBe(true);
    expect(hasLabel(html, t('kirchensteuer'))).toBe(false);
    expect(hasLabel(html, t('acc_marginal_tax_rate'))).toBe(false);
    expect(hasLabel(html, t('contribution_split_mode'))).toBe(false);
  });
});
