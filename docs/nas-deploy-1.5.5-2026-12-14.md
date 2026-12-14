# fnbox 1.5.5 NAS 部署记录（2026-12-14）

## 结论

2026-12-14 12:44（UTC+8）已将 `feat/fnbox-ai-batch` 分支的站点管理复刻改造构建为 x86 签名包，并通过 SSH 热更新部署到 NAS `xinz-fnos`。

- 功能提交：`ab498ac feat(sites): align site management with 参考面板 IA`
- 版本提交：`98b72a6 chore(release): bump fnbox to 1.5.5`
- NAS 运行进程：`1893131 /usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js`
- Unix socket 健康检查：`{"ok":true,"version":"1.5.5","uptime":1.065303209}`
- 应用目录版本：`/vol1/@appcenter/fnbox/package.json` = `1.5.5`
- 应用清单版本：`/vol1/@appcenter/fnbox/manifest` = `1.5.5`
- 前端入口：`/app/fnbox/assets/index-D6YLia7P.js`，根路径 HTTP 200
- 前端样式：`/app/fnbox/assets/index-CWbKZidt.css`，HTTP 200
- 站点页面资源：`/app/fnbox/assets/SitesPage-D-jkyygF.js`，HTTP 200
- 部署产物包含新功能标记：站点 JS 中存在 `DNS 管理`、`备份与恢复`
- 原有数据与设置保留：`secrets.key`、`ssh-hosts.json`、`ai-sessions.json`、`plans.json`、`/vol1/@appconf/fnbox/settings.json` 均存在。

> 注意：`appcenter-cli list` 仍可能显示旧版本元数据。这是文件级热更新未刷新飞牛应用中心 daemon/PostgreSQL 安装元数据导致；实际运行版本以 socket 健康检查、`package.json`、`manifest`、进程和前端资源为准。后续若要让应用中心列表/升级向导完全一致，应在飞牛 Web 应用中心走官方手动安装/升级流程；本次未直接修改应用中心宿主数据库。

## 本地验证与构建产物

站点管理复刻 参考面板 改造在提交前完成：

- `npm run typecheck`：通过。
- `npm run build`：通过，服务端与前端产物均生成。
- `npm test`：构建、UI 体检、契约/集成/单元测试全部通过，**220/220 pass，0 fail**；UI 体检 100/100。
- 新增 `tests/unit/sites-ia.test.mjs` 6 项契约测试，覆盖五入口 IA、业务/全局视图、建站字段、HTTPS/备份闭环、DNS 弹窗状态、模板/运行环境复用。
- 本地隔离服务 `127.0.0.1:18621` 完成桌面浏览器冒烟：五入口、DNS 账户新增/删除、证书/模板/运行环境降级、建站向导类型切换与 HTTPS 字段。
- 浏览器截图：
  - `docs/assets/local-sites-certs-tab-2026-12-14.png`
  - `docs/assets/local-sites-dns-tab-2026-12-14.png`
  - `docs/assets/local-sites-dns-created-2026-12-14.png`
  - `docs/assets/local-sites-templates-tab-2026-12-14.png`
  - `docs/assets/local-sites-runtimes-tab-2026-12-14.png`
  - `docs/assets/local-sites-create-wizard-2026-12-14.png`
  - `docs/assets/local-sites-create-wizard-https-2026-12-14.png`

本地工作树：`/home/user/Doubao/chats/90371666548994/fnbox-v2`

```bash
npm run build
node scripts/build-fpk.mjs --platform x86 --version 1.5.5
```

未签名包：

- `dist/fnbox_1.5.5_x86.fpk`
- SHA256：`34bbdebae7e4fd68cbbf9805863ae64993c00663019ce86bdffeb1b4ca8235ba`

使用本机开发者证书与 `fnpack` 签名：

```bash
rm -rf dist/.sign-deploy
mkdir -p dist/.sign-deploy/x86 dist/.sign-deploy/out
tar -xzf dist/fnbox_1.5.5_x86.fpk -C dist/.sign-deploy/x86
mkdir -p dist/.sign-deploy/x86/app
tar -xzf dist/.sign-deploy/x86/app.tgz -C dist/.sign-deploy/x86/app
rm -f dist/.sign-deploy/x86/app.tgz
(cd dist/.sign-deploy/out && /home/user/.local/bin/fnpack build -d ../x86 \
  --key /home/user/.config/fnpack/certificates/developer.key \
  --cert /home/user/.config/fnpack/certificates/developer.crt)
mv dist/.sign-deploy/out/fnbox.fpk dist/fnbox_1.5.5_x86_signed.fpk
```

