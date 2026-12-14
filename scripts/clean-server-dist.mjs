import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(ROOT, 'app', 'server', 'dist');
fs.rmSync(target, { recursive: true, force: true });
console.log('[clean] app/server/dist 已清理，避免删除源码后残留旧编译产物');
