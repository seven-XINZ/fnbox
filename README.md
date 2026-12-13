# fnbox · 飞牛 fnOS 应用层管理面板

[![CI](https://github.com/seven-XINZ/fnbox/actions/workflows/ci.yml/badge.svg)](https://github.com/seven-XINZ/fnbox/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/seven-XINZ/fnbox)](https://github.com/seven-XINZ/fnbox/releases/latest)
[![License](https://img.shields.io/github/license/seven-XINZ/fnbox)](LICENSE)

fnbox 是运行在飞牛 fnOS 应用中心沙箱内的 NAS 管理面板，面向日常运维、容器、网站、文件、网络安全、告警审计和计划任务等场景。

它以 `package` 用户运行，通过飞牛网关、Unix Socket、受控 SSH 桥和官方 `fnos-cli` 访问系统能力；不把应用改成 root，也不替代飞牛原生系统管理。1.0.0 起作为干净的正式版历史起点，更早的实验性提交、标签和 Release 已从 GitHub 远端清理。

## 产品定位

- **NAS 管理面板**：高密度桌面布局与移动端卡片布局，覆盖高频运维操作。
- **应用层闭环**：优先使用飞牛官方 API、应用沙箱和已授权通道；能力不足时明确降级，不伪造数据。
- **安全优先**：写操作走计划、预演、乐观锁、二次确认、审计和变更账本。
- **只读边界**：存储与硬盘、电源和重启当前只提供只读监控，不开放宿主级危险写操作。
- **零整页刷新**：仪表盘、Docker、文件、告警等页面静默自动刷新，不依赖手动刷新按钮。

## 核心能力

### 总览与系统监控

- 真实 CPU、内存、负载、磁盘、网络、温度、容器和天气数据。
- 仪表盘问候语、天气卡片可独立开关。
- 系统监控、资源趋势、服务状态和能力探测结果。
- 存储与硬盘、电源状态保持只读监控。

### Docker 与容器运维

- 容器、Compose、镜像、网络、卷、仓库和服务设置。
- 容器启动、停止、重启、删除、日志、终端和一次性命令。
- 容器监控曲线、端口映射、Docker 资源与事件查看。
- 高危写操作保留备份、预演、确认和审计记录。

### 网站、证书与运行环境

- 站点配置、默认首页、404 页面、模板库和运行环境。
- OpenResty/Nginx 配置快照与站点访问控制。
- 证书上传、自签、ACME 账户、DNS 账户和证书批量应用。
- 网站模板、运行时生命周期和站点级操作闭环。

### 文件、任务与备份

- 授权目录浏览、在线文本编辑、上传、下载、复制、移动和删除预演。
- 计划任务、配置备份、备份恢复和执行历史。
- restic 快照备份支持本地/SFTP/WebDAV/S3 仓库、AES-256-GCM 密码密文、备份预演、保留策略、快照文件树、临时目录恢复与抽样 SHA-256 校验；原路径恢复和快照删除均需显式确认。
- backrest 仅只读检测进程、配置与本地仓库快照，不写入其数据库、配置或调度计划。
- 文件路径经过 realpath 与授权根校验，避免越权访问。

### 网络、安全与远程终端

- 防护名单、IP 防护、批量封禁与自动防护。
- 宿主防火墙只读接管、受控规则查看和高危写操作确认。
- IP 访问地图、离线地图、地图缩放、归属地和访问来源详情。
- 城市聚合支持 24h/7d/30d、放行/拦截/未知筛选、城市下钻与 IP 明细分页；ip2region IPv4/IPv6 库可手动导入或按 URL + SHA256 更新，缺失/损坏时降级到内置国家级库。
- 端口转发、SSH 多主机终端、会话标签、重连和主机指纹确认。

### 告警、审计与体检

- 活动告警、阈值规则、告警历史和飞牛通知接入。
- 审计日志、配置变更账本、操作详情和诊断包导出。
- 飞牛系统体检、检查项库、闭环工单和修复建议。
- 应用商店支持飞牛官方、GitHub Release 源与 fnpack.json 外部源；源管理、条件同步、缓存降级、来源筛选、仅未安装/可更新筛选和安装预览。
- fnpack 安装复用 preview → APPLY → 管理员口令 → 下载大小/SHA256 校验 → `fnos-cli` 安装 → 审计读回；默认拒绝内网和云元数据地址，内网源需显式开关。
- 数据库管理、全局命令面板和多套主题。

## 技术栈

- **前端**：Vue 3、Vite、TypeScript、Pinia、Vue Router、自研 Modal/Toast/确认框组件。
- **后端**：Node.js、TypeScript、Unix Socket 网关、SSH2、参数化命令执行。
- **打包**：FPK 生命周期脚本、双架构 `fnos-cli`、离线 GeoIP 数据。
- **测试**：单元测试、契约测试、集成测试、UI 静态体检和 TypeScript 严格检查。
- **部署**：飞牛应用中心 FPK、网关模式/端口模式、热更新与部署备份脚本。

## 本地开发

推荐使用 Node.js 22，最低支持 Node.js 20。

```bash
npm ci
npm run typecheck
npm test
```

启动前端开发服务器：

```bash
npm run dev:web
```

另开终端启动已编译的服务端：

```bash
npm run dev
```

修改服务端 TypeScript 后执行：

```bash
npm run build
```

`npm run dev` 使用 `app/server/dist/index.js`；生产环境不启用 `FNBOX_DEV_IDENTITY`。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev:web` | 启动 Vite 前端开发服务器 |
| `npm run dev` | 启动本地服务端 |
| `npm run typecheck` | TypeScript 严格类型检查 |
| `npm run test:unit` | 运行单元测试 |
| `npm run test:contract` | 运行导航、体检、清单和安全契约测试 |
| `npm run test:integration` | 启动临时服务运行集成测试 |
| `npm run test:ui` | 运行 fnbox UI 基础静态体检 |
| `npm test` | 构建后运行 UI 体检和全部测试 |
| `npm run build` | 编译服务端、内联依赖并构建前端 |
| `npm run build:fpk -- --platform x86` | 构建 x86 FPK |
| `npm run build:fpk -- --platform arm` | 构建 ARM FPK |
| `npm run fpk` | 构建并输出 x86/ARM 双架构 FPK |

构建产物位于 `dist/`，该目录不纳入 Git。

## 安装到飞牛 NAS

1. 在飞牛应用中心开启“允许手动安装”。
2. 上传对应架构的 FPK：
   - x86 设备：`dist/fnbox_1.1.0_x86.fpk`
   - ARM 设备：`dist/fnbox_1.1.0_arm.fpk`
3. 安装向导选择 **网关模式**（推荐）或端口模式。
4. 首次安装设置至少 8 位管理员确认口令；AI 配置可留空。
5. 安装完成后从飞牛桌面 fnbox 图标进入，或访问 `/app/fnbox/`。

命令行安装示例：

```bash
appcenter-cli install-fpk fnbox_1.1.0_x86.fpk -e install.env
appcenter-cli start fnbox
appcenter-cli status fnbox
```

`install.env` 示例：

```bash
wizard_access_mode=gateway
wizard_service_port=8621
wizard_ai_enabled=false
wizard_ai_provider=none
wizard_admin_password=<至少 8 位>
```

### 从 1.4.2 升级到 1.5.0

1.5.0 在联动媒体库新增“联动巡检”和“容器配置引导”。联动巡检通过 Docker 只读列表与本机 TCP/HTTP GET 探测，展示 MoviePilot V3、Emby、qBittorrent、Jackett、FlareSolverr、SubFinderPro 的容器状态、端口、挂载、五条联动链路和媒体根一致性；它不读取容器环境变量、`user.db`、`app.env`、`settings.json` 或密钥，也不会启停容器、改写 Compose、移动媒体文件或清理字幕。容器配置引导覆盖六个容器的端口、挂载、环境变量、首次初始化、MoviePilot 联动映射、验证步骤和数据安全边界；真实密钥仍应在各服务控制台或 fnbox 加密配置中录入。升级前先备份 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`，再在应用中心手动安装对应架构的 1.5.0 FPK。

### 从 1.4.1 升级到 1.4.2

1.4.2 在联动媒体库的镜像输入框中提供官方、LinuxServer 和社区可选镜像目录，支持从候选列表选择，也允许手动填写可信镜像；后端会校验镜像引用格式并通过配置接口返回目录。Sonarr/Radarr/Prowlarr 上游不提供官方 Docker 镜像，目录中的 LinuxServer 与 hotio 均为第三方维护选项。候选镜像不会自动拉取或启动，第三方镜像的标签、架构、挂载路径和权限需在部署前确认。升级前先备份 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`，再在应用中心手动安装对应架构的 1.4.2 FPK。

### 从 1.4.0 升级到 1.4.1

1.4.1 保持媒体 API Key 加密落盘和普通配置接口掩码返回；媒体服务表格新增小眼睛，管理员点击后通过独立 reveal 接口临时查看明文，操作写入审计，前端刷新或保存后清除明文。升级前先备份 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`，再在应用中心手动安装对应架构的 1.4.1 FPK。

### 从 1.3.1 升级到 1.4.0

1.4.0 新增联动媒体库第一期，提供媒体容器/挂载/端口/目录只读快照、媒体目录扫描、Compose 预览、目录创建、硬链接/复制整理、Compose 写入/启动和 Jellyfin/Emby/Plex 库刷新计划。所有真实写操作均需预览、确认词、审计和读回；媒体 API Key 使用 AES-256-GCM 加密保存在数据目录。升级前先备份 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`，再在应用中心手动安装对应架构的 1.4.0 FPK；`media-library.json`、`media-library-plans.json`、扫描缓存和 Compose 备份均位于数据目录，升级不会删除。

### 从 1.3.0 升级到 1.3.1

1.3.1 修复 Node 22 下 fnpack 外部源域名同步的 DNS lookup 回调兼容问题。升级前先备份 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`，再在应用中心手动安装对应架构的 1.3.1 FPK；`fnpack-sources.json`、`sources/` 缓存和 restic 数据均位于数据目录，升级不会删除。

### 从 1.2.0 升级到 1.3.0

1.3.0 在备份页新增 restic 快照备份子视图，旧 JSON 配置备份保持不变。升级前先备份 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`，再在应用中心手动安装对应架构的 1.3.0 FPK；`restic-repos.json`、`restic-jobs.json`、运行记录和临时恢复目录位于数据目录，升级不会删除。restic 能力依赖 Docker 与 `restic/restic:0.18.1` 镜像；无 Docker 时页面会降级为未启用，不影响旧配置备份。

### 从 1.0.0 升级到 1.1.0

1.1.0 新增 fnpack.json 外部应用源。升级前先备份 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`，再在应用中心手动安装对应架构的 1.1.0 FPK；`fnpack-sources.json` 与 `sources/` 缓存位于数据目录，升级不会删除。

### 版本号重置与降级安装

1.0.0 是正式版版本号重置，数值上低于历史 3.8.0。若飞牛应用中心拒绝覆盖安装：

1. 先备份 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`。
2. 优先尝试应用中心手动安装 1.0.0 FPK。
3. 若明确提示版本降级且无法覆盖，可在飞牛应用中心卸载 fnbox；卸载脚本默认保留 `@appdata/fnbox` 数据。
4. 重新安装 1.0.0 FPK，并确认数据目录未被删除。
5. 启动后检查 `/api/health`、会话、导航和关键页面。

详细步骤见 [运行手册](docs/runbook.md)。

## 安全模型

- 只信任飞牛网关注入的 `X-Trim-Userid`、`X-Trim-Isadmin`、`X-Trim-Username`。
- 非 GET 请求校验 `X-Fnbox-Csrf` 与 `fnbox_csrf` Cookie。
- 写操作先生成计划，包含 summary、diff、impacts、rollback、expiresAt 和 resourceVersion。
- `apply` 必须携带 `expectedVersion`；版本不匹配返回 412，计划过期返回 409。
- 通用红色动作以管理员会话 + CSRF + `confirm=APPLY` 确认词为门槛，不额外校验应用口令；额外管理员确认口令仅用于 fnpack 应用安装（`adminPasswordOk` 校验，哈希为空时默认关闭）。
- 文件路径经过 realpath 与授权根校验；命令使用参数数组和超时，不做 shell 字符串拼接。
- 应用以 `package` 用户运行，不声明 root；特权 SSH 桥仅用于已保存并授权的主机。
- 每次创建、执行、失败和回滚都写入审计与变更账本。

详见 [安全模型](docs/security.md)。

## 能力探测与降级

fnbox 不假设自己拥有系统权限。启动时并发探测 T1 官方 API、T2 系统只读、T3 Docker、T4 实验适配器和 T5 飞牛原生执行面，并通过 `/api/v1/capabilities` 输出原因、证据和可用状态。

- 能力缺失时页面仍可渲染，并显示原因、影响和下一步。
- 不使用 mock 数据冒充真实系统状态。
- 无权限操作引导到飞牛原生入口或已授权 SSH 桥，不以 root 绕过。
- 单域失败不拖垮全局，其他监控和管理能力继续可用。

详见 [能力探测与降级](docs/capabilities.md)。

## 目录结构

```text
app/ui/                 飞牛应用中心 iframe 配置与图标
cmd/                    安装、升级、启动、停止、卸载生命周期脚本
config/                 应用权限与资源声明
wizard/                 安装、配置、升级和卸载向导
src/                    Node 服务端 TypeScript 源码
web/src/                Vue 3 前端源码
scripts/                服务端打包、UI 体检与 FPK 构建脚本
tests/                  单元、契约和集成测试
docs/                   运维、安全、能力和 UI 设计文档
deploy/                 远端热更新与部署辅助脚本
vendor/fnos-cli/        飞牛原生 CLI 双架构二进制
manifest/               FPK 清单与应用元数据
```

## 文档

- [运行手册](docs/runbook.md)：安装、升级、回滚、日志、冒烟和常见问题。
- [安全模型](docs/security.md)：身份、CSRF、写路径、文件、命令、密钥和浏览器安全。
- [能力探测与降级](docs/capabilities.md)：T1–T5 能力层与降级原则。
- [UI 设计规范](docs/ui-design-system.md)：fnbox 专用高密度 NAS 管理面板设计规范。
- [变更记录](CHANGELOG.md)：版本变更与 UI 工程化记录。

## 社区反馈与 Issue 模板

fnbox 的反馈按场景结构化沉淀，提交前请尽量填写版本、架构、fnOS 版本、复现步骤、预期/实际行为和脱敏日志：

- **安全相关**：使用“安全相关”模板；可直接利用的问题请优先通过[私密安全公告](https://github.com/seven-XINZ/fnbox/security/advisories/new)报告，不要在公开 Issue 粘贴密钥或利用细节。
- **能力缺口**：使用“能力缺口 / 功能建议”模板，写清目标场景、当前替代方案、验收标准、权限与数据边界。
- **UI/UX**：使用“UI/UX 问题与体验优化”模板，附页面路由、设备视口、浏览器和脱敏截图。
- **缺陷与部署**：普通功能异常使用“缺陷报告”，FPK 安装/升级/卸载和 fnOS 兼容性使用“NAS 安装 / 升级 / 部署”。
- **媒体联动**：MoviePilot、Emby、Jellyfin、Plex、qBittorrent、小米音响等联动问题使用“媒体联动 / 第三方服务”。
- **文档、性能与咨询**：分别使用文档、性能/稳定性和使用咨询模板。

完整分类、标签约定和提交要求见 [CONTRIBUTING.md](.github/CONTRIBUTING.md)。

## 许可

本项目基于 [MIT License](LICENSE) 开源。隐私与本地数据处理说明见 [PRIVACY.md](PRIVACY.md)。
