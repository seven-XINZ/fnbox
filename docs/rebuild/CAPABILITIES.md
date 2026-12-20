# FnBox 能力清单与飞牛接口映射

> 状态：阶段 0 只读盘点。本文区分“代码中已存在”“本地可测”“NAS 真机已验证”“未验证/缺口”。未在当前重构分支复跑或未在 NAS 读回的能力，一律不得标记为真机完成。

## 1. 盘点范围与证据来源

| 来源 | 路径 | 用途 |
| --- | --- | --- |
| 服务端入口 | `src/server.ts` | HTTP/Unix Socket 路由、会话、CSRF、WebSocket、静态资源和 API 信封 |
| 配置 | `src/config.ts` | 版本、目录、Socket、T1/Docker Socket、允许根、计划 TTL |
| 能力探测 | `src/core/capabilities.ts` | T0–T5 能力层和缓存 |
| 原生桥 | `src/adapters/native.ts` | 官方 `fnos-cli 0.5.1` 受控桥、11 域和动作目录 |
| T5 适配器 | `src/adapters/t5.ts` | OAuth PKCE、令牌刷新、`/ogh/ac/w` 请求 |
| 动态页面 | `src/domain/pages.ts` | 后端页面分组、区块、能力依赖和动作模型 |
| OpenAPI | `openapi.json` | 100 路径、110 操作；不是完整服务端契约 |
| 前端路由 | `web/src/router/index.ts` | 显式 hash 路由和重定向 |
| 前端导航 | `web/src/config/navigation.ts` | 侧边栏分组、服务子树、动态页和隐藏 ID |
| 历史 QA | `docs/qa/`、`qa/full-inspection/output-1.6.4/` | 1.6.4 本地巡检和 NAS 冒烟历史证据 |

## 2. 当前运行架构

```text
浏览器 / 飞牛网关 iframe
  └─ Vue 3 + Vite + Pinia + Vue Router（hash 路由）
       └─ web/src/api/* 调用 /api/v1/*
            └─ Node.js HTTP/Unix Socket 服务（src/server.ts）
                 ├─ core/：会话、CSRF、错误、审计、存储、设置、计划、WebSocket
                 ├─ adapters/：T1 本地开放 API、T2 只读系统、T3 Docker、T4 旧适配器、T5 OAuth、native CLI、SSH
                 └─ domain/：应用中心、Docker、站点、文件、防火墙、媒体库、告警、通知、AI、备份等
```

关键运行事实（来自代码与历史 NAS 记录，当前重构分支未重新部署）：

- 应用以飞牛应用沙箱用户运行，不声明 root；`RUN_USER` 来自 `TRIM_RUN_USERNAME`。
- 网关模式下浏览器入口形如 `/app/fnbox/#/dashboard`；本地开发使用 Vite 与 Node 服务。
- 服务端可监听 `APP_DEST/app.sock` 与 `DATA_DIR/app.sock`，由 `FNBOX_SOCKETS` 覆盖。
- 生产身份只信任飞牛网关注入的 `X-Trim-Userid`、`X-Trim-Isadmin`、`X-Trim-Username`；`FNBOX_DEV_IDENTITY=1` 仅用于本地开发。
- 非 GET 请求校验 `X-Fnbox-Csrf` 与 `fnbox_csrf` Cookie；管理员操作额外调用 `requireAdmin`。

## 3. 能力分层

| 层 | 名称 | 代码判定 | 典型用途 | 边界 |
| --- | --- | --- | --- | --- |
| T0 | 应用自身兜底 | 恒为可用 | 读取应用 `var/`、`etc/`、自身配置和数据 | 不代表宿主系统权限 |
| T1 | 飞牛本地开放 API | `TRIM_API_TOKEN` 存在且 `/var/run/trim_open_gateway_apiscope.socket` 存在 | 本地 trim 开放接口、ACL、安全接口回退 | 依赖飞牛应用授权和 socket |
| T2 | 系统只读采集 | `/proc/stat` 可读 | CPU、内存、负载、磁盘、网络、进程、端口等 | 只读；不开放电源/重启/格式化 |
| T3 | Docker | `/var/run/docker.sock` 存在且 `docker.ping()` 成功 | 容器、镜像、网络、卷、Compose、日志、exec | Docker socket 等价高权限；写操作必须受控 |
| T4 | 旧实验适配器 | `t4.available()`，检查 `/usr/trim` | 历史兼容通道 | 不作为主路径，阶段 1 需确认是否可收敛 |
| T5 | 飞牛账号授权/原生执行面 | 当前 uid 存在有效 T5 会话 | OAuth PKCE、官方 `fnos-cli`、11 个原生域 | 令牌、scope、CLI 二进制和真机能力需验证 |

能力探测结果由 `GET /api/v1/capabilities` 输出，缓存 60 秒；`POST /api/v1/settings/probe` 可清缓存并重新探测。能力缺失时页面应显示原因、影响和下一步，不得用 mock 数据冒充真实状态。

## 4. 飞牛原生接口映射（代码内已存在）

`src/adapters/native.ts` 定义以下 11 个域。读取动作均通过官方 `fnos-cli` 白名单参数执行，`execFile` 不经 shell；T5 会话写入 `0600` 临时 profile，CLI 刷新后的令牌同步回 T5。

| 原生域 | 中文标签 | Scope | 代码内读取动作 | 重构关注 |
| --- | --- | --- | --- | --- |
| `app` | 应用中心 | `trim.appcenter.all` | `app list` | 应用列表、安装/卸载/更新动作需逐项核验确认与审计 |
| `docker` | Docker | `trim.docker.all` | `docker container ls --all`、`docker image ls`、`docker stats`、`docker compose ls` | 与 T3 双通道并存，需明确主备和降级顺序 |
| `files` | 文件 | `trim.file.read` | `file ls /vol1` | 只做读取域；文件写仍走应用授权根和计划 |
| `storage` | 存储空间 | `trim.storage.all` | `storage overview` | 存储/硬盘永远只读，不开放格式化/删除/电源 |
| `users` | 用户管理 | `trim.user.all` | `user list` | 当前以监控/只读为主；用户写能力需官方接口证据 |
| `logs` | 日志 | `trim.log.all` | `logger modules` | 日志读取与面板审计日志区分 |
| `download` | 下载 | `trim.download.all` | `download ls` | 代码有读取域，前端专用页面待确认/补齐 |
| `photos` | 相册 | `trim.photo.all` | `photos folders` | 代码有读取域，前端专用页面待确认/补齐 |
| `system` | 系统管理 | `trim.system.all` | `system info` | 系统信息只读；重启/关机不开放 |
| `network` | 网络 | `trim.system.all` | `monitor net` | D3.11-01 网络基础只读概览已收敛；防火墙/端口转发写走独立受控通道 |

动作风险等级：

- `read`：只读查询。
- `yellow`：可能改变运行状态或配置，需要明确提示和确认。
- `red`：高风险写操作，需要管理员会话、CSRF、`confirm=APPLY`、审计和读回。
- `black`：只允许飞牛原生入口，不在 FnBox 面板开放。

## 5. 用户要求范围 × 当前实现矩阵

状态定义：

- **已实现**：当前分支代码中存在页面/接口/测试或历史 QA 证据；仍需重构分支回归。
- **部分实现**：有后端或适配器能力，但前端、权限、审计、测试或真机验证不完整。
- **只读受控**：明确只允许读取/监控，不开放宿主写。
- **受控写**：存在写路径，但必须走计划、确认、审计、读回。
- **缺口/待核验**：当前盘点未发现完整实现，或必须在真机/官方文档中确认。

| 域 | 前端入口 | 后端/适配器 | 当前状态 | 阶段 1/2 重点 |
| --- | --- | --- | --- | --- |
| 应用中心 | `AppStorePage.vue`、`/appstore` | `appstore.ts`、`fnpack-sources.ts`、T5/native `app`、`/api/v1/appstore/*` | 已实现；安装预览/应用、源管理、fnpack 缓存和审计存在 | 核验 preview→APPLY→校验→安装→读回；禁止自动真实安装 |
| Docker | `DockerPage.vue` 及 `docker/*` Tab、`/docker` | `t3.ts`、`docker-overview.ts`、`docker-compose.ts`、`/api/v1/docker/*` | 已实现；容器/镜像/网络/卷/Compose/仓库/终端/exec 均有代码 | 逐项核验启停删、Compose 写、卷删除、exec 的权限/确认/审计 |
| 文件 | `FilesPage.vue`、`/files` | `files.ts`、`fs-safe`、T1、`/api/v1/files/*` | 已实现；浏览、上传下载、编辑、复制/移动/删除计划、ACL 检查 | 复核 realpath、授权根、路径穿越、大文件、复制/移动/删除计划和审计 |
| 存储 | `DynamicPage.vue`、`/storage` | `storage-monitor.ts`、T2/T5/native `storage` | 只读受控 | 保持只读；明确不提供格式化、挂载、电源、重启 |
| 用户 | `DynamicPage.vue`、`/users` | `users-monitor.ts`、T5/native `users`、T4 | 只读/监控为主 | 核验用户列表字段脱敏；不虚构用户创建/删除能力 |
| 日志 | `LogsPage.vue`、`/logs`、`/audit` | `logs/search`、`audit/export`、审计存储 | 已实现 | 区分系统日志、应用日志、审计日志；导出权限和脱敏 |
| 下载 | 未发现专用 Vue 页面 | native `download` 读取域、`/api/v1/native/read/download` | 部分实现/待核验 | 阶段 1 确认是否有下载管理 API；若无官方写能力，只做只读状态或明确引导 |
| 相册 | 未发现专用 Vue 页面 | native `photos` 读取域 | 部分实现/待核验 | 确认官方 CLI 返回结构和 scope；不抓取/删除相册文件 |
| 115 网盘 | FnBox 暂无专用页面 | NAS 独立应用 `/vol1/@appcenter/pan115`，本地 API 端口 19006；未接入 FnBox | 缺口/待评估 | 已只读确认第三方应用存在；若接入必须另立凭据、权限、CSRF、审计、计划确认和真机验收切片，不得把应用目录代码视为 FnBox 原生能力 |
| 系统 | `DashboardPage.vue`、`MonitorPage.vue`、`DynamicPage.vue`、`/hardware` | T2、`metrics.ts`、`system-monitor.ts`、T5/native `system` | 本地只读监控已收敛；NAS 真机字段待验 | D3.10-01 已做逐来源降级、五态和竞态取消；电源/重启/关机永远只读；系统版本/硬件/SMART 待真机抽样 |
| 网络 | `NetworkPage.vue`、`/network`、`AccessMapTab.vue`、`/map` | T2、`network-overview.ts`、`access-map`、`port-forwards`、native `network` | 部分实现/受控 | D3.11-01 已完成接口/流量/端口/路由/DNS 概览、降级和专用五态页；D3.13-04a 已收敛端口转发只读页，活动连接、NAT 真机抽样、IPDB/端口转发写路径分开验收 |
| 数据库 | `DatabasesPage.vue`、`/databases` | `databases.ts`、Docker exec、`/api/v1/databases/*` | 部分实现/受控 | D3.12-01 已补引擎感知写识别、参数引用、APPLY、超时截断和审计；D3.12-02 已补前端五态、查询反馈并移除页内容器写入口；真机抽样待 NAS |
| 宿主防火墙 | `FirewallPage.vue`、`FnosFirewallTab.vue`、`IpBlockerTab.vue`、`PortForwardTab.vue`、`/firewall` | `fnos-firewall.ts`、`firewall.ts`、`port-forwards.ts`、native/T5/T1/SSH 回退、`/api/v1/firewall/*` | 受控写；官方通道和 SSH 回退并存；端口转发当前只读 | D3.13-01 已加固 SSH 标准规则 APPLY/读回/审计；D3.13-02 已收敛 SSH Tab 状态；D3.13-03 已加固飞牛原生防火墙与 IP 封禁/自动规则 APPLY/读回/审计；D3.13-04a 已收敛端口转发只读五态，D3.13-04b 已加固 SSH 特权文件 active 校验和审计读回顺序；端口转发写/持久化、统一 plan 迁移和 NAS 真机抽样仍待 D3.13-04c；SSH 仅受控回退 |
| 站点接管 | `SitesPage.vue`、`CertsPage.vue`、`/sites`、`/certs` | `sites.ts`、`certs.ts`、`site-extras.ts`、`/api/v1/sites/*` | 部分实现/受控；站点、证书、DNS、模板、运行时、日志、备份已有代码，D3.14-01 已收敛模板/运行环境只读状态，D3.14-02a 已收敛日志/变更时间线状态，D3.14-02b 已收敛 DNS 列表状态，D3.14-02c-1 已收敛访问控制状态，D3.14-02c-2 已收敛备份恢复状态，D3.14-02c-3 已收敛面板日志状态，D3.14-02c-4 已收敛主配置/HTTPS/运行环境状态并补齐保存与证书应用读回，D3.14-03a 已为保存与批量证书应用补齐 APPLY 守卫，D3.14-03b-1 已为备份恢复补齐 APPLY 守卫，D3.14-03b-2 已为 Basic Auth 保存/关闭补齐 APPLY 守卫，D3.14-03b-3 已为日志清空补齐前端 APPLY 确认，D3.14-03b-4a 已为运行环境创建/生命周期/扩展/缓存补齐 APPLY 守卫，D3.14-03b-4b 已为模板保存/删除补齐 APPLY 守卫，D3.14-03b-4c 已为站点启停与批量动作补齐 APPLY 守卫，D3.14-03b-4d-1 已为 DNS 账户写动作补齐 APPLY 守卫，D3.14-03b-4d-2 已为 ACME 账户写动作补齐 APPLY 守卫，D3.14-03c-1 已接入 DNS 删除统一计划执行器，D3.14-03c-2 已接入证书删除统一计划执行器，D3.14-03c-3 已接入自签证书统一计划执行器，D3.14-03c-4 已完成计划参数密钥密封与 API 脱敏，D3.14-03c-5 已接入证书上传统一计划执行器，D3.14-03c-6 已接入 ACME 账户删除统一计划执行器，D3.14-03c-7 已接入 DNS 账户保存统一计划执行器，D3.14-03c-8 已接入站点模板删除统一计划执行器，D3.14-03c-9 已接入站点模板保存统一计划执行器，D3.14-03c-10 已接入运行环境创建统一计划执行器与 env 密封，D3.14-03c-11 已接入运行环境生命周期动作统一计划执行器，D3.14-03c-12 已接入站点 Basic Auth 保存/关闭统一计划执行器，D3.14-03c-13 已接入默认站点设置/清空统一计划执行器，D3.14-03c-14 已接入单站点启用/停用统一计划执行器，D3.14-03c-15 已接入站点批量启用/停用/删除统一计划执行器，D3.14-03c-16 已接入 ACME 账户创建/邮箱更新统一计划执行器，D3.14-03c-17 已接入站点备份创建/恢复统一计划执行器，D3.14-03c-18 已接入站点日志清空统一计划执行器，D3.14-03c-19 已接入站点配置保存统一计划执行器，D3.14-03c-20 已接入批量证书应用统一计划执行器，D3.14-03c-21 已接入 ACME 签发统一计划执行器，D3.14-03c-22 已补齐站点确定性回滚草案，D3.14-03c-23 已完成独立前端计划中心 | 继续补齐站点覆盖/新建向导、计划中心 390px 巡检、接管扫描、配置快照、证书私钥和 NAS 真机验收 |
| 告警 | `AlertsPage.vue`、`/alerts` | `alerts` 路由、规则/渠道/认领/关闭、`/api/v1/alerts/*` | 部分实现/受控；D3.15-01 已收敛五态、取消信号、403/能力态和管理员写门禁；D3.15-02 已补齐规则创建/更新 `YES`、删除 `APPLY` 的前后端确认闭环；D3.15-03 已补齐 Webhook 渠道读取、保存、清空、测试反馈和通知设置 `YES` 守卫；D3.15-04 已补齐站内通知显式去重和重复次数展示 | Webhook 失败重试/退避、告警历史、阈值评估、审计抽样和 NAS 真机验收仍待完成 |
| 通知中心 | `stores/notifications.ts`、`api/notifications.ts`、顶栏通知 | `notifications.ts`、WebSocket 广播、`/api/v1/notifications/*` | 已实现站内通知、未读/已读/删除、WS 实时刷新和显式 dedupKey 窗口合并；Webhook 测试已密封存储 | Webhook 失败重试/退避、渠道失败历史和外部渠道适配仍需扩展核验；ClawBot/Koishi 等渠道在阶段 1 搜索确认，不得凭需求假设已存在 |
| 统一计划中心 | `PlansPage.vue`、`/plans`、`web/src/api/plans.ts` | `plans.ts`、`plan-executors.ts`、`plan-verification.ts`、`rollback-draft.ts`、`/api/v1/plans/*` | 本地前端闭环已实现；后端统一计划内核已覆盖站点等域 | 列表/详情/执行/取消/核验/回滚草案创建均走后端权限、CSRF、TTL、乐观锁、确认词和审计；回滚草案不自动执行；390px 与真机 QA 待补 |
| 联动媒体库 | `MediaLibraryPage.vue`、`/medialib` | `media-library.ts`、`media-stack-inspection.ts`、`media-stack-guides.ts`、`/api/v1/media-library/*` | 已实现巡检/引导/Compose 预览/计划应用 | 保持不读容器密钥、不擅自启停/改写；应用计划需确认和读回 |
| AI 面板 | `AiAssistantPanel.vue`、`/settings` AI 卡片 | `ai/*`、`ai/tools.ts`、`ai/plan-draft.ts`、`/api/v1/ai/*`、`/api/v1/settings/ai` | 已实现；1.6.4 已把 AI 配置迁入面板并移除额外管理员口令 | 复核工具白名单、写操作计划、密钥不落 URL/日志/AI 上下文、审计和通知 |

