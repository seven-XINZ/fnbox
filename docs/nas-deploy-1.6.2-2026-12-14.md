# fnbox 1.6.2 审核修复与 NAS 验证记录

## 1. 目标

针对开发者中心 1.5.2 审核驳回中指出的 x86/ARM 全新安装启动失败问题，修复 Node.js 运行时定位、统一网关 Socket 健康检查和管理员入口配置，完成本地测试、双架构签名包构建、NAS 真机验证，并提交 1.6.2 审核。

## 2. 审核问题与修复

### 2.1 驳回原因

- 干净安装环境中仅依赖 `PATH` 查找 `node`，出现 `node: command not found`。
- 官方 `nodejs_v22` 已安装，但应用没有稳定定位其绝对路径。
- 服务启动后未确认统一网关 Socket 与健康接口就绪，导致网关首页和健康接口不可用。

### 2.2 代码修复

- `cmd/common.sh` 新增 `resolve_node_bin()`：
  - 优先使用 `FNBOX_NODE_BIN`。
  - 依次探测 `/var/apps/nodejs_v22/target/bin/node`、`/vol*/@appcenter/nodejs_v22/target/bin/node`、`/vol*/@appcenter/nodejs_v22/bin/node`、`/usr/local/nodejs_v22/bin/node`、`/usr/local/bin/node`、`/usr/bin/node`。
  - 最后回退 `command -v node`，并将 Node 所在目录加入 `PATH`。
  - 校验 Node 主版本不低于 20，导出 `NODE_BIN`。
- `cmd/common.sh` 新增 `require_node()`、`gateway_health_once()`、`wait_for_gateway_ready()`；健康检查通过 Unix Socket 请求 `/app/fnbox/api/health`，要求 HTTP 200 且响应包含 `"ok":true`。
- `cmd/main` 启动前调用 `require_node()`，显式导出 `FNBOX_SOCKETS="$APP_DIR/app.sock:$DATA_DIR/app.sock"`；启动后轮询 target Socket 健康检查 30 秒，失败时向 `TRIM_TEMP_LOGFILE` 写入明确原因并输出 `app.log` 末尾。
- `install_init`、`upgrade_init`、`upgrade_callback`、`config_callback` 均在 source 公共脚本后调用 `require_node()`，并将裸 `node -e` 改为 `"$NODE_BIN" -e`。
- `app/ui/config` 保持统一网关前缀 `/app/fnbox` 与 `gatewaySocket=app.sock`，入口设置为 `allUsers:false` 与 `control.accessPerm:"readonly"`，仅管理员可见且不可在应用设置中修改可见性。
- `manifest` 版本升至 `1.6.2`，保留 `install_dep_apps=nodejs_v22`、`micro_app=true`、`checkport=false`、`service_port=8621`。

## 3. 本地验证

### 3.1 自动化测试

执行：

```bash
npm test
```

结果：

- TypeScript 构建通过。
- 前端 Vite 构建通过。
- UI 基础体检：100/100，FAIL 0，WARN 0。
- Node 测试：239 pass，0 fail，0 cancelled，0 skipped。
- 新增 `tests/unit/fnos-lifecycle.test.mjs` 覆盖：
  - 官方 Node 绝对路径、`NODE_BIN`、网关健康检查、target Socket、manifest 依赖和 UI 配置静态契约。
  - 隔离目录中的 `install_init → main start → status → main stop` 闭环。

### 3.2 双架构包

构建命令：

```bash
npm run build:fpk -- --platform both
```

未签名包：

| 架构 | 文件 | SHA256 |
| --- | --- | --- |
| x86 | `dist/fnbox_1.6.2_x86.fpk` | `e3ea43b3cd8a70198c053955be111833420e0b632b2f99b99b1f469bb171739b` |
| ARM | `dist/fnbox_1.6.2_arm.fpk` | `40b220e63aa93b7f0f21c8ef011820531aba2877727ddce1100111b7c81cfacd` |

独立热更新载荷：

| 架构 | 文件 | SHA256 |
| --- | --- | --- |
| x86 | `dist/fnbox_1.6.2_app_x86.tgz` | `a2d71cc9c4b27d9c930e832586726748f81a9aaed5acd9fd74c5e5cc034e37f9` |
| ARM | `dist/fnbox_1.6.2_app_arm.tgz` | `f219a1a2e387da641f43f69029f6ae02e5a1721105dd871bbb6d3bf311e8ad67` |

使用当前开发者证书签名：

| 架构 | 文件 | SHA256 |
| --- | --- | --- |
| x86 | `dist/fnbox_1.6.2_x86_signed.fpk` | `7fff5054dd978569bdc90c3eae86c8226c0f2818f42fc57f50e122cbaa6fbf46` |
| ARM | `dist/fnbox_1.6.2_arm_signed.fpk` | `6ffa9c26e584a57d38b79c11fe8135ef9de52137243933b8cb15b389112ecf90` |

签名证书状态有效，有效期为 2026-12-08 至 2027-12-08；两个签名包均包含 `META-INF/signature.json` 与 `META-INF/checksums.json`。

架构载荷检查：

- x86 内层 `server/bin/linux-x64/fnos-cli` 为 ELF 64-bit x86-64。
- ARM 内层 `server/bin/linux-arm64/fnos-cli` 为 ELF 64-bit ARM aarch64。
- 两个包的 `app/ui/config` 均包含 `/app/fnbox`、`app.sock`、`allUsers:false` 和 `control.accessPerm:"readonly"`。

