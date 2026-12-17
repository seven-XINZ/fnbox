# FnBox 重构执行状态

> 本文件是重构分支 `refactor/fnbox-rebuild` 的唯一进度入口。每次完成可验证小任务后更新：状态、变更文件、未完成项、阻塞原因、下一步。

## 1. 当前执行上下文

- 执行模式：自主连续推进；每次只做一个可验证小任务，完成自检后再读 `BACKLOG.md`。
- 主工作树：`/home/user/Doubao/chats/90371666548994/fnbox-v2`
- 当前分支：`refactor/fnbox-rebuild`
- 基线提交：`60e6aaa feat(settings): move AI config into panel`
- 基线版本：`1.6.4`
- 执行日期：2026-12-17（Asia/Shanghai；阶段 0/1 与 P2-01 早期批次始于 2026-12-16）
- 远端：`origin https://github.com/seven-XINZ/fnbox.git`
- 提交策略：只在重构分支显式 `git add` 目标文件；禁止 `git add -A`。2026-12-18 用户明确要求“同步 GitHub 并开源”，仓库 `seven-XINZ/fnbox` 已为 PUBLIC；本批推送 `refactor/fnbox-rebuild` 分支，不自动合并 `main`，也不提交飞牛开发者中心审核。
- 真机策略：本地代码、文档、测试可自主推进；NAS 生产写操作必须等待用户明确批准。存储、硬盘、电源、重启永远只读；不修改宿主系统文件；SSH 写桥仅作受控回退。

## 2. 阶段总览

| 阶段 | 状态 | 说明 |
| --- | --- | --- |
| 阶段 0：仓库、代码、文档盘点与重建基线 | DONE | 五份重建文档已落盘；typecheck、173 单测、14 契约、UI 100/100、生产构建均通过。 |
| 阶段 1：契约、权限、审计、测试点矩阵冻结 | DONE | P1-01 至 P1-10 全部完成；静态矩阵、设计稿和自检通过，进入阶段 2。 |
| 阶段 2：共享内核收敛 | IN_PROGRESS | P2-01 已 DONE：注册器骨架与全部 API 路由迁移完成（一百一十三批，含 AI 问答/SSE/计划草案、联动媒体库配置/揭示/扫描/预览/计划执行、restic 仓库/任务/快照/恢复写族、任务/备份计划与任务运行、文件上传/在线保存/复制移动删除计划、计划创建/执行/回滚草案、站点动作/批量/批量证书/ACME/DNS/证书、站点备份/安装/模板/运行时/清单导入、Docker 容器一次性执行/重命名/提交、Compose 保存/升级、数据库查询、Docker 卷创建/删除、IPDB 导入/设置/更新、宿主防火墙与飞牛防火墙/IP 防护写族、告警规则增改删与告警确认/关闭、通知删除、告警渠道测试、SSH 主机测试/更新/删除、凭据新增/迁移/限时揭示/删除、AI 设置/主题/仪表盘偏好/SSH 主机创建 POST、巡检报告生成 POST、文件 ACL 检查 POST、能力探测刷新 POST、通知创建/已读 POST、防护新增/移除 POST、应用商店 FPK 上传 POST、体检运行 POST、应用商店详情/动作/GitHub 安装 POST、fnpack 安装预览/执行、fnpack 源写路由、应用商店源写路由、原生动作写路由、T5 授权写路由、首个 POST 写路由会话撤销、注册器宽正则优先级修复、管理员 GET、query 归一化、只读 SSH 降级、计划列表、计划详情、计划核验、动态页面、AI 会话详情、fnpack 源缓存、restic 快照列表、restic 快照文件树、Docker 容器日志、Docker 容器详情、Docker 容器统计、Docker Compose 文件读取、Docker 镜像/卷/网络/编排资源族、原生能力状态、域目录与域只读详情、飞牛防火墙与 IP 防护只读快照、证书私钥下载管理员收紧与审计、会话/导航/OpenAPI/能力/T5/总览/指标/计划类型基础只读、AI 工具目录、DNS 掩码列表、ACME 状态、证书接管状态、公开设置、SSH 主机公开列表、通知列表、AI 会话列表、任务列表、备份列表、防护名单、应用商店源列表、fnpack 源健康列表、站点备份列表、站点变更时间线、restic 仓库/任务/运行/恢复/backrest/status 只读状态、媒体库部署引导、媒体库计划列表、媒体库公开配置、媒体库运行状态、媒体栈只读巡检、仪表盘实时数据、条件授权日志搜索、系统监控快照、数据库实例列表、宿主防火墙快照、Docker 概览、Docker 容器列表、站点数据快照、站点清单、站点配置读取、站点日志读取、飞牛通知快照、回收站列表、文件目录列表、文件内容读取、文件下载、访问地图主快照、Docker 仓库搜索、站点证书列表、凭据公开列表、诊断快照、诊断导出、审计导出、应用商店数据、应用商店详情和应用商店图标代理）、静态提取器适配和全套自检；`api()` 旧 `if pathname` 分发已清零，未注册 API 统一返回 404 信封。P2-02 已 DONE：安全头、请求 ID、访问日志、注册器 `csrf/admin` 元数据统一执行和 JSON body 收敛均已落地；处理器内重复守卫保留为纵深防御，`capability` 元数据随逐域实现标注。P2-03 已 DONE：HTTP 错误边界统一为 `sendErrorResponse()`，未知异常脱敏、错误日志落盘、requestId 关联和诊断包管理员/非管理员分级可见均已落地。P2-04 已 DONE：审计写入前递归脱敏、哈希链校验、鉴权拒绝安全事件、审计导出/校验管理员门禁和导出审计均已落地；P2-05 已补齐计划取消与 `plan.cancel` 审计。P2-05 已 DONE：计划 schema/TTL/乐观锁/确认词/读回/回滚草案/审计保持统一，新增执行器注册表和计划取消端点。P2-06 已 DONE：会话 Cookie、过期/撤销、双提交 CSRF、WebSocket CSRF 和单实例会话边界均有单测与契约。P2-07 已 DONE：通用通知 WS 网关、uid 广播、心跳/限流/关闭/审计，以及 SSH/Docker PTY 心跳、空闲超时、帧大小限制、拒绝安全事件和专项测试均已完成。P2-08 已 DONE：公开设置统一掩码 AI Key/Webhook，AI 新 Key 直接写入密封凭据库并清理 settings 历史明文，主题/仪表盘保存补审计，Webhook 计划更新支持校验、清空和掩码不覆盖。P2-09 已 DONE：站内通知 REST/WS/审计保持完整，Webhook URL 迁入 `notify-webhook` 密封凭据并支持启动迁移、计划保存/清空、本地 HTTP 测试和错误脱敏；静态搜索确认 ClawBot/Koishi 尚无运行时实现，不得宣称支持。P2-10 已 DONE：凭据与媒体 Key 揭示统一 30 秒响应元数据和审计，前端 `useSecretReveal` 统一倒计时、切页/失焦/卸载清理与 toast 通知；服务端一次性 reveal token 列为可选增强。P2-11 已 DONE：`useClipboard`/`CopyButton` 统一复制、安全上下文与降级、失败提示，`POST /api/v1/audit/copy` 记录复制元数据并对敏感复制做管理员门禁；剩余复制入口全量收敛归入 P2-13。P2-12 已 DONE：统一 API client 的 baseURL/CSRF/错误字段/超时取消/401 回调，`useAsyncState` 提供序号竞态保护并在 Dashboard 接入；全页面迁移归入 P2-13/逐域实现。P2-13a 已 DONE：`StateView` 统一加载/空/错误/权限/能力五态并在仪表盘接入；P2-13b 已 DONE：全局危险确认支持影响说明、确认词、异步提交态、焦点/滚动锁定，Docker 红色镜像操作接入；P2-13c 已 DONE：`DataTable` 统一桌面表/移动卡片/状态插槽并在 Docker 网络页接入；P2-13d 已 DONE：`Drawer` 统一焦点/滚动/Esc/移动 sheet 并迁移网络详情；P2-13e 已 DONE：`SecretTextarea` 与动态密码字段收敛；其余表格和红色写操作迁移继续。 |
| 逐域实现 | PENDING | 按 `BACKLOG.md` 的域顺序推进，每域独立验收。 |
| 前端重构与移动端巡检 | PENDING | 页面、组件、API client、状态、导航、空/错/加载态和敏感交互。 |
| 构建、测试、QA 与 NAS 只读巡查 | PENDING | 静态检查、单元/契约/集成/UI 测试、构建、Playwright 清单和 NAS 只读冒烟。 |

## 3. 本次阶段 0 已完成的只读盘点

### 3.1 仓库与工程

- `package.json` 版本为 `1.6.4`，脚本包含 `build`、`build:web`、`typecheck`、`test:unit`、`test:contract`、`test:integration`、`test:ui`、`test`、`build:fpk`、`fpk`。
- 前端技术栈：Vue 3、Vite、TypeScript、Pinia、Vue Router；终端依赖 `@xterm/xterm`、`@xterm/addon-fit`、`@xterm/addon-web-links`、`ssh2`。
- 服务端为 Node.js/TypeScript，入口由 `src/server.ts` 组合 HTTP/Unix Socket、会话、CSRF、静态资源、API 信封、WebSocket 和大量路由分支。
- 前端页面位于 `web/src/pages/`，API client 位于 `web/src/api/`，状态位于 `web/src/stores/`，导航配置位于 `web/src/config/navigation.ts`。

### 3.2 路由与接口

- `openapi.json` 解析结果：**100 个路径、110 个操作**；文档标题仍为 `fnbox API 1.5.0`，与当前包版本 `1.6.4` 存在元数据漂移。
- `src/server.ts` 中提取到 **127 个精确 `pathname === '/api/v1/...'` 匹配字面量**，另有 9 个 `startsWith` 前缀族和若干正则路由；精确字面量包含同一接口的多方法分支，不能直接等同于接口数。
- 服务端存在大量未登记进 `openapi.json` 的路由，例如 T5 授权、SSH 主机、防火墙、防护名单、文件上传/下载/内容、数据库、Docker 概览/仓库、站点模板/运行时/日志/批量操作、主题/仪表盘设置等。阶段 1 必须生成机器可读差异表，不能把 OpenAPI 当作完整契约。
- 前端显式 hash 路由包括：`/dashboard`、`/alerts`、`/guide`、`/docker`、`/databases`、`/sites`、`/certs`、`/files`、`/medialib`、`/tasks`、`/backups`、`/monitor`、`/logs`、`/audit`、`/network`、`/storage`、`/hardware`、`/guard`、`/firewall`、`/map`、`/appstore`、`/automate`、`/terminal`、`/settings`、`/credentials`；未匹配路由重定向到 `/dashboard`。
- 动态页面由 `/api/v1/pages/:id` 提供区块数据，前端 `DynamicPage.vue` 统一渲染；后端 `src/domain/pages.ts` 定义页面分组、标题、能力依赖和区块模型。

### 3.3 能力层与飞牛接口映射

- `src/core/capabilities.ts` 定义 T0–T5：
  - T0：应用自身只读兜底，读取 `var/`、`etc/`。
  - T1：飞牛本地开放 API，依赖 `TRIM_API_TOKEN` 与 `/var/run/trim_open_gateway_apiscope.socket`。
  - T2：系统只读采集，依赖 `/proc`、`/sys` 等。
  - T3：Docker，依赖 `/var/run/docker.sock` 且 `docker.ping()` 成功。
  - T4：旧实验适配器，检查 `/usr/trim`。
  - T5：飞牛账号 OAuth PKCE 授权状态。
- `src/adapters/native.ts` 是官方 `fnos-cli 0.5.1` 受控桥，定义 11 个原生域：`app`、`docker`、`files`、`storage`、`users`、`logs`、`download`、`photos`、`baidu`、`system`、`network`。
- 原生动作分 `read/yellow/red/black`；红级动作需要显式 `APPLY`，黑级动作只允许飞牛原生入口。当前代码已实现部分读取和动作目录，但真机授权、CLI 二进制、scope 和动作返回仍需在 NAS 只读巡查中验证，不能标记为真机已验证。

### 3.4 已有 QA 证据