## 6. 前端信息架构现状

### 6.1 显式路由

- 总览：`/dashboard`、`/alerts`、`/guide`
- 运行/服务：`/docker`、`/databases`、`/sites`、`/certs`、`/tasks`、`/backups`
- 媒体与文件：`/files`、`/medialib`
- 基础设施：`/monitor`、`/logs`、`/network`、`/storage`、`/hardware`、`/map`
- 安全：`/guard`、`/firewall`、`/audit`
- 应用与 AI：`/appstore`、`/automate`
- 系统：`/terminal`、`/settings`、`/credentials`
- 兼容重定向：`/security → /guide`、`/apps → /docker`、未知路径 → `/dashboard`

### 6.2 导航配置

- `NAV_GROUP_META`：总览、应用、服务管理、媒体与文件、基础设施、安全、系统与设置。
- `SERVICE_NAV_TREE`：网站、Docker、数据库、终端；网站和 Docker 子项复用同页 Tab。
- `DYNAMIC_PAGES`：`assistant`、`insight`、`reports`、`governance`、`openapi`、`native`、`media`、`shares`、`users`、`access`。
- `SIDEBAR_HIDDEN_IDS`：`apps`、`security`、`media`、`openapi`、`native`、`audit`、`backups`；这些页面仍保留路由、命令面板或后端导航入口。
- `MIGRATED_PAGE_IDS` 列出 32 个已迁移页面 ID，供导航迁移测试使用。

## 7. 后端动态页面模型

`src/domain/pages.ts` 中 `PAGE_GROUPS` 与前端导航基本对应：

1. 总览：`dashboard`、`alerts`、`guide`
2. AI：`assistant`、`insight`、`reports`、`automate`、`governance`
3. 应用：`appstore`、`apps`、`openapi`、`native`
4. 服务管理：`docker`、`databases`、`sites`、`terminal`、`tasks`、`backups`
5. 媒体与文件：`media`、`medialib`、`files`
6. 基础设施：`storage`、`shares`、`network`、`monitor`、`map`、`logs`
7. 安全：`users`、`security`、`guard`、`firewall`、`audit`、`access`
8. 系统与设置：`hardware`、`credentials`、`settings`

页面区块类型包括：`stats`、`table`、`list`、`text`、`energy`、`checks`、`form`、`actions`、`chart`、`bars`、`browser`、`chat`、`ai-assistant`、`search`、`t5`、`store`。重构时应保留动态渲染能力，但阶段 1 要先建立区块动作到 API/权限/审计的映射，避免前端按钮与后端契约漂移。

## 8. 目录结构现状与重构目标

### 8.1 当前主要目录

```text
cmd/                         FPK 安装、升级、启动、停止、卸载脚本
config/                      应用权限与资源声明
wizard/                      安装与配置向导
src/                         Node 服务端
  adapters/                  T1/T2/T3/T4/T5/native/SSH 等外部通道
  core/                      配置、错误、存储、审计、会话、设置、计划、WS 等内核
  domain/                    业务域模块
  ai/                        AI 工具与计划草稿
  server.ts                  HTTP/Unix Socket 组合根与路由分支
web/src/
  api/                       前端 API client
  components/                通用组件、布局、图表、弹窗、抽屉、状态视图、数据表格、危险确认、复制/密钥输入/多行密钥输入
  composables/               API 异步状态、密钥限时揭示、统一剪贴板、自动刷新等前端内核
  composables/               自动刷新、异步状态、限时揭示、剪贴板等组合式逻辑
  pages/                     页面与页面级 Tab/弹窗
  stores/                    Pinia store
  config/                    导航等静态配置
  router/                    Vue Router
tests/                       单元、契约、集成测试
scripts/                     构建、UI 体检、FPK 打包
docs/rebuild/                本次重构进度与契约文档
```

### 8.2 目标结构方向（阶段 2 后逐步迁移，不一次性重写）

```text
src/
  server.ts                  仅保留 HTTP 组合根、中间件和路由注册
  core/                      认证、CSRF、错误、信封、审计、计划、确认、配置、WS、存储
  adapters/                  外部系统适配，不承载业务编排
  domains/
    appcenter/ docker/ files/ storage/ users/ logs/ download/ photos/
    system/ network/ databases/ firewall/ sites/ alerts/ notifications/
    medialib/ ai/
web/src/
  shared/                    通用 API、弹窗、确认、密钥、复制、表格、空错态
  domains/<domain>/          页面、组件、API client、store、测试
```

迁移原则：

- 先补契约和测试，再移动代码；每一步可运行、可回滚。
- 不一次性生成整个项目；每个小任务只改一个可验证切片。
- 不删除旧面板数据，不自动卸载旧应用，不修改宿主系统文件。
- 产品界面、新增文档和代码注释不得出现其他同类面板名称。

## 9. 阶段 0 能力结论

- 现有 FnBox 已覆盖用户要求中的大部分高频域，但完成度不均：Docker、站点、文件、防火墙、媒体库、告警、通知、AI 已有较完整代码；下载、相册主要停留在原生读取域；百度网盘已按用户要求移除；NAS 上的 115 网盘是独立第三方应用，尚未接入 FnBox；用户、存储、系统以只读监控为主。
- 最大工程风险不是“从零开发”，而是：服务端路由集中在 `server.ts`、OpenAPI 漂移、动态页面与前端专用页面并存、敏感配置揭示/复制/审计契约需要统一、真机能力未在重构分支重新验证。
- 阶段 1 必须把“代码存在”推进为“路由—权限—审计—测试—前端入口—验收状态”六列矩阵；没有测试或读回证据的能力保持 UNVERIFIED。

## 10. 阶段 3 逐域实现进展

### 10.1 D3.1-01 应用中心首批页面级收敛（2026-12-18）

- 前端入口：`web/src/pages/AppStorePage.vue`，覆盖官方应用、GitHub 源、fnpack 源、应用详情、fnpack 安装预览、GitHub 安装和手动 FPK 安装。
- 已完成：首次加载/错误/空态接入 `StateView`；安装、更新、卸载、手动 FPK 红色动作接入影响说明和 `APPLY`；启动、停止、重启黄色动作接入 `YES`；手动 FPK 改为先确认后上传。
- 后端边界：`src/domain/appstore.ts` 保留管理员/CSRF、动作白名单、红/黄确认词、原生应用中心调用、`appstore.action`、`appstore.github.install`、`appstore.upload.install` 审计；上传路由保留文件名校验、`.fpk` 校验、大小限制和 `appstore.upload` 审计。
- 测试证据：`tests/contract.test.mjs` D3.1-01 用例；`npm run build:web` 成功；契约 23/23、UI 100/100、完整 `npm test` 329/329。
- 未完成/不得宣称：GitHub/fnpack 源管理页状态与提交态迁移、fnpack 预览执行 UI 全量验收、图标代理真机验证、安装/更新/卸载结果读回、NAS 浏览器级高危取消和只读巡查；真实安装/卸载仍为 BLOCKED，等待用户明确批准。

### 10.2 D3.1-02 应用中心源管理收敛（2026-12-18）

- 前端入口：`AppStorePage.vue` 的“源管理”Tab 与“GitHub 源”Modal。
- 已完成：fnpack 源加载/错误/空态、错误重试、同步/编辑/启停/删除提交态；GitHub/fnpack 源删除影响说明、目标信息、审计说明和删除中状态；GitHub 源空态接入 `StateView`。
- 后端边界：fnpack 源 CRUD/同步继续走注册器路由、CSRF、管理员和 `src/domain/fnpack-sources.ts` 审计；源删除不触发应用卸载，源同步不触发安装。
- 测试证据：契约测试 D3.1-02；typecheck 0、`build:web` 成功、契约 24/24、完整 `npm test` 330/330。
- 未完成/不得宣称：fnpack 预览/执行弹窗深度验收、源同步失败读回、外部 URL/内网策略真机验证、真实源同步/删除和应用安装；这些操作仍需后续切片或用户批准。

### 10.3 D3.1-03 fnpack 安装预览与执行读回（2026-12-18）

- 前端入口：`AppStorePage.vue` 的 fnpack 安装预览 Modal。
- 已完成：预览加载/失败重试、风险/回滚/写路径展示、`APPLY` 输入、执行错误内联、执行中禁取消/防重复、成功读回面板；成功面板展示后端 `readback`、耗时和安装路径，读回缺失时提示刷新列表。
- 后端边界：`previewFnpackInstall()` 保持只读预览；`applyFnpackInstall()` 校验 `APPLY`、重新预览、下载校验、受控落盘、官方安装、失败审计、`app list` 读回和成功审计。
- 测试证据：契约测试 D3.1-03；typecheck 0、`build:web` 成功、契约 25/25、完整 `npm test` 331/331。
- 未完成/不得宣称：真实 fnpack 安装、更新、卸载、NAS 浏览器点击和真机读回；D3.1-04 继续做域验收矩阵和只读巡查清单。

### 10.4 D3.1-04 应用中心本地验收与 NAS 只读清单（2026-12-18）

- 代码与权限：`/api/v1/appstore/action`、`/github-install`、`/upload`、`/fnpack-install/preview`、`/fnpack-install/apply`、GitHub 源写路由均在注册器声明 `admin: true`、`csrf: true`，处理器内保留 `verifyCsrf()`/`requireAdmin()` 纵深校验；`appAction()` 还要求 T5 `trim.appcenter.all` 能力，红色动作要求 `APPLY`、黄色动作要求 `YES`。
- 错误与审计：原生 CLI 失败时写 `appstore.action` 失败审计并返回脱敏后的 `FNBOX_CAPABILITY`；GitHub 安装、FPK 上传、fnpack 安装分别写 `appstore.github.install`、`appstore.upload.install`、`appstore.fnpack.install`；CSRF/管理员拒绝由统一中间件写 `authz.denied` 安全事件。
- 图标代理：`GET /api/v1/appstore/icon` 仅允许 HTTPS 且主机属于 `appcenter-static.fnnas.com`、`github.com`、`avatars.githubusercontent.com`；跟随重定向后再次校验最终主机，校验图片 MIME、64B–5MB 大小，缓存文件以 0600 写入；非法 URL、HTTP、非白名单主机和伪装域名返回 404 且不写缓存。
- 测试证据：新增 `tests/unit/appstore-action.test.mjs`（确认词先于 CLI、成功动作审计）、`tests/integration.test.mjs` D3.1-04 图标白名单用例；契约测试 26/26；完整 `npm test` 334/334、UI 100/100、`npm run build` 成功。
- 本地验收结论：应用中心域的前端状态、确认词、后端权限/审计/错误路径、fnpack 预览执行闭环和图标 SSRF 防护在重构分支已有自动化证据；但“NAS 真机全功能巡查”和真实安装/更新/卸载仍未完成，不能标记为真机验收 DONE。

