/** App state (replaces st.session_state + PortfolioManager), persisted in localStorage. */
import { useEffect, useReducer } from 'react';
import { DEFAULT_ACCUMULATION_PROFILE, DEFAULT_RETIREMENT_PROFILE, getProfileData, migrateAssetDefaults, type ScenarioKey } from '../config';
import type { Asset, SimulationParams } from '../engine/types';
import type { Lang } from '../i18n';
import { applyWizardAnswers, type WizardAnswers } from './wizard';

export type Phase = 'accumulation' | 'retirement';
export type Theme = 'system' | 'light' | 'dark';

export interface AppState {
  lang: Lang;
  theme: Theme;
  params: SimulationParams;
  useSamePortfolio: boolean;
  selectedProfile: Record<Phase, string>;
  assets: Record<Phase, Asset[]>;
  correlation: { enabled: boolean; scenario: ScenarioKey };
  /** False until the user has picked guided or advanced mode on first launch. */
  onboarded: boolean;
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
  itPensionEligibleAtRetirement: false,
  itPensionPayoutYears: 20,
  deSubsidyEligible: true,
  deChildEligibilityYears: [],
  dePayoutStartAge: 65,
  dePayoutEndAge: 85,
  deLumpSumPercent: 0,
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
  | { type: 'applyWizard'; answers: WizardAnswers }
  | { type: 'onboarded' }
  | { type: 'resetAll' };

export const STORAGE_KEY = 'finret.state.v2';
export const LEGACY_STORAGE_KEY_V1 = 'finret.state.v1';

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
    onboarded: false,
  };
}

/** Merges saved v1 or v2 state with defaults so missing fields are populated cleanly. */
export function migrateState(saved: Partial<AppState> | null | undefined, base: AppState = initialState()): AppState {
  if (!saved || typeof saved !== 'object') return base;
  const mergedParams: SimulationParams = { ...base.params, ...saved.params };
  if (saved.params?.taxLimitsInflationRate === undefined && typeof saved.params?.inflation === 'number') {
    mergedParams.taxLimitsInflationRate = saved.params.inflation;
  }
  return {
    ...base,
    ...saved,
    params: mergedParams,
    selectedProfile: { ...base.selectedProfile, ...saved.selectedProfile },
    assets: saved.assets?.accumulation?.length ? {
      accumulation: migrateAssetDefaults(saved.assets.accumulation),
      retirement: saved.assets.retirement?.length ? migrateAssetDefaults(saved.assets.retirement) : base.assets.retirement,
    } : base.assets,
    correlation: { ...base.correlation, ...saved.correlation },
    // States saved before the guided mode existed belong to users who already know the app.
    onboarded: saved.onboarded ?? true,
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
    case 'param':
      return { ...s, params: { ...s.params, [a.key]: a.value } };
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
      const active = s.assets[a.phase].filter((x) => x.allocation > 0).length;
      if (!active) return s;
      const eq = 100 / active;
      return withAssets(s, a.phase, s.assets[a.phase].map((x) => ({ ...x, allocation: x.allocation > 0 ? eq : 0 })));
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
    case 'applyWizard':
      return applyWizardAnswers(s, a.answers);
    case 'onboarded':
      return { ...s, onboarded: true };
    case 'resetAll':
      return { ...initialState(), lang: s.lang, theme: s.theme, onboarded: s.onboarded };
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
