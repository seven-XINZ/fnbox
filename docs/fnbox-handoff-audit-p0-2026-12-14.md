# FnBox 交接审计与 P0 拆分（2026-12-14）

## 1. 接手原则

1. 继续使用现有 Vue 3 + Vite + TypeScript + Pinia 前端、Node 原生 HTTP 服务端、`src/domain` 领域层、`src/adapters` 能力适配层和现有测试体系，不重写工程。
2. 所有写操作继续遵循：能力探测 → 计划预演 → 影响分析 → 乐观锁 → 二次确认 → 执行 → 读回验证 → 审计记录。
3. 接管已有站点时只做只读扫描、分类和 fnbox 内部登记；不自动覆盖原配置、不自动 reload、不自动删除配置或站点目录。
4. 能力不可用时明确降级，不伪造 Docker、OpenResty、证书、日志或容器状态。
5. 产品界面、新增文档和代码注释统一使用 fnbox 自身命名；历史调研材料仅保留为内部审计记录，不再作为产品文案来源。
6. 生产 NAS 写操作必须先备份、可回滚、有审计；卸载、删除、容器重建、媒体移动和宿主级操作不做无确认执行。

## 2. 当前工程事实

- 主工作树：`/home/user/Doubao/chats/90371666548994/fnbox-v2`。
- 分支：`feat/fnbox-ai-batch`；当前包版本：`1.5.7`，本轮新增切片尚未升版本。
- 前端入口：`web/src/main.ts`、`web/src/App.vue`、`web/src/components/layout/AppShell.vue`。
- 导航配置：`web/src/config/navigation.ts`；后端导航定义：`src/domain/pages.ts`。
- 网站领域：`src/domain/sites.ts`、`src/domain/site-inventory.ts`、`web/src/pages/SitesPage.vue`、`web/src/pages/sites/`。
- Docker 领域：`src/domain/docker-overview.ts`、`src/adapters/native.ts`、`web/src/pages/DockerPage.vue`、`web/src/pages/docker/`。
- 测试：`tests/unit/`、`tests/contract.test.mjs`、`tests/integration.test.mjs`、`scripts/ui-audit.mjs`。
- 本轮完整 `npm test` 已通过：229 项测试全部通过，包含 UI 体检；`npm run typecheck` 与 `npm run build` 均通过。

## 3. 已完成能力

### 3.1 网站管理

- 顶层已有网站、证书、DNS 管理、模板、运行环境五个入口。
- 网站列表支持业务站点/全局配置视图、关键字、类型、状态、分组筛选、批量启停/删除、分组管理、默认站点和默认页。
- 站点创建支持静态站点、反向代理、运行环境和一键部署入口；表单包含域名、附加域名、端口、IPv6、分组、备注和证书选择。
- 站点设置中心已有 18 个设置页，覆盖域名、目录、默认文档、流量限制、反向代理、负载均衡、Basic Auth、HTTPS、伪静态、防盗链、重定向、CORS、真实 IP、PHP、配置文件、日志、备份恢复等。
- 证书中心支持 ACME、DNS 账户、上传、自签、接管现有证书、续签、下载、应用和删除。
- 网站日志已有按站点读取、类型区分、行数选择、实时追踪、复制、下载、清空和日志开关等基础能力。
- 本轮新增“接管扫描”闭环：
  - 后端：`src/domain/site-inventory.ts`。
  - 路由：`GET /api/v1/sites/inventory?refresh=1`、`POST /api/v1/sites/inventory/import`。
  - 前端：`web/src/api/sites.ts`、`web/src/pages/SitesPage.vue`。
  - 数据：仅写 fnbox 数据目录 `sites-inventory.json`，审计动作 `sites.inventory-import`。
  - 安全：导入要求管理员、CSRF、`confirm=APPLY`，只接受当前快照中的业务站点文件，跳过全局配置和不存在文件。

### 3.2 Docker 管理

