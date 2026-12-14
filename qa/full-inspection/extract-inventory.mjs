import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const outDir = path.join(here, 'output');
fs.mkdirSync(outDir, { recursive: true });

function walk(dir, predicate, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
      walk(full, predicate, acc);
    } else if (predicate(full)) acc.push(full);
  }
  return acc;
}

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function stripTags(value) {
  return String(value).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function attr(attrs, name) {
  const m = attrs.match(new RegExp(`${name}\s*=\s*["']([^"']*)["']`));
  return m?.[1] ?? '';
}

function extractRoutes() {
  const source = read('web/src/router/index.ts');
  const routes = [];
  const chunks = source.split(/(?=\{\s*path:\s*')/).slice(1);
  for (const chunk of chunks) {
    const pathMatch = chunk.match(/path:\s*'([^']+)'/);
    if (!pathMatch || pathMatch[1] === '/:pathMatch(.*)*') continue;
    const body = chunk.slice(0, chunk.indexOf('];') > 0 ? chunk.indexOf('];') : chunk.length);
    const name = body.match(/name:\s*'([^']+)'/)?.[1] ?? '';
    const component = body.match(/import\('([^']+)'/)?.[1] ?? '';
    const title = body.match(/title:\s*'([^']+)'/)?.[1] ?? '';
    const group = body.match(/group:\s*'([^']+)'/)?.[1] ?? '';
    const redirect = body.match(/redirect:\s*'([^']+)'/)?.[1] ?? '';
    routes.push({ path: pathMatch[1], name, component, title, group, redirect });
  }
  const dynamicSource = read('web/src/config/navigation.ts');
  for (const m of dynamicSource.matchAll(/\{\s*id:\s*'([^']+)',\s*title:\s*'([^']+)',\s*group:\s*'([^']+)'\s*\}/g)) {
    routes.push({ path: `/${m[1]}`, name: m[1], component: '../pages/DynamicPage.vue', title: m[2], group: m[3], redirect: '' });
  }
  return routes;
}

function extractNavigation() {
  const source = read('web/src/config/navigation.ts');
  const ai = [...source.matchAll(/id:\s*'([^']+)',\s*title:\s*'([^']+)'[\s\S]*?description:\s*'([^']+)'/g)].map((m) => ({
    id: m[1], title: m[2], description: m[3], kind: 'ai'
  }));
  const service = [];
  const parentRe = /id:\s*'([^']+)',\s*label:\s*'([^']+)',\s*path:\s*'([^']+)'[\s\S]*?children:\s*\[([\s\S]*?)\]\s*,/g;
  for (const m of source.matchAll(parentRe)) {
    const children = [...m[4].matchAll(/id:\s*'([^']+)',\s*label:\s*'([^']+)',\s*path:\s*'([^']+)'(?:,\s*tab:\s*'([^']+)')?/g)].map((c) => ({
      id: c[1], label: c[2], path: c[3].split('?')[0], tab: c[4] ?? ''
    }));
    service.push({ id: m[1], label: m[2], path: m[3], children });
  }
  const dynamic = [...source.matchAll(/\{\s*id:\s*'([^']+)',\s*title:\s*'([^']+)',\s*group:\s*'([^']+)'\s*\}/g)].map((m) => ({
    id: m[1], title: m[2], group: m[3], kind: 'dynamic'
  }));
  return { ai, service, dynamic };
}

