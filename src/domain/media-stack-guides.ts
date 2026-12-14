export type MediaStackGuideId =
  | 'moviepilot'
  | 'emby'
  | 'qbittorrent'
  | 'jackett'
  | 'flaresolverr'
  | 'subfinder-pro';

export interface MediaStackGuideDoc {
  label: string;
  url: string;
}

export interface MediaStackGuideField {
  label: string;
  value: string;
  note?: string;
  secret?: boolean;
}

export interface MediaStackGuideStep {
  title: string;
  detail: string;
  code?: string;
}

export interface MediaStackGuideMapping {
  mpField: string;
  value: string;
  note: string;
  secret?: boolean;
}

export interface MediaStackGuide {
  id: MediaStackGuideId;
  name: string;
  role: string;
  officialImage: string;
  nasObservedImage?: string;
  network: string;
  defaultPorts: number[];
  officialDocs: MediaStackGuideDoc[];
  sourceNote?: string;
  summary: string;
  nasObserved?: string;
  prerequisites: string[];
  fields: MediaStackGuideField[];
  steps: MediaStackGuideStep[];
  mpMappings: MediaStackGuideMapping[];
  verification: string[];
  safety: string[];
}

const COMMON_SAFETY = [
  '本页只提供配置说明和只读探测建议，不会在 1.5.0 中自动启停容器、改写 Compose、移动媒体文件或删除字幕。',
  '真实密码、API Key、Token、Cookie 只应在 fnbox 媒体服务页或各服务自己的 Web 控制台中录入；fnbox 保存时加密，普通 GET 只返回掩码，管理员小眼睛查看会写审计。',
  '修改 Compose、容器挂载、媒体目录或清理策略前，先备份对应服务的 /config 目录和数据库；不要覆盖现有 user.db、settings.json、qBittorrent.conf 或 Jackett ServerConfig.json。',
  '媒体下载目录、整理目录和媒体库应位于同一物理存储根，才能使用硬链接；跨盘、跨存储池或分别挂载成不同容器路径时不要假设硬链接一定成功。',
  '不要把 qBittorrent、Jackett、FlareSolverr、SubFinderPro 的管理端口直接暴露到公网；同机联动优先使用 127.0.0.1，跨机使用可信内网或 VPN。',
];

