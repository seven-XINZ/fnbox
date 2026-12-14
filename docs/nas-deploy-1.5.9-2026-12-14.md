# fnbox 1.5.8 / 1.5.9 NAS 部署与真机验收记录

> 时间：2026-12-14 16:50–16:55（Asia/Shanghai）
> 工作树：`/home/user/Doubao/chats/90371666548994/fnbox-v2`
> 分支：`feat/fnbox-ai-batch`
> 提交：`75d8bef`、`3cb8a91`

## 1. 本次交付

- 新增现有站点只读接管扫描、冲突分组、登记导入与审计。
- 服务管理改为嵌套导航：网站、Docker、数据库、终端；网站下包含站点、证书、ACME/DNS、模板、运行环境、网站日志。
- 网站日志独立 Tab，支持站点选择、行数、关键字过滤、刷新和下载。
- Docker 与网站页面支持 `?tab=` 深链和内部 Tab 同步。
- 修复 `proxy_ssl_server_name on` 被误识别为 `server_name` 的问题，并补充回归测试。

## 2. 构建与测试

本地执行：

```bash
npm run typecheck
npm run build
npm test
```

结果：

- TypeScript 编译通过；
- 服务端与前端生产构建通过；
- Node 测试 **230/230 pass，0 fail**；
- 1.5.9 签名 FPK 构建成功。

1.5.9 产物：

| 产物 | SHA256 |
| --- | --- |
| `dist/fnbox_1.5.9_x86.fpk` | `6716ba8e7b33423826b5158a92f50e16697b4a0242945409ef5c0f7a4f4c5215` |
| `dist/fnbox_1.5.9_x86_signed.fpk` | `4f42576f3a9562fc5e74d97784220bb0cc880ce9a3194df937a523eac12d97a5` |
| `dist/fnbox_1.5.9_app_x86.tgz` | `a390e7ef0403a28a18445cc1eb6fc6b44c12b4b3f0efd41fd50c04068fafc2fc` |

## 3. NAS 部署事实

NAS：`seven@www.xinz.fun:22`，应用目录 `/vol1/@appcenter/fnbox`，数据目录 `/vol1/@appdata/fnbox`，配置目录 `/vol1/@appconf/fnbox`，Unix socket `/vol1/@appdata/fnbox/app.sock`。

### 3.1 1.5.8 热更新

- 时间戳：`20261214-164045`
- 旧进程 PID：`1966990`
- 新进程 PID：`1995889`
- 备份：
  - `/vol1/1000/backups/fnbox-app-pre-1.5.8-deploy-20261214-164045.tar`（17M）
  - `/vol1/1000/backups/fnbox-data-pre-1.5.8-deploy-20261214-164045.tar`（1.8G）
  - `/vol1/1000/backups/fnbox-appconf-pre-1.5.8-deploy-20261214-164045.tar`（966B）
- 1.5.8 签名包：`/vol1/1000/backups/fnbox_1.5.8_x86_signed.fpk`

### 3.2 1.5.9 热更新

1.5.8 真机扫描发现 `proxy_ssl_server_name` 误解析后，立即修复并发布 1.5.9。

- 上传包：`/vol1/1000/backups/fnbox_1.5.9_x86_signed.fpk`
- 远端 SHA256 与本地一致：`4f42576f3a9562fc5e74d97784220bb0cc880ce9a3194df937a523eac12d97a5`
- 应用备份：`/vol1/1000/backups/fnbox-app-pre-1.5.9-deploy-20261214-165035.tar`（18M）
- 配置备份：`/vol1/1000/backups/fnbox-appconf-pre-1.5.9-deploy-20261214-165035.tar`（966B）
- 数据备份沿用 1.5.8 部署前完整备份；1.5.9 未执行数据结构迁移。
- 旧进程 PID：`1995889`
- 新进程 PID：`1998344`
- 健康检查约 3 秒返回 `1.5.9`。

## 4. NAS 真机冒烟

### 4.1 基础接口

```text
GET /app/fnbox/api/health
{"ok":true,"version":"1.5.9"}
```

会话接口使用网关只读身份头验证：

```text
x-trim-userid: seven
x-trim-username: seven
x-trim-isadmin: 1
```

返回主体：`seven`，来源 `gateway`，`isAdmin=true`。

### 4.2 站点接管扫描

`GET /api/v1/sites/inventory?refresh=1` 结果：

- 总计 22 项；
- 业务站点配置 20 项；
- 全局配置 2 项；
- 初始登记 0 项；
- 未解析 0 项；
- 1.5.9 修复后 `1p.xinz.fun` 域名只解析为 `1p.xinz.fun`，不再产生 `on` 假冲突。

