<script setup lang="ts">
import { computed } from 'vue';

interface ChartSeries {
  name: string;
  color: string;
  points: number[];
}

const props = withDefaults(defineProps<{
  series: ChartSeries[];
  height?: number;
  max?: number;
  min?: number;
  unit?: string;
}>(), {
  height: 220,
  max: undefined,
  min: 0,
  unit: ''
});

const W = 760;
const H = 230;
const PAD = { left: 42, right: 16, top: 16, bottom: 28 };
const innerW = W - PAD.left - PAD.right;
const innerH = H - PAD.top - PAD.bottom;

const chartMax = computed(() => {
  if (props.max !== undefined) return props.max;
  const values = props.series.flatMap((s) => s.points).filter((n) => Number.isFinite(n));
  return Math.max(1, ...values) * 1.15;
});

function x(index: number, count: number): number {
  if (count <= 1) return PAD.left;
  return PAD.left + (index / (count - 1)) * innerW;
}

function y(value: number): number {
  const clamped = Math.max(props.min, Math.min(chartMax.value, value));
  return PAD.top + innerH - ((clamped - props.min) / Math.max(0.001, chartMax.value - props.min)) * innerH;
}

function linePath(points: number[]): string {
  if (!points.length) return '';
  return points.map((value, index) => `${index === 0 ? 'M' : 'L'} ${x(index, points.length).toFixed(1)} ${y(value).toFixed(1)}`).join(' ');
}

function areaPath(points: number[]): string {
  if (!points.length) return '';
  const line = linePath(points);
  const lastX = x(points.length - 1, points.length);
  const firstX = x(0, points.length);
  return `${line} L ${lastX.toFixed(1)} ${(PAD.top + innerH).toFixed(1)} L ${firstX.toFixed(1)} ${(PAD.top + innerH).toFixed(1)} Z`;
}

const gridLines = computed(() => [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
  y: PAD.top + innerH - ratio * innerH,
  label: (props.min + ratio * (chartMax.value - props.min)).toFixed(chartMax.value <= 10 ? 1 : 0)
})));
</script>

<template>
  <div class="line-chart">
    <svg class="chart-svg" :viewBox="`0 0 ${W} ${H}`" :style="{ height: `${height}px` }" role="img" aria-label="趋势曲线">
      <g>
        <line v-for="grid in gridLines" :key="grid.y" :x1="PAD.left" :x2="W - PAD.right" :y1="grid.y" :y2="grid.y" class="grid-line" />
        <text v-for="grid in gridLines" :key="`t-${grid.y}`" :x="PAD.left - 8" :y="grid.y + 4" class="grid-label" text-anchor="end">{{ grid.label }}</text>
      </g>
      <g v-for="series in series" :key="series.name">
        <path :d="areaPath(series.points)" :fill="series.color" class="chart-area" />
        <path :d="linePath(series.points)" :stroke="series.color" class="chart-line" vector-effect="non-scaling-stroke" />
      </g>
      <text :x="PAD.left" :y="H - 8" class="axis-label">旧 → 新</text>
    </svg>
    <div class="chart-legend">
      <span v-for="series in series" :key="series.name" class="legend-item">
        <i :style="{ background: series.color }"></i>{{ series.name }}
      </span>
      <span v-if="unit" class="legend-unit">单位：{{ unit }}</span>
    </div>
  </div>
</template>

<style scoped>
.line-chart { width: 100%; }
.chart-svg { width: 100%; display: block; overflow: visible; }
.grid-line { stroke: var(--line); stroke-width: 1; stroke-dasharray: 4 6; opacity: .72; }
.grid-label, .axis-label { fill: var(--muted); font-size: 11px; font-weight: 700; }
.chart-area { opacity: .12; animation: chart-fade .9s ease both; }
.chart-line { fill: none; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 1400; stroke-dashoffset: 1400; animation: chart-draw 1.15s cubic-bezier(.22,.8,.28,1) forwards; }
.chart-legend { display: flex; gap: 14px; flex-wrap: wrap; padding: 4px 4px 0; color: var(--muted); font-size: 12px; font-weight: 700; }
.legend-item { display: inline-flex; align-items: center; gap: 6px; }
.legend-item i { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }
.legend-unit { margin-left: auto; }
@keyframes chart-draw { to { stroke-dashoffset: 0; } }
@keyframes chart-fade { from { opacity: 0; } to { opacity: .12; } }
@media (prefers-reduced-motion: reduce) {
  .chart-line, .chart-area { animation: none; stroke-dashoffset: 0; }
}
</style>
