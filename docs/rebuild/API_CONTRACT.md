# FnBox API 契约基线

> 状态：阶段 0 只读基线。本文描述当前代码中可确认的契约、重构必须保留的安全边界，以及阶段 1 待冻结项。所有“目标契约”在测试和代码落地前不得标记为已实现。

## 1. 访问入口

- 飞牛网关入口：`https://<NAS 地址>/app/fnbox/#/dashboard`
- 网关前缀：`/app/fnbox`
- API 前缀：`/app/fnbox/api/v1`
- 健康检查：`GET /app/fnbox/api/health`，当前返回 `{ ok:true, version, uptime }`
- 本地开发：Vite 前端与 Node 服务通过开发代理/同源访问；生产以 Unix Socket 或端口模式运行。
- 端口模式仅监听 `127.0.0.1:SERVICE_PORT`；网关模式由飞牛网关转发到应用 Socket。

## 2. 统一响应信封

### 2.1 成功

当前 `ok(res, data, meta?)` 输出：

```json
{
  "ok": true,
  "data": { },
  "meta": { }
}
```

- `meta` 仅在显式传入时出现。
- 列表接口应在阶段 1 统一为 `{ items, total, limit, offset, hasMore }` 或保留现有 `{ items }` 并在契约测试中固定；不得在前端随意猜测字段。
- 所有 JSON 响应设置 `cache-control: no-store`。

### 2.2 失败

P2-03 起由 `sendErrorResponse(res, error, requestId, context)` 统一输出：

```json
{
  "ok": false,
  "error": {
    "code": "FNBOX_BAD_REQUEST",
    "message": "人类可读错误",
    "hint": "下一步建议",
    "retriable": false,
    "requestId": "与 X-Request-Id 相同的追踪 ID"
  }
}
```

- `AppError` 保留既定 HTTP 状态、错误码、消息、hint 和 retriable。
- 非 `AppError` 的未预期异常对客户端统一返回 `FNBOX_INTERNAL` 与通用提示，不回传原始 message/stack；服务端将完整 stack、requestId、method/path、状态码和错误码写入 `data/errors/YYYY-MM-DD.jsonl`，并在控制台输出带 requestId 的诊断行。
- `GET /api/v1/diagnostics` 与 `GET /api/v1/diagnostics/export` 返回最近 100 条错误摘要；管理员可获得完整错误记录，非管理员仅获得 `ts/requestId/method/path/status/code/retriable`，不返回 message、hint 或 stack。

已定义错误码与 HTTP 状态：

| Code | HTTP | 含义 |
| --- | --- | --- |
| `FNBOX_BAD_REQUEST` | 400 | 参数、JSON、格式或业务校验失败 |
| `FNBOX_UNAUTHORIZED` | 401 | 缺少可信身份、会话过期或 WebSocket 身份失败 |
| `FNBOX_FORBIDDEN` | 403 | 非管理员、CSRF、权限或确认词失败 |
| `FNBOX_NOT_FOUND` | 404 | 路由、资源或计划不存在 |
| `FNBOX_CONFLICT` | 409 | 状态冲突、计划过期等 |
| `FNBOX_PRECONDITION` | 412 | 乐观锁版本不匹配、缺少确认词等前置条件失败 |
| `FNBOX_CAPABILITY` | 503 | T1/T3/T5/native 等能力不可用 |
| `FNBOX_NOT_IMPLEMENTED` | 501 | 未实现能力 |
| `FNBOX_INTERNAL` | 500 | 未预期服务端错误 |
| `FNBOX_RATE_LIMIT` | 429 | 限流 |
| `FNBOX_SSH_FAILED` | 502 | SSH 通道失败 |
| `FNBOX_TIMEOUT` | 504 | 外部调用超时 |
| `FNBOX_EXEC_FAILED` | 500 | 命令执行失败 |

阶段 1 必须为每个错误码补充：是否可重试、前端提示策略、是否写审计、是否触发通知。

## 3. 身份、会话与 CSRF

### 3.1 可信身份

`src/core/identity.ts` 从飞牛网关注入的请求头构造 `Principal`：

- `X-Trim-Userid`：用户 ID。
- `X-Trim-Username`：用户名；缺失时回退 `user-<uid>`。
- `X-Trim-Isadmin`：`1/true/yes` 视为管理员。
- 本地开发仅在 `FNBOX_DEV_IDENTITY=1` 时使用 `dev/dev/admin` 身份；生产不得启用。

所有 `/api/` 路由在 `handle()` 中先经过 `principalOf(req)`；缺少身份直接返回 `FNBOX_UNAUTHORIZED`。`ensureRequestId()` 在业务处理前生成或复用 `X-Request-Id`，合法入站 ID 限定为 8–128 位 `A-Za-z0-9._-`，非法值替换为 UUID，并在响应头回写。

### 3.2 会话

- `GET /api/v1/session` 创建或复用内存会话，返回 `principal`、`csrf`、`settings`、`version`，并设置：
  - `fnbox_session`：`HttpOnly; SameSite=Lax`，HTTPS 下加 `Secure`。
  - `fnbox_csrf`：`HttpOnly; SameSite=Lax`，HTTPS 下加 `Secure`；前端从 `/session` 响应体读取 `csrf` 并通过 `X-Fnbox-Csrf` 回传，不依赖 JS 读取 Cookie。
- 会话空闲过期 8 小时、绝对过期 12 小时；`POST /api/v1/session/revoke` 撤销当前 uid 的全部会话并清除 Cookie。
- 当前会话存储为进程内 `Map`。FnBox 作为飞牛应用沙箱中的单一 Node 进程运行，网关 Unix Socket 与端口模式 HTTP 服务在同一进程内共享会话表；阶段 2 评估结论为保持单实例内存会话，不引入外部共享存储。若未来支持多进程/多实例，必须先改为带签名和过期时间的共享会话存储，并补充跨实例撤销测试。

### 3.3 CSRF

- `GET/HEAD/OPTIONS` 不校验 CSRF。
- 其他方法必须同时满足：
  1. `fnbox_session` Cookie 对应会话存在且 uid 匹配；
  2. `X-Fnbox-Csrf` 请求头等于会话 CSRF；
  3. `fnbox_csrf` Cookie 等于会话 CSRF；
  4. 会话未超过绝对有效期。
- 失败返回 `FNBOX_FORBIDDEN`，提示刷新页面；会话不存在、uid 不匹配或绝对过期返回 `FNBOX_UNAUTHORIZED`。
- P2-02 起，注册器条目的 `csrf: true` 元数据由 `enforceRoutePolicy()` 在处理器前统一执行；处理器内既有 `verifyCsrf()` 暂作纵深防御，后续清理重复调用。
- WebSocket 升级也必须通过身份和 CSRF 校验：`/ws/ssh`、`/ws/docker-exec` 从 `fnbox_session` Cookie 定位会话，并从 `?csrf=` 查询参数读取令牌；失败在升级阶段返回 403。访问日志不记录 query string，避免 CSRF 令牌落入日志。
- P2-06 已补 `tests/unit/identity.test.mjs`，固定 Cookie 属性、CSRF 双提交、空闲/绝对过期、按 uid 撤销、WebSocket CSRF 和安全请求识别。

### 3.4 管理员权限

- `requireAdmin(p)` 用于管理员写操作、审计导出、能力探测、原生动作、凭据揭示等敏感路径。
- 普通用户访问管理员接口必须返回 403，不得只在前端隐藏按钮。
- P2-02 起，注册器条目的 `admin: true` 元数据由 `enforceRoutePolicy()` 在 CSRF 校验后、处理器前统一执行；处理器内既有 `requireAdmin()` 暂作纵深防御，后续清理重复调用。
- 阶段 1 建立“路由 × 管理员要求 × CSRF × 能力层 × 审计点”矩阵；当前 `server.ts` 中部分路由显式调用 `requireAdmin`，部分依赖业务函数内部校验，必须逐项核对。

## 4. 安全响应头与请求限制

当前 `securityHeaders()` 设置：

- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: SAMEORIGIN`
- `Referrer-Policy: no-referrer`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- CSP：`default-src 'self'`，允许同源脚本/样式、`data:` 图片、`ws:/wss:` 连接，`frame-ancestors` 允许 `https://*.fnnas.com`。

请求限制：

- JSON body 由 `readJsonBody()` 统一读取，默认上限 1MB，仅接受 JSON 对象；空体按 `{}` 处理，数组、`null`、非法 JSON 或超限均返回 `FNBOX_BAD_REQUEST`，超限同时销毁请求。
- API 请求完成后写入 `data/access/YYYY-MM-DD.jsonl`，字段包含 `ts/requestId/method/path/status/durationMs/user/uid/source/ip`；不记录 query string、请求体或敏感头。
- 应用安装包上传流上限 512MB，写入 `0600` 临时文件；中断时清理。
- 外部命令使用参数数组和超时，不使用 shell 字符串拼接；原生 CLI 输出上限 4MB。

## 5. 当前接口分组（OpenAPI 110 个操作）

> 以下计数来自当前 `openapi.json` 解析。OpenAPI 文档标题仍为 `fnbox API 1.5.0`，且未覆盖全部服务端路由，不能作为唯一契约。

| 前缀 | 路径数 | 操作数 | 当前主要能力 |
| --- | ---: | ---: | --- |
| `config` | 4 | 5 | 凭据列表、创建、迁移、揭示、删除 |
| `media-library` | 9 | 11 | 媒体库配置、巡检、Compose 预览、计划与应用 |
| `restic` | 15 | 19 | 仓库、任务、快照、恢复、backrest 检测 |
| `session` | 1 | 1 | 会话 |
| `nav` | 1 | 1 | 前端导航 |
| `capabilities` | 1 | 1 | T0–T5 能力探测 |
| `overview` | 1 | 1 | 总览 |
| `metrics` | 1 | 1 | 指标采样 |
| `checks` | 2 | 2 | 体检与执行 |
| `plans` | 6 | 6 | 计划创建、查询、验证、应用、回滚草稿 |
| `alerts` | 6 | 6 | 告警、规则、认领、关闭、渠道测试 |
| `docker` | 6 | 6 | 容器、镜像、网络、卷、Compose、日志 |
| `sites` | 7 | 7 | 站点、证书、配置、数据 |
| `files` | 5 | 5 | 文件列表、ACL、复制/删除/移动计划 |
| `pages` | 1 | 1 | 动态页面区块 |
| `logs` | 1 | 1 | 日志搜索 |
| `audit` | 1 | 1 | 审计导出 |
| `settings` | 3 | 3 | 设置读取、AI 设置、探测 |
| `reports` | 1 | 1 | 报告执行 |
| `ai` | 5 | 5 | AI 会话、工具、提问、计划草稿 |
| `notifications` | 3 | 4 | 通知列表、创建、已读、删除 |
| `diagnostics` | 2 | 2 | 诊断信息与导出 |
| `native` | 4 | 4 | 原生状态、域、读取、动作 |
| `openapi` | 1 | 1 | OpenAPI 文档 |
| `other` | 1 | 1 | 健康检查 |
| `dashboard` | 1 | 1 | 仪表盘实时数据 |
| `appstore` | 6 | 8 | 应用商店、fnpack 源、安装预览/应用 |
| `access-map` | 5 | 5 | IP 地图、IPDB 状态/导入/更新/设置、聚合 |

## 6. 服务端实际路由漂移

`src/server.ts` 中除 OpenAPI 已登记接口外，还存在大量精确路由，例如：

- 会话：`/api/v1/session/revoke`
- T5：`/api/v1/t5/status|start|finish|revoke|system`
- 应用商店：`/api/v1/appstore/data|detail|action|icon|sources|upload|github-install`
- 文件：`/api/v1/files/content|download|trash|upload`
- Docker：`/api/v1/docker/overview|registry`
- 数据库：`/api/v1/databases`、`/api/v1/databases/:id/query`（D3.12-01 起写操作按引擎识别并强制 `APPLY`，审计不记录完整查询文本）
- 防火墙：`/api/v1/firewall`、`/api/v1/firewall/fnos/*`、`/api/v1/firewall/ipblocker/*`、`/api/v1/firewall/port-forwards`、`/api/v1/firewall/rules*`
- 防护名单：`/api/v1/guard`、`/api/v1/guard/remove`
- 监控：`/api/v1/monitor/system`（D3.10-01 起返回 `degraded: string[]`，逐来源采集失败时安全降级）
- 网络：`/api/v1/network/overview`（D3.11-01 起返回 `interfaces/traffic/ports/routes/dns/degraded`，逐来源采集失败时安全降级）
- 站点：`/api/v1/sites/acme-account|backups|batch|batch-cert|cert/download|changes|install|inventory|inventory/import|logs|runtime|runtimes|templates`；其中 `cert/download` 返回证书与私钥 PEM，已收紧为管理员接口，成功下载写 `cert.download` 审计并使用 `no-store`。
- 任务备份：`/api/v1/tasks`、`/api/v1/backups`
- SSH：`/api/v1/ssh/hosts` 及其测试/更新/删除
- 设置：`/api/v1/settings/theme|dashboard`
- restic：`/api/v1/restic/runs|restores`
- 告警：`/api/v1/alerts/fnos-notifications`

阶段 1 第一个小任务是生成完整差异表：

1. 从 `src/server.ts` 提取方法、路径、正则、前缀和处理函数。
2. 与 `openapi.json` 的 path/method 对比。
3. 与 `web/src/api/*.ts` 实际调用对比。
4. 标注鉴权、CSRF、管理员、能力层、审计、测试和前端入口。
5. 对未登记接口补 OpenAPI 或明确标记为内部兼容接口；不得删除仍被前端使用的路由。

## 7. 写操作与计划契约

### 7.1 通用原则

所有生产写操作保持：

```text
plan → 影响说明 → 确认词 → 执行 → 读回 → 审计
```

- 自动模式不得替用户输入 `APPLY`、`YES` 等确认词。
- 高危写操作只在本地/测试环境验证到预览、校验、确认弹窗和取消；NAS 真实执行必须等待用户明确批准。
- 存储、硬盘、电源、重启永远只读；不提供格式化、关机、重启等宿主级写动作。
- 不修改宿主系统文件；优先官方 API；SSH 写桥仅作受控回退。

### 7.2 计划接口

当前路由包括：

- `GET /api/v1/plans/kinds`
- `POST /api/v1/plans`
- `GET /api/v1/plans/{id}`
- `GET /api/v1/plans/{id}/verify`
- `POST /api/v1/plans/{id}/apply`
- `POST /api/v1/plans/{id}/cancel`
- `POST /api/v1/plans/{id}/rollback-draft`

计划对象固定字段：`id`、`kind`、`target`、`risk`、`summary`、`diff`、`impacts`、`rollback`、`expiresAt`、`resourceVersion`、`state`、`actor`、`createdAt`；`state` 取值为 `planned | applied | failed | canceled`，取消时追加 `canceledAt/canceledBy/cancelReason`。

- `apply` 必须携带 `expectedVersion`；版本不匹配返回 412。
- 计划过期、已取消或已执行终态重复执行返回 409；已取消计划不得再 apply。
- `cancel` 仅管理员且需要 CSRF；`planned` 可取消，`applied/failed` 返回 409，可选 `expectedVersion` 做乐观锁，重复取消幂等返回同一计划；取消成功写 `plan.cancel` 审计。
- 执行成功后必须读回目标状态并写审计；失败保留错误、阶段和可回滚信息。
- 前端不得把“计划创建成功”显示为“执行成功”。
- 执行器通过 `src/core/plan-executor-registry.ts` 注册精确动作或前缀动作；`applyPlan()` 优先匹配注册执行器，未注册动作继续走既有领域分支。执行器只返回 `{result, before}`，统一状态落盘、变更账本和 `plan.apply` 审计仍由计划内核负责。

### 7.3 原生动作确认

`POST /api/v1/native/action` 当前规则：

- 必须通过 CSRF 和管理员校验。
- `yellow` 动作要求 `confirm=YES`。
- `red` 动作要求 `confirm=APPLY`。
- `black` 动作不应由 FnBox 执行。
- 未知动作返回 400。

阶段 1 需为每个动作补：参数 schema、影响说明、回滚方式、审计字段、前端确认文案和测试。

## 8. 审计契约

审计入口为 `core/store.ts` 的 `audit(actor, action, target, metadata, extra)`，写入 `data/audit/YYYY-MM-DD.jsonl` 哈希链；`securityEvent()` 写入 `data/security/YYYY-MM-DD.jsonl` 记录鉴权拒绝等安全事件。重构后统一要求：

- 操作人：网关用户名/uid；系统动作使用 `system`。
- 时间：ISO 8601。
- 动作：`<domain>.<verb>`，例如 `notification.create`、`native.action`、`media-library.plan.apply`。
- 对象：资源类型与 ID。
- 元数据：只记录必要字段；`redactAuditValue()` 递归脱敏 `password/secret/token/apiKey/privateKey/authorization/cookie/csrf/credential` 等键，以及 `v1:` 密文和 PEM 私钥值；禁止记录明文密钥、完整 Cookie、Authorization 头或未脱敏连接串。
- 敏感查看：凭据揭示、媒体 Key 揭示、明文复制必须记录操作人、时间、IP、配置项和结果。
- 审计导出：`GET /api/v1/audit/export` 仅管理员可访问，导出最近 500 条/文件的审计行；导出动作本身写 `audit.export` 审计。
- 审计校验：`GET /api/v1/audit/verify` 仅管理员可访问，返回 `{ok,files,entries,brokenAt?,reason?}`；校验动作写 `audit.verify`。
- 鉴权拒绝：注册器 `csrf/admin` 策略失败时写 `authz.denied` 安全事件，包含 `uid/source/requestId/method/path/reason`，但不写入业务审计哈希链，避免失败请求污染成功操作链；业务审计失败/取消记录在对应域实现和计划内核中继续补齐。

## 9. WebSocket 契约

当前升级路径：

- `/app/fnbox/ws`：通用通知/实时事件；升级前校验可信身份、`Sec-Fetch-Site` 跨站来源和 `?csrf=` 双提交令牌。连接成功后发送 `hello`，注册到 `ws-hub`（可按 uid 定向广播），服务端每 30 秒发送协议层 Ping，未收到 Pong 时以 1001 关闭；文本消息默认限制 30 条/10 秒，超限以 1008 关闭，非法 JSON 以 1003 关闭。连接成功写 `ws.connect` 审计，鉴权/跨站拒绝写 `ws.authz.denied`/`ws.cross-origin.denied` 安全事件。
- `/app/fnbox/ws/ssh`：SSH 终端；升级前校验身份、CSRF、跨站来源和主机 ID，连接后处理协议 Ping/Pong、客户端关闭、Socket 错误、Shell 关闭和 SSH 错误事件。
- `/app/fnbox/ws/docker-exec`：Docker exec 终端；升级前校验身份、CSRF、跨站来源和容器/执行参数，连接后处理协议 Ping/Pong、客户端关闭、Socket 错误、上游关闭和 exec 错误事件。

要求：

- 升级前必须验证可信身份；非 GET 语义的握手参数需 CSRF 或等价一次性令牌。
- 终端 WebSocket 必须校验主机/容器 ID、权限、会话归属和命令白名单。
- 断线重连不得自动重放高危写命令；终端输入需有大小限制和超时。
- 通知 WS 只推送事件元数据，不推送密钥明文。
- P2-07 已落地：SSH/Docker 交互式 PTY 共用 `createTerminalWsGuard()`，默认 30 秒协议层 Ping、未收到 Pong 时以 1001 关闭，10 分钟无客户端帧活动时以 1001 关闭；文本帧超过 256KiB 时以 1009 关闭，非法 JSON 以 1003 关闭。SSH/Docker 升级拒绝统一写 `ws.terminal.denied` 安全事件。交互式 PTY 不套用通用通知 WS 的 30 条/10 秒文本消息限流，避免打断终端高频输入/输出；终端输出仍由 SSH/Docker 上游流和既有 Socket 背压处理。

## 10. 敏感配置查看与复制契约（来自全功能巡检任务）

### 10.1 小眼睛/明文查看

目标契约：

1. 列表接口和普通详情接口默认返回掩码或 `hasSecret=true`，不返回明文。
2. 点击小眼睛调用独立 reveal 接口；必须通过管理员/对应权限、CSRF、二次验证或确认。
3. 每次只揭示当前一条配置，不提供“全部显示”。
4. 明文仅在内存/临时响应中短期存在；前端不得写入 `localStorage`、`sessionStorage`、URL、普通缓存或日志。
5. 超时、切页、锁屏、失焦、再次点击后恢复掩码；刷新页面后不保留明文。
6. 揭示成功写审计：操作人、时间、IP、配置项、结果；可触发管理员通知。
7. 外部渠道、AI、WebSocket、Koishi/ClawBot 等请求不得获得明文；AI 上下文只允许引用脱敏配置和工具结果。
8. 编辑表单默认不回填密钥；留空表示不修改。
9. 无权限、二次验证取消、超时、接口失败均不得显示明文，并给出明确提示。
10. 手机端需显示窥视风险，小眼睛和复制按钮不得被遮挡。

当前代码已有 `POST /api/v1/config/credentials/{id}/reveal` 与 `POST /api/v1/media-library/config/reveal`，但统一权限、超时、通知、审计、前端状态和测试覆盖需在阶段 1/2 核验。

### 10.2 复制功能

目标契约：

1. 所有可复制内容必须有明确来源和成功/失败反馈。
2. 优先使用安全上下文 Clipboard API；权限被拒或非安全上下文时不得假成功，应提供手动选择/降级方案。
3. 复制内容必须与页面/接口读回一致；不得复制未授权字段。
4. 明文复制属于敏感操作，必须审计并可追溯。
5. 复制按钮需有 `aria-label`、禁用态、加载态和失败提示。
6. 复制 Compose、命令、证书、日志、站点配置、分享链接、错误信息时，前端只复制已授权展示内容。

## 11. 前端 API client 契约

- `web/src/api/*.ts` 应统一使用 `web/src/api/client.ts` 的 baseURL、CSRF 头、错误解析和 401 处理。
- 禁止在组件中散落 `fetch('/api/v1/...')`；阶段 1 用静态检查或契约测试统计例外。
- 所有写操作必须经过统一 client 注入 CSRF；GET 不携带 CSRF 头。
- 前端不得把错误响应吞成空列表；空状态、加载态、错误态和能力受限态必须分离。
- 列表请求需支持取消/竞态保护，避免快速切换 Tab 时旧响应覆盖新数据。

## 12. 阶段 1 契约冻结交付物

