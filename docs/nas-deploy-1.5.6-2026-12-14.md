# fnbox 1.5.6 NAS 部署记录（2026-12-14）

## 结论

2026-12-14 14:53（UTC+8）已将 `feat/fnbox-ai-batch` 分支的 1.5.6 网站导航对标改造构建为 x86 签名包，并通过 SSH 热更新部署到 NAS `xinz-fnos`。

- 功能/版本提交：`478f0e2 feat(sites): complete 参考面板-style website settings`
- NAS 运行进程：`1947505 fnbox /usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js`
- Unix socket 健康检查：`{"ok":true,"version":"1.5.6"}`
- 应用目录版本：`/vol1/@appcenter/fnbox/package.json` = `1.5.6`
- 应用清单版本：`/vol1/@appcenter/fnbox/manifest` = `1.5.6`
- 前端入口资源：`/app/fnbox/assets/index-DxZUKaJQ.js`，HTTP 200
- 前端样式资源：`/app/fnbox/assets/index-CWbKZidt.css`，HTTP 200
- 站点页面资源：`/app/fnbox/assets/SitesPage-BII2QXfw.js`，HTTP 200
- 部署后 NAS 真机只读站点快照：**19 个站点**，其中反向代理 13 个、静态网站 6 个；OpenResty 容器 `参考面板-openresty-dBxw` 运行中。
- 原有数据与设置保留：`secrets.key`、`ssh-hosts.json`、`ai-sessions.json`、`plans.json`、`/vol1/@appconf/fnbox/settings.json` 均存在。

> 注意：`appcenter-cli list` 仍可能显示旧版本元数据。这是文件级热更新未刷新飞牛应用中心 daemon/PostgreSQL 安装元数据导致；实际运行版本以 socket 健康检查、`package.json`、`manifest`、进程和前端资源为准。后续若要让应用中心列表/升级向导完全一致，应在飞牛 Web 应用中心走官方手动安装/升级流程；本次未直接修改应用中心宿主数据库。

## 本地验证与构建产物

提交前完成：

- `npm test`：构建、UI 体检、契约/集成/单元测试全部通过，**223/223 pass，0 fail**；UI 体检 100/100。
- 本地隔离服务 `127.0.0.1:18621` 完成 1.5.6 浏览器冒烟，覆盖站点五入口、建站向导和运行环境类型切换。
- 本地冒烟记录：`docs/local-install-smoke-1.5.6-2026-12-14.md`。

构建命令：

```bash
npm run build:fpk -- --platform x86
```

未签名包：

- `dist/fnbox_1.5.6_x86.fpk`
- SHA256：`6bae2a68caa6c1e59a04541875e5957f6208425484ccd96d0488d8c88da32f22`

独立热更新载荷：

- `dist/fnbox_1.5.6_app_x86.tgz`
- SHA256：`51bde0ef0a783b5bf4960bd4bb815453785fade1034509128e4653cf642e2947`

使用本机开发者证书与 `fnpack` 签名：

```bash
rm -rf dist/.sign-deploy
mkdir -p dist/.sign-deploy/x86 dist/.sign-deploy/out
tar -xzf dist/fnbox_1.5.6_x86.fpk -C dist/.sign-deploy/x86
mkdir -p dist/.sign-deploy/x86/app
tar -xzf dist/.sign-deploy/x86/app.tgz -C dist/.sign-deploy/x86/app
rm -f dist/.sign-deploy/x86/app.tgz
(cd dist/.sign-deploy/out && /home/user/.local/bin/fnpack build -d ../x86 \
  --key /home/user/.config/fnpack/certificates/developer.key \
  --cert /home/user/.config/fnpack/certificates/developer.crt)
mv dist/.sign-deploy/out/fnbox.fpk dist/fnbox_1.5.6_x86_signed.fpk
```

签名包：

- `dist/fnbox_1.5.6_x86_signed.fpk`
- SHA256：`69ad6910d2170a87b4c747563fce12ae036d3c313a0b212f249734fe739ee657`
- NAS 路径：`/vol1/1000/backups/fnbox_1.5.6_x86_signed.fpk`
- 上传后远端 SHA256 与本地一致。

## 部署前备份

部署前 NAS 现网为 fnbox `1.5.5`，socket 健康检查正常，`/vol1` 可用约 3.3T。

```text
/vol1/1000/backups/fnbox-app-pre-1.5.6-deploy-20261214-144826.tar       17M
/vol1/1000/backups/fnbox-data-pre-1.5.6-deploy-20261214-144826.tar      1.8G
/vol1/1000/backups/fnbox-appconf-pre-1.5.6-deploy-20261214-144826.tar   966B
```

三个备份均通过 `tar -tf` 完整性检查。数据备份排除了运行时 `app.sock` 与 `app.pid`；tar 对 socket 输出 `socket ignored` 属于预期提示。

热更新暂存目录与升级前应用目录备份：

```text
/vol1/@appdata/fnbox/deploy-backup/stage-hot-20261214-144826/
├── fpk/                         # 签名 FPK 外层解包
├── app/                         # 内层 app.tgz 解包
└── backup/app-before-hot.tgz     # 升级前 /vol1/@appcenter/fnbox，17M
```

