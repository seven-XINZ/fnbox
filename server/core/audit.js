import { audit as rawAudit, auditList } from '../lib/store.js';

/** 审计扩展：保留 who/when/action，附带 before/after 供回滚参考。 */
export function audit(store, action, detail = '', meta = {}) {
  const before = meta.before === undefined ? null : meta.before;
  const after = meta.after === undefined ? null : meta.after;
  const actor = meta.actor || 'local';
  const item = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    at: Date.now(), action, detail, actor,
    before, after,
  };
  const list = store.get('audit') || [];
  list.unshift(item);
  store.set('audit', list.slice(0, 1000));
  return item;
}

export { auditList };
