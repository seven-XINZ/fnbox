# fnbox 运行手册

## 安装与升级

1. 在飞牛应用中心开启“允许手动安装”。
2. 上传对应架构的 `dist/fnbox_<version>_x86.fpk` 或 `dist/fnbox_<version>_arm.fpk`。
3. 安装向导选择 `gateway`（推荐）或 `port` 访问模式。
4. 首次安装设置至少 8 位管理员确认口令；AI 配置可留空。
5. 安装完成后从飞牛桌面 fnbox 图标进入，或访问 `/app/fnbox/`。

命令行安装：

```bash
appcenter-cli install-fpk fnbox_1.0.0_x86.fpk -e install.env
appcenter-cli start fnbox
appcenter-cli status fnbox
```

`install.env` 示例：

```bash
wizard_access_mode=gateway
wizard_service_port=8621
wizard_ai_enabled=false
wizard_ai_provider=none
wizard_admin_password=<至少 8 位>
```

升级时 `cmd/upgrade_init` 会备份 `etc/settings.json` 到 `var/backups/<旧版本>/`；已有设置和管理员口令默认保留。

> 1.5.0 FPK 已改为**直铺自包含布局**（FPK 根即含 `server/dist/index.js`、`server/public/index.html`、`server/bin/`），全新安装无需安装期解压；`cmd/install_init` 与 `cmd/main` 仍保留对旧嵌套 `app.tgz` 的幂等解压兜底。全新安装模拟、x86/ARM 真机清单与备份回滚见 `docs/fpk-1.5.0-audit-fix.md`。

## 1.0.0 版本号重置与降级安装预案

1.0.0 是正式版版本号重置，数值上低于历史 3.8.0。若飞牛应用中心拒绝覆盖安装：

1. 先备份应用目录和数据目录：

```bash
tar --exclude='fnbox/app.sock' -czf /vol1/@appdata/fnbox/deploy-backup/app-before-1.0.0.tgz -C /vol1/@appcenter fnbox
tar -czf /vol1/@appdata/fnbox/deploy-backup/data-before-1.0.0.tgz -C /vol1/@appdata fnbox
```

2. 优先尝试应用中心手动安装 1.0.0 FPK。
3. 若明确提示版本降级且无法覆盖，使用飞牛应用中心卸载 fnbox；`cmd/uninstall_init` 默认保留 `@appdata/fnbox` 数据。
4. 重新安装 1.0.0 FPK，确认 `/vol1/@appdata/fnbox` 未被删除。
5. 启动后检查 `/api/health`、`/api/v1/nav`、会话和关键页面。
6. 若数据目录异常，停止应用并从 `deploy-backup` 恢复 `etc/settings.json`、`var/` 与业务 JSON。

## 生命周期

| 脚本 | 作用 |
| --- | --- |
| `cmd/install_init` | 创建目录，写入默认设置；已有设置不覆盖；开头幂等执行 `ensure_app_files`（旧 FPK 仅内嵌 app.tgz 时安全解压到直铺/嵌套目录） |
| `cmd/install_callback` | 安装完成记录 |
| `cmd/main` | 读取设置，启动 Node；pid 写入 `var/app.pid`；启动前再次兜底解压，入口仍缺失时打印 `ls -la $APP_DIR` 并非零退出 |
| `cmd/status` | 运行返回 0，未运行返回 3 |
| `cmd/stop` | 优雅停止，清理 socket 与 pid |
| `cmd/config_init` / `cmd/config_callback` | 配置向导前后校验 |
| `cmd/upgrade_init` | 备份 `etc/settings.json` 到 `var/backups/<旧版本>/` |
| `cmd/upgrade_callback` | 归一化设置字段 |
| `cmd/uninstall_init` / `cmd/uninstall_callback` | 默认保留数据；选择删除时只删本应用 `var/` |

## 日志与数据

- `var/logs/app.log`：进程输出。
- `var/logs/lifecycle.log`：生命周期脚本输出。
- `var/audit/YYYY-MM-DD.jsonl`：审计记录。
- `var/changes/YYYY-MM-DD.jsonl`：变更账本。
- `var/metrics.json`：分钟粒度指标采样。
- `var/plans.json`：计划与幂等键。
- `etc/settings.json`：访问模式、AI、主题、管理员口令散列等配置，权限应为 0600。

## 生产冒烟

通过 Unix Socket 和飞牛身份头检查：

```bash
SOCK=/vol1/@appcenter/fnbox/app.sock
curl -sS --unix-socket "$SOCK" \
  -H 'x-trim-userid: 1000' \
  -H 'x-trim-username: seven' \
  -H 'x-trim-isadmin: 1' \
  http://localhost/app/fnbox/api/health
```

关键检查项：

- `/api/health` 返回 `ok=true` 且版本为 `1.0.0`。
- `/api/v1/session` 可取得 CSRF。
- `/api/v1/nav` 返回 35 个后端页面。
- `/api/v1/access-map`、`/api/v1/alerts`、`/api/v1/docker/containers` 可返回结构化数据或明确降级。
- 前端入口 `/app/fnbox/` 引用带 hash 的 `assets/index-*.js` 与 CSS。

## 常见问题

**页面提示 T1 受限**：确认应用已申请 `trim.file.*` scope，且 `TRIM_API_TOKEN` 在启动进程中存在。不要把 Token 写进前端。

**Docker 页受限**：`package` 用户通常没有 `docker.sock` 权限。优先使用飞牛原生入口、已授权 SSH 桥或应用内明确降级提示，不建议把应用改成 root。

**计划执行 412**：对象在预演后发生变化。重新读取页面并生成新计划。

**计划执行 409**：计划超过 15 分钟 TTL。重新生成计划。

**升级失败**：从 `var/backups/<旧版本>/settings.json` 恢复配置，再安装对应旧 FPK；业务数据从 `@appdata/fnbox` 备份恢复。

**SSH 主机认证失败**：在终端页重新确认主机指纹、用户名、密码/私钥和端口；诊断接口会返回认证方式、允许方法和指纹信息。

## 回滚

1. 停止 fnbox。
2. 安装备份的旧版本 FPK。
3. 如需恢复旧数据，从 `deploy-backup` 或 `var/backups` 复制 `settings.json` 与业务 JSON。
4. 检查 `/api/health` 版本、`/api/v1/nav` 和关键页面。