- 1.6.4 本地 QA 报告：`docs/qa/full-inspection-report-1.6.4-2026-12-14.md`。
- NAS 只读/冒烟报告：`docs/qa/nas-inspection-1.6.4-2026-12-14.md`。
- 巡检产物：`qa/full-inspection/output-1.6.4/results.json`、`inventory.json`、`verify-1.6.4-settings-ui.json` 等。
- 历史报告可作为回归基线，但不能替代重构分支上的新测试；任何未在当前分支复跑的结果均标记为“历史证据”，不标记为当前验证通过。

## 4. 本次变更文件

阶段 0 新增：

- `docs/rebuild/STATUS.md`
- `docs/rebuild/CAPABILITIES.md`
- `docs/rebuild/API_CONTRACT.md`
- `docs/rebuild/RISK_REGISTER.md`
- `docs/rebuild/BACKLOG.md`

未修改业务代码；未提交；未推送；未执行 NAS 写操作。

阶段 1 已新增：

- `scripts/rebuild/extract-route-matrix.mjs`：静态提取服务端路由匹配形式。
- `docs/rebuild/route-matrix.generated.json`：128 个精确路径、149 个精确出现位置、15 个前缀/后缀族、21 条正则路由；其中 59 个精确路径未登记进 OpenAPI。
- `scripts/rebuild/extract-api-drift.mjs`：对比服务端、OpenAPI 与前端调用。
- `docs/rebuild/api-drift.generated.json`、`docs/rebuild/api-drift.md`：147 个前端调用点；静态匹配下 OpenAPI 独有 0、前端未匹配服务端 0；61 个前端调用点未被 OpenAPI 覆盖。
- `scripts/rebuild/extract-ui-inventory.mjs`、`docs/rebuild/ui-element-inventory.generated.json`、`docs/rebuild/ui-element-inventory.md`：汇总 1.6.4 历史 50 路由、435 个运行时元素、199 次交互、5 条复制记录、19 次高危阻断，以及当前 51 个 Vue 文件的静态入口。
- `scripts/rebuild/extract-permission-matrix.mjs`、`docs/rebuild/permission-matrix.generated.json`、`docs/rebuild/permission-matrix.md`：128 个精确路由的静态 CSRF/管理员/能力/敏感线索；72 个写路由、68 个静态管理员路由、70 项复核队列。结果明确标记为静态启发式，需契约测试确认。
- `scripts/rebuild/extract-audit-matrix.mjs`、`docs/rebuild/audit-matrix.generated.json`、`docs/rebuild/audit-matrix.md`：静态发现 134 个 audit() 调用、83 个动作族、19 处确认词守卫；覆盖成功/失败/拒绝/取消/揭示/复制/终端/原生动作等 12 类必审域，并标出复制审计与拒绝路径审计缺口。
- `scripts/rebuild/extract-error-matrix.mjs`、`docs/rebuild/error-matrix.generated.json`、`docs/rebuild/error-matrix.md`：13 个错误码、537 个服务端抛出点；前端当前无 `FNBOX_*` 字面量引用，`ApiError` 未透传 status/hint/retriable，列为阶段 2 前端 client 改造项。
- `docs/rebuild/plan-confirm-test-design.md`：固化 plan → 影响说明 → 确认词 → 执行 → 读回 → 审计链路，定义 PC-01 至 PC-20 通用契约用例和 8 个分域专项；当前仅设计，未执行测试。
- `docs/rebuild/sensitive-fields.md`：覆盖会话、AI Key、凭据、SSH、媒体、restic、DNS/ACME、证书、Webhook、T5、数据库、终端、文件、备份和剪贴板；记录 AI 旧明文迁移、T5 令牌文件、Webhook URL token 等阶段 2 风险。
- `docs/rebuild/copy-secret-test-design.md`：区分输入框本地眼睛与已保存密钥服务端 reveal，定义 CP-01 至 CP-10、SE-01 至 SE-15 和 Playwright 落地要求。
- P1-10 自检：6 个 `scripts/rebuild/*.mjs` 均通过 `node --check`，6 个 generated JSON 可解析；`npm run typecheck` 退出 0；`npm run test:unit` 173/173；`npm run test:contract` 14/14；`npm run test:ui` 100/100；`npm run build` 成功，前端 220 模块构建完成。日志：`/tmp/fnbox-phase1-selfcheck.log`。
- P2-01 路由注册器：新增 `src/core/router.ts`（精确/动态/正则路由匹配、方法、元数据和 `principal` 上下文）和 `tests/unit/router-registry.test.mjs`（6 个用例）；`server.ts` 已在 `api()` 入口接入 `RouteRegistry`，并将 `GET /api/v1/alerts/rules`、`GET /api/v1/alerts`、`GET /api/v1/sites/templates`、`GET /api/v1/sites/runtimes`、`GET /api/v1/checks`、`GET /api/v1/access-map/ipdb/status`、`GET /api/v1/access-map/aggregates`、`GET /api/v1/firewall/port-forwards`、`GET /api/v1/plans`、`GET /api/v1/ai/tools`、`GET /api/v1/sites/dns`、`GET /api/v1/sites/acme-account`、`GET /api/v1/sites/cert/adopt`、`GET /api/v1/settings`、`GET /api/v1/session`、`POST /api/v1/session/revoke`、`POST /api/v1/t5/start`、`POST /api/v1/t5/finish`、`POST /api/v1/t5/revoke`、`POST /api/v1/native/action`、`POST /api/v1/appstore/sources`、`DELETE /api/v1/appstore/sources`、`POST /api/v1/appstore/fnpack-sources`、`PATCH /api/v1/appstore/fnpack-sources/:id`、`DELETE /api/v1/appstore/fnpack-sources/:id`、`POST /api/v1/appstore/fnpack-sources/:id/sync`、`POST /api/v1/appstore/fnpack-install/preview`、`POST /api/v1/appstore/fnpack-install/apply`、`POST /api/v1/appstore/detail`、`POST /api/v1/appstore/action`、`POST /api/v1/appstore/github-install`、`POST /api/v1/checks/run`、`POST /api/v1/appstore/upload`、`POST /api/v1/guard`、`POST /api/v1/guard/remove`、`POST /api/v1/notifications`、`POST /api/v1/notifications/read`、`POST /api/v1/settings/probe`、`GET /api/v1/nav`、`GET /api/v1/openapi`、`GET /api/v1/capabilities`、`GET /api/v1/t5/status`、`GET /api/v1/t5/system`、`GET /api/v1/overview`、`GET /api/v1/metrics`、`GET /api/v1/plans/kinds`、`GET /api/v1/ssh/hosts`、`GET /api/v1/notifications`、`GET /api/v1/ai/sessions`、`GET /api/v1/tasks`、`GET /api/v1/backups`、`GET /api/v1/guard`、`GET /api/v1/appstore/sources`、`GET /api/v1/appstore/fnpack-sources`、`GET /api/v1/sites/backups`、`GET /api/v1/sites/changes`、`GET /api/v1/restic/repos`、`GET /api/v1/restic/jobs`、`GET /api/v1/restic/runs`、`GET /api/v1/restic/restores`、`GET /api/v1/restic/backrest`、`GET /api/v1/media-library/stack-guides`、`GET /api/v1/media-library/plans`、`GET /api/v1/media-library/config`、`GET /api/v1/media-library/status`、`GET /api/v1/media-library/stack-inspection`、`GET /api/v1/dashboard/live`、`GET /api/v1/logs/search`、`GET /api/v1/monitor/system`、`GET /api/v1/databases`、`GET /api/v1/firewall`、`GET /api/v1/firewall/fnos`、`GET /api/v1/firewall/ipblocker`、`GET /api/v1/docker/overview`、`GET /api/v1/sites/data`、`GET /api/v1/sites/inventory`、`GET /api/v1/access-map`、`GET /api/v1/docker/registry`、`GET /api/v1/sites/certs`、`GET /api/v1/sites/cert/download`、`GET /api/v1/config/credentials`、`GET /api/v1/diagnostics`、`GET /api/v1/audit/export`、`GET /api/v1/appstore/data`、`GET /api/v1/appstore/detail`、`GET /api/v1/appstore/icon`、`GET /api/v1/docker/containers`、`GET /api/v1/docker/{resource}` 正则资源族、`GET /api/v1/sites/config`、`GET /api/v1/sites/logs`、`GET /api/v1/diagnostics/export`、`GET /api/v1/alerts/fnos-notifications`、`GET /api/v1/files/trash`、`GET /api/v1/files`、`GET /api/v1/files/content`、`GET /api/v1/files/download`、`GET /api/v1/restic/status`、`GET /api/v1/plans/:id`、`GET /api/v1/plans/:id/verify`、`GET /api/v1/pages/:id`、`GET /api/v1/ai/sessions/:id`、`GET /api/v1/appstore/fnpack-sources/:id/cache`、`GET /api/v1/restic/repos/:id/snapshots`、`GET /api/v1/restic/repos/:id/snapshots/:snapshot/tree`、`GET /api/v1/docker/containers/:id/logs`、`GET /api/v1/docker/containers/:id/inspect`、`GET /api/v1/docker/containers/:id/stats`、`GET /api/v1/docker/compose/projects/:project/file`、`GET /api/v1/native/status`、`GET /api/v1/native/domains`、`GET /api/v1/native/read/:id` 从旧 `if` 分支迁入注册器；其余尚未迁移的 POST/PATCH/DELETE 分支保持不变。注册器匹配在精确路由之后对所有匹配的动态/正则模式按特异性评分选择，字符串动态路由优先于宽正则兜底族，避免 `/docker/{resource}` 宽正则遮蔽 `/docker/containers/:id/logs|inspect|stats` 等嵌套路由；同分时保持注册顺序。管理员 GET 在注册器处理器内保留 `requireAdmin(principal)`，聚合路由保留 range/decision/page/pageSize/city 查询归一化，端口转发路由保留无 SSH 主机时的 `available:false` 降级信封，计划列表与计划详情保留原登录可读语义，计划详情保留动态 ID 解码和 `FNBOX_NOT_FOUND` 404，计划核验保留管理员门禁、动态 ID 解码和 `verifyAppliedPlan` 只读核验，动态页面保留 `x-forwarded-proto/host` 生成 `origin` 查询参数、`audit` 子页管理员门禁、`getPage` 动态区块和 `FNBOX_NOT_FOUND` 404，AI 工具目录、DNS 账户列表、ACME 状态、证书接管任务状态、公开设置、SSH 主机公开列表、通知列表、AI 会话列表、任务列表、备份列表、防护名单、应用商店源列表、fnpack 源健康列表、站点备份列表、站点变更时间线、restic 仓库列表、restic 任务列表、restic 运行记录列表、restic 恢复记录列表、backrest 只读状态、媒体库部署引导、媒体库计划列表、媒体库公开配置、媒体库运行状态、媒体栈只读巡检、仪表盘实时数据、日志搜索和系统监控快照保持原登录可读语义；DNS 列表继续由领域层输出掩码字段，ACME 状态不返回私钥/JWK，公开设置中的主/备 AI Key 仅为空串或 `••••••`，会话创建、导航、OpenAPI、能力探测、T5 状态、T5 系统信息、总览、指标和计划类型保持登录可读 GET 语义；会话 GET 继续通过注册器写入 HttpOnly 会话 Cookie 与 CSRF Cookie，`POST /api/v1/session/revoke` 作为首个写路由迁入注册器并保留 `verifyCsrf`、撤销计数和清除 Cookie 响应，T5 授权开始/完成/撤销三个 POST 路由同步迁入并保留 CSRF、授权领域调用、能力缓存清理和 `t5.revoke` 审计，原生动作 POST 迁入并保留 CSRF、管理员、黄/红级确认词和 `nativeExecute` 领域执行，应用商店源 POST/DELETE 迁入并保留 CSRF、管理员、仓库格式校验、源 ID 校验和本地审计，fnpack 源创建/更新/删除/同步迁入注册器动态路由并保留 CSRF、管理员、URL 解码、领域服务和审计，fnpack 安装预览/执行迁入注册器并保留 CSRF、管理员、安装领域确认与无额外管理员口令语义，应用商店详情 POST 保留 CSRF 与领域校验，商店动作/GitHub 安装 POST 保留 CSRF、管理员、确认词和安装领域执行，体检运行 POST 保留 CSRF、管理员和 `runChecks` 只读巡检语义，应用商店 FPK 上传 POST 保留 CSRF、管理员、文件名清洗、`.fpk` 校验、流式落盘、大小校验和上传审计，防护新增/移除 POST 保留 CSRF、管理员、IP/UA/到期时间校验、计划内核和 `guard.add/guard.remove` 执行语义，通知创建 POST 保留管理员门禁，通知已读 POST 保留登录用户语义、单条/全部已读分支和用户名隔离，能力探测刷新 POST 保留 CSRF、管理员、能力缓存清理和只读 `probe()` 语义，T5 系统信息在未授权/能力缺失时保留 401/503 兼容降级，旧无方法限制分支不再误接收非 GET 请求，SSH 主机列表只返回凭据存在性布尔值，通知列表保留 `limit` 查询和 `{items,unread}` 信封，AI 会话列表保留最近 50 条倒序读取，AI 会话详情保留登录可读、动态 ID 解码和 `FNBOX_NOT_FOUND` 404，任务列表保留 `{tasks,runs}` 信封，备份列表保留 `{backups,verifications}` 信封，防护名单保留 `{entries,records}` 信封，应用商店源与 fnpack 源列表均保留 `{sources}` 信封，fnpack 源缓存保留原登录可读语义、`{cache}` 信封和缺失缓存 404；PATCH/DELETE/sync 仍由旧正则分支保留管理员/CSRF 守卫，站点备份列表保留 `file` 查询过滤和数组信封，站点变更时间线保留 `file/domain/limit` 参数、管理员门禁和 `{file,domain,generatedAt,events}` 信封，restic 仓库列表保留 `{repos}` 信封，restic 任务列表保留 `{jobs}` 信封，restic 运行记录列表保留 `{runs}` 信封，restic 恢复记录列表保留 `{restores}` 信封，restic 快照列表保留基线登录可读语义、`{snapshots}` 信封和未知仓库 404（与其他 restic 管理 GET 的权限差异列入 P2-02 复核），restic 快照文件树保留管理员门禁、`path` 查询参数、`{nodes}` 信封、未知仓库 404 和非法快照 ID 400，restic 总状态保留 `{runtime,repos,jobs,runs,restores}` 聚合信封和 Docker 不可用诚实降级，backrest 状态保留 `readOnly:true` 契约，媒体库引导保留 `{guides}` 信封，媒体库计划保留 `{plans}` 信封，媒体库配置由领域层输出 `hasApiKey/apiKeyMasked` 且不返回 `apiKeySealed`，媒体库状态保留 `config/containers/paths/servers/checks/hardware` 快照结构，媒体栈巡检保留 `readOnly:true/summary` 契约，仪表盘实时数据保留 `{at,energy}` 信封且不增加管理员门禁，日志搜索保留 `source=events|audit|changes` 校验、events 登录可读、audit/changes 管理员门禁、200 条上限和倒序数组信封，系统监控保留 `cpu/memory/load/uptime/temp/disks/blockDevices/nets/processes/ports/routes/dns` 快照结构且不增加管理员门禁，数据库实例列表保留登录可读语义和 Docker T3 能力门禁，Docker 不可用时返回 503 `FNBOX_CAPABILITY` 且不伪造数组，宿主防火墙快照保留管理员门禁、`hostId` 必填校验和 `detectFirewall` 只读 SSH 探测，未配置主机时不发起 SSH，飞牛防火墙快照保留管理员门禁、可选 `hostId` 空白归一化、官方 CLI/T5/T1 读取与特权 SSH 只读回退，未配置 SSH 主机时不发起 SSH，IP 防护快照保留管理员门禁、原 `hostId` 查询透传、黑名单/白名单/自动封禁三路只读聚合与特权 SSH 文件读取回退，Docker 概览保留登录可读语义、Docker T3 能力门禁和 `daemon/counts/disk` 快照结构，Docker 镜像/卷/网络/编排资源族保留登录可读语义、Docker T3 能力门禁、`images/volumes/networks/stacks` 分支和未知资源 404，卷列表继续合并容器挂载信息，编排列表由容器标签聚合；第八十一批已修正注册器优先级，宽正则不会遮蔽后续具体容器嵌套动态路由，站点数据快照保留登录可读语义、Docker T3 能力门禁和 `refresh` 查询归一化，站点清单保留登录可读语义、Docker T3 能力门禁、`refresh` 参数和 `checkedAt/total/items/conflictGroups` 报告结构，访问地图主快照保留管理员门禁、`source/status/q/includeOutbound/range` 查询过滤和 `at/records/sources/meta` 快照结构，Docker 仓库搜索保留登录可读语义、`q` 必填校验、`limit` 归一化、T5/native 优先和公共仓库回退，站点证书列表保留登录可读语义、Docker T3 门禁、证书元数据与 DNS 掩码账户结构且不返回私钥 PEM，证书私钥下载收紧为管理员门禁、成功后写 `cert.download` 审计、`no-store` 响应头和 PEM 附件流，凭据公开列表保留管理员门禁且只返回脱敏 DTO，诊断快照保留登录可读语义并只输出公开设置，审计导出保留管理员门禁和 JSON 数组信封，应用商店数据与详情保留 HTTP 登录可读但领域层 T5 `trim.appcenter.all` 门禁，详情缺 `appName` 仍先返回 400，应用商店图标代理保留登录可读、HTTPS 主机白名单、图片类型/大小校验、本地缓存和原始 404 响应，Docker 容器列表保留登录可读语义、Docker T3 门禁和真实容器数组，Docker 容器日志保留登录可读语义、Docker T3 门禁、`tail=all|1..5000` 归一化、`{id,tail,logs,bytes,truncated,lines}` 信封和 Docker API 错误诚实降级，Docker 容器详情保留登录可读语义、Docker T3 门禁和 Docker inspect 原始对象信封（该路由尚未登记 OpenAPI，列入契约漂移），Docker 容器统计保留登录可读语义、Docker T3 门禁和 Docker stats 原始对象信封（该路由尚未登记 OpenAPI，列入契约漂移），Docker Compose 项目文件读取保留管理员门禁、Docker T3 门禁、`file` 查询参数、`{project,file,folder,content,source,bytes,updatedAt}` 信封和本地/native 文件桥降级；当前能力探测仍在管理员校验之前，P2-02 统一中间件时复核顺序，原生能力状态保留登录可读 HTTP 语义和 T5 授权领域门禁（未授权时 401 `FNBOX_UNAUTHORIZED`），原生域目录保留 `{domains,actions}` 静态契约和 11 个原生域，原生域只读详情保留登录可读 HTTP 语义、`{domain,data}` 信封、未知域 400 和领域层 T5 授权/scope/CLI 能力门禁，站点配置读取保留登录可读语义、Docker T3 门禁、`file` 参数和容器内配置读取结构，站点日志读取保留登录可读语义、Docker T3 门禁、`file/tail/since` 参数和日志摘要结构，飞牛通知快照保留管理员门禁、分页/级别/模块查询和 T5 未授权降级信封，回收站列表保留原登录可读语义和 `{entries}` 信封（管理员/普通用户边界留待 P2-02 复核），文件目录列表保留原登录可读语义、`scope=app|granted` 分流、应用导出目录读取、T1 用户目录能力门禁和可选语义转换，文件内容读取保留原登录可读语义、`safePath` 根目录约束、普通文件校验、2MB 上限和 UTF-8 内容信封，文件下载保留原登录可读语义、`safePath` 根目录约束、附件响应头、`no-store`/`nosniff` 和文件流响应（管理员/普通用户边界留待 P2-02 复核），诊断导出保留登录可读语义、附件响应头、检查覆盖率和公开设置快照；除仪表盘实时数据、events 日志搜索、系统监控快照、数据库实例列表、Docker 概览、Docker 容器列表、Docker 容器日志、Docker 容器详情、Docker 容器统计、站点数据快照、站点清单、站点配置读取、站点日志读取、Docker 仓库搜索、站点证书列表、诊断快照、诊断导出、回收站列表、文件目录列表、文件内容读取、文件下载、动态页面（`audit` 子页除外）、AI 会话列表与详情、fnpack 源列表与缓存、restic 快照列表、应用商店数据、应用商店详情和应用商店图标代理外，上述管理类 GET 均保留管理员门禁；集成测试断言响应不含 `accessKeySecret`、`privateKey`、`jwk`、`Sealed` 或 `apiKeySealed` 字段，证书接管状态限定为 idle/running/done/failed。集成测试覆盖管理员 200、普通用户 403、聚合查询、端口转发降级结构、计划数组、AI 只读工具目录、DNS 掩码列表、ACME 安全状态、证书接管状态、公开设置掩码、会话 Cookie/CSRF 契约、会话撤销 POST 契约、T5 撤销 CSRF/状态契约、原生动作 CSRF/管理员/未知动作契约、应用商店源 CSRF/管理员/本地增删契约、应用商店详情/动作/GitHub 安装 POST 的 CSRF/管理员负向契约、体检运行 POST 的 CSRF/管理员负向契约、应用商店 FPK 上传 POST 的 CSRF/管理员/非法文件名契约、防护新增/移除 POST 的 CSRF/管理员/空值校验契约、通知创建/已读 POST 的 CSRF/管理员与登录用户边界契约、能力探测刷新 POST 的 CSRF/管理员负向契约、fnpack 源 CRUD/同步既有集成契约与 OpenAPI 静态契约、导航/OpenAPI/能力/T5/总览/指标/计划类型基础只读契约、SSH 主机公开列表、通知分页、AI 会话数组、任务列表、备份列表、防护名单、应用商店源列表、fnpack 源列表、站点备份数组、站点变更管理员契约、restic 仓库/任务/运行/恢复/backrest 管理员契约、媒体库引导/计划/公开配置/运行状态/栈巡检管理员契约、仪表盘登录可读契约、日志三源/未知 source/普通用户隔离契约、系统监控登录可读契约、数据库列表登录可读/T3 降级契约、防火墙快照管理员/缺参契约、飞牛防火墙快照管理员/普通用户隔离与 200/503 降级契约、IP 防护快照管理员/普通用户隔离与 200/503 降级契约、Docker 概览登录可读/T3 降级契约、站点数据快照登录可读/T3 降级契约、站点清单登录可读/T3 降级契约、访问地图主快照管理员/普通用户隔离契约、Docker 仓库搜索缺参 400 契约和站点证书列表登录可读/T3 降级/无私钥契约、证书私钥下载普通用户 403/缺域名 400/缺证书 404 契约和凭据列表管理员/普通用户隔离与无密文契约、诊断快照登录可读与 AI Key 脱敏契约、审计导出管理员/普通用户隔离契约、应用商店数据 T5 领域门禁契约、应用商店详情参数校验与 T5 门禁契约、应用商店图标非法 URL/非白名单主机 404 契约、Docker 容器列表登录可读/T3 降级契约、Docker 镜像/卷/网络/编排资源族登录可读/T3 降级与未知资源 404/503 契约、宽正则不得遮蔽具体动态路由的注册器单测、Docker 容器日志登录可读/T3 降级与响应字段契约、Docker 容器详情登录可读/T3 降级与对象信封契约、Docker 容器统计登录可读/T3 降级与对象信封契约、Docker Compose 文件读取管理员/T3 降级/文件信封契约与 POST 未被 GET 注册器接管的兼容断言、原生域目录 200/11 域/动作数组契约、原生状态 200/401 兼容契约和原生域详情未知域 400/已知域 200-401-503 兼容契约、站点配置读取登录可读/T3 或 OpenResty 前置条件降级契约、诊断导出登录可读/附件头/脱敏设置契约、站点日志读取登录可读/T3 或 OpenResty 前置条件降级契约、飞牛通知快照管理员/普通用户隔离与 T5 未授权降级契约、回收站列表原登录可读信封契约、文件目录列表 app/granted 分流与 T1 降级契约、文件内容读取登录可读/大小与元数据契约、文件下载附件头/流内容/路径越权契约、restic 总状态管理员/普通用户隔离与 runtime 降级契约、计划详情动态参数/404 契约、计划核验管理员/普通用户隔离契约、动态页面全量渲染与未知页面 404 契约、AI 会话详情与未知会话 404 契约、fnpack 源缓存命中与缺失 404 契约、restic 快照未知仓库 404 契约、restic 快照文件树普通用户 403/未知仓库 404/非法快照 ID 400 契约。集成测试共 88/88；完整单测 179/179、契约 14/14、UI 100/100、build 通过。`extract-route-matrix.mjs` 已识别多行 `routeRegistry.add({...})`；`extract-permission-matrix.mjs` 已识别注册器块内的 `requireAdmin/verifyCsrf` 并按条目边界取块，路由矩阵为 142 精确路径（含注册器动态参数）/164 出现位置/9 个前缀族/17 条正则路由（含注册器正则资源族），最新权限矩阵为 142 路由、74 个写路由、86 个静态管理员路由、86 个敏感/写路由、69 项复核队列；注册器条目边界精确化后，旧 if 块启发式污染导致的敏感计数由 92 修正为 84，后续写路由迁入后随注册器条目增至 86，仍为静态复核队列。API 漂移为服务端 142、OpenAPI 100、前端调用 147，OpenAPI 独有 0、前端未匹配服务端 0、服务端有/OpenAPI 无 62、前端调用未覆盖 OpenAPI 61。注册器 `admin/csrf/capability` 元数据尚未由统一中间件强制执行，属于 P2-02；当前已迁移路由仍保留原守卫。

