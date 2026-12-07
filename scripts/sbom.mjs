#!/usr/bin/env node
/** 生成 SPDX 2.3 SBOM（零第三方依赖；文件哈希来自当前源码树）。 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const OUT = path.join(ROOT, 'dist', 'SBOM.json');
const DIRS = ['server', 'web', 'fpk', 'release'];
const files = [];
function walk(dir, base = '') {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = base ? base + '/' + ent.name : ent.name;
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(abs, rel);
    else if (ent.isFile() && !/screenshots/.test(rel)) {
      const data = fs.readFileSync(abs);
      files.push({
        SPDXID: 'SPDXRef-File-' + crypto.createHash('sha1').update(rel).digest('hex').slice(0, 12),
        fileName: './' + rel,
        checksums: [{ algorithm: 'SHA256', checksumValue: crypto.createHash('sha256').update(data).digest('hex') }],
        licenseConcluded: 'MIT',
        copyrightText: 'NOASSERTION',
      });
    }
  }
}
for (const d of DIRS) walk(path.join(ROOT, d), d);
const doc = {
  spdxVersion: 'SPDX-2.3',
  dataLicense: 'CC0-1.0',
  SPDXID: 'SPDXRef-DOCUMENT',
  name: `${pkg.name}-${pkg.version}`,
  documentNamespace: `https://github.com/seven-XINZ/fnbox/sbom/${pkg.version}/${crypto.createHash('sha1').update(JSON.stringify(files)).digest('hex').slice(0, 16)}`,
  creationInfo: { created: new Date(Number(process.env.SOURCE_DATE_EPOCH || 0) * 1000).toISOString(), creators: ['Tool: fnbox-sbom'] },
  packages: [{
    SPDXID: 'SPDXRef-Package-fnbox',
    name: pkg.name,
    versionInfo: pkg.version,
    downloadLocation: 'https://github.com/seven-XINZ/fnbox',
    filesAnalyzed: true,
    licenseConcluded: 'MIT',
    licenseDeclared: 'MIT',
    copyrightText: 'NOASSERTION',
    hasFiles: files.map((f) => f.SPDXID),
    externalRefs: [{ referenceCategory: 'PACKAGE-MANAGER', referenceType: 'purl', referenceLocator: `pkg:github/seven-XINZ/fnbox@${pkg.version}` }],
  }],
  files,
  relationships: [{ spdxElementId: 'SPDXRef-DOCUMENT', relationshipType: 'DESCRIBES', relatedSpdxElement: 'SPDXRef-Package-fnbox' }],
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(doc, null, 2) + '\n');
console.log(`[sbom] ${files.length} files -> ${path.relative(ROOT, OUT)}`);
