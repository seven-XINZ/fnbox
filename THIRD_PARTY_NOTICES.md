# FnBox 第三方与开源许可清单

版本：1.0  
更新日期：2026-12-08

FnBox 自身代码按 MIT 许可证发布，完整文本见 `LICENSE`。本文件列出随仓库分发、随安装包运行或由用户按需拉取的第三方组件与数据。各组件仍归其各自权利人所有，适用其各自许可证。

## 1. 随仓库/安装包分发

### 1.1 FnBox 代码

- 许可证：MIT
- 版权：Copyright (c) 2026 seven/xinz
- 文本：`LICENSE`

### 1.2 ip2region 归属地数据（仅源码仓库，不进入 FPK）

- 上游：`lionsoul2014/ip2region`
- 许可证：Apache License 2.0
- 版权：Copyright (c) 2015 Lionsoul <chenxin619315@gmail.com>
- 本仓库文件：`docs/fnbox-regions.csv`
- 处理：格式转换与省级归并；文件 SHA-256 固定，详见 `docs/geoip-provenance.md`
- 分发：**不打包进 `.fpk`**。安装包只带读取/转换代码，用户自行上传 CSV 到 `data/map/regions.csv`
- 许可文本：`LICENSES/Apache-2.0.txt`

如果你从源码仓库再分发 `docs/fnbox-regions.csv`，请保留本声明与 Apache-2.0 文本，并注明是否修改。

### 1.3 原生 token shim（当前 x86 包包含，需处理）

- 文件：`server/lib/check_token_shim.so`
- 用途：x86-64 下 `LD_PRELOAD` 到 fnOS `/usr/trim/bin/check_token`，做符号转发
- 源码/构建脚本：仓库中**没有**
- 许可证：**未声明**
- 结论：上架前应删除，或补齐源码、构建脚本、许可证与 SBOM。详见 `docs/app-store/上架合规审查.md`

### 1.4 图标与地图 SVG

- `assets/icon-src.png`、`fpk/ICON.PNG`、`fpk/ICON_256.PNG`、`fpk/ui/images/icon_*.png`：项目自制图标
- `assets/map/world.svg`、`assets/map/china.svg`、`web/assets/map/*.svg`：项目内 SVG 底图，仓库未标注外部数据来源与审图号
- 结论：中国行政区划图在境内公开使用涉及地图审核，上架前应移除或补齐合规来源/审图号

### 1.5 运行时

- Node.js：由 fnOS 依赖应用 `nodejs_v22` 提供，不随 FnBox 打包
- 系统命令：`docker`、`smartctl`、`systemctl`、`journalctl`、`rsync`、`iptables`/`nft`、`openssl` 等由 fnOS 系统提供
- 前端：原生 ES Module、CSS、SVG，无 npm 运行时依赖、无 CDN

## 2. 用户按需拉取的第三方镜像

应用中心内置 26 个 Docker 模板。FnBox 只生成 Compose 配置，镜像由 Docker 从对应仓库拉取，**不随 FnBox 安装包分发**。每个镜像适用其自身许可证，常见包括 Apache-2.0、MIT、GPL、AGPL 或商业许可。

