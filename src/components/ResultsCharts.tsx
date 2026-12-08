/** Result charts (port of the Plotly charts in results_display.py). */
import { useMemo } from 'react';
import { boxStats, corrcoef, histogram, histogram2d, max, min, type HistogramBin } from '../engine/stats';
import type { SimulationParams, SimulationResults } from '../engine/types';
import { useI18n, type Lang } from '../i18n';
import { baseOption, Chart, compactEur, escapeHtml, useChartTheme, type ChartTheme, type EChartsOption } from './Chart';
import type { PhaseRisk } from './ResultsView';
import { Stat, StatGrid } from './ui';

type Num = ArrayLike<number>;

/** Histogram as an outlined step area, so overlaid distributions stay readable. */
function histogramLine(bins: HistogramBin[]): [number, number][] {
  const pts: [number, number][] = [[bins[0].x0, 0]];
  for (const b of bins) pts.push([b.x0, b.count], [b.x1, b.count]);
  pts.push([bins[bins.length - 1].x1, 0]);
  return pts;
}

function histSeries(th: ChartTheme, name: string, color: string, bins: HistogramBin[]) {
  return {
    type: 'line', name, data: histogramLine(bins), showSymbol: false, smooth: false,
    lineStyle: { width: 2, color }, itemStyle: { color }, areaStyle: { color, opacity: th.dark ? 0.22 : 0.18 },
  };
}

function eurAxis(th: ChartTheme, lang: Lang, name?: string) {
  const b = baseOption(th).xAxis as object;
  return { ...b, type: 'value', name, nameLocation: 'middle', nameGap: 28, scale: true, axisLabel: { color: th.muted, fontSize: 11, formatter: (v: number) => compactEur(v, lang) } };
}

function countAxis(th: ChartTheme, name: string) {
  const b = baseOption(th).yAxis as object;
  return { ...b, type: 'value', name, nameTextStyle: { color: th.muted, fontSize: 11, align: 'left' } };
}

function OverlayHistogram({ title, a, b, labels }: { title: string; a: Num; b: Num; labels: [string, string] }) {
  const { t, eur, lang } = useI18n();
  const th = useChartTheme();
  const option = useMemo<EChartsOption>(() => {
    const lo = Math.min(min(a), min(b)), hi = Math.max(max(a), max(b));
    const base = baseOption(th);
    return {
      ...base,
      grid: { left: 8, right: 16, top: 40, bottom: 32, containLabel: true },
      tooltip: { ...(base.tooltip as object), trigger: 'axis', axisPointer: { type: 'line' },
        formatter: (ps: { seriesName: string; value: [number, number]; color: string }[]) =>
          `${eur(ps[0]?.value[0] ?? 0)}<br/>` + ps.map((p) => `<span style="color:${p.color}">●</span> ${escapeHtml(p.seriesName)}: <b>${p.value[1]}</b>`).join('<br/>') },
      xAxis: eurAxis(th, lang, t('value_euro')),
      yAxis: countAxis(th, t('frequency')),
      series: [
        histSeries(th, labels[0], th.series[0], histogram(a, 30, lo, hi)),
        histSeries(th, labels[1], th.series[1], histogram(b, 30, lo, hi)),
      ],
    };
  }, [a, b, th, labels, t, eur, lang]);
  return (
    <figure className="figure">
      <figcaption>{title}</figcaption>
      <Chart option={option} ariaLabel={title} />
    </figure>
  );
}

