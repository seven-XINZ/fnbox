import net from 'node:net';
import { FnOSClient } from './fnosws.js';

/**
 * fnOS 兼容性探测：只做最小、可降级的检查。
 * 不阻塞启动，不修改 fnOS 配置；结果缓存 30s。
 */

let cache = null;
let cacheKey = '';
let cacheAt = 0;
let inflight = null;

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
  return { id, label, ok: ok === null ? null : !!ok, code: ok === null ? '' : code, message, fixHint };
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

    if (!st.host) {
      checks.push(check('tcp', 'fnOS HTTP/WS 端口', null, '', '未配置地址，跳过', '先配置 fnOS 地址'));
      checks.push(check('ws', 'fnOS WebSocket', null, '', '未配置地址，跳过', '先配置 fnOS 地址'));
    } else {
      const tcp = await tcpProbe(st.host, Number(st.port) || 5666);
      checks.push(check(
        'tcp',
        'fnOS HTTP/WS 端口',
        tcp.ok,
        tcp.ok ? '' : 'EFNOS_UNREACHABLE',
        tcp.ok ? `可达 ${st.host}:${st.port}` : `不可达：${tcp.error}`,
        tcp.ok ? '' : '检查 fnOS 服务、端口和防火墙；不影响本机 Docker/文件功能'
      ));

      if (!tcp.ok) {
        checks.push(check('ws', 'fnOS WebSocket', false, 'EFNOS_WS', '端口不可达，未做握手', '先恢复端口可达'));
      } else {
        const client = new FnOSClient(st.host, Number(st.port) || 5666, 3000);
        try {
          await client.connect('main');
          checks.push(check('ws', 'fnOS WebSocket', true, '', '握手成功 (type=main)', ''));
        } catch (e) {
          checks.push(check('ws', 'fnOS WebSocket', false, 'EFNOS_WS', `握手失败：${e.message}`, 'fnOS 私有协议可能随版本变化；原生数据页降级'));
        } finally {
          try { client.close(); } catch {}
        }
      }
    }

    const gwSocket = process.env.FNBOX_GATEWAY_SOCKET || '';
    if (gwSocket) {
      checks.push(check('gateway', 'fnOS 网关 socket', null, '', `已注入 ${gwSocket}（由 fnOS 管理，不在 FnBox 内探测）`, ''));
    } else {
      checks.push(check('gateway', 'fnOS 网关', null, '', '未注入网关 socket，跳过（直连端口仍可用）', '从 fnOS 桌面打开 FnBox 可验证嵌入'));
    }

    checks.push(check('schema', '关键响应形态', null, '', '未自动调用需登录接口；由页面按字段存在性降级', '升级后打开原生数据页验证'));

    const result = {
      ok: true,
      healthy: checks.every((c) => c.ok !== false),
      at: Date.now(),
      fnosVersion: '',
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
