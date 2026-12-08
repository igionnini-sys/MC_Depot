/** Portfolio configuration (port of profile selector, asset editor, allocation controls, pie & summary). */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CORRELATION_ASSETS, PROFILE_KEYS } from '../config';
import type { Asset } from '../engine/types';
import { useI18n, type TranslationKey } from '../i18n';
import { isAllocationValid, newSavedPortfolioId, totalAllocation, type Action, type AppState, type Phase } from '../state/store';
import { computePortfolioTaxProfile } from '../tax/de/brokerage';
import { computeItalianPortfolioProfile } from '../tax/it/brokerage';
import { baseOption, Chart, useChartTheme, type ChartTheme } from './Chart';
import { Alert, Card, NumberField, Select, Switch } from './ui';

/** Colour follows the asset (fixed slot), never its rank in the current list. */
export function assetColor(th: ChartTheme, name: string): string {
  const i = CORRELATION_ASSETS.indexOf(name);
  return th.series[(i < 0 ? 0 : i) % th.series.length];
}

export function PortfolioPanel({ state, dispatch }: { state: AppState; dispatch: (a: Action) => void }) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>('accumulation');
  const [savedFlash, setSavedFlash] = useState(false);
  const flashTimer = useRef<number | null>(null);
  const bothValid = isAllocationValid(state.assets.accumulation) && isAllocationValid(state.assets.retirement);

  useEffect(() => () => {
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
  }, []);

  const quickSave = () => {
    if (!bothValid) return;
    const label = state.useSamePortfolio
      ? `${state.selectedProfile.accumulation} #${state.savedPortfolios.length + 1}`
      : `${state.selectedProfile.accumulation} → ${state.selectedProfile.retirement} #${state.savedPortfolios.length + 1}`;
    dispatch({ type: 'savePortfolio', name: label, id: newSavedPortfolioId() });
    setSavedFlash(true);
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setSavedFlash(false), 1800);
  };

  return (
    <div className="stack">
      <Card
        title={t('portfolio_config')}
        actions={(
          <button type="button" className="btn secondary sm" disabled={!bothValid} onClick={quickSave}>
            {savedFlash ? `✓ ${t('compare_saved_badge')}` : `+ ${t('compare_save_current')}`}
          </button>
        )}
      >
        <Switch
          label={t('use_same_portfolio')}
          help={t('use_same_portfolio_help')}
          checked={state.useSamePortfolio}
          onChange={(value) => dispatch({ type: 'samePortfolio', value })}
        />
        {!state.useSamePortfolio && (
          <div className="segmented wide" role="tablist">
            {(['accumulation', 'retirement'] as Phase[]).map((ph) => (
              <button key={ph} type="button" role="tab" aria-selected={phase === ph} className={phase === ph ? 'on' : ''} onClick={() => setPhase(ph)}>
                {t(ph === 'accumulation' ? 'accumulation_short' : 'retirement_short')}
                <span className={`dot ${isAllocationValid(state.assets[ph]) ? 'ok' : 'bad'}`} aria-hidden />
              </button>
            ))}
          </div>
        )}
      </Card>
      <PhaseEditor key={state.useSamePortfolio ? 'accumulation' : phase} phase={state.useSamePortfolio ? 'accumulation' : phase} state={state} dispatch={dispatch} />
    </div>
  );
}

