import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import net from 'node:net';

/* ------------------------------------------------------------------ */
/* 媒体服务器模板（全部为官方镜像，不含任何破解/授权绕过版本）          */
/* ------------------------------------------------------------------ */

export const TEMPLATES = [
  {
    id: 'jellyfin',
    official: true,
    group: 'media',
    name: 'Jellyfin',
    vendor: 'Jellyfin',
    image: 'jellyfin/jellyfin:latest',
    containerPort: 8096,
    defaultPort: 8096,
    category: '影音服务器',
    license: '开源免费（GPL）',
    api: 'jellyfin',
    website: 'https://jellyfin.org',
    docs: 'https://jellyfin.org/docs/general/installation/container/',
    desc: 'Emby 的开源分支，电影/剧集/音乐/有声书都能管，多用户、硬件转码、字幕与插件生态完整。',
    guide: ['打开 http://NAS:8096，按首次向导创建管理员；媒体根已挂到容器 /media。', '控制台 → 媒体库 → 添加媒体库：电影选 /media/Movies，剧集选 /media/TV，音乐选 /media/Music。', '控制台 → 播放 → 转码：检测到 /dev/dri 时可启用硬件转码；Jellyfin 硬解不收费。', '控制台 → API 密钥 → 新建密钥，复制保存；回到 fnbox「连接配置」填地址 + 密钥，可建库与扫描。', '需要海报/字幕时在控制台配置元数据语言、OpenSubtitles 或本地字幕目录。'],
    libs: [
      { type: 'movies', label: '电影', dir: 'Movies' },
      { type: 'tvshows', label: '剧集', dir: 'TV' },
      { type: 'music', label: '音乐', dir: 'Music' },
    ],
    env: ['PUID', 'PGID', 'TZ'],
    hardware: true,
    volumes: [
      { host: 'config', container: '/config' },
      { host: 'cache', container: '/cache' },
    ],
    tokenHelp: 'Jellyfin 控制台 → API 密钥 → 新建密钥（或首次向导创建管理员后生成）。',
  },
  {
    id: 'emby',
    official: true,
    group: 'media',
    name: 'Emby（官方版）',
    vendor: 'Emby',
    image: 'emby/embyserver:latest',
    containerPort: 8096,
    defaultPort: 8097,
    category: '影音服务器',
    license: '官方免费版 / Emby Premiere 订阅',
    api: 'emby',
    website: 'https://emby.media',
    docs: 'https://emby.media/docker-server.html',
    desc: '官方 Emby Server。基础媒体库、多用户与播放免费；硬件转码、影院模式等属于 Premiere 订阅能力。',
    guide: ['打开 http://NAS:8097，按首次向导创建管理员；媒体根已只读挂到 /media。', '设置 → 媒体库 → 添加媒体库：电影 /media/Movies、剧集 /media/TV、音乐 /media/Music。', '设置 → 高级 → API 密钥 → 新建密钥；回到 fnbox「连接配置」填地址 + 密钥。', '硬件转码需要 Emby Premiere；fnbox 不内置破解/授权绕过版本，自定义镜像可填写第三方，风险自负。', '远程访问、影院模式、封面增强等属于 Premiere 或插件能力，按 Emby 官方文档配置。'],
    libs: [
      { type: 'movies', label: '电影', dir: 'Movies' },
      { type: 'tvshows', label: '剧集', dir: 'TV' },
      { type: 'music', label: '音乐', dir: 'Music' },
    ],
    env: ['UID', 'GID', 'GIDLIST', 'TZ'],
    hardware: true,
    volumes: [{ host: 'config', container: '/config' }],
    tokenHelp: 'Emby 设置 → 高级 → API 密钥 → 新建密钥。默认使用官方授权；第三方镜像可在自定义字段填写，风险自负。',
  },
  {
    id: 'plex',
    official: true,
    group: 'media',
    name: 'Plex',
    vendor: 'Plex',
    image: 'plexinc/pms-docker:latest',
    containerPort: 32400,
    defaultPort: 32400,
    category: '影音服务器',
    license: '官方免费版 / Plex Pass',
    api: 'plex',
    website: 'https://www.plex.tv',
    docs: 'https://support.plex.tv/articles/200288586-installing-plex-media-server/',
    desc: '海报墙和客户端体验成熟，适合电视/手机多端。远程访问与硬件转码属于 Plex Pass 能力。',
    guide: ['打开 http://NAS:32400，登录 Plex 账号；如安装时填了 Claim Token 会自动绑定服务器。', 'Plex 网页 → 管理媒体库 → 添加电影/剧集/音乐，路径分别选 /media/Movies、/media/TV、/media/Music。', '设置 → 网络 → 显示高级设置，确认远程访问与端口；需要公网访问时再配端口映射。', '获取 X-Plex-Token：Plex Web → 设置 → 网络/账号，或按官方 Claim 流程；回到 fnbox 填地址 + Token。', '硬件转码与移动端离线等属于 Plex Pass，按 Plex 官方文档配置。'],
    libs: [
      { type: 'movies', label: '电影', dir: 'Movies' },
      { type: 'tvshows', label: '剧集', dir: 'TV' },
      { type: 'music', label: '音乐', dir: 'Music' },
    ],
    env: ['TZ', 'PLEX_CLAIM'],
    hardware: true,
    volumes: [
      { host: 'config', container: '/config' },
      { host: 'transcode', container: '/transcode' },
    ],
    tokenHelp: 'Plex 网页 → 设置 → 网络/账号获取 X-Plex-Token；也可用官方 Claim 流程绑定服务器。',
  },
  {
    id: 'navidrome',
    official: true,
    group: 'media',
    name: 'Navidrome',
    vendor: 'Navidrome',
    image: 'deluan/navidrome:latest',
    containerPort: 4533,
    defaultPort: 4533,
    category: '音乐库',
    license: '开源免费（GPL）',
    api: 'navidrome',
    website: 'https://www.navidrome.org',
    docs: 'https://www.navidrome.org/docs/installation/docker/',
    desc: '轻量音乐服务器，兼容 Subsonic 协议，手机端可用 substreamer、play:Sub 等客户端。',
    guide: ['打开 http://NAS:4533，首次启动后创建管理员账号。', '媒体根已挂到容器 /music；进入设置确认音乐目录，触发首次扫描。', 'Navidrome 兼容 Subsonic API，可用 substreamer、play:Sub、Symfonium 等客户端。', '如需转码/封面，按官方配置调整 ND_ENABLE... 环境变量；fnbox 当前只暴露 TZ。'],
    libs: [{ type: 'music', label: '音乐', dir: 'Music' }],
    env: ['TZ'],
    hardware: false,
    volumes: [
      { host: 'data', container: '/data' },
    ],
    tokenHelp: 'Navidrome 首次启动后创建管理员；媒体目录在安装时已映射到容器 /music。',
  },
  {
    id: 'audiobookshelf',
    official: true,
    group: 'media',
    name: 'Audiobookshelf',
    vendor: 'Audiobookshelf',
    image: 'ghcr.io/advplyr/audiobookshelf:latest',
    containerPort: 80,
    defaultPort: 13378,
    category: '有声书',
    license: '开源免费（GPL）',
    api: 'audiobookshelf',
    website: 'https://www.audiobookshelf.org',
    docs: 'https://www.audiobookshelf.org/docs/',
    desc: '有声书与播客服务器，支持多用户、进度同步和移动端 App。',
    guide: ['打开 http://NAS:13378，首次启动后创建管理员。', '添加 Library，类型选 Books 或 Podcasts，路径使用容器内 /media/Audiobooks。', '手机端安装 Audiobookshelf App，填 NAS 地址后用同一账号登录。', '设置 → API 密钥 可生成 Token；回到 fnbox「连接配置」填地址 + Token。'],
    libs: [{ type: 'audiobooks', label: '有声书', dir: 'Audiobooks' }],
    env: ['TZ'],
    hardware: false,
    volumes: [
      { host: 'config', container: '/config' },
      { host: 'metadata', container: '/metadata' },
    ],
    tokenHelp: 'Audiobookshelf 设置 → API 密钥；库路径使用容器内 /media/...。',
  },
  {
    id: 'calibre',
    official: true,
    group: 'media',
    name: 'Calibre-Web',
    vendor: 'LinuxServer.io',
    image: 'lscr.io/linuxserver/calibre-web:latest',
    containerPort: 8083,
    defaultPort: 8083,
    category: '电子书',
    license: '开源免费（GPL）',
    api: 'calibre',
    website: 'https://github.com/linuxserver/docker-calibre-web',
    docs: 'https://docs.linuxserver.io/images/docker-calibre-web/',
    desc: '电子书库管理，支持 Calibre 数据库、在线阅读与多用户。',
    guide: ['打开 http://NAS:8083，首次登录默认账号通常是 admin / admin123，以镜像日志为准。', '首次进入会要求选择 Calibre 数据库；书库目录使用容器内 /books。', '设置 → 基本 → 修改默认密码，并确认书库路径与权限。', '把电子书放入媒体根 Books 目录，Calibre-Web 会按数据库/目录读取；元数据可在网页编辑。'],
    libs: [{ type: 'books', label: '电子书', dir: 'Books' }],
    env: ['PUID', 'PGID', 'TZ'],
    hardware: false,
    volumes: [
      { host: 'config', container: '/config' },
    ],
    tokenHelp: '首次启动后按日志完成初始化；电子书目录映射到容器 /books。',
  },
  {
    id: 'qbittorrent',
    official: true,
    group: 'download',
    name: 'qBittorrent',
    vendor: 'LinuxServer.io',
    image: 'lscr.io/linuxserver/qbittorrent:latest',
    containerPort: 8080,
    defaultPort: 8080,
    category: '下载器',
    license: '开源免费（GPL）',
    api: 'none',
    website: 'https://www.qbittorrent.org',
    docs: 'https://docs.linuxserver.io/images/docker-qbittorrent/',
    desc: 'BitTorrent 下载器，WebUI 支持限速、队列、RSS 与 API。按 LinuxServer 官方镜像说明配置 WEBUI_PORT、TORRENTING_PORT、PUID/PGID。',
    libs: [],
    dirs: ['Downloads'],
    env: [],
    hardware: false,
    volumes: [],
    guide: [
      '首次打开 WebUI 时，临时密码会打印在容器日志中；登录后立即在设置中修改。',
      'WebUI 与容器端口必须一致，且同时设置 WEBUI_PORT；BT 端口 TCP/UDP 都要放行。',
      '下载目录固定映射到 /downloads，后续在 MoviePilot 中填写相同容器路径。',
    ],
  },
  {
    id: 'transmission',
    official: true,
    group: 'download',
    name: 'Transmission',
    vendor: 'LinuxServer.io',
    image: 'lscr.io/linuxserver/transmission:latest',
    containerPort: 9091,
    defaultPort: 9091,
    category: '下载器',
    license: '开源免费（GPL）',
    api: 'none',
    website: 'https://transmissionbt.com',
    docs: 'https://docs.linuxserver.io/images/docker-transmission/',
    desc: '轻量 BitTorrent 客户端，支持 WebUI、watch 目录和 RPC。用户密码通过 USER / PASS 环境变量设置，不要手改 settings.json。',
    libs: [],
    dirs: ['Downloads'],
    env: [],
    hardware: false,
    volumes: [],
    guide: [
      '用 USER / PASS 设置 WebUI 登录，不要手动编辑 settings.json。',
      'WebUI 默认 9091，BT 端口 51413 的 TCP/UDP 都要映射。',
      '下载目录映射到 /downloads；如需种子监听目录，可另建 /watch。',
    ],
  },
  {
    id: 'jackett',
    official: true,
    group: 'indexer',
    name: 'Jackett',
    vendor: 'LinuxServer.io',
    image: 'lscr.io/linuxserver/jackett:latest',
    containerPort: 9117,
    defaultPort: 9117,
    category: '索引器',
    license: '开源免费（GPL）',
    api: 'none',
    website: 'https://github.com/Jackett/Jackett',
    docs: 'https://docs.linuxserver.io/images/docker-jackett/',
    desc: '把站点搜索转换成 Torznab/Newznab，供 MoviePilot、Sonarr、Radarr 使用。首次进入 WebUI 添加索引器并复制 API Key。',
    libs: [],
    dirs: [],
    env: [],
    hardware: false,
    volumes: [],
    guide: [
      '打开 9117 端口，在 WebUI 中添加站点索引器。',
      '在 Jackett 首页复制 API Key，填入 MoviePilot 的索引器设置。',
      '容器内地址用 http://jackett:9117；跨容器访问用宿主机 IP:9117。',
    ],
  },
  {
    id: 'flaresolverr',
    official: true,
    group: 'indexer',
    name: 'FlareSolverr',
    vendor: 'FlareSolverr',
    image: 'ghcr.io/flaresolverr/flaresolverr:latest',
    containerPort: 8191,
    defaultPort: 8191,
    category: '索引器辅助',
    license: 'MIT',
    api: 'none',
    website: 'https://github.com/FlareSolverr/FlareSolverr',
    docs: 'https://github.com/FlareSolverr/FlareSolverr',
    desc: '通过无头 Chromium 处理 Cloudflare 挑战，供 Jackett / Prowlarr 等索引器调用。默认监听 8191，无持久化目录。',
    libs: [],
    dirs: [],
    env: [],
    hardware: false,
    volumes: [],
    guide: [
      '保持默认端口 8191，索引器中填写 http://flaresolverr:8191。',
      '先用官方 /v1 接口做一次自检，再接入站点。',
      '该容器仅用于索引器解锁，不参与媒体库或下载目录。',
    ],
  },
  {
    id: 'iyuu',
    official: true,
    group: 'automation',
    name: 'IYUU Plus',
    vendor: 'IYUU',
    image: 'iyuucn/iyuuplus-dev:latest',
    containerPort: 8780,
    defaultPort: 8780,
    category: '辅种 / 转种',
    license: '开源免费',
    api: 'none',
    website: 'https://doc.iyuu.cn',
    docs: 'https://doc.iyuu.cn/guide/getting-started',
    desc: 'PT 自动辅种与转种工具。WebUI 由容器内 Nginx 8780 代理后端，安装向导只需填写爱语飞飞 Token 和管理员账号。',
    libs: [],
    dirs: [],
    env: [],
    hardware: false,
    volumes: [],
    guide: [
      '打开 8780 完成安装向导，填写爱语飞飞 Token 与管理员账号。',
      '在“下载器”中添加 qBittorrent / Transmission，填入地址、账号和种子目录。',
      '先手动运行一次辅种任务并查看日志，再设置定时任务。',
    ],
  },
  {
    id: 'nastool',
    official: false,
    community: true,
    allowInstall: true,
    group: 'automation',
    name: 'NAS-Tools（旧版）',
    vendor: 'hsuyelin',
    image: 'hsuyelin/nas-tools:latest',
    containerPort: 3000,
    defaultPort: 3000,
    category: '自动化（旧版）',
    license: '开源免费（GPL）',
    api: 'none',
    website: 'https://github.com/NAStool/nas-tools',
    docs: 'https://github.com/NAStool/nas-tools',
    desc: '旧一代自动化工具，负责订阅、站点搜索、下载与整理。项目已不再是主流，且与 MoviePilot V3 功能重叠；仅作为遗留选配，二选一，优先 V3。',
    libs: [],
    dirs: ['Downloads', 'Movies', 'TV'],
    env: [],
    hardware: false,
    volumes: [],
    warning: '社区维护的旧版镜像，不是飞牛官方组件；与 MoviePilot V3 功能重叠，建议二选一。默认端口 3000 与 MoviePilot Web 冲突，同时安装时请改端口。',
    guide: [
      '打开 Web 完成管理员初始化，再添加下载器与媒体服务器。',
      '索引器可接 Jackett；下载器可接 qBittorrent / Transmission。',
      '项目已进入维护尾声，新部署优先使用 MoviePilot V3；旧数据迁移前先备份配置。',
    ],
  },
  {
    id: 'mpstack',
    official: true,
    stack: true,
    fixedPort: true,
    group: 'stack',
    name: 'MoviePilot V3 全栈',
    vendor: 'seven-XINZ / fnbox 适配',
    image: 'jxxghp/moviepilot-v3:latest',
    containerPort: 3000,
    defaultPort: 3000,
    category: '推荐组合',
    license: 'MIT / 各组件',
    api: 'none',
    website: 'https://github.com/seven-XINZ/moviepilot-v3-stack',
    docs: 'https://github.com/seven-XINZ/moviepilot-v3-stack',
    desc: '把 seven-XINZ/moviepilot-v3-stack 的拓扑做成 fnbox 一键栈：MP V3 使用 host 网络直连本机组件，qBittorrent / Jackett / FlareSolverr 同样 host 网络，Emby 走 bridge；媒体根统一，端口固定，SubFinder Pro 可选。',
    libs: [],
    dirs: ['Downloads', 'Movies', 'TV'],
    env: [],
    hardware: true,
    volumes: [],
    components: [
      { id: 'emby', name: '官方 Emby', port: 8096, default: true, note: '官方镜像，不是开心版；硬解需 Emby Premiere', image: 'emby/embyserver:latest' },
      { id: 'qb', name: 'qBittorrent', port: 18080, default: true, note: 'LinuxServer 官方镜像，host 网络', image: 'lscr.io/linuxserver/qbittorrent:latest' },
      { id: 'jackett', name: 'Jackett', port: 9117, default: true, note: '选中会自动带 FlareSolverr', image: 'lscr.io/linuxserver/jackett:latest' },
      { id: 'flare', name: 'FlareSolverr', port: 8191, default: true, note: '给 Jackett 过 Cloudflare', image: 'ghcr.io/flaresolverr/flaresolverr:latest' },
      { id: 'subfinder', name: 'SubFinder Pro', port: 19040, default: false, note: '社区镜像，字幕自动查找，可选', image: 'gwfooter/subfinder-pro:latest' },
    ],
    warning: '这是 fnbox 对 seven-XINZ/moviepilot-v3-stack 的适配版：沿用 host 网络与统一媒体根，但把 Emby 换成官方镜像、qBittorrent 换成 LinuxServer 官方镜像，并去掉 AUTH_SITE / IYUU_SIGN / PUID=0 等博客口径。SubFinder Pro 是社区镜像，默认不勾选。',
    guide: [
      '首次打开 MoviePilot 3000 完成管理员初始化并生成 API Key。',
      'qBittorrent 18080 首次登录后改密码；MP 下载器填 http://127.0.0.1:18080（host 网络）。',
      '官方 Emby 8096 初始化后创建 API Key，MP 媒体服务器填 http://127.0.0.1:8096。',
      'Jackett 9117 添加站点并复制 API Key；FlareSolverr 固定 8191，给 CF 站点使用。',
      '装完点「一键自检」检查 3000 / 3001 / 8096 / 18080 / 9117 / 8191 / 19040 的容器与 HTTP。',
    ],
  },
  {
    id: 'moviepilot',
    official: true,
    group: 'automation',
    name: 'MoviePilot V3',
    vendor: 'MoviePilot',
    image: 'jxxghp/moviepilot-v3:latest',
    containerPort: 3000,
    defaultPort: 3000,
    category: '自动化中枢',
    license: '开源免费（GPL）',
    api: 'none',
    website: 'https://wiki.movie-pilot.org',
    docs: 'https://wiki.movie-pilot.org/install',
    desc: 'V3 自动化中枢：订阅、搜索、下载、整理、重命名、媒体库刷新和通知。官方镜像内置 Nginx 与后端，不再需要映射 Docker Socket。',
    libs: [],
    dirs: ['Downloads', 'Movies', 'TV'],
    env: [],
    hardware: false,
    volumes: [],
    guide: [
      '首次打开 3000 端口进入初始化页：设置管理员用户名、密码并生成 API Key。',
      '登录后在“下载器”添加 qBittorrent / Transmission，在“媒体服务器”添加 Emby / Jellyfin / Plex。',
      '媒体目录统一映射为 /media，下载目录与媒体库保持同一文件系统以支持硬链接。',
      '站点、索引器、通知按官方 Wiki 分模块配置；不要照搬博客里的固定端口和 PUID=0。',
    ],
  },
];

