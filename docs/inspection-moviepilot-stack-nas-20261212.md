# NAS MoviePilot 栈只读巡检与 fnbox 落地规划

> 巡检时间：2026-12-12 20:25（Asia/Shanghai）
> 巡检主机：`xinz-fnos`，x86_64，Debian 12 / fnOS
> 巡检方式：SSH 只读执行 `docker ps/inspect/compose ls`、`ss`、`curl`、`ls`、`df`、SQLite 只读查询；未启动、停止、写入或修改任何容器和配置。
> 安全说明：本文只记录脱敏后的拓扑和配置；不记录密码、API Key、Token、Cookie 或签名值。

## 1. 巡检结论

1. **MoviePilot 联动栈当前全部处于停止状态**：MP、Emby、qBittorrent、Jackett、FlareSolverr、SubFinderPro 均为 `exited`，因此当前无法做在线 API 深度联动验证。
2. **网络模式与真机拓扑基本正确**：
   - MoviePilot、qBittorrent、Jackett、FlareSolverr 使用 `host` 网络。
   - Emby 使用 bridge 网络 `embyks_default`。
   - SubFinderPro 使用 bridge 网络 `subfinder-pro_default`。
3. **核心媒体路径主链对齐**：
   - MP 与 Emby 挂载整个 `/vol1/1000/media` 到 `/media`。
   - qBittorrent、SubFinderPro 挂载 `movi`、`tv`、`links` 等子目录到 `/media/*`。
   - MP 电影目录为 `/media/movi/` → `/media/links/movi/`，电视剧目录为 `/media/tv/` → `/media/links/tv/`，整理方式为硬链接。
4. **Emby 不能简单按 127.0.0.1 预设**：Emby 是 bridge 网络，MP 实际通过 `http://192.168.3.20:8096` 访问；fnbox 栈预设必须支持 LAN IP 和自定义地址。
5. **qBittorrent 与 Jackett 各有独立下载/黑洞目录**：
   - qB 挂载应用目录下的 `downloads` 到 `/downloads`。
   - Jackett 挂载 `blackhole` 到 `/downloads`。
   - 当前 MP 默认目录指向 `/media/movi`、`/media/tv`，这两个 `/downloads` 更像历史/辅助目录，不能在未确认前删除或判定为错误。
6. **SubFinderPro 健康检查路径是 `/docs`**，不是源仓库脚本中假设的 `/api/health`；fnbox 探活应兼容 `/docs`、`/api/health`、`/health` 和根路径。
7. **fnbox NAS 当前运行 1.3.1**，进程正常，`fnbox` 用户属于 `docker` 组，未来 fnbox 可直接通过 Docker Socket 做只读容器巡检；但 1.3.1 尚未包含 1.4.x 的媒体库模块，`/api/v1/media-library/*` 返回 404。
8. **磁盘容量充足**：`/vol1` 为 3.7T，已用 364G，可用 3.3T，使用率 10%。
9. **端口 3003 已被其他容器占用**：`meirihouyu` 将宿主 `3003` 映射到容器 `3000`；后续可选 one-api 不应默认使用 3003，fnbox 必须做端口冲突检测。
10. **MP 插件日志目录存在且有大量历史日志**，部分启用插件日志为 0 字节，符合 MP V3 插件日志懒创建特征；日志补齐属于后续受控写操作，第一期不自动执行。

## 2. 容器现状

| 服务 | 容器名 | 镜像 | 当前状态 | 网络 | 关键端口/挂载 |
| --- | --- | --- | --- | --- | --- |
| MoviePilot V3 | `moviepilot-v3` | `jxxghp/moviepilot-v3:latest` | exited，退出码 143，RestartCount=0 | host | `/vol1/1000/media:/media`；MP 配置与 core 目录 |
| Emby | `Emby` | `amilys/embyserver:latest` | exited，退出码 0，RestartCount=0 | `embyks_default` | `192.168.3.20:8096->8096`、`192.168.3.20:8920->8920`；`/vol1/1000/media:/media` |
| qBittorrent | `qbittorrent` | `helloz/qbittorrent:latest` | exited，退出码 137，RestartCount=0 | host | `movi/tv/links` 子目录挂载到 `/media/*`；应用 `downloads` 挂载到 `/downloads` |
| Jackett | `jackett` | `lscr.io/linuxserver/jackett:latest` | exited，退出码 0，RestartCount=0 | host | 配置目录与 `blackhole:/downloads` |
| FlareSolverr | `flaresolverr` | `ghcr.io/flaresolverr/flaresolverr:latest` | exited，退出码 143，RestartCount=0 | host | 仅配置目录 |
| SubFinderPro | `subfinder-pro` | `subfinder-pro:latest` | exited，退出码 0，RestartCount=0 | `subfinder-pro_default` | `19040:19040`；`movi/tv/links` 挂载到 `/media/*`；健康检查 `/docs` |

