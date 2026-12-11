# 任务 A 验收记录：应用中心支持 fnpack.json 外部应用源

- 分支：`feat/fnbox-ai-batch`
- 版本：`1.1.0`
- 验收日期：2026-12-11
- 范围：fnpack.json 外部源管理、条件同步、缓存降级、安全下载、安装预览/APPLY 链路、审计、OpenAPI、测试与双架构 FPK。

## 1. 完成结论

任务 A 的代码、自动化测试、本地浏览器验收、双架构 FPK 构建与验收文档已完成。

本地 VM 已使用两个真实 fnpack 源载荷完成“添加 → 同步 → 列表 → 筛选/详情”，并使用由 `EWEDLCM/FnDepot` 真实载荷派生的本地确定性 FPK 夹具完成“预览 → APPLY → 下载 → 大小/SHA256 校验 → 假 fnos-cli 安装 → 审计 → 安装后读回”的完整服务端链路。

**未完成项（按硬边界停下报告）**：未在飞牛 NAS 生产环境安装真实第三方 FPK。原因是生产 `settings.adminPasswordHash` 已设置，当前没有管理员口令明文；直接绕过口令或用 SSH 手工安装会破坏文档要求的 `preview → APPLY → 口令 → apply → 审计 → 读回` 链路。需要用户在 NAS 浏览器中完成真机验收，或提供可安全使用的管理员确认方式与明确可信的 FPK/源。

## 2. 改动文件

### 新增

- `src/core/net-safe.ts`：HTTP/HTTPS URL 校验、私网/环回/链路本地/云元数据拦截、DNS 固定与手动重定向控制。
- `src/domain/fnpack-sources.ts`：fnpack 源 CRUD、同步、ETag/Last-Modified、缓存、解析、preview/apply、下载校验、审计与安装读回。
- `tests/unit/fnpack-sources.test.mjs`：fnpack 解析、端口归一化、架构、安全策略、CRUD、304、安装预览与 APPLY 链路测试。
- `tests/unit/appstore-stats.test.mjs`：fnpack 与原生/GitHub 应用合并后的已安装/可更新物理应用去重统计测试。
- `docs/acceptance-task-a.md`：本验收记录。
- `docs/assets/task-a-*.png/json/jsonl/log`：本地验收截图、审计摘录、CLI 日志、源同步摘要、浏览器路由冒烟结果与测试/构建日志。

### 修改

- `src/server.ts`：新增 fnpack 源与安装 preview/apply 路由；管理员口令从恒真改为读取 `settings.adminPasswordHash` 并调用 `verifyPassword`。
- `src/domain/appstore.ts`：合并 fnpack 应用与源健康状态，新增 `fnpack` 统计；已安装/可更新按物理应用去重。
- `web/src/pages/AppStorePage.vue`：新增“源管理”子页、源表单、同步/启停/删除、来源筛选、fnpack 卡片与详情、安装预览弹窗和 APPLY/口令确认。
- `tests/contract.test.mjs`：新增 fnpack OpenAPI/路由契约断言。
- `tests/integration.test.mjs`：新增 fnpack 源 CRUD、同步、缓存与 preview 授权路由集成测试。
- `openapi.json`：新增 6 个路径键、8 个操作和 4 个 fnpack schema；当前共 60 个路径、62 个操作、9 个 schema，仅新增。
- `CHANGELOG.md`、`README.md`、`package.json`、`src/config.ts`、`manifest`：更新 1.1.0 说明、版本号与 FPK 文件名。

未新增运行时依赖；未修改现有路由名、`data-page` 标识或既有 API 字段。

## 3. 接口与数据落盘

### 新增接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/appstore/fnpack-sources` | 源列表与缓存健康状态 |
| POST | `/api/v1/appstore/fnpack-sources` | 新增源，字段含名称、URL、类型、优先级、启用、允许内网 |
| PATCH | `/api/v1/appstore/fnpack-sources/:id` | 编辑源 |
| DELETE | `/api/v1/appstore/fnpack-sources/:id` | 删除源登记与本地索引缓存 |
| POST | `/api/v1/appstore/fnpack-sources/:id/sync` | 手动同步，失败自动降级缓存 |
| GET | `/api/v1/appstore/fnpack-sources/:id/cache` | 读取本地缓存 |
| POST | `/api/v1/appstore/fnpack-install/preview` | 服务端重算安装预览 |
| POST | `/api/v1/appstore/fnpack-install/apply` | APPLY 确认词、管理员口令、下载校验、安装、审计与读回 |

### 生产数据位置

