<script setup lang="ts">
import { computed, useId } from 'vue';

const props = withDefaults(defineProps<{
  label: string;
  values: number[];
  display: string;
  color?: string;
  max?: number;
}>(), {
  color: '#5b8cff',
  max: undefined
});

const gradientId = `stats-chart-${useId()}`;
const width = 320;
const height = 88;
const pad = 8;

const maxValue = computed(() => {
  if (props.max && props.max > 0) return props.max;
  return Math.max(1, ...props.values) * 1.15;
});

const points = computed(() => {
  const values = props.values;
  if (!values.length) return [];
  const x = (index: number): number => values.length === 1 ? width / 2 : pad + ((width - pad * 2) * index) / (values.length - 1);
  const y = (value: number): number => height - pad - ((height - pad * 2) * Math.min(1, Math.max(0, value / maxValue.value)));
  return values.map((value, index) => ({ x: x(index), y: y(value) }));
});

const linePath = computed(() => points.value.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' '));
const areaPath = computed(() => {
  if (!points.value.length) return '';
  const first = points.value[0]!;
  const last = points.value[points.value.length - 1]!;
  return `${linePath.value} L${last.x.toFixed(1)},${height - pad} L${first.x.toFixed(1)},${height - pad} Z`;
});
const lastPoint = computed(() => points.value[points.value.length - 1] ?? null);
const gridLines = [0.25, 0.5, 0.75, 1];
</script>

<template>
  <div class="stats-chart">
    <div class="chart-head">
      <span>{{ label }}</span>
      <b>{{ display }}</b>
    </div>
    <div class="chart-canvas">
      <svg :viewBox="`0 0 ${width} ${height}`" preserveAspectRatio="none" role="img" :aria-label="label">
        <defs>
          <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" :stop-color="color" stop-opacity="0.28" />
            <stop offset="100%" :stop-color="color" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        <line
          v-for="grid in gridLines"
          :key="grid"
          class="grid-line"
          :x1="pad"
          :x2="width - pad"
          :y1="height - pad - (height - pad * 2) * grid"
          :y2="height - pad - (height - pad * 2) * grid"
        />
        <path v-if="areaPath" :d="areaPath" :fill="`url(#${gradientId})`" />
        <path v-if="linePath" :d="linePath" class="chart-line" :stroke="color" />
        <circle v-if="lastPoint" :cx="lastPoint.x" :cy="lastPoint.y" r="3" :fill="color" />
      </svg>
      <div v-if="!values.length" class="chart-empty">等待采样…</div>
    </div>
  </div>
</template>

<style scoped>
.stats-chart { border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); padding: 11px 12px 8px; min-width: 0; }
.chart-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
.chart-head span { color: var(--muted); font-size: 12px; font-weight: 700; }
.chart-head b { font-size: 13px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.chart-canvas { position: relative; height: 88px; }
.chart-canvas svg { width: 100%; height: 100%; display: block; overflow: visible; }
.grid-line { stroke: var(--line); stroke-width: 1; stroke-dasharray: 3 5; opacity: .7; }
.chart-line { fill: none; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; animation: chart-draw .55s var(--ease-out); }
.chart-empty { position: absolute; inset: 0; display: grid; place-items: center; color: var(--muted); font-size: 12px; }
@keyframes chart-draw { from { opacity: .25; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .chart-line { animation: none; } }
</style>
