# MoviePilot 联动栈容器明文配置引导（fnbox 1.5.0）

> 适用范围：飞牛 fnOS 上的 MoviePilot V3 联动栈，包括 MoviePilot、Emby、qBittorrent、Jackett、FlareSolverr、SubFinderPro。
>
> 安全边界：本指南只做配置说明和只读验证。fnbox 1.5.0 不会在该功能中自动启动/停止容器、改写 Compose、移动媒体文件、删除字幕或清理数据库。真实密码、API Key、Token、Cookie 只应在各服务 Web 控制台或 fnbox 加密配置中录入；不要把真实密钥提交到 Git、截图或聊天记录。

## 1. 联动链路总览

```text
订阅/搜索 → MoviePilot → Jackett → FlareSolverr
                    ↘ qBittorrent → 共享媒体根
下载完成 → MoviePilot 整理/硬链接 → Emby 媒体库
                    ↘ SubFinderPro 字幕检索/落盘
```

| 容器 | 作用 | NAS 实测镜像/网络 | 常用端口 | 主要来源 |
| --- | --- | --- | --- | --- |
| MoviePilot V3 | 订阅、搜索、下载编排、整理、媒体库联动 | `jxxghp/moviepilot-v3:latest`，host | 3000 Web、3001 API | [官方安装](https://wiki.movie-pilot.org/install)、[配置参考](https://wiki.movie-pilot.org/configuration) |
| Emby | 媒体库、播放、刮削、库扫描 | `amilys/embyserver:latest`，bridge `embyks_default` | 8096 HTTP、8920 HTTPS | [Emby 官方 Docker Hub](https://hub.docker.com/r/emby/embyserver) |
| qBittorrent | BT 下载器 | `helloz/qbittorrent:latest`，host | NAS 栈 18080；通用镜像常为 8080 | [qBittorrent 官网](https://www.qbittorrent.org/)、[官方 Wiki](https://github.com/qbittorrent/qBittorrent/wiki)、[LinuxServer 文档](https://docs.linuxserver.io/images/docker-qbittorrent/) |
| Jackett | 索引器聚合、Torznab API | `lscr.io/linuxserver/jackett:latest`，host | 9117 | [Jackett GitHub](https://github.com/Jackett/Jackett)、[LinuxServer 文档](https://docs.linuxserver.io/images/docker-jackett/) |
| FlareSolverr | Cloudflare/DDoS-GUARD 挑战代理 | `ghcr.io/flaresolverr/flaresolverr:latest`，host | 8191 | [FlareSolverr GitHub](https://github.com/FlareSolverr/FlareSolverr) |
| SubFinderPro | 中文字幕搜索、下载、登记、清理 | `subfinder-pro:latest`，bridge `subfinder-pro_default` | 19040 | NAS 容器内 README；[私有运维仓 Compose](https://github.com/seven-XINZ/moviepilot-stack) |

> 网络模式不要混用假设：MoviePilot、qBittorrent、Jackett、FlareSolverr 在 NAS 实测中使用 host 网络，因此同机回环地址 `127.0.0.1` 通常可用；Emby、SubFinderPro 使用 bridge 网络并发布端口，跨容器访问优先使用稳定 LAN IP，例如 `192.168.3.20`。若未来改成 bridge + 容器名网络，应同步修改 MP 中的地址。

## 2. 开始前的统一检查

1. **先备份，不覆盖本地数据**
   - 备份 MoviePilot `/config`，尤其是 `app.env`、`user.db`、`user.db-wal`、`plugins/`、`logs/`。
   - 备份 Emby `/config`、qBittorrent 配置目录、Jackett `/config`、SubFinderPro `/config/settings.json` 与 `subtitles.db`。
   - 不删除 `user.db`、`ServerConfig.json`、`qBittorrent.conf`、`settings.json`、`recycle/` 或既有下载目录。

2. **统一媒体根和容器内路径**
   - NAS 实测媒体根为 `/vol1/1000/media`，MoviePilot 与 Emby 挂载为 `/media`。
   - qBittorrent、SubFinderPro 挂载 `/vol1/1000/media/movi`、`/tv`、`/links` 到 `/media/movi`、`/media/tv`、`/media/links`。
   - 容器内路径必须一致：Emby 媒体库、MoviePilot 目录设置、qBittorrent 下载路径、SubFinderPro `media_dirs` 都应使用容器路径，例如 `/media/movi`，不能把宿主机 `/vol1/1000/media/movi` 填进容器内配置。

3. **同卷硬链接前提**
   - 下载目录、整理目录、媒体库目录尽量位于同一物理存储卷，才能使用硬链接。
   - 跨存储池、跨磁盘或分别挂载成不同容器路径时，不要假设硬链接一定成功；fnbox 后续写操作仍会走预览、确认词、审计和读回。

4. **端口与公网暴露**
   - qBittorrent、Jackett、FlareSolverr、SubFinderPro 均有管理面或无认证 API，不应直接暴露公网。
   - 同机联动优先 `127.0.0.1`；跨机访问使用可信内网、VPN 或反向代理加访问控制。

---

## 3. MoviePilot V3

### 3.1 官方来源

- [MoviePilot 官方安装指引](https://wiki.movie-pilot.org/install)
- [MoviePilot 官方配置参考](https://wiki.movie-pilot.org/configuration)
- [MoviePilot 基础与 API Token](https://wiki.movie-pilot.org/zh/basic)

### 3.2 明文配置字段

| 字段 | 示例值 | 说明 |
| --- | --- | --- |
| Web 地址 | `http://192.168.3.20:3000` | 首次初始化和日常管理入口。 |
| API 地址 | `http://192.168.3.20:3001` | 供 fnbox 或外部集成使用，具体前缀以当前 V3 版本为准。 |
| `NGINX_PORT` | `3000` | 容器内 Web 端口。 |
| `PORT` | `3001` | 容器内后端 API 端口。 |
| `TZ` | `Asia/Shanghai` | 定时任务、日志和扫描时间。 |
| `PUID/PGID/UMASK` | 按 NAS 实际用户填写 | 官方示例常用 root；改为普通用户时必须保证 `/media` 与 `/config` 可读写。 |
| `API_TOKEN` | 初始化页面生成，至少 16 位 | V3 全新 Web 安装不建议在 Compose 写死密码或 Token；初始化后在系统设置维护。 |
| 媒体根挂载 | `/vol1/1000/media:/media` | 宿主机路径按实际存储卷替换。 |
| 配置目录 | `/vol1/1000/docker/reference-panel/apps/moviepilot-v3/config:/config` | NAS 实测路径，重建前备份。 |
| 浏览器内核目录 | `/vol1/1000/docker/reference-panel/apps/moviepilot-v3/core:/moviepilot/.cloakbrowser` | 避免重建后重复下载浏览器内核。 |

### 3.3 推荐 Compose 片段

```yaml
services:
  moviepilot:
    image: jxxghp/moviepilot-v3:latest
    container_name: moviepilot-v3
    hostname: moviepilot-v3
    restart: always
    stop_grace_period: 120s
    network_mode: host
    volumes:
      - /vol1/1000/media:/media
      - /vol1/1000/docker/reference-panel/apps/moviepilot-v3/config:/config
      - /vol1/1000/docker/reference-panel/apps/moviepilot-v3/core:/moviepilot/.cloakbrowser
    environment:
      - NGINX_PORT=3000
      - PORT=3001
      - TZ=Asia/Shanghai
```

> 官方 V3 全新模板也可能使用 bridge + `ports`；本联动栈采用 host 网络是为了简化同机回环，不是 MoviePilot 唯一部署方式。若使用 bridge，MP 访问 qB/Jackett/FlareSolverr/SubFinderPro 时不能盲目使用 `127.0.0.1`。

### 3.4 初始化步骤

1. 启动容器后打开 `http://192.168.3.20:3000`。
2. 按页面创建管理员用户名、密码并生成 API Key；API Key 只在初始化页完整显示一次，应立即保存到密码管理器或 fnbox 加密配置。
3. 进入“设定 → 连接 → 下载器”，新增 qBittorrent：
   - 地址：`http://127.0.0.1:18080`（MP 与 qB 同为 host 网络时）。
   - 用户名/密码：qB WebUI 中长期账号密码，不要使用容器日志里的临时密码。
4. 进入“设定 → 连接 → 媒体服务器”，新增 Emby：
   - 地址：`http://192.168.3.20:8096`；若 MP 为 host 且 Emby 端口发布到本机，也可试 `http://127.0.0.1:8096`。
   - API Key：Emby 后台创建的 Key。
5. 接入 Jackett/Torznab 与 FlareSolverr：
   - Jackett：`http://127.0.0.1:9117`。
   - FlareSolverr：`http://127.0.0.1:8191`，该地址通常配置在 Jackett 设置内。
6. 接入 SubFinderPro 插件或字幕服务：
   - 地址：`http://127.0.0.1:19040`。
   - 若 SubFinderPro 设置了第三方 API Key，MP 插件中填写同一个 Key。
7. 在“设定 → 目录”中核对下载目录、电影/电视剧整理目录和媒体库目录。NAS 实测存在 `/media/movi`、`/media/tv`、`/media/links`，具体映射以 MP 当前界面和实际挂载为准。

### 3.5 验证

- MP Web 可登录，初始化页面不再出现。
- qBittorrent 连接测试可读取版本和任务状态。
- Emby 连接测试可读取版本或库信息。
- Jackett 索引器 Test 成功，Torznab caps 可返回。
- FlareSolverr 日志无浏览器启动错误，Jackett 受保护站点测试通过。
- SubFinderPro `/api/status` 可返回状态，MP 插件测试连接成功。

---

## 4. Emby Server

### 4.1 官方来源

- [Emby 官方 Docker Hub 镜像说明](https://hub.docker.com/r/emby/embyserver)

### 4.2 明文配置字段

| 字段 | 示例值 | 说明 |
| --- | --- | --- |
| HTTP Web | `http://192.168.3.20:8096` | NAS 实测绑定地址。 |
| HTTPS Web | `https://192.168.3.20:8920` | 8920 需证书或镜像内置 HTTPS 配置。 |
| 配置目录 | `/vol1/1000/docker/reference-panel/apps/embyks/config:/config` | 保存用户、库、API Key 和数据库。 |
| 媒体目录 | `/vol1/1000/media:/media` | 可按最小权限原则只读挂载 `:ro`；需要写元数据时谨慎评估。 |
| `UID/GID/GIDLIST` | 按媒体目录属主和 video/render 组填写 | 官方 `emby/embyserver` 镜像变量；LinuxServer 镜像通常使用 `PUID/PGID`，不要混用。 |
| Emby API Key | 后台“高级 → API 密钥”新建 | 泄露后立即吊销并轮换。 |

### 4.3 推荐 Compose 片段

```yaml
services:
  emby:
    image: emby/embyserver:latest
    container_name: emby
    restart: unless-stopped
    environment:
      - UID=1000
      - GID=1000
      - GIDLIST=1000,44,105
    volumes:
      - /vol1/1000/docker/reference-panel/apps/embyks/config:/config
      - /vol1/1000/media:/media:ro
    ports:
      - "192.168.3.20:8096:8096"
      - "192.168.3.20:8920:8920"
```

### 4.4 初始化步骤

1. 打开 `http://192.168.3.20:8096`，选择语言并创建管理员。
2. 添加媒体库时选择容器内路径，例如 `/media/movi`、`/media/tv`、`/media/links/movi`，不要选择宿主机路径。
3. 进入设置/高级中的 API 密钥页面，新建仅用于 MoviePilot 的 Key。
4. 在 MP 媒体服务器配置中选择 Emby，填写 `http://192.168.3.20:8096` 和 API Key。
5. 先在 Emby 手动扫描一次媒体库，确认能看到文件；再由 MP 测试连接和库刷新。
6. Intel 核显转码可挂载 `/dev/dri` 并把 video/render 组 GID 加入 `GIDLIST`；NVIDIA 需先配置 nvidia-container-runtime。没有设备时不要盲目挂载不存在的设备。

### 4.5 验证

- Emby 登录页可打开，媒体库中能看到电影/剧集条目。
- 媒体库路径显示为容器内路径，而不是 `/vol1/...` 宿主机路径。
- MP 的 Emby 连接测试通过。
- MP 触发刷新后，Emby 库中出现新整理文件。
- 8096/8920 未对公网开放，或已通过可信反向代理和访问控制保护。

---

## 5. qBittorrent

### 5.1 官方与镜像来源

- [qBittorrent 官方网站](https://www.qbittorrent.org/)
- [qBittorrent 官方 Wiki](https://github.com/qbittorrent/qBittorrent/wiki)
- [LinuxServer qBittorrent 镜像文档](https://docs.linuxserver.io/images/docker-qbittorrent/)
- [qBittorrent 官方 nox 镜像](https://hub.docker.com/r/qbittorrentofficial/qbittorrent-nox)

### 5.2 明文配置字段

| 字段 | 示例值 | 说明 |
| --- | --- | --- |
| WebUI 地址（NAS 栈） | `http://127.0.0.1:18080` | host 网络下 MP 可直接使用；其他机器访问 `http://192.168.3.20:18080`。 |
| 通用 WebUI 端口 | `8080` | LinuxServer 示例默认 8080；NAS 栈实测为 18080。 |
| BT 端口 | `6881/tcp`、`6881/udp` | 可按网络环境调整，host 网络和端口映射需一致。 |
| 用户名 | `admin` 或自定义 | 多数镜像默认 `admin`，以实际镜像日志和 WebUI 为准。 |
| 初始密码 | 旧版可能为 `adminadmin`；新版通常为日志临时密码 | 临时密码只在当前会话有效，登录后必须修改。 |
| 长期密码 | qB WebUI → 工具/选项 → Web UI → 认证 | MP 使用长期账号密码。 |
| 默认保存路径 | qB 容器内已挂载且可写目录，如 `/media/movi` 或 `/media/downloads` | 不能填写未挂载的宿主机路径；修改默认路径不会移动已有种子。 |

### 5.3 初始化步骤

1. 启动后查看容器日志中的临时密码：

```bash
docker logs qbittorrent
# 查找：The WebUI administrator username is: admin
# A temporary password is provided for this session: <临时密码>
```

2. 浏览器打开 qB WebUI，进入“工具 → 选项 → Web UI → 验证”，设置长期用户名和强密码。
3. 确认 WebUI 端口与容器网络一致；host 网络下端口应在 qB 设置或镜像环境变量中对齐。
4. 在“选项 → 下载”中核对默认保存路径。该路径必须是 qB 容器内路径，并最好位于 `/media` 共享根下。
5. 在 MoviePilot“设定 → 连接 → 下载器”选择 qBittorrent：
   - 地址：`http://127.0.0.1:18080`
   - 用户名/密码：第 2 步设置的长期凭据。
6. 先用已知可下载的测试种子验证 qB 落盘，再让 MP 订阅任务下发。

### 5.4 验证

- 浏览器可登录 qB WebUI，重启容器后长期密码仍有效。
- MP 下载器测试成功，可读取 qB 版本和任务列表。
- qB 下载文件落在 MP 可访问的共享媒体根。
- MP 能识别下载完成任务并触发整理。
- WebUI 未暴露公网，BT 端口按需要最小开放。

---

## 6. Jackett

### 6.1 官方来源

- [Jackett 官方 GitHub 仓库](https://github.com/Jackett/Jackett)
- [LinuxServer Jackett 镜像文档](https://docs.linuxserver.io/images/docker-jackett/)

### 6.2 明文配置字段

| 字段 | 示例值 | 说明 |
| --- | --- | --- |
| Web 地址 | `http://192.168.3.20:9117/UI/Dashboard` | `/UI/Dashboard` 返回 302 可能是正常跳转。 |
| API Key | Jackett Dashboard 右上角复制 | 所有索引器共用；轮换后所有接入应用都要更新。 |
| FlareSolverr URL | `http://127.0.0.1:8191` | Jackett 与 FlareSolverr 同为 host 网络时使用；同一 bridge 网络可用容器名。 |
| Torznab URL 模板 | `http://192.168.3.20:9117/api/v2.0/indexers/<indexer>/results/torznab/` | `<indexer>` 替换为索引器名称。 |
| Torznab Key 参数 | `?apikey=<Jackett_API_Key>` | 不要把真实 Key 提交到 Git、截图或公开文档。 |
| 配置目录 | `/vol1/1000/docker/reference-panel/apps/jackett/config:/config` | 保存 `ServerConfig.json`、索引器配置和日志。 |
| Blackhole 目录 | `/vol1/1000/docker/reference-panel/apps/jackett/blackhole:/downloads` | 辅助下载目录，未确认用途前不要删除。 |

### 6.3 初始化步骤

1. 启动 Jackett，打开 Dashboard，按提示设置访问密码（如镜像要求），复制 API Key。
2. 添加需要的站点索引器，填写站点账号、Cookie 或其他认证信息，然后点击 Test。
3. 进入 Jackett 设置，找到 FlareSolverr API URL，填写 `http://127.0.0.1:8191`，保存后重新测试受保护索引器。
4. 复制每个索引器的 Torznab URL，在 MoviePilot 的索引器/Torznab 配置中填写完整 URL 和 Jackett API Key。
5. 先在 Jackett 中搜索，再在 MP 中执行订阅搜索，确认结果能交给 qBittorrent。

### 6.4 验证

- Jackett Dashboard 可打开，API Key 可复制。
- 至少一个索引器 Test 成功。
- Torznab caps 请求返回 XML/JSON 能力描述。
- FlareSolverr 连接或受保护站点测试通过。
- MP 能通过 Torznab 搜索到结果。

---

## 7. FlareSolverr

### 7.1 官方来源

- [FlareSolverr 官方 GitHub README](https://github.com/FlareSolverr/FlareSolverr)

### 7.2 明文配置字段

| 字段 | 示例值 | 说明 |
| --- | --- | --- |
| API 地址 | `http://127.0.0.1:8191/v1` | Jackett 通常填根地址 `http://127.0.0.1:8191`，由 Jackett 拼接 `/v1`。 |
| `LOG_LEVEL` | `info` | 排障时可临时 `debug`，完成后恢复。 |
| `TZ` | `Asia/Shanghai` | 日志时区。 |
| `PORT/HOST` | `8191 / 0.0.0.0` | 官方默认监听 `0.0.0.0`；无认证服务应限制来源。 |
| `BROWSER_TIMEOUT` | `40000` | 慢机器可提高，Jackett Max Timeout 也要同步。 |
| `CAPTCHA_SOLVER` | `none` | 官方说明自动验证码求解能力有限，不能保证绕过。 |
| tmpfs | `/tmp:size=256M,mode=1777` | 减少浏览器临时文件写入宿主存储。 |

### 7.3 推荐 Compose 片段

```yaml
services:
  flaresolverr:
    image: ghcr.io/flaresolverr/flaresolverr:latest
    container_name: flaresolverr
    restart: unless-stopped
    environment:
      - LOG_LEVEL=info
      - TZ=Asia/Shanghai
      - BROWSER_TIMEOUT=40000
    ports:
      - "127.0.0.1:8191:8191"
    tmpfs:
      - /tmp:size=256M,mode=1777
```

### 7.4 只读测试

```bash
curl -L -X POST "http://127.0.0.1:8191/v1" \
  -H "Content-Type: application/json" \
  -d '{"cmd":"request.get","url":"https://www.google.com","maxTimeout":60000}'
```

该请求只访问指定网页并返回挑战结果，不修改媒体数据。随后在 Jackett 设置中填写 FlareSolverr URL，对受保护索引器重新 Test。

### 7.5 验证

- `POST /v1` 返回 `status=ok` 或可识别的挑战结果。
- Jackett 能连接 FlareSolverr。
- 受保护索引器不再因 Cloudflare 挑战直接失败。
- 8191 未暴露公网，日志中没有持续浏览器崩溃。

---

## 8. SubFinderPro

### 8.1 来源说明

未检索到与该 NAS 定制镜像对应的公开官方文档。以下依据 NAS 容器内 `/vol1/1000/docker/reference-panel/apps/subfinder-pro/README.md`、栈 Compose 和 2026-12-12 只读巡检整理。升级镜像前应重新核对实际版本的 `/docs` 与 `/api/status`。

- [私有 MoviePilot 运维仓中的栈 Compose](https://github.com/seven-XINZ/moviepilot-stack)

### 8.2 明文配置字段

| 字段 | 示例值 | 说明 |
| --- | --- | --- |
| Web 面板 | `http://192.168.3.20:19040` | NAS 实测绑定 19040。 |
| 配置文件 | `/config/settings.json` | 宿主机对应 `/vol1/1000/docker/reference-panel/apps/subfinder-pro/config/settings.json`。 |
| 字幕数据库 | `/config/subtitles.db` | 保存字幕登记、来源、分数、保留状态和内容哈希。 |
| 回收站 | `/config/recycle/` | 清理后的自动字幕可在保留期内恢复。 |
| 电影目录 | `/media/movi` | `media_dirs` 中 `kind=movie`。 |
| 剧集目录 | `/media/tv` | `media_dirs` 中 `kind=series`。 |
| 混链目录 | `/media/links/movi`、`/media/links/tv` | 按实际目录结构配置。 |
| 面板账号密码 | 首次 Setup 向导设置 | 密码以 PBKDF2 加盐哈希保存；不要提交哈希或 Token。 |
| 第三方 API Key | `settings.json` 的 `api_key` 或 `SUBFINDER_API_KEY` | 供 MP 插件或外部 HTTP 调用，与面板登录账号不同。 |
| Assrt Token | `ASSRT_TOKEN` 或 `providers.assrt.token` | 主力字幕源，免费账号有频次和配额限制。 |
| OpenSubtitles Key | `OPENSUBTITLES_TOKEN` 或 `providers.opensubtitles.token` | 需要 OpenSubtitles 免费 API Key。 |
| Emby 地址 | `http://192.168.3.20:8096` | 可选对接，用于连接测试和片库拉取。 |
| Emby API Key | `emby_api_key` | SubFinderPro 不做逐条 Emby 条目级回写。 |

### 8.3 推荐 Compose 片段

```yaml
services:
  subfinder-pro:
    image: subfinder-pro:latest
    container_name: subfinder-pro
    restart: always
    ports:
      - "19040:19040"
    environment:
      - TZ=Asia/Shanghai
      - SUBFINDER_API_KEY=<可选第三方Key>
      - SUBFINDER_MEDIA_ROOT=/media
    volumes:
      - /vol1/1000/media:/media
      - /vol1/1000/docker/reference-panel/apps/subfinder-pro/config:/config
```

### 8.4 初始化步骤

1. 打开 `http://192.168.3.20:19040`，按 Setup 向导设置管理员用户名和密码。
2. 在“目录扫描/系统设置”中添加容器内目录：
   - `/media/movi` 标记为电影；
   - `/media/tv` 标记为剧集；
   - `/media/links/movi`、`/media/links/tv` 按实际结构添加。
3. 在字幕源设置中启用 Assrt 并填写 Token；需要 OpenSubtitles 时填写 API Key。SubHD 匿名可搜索但下载可能 403，如需登录下载应在 `providers.subhd.extra` 配置 Cookie，且不要提交到公开仓库。
4. 首次建议保持 `auto_download=false`，先使用面板手动搜索或 `/api/search` 确认候选、语言和落盘命名。
5. 确认无误后再开启自动下载，可配置 `keep_only_best`、`max_subtitles_per_video`、`recent_days` 和扫描模式。
6. `scan_mode` 可选 `interval`、`daily`、`cron`、`off`；`cron` 使用五段表达式。
7. 清理策略会把闲置自动字幕移入回收站；首次启用前确认 `idle_days`、`recycle_days` 和手动保护策略，避免误删仍需保留的字幕。
8. 可选启用 Emby：填写 `http://192.168.3.20:8096` 和 Emby API Key，执行连接测试。字幕落到视频同目录后，由 Emby 扫描媒体库识别。
9. 在 MoviePilot 的 SubFinderPro 插件设置中填写 `http://127.0.0.1:19040` 和相同 API Key；若 MP 与 SubFinderPro 媒体路径前缀不同，再配置路径映射。

### 8.5 验证

- 浏览器可打开 SubFinderPro 面板并完成登录。
- `/api/status` 可返回运行状态、扫描目录和字幕源概况。
- 手动搜索能返回中文字幕候选，且未自动写入文件。
- 开启自动下载后，字幕以视频同目录、不覆盖同名文件的方式落盘。
- Emby 扫描后能识别外挂字幕；回收站和手动保护策略符合预期。

---

## 9. 推荐首次配置顺序

1. **备份现有配置和数据库**，确认不删除任何既有目录。
2. 启动并初始化 **MoviePilot V3**，保存管理员密码和 API Key。
3. 配置 **qBittorrent** 长期 WebUI 账号密码和共享下载目录。
4. 配置 **Jackett + FlareSolverr**，先让索引器 Test 通过。
5. 配置 **Emby** 媒体库和 API Key，确认容器内媒体路径。
6. 配置 **SubFinderPro**，先手动搜索，再决定是否自动下载。
7. 回到 MoviePilot 填写 qB、Emby、Jackett、FlareSolverr、SubFinderPro 地址和凭据。
8. 用一个测试种子和一个测试影片走通：订阅 → 下载 → 整理 → Emby 扫描 → 字幕搜索。
9. 全部验证通过后，再考虑自动整理、自动字幕下载、清理策略和公网访问控制。

## 10. fnbox 中的位置

fnbox 1.5.0 在“联动媒体库 → 容器配置引导”中提供同一套结构化说明：

- 六个容器切换；
- 官方文档链接；
- 明文示例字段和密钥占位说明；
- 分步配置与可复制 Compose/命令片段；
- MoviePilot 联动映射；
- 完成验证清单和数据安全边界。

该功能为只读静态引导，不替代各服务官方文档，也不代替管理员在 NAS 上的实际备份、预览和确认。
