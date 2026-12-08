# 核心 API v1 契约

状态：`1.16.0` 起由 `routes-manifest.json` 生成四组全量契约；字段名与错误码冻结，minor 只做兼容性增补。`1.20.1` 增加 authMatrix、Procedure 前置校验、release gate 状态与 readyz/healthz/compat 语义分层。`1.20.0` 明确 `/api/v1/*` 是全部 `/api/*` 的稳定别名：服务端剥离前缀后复用现有路由，响应层统一包 `data`；四组（Docker/文件/存储/Job）有冻结契约与快照测试，其余路径按同一 envelope 渐进纳入。`/api/*` 保留到至少 `2.0`。

> 实现说明：`1.20.0` 的别名覆盖全部 `/api/*` 现有路径，返回统一 envelope；有冻结契约与快照测试的是 Docker / 文件 / 存储 / Job 四组；`/api/v1/files/download` 与 `/api/v1/jobs/{id}/log?download=1` 是二进制/流式响应，不包 envelope。`npm run api:check` 依次生成 `routes-manifest.json`、`openapi.json` 并做 schema 驱动断言：四组 64 条操作 100% 覆盖、25 条冻结响应契约、125 个源码错误码收敛（1.20.1）。`npm run api:tamper` 删除一个响应字段后必须失败，作为 CI 反断言。运行时契约覆盖见 `npm test` 的 v1 envelope 断言。

冻结契约只包括四组：**Docker / 文件 / 存储 / Job**。其余页面接口可通过 `/api/v1/*` 调用并返回同一 envelope，但不承诺字段冻结；稳定后再逐组纳入快照测试。

## 一、通用规则

### 1.1 认证

- 浏览器：`fnbox_sid` Cookie（HttpOnly、SameSite=Lax；HTTPS 加 Secure）。写请求必须带 `x-csrf-token`。
- 脚本/Agent：`Authorization: Bearer <token>`。Token 绑定角色，可用 `permissions` 限定权限子集、`expiresAt` 设置过期；Token 请求不需要 CSRF。
- Token 过期：`401 {ok:false,code:"ETOKENEXPIRED"}`，与未登录 `UNAUTHORIZED` 区分。
- Token 权限子集外：`403 {ok:false,code:"READONLY"}`；`docker rebuild` 的预演 `POST /rebuild/preview` 对只读 Token 放行；执行 `/rebuild` 仍需 `docker.container.destructive`。
- 未登录：`401 {ok:false,code:"UNAUTHORIZED"}`。
- 无权限：`403 {ok:false,code:"READONLY"}`。
- CSRF 失败：`403 {ok:false,code:"CSRF"}`。

### 1.2 响应

成功：

```json
{ "ok": true, "data": { }, "code": null }
```

失败：

```json
{ "ok": false, "data": null, "code": "EDOCKER", "error": "Docker 不可用", "message": "Docker 不可用", "fixHint": "检查 docker 服务" }
```

约定：

- `code` 稳定，供程序判断；`message`/`error` 可读，可能随文案调整。
- 不把内部异常栈、命令原文、token 返回给调用方。
- 列表默认分页；无分页的接口在文档标明上限。
- 高危写操作必须带 `dryRun`/`preview` 或确认词，返回 `planId` 后再执行。
- 写操作支持 `Idempotency-Key`（可选）；同 key 同参数在 10 分钟内返回同一结果。

### 1.3 权限

| 域 | 读 | 日常写 | 高危写 |
| --- | --- | --- | --- |
| Docker | `docker.read` | `docker.container.write`、`docker.image.write` | `docker.container.destructive`、`docker.image.destructive`、`docker.daemon.write` |
| 文件 | `files.read` | `files.write` | `files.root.write`、`files.hard_delete` |
| 存储 | `storage.read` | — | `storage.trim` |
| Job | `jobs.read` | `jobs.write`、`jobs.run` | `jobs.clear` |

### 1.4 认证入口矩阵

`GET /api/v1/capabilities` 返回 `authMatrix`，每项固定字段：

