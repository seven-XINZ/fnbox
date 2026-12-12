# 任务 B 验收记录：restic/backrest 备份同步

- 分支：`feat/fnbox-ai-batch`
- 版本：`1.3.0`
- 日期：2026-12-12
- 范围：备份页新增 restic 快照备份子视图，保留旧 JSON 配置备份；只读对接 backrest。

## 1. 结论

任务 B 的代码、OpenAPI、前端、单元测试、集成测试、契约测试、UI 体检、云 VM 真实 restic 0.18.1 流程和双架构 FPK 均已完成。

云 VM 初始没有 `docker`、`restic` 和 `/var/run/docker.sock`。本次在云 VM 下载官方 `restic/restic:0.18.1` 静态二进制，并用一个仅用于验收的 `fake docker` 包装器把 fnbox 构造的 `docker run restic/restic:0.18.1 ...` 参数翻译为本地真实 restic 命令。该方式验证了 fnbox 的命令构造、密码文件挂载、仓库/源/恢复目录映射、JSON 解析、锁处理、恢复抽样、删除确认和审计链路；但它**不等同于 NAS 上的真实 Docker 守护进程、镜像拉取、容器隔离和 Docker socket 权限验收**。

2026-12-12 补充：fnbox 1.3.1 已在 NAS 正式卸载/重装并完成健康检查、35 页导航和 fnpack 源同步验收，详见 `docs/acceptance-nas-1.3.1-deploy.md`。NAS 生产环境的真实 Docker/restic 容器、SFTP/WebDAV/S3 远端仓库和真实 backrest 进程仍未执行；本记录不把云 VM 夹具结果表述为 NAS 生产实测。

## 2. 实现清单

### 后端

- `src/domain/restic-backup.ts`
  - Docker 运行时探测：`docker info --format {{.ServerVersion}}`；不可用时返回 `available:false, mode:'unavailable'`。
  - 本地、SFTP、WebDAV、S3 仓库配置 CRUD。
  - 仓库密码通过 `src/core/secrets.ts` 的 AES-256-GCM `seal()` 加密；列表只返回 `hasPassword` 和 `passwordMasked`。
  - 仓库初始化、连接检测、清锁。
  - 备份任务 CRUD、路径/排除规则/keep-daily/weekly/monthly/压缩策略。
  - `backup --dry-run --json` 预演；restic 输出不可解析时回退本地目录遍历并标记 `sourceWalkFallback`。
  - 真实备份、保留策略 `forget --keep-* --prune`、运行记录和审计。
  - 快照列表、单快照统计 enrichment、只读文件树。
  - 快照删除强制 `confirm === 'DELETE'`，执行 `forget <snapshot> --prune` 后回读剩余快照和本地仓库占用。
  - 恢复默认进入数据目录下 `0700` 临时目录；恢复后统计文件数/体积并按 1% 均匀抽样比对 SHA-256。
  - 恢复原路径必须选择 `original`、填写目标目录、显式 `overwriteOriginal:true` 并输入 `RESTORE`。
  - backrest 只读检测进程、配置和本地仓库快照；递归脱敏 `password/secret/token/apiKey/accessKey`，不写 backrest 数据库、配置或调度计划。
- `src/server.ts`
  - 新增 `/api/v1/restic/` 路由块；所有 restic 路由先 `requireAdmin(p)`，写操作再 `verifyCsrf(req,p)`。
- `openapi.json`
  - 新增 15 个路径对象和 8 个 schema：`ResticRuntime`、`ResticRepo`、`ResticJob`、`ResticSnapshot`、`ResticDryRun`、`ResticBackupResult`、`ResticRestoreResult`、`BackrestStatus`。

### 前端

- `web/src/api/restic-backup.ts`：restic/backrest API 封装与 TypeScript 类型。
- `web/src/pages/backups/ResticBackupPanel.vue`：
  - Docker 不可用时整页降级卡片，不展示仓库/任务写控件。
  - 仓库表格、仓库弹窗、任务表格、任务弹窗。
  - 快照表格、只读文件树弹窗、恢复演练弹窗、删除快照 `DELETE` 确认弹窗。
  - 恢复结果 JSON、dry-run 结果、backrest 只读弹窗和最近运行记录。
- `web/src/pages/TasksPage.vue`：备份 tab 内新增“配置备份 / restic 快照备份”子切换；旧 JSON 配置备份 UI 和接口保留。
- 未新增一级路由，未改变 35 个 `data-page` 契约。

