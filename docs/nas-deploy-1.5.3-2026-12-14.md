# fnbox 1.5.3 NAS 部署记录（2026-12-14）

## 结论

2026-12-14 11:35（UTC+8）已将 `feat/fnbox-ai-batch` 分支提交 `123da93` 的当前代码构建为 x86 签名包，并通过 SSH 热更新部署到 NAS `xinz-fnos`。

- NAS 运行进程：`fnbox 1864829 /usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js`
- Unix socket 健康检查：`{"ok":true,"version":"1.5.3"}`
- 应用目录版本：`/vol1/@appcenter/fnbox/package.json` = `1.5.3`
- 前端入口：`/app/fnbox/assets/index-B1rXcwAx.js`，根路径 HTTP 200
- 只读接口冒烟：`/api/v1/session`、`/api/v1/nav`、`/api/v1/access-map`、`/api/v1/alerts`、`/api/v1/docker/containers` 均 HTTP 200 且 `ok=true`
- 原有数据与设置保留：`secrets.key`、`ssh-hosts.json`、`ai-sessions.json`、`plans.json`、`cert-meta.json`、`sites-meta.json`、`fnpack-sources.json`、`appstore-sources.json` 均存在；网关模式、AI OpenAI 兼容配置和管理员密码哈希保留。

> 注意：`appcenter-cli list` 仍显示 `1.5.2 running`。这是文件级热更新未刷新飞牛应用中心 daemon/PostgreSQL 安装元数据导致；实际运行版本、应用目录 `package.json`、socket 健康检查和前端资源均为 1.5.3。后续若要让应用中心列表/升级向导完全一致，应在飞牛 Web 应用中心走官方手动安装/升级流程；本次未直接修改应用中心宿主数据库。

## 构建产物

本地工作树：`/home/user/Doubao/chats/90371666548994/fnbox-v2`

```bash
npm run build
node scripts/build-fpk.mjs --platform x86 --version 1.5.3
```

未签名包：

- `dist/fnbox_1.5.3_x86.fpk`
- SHA256：`765309da5748f7ff44deee116dc01bbcb79c21cd133f05190e5d1955ad2e2fcd`

使用本机开发者证书与 `fnpack 1.3.4` 签名：

```bash
rm -rf dist/.sign-deploy
mkdir -p dist/.sign-deploy/x86 dist/.sign-deploy/out
tar -xzf dist/fnbox_1.5.3_x86.fpk -C dist/.sign-deploy/x86
mkdir -p dist/.sign-deploy/x86/app
tar -xzf dist/.sign-deploy/x86/app.tgz -C dist/.sign-deploy/x86/app
rm -f dist/.sign-deploy/x86/app.tgz
(cd dist/.sign-deploy/out && fnpack build -d ../x86 \
  --key /home/user/.config/fnpack/certificates/developer.key \
  --cert /home/user/.config/fnpack/certificates/developer.crt)
mv dist/.sign-deploy/out/fnbox.fpk dist/fnbox_1.5.3_x86_signed.fpk
```

签名包：

- `dist/fnbox_1.5.3_x86_signed.fpk`
- SHA256：`afa39546f8c9aadada064eb1625000d21a7ed29759c2d366a6736e9ed918d462`
- NAS 路径：`/vol1/1000/backups/fnbox_1.5.3_x86_signed.fpk`
- 上传后远端 SHA256 与本地一致。

## 部署前备份

部署前 NAS 现网为 fnbox `1.5.2 running`，socket 健康检查正常，`/vol1` 可用约 3.3T。

先停止应用，再按“应用目录 → 数据目录 → appconf 设置目录”顺序备份：

```text
/vol1/1000/backups/fnbox-app-pre-1.5.3-deploy-20261214-113030.tar       21M
/vol1/1000/backups/fnbox-data-pre-1.5.3-deploy-20261214-113030.tar      2.3G
/vol1/1000/backups/fnbox-appconf-pre-1.5.3-deploy-20261214-113030.tar    10K
```

三个备份均通过 `tar -tf` 完整性检查。数据备份排除了运行时 `app.sock` 与 `app.pid`。

热更新脚本另在应用数据目录生成应用目录备份：

```text
/vol1/@appdata/fnbox/deploy-backup/stage-hot-20261214-113511/backup/app-before-hot.tgz
```

## CLI 路径判断

1. `appcenter-cli install-fpk /vol1/1000/backups/fnbox_1.5.3_x86_signed.fpk` 在应用已安装状态下只输出 `Application [fnbox] is installed.`，随后 `appcenter-cli list`、`/vol1/@appcenter/fnbox/package.json` 和健康检查仍为 1.5.2，不能作为升级成功依据。
2. `appcenter-cli uninstall fnbox` 返回 `Failed to uninstall fnbox, please uninstall it from Web UI.`，CLI 不支持本次卸载。
3. 历史已验证 `appcenter-cli install-local -d <staging-dir> -a yes` 会先卸载旧应用，随后返回 `code 10237` 并回滚；本次未重复该死路。
4. 因此采用仓库内已有的 `deploy/remote/deploy-remote-hot.sh` 同类热更新路径：解包内层 `app.tgz`、校验原生 CLI 哈希、备份应用目录、覆盖应用文件、重启并冒烟。

