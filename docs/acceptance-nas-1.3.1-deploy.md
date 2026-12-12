# fnbox 1.3.1 NAS 真机部署与 fnpack 源同步验收

- 日期：2026-12-12（UTC+8）
- NAS：`xinz-fnos`，x86_64，Debian 12，Node.js `v22.22.2`
- 应用入口：飞牛应用中心网关模式，Unix Socket `/vol1/@appcenter/fnbox/app.sock`
- 分支：`feat/fnbox-ai-batch`
- 部署包：`/vol1/1000/fnbox_1.3.1_x86.fpk`
- 本地提交：`ccd8032`、`9ffd27a`、`bf06059`、`7efd7ac`、`a111e83`

## 1. 结论

fnbox 1.3.1 x86 包已通过飞牛应用中心正式 FPK 卸载/重装路径部署到 NAS。卸载 1.3.0 时保留数据与配置，1.3.1 安装后进程、Socket、健康检查、35 个导航页面和飞牛应用商店页面均正常。

此前两个 fnpack 源在 1.3.0 上同步失败：

```text
Invalid IP address: undefined
```

1.3.1 包含 `7efd7ac fix(appstore): 修复 fnpack 域名同步 DNS 回调`。安装后使用既有源记录重新同步，未重复创建同源记录；两个源均转为 `success`，缓存文件和 UI 状态一致。

本次只执行 fnbox 应用自身的卸载、安装、只读冒烟和 fnpack 源同步；未执行 NAS 真实 restic 备份、恢复、远端仓库写入或 backrest 生产操作。

## 2. 卸载前备份

备份目录：

```text
/vol1/@appdata/fnbox/deploy-backup/pre-uninstall-1.3.1-20261212-030043/
```

| 文件 | 大小 | SHA256 |
|---|---:|---|
| `app-before-uninstall.tgz` | 7.5M | `c4759f4548e1df8f8a5ac3419200535dc01d6406d56ebcd4ffe17eb5533d1367` |
| `data-full-before-uninstall.tgz` | 98M | `6f4c5d84d7e200ed9a6429d6e143a9e32400c877415e7a678256d4b8fe81e04e` |
| `appconf-before-uninstall.tgz` | 1.1K | `57ecb3b13a8f6f6d58c8e03335a365d2ee914f7d56d00ecf8ad6cb8333342d5c` |
| `data-critical-before-uninstall.tgz` | 467B | `a84d536e4687d6286d3eaa6137768719abdbb444082d2b66cf18ee3bb9ad7c89` |
| `settings.json` | 1.7K | `8ec31222c1d9ffc33b255d54290b6cb6ae591c63a1bc3d542dfb2a883b0bed16` |

`SHA256SUMS` 已在 NAS 上校验，归档与清单一致。备份路径另存于 `/tmp/fnbox-latest-uninstall-backup.txt`。

## 3. 卸载与安装过程

### 3.1 1.3.0 卸载

飞牛应用中心中先停止 fnbox，再通过“启用”旁下拉菜单选择“卸载”。主确认弹窗后，数据处置保持默认“保留数据（推荐）”，最后确认卸载。

生命周期日志：

```text
2026-12-12T04:26:12+08:00 stop pid=550913
2026-12-12T04:27:24+08:00 uninstall_init keep_data=keep
2026-12-12T04:27:24+08:00 uninstall_callback
```

卸载后读回：

- `/vol1/@appcenter/fnbox` 应用目录已删除。
- fnbox 进程和 `/vol1/@appcenter/fnbox/app.sock` 消失。
- `/vol1/@appdata/fnbox/fnpack-sources.json` 保留。
- `/vol1/@appconf/fnbox/settings.json` 保留。

### 3.2 1.3.1 安装

安装包：

```text
/vol1/1000/fnbox_1.3.1_x86.fpk
SHA256: 3ba60c4e594e435c93ddae70a03b869f475730b268e9caa9dfe802459646fd24
```

浏览器安装路径：

1. 应用中心 → 手动安装 → 从 NAS 添加。
2. 选择 `/vol1/1000/fnbox_1.3.1_x86.fpk`。
3. 确认未签名 FPK 安全提示，选择“继续安装”。
4. 确认系统依赖 `nodejs_v22`；NAS 已有 Node.js v22 运行时。
5. 访问方式保持“网关（推荐，仅 Unix Socket）”。
6. AI 配置步骤未重新填写密钥；安装回调保留既有 `settings.json`。
7. 高危确认步骤未输入新口令并进入下一步；安装回调确认保留既有设置。
8. 最终应用设置保持“普通用户文件授权”开启，点击“安装”。

安装完成后应用中心详情显示：

- 当前版本：`1.3.1`
- 来源：手动安装
- 安装位置：存储空间1
- 操作按钮：打开、应用设置、卸载

生命周期日志：

```text
2026-12-12T04:29:19+08:00 install_init: keep existing settings
2026-12-12T04:29:20+08:00 install_callback
2026-12-12T04:29:25+08:00 start pid=605915 mode=gateway
```

## 4. 安装后冒烟读回

### 4.1 进程、版本与 Socket

