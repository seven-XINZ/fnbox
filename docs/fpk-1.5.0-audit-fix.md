# fnbox 1.5.0 FPK 全新安装启动失败修复（应用中心 10330 / 控制面板入口 Not Found）

- 分支：`fix/fpk-1.5.0-startup`（从 `feat/fnbox-ai-batch@33452da` 切出，仅本地提交，**未 push**）
- 适用版本：fnbox 1.5.0（x86_64 / aarch64）
- 修复日期：2026-12-13
- 本 VM 边界：仅本地构建、解包模拟、测试与文档；**未对任何 NAS 执行 SSH/部署/卸载/容器重建/真机写操作**。ARM 包仅在 x86_64 VM 交叉打包，**尚未在 ARM 真机验证**。

---

## 1. 结论速览

| 项 | 结论 |
| --- | --- |
| 根因 | 旧 `scripts/build-fpk.mjs` 把运行时打成内层 `app.tgz`，外层 FPK 只含 `app.tgz + cmd/ config/ wizard/ ui/ manifest ICON`，**无根级 `server/`**；而 `cmd/install_init`、`cmd/install_callback` 都不解压 `app.tgz`，`cmd/main` 直接 `node $APP_ROOT/server/dist/index.js`。全新安装时应用中心把外层 FPK 解到 `$APP_DIR`（如 `/vol1/@appcenter/fnbox`），`app.tgz` 无人解压 → 入口缺失 → 进程秒退 → 应用中心判启动失败 **10330**；无 `app.sock` → 飞牛网关 `/app/fnbox` 入口 **Not Found**。 |
| 修复 | ① FPK 运行时载荷**直铺根级**（`server/dist`、`server/public`、`server/data`、`server/bin`、`package.json`、`LICENSE`、`openapi.json`、`PRIVACY.md`），外层不再嵌套 `app.tgz` 作为安装载荷；② `cmd/common.sh` 兼容直铺与旧嵌套布局；③ `cmd/install_init` 增加幂等 `ensure_app_files` 安全解压兜底；④ `cmd/main` 启动前再兜底，仍缺失则打印 `ls -la "$APP_DIR"` 与明确错误并非零退出；⑤ 热更新脚本兼容直铺 FPK。 |
| 本地验证 | `typecheck`、`build`、`build-fpk --platform both`、`test:contract`(8/8)、`test:unit`(115/115)、`test:integration`(30/30)、`test:ui` 全部 `EXIT=0`；全新安装模拟、旧嵌套兜底模拟、port 模式、越界解压拒绝均通过（见第 5 节）。 |
| 遗留 | **ARM 真机全新安装必须由用户在 aarch64 NAS 执行**；x86 真机全新安装与应用中心 Web 安装也需用户在 NAS 上确认（本 VM 无 NAS 写授权）。 |

---

## 2. 根因独立复核（不盲信组织者结论）

1. **打包结构**：修复前 `scripts/build-fpk.mjs` 的 `stageApp()` 先把 `app/server + app/ui + fnos-cli + package.json + LICENSE/PRIVACY/openapi.json` 打成 `app.tgz`；`buildOne()` 仅把 `app.tgz`、`cmd/`、`config/`、`wizard/`、`ui/`、`manifest`、`ICON*` 放进外层 FPK，**没有把 `server/` 铺到 FPK 根**。
2. **生命周期不解压**：通读 `cmd/install_init`（只写 `etc/settings.json`）、`cmd/install_callback`（仅 `log` 后 `exit 0`）、`cmd/upgrade_init`、`cmd/upgrade_callback`、`cmd/config_*`、`cmd/uninstall_*`，全目录**没有任何 `tar`/解压逻辑**（`grep tar cmd/` 仅命中 `start` 子串）。
3. **启动路径**：`cmd/common.sh` 仅在 `$APP_DIR/app/server` 存在时把 `APP_ROOT` 切到 `$APP_DIR/app`，否则 `APP_ROOT=$APP_DIR`；`cmd/main` 随后直接 `node "$APP_ROOT/server/dist/index.js"`。全新安装时 `$APP_DIR/server/dist/index.js` 与 `$APP_DIR/app/server/dist/index.js` 都不存在 → `node` 报 `MODULE_NOT_FOUND` 秒退。
4. **应用中心判定**：进程在应用中心健康检查窗口内退出 → 应用中心返回 **10330**；`src/server.ts` 未监听 unix socket（`app.sock`）→ 飞牛网关转发 `/app/fnbox` 时无后端 → 控制面板入口 **Not Found**。
5. **旁证**：`docs/acceptance-deploy-fnbox-1.5.0-nas.md` 记录 x86 NAS 从 1.3.1 升级到 1.5.0 后进程为 `/vol1/@appcenter/fnbox/server/dist/index.js`（**根级直铺残留**），来自 `deploy/remote/deploy-remote-hot.sh` 手动把 `app.tgz` 解包并 `cp -a` 覆盖到 `$APP`；旧 `server/` 残留与手动解包掩盖了全新安装缺陷。审核员使用干净全新安装，故稳定复现。ARM 从未真机验证。
6. **服务端行为复核（未改运行时安全逻辑）**：`src/config.ts` 的 `SOCKET_PATHS` 默认 `$TRIM_APPDEST/app.sock` 与 `$TRIM_PKGVAR/app.sock`；`src/server.ts:1234-1247` 网关模式监听 unix socket（`chmod 666`），port 模式额外监听 `127.0.0.1:8621`，前缀 `/app/fnbox`；`/api/health` 在鉴权前返回 `{ok:true,version,uptime}`；`cmd/main` 导出 `FNBOX_PUBLIC_DIR=$APP_ROOT/server/public`。以上行为本次**未改动**。