补充：

- 六个容器均无 OOM 标记，`RestartCount=0`，没有证据表明当前处于崩溃重启循环。
- MP 最后停止时间约为 42 小时前，Emby 同期停止；qB、Jackett、FlareSolverr、SubFinderPro 约两周前停止，更像人工或维护性停机，而非持续异常。
- 巡检时相关端口 `3000/3001/8096/8920/18080/9117/8191/19040` 均未监听；`3003` 和 `5244` 由其他运行中容器占用。

## 3. 媒体路径映射

| 宿主路径 | MoviePilot | Emby | qBittorrent | SubFinderPro |
| --- | --- | --- | --- | --- |
| `/vol1/1000/media` | `/media` | `/media` | 未整体挂载 | 未整体挂载 |
| `/vol1/1000/media/movi` | `/media/movi` | `/media/movi` | `/media/movi` | `/media/movi` |
| `/vol1/1000/media/tv` | `/media/tv` | `/media/tv` | `/media/tv` | `/media/tv` |
| `/vol1/1000/media/links` | `/media/links` | `/media/links` | `/media/links` | `/media/links` |
| `/vol1/1000/docker/reference-panel/apps/qBittorrent/downloads` | 未挂载 | 未挂载 | `/downloads` | 未挂载 |
| `/vol1/1000/docker/reference-panel/apps/jackett/blackhole` | 未挂载 | 未挂载 | 未挂载 | 未挂载 |

MP 中脱敏后的目录配置：

- 电影：下载路径 `/media/movi/`，媒体库路径 `/media/links/movi/`，整理方式 `link`，覆盖策略为始终覆盖。
- 电视剧：下载路径 `/media/tv/`，媒体库路径 `/media/links/tv/`，整理方式 `link`。
- SubFinderPro 配置中的媒体目录为 `/media/links/tv`、`/media/links/ss`、`/media/links/movi`；其中 `/media/links/ss` 可通过 `/media/links` 挂载访问。

## 4. MP 现有联动配置（脱敏）

- **下载器**：qBittorrent 已启用并设为默认，地址 `http://127.0.0.1:18080`，用户名 `seven`，密码已脱敏；启用分类、强制恢复关闭、不完整文件扩展名开启。
- **媒体服务器**：Emby 已启用，地址 `http://192.168.3.20:8096`，API Key 已脱敏，播放地址为外部 HTTPS 域名，同步全部媒体库。
- **插件**：`SubFinderPro`、`JackettExtend`、`AutoSubv2`、`LibraryScraper`、`PersonMeta`、`CustomIndexer`、`BtdigDmhy` 等插件处于启用状态。
- **SubFinderPro 服务**：自动下载开启，扫描间隔 360 分钟，扫描模式为 interval，并发 1，优先双语字幕，API Key 已脱敏。

## 5. 对 fnbox 1.5.0 的修正

通用方案中的默认预设需要按真机调整：

1. **服务目录增加**
   - `jackett`：host 网络，默认 `9117`。
   - `flaresolverr`：host 网络，默认 `8191`。
   - `subfinder`：bridge 网络，默认 `19040`，健康检查兼容 `/docs`。
2. **MoviePilot 预设**
   - host 网络，Web `3000`，API `3001`。
   - 健康检查优先 `/api/v1/system/status`，保留 `/api/v1/system/version` 兼容。
3. **qBittorrent 预设**
   - 栈预设端口使用 `18080`，不是通用 LinuxServer 默认 `8080`。
   - 支持用户名/密码登录校验，不能只做匿名版本探活。
4. **Emby 预设**
   - 支持 bridge 网络和 LAN IP，例如 `http://192.168.3.20:8096`。
   - API Key 深度校验使用 `/System/Info/Public` 与 `/Items`。
5. **路径一致性检查**
   - 以 Docker inspect 的真实 Mounts 为准，不只比较用户填写的路径。
   - 重点检查 `/media/movi`、`/media/tv`、`/media/links` 在 MP、qB、SubFinder 中的映射。
   - 对 qB `/downloads` 和 Jackett `/downloads` 标记为“独立辅助目录”，不直接判定为错误。
6. **端口冲突检测**
   - 检测到宿主 `3003` 已被 `meirihouyu` 占用；可选 one-api 不应默认使用 3003。
7. **停机状态表达**
   - 容器 `exited` 时，链路状态应显示“服务已停止/未启动”，不能误报为 HTTP 探测失败或认证失败。
   - 深度认证只在容器运行且端口可访问时执行。

## 6. 分阶段落地规划

### 1.5.0：只读联动链路巡检（建议立即开始）