签名包：

- `dist/fnbox_1.5.5_x86_signed.fpk`
- SHA256：`c0920f0c30c206cc3add15322cd8cc4624eb34dd034c66f66c7c93a3620b5fd2`
- NAS 路径：`/vol1/1000/backups/fnbox_1.5.5_x86_signed.fpk`
- 上传后远端 SHA256 与本地一致。

## 部署前备份

部署前 NAS 现网为 fnbox `1.5.4`，socket 健康检查正常，`/vol1` 可用约 3.3T。

```text
/vol1/1000/backups/fnbox-app-pre-1.5.5-deploy-20261214-124042.tar       16M
/vol1/1000/backups/fnbox-data-pre-1.5.5-deploy-20261214-124042.tar      1.7G
/vol1/1000/backups/fnbox-appconf-pre-1.5.5-deploy-20261214-124042.tar    966B
```

三个备份均通过 `tar -tf` 完整性检查。数据备份排除了运行时 `app.sock` 与 `app.pid`；tar 对 socket 输出 `socket ignored` 属于预期提示。

热更新暂存目录与升级前应用目录备份：

```text
/vol1/@appdata/fnbox/deploy-backup/stage-hot-20261214-124042/
├── fpk/                         # 签名 FPK 外层解包
├── app/                         # 内层 app.tgz 解包
└── backup/app-before-hot.tgz    # 升级前 /vol1/@appcenter/fnbox
```

## 实际热更新步骤

本次继续使用 fnbox 应用自身的 `cmd/stop` 与 `cmd/main start`，并显式传入飞牛应用运行环境变量；启动用户保持为 `fnbox`，避免 root 启动导致 socket、数据目录或日志属主异常。

```bash
TS=20261214-124042
FPK=/vol1/1000/backups/fnbox_1.5.5_x86_signed.fpk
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

sleep 2
sudo -n cp -a "$STAGE/fpk/." "$APP_DIR/"
sudo -n cp -a "$STAGE/app/." "$APP_DIR/"
sudo -n chown -R fnbox:fnbox "$APP_DIR"

sudo -n -u fnbox env \
  TRIM_APPDEST="$APP_DIR" \
  TRIM_PKGVAR="$DATA_DIR" \
  TRIM_PKGETC="$ETC_DIR" \
  "$APP_DIR/cmd/main" start
```

启动后约 1 秒内 socket 健康检查返回 1.5.5。

## 冒烟结果

```text
GET /app/fnbox/api/health
200 {"ok":true,"version":"1.5.5","uptime":1.065303209}

GET /app/fnbox/
200，引用 /app/fnbox/assets/index-D6YLia7P.js 与 index-CWbKZidt.css

GET /app/fnbox/assets/index-D6YLia7P.js
200，SHA256 4b9dcb951554ba27cbdf9de96302034901650c6fd7e8ab8d1e9d164cfc39e0c0

GET /app/fnbox/assets/index-CWbKZidt.css
200，SHA256 efca6fef02bdd745ca9a19268878da860bd21867d6b6242a21b44467ba39d599

GET /app/fnbox/assets/SitesPage-D-jkyygF.js
200，SHA256 0ac36db912b2ca38251d8c14706288063956ed580fe8b0877804017100843cfc
```

进程与目录：

```text
1893131 fnbox /usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js
/vol1/@appcenter/fnbox/package.json version=1.5.5
/vol1/@appcenter/fnbox/manifest version=1.5.5
```

原生 CLI 哈希保持不变，避免热更新误覆盖架构不匹配二进制：

```text
11a931792bb2b4f8a33c8515fc93275a1a1e5f47aa0e73dcd96b40e4215294bc
/vol1/@appcenter/fnbox/server/bin/linux-x64/fnos-cli
```

未携带飞牛网关会话直接访问 NAS Unix socket 上的业务 API 会返回 `401`；这是应用鉴权边界，不代表服务异常。本次以健康检查、静态资源、进程、版本文件、前端功能标记、本地完整浏览器冒烟和 220 项自动化测试作为部署验收依据。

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
  /vol1/1000/backups/fnbox-app-1.5.5-failed-$(date +%Y%m%d-%H%M%S)

sudo -n tar -xzf \
  /vol1/@appdata/fnbox/deploy-backup/stage-hot-20261214-124042/backup/app-before-hot.tgz \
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

sudo -n tar -xf /vol1/1000/backups/fnbox-data-pre-1.5.5-deploy-20261214-124042.tar \
  -C /vol1/@appdata/