---

## 3. 修复方案（最小、稳健、零新依赖）

### 3.1 打包直铺：`scripts/build-fpk.mjs`

- 新增 `stagePayload(platform)`：在 `dist/.stage/app/` 组装运行时载荷目录（`server/` 含 `dist/ public/ data/ bin/linux-<arch>/fnos-cli`、`ui/`、`package.json`、`LICENSE`、`PRIVACY.md`、`openapi.json`）。
- `buildOne(platform)`：
  1. 由载荷目录生成 `payloadTgz`（内存），其 **md5 写入 manifest `checksum`**（与旧版“内层 app.tgz 的 md5”语义一致；FPK 不再内嵌 app.tgz，checksum 仍代表运行时载荷完整性）。
  2. 额外把独立热更新载荷写到 `dist/fnbox_<version>_app_<platform>.tgz`，**仅用于热更新脚本，不放进 FPK**。
  3. 把载荷目录**直接 `cp` 到 FPK 暂存根**，再叠加 `cmd/ config/ wizard/ ui/ manifest ICON*`；打包前自检 `server/dist/index.js`、`server/public/index.html`、`server/bin/linux-<arch>/fnos-cli` 存在。
  4. 按 `--platform` 重写 `platform`、按 `package.json` 重写 `version`、按载荷 md5 重写 `checksum`；`appname/service_port=8621/micro_app=true/checkport=false/install_dep_apps=nodejs_v22/os_min_version/desktop_uidir=ui` 等字段保持不变。
- 产物：`dist/fnbox_1.5.0_x86.fpk`、`dist/fnbox_1.5.0_arm.fpk`（同时保留 `<fpk>.tar.gz` 副本与 `dist/SHA256SUMS.txt`）。

### 3.2 布局兼容：`cmd/common.sh`

- `APP_DIR="${TRIM_APPDEST:-...}"`；显式识别两种布局：
  - 直铺：`$APP_DIR/server` 存在 → `APP_ROOT=$APP_DIR`；
  - 旧嵌套：`$APP_DIR/app/server` 存在 → `APP_ROOT=$APP_DIR/app`；
  - 都不存在时先按 `$APP_DIR` 处理，交由 `ensure_app_files` 兜底。
- 新增 `safe_extract_tgz <archive> <dest>`：先 `tar -tzf` 列成员，命中 `^/` 或 `(^|/)\.\./` 即拒绝（返回 2），否则 `tar -xzf` 解压（返回 0/3）。自建载荷不含符号链接。
- 新增幂等 `ensure_app_files`：入口 `$APP_ROOT/server/dist/index.js` 已存在则直接返回 0；否则按 `$APP_DIR/app.tgz` → `$APP_ROOT/app.tgz` → `$APP_DIR/app/app.tgz` 顺序找归档；直铺优先解到 `$APP_DIR`，旧嵌套（`$APP_ROOT=$APP_DIR/app` 或 `$APP_DIR/app` 已存在且根级无 `server/`）解到 `$APP_DIR/app`；解压后重新判定 `APP_ROOT` 并校验入口；全过程写 `var/logs/lifecycle.log`。

### 3.3 生命周期兜底与快速失败

