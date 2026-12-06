# MoviePilot V3 全栈（FnBox 适配）

这是 FnBox 内置的「推荐全栈」方案，来源与拓扑参考：

- https://github.com/seven-XINZ/moviepilot-v3-stack

它不是把仓库里的 `install.sh` 直接搬进 FnBox 执行，而是把仓库的**编排思路**做成飞牛原生 `.fpk` 里的一个可选模板：一次生成一套 Compose，统一媒体根、统一 PUID/PGID、固定端口，安装后提供一键自检。

## 为什么不是直接运行仓库脚本

仓库的 `install.sh` 依赖 bash、交互式选择、`docker compose up` 和宿主机 root 假设；FnBox 以 `package` 用户运行，不是 root，也不能把任意第三方 shell 当 Web 接口执行。因此 FnBox 只吸收它的拓扑与联动关系，实际部署仍走 FnBox 自己的安装器：

1. 选择组件与授权工作目录。
2. FnBox 生成 `docker-compose.yml`、`.env` 所需的目录和配置。
3. 调 Docker API / CLI 启动。
4. 安装完成后在「媒体与自动化中心」打开 Web，按官方文档初始化。

## 与上游仓库的差异（重要）

| 项目 | 上游仓库 | FnBox 适配 |
| --- | --- | --- |
| Emby | `amilys/embyserver:latest`（修改/破解版） | **默认官方 `emby/embyserver:latest`；自定义字段可填第三方，仅提示风险** |
| qBittorrent | 模板 `linuxserver/qbittorrent`，巡检配置里又写 `helloz/qbittorrent` | **默认 `lscr.io/linuxserver/qbittorrent:latest`；自定义字段可填 `helloz/qbittorrent`** |
| MoviePilot | 模板带 `AUTH_SITE`、`IYUU_SIGN`、`PROXY_HOST` | **不预置这些旧变量**，按 V3 官方文档在 Web 内配置 |
| PUID/PGID | 示例可出现 `PUID=0` | **默认 1000，可在安装抽屉改**，不默认 root |
| Docker Socket | 仓库默认不挂 | 继续不挂 |
| SubFinder Pro | 默认包含在部分说明中 | **社区镜像，独立可选，默认不勾选** |
| 执行方式 | `install.sh` 交互脚本 | FnBox Node 安装器 + Compose，不执行第三方脚本 |

上游仓库适合作为“拓扑参考 + 巡检思路来源”；FnBox 不打包其中的破解镜像、社区改版 qB 和博客固定参数。

## 自定义镜像

安装抽屉的「自定义镜像」区可以为 MoviePilot、官方 Emby、qBittorrent、Jackett、FlareSolverr、SubFinder 分别覆盖默认镜像。留空使用上表的默认值；填写后 FnBox 不校验、不拦截镜像名，只在界面提示“不推荐使用非官方镜像”。实际镜像来源、安全和兼容性由使用者负责。推荐 `registry/name:tag` 或 `@sha256` 摘要，但仅为建议。

## 组件与端口

MoviePilot V3 始终安装，其余按需勾选：

| 组件 | 镜像 | 网络 | 端口 | 说明 |
| --- | --- | --- | --- | --- |
| MoviePilot V3 | `jxxghp/moviepilot-v3:latest` | host | 3000 Web / 3001 API | 固定；host 网络才能直连本机组件 |
| 官方 Emby | `emby/embyserver:latest` | bridge | 8096 / 8920 | 只读挂载媒体根；可开 `/dev/dri`，硬解仍受 Emby Premiere 授权限制 |
| qBittorrent | `lscr.io/linuxserver/qbittorrent:latest` | host | 18080 Web / 6881 BT | 下载目录 `媒体根/Downloads` |
| Jackett | `lscr.io/linuxserver/jackett:latest` | host | 9117 | 选中后自动带 FlareSolverr |
| FlareSolverr | `ghcr.io/flaresolverr/flaresolverr:latest` | host | 8191 | 给 Jackett 过 Cloudflare |
| SubFinder Pro | `gwfooter/subfinder-pro:latest` | bridge | 19040 | 社区镜像，默认不勾选 |

只有 MoviePilot 时也可以部署；此时只生成 MP 一个服务。Jackett 勾选后 FlareSolverr 会被自动勾上，因为这是上游仓库的默认联动。

## 目录约定

安装时选择一个授权工作目录，FnBox 自动创建：

```text
<媒体根>/
  Downloads/
  Movies/
  TV/
<应用私有目录>/media/mpstack-<id>/config/
  moviepilot/
  emby/
  qbittorrent/
  jackett/
  blackhole/
  flaresolverr/
  subfinder/
  core/
```

所有容器看到的媒体根是同一个物理目录，满足上游仓库“同一媒体根、PUID/PGID 全栈统一”的约束。Emby 只读，MP / qB / SubFinder 按需写。

## 安装后的官方配置顺序

1. **MoviePilot 3000**：首次打开初始化管理员，生成 API Key；按 https://wiki.movie-pilot.org/install 与 https://wiki.movie-pilot.org/configuration 配置。
2. **qBittorrent 18080**：首次登录后改密码；MP 下载器地址填 `http://127.0.0.1:18080`（host 网络）。
3. **官方 Emby 8096**：初始化管理员，创建 API Key；MP 媒体服务器地址填 `http://127.0.0.1:8096`。
4. **Jackett 9117**：添加站点，复制 API Key；FlareSolverr 填 `http://127.0.0.1:8191`。
5. **SubFinder 19040**（可选）：按项目文档配置字幕源，再在 MP 里接入。
6. 在 FnBox 点「一键自检」，确认端口与 HTTP 活性；账号、API Key、索引器、目录权限仍需在各自 Web 内完成。

## 一键自检

「媒体与自动化中心 → 已检测的组件 → MoviePilot V3 全栈 → 一键自检」会检查：

- MP Web 3000、MP API 3001
- 已勾选的 Emby 8096、qB 18080、Jackett 9117、Flare 8191、SubFinder 19040

自检只验证本机端口和 HTTP 活性，不替代各项目自己的配置检查。上游仓库的 `stack_check.sh`、`deps_check.py`、`audit_plugin_logs.py` 仍可作为独立运维脚本参考，但 FnBox 不以 root 执行它们。

## 已知边界

- host 网络意味着 MP / qB / Jackett / Flare 的端口不可在 FnBox 里改；端口被占用时安装会直接报冲突。只有 MP 时也要求 3000 / 3001 空闲。
- Emby 默认使用官方镜像；`amilys` 等修改版不内置、不默认拉取，但允许在自定义镜像字段填写，需自行确认授权与风险。
- SubFinder Pro 是第三方社区镜像，来源与安全性请自行评估；默认不勾选。
- 本机没有真实 Docker 时，安装只做 Compose 生成与接口校验，不能验证镜像拉取、硬解和实际连通。
- 上游仓库 README 的“MP 必须 host 网络”是它的联动前提；MoviePilot 官方 Docker 示例也可用 bridge + 端口映射，但那样 MP 内要填 NAS 局域网 IP，不能填 `127.0.0.1`。FnBox 全栈选择 host 模型，和上游仓库保持一致。
