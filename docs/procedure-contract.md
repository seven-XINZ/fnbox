# Procedure 配方契约

目标：把“预检 → 变更说明 → 执行 → 回滚/读回”变成统一能力，而不是每个页面各写一套。外部调用者操作配方，不直接操作底层命令。

## 一、通用接口

```text
POST /api/v1/procedures/{name}/preview
POST /api/v1/procedures/{name}/execute
GET  /api/v1/procedures/{runId}
```

### preview

请求：

```json
{ "input": { }, "dryRun": true }
```

响应：

```json
{
  "ok": true,
  "data": {
    "procedure": "ops.openresty.site",
    "planId": "p_...",
    "expiresAt": 1234567890,
    "summary": "更新站点 demo 的 upstream",
    "changes": [
      { "target": "/conf.d/demo.conf", "from": "...", "to": "...", "kind": "replace" }
    ],
    "warnings": [],
    "blockers": [],
    "rollback": "恢复备份并 reload",
    "requiresConfirm": "APPLY demo"
  }
}
```

`preview` 绝不写业务配置、不启动容器、不改数据库记录。`planId` 绑定输入 hash、用户、角色和一次性确认词，5 分钟过期。

### execute

```json
{ "planId": "p_...", "confirm": "APPLY demo" }
```

执行步骤：

1. 校验 `planId` 存在、未过期、输入 hash 未变、调用者角色未降级。
2. 备份目标文件/记录到 `data/backups/<procedure>/<runId>/`。
3. 原子写入（临时文件 + rename）。
4. 运行域校验（如 `openresty -t`、`docker compose config`、路径 stat）。
5. 执行变更（reload/restart/rename）。
6. 读回：检查文件、进程、端口、记录。
7. 失败时按回滚步骤恢复；回滚本身也写审计。
8. 返回 `runId`、`changes`、`readback`、`rolledBack`。

### 状态

`previewed → executing → verifying → succeeded | failed | rolled_back | expired`。

每一步写审计：`procedure`, `runId`, `planId`, 输入摘要（脱敏）、变更摘要、结果。

## 二、注册表

| 配方 | 域 | 风险 | 回滚 |
| --- | --- | --- | --- |
| `docker.container.rebuild` | Docker | 高 | 旧容器改名保留；失败删新容器并恢复旧名/运行 |
| `ops.openresty.site` | 站点 | 高 | 备份 conf/stream；`-t` 失败恢复并 reload |
| `media.library.migrate` | 媒体 | 高 | 迁移前 manifest；失败保留原目录，成功后才更新记录 |
| `apps.template.deploy` | 应用 | 中 | 失败删除本次创建的 compose/容器 |
| `files.batch.delete` | 文件 | 高 | 默认回收站；硬删必须逐项确认 |

前三个是 1.16.0 的首批目标；后续新增配方必须先登记，否则 `procedure-check` 失败。

## 三、OpenResty 配方细节

输入：

```json
{
  "siteId": "demo",
  "site": { "name": "demo", "mode": "proxy", "upstream": "http://127.0.0.1:8080" }
}
```

preview 输出：

- 生成 `siteConfig` / `streamConfig` 的 diff。
- 检查端口冲突、证书路径、upstream 可达性（可跳过）。
- 检查是否已接管 OpenResty；未接管时只允许 FnBox 自建实例。
- 返回确认词 `APPLY <siteCode>`。

execute：

1. 备份 `conf.d/<code>.conf`、`stream.d/<code>.stream.conf`，不存在则记录“新建”。
2. 写入临时文件，`rename` 到目标。
3. `docker exec <name> openresty -t`（或 `nginx -t`）。
4. 校验失败：恢复备份/删除新文件，再次 `-t`，返回 `EOPENRESTY_CONFIG`。
5. 校验成功：`-s reload`；reload 失败也回滚。
6. 读回：文件 hash、`-t` 结果、站点记录、监听端口。
7. 写审计，返回 `readback`。

不接管 1Panel 面板；只操作 FnBox 自建或被明确接管的 OpenResty 容器。

## 四、媒体库路径迁移细节

输入：

```json
{
  "deployId": "media-...",
  "from": "/vol1/media",
  "to": "/vol2/media",
  "mode": "move"
}
```

preview：

- 检查源存在、目标可写、同一文件系统（能否 rename）。
- 统计文件数/字节；生成 manifest（相对路径 + size + mtime + sha256 可选）。
- 检查容器挂载与 Compose 中的路径；生成需要改写的字段。
- 若跨文件系统，明确提示“复制 + 校验 + 切换”，不假装 rename 瞬时完成。
- 返回确认词 `MIGRATE <deployId>`。

execute：

1. 备份 Compose 与部署记录。
2. 同盘：`rename`；跨盘：`cp -a` + 抽样/全量 hash 校验。
3. 更新部署记录/Compose 中的路径。
4. 重启或重建容器（仅 FnBox 自管）。
5. 读回：容器挂载、目录文件数、媒体服务健康。
6. 失败：保留原目录，恢复 Compose/记录，删除未完成目标。
7. 审计并返回 manifest 摘要。

## 五、安全约束

- 配方默认拒绝未登记名称；`/api/v1/procedures` 只暴露白名单。
- `preview` 与 `execute` 都必须有权限键；execute 需要对应 `.write`/`.destructive`。
- `planId` 一次性；重复执行返回 `409 EPLAN`（`USED`）。
- 输入 hash 变化、角色变化、目标 mtime 变化 → `EPLAN_STALE`，要求重新 preview。
- 不允许配方直接拼接 shell；所有外部命令走 `server/lib/exec.js` 白名单。
- 不做“自动安装外部项目”；配方只生成/部署用户确认过的内容。

## 六、已落地（1.15.0）

- `server/lib/procedure.js`：`planId`、10 分钟过期、一次性消费、输入 hash、确认词校验。
- **OpenResty 站点配置**：
  - `POST /api/ops/sites/:id/apply/preview` → `planId`、确认词 `APPLY <code>`、配置全文、运行态与警告。
  - `POST /api/ops/sites/:id/apply` → 备份旧 `conf.d`/`stream.d`、写入、`openresty -t` + reload、失败自动回滚旧配置并审计；无 OpenResty 容器时返回 `409 EOPENRESTY`，不做“假生效”。
- **媒体根迁移**：
  - `POST /api/media/roots/migrate/preview` → 文件数/字节/manifest hash、同盘判断、目标冲突、媒体根关联。
  - `POST /api/media/roots/migrate/apply` → 同盘 `rename`；跨盘 `cpSync` + 结构 hash 校验；成功后更新 `settings.media.roots` 与 `downloadRoot`；失败清理目标。
- 验收：`npm run accept:procedure`（18/0，含 OpenResty 校验失败回滚、计划过期、重放拒绝、同盘迁移、Compose 预检、地图诊断结构）。

后续可把 Docker rebuild 的 `dryRun` 结果也登记为同一 `planId`，但不改变现有接口兼容性。