NAS 只读巡查清单（恢复/安装 fnbox 后执行；当前不得自动安装）：

1. SSH 只读入口：`ssh -i ~/.ssh/fnbox_nas -p 22 seven@www.xinz.fun`。
2. 应用中心状态：`sudo -n /usr/local/bin/appcenter-cli list`、`sudo -n /usr/local/bin/appcenter-cli status fnbox`、`sudo -n /usr/local/bin/appcenter-cli check fnbox`。
3. 目录与数据：`ls -ld /vol1/@appcenter/fnbox /vol1/@appdata/fnbox /vol1/@appconf/fnbox /var/apps/fnbox/target`；只读取目录和日志，不删除、不覆盖。
4. 本机健康：应用运行后执行 `curl -sS --max-time 10 http://127.0.0.1:8621/api/health`；网关入口 `https://www.xinz.fun:4443/app/fnbox/api/health` 需按飞牛网关鉴权结果记录，不能把网关 `invalid token` 误判为应用健康。
5. 浏览器巡查：应用中心列表、详情、GitHub 源、fnpack 源、源同步/编辑/启停/删除弹窗、fnpack 预览、手动 FPK 确认、红/黄动作取消与错误态；只点击取消/只读刷新，不输入 `APPLY`/`YES` 执行真实写操作。
6. 移动端与控制台：390px 视口检查卡片/抽屉/弹窗、复制与小眼睛、加载/空/错/权限态，采集 `pageerror`、失败网络请求和控制台错误。
7. 真机写操作边界：安装、升级、卸载、启停、源删除/同步、FPK 上传均必须先出 plan、影响说明、备份/回滚和用户手动确认词；自动模式不代填确认词。

2026-12-18 只读核查结果：`appcenter-cli list` 无 `fnbox`，`status fnbox=noinstall`，`check fnbox=Not Installed`；`/vol1/@appcenter/fnbox`、`/var/apps/fnbox`、`/var/apps/fnbox/target` 不存在；`/vol1/@appdata/fnbox` 与 `/vol1/@appconf/fnbox` 仍保留历史数据、审计、源和站点元数据。该状态下 NAS 浏览器巡查 BLOCKED；恢复安装前必须先备份现有 `/vol1/@appdata/fnbox` 与 `/vol1/@appconf/fnbox`，并由用户明确批准安装方式。

### 10.5 D3.2-01 Docker 容器动作确认（2026-12-18）

- 前端入口：`web/src/pages/DockerPage.vue` 的容器列表、移动卡片、批量操作栏和容器菜单。
- 已完成：单个容器启动使用 `YES`；停止、重启、删除使用 `APPLY`；批量启动/停止/删除使用对应确认词。确认弹窗展示目标容器、容器 ID、服务中断/数据保留边界、后端 CSRF/管理员/审计说明；批量弹窗展示前 5 个容器名、数量和“逐个执行、单个失败不回滚已成功动作”的语义。
- 后端边界：`POST /api/v1/native/action` 注册器要求管理员和 CSRF；处理器在调用 `nativeExecute()` 前按原生动作风险校验：yellow 必须 `YES`，red 必须 `APPLY`。`docker.container.start` 为 yellow，`docker.container.stop/restart/rm` 为 red；原生执行结果继续写审计。
- 错误处理：确认词缺失/错误返回 `FNBOX_PRECONDITION`，不调用 Docker CLI；前端执行失败保留 toast 错误并刷新列表；批量动作统计成功/失败数量，不把部分失败伪装成全部成功。
- 测试证据：新增 D3.2-01 集成测试覆盖 start 缺 `YES`、stop 错用 `YES`、restart 缺 `APPLY`；契约测试 27/27；完整 `npm test` 336/336、UI 100/100、build 成功。
- 未完成/不得宣称：镜像、卷、网络、Compose、仓库、设置、日志、exec/终端归属和 Docker 真机巡查尚未完成；真实容器启停、重启、删除和批量写操作仍需用户批准，自动模式不代填确认词。

### 10.6 D3.2-02a Docker 数据卷创建/删除（2026-12-18）

- 前端入口：`web/src/pages/docker/VolumesTab.vue` 的创建卷弹窗、卷列表、移动卡片和删除操作。
- 已完成：创建数据卷必须在全局危险确认弹窗输入 `YES`；删除数据卷必须输入 `APPLY`。删除影响说明包含卷名、挂载点、当前挂载容器、卷内数据不可恢复、Docker 可能因仍被挂载而拒绝删除，以及后端管理员/CSRF/审计边界。
- 后端边界：`POST /api/v1/docker/volumes` 与 `POST /api/v1/docker/volumes/:name/delete` 均保留注册器 `admin+csrf` 和处理器内重复守卫；确认词校验位于 Docker 能力探测和适配器调用之前。创建/删除成功与失败均写 `docker.volume.create`、`docker.volume.delete` 审计。
- 错误处理：缺失/错误确认词返回 HTTP 412 `FNBOX_PRECONDITION`；前端提交中禁用按钮，失败保留 toast 并刷新列表，卷错误态迁移到 `StateView`。
- 测试证据：新增集成测试覆盖创建/删除缺失与错误确认词；契约测试 28/28；完整 `npm test` 338/338、UI 100/100、build 成功。
- 未完成/不得宣称：镜像/网络页面收敛、Compose/仓库/设置、卷挂载容器真机读回、Docker 卷创建/删除真机执行尚未完成；真实卷写操作必须单独 plan、影响说明、用户输入确认词、执行、读回和审计。

### 10.7 D3.2-02b Docker 镜像/网络动作收敛（2026-12-18）

- 前端入口：`web/src/pages/docker/ImagesTab.vue`、`web/src/pages/docker/NetworksTab.vue`。
- 已完成：镜像拉取/导入/导出接入 `YES`，镜像删除/悬空清理接入 `APPLY`；网络创建/连接/断开接入 `YES`，网络删除接入 `APPLY`。确认弹窗展示动作标识、目标对象、镜像重建/网络中断影响、后端管理员/CSRF/审计边界。
- 状态与提交：镜像和网络错误态迁移到 `StateView`；网络列表继续使用 `DataTable` 与 `Drawer`；移动卡片操作按钮在提交中禁用，避免重复点击。
- 后端边界：动作仍走 `/api/v1/native/action`，注册器和处理器双重管理员/CSRF 校验，确认词在原生执行器前校验；新增集成测试覆盖 `docker.image.rm`、`docker.network.rm`、`docker.network.create` 的缺失/错误确认词。
- 测试证据：契约测试 29/29；完整 `npm test` 340/340、UI 100/100、build 成功。
- 未完成/不得宣称：Compose/仓库/设置、镜像详情结构化、网络详情真机读回和 Docker 真机写操作尚未完成；真实镜像删除/清理、网络连接/断开/删除必须等待用户批准。

### 10.8 D3.2-03a Compose/仓库/设置基础收敛（2026-12-18）

- 前端入口：`web/src/pages/docker/ComposeTab.vue`、`web/src/pages/docker/RegistryTab.vue`、`web/src/pages/docker/SettingsTab.vue`。
- 已完成：Compose 项目创建、启动、重启、构建接入 `YES`，停止、清理、删除接入 `APPLY`；仓库搜索结果拉取接入 `YES`。弹窗展示项目/镜像目标、动作标识、服务中断、磁盘占用、后端管理员/CSRF/审计边界。
- 状态与提交：Compose、仓库和 Docker 设置错误/加载态迁移到 `StateView`；Compose 移动卡片按钮在提交中禁用；Docker 设置保持只读，不提供 daemon.json 写入或电源/重启入口。
- 后端边界：Compose 原生动作继续走 `/api/v1/native/action`，确认词在执行器前校验；新增集成测试覆盖 `docker.compose.delete/stop` 缺失/错误确认词。
- 测试证据：契约测试 30/30；完整 `npm test` 342/342、UI 100/100、build 成功。
- 未完成/不得宣称：Compose YAML 保存/升级重建、备份回滚、日志截断重试、镜像/网络详情结构化和 NAS 真机验收尚未完成；真实 Compose/镜像写操作必须等待用户批准。

### 10.9 D3.2-03b Compose 编辑器安全收口（2026-12-18）

- 前端入口：`web/src/pages/docker/ComposeEditorModal.vue`，由 Compose 列表“编辑 YAML”打开。
- 已完成：保存 YAML 与保存并升级重建均要求 `APPLY`；影响说明覆盖项目/文件、备份、写后回读、服务中断、升级步骤和部分失败不自动回滚。编辑器加载/错误态使用 `StateView`，提交期间禁用保存和升级按钮。
- 后端边界：保存与升级路由均要求管理员、CSRF、Docker 能力和 `confirm=APPLY`；保存域校验 YAML、路径、大小和 `/vol` 范围，写前备份到 `data/compose-backups/<project>/`，写后重新读取比较内容，并写 `docker.compose.file.save` 审计。
- 测试证据：契约测试 31/31；完整 `npm test` 343/343、UI 100/100、build 成功。
- 未完成/不得宣称：真实 Compose 文件写入、升级重建、备份恢复、升级步骤真机读回和 NAS Docker 验收尚未执行；自动模式不代填 `APPLY`。

### 10.10 D3.2-03c Docker 日志/详情状态（2026-12-18）

- 前端入口：`web/src/pages/DockerPage.vue` 容器日志弹窗、`web/src/pages/docker/ImagesTab.vue` 镜像详情弹窗。
- 已完成：容器日志新增独立错误态、重新读取、读取中禁用和 `StateView`；镜像详情新增加载/错误/重试状态，避免错误 JSON 被当作详情渲染。
- 测试证据：契约测试 32/32；完整 `npm test` 344/344、UI 100/100、build 成功。
- 未完成/不得宣称：日志截断/流式追踪、容器/镜像/网络详情字段结构化、Docker 能力缺失降级、NAS Docker 真机只读和写操作验收尚未完成。

### 10.11 D3.3-01 文件计划确认词闭环（2026-12-18）

- 前端入口：`web/src/pages/FilesPage.vue` 的复制、移动、删除、回收站恢复、彻底删除操作。
- 已完成：先创建文件计划，再展示摘要、影响和回滚；复制/移动/恢复要求 `YES`，删除/彻底删除要求 `APPLY`；删除按钮有提交态。
- 后端边界：`src/domain/plans.ts` 在文件计划执行前按风险校验确认词；缺词/错词返回 412，不执行、不写成功审计。集成测试覆盖文件删除缺 `APPLY` 的拒绝路径。
- 测试证据：契约测试 33/33；集成测试 98/98；完整 `npm test` 346/346、UI 100/100、build 成功。
- 未完成/不得宣称：文件浏览统一状态、上传覆盖/在线保存确认、ACL/realpath/符号链接/空字节专项、回收站恢复真机读回和 NAS 文件写操作尚未完成。

### 10.12 D3.3-02 文件直写与状态视图（2026-12-18）

- 前端入口：`web/src/pages/FilesPage.vue` 文件上传、覆盖上传、在线文本编辑、文件浏览和回收站。
- 已完成：普通上传要求 `YES`，覆盖上传要求 `APPLY`，在线保存要求 `YES`；弹窗展示影响、确认词和提交态。文件浏览/回收站的加载、空态、错误和重试迁移到 `StateView`。
- 后端边界：上传与在线保存路由在写盘前校验确认词；缺词/错词返回 412 且不写盘，成功后继续写 `file.upload` / `file.content.save` 审计。
- 测试证据：契约测试 34/34；集成测试 99/99；完整 `npm test` 348/348、UI 100/100、build 成功。
- 未完成/不得宣称：ACL/realpath/符号链接/空字节/超大文件专项、搜索、下载审计、回收站恢复真机读回和 NAS 文件写操作尚未完成。

### 10.13 D3.3-03 文件路径安全（2026-12-18）

- 前端入口：文件浏览、在线编辑、上传和下载均受同一后端路径边界保护。
- 已完成：`safePath()` 拒绝空字节、`..`、非绝对路径和根外 realpath；集成测试覆盖空字节、符号链接越界、上传绝对路径越界和 2MB 在线保存上限。
- 后端边界：在线保存 JSON body 上限 3MB，业务内容上限 2MB；超限返回 400 且原文件不变。
- 测试证据：契约测试 35/35；集成测试 100/100；完整 `npm test` 350/350、UI 100/100、build 成功。
- 未完成/不得宣称：ACL 授权目录真机验证、文件搜索、下载审计、回收站恢复读回和 NAS 文件写操作尚未完成。

### 10.14 D3.4-01 存储与电源只读边界（2026-12-18）

- 前端入口：`web/src/router/index.ts` 的 `/storage` 路由与 `web/src/pages/DynamicPage.vue` 存储动态页；`web/src/pages/MonitorPage.vue` 提供系统监控只读快照。
- 已完成：存储页固定展示只读边界，明确不提供格式化、挂载、卸载、存储池变更、快照删除、关机或重启；页面不渲染动作区。
- 后端边界：`src/domain/plans.ts` 在计划创建前拒绝 `storage.*`/`power.*`，`planKinds()` 过滤这些类型；`src/adapters/native.ts` 移除 `storage.mount`/`storage.umount`，并在执行器入口对电源和非只读存储动作纵深拒绝。
- 测试证据：契约测试 36/36；集成测试 101/101；完整 `npm test` 352/352、UI 100/100、build 成功。
- 未完成/不得宣称：SMART/温度、RAID/LVM、inode 和块设备的 NAS 真机证据尚未采集；存储监控在真实 fnOS 上的能力降级、只读 SSH/官方 API 映射和电源记录展示仍需恢复 NAS 后验收。