1. `docs/rebuild/route-matrix.md`：路由、方法、前端入口、鉴权、CSRF、管理员、能力层、审计、测试状态。
2. `docs/rebuild/api-drift.md`：OpenAPI 与服务端/前端调用差异。
3. `docs/rebuild/permission-matrix.md`：普通用户、管理员、无密钥查看权限、能力缺失场景。
4. `docs/rebuild/audit-matrix.md`：每个写操作和敏感查看的审计点。
5. `tests/contract/rebuild-contract.test.mjs` 或等价测试：固定信封、错误码、CSRF、关键路由存在性和敏感字段不泄露。
6. 更新 `openapi.json` 或明确内部兼容接口策略；不得为了好看虚构未实现接口。

## 13. 当前契约结论

- 现有系统已具备统一成功/错误信封、网关身份、CSRF、管理员门槛、计划/确认、审计和能力探测的基础。
- 主要债务是：路由集中且 OpenAPI 漂移、权限/审计点未矩阵化、敏感揭示与复制缺少统一前端契约、WebSocket 安全测试不足、部分域只有适配器没有完整 UI/测试。
- 重构不得破坏现有前端路由和已验证 API；阶段 1 先补矩阵和测试，再在阶段 2 收敛实现。

## 14. P2-08 设置内核契约

### 14.1 公开设置序列化

- `GET /api/v1/settings` 与 `GET /api/v1/session` 复用 `publicSettings()`；`ai.apiKey`、`ai.fallback.apiKey`、`notify.webhookUrl` 不得返回明文。
- AI Key 掩码判定同时覆盖两种存储：`settings.json` 历史明文，或 `data/credentials.json` 中存在 `ai-primary`/`ai-fallback` 的 `v1:` 密封记录。
- 公开响应只返回 `••••••` 占位；是否已配置由掩码是否非空表达，不返回密文、Key 长度或原始 URL。

### 14.2 AI 设置保存

- `POST /api/v1/settings/ai` 必须经过会话、CSRF、管理员门禁；处理器内保留 `verifyCsrf()`/`requireAdmin()` 作为纵深防御。
- 请求中的 `apiKey`、`fallback.apiKey` 仅在非空时写入凭据库：`upsertCredential({ id: 'ai-primary' | 'ai-fallback', kind: 'ai-primary' | 'ai-fallback', secret })`，密文使用 `v1:` 格式。
- 保存前先执行 `migrateAiCredentials(principal.username)`：若 `settings.json` 存在历史明文且凭据库尚无记录，则先密封迁移；若凭据库已有权威记录，则清空 `settings.json` 中的历史明文，避免双份密钥。
- 写入 `settings.json` 的 AI Key 字段必须为空字符串（`clearApiKeys: true`）；留空提交表示“不修改既有 Key”，不得删除既有密封凭据。
- 审计动作固定为 `settings.ai.update`，detail 只允许 `provider/enabled/credentialUpdates`，不得记录 Key 或密文。

### 14.3 主题与仪表盘偏好

- `POST /api/v1/settings/theme` 为管理员 + CSRF 接口；`saveUiTheme()` 校验 preset/mode/density/motion/sidebar/background 枚举、`#rrggbb` 颜色、8–22 整数圆角和布尔玻璃开关。
- `POST /api/v1/settings/dashboard` 为管理员 + CSRF 接口；`saveDashboardPrefs()` 要求 `showGreeting/showWeather` 均为布尔值。
- 成功保存分别写 `settings.theme.update`、`settings.dashboard.update` 审计；审计 detail 只记录非敏感偏好字段。

### 14.4 Webhook 与动态设置页

- `settings.update` 计划中的 `webhookUrl` 仅接受 `http:`/`https:` URL，长度上限 1000；非法协议或 URL 返回 `FNBOX_BAD_REQUEST`。
- 前端回填的 `••••••` 掩码在计划更新时视为“未修改”，不得覆盖已保存地址；空字符串表示显式清空。
- `/api/v1/pages/alerts` 与 `/api/v1/pages/settings` 的通知渠道表单必须使用 `publicSettings()` 快照，不得把内部 `getSettings().notify.webhookUrl` 明文放入动态页面响应。
- P2-08 边界：Webhook URL 内部仍暂存于 `settings.json`，公共 API 与动态页面已完成掩码；将 Webhook/渠道 URL 迁入统一密封凭据库、渠道测试和 ClawBot/Koishi 适配归入 P2-09。

## 15. P2-09 通知中心与 Webhook 渠道契约

### 15.1 站内通知

- `GET /api/v1/notifications?limit=50` 对已认证会话开放；`limit` 被限制在 1–200，非法值回退 50，响应固定为 `{ items, unread }`。
- `POST /api/v1/notifications` 必须经过管理员与 CSRF 门禁；`title` 必填且截断到 160 字，`level` 仅接受 `info/success/warn/bad`，`body/source/ref` 长度受限。创建成功写 `notification.create` 审计并通过通用通知 WS 广播 `notification`。
- `POST /api/v1/notifications/read` 对已认证会话开放并要求 CSRF：请求体含 `id` 时标记单条已读，不含 `id` 时标记全部已读；重复已读保持幂等。成功分别写 `notification.read`、`notification.read-all` 审计，并广播 `notification.read` / `notification.read-all`。
- `DELETE /api/v1/notifications/:id` 必须经过管理员与 CSRF 门禁；不存在返回 `FNBOX_NOT_FOUND`，成功写 `notification.delete` 并广播 `notification.delete`。
- 前端通知面板通过 `/ws?csrf=...` 接收事件并重新拉取列表；WS 断开后按 5 秒退避重连，面板关闭不影响后端通知落盘。删除按钮仅对 `session.principal.isAdmin === true` 渲染，后端管理员门禁仍是权威边界。

### 15.2 Webhook 密封渠道

- Webhook URL 使用统一凭据库记录：`id=notify-webhook`、`kind=webhook`、`label=通知 Webhook`，密文格式为 `v1:`；`settings.json` 的 `notify.webhookUrl` 必须为空字符串。
- `saveNotifyWebhook()` 校验 `http:`/`https:`、长度上限 1000，调用 `upsertCredential()` 后清空 settings 明文；`clearNotifyWebhook()` 删除密封记录并清空 settings；`migrateNotifyWebhook()` 在服务启动时迁移历史明文，若密文库已有权威记录则只清理 settings 残留。
- `settings.update` 计划中的 `webhookUrl`：`••••••` 视为未修改；空字符串显式清空并删除凭据；新 URL 经 `saveNotifyWebhook()` 写入密文库。计划执行后的 `patch.notify.webhookUrl` 固定为空，避免把 URL 再次写回 settings。
- `GET /api/v1/settings`、`GET /api/v1/session` 与动态告警/设置页只返回 `••••••`；响应不得包含 URL query 中的 token 或 `v1:` 密文。

### 15.3 Webhook 测试

- `POST /api/v1/alerts/channels/test` 必须经过管理员与 CSRF 门禁；测试前要求 `notify.enabled=true` 且能从密封凭据库或兼容历史字段解析 URL。
- 测试请求使用 10 秒超时、`POST application/json` 和固定摘要 `fnbox 测试通知`；成功返回 `{ status, ok }`，并写 `notify.test` 审计，detail 仅含 HTTP 状态与布尔结果。
- 网络失败、超时或非 2xx 不向客户端回显完整 URL、底层异常消息或 query token；统一返回 `FNBOX_INTERNAL` 与可操作提示，服务端日志保留排障细节。

### 15.4 ClawBot / Koishi 渠道核查

- P2-09 对仓库运行时代码执行 `clawbot|koishi|ClawBot|Koishi` 静态搜索：未发现可执行的 ClawBot/Koishi 通知渠道实现；当前仅存在文档、QA 报告和设计中的缺口描述。
- 因此产品与 API 契约不得宣称已支持 ClawBot/Koishi。未来接入时必须新增独立渠道域、密封凭据、管理员/CSRF 路由、发送超时与错误脱敏、审计动作、WS/站内通知、前端表单和集成测试，不能把 Webhook 适配器冒充为已支持的机器人渠道。

### 15.5 P2-09 验收证据

- 新增 `tests/unit/notify-webhook.test.mjs` 覆盖密封保存、非法协议、清空和历史迁移；集成测试覆盖本地 HTTP Webhook 测试、settings 无明文、凭据 `v1:` 密文、掩码不覆盖和非法协议计划拒绝。
- 完整 `npm test` 为 316/316 通过；P2-09 后静态矩阵已刷新。飞牛通知只读快照 `/api/v1/alerts/fnos-notifications` 保持只读，不把它误判为可写通知渠道。

## 16. P2-10 密钥揭示内核契约

### 16.1 后端揭示接口

- `POST /api/v1/config/credentials/:id/reveal` 必须经过会话、CSRF、管理员门禁；成功后写 `credential.reveal` 审计，detail 仅含 `kind/revealCount`，响应为 `{ id, secret, expiresInSec: 30, revealedAt }`。
- `POST /api/v1/media-library/config/reveal` 必须经过会话、CSRF、管理员门禁；成功后写 `media-library.api-key.reveal` 审计，detail 仅含 `service/revealed`，响应为 `{ kind, apiKey, expiresInSec: 30, revealedAt }`。
- 所有 JSON 响应由统一 `send()` 设置 `Cache-Control: no-store`；凭据列表、媒体配置公开快照和动态页面不得返回 `secretSealed`、`apiKeySealed` 或明文。
- 揭示接口不存在时返回 `FNBOX_NOT_FOUND`，普通用户或缺少 CSRF 返回 `FNBOX_FORBIDDEN`/`FNBOX_UNAUTHORIZED` 语义错误，错误响应不得回显密钥。

### 16.2 前端临时显示状态

- 统一组合式函数 `web/src/composables/useSecretReveal.ts` 管理单条明文显示：默认 30 秒，允许范围 1–300 秒；使用截止时间戳和 250ms 间隔更新剩余秒数。
- 倒计时结束、`document.visibilitychange` 变为隐藏、窗口 `blur`、组件卸载或手动停止时必须清理明文引用；`onExpire(id)` 回调由调用方清空对应页面内存中的密钥字段。
- `CredentialsPage.vue` 与 `MediaLibraryPage.vue` 必须使用该组合式函数；揭示成功后显示 toast 通知，明确“倒计时结束、切页或窗口失焦后自动隐藏”。
- 媒体库页面在超时/手动隐藏时清空当前服务行的 `apiKeys[kind]`，避免密码输入框和响应式状态继续保留明文；凭据中心在隐藏时清空 `revealedSecret`。

### 16.3 边界与后续

- 当前 30 秒是前端展示有效期与响应元数据；服务端不保存明文 reveal session，也不提供一次性 reveal token。授权管理员在 HTTPS 响应中获得明文是该类管理面板的固有边界，服务端控制重点是管理员/CSRF、审计、no-store、列表掩码和前端自动清理。
- 若未来要求服务端单次授权或可撤销揭示，应新增 reveal grant/token、交换端点、过期记录和审计；不得把前端倒计时描述成服务端强制过期。

## 17. P2-11 剪贴板复制审计契约

### 17.1 审计端点

- `POST /api/v1/audit/copy` 必须经过会话与 CSRF 校验；普通登录用户可上报非敏感复制，`sensitive=true` 时必须为管理员，否则返回 `FNBOX_FORBIDDEN`。
- 请求体只接受 `scope`、`source`、`sensitive`、`length`、`success`，不得接收 `content`、`text` 或剪贴板明文。`scope` 固定为 `secret | config | log | command | share-link | error | other`；`source` 最多 80 字符；`length` 为 0–100000 的整数；`success` 默认 `true`。
- 成功响应为 `{ ok: true, data: { ok: true, scope, success } }`；审计动作固定为 `clipboard.copy`，target 为 `scope`，detail 仅含 `scope/source/sensitive/length/success`，由审计核心递归脱敏，禁止写入复制内容。
- 缺 CSRF 返回 403；非法 scope/length 返回 `FNBOX_BAD_REQUEST`；敏感复制越权返回 `FNBOX_FORBIDDEN`。失败复制（`success=false`）也必须写审计，便于发现剪贴板权限或浏览器安全上下文问题。

### 17.2 前端统一内核

- `web/src/composables/useClipboard.ts` 是唯一允许直接调用 `navigator.clipboard.writeText` 的前端模块；其他页面和组件必须通过 `copyText()` 或 `CopyButton.vue` 复制。
- `copyText(text, options)` 先检测 `window.isSecureContext` 与 `navigator.clipboard?.writeText`；不可用或调用失败时回退到临时 `textarea + document.execCommand('copy')`，仍失败则返回 `false` 并显示失败 toast，不得提示“已复制”。
- 复制成功/失败均通过 `web/src/api/clipboard.ts` 上报 `/api/v1/audit/copy`；审计上报失败只静默捕获，不阻断剪贴板主操作。
- `CopyButton.vue` 支持 `text/label/copiedLabel/scope/source/sensitive/disabled/size`，复制中/成功状态由组合式函数管理，成功后发出 `copied`，失败发出 `failed`。

### 17.3 已接入入口与验收

- 凭据中心揭示明文后的“复制明文”按钮使用 `CopyButton`，`scope=secret`、`sensitive=true`、source 为 `credential:<id>`。
- 媒体库已揭示 API Key 行内复制按钮使用 `CopyButton`，`scope=secret`、`sensitive=true`、source 为 `media-api-key:<kind>`；媒体引导配置片段使用 `useClipboard`，`scope=config`。
- 站点日志内容、站点 AI 诊断摘要、主题 JSON 分别接入 `useClipboard`，scope 为 `log/error/config`。
- 集成测试覆盖缺 CSRF、管理员敏感复制、普通用户非敏感复制、普通用户敏感复制 403、非法 scope/length、失败复制审计和审计文件不含明文；契约测试固定路由、审计域、组合式函数、CopyButton、页面接入和 OpenAPI。
- 边界：当前审计记录复制元数据而非内容；浏览器剪贴板权限、HTTP 非安全上下文和移动端长按选择仍需真机/浏览器巡检。后续 P2-13 将把剩余复制入口全部收敛到 `CopyButton`，并在 QA 报告中逐入口验证成功、失败、提示和审计。

## 18. P2-12 前端 API client 与竞态状态契约

### 18.1 统一请求内核

- `web/src/api/client.ts` 固定 `API_BASE=/app/fnbox`，所有 `web/src/api/*.ts` 必须复用 `api()`；契约测试禁止 API 模块绕过 client 直接调用 `fetch()`。
- 非 GET 请求自动注入 `x-fnbox-csrf`；`skipCsrf` 仅用于明确豁免场景。字符串 body 默认设置 `application/json`，`FormData/Blob/File` 等非字符串 body 不强制覆盖调用方 Content-Type。
- `ApiError` 统一携带 `status/code/hint/retriable/requestId`；响应头 `x-request-id` 进入错误对象，便于与服务端访问日志和审计关联。
- 默认 30 秒超时，可通过 `timeoutMs` 覆盖；外部 `AbortSignal` 与内部超时控制器联动。超时抛出 `FNBOX_REQUEST_TIMEOUT`（可重试），外部取消抛出 `FNBOX_REQUEST_ABORTED`（不自动重试），网络层失败抛出 `FNBOX_NETWORK_ERROR`（可重试）。
- 401 响应除 `/api/v1/session` 引导请求外，调用注册的 `setUnauthorizedHandler()`；应用入口在 `main.ts` 注册会话 store 的 `markUnauthorized()`，清理 principal/CSRF/页面缓存并在底部状态栏显示失效提示，不做无限自动刷新。

### 18.2 竞态与加载状态

- `web/src/composables/useAsyncState.ts` 提供 `data/loading/error/run/reset`；每次 `run()` 递增请求序号并中止上一个 `AbortController`，旧请求晚返回时不得覆盖最新 `data` 或把 `loading` 置回 false。
- `run(task, { throwOnError, resetDataOnRun })` 支持调用方决定是否继续抛错；错误消息进入统一 `error` 状态，取消和过期请求不写入错误态。组件卸载时自动 `reset()` 并中止请求。
- `DashboardPage.vue` 已接入 `useAsyncState<DashboardData>`，仪表盘首次加载和 15 秒静默刷新均通过同一 client signal 执行，快速切换或卸载时旧请求可取消。

### 18.3 测试与边界

- 新增 `tests/unit/api-client.test.mjs`：用 esbuild 转换前端 TS 后注入 mock fetch，覆盖统一前缀、CSRF、credentials、错误字段、401 回调、session 引导豁免、超时和外部 AbortSignal。
- 契约测试固定 client、`useAsyncState`、Dashboard 接入、main 401 注册和 session 清理动作；完整测试基线在提交前运行。
- 边界：P2-12 只提供内核和仪表盘示范，不代表 36 个页面已全部迁移；P2-13 与逐域实现阶段需把列表 loading/空/错/重试、Tab 切换取消和写操作提交中状态逐页接入。自动重试仅保留错误分类，不自动重放非幂等写请求。

## 19. P2-13a 统一状态视图契约

- `web/src/components/StateView.vue` 提供 `loading/empty/error/forbidden/capability` 五种变体，统一标题、说明、图标、操作插槽和默认错误重试按钮；`variant=loading` 使用 `role="status"`，其余状态使用 `role="alert"`。
- 错误状态默认发出 `retry` 事件，由页面重新调用统一 client/`useAsyncState`；组件自身不直接发起请求，避免绕过 CSRF、超时、取消和错误分类内核。
- `forbidden` 与 `capability` 必须与普通错误区分：前者提示权限不足，后者提示官方能力/通道未启用，不得伪装成网络错误或返回 mock 成功。
- `DashboardPage.vue` 已接入 `StateView`，首次加载和错误重试不再使用页面级 `loading-card/error-card` 标记；其余列表页在 P2-13 后续批次和逐域实现中迁移。
- 样式使用 CSS 变量、44px 移动操作热区、`prefers-reduced-motion` 降级和窄屏单列布局；状态视图不替代真实空数据、权限后端校验或能力探测。

## 20. P2-13b 危险操作确认内核契约

### 20.1 全局确认状态

- `useUiStore().confirmAction(options)` 在原有 `title/detail/confirmLabel/cancelLabel/tone` 基础上支持：
  - `impact: string[]`：逐条展示操作影响，不允许只靠一句笼统提示。
  - `requireConfirmWord` 与 `confirmWord`：危险操作必须输入准确确认词；输入错误时弹窗保持打开并显示错误，确认按钮禁用。
  - `confirmWordLabel`：确认词字段标签，默认“确认词”。
  - `onConfirm?: () => Promise<void>`：可选异步提交函数；执行期间 `busy=true`，确认/取消按钮和遮罩关闭均被禁用，成功后关闭并 resolve `true`，失败时保留弹窗、显示错误并允许重试。
- 未提供 `onConfirm` 时保持既有 `Promise<boolean>` 调用方式：用户点击确认后关闭弹窗，由调用方继续执行写请求；这保证 40+ 既有调用点可渐进迁移。
- `submitConfirm()` 是确认按钮唯一提交入口；`resolveConfirm(false)` 在 `busy` 状态下不得关闭弹窗，避免执行中被 Esc、遮罩或取消按钮中断。

### 20.2 弹窗可访问性与交互

- `AppShell.vue` 全局确认弹窗使用 `role="dialog"`、`aria-modal="true"`、`aria-labelledby` 和 `aria-describedby`，关联标题、详情、影响列表和错误区。
- 打开时锁定 `document.body.style.overflow`，关闭或组件卸载时恢复；危险确认词输入框自动聚焦，普通确认聚焦取消按钮。
- 弹窗内 Tab/Shift+Tab 在可聚焦元素间循环；Esc 继续走全局取消逻辑，执行中不允许取消。
- 移动端确认弹窗沿用底部安全区和 44px 触控热区；确认词输入框使用 16px 字号避免 iOS 自动放大。

### 20.3 接入与测试

- Docker 镜像清理等红色操作已接入：`ImagesTab.vue` 对 `risk === 'red'` 展示影响列表、要求输入 `APPLY`，并把确认词继续传给后端 `nativeDockerAction()`；黄色操作不强制确认词。
- 新增 `tests/unit/ui-confirm.test.mjs` 2 个用例，覆盖错误确认词、正确确认词、异步 `onConfirm` 成功/失败、执行中禁止取消；契约测试固定 store、AppShell、ImagesTab 和样式断言。
- 边界：前端确认词和弹窗只降低误操作风险，不是安全边界；后端仍必须独立执行管理员、CSRF、计划/确认词、能力和审计校验。其余红色写操作在 P2-13c 与逐域实现中继续迁移，不能宣称全部危险操作已完成 UI 收敛。

## 21. P2-13c 统一数据表格契约

- `web/src/components/DataTable.vue` 提供泛型表格内核：`columns/rows/rowKey/loading/emptyTitle/emptyMessage/actionsLabel` props，以及 `cell/actions/mobile-title/mobile-subtitle/mobile-status/empty-actions` 插槽。
- 桌面端渲染 `resource-table-scroll desktop-table` 表格；窄屏渲染 `resource-mobile-cards` 卡片，操作插槽在两种布局中复用，避免桌面和移动两套事件逻辑漂移。
- `loading && rows.length === 0` 时显示加载状态；非加载且无数据时显示空状态；有数据但后台静默刷新时保留旧表格，不闪空。
- 组件不直接请求 API、不实现权限判断或分页协议；数据获取、权限、分页、排序和写操作仍由页面/store/后端负责。
- `NetworksTab.vue` 已作为首个迁移页面接入：名称/驱动/范围/容器列、移动卡片、行操作和空态统一由 `DataTable` 渲染；网络删除红色操作同步接入 `APPLY` 确认词、影响说明和提交态。
- 边界：其余 28 个含表格页面在 P2-13d 与逐域实现中按域迁移；迁移时必须保留现有行操作、权限隐藏、分页/筛选和后端错误语义，不能只替换标签。

## 22. P2-13d 统一抽屉契约

- `web/src/components/Drawer.vue` 提供右侧抽屉内核：`open/title/width/closeOnBackdrop/closeOnEsc` props，默认插槽和 `footer` 插槽。
- 抽屉通过 Teleport 挂载到 body，使用 `role="dialog"`、`aria-modal="true"`、`aria-labelledby`；打开时聚焦关闭按钮、锁定背景滚动，关闭后恢复焦点和滚动。
- Tab/Shift+Tab 在抽屉可聚焦元素内循环；Esc 在全局危险确认框打开时不抢占，避免确认框与抽屉同时响应关闭。
- 桌面端为右侧固定面板；≤560px 变为底部 sheet，最大高度 92dvh，并使用安全区内边距。
- `NetworksTab.vue` 的网络详情已从居中 Modal 迁移到 Drawer，底部提供关闭操作；创建/连接等带表单校验的弹窗仍保留 Modal。
- 边界：Drawer 不承担表单校验、API 请求或权限判断；详情/设置类侧栏优先使用 Drawer，复杂多步表单继续使用 Modal，避免为统一组件而破坏交互。