// 自定义镜像只做展示提示，不做格式拦截；仅移除换行/控制字符，避免破坏 Compose 结构。
// 任意 registry、路径、tag、digest 或私有镜像名都原样保留，是否可用由 Docker 与用户自行判断。
/* ------------------------------------------------------------------ */
/* 镜像来源：官方优先，社区源必须显式授权                               */
/* ------------------------------------------------------------------ */

const COMMUNITY_IMAGES = {
  jellyfin: [
    { name: 'linuxserver/jellyfin', tag: 'latest', note: 'LinuxServer.io 维护的社区构建，含常用编解码组件', license: 'GPL-3.0（镜像内组件各自授权）', risk: '非官方构建，更新节奏与官方不同' },
  ],
  emby: [
    { name: 'amilys/embyserver', tag: 'latest', note: '社区常用的 Emby 服务端构建', license: 'Emby 专有许可 + 社区打包', risk: '可能缺少官方支持，升级前需自行备份' },
  ],
  plex: [
    { name: 'linuxserver/plex', tag: 'latest', note: 'LinuxServer.io 维护的 Plex 社区构建', license: 'Plex 专有许可 + GPL-3.0 打包', risk: '非官方镜像，硬件转码支持取决于宿主' },
  ],
  navidrome: [
    { name: 'linuxserver/navidrome', tag: 'latest', note: 'LinuxServer.io 社区构建', license: 'GPL-3.0', risk: '非官方镜像，配置路径以镜像文档为准' },
  ],
  audiobookshelf: [
    { name: 'linuxserver/audiobookshelf', tag: 'latest', note: 'LinuxServer.io 社区构建', license: 'GPL-3.0', risk: '非官方镜像，升级可能改变目录结构' },
  ],
  qbittorrent: [
    { name: 'linuxserver/qbittorrent', tag: 'latest', note: 'LinuxServer.io 社区构建，WebUI 端口可调', license: 'GPL-2.0', risk: '非官方镜像，PUID/PGID 与目录权限需自行核对' },
  ],
  transmission: [
    { name: 'linuxserver/transmission', tag: 'latest', note: 'LinuxServer.io 社区构建', license: 'GPL-3.0', risk: '非官方镜像，BT 端口与权限需自行核对' },
  ],
  jackett: [
    { name: 'linuxserver/jackett', tag: 'latest', note: 'LinuxServer.io 社区构建', license: 'GPL-2.0', risk: '非官方镜像，索引器兼容性需自行验证' },
  ],
  nastool: [
    { name: 'hsuyelin/nas-tools', tag: 'latest', note: '社区维护的 NAS-Tools 分支', license: 'MIT（以仓库为准）', risk: '分支版本可能与上游行为不同' },
  ],
};

