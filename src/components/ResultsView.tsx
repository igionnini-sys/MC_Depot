/** Simulation results (port of results_display.py). */
import { useMemo, useState, type ReactNode } from 'react';
import type { SustainableState } from '../state/useSustainable';
import type { ScenarioKey } from '../config';
import {
  cagr, conditionalVaR, percentile, percentileStats, probabilityBelow, totalDepositedReal, valueAtRisk, type PercentileStats,
} from '../engine/stats';
import type { SimulationParams, SimulationResults } from '../engine/types';
import { useI18n } from '../i18n';
import { abgeltungsteuerCombinedRate, sparerPauschbetragForYear } from '../tax/de';
import { italianManualPensionContribution, italianPensionAccessAge, italianPensionPayoutTaxRate } from '../tax/it';
import { box3ParamsForYear } from '../tax/nl';
import { ComparisonCharts, CorrelationCharts, DistributionCharts, LossProbabilityChart, PhaseComparisonChart, TrajectoryFanChart, VarDistributionChart } from './ResultsCharts';
import { Alert, Card, Collapsible, DataTable, Segmented, Stat, StatGrid, Tabs, type Tone } from './ui';

export interface ResultsBundle {
  results: SimulationResults;
  params: SimulationParams;
  totalDeposited: number;
  totalDepositedReal?: number;
  correlationScenario?: ScenarioKey | null;
  inputSignature?: string;
}

export function successTone(rate: number): Tone {
  if (rate >= 85) return 'success';
  if (rate >= 65) return 'warning';
  return 'danger';
}

export interface PhaseRisk { key: 'acc_nominal' | 'acc_real' | 'final'; var5: number; cvar5: number; median: number }

export function ResultsView({ bundle, sustainable, onUseWithdrawal }: {
  bundle: ResultsBundle;
  sustainable?: SustainableState;
  onUseWithdrawal?: (annual: number) => void;
}) {
  const { results: r, params: p } = bundle;
  const { t } = useI18n();

  const derived = useMemo(() => {
    const inflation = p.inflation / 100;
    const factor = (1 + inflation) ** (p.yearsToRetirement + p.yearsRetired);
    const finalReal = r.final.map((v) => v / factor);
    let successes = 0;
    const shortfalls: number[] = [];
    for (let i = 0; i < r.success.length; i++) {
      successes += r.success[i];
      const sf = r.shortfallYears[i] ?? 0;
      if (sf > 0) shortfalls.push(sf);
    }
    const stats = {
      accumulation: percentileStats(r.accumulation),
      accumulationNominal: percentileStats(r.accumulationNominal),
      final: percentileStats(r.final),
      finalReal: percentileStats(finalReal),
    };
    const phases: PhaseRisk[] = [
      { key: 'acc_nominal', var5: valueAtRisk(r.accumulationNominal), cvar5: conditionalVaR(r.accumulationNominal), median: stats.accumulationNominal.median },
      { key: 'acc_real', var5: valueAtRisk(r.accumulation), cvar5: conditionalVaR(r.accumulation), median: stats.accumulation.median },
      { key: 'final', var5: valueAtRisk(r.final), cvar5: conditionalVaR(r.final), median: stats.final.median },
    ];
    return {
      finalReal,
      successRate: (successes / r.final.length) * 100,
      failedCount: shortfalls.length,
      // Medians, not means: a few extreme scenarios would otherwise distort these figures.
      medianShortfallWhenFailed: shortfalls.length > 0 ? percentile(shortfalls, 50) : 0,
      stats,
      medianNetWithdrawal: percentile(r.realWithdrawal, 50),
      phases,
    };
  }, [r, p]);

  const { stats, successRate, failedCount, medianShortfallWhenFailed } = derived;
  const [trajMode, setTrajMode] = useState<'real' | 'nominal'>(p.useRealWithdrawal ? 'real' : 'nominal');

  return (
    <div className="stack results">
      <h2 className="section-title">{t('simulation_results')}</h2>
      <KeyMetrics
        bundle={bundle}
        successRate={successRate}
        failedCount={failedCount}
        medianShortfallWhenFailed={medianShortfallWhenFailed}
        medianAcc={stats.accumulationNominal.median}
        medianAccReal={stats.accumulation.median}
        medianFinal={stats.final.median}
        medianFinalReal={stats.finalReal.median}
      />
      {sustainable && sustainable.kind !== 'idle' && p.yearsRetired > 0 && (
        <SustainableWithdrawalCard params={p} state={sustainable} onUse={onUseWithdrawal} />
      )}
      {r.trajectory.p50.length > 1 && (
        <Card
          title={t('trajectory_title')}
          actions={(
            <Segmented<'real' | 'nominal'>
              ariaLabel={t('trajectory_mode')}
              value={trajMode}
              onChange={setTrajMode}
              options={[
                { value: 'real', label: t('real') },
                { value: 'nominal', label: t('nominal') },
              ]}
            />
          )}
        >
          <p className="muted small">{trajMode === 'real' ? t('trajectory_subtitle_real') : t('trajectory_subtitle_nominal')}</p>
          <TrajectoryFanChart results={r} params={p} mode={trajMode} />
        </Card>
      )}
      <WithdrawalAnalysis params={p} medianNet={derived.medianNetWithdrawal} failedCount={failedCount} medianShortfallWhenFailed={medianShortfallWhenFailed} />
      <TaxAnalysis bundle={bundle} />
      <DetailedStatistics bundle={bundle} stats={stats} successRate={successRate} />

      <Card title={t('distribution_charts_title')}>
        <Tabs
          tabs={[
            { id: 'dist', label: t('distributions_tab'), content: () => <DistributionCharts results={r} finalReal={derived.finalReal} /> },
            { id: 'corr', label: t('correlations_tab'), content: () => <CorrelationCharts results={r} /> },
            { id: 'cmp', label: t('comparison_tab'), content: () => <ComparisonCharts results={r} finalReal={derived.finalReal} /> },
          ]}
        />
      </Card>

      <RiskAnalysis bundle={bundle} phases={derived.phases} />
    </div>
  );
}

