# 飞牛管家 FnBox

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub](https://img.shields.io/badge/repo-seven--XINZ/fnbox-181717?logo=github)](https://github.com/seven-XINZ/fnbox)

飞牛 fnOS 上的**全范围管理助手**，以原生 `.fpk` 应用形态交付：一个零第三方依赖的 Node 单进程后端 + 一套原生 ES Module 前端，通过 fnOS 桌面网关（unix socket）嵌入系统界面。

> 独立实现的新项目。fpk 打包规范参考了社区项目 `shuaishuai-nas`，fnOS 私有 WebSocket 协议参考了 `fnos-nas-mcp`，代码与界面均为重新编写。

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
| ![](docs/screenshots/13-settings-admin.png) | ![](docs/screenshots/14-login-fnos.png) |

| MoviePilot V3 全栈 | 全栈部署抽屉 |
| --- | --- |
| ![](docs/screenshots/25-stack-installed.png) | ![](docs/screenshots/27-stack-install.png) |

| 项目扩展：美化与功能 | Emby 镜像预设与可选增强 |
| --- | --- |
| ![](docs/screenshots/34-extensions.png) | ![](docs/screenshots/35-emby-presets.png) |

## 功能

| 页面 | 能力 |
| --- | --- |
| 仪表盘 | CPU / 内存 / 负载 / 存储 / 网络实时卡片，双线趋势图，一键体检（12 项），告警时间线，快捷入口 |
| 系统监控 | 2 秒采样的 CPU / 内存曲线，CPU 时间构成，进程排行（CPU / 内存排序、结束进程），磁盘 IO |
| 存储与硬盘 | 卷用量环、块设备表、SMART 抽屉（smartctl）、TRIM、fnOS 存储池 |
| Docker | 容器 / 镜像 / 网络 / 数据卷四页签，启停、重启、删除、日志、实时 stats、prune |
| 应用中心 | fnOS 已装应用、原生系统入口、内置 26 个服务模板一键生成 compose 并部署、部署状态轮询 |
| 媒体中心 | 14 种媒体 / 下载 / 索引 / 自动化组件可选配：Jellyfin、官方 Emby、Plex、Navidrome、Audiobookshelf、Calibre-Web、qBittorrent、Transmission、Jackett、FlareSolverr、IYUU Plus、MoviePilot V3、MoviePilot V3 全栈，以及飞牛影视 token 绑定；支持 API 连接、建库、扫描、一键自检 |
| 文件管理 | 飞牛层 / 根目录 / 全盘三档 scope，面包屑与跳转路径、上传（进度）、新建、重命名、下载、搜索、文本预览与在线保存；危险目录 403 EGUARDED + 显式 override，默认删除进回收站可还原，硬删需文件名确认，200/页分页 |
| 用户与权限 | fnOS 账号列表、当前身份、用户组；管理员可改密（原生接口） |
| 网络 | 网卡地址与实时速率、路由表、DNS、监听端口过滤、ping、带宽测速；多防火墙检测（fnOS 原生 / UFW / firewalld / nftables / iptables）与推荐说明 |
| 站点运维 | **站点工坊**：已装/新装应用、运行环境、静态站、反向代理、子站、TCP/UDP 转发、高级设置；多主机名/多端口、端口级 SSL、IPv6、一键 HTTPS、负载节点权重/策略/失败次数/超时/最大连接、FTP/数据库记录、目录创建、模板导入；证书库、数据库、运行环境、编排模板、WAF 草稿、完整性基线、巡检与运维报表；外部实例只读识别 |
| 日志 | 应用日志与系统日志，行数切换、SSE 实时跟随、下载、清空应用日志 |
| 计划任务 | 5 段 cron（`*` / `,` / `-` / `/`）解析、中文描述、下次执行时间、立即运行、启停、输出留存 |
| 备份同步 | rsync 增量任务、镜像删除开关、执行历史、输出抽屉 |
| 告警中心 | CPU / 内存 / 存储 / 温度 / 负载阈值、10 分钟去重、事件时间线、已读 / 清空 / 测试、Webhook |
| 设置 | 访问密码、fnOS 原生接口连接、存储授权目录、**10 套主题与自定义背景图**、刷新间隔、Webhook、审计记录、配置导出 |

## 站点工坊（1.2.5）

站点工坊不是“替用户装一堆服务”，而是把建站拆成可核对、可回退的步骤：

| 方式 | 能做什么 |
| --- | --- |
| 一键部署·已装应用 | 从已装容器、监听端口和应用目录识别目标，自动带出分组、域名、端口；只接管 FnBox 自己生成的配置 |
| 一键部署·新装应用 | 仅当显式勾选“明确创建容器”才拉镜像/写 compose/启动，否则只生成站点配置 |
| 运行环境 | PHP / Java / Node.js / Go / Python / .NET 站点；可同时记录 FTP 账户、创建独立数据库 |
| 静态网站 | 主机目录、模板导入、多端口、目录创建 |
| 反向代理 | 协议 + 主机 + 端口 + 路径、WebSocket、多节点负载、权重/策略/失败次数/超时/最大连接 |
| 子网站 | 父站下建子站、复用父站目录或独立目录、独立域名/端口 |
| TCP / UDP 转发 | 四层端口转发、UDP、多节点负载 |
| 高级设置 | 多主机名、端口级 SSL、批量端口、IPv6、HTTPS、备注、分组、代号与目录 |

向导固定在第六步给出 nginx / stream 配置预览；站点、证书、数据库、目录、容器互不删除。证书可自签、上传或 ACME DNS；外部 OpenResty / 1Panel 实例只读识别。

## 主题与背景

设置页可切换 `dark`、`anime`、`minimal`、`code`、`neon`、`comic`、`ink`、`animation`、`glass`、`custom` 十种主题，并上传自定义背景图（客户端压缩到 1600px，服务端只接受 `data:image/`，可调不透明度）。主题、强调色和背景通过 CSS 变量应用，刷新后由 `/api/settings` 与会话 `ui` 恢复。

## 媒体与自动化中心

「媒体中心」已经从“6 种媒体服务器”扩展为一套可选配的媒体自动化工具箱，共 14 个模板：

| 分组 | 组件 | 官方文档口径 |
| --- | --- | --- |
| 推荐全栈 | MoviePilot V3 全栈（MP V3 + 官方 Emby + qBittorrent + Jackett + FlareSolverr + 可选 SubFinder Pro） | 拓扑参考 `seven-XINZ/moviepilot-v3-stack`；镜像与变量改用各项目官方口径 |
| 媒体服务器 | Jellyfin、官方 Emby、Plex、Navidrome、Audiobookshelf、Calibre-Web | 各项目官方 Docker 文档；Emby 默认官方，自定义镜像可填第三方 |
| 下载器 | qBittorrent、Transmission | LinuxServer.io 官方镜像与变量 |
| 索引与解锁 | Jackett、FlareSolverr | LinuxServer / FlareSolverr 官方文档 |
| 自动化 | MoviePilot V3、IYUU Plus、NAS-Tools（旧版，社区镜像） | MoviePilot Wiki V3 / IYUU 官方文档；NAS-Tools 仅作遗留选配 |

### MoviePilot V3 全栈（配套可选配）

这是对 [`seven-XINZ/moviepilot-v3-stack`](https://github.com/seven-XINZ/moviepilot-v3-stack) 的 FnBox 适配，不是直接执行仓库的 `install.sh`：

- MP V3、qBittorrent、Jackett、FlareSolverr 用 **host 网络**，MP 内可直接填 `127.0.0.1:18080` / `127.0.0.1:9117` / `127.0.0.1:8191`。
- Emby 默认用 **官方 `emby/embyserver`**，qBittorrent 默认用 LinuxServer 官方镜像；`amilys/embyserver`、`helloz/qbittorrent` 不内置、不默认拉取，但可以在自定义镜像字段填写，只提示风险。
- 去掉了 `AUTH_SITE`、`IYUU_SIGN`、`PROXY_HOST`、`PUID=0` 等博客固定参数；PUID/PGID 默认 1000，安装时可改。
- 固定端口：MP 3000/3001、Emby 8096/8920、qB 18080、Jackett 9117、Flare 8191、SubFinder 19040；端口冲突会在安装前报错。
- 勾选 Jackett 自动带 FlareSolverr；SubFinder Pro 是社区镜像，默认不勾选。
- 安装后可在卡片上点「一键自检」，检查已选组件的端口和 HTTP 活性；账号、API Key、站点和媒体目录仍需按官方文档在 Web 内配置。

完整差异、目录约定、官方配置顺序见 [`docs/moviepilot-v3-stack.md`](docs/moviepilot-v3-stack.md)。

### 部署命令查看与修改

「媒体与自动化中心 → 安装任务 → 详情」现在可以：

- 查看实际执行的 Compose 文件和 `up / restart / down / logs` 命令；
- 直接编辑 `docker-compose.yml` 并保存；
- 「保存并重新部署」会写回文件并执行 `compose up -d --remove-orphans`；
- 复制 Compose 或命令到剪贴板。

FnBox 只执行固定的 compose 动作，不执行任意 shell；要改启动参数、卷、环境变量或镜像，改 Compose 后重新部署。

### 自定义镜像

安装抽屉的「高级：时区 / PUID / PGID / 自定义镜像」里，所有组件都可以覆盖默认镜像；MoviePilot V3 全栈还可以逐个组件填写。留空即使用官方默认镜像。

- 任意 `registry/name:tag`、`@sha256` 或社区镜像名都可以填写；不要求完整格式，也不做白名单。
- 服务端不校验、不拦截镜像名；只在界面提示“不推荐使用非官方镜像”。来源、安全、CPU 架构和变量兼容性由使用者负责，FnBox 不保证第三方镜像可用。
- 为避免破坏 Compose 结构，换行等控制字符会被移除；镜像字符串本身不改写、不改名。
- 已部署组件卡片会显示「自定义镜像」标记，Compose 与部署记录里保留实际镜像名。

安装流程不变：选择组件、授权目录、端口 → FnBox 生成 `docker-compose.yml` 并 `compose up -d`。区别在于：

1. 媒体服务器会创建媒体库目录、支持只读挂载、API 连接、建库与扫描；硬件转码只在检测到 `/dev/dri` 时可勾选。
2. 下载器按官方镜像设置 `PUID/PGID`、`WEBUI_PORT`、BT 端口和 `/downloads`；qBittorrent 首次临时密码在容器日志中。
3. Jackett、FlareSolverr、IYUU Plus 没有媒体库概念，安装后直接打开 Web 按官方向导配置，FnBox 不伪造 API Key 流程。
4. MoviePilot V3 使用 `jxxghp/moviepilot-v3:latest`，Web 3000 / API 3001，`stop_grace_period: 120s`，不映射 Docker Socket；首次访问 Web 初始化管理员和 API Key。
5. NAS-Tools 为社区维护的旧版镜像，与 MoviePilot V3 功能重叠，默认不推荐；同时安装时注意 3000 端口冲突。

> 所有默认端口、环境变量、目录都取各项目官方文档的默认值，不使用博客里的固定端口、`PUID=0`、`SUPERUSER/API_TOKEN` 或 `/opt/1panel` 路径。完整对照见 [`docs/media-stack.md`](docs/media-stack.md)。

### 进阶配置与美化（手动）

以下内容不是容器，FnBox 只在「项目扩展：美化与功能」里提供入口，不自动下载或执行第三方脚本：

- **Emby Crx**：首页轮播、LOGO 动画、弹幕入口、外部播放器增强；Chrome 扩展或服务端注入。
- **Emby.CustomCssJS / Emby 暗色主题**：Custom JS/CSS 管理、暗色主题包；注意第三方脚本 XSS。
- **embyExternalUrl**：详情页外链 PotPlayer / VLC / IINA。
- **Emby 弹幕**：`RyoLee/emby-danmaku`（浏览器或服务端注入）、`fengymi/emby-plugin-danmu`（ASS 字幕插件）。
- **Jellyfin Enhanced / ElegantFin**：Jellyfin 功能增强和纯 CSS 主题。
- **VueTorrent**：qBittorrent 替代 WebUI，暗色、响应式、RSS/搜索/日志。
- **Jellyseerr**：Jellyfin/Emby 请求与审批门户。
- **Homepage / Dashy**：NAS 首页仪表盘；`Homepage` 用 YAML，`Dashy` 可在浏览器里编辑。
- **Transmission-Web-Control / TMDB API**：第三方 WebUI 与元数据 Key，按项目 README 配置。

### 推荐搭建顺序

1. 先装下载器（qBittorrent 或 Transmission）和媒体服务器（Jellyfin 或官方 Emby）。
2. 再装 Jackett / FlareSolverr，在 Jackett 中添加站点并复制 API Key。
3. 最后装 MoviePilot V3：初始化管理员 → 添加下载器 → 添加媒体服务器 → 添加索引器 → 创建订阅。
4. PT 用户可再加 IYUU Plus，在向导中填爱语飞飞 Token，再添加下载器做辅种/转种。

### Emby 版本怎么选

- **官方 Emby**：FnBox 拉取 `emby/embyserver`，基础媒体库、多用户和播放免费，硬件转码等属于 Premiere。
- **已有 Emby 实例**：卡片上的「连接已有」只填地址和 API Key，用来纳管你已经在跑的实例；FnBox 不下载、不分发它的镜像。
- **开源全功能替代**：Jellyfin 是 Emby 的开源分支，硬件转码、多用户、插件都不收费，适合想要“全功能、不订阅”的场景。

本项目不内置“开心版”、破解镜像或授权绕过；仓库与 CI 不构建这类镜像。自定义镜像字段不拦截任何名字，是否使用由你确认来源、授权与供应链风险。

**Emby 版本说明**：默认安装 Emby 官方镜像 `emby/embyserver`，不内置“开心版”或授权绕过。需要“全功能、不订阅”的场景，优先选 **Jellyfin**；如果自行填写 `amilys/embyserver` 等社区镜像，FnBox 不拦截，但版权、授权和兼容性由你负责。

媒体目录必须位于「设置 → 存储授权」内；安装需要 Docker 与空闲端口。没有 Docker 时页面会明确提示，原生飞牛影视仍可正常使用。

## 快速开始（本机开发）

```bash
# Node ≥ 18，零依赖，无需 npm install
SS_PORT=8620 \
SS_DATA_DIR=/tmp/fnbox-data \
SS_ETC_DIR=/tmp/fnbox-etc \
SS_ROOTS=/vol1/1000 \
SS_BASE=/ \
node server/index.js
# 打开 http://127.0.0.1:8620
```

自检：

```bash
npm run check   # 语法 / 零依赖 / 无外链 / fpk 素材
npm test        # 临时端口起服务，跑接口与沙箱断言
```

## 打包与安装

```bash
npm run build:fpk                # 产出 dist/fnbox_1.0.0_x86.fpk
npm run release                  # 同时产出 x86 / arm，附 SHA256SUMS.txt
```

fnOS 应用中心 → 手动安装 → 选择 `.fpk`。安装向导可选设置访问密码；安装后由桌面图标「飞牛管家」进入。

## 架构

```
fpk/                 fpk 模板：manifest、privilege、cmd 生命周期、wizard、ui 入口、图标
scripts/             打包器（手写 ustar tar + gzip）、静态检查、实跑自检
server/
  index.js           HTTP 入口：多 unix socket + TCP 兜底、网关前缀剥离、认证 / CSRF、静态服务
  lib/               util / http / proc / caps / store / security / fnosws / fnosmgr / dockercli / scheduler / alerts
  routes/            16 个路由模块（auth system monitor storage docker apps files users network logs tasks alerts backups settings fnos checkup）
web/
  index.html         单页外壳（侧边栏 + 顶栏 + #view）
  ui.js              FB 基础库：图标、格式化、抽屉、弹窗、图表
  app.js             路由、API 封装、顶栏、轮询
  modules/           13 个页面模块（mount / refresh / cleanup）
data/catalog.json    26 个可一键部署的应用模板
```

- **零第三方依赖**：只用 Node 内置模块，无 `node_modules`，无 CDN、无外部字体。
- **单进程**：同一实例可同时监听多个 unix socket（`SS_SOCKETS`）与 `127.0.0.1:PORT`。
- **网关前缀**：请求先剥离 `SS_BASE`（如 `/app/fnbox`）；HTML 注入 `<base>` 与 `meta[name=app-base]`，前端 `FB.url()` 自动带前缀。
- **fnOS 原生接口**：纯 Node 实现 `ws://host:5666/websocket` 握手、帧编解码、RSA + AES 加密登录、HMAC 签名与 reqid 规则，可读取原生用户、应用、系统入口、存储池。

## 登录与管理员权限

- **完全沿用 fnOS 原生权限**：原生 fPK 默认通过本机 `127.0.0.1:5666` 的 fnOS 私有接口校验账号，登录页只接受「飞牛账号 + 飞牛密码」；`is_admin` / `isAdmin` / `admin` 等原生字段任一为真才进入 `admin`，普通用户进入 `viewer` 只读。
- **停用本机密码绕过**：一旦 fnOS 认证可用（原生安装默认可用，或已配置 fnOS 连接），本机访问密码登录与修改都会被拒绝，避免绕过飞牛管理员权限。非 fnOS 环境仍保留本机密码兜底。
- **接管权限**：自动接管、Docker 详情、Compose 查看均沿用当前 fnOS 角色；`viewer` 不能执行任何写操作，`admin` 才能接管和管理。
- **服务端二次校验**：`viewer` 的写请求在服务端直接 403 `READONLY`，不依赖前端禁用按钮；会话 12 小时过期。
- **进程以 root 运行**：`fpk/cmd/main` 启动前断言 uid=0，失败即报告并退出；管理员身份用于「以管理员 API 操作 fnOS」，系统级动作统一经单点执行器并审计。

## 安全模型

- 以 **root** 运行（`run-as: root`），启动前 `id -u` 必须为 0；不再写入 `/etc/sudoers.d/fnbox`，不再要求 root 密码，`rootauth` 只读。
- 外部命令统一经 `server/lib/exec.js`：命令白名单、参数正则、超时、maxBuffer，禁止拼接 shell；`server/` 仅此一处 `spawn`。
- 文件管理支持飞牛层 / 根目录 / 全盘三档：绝对路径由服务端解析，越界返回 `403 EPERM`；`/etc` 等危险目录写入返回 `403 EGUARDED`，需显式 override 并审计。
- 默认删除进入回收站，可在页面还原；永久删除要求 `hard=true` 且确认名等于文件名；符号链接只展示不跟随。
- 访问密码为 scrypt 散列（`salt:hash`，文件 600）；会话内存保存 12 小时；写操作校验 `X-CSRF-Token`，`viewer` 服务端 403 `READONLY`。
- `X-Frame-Options: SAMEORIGIN`、`X-Content-Type-Options: nosniff`、静态目录防穿越。
- 所有破坏性操作四步确认并写入审计；审计记录 uid，root 操作单独标记。

## 能力降级

Docker、smartctl、rsync、fstrim 任一缺失时，对应接口返回 `available: false` 与原因，页面显示说明，其余功能不受影响。root 运行下可管理系统进程；命令仍受执行器白名单约束，失败会明确返回原因。

## 相关文档

- [安全模型](docs/SECURITY.md)
- [部署与升级](docs/deploy.md)
- [功能清单与同类项目对比](docs/features.md)
- [飞牛影视登录鉴权协议](docs/fnos-media-auth.md)
- [飞牛影视登录与鉴权协议](docs/fnos-media-auth.md)

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `SS_PORT` | 8620 | TCP 监听端口（main 脚本在 fpk 中传 8621） |
| `SS_HOST` | 127.0.0.1 | 绑定地址 |
| `SS_BASE` | /app/fnbox | 网关前缀，`/` 表示无前缀 |
| `SS_SOCKETS` | 空 | unix socket 列表，冒号分隔 |
| `SS_DATA_DIR` | var | 数据目录 |
| `SS_ETC_DIR` | etc | 配置目录 |
| `SS_AUTH_FILE` | etc/auth.env | 密码文件 |
| `SS_PATHS_FILE` | etc/paths.env | 授权目录持久化 |
| `SS_ROOTS` | 空 | 授权目录，冒号分隔（优先于文件与设置） |
| `SS_DEBUG` | 空 | 打印请求日志与异常堆栈 |

## 数据文件

`settings.json`、`tasks.json`、`backups.json`、`alerts.json`、`history.json`、`deploy.json`、`audit.json`、`fnos-cred.json`(600)、`tokens/<host>_<port>_token.json`(600)、`stacks/<appId>/docker-compose.yml`。
