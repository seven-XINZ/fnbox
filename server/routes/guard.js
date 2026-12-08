import { normalizeList, parseImport, query, status, add, remove, toggle, LIMITS, probe } from '../lib/guard.js';

function kindOf(v) {
  const k = String(v || 'deny').toLowerCase();
  if (k !== 'deny' && k !== 'allow') throw Object.assign(new Error('kind 只能是 deny 或 allow'), { status: 400, code: 'GUARD_BAD_KIND' });
  return k;
}

function sample(list) {
  return list.slice(0, 20);
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/guard/status',
      handler: async (req, res) => ctx.json(res, { ok: true, data: await status(ctx) }),
    },
    {
      method: 'GET',
      path: '/api/guard/list',
      handler: async (req, res, _p, { qs }) => {
        const kind = kindOf(qs.get('kind'));
        const q = String(qs.get('q') || '').trim();
        const limit = Math.min(500, Math.max(1, Number(qs.get('limit') || 100)));
        const offset = Math.max(0, Number(qs.get('offset') || 0));
        try {
          const all = await query(ctx, kind);
          const filtered = q ? all.filter((x) => x.ip.includes(q)) : all;
          ctx.json(res, { ok: true, data: { kind, total: filtered.length, list: filtered.slice(offset, offset + limit), limit, offset } });
        } catch (e) {
          // 页面必须能打开：RPC 不可用时返回明确 degraded 的空集，不冒充“名单为空”，也不让整页 500。
          const p = probe(ctx);
          ctx.json(res, {
            ok: true,
            data: {
              kind, total: 0, list: [], limit, offset,
              degraded: true,
              code: p.code || 'GUARD_RPC_UNAVAILABLE',
              fixHint: p.fixHint || `fnOS 防护 RPC 不可用：${String(e.message || e).slice(0, 120)}`,
            },
          });
        }
      },
    },
    {
      method: 'POST',
      path: '/api/guard/batch',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req);
        const kind = kindOf(body.kind);
        const op = String(body.op || '').toLowerCase();
        if (!['add', 'remove'].includes(op)) throw Object.assign(new Error('op 只能是 add 或 remove'), { status: 400, code: 'GUARD_BAD_OP' });
        const { valid, invalid } = normalizeList(body.list);
        if (!valid.length) {
          ctx.json(res, { ok: false, code: 'GUARD_INVALID', error: '没有合法的 IPv4 / CIDR', data: { valid, invalid } }, 400);
          return;
        }
        const before = await query(ctx, kind);
        const beforeIps = new Set(before.map((x) => x.ip));
        const target = op === 'add' ? valid.filter((x) => !beforeIps.has(x)) : valid.filter((x) => beforeIps.has(x));
        const nextCount = op === 'add' ? before.length + target.length : before.length - target.length;
        if (nextCount > LIMITS.total) throw Object.assign(new Error(`名单总量不能超过 ${LIMITS.total} 条`), { status: 400, code: 'GUARD_LIMIT' });
        const dryRun = body.dryRun !== false;
        if (dryRun) {
          ctx.json(res, { ok: true, data: { dryRun: true, kind, op, valid, invalid, wouldChange: target, before: before.length, after: nextCount, sample: sample(target) } });
          return;
        }
        if (!target.length) {
          ctx.json(res, { ok: true, data: { dryRun: false, kind, op, changed: 0, before: before.length, after: before.length, invalid } });
          return;
        }
        const native = op === 'add' ? await add(ctx, kind, target) : await remove(ctx, kind, target);
        const after = before.length + (op === 'add' ? target.length : -target.length);
        const act = op === 'add' ? '防护名单新增' : '防护名单删除';
        ctx.audit(act, `${kind} ${target.length} 条 · 样本 ${sample(target).join(', ')}`, {
          actor: (session && session.user) || 'local', before: before.length, after,
        });
        ctx.events.publish('change', { scope: 'guard', action: act, at: Date.now() });
        ctx.json(res, { ok: true, data: { dryRun: false, kind, op, changed: target.length, before: before.length, after, invalid, sample: sample(target), native } });
      },
    },
    {
      method: 'POST',
      path: '/api/guard/import',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req);
        const kind = kindOf(body.kind);
        const { valid, invalid } = parseImport(body.text);
        if (!valid.length) throw Object.assign(new Error('没有合法的 IPv4 / CIDR'), { status: 400, code: 'GUARD_INVALID', data: { valid, invalid } });
        if (body.dryRun !== false) {
          ctx.json(res, { ok: true, data: { dryRun: true, kind, valid, invalid, count: valid.length, sample: sample(valid) } });
          return;
        }
        const before = await query(ctx, kind);
        if (before.length + valid.length > LIMITS.total) throw Object.assign(new Error(`名单总量不能超过 ${LIMITS.total} 条`), { status: 400, code: 'GUARD_LIMIT' });
        await add(ctx, kind, valid);
        ctx.audit('防护名单导入', `${kind} ${valid.length} 条 · 样本 ${sample(valid).join(', ')}`, { actor: (session && session.user) || 'local', before: before.length, after: before.length + valid.length });
        ctx.events.publish('change', { scope: 'guard', action: 'import', at: Date.now() });
        ctx.json(res, { ok: true, data: { dryRun: false, kind, count: valid.length, invalid, sample: sample(valid) } });
      },
    },
    {
      method: 'POST',
      path: '/api/guard/toggle',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req);
        const enabled = body.enabled === true || String(body.enabled) === '1';
        await toggle(ctx, enabled);
        ctx.audit(enabled ? '开启自动封禁' : '关闭自动封禁', '', { actor: (session && session.user) || 'local', before: !enabled, after: enabled });
        ctx.json(res, { ok: true, data: { enabled } });
      },
    },
  ];
}
