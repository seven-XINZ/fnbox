# 飞牛管家 FnBox

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub](https://img.shields.io/badge/repo-seven--XINZ/fnbox-181717?logo=github)](https://github.com/seven-XINZ/fnbox)
[![Version](https://img.shields.io/badge/version-1.5.0-4f8cff)](https://github.com/seven-XINZ/fnbox/releases/tag/v1.5.0)

飞牛 fnOS 上的**全范围管理助手**：原生 `.fpk` 应用，Node 单进程后端 + 原生 ES Module 前端，零第三方依赖。通过 fnOS 桌面网关（unix socket / `127.0.0.1:8621`）嵌入系统界面，不引入 CDN、数据库或外部运行时。

> 独立实现的新项目。fpk 打包规范参考社区项目 `shuaishuai-nas`，fnOS 私有 WebSocket 协议参考 `fnos-nas-mcp`；代码、界面与数据模型均为重新编写。

## 1.5.0 更新重点

- **root 运行**：`fpk/config/privilege` 改为 `run-as: root`，`fpk/cmd/main` 启动前断言 `id -u = 0`，失败即报告并退出；不再写入 `/etc/sudoers.d/fnbox`，不再要求 root 密码。
- **单点执行器**：新增 `server/lib/exec.js`，所有外部命令经过命令白名单、参数校验、超时与 maxBuffer，禁止拼接 shell；`server/` 仅此一处 `spawn`。
- **文件管理放开**：根目录层可写，飞牛层 / 根目录 / 全盘三档 scope；12 个危险目录写入返回 `403 EGUARDED`；默认删除进回收站可还原；列表 200/页。
- **镜像来源可选**：26 个模板新增官方 / 社区镜像；社区与自定义镜像必须勾选风险确认，部署记录与审计写入 `imageSource`。
- **移动端修复**：390 宽侧栏抽屉 + 遮罩、顶栏单行、页面无横向滚动、卡片边距对称；新增六视口 Playwright 断言。
- **版本资产**：x86 / ARM 双包、`SHA256SUMS`、Ed25519 签名的 `release/manifest.json`。

完整变更见 [Release v1.5.0](https://github.com/seven-XINZ/fnbox/releases/tag/v1.5.0) 与 [`docs/验收-1.5.0.md`](docs/验收-1.5.0.md)。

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
| 仪表盘 | CPU / 内存 / 负载 / 存储 / 网络实时卡片，双线趋势图，一键体检（12 项），告警时间线，快捷入口 |
| 系统监控 | 2 秒采样 CPU / 内存曲线，CPU 时间构成，进程排行与结束进程，磁盘 IO |
| 存储与硬盘 | 卷用量环、块设备表、SMART 抽屉、TRIM、fnOS 存储池 |
| Docker | 容器 / 镜像 / 网络 / 数据卷四页签，启停、重启、删除、日志、实时 stats、prune；端口直达 Web |
| 应用中心 | fnOS 已装应用、26 个服务模板、官方 / 社区镜像二选一、部署预览与状态、1Panel 纳管 |
| 媒体中心 | 14 类媒体 / 下载 / 索引 / 自动化组件，MoviePilot V3 全栈、媒体目录、硬件转码、API 连接、建库扫描、飞牛影视 token |
| 文件管理 | 三档 scope、面包屑与路径跳转、上传进度、新建、重命名、下载、搜索、文本预览与在线保存、回收站 |
| 用户与权限 | fnOS 账号列表、当前身份、用户组；管理员可改密（原生接口） |
| 网络 | 网卡地址与实时速率、路由、DNS、监听端口过滤、ping、测速；多防火墙检测与说明 |
| 站点运维 | 站点工坊、证书库、数据库、运行环境、编排模板、WAF 草稿、完整性基线、巡检报表 |
| 日志 | 应用日志与系统日志，行数切换、SSE 实时跟随、下载、清空应用日志 |
| 计划任务 | 5 段 cron 解析、中文描述、下次执行、立即运行、启停、输出留存 |
| 备份同步 | rsync 增量任务、镜像删除开关、执行历史、输出抽屉 |
| 告警中心 | CPU / 内存 / 存储 / 温度 / 负载阈值、10 分钟去重、事件时间线、已读 / 清空 / 测试、Webhook |
| 联动引导 | 登录、实例纳管、安装配置、日常使用逐项核对 |
| 防护名单 | fnOS 原生 ipblocker 双名单、批量增删、粘贴导入、dry-run、审计 |
| 设置 | 访问密码、fnOS 原生接口、存储授权、10 套主题与背景、刷新间隔、Webhook、审计、配置导出、更新 |

## 文件管理（1.5.0）

### 三档 scope

| scope | 范围 | 适合 |
| --- | --- | --- |
| `fnos` | 飞牛授权目录（`SS_ROOTS` / `paths.env` / 设置页） | 日常媒体、下载、文档 |
| `root` | 根目录 `/`，可浏览系统路径 | 系统配置排查、受控修改 |
| `all` | 全盘可写，顶栏显示红色警示 | 明确知道风险的高级用户 |

### 安全边界

- 危险目录：`/etc`、`/boot`、`/usr`、`/bin`、`/sbin`、`/lib`、`/lib64`、`/proc`、`/sys`、`/dev`、`/vol1/@appcenter`、`/vol1/@appdata`。
- 写入命中返回 `403 EGUARDED`；页面要求二次确认并显式 `override`，服务端写审计。
- 默认删除移动到 `data/trash/<ts>/`，页面「回收站」可还原；永久删除要求 `hard=true` 且 `confirm` 等于文件名。
- 符号链接只展示，不跟随、不作为写入目标；`/etc/shadow`、`/etc/gshadow`、`/root/.ssh` 不提供在线读取。
- 向 `/` 或系统分区上传 / 新建时提示“系统盘写满会导致 NAS 无法启动”，确认后才提交。
- `du` 只对选中目录按需触发；列表默认 200 项 / 页；批量删除显示总大小。

## 应用与镜像来源（1.5.0）

`data/catalog.json` 的每个模板包含：

```json
{
  "defaultImage": "jellyfin/jellyfin:latest",
  "communityImages": [
    { "name": "lscr.io/linuxserver/jellyfin:latest", "tag": "latest", "note": "LinuxServer 社区构建" }
  ],
  "imagePolicy": "official-first"
}
```

安装抽屉二选一：

- **官方版（默认，推荐）**：使用 `defaultImage`，变量与端口按上游官方文档。
- **社区版（非官方，自担后果）**：使用 `communityImages` 或自定义镜像；必须勾选「我已了解风险，自行承担后果」，否则按钮置灰、服务端返回 `400 IMAGE_RISK`。

部署记录写入 `imageSource=official|community`，卡片与详情显示黄色「社区镜像」标记，审计同步记录。FnBox **不背书**第三方镜像的授权、完整性与供应链安全。

## 安全模型

1. **网络面**：只监听 `127.0.0.1:8621` 与 fnOS 注入的 unix socket，不监听 `0.0.0.0`。
2. **执行面**：`server/lib/exec.js` 是唯一外部命令入口；白名单、参数正则、超时、maxBuffer，禁止 `sh -c`。
3. **文件面**：服务端按 scope 解析路径，不信任前端；危险目录需 override；默认软删。
4. **操作面**：删除、卸载、覆盖、prune 四步确认；`viewer` 写请求服务端 `403 READONLY`。
5. **审计面**：所有写操作与系统命令记录 uid；root 操作单独标记 `root: true`。

登录密码由浏览器 RSA-OAEP(SHA-256) 加密，私钥仅驻内存；会话 Cookie `HttpOnly`、`SameSite=Lax`，HTTPS 下加 `Secure` 与 HSTS。更新清单只从 GitHub HTTPS 读取，Ed25519 签名 + SHA256 双重校验。

详见 [`SECURITY.md`](SECURITY.md) 与 [`docs/SECURITY.md`](docs/SECURITY.md)。

## 安装与升级

### 应用中心安装

1. 从 [Releases](https://github.com/seven-XINZ/fnbox/releases) 下载对应平台的 `fnbox_1.5.0_x86.fpk.tar.gz` 或 `fnbox_1.5.0_arm.fpk.tar.gz`，去掉 `.tar.gz` 后缀得到 `.fpk`。
2. fnOS 应用中心 → 手动安装 → 选择 `.fpk`。
3. 首次启动会校验 `id -u = 0`；随后访问 `https://<NAS>:<网关端口>/app/fnbox`。

### 命令行安装

```bash
sudo appcenter-cli install-fpk /path/to/fnbox_1.5.0_x86.fpk -v 1
```

升级时若应用中心提示已安装，使用源码目录安装：

```bash
mkdir -p /tmp/fnbox-stage
tar xzf fnbox_1.5.0_x86.fpk -C /tmp/fnbox-stage
sudo appcenter-cli install-local -d /tmp/fnbox-stage -a yes -v 1
```

### 目录

| 路径 | 用途 |
| --- | --- |
| `/vol1/@appcenter/fnbox` | 程序目录 |
| `/vol1/@appdata/fnbox` | 数据、Compose、回收站、审计 |
| `/vol1/@appconf/fnbox` | fnOS 应用配置 |

### 升级注意

- 1.5.0 起进程为 root；旧版的 `fnbox` 包用户目录无需 chown，root 可直接读写。
- 升级前建议备份 `@appdata/fnbox` 与 `@appconf/fnbox`；应用内更新会先备份 JSON 配置。
- 若 4443 网关 token 在重启后失效，从 fnOS 桌面重新打开 FnBox 或访问 `/app/fnbox/login` 重新登录。

## 开发

```bash
npm run check     # 静态检查 119 项
npm test          # 实跑自检 93 项
node scripts/ui-check.mjs   # 六视口 Playwright 断言 + 截图
npm run release   # 构建 x86 + ARM
node scripts/sign-release.mjs  # 生成 release/manifest.json 与 SHA256SUMS
```

要求 Node.js ≥ 18（目标机 Node 22）。Playwright 使用环境已有浏览器；可用 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指定 Chromium。

### 目录结构

```text
fpk/                 manifest、privilege、cmd/main、图标
server/
  index.js           单进程入口、路由与静态服务
  core/              auth / store / audit / paths / events / jobs
  lib/               exec（唯一命令入口）/ util / fnosws / media / onepanel
  routes/            API：files/apps/docker/storage/network/ops/...
web/
  index.html         单页外壳（侧栏 + 顶栏 + #view）
  ui.js              FB 基础库：图标、格式化、抽屉、弹窗、图表
  app.js             路由、API 封装、顶栏、SSE、侧栏抽屉
  modules/           17 个页面模块（mount / refresh / cleanup）
data/catalog.json    26 个应用模板 + 官方/社区镜像
scripts/              check / selftest / ui-check / build-fpk / sign-release
docs/                 SECURITY、media-stack、部署与验收记录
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
- 每页有空 / 加载 / 错误 / 无权限四态；删除、卸载、覆盖类操作四步确认。
- 样式只使用 `web/tokens.css` 与 `web/app.css`；圆角 12 / 8 / 999 / 16，间距 8 的倍数。

## 移动端适配

- ≤900px：侧栏 `position:fixed`、宽 260px、`translateX(-100%)`，打开时遮罩 + `body overflow:hidden`。
- 顶栏标题单行省略；≤560px 隐藏重复胶囊与刷新/退出，收进「⋯」菜单。
- `100dvh`、`env(safe-area-inset-*)`、`overflow-x:hidden`、`.table-wrap` 内部横向滚动。
- 390 / 414 / 768 / 1024 / 1280 / 1920 六视口全部断言通过，截图位于 `docs/screenshots/`。

## 相关文档

- [安全模型](docs/SECURITY.md)
- [部署与升级](docs/deploy.md)
- [媒体栈与官方/社区镜像](docs/media-stack.md)
- [MoviePilot V3 全栈](docs/moviepilot-v3-stack.md)
- [飞牛影视登录鉴权协议](docs/fnos-media-auth.md)
- [1.5.0 验收记录](docs/验收-1.5.0.md)

## 已知限制

- fnOS 私有 WebSocket 协议随系统版本可能变化；连接失败时只影响原生数据页。
- 带宽测速依赖外网可达；离线环境会失败并提示。
- 社区镜像、第三方项目授权与上游供应链由使用者自行核验；FnBox 不做背书。
- 1Panel 卸载仍要求确认词与影响清单；只卸载 1Panel，不删除 Docker 容器、Compose 或数据卷。

## License

MIT © 2026 seven/xinz
