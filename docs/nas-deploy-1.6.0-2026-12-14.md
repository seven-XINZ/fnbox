# fnbox 1.6.0 NAS 部署与真机验收记录

> 时间：2026-12-14 17:07–17:12（Asia/Shanghai）
> 工作树：`/home/user/Doubao/chats/90371666548994/fnbox-v2`
> 分支：`feat/fnbox-ai-batch`
> 提交：`a0dbc98`

## 1. 本次交付

- 网站日志新增时间范围选择：全部最近行数、最近 15 分钟、1 小时、24 小时。
- 日志摘要聚合总行数、访问/错误行数、4xx/5xx、状态码分布、错误级别和最近异常。
- 新增“AI 诊断”入口：复制当前站点日志诊断摘要并打开 AI 助手，不自动执行写操作。
- 新增“变更时间线”视图：聚合站点审计记录与站点配置备份，覆盖保存、重载、启停、备份、恢复、删除、访问控制、证书、接管登记和日志清理等动作。
- 新增只读接口：
  - `GET /api/v1/sites/logs?file=...&tail=...&since=...`
  - `GET /api/v1/sites/changes?file=...&domain=...&limit=...`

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
- Node 测试 **236/236 pass，0 fail**；
- UI 基础体检通过；
- 1.6.0 签名 FPK 构建成功。

1.6.0 产物：

| 产物 | SHA256 |
| --- | --- |
| `dist/fnbox_1.6.0_x86.fpk` | `f9e4e7acdbe1cc92119f53766c5c4dd9cc8d190ad4f606a82fffb80c825440ec` |
| `dist/fnbox_1.6.0_x86_signed.fpk` | `d8e27ff94c64c096da3bfea303e8a42f7c7af881e239c0da61fa4dc16e8f33b1` |
| `dist/fnbox_1.6.0_app_x86.tgz` | `d3e1f31bcdc75f666fe839ac4279e17b578017a0ac489cc1f9cbd6a951930b1f` |

## 3. NAS 部署事实

NAS：`seven@www.xinz.fun:22`，应用目录 `/vol1/@appcenter/fnbox`，数据目录 `/vol1/@appdata/fnbox`，配置目录 `/vol1/@appconf/fnbox`，Unix socket `/vol1/@appdata/fnbox/app.sock`。

- 上传包：`/vol1/1000/backups/fnbox_1.6.0_x86_signed.fpk`
- 远端 SHA256 与本地一致：`d8e27ff94c64c096da3bfea303e8a42f7c7af881e239c0da61fa4dc16e8f33b1`
- 部署时间戳：`20261214-170729`
- 应用备份：`/vol1/1000/backups/fnbox-app-pre-1.6.0-deploy-20261214-170729.tar`（18M）
- 配置备份：`/vol1/1000/backups/fnbox-appconf-pre-1.6.0-deploy-20261214-170729.tar`（966B）
- 数据备份沿用 1.5.8 部署前完整备份；1.6.0 未执行数据结构迁移。
- 旧进程 PID：`1998344`（1.5.9）
- 新进程 PID：`2005373`（1.6.0）
- 健康检查约 3 秒返回 `1.6.0`。

## 4. NAS 真机冒烟

### 4.1 基础状态

```text
GET /app/fnbox/api/health
{"ok":true,"version":"1.6.0"}
```

网关只读身份头：

```text
x-trim-userid: seven
x-trim-username: seven
x-trim-isadmin: 1
```

### 4.2 站点接管扫描回归

`GET /api/v1/sites/inventory?refresh=1`：

```text
total=22 registered=1 external=19 global=2 conflicts=1
```

其中已登记站点为 1.5.9 阶段受控导入的 `bncr.xinz.fun.conf`；剩余冲突仍为 `lizi.xinz.fun` 的两个配置文件，本次不自动处理。

### 4.3 站点变更时间线

`GET /api/v1/sites/changes?file=bncr.xinz.fun.conf&domain=bncr.xinz.fun&limit=20` 返回 14 条事件，动作包括：

