# 能力矩阵与设计取舍

## 页面 × 接口

| 页面模块 | 主要接口 | 采样 / 刷新 | 降级策略 |
| --- | --- | --- | --- |
| dashboard | `/api/dashboard` `/api/history` `/api/checkup` `/api/weather` `/api/ops/report` `/api/backups` `/api/alerts` `/api/fnos/status` | 3s | fnOS 未连接显示「未配置」；天气未配置不请求上游 |
| monitor | `/api/metrics` `/api/processes` `/api/monitor/io` | 3s | 无磁盘统计时提示虚拟化限制 |
| storage | `/api/storage` `/api/storage/smart` `/api/storage/pools` `/api/storage/trim` | 手动 + 30s | 无 smartctl / fstrim 时说明 |
| docker | `/api/docker` `/images` `/networks` `/volumes` `/prune` `/:id/action` | 6s | 无 Docker 守护进程时整页说明 |
| apps | `/api/apps` `/api/apps/catalog` `/api/apps/deploy/preview` `/api/apps/deploy` `/:id/compose` | 3s | 端口/镜像/目录预检失败给出具体原因；planId 过期或漂移拒绝部署 |
| files | `/api/files` `/read` `/write` `/mkdir` `/rename` `/move` `/delete` `/upload` `/download` `/search` `/du` | 手动 | 越界 403；非文本 415 |
| users | `/api/users` `/api/users/current` `/:name/password` `/api/auth/accounts` | 手动 | 无原生接口时读 `/etc/passwd`（只读）；FnBox 本地账号独立管理 |
| network | `/api/network` `/traffic` `/ping` `/speedtest` | 4s | ping 无权限时显示原始错误 |
| logs | `/api/logs/sources` `/api/logs` `/api/logs/stream` `/api/logs/clear` | SSE 1.5s | 系统日志不可读时给出原因 |
| tasks | `/api/tasks` `/:id` `/:id/run` | 6s | cron 非法表达式拒绝保存 |
| backups | `/api/backups` `/:id/run` `/:id/log` | 5s | 无 rsync 时提示安装 |
| alerts | `/api/alerts` `/rules` `/read` `/clear` `/test` `/notify` | 15s | Webhook 失败不影响本地事件；级别/来源/静默过滤 |
| ops | `/api/ops/sites` `/site-sources` `/site-presets` `/sites/preview` `/sites/mkdir` `/sites/health` `/report` `/certs` `/databases` `/runtimes` `/templates` `/security` | 手动 | 外部 OpenResty 只读；不接管 1Panel 等外部面板；Docker 不可用时显示原因 |
| settings | `/api/settings` `/roots` `/export` `/api/auth/password` `/api/fnos/*` `/api/settings/weather` | 手动 | 系统授权目录优先于手工设置；账号/审计/令牌已迁到对应页 |
| access | `/api/access/roles` `/tokens` `/sessions` `/api/mcp/status` `/api/alerts/notify` `/api/access/webhook/test` | 手动 | 仅 admin；只聚合现有能力，不复制 Token/MCP 存储 |

## 与参考项目的关系

| 项目 | 定位 | 本项目如何处理 |
| --- | --- | --- |
| `shuaishuai-nas`（MIT） | 跑在 fnOS 上的零依赖 Web 运维工具箱，8 个页面 | 仅参考 fpk 目录结构、manifest 字段、cmd 生命周期约定与打包思路；代码、界面、数据模型全部重写，功能扩展到 13 个页面 |
| 登录与角色（本次新增） | fnOS 管理员账号登录 / 本机密码兜底 / 普通用户只读，写操作服务端二次校验 |
| `fnos-nas-mcp`（Python） | 通过 fnOS 私有 WebSocket 暴露给 AI 的 MCP 连接器 | 只借鉴协议细节（握手、加密登录、HMAC、reqid），用纯 Node 重写为 `lib/fnosws.js`，作为「原生 fnOS 接口」能力内置 |

## 设计原则

1. **root 运行 + Root 开关 + 单点执行器**：安装包默认以 root 运行，设置可关闭应用层 Root 权限；所有外部命令统一经 `server/lib/exec.js` 白名单执行器；参数校验、超时、maxBuffer，禁止拼接 shell。防火墙等变更仍需页面四步确认并写审计。
2. **降级优于报错**：能力探测（`caps.js`，15s 缓存）决定页面展示；缺失时说明「为什么不可用、怎么装」，页面不崩。
3. **路径沙箱是硬约束**：飞牛层文件操作先 `resolveInside()`；根目录/全盘按服务端 scope 解析。授权目录按 `SS_ROOTS` > `paths.env` > 设置 > 自动探测的优先级解析，环境变量永远优先。危险目录写入需显式 override。
4. **零依赖**：无双周依赖膨胀、无供应链风险，`node_modules` 为空；打包体积只取决于源码与图标。
5. **默认本地**：无遥测；仅用户主动触发的测速会访问 Cloudflare 样本，天气开启后由服务端代理 Open-Meteo，Webhook 由用户自行配置。
6. **桌面网关友好**：同时监听多个 unix socket 与 TCP 兜底；HTML 注入 `<base>`，前端所有请求走 `FB.url()`，前缀切换不需要改代码。

## 已知限制

- 进程结束、SMART、Docker 操作在 Root 权限开启时可用；关闭后仅保留只读监控与 Docker 只读查询，变更类命令返回 `EROOTDISABLED`；仍受执行器白名单约束。
- 带宽测速依赖外网可达；离线环境会失败并提示。
- fnOS 私有 WebSocket 协议随系统版本可能变化，连接失败时只影响原生数据页。
- 移动端已适配 390–430 宽：侧栏抽屉 + 遮罩、顶部页面搜索与 40px 关闭按钮、顶栏单行、表格 `.table-wrap` 内横向滚动，页面不出现横向滚动条。

## 后续规划

- 通知渠道扩展：邮件、企业微信、Telegram、Bark。
- 文件管理增强：批量选择、压缩/解压、分享链接、回收站。
- 任务编排：任务依赖、失败重试、并发上限。
- fnOS 原生能力扩展：相册索引、下载器任务、系统更新检查（只读提示）。
- 多用户视图：按 fnOS 用户区分只读 / 管理权限。
