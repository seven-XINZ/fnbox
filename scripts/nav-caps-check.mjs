#!/usr/bin/env node
/** 静态一致性：每个导航 cap 都必须在 /api/capabilities 的 items 里可寻址；每个 nav perm 对 admin 可用。 */
import { navMeta, can } from '../server/core/perms.js';
import { summary } from '../server/lib/caps.js';

const caps = {
  docker: { version: 'accept' }, dockerCompose: true, smartctl: { version: 'accept' }, rsync: { version: 'accept' },
  bash: true, ip: true, ss: true, fnos: true, guard: { ok: true, deny: 1 }, procfs: true, sysfs: true, root: true,
};
const items = summary(caps);
const keys = new Set(items.map((x) => x.key));
const pages = navMeta();
const errors = [];
for (const p of pages) {
  if (p.cap && !keys.has(p.cap)) errors.push(`nav ${p.id} 的 cap=${p.cap} 不在 capabilities items`);
  if (!can('admin', p.perm, 'GET', '/')) errors.push(`nav ${p.id} 的 perm=${p.perm} 对 admin 不可用`);
}
const unused = [...keys].filter((k) => !pages.some((p) => p.cap === k));
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`nav/caps 一致：${pages.length} 个导航页，${keys.size} 个能力项${unused.length ? `（未绑定导航：${unused.join(',')}）` : ''}`);
