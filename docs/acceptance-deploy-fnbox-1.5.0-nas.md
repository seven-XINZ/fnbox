# fnbox 1.5.0 NAS 真机升级验收

## 1. 升级结论

2026-12-12 已将飞牛 NAS `xinz-fnos`（x86_64，内网 `192.168.3.20`，公网入口 `https://www.xinz.fun:4443`）上的 fnbox 从 `1.3.1` 升级到 `1.5.0`。升级后应用中心状态为 `running`，`package.json` 与 `/api/health` 均返回 `1.5.0`，新增“联动巡检”接口和前端 Tab 可在 NAS 真机读取 Docker 只读元数据。

本次升级只更新 fnbox 应用本身及其应用中心备份，没有启动、停止或重启 MoviePilot 栈容器，没有移动媒体文件，没有修改 MoviePilot、Emby、qBittorrent、Jackett、FlareSolverr、SubFinderPro 的配置或数据库。

## 2. 升级前备份

升级前在 NAS 上创建独立备份目录：

```text
/vol1/1000/backups/fnbox-1.3.1-pre-1.5.0-20261212-152054/
```

备份内容：

| 文件 | 内容 | SHA256 |
| --- | --- | --- |
| `appcenter-fnbox-1.3.1.tgz` | `/vol1/@appcenter/fnbox` 程序目录 | `f7a544707cbc830644271fd1c1ffd9881b9f8a84287f488dbbf512b192d486ce` |
| `appdata-fnbox-1.3.1.tgz` | `/vol1/@appdata/fnbox` 数据目录 | `288a98bb9780b8add11e85135091c42c543c7e7d6f58786bed3310e3838d56ad` |
| `appconf-fnbox-1.3.1.tgz` | `/vol1/@appconf/fnbox` 配置目录 | `57ecb3b13a8f6f6d58c8e03335a365d2ee914f7d56d00ecf8ad6cb8333342d5c` |
| `fnbox_1.3.1_x86.fpk` | 旧版安装包 | 与 NAS 原有 `/vol1/1000/fnbox_1.3.1_x86.fpk` 一致 |

应用中心升级流程还自动创建了：

```text
/vol1/@appdata/fnbox/backups/1.3.1/
```

## 3. 安装包与升级路径

上传到 NAS 的安装包：

```text
/vol1/1000/fnbox_1.5.0_x86.fpk
```

校验值：

```text
1615c2c40609569b7c94acb20c7d9aa917e72fe2be4332c4e46e4ea50e0c7b58
```

大小：`8,086,063 bytes`。

先尝试官方 CLI：

```bash
sudo appcenter-cli install-fpk /vol1/1000/fnbox_1.5.0_x86.fpk
```

CLI 输出 `Application [fnbox] is installed.`，但读回版本仍为 `1.3.1`，说明该命令在当前 NAS 环境下没有触发已安装应用升级。随后使用飞牛应用中心 Web 界面完成官方手动安装升级：

1. 打开应用中心 → 手动安装。
2. 选择“从 NAS 添加”。
3. 选择 `/vol1/1000/fnbox_1.5.0_x86.fpk`。
4. 确认未签名应用安全提示；该包为 fnbox 自有构建，SHA256 已在上传后核对。
5. 进入“安装 fnbox - 升级说明”，点击下一步。
6. 管理员口令步骤留空，保留原 fnbox 高危动作确认口令。
7. 等待“更新中”完成，应用中心弹窗自动关闭。

## 4. 升级后读回

### 4.1 应用中心与进程

```text
appcenter-cli status fnbox: running
appcenter-cli list: fnbox 1.5.0 running
/vol1/@appcenter/fnbox/package.json version: 1.5.0
process: /usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js
```

健康检查：

```json
{"ok":true,"version":"1.5.0","uptime":17.061979664}
```

### 4.2 联动巡检真机结果

通过 fnbox Unix Socket 调用：

```text
GET /api/v1/media-library/stack-inspection
```

返回：

```text
readOnly=True
dockerAvailable=True
containers=6
links=5
summary={
  total: 6,
  matched: 6,
  running: 0,
  stopped: 6,
  missing: 0,
  reachableEndpoints: 1,
  totalEndpoints: 9,
  linksOk: 0,
  linksWarn: 5,
  linksBad: 0,
  ok: 0,
  warn: 11,
  bad: 0
}
```

六个 MoviePilot 栈容器均被匹配到，但升级前就处于 `exited` 状态；巡检只报告警告，没有启动容器。五条链路均为警告，原因是目标容器未运行，符合只读巡检预期。

### 4.3 数据与配置保留

升级后以下关键数据/目录仍存在：

- `/vol1/@appdata/fnbox/secrets.key`
- `/vol1/@appdata/fnbox/plans.json`
- `/vol1/@appdata/fnbox/appstore-sources.json`
- `/vol1/@appdata/fnbox/fnpack-sources.json`
- `/vol1/@appdata/fnbox/audit/`
- `/vol1/@appdata/fnbox/ipdb/`
- `/vol1/@appdata/fnbox/backups/`
- `/vol1/@appconf/fnbox/settings.json`

升级生命周期日志显示：

```text
upgrade_init: backup /vol1/@appdata/fnbox/backups/1.3.1
uninstall_init keep_data=keep
install_init: keep existing settings
upgrade_callback: settings normalized
start pid=859014 mode=gateway
```

## 5. 浏览器验收

通过飞牛网关打开：

```text
https://www.xinz.fun:4443/app/fnbox/#/medialib
```

点击“联动巡检”后，页面显示：

- 侧边栏版本为 `v1.5.0`；
- 容器匹配 `6/6`、运行中 `0`、未运行 `6`、缺失 `0`；
- 可达端口 `1/9`；
- 链路 `0/5/0`；
- 五条链路均显示“警告”和容器 exited 详情；
- 巡检发现为 `11 警告 / 0 异常`；
- 页面未出现白屏、500 或未捕获异常。

截图证据：

```text
docs/assets/nas-fnbox-1.5.0-inspection.png
```

## 6. 边界与后续

- 本次未执行 `git push`，也未更新 GitHub Release。
- 未启动 MoviePilot 栈容器；是否启动应由管理员确认后在 fnbox Docker 页或 NAS 中执行。
- 未修改任何媒体文件、容器 Compose、MoviePilot 数据库、qBittorrent 配置、Jackett 配置或 SubFinderPro 配置。
- 若升级后需要回滚，可使用 `/vol1/1000/backups/fnbox-1.3.1-pre-1.5.0-20261212-152054/` 中的程序、数据和配置备份；恢复前应先停止 fnbox，并避免覆盖升级后新产生的审计/计划数据。
