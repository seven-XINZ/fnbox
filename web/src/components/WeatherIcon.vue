<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{
  kind?: string;
  size?: number;
  animated?: boolean;
}>(), {
  kind: 'cloud',
  size: 88,
  animated: true
});

const normalizedKind = computed(() => {
  const value = String(props.kind ?? 'cloud').toLowerCase();
  return ['sun', 'moon', 'cloud', 'rain', 'snow', 'storm', 'fog'].includes(value) ? value : 'cloud';
});
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 120 120"
    class="weather-icon-svg"
    :class="[`kind-${normalizedKind}`, { 'motion-off': !animated }]"
    role="img"
    :aria-label="`天气图标：${normalizedKind}`"
  >
    <defs>
      <linearGradient id="wiSunGradient" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fde68a" />
        <stop offset="100%" stop-color="#f59e0b" />
      </linearGradient>
      <linearGradient id="wiMoonGradient" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#e0e7ff" />
        <stop offset="100%" stop-color="#818cf8" />
      </linearGradient>
      <linearGradient id="wiCloudGradient" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f0f9ff" />
        <stop offset="100%" stop-color="#7dd3fc" />
      </linearGradient>
      <path id="wiCloudShape" d="M38 78h45a17 17 0 0 0 3-33.7A24 24 0 0 0 40 40.5 19 19 0 0 0 38 78z" />
    </defs>

    <g v-if="normalizedKind === 'sun'" class="wi-sun">
      <g class="wi-rays">
        <line x1="60" y1="13" x2="60" y2="25" />
        <line x1="93" y1="27" x2="84.5" y2="35.5" />
        <line x1="107" y1="60" x2="95" y2="60" />
        <line x1="93" y1="93" x2="84.5" y2="84.5" />
        <line x1="60" y1="107" x2="60" y2="95" />
        <line x1="27" y1="93" x2="35.5" y2="84.5" />
        <line x1="13" y1="60" x2="25" y2="60" />
        <line x1="27" y1="27" x2="35.5" y2="35.5" />
      </g>
      <circle cx="60" cy="60" r="22" fill="url(#wiSunGradient)" class="wi-sun-core" />
    </g>

    <g v-else-if="normalizedKind === 'moon'" class="wi-moon">
      <path d="M77 22a38 38 0 1 0 22 66 30 30 0 0 1-22-66z" fill="url(#wiMoonGradient)" />
      <circle cx="42" cy="43" r="3" fill="#c7d2fe" opacity=".75" class="wi-star s1" />
      <circle cx="34" cy="66" r="2.4" fill="#c7d2fe" opacity=".65" class="wi-star s2" />
      <circle cx="55" cy="31" r="2.2" fill="#e0e7ff" opacity=".8" class="wi-star s3" />
    </g>

    <g v-else-if="normalizedKind === 'cloud'" class="wi-cloud-only">
      <use href="#wiCloudShape" fill="url(#wiCloudGradient)" class="wi-cloud" />
    </g>

    <g v-else-if="normalizedKind === 'rain'" class="wi-rain">
      <use href="#wiCloudShape" fill="url(#wiCloudGradient)" class="wi-cloud" />
      <line class="wi-drop d1" x1="45" y1="87" x2="41" y2="98" />
      <line class="wi-drop d2" x1="61" y1="87" x2="57" y2="98" />
      <line class="wi-drop d3" x1="77" y1="87" x2="73" y2="98" />
    </g>

    <g v-else-if="normalizedKind === 'snow'" class="wi-snow">
      <use href="#wiCloudShape" fill="url(#wiCloudGradient)" class="wi-cloud" />
      <circle class="wi-flake f1" cx="45" cy="91" r="3.2" />
      <circle class="wi-flake f2" cx="61" cy="94" r="3.2" />
      <circle class="wi-flake f3" cx="77" cy="91" r="3.2" />
    </g>

    <g v-else-if="normalizedKind === 'storm'" class="wi-storm">
      <use href="#wiCloudShape" fill="url(#wiCloudGradient)" class="wi-cloud" />
      <path class="wi-bolt" d="M63 78 52 95h9l-4 13 17-21h-9l6-9z" />
    </g>

    <g v-else class="wi-fog">
      <use href="#wiCloudShape" fill="url(#wiCloudGradient)" class="wi-cloud" />
      <line class="wi-fog-line l1" x1="35" y1="88" x2="84" y2="88" />
      <line class="wi-fog-line l2" x1="42" y1="98" x2="91" y2="98" />
      <line class="wi-fog-line l3" x1="31" y1="108" x2="78" y2="108" />
    </g>
  </svg>