- **选择 `cmd/install_init` 而非 `install_callback`**：`install_init` 在应用中心安装向导/初始化阶段、应用被标记启动之前执行，是最早能补齐文件的位置；`install_callback` 在安装完成后才运行，无法覆盖“首次启动即失败”的判定窗口。`install_init` 开头调用 `ensure_app_files || log ...`，失败不阻断向导（`main` 启动前会再兜底）。
- `cmd/main`：PID 存活短路之后、启动 node 之前，若入口缺失先 `ensure_app_files`，再重新解析 `APP_ROOT`；仍缺失则：
  - 向 stderr 打印明确错误（含期望入口路径与 `lifecycle.log` 位置）；
  - 执行 `ls -la "$APP_DIR"`（及 `$APP_ROOT`）便于应用中心日志定位；
  - 以非零码退出，**不静默崩溃**。
- 正常 gateway/port 行为、`FNBOX_ACCESS_MODE`、`TRIM_SERVICE_PORT`、`FNBOX_PUBLIC_DIR`、`cd "$APP_ROOT"`、nohup/pid/健康检查逻辑均保持不变。

### 3.4 热更新脚本：`deploy/remote/deploy-remote-hot.sh`

- 解包 FPK 后：若 `$OUTER/fpk/server/dist/index.js` 存在（直铺 FPK），直接以 `$OUTER/fpk` 为暂存目录；否则若存在 `$OUTER/fpk/app.tgz`（旧嵌套），解包到 `$STAGE`；两者都没有则报错退出。后续 `server/dist/index.js`、`server/public/index.html`、`server/bin/linux-x64/fnos-cli` 校验与覆盖/重启/冒烟流程不变。
- 该脚本**仅在本地编辑，未运行**（VM 无 NAS 写授权）。

### 3.5 未改动项

- `src/**` 运行时安全/鉴权/socket 逻辑未改；`manifest` 源文件未改（仅构建期改写 dist 副本）；`config/privilege`（`run-as: package`）、`config/resource`、`wizard/*` 未改；未引入新依赖（仅 `node:fs/path/zlib/crypto` 与 bash/tar/curl）。

---

## 4. 修复后 FPK 布局

修复后（以 x86 为例，`tar tzf dist/fnbox_1.5.0_x86.fpk` 实测）：

```text
server/dist/index.js            # node 入口（bundle 后约 2.0MB）
server/public/index.html        # 前端挂载点
server/public/assets/index-*.js/css
server/data/geoip-country/      # 离线 IP 库
server/bin/linux-x64/fnos-cli   # 原生引擎（arm 包为 linux-arm64）
package.json  LICENSE  openapi.json  PRIVACY.md
ui/config  ui/images/...        # 飞牛桌面 iframe 启动器（desktop_uidir=ui）
cmd/main  cmd/common.sh  cmd/install_init ...
config/  wizard/  manifest  ICON.PNG  ICON_256.PNG
```

修复前外层 FPK 根**缺少** `server/`，仅有 `app.tgz`（内层才是上述运行时）。修复后 FPK **不含** `app.tgz`（已实测 `tar tzf | grep app.tgz` 为空）；独立 `fnbox_1.5.0_app_<platform>.tgz` 仅在 `dist/` 供热更新使用。

---

## 5. 本地验证（已真实执行，日志在 `tests/reports/`，`*.log` 被 gitignore 仅留盘）

