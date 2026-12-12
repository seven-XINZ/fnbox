# MoviePilot Stack 联动方案（fnbox 1.5.0 候选）

> 分析对象：`https://github.com/seven-XINZ/moviepilot-stack`
> 配套公开安装仓：`https://github.com/seven-XINZ/moviepilot-v3-stack`
> 分析时间：2026-12-12
> 结论性质：方案设计，尚未修改 fnbox 代码，也未连接 NAS 执行写操作。

## 1. 总体结论

`moviepilot-stack` 不是单纯的 Docker Compose 集合，而是一套围绕 MoviePilot V3 的**链路巡检、部署参考、配置备份与还原工具集**。它最有价值的部分是：

1. 明确了 `订阅 → 下载 → 入库 → 媒体库/字幕` 四条联动链。
2. 用真实 API 检查替代“容器 Up 即健康”的表面判断。
3. 沉淀了 host 网络、共享媒体根、路径映射、插件日志懒创建、host 网络孤儿进程等真机坑。
4. 提供了按组件备份、SHA256 校验、还原前备份和还原后巡检的脚本范式。

fnbox 不应直接把这套 root/shell 脚本搬进应用，而应把其中的**巡检模型、链路模型、Compose 模板和安全确认流程**吸收到现有“联动媒体库”模块中。建议分四期落地：

1. **1.5.0：只读联动链路巡检**，先把四条链和真实 API 状态做进 fnbox。
2. **1.5.1：MoviePilot V3 栈 Compose 编排**，复用现有预览、确认词、审计和备份链路。
3. **1.5.2：联动动作、定时巡检与告警**，包括 Emby 刷新、插件日志审计/修复计划、通知。
4. **1.6.0：栈清单导出/导入与备份联动**，只做 fnbox 应用层可安全承担的部分，不直接接管 root 备份脚本。

## 2. 源仓库分析

### 2.1 仓库定位

私有仓 `moviepilot-stack` 包含：

- `compose/`：MP、Emby、qBittorrent、Jackett、FlareSolverr、SubFinderPro 的参考编排。
- `config/stack.yaml`：服务清单、端口、链路、阈值。
- `scripts/mp_stack_check.sh`：容器、端口、HTTP、重启次数、磁盘、MP 错误日志等表面巡检。
- `scripts/mp_deps_check.py`：qB 登录、Emby Key、Jackett Caps、FlareSolverr、SubFinder、共享挂载等深度检查。
- `scripts/audit_plugin_logs.py`：审计 MP V3 插件日志文件缺失。
- `backup/`：按组件打包配置、manifest、容器 inspect、Compose 和 secrets。
- `systemd/` 与 `scripts/install_cron.sh`：定时巡检和 Bark/Telegram 通知。
- `backups/latest/`：2026-12-12 03:30 的真机快照；manifest 显示当时 MP、qB、Jackett、SubFinder 容器状态为 `exited`，该状态不代表当前 NAS 实时状态。

公开仓 `moviepilot-v3-stack` 提供交互式安装脚本、合并 Compose、`.env` 生成、`LINKAGE.md` 和同名巡检脚本，适合作为 fnbox 生成 Compose 模板和手动联动说明的参考。

### 2.2 真机拓扑

| 服务 | 容器名 | 网络 | 端口 | 关键作用 |
| --- | --- | --- | --- | --- |
| MoviePilot V3 | `moviepilot-v3` | host | `3000` Web / `3001` API | 订阅、刮削、整理、通知中枢 |
| Emby | `Emby` | bridge | `8096` / `8920` | 媒体服务器，入库后刷新 |
| qBittorrent | `qbittorrent` | host | `18080` | 下载器 |
| Jackett | `jackett` | host | `9117` | 索引器聚合 |
| FlareSolverr | `flaresolverr` | host | `8191` | 辅助 Jackett 处理 Cloudflare |
| SubFinderPro | `subfinder-pro` | bridge | `19040` | 字幕检索与落盘 |

