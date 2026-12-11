<script setup lang="ts">
import { computed, ref } from 'vue';
import worldData from '../assets/world-countries.json';
import type { AccessIpRecord } from '../api/access-map';

interface MapView { x: number; y: number; w: number; h: number }
interface PointerPoint { x: number; y: number }
interface DragState { clientX: number; clientY: number; svg: PointerPoint; view: MapView }
interface PinchState { distance: number; point: PointerPoint; view: MapView }

const props = defineProps<{
  records: AccessIpRecord[];
  loading?: boolean;
  error?: string;
  home?: { lat: number; lon: number; label: string };
}>();
const selectedIp = ref('');
const svgRef = ref<SVGSVGElement | null>(null);
const view = ref<MapView>({ x: 0, y: 0, w: 1000, h: 500 });
const isDragging = ref(false);
const MIN_VIEW_W = 160;
const MAX_VIEW_W = 1000;
const zoomPercent = computed(() => Math.round((MAX_VIEW_W / view.value.w) * 100));
const pointers = new Map<number, PointerPoint>();
let dragStart: DragState | null = null;
let pinchStart: PinchState | null = null;
let dragMoved = false;

interface MapMarker {
  record: AccessIpRecord;
  x: number;
  y: number;
  tone: 'blocked' | 'active' | 'lan' | 'default';
}

interface MapArc {
  key: string;
  d: string;
  tone: 'blocked' | 'active' | 'default';
}

function project(lon: number, lat: number): { x: number; y: number } {
  return { x: ((lon + 180) / 360) * 1000, y: ((90 - lat) / 180) * 500 };
}

function ringPath(ring: number[][], close = true): string {
  return ring.map((point, index) => {
    const [lon, lat] = point;
    if (typeof lon !== 'number' || typeof lat !== 'number') return '';
    const { x, y } = project(lon, lat);
    return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).filter(Boolean).join(' ') + (close ? ' Z' : '');
}

const landPaths = computed(() => {
  const features = (worldData as { features?: Array<{ geometry?: { type: string; coordinates: unknown } }> }).features ?? [];
  const paths: string[] = [];
  for (const feature of features) {
    const geometry = feature.geometry;
    if (!geometry) continue;
    if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates)) {
      for (const ring of geometry.coordinates as number[][][]) paths.push(ringPath(ring));
    } else if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
      for (const polygon of geometry.coordinates as number[][][][]) {
        for (const ring of polygon) paths.push(ringPath(ring));
      }
    }
  }
  return paths;
});

const markers = computed<MapMarker[]>(() => {
  const result: MapMarker[] = [];
  for (const record of props.records) {
    if (typeof record.lat === 'number' && typeof record.lon === 'number') {
      const point = project(record.lon, record.lat);
      result.push({
        record,
        x: point.x,
        y: point.y,
        tone: record.blocked ? 'blocked' : record.activeConnections > 0 ? 'active' : 'default'
      });
    }
  }
  return result;
});

const lanRecords = computed(() => props.records.filter((r) => r.scope === 'lan' || r.scope === 'loopback'));
const selected = computed(() => props.records.find((r) => r.ip === selectedIp.value) ?? null);
const home = computed(() => props.home ?? { lat: 30.5728, lon: 104.0668, label: '飞牛宿主（默认中心）' });
const homePoint = computed(() => project(home.value.lon, home.value.lat));

const arcs = computed<MapArc[]>(() => {
  const h = homePoint.value;
  const priority = (marker: MapMarker): number => marker.tone === 'blocked' ? 3 : marker.tone === 'active' ? 2 : 1;
  return [...markers.value]
    .sort((a, b) => priority(b) - priority(a))
    .slice(0, 24)
    .map((marker) => {
      const mx = (marker.x + h.x) / 2;
      const my = (marker.y + h.y) / 2 - Math.min(130, 35 + Math.abs(marker.x - h.x) * 0.22 + Math.abs(marker.y - h.y) * 0.12);
      return {
        key: marker.record.ip,
        tone: marker.tone === 'blocked' ? 'blocked' : marker.tone === 'active' ? 'active' : 'default',
        d: `M${marker.x.toFixed(1)},${marker.y.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${h.x.toFixed(1)},${h.y.toFixed(1)}`
      };
    });
});

