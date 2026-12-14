# fnbox 1.5.7 NAS 部署与 1p 入口验收记录

> 时间：2026-12-14 15:31–15:42（Asia/Shanghai）
> 主机：`xinz-fnos`（`192.168.3.20`）
> 分支：`feat/fnbox-ai-batch`
> 功能提交：`e95c80b feat(sites): align website logs and settings`

## 1. 结论

1.5.7 已通过全量测试、UI 体检和生产构建，签名 FPK 已上传 NAS，并通过应用自身 `cmd/stop` / `cmd/main start` 完成热更新。

- NAS socket 健康检查：`{"ok":true,"version":"1.5.7"}`
- 实际 Node 进程：`fnbox 1966990 /usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js`
- 前端资源 hash 与本地构建一致。
- NAS 真机只读站点数据：19 个业务站点、2 个全局配置；OpenResty 容器 `参考面板-openresty-dBxw` 保持 running。
- 站点日志只读接口可返回 access/error 日志；未在生产执行日志清空。
- `https://1p.xinz.fun:4443/login` 已直达 NAS 参考面板 v2 登录页；该入口反代到 参考面板 核心 `https://127.0.0.1:26911`，不是 fnbox socket 直暴露。

## 2. 构建与测试

本地执行 `npm test` 与 `npm run build:fpk -- --platform x86`：

- TypeScript、服务端 bundle、Vite 构建通过；
- UI 基础体检：100/100，0 FAIL / 0 WARN；
- Node 测试：224/224 pass，0 fail；
- 1.5.7 新增站点设置、日志工作台、负载均衡、CORS、真实 IP、PHP、分组筛选和 `logs-clear` 契约覆盖。

产物 SHA256：

```text
dist/fnbox_1.5.7_x86.fpk
3731087fa9d415412c7dfbb3d89db9e6046eb9a4ae58dd00b6451d2ed15c44e9

dist/fnbox_1.5.7_x86_signed.fpk
253586cdcaaa7bac300f60c0aadf5bf67119e7318ba77b73b45dc5210cfafea4

dist/fnbox_1.5.7_app_x86.tgz
3b9b26ed62aea0e96a8468f168f0da1f31b60350fe1758f4557bb730c83f572e
```

签名使用本机开发者证书，签名后上传到：

```text
/vol1/1000/backups/fnbox_1.5.7_x86_signed.fpk
253586cdcaaa7bac300f60c0aadf5bf67119e7318ba77b73b45dc5210cfafea4
```

## 3. 部署前备份

时间戳：`20261214-153109`。

```text
/vol1/1000/backups/fnbox-app-pre-1.5.7-deploy-20261214-153109.tar       17M
/vol1/1000/backups/fnbox-data-pre-1.5.7-deploy-20261214-153109.tar      1.8G
/vol1/1000/backups/fnbox-appconf-pre-1.5.7-deploy-20261214-153109.tar   966B
```

三个备份均通过 `tar -tf` 完整性检查。数据备份排除运行时 `app.sock` 与 `app.pid`，tar 对 socket 的 `socket ignored` 提示属于预期。

热更新暂存目录：`/vol1/@appdata/fnbox/deploy-backup/stage-hot-20261214-153109/`，其中包含 `fpk/`、`app/` 和 `backup/app-before-hot.tgz`。

## 4. 热更新步骤

```bash
TS=20261214-153109
FPK=/vol1/1000/backups/fnbox_1.5.7_x86_signed.fpk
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

sudo -n -u fnbox env TRIM_APPDEST="$APP_DIR" TRIM_PKGVAR="$DATA_DIR" \
  TRIM_PKGETC="$ETC_DIR" "$APP_DIR/cmd/stop"
sleep 2
sudo -n cp -a "$STAGE/fpk/." "$APP_DIR/"
sudo -n cp -a "$STAGE/app/." "$APP_DIR/"
sudo -n chown -R fnbox:fnbox "$APP_DIR"
sudo -n -u fnbox env TRIM_APPDEST="$APP_DIR" TRIM_PKGVAR="$DATA_DIR" \
  TRIM_PKGETC="$ETC_DIR" "$APP_DIR/cmd/main" start
```

停止前旧进程为 1.5.6 PID `1947505`；启动后实际 Node 进程为 PID `1966990`，约 4 秒内 socket 健康检查返回 1.5.7。

## 5. 部署后冒烟

### 5.1 健康、版本与资源