export function TrajectoryFanChart({ results, params, mode }: { results: SimulationResults; params: SimulationParams; mode: 'nominal' | 'real' }) {
  const { t, eur, lang } = useI18n();
  const th = useChartTheme();
  const tr = results.trajectory;
  const yearsAcc = Math.max(0, Math.trunc(params.yearsToRetirement));
  const yearsRet = Math.max(0, Math.trunc(params.yearsRetired));
  const currentAge = params.currentAge ?? 30;
  const startYear = params.startYear ?? 2027;
  const infl = params.inflation / 100;

  const option = useMemo<EChartsOption>(() => {
    const len = tr.p50.length;
    const scale = (arr: Float64Array) => Array.from(arr, (v, i) => (mode === 'real' ? v / (1 + infl) ** i : v));
    const s10 = scale(tr.p10);
    const s25 = scale(tr.p25);
    const s50 = scale(tr.p50);
    const s75 = scale(tr.p75);
    const s90 = scale(tr.p90);

    // Cumulative deposits in matching basis (nominal or today's purchasing power).
    const deposited = new Array<number>(len);
    let dep = params.initialAmount;
    let contrib = params.annualContribution;
    deposited[0] = dep;
    for (let i = 1; i < len; i++) {
      if (i <= yearsAcc) {
        dep += mode === 'real' ? contrib / (1 + infl) ** i : contrib;
        if (params.adjustContributionInflation) contrib *= 1 + infl;
      }
      deposited[i] = dep;
    }
    const showDeposited = deposited[len - 1] > 0;

    const ages = Array.from({ length: len }, (_, i) => String(currentAge + i));
    const base = baseOption(th);
    const bandOuterName = t('trajectory_band_10_90');
    const bandInnerName = t('trajectory_band_25_75');
    const medianName = t('trajectory_median');
    const depName = t('total_deposited');

    const legendItems = [
      { name: medianName, icon: 'roundRect', itemStyle: { color: th.series[0] } },
      { name: bandInnerName, icon: 'roundRect', itemStyle: { color: th.series[0], opacity: th.dark ? 0.55 : 0.45 } },
      { name: bandOuterName, icon: 'roundRect', itemStyle: { color: th.series[0], opacity: th.dark ? 0.28 : 0.2 } },
      ...(showDeposited ? [{ name: depName, icon: 'path://M0,4h7v2h-7zM10,4h7v2h-7zM20,4h4v2h-4z', itemStyle: { color: th.muted } }] : []),
    ];

    const series: object[] = [
      {
        type: 'line', name: '_p10_base', stack: 'outer', data: s10, showSymbol: false, silent: true,
        lineStyle: { opacity: 0 }, areaStyle: { opacity: 0 }, tooltip: { show: false },
      },
      {
        type: 'line', name: bandOuterName, stack: 'outer', data: s90.map((v, i) => Math.max(0, v - s10[i])),
        showSymbol: false, silent: true, lineStyle: { opacity: 0 }, itemStyle: { color: th.series[0] },
        areaStyle: { color: th.series[0], opacity: th.dark ? 0.16 : 0.12 }, tooltip: { show: false },
      },
      {
        type: 'line', name: '_p25_base', stack: 'inner', data: s25, showSymbol: false, silent: true,
        lineStyle: { opacity: 0 }, areaStyle: { opacity: 0 }, tooltip: { show: false },
      },
      {
        type: 'line', name: bandInnerName, stack: 'inner', data: s75.map((v, i) => Math.max(0, v - s25[i])),
        showSymbol: false, silent: true, lineStyle: { opacity: 0 }, itemStyle: { color: th.series[0] },
        areaStyle: { color: th.series[0], opacity: th.dark ? 0.3 : 0.24 }, tooltip: { show: false },
      },
      {
        type: 'line', name: '_p10_edge', data: s10, showSymbol: false, silent: true,
        lineStyle: { width: 1, color: th.series[0], opacity: 0.35 }, tooltip: { show: false },
      },
      {
        type: 'line', name: '_p90_edge', data: s90, showSymbol: false, silent: true,
        lineStyle: { width: 1, color: th.series[0], opacity: 0.35 }, tooltip: { show: false },
      },
      {
        type: 'line', name: medianName, data: s50, showSymbol: false,
        lineStyle: { width: 2.5, color: th.series[0] }, itemStyle: { color: th.series[0] },
        ...(yearsAcc > 0 && yearsRet > 0 ? {
          markLine: {
            symbol: 'none',
            silent: true,
            lineStyle: { color: th.warn, width: 1.5, type: 'dashed' },
            label: { show: true, position: 'insideEndTop', color: th.warn, fontSize: 11, fontWeight: 600, formatter: t('trajectory_retirement_marker') },
            data: [{ xAxis: yearsAcc }],
          },
        } : {}),
      },
    ];

    if (showDeposited) {
      series.push({
        type: 'line', name: depName, data: deposited, showSymbol: false,
        lineStyle: { width: 1.5, type: 'dashed', color: th.muted }, itemStyle: { color: th.muted },
      });
    }

    return {
      ...base,
      grid: { left: 8, right: 20, top: 44, bottom: 32, containLabel: true },
      legend: { ...(base.legend as object), selectedMode: false, data: legendItems },
      tooltip: {
        ...(base.tooltip as object),
        trigger: 'axis',
        axisPointer: { type: 'line' },
        formatter: (ps: { dataIndex: number }[]) => {
          const idx = ps[0]?.dataIndex ?? 0;
          const phase = idx <= yearsAcc ? t('accumulation_short') : t('retirement_short');
          const rows = [
            `<b>${t('trajectory_age_label', currentAge + idx, startYear + idx)}</b> · ${phase}`,
            `90%: ${eur(s90[idx])}`,
            `75%: ${eur(s75[idx])}`,
            `<span style="color:${th.series[0]}">●</span> ${medianName}: <b>${eur(s50[idx])}</b>`,
            `25%: ${eur(s25[idx])}`,
            `10%: ${eur(s10[idx])}`,
          ];
          if (showDeposited) {
            rows.push(`<span style="color:${th.muted}">---</span> ${depName}: ${eur(deposited[idx])}`);
          }
          return rows.join('<br/>');
        },
      },
      xAxis: {
        ...(base.xAxis as object),
        type: 'category',
        boundaryGap: false,
        name: t('trajectory_age_axis'),
        nameLocation: 'middle',
        nameGap: 26,
        data: ages,
        splitLine: { show: false },
      },
      yAxis: {
        ...(base.yAxis as object),
        type: 'value',
        axisLabel: { color: th.muted, fontSize: 11, formatter: (v: number) => compactEur(v, lang) },
      },
      series,
    };
  }, [tr, mode, infl, params.initialAmount, params.annualContribution, params.adjustContributionInflation, yearsAcc, yearsRet, currentAge, startYear, th, t, eur, lang]);

  return <Chart option={option} height={360} ariaLabel={t('trajectory_title')} />;
}