function PhaseEditor({ phase, state, dispatch }: { phase: Phase; state: AppState; dispatch: (a: Action) => void }) {
  const { t, profileName, num } = useI18n();
  const [profilePending, setProfilePending] = useState(false);
  const assets = state.assets[phase];
  const total = totalAllocation(assets);
  const valid = isAllocationValid(assets);
  const title = state.useSamePortfolio
    ? t('unified_portfolio')
    : phase === 'accumulation'
      ? t('accumulation_portfolio')
      : t('retirement_portfolio');

  return (
    <div className="portfolio-grid">
      <Card title={title}>
        <div className="profile-row">
          <Select
            label={phase === 'accumulation' ? t('accumulation_profile') : t('retirement_profile')}
            value={state.selectedProfile[phase]}
            options={PROFILE_KEYS.map((k) => ({ value: k, label: profileName(k) }))}
            onChange={(profile) => {
              dispatch({ type: 'selectProfile', phase, profile });
              setProfilePending(true);
            }}
          />
          <button
            type="button"
            className={`btn ${profilePending ? 'primary' : 'secondary'}`}
            onClick={() => {
              dispatch({ type: 'loadProfile', phase });
              setProfilePending(false);
            }}
          >
            {t('load_profile')}
          </button>
        </div>
        {profilePending && <p className="profile-hint">{t('profile_pending_hint')}</p>}

        <div className="alloc-status">
          <div className="alloc-bar" aria-hidden>
            <span style={{ width: `${Math.min(total, 100)}%` }} className={valid ? 'ok' : total > 100 ? 'over' : 'under'} />
          </div>
          <div className="alloc-alert-row">
            <Alert tone={valid ? 'success' : 'danger'}>
              {valid ? t('correct_allocation', num(total, 1)) : t('total_allocation_error', num(total, 1))}
            </Alert>
            {!valid && total > 0 && (
              <button type="button" className="btn secondary sm" onClick={() => dispatch({ type: 'normalizeAllocations', phase })}>
                {t('normalize_allocations')}
              </button>
            )}
          </div>
        </div>

        <p className="muted small">{t('historical_calibration_note')}</p>
        <ul className="asset-list">
          {assets.map((a, i) => (
            <AssetRow key={a.name} asset={a} german={state.params.taxCountry === 'de'} italian={state.params.taxCountry === 'it'} onChange={(patch) => dispatch({ type: 'updateAsset', phase, index: i, patch })} />
          ))}
        </ul>

        <div className="btn-row">
          <button type="button" className="btn ghost" onClick={() => dispatch({ type: 'resetAllocations', phase })}>{t('reset_allocations')}</button>
          <button type="button" className="btn ghost" disabled={total <= 0} onClick={() => dispatch({ type: 'balanceAllocations', phase })}>{t('balance_allocations')}</button>
          <button type="button" className="btn ghost" disabled={valid || total <= 0} onClick={() => dispatch({ type: 'normalizeAllocations', phase })}>{t('normalize_allocations')}</button>
        </div>
      </Card>

      <Card title={t('portfolio_distribution')} className="sticky-card">
        <AllocationChart assets={assets} total={total} valid={valid} />
      </Card>
    </div>
  );
}

function AssetRow({ asset, german, italian, onChange }: { asset: Asset; german: boolean; italian: boolean; onChange: (patch: Partial<Asset>) => void }) {
  const { t, assetName, num } = useI18n();
  const th = useChartTheme();
  const [open, setOpen] = useState(false);

  const itRule = useMemo(
    () => (italian ? computeItalianPortfolioProfile([{ ...asset, allocation: 100 }]).positions[0] : undefined),
    [asset, italian],
  );

  const wrapperLabel = useMemo(() => {
    if (german) {
      const rule = computePortfolioTaxProfile([{ ...asset, allocation: 100 }]).positions?.[0];
      return rule ? t(`de_wrapper_${rule.treatment}` as TranslationKey) : null;
    }
    if (italian) {
      return itRule ? t(`it_wrapper_${itRule.treatment}` as TranslationKey) : null;
    }
    return null;
  }, [asset, german, italian, itRule, t]);

  const hasCustomTax =
    (german && Boolean(asset.germanTaxTreatment || (asset.distributionYield ?? 0) > 0)) ||
    (italian && Boolean(asset.italianTaxTreatment || (asset.italianGovernmentShare ?? 0) > 0 || (asset.distributionYield ?? 0) > 0));

  return (
    <li className={`asset-row ${asset.allocation > 0 ? 'active' : ''}`}>
      <div className="asset-main">
        <span className="swatch" style={{ background: assetColor(th, asset.name) }} aria-hidden />
        <div className="asset-info">
          <span className="asset-name">{assetName(asset.name)}</span>
          <span className="asset-meta">
            TER {num(asset.ter, 2)}%
            {wrapperLabel ? ` · ${wrapperLabel}` : ''}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={asset.allocation}
          aria-label={`${assetName(asset.name)} ${t('allocation_percent')}`}
          onChange={(e) => onChange({ allocation: Number(e.target.value) })}
        />
        <NumberField compact suffix="%" label={t('allocation_percent')} value={asset.allocation} min={0} max={100} step={1} decimals={2} onChange={(v) => onChange({ allocation: v })} />
        <button
          type="button"
          className={`icon-btn${hasCustomTax ? ' has-custom' : ''}`}
          aria-expanded={open}
          aria-label={t('advanced_parameters')}
          onClick={() => setOpen((o) => !o)}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden style={{ transform: open ? 'rotate(180deg)' : undefined }}>
            <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {open && (
        <div className="asset-advanced">
          <NumberField label={t('ter_percent')} value={asset.ter} min={0} max={5} step={0.01} decimals={3} onChange={(v) => onChange({ ter: v })} />
          <NumberField label={t('return_percent')} value={asset.return} step={0.1} decimals={2} onChange={(v) => onChange({ return: v })} />
          <NumberField label={t('volatility_percent')} value={asset.volatility} min={0} step={0.1} decimals={2} onChange={(v) => onChange({ volatility: v })} />
          <NumberField label={t('min_return_percent')} value={asset.min_return} step={1} decimals={2} onChange={(v) => onChange({ min_return: v })} />
          <NumberField label={t('max_return_percent')} value={asset.max_return} step={1} decimals={2} onChange={(v) => onChange({ max_return: v })} />
          {german && (
            <>
              <Select label={t('de_asset_treatment')} help={t('de_asset_treatment_help')}
                value={asset.germanTaxTreatment ?? 'default'}
                options={(['default', 'equityFund', 'mixedFund', 'bondFund', 'realEstateFund', 'foreignRealEstateFund', 'cash', 'security', 'goldDelivery'] as const)
                  .map((value) => ({ value, label: t(('de_wrapper_' + value) as TranslationKey) }))}
                onChange={(value) => onChange({ germanTaxTreatment: value === 'default' ? undefined : value })} />
              <NumberField label={t('de_distribution_yield')} help={t('de_distribution_yield_help')}
                value={asset.distributionYield ?? 0} min={0} max={100} step={.1} decimals={2}
                onChange={(value) => onChange({ distributionYield: value })} />
            </>
          )}
          {italian && <>
            <Select label={t('it_asset_treatment')} help={t('it_asset_treatment_help')}
              value={asset.italianTaxTreatment ?? 'default'}
              options={(['default', 'fund', 'security', 'governmentBond', 'cash'] as const)
                .map((value) => ({ value, label: t(('it_wrapper_' + value) as TranslationKey) }))}
              onChange={(value) => onChange({ italianTaxTreatment: value === 'default' ? undefined : value })} />
            {itRule?.treatment === 'fund' &&
              <NumberField label={t('it_fund_government_share')} help={t('it_fund_government_share_help')}
                value={asset.italianGovernmentShare ?? 0} min={0} max={100} step={1}
                onChange={(value) => onChange({ italianGovernmentShare: value })} />}
            {itRule?.treatment !== 'cash' &&
              <NumberField label={t('it_distribution_yield')} help={t('it_distribution_yield_help')}
                value={asset.distributionYield ?? 0} min={0} max={100} step={0.1} decimals={2}
                onChange={(value) => onChange({ distributionYield: value })} />}
          </>}
        </div>
      )}
    </li>
  );
}