/** 为每个模板补齐 officialImage / communityImages / imagePolicy。 */
for (const tpl of TEMPLATES) {
  tpl.officialImage = tpl.image;
  tpl.communityImages = COMMUNITY_IMAGES[tpl.id] || [];
  tpl.imagePolicy = 'official-first';
}

export function resolveMediaImage(tpl, opt = {}) {
  const sourceRaw = String(opt.imageSource || 'official').toLowerCase();
  const imageSource = ['community', 'custom'].includes(sourceRaw) ? sourceRaw : 'official';
  const custom = normalizeImage(opt.image);
  if (imageSource === 'official') {
    return { ok: true, image: tpl.officialImage || tpl.image, imageSource: 'official', communityNote: '', digest: '' };
  }
  if (imageSource === 'custom') {
    const check = validateImageRef(custom);
    if (!check.ok) return { ok: false, reason: check.reason, code: 'EIMAGEINVALID' };
    return { ok: true, image: custom, imageSource: 'custom', communityNote: '自定义镜像：使用者自行确认来源、授权与供应链', license: '', risk: '自定义镜像未经 fnbox 验证', digest: check.digest };
  }
  const list = tpl.communityImages || [];
  const wanted = String(opt.communityImage || '').trim();
  const hit = wanted ? list.find((x) => `${x.name}:${x.tag}` === wanted || x.name === wanted) : list[0];
  if (!hit) return { ok: false, reason: '该模板没有可信社区镜像，请使用官方镜像或自定义镜像', code: 'EIMAGE_UNAVAILABLE' };
  let image = String(hit.name).includes(':') ? String(hit.name) : `${hit.name}:${hit.tag}`;
  if (wanted && custom) {
    const check = validateImageRef(custom);
    if (!check.ok) return { ok: false, reason: check.reason, code: 'EIMAGEINVALID' };
    image = custom;
  }
  const check = validateImageRef(image);
  return {
    ok: true,
    image,
    imageSource: 'community',
    communityNote: custom ? '自定义镜像：使用者自行确认来源、授权与供应链' : hit.note || '社区镜像',
    license: hit?.license || '',
    risk: hit?.risk || '',
    digest: check.digest || '',
  };
}