function KeyMetrics({
  bundle,
  successRate,
  failedCount,
  medianShortfallWhenFailed,
  medianAcc,
  medianAccReal,
  medianFinal,
  medianFinalReal,
}: {
  bundle: ResultsBundle;
  successRate: number;
  failedCount: number;
  medianShortfallWhenFailed: number;
  medianAcc: number;
  medianAccReal: number;
  medianFinal: number;
  medianFinalReal: number;
}) {
  const { t, eur, num } = useI18n();
  const p = bundle.params;
  const i = p.inflation / 100;
  const tone = successTone(successRate);
  return (
    <Card>
      <StatGrid>
        <Stat label={t('total_deposited')} value={eur(bundle.totalDeposited)} />
        <Stat label={t('median_accumulation')} value={eur(medianAcc)} sub={t('real_value_sub', eur(medianAccReal))} />
        <Stat label={t('median_final')} value={eur(medianFinal)} sub={t('real_value_sub', eur(medianFinalReal))} />
        <Stat
          label={t('success_rate')}
          value={`${num(successRate, 1)}%`}
          sub={failedCount > 0 ? t('shortfall_sub', num(medianShortfallWhenFailed, 0)) : t('no_shortfall_sub')}
          tone={tone}
        />
      </StatGrid>
      <SuccessMessage rate={successRate} />
      {p.useRealWithdrawal ? (
        <>
          <Alert tone="info" title={`${t('real_withdrawal_amount_result')}: ${eur(p.withdrawal)}`}>{t('todays_purchasing_power')}</Alert>
          <StatGrid>
            <Stat label={t('first_withdrawal')} help={t('first_withdrawal_help')} value={eur(p.withdrawal * (1 + i) ** p.yearsToRetirement)} />
            <Stat label={t('final_withdrawal')} help={t('final_withdrawal_help')} value={eur(p.withdrawal * (1 + i) ** (p.yearsToRetirement + Math.max(0, p.yearsRetired - 1)))} />
          </StatGrid>
        </>
      ) : (
        <Alert tone="warning" title={`${t('nominal_withdrawal_label')}: ${eur(p.withdrawal)}`}>{t('nominal_withdrawal_note')}</Alert>
      )}
    </Card>
  );
}

