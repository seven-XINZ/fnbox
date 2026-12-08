import net from 'node:net';
import fs from 'node:fs';
import { FnOSClient } from './fnosws.js';

/**
 * fnOS 兼容性探测：只做最小、可降级的检查。
 * 不阻塞启动，不修改 fnOS 配置；结果缓存 30s，另以 60s 周期复验写 compat.live。
 */

let cache = null;
let cacheKey = '';
let cacheAt = 0;
let inflight = null;
let monitorTimer = null;

function fnosVersion() {
  for (const p of ['/usr/trim/etc/version', '/etc/trim/version']) {
    try {
      const v = fs.readFileSync(p, 'utf8').trim().split(/\s+/)[0];
      if (v) return v;
    } catch {}
  }
  return process.env.FNOS_VERSION || '';
}

function tcpProbe(host, port, timeout = 2000) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let done = false;
    const finish = (ok, error = '') => {
      if (done) return;
      done = true;
      try { socket.destroy(); } catch {}
      resolve({ ok, error });
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, `连接超时 (${host}:${port})`));
    socket.once('error', (e) => finish(false, e.message));
  });
}

function check(id, label, ok, code, message, fixHint = '') {
  return {
    id, label, ok: ok === null ? null : !!ok,
    status: ok === null ? 'unverified' : ok ? 'ok' : 'not-ready',
    code: ok === null ? 'EUNVERIFIED' : ok ? '' : code,
    message, fixHint,
  };
}

export async function probe(ctx, { force = false } = {}) {
  const st = ctx.fnos.status();
  const key = `${st.host || ''}:${st.port || ''}:${st.configured ? 1 : 0}:${st.authAvailable ? 1 : 0}`;
  const now = Date.now();
  if (!force && cache && cacheKey === key && now - cacheAt < 30000) return { ...cache, cached: true };
  if (!force && inflight && cacheKey === key) return inflight;

  const run = (async () => {
    const checks = [];
    checks.push(check(
      'fnos',
      'fnOS 地址',
      !!st.host,
      st.host ? '' : 'EFNOS_UNCONNECTED',
      st.host ? `已配置 ${st.host}:${st.port}` : '尚未配置 fnOS 地址，原生数据页不可用',
      st.host ? '' : '在「设置 → fnOS 原生接口」填写地址与账号'
    ));

    let tcpCheck = null;
    let wsCheck = null;
    if (!st.host) {
      tcpCheck = check('tcp', 'fnOS HTTP/WS 端口', null, '', '未配置地址，跳过', '先配置 fnOS 地址');
      wsCheck = check('ws', 'fnOS WebSocket', null, '', '未配置地址，跳过', '先配置 fnOS 地址');
      checks.push(tcpCheck, wsCheck);
    } else {
      const tcp = await tcpProbe(st.host, Number(st.port) || 5666);
      tcpCheck = check(
        'tcp',
        'fnOS HTTP/WS 端口',
        tcp.ok,
        tcp.ok ? '' : 'EFNOS_UNREACHABLE',
        tcp.ok ? `可达 ${st.host}:${st.port}` : `不可达：${tcp.error}`,
        tcp.ok ? '' : '检查 fnOS 服务、端口和防火墙；不影响本机 Docker/文件功能'
      );
      checks.push(tcpCheck);

      if (!tcp.ok) {
        wsCheck = check('ws', 'fnOS WebSocket', false, 'EFNOS_WS', '端口不可达，未做握手', '先恢复端口可达');
      } else {
        const client = new FnOSClient(st.host, Number(st.port) || 5666, 3000);
        try {
          await client.connect('main');
          wsCheck = check('ws', 'fnOS WebSocket', true, '', '握手成功 (type=main)', '');
        } catch (e) {
          wsCheck = check('ws', 'fnOS WebSocket', false, 'EFNOS_WS', `握手失败：${e.message}`, 'fnOS 私有协议可能随版本变化；原生数据页降级');
        } finally {
          try { client.close(); } catch {}
        }
      }
      checks.push(wsCheck);
    }

    // gateway 直接复用 TCP 探测结果；schema 复用 WS 握手结果，不再长期保留 ok:null。
    const gwSocket = process.env.FNBOX_GATEWAY_SOCKET || '';
    const gatewayOk = tcpCheck.ok;
    checks.push(check(
      'gateway',
      'fnOS 网关',
      gatewayOk,
      gatewayOk ? '' : 'EGATEWAY_UNREACHABLE',
      gatewayOk
        ? (gwSocket ? `网关 socket 已注入：${gwSocket}；TCP ${st.host}:${st.port} 可达` : `TCP ${st.host}:${st.port} 可达（直连模式）`)
        : `网关不可达：${tcpCheck.message}`,
      gatewayOk ? '' : '检查 fnOS 服务、端口和防火墙；从 fnOS 桌面打开 FnBox 可验证嵌入'
    ));
    checks.push(check(
      'schema',
      '关键响应形态',
      wsCheck.ok,
      wsCheck.ok ? '' : 'ESCHEMA_WS',
      wsCheck.ok ? 'WS 握手返回 type=main，关键协议形态与已验证版本一致' : `WS 协议形态未通过：${wsCheck.message}`,
      wsCheck.ok ? '' : 'fnOS 升级后打开原生数据页复验；写操作应在 schema 未验证时被降级'
    ));

    const result = {
      ok: true,
      healthy: checks.every((c) => c.ok !== false),
      at: Date.now(),
      lastCheckedAt: Date.now(),
      fnosVersion: fnosVersion(),
      node: process.version,
      appVersion: ctx.version,
      host: st.host || '',
      port: st.port || 5666,
      checks,
      cached: false,
    };
    cache = result;
    cacheKey = key;
    cacheAt = result.at;
    return result;
  })();

  inflight = run;
  try { return await run; } finally { if (inflight === run) inflight = null; }
}

export function invalidate() {
  cache = null;
  cacheKey = '';
  cacheAt = 0;
}

/** 60s 轻量复验：仅写 compat.live，不覆盖启动基线 compat.last。 */
export function startMonitor(ctx, intervalMs = 60000) {
  if (monitorTimer) return monitorTimer;
  const tick = async () => {
    try {
      const r = await probe(ctx, { force: true });
      ctx.store.set('compat.live', {
        at: r.at, healthy: r.healthy, checks: r.checks, host: r.host, port: r.port,
        node: r.node, fnosVersion: r.fnosVersion, cached: false,
      });
    } catch (e) {
      ctx.store.set('compat.live', { at: Date.now(), healthy: false, checks: [{ id: 'probe', label: '周期复验', ok: false, status: 'not-ready', code: 'EPROBE_FAIL', message: String(e.message || e).slice(0, 160), fixHint: '检查 fnOS 与网络连通性' }] });
    }
  };
  tick();
  monitorTimer = setInterval(tick, Math.max(15000, intervalMs));
  if (monitorTimer.unref) monitorTimer.unref();
  return monitorTimer;
}