### 10.15 D3.5-01 用户域只读与权限收敛（2026-12-18）

- 前端入口：`/users` 动态页（`DynamicPage.vue` + `src/domain/pages.ts` 的 `users` 区块）。
- 已完成：用户页固定只读边界，不绑定用户写动作；`GET /api/v1/pages/users` 收紧为管理员门禁；T4 与 SSH 只读监控继续展示账号、组、会话、SMB 用户、sudo/wheel 和 sudoers 规则。
- 后端边界：移除未取得真机证据的 `users.add/mod/set-admin` 原生动作，执行器入口对非只读 `users.*` 纵深拒绝；用户监控不读取 `/etc/shadow`，不回传 passwd 哈希。
- 测试证据：契约测试 37/37；集成测试 102/102；用户监控单测 3/3；完整 `npm test` 355/355、UI 100/100、build 成功。
- 未完成/不得宣称：飞牛账号、角色、共享授权、配额、登录设备和管理员角色的官方写能力尚未验证；NAS 真机用户/sudoers/SMB 只读证据、普通用户前端 403 展示和真实账号体系映射仍待恢复后验收。

### 10.16 D3.6-01 日志查询与审计导出收敛（2026-12-18）

- 前端入口：`/logs` 页面（`web/src/pages/LogsPage.vue`），包含系统事件、操作审计、配置变更三个本地日志来源。
- 已完成：日志页接入 `StateView`，区分加载、空态、错误和 403；非管理员隐藏审计/变更页签与审计导出按钮；查询关键字、日期范围和 200 条上限传入后端。
- 后端边界：`/api/v1/logs/search` 校验 `q<=200`、`limit=1..200`、`from/to` 日期格式和顺序；`audit/changes` 保持管理员门禁；`/api/v1/audit/export` 保持管理员专属并写 `audit.export`，审计记录经 `audit()` 递归脱敏。
- 测试证据：契约测试 38/38；集成测试 103/103；完整 `npm test` 357/357、UI 100/100、build 成功。
- 未完成/不得宣称：当前 `events/audit/changes` 是面板本地 JSONL 日志，不等同 fnOS 全量系统日志；应用日志官方来源、实时流式追踪、导出文件格式、日志保留策略和 NAS 真机导出读回仍待恢复后验收。

### 10.17 D3.7-01 下载域只读收口（2026-12-18）

- 前端入口：新增 `/downloads` 动态页，位于“媒体与文件”导航组；由 `DynamicPage.vue` 渲染。
- 已完成：下载页固定只读边界和 UNVERIFIED 说明，只通过 T5 只读域 `download.list` 探测任务；未知返回结构以原始 JSON 展示，不使用 mock 数据，不绑定任何下载写动作。
- 后端边界：移除缺少 NAS 真机证据的 `download.add/pause/resume/rm` 动作定义和参数映射；执行器入口对非 `download.list` 的 `download.*` 纵深拒绝。
- 测试证据：契约测试 39/39；集成测试 104/104；下载执行器守卫单测 1/1；完整 `npm test` 360/360、UI 100/100、build 成功。
- 未完成/不得宣称：`download ls` 的真实字段、scope、错误码和任务控制能力尚未在 NAS 恢复后验证；新增、暂停、继续、删除任务必须另立写操作切片并等待批准。

### 10.18 D3.8-01 相册域只读收口（2026-12-18）

- 前端入口：新增 `/photos` 动态页，位于“媒体与文件”导航组；由 `DynamicPage.vue` 渲染。
- 已完成：相册页固定只读边界和 UNVERIFIED 说明，只通过 T5 只读域 `photos.folders` 探测目录；未知返回结构以原始 JSON 展示，不使用 mock 数据，不绑定上传/删除/移动/分享动作。
- 后端边界：保留 `photos.folders/search/info` 只读动作；执行器对其他 `photos.*` 纵深拒绝；相册页面读取写 `photos.read` 审计，失败也记录 scope 和错误消息。
- 测试证据：契约测试 40/40；集成测试 105/105；相册守卫单测 1/1；完整 `npm test` 363/363、UI 100/100、build 成功。
- 未完成/不得宣称：`photos folders` 的真实字段、分页、scope、错误码和照片元数据敏感性尚未在 NAS 恢复后验证；上传、删除、移动、分享或修改照片必须另立写操作切片并等待批准。

### 10.19 D3.9-01 百度网盘移除与 NAS 115 只读核查（2026-12-18）

- 产品决策：按用户要求从 FnBox 移除百度网盘，不再保留 `baidu` 原生域、`baidu.status/ls/mkdir/rm` 动作、`trim.baidu_netdisk.all` T5 scope 或动态页面入口；直调 `baidu.*` 由执行器返回 403 `FNBOX_FORBIDDEN`。
- NAS 只读证据：`/vol1/@appcenter/pan115` 存在已安装的 115 网盘应用，包含 `pan115/server.mjs`（约 3.96MB）、`pan115/pan115ctl.mjs`、构建后的 `www/public` Vue 资源和 `.apihub.json`；应用目录未发现 `.git`，因此它是安装产物/应用代码，不是可直接提交的 Git 项目仓库。
- 应用接口线索：`.apihub.json` 声明 `host=127.0.0.1`、`port=19006`、`apiPrefix=/api`、`wsPath=/ws`、26 个端点；已见 `/health`、`/me`、`/account/login/start`、`/account/login/complete`、`/account/revoke`、`/account/info`、`/files`、`/files/search`。外部域名包括 `115.com`、`115cdn.com`、`passportapi.115.com`、`proapi.115.com`、`webapi.115.com`、`qrcodeapi.115.com`、`uplb.115.com`、`aps.115.com`、`my.115.com`。
- 数据与运行线索：`/vol1/@appdata/pan115` 含 `device.key`、`pan115d.pid`、`users/1000/account.json`、任务和备份计划；`/vol1/@appconf/pan115/config.json` 与 `/vol1/@appdata/115drive`、`/vol1/@appconf/115drive` 也存在。`app.sock` 健康请求返回 `{"code":-401,"msg":"缺少网关身份头（X-Trim-Userid）"}`，说明业务接口受飞牛网关身份约束；本次未绕过鉴权、未读取账号令牌、未调用写接口。
- 测试证据：契约测试 41/41、集成测试 106/106、百度移除守卫单测 1/1、完整 `npm test` 366/366、UI 100/100、build 成功。
- 未完成/不得宣称：FnBox 尚未集成 115 网盘；若后续接入，必须先完成官方/应用 API 契约、网关身份与凭据存储、管理员/CSRF、审计、计划确认词、写后读回、错误脱敏、前端页面和 NAS 真机只读验收，不能直接把第三方应用的 `server.mjs` 当作 FnBox 原生适配器。

### 10.20 D3.10-01 系统监控只读边界与采集降级（2026-12-18）

- 前端入口：`web/src/pages/MonitorPage.vue` 的 `/monitor` 页面；`web/src/api/monitor.ts` 提供指标和系统快照 API。
- 已完成：页面接入 `StateView`、`ApiError` 和 `useAsyncState`，覆盖初始加载、403、错误、空采样、静默刷新失败和降级提示；请求支持 `AbortSignal` 与序号竞态保护，5 秒静默刷新失败时保留上一次成功快照。
- 后端边界：新增 `src/domain/system-monitor.ts`，统一采集 CPU、内存、负载、运行时长、温度、磁盘、块设备、网络、进程、端口、路由和 DNS；单来源失败或结构非法时返回安全 fallback，错误脱敏后写入 `degraded`。`GET /api/v1/monitor/system` 保持登录可读，不增加管理员门禁，高频只读轮询不写业务审计。
- 安全边界：页面固定只读横幅，明确不提供关机、重启、挂载、格式化或 Docker 服务控制；契约测试禁止页面绑定 `power.reboot`、`power.poweroff`、`system.reboot`、`system.poweroff`、`docker.system.restart`、`docker.system.stop`。电源和存储写动作继续由 D3.4-01 的计划层、原生执行器和契约测试拒绝。
- 测试证据：新增 `tests/unit/system-monitor.test.mjs` 2 个用例；契约测试 42/42、单元 221/221、集成 106/106、UI 100/100、完整 `npm test` 369/369、build 成功，日志 `/tmp/fnbox-d3-10-01-test.log`。
- 未完成/不得宣称：系统版本、硬件型号、SMART、温度、进程、端口、块设备、路由和 DNS 的 NAS 真机字段尚未抽样；真实 fnOS 上的采集器权限、降级原因、普通用户前端 403 展示和 390px 移动端巡检仍需 NAS 恢复或用户批准只读巡查。任何电源、重启、关机、存储写或 Docker 服务控制均不得在自动模式执行。

### 10.21 D3.11-01 网络基础只读概览（2026-12-18）

- 前端入口：`web/src/pages/NetworkPage.vue` 的 `/network` 页面；`web/src/api/network.ts` 提供网络快照 API。
- 已完成：页面接入 `StateView`、`ApiError` 和 `useAsyncState`，覆盖初始加载、403、错误、空态、静默刷新失败和降级提示；请求支持 `AbortSignal` 与序号竞态保护，10 秒静默刷新失败时保留上一次成功快照。
- 后端边界：新增 `src/domain/network-overview.ts`，统一采集网络接口、网卡流量、监听端口、路由和 DNS；`src/adapters/t2.ts` 新增 `networkInterfaces()`。单来源失败或结构非法时返回安全 fallback，错误脱敏后写入 `degraded`。`GET /api/v1/network/overview` 保持登录可读，不增加管理员门禁，高频只读轮询不写业务审计。
- 安全边界：页面固定只读横幅，明确不提供网卡启停、IP/DNS/路由修改、端口转发新增、防火墙规则写入或服务重启；契约测试禁止页面绑定 `network.interface.up/down`、`network.route.add`、`network.dns.set`、`firewall.rule.add`、`port-forward.create`、`docker.system.restart`、`power.reboot`、`power.poweroff`。IPDB、防火墙和端口转发写操作继续走各自管理员、CSRF、计划确认、审计和写后读回契约。
- 测试证据：新增 `tests/unit/network-overview.test.mjs` 2 个用例；契约测试 43/43、单元 223/223、集成 106/106、UI 100/100、完整 `npm test` 372/372、build 成功，日志 `/tmp/fnbox-d3-11-01-test.log`。
- 未完成/不得宣称：活动连接明细、NAT 端口转发、网络接口/路由/DNS 真机字段、IPDB 写路径和 390px 移动端巡检尚未验收；真实 fnOS 上的采集器权限、降级原因和普通用户展示仍需 NAS 恢复或用户批准只读巡查。任何网络配置、防火墙、端口转发、IPDB 更新或服务控制写操作均不得在自动模式执行。

### 10.22 D3.12-01 数据库查询安全与审计（2026-12-18）

- 后端入口：`src/domain/databases.ts` 的 `listDatabaseInstances()`、`buildDatabaseCommand()`、`detectDatabaseWrite()`、`executeDatabaseQuery()`；HTTP 路由为 `GET /api/v1/databases` 与 `POST /api/v1/databases/:id/query`。
- 已完成：Docker 容器发现 MySQL/MariaDB/PostgreSQL/Redis/MongoDB，归一化镜像版本、运行状态、端口、环境变量名、用户名/库名和 `hasPassword`；查询通过容器内官方客户端执行，不经过宿主 shell。
- 权限：列表保持已认证可读，Docker 能力缺失返回 `FNBOX_CAPABILITY`；查询 POST 保持管理员和 CSRF 门禁，路由处理器内重复执行 `verifyCsrf()` 与 `requireAdmin()`。
- 错误处理：容器 ID 校验、查询非空和 8000 字符上限、超时 1–60 秒、容器未运行冲突、写操作缺 `APPLY` 前置拒绝、输出 256KiB 截断、非零退出返回脱敏输出摘要；执行异常写失败审计后诚实抛出。
- 审计点：`database.query` 记录引擎、写标记、库名、退出码、耗时、查询长度、`ok` 和错误摘要；不记录完整查询文本，审计核心继续递归脱敏。
- 测试点：单元测试覆盖 MySQL 读写、Redis 读/写和带空格参数、MongoDB 读/写和参数引用；契约测试固定 POST 管理员/CSRF、引擎识别、`"$1"` 引用、长度/超时/截断、审计字段和执行前确认顺序；集成测试覆盖非管理员查询 POST 403。
- 验收说明：typecheck 0、契约 44/44、单元 223/223、集成 106/106、UI 100/100、完整 `npm test` 373/373、build 成功，日志 `/tmp/fnbox-d3-12-01-test.log`。
- 未完成/不得宣称：MySQL/PostgreSQL/Redis/MongoDB 真机版本、端口、凭据状态、查询读回和写操作审计仍待 NAS 恢复或用户批准后验收；390px 移动端巡检尚未完成。

### 10.23 D3.12-02 数据库页前端收敛（2026-12-18）

- 前端入口：`web/src/pages/DatabasesPage.vue`、`web/src/api/databases.ts`、`web/src/utils/database-query.ts`。
- 已完成：列表接入 `useAsyncState`、`StateView`、`ApiError` 和 `AbortSignal`；覆盖初始加载、403、Docker 能力缺失、初始错误、空态和静默刷新失败保留旧快照；15 秒静默刷新继续由 `useAutoRefresh` 承载。
- 权限与错误处理：列表保持登录可读，403/503 分别展示权限和能力缺失状态；查询弹窗展示内联错误、提交态、8000 字符计数、结果退出码/耗时/截断提示，查询 POST 支持取消。
- 审计与确认：前端按引擎提示 SQL/Redis/MongoDB 写操作，写查询必须二次确认并传 `APPLY`；最终权威判定、CSRF、管理员、超时、输出截断和 `database.query` 审计仍由服务端负责。
- 写入口收敛：页面删除 `nativeDockerAction` 和容器启动/重启/停止按钮，统一引导到 `/docker`，避免数据库域绕过 D3.2 统一计划链路。
- 测试点：契约 45/45 固定五态、AbortSignal、查询反馈、APPLY、前端引擎提示、禁止直调 Docker 动作和 `/docker` 引导；单元 223/223、集成 106/106、UI 100/100、完整 `npm test` 374/374、typecheck 和 build 通过。
- 验收说明：本地静态、构建、契约、单元和集成测试通过；NAS 真机数据库实例、查询输出、写后读回、审计和移动端布局仍为 UNVERIFIED。

