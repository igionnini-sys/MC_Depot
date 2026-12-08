/** Asset-allocation comparison panel: presets + saved custom allocations + aligned Monte Carlo charts. */
import { useMemo, useState } from 'react';
import { deriskProfileFor, getProfileData, PROFILE_KEYS } from '../config';
import type { ComparisonCandidate, ComparisonItemResult, ComparisonResults } from '../engine/comparison';
import type { Asset } from '../engine/types';
import { useI18n } from '../i18n';
import { isAllocationValid, MAX_COMPARE_ITEMS, newSavedPortfolioId, type Action, type AppState } from '../state/store';
import type { ComparisonStatus } from '../state/useComparison';
import { baseOption, Chart, compactEur, escapeHtml, useChartTheme, type EChartsOption } from './Chart';
import { successTone } from './ResultsView';
import { Alert, Card, Segmented, Switch, Tabs } from './ui';

export const COMPARE_PRESET_KEYS = PROFILE_KEYS.filter((k) => k !== 'UserDefined');

/** Applies a preset's allocations and TERs onto the user's current asset return/tax-wrapper assumptions. */
function presetAssetsFromBase(profile: string, baseAssets: Asset[]): Asset[] {
  const raw = getProfileData(profile);
  const baseByName = new Map(baseAssets.map((a) => [a.name, a]));
  return raw.map((p) => {
    const user = baseByName.get(p.name);
    return user ? { ...user, allocation: p.allocation, ter: p.ter } : p;
  });
}

const sustainableMonthly = (annual: number) => Math.floor(annual / 12 / 10) * 10;

export function mixSummary(
  acc: Asset[],
  ret: Asset[],
  assetName: (n: string) => string,
  num: (v: number, d?: number) => string,
  twoPhaseLabel?: string,
): string {
  const fmt = (list: Asset[]) =>
    list
      .filter((a) => a.allocation > 0)
      .map((a) => `${num(a.allocation, a.allocation % 1 ? 1 : 0)}% ${assetName(a.name)}`)
      .join(' · ');
  const accText = fmt(acc);
  const same =
    acc.filter((a) => a.allocation > 0).length === ret.filter((a) => a.allocation > 0).length &&
    acc.every((a) => {
      const r = ret.find((x) => x.name === a.name);
      return Math.abs(a.allocation - (r?.allocation ?? 0)) <= 0.01;
    });
  return same || !twoPhaseLabel ? accText : `${accText} (${twoPhaseLabel})`;
}

export function buildComparisonCandidates(
  state: AppState,
  deriskPresets: boolean,
  labels: { current: string; profileName: (k: string) => string },
): { candidates: ComparisonCandidate[]; currentInvalid: boolean } {
  const currentValid = isAllocationValid(state.assets.accumulation) && isAllocationValid(state.assets.retirement);
  const currentSelected = state.compareIds.includes('current');
  const candidates: ComparisonCandidate[] = [];

  for (const id of state.compareIds) {
    if (id === 'current') {
      if (currentValid) {
        candidates.push({
          id: 'current',
          label: labels.current,
          accumulationAssets: state.assets.accumulation,
          retirementAssets: state.assets.retirement,
        });
      }
    } else if (id.startsWith('preset:')) {
      const key = id.slice('preset:'.length);
      if (!COMPARE_PRESET_KEYS.includes(key)) continue;
      const acc = presetAssetsFromBase(key, state.assets.accumulation);
      const retKey = deriskPresets ? deriskProfileFor(key) : key;
      const ret = retKey === key ? acc.map((a) => ({ ...a })) : presetAssetsFromBase(retKey, state.assets.retirement);
      const label = retKey === key ? labels.profileName(key) : `${labels.profileName(key)} → ${labels.profileName(retKey)}`;
      candidates.push({ id, label, accumulationAssets: acc, retirementAssets: ret });
    } else if (id.startsWith('saved:')) {
      const saved = state.savedPortfolios.find((p) => p.id === id);
      if (!saved) continue;
      if (!isAllocationValid(saved.assets.accumulation) || !isAllocationValid(saved.assets.retirement)) continue;
      candidates.push({
        id: saved.id,
        label: saved.name,
        accumulationAssets: saved.assets.accumulation,
        retirementAssets: saved.assets.retirement,
      });
    }
  }

  return { candidates, currentInvalid: currentSelected && !currentValid };
}