const lanClusterPoint = computed(() => ({ x: homePoint.value.x - 34, y: homePoint.value.y + 42 }));
const lanMarkers = computed<MapMarker[]>(() => lanRecords.value.slice(0, 8).map((record, index) => ({
  record,
  x: lanClusterPoint.value.x + (index % 4) * 22 - 33,
  y: lanClusterPoint.value.y + Math.floor(index / 4) * 18 - 9,
  tone: 'lan'
})));

function selectRecord(record: AccessIpRecord): void {
  if (dragMoved) return;
  selectedIp.value = selectedIp.value === record.ip ? '' : record.ip;
}

function clientToSvg(clientX: number, clientY: number): PointerPoint {
  const svg = svgRef.value;
  if (!svg) return { x: 0, y: 0 };
  const point = svg.createSVGPoint();
  point.x = clientX;
  point.y = clientY;
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const transformed = point.matrixTransform(ctm.inverse());
  return { x: transformed.x, y: transformed.y };
}

function clampView(next: MapView): MapView {
  const w = Math.min(MAX_VIEW_W, Math.max(MIN_VIEW_W, next.w));
  const h = w / 2;
  return {
    w,
    h,
    x: Math.min(MAX_VIEW_W - w, Math.max(0, next.x)),
    y: Math.min(500 - h, Math.max(0, next.y))
  };
}

function zoomAt(factor: number, center?: PointerPoint): void {
  const current = view.value;
  const focus = center ?? { x: current.x + current.w / 2, y: current.y + current.h / 2 };
  const nextW = Math.min(MAX_VIEW_W, Math.max(MIN_VIEW_W, current.w * factor));
  const ratio = nextW / current.w;
  view.value = clampView({
    w: nextW,
    h: nextW / 2,
    x: focus.x - (focus.x - current.x) * ratio,
    y: focus.y - (focus.y - current.y) * ratio
  });
}

function zoomIn(): void { zoomAt(0.72); }
function zoomOut(): void { zoomAt(1.38); }
function resetView(): void { view.value = { x: 0, y: 0, w: 1000, h: 500 }; }

function onWheel(event: WheelEvent): void {
  event.preventDefault();
  zoomAt(event.deltaY < 0 ? 0.82 : 1.22, clientToSvg(event.clientX, event.clientY));
}

function pointerDistance(a: PointerPoint, b: PointerPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function onPointerDown(event: PointerEvent): void {
  const svg = svgRef.value;
  if (!svg) return;
  svg.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pointers.size === 1) {
    dragMoved = false;
    isDragging.value = true;
    dragStart = {
      clientX: event.clientX,
      clientY: event.clientY,
      svg: clientToSvg(event.clientX, event.clientY),
      view: { ...view.value }
    };
    pinchStart = null;
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchStart = {
      distance: pointerDistance(a, b),
      point: clientToSvg((a.x + b.x) / 2, (a.y + b.y) / 2),
      view: { ...view.value }
    };
    dragStart = null;
  }
}

