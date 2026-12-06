/**
 * 安装目录候选。
 *
 * 以 Docker 真实根目录为首选，聚合 compose 工作目录、存储池、FnBox 应用数据与
 * 已授权目录；只读探测，不创建目录、不修改任何文件。
 */
import fs from 'node:fs';
import path from 'node:path';
import * as dockercli from './dockercli.js';

function safeStat(p) {
  try { return fs.statSync(p); } catch { return null; }
}

function freeBytes(p) {
  try {
    const st = fs.statfsSync(p);
    return Number(st.bavail) * Number(st.bsize);
  } catch {
    return 0;
  }
}

function fsId(p) {
  try {
    return String(fs.statSync(p).dev);
  } catch {
    return '';
  }
}

function writable(p) {
  try {
    fs.accessSync(p, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function isDir(p) {
  const st = safeStat(p);
  return !!st && st.isDirectory();
}

function isInside(p, parent) {
  const abs = path.resolve(p);
  const base = path.resolve(parent);
  return abs === base || abs.startsWith(base.replace(/\/+$/, '') + '/');
}

function uniqPush(map, p, patch) {
  if (!p) return;
  const abs = path.resolve(String(p));
  const old = map.get(abs);
  if (old) {
    if (patch.usedBy) old.usedBy = [...new Set([...(old.usedBy || []), ...patch.usedBy])];
    return;
  }
  map.set(abs, {
    path: abs,
    label: patch.label || abs,
    source: patch.source || 'manual',
    exists: patch.exists ?? isDir(abs),
    writable: patch.writable ?? writable(abs),
    freeBytes: patch.freeBytes ?? freeBytes(abs),
    fsId: patch.fsId ?? fsId(abs),
    usedBy: patch.usedBy || [],
    rank: patch.rank ?? 8,
  });
}

function storagePools() {
  const out = [];
  try {
    for (const name of fs.readdirSync('/')) {
      if (/^vol[0-9]+$/i.test(name)) out.push('/' + name);
    }
  } catch {}
  return out;
}

/** 已知媒体根：/volN/<user>/media；只读扫描一层用户目录。 */
function mediaRoots() {
  const out = [];
  for (const pool of storagePools()) {
    const direct = path.join(pool, 'media');
    if (isDir(direct)) out.push(direct);
    try {
      for (const name of fs.readdirSync(pool)) {
        if (!/^[0-9]+$/.test(name)) continue;
        const p = path.join(pool, name, 'media');
        if (isDir(p)) out.push(p);
      }
    } catch {}
  }
  return [...new Set(out)];
}

export async function dockerRootInfo() {
  const info = await dockercli.rootInfo();
  return info;
}

/**
 * 生成候选。tplId 仅用于把已记忆的目录标注为「该模板上次选择」。
 */
export async function candidates(ctx, tplId = '') {
  const rootInfo = await dockercli.rootInfo().catch(() => ({ available: false, dockerRoot: '', composeProjects: [] }));
  const map = new Map();
  const projects = rootInfo.composeProjects || [];
  const dockerRoot = rootInfo.dockerRoot || '';
  const dockerParent = dockerRoot ? path.dirname(dockerRoot) : '';

  // 1) Docker 根目录本身与同级 media（最高优先）。
  if (dockerRoot && isDir(dockerRoot)) {
    uniqPush(map, dockerRoot, { label: 'Docker 数据目录', source: 'docker-root', rank: 1, usedBy: ['Docker 根目录'] });
  }
  const siblingMedia = dockerParent ? path.join(dockerParent, 'media') : '';
  if (siblingMedia && dockerParent && (isDir(siblingMedia) || writable(dockerParent))) {
    const exists = isDir(siblingMedia);
    uniqPush(map, siblingMedia, {
      label: exists ? 'Docker 同级 media（推荐）' : 'Docker 同级 media（可创建）',
      source: 'docker-root',
      rank: 0,
      exists,
      writable: true,
      freeBytes: freeBytes(dockerParent),
      fsId: fsId(dockerParent),
      usedBy: ['Docker 同级媒体目录'],
    });
  }

  // 2) Compose 项目工作目录。
  for (const p of projects) {
    if (!p.workingDir || !isDir(p.workingDir)) continue;
    uniqPush(map, p.workingDir, {
      label: `Compose · ${p.project}`,
      source: 'compose-dir',
      rank: 2,
      usedBy: [`Compose 项目 ${p.project}`],
    });
  }

  // 3) 已知媒体根（/vol1/1000/media 等）。
  const medias = mediaRoots();
  for (const p of medias) {
    uniqPush(map, p, { label: `媒体根 ${p}`, source: 'media-root', rank: 1.5, usedBy: ['媒体库根目录'] });
  }

  // 4) 存储池（/vol1、/vol2 …）。
  for (const p of storagePools()) {
    if (!isDir(p)) continue;
    uniqPush(map, p, { label: `存储空间 ${p}`, source: 'storage-pool', rank: 3, usedBy: ['存储空间'] });
  }

  // 5) FnBox 应用数据目录。
  if (ctx.dataDir && isDir(ctx.dataDir)) {
    uniqPush(map, ctx.dataDir, { label: 'FnBox 应用数据', source: 'appdata', rank: 4, usedBy: ['FnBox 应用数据'] });
  }

  // 6) 已授权目录。
  for (const r of (ctx.roots ? ctx.roots() : [])) {
    if (isDir(r)) uniqPush(map, r, { label: `授权目录 ${r}`, source: 'settings', rank: 5, usedBy: ['设置 · 授权目录'] });
  }

  // 7) 该模板上次选择的目录（即使已不在授权范围内也展示，便于修正）。
  const settings = ctx.store.get('settings') || {};
  const remembered = settings.paths && settings.paths.byTemplate ? settings.paths.byTemplate[tplId] || [] : [];
  for (const p of Array.isArray(remembered) ? remembered : []) {
    if (p && isDir(p)) uniqPush(map, p, { label: `上次选择 ${path.basename(p) || p}`, source: 'manual', rank: 6, usedBy: ['该模板上次选择'] });
  }

  const list = [...map.values()]
    .map((x) => ({ ...x, rank: undefined }))
    .sort((a, b) => {
      const ra = a.source === 'docker-root' && a.label.includes('同级') ? 0 : 1;
      const rb = b.source === 'docker-root' && b.label.includes('同级') ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return b.freeBytes - a.freeBytes;
    });

  const siblingOk = siblingMedia && dockerParent && (isDir(siblingMedia) || writable(dockerParent));
  const preferred = siblingOk && isDir(siblingMedia) ? siblingMedia : (medias[0] || (siblingOk ? siblingMedia : ''));
  const largest = list.filter((x) => x.writable).sort((a, b) => b.freeBytes - a.freeBytes)[0];
  return {
    ok: true,
    dockerRoot,
    dockerDefault: dockerRoot || '',
    mediaRoot: preferred || '',
    driver: rootInfo.driver || '',
    storageDir: dockerParent,
    composeProjects: projects,
    candidates: list,
    defaultPaths: [remembered.length ? remembered[0] : preferred || (largest ? largest.path : '')].filter(Boolean),
    remembered,
    fsGroups: Object.fromEntries(list.map((x) => [x.fsId || 'unknown', x.fsId || 'unknown'])),
  };
}

/** 校验安装目标：存在/可创建 → 可写 → 授权范围 → 返回 fsId。 */
export function validateInstallPath(p, roots, opts = {}) {
  const abs = path.resolve(String(p || ''));
  if (!abs || abs === '/') return { ok: false, reason: '安装目录不能是根目录 /' };
  let created = false;
  if (!fs.existsSync(abs)) {
    try {
      fs.mkdirSync(abs, { recursive: true });
      created = true;
    } catch (e) {
      return { ok: false, reason: `目录不存在且无法创建：${e.message}` };
    }
  }
  if (!isDir(abs)) return { ok: false, reason: '目标不是文件夹' };
  const guard = opts.isGuarded ? opts.isGuarded(abs) : false;
  if (guard && !opts.allowGuarded) return { ok: false, reason: '系统保护目录，需显式 override' };
  if (!writable(abs)) return { ok: false, reason: '目录不可写' };
  const inRoots = (roots || []).some((r) => isInside(abs, r));
  if (opts.rootMode ? false : !inRoots) return { ok: false, reason: '目录不在授权范围' };
  return { ok: true, path: abs, created, fsId: fsId(abs), freeBytes: freeBytes(abs), guarded: guard };
}

export function sameFs(a, b) {
  const x = fsId(a);
  const y = fsId(b);
  return !!x && !!y && x === y;
}

export { isInside, fsId, freeBytes, isDir, writable };
