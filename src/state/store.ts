/** App state (replaces st.session_state + PortfolioManager), persisted in localStorage. */
import { useEffect, useReducer } from 'react';
import { DEFAULT_ACCUMULATION_PROFILE, DEFAULT_RETIREMENT_PROFILE, getProfileData, migrateAssetDefaults, type ScenarioKey } from '../config';
import type { Asset, SimulationParams } from '../engine/types';
import type { Lang } from '../i18n';
import { applyWizardAnswers, type WizardAnswers } from './wizard';

export type Phase = 'accumulation' | 'retirement';
export type Theme = 'system' | 'light' | 'dark';

export interface SavedPortfolio {
  id: string;
  name: string;
  useSamePortfolio: boolean;
  assets: Record<Phase, Asset[]>;
}

export const MAX_COMPARE_ITEMS = 8;
export const DEFAULT_COMPARE_IDS = ['current', 'preset:Conservative', 'preset:Moderate', 'preset:Aggressive'];

export interface AppState {
  lang: Lang;
  theme: Theme;
  params: SimulationParams;
  useSamePortfolio: boolean;
  selectedProfile: Record<Phase, string>;
  assets: Record<Phase, Asset[]>;
  correlation: { enabled: boolean; scenario: ScenarioKey };
  savedPortfolios: SavedPortfolio[];
  compareIds: string[];
}

export const DEFAULT_PARAMS: SimulationParams = {
  initialAmount: 0,
  yearsToRetirement: 40,
  yearsRetired: 25,
  annualContribution: 6000,
  adjustContributionInflation: true,
  inflation: 2.5,
  useRealWithdrawal: true,
  withdrawal: 12000,
  capitalGainsTaxRate: 26,
  nSimulations: 10000,
  taxCountry: 'simplified',
  currentAge: 30,
  startYear: 2027,
  filingStatus: 'single',
  kirchensteuer: 'none',
  childrenCount: 0,
  accumulationMarginalTaxRate: 35,
  otherRetirementIncome: 0,
  contributionSplitMode: 'auto',
  manualAvdContribution: 1800,
  indexTaxLimitsToInflation: false,
  taxLimitsInflationRate: 2.5,
  itPriorPensionYears: 0,
  itPensionGovernmentShare: 0,
  itPensionDeductibleShare: 100,
  itPensionAccessAge: 67,
  itPensionPayoutMode: 'defined',
  itPensionPayoutYears: 20,
  itLumpSumPercent: 0,
  deSubsidyEligible: true,
  deChildEligibilityYears: [],
  dePayoutStartAge: 65,
  dePayoutEndAge: 85,
  deLumpSumPercent: 0,
  dePayoutMode: 'plan',
  deAnnuityMonthlyPer10k: 30,
};

export type Action =
  | { type: 'lang'; lang: Lang }
  | { type: 'theme'; theme: Theme }
  | { type: 'param'; key: keyof SimulationParams; value: number | boolean | string | number[] | undefined }
  | { type: 'samePortfolio'; value: boolean }
  | { type: 'selectProfile'; phase: Phase; profile: string }
  | { type: 'loadProfile'; phase: Phase }
  | { type: 'updateAsset'; phase: Phase; index: number; patch: Partial<Asset> }
  | { type: 'resetAllocations'; phase: Phase }
  | { type: 'balanceAllocations'; phase: Phase }
  | { type: 'normalizeAllocations'; phase: Phase }
  | { type: 'correlation'; enabled?: boolean; scenario?: ScenarioKey }
  | { type: 'savePortfolio'; name: string; id?: string }
  | { type: 'deleteSavedPortfolio'; id: string }
  | { type: 'loadSavedPortfolio'; id: string }
  | { type: 'applyPresetBoth'; profile: string; retirementProfile?: string }
  | { type: 'toggleCompare'; id: string }
  | { type: 'applyWizard'; answers: WizardAnswers }
  | { type: 'resetAll' };

export const STORAGE_KEY = 'finret.state.v2';
export const LEGACY_STORAGE_KEY_V1 = 'finret.state.v1';