export function getMediaStackGuides(): MediaStackGuide[] {
  return [
    {
      id: 'moviepilot',
      name: 'MoviePilot V3',
      role: '订阅、搜索、下载编排、刮削整理、媒体库与字幕联动中枢',
      officialImage: 'jxxghp/moviepilot-v3:latest',
      nasObservedImage: 'jxxghp/moviepilot-v3:latest',
      network: '本栈采用 host 网络；官方 V3 全新模板也提供 bridge + ports 方案，二者不要混用回环地址假设',
      defaultPorts: [3000, 3001],
      officialDocs: [
        { label: 'MoviePilot 官方安装指引', url: 'https://wiki.movie-pilot.org/install' },
        { label: 'MoviePilot 官方配置参考', url: 'https://wiki.movie-pilot.org/configuration' },
        { label: 'MoviePilot 基础与 API Token', url: 'https://wiki.movie-pilot.org/zh/basic' },
      ],
      summary: 'MoviePilot V3 首次启动不预置管理员密码和 API Key，先在 Web 初始化页创建管理员并保存 API Key，再进入“设定 → 连接 / 目录 / 通知”等页面配置下载器、媒体服务器、索引器和字幕服务。',
      nasObserved: 'NAS 实测容器 moviepilot-v3 使用 host 网络，Web 3000、API 3001；挂载 /vol<存储卷>/1000/media:/media、独立 config 与浏览器内核目录。巡检时容器为 exited，未做启动或修改。',
      prerequisites: [
        '已规划统一媒体根，例如 /vol<存储卷>/1000/media，下载、整理和媒体库尽量在同一存储卷。',
        'MoviePilot 的 /config 目录已持久化，包含 app.env、user.db、日志和插件数据，不能在重建容器时删除。',
        '若使用 host 网络，qBittorrent、Jackett、FlareSolverr、SubFinderPro 也应在同机并监听 127.0.0.1 可达地址。',
      ],
      fields: [
        { label: 'Web 访问地址', value: 'http://<NAS_IP>:3000', note: '首次初始化和日常管理入口；不要直接暴露公网。' },
        { label: 'API 地址', value: 'http://<NAS_IP>:3001', note: '供 fnbox 或外部集成使用；具体 API 前缀以当前 V3 版本为准。' },
        { label: 'NGINX_PORT', value: '3000', note: '容器内 Web 端口；修改后 Compose 端口映射和访问 URL 要同步。' },
        { label: 'PORT', value: '3001', note: '容器内后端 API 端口。' },
        { label: 'TZ', value: 'Asia/Shanghai', note: '影响定时任务、日志和扫描时间。' },
        { label: 'PUID / PGID / UMASK', value: '0 / 0 / 000 或按 NAS 实际用户调整', note: '官方示例常用 root 运行；若改为普通用户，必须保证 /media 与 /config 权限可读写。' },
        { label: 'API_TOKEN', value: '初始化页面生成，至少 16 位', secret: true, note: 'V3 全新 Web 安装不建议在 Compose 中写死 SUPERUSER_PASSWORD 或 API_TOKEN；初始化后在系统设置中维护。' },
        { label: '媒体根挂载', value: '/vol<存储卷>/1000/media:/media', note: '宿主机路径按实际 NAS 存储卷替换；容器内路径必须与 MP 目录设置一致。' },
        { label: '配置目录挂载', value: '/vol<存储卷>/1000/docker/<website-engine>/apps/moviepilot-v3/config:/config', note: '示例来自 NAS 只读盘点；重建前先备份。' },
        { label: '浏览器内核目录', value: '/vol<存储卷>/1000/docker/<website-engine>/apps/moviepilot-v3/core:/moviepilot/.cloakbrowser', note: '避免容器重建后重复下载浏览器内核。' },
      ],
      steps: [
        {
          title: '1. 备份现有配置并确认媒体根',
          detail: '升级、重建或修改 Compose 前，先备份 MP 的 /config 目录；不要删除 user.db、app.env、plugins 和 logs。确认下载目录、整理目录和媒体库位于同一物理存储根。',
        },
        {
          title: '2. 启动并完成 V3 初始化',
          detail: '启动容器后浏览器打开 http://<NAS_IP>:3000，按页面创建管理员用户名、密码并生成 API Key。API Key 只在初始化页完整显示一次，应立即保存到密码管理器或 fnbox 加密配置中。',
          code: 'services:\n  moviepilot:\n    image: jxxghp/moviepilot-v3:latest\n    container_name: moviepilot-v3\n    hostname: moviepilot-v3\n    restart: always\n    stop_grace_period: 120s\n    network_mode: host\n    volumes:\n      - /vol<存储卷>/1000/media:/media\n      - /vol<存储卷>/1000/docker/<website-engine>/apps/moviepilot-v3/config:/config\n      - /vol<存储卷>/1000/docker/<website-engine>/apps/moviepilot-v3/core:/moviepilot/.cloakbrowser\n    environment:\n      - NGINX_PORT=3000\n      - PORT=3001\n      - TZ=Asia/Shanghai',
        },
        {
          title: '3. 配置下载器 qBittorrent',
          detail: '进入 MP 的“设定 → 连接 → 下载器”，新增 qBittorrent。host 网络同机部署时地址优先填 http://127.0.0.1:18080；若 MP 使用 bridge，则应填宿主机 LAN IP 或 Docker 网关地址，不能盲目使用 127.0.0.1。',
        },
        {
          title: '4. 配置 Emby 媒体服务器',
          detail: '在“设定 → 连接 → 媒体服务器”选择 Emby，填写 Emby Web 地址和管理员创建的 API Key。NAS 上 Emby 绑定 192.168.3.20:8096 时，可优先使用 http://192.168.3.20:8096；若 MP 为 host 网络且 Emby 端口发布到本机，也可使用 http://127.0.0.1:8096。',
        },
        {
          title: '5. 配置 Jackett 与 FlareSolverr',
          detail: '在 MP 的索引器/站点相关设置中接入 Jackett Torznab。每个索引器使用 Jackett 生成的独立 Torznab URL 和同一个 Jackett API Key；需要 Cloudflare 挑战的站点由 Jackett 调用 FlareSolverr。',
        },
        {
          title: '6. 配置 SubFinderPro 字幕服务',
          detail: '在 MP 的 SubFinderPro 插件或字幕服务设置中填写 SubFinderPro 地址。若 MP 与 SubFinderPro 的容器内媒体路径一致，不需要额外路径改写；若不一致，再配置 local→remote 路径前缀映射。',
        },
        {
          title: '7. 配置目录、整理方式与硬链接',
          detail: '在“设定 → 目录”中分别设置下载目录、电影/电视剧整理目录和媒体库目录。NAS 实测存在 /media/movi、/media/tv、/media/links 等目录；具体映射以 MP 当前界面和实际挂载为准，不要仅凭旧脚本覆盖配置。',
        },
      ],
      mpMappings: [
        { mpField: 'qBittorrent 地址', value: 'http://127.0.0.1:18080', note: '仅适用于 MP 与 qB 同为 host 网络或端口发布到本机的场景。' },
        { mpField: 'qBittorrent 用户名/密码', value: 'qB WebUI 中设置的账号密码', note: '不要使用 qB 容器日志中的临时密码作为长期密码。' },
        { mpField: 'Emby 地址', value: 'http://192.168.3.20:8096', note: '跨容器或 bridge 网络时使用稳定 LAN IP；同机 host 可试 127.0.0.1。' },
        { mpField: 'Emby API Key', value: 'Emby 后台 API 密钥', secret: true, note: '在 Emby 高级设置中创建；fnbox 可加密保存并由管理员小眼睛临时查看。' },
        { mpField: 'Jackett 地址', value: 'http://127.0.0.1:9117', note: 'Jackett 首页右上角可复制 API Key。' },
        { mpField: 'FlareSolverr 地址', value: 'http://127.0.0.1:8191', note: '在 Jackett 设置页填写，而不是填到 MP 的普通下载器字段。' },
        { mpField: 'SubFinderPro 地址', value: 'http://127.0.0.1:19040', note: '若 SubFinderPro 设置了 API Key，还需在 MP 插件中填写同一 Key。' },
      ],
      verification: [
        'MP Web 可登录，初始化页面不再出现。',
        'MP 下载器测试可读取 qBittorrent 版本和传输状态。',
        'MP 媒体服务器测试可读取 Emby 版本或库信息。',
        'Jackett 索引器 Test 成功，Torznab caps 可返回。',
        'FlareSolverr 日志无浏览器启动错误，Jackett 中 Cloudflare 站点测试通过。',
        'SubFinderPro /api/status 可返回运行状态，MP 插件测试连接成功。',
      ],
      safety: COMMON_SAFETY,
    },
    {
      id: 'emby',
      name: 'Emby Server',
      role: '媒体库、播放、刮削、库扫描与 MP 入库刷新目标',
      officialImage: 'emby/embyserver:latest',
      nasObservedImage: 'amilys/embyserver:latest',
      network: '官方镜像示例支持 host 或 bridge；NAS 实测为 bridge 网络并绑定 192.168.3.20:8096/8920',
      defaultPorts: [8096, 8920],
      officialDocs: [
        { label: 'Emby 官方 Docker Hub 镜像说明', url: 'https://hub.docker.com/r/emby/embyserver' },
      ],
      summary: 'Emby 首次启动后通过 Web 向导创建管理员和媒体库；MP 联动需要在 Emby 后台创建 API Key，并让 Emby 容器内媒体路径与 MP 整理后的路径保持一致。',
      nasObserved: 'NAS 实测容器名 Emby，镜像 amilys/embyserver:latest，bridge 网络 embyks_default，绑定 192.168.3.20:8096 与 192.168.3.20:8920；挂载 /vol<存储卷>/1000/media:/media 和独立 /config。',
      prerequisites: [
        'Emby 配置目录 /config 已持久化，避免重建后丢失用户、库和 API Key。',
        '媒体目录已挂载进 Emby 容器，且 Emby 媒体库中填写的是容器内路径，例如 /media/movi，而不是宿主机 /vol<存储卷>/1000/media/movi。',
        '若使用官方 emby/embyserver 镜像，权限变量是 UID/GID/GIDLIST；LinuxServer 镜像通常使用 PUID/PGID，不能混用。',
      ],
      fields: [
        { label: 'HTTP Web 地址', value: 'http://<NAS_IP>:8096', note: 'NAS 实测绑定 192.168.3.20:8096。' },
        { label: 'HTTPS Web 地址', value: 'https://<NAS_IP>:8920', note: '8920 需证书或镜像内置 HTTPS 配置，不是启动后自动可用。' },
        { label: '配置目录', value: '/vol<存储卷>/1000/docker/<website-engine>/apps/embyks/config:/config', note: '保存 Emby 数据库、用户、库和 API Key。' },
        { label: '媒体目录', value: '/vol<存储卷>/1000/media:/media', note: '可按最小权限原则只读挂载，例如 :ro；若 Emby 需要写元数据则谨慎评估。' },
        { label: 'UID / GID / GIDLIST', value: '按媒体目录属主和 video/render 组填写', note: '官方 emby/embyserver 镜像变量；不要直接照搬 LinuxServer 的 PUID/PGID。' },
        { label: 'Emby API Key', value: '在 Emby 后台“高级 → API 密钥”新建', secret: true, note: 'MP 媒体服务器配置使用；泄露后应立即在 Emby 后台吊销并轮换。' },
      ],
      steps: [
        {
          title: '1. 启动并完成初始化向导',
          detail: '打开 http://<NAS_IP>:8096，选择语言、创建管理员账号，然后添加媒体库。媒体库路径必须选择容器内路径，例如 /media/movi、/media/tv 或 /media/links/movi。',
          code: 'services:\n  emby:\n    image: emby/embyserver:latest\n    container_name: emby\n    restart: unless-stopped\n    environment:\n      - UID=1000\n      - GID=1000\n      - GIDLIST=1000,44,105\n    volumes:\n      - /vol<存储卷>/1000/docker/<website-engine>/apps/embyks/config:/config\n      - /vol<存储卷>/1000/media:/media:ro\n    ports:\n      - "192.168.3.20:8096:8096"\n      - "192.168.3.20:8920:8920"',
        },
        {
          title: '2. 创建 MP 使用的 API Key',
          detail: '使用管理员登录 Emby，进入设置/高级中的 API 密钥页面，新建一个仅用于 MoviePilot 的 Key。复制后填入 MP 的媒体服务器配置，或保存到 fnbox 的 Emby 服务配置中。',
        },
        {
          title: '3. 核对媒体库路径',
          detail: '在 Emby 媒体库设置中确认电影、剧集路径与 MP 整理目录一致。若 MP 写入 /media/links/movi，而 Emby 只扫描 /media/movi，就会出现 MP 已整理但 Emby 不刷新的问题。',
        },
        {
          title: '4. 配置库扫描与刷新',
          detail: '先在 Emby 中手动扫描一次媒体库，确认能看到文件；再在 MP 中测试 Emby 连接和库刷新。fnbox 1.5.0 的“库扫描”只生成计划，不会未经确认直接调用写操作。',
        },
        {
          title: '5. 硬件转码可选配置',
          detail: 'Intel 核显可挂载 /dev/dri 并把 video/render 组 GID 加入 GIDLIST；NVIDIA 需先安装 nvidia-container-runtime 并使用对应 runtime。没有硬件设备时不要盲目挂载不存在的设备。',
        },
      ],
      mpMappings: [
        { mpField: '媒体服务器类型', value: 'Emby', note: '不要选择 Jellyfin/Plex 后再填 Emby Key。' },
        { mpField: '服务器地址', value: 'http://192.168.3.20:8096', note: 'MP 与 Emby 同机但网络模式不同时，LAN IP 通常比 127.0.0.1 更稳妥。' },
        { mpField: 'API Key', value: 'Emby 后台新建的 API Key', secret: true, note: 'fnbox 中默认掩码保存，管理员可通过小眼睛查看。' },
        { mpField: '媒体路径', value: '/media/movi、/media/tv、/media/links', note: 'MP、Emby、SubFinderPro 应能看到同一物理媒体根下的对应路径。' },
      ],
      verification: [
        '浏览器可打开 Emby Web 初始化页或登录页。',
        'Emby 媒体库中能看到电影/剧集条目，路径不是宿主机路径。',
        'Emby API Key 在 MP 连接测试中通过。',
        'MP 触发刷新后，Emby 库中出现新整理文件。',
        '8096/8920 未对公网开放，或已通过可信反向代理和访问控制保护。',
      ],
      safety: COMMON_SAFETY,
    },
    {
      id: 'qbittorrent',
      name: 'qBittorrent',
      role: 'BT 下载器，接收 MP 订阅任务并把文件落到共享媒体根',
      officialImage: 'qbittorrentofficial/qbittorrent-nox:latest 或 LinuxServer 镜像；NAS 实测为 helloz/qbittorrent:latest',
      nasObservedImage: 'helloz/qbittorrent:latest',
      network: 'NAS 实测 host 网络，WebUI 端口 18080；通用 LinuxServer 示例常使用 8080',
      defaultPorts: [18080, 8080, 6881],
      officialDocs: [
        { label: 'qBittorrent 官方网站', url: 'https://www.qbittorrent.org/' },
        { label: 'qBittorrent 官方 Wiki', url: 'https://github.com/qbittorrent/qBittorrent/wiki' },
        { label: 'LinuxServer qBittorrent 镜像文档', url: 'https://docs.linuxserver.io/images/docker-qbittorrent/' },
        { label: 'qBittorrent 官方 nox 镜像', url: 'https://hub.docker.com/r/qbittorrentofficial/qbittorrent-nox' },
      ],
      summary: 'qBittorrent 新版首次登录可能使用容器日志中的临时密码；登录后必须立即在 Web UI 设置中改成长期账号密码，再把地址和凭据填入 MoviePilot。',
      nasObserved: 'NAS 实测容器 qbittorrent 使用 host 网络，WebUI 18080；挂载 qB 配置、downloads、etc/qBittorrent，以及 /media/movi、/media/tv、/media/links。巡检时容器 exited，未启动或修改。',
      prerequisites: [
        '确认实际镜像的 WebUI 端口和配置目录；helloz、LinuxServer、官方 nox 的环境变量与首次密码行为可能不同。',
        'qB 下载目录必须位于 MP 可访问的共享媒体根内，或至少与整理目标在同一物理卷，便于硬链接。',
        '不要在未查看现有任务和默认保存路径前直接改下载目录；修改默认路径不会自动移动已有种子文件。',
      ],
      fields: [
        { label: 'WebUI 地址（NAS 栈）', value: 'http://127.0.0.1:18080', note: 'host 网络下 MP 可直接用回环地址；从其他机器访问使用 http://192.168.3.20:18080。' },
        { label: '通用 WebUI 端口', value: '8080', note: 'LinuxServer 示例默认 8080；NAS 栈按实测使用 18080。' },
        { label: 'BT 监听端口', value: '6881/tcp、6881/udp', note: '可按网络环境调整；端口映射或 host 网络监听需一致。' },
        { label: '管理员用户名', value: 'admin', note: '多数镜像默认用户名为 admin；以实际镜像日志和 WebUI 为准。' },
        { label: '初始密码', value: '旧版可能为 adminadmin；新版通常为容器日志中的临时密码', secret: true, note: '临时密码只在当前会话有效；未设置长期密码时容器重启可能重新生成。' },
        { label: '长期账号密码', value: '在 qB WebUI → 工具/选项 → Web UI → 认证中设置', secret: true, note: 'MP 下载器配置使用该长期账号密码。' },
        { label: '默认保存路径', value: '必须是 qB 容器内已挂载且可写的目录，例如 /media/movi 或 /media/downloads', note: 'NAS 实测挂载了 /media/movi、/media/tv、/media/links；不要填写未挂载的宿主机路径。' },
      ],
      steps: [
        {
          title: '1. 查看首次登录凭据',
          detail: '若使用 LinuxServer 或新版 qBittorrent 镜像，启动后查看容器日志中的临时密码。不要把日志中的密码复制到公开文档或 Git；登录后立即修改。',
          code: 'docker logs qbittorrent\n# 查找类似：The WebUI administrator username is: admin\n# A temporary password is provided for this session: <临时密码>',
        },
        {
          title: '2. 登录并设置长期 WebUI 认证',
          detail: '浏览器打开 qB WebUI，进入“工具 → 选项 → Web UI → 验证”，设置用户名和强密码；确认 WebUI 端口与容器网络一致。若使用 host 网络，端口应直接在 qB 设置或镜像环境变量中对齐。',
        },
        {
          title: '3. 核对下载目录和媒体根',
          detail: '在“选项 → 下载”中查看默认保存路径。该路径必须是 qB 容器内路径，并且最好位于 /media 共享根下。已有种子的保存路径不要仅凭指南批量修改，先在 qB 中逐个核对。',
        },
        {
          title: '4. 配置 MP 下载器',
          detail: '在 MoviePilot“设定 → 连接 → 下载器”中选择 qBittorrent，地址填 http://127.0.0.1:18080，用户名和密码填第 2 步设置的长期凭据，然后执行连接测试。',
        },
        {
          title: '5. 验证下载到入库链路',
          detail: '先用一个已知可下载的测试种子验证 qB 能落盘，再让 MP 订阅任务下发。确认 MP 能读取 qB 任务、下载完成后能按目录设置整理到媒体库。',
        },
      ],
      mpMappings: [
        { mpField: '下载器类型', value: 'qBittorrent', note: '不要选择 Transmission 后填写 qB 端口。' },
        { mpField: '主机地址', value: 'http://127.0.0.1:18080', note: '仅适用于 MP 与 qB 同机 host 网络；跨容器 bridge 时使用 LAN IP 或 Docker 网关。' },
        { mpField: '用户名', value: 'admin 或自定义用户名', note: '以 qB WebUI 长期认证为准。' },
        { mpField: '密码', value: 'qB WebUI 长期密码', secret: true, note: 'fnbox 可加密保存；不要使用临时密码作为长期集成凭据。' },
        { mpField: '下载目录映射', value: 'qB 容器路径 → MP 容器路径', note: '两者必须指向同一物理目录；若路径前缀不同，在 MP 下载器路径映射中显式配置。' },
      ],
      verification: [
        '浏览器可登录 qB WebUI，且重启容器后长期密码仍有效。',
        'MP 下载器测试成功，可读取 qB 版本和任务列表。',
        'qB 下载文件落在 MP 可访问的共享媒体根。',
        'MP 能识别下载完成任务并触发整理。',
        'WebUI 未暴露公网，BT 端口按需要最小开放。',
      ],
      safety: COMMON_SAFETY,
    },
    {
      id: 'jackett',
      name: 'Jackett',
      role: '索引器聚合与 Torznab API，为 MP 提供站点搜索能力',
      officialImage: 'lscr.io/linuxserver/jackett:latest',
      nasObservedImage: 'lscr.io/linuxserver/jackett:latest',
      network: 'NAS 实测 host 网络，端口 9117；官方/社区镜像也可使用 bridge + 9117 端口映射',
      defaultPorts: [9117],
      officialDocs: [
        { label: 'Jackett 官方 GitHub 仓库', url: 'https://github.com/Jackett/Jackett' },
        { label: 'LinuxServer Jackett 镜像文档', url: 'https://docs.linuxserver.io/images/docker-jackett/' },
      ],
      summary: 'Jackett 首页右上角提供 API Key；添加索引器后，把每个索引器的 Torznab URL 和 API Key 填入 MoviePilot。Cloudflare 保护站点还需要在 Jackett 设置中配置 FlareSolverr。',
      nasObserved: 'NAS 实测容器 jackett 使用 host 网络，端口 9117；挂载 Jackett config 与 blackhole 下载目录。/UI/Dashboard 返回 302 可能是正常跳转，不应直接判定服务故障。',
      prerequisites: [
        'Jackett /config 目录已持久化，保存 ServerConfig.json、索引器配置和日志。',
        '需要 Cloudflare 挑战的站点已准备 FlareSolverr，且 Jackett 能访问其 8191 端口。',
        'MP 与 Jackett 的网络模式决定地址：同机 host 可用 127.0.0.1:9117，bridge 网络通常使用容器名或 LAN IP。',
      ],
      fields: [
        { label: 'Web 地址', value: 'http://<NAS_IP>:9117/UI/Dashboard', note: '首次打开可能跳转登录或首页，302 不一定是错误。' },
        { label: 'API Key', value: 'Jackett Dashboard 右上角复制', secret: true, note: '所有索引器共用同一个 Jackett API Key；轮换后所有已接入应用都要更新。' },
        { label: 'FlareSolverr API URL', value: 'http://127.0.0.1:8191', note: 'Jackett 与 FlareSolverr 同为 host 网络时使用；同一 Docker 网络时可使用 http://flaresolverr:8191。' },
        { label: 'Torznab URL 模板', value: 'http://<NAS_IP>:9117/api/v2.0/indexers/<indexer>/results/torznab/', note: '<indexer> 替换为 Jackett 索引器名称。' },
        { label: 'Torznab API Key 参数', value: '?apikey=<Jackett_API_Key>', secret: true, note: '不要把真实 Key 提交到 Git、截图或公开文档。' },
        { label: '配置目录', value: '/vol<存储卷>/1000/docker/<website-engine>/apps/jackett/config:/config', note: 'NAS 实测路径；重建前备份。' },
        { label: 'Blackhole 目录', value: '/vol<存储卷>/1000/docker/<website-engine>/apps/jackett/blackhole:/downloads', note: '这是 Jackett 辅助下载目录，不能在未确认用途前删除。' },
      ],
      steps: [
        {
          title: '1. 初始化 Jackett',
          detail: '启动 Jackett 后打开 Dashboard，按提示设置管理员访问密码（如镜像要求），复制首页 API Key。不要把 API Key 写入公开仓库。',
        },
        {
          title: '2. 添加并测试索引器',
          detail: '在 Jackett 中添加需要的站点索引器，填写站点账号、Cookie 或其他认证信息，然后点击 Test。私有站点凭据只保存在 Jackett 配置目录中。',
        },
        {
          title: '3. 配置 FlareSolverr',
          detail: '进入 Jackett 设置，找到 FlareSolverr API URL，填写 http://127.0.0.1:8191（host 网络）或容器网络地址，保存后对受保护索引器重新测试。',
        },
        {
          title: '4. 复制 Torznab 地址到 MP',
          detail: '每个索引器的 Torznab 地址形如 /api/v2.0/indexers/<indexer>/results/torznab/，在 MoviePilot 的索引器/Torznab 配置中填写完整 URL 和 Jackett API Key。',
        },
        {
          title: '5. 验证搜索与下载链路',
          detail: '先在 Jackett 中执行搜索，再在 MP 中执行订阅搜索。确认 MP 能拿到结果并把种子交给 qBittorrent。',
        },
      ],
      mpMappings: [
        { mpField: 'Jackett/Torznab 服务地址', value: 'http://127.0.0.1:9117', note: '若 MP 为 bridge 网络，不要默认使用 127.0.0.1。' },
        { mpField: 'API Key', value: 'Jackett Dashboard API Key', secret: true, note: 'fnbox 可加密保存；Jackett Key 轮换后需同步更新 MP。' },
        { mpField: '索引器 URL', value: 'http://127.0.0.1:9117/api/v2.0/indexers/<indexer>/results/torznab/', note: '每个索引器一个 URL。' },
        { mpField: 'FlareSolverr', value: 'http://127.0.0.1:8191', note: '该地址配置在 Jackett 内，不是 MP 下载器字段。' },
      ],
      verification: [
        'Jackett Dashboard 可打开，API Key 可复制。',
        '至少一个索引器 Test 成功。',
        'Torznab caps 请求返回 XML/JSON 能力描述。',
        'FlareSolverr 地址测试或受保护站点测试通过。',
        'MP 能通过 Torznab 搜索到结果。',
      ],
      safety: COMMON_SAFETY,
    },
    {
      id: 'flaresolverr',
      name: 'FlareSolverr',
      role: '无头浏览器代理，帮助 Jackett 处理 Cloudflare/DDoS-GUARD 挑战',
      officialImage: 'ghcr.io/flaresolverr/flaresolverr:latest',
      nasObservedImage: 'ghcr.io/flaresolverr/flaresolverr:latest',
      network: 'NAS 实测 host 网络，端口 8191；官方示例也可 bridge 并只绑定 127.0.0.1',
      defaultPorts: [8191],
      officialDocs: [
        { label: 'FlareSolverr 官方 GitHub README', url: 'https://github.com/FlareSolverr/FlareSolverr' },
      ],
      summary: 'FlareSolverr 只暴露 POST /v1 JSON API，本身没有认证；应仅在内网或本机可达。Jackett 在设置页填写其 API URL，不需要在 MoviePilot 中直接配置。',
      nasObserved: 'NAS 实测容器 flaresolverr 使用 host 网络，端口 8191；挂载独立 config 目录。巡检时容器 exited，未启动或修改。',
      prerequisites: [
        'FlareSolverr 与 Jackett 网络可达；host 网络同机时使用 127.0.0.1:8191。',
        '容器有足够内存运行无头浏览器，官方建议为 /tmp 挂载 tmpfs。',
        '不要把无认证的 8191 端口暴露到公网。',
      ],
      fields: [
        { label: 'API 地址', value: 'http://127.0.0.1:8191/v1', note: 'Jackett 中通常填到根地址 http://127.0.0.1:8191，由 Jackett 拼接 /v1。' },
        { label: 'LOG_LEVEL', value: 'info', note: '排障时可临时设为 debug，完成后恢复。' },
        { label: 'TZ', value: 'Asia/Shanghai', note: '日志时区。' },
        { label: 'PORT / HOST', value: '8191 / 0.0.0.0', note: '官方默认监听 0.0.0.0；无认证服务应通过防火墙或绑定本机地址限制访问。' },
        { label: 'BROWSER_TIMEOUT', value: '40000', note: '慢机器可提高，但 Jackett 的 Max Timeout 也要同步调整。' },
        { label: 'CAPTCHA_SOLVER', value: 'none', note: '官方 README 说明当前 CAPTCHA 自动求解能力有限，不能把它当作必然绕过验证码的方案。' },
        { label: 'tmpfs', value: '/tmp:size=256M,mode=1777', note: '减少浏览器临时文件对宿主存储的写入。' },
      ],
      steps: [
        {
          title: '1. 启动 FlareSolverr',
          detail: '使用官方镜像启动，建议只在内网暴露；若使用 bridge，可绑定 127.0.0.1:8191:8191。host 网络下应通过 HOST 或 NAS 防火墙限制来源。',
          code: 'services:\n  flaresolverr:\n    image: ghcr.io/flaresolverr/flaresolverr:latest\n    container_name: flaresolverr\n    restart: unless-stopped\n    environment:\n      - LOG_LEVEL=info\n      - TZ=Asia/Shanghai\n      - BROWSER_TIMEOUT=40000\n    ports:\n      - "127.0.0.1:8191:8191"\n    tmpfs:\n      - /tmp:size=256M,mode=1777',
        },
        {
          title: '2. 只读测试 API',
          detail: '在 NAS 本机执行一次 request.get 测试；该请求只访问指定网页并返回挑战结果，不修改媒体数据。',
          code: 'curl -L -X POST "http://127.0.0.1:8191/v1" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"cmd":"request.get","url":"https://www.google.com","maxTimeout":60000}\'',
        },
        {
          title: '3. 接入 Jackett',
          detail: '在 Jackett 设置中填写 FlareSolverr API URL，保存后对受 Cloudflare 保护的索引器执行 Test。',
        },
        {
          title: '4. 观察资源与日志',
          detail: '若频繁超时，先检查 NAS 内存、CPU、浏览器内核和网络代理；不要一次性修改所有超时参数。调试日志可能包含访问 URL，分享日志前先脱敏。',
        },
      ],
      mpMappings: [
        { mpField: 'MoviePilot 直接配置', value: '通常不需要', note: 'FlareSolverr 由 Jackett 调用；MP 只配置 Jackett/Torznab。' },
        { mpField: 'Jackett FlareSolverr URL', value: 'http://127.0.0.1:8191', note: '同一 host 网络使用回环；同一 bridge 网络可使用容器名。' },
      ],
      verification: [
        'POST /v1 返回 status=ok 或可识别的挑战结果。',
        'Jackett 能连接 FlareSolverr。',
        '受保护索引器测试不再因 Cloudflare 挑战直接失败。',
        '8191 未暴露公网，日志中没有持续浏览器崩溃。',
      ],
      safety: COMMON_SAFETY,
    },
    {
      id: 'subfinder-pro',
      name: 'SubFinderPro',
      role: '中文字幕扫描、检索、下载、登记、清理与可选 Emby 对接',
      officialImage: 'subfinder-pro:latest（NAS 本地构建镜像）',
      nasObservedImage: 'subfinder-pro:latest',
      network: 'NAS 实测 bridge 网络 subfinder-pro_default，端口 19040',
      defaultPorts: [19040],
      officialDocs: [
        { label: 'MoviePilot 运维栈仓库中的 SubFinderPro Compose', url: 'https://github.com/seven-XINZ/moviepilot-stack' },
      ],
      sourceNote: '未检索到与该 NAS 定制镜像对应的公开官方文档；以下依据 NAS 容器内 README、栈 Compose 和只读巡检结果整理。升级镜像前应重新核对实际版本的 /docs 与 /api/status。',
      summary: 'SubFinderPro 首次访问 Web 面板进入 Setup 向导设置账号密码；媒体目录必须与容器挂载和 settings.json 的 media_dirs 对齐。它会向视频同目录写入字幕，因此首次启用自动下载和清理前应先手动搜索或关闭自动下载。',
      nasObserved: 'NAS 实测容器 subfinder-pro 使用 bridge 网络，绑定 19040:19040；挂载 config 与 /media/movi、/media/tv、/media/links。README 列出 /docs，栈 Compose 健康检查曾使用 /api/health；实际健康路径以镜像版本为准。',
      prerequisites: [
        '已备份 /config/settings.json、subtitles.db 和 recycle 目录。',
        '媒体目录已挂载到容器，且 settings.json 的 media_dirs 使用容器内路径。',
        'Assrt、OpenSubtitles 等字幕源 Token 已准备；SubHD 匿名下载可能受限。',
        '理解自动字幕清理策略：默认闲置 365 天进入回收站、回收站保留 7 天，手动保护和永久保留字幕不受清理影响。',
      ],
      fields: [
        { label: 'Web 面板地址', value: 'http://<NAS_IP>:19040', note: 'NAS 实测绑定 19040。' },
        { label: '配置文件', value: '/config/settings.json', note: '容器内路径；宿主机对应 /vol<存储卷>/1000/docker/<website-engine>/apps/subfinder-pro/config/settings.json。' },
        { label: '字幕数据库', value: '/config/subtitles.db', note: '保存字幕登记、来源、分数、保留状态和内容哈希。' },
        { label: '回收站', value: '/config/recycle/', note: '清理后的自动字幕可在保留期内恢复。' },
        { label: '电影目录', value: '/media/movi', note: 'settings.json 中 kind=movie。' },
        { label: '剧集目录', value: '/media/tv', note: 'settings.json 中 kind=series。' },
        { label: '混链目录', value: '/media/links/movi、/media/links/tv', note: '按实际目录结构配置；不要把宿主机路径写进容器配置。' },
        { label: '面板账号密码', value: '首次访问 Setup 向导设置', secret: true, note: '密码以 PBKDF2 加盐哈希保存；不要把密码哈希或 Token 提交到 Git。' },
        { label: '第三方 API Key', value: 'settings.json 的 api_key 或 SUBFINDER_API_KEY', secret: true, note: '供 MP 插件或外部 HTTP 调用；与面板登录账号不同。' },
        { label: 'Assrt Token', value: 'ASSRT_TOKEN 或 providers.assrt.token', secret: true, note: '主力字幕源，免费账号有频次和配额限制。' },
        { label: 'OpenSubtitles Key', value: 'OPENSUBTITLES_TOKEN 或 providers.opensubtitles.token', secret: true, note: '需要 OpenSubtitles 免费 API Key，UA 需符合其要求。' },
        { label: 'Emby 地址', value: 'http://192.168.3.20:8096', note: '可选对接；用于测试连接和拉取片库条目。' },
        { label: 'Emby API Key', value: 'emby_api_key', secret: true, note: 'SubFinderPro 只做连接测试和片库拉取，字幕仍以视频同目录落盘为主。' },
      ],
      steps: [
        {
          title: '1. 初始化面板账号',
          detail: '启动后打开 http://<NAS_IP>:19040，按 Setup 向导设置管理员用户名和密码。若需要 MP 插件调用，再在系统设置中生成或填写第三方 api_key。',
        },
        {
          title: '2. 配置媒体目录',
          detail: '在“目录扫描/系统设置”中添加容器内目录：/media/movi 标记为电影，/media/tv 标记为剧集，/media/links 下的电影/剧集目录按实际结构添加。保存后先执行只读扫描或手动搜索，不立即开启自动下载。',
          code: 'services:\n  subfinder-pro:\n    image: subfinder-pro:latest\n    container_name: subfinder-pro\n    restart: always\n    ports:\n      - "19040:19040"\n    environment:\n      - TZ=Asia/Shanghai\n      - SUBFINDER_API_KEY=<可选第三方Key>\n      - SUBFINDER_MEDIA_ROOT=/media\n    volumes:\n      - /vol<存储卷>/1000/media:/media\n      - /vol<存储卷>/1000/docker/<website-engine>/apps/subfinder-pro/config:/config',
        },
        {
          title: '3. 配置字幕源凭据',
          detail: '在字幕源设置中启用 Assrt 并填写 Token；需要 OpenSubtitles 时填写 API Key。SubHD 匿名可搜索但下载可能 403，如需登录下载应在 providers.subhd.extra 中配置 Cookie，不要把 Cookie 提交到公开仓库。',
        },
        {
          title: '4. 先手动搜索，再开启自动下载',
          detail: '建议先把 auto_download 保持关闭，使用 /api/search 或面板手动搜索确认候选、语言和落盘命名；确认无误后再开启自动下载。可设置 keep_only_best、max_subtitles_per_video、recent_days 和扫描模式。',
        },
        {
          title: '5. 配置扫描调度与清理策略',
          detail: 'scan_mode 可选 interval、daily、cron 或 off；cron 模式使用五段表达式。清理功能会把闲置自动字幕移入回收站，首次启用前确认 idle_days、recycle_days 和手动保护策略，避免误删仍需保留的字幕。',
        },
        {
          title: '6. 可选对接 Emby',
          detail: '在 SubFinderPro 设置中启用 Emby，填写 http://192.168.3.20:8096 和 Emby API Key，执行连接测试。字幕落到视频同目录后，由 Emby 扫描媒体库识别；该服务不做逐条 Emby 条目级回写。',
        },
        {
          title: '7. 接入 MoviePilot 插件',
          detail: '在 MP 的 SubFinderPro 插件设置中填写 http://127.0.0.1:19040 和相同 API Key。若 MP 与 SubFinderPro 的媒体路径前缀不同，再配置路径映射；NAS 当前挂载路径基本对齐时不要重复改写。',
        },
      ],
      mpMappings: [
        { mpField: 'SubFinderPro 服务地址', value: 'http://127.0.0.1:19040', note: 'MP 为 host 网络且 SubFinderPro 端口发布到宿主机时可用。' },
        { mpField: '第三方 API Key', value: '与 SubFinderPro settings.json 的 api_key 一致', secret: true, note: '面板登录密码不用于 MP 插件 API。' },
        { mpField: '电影路径', value: '/media/movi', note: 'MP、SubFinderPro、Emby 应指向同一物理目录。' },
        { mpField: '剧集路径', value: '/media/tv', note: '混链目录 /media/links/tv 按实际挂载和插件映射配置。' },
        { mpField: 'Emby 联动', value: 'http://192.168.3.20:8096 + Emby Key', note: '可选；用于 SubFinderPro 拉取片库，不替代 Emby 自身扫描。' },
      ],
      verification: [
        '浏览器可打开 SubFinderPro 面板并完成登录。',
        '/api/status 可返回运行状态、扫描目录和字幕源概况。',
        '手动搜索能返回中文字幕候选，且未自动写入文件。',
        '开启自动下载后，字幕以视频同目录、不覆盖同名文件的方式落盘。',
        'Emby 扫描后能识别外挂字幕；回收站和手动保护策略符合预期。',
      ],
      safety: COMMON_SAFETY,
    },
  ];
}

export function getMediaStackGuide(id: string): MediaStackGuide | undefined {
  return getMediaStackGuides().find((guide) => guide.id === id);
}
