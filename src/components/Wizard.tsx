/** Guided mode: a short questionnaire that fills the simulation parameters step by step. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getProfileData } from '../config';
import { useI18n, type TranslationKey } from '../i18n';
import type { AppState } from '../state/store';
import {
  WIZARD_LIMITS,
  WIZARD_RISK_PROFILES,
  answersFromState,
  retirementProfileFor,
  validateAnswers,
  type WizardAnswers,
  type WizardRiskProfile,
} from '../state/wizard';
import { italianPensionAccessAge } from '../tax/it';
import type { CountryCode, FilingStatus } from '../tax/types';
import { Alert, NumberField } from './ui';

type StepId = 'age' | 'retirement' | 'horizon' | 'initial' | 'contribution' | 'withdrawal' | 'country' | 'personal' | 'risk' | 'derisk' | 'summary';

function stepsFor(a: WizardAnswers): StepId[] {
  const steps: StepId[] = ['age', 'retirement', 'horizon', 'initial'];
  if (a.retirementAge > a.currentAge) steps.push('contribution');
  steps.push('withdrawal', 'country');
  if (a.country !== 'simplified') steps.push('personal');
  steps.push('risk');
  if (retirementProfileFor(a.risk, true) !== a.risk) steps.push('derisk');
  steps.push('summary');
  return steps;
}

/** Keeps the ages ordered when an earlier answer changes. */
function normalize(a: WizardAnswers): WizardAnswers {
  const retirementAge = Math.min(WIZARD_LIMITS.maxRetirementAge, Math.max(a.retirementAge, a.currentAge));
  const planUntilAge = Math.min(WIZARD_LIMITS.maxPlanAge, Math.max(a.planUntilAge, retirementAge + 1));
  return { ...a, retirementAge, planUntilAge };
}

const COUNTRIES: CountryCode[] = ['it', 'de', 'nl', 'simplified'];

/** Approximate marginal rates by taxable income bracket (Italy: IRPEF 2026; Germany: § 32a EStG 2026, per person). */
const MARGINAL_OPTIONS: Partial<Record<CountryCode, { rate: number; label: TranslationKey }[]>> = {
  it: [
    { rate: 23, label: 'wizard_income_it_1' },
    { rate: 33, label: 'wizard_income_it_2' },
    { rate: 43, label: 'wizard_income_it_3' },
  ],
  de: [
    { rate: 20, label: 'wizard_income_de_1' },
    { rate: 30, label: 'wizard_income_de_2' },
    { rate: 38, label: 'wizard_income_de_3' },
    { rate: 42, label: 'wizard_income_de_4' },
  ],
};