function extractBackendRoutes() {
  const source = read('app/server/dist/server.js');
  const exact = [...source.matchAll(/pathname === '([^']+)'(?:\s*&&\s*method === '([^']+)')?/g)].map((m) => ({
    path: m[1], method: m[2] ?? 'ANY', match: 'exact'
  }));
  const prefix = [...source.matchAll(/pathname\.startsWith\('([^']+)'\)(?:\s*&&\s*pathname\.endsWith\('([^']+)'\))?(?:\s*&&\s*method === '([^']+)')?/g)].map((m) => ({
    path: m[1] + (m[2] ? `*${m[2]}` : '*'), method: m[3] ?? 'ANY', match: 'prefix'
  }));
  const seen = new Set();
  return [...exact, ...prefix].filter((r) => {
    const key = `${r.method} ${r.path}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => a.path.localeCompare(b.path));
}

function extractVueElements() {
  const files = walk(path.join(root, 'web/src'), (f) => f.endsWith('.vue'));
  return files.map((file) => {
    const source = fs.readFileSync(file, 'utf8');
    const rel = path.relative(root, file);
    const buttons = [];
    for (const m of source.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
      buttons.push({
        text: stripTags(m[2]).slice(0, 120),
        type: attr(m[1], 'type') || 'button',
        ariaLabel: attr(m[1], 'aria-label'),
        click: attr(m[1], '@click') || attr(m[1], 'v-on:click'),
        disabled: /\bdisabled\b/.test(m[1]),
        title: attr(m[1], 'title')
      });
    }
    const links = [];
    for (const m of source.matchAll(/<(?:a|router-link)\b([^>]*)>([\s\S]*?)<\/(?:a|router-link)>/g)) {
      links.push({
        text: stripTags(m[2]).slice(0, 120),
        href: attr(m[1], 'href') || attr(m[1], 'to'),
        click: attr(m[1], '@click') || attr(m[1], 'v-on:click')
      });
    }
    const passwordInputs = [...source.matchAll(/<input\b([^>]*type=["']password["'][^>]*)>/g)].map((m) => ({
      placeholder: attr(m[1], 'placeholder'),
      model: attr(m[1], 'v-model'),
      autocomplete: attr(m[1], 'autocomplete')
    }));
    const clipboard = [...source.matchAll(/navigator\.clipboard\.writeText\(([^)]*)\)/g)].map((m) => m[1].trim().slice(0, 160));
    const reveal = [...source.matchAll(/(reveal[A-Za-z]*|visibleApiKeys|type=["']text["'])/g)].map((m) => m[0]);
    const roleButtons = [...source.matchAll(/role=["']button["']/g)].length;
    return { rel, buttons, links, passwordInputs, clipboard, revealHits: reveal.length, roleButtons };
  }).filter((x) => x.buttons.length || x.links.length || x.passwordInputs.length || x.clipboard.length || x.revealHits);
}

const inventory = {
  generatedAt: new Date().toISOString(),
  root,
  routes: extractRoutes(),
  navigation: extractNavigation(),
  backendRoutes: extractBackendRoutes(),
  vueComponents: extractVueElements()
};
fs.writeFileSync(path.join(outDir, 'inventory.json'), JSON.stringify(inventory, null, 2));

const md = [];
md.push('# FnBox 巡检静态清单');
md.push('');
md.push(`生成时间：${inventory.generatedAt}`);
md.push('');
md.push(`- 前端路由：${inventory.routes.length}`);
md.push(`- 导航 AI 项：${inventory.navigation.ai.length}`);
md.push(`- 服务管理父级：${inventory.navigation.service.length}`);
md.push(`- 动态页面：${inventory.navigation.dynamic.length}`);
md.push(`- 后端 API 路由：${inventory.backendRoutes.length}`);
md.push(`- 含交互元素的 Vue 组件：${inventory.vueComponents.length}`);
md.push('');
md.push('## 前端路由');
md.push('| 路径 | 名称 | 标题 | 分组 | 组件 | 重定向 |');
md.push('| --- | --- | --- | --- | --- | --- |');
for (const r of inventory.routes) md.push(`| ${r.path} | ${r.name} | ${r.title} | ${r.group} | ${r.component} | ${r.redirect} |`);
md.push('');
md.push('## 服务管理三级导航');
for (const p of inventory.navigation.service) {
  md.push(`### ${p.label}（${p.path}）`);
  for (const c of p.children) md.push(`- ${c.label} → ${c.path}${c.tab ? `?tab=${c.tab}` : ''}`);
}
md.push('');
md.push('## 敏感输入与复制入口');
for (const c of inventory.vueComponents) {
  if (!c.passwordInputs.length && !c.clipboard.length && !c.revealHits) continue;
  md.push(`### ${c.rel}`);
  for (const p of c.passwordInputs) md.push(`- password 输入：${p.placeholder || '无占位'}；v-model=${p.model || '未绑定'}`);
  for (const code of c.clipboard) md.push(`- 复制：${code}`);
  if (c.revealHits) md.push(`- 明文/查看相关命中：${c.revealHits}`);
}
fs.writeFileSync(path.join(outDir, 'inventory.md'), md.join('\n'));
console.log(JSON.stringify({
  routes: inventory.routes.length,
  backendRoutes: inventory.backendRoutes.length,
  vueComponents: inventory.vueComponents.length,
  output: path.relative(root, path.join(outDir, 'inventory.json'))
}, null, 2));
