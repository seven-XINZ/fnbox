# FnBox CHANGELOG

## 1.20.2（2026-12-08）
### 导航、应用源与本地 FPK
- 新增 `nav:contract` 与 `nav:tabs`：23 个一级页面、23 个模块、332 条路由声明，逐页校验可见子页与脚本异常。
- 应用中心新增应用源：`GET/POST/PUT/DELETE /api/apps/sources`、`POST /api/apps/sources/:id/sync`；公网强制 HTTPS，内网源显式勾选，DNS/重定向逐跳 SSRF 校验，同步失败保留缓存。
- 应用中心新增本地 FPK：上传只做 tar 路径与 manifest 预检，记录 SHA-256；安装前复核 hash，并调用 fnOS `appcenter-cli`，缺少能力返回 `EPRECONDITION`/`EAPPCENTER_UNAVAILABLE`，失败保留日志。
- 防护名单 RPC 不可达时降级为 `degraded` + `fixHint`；OpenResty 探测识别 Docker 内 openresty/nginx 容器。
- Procedure 增至 20 类，新增 `apps.fpk.install`；路由提取器支持单行/紧凑路由对象，manifest 从 289 修正为 312 条。
- 新增 `accept:appsource`（12 项）并纳入 `accept:all`。
- 角色权限策略下沉到 `server/lib/role-policy.js`，修复 `lib → core` 反向依赖，CI 架构边界恢复通过。

## 1.20.1（2026-12-08）
### 发布契约与运行边界
- `GET /api/capabilities` 新增 `authMatrix`（desktopSso/nasBrowser/nasPassword/localAccount → roles/API 前缀/确认词）；会话新增 `fingerprint` 并写入登录审计。
- Procedure 19 类全部带 `requires` 与 `previewRequired`；路由入口强制校验，缺能力/缺元数据返回 `EPRECONDITION` 并审计。
- `files.trash` 统一为 `files.delete`（保留 `legacyKind: files.trash`）；`docker.image.remove` 新增 `GET /api/docker/images/:id/remove-preview`；`docker.prune` 增加 `idSetHash` 与 `EPLANSTALE`。
- release gate v2 增加 `procedureHash`、`fnosVerifiedVersion`、Procedure 清单、测试分层摘要；`/api/release`、`/api/readyz`、`/api/compat` 返回 `gateState`，缺失/过期只告警不阻断。
- `/api/dashboard` 默认可见网卡，`?full=1` 展开全部；`/api/dashboard/mobile` 只回网络聚合值。
- jobs 上限 2000、history 240 点、alerts 200 条写入 readyz；`healthz/readyz/compat` 语义分层并对齐 check id。
- 新增 `npm run docs:check`，检查 release gate、v1 契约、测试分层与版本一致性。

### 验收
- check、test:unit、npm test、e2e:contract、nav、rbac、api:check、procedure:registry、docs:check 全部通过。

## 1.20.0（2026-12-08）

### 安全
- API Token 默认 90 天有效期，创建时固化角色 perms 快照；`perms=null` 一律 403。
- `/api/access/roles` 返回 viewer/operator/admin 角色目录、明确 perms、授权分配与 Token TTL。
- 启动一次性迁移：撤销 accept-*/验收/临时名称及无 `expiresAt` 的旧 Token；旧 Token 回填 perms；写 `token.migrate` 审计。
- 创建/轮换/吊销审计改为 `token.create/rotate/revoke`，带 tokenId、expiresAt、perms。

### Procedure 与发布
- Procedure 注册表 5 → 19 类，覆盖 17 条破坏性路由；plan 类保留 preview/apply，confirm 类明确确认词。
- `npm run procedure:registry` 增加“未注册破坏性路由 = 失败”门禁。
- `release-gate-latest.json` 升级为 v2 schema（version/commit/tests/compat/procedureCount/v1RouteCount），同步写入 `release/`。
- 新增 `GET /api/release`，缺失/损坏返回 `missing/invalid` 与 fixHint。

### 移动端与测试
- 新增 `GET /api/dashboard/mobile`：CPU/内存/swap/load、卷、Docker、告警、任务，排除网卡明细。
- `/api/nav` 增加 `mobile` 断点/触控目标/表格降级契约。
- 新增 `test/unit`、`test/integration`、`test/e2e` 分层与 `test:unit` 等 npm 入口。

## 1.19.0（2026-12-08）

### 导航重构
- 侧栏调整为 6 个可折叠一级分组（总览 / 运行 / 媒体与文件 / 基础设施 / 安全 / 智能）+ 底部设置，共 23 页；管理员 23、运维 18、只读 16。
- 分组状态保存到 `localStorage: fnbox.nav.collapsed`，当前页使用 `aria-current="page"` 并自动滚入可视区；侧栏宽度 248 / 236 / 224px，移动端抽屉 288px。
- 新增 `access`「接入与令牌」页，权限 `access.read`，仅 admin；设置从导航组移到侧栏底部。

### 接入与令牌
- Token 列表展示作用域、创建时间、最近使用、过期状态；支持创建、轮换与吊销，明文仅返回一次。
- MCP 只读工具层状态与开关、告警 Webhook 状态与测试、最近 24 小时审计活动聚合。
- 新增 `GET /api/access/roles` 字段 `perms/expiresAt/rotatedAt` 与 `POST /api/access/webhook/test`。

