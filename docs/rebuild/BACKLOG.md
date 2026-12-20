# FnBox 重构 BACKLOG

> 规则：每次只做一个可验证小任务；完成后更新 `STATUS.md` 并回本文件勾选。禁止一次性生成整个项目；禁止把 UNVERIFIED 标成完成。

## 0. 阶段 0：仓库盘点与重建文档

### 0.1 已完成

- [x] 确认主工作树、当前分支、基线提交和远端。
- [x] 读取 `package.json`、README、前端路由、导航配置。
- [x] 盘点 `src/server.ts`、`src/core/capabilities.ts`、`src/adapters/native.ts`、`src/domain/pages.ts`。
- [x] 解析 `openapi.json`：100 路径、110 操作。
- [x] 盘点 `web/src/pages`、`api`、`stores`、组件和终端相关文件。
- [x] 盘点 1.6.4 历史 QA 报告和巡检产物位置。
- [x] 创建 `docs/rebuild/STATUS.md`。
- [x] 创建 `docs/rebuild/CAPABILITIES.md`。
- [x] 创建 `docs/rebuild/API_CONTRACT.md`。
- [x] 创建 `docs/rebuild/RISK_REGISTER.md`。
- [x] 创建 `docs/rebuild/BACKLOG.md`。

### 0.2 阶段 0 自检

- [x] 回收 `npm run typecheck` 结果：PASS，退出码 0。
- [x] 回收 `npm run test:unit` 结果：PASS，173/173。
- [x] 回收 `npm run test:contract`：PASS，14/14。
- [x] 回收 `npm run test:ui`：PASS，100/100。
- [x] 回收 `npm run build`：PASS，前端 220 模块构建成功。
- [x] 检查五份文档中的计数和路径是否与当前分支一致。
- [x] 确认未执行 `git add -A`、未提交、未推送、未触碰 NAS 写操作。
- [x] 将 `STATUS.md` 阶段 0 状态更新为 DONE。

## 1. 阶段 1：契约、权限、审计与测试点冻结

> 目标：先建立“路由—前端入口—权限—能力—审计—测试—验收”矩阵，再改代码。每个小任务必须可运行、可复核。

### 1.1 路由与契约矩阵

- [x] **P1-01 服务端路由提取脚本**：从 `src/server.ts` 提取方法、精确路径、前缀、正则、处理函数和行号，输出 `docs/rebuild/route-matrix.generated.json`。结果：128 个精确路径、149 个精确出现位置、15 个前缀/后缀族、17 条正则路由、59 个精确路径未登记 OpenAPI。
- [x] **P1-02 OpenAPI 差异表**：对比服务端路由、`openapi.json`、`web/src/api/*.ts` 实际调用，输出 `docs/rebuild/api-drift.md`。结果：147 个前端调用点；OpenAPI 独有 0、前端未匹配服务端 0；61 个前端调用点未被 OpenAPI 覆盖。
- [x] **P1-03 前端元素清单**：汇总历史 Playwright 运行时元素与当前 Vue 静态入口，输出 `docs/rebuild/ui-element-inventory.md`。结果：50 路由、435 个历史运行时元素、199 次交互、5 条复制记录、19 次高危阻断、51 个 Vue 文件；历史证据需在重构分支重跑。
- [x] **P1-04 权限矩阵**：标注每个 API 的匿名/普通用户/管理员/CSRF/能力层要求；输出 `docs/rebuild/permission-matrix.md`。结果为静态启发式：128 路由、72 写路由、68 静态管理员路由、70 项复核队列。
- [x] **P1-05 审计矩阵**：标注每个写操作、敏感揭示、复制、登录/会话、原生动作和 SSH/Docker exec 的审计点；输出 `docs/rebuild/audit-matrix.md`。结果：134 个静态 audit() 调用、83 个动作族、12 类必审域；拒绝/取消/复制审计边界待阶段 2 决策。
- [x] **P1-06 错误码与前端提示矩阵**：固定错误码、HTTP 状态、是否可重试、前端文案和是否需要通知；输出 `docs/rebuild/error-matrix.md`。结果：13 个错误码、537 个服务端抛出点；前端 client 需在阶段 2 透传 status/hint/retriable。
- [x] **P1-07 计划/确认契约测试**：为 plan 创建、过期、版本冲突、`YES/APPLY`、取消、执行、读回和审计补契约测试；输出 `docs/rebuild/plan-confirm-test-design.md`，当前为设计稿。
- [x] **P1-08 敏感字段清单**：列出 SSH 密码、API Key、Webhook、机器人 Token、ACME/DNS、证书私钥、镜像仓库凭据、媒体 Key、数据库密码等字段及脱敏/reveal 策略；输出 `docs/rebuild/sensitive-fields.md`。
- [x] **P1-09 复制与小眼睛专项测试设计**：按巡检任务生成测试用例，覆盖掩码、权限、二次验证、单条揭示、自动隐藏、审计、复制失败、剪贴板权限和移动端；输出 `docs/rebuild/copy-secret-test-design.md`。
- [x] **P1-10 阶段 1 自检**：运行 `npm run typecheck`、`npm run test:unit`、`npm run test:contract`、`npm run test:ui`；失败修复后再进入阶段 2。结果：typecheck 0、unit 173/173、contract 14/14、UI 100/100、build 成功（220 模块）。

### 1.2 全功能巡检清单（来自用户上传任务）

- [ ] 建立页面 → 元素名称 → 定位方式 → 预期行为 → 是否高危的完整清单。
- [ ] 覆盖 Vue Router 全部路由、隐藏路由、弹窗、抽屉和二级页面。
- [ ] 覆盖侧边导航、三级导航、Tab、分页、筛选、搜索、刷新、开关、复选框、单选和表单。
- [ ] 覆盖空状态、加载态、错误态、权限不足态和能力缺失态。
- [ ] 高危元素只验证二次确认弹窗、取消和不提交；禁止真实执行删除、重启、停止、覆盖。
- [ ] 小眼睛专项：默认掩码、列表不返回明文、有权限揭示、无权限拒绝、取消不显示、单条、自动隐藏、再次隐藏、审计、通知、禁止外部渠道获取、编辑不回填、移动端提示。
- [ ] 复制专项：配置片段、Compose、命令、证书/公钥、日志、站点配置、明文配置、分享链接、错误信息；验证剪贴板、提示、失败、审计和权限。
- [ ] 网络专项：请求方法、参数、状态码、返回结构、前端真实值、失败提示、超时/断网/服务未启动。
- [ ] 导航与移动端：菜单可达、返回、无死链、390px 宽度可点、弹窗/抽屉/表格横滚、小眼睛和复制不被遮挡。
- [ ] 报告格式：页面 | 元素 | 预期 | 实际 | 网络 | 控制台 | 截图 | 结论 | 问题 | 建议；单独列出缺失、无反应、接口报错、假成功、明文泄露、小眼睛缺失、复制失效、权限绕过、高危保护缺失。
- [ ] 输出 P0/P1/P2/P3 分级、可复现步骤、请求、报错、截图和最小修复建议。
- [ ] 给出“全功能验收通过”的量化判定标准。

## 2. 阶段 2：共享内核收敛

> 原则：先抽公共能力和测试网，不改变外部行为；每完成一个小任务运行相关测试。