### 10.24 D3.13-01 SSH 标准防火墙写确认、读回与审计（2026-12-18）

- 前端入口：`web/src/pages/FirewallPage.vue`、`web/src/api/firewall.ts`；后端入口：`src/domain/firewall.ts` 的 `addFirewallRule()`、`deleteFirewallRule()`、`detectFirewall()`，HTTP 路由为 `POST /api/v1/firewall/rules` 与 `POST /api/v1/firewall/rules/delete`。
- 已完成：SSH 标准 UFW/iptables/nft/firewalld 规则新增/删除在 SSH 执行前强制 `confirm=APPLY`；前端弹窗展示目标主机、规则、断连风险、服务端审计和读回说明，并要求输入 `APPLY`。
- 权限：两条写路由继续由注册器执行管理员和 CSRF 门禁，处理器内保留重复守卫；普通用户和缺失 CSRF 请求在业务执行前被拒绝。
- 错误处理：确认词缺失返回 412 `FNBOX_PRECONDITION`；SSH 连接/命令异常和非零退出写失败审计后诚实抛出；成功执行后重新读取防火墙快照做 best-effort 读回，读回失败或未匹配时返回 `readbackOk=false` 和脱敏错误，不伪装成功。
- 审计点：`firewall.rule.add` 与 `firewall.rule.delete` 记录后端、动作、端口、协议、来源、规则标识、`ok`、退出码、读回状态、读回规则 ID、读回错误和规则数量；不记录 SSH 凭据或完整敏感输出。
- 测试点：新增 2 个单元测试覆盖缺 APPLY 时在 SSH 前拒绝；集成测试覆盖管理员+CSRF 下业务确认词 412；契约测试固定路由门禁、确认顺序、读回、审计、前端 APPLY/影响说明/读回提示和 API signal。
- 验收说明：typecheck 0、契约 46/46、完整 `npm test` 378/378、build 成功，日志 `/tmp/fnbox-d3-13-01-test.log`。
- 未完成/不得宣称：本切片不代表整个防火墙域 DONE；SSH Tab 五态/竞态、飞牛原生防火墙、IP 封禁、自动规则、端口转发、SSH 特权文件通道、统一 plan 执行器迁移、NAS 真机规则抽样和 390px 移动端巡检仍为 UNVERIFIED。真实防火墙写入、IP 封禁、端口转发或 SSH 特权写必须等待用户明确批准，自动模式不代填确认词。

### 10.25 D3.13-02 防火墙 SSH Tab 状态收敛（2026-12-18）

- 前端入口：`web/src/pages/FirewallPage.vue`；复用 `web/src/composables/useAsyncState.ts`、`web/src/components/StateView.vue`、`web/src/api/client.ts` 和 `web/src/api/firewall.ts`。
- 已完成：SSH 标准防火墙快照迁移到 `useAsyncState<FirewallSnapshot>`，请求通过 `AbortSignal` 取消，序号状态避免旧响应覆盖；页面覆盖初始加载、403、初始错误、空态、成功快照和静默刷新失败保留旧快照。
- 权限与错误处理：`GET /api/v1/firewall` 保持管理员门禁，前端把 403 渲染为无权限状态；SSH 指纹、权限、连接失败等错误在初始加载时进入错误态，在静默刷新时保留旧快照并显示内联重试。
- 审计与确认：本切片不改变 D3.13-01 的服务端 `APPLY`、管理员/CSRF、写后读回和审计；写后使用静默刷新，避免清空表单和规则列表。
- 测试点：契约 47/47 固定 `StateView`、`ApiError`、`useAsyncState`、signal、`resetDataOnRun`、状态模板、旧快照内联错误和写后静默刷新；UI 审计 100/100，完整 `npm test` 379/379，typecheck 和 build 通过。
- 验收说明：本地静态、构建、契约、UI 审计和完整测试通过；飞牛原生/IP 封禁/端口转发子 Tab、统一 plan 迁移、NAS 真机 SSH 防火墙和 390px 移动端布局仍为 UNVERIFIED。

### 10.26 D3.13-03 飞牛原生防火墙与 IP 封禁写路径复核（2026-12-18）

- 前端入口：`web/src/pages/firewall/FnosFirewallTab.vue`、`web/src/pages/firewall/IpBlockerTab.vue`、`web/src/api/fnos-firewall.ts`；后端入口：`src/domain/fnos-firewall.ts`，HTTP 路由为 `/api/v1/firewall/fnos/enable`、`/api/v1/firewall/fnos/rules`、`/api/v1/firewall/ipblocker/deny/add`、`/deny/delete`、`/allow/add`、`/allow/delete`、`/auto-rule`。
- 已完成：飞牛防火墙启用/停用、原生规则新增、黑名单/白名单增删和自动封禁规则保存均在官方 CLI、SSH 特权文件或其他写通道前强制 `confirm=APPLY`；前端两个 Tab 展示影响说明、误封/断网风险、备份/读回/审计边界、确认词输入、提交态和写后内联提示。
- 权限：七个写路由继续由注册器执行管理员和 CSRF 门禁，处理器内保留 `verifyCsrf()` 与 `requireAdmin()` 纵深校验；普通用户和缺失 CSRF 请求在业务执行前被拒绝。
- 错误处理：缺词/错词返回 412 `FNBOX_PRECONDITION` 且不触达写通道；外部执行异常、非零退出和读回异常均脱敏后进入错误信封或 `readbackError`，读回失败不覆盖已成功的远端写结果。
- 审计点：成功/失败/异常写分别记录 `firewall.fnos.enable`、`firewall.fnos.rule.add`、`firewall.ipblocker.deny.add/delete`、`firewall.ipblocker.allow.add/delete`、`firewall.ipblocker.auto-rule`，详情包含目标、数量、通道、退出码、耗时、`readbackOk/readbackError` 和脱敏错误；不记录 SSH 凭据、令牌或完整敏感输出。
- 测试点：新增七个领域写入口缺 `APPLY` 的单元测试；集成测试覆盖七个 HTTP 路由管理员+CSRF 下缺 `APPLY` 返回 412 且不触达写通道；契约测试增至 48/48，固定路由门禁、领域确认、读回、审计、前端确认词/影响说明/读回提示和 API 类型。
- 验收说明：typecheck 0、契约 48/48、单元/集成/UI 与完整 `npm test` 382/382、build 成功，日志 `/tmp/fnbox-d3-13-03-test.log`。
- 未完成/不得宣称：端口转发写、统一 plan 执行器迁移、NAS 真机规则/官方返回结构、SSH 主机指纹、误封恢复和 390px 移动端巡检仍为 UNVERIFIED；SSH 特权 `fw.conf`/ipblocker 文件通道的 active 校验与审计读回顺序已由 D3.13-04b 本地加固，但真机回读仍待验收。真实防火墙、IP 封禁或端口转发写操作必须等待用户明确批准，自动模式不代填确认词。

### 10.27 D3.13-04a/b 端口转发只读页与 SSH 特权通道复核（2026-12-19）

- 前端入口：`web/src/pages/firewall/PortForwardTab.vue`、`web/src/api/firewall.ts`；后端入口：`src/domain/port-forwards.ts` 与 `GET /api/v1/firewall/port-forwards`；SSH 特权写复核入口：`src/domain/fnos-firewall.ts`。
- 已完成：端口转发页迁移到 `useAsyncState<PortForwardSnapshot>(null)`、`StateView`、`ApiError` 和 `AbortSignal`，覆盖初始加载、403、初始错误、空规则、不可用快照、成功表格/移动卡片；非静默加载重置旧快照，20 秒静默刷新失败保留旧快照并显示内联错误。页面固定只读 NAT 边界，不提供新增、删除、持久化、服务重启或网络配置写入。
- 权限与错误处理：端口转发 GET 路由保持管理员门禁和 `requireAdmin()` 纵深校验；无特权 SSH 主机或采集失败时返回 `available=false`、`channel='unavailable'`、`errors` 和脱敏原因，不伪造 NAT 规则。SSH 特权写回在 `ok=true` 后显式校验 `security_service`/`ipblocker` 为 `active`，未激活返回 `FNBOX_CAPABILITY`。
- 审计点：飞牛防火墙 Profile 成功审计移到写后 best-effort 读回之后，记录 `readbackOk/readbackError`、`channel`、`backup`、`ruleCount`；启用/停用按 Profile.enable 精确校验，新增规则按 memo/方向/动作精确校验。读回失败不覆盖远端写结果，也不伪装成完整成功。
- 测试点：契约测试增至 50/50，固定端口转发 GET 路由、固定只读命令、解析器、通道枚举、API signal、前端五态/取消/静默刷新/只读横幅/禁止写按钮，以及 SSH 固定路径、备份、原子替换、服务重启、active 断言、审计读回顺序和精确校验器；集成测试补充 `errors` 数组与 `channel` 枚举断言。
- 验收说明：typecheck 0、契约 50/50、UI 审计 100/100、完整 `npm test` 384/384、build 成功，日志 `/tmp/fnbox-d3-13-04-test.log`。
- 未完成/不得宣称：端口转发运行时规则、持久化、飞牛官方 NAT API、统一 plan 执行器迁移、NAS 真机 NAT/防火墙抽样、SSH 主机指纹和 390px 移动端巡检仍为 UNVERIFIED；D3.13-04c 必须先取得官方能力或 NAS 只读证据，再按 plan、影响说明、确认词、执行、读回、审计和回滚推进，自动模式不得执行真实写操作。

### 10.28 D3.14-01 站点模板与运行环境只读状态收敛（2026-12-19）