## 23. P2-13e 敏感输入收敛契约

- `web/src/components/SecretTextarea.vue` 用于多行私钥/PEM：默认显示只读掩码和字符数，点击眼睛后切换为可编辑 textarea；组件不直接请求后端，不保存明文到 localStorage。
- SSH 私钥、站点新建证书私钥、证书上传私钥必须使用 `SecretTextarea`；证书链 PEM 属于公开材料，可继续使用普通 textarea。
- `DynamicPage.vue` 的 `field.type === 'password'` 必须渲染全局 `SecretInput`，不得再渲染裸 `type="password"` input。
- 契约测试递归扫描 `web/src/pages/**/*.vue`，页面中禁止字面量裸 `type="password"`；媒体库 API Key 是唯一允许的专用服务端 reveal 输入，必须保留 `useSecretReveal`、`revealMediaApiKey` 和手动/倒计时隐藏逻辑。
- 边界：前端掩码不是安全边界；后端仍必须密封存储、拒绝普通用户读取、记录 reveal 审计、限制响应缓存，并在错误/日志/导出中脱敏。

## 24. P2-14 阶段 2 自检与阶段边界

- 阶段 2 已验证：`npm run typecheck` 退出 0；单元 214/214、契约 22/22、集成 92/92、UI 审计 100/100；`npm run build` 成功。
- 共享内核已覆盖：统一中间件/错误/审计/计划确认/会话 CSRF/WebSocket/设置/通知/密钥揭示/剪贴板/API client/异步状态/状态视图/危险确认/数据表格/抽屉/敏感输入。
- 阶段 2 不宣称 18 个业务域全部完成：其余页面级 `DataTable` 迁移、红色写操作确认词、五态接入、真机 390px/触摸/剪贴板/小眼睛 QA，以及 NAS 只读巡查，均进入阶段 3 逐域验收。
- 每个业务域仍必须按“代码 + 权限校验 + 错误处理 + 审计点 + 测试点 + 验收说明”完成；前端组件存在不能替代后端授权、审计和真机证据。
- 明文复制的统一剪贴板、复制审计和失败降级归入 P2-11；`SecretInput` 与共享小眼睛组件的进一步收敛归入 P2-13。
- P2-10 测试覆盖媒体揭示 TTL/时间戳、凭据揭示审计、契约中的管理员/CSRF 路由、组合式函数的失焦/隐藏/卸载清理标记和两个页面的接入点；完整 `npm test` 316/316 通过。

## 25. D3.1-01 应用中心页面级确认与状态契约

### 25.1 页面状态

- `web/src/pages/AppStorePage.vue` 的首次加载、加载失败和筛选空结果必须使用 `StateView`：加载态显示 `role="status"`，错误态显示 `role="alert"` 并提供 `retry`，空态说明更换关键词/来源/分类或添加源。
- `StateView` 只负责展示和重试事件，不直接调用 API；应用列表数据、来源、fnpack 源和错误仍由页面通过统一 `api()` client 获取。

### 25.2 动作确认

- 红色动作 `install`、`update`、`uninstall`、`install-fpk` 必须通过全局确认内核展示目标版本、动作影响、后端校验和审计说明，并要求输入 `APPLY`；黄色动作 `start`、`stop`、`restart` 必须要求输入 `YES`。
- 卸载影响文案不得承诺删除或保留用户数据；必须说明应用入口/程序文件由飞牛应用中心处理，且 FnBox 不自动删除备份或旧面板数据。
- 前端确认词只降低误操作风险；`src/domain/appstore.ts` 仍独立执行管理员/CSRF、`RED` 动作 `APPLY`、`YELLOW` 动作 `YES`、动作白名单、原生执行和 `appstore.action` 审计。

### 25.3 手动 FPK 上传顺序

- 手动安装 FPK 必须先弹出影响说明和 `APPLY` 确认；用户取消时不得调用 `/api/v1/appstore/upload`，不得产生上传写操作。
- 确认后若选择本地文件，才允许 `POST /api/v1/appstore/upload` 流式上传；上传成功后再调用 `/api/v1/appstore/action`，`appName=manual`、`action=install-fpk`、`confirm=APPLY`。
- 后端上传路由继续要求管理员和 CSRF，校验文件名、`.fpk` 后缀、最小体积和落盘路径，并写 `appstore.upload` 审计；安装执行继续写 `appstore.action` 或 `appstore.upload.install` 审计。

### 25.4 测试与边界

- `tests/contract.test.mjs` 的 D3.1-01 用例静态固定 `StateView` 接入、红/黄确认词、手动 FPK 确认先于上传，以及后端 `requireRed`、`YES` 校验、GitHub/上传安装 `APPLY` 和审计标记。
- 本批不执行真实 NAS 安装、更新、卸载或 FPK 上传；真机高危动作只允许在用户明确批准后按 plan → 影响 → 确认词 → 执行 → 读回 → 审计流程进行。
- 应用中心域尚未整体 DONE：GitHub/fnpack 源管理页、fnpack 预览/执行 UI、图标代理真机验证、安装结果读回和 NAS 浏览器巡检仍在 BACKLOG D3.1-02 及后续切片。

## 26. D3.1-02 应用中心源管理契约

- fnpack 源管理页必须区分首次加载、加载失败、空列表和有数据静默刷新：首次加载且无数据时显示 `StateView loading`；失败且无数据时显示 `StateView error` 并可调用 `loadFnpackSources()` 重试；空列表显示 `StateView empty`。
- fnpack 源同步、编辑、启停、删除必须有独立提交态：`syncingSourceId`、`fnpackSaving`、`togglingSourceId`、`deletingSourceId`；提交期间对应按钮禁用并显示“同步中/切换中/删除中/保存中”，避免重复提交。
- GitHub 源删除和 fnpack 源删除属于源登记写操作，不要求额外 `APPLY` 确认词，但必须通过全局确认框展示目标源、影响范围、后端管理员/CSRF/审计和“不卸载已安装应用、不删除应用数据或备份”的边界。
- GitHub 源弹窗空态使用 `StateView compact`；删除按钮在 `sourceRemovingId` 命中时禁用并显示“移除中…”。
- 后端 fnpack 源 CRUD/同步继续由注册器路由、CSRF、管理员和 `src/domain/fnpack-sources.ts` 审计保护；源同步只读取/刷新源清单与缓存，fnpack 安装必须另行经过预览和 `APPLY` 执行。
- 本批不执行真实源同步、源删除或应用安装；外部 fnpack URL 的内网访问策略、缓存摘要和同步失败降级仍需在 D3.1-03/真机只读巡查中复核。

## 27. D3.1-03 fnpack 安装预览与执行读回契约

- `POST /api/v1/appstore/fnpack-install/preview` 必须保持只读预览：返回源、应用、当前安装状态、架构/大小、端口、应用/数据目录、下载地址、SHA256、风险、回滚方式和 `previewedAt`；预览不得下载 FPK 或调用安装器。
- `POST /api/v1/appstore/fnpack-install/apply` 必须要求管理员、CSRF 和 `confirm=APPLY`；执行前重新生成预览，下载并校验 FPK 大小/摘要，落盘到受控临时路径后调用官方 `app install-fpk`。
- 安装器失败时写 `appstore.fnpack.install` 失败审计并返回 `FNBOX_CAPABILITY`/原始错误摘要；成功时调用 `app list` 读回已安装应用，写成功审计并返回 `{ action, result, ms, path, readback }`。
- 前端预览弹窗必须区分加载、预览失败、执行错误和执行成功：加载态使用 `StateView`；预览失败可重试；执行错误内联展示且弹窗保留；执行中禁止取消和重复提交；成功后展示 `readback`、耗时和路径，读回缺失时不得宣称已在应用列表确认。
- 前端 `APPLY` 输入不是安全边界；绕过前端直接调用 API 时，后端仍必须独立校验 CSRF、管理员、确认词、源/应用、下载协议、内网开关、文件大小和原生执行结果。
- 本批未执行真实 fnpack 安装；NAS 真机安装/更新/卸载仍需单独 plan、备份、用户确认词、执行、读回和审计。

## 28. D3.1-04 应用中心域验收与 NAS 只读巡查契约

- 写路由矩阵：`POST /api/v1/appstore/action`、`/github-install`、`/upload`、`/fnpack-install/preview`、`/fnpack-install/apply`、GitHub 源 `POST/DELETE /api/v1/appstore/sources`、fnpack 源 `POST/PATCH/DELETE /api/v1/appstore/fnpack-sources` 均必须经过注册器 `csrf + admin` 策略；处理器内重复执行 `verifyCsrf()` 与 `requireAdmin()`，普通用户、缺失 CSRF、缺失管理员头均不得进入领域逻辑。
- 动作契约：`appAction()` 先校验 T5 会话与 `trim.appcenter.all` 能力，再校验动作白名单；`install/install-fpk/update/uninstall` 必须 `confirm=APPLY`，`start/stop/restart` 必须 `confirm=YES`；确认词错误时不得调用原生 CLI。成功写 `appstore.action` 审计，原生失败写失败审计并返回错误信封。
- 图标代理契约：`GET /api/v1/appstore/icon?src=...` 仅接受 HTTPS 且主机在 `appcenter-static.fnnas.com`、`github.com`、`avatars.githubusercontent.com` 白名单；重定向后必须复核最终主机，响应必须是 PNG/JPEG/WebP/GIF，大小 64B–5MB；拒绝请求返回 404，不创建图标缓存。
- 审计契约：GitHub 源增删、应用动作、GitHub 安装、FPK 上传、fnpack 预览/执行和失败路径必须可在 `data/audit/YYYY-MM-DD.jsonl` 或安全事件日志中追踪；审计写入前继续走递归脱敏与哈希链。
- 测试契约：`tests/unit/appstore-action.test.mjs` 固定确认词先于 CLI 和成功审计；`tests/integration.test.mjs` 固定 CSRF/管理员/上传负向、图标白名单和 fnpack 旧管理员口令字段被忽略；`tests/contract.test.mjs` D3.1-04 固定图标代理、动作确认和测试文件存在。
- NAS 真机契约：当前只读核查显示 fnbox 为 `noinstall`，应用目录缺失但数据/配置目录保留；在用户批准恢复/安装前，不得调用安装、卸载、启停、源同步/删除或 FPK 上传等生产写接口。恢复后真机巡查必须先做只读 `appcenter-cli list/status/check`、目录/健康接口和浏览器只读点击，再单独提交写操作 plan。

## 29. D3.2-01 Docker 容器动作确认契约

- `POST /api/v1/native/action` 必须继续要求管理员、CSRF 和动作白名单；`docker.container.start` 为 yellow，必须 `confirm=YES`；`docker.container.stop`、`docker.container.restart`、`docker.container.rm` 为 red，必须 `confirm=APPLY`。
- 确认词校验必须发生在 `nativeExecute()` 之前；缺失或错误时返回 `FNBOX_PRECONDITION`，不得产生 Docker CLI 调用、容器状态变化或成功审计。
- 前端容器列表、移动卡片、批量操作栏和菜单入口必须使用全局危险确认内核：红色动作展示影响列表和 `APPLY`，黄色动作展示 `YES`；弹窗必须说明容器 ID、服务中断、数据/卷保留边界、审计和批量部分失败语义。
- 批量动作由前端逐个调用原生动作接口；后端不提供跨容器事务，因此前端必须明确“单个失败不会回滚已成功动作”，并在结束后汇总成功/失败数量、清空选择并刷新容器列表。
- 本切片不执行真实 Docker 写操作；NAS Docker 真机状态、容器读回、日志、统计、exec/WS 归属和终端审计在后续 Docker 切片与 NAS 恢复后验收。

## 30. D3.2-02a Docker 数据卷创建/删除契约

- `POST /api/v1/docker/volumes` 必须继续要求管理员、CSRF、卷名/驱动格式校验和 Docker 能力探测；在调用 Docker 创建卷前必须校验 `confirm=YES`，缺失或错误返回 `FNBOX_PRECONDITION`（HTTP 412），不得产生卷创建或成功审计。
- `POST /api/v1/docker/volumes/:name/delete` 必须继续要求管理员、CSRF、卷名格式校验和 Docker 能力探测；在调用 Docker 删除卷前必须校验 `confirm=APPLY`，缺失或错误返回 `FNBOX_PRECONDITION`（HTTP 412），不得产生删除调用或成功审计。
- 两条路由必须分别写 `docker.volume.create` 与 `docker.volume.delete` 审计；成功记录卷名、驱动/force 和 `ok:true`，失败记录 `ok:false` 与脱敏后的错误消息。审计失败不得掩盖原始 Docker 错误。
- 前端 `VolumesTab.vue` 创建卷必须先通过全局危险确认内核输入 `YES`；删除卷必须输入 `APPLY`，弹窗展示卷名、挂载点、当前挂载容器、卷内数据不可恢复、Docker 可能因挂载拒绝删除、后端管理员/CSRF/审计边界。
- 删除提交期间桌面和移动删除按钮必须禁用，防止重复提交；错误态使用统一 `StateView` 提供重试。本切片不执行真实卷创建/删除，真机挂载容器、卷内数据和 Docker 拒绝删除路径待 NAS 恢复并获批准后验收。

## 31. D3.2-02b Docker 镜像/网络动作契约

- 镜像拉取、导入、导出为 yellow，前端必须要求 `YES`；镜像删除、悬空镜像清理为 red，前端必须要求 `APPLY`。网络创建、连接、断开为 yellow，必须要求 `YES`；网络删除为 red，必须要求 `APPLY`。
- 上述动作统一走 `POST /api/v1/native/action`；后端注册器和处理器继续要求管理员、CSRF、动作白名单，并在 `nativeExecute()` 前按 `docker.image.*`、`docker.network.*` 风险校验确认词。缺失/错误返回 HTTP 412 `FNBOX_PRECONDITION`，不得调用 Docker 执行器。
- 前端确认弹窗必须展示动作标识、目标对象、网络/镜像影响、服务中断或数据重建边界、后端管理员/CSRF/审计说明；提交期间禁用相关按钮，失败保留 toast 并刷新列表。
- `ImagesTab.vue` 与 `NetworksTab.vue` 的加载/错误/空态必须使用统一状态组件或 `DataTable` 内置状态；网络详情继续使用 `Drawer`，不得回退为页面级移动卡片。本切片不执行真实镜像/网络写操作，真机 Docker 读回、镜像层占用、网络连接容器和删除拒绝路径待 NAS 恢复并获批准后验收。

## 32. D3.2-03a Compose/仓库/设置契约

- Compose 项目创建、启动、重启、构建为 yellow，前端必须要求 `YES`；停止、清理、删除为 red，前端必须要求 `APPLY`。动作统一走 `/api/v1/native/action`，后端在执行器前校验确认词；缺失/错误返回 HTTP 412 `FNBOX_PRECONDITION`。
- Compose 创建弹窗必须展示项目名、目录、文件名、自动构建/启动选项和后端审计边界；项目动作弹窗必须展示项目名、动作标识、服务中断/重建/容器网络或卷保留边界。
- 仓库搜索结果拉取镜像必须要求 `YES`，弹窗展示镜像引用、来源、磁盘占用和 `docker.image.pull` 审计边界；搜索失败使用 `StateView` 并提供重试。
- Docker 设置页保持只读监控，不得在前端提供 daemon.json 写入、重启、电源或宿主级配置入口；加载和错误态使用 `StateView`，错误重试重新读取 `/api/v1/docker/overview`。
- 本切片不覆盖 Compose YAML 保存/升级重建的完整计划与读回，也不执行真实 Compose/镜像写操作；这些能力在 D3.2-03b 与 NAS 恢复后验收。

## 33. D3.2-03b Compose 编辑器契约

- `POST /api/v1/docker/compose/projects/:project/file` 与 `POST /api/v1/docker/compose/projects/:project/upgrade` 均要求管理员、CSRF、Docker 能力和 `confirm=APPLY`；确认词校验必须在文件写入或升级执行前完成。
- 保存接口必须校验项目名、`/vol` 路径、`.yml/.yaml` 后缀、YAML 语法、256KB 上限；保存前读取旧内容并写入 `data/compose-backups/<project>/`，写入后重新读取并比较规范化换行后的内容，不一致时返回能力错误且不得宣称保存成功。
- 保存成功写 `docker.compose.file.save` 审计，字段包含项目、文件、来源、字节数和备份路径；升级接口按步骤返回 `action/ok/ms/result`，前端必须展示步骤结果，不得把部分失败伪装成整体成功。
- 前端编辑器保存和“保存并升级重建”都必须通过全局危险确认内核输入 `APPLY`；影响说明包含目标项目/文件、备份、写后回读、服务中断、升级步骤和部分失败不自动回滚。编辑器加载/错误态使用 `StateView`，提交期间禁用保存和升级按钮。
- 本切片仅完成本地代码、契约和测试；真实 Compose 文件写入、升级重建、备份恢复和 NAS Docker 读回仍需用户批准并在恢复 NAS 后验收。

## 34. D3.2-03c Docker 日志与详情状态契约

- 容器日志弹窗必须区分加载中、读取失败、空日志和正常文本；失败时展示后端错误消息、重新读取操作，且不得把错误字符串渲染成正常日志。切换 tail 或点击重新读取时，请求进行中必须禁用选择器和按钮，避免重复请求。
- 镜像详情弹窗必须区分加载中、读取失败和 JSON 详情；失败时提供重试，不得把 `{error}` 当作镜像 inspect 结果展示。
- 本切片不改变 `GET /api/v1/docker/containers/:id/logs`、`GET /api/v1/docker/containers/:id/inspect` 或 `docker.image.inspect` 的服务端权限模型；这些接口仍需管理员、CSRF（如适用）和 Docker 能力。
- 日志截断、流式追踪、详情字段结构化、Docker 不可用降级和 NAS 真机读回仍在 D3.2-03c 剩余项中，不得因前端状态完成而标记整个 Docker 域完成。

## 35. D3.3-01 文件计划确认词契约

- `POST /api/v1/plans` 创建 `files.copy`、`files.move`、`files.delete`、`files.restore`、`files.purge` 计划时仍要求管理员、CSRF 和对应文件能力；计划只生成预览，不直接执行文件写操作。
- `POST /api/v1/plans/:id/apply` 对 `files.*` 计划在执行器前按风险校验：`files.copy`、`files.move`、`files.restore` 为 yellow，必须传 `confirm=YES`；`files.delete`、`files.purge` 为 red，必须传 `confirm=APPLY`。缺失或错误确认词返回 412 `FNBOX_PRECONDITION`，不得执行文件操作，也不得写成功 `plan.apply` 审计。
- 前端文件页必须先创建计划，再通过全局危险确认内核展示 `summary`、`impacts`、`rollback`，并要求用户准确输入 `YES`/`APPLY`；复制、移动、恢复成功后使用 `YES`，删除、彻底删除使用 `APPLY`。删除按钮在提交期间禁用并显示处理中。
- 文件计划成功后仍由统一 `plan.apply` 审计记录 `planId/kind/risk`，文件域执行器保留目标、来源和结果；本切片不替代 `safePath`、ACL、符号链接、空字节和大小限制专项验收。

## 36. D3.3-02 文件直写与状态视图契约

- `POST /api/v1/files/upload?path=...` 必须管理员、CSRF，并在读取上传体和写盘前校验确认词：普通上传 `confirm=YES`；`overwrite=1` 覆盖上传必须 `confirm=APPLY`。缺词/错词返回 412 `FNBOX_PRECONDITION`，不得创建或覆盖文件。
- `POST /api/v1/files/content` 在线保存必须管理员、CSRF，并在读取/写入文件前校验 JSON `confirm=YES`；缺词/错词返回 412，不得覆盖原文件。保存仍受 2MB 上限、已有文件校验和 `file.content.save` 审计约束。
- 前端 `uploadFile()` 必须透传 `YES/APPLY`，`saveFileContent()` 必须在请求体携带 `YES`；普通上传、覆盖上传和在线保存弹窗均使用全局危险确认内核展示影响、确认词和提交态。
- 文件浏览与回收站页面必须使用 `StateView` 呈现加载、空态、错误和重试；表格/移动卡片不得把加载中或错误字符串当作目录条目。
- 本切片不改变下载只读接口的管理员边界，也不替代路径安全、ACL、符号链接、空字节、超大文件和真机写回读验收。

## 37. D3.3-03 文件路径安全契约

- 所有文件路径入口必须经过 `safePath()`：拒绝空字节、非绝对路径、`..` 片段和 `ALLOWED_ROOTS` 之外的 realpath；符号链接必须按解析后的真实目标判定，不能只检查链接字符串。
- `GET /api/v1/files`、`GET /api/v1/files/content`、`GET /api/v1/files/download`、`POST /api/v1/files/upload` 和文件计划执行器均不得绕过该边界；越界返回 403 `FNBOX_FORBIDDEN`，非法格式返回 400 `FNBOX_BAD_REQUEST`，错误响应不得回显 `/etc/passwd` 等越权文件内容。
- 在线保存的 JSON 请求体上限为 3MB（容纳 JSON 包装），业务内容仍限制 2MB；超过业务上限返回 400 且不得覆盖原文件。
- 自动化集成测试已覆盖空字节、指向 `/etc` 的符号链接、上传绝对路径越界和超大在线保存；ACL 授权目录、文件搜索、下载审计和 NAS 真机读回仍需后续验收。

## 38. D3.4-01 存储与电源永久只读契约

- `POST /api/v1/plans` 对 `storage.*` 与 `power.*` 计划类型必须在能力探测、计划持久化和审计之前返回 403 `FNBOX_FORBIDDEN`，错误消息明确面板不提供格式化、挂载、卸载、存储池变更、删除、关机或重启；`GET /api/v1/plans/kinds` 不得返回这些永久只读类型。
- 原生动作适配器不得暴露 `storage.mount`、`storage.umount`；`nativeExecute()` 对 `power.*` 以及除 `storage.overview` 外的 `storage.*` 必须纵深拒绝。`storage.overview` 仅允许只读快照，不产生写操作。
- `GET /api/v1/pages/storage` 必须返回存储池、挂载、容量、块设备、SMART/RAID/LVM 等只读区块，并在页面顶部展示“只读边界”；响应区块不得包含 `actions` 动作区。存储监控能力缺失时必须返回可理解的降级说明，不得伪造 SMART/温度数据。
- 前端 `/storage` 路由继续挂载 `DynamicPage`，不得新增格式化、挂载、卸载、电源或重启按钮；本切片不改变 `GET /api/v1/monitor/system` 的登录可读语义，也不执行任何 NAS 真机写操作。
- 自动化测试覆盖计划拒绝、类型目录过滤、原生动作移除/守卫、存储页只读文案和无动作区；NAS 真机 SMART/温度、块设备和降级原因仍需在应用恢复后做只读巡查。