### 仪表盘
- 新增 140px hero：问候卡 2fr（日期、按时段问候、身份、状态行最多三条、一键体检/查看告警）与天气卡 1fr。
- 天气通过服务端代理 Open-Meteo：`GET /api/weather`、`GET /api/weather/geocode`、`POST /api/weather/refresh`、`PUT /api/settings/weather`；默认关闭，不读取浏览器定位或 IP。
- 成功缓存 10 分钟，失败保留上次成功数据 30 分钟，上游超时 8 秒；缓存写入 `data/cache/weather.json`，修改配置写审计。
- 健康总览汇总磁盘、容器、站点证书、备份与告警，附证据和跳转。

### 告警、应用与 AI
- 告警中心新增通知路由：Webhook、通知开关、静默时段、级别与来源过滤及测试；设置页移除重复入口。
- 应用中心新增「部署预演」tab，复用 `/api/apps/deploy/preview`，返回 compose、检查项、planId、hash 与过期时间。
- AI 管家新增审批队列，读取 `GET /api/ai/plans`，可查看证据、跳转执行或拒绝（`DELETE /api/ai/plans/:id`）。

### 验收
- `check` 192/0；`test` 181/0；`nav-accept` 17/0；`rbac` 18/0；`api:check` 116 错误码通过；六视口 × 23 页 UI 138/138。

## 1.18.6（2026-12-08）

### AI 管家
- 「立即体检」改为后台任务：`POST /api/ai/improve` 支持 `{background:true}`，立即返回，避免长请求被网关 504。
- 新增 `GET /api/ai/improve/status`，返回运行状态、进度、批次和具体错误（`message` / `code` / `status`）。
- 体检完成后前端自动刷新清单；新增「刷新」按钮，可手动刷新进度与清单。
- 失败时展示具体原因，不再只显示「请求失败 (504)」；网关 504 会明确提示后端可能已开始并继续轮询。

### 验收
- `check` 189/0；`test` 168/0；`api:check` 通过；`accept:terminal-ai` 43/0。

## 1.18.5（2026-12-08）

### AI 管家
- 优化清单从“两条模型记录”改为“两次体检批次”：保留最新一次与前一次，每次保留当次全部模型。
- 「复制最新清单」只复制最新一次体检的全部模型结果；「复制本次」「复制本模型」仍可单独复制。
- 可清理整次体检（全部模型）或单个模型；新增 `DELETE /api/ai/improvements/batch/:batchId`。
- 历史数据按 `batchId` 自动裁剪并落盘；`improvements` 响应新增 `batches`、`latestBatchId`、`limitBatches`。

### 验收
- `check` 189/0；`test` 168/0；`accept:terminal-ai` 41/0；`e2e:contract` 29/0。


## 1.18.4（2026-12-08）

### AI 管家
- 自动完善清单只保留最近 2 组（按模型生成的每组清单计），新体检完成后自动裁掉更早记录。
- 每组增加「清理本组」按钮，可手动删除任意一组；删除写入审计，不影响模型配置。
- `DELETE /api/ai/improvements/:id` 新增，未知 id 返回 404 `ENOIMPROVE`。

### 验收
- `check` 189/0；`test` 168/0；`accept:terminal-ai` 40/0；`e2e:contract` 29/0。


## 1.18.3（2026-12-08）

### 修复
- FPK 的应用载荷补入根目录 `openapi.json` 与 `routes-manifest.json`；安装后 AI 管家读取的契约版本与 `package.json` 一致，不再出现安装目录残留旧 OpenAPI 的问题。
- 前端静态资源版本统一为 `?v=1.18.3`。

### 验收
- `check` 189/0；`test` 168/0；`api:check` 63 条 v1 操作；`e2e` 29/0。


## 1.18.2（2026-12-08）

### 修复
- `web/index.html` 静态资源版本号统一为 `?v=1.18.2`，清除残留的 `?v=1.9.0`，解决浏览器旧缓存导致前端模块不更新的问题。
- 原子 JSON 写入使用每进程独立临时文件，避免多实例误启时 `rename` 竞争导致 `ENOENT` 与告警状态丢失。
- `/api/alerts/ack` 必须显式提供 `id/ids/all:true`，空请求返回 400；`unread` 只统计未恢复事件，与 dashboard 同口径。
- 从未执行的任务使用哨兵值参与采样，避免“刚触发即误恢复”；每个挂载点独立告警，避免最坏盘切换时误恢复旧盘。

### 验收
- `check` 189/0；`test` 168/0；`api:check` 63 条 v1 操作；`e2e` 29/0；`alerts` 16/0；`accept:all` 通过。


## 1.18.1（2026-12-08）