</template>

<style scoped>
.weather-icon-svg { display: block; overflow: visible; filter: drop-shadow(0 10px 18px rgba(56, 189, 248, .22)); }
.wi-rays { transform-origin: 60px 60px; animation: wi-spin 18s linear infinite; }
.wi-rays line { stroke: #fbbf24; stroke-width: 6; stroke-linecap: round; }
.wi-sun-core { transform-origin: 60px 60px; animation: wi-sun-pulse 3.2s ease-in-out infinite; }
.wi-moon path { filter: drop-shadow(0 8px 14px rgba(129, 140, 248, .28)); }
.wi-star { animation: wi-twinkle 2.4s ease-in-out infinite; }
.wi-star.s2 { animation-delay: .55s; }
.wi-star.s3 { animation-delay: 1.1s; }
.wi-cloud { animation: wi-float 3.8s ease-in-out infinite; transform-origin: 60px 60px; }
.wi-drop { stroke: #38bdf8; stroke-width: 5; stroke-linecap: round; animation: wi-rain-fall 1.15s linear infinite; }
.wi-drop.d2 { animation-delay: .28s; }
.wi-drop.d3 { animation-delay: .56s; }
.wi-flake { fill: #e0f2fe; animation: wi-snow-fall 1.8s ease-in-out infinite; }
.wi-flake.f2 { animation-delay: .35s; }
.wi-flake.f3 { animation-delay: .7s; }
.wi-bolt { fill: #facc15; stroke: #f59e0b; stroke-width: 1.5; stroke-linejoin: round; animation: wi-flash 2.2s ease-in-out infinite; }
.wi-fog-line { stroke: #94a3b8; stroke-width: 5; stroke-linecap: round; opacity: .72; animation: wi-fog-drift 2.8s ease-in-out infinite; }
.wi-fog-line.l2 { animation-delay: .35s; }
.wi-fog-line.l3 { animation-delay: .7s; }
.motion-off *, .motion-off { animation: none !important; }

@keyframes wi-spin { to { transform: rotate(360deg); } }
@keyframes wi-sun-pulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.055); } }
@keyframes wi-twinkle { 0%, 100% { opacity: .35; transform: scale(.82); } 50% { opacity: 1; transform: scale(1.08); } }
@keyframes wi-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
@keyframes wi-rain-fall { 0% { transform: translateY(-5px); opacity: 0; } 25% { opacity: 1; } 100% { transform: translateY(10px); opacity: 0; } }
@keyframes wi-snow-fall { 0% { transform: translateY(-4px); opacity: 0; } 25% { opacity: 1; } 100% { transform: translateY(11px); opacity: 0; } }
@keyframes wi-flash { 0%, 58%, 100% { opacity: .72; } 64%, 72% { opacity: 1; filter: drop-shadow(0 0 10px rgba(250, 204, 21, .8)); } }
@keyframes wi-fog-drift { 0%, 100% { transform: translateX(-3px); opacity: .55; } 50% { transform: translateX(4px); opacity: .9; } }

@media (prefers-reduced-motion: reduce) {
  .weather-icon-svg *, .weather-icon-svg { animation: none !important; }
}
</style>