间接依赖包括 one-api `3003`、IYUUPlus `8780`、bncr/napcat `9099`、openlist `5244`、x-ui/v2raya 代理等。它们适合作为“可选发现项”，不应在第一期强制纳入主链路。

### 2.3 四条联动链

| 链路 | 参与服务 | 断链典型症状 |
| --- | --- | --- |
| 订阅 → 下载 | MP → Jackett → FlareSolverr → qB | 搜不到种子、CF 站点失败、任务无法交给下载器 |
| 下载 → 入库 | qB → MP | qB 已完成但 MP 找不到文件，通常是路径映射不一致 |
| 入库 → 媒体库 | MP → Emby | 文件已进入媒体目录，但 Emby 不显示或不刷新 |
| 入库 → 字幕 | MP → SubFinderPro | 字幕服务在线，但字幕没有落到视频同目录 |

### 2.4 巡检分层

源仓库的检查可以分为三层：

1. **容器表面层**
   - 容器是否存在、运行中、健康。
   - `RestartCount` 是否超过阈值。
   - 端口是否监听。
   - HTTP 状态码是否符合预期。
   - 媒体盘使用率和 MP 错误日志。

2. **接口联动层**
   - qB：登录、版本、传输信息。
   - Emby：匿名公共信息、API Key 调用 `/Items`。
   - Jackett：Dashboard、Torznab Caps。
   - FlareSolverr：根路径或服务可用性。
   - SubFinderPro：`/api/health`、`/health`、`/`，401 可表示服务在线但需要 Key。

3. **路径与挂载层**
   - MP、Emby、qB、SubFinder 是否挂载同一物理媒体根。
   - 容器内目标路径是否统一为 `/media`。
   - qB 下载目录、MP 下载路径、SubFinder 字幕路径之间是否存在前缀映射。
   - 下载目录与媒体库是否同卷，决定硬链接还是复制。

### 2.5 已沉淀的关键坑

- **MP 必须使用 host 网络**：否则 MP 内 `127.0.0.1:18080`、`127.0.0.1:9117` 等地址会指向 MP 容器自身。
- **媒体根必须共享**：MP `/media`、Emby `/media`、qB `/media/*`、SubFinder `/media` 应映射到同一物理目录。
- **路径前缀必须可还原**：qB 落盘路径、MP 整理路径、SubFinder local/remote 前缀不一致时会出现“文件存在但服务看不见”。
- **MP V3 插件日志懒创建**：插件未写过日志时 `/config/logs/plugins/<instance_id>.log` 不存在，前端可能误报“日志连接失败”。
- **host 网络容器可能留下孤儿进程**：`docker rm -f` 或 dockerd 重启后，旧 shim/进程可能继续占用端口。
- **重启计数不会因自动拉起归零**：`RestartCount` 连续增长是可靠异常信号。
- **Jackett `/UI/Dashboard` 返回 302 属正常**：巡检应接受 `200/302`。
- **私有备份仓含敏感快照**：`backups/latest/` 与 `secrets.env` 不得复制进 fnbox 公开 Git 或测试夹具。

## 3. 与 fnbox 1.4.2 现状对照

### 3.1 已具备的基础

fnbox 1.4.2 的“联动媒体库”已经有：

- 11 类媒体服务目录，包含 MoviePilot、qBittorrent、Emby、Sonarr、Radarr、Prowlarr 等。
- 媒体配置加密落盘、普通 GET 掩码、管理员小眼睛 reveal、CSRF 和审计。
- Docker 容器、端口、挂载、媒体目录、硬件转码设备的只读快照。
- 下载目录/媒体库同卷硬链接条件检查。
- 有界媒体文件扫描。
- Compose 预览、目录创建、Compose 写入、硬链接/复制计划、Compose 启动、Emby/Jellyfin/Plex 刷新。
- 计划过期、乐观锁、`YES/APPLY` 确认词、审计和变更账本。
- OpenAPI、单元/集成/契约测试、前端页面和双架构 FPK 构建。

