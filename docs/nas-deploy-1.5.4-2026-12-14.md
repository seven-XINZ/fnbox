# fnbox 1.5.4 NAS 部署记录（2026-12-14）

## 结论

2026-12-14 12:09（UTC+8）已将 `feat/fnbox-ai-batch` 分支提交 `0ee817c` 的侧边栏分组折叠功能构建为 x86 签名包，并通过 SSH 热更新部署到 NAS `xinz-fnos`。

- NAS 运行进程：`fnbox 1879324 /usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js`
- Unix socket 健康检查：`{"ok":true,"version":"1.5.4"}`
- 应用目录版本：`/vol1/@appcenter/fnbox/package.json` = `1.5.4`
- 前端入口：`/app/fnbox/assets/index-Cwju5kIR.js`，根路径 HTTP 200
- 前端样式：`/app/fnbox/assets/index-CWbKZidt.css`，HTTP 200
- 部署产物包含折叠功能标记：JS 中存在 `fnbox.sidebar.group-collapse.v1`，CSS 中存在 `nav-group-toggle`
- 原有数据与设置保留：`secrets.key`、`ssh-hosts.json`、`ai-sessions.json`、`plans.json`、`/vol1/@appconf/fnbox/settings.json` 均存在。

> 注意：`appcenter-cli list` 仍显示 `1.5.2 running`。这是文件级热更新未刷新飞牛应用中心 daemon/PostgreSQL 安装元数据导致；实际运行版本、应用目录 `package.json`、socket 健康检查、进程和前端资源均为 1.5.4。后续若要让应用中心列表/升级向导完全一致，应在飞牛 Web 应用中心走官方手动安装/升级流程；本次未直接修改应用中心宿主数据库。

## 本地验证与构建产物

侧边栏折叠功能在提交前完成：

- `npm run typecheck` 通过。
- `node --test tests/unit/sidebar-ia.test.mjs`：6/6 通过。
- `npm test`：构建、UI 体检、契约/集成/单元测试全部通过，**214/214 pass，0 fail**。
- 本地隔离服务 `127.0.0.1:18621` 完成浏览器冒烟：默认仅当前分组展开、手动展开/折叠、子菜单路由跳转、刷新持久化、图标栏兼容。
- 浏览器截图：
  - `docs/assets/local-nav-group-collapse-default-2026-12-14.png`
  - `docs/assets/local-nav-group-collapse-expanded-2026-12-14.png`
  - `docs/assets/local-nav-group-collapse-active-2026-12-14.png`
  - `docs/assets/local-nav-group-collapse-persisted-2026-12-14.png`
  - `docs/assets/local-nav-group-collapse-icon-mode-2026-12-14.png`

本地工作树：`/home/user/Doubao/chats/90371666548994/fnbox-v2`

```bash
npm test
node scripts/build-fpk.mjs --platform x86 --version 1.5.4
```

未签名包：

- `dist/fnbox_1.5.4_x86.fpk`
- SHA256：`0e31b801e82bb066a9b088c81cb760fbed706a8ab0e24ab61e21b095d42f121e`

使用本机开发者证书与 `fnpack` 签名：

```bash
rm -rf dist/.sign-deploy
mkdir -p dist/.sign-deploy/x86 dist/.sign-deploy/out
tar -xzf dist/fnbox_1.5.4_x86.fpk -C dist/.sign-deploy/x86
mkdir -p dist/.sign-deploy/x86/app
tar -xzf dist/.sign-deploy/x86/app.tgz -C dist/.sign-deploy/x86/app
rm -f dist/.sign-deploy/x86/app.tgz
(cd dist/.sign-deploy/out && /home/user/.local/bin/fnpack build -d ../x86 \
  --key /home/user/.config/fnpack/certificates/developer.key \
  --cert /home/user/.config/fnpack/certificates/developer.crt)
mv dist/.sign-deploy/out/fnbox.fpk dist/fnbox_1.5.4_x86_signed.fpk
```

签名包：

