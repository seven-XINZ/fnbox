# 部署与运维说明

## 1. 安装

1. 应用中心 → 手动安装 → 选择 `dist/fnbox_1.15.1_x86.fpk`（ARM 设备选 `_arm`）。
2. 安装向导可填访问密码，留空则不启用登录。
3. 安装完成后桌面出现「fnbox」图标，点击进入。
4. 在「应用设置 → 可访问的文件」中授权需要管理的目录；文件管理只在这些目录内工作。

### 升级已有实例

- 自动更新走 `server/routes/update.js`：下载校验后的 fpk，解包到临时目录，`appcenter-cli install-local -d <stage> -a yes -v 1`；会卸载旧包后重装，`/vol1/@appdata/fnbox` 数据保留。
- `appcenter-cli install-fpk` 对已安装实例是 no-op：返回 `Application [fnbox] is installed.`，即使先 `stop` 或加 `-v 1` 也不覆盖。目标机 1.15.0 → 1.15.1 已复现，手动升级请用 `install-local`。
- 升级后浏览器可能仍缓存旧 `app.css`；强制刷新（Ctrl/Cmd+Shift+R）一次，或禁用缓存重开页面。


## 2. 存放位置

| 内容 | 位置 |
| --- | --- |
| 应用本体 | `TRIM_APPDEST`（通常 `/var/apps/fnbox/target`） |
| 运行数据 | `TRIM_PKGVAR`（`/var/apps/fnbox/var`） |
| 配置 | `TRIM_PKGETC`（`/var/apps/fnbox/etc`） |
| 网关 socket | `${APPDEST}/app.sock` 与 `${VAR}/app.sock` 双候选 |
| 应用日志 | `${VAR}/app.log` |

## 3. 启停

```bash
/var/apps/fnbox/cmd/main stop
/var/apps/fnbox/cmd/main start
/var/apps/fnbox/cmd/main status   # 0 运行中 / 3 未运行
```

启动失败时，失败原因与最近 30 行日志会写入 `TRIM_TEMP_LOGFILE`，应用中心会弹窗提示。

## 4. 管理员权限与登录

推荐顺序：

1. 先安装，用安装向导设置本机访问密码（兜底）。
2. 进入「设置 → fnOS 原生接口」，填 NAS 地址、端口 5666、**管理员账号**，测试并连接。
3. 退出，用同一个飞牛管理员账号在登录页登录，顶栏会显示「管理员」；普通账号登录则为「只读」，写按钮会提示且服务端返回 403。

注意：

- 面板进程以 root 运行（`fpk/cmd/main` 启动断言 uid=0）；管理员权限仍用于「调用 fnOS 管理员接口」，系统命令统一经 `server/lib/exec.js` 白名单执行器。
- 登录校验使用临时连接，不保存用户密码，也不会把每个用户的令牌落盘。
- 若 fnOS 不可达且没有设置本机密码，可在 SSH 执行
  `node /var/apps/fnbox/target/server/lib/set-password.js /var/apps/fnbox/etc/auth.env <新密码>`
  恢复访问，再回设置页排查连接。

## 5. 常见问题

**打不开页面 / 一直转圈**
先看 `/var/apps/fnbox/var/app.log`。常见原因：Node 依赖未安装（`nodejs_v22`）、应用目录不可写（网关建不了 `app.sock`）、端口被占用。

**文件管理提示「不在授权范围」**
到「应用设置 → 可访问的文件」添加目录；或在该应用的设置页「存储授权」里手工补充（系统授权优先）。

**Docker 页面显示不可用**
容器特性需要本机 Docker 守护进程运行。应用以 root 运行，可直接访问 `/var/run/docker.sock`；确认 Docker 服务本身已启动。

**SMART 显示「未安装」**
在应用中心安装 `smartmontools`；读盘还需要 `disk` 组权限。

**「结束进程」失败**
应用以 root 运行仍失败时，检查目标进程是否受保护、pid 是否已变化，以及执行器返回的错误。

**fnOS 原生接口连接失败**
默认端口 5666、账号需为管理员。若系统关闭了 WebSocket 接口，仅影响「用户 / 应用 / 存储池」的原生数据，其余本地功能照常。

## 6. 升级与卸载

- 升级：直接安装新版本 `.fpk`，`var` 与 `etc` 保留；`upgrade_init` 先停服务，`upgrade_callback` 只补目录不覆盖配置。
- 旧手工部署实例：若 `appcenter-cli install-fpk` 返回 `Application [fnbox] is installed.` 但版本未变，说明 App Center 只识别到已安装记录而不覆盖；用 `install-local` 先卸载再安装，或在 App Center 界面点升级。`/vol1/@appdata/fnbox` 数据目录会保留。
- 卸载：默认保留数据；卸载向导选择「删除所有应用数据」才会清理 `var` / `etc`（有路径白名单保护）。
- 已同步的备份文件、媒体文件永远不会被卸载流程删除。

## 7. 手动校验安装包

```bash
tar -tzf dist/fnbox_1.15.1_x86.fpk | head -30
tar -xOzf dist/fnbox_1.15.1_x86.fpk manifest | grep checksum
tar -xOzf dist/fnbox_1.15.1_x86.fpk app.tgz | md5sum   # 应等于上面的 checksum
```