- [x] **P2-01 HTTP 路由注册器**：把 `server.ts` 的 `if pathname` 分支逐步迁移为路由表，保留现有路径、方法和响应信封。进展：`src/core/router.ts` 骨架与 6 个单测已完成；`server.ts` 已接入注册器并迁移 `GET /api/v1/alerts/rules`、`GET /api/v1/alerts`、`GET /api/v1/sites/templates`、`GET /api/v1/sites/runtimes`、`GET /api/v1/checks`、`GET /api/v1/access-map/ipdb/status`、`GET /api/v1/access-map/aggregates`、`GET /api/v1/firewall/port-forwards`、`GET /api/v1/plans`、`GET /api/v1/ai/tools`、`GET /api/v1/sites/dns`、`GET /api/v1/sites/acme-account`、`GET /api/v1/sites/cert/adopt`、`GET /api/v1/settings`、`GET /api/v1/session`、`POST /api/v1/session/revoke`、`POST /api/v1/t5/start`、`POST /api/v1/t5/finish`、`POST /api/v1/t5/revoke`、`POST /api/v1/native/action`、`POST /api/v1/appstore/sources`、`DELETE /api/v1/appstore/sources`、`POST /api/v1/appstore/fnpack-sources`、`PATCH /api/v1/appstore/fnpack-sources/:id`、`DELETE /api/v1/appstore/fnpack-sources/:id`、`POST /api/v1/appstore/fnpack-sources/:id/sync`、`POST /api/v1/appstore/fnpack-install/preview`、`POST /api/v1/appstore/fnpack-install/apply`、`POST /api/v1/appstore/detail`、`POST /api/v1/appstore/action`、`POST /api/v1/appstore/github-install`、`POST /api/v1/checks/run`、`POST /api/v1/appstore/upload`、`POST /api/v1/guard`、`POST /api/v1/guard/remove`、`POST /api/v1/notifications`、`POST /api/v1/notifications/read`、`POST /api/v1/settings/probe`、`GET /api/v1/nav`、`GET /api/v1/openapi`、`GET /api/v1/capabilities`、`GET /api/v1/t5/status`、`GET /api/v1/t5/system`、`GET /api/v1/overview`、`GET /api/v1/metrics`、`GET /api/v1/plans/kinds`、`GET /api/v1/ssh/hosts`、`GET /api/v1/notifications`、`GET /api/v1/ai/sessions`、`GET /api/v1/tasks`、`GET /api/v1/backups`、`GET /api/v1/guard`、`GET /api/v1/appstore/sources`、`GET /api/v1/appstore/fnpack-sources`、`GET /api/v1/sites/backups`、`GET /api/v1/sites/changes`、`GET /api/v1/restic/repos`、`GET /api/v1/restic/jobs`、`GET /api/v1/restic/runs`、`GET /api/v1/restic/restores`、`GET /api/v1/restic/backrest`、`GET /api/v1/media-library/stack-guides`、`GET /api/v1/media-library/plans`、`GET /api/v1/media-library/config`、`GET /api/v1/media-library/status`、`GET /api/v1/media-library/stack-inspection`、`GET /api/v1/dashboard/live`、`GET /api/v1/logs/search`、`GET /api/v1/monitor/system`、`GET /api/v1/databases`、`GET /api/v1/firewall`、`GET /api/v1/firewall/fnos`、`GET /api/v1/firewall/ipblocker`、`GET /api/v1/docker/overview`、`GET /api/v1/sites/data`、`GET /api/v1/sites/inventory`、`GET /api/v1/access-map`、`GET /api/v1/docker/registry`、`GET /api/v1/sites/certs`、`GET /api/v1/sites/cert/download`、`GET /api/v1/config/credentials`、`GET /api/v1/diagnostics`、`GET /api/v1/audit/export`、`GET /api/v1/appstore/data`、`GET /api/v1/appstore/detail`、`GET /api/v1/appstore/icon`、`GET /api/v1/docker/containers`、`GET /api/v1/docker/{resource}` 正则资源族、`GET /api/v1/sites/config`、`GET /api/v1/sites/logs`、`GET /api/v1/diagnostics/export`、`GET /api/v1/alerts/fnos-notifications`、`GET /api/v1/files/trash`、`GET /api/v1/restic/status`、`GET /api/v1/files`、`GET /api/v1/files/content`、`GET /api/v1/files/download`、`GET /api/v1/plans/:id`、`GET /api/v1/plans/:id/verify`、`GET /api/v1/pages/:id`、`GET /api/v1/ai/sessions/:id`、`GET /api/v1/appstore/fnpack-sources/:id/cache`、`GET /api/v1/restic/repos/:id/snapshots`、`GET /api/v1/restic/repos/:id/snapshots/:snapshot/tree`、`GET /api/v1/docker/containers/:id/logs`、`GET /api/v1/docker/containers/:id/inspect`、`GET /api/v1/docker/containers/:id/stats`、`GET /api/v1/docker/compose/projects/:project/file`、`GET /api/v1/native/status`、`GET /api/v1/native/domains`、`GET /api/v1/native/read/:id`，集成测试 87/87、单元 179/179、契约 14/14、UI 100/100、build 通过；路由/权限静态提取器已识别注册器块，支持 `:param` 与 OpenAPI `{param}` 归一化（含参数名差异），API 漂移提取器支持注册器动态参数路由匹配和注册器正则路由；第 75–78 批继续迁移飞牛防火墙、IP 防护、Docker 只读资源族，并将证书私钥下载收紧为管理员 + 审计；第 79–80 批迁移基础只读与会话 GET；第 81 批修复宽正则遮蔽具体动态路由的匹配优先级；第 82 批迁移首个 POST 写路由会话撤销；第 83 批迁移 T5 授权开始/完成/撤销写路由；第 84 批迁移原生动作写路由；第 85 批迁移应用商店源 POST/DELETE；第 86 批迁移 fnpack 源创建/更新/删除/同步；第 87 批迁移 fnpack 安装预览/执行；第 88 批迁移应用商店详情/动作/GitHub 安装 POST；第 89 批迁移体检运行 POST；第 90 批迁移应用商店 FPK 上传 POST；第 91 批迁移防护新增/移除 POST；第 92 批迁移通知创建/已读 POST；第 93 批迁移能力探测刷新 POST；第 94 批迁移文件 ACL 检查 POST；第 95 批迁移巡检报告生成 POST；第 96 批迁移 AI 设置/主题/仪表盘偏好/SSH 主机创建 POST；第 97 批迁移凭据新增/AI 凭据迁移/限时揭示/删除；第 98 批迁移 SSH 主机测试/更新/删除；第 99 批迁移通知删除与告警渠道测试；第 100 批迁移告警规则增改删与告警确认/关闭；第 101 批迁移宿主防火墙、飞牛防火墙与 IP 防护写族；第 102 批迁移 IPDB 导入/设置/更新；第 103 批迁移数据库查询与 Docker 卷创建/删除；第 104 批迁移 Docker 容器执行/重命名/提交与 Compose 保存/升级；第 105 批迁移站点备份/安装/模板/运行时/清单导入；第 106 批迁移站点动作/批量/批量证书/ACME/DNS/证书；第 107 批迁移计划创建、`:id/apply` 与 `:id/rollback-draft`，同步更新契约静态断言；第 108 批迁移文件上传、在线保存与复制/移动/删除计划；第 109 批迁移任务增改删/运行与备份创建/校验计划，并更新 IMP-004a 静态收敛锁；第 110 批迁移 restic 仓库、任务、快照删除与恢复写族；第 111 批迁移联动媒体库配置、Key 揭示、扫描、Compose 预览、计划创建/执行，并更新契约静态断言；第 112 批迁移 AI 问答/SSE 与计划草案，同步更新 AI 契约断言；第 113 批完成 `api()` 旧 `if pathname` 分发清零、未注册 API 404 兜底测试和全量自检。P2-01 完成：静态矩阵为 170 条精确路由、1 条正则路由，集成 88/88、单元 179/179、契约 14/14、UI 100/100、build 通过；注册器 `admin/csrf/capability` 元数据的统一强制执行留到 P2-02。
- [x] **P2-02 统一中间件**：身份、CSRF、管理员、JSON body、错误转换、安全头、请求 ID 和访问日志。进展：已新增 `src/core/middleware.ts`，落地 `applySecurityHeaders()`、`ensureRequestId()`（合法入站 ID 复用、非法值 UUID、响应头回写）、`enforceRoutePolicy()`（注册器 `csrf/admin` 元数据在处理器前统一执行，顺序为 CSRF → 管理员）、`readJsonBody()`（1MB、JSON 对象、空体 `{}`、超限销毁）和 `installAccessLog()`（`data/access/YYYY-MM-DD.jsonl`，不记录 query/body/敏感头）；`server.ts` 已接入安全头、请求 ID、访问日志、策略执行，并将 79 处本地 `body(req)` 收敛到统一 JSON 读取器。错误转换继续由 HTTP 入口 `asAppError() + fail()` 输出统一信封，P2-03 深化未知错误脱敏与诊断关联。新增 5 个中间件单测和 1 个集成测试；最终集成 89/89、单元 184/184、契约 14/14、UI 100/100、build 通过。处理器内既有 CSRF/admin 调用暂保留为纵深防御，后续逐域清理；`capability` 元数据随逐域实现标注并复核顺序；访问日志查询/保留策略在审计与运维内核中继续收敛。
- [x] **P2-03 统一错误处理**：所有路由使用 `AppError`，未知错误不泄露堆栈到客户端，诊断包可追溯。进展：`src/core/middleware.ts` 新增 `sendErrorResponse()`，HTTP 入口统一捕获 `handle()` 异常；`AppError` 保留状态码/错误码/message/hint/retriable，非 `AppError` 对客户端统一返回 `FNBOX_INTERNAL` 通用提示，完整 stack 仅写入 `data/errors/YYYY-MM-DD.jsonl` 并在控制台带 requestId 输出。错误信封新增 `requestId`，与 `X-Request-Id` 对齐；`GET /api/v1/diagnostics` 与 `/diagnostics/export` 返回最近 100 条错误摘要，管理员可见完整记录，非管理员仅见 `ts/requestId/method/path/status/code/retriable`。新增 2 个错误响应单测和诊断脱敏集成断言；最终集成 89/89、单元 186/186、契约 14/14、UI 100/100、build 通过。历史领域层 raw `throw new Error` 已不会向客户端泄漏堆栈，后续逐域实现时替换为显式 `AppError` 并补充领域错误码。
- [x] **P2-04 审计服务**：统一 `audit()` 调用、敏感字段脱敏、失败/拒绝/取消记录、审计导出权限。进展：`src/core/store.ts` 新增 `redactAuditValue()` 递归脱敏敏感键、`v1:` 密文和 PEM 私钥；`audit()` 写入前统一脱敏，新增 `verifyAuditChain()` 校验每日哈希链，新增 `securityEvent()` 写入 `data/security/YYYY-MM-DD.jsonl`。`enforceRoutePolicy()` 在 CSRF/admin 拒绝时写 `authz.denied` 安全事件（uid/source/requestId/method/path/reason），不污染业务审计哈希链；`GET /api/v1/audit/export` 保持管理员专属并记录 `audit.export`，新增管理员专属 `GET /api/v1/audit/verify` 并记录 `audit.verify`。新增 3 个审计存储单测、拒绝事件单测和审计校验集成测试；最终集成 89/89、单元 189/189、契约 14/14、UI 100/100、build 通过；静态矩阵为精确路由 171、管理员静态路由 119、审计调用 137。`audit()` 已支持 `*.cancel` 动作；P2-05 已落地计划取消端点与 `plan.cancel` 审计。
- [x] **P2-05 计划与确认内核**：统一 plan schema、TTL、乐观锁、确认词、执行器注册、读回、回滚草稿和审计。进展：既有 `src/domain/plans.ts` 已具备统一 `Plan` schema、10 分钟 TTL、`resourceVersion` 乐观锁、红级 `APPLY` 确认、`verifyAppliedPlan()` 读回、`rollback-draft` 草案和 `plan.create/apply` 审计；本批新增 `src/core/plan-executor-registry.ts` 执行器注册表（精确动作、最长前缀匹配、重复 ID/动作拒绝），新增 `src/domain/plan-executors.ts` 并将 `alerts.ack/alerts.close` 迁移为注册执行器，`applyPlan()` 优先走注册表，未注册动作保留旧领域分支。新增 `POST /api/v1/plans/:id/cancel`（管理员+CSRF、可选 expectedVersion、重复取消幂等、applied/failed 拒绝、取消后禁止 apply），取消写 `plan.cancel` 审计；计划状态扩展 `canceled/canceledAt/canceledBy/cancelReason`。新增 2 个执行器注册单测和 1 个取消全链路集成测试；最终集成 90/90、单元 191/191、契约 14/14、UI 100/100、build 通过；静态矩阵为精确路由 172、管理员静态路由 120、审计调用 138。前端计划中心的取消按钮和执行器可视化在 P2-13/逐域页面实现中接入；后续域迁移时按注册执行器模式逐步替换 `applyPlan()` 内联分支。
- [x] **P2-06 会话与 CSRF 加固**：评估多实例会话、Cookie 属性、WS CSRF、会话撤销和过期测试。进展：`src/core/identity.ts` 保持进程内单实例会话，固定 `HttpOnly; SameSite=Lax`、HTTPS `Secure`、8 小时空闲/12 小时绝对过期、按 uid 撤销和双提交 CSRF；WebSocket `/ws/ssh`、`/ws/docker-exec` 已使用会话 Cookie + `?csrf=` 校验，访问日志不记录 query string。新增 `tests/unit/identity.test.mjs` 5 个用例，覆盖 Cookie 属性、CSRF 有效/错误/缺失、空闲与绝对过期、按 uid 撤销、WS CSRF 和安全请求识别；最终集成 90/90、单元 196/196、契约 14/14、UI 100/100、build 通过。多实例共享会话结论已写入 API_CONTRACT：飞牛应用单 Node 进程内网关 Socket 与端口服务共享 Map，未来多实例必须先改共享签名会话存储。
- [x] **P2-07 WebSocket 内核**：通用通知 WS、SSH、Docker exec 的鉴权、心跳、限流、关闭和错误事件。完成（第 120–122 批）：`src/core/ws-gateway.ts` 实现通用 `/ws` 的 CSRF、跨站来源、协议 Ping/Pong、30 秒心跳超时、30 条/10 秒消息限流、非法 JSON/超限关闭、断线清理、`ws.connect` 审计和拒绝安全事件；`src/core/ws-hub.ts` 支持 uid 元数据与定向广播；`src/core/ws.ts` 新增 `sendWsPing()`。新增 `src/core/ws-terminal.ts`，SSH/Docker PTY 共用 30 秒心跳、10 分钟空闲超时、256KiB 文本帧上限、1003/1009 关闭和 `ws.terminal.denied` 安全事件；交互式终端不套用通知 WS 文本限流。新增 5 个终端守护单测和 1 个终端契约测试；最终 build、单元 204/204、集成 90/90、契约 15/15、UI 100/100 通过。
- [x] **P2-08 设置内核**：公开设置、AI 设置、主题、仪表盘偏好、通知渠道和敏感配置分离。完成（第 123 批）：`publicSettings()` 对 AI 主/备 Key 与 Webhook URL 统一掩码，AI 掩码同时识别 `settings.json` 历史明文和 `credentials.json` 密封记录；`POST /api/v1/settings/ai` 不再把新 Key 写入 `settings.json`，而是直接 `upsertCredential('ai-primary'/'ai-fallback')`，审计只记录 `credentialUpdates`；主题与仪表盘偏好保存补 `settings.theme.update`、`settings.dashboard.update` 审计；`settings.update` 计划支持 Webhook URL http(s) 校验、空值清空和 `••••••` 掩码不覆盖；动态告警/设置页改用公开快照回填。新增公开设置掩码单测、历史明文残留清理单测和 P2-08 集成/契约断言；最终单元 206/206、集成 91/91、契约 15/15、完整 `npm test` 312/312 通过。边界：Webhook URL 目前仍在 `settings.json` 内部保存，公共响应和动态页面已掩码；密封渠道库与多渠道适配在 P2-09 通知中心继续。
- [x] **P2-09 通知中心**：站内通知、未读、已读、删除、WS 广播、Webhook 测试；搜索并确认 ClawBot/Koishi 等渠道是否已有实现。完成（第 124 批）：`src/domain/notifications.ts` 保持通知创建/单条已读/全部已读/删除、审计和 WS 广播；`/api/v1/notifications` GET 对已认证会话开放，POST/DELETE 保留管理员+CSRF，`/read` 保留 CSRF；前端通知面板通过 `/ws` 实时刷新，删除按钮仅管理员可见。新增 `src/domain/notify-channels.ts`，将 Webhook URL 迁入 `notify-webhook` 密封凭据，启动迁移历史明文，计划更新支持新值密封、空值清空和 `••••••` 掩码不覆盖；`/api/v1/alerts/channels/test` 改走统一渠道域，10 秒超时、固定错误脱敏和 `notify.test` 审计。全仓静态搜索确认无 ClawBot/Koishi 运行时适配器，契约明确不得宣称支持。新增 4 个 Webhook 渠道单测并扩展本地 HTTP 集成测试、契约断言；最终单元 210/210、集成 91/91、契约 15/15、完整 `npm test` 316/316 通过。剩余逐域验收：通知去重、失败重试、渠道管理 UI 和 ClawBot/Koishi 真实适配。
- [x] **P2-10 密钥揭示内核**：统一掩码、reveal 权限、短期明文、超时、审计、通知和前端状态。完成（第 125 批）：凭据中心与媒体库揭示均保留管理员+CSRF、`credential.reveal`/`media-library.api-key.reveal` 审计和 `Cache-Control: no-store`；媒体揭示响应补齐 `expiresInSec=30/revealedAt`。新增 `web/src/composables/useSecretReveal.ts`，统一管理 30 秒倒计时、`visibilitychange`/窗口失焦/卸载清理和 `onExpire` 内存清空；`CredentialsPage.vue` 与 `MediaLibraryPage.vue` 已接入，揭示成功有 toast 通知，媒体超时/手动隐藏会清空当前行明文。扩展媒体单测与契约断言；最终 build 通过、完整 `npm test` 316/316 通过。边界：30 秒是前端展示有效期与响应元数据，服务端未保存一次性 reveal session；服务端单次授权 token 为可选增强。明文复制审计与共享复制组件归入 P2-11，共享小眼睛/SecretInput 收敛归入 P2-13。
- [x] **P2-11 剪贴板内核**：统一 `CopyButton`/`useClipboard`、安全上下文检测、失败提示、明文复制审计。完成（第 126 批）：新增 `src/domain/clipboard-audit.ts` 与 `POST /api/v1/audit/copy`，只记录 scope/source/sensitive/length/success，敏感复制要求管理员，缺 CSRF/非法参数分别 403/400，失败复制也审计；新增 `web/src/composables/useClipboard.ts`、`web/src/components/CopyButton.vue` 和 `web/src/api/clipboard.ts`，支持安全上下文检测、`execCommand` 回退、成功/失败 toast、审计上报失败不阻断和组件卸载清理。凭据明文、媒体 API Key、站点日志、AI 诊断摘要、主题 JSON 已接入；契约测试禁止 `useClipboard` 之外直接调用 `navigator.clipboard.writeText`。集成测试 92/92、单元 210/210、契约 16/16、UI 100/100、build 通过。剩余：P2-13 收敛全部复制入口，QA 真机验证剪贴板权限/移动端/HTTP 降级。
- [x] **P2-12 前端 API client**：统一 baseURL、CSRF、错误、401、取消请求、竞态保护和 loading/error 状态。完成（第 127 批）：`web/src/api/client.ts` 固定 `/app/fnbox` 前缀、CSRF 注入、JSON/FormData 内容类型处理、`ApiError(status/code/hint/retriable/requestId)`、30 秒超时、外部 AbortSignal 联动、`FNBOX_REQUEST_TIMEOUT/ABORTED/NETWORK_ERROR` 分类和 401 全局回调；`main.ts` 注册 `session.markUnauthorized()`，会话引导 `/api/v1/session` 不触发全局清理。新增 `web/src/composables/useAsyncState.ts`，用请求序号 + AbortController 防止旧响应覆盖，并在卸载时清理；`DashboardPage.vue` 已接入。新增 `tests/unit/api-client.test.mjs` 2 个用例，契约测试增至 17/17。剩余：P2-13/逐域页面迁移 loading/空/错/重试与 Tab 竞态，QA 验证断网、超时、401 和快速切换。
- [ ] **P2-13 通用 UI 组件**：确认弹窗、危险操作确认、空态/错误态/加载态、表格、抽屉、移动端表格、敏感输入框和复制按钮。共享内核已完成（第 128–132 批 P2-13a–e）：`StateView`、全局危险确认、`DataTable`、`Drawer`、`SecretInput/SecretTextarea`、`CopyButton/useClipboard`、统一 API client/异步状态均已落地并有契约/单测；Docker 网络页完成表格/抽屉/红色确认示范，Docker 镜像清理完成红色确认示范。剩余页面级迁移（其余 28 个表格页面、其余红色写操作、其余页面五态、真机敏感输入/剪贴板 QA）并入阶段 3 逐域实现，不把组件存在误标为全页面完成。
- [x] **P2-14 阶段 2 自检**：`npm run typecheck`、`npm run test:unit`、`npm run test:contract`、`npm run test:integration`、`npm run test:ui`、`npm run build`。完成（第 133 批）：typecheck 退出 0；单元 214/214、契约 22/22、集成 92/92、UI 100/100；`npm run build` 成功。日志：`/tmp/fnbox-p2-14-selfcheck.log`。