- `dist/fnbox_1.5.4_x86_signed.fpk`
- SHA256：`439c593b8fcdcf1369acf17b7c6aab9cf2fcf8cfe20e5ae02d8a7a72fafa63b2`
- NAS 路径：`/vol1/1000/backups/fnbox_1.5.4_x86_signed.fpk`
- 上传后远端 SHA256 与本地一致。

## 部署前备份

部署前 NAS 现网为 fnbox `1.5.3 running`，socket 健康检查正常，`/vol1` 可用约 3.3T。

```text
/vol1/1000/backups/fnbox-app-pre-1.5.4-deploy-20261214-120644.tar       30M
/vol1/1000/backups/fnbox-data-pre-1.5.4-deploy-20261214-120644.tar      2.3G
/vol1/1000/backups/fnbox-appconf-pre-1.5.4-deploy-20261214-120644.tar    10K
```

三个备份均通过 `tar -tf` 完整性检查。数据备份排除了运行时 `app.sock` 与 `app.pid`。

热更新暂存目录与升级前应用目录备份：

```text
/vol1/@appdata/fnbox/deploy-backup/stage-hot-20261214-120644/
├── fpk/                         # 签名 FPK 外层解包
├── app/                         # 内层 app.tgz 解包
└── backup/app-before-hot.tgz    # 16M，升级前 /vol1/@appcenter/fnbox
```

## 实际热更新步骤

本次使用 fnbox 应用自身的 `cmd/stop` 与 `cmd/main start`，并显式传入飞牛应用运行环境变量；启动用户保持为 `fnbox`，避免 root 启动导致 socket、数据目录或日志属主异常。

```bash
TS=20261214-120644
FPK=/vol1/1000/backups/fnbox_1.5.4_x86_signed.fpk
APP_DIR=/vol1/@appcenter/fnbox
DATA_DIR=/vol1/@appdata/fnbox
ETC_DIR=/vol1/@appconf/fnbox
STAGE=$DATA_DIR/deploy-backup/stage-hot-$TS

mkdir -p "$STAGE/fpk" "$STAGE/app" "$STAGE/backup"
sudo -n tar -xzf "$FPK" -C "$STAGE/fpk"
sudo -n tar -xzf "$STAGE/fpk/app.tgz" -C "$STAGE/app"

sudo -n tar -czf "$STAGE/backup/app-before-hot.tgz" \
  --exclude=fnbox/app.sock --exclude=fnbox/app.pid \
  -C /vol1/@appcenter fnbox

sudo -n -u fnbox env \
  TRIM_APPDEST="$APP_DIR" \
  TRIM_PKGVAR="$DATA_DIR" \
  TRIM_PKGETC="$ETC_DIR" \
  "$APP_DIR/cmd/stop"

sudo -n cp -a "$STAGE/fpk/." "$APP_DIR/"
sudo -n cp -a "$STAGE/app/." "$APP_DIR/"
sudo -n chown -R fnbox:fnbox "$APP_DIR"

sudo -n -u fnbox env \
  TRIM_APPDEST="$APP_DIR" \
  TRIM_PKGVAR="$DATA_DIR" \
  TRIM_PKGETC="$ETC_DIR" \
  "$APP_DIR/cmd/main" start
```

启动后约 1 秒内 socket 健康检查返回 1.5.4。

## 冒烟结果

```text
GET /app/fnbox/api/health
200 {"ok":true,"version":"1.5.4","uptime":1.022200485}

GET /app/fnbox/
200，引用 /app/fnbox/assets/index-Cwju5kIR.js

GET /app/fnbox/assets/index-Cwju5kIR.js
200，SHA256 f95160d422b58180390fe5e5c442da263d2d96be9ee43d1c2afc24c8e05e672f

GET /app/fnbox/assets/index-CWbKZidt.css
200，SHA256 efca6fef02bdd745ca9a19268878da860bd21867d6b6242a21b44467ba39d599
```

进程与目录：

```text
1879324 fnbox /usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js
/vol1/@appcenter/fnbox/package.json version=1.5.4
/vol1/@appcenter/fnbox/manifest version=1.5.4
```