剩余 1 个冲突为真实配置重复：

```text
domain: lizi.xinz.fun
files: lizi.xinz.fu.conf, lizi.xinz.fun.conf
```

其中 `lizi.xinz.fu.conf` 文件名存在拼写异常，需要后续在站点管理中人工确认是否为废弃配置；本次不自动删除或修改。

### 4.3 受控登记导入

选择低风险静态站点 `bncr.xinz.fun.conf` 做导入闭环验证。导入请求要求管理员、CSRF 与 `confirm: "APPLY"`。

结果：

- 接口返回 `imported: ["bncr.xinz.fun.conf"]`；
- 扫描汇总变为 `registered=1`、`external=19`；
- 登记文件：`/vol1/@appdata/fnbox/sites-inventory.json`；
- 审计动作：`sites.inventory-import`，actor=`seven`，包含 `imported` 与 `skipped`；
- 源配置文件 `bncr.xinz.fun.conf` 导入前后 `mtime`、大小和 SHA256 完全一致；
- 未修改网站引擎配置，未执行 reload，未删除任何站点文件。

### 4.4 网站数据与前端资源

`GET /api/v1/sites/data?refresh=1`：

- 业务站点 20 个；
- 全局配置 2 个；
- 网站引擎容器状态为 `Up 12 days`。

前端入口资源：

```text
assets/index-C_K6VxPG.js
```

NAS 实际文件与 HTTP 响应 SHA256 均为：

```text
1cd888467c031e0695b50dc32ed6bc137d002392701585f6564ee2bfc15a4438
```

## 5. 本地隔离浏览器冒烟

使用临时数据目录和独立端口启动 1.5.9：

```bash
FNBOX_DEV_IDENTITY=1 \
FNBOX_ACCESS_MODE=port \
TRIM_SERVICE_PORT=18621 \
TRIM_PKGVAR=/tmp/fnbox-local-159-var \
TRIM_PKGETC=/tmp/fnbox-local-159-etc \
FNBOX_SOCKETS=/tmp/fnbox-local-159.sock \
npm start
```

浏览器验证：

- `/#/sites?tab=certs` 可直接打开证书 Tab；
- 左侧“服务管理”展开，网站与 Docker 均为嵌套父项；
- 网站子菜单显示站点、证书、ACME/DNS、模板、运行环境、网站日志；
- 点击 Docker“容器”子菜单后进入 `/#/docker?tab=containers`，容器 Tab 与筛选栏正常渲染；
- `/#/sites?tab=logs` 显示站点选择、日志行数、关键字、刷新和下载控件；本地无网站引擎时刷新与下载保持禁用，符合降级预期。

## 6. 回滚方式

1. 停止 fnbox：

```bash
sudo -n -u fnbox env TRIM_APPDEST=/vol1/@appcenter/fnbox TRIM_PKGVAR=/vol1/@appdata/fnbox TRIM_PKGETC=/vol1/@appconf/fnbox /vol1/@appcenter/fnbox/cmd/stop
```

2. 恢复 1.5.9 部署前应用备份：

```bash
sudo -n tar -xzf /vol1/1000/backups/fnbox-app-pre-1.5.9-deploy-20261214-165035.tar -C /vol1/@appcenter
```

3. 如配置被改动，恢复：

```bash
sudo -n tar -xzf /vol1/1000/backups/fnbox-appconf-pre-1.5.9-deploy-20261214-165035.tar -C /vol1/@appconf
```

4. 修正属主并启动：

```bash
sudo -n chown -R fnbox:fnbox /vol1/@appcenter/fnbox
sudo -n -u fnbox env TRIM_APPDEST=/vol1/@appcenter/fnbox TRIM_PKGVAR=/vol1/@appdata/fnbox TRIM_PKGETC=/vol1/@appconf/fnbox /vol1/@appcenter/fnbox/cmd/main start
```

本次 1.5.9 未迁移数据结构；如需完整回到 1.5.8 数据状态，可使用 1.5.8 部署前的 1.8G 数据备份。

## 7. 未完成与边界

- 未执行 `git push`。
- 未跟踪的历史截图未加入提交。
- 未自动处理 `lizi.xinz.fun` 重复配置，避免在未确认业务归属时删除生产站点。
- 站点登记导入当前只写 fnbox 自有登记文件和审计，不回写网站引擎配置；后续可继续做登记站点的详情、同步状态和受控配置编辑闭环。