```json
{"loginMethod":"desktopSso","enabled":true,"roles":["admin","operator","viewer"],"apiPrefixes":["/api/v1/*","/api/*"],"requiresConfirm":true}
```

四类入口：`desktopSso`、`nasBrowser`、`nasPassword`、`localAccount`。所有入口都走同一角色目录与同一 CSRF/确认词规则，不允许某一入口绕过 Procedure。会话创建时生成 `fingerprint`（source/user/ip/createdAt 的 SHA-256 截断），登录审计写入该指纹。

### 1.5 Procedure 前置校验

所有已登记破坏性写路由在进入 handler 前校验：`confirm` 非空、`requires` 为数组、所需能力可用。缺元数据返回 `412 EPRECONDITION`；缺能力返回 `412 EPRECONDITION` 并带 `missing`。被拒绝的调用写审计 `Procedure 前置校验拒绝`，本操作不执行。

`GET /api/v1/procedures` 每个破坏性项返回 `previewRequired`：为 `true` 必须有非空 `preview`；为 `false` 必须带 `previewExemptReason`。`docker.prune/preview` 返回 `idSetHash`，`POST /api/docker/prune` 必须携带同一 hash；集合变化返回 `409 EPLANSTALE`，不执行清理。

### 1.6 健康端点语义

| 端点 | 语义 | 内容 |
|---|---|---|
| `GET /api/v1/healthz` | liveness | 仅进程存活与版本，不查依赖 |
| `GET /api/v1/readyz` | readiness | `fnos/tcp/gateway/schema/ws/dataDir` + jobs/SSE/retention；`blocking` 明确阻塞项 |
| `GET /api/v1/compat` | 版本兼容 | 同一批 check id + `fixHint` + `gateState` |

契约测试断言 `readyz.checks` 的 id 集合 ⊆ `compat.checks` id ∪ `{dataDir}`。`readyz` 对 `ws`/`dataDir` 失败返回 503；release gate 缺失/过期只写 `warnings`，不阻断探活。

## 二、Docker

| 方法 | 路径 | 说明 | 权限 |
| --- | --- | --- | --- |
| GET | `/api/v1/docker` | 容器/镜像/网络/卷摘要 | `docker.read` |
| GET | `/api/v1/docker/containers` | 容器列表，`all=1` 含停止 | `docker.read` |
| GET | `/api/v1/docker/{id}/detail` | 容器详情 | `docker.read` |
| GET | `/api/v1/docker/{id}/logs?tail=200` | 日志 | `docker.read` |
| POST | `/api/v1/docker/{id}/{action}` | `start/stop/restart/pause/unpause` | `docker.container.write`（stop 归 operator，delete 归 admin） |
| POST | `/api/v1/docker/{id}/rebuild/preview` | 重建预检，返回 `planId/confirm/expiresAt`；只读可用 | `docker.read` |
| POST | `/api/v1/docker/{id}/rebuild` | 按计划重建，必须 `planId + confirm=REBUILD_CONTAINER`；`dryRun:true` 兼容为预检 | `docker.container.destructive` |
| POST | `/api/v1/docker/images/pull` | 拉取镜像 | `docker.image.write` |
| GET | `/api/v1/docker/images/{id}/remove-preview` | 删除前预演：标签、引用容器、磁盘占用 | `docker.read` |
| POST | `/api/v1/docker/images/{id}/remove` | 删除镜像，必须 `confirm: REMOVE_IMAGE` | `docker.image.destructive` |
| GET | `/api/v1/docker/prune/preview?kind=` | 清理预演，不写 | `docker.read` |
| POST | `/api/v1/docker/prune` | 按 ids + `idSetHash` 清理；漂移返回 `EPLANSTALE` | `docker.image.destructive` |

重建预检响应：

```json
{
  "ok": true,
  "preview": true,
  "id": "容器快照 ID",
  "name": "demo",
  "image": "nginx:alpine",
  "commandPreview": "docker create --name demo ...",
  "changes": { "image": { "from": "nginx:1.25", "to": "nginx:alpine" } },
  "warnings": [],
  "planId": "一次性计划 ID",
  "confirm": "REBUILD_CONTAINER",
  "expiresAt": 1790000000000
}
```