```text
GET /app/fnbox/api/health
200 {"ok":true,"version":"1.5.7"}

/vol1/@appcenter/fnbox/package.json version=1.5.7
/vol1/@appcenter/fnbox/manifest version=1.5.7
```

前端资源：

```text
assets/index-Cktz351s.js
0d061579702792a03df0f53e5652e7ceef26f10eeaf6d22f9d7c44e484bac461

assets/index-CWbKZidt.css
efca6fef02bdd745ca9a19268878da860bd21867d6b6242a21b44467ba39d599

assets/SitesPage-CSq4Hmxg.js
783dd1f23443368a07a84002374aaae1c0e1a15ccdade11d9a6b2ca3b43aef35
```

NAS 本机通过 Unix socket 拉取的资源 SHA256 与本地构建一致。`SitesPage-CSq4Hmxg.js` 中命中 `负载均衡`、`真实 IP`、`PHP`、`全部分组`、`清空日志`、`logs-clear` 标记。

原生 CLI 哈希保持不变：

```text
11a931792bb2b4f8a33c8515fc93275a1a1e5f47aa0e73dcd96b40e4215294bc
/vol1/@appcenter/fnbox/server/bin/linux-x64/fnos-cli
```

### 5.2 真机只读 API

通过 NAS 本机 Unix socket 携带网关身份头验证：

- `GET /api/v1/session`：`ok=true`，principal=`seven`，`source=gateway`，`isAdmin=true`，版本 `1.5.7`。
- `GET /api/v1/sites/data?refresh=1`：OpenResty 容器 `参考面板-openresty-dBxw`，镜像 `reference-panel/openresty:1.31.9.1-2-1-noble`，状态 `running`，配置目录 `/usr/local/openresty/nginx/conf/conf.d`；业务站点 19 个、全局配置 2 个。
- `GET /api/v1/sites/logs?file=api.xinz.fun.conf&tail=20`：返回 access/error 两个日志文件，`ok=true`；未执行清空。

### 5.3 数据保留

以下文件均存在，属主/权限保持为 `fnbox` 或应用配置目录既有安全权限：

```text
/vol1/@appdata/fnbox/secrets.key
/vol1/@appdata/fnbox/ssh-hosts.json
/vol1/@appdata/fnbox/ai-sessions.json
/vol1/@appdata/fnbox/plans.json
/vol1/@appconf/fnbox/settings.json
```

## 6. `1p.xinz.fun:4443` 入口

### 6.1 现场判断

NAS 参考面板 核心为宿主进程 `/usr/bin/reference-panel-core`，监听 `*:26911` HTTPS。`https://127.0.0.1:26911/` 带 `Host: 1p.xinz.fun` 时返回 参考面板 v2 SPA；其他 Host 返回 `Access Temporarily Unavailable`。因此 `1p.xinz.fun:4443` 配置为 参考面板 核心的公网 TLS 入口，而不是 fnbox 入口。

### 6.2 配置与备份

新增配置：

```text
/vol1/1000/docker/reference-panel/www/conf.d/1p.xinz.fun.conf
SHA256 ceb3191d1a3af5db16bff3eedc4c0d96acf53c7bf9a9f11a7678ff535d5c74e1
```

仓库内副本：`docs/assets/nas-1p.xinz.fun.conf`。写入前备份：

```text
/vol1/1000/backups/conf.d-pre-1p-20261214-154002.tar
/vol1/1000/backups/conf.d-pre-1p-20261214-154031.tar
/vol1/1000/backups/1p.xinz.fun.conf.pre-20261214-154031
```

配置要点：监听 `8080` 与 `4444 ssl proxy_protocol`；`server_name 1p.xinz.fun`；复用 `*.xinz.fun` Let's Encrypt 证书；`location /` 反代到 `https://127.0.0.1:26911`；透传 `Host`、`X-Forwarded-Proto`、`X-Forwarded-Port`、WebSocket 头；上游 TLS 使用 `proxy_ssl_server_name on`、`proxy_ssl_name 1p.xinz.fun`、`proxy_ssl_verify off`；日志目录为 `/vol1/1000/docker/reference-panel/www/sites/1p.xinz.fun/log`。

首次配置曾因 `proxy_pass` 放在 server 块导致 `nginx -t` 失败；当时未 reload，运行中的 OpenResty 未受影响。改为 `location /` 后校验通过并 reload。

### 6.3 验收