## 39. D3.5-01 用户域只读与管理员门禁契约

- `GET /api/v1/pages/users` 必须要求管理员；普通用户返回 403 `FNBOX_FORBIDDEN`，不得返回账号、用户组、会话、SMB 用户或 sudoers 数据。管理员页面可展示 T4 只读账号/组、SSH 特权只读监控、SMB 账号、最近会话和 sudo/wheel 规则。
- 用户页必须展示“只读边界”：不创建、删除、改名、重置用户，不修改用户组、sudoers、配额、登录设备或管理员角色；页面不得绑定 `users.*` 写动作。能力缺失时可展示“重新探测/查看能力矩阵”等导航动作，但不得出现用户写操作。
- 原生动作目录仅保留 `users.list`、`users.info` 只读动作；`users.add`、`users.mod`、`users.set-admin` 不得出现在 `GET /api/v1/native/domains`。`nativeExecute()` 对除 `users.list/users.info` 外的 `users.*` 动作返回 403 `FNBOX_FORBIDDEN`，HTTP 路由在动作目录缺失时先返回 400，形成双层拒绝。
- `users-monitor` 不得读取 `/etc/shadow`，不得把 `/etc/passwd` 第二字段中的哈希带入响应；`passwd -S` 只允许输出密码状态摘要。T4 适配器只解析 `name/uid/gid/home/shell/groups/kind`，不解析密码字段。
- 本切片不宣称已支持飞牛账号体系写操作；新增/改名/改密/管理员授权必须在 NAS 恢复后取得官方 API/CLI 证据，并另行实现权限、CSRF、计划确认、审计、写后读回和真机验收。

## 40. D3.6-01 日志查询边界与审计导出契约

- `GET /api/v1/logs/search?source=events|audit|changes`：`events` 对已认证用户开放；`audit`、`changes` 必须管理员，普通用户返回 403 `FNBOX_FORBIDDEN`，且不得返回日志行。
- 查询参数必须受限：`q` 最长 200 字符；`limit` 仅允许 1–200 的整数，默认 200；`from`/`to` 必须为 `YYYY-MM-DD` 且 `from <= to`。非法参数返回 400 `FNBOX_BAD_REQUEST`，不得进入文件读取和 JSON 序列化。
- 日志读取按来源目录和 `limit` 限制 JSONL 行数，最终按时间倒序返回；前端日期筛选同时作为后端 `from/to` 参数传递，避免只在浏览器内存中过滤。
- `GET /api/v1/audit/export` 保持管理员专属和 CSRF 无关的 GET 只读导出；导出前审计记录由 `audit()` 统一脱敏，导出动作本身写 `audit.export`，记录导出条数和操作者。
- 前端 `LogsPage.vue` 必须使用 `StateView` 区分加载、空态、错误和 403；非管理员不展示审计/变更来源页签和审计导出按钮，后端门禁仍是最终边界。
- 本切片不宣称应用日志/系统日志的完整官方来源映射、日志流式追踪、导出文件格式或 NAS 真机日志保留策略；这些需在 NAS 恢复后做只读巡查并另立切片。

## 41. D3.7-01 下载域只读契约

- `GET /api/v1/pages/downloads` 由 `PAGE_DEFS` 动态挂载，登录用户可访问页面壳；页面数据通过 `readDomain(uid, 'download')` 走 T5 授权和 `trim.download.all` scope，未授权或读取失败时返回页面内能力错误，不返回 mock 任务。
- 下载页必须展示“只读边界”和 `UNVERIFIED` 状态：当前仅登记 `download ls` 只读命令，不提供新增、暂停、继续、删除或移动任务；表格优先展示已知字段，未知结构以原始 JSON 兜底，不得虚构进度、大小或保存目录。
- 原生动作目录仅保留 `download.list`；`download.add`、`download.pause`、`download.resume`、`download.rm` 不得出现在 `GET /api/v1/native/domains`。`execute()` 对除 `download.list` 外的 `download.*` 返回 403 `FNBOX_FORBIDDEN`，路由动作目录缺失时先返回 400，形成双层拒绝。
- 未来若实现下载任务写操作，必须先取得飞牛官方 CLI/API 证据，再补齐管理员/CSRF、计划确认词、审计、写后读回、错误处理和 NAS 真机验收；不得直接恢复历史动作字符串。

## 42. D3.8-01 相册域只读契约

- `GET /api/v1/pages/photos` 由 `PAGE_DEFS` 动态挂载，登录用户可访问页面壳；页面数据通过 `readDomain(uid, 'photos')` 走 T5 授权和 `trim.photo.all` scope，未授权或读取失败时返回页面内能力错误，不返回 mock 相册。
- 相册页必须展示“只读边界”和 `UNVERIFIED` 状态：当前仅登记 `photos folders` 只读命令，不提供上传、删除、移动、分享或修改照片；表格优先展示已知目录/照片数/更新时间/路径字段，未知结构以原始 JSON 兜底，不得虚构照片数量或路径。
- 相册只读探测成功或失败均写 `photos.read` 审计，详情只记录 scope、目录数量、来源和错误消息，不记录照片二进制或完整相册内容。
- 原生动作目录保留 `photos.folders`、`photos.search`、`photos.info` 三个只读动作；`photos.upload`、`photos.delete`、`photos.move`、`photos.share` 不得出现在 `GET /api/v1/native/domains`。`execute()` 对除三个只读动作外的 `photos.*` 返回 403 `FNBOX_FORBIDDEN`，路由动作目录缺失时先返回 400，形成双层拒绝。
- 未来若实现相册写操作，必须先取得飞牛官方 CLI/API 证据，再补齐管理员/CSRF、计划确认词、审计、写后读回、错误处理、照片隐私边界和 NAS 真机验收；不得直接恢复历史动作字符串。

## 43. D3.9-01 百度网盘移除与 NAS 115 核查契约

- `GET /api/v1/native/domains` 不得返回 `baidu` 域；`GET /api/v1/native/domains` 的动作目录不得包含 `baidu.status`、`baidu.ls`、`baidu.mkdir`、`baidu.rm` 或任何 `baidu.*` 动作。
- T5 三级授权 scope 不再申请 `trim.baidu_netdisk.all`；`src/adapters/t5.ts` 与 `src/adapters/native.ts` 均不得保留百度网盘 scope 或命令映射。
- `POST /api/v1/native/action` 对 `baidu.*` 动作在动作目录缺失时返回 400 `FNBOX_BAD_REQUEST`；直接调用 `execute(uid, 'baidu.*', ...)` 时由执行器纵深返回 403 `FNBOX_FORBIDDEN`，错误消息明确“百度网盘能力已移除”，不得调用 `baidu-netdisk` CLI。
- FnBox 动态页面和前端导航不得继续展示百度网盘入口；本切片不新增 `/baidu` 页面，也不保留隐藏的百度网盘写动作。
- NAS 只读核查确认独立应用 `/vol1/@appcenter/pan115` 存在，其 `.apihub.json` 声明本地 `127.0.0.1:19006`、`/api` 前缀、`/ws` 路径和 26 个端点；`app.sock` 业务请求必须携带飞牛网关身份头，未携带时返回 401。该应用是第三方安装产物，不是 FnBox 已集成能力。
- 未来若接入 115 网盘，必须新增独立领域契约：管理员/CSRF、网关身份或密封凭据、账号绑定/撤销、只读状态、审计、写操作计划确认词、写后读回、错误脱敏、前端页面和 NAS 真机验收；不得复用已移除的百度网盘动作 ID、scope 或 `baidu-netdisk` CLI 字符串。

## 44. D3.10-01 系统监控只读与采集降级契约

- `GET /api/v1/monitor/system` 保持已认证用户可读，不新增管理员门禁；响应信封 `data` 必须包含 `at/cpu/memory/load/uptime/temp/disks/blockDevices/nets/processes/ports/routes/dns/degraded`。`degraded` 必须始终为数组，成功时为 `[]`，单来源失败时写入脱敏后的中文原因。
- 后端必须通过 `collectSystemMonitor()` 逐来源采集 CPU、内存、负载、运行时长、温度、磁盘、块设备、网络、进程、端口、路由和 DNS；任一采集器抛错或返回非法结构时，该来源使用安全 fallback（标量为 `0/null`，数组为 `[]`），不得让整个接口 500，也不得伪造 CPU、内存、磁盘、网络、进程、端口、路由或 DNS 数据。
- 降级错误信息必须经过 `sanitizeError()`，对 `password/token/api_key/secret` 等键值脱敏并截断到 160 字符；响应不得回显采集器异常中的密钥、令牌或完整堆栈。
- 该接口是高频只读轮询，不写业务审计；访问日志继续记录请求方法、路径、状态和 requestId。电源、重启、关机、挂载、格式化、Docker 服务停止/重启不得通过该路由暴露，`power.*`、`system.reboot/poweroff` 和 `docker.system.restart/stop` 仍由 D3.4-01 计划/原生执行器守卫拒绝。
- 前端 `MonitorPage.vue` 必须使用 `StateView` 覆盖初始加载、403、错误和空采样；`fetchMetrics()` 与 `fetchMonitorSystem()` 支持 `AbortSignal`，`useAsyncState` 用请求序号和 AbortController 防止快速切换/自动刷新时旧响应覆盖新数据。静默刷新失败时保留上一次成功快照并显示内联错误，不把旧快照误报为最新采样。
- 页面必须展示“只读监控边界”，明确不提供关机、重启、挂载、格式化或 Docker 服务控制；页面源码不得绑定 `power.reboot`、`power.poweroff`、`system.reboot`、`system.poweroff`、`docker.system.restart`、`docker.system.stop` 等写动作。
- 自动化测试覆盖：完整快照与默认 `degraded=[]`；CPU/磁盘/负载/网络来源失败或返回非法结构时安全降级且错误脱敏；集成测试断言普通用户 200、`degraded` 为数组；契约测试固定前端五态、只读文案、API signal/degraded、后端统一采集器、路由使用采集器且原生适配器不暴露电源写动作。
- 本切片不宣称系统版本、硬件型号、SMART、温度、进程、端口、块设备和路由字段已在 NAS 真机验证；这些字段必须在 NAS 恢复或用户批准只读巡查后抽样读回。任何电源、重启、关机、存储写或 Docker 服务控制仍需独立写操作切片、plan、影响说明、用户确认词、执行、读回和审计。

## 45. D3.11-01 网络只读概览与采集降级契约

- `GET /api/v1/network/overview` 保持已认证用户可读，不新增管理员门禁；响应信封 `data` 必须包含 `at/interfaces/traffic/ports/routes/dns/degraded`。`degraded` 必须始终为数组，成功时为 `[]`，单来源失败时写入脱敏后的中文原因。
- 后端必须通过 `collectNetworkOverview()` 逐来源采集网络接口、网卡流量、监听端口、路由和 DNS；任一采集器抛错或返回非法结构时，该来源使用安全 fallback（数组为 `[]`），不得让整个接口 500，也不得伪造接口、流量、端口、路由或 DNS 数据。
- 降级错误必须复用 `sanitizeError()`，对 `password/token/api_key/secret` 等键值脱敏并截断到 160 字符；响应不得回显采集器异常中的密钥、令牌或完整堆栈。
- 该接口是高频只读轮询，不写业务审计；访问日志继续记录请求方法、路径、状态和 requestId。网卡启停、IP/DNS/路由修改、端口转发新增、防火墙规则写入和 Docker 服务控制不得通过该路由暴露。
- 前端 `/network` 必须使用专用 `NetworkPage.vue`，通过 `fetchNetworkOverview(signal)` 支持 `AbortSignal`，并使用 `useAsyncState` 序号和 AbortController 防止快速刷新时旧响应覆盖新数据；页面必须覆盖初始加载、403、错误、空态、静默刷新失败和降级提示，静默刷新失败时保留上一次成功快照。
- 页面必须展示“只读网络边界”，明确不提供网卡启停、IP/DNS/路由修改、端口转发新增、防火墙规则写入或服务重启；页面源码不得绑定 `network.interface.up/down`、`network.route.add`、`network.dns.set`、`firewall.rule.add`、`port-forward.create`、`docker.system.restart`、`power.reboot`、`power.poweroff` 等写动作。
- 自动化测试覆盖：完整快照与默认 `degraded=[]`；接口/流量/端口/路由/DNS 失败或返回非法结构时安全降级且错误脱敏；集成测试断言普通用户 200、`degraded` 为数组；契约测试固定前端五态、只读文案、API signal/degraded、后端统一采集器、路由使用采集器、T2 接口采集器和 `/network` 专用路由。
- 已有的 `/api/v1/access-map`、`/api/v1/access-map/ipdb/*`、`/api/v1/access-map/aggregates` 和 `/api/v1/firewall/port-forwards` 继续按管理员/CSRF/审计契约执行；IPDB 导入、设置、更新和防火墙/端口转发写操作不得被本只读概览替代。
- 本切片不宣称活动连接明细、NAT 端口转发、网络接口/路由/DNS 真机字段、IPDB 写路径或 390px 移动端巡检已在 NAS 验收；这些项目必须在 NAS 恢复或用户批准只读巡查后抽样读回。任何网络配置、防火墙、端口转发、IPDB 更新或服务控制写操作仍需独立写操作切片、plan、影响说明、用户确认词、执行、读回和审计。

## 46. D3.12-01 数据库查询安全与审计契约

- `GET /api/v1/databases` 保持已认证用户可读；Docker 能力不可用时返回 `FNBOX_CAPABILITY`，不得伪造数据库实例。响应只包含实例元数据、端口、环境变量名、用户名/库名和 `hasPassword` 布尔状态，不返回密码明文。
- `POST /api/v1/databases/:id/query` 必须保持 `admin: true` 与 `csrf: true`；路由处理器必须先 `verifyCsrf()`、`requireAdmin()`，再探测 Docker 能力并调用 `executeDatabaseQuery()`。
- 后端必须通过 `detectDatabaseWrite(engine, query)` 识别写操作：MySQL/MariaDB/PostgreSQL 使用 SQL 写关键字；Redis 覆盖 `SET/DEL/HSET/LPUSH/ZADD/XADD/CONFIG SET/FLUSHALL/EVAL` 等变更命令；MongoDB 覆盖 `insertOne/insertMany/updateOne/updateMany/deleteOne/deleteMany/dropDatabase/createIndex/bulkWrite` 等方法。识别结果只用于确认门禁，不替代管理员和 CSRF 校验。
- 写查询在容器执行前必须满足 `confirm === 'APPLY'`；缺失或错误确认词返回 `FNBOX_PRECONDITION`，不得调用 `execContainer()`。只读查询不要求确认词，但仍受管理员、CSRF、容器 ID、查询长度、超时和输出上限约束。
- 查询输入必须限制为非空字符串、最长 8000 字符；超时归一化到 1–60 秒；容器输出按 256KiB 截断并返回 `truncated`。容器 ID 必须通过 `^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$` 校验，且必须是受支持的数据库镜像和运行中容器。
- Redis 与 MongoDB 命令必须使用 `"/bin/sh", "-c", script, "fnbox-db", query` 形式，并在脚本中以 `"$1"` 引用查询参数，避免带空格、引号或 shell 元字符的查询被拆分或解释。MySQL/MariaDB/PostgreSQL 继续使用 `shellQuote()` 转义查询和库名。
- 每次查询尝试必须写 `database.query` 审计：成功包含 `engine/write/database/exitCode/durationMs/queryLength/ok=true`；非零退出包含 `ok=false/exitCode`；执行异常包含 `ok=false/durationMs/error`。审计不得记录完整 `query` 文本，避免 SQL、Redis 命令或 MongoDB JS 中的敏感数据落盘；审计核心仍需递归脱敏。
- 命令退出码非零时返回 `FNBOX_EXEC_FAILED`，错误详情只保留截断后的容器输出摘要；执行异常必须诚实抛出并记录失败审计，不得把异常伪装成查询成功。
- 本切片不宣称数据库前端五态、查询弹窗反馈、页内容器生命周期按钮收敛或 NAS 真机数据库查询已完成；这些项目由 D3.12-02 和 NAS 只读/批准后的真机验收承接。任何数据库写操作的真机执行仍需管理员、CSRF、`APPLY` 确认、审计、写后读回和用户明确批准。

## 47. D3.12-02 数据库页前端契约

- `GET /api/v1/databases` 的前端调用必须通过 `fetchDatabases(signal?: AbortSignal)` 支持取消；页面使用 `useAsyncState<DatabaseInstance[]>([])` 管理序号竞态、加载、错误和旧快照，不得继续使用手工 `loading/error` 与无取消请求。
- 页面必须覆盖初始加载、403、`FNBOX_CAPABILITY`/503、初始错误、空实例和成功数据六类状态；静默刷新失败时保留上一次成功数组，并在页面内显示可重试错误，不得清空旧快照。
- 数据库查询弹窗必须提供提交中禁用、查询内联错误、8000 字符上限与计数、引擎感知写操作提示、写操作二次确认、`confirm: 'APPLY'`、结果退出码/耗时/截断提示；查询 POST 必须支持 `AbortSignal`，组件卸载时取消未完成请求。
- 前端 `web/src/utils/database-query.ts` 只用于执行前提示，必须明确服务端 `detectDatabaseWrite()` 是权威判定；前端提示不得替代管理员、CSRF、`APPLY`、审计和服务端参数校验。
- `DatabasesPage.vue` 不得导入 `nativeDockerAction`，不得直接暴露 `docker.container.start`、`docker.container.restart`、`docker.container.stop`；容器生命周期必须引导到 `/docker`，由 D3.2 Docker 统一计划、确认词、审计和写后读回链路承接。
- 本切片不替代 NAS 真机验收：数据库实例版本、端口、凭据状态、查询输出、写操作审计和 390px 移动端布局仍需在 NAS 恢复或用户批准只读巡查后抽样确认。

## 48. D3.13-01 SSH 标准防火墙写确认、读回与审计契约

- `POST /api/v1/firewall/rules` 与 `POST /api/v1/firewall/rules/delete` 必须继续由路由注册器执行 `admin: true`、`csrf: true`，处理器内保留 `verifyCsrf()` 与 `requireAdmin()` 纵深校验；普通用户和缺失 CSRF 请求必须在业务执行前被拒绝。
- 请求体必须包含 `confirm: 'APPLY'`。`addFirewallRule()` 与 `deleteFirewallRule()` 必须在 `buildAddCommand()`/`buildDeleteCommand()` 之后、任何 `runSshCommand()` 之前校验确认词；缺失或错误时返回 `FNBOX_PRECONDITION`（HTTP 412），不得连接 SSH 或执行防火墙命令。
- 新增规则请求至少包含 `hostId/backend/action/port/protocol`，删除规则请求至少包含 `hostId/backend` 与 `ruleId/spec/port/source` 等后端标识；既有 UFW/iptables/nft/firewalld 命令构造、端口/来源校验、拒绝 22 端口且无来源的防锁死规则保持不变。
- SSH 命令执行异常、非零退出和成功执行均必须写审计：新增动作 `firewall.rule.add`，删除动作 `firewall.rule.delete`；成功审计包含 `backend/action/port/protocol/source/ok=true/readbackOk/readbackRuleId/readbackError/ruleCount`，失败审计包含 `ok=false`、`exitCode` 或脱敏后的 `error`。审计不得记录 SSH 密码、私钥、完整命令输出或敏感连接信息。
- 成功执行后必须调用 `detectFirewall(hostId)` 做 best-effort 读回：新增按后端、动作、端口、协议和来源匹配规则；删除优先使用前端回传的规则原文 `raw` 或 nft handle 精确匹配，避免同端口其他规则造成误判，再回退到后端、动作、端口、协议和来源维度。读回失败或未匹配时响应仍诚实返回 `readbackOk=false` 与 `readbackError`，不得把 SSH 退出码 0 伪装成规则已生效；读回异常不得覆盖已经成功的远端写结果。
- 响应类型为 `{ command, output, readbackOk, readbackRuleId?, readbackError?, ruleCount }`；`command` 仅用于前端展示已执行的非密命令，不返回 SSH 主机凭据。
- 前端 `FirewallPage.vue` 的新增和删除弹窗必须通过全局危险确认内核展示影响说明、目标主机、规则内容、断连风险、服务端 APPLY/审计/读回说明，并要求输入 `APPLY`；请求体必须携带 `confirm: 'APPLY'`。提交中必须禁用按钮，成功后展示读回状态，读回失败或异常时展示内联警告/错误，不得只弹成功 toast。
- `fetchFirewall(hostId, signal?: AbortSignal)` 必须支持取消信号；本切片只完成 API 层支持，SSH Tab 页面状态/竞态迁移由 D3.13-02 承接。
- 自动化测试覆盖：缺少 APPLY 的新增/删除在 SSH 前返回 412；集成测试验证管理员+CSRF 可通过门禁但业务确认词失败；契约测试固定路由管理员/CSRF、确认词顺序、读回函数、审计字段、前端 APPLY/影响说明/读回提示和 API signal。
- 边界与未完成项：本切片只加固 SSH 标准 UFW/iptables/nft/firewalld 规则直写路径，尚未把该路径迁入统一 plan 执行器；飞牛原生防火墙、IP 封禁、自动规则、端口转发和 SSH 特权文件通道仍需 D3.13-03/04 逐项复核 plan、影响、确认、备份、执行、读回和审计。UFW/iptables/nft/firewalld 真机规则、SSH 主机指纹、特权通道、普通用户前端展示和 390px 移动端巡检均为 UNVERIFIED；自动模式不得代填 APPLY，不得执行真实防火墙写入、IP 封禁或端口转发。

## 49. D3.13-02 防火墙 SSH Tab 前端状态契约

