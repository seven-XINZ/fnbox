/**
 * 飞牛原生防护名单（appcgi.ipblocker）。
 * 探测结论：本机 /run/trim_ipblocker.sock + appcgi.ipblocker.* RPC；禁止猜测命令名。
 * 所有写操作都走本机 fnOS 私有接口，不直接改 iptables，不调用云账号接口。
 */
export const LIMITS = { batch: 500, total: 5000 };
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

export async function query(ctx, kind = 'deny') {
  return ctx.fnos.withClient(async (cli) => {
    const data = await cli.call(kind === 'allow' ? COMMANDS.allowList : COMMANDS.denyList, {});
    return nativeList(data);
  });
}

export async function status(ctx) {
  return ctx.fnos.withClient(async (cli) => {
    let rule = null;
    let ruleError = '';
    try { rule = await cli.call(COMMANDS.status, {}); } catch (e) { ruleError = e.message; }
    const deny = nativeList(await cli.call(COMMANDS.denyList, {}));
    const allow = nativeList(await cli.call(COMMANDS.allowList, {}));
    return {
      backend: 'fnos',
      commands: COMMANDS,
      enabled: rule ? !!rule.enable : null,
      autoBlock: rule || null,
      ruleError,
      deny: deny.length,
      allow: allow.length,
      limits: LIMITS,
      source: '/var/trim/ipblocker/ban_list.conf',
      probe: 'scripts/probe-guard.sh',
    };
  });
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