/** G1：custom 必须 repo:tag 或 @sha256；不自动补 latest；拒绝空值与控制字符。 */
export function validateImageRef(raw) {
  const image = normalizeImage(raw);
  if (!image) return { ok: false, reason: '镜像地址不能为空', code: 'EIMAGEINVALID' };
  if (rejectsImageName(String(raw || ''))) return { ok: false, reason: '镜像地址包含换行或控制字符', code: 'EIMAGEINVALID' };
  if (/\s/.test(image)) return { ok: false, reason: '镜像地址不能包含空白', code: 'EIMAGEINVALID' };
  if (image.includes('@sha256:')) {
    const m = /@sha256:([a-f0-9]{64})$/i.exec(image);
    if (!m) return { ok: false, reason: 'digest 必须是完整 sha256（64 位十六进制）', code: 'EIMAGEINVALID' };
    return { ok: true, digest: '@sha256:' + m[1].slice(0, 12) };
  }
  const m = /^([a-zA-Z0-9][a-zA-Z0-9._\/-]*):([a-zA-Z0-9_][a-zA-Z0-9._-]{0,127})$/.exec(image);
  if (!m) return { ok: false, reason: '自定义镜像必须写完整 repository:tag，且必须显式提供 tag', code: 'EIMAGEINVALID' };
  return { ok: true, digest: '' };
}