- 前端已有概览、容器、镜像、编排、网络、存储卷、仓库、设置八个 Tab。
- 后端已建模容器创建、启动、停止、重启、删除，镜像拉取/删除/导入/导出/保存/清理，网络创建/删除/接入/断开，Compose 列表与动作，系统信息和统计等原生动作。
- 容器列表支持状态/项目筛选、批量选择、启停重启删除、日志、Inspect、终端、提交镜像、重命名和一次性命令。
- 存储卷已聚合挂载容器关系；网络、Compose、镜像和仓库已有独立 Tab。
- Docker 不可用时页面和接口走能力降级，不伪造容器数据。

### 3.3 平台与 AI

- 已有仪表盘、告警、AI 助手、诊断、报告、自动化、AI 治理、应用商店、文件、存储、共享、网络、监控、离线 IP 地图、日志、用户、安全、防火墙、审计、接入令牌、终端、硬件、凭据和设置等页面。
- AI 已有只读工具注册表、模型工具循环、SSE 时间线、会话留痕、计划草案、确认、执行、只读核验和安全回滚草案。
- 通知中心支持面板通知、WebSocket 推送、已读、删除和顶栏入口；外部消息渠道只应只读查询，写操作回面板审批。
- 侧边栏已支持分组折叠、当前组自动展开、本地持久化、移动端底栏和命令面板全量搜索。

## 4. 明确缺失

### 4.1 网站

1. 站点列表顶部已覆盖引擎、运行状态、业务站点、HTTPS、证书风险/到期和全局配置；跨站点最近变更总览与标签筛选仍可继续增强。
2. 现有站点扫描登记已在 NAS 完成只读扫描和 `bncr.xinz.fun.conf` 受控登记回读；剩余真实重复配置待人工确认。
3. 网站日志缺少跨站点选择、时间范围、关键字、异常摘要和 AI 诊断入口；当前主要是单站点日志弹窗。
4. 站点变更历史尚未形成统一时间线；现有审计可查，但页面缺少站点维度聚合。
5. 删除站点已在 1.6.1 改为显式影响确认弹窗：说明配置回收站、网站目录、证书、DNS、上游和备份边界，要求输入 DELETE，并支持可选删除 fnbox 配置备份；默认不删网站目录和证书。
6. 证书占用站点关系、到期通知、续签任务记录和删除前占用提示仍需补强。
7. TCP/UDP 代理、PHP-FPM 运行时、HSTS/TLS 版本、HTTP 强制跳转、缓存、负载均衡权重/健康检查等高级能力需按真实 OpenResty 能力逐项落地，不能只做静态表单。

### 4.2 Docker

1. 概览页缺少异常容器 Top 列表、镜像/容器/卷/构建缓存占用的统一清理预演和 AI 诊断入口。
2. 容器创建后端动作已存在，但前端创建表单尚未完整接通；需要镜像选择/拉取、名称、重启策略、端口、环境变量、挂载、网络、命令、资源限制、特权风险和等价命令预览。
3. 容器详情 Tab 仍需补齐环境变量掩码、端口、挂载、网络、资源、日志、终端、Inspect 的统一抽屉。
4. 容器日志缺少最近 100/1000/全部、时间范围、关键字、自动滚动、下载和异常高亮。
5. 镜像仓库账户 CRUD、连接测试、凭据掩码和小眼睛查看尚未完整。
6. 镜像构建、Tag、推送、层信息、登录状态，以及 Compose 多文件、强制拉取重建、目录/备份/删除闭环仍需补齐。
7. 网络和存储卷的删除风险、已连接容器、占用大小和接入/断开交互需要继续细化。

### 4.3 导航与系统

1. 附件要求的“服务管理”嵌套结构尚未在侧边栏落地；当前后端分组仍为扁平“运行”组，终端位于系统与设置组。
2. 网站和 Docker 内部 Tab 尚未全部支持 URL query 深链，侧边栏子菜单不能直接定位到证书、DNS、Compose、网络等子页。
3. 设置中需要集中展示默认持久化目录、OpenResty/Nginx 路径、Docker 能力探测结果和能力降级原因。
4. 权限点尚未完全拆成 `site:view`、`site:write`、`site:reload`、`cert:view`、`cert:write`、`docker:view`、`docker:container:write`、`docker:compose:write`、`config:secret:view`；当前主要依赖管理员角色和后端动作白名单。

## 5. 冲突与需要收敛的点