export function DistributionCharts({ results, finalReal }: { results: SimulationResults; finalReal: Num }) {
  const { t } = useI18n();
  const labels = useMemo<[string, string]>(() => [t('nominal'), t('real')], [t]);
  return (
    <div className="chart-grid">
      <OverlayHistogram title={t('distribution_accumulation')} a={results.accumulationNominal} b={results.accumulation} labels={labels} />
      <OverlayHistogram title={t('distribution_final')} a={results.final} b={finalReal} labels={labels} />
    </div>
  );
}

function scatterOption(th: ChartTheme, lang: Lang, x: Num, y: Num, xName: string, yName: string, eur: (v: number) => string, extra: object[] = []): EChartsOption {
  const data: [number, number][] = new Array(x.length);
  for (let i = 0; i < x.length; i++) data[i] = [x[i], y[i]];
  const base = baseOption(th);
  return {
    ...base,
    grid: { left: 8, right: 16, top: 24, bottom: 32, containLabel: true },
    tooltip: { ...(base.tooltip as object), trigger: 'item', formatter: (p: { value: [number, number] }) => `${xName}: <b>${eur(p.value[0])}</b><br/>${yName}: <b>${eur(p.value[1])}</b>` },
    xAxis: eurAxis(th, lang, xName),
    yAxis: { ...eurAxis(th, lang), name: yName, nameLocation: 'end', nameGap: 12, nameTextStyle: { color: th.muted, fontSize: 11, align: 'left' } },
    series: [
      { type: 'scatter', data, symbolSize: 4, large: true, largeThreshold: 2000, itemStyle: { color: th.series[0], opacity: 0.45 } },
      ...extra,
    ],
  };
}

