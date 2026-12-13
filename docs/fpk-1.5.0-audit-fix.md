# fnbox 1.5.0 FPK 全新安装启动失败修复（应用中心 10330 / 控制面板入口 Not Found）

- 分支：`fix/fpk-1.5.0-startup`（从 `feat/fnbox-ai-batch@33452da` 切出，仅本地提交，**未 push**）
- 适用版本：fnbox 1.5.2 x86_64 已完成 Web 应用中心真机升级验证；1.5.0/1.5.1 为历史修复包与失败对照包。
- 修复日期：2026-12-13
- 最新状态：2026-12-13 22:11–22:16（UTC+8）已在用户 x86_64 NAS 通过 Web 应用中心从 1.5.0 升级到 1.5.2，进程、Unix Socket、`/app/fnbox/api/health` 与飞牛桌面 iframe 仪表盘均验证通过（见第 0、8.8 节）。2026-12-13 23:17–23:25 已完成 x86/ARM 双架构 fnpack 签名、本地核验并提交开发者中心审核（见第 0.7 节）。本次仍是**已安装升级场景**，未执行卸载后的干净全新安装、容器重建或宿主系统写操作；ARM 签名包仅完成本地结构/架构校验，ARM 真机验证仍待 aarch64 NAS。

---

## 0. 最新真机结论：1.5.2 外层 `app.tgz` 结构修复已通过 Web 升级

### 0.1 结论

1. 2026-12-13 21:54 的 1.5.1 Web 安装失败已精确定位为：修复分支曾把运行时直接铺到 FPK 根并移除外层 `app.tgz`，而飞牛应用中心向导前置阶段强制读取 `/vol1/appcenter-downloads/fnbox-1.5.1-tpk/app.tgz`，返回 `Code:10107 failed to open tgz file`。
2. 1.5.2 已恢复飞牛官方外层结构：根级包含 `app.tgz`、`cmd/`、`config/`、`wizard/`、`ICON.PNG`、`ICON_256.PNG`、`manifest`；`server/`、`ui/`、`package.json`、`openapi.json` 等运行时载荷只放在内层 `app.tgz`。
3. 2026-12-13 22:11:50–22:12:03，Web 应用中心手动安装 `/vol1/1000/backups/fnbox_1.5.2_x86.fpk` 成功：升级生命周期 `upgrade_start → upgrade_success → start_start → start_success`，新进程 PID `1548861` 正常运行。
4. 22:16:30 只读健康检查：`/app/fnbox/api/health` 返回 `{"ok":true,"version":"1.5.2","uptime":267.26696509}`；飞牛桌面 fnbox iframe 正常挂载，仪表盘页脚显示 `fnbox v1.5.2`，截图见 `docs/assets/nas-fnbox-1.5.2-dashboard.png`。

### 0.2 1.5.2 产物与结构

```text
本地包：dist/fnbox_1.5.2_x86.fpk  7,994,153 bytes
SHA256：ea99188842318a5ed69511b1f362fc7604f79904049c8fe30f34e63fcee585c6
NAS 包：/vol1/1000/backups/fnbox_1.5.2_x86.fpk（SHA256 与本地一致）

外层 FPK 根级：
app.tgz  cmd/  config/  wizard/  ICON.PNG  ICON_256.PNG  manifest
内层 app.tgz 关键成员：
server/dist/index.js  server/public/index.html  server/bin/linux-x64/fnos-cli
ui/config  package.json  openapi.json  LICENSE  PRIVACY.md
```

### 0.3 Web 操作路径（已在真实 NAS 执行）

1. 飞牛桌面 → 应用中心 → 手动安装。
2. 选择“从 NAS 添加”，进入 `/vol1/1000/backups/`，选中 `fnbox_1.5.2_x86.fpk`。
3. 未签名安全提示中选择“继续安装”（该包为本地未签名验证包；开发者中心重新提交前仍需官方证书签名）。
4. 升级向导“升级说明”→ 下一步；管理员口令步骤留空，保留现有管理员哈希；随后进入“更新中”。
5. 应用中心完成升级并自动启动 fnbox；桌面 fnbox 图标可打开仪表盘。

### 0.4 应用中心与服务读回证据