- 源配置：`/vol1/@appdata/fnbox/fnpack-sources.json`
- 索引缓存：`/vol1/@appdata/fnbox/sources/<sourceId>.json`
- 下载目录：`/vol1/@appdata/fnbox/sources/downloads/`
- 临时目录：`/vol1/@appdata/fnbox/sources/tmp/`

缓存文件记录源 URL、拉取时间、响应 sha256、ETag/Last-Modified、应用列表与跳过原因。

## 4. 自动化验证

### 全量测试

命令：

```bash
npm test
```

结果：

- `npm run build`：通过，TypeScript 严格模式与 Vite 构建成功。
- UI 基础体检：29/29 通过，综合得分 100/100，FAIL=0、WARN=0。
- Node 测试：95/95 通过，0 fail，测试 duration 约 17962ms。
- 契约测试：35 页、8 组且 id 唯一；fnpack OpenAPI 与服务端路由断言通过。
- 集成测试：fnpack 源 CRUD、同步、缓存与 preview 授权断言通过。

完整日志：`docs/assets/task-a-full-test.log`。

### 浏览器路由冒烟

本地服务以 `FNBOX_DEV_IDENTITY=1`、端口模式 `127.0.0.1:18624` 启动，遍历 34 个非重定向实际前端路由，监听 `error` 与 `unhandledrejection`：

- 结果：`errors: []`。
- 记录：`docs/assets/task-a-browser-route-smoke.json`。

说明：该冒烟证明本地构建的前端在浏览器中遍历路由时未捕获到窗口级 JS 异常；生产 NAS 反向代理、T5 授权和真实 fnos-cli 环境仍需部署后冒烟。

## 5. 本地浏览器实测步骤与证据

### 5.1 两个真实 fnpack 源添加、同步与列表

使用从 GitHub Raw 下载的真实载荷作为本地只读 HTTP 夹具：

| 真实源 | 解析应用数 | 跳过 | 缓存 sha256 前缀 |
| --- | ---: | ---: | --- |
| `tnnevol/fn-os-apps` | 192 | 0 | `57154002f7cd98c1` |
| `EWEDLCM/FnDepot` | 4 | 0 | `bf5103590d6dcc36` |

操作路径：应用中心 → 源管理 → 添加源 → 同步 → 返回应用列表 → 按 fnpack 来源筛选。

截图：

- `docs/assets/task-a-source-manager-desktop.png`：源管理子页、类型 `fnpack`、优先级、应用数、同步时间、缓存时间与 sha256。
- `docs/assets/task-a-fnpack-filter-desktop.png`：fnpack 来源筛选与应用卡片列表。
- `docs/assets/task-a-fnpack-detail-desktop.png`：fnpack 应用详情，显示来源名称、架构、端口与上游仓库。

同步审计摘录：`docs/assets/task-a-install-audit.jsonl` 第 1–4 行。

### 5.2 安装预览与安全确认

真实源中的 `1Panel` 应用用于验证端口占位符归一化和预览弹窗。`${APP_PORT}`、非数字和越界端口会归一化为空，避免把模板变量显示成实际端口。

截图：

- `docs/assets/task-a-install-preview-desktop.png`：真实源应用的安装预览，包含来源、架构、大小、端口、下载地址、SHA256、风险、回滚方式与 APPLY 输入。
- `docs/assets/task-a-install-preview-fixture.png`：本地夹具 PicoClaw 预览，包含本地下载地址、3500 字节大小、SHA256、端口、应用/数据目录和 APPLY 输入。

### 5.3 本地夹具完整安装链路

由于生产 NAS 管理员口令未知，且真实第三方 FPK 安装属于生产写操作，本地 VM 使用以下确定性夹具验证服务端链路：

- 源：`EWEDLCM/FnDepot-local-install-fixture`
- 源 ID：`dbd586490328b277`
- 应用：`picoclaw`
- 版本：`0.3.1`
- 架构：`all`
- 声明端口：`18800`
- FPK 大小：3500 bytes
- FPK SHA256：`3b621b3053e0f1a5c2766cb506e685ceb39d8cf4e4ffee3b84b86362b18555b6`
- 安装审计耗时：42ms

UI 操作：搜索 `PicoClaw` → 打开夹具来源详情 → 安装 → 输入 `APPLY` → 确认安装。

权威读回信号：

1. 界面提示“PicoClaw 安装已完成”。
2. 下载文件落盘：`.fnbox-a-ui-tmp/data/sources/downloads/dbd586490328b277-picoclaw-0.3.1-8f288d2a.fpk`，大小 3500 bytes。
3. 假 fnos-cli 收到：

