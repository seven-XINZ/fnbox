import fs from 'node:fs';
import path from 'node:path';

/**
 * 配置 schema 幂等迁移。
 * 只迁移 fnbox 自己的 JSON 配置，不改 fnOS 配置；迁移前复制到 backups/，失败不覆盖原文件。
 */
export const CURRENT_SCHEMA = 1;

export function ensureSchema(ctx) {
  const file = path.join(ctx.dataDir, 'schema.json');
  let cur = 0;
  try { cur = Number(JSON.parse(fs.readFileSync(file, 'utf8')).schema || 0); } catch {}
  if (cur >= CURRENT_SCHEMA) return { schema: cur, migrated: false };

  const backup = path.join(ctx.dataDir, 'backups', `schema-${cur}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(backup, { recursive: true });
  const copies = [];
  for (const src of [ctx.etcDir, ctx.dataDir]) {
    let names = [];
    try { names = fs.readdirSync(src); } catch { continue; }
    for (const name of names) {
      if (!/\.json$/i.test(name)) continue;
      const from = path.join(src, name);
      const to = path.join(backup, `${path.basename(src)}-${name}`);
      try {
        if (fs.statSync(from).isFile()) { fs.copyFileSync(from, to); copies.push(to); }
      } catch {}
    }
  }
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ schema: CURRENT_SCHEMA, at: Date.now(), previous: cur, backup }, null, 2));
  fs.renameSync(tmp, file);
  ctx.audit('配置 schema 迁移', `${cur} → ${CURRENT_SCHEMA} · ${copies.length} 个文件已备份`);
  return { schema: CURRENT_SCHEMA, migrated: true, backup, files: copies.length };
}
