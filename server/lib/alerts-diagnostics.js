/** T5：告警诊断快照。告警先落库为 pending，再用地图同一采集窗口异步补全。 */
import { mapService } from './map/instance.js';
import { buildDiagnosis } from './map/diagnose.js';

const TTL_MS = 10 * 60 * 1000;
const QUEUE = new Map();

function auditRef(a) {
  return { id: a.id, at: a.at, action: a.action, target: a.target || '' };
}

async function fill(ctx, alertId, code) {
  const svc = mapService(ctx);
  const data = await buildDiagnosis(ctx, svc, code, 100);
  const snapAudit = ctx.audit('生成告警诊断快照', `${alertId} · ${data.sites.length} 站点 · ${data.topUris.length} URI`, {
    target: alertId,
    after: { alertId, code, sites: data.sites.length, topUris: data.topUris.length, auditRefs: data.audits.map((a) => a.id) },
  });
  // 至少包含本次快照生成事件本身，保证 auditRefs 始终可解析。
  const auditRefs = [...data.audits.map(auditRef), auditRef(snapAudit)];
  const geoConf = data.geoConfidence || 'unknown';
  const countries = [...new Set(data.sites.map((s) => s.country).filter(Boolean))];
  const provinces = [...new Set(data.sites.map((s) => s.province).filter(Boolean))];
  const sites = geoConf === 'low' ? data.sites.map((s) => ({ ...s, confidence: 'low' })) : data.sites;
  const diagnostics = {
    status: 'ready', at: Date.now(), sites,
    topUris: data.topUris, auditRefs,
    geo: { countries, provinces, confidence: geoConf },
  };
  const alerts = ctx.store.get('alerts');
  const ev = (alerts.events || []).find((x) => x.id === alertId);
  if (ev) {
    ev.diagnostics = diagnostics;
    ctx.store.set('alerts', alerts);
  }
  QUEUE.delete(alertId);
  return diagnostics;
}

export function scheduleDiagnostics(ctx, alertId, code = '') {
  if (!alertId || QUEUE.has(alertId)) return null;
  if (ctx.jobs && typeof ctx.jobs.run === 'function') {
    const job = ctx.jobs.run({
      type: 'alert.diagnose',
      title: `告警诊断 · ${String(code || alertId).slice(0, 40)}`,
      resourceKey: `alert:${alertId}`,
      args: { alertId, code }, timeoutMs: 10 * 60 * 1000,
      runner: async ({ progress, log }) => {
        progress(1, 3, '阶段', '采集地图与审计窗口');
        log(`alert=${alertId} code=${String(code || '').slice(0, 40)}`);
        try {
          progress(2, 3, '阶段', '生成诊断快照');
          const d = await fill(ctx, alertId, String(code || '').slice(0, 120));
          progress(3, 3, '阶段', '完成');
          return { alertId, sites: d.sites.length, topUris: d.topUris.length, geoConfidence: d.geo?.confidence || 'unknown' };
        } catch (e) {
          const alerts = ctx.store.get('alerts');
          const ev = (alerts.events || []).find((x) => x.id === alertId);
          if (ev) {
            ev.diagnostics = { status: 'error', at: Date.now(), error: String(e.message || e).slice(0, 160), sites: [], topUris: [], auditRefs: [] };
            ctx.store.set('alerts', alerts);
          }
          throw e;
        }
      },
    });
    QUEUE.set(alertId, job.id);
    return job;
  }
  QUEUE.set(alertId, true);
  const run = () => fill(ctx, alertId, String(code || '').slice(0, 120)).catch((e) => {
    try {
      const alerts = ctx.store.get('alerts');
      const ev = (alerts.events || []).find((x) => x.id === alertId);
      if (ev) {
        ev.diagnostics = { status: 'error', at: Date.now(), error: String(e.message || e).slice(0, 160), sites: [], topUris: [], auditRefs: [] };
        ctx.store.set('alerts', alerts);
      }
    } catch {}
    QUEUE.delete(alertId);
  });
  if (typeof setImmediate === 'function') setImmediate(run); else setTimeout(run, 0);
  return null;
}

export function pendingDiagnostics() {
  return [...QUEUE.keys()];
}

export const DIAGNOSTICS_TTL_MS = TTL_MS;