export function Wizard({
  state,
  onHome,
  onExit,
  onFinish,
}: {
  state: AppState;
  /** Back from the first question. */
  onHome: () => void;
  /** Leave the Wizard for the manual mode without applying the answers. */
  onExit: () => void;
  onFinish: (answers: WizardAnswers, runNow: boolean) => void;
}) {
  const { t, eur, num, assetName, profileName } = useI18n();
  const [answers, setAnswers] = useState<WizardAnswers>(() => answersFromState(state));
  const [step, setStep] = useState<StepId>('age');
  const [backToSummary, setBackToSummary] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const steps = stepsFor(answers);
  const index = Math.max(0, steps.indexOf(step));
  const isSummary = step === 'summary';

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const target = body.querySelector<HTMLElement>('input, .choice[aria-pressed="true"]') ?? body.querySelector<HTMLElement>('h2');
    target?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [step]);

  const update = (patch: Partial<WizardAnswers>) => setAnswers((a) => normalize({ ...a, ...patch }));

  const goNext = (next: WizardAnswers = answers) => {
    const list = stepsFor(next);
    if (backToSummary) {
      // Answers that open a follow-up question (country → tax situation, risk → retirement) still ask it.
      const i = list.indexOf(step);
      const follow = list[i + 1];
      const opensFollowUp = (step === 'country' && follow === 'personal') || (step === 'risk' && follow === 'derisk');
      setStep(opensFollowUp ? follow : 'summary');
      if (!opensFollowUp) setBackToSummary(false);
      return;
    }
    setStep(list[Math.min(list.length - 1, list.indexOf(step) + 1)]);
  };
  const goBack = () => {
    if (index === 0) return onHome();
    setStep(steps[index - 1]);
  };
  const choose = (patch: Partial<WizardAnswers>) => {
    const next = normalize({ ...answers, ...patch });
    setAnswers(next);
    goNext(next);
  };
  const edit = (id: StepId) => {
    setBackToSummary(true);
    setStep(id);
  };

  const yearsToRet = answers.retirementAge - answers.currentAge;
  const infl = state.params.inflation;
  const profileMix = (profile: string) =>
    getProfileData(profile)
      .filter((x) => x.allocation > 0)
      .map((x) => `${num(x.allocation, 0)}% ${assetName(x.name)}`)
      .join(' · ');
  const retProfile = retirementProfileFor(answers.risk, answers.derisk);
  const itAccessAge = italianPensionAccessAge(state.params);
  const error = isSummary ? validateAnswers(answers) : null;

  const question = (title: string, lead?: ReactNode) => (
    <div className="wizard-question">
      <h2 tabIndex={-1}>{title}</h2>
      {lead && <p className="muted">{lead}</p>}
    </div>
  );

  const presets = (values: number[], current: number, onPick: (v: number) => void, fmt: (v: number) => string) => (
    <div className="preset-row" aria-label={t('wizard_presets')}>
      {values.map((v) => (
        <button key={v} type="button" className={`preset${v === current ? ' on' : ''}`} aria-pressed={v === current} onClick={() => onPick(v)}>
          {fmt(v)}
        </button>
      ))}
    </div>
  );

  const years = (v: number) => t('years_unit', v);

  let body: ReactNode;
  switch (step) {
    case 'age':
      body = (
        <>
          {question(t('wizard_q_age'), t('wizard_q_age_lead'))}
          <NumberField label={t('wizard_label_age')} suffix={t('wizard_years_suffix')} value={answers.currentAge}
            min={WIZARD_LIMITS.minAge} max={WIZARD_LIMITS.maxAge} step={1} onChange={(v) => update({ currentAge: Math.round(v) })} />
        </>
      );
      break;
    case 'retirement':
      body = (
        <>
          {question(t('wizard_q_retirement'), t('wizard_q_retirement_lead'))}
          <NumberField label={t('wizard_label_retirement')} suffix={t('wizard_years_suffix')} value={answers.retirementAge}
            min={answers.currentAge} max={WIZARD_LIMITS.maxRetirementAge} step={1} onChange={(v) => update({ retirementAge: Math.round(v) })} />
          {presets([60, 63, 65, 67, 70].filter((v) => v >= answers.currentAge), answers.retirementAge, (v) => update({ retirementAge: v }), String)}
          <p className="wizard-hint">{yearsToRet > 0 ? t('wizard_hint_retirement', yearsToRet, (state.params.startYear ?? 2027) + yearsToRet) : t('wizard_hint_already_retired')}</p>
        </>
      );
      break;
    case 'horizon':
      body = (
        <>
          {question(t('wizard_q_horizon'), t('wizard_q_horizon_lead'))}
          <NumberField label={t('wizard_label_horizon')} suffix={t('wizard_years_suffix')} value={answers.planUntilAge}
            min={answers.retirementAge + 1} max={WIZARD_LIMITS.maxPlanAge} step={1} onChange={(v) => update({ planUntilAge: Math.round(v) })} />
          {presets([85, 90, 95, 100].filter((v) => v > answers.retirementAge), answers.planUntilAge, (v) => update({ planUntilAge: v }), String)}
          <p className="wizard-hint">{t('wizard_hint_horizon', answers.planUntilAge - answers.retirementAge)}</p>
        </>
      );
      break;
    case 'initial':
      body = (
        <>
          {question(t('wizard_q_initial'), t('wizard_q_initial_lead'))}
          <NumberField label={t('wizard_label_amount')} suffix="€" value={answers.initialAmount} min={0} step={1000}
            onChange={(v) => update({ initialAmount: v })} />
          {presets([0, 10000, 25000, 50000, 100000], answers.initialAmount, (v) => update({ initialAmount: v }), eur)}
        </>
      );
      break;
    case 'contribution':
      body = (
        <>
          {question(t('wizard_q_contribution'), t('wizard_q_contribution_lead'))}
          <NumberField label={t('wizard_label_monthly')} suffix="€" value={answers.monthlyContribution} min={0} step={50}
            onChange={(v) => update({ monthlyContribution: v })} />
          {presets([100, 250, 500, 1000], answers.monthlyContribution, (v) => update({ monthlyContribution: v }), eur)}
          <p className="wizard-hint">{t('wizard_hint_contribution', eur(answers.monthlyContribution * 12), num(infl, 1))}</p>
        </>
      );
      break;
    case 'withdrawal': {
      const future = answers.monthlyWithdrawal * (1 + infl / 100) ** yearsToRet;
      body = (
        <>
          {question(t('wizard_q_withdrawal'), t('wizard_q_withdrawal_lead'))}
          <NumberField label={t('wizard_label_monthly')} suffix="€" value={answers.monthlyWithdrawal} min={0} step={50}
            onChange={(v) => update({ monthlyWithdrawal: v })} />
          {presets([500, 1000, 1500, 2000], answers.monthlyWithdrawal, (v) => update({ monthlyWithdrawal: v }), eur)}
          <p className="wizard-hint">
            {yearsToRet > 0
              ? t('wizard_hint_withdrawal', eur(answers.monthlyWithdrawal * 12), yearsToRet, num(infl, 1), eur(future))
              : t('wizard_hint_withdrawal_now', eur(answers.monthlyWithdrawal * 12))}
          </p>
        </>
      );
      break;
    }
    case 'country':
      body = (
        <>
          {question(t('wizard_q_country'), t('wizard_q_country_lead'))}
          <ChoiceList label={t('wizard_q_country')}>
            {COUNTRIES.map((c) => (
              <Choice key={c} selected={answers.country === c}
                onSelect={() => choose({ country: c, ...(c === 'it' && answers.marginalTaxRate === 35 ? { marginalTaxRate: 33 } : {}) })}
                title={t(`wizard_country_${c}` as TranslationKey)}
                description={t(`wizard_country_${c}_desc` as TranslationKey, num(state.params.capitalGainsTaxRate, 0))} />
            ))}
          </ChoiceList>
        </>
      );
      break;
    case 'personal': {
      const c = answers.country;
      const rates = MARGINAL_OPTIONS[c];
      const rateMatches = rates?.some((r) => r.rate === answers.marginalTaxRate);
      body = (
        <>
          {question(t('wizard_q_personal'), t(`wizard_q_personal_lead_${c}` as TranslationKey))}
          {(c === 'de' || c === 'nl') && (
            <div className="wizard-group">
              <h3>{t(c === 'nl' ? 'nl_filing_status' : 'filing_status')}</h3>
              <ChoiceList label={t(c === 'nl' ? 'nl_filing_status' : 'filing_status')} compact>
                {(['single', 'couple'] as FilingStatus[]).map((f) => (
                  <Choice key={f} selected={answers.filingStatus === f} onSelect={() => update({ filingStatus: f })}
                    title={t(f === 'single' ? 'filing_status_single' : c === 'nl' ? 'nl_filing_status_couple' : 'filing_status_couple')} />
                ))}
              </ChoiceList>
            </div>
          )}
          {c === 'de' && (
            <div className="wizard-group">
              <h3>{t('wizard_de_payout_title')}</h3>
              <ChoiceList label={t('wizard_de_payout_title')} compact>
                <Choice selected={answers.dePayoutMode === 'plan'} onSelect={() => update({ dePayoutMode: 'plan' })}
                  title={t('wizard_de_plan')} description={t('wizard_de_plan_desc')} />
                <Choice selected={answers.dePayoutMode === 'annuity'} onSelect={() => update({ dePayoutMode: 'annuity' })}
                  title={t('wizard_de_annuity')} description={t('wizard_de_annuity_desc')} />
              </ChoiceList>
            </div>
          )}
          {c === 'de' && (
            <div className="wizard-group">
              <NumberField label={t('children_count')} help={t('children_count_help')} value={answers.childrenCount}
                min={0} max={15} step={1} onChange={(v) => update({ childrenCount: Math.round(v) })} />
            </div>
          )}
          {c === 'it' && (
            <div className="wizard-group">
              <h3>{t('wizard_it_fund_title')}</h3>
              <ChoiceList label={t('wizard_it_fund_title')} compact>
                <Choice selected={answers.itPensionFund} onSelect={() => update({ itPensionFund: true })}
                  title={t('wizard_it_fund_yes')} description={t('wizard_it_fund_yes_desc')} />
                <Choice selected={!answers.itPensionFund} onSelect={() => update({ itPensionFund: false })}
                  title={t('wizard_it_fund_no')} description={t('wizard_it_fund_no_desc')} />
              </ChoiceList>
              {answers.itPensionFund && (
                <>
                  <p className="muted small">
                    {answers.retirementAge < itAccessAge
                      ? t('wizard_it_fund_gap', answers.retirementAge, itAccessAge)
                      : t('wizard_it_fund_access', itAccessAge)}
                  </p>
                  <h3>{t('wizard_it_payout_title')}</h3>
                  <ChoiceList label={t('wizard_it_payout_title')} compact>
                    <Choice selected={answers.itPayoutMode === 'defined'} onSelect={() => update({ itPayoutMode: 'defined' })}
                      title={t('wizard_it_defined')} description={t('wizard_it_defined_desc')} />
                    <Choice selected={answers.itPayoutMode === 'fractional'} onSelect={() => update({ itPayoutMode: 'fractional' })}
                      title={t('wizard_it_fractional')} description={t('wizard_it_fractional_desc')} />
                  </ChoiceList>
                </>
              )}
            </div>
          )}
          {rates && (
            <div className="wizard-group">
              <h3>{t('wizard_income_title')}</h3>
              {c === 'de' && <p className="muted small">{t('wizard_income_de_note')}</p>}
              <ChoiceList label={t('wizard_income_title')} compact>
                {rates.map((r) => (
                  <Choice key={r.rate} selected={answers.marginalTaxRate === r.rate} onSelect={() => update({ marginalTaxRate: r.rate })}
                    title={t(r.label)} description={t('wizard_marginal_rate', r.rate)} />
                ))}
              </ChoiceList>
              {!rateMatches && <p className="muted small">{t('wizard_marginal_current', num(answers.marginalTaxRate, 1))}</p>}
            </div>
          )}
        </>
      );
      break;
    }
    case 'risk':
      body = (
        <>
          {question(t('wizard_q_risk'), t('wizard_q_risk_lead'))}
          <ChoiceList label={t('wizard_q_risk')} twoCol>
            {WIZARD_RISK_PROFILES.map((r) => (
              <Choice key={r} selected={answers.risk === r} onSelect={() => choose({ risk: r })}
                title={`${t(`wizard_risk_${r}` as TranslationKey)} · ${profileName(r)}`}
                description={t(`wizard_risk_${r}_desc` as TranslationKey)}
                meta={profileMix(r)} />
            ))}
          </ChoiceList>
        </>
      );
      break;
    case 'derisk': {
      const lower = retirementProfileFor(answers.risk, true) as WizardRiskProfile;
      body = (
        <>
          {question(t('wizard_q_derisk'), t('wizard_q_derisk_lead'))}
          <ChoiceList label={t('wizard_q_derisk')}>
            <Choice selected={answers.derisk} onSelect={() => choose({ derisk: true })}
              title={t('wizard_derisk_yes')} description={t('wizard_derisk_yes_desc', profileName(lower))} meta={profileMix(lower)} />
            <Choice selected={!answers.derisk} onSelect={() => choose({ derisk: false })}
              title={t('wizard_derisk_no')} description={t('wizard_derisk_no_desc', profileName(answers.risk))} meta={profileMix(answers.risk)} />
          </ChoiceList>
        </>
      );
      break;
    }
    case 'summary': {
      const c = answers.country;
      const personal: string[] = [];
      if (c === 'de' || c === 'nl') personal.push(t(answers.filingStatus === 'single' ? 'filing_status_single' : c === 'nl' ? 'nl_filing_status_couple' : 'filing_status_couple'));
      if (c === 'de') personal.push(t('wizard_children', answers.childrenCount));
      if (c === 'de' || c === 'it') personal.push(t('wizard_marginal_rate', num(answers.marginalTaxRate, answers.marginalTaxRate % 1 ? 1 : 0)));
      if (c === 'de') personal.push(t(answers.dePayoutMode === 'annuity' ? 'wizard_de_annuity' : 'wizard_de_plan'));
      if (c === 'it') {
        personal.push(answers.itPensionFund ? t('wizard_it_fund_sum_yes', itAccessAge) : t('wizard_it_fund_sum_no'));
        if (answers.itPensionFund) {
          personal.push(t(answers.itPayoutMode === 'fractional' ? 'wizard_it_fractional' : 'wizard_it_defined'));
        }
      }
      const rows: [StepId, string, ReactNode][] = [
        ['age', t('wizard_label_age'), years(answers.currentAge)],
        ['retirement', t('wizard_label_retirement'), yearsToRet > 0 ? t('wizard_sum_retirement', answers.retirementAge, yearsToRet) : t('wizard_sum_retired')],
        ['horizon', t('wizard_label_horizon'), t('wizard_sum_horizon', answers.planUntilAge, answers.planUntilAge - answers.retirementAge)],
        ['initial', t('wizard_sum_initial'), eur(answers.initialAmount)],
        ...(yearsToRet > 0 ? [['contribution', t('wizard_sum_contribution'), t('wizard_sum_per_month_year', eur(answers.monthlyContribution), eur(answers.monthlyContribution * 12))] as [StepId, string, ReactNode]] : []),
        ['withdrawal', t('wizard_sum_withdrawal'), t('wizard_sum_withdrawal_value', eur(answers.monthlyWithdrawal), eur(answers.monthlyWithdrawal * 12))],
        ['country', t('wizard_sum_country'), t(`wizard_country_${c}` as TranslationKey)],
        ...(personal.length ? [['personal', t('wizard_q_personal'), personal.join(' · ')] as [StepId, string, ReactNode]] : []),
        ['risk', t('wizard_sum_risk_acc'), <>{profileName(answers.risk)}<span className="wizard-sum-meta">{profileMix(answers.risk)}</span></>],
        [retirementProfileFor(answers.risk, true) === answers.risk ? 'risk' : 'derisk', t('wizard_sum_risk_ret'), retProfile === answers.risk
          ? t('wizard_sum_same_portfolio')
          : <>{profileName(retProfile)}<span className="wizard-sum-meta">{profileMix(retProfile)}</span></>],
      ];
      body = (
        <>
          {question(t('wizard_q_summary'), t('wizard_q_summary_lead'))}
          <dl className="wizard-summary">
            {rows.map(([id, label, value], i) => (
              <div key={i} className="wizard-sum-row">
                <dt>{label}</dt>
                <dd>{value}</dd>
                <button type="button" className="btn ghost sm" onClick={() => edit(id)}
                  aria-label={t('wizard_edit_item', label)}>
                  {t('wizard_edit')}
                </button>
              </div>
            ))}
          </dl>
          {error && <Alert tone="danger">{t(error)}</Alert>}
          <Alert tone="info">{t('wizard_defaults_note', num(infl, 1))}</Alert>
        </>
      );
      break;
    }
  }

  const choiceStep = step === 'country' || step === 'risk' || step === 'derisk';

  return (
    <div className="wizard">
      <div className="wizard-head">
        <div className="wizard-progress-row">
          <span className="muted small">{isSummary ? t('wizard_summary_label') : t('wizard_step_of', index + 1, steps.length - 1)}</span>
          <button type="button" className="btn ghost sm" onClick={onExit}>{t('wizard_exit')}</button>
        </div>
        <div className="progress" role="progressbar" aria-label={t('wizard_title')} aria-valuemin={0} aria-valuemax={steps.length - 1} aria-valuenow={index}>
          <span style={{ width: `${(index / (steps.length - 1)) * 100}%` }} />
        </div>
      </div>

      <form
        className="wizard-card card"
        onSubmit={(e) => {
          e.preventDefault();
          if (!isSummary) goNext();
        }}
      >
        <div className="wizard-body" ref={bodyRef} key={step}>{body}</div>

        <div className="wizard-nav">
          <button type="button" className="btn ghost" onClick={goBack}>
            {t('wizard_back')}
          </button>
          {isSummary ? (
            <div className="btn-row">
              <button type="button" className="btn secondary" disabled={!!error} onClick={() => onFinish(answers, false)}>
                {t('wizard_finish_edit')}
              </button>
              <button type="button" className="btn primary" disabled={!!error} onClick={() => onFinish(answers, true)}>
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M4 2.5v11l9-5.5z" fill="currentColor" /></svg>
                {t('run_simulation')}
              </button>
            </div>
          ) : (
            <button type="submit" className="btn primary">
              {choiceStep ? t('wizard_next_keep') : backToSummary ? t('wizard_to_summary') : t('wizard_next')}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

function ChoiceList({ label, compact, twoCol, children }: { label: string; compact?: boolean; twoCol?: boolean; children: ReactNode }) {
  return (
    <div className={`choice-list${compact ? ' compact' : ''}${twoCol ? ' two-col' : ''}`} role="group" aria-label={label}>
      {children}
    </div>
  );
}

function Choice({ title, description, meta, selected, onSelect }: { title: string; description?: string; meta?: string; selected: boolean; onSelect: () => void }) {
  return (
    <button type="button" aria-pressed={selected} className={`choice${selected ? ' on' : ''}`} onClick={onSelect}>
      <span className="choice-title">{title}</span>
      {description && <span className="choice-desc">{description}</span>}
      {meta && <span className="choice-meta">{meta}</span>}
    </button>
  );
}

export function WizardIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M15 9h.01M17.8 6.2 19 5M12.2 6.2 11 5M3 21l9-9" />
    </svg>
  );
}

function ManualIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" />
      <circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" />
    </svg>
  );
}