```text
2026-12-13T22:11:50+08:00 upgrade app appName=fnbox version=1.5.2
2026-12-13T22:11:50+08:00 manual package installation authorized signatureStatus=unsigned version=1.5.2
2026-12-13T22:11:50+08:00 app package contents dirs="[cmd config wizard]" files="[ICON.PNG ICON_256.PNG app.tgz manifest]" flag=upgrade_start
2026-12-13T22:11:57+08:00 success appName=fnbox class=upgrade version=1.5.2
2026-12-13T22:12:02+08:00 start app appName=fnbox class=start version=1.5.2
2026-12-13T22:12:03+08:00 success appName=fnbox class=start

进程：PID 1548861 PPID 1 /usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js
版本：/vol1/@appcenter/fnbox/package.json = 1.5.2
入口 SHA256：329e83f9c8ab5f32a1bf159c43e19bf7d35f8182f76f29ad958bc49cb8ba9aee
Socket：/vol1/@appcenter/fnbox/app.sock、/vol1/@appdata/fnbox/app.sock 均存在
健康：GET --unix-socket /vol1/@appcenter/fnbox/app.sock http://localhost/app/fnbox/api/health
      HTTP 200 application/json；{"ok":true,"version":"1.5.2","uptime":267.26696509}
```

### 0.5 生命周期日志中的非阻断现象

`/vol1/@appdata/fnbox/logs/lifecycle.log` 在 22:11:57 记录过一次 `install_init` 内 `ensure_app_files` 从 `.manual-install-*/payload/cmd/../app.tgz` 解压失败（rc=1）。该次失败发生在应用中心暂存/解包与生命周期脚本并发的窗口；随后应用中心完成外层 `app.tgz` 解包、`upgrade_success` 与 `start_success`，新进程和 API 均正常。该日志不代表升级失败，但后续可把候选搜索扩展到 `/vol1/appcenter-downloads/fnbox-*/app.tgz`，并在入口已由应用中心解包到位时直接跳过，以减少噪声。

### 0.6 仍未覆盖的验证

- **干净全新安装**：当前 NAS 是 1.5.0 → 1.5.2 升级；审核驳回的干净安装场景仍需在备份并获得明确授权后卸载（保留数据）再安装 1.5.2。
- **ARM 真机**：1.5.2 ARM 签名包已构建并提交，但 aarch64 上的 `linux-arm64/fnos-cli` 动态库依赖与应用中心安装/启动行为仍待真机验证。
- **开发者中心提交**：已完成双架构签名包上传与审核提交（见第 0.7 节）；私钥仅在本机使用，未输出、提交或上传 NAS。

### 0.7 1.5.2 双架构签名与开发者中心提交（2026-12-13 23:17–23:25）

- 证书核验：`/home/user/Downloads/developer.crt` 的 subject、序列号与 SHA-256 指纹和开发者中心截图一致（证书 ID `3923376296`，开发者 ID `dev_caf3accbb2`，有效期至 2027-12-08），并与本地 RSA 私钥公钥哈希匹配；私钥仅在本机使用，未输出、提交或上传 NAS。
- 签名工具：官方 fnpack `1.3.4 linux-amd64`（`https://static2.fnnas.com/fnpack/fnpack-1.3.4-linux-amd64`），执行 `fnpack cert import -key ... -crt ...` 后使用 `fnpack build --key ... --cert ...` 签名。
- 签名产物：
  - `dist/fnbox_1.5.2_x86_signed.fpk`：8,011,853 bytes，SHA256 `a3670bab1bba4e1c37e5842b4b5457b1b7df56108c4a2e623896842bb5c66cdb`。
  - `dist/fnbox_1.5.2_arm_signed.fpk`：7,869,751 bytes，SHA256 `8bc4bb086a924556a2958e097c411f2befc79b9cc30157531669139067ddfe8c`。
