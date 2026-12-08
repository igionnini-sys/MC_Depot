import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { COMPARE_PRESET_KEYS, ComparisonPanel, buildComparisonCandidates } from '../components/ComparisonPanel';
import { escapeHtml } from '../components/Chart';
import { CORRELATION_ASSETS, getProfileData, scenarioMatrix } from '../config';
import { I18nProvider, makeI18n } from '../i18n';
import { DEFAULT_PARAMS, initialState, migrateState, reducer } from '../state/store';
import { alignCandidatesForComparison, runPortfolioComparison } from './comparison';
import { cagr } from './stats';

describe('asset-allocation comparison engine & state', () => {
  it('aligns candidate asset universes so identical allocations with different zero-weight rows get bit-identical paths', () => {
    const modFull = getProfileData('Moderate'); // 8 assets (3 active, 5 zero)
    const modActiveOnly = modFull.filter((a) => a.allocation > 0); // 3 assets only
    const aggActiveOnly = getProfileData('Aggressive').filter((a) => a.allocation > 0); // 2 assets only

    const candidates = [
      { id: 'a', label: 'Mod (active only)', accumulationAssets: modActiveOnly, retirementAssets: modActiveOnly },
      { id: 'b', label: 'Agg (2 assets)', accumulationAssets: aggActiveOnly, retirementAssets: aggActiveOnly },
      { id: 'c', label: 'Mod (full 8)', accumulationAssets: modFull, retirementAssets: modFull },
    ];

    const aligned = alignCandidatesForComparison(candidates);
    expect(aligned[0].accumulationAssets.map((x) => x.name)).toEqual(aligned[1].accumulationAssets.map((x) => x.name));
    expect(aligned[0].accumulationAssets.map((x) => x.name)).toEqual(aligned[2].accumulationAssets.map((x) => x.name));

    const res = runPortfolioComparison({
      params: { ...DEFAULT_PARAMS, taxCountry: 'it', nSimulations: 300, yearsToRetirement: 25, yearsRetired: 20 },
      candidates,
      correlation: { enabled: true, assets: CORRELATION_ASSETS, matrix: scenarioMatrix('normal_times') },
      seed: 12345,
      includeSustainable: false,
    });

    // Candidates 'a' and 'c' have the exact same non-zero weights and must get bit-identical Monte Carlo outcomes!
    expect(res.items[0].successRate).toBe(res.items[2].successRate);
    expect(res.items[0].accumulationNominal.median).toBe(res.items[2].accumulationNominal.median);
    expect(res.items[0].finalNominal.median).toBe(res.items[2].finalNominal.median);
    expect(Array.from(res.items[0].trajectory.p50)).toEqual(Array.from(res.items[2].trajectory.p50));
  });

  it('compares multiple risk profiles under Italian taxation with sustainable withdrawal estimates', () => {
    const candidates = (['Protective', 'Moderate', 'Aggressive'] as const).map((k) => ({
      id: `preset:${k}`,
      label: k,
      accumulationAssets: getProfileData(k),
      retirementAssets: getProfileData(k),
    }));

    const res = runPortfolioComparison({
      params: { ...DEFAULT_PARAMS, taxCountry: 'it', nSimulations: 400, yearsToRetirement: 30, yearsRetired: 25 },
      candidates,
      correlation: { enabled: true, assets: CORRELATION_ASSETS, matrix: scenarioMatrix('normal_times') },
      seed: 99,
      includeSustainable: true,
      sustainableScenarios: 200,
    });

    expect(res.items).toHaveLength(3);
    const [prot, mod, agg] = res.items;
    // Higher equity share yields higher median accumulation over 30 years
    expect(agg.accumulationNominal.median).toBeGreaterThan(mod.accumulationNominal.median);
    expect(mod.accumulationNominal.median).toBeGreaterThan(prot.accumulationNominal.median);
    expect(agg.cagrAccMedian).toBeGreaterThan(mod.cagrAccMedian);
    expect(mod.cagrAccMedian).toBeGreaterThan(prot.cagrAccMedian);
    expect(prot.cagrAccMedian).toBeGreaterThan(0);
    expect(mod.cagrAccMedian).toBeCloseTo(cagr(mod.accumulationNominal.median, res.totalDeposited, 30), 6);
    expect(mod.cagrAccRealMedian).toBeCloseTo(cagr(mod.accumulationReal.median, res.totalDepositedReal, 30), 6);

    for (const item of res.items) {
      expect(item.sustainableAnnualP10).toBeDefined();
      expect(item.sustainableAnnualP50).toBeDefined();
      expect(item.sustainableAnnualP50!).toBeGreaterThanOrEqual(item.sustainableAnnualP10!);
      expect(item.trajectory.p50).toHaveLength(56);
    }
  });

  it('saves, toggles, loads, deletes, and migrates custom allocations in store', () => {
    let s = initialState();
    expect(s.compareIds.length).toBeGreaterThanOrEqual(2);

    // Save current allocation
    s = reducer(s, { type: 'savePortfolio', name: '70/30 Oro' });
    expect(s.savedPortfolios).toHaveLength(1);
    const savedId = s.savedPortfolios[0].id;
    expect(s.compareIds).toContain(savedId);

    // Change active portfolio, then reload saved allocation
    s = reducer(s, { type: 'applyPresetBoth', profile: 'Protective', retirementProfile: 'Protective' });
    expect(s.assets.accumulation.find((a) => a.name === 'Stocks')?.allocation).toBe(20);
    s = reducer(s, { type: 'loadSavedPortfolio', id: savedId });
    expect(s.assets.accumulation.find((a) => a.name === 'Stocks')?.allocation).toBe(60);

    // Toggle and delete
    s = reducer(s, { type: 'toggleCompare', id: savedId });
    expect(s.compareIds).not.toContain(savedId);
    s = reducer(s, { type: 'deleteSavedPortfolio', id: savedId });
    expect(s.savedPortfolios).toHaveLength(0);

    // Migration from legacy state without savedPortfolios/compareIds populates defaults
    const migrated = migrateState({ lang: 'it', params: DEFAULT_PARAMS });
    expect(migrated.savedPortfolios).toEqual([]);
    expect(migrated.compareIds.length).toBeGreaterThan(0);
  });

  it('updates the old Dynamic preset in active plans while preserving custom weights and saved snapshots', () => {
    const oldWeights: Record<string, number> = { Stocks: 70, Bond: 10, Gold: 15, Cash: 5 };
    const customWeights: Record<string, number> = { ...oldWeights, Stocks: 69, Cash: 6 };
    const preset = getProfileData('Dynamic').map((asset) => asset.name === 'Stocks' ? { ...asset, ter: 0.31 } : asset);
    const old = preset.map((asset) => ({ ...asset, allocation: oldWeights[asset.name] ?? 0 }));
    const custom = preset.map((asset) => ({ ...asset, allocation: customWeights[asset.name] ?? 0 }));
    const saved = reducer({
      ...initialState(),
      selectedProfile: { accumulation: 'Dynamic', retirement: 'Moderate' },
      assets: { accumulation: old, retirement: old },
    }, { type: 'savePortfolio', name: 'Previous Dynamic' });

    const migrated = migrateState(saved);
    expect(migrated.assets).toEqual({ accumulation: preset, retirement: preset });
    expect(migrated.savedPortfolios[0].assets).toEqual(saved.assets);
    expect(migrateState(migrated)).toEqual(migrated);

    const separatePhases = migrateState({
      ...saved,
      useSamePortfolio: false,
      selectedProfile: { accumulation: 'Dynamic', retirement: 'Dynamic' },
      assets: { accumulation: custom, retirement: old },
    });
    expect(separatePhases.assets).toEqual({ accumulation: custom, retirement: preset });
  });

  it('builds candidates with optional retirement derisking and renders ComparisonPanel cleanly', () => {
    expect(COMPARE_PRESET_KEYS).toContain('AllStocks');
    expect(COMPARE_PRESET_KEYS).toContain('AllBonds');
    expect(COMPARE_PRESET_KEYS).toHaveLength(10);

    const s = reducer(initialState(), { type: 'toggleCompare', id: 'preset:Dynamic' });
    const { t, profileName } = makeI18n('it');
    const built = buildComparisonCandidates(s, true, { current: t('compare_current_portfolio'), profileName });
    expect(built.currentInvalid).toBe(false);
    expect(built.candidates.length).toBe(s.compareIds.length);
    const agg = built.candidates.find((c) => c.id === 'preset:Aggressive')!;
    expect(agg.label).toContain('→');
    expect(agg.accumulationAssets.find((a) => a.name === 'Stocks')?.allocation).toBe(80);
    expect(agg.retirementAssets).toEqual(getProfileData('Moderate'));

    const dynamic = built.candidates.find((c) => c.id === 'preset:Dynamic')!;
    expect(dynamic.accumulationAssets.filter((a) => a.allocation > 0).map(({ name, allocation }) => [name, allocation]))
      .toEqual([['Stocks', 80], ['Gold', 10], ['Cash', 10]]);
    expect(dynamic.retirementAssets).toEqual(getProfileData('Moderate'));

    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        { lang: 'it', children: createElement(ComparisonPanel, {
          state: s,
          dispatch: () => {},
          status: { kind: 'idle' },
          bundle: null,
          isStale: false,
          deriskPresets: false,
          onDeriskPresetsChange: () => {},
          onRun: () => {},
          onCancel: () => {},
          onApplyCandidate: () => {},
        }) },
      ),
    );
    expect(html).toContain(t('compare_title'));
    expect(html).toContain(t('compare_run', built.candidates.length));
  });

  it('escapes HTML special characters in chart tooltip strings', () => {
    expect(escapeHtml('<img src=x onerror="alert(1)"> & \'test\'')).toBe(
      '&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;test&#39;',
    );
  });
});