function onPointerMove(event: PointerEvent): void {
  if (!pointers.has(event.pointerId)) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pointers.size === 2 && pinchStart) {
    const [a, b] = [...pointers.values()];
    const distance = pointerDistance(a, b);
    if (distance > 0 && pinchStart.distance > 0) {
      const start = pinchStart.view;
      const nextW = Math.min(MAX_VIEW_W, Math.max(MIN_VIEW_W, start.w * pinchStart.distance / distance));
      const ratio = nextW / start.w;
      view.value = clampView({
        w: nextW,
        h: nextW / 2,
        x: pinchStart.point.x - (pinchStart.point.x - start.x) * ratio,
        y: pinchStart.point.y - (pinchStart.point.y - start.y) * ratio
      });
    }
    return;
  }
  if (!dragStart) return;
  const point = clientToSvg(event.clientX, event.clientY);
  if (Math.abs(event.clientX - dragStart.clientX) > 4 || Math.abs(event.clientY - dragStart.clientY) > 4) {
    dragMoved = true;
  }
  view.value = clampView({
    ...dragStart.view,
    x: dragStart.view.x - (point.x - dragStart.svg.x),
    y: dragStart.view.y - (point.y - dragStart.svg.y)
  });
}

function endPointer(event: PointerEvent): void {
  pointers.delete(event.pointerId);
  if (pointers.size < 2) pinchStart = null;
  if (pointers.size === 0) {
    isDragging.value = false;
    dragStart = null;
  } else if (pointers.size === 1) {
    const [point] = [...pointers.values()];
    dragStart = {
      clientX: point.x,
      clientY: point.y,
      svg: clientToSvg(point.x, point.y),
      view: { ...view.value }
    };
  }
}

function hasCoordinates(record: AccessIpRecord | null): record is AccessIpRecord & { lat: number; lon: number } {
  return Boolean(record && typeof record.lat === 'number' && typeof record.lon === 'number');
}

function focusRecord(record: AccessIpRecord): void {
  if (!hasCoordinates(record)) return;
  const point = project(record.lon, record.lat);
  const w = 260;
  view.value = clampView({ w, h: w / 2, x: point.x - w / 2, y: point.y - w / 4 });
}

function focusSelected(): void {
  if (selected.value) focusRecord(selected.value);
}

function scopeLabel(scope: string): string {
  const labels: Record<string, string> = {
    loopback: '本机回环',
    lan: '内网/本机',
    public: '公网来源',
    unknown: '未知范围'
  };
  return labels[scope] ?? scope;
}

function locationLabel(record: AccessIpRecord): string {
  if (record.countryName) return record.countryName;
  if (record.region) return record.region;
  if (record.scope === 'lan' || record.scope === 'loopback') return '内网/本机，不查询外部 GeoIP';
  return '离线国家库未命中';
}

function coordinateLabel(record: AccessIpRecord): string {
  return hasCoordinates(record) ? `${record.lat.toFixed(4)}, ${record.lon.toFixed(4)}` : '—';
}

