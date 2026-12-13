# fnbox NAS 恢复记录（2026-12-14）

## 结论

2026-12-14 00:36（UTC+8）已将 NAS 上的 fnbox 恢复为 **1.5.2 running**。应用数据、设置、密钥、证书、SSH 主机、AI 会话、计划与审计目录均已从安装前备份恢复；健康检查返回 `{"ok":true,"version":"1.5.2"}`。

本次恢复没有使用 1.5.3 包继续强装，避免在应用中心 CLI 异常状态下重复触发卸载/回滚。1.5.3 代码修复仍保留在本地提交 `f9f177c`，尚未部署到 NAS。

## 事故经过

1. 00:25 只读检查时，NAS fnbox 为 stopped，进程不存在；`/vol1/1000/backups/fnbox_1.5.3_x86_test.fpk` 与本地 1.5.3 包 SHA256 一致。
2. 执行 `appcenter-cli install-fpk /vol1/1000/backups/fnbox_1.5.3_x86_test.fpk` 后，CLI 输出 `Application [fnbox] is installed.`，但后续核验仍显示 1.5.2 stopped，`/vol1/@appcenter/fnbox/package.json` 仍是 1.5.2，应用中心日志没有真实升级记录。该输出只能证明 FPK 被解包/识别，不能作为升级成功依据。
3. 改用 `appcenter-cli install-local -d /vol1/appcenter-downloads/fnbox-1.5.3-tpk -a yes` 后，CLI 先卸载旧 1.5.2，随后在签名风险确认后返回 `code 10237` 并回滚；`/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox` 被删除。
4. 对既有 1.5.2 暂存目录 `/vol1/appcenter-downloads/fnbox-1.5.2-tpk` 复现 `install-local`，同样在签名风险确认后返回 `code 10237`。因此该 CLI 路径在当前 fnOS 状态下不可作为恢复手段。

## 恢复前备份

以下备份在事故前已生成，并通过 `tar -tzf` 完整性检查：

- 应用目录：`/vol1/1000/backups/fnbox-app-pre-1.5.3-20261214-001602.tgz`（约 7.6M，顶层 `fnbox/`）
- 应用数据：`/vol1/1000/backups/fnbox-data-pre-1.5.3-20261214-001602.tgz`（约 1.7G，顶层 `fnbox/`）
- 更早的 appconf 备份：`/vol1/1000/backups/fnbox-pre-fpk-fix-20261213-194912/appconf-fnbox.tar`

数据备份中包含 `secrets.key`、`certs/`、`ssh-hosts.json`、`ai-sessions.json`、`plans.json`、`audit/`、`backups/`、`logs/`、`native-cli/` 等关键内容。

## 实际恢复步骤

### 1. 用 install-fpk 全新安装 1.5.2

在应用已不存在的状态下执行：

```bash
sudo -n appcenter-cli install-fpk /vol1/1000/backups/fnbox_1.5.2_x86_signed.fpk
```

CLI 返回 `Installation complete. Use appcenter-cli start fnbox to launch the application.`，随后 `appcenter-cli list` 显示 fnbox 1.5.2 starting，健康检查通过。

### 2. 停止应用并恢复数据目录

```bash
sudo -n appcenter-cli stop fnbox
sudo -n tar -xzf /vol1/1000/backups/fnbox-data-pre-1.5.3-20261214-001602.tgz -C /vol1/@appdata/
sudo -n chown -R fnbox:fnbox /vol1/@appdata/fnbox
```

恢复后核验到：

- `secrets.key`、`ssh-hosts.json`、`ai-sessions.json`、`plans.json`、`cert-meta.json`、`sites-meta.json`、`fnpack-sources.json`、`appstore-sources.json` 均存在。
- `certs/` 36 个文件、`audit/` 5 个文件、`backups/` 19 个目录、`native-cli/` 4 个文件。
- 属主恢复为 `fnbox:fnbox`，密钥与 SSH 主机文件权限为 `600/700` 级别。

### 3. 恢复 appconf 设置

运行进程环境确认：

```text
TRIM_APPDEST=/vol1/@appcenter/fnbox
TRIM_PKGVAR=/vol1/@appdata/fnbox
TRIM_PKGETC=/vol1/@appconf/fnbox
TRIM_SERVICE_PORT=8621
FNBOX_ACCESS_MODE=gateway
```

`/vol1/@appconf/fnbox` 在卸载后为空。数据备份内的 `fnbox/backups/1.5.0/settings.json` 与 12 月 13 日 appconf 备份中的设置元数据一致（`updatedAt=2026-12-11T13:17:33.817Z`，含管理员密码哈希、AI 主备配置与 T5 配置），因此恢复到：

```bash
sudo -n appcenter-cli stop fnbox
sudo -n sh -c 'tar -xOf /vol1/1000/backups/fnbox-data-pre-1.5.3-20261214-001602.tgz \
  fnbox/backups/1.5.0/settings.json > /vol1/@appconf/fnbox/settings.json'
sudo -n chown fnbox:fnbox /vol1/@appconf/fnbox/settings.json
sudo -n chmod 600 /vol1/@appconf/fnbox/settings.json
sudo -n appcenter-cli start fnbox
```

### 4. 恢复后验证

- `appcenter-cli list`：`fnbox 1.5.2 running nodejs_v22`
- Unix socket 健康检查：`curl --unix-socket /vol1/@appdata/fnbox/app.sock http://localhost/app/fnbox/api/health` 返回 1.5.2。
- Unix socket 根路径可返回 fnbox 前端 HTML。
- 进程为 `/usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js`，运行用户 `fnbox`。
- 最近生命周期日志出现 `start pid=1609499 mode=gateway root=/vol1/@appcenter/fnbox`。

## 经验与后续升级约束

1. **`install-fpk` 的 `installed` 文案不能作为升级成功证据。** 已安装/停止场景下它可能只解包 FPK；必须同时核验 `appcenter-cli list`、`status`、`/vol1/@appcenter/fnbox/package.json`、健康检查和生命周期日志。
2. **当前不要继续使用 `install-local` 做 CLI 升级。** 它会先执行真实卸载，再在本机安装阶段返回 `code 10237` 并回滚；1.5.2 与 1.5.3 暂存目录均复现。
3. 后续升级前必须额外备份 `/vol1/@appconf/fnbox`，不能只备份 `@appcenter` 与 `@appdata`。
4. 升级前备份顺序固定为：应用目录、数据目录、appconf 设置目录；备份后必须 `tar -tzf` 验证完整性。
5. 若再次出现应用中心 CLI 异常，优先使用“`install-fpk` 全新安装 + 停止后恢复 `@appdata` 与 `@appconf` + 启动验证”的已验证恢复路径。
6. 1.5.3 部署前应先合并 `fix/site-docker-1.5.3` 与 `feat/fnbox-ai-batch`，完成全量测试和构建；部署时不得把 CLI 输出当作成功，必须以版本号、健康检查、前端资源和关键页面真机冒烟为准。