### 测试

- `tests/unit/restic-backup.test.mjs`：7 个单元测试，覆盖非 root 本地仓库、密文密码、root 路径拒绝、任务预演/备份/保留策略、中断锁后 unlock 重跑、临时恢复与 1% SHA-256 抽样、原路径恢复双重确认、删除快照 `DELETE` 确认与审计、backrest 只读脱敏。
- `tests/integration.test.mjs`：新增 HTTP 集成测试，覆盖 status、无 Docker 降级、root 路径 400、仓库创建不回显密码、任务路径校验、CSRF 403、删除快照错误确认 412、原路径恢复缺确认 412、backrest 只读标记。
- `tests/contract.test.mjs`：新增 OpenAPI、服务端路由、前端面板和 API 契约检查。

## 3. 自动化验证

### 3.1 全量构建与测试

命令：

```bash
npm run build
npm test
```

结果：

- `npm run build`：成功，日志见 `docs/assets/task-b-build.log`。
- `npm test`：**112/112 通过，0 失败**；UI 基础体检 **100/100，FAIL=0，WARN=0**。
- 全量测试日志：`docs/assets/task-b-npm-test.log`。

### 3.2 任务 B 定向测试

命令：

```bash
node --test tests/unit/restic-backup.test.mjs tests/integration.test.mjs tests/contract.test.mjs
```

结果：**26/26 通过，0 失败**（7 个 restic 单元测试 + 12 个集成测试 + 7 个契约测试）。

日志：`docs/assets/task-b-targeted-tests.log`。

### 3.3 FPK 构建

命令：

```bash
npm run fpk
```

产物：

| 架构 | 文件 | 大小 | SHA256 |
|---|---|---:|---|
| x86_64 | `dist/fnbox_1.3.0_x86.fpk` | 8,007,763 bytes | `0e92e4d1ea666b20d74ce542b0c4425b06491a94fffafa08aad14a8c7f4cde84` |
| ARM | `dist/fnbox_1.3.0_arm.fpk` | 7,859,552 bytes | `0c577bcd5f5d3340cd54fecf6c542157fd24325bda74b7933e53ad5369cb4362` |

校验文件：`dist/SHA256SUMS.txt`，已执行 `sha256sum -c`，两个 FPK 均为 `OK`。FPK 内 `manifest` 已核验版本为 `1.3.0`，平台分别为 `x86` 和 `arm`。

构建日志：`docs/assets/task-b-fpk-build.log`。

## 4. 云 VM 真实 restic 流程验收

### 4.1 验收环境

- 执行用户：`uid=1234(user)`，非 root。
- restic：`restic 0.18.1 compiled with go1.25.1 on linux/amd64`。
- 云 VM 无 Docker 守护进程；使用 fake `docker` 包装器调用本地真实 restic。
- 验收源目录：`/tmp/fnbox-task-b-accept/source`，2 个文件、49 bytes。
- 验收仓库：`/tmp/fnbox-task-b-accept/repo`。
- 完整结构化结果：`docs/assets/task-b-real-restic-acceptance.json`。
- fake docker 调用记录：`docs/assets/task-b-fake-docker-calls.jsonl`。

### 4.2 建仓、预演、备份与快照

1. `GET /api/v1/restic/status` 返回 `runtime.available=true`、`mode=docker`、镜像 `restic/restic:0.18.1`。
2. 创建本地仓库成功，响应仅包含 `hasPassword=true` 和 `passwordMasked=••••••••`。
3. 初始化仓库成功，`lastTestStatus=success`。
4. 创建任务时提交 `/root` 被拒绝：

```text
HTTP 400 FNBOX_BAD_REQUEST
预演拒绝 root 专属路径：/root
```

5. dry-run 结果：`fileCount=2`、`totalBytes=49`、`durationMs=845`、`sourceWalkFallback=false`，说明真实 restic `--dry-run --json` 输出可解析。
6. 首次真实备份成功：
   - snapshot：`38d1f8312fcff18e1935386e391c6d08f93d398cea6ddab6437b9e2ae2a99039`
   - short ID：`38d1f831`
   - `filesNew=2`、`totalBytesProcessed=49`、`durationMs=1958`
   - 保留策略 `forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune` 执行成功。
7. 快照列表返回时间、短 ID、主机、路径、标签、大小和文件数。

