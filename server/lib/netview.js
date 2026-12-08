/**
 * 网卡视图聚合：/api/network、dashboard 与前端共用。
 * 默认只展示物理网卡、docker0 和有流量/有子接口的网桥；veth 与空 br-* 收进 all=1。
 */
import fs from 'node:fs';
import path from 'node:path';

function readMaster(name) {
  try {
    const link = fs.readlinkSync(`/sys/class/net/${name}/master`);
    return path.basename(link);
  } catch { return null; }
}

function bridgeChildren() {
  const map = new Map();
  try {
    for (const name of fs.readdirSync('/sys/class/net')) {
      const parent = readMaster(name);
      if (!parent) continue;
      if (!map.has(parent)) map.set(parent, []);
      map.get(parent).push(name);
    }
  } catch {}
  return map;
}

export function kindOf(name) {
  if (/^veth/i.test(name)) return 'virtual';
  if (/^br-/i.test(name)) return 'bridge';
  if (name === 'docker0') return 'docker';
  if (/^(enp|eno|ens|eth|wlan|wl|bond|ppp|tun|tap)/i.test(name)) return 'physical';
  return 'other';
}

export function annotate(list) {
  const children = bridgeChildren();
  return list.map((i) => {
    const kind = kindOf(i.name);
    const child = children.get(i.name) || [];
    return {
      ...i,
      kind,
      parent: kind === 'virtual' ? readMaster(i.name) : null,
      children: kind === 'bridge' || kind === 'docker' ? child.length : 0,
    };
  });
}

export function visible(list, all = false) {
  const enriched = annotate(list);
  if (all) return enriched;
  return enriched.filter((i) => {
    if (i.kind === 'physical' || i.kind === 'docker') return true;
    if (i.kind === 'bridge') return i.children > 0 || (i.rxRate || 0) + (i.txRate || 0) > 0;
    return (i.rxRate || 0) + (i.txRate || 0) > 0;
  });
}

export function summarize(allList, shownList) {
  return {
    total: allList.length,
    visible: shownList.length,
    hidden: Math.max(0, allList.length - shownList.length),
    physical: allList.filter((i) => kindOf(i.name) === 'physical').length,
    bridges: allList.filter((i) => kindOf(i.name) === 'bridge').length,
    veth: allList.filter((i) => kindOf(i.name) === 'virtual').length,
    rxRate: shownList.reduce((n, i) => n + Number(i.rxRate || 0), 0),
    txRate: shownList.reduce((n, i) => n + Number(i.txRate || 0), 0),
    drops: shownList.reduce((n, i) => n + Number(i.drops || 0), 0),
    anomalies: shownList.filter((i) => Number(i.drops || 0) > 0).length,
  };
}
