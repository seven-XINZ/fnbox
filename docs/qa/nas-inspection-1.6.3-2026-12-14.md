# FnBox 1.6.3 NAS 真机只读巡查报告

- 巡查时间：2026-12-14 20:34（UTC+8）
- 目标主机：xinz-fnos，内网地址 192.168.3.20
- 应用版本：FnBox 1.6.3
- 应用 Socket：`/vol1/@appcenter/fnbox/app.sock`
- 巡查方式：通过已授权 SSH 进入 NAS，使用本机 Unix Socket 调用只读 API；未建立外网隧道，未执行 POST、PUT、PATCH、DELETE，未创建 QA 临时凭据。
- 证据文件：
  - `qa/full-inspection/output/nas-smoke-1.6.3.json`
  - `qa/full-inspection/output/nas-business-summary-1.6.3.jsonl`
  - `qa/full-inspection/output/nas-system-1.6.3.txt`

## 1. 结论

NAS 生产实例 1.6.3 运行正常，健康接口、会话、导航、Docker、站点、证书、DNS、防火墙、访问地图、媒体库、监控和设置等核心只读接口均可访问。62 个只读 API 检查中 59 个返回 200，没有 5xx 或 Socket 连接错误；应用日志在 20:15 重启后未发现 error、exception、fail、uncaught 或 unhandled 记录。

本次巡查未发现阻断审核或影响当前 NAS 使用的生产故障。剩余非 200 响应均对应未授权、参数校验或未启用能力，属于环境前置条件缺失，不是服务崩溃。

## 2. 进程、资源与启动状态

| 项目 | 结果 |
| --- | --- |
| 健康检查 | `{"ok":true,"version":"1.6.3"}` |
| 会话 | 200，管理员主体 `seven`，版本 1.6.3 |
| 导航 | 200，8 个分组、36 个页面 |
| 运行进程 | PID 2097597，用户 `fnbox`，已稳定运行约 19 分钟 |
| 官方 Node.js | `/var/apps/nodejs_v22/target/bin/node`，v22.23.5 |
| 当前热重启进程 Node | `/usr/bin/node`，v22.22.2 |
| 内存 | 7.7 GiB 总量，约 4.7 GiB 可用 |
| 磁盘 | `/vol1` 3.7 TiB，已用 382 GiB，使用率 11% |
| 应用日志 | 重启后无错误关键字命中 |
| 生命周期日志 | 20:15 停止旧进程并启动新进程；健康接口随后恢复 |

说明：20:15 的生产热更新由应用内重启动作触发，进程命令行显示 `/usr/bin/node`；官方 Node.js v22.23.5 已安装且可执行。当前服务健康，不构成阻断问题。全新安装包的生命周期脚本仍优先定位 `/var/apps/nodejs_v22/target/bin/node`，并在缺失时写入明确失败日志。

## 3. 全功能只读覆盖

### 3.1 总览与系统

- `/api/health`：200，版本 1.6.3。
- `/api/v1/session`：200，返回管理员会话、CSRF、设置和版本。
- `/api/v1/nav`：200，8 个导航分组、36 个页面。
- `/api/v1/monitor/system`：200，返回 CPU、内存、负载、温度、19 个磁盘、8 个块设备、21 个网络接口、15 个进程、52 个端口和 15 条路由。
- `/api/v1/metrics`：200，返回 1 小时、61 个采样点。
- `/api/v1/settings`：200，网关模式、端口、AI、保留策略、主题、通知、备份、Docker 数据目录和 T5 配置均可读取。

### 3.2 Docker 与容器

- `/api/v1/docker/overview`：200，返回 Docker daemon、计数、磁盘和生成时间。
- `/api/v1/docker/containers`：200，20 个容器。
- `/api/v1/docker/images`：200，121 个镜像。
- `/api/v1/docker/volumes`：200，6 个数据卷。
- `/api/v1/docker/networks`：200，15 个网络。
- `/api/v1/docker/stacks`：200，18 个 Compose 栈。
- `/api/v1/docker/registry`：400，缺少搜索关键词；这是参数校验响应，不是服务异常。

### 3.3 网站、证书与 DNS

