# Changelog

## 1.5.2 — 2026-12-13

### 飞牛应用中心 FPK 结构修复

- 修复 Web 应用中心手动安装时“解压 app.tgz 失败”的前置校验问题：外层 FPK 恢复为飞牛官方结构，根级包含 `app.tgz`、`cmd/`、`config/`、`wizard/`、`ui/`（由 `app.tgz` 提供）、`manifest` 与图标。
- 运行时 `server/`、`ui/`、`package.json`、`openapi.json` 等载荷只放入内层 `app.tgz`，不再直接铺到外层 FPK 根目录；构建脚本新增外层结构与内层关键成员自检。
- `cmd/common.sh` 增加脚本目录旁 `app.tgz` 候选路径，兼容应用中心暂存目录与 `TRIM_APPDEST` 目标目录分离的生命周期执行方式。
- 保留安全解压、越界归档拒绝、入口缺失快速失败和启动前幂等补齐逻辑；本次为打包结构与生命周期兼容性修复，不改变 fnbox 业务功能。

## 1.5.0 — 2026-12-12

### MoviePilot 联动栈容器配置引导

- 联动媒体库新增“容器配置引导”视图，覆盖 MoviePilot V3、Emby、qBittorrent、Jackett、FlareSolverr、SubFinderPro 六个容器，按官方文档、官方镜像说明或 NAS 容器内项目 README 整理明文配置字段、端口、挂载、环境变量、首次初始化、MoviePilot 映射、验证步骤和安全边界。
- 新增 `GET /api/v1/media-library/stack-guides` 管理员只读接口，返回结构化引导数据；OpenAPI 新增 `MediaStackGuide` 与 `MediaStackGuidesResponse` schema。
- 引导内容明确区分“官方文档”和“NAS 定制镜像/项目自带说明”：SubFinderPro 未检索到公开官方文档时，不伪造官方来源，只引用 NAS 容器 README 与私有运维仓 Compose 作为线索。
- 所有引导均为静态说明，不自动启动/停止容器、不写 Compose、不移动媒体文件、不清理字幕；真实密码、API Key、Token、Cookie 仍通过 fnbox 加密配置或各服务控制台录入，普通 GET 不返回真实密钥。
- 新增引导领域单元测试、HTTP 集成测试和前端契约断言；补充 README 升级说明与本地验收文档。

### MoviePilot 联动栈只读巡检

- 联动媒体库新增“联动巡检”视图与 `GET /api/v1/media-library/stack-inspection` 管理员只读接口，覆盖 MoviePilot V3、Emby、qBittorrent、Jackett、FlareSolverr、SubFinderPro 六个容器。
- 巡检只读取 Docker `/containers/json?all=1` 元数据，并对本机候选端口执行 TCP/HTTP GET 探测；不读取容器环境变量、`user.db`、`app.env`、`settings.json`、qBittorrent.conf 或任何密钥。
- 输出容器匹配/运行/缺失、发布端口、挂载、五条联动链路状态、媒体根一致性检查、警告/异常发现和安全边界；Docker Socket 不可用时整页降级为可读的权限/引擎提示。
- 前端新增链路状态表、巡检发现、容器与挂载明细和安全边界；OpenAPI 新增 `MediaStackInspection` 等 schema，补充单元、HTTP 集成和契约测试，完整 `npm test` 131/131 通过。
- 巡检不启动/停止容器、不写 Compose、不移动媒体文件、不清理字幕或数据库；端口可达只代表网络层可连接，不代表 MoviePilot 内已完成凭据和路径映射。

## 1.4.2 — 2026-12-12

### 媒体镜像第三方可选目录

