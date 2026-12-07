# Docker 管理功能规划

基线：FnBox `1.11.1`（P0 与 FnBox 自有 Compose 读写已落地；1.9.2 起补 Docker 配置读写）。范围只覆盖本机 Docker，不接管 1Panel，不连接远程 Docker TCP。

## 一、现状盘点

| 域 | 已有 | 缺口 |
| --- | --- | --- |
| 容器 | 列表、启动/停止/重启、删除、详情、日志快照、单次 stats、端口打开 | 删除固定 `rm -f`；`pause/unpause` 后端有、前端没入口；无批量操作；无实时日志；无重启策略/资源限制查看与修改；详情只读 |
| 镜像 | 列表（仓库/标签/大小/创建时间） | 无拉取、详情、摘要、打标签、删除；「查看」只是锚点，不是详情 |
| 网络 | 列表（名称/驱动/范围/ID） | 无创建、删除、inspect、连接容器列表；「查看」没有实际内容 |
| 数据卷 | 列表（名称/驱动/挂载点） | 无创建、删除、inspect、占用大小、引用容器检查 |
| Compose | 编排只展示 FnBox 自有栈；新建/编辑/部署/停止/重启/删除全部可读写 | 外部 Compose 不进入 FnBox 管理；容器创建向导已完成；项目日志、按服务过滤仍未做 |
| 磁盘 | `docker system df`、精确 prune 预演与按 ID 清理 | 无按项目/时间/大小筛选；无定时清理策略 |
| daemon 配置 | 读取、编辑、备份、回读、回滚、重启 | 已闭环；后续只需补配置 diff 与变更历史 |
| 观测 | 容器 change 后刷新列表 | 无 Docker events 流、无 stats 自动刷新、无健康状态和资源曲线 |

## 二、设计原则

1. **危险动作先预检**：删除容器、网络、卷、镜像前展示影响面；默认不强制、不删卷。
2. **写后必读回**：每个写操作返回后重新读取列表或详情，不能只提示「操作完成」。
3. **长任务走 Job**：镜像拉取、Compose up 不阻塞 HTTP；Job 支持进度、取消、终态。短周期状态用轮询，不强行造长连接。
4. **编排单一真源**：FnBox 编排的 compose 只存在 `data/stacks`；部署/停止/重启/删除统一走 `docker compose` + Job。外部 Compose 不进入 FnBox 编排页，FnBox 不写别人的文件。
5. **不做任意 shell**：P0/P1 不开放容器内交互式终端；如后续要做，仅管理员、一次性命令、白名单与完整审计。
6. **基础设施容器要标记**：OpenResty、1Panel、fnOS 关键容器加「受管基础设施」标签，删除/停止需额外确认。

## 三、P0：1.10.0「Docker 读写完整」（已落地）

> 2026-12-07 状态：P0 条目已实现，33 条 fake-docker 验收通过；1.11.1 扩到 54 条，见 `docs/验收-1.11.1.md`。真实 NAS 写操作仍需上线复验。

目标：容器、镜像、网络、卷四个资源域都能从页面完成常用 CRUD，且删除安全。

### 1. 容器

- 把详情抽屉升级为可操作面板：
  - 启停、重启、暂停/恢复、重命名；
  - 修改重启策略（`no` / `on-failure` / `always` / `unless-stopped`）；
  - 修改 CPU/内存限制（`docker update`）；
  - 展示健康检查、退出码、重启次数、Compose 归属；
  - 删除分「停止并删除」「强制删除」；可选删除匿名卷，默认不删。
- 删除前预检：运行状态、挂载卷、网络、Compose 项目、依赖容器。
- 日志抽屉改为 1.5 秒轮询跟随：`tail`、时间戳、自动刷新开关、下载；关闭抽屉后停止轮询。
- stats 只在容器页可见时每 2 秒刷新，不可见立即停；禁止 `setInterval` 泄漏。
- 增加搜索、状态筛选、批量启停；批量删除必须逐项确认影响。

接口建议：

```text
POST /api/docker/:id/:action        start|stop|restart|pause|unpause|rename
GET  /api/docker/:id/detail         增加健康、重启策略、资源限制、依赖
GET  /api/docker/:id/logs           tail、timestamps（前端轮询 follow）
POST /api/docker/:id/update         restartPolicy / cpus / memory
POST /api/docker/:id/remove         { force, volumes }，运行中且 force=false 返回 409
GET  /api/docker/:id/stats          单次；批量由前端聚合
```

### 2. 镜像

- 按镜像引用拉取，例如 `nginx:1.27`；进度 SSE；失败不留下半拉取标签。
- 镜像详情：ID、digest、架构、层、标签、暴露端口、Entrypoint/Cmd、使用该镜像的容器。
- 支持打标签、删除单镜像/批量；被容器引用时拒绝并列出容器。
- 「查看」改成真实详情抽屉，不再只跳锚点。

接口建议：

```text
POST /api/docker/images/pull        { ref } → jobId
GET  /api/jobs/:id                  进度与终态
GET  /api/docker/images/:id/detail
POST /api/docker/images/:id/tag
DELETE /api/docker/images/:id       ?force=false
```

### 3. 网络

- 新建 bridge 网络；可选 `internal`、子网、网关；默认不覆盖现有网段。
- 网络详情：驱动、作用域、子网、连接容器、容器别名。
- 删除前检查连接容器；有连接时 409，并列出容器。
- 内置 `bridge/host/none` 不提供删除。

### 4. 数据卷

