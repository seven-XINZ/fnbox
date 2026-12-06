# FnBox 媒体与自动化组件对照

本文只记录 FnBox 安装器实际使用的镜像、端口、卷和环境变量，以及对应的官方文档。默认值来自各项目官方文档，不采用博客文章里的固定端口、`PUID=0`、`SUPERUSER`、`API_TOKEN`、`docker.sock` 或 `/opt/1panel` 路径。

## 官方 vs 社区镜像（1.6.0）

每个模板在 `data/catalog.json` 都有 `defaultImage`、`communityImages` 与 `imagePolicy: official-first`；1.6.0 在 `server/lib/media.js` 同步补齐 `officialImage` 与社区源的 license/risk。安装抽屉只能二选一：

| 来源 | 默认 | 标记 | 说明 |
| --- | --- | --- | --- |
| 官方版 | 是 | 推荐 | 使用模板维护者记录的官方镜像，版本与变量按上游文档 |
| 社区版 | 否 | 非官方，自担后果 | 使用社区维护或改版镜像，可能包含额外补丁、不同入口或不同环境变量 |

- 选择社区版必须在页面勾选「我已了解风险，自行承担后果」，未勾选时提交按钮置灰；服务端同时校验 `riskAck`，缺失返回 `403 EIMAGE_CONSENT`。
- 部署记录写入 `imageSource=official|community`，应用卡片与详情对社区镜像显示黄色「社区镜像」标记，审计同步记录来源。
- 自定义镜像输入归入「社区 / 自定义」分组，同样需要风险勾选；服务端不按镜像名拦截。
- **FnBox 不背书任何第三方镜像的软件授权、镜像完整性或供应链安全。** 社区镜像的许可证、更新渠道、构建来源由使用者自行核验；生产环境建议优先官方镜像，或自行构建并固定 digest。


## 组件矩阵

| 分组 | 组件 | 镜像 | 默认 Web 端口 | 持久化卷 | 官方文档 |
| --- | --- | --- | --- | --- | --- |
| 媒体服务器 | Jellyfin | `jellyfin/jellyfin:latest` | 8096 | `/config` `/cache` `/media:ro` | https://jellyfin.org/docs/general/installation/container/ |
| 媒体服务器 | Emby（官方） | `emby/embyserver:latest` | 8096 | `/config` `/media:ro` | https://emby.media/docker-server.html |
| 媒体服务器 | Plex | `plexinc/pms-docker:latest` | 32400 | `/config` `/media:ro` | https://support.plex.tv/articles/200288586-installing-plex-media-server/ |
| 媒体服务器 | Navidrome | `deluan/navidrome:latest` | 4533 | `/data` `/music:ro` | https://www.navidrome.org/docs/installation/docker/ |
| 媒体服务器 | Audiobookshelf | `ghcr.io/advplyr/audiobookshelf:latest` | 13378 | `/config` `/audiobooks:ro` | https://www.audiobookshelf.org/docs/ |
| 媒体服务器 | Calibre-Web | `lscr.io/linuxserver/calibre-web:latest` | 8083 | `/config` `/books:ro` | https://docs.linuxserver.io/images/docker-calibre-web/ |
| 下载器 | qBittorrent | `lscr.io/linuxserver/qbittorrent:latest` | 8080 | `/config` `/downloads` | https://docs.linuxserver.io/images/docker-qbittorrent/ |
| 下载器 | Transmission | `lscr.io/linuxserver/transmission:latest` | 9091 | `/config` `/downloads` `/watch` | https://docs.linuxserver.io/images/docker-transmission/ |
| 索引与解锁 | Jackett | `lscr.io/linuxserver/jackett:latest` | 9117 | `/config` | https://docs.linuxserver.io/images/docker-jackett/ |
| 索引与解锁 | FlareSolverr | `ghcr.io/flaresolverr/flaresolverr:latest` | 8191 | 无 | https://github.com/FlareSolverr/FlareSolverr |
| 自动化 | MoviePilot V3 | `jxxghp/moviepilot-v3:latest` | 3000 / API 3001 | `/config` `/moviepilot/.cloakbrowser` `/media` | https://wiki.movie-pilot.org/install |
| 自动化 | IYUU Plus | `iyuucn/iyuuplus-dev:latest` | 8780 | `/iyuu` `/data` | https://doc.iyuu.cn/guide/getting-started |
| 自动化（旧版） | NAS-Tools | `hsuyelin/nas-tools:latest` | 3000 | `/config` `/media` | https://github.com/NAStool/nas-tools |
| 推荐全栈 | MoviePilot V3 全栈 | 多镜像组合，见专文 | 3000 / 3001 | 统一媒体根 + 分组件配置目录 | https://github.com/seven-XINZ/moviepilot-v3-stack |

## MoviePilot V3 全栈（配套可选配）

FnBox 内置了一个「推荐全栈」模板，把 `seven-XINZ/moviepilot-v3-stack` 的 host 网络联动做成一次部署：

