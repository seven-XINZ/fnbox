/** 地图诊断钻取：把访问窗口、站点、容器与审计串成只读快照。 */
import fs from 'node:fs';
import path from 'node:path';
import * as dockercli from '../dockercli.js';

/** 读取抽检报告；缺省 unknown，低于阈值才标 low。 */
export function geoConfidence(ctx) {
  try {
    const f = path.join(ctx.dataDir, 'map', 'geo-confidence.json');
    const r = JSON.parse(fs.readFileSync(f, 'utf8'));
    const sampled = Number(r.sampled || 0);
    const threshold = Number(r.threshold ?? 0.995);
    const accuracy = Number(r.accuracy);
    if (sampled >= 200 && Number.isFinite(accuracy)) return accuracy < threshold ? 'low' : 'high';
  } catch {}
  return 'unknown';
}

export async function buildDiagnosis(ctx, svc, code = '', limit = 100) {
  const hits = svc.agg.recentHits(code, 'access', limit).map((h) => ({
    ts: h.ts, code: h.code, country: h.country, province: h.province,
    ip: h.maskedIp, host: h.host || '', status: h.status, uri: h.uri, blocked: !!h.blocked,
  }));
  const hosts = [...new Set(hits.map((h) => h.host).filter(Boolean))];
  const sites = (ctx.store.get('ops.sites') || []).map((site) => {
    const domains = String(site.domain || site.domains || '').split(',').map((x) => x.trim()).filter(Boolean);
    return { id: site.id, name: site.name, code: site.code || '', domains, mode: site.mode || '', upstream: site.upstream || '', matched: domains.some((d) => hosts.includes(d)) };
  }).filter((site) => site.matched);
  const containers = await dockercli.ps(true).catch(() => []);
  const upstreamPorts = sites.map((site) => {
    const m = String(site.upstream || '').match(/:([0-9]{2,5})(?:\/|$)/);
    return m ? Number(m[1]) : 0;
  }).filter(Boolean);
  const matchedContainers = containers.filter((c) => upstreamPorts.some((port) => new RegExp(':' + port + '(?:->|$|,)').test(String(c.ports || '')))).map((c) => ({ name: c.name, image: c.image, state: c.state, running: c.running, ports: c.ports }));
  const uriCount = new Map();
  const statusCount = new Map();
  const timeline = new Map();
  for (const h of hits) {
    uriCount.set(h.uri, (uriCount.get(h.uri) || 0) + 1);
    statusCount.set(String(h.status), (statusCount.get(String(h.status)) || 0) + 1);
    const k = new Date(h.ts).toISOString().slice(0, 16) + 'Z';
    timeline.set(k, (timeline.get(k) || 0) + 1);
  }
  const topUris = [...uriCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([uri, count]) => ({ uri, count }));
  const statuses = [...statusCount.entries()].map(([status, count]) => ({ status, count }));
  const needles = [...hosts, ...topUris.slice(0, 5).map((x) => x.uri)].filter(Boolean);
  const audits = (ctx.auditList(200) || []).filter((a) => {
    const text = JSON.stringify(a || {});
    return needles.some((n) => n && text.includes(n));
  }).slice(0, 20);
  return {
    code, range: '12m', hits: hits.length, blocked: hits.filter((h) => h.blocked).length,
    hosts, sites, containers: matchedContainers, topUris, statuses,
    timeline: [...timeline.entries()].sort().map(([at, count]) => ({ at, count })),
    audits, geoConfidence: geoConfidence(ctx), links: { site: '/#/ops', container: '/#/docker', audit: '/#/audit', map: '/#/map' },
    privacy: 'IP 已掩码 /24；诊断只读，不改变站点、容器或日志',
  };
}