1. **网站顶层 Tab 与“服务管理 > 网站”嵌套菜单**：不应复制两套网站页面。侧边栏只做导航入口和深链，页面仍由 `SitesPage.vue` 内部 Tab 承接。
2. **Docker 顶层 Tab 与“服务管理 > Docker”嵌套菜单**：同样不重写 Docker 页面；侧边栏子项通过 `?tab=` 定位现有 Tab。
3. **建议接口 `/api/sites` 与现有 `/api/v1/sites/*`**：保留现有 `/api/v1` 前缀和动作式路由，避免一次性破坏前端、测试和 NAS 已部署版本；新增能力继续使用 `/api/v1/sites/inventory` 等资源式或动作式路由。若未来需要开放 API，可在 `/api/v1` 下增加兼容层，不并行维护两套业务逻辑。
4. **Docker 原生动作与 DockerPage 自有 API**：`src/adapters/native.ts` 是受控执行通道，`web/src/api/docker.ts` 是前端封装；新增容器创建等动作应复用现有白名单和计划/审计链路，不在前端直接拼宿主命令。
5. **动态页面与真实业务页面**：`DynamicPage` 可承接能力目录和简单表单，但网站、Docker、证书等高频模块必须保留专用 Vue 页面，避免把复杂交互退化成通用表单。
6. **历史调研文档与最新命名约束**：历史文档已做脱敏和文件名重命名；后续新增文档不得重新引入外部同类面板名称。

## 6. 过度设计与应暂缓项

1. 不建议在 P0 重写整套权限系统；先保留管理员/CSRF/审计/能力探测，再按权限点逐步细化。
2. 不建议同时新建 `/api/sites`、`/api/docker` 两套 REST 接口；现有 `/api/v1` 已覆盖主要前端调用。
3. 不建议在没有真机 Docker Socket 和 OpenResty 容器的云主机上模拟真实写闭环；本地只做单元、契约、构建和 UI 体检，真机写操作放到 NAS 受控验证。
4. 不建议 P0 一次性实现商业版网站统计、WAF、复杂负载均衡、PHP-FPM 全生命周期和多渠道消息写回；这些应在核心闭环稳定后按 P1/P2 推进。
5. 不建议把所有 Docker 清理动作做成一键无确认 prune；卷删除、镜像清理和构建缓存清理必须有影响分析、红字风险、确认词和审计。
6. 不建议为了“像参考面板”而复制其全部视觉细节；fnbox 应保留自身卡片化、移动端底栏、状态胶囊和 AI 闭环特色。

## 7. 主要风险

1. **生产站点配置风险**：OpenResty 配置解析可能遇到多 server 块、include、代理模板和手写配置；扫描结果必须标记未解析和冲突，不能把登记等同于托管。
2. **Docker 写操作风险**：容器创建、删除、卷删除、镜像清理和 Compose 重建可能影响正在运行的服务；必须先预览、备份、确认并读回。
3. **权限与凭据风险**：Docker Socket、SSH 写桥、证书私钥、DNS API Key 和 AI Key 均属于敏感面；默认掩码，查看明文需独立权限、二次验证、限时展示和审计。
4. **NAS 部署风险**：应用目录、数据目录、配置目录和 socket 路径与云主机不同；部署前必须备份应用、数据和配置，保留回滚包。
5. **前端深链风险**：同一组件内 query 变化需要 watch 并同步 Tab，避免侧边栏点击后 URL 变化但页面状态不更新。
6. **测试覆盖风险**：静态契约测试不能替代真实浏览器和 NAS 真机冒烟；提交前至少完成 `npm run typecheck`、`npm run build`、`npm test`、UI 体检和关键页面浏览器/接口冒烟。

## 8. 修正后的页面结构

### 8.1 侧边栏“服务管理”

```text
服务管理
├─ 网站
│  ├─ 站点
│  ├─ 证书
│  ├─ ACME / DNS
│  ├─ 模板
│  ├─ 运行环境
│  └─ 网站日志
├─ Docker
│  ├─ 概览
│  ├─ 容器
│  ├─ 编排
│  ├─ 镜像
│  ├─ 仓库
│  ├─ 网络
│  └─ 存储卷
├─ 数据库
├─ 终端
├─ 计划任务
└─ 备份同步
```