## 实际热更新步骤

本次继续使用 fnbox 应用自身的 `cmd/stop` 与 `cmd/main start`，并显式传入飞牛应用运行环境变量；启动用户保持为 `fnbox`，避免 root 启动导致 socket、数据目录或日志属主异常。

```bash
TS=20261214-144826
FPK=/vol1/1000/backups/fnbox_1.5.6_x86_signed.fpk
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

停止前 PID 为 `1893131`，停止后进程退出；启动后新 PID 为 `1947505`，约 3 秒内 socket 健康检查返回 1.5.6。

## 冒烟结果

### 健康、版本与静态资源

```text
GET /app/fnbox/api/health
200 {"ok":true,"version":"1.5.6"}

GET /app/fnbox/
200，引用 /app/fnbox/assets/index-DxZUKaJQ.js 与 index-CWbKZidt.css

GET /app/fnbox/assets/index-DxZUKaJQ.js
200，SHA256 ea68575c8969e1eba60cc1926c6099250e02ca0b001c5ba2f4d7d460791b0416

GET /app/fnbox/assets/index-CWbKZidt.css
200，SHA256 efca6fef02bdd745ca9a19268878da860bd21867d6b6242a21b44467ba39d599

GET /app/fnbox/assets/SitesPage-BII2QXfw.js
200，SHA256 d89854dbcf05ce80eaf5bd6e955347bb1ef5972a4758a82b804bad2e8be00a55
```

进程与目录：

```text
1947505 fnbox /usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js
/vol1/@appcenter/fnbox/package.json version=1.5.6
/vol1/@appcenter/fnbox/manifest version=1.5.6
```

原生 CLI 哈希保持不变，避免热更新误覆盖架构不匹配二进制：

```text
11a931792bb2b4f8a33c8515fc93275a1a1e5f47aa0e73dcd96b40e4215294bc
/vol1/@appcenter/fnbox/server/bin/linux-x64/fnos-cli
```

### NAS 真机只读 API 冒烟

通过 SSH 在 NAS 本机 Unix socket 上携带网关身份头进行只读验证，未修改站点配置、未执行 reload、未新增/删除 DNS 或证书。

- `GET /api/v1/session`：`ok=true`，principal=`seven`，`source=gateway`，`isAdmin=true`，版本 `1.5.6`。
- `GET /api/v1/sites/data?refresh=1`：
  - OpenResty 容器：`参考面板-openresty-dBxw`
  - 镜像：`reference-panel/openresty:1.31.9.1-2-1-noble`
  - 状态：`running`，`Up 12 days`
  - 配置目录：`/usr/local/openresty/nginx/conf/conf.d`
  - 站点：**19 个**
  - 类型：反向代理 13 个、静态网站 6 个
- 新前端资源功能标记命中：`一键部署`、`网站分组`、`运行环境`、`流量限制`、`防盗链`、`伪静态`。

### 数据保留

```text
/vol1/@appdata/fnbox/secrets.key
/vol1/@appdata/fnbox/ssh-hosts.json
/vol1/@appdata/fnbox/ai-sessions.json
/vol1/@appdata/fnbox/plans.json
/vol1/@appconf/fnbox/settings.json
```

以上文件均存在，属主/权限保持为 `fnbox` 或应用配置目录既有安全权限。

## 回滚方案

### 仅回滚应用目录

```bash
sudo -n -u fnbox env \
  TRIM_APPDEST=/vol1/@appcenter/fnbox \
  TRIM_PKGVAR=/vol1/@appdata/fnbox \
  TRIM_PKGETC=/vol1/@appconf/fnbox \
  /vol1/@appcenter/fnbox/cmd/stop

sudo -n mv /vol1/@appcenter/fnbox \
  /vol1/1000/backups/fnbox-app-1.5.6-failed-$(date +%Y%m%d-%H%M%S)

sudo -n tar -xzf \
  /vol1/@appdata/fnbox/deploy-backup/stage-hot-20261214-144826/backup/app-before-hot.tgz \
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

sudo -n tar -xf /vol1/1000/backups/fnbox-data-pre-1.5.6-deploy-20261214-144826.tar \
  -C /vol1/@appdata/
sudo -n chown -R fnbox:fnbox /vol1/@appdata/fnbox

sudo -n tar -xf /vol1/1000/backups/fnbox-appconf-pre-1.5.6-deploy-20261214-144826.tar \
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
3. 本次未在 NAS 上执行真实建站、站点配置保存、reload、证书绑定、DNS 写入、备份恢复或容器重建；生产写闭环仍应在飞牛网关登录会话中按站点逐项验收。
4. 历史未跟踪截图 `docs/assets/task-b-nas-*.png` 仍未提交，本次未使用 `git add -A`。
5. 外网入口 `https://www.xinz.fun:4443/app/fnbox/` 未携带飞牛会话令牌时由网关返回 `invalid token`，这是网关鉴权响应；NAS 本机 Unix socket 健康检查是本次应用层部署的权威依据。