## 3. 逐域实现顺序

> 每域完成标准：代码 + 权限校验 + 错误处理 + 审计点 + 测试点 + 验收说明。未完成测试和读回前不得标 DONE。

### 3.1 应用中心

- [x] **D3.1-01 应用中心首批页面级收敛**：`AppStorePage.vue` 接入 `StateView`；安装/更新/卸载/手动 FPK 红色动作接入影响说明与 `APPLY`，启动/停止/重启黄色动作接入 `YES`；手动 FPK 先确认后上传；契约测试 D3.1-01 固定前端顺序与后端确认/审计标记。完整 `npm test` 329/329、契约 23/23、UI 100/100、`build:web` 通过。
- [x] **D3.1-02 源管理页面收敛**：GitHub/fnpack 源列表接入状态视图、删除影响说明、提交中状态和错误重试；契约 24/24、完整 `npm test` 330/330。
- [x] **D3.1-03 fnpack 预览/执行页面收敛**：预览加载/失败重试、风险/回滚/写路径、`APPLY`、执行错误、提交态、成功读回面板和后端 `app list` 读回/审计已落地；契约 25/25、完整 `npm test` 331/331。
- [x] **D3.1-04 应用中心域本地验收收口**：复核普通用户/CSRF/确认词/能力负向测试、审计成功失败拒绝路径、图标代理与 GitHub 源安全策略；输出应用中心域验收说明和 NAS 只读巡查清单。完整 `npm test` 334/334、契约 26/26、UI 100/100、build 通过。
- [ ] **D3.1-05 NAS 真机只读巡查（BLOCKED）**：2026-12-18 只读核查显示 NAS `fnbox=noinstall`，`/vol1/@appcenter/fnbox` 与 `/var/apps/fnbox/target` 不存在，但 `/vol1/@appdata/fnbox`、`/vol1/@appconf/fnbox` 保留；需用户批准恢复/安装后，再执行 API/浏览器/移动端/图标/高危取消巡查。不得自动安装或覆盖旧数据。
- [ ] 应用列表、详情、图标、来源、fnpack 源、缓存和同步的真机读回。
- [ ] 安装预览、下载校验、`APPLY` 确认、执行、读回和审计的真机验证。
- [ ] GitHub Release 源、上传安装包和外部源安全策略的真机网络验证。
- [ ] 验收：普通用户不能安装；管理员/CSRF/确认词缺失被拒；预览不产生写；失败可追踪；不自动卸载旧应用。