- 新建 named volume；详情展示驱动、挂载点、创建时间、引用容器、可计算大小时显示占用。
- 删除前检查引用容器；默认不提供「强制删除被引用卷」。
- 匿名卷只在容器删除弹窗中作为可选项，且明确标注不可恢复。

### 5. UI 信息架构

保留六个主 tab，不新增一级页面：

```text
概览 | 容器 | 镜像 | 编排 | 网络 | 数据卷
```

- 每个 tab 顶部统一：搜索框、状态筛选、刷新、批量操作。
- 详情统一用右侧抽屉；危险操作统一二次确认并展示影响面。
- 空态区分「Docker 不可用」「当前没有资源」「筛选后为空」。

### 6. P0 验收

- 每个写按钮：确认 → API → 读回 → 审计；viewer 403、operator 按现有策略拒绝。
- `rm -f` 不再作为默认；运行中容器普通删除返回 409。
- 镜像/网络/卷删除被引用时必须拒绝，并给出引用对象。
- 日志抽屉关闭后停止轮询；页面切换后 stats 停止刷新。
- 新增至少 20 条 `docker-accept.mjs` 断言；本机无 Docker 时必须明确「不可用」，不能伪造成功。

## 四、P1：1.11.x–1.12.x「Compose 与镜像供应链」

> 1.11.1 已完成 FnBox 自有 Compose 编排的新建/编辑/部署/停止/重启/删除；外部 Compose 不进入 FnBox 编排页。1.12.0 已完成容器创建向导并清理 1Panel 外部入口。详见 `docs/验收-1.11.1.md`、`docs/验收-1.12.0.md`。

- Docker 页新增「编排」tab（不新开一级模块）：
  - 列出 `com.docker.compose.project`、配置文件、工作目录、服务数、状态、容器数；
  - FnBox 编排可读、可编辑、可部署、可停止、可重启、可删除；外部项目不进入本页；
  - 编辑做 `docker compose config` 校验、diff、备份、原子替换；
  - up / restart / stop；down 默认保留卷，需确认词 `COMPOSE_DOWN`；删除需 `REMOVE_STACK`，有容器 409，无容器移入 `.trash`。
  - **未做**：项目日志 `docker compose logs --tail`、按服务过滤。
- 容器创建向导（1.12.0 已完成）：镜像、名称、端口、环境变量（敏感值遮罩）、挂载、网络、重启策略、资源限制；提交前展示等价 `docker run` 命令预览；镜像/网络/名称预检，拒绝 Docker socket 与宿主根目录挂载。
- 容器「重建」：只允许修改需要重建的字段；先导出配置 JSON，重建失败保留旧容器。
- 镜像仓库：登录/登出、私有仓库拉取、镜像更新检查（本地 digest 与远端 digest 对比）。
- Docker events SSE：container start/die/health_status、image pull、network connect；接入通知中心，默认只记录不打扰。

## 五、P2：2.0.0「高级运维」

- 容器一次性 exec（非交互）：管理员、命令白名单、超时、输出截断、完整审计；默认关闭。
- Dockerfile / BuildKit 构建：构建参数、缓存、失败日志；不自动推送。
- 资源历史：容器 CPU/内存/IO 采样 24h，用于定位抖动；仍不引入 Prometheus。
- 清理策略：按项目/悬空镜像/构建缓存定时清理，只生成待确认清单，不自动执行。
- 镜像导出/导入（`docker save/load`），用于离线迁移。
- 多 Docker 主机：暂不做；当前产品边界是单台 fnOS。

## 六、明确不做

- 不接管 1Panel，不修改 1Panel 自身配置。
- 不开放远程未认证 Docker TCP，不把 `tcp://0.0.0.0:2375` 写进 daemon.json。
- 不做 Swarm/Kubernetes。
- P0/P1 不做容器内交互式 shell。
- 不在 Docker 页重复实现应用中心的模板部署；Compose 统一走现有 `runDeploy`。

## 七、实施顺序

1. 先修安全缺口：`remove` 拆分普通/强制，补预检与读回。
2. 补镜像、网络、卷的真实详情与删除。
3. 做容器详情操作、日志 SSE、stats 可见性刷新。
4. 做批量与搜索。
5. Compose 项目视图复用应用中心。
6. 镜像仓库与 events。
7. 每阶段跑 `management-accept`、`npm run check`、`npm test`、`docker-accept`。

完成 P0 后，Docker 管理才从「能看能点几个按钮」变成「每个管理域都有读取、写入、影响预检、读回和失败恢复」。

## 六、与 1Panel 的交互参考（仅借鉴，不是外部依赖）

| 1Panel 做法 | FnBox 对应 |
| --- | --- |
| 容器 / 镜像 / 网络 / 存储卷分域 | Docker 页六个 tab：概览、容器、镜像、编排、网络、数据卷 |
| 列表搜索、状态筛选、批量操作 | 当前列表搜索、容器状态筛选、容器/镜像多选与批量启停/删除 |
| 详情抽屉与资源限制 | 容器详情可改重启策略/CPU/内存；镜像/网络/卷均有真实详情 |
| 删除影响预检 | 容器删除预检、运行中 409、强制二次确认、命名卷保留 |
| 镜像拉取与标签 | 按引用拉取（Job）、打标签、删除 |
| 资源监控 | 统计卡 8 秒刷新；单容器 stats 仍为按需读取 |

仍未实现的能力：Compose 项目日志、私有仓库、镜像更新检查、Docker events、交互式终端；容器创建向导已在 1.12.0 落地，FnBox 自有 Compose 编排已在 1.11.1 落地。