```text
app install-fpk .../dbd586490328b277-picoclaw-0.3.1-8f288d2a.fpk --accept-license --yes
```

4. 审计写入 `appstore.fnpack.install`，`ok:true`、bytes、sha256、耗时与来源齐全。
5. 假 CLI `app list` 读回 `picoclaw 0.3.1`，UI 卡片变为“已安装”。

证据：

- `docs/assets/task-a-install-apply-success-fixture.png`：安装完成提示与已安装卡片。
- `docs/assets/task-a-installed-readback-desktop.png`：重启服务后的安装读回与去重统计。
- `docs/assets/task-a-install-audit.jsonl`：安装审计摘录。
- `docs/assets/task-a-fake-cli-install.log`：假 CLI 调用日志。
- `docs/assets/task-a-source-sync-summary.json`：源同步与夹具摘要。

### 5.4 断网重启缓存降级

停止本地 mock 源与 fnbox 服务后重新启动 fnbox：

- `/api/health` 返回 `{"ok":true,"version":"1.1.0"}`。
- `/api/v1/appstore/data` 仍返回 200 个 fnpack 源应用。
- 三个源均有缓存；`tnnevol/fn-os-apps` 状态为 `cached`。
- 对已停止的夹具源再次点击同步，服务端返回失败并降级缓存，界面显示“缓存数据 + 错误 + 缓存时间 + sha256”。
- 审计记录：`ok:false,cached:true,error:"connect ECONNREFUSED 127.0.0.1:34187"`。

截图：

- `docs/assets/task-a-cache-fallback-desktop.png`：早期失败同步后的缓存状态。
- `docs/assets/task-a-cache-restart-offline-desktop.png`：断网并重启 fnbox 后的源管理页，明确标注缓存数据。

## 6. 双架构 FPK 产物

构建命令：

```bash
npm run fpk
```

产物与 SHA256：

| 架构 | 文件 | 大小 | SHA256 |
| --- | --- | ---: | --- |
| x86 | `dist/fnbox_1.1.0_x86.fpk` | 7.59MB | `6bb9c3f0ea8c95bcad984572a51b78233efe72d183d121772e2a15c8d8c569f6` |
| ARM | `dist/fnbox_1.1.0_arm.fpk` | 7.44MB | `d238173ed324a47b25adeb577b8443e40f4c387374f3b079cf66806792421294` |

`dist/SHA256SUMS.txt` 已通过 `sha256sum -c` 校验；FPK 内 `manifest` 版本为 `1.1.0`，平台分别为 `x86`/`arm`。构建日志：`docs/assets/task-a-fpk-build.log`。

## 7. 已知限制与真机验收缺口

1. **NAS 生产真机第三方 FPK 安装未执行**：生产 1.0.0 仍在运行，当前没有管理员口令明文；未绕过 `preview → APPLY → 口令 → apply → 审计 → 读回` 链路。
2. **本地安装使用假 fnos-cli**：它验证 fnbox 的下载、校验、参数构造、审计和读回逻辑，不验证飞牛应用中心真实安装器行为。
3. **云 VM 访问公网 GitHub Raw 时 DNS 被解析到私网地址**：这是 `net-safe.ts` SSRF 策略正确拦截；生产 NAS 网络环境需在部署后用真实公网源验证。
4. **浏览器路由冒烟为本地开发服务**：未覆盖飞牛反向代理鉴权、T5 授权、真实 fnos-cli、真实 FPK 安装与 NAS 重启。
5. 任务 A 尚未部署到 NAS；部署前必须备份 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`。

## 8. 回滚办法

- 代码回滚：使用任务 A 的独立 commit 执行 `git revert <commit>`，或切回 `main`/1.0.0 干净历史。
- NAS 回滚：先备份 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`；卸载 1.1.0 后安装 1.0.0 FPK。`fnpack-sources.json` 与 `sources/` 是新增数据，不影响 1.0.0 既有功能；如需清理，先备份再删除这两个新增路径。
- 本地夹具：所有临时服务、mock 源、假 CLI 和下载文件均位于 `/home/user/Doubao/chats/90371666548994/.fnbox-a-ui-tmp/` 与 `.fnbox-a-install-tmp/`，删除目录即可清理，不影响仓库源码。

## 9. 待用户验收后继续

按文档工作方式，任务 A 完成并停下等待验收。用户确认后再进入任务 C（ip2region 离线地图）；任务 B（restic/backrest）排在 C 之后。