/** Monthly amount rounded down to 10 EUR, so the shown figure never exceeds what was found sustainable. */
const sustainableMonthly = (annual: number) => Math.floor(annual / 12 / 10) * 10;

function SustainableWithdrawalCard({ params: p, state, onUse }: {
  params: SimulationParams;
  state: SustainableState;
  onUse?: (annual: number) => void;
}) {
  const { t, eur, num } = useI18n();
  const endAge = (p.currentAge ?? 30) + p.yearsToRetirement + p.yearsRetired;
  const basis = t(p.useRealWithdrawal ? 'sustainable_basis_real' : 'sustainable_basis_nominal');
  const tax = t((p.taxCountry ?? 'simplified') === 'simplified' ? 'sustainable_tax_gross' : 'sustainable_tax_net');
  const target = p.withdrawal / 12;

  let body: ReactNode;
  if (state.kind === 'running') {
    body = (
      <div className="run-box">
        <div className="progress" role="progressbar" aria-label={t('sustainable_computing')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(state.progress * 100)}>
          <span style={{ width: `${state.progress * 100}%` }} />
        </div>
        <span className="muted small">{t('sustainable_computing')}</span>
      </div>
    );
  } else if (state.kind === 'error') {
    body = <Alert tone="danger">{t('simulation_error', state.message)}</Alert>;
  } else if (state.kind === 'done') {
    const { values, scenarios } = state.result;
    const reached = values.find((v) => target <= sustainableMonthly(v.annual) + 0.5);
    body = (
      <>
        <StatGrid>
          {values.map((v) => {
            const monthly = sustainableMonthly(v.annual);
            return (
              <Stat
                key={v.percentile}
                label={t('sustainable_percentile', v.percentile)}
                help={t('sustainable_percentile_help', 100 - v.percentile, v.percentile)}
                value={t('per_month_value', eur(monthly))}
                tone={v.percentile <= 5 ? 'success' : v.percentile <= 10 ? 'info' : 'warning'}
                sub={(
                  <>
                    {t('sustainable_sub', 100 - v.percentile)}
                    {onUse && monthly > 0 && (
                      <button type="button" className="link-btn" onClick={() => onUse(monthly * 12)}>
                        {t('sustainable_use')}
                      </button>
                    )}
                  </>
                )}
              />
            );
          })}
        </StatGrid>
        <Alert tone={reached ? (reached.percentile <= 10 ? 'success' : 'warning') : 'danger'}>
          {reached
            ? t('sustainable_target_ok', eur(target), 100 - reached.percentile)
            : t('sustainable_target_over', eur(target))}
        </Alert>
        <p className="muted small">{t('sustainable_note', num(scenarios, 0))}</p>
      </>
    );
  }

  return (
    <Card title={t('sustainable_title')}>
      <p className="muted small">{t('sustainable_intro', basis, tax, endAge)}</p>
      {body}
    </Card>
  );
}