### 3.2 主要缺口

| 能力 | fnbox 现状 | moviepilot-stack 参考能力 | 差距 |
| --- | --- | --- | --- |
| 服务目录 | 有 MP/qB/Emby，但无 Jackett、FlareSolverr、SubFinderPro | 六类核心服务和可选依赖 | 需要扩展服务模型 |
| 网络模式 | Compose 预览偏通用 bridge/端口模型 | MP/qB/Jackett/Flare 为 host，Emby/SubFinder 为 bridge | 需要 `networkMode` 与 host 网络模板 |
| 端口模型 | MP 默认 3000，qB 默认 8080 | MP `3000/3001`，qB 真机 `18080` | 需要栈预设和双端口模型 |
| 深度认证 | 主要是 API Key 掩码与探活 | qB 用户名密码、Emby Key、Jackett Key、SubFinder Key | 需要多类型密钥和登录校验 |
| 链路视图 | 有服务状态和静态检查 | 四条联动链聚合状态 | 需要链路引擎和链级结论 |
| 挂载一致性 | 检查容器挂载和目录存在性 | 比对多容器同一物理媒体根与容器内路径 | 需要路径映射和一致性规则 |
| MP 插件日志 | 无 | SQLite 插件实例与日志文件审计/补齐 | 可作为后续受控写操作 |
| 定时巡检 | 有任务/告警等基础模块，但媒体栈未接入 | cron/systemd + Bark/Telegram | 应复用 fnbox 应用内能力，不装宿主 cron |
| 备份恢复 | 有媒体 Compose 备份和 restic/backrest 模块 | 按组件配置归档、SHA256、还原前备份 | 可做栈清单导出和现有备份联动，不直接搬 root 脚本 |

### 3.3 必须修正的现有预设

- MoviePilot 健康检查应优先使用 `http://127.0.0.1:3001/api/v1/system/status`，当前通用探活中的 `/api/v1/system/version` 需在真机验证后保留为兼容路径。
- qBittorrent 通用默认端口 `8080` 与 MoviePilot 栈真机端口 `18080` 不同；栈预设应使用 `18080`，但保留用户自定义。
- 私有仓真机 Emby 镜像为 `amilys/embyserver:latest`，公开模板和 fnbox 当前默认多为官方 `emby/embyserver`；栈预设不能强制单一镜像，应允许官方/第三方候选。
- 私有仓 qB 真机镜像为 `helloz/qbittorrent:latest`，公开模板使用 `linuxserver/qbittorrent:latest`；fnbox 1.4.2 已支持镜像候选，栈预设应复用该能力而不是写死。

## 4. 联动方案总原则

### 4.1 边界

- 只做飞牛应用层和 fnbox 数据目录内的能力，不做 root/宿主级操作。
- 不安装宿主 cron/systemd，不修改宿主 iptables、nginx、Docker daemon 或 1Panel 数据库。
- 不直接执行私有仓中的 root 备份/还原脚本；这些脚本仅作为流程参考。
- 不把 `moviepilot-stack` 的 `backups/latest/`、`.env`、`secrets.env` 或真机配置复制进 fnbox Git。
- 所有写操作继续遵循：预览 → 确认词 → 审计 → 执行 → 读回。
- OpenAPI 只增不改，不新增运行时依赖，不删除现有 `data-page`、路由名和 API 字段。

### 4.2 定位

fnbox 应成为 MoviePilot 栈的**可视化巡检、配置生成和受控编排层**；`moviepilot-stack` 仍可作为用户在 NAS 上的独立运维脚本和私有备份仓。两者关系是：

- fnbox：应用内状态、链路诊断、密钥管理、Compose 预览、计划执行、审计和告警。
- 原脚本仓：root 级备份、宿主 cron/systemd、离线恢复和用户自行维护的高级运维。
- 飞牛原生能力：应用中心、文件、存储、Docker、通知和快照继续由 fnOS 提供。