### 3.2 Docker

- [x] **D3.2-01 容器动作确认收敛**：单个/批量启动接入 `YES`，停止/重启/删除接入 `APPLY`；补充目标、影响、数据保留、审计和批量部分失败说明；后端执行前校验确认词，契约 27/27、完整 `npm test` 336/336、UI 100/100。
- [x] **D3.2-02a 数据卷创建/删除安全收口**：创建接入 `YES`，删除接入 `APPLY`；补充挂载容器、数据不可恢复、审计和提交态；后端执行前校验并写 `docker.volume.create/delete` 审计，契约 28/28、完整 `npm test` 338/338、UI 100/100。
- [x] **D3.2-02b 镜像/网络页面收敛**：镜像拉取/导入/导出接入 `YES`，删除/清理接入 `APPLY`；网络创建/连接/断开接入 `YES`，删除接入 `APPLY`；补充动作标识、影响说明、错误态和提交态，契约 29/29、完整 `npm test` 340/340、UI 100/100。
- [x] **D3.2-03a Compose/仓库/设置基础收敛**：Compose 项目动作/创建接入 YES/APPLY，仓库拉取接入 YES，Compose/仓库/设置状态视图和移动卡片提交态补齐；契约 30/30、完整 `npm test` 342/342、UI 100/100。
- [x] **D3.2-03b Compose 编辑器与升级重建**：YAML 保存/升级重建接入 APPLY，补充备份、写后回读、升级步骤、部分失败语义、审计和统一状态；契约 31/31、完整 `npm test` 343/343、UI 100/100。
- [ ] **D3.2-03c Docker 日志/详情与真机验收**：已完成容器日志与镜像详情加载/错误/重试状态（契约 32/32、完整测试 344/344）；仍缺日志截断/流式追踪、详情字段结构化、Docker 能力缺失降级和 NAS 真机只读/写操作验收。
- [ ] 概览、容器、镜像、网络、卷、Compose、仓库、设置和日志。
- [ ] 容器启停重启删除、exec、一次性命令、重命名、提交、统计。
- [ ] Compose 文件读取/保存、升级、项目容器和卷挂载展示。
- [ ] 验收：Docker 不可用时明确降级；高危动作只到确认；写操作有计划、审计和读回；终端 WS 鉴权和归属校验。

### 3.3 文件

