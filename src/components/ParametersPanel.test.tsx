import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider, makeI18n } from '../i18n';
import { initialState, isAllocationValid, reducer, totalAllocation } from '../state/store';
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
    // Payout plan by default: end age shown, annuity factor hidden.
    expect(hasLabel(html, t('de_payout_mode'))).toBe(true);
    expect(hasLabel(html, t('de_payout_end'))).toBe(true);
    expect(hasLabel(html, t('de_annuity_factor'))).toBe(false);
  });

  it('shows the annuity factor instead of the end age for a German lifelong annuity', () => {
    const state = initialState();
    state.params.taxCountry = 'de';
    state.params.dePayoutMode = 'annuity';
    const html = renderToStaticMarkup(<I18nProvider lang="it"><ParametersPanel state={state} dispatch={() => {}} /></I18nProvider>);
    expect(hasLabel(html, t('de_annuity_factor'))).toBe(true);
    expect(hasLabel(html, t('de_payout_end'))).toBe(false);
    // Factors shown in the usual RF notation, default RF30 selected.
    expect(html).toContain('>RF26<');
    expect(html).toMatch(/<option value="30" selected="">RF30<\/option>/);
  });

  it('keeps a saved non-standard Rentenfaktor selectable', () => {
    const state = initialState();
    state.params.taxCountry = 'de';
    state.params.dePayoutMode = 'annuity';
    state.params.deAnnuityMonthlyPer10k = 27.5;
    const html = renderToStaticMarkup(<I18nProvider lang="it"><ParametersPanel state={state} dispatch={() => {}} /></I18nProvider>);
    expect(html).toMatch(/<option value="27.5" selected="">RF27,5<\/option>/);
  });

  it('shows Italian pension settings without German personal fields', () => {
    const html = renderCountry('it', true);
    expect(hasLabel(html, t('acc_marginal_tax_rate'))).toBe(true);
    expect(hasLabel(html, t('it_manual_pension_contribution'))).toBe(true);
    expect(hasLabel(html, t('it_payout_mode'))).toBe(true);
    expect(hasLabel(html, t('it_lump_sum'))).toBe(true);
    // Default Italian mode is ISTAT fixed-duration annuity, so free fractional years input is hidden.
    expect(hasLabel(html, t('it_pension_payout_years'))).toBe(false);
    // Manual Italian contribution defaults to €5,300 rather than the German €1,800 AVD cap.
    expect(html).toContain('value="5300"');
    expect(hasLabel(html, t('kirchensteuer'))).toBe(false);
    expect(hasLabel(html, t('children_count'))).toBe(false);
    expect(hasLabel(html, t('other_retirement_income'))).toBe(false);
  });

  it('shows free fractional duration years when Italian fractional payout mode is selected', () => {
    const state = initialState();
    state.params.taxCountry = 'it';
    state.params.itPensionPayoutMode = 'fractional';
    const html = renderToStaticMarkup(<I18nProvider lang="it"><ParametersPanel state={state} dispatch={() => {}} /></I18nProvider>);
    expect(hasLabel(html, t('it_pension_payout_years'))).toBe(true);
  });

  it('shows the Dutch Box 3 allowance without pension contribution settings', () => {
    const html = renderCountry('nl', true);
    expect(hasLabel(html, t('nl_filing_status'))).toBe(true);
    expect(hasLabel(html, t('kirchensteuer'))).toBe(false);
    expect(hasLabel(html, t('acc_marginal_tax_rate'))).toBe(false);
    expect(hasLabel(html, t('contribution_split_mode'))).toBe(false);
  });

  it('shows derived retirement timeline summary', () => {
    const html = renderCountry('simplified');
    expect(html).toContain(t('timeline_summary', 70, 2067, 95, 2092));
  });
});

describe('portfolio allocation normalization', () => {
  it('rescales active allocations proportionally to exact 100%', () => {
    let state = initialState();
    state = reducer(state, { type: 'resetAllocations', phase: 'accumulation' });
    state = reducer(state, { type: 'updateAsset', phase: 'accumulation', index: 0, patch: { allocation: 10 } });
    state = reducer(state, { type: 'updateAsset', phase: 'accumulation', index: 1, patch: { allocation: 10 } });
    state = reducer(state, { type: 'updateAsset', phase: 'accumulation', index: 2, patch: { allocation: 10 } });

    const normalized = reducer(state, { type: 'normalizeAllocations', phase: 'accumulation' });
    expect(totalAllocation(normalized.assets.accumulation)).toBeCloseTo(100, 6);
    expect(isAllocationValid(normalized.assets.accumulation)).toBe(true);
    expect(totalAllocation(normalized.assets.retirement)).toBeCloseTo(100, 6);
  });
});