## 5. 目标数据模型

建议新增 `src/domain/media-stack.ts`，避免继续把所有栈逻辑堆进 `media-library.ts`。

### 5.1 栈配置扩展

在现有 `MediaLibraryConfig` 上增量增加：

```ts
type MediaStackProfile = 'moviepilot-v3' | 'custom';

interface MediaStackConfig {
  profile: MediaStackProfile;
  mediaRoot: string;                 // 宿主物理媒体根，例如 /vol1/1000/media
  containerMediaPath: string;        // 容器内统一路径，默认 /media
  networkMode: 'host' | 'bridge' | 'auto';
  restartPolicy: 'unless-stopped' | 'always' | 'on-failure' | 'no';
  thresholds: {
    restartWarn: number;
    diskWarnPercent: number;
    mpErrorWindowMinutes: number;
  };
}
```

服务配置从单一 `apiKeySealed` 扩展为多凭据模型：

```ts
interface MediaStackServiceConfig {
  kind: 'moviepilot' | 'emby' | 'qbittorrent' | 'jackett' | 'flaresolverr' | 'subfinder';
  enabled: boolean;
  containerName: string;
  image: string;
  networkMode: 'host' | 'bridge';
  hostPort: number;
  apiPort?: number;                  // MP 3001
  containerPort: number;
  baseUrl: string;
  username?: string;
  passwordSealed?: string;
  apiKeySealed?: string;
  tokenSealed?: string;
  mediaMount?: string;
  pathMappings?: Array<{ hostPath: string; containerPath: string }>;
  required: boolean;
  dependsOn?: string[];
}
```

兼容策略：

- 现有 `services.jellyfin`、`services.emby`、`services.qbittorrent` 等字段保留。
- 新栈配置可作为 `stack` 字段和新增服务类型存在；旧配置读取时补默认值。
- 普通 GET 永远不返回明文密码/Key/Token，只返回 `hasPassword`、`hasApiKey`、`hasToken` 和掩码。
- 小眼睛复用 1.4.1 的管理员 reveal + CSRF + 审计模式，可泛化为按 `secretKind` 解密。

### 5.2 链路结果模型

```ts
interface MediaStackChainCheck {
  id: string;
  service: string;
  check: string;
  level: 'ok' | 'warn' | 'bad' | 'unknown';
  title: string;
  detail: string;
  evidence?: Record<string, unknown>;
  checkedAt: string;
}

interface MediaStackChain {
  id: 'subscription-download' | 'download-import' | 'import-library' | 'import-subtitle';
  name: string;
  steps: string[];
  status: 'ok' | 'warn' | 'bad' | 'unknown';
  summary: string;
  checks: MediaStackChainCheck[];
}

interface MediaStackSnapshot {
  generatedAt: string;
  profile: MediaStackProfile;
  dockerAvailable: boolean;
  chains: MediaStackChain[];
  services: MediaStackServiceStatus[];
  mounts: MediaStackMountConsistency[];
  thresholds: MediaStackThresholdStatus[];
  manualActions: MediaStackManualAction[];
}
```

### 5.3 链路判定规则

- `ok`：必需服务在线、认证通过、关键挂载和路径映射一致。
- `warn`：可选服务缺失、凭据未配置、重启次数超阈值、Jackett 302 等非致命异常。
- `bad`：核心服务不可达、认证失败、共享媒体根缺失、host/bridge 网络与预设冲突、关键路径映射不一致。
- `unknown`：Docker 不可用、HTTP 探测异常或证据不足，不能伪造健康结论。

## 6. 巡检引擎设计

### 6.1 容器表面检查

复用现有 Docker 客户端和 `docker.containers()`、`docker.inspect()` 能力：

- 容器是否存在、运行中、健康状态。
- `RestartCount` 与阈值比较。
- 镜像、网络模式、端口绑定、挂载、Compose 项目标签。
- host 网络服务是否错误配置为 bridge，或 bridge 服务是否错误使用 host。
- 端口冲突和预期端口未监听。

