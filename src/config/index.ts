/** Port of config_manager.py / enhanced_config_manager.py: profiles, asset characteristics, correlation scenarios. */
import raw from './enhanced_config.json';
import legacy from './legacy_asset_characteristics.json';
import legacy2024 from './legacy_asset_characteristics_2005_2024.json';
import type { Asset } from '../engine/types';

interface Characteristics { return: number; volatility: number; min_return: number; max_return: number }
interface ProfileEntry { name: string; allocation: number; ter: number }

const characteristics = raw.asset_characteristics as Record<string, Characteristics>;
const profiles = raw.asset_profiles as Record<string, ProfileEntry[]>;
const previousDefaults: Record<string, Characteristics>[] = [
  legacy,
  legacy2024,
  { REIT: { return: 6, volatility: 23, min_return: -55, max_return: 55 } },
  {
    Stocks: { return: 7, volatility: 16, min_return: -45, max_return: 50 },
    Bond: { return: 3.2, volatility: 6.3, min_return: -20, max_return: 20 },
    REIT: { return: 4.5, volatility: 23, min_return: -55, max_return: 55 },
    Commodities: { return: 2.5, volatility: 24, min_return: -50, max_return: 60 },
  },
];

export const PROFILE_KEYS = Object.keys(profiles);
export const PREDEFINED_PROFILES = [
  'AllBonds',
  'Protective',
  'Conservative',
  'Moderate',
  'Dynamic',
  'Aggressive',
  'AllStocks',
  'Diversified',
  'StrategicAccumulation',
  'StrategicDecumulation',
] as const;
export type PredefinedProfile = (typeof PREDEFINED_PROFILES)[number];

export const DERISK_PROFILE: Record<PredefinedProfile, PredefinedProfile> = {
  AllBonds: 'AllBonds',
  Protective: 'Protective',
  Conservative: 'Protective',
  Moderate: 'Conservative',
  Dynamic: 'Moderate',
  Aggressive: 'Moderate',
  AllStocks: 'Aggressive',
  Diversified: 'Conservative',
  StrategicAccumulation: 'StrategicDecumulation',
  StrategicDecumulation: 'Conservative',
};

/** Next more conservative profile used when de-risking in retirement. */
export function deriskProfileFor(profile: string): string {
  return (DERISK_PROFILE as Record<string, string>)[profile] ?? profile;
}

export const DEFAULT_ACCUMULATION_PROFILE = 'Moderate';
export const DEFAULT_RETIREMENT_PROFILE = 'Conservative';

/** Asset order of the correlation matrices in the config. */
export const CORRELATION_ASSETS: string[] = raw.correlation_matrix.assets;
export const DEFAULT_CORRELATION_MATRIX: number[][] = raw.correlation_matrix.matrix;

/** Upgrade untouched legacy market assumptions while preserving allocation, TER and custom inputs. */
export function migrateAssetDefaults(assets: Asset[]): Asset[] {
  return assets.map((a) => {
    const matchesOldDefaults = previousDefaults.some((version) => {
      const old = version[a.name];
      return old && (Object.keys(old) as (keyof Characteristics)[]).every((key) => a[key] === old[key]);
    });
    return matchesOldDefaults
      ? { ...a, ...characteristics[a.name] }
      : a;
  });
}

export const SCENARIO_KEYS = ['normal_times', 'crisis_times', 'independent', 'defensive', 'high_inflation'] as const;
export type ScenarioKey = (typeof SCENARIO_KEYS)[number];

export function scenarioMatrix(key: ScenarioKey): number[][] {
  return (raw.correlation_scenarios as Record<string, { matrix: number[][] }>)[key].matrix;
}

/** Asset list of a profile, combining allocation/TER with the asset characteristics. */
export function getProfileData(profile: string): Asset[] {
  return (profiles[profile] ?? [])
    .filter((p) => p.name in characteristics)
    .map((p) => ({ name: p.name, allocation: p.allocation, ter: p.ter, ...characteristics[p.name] }));
}