export function CorrelationCharts({ results }: { results: SimulationResults }) {
  const { t, eur, num, lang } = useI18n();
  const th = useChartTheme();
  const x = results.accumulationNominal, y = results.final;
  const r = useMemo(() => corrcoef(x, y), [x, y]);
  const scatter = useMemo(() => scatterOption(th, lang, x, y, t('accumulation_axis'), t('final_axis'), eur), [th, lang, x, y, t, eur]);

  const heat = useMemo<EChartsOption>(() => {
    const bins = 30;
    const h = histogram2d(x, y, bins);
    const xs = Array.from({ length: bins }, (_, i) => h.x0 + (i + 0.5) * h.wx);
    const ys = Array.from({ length: bins }, (_, i) => h.y0 + (i + 0.5) * h.wy);
    const base = baseOption(th);
    const maxCount = Math.max(1, ...h.cells.map((c) => c[2]));
    return {
      ...base,
      grid: { left: 8, right: 16, top: 28, bottom: 72, containLabel: true },
      tooltip: { ...(base.tooltip as object), formatter: (p: { value: [number, number, number] }) => `${t('accumulation_axis')}: ${eur(xs[p.value[0]])}<br/>${t('final_axis')}: ${eur(ys[p.value[1]])}<br/>${t('scenarios_count')}: <b>${p.value[2]}</b>` },
      xAxis: { ...(base.xAxis as object), type: 'category', name: t('accumulation_axis'), nameLocation: 'middle', nameGap: 26, data: xs.map((v) => compactEur(v, lang)), splitLine: { show: false } },
      yAxis: { ...(base.yAxis as object), type: 'category', name: t('final_axis'), nameTextStyle: { color: th.muted, fontSize: 11, align: 'left' }, data: ys.map((v) => compactEur(v, lang)), splitLine: { show: false } },
      visualMap: { min: 1, max: maxCount, orient: 'horizontal', left: 'center', bottom: 0, itemHeight: 160, itemWidth: 10, inRange: { color: th.sequential }, textStyle: { color: th.muted } },
      series: [{ type: 'heatmap', data: h.cells, itemStyle: { borderColor: th.surface, borderWidth: 1 } }],
    };
  }, [th, lang, x, y, t, eur]);

  return (
    <div className="chart-grid">
      <figure className="figure">
        <figcaption>{t('accumulation_final_correlation')} <span className="badge">{t('correlation_label')}: {num(r, 3)}</span></figcaption>
        <Chart option={scatter} ariaLabel={t('accumulation_final_correlation')} />
      </figure>
      <figure className="figure">
        <figcaption>{t('accumulation_final_heatmap')}</figcaption>
        <Chart option={heat} ariaLabel={t('accumulation_final_heatmap')} />
      </figure>
    </div>
  );
}

