/** Guided mode: answers to the step-by-step questionnaire and how they map onto the app state. */
import { DERISK_PROFILE, getProfileData, PREDEFINED_PROFILES, type PredefinedProfile } from '../config';
import type { CountryCode, DePayoutMode, FilingStatus, ItPayoutMode } from '../tax/types';
import type { AppState } from './store';

/** All predefined asset allocations offered by the guided mode. */
export const WIZARD_RISK_PROFILES = PREDEFINED_PROFILES;
export type WizardRiskProfile = PredefinedProfile;

export interface WizardAnswers {
  currentAge: number;
  retirementAge: number;
  planUntilAge: number;
  initialAmount: number;
  monthlyContribution: number;
  /** Monthly amount wanted in retirement, in today's purchasing power. */
  monthlyWithdrawal: number;
  country: CountryCode;
  filingStatus: FilingStatus;
  childrenCount: number;
  marginalTaxRate: number;
  /** Italy: pay into a supplementary pension fund up to the deductible limit. */
  itPensionFund: boolean;
  /** Italy: pension fund payout as ISTAT fixed-duration annuity (15%→9%) or free fractional payout (20%→15%). */
  itPayoutMode: ItPayoutMode;
  /** Germany: AVD payout as an invested plan or a lifelong annuity. */
  dePayoutMode: DePayoutMode;
  risk: WizardRiskProfile;
  /** Switch to the next more conservative profile in retirement. */
  derisk: boolean;
}

export const WIZARD_LIMITS = {
  minAge: 18,
  maxAge: 90,
  maxRetirementAge: 90,
  maxPlanAge: 110,
};

/** Profile used in retirement when the user asks to reduce risk. */
export function retirementProfileFor(risk: WizardRiskProfile, derisk: boolean): WizardRiskProfile {
  return derisk ? DERISK_PROFILE[risk] : risk;
}

const round = (v: number) => Math.round(v);

/** Pre-fills the questionnaire from the current state, so reopening it shows the current plan. */
export function answersFromState(s: AppState): WizardAnswers {
  const p = s.params;
  const currentAge = p.currentAge ?? 30;
  const accProfile = s.selectedProfile.accumulation;
  const risk = (WIZARD_RISK_PROFILES as readonly string[]).includes(accProfile) ? (accProfile as WizardRiskProfile) : 'Moderate';
  const retProfile = s.useSamePortfolio ? risk : s.selectedProfile.retirement;
  return {
    currentAge,
    retirementAge: currentAge + p.yearsToRetirement,
    planUntilAge: currentAge + p.yearsToRetirement + p.yearsRetired,
    initialAmount: p.initialAmount,
    monthlyContribution: round(p.annualContribution / 12),
    monthlyWithdrawal: round(p.withdrawal / 12),
    country: p.taxCountry ?? 'simplified',
    filingStatus: p.filingStatus ?? 'single',
    childrenCount: p.childrenCount ?? 0,
    marginalTaxRate: p.accumulationMarginalTaxRate ?? 35,
    itPensionFund: !(p.contributionSplitMode === 'manual' && (p.itManualPensionContribution ?? p.manualAvdContribution ?? 0) === 0),
    itPayoutMode: p.itPensionPayoutMode ?? 'defined',
    dePayoutMode: p.dePayoutMode ?? 'plan',
    risk,
    derisk: DERISK_PROFILE[risk] === risk ? true : retProfile !== risk,
  };
}

/** Error key for the first inconsistent answer, or null when the answers can be applied. */
export function validateAnswers(a: WizardAnswers): 'wizard_err_age' | 'wizard_err_retirement' | 'wizard_err_horizon' | null {
  const L = WIZARD_LIMITS;
  if (!(a.currentAge >= L.minAge && a.currentAge <= L.maxAge)) return 'wizard_err_age';
  if (!(a.retirementAge >= a.currentAge && a.retirementAge <= L.maxRetirementAge)) return 'wizard_err_retirement';
  if (!(a.planUntilAge > a.retirementAge && a.planUntilAge <= L.maxPlanAge)) return 'wizard_err_horizon';
  return null;
}

/** Returns the parameters and portfolio described by the answers; settings not asked keep their current value. */
export function applyWizardAnswers(s: AppState, a: WizardAnswers): AppState {
  const country = a.country;
  const params = {
    ...s.params,
    currentAge: round(a.currentAge),
    yearsToRetirement: round(a.retirementAge - a.currentAge),
    yearsRetired: round(a.planUntilAge - a.retirementAge),
    initialAmount: Math.max(0, a.initialAmount),
    annualContribution: Math.max(0, a.monthlyContribution) * 12,
    useRealWithdrawal: true,
    withdrawal: Math.max(0, a.monthlyWithdrawal) * 12,
    taxCountry: country,
  };
  if (country === 'de' || country === 'nl') params.filingStatus = a.filingStatus;
  if (country === 'de') {
    params.childrenCount = round(a.childrenCount);
    params.dePayoutMode = a.dePayoutMode;
  }
  if (country === 'de' || country === 'it') params.accumulationMarginalTaxRate = a.marginalTaxRate;
  if (country === 'it') {
    params.itPensionPayoutMode = a.itPayoutMode;
    if (!a.itPensionFund) {
      params.contributionSplitMode = 'manual';
      params.manualAvdContribution = 0;
      params.itManualPensionContribution = 0;
    } else if (params.contributionSplitMode === 'manual' && (params.itManualPensionContribution ?? params.manualAvdContribution ?? 0) === 0) {
      params.contributionSplitMode = 'auto';
      params.itManualPensionContribution = undefined;
    }
  }

  const retProfile = retirementProfileFor(a.risk, a.derisk);
  const same = retProfile === a.risk;
  const acc = getProfileData(a.risk);
  return {
    ...s,
    params,
    useSamePortfolio: same,
    selectedProfile: { accumulation: a.risk, retirement: retProfile },
    assets: { accumulation: acc, retirement: same ? acc.map((x) => ({ ...x })) : getProfileData(retProfile) },
  };
}