export interface ComparisonBundle {
  results: ComparisonResults;
  signature: string;
  deriskPresets: boolean;
}

export function ComparisonPanel({
  state,
  dispatch,
  status,
  bundle,
  isStale,
  deriskPresets,
  onDeriskPresetsChange,
  onRun,
  onCancel,
  onApplyCandidate,
}: {
  state: AppState;
  dispatch: (a: Action) => void;
  status: ComparisonStatus;
  bundle: ComparisonBundle | null;
  isStale: boolean;
  deriskPresets: boolean;
  onDeriskPresetsChange: (v: boolean) => void;
  onRun: () => void;
  onCancel: () => void;
  onApplyCandidate: (id: string) => void;
}) {
  const { t, eur, num, assetName, profileName } = useI18n();
  const th = useChartTheme();
  const [customName, setCustomName] = useState('');
  const [valueMode, setValueMode] = useState<'real' | 'nominal'>(state.params.useRealWithdrawal ? 'real' : 'nominal');
  const [trajPct, setTrajPct] = useState<'p50' | 'p10' | 'p90'>('p50');

  const currentValid = isAllocationValid(state.assets.accumulation) && isAllocationValid(state.assets.retirement);
  const { candidates, currentInvalid } = useMemo(
    () => buildComparisonCandidates(state, deriskPresets, { current: t('compare_current_portfolio'), profileName }),
    [state, deriskPresets, t, profileName],
  );

  const canSaveCurrent = currentValid;
  const handleSaveCurrent = () => {
    if (!canSaveCurrent) return;
    const defaultName = t('compare_save_default_name', state.savedPortfolios.length + 1);
    dispatch({ type: 'savePortfolio', name: customName.trim() || defaultName, id: newSavedPortfolioId() });
    setCustomName('');
  };

  const running = status.kind === 'running';
  const atMax = state.compareIds.length >= MAX_COMPARE_ITEMS;
  const isSelected = (id: string) => state.compareIds.includes(id);

  const currentMix = mixSummary(state.assets.accumulation, state.assets.retirement, assetName, num, t('compare_two_phase_tag'));

  return (
    <div className="stack">
      <Card title={t('compare_title')}>
        <p className="muted small">{t('compare_subtitle', MAX_COMPARE_ITEMS)}</p>

        {/* 1) Current portfolio + quick save */}
        <div className="compare-section">
          <div className="compare-current-row">
            <button
              type="button"
              className={`compare-chip${isSelected('current') ? ' on' : ''}`}
              aria-pressed={isSelected('current')}
              disabled={!isSelected('current') && atMax}
              onClick={() => dispatch({ type: 'toggleCompare', id: 'current' })}
            >
              <span className="compare-chip-head">
                <span className={`dot ${currentValid ? 'ok' : 'bad'}`} aria-hidden />
                <span className="compare-chip-title">{t('compare_current_portfolio')}</span>
              </span>
              <span className="compare-chip-meta">{currentMix || '—'}</span>
            </button>

            <div className="compare-save-box">
              <input
                type="text"
                className="compare-name-input"
                placeholder={t('compare_save_placeholder')}
                aria-label={t('compare_save_placeholder')}
                value={customName}
                maxLength={40}
                onChange={(e) => setCustomName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveCurrent();
                  }
                }}
              />
              <button type="button" className="btn secondary sm" disabled={!canSaveCurrent} onClick={handleSaveCurrent}>
                + {t('compare_save_current')}
              </button>
            </div>
          </div>
        </div>

        {/* 2) Built-in profiles */}
        <div className="compare-section">
          <h3>{t('compare_presets_heading')}</h3>
          <div className="compare-chip-grid">
            {COMPARE_PRESET_KEYS.map((key) => {
              const id = `preset:${key}`;
              const on = isSelected(id);
              const acc = getProfileData(key);
              const retKey = deriskPresets ? deriskProfileFor(key) : key;
              const title = retKey === key ? profileName(key) : `${profileName(key)} → ${profileName(retKey)}`;
              return (
                <button
                  key={id}
                  type="button"
                  className={`compare-chip${on ? ' on' : ''}`}
                  aria-pressed={on}
                  disabled={!on && atMax}
                  onClick={() => dispatch({ type: 'toggleCompare', id })}
                >
                  <span className="compare-chip-title">{title}</span>
                  <span className="compare-chip-meta">{mixSummary(acc, acc, assetName, num)}</span>
                </button>
              );
            })}
          </div>
          <Switch label={t('compare_derisk_presets')} checked={deriskPresets} onChange={onDeriskPresetsChange} />
        </div>

        {/* 3) Saved custom portfolios */}
        {state.savedPortfolios.length > 0 && (
          <div className="compare-section">
            <h3>{t('compare_saved_heading')}</h3>
            <div className="compare-chip-grid">
              {state.savedPortfolios.map((sp) => {
                const on = isSelected(sp.id);
                const mix = mixSummary(sp.assets.accumulation, sp.assets.retirement, assetName, num, t('compare_two_phase_tag'));
                return (
                  <div key={sp.id} className={`compare-chip saved-chip${on ? ' on' : ''}`}>
                    <button
                      type="button"
                      className="compare-chip-select"
                      aria-pressed={on}
                      disabled={!on && atMax}
                      onClick={() => dispatch({ type: 'toggleCompare', id: sp.id })}
                    >
                      <span className="compare-chip-title">{sp.name}</span>
                      <span className="compare-chip-meta">{mix}</span>
                    </button>
                    <button
                      type="button"
                      className="compare-chip-del"
                      aria-label={`${t('compare_delete_saved')}: ${sp.name}`}
                      title={t('compare_delete_saved')}
                      onClick={() => dispatch({ type: 'deleteSavedPortfolio', id: sp.id })}
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {atMax && <p className="muted small">{t('compare_max_note', MAX_COMPARE_ITEMS)}</p>}
        {currentInvalid && <Alert tone="warning">{t('compare_current_invalid')}</Alert>}
        {candidates.length < 2 && !currentInvalid && <Alert tone="info">{t('compare_select_min')}</Alert>}
        {status.kind === 'error' && <Alert tone="danger">{t('simulation_error', status.message)}</Alert>}

        <div className="compare-actions">
          {running ? (
            <div className="run-box" style={{ flex: 1 }}>
              <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(status.progress * 100)}>
                <span style={{ width: `${status.progress * 100}%` }} />
              </div>
              <div className="run-row">
                <span className="muted small">{t('compare_running', Math.min(status.candidateIndex + 1, status.candidateCount), status.candidateCount)}</span>
                <button type="button" className="btn ghost sm" onClick={onCancel}>{t('cancel')}</button>
              </div>
            </div>
          ) : (
            <button type="button" className="btn primary" disabled={candidates.length < 2} onClick={onRun}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M4 2.5v11l9-5.5z" fill="currentColor" /></svg>
              {t('compare_run', candidates.length)}
            </button>
          )}
        </div>
      </Card>

      {bundle ? (
        <>
          {isStale && <Alert tone="warning">{t('compare_stale')}</Alert>}
          <ComparisonResultsSection
            results={bundle.results}
            valueMode={valueMode}
            onValueModeChange={setValueMode}
            trajPct={trajPct}
            onTrajPctChange={setTrajPct}
            onApplyCandidate={onApplyCandidate}
            colors={th.series}
            eur={eur}
            num={num}
          />
        </>
      ) : (
        <div className="empty">
          <p className="muted">{t('compare_empty')}</p>
        </div>
      )}
    </div>
  );
}

function ComparisonResultsSection({
  results,
  valueMode,
  onValueModeChange,
  trajPct,
  onTrajPctChange,
  onApplyCandidate,
  colors,
  eur,
  num,
}: {
  results: ComparisonResults;
  valueMode: 'real' | 'nominal';
  onValueModeChange: (m: 'real' | 'nominal') => void;
  trajPct: 'p50' | 'p10' | 'p90';
  onTrajPctChange: (p: 'p50' | 'p10' | 'p90') => void;
  onApplyCandidate: (id: string) => void;
  colors: string[];
  eur: (v: number) => string;
  num: (v: number, d?: number) => string;
}) {
  const { t } = useI18n();
  const { items, params: p } = results;
  const hasRetirement = Math.trunc(p.yearsRetired) > 0;
  const hasSustainable = hasRetirement && items.some((it) => it.sustainableAnnualP10 !== undefined);

  const bestSuccess = Math.max(...items.map((x) => x.successRate));
  const bestAcc = Math.max(...items.map((x) => (valueMode === 'real' ? x.accumulationReal.median : x.accumulationNominal.median)));
  const bestFinal = Math.max(...items.map((x) => (valueMode === 'real' ? x.finalReal.median : x.finalNominal.median)));
  const bestCvar = Math.max(...items.map((x) => (valueMode === 'real' ? x.cvar5AccReal : x.cvar5AccNominal)));
  const bestSust = hasSustainable ? Math.max(...items.map((x) => x.sustainableAnnualP10 ?? 0)) : 0;

  return (
    <>
      <Card
        title={t('compare_table_title')}
        actions={(
          <Segmented<'real' | 'nominal'>
            ariaLabel={t('trajectory_mode')}
            value={valueMode}
            onChange={onValueModeChange}
            options={[
              { value: 'real', label: t('real') },
              { value: 'nominal', label: t('nominal') },
            ]}
          />
        )}
      >
        <div className="table-wrap">
          <table className="compare-table">
            <thead>
              <tr>
                <th>{t('compare_col_allocation')}</th>
                <th className="num">{t('compare_col_success')}</th>
                {hasSustainable && <th className="num">{t('compare_col_sustainable')}</th>}
                <th className="num">{t('compare_col_acc_median')}</th>
                <th className="num">{t('compare_col_cagr')}</th>
                <th className="num">{t('compare_col_final_median')}</th>
                <th className="num">{t('compare_col_cvar')}</th>
                <th className="num">{t('compare_col_taxes')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((item, idx) => {
                const color = colors[idx % colors.length];
                const accMed = valueMode === 'real' ? item.accumulationReal.median : item.accumulationNominal.median;
                const finMed = valueMode === 'real' ? item.finalReal.median : item.finalNominal.median;
                const cvar = valueMode === 'real' ? item.cvar5AccReal : item.cvar5AccNominal;
                const tone = successTone(item.successRate);
                const s10 = item.sustainableAnnualP10 !== undefined ? sustainableMonthly(item.sustainableAnnualP10) : 0;
                const s50 = item.sustainableAnnualP50 !== undefined ? sustainableMonthly(item.sustainableAnnualP50) : 0;
                return (
                  <tr key={item.id}>
                    <td>
                      <div className="compare-name-cell">
                        <span className="swatch" style={{ background: color }} aria-hidden />
                        <div>
                          <div className="compare-row-label">{item.label}</div>
                          {item.twoPhase && <span className="compare-phase-badge">{t('compare_two_phase_tag')}</span>}
                        </div>
                      </div>
                    </td>
                    <td className="num">
                      <span className={`compare-pill ${tone}${Math.abs(item.successRate - bestSuccess) < 1e-6 ? ' best' : ''}`}>
                        {num(item.successRate, 1)}%
                      </span>
                    </td>
                    {hasSustainable && (
                      <td className={`num${bestSust > 0 && Math.abs((item.sustainableAnnualP10 ?? 0) - bestSust) < 1e-6 ? ' compare-best' : ''}`}>
                        {eur(s10)} / {eur(s50)}
                      </td>
                    )}
                    <td className={`num${Math.abs(accMed - bestAcc) < 1e-6 ? ' compare-best' : ''}`}>{eur(accMed)}</td>
                    <td className="num">{num(valueMode === 'real' ? item.cagrAccRealMedian : item.cagrAccMedian, 2)}%</td>
                    <td className={`num${Math.abs(finMed - bestFinal) < 1e-6 ? ' compare-best' : ''}`}>{eur(finMed)}</td>
                    <td className={`num${Math.abs(cvar - bestCvar) < 1e-6 ? ' compare-best' : ''}`}>{eur(cvar)}</td>
                    <td className="num">{eur(item.medianTotalTaxes)}</td>
                    <td className="num">
                      {item.id !== 'current' && (
                        <button type="button" className="btn ghost sm" onClick={() => onApplyCandidate(item.id)}>
                          {t('compare_use_portfolio')}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {items[0] && items[0].trajectory.p50.length > 1 && (
        <Card
          title={t('compare_trajectory_title')}
          actions={(
            <Segmented<'p50' | 'p10' | 'p90'>
              ariaLabel={t('compare_trajectory_title')}
              value={trajPct}
              onChange={onTrajPctChange}
              options={[
                { value: 'p10', label: t('compare_trajectory_p10') },
                { value: 'p50', label: t('compare_trajectory_p50') },
                { value: 'p90', label: t('compare_trajectory_p90') },
              ]}
            />
          )}
        >
          <p className="muted small">{valueMode === 'real' ? t('trajectory_subtitle_real') : t('trajectory_subtitle_nominal')}</p>
          <ComparisonTrajectoryChart results={results} mode={valueMode} pct={trajPct} />
        </Card>
      )}

      <Card title={t('compare_charts_title')}>
        <Tabs
          tabs={[
            { id: 'scatter', label: t('compare_scatter_tab'), content: () => <ComparisonFrontierChart items={items} mode={valueMode} /> },
            { id: 'bars', label: t('compare_bars_tab'), content: () => <ComparisonDispersionCharts items={items} mode={valueMode} /> },
          ]}
        />
      </Card>
    </>
  );
}

function ComparisonTrajectoryChart({
  results,
  mode,
  pct,
}: {
  results: ComparisonResults;
  mode: 'real' | 'nominal';
  pct: 'p10' | 'p50' | 'p90';
}) {
  const { t, eur, lang } = useI18n();
  const th = useChartTheme();
  const { items, params } = results;
  const yearsAcc = Math.max(0, Math.trunc(params.yearsToRetirement));
  const yearsRet = Math.max(0, Math.trunc(params.yearsRetired));
  const currentAge = params.currentAge ?? 30;
  const startYear = params.startYear ?? 2027;
  const infl = params.inflation / 100;

  const option = useMemo<EChartsOption>(() => {
    const len = items[0]?.trajectory.p50.length ?? 0;
    const ages = Array.from({ length: len }, (_, i) => String(currentAge + i));
    const base = baseOption(th);

    const series: object[] = items.map((item, idx) => {
      const color = th.series[idx % th.series.length];
      const raw = item.trajectory[pct];
      const scaled = Array.from(raw, (v, i) => (mode === 'real' ? v / (1 + infl) ** i : v));
      return {
        type: 'line',
        name: item.label,
        data: scaled,
        showSymbol: false,
        lineStyle: { width: 2.5, color },
        itemStyle: { color },
        ...(idx === 0 && yearsAcc > 0 && yearsRet > 0
          ? {
              markLine: {
                symbol: 'none',
                silent: true,
                lineStyle: { color: th.warn, width: 1.5, type: 'dashed' },
                label: { show: true, position: 'insideEndTop', color: th.warn, fontSize: 11, fontWeight: 600, formatter: t('trajectory_retirement_marker') },
                data: [{ xAxis: yearsAcc }],
              },
            }
          : {}),
      };
    });

    return {
      ...base,
      grid: { left: 8, right: 20, top: 48, bottom: 32, containLabel: true },
      legend: { ...(base.legend as object), top: 0, type: 'scroll' },
      tooltip: {
        ...(base.tooltip as object),
        trigger: 'axis',
        formatter: (ps: { seriesName: string; value: number; color: string; dataIndex: number }[]) => {
          const idx = ps[0]?.dataIndex ?? 0;
          const header = `<b>${t('trajectory_age_label', currentAge + idx, startYear + idx)}</b>`;
          const lines = ps.map((entry) => `<span style="color:${entry.color}">●</span> ${escapeHtml(entry.seriesName)}: <b>${eur(entry.value)}</b>`);
          return [header, ...lines].join('<br/>');
        },
      },
      xAxis: {
        ...(base.xAxis as object),
        type: 'category',
        boundaryGap: false,
        data: ages,
        name: t('trajectory_age_axis'),
        nameLocation: 'middle',
        nameGap: 26,
      },
      yAxis: {
        ...(base.yAxis as object),
        type: 'value',
        min: 0,
        axisLabel: { color: th.muted, fontSize: 11, formatter: (v: number) => compactEur(v, lang) },
      },
      series,
    };
  }, [items, mode, pct, th, currentAge, startYear, infl, yearsAcc, yearsRet, t, eur, lang]);

  return <Chart option={option} height={360} ariaLabel={t('compare_trajectory_title')} />;
}

function ComparisonFrontierChart({ items, mode }: { items: ComparisonItemResult[]; mode: 'real' | 'nominal' }) {
  const { t, eur, num, lang } = useI18n();
  const th = useChartTheme();

  const option = useMemo<EChartsOption>(() => {
    const base = baseOption(th);
    const series = items.map((item, idx) => {
      const color = th.series[idx % th.series.length];
      const x = mode === 'real' ? item.cvar5AccReal : item.cvar5AccNominal;
      const y = mode === 'real' ? item.accumulationReal.median : item.accumulationNominal.median;
      return {
        type: 'scatter',
        name: item.label,
        symbolSize: 18,
        itemStyle: { color },
        label: {
          show: true,
          position: 'top',
          formatter: item.label,
          color: th.text,
          fontSize: 11,
          fontWeight: 600,
        },
        data: [[x, y, item.successRate]],
      };
    });

    return {
      ...base,
      grid: { left: 12, right: 28, top: 48, bottom: 36, containLabel: true },
      legend: { ...(base.legend as object), top: 0, type: 'scroll' },
      tooltip: {
        ...(base.tooltip as object),
        trigger: 'item',
        formatter: (p: { seriesName: string; value: [number, number, number]; color: string }) =>
          `<span style="color:${p.color}">●</span> <b>${escapeHtml(p.seriesName)}</b><br/>` +
          `${t('compare_col_acc_median')}: <b>${eur(p.value[1])}</b><br/>` +
          `${t('compare_col_cvar')}: <b>${eur(p.value[0])}</b><br/>` +
          `${t('compare_col_success')}: <b>${num(p.value[2], 1)}%</b>`,
      },
      xAxis: {
        ...(base.xAxis as object),
        type: 'value',
        scale: true,
        name: t('compare_scatter_x'),
        nameLocation: 'middle',
        nameGap: 28,
        axisLabel: { color: th.muted, fontSize: 11, formatter: (v: number) => compactEur(v, lang) },
      },
      yAxis: {
        ...(base.yAxis as object),
        type: 'value',
        scale: true,
        name: t('compare_scatter_y'),
        axisLabel: { color: th.muted, fontSize: 11, formatter: (v: number) => compactEur(v, lang) },
      },
      series,
    };
  }, [items, mode, th, t, eur, num, lang]);

  return <Chart option={option} height={340} ariaLabel={t('compare_scatter_tab')} />;
}

function ComparisonDispersionCharts({ items, mode }: { items: ComparisonItemResult[]; mode: 'real' | 'nominal' }) {
  const { t, eur, lang } = useI18n();
  const th = useChartTheme();

  const makeOption = (pick: (it: ComparisonItemResult) => { p10: number; median: number; p90: number }): EChartsOption => {
    const base = baseOption(th);
    const names = items.map((it) => it.label);
    return {
      ...base,
      grid: { left: 8, right: 16, top: 42, bottom: 28, containLabel: true },
      tooltip: {
        ...(base.tooltip as object),
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (ps: { seriesName: string; value: number; color: string; name: string }[]) =>
          `<b>${escapeHtml(ps[0]?.name ?? '')}</b><br/>` +
          ps.map((p) => `<span style="color:${p.color}">●</span> ${escapeHtml(p.seriesName)}: <b>${eur(p.value)}</b>`).join('<br/>'),
      },
      xAxis: {
        ...(base.xAxis as object),
        type: 'category',
        data: names,
        axisLabel: { color: th.muted, fontSize: 11, interval: 0, overflow: 'truncate', width: 90 },
      },
      yAxis: {
        ...(base.yAxis as object),
        type: 'value',
        axisLabel: { color: th.muted, fontSize: 11, formatter: (v: number) => compactEur(v, lang) },
      },
      series: [
        { type: 'bar', name: '10%', itemStyle: { color: th.warn }, data: items.map((it) => pick(it).p10) },
        { type: 'bar', name: `50% (${t('median')})`, itemStyle: { color: th.series[0] }, data: items.map((it) => pick(it).median) },
        { type: 'bar', name: '90%', itemStyle: { color: th.good }, data: items.map((it) => pick(it).p90) },
      ],
    };
  };

  const accOption = useMemo(
    () => makeOption((it) => (mode === 'real' ? it.accumulationReal : it.accumulationNominal)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, mode, th, lang, t, eur],
  );
  const finOption = useMemo(
    () => makeOption((it) => (mode === 'real' ? it.finalReal : it.finalNominal)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, mode, th, lang, t, eur],
  );

  return (
    <div className="chart-grid">
      <figure className="figure">
        <figcaption>{t('compare_bars_acc')}</figcaption>
        <Chart option={accOption} height={300} ariaLabel={t('compare_bars_acc')} />
      </figure>
      <figure className="figure">
        <figcaption>{t('compare_bars_final')}</figcaption>
        <Chart option={finOption} height={300} ariaLabel={t('compare_bars_final')} />
      </figure>
    </div>
  );
}
