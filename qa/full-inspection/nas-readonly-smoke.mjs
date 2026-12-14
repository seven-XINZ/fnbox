#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  if (index >= 0 && args[index + 1]) return args[index + 1];
  return fallback;
};

const socketPath = option('socket', '/vol1/@appcenter/fnbox/app.sock');
const resultsPath = option('results', 'qa/full-inspection/output/results.json');
const basePrefix = option('prefix', '/app/fnbox');
const concurrency = Number(option('concurrency', '8'));
const timeoutMs = Number(option('timeout', '10000'));

const keyPaths = [
  'api/health',
  'api/v1/session',
  'api/v1/nav',
  'api/v1/pages/dashboard',
  'api/v1/sites/data',
  'api/v1/docker/containers',
  'api/v1/config/credentials',
  'api/v1/access-map',
  'api/v1/alerts',
];

const blockedPattern = /(reveal|delete|remove|restart|reload|stop|start|action|install|uninstall|apply|save|create|update|write|exec|send|run|restore|migrate|login|logout)/i;

function loadPaths() {
  let raw = { apiRequests: [] };
  try {
    raw = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
  } catch {
    // 真机冒烟可只使用内置关键只读接口。
  }
  const seen = new Set();
  const paths = [];
  for (const item of raw.apiRequests || []) {
    if (item.method !== 'GET' || typeof item.url !== 'string') continue;
    const normalized = item.url.split('?')[0].replace(/^\/+/, '');
    if (!normalized.startsWith('api/')) continue;
    if (blockedPattern.test(normalized)) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    paths.push(normalized);
  }
  for (const key of keyPaths) {
    if (!seen.has(key)) {
      seen.add(key);
      paths.push(key);
    }
  }
  return paths.sort();
}

function request(targetPath) {
  return new Promise((resolve) => {
    const started = Date.now();
    const req = http.request({
      socketPath,
      method: 'GET',
      path: `${basePrefix}/${targetPath}`.replace(/\/+/g, '/'),
      headers: {
        Host: 'localhost',
        'x-trim-userid': 'seven',
        'x-trim-username': 'seven',
        'x-trim-isadmin': '1',
      },
      timeout: timeoutMs,
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        if (body.length < 2_000_000) body += chunk;
      });
      res.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(body);
        } catch {
          parsed = null;
        }
        resolve({
          path: targetPath,
          status: res.statusCode,
          ok: parsed?.ok,
          code: parsed?.error?.code || parsed?.code || null,
          message: parsed?.error?.message || parsed?.message || null,
          ms: Date.now() - started,
          body: body.slice(0, 300),
        });
      });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ path: targetPath, status: 0, ok: false, code: 'TIMEOUT', message: 'timeout', ms: Date.now() - started });
    });
    req.on('error', (error) => {
      resolve({ path: targetPath, status: 0, ok: false, code: error.code || 'SOCKET_ERROR', message: error.message, ms: Date.now() - started });
    });
    req.end();
  });
}

async function runPool(items, worker) {
  const results = [];
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      results.push(await worker(current));
    }
  });
  await Promise.all(workers);
  return results;
}

const paths = loadPaths();
const results = await runPool(paths, request);
const byStatus = {};
for (const item of results) byStatus[item.status] = (byStatus[item.status] || 0) + 1;
const serverErrors = results.filter((item) => item.status === 0 || (item.status >= 500 && item.status !== 503));
const capabilityWarnings = results.filter((item) => item.status === 503);
const keyFailures = keyPaths.map((key) => results.find((item) => item.path === key)).filter((item) => !item || item.status !== 200 || item.ok !== true);
const nonOk = results.filter((item) => item.status >= 400 && item.status < 500);

const summary = {
  socketPath,
  total: results.length,
  byStatus,
  serverErrors,
  capabilityWarnings: capabilityWarnings.map((item) => ({ path: item.path, status: item.status, code: item.code, message: item.message })),
  keyFailures,
  clientErrors: nonOk.map((item) => ({ path: item.path, status: item.status, code: item.code, message: item.message })),
  slow: results.filter((item) => item.ms > 3000).sort((a, b) => b.ms - a.ms).slice(0, 10),
};
console.log(JSON.stringify(summary, null, 2));
if (serverErrors.length || keyFailures.length) process.exit(1);