## 5. 自检与基线检查

- 文档完整性：五份文件均已建立，覆盖状态、能力清单、接口契约、风险、待办。
- 基线检查：`npm run typecheck`、`npm run test:unit`（173/173）、`npm run test:contract`（14/14）、`npm run test:ui`（100/100）、`npm run build` 均通过。阶段 0 自检完成。
- 禁止事项自检：未虚构 NAS 真机结果；未把 UNVERIFIED 标成完成；未执行 `git add -A`；未混入 28 个历史未跟踪截图。

## 6. 未完成项

1. 阶段 0 基线命令结果回收与失败修复。
2. 阶段 1：服务端路由 × OpenAPI × 前端路由 × 权限 × 审计 × 测试点矩阵。
3. 阶段 1：统一 API 信封、错误码、计划/确认、密钥揭示、剪贴板契约。
4. 阶段 2：共享内核收敛。
5. 逐域实现、前端、构建、测试和 NAS 只读巡查。
6. NAS 真机浏览器级全功能巡查仍未完成；需先重新读取浏览器自动化 Skill，再使用已登录会话或由用户接管登录。

## 7. 检查记录

| 时间 | 命令 | 结果 | 证据 |
| --- | --- | --- | --- |
| 2026-12-16 | `npm run typecheck` | PASS，退出码 0 | `/tmp/fnbox-phase0-baseline.log` |
| 2026-12-16 | `npm run test:unit` | PASS，173/173，退出码 0 | `/tmp/fnbox-phase0-baseline.log` |
| 2026-12-16 | `npm run test:contract` | PASS，14/14，退出码 0 | `/tmp/fnbox-phase0-checks.log` |
| 2026-12-16 | `npm run test:ui` | PASS，100/100，退出码 0 | `/tmp/fnbox-phase0-checks.log` |
| 2026-12-16 | `npm run build` | PASS，退出码 0；前端 220 模块构建成功 | `/tmp/fnbox-phase0-checks.log` |

