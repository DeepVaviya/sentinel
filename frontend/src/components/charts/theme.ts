import type { EChartsCoreOption } from 'echarts/core';
import { formatTime } from '@/utils/format';

export const chartColors = {
  accent: '#56E6C2',
  accent2: '#779EFF',
  warning: '#FFBC57',
  critical: '#FF6565',
  violet: '#B39DFF',
  muted: '#94A3B8',
  grid: 'rgba(36,50,68,0.55)',
  axis: '#64748B',
};

/** Class colors for model predictions: healthy, database, worker, cache. */
export const classColors = [
  chartColors.accent,
  chartColors.accent2,
  chartColors.critical,
  chartColors.warning,
];

const tooltip = {
  trigger: 'axis',
  backgroundColor: '#162231',
  borderColor: '#31435A',
  borderWidth: 1,
  padding: [8, 10],
  textStyle: { color: '#F1F5F9', fontSize: 12, fontFamily: 'Geist Variable, Inter, sans-serif' },
  axisPointer: { type: 'line', lineStyle: { color: '#31435A' } },
  extraCssText: 'border-radius:10px;box-shadow:0 12px 32px -12px rgba(0,0,0,.7);',
};

export interface SeriesSpec {
  name: string;
  color: string;
  data: Array<[number, number]>;
  area?: boolean;
  dashed?: boolean;
}

export function timeSeriesOption({
  series,
  unit,
  yMax,
  threshold,
  compact,
}: {
  series: SeriesSpec[];
  unit: string;
  yMax?: number;
  threshold?: { value: number; label: string };
  compact?: boolean;
}): EChartsCoreOption {
  return {
    grid: {
      left: compact ? 4 : 8,
      right: 12,
      top: compact ? 8 : 18,
      bottom: compact ? 4 : 8,
      containLabel: true,
    },
    tooltip: {
      ...tooltip,
      valueFormatter: (v: number) => (v == null ? '—' : `${Math.round(v * 10) / 10} ${unit}`),
    },
    legend:
      series.length > 1 && !compact
        ? {
            top: 0,
            right: 0,
            icon: 'roundRect',
            itemWidth: 10,
            itemHeight: 3,
            textStyle: { color: chartColors.muted, fontSize: 11 },
          }
        : undefined,
    xAxis: {
      type: 'time',
      axisLine: { lineStyle: { color: chartColors.grid } },
      axisTick: { show: false },
      splitLine: { show: false },
      axisLabel: {
        color: chartColors.axis,
        fontSize: 10.5,
        hideOverlap: true,
        formatter: (v: number) => formatTime(v).slice(0, 5),
      },
      show: !compact,
    },
    yAxis: {
      type: 'value',
      max: yMax,
      min: 0,
      splitNumber: 4,
      axisLabel: { color: chartColors.axis, fontSize: 10.5 },
      splitLine: { lineStyle: { color: chartColors.grid, type: [3, 4] } },
      show: !compact,
    },
    series: series.map((s, i) => ({
      name: s.name,
      type: 'line',
      showSymbol: false,
      smooth: 0.25,
      sampling: 'lttb',
      data: s.data,
      lineStyle: { width: 1.8, color: s.color, type: s.dashed ? 'dashed' : 'solid' },
      itemStyle: { color: s.color },
      areaStyle: s.area
        ? {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: `${s.color}33` },
                { offset: 1, color: `${s.color}00` },
              ],
            },
          }
        : undefined,
      markLine:
        threshold && i === 0
          ? {
              silent: true,
              symbol: 'none',
              lineStyle: { color: chartColors.warning, type: [4, 4], width: 1, opacity: 0.6 },
              label: {
                color: chartColors.warning,
                fontSize: 10,
                formatter: threshold.label,
                position: 'insideEndTop',
              },
              data: [{ yAxis: threshold.value }],
            }
          : undefined,
    })),
  };
}

export function barOption({
  data,
  color,
  unit,
}: {
  data: Array<[number, number]>;
  color: string;
  unit: string;
}): EChartsCoreOption {
  return {
    grid: { left: 8, right: 12, top: 14, bottom: 8, containLabel: true },
    tooltip: {
      ...tooltip,
      axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(119,158,255,0.06)' } },
      valueFormatter: (v: number) => `${v} ${unit}`,
    },
    xAxis: {
      type: 'time',
      axisLine: { lineStyle: { color: chartColors.grid } },
      axisTick: { show: false },
      axisLabel: {
        color: chartColors.axis,
        fontSize: 10.5,
        hideOverlap: true,
        formatter: (v: number) => formatTime(v).slice(0, 5),
      },
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      splitNumber: 3,
      axisLabel: { color: chartColors.axis, fontSize: 10.5 },
      splitLine: { lineStyle: { color: chartColors.grid, type: [3, 4] } },
    },
    series: [
      {
        type: 'bar',
        data,
        barMaxWidth: 18,
        itemStyle: { color, borderRadius: [4, 4, 0, 0] },
        name: 'Incidents',
      },
    ],
  };
}

export function probabilityOption(
  samples: Array<{ t: number; p: number[] }>,
  labels: readonly string[],
): EChartsCoreOption {
  return {
    grid: { left: 8, right: 12, top: 26, bottom: 8, containLabel: true },
    tooltip: { ...tooltip, valueFormatter: (v: number) => `${Math.round(v * 100)}%` },
    legend: {
      top: 0,
      left: 0,
      icon: 'roundRect',
      itemWidth: 10,
      itemHeight: 3,
      textStyle: { color: chartColors.muted, fontSize: 11 },
    },
    xAxis: {
      type: 'time',
      axisLine: { lineStyle: { color: chartColors.grid } },
      axisTick: { show: false },
      axisLabel: {
        color: chartColors.axis,
        fontSize: 10.5,
        hideOverlap: true,
        formatter: (v: number) => formatTime(v).slice(0, 5),
      },
    },
    yAxis: {
      type: 'value',
      min: 0,
      max: 1,
      splitNumber: 2,
      axisLabel: { color: chartColors.axis, fontSize: 10.5, formatter: (v: number) => `${v * 100}%` },
      splitLine: { lineStyle: { color: chartColors.grid, type: [3, 4] } },
    },
    series: labels.map((name, k) => ({
      name,
      type: 'line',
      stack: 'p',
      showSymbol: false,
      smooth: 0.2,
      lineStyle: { width: 0 },
      areaStyle: { color: classColors[k], opacity: 0.55 },
      itemStyle: { color: classColors[k] },
      data: samples.map((s) => [s.t, s.p[k] ?? 0]),
    })),
  };
}