- 包内均含 `META-INF/signature.json`、`META-INF/checksums.json`、`META-INF/developer.crt`；签名算法为 `RSA-SHA256`，证书指纹 `2b35bcca0802e9bbe5d00bf9acff7982c538fd1cb5b845a75b2a086fe8af982a`。本地校验 manifest `checksum` 与内层 `app.tgz` MD5 一致、checksums 与外层文件 SHA256 一致；签名包内层 121 个运行时文件与未签名构建载荷内容一致，fnpack 额外注入 `config/privilege`、`config/resource`。x86 原生 CLI ELF machine=`62`，ARM machine=`183`（aarch64）。
- 开发者中心：应用 `app_be6dca5a1b745d91` 的“新版本”页上传两个签名包，均提示“解析完成”；上传 1 张 1920×1080 商店截图；审核说明 345/500 字；勾选“审核通过后自动进入官方内测通道”后提交。页面随后显示“正在审核中 / 版本已提交审核”，证据截图见 `docs/assets/developer-center-1.5.2-submitted.png`，商店截图见 `docs/assets/fnbox-1.5.2-store-dashboard-1920x1080.png`。
- 边界：提交审核不等于审核通过；ARM 真机与干净全新安装仍未验证。审核说明已如实写明 x86 升级证据、ARM 本地校验，并请审核重点复核全新安装、控制面板入口及 ARM 架构。

---

## 1. 结论速览

> **2026-12-13 22:16 更新：本节描述 1.5.0/1.5.1 曾尝试的“外层直铺、移除 app.tgz”方案。Web 真机证明该结构会被应用中心向导前置校验拒绝（`Code:10107` 缺少外层 `app.tgz`）；最终 1.5.2 已改回官方外层 `app.tgz` 结构，并通过 Web 升级验证。最新结论以第 0 节和第 8.8 节为准，以下历史分析保留用于追溯。**

| 项 | 结论 |
| --- | --- |
| 根因 | 旧 `scripts/build-fpk.mjs` 把运行时打成内层 `app.tgz`，外层 FPK 只含 `app.tgz + cmd/ config/ wizard/ ui/ manifest ICON`，**无根级 `server/`**；而 `cmd/install_init`、`cmd/install_callback` 都不解压 `app.tgz`，`cmd/main` 直接 `node $APP_ROOT/server/dist/index.js`。全新安装时应用中心把外层 FPK 解到 `$APP_DIR`（如 `/vol1/@appcenter/fnbox`），`app.tgz` 无人解压 → 入口缺失 → 进程秒退 → 应用中心判启动失败 **10330**；无 `app.sock` → 飞牛网关 `/app/fnbox` 入口 **Not Found**。 |
| 修复 | ① FPK 运行时载荷**直铺根级**（`server/dist`、`server/public`、`server/data`、`server/bin`、`package.json`、`LICENSE`、`openapi.json`、`PRIVACY.md`），外层不再嵌套 `app.tgz` 作为安装载荷；② `cmd/common.sh` 兼容直铺与旧嵌套布局；③ `cmd/install_init` 增加幂等 `ensure_app_files` 安全解压兜底；④ `cmd/main` 启动前再兜底，仍缺失则打印 `ls -la "$APP_DIR"` 与明确错误并非零退出；⑤ 热更新脚本兼容直铺 FPK。 |
| 本地验证 | `typecheck`、`build`、`build-fpk --platform both`、`test:contract`(8/8)、`test:unit`(115/115)、`test:integration`(30/30)、`test:ui` 全部 `EXIT=0`；全新安装模拟、旧嵌套兜底模拟、port 模式、越界解压拒绝均通过（见第 5 节）。 |
| 遗留 | **ARM 真机全新安装必须由用户在 aarch64 NAS 执行**；x86 NAS 已完成 SSH 只读盘点、加法备份、包校验与 /tmp 隔离冒烟（第 8 节），但**正式升级未生效**：`appcenter-cli install-fpk` 对已装 1.5.0（同版本）与 1.5.1（高版本）均 EXIT=0 但不升级/不重启；Web 应用中心手动安装（Dec12 已验证路径）因浏览器登录接管被跳过而挂起，等用户明确“重试浏览器接管”并完成登录。全新安装（卸载后）复现仍需用户明确授权。 |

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

> **已被 1.5.2 取代：以下“外层直铺、不含 app.tgz”是 1.5.0/1.5.1 历史方案；1.5.2 外层恢复根级 `app.tgz`，运行时载荷位于内层 `app.tgz`。当前有效结构见第 0.2 节。**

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

