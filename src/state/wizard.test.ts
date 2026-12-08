import { describe, expect, it } from 'vitest';
import { getProfileData } from '../config';
import { initialState, isAllocationValid, reducer } from './store';
import { WIZARD_RISK_PROFILES, answersFromState, applyWizardAnswers, retirementProfileFor, validateAnswers, type WizardAnswers } from './wizard';

const base: WizardAnswers = {
  currentAge: 35,
  retirementAge: 67,
  planUntilAge: 95,
  initialAmount: 20000,
  monthlyContribution: 400,
  monthlyWithdrawal: 1500,
  country: 'it',
  filingStatus: 'single',
  childrenCount: 0,
  marginalTaxRate: 33,
  itPensionFund: true,
  itPayoutMode: 'defined',
  dePayoutMode: 'plan',
  risk: 'Moderate',
  derisk: true,
};

describe('guided mode', () => {
  it('maps the answers onto the simulation parameters', () => {
    const s = applyWizardAnswers(initialState(), base);
    expect(s.params).toMatchObject({
      currentAge: 35,
      yearsToRetirement: 32,
      yearsRetired: 28,
      initialAmount: 20000,
      annualContribution: 4800,
      withdrawal: 18000,
      useRealWithdrawal: true,
      taxCountry: 'it',
      accumulationMarginalTaxRate: 33,
    });
  });

  it('loads a more conservative retirement portfolio when reducing risk', () => {
    const s = applyWizardAnswers(initialState(), base);
    expect(s.useSamePortfolio).toBe(false);
    expect(s.selectedProfile).toEqual({ accumulation: 'Moderate', retirement: 'Conservative' });
    expect(s.assets.accumulation).toEqual(getProfileData('Moderate'));
    expect(s.assets.retirement).toEqual(getProfileData('Conservative'));
    expect(isAllocationValid(s.assets.retirement)).toBe(true);
  });

  it('keeps one portfolio when the user does not reduce risk', () => {
    const s = applyWizardAnswers(initialState(), { ...base, risk: 'Aggressive', derisk: false });
    expect(s.useSamePortfolio).toBe(true);
    expect(s.assets.retirement).toEqual(s.assets.accumulation);
    expect(s.assets.retirement).not.toBe(s.assets.accumulation);
    expect(retirementProfileFor('Protective', true)).toBe('Protective');
  });

  it('sets only the personal fields that the chosen country uses', () => {
    const start = initialState();
    const de = applyWizardAnswers(start, { ...base, country: 'de', filingStatus: 'couple', childrenCount: 2, marginalTaxRate: 38 });
    expect(de.params).toMatchObject({ filingStatus: 'couple', childrenCount: 2, accumulationMarginalTaxRate: 38 });
    expect(applyWizardAnswers(start, { ...base, country: 'de', dePayoutMode: 'annuity' }).params.dePayoutMode).toBe('annuity');
    expect(applyWizardAnswers(start, { ...base, country: 'it', dePayoutMode: 'annuity' }).params.dePayoutMode).toBe('plan');
    expect(applyWizardAnswers(start, { ...base, country: 'it', itPayoutMode: 'fractional' }).params.itPensionPayoutMode).toBe('fractional');
    const nl = applyWizardAnswers(start, { ...base, country: 'nl', filingStatus: 'couple', childrenCount: 3, marginalTaxRate: 50 });
    expect(nl.params.filingStatus).toBe('couple');
    expect(nl.params.childrenCount).toBe(start.params.childrenCount);
    expect(nl.params.accumulationMarginalTaxRate).toBe(start.params.accumulationMarginalTaxRate);
  });

  it('round-trips the current state into the questionnaire', () => {
    const s = applyWizardAnswers(initialState(), base);
    expect(answersFromState(s)).toEqual(base);
  });

  it('rejects inconsistent ages', () => {
    expect(validateAnswers(base)).toBeNull();
    expect(validateAnswers({ ...base, currentAge: 10 })).toBe('wizard_err_age');
    expect(validateAnswers({ ...base, retirementAge: 30 })).toBe('wizard_err_retirement');
    expect(validateAnswers({ ...base, planUntilAge: 67 })).toBe('wizard_err_horizon');
    expect(validateAnswers({ ...base, retirementAge: 35, planUntilAge: 90 })).toBeNull();
  });

  it('turns the Italian pension fund off and on again without clobbering German AVD manual setting', () => {
    const init = initialState();
    const off = applyWizardAnswers(init, { ...base, itPensionFund: false });
    expect(off.params).toMatchObject({ contributionSplitMode: 'manual', itManualPensionContribution: 0 });
    expect(off.params.manualAvdContribution).toBe(init.params.manualAvdContribution);
    expect(answersFromState(off).itPensionFund).toBe(false);
    const on = applyWizardAnswers(off, base);
    expect(on.params.contributionSplitMode).toBe('auto');
    expect(answersFromState(on).itPensionFund).toBe(true);
  });

  it('applies the answers through the reducer action', () => {
    const start = initialState();
    expect(reducer(start, { type: 'applyWizard', answers: base })).toEqual(applyWizardAnswers(start, base));
  });

  it('offers all 10 predefined allocations including AllBonds and AllStocks with valid derisking and round-trip', () => {
    expect(WIZARD_RISK_PROFILES).toHaveLength(10);
    expect(WIZARD_RISK_PROFILES).toContain('AllBonds');
    expect(WIZARD_RISK_PROFILES).toContain('AllStocks');
    expect(WIZARD_RISK_PROFILES).toContain('Diversified');
    expect(WIZARD_RISK_PROFILES).toContain('StrategicAccumulation');
    expect(WIZARD_RISK_PROFILES).toContain('StrategicDecumulation');

    const stocksOnly = getProfileData('AllStocks');
    expect(stocksOnly.find((a) => a.name === 'Stocks')?.allocation).toBe(100);
    expect(isAllocationValid(stocksOnly)).toBe(true);

    const bondsOnly = getProfileData('AllBonds');
    expect(bondsOnly.find((a) => a.name === 'Bond')?.allocation).toBe(100);
    expect(isAllocationValid(bondsOnly)).toBe(true);

    expect(retirementProfileFor('AllStocks', true)).toBe('Aggressive');
    expect(retirementProfileFor('AllBonds', true)).toBe('AllBonds');
    expect(retirementProfileFor('StrategicAccumulation', true)).toBe('StrategicDecumulation');

    const applied = applyWizardAnswers(initialState(), { ...base, risk: 'AllStocks', derisk: false });
    expect(answersFromState(applied).risk).toBe('AllStocks');
    expect(applied.assets.accumulation.find((a) => a.name === 'Stocks')?.allocation).toBe(100);
  });
});