- 前端入口：`web/src/pages/sites/SiteExtrasTab.vue`、`web/src/api/sites.ts`；后端入口：`GET /api/v1/sites/templates`、`GET /api/v1/sites/runtimes`，写路由 `POST /api/v1/sites/templates`、`POST /api/v1/sites/runtime`。
- 已完成：模板与运行环境列表合并为 `useAsyncState<ExtrasSnapshot>(null)`，接入 `StateView`、`ApiError`、AbortSignal、403 专用态、初始错误、加载、模板/运行环境空态、成功表格/移动卡片；非静默加载重置旧快照，15 秒静默刷新失败保留旧快照并显示内联重试。`fetchSiteTemplates(signal?)` 与 `fetchRuntimes(signal?)` 透传取消信号。
- 权限与错误处理：两个 GET 保持现有登录可读语义，运行环境能力缺失时诚实返回 503 `FNBOX_CAPABILITY`；两个 POST 写路由继续由注册器 `admin/csrf` 与处理器 `verifyCsrf/requireAdmin` 纵深守卫。前端 `ui.confirmAction()` 只负责交互确认，不替代服务端权限、CSRF、审计和写后读回。
- 审计点：本切片未改变模板保存/删除、运行环境创建/启停/重启/删除/扩展安装的后端审计链路；后续 D3.14-03 需把这些写入口纳入统一 plan、影响说明、确认词、写后读回和回滚草稿复核。
- 测试点：契约测试增至 51/51，固定 API signal、页面状态机、五态模板、禁止手工列表赋值、POST 路由管理员/CSRF/处理器守卫；集成测试固定模板数组和运行环境 200/503 语义及 503 错误消息。完整 `npm test` 385/385、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-01-test.log`、`/tmp/fnbox-d3-14-01-build.log`。
- 验收说明：本地静态、契约、集成、UI 审计、完整测试和生产构建通过；本切片只完成站点附加子 Tab 的只读状态收敛，不代表站点接管域 DONE。
- 未完成/不得宣称：站点清单、配置快照、默认页、404、日志、变更时间线、备份恢复、新建向导、HTTPS/证书/ACME/DNS、私钥保护、覆盖前备份、回滚草稿、写后读回配置与服务状态、NAS 真机验收和 390px 移动端巡检仍为 UNVERIFIED；真实站点覆盖、证书写入、ACME/DNS 变更或服务重启必须等待用户明确批准。

### 10.29 D3.14-02a 站点日志与变更时间线只读状态收敛（2026-12-19）

- 前端入口：`web/src/pages/sites/SiteLogsTab.vue`、`web/src/api/sites.ts`；后端入口：`GET /api/v1/sites/logs`、`GET /api/v1/sites/changes`。
- 已完成：日志诊断与变更时间线分别迁移到 `useAsyncState<SiteLogsResponse>(null)`、`useAsyncState<SiteChangeEvent[]>(null)`，接入 `StateView`、`ApiError`、AbortSignal、403 专用态、初始错误、加载、空态和重试；`fetchSiteLogs(..., signal?)` 与 `fetchSiteChanges(..., signal?)` 透传取消信号，切换站点/行数/时间范围时重置旧快照。
- 权限与错误处理：日志 GET 保持现有登录可读语义，Docker/OpenResty 能力不可用时返回 503 `FNBOX_CAPABILITY`，前置条件缺失返回 412；变更时间线 GET 保持管理员门禁和 `requireAdmin()` 纵深校验，普通用户返回 403。日志和变更请求均由统一状态机处理竞态、取消和错误信封。
- 审计点：本切片只读取站点日志和变更时间线，不新增写审计；日志下载为浏览器本地导出，AI 诊断仅复制只读摘要并跳转助手。后续 D3.14-03 需复核站点日志读取是否应收紧为管理员、下载是否需要审计，以及站点覆盖/备份/证书/ACME/DNS 写链路的审计和写后读回。
- 测试点：契约测试增至 52/52，固定双状态机、API signal、403/错误/加载/空态、禁止手工状态赋值、日志能力探测和变更管理员门禁；既有集成测试覆盖日志 200/412/503、普通用户语义和变更管理员 200/普通用户 403。完整 `npm test` 386/386、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-02-test.log`、`/tmp/fnbox-d3-14-02-build.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成站点日志/变更子 Tab 的只读状态收敛，不代表站点接管域 DONE。
- 未完成/不得宣称：`SiteSettingsPanel.vue`、`SiteDnsTab.vue` 状态收敛，站点配置覆盖、备份恢复、证书/ACME/DNS 写、私钥保护、回滚草稿、写后读回、NAS 真机验收和 390px 移动端巡检仍为 UNVERIFIED；真实写操作必须等待用户明确批准。

### 10.30 D3.14-02b DNS 管理子 Tab 状态收敛（2026-12-19）

- 前端入口：`web/src/pages/sites/SiteDnsTab.vue`、`web/src/api/certs.ts`；后端入口：`GET/POST /api/v1/sites/dns`。
- 已完成：DNS 账户列表迁移到 `useAsyncState<DnsAccount[]>([])`、`StateView`、`ApiError`、AbortSignal、403/初始错误/加载/空态和重试；`fetchDnsAccounts(signal?)` 透传取消信号，静默自动刷新保留旧快照，非静默刷新重置列表。保存/删除成功后静默刷新，避免弹窗关闭后列表闪烁；取消按钮修正为关闭弹窗。
- 权限与错误处理：GET 当前保持登录可读，`dnsAccounts()` 只返回脱敏 AccessKey ID，不返回 Secret；集成测试覆盖普通用户 200 且响应无 `accessKeySecret`。POST 保持 `admin: true`、`csrf: true`、`verifyCsrf()`、`requireAdmin()` 和 `dnsSave(..., principal.username)`，前端删除保留 `ui.confirmAction()`，编辑时 Secret 必须重新填写。
- 审计点：DNS create/update/delete 由后端 `dnsSave()` 写入审计；本切片未新增写接口。GET 列表当前未单独审计，后续若收紧为管理员或增加导出/查看 Secret 能力，应补充读取审计和密钥访问审计。
- 测试点：契约测试增至 53/53，固定 API signal、状态机、五态、禁止手工赋值、GET 现状脱敏和 POST 管理员/CSRF/处理器守卫；集成测试覆盖 DNS GET 管理员/普通用户、Secret 不回显，以及既有 POST 缺 CSRF/非管理员 403。完整 `npm test` 387/387、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-02b-test.log`、`/tmp/fnbox-d3-14-02b-build.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成 DNS 管理子 Tab 的只读状态收敛与既有写守卫复核，不代表 ACME/DNS 证书签发全链路完成。
- 未完成/不得宣称：DNS 列表权限是否收紧、`SiteSettingsPanel.vue` 状态收敛、证书/ACME/DNS 写后读回、私钥保护、备份恢复、NAS 真机验收和 390px 移动端巡检仍为 UNVERIFIED；真实 DNS/证书写操作必须等待用户明确批准。

### 10.31 D3.14-02c-1 站点设置密码访问状态收敛（2026-12-19）

- 前端入口：`web/src/pages/sites/SiteSettingsPanel.vue`、`web/src/api/sites.ts`；后端入口：`POST /api/v1/sites/action`（`access-get`、`access`、`access-clear`）。
- 已完成：密码访问读取迁移到 `useAsyncState<SiteAccessStatus>(null)`、`StateView`、`ApiError`、AbortSignal、403/初始错误/加载/空态和重试；`runSiteAction()` 与 `fetchSiteAccess()` 支持 signal，保存/关闭成功后静默刷新。
- 权限与错误处理：`/api/v1/sites/action` 保持管理员和 CSRF 守卫，处理器内 `requireAdmin()`，`access-get` 与写动作统一经 `siteAction()` 领域层；前端 403 显示专用无权限态，读取错误显示重试，保存/关闭错误继续由 toast 反馈且不改变当前表单。
- 审计点：`access` 保存和 `access-clear` 关闭由后端 `siteAction()` 写审计；本切片未新增写接口。Basic Auth 密码不得写入前端日志或 URL，后续真机验收需确认密码文件权限、reload 结果和写后读回。
- 测试点：契约测试增至 54/54，固定 API signal、状态机、五态、禁止手工赋值、保存/关闭确认、受控写 API、路由管理员/CSRF/处理器守卫和 `access-get` 白名单；既有集成测试覆盖 `/sites/action` 缺 CSRF/非管理员 403。完整 `npm test` 388/388、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-02c-test.log`、`/tmp/fnbox-d3-14-02c-build.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成站点设置面板密码访问子视图的只读状态收敛与既有写守卫复核，不代表站点设置面板或站点接管域完成。
- 未完成/不得宣称：主配置、日志、备份恢复、HTTPS/证书、负载均衡、PHP、重定向等子视图，Basic Auth 真机写入/reload/读回，证书/ACME/DNS 写后读回，NAS 真机验收和 390px 移动端巡检仍为 UNVERIFIED；真实写操作必须等待用户明确批准。

### 10.32 D3.14-02c-2 站点设置备份恢复状态收敛（2026-12-19）

- 前端入口：`web/src/pages/sites/SiteSettingsPanel.vue`、`web/src/api/sites.ts`；后端入口：`GET/POST /api/v1/sites/backups`。
- 已完成：备份列表迁移到 `useAsyncState<SiteBackup[]>([])`、`StateView`、`ApiError`、AbortSignal、403/初始错误/加载/空态和重试；`fetchSiteBackups(file, signal?)` 透传取消信号，立即备份后静默刷新，恢复成功后重新加载站点配置。
- 权限与错误处理：GET 当前保持登录可读并由 `listSiteBackups()` 返回元数据；POST 保持 `admin: true`、`csrf: true`、`verifyCsrf()`、`requireAdmin()`，备份和恢复分别经 `backupSite()`、`restoreSiteBackup()` 领域层执行。前端恢复保留危险确认，备份/恢复期间禁用按钮。
- 审计点：备份创建和恢复由后端写入审计；本切片未新增写接口。后续真机验收需确认备份文件权限、恢复前快照、语法检查、失败自动回滚和恢复后配置读回。
- 测试点：契约测试增至 55/55，固定 API signal、状态机、五态、禁止手工赋值、备份/恢复确认、GET 现状语义、POST 管理员/CSRF/处理器守卫；集成测试覆盖普通用户 GET 200 和既有 POST 非管理员/缺 CSRF 403。完整 `npm test` 389/389、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-02c2-test.log`、`/tmp/fnbox-d3-14-02c2-build.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成备份恢复子视图的只读状态收敛与既有写守卫复核，不代表站点接管域完成。
- 未完成/不得宣称：站点设置日志/主配置子视图、备份恢复真机执行与回滚证据、证书/ACME/DNS 写后读回、NAS 真机验收和 390px 移动端巡检仍为 UNVERIFIED；真实备份/恢复写操作必须等待用户明确批准。

### 10.33 D3.14-02c-3 站点设置面板日志状态收敛（2026-12-19）

- 前端入口：`web/src/pages/sites/SiteSettingsPanel.vue`、`web/src/api/sites.ts`；后端入口：`GET /api/v1/sites/logs`、`POST /api/v1/sites/action`（`logs-clear`）。
- 已完成：面板内嵌日志读取迁移到 `useAsyncState<SiteLogsResponse>(null)`、`StateView`、`ApiError`、AbortSignal、403/初始错误/加载/空态和重试；`fetchSiteLogs(file, tail, since, signal)` 透传取消信号，10 秒轮询和清空后刷新使用静默模式。
- 权限与错误处理：日志 GET 保持登录可读与能力降级；清空日志复用 `/sites/action` 的 `logs-clear`，保持管理员、CSRF、`requireAdmin()` 和领域审计。前端清空保留危险确认，明确不可恢复并建议先下载；复制/下载为本地剪贴板和浏览器导出动作。
- 审计点：日志清空由后端 `siteAction()` 写审计；本切片未新增写接口。后续需复核日志读取权限、下载审计、日志保留策略和容器内截断的真机影响。
- 测试点：契约测试增至 56/56，固定 API signal、状态机、五态、禁止手工赋值、清空确认与受控 API；D3.14-02 契约继续覆盖日志能力探测和变更时间线管理员门禁。完整 `npm test` 390/390、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-02c3-test.log`、`/tmp/fnbox-d3-14-02c3-build.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成面板日志子视图状态收敛与既有清空守卫复核，不代表站点接管域完成。
- 未完成/不得宣称：主配置保存、HTTPS/证书、运行环境、日志清空真机执行、证书/ACME/DNS 写后读回、NAS 真机验收和 390px 移动端巡检仍为 UNVERIFIED；真实日志截断或站点写操作必须等待用户明确批准。

### 10.34 D3.14-02c-4 站点主配置、证书库与运行环境状态收敛（2026-12-20）

- 前端入口：`web/src/pages/sites/SiteSettingsPanel.vue`、`web/src/api/sites.ts`、`web/src/api/certs.ts`；后端入口：`GET /api/v1/sites/config`、`GET /api/v1/sites/certs`、`POST /api/v1/sites/action`（`save`）、`POST /api/v1/sites/batch-cert`。
- 已完成：主配置、证书库和 PHP 运行环境分别迁移到 `useAsyncState<SiteConfig>(null)`、`useAsyncState<ManagedCert[]>([])`、`useAsyncState<RuntimeInfo[]>([])`，接入 `StateView`、AbortSignal、403/能力缺失/初始错误/加载/空态和重试；`fetchSiteConfig()`、`fetchCertBundle()`、`batchApplyCert()` 支持 signal。
- 权限与错误处理：主配置和证书/运行环境 GET 保持现有登录可读语义；保存配置和应用证书继续走管理员、CSRF、`requireAdmin()` 后端守卫。保存失败展示内联错误，保存与证书应用成功后静默 `load(true)` 读回服务端配置；读回失败明确提示，不把写请求成功等同于完整验收。
- 审计点：`sites.save` 由 `siteAction()` 写 `sites.save` 审计，证书应用由 `batchApplyCert()` 写 `certs.batch-apply` 审计；本切片未新增后端写接口，也未把统一 plan/确认词执行器迁移到这两个动作，该缺口保留在 D3.14-03。
- 测试点：契约测试增至 57/57，固定三个 API signal、三个状态机、五态、signal 透传、保存/证书应用后的静默读回、读回提示、禁止手工状态赋值和既有管理员/CSRF/审计守卫。完整 `npm test` 391/391、typecheck 和 build 通过，日志 `/tmp/fnbox-d3-14-02c4-test.log`、`/tmp/fnbox-d3-14-02c4-build.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片完成站点设置面板主配置/HTTPS/运行环境的前端状态与写后读回反馈，不代表站点接管域完成。
- 未完成/不得宣称：统一 plan/影响说明/确认词/回滚执行器、ACME/DNS 密钥与私钥保护、证书替换/reload 真机读回、PHP-FPM 运行环境真机联动、NAS 真机验收和 390px 移动端巡检仍为 UNVERIFIED；真实站点配置、证书或运行环境写操作必须等待用户明确批准。

### 10.35 D3.14-03a 站点保存与证书应用 APPLY 确认词守卫（2026-12-20）

