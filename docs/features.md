# 能力矩阵与设计取舍

## 页面 × 接口

| 页面模块 | 主要接口 | 采样 / 刷新 | 降级策略 |
| --- | --- | --- | --- |
| dashboard | `/api/dashboard` `/api/history` `/api/checkup` `/api/alerts` `/api/fnos/status` | 3s | fnOS 未连接显示「未配置」 |
| monitor | `/api/metrics` `/api/processes` `/api/monitor/io` | 3s | 无磁盘统计时提示虚拟化限制 |
| storage | `/api/storage` `/api/storage/smart` `/api/storage/pools` `/api/storage/trim` | 手动 + 30s | 无 smartctl / fstrim 时说明 |
| docker | `/api/docker` `/images` `/networks` `/volumes` `/prune` `/:id/action` | 6s | 无 Docker 守护进程时整页说明 |
| apps | `/api/apps` `/api/apps/catalog` `/api/apps/deploy` `/:id/compose` | 3s | 端口预检失败给出具体端口 |
| files | `/api/files` `/read` `/write` `/mkdir` `/rename` `/move` `/delete` `/upload` `/download` `/search` `/du` | 手动 | 越界 403；非文本 415 |
| users | `/api/users` `/api/users/current` `/:name/password` | 手动 | 无原生接口时读 `/etc/passwd`（只读） |
| network | `/api/network` `/traffic` `/ping` `/speedtest` | 4s | ping 无权限时显示原始错误 |
| logs | `/api/logs/sources` `/api/logs` `/api/logs/stream` `/api/logs/clear` | SSE 1.5s | 系统日志不可读时给出原因 |
| tasks | `/api/tasks` `/:id` `/:id/run` | 6s | cron 非法表达式拒绝保存 |
| backups | `/api/backups` `/:id/run` `/:id/log` | 5s | 无 rsync 时提示安装 |
| alerts | `/api/alerts` `/rules` `/read` `/clear` `/test` | 15s | Webhook 失败不影响本地事件 |
| ops | `/api/ops/sites` `/site-sources` `/site-presets` `/sites/preview` `/sites/mkdir` `/sites/health` `/report` `/certs` `/databases` `/runtimes` `/templates` `/security` | 手动 | 外部 OpenResty / 1Panel 只读；Docker 不可用时显示原因 |
| settings | `/api/settings` `/roots` `/export` `/audit` `/api/auth/password` `/api/fnos/*` | 手动 | 系统授权目录优先于手工设置 |

## 与参考项目的关系

| 项目 | 定位 | 本项目如何处理 |
| --- | --- | --- |
| `shuaishuai-nas`（MIT） | 跑在 fnOS 上的零依赖 Web 运维工具箱，8 个页面 | 仅参考 fpk 目录结构、manifest 字段、cmd 生命周期约定与打包思路；代码、界面、数据模型全部重写，功能扩展到 13 个页面 |
| 登录与角色（本次新增） | fnOS 管理员账号登录 / 本机密码兜底 / 普通用户只读，写操作服务端二次校验 |
| `fnos-nas-mcp`（Python） | 通过 fnOS 私有 WebSocket 暴露给 AI 的 MCP 连接器 | 只借鉴协议细节（握手、加密登录、HMAC、reqid），用纯 Node 重写为 `lib/fnosws.js`，作为「原生 fnOS 接口」能力内置 |

## 设计原则

1. **非 root 优先**：所有功能都在包用户权限内完成；防火墙只做检测、推荐和命令说明，不静默改系统规则；需要 root 的变更由用户在 SSH 中确认执行。
2. **降级优于报错**：能力探测（`caps.js`，15s 缓存）决定页面展示；缺失时说明「为什么不可用、怎么装」，页面不崩。
3. **路径沙箱是硬约束**：所有文件操作先 `resolveInside()`；授权目录按 `SS_ROOTS` > `paths.env` > 设置 > 自动探测的优先级解析，环境变量永远优先（尊重 fnOS 的应用设置）。
4. **零依赖**：无双周依赖膨胀、无供应链风险，`node_modules` 为空；打包体积只取决于源码与图标。
5. **默认本地**：无遥测、无外部请求（仅用户主动触发的测速会访问 Cloudflare 样本；Webhook 由用户自行配置）。
6. **桌面网关友好**：同时监听多个 unix socket 与 TCP 兜底；HTML 注入 `<base>`，前端所有请求走 `FB.url()`，前缀切换不需要改代码。

## 已知限制

- 进程结束、SMART、docker 组操作受运行身份限制，非 root 时可能 EPERM。
- 带宽测速依赖外网可达；离线环境会失败并提示。
- fnOS 私有 WebSocket 协议随系统版本可能变化，连接失败时只影响原生数据页。
- 前端未做移动端深度适配，窄屏为单列布局，复杂表格可横向滚动。

## 后续规划

- 通知渠道扩展：邮件、企业微信、Telegram、Bark。
- 文件管理增强：批量选择、压缩/解压、分享链接、回收站。
- 任务编排：任务依赖、失败重试、并发上限。
- fnOS 原生能力扩展：相册索引、下载器任务、系统更新检查（只读提示）。
- 多用户视图：按 fnOS 用户区分只读 / 管理权限。