- `FirewallPage.vue` 的 SSH 标准防火墙 Tab 必须使用 `useAsyncState<FirewallSnapshot>(null)` 管理快照，不得继续使用手工 `snapshot/loading/error` ref；`fetchFirewall(hostId.value, signal)` 必须把 `AbortSignal` 传入 API，由异步状态内核处理序号竞态和组件卸载取消。
- 页面必须覆盖初始加载、403 无权限、初始错误、空快照和成功快照五类状态；403 通过 `ApiError.status === 403` 识别并渲染 `StateView variant="forbidden"`，初始错误渲染 `variant="error"`，初始加载渲染 `variant="loading"`，无快照且无错误时渲染 `variant="empty"`。
- 静默刷新（15 秒自动刷新、写后刷新）必须使用 `resetDataOnRun: false` 保留上一次成功快照；刷新失败且已有快照时显示内联错误和重试按钮，不得清空规则表、表单或当前后端选择。
- 写操作成功后必须调用 `loadSnapshot(true)` 静默刷新；新增/删除的 `APPLY`、影响说明、提交态、读回提示和审计契约继续由 D3.13-01 与服务端负责，前端状态收敛不得绕过这些门禁。
- 契约测试固定 `StateView`、`ApiError`、`useAsyncState`、`AbortSignal`、`resetDataOnRun: !silent`、四类状态模板、旧快照内联错误、写后静默刷新，并禁止恢复手工 `snapshot ref` 或 `loading.value = true`。
- 本切片只覆盖 SSH 标准防火墙 Tab；飞牛原生防火墙、IP 防护、Docker 防护和端口转发子 Tab 的页面状态与写路径仍由 D3.13-03/04 承接，390px 移动端和真实 SSH 主机仍需后续巡检。

## 50. D3.13-03 飞牛原生防火墙与 IP 封禁写路径契约

- 七个写路由必须继续由注册器执行 `admin: true`、`csrf: true`，处理器内保留 `verifyCsrf()` 与 `requireAdmin()` 纵深校验：`POST /api/v1/firewall/fnos/enable`、`POST /api/v1/firewall/fnos/rules`、`POST /api/v1/firewall/ipblocker/deny/delete`、`POST /api/v1/firewall/ipblocker/allow/delete`、`POST /api/v1/firewall/ipblocker/deny/add`、`POST /api/v1/firewall/ipblocker/allow/add`、`POST /api/v1/firewall/ipblocker/auto-rule`。
- 领域层 `setFnosFirewallEnabled()`、`addFnosFirewallRule()`、`deleteFnosDenyIps()`、`deleteFnosAllowIps()`、`addFnosDenyIps()`、`addFnosAllowIps()`、`saveFnosAutoBlockRule()` 必须在任何官方 CLI、SSH 特权文件或外部写通道调用前通过 `assertFnosWriteConfirm(confirm)` 强制 `confirm === 'APPLY'`；缺失或错误返回 412 `FNBOX_PRECONDITION`，不得触达写通道。
- 飞牛防火墙启用/停用和原生规则新增必须在写后 best-effort 读取 Profile 或规则列表，按 memo、方向、动作等字段匹配新状态，并在响应中返回 `readbackOk/readbackError`；IP 黑名单/白名单增删必须重新读取 IP 封禁快照并核对目标 IP 集合，自动封禁规则必须回读字段。读回失败不得覆盖已经成功的远端写结果，必须以 `readbackOk=false` 和脱敏错误提示管理员人工核对。
- 成功、非零退出、外部异常和确认词前置拒绝均必须有审计或安全拒绝记录；成功写审计动作包括 `firewall.fnos.enable`、`firewall.fnos.rule.add`、`firewall.ipblocker.deny.add/delete`、`firewall.ipblocker.allow.add/delete`、`firewall.ipblocker.auto-rule`，审计详情只记录目标、数量、通道、退出码、耗时、读回状态和脱敏错误，不记录 SSH 凭据、令牌或完整敏感输出。
- `web/src/api/fnos-firewall.ts` 的七个写函数必须在请求体携带 `confirm: 'APPLY'`，返回类型包含 `readbackOk?: boolean` 与 `readbackError?: string`；`FnosFirewallTab.vue` 与 `IpBlockerTab.vue` 必须通过全局危险确认内核展示影响说明、目标对象、断网/误封风险、备份/读回/审计边界，并要求输入 `APPLY`。提交中禁用按钮，写后根据 `readbackOk` 展示成功、警告或失败内联提示，不得只弹成功 toast。
- 自动化测试覆盖：七个领域写入口缺 `APPLY` 时在外部调用前返回 `FNBOX_PRECONDITION`；集成测试覆盖管理员+CSRF 下七个 HTTP 路由缺 `APPLY` 返回 412 且不触达写通道；契约测试固定路由 `admin/csrf/verifyCsrf/requireAdmin/b.confirm`、领域确认函数、读回函数、审计动作、前端 `APPLY/impact/writeNotice/readbackOk` 和 API 读回类型。
- D3.13-04b 已复核 SSH 特权 `fw.conf`/ipblocker 文件通道的白名单、备份、原子替换、服务重启、active 校验和审计读回顺序；端口转发写、统一 plan 执行器迁移、NAS 真机规则、官方通道返回结构、SSH 主机指纹、误封恢复和 390px 移动端巡检仍为 UNVERIFIED。自动模式不得代填 `APPLY`，不得执行真实防火墙、IP 封禁或端口转发写操作。

## 51. D3.13-04a/b 端口转发只读页与 SSH 特权通道契约

- `GET /api/v1/firewall/port-forwards` 必须保持管理员路由，注册器执行 `admin: true`，处理器内保留 `requireAdmin(principal)` 纵深校验；领域层 `getPortForwardSnapshot()` 只能使用固定只读命令 `iptables -t nat -S 2>/dev/null || true`，输出经 `parseNatForwardRules(raw)` 结构化解析为 DNAT/REDIRECT 规则。成功通道标记 `ssh-privileged-readonly`，无特权 SSH 主机或采集失败时返回 `available=false`、`channel='unavailable'`、`errors: string[]` 和脱敏 `reason`，不得伪造 NAT 规则。
- `web/src/api/firewall.ts` 的 `fetchPortForwards(signal?: AbortSignal)` 必须把外部取消信号传入统一 API client；`PortForwardTab.vue` 必须使用 `useAsyncState<PortForwardSnapshot>(null)`、`StateView`、`ApiError` 和 `AbortSignal`，覆盖初始加载、403、初始错误、空规则、不可用快照、成功表格/移动卡片；非静默加载 `resetDataOnRun: !silent`，20 秒静默刷新失败时保留旧快照并显示内联错误/重试。页面必须固定只读 NAT 边界，不得发起 POST，不得提供未验收的“新增转发/删除转发”按钮。
- `runFnosFirewallSshWrite()` 与 `runFnosIpBlockerSshWrite()` 必须在远端脚本返回 `ok === true` 后显式断言 `parsed.active === 'active'`；`security_service.service` 或 `ipblocker.service` 未激活时抛出 `FNBOX_CAPABILITY`，不得把脚本退出码 0 等同于服务已恢复。远端脚本继续限定 `/usr/trim/etc/fw.conf` 与 `/var/trim/ipblocker`，写前生成 0600 备份，使用同目录临时文件和 `renameSync` 原子替换，保留 fw.conf 原 mode/uid/gid，重启服务并回读。
- `saveFnosFirewallProfile()` 必须先执行官方通道或 SSH 特权文件写，再 best-effort 调用 `getFnosFirewallSnapshot()` 读回；成功审计必须在读回尝试之后写入，并记录 `readbackOk/readbackError`、`channel`、`backup`、`ruleCount`。`setFnosFirewallEnabled()` 必须按目标 Profile 的 `enable` 精确校验，`addFnosFirewallRule()` 必须按 memo、方向和动作精确校验；读回失败时返回 `readbackOk=false` 和脱敏错误，不覆盖已经成功的远端写结果，也不得只写成功审计。
- 自动化测试覆盖：端口转发 GET 路由管理员门禁、固定只读命令、解析器、通道枚举、API signal、前端五态/取消/静默刷新/只读横幅/禁止写按钮；SSH 特权通道固定路径、备份、原子替换、服务重启、`is-active`、两个 active 断言、审计读回顺序和调用方精确校验器。完整 `npm test` 384/384、契约 50/50、UI 100/100、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-13-04-test.log`。
- 本切片不实现端口转发写：运行时 DNAT/REDIRECT、`iptables-save`/netfilter-persistent/nftables 持久化、飞牛官方 NAT API、统一 plan 执行器迁移和 NAS 真机抽样仍需 D3.13-04c 或 NAS 批准后的只读/写后读回验收；自动模式不得执行真实端口转发、防火墙或 SSH 特权写。

## 52. D3.14-01 站点模板与运行环境只读状态契约

- `GET /api/v1/sites/templates` 与 `GET /api/v1/sites/runtimes` 继续经路由注册器暴露；模板列表返回数组，运行环境在 Docker/容器能力不可用时返回 `200` 数组或 `503 FNBOX_CAPABILITY` 错误信封，错误必须包含可读 `message`。本切片不改变两个 GET 路由的登录可读语义，也不把运行环境 503 伪装成空数组。
- `web/src/api/sites.ts` 的 `fetchSiteTemplates(signal?: AbortSignal)` 与 `fetchRuntimes(signal?: AbortSignal)` 必须把外部取消信号传入统一 API client；`SiteExtrasTab.vue` 必须使用 `useAsyncState<{ templates: SiteTemplate[]; runtimes: RuntimeInfo[] }>(null)` 合并快照，模板和运行环境列表由 `computed` 从快照派生，不得继续手工 `templates.value = ...` 或 `runtimes.value = ...`。
- 页面必须覆盖初始加载、403 专用 `StateView`、初始错误、模板空态、运行环境空态、成功桌面表格/移动卡片，以及非静默加载 `resetDataOnRun: !silent`；15 秒静默刷新失败时保留旧快照并显示内联错误/重试。`run()` 使用 `throwOnError: false`，由页面渲染错误态；`ApiError.status === 403` 必须进入无权限状态。
- 写路径契约不变：`POST /api/v1/sites/templates` 与 `POST /api/v1/sites/runtime` 必须保留 `admin: true`、`csrf: true`、处理器内 `verifyCsrf(req, principal)` 与 `requireAdmin(principal)`；前端模板保存/删除、运行环境创建、启停、重启、删除、PHP 扩展安装和缓存清理继续使用 `ui.confirmAction()` 展示影响与确认。本切片只收敛只读状态，不新增站点写接口，不把前端确认当作服务端安全边界。
- 自动化测试覆盖：两个 GET API 的 signal 透传、页面 `useAsyncState/StateView/ApiError`、快照合并、`resetDataOnRun`、403、空态、禁止手工 loading/列表赋值，以及两个 POST 路由的管理员/CSRF/处理器守卫；集成测试固定模板数组和运行环境 200/503 语义。完整 `npm test` 385/385、契约 51/51、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-01-test.log`、`/tmp/fnbox-d3-14-01-build.log`。
- 本切片不代表站点接管域完成：站点清单/配置快照/默认页/404/日志/变更时间线/备份恢复、反向代理/静态站点向导、证书/HTTPS/ACME/DNS、私钥保护、覆盖前备份、回滚草稿、写后读回配置与服务状态、NAS 真机验收和 390px 巡检仍由 D3.14-02 至 D3.14-04 承接；自动模式不得执行真实站点覆盖、证书写入、ACME/DNS 变更或服务重启。

## 53. D3.14-02 站点日志与变更时间线只读状态契约

- `GET /api/v1/sites/logs` 保持现有登录可读语义，经 Docker/OpenResty 能力探测后调用 `readSiteLogs()`；能力不可用时返回 `503 FNBOX_CAPABILITY`，前置条件不满足时返回 `412 FNBOX_PRECONDITION`，不得把失败伪装成空日志。`GET /api/v1/sites/changes` 保持 `admin: true`、处理器 `requireAdmin(principal)` 和 `listSiteChanges()` 领域读取，普通用户必须得到 403。
- `web/src/api/sites.ts` 的 `fetchSiteLogs(file, tail, since, signal?)` 与 `fetchSiteChanges(file, domain, limit, signal?)` 必须把外部 `AbortSignal` 传入统一 API client；`SiteLogsTab.vue` 必须分别使用 `useAsyncState<SiteLogsResponse>(null)` 与 `useAsyncState<SiteChangeEvent[]>(null)`，日志和变更列表由状态快照派生，不得继续手工写入 `data.value` 或 `changes.value`。
- 日志视图必须覆盖初始加载、403、初始错误、无启用站点、无匹配日志和成功日志列表；变更视图必须覆盖初始加载、403、初始错误、未选择站点、空时间线和成功时间线。切换站点、行数或时间范围时使用 `resetDataOnRun: true` 重置旧快照，避免跨站点串显；`throwOnError: false` 由页面渲染错误态，`ApiError.status === 403` 进入专用无权限状态。
- 日志下载、AI 诊断复制和变更时间线展示均为前端只读/剪贴板动作，不新增服务端写接口；AI 诊断提示必须明确“只读诊断、不要执行写操作”。站点日志可能包含 IP、路径和错误摘要，后续 D3.14-03/04 需复核是否应把日志读取收紧为管理员，并在 NAS 真机验证脱敏、保留策略和审计。
- 自动化测试覆盖：两个 API 的 signal 透传、页面双状态机、403/错误/加载/空态、禁止手工状态赋值、日志路由能力探测与领域读取、变更路由管理员/CSRF 无关的 GET 管理员门禁；既有集成测试覆盖日志 200/412/503 与普通用户语义、变更管理员 200 和普通用户 403。完整 `npm test` 386/386、契约 52/52、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-02-test.log`、`/tmp/fnbox-d3-14-02-build.log`。
- 本切片不实现站点配置覆盖、备份恢复、证书/ACME/DNS 写、服务重启或真机验收；这些动作必须继续走 plan、影响说明、备份/回滚、确认词、执行、读回和审计。

## 54. D3.14-02b DNS 管理子 Tab 只读状态与写守卫契约

- `GET /api/v1/sites/dns` 当前保持登录可读，处理器调用 `dnsAccounts()` 返回脱敏账户列表；响应不得包含 `accessKeySecret` 明文。集成测试锁定管理员和普通用户均得到 200，且普通用户响应也不含 Secret。该权限语义是历史现状，不代表 DNS 配置对所有角色都应开放；后续若收紧为管理员，必须同步修改路由 `admin` 元数据、处理器 `requireAdmin()`、前端 403 态、集成测试和权限矩阵，并在 RISK_REGISTER 记录迁移影响。
- `POST /api/v1/sites/dns` 保持 `admin: true`、`csrf: true`、`verifyCsrf(req, principal)`、`requireAdmin(principal)` 和 `dnsSave(..., principal.username)`；create/update/delete 均经领域层保存并审计。前端 `SiteDnsTab.vue` 的保存和删除必须保留 `ui.confirmAction()` 或等价确认，Secret 输入不得回显，编辑时要求重新填写。
- `web/src/api/certs.ts` 的 `fetchDnsAccounts(signal?: AbortSignal)` 必须把 signal 传入统一 API client；`SiteDnsTab.vue` 使用 `useAsyncState<DnsAccount[]>([])`，`accounts` 由 `accountsData` 派生，不得手工写入列表。非静默加载 `resetDataOnRun: true`，20 秒自动刷新使用静默模式保留旧快照；`throwOnError: false` 由页面渲染错误态。
- 页面必须覆盖 403、初始错误、初始加载、空账户和成功表格；错误态提供重试，403 态说明缺少 DNS 读取权限。保存/删除成功后的刷新使用静默模式，避免弹窗关闭后列表闪烁；保存中按钮禁用，防止重复提交。
- 自动化测试覆盖 API signal、状态机、五态、禁止手工列表赋值、GET 现状语义与 Secret 脱敏、POST 管理员/CSRF/处理器守卫和既有通用非管理员 POST 403。完整 `npm test` 387/387、契约 53/53、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-02b-test.log`、`/tmp/fnbox-d3-14-02b-build.log`。
- 本切片不改变 DNS 写接口、不执行真实 DNS 账户创建/删除、不调用 ACME 签发，也不代表证书/ACME/DNS 全链路完成；真实写操作仍需 plan、影响说明、确认词、执行、读回和审计。

## 55. D3.14-02c-1 站点设置密码访问只读状态契约

- 站点设置面板的密码访问读取复用 `POST /api/v1/sites/action`，动作名为 `access-get`；该路由整体保持 `admin: true`、`csrf: true`、`verifyCsrf(req, principal)`、`requireAdmin(principal)`，并由 `siteAction(action, input, principal.username)` 统一领域处理和审计。`access` 保存与 `access-clear` 关闭动作也走同一受控路由，前端必须保留确认弹窗，后端不得把写动作降级为普通用户可调用。
- `web/src/api/sites.ts` 的 `runSiteAction(action, payload, signal?)` 必须支持 AbortSignal，`fetchSiteAccess(file, signal?)` 必须把 signal 传入 `access-get` 请求。`SiteSettingsPanel.vue` 使用 `useAsyncState<SiteAccessStatus>(null)`，`accessStatus`、`accessLoading`、`accessError` 均从状态机派生，不得手工写入 `accessStatus.value` 或 `accessLoading.value`。
- 访问控制子视图必须覆盖 403、初始错误、初始加载、无状态空态和成功表单；错误态提供重试，403 态说明缺少管理员读取权限。保存或关闭成功后使用静默刷新，保留旧状态直到新快照返回；保存中 `accessSaving` 禁用按钮，防止重复提交。
- 保存 Basic Auth 当时调用 `saveSiteAccess(file, username, password)`，关闭访问控制当时调用 `clearSiteAccess(file)`；D3.14-03b-2 起两个 API 均支持 `confirm`/AbortSignal，保存和关闭必须携带 `APPLY`。前端确认文案必须说明会写入 Basic Auth、执行语法检查与 reload，或移除引用和密码文件但不删除站点配置。本切片只做状态收敛，不执行真实站点写。
- 自动化测试覆盖 API signal、页面状态机、五态、禁止手工状态赋值、保存/关闭确认与受控 API、`/sites/action` 管理员/CSRF/处理器守卫和 `access-get` 白名单。完整 `npm test` 388/388、契约 54/54、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-02c-test.log`、`/tmp/fnbox-d3-14-02c-build.log`。
- 本切片不代表站点设置面板完成：主配置、日志、备份恢复、HTTPS/证书、负载均衡、PHP、重定向等子视图仍需分别收敛；真实 Basic Auth 写入、reload、密码文件变更和 NAS 真机验证必须等待明确批准。

## 56. D3.14-02c-2 站点设置备份恢复只读状态与写守卫契约

- `GET /api/v1/sites/backups` 当前保持登录可读，处理器调用 `listSiteBackups(file)` 返回备份元数据；`POST /api/v1/sites/backups` 保持 `admin: true`、`csrf: true`、`verifyCsrf(req, principal)`、`requireAdmin(principal)`，并按 `action=backup|restore` 分别调用 `backupSite(file, username)` 或 `restoreSiteBackup(id, username, confirm)`，写操作经领域层审计；D3.14-03b-1 起 restore 必须携带 `confirm=APPLY`。
- `web/src/api/sites.ts` 的 `fetchSiteBackups(file?, signal?)` 必须支持 AbortSignal；`SiteSettingsPanel.vue` 使用 `useAsyncState<SiteBackup[]>([])`，`backupRows`、`backupLoading`、`backupError` 均从状态机派生，不得手工写入列表或加载标志。非静默加载重置旧列表，备份成功后的静默刷新保留旧快照直到新列表返回。
- 备份恢复子视图必须覆盖 403、初始错误、初始加载、空备份和成功列表；错误态提供重试，403 态说明缺少备份读取权限。立即备份按钮在 `backupSaving` 期间禁用，恢复按钮在保存/恢复期间禁用，防止重复提交。
- 恢复备份必须保留前端确认，文案明确“覆盖当前站点配置、后端先语法检查、失败自动回滚”；恢复成功后重新加载站点配置并触发 `saved` 事件。本切片只收敛列表状态和复核既有写守卫，不执行真实备份/恢复、不改变回滚策略。
- 自动化测试覆盖 API signal、页面状态机、五态、禁止手工状态赋值、备份/恢复确认与受控 API、GET 现状语义、POST 管理员/CSRF/处理器守卫；既有集成测试覆盖 POST 缺 CSRF/非管理员 403，并新增普通用户 GET 200 且数组响应断言。完整 `npm test` 389/389、契约 55/55、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-02c2-test.log`、`/tmp/fnbox-d3-14-02c2-build.log`。
- 本切片不代表站点设置面板或站点接管域完成：备份文件权限、恢复后配置读回、语法检查/回滚证据、NAS 真机恢复和 390px 巡检仍为 UNVERIFIED；真实恢复写操作必须等待明确批准。

## 57. D3.14-02c-3 站点设置面板日志只读状态与清空守卫契约

