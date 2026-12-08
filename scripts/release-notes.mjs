#!/usr/bin/env node
/** 生成发布说明：安装步骤 + 自动挂起项段 + OpenAPI/清单附件说明。 */
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const pendingPath = path.join(root, 'docs/release-gate-pending.md');
const pending = fs.existsSync(pendingPath) ? fs.readFileSync(pendingPath, 'utf8') : '（未生成挂起项清单）';
const body = `## 安装\n1. 下载对应平台 \`.fpk\`（x86 / ARM）\n2. fnOS 应用中心 → 手动安装 → 选择文件\n3. 打开「fnbox」，按需配置 fnOS 连接与存储授权\n\n媒体中心只提供官方/开源镜像：Jellyfin、官方 Emby、Plex、Navidrome、Audiobookshelf、Calibre-Web。不包含破解或授权绕过版本。\n\n## 契约附件\n- \`openapi.json\`：Docker / 文件 / 存储 / Job 四组 v1 契约（含二进制下载响应类型）\n- \`routes-manifest.json\`：当前路由与权限清单\n\n## 挂起项\n${pending}\n`;
const out = path.join(root, 'dist/RELEASE.md');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, body);
console.log(`[release-notes] -> ${path.relative(root, out)}`);