export function ComparisonCharts({ results, finalReal }: { results: SimulationResults; finalReal: Num }) {
  const { t, eur, num, lang } = useI18n();
  const th = useChartTheme();
  const nominal = results.final;
  const r = useMemo(() => corrcoef(finalReal, nominal), [finalReal, nominal]);
  // Real = nominal deflated by the same factor in every scenario, so any non-zero pair gives the ratio
  // (a median would be 0 whenever most portfolios are depleted).
  const impact = useMemo(() => {
    for (let i = 0; i < nominal.length; i++) if (nominal[i] > 0) return (finalReal[i] / nominal[i]) * 100;
    return NaN;
  }, [nominal, finalReal]);

  const scatter = useMemo(() => {
    const lo = Math.min(min(finalReal), min(nominal)), hi = Math.max(max(finalReal), max(nominal));
    return scatterOption(th, lang, finalReal, nominal, t('real'), t('nominal'), eur, [{
      type: 'line', name: t('one_to_one_line'), data: [[lo, lo], [hi, hi]], showSymbol: false, silent: true,
      lineStyle: { color: th.muted, width: 2, type: 'dashed' },
    }]);
  }, [th, lang, finalReal, nominal, t, eur]);

  const box = useMemo<EChartsOption>(() => {
    const a = boxStats(nominal), b = boxStats(finalReal);
    const base = baseOption(th);
    const cap = (o: number[]) => o.slice(0, 1500);
    return {
      ...base,
      grid: { left: 8, right: 16, top: 24, bottom: 8, containLabel: true },
      tooltip: { ...(base.tooltip as object), trigger: 'item', formatter: (p: { seriesType: string; value: number[]; name: string }) =>
        p.seriesType === 'boxplot'
          ? `${p.name}<br/>${t('maximum')}: ${eur(p.value[5])}<br/>Q3: ${eur(p.value[4])}<br/>${t('median')}: <b>${eur(p.value[3])}</b><br/>Q1: ${eur(p.value[2])}<br/>${t('minimum')}: ${eur(p.value[1])}`
          : eur(p.value[1]) },
      xAxis: { ...(base.xAxis as object), type: 'category', data: [t('nominal'), t('real')], splitLine: { show: false } },
      yAxis: { ...(base.yAxis as object), type: 'value', axisLabel: { color: th.muted, fontSize: 11, formatter: (v: number) => compactEur(v, lang) } },
      series: [
        { type: 'boxplot', data: [
          { value: a.box, itemStyle: { color: th.dark ? '#184f95' : '#cde2fb', borderColor: th.series[0], borderWidth: 2 } },
          { value: b.box, itemStyle: { color: th.dark ? '#7a3417' : '#fbd9c9', borderColor: th.series[1], borderWidth: 2 } },
        ] },
        { type: 'scatter', symbolSize: 4, large: true, data: [...cap(a.outliers).map((v) => [0, v]), ...cap(b.outliers).map((v) => [1, v])], itemStyle: { color: th.muted, opacity: 0.5 } },
      ],
    };
  }, [th, lang, nominal, finalReal, t, eur]);

  return (
    <div className="chart-grid">
      <figure className="figure">
        <figcaption>{t('final_values_comparison')} <span className="badge">{t('correlation_label')}: {num(r, 3)}</span></figcaption>
        <Chart option={scatter} ariaLabel={t('final_values_comparison')} />
      </figure>
      <div className="stack">
        <StatGrid>
          <Stat label={t('inflation_impact_label')} help={t('inflation_impact_text', num(impact, 1))} value={`${num(impact, 1)}%`} />
        </StatGrid>
        <figure className="figure">
          <figcaption>{t('final_values_box')}</figcaption>
          <Chart option={box} height={280} ariaLabel={t('final_values_box')} />
        </figure>
      </div>
    </div>
  );
}

export function VarDistributionChart({ values, risk }: { values: Num; risk: PhaseRisk }) {
  const { t, eur, lang } = useI18n();
  const th = useChartTheme();
  const option = useMemo<EChartsOption>(() => {
    const base = baseOption(th);
    // Each marker is its own (empty) series so the legend names it; VaR and CVaR are
    // usually too close for on-line labels.
    const iconByType: Record<string, string> = {
      dashed: 'path://M0,4h7v2h-7zM10,4h7v2h-7zM20,4h4v2h-4z',
      solid: 'path://M0,4h24v2h-24z',
      dotted: 'path://M0,4h3v2h-3zM6,4h3v2h-3zM12,4h3v2h-3zM18,4h3v2h-3z',
    };
    const marker = (name: string, x: number, color: string, type: 'dashed' | 'solid' | 'dotted') => ({
      type: 'line', name: `${name}: ${eur(x)}`, data: [], itemStyle: { color }, lineStyle: { color, type, width: 2 },
      markLine: { symbol: 'none', silent: true, label: { show: false }, lineStyle: { color, width: 2, type }, data: [{ xAxis: x }] },
      _lineType: type,
    });
    const hist = histSeries(th, t('frequency'), th.series[0], histogram(values, 50));
    const markers = [
      marker('VaR 5%', risk.var5, th.warn, 'dashed'),
      marker('CVaR 5%', risk.cvar5, th.critical, 'solid'),
      marker(t('median'), risk.median, th.good, 'dotted'),
    ];
    return {
      ...base,
      grid: { left: 8, right: 24, top: 48, bottom: 32, containLabel: true },
      legend: { ...(base.legend as object), data: markers.map((m) => ({ name: m.name, icon: iconByType[m._lineType] })), itemWidth: 24 },
      tooltip: { ...(base.tooltip as object), trigger: 'axis', formatter: (ps: { value: [number, number] }[]) => `${eur(ps[0]?.value[0] ?? 0)}<br/>${t('frequency')}: <b>${ps[0]?.value[1]}</b>` },
      xAxis: eurAxis(th, lang, t('portfolio_value')),
      yAxis: countAxis(th, t('frequency')),
      series: [hist, ...markers.map(({ _lineType: _, ...s }) => s)],
    };
  }, [values, risk, th, lang, t, eur]);
  return (
    <figure className="figure">
      <figcaption>{t('dist_var_title')}</figcaption>
      <Chart option={option} height={380} ariaLabel={t('dist_var_title')} />
    </figure>
  );
}

