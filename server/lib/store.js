import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson, atomicWrite } from './util.js';

/**
 * 轻量 JSON 持久化。每个集合独立文件，写入串行化 + 1s 防抖。
 */
const DEFAULTS = {
  tasks: [],
  alerts: { rules: { cpu: 90, mem: 90, disk: 90, temp: 75 }, events: [], muted: {} },
  backups: [],
  history: [],
  settings: {
    theme: 'dark',
    accent: '#4f8cff',
    background: '',
    backgroundOpacity: 0.28,
    refreshSec: 3,
    dangerConfirm: true,
    security: { rootEnabled: true },
    roots: [],
    paths: { byTemplate: {} },
    fnos: { host: '', port: 5666, username: '', saveToken: true },
    notify: { webhook: '', onAlert: false },
    catalogAutoUpdate: true,
  },
  deploy: [],
  audit: [],
};

export class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.cache = new Map();
    this.timers = new Map();
  }

  file(name) {
    return path.join(this.dir, `${name}.json`);
  }

  get(name) {
    if (this.cache.has(name)) return this.cache.get(name);
    const def = DEFAULTS[name];
    const data = readJson(this.file(name), def === undefined ? null : structuredClone(def));
    this.cache.set(name, data);
    return data;
  }

  set(name, value) {
    this.cache.set(name, value);
    this.flushSoon(name);
    return value;
  }

  update(name, fn) {
    const next = fn(this.get(name));
    if (next !== undefined) this.set(name, next);
    return this.get(name);
  }

  flushSoon(name) {
    clearTimeout(this.timers.get(name));
    this.timers.set(
      name,
      setTimeout(() => {
        this.flush(name);
      }, 800)
    );
  }

  flush(name) {
    try {
      writeJson(this.file(name), this.get(name));
    } catch (e) {
      console.error('[store] 写入失败', name, e.message);
    }
  }

  flushAll() {
    for (const name of this.cache.keys()) this.flush(name);
  }
}

/* ---------------- 审计日志（环形） ---------------- */
export function audit(store, action, detail = '', actor = 'local') {
  const list = store.get('audit') || [];
  list.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), action, detail, actor });
  store.set('audit', list.slice(0, 500));
}

export function auditList(store, limit = 100) {
  return (store.get('audit') || []).slice(0, limit);
}