- 站点设置面板内嵌日志读取复用 `GET /api/v1/sites/logs`，API 签名为 `fetchSiteLogs(file, tail = 300, since?, signal?)`；面板调用时传 `undefined` 作为 since 并透传 AbortSignal。日志 GET 保持现有登录可读、Docker/OpenResty 能力探测和 503/412 诚实降级语义；日志清空复用 `POST /api/v1/sites/action` 的 `logs-clear` 动作，路由保持 `admin/csrf/verifyCsrf/requireAdmin/siteAction()` 守卫。
- `SiteSettingsPanel.vue` 使用 `useAsyncState<SiteLogsResponse>(null)`，`siteLogs`、`logsLoading`、`logsError` 均从状态机派生，不得手工写入 `siteLogs.value` 或 `logsLoading.value`。非静默加载重置旧快照，10 秒自动轮询和清空后刷新使用静默模式保留旧日志，避免轮询闪烁；`throwOnError: false` 由页面渲染错误态。
- 日志子视图必须覆盖 403、初始错误、初始加载、无日志状态、筛选后空结果和成功日志列表；错误态提供重试，403 态说明缺少日志读取权限。日志类型筛选、行数选择、实时追踪、复制、下载和清空动作保持原交互；清空必须保留危险确认，明确“截断容器内当前日志文件、不可恢复、建议先下载”。
- 自动化测试覆盖面板 API signal、状态机、五态、禁止手工状态赋值、清空确认与 `clearSiteLog()` 受控写 API、清空后静默刷新；D3.14-02 契约继续覆盖 `/sites/logs` 能力探测和 `/sites/changes` 管理员门禁。完整 `npm test` 390/390、契约 56/56、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-02c3-test.log`、`/tmp/fnbox-d3-14-02c3-build.log`。
- 本切片不执行真实日志截断、不改变日志保留策略，也不代表站点设置面板完成；主配置保存、HTTPS/证书、运行环境、NAS 真机日志权限和 390px 巡检仍需后续切片。

## 58. D3.14-02c-4 站点主配置、证书库与运行环境状态及写后读回契约

- 主配置读取复用 `GET /api/v1/sites/config?file=...`，API 签名为 `fetchSiteConfig(file: string, signal?: AbortSignal)`；证书库读取复用 `GET /api/v1/sites/certs`，签名为 `fetchCertBundle(signal?: AbortSignal)`；证书应用复用 `POST /api/v1/sites/batch-cert`，当前签名为 `batchApplyCert(files: string[], domain: string, confirm?: string, signal?: AbortSignal)`。运行环境读取继续使用 `fetchRuntimes(signal?)`。
- `SiteSettingsPanel.vue` 必须分别使用 `useAsyncState<SiteConfig>(null)`、`useAsyncState<ManagedCert[]>([])`、`useAsyncState<RuntimeInfo[]>([])`，不得手工写入 `loading/error/certs/phpRuntimes`。主配置覆盖 403、`FNBOX_CAPABILITY`/`FNBOX_PRECONDITION`、初始错误、初始加载和成功表单；证书库与 PHP 运行环境覆盖 403、初始错误、初始加载、空列表和成功列表，错误态提供重试，辅助数据失败不得清空已加载的主配置。
- 主配置保存仍走 `POST /api/v1/sites/action` 的 `save` 动作，路由保持 `admin: true`、`csrf: true`、`verifyCsrf()`、`requireAdmin()` 和 `siteAction()` 内 `audit(actor, 'sites.save')`；证书应用仍走 `POST /api/v1/sites/batch-cert`，路由保持 `admin/csrf/requireAdmin`，领域层写 `certs.batch-apply` 审计。该切片当时未新增确认词；D3.14-03a 已为 `sites.save` 与 `certs.batch-apply` 补齐 `APPLY` 守卫，通用 plan 执行器仍在 D3.14-03c。
- 保存成功后必须调用 `load(true)` 静默重新读取站点配置并以服务端内容回填 `content/original/enabled`；证书应用成功后同样调用 `load(true)` 读回配置和证书库。若写请求成功但读回失败，页面必须明确提示“写后读回失败，请刷新核对”，不得把读回失败伪装成完整成功。保存异常必须展示内联 `saveError`，证书应用异常继续 toast 且不改变旧配置快照。
- 自动化契约固定三个 API 的 signal 签名、三个状态机、五态组件、signal 透传、保存/证书应用后的 `await load(true)`、读回提示、禁止手工状态赋值，以及既有 admin/csrf/requireAdmin/审计守卫。完整 `npm test` 391/391、契约 57/57、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-02c4-test.log`、`/tmp/fnbox-d3-14-02c4-build.log`。
- 本切片不执行真实站点配置保存、证书替换、reload 或 PHP-FPM 写入；站点覆盖、ACME/DNS 密钥、私钥权限、回滚草稿、NAS 真机配置/证书/服务状态和 390px 巡检仍为 UNVERIFIED。

## 59. D3.14-03a 站点保存与证书应用 APPLY 确认词契约

- `POST /api/v1/sites/action` 的 `save` 动作必须在 `ensureContainer()` 和任何容器写操作前校验 `input.confirm === 'APPLY'`；缺失或错误返回 `FNBOX_PRECONDITION`（HTTP 412）。`POST /api/v1/sites/batch-cert` 必须在域名校验、证书元数据读取和站点写入前校验 `confirm === 'APPLY'`，缺失或错误同样返回 412。
- 内部领域调用必须显式透传 `APPLY`：`restoreSiteBackup()` 恢复配置、`defaultPagesSet()` 写入默认页面后保存站点配置、`applyToSite()` 替换证书路径并调用 `siteAction('save')`。这些调用属于服务端内部可信路径，不替代外部 HTTP 路由的管理员、CSRF 和确认词校验。
- 前端所有外部入口必须先展示影响说明并要求输入 `APPLY`：站点设置面板保存与证书应用、`SitesPage.vue` 旧站点编辑弹窗保存与证书应用、新建站点向导保存、`CertsPage.vue` 批量证书应用。请求体必须携带 `confirm: 'APPLY'`；取消确认不得进入提交态或发送写请求。
- 既有安全边界保持不变：两个路由仍为 `admin: true`、`csrf: true`、`verifyCsrf()`、`requireAdmin()`；`sites.save` 写 `sites.save` 审计，`certs.batch-apply` 写 `certs.batch-apply` 审计。保存和证书应用后的静默读回继续由 D3.14-02c-4 的 `load(true)` 状态链路承担。
- 自动化测试覆盖缺省/错误确认词返回 412、契约固定后端守卫、内部调用透传、四个前端入口确认框和请求体；完整 `npm test` 393/393、契约 58/58，typecheck/build 随 `npm test` 通过，日志 `/tmp/fnbox-d3-14-03a-test.log`。
- 本切片只补齐两个高频站点写动作的确认词守卫，不等于 D3.14-03 完成：备份恢复、Basic Auth、日志清空、运行环境生命周期、ACME/DNS、通用 plan/回滚草稿、真机写后读回和 390px 巡检仍需 D3.14-03b/03c 与 NAS 批准后的验收。

## 60. D3.14-03b-1 站点备份恢复 APPLY 确认词契约

- `POST /api/v1/sites/backups` 在 `action=restore` 时必须调用 `restoreSiteBackup(id, principal.username, String(b.confirm ?? ''))`；领域函数在读取备份文件、解析目标站点和调用内部 `siteAction('save')` 前校验 `confirm === 'APPLY'`，缺失或错误返回 `FNBOX_PRECONDITION`（HTTP 412）。`action=backup` 仍为非覆盖式备份创建，保持管理员/CSRF/审计，不要求 APPLY。
- 前端 API 签名为 `restoreSiteBackup(id: string, confirm?: string, signal?: AbortSignal)`，请求体为 `{ action: 'restore', id, confirm }`。`SiteSettingsPanel.vue` 与 `SitesPage.vue` 的恢复入口必须使用危险确认框、`requireConfirmWord: true`、`confirmWord: 'APPLY'`，影响说明至少包含备份文件名、目标站点、覆盖配置、`nginx -t`/reload、失败回滚和审计。
- 恢复成功后继续复用既有写后读回：面板调用 `load(true)` 并触发 `saved`，旧站点弹窗关闭备份抽屉并刷新站点列表；恢复失败展示 toast，不把失败伪装成成功。后端 `sites.restore` 审计与内部 `sites.save` 审计保持不变。
- 自动化测试覆盖缺省/错误确认词返回 412、领域函数签名与前置校验、路由透传、API 请求体、两个前端入口的确认词和 `APPLY` 调用；完整 `npm test` 395/395、契约 59/59，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b1-test.log`。
- 本切片不执行真实备份恢复，也不代表备份恢复域完成：恢复前自动快照、备份文件权限、回滚草稿、恢复后配置/服务状态读回、NAS 真机恢复和 390px 巡检仍为 UNVERIFIED。

## 61. D3.14-03b-2 站点 Basic Auth 保存与关闭 APPLY 确认词契约

- `POST /api/v1/sites/action` 的 `access` 保存动作必须在 `ensureContainer()`、用户名/密码校验和容器脚本执行前校验 `input.confirm === 'APPLY'`；`access-clear` 关闭动作同样必须在容器操作前校验 `APPLY`。缺失或错误返回 `FNBOX_PRECONDITION`（HTTP 412），不得进入 Basic Auth 密码文件、include 配置、`nginx -t` 或 reload 流程。
- 前端 API 签名为 `saveSiteAccess(file, username, password, confirm?, signal?)` 与 `clearSiteAccess(file, confirm?, signal?)`；保存请求体包含 `{ file, username, password, confirm }`，关闭请求体包含 `{ file, confirm }`，`clearSiteAccess()` 缺省仍发送 `APPLY` 以兼容既有调用。
- `SiteSettingsPanel.vue` 与 `SitesPage.vue` 的保存/关闭入口必须使用危险确认框、`requireConfirmWord: true`、`confirmWord: 'APPLY'`。保存影响说明至少包含目标站点、用户名、密码文件/include 写入、语法检查/reload、密码不回显和审计范围；关闭影响说明至少包含目标站点、移除 include/密码文件、reload、匿名访问风险和站点配置不删除。
- 既有管理员、CSRF、`requireAdmin()`、`sites.access`/`sites.access-clear` 审计和保存/关闭后的静默读回保持不变；本切片不改变 Basic Auth 密码哈希、文件权限或回滚脚本语义。
- 自动化测试覆盖保存/关闭缺省与错误确认词返回 412、领域前置守卫、API 签名和请求体、两个前端入口的确认词与 `APPLY` 调用；完整 `npm test` 397/397、契约 60/60，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b2-test.log`。
- 本切片不执行真实 Basic Auth 写入或关闭；密码文件权限、容器内 htpasswd 格式、reload 后鉴权读回、NAS 真机验收和 390px 巡检仍为 UNVERIFIED。

## 62. D3.14-03b-3 站点日志清空 APPLY 确认词契约

- `POST /api/v1/sites/action` 的 `logs-clear` 动作必须在 `ensureContainer()` 和日志截断脚本前校验 `input.confirm === 'APPLY'`；缺失或错误返回 `FNBOX_PRECONDITION`（HTTP 412）。该后端守卫在 D3.14-03b-3 前已存在，本切片补齐前端显式确认和 API 签名。
- 前端 API 签名为 `clearSiteLog(file: string, logPath: string, confirm?: string, signal?: AbortSignal)`，请求体为 `{ action: 'logs-clear', file, logPath, confirm }`；`confirm` 缺省时发送 `APPLY`，并支持 AbortSignal。
- `SiteSettingsPanel.vue` 的日志清空入口必须使用危险确认框、`requireConfirmWord: true`、`confirmWord: 'APPLY'`，影响说明至少包含目标站点、日志文件路径、截断不可恢复、建议先下载和审计提示。清空成功后必须调用 `loadLogs(true)` 静默读回日志列表，失败展示 toast，不把请求成功等同于日志内容已验证。
- 既有管理员、CSRF、`requireAdmin()`、`sites.logs-clear` 审计和容器内日志路径白名单保持不变；本切片不改变日志保留策略，也不执行真实截断。
- 自动化测试覆盖缺省/错误确认词返回 412、API 签名/请求体、面板确认框、`APPLY` 调用和清空后静默读回；完整 `npm test` 399/399、契约 61/61，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b3-test.log`。
- 本切片不代表日志域完成：容器内日志文件权限、截断后文件句柄/服务状态、NAS 真机日志读回、下载审计和 390px 巡检仍为 UNVERIFIED。

## 63. D3.14-03b-4a 站点运行环境写动作 APPLY 确认词契约

- `POST /api/v1/sites/runtime` 的 `create` 动作必须在镜像检查、拉取、容器创建和启动前校验 `confirm === 'APPLY'`；缺失或错误返回 `FNBOX_PRECONDITION`（HTTP 412）。
- 同一路由的 `start`、`stop`、`restart`、`delete`、`ext`、`cache` 动作必须在 `listRuntimes()`、容器查询和任何 Docker/容器 exec 写操作前校验 `confirm === 'APPLY'`；`logs` 为只读动作，不要求确认词。
- 领域签名为 `runtimeAction(action: string, id: string, actor: string, extra: { extension?: string; source?: string; confirm?: string } = {})` 与 `createRuntime(input, actor: string, confirm?: string)`；路由必须把请求体 `b.confirm` 透传到领域层。
- 前端 API 签名为 `runRuntimeAction(action, id, payload = {}, signal?: AbortSignal)` 和 `createRuntime(payload, confirm?: string, signal?: AbortSignal)`；创建请求体为 `{ action: 'create', ...payload, confirm }`，生命周期/扩展/缓存请求体必须包含 `confirm: 'APPLY'`。
- `SiteExtrasTab.vue` 的创建、启动、停止、重启、删除、PHP 扩展安装和构建缓存清理入口必须使用危险确认框、`requireConfirmWord: true`、`confirmWord: 'APPLY'`；影响说明至少包含运行环境名称、容器 ID、镜像/扩展名或缓存路径、服务中断/数据丢失/编译风险和审计提示。成功后必须刷新运行环境列表，失败展示 toast，不把请求成功等同于容器状态已读回。
- 既有管理员、CSRF、`requireAdmin()`、`sites.runtime.*` 审计和 Docker 适配器错误处理保持不变；本切片不执行真实容器创建、启停、删除、扩展安装或缓存清理。
- 自动化测试覆盖创建与停止的缺省/错误确认词 412、后端守卫位置、路由透传、API 签名/请求体、前端确认框和 `APPLY` 调用；契约 62/62，完整 `npm test` 401/401，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b4-test.log`。
- 本切片不代表运行环境域完成：容器状态写后读回、镜像拉取结果、扩展编译结果、缓存释放量、删除后容器/卷残留、NAS 真机 Docker 权限和 390px 巡检仍为 UNVERIFIED；模板保存/删除的确认词与回滚草稿由 D3.14-03b-4b 继续。

## 64. D3.14-03b-4b 站点模板保存/删除 APPLY 确认词契约

- `POST /api/v1/sites/templates` 的 `save` 动作必须在模板名称校验、文件解析和 `site-templates.json` 写入前校验 `confirm === 'APPLY'`；缺失或错误返回 `FNBOX_PRECONDITION`（HTTP 412）。
- 同一路由的 `delete` 动作必须在内置模板判断和模板列表读取/删除前校验 `confirm === 'APPLY'`；缺失或错误返回 412，内置模板仍由既有 `FNBOX_FORBIDDEN` 规则保护。
- 领域签名为 `saveSiteTemplate(input, actor: string, confirm?: string)` 与 `deleteSiteTemplate(id: string, actor: string, confirm?: string)`；路由必须把请求体 `b.confirm` 透传到领域层。
- 前端 API 签名为 `saveSiteTemplate(payload, confirm?: string, signal?: AbortSignal)` 和 `deleteSiteTemplate(id: string, confirm?: string, signal?: AbortSignal)`；保存请求体为 `{ action: 'save', ...payload, confirm }`，删除请求体为 `{ action: 'delete', id, confirm }`。
- `SiteExtrasTab.vue` 的模板保存与删除入口必须使用危险确认框、`requireConfirmWord: true`、`confirmWord: 'APPLY'`；保存影响说明至少包含模板名称、类型、新建/覆盖语义、已创建站点不受自动修改和审计提示，删除影响说明至少包含模板名称、模板 ID、不可恢复、已创建站点不受影响和审计提示。成功后必须刷新模板列表。
- 既有管理员、CSRF、`requireAdmin()`、`sites.template.save/delete` 审计和本地 JSON 存储错误处理保持不变；本切片不执行真实模板写入或删除。
- 自动化测试覆盖保存/删除的缺省/错误确认词 412、后端守卫位置、路由透传、API 签名/请求体、前端确认框和 `APPLY` 调用；契约 63/63，完整 `npm test` 403/403，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b4b-test.log`。
- 本切片不代表模板域完成：模板文件备份/回滚草稿、导入导出、模板变量渲染、模板与站点配置的写后读回、NAS 真机文件权限和 390px 巡检仍为 UNVERIFIED；统一 plan 执行器迁移由 D3.14-03c 继续。

## 65. D3.14-03b-4c 站点启停与批量动作 APPLY 确认词契约

- `POST /api/v1/sites/action` 的 `enable` 与 `disable` 动作必须在 `ensureContainer()`、配置文件移动和 `orx -t/reload` 前校验 `input.confirm === 'APPLY'`；缺失或错误返回 `FNBOX_PRECONDITION`（HTTP 412）。
- `POST /api/v1/sites/batch` 的 `enable`、`disable`、`delete` 动作必须在 `ensureContainer()`、批量文件移动和容器脚本执行前校验 `confirm === 'APPLY'`；缺失或错误返回 412。
- 领域签名为 `siteAction(action, input, actor)`（`input.confirm` 承载确认词）与 `siteBatch(action, files, actor, confirm?)`；路由必须把请求体 `b.confirm` 透传到批量领域函数，`/sites/action` 原有 `input.confirm` 映射保持不变。
- 前端 API 签名为 `runSiteBatch(action, files, confirm?, signal?)`，请求体为 `{ action, files, confirm }`；`runSiteAction()` 继续通过 payload 发送 `confirm`。
- `SitesPage.vue` 的单站点启用/停用入口必须使用危险确认框、`requireConfirmWord: true`、`confirmWord: 'APPLY'`，影响说明至少包含目标站点、配置文件、启用/停用后的 `.conf/.conf.disabled` 与 reload/回滚语义、审计提示；批量启用/停用/删除入口必须列出目标配置文件、批量语法检查/reload/回滚或 `.trash` 语义和审计提示。成功后必须刷新站点列表。
- 既有管理员、CSRF、`requireAdmin()`、`sites.enable/disable` 与 `sites.batch.*` 审计保持不变；单站点删除仍使用既有 `DELETE` 确认词和回收站语义，本切片不改变该契约。
- 自动化测试覆盖单站点 enable/disable 与批量动作的缺省/错误确认词 412、后端守卫位置、路由透传、API 签名/请求体和前端 `APPLY` 调用；契约 64/64，完整 `npm test` 405/405，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b4c-test.log`。
- 本切片不代表站点生命周期域完成：写后配置状态、reload 结果、批量回滚、`.trash` 残留、NAS 真机 OpenResty 状态和 390px 巡检仍为 UNVERIFIED；DNS/ACME 账户写动作由 D3.14-03b-4d 继续。

## 66. D3.14-03b-4d-1 DNS 账户写动作 APPLY 确认词契约

- `POST /api/v1/sites/dns` 的 `create`、`update`、`delete` 动作必须在读取 DNS 记录、解密/密封凭据或写入 `site-dns.json` 前校验 `confirm === 'APPLY'`；缺失或错误返回 `FNBOX_PRECONDITION`（HTTP 412）。
- 领域签名为 `dnsSave(input: { action?, id?, name?, zone?, accessKeyId?, accessKeySecret?, enabled?, confirm? }, actor: string)`；路由必须把请求体 `b.confirm` 放入 `input.confirm`。
- 前端 API 签名为 `saveDnsAccount(payload: Record<string, unknown>, confirm?: string, signal?: AbortSignal)`，请求体为 `{ ...payload, confirm }`。
- `SiteDnsTab.vue` 与 `CertsPage.vue` 的 DNS 创建、更新和删除入口必须使用危险确认框、`requireConfirmWord: true`、`confirmWord: 'APPLY'`；保存影响说明至少包含账户名称、DNS 区域、AccessKey 密封/替换、ACME DNS-01 用途和审计提示，删除影响说明至少包含账户名称、区域、ACME 签发影响、已签发证书不受影响和审计提示。成功后必须刷新 DNS 列表。
- 既有管理员、CSRF、`requireAdmin()`、`dns.create/update/delete` 审计、密钥密封存储和列表脱敏保持不变；本切片不执行真实 DNS 凭据写入或删除。
- 自动化测试覆盖 DNS 保存/删除的缺省/错误确认词 412、后端守卫、路由透传、API 签名/请求体、两个前端入口和 `APPLY` 调用；契约 65/65，完整 `npm test` 407/407，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b4d1-test.log`。
- 本切片不代表 DNS/ACME 域完成：DNS 服务商 API 验证、凭据轮换、ACME DNS-01 签发、密钥权限、写后读回和 390px 巡检仍为 UNVERIFIED；ACME 账户写动作由 D3.14-03b-4d-2 继续。

## 67. D3.14-03b-4d-2 ACME 账户写动作 APPLY 确认词契约

- `POST /api/v1/sites/acme-account` 的 `create`、`update`、`delete` 动作必须在 ACME 网络注册/账户文件写入、CA 邮箱更新或本地账户私钥删除前校验 `confirm === 'APPLY'`；缺失或错误返回 `FNBOX_PRECONDITION`（HTTP 412）。
- 领域签名为 `createAcmeAccount(input: { email?, ca?, force?, confirm? }, actor: string)`、`updateAcmeAccountEmail(email: string, actor: string, confirm?: string)`、`deleteAcmeAccount(actor: string, confirm?: string)`；路由必须把请求体 `b.confirm` 透传到三个领域函数。
- 前端 API 签名为 `saveAcmeAccount(payload: { action: 'create' | 'update' | 'delete'; email?; ca?; force? }, confirm?: string, signal?: AbortSignal)`，请求体为 `{ ...payload, confirm }`。
- `CertsPage.vue` 的 ACME 创建/覆盖重建、邮箱更新和本地删除入口必须使用危险确认框、`requireConfirmWord: true`、`confirmWord: 'APPLY'`；创建影响说明至少包含 CA、联系邮箱、私钥/KID 替换和审计，更新影响说明至少包含新邮箱、CA 联系信息更新和审计，删除影响说明至少包含本地账户/KID/私钥删除、不删除已签发证书和审计。成功后必须重新读取 ACME 状态。
- 既有管理员、CSRF、`requireAdmin()`、`certs.acme-account.create/update-email/delete` 审计、ACME 私钥本地存储和状态脱敏保持不变；本切片不执行真实 ACME 注册、邮箱更新或账户删除。
- 自动化测试覆盖 ACME 创建/更新/删除的缺省/错误确认词 412、后端守卫、路由透传、API 签名/请求体、前端三个入口和 `APPLY` 调用；契约 66/66，完整 `npm test` 409/409，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b4d2-test.log`。
- 本切片不代表 ACME 证书域完成：ACME CA 连通性、账户恢复、证书签发/续签、DNS-01、私钥权限、写后读回和 390px 巡检仍为 UNVERIFIED；统一 plan/回滚执行器由 D3.14-03c 继续。

## 68. D3.14-03c-1 站点 DNS 删除统一计划执行器契约