范围：

1. 新增 `src/domain/media-stack.ts`，实现栈配置、链路聚合、Docker 挂载一致性和深度探活。
2. 扩展 Jackett、FlareSolverr、SubFinderPro 服务类型和 MoviePilot V3 真机预设。
3. 新增：
   - `GET /api/v1/media-library/stack/status`
   - `POST /api/v1/media-library/stack/check`
4. 前端在 `/medialib` 新增“联动链路”Tab：
   - 四条链路状态卡片。
   - 容器、网络、端口、挂载、版本和认证状态。
   - qB/Emby/Jackett/SubFinder/MP 凭据表单与小眼睛。
   - 路径映射表和端口冲突提示。
5. 所有密钥继续加密存储，普通 GET 只返回掩码和 `hasXxx`。
6. 单元、集成、契约测试、OpenAPI、CHANGELOG、README、本地验收文档同步更新。
7. 构建 1.5.0 双架构 FPK，但不自动部署 NAS。

### 1.5.1：现有栈识别与 Compose 编排

范围：

1. fnbox 通过 Docker Socket 识别现有六个容器、镜像、网络、挂载和 Compose 项目标签。
2. 对现有 参考面板 管理目录中的 Compose 只做**只读识别和预览**，不直接覆盖。
3. 若用户选择由 fnbox 管理，先生成 fnbox 数据目录下的独立 Compose 预览；写入既有 参考面板 Compose 必须走备份、黄色 `YES` 计划、审计和读回。
4. 生成模板时保留：
   - MP/qB/Jackett/Flare 的 host 网络。
   - Emby/SubFinder 的 bridge 网络。
   - Emby 绑定 LAN IP 的方式。
   - SubFinder `/docs` 健康检查。
   - MP、qB、SubFinder 的真实媒体挂载。
5. 不从现有 MP `user.db`、`app.env` 或 qB/SubFinder 配置中迁移明文密钥；用户在 fnbox 中重新录入，fnbox 加密保存。

### 1.5.2：受控联动动作与巡检告警

范围：

1. 容器启动/停止复用 fnbox 现有 Docker 操作和确认流程；启动六个停机容器属于写操作，必须由用户确认。
2. MP 入库后触发 Emby 刷新，复用现有媒体服务器扫描计划。
3. MP 插件日志审计先做只读结果展示；补齐空日志文件作为独立黄色计划，执行前记录和备份，不删除日志。
4. 定时巡检优先复用 fnbox 应用内任务和告警能力，不安装宿主 cron/systemd。
5. 告警优先接入飞牛通知和 fnbox 告警中心；Bark/Telegram 作为后续可选适配器。

### 1.6.0：栈清单导出与备份联动

范围：

1. 导出脱敏的 MoviePilot 栈清单：服务、镜像、网络、端口、挂载、路径映射、阈值和非敏感配置。
2. 支持导入清单生成配置和 Compose 预览，但不自动启动。
3. 与 fnbox 现有 restic/backrest 模块联动，备份媒体目录或 fnbox 数据目录。
4. 不直接迁移私有仓 `moviepilot-stack/backup/restore_stack.sh` 的 root 级备份还原；完整 NAS 配置恢复仍可由原脚本、飞牛快照或用户既有备份流程承担。

## 7. 真机深度验收前置条件

当前六个核心容器均已停止，因此 1.5.0 本地开发可使用夹具完成，但 NAS 在线深度验收需要用户明确授权后再启动栈。建议顺序：

1. 先在本地完成 1.5.0 只读巡检和测试。
2. 构建 1.5.0 FPK，经用户确认后部署到 NAS。
3. 用户确认启动范围后，再启动 MP、qB、Emby、Jackett、FlareSolverr、SubFinderPro。
4. 容器启动后执行 fnbox 只读巡检，核对：
   - MP `3000/3001`。
   - qB `18080` 登录。
   - Emby `8096` Key。
   - Jackett `9117` 与 Torznab Caps。
   - FlareSolverr `8191`。
   - SubFinderPro `19040/docs`。
   - 四条链路和 `/media` 路径映射。
5. 任何 Compose 写入、容器重建、插件日志修复、备份还原都单独走确认流程。

## 8. 安全边界

- 本次巡检未读取或导出密钥值；后续 fnbox 也不应直接读取 MP `user.db` 中的明文联动凭据。
- 私有分析仓 `/tmp/moviepilot-stack-analysis` 仅用于本地分析，不提交到 fnbox Git。
- fnbox 不做 root/宿主级操作，不修改 参考面板 数据库和 `/www/sites`，不安装宿主 cron/systemd，不删除用户文件。
- 所有写操作继续遵循：预览 → 确认词 → 审计 → 执行 → 读回。
