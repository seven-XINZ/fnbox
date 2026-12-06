# FnBox 媒体流水线（1.8.0）

下载 → 整理 → 库存 → 播放端。FnBox 只编排与校验，不伪造媒体服务器登录、不直改 MoviePilot SQLite。

## 端口表

| 端口 | 组件 | 口径 |
|---|---|---|
| 8621 | FnBox 服务 | 仅 127.0.0.1，外部经 fnOS 反代 4443 |
| 8005 | 飞牛影视 | Jellyfin 兼容播放端；`/System/Info/Public` 可读 |
| 8096 / 8920 | Emby | HTTP / HTTPS；Jellyfin 同 8096，二者默认互斥 |
| 8080 | qBittorrent WebUI | 保存路径必须等于整理根 |
| 19798 | CloudDrive2 | 仅 fpk 原生版；Docker 版直接 `ECD2DOCKER` |
| 4443 | fnOS 入口 | 禁止把 8005 映射到公网 |

## 路径一致性

- 媒体根标准骨架：`Movies/`、`TV/`、`Music/`、`Downloads/.incomplete`。
- 目录候选唯一来源：`GET /api/paths/candidates`。`source ∈ docker-root | compose-dir | storage-pool | appdata | media-root | settings | manual`。
- 媒体根默认 DockerRoot 同级 `media`；不存在时用可用空间最大的可写候选。
- 选择写入 `settings.paths.byTemplate[tplId]`，数组支持 Movies / TV / Music 分别挂载。
- 与下载目录 `stat -c %d` 不同则警告：qB/MP 硬链接失效，退化为跨盘复制。

## 硬链接与跨盘

同盘同文件系统才允许硬链接。跨盘禁止 `rename` 冒充硬链接：只允许 copy，校验 size 与 mtime 后再删除源。命名修复 API 同样遵守该规则。

## 五类源

| 类型 | 探测 | 失败码 |
|---|---|---|
| local | 目录存在且可读 | ENOTFOUND |
| qb | `/api/v2/app/version`；保存路径必须等于 downloadRoot | ECONNREFUSED / ECROSSFS |
| cd2 | 19798 + `/CloudNAS/CloudDrive/<drive>`；Docker 版拒绝 | ECD2DOCKER |
| alist | `POST /api/fs/list` 200 | ECONNREFUSED |
| strm | 抽样 20 个分类，统计内网/外网占比 | ENOTFOUND |
| webdav | PROPFIND 必须 207 | ECONNREFUSED |

## 刮削与建库

- 建库前锁定 `kind`、成人内容、元数据语言（`zh-CN`），创建后不可修改，二次修改返回 `ELOCKED`。
- TMDB 主、TVDB 主+TMDB 副；无 TMDB Key 降级本地 NFO + warn，不静默跳过。
- 识别纠正先 unlock 再写 NFO，重扫；本地 NFO/图片优先；字幕 `zh-CN > zh-TW > en`，同名 `*.zh.srt / *.chi.ass`。
- 并发 ≤3；429/5xx 退避 3 次。

## 刷新三腿

1. 整理完成事件（webhook）触发 `/Library/Refresh` 或 `/emby/Library/Refresh`。
2. 30 分钟兜底刷新（可关）。
3. 手动刷新 + 审计。

同一 `libraryId` 60 秒内只刷一次；失败重试 2 次。8005 无 Jellyfin API 时碰 mtime 并标记「依赖实时监控」，不假装成功；8005 无建库能力时只生成清单 + 深链。

## 飞翔影视（8005）

飞牛影视是播放端，不能替代媒体库存。选它做 primary 只能按文件名查重；MoviePilot 填 `http://127.0.0.1:8005`，凭据用 `credentialRef`，不落明文，走官方 UI/API，改完回读 diff 为空。前置授权由 FnBox 代办，不代填账号密码。

## strm 外网三种方案

1. 反向代理到内网（保持鉴权，不暴露 8005）。
2. 组网（Tailscale/WireGuard 等）后走内网地址。
3. 代理层重写 URL。

禁止建议把 8005 直接映射公网。

## 镜像三档

- `official`：默认推荐，跟随模板官方镜像升级。
- `community`：`communityImages` 至少 1 个才启用；为空显示「仅官方」并置灰，但 custom 永不隐藏。
- `custom`：永远存在；必须 `repo:tag` 或完整 `@sha256`，缺 tag 不补 latest；提交前 `docker manifest inspect`，失败 `415 EIMAGEINVALID`；免责服务端二次校验，未勾 `403 EIMAGE_CONSENT`。
- 升级：official 跟官方，community 跟清单，custom 只提示不自动升。`deploy.json` 记 `{image,imageSource,customNote}`。