### 清单加固
- `readyz` 公开面脱敏，仅返回 `{ok,status,code}`；增加 SSE 水位与 `warnings`。
- 告警事件增加 `state/threshold/peak/lastValue` 与 90% 滞回自动恢复；`/api/alerts` 支持 `state=open|resolved`；`/api/alerts/ack` 支持单条/批量已读并写审计。
- 新增 Procedure registry 与 `GET /api/procedures`，登记四类预览/确认/应用契约。
- 能力项补齐 `bash/ip/ss/smartctl`，`nav:caps` 静态校验；网络默认聚合 veth/空网桥，`?all=1` 查看全部；SSE 订阅上限 64。
- OpenAPI 声明文件下载二进制响应；E2E 增加二进制下载、Token 轮换与旧 Token 失效。
- Token 增加 `rotate`；高危只读 Token 矩阵覆盖 terminal/files/docker/settings。
- 发布门禁扫描全部进度文档，支持 `--force-with-reason`，自动导出挂起项并附 OpenAPI/路由清单到 Release。
- AI 自动完善上下文注入 OpenAPI、路由与发布门禁摘要。

### 验收
- `check` 189/0；`test` 168/0；`api:check` 63 条 v1 操作；`nav:caps` 22 页；`token` 16/0；`e2e` 29/0；`alerts` 16/0；`sse` 6/0；`procedure:registry` 4 kind。


## 1.18.0（2026-12-08）

### 安全
- `/api/session` 移出公开路径，新增 `/api/session/public`；公开响应不含 `csrf/nav/role/user/source`，无会话访问 `/api/session` 返回 401。
- ai-internal 取消固定 `ai-steward` 会话：每次启动生成 32 字节随机令牌写入 `DATA_DIR/ai-internal.token`（0600）；仅 loopback + `GET` + `public/*.read` 可用；无效令牌访问非公开路径 403 并写审计。
- 内部令牌审计记录 `peer/channel/tokenId`，不落明文。

### 可观测性
- 新增 `/api/healthz`（进程存活）与 `/api/readyz`（gateway/schema/ws/dataDir，失败 503 + `Retry-After: 10`）。
- `/api/compat` 增加 fnOS 版本、startup/live、`lastCheckedAt`、`verified/unverified`；每 60s 实时复验，`ok:null` 标记未验证。
- guard 文件与 RPC 解耦：解析失败返回 `degraded + code + fixHint`；能力页新增 guard 探测项。
- 最小告警规则集扩展到 10 项：swap%、网卡 drops 增量、guard deny 增量、镜像数、任务长期未执行；支持 dry-run、`resourceKey`、审计与诊断 Job；空态区分未配置/未触发。

### 任务与发布
- Job 增加 `phase`、`logSince`、`logSeq/truncated`；`/api/jobs` 支持 ETag 304；compose up/down 与镜像拉取给出阶段进度。
- 文件删除新增 preview/apply Procedure（`TRASH` 确认词，hash 绑定，审计 `trashId`）。
- 新增 `docs/pending.json` 与 `scripts/release-gate.js`；`npm run release` 前置 block 门禁。
- E2E 扩展为 22 项：公开会话脱敏、未认证 401、内部令牌 200/403、媒体根迁移、文件回收站、审计。

### 验收
- `npm run check` 184/0；`npm test` 168/0；`e2e:contract` 22/0；`accept:guard` 5/0；`accept:alerts` 12/0；`accept:jobs:incremental` 4/0；`release:gate` PASS。

## 1.17.1（2026-12-08）

### 新增
- AI 管家自动完善清单支持批量复制：顶部「复制全部」导出全部模型清单，每组「复制本组」导出当前模型清单。
- 复制内容为 Markdown，包含模型名、模型 ID、生成时间、摘要、优先级、问题、改法、验收与风险；对不安全的剪贴板环境提供 `textarea` 回退。

## 1.17.0（2026-12-08）

### 新增
- AI 管家按用途多选模型：`takeoverModels` 与 `improveModels` 各支持 1–8 个，可同时开启；旧 `defaultProviderId` 自动迁移为单模型选择，显式空数组表示不启用。
- 接管 FnBox 新增「管家对话」：多模型并行回答、按模型分卡展示；失败隔离，限流按模型调用数计；单模型仍兼容终端 AI。
- FnBox 优化全范围读取：仪表盘、存储、Docker、告警、任务、作业、审计、本地账户、能力摘要、进度文档与全部 270 条路由目录。
- 优化模型可请求最多 8 个只读 API：进程内 admin 会话真实请求，仅允许 `GET` + `public`/`*.read` JSON，禁止下载/流式/导出；每次读取写 `AI 只读 API` 审计。
- 多模型体检：每个模型独立生成清单并分组展示；`POST /api/ai/improve` 返回 `runs[]`/`failures[]`，同时保留首份结果兼容旧调用。

### 安全
- 只读 API 桥不暴露写接口；内部会话仅存内存；响应超过 1MB 或非 JSON 直接拒绝。
- 清空模型选择后聊天/体检明确返回 `ENOPROVIDER`，不回填默认模型。

### 验收
- `npm run accept:terminal-ai` 37/0，新增多选、双模型对话、双模型体检、只读 API 审计、清空选择等用例。

## 1.16.1（2026-12-08）

### 新增
- AI 管家模型卡支持管理员查看明文 API Key；仅 `POST /api/ai/providers/:id/reveal`，列表与状态接口仍只返回掩码。
- 明文 Key 展示需二次确认，30 秒自动隐藏，支持复制与手动隐藏；每次查看写入 `查看 AI 模型 Key` 审计（danger），响应禁止缓存。
- `accept:terminal-ai` 增至 29 项，覆盖明文返回与审计落盘。