- MoviePilot V3：host，3000 / 3001，固定。
- 官方 Emby：bridge，8096 / 8920，`/media:ro`。
- qBittorrent：host，18080 / 6881，下载目录 `媒体根/Downloads`。
- Jackett：host，9117；FlareSolverr：host，8191；勾选 Jackett 自动带 Flare。
- SubFinder Pro：bridge，19040，社区镜像，默认不勾选。
- 默认不使用上游的 `amilys/embyserver`、`helloz/qbittorrent`、`AUTH_SITE`、`IYUU_SIGN`、`PUID=0`；保留 host 网络、同一媒体根、统一 PUID/PGID 的编排思路。第三方镜像可在自定义字段填写，不拦截。
- 安装后可在 FnBox 点「一键自检」检查端口与 HTTP 活性。

完整差异、目录与官方配置顺序见 [`moviepilot-v3-stack.md`](moviepilot-v3-stack.md)。

## 部署命令查看与修改

安装后进入「媒体与自动化中心 → 安装任务 → 详情」，可以查看 Compose、`up / restart / down / logs` 命令，并直接编辑 Compose。保存后写回部署目录；「保存并重新部署」会执行 `compose up -d --remove-orphans`。FnBox 不执行任意 shell，修改范围限定在 Compose。

## 端口与目录约定

- 媒体服务器统一把媒体根目录挂到 `/media:ro`；Navidrome 挂 `Music:/music:ro`，Calibre-Web 挂 `Books:/books:ro`。
- qBittorrent、Transmission 的下载目录统一为 `媒体根/Downloads:/downloads`，与 MoviePilot 的 `/media` 指向同一宿主文件系统，便于硬链接。
- qBittorrent 的 `WEBUI_PORT` 必须和宿主/容器端口一致；BT 端口 6881 的 TCP/UDP 都要映射。
- Transmission 的 WebUI 为 9091，BT 端口 51413 的 TCP/UDP 都要映射；用户密码通过 `USER` / `PASS` 环境变量设置。
- Jackett 仅需 9117；FlareSolverr 仅需 8191，无持久化目录。
- IYUU Plus 必须挂载两个兄弟目录 `/iyuu` 与 `/data`，不能互相嵌套；8780 是容器内 Nginx，反向代理 8787 / 3131。
- MoviePilot V3 使用 3000（Web）和 3001（API），`stop_grace_period: 120s`；容器名 `moviepilot-v3`，不映射 `/var/run/docker.sock`。
- NAS-Tools 是社区维护的旧版镜像，与 MoviePilot V3 功能重叠；默认 3000 会与 MoviePilot Web 冲突，二者建议只装一个，或给 NAS-Tools 改端口。

## MoviePilot V3 的官方配置顺序

1. 打开 `http://NAS:3000`，首次进入初始化页，设置管理员用户名与密码，生成 API Key。
2. 在“设置 → 下载器”添加 qBittorrent 或 Transmission：
   - qBittorrent 地址 `http://NAS:8080`，用户名 `admin`，密码为容器日志中的临时密码；
   - Transmission 地址 `http://NAS:9091`，用户名/密码为安装时填的 `USER` / `PASS`。
3. 在“设置 → 媒体服务器”添加 Emby / Jellyfin / Plex，地址分别为 `http://NAS:8096`、`http://NAS:8096`、`http://NAS:32400`。
4. 在“设置 → 索引器”添加 Jackett：地址 `http://NAS:9117`，API Key 从 Jackett 首页复制；需要 Cloudflare 解锁时填写 FlareSolverr `http://NAS:8191`。
5. 在“订阅”中创建订阅，选择下载器、媒体库和优先级；首次建议只订阅一部电影验证全链路。
6. 升级时按官方 Wiki 更换镜像并重建容器，不要只重启旧 V2 容器。

官方文档：

- 安装：https://wiki.movie-pilot.org/install
- 配置：https://wiki.movie-pilot.org/configuration
- 环境准备：https://wiki.movie-pilot.org/ready
- 升级：https://wiki.movie-pilot.org/upgrade

## qBittorrent

- 官方 Compose 默认端口：`8080:8080`、`6881:6881`、`6881:6881/udp`。
- 环境变量：`PUID`、`PGID`、`TZ`、`WEBUI_PORT=8080`、`TORRENTING_PORT=6881`。
- 卷：`/config`、`/downloads`。
- 首次登录的用户名是 `admin`，临时密码在容器日志中；登录后立即修改。
- `WEBUI_PORT` 与端口映射不一致会导致 CSRF 失败或白屏。

文档：https://docs.linuxserver.io/images/docker-qbittorrent/

## Transmission

- 官方 Compose 默认端口：`9091:9091`、`51413:51413`、`51413:51413/udp`。
- 卷：`/config`、`/downloads`、`/watch`。
- 环境变量：`PUID`、`PGID`、`TZ`，可选 `USER`、`PASS`、`PEERPORT`、`TRANSMISSION_WEB_HOME`。
- 用 `USER` / `PASS` 设置 WebUI 登录，不要手改 `settings.json`，否则 s6 无法干净停止容器。