> **1.5.1 升级门控测试包（2026-12-13，提交 `cd093f4`）**：为排除“同版本不触发 CLI 升级”的可能，仅把 `package.json` 版本元数据升到 1.5.1 后重建 x86 包（代码与 1.5.0 修复完全一致，仅版本号）：`dist/fnbox_1.5.1_x86.fpk` 8,140,653 bytes，sha256=`503ebce928d0675cfb4bb52b4191b59b0b475e49f38dde4dbaceccf232da5c4e`，manifest `version=1.5.1 platform=x86 checksum=36e4c12845628f921e2a18c5f6dad59d`。该包仅用于 NAS CLI 升级验证，不作为审核提交主包；审核提交仍以 1.5.0 双架构包为准（或按开发者中心要求另出签名版本）。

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
- **CLI 升级限制（2026-12-13 真机复测，详见第 8.5 节）**：本机 fnOS（`appcenter-cli` 1.0.3，Go 二进制）上 `appcenter-cli install-fpk <fpk>` 对**已安装**的 fnbox 无论同版本 1.5.0 还是更高 1.5.1 都打印 `Application [fnbox] is installed.` 且 `EXIT=0`，但**不替换文件、不重启进程**（PID、`server/dist/index.js` sha、health uptime、`lifecycle.log` 均不变）；CLI 无 `--force/--upgrade` 参数（二进制内含 `CanUpgrade/UpgradeInfo` 版本门控）。正式升级应走 **Web 应用中心 → 手动安装**（2026-12-12 15:43 已在 x86 验证 1.3.1→1.5.0，lifecycle 见 `upgrade_init`→`uninstall_init keep_data=keep`→`install_init keep existing settings`→`upgrade_callback`→`start`），或在用户明确授权后使用第 3.4 节热更新脚本。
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

## 8. NAS 真机验证记录（2026-12-13，x86_64）

> 连接方式（用户已验证）：`ssh -i /home/user/.ssh/fnbox_nas -p 22 -o BatchMode=yes seven@www.xinz.fun`，`sudo -n` 可用。以下为组织者经 SSH 实测；未输出任何密钥/Token/Cookie。

### 8.1 环境与只读盘点

- 架构：`uname -m=x86_64`（主机名 `xinz-fnos`，fnOS 基于 Debian12 bookworm，内核 `6.18.18.c1274-trim`，NAS node `v22.22.2`）；`appcenter-cli` 1.0.3（`/usr/local/bin/appcenter-cli -> /usr/trim/bin/appcenter-cli`，Go 二进制）。
- 现网应用：fnbox `1.5.0` `running`，PID `859014`（user `fnbox`，`/usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js`），gateway 模式，无 TCP 8621。
- Socket/健康：`/vol1/@appcenter/fnbox/app.sock` 与 `/vol1/@appdata/fnbox/app.sock` 均 LISTEN（`chmod 666`）；`curl --unix-socket /vol1/@appcenter/fnbox/app.sock http://localhost/app/fnbox/api/health` → `{"ok":true,"version":"1.5.0",...}`；`/app/fnbox/` HTTP 200。
- 正式目录：`/vol1/@appcenter/fnbox`（直铺 `server/ ui/ package.json openapi.json LICENSE PRIVACY.md app.sock`）、`/vol1/@appdata/fnbox`（含 `deploy-backup/ appstore/ backups/ certs/ adopt/ metrics/ audit/ sources/ t5/ native-cli/` 等）、`/vol1/@appconf/fnbox/settings.json`；`/vol1` 3.7T、可用 3.3T。

### 8.2 加法备份（只读加法，未删旧备份、未碰媒体）

目录 `/vol1/1000/backups/fnbox-pre-fpk-fix-20261213-194912/`：

| 文件 | 大小 | 文件数 |
| --- | --- | --- |
| `appcenter-fnbox.tar` | 21,084,160 B | 136 |
| `appdata-fnbox.tar` | 2,394,685,440 B | 11519 |
| `appconf-fnbox.tar` | 10,240 B | 2 |

另含 `appcenter-package.json` 与 `key-sha256.txt`。升级前关键哈希：