- 前端入口：`web/src/pages/sites/SiteSettingsPanel.vue`、`web/src/pages/SitesPage.vue`、`web/src/pages/CertsPage.vue`、`web/src/api/certs.ts`；后端入口：`POST /api/v1/sites/action`（`save`）、`POST /api/v1/sites/batch-cert`。
- 已完成：`siteAction('save')` 在容器操作前强制 `confirm=APPLY`，`batchApplyCert()` 在证书查询和站点写入前强制 `confirm=APPLY`；备份恢复、默认页面保存和证书应用内部调用显式透传 `APPLY`。
- 权限与错误处理：两个外部路由继续保持 `admin/csrf/verifyCsrf/requireAdmin`；缺省或错误确认词返回 412 `FNBOX_PRECONDITION`，且集成测试证明不会进入 Docker/OpenResty 写通道。前端四个外部入口均展示影响说明、要求输入 `APPLY`，取消时不进入提交态。
- 审计点：`sites.save` 继续写 `sites.save` 审计，`certs.batch-apply` 继续写 `certs.batch-apply` 审计；本切片未新增审计动作，只补齐确认词前置条件。
- 测试点：契约增至 58/58，固定后端守卫、内部调用透传、前端确认框和请求体；集成测试新增缺省/错误 `APPLY` 的 412 负向用例；单元测试更新面板证书应用和保存调用签名。完整 `npm test` 393/393，typecheck/build 随完整测试通过，日志 `/tmp/fnbox-d3-14-03a-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成两个高频站点写动作的确认词守卫，不代表 D3.14-03 或站点接管域完成。
- 未完成/不得宣称：备份恢复、Basic Auth、日志清空、运行环境生命周期、ACME/DNS、通用 plan/回滚草稿、真机写后读回和 390px 巡检仍需 D3.14-03b/03c 与 NAS 批准后的验收；自动模式不得代填确认词或执行真实站点写。

### 10.36 D3.14-03b-1 站点备份恢复 APPLY 确认词守卫（2026-12-20）

- 前端入口：`web/src/pages/sites/SiteSettingsPanel.vue`、`web/src/pages/SitesPage.vue`、`web/src/api/sites.ts`；后端入口：`POST /api/v1/sites/backups`（`action=restore`）。
- 已完成：`restoreSiteBackup(id, actor, confirm)` 在读取备份和内部 `sites.save` 前强制 `confirm=APPLY`；路由透传请求体 `confirm`。面板和旧站点编辑弹窗均改为 `APPLY` 危险确认框，`restoreSiteBackup(id, confirm?, signal?)` 支持取消信号。
- 权限与错误处理：路由继续保持 `admin/csrf/verifyCsrf/requireAdmin`；缺省或错误确认词返回 412 `FNBOX_PRECONDITION`，集成测试证明不会进入备份读取/恢复写通道。恢复影响说明包含备份文件、目标站点、覆盖配置、语法检查/reload、失败回滚和审计。
- 审计点：恢复继续写 `sites.restore`，内部保存继续写 `sites.save`；本切片未新增审计动作。备份创建仍为非覆盖式管理员写，保持 `sites.backup` 审计。
- 测试点：契约增至 59/59，固定领域签名、前置校验、路由透传、API 请求体、两个前端入口和 APPLY 调用；集成测试新增缺省/错误确认词 412 负向用例；单元测试更新面板恢复调用签名。完整 `npm test` 395/395，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b1-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成备份恢复确认词守卫，不代表备份恢复或站点接管域完成。
- 未完成/不得宣称：恢复前自动快照、备份文件权限、回滚草稿、恢复后配置/服务状态读回、NAS 真机恢复和 390px 巡检仍为 UNVERIFIED；真实恢复必须等待用户明确批准，自动模式不得代填确认词。

### 10.37 D3.14-03b-2 站点 Basic Auth 保存与关闭 APPLY 确认词守卫（2026-12-20）

- 前端入口：`web/src/pages/sites/SiteSettingsPanel.vue`、`web/src/pages/SitesPage.vue`、`web/src/api/sites.ts`；后端入口：`POST /api/v1/sites/action`（`access`、`access-clear`）。
- 已完成：`siteAction('access')` 与 `access-clear` 均在 `ensureContainer()` 和容器脚本前强制 `confirm=APPLY`；面板和旧站点弹窗的保存/关闭入口均改为 `APPLY` 危险确认框，`saveSiteAccess()` 与 `clearSiteAccess()` 支持 confirm 和 AbortSignal。
- 权限与错误处理：路由继续保持 `admin/csrf/verifyCsrf/requireAdmin`；缺省或错误确认词返回 412 `FNBOX_PRECONDITION`，集成测试证明不会进入 Basic Auth 写脚本。保存影响说明包含目标站点、用户名、密码文件/include、reload 和密码不回显；关闭影响说明包含移除凭据、reload 和匿名访问风险。
- 审计点：保存继续写 `sites.access`，关闭继续写 `sites.access-clear`；本切片未新增审计动作，只补齐确认词前置条件。
- 测试点：契约增至 60/60，固定领域前置守卫、API 签名/请求体、两个前端入口和 APPLY 调用；集成测试新增保存/关闭缺省与错误确认词 412 用例；单元测试更新面板调用签名。完整 `npm test` 397/397，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b2-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成 Basic Auth 写动作确认词守卫，不代表访问控制域完成。
- 未完成/不得宣称：密码文件权限、htpasswd 格式、reload 后鉴权读回、NAS 真机验收和 390px 巡检仍为 UNVERIFIED；真实 Basic Auth 写入或关闭必须等待用户明确批准，自动模式不得代填确认词。

### 10.38 D3.14-03b-3 站点日志清空 APPLY 确认词收敛（2026-12-20）

- 前端入口：`web/src/pages/sites/SiteSettingsPanel.vue`、`web/src/api/sites.ts`；后端入口：`POST /api/v1/sites/action`（`logs-clear`）。
- 已完成：`clearSiteLog(file, logPath, confirm?, signal?)` 显式支持 `APPLY` 与 AbortSignal；面板清空确认框要求输入 `APPLY`，影响说明包含目标站点、日志路径、不可恢复、建议下载和审计，清空成功后 `loadLogs(true)` 静默读回。
- 权限与错误处理：后端 `logs-clear` 已在 `ensureContainer()` 和截断脚本前强制 `APPLY`，路由继续保持 `admin/csrf/verifyCsrf/requireAdmin`；缺省或错误确认词返回 412，集成测试证明不会进入日志截断。
- 审计点：日志清空继续由 `clearSiteLog()`/`siteAction()` 写 `sites.logs-clear` 审计；本切片未新增审计动作。
- 测试点：契约增至 61/61，固定 API 签名/请求体、面板确认框、`APPLY` 调用和清空后读回；集成测试新增缺省/错误确认词 412 用例；单元测试更新调用签名。完整 `npm test` 399/399，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b3-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成日志清空确认词与读回反馈收敛，不代表日志域完成。
- 未完成/不得宣称：容器内日志文件权限、截断后文件句柄/服务状态、NAS 真机日志读回、下载审计和 390px 巡检仍为 UNVERIFIED；真实日志截断必须等待用户明确批准，自动模式不得代填确认词。

### 10.39 D3.14-03b-4a 站点运行环境写动作 APPLY 确认词闭环（2026-12-20）

- 前端入口：`web/src/pages/sites/SiteExtrasTab.vue`、`web/src/api/sites.ts`；后端入口：`POST /api/v1/sites/runtime`（`create/start/stop/restart/delete/ext/cache`）。
- 已完成：`runtimeAction()` 对 `start/stop/restart/delete/ext/cache` 在 `listRuntimes()` 和 Docker 操作前强制 `confirm=APPLY`；`createRuntime()` 在镜像检查、拉取、容器创建和启动前强制 `APPLY`；路由透传 `b.confirm`。`runRuntimeAction()` 与 `createRuntime()` 支持 AbortSignal。
- 前端反馈：创建、启动、停止、重启、删除、PHP 扩展安装和构建缓存清理均改为危险确认框，要求输入 `APPLY`；影响说明包含运行环境名称、容器 ID、镜像/扩展名、服务中断、容器删除数据丢失、编译耗时和审计提示；成功后刷新运行环境列表。
- 权限与错误处理：路由继续保持 `admin/csrf/verifyCsrf/requireAdmin`，领域层确认词守卫作为纵深防御；缺省或错误确认词返回 412，集成测试证明不会进入 Docker 写通道。
- 审计点：运行环境创建、启停、重启、删除、扩展安装和缓存清理继续由 `createRuntime()`/`runtimeAction()` 写 `sites.runtime.*` 审计；本切片未新增审计动作。
- 测试点：契约增至 62/62，固定后端守卫位置、路由透传、API 签名/请求体、前端确认框和 `APPLY` 调用；集成测试新增创建与停止缺省/错误确认词 412 用例。完整 `npm test` 401/401，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b4-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成运行环境写动作确认词与前端影响说明收敛，不代表运行环境域或站点接管域完成。
- 未完成/不得宣称：容器状态写后读回、镜像拉取/扩展编译/缓存释放结果、删除后容器与卷残留、模板保存/删除、统一 plan/回滚草稿、NAS 真机 Docker 权限和 390px 巡检仍为 UNVERIFIED；真实运行环境写操作必须等待用户明确批准，自动模式不得代填确认词。

### 10.40 D3.14-03b-4b 站点模板保存/删除 APPLY 确认词闭环（2026-12-20）

- 前端入口：`web/src/pages/sites/SiteExtrasTab.vue`、`web/src/api/sites.ts`；后端入口：`POST /api/v1/sites/templates`（`save/delete`）。
- 已完成：`saveSiteTemplate(input, actor, confirm?)` 与 `deleteSiteTemplate(id, actor, confirm?)` 在写模板 JSON 前强制 `confirm=APPLY`；路由透传 `b.confirm`。`saveSiteTemplate(payload, confirm?, signal?)` 与 `deleteSiteTemplate(id, confirm?, signal?)` 支持 AbortSignal。
- 前端反馈：模板保存和删除均改为危险确认框，要求输入 `APPLY`；保存影响说明包含模板名称、类型、新建/覆盖语义、已创建站点不会自动修改和审计，删除影响说明包含模板名称、模板 ID、不可恢复、已创建站点不受影响和审计；成功后刷新模板列表。
- 权限与错误处理：路由继续保持 `admin/csrf/verifyCsrf/requireAdmin`，领域层确认词守卫作为纵深防御；缺省或错误确认词返回 412，内置模板删除仍由 `FNBOX_FORBIDDEN` 保护。
- 审计点：模板保存/删除继续由 `saveSiteTemplate()`/`deleteSiteTemplate()` 写 `sites.template.save/delete` 审计；本切片未新增审计动作。
- 测试点：契约增至 63/63，固定后端守卫、路由透传、API 签名/请求体、前端确认框和 `APPLY` 调用；集成测试新增保存/删除缺省/错误确认词 412 用例。完整 `npm test` 403/403，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b4b-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成模板写动作确认词与前端影响说明收敛，不代表模板域或站点接管域完成。
- 未完成/不得宣称：模板文件备份/回滚草稿、导入导出、变量渲染、模板与站点配置写后读回、统一 plan 执行器、NAS 真机文件权限和 390px 巡检仍为 UNVERIFIED；真实模板写入或删除必须等待用户明确批准，自动模式不得代填确认词。

### 10.41 D3.14-03b-4c 站点启停与批量动作 APPLY 确认词闭环（2026-12-20）

- 前端入口：`web/src/pages/SitesPage.vue`、`web/src/api/sites.ts`；后端入口：`POST /api/v1/sites/action`（`enable/disable`）、`POST /api/v1/sites/batch`（`enable/disable/delete`）。
- 已完成：`siteAction('enable'/'disable')` 在 `ensureContainer()`、配置文件移动和 reload 前强制 `APPLY`；`siteBatch(action, files, actor, confirm?)` 在容器操作前强制 `APPLY`；路由透传 `b.confirm`。`runSiteBatch(action, files, confirm?, signal?)` 支持 AbortSignal。
- 前端反馈：单站点启用/停用和批量启用/停用/删除均改为危险确认框并要求 `APPLY`；影响说明包含目标站点/配置文件、`.conf/.conf.disabled` 切换、语法检查/reload/失败回滚、批量 `.trash` 语义和审计提示；成功后刷新站点列表。
- 权限与错误处理：路由继续保持 `admin/csrf/verifyCsrf/requireAdmin`，领域层确认词守卫作为纵深防御；缺省或错误确认词返回 412，集成测试证明不会进入容器写通道。
- 审计点：单站点启停继续写 `sites.enable/disable`，批量动作继续写 `sites.batch.enable/disable/delete`；本切片未新增审计动作。
- 测试点：契约增至 64/64，固定后端守卫、路由透传、API 签名/请求体、前端确认框和 `APPLY` 调用；集成测试新增单站点启停与批量动作缺省/错误确认词 412 用例。完整 `npm test` 405/405，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b4c-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成站点启停/批量写动作确认词与前端影响说明收敛，不代表站点生命周期域完成。
- 未完成/不得宣称：写后配置状态、reload 结果、批量回滚、`.trash` 残留、DNS/ACME 账户写动作、统一 plan/回滚草稿、NAS 真机 OpenResty 状态和 390px 巡检仍为 UNVERIFIED；真实站点启停或批量写必须等待用户明确批准，自动模式不得代填确认词。

### 10.42 D3.14-03b-4d-1 DNS 账户写动作 APPLY 确认词闭环（2026-12-20）

- 前端入口：`web/src/pages/sites/SiteDnsTab.vue`、`web/src/pages/CertsPage.vue`、`web/src/api/certs.ts`；后端入口：`POST /api/v1/sites/dns`（`create/update/delete`）。
- 已完成：`dnsSave()` 在读取/写入 DNS 密封凭据文件前强制 `confirm=APPLY`；路由把 `b.confirm` 放入 `input.confirm`。`saveDnsAccount(payload, confirm?, signal?)` 支持 AbortSignal。
- 前端反馈：DNS 子页和证书页的创建、更新、删除均改为危险确认框并要求 `APPLY`；影响说明包含账户名称、DNS 区域、AccessKey 密封/替换、ACME DNS-01 用途、已签发证书不受影响和审计提示；成功后刷新列表。
- 权限与错误处理：路由继续保持 `admin/csrf/verifyCsrf/requireAdmin`，领域层确认词守卫作为纵深防御；缺省或错误确认词返回 412，集成测试证明不会进入凭据文件写通道。
- 审计点：DNS 账户创建/更新/删除继续由 `dnsSave()` 写 `dns.create/update/delete` 审计；本切片未新增审计动作。
- 测试点：契约增至 65/65，固定后端守卫、路由透传、API 签名/请求体、两个前端入口和 `APPLY` 调用；集成测试新增 DNS 保存/删除缺省/错误确认词 412 用例；单元测试更新删除调用签名。完整 `npm test` 407/407，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b4d1-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成 DNS 账户写动作确认词与前端影响说明收敛，不代表 DNS/ACME 域完成。
- 未完成/不得宣称：DNS 服务商 API 验证、凭据轮换、ACME DNS-01 签发、密钥权限、写后读回、ACME 账户写动作、统一 plan/回滚草稿、NAS 真机验收和 390px 巡检仍为 UNVERIFIED；真实 DNS 凭据写入或删除必须等待用户明确批准，自动模式不得代填确认词。

### 10.43 D3.14-03b-4d-2 ACME 账户写动作 APPLY 确认词闭环（2026-12-20）

- 前端入口：`web/src/pages/CertsPage.vue`、`web/src/api/certs.ts`；后端入口：`POST /api/v1/sites/acme-account`（`create/update/delete`）。
- 已完成：`createAcmeAccount()` 在 CA 目录读取、账户注册和写账户文件前校验 `APPLY`；`updateAcmeAccountEmail()` 在 ACME POST 和本地写回前校验；`deleteAcmeAccount()` 在删除本地账户文件前校验。路由把 `b.confirm` 透传到三个领域函数。
- 前端反馈：ACME 创建/覆盖重建、邮箱更新、本地删除均改为危险确认框并要求 `APPLY`；影响说明包含 CA、联系邮箱、EC P-256 私钥/KID 替换、邮箱更新、本地账户删除、已签发证书不受影响和审计提示；成功后重新读取 ACME 状态。
- 权限与错误处理：路由继续保持 `admin/csrf/verifyCsrf/requireAdmin`，领域层确认词守卫作为纵深防御；缺省或错误确认词返回 412，集成测试证明不会进入 ACME 网络注册、邮箱更新或文件删除通道。
- 审计点：ACME 账户创建/重建、邮箱更新和删除继续由 `certs.acme-account.create/update-email/delete` 审计；本切片未新增审计动作。
- 测试点：契约增至 66/66，固定后端守卫、路由透传、API 签名/请求体、前端三个入口和 `APPLY` 调用；集成测试新增三类动作缺省/错误确认词 412 用例。完整 `npm test` 409/409，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03b4d2-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只完成 ACME 账户写动作确认词与前端影响说明收敛，不代表 ACME 证书签发域完成。
- 未完成/不得宣称：ACME CA 连通性、账户恢复、证书签发/续签、DNS-01、私钥权限、写后读回、统一 plan/回滚草稿、NAS 真机验收和 390px 巡检仍为 UNVERIFIED；真实 ACME 注册、邮箱更新或账户删除必须等待用户明确批准，自动模式不得代填确认词。

### 10.44 D3.14-03c-1 站点 DNS 删除统一计划执行器（2026-12-20）

- 前端入口：本切片暂不切换 UI；统一计划入口为 `POST /api/v1/plans`、`POST /api/v1/plans/:id/apply`、`GET /api/v1/plans/:id/verify`。后端入口：`src/domain/plans.ts`、`src/domain/plan-executors.ts`、`src/domain/plan-verification.ts`。
- 已完成：新增红级已实现动作 `sites.dns.delete`，统一生成摘要、影响说明和无自动回滚说明；执行器复用 `dnsSave()` 的 `APPLY` 守卫、DNS 审计和不存在账户错误；注册执行器失败时计划进入 `failed` 并持久化错误；核验器通过 `dnsAccounts()` 做删除后读回。
- 权限与错误处理：计划创建/执行继续由 `/api/v1/plans` 与 `/api/v1/plans/:id/apply` 的管理员、CSRF、红级 `APPLY`、TTL、乐观锁和能力检查保护；执行器内部再次复用领域层 `APPLY` 守卫，形成纵深防御。
- 审计点：计划创建写 `plan.create`，执行成功写 `plan.apply`，DNS 删除领域写 `dns.delete`；执行失败写计划 `failed` 状态和错误摘要，不写成功 `plan.apply`。
- 测试点：契约增至 67/67；集成测试覆盖计划创建、缺省/错误确认词 412、不存在账户执行 404、计划失败读回；新增执行器单元测试；完整 `npm test` 412/412，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c1-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只证明 DNS 删除可经统一计划执行和读回，不代表所有站点写动作已迁移。
- 未完成/不得宣称：其余站点/证书/ACME/运行环境/模板写动作迁移、统一回滚草稿、备份恢复、前端计划中心切换、NAS 真机验收和 390px 巡检仍为 UNVERIFIED；真实 DNS 删除必须等待用户明确批准，自动模式不得代填确认词。

### 10.45 D3.14-03c-2 站点证书删除统一计划执行器（2026-12-20）

- 前端入口：本切片暂不切换 UI；统一计划入口为 `POST /api/v1/plans`、`POST /api/v1/plans/:id/apply`、`GET /api/v1/plans/:id/verify`。后端入口：`src/domain/plans.ts`、`src/domain/plan-executors.ts`、`src/domain/plan-verification.ts`。
- 已完成：新增红级已实现动作 `sites.cert.delete`，统一生成摘要、影响和回收站/恢复说明；执行器复用 `certDelete({ domain, force, confirm: 'DELETE' }, actor)`，保留证书引用检查、容器回收站移动和 `certs.delete` 审计；执行失败时计划进入 `failed`，核验器通过 `managedCertificates()` 做证书库删除读回。
- 权限与错误处理：计划层继续执行管理员、CSRF、红级 `APPLY`、TTL、乐观锁和能力检查；领域层继续要求 `DELETE` 确认词，形成双层确认和纵深防御。
- 审计点：计划创建写 `plan.create`，执行成功写 `plan.apply`，证书删除领域写 `certs.delete`；执行失败写计划 `failed` 状态和错误摘要，不写成功 `plan.apply`。
- 测试点：契约增至 68/68；集成测试覆盖计划创建、缺省/错误 `APPLY` 412、不存在证书执行返回 404、计划失败读回；单元测试覆盖执行器注册与领域委托；完整 `npm test` 415/415，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c2-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只证明证书删除可经统一计划执行和读回，不代表证书上传/签发等生命周期已迁移。
- 未完成/不得宣称：证书上传、自签、ACME 签发、批量应用、统一回滚草稿、前端计划中心切换、NAS 真机验收和 390px 巡检仍为 UNVERIFIED；真实证书删除必须等待用户明确批准，自动模式不得代填确认词。

### 10.46 D3.14-03c-3 站点自签证书统一计划执行器（2026-12-20）

- 前端入口：本切片暂不切换 UI；统一计划入口为 `POST /api/v1/plans`、`POST /api/v1/plans/:id/apply`、`GET /api/v1/plans/:id/verify`。后端入口：`src/domain/plans.ts`、`src/domain/plan-executors.ts`、`src/domain/plan-verification.ts`。
- 已完成：新增红级已实现动作 `sites.cert.selfsign`，统一生成摘要、影响和回滚说明；执行器复用 `certSelfSign({ domain, altNames, days, site }, actor)`，保留 OpenResty 容器 openssl 生成、证书库写入、可选站点应用和 `certs.selfsign` 审计；执行失败时计划进入 `failed`，核验器通过 `managedCertificates()` 做入库读回。
- 权限与错误处理：计划层继续执行管理员、CSRF、红级 `APPLY`、TTL、乐观锁和能力检查；领域层继续负责容器、openssl、域名/SAN 和站点应用错误，失败不写成功 `plan.apply`。
- 审计点：计划创建写 `plan.create`，执行成功写 `plan.apply`，自签证书领域写 `certs.selfsign`；执行失败写计划 `failed` 状态和错误摘要。
- 测试点：契约增至 69/69；集成测试覆盖计划创建、缺省/错误 `APPLY` 412、无 OpenResty 时失败留痕；单元测试覆盖执行器注册与领域委托；完整 `npm test` 418/418，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c3-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只证明自签证书可经统一计划执行和读回，不代表证书上传/ACME 签发已迁移。
- 未完成/不得宣称：证书上传因 PEM 会进入 `plans.json` 持久化，必须先做计划参数密钥密封；ACME 签发需处理长任务、DNS-01 和进度；统一回滚草稿、前端计划中心切换、NAS 真机验收和 390px 巡检仍为 UNVERIFIED；真实自签证书生成必须等待用户明确批准，自动模式不得代填确认词。

### 10.47 D3.14-03c-4 计划参数密钥密封与 API 脱敏（2026-12-20）

- 前端入口：本切片不改变前端交互；统一计划 API 为 `POST /api/v1/plans`、`GET /api/v1/plans`、`GET /api/v1/plans/:id`、`POST /api/v1/plans/:id/apply`。后端入口：`src/core/plan-secrets.ts`、`src/domain/plans.ts`、`src/server.ts`。
- 已完成：新增递归敏感字段识别、AES-256-GCM 密封、执行期解密和 API 脱敏；计划创建与 `diff.params` 落盘前密封，`persist()` 对执行期解密后的内存参数再次密封，计划创建/取消/执行/列表/详情统一返回脱敏对象；单计划 GET 改用 `publicPlan(getPlan())`。
- 权限与错误处理：密封复用应用数据目录 `secrets.key`（0600），不新增前端可读取密钥；解密失败由计划执行错误路径进入 `failed` 并保留错误码，不伪造执行成功。
- 审计点：计划创建仍写 `plan.create`，执行成功写 `plan.apply`，取消写 `plan.cancel`；审计只记录 planId、kind、risk、actor 和原因，不记录敏感参数值。
- 测试点：新增 `tests/unit/plan-secrets.test.mjs` 3 项；集成测试覆盖 HTTP 创建/详情不泄漏 PEM/令牌且 `plans.json` 为 `v1:` 密文；契约增至 70/70；完整 `npm test` 423/423，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c4-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片证明计划参数不会以明文落盘或经 API 返回，但不代表证书上传/ACME 签发已迁移。
- 未完成/不得宣称：密钥文件丢失后的历史计划恢复、证书上传执行器、ACME 长任务、统一回滚草稿、前端计划中心切换、NAS 真机验收和 390px 巡检仍为 UNVERIFIED；自动模式不得执行真实证书或站点写操作。

### 10.48 D3.14-03c-5 站点证书上传统一计划执行器（2026-12-20）

- 前端入口：本切片暂不切换 UI；统一计划入口为 `POST /api/v1/plans`、`POST /api/v1/plans/:id/apply`、`GET /api/v1/plans/:id/verify`。后端入口：`src/domain/plans.ts`、`src/domain/plan-executors.ts`、`src/domain/plan-verification.ts`。
- 已完成：新增红级已实现动作 `sites.cert.upload`，统一生成摘要、影响和回滚说明；执行器复用 `certUpload({ domain, altNames, cert, key, site, source: 'upload' }, actor)`，保留 PEM 完整性、OpenResty 容器、openssl 域名/SAN/密钥匹配、证书安装、证书库写入、可选站点应用和 `certs.upload` 审计；执行失败时计划进入 `failed`，核验器通过 `managedCertificates()` 做入库读回。
- 权限与错误处理：计划层继续执行管理员、CSRF、红级 `APPLY`、TTL、乐观锁和能力检查；领域层继续负责 PEM、容器、域名/SAN、密钥匹配和站点应用错误，失败不写成功 `plan.apply`。
- 审计点：计划创建写 `plan.create`，执行成功写 `plan.apply`，证书上传领域写 `certs.upload`；执行失败写计划 `failed` 状态和错误摘要，不记录 PEM 正文。
- 测试点：契约增至 71/71；集成测试覆盖计划创建、缺省/错误 `APPLY` 412、非法 PEM 400、failed 读回；单元测试覆盖执行器注册与领域委托；完整 `npm test` 426/426，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c5-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只证明证书上传可经统一计划执行和读回，不代表 ACME 签发或批量应用已迁移。
- 未完成/不得宣称：ACME 签发、批量应用、统一回滚草稿、前端计划中心切换、NAS 真机验收和 390px 巡检仍为 UNVERIFIED；真实证书上传必须等待用户明确批准，自动模式不得代填确认词。

### 10.49 D3.14-03c-6 ACME 账户删除统一计划执行器（2026-12-20）

- 前端入口：本切片暂不切换 UI；统一计划入口为 `POST /api/v1/plans`、`POST /api/v1/plans/:id/apply`、`GET /api/v1/plans/:id/verify`。后端入口：`src/domain/plans.ts`、`src/domain/plan-executors.ts`、`src/domain/plan-verification.ts`。
- 已完成：新增红级已实现动作 `sites.acme-account.delete`，统一生成摘要、影响和回滚说明；执行器复用 `deleteAcmeAccount(actor, 'APPLY')`，保留本地账户文件删除和 `certs.acme-account.delete` 审计；成功后核验器通过 `acmeAccountStatus()` 确认账户不存在。
- 权限与错误处理：计划层继续执行管理员、CSRF、红级 `APPLY`、TTL、乐观锁和能力检查；领域层继续要求 `APPLY`，形成双层确认。
- 审计点：计划创建写 `plan.create`，执行成功写 `plan.apply`，ACME 账户删除领域写 `certs.acme-account.delete`；执行失败写计划 `failed` 状态和错误摘要。
- 测试点：契约增至 72/72；集成测试覆盖计划创建、缺省/错误 `APPLY` 412、正确执行 applied、核验读回；单元测试覆盖执行器注册与领域委托；完整 `npm test` 429/429，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c6-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只证明 ACME 本地账户删除可经统一计划执行和读回，不代表 ACME 签发或账户创建/更新已迁移。
- 未完成/不得宣称：ACME 签发、账户创建/邮箱更新、批量应用、统一回滚草稿、前端计划中心切换、NAS 真机验收和 390px 巡检仍为 UNVERIFIED；真实 ACME 账户删除必须等待用户明确批准，自动模式不得代填确认词。

### 10.50 D3.14-03c-7 DNS 账户保存统一计划执行器（2026-12-20）

- 前端入口：本切片暂不切换 UI；统一计划入口为 `POST /api/v1/plans`、`POST /api/v1/plans/:id/apply`、`GET /api/v1/plans/:id/verify`。后端入口：`src/domain/plans.ts`、`src/domain/plan-executors.ts`、`src/domain/plan-verification.ts`。
- 已完成：新增红级已实现动作 `sites.dns.save`，统一生成摘要、影响和回滚说明；执行器复用 `dnsSave()` 的名称/区域/凭据校验、密封存储、`dns.create`/`dns.update` 审计；成功后核验器通过 `dnsAccounts()` 做账户列表读回。
- 权限与错误处理：计划层继续执行管理员、CSRF、红级 `APPLY`、TTL、乐观锁和能力检查；领域层继续要求 `APPLY`，非法区域/缺凭据/不存在更新目标均失败留痕，不写成功 `plan.apply`。
- 审计点：计划创建写 `plan.create`，执行成功写 `plan.apply`，DNS 保存领域写 `dns.create`/`dns.update`；执行失败写计划 `failed` 状态和错误摘要，不记录 AccessKey Secret。
- 测试点：契约增至 73/73；集成测试覆盖计划创建、密钥参数脱敏、缺省/错误 `APPLY` 412、合法保存 applied 与 verify、非法区域 400/failed；单元测试覆盖执行器注册与领域委托；完整 `npm test` 432/432，typecheck/build 通过，日志 `/tmp/fnbox-d3-14-03c7-test.log`。
- 验收说明：本地静态、契约、单元、集成、UI 审计、完整测试和生产构建通过；本切片只证明 DNS 账户创建/更新可经统一计划执行和读回，不代表 ACME 签发已迁移。
- 未完成/不得宣称：ACME 签发、ACME 账户创建/邮箱更新、批量应用、统一回滚草稿、前端计划中心切换、NAS 真机验收和 390px 巡检仍为 UNVERIFIED；真实 DNS 凭据写入必须等待用户明确批准，自动模式不得代填确认词。