文档：https://docs.linuxserver.io/images/docker-transmission/

## Jackett

- 默认端口 `9117`，卷 `/config`，可选 blackhole `/downloads`。
- 环境变量：`PUID`、`PGID`、`TZ`、`AUTO_UPDATE`。
- 在 WebUI 添加站点后复制首页 API Key，填入 MoviePilot 的索引器设置。
- 容器间访问用 `http://jackett:9117`；跨容器或宿主访问用 `http://NAS:9117`。

文档：https://docs.linuxserver.io/images/docker-jackett/

## FlareSolverr

- 镜像 `ghcr.io/flaresolverr/flaresolverr:latest`，端口 `8191:8191`，环境 `LOG_LEVEL=info`。
- 支持 amd64 / arm64 / 386 / armv7；官方推荐 Compose。
- 只作为索引器的 Cloudflare 解锁代理，不参与媒体库和下载目录。

文档：https://github.com/FlareSolverr/FlareSolverr

## IYUU Plus

- 镜像 `iyuucn/iyuuplus-dev:latest`，端口 `8780:8780`。
- 卷必须是 `/iyuu` 与 `/data` 两个兄弟目录，不能嵌套。
- `stdin_open: true`、`tty: true`、`restart: always`。
- 安装向导只填爱语飞飞 Token，再设置管理员用户名和密码；8780 是 Nginx，反代 8787 / 3131。

文档：

- 快速开始：https://doc.iyuu.cn/guide/getting-started
- Compose：https://doc.iyuu.cn/guide/install-docker-compose

## 不默认安装 / 不内置的内容

- `amilys/embyserver` 等 Emby 修改版：不内置、不默认拉取；自定义镜像字段允许填写，仅提示授权与供应链风险。需要全功能不订阅时优先使用 Jellyfin。
- `helloz/qbittorrent` 等社区改版：不是官方文档镜像，不默认拉取；可在自定义镜像字段填写，风险自负。
- Transmission-Web-Control、Emby 外链播放脚本、Emby 主题 / CustomCssJS：属于第三方 WebUI 或主题脚本，不默认执行；安装完成后可按对应仓库说明手动覆盖。
- 博客中的 `SUPERUSER`、`API_TOKEN`、`AUTH_SITE`、`IYUU_SIGN`、`BIG_MEMORY_MODE`、`DOH_ENABLE`、`GITHUB_TOKEN`：属于 V2/旧版/作者定制，不适用于 MoviePilot V3 全新安装。
- 博客中的 `PUID=0`、`PGID=0`、`UMASK=000`、`/opt/1panel/...`、`/sata/media`：是作者环境或示例值，不作为默认；FnBox 使用用户授权目录与可配置的 PUID/PGID。

## 进阶配置与美化（手动）

以下内容不纳入自动安装，FnBox 只在页面提供文档入口：

- Transmission-Web-Control：第三方 WebUI，按项目 Release 覆盖 `/config/webui`，重启 Transmission 容器。https://github.com/ronggang/transmission-web-control
- TMDB API：在 MoviePilot / Emby 中填写 API Key，用于元数据与海报。https://www.themoviedb.org/settings/api
- Emby 主题 / CustomCssJS：按项目 README 手动部署。https://github.com/Shurelol/Emby.CustomCssJS
- Emby 外链播放：按项目 README 手动部署。https://github.com/bpking1/embyExternalUrl
- Emby Crx（轮播 / 弹幕 / 增强）：https://github.com/Nolovenodie/emby-crx
- Emby 暗色主题：https://benzuser.github.io/Emby-Web-Dark-Themes-CSS/
- Emby 弹幕：https://github.com/RyoLee/emby-danmaku、https://github.com/fengymi/emby-plugin-danmu
- Jellyfin Enhanced（功能增强）：https://github.com/n00bcodr/Jellyfin-Enhanced
- ElegantFin（Jellyfin 主题）：https://github.com/lscambo13/ElegantFin
- VueTorrent（qB WebUI）：https://github.com/VueTorrent/VueTorrent
- Jellyseerr（请求门户）：https://github.com/fallenbagel/jellyseerr
- Homepage / Dashy（NAS 首页）：https://gethomepage.dev/、https://dashy.to/

## 安装顺序建议

1. 下载器（qBittorrent / Transmission）+ 媒体服务器（Jellyfin / 官方 Emby）。
2. Jackett + FlareSolverr，完成站点索引与 Cloudflare 解锁。
3. MoviePilot V3，完成管理员初始化、下载器、媒体服务器、索引器和首个订阅。
4. PT 用户再加 IYUU Plus，完成辅种/转种。

媒体根目录必须位于「设置 → 存储授权」内；所有安装都需要 Docker 与空闲端口。FnBox 只生成 Compose 和目录，不代替各项目完成账号、站点、索引器或媒体库内容配置。
