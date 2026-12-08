/**
 * 飞牛原生防护名单（appcgi.ipblocker）。
 * 探测结论：本机 /run/trim_ipblocker.sock + appcgi.ipblocker.* RPC；禁止猜测命令名。
 * 所有写操作都走本机 fnOS 私有接口，不直接改 iptables，不调用云账号接口。
 */
import fs from 'node:fs';
import path from 'node:path';

export const LIMITS = { batch: 500, total: 5000 };
export const GUARD_FILE = process.env.FNBOX_GUARD_FILE || '/var/trim/ipblocker/ban_list.conf';
export const GUARD_SOCKET = process.env.FNBOX_GUARD_SOCKET || '/run/trim_ipblocker.sock';
export const COMMANDS = Object.freeze({
  list: 'appcgi.ipblocker.queryDenyList',
  denyList: 'appcgi.ipblocker.queryDenyList',
  denyAdd: 'appcgi.ipblocker.addDenyList',
  denyDel: 'appcgi.ipblocker.deleteDenyList',
  allowList: 'appcgi.ipblocker.queryAllowList',
  allowAdd: 'appcgi.ipblocker.addAllowList',
  allowDel: 'appcgi.ipblocker.deleteAllowList',
  status: 'appcgi.ipblocker.queryAutoBlockRule',
  toggle: 'appcgi.ipblocker.autoBlock',
});

export function isIPv4(s) {
  return /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(String(s));
}

export function isCIDR(s) {
  const m = String(s).match(/^([^/]+)\/(\d{1,2})$/);
  return !!m && isIPv4(m[1]) && Number(m[2]) <= 32;
}

export function normalizeEntry(raw) {
  const s = String(raw || '').trim().replace(/\s+/g, '');
  if (!s) return { ok: false, reason: '空值' };
  if (/^[0-9a-f:]+$/i.test(s) && s.includes(':')) return { ok: false, reason: 'IPv6 不支持' };
  if (isIPv4(s)) return { ok: true, value: s };
  if (isCIDR(s)) {
    const [ip, mask] = s.split('/');
    return { ok: true, value: `${ip}/${Number(mask)}` };
  }
  return { ok: false, reason: '仅接受 IPv4 / CIDR' };
}

export function normalizeList(list) {
  const input = Array.isArray(list) ? list : String(list || '').split(/[\s,;]+/);
  const valid = [];
  const invalid = [];
  const seen = new Set();
  for (const x of input.slice(0, LIMITS.batch + 1)) {
    const n = normalizeEntry(x);
    if (!n.ok) { if (String(x).trim()) invalid.push({ value: String(x).trim().slice(0, 80), reason: n.reason }); continue; }
    if (seen.has(n.value)) continue;
    seen.add(n.value);
    valid.push(n.value);
  }
  if (input.length > LIMITS.batch) invalid.push({ value: `${input.length} 条`, reason: `单次最多 ${LIMITS.batch} 条` });
  return { valid, invalid };
}

export function parseImport(text) {
  const lines = String(text || '').split(/[\n\r,;]+/).map((x) => x.trim()).filter(Boolean);
  return normalizeList(lines);
}

function nativeList(data) {
  const list = Array.isArray(data?.list) ? data.list : Array.isArray(data) ? data : [];
  return list.map((x) => (typeof x === 'string' ? { ip: x, banBegin: 0, banEnd: 0 } : { ip: x.ip, banBegin: x.banBegin || 0, banEnd: x.banEnd || 0 }));
}

/**
 * 读取 fnOS 原生封禁文件：形如 {"ipv4":{"1.2.3.4":{"banBegin":...,"banEnd":0}}}。
 * 作为 RPC 的独立交叉证据；文件不可读时显式 degraded，不返回空列表冒充正常。
 */
export function fileProbe() {
  try {
    if (!fs.existsSync(GUARD_FILE)) {
      return { ok: false, status: 'degraded', code: 'GUARD_FILE_MISSING', path: GUARD_FILE, deny: null, size: 0, fixHint: '文件不存在；fnOS 可能改名或未启用 IP 防护，请在 fnOS 设置中确认后更新 FNBOX_GUARD_FILE' };
    }
    const st = fs.statSync(GUARD_FILE);
    const txt = fs.readFileSync(GUARD_FILE, 'utf8');
    let data;
    try { data = JSON.parse(txt); } catch (e) {
      return { ok: false, status: 'degraded', code: 'GUARD_FILE_INVALID', path: GUARD_FILE, deny: null, size: st.size, fixHint: `文件不是合法 JSON：${String(e.message).slice(0, 80)}；请确认 fnOS 版本或刷新 fixture` };
    }
    const ipv4 = data && typeof data === 'object' ? data.ipv4 : null;
    if (!ipv4 || typeof ipv4 !== 'object' || Array.isArray(ipv4)) {
      return { ok: false, status: 'degraded', code: 'GUARD_FILE_SCHEMA', path: GUARD_FILE, deny: null, size: st.size, fixHint: '文件缺少 ipv4 对象；fnOS 结构可能已变化，请录制新的 fixture 后更新解析器' };
    }
    return {
      ok: true, status: 'ok', code: '', path: GUARD_FILE,
      deny: Object.keys(ipv4).length, size: st.size,
      mode: (st.mode & 0o777).toString(8), mtime: st.mtimeMs,
      socket: fs.existsSync(GUARD_SOCKET), socketPath: GUARD_SOCKET,
    };
  } catch (e) {
    return { ok: false, status: 'degraded', code: 'GUARD_FILE_UNREADABLE', path: GUARD_FILE, deny: null, size: 0, fixHint: `读取失败：${String(e.message || e).slice(0, 100)}；非 root 运行时该文件为 0600，需以 fnOS 应用身份运行` };
  }
}