function geoSourceLabel(record: AccessIpRecord): string {
  if (record.geoSource === 'offline-geoip-country') return '本地离线国家库；坐标为国家中心，不代表精确城市';
  if (record.scope === 'lan' || record.scope === 'loopback') return '内网/本机来源不使用外部地理库';
  return '未取得离线地理坐标';
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function sourceLabel(source: string): string {
  const labels: Record<string, string> = {
    'proc-net': '实时连接',
    'fnos-ipblocker': '飞牛防护',
    'fnbox-request': 'fnbox 请求',
    'fnos-log': '飞牛日志',
    'ssh-host': 'SSH 主机',
    docker: 'Docker',
    'host-log': '宿主日志'
  };
  return labels[source] ?? source;
}

function markerTitle(marker: MapMarker): string {
  const r = marker.record;
  const location = r.countryName ?? r.region ?? scopeLabel(r.scope);
  const coordinates = hasCoordinates(r) ? ` · ${r.lat.toFixed(3)}, ${r.lon.toFixed(3)}` : '';
  return `${r.ip} · ${location}${coordinates} · ${r.activeConnections} 条活动连接`;
}
</script>

<template>
  <div class="access-map-shell">
    <div class="map-stage card">
      <div class="map-toolbar">
        <div>
          <h3>离线访问来源地图</h3>
          <p>内置世界地图与离线国家库，不请求在线瓦片；脉冲点表示当前/最近来源。</p>
        </div>
        <div class="map-legend">
          <span><i class="dot blocked"></i>黑名单</span>
          <span><i class="dot active"></i>活动连接</span>
          <span><i class="dot default"></i>历史来源</span>
        </div>
      </div>

      <div class="map-canvas">
        <div class="map-zoom-controls" aria-label="地图缩放控制">
          <button type="button" class="zoom-btn" title="放大" aria-label="放大地图" @click="zoomIn">＋</button>
          <span class="zoom-value">{{ zoomPercent }}%</span>
          <button type="button" class="zoom-btn" title="缩小" aria-label="缩小地图" @click="zoomOut">－</button>
          <button type="button" class="zoom-btn reset" title="复位视图" @click="resetView">复位</button>
        </div>
        <div class="map-hint">滚轮 / 双指缩放 · 拖拽平移 · 点击来源查看位置</div>
        <svg
          ref="svgRef"
          class="world-svg"
          :class="{ dragging: isDragging }"
          :viewBox="`${view.x} ${view.y} ${view.w} ${view.h}`"
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label="离线 IP 来源世界地图"
          @wheel.prevent="onWheel"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="endPointer"
          @pointercancel="endPointer"
        >
          <defs>
            <radialGradient id="mapGlow" cx="50%" cy="42%" r="70%">
              <stop offset="0%" stop-color="var(--accent-soft)" stop-opacity=".55" />
              <stop offset="100%" stop-color="transparent" stop-opacity="0" />
            </radialGradient>
            <filter id="markerGlow" x="-120%" y="-120%" width="340%" height="340%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>
          <rect x="0" y="0" width="1000" height="500" fill="url(#mapGlow)" />
          <g class="graticule">
            <line v-for="x in [100,200,300,400,500,600,700,800,900]" :key="`v${x}`" :x1="x" y1="0" :x2="x" y2="500" />
            <line v-for="y in [100,200,300,400]" :key="`h${y}`" x1="0" :y1="y" x2="1000" :y2="y" />
          </g>
          <path v-for="(d, index) in landPaths" :key="index" :d="d" class="land-path" />

          <g class="arcs">
            <path v-for="arc in arcs" :key="arc.key" :d="arc.d" class="source-arc" :class="arc.tone" />
          </g>

          <g class="home-marker" :transform="`translate(${homePoint.x},${homePoint.y})`">
            <circle class="home-pulse" r="10" />
            <circle class="home-dot" r="6" />
            <text x="10" y="-10">{{ home.label }}</text>
          </g>

          <g v-for="marker in markers" :key="marker.record.ip" class="marker-group" :class="marker.tone" @click="selectRecord(marker.record)" @dblclick.stop="focusRecord(marker.record)">
            <circle class="pulse" :cx="marker.x" :cy="marker.y" r="8" />
            <circle class="marker-dot" :cx="marker.x" :cy="marker.y" r="5" filter="url(#markerGlow)" />
            <title>{{ markerTitle(marker) }}</title>
          </g>

          <g v-if="lanRecords.length" class="lan-cluster">
            <circle :cx="lanClusterPoint.x" :cy="lanClusterPoint.y" r="20" class="lan-ring" />
            <text :x="lanClusterPoint.x" :y="lanClusterPoint.y + 35" text-anchor="middle">内网/本机 {{ lanRecords.length }} 个来源（示意）</text>
            <g v-for="marker in lanMarkers" :key="marker.record.ip" class="marker-group lan" @click="selectRecord(marker.record)" @dblclick.stop="focusRecord(marker.record)">
              <circle class="pulse" :cx="marker.x" :cy="marker.y" r="7" />
              <circle class="marker-dot" :cx="marker.x" :cy="marker.y" r="4" />
              <title>{{ markerTitle(marker) }}</title>
            </g>
          </g>
        </svg>

        <div v-if="loading" class="map-overlay">正在聚合来源…</div>
        <div v-else-if="error" class="map-overlay error">{{ error }}</div>
        <div v-else-if="!records.length" class="map-overlay">当前筛选下没有访问来源</div>
      </div>
    </div>

    <aside class="map-side card">
      <div class="side-head">
        <h3>来源明细</h3>
        <span>{{ records.length }} 个 IP</span>
      </div>
      <div class="ip-list">
        <button v-for="record in records.slice(0, 80)" :key="record.ip" class="ip-row" :class="{ active: selectedIp === record.ip, blocked: record.blocked }" @click="selectRecord(record)">
          <span class="ip-main">
            <b>{{ record.ip }}</b>
            <small>
              {{ record.countryName || scopeLabel(record.scope) }}<template v-if="hasCoordinates(record)"> · {{ record.lat.toFixed(2) }}, {{ record.lon.toFixed(2) }}</template>
              · {{ record.activeConnections }} 活动 / {{ record.eventCount }} 事件
            </small>
          </span>
          <span class="badges">
            <em v-if="record.blocked" class="badge danger">黑名单</em>
            <em v-if="record.allowed" class="badge ok">白名单</em>
            <em v-for="source in record.sources.slice(0, 2)" :key="source" class="badge">{{ sourceLabel(source) }}</em>
          </span>
        </button>
        <div v-if="!records.length" class="empty-inline">暂无来源记录</div>
      </div>

      <div v-if="selected" class="detail-panel">
        <div class="detail-head">
          <div>
            <h4>{{ selected.ip }}</h4>
            <p>{{ selected.countryName || selected.scope }} · {{ selected.family }} · {{ formatTime(selected.lastSeen) }}</p>
          </div>
          <button class="btn mini ghost" @click="selectedIp = ''">关闭</button>
        </div>
        <div class="detail-grid">
          <span>活动连接<b>{{ selected.activeConnections }}</b></span>
          <span>事件总数<b>{{ selected.eventCount }}</b></span>
          <span>连接状态<b>{{ selected.states.join(', ') || '—' }}</b></span>
          <span>方向<b>{{ selected.directions.join(', ') || '—' }}</b></span>
        </div>
        <div class="detail-section location-section">
          <h5>位置信息</h5>
          <div class="detail-grid">
            <span>国家 / 地区<b>{{ locationLabel(selected) }}</b></span>
            <span>经纬度<b>{{ coordinateLabel(selected) }}</b></span>
            <span>网络范围<b>{{ scopeLabel(selected.scope) }}</b></span>
            <span>坐标来源<b>{{ geoSourceLabel(selected) }}</b></span>
          </div>
          <button v-if="hasCoordinates(selected)" type="button" class="btn mini primary locate-btn" @click="focusSelected">在地图定位</button>
        </div>
        <div class="detail-section">
          <h5>来源覆盖</h5>
          <div v-for="source in selected.sourceCoverage" :key="source.source" class="coverage-row">
            <i :class="source.ok ? 'ok' : 'off'"></i>
            <span><b>{{ source.label }}</b><small>{{ source.detail }}</small></span>
          </div>
        </div>
        <div class="detail-section">
          <h5>最近事件</h5>
          <div v-for="event in selected.events.slice(0, 12)" :key="`${event.at}-${event.source}-${event.action}`" class="event-row">
            <time>{{ formatTime(event.at) }}</time>
            <span><b>{{ sourceLabel(event.source) }}</b> · {{ event.action }}<small v-if="event.detail"> {{ event.detail }}</small></span>
          </div>
        </div>
      </div>
    </aside>
  </div>
</template>

<style scoped>
.access-map-shell { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(320px, .9fr); gap: 16px; align-items: start; }
.map-stage { padding: 16px; overflow: hidden; }
.map-toolbar { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; margin-bottom: 12px; }
.map-toolbar h3, .side-head h3 { margin: 0 0 4px; font-size: 17px; }
.map-toolbar p { margin: 0; color: var(--muted); font-size: 12px; }
.map-legend { display: flex; gap: 12px; flex-wrap: wrap; color: var(--muted); font-size: 12px; }
.map-legend span { display: inline-flex; align-items: center; gap: 6px; }
.dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }
.dot.blocked { background: #ef4444; box-shadow: 0 0 10px rgba(239,68,68,.8); }
.dot.active { background: #22c55e; box-shadow: 0 0 10px rgba(34,197,94,.8); }
.dot.default { background: var(--accent); }
.map-canvas { position: relative; border: 1px solid var(--line); border-radius: 18px; overflow: hidden; background: radial-gradient(circle at 50% 35%, rgba(56,189,248,.12), transparent 58%), #08111f; }
.world-svg { display: block; width: 100%; height: auto; min-height: 320px; touch-action: none; cursor: grab; user-select: none; }
.world-svg.dragging { cursor: grabbing; }
.map-zoom-controls { position: absolute; top: 12px; right: 12px; z-index: 3; display: flex; align-items: center; gap: 6px; padding: 6px; border: 1px solid rgba(148,163,184,.22); border-radius: 13px; background: rgba(2,6,23,.72); backdrop-filter: blur(10px); box-shadow: 0 10px 30px rgba(2,6,23,.28); }
.zoom-btn { min-width: 30px; height: 30px; padding: 0 9px; border: 1px solid var(--line); border-radius: 9px; background: var(--panel-soft); color: var(--text); font-weight: 800; cursor: pointer; }
.zoom-btn:hover { border-color: var(--accent); color: var(--accent); }
.zoom-btn.reset { font-size: 12px; }
.zoom-value { min-width: 42px; text-align: center; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.map-hint { position: absolute; left: 12px; bottom: 10px; z-index: 2; padding: 6px 10px; border-radius: 999px; background: rgba(2,6,23,.62); color: #cbd5e1; font-size: 11px; pointer-events: none; backdrop-filter: blur(8px); }
.location-section { display: grid; gap: 10px; }
.locate-btn { justify-self: start; }
.graticule line { stroke: rgba(148,163,184,.12); stroke-width: 1; }
.land-path { fill: rgba(148,163,184,.22); stroke: rgba(226,232,240,.34); stroke-width: .7; transition: fill .2s ease; }
.land-path:hover { fill: rgba(56,189,248,.34); }
.source-arc { fill: none; stroke-width: 1.4; stroke-linecap: round; stroke-dasharray: 5 9; opacity: .58; animation: arcFlow 1.8s linear infinite; }
.source-arc.active { stroke: #22c55e; }
.source-arc.blocked { stroke: #ef4444; animation-duration: 1.1s; }
.source-arc.default { stroke: var(--accent); }
@keyframes arcFlow { to { stroke-dashoffset: -28; } }
.home-marker { pointer-events: none; }
.home-dot { fill: #f8fafc; stroke: var(--accent); stroke-width: 2; }
.home-pulse { fill: var(--accent); opacity: .24; animation: markerPulse 2.4s ease-out infinite; transform-origin: center; }
.home-marker text { fill: #e2e8f0; font-size: 11px; font-weight: 750; paint-order: stroke; stroke: #08111f; stroke-width: 3px; }
.marker-group { cursor: pointer; }
.marker-dot { fill: var(--accent); stroke: #fff; stroke-width: 1.2; }
.marker-group.active .marker-dot { fill: #22c55e; }
.marker-group.blocked .marker-dot { fill: #ef4444; }
.pulse { fill: currentColor; opacity: .35; transform-origin: center; animation: markerPulse 2.2s ease-out infinite; }
.marker-group.active .pulse { color: #22c55e; }
.marker-group.blocked .pulse { color: #ef4444; animation-duration: 1.35s; }
.marker-group.default .pulse, .marker-group.lan .pulse { color: var(--accent); }
@keyframes markerPulse { 0% { r: 5px; opacity: .45; } 70% { r: 22px; opacity: 0; } 100% { r: 22px; opacity: 0; } }
.lan-cluster { cursor: pointer; }
.lan-ring { fill: rgba(56,189,248,.12); stroke: var(--accent); stroke-width: 1.4; stroke-dasharray: 5 5; animation: dashRotate 8s linear infinite; transform-box: fill-box; transform-origin: center; }
.lan-dot { fill: var(--accent); }
.lan-cluster text { fill: #dbeafe; font-size: 12px; font-weight: 700; }
@keyframes dashRotate { to { transform: rotate(360deg); } }
.map-overlay { position: absolute; inset: 0; display: grid; place-items: center; background: rgba(2,6,23,.58); color: #e2e8f0; font-weight: 700; backdrop-filter: blur(2px); }
.map-overlay.error { color: #fecaca; }
.map-side { padding: 16px; max-height: 760px; overflow: auto; }
.side-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
.side-head span { color: var(--muted); font-size: 12px; }
.ip-list { display: grid; gap: 8px; }
.ip-row { width: 100%; text-align: left; border: 1px solid var(--line); background: var(--panel-soft); border-radius: 13px; padding: 10px; display: flex; justify-content: space-between; gap: 10px; align-items: center; cursor: pointer; color: var(--text); }
.ip-row:hover, .ip-row.active { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.ip-row.blocked { border-color: rgba(239,68,68,.45); }
.ip-main { display: grid; gap: 3px; min-width: 0; }
.ip-main b { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; }
.ip-main small { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.badges { display: flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
.badge { font-style: normal; font-size: 10px; padding: 2px 7px; border-radius: 999px; background: var(--panel); border: 1px solid var(--line); color: var(--muted); white-space: nowrap; }
.badge.danger { color: #fecaca; background: rgba(239,68,68,.14); border-color: rgba(239,68,68,.35); }
.badge.ok { color: #bbf7d0; background: rgba(34,197,94,.14); border-color: rgba(34,197,94,.35); }
.empty-inline { color: var(--muted); font-size: 12px; padding: 18px; text-align: center; }
.detail-panel { margin-top: 14px; border-top: 1px solid var(--line); padding-top: 14px; display: grid; gap: 12px; }
.detail-head { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
.detail-head h4 { margin: 0 0 4px; font-family: ui-monospace, monospace; }
.detail-head p { margin: 0; color: var(--muted); font-size: 12px; }
.detail-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }
.detail-grid span { display: grid; gap: 3px; padding: 9px; border-radius: 11px; background: var(--panel-soft); color: var(--muted); font-size: 11px; }
.detail-grid b { color: var(--text); font-size: 13px; }
.detail-section h5 { margin: 0 0 8px; font-size: 12px; color: var(--muted); }
.coverage-row, .event-row { display: grid; grid-template-columns: 12px 1fr; gap: 8px; align-items: start; padding: 7px 0; border-bottom: 1px solid var(--line); }
.coverage-row i { width: 8px; height: 8px; border-radius: 50%; margin-top: 5px; background: #94a3b8; }
.coverage-row i.ok { background: #22c55e; box-shadow: 0 0 8px rgba(34,197,94,.7); }
.coverage-row span, .event-row span { display: grid; gap: 2px; font-size: 12px; }
.coverage-row small, .event-row small { color: var(--muted); line-height: 1.45; }
.event-row time { color: var(--muted); font-size: 10px; padding-top: 2px; }
@media (max-width: 980px) { .access-map-shell { grid-template-columns: 1fr; } .map-side { max-height: none; } }
@media (max-width: 560px) { .map-toolbar { flex-direction: column; } .detail-grid { grid-template-columns: 1fr; } .world-svg { min-height: 240px; } .map-zoom-controls { top: 8px; right: 8px; padding: 5px; } .map-hint { display: none; } }
</style>