### 6.2 深度 API 检查

使用 Node 原生 `fetch`，不新增依赖：

- **MoviePilot**
  - `GET http://127.0.0.1:3000/` 检查 Web。
  - `GET http://127.0.0.1:3001/api/v1/system/status` 检查 API。
  - 配置 Token 后再做只读状态接口验证；Token 鉴权头需按真机 MP V3 实际实现适配。
- **qBittorrent**
  - `POST /api/v2/auth/login`，使用 Cookie Jar。
  - `GET /api/v2/app/version`。
  - `GET /api/v2/transfer/info`。
  - 可选只读 `GET /api/v2/torrents/info`，用于确认登录后可读取任务。
- **Emby**
  - `GET /System/Info/Public`。
  - `GET /Items?Recursive=false&Limit=1&api_key=...` 验证 Key。
- **Jackett**
  - `GET /UI/Dashboard`，接受 `200/302`。
  - `GET /api/v2.0/indexers/all/results/torznab/api?apikey=...&t=caps`。
- **FlareSolverr**
  - 根路径或只读健康探测；实际 `POST /v1` 属于查询动作，第一期可不调用。
- **SubFinderPro**
  - 依次尝试 `/api/health`、`/health`、`/`。
  - `401` 可判定服务在线但需要 Key，不应直接判为宕机。

### 6.3 挂载与路径一致性

通过 Docker inspect 的 `Mounts` 与 fnbox 允许的 `/vol` 路径做比对：

1. 找到 MP、Emby、qB、SubFinder 的媒体挂载。
2. 比较 `Source` 是否指向同一物理媒体根或其子目录。
3. 比较 `Destination` 是否为 `/media` 或 `/media/*`。
4. 对 qB 额外检查 `/downloads` 与媒体根下载子目录的关系。
5. 对 MP/qB/SubFinder 的路径映射做前缀归一化：
   - 去掉末尾 `/`。
   - 统一 `/media` 与 `/vol1/1000/media` 的映射方向。
   - 输出“容器路径 → 宿主路径”的可读表格。
6. 若 fnbox 无法读取 Docker 挂载，则降级为用户配置路径检查，并明确提示“未获得容器挂载证据”。

### 6.4 日志与插件审计

第一期只做只读展示和手动指引：

- MP 容器日志中最近 ERROR 计数可作为可选检查，但需通过现有 Docker 日志能力读取，不执行宿主 `grep`。
- MP V3 插件日志审计需要读取容器内 `/config/user.db` 和 `/config/logs/plugins`。这属于容器内执行/文件读取，应放到 1.5.2，并设计为：
  - 只读审计计划：`media.stack.plugin-logs.audit`。
  - 修复计划：`media.stack.plugin-logs.ensure`，黄色动作，要求 `YES`，执行前备份/记录，只补齐缺失空文件，不删除日志。
- 不把 `audit_plugin_logs.py --fix` 直接作为无确认脚本执行。

## 7. API 与前端设计

### 7.1 新增 API

