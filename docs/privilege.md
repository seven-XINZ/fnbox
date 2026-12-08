# 运行身份与 Root 权限开关

fnbox 是 fnOS 上的管理助手，需要读取容器、网络、存储、日志和 root 所有的配置文件，因此 `.fpk` 采用 `run-as: root`，而不是通过 sudoers 或运行时提权。

## 安装包声明

`fpk/config/privilege`：

```json
{
  "defaults": { "run-as": "root" },
  "username": "fnbox",
  "groupname": "fnbox"
}
```

- `run-as: root`：用于 Docker CLI、磁盘 SMART/trim、系统服务、OpenResty 配置与文件管理。启动时断言 `uid=0`，失败即退出，不静默降级。
- `username/groupname`：应用自有文件和运行目录归属；不创建可登录系统用户，不写入 sudoers。
- 不声明额外 capability；不使用 `setcap`；不开放远程 root 登录。

## Root 权限开关

设置页提供「Root 权限」开关，由管理员决定是否允许应用层系统特权。默认开启，以保持安装后的完整功能。

- `GET /api/settings/security` 返回 `{ processRoot, enabled, uid, canEnable }`。
- `PUT /api/settings/security` 需要 `{ rootEnabled: boolean, confirm: 'ROOT_ON' | 'ROOT_OFF' }`；缺少或错误确认词返回 `ECONFIRM`。
- 关闭时结束全部终端会话，并写审计；已启动的后台任务和子进程不会自动回收。
- 关闭后，路由层拒绝 Docker 变更、镜像拉取、应用/媒体部署、站点/证书/数据库、备份、计划任务、更新、防护名单、终端等系统级写操作；外部命令入口统一抛 `EROOTDISABLED`，`scope=root/all` 文件访问返回 403，终端创建返回 403，`runAsRoot` 拒绝执行。
- 文件管理在 Root 关闭时仍可操作已授权的数据目录，但拒绝 `/etc`、`/usr`、`/var/lib`、`/root` 等系统路径，防止通过授权目录绕过。
- 关闭后仅保留只读监控命令（`df`、`du`、`lsblk`、`ss`、`ip` 只读查询、`ping`、`id`）与 Docker 只读子命令（`ps`、`images`、`inspect`、`info`、`logs`、`stats`、`top`、`port`、`diff`、`history`、`events` 等）。
- 该开关是应用层闸门，进程身份仍由安装包决定；真正非 root 需要非 root 安装包 + 窄特权 helper。

## 约束

- 所有外部命令只经 `server/lib/exec.js` 单点执行器，固定 basename 白名单、参数校验、超时、maxBuffer、禁止拼接 shell。
- 文件写入按 scope 判定；`/etc` 等危险目录默认 403，必须显式 override；破坏性操作需预览、数量确认、确认词和审计。
- 更新包使用 Ed25519 签名 + SHA256 校验；不自动安装、不执行远程脚本。
- MCP 工具层默认关闭，开启后只暴露只读查询；写操作仍必须走 UI 的 preview → 确认 → 执行。
- 审计 append-only，记录 uid、目标、前后状态、请求来源和 Root 开关切换。

## 验证

```bash
npm run sbom
npm run release
node scripts/verify-fpk.mjs dist/fnbox_<version>_x86.fpk
```

发布产物附 `dist/SBOM.json`，x86/ARM 使用同一套源码和固定 `SOURCE_DATE_EPOCH` 构建；`SOURCE_DATE_EPOCH` 不设置时 tar mtime 固定为 0。