```text
89121709fd9365669c5a2d31df901ef0fe757e7200cba850f3d610e8f76dcba3  /vol1/@appcenter/fnbox/package.json
b5c1cd2dcc97f541280c4ca58c130cfbf26e53a88b9997a9774396b8d3d65fb2  /vol1/@appcenter/fnbox/server/dist/index.js
8ec31222c1d9ffc33b255d54290b6cb6ae591c63a1bc3d542dfb2a883b0bed16  /vol1/@appconf/fnbox/settings.json
```

### 8.3 包上传与完整性

- 上传 `/tmp/fnbox-fix-20261213-195159/fnbox_1.5.0_x86.fpk`（8,140,654 B），`sha256sum -c` = `1e10dadc53ba58f5ae42d209a3e48c6a5c9372eea4a20af8973429e4bfbe24d2` **OK**。
- 解包根级含 `server/dist/index.js`、`server/public/index.html`、`server/bin/linux-x64/fnos-cli`、`cmd/main`、`manifest`；外层 `app.tgz` 计数为 0（直铺修复成立）。manifest 关键字段：`appname=fnbox version=1.5.0 platform=x86 os_min_version=1.2.1102 os_max_version=1.3.9999 install_type=appcenter desktop_uidir=ui service_port=8621 micro_app=true checkport=false ctl_stop=true install_dep_apps=nodejs_v22 checksum=734f754c...`（键值为 `key = value` 等号两侧带空格）。

### 8.4 /tmp 隔离临时冒烟（不碰正式 app/data/conf）

目录 `/tmp/fnbox-fix-smoke-20261213-195308`，以最小环境变量 `TRIM_APPDEST/TRIM_PKGVAR/TRIM_PKGETC/FNBOX_SOCKETS` 指向临时目录：

- `cmd/install_init` EXIT=0；`cmd/main start` EXIT=0，进程存活、临时 `app.sock` 生成（666）。
- `curl --unix-socket <tmp>/app.sock http://localhost/app/fnbox/api/health` → `{"ok":true,"version":"1.5.0","uptime":...}`；前端入口 HTTP 200（1039 B，含 `<div id="app">`）。
- `cmd/main stop` EXIT=0、进程退出；验证后仅 `rm -rf` 本次 smoke 目录，未触碰 `/vol1`。

### 8.5 正式升级尝试：CLI 空操作（阻塞，非包缺陷）

两次受控 `appcenter-cli install-fpk`（均 `INSTALL_EXIT=0`，打印 `[Info]Application [fnbox] is installed.`）：

1. 1.5.0 同版本包：读回 PID 仍 `859014`、`server/dist/index.js` sha 仍 `b5c1cd2d…`、`/vol1/@appcenter/fnbox` mtime 停在 Dec12 15:43、health uptime 连续（101430s）、`lifecycle.log` 无新记录、`settings.json` sha 不变、appdata=10108 文件/appconf=1 文件。
2. 1.5.1 高版本包（`503ebce9…`，仅版本元数据 bump，代码同 1.5.0，提交 `cd093f4`）：结果完全相同（PID 859014、sha `b5c1cd2d`、health 1.5.0 uptime 101727、lifecycle 末行仍为 `2026-12-12T15:43:58 start pid=859014`）。

结论：本机 fnOS 的 `appcenter-cli install-fpk` 对已安装应用不执行升级/重启（CLI 无 force 标志，二进制内含版本门控）；这与 2026-12-12 验收文档记录的“CLI 报 installed 但版本不变，最终靠 Web UI 手动安装升级”一致。**该现象不是 FPK 载荷缺陷**：包结构、sha、隔离冒烟均通过。

### 8.6 Web 应用中心升级：曾挂起（历史记录，已由 8.8 完成）

此前浏览器接管被跳过，页面停在 `https://www.xinz.fun:4443/login`，当时未输入或猜测凭据。该阻塞已在 2026-12-13 22:11 由用户重新接管登录后解除：1.5.2 通过 Web 应用中心完成升级，详见第 0 节与第 8.8 节。

### 8.7 正式 NAS 现状与边界

