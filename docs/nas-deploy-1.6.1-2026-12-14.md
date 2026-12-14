# fnbox 1.6.1 NAS 部署与真机验收记录

> 时间：2026-12-14 17:17–17:22（Asia/Shanghai）
> 工作树：`/home/user/Doubao/chats/90371666548994/fnbox-v2`
> 分支：`feat/fnbox-ai-batch`
> 提交：`0d76cce`

## 1. 本次交付

- 网站列表新增“证书风险”统计卡：汇总 `warn/bad/missing` 证书数量，并显示 30 天内到期数量；点击可跳转证书管理。
- 删除站点由简单确认框升级为显式影响确认弹窗：
  - 明确配置会移动到网站引擎配置目录的 `.trash`，删除前语法检查，失败自动回滚；
  - 明确不会删除网站目录、证书、DNS 记录、反向代理上游或运行容器；
  - 默认保留 fnbox 配置备份，可勾选同时删除该站点的 fnbox 配置备份；
  - 必须输入 `DELETE` 才能提交。
- 后端删除动作继续复用既有白名单、审计和 `deleteBackups` 参数，未新增绕过路径。

## 2. 构建与测试

本地执行：

```bash
npm run typecheck
npm run build
npm test
```

结果：

- TypeScript 类型检查通过；
- 服务端与前端生产构建通过；
- UI 基础体检 100/100；
- Node 测试 **237/237 pass，0 fail**；
- 1.6.1 x86 FPK 构建并签名成功。

产物 SHA256：

| 产物 | SHA256 |
| --- | --- |
| `dist/fnbox_1.6.1_x86.fpk` | `379022c802bf00ef2978b4fe088b612eded119478342ef0746c064c6deef4291` |
| `dist/fnbox_1.6.1_app_x86.tgz` | `c0235bb8c19f0ce15aef0bdbffaa3ab102a071936cb5cbf3c9efb8fa5798a7a7` |
| `dist/fnbox_1.6.1_x86_signed.fpk` | `d79511371c3f4c43b9de97a1160baff9dc9ee6a7b00c8cb96f9fb356fd406b6c` |

## 3. NAS 部署事实

NAS：`seven@www.xinz.fun:22`，应用目录 `/vol1/@appcenter/fnbox`，数据目录 `/vol1/@appdata/fnbox`，配置目录 `/vol1/@appconf/fnbox`，Unix socket `/vol1/@appdata/fnbox/app.sock`。

- 上传包：`/vol1/1000/backups/fnbox_1.6.1_x86_signed.fpk`
- 远端 SHA256 与本地一致：`d79511371c3f4c43b9de97a1160baff9dc9ee6a7b00c8cb96f9fb356fd406b6c`
- 部署时间戳：`20261214-171722`
- 应用备份：`/vol1/1000/backups/fnbox-app-pre-1.6.1-deploy-20261214-171722.tar`（18M）
- 配置备份：`/vol1/1000/backups/fnbox-appconf-pre-1.6.1-deploy-20261214-171722.tar`（966B）
- 数据备份沿用 1.5.8 部署前完整备份；1.6.1 未执行数据结构迁移。
- 旧进程 PID：`2005373`（1.6.0）
- 新进程 PID：`2010448`（1.6.1）
- 健康检查约 3 秒返回 `1.6.1`。

## 4. NAS 真机冒烟

### 4.1 基础状态

```text
GET /app/fnbox/api/health
{"ok":true,"version":"1.6.1"}
```

### 4.2 站点接管扫描回归

`GET /api/v1/sites/inventory?refresh=1`：

```text
total=22 registered=1 external=19 global=2 conflicts=1
```

### 4.3 证书风险统计数据源

`GET /api/v1/sites/data?refresh=1`：

```text
sites=20 globals=2 certs=18 risk=0 expiring30=0 states={"ok":18,"warn":0,"bad":0,"missing":0}
```

当前 NAS 已扫描到的 18 张证书均为 `ok`，因此新统计卡显示 0 风险、0 个 30 天内到期；该结果只代表当前容器内证书探测结果，不替代证书中心的完整续签状态。

### 4.4 1.6.0 能力回归

- `GET /api/v1/sites/changes?file=bncr.xinz.fun.conf&domain=bncr.xinz.fun&limit=20` 返回 14 条事件，最新事件为 `sites.inventory-import`。
- `GET /api/v1/sites/logs?file=1p.xinz.fun.conf&tail=100` 返回 60 行：access 59、error 1、4xx 1。

### 4.5 前端资源

入口资源：

```text
assets/index-DWAbOjrj.js
SHA256: 021d275e4dbb23763729d7c3c948d480875d858b74e5a9c7d84e2731364b2b3a
```

站点页懒加载资源：

```text
assets/SitesPage-Dha45P5_.js
SHA256: 210937665a5849ebbf72a28ab808d730d4086dd5107f0b9985ceb6d804c0cd48
```

NAS HTTP 响应与应用目录文件 SHA256 一致；站点页资源中可检索到：

```text
证书风险
同时删除该站点的 fnbox 配置备份
输入 DELETE 确认删除配置
不会删除网站目录、证书、DNS 记录
```

## 5. 本地验证边界

1.6.1 本地隔离服务曾在 `127.0.0.1:18623` 启动，健康检查返回 `1.6.1`。云主机没有 Docker Socket，站点快照接口按设计返回 `FNBOX_CAPABILITY`，因此本地浏览器只验证了外壳与降级状态；证书统计卡和删除弹窗的运行时点击以单元/契约测试、生产构建和 NAS 静态资源冒烟共同覆盖。

本次未在 NAS 执行任何真实站点删除、备份删除、配置修改或引擎 reload。

## 6. 回滚方式

1. 停止 fnbox：

```bash
sudo -n -u fnbox env TRIM_APPDEST=/vol1/@appcenter/fnbox TRIM_PKGVAR=/vol1/@appdata/fnbox TRIM_PKGETC=/vol1/@appconf/fnbox /vol1/@appcenter/fnbox/cmd/stop
```

2. 恢复 1.6.1 部署前应用备份：

```bash
sudo -n tar -xzf /vol1/1000/backups/fnbox-app-pre-1.6.1-deploy-20261214-171722.tar -C /vol1/@appcenter
```

3. 如配置被改动，恢复：

```bash
sudo -n tar -xzf /vol1/1000/backups/fnbox-appconf-pre-1.6.1-deploy-20261214-171722.tar -C /vol1/@appconf
```

4. 修正属主并启动：

```bash
sudo -n chown -R fnbox:fnbox /vol1/@appcenter/fnbox
sudo -n -u fnbox env TRIM_APPDEST=/vol1/@appcenter/fnbox TRIM_PKGVAR=/vol1/@appdata/fnbox TRIM_PKGETC=/vol1/@appconf/fnbox /vol1/@appcenter/fnbox/cmd/main start
```

本次未迁移数据结构；如需完整回到 1.5.8 数据状态，可使用 1.5.8 部署前的 1.8G 数据备份。

## 7. 后续建议

- 证书风险卡可继续接入证书到期通知、占用站点关系和续签任务记录。
- 站点列表可增加跨站点最近变更总览和标签筛选。
- 删除站点可进一步纳入统一计划预演，将配置回收站、可选备份删除和审计影响统一展示。
- 未执行 `git push`；未跟踪的历史截图未加入提交。