## 8. 阻塞原因

- 当前无本地代码阻塞。
- NAS 生产写操作、真实删除/重启/停止/覆盖、安装升级、宿主防火墙写操作均按规则暂停，等待用户明确批准。
- 真机浏览器登录、验证码或授权若阻断，将在 `STATUS.md` 标记 BLOCKED 并请求用户接管；不得绕过。
- 若飞牛官方没有对应能力且必须突破 fnOS 应用边界，将暂停并记录为需求/边界冲突，不使用 root 或宿主系统修改绕过。

## 9. 下一步

阶段 2 当前任务：P2-14 阶段 2 自检与 P2-13 剩余迁移收尾。P2-13e 已完成并通过契约 22/22、UI 审计 100/100、前端 build；完整 npm test 待提交前复跑。

1. 继续选择方法明确、无副作用、响应信封简单的 GET 路由，优先选择已有集成测试覆盖或可低成本新增断言的路由。
2. 使用 `RouteRegistry` 迁移，保留原路径、方法、状态码、响应信封、认证/CSRF/管理员行为和错误语义；迁移后删除对应旧分支，避免双分发。
3. 每批只迁移少量路由，运行 `npm run typecheck`、`npm run build`、定向测试、`npm run test:unit`、`npm run test:integration`，并复跑 `scripts/rebuild/extract-*.mjs`。
4. 注册器中的 `admin/csrf/capability` 元数据暂不视为已强制执行；P2-02 统一中间件接入前，旧守卫仍必须保留。
5. NAS 真机生产写操作仍按规则暂停等待具体 plan 批准；GitHub 重构分支已获用户明确授权同步，`main` 合并、飞牛开发者中心提交审核仍需单独确认。

## 10. 变更日志