```text
605915 /usr/bin/node /vol1/@appcenter/fnbox/server/dist/index.js
1.3.1
srw-rw-rw- 1 fnbox fnbox 0 Dec 12 04:29 /vol1/@appcenter/fnbox/app.sock
```

健康检查：

```json
{"ok":true,"version":"1.3.1","uptime":14.2146293}
```

### 4.2 导航与日志

`GET /app/fnbox/api/v1/nav` 返回 `ok=true`：

- 8 个导航分组。
- 35 个页面。
- 分组：总览、AI、应用、运行、媒体与文件、基础设施、安全、系统与设置。

`/vol1/@appdata/fnbox/logs/app.log` 末尾出现 `v1.3.1` 启动记录；最近 300 行中未发现 `error`、`invalid IP`、`uncaught`、`unhandled` 或 `failed` 记录。

### 4.3 会话与配置保留

`GET /app/fnbox/api/v1/session` 返回：

- 主体：`uid=1000`、`username=seven`、`isAdmin=true`、`source=gateway`。
- 版本：`1.3.1`。
- 既有 AI 配置仍在，API Key 仅以 `••••••` 脱敏返回。
- 会话 Cookie 与 CSRF Cookie 正常签发。

## 5. fnpack 源同步验收

使用既有源 ID 调用同步接口，未重复 POST 创建同源记录：

```text
POST /app/fnbox/api/v1/appstore/fnpack-sources/5e050deb45625295/sync
POST /app/fnbox/api/v1/appstore/fnpack-sources/f2aa64b3b47b2529/sync
```

| 源 ID | 源名称 | 同步状态 | 应用数 | API cacheSha256 | 缓存文件 | 文件 SHA256 |
|---|---|---:|---|---|---|
| `5e050deb45625295` | `tnnevol/fn-os-apps` | `success` | 192 | `57154002f7cd98c1694a6f337535baf838bb96bc7b98142723a0dfae3b4d1939` | `/vol1/@appdata/fnbox/sources/5e050deb45625295.json`，254,541 bytes | `519b46cf87700cd3f1475db4c9b3db9a215d8b0a6b24436b5d55d6a234f9aa92` |
| `f2aa64b3b47b2529` | `EWEDLCM/FnDepot` | `success` | 4 | `bf5103590d6dcc36927236669800a5f1fb5d762e0803fcc672eb0e2c893f7518` | `/vol1/@appdata/fnbox/sources/f2aa64b3b47b2529.json`，6,613 bytes | `c3145272fae96fdaf9a6d6063833a96d96f9e457adb34b51f0b7255a2248bbb2` |

说明：`cacheSha256` 是源状态接口返回的规范化缓存内容摘要；磁盘 JSON 文件包含缓存信封，因此文件整体 SHA256 与 `cacheSha256` 不同。

缓存接口：

```text
GET /app/fnbox/api/v1/appstore/fnpack-sources/5e050deb45625295/cache
GET /app/fnbox/api/v1/appstore/fnpack-sources/f2aa64b3b47b2529/cache
```

均返回 `ok=true`，`data.cache.apps` 数量分别为 192 和 4。

## 6. UI 证据

### 6.1 fnpack 源管理

飞牛应用商店 → 源管理页面显示两个源均为“已同步”，并展示应用数量、同步时间和缓存摘要。

![fnbox 1.3.1 fnpack 源同步成功](assets/task-b-nas-131-fnpack-sources-success.png)

### 6.2 1.3.1 仪表盘

fnbox 1.3.1 网关 iframe 仪表盘可正常打开，侧边栏、天气卡片、体检入口和快捷操作均渲染。

![fnbox 1.3.1 仪表盘](assets/task-b-nas-131-dashboard.png)

## 7. 回滚路径

如 1.3.1 出现问题，可按以下顺序回滚：

1. 使用 `/vol1/1000/fnbox_1.3.0_x86.fpk` 重新安装 1.3.0。
2. 如需恢复卸载前状态，停止 fnbox 后使用 `/vol1/@appdata/fnbox/deploy-backup/pre-uninstall-1.3.1-20261212-030043/` 中的应用、数据和配置归档。
3. 不删除 `/vol1/1000` 下用户已有的 FPK 文件。
4. 回滚后重新检查进程、Socket、`/api/health`、导航和 fnpack 源状态。

## 8. 边界与未完成项

1. NAS 真实 restic Docker 仓库初始化、备份、快照、恢复、删除、SFTP/WebDAV/S3 远端仓库和 backrest 只读验收尚未执行；这些属于生产写操作，需要单独明确授权。
2. ARM 架构 FPK 已在本地构建并校验，但本次只在 x86_64 NAS 安装。
3. 五个本地提交尚未 push 到 GitHub：`ccd8032`、`9ffd27a`、`bf06059`、`7efd7ac`、`a111e83`；push 需要单独授权。
4. 本次“将 fnpack 源贴到 GitHub”的落地结果是在 NAS fnbox 运行时数据中登记并成功同步两个 GitHub Raw `fnpack.json` 源；源记录不是 Git 仓库内静态文件。若还要求把源配置或代码提交并推送到 GitHub，需要明确授权后再执行。