第一期建议新增：

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/api/v1/media-library/stack/status` | 返回栈快照、链路、服务、挂载和手动建议 |
| POST | `/api/v1/media-library/stack/check` | 触发一次只读深度巡检并保存最新快照 |
| GET | `/api/v1/media-library/stack/history` | 返回有界历史巡检记录，可选 |

复用现有接口：

- `GET/PUT /api/v1/media-library/config`：保存栈配置和加密凭据。
- `POST /api/v1/media-library/config/reveal`：查看已保存密钥。
- `POST /api/v1/media-library/compose/preview`：生成栈 Compose 预览。
- `POST /api/v1/media-library/plans` 与 `/plans/:id/apply`：执行受控写动作。

所有 POST 继续要求管理员 Session 与 `x-fnbox-csrf`；GET 继续走管理员鉴权。

### 7.2 前端页面

在现有 `/medialib` 页面新增“联动链路”Tab，位置建议在“联动总览”之后：

1. **栈总览卡片**
   - 栈预设：MoviePilot V3 实测栈 / 自定义。
   - 核心服务在线数、告警数、致命数、最近巡检时间。
   - Docker 能力是否可用。

2. **四条链路卡片**
   - 订阅 → 下载。
   - 下载 → 入库。
   - 入库 → 媒体库。
   - 入库 → 字幕。
   - 每条链展示步骤节点、状态、摘要和可展开证据。

3. **服务与凭据表**
   - 容器名、镜像、网络模式、端口、状态、版本、认证状态。
   - qB 用户名/密码、Emby/Jackett/SubFinder/MP Token 均使用密码框和小眼睛。
   - 未配置凭据时显示“跳过深度认证”，不伪造成功。

4. **路径一致性面板**
   - 宿主路径、容器路径、挂载来源、是否共享媒体根。
   - 跨卷、路径前缀不一致、缺少 `/media` 挂载等问题高亮。

5. **Compose 预览与联动说明**
   - 复用现有 Compose 预览弹窗。
   - 预览结果增加 `manualSteps`，展示 MP 内需要手动填写的 qB、Emby、Jackett、FlareSolverr、SubFinder 地址。
   - 对 host 网络、端口冲突、共享媒体根、PUID/PGID 不一致给出警告。

6. **手动处理建议**
   - host 网络孤儿进程、宿主 cron/systemd、root 备份还原等不适合 fnbox 执行的事项，只展示原因和人工处理入口，不提供自动 root 写操作。

## 8. 分阶段实施计划

### 1.5.0：只读联动链路巡检（建议优先）

范围：

1. 新增 `media-stack.ts` 与栈配置类型。
2. 扩展 Jackett、FlareSolverr、SubFinderPro 服务目录和 MoviePilot 栈预设。
3. 实现四条链路聚合、容器表面检查、HTTP/API 探活、挂载一致性检查。
4. 新增 `/stack/status` 与 `/stack/check`。
5. 前端新增“联动链路”Tab 和凭据表单。
6. 增加单元、集成、契约测试、OpenAPI、CHANGELOG、README 和本地验收文档。
7. 构建 1.5.0 双架构 FPK，但不部署 NAS。

验收标准：

- 无 Docker 时页面降级为“仅 HTTP/配置检查”，不崩溃。
- 未配置密钥时深度认证显示跳过，不返回假成功。
- 普通配置接口不返回明文密钥。
- 四条链路状态可由单元测试构造的服务结果覆盖。
- 完整 `npm test`、UI 体检、`npm run fpk` 全绿。

### 1.5.1：MoviePilot V3 栈 Compose 编排

范围：

1. 扩展 Compose 生成器支持 `network_mode: host`、`apiPort`、健康检查、`stop_grace_period`、日志轮转和依赖顺序。
2. 支持 MP + qB + Jackett + FlareSolverr + Emby + SubFinder 的组件选择。
3. 生成共享媒体根、`/media`、下载目录、配置目录和 PUID/PGID 环境变量。
4. Compose 预览中明确 host 网络服务不能同时声明 `ports`。
5. 写入 Compose 继续走黄色 `YES` 计划，启动继续走红色 `APPLY` 计划。
6. 生成 MP 内手动联动清单，但不直接写 MP 内部数据库。

### 1.5.2：联动动作、定时巡检与告警

范围：

1. MP 入库后触发 Emby 刷新，复用现有 `media.server.scan` 计划。
2. qB/MP 下载完成链路状态展示和异常告警。
3. MP 插件日志只读审计与受控补齐计划。
4. 复用 fnbox 现有任务/告警能力做应用内定时巡检；若没有合适调度器，先提供手动巡检和历史快照，不安装宿主 cron。
5. 告警通道优先复用飞牛通知和 fnbox 告警中心；Bark/Telegram 可作为后续可选通知适配器。

### 1.6.0：栈清单导出/导入与备份联动

范围：

1. 导出 fnbox 管理的栈清单：服务、镜像、端口、网络、挂载、路径映射、阈值和脱敏配置。
2. 导入栈清单时只生成配置和预览，不自动启动。
3. 与现有 restic/backrest 模块联动，把媒体目录或 fnbox 数据目录纳入既有备份计划。
4. 不直接迁移私有仓 root 备份脚本；完整 NAS 配置还原仍建议使用原 `moviepilot-stack/backup/restore_stack.sh`、飞牛快照或用户自行维护的备份。

## 9. 测试策略

### 单元测试

- 四条链路在 `ok/warn/bad/unknown` 下的聚合结果。
- qB 登录响应解析、Emby 401、Jackett Caps、SubFinder 401 在线判定。
- Docker 挂载来源与容器目标路径一致性。
- `/vol1/1000/media` 与 `/media` 路径映射归一化。
- host/bridge 网络预设和端口冲突规则。
- 栈配置保存时密钥加密、公开视图脱敏。
- Compose 生成器对 host 网络、依赖顺序、健康检查和卷映射的输出。

### 集成测试

- 管理员可读取 `/stack/status`。
- 未认证请求被拒绝。
- `POST /stack/check` 缺少 CSRF 返回 403。
- 巡检结果不包含密码、Key 或 Token 明文。
- 保存 Jackett/SubFinder/qB 凭据后可在状态中看到 `hasXxx`。

### 契约测试

- OpenAPI 新增 schema/path。
- 前端 API 包含 `fetchMediaStackStatus`、`checkMediaStack` 等方法。
- `MediaLibraryPage.vue` 包含“联动链路”Tab 和链路卡片锚点。
- 不重新引入动态占位路由覆盖 `/medialib`。

### 真机验收（需单独授权）

- 只读 SSH/Docker 盘点当前 NAS 容器、镜像、网络、挂载和端口。
- 对 MP `3000/3001`、qB `18080`、Emby `8096`、Jackett `9117`、Flare `8191`、SubFinder `19040` 做只读探测。
- 验证 MP V3 实际健康接口和鉴权方式。
- 不执行 Compose 写入、容器启动、插件日志修复或备份还原，除非用户另行确认。

## 10. 主要风险与处理

1. **真机状态与仓库快照不一致**
   - 仓库快照是 2026-12-12 03:30 的历史状态；实现前必须以 NAS 实时 Docker/HTTP 只读结果为准。

2. **MP V3 API 鉴权和接口可能变化**
   - 第一期只把无鉴权状态接口作为稳定探测，Token 深度接口在真机验证后启用。

3. **qB/Jackett/SubFinder 认证机制不同**
   - qB 使用 Cookie 登录，Jackett/Emby/SubFinder 多使用 API Key；不能用同一套请求头硬套。

4. **host 网络与 bridge 网络混用容易误判**
   - 栈预设必须显式记录 `networkMode`，不能只根据端口推断。

5. **路径映射是断链高发点**
   - 巡检结果必须展示“宿主路径 → 容器路径”，不能只显示目录存在。

6. **root 备份/还原超出 fnbox 边界**
   - 不直接迁移 root 脚本；fnbox 只做应用层清单、Compose、审计和既有备份模块联动。

7. **私有仓可能含敏感信息**
   - 分析克隆仅放在 `/tmp`，不提交到 fnbox；实现测试使用假数据和本地夹具。

## 11. 建议的下一步

直接进入 **1.5.0 只读联动链路巡检**：

1. 先在 fnbox 中新增 `media-stack.ts` 和栈快照 API。
2. 扩展前端“联动链路”Tab。
3. 用单元/集成/契约测试锁定链路判定和脱敏行为。
4. 本地浏览器验收后构建 1.5.0 FPK。
5. 经用户授权后再连接 NAS 做只读真机盘点；任何 Compose 写入、容器启动或备份还原都单独走确认流程。