| 步骤 | 命令 | 结果 | 日志 |
| --- | --- | --- | --- |
| 类型检查 | `npm run typecheck` | `EXIT=0` | `fpk-fix-01-typecheck.log` |
| 构建 | `npm run build` | `EXIT=0`（产出 `app/server/dist`、`app/server/public`、geoip） | `fpk-fix-02-build.log` |
| 打包 | `node scripts/build-fpk.mjs --platform both` | `EXIT=0`，产出 x86/arm FPK 与独立 app.tgz | `fpk-fix-03-build-fpk.log` |
| FPK 结构 | `tar tzf` + manifest 字段 | `EXIT=0`，根级关键条目齐全、无外层 app.tgz、字段正确 | `fpk-fix-04-fpk-list.log` |
| 全新安装模拟 | 解包 x86 FPK 到 `/tmp/fpk-sim-x86`，`install_init`→`main start`→curl→stop | `SIM_FRESH_EXIT=0` | `fpk-fix-05-sim-fresh.log` |
| 旧嵌套兜底模拟 | 手工构造“仅 app.tgz+cmd+manifest”到 `/tmp/fpk-sim-legacy`，`install_init`→`main start` | `SIM_LEGACY_EXIT=0` | `fpk-fix-06-sim-legacy.log` |
| 安全解压 | 恶意 `../`/绝对路径归档 + 正常归档 + 无归档 | `SIM_SECURITY_EXIT=0`（恶意 rc=2 整体拒绝、无越界） | `fpk-fix-06b-security.log` |
| port 模式 | `FNBOX_ACCESS_MODE=port TRIM_SERVICE_PORT=8621` | `SIM_PORT_EXIT=0` | `fpk-fix-07-sim-port.log` |
| 契约测试 | `npm run test:contract` | 8/8 `EXIT=0` | `fpk-fix-08-contract.log` |
| 单元测试 | `npm run test:unit` | 115/115 `EXIT=0` | `fpk-fix-09-unit.log` |
| 集成测试 | `npm run test:integration` | 30/30 `EXIT=0` | `fpk-fix-10-integration.log` |
| UI 审计 | `npm run test:ui` | `EXIT=0` | `fpk-fix-11-ui.log` |

### 5.1 产物校验值（本次构建）

```text
dist/fnbox_1.5.0_x86.fpk  8,140,654 bytes
  sha256=1e10dadc53ba58f5ae42d209a3e48c6a5c9372eea4a20af8973429e4bfbe24d2
  manifest checksum(载荷 md5)=734f754c9c0a1860af81747d53567056
dist/fnbox_1.5.0_arm.fpk  7,990,797 bytes
  sha256=32c9cd1742ce1aa827e480b14fe9121d2719db3f6737d833b0c8ad9dd8cb1007
  manifest checksum(载荷 md5)=d4067cbbebc4b567d2babac806300cc6
dist/fnbox_1.5.0_app_x86.tgz  8,037,523 bytes sha256=b5f24700e6140cc9a83a8971394140c0a5c2ebb2e41fdeb3b48bc50096182e45
dist/fnbox_1.5.0_app_arm.tgz  7,888,137 bytes sha256=270796cc03cc93a518ea69cd2567ebe65e438ffe0f4b64cfbf4ab9e288cc29a1
```

`sha256sum -c dist/SHA256SUMS.txt` 两个 FPK 均 `OK`。

### 5.2 全新安装模拟关键输出（gateway）

```text
INSTALL_INIT_EXIT=0
MAIN_START_EXIT=0
PROC_ALIVE=yes pid=982
srw-rw-rw- ... /tmp/fpk-sim-x86/simroot/app.sock
srw-rw-rw- ... /tmp/fpk-sim-x86/simroot/var/app.sock
curl --unix-socket .../app.sock http://localhost/app/fnbox/api/health
{"ok":true,"version":"1.5.0","uptime":5.104991704}
curl ... /app/fnbox/
<script type="module" crossorigin src="/app/fnbox/assets/index-C-bD_No9.js"></script>
<div id="app"></div>
MAIN_STOP_EXIT=0  PROC_AFTER_STOP=stopped
```

### 5.3 旧嵌套兜底模拟关键输出

```text
[SERVER_BEFORE=no(符合旧 FPK)]
install_init: ensure_app_files: 入口缺失，解压 /tmp/fpk-sim-legacy/simroot/app.tgz -> /tmp/fpk-sim-legacy/simroot
install_init: ensure_app_files: 解压完成 APP_ROOT=/tmp/fpk-sim-legacy/simroot
ENTRY_AFTER_INIT=YES
MAIN_START_EXIT=0  PROC_ALIVE=yes
{"ok":true,"version":"1.5.0","uptime":5.105125269}
MAIN_STOP_EXIT=0  PROC_AFTER_STOP=stopped
```

### 5.4 port 模式关键输出

```text
"accessMode": "port", "port": 8621
curl http://127.0.0.1:8621/app/fnbox/api/health
{"ok":true,"version":"1.5.0","uptime":5.069640069}
app.log: [fnbox] http 127.0.0.1:8621/app/fnbox
```

> 说明：`src/server.ts` 在 gateway 模式无条件监听两个 unix socket，port 模式额外监听 TCP 8621（本次未改）。模拟中 port 模式同时存在 socket 与 TCP，属既有行为。

---

## 6. NAS 真机验证清单（需用户执行；本 VM 不做 NAS 写）