function WithdrawalAnalysis({ params: p, medianNet, failedCount, medianShortfallWhenFailed }: { params: SimulationParams; medianNet: number; failedCount: number; medianShortfallWhenFailed: number }) {
  const { t, eur, num } = useI18n();
  const i = p.inflation / 100;
  const lastY = Math.trunc(p.yearsRetired) - 1;
  const years = lastY >= 0
    ? Array.from(new Set([0, 5, 10, 15, 20, 25, lastY])).filter((y) => y <= lastY).sort((a, b) => a - b)
    : [];
  const sfTone: Tone = failedCount === 0 ? 'success' : medianShortfallWhenFailed <= 3 ? 'warning' : 'danger';
  return (
    <Card title={t('withdrawal_analysis')}>
      <StatGrid>
        <Stat label={t('avg_effective_withdrawal')} help={t('avg_effective_withdrawal_help')} value={eur(medianNet)} />
        {p.useRealWithdrawal && (
          <Stat
            label={t('withdrawal_effectiveness')}
            help={t('withdrawal_effectiveness_help')}
            value={`${num(p.withdrawal > 0 ? (medianNet / p.withdrawal) * 100 : 0, 1)}%`}
          />
        )}
        {p.yearsRetired > 0 && (
          <Stat
            label={t('avg_shortfall_years')}
            help={t('avg_shortfall_years_help')}
            value={failedCount > 0 ? t('years_unit', num(medianShortfallWhenFailed, 0)) : '0'}
            tone={sfTone}
          />
        )}
      </StatGrid>
      {p.useRealWithdrawal ? (
        years.length > 0 && (
          <>
            <h3>{t('withdrawal_progression')}</h3>
            <DataTable
              columns={[t('retirement_year'), t('nominal_withdrawal_col'), t('purchasing_power_col')]}
              numeric={[true, true, true]}
              rows={years.map((y) => [y + 1, eur(p.withdrawal * (1 + i) ** (p.yearsToRetirement + y)), eur(p.withdrawal)])}
            />
          </>
        )
      ) : (
        <Alert tone="info">{t('nominal_withdrawal_info', eur(p.withdrawal), num(p.inflation, 1))}</Alert>
      )}
    </Card>
  );
}

