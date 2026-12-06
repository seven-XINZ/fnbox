# FnBox 1.2.7 数据正确性与全平台 UI 验收报告

验收时间：2026-12-06  
验收环境：飞牛 fnOS `xinz-fnos`，FnBox 1.2.7（App Center 已安装并运行），服务 `127.0.0.1:8621`

## 结论

1.2.7 已覆盖升级到 NAS，核心错误数据已修复；`npm test` 59/59 通过，自检无失败。

## 已修复的错误数据

| 功能 | 修复前 | 修复后 | 根因 |
|---|---|---|---|
| 存储卷 | 15 卷，Docker overlay 挂载重复 13 次，总量 55.8 TB | 2 卷：`/`、`/vol1`，总量 4.05 TB | `/proc/mounts` 只按挂载点去重，未按设备去重，overlay2 `merged` 被当成独立卷 |
| 仪表盘存储卡 | 显示 `/` 41%，NAS 主存储被隐藏 | 显示 `/vol1` 9.6%，并标注“2 个卷” | 选卷逻辑按最高使用率，而不是最大容量 |
| 一键体检 | 75 分；“访问保护 未设置访问密码”“fnOS 原生接口 未配置” | 87 分；访问保护为“已启用飞牛账号登录”，fnOS 接口为“本机账号验证可用” | 体检只检查本机密码/远程连接，未识别 `authAvailable` 原生认证 |
| 磁盘 IO | `disks: []` | `sda`、`sdb`、`md0` 三块整盘，读写速率正常 | 首次读取 `/tmp/.fnbox-diskstat` 不存在时异常中断；且分区被重复统计 |
| 应用中心 | fnOS 应用 0 | 本机已安装 8 个，含飞牛管家、相册、编辑器等 | 只依赖远程 fnOS `appList`，未连接时不读 `/var/apps` |
| 用户与权限 | 57 个系统账号，当前身份显示 `fnbox` | 1 个飞牛账号 `seven`（管理员），用户组 2 个 | `/etc/passwd` 未过滤系统账号；当前用户未取会话身份 |
| 体检项数文案 | “12 项系统检查” | “11 项系统检查” | 页面文案与接口实际 11 项不一致 |
| 手机端存储条 | 右侧数值被裁切 | 名称/数值两行布局，`9.6% · 3.27 TB 可用` 完整显示 | `.bar-row` 固定 `84px 1fr 78px` 列宽 |

## 真实接口验收数据

- `/api/session`：`version=1.2.7`、`authMode=fnos`、`user=seven`、`role=admin`
- `/api/dashboard`：2 个卷；`/vol1` 9.6%；容器 13/21；fnOS 当前用户 `seven`
- `/api/storage`：2 个卷；总容量 `4,051,141,439,488` 字节
- `/api/checkup`：87 分；`ok=9`、`warn=1`、`total=11`
- `/api/monitor/io`：3 块整盘，读写速率非 0
- `/api/apps`：本机已安装 8 个；Docker 13 running / 21 total
- `/api/users`：`seven`（uid 1000，Administrators）；用户组 `Administrators`、`Users`
- `/api/network`：23 个接口（含 22 个 Docker/网桥虚拟接口）、16 条路由
- `/api/ops/report`、`/api/media/overview` 正常；媒体 15 个服务、Docker 可用

只读路由清单共 58 个；49 个无参数接口实测，未出现非预期错误。仅以下为预期降级：

- `/api/fnos/apps|entries|storage|users`：503，未配置远程 fnOS 地址；本机账号验证仍可用。
- `/api/storage/smart`：400，需要设备参数；且 NAS 未安装 `smartctl`。
- 体检仍提示“文件授权 无可用授权目录”：这是真实待配置项，不是误报。

## 全平台 UI 适配

在 390×844（手机）、768×1024（平板）、1024×768、1440×900、1920×993 视口逐页检查 15 个页面：

- 无横向页面溢出（`scrollWidth` 均等于可视宽度）。
- 侧栏在 900px 以下收起，顶栏显示菜单按钮；手机端 390px 顶栏、卡片、表格正常。
- 存储条改为窄屏两行：名称 + 数值一行，进度条独占一行；真实数据 `9.6% · 3.27 TB 可用` 完整显示。
- 已覆盖仪表盘、监控、存储、Docker、应用中心、媒体、站点、文件、用户、网络、日志、任务、备份、告警、设置 15 页。

## 剩余说明

- 手机/平板/桌面均使用同一套 Web UI 响应式布局，不是三套独立客户端。
- 远程 fnOS 的 `configured=false` 是当前设计：本机原生账号验证可用，远程 `user.list/appList/storage` 需在设置中填写地址后才启用；用户、应用、存储池均有本机降级数据。
- 未改动 NAS 上任何现有容器或 Compose；仅升级 FnBox 自身。

## 产物

- `fnbox_1.2.7_x86.fpk`
- `fnbox_1.2.7_arm.fpk`
- `fnbox_1.2.7_src.zip`
- `SHA256SUMS-1.2.7.txt`