export function probe(ctx) {
  const file = fileProbe();
  return {
    ok: file.ok,
    status: file.ok ? 'ok' : file.status,
    code: file.code,
    fixHint: file.fixHint || '',
    file,
    commands: COMMANDS,
    socket: file.socket ?? fs.existsSync(GUARD_SOCKET),
    source: path.basename(GUARD_FILE),
    version: 1,
  };
}

export async function query(ctx, kind = 'deny') {
  return ctx.fnos.withClient(async (cli) => {
    const data = await cli.call(kind === 'allow' ? COMMANDS.allowList : COMMANDS.denyList, {});
    return nativeList(data);
  });
}

export async function status(ctx) {
  const file = fileProbe();
  try {
    return await ctx.fnos.withClient(async (cli) => {
      let rule = null;
      let ruleError = '';
      try { rule = await cli.call(COMMANDS.status, {}); } catch (e) { ruleError = e.message; }
      const deny = nativeList(await cli.call(COMMANDS.denyList, {}));
      const allow = nativeList(await cli.call(COMMANDS.allowList, {}));
      const emptyButFileHas = file.ok && deny.length === 0 && file.deny > 0;
      const degraded = !file.ok || emptyButFileHas || (ruleError && deny.length === 0);
      return {
        backend: 'fnos',
        available: !degraded,
        status: degraded ? 'degraded' : 'ok',
        code: !file.ok ? file.code : emptyButFileHas ? 'GUARD_RPC_EMPTY' : degraded ? 'GUARD_RULE_UNAVAILABLE' : '',
        fixHint: !file.ok
          ? file.fixHint
          : emptyButFileHas
            ? 'RPC 返回空名单但本机封禁文件仍有记录；fnOS 命令或返回结构可能变化，请核对 appcgi.ipblocker.* 与 fixture'
            : degraded ? `自动封禁规则读取失败：${ruleError}；名单仍可读，但防护状态未验证` : '',
        commands: COMMANDS,
        enabled: rule ? !!rule.enable : null,
        autoBlock: rule || null,
        ruleError,
        deny: deny.length,
        allow: allow.length,
        limits: LIMITS,
        source: GUARD_FILE,
        file: { ok: file.ok, status: file.status, code: file.code, deny: file.deny, size: file.size, mode: file.mode, mtime: file.mtime, fixHint: file.fixHint },
        socket: file.socket,
        probe: 'scripts/probe-guard.sh',
        fnosVersion: file.ok ? '' : '',
      };
    });
  } catch (e) {
    return {
      backend: 'fnos', available: false, status: 'degraded', code: 'GUARD_RPC_UNAVAILABLE',
      fixHint: `fnOS IP 防护 RPC 不可用：${String(e.message || e).slice(0, 120)}；名单计数来自本机文件而非命令`,
      commands: COMMANDS, enabled: null, autoBlock: null, ruleError: String(e.message || e),
      deny: file.deny ?? 0, allow: null, limits: LIMITS, source: GUARD_FILE,
      file: { ok: file.ok, status: file.status, code: file.code, deny: file.deny, size: file.size, mode: file.mode, mtime: file.mtime, fixHint: file.fixHint },
      socket: file.socket, probe: 'scripts/probe-guard.sh',
    };
  }
}

export async function add(ctx, kind, list) {
  const cmd = kind === 'allow' ? COMMANDS.allowAdd : COMMANDS.denyAdd;
  return ctx.fnos.withClient(async (cli) => {
    const data = await cli.call(cmd, kind === 'allow' ? { list } : { list, banPeriod: 3 });
    return data || {};
  });
}

export async function remove(ctx, kind, list) {
  const cmd = kind === 'allow' ? COMMANDS.allowDel : COMMANDS.denyDel;
  return ctx.fnos.withClient(async (cli) => {
    const data = await cli.call(cmd, { list });
    return data || {};
  });
}

export async function toggle(ctx, enabled) {
  return ctx.fnos.withClient(async (cli) => cli.call(COMMANDS.toggle, { enable: !!enabled }));
}