- [ ] 授权根浏览、目录、搜索、文本编辑、上传下载、回收站。D3.3-01 已完成复制/移动/恢复 `YES`、删除/彻底删除 `APPLY`；D3.3-02 已完成普通上传 `YES`、覆盖上传 `APPLY`、在线保存 `YES` 和浏览/回收站 StateView；搜索、下载审计与专项路径测试仍待完成。
- [ ] 复制、移动、删除计划；ACL 检查；路径 realpath 和符号链接防护。D3.3-01 已补齐文件计划执行前确认词和前端影响/回滚展示；ACL 与符号链接专项仍待完成。
- [ ] 验收：越权路径、`..`、符号链接、空字节和超大文件被拒；删除/移动/复制走预览和确认；审计记录目标和结果。D3.3-01 已固定缺 `APPLY` 时 412、不执行、不写成功审计；D3.3-03 已固定空字节、符号链接越界、上传越界和超大保存拒绝；ACL、下载审计与真机读回仍待验收。

### 3.4 存储只读

- [x] 磁盘、挂载、容量、inode、块设备、SMART/温度等只读展示（以官方/系统可获得证据为准）。D3.4-01 复核 `/api/v1/pages/storage` 与 `GET /api/v1/monitor/system`，本地动态页和监控快照保持只读；NAS 真机 SMART/温度证据待恢复后采集。
- [x] 明确不提供格式化、挂载、卸载、删除、电源和重启。D3.4-01 已在计划创建、`/plans/kinds`、原生动作适配器和存储页四处收敛；`storage.*`/`power.*` 计划返回 403，`storage.mount/umount` 动作移除，存储页展示只读边界且无动作区。
- [x] 验收：前端无危险写入口；后端禁用动作有测试；能力缺失显示原因。D3.4-01 已补契约与集成测试；存储监控不可用时动态页展示原因，NAS 真机能力缺失/降级仍待恢复后验证。

### 3.5 用户

- [x] 用户列表、状态、角色、共享/权限监控（只读优先）。D3.5-01 复核 T4 账号/用户组、SSH 只读用户监控、SMB 账号、会话、sudo/wheel 与 sudoers 规则；页面固定只读边界，不展示用户写动作。
- [x] 若官方支持用户写操作，先补接口证据、权限、审计和确认；否则保持只读并说明边界。D3.5-01 因缺少 NAS 官方 `user add/mod/set-admin` 真机证据，移除未验证的 `users.add/mod/set-admin` 原生动作，执行器入口纵深拒绝；后续若恢复写能力必须另立切片补官方证据、管理员/CSRF、计划确认、审计、读回和测试。
- [x] 验收：不虚构创建/删除/改密能力；敏感字段脱敏；普通用户不可越权。D3.5-01 已补契约/集成/单测：`/api/v1/pages/users` 仅管理员，普通用户 403；用户监控不回传 passwd 第二字段哈希；原生动作目录不暴露写动作。NAS 真机账号、角色、共享授权和 sudoers 只读证据仍待恢复后采集。

### 3.6 日志

- [x] **D3.6-01 日志查询边界与页面状态收敛**：`/api/v1/logs/search` 固定 `q<=200`、`limit=1..200`、`from/to` 日期校验和 `from<=to`；审计/变更来源保持管理员门禁；`LogsPage.vue` 接入 `StateView`、403 识别、管理员来源/导出按钮收敛，并把日期范围和 limit 传给后端。契约 38/38、集成 103/103、完整 `npm test` 357/357、UI 100/100、build 通过。
- [ ] 应用日志、系统日志的官方来源映射、实时流式追踪、导出文件格式和 NAS 真机日志保留策略；当前 `events/audit/changes` 是面板本地 JSONL 来源，不得宣称等同 fnOS 全部系统日志。
- [x] 验收：日志查询有范围和上限；审计导出需管理员；敏感字段脱敏；导出动作写审计。D3.6-01 已固定参数边界、管理员门禁、`audit.export` 审计和 `audit()` 递归脱敏；NAS 真机导出读回与敏感字段抽样仍待恢复后验收。

### 3.7 下载

- [x] **D3.7-01 下载域只读收口与页面登记**：新增 `/downloads` 动态页和“媒体与文件”导航；页面只调用 `download.list` 只读探测，固定 UNVERIFIED 与只读边界，不绑定任务写动作；移除缺少 NAS 真机证据的 `download.add/pause/resume/rm` 动作目录映射，执行器对非 `download.list` 的 `download.*` 纵深拒绝。契约 39/39、集成 104/104、下载执行器守卫单测 1/1、完整 `npm test` 360/360、UI 100/100、build 通过。
- [ ] 阶段 1 真机确认 native `download` 域返回结构、scope、错误码和官方能力；NAS 恢复后执行只读命令并抽样核对字段。
- [x] 若仅支持只读列表：实现状态/列表 UI 和能力受限说明；不虚构下载任务写操作。D3.7-01 已落地只读页、原始 JSON 兜底展示和能力/授权失败说明。
- [ ] 若官方支持任务管理：补 API、权限、确认、审计、错误和测试；新增/暂停/继续/删除必须先取得官方证据，不得恢复当前未验证动作。

### 3.8 相册

- [x] **D3.8-01 相册域只读收口与页面登记**：新增 `/photos` 动态页和“媒体与文件”导航；页面只调用 `photos.folders` 只读探测，固定 UNVERIFIED 与只读边界，不绑定上传/删除/移动/分享动作；执行器对非 `photos.folders/search/info` 的 `photos.*` 纵深拒绝，相册读取写 `photos.read` 审计。契约 40/40、集成 105/105、相册守卫单测 1/1、完整 `npm test` 363/363、UI 100/100、build 通过。
- [ ] 阶段 1 真机确认 native `photos` 域 scope、返回字段、分页、错误码和真机可用性；NAS 恢复后执行只读命令并抽样核对字段。
- [x] 只读相册目录/状态展示；不删除、移动或上传用户照片，除非官方接口和批准流程齐备。D3.8-01 已落地只读目录、原始 JSON 兜底、能力/授权失败说明和写动作守卫。
- [ ] 验收：无官方能力时显示 UNVERIFIED/受限，不使用 mock 数据。D3.8-01 本地契约/集成已固定；NAS 真机字段与照片元数据敏感性仍待恢复后验收。

### 3.9 百度网盘移除与 115 网盘核查

- [x] **D3.9-01 百度网盘移除**：删除 `baidu` 原生域、`baidu.status/ls/mkdir/rm` 动作、参数映射和 T5 `trim.baidu_netdisk.all` scope；执行器对直调 `baidu.*` 返回 403，HTTP 动作目录缺失时返回 400；契约、集成和守卫单测固定移除结果。完整 `npm test` 366/366、UI 100/100、build 通过。
- [x] **NAS 115 网盘只读核查**：确认 `/vol1/@appcenter/pan115` 是已安装独立应用，包含打包服务端、Vue 静态资源和 `.apihub.json`（127.0.0.1:19006、`/api`、`/ws`、26 个端点）；应用目录无 `.git`，不是 Git 源码仓库。`app.sock` 业务请求需要 `X-Trim-Userid` 网关身份头，未绕过鉴权。
- [ ] 若后续接入 115 网盘：先冻结应用 API 契约、网关身份、账号凭据存储/撤销、管理员/CSRF、审计、计划确认词、写后读回、错误脱敏和前端页面；不得直接复用第三方应用内部令牌或把 `server.mjs` 当作 FnBox 原生适配器。
- [ ] NAS 恢复 fnbox 安装后，对 115 应用做只读健康/账号状态抽样；任何登录、绑定、上传、下载、删除、转存或备份写操作均需单独 plan 和用户批准。

### 3.10 系统

- [x] **D3.10-01 系统监控只读边界、五态和采集降级**：新增 `src/domain/system-monitor.ts` 统一采集器，CPU、内存、负载、运行时长、温度、磁盘、块设备、网络、进程、端口、路由、DNS 逐来源 `safeCollect()`；单来源失败返回安全 fallback、脱敏错误并写入 `degraded`。`GET /api/v1/monitor/system` 保持登录可读，前端 `MonitorPage.vue` 接入 `StateView`、403/错误/空态、AbortSignal 竞态取消、静默刷新保留旧快照和降级提示；页面固定不绑定电源、重启或 Docker 服务写动作。契约 42/42、单元 221/221、集成 106/106、UI 100/100、完整 `npm test` 369/369、build 通过。
- [ ] CPU、内存、负载、网络、温度、进程、运行时间、系统版本和硬件信息。D3.10-01 已覆盖本地 T2 快照与降级；系统版本、硬件型号、SMART/温度真机字段和 NAS 抽样仍待恢复后只读验收。
- [x] 电源、重启、关机保持只读/禁用；不提供宿主级控制。D3.4-01 已在计划、原生执行器和存储页固定拒绝；D3.10-01 契约继续禁止监控页绑定 `power.*`、`system.reboot/poweroff` 和 Docker 服务写动作。
- [ ] 验收：监控数据真实；能力缺失有降级；无危险电源按钮。本地契约/单测/集成已覆盖降级和无写入口；NAS 真机数据真实性、权限展示和 390px 页面巡检仍待 NAS 恢复或用户批准只读巡查。

