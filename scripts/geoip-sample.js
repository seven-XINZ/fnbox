#!/usr/bin/env node
/**
 * T6 归属地抽检：从离线 CSV 抽取 ≥200 个 IP，验证查询结果与源行一致。
 * 输出 docs/geoip-sample-report.json；低于阈值时 confidence=low。
 *
 * 用法：
 *   node scripts/geoip-sample.js
 *   node scripts/geoip-sample.js --csv /vol1/@appdata/fnbox/map/regions.csv \
 *     --confidence-out /vol1/@appdata/fnbox/map/geo-confidence.json
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseCsv, createGeo, ipv4ToInt } from '../server/lib/map/geo.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function opt(name, dflt) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
}
const csvFile = path.resolve(opt('--csv', path.join(ROOT, 'docs', 'fnbox-regions.csv')));
const outFile = path.resolve(opt('--out', path.join(ROOT, 'docs', 'geoip-sample-report.json')));
const confidenceOut = opt('--confidence-out', '');
const n = Math.max(200, Number(opt('--n', '200')) || 200);
const threshold = Number(opt('--threshold', '0.995'));

function toIp(v) {
  const x = Number(v) >>> 0;
  return [x >>> 24, (x >>> 16) & 255, (x >>> 8) & 255, x & 255].join('.');
}
function hashFile(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function lcg(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 0x100000000; };
}

const text = fs.readFileSync(csvFile, 'utf8');
const rows = parseCsv(text);
const seed = parseInt(hashFile(csvFile).slice(0, 8), 16);
const rnd = lcg(seed);
const geo = createGeo(csvFile);
const failures = [];
let matched = 0;
for (let i = 0; i < n; i++) {
  const row = rows[Math.floor(rnd() * rows.length)];
  const ipInt = row.start + Math.floor(rnd() * (row.end - row.start + 1));
  const ip = toIp(ipInt);
  const hit = geo.lookup(ip);
  const same = !!hit && hit.start === row.start && hit.end === row.end
    && hit.country === row.country && hit.province === row.province;
  if (same) matched++;
  else if (failures.length < 10) failures.push({ ip, expect: { start: row.start, end: row.end, country: row.country, province: row.province }, got: hit ? { start: hit.start, end: hit.end, country: hit.country, province: hit.province } : null });
}
const accuracy = matched / n;
const confidence = accuracy < threshold ? 'low' : 'high';
const report = {
  generatedAt: new Date().toISOString(),
  source: { repo: 'lionsoul2014/ip2region', license: 'Apache-2.0', file: path.basename(csvFile), sha256: hashFile(csvFile), rows: rows.length, version: 'not-embedded; pinned by sha256' },
  method: 'deterministic LCG sample of source rows; query result must equal source row',
  sampled: n,
  matched,
  accuracy: Number(accuracy.toFixed(6)),
  threshold,
  confidence,
  failures,
};
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
if (confidenceOut) {
  fs.mkdirSync(path.dirname(path.resolve(confidenceOut)), { recursive: true });
  fs.writeFileSync(path.resolve(confidenceOut), JSON.stringify(report, null, 2) + '\n');
}
console.log(`[geoip-sample] ${matched}/${n} accuracy=${(accuracy * 100).toFixed(2)}% threshold=${(threshold * 100).toFixed(1)}% confidence=${confidence}`);
console.log(`[geoip-sample] report -> ${outFile}${confidenceOut ? ' confidence -> ' + path.resolve(confidenceOut) : ''}`);
process.exit(confidence === 'low' ? 2 : 0);