| 模板 | 默认镜像 | 备注 |
| --- | --- | --- |
| Jellyfin | `jellyfin/jellyfin:latest` | GPL-2.0；社区镜像 `lscr.io/linuxserver/jellyfin` |
| Navidrome | `deluan/navidrome:latest` | GPL-3.0 |
| Audiobookshelf | `advplyr/audiobookshelf:latest` | GPL-3.0 |
| qBittorrent | `linuxserver/qbittorrent:latest` | GPL-2.0；另有官方 nox 镜像 |
| Transmission | `linuxserver/transmission:latest` | GPL-3.0；VPN 社区封装另计 |
| Aria2 + AriaNg | `p3terx/aria2-pro:latest` | GPL-3.0；前端 MIT |
| AList | `xhofe/alist:latest` | AGPL-3.0 |
| PanSou | `ghcr.io/fish2018/pansou:latest` | 以仓库声明为准 |
| FileBrowser | `filebrowser/filebrowser:latest` | Apache-2.0 |
| Syncthing | `syncthing/syncthing:latest` | MPL-2.0 |
| Duplicati | `linuxserver/duplicati:latest` | LGPL；以镜像声明为准 |
| Vaultwarden | `vaultwarden/server:latest` | AGPL-3.0 |
| Nginx Proxy Manager | `jc21/nginx-proxy-manager:latest` | MIT |
| AdGuard Home | `adguard/adguardhome:latest` | GPL-3.0 |
| Tailscale | `tailscale/tailscale:latest` | BSD-3-Clause |
| Uptime Kuma | `louislam/uptime-kuma:latest` | MIT |
| Glances | `nicolargo/glances:latest` | LGPL-3.0 |
| Grafana | `grafana/grafana:latest` | AGPL-3.0 |
| Immich | `ghcr.io/immich-app/immich-server:release` | AGPL-3.0 |
| PhotoPrism | `photoprism/photoprism:latest` | AGPL-3.0 |
| Memos | `neosmemo/memos:latest` | MIT |
| Outline | `outlinewiki/outline:latest` | BSL 1.1（以仓库为准） |
| Gitea | `gitea/gitea:latest` | MIT |
| Code Server | `codercom/code-server:latest` | MIT |
| Home Assistant | `ghcr.io/home-assistant/home-assistant:stable` | Apache-2.0 |
| Emby | `emby/embyserver:latest` | **商业软件，需自行取得授权**；社区镜像 `amilys/embyserver` 另计 |

> 上表许可证是常见声明，不构成法律确认。镜像标签可能变化，实际许可证以拉取到的镜像内 `LICENSE` 与其仓库为准。FnBox 不拦截自定义镜像，也不背书其授权、完整性与供应链安全。

## 3. 媒体生态项目（链接/模板，不随包分发）

以下项目由用户在媒体中心按需安装或连接，各自适用其许可证：

- Jellyfin、Emby、Plex、Navidrome、Audiobookshelf、Calibre-Web
- qBittorrent、Transmission、Jackett、FlareSolverr
- MoviePilot V3 / MoviePilot V3 全栈、IYUU Plus、NAS-Tools
- AniBox、fnmedia-ext、fnmedia-ext-turbo、fnos_media_ext、xieyin、fnos-media-suite、SmartStrm、feiying、danmu_api、fntv-electron、fnos_tv_danmu

其中 Emby、Plex 为商业软件，FnBox 不提供授权、破解或官方分发；请通过其官方渠道取得许可。

## 4. 外部服务

| 服务 | 用途 | 数据 | 条款/许可 |
| --- | --- | --- | --- |
| Open-Meteo | 天气与地理编码 | 城市名、经纬度 | 数据 CC BY 4.0；免费 API 限非商业使用；代码 AGPL-3.0 |
| GitHub | 更新清单/安装包 | IP、UA、请求时间 | GitHub 服务条款；公开 API 有速率限制 |
| Cloudflare Speed Test | 带宽测速 | IP、传输量 | Cloudflare 服务条款 |
| 用户配置的 AI 端点 | AI 对话/体检 | 对话、主机摘要、告警、终端输出 | 由用户与服务提供者约定 |
| 用户配置的 Webhook | 告警通知 | 告警内容、主机信息 | 由用户与接收方约定 |
| Docker Hub / GHCR 等 | 镜像拉取 | IP、镜像名 | 各 registry 服务条款 |

Open-Meteo 署名已显示在仪表盘天气卡，链接到 https://open-meteo.com/ 。如果你修改了天气数据，应同时注明修改。

## 5. 前端与文档

- `openapi.json`、`routes-manifest.json`、`docs/openapi-v1.yaml`：项目自制接口描述
- `docs/*.md`：项目文档，除另有注明外按 MIT 发布
- `docs/screenshots/*`：项目验收截图，不进入 FPK；商店使用前需脱敏重拍
- 无第三方字体文件；界面使用系统字体栈

## 6. 再分发注意事项

如果你分发 FnBox 的修改版或安装包：

1. 保留 `LICENSE`、本文件、`EULA.md`、`PRIVACY.md`；
2. 保留 MIT 版权与许可声明；
3. 如包含 `docs/fnbox-regions.csv`，保留 Apache-2.0 文本与 ip2region 版权声明；
4. 如包含第三方镜像、二进制或字体，补齐对应许可证与 NOTICE；
5. 不得使用“飞牛”“fnOS”或第三方商标暗示官方身份；
6. 不得删除或规避签名、审计、权限和隐私提示。