- NAS 本机：`https://1p.xinz.fun:4443/` 返回 HTTP/2 200、5908 bytes、`<title>loading...</title>`。
- 静态资源：`/assets/js/index-CtkHdder.js` 返回 200、289027 bytes、`text/javascript`。
- 外网 IPv4：`https://1p.xinz.fun:4443/` 返回 200，证书为 Let's Encrypt `*.xinz.fun`，有效期至 2027-01-18。
- NAS 本机 IPv6：`curl -6` 返回 200、5908 bytes。
- 浏览器：`https://1p.xinz.fun:4443/login` 标题为 `参考面板`，显示用户名、密码和登录按钮。
- 抽样既有站点未被新 server 抢占：`api.xinz.fun` 仍返回 One API，`www.xinz.fun` 仍返回飞牛 fnOS 页面。

### 6.4 回滚

```bash
sudo -n cp /vol1/1000/backups/1p.xinz.fun.conf.pre-20261214-154031 \
  /vol1/1000/docker/reference-panel/www/conf.d/1p.xinz.fun.conf
sudo -n docker exec 参考面板-openresty-dBxw nginx -t
sudo -n docker exec 参考面板-openresty-dBxw nginx -s reload
```

完全移除：

```bash
sudo -n rm /vol1/1000/docker/reference-panel/www/conf.d/1p.xinz.fun.conf
sudo -n docker exec 参考面板-openresty-dBxw nginx -t
sudo -n docker exec 参考面板-openresty-dBxw nginx -s reload
```

## 7. fnbox 回滚

### 7.1 仅回滚应用目录

```bash
sudo -n -u fnbox env TRIM_APPDEST=/vol1/@appcenter/fnbox \
  TRIM_PKGVAR=/vol1/@appdata/fnbox TRIM_PKGETC=/vol1/@appconf/fnbox \
  /vol1/@appcenter/fnbox/cmd/stop

sudo -n mv /vol1/@appcenter/fnbox \
  /vol1/1000/backups/fnbox-app-1.5.7-failed-$(date +%Y%m%d-%H%M%S)

sudo -n tar -xzf \
  /vol1/@appdata/fnbox/deploy-backup/stage-hot-20261214-153109/backup/app-before-hot.tgz \
  -C /vol1/@appcenter/

sudo -n chown -R fnbox:fnbox /vol1/@appcenter/fnbox

sudo -n -u fnbox env TRIM_APPDEST=/vol1/@appcenter/fnbox \
  TRIM_PKGVAR=/vol1/@appdata/fnbox TRIM_PKGETC=/vol1/@appconf/fnbox \
  /vol1/@appcenter/fnbox/cmd/main start
```

### 7.2 同时回滚数据与 appconf

```bash
sudo -n -u fnbox env TRIM_APPDEST=/vol1/@appcenter/fnbox \
  TRIM_PKGVAR=/vol1/@appdata/fnbox TRIM_PKGETC=/vol1/@appconf/fnbox \
  /vol1/@appcenter/fnbox/cmd/stop

sudo -n tar -xf /vol1/1000/backups/fnbox-data-pre-1.5.7-deploy-20261214-153109.tar \
  -C /vol1/@appdata/
sudo -n chown -R fnbox:fnbox /vol1/@appdata/fnbox

sudo -n tar -xf /vol1/1000/backups/fnbox-appconf-pre-1.5.7-deploy-20261214-153109.tar \
  -C /vol1/@appconf/
sudo -n chown -R fnbox:fnbox /vol1/@appconf/fnbox
sudo -n chmod 600 /vol1/@appconf/fnbox/settings.json

sudo -n -u fnbox env TRIM_APPDEST=/vol1/@appcenter/fnbox \
  TRIM_PKGVAR=/vol1/@appdata/fnbox TRIM_PKGETC=/vol1/@appconf/fnbox \
  /vol1/@appcenter/fnbox/cmd/main start
```

## 8. 边界与后续

1. 本次未执行 `git push`；本地提交 `e95c80b` 仍在 `feat/fnbox-ai-batch`。
2. 未在 NAS 生产执行真实建站、证书绑定、DNS 写入、备份恢复、容器重建或日志清空。
3. `1p.xinz.fun:4443` 已暴露 参考面板 登录页；登录认证仍由 参考面板 自身负责，未在本次操作中输入或保存凭据。
4. fnbox 外网入口仍走 `https://www.xinz.fun:4443/app/fnbox/` 与飞牛网关会话；未绕过飞牛身份层。
5. 历史未跟踪截图 `docs/assets/task-b-nas-*.png` 未加入提交。