### 安全
- 查看接口仍要求 `ai.write`，仅 admin 可用；operator/viewer 无法调用。

## 1.16.0（2026-12-08）

### 新增
- 导航「智能」组：终端与 AI 管家（admin-only）。
- 终端：固定 shell + `script` PTY，SSE + 轮询双通道，4 会话上限、单账号 2 个、30 分钟空闲回收；五种皮肤、字体/字号/颜色可调；ANSI 16/256/truecolor 渲染；打开/输入/关闭全审计。
- AI 管家：最多 8 个 OpenAI-compatible 模型；AES-256-GCM 加密 API Key，GET 仅掩码；连通测试；`takeover` 只读上下文；终端 AI 支持代码块一键插入。
- 自动完善优化 FnBox：`autoImprove` 开关 + 6–168 小时间隔；只读体检生成 P0/P1/P2 改进清单，保留最近 20 次；手动「立即体检」。

### 安全
- `terminal.read/write`、`ai.read/write` 仅 admin；operator/viewer 读也被服务端拒绝。
- AI Key 主密钥 `data/ai/key.bin` 与配置 `providers.json` 均 0600；审计不记录对话正文。

### 验收
- `npm run accept:terminal-ai` 27/0（含 mock 模型成功路径）；`npm run check` 179/0、`npm test` 168/0、`npm run arch` 4/0、`npm run api:check` 通过；UI 六视口已加入终端/AI 页面。

## 1.15.1（2026-12-07）

### 修复
- 媒体中心「已检测的组件 / 选配组件」卡片在 768–1280 宽度下标题被挤成竖排：应用卡片网格最小列宽由 212 提到 270，`≤900px` 固定两列、`≤700px` 单列；卡片标题改为单行省略，卡片头允许换行。
- 目标机 `xinz-fnos` 六视口 × 20 页面真实回归通过；截图见 `docs/screenshots/target-1.15.1/`。

### 兼容性
- 不改变 API v1 字段、权限键、路由或数据格式；仅前端 CSS 调整。

## 1.15.0（2026-12-07）

### 工程底座
- 新增 `ROADMAP.md`、issue 模板、`docs/architecture-contract.md` + `npm run arch`、`docs/testing-matrix.md`、`docs/fnos-compatibility.md`。
- fnOS 兼容探测 5 项（fnos/tcp/ws/gateway/schema），`/api/compat` 30s 缓存；启动异步自检写 `compat.last`，失败只警告不阻塞。
- 移除 1Panel 控制面：删除 `server/lib/onepanel.js`、`server/routes/onepanel.js`、`exec.js` 的 `1pctl`；1Panel 仅作为历史记录出现在旧文档中。

### 导航与权限
- 67 个权限键、261 条路由 fail-closed；新增 `GET /api/capabilities`、`GET /api/nav`。
- 本地账号支持 `admin` / `operator` / `viewer`；会话下发 `roleLabel` 与 `nav`，前端按角色隐藏导航。
- operator 可日常启停/编辑，但 Docker `delete/remove/prune`、TRIM、用户/备份/硬删仍归 admin。
- 新增 `npm run nav`（13/0）、`npm run rbac`（18/0）。

### 核心 API v1
- `/api/v1` 覆盖 Docker / 文件 / 存储 / Job 四组，统一 `{ok,data,code}` envelope；二进制下载不包 envelope。
- `docs/openapi-v1.yaml`：17 条路径、18 个方法、21 个稳定错误码；`x-contract-version: 1.15.0`、字段冻结。
- 新增 `npm run api:check`（8/0）。

### Procedure
- `server/lib/procedure.js`：一次性 `planId`、10 分钟 TTL、输入 hash、确认词校验、防重放。
- OpenResty 站点配置：`preview → APPLY <code> → 应用 → openresty -t/reload → 失败自动回滚`；备份到 `backups/openresty/<code>-<timestamp>/`。
- 媒体根迁移：同盘 `rename`；跨盘 `cpSync` + 文件数/字节/manifest hash 校验；成功后更新媒体根与下载根。
- 新增 `npm run accept:procedure`（18/0）。

### 媒体与地图
- 媒体生态预检：依赖冲突、端口占用、Compose 片段；不下载、不安装、不拉镜像。
- 地图诊断：`GET /api/map/diagnose` 返回站点、容器、Top URI、状态分布、时间线与审计；UI 增加诊断抽屉。

### 阶段三治理
- MCP HTTP JSON-RPC 只读层：默认关闭，8 个只读工具，无写工具，每次调用写审计；新增 `npm run mcp`（11/0）。
- `dist/SBOM.json`：SPDX-2.3，131 个文件，零第三方依赖。
- fpk 可复现：固定 tar mtime、包内版本覆盖；x86 二次构建 SHA256 一致。
- 新增 `docs/privilege.md`（root 用途逐项）、`docs/deprecation.md`（minor/major 废弃窗口）、`docs/mcp.md`。

### 测试
- `npm run check` 159/0、`npm run arch` 4/0、`npm test` 168/0、`accept:manage` 36/0、`accept:docker` 79/0。
- Job 6/0、SSE 6/0、六视口 × 20 页面 UI 全绿。
- 目标机 `192.168.3.20` 三角色 × 20 导航、真实 OpenResty/媒体迁移、MCP 客户端列为发布后验证项；本轮代码 DoD 以自动化/fake 证据为准，不冒充真机结果。