- 联动媒体库 11 类服务的镜像字段新增 `imageOptions` 目录，覆盖官方、LinuxServer 与社区维护镜像；Sonarr/Radarr/Prowlarr 上游不提供官方 Docker 镜像，因此社区候选使用 LinuxServer 与 hotio；前端使用原生 `datalist` 提供可搜索候选，同时保留手动填写自定义镜像的能力。
- 后端 `GET /api/v1/media-library/config` 与状态快照返回 `catalog`，包含服务默认镜像、候选镜像来源、推荐标记和挂载注意事项。
- 保存配置时统一校验镜像引用，拒绝空白、控制字符、空格、`//`、`..` 和非法字符，避免把异常字符串写入 Compose 计划。
- OpenAPI 新增 `MediaImageOption`、`MediaServiceCatalogItem` schema，并在 `MediaLibraryConfig` 中增加 `catalog`；补充单元、HTTP 集成和前端契约测试。
- 候选镜像仅作为部署选项展示，不代表 fnbox 已在 NAS 上拉取或验证；第三方镜像的标签、架构、挂载路径和权限仍需管理员在实际部署前确认。

## 1.4.1 — 2026-12-12

### 媒体 API Key 临时查看

- 联动媒体库服务配置默认继续只返回掩码，不把 API Key 放入普通配置 GET 响应。
- 新增 `POST /api/v1/media-library/config/reveal`：仅管理员可调用，校验 CSRF，解密后临时返回指定服务 API Key，并写入 `media-library.api-key.reveal` 审计。
- 前端媒体服务表格新增小眼睛按钮；点击后临时回填明文并切换为文本输入，再次点击隐藏，保存成功或刷新页面后清除内存中的明文。
- OpenAPI 新增 reveal 路径与 `MediaApiKeyReveal` schema；补充单元、HTTP 集成和契约测试。
- 修复 `/medialib` 被同名动态占位路由覆盖的问题：移除 `DYNAMIC_PAGES` 中的 `medialib`，保留显式 Vue 路由，并增加契约防回归断言。
- 本地浏览器完成小眼睛展开/隐藏点击验收，完整 `npm test` 122/122 通过；构建 x86/arm 1.4.1 FPK。

## 1.4.0 — 2026-12-12

### 联动媒体库第一期

- 新增 `/medialib` 核心页面与“联动总览、目录与硬链接、媒体服务、Compose 编排、操作记录”五个视图；旧 `media` 动态占位页继续隐藏，`medialib` 从侧边栏隐藏集合移出。
- 只读快照覆盖媒体容器、镜像、状态、挂载、端口、宿主目录存在性与权限、媒体服务器连通性、`/dev/dri/renderD128` 硬件转码设备和联动检查项。
- 支持下载目录、媒体库目录、临时目录、Compose 项目/目录、时区、PUID/PGID、重启策略和 11 类媒体服务配置；媒体服务 API Key 使用 AES-256-GCM 加密落盘，GET 配置只返回掩码和 `hasApiKey`。
- 支持有界只读媒体目录扫描、Compose YAML 预览与端口/缺失目录/`latest` 标签风险提示；预览不写文件。
- 写操作统一进入计划链路：目录创建、Compose 写入为黄色动作并要求 `YES`；硬链接/复制整理、Compose 启动为红色动作并要求 `APPLY`；计划 15 分钟过期、带 `resourceVersion`，执行后写审计和变更账本。
- 硬链接/复制计划按相对路径映射源目录到目标媒体库，同 inode 与已存在目标跳过，不覆盖目标、不删除源文件；Compose 写入前备份旧文件，Compose 启动复用既有 Compose 项目升级链路。
- Jellyfin/Emby/Plex 支持触发库刷新；qBittorrent、Sonarr、Radarr 等需要账号/Cookie 或专用认证的服务本期只做配置与只读连通性探测，不伪造扫描能力。
- 新增媒体库领域单元测试、契约测试、OpenAPI 路径/schema、前端 API 与页面；本地实现和测试通过，未连接 NAS 执行真实 Docker、`/vol` 写操作或媒体服务器扫描。

## 1.3.1 — 2026-12-12

### fnpack 外部源同步热修

- 修复 Node 22 自定义 DNS lookup 在 `options.all=true` 时仍按单地址回调导致的 `Invalid IP address: undefined`；现在按 Node 契约返回地址数组，非 all 模式保持单地址回调。
- 新增 `createSafeLookup` all/单地址双模式单元测试；全量 113/113、UI 体检 100/100。

## 1.3.0 — 2026-12-12

### restic/backrest 备份同步