```text
sites.inventory-import
sites.batch.enable
sites.batch.disable
sites.default
sites.access-clear
sites.access
certs.adopted
sites.save
```

时间线只读取 fnbox 审计与备份元数据，不修改站点配置。

### 4.4 真实站点日志摘要

使用只读日志接口验证三个业务站点，未执行清空、下载或配置写入：

| 站点 | 日志行数 | 访问 | 错误 | 4xx | 5xx | 主要状态码 | 最近异常 |
| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| `1p.xinz.fun.conf` | 60 | 59 | 1 | 1 | 0 | 200=57，301=1，400=1 | 2 |
| `www.xinz.fun.conf` | 148 | 100 | 48 | 2 | 0 | 200=90，101=6，204=1，308=1，404=1 | 8 |
| `api.xinz.fun.conf` | 200 | 100 | 100 | 0 | 0 | 200=100 | 8 |

说明：错误日志行数包含 Nginx/OpenResty error log 中的 warn/error 等条目；摘要用于定位异常，不代表所有错误均为站点故障。

### 4.5 前端资源

前端入口：

```text
assets/index-JXLuBmZV.js
```

NAS HTTP 响应与应用目录文件 SHA256 均为：

```text
15eacaa48bdd7d1b722ac80e18f7149a9bcb92f46cec58204c9a9d15321148ae
```

## 5. 本地隔离浏览器冒烟

使用临时数据目录和独立端口启动 1.6.0：

```bash
FNBOX_DEV_IDENTITY=1 \
FNBOX_ACCESS_MODE=port \
TRIM_SERVICE_PORT=18622 \
TRIM_PKGVAR=/tmp/fnbox-local-160-var \
TRIM_PKGETC=/tmp/fnbox-local-160-etc \
FNBOX_SOCKETS=/tmp/fnbox-local-160.sock \
npm start
```

浏览器验证：

- `/#/sites?tab=logs` 正常打开网站日志页；
- “日志诊断”视图显示站点、行数、时间范围、关键字、刷新、下载和 AI 诊断控件；
- “变更时间线”视图可切换，显示站点选择器和刷新按钮；
- 本地无网站引擎和站点数据时，控件保持降级禁用，不伪造日志或变更记录。

## 6. 回滚方式

1. 停止 fnbox：

```bash
sudo -n -u fnbox env TRIM_APPDEST=/vol1/@appcenter/fnbox TRIM_PKGVAR=/vol1/@appdata/fnbox TRIM_PKGETC=/vol1/@appconf/fnbox /vol1/@appcenter/fnbox/cmd/stop
```

2. 恢复 1.6.0 部署前应用备份：

```bash
sudo -n tar -xzf /vol1/1000/backups/fnbox-app-pre-1.6.0-deploy-20261214-170729.tar -C /vol1/@appcenter
```

3. 如配置被改动，恢复：

```bash
sudo -n tar -xzf /vol1/1000/backups/fnbox-appconf-pre-1.6.0-deploy-20261214-170729.tar -C /vol1/@appconf
```

4. 修正属主并启动：

```bash
sudo -n chown -R fnbox:fnbox /vol1/@appcenter/fnbox
sudo -n -u fnbox env TRIM_APPDEST=/vol1/@appcenter/fnbox TRIM_PKGVAR=/vol1/@appdata/fnbox TRIM_PKGETC=/vol1/@appconf/fnbox /vol1/@appcenter/fnbox/cmd/main start
```

本次未迁移数据结构；如需完整回到 1.5.8 数据状态，可使用 1.5.8 部署前的 1.8G 数据备份。

## 7. 边界与后续

- 未执行 `git push`。
- 未跟踪的历史截图未加入提交。
- 未自动处理 `lizi.xinz.fun` 重复配置。
- 日志时间范围当前基于最近读取的最多 2000 行进行过滤；超大规模历史日志的服务端分页和时间索引可作为后续增强。
- 变更时间线当前聚合 fnbox 审计与站点备份；网站引擎自身配置文件的外部修改尚未纳入文件哈希/ mtime 漂移检测。