### 3.11 网络

- [x] **D3.11-01 网络基础只读概览**：新增 `src/domain/network-overview.ts` 与 `GET /api/v1/network/overview`，接口、网卡流量、监听端口、路由、DNS 逐来源安全采集和脱敏降级；`/network` 切换到专用 `NetworkPage.vue`，接入五态、AbortSignal、10 秒静默刷新、降级提示和只读边界。契约 43/43、单元 223/223、集成 106/106、UI 100/100、完整 `npm test` 372/372、build 通过。
- [ ] 网络接口、路由、DNS、监听端口、连接和端口转发只读/受控展示。D3.11-01 已覆盖接口、流量、端口、路由和 DNS；活动连接明细、NAT 端口转发真机抽样和字段权限仍待 NAS 恢复后验收。
- [x] IP 访问地图、离线 IPDB、城市聚合和下钻已有本地实现：`/api/v1/access-map`、`/api/v1/access-map/ipdb/*`、`/api/v1/access-map/aggregates`、`AccessMapTab.vue`、`AccessCityAggregation.vue`、`IpdbManager.vue` 和离线地图组件均有测试；NAS 真机来源、IPDB 更新和移动端巡检仍待验收。
- [ ] 端口转发写操作必须另立 D3.13-04c 切片：D3.13-04a 已完成管理员只读快照 `GET /api/v1/firewall/port-forwards` 的前端五态、取消和只读边界；新增/删除 DNAT/REDIRECT、运行时规则与持久化必须先确认飞牛官方能力或 NAS 只读证据，再走 plan、影响说明、确认词、执行、读回、审计和 SSH 写桥受控回退。
- [ ] 验收：地图数据来源和更新校验明确；IPDB 导入/更新有校验和审计；端口转发写操作走确认。本地契约/集成已覆盖 IPDB 写路由 CSRF/管理员、校验和审计；真机写路径与端口转发写操作尚未实现/批准。

### 3.12 数据库

- [x] **D3.12-01 数据库查询安全切片**：新增 `detectDatabaseWrite()` 引擎感知 SQL/Redis/MongoDB 写识别；Redis/Mongo 执行参数改为 `"$1"` 引用；写操作执行前强制 `APPLY`；查询长度 8000、超时 1–60 秒、输出 256KiB 截断；成功/非零退出/执行异常写 `database.query` 审计且不记录完整查询文本。契约 44/44、单元 223/223、集成 106/106、typecheck/build 通过。
- [ ] MySQL/MariaDB/PostgreSQL/Redis/MongoDB 容器发现、版本、端口、环境键和凭据状态。后端已有 Docker 容器发现、镜像分类、端口、环境键和 `hasPassword` 脱敏；NAS 真机字段、版本和权限仍待恢复后只读抽样。
- [x] **D3.12-02 数据库页前端收敛**：`DatabasesPage.vue` 已迁移到 `StateView`/`useAsyncState`/AbortSignal，覆盖初始加载、403、Docker 能力缺失、错误、空态、静默刷新失败和旧快照保留；查询弹窗已补提交态、内联错误、8000 字符计数、引擎级写提示、APPLY、结果元数据和截断提示。契约 45/45、单元 223/223、集成 106/106、UI 100/100、build 通过。
- [x] 数据库页内启动/重启/停止按钮已移除，`nativeDockerAction` 直调已删除；容器生命周期统一引导到 D3.2 Docker 页计划与确认链路，数据库域只保留实例只读展示和管理员查询。
- [ ] 只读查询与写 SQL/Redis/Mongo 命令分离；写操作需确认、审计、结果截断和错误处理。D3.12-01 已在后端固定确认词、审计、超时和截断；前端引擎级提示与写后读回仍待 D3.12-02/真机验收。
- [ ] 验收：不返回密码明文；容器 ID 校验；写操作可追溯；查询超时和输出上限生效。本地单元/契约/集成/UI 已覆盖命令构造、管理员/CSRF、参数限制、审计结构、前端五态和写入口收敛；NAS 真机数据库查询、凭据状态、写操作批准后的读回审计和 390px 移动端巡检仍为 UNVERIFIED。

### 3.13 宿主防火墙

- [x] D3.13-01 SSH 标准防火墙写加固：`/api/v1/firewall/rules` 与 `/rules/delete` 执行前强制 `APPLY`，成功/失败/异常审计，写后 best-effort 读回；前端影响说明、确认词、提交态和读回提示已落地。
- [x] D3.13-02 防火墙页 SSH Tab 状态收敛：迁移 `StateView`/`useAsyncState`/AbortSignal/序号竞态，静默刷新保留旧快照，补齐 403/初始错误/加载/空态/内联刷新错误。
- [x] D3.13-03 飞牛原生防火墙与 IP 封禁写路径复核：启用/停用、原生规则新增、黑名单/白名单增删、自动封禁规则保存均在写通道前强制 `APPLY`，写后 best-effort 读回并记录 `readbackOk/readbackError`，成功/失败/异常写审计；`FnosFirewallTab.vue` 与 `IpBlockerTab.vue` 补齐影响说明、确认词、提交态和读回提示。契约 48/48、完整 `npm test` 382/382、typecheck/build 通过。
- [x] D3.13-04a 端口转发只读页收敛：`PortForwardTab.vue` 接入 `useAsyncState`/`StateView`/`ApiError`/AbortSignal，覆盖初始加载、403、初始错误、空规则、不可用快照、成功表格/移动卡片和静默刷新保留旧快照；固定 `iptables -t nat -S` 只读边界，不提供新增/删除/持久化/服务重启按钮。契约 50/50、完整 `npm test` 384/384、UI 100/100、build 通过。
- [x] D3.13-04b SSH 特权文件通道复核：`fw.conf` 与 ipblocker SSH 写回在 `ok=true` 后显式校验 `active === 'active'`；`saveFnosFirewallProfile()` 改为写后读回再写成功审计，启用/新增规则使用精确读回校验器，审计记录 `readbackOk/readbackError`。契约 50/50、完整 `npm test` 384/384、typecheck/build 通过。
- [ ] D3.13-04c 端口转发写与统一 plan 迁移：端口转发运行时规则、`iptables-save`/netfilter-persistent/nftables 持久化或飞牛官方能力必须先取得 NAS 只读证据；任何写路径必须另立 plan、影响说明、确认词、执行、读回、审计和回滚。SSH 标准防火墙、飞牛原生防火墙、IP 封禁和特权文件通道尚未迁入统一 plan 执行器。
- [ ] 飞牛防火墙快照、规则、接口、服务、IP 封禁、自动规则、SSH 探测和 NAT 端口转发的 NAS 真机只读抽样。
- [ ] 官方 T5/native/T1 通道优先；SSH 写桥仅受控回退。
- [ ] 验收：规则新增/删除/启用/封禁均有 plan、影响、确认、读回和审计；普通用户拒绝；SSH 失败不假装成功。D3.13-01 已覆盖 SSH 标准规则直写路径，D3.13-03 已覆盖飞牛原生防火墙与 IP 封禁/自动规则的 `APPLY`、审计和 best-effort 读回；统一 plan 执行器迁移、端口转发、SSH 特权文件通道和 NAS 真机抽样仍未完成，不代表整个防火墙域 DONE。

### 3.14 站点接管