## 1.14.0（2026-12-07）

### 容器重建
- 容器详情新增「重建容器」：仅 `fnbox.managed=1` 且非 Compose 的 FnBox 自建容器可重建；暂停容器返回 `409 EPAUSED`，非 FnBox 容器 `409 EFOREIGN`，Compose 容器 `409 ECOMPOSE`。
- 可修改镜像、重启策略、最大重试次数、CPU、内存；端口、环境变量、挂载、网络、标签、工作目录、用户、入口命令从 `docker inspect` 保留。
- 新增 `POST /api/docker/:id/rebuild`，支持 `dryRun`；确认词 `REBUILD_CONTAINER`；审计记录旧/新容器 ID、镜像变化与旧容器残留名，不记录环境变量值。
- 预检返回等价 `docker create` 命令，所有 `--env` 值打码为 `***`；展示变更字段、沿用数量和 warning。
- 重建流程：停止旧容器 → 改名保留 → `docker create` → `docker start` → 读回 running → 删除旧容器；失败删除新容器、旧容器改回原名并恢复运行。
- 兼容 Docker 默认值：保留 `MemorySwap`、`LogConfig`、`Healthcheck`，避免把普通容器误判为高级参数。
- `scripts/docker-accept.mjs` 扩到 79 条，新增重建预检打码、缺确认拒绝、重建读回、资源限制读回、启动失败 `EREBUILD`、失败回滚旧容器。

### 测试
- `npm run check` 147/0，`npm test` 161/0，`accept:docker` 79/0；6 视口 × 19 页面 UI 检查全部通过。


## 1.13.0（2026-12-07）

### 编排项目日志
- Docker「编排」卡片与详情新增「日志」入口：按服务过滤、100/500/2000 行、可选时间戳、2 秒轮询跟随、下载。
- 新增 `GET /api/orch/stacks/:id/logs`；只读 FnBox 自建栈，外部 Compose 不进入；未知服务 404，`tail` 上限 2000，输出截断 120KB。
- 只为查看，不启动、不停止、不修改 Compose 文件。

### Docker 最近事件
- Docker 概览新增「最近事件」卡，默认最近 5 分钟，每 8 秒刷新；支持容器 / 镜像 / 网络 / 数据卷类型过滤。
- 新增 `GET /api/docker/events`，使用 `docker events --since/--until` 的有限时间窗，不常驻进程、不建立长连接。
- 事件只读，不改变容器状态；Docker 不可用时返回 `available=false` 和原因。
- 过滤 `exec_create/exec_start/exec_die` 事件，避免健康检查等高频 exec 命令刷屏或把命令内容带到页面。

### 测试
- `npm run check` 147/0，`npm test` 161/0。
- `accept:docker` 扩到 71 条，新增编排日志读取/服务过滤/未知服务拒绝、Docker 事件读取/类型过滤/时间窗封顶。

## 1.12.1（2026-12-07）

### 修复
- 创建容器在端口占用/启动阶段失败时，Docker 可能留下 `Created` 空壳；现在创建失败会按名称回收本次残留，名称冲突分支不回收，避免误删并发创建的容器。
- 真机验证：NAS 上端口冲突返回 `409 EPORT` 且不再残留测试容器；正常创建、读回、HTTP 访问、停止、启动、重命名、删除全部通过。
- `accept:docker` 扩到 65 条，新增端口冲突 `EPORT` 与失败后无残留容器回归用例。

### 真机部署记录
- fnOS 1.2.1202，`appcenter-cli` 以 `root` 直接执行会因 rpcbroker 权限失败；需以 `OfficialAppUsers` 组成员执行，实际使用 `runuser -u trim.preview -g OfficialAppUsers -- appcenter-cli install-local -d <stage>` 完成 1.9.1 → 1.12.0 升级。

## 1.12.0（2026-12-07）

### 容器创建向导
- Docker 容器页新增「新建容器」：镜像、名称、端口、环境变量、挂载、网络、重启策略、CPU/内存一次配置。
- 新增 `POST /api/docker/containers`，支持 `dryRun` 预检与 `CREATE_CONTAINER` 确认；实际执行 `docker run -d`，参数数组不经过 shell。
- 创建前预检镜像、网络、名称；镜像缺失 404 `EIMAGE`，重名 409 `ENAME`，非法端口 400 `EINVALID`。
- 拒绝 Docker socket 与宿主根目录挂载；端口最多 32 条、环境变量最多 100 条、挂载最多 50 条。
- 预览命令对 `--env` 值打码，审计只记录脱敏命令；容器带 `fnbox.managed=1` 标签。
- 容器页工具栏新增按钮，移动端 390px 抽屉无横向溢出；移动端 tab 改为可换行。
- `scripts/docker-accept.mjs` 扩到 63 条，覆盖创建、读回、重名、缺镜像、非法端口、危险挂载、敏感值打码。

### 1Panel 只借鉴，不做外部
- Docker 页移除「1Panel 实例」卡片与启停/卸载入口；应用中心移除 1Panel 卡片；引导页移除 1Panel 纳管步骤；设置页改为“只管理 FnBox 自建 Compose/容器，不接管 1Panel 等外部实例”。
- `/api/onepanel`、`/api/onepanel/impact`、`/api/onepanel/action` 与 `/api/migrate/1panel/*` 从路由表移除，访问返回 404。
- 1Panel 仅保留为交互与功能设计参考，不作为 FnBox 的外部依赖或数据源。

