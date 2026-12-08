/** App shell (port of STRM.py main()). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CORRELATION_ASSETS, deriskProfileFor, scenarioMatrix, type ScenarioKey } from './config';
import { totalDeposited, totalDepositedReal } from './engine/stats';
import type { SimulationRequest, SimulationResults } from './engine/types';
import { ChartThemeContext, chartTheme } from './components/Chart';
import { buildComparisonCandidates, ComparisonPanel, type ComparisonBundle } from './components/ComparisonPanel';
import { ParametersPanel } from './components/ParametersPanel';
import { PortfolioPanel } from './components/PortfolioPanel';
import { ResultsView, type ResultsBundle } from './components/ResultsView';
import { HomeScreen, Wizard, WizardIcon } from './components/Wizard';
import { Alert, Modal, Segmented } from './components/ui';
import type { ComparisonResults } from './engine/comparison';
import { I18nProvider, makeI18n, useI18n, type Lang, type TranslationKey } from './i18n';
import { isAllocationValid, reducer, useAppState, type Action, type AppState, type Theme } from './state/store';
import type { WizardAnswers } from './state/wizard';
import { useComparison } from './state/useComparison';
import { useSimulation } from './state/useSimulation';
import { useSustainable } from './state/useSustainable';

type View = 'parameters' | 'portfolio' | 'results' | 'compare';
/** Home screen (choice of mode), the Wizard questionnaire, or the full manual interface. */
type Screen = 'home' | 'wizard' | 'manual';

const appName = 'AS_FInance';

function useResolvedDark(theme: Theme) {
  const [systemDark, setSystemDark] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemDark(query.matches);
    const fn = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    query.addEventListener('change', fn);
    return () => query.removeEventListener('change', fn);
  }, []);
  return theme === 'dark' || (theme === 'system' && systemDark);
}