export function rejectsImageName(raw) {
  return /[\u0000-\u001f\u007f]/.test(String(raw || ''));
}

export function normalizeImage(raw) {
  return String(raw ?? '').replace(/[\u0000-\u001f\u007f]+/g, '').trim().slice(0, 1000);
}

export function templateById(id) {
  return TEMPLATES.find((t) => t.id === id) || null;
}

/* ------------------------------------------------------------------ */
/* Compose 生成                                                        */
/* ------------------------------------------------------------------ */

export function buildCompose(tpl, opt) {
  const {
    mediaRoot,
    configRoot,
    port,
    timezone = 'Asia/Shanghai',
    puid = process.getuid?.() ?? 1000,
    pgid = process.getgid?.() ?? 1000,
    hardware = false,
    plexClaim = '',
    username = '',
    password = '',
    components = [],
    image = '',
    images = {},
    libRoots = {},
    dirRoots = {},
    libTypes = [],
  } = opt;

  const q = (v) => String(v).replace(/"/g, '\\"');
  const primaryImage = image || tpl.image;
  const img = (id, fallback) => images[id] || fallback;
  const selectedLibs = (tpl.libs || []).filter((l) => !libTypes.length || libTypes.includes(l.type));
  const baseForLib = (l) => libRoots[l.type] || mediaRoot;
  const baseForDir = (d) => dirRoots[d] || mediaRoot;
  const downloadsRoot = dirRoots.Downloads || mediaRoot;

  // 同一物理目录且所有库都选中时沿用单个 /media；多目录时按库分别挂载。
  function aggregateMounts(mode = ':ro') {
    if (!tpl.libs || !tpl.libs.length) {
      const dirs = ['Movies', 'TV', 'Music'];
      const mappings = dirs.map((d) => ({ host: path.join(baseForDir(d), d), container: `/media/${d}` }));
      const same = mappings.every((m) => m.host === path.join(mediaRoot, m.container.split('/').pop()));
      if (same) return [{ host: mediaRoot, container: '/media', mode }];
      return mappings;
    }
    const allSelected = selectedLibs.length === tpl.libs.length;
    const sameRoot = selectedLibs.every((l) => baseForLib(l) === mediaRoot);
    if (allSelected && sameRoot) return [{ host: mediaRoot, container: '/media', mode }];
    return selectedLibs.map((l) => ({ host: path.join(baseForLib(l), l.dir), container: `/media/${l.dir}`, mode }));
  }

  if (tpl.id === 'mpstack') {
    const list = Array.isArray(components) ? components.map(String) : ['emby', 'qb', 'jackett', 'flare'];
    const has = (id) => list.includes(id);
    let out = `# 由 fnbox 媒体中心生成：${tpl.name}（seven-XINZ/moviepilot-v3-stack 适配）\nservices:\n  moviepilot:\n    image: ${img('mp', tpl.image)}\n    container_name: fnbox-stack-moviepilot\n    hostname: moviepilot-v3\n    network_mode: host\n    restart: always\n    stdin_open: true\n    tty: true\n    stop_grace_period: 120s\n    volumes:\n${aggregateMounts().map((m) => `      - "${q(m.host)}:${m.container}${m.mode}"\\n`).join('')}      - "${q(path.join(configRoot, 'moviepilot'))}:/config"\n      - "${q(path.join(configRoot, 'core'))}:/moviepilot/.cloakbrowser"\n    environment:\n      - "NGINX_PORT=3000"\n      - "PORT=3001"\n      - "PUID=${puid}"\n      - "PGID=${pgid}"\n      - "UMASK=000"\n      - "TZ=${q(timezone)}"\n`;
    if (has('emby')) {
      out += `  emby:\n    image: ${img('emby', 'emby/embyserver:latest')}\n    container_name: fnbox-stack-emby\n    restart: unless-stopped\n    network_mode: bridge\n    ports:\n      - "8096:8096"\n      - "8920:8920"\n    volumes:\n${aggregateMounts(':ro').map((m) => `      - "${q(m.host)}:${m.container}${m.mode}"\\n`).join('')}      - "${q(path.join(configRoot, 'emby'))}:/config"\n    environment:\n      - "UID=${puid}"\n      - "GID=${pgid}"\n      - "TZ=${q(timezone)}"\n`;
      if (hardware) out += `    devices:\n      - "/dev/dri:/dev/dri"\n`;
    }
    if (has('qb')) {
      out += `  qbittorrent:\n    image: ${img('qb', 'lscr.io/linuxserver/qbittorrent:latest')}\n    container_name: fnbox-stack-qbittorrent\n    restart: unless-stopped\n    network_mode: host\n    volumes:\n      - "${q(path.join(configRoot, 'qbittorrent'))}:/config"\n      - "${q(path.join(downloadsRoot, 'Downloads'))}:/downloads"\n    environment:\n      - "PUID=${puid}"\n      - "PGID=${pgid}"\n      - "TZ=${q(timezone)}"\n      - "WEBUI_PORT=18080"\n      - "TORRENTING_PORT=6881"\n`;
    }
    if (has('jackett')) {
      out += `  jackett:\n    image: ${img('jackett', 'lscr.io/linuxserver/jackett:latest')}\n    container_name: fnbox-stack-jackett\n    restart: unless-stopped\n    network_mode: host\n    volumes:\n      - "${q(path.join(configRoot, 'jackett'))}:/config"\n      - "${q(path.join(configRoot, 'blackhole'))}:/downloads"\n    environment:\n      - "PUID=${puid}"\n      - "PGID=${pgid}"\n      - "TZ=${q(timezone)}"\n      - "AUTO_UPDATE=true"\n`;
    }
    if (has('flare')) {
      out += `  flaresolverr:\n    image: ${img('flare', 'ghcr.io/flaresolverr/flaresolverr:latest')}\n    container_name: fnbox-stack-flaresolverr\n    restart: unless-stopped\n    network_mode: host\n    environment:\n      - "LOG_LEVEL=info"\n`;
    }
    if (has('subfinder')) {
      out += `  subfinder:\n    image: ${img('subfinder', 'gwfooter/subfinder-pro:latest')}\n    container_name: fnbox-stack-subfinder\n    restart: unless-stopped\n    network_mode: bridge\n    ports:\n      - "19040:19040"\n    volumes:\n${aggregateMounts().map((m) => `      - "${q(m.host)}:${m.container}${m.mode}"\\n`).join('')}      - "${q(path.join(configRoot, 'subfinder'))}:/config"\n    environment:\n      - "TZ=${q(timezone)}"\n`;
    }
    return out;
  }

  if (tpl.id === 'qbittorrent') {
    return `# 由 fnbox 媒体中心生成：${tpl.name}\nservices:\n  qbittorrent:\n    image: ${primaryImage}\n    container_name: fnbox-media-qbittorrent\n    restart: unless-stopped\n    ports:\n      - "${port}:${port}"\n      - "6881:6881"\n      - "6881:6881/udp"\n    volumes:\n      - "${q(path.join(configRoot, 'config'))}:/config"\n      - "${q(path.join(downloadsRoot, 'Downloads'))}:/downloads"\n    environment:\n      - "PUID=${puid}"\n      - "PGID=${pgid}"\n      - "TZ=${q(timezone)}"\n      - "WEBUI_PORT=${port}"\n      - "TORRENTING_PORT=6881"\n`;
  }

  if (tpl.id === 'transmission') {
    const auth = username ? `      - "USER=${q(username)}"\n      - "PASS=${q(password)}"\n` : '';
    return `# 由 fnbox 媒体中心生成：${tpl.name}\nservices:\n  transmission:\n    image: ${primaryImage}\n    container_name: fnbox-media-transmission\n    restart: unless-stopped\n    ports:\n      - "${port}:9091"\n      - "51413:51413"\n      - "51413:51413/udp"\n    volumes:\n      - "${q(path.join(configRoot, 'config'))}:/config"\n      - "${q(path.join(downloadsRoot, 'Downloads'))}:/downloads"\n      - "${q(path.join(configRoot, 'watch'))}:/watch"\n    environment:\n      - "PUID=${puid}"\n      - "PGID=${pgid}"\n      - "TZ=${q(timezone)}"\n      - "PEERPORT=51413"\n${auth}`;
  }

  if (tpl.id === 'jackett') {
    return `# 由 fnbox 媒体中心生成：${tpl.name}\nservices:\n  jackett:\n    image: ${primaryImage}\n    container_name: fnbox-media-jackett\n    restart: unless-stopped\n    ports:\n      - "${port}:9117"\n    volumes:\n      - "${q(path.join(configRoot, 'config'))}:/config"\n    environment:\n      - "PUID=${puid}"\n      - "PGID=${pgid}"\n      - "TZ=${q(timezone)}"\n      - "AUTO_UPDATE=true"\n`;
  }

  if (tpl.id === 'flaresolverr') {
    return `# 由 fnbox 媒体中心生成：${tpl.name}\nservices:\n  flaresolverr:\n    image: ${primaryImage}\n    container_name: fnbox-media-flaresolverr\n    restart: unless-stopped\n    ports:\n      - "${port}:8191"\n    environment:\n      - "LOG_LEVEL=info"\n`;
  }

  if (tpl.id === 'iyuu') {
    return `# 由 fnbox 媒体中心生成：${tpl.name}\nservices:\n  iyuuplus:\n    image: ${primaryImage}\n    container_name: fnbox-media-iyuu\n    restart: always\n    stdin_open: true\n    tty: true\n    ports:\n      - "${port}:8780"\n    volumes:\n      - "${q(path.join(configRoot, 'iyuu'))}:/iyuu"\n      - "${q(path.join(configRoot, 'data'))}:/data"\n`;
  }

  if (tpl.id === 'nastool') {
    return `# 由 fnbox 媒体中心生成：${tpl.name}\nservices:\n  nastool:\n    image: ${primaryImage}\n    container_name: fnbox-media-nastool\n    restart: unless-stopped\n    ports:\n      - "${port}:3000"\n    volumes:\n      - "${q(path.join(configRoot, 'config'))}:/config"\n${aggregateMounts().map((m) => `      - "${q(m.host)}:${m.container}${m.mode}"\\n`).join('')}    environment:\n      - "PUID=${puid}"\n      - "PGID=${pgid}"\n      - "UMASK=000"\n      - "TZ=${q(timezone)}"\n`;
  }

  if (tpl.id === 'moviepilot') {
    return `# 由 fnbox 媒体中心生成：${tpl.name}\nservices:\n  moviepilot:\n    image: ${primaryImage}\n    container_name: fnbox-media-moviepilot\n    hostname: moviepilot-v3\n    restart: always\n    stop_grace_period: 120s\n    ports:\n      - "${port}:3000"\n      - "${port + 1}:3001"\n    volumes:\n      - "${q(path.join(configRoot, 'config'))}:/config"\n      - "${q(path.join(configRoot, 'core'))}:/moviepilot/.cloakbrowser"\n${aggregateMounts().map((m) => `      - "${q(m.host)}:${m.container}${m.mode}"\\n`).join('')}    environment:\n      - "NGINX_PORT=3000"\n      - "PORT=3001"\n      - "PUID=${puid}"\n      - "PGID=${pgid}"\n      - "UMASK=000"\n      - "TZ=${q(timezone)}"\n`;
  }

  const volumes = [];
  for (const v of tpl.volumes) volumes.push(`${path.join(configRoot, v.host)}:${v.container}`);
  if (tpl.id === 'navidrome') {
    volumes.push(`${path.join(libRoots.music || mediaRoot, 'Music')}:/music:ro`);
  } else if (tpl.id === 'calibre') {
    volumes.push(`${path.join(libRoots.books || mediaRoot, 'Books')}:/books:ro`);
  } else if (tpl.libs && tpl.libs.length) {
    for (const m of aggregateMounts(':ro')) volumes.push(`${m.host}:${m.container}${m.mode}`);
  }

  const env = [];
  for (const key of tpl.env) {
    if (key === 'TZ') env.push(`TZ=${timezone}`);
    else if (key === 'PUID' || key === 'UID') env.push(`${key}=${puid}`);
    else if (key === 'PGID' || key === 'GID') env.push(`${key}=${pgid}`);
    else if (key === 'GIDLIST') env.push(`GIDLIST=${pgid},0`);
    else if (key === 'PLEX_CLAIM' && plexClaim) env.push(`PLEX_CLAIM=${plexClaim}`);
  }
  if (tpl.id === 'navidrome') {
    env.push('ND_MUSICFOLDER=/music', 'ND_DATAFOLDER=/data');
  }
  if (tpl.id === 'audiobookshelf') env.push('AUDIOBOOKSHELF_UID=0', 'AUDIOBOOKSHELF_GID=0');

  const lines = [
    `# 由 fnbox 媒体中心生成：${tpl.name}`,
    'services:',
    `  ${tpl.id}:`,
    `    image: ${primaryImage}`,
    `    container_name: fnbox-media-${tpl.id}`,
    '    restart: unless-stopped',
    '    ports:',
    `      - "${port}:${tpl.containerPort}"`,
    '    volumes:',
  ];
  for (const v of volumes) lines.push(`      - "${v}"`);
  if (env.length) {
    lines.push('    environment:');
    for (const e of env) lines.push(`      - "${e}"`);
  }
  if (hardware && tpl.hardware) {
    lines.push('    devices:', '      - "/dev/dri:/dev/dri"');
  }
  lines.push('');
  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* HTTP 客户端（自签名 HTTPS 也能连）                                   */
/* ------------------------------------------------------------------ */

export function request(url, opts = {}) {
  const target = new URL(url);
  if (!/^https?:$/.test(target.protocol)) throw new Error('只支持 http/https 地址');
  if (['169.254.169.254', 'metadata.google.internal'].includes(target.hostname)) throw new Error('该地址不允许访问');
  const mod = target.protocol === 'https:' ? https : http;
  const body = opts.body == null ? null : Buffer.from(typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body));
  const headers = { 'User-Agent': 'fnbox/1.0', ...(opts.headers || {}) };
  if (body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  if (body) headers['Content-Length'] = body.length;

  return new Promise((resolve, reject) => {
    const req = mod.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: target.pathname + target.search,
        method: opts.method || 'GET',
        headers,
        timeout: opts.timeout || 8000,
        rejectUnauthorized: false,
        servername: target.hostname,
      },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && (opts.redirects || 0) < 3) {
          res.resume();
          const next = new URL(res.headers.location, target).toString();
          request(next, { ...opts, redirects: (opts.redirects || 0) + 1 }).then(resolve, reject);
          return;
        }
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (d) => {
          data += d;
          if (data.length > 2 * 1024 * 1024) {
            req.destroy(new Error('响应过大'));
          }
        });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
      }
    );
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function jsonOf(r) {
  try {
    return JSON.parse(r.body);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* 影视（trim.media）签名与 API                                        */
/* ------------------------------------------------------------------ */

const TRIM_KEY = 'NDzZTVxnRKP8Z0jXg1VAMonaG8akvh';
const TRIM_SECRET = '16CCEB3D-AB42-077D-36A1-F355324E4237';

export function trimAuthx(pathname, body) {
  const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
  const dataMd5 = md5(body == null ? '' : JSON.stringify(body));
  const nonce = String(100000 + Math.floor(Math.random() * 900000));
  const ts = String(Date.now());
  const sign = md5(`${TRIM_KEY}_${pathname}_${nonce}_${ts}_${dataMd5}_${TRIM_SECRET}`);
  return `nonce=${nonce}&timestamp=${ts}&sign=${sign}`;
}

export async function trimApi(baseUrl, token, pathname, opts = {}) {
  const url = String(baseUrl).replace(/\/+$/, '') + pathname;
  const body = opts.body ?? null;
  const r = await request(url, {
    method: opts.method || 'GET',
    timeout: 8000,
    headers: {
      Authx: trimAuthx(pathname, body),
      'x-trim-client': 'web',
      'x-trim-client-version': '608',
      ...(token ? { Authorization: token } : {}),
    },
    body,
  });
  const json = jsonOf(r);
  if (!json) throw new Error(`影视返回了非 JSON 响应（HTTP ${r.status}）`);
  if (json.code !== 0) throw new Error(json.msg || `影视接口错误 code=${json.code}`);
  return json.data;
}

function asList(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['list', 'items', 'libraries', 'mediadb', 'data']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

export async function trimSnapshot(baseUrl, token) {
  const info = await trimApi(baseUrl, token, '/v/api/v1/user/info');
  const libs = await trimApi(baseUrl, token, '/v/api/v1/mediadb/list').catch(() => []);
  const recent = await trimApi(baseUrl, token, '/v/api/v1/play/list').catch(() => []);
  return {
    server: { name: '飞牛影视', version: '', platform: 'fnOS 原生' },
    user: { username: info?.username || '', admin: Number(info?.is_admin || 0) === 1 },
    libraries: asList(libs).map((l) => ({
      id: String(l.id ?? l.guid ?? ''),
      name: l.name || l.title || '未命名库',
      type: l.type || l.collection_type || '',
      items: Number(l.count ?? l.item_count ?? 0) || 0,
    })),
    recent: asList(recent).slice(0, 8).map((x) => ({
      title: x.title || x.name || '',
      at: x.at || x.updated_at || x.last_play_at || '',
      progress: Number(x.progress ?? x.percent ?? 0) || 0,
    })),
  };
}

/* ------------------------------------------------------------------ */
/* Jellyfin / Emby                                                     */
/* ------------------------------------------------------------------ */

function embyHeaders(token) {
  return { 'X-Emby-Token': token, Authorization: `MediaBrowser Token="${token}"` };
}

export async function embySnapshot(baseUrl, kind, token) {
  const info = jsonOf(await request(`${baseUrl}/System/Info`, { headers: embyHeaders(token) }));
  const folders = jsonOf(await request(`${baseUrl}/Library/VirtualFolders`, { headers: embyHeaders(token) }));
  return {
    server: {
      name: info?.ServerName || (kind === 'emby' ? 'Emby' : 'Jellyfin'),
      version: info?.Version || '',
      platform: info?.OperatingSystem || '',
      id: info?.Id || '',
    },
    libraries: Array.isArray(folders)
      ? folders.map((f) => ({
          id: f.ItemId || f.Id || '',
          name: f.Name || '',
          type: f.CollectionType || '',
          items: 0,
          paths: f.Locations || [],
        }))
      : [],
    recent: [],
  };
}

export async function embyAddLibrary(baseUrl, kind, token, { name, type, paths }) {
  const q = new URLSearchParams();
  q.set('name', name);
  q.set('collectionType', type === 'movies' ? 'movies' : type === 'tvshows' ? 'tvshows' : type);
  q.set('refreshLibrary', 'true');
  for (const p of paths) q.append('paths', p);
  const r = await request(`${baseUrl}/Library/VirtualFolders?${q.toString()}`, {
    method: 'POST',
    headers: embyHeaders(token),
    body: '',
  });
  if (r.status >= 300) throw new Error((jsonOf(r)?.Message) || `创建媒体库失败（HTTP ${r.status}）`);
  return { ok: true };
}

export async function embyScan(baseUrl, kind, token) {
  const r = await request(`${baseUrl}/Library/Refresh`, { method: 'POST', headers: embyHeaders(token), body: '' });
  if (r.status >= 300) throw new Error(`触发扫描失败（HTTP ${r.status}）`);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Plex                                                                */
/* ------------------------------------------------------------------ */

export async function plexSnapshot(baseUrl, token) {
  const r = await request(`${baseUrl}/library/sections?X-Plex-Token=${encodeURIComponent(token)}`, {
    headers: { Accept: 'application/json' },
  });
  let json = jsonOf(r);
  let dirs = json?.MediaContainer?.Directory || [];
  if (!dirs.length) {
    // 兼容 XML 返回
    const re = /<Directory[^>]*>/g;
    const attrs = (s) => Object.fromEntries([...s.matchAll(/([a-zA-Z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    dirs = (r.body.match(re) || []).map((s) => attrs(s));
  }
  return {
    server: { name: json?.MediaContainer?.friendlyName || 'Plex', version: json?.MediaContainer?.version || '', platform: 'Plex Media Server' },
    libraries: dirs.map((d) => ({
      id: String(d.key ?? ''),
      name: d.title || '',
      type: d.type === 'movie' ? 'movies' : d.type === 'show' ? 'tvshows' : d.type || '',
      items: 0,
      paths: [],
    })),
    recent: [],
  };
}

export async function plexScan(baseUrl, token, sectionKey) {
  const url = sectionKey
    ? `${baseUrl}/library/sections/${encodeURIComponent(sectionKey)}/refresh?X-Plex-Token=${encodeURIComponent(token)}`
    : `${baseUrl}/library/sections/all/refresh?X-Plex-Token=${encodeURIComponent(token)}`;
  const r = await request(url, { method: 'GET' });
  if (r.status >= 300) throw new Error(`Plex 扫描失败（HTTP ${r.status}）`);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* 其他服务器（只做连通性验证）                                        */
/* ------------------------------------------------------------------ */

export async function basicSnapshot(baseUrl, token) {
  const r = await request(baseUrl, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
  return { server: { name: new URL(baseUrl).hostname, version: '', platform: 'HTTP' }, libraries: [], recent: [] };
}

/* ------------------------------------------------------------------ */
/* 端口探测与 Docker 匹配                                              */
/* ------------------------------------------------------------------ */

export async function portOpen(port, host = '127.0.0.1', timeout = 1200) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host });
    const done = (v) => {
      sock.destroy();
      resolve(v);
    };
    sock.setTimeout(timeout);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
  });
}

const IMAGE_RULES = [
  { kind: 'jellyfin', re: /jellyfin/i },
  { kind: 'emby', re: /emby|embyserver/i },
  { kind: 'plex', re: /plex/i },
  { kind: 'navidrome', re: /navidrome/i },
  { kind: 'audiobookshelf', re: /audiobookshelf/i },
  { kind: 'calibre', re: /calibre[_-]?web|calibre-web/i },
  { kind: 'qbittorrent', re: /qbittorrent/i },
  { kind: 'transmission', re: /transmission/i },
  { kind: 'jackett', re: /jackett/i },
  { kind: 'flaresolverr', re: /flaresolverr/i },
  { kind: 'iyuu', re: /iyuu/i },
  { kind: 'moviepilot', re: /moviepilot|movie-pilot/i },
];

export function matchContainer(container) {
  const image = String(container.image || '');
  const hit = IMAGE_RULES.find((r) => r.re.test(image));
  if (!hit) return null;
  const ports = String(container.ports || '');
  const m = ports.match(/(?:0\.0\.0\.0|127\.0\.0\.1|\[::\]|::)?:(\d+)->/);
  return { kind: hit.kind, port: m ? Number(m[1]) : 0, container };
}

export function detectFromContainers(list) {
  const out = [];
  for (const c of list || []) {
    const m = matchContainer(c);
    if (m) out.push({ ...m, source: 'docker', running: !!c.running, name: c.name, id: c.id });
  }
  return out;
}
