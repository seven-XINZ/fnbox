# T4 Docker rebuild 纳入 Procedure

状态：DONE

## 目标

把容器重建从“路由直接执行”改为四阶段：预览 → 一次性计划 → 执行 → 回滚。执行必须携带预演返回的 `planId` 和 `confirm`；跳过确认词、复用计划、预演后容器变化都必须拒绝并留审计。

## 实现

- `server/lib/procedure.js` 保留为兼容入口，实际实现移到 `server/lib/procedure/index.js`；新增 `server/lib/procedure/kinds/docker.rebuild.js`。
- 预览：`POST /api/docker/:id/rebuild/preview`（`docker.read`，只读 Token 可用），复用 `dockercli.rebuildContainer(dryRun:true)` 的完整校验，返回容器快照 `id`、参数、敏感值打码后的命令预览、计划 `planId/confirm/expiresAt`。
- 计划：绑定 `kind=docker.container.rebuild`、目标容器、参数与预演快照哈希；一次性、默认 10 分钟过期。
- 执行：`POST /api/docker/:id/rebuild` 只接受 `planId + confirm=REBUILD_CONTAINER`；执行前再次 inspect，容器 ID 变化返回 `EPLANSTALE`；实际 stop/rename/create/start/rm 与失败回滚仍由 `dockercli.rebuildContainer` 完成。
- 回滚：`dockercli` 内部失败时恢复旧容器名并启动旧容器；错误响应新增 `planId`、`rollback:{rolledBack,oldName,oldId}`，路由在失败时写 `重建容器失败` 审计（`result=failed`、`danger=true`、`after.code/planId/rollback`）。
- 兼容：显式 `dryRun:true` 调旧 `/rebuild` 仍只返回预检，不直接执行；前端改为先调 `/rebuild/preview`，保存计划后执行。
- 权限：`/rebuild` 恢复 `docker.container.destructive`；预览单列 `docker.read`，避免只读 Token 因执行权限被误挡。

## 验收

- `npm run check` 167/167。
- `npm test` 168/168。
- `npm run arch` 4/4。
- `npm run nav` 13/13（`admin POST /api/docker/x/rebuild` 仍解析为 destructive）。
- `npm run api:check`：254 路由 / v1 61 条 / 57 路径 / 85 错误码通过；`npm run api:tamper` 反断言通过。
- `node scripts/docker-accept.mjs` 79/79，覆盖预演生成计划、跳过确认词 400 EPERM、按计划重建、启动失败 `EREBUILD` 且响应带回滚快照。
- `node scripts/procedure-accept.mjs` 21/21，新增 Docker 重建跳过确认词拒绝 + `重建容器失败` 审计断言。
- `node scripts/accept-token-negative.js` 12/12，只读 Token 可调 `/rebuild/preview`，执行仍 403 `READONLY`。

## 边界

- 回滚仍由 `dockercli` 单点完成，Procedure 只持久化计划与审计回滚快照，不引入第二套容器操作路径。
- `/rebuild/preview` 不写审计（只读）；执行成功/失败均写审计。
- 旧路径保留到 2.0，未删除任何现有 API。