export default function App() {
  const [state, dispatch] = useAppState();
  const dark = useResolvedDark(state.theme);

  useEffect(() => {
    const root = document.documentElement;
    if (state.theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', state.theme);
    root.lang = state.lang;
    document.title = `${appName} · ${makeI18n(state.lang).t('page_title')}`;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1a1a19' : '#fcfcfb');
  }, [state.theme, state.lang, dark]);

  return (
    <I18nProvider lang={state.lang}>
      <ChartThemeContext.Provider value={chartTheme(dark)}>
        <Shell state={state} dispatch={dispatch} />
      </ChartThemeContext.Provider>
    </I18nProvider>
  );
}

/** Port of PortfolioManager.validate_simulation_inputs. Returns an error key or the active assets. */
function validate(state: AppState): { error: TranslationKey } | { acc: AppState['assets']['accumulation']; ret: AppState['assets']['retirement'] } {
  const acc = state.assets.accumulation.filter((a) => a.allocation > 0);
  const ret = state.assets.retirement.filter((a) => a.allocation > 0);
  if (!acc.length) return { error: 'select_accumulation_assets_error' };
  if (!ret.length) return { error: 'select_retirement_assets_error' };
  if (!isAllocationValid(acc)) return { error: 'fix_accumulation_allocations_error' };
  if (!isAllocationValid(ret)) return { error: 'fix_retirement_allocations_error' };
  return { acc, ret };
}

function inputSignature(state: AppState): string {
  return JSON.stringify({
    params: state.params,
    assets: state.assets,
    correlation: state.correlation,
  });
}

function compareSignature(state: AppState, deriskPresets: boolean): string {
  return JSON.stringify({
    params: state.params,
    correlation: state.correlation,
    compareIds: state.compareIds,
    deriskPresets,
    current: state.compareIds.includes('current') ? state.assets : null,
    saved: state.savedPortfolios.filter((s) => state.compareIds.includes(s.id)),
  });
}

function Shell({ state, dispatch }: { state: AppState; dispatch: (a: Action) => void }) {
  const { t, lang, profileName } = useI18n();
  const [view, setView] = useState<View>('parameters');
  const [bundle, setBundle] = useState<ResultsBundle | null>(null);
  const [cmpBundle, setCmpBundle] = useState<ComparisonBundle | null>(null);
  const [deriskPresets, setDeriskPresets] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [screen, setScreen] = useState<Screen>('home');
  const pendingMeta = useRef<{ signature: string; correlationScenario: ScenarioKey | null } | null>(null);
  const pendingCmpMeta = useRef<{ signature: string; deriskPresets: boolean } | null>(null);
  const currentSignature = useMemo(() => inputSignature(state), [state.params, state.assets, state.correlation]);
  const currentCmpSignature = useMemo(() => compareSignature(state, deriskPresets), [state, deriskPresets]);

  // The sustainable-withdrawal search starts once the main results are in, on the same inputs.
  const sustain = useSustainable();
  const startSustainable = useRef(sustain.run);
  startSustainable.current = sustain.run;

  const onDone = useCallback((results: SimulationResults, req: SimulationRequest) => {
    const p = req.params;
    const meta = pendingMeta.current;
    setBundle({
      results,
      params: p,
      totalDeposited: totalDeposited(p.initialAmount, p.annualContribution, p.yearsToRetirement, p.adjustContributionInflation, p.inflation),
      totalDepositedReal: totalDepositedReal(p.initialAmount, p.annualContribution, p.yearsToRetirement, p.adjustContributionInflation, p.inflation),
      correlationScenario: meta?.correlationScenario ?? null,
      inputSignature: meta?.signature,
    });
    setView('results');
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    startSustainable.current(req);
  }, []);
  const sim = useSimulation(onDone);

  const onCmpDone = useCallback((results: ComparisonResults) => {
    const meta = pendingCmpMeta.current;
    setCmpBundle({
      results,
      signature: meta?.signature ?? '',
      deriskPresets: meta?.deriskPresets ?? false,
    });
  }, []);
  const cmp = useComparison(onCmpDone);

  const runComparison = () => {
    const { candidates } = buildComparisonCandidates(state, deriskPresets, {
      current: t('compare_current_portfolio'),
      profileName,
    });
    if (candidates.length < 2) return;
    pendingCmpMeta.current = { signature: currentCmpSignature, deriskPresets };
    cmp.run({
      params: state.params,
      candidates,
      correlation: state.correlation.enabled
        ? { enabled: true, assets: CORRELATION_ASSETS, matrix: scenarioMatrix(state.correlation.scenario) }
        : null,
    });
  };

  const applyComparedCandidate = (id: string) => {
    if (id.startsWith('preset:')) {
      const key = id.slice('preset:'.length);
      const useDerisk = cmpBundle?.deriskPresets ?? deriskPresets;
      const retKey = useDerisk ? deriskProfileFor(key) : key;
      dispatch({ type: 'applyPresetBoth', profile: key, retirementProfile: retKey });
      setView('portfolio');
    } else if (id.startsWith('saved:')) {
      dispatch({ type: 'loadSavedPortfolio', id });
      setView('portfolio');
    }
  };

  const run = (s: AppState = state) => {
    setError(null);
    sustain.cancel();
    const v = validate(s);
    if ('error' in v) {
      setError(t(v.error));
      setView('portfolio');
      return;
    }
    pendingMeta.current = {
      signature: inputSignature(s),
      correlationScenario: s.correlation.enabled ? s.correlation.scenario : null,
    };
    const seed = (Math.random() * 2 ** 32) >>> 0;
    sim.run({
      params: s.params,
      accumulationAssets: v.acc,
      retirementAssets: v.ret,
      correlation: s.correlation.enabled
        ? { enabled: true, assets: CORRELATION_ASSETS, matrix: scenarioMatrix(s.correlation.scenario) }
        : null,
      seed,
    });
  };

  /** Uses a sustainable amount as the planned withdrawal and runs the simulation again. */
  const applyWithdrawal = (annual: number) => {
    const action: Action = { type: 'param', key: 'withdrawal', value: annual };
    const next = reducer(state, action);
    dispatch(action);
    run(next);
  };

  const goTo = (next: Screen) => {
    setScreen(next);
    requestAnimationFrame(() => window.scrollTo({ top: 0 }));
  };
  const finishWizard = (answers: WizardAnswers, runNow: boolean) => {
    const action: Action = { type: 'applyWizard', answers };
    const next = reducer(state, action);
    dispatch(action);
    setScreen('manual');
    setView('parameters');
    requestAnimationFrame(() => window.scrollTo({ top: 0 }));
    if (runNow) run(next);
  };

  const isStale = Boolean(bundle?.inputSignature && bundle.inputSignature !== currentSignature);
  const isCmpStale = Boolean(cmpBundle?.signature && cmpBundle.signature !== currentCmpSignature);
  const portfolioValid = isAllocationValid(state.assets.accumulation) && isAllocationValid(state.assets.retirement);
  const mainView: 'portfolio' | 'results' | 'compare' = view === 'results' ? 'results' : view === 'compare' ? 'compare' : 'portfolio';

  const running = sim.status.kind === 'running';
  const progress = running && sim.status.kind === 'running' ? sim.status.done / Math.max(1, sim.status.total) : 0;
  const runState = (
    <div className="run-box">
      {running ? (
        <>
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <span style={{ width: `${progress * 100}%` }} />
          </div>
          <div className="run-row">
            <span className="muted small">
              {sim.status.kind === 'running' && t('simulation_step', sim.status.done.toLocaleString(lang), sim.status.total.toLocaleString(lang))}
            </span>
            <button type="button" className="btn ghost" onClick={sim.cancel}>{t('cancel')}</button>
          </div>
        </>
      ) : (
        <button type="button" className="btn primary block" onClick={() => run()}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M4 2.5v11l9-5.5z" fill="currentColor" /></svg>
          {t('run_simulation')}
        </button>
      )}
    </div>
  );

  return (
    <div className="app" data-mode={screen}>
      <header className="topbar">
        <button type="button" className="brand brand-btn" title={t('home_screen')} aria-label={`${appName} · ${t('home_screen')}`} onClick={() => goTo('home')}>
          <img src="icons/icon.svg" alt="" width="28" height="28" />
          <div>
            <div className="brand-name">{appName}</div>
            <div className="brand-sub">{t('main_title')}</div>
          </div>
        </button>
        <div className="topbar-actions">
          {screen === 'manual' && (
            <button type="button" className="btn primary sm wizard-top-btn" title={t('wizard_open')} onClick={() => goTo('wizard')}>
              <WizardIcon size={16} />
              {t('wizard_open_short')}
            </button>
          )}
          <button type="button" className="btn ghost sm info-btn" aria-label={t('disclaimers_header')} title={t('disclaimers_header')} onClick={() => setShowInfo(true)}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="12" cy="12" r="10" />
              <path d="M12 16v-4M12 8h.01" />
            </svg>
            <span className="info-btn-label">{t('info_button')}</span>
          </button>
          <Segmented<Lang> ariaLabel={t('language_selector')} value={state.lang} onChange={(l) => dispatch({ type: 'lang', lang: l })}
            options={[{ value: 'it', label: 'IT' }, { value: 'en', label: 'EN' }]} />
          <Segmented<Theme> ariaLabel={t('theme')} value={state.theme} onChange={(th) => dispatch({ type: 'theme', theme: th })}
            options={[
              { value: 'light', label: <ThemeIcon theme="light" />, ariaLabel: t('theme_light'), title: t('theme_light') },
              { value: 'system', label: <ThemeIcon theme="system" />, ariaLabel: t('theme_system'), title: t('theme_system') },
              { value: 'dark', label: <ThemeIcon theme="dark" />, ariaLabel: t('theme_dark'), title: t('theme_dark') },
            ]} />
        </div>
      </header>

      {screen === 'home' && <HomeScreen onWizard={() => goTo('wizard')} onManual={() => goTo('manual')} />}
      {screen === 'wizard' && <Wizard state={state} onHome={() => goTo('home')} onExit={() => goTo('manual')} onFinish={finishWizard} />}

      {screen === 'manual' && <>
      <div className="layout" data-view={view} data-main={mainView}>
        <aside className="pane pane-parameters">
          <div className="pane-head">
            <h2 className="section-title">{t('simulation_parameters')}</h2>
            <button type="button" className="btn ghost sm" onClick={() => setConfirmReset(true)}>
              {t('reset_defaults')}
            </button>
          </div>
          <ParametersPanel state={state} dispatch={dispatch} />
          <div className="sticky-run">{runState}</div>
        </aside>

        <main className="pane pane-main">
          <div className="desktop-tabs" role="tablist" aria-label={t('nav_sections')}>
            <button
              type="button"
              role="tab"
              aria-selected={mainView === 'portfolio'}
              className={mainView === 'portfolio' ? 'on' : ''}
              onClick={() => setView('portfolio')}
            >
              <NavIcon view="portfolio" />
              <span>{t('nav_portfolio')}</span>
              <span className={`dot ${portfolioValid ? 'ok' : 'bad'}`} aria-hidden />
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mainView === 'results'}
              className={mainView === 'results' ? 'on' : ''}
              onClick={() => setView('results')}
            >
              <NavIcon view="results" />
              <span>{t('nav_results')}</span>
              {bundle && <span className={`dot ${isStale ? 'warn' : 'ok'}`} aria-hidden />}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mainView === 'compare'}
              className={mainView === 'compare' ? 'on' : ''}
              onClick={() => setView('compare')}
            >
              <NavIcon view="compare" />
              <span>{t('nav_compare')}</span>
              {cmpBundle && <span className={`dot ${isCmpStale ? 'warn' : 'ok'}`} aria-hidden />}
            </button>
          </div>

          <div className="pane-portfolio">
            {error && <Alert tone="danger">{error}</Alert>}
            <PortfolioPanel state={state} dispatch={dispatch} />
          </div>

          <div className="pane-results">
            {sim.status.kind === 'error' && <Alert tone="danger">{t('simulation_error', sim.status.message)}</Alert>}
            {bundle ? (
              <>
                {isStale && <Alert tone="warning">{t('results_stale')}</Alert>}
                <div className="result-chips">
                  <span className={`chip ${isStale ? 'warn' : 'ok'}`}>
                    <span className={`dot ${isStale ? 'warn' : 'ok'}`} aria-hidden />
                    {t('simulations_chip', bundle.params.nSimulations.toLocaleString(lang))}
                  </span>
                  <span className={`chip ${bundle.params.useRealWithdrawal ? 'ok' : 'info'}`}>
                    {bundle.params.useRealWithdrawal ? t('used_real_withdrawal') : t('used_nominal_withdrawal')}
                  </span>
                  {bundle.results.correlationUsed && bundle.correlationScenario && (
                    <span className="chip info">
                      {t('used_correlation', t(`scenario_${bundle.correlationScenario}` as TranslationKey))}
                    </span>
                  )}
                </div>
                <ResultsView bundle={bundle} sustainable={isStale ? undefined : sustain.state} onUseWithdrawal={applyWithdrawal} />
              </>
            ) : (
              <div className="empty">
                <p className="muted">{t('no_results')}</p>
              </div>
            )}
          </div>

          <div className="pane-compare">
            <ComparisonPanel
              state={state}
              dispatch={dispatch}
              status={cmp.status}
              bundle={cmpBundle}
              isStale={isCmpStale}
              deriskPresets={deriskPresets}
              onDeriskPresetsChange={setDeriskPresets}
              onRun={runComparison}
              onCancel={cmp.cancel}
              onApplyCandidate={applyComparedCandidate}
            />
          </div>

          <footer className="footer">
            <span>{t('footer')}</span>
            {' · '}
            <button type="button" className="footer-link" onClick={() => setShowInfo(true)}>
              {t('disclaimers_header')}
            </button>
          </footer>
        </main>
      </div>

      <div className="mobile-run">{runState}</div>
      </>}

      {screen !== 'home' && (
        <nav className="bottom-nav" aria-label={t('nav_sections')}>
          <button type="button" className="nav-wizard" aria-current={screen === 'wizard' ? 'page' : undefined} onClick={() => goTo('wizard')}>
            <span className="nav-icon-wrap"><WizardIcon size={22} /></span>
            <span>{t('wizard_open_short')}</span>
          </button>
          {(['parameters', 'portfolio', 'results', 'compare'] as View[]).map((v) => {
            const dotTone =
              v === 'portfolio' && !portfolioValid ? 'bad'
                : v === 'results' && bundle ? (isStale ? 'warn' : 'ok')
                  : v === 'compare' && cmpBundle ? (isCmpStale ? 'warn' : 'ok')
                    : null;
            return (
              <button key={v} type="button" aria-current={screen === 'manual' && view === v ? 'page' : undefined}
                onClick={() => { setView(v); if (screen !== 'manual') goTo('manual'); }}>
                <span className="nav-icon-wrap">
                  <NavIcon view={v} />
                  {dotTone && <span className={`dot nav-dot ${dotTone}`} aria-hidden />}
                </span>
                <span>{t(v === 'parameters' ? 'nav_parameters' : v === 'portfolio' ? 'nav_portfolio' : v === 'results' ? 'nav_results' : 'nav_compare')}</span>
              </button>
            );
          })}
        </nav>
      )}

      <Modal title={t('disclaimers_header')} open={showInfo} onClose={() => setShowInfo(false)} closeLabel={t('close')}>
        <Disclaimers />
      </Modal>

      <Modal title={t('reset_defaults_title')} open={confirmReset} onClose={() => setConfirmReset(false)} closeLabel={t('close')}>
        <p className="muted">{t('reset_defaults_body')}</p>
        <div className="btn-row modal-actions">
          <button type="button" className="btn ghost" onClick={() => setConfirmReset(false)}>{t('cancel')}</button>
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              dispatch({ type: 'resetAll' });
              sustain.cancel();
              cmp.cancel();
              setBundle(null);
              setCmpBundle(null);
              setError(null);
              setConfirmReset(false);
            }}
          >
            {t('reset_defaults_confirm')}
          </button>
        </div>
      </Modal>
    </div>
  );
}