function TaxAnalysis({ bundle }: { bundle: ResultsBundle }) {
  const { t, eur, num } = useI18n();
  const p = bundle.params;
  const rate = p.capitalGainsTaxRate;
  const ta = bundle.results.taxAnalysis;
  const isDe = p.taxCountry === 'de';
  const isIt = p.taxCountry === 'it';
  const isNl = p.taxCountry === 'nl';
  const deAbgRate = abgeltungsteuerCombinedRate(p.kirchensteuer ?? 'none') * 100;
  const dePauschbetrag = sparerPauschbetragForYear(p.filingStatus ?? 'single', 1);
  const itHasMembership = (p.itPriorPensionYears ?? 0) > 0 ||
    (p.annualContribution > 0 && (p.contributionSplitMode !== 'manual' || italianManualPensionContribution(p) > 0));
  const itPayoutMode = p.itPensionPayoutMode ?? 'defined';
  const itRetAge = (p.currentAge ?? 30) + Math.trunc(p.yearsToRetirement);
  const itGapYears = Math.max(0, italianPensionAccessAge(p) - itRetAge);
  const itYearsAtPayoutStart = (p.itPriorPensionYears ?? 0) + (itHasMembership ? Math.trunc(p.yearsToRetirement) + itGapYears : 0);
  const itPensionRate = italianPensionPayoutTaxRate(itYearsAtPayoutStart, itPayoutMode) * 100;
  const nlYp = box3ParamsForYear(p.startYear ?? 2027);
  const nlAllowance = (p.filingStatus ?? 'single') === 'couple' ? nlYp.allowanceCouple : nlYp.allowanceSingle;

  return (
    <Card title={isDe ? t('tax_analysis_de') : isIt ? t('tax_analysis_it') : isNl ? t('tax_analysis_nl') : t('tax_analysis')}>
      {(isDe || isIt || isNl) && (
        <Alert tone="warning" title={t('tax_unverified_warning_title')}>
          {isDe ? t('tax_unverified_warning_de') : isIt ? t('tax_unverified_warning_it') : t('tax_unverified_warning_nl')}
        </Alert>
      )}
      <StatGrid>
        <Stat
          label={isDe ? t('de_abg_rate') : isIt ? t('it_standard_rate') : isNl ? t('nl_box3_rate') : t('cg_tax_rate')}
          value={`${num(isDe ? deAbgRate : isIt ? 26 : isNl ? nlYp.taxRate * 100 : rate, 2)}%`}
        />
        {isIt && <Stat label={t('it_pension_payout_rate')} value={`${num(itPensionRate, 2)}%`} />}
        {isNl && <Stat label={t('nl_box3_allowance')} value={eur(nlAllowance)} />}
        <Stat
          label={t('avg_effective_tax_rate')}
          help={t('avg_effective_tax_rate_help')}
          value={`${num(ta.effectiveTaxRate.median, 2)}%`}
        />
        <Stat
          label={t('avg_total_taxes')}
          value={eur(ta.totalTaxes.median)}
        />
        {isDe && ta.containers && (
          <Stat
            label={t('avg_state_subsidies')}
            help={t('avg_state_subsidies_help')}
            value={eur(ta.containers.stateSubsidiesMedian)}
            tone="success"
          />
        )}
        {(isDe || isIt) && ta.containers && (
          <Stat
            label={t('avg_extra_tax_refunds')}
            help={t('avg_extra_tax_refunds_help')}
            value={eur(ta.containers.extraTaxRefundsMedian)}
            tone="info"
          />
        )}
      </StatGrid>
      {(isDe || isIt) && ta.containers && (
        <>
          <h3>{t('container_comparison_title')}</h3>
          <DataTable
            columns={[
              t('container_col'),
              t('container_avg_taxes'),
              t('container_median_final'),
            ]}
            numeric={[false, true, true]}
            rows={[
              [
                isIt ? t('container_pension_it') : t('container_avd'),
                eur(ta.containers.pensionTaxesMedian),
                eur(ta.containers.pensionFinalMedian),
              ],
              [
                t('container_brokerage'),
                eur(ta.containers.brokerageTaxesMedian),
                eur(ta.containers.brokerageFinalMedian),
              ],
            ]}
          />
        </>
      )}
      <Collapsible title={t('how_taxation_works')}>
        {isDe ? (
          <>
            <ol className="plain-list">
              <li>{t('de_tax_mech_1', num(deAbgRate, 2), eur(dePauschbetrag))}</li>
              <li>{t('de_tax_mech_2')}</li>
              <li>{t('de_tax_mech_3')}</li>
              <li>{t('de_tax_mech_4')}</li>
            </ol>
            <p className="muted small">{t('de_tax_exclusions')}</p>
          </>
        ) : isIt ? (
          <>
            <ol className="plain-list">
              <li>{t('it_tax_mech_1')}</li>
              <li>{t('it_tax_mech_2')}</li>
              <li>{t('it_tax_mech_3', num(itPensionRate, 2))}</li>
              <li>{t('it_tax_mech_4')}</li>
            </ol>
            <p className="muted small">{t('it_tax_exclusions')}</p>
          </>
        ) : isNl ? (
          <ol className="plain-list">
            <li>{t('nl_tax_mech_1', eur(nlAllowance), num(nlYp.taxRate * 100, 1))}</li>
            <li>{t('nl_tax_mech_2', num(nlYp.deemedReturnSavings * 100, 2), num(nlYp.deemedReturnInvestments * 100, 2))}</li>
            <li>{t('nl_tax_mech_3')}</li>
          </ol>
        ) : (
          <>
            <ol className="plain-list">
              <li>{t('tax_mech_1', num(rate, 1))}</li>
              <li>{t('tax_mech_2')}</li>
              <li>{t('tax_mech_3')}</li>
              <li>{t('tax_mech_4')}</li>
            </ol>
            <p>{t('tax_example', num(rate, 1), eur(10000 * (1 - (rate / 100) * 0.5)))}</p>
          </>
        )}
      </Collapsible>
    </Card>
  );
}

/** Percentile table; the CAGR column only makes sense before withdrawals start, so it is optional. */
function PhaseTable({ s, cagrBase }: { s: PercentileStats; cagrBase?: { years: number; deposited: number } }) {
  const { t, eur, num } = useI18n();
  const rows: [string, number][] = [
    ['10%', s.p10], ['25%', s.p25], [`50% · ${t('median')}`, s.median], ['75%', s.p75], ['90%', s.p90],
  ];
  if (!cagrBase) {
    return <DataTable columns={[t('percentile'), t('value_euro')]} numeric={[false, true]} rows={rows.map(([label, v]) => [label, eur(v)])} />;
  }
  const { years, deposited } = cagrBase;
  return (
    <DataTable
      columns={[t('percentile'), t('value_euro'), t('cagr_percent')]}
      numeric={[false, true, true]}
      rows={rows.map(([label, v]) => [label, eur(v), `${num(years > 0 ? cagr(v, deposited, years) : 0, 2)}%`])}
    />
  );
}