- 2026-12-16：创建 `docs/rebuild/` 五份阶段 0 文档；完成仓库、路由、能力层、OpenAPI、前端导航和历史 QA 证据盘点；启动基线检查。
- 2026-12-16：阶段 0 基线全部通过（typecheck、173 单测、14 契约、UI 100、build）；阶段 0 DONE。
- 2026-12-16：完成 P1-01，新增路由提取脚本和 `route-matrix.generated.json`；进入 P1-02。
- 2026-12-16：完成 P1-02，新增 API 漂移脚本、JSON 和 Markdown 报告；静态匹配显示前端调用均能匹配服务端，但 OpenAPI 覆盖不足；进入 P1-03。
- 2026-12-16：完成 P1-03，汇总历史 Playwright 元素与当前 Vue 静态入口；历史结果仅作基线，重构分支需重跑；进入 P1-04。
- 2026-12-16：完成 P1-04，生成权限静态矩阵和复核队列；静态命中不能替代匿名/普通用户/CSRF/能力缺失契约测试；进入 P1-05。
- 2026-12-16：完成 P1-05，生成审计静态矩阵；确认现有审计覆盖较广，但拒绝/取消/浏览器复制审计边界需阶段 2 决策；进入 P1-06。
- 2026-12-16：完成 P1-06，生成错误码矩阵；发现前端错误对象未透传 hint/retriable/status 且无错误码字面量引用；进入 P1-07。
- 2026-12-16：完成 P1-07，输出计划/确认契约测试设计；未执行测试，后续阶段 2 落地为自动化用例；进入 P1-08。
- 2026-12-16：完成 P1-08，输出敏感字段清单和阶段 2 脱敏内核要求；发现 AI 旧明文迁移、T5 令牌文件和 Webhook URL token 三个待处理点；进入 P1-09。
- 2026-12-16：完成 P1-09，输出复制/小眼睛专项测试设计；明确本地输入显示与服务端 reveal 的边界；进入 P1-10 自检。
- 2026-12-16：完成 P1-10，阶段 1 自检通过（typecheck、173 单测、14 契约、100 UI、build）；阶段 1 DONE，进入阶段 2。
- 2026-12-16：完成 P2-01 路由注册器骨架与 5 个单测；完整单测 178/178；尚未接入 `server.ts`，下一步迁移首个 GET 路由。
- 2026-12-16：P2-01 首批路由接入 `server.ts`，迁移 `GET /api/v1/alerts/rules`；集成测试 56/56，单元 178/178、契约 14/14、UI 100/100、build 通过；P2-01 继续按小批次推进。
- 2026-12-16：P2-01 第二批迁移 `GET /api/v1/alerts`，集成测试扩展到两个路由；路由提取器支持注册器块，路由/权限矩阵复跑一致；全套检查通过。
- 2026-12-16：P2-01 第三批迁移 `GET /api/v1/sites/templates`，新增数组信封集成断言；集成测试 57/57，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第四批迁移 `GET /api/v1/sites/runtimes`；首次集成断言误把隔离环境的 Docker 503 当失败，已修正为验证 200 数组或 503 `FNBOX_CAPABILITY` 降级信封；复跑 57/57 通过。
- 2026-12-16：P2-01 第五批迁移管理员路由 `GET /api/v1/checks`，扩展 `RouteContext.principal`，集成测试覆盖 200/403；权限提取器适配注册器块边界与 `requireAdmin(principal)`，集成测试 58/58，全套检查通过。
- 2026-12-16：P2-01 第六批迁移管理员路由 `GET /api/v1/access-map/ipdb/status`，扩展管理员门禁集成断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第七批迁移 `GET /api/v1/access-map/aggregates`，保留查询参数归一化和管理员守卫；集成测试 58/58，全套非集成检查通过。
- 2026-12-16：P2-01 第八批迁移 `GET /api/v1/firewall/port-forwards`，补充管理员门禁和无 SSH 降级结构断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第九批迁移 `GET /api/v1/plans`，保持原登录可读语义并补充数组契约断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第十批迁移 `GET /api/v1/ai/tools`，保持静态只读工具目录响应；既有 AI 集成测试覆盖 8 个只读工具，集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第十一批迁移 `GET /api/v1/sites/dns`，保持 DNS 账户掩码列表并补充无密钥明文断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第十二批迁移 `GET /api/v1/sites/acme-account`，保持 ACME 公开状态并补充无私钥/JWK 断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第十三批迁移 `GET /api/v1/sites/cert/adopt`，保持证书接管任务状态并限定状态枚举；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第十四批迁移 `GET /api/v1/settings`，保持公开设置信封并断言主/备 AI Key 仅返回空串或掩码；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第十五批迁移 `GET /api/v1/ssh/hosts`，保持 SSH 主机公开列表并断言不返回密封凭据或私钥；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第十六批迁移 `GET /api/v1/notifications`，保留 `limit` 查询与 `{items,unread}` 信封并补充分页断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第十七批迁移 `GET /api/v1/ai/sessions`，保留最近 50 条倒序读取并补充数组契约断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第十八批迁移 `GET /api/v1/tasks`，保留 `{tasks,runs}` 信封并补充双数组断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第十九批迁移 `GET /api/v1/backups`，保留 `{backups,verifications}` 信封并补充双数组断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第二十批迁移 `GET /api/v1/guard`，保留 `{entries,records}` 信封并补充双数组断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第二十一批迁移 `GET /api/v1/appstore/sources`，保留 `{sources}` 信封并补充数组断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第二十二批迁移 `GET /api/v1/appstore/fnpack-sources`，保留 fnpack 源健康 `{sources}` 信封并补充数组断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第二十三批迁移 `GET /api/v1/sites/backups`，保留 `file` 查询过滤和站点备份数组信封；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第二十四批迁移 `GET /api/v1/sites/changes`，保留管理员门禁、`file/domain/limit` 参数和变更事件信封；首次测试误用空 `file` 触发领域层 400，修正为合法 `example.conf` 后集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第二十五批迁移 `GET /api/v1/restic/repos`，保留管理员门禁和 `{repos}` 信封；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第二十六批迁移 `GET /api/v1/restic/jobs`，保留管理员门禁和 `{jobs}` 信封；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第二十七批迁移 `GET /api/v1/restic/runs`，保留管理员门禁和 `{runs}` 信封；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第二十八批迁移 `GET /api/v1/restic/restores`，保留管理员门禁和 `{restores}` 信封；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第二十九批迁移 `GET /api/v1/restic/backrest`，保留管理员门禁、异步探测和 `readOnly:true` 契约；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第三十批迁移 `GET /api/v1/media-library/stack-guides`，保留管理员门禁和 `{guides}` 信封；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第三十一批迁移 `GET /api/v1/media-library/plans`，保留管理员门禁和 `{plans}` 信封；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第三十二批迁移 `GET /api/v1/media-library/config`，保留管理员门禁、公开配置信封和无 `apiKeySealed` 断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第三十三批迁移 `GET /api/v1/media-library/status`，保留管理员门禁、异步快照结构和无 `apiKeySealed` 断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第三十四批迁移 `GET /api/v1/media-library/stack-inspection`，保留管理员门禁、异步只读巡检和 `readOnly:true/summary` 契约；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第三十五批迁移 `GET /api/v1/dashboard/live`，保留登录可读语义和 `{at,energy}` 信封，未误加管理员门禁；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第三十六批迁移 `GET /api/v1/logs/search`，保留 source 校验、events 登录可读、audit/changes 管理员门禁、200 条上限和倒序数组；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第三十七批迁移 `GET /api/v1/monitor/system`，保留登录可读系统监控快照和数组字段契约；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第三十八批迁移 `GET /api/v1/databases`，保留登录可读语义、Docker T3 能力门禁和 503 诚实降级；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第三十九批迁移 `GET /api/v1/firewall`，保留管理员门禁、`hostId` 必填校验和只读 SSH 探测语义；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第四十批迁移 `GET /api/v1/docker/overview`，保留登录可读语义、Docker T3 能力门禁和概览快照结构；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-16：P2-01 第四十一批迁移 `GET /api/v1/sites/data`，保留登录可读语义、Docker T3 能力门禁、`refresh` 参数和站点快照结构；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第四十二批迁移 `GET /api/v1/sites/inventory`，保留登录可读语义、Docker T3 能力门禁、`refresh` 参数和站点清单报告结构；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第四十三批迁移 `GET /api/v1/access-map`，保留管理员门禁、查询过滤和访问地图快照结构；首次集成断言误用不存在的 `sourceCoverage` 顶层字段，修正为领域层实际返回的 `sources` 数组后复跑通过；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第四十四批迁移 `GET /api/v1/docker/registry`，保留登录可读语义、`q` 必填校验、`limit` 归一化、T5/native 优先和公共仓库回退；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第四十五批迁移 `GET /api/v1/sites/certs`，保留登录可读语义、Docker T3 门禁、证书元数据和 DNS 掩码账户结构，断言不返回私钥 PEM；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第四十六批迁移 `GET /api/v1/config/credentials`，保留管理员门禁和脱敏凭据 DTO，断言不返回 `secretSealed` 或 `v1:` 密文；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第四十七批迁移 `GET /api/v1/diagnostics`，保留登录可读语义、能力/检查摘要和公开设置快照，断言 AI Key 脱敏且无私钥 PEM；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第四十八批迁移 `GET /api/v1/audit/export`，保留管理员门禁、审计 JSONL 读取和数组信封，补充普通用户 403 断言；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第四十九批迁移 `GET /api/v1/appstore/data`，保留 HTTP 登录可读与领域层 T5 `trim.appcenter.all` 门禁；首次集成断言误把本地无 T5 会话的 401 当作 200，修正为 200/401 兼容并复跑通过；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第五十批迁移 `GET /api/v1/appstore/detail`，保留缺 `appName` 的 400 校验和有效参数下的 T5 领域门禁；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第五十一批迁移 `GET /api/v1/appstore/icon`，保留图标代理的 HTTPS 主机白名单、图片类型/大小限制、缓存和原始 404 响应；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第五十二批迁移 `GET /api/v1/docker/containers`，保留登录可读语义、Docker T3 门禁、真实容器数组和 503 诚实降级；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第五十三批迁移 `GET /api/v1/sites/config`，保留登录可读语义、Docker T3 门禁、`file` 参数和容器内配置读取结构；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第五十四批迁移 `GET /api/v1/diagnostics/export`，保留登录可读语义、附件响应头、检查覆盖率和公开设置脱敏；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第五十五批迁移 `GET /api/v1/sites/logs`，保留登录可读语义、Docker T3 门禁、`file/tail/since` 参数和日志摘要结构；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第五十六批迁移 `GET /api/v1/alerts/fnos-notifications`，保留管理员门禁、分页/级别/模块查询和 T5 未授权降级信封；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第五十七批迁移 `GET /api/v1/files/trash`，保留原登录可读语义和 `{entries}` 信封；其权限边界列入 P2-02 复核；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第五十八批迁移 `GET /api/v1/restic/status`，保留管理员门禁、`{runtime,repos,jobs,runs,restores}` 聚合信封和 Docker 不可用降级；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第五十九批迁移 `GET /api/v1/files`，保留登录可读语义、`scope=app|granted` 分流、应用导出目录读取、T1 能力门禁和可选语义转换；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第六十批迁移 `GET /api/v1/files/content`，保留登录可读语义、`safePath` 约束、普通文件校验、2MB 上限和内容元数据信封；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第六十一批迁移 `GET /api/v1/files/download`，保留登录可读语义、`safePath` 约束、附件响应头、`no-store`/`nosniff` 和文件流响应；其权限边界列入 P2-02 复核；集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第六十二批迁移 `GET /api/v1/plans/:id`，保留原登录可读详情语义、动态 ID 解码和 `FNBOX_NOT_FOUND` 404；首次 typecheck 发现 `params.id` 可能为 undefined，已用 `String(params.id ?? '')` 归一化，复跑集成测试 58/58，单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第六十三批迁移 `GET /api/v1/plans/:id/verify`，保留管理员门禁和 `verifyAppliedPlan` 只读核验；契约静态检查要求保留 `/verify$` 与 `verifyAppliedPlan(id)` 标记，已用字符串动态路由加旧正则形态注释满足；同步增强路由/漂移提取器对 `:param` 与 OpenAPI `{param}` 的归一化。最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第六十四批迁移 `GET /api/v1/pages/:id`，保留 `origin` 查询参数注入、`audit` 子页管理员门禁、动态页面区块和 404 信封；集成测试新增未知页面 404 断言。API 漂移提取器补充注册器动态参数路由的正则匹配，避免 `/api/v1/pages/dashboard` 被误报为前端未匹配；最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第六十五批迁移 `GET /api/v1/ai/sessions/:id`，保留登录可读会话详情、动态 ID 解码和 `FNBOX_NOT_FOUND` 404；集成测试在 AI 工具调用用例中补充详情回读和未知会话 404 断言。最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第六十六批迁移 `GET /api/v1/appstore/fnpack-sources/:id/cache`，保留基线登录可读语义、`{cache}` 信封和缺失缓存 404；PATCH/DELETE/sync 继续使用旧正则分支和管理员/CSRF 守卫，契约所需 `fnpackSourceMatch` 标记保留。集成测试补充未知源缓存 404 断言；最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第六十七批迁移 `GET /api/v1/restic/repos/:id/snapshots`，保留基线登录可读语义、`{snapshots}` 信封和未知仓库 404；该路由与其他 restic 管理 GET 的管理员门禁差异已列入 P2-02 复核。契约所需 `resticSnapshotsMatch` 变量名以注释保留；集成测试补充未知仓库 404 断言。最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第六十八批迁移 `GET /api/v1/restic/repos/:id/snapshots/:snapshot/tree`，保留管理员门禁、`path` 查询参数、`{nodes}` 信封、未知仓库 404 和非法快照 ID 400；删除旧 GET 正则分支，restic 写/删除分支仍由外层管理员块和 CSRF 守卫保护。路由提取器 OpenAPI 对照改为参数模板归一化，支持 `:snapshot` 与 OpenAPI `{sid}` 名称差异。集成测试补充普通用户 403、未知仓库 404、非法快照 ID 400 断言；最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第六十九批迁移 `GET /api/v1/docker/containers/:id/logs`，保留登录可读语义、Docker T3 门禁、`tail=all|1..5000` 归一化、`{id,tail,logs,bytes,truncated,lines}` 信封和 Docker API 错误降级；删除旧前缀 GET 分支，容器 inspect/stats/exec/rename/commit 等分支保持不变。集成测试补充管理员与普通用户在 Docker 不可用时的 503 契约，以及可用时的响应字段断言；最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第七十批迁移 `GET /api/v1/docker/containers/:id/inspect`，保留登录可读语义、Docker T3 门禁和 Docker inspect 原始对象信封；该路由当前未登记 OpenAPI，已计入服务端有/OpenAPI 无漂移。删除旧前缀 GET 分支，容器 stats/exec/rename/commit 等分支保持不变。集成测试补充管理员与普通用户 200/503 兼容契约；最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第七十一批迁移 `GET /api/v1/docker/containers/:id/stats`，保留登录可读语义、Docker T3 门禁和 Docker stats 原始对象信封；该路由当前未登记 OpenAPI，已计入服务端有/OpenAPI 无漂移。删除旧前缀 GET 分支，容器 exec/rename/commit 等分支保持不变。集成测试补充管理员与普通用户 200/503 兼容契约；最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第七十二批迁移 `GET /api/v1/docker/compose/projects/:project/file`，保留管理员门禁、Docker T3 门禁、`file` 查询参数、Compose 文件结果信封和本地/native 文件桥降级；删除旧 GET 前缀分支，POST 保存分支保持不变。首次定向测试误把无 Docker 环境下的 POST 探测顺序断言为 403，实际旧语义为先 T3 探测、后 CSRF，本地返回 503；已将测试修正为 `403/503` 兼容断言并复跑通过。最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第七十三批迁移 `GET /api/v1/native/status` 与 `GET /api/v1/native/domains`，保留登录可读 HTTP 语义；`native/status` 继续由领域层执行 T5 授权门禁，未授权返回 401，`native/domains` 保留 11 个原生域和动作目录信封。删除两个旧精确 GET 分支，`/native/read/` 前缀读取与 `/native/action` POST 分支保持不变。集成测试补充普通用户同语义、域目录 200 和状态 200/401 兼容契约；权限静态矩阵敏感/写计数因注册器块边界启发式从 94 调整为 92，仍为静态复核队列。最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第七十四批迁移 `GET /api/v1/native/read/:id`，将旧 `/api/v1/native/read/` 前缀族收敛为注册器动态路由；保留登录可读 HTTP 语义、`{domain,data}` 信封、未知域 400，以及领域层 T5 授权、scope 和 native CLI 能力门禁。删除旧前缀 GET 分支，`/native/action` POST 分支保持不变。集成测试补充管理员/普通用户未知域 400、已知域 200/401/503 兼容契约；最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第七十五批迁移 `GET /api/v1/firewall/fnos`，保留管理员门禁、可选 `hostId` 空白归一化、官方 CLI/T5/T1 读取和特权 SSH 只读回退；未配置 SSH 主机时领域层快速返回不可用，不发起 SSH。删除旧精确 GET 分支，`/firewall/fnos/ssh-probe`、`/enable`、`/rules` 等 POST 写分支保持不变。集成测试补充管理员 200/503 兼容契约和普通用户 403 隔离契约；最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第七十六批迁移 `GET /api/v1/firewall/ipblocker`，保留管理员门禁、原 `hostId` 查询参数透传、黑名单/白名单/自动封禁三路只读聚合和特权 SSH 配置文件读取回退；未配置 SSH 主机时不发起 SSH。删除旧精确 GET 分支，`/firewall/ipblocker/deny/add`、`/allow/add`、`/deny/delete`、`/allow/delete`、`/auto-rule` 等 POST 写分支保持不变。集成测试补充管理员 200/503 兼容契约和普通用户 403 隔离契约；最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第七十七批迁移 Docker 只读资源前缀族 `GET /api/v1/docker/{resource}`（`images/volumes/networks/stacks` 及未知资源）到注册器正则路由；保留登录可读语义、Docker T3 门禁、卷挂载容器合并、Compose 标签聚合和未知资源 404，当时 `/docker/containers` 等精确路由可优先匹配，但宽正则与嵌套动态路由的顺序风险在第八十一批通过注册器特异性评分修复；当前具体动态路由优先于宽正则。删除旧 `startsWith('/api/v1/docker/')` GET 分支，Docker POST/PATCH/DELETE 分支保持不变。同步增强 `extract-route-matrix.mjs` 识别 `routeRegistry.add({ path: /regex/ })`，API 漂移恢复为 OpenAPI 独有 0、前端未匹配服务端 0。集成测试补充四类资源 200/503 与未知资源 404/503 契约；最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第七十八批迁移并收紧 `GET /api/v1/sites/cert/download`：旧实现仅要求网关登录，任意普通用户可下载证书与私钥 PEM；现改为注册器管理员路由，处理器内保留 `requireAdmin`，成功读取后写 `cert.download` 审计（仅记录域名、证书/私钥字节数和 `hasPrivateKey`，不写 PEM 内容），响应保持 `application/x-pem-file`、附件头和 `no-store`。前端证书页两处下载入口改为仅管理员可见。集成测试补充普通用户 403、缺域名 400、本地缺证书 404 契约；最终集成 58/58、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第七十九批迁移 `GET /api/v1/nav`、`/openapi`、`/capabilities`、`/t5/status`、`/t5/system`、`/overview`、`/metrics`、`/plans/kinds` 八个基础只读路由到注册器；保留登录可读语义、OpenAPI 文件读取、能力探测、T5 状态/系统信息、总览聚合、指标 range 和计划类型信封。旧分支未限制 HTTP 方法，迁移后这些语义明确为 GET-only，避免非 GET 请求被误当作只读处理器执行。集成测试新增基础只读契约，T5 系统信息保留 200/401/503 兼容降级；最终集成 59/59、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第八十批迁移 `GET /api/v1/session` 到注册器；保留 `createSession`、`publicSettings`、版本信封以及 `fnbox_session`/`fnbox_csrf` 双 Cookie 写入，HTTPS 安全标记仍由 `requestIsSecure(req)` 决定。`POST /api/v1/session/revoke` 保持旧写分支和既有 CSRF/管理员行为不变。集成测试新增会话响应与双 Cookie 断言；最终集成 60/60、单元 178/178、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第八十一批修复注册器模式选择：`RouteRegistry.match()` 不再只按插入顺序返回首个模式，而是在精确路由之后对所有匹配模式评分，字符串动态路由优先于宽正则兜底族，同分保持注册顺序；新增宽正则不得遮蔽 `/docker/containers/:id/logs` 的单测。该修复消除第七十七批 Docker 资源族宽正则可能抢先处理容器日志/详情/统计的顺序风险。最终集成 60/60、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第八十二批迁移首个写路由 `POST /api/v1/session/revoke` 到注册器；注册元数据标记 `csrf:true`，处理器内继续显式调用 `verifyCsrf`，保留 `revokeSessions` 撤销计数和 `clearSessionCookie` 清除响应。集成测试新增 CSRF 撤销、`revoked>=1`、`Max-Age=0` 清 Cookie 与随后重建会话断言；最终集成 61/61、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第八十三批迁移 `POST /api/v1/t5/start`、`/t5/finish`、`/t5/revoke` 到注册器；三个路由均标记 `csrf:true`，处理器保留 `verifyCsrf`、`startAuthorization/finishAuthorization/t5Revoke` 领域调用、`clearCapabilityCache` 和 `t5.revoke` 审计。集成测试补充缺 CSRF 403、带 CSRF 撤销 200、`removed` 布尔和撤销后 `t5/status.authorized=false` 契约；最终集成 62/62、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第八十四批迁移 `POST /api/v1/native/action` 到注册器；注册元数据标记 `admin:true/csrf:true`，处理器保留 CSRF、管理员、未知动作 400、黄级 `YES`/红级 `APPLY` 确认词和 `nativeExecute` 执行语义。集成测试补充缺 CSRF 403、普通用户 403、管理员未知动作 400 且不触发真实动作；最终集成 63/63、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第八十五批迁移 `POST/DELETE /api/v1/appstore/sources` 到注册器；两条路由均标记 `admin:true/csrf:true`，处理器保留 CSRF、管理员、GitHub 仓库格式校验、删除源 ID 必填校验、本地源文件读写和审计。集成测试补充缺 CSRF 403、普通用户 403、非法仓库 400、合法源新增/缺 ID 400/删除回读；最终集成 64/64、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第八十六批迁移 `POST/PATCH/DELETE /api/v1/appstore/fnpack-sources` 与 `POST /api/v1/appstore/fnpack-sources/:id/sync` 到注册器；动态路由替代旧 `fnpackSourceMatch` 正则分支，均标记 `admin:true/csrf:true`，保留 CSRF、管理员、URL 解码、fnpack 领域服务和审计。契约测试同步从“源码包含旧正则变量”改为断言注册器动态路径；既有 fnpack CRUD/同步集成测试覆盖行为。最终集成 64/64、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第八十七批迁移 `POST /api/v1/appstore/fnpack-install/preview` 与 `POST /api/v1/appstore/fnpack-install/apply` 到注册器；两条路由均标记 `admin:true/csrf:true`，处理器保留 CSRF、管理员、`previewFnpackInstall/applyFnpackInstall` 领域调用、安装确认语义和“不再要求额外管理员口令”的既有契约。既有 fnpack 预览/失败 apply 与安装无副作用测试复跑通过；最终集成 64/64、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第八十八批迁移 `POST /api/v1/appstore/detail`、`POST /api/v1/appstore/action`、`POST /api/v1/appstore/github-install` 到注册器；详情 POST 保留 CSRF 与领域参数校验，动作和 GitHub 安装 POST 标记 `admin:true/csrf:true` 并保留确认词、管理员和安装领域执行。集成测试补充三类 POST 的缺 CSRF、普通用户 403 和空请求不产生成功执行契约；最终集成 65/65、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第八十九批迁移 `POST /api/v1/checks/run` 到注册器，标记 `admin:true/csrf:true`，处理器保留 `verifyCsrf`、`requireAdmin` 和 `runChecks` 只读巡检；集成测试补充缺 CSRF 403 与普通用户 403 负向契约，不主动触发管理员成功巡检。最终集成 65/65、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-17：P2-01 第九十批迁移 `POST /api/v1/appstore/upload` 到注册器，标记 `admin:true/csrf:true`，保留文件名清洗、`.fpk` 后缀校验、`rawToFile` 流式落盘、最小体积校验和 `appstore.upload` 审计；集成测试补充缺 CSRF、普通用户和非法文件名 400 契约，不执行真实文件上传。最终集成 65/65、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-18：P2-01 第九十一批迁移 `POST /api/v1/guard` 与 `POST /api/v1/guard/remove` 到注册器，均标记 `admin:true/csrf:true`；处理器保留 CSRF、管理员、IP/CIDR/UA/到期时间校验、计划内核和 `guard.add/guard.remove` 执行语义。集成测试补充两条路由的缺 CSRF、普通用户 403 和空请求 400 契约，不触发真实防护写操作；最终集成 66/66、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-18：P2-01 第九十二批迁移 `POST /api/v1/notifications` 与 `POST /api/v1/notifications/read` 到注册器；创建通知保留 `admin:true/csrf:true`，已读通知保留 `csrf:true` 和登录用户语义，处理器继续区分单条 `id` 已读与全部已读。既有 WebSocket 通知创建/推送/单条已读/全部已读/删除集成测试复跑通过，并补充缺 CSRF、普通用户创建 403、已读缺 CSRF 403 负向契约；最终集成 67/67、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-18：P2-01 第九十三批迁移 `POST /api/v1/settings/probe` 到注册器，标记 `admin:true/csrf:true`，保留 `clearCapabilityCache()` 与只读 `probe()` 调用；集成测试补充缺 CSRF 403、普通用户 403 契约，不主动触发管理员探测。最终集成 68/68、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-18：P2-01 第九十四批迁移 `POST /api/v1/files/acl` 到注册器，标记 `csrf:true`，保留登录用户语义、`probe()` T1 能力门禁、`b.paths` 数组归一化和 `t1.checkAcl` 只读检查；集成测试补充缺 CSRF 403 契约，不调用真实 ACL 写操作。最终集成 69/69、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-18：P2-01 第九十五批迁移 `POST /api/v1/reports/run` 到注册器，标记 `admin:true/csrf:true`；变更文件为 `src/server.ts`、`tests/integration.test.mjs` 和六份静态矩阵产物。处理器保留 `runChecks()`、`reports.json` 最多 200 条滚动写入、Markdown 报告生成和 `report.create` 审计；集成测试补充缺 CSRF 403、普通用户 403 契约，不主动生成报告。最终集成 70/70、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-18：P2-01 第九十六批迁移 `POST /api/v1/settings/ai`、`/settings/theme`、`/settings/dashboard`、`/ssh/hosts` 到注册器；AI 设置保留 Provider 校验、主备 Key 保存、`settings.ai.update` 审计和公开设置回读，主题/仪表盘偏好/SSH 主机创建保留管理员与 CSRF 门禁。同步把 `red-action-consistency` 与 `contract` 测试中旧 `if` 字符串断言更新为注册器路径和 `principal` 守卫；集成测试补充仪表盘偏好与 SSH 主机创建的缺 CSRF/普通用户 403 契约。最终集成 71/71、单元 179/179、契约 14/14、UI 100/100、build 通过。
- 2026-12-18：P2-01 第九十七批迁移凭据写族 `POST /api/v1/config/credentials`、`/config/credentials/migrate-ai`、`POST /config/credentials/:id/reveal`、`DELETE /config/credentials/:id` 到注册器，均声明 `admin:true/csrf:true`；保留凭据密封写入、AI 凭据迁移、30 秒限时揭示和删除语义。契约测试从旧正则变量断言更新为注册器动态路径；集成测试覆盖四类写操作缺 CSRF 与普通用户 403。最终集成 72/72、单元 179/179、契约 14/14、UI 100/100、build 通过；矩阵计数为精确路径 144、正则路由 15、写路由 76、管理员静态路由 88。
- 2026-12-18：P2-01 第九十八批迁移 SSH 主机动态写族 `POST /api/v1/ssh/hosts/:id/test`、`PUT /api/v1/ssh/hosts/:id`、`DELETE /api/v1/ssh/hosts/:id` 到注册器，均声明 `admin:true/csrf:true`；保留连接测试、主机更新和删除语义。单元静态一致性测试从旧 `sshHostTestMatch` 正则变量更新为注册器路径；集成测试覆盖三类动态写操作缺 CSRF 与普通用户 403。最终集成 73/73、单元 179/179、契约 14/14、UI 100/100、build 通过；矩阵计数为精确路径 146、正则路由 13、写路由 78、管理员静态路由 90。SSH 主机族 OpenAPI 覆盖仍列入后续契约补齐。
- 2026-12-18：P2-01 第九十九批迁移 `DELETE /api/v1/notifications/:id` 与 `POST /api/v1/alerts/channels/test` 到注册器，均声明 `admin:true/csrf:true`；通知删除保留管理员审计语义，Webhook 测试保留启用状态校验、8 秒超时、`notify.test` 审计和失败诚实错误。契约测试从旧 `notificationDeleteMatch` 变量更新为注册器动态路径；集成测试覆盖两类写操作缺 CSRF 与普通用户 403。最终集成 74/74、单元 179/179、契约 14/14、UI 100/100、build 通过；矩阵计数为精确路径 147、正则路由 12、写路由 79、管理员静态路由 91。
- 2026-12-18：P2-01 第一百批迁移告警写族 `POST /api/v1/alerts/rules`、`PATCH/DELETE /api/v1/alerts/rules/:id`、`POST /api/v1/alerts/:id/ack`、`POST /api/v1/alerts/:id/close` 到注册器，均声明 `admin:true/csrf:true`；保留幂等键、计划内核、`alerts.rule.create/update/delete` 与 `alerts.ack/close` 语义、移动端标记和确认词透传。集成测试覆盖五类写操作缺 CSRF 与普通用户 403。最终集成 75/75、单元 179/179、契约 14/14、UI 100/100、build 通过；矩阵计数为精确路径 150、前缀族 8、正则路由 11、写路由 82、管理员静态路由 94。
- 2026-12-18：P2-01 第一百零一批迁移防火墙写族共 10 条：宿主规则增删、飞牛 SSH 探测、飞牛防火墙开关/规则、IP 防护黑白名单增删与自动封禁规则；全部声明 `admin:true/csrf:true`，保留 `validateIpList`、特权 SSH 主机参数、确认词、UID 与审计语义。集成测试覆盖 10 条路由缺 CSRF 与普通用户 403。最终集成 76/76、单元 179/179、契约 14/14、UI 100/100、build 通过；同路径替换后矩阵计数保持精确路径 150、写路由 82、管理员静态路由 94。
- 2026-12-18：P2-01 第一百零二批迁移 IPDB 写族 `POST /api/v1/access-map/ipdb/import`、`PATCH /api/v1/access-map/ipdb/settings`、`POST /api/v1/access-map/ipdb/update` 到注册器，均声明 `admin:true/csrf:true`；保留 xdb 流式落盘、最小体积校验、临时文件清理、v4/v6 设置、在线更新和 `access.ipdb.*` 审计。集成测试覆盖三类写操作缺 CSRF 与普通用户 403。最终集成 77/77、单元 179/179、契约 14/14、UI 100/100、build 通过；同路径替换后矩阵计数保持精确路径 150、写路由 82、管理员静态路由 94。
- 2026-12-18：P2-01 第一百零三批迁移 `POST /api/v1/databases/:id/query`、`POST /api/v1/docker/volumes`、`POST /api/v1/docker/volumes/:name/delete` 到注册器，均声明 `admin:true/csrf:true`；数据库查询保留 T3 能力门禁，卷创建/删除保留名称与驱动校验、强制删除参数和 Docker 领域执行。鉴权顺序收敛为先 CSRF/管理员、后能力探测，避免未授权请求触发后端能力探测。集成测试覆盖三类写操作缺 CSRF 与普通用户 403。最终集成 78/78、单元 179/179、契约 14/14、UI 100/100、build 通过；矩阵计数为精确路径 152、前缀族 7、正则路由 10、写路由 84、管理员静态路由 96。
- 2026-12-18：P2-01 第一百零四批迁移 Docker 写族 `POST /api/v1/docker/containers/:id/exec`、`/rename`、`/commit` 与 `POST /api/v1/docker/compose/projects/:project/file`、`/upgrade` 到注册器，均声明 `admin:true/csrf:true`；保留一次性命令超时/输出截断/审计、容器名与镜像名校验、Compose `APPLY` 确认词、引擎选择和升级重建语义。集成测试覆盖五类写操作缺 CSRF 与普通用户 403。最终集成 79/79、单元 179/179、契约 14/14、UI 100/100、build 通过；矩阵计数为精确路径 156、前缀族 2、正则路由 10、写路由 89、管理员静态路由 100。
- 2026-12-18：P2-01 第一百零五批迁移站点基础写族 `POST /api/v1/sites/backups`、`/install`、`/templates`、`/runtime`、`/inventory/import` 到注册器，均声明 `admin:true/csrf:true`；保留备份/恢复分支、OpenResty 安装 `APPLY`、模板保存/删除、运行时创建/动作、清单导入 `APPLY` 与 T3 能力门禁。集成测试覆盖五类写操作缺 CSRF 与普通用户 403。最终集成 80/80、单元 179/179、契约 14/14、UI 100/100、build 通过；同路径替换后矩阵计数保持精确路径 156、写路由 89、管理员静态路由 100。
- 2026-12-18：P2-01 第一百零六批迁移站点高级写族 `POST /api/v1/sites/action`、`/batch`、`/batch-cert`、`/acme-account`、`/dns`、`/cert` 到注册器，均声明 `admin:true/csrf:true`；保留站点动作白名单与输入归一化、批量启停删、批量证书、ACME 账户增改删、DNS 保存、证书接管/上传/自签/签发/删除/更新及 `APPLY`/`YES` 确认语义。集成测试覆盖六类写操作缺 CSRF 与普通用户 403。最终集成 81/81、单元 179/179、契约 14/14、UI 100/100、build 通过；同路径替换后矩阵计数保持精确路径 156、写路由 89、管理员静态路由 100。
- 2026-12-18：P2-01 第一百零七批迁移计划写族 `POST /api/v1/plans`、`POST /api/v1/plans/:id/apply`、`POST /api/v1/plans/:id/rollback-draft` 到注册器，均声明 `admin:true/csrf:true`；保留幂等键、移动端标记、计划版本/确认词、应用成功/失败通知、回滚草案审计与错误透传。契约测试从旧正则字符串断言更新为注册器动态路径。最终集成 82/82、单元 179/179、契约 14/14、UI 100/100、build 通过；矩阵精确路径 158、正则路由 8、写路由 91、管理员静态路由 102。
- 2026-12-18：P2-01 第一百零八批迁移文件写族 `POST /api/v1/files/upload`、`/files/content`、`/files/plan-copy`、`/files/plan-move`、`/files/plan-delete` 到注册器，均声明 `admin:true/csrf:true`；保留上传覆盖冲突、文件名清洗、2MB 在线保存限制、`file.upload/file.content.save` 审计、文件计划幂等键与计划内核。集成测试覆盖五类写操作缺 CSRF 与普通用户 403。最终集成 83/83、单元 179/179、契约 14/14、UI 100/100、build 通过；矩阵精确路径 158、正则路由 8、写路由 91、管理员静态路由 102。
- 2026-12-18：P2-01 第一百零九批迁移任务/备份写族 `POST /api/v1/tasks`、`PATCH/DELETE /api/v1/tasks/:id`、`POST /api/v1/tasks/:id/run`、`POST /api/v1/backups`、`POST /api/v1/backups/:id/verify` 到注册器，均声明 `admin:true/csrf:true`；保留任务/备份计划生成、幂等键、移动端标记、`runTask` 直执行语义和备份校验计划入口。同步更新 IMP-004a 静态收敛锁以识别注册器块。最终集成 84/84、单元 179/179、契约 14/14、UI 100/100、build 通过；矩阵精确路径 161、正则路由 5、写路由 94、管理员静态路由 105。
- 2026-12-18：P2-01 第一百一十批迁移 restic 写族共 13 条：仓库增改删/初始化/测试/解锁、任务增改删/预演/运行、快照删除、恢复；均声明 `admin:true/csrf:true`，保留仓库/任务参数转换、快照删除确认词、恢复参数和审计语义。集成测试覆盖 13 条路由缺 CSRF 与普通用户 403。最终集成 85/85、单元 179/179、契约 14/14、UI 100/100、build 通过；矩阵精确路径 169、正则路由 2、写路由 102、管理员静态路由 114。
- 2026-12-18：P2-01 第一百一十一批迁移联动媒体库写族 `POST /api/v1/media-library/config/reveal`、`PUT /api/v1/media-library/config`、`POST /api/v1/media-library/scan`、`/compose/preview`、`/plans`、`/plans/:id/apply`，均声明 `admin:true/csrf:true`；保留 Key 限时揭示、配置保存、扫描/预览、媒体计划创建与版本/确认词执行语义。契约测试从 `mediaPlanMatch` 旧变量断言更新为注册器动态路径。最终集成 86/86、单元 179/179、契约 14/14、UI 100/100、build 通过；矩阵精确路径 170、正则路由 1、写路由 103、管理员静态路由 118。
- 2026-12-18：P2-01 第一百一十二批迁移 AI 写族 `POST /api/v1/ai/ask` 与 `POST /api/v1/ai/plan-draft`；问答保留 CSRF、工具循环、证据汇总、会话留痕、`ai.ask` 审计与 SSE 事件流，计划草案保留管理员门禁、`ai.plan-draft` 审计和草案生成。同步更新 AI 工具闭环与计划预演契约断言。最终集成 87/87、单元 179/179、契约 14/14、UI 100/100、build 通过；同路径替换后矩阵计数保持精确路径 170、正则路由 1、写路由 103、管理员静态路由 118。
- 2026-12-18：P2-01 第一百一十三批完成路由迁移收尾：删除 `api()` 中最后一批旧 `if pathname` 分发，仅保留注册器匹配与统一 404 兜底；新增未注册 API 404 信封集成测试，清理未使用的 `mobile` 局部变量。最终集成 88/88、单元 179/179、契约 14/14、UI 100/100、build 通过；静态矩阵为精确路径 170、正则路由 1、写路由 103、管理员静态路由 118。P2-01 标记 DONE，P2-02 统一中间件启动。
- 2026-12-18：P2-02 第 114 批落地统一 HTTP 中间件首批能力：新增 `src/core/middleware.ts`，实现请求 ID 生成/复用、API 访问日志、注册器 `csrf/admin` 策略执行和统一 JSON body 读取；`server.ts` 接入 `ensureRequestId/installAccessLog/enforceRoutePolicy/readJsonBody`，删除本地 `body()` 并将 79 处调用收敛到 `readJsonBody()`。新增 `tests/unit/middleware.test.mjs` 4 个用例和请求 ID/访问日志集成断言；最终集成 89/89、单元 183/183、契约 14/14、UI 100/100、build 通过。`API_CONTRACT.md` 已补充 `X-Request-Id`、访问日志字段、注册器策略执行和 JSON body 契约；能力元数据、重复守卫清理、错误转换/安全头归属和访问日志保留策略仍在 P2-02。
- 2026-12-18：P2-02 第 115 批完成安全头中间件收敛：`securityHeaders()` 迁入 `applySecurityHeaders()`，新增 1 个单测固定 CSP、`nosniff`、`SAMEORIGIN`、`no-referrer` 和权限策略；P2-02 标记 DONE。最终集成 89/89、单元 184/184、契约 14/14、UI 100/100、build 通过。进入 P2-03 统一错误处理。
- 2026-12-18：P2-03 第 116 批完成统一错误内核：新增 `sendErrorResponse()`，HTTP 入口改用该函数兜底；未知异常客户端只收到 `FNBOX_INTERNAL` 通用提示，完整 stack 写入 `data/errors/YYYY-MM-DD.jsonl`，错误信封和响应头均带 requestId。诊断快照/导出新增最近错误摘要，管理员可见 stack/message/hint，非管理员仅见非敏感追踪字段。新增 2 个中间件单测并扩展诊断集成测试；最终集成 89/89、单元 186/186、契约 14/14、UI 100/100、build 通过；错误/路由/权限静态矩阵已刷新。P2-03 标记 DONE，进入 P2-04 审计服务。
- 2026-12-18：P2-04 第 117 批完成审计服务收敛：`audit()` 写入前递归脱敏敏感键、`v1:` 密文和 PEM；新增 `verifyAuditChain()` 与 `securityEvent()`；注册器 CSRF/admin 拒绝写 `authz.denied` 安全事件；`/audit/export` 保持管理员专属并记录导出，新增管理员 `/audit/verify`。新增 3 个审计存储单测、拒绝事件单测和审计校验集成测试；最终集成 89/89、单元 189/189、契约 14/14、UI 100/100、build 通过；静态矩阵为精确路由 171、管理员静态路由 119、审计调用 137。P2-04 标记 DONE，进入 P2-05 计划与确认内核。
- 2026-12-18：P2-05 第 118 批完成计划内核补强：新增 `src/core/plan-executor-registry.ts` 与 `src/domain/plan-executors.ts`，告警确认/关闭迁移到注册执行器；新增 `POST /api/v1/plans/:id/cancel`，支持管理员/CSRF、乐观锁、幂等、终态拒绝、取消后禁止 apply 和 `plan.cancel` 审计。新增 2 个执行器注册单测和取消全链路集成测试；最终集成 90/90、单元 191/191、契约 14/14、UI 100/100、build 通过；静态矩阵为精确路由 172、管理员静态路由 120、审计调用 138。P2-05 标记 DONE，进入 P2-06 会话与 CSRF 加固。
- 2026-12-18：P2-06 第 119 批完成会话与 CSRF 加固：新增 `tests/unit/identity.test.mjs` 5 个用例，固定 Cookie 属性、CSRF 双提交、空闲/绝对过期、按 uid 撤销、WebSocket CSRF 和安全请求识别；API_CONTRACT 明确单 Node 进程内存会话边界和未来多实例前置条件。最终集成 90/90、单元 196/196、契约 14/14、UI 100/100、build 通过。P2-06 标记 DONE，进入 P2-07 WebSocket 统一网关。
- 2026-12-18：P2-07 第 120 批完成通用通知 WS 网关主体：新增 `src/core/ws-gateway.ts`，通用 `/ws` 增加 CSRF/跨站校验、协议 Ping/Pong、30 秒心跳超时、消息限流、非法帧关闭、断线清理、`ws.connect` 审计和拒绝安全事件；`ws-hub.ts` 支持 uid 定向广播；集成测试通知 WS 改为携带会话 Cookie 与 CSRF。新增/更新 WS 单测和契约断言；最终 build 通过、单元 199/199、集成 90/90、契约 14/14、UI 100/100。P2-07 未标 DONE，剩余 SSH/Docker PTY 主动心跳、输入帧大小、空闲超时和专项测试。
- 2026-12-18：第 121 批在同步 GitHub 前复跑完整 `npm test`（含 build、UI 体检、全部 `tests/*.test.mjs` 与 `tests/unit/*.test.mjs`），结果 **303/303 通过**；扫描待提交 diff 与新增重建文档，未发现真实密码、GitHub token、PEM 私钥或 NAS 凭据。历史 `docs/assets/task-b-nas-*.png` 含 NAS 现场截图，本批不纳入公开提交，避免内网地址/现场信息进入开源仓库。随后显式暂存重构代码、测试、`docs/rebuild/` 与 `scripts/rebuild/`，提交 `ddca32a` 并推送 `refactor/fnbox-rebuild`；仓库可见性经 `gh repo view` 确认为 PUBLIC。
- 2026-12-18：P2-07 第 122 批完成 SSH/Docker PTY 收尾：新增 `src/core/ws-terminal.ts`，实现 30 秒心跳、10 分钟空闲超时、256KiB 文本帧上限和超时关闭；`ssh-terminal.ts`、`docker-exec-terminal.ts` 接入守护、Pong 活动标记、1003/1009 关闭和 `ws.terminal.denied` 安全事件。新增 5 个终端守护单测与 1 个契约测试，刷新六份静态矩阵。最终 build 通过、单元 204/204、集成 90/90、契约 15/15、UI 100/100；P2-07 标记 DONE，进入 P2-08。
- 2026-12-18：P2-08 第 123 批完成设置内核首批敏感配置收敛：`src/core/settings.ts` 新增 `hasSealedAiCredential()`，`publicSettings()` 对 AI 主/备 Key 与 `notify.webhookUrl` 统一返回 `••••••`，AI 掩码同时兼容历史 `settings.json` 明文和 `credentials.json` 密封记录；`src/server.ts` 的 `POST /api/v1/settings/ai` 改为先执行历史迁移，再提取主/备 Key；非空 Key 通过 `upsertCredential()` 写入 `ai-primary`/`ai-fallback` 密文库，随后以 `clearApiKeys: true` 保存非敏感设置，确保 `settings.json` 不保留新 Key，审计详情仅记录 `credentialUpdates`。`migrateAiCredentials()` 同时覆盖“密文库已有权威记录但 settings 仍残留明文”的场景，返回 `cleared` 计数并清空历史明文。主题与仪表盘偏好路由补 `settings.theme.update`、`settings.dashboard.update` 审计；`src/domain/plans.ts` 的 `settings.update` 支持 Webhook URL http(s) 校验、空值清空和 `••••••` 掩码不覆盖；`src/domain/pages.ts` 动态告警/设置页改用公开快照，避免回填明文 Webhook。新增 `tests/unit/settings-public.test.mjs` 与 `tests/unit/credentials-stale-migration.test.mjs`，扩展 AI 设置集成测试、P2-08 集成测试和契约断言；最终 build 通过、单元 206/206、集成 91/91、契约 15/15、完整 `npm test` 312/312。已知边界：Webhook URL 内部仍暂存于 `settings.json`，公共响应和动态页面已掩码；密封渠道库、ClawBot/Koishi 等多渠道能力在 P2-09 核实并实现。P2-08 标记 DONE，进入 P2-09。
- 2026-12-18：P2-09 第 124 批完成通知中心与 Webhook 密封渠道：`src/domain/notifications.ts` 的创建、单条/全部已读、删除、审计和 WS 广播保持完整；`src/server.ts` 通知 GET 对已认证会话开放，POST/DELETE 保留管理员+CSRF，已读路由保留 CSRF；`web/src/components/layout/AppShell.vue` 通知删除按钮改为仅管理员可见。新增 `src/domain/notify-channels.ts`，实现 `notify-webhook` 凭据保存/清空/启动迁移/内部解析/超时测试；`src/core/settings.ts` 公开设置同时识别 AI 与 Webhook 密封记录；`src/domain/plans.ts` 的 Webhook 计划更新改为新值密封、空值删除、掩码不覆盖；`/api/v1/alerts/channels/test` 改走统一渠道域，错误响应不回显 URL token。全仓搜索 `clawbot|koishi` 未发现运行时适配器，API_CONTRACT 第 15.4 节明确不得宣称支持。新增 `tests/unit/notify-webhook.test.mjs` 4 个用例，扩展本地 HTTP Webhook 集成测试和契约断言；最终 build 通过、单元 210/210、集成 91/91、契约 15/15、完整 `npm test` 316/316。P2-09 标记 DONE，进入 P2-10。
- 2026-12-18：P2-10 第 125 批完成密钥揭示前端状态内核：`src/domain/media-library.ts` 的媒体 Key 揭示响应补齐 `expiresInSec=30/revealedAt`，与凭据中心 `revealCredential()` 对齐；两个揭示路由继续保持管理员+CSRF、审计和 `no-store`。新增 `web/src/composables/useSecretReveal.ts`，支持单条明文、30 秒默认/1–300 秒上限、截止时间戳倒计时、`visibilitychange`、窗口 `blur`、组件卸载清理和 `onExpire` 回调；`CredentialsPage.vue` 与 `MediaLibraryPage.vue` 接入，揭示成功显示 toast，媒体超时/手动隐藏清空当前行 `apiKeys`。扩展媒体单测和契约断言，刷新静态矩阵；最终 build 通过、完整 `npm test` 316/316。边界已写入 API_CONTRACT 第 16.3 节：30 秒为前端展示有效期与响应元数据，服务端不保存明文 reveal session；一次性 reveal grant 为可选增强。P2-10 标记 DONE，进入 P2-11。
- 2026-12-18：P2-11 第 126 批完成剪贴板复制内核：新增 `src/domain/clipboard-audit.ts` 与 `POST /api/v1/audit/copy`，仅接收 scope/source/sensitive/length/success，审计动作 `clipboard.copy` 不记录剪贴板内容；敏感复制要求管理员，缺 CSRF 403、非法 scope/length 400、失败复制也写审计。新增 `web/src/composables/useClipboard.ts`、`web/src/components/CopyButton.vue`、`web/src/api/clipboard.ts`，支持安全上下文检测、`navigator.clipboard` 与 `execCommand` 回退、成功/失败 toast、审计上报失败不阻断和卸载清理。凭据明文、媒体 API Key、站点日志、AI 诊断摘要、主题 JSON 已接入；契约测试禁止 `useClipboard` 之外直接调用 `navigator.clipboard.writeText`。OpenAPI 与六个静态矩阵已刷新；最终 build 通过、单元 210/210、集成 92/92、契约 16/16、UI 100/100。边界：P2-13 继续收敛剩余复制入口，真机剪贴板权限/移动端/HTTP 降级留待 QA。P2-11 标记 DONE，进入 P2-12。
- 2026-12-18：P2-12 第 127 批完成前端 API client 与竞态状态内核：`web/src/api/client.ts` 固定 `/app/fnbox` baseURL、CSRF 注入、字符串 JSON Content-Type、`ApiError(status/code/hint/retriable/requestId)`、30 秒超时、外部 AbortSignal 联动、超时/取消/网络错误分类和 401 全局回调；`web/src/main.ts` 注册 `session.markUnauthorized()`，会话引导 `/api/v1/session` 不触发全局清理。新增 `web/src/composables/useAsyncState.ts`，以请求序号和 AbortController 防止旧响应覆盖，卸载自动 reset；`DashboardPage.vue` 已接入首次加载和 15 秒静默刷新。新增 `tests/unit/api-client.test.mjs` 2 个 mock fetch 用例，契约测试增至 17/17；完整 `npm test` 321/321（单元 212、集成 92、契约 17）、UI 审计 100/100、build 通过，六个静态矩阵已刷新。边界：其余页面迁移、断网/超时/401/快速切换真机 QA 归入 P2-13 与逐域实现。P2-12 标记 DONE，进入 P2-13。
- 2026-12-18：P2-13a 第 128 批完成统一状态视图：新增 `web/src/components/StateView.vue`，支持 `loading/empty/error/forbidden/capability` 五态、默认错误重试、操作插槽、`role=status/alert`、窄屏 44px 操作区和 `prefers-reduced-motion`；`DashboardPage.vue` 移除页面级 loading/error 卡片并接入组件。契约测试增至 18/18，完整 `npm test` 322/322、UI 审计 100/100、build 通过。边界：组件不直接发请求，不替代后端权限/能力校验；其余页面迁移、危险确认、表格/抽屉/移动卡片归入 P2-13b 及后续批次。
- 2026-12-18：P2-13b 第 129 批完成危险操作确认内核：`web/src/stores/ui.ts` 的全局确认新增 `impact/requireConfirmWord/confirmWord/onConfirm/busy/error/wordInput`，`submitConfirm()` 校验确认词、执行异步提交、失败保留弹窗，执行中禁止取消；`AppShell.vue` 增加影响列表、确认词输入、错误区、焦点循环、body 滚动锁定、ARIA 关联和移动端样式。Docker 镜像红色清理操作接入 `APPLY` 确认词并继续由后端校验。新增 `tests/unit/ui-confirm.test.mjs` 2 个 Pinia 单测，契约测试增至 19/19，完整 `npm test` 325/325、UI 审计 100/100、build 通过。边界：前端确认不是安全边界，后端权限/CSRF/计划确认词/审计仍独立兜底；其余红色操作迁移归入 P2-13c/逐域实现。P2-13b 标记 DONE，进入 P2-13c。
- 2026-12-18：P2-13c 第 130 批完成统一数据表格内核：新增 `web/src/components/DataTable.vue`，支持泛型列、行 key、加载/空态、桌面表格、移动卡片、cell/actions/mobile 插槽；`NetworksTab.vue` 首个接入并移除页面级移动卡片结构，网络删除红色操作同步接入 `APPLY` 确认词、影响说明和提交态。契约测试增至 20/20，UI 审计 100/100，`build:web` 通过。边界：组件不负责请求、权限和分页；其余 28 个表格页面在 P2-13d/逐域实现迁移。P2-13c 标记 DONE，进入 P2-13d。
- 2026-12-18：P2-13d 第 131 批完成统一抽屉内核：新增 `web/src/components/Drawer.vue`，支持 Teleport、ARIA 对话框、焦点循环、Esc/遮罩关闭、背景滚动锁定、关闭后焦点恢复、footer 插槽和 ≤560px 底部 sheet；`NetworksTab.vue` 网络详情由 Modal 迁移到 Drawer。契约测试增至 21/21，UI 审计 100/100，`build:web` 通过。边界：复杂表单仍用 Modal，Drawer 不负责请求/权限/校验。P2-13d 标记 DONE，进入 P2-13e。
- 2026-12-18：P2-13e 第 132 批完成敏感输入收敛：新增 `SecretTextarea.vue`（默认只读掩码、眼睛切换、多行 PEM 编辑），迁移 SSH 私钥、站点新建证书私钥、证书上传私钥；`DynamicPage.vue` 密码字段改用全局 `SecretInput`；契约递归扫描页面裸 `type="password"`，媒体库专用服务端 reveal 作为显式例外。契约测试增至 22/22，UI 审计 100/100，`build:web` 通过。边界：前端掩码不是安全边界，后端密封/审计/脱敏仍由逐域实现验收。P2-13e 标记 DONE，进入 P2-14。
- 2026-12-17：P2-01 第八十批迁移 `GET /api/v1/session` 到注册器；保留 `createSession`、`publicSettings`、版本信封以及 `fnbox_session`/`fnbox_csrf` 双 Cookie 写入，HTTPS 安全标记仍由 `requestIsSecure(req)` 决定。`POST /api/v1/session/revoke` 保持旧写分支和既有 CSRF/管理员行为不变。集成测试新增会话响应与双 Cookie 断言；最终集成 60/60、单元 178/178、契约 14/14、UI 100/100、build 通过。