## 4. NAS 隔离干净安装模拟

在 NAS `/tmp/fnbox-162-clean-install` 中解包 x86 签名包，并构造不含 `node` 的 `PATH`：

- 干净 PATH 下 `command -v node` 无结果。
- 公共脚本解析到 `/var/apps/nodejs_v22/target/bin/node`，版本为 `v22.23.5`。
- `install_init` 成功写入网关模式设置和管理员密码哈希。
- `config_callback`、`upgrade_callback` 执行成功。
- `main start` 成功启动，健康检查返回：

```json
{"ok":true,"version":"1.6.2","uptime":1.115134471}
```

- `status` 返回运行中 PID `2046884`。
- `main stop` 成功停止并清理 PID/Socket。

该隔离目录不影响生产应用数据。

## 5. NAS 生产热更新

部署时间：2026-12-14 18:09:39（UTC+8）。

部署前状态：

- 版本：1.6.1。
- PID：`2010448`。
- 数据 Socket 健康检查正常。

备份：

- 应用目录：`/vol1/1000/backups/fnbox-app-pre-1.6.2-deploy-20261214-180939.tar`，18M。
- 配置目录：`/vol1/1000/backups/fnbox-appconf-pre-1.6.2-deploy-20261214-180939.tar`，966B。

部署后状态：

- 版本：1.6.2。
- PID：`2047652`。
- 启动命令使用官方运行时：`/var/apps/nodejs_v22/target/bin/node /vol1/@appcenter/fnbox/server/dist/index.js`。
- `/vol1/@appcenter/fnbox/app.sock`、`/vol1/@appdata/fnbox/app.sock`、`/var/apps/fnbox/target/app.sock` 均返回 1.6.2 健康响应。
- 网关首页 `/app/fnbox/` 返回 HTTP 200，响应体为最新前端入口 HTML。
- 带网关管理员身份头访问以下主要业务 API 均为 HTTP 200：
  - `/app/fnbox/api/v1/nav`
  - `/app/fnbox/api/v1/settings`
  - `/app/fnbox/api/v1/dashboard/live`
  - `/app/fnbox/api/v1/sites/inventory`
  - `/app/fnbox/api/v1/docker/overview`

未携带飞牛网关会话访问 `https://www.xinz.fun:4443/app/fnbox/api/health` 时返回 `invalid token`，说明请求已进入统一网关鉴权链路，而不是应用 404；浏览器从飞牛桌面进入时由网关注入可信身份。

## 6. 开发者中心提交

2026-12-14 18:15 左右完成 x86 与 ARM 1.6.2 签名包上传，开发者中心解析结果为：

- 版本批次：1.6.2。
- 包含 2 个应用包。
- 支持 2 个平台。
- x86 包大小约 7.7 MB，ARM 包大小约 7.6 MB。

审核说明已填写 474/500 字，内容包括：

- Node.js 绝对路径定位与 PATH 补齐。
- 启动后网关 Socket 健康检查。
- target Socket 与 `/app/fnbox` 前缀修复。
- x86 真机干净 PATH 安装闭环和主要 API 验证。
- x86/ARM 签名与架构校验。
- 安装向导设置管理员密码后从飞牛桌面入口进入。

提交后页面显示“正在审核中，请耐心等待审核结果”，并提供“撤销审核”操作。

## 7. 回滚方案

如审核或真机运行发现问题，可停止 1.6.2 后恢复部署前备份：

```bash
sudo -n -u fnbox env TRIM_APPDEST=/vol1/@appcenter/fnbox \
  TRIM_PKGVAR=/vol1/@appdata/fnbox TRIM_PKGETC=/vol1/@appconf/fnbox \
  TRIM_TEMP_LOGFILE=/vol1/@appdata/fnbox/logs/start-error.log \
  FNBOX_ACCESS_MODE=gateway /bin/bash /vol1/@appcenter/fnbox/cmd/main stop

sudo -n tar -xzf /vol1/1000/backups/fnbox-app-pre-1.6.2-deploy-20261214-180939.tar -C /vol1/@appcenter
sudo -n tar -xzf /vol1/1000/backups/fnbox-appconf-pre-1.6.2-deploy-20261214-180939.tar -C /vol1/@appconf
sudo -n chown -R fnbox:AppUsers /vol1/@appcenter/fnbox /vol1/@appconf/fnbox

sudo -n -u fnbox env TRIM_APPDEST=/vol1/@appcenter/fnbox \
  TRIM_PKGVAR=/vol1/@appdata/fnbox TRIM_PKGETC=/vol1/@appconf/fnbox \
  TRIM_TEMP_LOGFILE=/vol1/@appdata/fnbox/logs/start-error.log \
  FNBOX_ACCESS_MODE=gateway /bin/bash /vol1/@appcenter/fnbox/cmd/main start
```

## 8. 后续注意

- ARM 包已完成签名、ELF 架构、载荷结构和脚本静态校验；审核环境的 ARM 全新安装结果以开发者中心审核为准。
- 审核通过后仍需在开发者中心执行“发布上线”，版本才会面向所有用户开放。
- 若审核再次指出具体问题，应先在开发者中心读取完整驳回原因，再修改并重新签名打包，不直接修改已上传签名包内部文件。