原生 CLI 哈希保持不变，避免热更新误覆盖架构不匹配二进制：

```text
11a931792bb2b4f8a33c8515fc93275a1a1e5f47aa0e73dcd96b40e4215294bc
/vol1/@appcenter/fnbox/server/bin/linux-x64/fnos-cli
```

未携带飞牛网关会话直接访问 NAS Unix socket 上的 `/api/v1/session`、`/api/v1/nav`、`/api/v1/access-map`、`/api/v1/alerts`、`/api/v1/docker/containers` 会返回 `401`；这是应用鉴权边界，不代表服务异常。本次以健康检查、静态资源、进程、版本文件、前端功能标记和本地完整浏览器冒烟作为部署验收依据。

外网入口 `https://www.xinz.fun:4443/app/fnbox/` 在未携带飞牛会话令牌时由网关返回 `invalid token`；这是网关鉴权响应，不代表应用未启动。NAS 本机 Unix socket 健康检查是本次应用层部署的权威依据。

## 回滚方案

### 仅回滚应用目录

```bash
sudo -n -u fnbox env \
  TRIM_APPDEST=/vol1/@appcenter/fnbox \
  TRIM_PKGVAR=/vol1/@appdata/fnbox \
  TRIM_PKGETC=/vol1/@appconf/fnbox \
  /vol1/@appcenter/fnbox/cmd/stop

sudo -n mv /vol1/@appcenter/fnbox \
  /vol1/1000/backups/fnbox-app-1.5.4-failed-$(date +%Y%m%d-%H%M%S)

sudo -n tar -xzf \
  /vol1/@appdata/fnbox/deploy-backup/stage-hot-20261214-120644/backup/app-before-hot.tgz \
  -C /vol1/@appcenter/

sudo -n chown -R fnbox:fnbox /vol1/@appcenter/fnbox

sudo -n -u fnbox env \
  TRIM_APPDEST=/vol1/@appcenter/fnbox \
  TRIM_PKGVAR=/vol1/@appdata/fnbox \
  TRIM_PKGETC=/vol1/@appconf/fnbox \
  /vol1/@appcenter/fnbox/cmd/main start
```

### 同时回滚数据与 appconf

```bash
sudo -n -u fnbox env \
  TRIM_APPDEST=/vol1/@appcenter/fnbox \
  TRIM_PKGVAR=/vol1/@appdata/fnbox \
  TRIM_PKGETC=/vol1/@appconf/fnbox \
  /vol1/@appcenter/fnbox/cmd/stop

sudo -n tar -xf /vol1/1000/backups/fnbox-data-pre-1.5.4-deploy-20261214-120644.tar \
  -C /vol1/@appdata/
sudo -n chown -R fnbox:fnbox /vol1/@appdata/fnbox

sudo -n tar -xf /vol1/1000/backups/fnbox-appconf-pre-1.5.4-deploy-20261214-120644.tar \
  -C /vol1/@appconf/
sudo -n chown -R fnbox:fnbox /vol1/@appconf/fnbox
sudo -n chmod 600 /vol1/@appconf/fnbox/settings.json

sudo -n -u fnbox env \
  TRIM_APPDEST=/vol1/@appcenter/fnbox \
  TRIM_PKGVAR=/vol1/@appdata/fnbox \
  TRIM_PKGETC=/vol1/@appconf/fnbox \
  /vol1/@appcenter/fnbox/cmd/main start
```

## 后续注意

1. 本次未执行 `git push`；本地分支仍领先 `origin/feat/fnbox-ai-batch` 44 个提交。
2. `appcenter-cli list` 的版本元数据仍为 1.5.2；不要把该列表文案当作运行版本，应以 socket 健康检查、`package.json`、进程和前端资源为准。
3. 若后续通过飞牛 Web 应用中心重新安装/升级，应先重新备份 `@appcenter/fnbox`、`@appdata/fnbox`、`@appconf/fnbox`，并避免重复使用已验证失败的 `install-local` 路径。
4. 历史未跟踪截图 `docs/assets/task-b-nas-*.png` 仍未提交，本次未使用 `git add -A`。