sudo -n chown -R fnbox:fnbox /vol1/@appdata/fnbox

sudo -n tar -xf /vol1/1000/backups/fnbox-appconf-pre-1.5.5-deploy-20261214-124042.tar \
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

1. 本次未执行 `git push`；本地分支仍在 `feat/fnbox-ai-batch`，需用户明确授权后再推送。
2. `appcenter-cli list` 的版本元数据可能仍为旧版本；不要把该列表文案当作运行版本，应以 socket 健康检查、`package.json`、进程和前端资源为准。
3. 若后续通过飞牛 Web 应用中心重新安装/升级，应先重新备份 `@appcenter/fnbox`、`@appdata/fnbox`、`@appconf/fnbox`，并避免重复使用已验证失败的 `install-local` 路径。
4. 历史未跟踪截图 `docs/assets/task-b-nas-*.png` 仍未提交，本次未使用 `git add -A`。
5. NAS 真实 OpenResty/Docker 环境的建站、证书绑定、备份恢复和日志读取应在登录飞牛网关后补做业务冒烟；本次部署验收覆盖应用启动、静态资源、版本、数据保留和前端产物标记。

## 8. NAS 真机只读冒烟（2026-12-14 13:55，UTC+8）

部署后通过 SSH 在 NAS 本机 Unix socket `/vol1/@appdata/fnbox/app.sock` 上建立管理员测试会话，对 1.5.5 站点管理后端做真机只读验证；未修改站点配置、未执行 reload、未新增/删除 DNS 或证书。

### 8.1 会话与站点快照

- `GET /api/v1/session`：`ok=true`，principal=`seven`，`source=gateway`，`isAdmin=true`，版本 `1.5.5`。
- `GET /api/v1/sites/data?refresh=1`：
  - OpenResty 容器：`参考面板-openresty-dBxw`
  - 镜像：`reference-panel/openresty:1.31.9.1-2-1-noble`
  - 状态：`running`，`Up 12 days`
  - 配置目录：`/usr/local/openresty/nginx/conf/conf.d`
  - 站点：**19 个，全部 enabled、全部 TLS，0 个全局配置**
  - 类型：反向代理 13 个、静态网站 6 个
  - 示例域名：`api.xinz.fun`、`blog.xinz.fun`、`bncr.xinz.fun`、`cs.xinz.fun`、`dh.xinz.fun`、`emby.xinz.fun`、`id.xinz.fun`、`ko.xinz.fun`

### 8.2 站点管理子能力

- `GET /api/v1/sites/dns`：2 个阿里云 DNS 账户，AccessKey 均脱敏为 `LTAI••••`，均启用。
- `GET /api/v1/sites/certs`：18 张证书，全部 `state=ok`，最短剩余有效期 36 天，签发方均为 Let's Encrypt。
- `GET /api/v1/sites/templates`：3 个内置模板（静态网站、反向代理、PHP 站点）。
- `GET /api/v1/sites/runtimes`：0 个运行环境；接口正常返回空数组。
- `GET /api/v1/sites/backups`：1 条 `api.xinz.fun.conf` 备份，大小 1802 bytes。
- `GET /api/v1/sites/config?file=api.xinz.fun.conf`：成功读取配置，内容长度 1802。
- `GET /api/v1/sites/logs?file=api.xinz.fun.conf&tail=20`：成功读取站点日志，返回日志行与生成时间。
- `POST /api/v1/sites/action {"action":"test"}`：`exitCode=0`，OpenResty 配置检查通过；仅有 `listen ... http2` 指令弃用警告，未执行 reload。
- `POST /api/v1/sites/action {"action":"default-get"}`：未发现 `default_server` 站点，`defaultFile=""`。
- `POST /api/v1/sites/action {"action":"pages-get"}`：返回默认 404/站点就绪页内容，`applied=false`。
- `GET /api/v1/sites/cert/adopt`：扫描完成，`adopted=0`、`skipped=19`、`failed=0`；19 个站点均提示“已由 fnbox 管理”。

### 8.3 清理与限制

- 测试期间在 NAS `/tmp` 创建的临时 TCP 代理、会话 Cookie 和 session JSON 已删除；临时 SSH 隧道已关闭。
- 外网入口 `https://www.xinz.fun:4443/app/fnbox/` 未携带飞牛网关会话时仍返回 `invalid token`；飞牛 fnOS 登录页可正常打开。浏览器人工登录接管超时，因此本次未完成外网浏览器点击级 UI 冒烟；NAS 本机后端、真实 OpenResty 数据、证书/DNS/模板/备份/日志和只读配置检查均已通过。