function DetailedStatistics({ bundle, stats, successRate }: {
  bundle: ResultsBundle;
  stats: { accumulation: PercentileStats; accumulationNominal: PercentileStats; final: PercentileStats; finalReal: PercentileStats };
  successRate: number;
}) {
  const { t, num } = useI18n();
  const p = bundle.params;
  const dep = bundle.totalDeposited;
  const depReal = bundle.totalDepositedReal ?? totalDepositedReal(p.initialAmount, p.annualContribution, p.yearsToRetirement, p.adjustContributionInflation, p.inflation);
  const inflImpact = stats.accumulationNominal.median > 0 ? (stats.accumulation.median / stats.accumulationNominal.median) * 100 : 0;
  const accCagr = cagr(stats.accumulation.median, depReal, p.yearsToRetirement);
  const accBase = { years: p.yearsToRetirement, deposited: dep };
  const accRealBase = { years: p.yearsToRetirement, deposited: depReal };
  const s = num(successRate, 1);

  return (
    <Card title={t('detailed_statistics')}>
      <Tabs
        tabs={[
          {
            id: 'acc', label: t('accumulation_phase_real'), content: () => (
              <>
                <h3>{t('acc_nominal_title')}</h3>
                <p className="muted small">{t('acc_nominal_note')}</p>
                <PhaseTable s={stats.accumulationNominal} cagrBase={accBase} />
                <h3>{t('acc_real_title')}</h3>
                <p className="muted small">{t('acc_real_note')}</p>
                <PhaseTable s={stats.accumulation} cagrBase={accRealBase} />
                <Alert tone="info">{t('nominal_vs_real_explained')}</Alert>
                <StatGrid>
                  <Stat label={t('inflation_impact_accumulation')} help={t('inflation_impact_accumulation_help')} value={`${num(100 - inflImpact, 1)}%`} />
                </StatGrid>
              </>
            ),
          },
          {
            id: 'final', label: t('final_values'), content: () => (
              <>
                <p className="muted small">{t('final_values_note')}</p>
                <PhaseTable s={stats.final} />
                {(() => {
                  const tone = successTone(successRate);
                  const key = tone === 'danger' ? 'low_success' : tone === 'warning' ? 'moderate_success' : 'good_success';
                  return <Alert tone={tone}>{t(key, s)}</Alert>;
                })()}
                <h3>{t('final_real_title')}</h3>
                <PhaseTable s={stats.finalReal} />
              </>
            ),
          },
          {
            id: 'perf', label: t('cagr_performance'), content: () => (
              <>
                <StatGrid>
                  <Stat label={t('acc_cagr')} help={t('acc_cagr_help')} value={`${num(accCagr, 2)}%`} />
                  <Stat label={t('multiplier')} help={t('multiplier_help')} value={`${num(dep > 0 ? stats.accumulationNominal.median / dep : 0, 1)}x`} />
                </StatGrid>
                {accCagr > 7 ? <Alert tone="success">{t('growth_excellent')}</Alert>
                  : accCagr > 5 ? <Alert tone="info">{t('growth_good')}</Alert>
                    : accCagr > 3 ? <Alert tone="warning">{t('growth_moderate')}</Alert>
                      : <Alert tone="danger">{t('growth_low')}</Alert>}
              </>
            ),
          },
        ]}
      />
    </Card>
  );
}