/** Start screen shown at every launch: the Wizard is the main path, manual mode the alternative. */
export function HomeScreen({ onWizard, onManual }: { onWizard: () => void; onManual: () => void }) {
  const { t } = useI18n();
  return (
    <div className="home">
      <div className="home-inner">
        <div className="home-hero">
          <img src="icons/icon.svg" alt="" width="64" height="64" />
          <h1>{t('mode_welcome_title')}</h1>
          <p className="muted">{t('mode_welcome_lead')}</p>
        </div>
        <button type="button" className="mode-card primary" onClick={onWizard}>
          <span className="mode-icon"><WizardIcon size={26} /></span>
          <span className="mode-text">
            <span className="mode-title">{t('mode_wizard')} <span className="mode-badge">{t('mode_wizard_badge')}</span></span>
            <span className="mode-desc">{t('mode_wizard_desc')}</span>
          </span>
          <span className="mode-arrow" aria-hidden>›</span>
        </button>
        <button type="button" className="mode-card" onClick={onManual}>
          <span className="mode-icon"><ManualIcon size={24} /></span>
          <span className="mode-text">
            <span className="mode-title">{t('mode_manual')}</span>
            <span className="mode-desc">{t('mode_manual_desc')}</span>
          </span>
          <span className="mode-arrow" aria-hidden>›</span>
        </button>
        <p className="muted small home-note">{t('mode_switch_note')}</p>
      </div>
    </div>
  );
}