> 以下命令在用户的飞牛 NAS（x86：`xinz-fnos`，内网 `192.168.3.20`；ARM 机另备）上由用户通过 SSH/应用中心执行。本代理未执行、也无授权执行任何 NAS 写操作。

### 6.1 安装前 preview（只读，先做）

```bash
uname -m                                   # x86_64 -> x86 包；aarch64 -> arm 包
sha256sum /vol1/1000/fnbox_1.5.0_x86.fpk   # 与第 5.1 节比对（ARM 包同理）
# 直铺结构预检（应能看到 server/dist/index.js、cmd/main、manifest）
tar tzf /vol1/1000/fnbox_1.5.0_x86.fpk | grep -E '^(server/dist/index.js|server/public/index.html|server/bin/linux-x64/fnos-cli|cmd/main|manifest)$'
tar -xOzf /vol1/1000/fnbox_1.5.0_x86.fpk manifest | grep -E '^(version|platform|service_port|micro_app|checkport|install_dep_apps|os_min_version)\s*='
# 确认依赖应用 nodejs_v22 已在应用中心安装
```

### 6.2 x86 全新安装（审核员场景，必做）

1. 应用中心 → 手动安装 → 选择 `/vol1/1000/fnbox_1.5.0_x86.fpk`，确认未签名提示与 SHA256。
2. 向导选 **gateway**（推荐），设置至少 8 位管理员确认口令；AI 可留空。
3. 安装完成后**应用中心状态应为 running，不再出现 10330**。
4. SSH 只读核对：

```bash
ls -la /vol1/@appcenter/fnbox/server/dist/index.js        # 必须存在（直铺）
appcenter-cli status fnbox                                # running
appcenter-cli list | grep -i fnbox                        # 版本 1.5.0
curl -sS --unix-socket /vol1/@appcenter/fnbox/app.sock \
  http://localhost/app/fnbox/api/health                   # {"ok":true,"version":"1.5.0",...}
curl -sS --unix-socket /vol1/@appcenter/fnbox/app.sock \
  http://localhost/app/fnbox/ | grep -E '<div id="app"|/app/fnbox/assets/index-'
tail -50 /vol1/@appdata/fnbox/logs/lifecycle.log          # 应见 install_init/start，无 ensure 报错
tail -50 /vol1/@appdata/fnbox/logs/app.log
```

5. 浏览器打开 `https://<NAS 域名或 IP>:4443/app/fnbox/`（本机为 `https://www.xinz.fun:4443/app/fnbox/`），应正常挂载、无 Not Found；飞牛桌面 fnbox 图标可进入。
6. 可选 port 模式：在应用中心配置切到 port（或重装时选 port），`curl http://127.0.0.1:8621/app/fnbox/api/health` 返回 ok。

### 6.3 ARM 全新安装（真机必做，本 VM 无法替代）

1. 在 aarch64 NAS 上 `uname -m` 确认为 `aarch64`，上传 `fnbox_1.5.0_arm.fpk` 并核对 sha256 `32c9cd17...`。
2. 应用中心手动安装，gateway 模式，步骤同 6.2。
3. 只读核对架构原生引擎与入口：

```bash
ls -la /vol1/@appcenter/fnbox/server/bin/linux-arm64/fnos-cli
file /vol1/@appcenter/fnbox/server/bin/linux-arm64/fnos-cli   # 应为 ELF 64-bit ARM aarch64
ls -la /vol1/@appcenter/fnbox/server/dist/index.js
curl -sS --unix-socket /vol1/@appcenter/fnbox/app.sock http://localhost/app/fnbox/api/health
```

4. 浏览器与桌面入口同 6.2。
5. 风险提示：`fnos-cli` 为动态链接的 arm64 二进制，若 ARM NAS 缺少其运行库，外部源同步等依赖该 CLI 的功能可能降级；**核心面板（node 服务 + 前端）不依赖该 CLI 启动**。若 `app.log` 出现 `fnos-cli` 执行报错，记录但不影响 `/api/health` 与主界面。

### 6.4 升级路径（已有 1.3.1/1.5.0 的 NAS，可选）

- 直铺 FPK 覆盖安装即可；`cmd/install_init` 对已存在 `settings.json` 走“保留设置”分支，`ensure_app_files` 见入口存在即跳过，幂等。
- 升级前仍建议先做第 7 节备份。1.5.0 验收文档记录的 Web 应用中心升级路径在 x86 已验证；本次修复不改变升级生命周期脚本（`upgrade_init/upgrade_callback` 未改）。

---

