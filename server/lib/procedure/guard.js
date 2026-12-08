import { listProcedures } from './registry.js';

const compiled = listProcedures().map((p) => {
  const [method, rawPath] = String(p.apply || '').split(' ');
  const re = new RegExp('^' + rawPath.replace(/:[^/]+/g, '[^/]+').replace(/\//g, '\\/') + '$');
  return { ...p, method, re };
});

export function procedureFor(method, urlPath) {
  return compiled.find((p) => p.method === method && p.re.test(urlPath)) || null;
}

function capabilityOk(caps, key) {
  if (!caps) return null;
  if (key === 'docker') return !!caps.docker;
  if (key === 'files') return true;
  if (key === 'openresty') return caps.openresty == null ? null : !!caps.openresty;
  if (key === 'jobs') return true;
  if (key === 'procfs') return !!caps.procfs;
  if (key === 'fstrim') return caps.fstrim == null ? null : !!caps.fstrim;
  if (key === 'appcenter') return !!caps.appcenter;
  return null;
}

export async function assertProcedurePreconditions(ctx, procedure) {
  if (!procedure || !procedure.destructive) return;
  if (!procedure.confirm || !String(procedure.confirm).trim() || !Array.isArray(procedure.requires)) {
    throw Object.assign(new Error('Procedure 缺少 confirm/requires 元数据，已拒绝执行'), {
      status: 412, code: 'EPRECONDITION', kind: procedure.kind, fixHint: '在 registry 补齐 confirm 与 requires 后重试',
    });
  }
  const caps = await ctx.caps();
  const missing = [];
  for (const key of procedure.requires) {
    const ok = capabilityOk(caps, key);
    if (ok === false) missing.push(key);
  }
  if (missing.length) {
    throw Object.assign(new Error(`Procedure ${procedure.kind} 缺少前置能力：${missing.join(', ')}`), {
      status: 412, code: 'EPRECONDITION', kind: procedure.kind, missing,
      fixHint: '安装或开启对应能力后重试；本操作未执行',
    });
  }
}