说明：计划任务和备份同步可作为服务管理组内的次级入口保留，避免删除既有路由和测试契约；终端从系统与设置组移入服务管理组。系统与设置组保留硬件、凭据和设置。

### 8.2 网站页面结构

- 顶层 Tab：站点、证书、DNS 管理、模板、运行环境、网站日志。
- 站点列表：统计卡、搜索、筛选、批量操作、接管扫描、创建站点、分组、默认站点。
- 站点设置：继续复用 `SiteSettingsPanel.vue` 的 18 个设置页。
- 网站日志：先做站点选择、访问/错误类型、最近行数、关键字、下载、刷新和 AI 摘要入口；时间范围和实时追踪可作为下一步增强。

### 8.3 Docker 页面结构

- 顶层 Tab：概览、容器、编排、镜像、仓库、网络、存储卷、设置。
- 概览：运行/停止/异常容器、镜像/编排/网络/卷数量、磁盘占用、Docker 版本和 Socket 状态、加速配置、异常 Top、清理预演、AI 诊断。
- 容器：列表、批量操作、创建容器、详情抽屉、日志、终端、Inspect、提交镜像和重命名。

## 9. 接口落地方式

### 9.1 网站

保留现有接口：

- `GET /api/v1/sites/data`
- `POST /api/v1/sites/action`
- `POST /api/v1/sites/batch`
- `GET /api/v1/sites/config`
- `GET /api/v1/sites/logs`
- `GET /api/v1/sites/certificates` 或现有证书接口
- `GET/POST /api/v1/sites/templates`
- `GET/POST /api/v1/sites/runtimes`

本轮新增：

- `GET /api/v1/sites/inventory?refresh=1`：只读扫描并返回分类、冲突和登记状态。
- `POST /api/v1/sites/inventory/import`：管理员、CSRF、`confirm=APPLY`，只写 fnbox 登记文件和审计。

后续建议：

- `GET /api/v1/sites/{file}/changes`：聚合站点配置、审计、备份和证书变更。
- `GET /api/v1/sites/logs/search`：跨站点日志查询，复用现有日志读取和脱敏策略。
- `POST /api/v1/sites/plan`：把站点保存、reload、证书绑定和删除统一纳入计划预演；当前可先复用 `siteAction` 与前端确认。

### 9.2 Docker

保留现有 `/api/v1/docker/*` 与 `/api/v1/native/action` 通道。

P0 优先复用：

- `docker.system.info`、`docker.system.df`、`docker.system.settings`
- `docker.container.list`、`docker.container.create`、`docker.container.start/stop/restart/rm`
- `docker.container.logs`、`docker.container.inspect`、`docker.container.stats`
- `docker.compose.list/up/down/restart`
- `docker.image.list/pull/rm/load/save/prune`
- `docker.network.list/create/rm/connect/disconnect`
- `docker.volume.list/create/rm`

所有清理、删除、重建和特权动作必须进入计划/确认/审计；只读列表和状态探测可直接返回。

## 10. P0 任务拆分

### P0-1 站点只读扫描与登记

- 目标：识别现有 OpenResty/Nginx 站点，区分已登记、未登记、停用、全局、无法解析和重复域名；支持只登记不接管。
- 涉及文件：
  - `src/domain/site-inventory.ts`
  - `src/server.ts`
  - `web/src/api/sites.ts`
  - `web/src/pages/SitesPage.vue`
  - `tests/unit/site-inventory.test.mjs`
  - `tests/unit/sites-ia.test.mjs`
- 接口：`GET /api/v1/sites/inventory`、`POST /api/v1/sites/inventory/import`。
- 页面：站点列表工具栏“接管扫描”弹窗。
- 验收：
  - 全局配置、停用站点、重复域名和未解析项分类正确。
  - 导入只写 `sites-inventory.json` 和审计，不修改 OpenResty 配置、不 reload。
  - 空选择、不存在文件、全局文件和缺少 `APPLY` 均被拒绝。
  - 单元测试、契约测试、类型检查和构建通过。