- 正式 fnbox 仍为旧 1.5.0（PID 859014）健康运行，两次 CLI 安装未改变任何正式文件/进程/配置，**无需回滚**；备份目录与 `/tmp/fnbox-fix-20261213-195159/` 上传包保留。
- 未执行：卸载/全新安装复现（需用户明确“确认卸载并全新安装”）、方案 B 热更新（`deploy-remote-hot.sh`，需用户明确授权）、Docker 容器重启、媒体移动、宿主 nginx/iptables/systemd 修改。
- ARM 包未在 x86 NAS 安装；仅保留交叉构建/结构/本地模拟证据，ARM 真机验证待 aarch64 NAS。

### 8.8 1.5.2 Web 升级真机验收（2026-12-13 22:11–22:16）

- 浏览器会话曾重置为 `about:blank`，重新打开 `https://www.xinz.fun:4443/login` 后由用户完成接管登录；随后进入应用中心 → 手动安装 → 从 NAS 添加 `/vol1/1000/backups/fnbox_1.5.2_x86.fpk`。
- 1.5.2 外层结构为 `app.tgz + cmd/config/wizard + manifest + ICON*`，应用中心通过向导前置校验；未签名提示选择“继续安装”，升级向导口令留空以保留原管理员哈希。
- `/var/log/trim_app_center/info.log` 记录 `upgrade app version=1.5.2`、`flag=upgrade_start`、`flag=upgrade_success`、`start app`、`flag=start_start`、`class=start success`；`error.log` 在 22:11–22:16 无新的 1.5.2 错误。
- 新进程 PID `1548861`（PPID 1），命令为 `/usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js`；`package.json` 版本 `1.5.2`，入口 SHA256 `329e83f9c8ab5f32a1bf159c43e19bf7d35f8182f76f29ad958bc49cb8ba9aee`。
- `curl --unix-socket /vol1/@appcenter/fnbox/app.sock http://localhost/app/fnbox/api/health` 返回 HTTP 200 与 `{"ok":true,"version":"1.5.2","uptime":267.26696509}`；`/app/fnbox/` 返回前端 HTML 200。
- 飞牛桌面 fnbox iframe 正常显示仪表盘，页脚为 `fnbox v1.5.2`，截图归档于 `docs/assets/nas-fnbox-1.5.2-dashboard.png`。
- 本次为 1.5.0 → 1.5.2 升级验收；未执行卸载后的干净全新安装，也未做容器重建、媒体移动或宿主系统写操作。

---

## 9. 边界与未完成项

1. **NAS 写操作边界（2026-12-13 22:16 更新）**：已执行 SSH 只读盘点、加法备份（`/vol1/1000/backups/`）、包上传与 sha 校验、`/tmp` 隔离冒烟；并在用户接管浏览器后，通过飞牛 Web 应用中心完成 1.5.0 → 1.5.2 正常升级（应用中心生命周期会写 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`）。**未**执行卸载后的干净全新安装，未重建/重启 Docker 容器、未移动媒体、未改宿主 nginx/iptables/systemd。干净全新安装与 ARM 真机验证仍待明确授权和对应设备。
2. **ARM 未真机验证**：1.5.2 ARM 签名包已构建、签名并提交开发者中心，本地完成 ELF 架构、`META-INF`、checksum 与载荷一致性校验；但尚未在 aarch64 NAS 验证 `linux-arm64/fnos-cli` 动态库依赖和飞牛应用中心安装/启动行为。
3. **Git 状态**：`fix/fpk-1.5.0-startup` 上的 1.5.2 打包修复、真机证据与签名提交记录仅做本地提交，**未 `git push`**；推送前需用户单独确认。`dist/` 签名产物被 gitignore，不入库。主仓库 `ai/improve-imp-004a` 分支的 IMP 后台线与本 worktree 相互独立，提交前需再次 `git status/log` 核验。
4. `dist/`、`node_modules/`、`tests/reports/*.log`、`docs/assets/task-b-nas-*.png` 均被 gitignore，未纳入提交；`tests/reports/` 日志仅留盘作为本地验证证据。
5. 本次未改 `src/server.ts` 运行时安全逻辑；若真机启动仍有缺陷，应先保留 `var/logs/app.log` 与 `lifecycle.log` 再单独排查，不在本修复线擅自改动安全/鉴权代码。