- 新增计划动作 `sites.dns.delete`，风险等级为 `red`、`implemented=true`；`POST /api/v1/plans` 可创建计划，`POST /api/v1/plans/:id/apply` 必须继续执行红级 `APPLY` 确认词、管理员和 CSRF 门禁。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：影响必须包含本地 DNS 账户/密封凭据删除、不删除已签发证书、后续 DNS-01 需重新配置和审计；回滚说明必须诚实声明密封凭据删除后无自动回滚，需重新创建账户。
- 统一执行器注册在 `src/domain/plan-executors.ts`，动作 ID 为 `sites.dns.delete`，执行时复用 `dnsSave({ action: 'delete', id, confirm: 'APPLY' }, actor)`，不得绕过 DNS 领域守卫、`dns.delete` 审计和不存在账户的 `FNBOX_NOT_FOUND` 错误。
- 注册执行器失败时，`applyPlan()` 必须把计划置为 `failed`、写入 `error.code/message` 并持久化，不得伪装成 `applied`；成功后仍由统一计划尾部写 `plan.apply` 审计和变更账本。
- `GET /api/v1/plans/:id/verify` 对 `sites.dns.delete` 执行写后读回：通过 `dnsAccounts()` 确认目标 ID 已不存在；读回失败不得返回成功核验。
- 本切片只迁移 DNS 删除这一个站点写动作到统一计划链路；既有 `POST /api/v1/sites/dns` 直写入口继续保留，前端尚未切换到计划中心，不能宣称站点写域已全部迁入 plan。
- 自动化测试覆盖计划创建元数据、缺省/错误 `APPLY` 412、不存在账户执行返回 404、计划失败状态、执行器注册/领域委托和读回契约；契约 67/67，完整 `npm test` 412/412，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c1-test.log`。

## 69. D3.14-03c-2 站点证书删除统一计划执行器契约

- 新增计划动作 `sites.cert.delete`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：影响必须包含证书库与 OpenResty 容器证书目录移入回收站、被站点引用时默认拒绝、强制删除前需切换证书和审计；回滚说明必须说明证书可从回收站恢复或重新上传/签发，未切换引用时不得强制删除。
- 统一执行器注册在 `src/domain/plan-executors.ts`，动作 ID 为 `sites.cert.delete`，执行时复用 `certDelete({ domain, force, confirm: 'DELETE' }, actor)`；计划层 `APPLY` 与证书领域层 `DELETE` 双重确认词均不可省略，不得绕过证书引用检查、容器回收站移动和 `certs.delete` 审计。
- 注册执行器失败时计划进入 `failed` 并持久化错误；成功后由统一计划尾部写 `plan.apply` 审计和变更账本。`GET /api/v1/plans/:id/verify` 对 `sites.cert.delete` 通过 `managedCertificates()` 做证书库删除读回。
- 本切片只迁移证书删除动作；证书上传、自签、ACME 签发、批量应用和前端计划中心切换仍未完成，不能宣称证书生命周期已全部 plan 化。
- 自动化测试覆盖计划创建元数据、缺省/错误 `APPLY` 412、不存在证书执行返回 404、计划失败状态、执行器注册/领域委托和读回契约；契约 68/68，完整 `npm test` 415/415，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c2-test.log`。

## 70. D3.14-03c-3 站点自签证书统一计划执行器契约

- 新增计划动作 `sites.cert.selfsign`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：影响必须包含 OpenResty 容器内 EC P-256 自签证书/私钥生成、可选站点配置替换与 reload、自签证书不被公共 CA 信任和审计；回滚说明必须说明可通过证书删除计划移入回收站，若已应用站点需先切换证书并 reload。
- 统一执行器注册在 `src/domain/plan-executors.ts`，动作 ID 为 `sites.cert.selfsign`，执行时复用 `certSelfSign({ domain, altNames, days, site }, actor)`，不得绕过 OpenResty 容器、openssl 生成、证书库写入、站点应用和 `certs.selfsign` 审计。
- 注册执行器失败时计划进入 `failed` 并持久化错误；成功后由统一计划尾部写 `plan.apply` 审计和变更账本。`GET /api/v1/plans/:id/verify` 对 `sites.cert.selfsign` 通过 `managedCertificates()` 做证书库入库读回。
- 证书上传动作暂不迁入统一 plan：当前 `Plan.params` 会持久化到 `plans.json`，直接放入证书链/私钥 PEM 会造成密钥落盘风险；必须先实现计划参数密钥密封/脱敏与执行时解密。ACME 签发还依赖 DNS 账户和长时间网络流程，需单独切片。
- 自动化测试覆盖计划创建元数据、缺省/错误 `APPLY` 412、无 OpenResty 时执行失败留痕、执行器注册/领域委托和读回契约；契约 69/69，完整 `npm test` 418/418，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c3-test.log`。

## 71. D3.14-03c-4 计划参数密钥密封与 API 脱敏契约

- 新增 `src/core/plan-secrets.ts`，对计划参数中的 `cert`、`key`、`privateKey`、`apiKey`、`accessKey`、`secretKey`、`token`、`password`、`webhookUrl`、`authorization`、`cookie` 等敏感字段递归识别；非敏感字段（如 `domain`、`days`、`site`、`force`）保持明文。
- 计划创建时 `params` 与 `diff.params` 均通过 `sealPlanParams()` 转为 AES-256-GCM 密封标记 `{ __fnboxPlanSecret: true, alg: 'aes-256-gcm', value: 'v1:...' }`；`persist()` 落盘前再次密封，防止执行期内存解密后把私钥/令牌写回 `plans.json`。
- 计划执行时 `applyPlan()` 在内存调用 `openPlanParams()` 解密，注册执行器和既有计划分支继续使用原参数语义；执行成功/失败的 `persist()` 均只写密封副本。
- 计划创建、取消、执行、列表和单计划 GET 均通过 `publicPlan()`/`redactPlanParams()` 返回 `{ __fnboxPlanSecretRedacted: true, alg: 'aes-256-gcm' }`，API 响应不得包含 PEM、令牌或密文本体。
- 密封密钥复用 `src/core/secrets.ts` 的 `secrets.key`（AES-256-GCM，应用数据目录 0600）；密钥文件丢失会导致历史密封计划参数不可解密，需重新填写敏感参数，不能伪造恢复。
- 自动化测试覆盖敏感字段识别、密封/解密/脱敏、数组与嵌套对象、HTTP 创建/GET 不泄漏、`plans.json` 落盘为 `v1:` 密文；契约 70/70，完整 `npm test` 423/423，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c4-test.log`。

## 72. D3.14-03c-5 站点证书上传统一计划执行器契约

- 新增计划动作 `sites.cert.upload`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：影响必须包含证书链/私钥 PEM 临时传入 OpenResty 容器、域名/SAN/密钥匹配校验、安装到容器证书目录、写入 FnBox 证书库、可选站点应用与 reload、计划参数密封和审计；回滚说明必须说明可通过证书删除计划移入回收站，若已应用站点需先切换证书并 reload，上传前应保留原证书备份。
- 统一执行器注册在 `src/domain/plan-executors.ts`，动作 ID 为 `sites.cert.upload`，执行时复用 `certUpload({ domain, altNames, cert, key, site, source: 'upload' }, actor)`；计划层 `APPLY` 与领域层 PEM/容器/域名/SAN/密钥匹配校验不可绕过，不得跳过 `certs.upload` 审计。
- 注册执行器失败时计划进入 `failed` 并持久化错误；成功后由统一计划尾部写 `plan.apply` 审计和变更账本。`GET /api/v1/plans/:id/verify` 对 `sites.cert.upload` 通过 `managedCertificates()` 做证书库入库读回。
- 本切片只迁移证书上传动作；ACME 签发、批量应用、统一回滚草稿和前端计划中心切换仍未完成，不能宣称证书生命周期已全部 plan 化。
- 自动化测试覆盖计划创建元数据、缺省/错误 `APPLY` 412、非法 PEM 返回 400、计划 failed 读回、执行器注册/领域委托和读回契约；契约 71/71，完整 `npm test` 426/426，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c5-test.log`。

## 73. D3.14-03c-6 ACME 账户删除统一计划执行器契约

- 新增计划动作 `sites.acme-account.delete`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：影响必须包含删除本地 ACME 账户配置/KID/账户私钥、不删除已签发证书、不向 CA 注销账户、后续 DNS-01 签发需重建账户和审计；回滚说明必须说明本地账户私钥删除后无自动回滚，需重新注册。
- 统一执行器注册在 `src/domain/plan-executors.ts`，动作 ID 为 `sites.acme-account.delete`，执行时复用 `deleteAcmeAccount(actor, 'APPLY')`；计划层 `APPLY` 与 ACME 领域层 `APPLY` 形成双重确认，不得绕过本地文件删除和 `certs.acme-account.delete` 审计。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 对 `sites.acme-account.delete` 通过 `acmeAccountStatus()` 确认本地账户不存在。
- 本切片只迁移 ACME 账户本地删除；ACME 账户创建/邮箱更新、证书签发、批量应用、统一回滚草稿和前端计划中心切换仍未完成，不能宣称 ACME 生命周期已全部 plan 化。
- 自动化测试覆盖计划创建元数据、缺省/错误 `APPLY` 412、正确执行 applied、核验读回、执行器注册/领域委托和契约；契约 72/72，完整 `npm test` 429/429，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c6-test.log`。

## 74. D3.14-03c-7 DNS 账户保存统一计划执行器契约

- 新增计划动作 `sites.dns.save`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：影响必须包含本地 DNS 账户库创建/更新、AccessKey Secret 密封存储、ACME DNS-01 用途、错误凭据导致签发/续期失败和审计；回滚说明必须说明更新覆盖旧密封凭据且无自动旧值回滚，需重新填写原 AccessKey 或走 DNS 删除计划。
- 统一执行器注册在 `src/domain/plan-executors.ts`，动作 ID 为 `sites.dns.save`，执行时复用 `dnsSave({ action, id, name, zone, accessKeyId, accessKeySecret, enabled, confirm: 'APPLY' }, actor)`；计划层 `APPLY` 与 DNS 领域层 `APPLY` 双重确认不可绕过，不得跳过名称/区域/凭据校验和 `dns.create`/`dns.update` 审计。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 对 `sites.dns.save` 通过 `dnsAccounts()` 确认返回账户 ID 存在。
- 本切片只迁移 DNS 账户创建/更新保存；DNS 删除已在 c-1 接入，ACME 签发、ACME 账户创建/邮箱更新、批量应用、统一回滚草稿和前端计划中心切换仍未完成。
- 自动化测试覆盖计划创建元数据、密钥参数 API 脱敏、缺省/错误 `APPLY` 412、合法保存 applied 与 verify、非法区域 400/failed、执行器注册/领域委托和契约；契约 73/73，完整 `npm test` 432/432，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c7-test.log`。

## 75. D3.14-03c-8 站点模板删除统一计划执行器契约

- 新增计划动作 `sites.template.delete`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：影响必须包含删除自定义站点模板、内置模板受保护、已使用模板创建的站点不会自动删除和审计；回滚说明必须说明自定义模板删除后无自动回滚，可重新保存模板内容，已创建站点不受影响。
- 统一执行器注册在 `src/domain/plan-executors.ts`，动作 ID 为 `sites.template.delete`，执行时复用 `deleteSiteTemplate(id, actor, 'APPLY')`；计划层 `APPLY` 与模板领域层 `APPLY` 双重确认不可绕过，不得跳过内置模板 `FNBOX_FORBIDDEN` 保护和 `sites.template.delete` 审计。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 对 `sites.template.delete` 通过 `listSiteTemplates()` 确认目标模板不存在。
- 本切片只迁移模板删除；模板保存、运行环境生命周期、站点覆盖/备份恢复、ACME 签发、批量应用、统一回滚草稿和前端计划中心切换仍未完成。
- 自动化测试覆盖计划创建元数据、缺省/错误 `APPLY` 412、内置模板 403/failed 读回、执行器注册/领域委托和契约；契约 74/74，完整 `npm test` 435/435，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c8-test.log`。

## 76. D3.14-03c-9 站点模板保存统一计划执行器契约

- 新增计划动作 `sites.template.save`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：影响必须包含创建或覆盖自定义模板、覆盖同 ID 模板会替换原模板内容、已使用旧模板创建的站点不会自动改写、审计和大小校验；回滚说明必须说明计划层不自动保存旧模板快照，已创建站点不受模板更新影响。
- 统一执行器注册在 `src/domain/plan-executors.ts`，动作 ID 为 `sites.template.save`，执行时复用 `saveSiteTemplate(input, actor, 'APPLY')`；计划层 `APPLY` 与模板领域层 `APPLY` 双重确认不可绕过，不得跳过名称/配置/文件大小校验和 `sites.template.save` 审计。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 对 `sites.template.save` 通过 `listSiteTemplates()` 确认目标模板 ID 与名称已落库。
- 本切片只迁移模板保存；模板保存的旧版本自动快照、运行环境生命周期、站点覆盖/备份恢复、ACME 签发、批量应用、统一回滚草稿和前端计划中心切换仍未完成。
- 自动化测试覆盖计划创建元数据、缺省/错误 `APPLY` 412、合法保存 applied/verify、空名称 400/failed、执行器注册/领域委托和契约；契约 75/75，完整 `npm test` 438/438，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c9-test.log`。

## 77. D3.14-03c-10 站点运行环境创建统一计划执行器契约

- 新增计划动作 `sites.runtime.create`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：影响必须包含 Docker 镜像拉取/容器创建启动、端口绑定、重启策略、资源限制、环境变量密钥密封、审计和运行环境列表读回；回滚说明必须说明创建计划不提供自动销毁回滚，失败容器需走运行环境删除流程，已拉取镜像不会自动删除。
- 统一执行器注册在 `src/domain/plan-executors.ts`，动作 ID 为 `sites.runtime.create`，执行时复用 `createRuntime(input, actor, 'APPLY')`；计划层 `APPLY` 与运行环境领域层 `APPLY` 双重确认不可绕过，不得跳过类型、镜像、端口、资源和 Docker 能力校验。
- `env` 与 `environment` 字段纳入计划参数 AES-256-GCM 密封；创建计划 API 只返回脱敏标记，执行期在内存解密并传给 Docker 创建逻辑。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 对 `sites.runtime.create` 通过 `listRuntimes()` 确认容器 ID 出现在运行环境列表。
- 本切片只迁移运行环境创建；运行环境 start/stop/restart/delete/ext/cache、站点覆盖/备份恢复、ACME 签发、批量应用、统一回滚草稿和前端计划中心切换仍未完成。
- 自动化测试覆盖计划创建元数据、env API 脱敏、缺省/错误 `APPLY` 412、非法类型 400/failed、执行器注册/领域委托、密封单元和契约；契约 76/76，完整 `npm test` 441/441，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c10-test.log`。

## 78. D3.14-03c-11 站点运行环境生命周期统一计划执行器契约

- 新增计划动作 `sites.runtime.action`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 计划参数必须包含 `action` 与运行环境 `id`；执行器只允许 `start`、`stop`、`restart`、`delete`、`ext`、`cache` 六个写动作，`logs` 等只读动作不得进入该计划执行器。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 按动作生成：启停/重启说明服务中断与恢复，删除说明容器和未持久化文件丢失、数据卷不自动删除，扩展说明容器文件系统修改和重建丢失，缓存说明仅清理 `/tmp` 构建缓存；回滚说明必须区分可逆生命周期动作、删除、扩展和缓存清理。
- 统一执行器注册在 `src/domain/plan-executors.ts`，动作 ID 为 `sites.runtime.action`，执行时复用 `runtimeAction(action, id, actor, { extension, source, confirm: 'APPLY' })`；计划层 `APPLY` 与运行环境领域层 `APPLY` 双重确认不可绕过，白名单外动作在执行器层返回 `FNBOX_BAD_REQUEST`。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 对 `delete` 通过 `listRuntimes()` 确认容器不存在，对 `stop` 确认容器仍存在且状态为 `exited`，对其他动作确认容器仍存在。
- 本切片只迁移运行环境生命周期动作；站点覆盖/备份恢复、ACME 签发、ACME 账户创建/邮箱更新、批量应用、统一回滚草稿和前端计划中心切换仍未完成。本地测试不连接真实 Docker，成功路径、容器状态和扩展/缓存读回仍需 NAS 真机验收。
- 自动化测试覆盖计划创建元数据、动作影响/回滚说明、缺省/错误 `APPLY` 412、非法动作 400/failed、执行器注册/白名单/领域委托和契约；契约 77/77，完整 `npm test` 444/444，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c11-test.log`。

## 79. D3.14-03c-12 站点 Basic Auth 保存/关闭统一计划执行器契约

- 新增计划动作 `sites.auth.save` 与 `sites.auth.clear`，风险等级均为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- `sites.auth.save` 参数必须包含站点配置文件 `file`、`username` 和 `password`；密码字段由计划参数 AES-256-GCM 密封，创建/列表/详情 API 只返回脱敏标记，执行期在内存解密。
- `sites.auth.clear` 参数必须包含站点配置文件 `file`；执行器复用 `siteAction('access-clear', { file, confirm: 'APPLY' }, actor)`，保存动作复用 `siteAction('access', { file, username, password, confirm: 'APPLY' }, actor)`。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：保存说明 Basic Auth 配置、APR1 哈希、语法检查/reload、密码密封和失败自动回滚；关闭说明移除 include/认证配置/用户文件、reload 和失败自动回滚；回滚说明必须区分配置自动恢复与认证用户文件/已关闭状态需重新设置。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 通过 `siteAction('access-get', { file }, plan.actor)` 读回：保存要求 `enabled=true` 且用户列表包含 `username`，关闭要求 `enabled=false`。
- 本切片只迁移 Basic Auth 保存/关闭；站点覆盖/备份恢复、ACME 签发、ACME 账户创建/邮箱更新、批量应用、统一回滚草稿和前端计划中心切换仍未完成。本地测试不连接真实 OpenResty，成功路径、reload 和认证文件读回仍需 NAS 真机验收。
- 自动化测试覆盖计划创建元数据、密码脱敏、缺省/错误 `APPLY` 412、缺少文件 400/failed、执行器注册/领域委托和契约；契约 78/78，完整 `npm test` 447/447，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c12-test.log`。

### 79. D3.14-03c-13 默认站点设置统一计划

- 新增计划动作 `sites.default-set`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 参数必须包含 `file`；非空值必须匹配 `^[A-Za-z0-9._-]+\.conf$`，空字符串表示清除全部 `default_server` 标记。执行器复用 `siteAction('default-set', { file, confirm: 'APPLY' }, actor)`，保留领域层全局清理、语法检查、reload 和失败自动恢复。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：影响必须说明先清除所有站点配置中的 `default_server`、再设置目标站点，以及语法/reload 失败时自动恢复临时备份；回滚说明必须区分失败自动恢复与成功后无持久旧值快照。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 通过 `siteAction('default-get', {}, plan.actor)` 读回：设置目标时要求返回文件列表包含目标文件，清空时要求列表为空。
- 本切片只迁移默认站点设置；站点覆盖/备份恢复、ACME 签发、ACME 账户创建/邮箱更新、批量应用、统一回滚草稿和前端计划中心切换仍未完成。本地测试不连接真实 OpenResty，成功路径、reload 和默认站点读回仍需 NAS 真机验收。
- 自动化测试覆盖计划创建元数据、清空说明、缺省/错误 `APPLY` 412、非法文件名 400/failed、执行器注册/领域委托和契约；契约 79/79，完整 `npm test` 450/450，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c13-test.log`。

### 80. D3.14-03c-14 单站点启用/停用统一计划

- 新增计划动作 `sites.site.toggle`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 参数必须包含 `action=enable|disable` 与站点配置文件 `file`；执行器复用 `siteAction(action, { file, confirm: 'APPLY' }, actor)`，保留领域层 `.conf`/`.conf.disabled` 改名、Nginx 语法检查、reload、失败自动恢复和审计。
- 计划摘要按 `action` 生成“启用站点/停用站点”；影响说明必须分别说明启用时从 `.conf.disabled` 改名为 `.conf`、停用时从 `.conf` 改名为 `.conf.disabled`，以及语法/reload 失败自动恢复原文件名；回滚说明必须说明成功后可通过相反计划恢复且配置内容不被改写。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 通过 `readSiteConfig(result.file)` 读回：启用要求 `enabled=true`，停用要求 `enabled=false`。
- 本切片只迁移单站点启用/停用；批量启用/停用/删除、站点覆盖/备份恢复、ACME 签发、ACME 账户创建/邮箱更新、统一回滚草稿和前端计划中心切换仍未完成。本地测试不连接真实 OpenResty，成功路径、reload 和配置状态读回仍需 NAS 真机验收。
- 自动化测试覆盖计划创建元数据、动作化摘要、缺省/错误 `APPLY` 412、非法动作/缺少文件 400/failed、执行器注册/领域委托和契约；契约 80/80，完整 `npm test` 453/453，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c14-test.log`。

### 81. D3.14-03c-15 站点批量启用/停用/删除统一计划

- 新增计划动作 `sites.batch.action`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 参数必须包含 `action=enable|disable|delete` 与非空 `files` 数组；执行器去重、去空并限制最多 50 个文件，复用 `siteBatch(action, files, actor, 'APPLY')`，保留领域层批量改名/移动、Nginx 语法检查、reload、失败恢复和审计。
- 计划摘要按动作和文件数生成；影响说明必须分别说明批量启用从 `.conf.disabled` 改为 `.conf`、批量停用从 `.conf` 改为 `.conf.disabled`、批量删除移动到容器 `.trash` 并追加时间戳；回滚说明必须说明语法/reload 失败自动恢复，成功删除后可从 `.trash` 时间戳文件恢复。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 对 `result.files` 逐个读回：启用要求 `enabled=true`，停用要求 `enabled=false`，删除要求 `readSiteConfig()` 返回 `FNBOX_NOT_FOUND`。
- 本切片只迁移批量启用/停用/删除；站点覆盖/备份恢复、ACME 签发、ACME 账户创建/邮箱更新、统一回滚草稿和前端计划中心切换仍未完成。本地测试不连接真实 OpenResty，成功路径、reload、`.trash` 恢复和逐文件读回仍需 NAS 真机验收。
- 自动化测试覆盖计划创建元数据、批量摘要、缺省/错误 `APPLY` 412、非法动作/空文件列表 400/failed、执行器注册/领域委托和契约；契约 81/81，完整 `npm test` 456/456，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c15-test.log`。

### 82. D3.14-03c-16 ACME 账户创建与邮箱更新统一计划

- 新增计划动作 `sites.acme-account.create` 与 `sites.acme-account.email-update`，风险等级均为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 创建动作参数包含 `email`、`ca`、`force`；执行器复用 `createAcmeAccount({ email, ca, force, confirm: 'APPLY' }, actor)`，保留 EC P-256 密钥生成、CA 注册、旧账户备份、审计和 `acmeAccountStatus()` 读回。
- 邮箱更新动作参数包含 `email`；执行器复用 `updateAcmeAccountEmail(email, actor, 'APPLY')`，保留 ACME CA 联系信息提交、本地账户更新、审计和邮箱读回。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：创建说明密钥/注册/本地私钥/force 备份和网络失败不伪造成功；邮箱更新说明 CA 提交、本地更新和再次更新恢复；回滚说明必须区分 force 重建旧账户备份与邮箱更新无自动旧值快照。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 对创建要求账户存在、CA 匹配且非空邮箱匹配，对邮箱更新要求账户存在且邮箱与参数一致。
- 本切片只迁移 ACME 账户创建/邮箱更新；ACME 证书签发、站点覆盖/备份恢复、统一回滚草稿和前端计划中心切换仍未完成。本地测试不发起真实 CA 注册，成功注册、CA 联系信息更新和网络/限流行为仍需 NAS 真机验收。
- 自动化测试覆盖计划创建元数据、缺省/错误 `APPLY` 412、非法 CA/邮箱 400/failed、执行器注册/领域委托和契约；契约 82/82，完整 `npm test` 459/459，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c16-test.log`。