## 7. 安装前备份与回滚方案（用户在 NAS 执行）

### 7.1 安装前备份（停服前/后均可，建议先停 fnbox 再打包程序目录）

```bash
TS=$(date +%Y%m%d-%H%M%S)
BK=/vol1/1000/backups/fnbox-1.5.0-fpkfix-pre-$TS
mkdir -p "$BK"
# 程序目录（排除运行时 socket）
sudo tar --exclude='fnbox/app.sock' -czf "$BK/appcenter-fnbox.tgz" -C /vol1/@appcenter fnbox
# 数据目录（审计/计划/密钥/IP 库/备份等）
sudo tar -czf "$BK/appdata-fnbox.tgz" -C /vol1/@appdata fnbox
# 配置目录（settings.json 等）
sudo tar -czf "$BK/appconf-fnbox.tgz" -C /vol1/@appconf fnbox
# 保留旧版 FPK 用于回滚（按实际文件名调整，例如 1.3.1 或修复前 1.5.0）
cp /vol1/1000/fnbox_1.3.1_x86.fpk "$BK/" 2>/dev/null || true
sha256sum "$BK"/*.tgz "$BK"/*.fpk 2>/dev/null > "$BK/SHA256SUMS.txt"
ls -la "$BK"
```

> 三个目录对应：`/vol1/@appcenter/fnbox`（程序）、`/vol1/@appdata/fnbox`（数据，含 `secrets.key`、`plans.json`、`audit/`、`ipdb/`、`backups/`）、`/vol1/@appconf/fnbox`（配置，含 `settings.json`）。

### 7.2 回滚方案

**首选：应用中心重装旧 FPK（推荐）**

1. 应用中心停止 fnbox（或 SSH：`appcenter-cli stop fnbox`，必要时 `bash /vol1/@appcenter/fnbox/cmd/main stop`）。
2. 应用中心 → 手动安装 → 选择备份的旧版 FPK（如 `fnbox_1.3.1_x86.fpk`）覆盖安装。
3. 若应用中心提示版本降级被拒：先在应用中心**卸载 fnbox（保持数据，默认不删 `@appdata/fnbox`）**，再安装旧 FPK；切勿选择“彻底删除应用数据”。
4. 启动后核对 `/api/health` 版本与 `/app/fnbox/` 入口。

**兜底：文件级恢复（旧 FPK 无法安装时）**

```bash
appcenter-cli stop fnbox
sudo tar -xzf "$BK/appcenter-fnbox.tgz" -C /vol1/@appcenter   # 恢复程序目录
sudo tar -xzf "$BK/appconf-fnbox.tgz"  -C /vol1/@appconf       # 恢复 settings.json
# 仅在数据被破坏时恢复 @appdata；恢复前先把当前 @appdata 另存，避免覆盖升级后新产生的审计/计划
sudo tar -xzf "$BK/appdata-fnbox.tgz"  -C /vol1/@appdata
appcenter-cli start fnbox
curl -sS --unix-socket /vol1/@appcenter/fnbox/app.sock http://localhost/app/fnbox/api/health
```

恢复后若 `settings.json` 访问模式/端口与旧版不一致，可在应用中心配置向导或直接编辑 `/vol1/@appconf/fnbox/settings.json`（权限 0600）后重启。

---

## 8. 边界与未完成项

1. **本 VM 未做任何 NAS 真机写操作**：未 SSH、未部署、未卸载、未重建容器、未移动媒体；第 6、7 节均为交付给用户执行的清单。
2. **ARM 未真机验证**：`fnbox_1.5.0_arm.fpk` 仅在 x86_64 VM 交叉打包并通过结构/语法/模拟（模拟使用 x86 载荷）；aarch64 全新安装、`linux-arm64/fnos-cli` 动态库依赖与飞牛应用中心 ARM 行为必须由用户在 ARM NAS 确认。
3. **未 `git push`、未 merge 回 `feat/fnbox-ai-batch`**；提交仅在 `fix/fpk-1.5.0-startup` 本地分支。
4. `dist/`、`node_modules/`、`tests/reports/*.log`、`docs/assets/task-b-nas-*.png` 均被 gitignore，未纳入提交；`tests/reports/` 日志仅留盘作为本地验证证据。
5. 本次未改 `src/server.ts` 运行时安全逻辑；若真机启动仍有缺陷，应先保留 `var/logs/app.log` 与 `lifecycle.log` 再单独排查，不在本修复线擅自改动安全/鉴权代码。