执行成功返回 `{ok:true,data:{...}}`；失败额外返回 `planId` 与 `rollback`，并写 `重建容器失败` 审计。

## 三、文件

| 方法 | 路径 | 说明 | 权限 |
| --- | --- | --- | --- |
| GET | `/api/v1/files?scope=fnos&path=/...` | 列目录 | `files.read` |
| GET | `/api/v1/files/scopes` | 三档 scope 说明 | `files.read` |
| GET | `/api/v1/files/stat?path=...` | 元信息 | `files.read` |
| POST | `/api/v1/files/write` | 写文本，body `{scope,path,content,override}` | `files.write`；root/all 需 `files.root.write` |
| POST | `/api/v1/files/mkdir` | 建目录 | 同上 |
| POST | `/api/v1/files/rename` | 重命名 | 同上 |
| POST | `/api/v1/files/delete` | 默认进回收站；`hard:true` 需文件名确认 | `files.write` / `files.hard_delete` |
| POST | `/api/v1/files/restore` | 从回收站恢复 | `files.write` |
| GET | `/api/v1/files/download?path=...` | 下载 | `files.read` |

规则：

- `scope` 只允许 `fnos/root/all`；`root/all` 仅 admin。
- 路径必须 resolve 在 scope 根内；symlink 与危险目录按现有 `GUARDED` 规则拒绝。
- 写后必须能通过 `stat` 或 `read` 读回；审计记录路径与大小。

## 四、存储

| 方法 | 路径 | 说明 | 权限 |
| --- | --- | --- | --- |
| GET | `/api/v1/storage` | 卷、块设备、SMART 可用性 | `storage.read` |
| GET | `/api/v1/storage/smart?device=/dev/sda` | SMART | `storage.read` |
| GET | `/api/v1/storage/pools` | fnOS 存储池；未连接返回 `available:false` | `storage.read` |
| POST | `/api/v1/storage/trim` | TRIM，body `{mount}` | `storage.trim`（admin） |

TRIM 必须确认词 + 审计；执行后返回命令输出和成功状态。

## 五、Job

| 方法 | 路径 | 说明 | 权限 |
| --- | --- | --- | --- |
| GET | `/api/v1/jobs?state=&type=&limit=` | 列表 + running/queued | `jobs.read` |
| POST | `/api/v1/jobs` | 创建任务，body `{type,title,resourceKey,idemKey,timeoutMs,durationMs}` | `jobs.write` |
| GET | `/api/v1/jobs/{id}` | 详情 + 日志尾 | `jobs.read` |
| GET | `/api/v1/jobs/{id}/log?tail=200&download=1` | 日志 | `jobs.read` |
| POST | `/api/v1/jobs/{id}/cancel` | 取消 | `jobs.write` |
| POST | `/api/v1/jobs/{id}/retry` | 重试 | `jobs.write` |
| DELETE | `/api/v1/jobs/history?before=` | 清历史 | `jobs.clear`（admin） |

任务状态：`queued/running/succeeded/failed/canceled`。`resourceKey` 相同任务互斥；`idemKey` 防重复提交。

## 六、兼容承诺

- `1.15.x` 起，`/api/v1` 的路径、字段、错误码在 minor 内不破坏。
- 只新增可选字段、可选参数；不把可选变必填，不改已有字段语义。
- 废弃：先标 `deprecated` 并保留至少一个 minor，再在 major 移除；文档给迁移路径。
- 全量生成契约：[`openapi.json`](../openapi.json)，由 `scripts/extract-routes.js` + `scripts/build-openapi.js` 生成。
- 历史 17 路径 YAML：[`docs/openapi-v1.yaml`](openapi-v1.yaml)，仅作 1.15.0 冻结样本保留。
- 唯一事实源：[`routes-manifest.json`](../routes-manifest.json)。新增/删除路由后重跑 `npm run api:check`；字段重命名会同时让源码 responseKeys 与 schema 断言失败。