## 实际热更新步骤

```bash
TS=20261214-113511
BACKUP_ROOT=/vol1/@appdata/fnbox/deploy-backup/stage-hot-$TS
STAGE=$BACKUP_ROOT/app
FPK=/vol1/1000/backups/fnbox_1.5.3_x86_signed.fpk
APP=/vol1/@appcenter/fnbox

mkdir -p "$BACKUP_ROOT/fpk" "$STAGE" "$BACKUP_ROOT/backup"
tar -xzf "$FPK" -C "$BACKUP_ROOT/fpk"
tar -xzf "$BACKUP_ROOT/fpk/app.tgz" -C "$STAGE"

# 原生 CLI 必须与现网一致，避免误覆盖架构不匹配二进制
sha256sum "$APP/server/bin/linux-x64/fnos-cli"
sha256sum "$STAGE/server/bin/linux-x64/fnos-cli"
# 两者均为 11a931792bb2b4f8a33c8515fc93275a1a1e5f47aa0e73dcd96b40e4215294bc

appcenter-cli stop fnbox
tar -czf "$BACKUP_ROOT/backup/app-before-hot.tgz" -C /vol1/@appcenter fnbox

cp -a "$STAGE/." "$APP/"
cp -a "$BACKUP_ROOT/fpk/cmd" "$BACKUP_ROOT/fpk/config" "$BACKUP_ROOT/fpk/wizard" \
      "$BACKUP_ROOT/fpk/ICON.PNG" "$BACKUP_ROOT/fpk/ICON_256.PNG" \
      "$BACKUP_ROOT/fpk/manifest" "$BACKUP_ROOT/fpk/app.tgz" "$APP/"
chown -R fnbox:fnbox "$APP"
chmod -R u+rwX,go+rX "$APP"
chmod 755 "$APP/cmd"/*
chmod 755 "$APP/server/bin/linux-x64/fnos-cli"

appcenter-cli start fnbox
```

启动后约 1 秒内 socket 健康检查返回 1.5.3。

## 冒烟结果

```text
GET /app/fnbox/api/health
200 {"ok":true,"version":"1.5.3","uptime":2.68955022}

GET /app/fnbox/
200，引用 /app/fnbox/assets/index-B1rXcwAx.js

GET /app/fnbox/api/v1/session       200 ok=true version=1.5.3
GET /app/fnbox/api/v1/nav            200 ok=true pages=36
GET /app/fnbox/api/v1/access-map     200 ok=true
GET /app/fnbox/api/v1/alerts         200 ok=true
GET /app/fnbox/api/v1/docker/containers 200 ok=true
```

进程与目录：

```text
1864829 fnbox /usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js
/vol1/@appcenter/fnbox/package.json version=1.5.3
```

外网入口 `https://www.xinz.fun:4443/app/fnbox/api/health` 在未携带飞牛会话令牌时由网关返回 `invalid token`；这是网关鉴权响应，不代表应用未启动。NAS 本机 Unix socket 健康检查是本次应用层部署的权威依据。

## 回滚方案

### 仅回滚应用目录

```bash
sudo appcenter-cli stop fnbox
sudo mv /vol1/@appcenter/fnbox \
  /vol1/1000/backups/fnbox-app-1.5.3-failed-$(date +%Y%m%d-%H%M%S)
sudo tar -xzf \
  /vol1/@appdata/fnbox/deploy-backup/stage-hot-20261214-113511/backup/app-before-hot.tgz \
  -C /vol1/@appcenter/
sudo chown -R fnbox:fnbox /vol1/@appcenter/fnbox
sudo appcenter-cli start fnbox
```

### 同时回滚数据与 appconf

```bash
sudo appcenter-cli stop fnbox
sudo tar -xf /vol1/1000/backups/fnbox-data-pre-1.5.3-deploy-20261214-113030.tar \
  -C /vol1/@appdata/
sudo chown -R fnbox:fnbox /vol1/@appdata/fnbox
sudo tar -xf /vol1/1000/backups/fnbox-appconf-pre-1.5.3-deploy-20261214-113030.tar \
  -C /vol1/@appconf/
sudo chown -R fnbox:fnbox /vol1/@appconf/fnbox
sudo chmod 600 /vol1/@appconf/fnbox/settings.json
sudo appcenter-cli start fnbox
```

## 后续注意

1. 本次未执行 `git push`；本地分支仍领先 `origin/feat/fnbox-ai-batch` 42 个提交。
2. `appcenter-cli list` 的版本元数据仍为 1.5.2；不要把该列表文案当作运行版本，应以 socket 健康检查、`package.json`、进程和前端资源为准。
3. 若后续通过飞牛 Web 应用中心重新安装/升级，应先重新备份 `@appcenter/fnbox`、`@appdata/fnbox`、`@appconf/fnbox`，并避免重复使用已验证失败的 `install-local` 路径。
4. 历史未跟踪截图 `docs/assets/task-b-nas-*.png` 仍未提交，本次未使用 `git add -A`。