### 83. D3.14-03c-17 站点备份创建与恢复统一计划

- 新增计划动作 `sites.backup.create`（黄级、`implemented=true`）与 `sites.backup.restore`（红级、`implemented=true`）；恢复执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 备份创建参数包含 `file`，执行器校验 `.conf`/`.conf.disabled` 文件名并复用 `backupSite(file, actor)`；备份只读取容器内站点配置并以 `0600` 写入 FnBox 本地 `site-backups` 目录，不包含证书私钥、数据卷或日志。
- 备份恢复参数包含 `id`，执行器校验备份文件名并复用 `restoreSiteBackup(id, actor, 'APPLY')`；恢复通过站点保存通道覆盖配置、执行 Nginx 语法检查/reload，失败由领域保存通道回滚。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：备份说明本地新增、权限和范围；恢复说明覆盖当前配置、语法/reload 失败回滚和恢复前应先备份；回滚说明必须区分备份新增不覆盖与恢复成功后需反向备份恢复。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 对备份创建调用 `listSiteBackups(file)` 确认新备份存在且字节数大于 0，对恢复调用 `readSiteConfig(file)` 并与 `site-backups/<restoredFrom>` 内容逐字比较。
- 本切片只迁移站点配置备份/恢复；站点覆盖向导、ACME 签发、统一回滚草稿和前端计划中心切换仍未完成。本地测试不连接真实 OpenResty，成功备份、恢复、reload 和配置内容读回仍需 NAS 真机验收。
- 自动化测试覆盖计划创建元数据、恢复缺省/错误 `APPLY` 412、非法文件名 400/failed、执行器注册/领域委托和契约；契约 83/83，完整 `npm test` 462/462，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c17-test.log`。

### 84. D3.14-03c-18 站点日志清空统一计划

- 新增计划动作 `sites.logs.clear`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 参数必须包含站点配置文件 `file` 与容器内日志路径 `logPath`；执行器校验文件名和路径非空，复用 `clearSiteLog(file, logPath, actor)`，保留站点配置路径白名单、容器内截断、审计和错误脱敏。
- 新增只读领域函数 `siteLogFileStatus(file, logPath)`：复用站点配置解析和日志路径白名单，通过容器内 `stat -c %s` 读取文件存在性与字节数；该函数不执行写操作。
- 计划摘要、影响说明和回滚说明由 `plans.ts` 统一生成：影响必须说明截断为 0 字节、不删除文件、历史日志不可恢复且新日志可能立即写入；回滚必须说明日志截断不提供内容回滚，清空前后应先导出/备份。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 通过 `siteLogFileStatus()` 读回，要求日志文件存在且大小为 0。
- 本切片只迁移站点日志清空；`sites.save`、`certs.batch-apply`、ACME 签发、统一回滚草稿和前端计划中心切换仍未完成。本地测试不连接真实 OpenResty，成功截断、容器 stat 和并发写入行为仍需 NAS 真机验收。
- 自动化测试覆盖计划创建元数据、缺省/错误 `APPLY` 412、非法文件名/缺少路径 400/failed、执行器注册/领域委托和契约；契约 84/84，完整 `npm test` 465/465，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c18-test.log`。

### 85. D3.14-03c-19 站点配置保存统一计划

- 新增计划动作 `sites.save`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 参数必须包含站点配置文件 `file`、完整配置文本 `content` 和可选 `enabled`；执行器校验文件名、非空、120KB 上限和 NUL 字符，复用 `siteAction('save', { file, content, enabled, confirm: 'APPLY' }, actor)`，保留领域层语法检查、reload、失败恢复、审计和错误脱敏。
- `content` 被加入计划参数敏感字段密封集合；创建计划时 `params` 与 `diff.params` 经 AES-256-GCM 密封，计划详情/列表通过 `publicPlan()` 脱敏，执行期在内存解密。
- `verifyAppliedPlan()` 在核验前解密计划参数；成功后通过 `readSiteConfig(file)` 读回，要求配置文本逐字一致且启用状态与 `enabled` 参数一致。
- 计划影响说明必须说明覆盖配置、语法检查与 reload、失败自动恢复和审计；回滚说明必须说明语法/reload 失败由领域通道恢复，成功覆盖后的旧版本需先通过站点备份计划保存。
- 本切片只迁移单站点配置保存；`certs.batch-apply`、ACME 签发、统一回滚草稿和前端计划中心切换仍未完成。本地测试不连接真实 OpenResty，配置写入、reload、容器内文件权限和失败恢复仍需 NAS 真机验收。
- 自动化测试覆盖计划创建元数据、参数脱敏、缺省/错误 `APPLY` 412、非法文件名/空配置 400/failed、执行器注册/领域委托、密封和契约；契约 85/85，完整 `npm test` 468/468，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c19-test.log`。

### 86. D3.14-03c-20 批量证书应用统一计划

- 新增计划动作 `certs.batch-apply`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 参数必须包含证书域名 `domain` 与站点文件列表 `files`；执行器校验完整域名、去重、最多 20 个站点和 `.conf/.conf.disabled` 文件名，随后复用 `batchApplyCert(files, domain, actor, 'APPLY')`。
- 执行器不把部分失败伪装成成功：领域返回 `failed > 0` 时计划执行器抛出 `FNBOX_PRECONDITION`，错误摘要包含首个失败站点和原因；已成功修改的站点不自动回滚，计划影响/回滚说明必须明确这一点。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 通过 `managedCertificates()` 找到证书记录，并逐个 `readSiteConfig(file)` 检查 `ssl_certificate <certPath>;`。
- 计划影响说明覆盖 HTTPS 站点配置替换、语法检查/reload、未启用 HTTPS/配置未变化/reload 失败等逐站结果；回滚说明要求使用应用前站点备份或逐站重新应用旧证书。
- 本切片只迁移批量证书应用；ACME 签发、统一回滚草稿和前端计划中心切换仍未完成。本地测试不连接真实 OpenResty/证书容器，证书路径、reload、私钥权限和部分失败恢复仍需 NAS 真机验收。
- 自动化测试覆盖计划创建元数据、缺省/错误 `APPLY` 412、非法域名/空站点/非法文件名 400/failed、执行器注册/领域委托和契约；契约 86/86，完整 `npm test` 471/471，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c20-test.log`。

### 87. D3.14-03c-21 ACME 签发统一计划

- 新增计划动作 `sites.cert.acme-issue`，风险等级为 `red`、`implemented=true`；计划执行必须通过统一 plan 的红级 `APPLY`、管理员、CSRF、TTL、乐观锁和能力检查。
- 参数必须包含证书域名 `domain`、DNS 账户 `accountId`，可选 `altNames` 与 `site`；执行器校验完整域名、DNS 账户非空和站点文件名，随后复用 `certIssue({ domain, altNames, accountId, site }, actor)`。
- 领域执行包含 ACME 订单、DNS-01 TXT 写入与传播等待、CSR 生成、CA 校验、证书安装、本地证书库写入，以及可选站点证书替换/reload；DNS TXT 在 `finally` 中尽力清理，网络/CA/DNS/容器失败时计划失败且不伪造成功。
- 成功后由统一计划尾部写 `plan.apply` 审计和变更账本；`GET /api/v1/plans/:id/verify` 通过 `managedCertificates()` 确认证书来源为 `acme` 且状态非 `bad`，若指定 `site` 则额外 `readSiteConfig()` 检查 `ssl_certificate <certPath>;`。
- 计划影响说明覆盖 DNS 挑战、等待传播、证书安装、可选站点 reload、失败不伪造和审计；回滚说明覆盖证书删除/站点切换、ACME 订单与 CA 证书不会因本地删除自动注销、DNS TXT 清理失败需手工核对。
- 本切片只把现有 ACME DNS-01 签发通道接入计划；当前 `certIssue()` 仍复用既有生产 ACME 目录和 DNS 账户密钥，不新增 CA 选择、异步任务进度流或自动续期调度。真实签发会访问公共 ACME/DNS 服务并写入容器证书目录，本地测试不执行成功签发，NAS 真机、DNS 传播、私钥权限和 reload 仍需验收。
- 自动化测试覆盖计划创建元数据、缺省/错误 `APPLY` 412、非法域名/缺失账户/非法站点 400/failed、执行器注册/领域委托和契约；契约 87/87，完整 `npm test` 474/474，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c21-test.log`。

### 88. D3.14-03c-22 站点计划统一回滚草案

- `POST /api/v1/plans/:id/rollback-draft` 保持管理员 + CSRF，仅允许 `applied` 计划生成草案；`buildPlanRollbackDraft()` 由规则引擎返回候选 `AiPlanDraft`，不直接执行回滚。
- 已接入确定性反向候选：`sites.site.toggle` 启用/停用互逆；`sites.batch.action` 启用/停用对同一文件列表互逆；`sites.default-set` 设置默认站点后生成清空默认站点草案；`sites.auth.save` 生成 `sites.auth.clear` 草案但明确不恢复旧密码；`sites.dns.save` 仅对新建账户生成 `sites.dns.delete`；`sites.runtime.create` 生成运行环境删除草案；`sites.runtime.action` 的 start/stop 互逆。
- 不可自动恢复的动作不虚构草案：`sites.logs.clear`、`sites.save`、`certs.batch-apply`、`sites.cert.acme-issue`、`sites.backup.restore`、`sites.acme-account.email-update`、批量删除等仍返回 `FNBOX_NOT_IMPLEMENTED` 或要求先备份/手工恢复；草案说明必须提示部分成功、凭据丢失、证书/CA 侧状态和数据卷影响。
- 回滚草案仍需通过统一计划创建、风险展示、红级 `APPLY`、CSRF、TTL、乐观锁、执行器、审计和写后读回；`requiresConfirm` 由候选动作风险决定，黑级动作继续受实验开关限制。
- 本切片只扩展规则草案覆盖；前端计划中心的草案展示、一键创建回滚计划和执行闭环仍未完成。NAS 真机上的站点改名、容器 `.trash`、运行环境删除和证书切换仍需验收。
- 自动化测试新增 4 个回滚草案单元用例，覆盖启停/批量/默认站点、Auth/DNS/Runtime、运行环境启停和日志清空拒绝；契约 88/88，完整 `npm test` 479/479，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c22-test.log`。

### 89. D3.14-03c-23 前端计划中心

- 前端新增 `web/src/api/plans.ts`，统一封装：`GET /api/v1/plans`、`GET /api/v1/plans/:id`、`POST /api/v1/plans`、`POST /api/v1/plans/:id/apply`、`POST /api/v1/plans/:id/cancel`、`GET /api/v1/plans/:id/verify`、`POST /api/v1/plans/:id/rollback-draft`。
- `web/src/pages/PlansPage.vue` 挂载在 `/plans`，导航 ID 为 `plans`，归入“总览”分组；`web/src/config/navigation.ts` 与 `src/domain/pages.ts` 同步图标、标题、迁移集合和后端导航数据。
- 页面读取计划列表并支持 `all/planned/applied/failed/canceled` 筛选；桌面端使用全局 `data-table`，移动端使用 `mobile-cards`，加载/空/错误/权限状态复用 `StateView`，列表请求支持 `AbortSignal`。
- 详情弹窗展示计划 ID、动作、对象、风险、状态、执行人、时间、资源版本、预计耗时、摘要、影响、回滚说明、脱敏参数、失败原因、执行结果和读回核验检查项；参数与结果以 JSON 文本展示，不提供明文密钥。
- 执行动作必须通过全局 `ui.confirmAction()`：红/黑级计划要求输入 `APPLY`，普通黄/绿计划使用确认按钮并提交 `YES`；请求体携带 `expectedVersion`，后端 TTL、乐观锁、管理员、CSRF、风险确认词和执行器校验仍是最终安全边界。
- 取消动作仅对 `planned` 状态开放，提交 `expectedVersion` 与固定原因“计划中心手动取消”；`applied/failed/canceled` 计划不显示取消按钮，后端也会拒绝非法状态转换。
- 读回核验为只读 GET，不要求确认词；页面展示 `verification.ok`、摘要和逐项 `checks`。回滚草案为管理员 POST，仅生成 `AiPlanDraft`；页面可调用 `POST /api/v1/plans` 将草案创建为新的待执行计划，但不自动 apply，用户必须在详情中再次确认。
- 非管理员可查看计划列表/详情和核验结果，但执行、取消、生成回滚计划按钮禁用；前端隐藏不替代后端 `admin/csrf` 策略。
- 契约测试固定 `/plans` 路由、导航图标/迁移集合、后端导航标题、七个 API 函数、APPLY/取消/核验/回滚调用、管理员禁用、移动卡片和禁止原生 `window.confirm`；集成测试覆盖 39 页导航和每页动态渲染，导航迁移与侧边栏 IA 测试同步更新。契约 89/89，完整 `npm test` 480/480，UI 审计 100/100，typecheck/build 通过。
- 本切片未新增后端写端点，也未执行 NAS 写操作；计划中心的 390px 真机触摸、弹窗滚动、长 JSON/移动卡片和 Playwright 全功能巡检仍待 QA 切片。

### 90. D3.15-01 告警中心状态与权限收敛

- `GET /api/v1/alerts` 与 `GET /api/v1/alerts/rules` 继续保持登录可读；`GET /api/v1/alerts/fnos-notifications` 保持管理员门禁，POST 规则/认领/关闭/渠道测试继续由注册器 `admin/csrf` 与处理器 `requireAdmin/verifyCsrf` 双重守卫。
- 前端 `web/src/api/alerts.ts` 的 `fetchAlerts(signal?)`、`fetchAlertRules(signal?)`、`fetchFnosNotifications(params, signal?)` 支持 `AbortSignal`；切换 Tab、筛选、分页、自动刷新或卸载时取消旧请求，避免旧响应覆盖新快照。
- `AlertsPage.vue` 使用两个 `useAsyncState`：告警+规则组合快照、飞牛通知快照；`StateView` 覆盖初始加载、错误、403 权限、T5 能力不可用和空态。静默刷新失败保留旧数据，不把网络错误误渲染为空列表。
- `useAsyncState` 新增 `errorStatus`，从 `ApiError.status` 提取 HTTP 状态；告警页据此将 403 渲染为 `forbidden`，其他错误渲染为 `error`。
- 非管理员看到只读提示，认领、关闭、新建/编辑/启停/删除规则按钮禁用；函数入口再次检查 `session.principal.isAdmin`，但前端禁用不是安全边界，后端仍独立执行管理员、CSRF、计划、确认词和审计。
- 飞牛通知 Tab 保持只读聚合，不提供认领/清除/推送配置写入口；T5 未授权时展示“前往接入与令牌授权”，能力不可用时展示错误/降级信息和重试。
- 契约测试固定告警 API signal、`StateView`、`useAsyncState`、`useSessionStore`、管理员计算属性、403/能力态、禁用按钮、移动卡片和禁止原生 `window.confirm`；契约 90/90，集成 138/138，UI 审计 100/100，typecheck/build 通过。
- 本切片未改变告警写 API 的计划执行语义，也未执行 NAS 写操作；规则创建/更新的前端影响说明与确认词、Webhook 测试 UI、通知去重、失败重试、告警历史和真机字段仍在 D3.15 后续切片验收。

### 91. D3.15-02 告警规则写确认闭环

- `POST /api/v1/alerts/rules` 继续先创建 `alerts.rule.create` 计划，再在同一请求内执行；路由必须把请求体中的 `confirm` 透传给 `applyPlan()`。`PATCH /api/v1/alerts/rules/:id` 与 `DELETE /api/v1/alerts/rules/:id` 保持既有透传。
- 统一计划执行器对 `alerts.rule.create` 与 `alerts.rule.update` 增加黄级确认词守卫：`confirm` 必须为 `YES`，否则返回 `412 FNBOX_PRECONDITION`，且不进入规则文件写入。`alerts.rule.delete` 为红级动作，继续由全局红级守卫要求 `APPLY`。
- 规则执行器在写入 `data/alert-rules.json` 前从计划参数中删除 `confirm`，避免把确认词作为规则字段持久化；创建规则仍生成 `R-<timestamp>` ID，更新按 `target` 查找并合并参数，删除按 `target` 移除。
- 前端 `createAlertRule(input, confirm='YES')` 与 `updateAlertRule(id, input, confirm='YES')` 在请求体中携带确认词；`deleteAlertRule(id)` 继续发送 `confirm: 'APPLY'`。
- `AlertsPage.vue` 的新建/编辑保存、启停切换和删除均使用全局确认框：新建/编辑/启停要求输入 `YES`，删除要求输入 `APPLY`；影响清单至少包含监控指标、阈值、级别、启用状态、删除不可恢复性和 `plan.create/plan.apply` 审计说明。取消确认不发起写请求。
- 写成功后页面静默刷新告警规则列表；后端集成测试覆盖创建缺 `YES`、更新缺 `YES`、删除缺 `APPLY` 均返回 412，合法创建/更新/删除返回 200，更新后 GET 读回阈值且规则对象不含 `confirm`。
- 契约测试固定后端 `alerts.rule.create/update` 的 `YES` 守卫、创建路由透传、前端 API 默认确认词、页面 `requireConfirmWord`、`YES/APPLY`、影响文案和禁止原生 `window.confirm`。契约 91/91，集成 139/139，UI 审计 100/100，完整 `npm test` 483/483，typecheck/build 通过。
- 本切片未执行 NAS 写操作；Webhook 测试 UI、渠道失败重试、通知去重、告警历史、阈值评估和 NAS 真机通知字段仍在 D3.15 后续切片验收。

### 92. D3.15-03 Webhook 渠道测试与保存闭环

- `GET /api/v1/settings` 继续登录可读并返回 `publicSettings()`；`notify.webhookUrl` 为 `••••••` 或空字符串，不返回明文。前端新增 `web/src/api/settings.ts` 的 `fetchSettings(signal?)`，仅用于读取公开设置快照。
- `POST /api/v1/alerts/channels/test` 保持 `admin: true`、`csrf: true`，处理器先 `verifyCsrf()` 再 `requireAdmin()`，调用 `testNotifyWebhook()` 后写入 `notify.test` 审计；成功返回 `{ status, ok }`，未启用/未配置或发送失败由领域层返回脱敏错误。
- 告警中心新增“通知渠道”Tab：展示启用状态、掩码地址状态和密封存储说明；管理员可勾选启用、填写新地址、保存、清空和发送测试。非管理员按钮禁用，函数入口再次拦截；读取失败使用 `StateView`，测试失败使用 `channelState` 并允许重试。
- 保存渠道创建 `settings.update` 计划，参数为 `{ notifyEnabled, webhookUrl? }`；地址留空时不发送 `webhookUrl`，避免用掩码覆盖凭据。清空地址创建 `{ notifyEnabled: false, webhookUrl: '' }` 计划，由执行器删除 `notify-webhook` 凭据并清空旧明文设置。
- 统一计划执行器对包含 `notifyEnabled` 或 `webhookUrl` 的 `settings.update` 计划强制 `confirm=YES`；其他 `settings.update` 子域（主题、AI、实验开关等）不受该条件守卫影响。前端保存和清空均通过全局确认框要求输入 `YES`，影响清单说明启用状态、地址是否更新、密封存储、固定测试载荷和审计；确认清单不得插值显示 Webhook 明文。
- 前端 `testAlertChannel(signal?)` 支持 AbortSignal，测试中按钮进入提交态；成功按 HTTP 状态提示，失败显示后端脱敏消息。保存/清空成功后重新读取 `/api/v1/settings`，不依赖本地猜测掩码状态。
- 集成测试补充：通知设置计划缺少 `YES` 时返回 `412 FNBOX_PRECONDITION`；既有 Webhook 成功用例继续验证测试请求体、HTTP 200、掩码设置、密封凭据、非法 URL 在携带 `YES` 后返回 `400 FNBOX_BAD_REQUEST`。契约测试固定后端守卫、前端 API、Tab、保存/清空/测试函数、确认词、错误状态和禁止明文插值。契约 92/92，集成 139/139，UI 审计 100/100，完整 `npm test` 484/484，typecheck/build 通过。
- 本切片未执行 NAS 写操作；Webhook 失败重试/退避、通知去重、渠道失败历史、重定向/内网地址策略、告警历史、阈值评估和 NAS 真机通知字段仍在 D3.15 后续切片验收。

### 93. D3.15-04 站内通知去重

- `POST /api/v1/notifications` 继续保持管理员 + CSRF；请求体可传 `dedupKey?: string` 与 `dedupWindowMs?: number`。`dedupKey` 最长 200 字符，`dedupWindowMs` 被限制在 1,000ms 至 86,400,000ms，缺省 300,000ms。
- 去重仅在同一 `dedupKey`、通知未读且首条 `at` 位于窗口内时发生。命中后复用原通知 ID，更新 `level/title/body/source/ref/data`，设置 `dedupCount = 原计数 + 1` 与 `lastDedupAt`，保持 `read=false`，并在响应中返回瞬态字段 `deduped: true`；持久化记录不保存 `deduped` 响应标记。
- 已读通知不参与合并；相同键再次到达时创建新通知，确保用户已处理后再次发生的事件重新进入未读列表。未传 `dedupKey` 的通知保持原有每次创建语义，不做隐式全局去重。
- 合并成功写 `notification.dedup` 审计，详情包含 `dedupKey/count/source/title`；随后广播 `notification` WS 事件，前端通知 store 重新拉取列表。新建通知仍写 `notification.create`，审计详情包含 `dedupKey`（若有）。
- 计划执行路由对成功/状态更新通知使用 `plan-apply:<planId>:<state>`、10 分钟窗口；失败通知使用 `plan-apply:<planId>:failed`、10 分钟窗口。同一计划重复失败在窗口内合并，成功与失败状态使用不同键，不会互相覆盖。
- 前端 `AppNotification` 类型补充 `dedupKey/dedupCount/lastDedupAt/deduped`；顶栏通知面板在 `dedupCount > 1` 时显示“重复 N 次”。通知面板仍通过既有 WS 自动刷新、全部已读、单条已读和管理员删除链路工作。
- 单元测试覆盖窗口内合并、计数/正文更新、未读数不变、已读后重新创建；集成测试通过 `POST /api/v1/notifications` 验证 HTTP 合并响应、GET 读回和删除清理；契约测试固定领域函数、审计动作、计划键和前端展示。契约 93/93，单元 3/3，集成 140/140，UI 审计 100/100，完整 `npm test` 487/487，typecheck/build 通过。
- 本切片未执行 NAS 写操作；Webhook 投递重试/退避、渠道失败历史、告警域自动去重、告警历史、阈值评估和 NAS 真机通知字段仍在后续切片验收。