function ThemeIcon({ theme }: { theme: Theme }) {
  const common = { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (theme === 'light') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
    );
  }
  if (theme === 'dark') {
    return (
      <svg {...common}>
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  );
}

function NavIcon({ view }: { view: View }) {
  const common = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, 'aria-hidden': true };
  if (view === 'parameters') return <svg {...common}><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>;
  if (view === 'portfolio') return <svg {...common}><path d="M12 3a9 9 0 1 0 9 9h-9z" /><path d="M15 3.5A9 9 0 0 1 20.5 9H15z" /></svg>;
  if (view === 'compare') return <svg {...common}><path d="M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M12 2v20" /></svg>;
  return <svg {...common}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>;
}

function Disclaimers() {
  const { t } = useI18n();
  const items: [TranslationKey, TranslationKey][] = [
    ['educational_disclaimer', 'educational_text'],
    ['app_explanation_title', 'app_explanation'],
    ['long_term_disclaimer', 'long_term_text'],
    ['returns_disclaimer', 'returns_text'],
    ['correlation_disclaimer', 'correlation_text'],
    ['real_withdrawal_disclaimer', 'real_withdrawal_text'],
    ['tax_disclaimer', 'tax_disclaimer_text'],
    ['data_info', 'data_text'],
  ];
  return (
    <div className="disclaimers">
      {items.map(([h, b]) => (
        <div key={h}>
          <h3>{t(h)}</h3>
          <p>{t(b)}</p>
        </div>
      ))}
    </div>
  );
}