### 4.3 临时恢复与 SHA-256 比对

恢复到临时目录：

- 模式：`temp`
- 恢复目录：`/tmp/fnbox-task-b-accept/var/restic/restore/38d1f831-1797010225516`
- `fileCount=2`、`totalBytes=49`
- 服务端 1% 抽样：`sampled=1`、`matched=1`、`mismatches=[]`
- `durationMs=923`、`verified=true`

验收脚本另外遍历恢复目录中的全部 2 个文件并与源文件逐文件 SHA-256 比对，结果为 **2/2 匹配**：

- `a.txt`：匹配
- `sub/b.txt`：匹配

### 4.4 中断锁、清锁与重跑

1. 在源目录创建 FIFO，启动真实 restic backup；restic 创建锁后阻塞读取 FIFO。
2. `SIGKILL` 模拟中断后，仓库 `locks/` 中保留 1 个锁文件。
3. 调用清锁接口：`successfully removed 1 locks`，`locksAfterUnlock=[]`。
4. 再次执行备份成功：
   - snapshot：`129c8eb2876d8a99f0d77cc32d57004c40805dfcbeffbba7e15f1d73c2ee4fe9`
   - short ID：`129c8eb2`
   - `filesNew=0`、`filesChanged=0`、`totalBytesProcessed=49`、`durationMs=2130`

### 4.5 删除快照确认词与磁盘占用

- 错误确认词 `YES` 返回 HTTP 412：`删除快照必须输入确认词 DELETE`。
- 输入 `DELETE` 后删除 `129c8eb2...` 成功，服务端执行 `forget ... --prune`。
- 删除后快照列表仅剩 `38d1f831...`，本地仓库占用回读为 `repoBytes=3492`。

### 4.6 密码密文与审计

仓库配置文件中的密码字段为 AES-256-GCM 密文，脱敏片段：

```json
"sealed": "v1:Ch7sUnJY0N9FJnnk:GoebMBV6-dRNDTb_yBIFYg:WWCOMarjteL8RWUr"
```

验收脚本确认：

- `containsPlaintext=false`
- 存储对象中不存在明文 `password` 字段。

审计动作覆盖：

```text
restic.repo.create
restic.repo.init
restic.backup.dry-run
restic.backup
restic.restore
restic.repo.unlock
restic.snapshot.delete
```

### 4.7 backrest 只读状态

云 VM 未运行 backrest，接口返回：

- `running=false`
- `processes=[]`
- `repos=[]`
- `readOnly=true`
- 提示：fnbox 仅只读检测 backrest 进程、配置与本地仓库快照，不会写入 backrest 数据库、配置或调度计划。

真实 backrest 进程、配置和远端仓库快照读取未在云 VM 实测；单元测试与集成测试覆盖只读脱敏和 HTTP 标记。

## 5. UI 冒烟截图

### 5.1 restic 主面板

桌面端展示仓库、任务、快照、运行记录和安全说明；最近备份记录显示“成功”。

![restic 主面板](assets/task-b-restic-panel-desktop.png)

### 5.2 快照只读文件树

![快照文件树](assets/task-b-snapshot-tree-desktop.png)

### 5.3 临时恢复演练

默认恢复模式为临时目录，明确提示不覆盖原路径。

![临时恢复弹窗](assets/task-b-restore-modal-desktop.png)

### 5.4 原路径恢复二次确认

切换到原路径后必须填写目标目录、勾选覆盖确认并输入 `RESTORE`。

![原路径恢复确认](assets/task-b-restore-original-confirm-desktop.png)

### 5.5 删除快照确认

删除快照必须输入 `DELETE`，确认按钮在确认词不匹配时禁用。

![删除快照确认](assets/task-b-delete-snapshot-desktop.png)

### 5.6 backrest 只读状态

![backrest 只读状态](assets/task-b-backrest-readonly-desktop.png)

### 5.7 无 Docker 整页降级

无 Docker 时整页显示“restic 备份未启用”、检测原因和启用引导，不展示仓库/任务写控件。

![无 Docker 降级](assets/task-b-runtime-unavailable-desktop.png)

### 5.8 移动端布局

390px 视口下操作区纵向排列；宽表格在卡片区域内横向滚动，表头不压缩换行。

![移动端 restic 面板](assets/task-b-restic-mobile.png)

## 6. 安全边界