### 验收
- `npm run check` 147/0，`npm test` 161/0，`accept:manage` 36/0，`accept:docker` 63/0。
- 浏览器容器创建 8/0；`node scripts/ui-check.mjs` 六视口 × 19 页面全部通过。
- 验收记录：`docs/验收-1.12.0.md`。

## 1.11.1（2026-12-07）

### 编排归 FnBox 自有，全部可读写
- Docker「编排」不再列出 1Panel/手工外部 Compose，只展示 FnBox 自建的 `data/stacks` 项目；不再出现「外部只读纳管」。
- 所有编排卡片统一为可读写：新建、读取、编辑、部署/更新、停止、重启、删除。
- 新增安全删除：`DELETE /api/orch/stacks/:id`，确认词 `REMOVE_STACK`；有容器时 409 `EBUSY`，无容器时把整个栈目录移入 `data/stacks/.trash`，保留 compose 便于恢复，不删除 Docker 数据卷。
- 删除后同步移除 deploy 记录；删除接口立即 404，列表不再出现。
- 编排页不再请求 `/api/docker/root` 做外部项目发现，外部项目保留给 Docker 原始环境，不进入 FnBox 编排管理。
- `scripts/docker-accept.mjs` 扩到 54 条（新增运行中删除拒绝、确认词、回收站、列表读回、删除后 404）。
- `npm run check` 147/0，`npm test` 161/0，`accept:manage` 36/0，`accept:docker` 54/0；浏览器自有编排 14/0，移动端 390px 无横向溢出。

## 1.11.0（2026-12-07）

### Docker Compose 编排（对齐 1Panel 项目视图）
- Docker 页新增「编排」tab：FnBox 管理的 stack 与 Docker 中外部 Compose 项目统一展示，显示容器数、运行数、服务、Compose 文件与工作目录。
- 外部 Compose 明确「只读纳管」，不写别人的 compose；FnBox 编排可读写、可编辑、可部署/停止/重启。
- 新增编排项目：名称 + `docker-compose.yml`，只写入 FnBox 私有 `data/stacks`；创建前用 `docker compose config` 校验，失败不落盘，同名返回 409。
- 编辑编排：读取当前 compose、diff 预览、`docker compose config` 校验、写前备份、原子替换；确认词 `APPLY <stack>`。
- 部署/停止/重启走统一 Job：`docker compose up -d --remove-orphans` / `down` / `restart`；停止需确认词 `COMPOSE_DOWN`，默认保留数据卷。
- 修复既有编排栈的部署记录 id 与目录 id 不一致：`stackFile` 现在把 deploy id 解析回 `appId`，不再出现「读得到列表、点进去 404」。
- 新增 `POST /api/orch/stacks`、`GET /api/orch/stacks/:id/compose`、`POST /api/orch/stacks/:id/action`；Compose 路径拒绝 `.`、`..` 和非法 id。
- `scripts/docker-accept.mjs` 扩到 47 条（新增 14 条 Compose 验收）；浏览器桌面 8 条、移动端 5 条，共 60 条通过；移动端 390px 无横向溢出。
- `npm run check` 148/0，`npm test` 161/0，`accept:manage` 36/0，`accept:docker` 47/0。
- 说明：本机无真实 Docker，47 条为 fake compose 的 CLI/路由/读回链路验证；真实 NAS 的 Compose up/down、端口冲突、外部项目兼容仍需复验。

## 1.10.0（2026-12-07）

### Docker 管理读写完整（对齐 1Panel）
- 容器详情升级为可操作面板：暂停/恢复、启动、重命名、重启策略、CPU/内存限制、删除；展示健康检查、退出码、重启次数、Compose 归属、网络与挂载。
- 容器删除改为专用接口 + 影响预检：运行中普通删除返回 409，强制删除二次确认；默认不删命名卷，匿名卷可选删除。
- 镜像支持真实详情（RepoDigests、使用容器）、打标签、删除、后台拉取；拉取走 Job，可在任务中心查看进度与取消。
- 网络/数据卷支持创建、详情、引用容器检查、删除；内置网络禁止删除，使用中的网络/卷/镜像返回 409。
- 容器/镜像表增加搜索、全选、批量启停/删除；Docker 统计卡每 8 秒刷新，修复统计卡因容器 id 不匹配而不渲染的问题。
- 日志抽屉支持 1.5 秒自动刷新、时间戳、下载，关闭抽屉后停止轮询。
- `scripts/docker-accept.mjs` 新增 33 条 fake-docker 验收；`npm run check` 147/0，`npm test` 161/0，`accept:manage` 36/0。
- 说明：本机无 Docker，33 条为路由/校验/读回链路验证；真实 NAS 的上线复验项见 `docs/验收-1.10.0.md`。

## 1.9.2（2026-12-07）