- NAS 真机验证点：
  - 只读扫描 19 个业务站点和 2 个全局配置。
  - 选择一个测试站点登记后，`/vol1/@appdata/fnbox/sites-inventory.json` 可回读。
  - 确认 OpenResty 配置文件 mtime、容器状态和 reload 计数无变化。

### P0-2 服务管理嵌套导航与深链

- 目标：在侧边栏形成“服务管理 > 网站/Docker/数据库/终端”结构，子菜单可折叠，网站和 Docker 子项可直达内部 Tab。
- 涉及文件：
  - `src/domain/pages.ts`
  - `web/src/config/navigation.ts`
  - `web/src/components/layout/AppShell.vue`
  - `web/src/pages/SitesPage.vue`
  - `web/src/pages/DockerPage.vue`
  - `web/src/styles/main.css`
  - `tests/unit/sidebar-ia.test.mjs`
  - `tests/unit/navigation-migration.test.mjs`
- 接口：无新增业务接口；导航数据来自现有 `/api/v1/pages` 和前端配置。
- 页面：侧边栏服务管理组、网站/Docker 二级子菜单、`/sites?tab=...`、`/docker?tab=...`。
- 验收：
  - 36 个一级页面和 8 个后端分组契约不被破坏。
  - 网站子项可定位站点、证书、DNS、模板、运行环境；Docker 子项可定位概览、容器、编排、镜像、仓库、网络、存储卷。
  - 当前路由所属组自动展开，其他组默认收起；移动端底栏仍保留六个高频入口。
  - 命令面板仍可搜索全部页面，隐藏入口不丢路由。
- NAS 真机验证点：
  - 手机视口下子菜单不溢出、不遮挡内容，触控高度满足 44px。
  - 从侧边栏进入证书和容器 Tab 后刷新页面，Tab 状态保持。

### P0-3 Docker 概览异常与清理预演

- 目标：概览页展示真实容器/镜像/编排/网络/卷数量、磁盘占用、异常容器 Top、Docker 状态和清理入口；清理只做预演和二次确认。
- 涉及文件：
  - `src/domain/docker-overview.ts`
  - `src/server.ts`
  - `web/src/api/docker.ts`
  - `web/src/pages/docker/OverviewTab.vue`
  - `web/src/pages/DockerPage.vue`
  - `tests/unit/docker-overview.test.mjs`
- 接口：复用 `docker.system.info`、`docker.system.df`、`docker.container.list`、`docker.image.prune`、`docker.volume.rm` 等白名单动作。
- 页面：概览统计卡、异常容器列表、清理影响预览、风险红字、AI 诊断入口。
- 验收：
  - Docker 不可用时显示明确降级状态，不显示伪造版本或占用。
  - 异常容器来自真实状态和退出码；清理动作必须显示影响项、风险和回滚说明。
  - 卷删除默认提示数据丢失，不允许无确认执行。
- NAS 真机验证点：
  - 对比 `docker ps -a`、`docker system df` 和 fnbox 概览数字。
  - 只打开清理预演，不执行 prune；确认计划中包含镜像、停止容器、未使用网络和卷的风险分类。

### P0-4 容器列表、日志、详情与创建

- 目标：容器列表状态真实，日志可筛选/下载，详情可查看，创建容器可预览并受控执行。
- 涉及文件：
  - `web/src/pages/docker/ContainersTab.vue`
  - `web/src/pages/docker/ContainerDetailModal.vue`
  - `web/src/pages/docker/ContainerLogsModal.vue`
  - `web/src/pages/DockerPage.vue`
  - `web/src/api/docker.ts`
  - `src/adapters/native.ts`
  - `tests/unit/docker-*.test.mjs`
- 接口：`docker.container.list/create/start/stop/restart/rm/logs/inspect/stats`。
- 页面：批量操作栏、创建容器向导、详情抽屉、日志弹窗。
- 验收：
  - 启停重启删除后读回真实状态；失败显示原因，不假装成功。
  - 日志支持最近 100/1000/全部、关键字、自动滚动和下载；敏感环境变量默认掩码。
  - 创建容器前展示等价命令、端口、挂载、网络、资源和特权风险；执行走确认和审计。
  - 删除容器时明确是否同时删除匿名卷。