- [x] D3.14-01 站点模板与运行环境只读状态收敛：`SiteExtrasTab.vue` 已迁移 `useAsyncState`/`StateView`/`ApiError`/AbortSignal，覆盖初始加载、403、初始错误、模板/运行环境空态、成功表格/移动卡片和静默刷新保留旧快照；`fetchSiteTemplates(signal?)`、`fetchRuntimes(signal?)` 支持取消。运行环境写操作已在 D3.14-03b-4a 补齐 APPLY，模板保存/删除已在 D3.14-03b-4b 补齐 APPLY；本切片不代表站点接管域整体 DONE。
- [ ] 站点清单、配置快照、默认页、404、日志、变更时间线、备份和恢复。
- [ ] 反向代理/静态站点新建向导、证书选择、HTTPS、ACME/DNS、模板和运行环境。
- [ ] 证书上传、自签、ACME、DNS 账户、批量应用和私钥保护。
- [ ] 验收：覆盖站点前有影响说明和备份；证书私钥不进普通列表/日志；回滚草稿可生成；写后读回配置和服务状态。
- [x] D3.14-02a：`SiteLogsTab.vue` 日志诊断与变更时间线已迁移 `useAsyncState`/`StateView`/`ApiError`/AbortSignal，覆盖 403、初始错误、加载、空态和重试；日志 GET 保持登录可读与能力降级，变更 GET 保持管理员门禁。
- [x] D3.14-02b：`SiteDnsTab.vue` 已迁移 `useAsyncState`/`StateView`/`ApiError`/AbortSignal，覆盖 403、错误、加载、空态和重试；DNS 写操作保持前端确认与后端 admin/csrf/requireAdmin。
- [x] D3.14-02c-1：`SiteSettingsPanel.vue` 密码访问子视图已迁移 `useAsyncState`/`StateView`/`ApiError`/AbortSignal，覆盖 403、错误、加载、空态和重试；保存/关闭保持前端确认与后端管理员/CSRF/审计。
- [x] D3.14-02c-2：`SiteSettingsPanel.vue` 备份恢复子视图已迁移 `useAsyncState`/`StateView`/`ApiError`/AbortSignal，覆盖 403、错误、加载、空态和重试；备份/恢复写操作保持前端确认与后端 admin/csrf/requireAdmin/审计。
- [x] D3.14-02c-3：`SiteSettingsPanel.vue` 内嵌日志子视图已迁移 `useAsyncState`/`StateView`/`ApiError`/AbortSignal，覆盖 403、错误、加载、空态和重试；清空日志保持前端确认与后端管理员/CSRF/审计。
- [x] D3.14-02c-4：`SiteSettingsPanel.vue` 主配置、HTTPS 证书库和 PHP 运行环境已迁移独立 `useAsyncState`/`StateView`/AbortSignal，覆盖 403、能力缺失、错误、加载、空态和重试；保存与证书应用后静默写后读回，保存失败内联展示。
- [x] D3.14-03a：`sites.save` 与 `certs.batch-apply` 已在后端写通道前强制 `APPLY`，面板/旧编辑弹窗/新建向导/证书页均接入影响说明和确认词；内部备份恢复、默认页面和证书应用调用显式透传。
- [x] D3.14-03b-1：站点备份恢复已在领域层和路由强制 `APPLY`，面板与旧站点弹窗接入影响说明、确认词和 `restoreSiteBackup(id, confirm, signal?)`。
- [x] D3.14-03b-2：Basic Auth 保存/关闭已在 `siteAction('access')` 与 `access-clear` 写通道前强制 `APPLY`，面板和旧站点弹窗接入影响说明，API 支持 confirm/AbortSignal。
- [x] D3.14-03b-3：日志清空已补齐前端 `APPLY` 影响确认、显式 confirm/AbortSignal API 和清空后静默读回；后端 `logs-clear` 已强制 APPLY。
- [x] D3.14-03b-4a：运行环境创建、启动、停止、重启、删除、PHP 扩展安装和构建缓存清理已在后端写通道前强制 `APPLY`，前端接入影响说明、确认词、AbortSignal 和写后列表刷新；契约 62/62、完整测试 401/401。
- [x] D3.14-03b-4b：站点模板保存/删除已在后端写文件前强制 `APPLY`，前端接入影响说明、确认词、AbortSignal 和写后列表刷新；契约 63/63、完整测试 403/403。
- [x] D3.14-03b-4c：单站点启用/停用与批量启用/停用/删除已在后端容器操作前强制 `APPLY`，前端接入目标文件、影响说明、确认词和 AbortSignal；契约 64/64、完整测试 405/405。
- [x] D3.14-03b-4d-1：DNS 账户创建/更新/删除已在后端写密封凭据文件前强制 `APPLY`，DNS 子页和证书页均接入影响说明、确认词与 AbortSignal；契约 65/65、完整测试 407/407。
- [x] D3.14-03b-4d-2：ACME 账户创建/更新/删除已在网络注册、邮箱更新和本地私钥删除前强制 `APPLY`，证书页接入 CA/邮箱/私钥影响说明、确认词与 AbortSignal；契约 66/66、完整测试 409/409。
- [~] D3.14-03c：已完成 c-1 `sites.dns.delete`、c-2 `sites.cert.delete`、c-3 `sites.cert.selfsign`、c-4 计划参数 AES-GCM 密封/API 脱敏、c-5 `sites.cert.upload`、c-6 `sites.acme-account.delete`、c-7 `sites.dns.save`、c-8 `sites.template.delete`、c-9 `sites.template.save`、c-10 `sites.runtime.create`、c-11 `sites.runtime.action`、c-12 `sites.auth.save`/`sites.auth.clear`、c-13 `sites.default-set`、c-14 `sites.site.toggle`、c-15 `sites.batch.action`、c-16 `sites.acme-account.create`/`sites.acme-account.email-update`、c-17 `sites.backup.create`/`sites.backup.restore`、c-18 `sites.logs.clear`、c-19 `sites.save`、c-20 `certs.batch-apply`、c-21 `sites.cert.acme-issue`、c-22 站点确定性回滚草案、c-23 独立前端计划中心；剩余站点覆盖向导、站点新建/覆盖表单与计划创建入口、计划中心 390px 巡检、影响说明/确认词/执行/写后读回/审计的真机验收。
- [x] D3.14-03c-23：新增 `web/src/api/plans.ts` 与 `web/src/pages/PlansPage.vue`，接入 `/plans` 路由、总览导航、后端导航数据和契约/集成/导航/侧边栏测试；支持列表筛选、详情、脱敏参数、执行、取消、读回核验、回滚草案生成与创建回滚计划。红级执行必须输入 `APPLY`，非管理员只读；回滚草案只创建计划，不自动执行。契约 89/89、完整 `npm test` 480/480、UI 100/100、typecheck/build 通过。
- [ ] D3.14-04：NAS 真机站点清单、OpenResty 配置、证书/私钥权限、站点日志、服务状态和 390px 移动端巡检；真机写操作必须等待明确批准。

### 3.15 告警

- [~] 活动告警、规则、阈值、级别、认领、关闭、历史和飞牛通知接入。D3.15-01 已完成告警中心五态、AbortSignal、403/能力态和管理员写门禁；D3.15-02 已完成规则创建/更新/启停/删除的前后端确认闭环；剩余告警历史、阈值评估和真机字段验收。
- [~] Webhook 渠道测试和通知去重。D3.15-03 已完成专用渠道 Tab、掩码状态读取、保存/清空计划、`YES` 确认、测试发送反馈和 `notify.test` 审计；D3.15-04 已完成站内通知显式去重；剩余 Webhook 失败重试/退避和渠道失败历史。
- [x] 验收：规则创建/更新走统一计划并要求 `YES`，删除要求 `APPLY`；测试渠道不泄露密钥；告警状态更新有审计；失败可重试/提示。D3.15-02 已固定规则写确认、影响说明、参数清洗、写后读回和审计链路；D3.15-03 已固定 Webhook 测试 UI、密封地址保存和测试反馈；D3.15-04 已固定站内通知去重、重复计数和审计，Webhook 失败重试仍待后续切片。
- [x] D3.15-01：`AlertsPage.vue` 接入 `useAsyncState`/`StateView`/`useSessionStore`，告警/规则与飞牛通知分别管理异步状态，读取 API 支持取消信号；非管理员写按钮禁用并在函数入口拦截，`useAsyncState` 增加 `errorStatus`。契约 90/90、集成 138/138、UI 100/100、typecheck/build 通过。
- [x] D3.15-02：`alerts.rule.create/update` 后端强制 `YES`，删除继续强制 `APPLY`；创建路由透传确认词，执行器落盘前剥离 `confirm`。前端新建/编辑/启停/删除接入影响说明、确认词、提交态和写后刷新；契约 91/91、集成 139/139、UI 100/100、完整 `npm test` 483/483、typecheck/build 通过。
- [x] D3.15-03：告警中心新增“通知渠道”Tab，接入 `GET /api/v1/settings` 掩码状态、`POST /api/v1/alerts/channels/test`、`settings.update` 计划保存/清空；通知设置写动作后端强制 `YES`，前端展示启用状态、掩码地址、保存/清空/测试状态和错误反馈。契约 92/92、集成 139/139、UI 100/100、完整 `npm test` 484/484、typecheck/build 通过。
- [x] D3.15-04：`notifications.ts` 支持显式 `dedupKey` 与 `dedupWindowMs`，仅合并窗口内未读通知，更新正文/级别/数据并累加 `dedupCount`，写 `notification.dedup` 审计并广播 WS；计划成功/状态和失败通知接入计划级键。顶栏通知面板展示重复次数，API 类型补齐字段。契约 93/93、单元 3/3、集成 140/140、UI 100/100、完整 `npm test` 487/487、typecheck/build 通过。