export const newSavedPortfolioId = () => `saved:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const previousDynamicWeights = new Map([
  ['Stocks', 70], ['Bond', 10], ['Gold', 15], ['REIT', 0],
  ['Commodities', 0], ['Cash', 5], ['UserAsset1', 0], ['UserAsset2', 0],
]);

function migrateActiveAssets(assets: Asset[], profile: string | undefined): Asset[] {
  const updated = migrateAssetDefaults(assets);
  if (profile !== 'Dynamic' || assets.length !== previousDynamicWeights.size) return updated;

  const savedWeights = new Map(assets.map(({ name, allocation }) => [name, allocation]));
  for (const [name, allocation] of previousDynamicWeights) {
    if (savedWeights.get(name) !== allocation) return updated;
  }

  const newWeights = new Map(getProfileData(profile).map(({ name, allocation }) => [name, allocation]));
  return updated.map((asset) => ({ ...asset, allocation: newWeights.get(asset.name) ?? asset.allocation }));
}

export function initialState(): AppState {
  const acc = getProfileData(DEFAULT_ACCUMULATION_PROFILE);
  const navLang = typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('it') ? 'it' : 'en';
  return {
    lang: navLang,
    theme: 'system',
    params: { ...DEFAULT_PARAMS },
    useSamePortfolio: true,
    selectedProfile: { accumulation: DEFAULT_ACCUMULATION_PROFILE, retirement: DEFAULT_RETIREMENT_PROFILE },
    assets: { accumulation: acc, retirement: acc.map((a) => ({ ...a })) },
    correlation: { enabled: true, scenario: 'normal_times' },
    savedPortfolios: [],
    compareIds: [...DEFAULT_COMPARE_IDS],
  };
}

/** Merges saved v1 or v2 state with defaults so missing fields are populated cleanly. */
export function migrateState(saved: Partial<AppState> | null | undefined, base: AppState = initialState()): AppState {
  if (!saved || typeof saved !== 'object') return base;
  const mergedParams: SimulationParams = { ...base.params, ...saved.params };
  if (saved.params?.taxLimitsInflationRate === undefined && typeof saved.params?.inflation === 'number') {
    mergedParams.taxLimitsInflationRate = saved.params.inflation;
  }
  if (mergedParams.taxCountry === 'de' && (mergedParams.startYear ?? 2027) < 2025) {
    mergedParams.startYear = 2025;
  }
  const savedPortfolios: SavedPortfolio[] = Array.isArray(saved.savedPortfolios)
    ? saved.savedPortfolios
        .filter((sp): sp is SavedPortfolio => Boolean(sp && typeof sp.id === 'string' && typeof sp.name === 'string' && sp.assets?.accumulation?.length))
        .map((sp) => ({
          id: sp.id,
          name: sp.name,
          useSamePortfolio: Boolean(sp.useSamePortfolio),
          assets: {
            accumulation: migrateAssetDefaults(sp.assets.accumulation),
            retirement: sp.assets.retirement?.length ? migrateAssetDefaults(sp.assets.retirement) : migrateAssetDefaults(sp.assets.accumulation),
          },
        }))
    : base.savedPortfolios;
  const validSavedIds = new Set(savedPortfolios.map((sp) => sp.id));
  const compareIds = Array.isArray(saved.compareIds)
    ? saved.compareIds.filter((id) => typeof id === 'string' && (id === 'current' || id.startsWith('preset:') || validSavedIds.has(id))).slice(0, MAX_COMPARE_ITEMS)
    : base.compareIds;
  const retirementProfilePhase = (saved.useSamePortfolio ?? base.useSamePortfolio) ? 'accumulation' : 'retirement';
  return {
    ...base,
    ...saved,
    params: mergedParams,
    selectedProfile: { ...base.selectedProfile, ...saved.selectedProfile },
    assets: saved.assets?.accumulation?.length ? {
      accumulation: migrateActiveAssets(saved.assets.accumulation, saved.selectedProfile?.accumulation),
      retirement: saved.assets.retirement?.length
        ? migrateActiveAssets(saved.assets.retirement, saved.selectedProfile?.[retirementProfilePhase])
        : base.assets.retirement,
    } : base.assets,
    correlation: { ...base.correlation, ...saved.correlation },
    savedPortfolios,
    compareIds: compareIds.length > 0 ? compareIds : base.compareIds,
  };
}

function load(): AppState {
  const init = initialState();
  try {
    const rawV2 = localStorage.getItem(STORAGE_KEY);
    if (rawV2) {
      return migrateState(JSON.parse(rawV2) as Partial<AppState>, init);
    }
    const rawV1 = localStorage.getItem(LEGACY_STORAGE_KEY_V1);
    if (rawV1) {
      return migrateState(JSON.parse(rawV1) as Partial<AppState>, init);
    }
    return init;
  } catch {
    return init;
  }
}

const copy = (assets: Asset[]) => assets.map((a) => ({ ...a }));

/** When the same portfolio is used for both phases, retirement mirrors accumulation. */
function withAssets(s: AppState, phase: Phase, assets: Asset[]): AppState {
  const next = { ...s.assets, [phase]: assets };
  if (s.useSamePortfolio && phase === 'accumulation') next.retirement = copy(assets);
  return { ...s, assets: next };
}

export function reducer(s: AppState, a: Action): AppState {
  switch (a.type) {
    case 'lang':
      return { ...s, lang: a.lang };
    case 'theme':
      return { ...s, theme: a.theme };
    case 'param': {
      const nextParams: SimulationParams = { ...s.params, [a.key]: a.value };
      if (a.key === 'taxCountry' && a.value === 'de' && (nextParams.startYear ?? 2027) < 2025) {
        nextParams.startYear = 2025;
      }
      if (a.key === 'deStatutoryPensionAge') {
        const minStart = typeof a.value === 'number' ? a.value : 65;
        if ((nextParams.dePayoutStartAge ?? 65) < minStart) {
          nextParams.dePayoutStartAge = minStart;
        }
      }
      return { ...s, params: nextParams };
    }
    case 'samePortfolio': {
      const next = { ...s, useSamePortfolio: a.value };
      return a.value ? withAssets(next, 'accumulation', s.assets.accumulation) : next;
    }
    case 'selectProfile':
      return { ...s, selectedProfile: { ...s.selectedProfile, [a.phase]: a.profile } };
    case 'loadProfile': {
      const data = getProfileData(s.selectedProfile[a.phase]);
      if (!data.length) return s;
      const next = withAssets(s, a.phase, data);
      if (s.useSamePortfolio && a.phase === 'accumulation') {
        next.selectedProfile = { ...next.selectedProfile, retirement: s.selectedProfile.accumulation };
      }
      return next;
    }
    case 'updateAsset':
      return withAssets(s, a.phase, s.assets[a.phase].map((x, i) => (i === a.index ? { ...x, ...a.patch } : x)));
    case 'resetAllocations':
      return withAssets(s, a.phase, s.assets[a.phase].map((x) => ({ ...x, allocation: 0 })));
    case 'balanceAllocations': {
      const assets = s.assets[a.phase];
      const active = assets.filter((x) => x.allocation > 0).length;
      if (!active) return s;
      const eq = Math.round((100 / active) * 100) / 100;
      const balanced = assets.map((x) => ({ ...x, allocation: x.allocation > 0 ? eq : 0 }));
      const diff = Math.round((100 - totalAllocation(balanced)) * 100) / 100;
      if (diff !== 0) {
        const firstIdx = balanced.findIndex((x) => x.allocation > 0);
        if (firstIdx >= 0) {
          balanced[firstIdx] = {
            ...balanced[firstIdx],
            allocation: Math.round((balanced[firstIdx].allocation + diff) * 100) / 100,
          };
        }
      }
      return withAssets(s, a.phase, balanced);
    }
    case 'normalizeAllocations': {
      const assets = s.assets[a.phase];
      const total = totalAllocation(assets);
      if (total <= 0 || isAllocationValid(assets)) return s;
      const scaled = assets.map((x) => ({
        ...x,
        allocation: x.allocation > 0 ? Math.round((x.allocation / total) * 10000) / 100 : 0,
      }));
      const diff = Math.round((100 - totalAllocation(scaled)) * 100) / 100;
      if (diff !== 0) {
        let bestIdx = -1;
        for (let i = 0; i < scaled.length; i++) {
          if (scaled[i].allocation > 0 && (bestIdx < 0 || scaled[i].allocation > scaled[bestIdx].allocation)) bestIdx = i;
        }
        if (bestIdx >= 0) {
          scaled[bestIdx] = { ...scaled[bestIdx], allocation: Math.round((scaled[bestIdx].allocation + diff) * 100) / 100 };
        }
      }
      return withAssets(s, a.phase, scaled);
    }
    case 'correlation':
      return {
        ...s,
        correlation: { enabled: a.enabled ?? s.correlation.enabled, scenario: a.scenario ?? s.correlation.scenario },
      };
    case 'savePortfolio': {
      const trimmed = a.name.trim();
      if (!trimmed) return s;
      const id = a.id ?? newSavedPortfolioId();
      const entry: SavedPortfolio = {
        id,
        name: trimmed,
        useSamePortfolio: s.useSamePortfolio,
        assets: { accumulation: copy(s.assets.accumulation), retirement: copy(s.assets.retirement) },
      };
      const nextIds = s.compareIds.includes(id)
        ? s.compareIds
        : s.compareIds.length < MAX_COMPARE_ITEMS
          ? [...s.compareIds, id]
          : [...s.compareIds.slice(0, MAX_COMPARE_ITEMS - 1), id];
      return { ...s, savedPortfolios: [...s.savedPortfolios, entry], compareIds: nextIds };
    }
    case 'deleteSavedPortfolio':
      return {
        ...s,
        savedPortfolios: s.savedPortfolios.filter((p) => p.id !== a.id),
        compareIds: s.compareIds.filter((id) => id !== a.id),
      };
    case 'loadSavedPortfolio': {
      const found = s.savedPortfolios.find((p) => p.id === a.id);
      if (!found) return s;
      return {
        ...s,
        useSamePortfolio: found.useSamePortfolio,
        selectedProfile: { accumulation: 'UserDefined', retirement: 'UserDefined' },
        assets: { accumulation: copy(found.assets.accumulation), retirement: copy(found.assets.retirement) },
      };
    }
    case 'applyPresetBoth': {
      const acc = getProfileData(a.profile);
      if (!acc.length) return s;
      const retKey = a.retirementProfile ?? a.profile;
      const same = retKey === a.profile;
      const ret = same ? copy(acc) : getProfileData(retKey);
      return {
        ...s,
        useSamePortfolio: same,
        selectedProfile: { accumulation: a.profile, retirement: retKey },
        assets: { accumulation: acc, retirement: ret.length ? ret : copy(acc) },
      };
    }
    case 'toggleCompare': {
      const exists = s.compareIds.includes(a.id);
      if (exists) {
        return { ...s, compareIds: s.compareIds.filter((id) => id !== a.id) };
      }
      if (s.compareIds.length >= MAX_COMPARE_ITEMS) return s;
      return { ...s, compareIds: [...s.compareIds, a.id] };
    }
    case 'applyWizard':
      return applyWizardAnswers(s, a.answers);
    case 'resetAll':
      return { ...initialState(), lang: s.lang, theme: s.theme };
  }
}

export function useAppState() {
  const [state, dispatch] = useReducer(reducer, undefined, load);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* storage unavailable (private mode): state simply isn't persisted */
    }
  }, [state]);
  return [state, dispatch] as const;
}

export const totalAllocation = (assets: Asset[]) => assets.reduce((s, a) => s + a.allocation, 0);
export const isAllocationValid = (assets: Asset[]) => Math.abs(totalAllocation(assets) - 100) <= 0.01;