export function PhaseComparisonChart({ phases }: { phases: (PhaseRisk & { name: string })[] }) {
  const { t, eur, lang } = useI18n();
  const th = useChartTheme();
  const option = useMemo<EChartsOption>(() => {
    const base = baseOption(th);
    const bar = (name: string, color: string, data: number[]) => ({
      type: 'bar', name, data, barMaxWidth: 36, itemStyle: { color, borderRadius: [4, 4, 0, 0] },
    });
    return {
      ...base,
      grid: { left: 8, right: 16, top: 40, bottom: 8, containLabel: true },
      tooltip: { ...(base.tooltip as object), trigger: 'axis', valueFormatter: (v: number) => eur(v) },
      xAxis: { ...(base.xAxis as object), type: 'category', data: phases.map((p) => p.name), splitLine: { show: false } },
      yAxis: { ...(base.yAxis as object), type: 'value', axisLabel: { color: th.muted, fontSize: 11, formatter: (v: number) => compactEur(v, lang) } },
      series: [
        bar('VaR 5%', th.series[0], phases.map((p) => p.var5)),
        bar('CVaR 5%', th.series[1], phases.map((p) => p.cvar5)),
        bar(t('median'), th.series[2], phases.map((p) => p.median)),
      ],
    };
  }, [phases, th, lang, t, eur]);
  return (
    <figure className="figure">
      <figcaption>{t('var_cvar_comparison_phases')}</figcaption>
      <Chart option={option} height={360} ariaLabel={t('var_cvar_comparison_phases')} />
    </figure>
  );
}

export function LossProbabilityChart({ rows }: { rows: { label: string; prob: number }[] }) {
  const { t, num } = useI18n();
  const th = useChartTheme();
  const option = useMemo<EChartsOption>(() => {
    const base = baseOption(th);
    return {
      ...base,
      grid: { left: 8, right: 16, top: 28, bottom: 28, containLabel: true },
      legend: { show: false },
      tooltip: { ...(base.tooltip as object), trigger: 'axis', valueFormatter: (v: number) => `${num(v, 1)}%` },
      xAxis: { ...(base.xAxis as object), type: 'category', name: t('loss_threshold'), nameLocation: 'middle', nameGap: 24, data: rows.map((r) => r.label), splitLine: { show: false } },
      yAxis: { ...(base.yAxis as object), type: 'value', axisLabel: { color: th.muted, fontSize: 11, formatter: '{value}%' } },
      series: [{
        type: 'bar', name: t('probability'), data: rows.map((r) => r.prob), barMaxWidth: 48,
        itemStyle: { color: th.series[0], borderRadius: [4, 4, 0, 0] },
        label: { show: true, position: 'top', color: th.text, formatter: (p: { value: number }) => `${num(p.value, 1)}%` },
      }],
    };
  }, [rows, th, t, num]);
  return (
    <figure className="figure">
      <figcaption>{t('loss_probability_by_threshold')}</figcaption>
      <Chart option={option} height={300} ariaLabel={t('loss_probability_by_threshold')} />
    </figure>
  );
}