### Docker 配置可读写
- `GET /api/docker/config` 现在返回原文、备份路径、文件是否存在；`daemon.json` 缺失时按默认空对象展示，不再把「无文件」当作错误。
- 新增 `POST /api/docker/config`：确认词 `DOCKER_DAEMON`，校验 JSON、镜像地址、私有仓库、日志切割、runtimes、路径等字段；原子写入 `0600`、写后回读、失败回滚，写前备份并只保留最近 5 份。
- 新增 `POST /api/docker/config/rollback`：确认词 `DOCKER_ROLLBACK`，从最近 FnBox 备份恢复，并把当前文件再备份一份。
- 「保存并重启 Docker」需 `DOCKER_RESTART` 二次确认；重启使用 `systemctl restart docker.service`，30 秒内轮询 Docker 恢复，失败明确返回「配置已写入但重启失败」。
- 安全限制：`hosts` 只允许 `unix://` / `fd://`，拒绝通过 `tcp://0.0.0.0:2375` 暴露未认证 Docker API；符号链接 daemon.json 拒绝写入。
- 设置页和 Docker 页文案改为「可读写」，提供原始 JSON 编辑、保存、保存并重启、回滚最近备份。
- `scripts/management-accept.mjs` 35→36 条，覆盖读取、拒绝无确认、非法镜像、拒绝 TCP API、写入读回、二次写入生成备份、重启缺确认不落盘、回滚。
- `npm run check` 146/0，`npm test` 161/0。

## 1.9.1（2026-12-07）

### 仪表盘
- 移除「整机负载」环形卡及其 `ring-grid` / `ring-cell` / `ring-svg` 样式。
- CPU、内存、存储、容器继续由统计卡与实时曲线呈现，移动端不再重复占屏。
- `npm run check` 145/0，`ui-check` 六视口全部通过。

## 1.9.0（2026-12-07）

### IP 访问地图（M9）
- 新增 `server/lib/map/reader.js`：inode + offset 增量读、轮转/截断重开、8MB 分片、半行回退；归属地就绪前暂停，上传后游标重置重放。
- 新增 `geo.js` 离线 CSV 二分检索 + LRU4096；少于 1 万行拒绝，`.xdb/.mmdb` 明确返回 `415 EFORMAT`，归属地库不进安装包。
- 新增 `agg.js`：5 秒桶 × 144、分钟 rollup、7 天保留、top30 + other；原始事件仅内存 12 分钟。
- 新增 `routes/map.js`：meta / summary / hits / hits-export / hub / geo-upload；IP 入库掩 `/24`，viewer 仅见聚合，admin 导出需 `confirm=EXPORT` 并写审计。
- 新增离线世界/中国 SVG 底图，共用等距圆柱坐标；中国视图用 `getScreenCTM()` 对齐气泡。
- 前端访问/拦截、5m/1h/24h、世界/中国；SSE `topics=map`，断线 5 秒轮询；keyed diff 切档不重建气泡。
- 气泡 1.2s × 3 闪烁、按年龄衰减；Canvas 流星 1200ms 到达、22% 尾长、16 段隔段、帧耗时超限降并发、后台停帧。
- 命中抽屉、省份联动 `?province=`、历史中国省份热力、标签避让、无障碍与 reduced-motion。
- `scripts/map-accept.mjs` 12 条断言全绿；`npm run check` 145/0，`npm test` 161/0。

### 媒体中心
- 新增 `server/lib/media-ecosystem.js` 与 `/api/media/overview` 的 `ecosystem` 字段：11 个飞牛影视 GitHub 项目，含分组、形态、许可证、发布页、文档、风险与标签。
- 媒体中心新增「飞牛影视生态」区，支持按客户端 / 在线扩展 / 整理刮削 / 入库 STRM / 配套服务筛选；外链只打开 GitHub / Release / 文档，不下载、不执行、不自动安装。
- 新增 `docs/media-ecosystem.md`，给出推荐组合、同类扩展冲突与数据安全说明。
- 新增生态索引完整性、链接唯一性与 HTTPS 外链断言；`npm test` 161/0。

## 1.8.0（2026-12-07）

### 底座（Jobs / Events / 审计）
- 统一 Job 模型：并发 3、`resourceKey` 互斥、`idemKey` 30 分钟去重、AbortController kill 进程组、超时兜底终态、`data/jobs.json` 持久化。
- 事件总线环形 500 条、按天 `data/events/events-YYYY-MM-DD.jsonl` 保留 7 天；`/api/events/stream?topics=`，`Last-Event-ID` 补发，15s 心跳，单连接 20 条/秒合并。
- 审计 append-only 按天 JSONL，`{who,ip,ua,action,target,before,after,result,jobId}`，写接口自动记录，不可 API 删除，支持按天导出。
- 前端 `web/` 的 `setInterval` 归零，跳转异步等待改用递归 `setTimeout` + MutationObserver。

### OpenResty 接管（不是接管 1Panel）
- `GET /api/ops/openresty/discover` 枚举外部 OpenResty 容器并识别 conf 挂载；`POST /api/ops/openresty/adopt` 需 `confirm=ADOPT <name>`，先备份宿主配置目录再记录接管。
- 接管后站点配置写入该容器 conf.d，写入前 `openresty -t` 校验、成功才 reload；支持 `detach`，容器与配置保持现状。
- 已接管时禁止创建第二个独立实例（409 `EBUSY`）；start/stop/restart 返回 403 `EPERM`，仅允许 reload；不操作 1Panel 面板。