### 3.16 通知中心

- [x] 站内通知、未读计数、单条/全部已读、删除、WS 实时推送。
- [x] Webhook/HTTP 渠道已密封存储并支持测试；ClawBot/Koishi 静态搜索确认未实现，后续接入需独立渠道域。
- [x] 验收：通知不含密钥；删除/已读有审计；WS 断线有自动重连；Webhook 失败有脱敏错误状态；站内通知去重已由 D3.15-04 落地。剩余：Webhook 失败重试/退避、渠道失败历史和渠道管理 UI 的逐域验收。

### 3.17 联动媒体库

- [ ] MoviePilot、Emby、Jellyfin、Plex、qBittorrent、Jackett、FlareSolverr、SubFinderPro 等只读巡检。
- [ ] 媒体根一致性、端口/挂载/链路、容器配置引导、Compose 预览和计划应用。
- [ ] 验收：不读取容器环境变量/用户数据库/密钥；不擅自启停、改写 Compose、移动媒体或清理字幕；应用计划需确认和读回。

### 3.18 AI 面板

- [ ] 对话、会话历史、工具白名单、诊断洞察、报告、自动化和治理入口。
- [ ] AI 提问、计划草稿、工具调用、写操作计划和回滚草稿。
- [ ] 设置页 AI Provider、服务地址、模型、API Key、备用模型；不再出现额外管理员确认口令。
- [ ] 验收：AI 不获得明文密钥；写工具必须走计划/确认；会话和工具调用有审计；失败不伪造执行结果。

## 4. 前端重构与移动端

- [ ] 统一页面骨架、导航、面包屑、标题、操作区和移动端卡片。
- [ ] 所有列表具备加载、空态、错误、重试、分页/筛选/搜索和竞态保护。
- [ ] 所有弹窗/抽屉具备焦点、Esc、遮罩关闭、滚动锁定和移动端全屏/底部抽屉适配。
- [ ] 所有危险按钮具备二次确认、影响说明、确认词、取消和提交中状态。
- [ ] 所有小眼睛和复制按钮使用共享组件，具备权限、超时、反馈、审计和移动端布局。
- [ ] 终端页支持重连、标签、指纹确认、移动端输入和断线提示。
- [ ] 390px 视口逐页检查：按钮可点、表格横滚、弹窗可关闭、无横向溢出、敏感按钮不遮挡。
- [ ] 产品界面扫描：不得出现其他同类面板名称；新增文案使用 FnBox 自身术语。

## 5. 构建、测试与 QA

### 5.1 本地自动化

- [x] `npm run typecheck`（D3.13-04 退出码 0）
- [x] `npm run test:unit`（D3.13-04 完整 `npm test` 384/384 中通过）
- [x] `npm run test:contract`（D3.13-04 50/50）
- [x] `npm run test:integration`（D3.13-04 完整 `npm test` 384/384 中通过）
- [x] `npm run test:ui`（D3.13-04 100/100）
- [x] `npm run build`（D3.13-04 成功；完整 `npm test` 384/384）
- [ ] 必要时 `npm run build:fpk -- --platform x86` 与 ARM 构建（不自动安装）。

### 5.2 Playwright 全功能巡检

- [ ] 生成完整页面/元素清单和可复现脚本。
- [ ] 覆盖 50+ 路由、所有可点击元素、Tab、弹窗、抽屉、表单、复制和小眼睛。
- [ ] 采集 console.error/warning、未捕获异常、4xx/5xx、请求体/响应体、截图和移动视口。
- [ ] 高危操作只到确认弹窗并取消；不提交真实写操作。
- [ ] 输出 `docs/qa/rebuild-inspection-<date>.md` 和机器可读 `results.json`。
- [ ] 对 P0/P1 问题补回归测试，修复后复跑。

### 5.3 NAS 只读巡查（需用户允许后执行）

- [ ] 只读 SSH 命令清单：`appcenter-cli status fnbox`、健康接口、进程、端口、Socket、版本和日志摘要。
- [ ] 浏览器访问 `https://www.xinz.fun:4443/app/fnbox/#/dashboard`，只做只读页面遍历和高危确认取消。
- [ ] 采集 NAS 真机控制台、网络、移动端、复制、小眼睛和权限场景。
- [ ] 不执行安装、升级、卸载、重启、停止、删除、防火墙写入或存储写操作。
- [ ] 若需要登录/验证码/用户接管，在 STATUS 标记 BLOCKED 并请求用户操作。

## 6. 明确阻塞项

| 阻塞项 | 原因 | 解除条件 |
| --- | --- | --- |
| NAS 生产写操作 | 用户要求明确批准和确认词 | 用户针对具体 plan 明确批准并提供确认词 |
| NAS 浏览器登录/验证码 | 可能需要人工接管 | 用户完成登录或授权浏览器会话 |
| 真机安装/升级 FPK | 历史 CLI 安装曾触发卸载和权限失败 | 备份完成、安装 plan 批准、优先应用中心手动上传 |
| 存储/电源/重启写操作 | 永久只读边界 | 不解除；不实现 |
| 宿主系统文件修改/root 绕过 | 应用边界和安全规则 | 不解除；优先官方 API/受控 SSH 回退 |
| GitHub 重构分支同步 | 2026-12-18 用户已明确要求同步 GitHub 并开源；仓库已 PUBLIC | 本批推送 `refactor/fnbox-rebuild`；合并 `main` 仍需单独确认 |
| 飞牛开发者中心提交审核/推送主分支 | 不自动提交开发者中心审核、不自动合并 main | 用户针对发布目标明确批准 |
| 下载/相册写能力 | 官方能力和返回结构未验证 | 官方文档/CLI 只读证据 + 产品取舍确认 |
| 115 网盘接入 | NAS 上仅有独立 `pan115` 应用产物，FnBox 未集成；API 契约、凭据和写操作边界未完成 | 独立接入切片：API/鉴权/凭据/审计/确认/读回/测试 + 用户批准 |

## 7. 每域完成定义（DoD）

一个域只有同时满足以下条件才能在 STATUS 标记 DONE：

1. 代码在重构分支落地，未破坏现有路由和前端入口。
2. 后端权限校验、CSRF、管理员/能力层检查完整。
3. 参数校验、错误码、超时、限流和失败提示完整。
4. 写操作具备 plan、影响说明、确认、执行、读回、审计和回滚草稿。
5. 敏感字段默认掩码，reveal/复制具备权限、审计、超时和前端状态。
6. 单元/契约/集成测试覆盖成功、拒绝、参数错误、能力缺失和审计。
7. 前端具备加载、空态、错误、权限受限、移动端和危险确认状态。
8. 本地静态检查、测试和构建通过；若涉及真机，有只读或批准后的读回证据。
9. `STATUS.md` 记录变更文件、测试命令、结果、未完成项和下一步。
10. 不提交密钥，不自动推送主分支，不混入无关截图或旧数据删除。

## 8. 当前下一步

D3.13-01/02 已完成 SSH 标准防火墙规则新增/删除的 `APPLY` 前置校验、写后读回、失败审计、前端确认反馈和 SSH Tab 五态收敛；D3.13-03 已完成飞牛原生防火墙与 IP 封禁/自动规则七个写入口的 `APPLY` 前置校验、写后读回、失败审计和前端确认反馈；D3.13-04a/b 已完成端口转发只读页五态/取消/静默刷新收敛，以及 SSH 特权文件通道 active 校验和防火墙 Profile 审计读回顺序加固。D3.13-04c 仍需先确认端口转发写/持久化官方能力或 NAS 只读证据，再评估统一 plan 执行器迁移；D3.14-01 至 D3.14-03b-4d-2 已完成站点只读状态收敛和既有写动作 APPLY 守卫；D3.14-03c-1 至 c-22 已完成站点/证书/DNS/ACME/运行环境/备份/日志/配置/批量证书等统一计划执行器、参数密封、读回核验和确定性回滚草案；D3.14-03c-23 已完成独立前端计划中心（契约 89/89、完整 `npm test` 480/480、UI 100/100、typecheck/build 通过）。当前下一步继续 **D3.14-03c 剩余站点覆盖/新建向导与计划创建入口**，随后进入 D3.14-04 NAS 真机只读巡查；D3.13 域保持 IN_PROGRESS。D3.10 剩余系统版本/硬件信息、D3.11 剩余活动连接/NAT 真机抽样与 IPDB/端口转发写路径、D3.12 真机数据库抽样、D3.13 真机防火墙抽样、D3.14 站点接管真机验收均保持 UNVERIFIED，不得因本地测试通过而标记整个域 DONE。