- fnbox 不直接在宿主机安装 restic，不使用 sudo，不把应用改成 root。
- restic 优先通过官方容器执行；Docker 不可用时整页降级。
- 仓库密码使用现有 AES-256-GCM 方案加密，界面和 API 均不回显明文。
- 恢复默认只进入临时目录；覆盖原路径需要高危模式、目标目录、勾选确认和 `RESTORE` 确认词。
- 删除快照必须输入 `DELETE`。
- 初始化、备份、恢复、清锁和删除快照均写审计，记录体积、耗时、结果和关键参数。
- backrest 只做只读检测和展示，不写其数据库、配置或调度计划。
- 旧 JSON 配置备份接口、数据文件和前端子视图均保留，未被 restic 替换。

## 7. 已知限制与后续 NAS 验收

1. 云 VM 无真实 Docker 守护进程；本次使用 fake docker 包装器调用真实 restic，尚未验证 NAS 上 Docker socket 权限、镜像拉取、容器挂载和容器内用户权限。
2. SFTP、WebDAV、S3 仓库的配置、加密和命令构造已进入代码与测试，但未在云 VM 连接真实远端服务。
3. backrest 真实进程、配置文件和快照列表未在云 VM 实测；当前只验证只读检测、脱敏和无进程降级。
4. 任务 B 未部署到 NAS 生产环境；生产管理员口令未知，且真实 Docker/backrest 属于生产环境写/读操作，未绕过安全链路。
5. S3 凭据当前通过容器 `-e AWS_SECRET_ACCESS_KEY=...` 参数传入；后续如在 NAS 真机验收，可进一步改为临时 `--env-file` 0600 文件，避免出现在宿主进程参数中。
6. 恢复抽样按 1% 均匀抽样；本次小样本（2 个文件）服务端抽样为 1 个，验收脚本额外对全部 2 个恢复文件做了独立 SHA-256 比对。

## 8. 验收对照

| 文档要求 | 状态 | 证据 |
|---|---|---|
| 容器优先运行 restic，源目录只读、仓库读写 | 代码完成；云 VM 用 fake docker + 真实 restic 验证参数映射 | `src/domain/restic-backup.ts`、`task-b-fake-docker-calls.jsonl` |
| 无 Docker 整页降级并给引导 | 完成 | `task-b-runtime-unavailable-desktop.png`、集成测试 |
| 本地/SFTP/WebDAV/S3 仓库 | 代码与 OpenAPI 完成；远端未真机连接 | `ResticRepo` schema、单元/契约测试 |
| AES-256-GCM 密码加密、界面不回显、忘记密码提示 | 完成 | `task-b-real-restic-acceptance.json`、面板截图 |
| 路径、排除、keep-daily/weekly/monthly、压缩、dry-run | 完成 | dry-run 2 文件/49 bytes、任务弹窗和测试 |
| 快照时间、体积、文件数、标签、只读文件树 | 完成 | 面板与文件树截图 |
| 临时恢复、文件数/大小、1% SHA-256、耗时结论 | 完成 | 恢复结果和全量独立比对 |
| 默认不覆盖原路径，原路径二次确认 | 完成 | 原路径确认截图、集成测试 |
| backrest 只读对接 | 代码与测试完成；真实 backrest 未实测 | backrest 截图、脱敏单元测试 |
| 初始化/备份/恢复/删除审计 | 完成 | 审计动作列表 |
| 建仓→备份→快照→临时恢复比对 | 云 VM 完成 | `task-b-real-restic-acceptance.json` |
| 中断锁清理后可重跑 | 云 VM 完成 | 1 个残留锁→unlock→重跑成功 |
| 删除快照确认词、列表和磁盘占用更新 | 完成 | 错误确认 412、DELETE 后 `repoBytes=3492` |
| 配置文件密码密文脱敏 | 完成 | 密文片段与 `containsPlaintext=false` |
| 非 root 全流程；root 路径预演拒绝 | 云 VM uid=1234 完成；`/root` 返回 400 | 验收 JSON、集成测试 |
| `npm run build`、`npm test`、契约/集成/UI 冒烟 | 全绿 | `task-b-build.log`、`task-b-npm-test.log`、`task-b-targeted-tests.log` |
| CHANGELOG、README、OpenAPI | 已更新 | 仓库文件 diff |
| 双架构 FPK + SHA256SUMS | 已构建 | `dist/fnbox_1.3.0_{x86,arm}.fpk`、`dist/SHA256SUMS.txt` |