- 备份页在保留旧 JSON 配置备份的前提下新增“restic 快照备份”子视图；Docker 可用时通过官方 `restic/restic:0.18.1` 容器执行，检测不到 Docker 时整页降级为“未启用”并展示引导。
- 支持本地、SFTP、WebDAV、S3 仓库配置；仓库密码使用 AES-256-GCM 加密存储，列表仅返回掩码与 `hasPassword`，忘记密码时明确提示无法解密已有仓库。
- 备份任务支持多路径、排除规则、keep-daily/weekly/monthly、压缩策略和 dry-run 文件数/体积预演；真实备份后执行保留策略与 prune，并记录耗时、快照、文件数和字节数。
- 快照列表展示时间、短 ID、主机、路径、标签、大小和文件数；支持只读文件树、恢复演练、删除快照和仓库占用回读。
- 恢复默认进入数据目录下的 0700 临时目录，按 1% 均匀抽样比对源文件 SHA-256；恢复原路径必须选择高危模式、填写目标目录、勾选覆盖确认并输入 `RESTORE`。
- 删除快照必须输入 `DELETE`，服务端执行 `forget <snapshot> --prune` 后回读剩余快照与本地仓库占用；中断残留锁可通过清锁接口移除并重新执行备份。
- backrest 仅做进程、配置和本地仓库快照只读检测，递归脱敏 password/secret/token/apiKey/accessKey，不写 backrest 数据库、配置或调度计划。
- 初始化、备份、恢复、清锁和删除快照均写入审计；新增 restic 领域单元测试、HTTP 集成测试、OpenAPI 契约测试、前端 API/面板和任务 B 验收记录。

## 1.2.0 — 2026-12-12

### IP 访问地图离线化与城市聚合

- 新增 `src/core/ip2region.ts`：内置 xdb 头解析、内存搜索器、IPv4/IPv6 查询、私网/环回识别、缺失与损坏降级、手动导入、URL + SHA256 更新和审计。
- 离线库数据目录固定为 `/vol1/@appdata/fnbox/ipdb/`，支持 `ip2region_v4.xdb`、`ip2region_v6.xdb` 与兼容旧文件名；不把大体积 xdb 提交进 Git。
- 新增 `src/domain/access-log-parser.ts` 与 `src/domain/access-aggregation.ts`：从现有宿主日志文本提取时间、IP 和放行/拦截线索，按国家/省/市/运营商聚合，支持 24h/7d/30d、决策过滤、城市下钻和 IP 明细分页。
- `/map` 页面在不新增路由、不改变 35 个一级页面契约的前提下，增加“实时地图 / 城市聚合 / 离线库管理”三个子视图。
- OpenAPI 新增 ipdb status/import/settings/update 与 aggregates 五个路径及六个 schema；新增固定 IP、损坏导入、10 万条聚合性能、集成和契约测试。

## 1.1.0 — 2026-12-12

### 应用中心 fnpack 外部源

- 应用中心新增 fnpack.json 外部源管理子页，支持新增、编辑、启用/停用、删除、手动同步、优先级和内网访问开关。
- 同步支持 ETag/Last-Modified 条件请求、10 秒超时、失败重试 1 次、本地 sha256 索引缓存和断网/失败缓存降级。
- 解析器兼容 FnDepot V2 对象式 `apps` 与数组式 `apps`，逐条跳过缺字段、非法版本、非法下载协议和无匹配架构的条目并记录原因。
- 新增 fnpack 安装 preview/apply 链路：服务端重算预览、APPLY 确认词、管理员口令、临时目录下载、大小与 sha256 校验、`fnos-cli app install-fpk`、审计和安装后读回。
- 应用列表支持来源筛选、搜索、仅未安装、仅可更新；fnpack 详情展示来源、架构、大小、端口、SHA256 和上游仓库。
- 新增 `src/core/net-safe.ts` SSRF 防护层，默认拒绝环回、私网、链路本地和云元数据地址，内网源必须显式开启。
- OpenAPI 新增 6 个路径键、8 个操作和 fnpack schema；新增 fnpack 单元、契约和集成测试。

### UI 基础体验

