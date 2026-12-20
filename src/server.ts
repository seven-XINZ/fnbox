import fs, { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import type net from 'node:net';
import { URL } from 'node:url';
import { APP_VERSION, APP_DEST, DATA_DIR, PUBLIC_DIR, SOCKET_PATHS, ACCESS_MODE, SERVICE_PORT, METRICS_INTERVAL_MS, LANGUAGE } from './config.js';
import { AppError } from './core/errors.js';
import { principalOf, createSession, verifyCsrf, requireAdmin, sessionCookie, clearSessionCookie, requestIsSecure, revokeSessions, Principal } from './core/identity.js';
import { applySecurityHeaders, ensureRequestId, enforceRoutePolicy, installAccessLog, readJsonBody, sendErrorResponse } from './core/middleware.js';
import { probe, clearCapabilityCache } from './core/capabilities.js';
import { startCollector, summary, recent } from './core/metrics.js';
import { getPage, getDashboardLive, PAGE_DEFS, PAGE_GROUPS } from './domain/pages.js';
import { runChecks } from './domain/checks.js';
import { createPlan, applyPlan, cancelPlan, getPlan, listPlans, planKinds, publicPlan } from './domain/plans.js';
import { verifyAppliedPlan } from './domain/plan-verification.js';
import { t1 } from './adapters/t1.js';
import { disk as t2Disk, memory as t2Memory, load as t2Load, uptime as t2Uptime, temp as t2Temp, net as t2Net, networkInterfaces as t2NetworkInterfaces, processes as t2Processes, blockDevices as t2BlockDevices, listeningPorts as t2ListeningPorts, routes as t2Routes, dns as t2Dns, cpu as t2Cpu } from './adapters/t2.js';
import { collectSystemMonitor } from './domain/system-monitor.js';
import { collectNetworkOverview } from './domain/network-overview.js';
import { docker, execContainer } from './adapters/t3.js';
import { dataPath, readJson, writeJson, readJsonl, listJsonlFiles, audit, verifyAuditChain } from './core/store.js';
import { getSettings, publicSettings, saveSettings, saveAiSettings } from './core/settings.js';
import { listCredentials, upsertCredential, deleteCredential, revealCredential, migrateAiCredentials } from './domain/credentials.js';
import { listNotifications, createNotification, markNotificationRead, markAllNotificationsRead, deleteNotification, unreadNotificationCount } from './domain/notifications.js';
import { migrateNotifyWebhook, testNotifyWebhook } from './domain/notify-channels.js';
import { recordClipboardCopy } from './domain/clipboard-audit.js';
import { handleNotificationWsUpgrade } from './core/ws-gateway.js';
import { safePath, listDir } from './core/fs-safe.js';
import { listTrash } from './domain/files.js';
import { ask, AiMessage } from './ai/provider.js';
import { startTaskScheduler, runTask } from './domain/tasks.js';
import { listTasks, listRuns } from './domain/tasks-store.js';
import { listBackups } from './domain/backups.js';
import {
  getResticRuntime, listResticRepos, createResticRepo, updateResticRepo, deleteResticRepo,
  initResticRepo, testResticRepo, listResticJobs, createResticJob, updateResticJob, deleteResticJob,
  dryRunResticBackup, runResticBackup, unlockResticRepo, listResticSnapshots, listResticSnapshotTree,
  deleteResticSnapshot, restoreResticSnapshot, listResticRuns, listResticRestores, detectBackrest,
} from './domain/restic-backup.js';
import { AI_TOOLS } from './ai/tools.js';
import { listAiToolDefinitions, executeAiToolCall, type AiToolContext } from './ai/tool-registry.js';
import { generateAiPlanDrafts } from './ai/plan-draft.js';
import { buildPlanRollbackDraft } from './ai/rollback-draft.js';
import { startAuthorization, finishAuthorization, status as t5Status, revoke as t5Revoke, systemInfo as t5SystemInfo } from './adapters/t5.js';
import { status as nativeStatus, readDomain, listActions, execute as nativeExecute, DOMAINS as NATIVE_DOMAINS } from './adapters/native.js';
import { appStoreData, appDetail, appAction, addSource, removeSource, readSources, uploadedDir, installGithub } from './domain/appstore.js';
import { listFnpackSources, createFnpackSource, updateFnpackSource, deleteFnpackSource, syncFnpackSource, readFnpackCache, fnpackSourceHealth, previewFnpackInstall, applyFnpackInstall } from './domain/fnpack-sources.js';
import { getMediaLibrarySnapshot, getMediaLibraryConfig, toPublicMediaConfig, saveMediaLibraryConfig, revealMediaLibraryApiKey, scanMediaLibrary, previewMediaCompose, createMediaPlan, listMediaPlans, applyMediaPlan } from './domain/media-library.js';
import { getMediaStackGuides } from './domain/media-stack-guides.js';
import { getMediaStackInspection } from './domain/media-stack-inspection.js';
import { openRestySnapshot, readSiteConfig, readSiteLogs, siteAction, siteBatch, defaultPagesGet, defaultPagesSet, installOpenResty, backupSite, listSiteBackups, restoreSiteBackup, type SiteAction, type SiteActionInput } from './domain/sites.js';
import { buildSiteInventory, importSiteInventory } from './domain/site-inventory.js';
import { listSiteChanges } from './domain/site-changes.js';
import { listSiteTemplates, saveSiteTemplate, deleteSiteTemplate, listRuntimes, runtimeAction, createRuntime } from './domain/site-extras.js';
import { certUpload, certSelfSign, certIssue, certDelete, certUpdate, certPem, startCertAdopt, certAdoptStatus, managedCertificates, batchApplyCert, dnsAccounts, dnsSave } from './domain/certs.js';
import { acmeAccountStatus, createAcmeAccount, updateAcmeAccountEmail, deleteAcmeAccount } from './domain/acme.js';
import { saveUiTheme } from './domain/theme.js';
import { saveDashboardPrefs } from './domain/dashboard-prefs.js';
import { createSshHost, deleteSshHost, listSshHosts, updateSshHost } from './domain/ssh-hosts.js';
import { testSshHost } from './domain/ssh-test.js';
import { handleSshUpgrade } from './domain/ssh-terminal.js';
import { handleDockerExecUpgrade, normalizeOnceExec } from './domain/docker-exec-terminal.js';
import { readComposeFile, saveComposeFile, upgradeComposeProject } from './domain/docker-compose.js';
import { getDockerOverview } from './domain/docker-overview.js';
import { attachVolumeContainers } from './domain/docker-volumes.js';
import { listDatabaseInstances, executeDatabaseQuery } from './domain/databases.js';
import { detectFirewall, addFirewallRule, deleteFirewallRule } from './domain/firewall.js';
import { getFnosFirewallSnapshot, getFnosIpBlockerSnapshot, deleteFnosDenyIps, deleteFnosAllowIps, addFnosDenyIps, addFnosAllowIps, saveFnosAutoBlockRule, validateIpList, setFnosFirewallEnabled, addFnosFirewallRule, probeFnosSecurityViaSsh } from './domain/fnos-firewall.js';
import { getAccessMap, trackAppRequest, collectAccessMapRecords } from './domain/access-map.js';
import { aggregateAccessRecords } from './domain/access-aggregation.js';
import { getIpdbStatus, importIpdbFile, saveIpdbSettings, updateIpdbFromSettings, initIpdb } from './core/ip2region.js';
import { getFnosNotifications } from './domain/fnos-notifications.js';
import { getPortForwardSnapshot } from './domain/port-forwards.js';
import { RouteRegistry, type HttpMethod } from './core/router.js';

const MIME: Record<string, string> = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json',
  '.txt':'text/plain; charset=utf-8', '.md':'text/markdown; charset=utf-8', '.log':'text/plain; charset=utf-8', '.conf':'text/plain; charset=utf-8',
  '.yaml':'text/yaml; charset=utf-8', '.yml':'text/yaml; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg',
  '.gif':'image/gif', '.webp':'image/webp', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.zip':'application/zip', '.gz':'application/gzip', '.tar':'application/x-tar'
};

function readFileIf(p: string): string | null { try { return readFileSync(p, 'utf8'); } catch { return null; } }

function send(res: http.ServerResponse, status: number, data: unknown, headers: Record<string,string|string[]> = {}): void {
  if (res.headersSent) return;
  res.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store', ...headers });
  res.end(JSON.stringify(data));
}
function ok(res: http.ServerResponse, data: unknown, meta?: unknown, headers: Record<string,string|string[]> = {}): void {
  send(res, 200, meta === undefined ? { ok: true, data } : { ok: true, data, meta }, headers);
}

function recentErrorSummary(principal: Principal): Array<Record<string, unknown>> {
  const files = listJsonlFiles('errors').sort().slice(-7);
  const rows = files.flatMap((file) => readJsonl<Record<string, unknown>>(dataPath('errors', file), 100)).slice(-100);
  return rows.map((row) => principal.isAdmin
    ? row
    : {
        ts: row.ts,
        requestId: row.requestId,
        method: row.method,
        path: row.path,
        status: row.status,
        code: row.code,
        retriable: row.retriable,
      });
}