function RiskAnalysis({ bundle, phases }: { bundle: ResultsBundle; phases: PhaseRisk[] }) {
  const { t, eur, num } = useI18n();
  const acc = phases[0];
  const dep = bundle.totalDeposited;
  const values = bundle.results.accumulationNominal;

  const level =
    acc.var5 <= 0 ? { tone: 'danger' as Tone, title: t('high_risk'), msg: t('significant_probability_lose_all') }
      : acc.var5 < acc.median * 0.3 ? { tone: 'warning' as Tone, title: t('moderate_high_risk'), msg: t('worst_scenarios_very_negative') }
        : acc.var5 < acc.median * 0.7 ? { tone: 'info' as Tone, title: t('moderate_risk'), msg: t('manageable_risk_monitor') }
          : { tone: 'success' as Tone, title: t('low_risk'), msg: t('worst_scenarios_contained') };

  const lossRows = useMemo(
    () => [0.1, 0.2, 0.3, 0.5].map((th) => ({ th, value: dep * (1 - th), prob: probabilityBelow(values, dep * (1 - th)) })),
    [values, dep],
  );
  const lossMedian = useMemo(() => {
    const lossValues = Array.from(values).filter((v) => v < dep);
    return lossValues.length ? percentile(lossValues, 50) : dep;
  }, [values, dep]);
  const phaseName = (k: PhaseRisk['key']) => t(k === 'acc_nominal' ? 'phase_acc_nominal' : k === 'acc_real' ? 'phase_acc_real' : 'phase_final');

  return (
    <Card title={t('risk_analysis_title')}>
      <Collapsible title={t('var_explanation_title')}>
        <ul className="plain-list">
          <li>{t('var_expl_1')}</li>
          <li>{t('var_expl_2')}</li>
          <li>{t('var_expl_3')}</li>
        </ul>
      </Collapsible>

      <h3>{t('key_risk_metrics_title')}</h3>
      <StatGrid>
        <Stat label="VaR 5%" help={t('var_help')} value={eur(acc.var5)} />
        <Stat label="CVaR 5%" help={t('cvar_help')} value={eur(acc.cvar5)} />
        <Stat label={t('median')} help={t('median_help')} value={eur(acc.median)} />
        <Stat label={t('risk_gap')} help={t('risk_gap_help')} value={eur(acc.cvar5 < acc.median ? acc.median - acc.cvar5 : 0)} />
      </StatGrid>
      <Alert tone={level.tone} title={`${level.title}:`}>{level.msg}</Alert>

      <h3>{t('var_cvar_table_by_phase')}</h3>
      <DataTable
        columns={[t('phase'), t('median'), 'VaR 5%', 'CVaR 5%', t('risk_percent')]}
        numeric={[false, true, true, true, true]}
        rows={phases.map((ph) => [
          phaseName(ph.key), eur(ph.median), eur(ph.var5), eur(ph.cvar5),
          ph.median > 0 ? `${num((1 - ph.var5 / ph.median) * 100, 1)}%` : 'N/A',
        ])}
      />

      <h3>{t('risk_visualizations_title')}</h3>
      <Tabs
        tabs={[
          { id: 'dist', label: t('distribution_with_var_cvar'), content: () => <><VarDistributionChart values={values} risk={acc} /><p className="muted small">{t('how_to_read')}</p></> },
          { id: 'cmp', label: t('phase_comparison'), content: () => <PhaseComparisonChart phases={phases.map((ph) => ({ ...ph, name: phaseName(ph.key) }))} /> },
        ]}
      />

      <h3>{t('loss_probability_analysis')}</h3>
      <StatGrid>
        <Stat label={t('total_loss_probability')} help={t('prob_less_deposited')} value={`${num(probabilityBelow(values, dep), 1)}%`} />
        <Stat label={t('average_value_when_loss')} help={t('average_value_when_loss_help')} value={eur(lossMedian)} />
      </StatGrid>
      <DataTable
        columns={[t('loss_threshold'), t('threshold_value'), t('probability')]}
        numeric={[false, true, true]}
        rows={lossRows.map((x) => [`${x.th * 100}%`, eur(x.value), `${num(x.prob, 1)}%`])}
      />
      <LossProbabilityChart rows={lossRows.map((x) => ({ label: `${x.th * 100}%`, prob: x.prob }))} />
    </Card>
  );
}

function SuccessMessage({ rate }: { rate: number }) {
  const { t, num } = useI18n();
  const s = num(rate, 1);
  const tone = successTone(rate);
  if (tone === 'success') return <Alert tone="success">{t('excellent_success', s)}</Alert>;
  if (tone === 'warning') return <Alert tone="warning">{t('fair_success', s)}</Alert>;
  return <Alert tone="danger">{t('warning_success', s)}</Alert>;
}