- NAS 真机验证点：
  - 用一个临时测试容器验证创建、端口映射、日志、启停和删除；测试容器使用独立名称和临时目录，验证后清理。
  - 不操作正在运行的媒体栈容器。

### P0-5 网站日志与站点变更时间线（1.6.0 已完成基础切片）

- 目标：补齐跨站点日志选择、关键字、下载、异常摘要和站点维度变更历史。
- 涉及文件：
  - `src/domain/sites.ts`
  - `src/domain/audit.ts` 或现有审计读取模块
  - `src/server.ts`
  - `web/src/pages/SitesPage.vue`
  - `web/src/pages/sites/SiteLogsTab.vue`（如新增）
  - `tests/unit/sites-ia.test.mjs`
- 接口：复用 `GET /api/v1/sites/logs`；新增站点变更聚合接口前先评估审计和备份数据结构。
- 页面：网站日志 Tab、站点选择器、日志类型、行数、关键字、下载、AI 摘要入口。
- 验收：
  - 日志读取失败时显示原因，不返回空数组伪装成功。
  - 下载内容与当前筛选一致；关键字过滤不破坏原始日志文件。
  - 变更时间线可区分配置保存、reload、证书、备份、启停和登记导入。
- NAS 真机验证点：
  - 选择一个低风险测试站点读取 access/error 日志。
  - 验证日志下载和关键字过滤；不执行清空日志。
- 1.6.0 已落地：日志时间范围、状态码/错误级别摘要、最近异常、AI 诊断摘要复制，以及审计+备份聚合的站点变更时间线；NAS 已验证 `1p`、`www`、`api` 三个站点的只读日志摘要和 `bncr` 变更时间线。

### P0-6 全量验证、打包与 NAS 受控部署

- 目标：本地完成测试、构建、FPK 打包，再按既有备份和回滚流程部署 NAS。
- 涉及文件：
  - `package.json`、`package-lock.json`、`manifest`、`docs/nas-deploy-*.md`
  - `scripts/build-fpk.mjs`
- 验收：
  - `npm run typecheck` 通过。
  - `npm run build` 通过。
  - `npm test` 全部通过，UI 体检 100/100。
  - 生成 x86 FPK 和签名 FPK，记录 SHA256。
  - NAS 部署前备份应用、数据和配置；部署后检查 socket 健康、版本、网站扫描、Docker 只读概览和移动端导航。
  - 不执行未授权的 `git push`；提交时显式添加目标文件，不使用 `git add -A`。

## 11. P1/P2  backlog

1. P1：反向代理站点创建向导、配置预览、证书绑定、HTTP 跳转和 HSTS。
2. P1：证书到期通知、占用关系、续签记录和 DNS 连接测试。
3. P1：Compose 编辑器、模板、日志、启停、删除目录确认和容器关联。
4. P1：镜像仓库账户、镜像拉取实时日志、导入导出、Tag、推送和层信息。
5. P2：网络接入/断开、存储卷占用、镜像构建和缓存清理。
6. P2：PHP-FPM、TCP/UDP 代理、高级重定向、WAF 类增强和网站访问统计。
7. P2：权限点细化、外部渠道只读查询和写操作回面板审批。

## 12. 本轮已落地切片

- 新增站点接管扫描/登记领域模块、后端路由、前端弹窗和专项测试。
- 清理产品源码、测试、manifest 和历史文档中的外部同类面板名称；历史文档文件已改为中性命名。
- 修复网站持久化目录占位符触发的硬编码卷路径契约问题。
- 已通过 TypeScript 类型检查、生产构建、站点专项测试、导航契约测试和完整 `npm test`（229/229）；NAS 部署在提交后按备份、冒烟和回滚流程继续执行。
- 1.5.8/1.5.9 完成站点接管扫描、服务管理嵌套导航、网站日志 Tab 和 `proxy_ssl_server_name` 误解析修复，并已热更新到 NAS。
- 1.6.0 完成网站日志诊断摘要、时间范围、AI 诊断入口和站点变更时间线，完整测试 236/236，已热更新到 NAS 并完成真机只读冒烟。
- 1.6.1 完成站点证书风险/到期统计和删除站点影响确认弹窗，完整测试 237/237，已热更新到 NAS 并完成真机只读冒烟。
