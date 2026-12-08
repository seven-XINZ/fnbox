# fnbox

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub](https://img.shields.io/badge/repo-seven--XINZ/fnbox-181717?logo=github)](https://github.com/seven-XINZ/fnbox)
[![Version](https://img.shields.io/badge/version-1.20.2-4f8cff)](https://github.com/seven-XINZ/fnbox/releases)

飞牛 fnOS 的**全范围管理助手**：原生 `.fpk` 应用，Node 单进程后端 + 原生 ES Module 前端，零第三方依赖。经 fnOS 桌面网关（unix socket / `127.0.0.1:8621`）嵌入系统界面，不引入 CDN、数据库或外部运行时。核心功能在本机运行；天气、AI、测速、镜像拉取、更新检查、Webhook 等可选功能会在启用后访问外部服务，逐项说明见 [`PRIVACY.md`](PRIVACY.md)。

> fnbox 是独立第三方项目，与“飞牛”“fnOS”权利人无隶属、代理、合作或背书关系。最终用户许可见 [`EULA.md`](EULA.md)，第三方与开源许可见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。上架材料与当前整改状态见 [`docs/app-store/README.md`](docs/app-store/README.md)。

> 独立实现。fpk 规范参考社区项目 `shuaishuai-nas`，fnOS 私有 WebSocket 协议参考 `fnos-nas-mcp`；代码、界面与数据模型均为重写。
>
> 路线图与“不做”边界见 [`ROADMAP.md`](ROADMAP.md)；测试门禁见 [`docs/testing-matrix.md`](docs/testing-matrix.md)；API v1 见 [`docs/api-v1-contract.md`](docs/api-v1-contract.md)；MCP 见 [`docs/mcp.md`](docs/mcp.md)；终端与 AI 管家见 [`docs/terminal-ai.md`](docs/terminal-ai.md)；目标机真机验收见 [`docs/真机验收-1.15.1.md`](docs/真机验收-1.15.1.md)；权限声明见 [`docs/privilege.md`](docs/privilege.md)；废弃策略见 [`docs/deprecation.md`](docs/deprecation.md)。

## 1.20.2 导航、应用源与本地 FPK

- 导航契约门禁覆盖 23 个一级页面、23 个前端模块与 332 条路由声明；`npm run nav:contract` 校验路由挂载与页面注册，`npm run nav:tabs` 逐页校验 23 个子页。
- 应用中心新增「应用源」与「本地 FPK」：应用源支持 HTTPS/内网源校验、SSRF 防护、增删改查与同步，失败保留上次缓存；本地 FPK 支持上传预检、tar 路径检查、manifest 解析、SHA-256 复核与二次确认安装。
- 防护名单在 fnOS RPC 不可达时返回 `degraded` 与 `fixHint`，页面显示原因，不再整页 500，也不伪装成空名单。
- OpenResty 能力探测同时识别宿主机二进制与 Docker 内运行的 openresty/nginx 容器。
- Procedure 增至 20 类，新增 `apps.fpk.install`（`INSTALL` 确认词、`appcenter` 前置能力、安装前复核 hash）；API 清单随路由提取器修正后为 312 条。

## 1.20.1 发布契约与运行边界收口

- `authMatrix` 显式冻结四类登录入口到角色、API 前缀与确认词；会话新增可审计 `fingerprint`。
- Procedure 全部 19 类带 `requires`/`previewRequired`；进入 handler 前强制校验，缺能力返回 `412 EPRECONDITION` 并写审计。
- `docker.images/:id/remove-preview` 补齐镜像删除预演；`docker.prune` 增加 `idSetHash` 漂移校验。
- release gate 增加 `procedureHash`、`fnosVerifiedVersion`、测试分层摘要；`/api/release` 与 `/api/readyz` 返回 `gateState` 并在缺失/过期时告警。
- `/api/dashboard` 默认只回可见网卡，`?full=1` 展开全部；`/api/dashboard/mobile` 只回网络聚合值。
- jobs 保留上限 2000、历史 240 点、告警 200 条写入 readyz；`/api/healthz`/`readyz`/`compat` 三层语义对齐。

## 1.20.0 安全与发布治理收口

- API Token 必须有有效期（默认 90 天）和显式权限快照；`perms=null` 直接 403，不再隐式继承角色。
- `/api/access/roles` 返回 viewer/operator/admin 显式角色目录与 perms；启动迁移一次性撤销 `accept-*`、名称含验收/临时、`expiresAt` 为空的旧 Token，并写审计。
- Procedure 注册表从 5 类扩到 19 类，覆盖 17 条破坏性路由；`npm run procedure:registry` 遇到未注册破坏性路由直接失败。
- 新增 `release/release-gate-latest.json` 与只读 `GET /api/release`，缺失/损坏不返回 500，明确 `missing/invalid/fixHint`。
- 新增移动端轻量仪表盘 `GET /api/dashboard/mobile`，不再返回网卡明细；`/api/nav` 增加移动断点契约。
- 测试分层为 `test:unit` / `test:integration` / `test:e2e`；单元测试覆盖角色目录、Token TTL、权限快照与旧 Token 迁移。

## 1.19.9 审批队列可直接同意/拒绝

- AI 管家「审批队列」直接展示待审批内容：文件路径、媒体根迁移两端、应用端口/镜像、站点、容器。
- 每条计划提供「同意」和「拒绝」；同意会二次确认后执行，仍消费一次性 planId 并写审计，拒绝只让计划失效。
- 后端新增 `POST /api/ai/plans/:id/approve`，复用原 Apply 路由，目标和 hash 漂移仍返回 `EPLANSTALE`。

## 1.19.8 登录页回退到 1.19.1

- 登录页恢复为 1.19.1 的 NAS 账号 + NAS 密码直登表单，不再默认打开 fnOS/飞牛影视登录页。
- 账号密码只在本机 fnOS 校验，不落盘；仍保留 fnbox 本地账号和 `nas-sso` 接口兼容。
- 直接 NAS 密码登录真机 API 已验证成功（`authMode=fnos`，管理员）。

## 1.19.7 影视端口不再误开影视登录页

- 从 `https://www.xinz.fun:5667`（飞牛影视端口）进入 fnbox 时，点击「打开飞牛登录」不再复用 5667，而是回到同主机 fnOS 桌面端口 `http://www.xinz.fun:5666/`。
- 非 fnOS 端口、非 fnbox `8621` 端口的其它访问端口统一回到 fnOS 桌面端口；反向代理自定义入口可用 `FNBOX_FNOS_WEB_URL` 显式覆盖。
- 回归：新增 5667 → 5666 断言。

## 1.19.6 飞牛令牌校验兜底

- 真机发现 `/usr/trim/bin/check_token` 在当前 fnOS 上因 `libntoken.so` C++ ABI 不匹配报 `undefined symbol: _Z15tokensrv_query2PvPhPjPmPc`，导致浏览器已有飞牛会话也换不到 fnbox 登录态。
- 新增 `server/lib/fnos-token-check.py`：`check_token` 不可用时用 `ctypes` 调用 `libntoken.tokensrv_query2`，读取 `uid / is_admin / username`；令牌只通过 stdin 传递，不落盘。
- 真机用 fnOS `user.login` 生成的 44 字节令牌验证：`tokensrv_query2` 返回 `uid=1000, admin=1, username=seven`；再用该令牌作为 `fnos-token` Cookie 调用 `/api/login {kind:'nas-sso'}` 已成功。
- 回归：`npm run check` 194/0，`npm test` 204/0，`npm run nav` 17/0，`npm run rbac` 18/0。

## 1.19.5 登录地址与失效会话修复

- 修复通过反向代理或 443 访问 fnbox 时，飞牛登录地址被拼成 `:5666` 的问题；浏览器 `origin` 的协议和域名优先，只有直接访问 fnbox `8621` 端口时才回落到同主机 `5666`。
- 飞牛桌面会话校验失败后，清空 `nasSession` 状态并隐藏“重新检测”入口；再次点「使用 NAS 账号登录」会直接打开 fnOS 登录页，不再循环重试旧 Cookie。
- 回归：`npm run check` 194/0，`npm test` 204/0，`npm run nav` 17/0，`npm run rbac` 18/0。

## 1.19.4 飞牛原生登录链路

- 「使用 NAS 账号登录」改为飞牛影视同源的认证顺序：先复用 fnOS 桌面会话；没有会话时打开 fnOS 自己的登录页，由 NAS 完成账号、2FA 与访问码校验，登录成功后 fnbox 通过同主机 Cookie 自动进入，不再默认在 fnbox 内输入 NAS 密码。
- 配置 fnbox 自己的 `FNBOX_FNOS_CLIENT_ID` 后启用原生授权弹窗：`/signin?client_id=...&response_type=code&code_challenge=...`，用户确认后回调一次性 `code`，服务端用 PKCE 调 `/oauthapi/third-part/token` 换 token，再 `POST /oauthapi/userinfo` 取身份。授权页显示 `fnbox`，不再显示飞牛影视或 trim-cli。
- `FNBOX_FNOS_CLIENT_SECRET` 改为可选，仅兼容机密客户端；未配置 `client_id` 时不伪造授权弹窗，直接走 fnOS 原生登录页。NAS 账号密码保留为登录页不可达时的降级入口。
- 修复登录页 `hidden` 被 `display:flex/block` 覆盖导致遮罩和隐藏按钮仍然占位的问题。
- 回归：`npm run check` 194/0，`npm test` 201/0，`npm run nav` 17/0，`npm run rbac` 18/0。

## 1.19.3 影院式登录与精简介绍

- 登录页改成影院式极简界面：全屏深色场景、服务器名、单一主标题，底部只保留「使用 NAS 账号登录」「使用其他账号登录」两个入口。
- NAS 账号与 fnbox 其他账号收进底部面板，不再把表单堆在首屏；桌面会话可用时优先自动进入。
- 应用商店介绍压缩为两句话，`fpk/manifest` 的 `desc` 同步精简。
- 回归：`npm run check` 194/0，`npm test` 200/0，`npm run nav` 17/0，`npm run rbac` 18/0。

## 1.19.2 登录方式完善

- 登录页新增飞牛桌面会话自动进入：从 fnOS 桌面打开 fnbox 时，自动校验 `ost/osrt` 会话并登录；失败回退到 NAS 账号密码，不再卡在授权页。
- 新增“从飞牛桌面一键登录”手动重试按钮，以及明确的会话过期提示。
- **移除复用飞牛影视 OAuth 客户端凭据**：不再内置影视 `client_id/secret`，未配置自有客户端时隐藏原生授权入口，`/api/login/nas/start` 返回 501 `OAUTH_NOT_CONFIGURED`，不会再弹出“飞牛影视 正在请求你的 NAS 账号登录”。
- 保留三种可用方式：飞牛桌面会话、NAS 账号密码、fnbox 本地账号；设置页登录来源标签同步区分“飞牛桌面会话 / NAS 账号密码 / 飞牛原生授权 / fnbox 账号”。
- 回归：`npm run check` 194/0，`npm test` 200/0。

## 1.19.1 应用名与 Root 权限开关

- 应用名统一为 `fnbox`：桌面标题、登录页、OAuth 弹窗、AI 提示词与 manifest 同步修改，不再使用“飞牛管家”作为产品名。
- 设置新增「Root 权限」开关：由管理员决定是否允许系统级操作；关闭后立即拒绝新的系统级命令、终端、SMART、systemctl、appcenter-cli、root 目录写入、镜像拉取/变更、备份与更新，只保留只读监控和 Docker 只读查询；开启需二次确认。
- 安装包仍按 `fpk/config/privilege` 的身份启动，该开关是应用层闸门；真正非 root 进程需要非 root 安装包。
- x86/ARM 1.19.2 已用当前开发者证书签名；1.19.4 登录改版包已重新签名。

## 1.19.0 导航重构与仪表盘天气

- 侧栏改为 6 个可折叠分组 + 底部设置：总览、运行、媒体与文件、基础设施、安全、智能；顶部页面搜索、移动端抽屉关闭按钮；导航项改为可聚焦按钮，管理员 23 页、运维 18 页、只读 16 页，深链 `?page=` 与权限矩阵保持兼容。
- 新增「接入与令牌」页：Token 列表、作用域、创建/轮换/吊销，MCP 只读开关与状态，告警 Webhook 状态/测试，以及最近接入活动。
- 仪表盘新增 140px hero：左问候卡随时间与登录身份更新，右天气卡使用 Open-Meteo 服务端代理并展示今天/明天/后天高低温；城市与单位由管理员在设置中选择，默认关闭，成功缓存 10 分钟、失败保留上次数据 30 分钟。
- 仪表盘健康总览汇总磁盘、容器、站点证书、备份和告警，每项带证据与跳转。
- 告警中心新增通知路由：Webhook、通知开关、静默时段、级别与来源过滤；设置页移除本地账号、操作审计、MCP 等重复入口，迁到用户与权限 / 审计 / 接入与令牌。
- 应用中心新增「部署预演」：生成 compose、端口/目录/重复部署检查、planId 与漂移 hash；AI 管家新增待确认 Procedure 计划队列。

## 1.18.5 按体检批次保留

- AI 优化清单改为按“一次体检”分组：保留**最新一次**和**前一次**，每次包含当次全部模型结果。
- 顶部「复制最新清单」只复制最新一次体检的全部模型清单，不再带上一次。
- 每次体检和单个模型都可单独清理；清理写入审计。
- 新增 `DELETE /api/ai/improvements/batch/:batchId`。

## 1.18.4 AI 清单保留策略

- 自动完善清单只保留最近 2 组，避免长期运行后列表无限增长。
- 每组的「清理本组」可单独删除任意一组，删除动作写入审计；模型配置与历史审计不受影响。
- 清理不存在的组返回 404，前端会拒绝旧版无标识记录。

## 1.18.3 打包修复

- FPK 的 `app.tgz` 现在携带根目录 `openapi.json` 与 `routes-manifest.json`，安装后 AI 管家读取到的契约元数据与当前版本一致，不再沿用旧目录残留的 1.17.1 文件。
- 资源版本统一为 `?v=1.18.3`。

## 1.18.2 修复

- 修复静态资源版本号混用：`web/index.html` 中残留的 `?v=1.9.0` 全部改为 `?v=1.18.2`，避免浏览器命中旧版模块缓存，导致告警/网络/AI 页面更新不生效。
- 原子 JSON 写入改为每进程独立临时文件，避免多实例误启时 `rename` 竞争导致 `ENOENT`；告警“全部已读”必须显式 `all:true`，未执行任务与多挂载盘不再被误判恢复。

## 1.18.1 更新重点

- 按 33 项清单继续加固：readyz 脱敏与 SSE 水位、告警状态/滞回恢复/已读审计、Procedure registry、能力键一致性、网络聚合、OpenAPI 二进制下载、Token 轮换与高危只读矩阵、发布门禁全文档扫描。

- **身份通道收紧（P0）**：`/api/session` 不再公开；新增 `/api/session/public` 只返回认证状态，不返回 `csrf/nav/role`。ai-internal 改为每次启动生成的 32 字节令牌（`DATA_DIR/ai-internal.token`，0600），仅 loopback + `GET` + 只读权限可用，无效令牌 403。
- **health/readiness 分层（P1）**：新增 `/api/healthz`（进程存活）与 `/api/readyz`（依赖可用，失败 503 + `Retry-After`）；`/api/compat` 每 60 秒实时复验，区分 `startup/live` 与未验证项。
- **guard 解耦（P1）**：ban_list 解析失败返回 `degraded + code + fixHint`，不再 `ok:true` 空列表；能力页增加 guard 探测。
- **最小告警集（P1）**：新增 swap、网卡 drops 增量、guard deny 增量、镜像数、任务长期未执行规则；支持 dry-run 预演、`resourceKey`、审计与诊断 Job；空态区分“未配置/未触发”。
- **Job 阶段与增量日志（P2）**：`phase` 进度、`logSince` 游标、`ETag` 304；compose up/down 纳入 Job，按 Pulling/Creating/Starting 推进阶段。
- **文件回收站 Procedure（P2）**：`delete/preview` + `delete/apply`，确认词 `TRASH`，hash 绑定 path/size/mtime/ino，审计带 `trashId`。
- **发布门禁（P2）**：`docs/pending.json` 登记 PENDING，`npm run release:gate` 校验 owner/targetVersion/impact/degrade/evidence；`npm run release` 默认 block。
- **验收**：`check` 184/0、`test` 168/0、`e2e:contract` 22/0、`accept:guard` 5/0、`accept:alerts` 12/0、`accept:jobs:incremental` 4/0。

## 1.17.1 更新重点

- **优化清单批量复制**：自动完善清单新增「复制全部」与每组「复制本组」，一键导出 Markdown；包含模型、时间、摘要、P1/P2 优先级、问题、改法、验收与风险，便于直接粘贴到 issue、文档或对话。

## 1.17.0 更新重点

- **AI 管家多模型按用途选择**：接管 fnbox 与 fnbox 优化各自可勾选 1–8 个模型，可同时开启，也可只开一个；旧单默认模型配置自动迁移。
- **接管多模型对话**：新增「管家对话」卡片，多选模型并行回答、按模型分卡展示；单个模型失败不影响其它模型，限流按实际模型调用数计。
- **fnbox 优化全范围读取**：规划上下文覆盖仪表盘、存储、Docker、告警、任务、作业、审计、账户、能力摘要与全部 270 条路由目录。
- **全部 GET API 可只读调用**：模型可先请求最多 8 个只读 API，服务端用进程内 admin 会话真实读取后回灌；仅允许 `public`/`*.read` JSON、禁止下载/流式/导出，全部写审计。
- **多模型体检**：每个优化模型独立生成改进清单并分组展示，失败隔离并落审计；验收 `npm run accept:terminal-ai` 37/0。

## 1.16.1 更新重点

- **管理员可查看明文 Key**：AI 管家模型卡新增「查看 Key」，点击后二次确认，服务端 `POST /api/ai/providers/:id/reveal` 返回单次明文；列表/状态仍只给掩码。
- **查看即审计**：每次查看写 `查看 AI 模型 Key`，标记 `danger`；响应 `Cache-Control: no-store`，界面 30 秒后自动隐藏，并可手动隐藏/复制。

## 1.16.0 更新重点

- **导航新增「智能」**：终端（受控 PTY、多皮肤/字体颜色）与 AI 管家（多模型、加密 Key、接管开关、终端 AI），均 admin-only。
- **终端**：`script` PTY + SSE/轮询双通道，4 会话上限、30 分钟空闲回收；`打开/输入/关闭` 全审计；ANSI 颜色渲染。
- **AI 管家**：最多 8 个 OpenAI-compatible 端点；AES-256-GCM 加密 Key、只掩码返回、连通测试；`takeover` 只授予只读上下文。
- **自动完善优化 fnbox**：开关打开后按 6–168 小时只读体检，生成 P0/P1/P2 改进清单；不自动改代码、不自动执行命令，实际落地仍走仓库测试门禁。
- 验收：`npm run accept:terminal-ai` 27/0（含 mock 模型成功路径）；`npm run check` 179/0、`npm test` 168/0、`npm run arch` 4/0、`npm run api:check` 通过；`npm run ui-check` 已覆盖终端/AI 两页六视口。

## 1.15.1 更新重点

- **媒体卡片视觉修复**：`app-grid` 最小列宽 270px，`≤900px` 两列、`≤700px` 单列；卡片标题单行省略，解决 768/1280 下 Emby 等标题逐字竖排。
- **目标机真机复验**：`xinz-fnos` 安装 1.15.1，六视口 × 20 页面 120 项检查无横向溢出、无空白；30 张目标机截图见 [`docs/screenshots/target-1.15.1/`](docs/screenshots/target-1.15.1/)。
- **升级注意**：静态资源可能命中 1.15.0 缓存，升级后强制刷新一次；`install-fpk` 不覆盖已有实例，自动更新使用 `install-local` 卸载重装并保留数据。
- 不改变 API v1、权限键、路由与数据格式，详见 [`docs/真机验收-1.15.1.md`](docs/真机验收-1.15.1.md)。

## 1.15.0 更新重点

- **工程底座收口**：`ROADMAP.md`、issue 模板、`docs/architecture-contract.md` + `npm run arch`、fnOS 兼容探测 + 启动自检、`docs/testing-matrix.md`。
- **导航与权限闭环**：67 个权限键、`GET /api/capabilities` / `GET /api/nav`、`admin/operator/viewer` 三角色、前端按角色隐藏导航、路由注册 fail-closed。
- **核心 API v1**：Docker / 文件 / 存储 / Job 四组 `/api/v1` 别名与统一 envelope，OpenAPI 17 条路径、21 个稳定错误码，`npm run api:check` 冻结字段。
- **Procedure 引擎**：`planId` 一次性 + 10 分钟 TTL；OpenResty 站点配置 `preview → 确认词 → 应用 → -t/reload → 失败回滚`；媒体根迁移同盘 rename / 跨盘 copy+hash。
- **媒体半自动化**：11 个影视生态项目依赖冲突、端口预检、Compose 片段生成（不下载、不安装、不拉镜像）。
- **地图诊断**：命中 → 站点/容器 → Top URI / 审计的纵向钻取，viewer 只读聚合。
- **阶段三治理**：MCP 默认关闭、8 个只读工具；SPDX SBOM；固定 mtime 的可复现 fpk；root 权限与废弃策略文档。
- 验收：`npm run check` 159/0、`arch` 4/0、`test` 168/0、`nav` 13/0、`rbac` 18/0、`api:check` 8/0、`accept:procedure` 18/0、`accept:jobs` 6/0、`accept:sse` 6/0、`mcp` 11/0、`accept:manage` 36/0、`accept:docker` 79/0，六视口 × 20 页面 UI 全绿；真实 fnOS 版本矩阵已在 1.15.1 完成目标机回归。

## 1.14.0 更新重点

- **容器重建**：只对 `fnbox.managed=1` 且非 Compose 的 fnbox 自建容器开放；可换镜像、重启策略、最大重试次数、CPU、内存，保留原端口、环境变量、挂载、网络、标签和入口命令。
- **预检与回滚**：`POST /api/docker/:id/rebuild` 支持 `dryRun` 返回脱敏命令、变更字段和沿用数量；实际重建先停旧容器、改名保留，`docker create/start` 失败会自动删除新容器、把旧容器改回原名并恢复运行。
- **保留 Docker 默认参数**：重建会沿用 `MemorySwap`、日志驱动/参数和镜像健康检查，不再把这些 daemon/镜像默认值误判为“高级参数”拒绝。
- 验收：`npm run check` 147/0，`npm test` 161/0，`accept:docker` 79/0；真实 NAS 重建见 `docs/验收-1.14.0.md`。

## 1.9.0 更新重点

- **媒体中心 · 飞牛影视生态**：内置 11 个 GitHub 项目索引，覆盖 AniBox、fntv-electron、FNTV、fnmedia-ext / Turbo / fnos_media_ext、撷引、fnos-media-suite、SmartStrm、飞影、danmu_api；按客户端 / 在线扩展 / 整理刮削 / 入库 STRM / 配套服务筛选，附发布页、文档与风险提示，不下载、不自动安装。
- **IP 访问地图**：离线世界/中国 SVG 底图，OpenResty / Nginx `access.log` 增量采集，本地 CSV 归属地，无在线瓦片、无外部 IP 定位 API、无 WebGL。
- 5 秒聚合 + 12 分钟内存环形窗口；SSE `map.tick` 增量推送，断线 5 秒轮询兜底；访问/拦截双档、5m/1h/24h、世界/中国视图。
- 新事件气泡 1.2 秒 × 3 次闪烁，半径按年龄衰减；点地域联动 `?province=` 命中抽屉；IP 入库掩 `/24`，viewer 仅见聚合，admin 导出需二次确认并写审计。
- Canvas 流星从 HUB 飞向新点位，1200ms 到达、22% 尾长、16 段隔段；帧耗时连续超限自动降低并发，后台标签页停止 rAF。
- 自动化验收：`node scripts/map-accept.mjs` 12 项全绿；`npm run check` 145/0，`npm test` 161/0。

完整说明见 [Release v1.9.0](https://github.com/seven-XINZ/fnbox/releases/tag/v1.9.0)、[`docs/map.md`](docs/map.md) 与 [`docs/验收-1.9.0.md`](docs/验收-1.9.0.md)。

## 1.8.0 更新重点

- **接管 OpenResty**：发现已运行的 OpenResty 容器，备份配置目录后接管其 `conf.d`；站点配置受控写入、`openresty -t` 校验、reload 生效，随时解除接管。只接管 OpenResty 容器，不接管 1Panel 面板，不 stop / rm 原容器。
- **目录候选与记忆**：安装目录不再用 `<datalist>`。`GET /api/docker/root` + `GET /api/paths/candidates` 返回 Docker 根目录、Compose 项目目录、存储池、AppData 与授权目录；安装抽屉改成候选卡片，多选后可将 Movies / TV / Music 分别挂到不同目录，选择写入 `settings.paths.byTemplate`。
- **镜像来源统一**：官方优先，社区显式免责。社区档未勾选返回 `403 EIMAGE_CONSENT`；`deploy.json` 记录 `imageSource` / `imageDigest`，卡片显示「社区镜像」。
- **全站定位跳转**：`FB.goto(path, anchor)` 切页 → 滚动居中 → 2 秒高亮。容器、镜像、网络、卷、应用、站点、证书、告警全部统一 `data-anchor`，不再用 `window.open` 冒充「查看」。
- **清理闭环**：镜像 / 网络 / 卷 / 构建缓存四类分开预演，逐项勾选、数量确认、按 ids 精确执行、逐项审计。镜像默认仅 dangling；卷逐卷 `inspect`，**不调用全量 `docker volume prune`**；1Panel 在用资源不列。
- **磁盘与配置**：概览新增磁盘占用卡（镜像 / 容器 / 本地卷 / 构建缓存）与 `daemon.json` 只读配置卡；「去修改」跳到设置页，不直接写 daemon.json。
- **运维底座**：统一 Job（并发 3、resourceKey 互斥、取消终态）、事件总线与 SSE Last-Event-ID、append-only 审计、`{ok,data,code}` 错误协议；媒体库新增命名审计、五类源探测、六组件探针、60 秒刷新去重与库类型锁；治理新增 operator/viewer、API Token、备份 manifest、服务端口白名单、通知模板白名单、健康趋势；编排新增 Procedure 四阶段与 ResourceSync diff/确认/回写，1Panel 相关接口只做只读快照与证书指纹校验，不切换、不接管面板；Web 层能力统一归入 OpenResty 接管。
- **继续保留**：root 运行（设置可关闭应用层 Root 权限）+ `server/lib/exec.js` 单点执行器、文件三档 scope 与回收站、SSE 实时刷新、六视口移动端适配、Ed25519 更新校验。

完整说明见 [Release v1.8.0](https://github.com/seven-XINZ/fnbox/releases/tag/v1.8.0)、[`docs/验收-1.8.0.md`](docs/验收-1.8.0.md) 与 [`docs/PR-1.8.0.md`](docs/PR-1.8.0.md)。

## 界面预览

| 仪表盘 | 系统监控 |
| --- | --- |
| ![](docs/screenshots/01-dashboard.png) | ![](docs/screenshots/02-monitor.png) |

| 应用中心 | 文件管理 |
| --- | --- |
| ![](docs/screenshots/04-apps.png) | ![](docs/screenshots/05-files.png) |

| 设置 | 告警中心 |
| --- | --- |
| ![](docs/screenshots/06-settings.png) | ![](docs/screenshots/08-alerts.png) |

| 移动端 390 宽 | 六视口自检 |
| --- | --- |
| ![](docs/screenshots/ui-390.png) | ![](docs/screenshots/ui-1024.png) |

## 功能总览

| 页面 | 能力 |
| --- | --- |
| 仪表盘 | CPU / 内存 / 负载 / 存储 / 网络实时卡片，双线趋势，一键体检，告警时间线，快捷入口（全部锚点跳转） |
| 系统监控 | 2 秒采样曲线、CPU 时间构成、进程排行与结束进程、磁盘 IO |
| 存储与硬盘 | 卷用量、块设备表、SMART 抽屉、TRIM、fnOS 存储池 |
| Docker | 容器 / 镜像 / 网络 / 数据卷 / 编排；创建、启停、重启、暂停、重命名、资源限制、删除、日志、stats、端口直达；编排项目日志与服务过滤；最近事件；磁盘占用卡；四类清理预演；daemon.json 读写卡 |
| 应用中心 | fnOS 已装应用、26 个服务模板、官方 / 社区镜像二选一、部署预览、Compose / 1Panel 容器来源识别 |
| 媒体中心 | 14 类组件、MoviePilot V3 全栈、多目录候选、硬件转码、API 连接、建库扫描、飞牛影视 token |
| 文件管理 | 三档 scope、面包屑与路径跳转、上传进度、新建、重命名、下载、搜索、文本预览、回收站 |
| 用户与权限 | fnOS 账号列表、当前身份、用户组；管理员改密走原生接口 |
| 网络 | 网卡地址与实时速率、路由、DNS、监听端口、ping、测速；多防火墙检测 |
| 站点运维 | 站点工坊、证书库、数据库、运行环境、编排模板、WAF 草稿、巡检报表 |
| 日志 | 应用与系统日志、行数切换、SSE 跟随、下载、清空应用日志 |
| 计划任务 | 5 段 cron 解析、中文描述、下次执行、立即运行、启停、输出留存 |
| 备份同步 | rsync 增量任务、镜像删除开关、执行历史、输出抽屉 |
| 告警中心 | CPU / 内存 / 存储 / 温度 / 负载阈值、10 分钟去重、事件、已读 / 清空 / 测试、Webhook |
| 联动引导 | 登录、实例纳管、安装配置、日常使用逐项核对 |
| 防护名单 | fnOS 原生 ipblocker 双名单、批量增删、粘贴导入、dry-run、审计 |
| 设置 | 访问密码、fnOS 原生接口、存储授权、10 套主题、刷新间隔、Webhook、审计、配置导出、更新 |

## Docker 运维闭环（1.6.0）

### 目录候选

```http
GET /api/docker/root
→ { dockerRoot, driver, storageDir, composeProjects[] }

GET /api/paths/candidates
→ [{ path, label, source, exists, writable, freeBytes, fsId, usedBy[] }]
```

- `source`：`docker-root` / `compose-dir` / `storage-pool` / `appdata` / `settings` / `manual`。
- 排序：Docker 根目录同级优先，其次按可用空间降序；同 `fsId` 分组展示。
- 默认：Docker 同级 `media`（存在则用），否则可用空间最大的可写候选。
- 校验：存在或可创建 → 可写 → GUARDED → 授权范围；与下载目录不同 `fsId` 时提示「qB/MP 硬链接失效，将走跨盘复制」。
- 记忆：`settings.paths.byTemplate[tplId]` 为数组，导出与迁移包含该字段。

### 镜像来源

| 来源 | 默认 | 标记 | 服务端 |
| --- | --- | --- | --- |
| 官方 | 是 | 推荐 | 使用 `officialImage`，按上游变量与端口 |
| 社区 / 自定义 | 否 | 非官方 · 使用者自担后果 | 必须 `riskAck`，否则 `403 EIMAGE_CONSENT` |

部署记录写入 `image`、`imageSource`、`communityNote`、`imageDigest`。fnbox **不按镜像名拦截，也不背书第三方授权、完整性与供应链**；生产环境建议官方镜像或自行构建并固定 digest。

### 定位跳转

```js
FB.goto('/docker', '#container-<id>');
```

- History 切页 → 等待两帧 → `scrollIntoView({ block: 'center' })` → `.flash` 2 秒。
- 目标异步渲染时用 `MutationObserver` 等待最多 3 秒，超时 toast「目标未就绪」。
- 锚点：`svc-` / `container-` / `image-` / `network-` / `volume-` / `site-` / `cert-` / `app-` / `alert-` / `docker-config`。
- 「查看」默认锚点跳转；外链按钮单独标「新窗口打开」。

### 清理未使用资源

| 类型 | 默认范围 | 额外确认 |
| --- | --- | --- |
| 镜像 | 仅 dangling；「全部未使用」需单独开关 | 开关文案写明会删除所有未被引用镜像 |
| 网络 | 仅未被容器引用；跳过 bridge/host/none 与 1Panel | 项目仍在运行时跳过 |
| 本地卷 | 仅匿名且 `LINKS=0`；命名卷逐项勾选 | 显示挂载点与项目，数量 + 命名卷二次确认 |
| 构建缓存 | 只清缓存，不影响镜像 | 按 `--filter id=` 逐条执行 |

```http
GET  /api/docker/prune/preview?kind=images|networks|volumes|builder
POST /api/docker/prune   { kind, ids: [...] }
```

- 空 `ids` 返回 400，禁止无 ids 全量执行。
- 执行后返回逐项成功 / 失败、`reclaimedEstimateBytes`、`dfDeltaBytes`、before / after。
- 审计记录 id / name / size、操作人 uid、耗时；失败项保留原因，成功项不回滚。

## 文件管理（1.5.0 起）

### 三档 scope

| scope | 范围 | 适合 |
| --- | --- | --- |
| `fnos` | 飞牛授权目录（`SS_ROOTS` / `paths.env` / 设置页） | 日常媒体、下载、文档 |
| `root` | 根目录 `/`，可浏览系统路径 | 系统配置排查、受控修改 |
| `all` | 全盘可写，顶栏显示红色警示 | 明确知道风险的高级用户 |

### 安全边界

- 危险目录：`/etc`、`/boot`、`/usr`、`/bin`、`/sbin`、`/lib`、`/lib64`、`/proc`、`/sys`、`/dev`、`/vol1/@appcenter`、`/vol1/@appdata`。
- 写入命中返回 `403 EGUARDED`；页面二次确认并显式 `override`，服务端写审计。
- 默认删除移动到 `data/trash/<ts>/`，页面「回收站」可还原；永久删除要求 `hard=true` 且 `confirm` 等于文件名。
- 符号链接只展示，不跟随；`/etc/shadow`、`/etc/gshadow`、`/root/.ssh` 不提供在线读取。
- 向 `/` 或系统分区上传 / 新建时提示「系统盘写满会导致 NAS 无法启动」，确认后才提交。
- `du` 仅对选中目录按需触发；列表默认 200 项 / 页；批量删除显示总大小。

## 安全模型

1. **运行身份**：`fpk/config/privilege` 固定 `run-as: root`；`fpk/cmd/main` 启动前断言 `id -u = 0`，否则 `report_failure` 退出，不静默降级。设置页提供「Root 权限」开关，管理员可关闭应用层系统特权；关闭后拒绝终端、根目录/全盘写入和变更类命令，只保留只读监控与 Docker 只读查询。该开关不改变进程身份。逐项用途与约束见 [`docs/privilege.md`](docs/privilege.md)。
2. **网络面**：只监听 `127.0.0.1:8621` 与 fnOS 注入的 unix socket，不监听 `0.0.0.0`。
3. **执行面**：`server/lib/exec.js` 是唯一外部命令入口；命令白名单、参数正则、超时、maxBuffer，禁止 `sh -c`。
4. **文件面**：服务端按 scope 解析绝对路径，不信任前端；危险目录需 override；默认软删。
5. **操作面**：删除、卸载、覆盖、清理走四步确认；`viewer` 写请求服务端 `403 READONLY`。
6. **审计面**：所有写操作与系统命令记录 uid；root 操作单独标记 `root: true`。

登录密码由浏览器 RSA-OAEP(SHA-256) 加密，私钥仅驻内存；会话 Cookie `HttpOnly`、`SameSite=Lax`，HTTPS 下加 `Secure` 与 HSTS。更新清单只从 GitHub HTTPS 读取，Ed25519 签名 + SHA256 双重校验。

详见 [`docs/SECURITY.md`](docs/SECURITY.md)。

## 安装与升级

### 应用中心安装

1. 从 [Releases](https://github.com/seven-XINZ/fnbox/releases) 下载 `fnbox_1.9.0_x86.fpk.tar.gz` 或 `fnbox_1.9.0_arm.fpk.tar.gz`，去掉 `.tar.gz` 后缀得到 `.fpk`。
2. fnOS 应用中心 → 手动安装 → 选择 `.fpk`。
3. 首次启动校验 `id -u = 0`；访问 `https://<NAS>:<网关端口>/app/fnbox`。

### 命令行安装

```bash
sudo appcenter-cli install-fpk /path/to/fnbox_1.9.0_x86.fpk -v 1
```

升级已安装版本：

```bash
mkdir -p /tmp/fnbox-1.9.0-stage
tar xzf fnbox_1.9.0_x86.fpk -C /tmp/fnbox-1.9.0-stage
sudo appcenter-cli install-local -d /tmp/fnbox-1.9.0-stage -a yes -v 1
```

### 目录

| 路径 | 用途 |
| --- | --- |
| `/vol1/@appcenter/fnbox` | 程序目录 |
| `/vol1/@appdata/fnbox` | 数据、Compose、回收站、审计 |
| `/vol1/@appconf/fnbox` | fnOS 应用配置 |

升级前建议备份 `@appdata/fnbox` 与 `@appconf/fnbox`。若 4443 网关 token 在重启后失效，从 fnOS 桌面重新打开 fnbox 或访问 `/app/fnbox/login`。

## 开发

```bash
npm run check                 # 静态检查
npm test                      # 实跑自检（临时端口 + 写操作）
node scripts/ui-check.mjs     # 六视口 Playwright 断言 + 截图
npm run release               # 构建 x86 + ARM
node scripts/sign-release.mjs # release/manifest.json 与 SHA256SUMS
```

要求 Node.js ≥ 18（目标机 Node 22）。Playwright 使用环境已有浏览器；可用 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指定 Chromium。

### 目录结构

```text
fpk/                 manifest、privilege、cmd/main、图标
server/
  index.js           单进程入口、路由与静态服务
  core/              auth / store / audit / paths / events / jobs
  lib/               exec（唯一命令入口）/ pathcatalog / dockercli / media / onepanel
  routes/            API：docker/paths/media/files/apps/storage/network/ops/...
web/
  index.html         单页外壳（侧栏 + 顶栏 + #view）
  ui.js              FB 基础库：图标、格式化、抽屉、弹窗、图表
  app.js             路由、API、顶栏、SSE、FB.goto、侧栏抽屉
  modules/           17 个页面模块（mount / refresh / cleanup）
data/catalog.json    应用模板
scripts/             check / selftest / ui-check / build-fpk / sign-release
docs/                SECURITY、media-stack、PR、验收记录
```

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `SS_PORT` | 8620 | TCP 监听端口（fpk main 传 8621） |
| `SS_HOST` | 127.0.0.1 | 绑定地址 |
| `SS_BASE` | /app/fnbox | 网关前缀，`/` 表示无前缀 |
| `SS_SOCKETS` | 空 | unix socket 列表，冒号分隔 |
| `SS_DATA_DIR` | var | 数据目录 |
| `SS_ETC_DIR` | etc | 配置目录 |
| `SS_AUTH_FILE` | etc/auth.env | 密码文件 |
| `SS_PATHS_FILE` | etc/paths.env | 授权目录持久化 |
| `SS_ROOTS` | 空 | 授权目录，冒号分隔（优先于文件与设置） |
| `SS_DEBUG` | 空 | 请求日志与异常堆栈 |

## 数据文件

`settings.json`、`tasks.json`、`backups.json`、`alerts.json`、`history.json`、`deploy.json`、`audit.json`、`trash.json`、`fnos-cred.json`(600)、`tokens/<host>_<port>_token.json`(600)、`stacks/<appId>/docker-compose.yml`、`trash/<ts>/`。

## 接口契约

- 统一 `/api/<域>/<动作>`；写操作要求 CSRF + admin，`viewer` 服务端 `403 READONLY`。
- 实时刷新只走 `/api/stream` SSE，不轮询、不整页 reload；滚动位置与筛选状态保持。
- 每页有空 / 加载 / 错误 / 无权限四态；删除、卸载、覆盖、清理四步确认。
- 前端只认 code：`EIMAGE_CONSENT` / `ENOTFOUND` / `EPARTIAL` / `EPERM` / `EGUARDED` / `READONLY`，不解析文案。
- 样式只使用 `web/tokens.css` 与 `web/app.css`；圆角 12 / 8 / 999 / 16，间距 8 的倍数。

## 移动端适配

- ≤900px：侧栏 `position:fixed`、宽 260px、`translateX(-100%)`，打开时遮罩 + `body overflow:hidden`。
- 顶栏标题单行省略；≤560px 隐藏重复胶囊与刷新/退出，收进「⋯」菜单。
- `100dvh`、`env(safe-area-inset-*)`、`overflow-x:hidden`、`.table-wrap` 内部横向滚动。
- 390 / 414 / 768 / 1024 / 1280 / 1920 六视口全部断言通过，截图位于 `docs/screenshots/`。

## 相关文档

- [安全模型](docs/SECURITY.md)
- [运行身份与 Root 权限开关](docs/privilege.md)
- [MCP 只读工具层](docs/mcp.md)
- [版本节奏与废弃策略](docs/deprecation.md)
- [部署与升级](docs/deploy.md)
- [飞牛影视 GitHub 生态](docs/media-ecosystem.md)
- [IP 访问地图](docs/map.md)
- [媒体栈与官方/社区镜像](docs/media-stack.md)
- [MoviePilot V3 全栈](docs/moviepilot-v3-stack.md)
- [飞牛影视登录鉴权协议](docs/fnos-media-auth.md)
- [1.8.0 PR 说明](docs/PR-1.8.0.md)
- [1.8.0 验收记录](docs/验收-1.8.0.md)
- [1.5.0 验收记录](docs/验收-1.5.0.md)

## 已知限制

- fnOS 私有 WebSocket 协议随系统版本可能变化；失败只影响原生数据页。
- 带宽测速依赖外网可达；离线环境会失败并提示。
- 社区镜像、第三方项目授权与上游供应链由使用者自行核验；fnbox 不做背书。
- Docker 清理的实际回收量以 `docker system df` 前后差值为准，`RECLAIMABLE` 只是估算。
- OpenResty 接管对象是容器配置：先备份、写入前 `openresty -t`、仅 reload；不停止、不重建容器，不接管 1Panel 面板本身。
- 1Panel 卸载仍要求确认词与影响清单；只卸载 1Panel，不删除 Docker 容器、Compose 或数据卷。

## License

MIT © 2026 seven/xinz