function AllocationChart({ assets, total, valid }: { assets: Asset[]; total: number; valid: boolean }) {
  const { t, assetName, num } = useI18n();
  const th = useChartTheme();
  const active = useMemo(() => assets.filter((a) => a.allocation > 0), [assets]);
  const delta = total - 100;

  const option = useMemo(() => {
    const data = active.map((a) => ({
      name: assetName(a.name),
      value: a.allocation,
      itemStyle: { color: assetColor(th, a.name) },
    }));
    if (total < 100 && !valid) {
      data.push({
        name: t('unallocated'),
        value: Math.max(0, +(100 - total).toFixed(2)),
        itemStyle: { color: th.grid },
      });
    }
    return {
      ...baseOption(th),
      legend: { show: false },
      xAxis: { show: false },
      yAxis: { show: false },
      tooltip: { ...(baseOption(th).tooltip as object), trigger: 'item', formatter: (p: { name: string; value: number }) => `${p.name}: <b>${num(p.value, 1)}%</b>` },
      series: [{
        type: 'pie',
        radius: ['58%', '86%'],
        avoidLabelOverlap: true,
        itemStyle: { borderColor: th.surface, borderWidth: 2, borderRadius: 4 },
        label: { show: false },
        data,
      }],
    };
  }, [active, total, valid, th, assetName, num, t]);

  if (!active.length) return <p className="muted">{t('no_asset_selected')}</p>;

  return (
    <>
      <div className="donut-wrap">
        <Chart option={option} height={220} ariaLabel={t('portfolio_distribution')} />
        <div className={`donut-center ${valid ? 'ok' : delta > 0 ? 'over' : 'under'}`} aria-hidden>
          <span className="donut-total">{num(total, 1)}%</span>
          {!valid && <span className="donut-delta">{delta > 0 ? `+${num(delta, 1)}%` : `${num(delta, 1)}%`}</span>}
        </div>
      </div>
      <ul className="legend-list">
        {active.map((a) => (
          <li key={a.name}>
            <span className="swatch" style={{ background: assetColor(th, a.name) }} aria-hidden />
            <span>{assetName(a.name)}</span>
            <span className="num">{num(a.allocation, 1)}%</span>
          </li>
        ))}
        {!valid && total < 100 && (
          <li className="muted">
            <span className="swatch" style={{ background: th.grid }} aria-hidden />
            <span>{t('unallocated')}</span>
            <span className="num">{num(100 - total, 1)}%</span>
          </li>
        )}
      </ul>
    </>
  );
}