// P2-01：首批迁移路由注册表；未迁移分支仍保留在 api() 中。
const routeRegistry = new RouteRegistry();
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/alerts/rules',
  handler: ({ res }) => {
    ok(res, readJson<unknown[]>(dataPath('alert-rules.json'), []));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/alerts/rules',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const idem = String(req.headers['idempotency-key'] ?? '');
    const input: { kind: string; target: string; params: Record<string, unknown>; actor: string; idempotencyKey?: string; mobile?: boolean } = {
      kind: 'alerts.rule.create',
      target: 'rule',
      params: b,
      actor: principal.username,
      mobile,
    };
    if (idem) input.idempotencyKey = idem;
    const plan = await createPlan(input);
    ok(res, await applyPlan(plan.id, {
      actor: principal.username,
      expectedVersion: plan.resourceVersion,
      confirm: String(b.confirm ?? '')
    }));
  },
});
routeRegistry.add({
  method: 'PATCH',
  path: '/api/v1/alerts/rules/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const input = {
      kind: 'alerts.rule.update',
      target: String(params.id ?? ''),
      params: b,
      actor: principal.username,
      mobile,
    };
    const plan = await createPlan(input);
    ok(res, await applyPlan(plan.id, { actor: principal.username, expectedVersion: plan.resourceVersion, confirm: String(b.confirm ?? '') }));
  },
});
routeRegistry.add({
  method: 'DELETE',
  path: '/api/v1/alerts/rules/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const input = {
      kind: 'alerts.rule.delete',
      target: String(params.id ?? ''),
      params: b,
      actor: principal.username,
      mobile,
    };
    const plan = await createPlan(input);
    ok(res, await applyPlan(plan.id, { actor: principal.username, expectedVersion: plan.resourceVersion, confirm: String(b.confirm ?? '') }));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/alerts/:id/ack',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const plan = await createPlan({ kind: 'alerts.ack', target: String(params.id ?? ''), params: {}, actor: principal.username, mobile });
    ok(res, await applyPlan(plan.id, { actor: principal.username, expectedVersion: plan.resourceVersion }));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/alerts/:id/close',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const plan = await createPlan({ kind: 'alerts.close', target: String(params.id ?? ''), params: {}, actor: principal.username, mobile });
    ok(res, await applyPlan(plan.id, { actor: principal.username, expectedVersion: plan.resourceVersion }));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/alerts',
  handler: ({ res }) => {
    ok(res, readJson<unknown[]>(dataPath('alerts.json'), []));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/alerts/fnos-notifications',
  admin: true,
  handler: async ({ res, url, principal }) => {
    requireAdmin(principal);
    ok(res, await getFnosNotifications(principal.uid, url.searchParams));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/alerts/channels/test',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const result = await testNotifyWebhook();
    audit(principal.username, 'notify.test', 'webhook', { status: result.status, ok: result.ok });
    ok(res, result);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/files/trash',
  handler: ({ res }) => {
    ok(res, { entries: listTrash() });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/files',
  handler: async ({ res, url, principal }) => {
    const scope = url.searchParams.get('scope') === 'app' ? 'app' : 'granted';
    const raw = url.searchParams.get('path') ?? '';
    if (!raw) {
      if (scope === 'app') {
        const base = path.join(DATA_DIR, 'exports');
        fs.mkdirSync(base, { recursive: true, mode: 0o700 });
        ok(res, { scope, path: base, entries: listDir(base) });
        return;
      }
      const caps = await probe();
      if (!caps.t1.ok) throw new AppError('FNBOX_CAPABILITY', '文件授权不可用', caps.t1.reason);
      ok(res, { scope, folders: await t1.userFolders(principal.uid) });
      return;
    }
    const dir = safePath(raw);
    const entries = listDir(dir);
    let semantic: unknown = null;
    try {
      if ((await probe()).t1.ok) semantic = await t1.convert([dir], LANGUAGE);
    } catch {
      /* 语义转换为可选增强，失败时保留目录列表 */
    }
    ok(res, { scope, path: dir, semantic, entries });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/files/acl',
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    const b = await readJsonBody(req);
    const caps = await probe();
    if (!caps.t1.ok) throw new AppError('FNBOX_CAPABILITY', 'ACL 不可用', caps.t1.reason);
    ok(res, await t1.checkAcl(principal.uid, Array.isArray(b.paths) ? b.paths.map(String) : []));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/files/content',
  handler: ({ res, url }) => {
    const file = safePath(url.searchParams.get('path') ?? '');
    const st = fs.statSync(file);
    if (!st.isFile()) throw new AppError('FNBOX_BAD_REQUEST', '只能编辑文件', '选择文件后重试');
    if (st.size > 2 * 1024 * 1024) throw new AppError('FNBOX_BAD_REQUEST', '文件过大', '在线编辑上限 2MB，请下载后使用本地编辑器');
    const content = fs.readFileSync(file, 'utf8');
    ok(res, { path: file, content, size: st.size, mtime: st.mtime.toISOString() });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/files/upload',
  admin: true,
  csrf: true,
  handler: async ({ req, res, url, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const overwrite = url.searchParams.get('overwrite') === '1';
    const uploadConfirm = url.searchParams.get('confirm') ?? '';
    if (overwrite) {
      if (uploadConfirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '覆盖上传需要确认词 APPLY', '确认覆盖旧文件后传入 confirm=APPLY');
    } else if (uploadConfirm !== 'YES') {
      throw new AppError('FNBOX_PRECONDITION', '上传文件需要确认词 YES', '确认目标目录和文件后传入 confirm=YES');
    }
    const dir = safePath(url.searchParams.get('path') ?? '');
    const dirStat = fs.statSync(dir);
    if (!dirStat.isDirectory()) throw new AppError('FNBOX_BAD_REQUEST', '上传目标不是目录', '先进入目标目录');
    const rawName = String(req.headers['x-filename'] ?? 'upload');
    const name = path.basename(rawName).replace(/[^A-Za-z0-9._\-\u4e00-\u9fa5]/g, '_').slice(-120) || 'upload';
    const target = path.join(dir, name);
    if (fs.existsSync(target) && url.searchParams.get('overwrite') !== '1') {
      throw new AppError('FNBOX_CONFLICT', '目标文件已存在', '确认覆盖时传入 overwrite=1');
    }
    const bytes = await rawToFile(req, target);
    audit(principal.username, 'file.upload', target, { bytes });
    ok(res, { path: target, name, size: bytes });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/files/content',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req, 3 * 1024 * 1024);
    if (String(b.confirm ?? '') !== 'YES') {
      throw new AppError('FNBOX_PRECONDITION', '保存文件需要确认词 YES', '确认覆盖当前文本后传入 confirm=YES');
    }
    const file = safePath(String(b.path ?? ''));
    const st = fs.statSync(file);
    if (!st.isFile()) throw new AppError('FNBOX_BAD_REQUEST', '只能保存已有文件', '选择文件后重试');
    const content = String(b.content ?? '');
    if (Buffer.byteLength(content, 'utf8') > 2 * 1024 * 1024) throw new AppError('FNBOX_BAD_REQUEST', '内容过大', '在线保存上限 2MB');
    fs.writeFileSync(file, content, { encoding: 'utf8', mode: 0o600 });
    audit(principal.username, 'file.content.save', file, { bytes: Buffer.byteLength(content, 'utf8') });
    ok(res, { path: file, size: Buffer.byteLength(content, 'utf8'), mtime: new Date().toISOString() });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/files/plan-copy',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const idem = String(req.headers['idempotency-key'] ?? '');
    const input: { kind: string; target: string; params: Record<string, unknown>; actor: string; idempotencyKey?: string } = {
      kind: 'files.copy',
      target: String(b.path ?? ''),
      params: b,
      actor: principal.username,
    };
    if (idem) input.idempotencyKey = idem;
    ok(res, await createPlan(input));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/files/plan-move',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const idem = String(req.headers['idempotency-key'] ?? '');
    const input: { kind: string; target: string; params: Record<string, unknown>; actor: string; idempotencyKey?: string } = {
      kind: 'files.move',
      target: String(b.path ?? ''),
      params: b,
      actor: principal.username,
    };
    if (idem) input.idempotencyKey = idem;
    ok(res, await createPlan(input));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/files/plan-delete',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const idem = String(req.headers['idempotency-key'] ?? '');
    const input: { kind: string; target: string; params: Record<string, unknown>; actor: string; idempotencyKey?: string } = {
      kind: 'files.delete',
      target: String(b.path ?? ''),
      params: b,
      actor: principal.username,
    };
    if (idem) input.idempotencyKey = idem;
    ok(res, await createPlan(input));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/files/download',
  handler: ({ res, url }) => {
    const raw = url.searchParams.get('path') ?? '';
    const file = safePath(raw);
    const st = fs.statSync(file);
    if (!st.isFile()) throw new AppError('FNBOX_BAD_REQUEST', '只能下载文件', '选择文件后重试');
    const base = path.basename(file);
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'content-length': st.size,
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(base)}`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    });
    fs.createReadStream(file).pipe(res);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/templates',
  handler: ({ res }) => {
    ok(res, listSiteTemplates());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/runtimes',
  handler: async ({ res }) => {
    ok(res, await listRuntimes());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/checks',
  admin: true,
  handler: async ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, await runChecks(principal.uid));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/checks/run',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    ok(res, await runChecks(principal.uid));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/access-map/ipdb/status',
  admin: true,
  handler: async ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, await getIpdbStatus());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/access-map/aggregates',
  admin: true,
  handler: async ({ res, url, principal }) => {
    requireAdmin(principal);
    const rangeValue = url.searchParams.get('range') ?? '24h';
    const range = (['24h', '7d', '30d'].includes(rangeValue) ? rangeValue : '24h') as '24h' | '7d' | '30d';
    const decisionValue = url.searchParams.get('decision') ?? 'all';
    const decision = (['all', 'allow', 'deny', 'unknown'].includes(decisionValue) ? decisionValue : 'all') as 'all' | 'allow' | 'deny' | 'unknown';
    const page = Number(url.searchParams.get('page') ?? '1');
    const pageSize = Number(url.searchParams.get('pageSize') ?? '20');
    const cityKey = url.searchParams.get('city') ?? undefined;
    const collected = await collectAccessMapRecords(principal.uid);
    const result = await aggregateAccessRecords(collected.records, { range, decision, page, pageSize, cityKey });
    ok(res, result);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/firewall/port-forwards',
  admin: true,
  handler: async ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, await getPortForwardSnapshot());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/plans',
  handler: ({ res }) => {
    ok(res, listPlans());
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/plans',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const planInput: { kind: string; target: string; params: Record<string, unknown>; actor: string; idempotencyKey?: string; mobile?: boolean } = {
      kind: String(b.kind ?? ''),
      target: String(b.target ?? ''),
      params: (b.params ?? {}) as Record<string, unknown>,
      actor: principal.username,
      mobile,
    };
    const idem = String(req.headers['idempotency-key'] ?? '');
    if (idem) planInput.idempotencyKey = idem;
    ok(res, await createPlan(planInput));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/plans/:id/cancel',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const id = String(params.id ?? '');
    const b = await readJsonBody(req);
    const plan = await cancelPlan(id, {
      actor: principal.username,
      expectedVersion: b.expectedVersion === undefined ? undefined : String(b.expectedVersion),
      reason: String(b.reason ?? ''),
    });
    ok(res, plan);
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/plans/:id/rollback-draft',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const id = String(params.id ?? '');
    const draft = buildPlanRollbackDraft(id);
    audit(principal.username, 'ai.rollback-draft', id, { kind: draft.kind, target: draft.target });
    ok(res, { generator: 'rule-engine', generatedAt: new Date().toISOString(), planId: id, draft });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/plans/:id/apply',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const id = String(params.id ?? '');
    const b = await readJsonBody(req);
    const applyInput: { actor: string; expectedVersion: string; confirm?: string } = {
      actor: principal.username,
      expectedVersion: String(b.expectedVersion ?? ''),
    };
    if (b.confirm !== undefined) applyInput.confirm = String(b.confirm);
    const beforeState = getPlan(id)?.state;
    try {
      const result = await applyPlan(id, applyInput);
      const state = String(result.state ?? 'applied');
      if (beforeState !== 'applied') {
        createNotification({
          level: state === 'applied' ? 'success' : 'warn',
          title: `计划${state === 'applied' ? '已执行' : '状态更新'}：${String(result.kind ?? id)}`,
          body: `目标 ${String(result.target ?? '')}；资源版本 ${String(result.resourceVersion ?? '')}`,
          source: 'plan',
          ref: id,
          data: { state, kind: result.kind, target: result.target },
          dedupKey: `plan-apply:${id}:${state}`,
          dedupWindowMs: 10 * 60 * 1000
        }, principal.username);
      }
      ok(res, result);
    } catch (error) {
      createNotification({
        level: 'bad',
        title: `计划执行失败：${id}`,
        body: error instanceof Error ? error.message : String(error),
        source: 'plan',
        ref: id,
        dedupKey: `plan-apply:${id}:failed`,
        dedupWindowMs: 10 * 60 * 1000
      }, principal.username);
      throw error;
    }
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/plans/:id',
  handler: ({ res, params }) => {
    ok(res, publicPlan(getPlan(String(params.id ?? ''))));
  },
});
// 静态契约保留旧正则形态：/^\/api\/v1\/plans\/[^/]+\/verify$/
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/plans/:id/verify',
  admin: true,
  handler: async ({ res, params, principal }) => {
    requireAdmin(principal);
    const id = String(params.id ?? '');
    ok(res, await verifyAppliedPlan(id));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/ai/tools',
  handler: ({ res }) => {
    ok(res, AI_TOOLS);
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/ai/ask',
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    const b = await readJsonBody(req);
    const question = String(b.question ?? '').trim();
    if (!question) throw new AppError('FNBOX_BAD_REQUEST', '问题为空', '输入一个具体问题');
    const caps = await probe();
    const summaryNow = summary();
    const [containerResult, alertResult, taskResult, backupResult, checkResult, siteResult, certificateResult] = await Promise.allSettled([
      caps.t3.ok ? docker.containers() : Promise.resolve([] as Array<Record<string, unknown>>),
      Promise.resolve(readJson<Array<Record<string, unknown>>>(dataPath('alerts.json'), [])),
      Promise.resolve(listTasks()),
      Promise.resolve(listBackups()),
      runChecks(principal.uid),
      caps.t3.ok ? openRestySnapshot(false) : Promise.resolve({ sites: [] }),
      Promise.resolve(managedCertificates()).catch(() => [] as Array<Record<string, unknown>>),
    ]);
    const evidence: Array<{ type: string; ref: string; excerpt: string }> = [
      { type: 'metric', ref: 'metrics/latest', excerpt: summaryNow ? `CPU ${summaryNow.cpu.toFixed(1)}%，内存 ${summaryNow.mem.toFixed(1)}%，温度 ${summaryNow.temp ?? '不可用'}` : '暂无指标' },
      { type: 'event', ref: 'capabilities', excerpt: `T1 ${caps.t1.ok ? '可用' : '受限'}，T2 ${caps.t2.ok ? '可用' : '受限'}，T3 ${caps.t3.ok ? '可用' : '受限'}，T4 ${caps.t4.ok ? '可用' : '受限'}` },
    ];
    if (containerResult.status === 'fulfilled' && Array.isArray(containerResult.value)) {
      const containers = containerResult.value as Array<Record<string, unknown>>;
      const running = containers.filter((c) => String(c.State ?? '').toLowerCase() === 'running').length;
      const stopped = containers.length - running;
      const abnormal = containers
        .filter((c) => ['exited', 'dead', 'restarting', 'paused'].includes(String(c.State ?? '').toLowerCase()) || /restarting|unhealthy/i.test(String(c.Status ?? '')))
        .slice(0, 8)
        .map((c) => `${String(Array.isArray(c.Names) ? c.Names[0] : c.Name ?? '容器').replace(/^\//, '')}(${String(c.State ?? c.Status ?? '未知')})`);
      evidence.push({ type: 'container', ref: 'docker/containers', excerpt: `共 ${containers.length} 个容器，运行 ${running}，停止/其他 ${stopped}；需关注：${abnormal.join('、') || '无'}` });
    }
    if (alertResult.status === 'fulfilled') {
      const openAlerts = alertResult.value.filter((a) => !['closed', 'resolved'].includes(String(a.status ?? '').toLowerCase()));
      evidence.push({ type: 'alert', ref: 'alerts.json', excerpt: `未关闭告警 ${openAlerts.length} 条；${openAlerts.slice(0, 5).map((a) => `${String(a.title ?? a.message ?? a.id ?? '告警')}(${String(a.level ?? a.severity ?? '未分级')})`).join('；') || '无'}` });
    }
    if (taskResult.status === 'fulfilled') {
      const tasks = taskResult.value as unknown as Array<Record<string, unknown>>;
      const failed = tasks.filter((t) => ['failed', 'error'].includes(String(t.lastStatus ?? t.status ?? '').toLowerCase()));
      evidence.push({ type: 'task', ref: 'tasks', excerpt: `计划任务 ${tasks.length} 个，失败/异常 ${failed.length} 个；${failed.slice(0, 5).map((t) => String(t.name ?? t.id ?? '任务')).join('、') || '无'}` });
    }
    if (backupResult.status === 'fulfilled') {
      const backups = backupResult.value as unknown as Array<Record<string, unknown>>;
      evidence.push({ type: 'backup', ref: 'backups', excerpt: `最近备份：${backups.slice(0, 3).map((b) => `${String(b.name ?? b.id ?? '备份')}@${String(b.at ?? b.createdAt ?? '')}`).join('；') || '暂无'}` });
    }
    if (checkResult.status === 'fulfilled') {
      const report = checkResult.value;
      const issues = report.checks.filter((c) => c.level === 'bad' || c.level === 'warn').slice(0, 6);
      evidence.push({ type: 'check', ref: 'checks', excerpt: `健康分 ${report.score}，覆盖率 ${report.coverage}%，bad ${report.summary.bad}，warn ${report.summary.warn}；优先项：${issues.map((c) => `${c.domain}:${c.title}`).join('；') || '无'}` });
    }
    const aiContext: AiToolContext = {
      actor: principal.username,
      uid: principal.uid,
      metrics: summaryNow,
      checks: checkResult.status === 'fulfilled' ? checkResult.value : null,
      containers: containerResult.status === 'fulfilled' ? containerResult.value as unknown[] : [],
      alerts: alertResult.status === 'fulfilled' ? alertResult.value : [],
      tasks: taskResult.status === 'fulfilled' ? taskResult.value as unknown[] : [],
      backups: backupResult.status === 'fulfilled' ? backupResult.value as unknown[] : [],
      sites: siteResult.status === 'fulfilled' ? siteResult.value : { sites: [] },
      certificates: certificateResult.status === 'fulfilled' ? certificateResult.value as unknown[] : [],
    };
    const toolDefinitions = listAiToolDefinitions();
    const r = await ask([{ role: 'user', content: question }], evidence, {
      tools: toolDefinitions,
      executeTool: (call) => executeAiToolCall(call, aiContext),
    });
    const sessions = readJson<Array<Record<string, unknown>>>(dataPath('ai-sessions.json'), []);
    const row = {
      id: `AI-${Date.now()}`,
      at: new Date().toISOString(),
      question,
      model: r.model,
      provider: r.provider,
      answer: r.answer,
      evidence: r.evidence,
      toolCalls: r.toolCalls ?? [],
      tools: AI_TOOLS.map((t) => ({ name: t.name, risk: t.risk })),
    };
    sessions.push(row);
    writeJson(dataPath('ai-sessions.json'), sessions.slice(-200));
    audit(principal.username, 'ai.ask', row.id, {
      model: r.model,
      toolCount: r.toolCalls?.length ?? 0,
      tools: (r.toolCalls ?? []).map((tool) => tool.name),
    });
    if ((req.headers.accept ?? '').includes('text/event-stream')) {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`event: evidence\ndata: ${JSON.stringify(r.evidence)}\n\n`);
      for (const toolCall of r.toolCalls ?? []) res.write(`event: tool\ndata: ${JSON.stringify(toolCall)}\n\n`);
      for (const part of r.answer.match(/.{1,120}/gs) ?? []) res.write(`event: delta\ndata: ${JSON.stringify(part)}\n\n`);
      res.write(`event: done\ndata: ${JSON.stringify({ id: row.id, model: r.model, provider: r.provider, toolCalls: r.toolCalls ?? [] })}\n\n`);
      res.end();
      return;
    }
    ok(res, row);
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/ai/plan-draft',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const question = String(b.question ?? '').trim();
    if (!question) throw new AppError('FNBOX_BAD_REQUEST', '问题为空', '输入需要预演的运维操作');
    const caps = await probe();
    const [containerResult, alertResult, taskResult, backupResult] = await Promise.allSettled([
      caps.t3.ok ? docker.containers() : Promise.resolve([] as Array<Record<string, unknown>>),
      Promise.resolve(readJson<Array<Record<string, unknown>>>(dataPath('alerts.json'), [])),
      Promise.resolve(listTasks()),
      Promise.resolve(listBackups()),
    ]);
    const draft = generateAiPlanDrafts({
      question,
      containers: containerResult.status === 'fulfilled' ? containerResult.value : [],
      alerts: alertResult.status === 'fulfilled' ? alertResult.value : [],
      tasks: taskResult.status === 'fulfilled' ? taskResult.value : [],
      backups: backupResult.status === 'fulfilled' ? backupResult.value : [],
    });
    audit(principal.username, 'ai.plan-draft', 'ai', {
      count: draft.drafts.length,
      kinds: draft.drafts.map((item) => item.kind),
    });
    ok(res, draft);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/dns',
  handler: ({ res }) => {
    ok(res, dnsAccounts());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/acme-account',
  handler: ({ res }) => {
    ok(res, acmeAccountStatus());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/cert/adopt',
  handler: ({ res }) => {
    ok(res, certAdoptStatus());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/settings',
  handler: ({ res }) => {
    ok(res, publicSettings());
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/settings/probe',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    clearCapabilityCache();
    ok(res, await probe());
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/settings/ai',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const provider = String(b.provider ?? 'none');
    if (!['none', 'local', 'openai-compatible'].includes(provider)) throw new AppError('FNBOX_BAD_REQUEST', 'AI Provider 不合法', '使用 none、local 或 openai-compatible');
    const fallback = (b.fallback ?? {}) as Record<string, unknown>;
    migrateAiCredentials(principal.username);
    const primaryApiKey = String(b.apiKey ?? '').trim().slice(0, 500);
    const fallbackApiKey = String(fallback.apiKey ?? '').trim().slice(0, 500);
    let credentialUpdates = 0;
    if (primaryApiKey) {
      upsertCredential({
        id: 'ai-primary',
        kind: 'ai-primary',
        label: String(b.name ?? '').trim().slice(0, 80) || 'AI 主模型',
        secret: primaryApiKey,
      }, principal.username);
      credentialUpdates += 1;
    }
    if (fallbackApiKey) {
      upsertCredential({
        id: 'ai-fallback',
        kind: 'ai-fallback',
        label: String(fallback.name ?? '').trim().slice(0, 80) || 'AI 备用模型',
        secret: fallbackApiKey,
      }, principal.username);
      credentialUpdates += 1;
    }
    saveAiSettings({
      enabled: b.enabled === true || b.enabled === 'true',
      provider: provider as 'none' | 'local' | 'openai-compatible',
      name: String(b.name ?? ''),
      baseUrl: String(b.baseUrl ?? ''),
      model: String(b.model ?? ''),
      apiKey: '',
      clearApiKeys: true,
      fallback: {
        enabled: fallback.enabled === true || fallback.enabled === 'true',
        name: String(fallback.name ?? ''),
        baseUrl: String(fallback.baseUrl ?? ''),
        model: String(fallback.model ?? ''),
        apiKey: '',
      },
    });
    audit(principal.username, 'settings.ai.update', 'ai', {
      provider,
      enabled: b.enabled === true || b.enabled === 'true',
      credentialUpdates,
    });
    ok(res, publicSettings());
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/settings/theme',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const saved = saveUiTheme(b.theme ?? b);
    audit(principal.username, 'settings.theme.update', 'settings', {
      preset: saved.uiTheme?.preset,
      mode: saved.uiTheme?.mode,
      density: saved.uiTheme?.density,
    });
    ok(res, saved);
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/settings/dashboard',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const saved = saveDashboardPrefs(b.dashboard ?? b);
    audit(principal.username, 'settings.dashboard.update', 'settings', {
      showGreeting: saved.dashboard.showGreeting,
      showWeather: saved.dashboard.showWeather,
    });
    ok(res, saved);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/session',
  handler: ({ req, res, principal }) => {
    const secure = requestIsSecure(req);
    const session = createSession(principal, req);
    ok(res, {
      principal,
      csrf: session.csrf,
      settings: publicSettings(),
      version: APP_VERSION,
    }, undefined, {
      'set-cookie': sessionCookie(session.token, session.csrf, secure),
    });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/session/revoke',
  csrf: true,
  handler: ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    const revoked = revokeSessions(principal.uid);
    ok(res, { revoked }, undefined, {
      'set-cookie': clearSessionCookie(requestIsSecure(req)),
    });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/nav',
  handler: ({ res }) => {
    ok(res, {
      groups: PAGE_GROUPS,
      pages: PAGE_DEFS.map(({ id, title, group, tabs }) => ({ id, title, group, tabs })),
    });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/openapi',
  handler: ({ res }) => {
    const file = readFileIf(path.join(APP_DEST, 'openapi.json')) ?? readFileIf(path.join(process.cwd(), 'openapi.json'));
    if (!file) throw new AppError('FNBOX_NOT_FOUND', 'OpenAPI 文档未随包提供', '重新安装完整 FPK');
    send(res, 200, JSON.parse(file));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/capabilities',
  handler: async ({ res, principal }) => {
    ok(res, await probe(principal.uid));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/t5/status',
  handler: ({ res, principal }) => {
    ok(res, t5Status(principal.uid));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/t5/system',
  handler: async ({ res, principal }) => {
    ok(res, await t5SystemInfo(principal.uid));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/t5/start',
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    const b = await readJsonBody(req);
    ok(res, await startAuthorization(principal.uid, String(b.endpoint ?? ''), Number(b.tier ?? 2)));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/t5/finish',
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    const b = await readJsonBody(req);
    ok(res, await finishAuthorization(principal.uid, String(b.state ?? ''), String(b.code ?? '')));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/t5/revoke',
  csrf: true,
  handler: ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    const removed = t5Revoke(principal.uid);
    clearCapabilityCache();
    audit(principal.username, 't5.revoke', principal.uid, { removed });
    ok(res, { removed });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/overview',
  handler: async ({ res, principal }) => {
    const caps = await probe(principal.uid);
    const sample = summary();
    const containers = caps.t3.ok ? await docker.containers().catch(() => [] as Array<Record<string, unknown>>) : [];
    const alertCount = readJson<Array<Record<string, unknown>>>(dataPath('alerts.json'), []).filter((a) => a.status !== 'closed').length;
    ok(res, {
      capabilities: caps,
      sample,
      containers: containers.length,
      alerts: alertCount,
      checks: null,
      version: APP_VERSION,
      timezone: process.env.TRIM_SYS_TIMEZONE ?? 'Asia/Shanghai',
    });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/metrics',
  handler: ({ res, url }) => {
    const range = url.searchParams.get('range') ?? '1h';
    ok(res, { range, samples: recent(range) });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/plans/kinds',
  handler: ({ res }) => {
    ok(res, planKinds());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/ssh/hosts',
  handler: ({ res }) => {
    ok(res, listSshHosts());
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/ssh/hosts',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, createSshHost(b, principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/ssh/hosts/:id/test',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    ok(res, await testSshHost(String(params.id ?? '')));
  },
});
routeRegistry.add({
  method: 'PUT',
  path: '/api/v1/ssh/hosts/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, updateSshHost(String(params.id ?? ''), b, principal.username));
  },
});
routeRegistry.add({
  method: 'DELETE',
  path: '/api/v1/ssh/hosts/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    deleteSshHost(String(params.id ?? ''), principal.username);
    ok(res, { deleted: true });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/notifications',
  handler: ({ res, url }) => {
    const limit = Number(url.searchParams.get('limit') ?? 50);
    ok(res, { items: listNotifications(limit), unread: unreadNotificationCount() });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/notifications',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, createNotification(b as unknown as Parameters<typeof createNotification>[0], principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/notifications/read',
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    const b = await readJsonBody(req);
    if (b.id) ok(res, markNotificationRead(String(b.id), principal.username));
    else ok(res, { updated: markAllNotificationsRead(principal.username) });
  },
});
routeRegistry.add({
  method: 'DELETE',
  path: '/api/v1/notifications/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    deleteNotification(String(params.id ?? ''), principal.username);
    ok(res, { ok: true });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/ai/sessions',
  handler: ({ res }) => {
    ok(res, readJson(dataPath('ai-sessions.json'), []).slice(-50).reverse());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/ai/sessions/:id',
  handler: ({ res, params }) => {
    const id = String(params.id ?? '');
    const rows = readJson<Array<Record<string, unknown>>>(dataPath('ai-sessions.json'), []);
    const found = rows.find((item) => String(item.id) === id);
    if (!found) throw new AppError('FNBOX_NOT_FOUND', '会话不存在', '检查 id 或刷新列表');
    ok(res, found);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/tasks',
  handler: ({ res }) => {
    ok(res, { tasks: listTasks(), runs: listRuns() });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/backups',
  handler: ({ res }) => {
    ok(res, { backups: listBackups(), verifications: readJson<Array<Record<string, unknown>>>(dataPath('verifications.json'), []) });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/tasks',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const idem = String(req.headers['idempotency-key'] ?? '');
    const planInput: { kind: string; target: string; params: Record<string, unknown>; actor: string; idempotencyKey?: string; mobile?: boolean } = {
      kind: 'task.create',
      target: String(b.name ?? ''),
      params: b as Record<string, unknown>,
      actor: principal.username,
      mobile,
    };
    if (idem) planInput.idempotencyKey = idem;
    ok(res, await createPlan(planInput));
  },
});
routeRegistry.add({
  method: 'PATCH',
  path: '/api/v1/tasks/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const idem = String(req.headers['idempotency-key'] ?? '');
    const planInput: { kind: string; target: string; params: Record<string, unknown>; actor: string; idempotencyKey?: string; mobile?: boolean } = {
      kind: 'task.update',
      target: String(params.id ?? ''),
      params: b as Record<string, unknown>,
      actor: principal.username,
      mobile,
    };
    if (idem) planInput.idempotencyKey = idem;
    ok(res, await createPlan(planInput));
  },
});
routeRegistry.add({
  method: 'DELETE',
  path: '/api/v1/tasks/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const idem = String(req.headers['idempotency-key'] ?? '');
    const planInput: { kind: string; target: string; params: Record<string, unknown>; actor: string; idempotencyKey?: string; mobile?: boolean } = {
      kind: 'task.delete',
      target: String(params.id ?? ''),
      params: {},
      actor: principal.username,
      mobile,
    };
    if (idem) planInput.idempotencyKey = idem;
    ok(res, await createPlan(planInput));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/tasks/:id/run',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const id = String(params.id ?? '');
    const task = listTasks().find((x) => x.id === id);
    if (!task) throw new AppError('FNBOX_NOT_FOUND', '任务不存在', '刷新任务列表后重试');
    ok(res, await runTask(task, principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/backups',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const idem = String(req.headers['idempotency-key'] ?? '');
    const planInput: { kind: string; target: string; params: Record<string, unknown>; actor: string; idempotencyKey?: string; mobile?: boolean } = {
      kind: 'backup.create',
      target: String(b.name ?? ''),
      params: { name: String(b.name ?? '') },
      actor: principal.username,
      mobile,
    };
    if (idem) planInput.idempotencyKey = idem;
    ok(res, await createPlan(planInput));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/backups/:id/verify',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const idem = String(req.headers['idempotency-key'] ?? '');
    const planInput: { kind: string; target: string; params: Record<string, unknown>; actor: string; idempotencyKey?: string; mobile?: boolean } = {
      kind: 'backup.verify',
      target: String(params.id ?? ''),
      params: {},
      actor: principal.username,
      mobile,
    };
    if (idem) planInput.idempotencyKey = idem;
    ok(res, await createPlan(planInput));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/guard',
  handler: ({ res }) => {
    ok(res, {
      entries: readJson<Array<Record<string, unknown>>>(dataPath('guard.json'), []),
      records: readJson<Array<Record<string, unknown>>>(dataPath('guard-records.json'), []),
    });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/guard',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const value = String(b.value ?? '').trim().slice(0, 300);
    const type = String(b.type ?? 'IP').toUpperCase() === 'UA' ? 'UA' : 'IP';
    const reason = String(b.reason ?? '').trim().slice(0, 200);
    const expiresAt = String(b.expiresAt ?? '').trim();
    if (!value) throw new AppError('FNBOX_BAD_REQUEST', '防护值不能为空', '输入 IP、CIDR 或 User-Agent 关键字');
    if (type === 'IP' && !/^(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?$|^[0-9a-fA-F:]+(?:\/\d{1,3})?$/.test(value)) {
      throw new AppError('FNBOX_BAD_REQUEST', 'IP 或 CIDR 格式不正确', '例如 192.168.1.10、10.0.0.0/24 或 IPv6 地址');
    }
    if (type === 'UA' && value.length < 2) throw new AppError('FNBOX_BAD_REQUEST', 'UA 关键字过短', '至少输入 2 个字符');
    if (expiresAt && Number.isNaN(Date.parse(expiresAt))) throw new AppError('FNBOX_BAD_REQUEST', '到期时间格式不正确', '使用 ISO 时间或留空表示长期有效');
    const plan = await createPlan({ kind: 'guard.add', target: value, params: { type, reason, expiresAt }, actor: principal.username, mobile });
    ok(res, await applyPlan(plan.id, { actor: principal.username, expectedVersion: plan.resourceVersion }));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/guard/remove',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
    const value = String(b.value ?? '').trim().slice(0, 300);
    if (!value) throw new AppError('FNBOX_BAD_REQUEST', '缺少待移除的防护值', '从名单中选择一条记录');
    const plan = await createPlan({ kind: 'guard.remove', target: value, params: {}, actor: principal.username, mobile });
    ok(res, await applyPlan(plan.id, { actor: principal.username, expectedVersion: plan.resourceVersion }));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/appstore/sources',
  handler: ({ res }) => {
    ok(res, { sources: readSources() });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/appstore/sources',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, { sources: addSource(String(b.repo ?? ''), principal.username) });
  },
});
routeRegistry.add({
  method: 'DELETE',
  path: '/api/v1/appstore/sources',
  admin: true,
  csrf: true,
  handler: ({ req, res, url, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const id = String(url.searchParams.get('id') ?? '');
    if (!id) throw new AppError('FNBOX_BAD_REQUEST', '缺少源 ID', '从已添加的源中选择');
    ok(res, { sources: removeSource(id, principal.username) });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/appstore/fnpack-sources',
  handler: ({ res }) => {
    ok(res, { sources: fnpackSourceHealth() });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/appstore/fnpack-sources/:id/cache',
  handler: ({ res, params }) => {
    const id = String(params.id ?? '');
    const cache = readFnpackCache(id);
    if (!cache) throw new AppError('FNBOX_NOT_FOUND', '源缓存不存在', '先同步 fnpack.json');
    ok(res, { cache });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/appstore/fnpack-sources',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, { sources: await createFnpackSource(b, principal.username) });
  },
});
routeRegistry.add({
  method: 'PATCH',
  path: '/api/v1/appstore/fnpack-sources/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const id = decodeURIComponent(String(params.id ?? ''));
    ok(res, { sources: await updateFnpackSource(id, b, principal.username) });
  },
});
routeRegistry.add({
  method: 'DELETE',
  path: '/api/v1/appstore/fnpack-sources/:id',
  admin: true,
  csrf: true,
  handler: ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const id = decodeURIComponent(String(params.id ?? ''));
    ok(res, { sources: deleteFnpackSource(id, principal.username) });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/appstore/fnpack-sources/:id/sync',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const id = decodeURIComponent(String(params.id ?? ''));
    ok(res, await syncFnpackSource(id, principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/appstore/fnpack-install/preview',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await previewFnpackInstall(principal.uid, b));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/appstore/fnpack-install/apply',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await applyFnpackInstall(principal.uid, b, principal.username));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/backups',
  handler: ({ res, url }) => {
    ok(res, listSiteBackups(String(url.searchParams.get('file') ?? '')));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/sites/backups',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    if (String(b.action ?? 'backup') === 'restore') ok(res, await restoreSiteBackup(String(b.id ?? ''), principal.username, String(b.confirm ?? '')));
    else ok(res, await backupSite(String(b.file ?? ''), principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/sites/install',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    if (String(b.confirm ?? '') !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '安装引擎需要确认词 APPLY', '确认后传入 confirm=APPLY');
    ok(res, await installOpenResty(principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/sites/templates',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    if (String(b.action ?? 'save') === 'delete') ok(res, deleteSiteTemplate(String(b.id ?? ''), principal.username, String(b.confirm ?? '')));
    else ok(res, saveSiteTemplate({
      id: String(b.id ?? ''),
      name: String(b.name ?? ''),
      type: String(b.type ?? ''),
      summary: String(b.summary ?? ''),
      config: String(b.config ?? ''),
      files: (b.files as Record<string, string> | undefined) ?? {},
      vars: b.vars,
      zipBase64: String(b.zipBase64 ?? ''),
    }, principal.username, String(b.confirm ?? '')));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/sites/runtime',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    if (String(b.action ?? 'create') === 'create') {
      ok(res, await createRuntime({
        kind: String(b.kind ?? ''),
        name: String(b.name ?? ''),
        image: String(b.image ?? ''),
        port: Number(b.port ?? 0),
        containerPort: Number(b.containerPort ?? 0),
        env: String(b.env ?? ''),
        command: String(b.command ?? ''),
        memoryMb: Number(b.memoryMb ?? 0),
        cpus: Number(b.cpus ?? 0),
      }, principal.username, String(b.confirm ?? '')));
    } else {
      ok(res, await runtimeAction(String(b.action ?? ''), String(b.id ?? ''), principal.username, {
        extension: String(b.extension ?? ''),
        source: String(b.source ?? 'builtin'),
        confirm: String(b.confirm ?? ''),
      }));
    }
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/sites/inventory/import',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    if (b.confirm !== 'APPLY') throw new AppError('FNBOX_BAD_REQUEST', '需要 APPLY 确认', '导入登记只写 fnbox 数据，不修改站点配置');
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const snapshot = await openRestySnapshot(true);
    ok(res, await importSiteInventory(Array.isArray(b.files) ? b.files.map(String) : [], snapshot, principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/sites/action',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const action = String(b.action ?? '') as SiteAction;
    if (!['test', 'reload', 'restart', 'start', 'stop', 'save', 'delete', 'enable', 'disable', 'meta', 'access', 'access-get', 'access-clear', 'default-set', 'default-get', 'pages-get', 'pages-set', 'logs-clear'].includes(action)) {
      throw new AppError('FNBOX_BAD_REQUEST', '未知站点动作', '使用 test/reload/restart/start/stop/save/delete/enable/disable/meta/logs-clear');
    }
    const input: SiteActionInput = {};
    if (b.confirm !== undefined) input.confirm = String(b.confirm);
    if (b.file !== undefined) input.file = String(b.file);
    if (b.content !== undefined) input.content = String(b.content);
    if (b.enabled !== undefined) input.enabled = b.enabled !== false;
    if (b.group !== undefined) input.group = String(b.group);
    if (b.note !== undefined) input.note = String(b.note);
    if (b.force !== undefined) input.force = b.force === true || b.force === 'YES';
    if (b.deleteBackups !== undefined) input.deleteBackups = b.deleteBackups === true || b.deleteBackups === 'YES';
    if (b.indexHtml !== undefined) input.indexHtml = String(b.indexHtml);
    if (b.notFoundHtml !== undefined) input.notFoundHtml = String(b.notFoundHtml);
    if (b.username !== undefined) input.username = String(b.username);
    if (b.password !== undefined) input.password = String(b.password);
    if (b.logPath !== undefined) input.logPath = String(b.logPath);
    ok(res, await siteAction(action, input, principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/sites/batch',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await siteBatch(String(b.action ?? '') as 'enable' | 'disable' | 'delete', Array.isArray(b.files) ? b.files.map(String) : [], principal.username, String(b.confirm ?? '')));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/sites/batch-cert',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await batchApplyCert(Array.isArray(b.files) ? b.files.map(String) : [], String(b.domain ?? ''), principal.username, String(b.confirm ?? '')));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/sites/acme-account',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const action = String(b.action ?? 'create');
    if (action === 'create') {
      ok(res, await createAcmeAccount({ email: String(b.email ?? ''), ca: String(b.ca ?? 'letsencrypt'), force: b.force === true || b.force === 'YES', confirm: String(b.confirm ?? '') }, principal.username));
    } else if (action === 'update') {
      ok(res, await updateAcmeAccountEmail(String(b.email ?? ''), principal.username, String(b.confirm ?? '')));
    } else if (action === 'delete') {
      ok(res, deleteAcmeAccount(principal.username, String(b.confirm ?? '')));
    } else {
      throw new AppError('FNBOX_BAD_REQUEST', '未知 ACME 账户动作', '使用 create/update/delete');
    }
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/sites/dns',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, dnsSave({
      action: String(b.action ?? 'create'),
      id: String(b.id ?? ''),
      name: String(b.name ?? ''),
      zone: String(b.zone ?? ''),
      accessKeyId: String(b.accessKeyId ?? ''),
      accessKeySecret: String(b.accessKeySecret ?? ''),
      enabled: b.enabled !== false,
      confirm: String(b.confirm ?? ''),
    }, principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/sites/cert',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const action = String(b.action ?? '');
    const common = { domain: String(b.domain ?? ''), altNames: String(b.altNames ?? ''), site: String(b.site ?? '') };
    if (action === 'adopt') {
      if (String(b.confirm ?? '') !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '接管现有证书需要确认词 APPLY', '确认后传入 confirm=APPLY');
      ok(res, startCertAdopt(principal.username));
    } else if (action === 'upload') {
      ok(res, await certUpload({ ...common, cert: String(b.cert ?? ''), key: String(b.key ?? '') }, principal.username));
    } else if (action === 'selfsign') {
      ok(res, await certSelfSign({ ...common, days: Number(b.days ?? 365) }, principal.username));
    } else if (action === 'issue') {
      ok(res, await certIssue({ ...common, accountId: String(b.accountId ?? '') }, principal.username));
    } else if (action === 'delete') {
      ok(res, await certDelete({ domain: common.domain, force: b.force === true || b.force === 'YES', confirm: String(b.confirm ?? '') }, principal.username));
    } else if (action === 'update') {
      const u: { domain: string; note?: string; autoRenew?: boolean } = { domain: common.domain };
      if (b.note !== undefined) u.note = String(b.note);
      if (b.autoRenew !== undefined) u.autoRenew = b.autoRenew === true;
      ok(res, certUpdate(u));
    } else {
      throw new AppError('FNBOX_BAD_REQUEST', '未知证书动作', '使用 upload/selfsign/issue/delete');
    }
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/changes',
  admin: true,
  handler: ({ res, url, principal }) => {
    requireAdmin(principal);
    ok(res, listSiteChanges(
      String(url.searchParams.get('file') ?? ''),
      String(url.searchParams.get('domain') ?? ''),
      Number(url.searchParams.get('limit') ?? 100),
    ));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/restic/repos',
  admin: true,
  handler: ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, { repos: listResticRepos() });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/restic/jobs',
  admin: true,
  handler: ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, { jobs: listResticJobs() });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/restic/runs',
  admin: true,
  handler: ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, { runs: listResticRuns() });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/restic/restores',
  admin: true,
  handler: ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, { restores: listResticRestores() });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/restic/backrest',
  admin: true,
  handler: async ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, await detectBackrest());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/restic/status',
  admin: true,
  handler: async ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, {
      runtime: await getResticRuntime(),
      repos: listResticRepos(),
      jobs: listResticJobs(),
      runs: listResticRuns(),
      restores: listResticRestores()
    });
  },
});
// 静态契约保留旧变量名：resticSnapshotsMatch
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/restic/repos/:id/snapshots',
  handler: async ({ res, params }) => {
    const repoId = String(params.id ?? '');
    ok(res, { snapshots: await listResticSnapshots(repoId) });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/restic/repos/:id/snapshots/:snapshot/tree',
  admin: true,
  handler: async ({ res, url, params, principal }) => {
    requireAdmin(principal);
    const subPath = url.searchParams.get('path') ?? '';
    ok(res, {
      nodes: await listResticSnapshotTree(
        String(params.id ?? ''),
        String(params.snapshot ?? ''),
        subPath
      )
    });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/restic/repos',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, { repo: createResticRepo(b as unknown as Parameters<typeof createResticRepo>[0], principal.username) });
  },
});
routeRegistry.add({
  method: 'PATCH',
  path: '/api/v1/restic/repos/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, { repo: updateResticRepo(String(params.id ?? ''), b as unknown as Parameters<typeof updateResticRepo>[1], principal.username) });
  },
});
routeRegistry.add({
  method: 'DELETE',
  path: '/api/v1/restic/repos/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    ok(res, deleteResticRepo(String(params.id ?? ''), principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/restic/repos/:id/init',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    ok(res, { repo: await initResticRepo(String(params.id ?? ''), principal.username) });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/restic/repos/:id/test',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    ok(res, { repo: await testResticRepo(String(params.id ?? ''), principal.username) });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/restic/repos/:id/unlock',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    ok(res, await unlockResticRepo(String(params.id ?? ''), principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/restic/jobs',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, { job: createResticJob(b as unknown as Parameters<typeof createResticJob>[0], principal.username) });
  },
});
routeRegistry.add({
  method: 'PATCH',
  path: '/api/v1/restic/jobs/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, { job: updateResticJob(String(params.id ?? ''), b as unknown as Parameters<typeof updateResticJob>[1], principal.username) });
  },
});
routeRegistry.add({
  method: 'DELETE',
  path: '/api/v1/restic/jobs/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    ok(res, deleteResticJob(String(params.id ?? ''), principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/restic/jobs/:id/dry-run',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    ok(res, await dryRunResticBackup(String(params.id ?? ''), principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/restic/jobs/:id/run',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    ok(res, await runResticBackup(String(params.id ?? ''), principal.username));
  },
});
routeRegistry.add({
  method: 'DELETE',
  path: '/api/v1/restic/repos/:id/snapshots/:snapshot',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
    ok(res, await deleteResticSnapshot(String(params.id ?? ''), String(params.snapshot ?? ''), String(b.confirm ?? ''), principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/restic/restore',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await restoreResticSnapshot(b as unknown as Parameters<typeof restoreResticSnapshot>[0], principal.username));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/media-library/stack-guides',
  admin: true,
  handler: ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, { guides: getMediaStackGuides() });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/media-library/plans',
  admin: true,
  handler: ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, { plans: listMediaPlans() });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/media-library/config',
  admin: true,
  handler: ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, { config: toPublicMediaConfig(getMediaLibraryConfig()) });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/media-library/status',
  admin: true,
  handler: async ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, await getMediaLibrarySnapshot());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/media-library/stack-inspection',
  admin: true,
  handler: async ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, await getMediaStackInspection());
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/media-library/config/reveal',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, revealMediaLibraryApiKey(String(b.kind ?? ''), principal.username));
  },
});
routeRegistry.add({
  method: 'PUT',
  path: '/api/v1/media-library/config',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, { config: saveMediaLibraryConfig(b.config ?? b, principal.username) });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/media-library/scan',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await scanMediaLibrary(b));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/media-library/compose/preview',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await previewMediaCompose(b));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/media-library/plans',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, {
      plan: createMediaPlan({
        kind: String(b.kind ?? ''),
        params: (b.params ?? {}) as Record<string, unknown>,
        actor: principal.username,
      }),
    });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/media-library/plans/:id/apply',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, {
      plan: await applyMediaPlan(String(params.id ?? ''), {
        actor: principal.username,
        uid: principal.uid,
        expectedVersion: String(b.expectedVersion ?? ''),
        confirm: String(b.confirm ?? ''),
      }),
    });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/dashboard/live',
  handler: async ({ res }) => {
    ok(res, await getDashboardLive());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/logs/search',
  handler: ({ res, url, principal }) => {
    const source = url.searchParams.get('source') ?? 'events';
    if (!['events', 'audit', 'changes'].includes(source)) {
      throw new AppError('FNBOX_BAD_REQUEST', '未知日志来源', 'source=events|audit|changes');
    }
    if (source !== 'events') requireAdmin(principal);

    const qRaw = url.searchParams.get('q') ?? '';
    if (qRaw.length > 200) {
      throw new AppError('FNBOX_BAD_REQUEST', '搜索关键字过长', 'q 最多 200 个字符');
    }
    const q = qRaw.toLowerCase();

    const limitRaw = url.searchParams.get('limit');
    let limit = 200;
    if (limitRaw !== null) {
      if (!/^\d{1,3}$/.test(limitRaw)) {
        throw new AppError('FNBOX_BAD_REQUEST', '日志条数上限无效', 'limit 必须是 1-200 的整数');
      }
      limit = Number(limitRaw);
      if (limit < 1 || limit > 200) {
        throw new AppError('FNBOX_BAD_REQUEST', '日志条数上限超出范围', 'limit 必须在 1-200 之间');
      }
    }

    const from = url.searchParams.get('from') ?? '';
    const to = url.searchParams.get('to') ?? '';
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    for (const [label, value] of [['from', from], ['to', to]] as const) {
      if (value && (!datePattern.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)))) {
        throw new AppError('FNBOX_BAD_REQUEST', '日志日期范围无效', `${label} 必须是 YYYY-MM-DD`);
      }
    }
    if (from && to && from > to) {
      throw new AppError('FNBOX_BAD_REQUEST', '日志开始日期不能晚于结束日期', 'from <= to');
    }

    const files = listJsonlFiles(source);
    const rows = files.flatMap((f) => readJsonl<Record<string, unknown>>(dataPath(source, f), limit))
      .filter((x) => {
        if (q && !JSON.stringify(x).toLowerCase().includes(q)) return false;
        const day = String(x.ts ?? x.time ?? x.at ?? x.timestamp ?? '').slice(0, 10);
        if (from && day < from) return false;
        if (to && day > to) return false;
        return true;
      });
    ok(res, rows.slice(-limit).reverse());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/monitor/system',
  handler: async ({ res }) => {
    // 高频只读轮询不写业务审计；访问日志已记录请求，电源/重启/关机不在本路由暴露。
    const snapshot = await collectSystemMonitor({
      cpu: t2Cpu,
      memory: t2Memory,
      load: t2Load,
      uptime: t2Uptime,
      temp: t2Temp,
      disks: t2Disk,
      blockDevices: t2BlockDevices,
      nets: t2Net,
      processes: () => t2Processes(15),
      ports: t2ListeningPorts,
      routes: t2Routes,
      dns: t2Dns,
    });
    ok(res, snapshot);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/network/overview',
  handler: async ({ res }) => {
    // 高频只读网络概览不写业务审计；接口、端口、路由和 DNS 采集失败时逐来源降级。
    const snapshot = await collectNetworkOverview({
      interfaces: t2NetworkInterfaces,
      traffic: t2Net,
      ports: t2ListeningPorts,
      routes: t2Routes,
      dns: t2Dns,
    });
    ok(res, snapshot);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/databases',
  handler: async ({ res }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    ok(res, await listDatabaseInstances());
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/databases/:id/query',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const b = await readJsonBody(req);
    ok(res, await executeDatabaseQuery(String(params.id ?? ''), b, principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/docker/volumes',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const name = String(b.name ?? '').trim();
    const driver = String(b.driver ?? 'local').trim() || 'local';
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name)) throw new AppError('FNBOX_BAD_REQUEST', '卷名称不合法', '字母、数字、点、下划线、短横线，长度 1-128');
    if (!/^[a-zA-Z0-9_.-]{1,32}$/.test(driver)) throw new AppError('FNBOX_BAD_REQUEST', '卷驱动不合法', '通常使用 local');
    if (String(b.confirm ?? '') !== 'YES') throw new AppError('FNBOX_PRECONDITION', '创建数据卷需要确认词 YES', '确认卷名称和驱动后传入 confirm=YES');
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    try {
      const result = await docker.createVolume(name, driver);
      audit(principal.username, 'docker.volume.create', name, { driver, ok: true });
      ok(res, result);
    } catch (error) {
      audit(principal.username, 'docker.volume.create', name, { driver, ok: false, error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/docker/volumes/:name/delete',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const name = String(params.name ?? '');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name)) throw new AppError('FNBOX_BAD_REQUEST', '卷名称不合法', '从卷列表选择要删除的卷');
    const b = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
    if (String(b.confirm ?? '') !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '删除数据卷需要确认词 APPLY', '确认卷内数据不可恢复后传入 confirm=APPLY');
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const force = b.force !== false;
    try {
      const result = await docker.removeVolume(name, force);
      audit(principal.username, 'docker.volume.delete', name, { force, ok: true });
      ok(res, { name, removed: true, force, result });
    } catch (error) {
      audit(principal.username, 'docker.volume.delete', name, { force, ok: false, error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/firewall',
  admin: true,
  handler: async ({ res, url, principal }) => {
    requireAdmin(principal);
    const hostId = String(url.searchParams.get('hostId') ?? '').trim();
    if (!hostId) throw new AppError('FNBOX_BAD_REQUEST', '缺少 SSH 主机', '选择已配置的宿主 SSH 主机');
    ok(res, await detectFirewall(hostId));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/firewall/fnos',
  admin: true,
  handler: async ({ res, url, principal }) => {
    requireAdmin(principal);
    const hostId = String(url.searchParams.get('hostId') ?? '').trim() || undefined;
    ok(res, await getFnosFirewallSnapshot(principal.uid, hostId));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/firewall/ipblocker',
  admin: true,
  handler: async ({ res, url, principal }) => {
    requireAdmin(principal);
    ok(res, await getFnosIpBlockerSnapshot(principal.uid, url.searchParams.get('hostId') ?? undefined));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/firewall/rules',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await addFirewallRule(b, principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/firewall/rules/delete',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await deleteFirewallRule(b, principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/firewall/fnos/ssh-probe',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const hostId = String(b.hostId ?? '').trim();
    if (!hostId) throw new AppError('FNBOX_BAD_REQUEST', '请选择特权 SSH 主机');
    ok(res, await probeFnosSecurityViaSsh(hostId, principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/firewall/fnos/enable',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await setFnosFirewallEnabled(principal.uid, Boolean(b.enable), principal.username, b.confirm, b.hostId ? String(b.hostId) : undefined));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/firewall/fnos/rules',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const text = (value: unknown): string => value === undefined || value === null ? '' : String(value);
    ok(res, await addFnosFirewallRule(principal.uid, {
      profile: text(b.profile),
      ifname: text(b.ifname),
      direction: Number(b.direction) as 0 | 1,
      protocol: Number(b.protocol) as 0 | 1 | 2 | 3 | 4,
      action: Boolean(b.action),
      sourceType: Number(b.sourceType ?? 0) as 0 | 1 | 2,
      source: text(b.source),
      cidr: text(b.cidr),
      country: text(b.country),
      ports: Array.isArray(b.ports) ? b.ports.map(Number) : [],
      portFrom: b.portFrom === undefined ? undefined : Number(b.portFrom),
      portTo: b.portTo === undefined ? undefined : Number(b.portTo),
      memo: text(b.memo),
      enable: b.enable === undefined ? true : Boolean(b.enable),
    }, principal.username, b.hostId ? String(b.hostId) : undefined, b.confirm));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/firewall/ipblocker/deny/delete',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const ips = validateIpList(b.ips);
    ok(res, await deleteFnosDenyIps(principal.uid, ips, principal.username, b.hostId ? String(b.hostId) : undefined, b.confirm));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/firewall/ipblocker/allow/delete',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const ips = validateIpList(b.ips);
    ok(res, await deleteFnosAllowIps(principal.uid, ips, principal.username, b.hostId ? String(b.hostId) : undefined, b.confirm));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/firewall/ipblocker/deny/add',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const ips = validateIpList(b.ips);
    const banPeriod = Number(b.banPeriod ?? 0);
    ok(res, await addFnosDenyIps(principal.uid, ips, banPeriod, principal.username, b.hostId ? String(b.hostId) : undefined, b.confirm));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/firewall/ipblocker/allow/add',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const ips = validateIpList(b.ips);
    ok(res, await addFnosAllowIps(principal.uid, ips, principal.username, b.hostId ? String(b.hostId) : undefined, b.confirm));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/firewall/ipblocker/auto-rule',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await saveFnosAutoBlockRule(principal.uid, {
      enable: b.enable === undefined ? undefined : Boolean(b.enable),
      time: b.time === undefined ? undefined : Number(b.time),
      failedCount: b.failedCount === undefined ? undefined : Number(b.failedCount),
      banPeriod: b.banPeriod === undefined ? undefined : Number(b.banPeriod),
    }, principal.username, b.hostId ? String(b.hostId) : undefined, b.confirm));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/docker/overview',
  handler: async ({ res }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    ok(res, await getDockerOverview());
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/data',
  handler: async ({ res, url }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    ok(res, await openRestySnapshot(url.searchParams.get('refresh') === '1'));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/inventory',
  handler: async ({ res, url }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const snapshot = await openRestySnapshot(url.searchParams.get('refresh') === '1');
    ok(res, buildSiteInventory(snapshot));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/access-map',
  admin: true,
  handler: async ({ res, url, principal }) => {
    requireAdmin(principal);
    ok(res, await getAccessMap(principal.uid, url.searchParams));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/access-map/ipdb/import',
  admin: true,
  csrf: true,
  handler: async ({ req, res, url, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const requestedVersion = Number(url.searchParams.get('version') ?? '0');
    const expectedVersion = requestedVersion === 4 || requestedVersion === 6 ? requestedVersion : undefined;
    const ipdbDir = path.join(DATA_DIR, 'ipdb');
    fs.mkdirSync(ipdbDir, { recursive: true, mode: 0o700 });
    const uploadPath = path.join(ipdbDir, `upload-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.xdb`);
    const bytes = await rawToFile(req, uploadPath);
    if (bytes < 256) throw new AppError('FNBOX_BAD_REQUEST', 'xdb 文件过小', '选择有效的 ip2region xdb 文件');
    try {
      const buffer = fs.readFileSync(uploadPath);
      const status = await importIpdbFile(buffer, expectedVersion);
      const loaded = status.files.filter((file) => file.loaded);
      audit(principal.username, 'access.ipdb.import', 'ipdb', { bytes, version: expectedVersion ?? 'auto', loaded: loaded.map((file) => file.name), mode: status.mode });
      ok(res, { status, bytes });
    } finally {
      try { fs.unlinkSync(uploadPath); } catch { /* 上传临时文件已清理 */ }
    }
  },
});
routeRegistry.add({
  method: 'PATCH',
  path: '/api/v1/access-map/ipdb/settings',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const settings = saveIpdbSettings({
      v4Url: String(b.v4Url ?? ''),
      v4Sha256: String(b.v4Sha256 ?? ''),
      v6Url: String(b.v6Url ?? ''),
      v6Sha256: String(b.v6Sha256 ?? ''),
    });
    audit(principal.username, 'access.ipdb.settings', 'ipdb', { v4Url: settings.v4Url, v6Url: settings.v6Url, updatedAt: settings.updatedAt });
    ok(res, { settings });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/access-map/ipdb/update',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const requestedVersion = Number(b.version ?? 0);
    const version = requestedVersion === 4 || requestedVersion === 6 ? requestedVersion : undefined;
    const results = await updateIpdbFromSettings(version);
    audit(principal.username, 'access.ipdb.update', 'ipdb', { results: results.map((item) => ({ version: item.version, bytes: item.bytes, sha256: item.sha256 })) });
    ok(res, { results });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/docker/registry',
  handler: async ({ res, url, principal }) => {
    const q = String(url.searchParams.get('q') ?? '').trim();
    if (!q) throw new AppError('FNBOX_BAD_REQUEST', '缺少搜索关键词', '输入镜像名后重试');
    const limit = Number(url.searchParams.get('limit') ?? 12) || 12;
    const t5 = t5Status(principal.uid);
    if (t5.authorized && t5.scopes.includes('trim.docker.all')) {
      try {
        const r = await nativeExecute(principal.uid, 'docker.registry.repos', { fields: { key: q, page: 1, pageSize: limit } }, principal.username);
        const list = ((r.result ?? {}) as { summaries?: Array<Record<string, unknown>> }).summaries ?? [];
        if (list.length) {
          ok(res, { q, items: list.map((x) => ({
            name: String(x.id ?? x.name ?? ''),
            description: String(x.short_description ?? ''),
            stars: Number(x.star_count ?? x.stars ?? 0) || 0,
            pulls: Number(x.pull_count ?? x.pulls ?? 0) || 0,
            official: String((x.publisher as { name?: string } | undefined)?.name ?? '') === 'library' || x.is_official === true,
            owner: String((x.publisher as { name?: string } | undefined)?.name ?? x.namespace ?? 'library'),
            kind: 'registry'
          })) });
          return;
        }
      } catch { /* 官方仓库检索不可用时回退公共 Hub */ }
    }
    const records = await docker.registrySearch(q, limit);
    ok(res, {
      q,
      items: records.map((x) => ({
        name: String(x.name ?? ''),
        description: String(x.description ?? ''),
        stars: Number(x.stars ?? 0),
        pulls: Number(x.pulls ?? 0),
        official: Boolean(x.official),
        owner: String(x.owner ?? 'library'),
        kind: String(x.kind ?? 'registry')
      }))
    });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/certs',
  handler: async ({ res }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    ok(res, { certificates: await managedCertificates(), dnsAccounts: dnsAccounts() });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/cert/download',
  admin: true,
  handler: async ({ res, url, principal }) => {
    requireAdmin(principal);
    const domain = String(url.searchParams.get('domain') ?? '');
    const pem = certPem(domain);
    audit(principal.username, 'cert.download', domain, {
      certBytes: pem.cert.length,
      keyBytes: pem.key.length,
      hasPrivateKey: true,
    });
    res.writeHead(200, {
      'content-type': 'application/x-pem-file; charset=utf-8',
      'content-disposition': `attachment; filename="${domain}.pem"`,
      'cache-control': 'no-store',
    });
    res.end(`${pem.cert.trim()}\n\n${pem.key.trim()}\n`);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/config/credentials',
  admin: true,
  handler: ({ res, principal }) => {
    requireAdmin(principal);
    ok(res, listCredentials());
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/config/credentials',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, upsertCredential(b as unknown as Parameters<typeof upsertCredential>[0], principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/config/credentials/migrate-ai',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    ok(res, migrateAiCredentials(principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/config/credentials/:id/reveal',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    ok(res, revealCredential(String(params.id ?? ''), principal.username));
  },
});
routeRegistry.add({
  method: 'DELETE',
  path: '/api/v1/config/credentials/:id',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    ok(res, deleteCredential(String(params.id ?? ''), principal.username));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/diagnostics',
  handler: async ({ res, principal }) => {
    const caps = await probe();
    const r = await runChecks();
    const settings = publicSettings();
    ok(res, {
      version: APP_VERSION,
      appDest: APP_DEST,
      dataDir: DATA_DIR,
      language: LANGUAGE,
      capabilities: caps,
      checks: { score: r.score, summary: r.summary },
      recentErrors: recentErrorSummary(principal),
      settings
    });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/reports/run',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const r = await runChecks();
    const title = `巡检报告 ${new Date().toISOString().slice(0, 10)}`;
    const list = readJson<Array<Record<string, unknown>>>(dataPath('reports.json'), []);
    const report = {
      id: `RPT-${Date.now()}`,
      title,
      at: new Date().toISOString(),
      score: r.score,
      summary: r.summary,
      markdown: `# ${title}\n\n分数 ${r.score}\n\n${Object.entries(r.summary).map(([k, v]) => `- ${k}: ${v}`).join('\n')}\n`,
    };
    list.push(report);
    writeJson(dataPath('reports.json'), list.slice(-200));
    audit(principal.username, 'report.create', report.id, { score: r.score });
    ok(res, report);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/diagnostics/export',
  handler: async ({ res, principal }) => {
    const caps = await probe();
    const r = await runChecks();
    const data = {
      version: APP_VERSION,
      appDest: APP_DEST,
      dataDir: DATA_DIR,
      language: LANGUAGE,
      capabilities: caps,
      checks: { score: r.score, coverage: r.coverage, summary: r.summary },
      recentErrors: recentErrorSummary(principal),
      settings: publicSettings(),
      generatedAt: new Date().toISOString()
    };
    send(res, 200, { ok: true, data }, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': 'attachment; filename="fnbox-diagnostics.json"'
    });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/audit/copy',
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    const body = await readJsonBody(req);
    ok(res, recordClipboardCopy(body as Parameters<typeof recordClipboardCopy>[0], principal.username, principal.isAdmin));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/audit/export',
  admin: true,
  handler: ({ res, principal }) => {
    requireAdmin(principal);
    const rows = listJsonlFiles('audit').flatMap((f) => readJsonl<Record<string, unknown>>(dataPath('audit', f), 500));
    audit(principal.username, 'audit.export', 'audit', { count: rows.length }, { uid: principal.uid, source: principal.source });
    ok(res, rows);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/audit/verify',
  admin: true,
  handler: ({ res, principal }) => {
    requireAdmin(principal);
    const result = verifyAuditChain();
    audit(principal.username, 'audit.verify', 'audit', result, { uid: principal.uid, source: principal.source });
    ok(res, result);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/appstore/data',
  handler: async ({ res, url, principal }) => {
    ok(res, await appStoreData(principal.uid, url.searchParams.get('refresh') === '1'));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/appstore/detail',
  handler: async ({ res, url, principal }) => {
    ok(res, await appDetail(
      principal.uid,
      String(url.searchParams.get('appName') ?? ''),
      String(url.searchParams.get('version') ?? ''),
      String(url.searchParams.get('sourceID') ?? '')
    ));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/appstore/detail',
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    const b = await readJsonBody(req);
    ok(res, await appDetail(principal.uid, String(b.appName ?? ''), String(b.version ?? ''), String(b.sourceID ?? '')));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/appstore/action',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await appAction(principal.uid, b, principal.username, String(b.confirm ?? '')));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/appstore/github-install',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    ok(res, await installGithub(principal.uid, b, principal.username, String(b.confirm ?? '')));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/appstore/upload',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const rawName = String(req.headers['x-filename'] ?? 'upload.fpk');
    const name = path.basename(rawName).replace(/[^A-Za-z0-9._-]/g, '_').slice(-120);
    if (!/\.fpk$/i.test(name)) throw new AppError('FNBOX_BAD_REQUEST', '只允许上传 .fpk 文件', '选择 FPK 安装包');
    const file = path.join(uploadedDir(), `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${name}`);
    const bytes = await rawToFile(req, file);
    if (bytes < 1024) throw new AppError('FNBOX_BAD_REQUEST', '安装包为空或过小', '重新选择 FPK');
    audit(principal.username, 'appstore.upload', name, { bytes, path: file });
    ok(res, { path: file, name, bytes });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/appstore/icon',
  handler: async ({ res, url }) => {
    const src = String(url.searchParams.get('src') ?? '');
    let target: URL;
    try { target = new URL(src); } catch { res.writeHead(404); res.end(); return; }
    const hosts = new Set(['appcenter-static.fnnas.com','github.com','avatars.githubusercontent.com']);
    if (target.protocol !== 'https:' || !hosts.has(target.hostname)) { res.writeHead(404); res.end(); return; }
    const cacheDir = path.join(dataPath('appstore'), 'icons'); fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    const key = crypto.createHash('sha256').update(src).digest('hex');
    const cached = path.join(cacheDir, `${key}.bin`); const ctFile = path.join(cacheDir, `${key}.type`);
    if (fs.existsSync(cached) && fs.existsSync(ctFile)) { sendImage(res, fs.readFileSync(cached), fs.readFileSync(ctFile, 'utf8')); return; }
    const r = await fetch(target, { redirect: 'follow', headers: { 'user-agent': 'fnbox-appstore' }, signal: AbortSignal.timeout(10_000) });
    const finalHost = new URL(r.url).hostname;
    if (!r.ok || !hosts.has(finalHost)) { res.writeHead(404); res.end(); return; }
    const type = String(r.headers.get('content-type') ?? '');
    if (!/^image\/(png|jpeg|webp|gif)$/i.test(type)) { res.writeHead(404); res.end(); return; }
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 64 || buf.length > 5 * 1024 * 1024) { res.writeHead(404); res.end(); return; }
    fs.writeFileSync(cached, buf, { mode: 0o600 }); fs.writeFileSync(ctFile, type, { mode: 0o600 });
    sendImage(res, buf, type);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/docker/containers',
  handler: async ({ res }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    ok(res, await docker.containers());
  },
});
routeRegistry.add({
  method: 'GET',
  path: /^\/api\/v1\/docker\/([^/]+)(?:\/.*)?$/,
  handler: async ({ res, pathname }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const what = pathname.split('/')[4] ?? '';
    if (what === 'containers') { ok(res, await docker.containers()); return; }
    if (what === 'images') { ok(res, await docker.images()); return; }
    if (what === 'volumes') {
      const [volumeResponse, containers] = await Promise.all([docker.volumes(), docker.containers()]);
      ok(res, attachVolumeContainers(volumeResponse, containers));
      return;
    }
    if (what === 'networks') { ok(res, await docker.networks()); return; }
    if (what === 'stacks') {
      const cs = await docker.containers();
      const projects = [...new Set(cs.map((c) => String((c.Labels as Record<string, string> | undefined)?.['com.docker.compose.project'] ?? '')).filter(Boolean))];
      ok(res, projects.map((name) => ({ name, containers: cs.filter((c) => String((c.Labels as Record<string, string> | undefined)?.['com.docker.compose.project'] ?? '') === name).length })));
      return;
    }
    throw new AppError('FNBOX_NOT_FOUND', `未知 Docker 资源：${what}`, '使用 containers/images/volumes/networks/stacks');
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/docker/containers/:id/logs',
  handler: async ({ res, url, params }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const id = String(params.id ?? '');
    if (!id) throw new AppError('FNBOX_BAD_REQUEST', '缺少容器 ID', '从容器列表选择容器');
    const rawTail = String(url.searchParams.get('tail') ?? '100').toLowerCase();
    const tail: number | 'all' = rawTail === 'all' ? 'all' : Math.min(5000, Math.max(1, Number(rawTail) || 100));
    const logs = await docker.logs(id, tail);
    const lines = logs.logs ? logs.logs.split('\n').length : 0;
    ok(res, { id, tail: rawTail === 'all' ? 'all' : tail, ...logs, lines });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/docker/containers/:id/inspect',
  handler: async ({ res, params }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const id = String(params.id ?? '');
    if (!id) throw new AppError('FNBOX_BAD_REQUEST', '缺少容器 ID', '从容器列表选择容器');
    ok(res, await docker.inspect(id));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/docker/containers/:id/stats',
  handler: async ({ res, params }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const id = String(params.id ?? '');
    if (!id) throw new AppError('FNBOX_BAD_REQUEST', '缺少容器 ID', '从容器列表选择容器');
    ok(res, await docker.stats(id));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/docker/containers/:id/exec',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const id = String(params.id ?? '');
    if (!id || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(id)) throw new AppError('FNBOX_BAD_REQUEST', '缺少合法容器 ID', '从容器列表选择容器');
    const bodyValue = await readJsonBody(req);
    const { command, timeoutMs } = normalizeOnceExec(bodyValue);
    const started = Date.now();
    const result = await execContainer(id, ['/bin/sh', '-c', command], timeoutMs);
    const maxOutput = 256 * 1024;
    const truncated = result.output.length > maxOutput;
    const output = truncated ? result.output.slice(-maxOutput) : result.output;
    audit(principal.username, 'docker.exec.once', id, {
      timeoutMs,
      exitCode: result.exitCode,
      bytes: result.output.length,
      truncated,
      durationMs: Date.now() - started,
    });
    ok(res, { id, exitCode: result.exitCode, output, bytes: result.output.length, truncated, durationMs: Date.now() - started });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/docker/containers/:id/rename',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const id = String(params.id ?? '');
    const b = await readJsonBody(req);
    const name = String(b.name ?? '').trim();
    if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(name)) throw new AppError('FNBOX_BAD_REQUEST', '容器名称不合法', '只允许字母、数字、点、下划线、短横线');
    await docker.rename(id, name);
    ok(res, { id, name });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/docker/containers/:id/commit',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const id = String(params.id ?? '');
    const b = await readJsonBody(req);
    const repo = String(b.repo ?? '').trim();
    const tag = String(b.tag ?? 'latest').trim();
    if (!id || !repo) throw new AppError('FNBOX_BAD_REQUEST', '缺少镜像名', '填写仓库名，例如 fnbox/emby');
    ok(res, await docker.commit(id, repo, tag));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/docker/compose/projects/:project/file',
  admin: true,
  handler: async ({ res, url, params, principal }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    requireAdmin(principal);
    const project = String(params.project ?? '');
    const file = url.searchParams.get('file') ?? undefined;
    ok(res, await readComposeFile(principal.uid, project, file, principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/docker/compose/projects/:project/file',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const project = String(params.project ?? '');
    const b = await readJsonBody(req);
    if (String(b.confirm ?? '') !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '保存 Compose 需要确认词 APPLY', '确认 YAML 与目标项目后传入 confirm=APPLY');
    const file = b.file ?? undefined;
    ok(res, await saveComposeFile(principal.uid, project, file, b.content, principal.username));
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/docker/compose/projects/:project/upgrade',
  admin: true,
  csrf: true,
  handler: async ({ req, res, params, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    const project = String(params.project ?? '');
    const b = await readJsonBody(req);
    if (String(b.confirm ?? '') !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '升级重建需要确认词 APPLY', '该操作会构建并重启项目内服务');
    const engine = b.engine === 'native' || b.engine === 'docker-cli' ? b.engine : 'auto';
    ok(res, await upgradeComposeProject(principal.uid, project, b.file, { build: b.build !== false, restart: b.restart !== false, engine }, principal.username));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/native/status',
  handler: async ({ res, principal }) => {
    ok(res, await nativeStatus(principal.uid));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/native/domains',
  handler: ({ res }) => {
    ok(res, { domains: NATIVE_DOMAINS, actions: listActions() });
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/native/read/:id',
  handler: async ({ res, params, principal }) => {
    const id = String(params.id ?? '') as typeof NATIVE_DOMAINS[number]['id'];
    ok(res, { domain: id, data: await readDomain(principal.uid, id) });
  },
});
routeRegistry.add({
  method: 'POST',
  path: '/api/v1/native/action',
  admin: true,
  csrf: true,
  handler: async ({ req, res, principal }) => {
    verifyCsrf(req, principal);
    requireAdmin(principal);
    const b = await readJsonBody(req);
    const id = String(b.action ?? '');
    const found = listActions().find((a) => a.id === id);
    if (!found) throw new AppError('FNBOX_BAD_REQUEST', '未知原生动作', '从原生能力页选择动作');
    if (found.risk === 'yellow' && String(b.confirm ?? '') !== 'YES') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 YES', '确认影响后传入 confirm=YES');
    if (found.risk === 'red' && String(b.confirm ?? '') !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '高危动作需要确认词 APPLY', '确认影响后传入 confirm=APPLY');
    const params = (b.params ?? {}) as Record<string, unknown>;
    const result = await nativeExecute(principal.uid, id, params, principal.username);
    ok(res, result);
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/config',
  handler: async ({ res, url }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    ok(res, await readSiteConfig(String(url.searchParams.get('file') ?? '')));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/sites/logs',
  handler: async ({ res, url }) => {
    const caps = await probe();
    if (!caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 不可用', caps.t3.reason);
    ok(res, await readSiteLogs(
      String(url.searchParams.get('file') ?? ''),
      Number(url.searchParams.get('tail') ?? 300),
      url.searchParams.get('since') ?? undefined
    ));
  },
});
routeRegistry.add({
  method: 'GET',
  path: '/api/v1/pages/:id',
  handler: async ({ req, res, url, params, principal }) => {
    const id = String(params.id ?? '');
    const proto = String(req.headers['x-forwarded-proto'] ?? ((req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http')).split(',')[0]?.trim();
    url.searchParams.set('origin', `${proto}://${String(req.headers.host ?? '')}`);
    if (id === 'audit' || id === 'users') requireAdmin(principal);
    const pageData = await getPage(id, principal.uid, url.searchParams);
    if (!pageData) throw new AppError('FNBOX_NOT_FOUND', '页面不存在', '检查页面 id');
    ok(res, pageData);
  },
});

function sendImage(res: http.ServerResponse, buf: Buffer, type: string, status = 200): void {
  if (res.headersSent) return;
  res.writeHead(status, { 'content-type': type, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' });
  res.end(buf);
}

function rawToFile(req: http.IncomingMessage, dest: string): Promise<number> {
  return new Promise((resolve, reject) => {
    let size = 0; let done = false;
    const out = fs.createWriteStream(dest, { mode: 0o600 });
    const fail = (e: AppError): void => { if (done) return; done = true; out.destroy(); try { fs.unlinkSync(dest); } catch { /* ignore */ } reject(e); };
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 512 * 1024 * 1024) { fail(new AppError('FNBOX_BAD_REQUEST', '安装包过大', '上限 512MB')); req.destroy(); return; }
      if (!out.write(chunk)) req.pause();
    });
    out.on('drain', () => req.resume());
    out.on('error', () => fail(new AppError('FNBOX_INTERNAL', '写入安装包失败', '检查数据目录空间')));
    req.on('end', () => { if (done) return; done = true; out.end(() => resolve(size)); });
    req.on('error', () => fail(new AppError('FNBOX_BAD_REQUEST', '上传中断', '重新上传')));
  });
}

async function staticFile(req: http.IncomingMessage, res: http.ServerResponse, pathname: string, prefix: string): Promise<boolean> {
  let rel = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : pathname;
  if (rel === '' || rel === '/') rel = '/index.html';
  if (!rel.startsWith('/') || rel.includes('..')) return false;
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR)) return false;
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return false;
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'content-length': st.size, 'cache-control': rel === '/index.html' ? 'no-cache' : 'public, max-age=300' });
    fs.createReadStream(file).pipe(res);
    return true;
  } catch { return false; }
}

async function api(req: http.IncomingMessage, res: http.ServerResponse, url: URL, p: Principal): Promise<void> {
  const method = (req.method ?? 'GET') as HttpMethod;
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const registeredRoute = routeRegistry.match(method, pathname);
  if (registeredRoute) {
    enforceRoutePolicy(registeredRoute.route, req, res, p);
    await registeredRoute.route.handler({ req, res, url, pathname, method, params: registeredRoute.params, principal: p });
    return;
  }
  throw new AppError('FNBOX_NOT_FOUND', `没有这个 API：${pathname}`, '检查 /api/v1/nav 与文档');
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse, prefix: string): Promise<void> {
  applySecurityHeaders(res);
  const requestId = ensureRequestId(req, res);
  const startedAt = Date.now();
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (url.pathname === prefix) { res.writeHead(308, { location: `${prefix}/${url.search}` }); res.end(); return; }
  const route = url.pathname.startsWith(`${prefix}/`) ? url.pathname.slice(prefix.length) : url.pathname;
  if (route === '/api/health') { send(res, 200, { ok: true, version: APP_VERSION, uptime: process.uptime() }); return; }
  let p: Principal | null = null;
  try { p = principalOf(req); } catch { /* public static */ }
  if (route.startsWith('/api/')) {
    trackAppRequest(req, res, p?.username ?? 'anonymous');
    installAccessLog(req, res, p, requestId, startedAt, route);
    if (!p) throw new AppError('FNBOX_UNAUTHORIZED','缺少可信身份','请从飞牛桌面或飞牛 App 打开');
    await api(req, res, new URL(`${route}${url.search}`, 'http://localhost'), p);
    return;
  }
  if (await staticFile(req, res, url.pathname, prefix)) return;
  if (!path.extname(url.pathname)) { if (await staticFile(req, res, '/index.html', prefix)) return; }
  send(res, 404, { ok:false, error:{ code:'FNBOX_NOT_FOUND', message:'资源不存在', hint:'检查应用安装是否完整，或刷新页面' } });
}


function attachWebSocket(server: http.Server, prefix: string): void {
  server.on('upgrade', (req, socket) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const p = principalOf(req);
      if (url.pathname === `${prefix}/ws/ssh`) {
        handleSshUpgrade(req, socket as unknown as net.Socket, p, url);
        return;
      }
      if (url.pathname === `${prefix}/ws/docker-exec`) {
        handleDockerExecUpgrade(req, socket as unknown as net.Socket, p, url);
        return;
      }
      if (url.pathname !== `${prefix}/ws`) { socket.destroy(); return; }
      handleNotificationWsUpgrade(req, socket as unknown as net.Socket, p, url);
    } catch { socket.destroy(); }
  });
}

function start(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  migrateAiCredentials('system');
  migrateNotifyWebhook('system');
  void initIpdb();
  startCollector(METRICS_INTERVAL_MS);
  startTaskScheduler();
  const soc = SOCKET_PATHS.map((sock) => {
    try { fs.unlinkSync(sock); } catch { /* absent */ }
    try { fs.mkdirSync(path.dirname(sock), { recursive: true }); } catch { /* ignore */ }
    const server = http.createServer((req,res) => { handle(req,res,'/app/fnbox').catch((e) => sendErrorResponse(res,e,(res as http.ServerResponse & { requestId?: string }).requestId,{ method: req.method ?? '', path: req.url ?? '' })); });
    attachWebSocket(server, '/app/fnbox');
    server.listen(sock, () => { try { fs.chmodSync(sock, 0o666); } catch { /* ignore */ } console.log(`[fnbox] socket ${sock}`); });
    server.on('error', (e) => { console.error(`[fnbox] socket ${sock} 失败：${e.message}`); });
    return server;
  });
  if (ACCESS_MODE === 'port' && SERVICE_PORT > 0) {
    const server = http.createServer((req,res) => { handle(req,res,'/app/fnbox').catch((e) => sendErrorResponse(res,e,(res as http.ServerResponse & { requestId?: string }).requestId,{ method: req.method ?? '', path: req.url ?? '' })); });
    attachWebSocket(server, '/app/fnbox');
    server.listen(SERVICE_PORT, '127.0.0.1', () => console.log(`[fnbox] http 127.0.0.1:${SERVICE_PORT}/app/fnbox`));
  }
  console.log(`[fnbox] v${APP_VERSION} data=${DATA_DIR} public=${PUBLIC_DIR}`);
  const stop = (): void => { for (const s of soc) s.close(); process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
start();
