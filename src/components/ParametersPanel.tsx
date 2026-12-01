/** Simulation parameters (port of UIComponents.render_general_parameters + correlation sidebar). */
import { useState } from 'react';
import { SCENARIO_KEYS, type ScenarioKey } from '../config';
import type { SimulationParams } from '../engine/types';
import { useI18n, type TranslationKey } from '../i18n';
import type { Action, AppState } from '../state/store';
import { italianDefinedDurationYears, italianManualPensionContribution, italianPensionAccessAge } from '../tax/it';
import { TAX_REGIMES } from '../tax/registry';
import type { ContributionSplitMode, CountryCode, DePayoutMode, FilingStatus, ItPayoutMode, KirchensteuerRate } from '../tax/types';
import { CorrelationDialog } from './CorrelationDialog';
import { Alert, Card, Collapsible, NumberField, Select, Switch } from './ui';

export function ParametersPanel({ state, dispatch }: { state: AppState; dispatch: (a: Action) => void }) {
  const { t, lang, eur, num } = useI18n();
  const p = state.params;
  const country = p.taxCountry ?? 'simplified';
  const [showCorr, setShowCorr] = useState(false);
  const set = (key: keyof SimulationParams) => (value: number | boolean | string) => dispatch({ type: 'param', key, value });

  const currentAge = p.currentAge ?? 30;
  const startYear = p.startYear ?? 2027;
  const retAge = currentAge + p.yearsToRetirement;
  const retYear = startYear + p.yearsToRetirement;
  const endAge = retAge + p.yearsRetired;
  const endYear = retYear + p.yearsRetired;

  const infl = p.inflation / 100;
  const firstRealW = p.withdrawal * (1 + infl) ** p.yearsToRetirement;
  const lastRealW = p.withdrawal * (1 + infl) ** (p.yearsToRetirement + Math.max(0, p.yearsRetired - 1));
  const nomAtRet = p.withdrawal / (1 + infl) ** p.yearsToRetirement;
  const nomAtEnd = p.withdrawal / (1 + infl) ** (p.yearsToRetirement + p.yearsRetired);

  // Rentenfaktor (RF): monthly lifelong annuity in EUR per EUR 10,000 converted (RF30 = 30 EUR).
  const rentenfaktor = p.deAnnuityMonthlyPer10k ?? 30;
  const rentenfaktorOptions = Array.from(new Set([...Array.from({ length: 21 }, (_, i) => 20 + i), rentenfaktor])).sort((a, b) => a - b);

  const manualRequested = country === 'it'
    ? italianManualPensionContribution(p, startYear)
    : (p.manualAvdContribution ?? 1800);
  const manualPension = Math.min(manualRequested, p.annualContribution);
  const manualBrokerage = Math.max(0, p.annualContribution - manualPension);
  const manualCapped = manualRequested > p.annualContribution;
  const itAccessAge = italianPensionAccessAge(p);
  const itEffectiveStartAge = Math.max(retAge, itAccessAge);
  const itDefinedYears = italianDefinedDurationYears(itEffectiveStartAge);

  return (
    <div className="stack">
      <Card title={t('general_parameters')}>
        <div className="form-grid">
          <NumberField label={t('initial_amount')} value={p.initialAmount} min={0} step={500} onChange={set('initialAmount')} />
          <NumberField label={t('annual_contribution')} value={p.annualContribution} min={0} step={500} onChange={set('annualContribution')} />
          <NumberField label={t('years_to_retirement')} value={p.yearsToRetirement} min={0} max={99} step={1} onChange={(v) => set('yearsToRetirement')(Math.round(v))} />
          <NumberField label={t('years_retired')} value={p.yearsRetired} min={0} max={99} step={1} onChange={(v) => set('yearsRetired')(Math.round(v))} />
          <NumberField label={t('current_age')} help={t('current_age_help')} value={currentAge} min={18} max={90} step={1} onChange={(v) => set('currentAge')(Math.round(v))} />
          <NumberField label={t('start_year')} help={t('start_year_help')} value={startYear} min={p.taxCountry === 'de' ? 2025 : 2020} max={2100} step={1} onChange={(v) => set('startYear')(Math.round(v))} />
          <NumberField label={t('inflation')} value={p.inflation} min={0} max={10} step={0.1} decimals={2} onChange={set('inflation')} />
        </div>
        <div className="summary-strip">{t('timeline_summary', retAge, retYear, endAge, endYear)}</div>
        <Switch
          label={t('adjust_contribution_inflation')}
          help={t('adjust_contribution_inflation_help')}
          checked={p.adjustContributionInflation}
          onChange={set('adjustContributionInflation')}
        />
      </Card>

      <Card title={t('tax_section_title')}>
        <Select<CountryCode>
          label={t('tax_country')}
          help={t('tax_country_help')}
          value={p.taxCountry ?? 'simplified'}
          options={TAX_REGIMES.map((r) => ({
            value: r.code,
            label: t(`tax_country_${r.code}` as TranslationKey),
            disabled: !r.implemented,
          }))}
          onChange={set('taxCountry')}
        />
        {(country === 'de' || country === 'it' || country === 'nl') && (
          <Collapsible title={t('tax_unverified_warning_title')} className="warn-collapsible">
            <p className="small">{country === 'de' ? t('tax_unverified_warning_de') : country === 'it' ? t('tax_unverified_warning_it') : t('tax_unverified_warning_nl')}</p>
          </Collapsible>
        )}
        {country === 'simplified' ? (
          <NumberField
            label={t('capital_gains_tax_rate')}
            help={t('capital_gains_tax_help')}
            value={p.capitalGainsTaxRate}
            min={0} max={100} step={0.1} decimals={1}
            onChange={set('capitalGainsTaxRate')}
          />
        ) : <Switch
          label={t('index_tax_limits')}
          help={t('index_tax_limits_help')}
          checked={!!p.indexTaxLimitsToInflation}
          onChange={set('indexTaxLimitsToInflation')}
        />}
        {country !== 'simplified' && p.indexTaxLimitsToInflation && (
          <NumberField
            label={t('tax_limits_inflation_rate')}
            help={t('tax_limits_inflation_rate_help')}
            value={p.taxLimitsInflationRate ?? p.inflation}
            min={0}
            max={15}
            step={0.1}
            decimals={2}
            onChange={set('taxLimitsInflationRate')}
          />
        )}
        {country !== 'simplified' && <Collapsible key={country} title={t('personal_and_contribution_settings')} defaultOpen>
          <div className="form-grid">
            {(country === 'de' || country === 'nl') && (
            <Select<FilingStatus>
              full
              label={t(country === 'nl' ? 'nl_filing_status' : 'filing_status')}
              value={p.filingStatus ?? 'single'}
              options={[
                { value: 'single', label: t('filing_status_single') },
                { value: 'couple', label: t(country === 'nl' ? 'nl_filing_status_couple' : 'filing_status_couple') },
              ]}
              onChange={set('filingStatus')}
            />
            )}
            {country === 'de' && <>
            <Select<KirchensteuerRate>
              full
              label={t('kirchensteuer')}
              value={p.kirchensteuer ?? 'none'}
              options={[
                { value: 'none', label: t('kirchensteuer_none') },
                { value: '8', label: t('kirchensteuer_8') },
                { value: '9', label: t('kirchensteuer_9') },
              ]}
              onChange={set('kirchensteuer')}
            />
            <NumberField
              full
              label={t('children_count')}
              help={t('children_count_help')}
              value={p.childrenCount ?? 0}
              min={0}
              max={15}
              step={1}
              onChange={(v) => set('childrenCount')(Math.round(v))}
            />
            </>}
            {(country === 'de' || country === 'it') && (
            <NumberField
              full
              label={t('acc_marginal_tax_rate')}
              help={t(country === 'it' ? 'it_marginal_tax_rate_help' : 'acc_marginal_tax_rate_help')}
              value={p.accumulationMarginalTaxRate ?? 35}
              min={0}
              max={60}
              step={0.5}
              decimals={1}
              onChange={set('accumulationMarginalTaxRate')}
            />
            )}
            {country === 'it' && <>
              <NumberField full label={t('it_prior_pension_years')} help={t('it_prior_pension_years_help')}
                value={p.itPriorPensionYears ?? 0} min={0} max={80} step={1}
                onChange={(v) => set('itPriorPensionYears')(Math.round(v))} />
              <NumberField full label={t('it_pension_government_share')} help={t('it_pension_government_share_help')}
                value={p.itPensionGovernmentShare ?? 0} min={0} max={100} step={1}
                onChange={set('itPensionGovernmentShare')} />
              <NumberField full label={t('it_pension_deductible_share')} help={t('it_pension_deductible_share_help')}
                value={p.itPensionDeductibleShare ?? 100} min={0} max={100} step={1}
                onChange={set('itPensionDeductibleShare')} />
              <NumberField full label={t('it_pension_access_age')} help={t('it_pension_access_age_help')}
                value={itAccessAge} min={50} max={80} step={1}
                onChange={(v) => set('itPensionAccessAge')(Math.round(v))} />
              <NumberField full label={t('it_lump_sum')} help={t('it_lump_sum_help')}
                value={p.itLumpSumPercent ?? 0} min={0} max={60} step={1}
                onChange={set('itLumpSumPercent')} />
              <Select<ItPayoutMode>
                full
                label={t('it_payout_mode')}
                help={t('it_payout_mode_help')}
                value={p.itPensionPayoutMode ?? 'defined'}
                options={[
                  { value: 'defined', label: t('it_payout_mode_defined') },
                  { value: 'fractional', label: t('it_payout_mode_fractional') },
                ]}
                onChange={set('itPensionPayoutMode')}
              />
              {(p.itPensionPayoutMode ?? 'defined') === 'fractional' ? (
                <NumberField full label={t('it_pension_payout_years')} help={t('it_pension_payout_years_help')}
                  value={p.itPensionPayoutYears ?? 20} min={5} max={100} step={1}
                  onChange={(v) => set('itPensionPayoutYears')(Math.round(v))} />
              ) : (
                <div className="summary-strip full">{t('it_defined_duration_note', itDefinedYears, itEffectiveStartAge)}</div>
              )}
              {p.contributionSplitMode !== 'manual' || manualRequested > 0 ? (
                retAge < itAccessAge && (
                  <div className="summary-strip full">{t('it_pension_gap_note', retAge, itAccessAge)}</div>
                )
              ) : null}
            </>}
            {p.taxCountry === 'de' && (
              <>
                <Switch label={t('de_subsidy_eligible')} help={t('de_subsidy_eligible_help')}
                  checked={p.deSubsidyEligible ?? true} onChange={set('deSubsidyEligible')} />
                {Array.from({ length: Math.max(0, p.childrenCount ?? 0) }, (_, i) => (
                  <NumberField full key={i} label={t('de_child_years', i + 1)} help={t('de_child_years_help')}
                    value={p.deChildEligibilityYears?.[i] ?? 18} min={0} max={25} step={1}
                    onChange={(value) => dispatch({ type: 'param', key: 'deChildEligibilityYears',
                      value: Array.from({ length: p.childrenCount ?? 0 }, (_, j) => j === i ? Math.round(value) : p.deChildEligibilityYears?.[j] ?? 18) })} />
                ))}
                <Switch label={t('de_early_pension')} help={t('de_early_pension_help')}
                  checked={p.deStatutoryPensionAge !== undefined}
                  onChange={(enabled) => dispatch({ type: 'param', key: 'deStatutoryPensionAge', value: enabled ? 63 : undefined })} />
                {p.deStatutoryPensionAge !== undefined && (
                  <NumberField full label={t('de_statutory_pension_age')} value={p.deStatutoryPensionAge} min={18} max={65} step={1}
                    onChange={(value) => set('deStatutoryPensionAge')(Math.round(value))} />
                )}
                <NumberField full label={t('de_payout_start')} value={p.dePayoutStartAge ?? 65}
                  min={p.deStatutoryPensionAge ?? 65} max={70} step={1} onChange={(v) => set('dePayoutStartAge')(Math.round(v))} />
                <NumberField full label={t('de_lump_sum')} help={t('de_lump_sum_help')} value={p.deLumpSumPercent ?? 0}
                  min={0} max={30} step={1} onChange={set('deLumpSumPercent')} />
                <Select<DePayoutMode>
                  full
                  label={t('de_payout_mode')}
                  help={t('de_payout_mode_help')}
                  value={p.dePayoutMode ?? 'plan'}
                  options={[
                    { value: 'plan', label: t('de_payout_mode_plan') },
                    { value: 'annuity', label: t('de_payout_mode_annuity') },
                  ]}
                  onChange={set('dePayoutMode')}
                />
                {(p.dePayoutMode ?? 'plan') === 'plan' ? (
                  <NumberField full label={t('de_payout_end')} help={t('de_payout_end_help')} value={p.dePayoutEndAge ?? 85}
                    min={85} max={120} step={1} onChange={(v) => set('dePayoutEndAge')(Math.round(v))} />
                ) : (
                  <>
                    <Select<number>
                      full
                      label={t('de_annuity_factor')}
                      help={t('de_annuity_factor_help')}
                      value={rentenfaktor}
                      options={rentenfaktorOptions.map((rf) => ({ value: rf, label: `RF${num(rf, rf % 1 ? 1 : 0)}` }))}
                      onChange={set('deAnnuityMonthlyPer10k')}
                    />
                    <div className="summary-strip full">{t('de_annuity_note')}</div>
                  </>
                )}
              </>
            )}
            {country === 'de' && <NumberField
              full
              label={t('other_retirement_income')}
              help={t('other_retirement_income_help')}
              value={p.otherRetirementIncome ?? 0}
              min={0}
              step={500}
              onChange={set('otherRetirementIncome')}
            />}
            {(country === 'de' || country === 'it') && <>
            <Select<ContributionSplitMode>
              full
              label={t('contribution_split_mode')}
              help={t(country === 'it' ? 'it_contribution_split_mode_help' : 'contribution_split_mode_help')}
              value={p.contributionSplitMode ?? 'auto'}
              options={[
                { value: 'auto', label: t(country === 'it' ? 'it_contribution_split_auto' : 'contribution_split_auto') },
                { value: 'manual', label: t('contribution_split_manual') },
              ]}
              onChange={set('contributionSplitMode')}
            />
            {p.contributionSplitMode === 'manual' && (
              <>
                <NumberField
                  full
                  label={t(country === 'it' ? 'it_manual_pension_contribution' : 'manual_avd_contribution')}
                  help={t(country === 'it' ? 'it_manual_pension_contribution_help' : 'manual_avd_contribution_help')}
                  value={manualRequested}
                  min={0}
                  max={p.annualContribution}
                  step={100}
                  onChange={set(country === 'it' ? 'itManualPensionContribution' : 'manualAvdContribution')}
                />
                <div className="summary-strip full">
                  {t(
                    'manual_split_preview',
                    country === 'it' ? t('container_pension_it') : 'AVD',
                    eur(manualPension),
                    t('container_brokerage'),
                    eur(manualBrokerage),
                  )}
                  {manualCapped && ` ${t('manual_split_capped')}`}
                </div>
              </>
            )}
            </>}
          </div>
        </Collapsible>}
      </Card>

      <Card title={t('withdrawal_section_title')}>
        <Switch label={t('use_real_withdrawal')} help={t('use_real_withdrawal_help')} checked={p.useRealWithdrawal} onChange={set('useRealWithdrawal')} />
        <NumberField
          label={p.useRealWithdrawal ? t('real_withdrawal_amount') : t('nominal_withdrawal_amount')}
          help={p.useRealWithdrawal ? t('real_withdrawal_help') : t('nominal_withdrawal_help')}
          value={p.withdrawal}
          min={0}
          step={500}
          onChange={set('withdrawal')}
        />
        <Alert tone={p.useRealWithdrawal ? 'info' : 'warning'}>
          {p.useRealWithdrawal
            ? t('real_withdrawal_live', eur(p.withdrawal), eur(firstRealW), eur(lastRealW), num(p.inflation, 1))
            : t('nominal_withdrawal_live', eur(p.withdrawal), eur(nomAtRet), eur(nomAtEnd), num(p.inflation, 1))}
        </Alert>
        <div className="form-grid">
          <Select
            label={t('n_simulations')}
            value={p.nSimulations}
            options={[1000, 5000, 10000].map((n) => ({ value: n, label: n.toLocaleString(lang) }))}
            onChange={(v) => set('nSimulations')(v)}
          />
        </div>
      </Card>

      <Card title={t('asset_correlation')}>
        <Switch
          label={t('enable_correlation')}
          help={t('enable_correlation_help')}
          checked={state.correlation.enabled}
          onChange={(enabled) => dispatch({ type: 'correlation', enabled })}
        />
        {state.correlation.enabled ? (
          <>
            <Select<ScenarioKey>
              label={t('scenario')}
              value={state.correlation.scenario}
              options={SCENARIO_KEYS.map((k) => ({ value: k, label: t(`scenario_${k}` as TranslationKey) }))}
              onChange={(scenario) => dispatch({ type: 'correlation', scenario })}
            />
            <p className="muted small">{t(`scenario_desc_${state.correlation.scenario}` as TranslationKey)}</p>
            <button type="button" className="btn secondary" onClick={() => setShowCorr(true)}>
              {t('advanced_settings')}
            </button>
          </>
        ) : (
          <p className="muted small">{t('correlation_off')}</p>
        )}
      </Card>

      <CorrelationDialog open={showCorr} onClose={() => setShowCorr(false)} state={state} dispatch={dispatch} />
    </div>
  );
}