### Docker（路径 / 清理 / 配置）
- `/api/docker/root` 返回 `dockerRoot / driver / storageDir / composeProjects[]`；实测 `DockerRootDir=/vol1/docker`。
- `/api/paths/candidates` 统一目录候选，`source` 含 `docker-root|compose-dir|storage-pool|appdata|media-root|settings|manual`，Docker 同级优先、再按 freeBytes 降序、同 fsId 分组，选择写入 `settings.paths.byTemplate`。
- 清理严格四类语义：镜像默认 dangling、「全部未使用」单独开关；网络只列无容器引用且跳过运行中 compose/1Panel；卷默认仅匿名且未挂载，命名卷逐项勾选；构建缓存只清缓存。`POST /api/docker/prune {kind,ids}` 必须带 ids。
- 磁盘占用卡（镜像/容器/本地卷/构建缓存）；daemon.json 只读卡，修改跳 `#docker-config`，不直接写文件、不重启 Docker。

### 文件与媒体
- 文件管理保留列表视图，删除走回收站；批量操作仍走逐项确认。
- 镜像三档：official 默认推荐 / community 清单为空置灰 / custom 永远存在；custom 必须 `repo:tag` 或完整 `@sha256`，不自动补 latest；社区与自定义服务端强制免责，提交前 `docker manifest inspect` 失败返回 `415 EIMAGEINVALID`。
- 修复媒体模板 API 未下发 `communityImages / officialImage / imagePolicy` 导致安装抽屉社区镜像选项全部置灰；修复自定义镜像容器与自定义路径重复 `id` 导致自定义镜像输入不可见；模板卡显式标注社区源数量与自定义支持。
- 媒体命名审计与修复（Movies/TV/Music 标准骨架），修复逐项勾选；同盘 rename，跨盘 copy + size/mtime 校验 + 删除，禁止跨盘 rename。
- 五类源探测（local/qb/cd2/alist/strm/webdav）与六组件探针（fntv/emby/jellyfin/moviepilot/qb/cd2）；CD2 Docker 版返回 `ECD2DOCKER`。
- 媒体库 `kind/adult/metaLang` 创建后锁定；`/api/media/link` 硬校验 MoviePilot 至少一个媒体服务器、qB 必须有整理根，Emby/Jellyfin 同时启用需 force。
- 刷新三腿（事件 / 30 分钟兜底 / 手动），同 libraryId 60s 去重，失败重试 2 次；webhook token 只存 sha256。
- 新增媒体库诊断页：链路条、组件诊断、目录骨架、命名审计、库存刷新。

### 治理与编排
- 角色 `admin/operator/viewer`：operator 只允许动作白名单，不可删除/恢复/踢会话；viewer 只读。
- API Token：明文只返回一次，落盘只存 sha256；可吊销；会话在线列表与单条踢下线。
- 计划任务：5 段 cron、Asia/Shanghai、重启补跑标记、单任务锁、上次结果/耗时/下次执行。
- 通知：webhook/企微/钉钉/Telegram/站内信；模板变量白名单（`title/level/summary/target/time/url`），禁止任意表达式；同类 5 分钟合并、静默时段、失败重试 3 次、测试发送。
- 备份 v2：config/data/media-meta/deploy 分级，`manifest.json` 逐文件 sha256，自动保留 5 份，还原先 dry-run，hash 不符整体拒绝 `EBACKUPINVALID`。
- 服务与端口白名单，白名单外动作返回 `EMAFTERWHITELIST`；端口矩阵来自 `ss -lntup`。
- 健康趋势采样与 RSS 增长判定、未捕获 rejection 计数入口。

### UI
- 导航收敛 5 组（概览 / 运维 / 媒体 / 资源 / 系统），单组 ≤6 项。
- 仪表盘六圆环（负载/CPU/内存/磁盘/卷 1/容器），环宽 8、12 点起、butt、2 列；缺数据显示虚线轨道与「—」；点击圆环走 `FB.goto` 定位。
- `FB.goto(path, anchor)` 唯一跳转：切页 → 两帧 → `scrollIntoView({block:'center'})` → `.flash` 2s；异步目标 MutationObserver 最多 3s，超时明确提示「目标未就绪」。
- 390/768/1280 三档无横向滚动、无原生弹层；六视口 Playwright 断言全部通过。

### 安全边界
- 不调用 `docker system prune -a`；不调用无 filter 的 `docker volume prune`；无 ids 不清理；审计不可删；通知模板不求值；零第三方依赖。

## 1.6.0
- Docker 运维闭环、目录候选、清理预演、`FB.goto` 锚点、磁盘卡与 daemon 配置只读卡；详见 `docs/PR-1.6.0.md`。

## 1.5.0
- root 运行、单点 exec、文件三档与回收站、镜像二选一免责、六视口适配；详见 `docs/验收-1.5.0.md`。

## 1.4.0
- fnOS 防护名单、SSE 实时刷新、core 地基、预检、媒体小窗、主题收敛。

## 1.3.x
- NAS SSO、1Panel 仅卸载、应用手动安装配置、自动发现 Compose、文件双视图。

## 1.2.x
- 站点运维、存储卷去重、Docker 28 状态修复、一键体检修复。