- `/api/v1/sites/data`：200，OpenResty 引擎可用，20 个站点、2 个全局配置、18 张证书。
- `/api/v1/sites/certs`：200，18 张证书、2 个 DNS 账户。
- `/api/v1/sites/dns`：200，2 个 DNS 账户。
- `/api/v1/sites/runtimes`：200，0 个运行环境。
- `/api/v1/sites/templates`：200，3 个模板。

### 3.4 防火墙与访问地图

- `/api/v1/firewall/fnos`：200，SSH 特权文件通道可用，1 个配置文件、4 条规则。
- `/api/v1/firewall/ipblocker`：200，259 条拒绝规则、1 条允许规则。
- `/api/v1/firewall/port-forwards`：200，10 条端口转发规则。
- `/api/v1/access-map/aggregates`：200，24 小时 304 条记录，46 条匹配来源，2 个城市聚合。

防火墙原始规则中存在历史系统生成的链名，属于 NAS 宿主防火墙既有数据；FnBox 仅通过只读/受控 SSH 文件通道读取，本轮未修改宿主防火墙。

### 3.5 凭据、终端、备份与通知

- `/api/v1/config/credentials`：200，2 条已密封存储的凭据记录；本轮未读取明文、未执行 reveal、未新增或删除凭据。
- `/api/v1/ssh/hosts`：200，1 个 SSH 主机。
- `/api/v1/backups`：200，0 个备份和 0 个校验记录。
- `/api/v1/alerts`：200，0 条告警。
- `/api/v1/alerts/rules`：200，0 条告警规则。

### 3.6 媒体库与应用商店

- `/api/v1/media-library/status`：200，Docker 可用，20 个容器、47 条路径、5 项检查、硬件信息可读。
- `/api/v1/appstore/data`：401，`FNBOX_UNAUTHORIZED`，提示尚未完成 T5 授权；完成飞牛应用商店授权后可继续验证应用商店写操作和安装链路。

### 3.7 文件能力

- `/api/v1/files`：503，`FNBOX_CAPABILITY`，文件 apiscope 能力未启用或参数不满足；文件管理页面的只读/写操作需在 NAS 授权文件能力后补测。

## 4. 与前端回归的关系

1.6.3 前端构建已在隔离实例完成 Playwright 回归：50 个路由无白屏，202 个桌面交互、51 个移动端目标完成，`pageErrors=0`，20 个高危写操作均被守卫或二次确认拦截，4 个空表单均未产生写请求。

本轮 NAS 巡查重点验证真机后端、真实数据、生产进程、日志和系统资源。浏览器点击级自动化需要额外的本机浏览器桥接；为避免建立不必要的网络转发，本轮未在 NAS 上启动浏览器点击爬虫。同版本前端的 Playwright 结果与 NAS 真机 API 结果共同构成当前验收证据。

## 5. 遗留与建议

1. **T5 授权补测**：在 NAS 完成飞牛 T5 授权后，补测应用商店列表、安装、卸载和授权失效提示。
2. **文件能力补测**：启用文件 apiscope 后，补测文件列表、目录、复制计划、回收站和高危删除确认。
3. **ARM 真机验证**：当前 NAS 为 x86；ARM 包已完成签名、ELF 架构、包结构和生命周期脚本校验，但仍需在 ARM fnOS 真机执行全新安装、启动、网关首页和主要入口验证。
4. **生产重启路径对齐**：后续可通过官方生命周期脚本重启一次生产服务，使进程命令行与全新安装路径一致；当前 `/usr/bin/node` 进程健康，不建议为形式统一而做无必要重启。
5. **浏览器点击级 NAS 回归**：如需在 NAS 上复现完整点击巡检，可在 NAS 本机启动 Chromium/Playwright，并通过本机 Socket 适配层访问服务；该方式不应暴露到公网或建立外部隧道。

## 6. 复现命令

在项目根目录执行：

```bash
node qa/full-inspection/nas-readonly-smoke.mjs \
  --socket /vol1/@appcenter/fnbox/app.sock \
  --results qa/full-inspection/output/results.json
```

直接健康检查：

```bash
ssh -i /home/user/.ssh/fnbox_nas -p 22 seven@www.xinz.fun \
  'curl -sS --unix-socket /vol1/@appcenter/fnbox/app.sock \
   http://localhost/app/fnbox/api/health'
```

本轮所有 NAS 写操作均未执行；临时上传到 `/tmp` 的巡检脚本和结果文件已清理。