- 新增 fnbox 专用 UI 设计规范，明确 NAS 管理面板优先、高密度与可回滚运维边界，不照搬消费级水滴、飞珠和棱镜开屏动效。
- 新增 `web/src/styles/ui-foundation.css`，统一移动端安全区、触控热区、点击高亮、滚动穿透、等宽数字、按压反馈和移动输入框字号。
- 新增 `npm run test:ui` 零依赖静态体检与 `tests/unit/ui-foundation.test.mjs` 契约测试。
- Modal 支持 Esc 关闭、打开聚焦和关闭后焦点恢复；全局确认框支持 Esc 取消，Toast 支持手动关闭。
- 新增空态、错误态、状态胶囊和指标数字全局兜底样式，扩展 UI 体检至 21 项。
- 首批移除 21 个页面中重复的 `.error-card` / `.empty-row` scoped 样式，保留特殊布局页面覆盖。
- 收敛 Docker 与防火墙页面的 `.state-pill` 重复色调定义，紧凑表格仅保留字号覆盖；UI 体检扩展至 22 项。
- 收敛告警、证书、数据库、防火墙、防护名单、体检、监控、站点和计划任务页面的状态胶囊样式；体检闭环状态映射到全局语义色，UI 体检扩展至 23 项。
- 收敛 Terminal 与容器执行弹窗的 `status-pill` 别名样式，并将 17 个页面的移动端卡片桌面隐藏规则、12 个页面的弹窗操作栏布局统一到全局基础样式；UI 体检扩展至 25 项。
- 移除仅保留 Provider、没有实际组件使用的 `naive-ui` 运行时与主题覆盖 getter，前端统一使用自研 Modal、Toast、确认框和 CSS 主题变量；UI 体检扩展至 26 项。
- 收敛 `.btn.mini`、`.data-table` 和 `.form-field` 的跨页面重复基础样式，页面仅保留间距、字重和密度覆盖；UI 体检扩展至 27 项。
- 收敛 `.row-actions`、`.small` 和 `.muted` 通用工具类，保留 nowrap、11px 紧凑小字等场景覆盖；UI 体检扩展至 28 项。
- 收敛 `.mobile-item`、`.mobile-head`、`.mobile-meta` 移动端卡片公共结构，页面仅保留卡片边框、列表分隔和对齐差异；UI 体检扩展至 29 项。
- 移动端弹窗和确认框补充底部安全区适配；Compose 编辑器警告图标由 Emoji 改为线性 SVG。

## 1.0.0 — 2026-12-11

### 正式发布

- 发布 Vue 3 + Vite + TypeScript 管理外壳，统一桌面与移动端信息架构。
- 移除旧 vanilla UI、`/legacy` iframe 兼容路由、3.7.3 入口、历史 FPK 构建产物和过期部署/检查脚本。
- 侧边栏从全量导航收敛为高频入口，命令面板保留全部页面搜索；收纳页面仍可通过路由和命令面板访问。
- 仪表盘接入真实 CPU、内存、负载、磁盘、网络、天气、问候语和独立开关，数据静默自动刷新。
- Docker 覆盖概览、容器、Compose、镜像、网络、卷、仓库、服务设置、一次性命令、容器终端和监控曲线。
- 网站管理覆盖站点配置、模板库、运行环境、证书、ACME、DNS 账户和证书应用。
- 文件管理支持目录浏览、在线编辑、上传、复制、移动和删除预演。
- 计划任务、配置备份、系统监控、审计日志、告警中心和飞牛通知完成迁移。
- 防护名单、宿主防火墙、IP 批量防护、离线 IP 访问地图、端口转发和 SSH 多主机终端形成闭环。
- 新增数据库管理、应用商店、体检闭环、主题系统和全局命令面板。
- 完善单元测试、契约测试、集成测试、TypeScript 严格检查和 FPK 打包。
- 存储与硬盘、电源和重启保持只读监控，不开放宿主级危险写操作。

### 安全与运维

- 保留飞牛网关身份头、会话 CSRF、计划预演、乐观锁、审计和变更账本。
- 写操作按风险分级，红色动作需要 `APPLY` 确认词和管理员口令。
- 特权 SSH 桥仅用于已保存并授权的主机，操作前保留备份和输出证据。
- FPK 构建包含双架构 `fnos-cli`、应用 UI 配置、生命周期脚本和离线 GeoIP 数据。
