# ACCEPTANCE_REPORT — IMP-004a tasks/backups 写路径计划收敛（第 0~3 步：只读侦察 + 验收矩阵 + C2 文档提交）

> 本轮角色：**实施代理 A（全新会话，仅执行协议第 0~3 步）**。本轮**未写任何 `src/`、`web/`、`tests/` 实现代码**，未运行实现测试套件，未自行判定任何 AC 通过；根 `ACCEPTANCE.md` 22 个数据行状态全部初始化为“未开始”。
> 下一步：**停止，等待全新独立验收代理 B7 执行第 4 步矩阵复审**；B7 复审通过后才进入第 5 步实施，第 6 步由 B7 独立运行并回填状态/证据与本报告第 4 节以后内容。
> 基线：分支 `ai/improve-imp-004a`（从 `feat/fnbox-ai-batch@a7e11381d86cd0799e1cf9618554375020375e5e` 切出），未 push；`feat/fnbox-ai-batch` 未 push、origin 落后 19 个提交。

---

## 1. 第 0~3 步只读证据与收敛方案（实施代理 A，2026-12-13）

### 1.1 元信息

| 项 | 值 |
|---|---|
| 改进项 | IMP-004a：tasks/backups 两域已有 RISK 条目的写路由收敛到 createPlan + applyPlan |
| 协议 | `AI_AGENT.md` v1.0（第 0~3 步只读 + 矩阵；第 4 步 B7 复审；第 5 步实施；第 6 步独立验收） |
| 主仓库 | `/home/user/Doubao/chats/90371666548994/fnbox-v2` |
| 基线分支/HEAD | `feat/fnbox-ai-batch` @ `a7e11381d86cd0799e1cf9618554375020375e5e`（含 IMP-001/002/003 与 FPK 修复线本地合并，未 push） |
| 本轮分支 | `ai/improve-imp-004a`（从 a7e1138 新建，建前 `git branch --list ai/improve-imp-004a` 为空） |
| 工作树 | tracked 文件干净；29 张未跟踪 `docs/assets/task-b-nas-*.png` 原样保留，未 add/删/移 |
| 参考闭环 | `acceptance/ACCEPTANCE-IMP-003.md`（14 行全通过终态）、`acceptance/ACCEPTANCE_REPORT-IMP-003.md`、根 `ACCEPTANCE.md`/`ACCEPTANCE_REPORT.md`（IMP-003 终态）、`PROGRESS.md` 第 9 轮、`IMPROVEMENTS.md` IMP-004 行 |
| 本轮提交 | C2：仅显式 `git add ACCEPTANCE.md ACCEPTANCE_REPORT.md`，message `docs(imp-004a): tasks/backups 写路径计划收敛验收矩阵（第0~3步）` |
| 禁止事项 | 不 `git push`；不进入兄弟 worktree `fnbox-v2-fpk-fix`；不提交 png/log/dist/node_modules；不合并 IMP-004b；不混入 IMP-005/006/007/008/011 |

### 1.2 只读侦察证据（文件:行号，以 HEAD=`a7e1138` 为准；行号可能漂移，以符号/路由为准）

#### 1.2.1 五路由直写现状（HTTP 双轨写缺口）

`src/server.ts` 中 tasks/backups 写路由当前**直接调用领域写函数**，虽有 `verifyCsrf + requireAdmin`，但绕过计划、乐观锁、预览/确认词与变更账本：

| 路由（server.ts） | 现状直调 | 已有中间件 | 绕过的计划能力 |
|---|---|---|---|
| `POST /api/v1/tasks`（:912-915） | `createTask(b)`（:914） | verifyCsrf + requireAdmin（:913） | createPlan/applyPlan、resourceVersion、plan.apply 审计、change 账本 |
| `PATCH /api/v1/tasks/:id`（:917-920） | `updateTask(id,b)`（:919） | 同上（:918） | 同上 |
| `DELETE /api/v1/tasks/:id`（:921-924） | `deleteTask(id)`（:923） | 同上（:922） | 同上；且红级删除无 APPLY 确认词门 |
| `POST /api/v1/backups`（:936-939） | `createBackup(name,p.username)`（:938） | 同上（:937） | 同上 |
| `POST /api/v1/backups/:id/verify`（:940-944） | `verifyBackup(id,p.username)`（:943） | 同上（:942） | 同上；verify 实为写操作（见 1.2.3） |

对照：`GET /api/v1/tasks`（:909-911）与 `GET /api/v1/backups`（:933-935）为只读列表，本轮不改；`POST /api/v1/tasks/:id/run`（:925-931，`runTask`）不在组织者指定的 :912-924 收敛清单内，本轮不改（见 1.7）。

#### 1.2.2 计划机制域层已就绪（可直接复用，无需新建子系统）

`src/domain/plans.ts` 已为五动作登记 RISK 并接通 apply 执行分支：

- RISK 表（:48-49）：`task.create` yellow、`task.update` yellow、`task.delete` red、`backup.create` yellow、`backup.verify` green，均 `implemented=true`（`risk(r,true)`）。
- resourceVersion（:95-98）：`task.create`/`backup.create` 返回 `'new'`；`task.update`/`task.delete`/`task.run` 取 `listTasks()` 命中任务的 `updatedAt`，缺失为 `'missing'`；`backup.verify` 取 `listBackups()` 命中备份的 `at`，缺失为 `'missing'`。
- 文案：`summaryOf`（:153-154）、`impactsOf`（:166-168）、`rollbackOf`（:178-180）已覆盖五动作。
- apply 执行分支（:284-293）：`task.create→createTask(p.params)`、`task.update→updateTask(p.target,p.params)`、`task.delete→deleteTask(p.target)` 并返回 `{deleted:p.target}`、`backup.create→createBackup(String(p.params.name),input.actor)`、`backup.verify→verifyBackup(p.target,input.actor)`。
- applyPlan 通用闸门（:192-358）：已 applied 幂等早返回（:194）、计划过期 409（:195）、expectedVersion 不符 412（:196）、风险表缺失 412（:198）、黑级门（:199）、未接通 501（:200）、红级 `confirm==='APPLY'`（:204-207）；成功后 `p.state='applied'`、`persist()`（:353-354）、`change(input.actor,p.target,before,result,p.id)` 写账本（:355）、`audit(input.actor,'plan.apply',p.target,{planId,kind,risk})`（:356）。
- createPlan（:103-135）：未知 kind 400（:104）、黑级默认关闭（:114-116）、未接通 501（:117）、Idempotency-Key 复用旧计划（:108-112）、生成 `plan.create` 审计（:133）。
- 通用计划 HTTP 路由已存在：`GET /api/v1/plans`（server.ts:810）、`POST /api/v1/plans`（:811-817，verifyCsrf+requireAdmin，透传 idempotency-key）、`GET /api/v1/plans/:id` 预览与 `POST /api/v1/plans/:id/apply`（:818-823，verifyCsrf+requireAdmin，透传 expectedVersion/confirm/adminPassword）。

结论：**本轮缺口在 HTTP 路由接线与测试/前端，不在计划域能力**；第 5 步以“路由改走 createPlan + 通用 apply”为主，原则上不需改动 plans.ts 核心闸门，仅在错误映射/失败显式化确有必要时做最小补强（见 1.5）。

#### 1.2.3 领域函数语义与失败/降级边界（实施不得改变业务语义）

- `src/domain/tasks.ts:12-23` `createTask`：校验 name 非空与 action 白名单（`checks/report/probe/backup/cert-renew`），非法抛**普通 `Error`**；写 `tasks.json` 并以 actor 硬编码 `'system'` 写 `task.create` 审计（:21）。
- `src/domain/tasks.ts:25-33` `updateTask`：目标不存在抛普通 `Error`（:27）；审计 actor=`system`（:31）。
- `src/domain/tasks.ts:35-37` `deleteTask`：仅从 `tasks.json` 过滤，**无级联删除 `task-runs.json` 运行历史**（前端 TasksPage.vue:171 亦声明“历史运行记录保留在本地”）；审计 actor=`system`（:36）。
- `src/domain/backups.ts:12-39` `createBackup`：**不抛错**；fs 异常被 catch 并落一条 `status:'failed'` 记录（:34-38），成功写 `backups.json` 与 `backup.create` 审计（:32）；备份目录为 `DATA_DIR/backups/<id>`（:15）。
- `src/domain/backups.ts:41-58` `verifyBackup`：**是写操作**——向 `verifications.json` 追加校验行（:55）并写 `backup.verify` 审计（:56）；备份不存在抛普通 `Error`（:43）；备份损坏/无可校验文件时返回 `result:'fail'` 行而非抛错（:44-53）。
- `src/core/store.ts:39-51` `audit()` 按日 `audit/YYYY-MM-DD.jsonl` 追加，每行含 `prevHash` 与 sha256 `hash`（首条 GENESIS）；`:53-57` `change()` 追加 `changes/YYYY-MM-DD.jsonl`（ts/actor/target/before/after/planId），当前**仅 applyPlan 在 plans.ts:355 调用**。

#### 1.2.4 中间件、错误码与安全红线

- `src/core/identity.ts:43-49` `principalOf` 无可信身份抛 401 `FNBOX_UNAUTHORIZED`；`:72-84` `verifyCsrf` 缺/错 token 抛 403 `FNBOX_FORBIDDEN`（:83）；`:101-103` `requireAdmin` 非管理员抛 403 `FNBOX_FORBIDDEN`。
- `src/core/errors.ts:4-17` 状态映射：400 BAD_REQUEST、401 UNAUTHORIZED、403 FORBIDDEN、404 NOT_FOUND、409 CONFLICT、412 PRECONDITION、500 INTERNAL；普通 `Error` 经 `asAppError`（:24-28）兜底为 500。因此 tasks/backups 域校验普通 Error 经计划 apply 时当前会变 500，第 5 步须在计划通道映射为明确 4xx（AC-SEC-009）。
- 审计核心 `src/core/store.ts` 与身份/CSRF 核心 `src/core/identity.ts` 本轮**零改动**（AC-SEC-006 以 `git diff -- src/core/store.ts` 为空锁定）。

#### 1.2.5 测试夹具、既有覆盖缺口与基线

- 集成夹具 `tests/integration.test.mjs:19-26` `req(p,opt,csrf)` 默认带管理员头 `x-trim-isadmin:1` 与 Cookie；非管理员用 `headers:{'x-trim-isadmin':'0'}` 覆盖（范例 :541-549）；未认证用裸 `fetch`（范例 :488-492）。`test.before`（:28-39）起服务于 `18700+pid%100`、`TRIM_PKGVAR=tmp/var`、`TRIM_PKGETC=tmp/etc`，`test.after` 杀进程并删 tmp；不新起服务、不改端口/清理语义。
- 可复用助手：`readAuditRows()`（:457-472）、`auditSnapshot()`（:473-485）；审计哈希链断言范例 :599-612；412 失败无成功 apply 审计范例 :614-627；非管理员计划不新增范例 :535-554；错误 CSRF 审计零新增范例 :518-533。
- **覆盖缺口**：`tests/integration.test.mjs` 对 `/api/v1/tasks` 与 `/api/v1/backups` **零用例**（grep 实测仅 server.ts 与 web 引用）；`tests/unit/` 无 tasks/backups 计划收敛静态测试。本轮矩阵要求新增集成用例与零依赖静态单测。
- 契约测试 `tests/contract.test.mjs` 不枚举 tasks/backups 写路由（仅 :11 页面 id 含 tasks/backups），但 :135-138 强制 `web/src/pages/TasksPage.vue` 含 `ResticBackupPanel`、`restic 快照备份`、`backupView` 三 token，前端适配不得删除。
- 基线计数（IMP-003 闭环，`acceptance/ACCEPTANCE_REPORT-IMP-003.md` RG 表）：unit 119/119、contract 8/8、integration 31/31、ui 29 PASS/0 FAIL/0 WARN、typecheck 0、build 0、`npm test` 158/158。FPK 合并区间 `3008ae0..a7e1138` 仅动 `cmd/`、`deploy/`、`docs/`、`scripts/build-fpk.mjs`、`package.json`、`package-lock.json`，`src/`、`tests/`、`web/` 零 diff（已用 `git diff --stat 3008ae0 a7e1138 -- src tests web` 实测为空）；第 5 步自检以实际重跑计数为准并在证据注明增量。

#### 1.2.6 前端调用面与可复用两步范式

- `web/src/api/tasks-backups.ts:58-88` 五个写函数直调旧 URL 并期望 `Task/BackupRecord/BackupVerification` 响应；`web/src/pages/TasksPage.vue:119-139` 新建/编辑、`:141-149` 启停（PATCH enabled）、`:168-183` 删除（仅前端 `ui.confirmAction`，未发 APPLY 词）、`:190-211` 创建备份、`:213-221` 校验备份。
- 可直接参照的两步计划前端范式：`web/src/api/files.ts:52-66` `createFilePlan`（POST `/api/v1/plans`）与 `applyFilePlan`（POST `/api/v1/plans/:id/apply`，带 expectedVersion/confirm）。
- 前端 `web/src/api/client.ts` 统一信封与错误抛出，适配时复用现有 `api()`，不新增依赖。

#### 1.2.7 文档漂移

- `docs/security.md:17-22` 与 `README.md:15-16,196` 声称“所有写操作先生成计划（summary/diff/impacts/rollback/expiresAt/resourceVersion）、apply 带 expectedVersion、每次创建/执行/失败写审计与变更账本”。tasks/backups 五路由当前不满足，正是 `IMPROVEMENTS.md` IMP-004 行的原始诉求（“部分写路由绕过计划/乐观锁/变更账本，存在双轨写路径”）。本轮矩阵不要求改文档措辞（既有声明在收敛后即成立），若第 5 步响应形状变化需在报告/注释说明，文档改动仅限必要处。

### 1.3 缺口分析（为什么必须收敛）

1. **安全模型覆盖不一致（双轨写路径）**：tasks/backups 写操作不经计划，缺少 resourceVersion 乐观锁、计划预览、红级 APPLY 确认词与 `change()` 变更账本；与 `docs/security.md`/README 声明及已收敛的 files/alerts/restic/media-library 等链路不一致。
2. **审计/账本不完整**：五路由仅依赖域函数内部 `audit()`（tasks 还以 actor=`system` 硬编码），缺少 `plan.apply` 审计（含 planId/kind/risk）与 `changes/` 账本行，无法按计划回放前后快照。
3. **测试缺口**：tasks/backups 无任何 HTTP 集成测试，未认证/非管理员/CSRF/乐观锁/确认词/审计链/账本/幂等/降级均无回归防线。
4. **失败语义缺口（实施须最小补强）**：tasks 域校验与 backup.verify 缺失抛普通 Error，经计划 apply 会变 500；`createBackup` 域失败返回 `status:'failed'` 记录但 applyPlan 仍置 `state='applied'`，存在“失败伪装成功”风险，须在计划通道显式化（AC-SEC-009）。
5. **前端直调**：web 五个写函数与 TasksPage 直调旧 URL，响应形状变化后须同轮适配（AC-005）。

### 1.4 选定收敛方案（方案 C）与逐域动作/确认词设计

**方案 C（选定）：五路由保留 URL 与 HTTP 方法作为“计划生成”入口（createPlan-only），实际执行统一走现有 `POST /api/v1/plans/:id/apply`；前端同轮适配两步计划流。** 不新建计划子系统、不新增依赖、无数据迁移。

| 域 | 旧直写路由（server.ts） | 新计划 kind | risk | resourceVersion | apply 确认词 | apply 执行分支（plans.ts） |
|---|---|---|---|---|---|---|
| tasks | `POST /api/v1/tasks`（:912-915） | `task.create` | yellow | `new`（:95） | 黄级不强制 APPLY（:204-207 仅 red 强制） | :284-285 `createTask` |
| tasks | `PATCH /api/v1/tasks/:id`（:917-920） | `task.update` | yellow | 任务 `updatedAt`（:96） | 同上 | :286-287 `updateTask` |
| tasks | `DELETE /api/v1/tasks/:id`（:921-924） | `task.delete` | red | 任务 `updatedAt`（:96） | **必须 `confirm=APPLY`**（:205） | :288-289 `deleteTask` |
| backups | `POST /api/v1/backups`（:936-939） | `backup.create` | yellow | `new`（:97） | 黄级不强制 | :290-291 `createBackup` |
| backups | `POST /api/v1/backups/:id/verify`（:940-944） | `backup.verify` | green | 备份 `at`（:98） | 绿级不强制 | :292-293 `verifyBackup` |

**请求/响应契约（第 5 步实现须与此一致，B7 按 AC-002/003/004 判定）**：

- 计划生成：五路由处理器保留 `verifyCsrf + requireAdmin`，从请求体组装 `planInput = { kind, target, params, actor: p.username, mobile }`（透传 `Idempotency-Key` 头），调用 `createPlan` 后 `ok(res, plan)`，响应为既有统一信封 `{ ok:true, data: Plan }`，**不在路由内调用任何域写函数**。
- 计划预览：复用 `GET /api/v1/plans/:id`（server.ts:821）返回 summary/diff/impacts/rollback/resourceVersion/expiresAt。
- 计划执行：复用 `POST /api/v1/plans/:id/apply`（:822），body 含 `expectedVersion`；task.delete 额外带 `confirm:'APPLY'`；成功返回 `{ ok:true, data: Plan }`，`data.state='applied'`、`data.result` 为域函数返回值（AC-004 字段清单）。
- 未走计划的写被拒：路由层不再存在直写执行路径；任何对旧 URL 的写请求只生成计划（无副作用），真正落库只能经 apply；未知计划 apply 404、错版本 409/412、红级缺确认 400/409/412，且均无数据/审计/账本副作用（AC-002/003/AC-SEC-004/005）。

**为何选 C 而非“路由内 create+apply 一键式（方案 B）”**：方案 C 完整复用预览/确认词/乐观锁/幂等与通用计划 UI 范式（与 files/plan-copy 等既有链路一致），满足 IMP-004“写操作先生成计划”的原始诉求与 `docs/security.md:17` 声明；方案 B 会在服务端内部自动 apply，使调用方无法预览、无法真正使用乐观锁与红级确认词，且 task.delete 仍需前端补 APPLY，安全模型收益弱。方案 C 的代价是响应形状由领域对象变为 Plan 信封，故 AC-005 要求同轮适配前端（公共接口行为变更已获用户原则批准）。

### 1.5 复用函数/中间件清单与最小补强

- **直接复用（不改核心）**：`createPlan`/`applyPlan`/`getPlan`/`listPlans`/`planKinds`（plans.ts）、`resourceVersion`（:81）、`verifyCsrf`/`requireAdmin`/`principalOf`（identity.ts）、`audit()` 哈希链（store.ts:39）、`change()` 账本（store.ts:53）、Idempotency-Key（plans.ts:108-112）、重复 apply 幂等（:194）、过期/版本/确认词错误码（:195-205）、集成夹具 `req()`/tmp/服务与审计助手。
- **路由层改动**：五处理器改为 createPlan-only；`src/server.ts:24,26` 中 `createTask/updateTask/deleteTask/createBackup/verifyBackup` 导入在路由不再使用后移除（`listBackups` 仍被 GET :934 使用、`runTask` 仍被 tasks/run :930 使用，保留）。
- **最小补强（仅限计划通道错误语义，不碰审计/CSRF/身份/fs-safe/受控通道核心）**：
  1. tasks 域普通校验 Error、backup.verify 缺失 Error 在 applyPlan 通道映射为明确 4xx（期望 400/404 `FNBOX_BAD_REQUEST`/`FNBOX_NOT_FOUND`），避免 500；
  2. `backup.create` 域返回 `status:'failed'` 时，applyPlan 不得返回 `ok:true/state:'applied'` 伪装成功（推荐检测后抛 AppError 或置 `state='failed'` 且响应 `ok=false`），域内 failed 备份记录与 `backup.create` 审计保留为失败证据；
  3. 若第 5 步发现必须改 `src/core/store.ts` 审计写入格式、`identity.ts` 身份/CSRF、`fs-safe` 或受控通道才能满足某条 AC，立即停止该 AC 并按 AI_AGENT.md 第 0.8/8 节上报，不得自行扩大范围。
- **测试新增（零依赖）**：`tests/integration.test.mjs` 末尾追加 IMP-004a 用例（复用 `req()`/tmp/已启动服务，不新起服务、不改 before/after 夹具语义）；新增 `tests/unit/imp-004a-plan-convergence.test.mjs`（node:test + node:fs，静态路由片段锁 + 前端计划流扫描 + 过期分支静态断言）。

### 1.6 回滚、兼容性、迁移与依赖理由

- **回滚**：本轮为文档提交 C2（仅 ACCEPTANCE.md/ACCEPTANCE_REPORT.md），回滚即 `git revert` C2；第 5 步代码提交后回滚即 `git revert` 对应提交，无数据迁移、无 schema 变更。
- **兼容性**：五路由 URL 与 HTTP 方法保留；**响应体由领域对象变为 Plan 信封属公共接口行为变更**（已获用户原则批准“改身份/审计红线与公共接口”），故 AC-005 要求同轮适配 `web/src/api/tasks-backups.ts` 与 `TasksPage.vue`，并以 `build:web`、`test:ui`、静态扫描与集成测试锁定；`GET /api/v1/tasks`、`GET /api/v1/backups`、`POST /api/v1/tasks/:id/run` 响应不变。
- **数据迁移**：无。`plans.json`、`idem.json`、`audit/`、`changes/`、`tasks.json`、`task-runs.json`、`backups.json`、`verifications.json` 均为既有格式，不做回填或结构变更；历史 tasks/backups 数据在收敛后仍可经 GET 读取。
- **依赖**：**零新增依赖**（仅用 node:test/node:fs/node:path 与既有依赖）。若第 5 步确需新依赖，必须先在本报告第 1 节补写必要性、版本、锁文件（package-lock.json）变更与回滚方案并经批准；本轮矩阵 AC-001 以 package.json/package-lock.json 零 diff 为默认硬约束。
- **前端零破坏证据策略**：因方案 C 改变写响应形状，不存在“web 零改动仍兼容”的可能；故 AC-005 强制同轮 web 适配并保留 `tests/contract.test.mjs:135-138` 的 restic 面板 token，`npm run build:web` 与 `npm run test:ui` 必须通过。若第 5 步评估后改为服务端内部 create+apply 并保留旧响应形状的方案 B，须在本报告第 1 节锁定并把 AC-005 改为旧字段兼容断言，由 B7 按锁定方案判定；未锁定则 AC-005 判阻塞。

### 1.7 范围边界（严格限定 IMP-004a）

- **纳入**：tasks 三动作（create/update/delete）、backups 两动作（create/verify）的计划收敛；配套集成测试、零依赖静态测试、前端适配、ACCEPTANCE/REPORT 与第 8 步 PROGRESS/IMPROVEMENTS 文档。
- **明确排除到 IMP-004b（本轮矩阵不得纳入、不得改路由）**：ssh/hosts（`src/server.ts` 约 :1096-1114）、settings/theme 与 settings/dashboard（约 :1087-1094）、reports/run（约 :1116-1121）——这些无 RISK 条目，004b 先补风险表与审计再收敛。
- **相邻遗留登记（本轮不设 AC、不改码）**：`POST /api/v1/tasks/:id/run`（server.ts:925-931）虽已有 `task.run` 绿级 RISK（plans.ts:45）且 apply 分支已接通（:348-351），但不在组织者指定的 :912-924 清单内；建议在 IMP-004a 收尾或后续批次单独收敛，本轮不越界。
- **不得混入**：IMP-005（审计保留清理）、IMP-006（前端路由守卫/403 空态）、IMP-007（Cookie 名漂移）、IMP-008（审计哈希链自检）、IMP-011（通用 /ws CSRF）。
- **Git 纪律**：不 `git push`；不执行 NAS/SSH 操作；不进入 `/home/user/Doubao/chats/90371666548994/fnbox-v2-fpk-fix` worktree；不 add 29 张 png、`tests/reports/*.log`、dist/node_modules；每轮只做 IMP-004a，不合并 IMP-004b。

### 1.8 AC 映射（C3 修订为 29 行 = 13 AC + 9 AC-SEC + 7 RG，详见根 `ACCEPTANCE.md` 第三节；C2 初版为 22 行，拆分过程见 §3.8）

| 分组 | 行 ID | 覆盖点 |
|---|---|---|
| 范围与纪律 | AC-001 | 最小 diff、零新依赖、不碰 004b 与 tasks/run、不碰 IMP-005+、不 push、不提交 png/log |
| tasks 端点链路 | AC-002-TC | task.create 计划预览→apply；生成阶段零副作用；黄级无 APPLY |
| tasks 端点链路 | AC-002-TU | task.update 计划预览→正确版本 apply；乐观锁 |
| tasks 端点链路 | AC-002-TD | task.delete 红级 APPLY→apply 删除；无级联删 task-runs 历史 |
| backups 端点链路 | AC-003-BC | backup.create 计划预览→apply；生成阶段零副作用 |
| backups 端点链路 | AC-003-BV | backup.verify 绿级计划预览→apply；校验行持久化 |
| 成功契约 | AC-004-TC | task.create 响应 Task 字段、tasks.json/GET 一致、无敏感泄露 |
| 成功契约 | AC-004-TU | task.update 响应更新后 Task、持久化一致 |
| 成功契约 | AC-004-TD | task.delete 响应 `{deleted:id}`、tasks.json 移除、GET 不可见 |
| 成功契约 | AC-004-BC | backup.create 响应 BackupRecord、backups.json/目录/GET 一致 |
| 成功契约 | AC-004-BV | backup.verify 响应校验行、verifications.json/GET 一致 |
| 前端兼容 | AC-005 | 五动作 create+apply 函数体级静态断言、delete 带 APPLY、summary/impacts 引用、旧直写负向锁、build:web 仅打包、test:ui、契约 token |
| 静态收敛 | AC-006 | 五路由负向禁直调 + 正向均调 createPlan；仅 plans.ts applyPlan 可调用；import 清零；security-static；零依赖 |
| 安全红线 | AC-SEC-001 | 未认证 401 且无副作用（五端点） |
| 安全红线 | AC-SEC-002 | 非管理员 403、计划不新增、数据不变 |
| 安全红线 | AC-SEC-003 | 缺/错 CSRF 403、审计与数据零变化 |
| 安全红线 | AC-SEC-004 | 错误/过期 resourceVersion 409/412 无副作用；正确版本成功 |
| 安全红线 | AC-SEC-005 | task.delete 红级 APPLY；黄/绿确认策略与风险等级一致 |
| 安全红线 | AC-SEC-006 | plan.apply 审计哈希链连续、actor、失败无成功审计、store.ts 零 diff |
| 安全红线 | AC-SEC-007 | changes 账本成功写/失败不写（含 backup.create 域失败）、字段完整、路由不绕过 |
| 安全红线 | AC-SEC-008 | Idempotency-Key 复用（含五路由兼容入口透传）；重复 apply 幂等无重复副作用 |
| 安全红线 | AC-SEC-009 | 非法参数/缺失备份/backup.create 域失败 fixed 契约/损坏备份如实 fail，不伪造成功 |
| 回归 | RG-001 | `npm run test:unit`（基线 119 + 两个新增静态单测文件） |
| 回归 | RG-002 | `npm run test:contract`（8/8，TasksPage token） |
| 回归 | RG-003 | `npm run test:integration`（基线 31 + 新增 IMP-004a 端点用例） |
| 回归 | RG-004 | `npm run test:ui`（29 PASS/0 FAIL/0 WARN） |
| 回归 | RG-005 | `npm run typecheck`（仅 src，error TS=0；web 不参与） |
| 回归 | RG-006 | `npm run build`（含 build:web 打包与产物；build:web 非 web 类型验收） |
| 回归 | RG-007 | `npm test`（基线 158 + 增量，全绿） |

---

## 2. 第 0~3 步矩阵自检（实施代理 A，提交前；仅文档/矩阵一致性检查，未跑实现测试）

### 2.1 格式与机器可判定性

- 根 `ACCEPTANCE.md` 第三节在 C2 初版为 **22 个数据行、10 列**（验收ID/功能/子功能/前置条件/操作步骤/预期结果/验证命令断言/证据要求/状态/证据）；经脚本校验每行恰为 10 列（11 个竖线分隔符），**单元格内无 ASCII 竖线 `|`**（AC-005 初稿 grep 正则中的 `\|` 已改为 `grep -e` 多模式）。**C3 按 B7 初审 M7-03 拆分为 29 行（13 AC + 9 AC-SEC + 7 RG），最新结构以 §1.8 与 §3.8 及根 `ACCEPTANCE.md` 为准；本节为 C2 提交时自检快照。**
- 状态列 22 行全部为“未开始”，未出现“通过/待验收”等自签状态；证据列全部留空，待 B7 第 6 步回填。
- 每条均给出完整可复现命令（`npm run typecheck/build/test:unit/test:contract/test:integration/test:ui/test`、过滤运行 `node --test --test-name-pattern="IMP-004a ..." tests/integration.test.mjs`、`node --test tests/unit/imp-004a-plan-convergence.test.mjs`、`git diff`/`grep`/`fs` 断言）、退出码与关键断言/输出、日志路径 `tests/reports/imp-004a-<ID>-acceptance.log`（B7）与 `-selfcheck.log`（A 第 5 步）。
- 无法自动判定的子功能未放入矩阵；前端交互以 build:web + test:ui + 零依赖静态扫描 + 后端集成测试作为自动证据，不依赖人工“看起来正常”。

### 2.2 安全红线与回归覆盖

- 协议第 3.9/5.4 节要求的写路径强验证均有对应 AC：身份 401（AC-SEC-001）、CSRF 缺/错 403（AC-SEC-003）、写路径计划强制（AC-002/003/AC-006）、审计核心哈希链（AC-SEC-006）、变更账本（AC-SEC-007）、降级/失败不伪造（AC-SEC-009）、乐观锁（AC-SEC-004）、红级确认词（AC-SEC-005）、幂等（AC-SEC-008）、管理员授权（AC-SEC-002）。
- tasks 与 backups 两域在 AC-002/003 分别成链，AC-SEC-001~009 每行步骤均显式覆盖两域（五端点/五动作），满足“tasks 与 backups 分别覆盖”。
- 回归 RG-001~007 必跑，含 `npm run test:contract` 与全量 `npm test`；基线计数（119/8/31/29/0/0/158）已在矩阵抬头与 RG 行注明，第 5 步/第 6 步以实际重跑计数为准并记录增量。

### 2.3 范围与合规声明

- 本轮 C2 **仅提交 `ACCEPTANCE.md` 与 `ACCEPTANCE_REPORT.md`**（显式 `git add` 两文件，未用 `git add -A`/`.`）；未改任何 `src/`、`web/`、`tests/`、`package.json`、`package-lock.json`；未新增依赖；无数据迁移。
- 未触碰 004b 四组路由（ssh/hosts、settings/theme、settings/dashboard、reports/run），未混入 IMP-005/006/007/008/011；`tasks/run` 仅登记为相邻遗留、不设 AC。
- 未 `git push`；未执行 NAS/SSH；未进入 `fnbox-v2-fpk-fix` worktree；29 张未跟踪 png 与 `tests/reports/*.log` 均未暂存。
- 本轮未运行 `npm test`/`npm run build` 等实现测试（协议第 0~3 步为只读 + 文档）；仅执行 `git status/log/diff/branch` 只读核验与矩阵列数/状态脚本校验。

---

## 3. 第 4 步矩阵复审（待全新独立验收代理 B7）

> 复审代理：全新独立验收代理 B7（只读源码/测试/文档/验收标准；未修改 src/web/tests 与 ACCEPTANCE.md，未 commit/push）。
> 复审时间：2026-12-13（Asia/Shanghai）。
> 复审对象：根 `ACCEPTANCE.md`（C2=`28ef6a9`，22 数据行 = AC-001~006 + AC-SEC-001~009 + RG-001~007，状态全“未开始”）与 `ACCEPTANCE_REPORT.md` 第 1~2 节（A 侦察与方案 C）。

### 3.1 审核范围与实际核对命令/证据

- **Git 核验（只读）**：`git status --short`（仅 29 张未跟踪 `docs/assets/task-b-nas-*.png`，tracked 树干净，未动）；`git log --oneline -3`（`28ef6a9` docs(imp-004a)… / `a7e1138` merge FPK / `78fc299` docs(fpk)）；`git rev-parse HEAD`=`28ef6a98ab886fff97feff335a74e0067c8db748`；`git branch --show-current`=`ai/improve-imp-004a`。
- **矩阵机械校验（node 只读脚本解析）**：22 个数据行每行恰 10 列（11 个分隔符），单元格内无 ASCII `|`；状态列 22/22 为“未开始”，证据列全空；每行均含 `tests/reports/imp-004a-<ID>-acceptance.log` 与 `-selfcheck.log` 路径；无“看起来正常/大概通过”等不可复现表述。
- **基线只读复跑（HEAD=`28ef6a9`，仅读 dist、写 /tmp，未写仓库）**：
  - `npm run test:unit` EXIT=0，`# tests 119 / # pass 119 / # fail 0`；
  - `npm run test:contract` EXIT=0，`# tests 8 / # pass 8 / # fail 0`；
  - `npm run test:integration` EXIT=0，`# tests 31 / # pass 31 / # fail 0`；
  - `npm run test:ui` EXIT=0，29 个 `[PASS]`、0 FAIL（`grep -c "add('PASS'" scripts/ui-audit.mjs`=29）；
  - `npm run typecheck` EXIT=0，无 `error TS`；
  - 未运行 `npm run build`/`npm test`（会写 `app/server/dist`、`web/dist`；全量第 6 步由 B8 执行）；`npm test` 基线 158 = 119+8+31，与 `acceptance/ACCEPTANCE_REPORT-IMP-003.md` RG-007（158/158）一致。
- **FPK 合并影响面**：`git diff --name-only 3008ae0 a7e1138 -- src tests web` 输出为空（EXIT=0），`--stat` 为空，矩阵抬头“src/tests/web 零 diff”属实。
- **独立 Read 源码/测试/前端**：`src/server.ts`（:143-145 `mobile`、:909-944 五路由、:925-931 `tasks/run`、:1184-1188 API 入口 `principalOf` 失败即 401）；`src/domain/plans.ts`（:41-101 RISK/resourceVersion、:103-135 createPlan、:192-358 applyPlan 全闸门与 :284-293 五动作分支、:353-356 persist/change/audit）；`src/domain/tasks.ts:12-37`；`src/domain/backups.ts:12-58`；`src/core/store.ts:39-57`；`src/core/identity.ts:43-103`；`src/core/errors.ts:4-35`；`web/src/api/tasks-backups.ts:58-88`；`web/src/api/files.ts:53-65`；`web/src/pages/TasksPage.vue:11-22,119-221`；`tests/contract.test.mjs`（8 个 test，不枚举 tasks/backups 写路由，仅 :135-138 锁 TasksPage 三 token）；`tests/integration.test.mjs`（:19-40 夹具、:457-485 审计助手、:599-627 哈希链/412 范例）；`tests/unit/security-static.test.mjs`（语句级扫描+白名单）；`openapi.json`（`/api/v1/tasks`、`/api/v1/backups` 路径数为 0，无 Task/Backup schema）；`tsconfig.json`（include 仅 `src/**/*.ts`，web 不参与 typecheck）。

### 3.2 逐类结论

1. **格式与机器可判定：通过（文本层）**。10 列、状态枚举、日志路径、命令与 `package.json` scripts（test:unit/test:contract/test:integration/test:ui/typecheck/build/test/build:web）一致；过滤运行 `node --test --test-name-pattern=... tests/integration.test.mjs` 与单文件 `node --test tests/unit/...` 均可复现；无模糊表述。
2. **子功能覆盖：覆盖完整但粒度不合规（见 M7-03）**。五端点（task.create/update/delete、backup.create/verify）在 AC-002/003/004 与 AC-SEC-001~009 中均有覆盖，无域遗漏；计划强制（生成阶段零副作用 AC-002/003 + 静态锁 AC-006）、预览→确认→apply（AC-002/003 + AC-SEC-005）、乐观锁（AC-SEC-004）、CSRF（AC-SEC-003）、管理员授权（AC-SEC-002）、审计哈希链（AC-SEC-006）、变更账本（AC-SEC-007，失败语义见 M7-02）、幂等（AC-SEC-008）、失败/降级不伪造（AC-SEC-009）、前端两步流（AC-005，断言强度见 M7-01）、静态收敛锁（AC-006）均有对应条目。问题在 AC-002/003/004 把多个端点子功能合并进同一验收行/命令/日志，违反 §3.3。
3. **安全红线强验证（§5.4）：基本充分，一处账本/审计失败语义缺口（M7-02）**。401（入口 `server.ts:1186` 先于路由）、非管理员 403（`identity.ts:101-103`）、缺/错 CSRF 403（`identity.ts:79-84`，管理员会话夹具）、错版本 412/过期 409（`plans.ts:195-196`）、task.delete 红级 APPLY（`plans.ts:204-207`）、审计哈希链（`store.ts:39-51`，AC-SEC-006 锁 store.ts 零 diff）、幂等（`plans.ts:108-112,194`）、失败不伪造（AC-SEC-009 故障注入可行：`tmp/var/backups` 置普通文件使 mkdir 失败落 `status:'failed'` 记录 `backups.ts:34-38`；损坏/空目录 verify 返回 `result:'fail'` `backups.ts:53-57`）均有可执行断言。本域五端点域函数仅做 fs 读写（`tasks.ts`/`backups.ts` 无 child_process/shell 拼接），无新增外部命令面；AC-006 第 4 项复用既有 `security-static.test.mjs` 语句级扫描足够。
4. **回归覆盖：通过**。RG-001~007 齐全，命令/退出码/计数/日志路径齐备；基线 119/8/31/29/0/0 已由 B7 本轮独立复跑一致（见 3.1），`npm test` 158 口径 119+8+31 与 IMP-003 终态一致；FPK 合并区间对 src/tests/web 零 diff 已核实。RG-002 对 contract 8 子测试与 TasksPage 三 token 的描述与 `tests/contract.test.mjs` 实际一致。
5. **范围边界：通过（tasks/run 处理合规，附非阻塞加固建议）**。004b 四组路由（ssh/hosts、settings/theme、settings/dashboard、reports/run）在 AC-001 第 4 项有零 diff 片段锁；IMP-005/006/007/008/011 明确排除；零新依赖（AC-001 package.json/package-lock.json 零 diff）、无数据迁移、不 push、不提交 29 张 png/log/dist。`tasks/run`（`server.ts:925-931`，`task.run` 绿级 RISK 且 `plans.ts:348-351` 已接通，但 HTTP 路由仍直调 `runTask`）本轮不设 AC、不改路由：符合 §0.6“每轮只做一项”、§6.7“不顺手扩大”，且 `IMPROVEMENTS.md:11` IMP-004 原始证据行仅列五端点与 004b、未含 :925-931，矩阵抬头（ACCEPTANCE.md 第 7 行）与报告 §1.7 已显式登记为相邻遗留，**不构成“遗漏本域写路径”**。条件：第 6 步报告不得宣称 tasks 域已全部收敛；建议在 AC-001 第 4 项把 tasks/run 片段一并纳入零 diff 锁，并在第 8 步 PROGRESS/IMPROVEMENTS 登记后续批次（见 3.5 建议 1）。
6. **方案 C 与公共接口变更批准充分性：方案与既有机制一致、批准覆盖充分；矩阵断言强度有 M7-01/M7-02**。独立核对 `plans.ts`：五动作 kind/risk/resourceVersion/确认词与矩阵方案表完全一致（task.create/update=yellow、task.delete=red 必须 APPLY、backup.create=yellow、backup.verify=green；rv 分别为 new/任务 updatedAt/备份 at，`plans.ts:95-98`）；apply 分支 :284-293 与返回形状（task.delete `{deleted:id}` :289、backup.verify 行 `backups.ts:41-57`）与 AC-004 字段清单一致。`backup.verify` 实际向 verifications.json 追加写（`backups.ts:55`），矩阵按写操作处理（green 风险、走 apply、AC-003/AC-SEC-005）正确；`backup.create` 域失败不抛错而落 failed 记录（`backups.ts:34-38`），AC-SEC-009 第 4 项要求 apply 不得伪装 applied 正确，但账本/审计语义待补（M7-02）。公共接口行为变更（五路由响应体由领域对象变 Plan 信封）已获用户原则批准，矩阵 AC-002/003/004/005 明确覆盖响应形状与同轮前端适配，满足 §0.8/§6.5“矩阵明确覆盖+已批准”。前端调用面独立核查：`web/src/api/tasks-backups.ts` 五写函数仅被 `web/src/pages/TasksPage.vue` 引用（grep 全 web/src 无其他调用方），AC-005 覆盖该唯一消费者；`openapi.json` 未收录这五路径（实测 0 命中）、`tests/contract.test.mjs` 不枚举其写路由，故无 openapi/契约测试破坏面，AC-001 白名单不含 openapi.json 合理。AC-006 静态收敛锁为路由片段级提取+反向锚定+import 清零+security-static+package diff，明确禁止文件级 grep 误报，可机器判定，吸取 IMP-003 M5-01 教训，**通过**。
7. **验收标准强度（不迁就实现）：总体强，无“只断言 200”式弱化**。AC-002/003 要求计划生成阶段 tasks.json/backups.json/审计/账本零变化、apply 后落盘+GET 双证；AC-004 要求字段清单+文件/GET 一致+无口令散列；AC-SEC 行均要求 status/error.code+快照/哈希链/计数；AC-SEC-009 故障注入带 finally 清理。未发现以“整体测试通过”代替子功能验收（除 M7-03 粒度问题）。注意 `npm run typecheck` 仅覆盖 `src/**/*.ts`（tsconfig include 实测），`build:web` 为 vite 构建不做类型检查，故前端返回类型由 Task 变 Plan 的类型漂移不会被 build:web/typecheck 捕获，AC-005 的静态扫描与集成测试是主要锁，更应按 M7-01 收紧。

### 3.3 总判：【阻塞】

矩阵文本格式、基线、范围、方案方向与安全红线框架均成立，但存在 3 项必须在 C3 修订的矩阵缺陷（M7-01~03）。**B7 初审不通过：A 不得进入第 5 步实施**；A 仅可修订 `ACCEPTANCE.md` 矩阵与 `ACCEPTANCE_REPORT.md` 第 1~3 节，修订后重新提交全新独立验收代理复审。B7 未修改 ACCEPTANCE.md 状态列（22 行仍全“未开始”），未修改任何 src/web/tests，未 commit/push。

### 3.4 必须修改项（M7）

**M7-01｜AC-005 第 6 项：前端两步流“apply/确认词”静态断言不足，存在“只建计划不 apply”即可过检的缺口**

- 位置：`ACCEPTANCE.md` AC-005「验证命令/断言」第 6 项（`tests/unit/imp-004a-plan-convergence.test.mjs` 扫描口径）；关联 AC-005 操作步骤 2 与预期“预览-确认-apply 闭环”。
- 问题：现表述“写动作经 `/api/v1/plans`，且无直写旧 URL”未区分 create 与 apply；若实现仅新增 `createXxxPlan`（POST `/api/v1/plans`）而 TasksPage 未调用 `/api/v1/plans/:id/apply`、未对 task.delete 传 `confirm:'APPLY'`，朴素子串扫描仍可能通过；而 `build:web`（vite/esbuild）不做 web 类型检查、`test:ui` 为静态体检、仓库无浏览器 E2E，前端“确认→apply”半环将无机器断言。
- 违反条款：`AI_AGENT.md` §3.2（验收必须机器可判定）、§3.3（每条验收独立、子功能可验）、§3.6（无法自动判定须重设计或阻塞）、§16（UI 交互自动映射）。
- 可执行修改建议（不得降低标准）：在 AC-005 第 6 项把静态断言细化为函数体/标识符级（零依赖 node:test+fs，参照 AC-006 片段提取器）：(a) `tasks-backups.ts` 为五动作各导出 create 与 apply 两个函数，create 命中 `POST /api/v1/plans`、apply 命中 `/api/v1/plans/${...}/apply`（或等价模板）；(b) `TasksPage.vue` 对五动作均调用对应 apply 函数，且 task.delete 的 apply 调用实参含 `confirm: 'APPLY'`（源码文本/调用片段断言，禁止仅文件级 grep）；(c) 页面在 apply 前引用计划 `summary`/`impacts`（或等价预览数据）；(d) 保留“无对 `/api/v1/tasks`、`/api/v1/backups` 的 POST/PATCH/DELETE 直写（GET 与 `/run` 豁免）”负向断言；(e) 断言失败时测试非 0 并打印缺失符号。断言须纳入 `npm run test:unit` 通配与 RG-001/RG-007 增量计数。

**M7-02｜AC-SEC-009 第 4 项 + AC-SEC-007 第 3 项：backup.create 域失败时账本/plan.apply 审计语义未固定，存在“失败仍写成功账本/审计”的歧义**

- 位置：`ACCEPTANCE.md` AC-SEC-009 步骤 4（`status:'failed'` 故障注入）与 AC-SEC-007 步骤 3（失败 apply 不写 changes，现仅枚举 412/403/缺确认）；关联 `src/domain/plans.ts:353-356`（当前无条件 `state='applied'` + `change()` + `audit('plan.apply')`）与 `src/domain/backups.ts:34-38`（域失败落 failed 记录但不抛错）。
- 问题：`createBackup` 域失败返回 `{status:'failed'}` 且不抛异常；若 applyPlan 不拦截，会走到 :353-356 置 `state='applied'` 并写 change 账本与成功 `plan.apply` 审计。AC-SEC-009 第 4 项虽要求“不得 ok=true/state=applied 伪装成功”，但给出“抛 AppError”或“置 state=failed 且 ok=false”两条路线，却未规定两条路线下 changes 账本与 plan.apply 审计的取舍；AC-SEC-007 第 3 项“失败不写账本”未显式覆盖该域失败模式，B8 可能对“failed 备份仍写成功账本”判过或判失败产生争议。
- 违反条款：`AI_AGENT.md` §3.9（安全红线强验证：审计核心、降级不伪造）、§5.4（审计核心/降级逻辑/变更账本成功写失败不写）、§5.2（降级伪造/审计缺失必须判失败）、§3.5（证据明确）。
- 可执行修改建议（不得降低标准、不新增依赖）：在 AC-SEC-009 第 4 项与 AC-SEC-007 第 3 项显式固定并断言：(a) backup.create 域失败 apply 响应不得为 `ok:true` 且 `data.state='applied'`；(b) 若采用“抛 AppError”路线：apply 抛错后 `tmp/var/changes/YYYY-MM-DD.jsonl` 前后计数相等（无 change 行）、当日审计无该 planId 的成功 `plan.apply` 行（域内 `backup.create` 审计与 `status:'failed'` 备份记录保留为失败证据）；(c) 若采用“置 `state='failed'` 且响应 `ok=false`”路线：必须在矩阵中明确该 failed 计划是否写 change/plan.apply，并按选定语义逐字段断言（建议失败不写成功 change 账本、不写成功 plan.apply；如保留 failed 审计行则其 `detail`/`state` 必须显式标记 failed 且不得计入成功账本）；(d) AC-SEC-007 第 3 项把“backup.create 域失败（result.status=failed）”与 412/403/缺确认并列为“失败 apply 不新增成功账本”的必测场景。实现仅允许在 `src/domain/plans.ts` 计划通道做失败显式化（AC-001 白名单已含），不得改 `src/core/store.ts` 审计/账本写入格式。

**M7-03｜AC-002/AC-003/AC-004：多个端点子功能被合并进同一验收行/命令/日志，违反“每条验收独立”**

- 位置：`ACCEPTANCE.md` AC-002（子功能单元格合并 task.create/update/delete 三动作，单一 `--test-name-pattern="IMP-004a AC-002"` 与单一 `imp-004a-AC-002-acceptance.log`）、AC-003（合并 backup.create/verify 两动作）、AC-004（合并五动作响应契约）。
- 问题：协议 §3.3 要求“每条验收必须独立，不得合并多个子功能”，§2.1 禁止实施代理“合并多个子功能为一条验收”，§3.1 要求每个子功能有独立验收条目；五端点是五个可独立失败/独立取证的子功能，合并后 B6 只能对整行判一次、共用一份日志，任一动作失败会掩盖其余动作的独立结论，也不利于第 7 步修复循环定位。覆盖本身无遗漏（AC-SEC 行已逐端点覆盖安全），问题在验收粒度与证据独立性。
- 违反条款：`AI_AGENT.md` §3.1、§3.3、§2.1、§4 第 4 步（审核是否覆盖子功能、证据是否明确）。
- 可执行修改建议（不得降低断言强度）：C3 将功能链路按端点拆为独立验收行（推荐 AC-002-TC / AC-002-TU / AC-002-TD 对应 task.create/update/delete，AC-003-BC / AC-003-BV 对应 backup.create/verify，或等价重编号），每行具备：独立子功能描述、独立 `node --test --test-name-pattern="IMP-004a <ID>" tests/integration.test.mjs` 命令与退出码断言、独立 `tests/reports/imp-004a-<ID>-acceptance.log` 证据路径、独立状态列；AC-004 若保留为跨五动作的信封/字段契约行，必须在该行内对五动作分别给出独立断言块与逐动作证据（或拆为五行），确保 B6 可逐端点判 通过/失败/阻塞 并在报告第 4 节逐行记录。拆分后总行数与 RG 编号可相应调整，但 RG-001~007 与 AC-SEC-001~009 不得删除或放宽。

### 3.5 非阻塞建议（A 可在 C3 一并采纳，不影响本次阻塞判定）

1. AC-001 第 4 项零 diff 片段锁建议把 `tasks/run`（`server.ts:925-931`）与 004b 四组并列纳入，防止同文件编辑时顺手改动相邻遗留路由；并在第 8 步 PROGRESS/IMPROVEMENTS 登记 tasks/run 后续批次（收敛或显式保留直写的决定），第 6 步报告不得宣称 tasks 域已全部计划化。
2. AC-SEC-008 第 1 项允许“五路由计划生成端点或通用 `/api/v1/plans`”二选一；建议明确五路由兼容入口必须透传 `Idempotency-Key`（报告 §1.4 已承诺），并在 AC-002/003 或 AC-SEC-008 增加一条五路由透传幂等头的断言，避免旧 URL 入口丢失幂等。
3. AC-006 可在现有负向片段锁外补一条正向断言：五路由处理器片段均调用 `createPlan(`（防止路由被清空/改为空响应而负向检查仍过）；行为侧已由 AC-002/003 覆盖，此为加固。
4. 前端 web 不参与 `npm run typecheck`（tsconfig include 仅 src），建议在 AC-005 证据中明确“build:web 仅证明可打包，类型一致性以静态扫描+集成测试为准”，避免 B8 误把 build:web 当类型验收。

### 3.6 需组织者/用户批准事项

- **公共接口行为变更**（五路由响应体由领域对象改为 Plan 信封、前端同轮适配）：用户已原则批准，矩阵 AC-002/003/004/005 已明确覆盖，**B7 认为批准充分，无需额外批准**。
- **零新增依赖**：AC-001 硬约束 package.json/package-lock.json 零 diff，**无需批准**；若第 5 步确需新依赖，须按 §0.8 停止并报批。
- **安全红线核心**（身份/CSRF/审计哈希/受控通道）：本轮矩阵不修改 `src/core/identity.ts`、`src/core/store.ts`、`src/core/fs-safe.ts`，AC-SEC-006 锁 store.ts 零 diff；plans.ts 仅做计划通道错误映射/失败显式化（AC-001 白名单内），**不构成安全红线核心修改，无需额外批准**；若实施中发现必须改上述核心文件才能满足 AC，应立即停止该 AC 并按 §0.8/§8 上报。
- **数据迁移**：无（plans/idem/audit/changes/tasks/backups/verifications 均既有格式），**无需批准**。
- M7-01~03 均为矩阵文本/断言粒度修订（C3），不涉及验收标准降级、新依赖、安全核心或数据迁移，**无需组织者/用户额外批准**；修订后由全新独立验收代理复审。

### 3.7 下一步指令

**矩阵总判【阻塞】。A 不得进入第 5 步实施**；仅允许在 C3 修订 `ACCEPTANCE.md` 矩阵（落实 M7-01~03，可采纳 3.5 建议）与 `ACCEPTANCE_REPORT.md` 第 1~3 节，修订提交后重新提交全新独立验收代理第 4 步复审。B7 本轮未改 ACCEPTANCE.md 状态列（22 行保持“未开始”）、未改任何源码/测试、未 commit/push、未碰 NAS 与 `fnbox-v2-fpk-fix` worktree。

### 3.8 A. C3 修订说明（实施代理 A，按 B7 第 4 步初审【阻塞】修订；仅改两 md，未写 src/web/tests，未自签，未 push）

> 本节为实施代理 A 对 B7 第 3.1~3.7 节初审结论的 C3 响应。**B7 第 3.1~3.7 节原文原样保留、未删除未改写**；C3 仅修订根 `ACCEPTANCE.md` 矩阵与本报告第 1~3 节。修订后矩阵 29 行（13 功能 AC + 9 AC-SEC + 7 RG），全部状态仍为“未开始”、证据列空，等待全新独立验收代理第 4 步复审。

#### 3.8.1 必须修复项 M7-01/02/03 落点映射

| B7 条目 | 修订落点（AC ID / 章节） | C3 具体处置 |
|---|---|---|
| M7-01 前端两步流静态断言不足 | **AC-005 重写**；新增 `tests/unit/imp-004a-web-plan-flow.test.mjs`；关联 RG-001/RG-005/RG-006 | 断言细化为函数体/标识符级：(a) `tasks-backups.ts` 五动作各导出 create 与 apply 两函数，create 命中 `POST /api/v1/plans`、apply 命中 `/api/v1/plans/.../apply`；(b) `TasksPage.vue` 对五动作均调用对应 apply 函数，task.delete 的 apply 调用片段实参匹配 `confirm:'APPLY'`（正则 `confirm\s*:\s*['"]APPLY['"]`，片段级提取，禁文件级 grep）；(c) apply 前引用计划 `summary`/`impacts`；(d) 保留旧 URL 直写负向锁（GET 与 `/run` 豁免）；(e) 失败非 0 并打印缺失符号。明确 `build:web` 仅证明 vite 可打包（esbuild 不做 web 类型检查）、`test:ui` 为静态体检、本项目无浏览器 E2E；前端“预览→确认→apply”运行时闭环由 AC-002-*/AC-003-*/AC-SEC-005 集成 API 测试与本静态单测共同承载，**不得声称浏览器 E2E 通过**。静态单测纳入 `npm run test:unit` 通配与 RG-001/RG-007 计数。 |
| M7-02 backup.create 域失败账本/审计语义歧义 | **AC-SEC-009 步骤4**（固定 failed 契约）、**AC-SEC-007 步骤3**（失败不写成功账本必测场景）、**AC-SEC-006 步骤4**（失败无成功审计枚举补域失败）；报告 §二 最小补强 bullet 同步 | 选定**显式 failed 状态路线**（B7 建议的推荐路线）：backup.create 域失败（`result.status==='failed'`，`backups.ts:34-38` 不抛错）经 apply 时逐条断言：响应 `ok=false`、HTTP 500、`error.code='FNBOX_INTERNAL'`（若第 5 步改用既有 4xx 码须在报告第 1 节锁定且不改 errors.ts 核心映射）；计划持久化 `state='failed'`；**不写** `changes/` 成功账本（该 planId 无 change 行、前后行数相等）；**不写**成功 `plan.apply` 审计（成功计数前后相等）；域内 `backup.create` 审计与 `backups.json` 的 `status:'failed'` 记录保留为失败证据；若追加失败审计必须经既有 `audit()` 且显式标记 failed、不计入成功账本/审计；失败后哈希链仍连续。故障注入步骤固定为 `fs.rmSync(tmp/var/backups,{recursive:true,force:true})` 后写普通文件使 mkdir 失败，`finally` 清理。同时区分 backup.verify 损坏返回 `result:'fail'` 是**校验业务结果**（apply 成功、写成功 plan.apply/change，见 AC-003-BV/AC-004-BV/AC-SEC-009 步骤5），不得与域 IO 失败混淆。第 5 步若需小改 `src/domain/plans.ts` apply 失败分支，属本项范围内的写路径计划收敛，将在自检报告说明；不碰 `src/core/store.ts` 审计/账本写入格式。 |
| M7-03 多子功能合并违反每条独立 | **AC-002-TC/TU/TD、AC-003-BC/BV、AC-004-TC/TU/TD/BC/BV**（原 AC-002/003/004 拆分） | 五端点各自独立 AC 行：task.create/update/delete、backup.create/verify 各有独立子功能描述、独立 `node --test --test-name-pattern="IMP-004a <ID>"` 过滤命令与退出码断言、独立 `tests/reports/imp-004a-<ID>-acceptance.log`、独立状态列。AC-004 成功契约同样按五动作拆五行（AC-004-TC/TU/TD/BC/BV），每行独立命令/日志/判定。AC-005、AC-006 保留；**AC-SEC-001~009 与 RG-001~007 未删除未放宽**（SEC 每行仍覆盖两域五端点）。矩阵总行数 22→29（13 AC + 9 SEC + 7 RG），脚本校验 29 行 ×10 列、ID 与日志路径唯一、状态全“未开始”、证据列空。 |

#### 3.8.2 四条非阻塞建议处置

1. **tasks/run 零 diff 锁（建议 1）——采纳**：AC-001 步骤4 已把 `tasks/run`（`src/server.ts:925-931`）与 004b 四组路由并列纳入零 diff 片段锁，防止同文件编辑顺手改动相邻遗留。第 8 步闭环时在 `PROGRESS.md`/`IMPROVEMENTS.md` 登记 tasks/run 后续批次（收敛或显式保留直写的决定）；本轮 C3 限定只改两 md，不提前写第 8 步文档。第 6 步验收报告不得宣称 tasks 域已全部计划化（矩阵抬头与报告 §1.7 已声明）。
2. **五路由透传 Idempotency-Key（建议 2）——采纳**：AC-SEC-008 步骤2 新增五路由兼容入口（POST `/api/v1/tasks`、PATCH/DELETE `/api/v1/tasks/:id`、POST `/api/v1/backups`、POST `/api/v1/backups/:id/verify`）带相同 `Idempotency-Key` 两次生成计划返回同一 plan id 的断言，与通用 `POST /api/v1/plans` 幂等断言（步骤1）呼应；报告 §1.4 路由改造要点已承诺透传该头。
3. **AC-006 补 createPlan 正向断言（建议 3）——采纳**：AC-006 步骤2 在原有负向片段锁（五处理器不得直调域写函数）之外，新增正向断言五处理器片段均调用 `createPlan(`，防止路由被清空/改为空响应而负向检查仍过；行为侧由 AC-002-*/AC-003-* 集成测试覆盖。
4. **build:web 非 web 类型验收（建议 4）——采纳**：AC-005 步骤4 与证据列、RG-005、RG-006 均明确 `npm run build:web` 仅证明 vite/esbuild 可打包（tsconfig include 仅 `src/**/*.ts`，web 不参与 `npm run typecheck`），web 类型/标识符一致性由 AC-005 新增零依赖静态单测与集成 API 测试承担，避免 B8 误把 build:web 当类型验收。

#### 3.8.3 C3 合规与下一步

- 矩阵仍严格 10 列、单元格内无 ASCII 竖线、29 行状态全“未开始”、证据列全空、每条机器可判定且日志路径唯一（`tests/reports/imp-004a-<ID>-acceptance.log`）。
- 本轮 C3 仅显式 `git add ACCEPTANCE.md ACCEPTANCE_REPORT.md` 提交；未 add 29 张 png、`tests/reports/*.log`、dist/node_modules；未 `git push`；未执行 NAS/SSH；未进入 `fnbox-v2-fpk-fix` worktree。
- 本轮仍未写任何 `src/`、`web/`、`tests/` 实现代码，未运行实现测试套件（仅做矩阵机械校验与只读 git 核验）；未自签任何 AC 通过。
- **C3 提交后停止，等待全新独立验收代理第 4 步复审**；复审通过前 A 不进入第 5 步。若复审仍有阻塞，A 仅继续修订本矩阵与报告第 1~3 节。

### 3.9 B7 第4步复审（C3，2026-12-13）

> 复审代理 B7（全新独立，只读）。复审对象 C3=`399de48`（父 `28ef6a9`）；`git show --stat 399de48` 确认 C3 仅改 `ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md`，未触 `src/web/tests`。C3 为文档提交，C2 复跑基线（unit 119 / contract 8 / integration 31 / ui 29 / typecheck 0）在代码零改动下继续有效，本轮未重复运行实现套件。

#### 3.9.1 机械与边界核对（通过）

- 脚本解析：29 个数据行 = 13 功能 AC（AC-001 + AC-002-TC/TU/TD + AC-003-BC/BV + AC-004-TC/TU/TD/BC/BV + AC-005 + AC-006）+ 9 AC-SEC + 7 RG；每行恰 10 列、单元格内无 ASCII `|`；状态 29/29 为“未开始”、证据列全空；29 个验收日志路径唯一且与 ID 一一匹配，selfcheck 路径齐备；ID 无重复。
- 命令与 `package.json` scripts 一致；新增 `tests/unit/imp-004a-web-plan-flow.test.mjs`（AC-005）与 `tests/unit/imp-004a-plan-convergence.test.mjs`（AC-006）均在 AC-001 白名单与 RG-001/RG-007 通配口径内。
- 范围：004b 四组与 `tasks/run` 均在 AC-001 步骤4 零 diff 片段锁；无 IMP-005/006/007/008/011；无新依赖（package.json/package-lock.json 零 diff 约束）、无数据迁移、无安全核心改动（AC-SEC-006 仍锁 `src/core/store.ts` 零 diff）；C3 未 commit/push、未碰 NAS 与 `fnbox-v2-fpk-fix` worktree。

#### 3.9.2 M7 闭环判定

- **M7-01 已解决**：AC-005 重写为函数体/标识符级断言 (a)~(e)：五动作 create（`POST /api/v1/plans`）+ apply（`/api/v1/plans/.../apply`，POST）配对；TasksPage 五动作均调用对应 apply；task.delete 的 apply 调用片段匹配 `confirm\s*:\s*['"]APPLY['"]`；apply 前引用计划 `summary`/`impacts`；旧 URL POST/PATCH/DELETE 负向锁（GET 与 `/run` 豁免）；失败非 0 并打印缺失符号。新增 web-plan-flow 单测有独立命令/日志/状态。`build:web` 仅打包、`test:ui` 为静态体检、无浏览器 E2E 的口径在 AC-005 步骤4-5、RG-005、RG-006 明确。可行性与 `web/src/api/files.ts:53-65` 范式、`web/src/pages/TasksPage.vue:119-221` 现有调用面对应。
- **M7-02 契约层已解决（残留读取通道见 M7b-01）**：AC-SEC-009 步骤4 固定 backup.create 域失败诚实契约（`ok=false`/HTTP 500/`FNBOX_INTERNAL`、plan `failed`、不写成功 change 账本、不写成功 plan.apply 审计、域内 failed 备份记录与 `backup.create` 审计保留、哈希链连续、故障注入 finally 清理）；AC-SEC-007 步骤3 与 AC-SEC-006 步骤4 已把该域失败纳入“失败不写成功账本/审计”；步骤5 明确 backup.verify 的 `result:'fail'` 属业务校验失败但 apply 成功（写成功 plan.apply/change），与域 IO 失败区分。
- **M7-03 已解决**：AC-002 拆 TC/TU/TD、AC-003 拆 BC/BV、AC-004 拆 TC/TU/TD/BC/BV，每行独立 `--test-name-pattern` 过滤命令、退出码断言、唯一 acceptance 日志与独立状态列（机械校验通过）；AC-SEC-001~009 仍每条覆盖两域五端点，RG-001~007 七项命令与基线（119/8/31/29/0/0/158）未删弱。
- **4 条建议全部落点可执行**：tasks/run 零 diff 锁入 AC-001 步骤4；五路由 Idempotency-Key 透传断言入 AC-SEC-008 步骤2；AC-006 步骤2 补 createPlan 正向断言；build:web 非类型验收口径入 AC-005/RG-005/RG-006。

#### 3.9.3 总判：【阻塞】（仅余 2 处矩阵文本澄清；M7-01/02/03 与 4 条建议均已闭环）

**M7b-01｜AC-SEC-009 步骤4(a)(b)：HTTP 500 错误响应与 `data.state='failed'` 读取通道自相矛盾**

- 位置：AC-SEC-009 步骤4(a) 要求 apply 响应 `j.ok===false`、HTTP 500、`error.code='FNBOX_INTERNAL'`；(b) 要求“计划持久化 `data.state='failed'`”；该行动证据列亦把 `data.state` 与 status/error.code 并列为响应断言。
- 问题：通用 apply 路由 `src/server.ts:822-823` 为 `ok(res, await applyPlan(...))`，applyPlan 抛错后由 `handle(...).catch(fail)` 处理，而 `fail()`（`src/server.ts:79`）只发送 `{ ok:false, error:e.toJSON() }`，**错误信封不含 `data`**。因此 500 响应体上的 `j.data.state` 为 `undefined`；若 (a) 与 (b) 都指 apply HTTP 响应体则不可同时满足。“持久化”本应经回读验证，但矩阵未指定通道，B8 第 6 步可能产生判定争议。
- 违反条款：`AI_AGENT.md` §3.2（机器可判定/命令可复现）、§3.5（证据明确）、§5.3（验收断言不明确必须判阻塞）。
- 修改建议（仅改矩阵文本，不降级、不改 errors.ts 核心映射）：在 AC-SEC-009 步骤4 明确——apply 响应为错误信封（`ok:false`/`error.code`，无 `data`）；applyPlan 在 backup.create 域失败分支先 `p.state='failed'; p.result=result; persist()` 再抛 `AppError('FNBOX_INTERNAL')`（plans.ts 白名单内），失败计划经 `GET /api/v1/plans/:id`（或读 `plans.json`）断言 `data.state='failed'`；(c)(d)(e)(f) 的账本/审计/哈希链/清理断言保持不变。若 A 第 5 步改用既有 4xx 码路线，须按矩阵括号要求先在报告第 1 节锁定状态码，并同样指定失败计划的回读通道。

**M7b-02｜AC-002-TU/TD、AC-003-BV、AC-004-TC/TU/TD/BC/BV 前置条件：独立过滤运行下跨 AC 数据不共享，须明确自包含自播种**

- 位置：AC-003-BV 前置“先经 AC-003-BC 成功路径准备一个合法备份”；AC-004-TC/TU/TD/BC/BV 前置“AC-002-*/AC-003-* 用例可复用夹具与已建数据”；结合矩阵第 8 行“分别过滤运行、分别取证、分别判定”。
- 问题：B8 按每行独立命令 `node --test --test-name-pattern="IMP-004a <ID>" tests/integration.test.mjs` 运行时，每次是独立 node 进程；`test.before`（`tests/integration.test.mjs:28-39`）按 `process.pid` 建 `/tmp/fnbox-it-<pid>` 并在 `test.after` 清理，非匹配 `test()` 不执行。故 AC-004-* 无法复用另一过滤进程中 AC-002-*/AC-003-* 已建数据，AC-003-BV 单独过滤运行时 AC-003-BC 用例也不执行；若测试依赖跨用例残留数据，B8 逐 ID 命令会失败，违背“每条独立可复现”。
- 违反条款：`AI_AGENT.md` §3.2（命令可复现）、§3.3（每条验收独立）、§4 第 4 步（证据/覆盖明确）。
- 修改建议（仅澄清，不降低断言）：在矩阵第 8 行或相关 AC 前置条件明确——每个被 `--test-name-pattern` 单独过滤的集成用例必须自包含：测试体内自行经 createPlan+apply（或直接写 tmp 夹具）准备所需任务/备份/校验数据并在 finally 清理，不得依赖另一 AC 过滤进程的残留；`npm run test:integration` 全量运行时可复用同进程夹具，但 B8 逐 ID 过滤命令必须各自 EXIT=0。

#### 3.9.4 非阻塞实施备注（不影响本次判定，供 A 第 5 步参考）

1. AC-005 步骤2(b) 正则 `confirm\s*:\s*['"]APPLY['"]` 要求 task.delete 的 apply 调用片段含对象字面量 `confirm:'APPLY'`；而 `web/src/api/files.ts:60` 范式是位置参数 `applyFilePlan(id, rv, confirm)`。A 设计 tasks-backups.ts 的 apply 签名与 TasksPage 调用时，须让 delete 调用点出现 `confirm:` 标记（如对象参数），否则静态断言会失败；五动作 create/apply 配对与 URL/method 断言同理需与最终签名一致。
2. AC-002-TD 步骤5 的 task-runs.json 历史保留为“若夹具可造”的条件断言，建议 A 在测试内自行造一条 run 记录以稳定覆盖 deleteTask 无级联（`src/domain/tasks.ts:35-37`）。
3. 本轮 C3 未改 src/web/tests，C2 基线复跑结果继续有效；第 5 步实施后 RG-001~007 与新增用例计数由 B8 第 6 步独立重跑回填。

#### 3.9.5 下一步指令

**矩阵总判【阻塞】（M7b-01、M7b-02 为 C3.1 文本澄清；M7-01/02/03 与 4 条建议均已闭环）。A 不得进入第 5 步实施**；仅可继续修订 `ACCEPTANCE.md` 矩阵与 `ACCEPTANCE_REPORT.md` 第 1~3 节，修订后重新提交全新独立验收代理第 4 步复审。B7 本轮未改 ACCEPTANCE.md 状态列（29 行保持“未开始”）、未改任何源码/测试/验收预期、未 commit/push、未碰 NAS 与 `fnbox-v2-fpk-fix` worktree。

### 3.10 A. C3.1 修订说明（实施代理，2026-12-13）

> 本轮为 B7 第 4 步复审（§3.9，C3=`399de48`）后的 C3.1 文本澄清，**仅改 `ACCEPTANCE.md` 与本报告第 1~3 节**；未进入第 5 步、未写 src/web/tests 实现代码、未自签通过、未 push。B7 §3.9 原文（§3.9.1~3.9.5）原样保留，未删改其结论。矩阵行数不变：仍 29 个数据行（13 功能 AC + 9 AC-SEC + 7 RG），每行 10 列、单元格无 ASCII 竖线、状态全“未开始”、证据列全空、29 条 acceptance 日志路径唯一。

#### 3.10.1 M7b-01 落点：失败计划 HTTP 错误信封与回读契约（AC-SEC-009 步骤4(a)(b)、证据列、§二最小补强）

- 取证（只读，未改码）：通用 apply 路由 `src/server.ts:822-823` 成功走 `ok(res, await applyPlan(...))`（`{ok:true,data:Plan}`）；applyPlan 抛错由 `src/server.ts:1244` 的 `handle(...).catch((e) => fail(res, asAppError(e)))` 处理；`fail()`（`src/server.ts:79`）只发 `{ok:false,error:e.toJSON()}`，`AppError.toJSON()`（`src/core/errors.ts:26-28`）字段为 `code/message/hint/retriable`，**错误信封无 `data`**。故原 (b) 在 apply HTTP 响应体断言 `data.state='failed'` 不成立，已删除该响应体断言。
- 修订后契约（AC-SEC-009 步骤4）：
  1. (a) apply HTTP 响应按错误信封断言：`j.ok===false`、HTTP 500、`j.error.code==='FNBOX_INTERNAL'`、`j.error.message` 非空、`j.data===undefined`（无 data）；错误字段名以 `error.toJSON()` 实际结构为准，不臆造 `data`。
  2. (b) 失败计划状态改为**回读断言**：apply 抛错后用管理员会话 `GET /api/v1/plans/:id`（`src/server.ts:821`，成功信封 `{ok:true,data:Plan}`）或直接读 `tmp/var/plans.json`，断言 `data.state==='failed'`。
  3. (c)~(f) 保持不变：不写成功 change 账本（planId 无 change 行、apply 前后行数相等）、不写成功 `plan.apply` 审计（成功 plan.apply 计数前后相等）、域内 `backup.create` 审计行与 `backups.json` 的 `status:'failed'` 记录保留为失败证据、失败审计若追加须经既有 `audit()` 机制并显式标记 failed 且不计入成功 plan.apply/成功账本、失败后哈希链连续、故障注入 finally 清理。
- 第 5 步允许的最小补强（本域写路径收敛范围内，不新增依赖、不碰 `src/core/store.ts` 审计格式、identity、fs-safe 与受控通道）：现 `applyPlan`（`src/domain/plans.ts:353-356`）仅在成功路径无条件 `p.state='applied'; p.result=result; persist(); change(); audit(); return p`；域函数抛错会直接越过 :353（计划停留内存态、不 persist），而 backup.create 域失败（`result.status==='failed'` 且不抛错，`src/domain/backups.ts:34-38`）会被误置 applied。第 5 步须在 plans.ts 域执行分支（约 :284-293）捕获 backup.create 的 `status:'failed'` 结果与域函数抛错：先 `p.state='failed'; p.result=result; persist()`（可加可选 `error` 字段；`Plan.state` 联合类型已含 `'failed'`，`src/domain/plans.ts:13`，plans.json 为 JSON 无数据迁移），再抛 `AppError('FNBOX_INTERNAL', ...)` 由 `fail()` 发 500 错误信封。对应集成测试断言即 AC-SEC-009 步骤4(a)(b)(c)(d)(e)(f)。若第 5 步改用既有 4xx 码路线，须先在报告第 1 节锁定状态码并同样指定失败计划回读通道（矩阵 (a) 已保留该括号要求）。

#### 3.10.2 M7b-02 落点：过滤运行用例自包含（矩阵抬头全局约定 + 点名行前置条件）

- 矩阵抬头新增“C3.1 过滤运行自包含约定（M7b-02）”：`--test-name-pattern` 每次为独立 node 进程；`test.before`（`tests/integration.test.mjs:28-39`）按 `process.pid` 建隔离 tmp 与端口（18700+pid%100）、`test.after` 杀进程并 `fs.rmSync` 清理；非匹配 `test()` 不执行，跨 AC 已建数据不共享；每个过滤用例须在测试体内自播种（自行 createPlan+apply 或直接写 tmp 夹具）并在 finally 清理，不得依赖另一过滤进程残留；全量 `npm run test:integration` 可复用同进程夹具，但 B8 逐 ID 过滤命令必须各自 EXIT=0；测试名与 `--test-name-pattern` 过滤命令一一对应、日志路径唯一。
- 点名行前置条件已逐行改为自包含：AC-002-TU、AC-002-TD、AC-003-BV、AC-004-TC/TU/TD/BC/BV；并同步强化 AC-SEC-004/005/006/007/009（AC-SEC-006/007 原“完成 AC-002-*/AC-003-* 成功 apply”“同 AC-SEC-006”等跨 AC 依赖，改为测试体内自行成功 apply、自行做 backup.create 故障注入）。AC-002-TC、AC-003-BC、AC-SEC-001/002/003/008 本就只依赖夹具与自身请求，抬头全局约定同样覆盖。

#### 3.10.3 三条非阻塞实施备注处置

1. **AC-005 静态正则不绑死单一语法（采纳，落 AC-005 步骤2(b)）**：改为允许对象参数写法（`confirm:'APPLY'`，正则 `confirm\s*:\s*['"]APPLY['"]`）**或**位置参数等价写法（如 `applyXxxPlan(id, rv, 'APPLY')`，在 delete 调用片段内匹配位置实参 `['"]APPLY['"]`），并注明静态断言须与最终真实调用风格对齐（参照 `web/src/api/files.ts:60` 位置参数范式），避免把实现绑死到对象字面量。
2. **AC-002-TD 测试内自造 run/task 记录（采纳，落 AC-002-TD 前置条件与步骤5）**：前置改为测试体内自行 createPlan+apply 播种任务并自行写一条 task-runs 历史（或经 runTask 产生）；步骤5 由“若存在 `tmp/var/task-runs.json` 则断言”改为“断言测试自造的 `tmp/var/task-runs.json` 中该任务运行历史在删除后保留（deleteTask 无级联，`src/domain/tasks.ts:35-37`），finally 清理自造数据”，稳定覆盖无级联。
3. **基线计数仅参考、B8 第 6 步重跑回填（采纳，落矩阵第三节粒度说明与本说明）**：119/8/31/29/0/0/158 为 C2/C3 只读复跑参考（B7 §3.1/§3.9），第 5 步实施后由 B8 第 6 步独立重跑回填实际增量，未重跑计数不得作为通过证据；本报告不把基线计数当作通过结论。

#### 3.10.4 边界与提交

- 本轮仅显式 `git add ACCEPTANCE.md ACCEPTANCE_REPORT.md` 提交 C3.1；未 add png/log/dist/node_modules，未 push，未碰 NAS 与 `fnbox-v2-fpk-fix` worktree。
- 矩阵机械自检：29 数据行 ×10 列、单元格无 ASCII 竖线、状态 29/29 为“未开始”、证据列全空、29 条 acceptance 日志与 ID 一一对应且唯一；ID 无重复（13 功能 AC + 9 AC-SEC + 7 RG）。
- 仍不进入第 5 步；C3.1 提交后停止，等待 B7 对 C3.1 复审。

### 3.11 B7 第4步复审（C3.1，2026-12-13）

> 复审代理 B7（全新独立，只读）。复审对象 C3.1=`041ab15`（父 `399de48`）；`git diff --name-only 399de48 041ab15` 仅 `ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md`，未触 `src/web/tests`。本轮未改 ACCEPTANCE.md 状态列/源码/测试，未 commit/push。

#### 3.11.1 机械复核（通过）

- 29 个真实数据行（13 功能 AC + 9 AC-SEC + 7 RG）均为 10 列；单元格无 ASCII `|`（按 `|` 切分恰 10 段，无内部竖线破列）；状态列（第 9 列）29/29 为“未开始”；证据列（第 10 列）全空；29 条 `tests/reports/imp-004a-<ID>-acceptance.log` 路径唯一且与 ID 一一匹配，selfcheck 路径齐备；ID 无重复。
- 验证命令与 `package.json` scripts 一致；逐 ID `node --test --test-name-pattern="IMP-004a <ID>"` 过滤命令与矩阵声明的测试名一一对应。AC-SEC-001~009 仍每条覆盖两域五端点（SEC-004 版本敏感三动作、SEC-005 红/黄/绿确认词、SEC-006 五动作审计哈希链、SEC-007 成功+失败账本含 backup.create 域失败、SEC-008 通用端点+五路由幂等透传、SEC-009 全失败态与 verify 业务 fail 区分）；RG-001~007 七项命令与基线（119/8/31/29/0/0/158）保留未删弱。
- 范围边界：C3.1 仅改两个 md；无 IMP-004b（ssh/hosts、settings/theme、settings/dashboard、reports/run）与 IMP-005/006/007/008/011；`tasks/run` 仍由 AC-001 步骤4 零 diff 片段锁；零新依赖、无数据迁移、未碰 `src/core/store.ts`/`identity.ts`/`fs-safe` 安全核心（AC-SEC-006 锁 store.ts 零 diff）。

#### 3.11.2 M7b 闭环判定

- **M7b-01 已解决**：AC-SEC-009 步骤4(a) 改为错误信封断言 `j.ok===false`、HTTP 500、`j.error.code==='FNBOX_INTERNAL'`、`j.error.message` 非空、`j.data===undefined`，错误字段以 `AppError.toJSON()`（`src/core/errors.ts:26-28` = `code/message/hint/retriable`）为准，并明确不得在 apply 响应体断言 `data.state`；(b) 失败计划改经 `GET /api/v1/plans/:id`（`src/server.ts:821` 成功信封 `{ok:true,data:Plan}`）或直接读 `tmp/var/plans.json` 回读 `data.state==='failed'`；(c)~(f) 保留——不写成功 change 账本、不写成功 `plan.apply` 审计、域内 `backup.create` 审计行与 `backups.json` 的 `status:'failed'` 记录保留为失败证据、失败审计若追加须经既有 `audit()` 显式标记 failed 且不计入成功 plan.apply/成功账本、失败后哈希链连续、故障注入 finally 清理。第 5 步最小补强路径明确：applyPlan 域执行分支（约 `plans.ts:284-293`）捕获 backup.create `status:'failed'` 与域函数抛错后，先 `p.state='failed'; p.result=result; persist()` 再抛 `AppError('FNBOX_INTERNAL')`；`Plan.state` 联合类型已含 `'failed'`（`src/domain/plans.ts:22`；矩阵 §二/§3.10.1 引 `:13` 为接口起始行，行号漂移不影响“类型已含 failed”这一事实），plans.json 为 JSON 无 schema 迁移。矩阵契约与真实 `fail()`（`server.ts:79`，错误信封无 `data`）、通用 apply 路由（`server.ts:822-823`）、外层 `handle(...).catch(fail)`（`server.ts:1244`）一致。
- **M7b-02 已解决**：矩阵抬头新增“C3.1 过滤运行自包含约定（M7b-02）”，写明每次 `--test-name-pattern` 为独立 node 进程、`test.before`（`tests/integration.test.mjs:28-39`）按 `process.pid` 建隔离 tmp 与端口（18700+pid%100）、`test.after` 杀进程并清理、非匹配 `test()` 不执行、跨 AC 已建数据不共享；每个过滤用例须在测试体内自播种（自行 createPlan+apply 或直接写 tmp 夹具）并 finally 清理，全量 `npm run test:integration` 可复用同进程夹具，但 B8 逐 ID 过滤命令必须各自 EXIT=0；测试名与 pattern 一一对应、日志路径唯一。点名行 AC-002-TU/TD、AC-003-BV、AC-004-TC/TU/TD/BC/BV 与 AC-SEC-004/005/006/007/009 前置条件均已逐行写明“过滤运行自包含、不依赖他进程残留”；AC-002-TC/AC-003-BC/AC-SEC-001/002/003/008 仅依赖夹具与自身请求（401/403/幂等），抬头全局约定同样覆盖。

#### 3.11.3 三条非阻塞备注处置（均已落入矩阵/报告）

1. AC-005 步骤2(b) 允许对象参数写法（`confirm:'APPLY'`，正则 `confirm\s*:\s*['"]APPLY['"]`）**或**位置参数等价写法（如 `applyXxxPlan(id, rv, 'APPLY')`，在 delete 调用片段内匹配位置实参 `['"]APPLY['"]`），并要求静态断言与最终真实调用风格对齐（参照 `web/src/api/files.ts:60` 位置参数范式），不把实现绑死单一语法。
2. AC-002-TD 前置条件与步骤5 改为测试内自行 createPlan+apply 播种任务并自造一条 task-runs 历史（或经 runTask 产生），断言删除后该历史保留（deleteTask 无级联，`src/domain/tasks.ts:35-37`），finally 清理自造数据。
3. 基线 119/8/31/29/0/0/158 仅为 C2/C3 只读复跑参考；矩阵第三节粒度说明与报告 §3.10.3 明确第 5 步实施后由 B8 第 6 步独立重跑回填实际增量，未重跑计数不得作为通过证据。

#### 3.11.4 总判：【矩阵通过】

C3 的 M7-01/02/03、C3.1 的 M7b-01/02，以及 4 条建议与 3 条备注均已在矩阵中闭环；29 行机械格式、证据/日志、子功能覆盖、安全红线强验证、回归覆盖、范围边界与公共接口行为变更覆盖均满足协议第 4 步要求。**矩阵可进入 A 第 5 步实施。**

#### 3.11.5 第 5 步实施与第 6 步验收提示（不构成阻塞）

1. AC-SEC-009 步骤4(a) 默认固定 HTTP 500/`FNBOX_INTERNAL`；若 A 第 5 步改用既有 4xx 码路线，须先在报告第 1 节锁定实际状态码，并同样以 GET/plans.json 回读 failed 状态，B8 第 6 步按锁定码验收。
2. AC-005 静态断言须与最终 apply 函数签名/调用风格一致（对象或位置 confirm 落地后，测试正则同步），避免静态测试与实现签名不符。
3. 矩阵引用的个别源码行号（如 `plans.ts:13` 与 state 实际 `:22`、server.ts 路由行）可能随实现漂移，B8 第 6 步以符号/路由 marker 定位为准。
4. 第 5 步实施后 RG-001~007 与新增用例计数由 B8 第 6 步独立重跑回填；B7 本轮不运行实现套件（C3.1 仅文档提交，C2 基线复跑结果继续有效）。
5. B7 本轮仅追加本 §3.11 至 `ACCEPTANCE_REPORT.md` 第 3 节，未改 `ACCEPTANCE.md`（29 行保持“未开始”）、未改 `src/web/tests`、未 commit/push、未碰 NAS 与 `fnbox-v2-fpk-fix` worktree。

## 4. 第 6 步独立验收报告（B8）

> 验收代理：全新独立验收代理 **B8**（非实施代理 A）。对象：分支 `ai/improve-imp-004a`，HEAD=`13e71876d71003e02cbf999b5f4f1f5965d8e39e`（父 `041ab15`）。时间：2026-12-13（Asia/Shanghai）。
> 方法：只读 `src/ tests/ web/ docs/ ACCEPTANCE.md ACCEPTANCE_REPORT.md`；以 `ACCEPTANCE.md` 每行“验证命令/断言”为准，在仓库根**逐条独立进程复跑**并落盘 `tests/reports/imp-004a-<ID>-acceptance.log`；Read 全部 19 个新增集成测试体（`tests/integration.test.mjs:955-1614`）确认其真实校验审计行/账本/落盘/状态码/错误信封/回读等副作用，而非仅断言 200；另起临时 `DATA_DIR`/端口用 curl 做独立活探针（`tests/reports/imp-004a-B8-probe.log`）。
> 纪律：未修改 `src/web/tests` 任何源码与测试、未改 `ACCEPTANCE.md` 第 1~8 列验收条目与预期；仅写 `ACCEPTANCE.md` 第 9/10 列与本节；**未 git commit、未 push**；未碰 NAS/SSH 与 `fnbox-v2-fpk-fix` worktree；29 张 `docs/assets/task-b-nas-*.png` 未跟踪且未动。

### 4.1 总判：**全部通过（29/29）**

13 个功能 AC + 9 个 AC-SEC + 7 个 RG 全部判 **通过**；RG-001~RG-007 真实 EXIT 均为 0；**无失败项、无阻塞项**。A 第 5 步自检参考计数（unit 130 / contract 8 / integration 50 / ui 29 / typecheck 0 / build 0 / npm test 188）与 B8 独立复跑**完全一致**。**无需进入第 7 步修复循环；可进入 A 第 8 步归档/提交/本地合并。**

### 4.2 逐行结果表（13 功能 AC + 9 AC-SEC）

| 验收ID | 子功能 | 状态 | 证据（命令 / EXIT / 关键输出 / 日志） |
|---|---|---|---|
| AC-001 | 范围与纪律、零依赖、零越界 | 通过 | `git diff --name-only a7e1138..13e7187 -- src tests web package.json package-lock.json` 仅 7 文件且全在白名单；package.json/package-lock.json 零 diff；store.ts/identity.ts/fs-safe.ts 零 diff；server.ts 变更行无 004b 四组与 tasks/run 标记，独立花括号配平五块全 EQUAL；`npm run typecheck` EXIT=0（error TS=0）、`npm run build` EXIT=0。日志 `tests/reports/imp-004a-AC-001-acceptance.log` |
| AC-002-TC | task.create 计划全链路 | 通过 | 过滤 `node --test --test-name-pattern="IMP-004a AC-002-TC" tests/integration.test.mjs` EXIT=0，1/1 pass；planned/yellow、计划阶段 tasks.json 零新增、预览 summary/impacts/rollback、错版本 412 无副作用、正确版本 apply applied 并落盘+GET 可见。日志 `imp-004a-AC-002-TC-acceptance.log` |
| AC-002-TU | task.update 计划全链路 | 通过 | EXIT=0，1/1；rv=任务 updatedAt、apply 前字段不变、412 无副作用、正确版本 apply 后 enabled 翻转并持久化。日志 `imp-004a-AC-002-TU-acceptance.log` |
| AC-002-TD | task.delete 红级全链路+无级联 | 通过 | EXIT=0，1/1；red 计划、APPLY 后 result={deleted:id}、tasks.json/GET 移除、task-runs 历史保留。日志 `imp-004a-AC-002-TD-acceptance.log` |
| AC-003-BC | backup.create 计划全链路 | 通过 | EXIT=0，1/1；yellow、计划阶段 backups.json/目录零新增、412、apply success 含 id/files/bytes/path、目录+JSON+GET 三证。日志 `imp-004a-AC-003-BC-acceptance.log` |
| AC-003-BV | backup.verify 计划全链路 | 通过 | EXIT=0，1/1；green、rv=备份 at、apply 前 verifications 不增、412、apply result=pass 并追加校验行+GET 可见。日志 `imp-004a-AC-003-BV-acceptance.log` |
| AC-004-TC | task.create 成功契约 | 通过 | EXIT=0，1/1；Plan 9 字段+Task 7 字段齐全、tasks.json 与 GET 一致、无 adminPasswordHash。日志 `imp-004a-AC-004-TC-acceptance.log` |
| AC-004-TU | task.update 成功契约 | 通过 | EXIT=0，1/1；更新后 Task 持久化、文件/GET 一致、无敏感字段。日志 `imp-004a-AC-004-TU-acceptance.log` |
| AC-004-TD | task.delete 成功契约 | 通过 | EXIT=0，1/1；result 严格 {deleted:id}、JSON/GET 移除、task-runs 保留、无敏感字段。日志 `imp-004a-AC-004-TD-acceptance.log` |
| AC-004-BC | backup.create 成功契约 | 通过 | EXIT=0，1/1；BackupRecord 7 字段 status=success、backups.json/目录/GET 一致。日志 `imp-004a-AC-004-BC-acceptance.log` |
| AC-004-BV | backup.verify 成功契约 | 通过 | EXIT=0，1/1；校验行 6 字段、result=pass、verifications.json 与 GET 一致。日志 `imp-004a-AC-004-BV-acceptance.log` |
| AC-005 | 前端两步流静态断言+兼容 | 通过 | `node --test tests/unit/imp-004a-web-plan-flow.test.mjs` EXIT=0，5/5；`npm run test:unit` 130/130；`npm run build:web` EXIT=0（vite built，仅打包非 web 类型验收）；`npm run test:ui` 29 PASS/0 FAIL/0 WARN、100 分；ResticBackupPanel/restic 快照备份/backupView 三 token 命中。日志 `imp-004a-AC-005-acceptance.log` |
| AC-006 | 写路径静态收敛锁+零依赖 | 通过 | `node --test tests/unit/imp-004a-plan-convergence.test.mjs` EXIT=0，6/6；五路由片段负向无直调+正向 createPlan、applyPlan 仍调五域写、server 不 import 五写符号（listBackups/runTask 保留）、片段无 change(；test:unit 130/130；package 零 diff。日志 `imp-004a-AC-006-acceptance.log` |
| AC-SEC-001 | 未认证 401 零副作用 | 通过 | 过滤 EXIT=0，1/1；五端点裸 fetch 均 401 FNBOX_UNAUTHORIZED；impDataSnapshot 前后 deepEqual（tasks/backups/verifs/changes/audits 零变化）。日志 `imp-004a-AC-SEC-001-acceptance.log` |
| AC-SEC-002 | 非管理员 403 零副作用 | 通过 | EXIT=0，1/1；五端点 403 FNBOX_FORBIDDEN、GET /api/v1/plans 计数不增、数据快照不变。日志 `imp-004a-AC-SEC-002-acceptance.log` |
| AC-SEC-003 | 缺/错 CSRF 403 | 通过 | EXIT=0，1/1；缺 token 与 wrong-token 五端点均 403；审计与数据快照相等。日志 `imp-004a-AC-SEC-003-acceptance.log` |
| AC-SEC-004 | 乐观锁 412/409 无副作用 | 通过 | EXIT=0，1/1；update/delete/verify 错版本均 412 且无成功 plan.apply/change，正确版本逐条 apply 成功；过期 409 分支由 AC-006 静态用例锁定。日志 `imp-004a-AC-SEC-004-acceptance.log` |
| AC-SEC-005 | 红级确认词/黄绿免确认 | 通过 | EXIT=0，1/1；delete 缺/NO/YES/apply 均 412 且任务保留，APPLY 成功；黄/绿动作免 confirm 成功。日志 `imp-004a-AC-SEC-005-acceptance.log` |
| AC-SEC-006 | 审计哈希链 | 通过 | EXIT=0，1/1；五动作 plan.apply 审计 actor=seven、detail.kind/planId 匹配；64hex+prevHash 逐条衔接连续；412 失败无成功审计；store.ts 零 diff。日志 `imp-004a-AC-SEC-006-acceptance.log` |
| AC-SEC-007 | 变更账本成功写/失败不写 | 通过 | EXIT=0，1/1；成功 change 行字段齐全，delete after={deleted:id}、backup.create/verify after 含对应结果；412/403/缺确认/backup 域失败均无 change；五路由片段无 change(。日志 `imp-004a-AC-SEC-007-acceptance.log` |
| AC-SEC-008 | 幂等与重复提交 | 通过 | EXIT=0，1/1；通用端点+五路由同 Idempotency-Key 返回同一 plan id；已 applied 重复 apply 200 且记录/审计/账本计数不变。日志 `imp-004a-AC-SEC-008-acceptance.log` |
| AC-SEC-009 | 失败/降级诚实语义 | 通过 | EXIT=0，1/1；task 校验 400、缺失 update/delete/verify 404；backup.create 故障注入 500 错误信封无 data、GET 回读 failed、无成功 change/plan.apply 但域内 failed 记录与 backup.create 失败审计保留且链连续；backup.verify 业务 result=fail 但 apply 成功。日志 `imp-004a-AC-SEC-009-acceptance.log` |

### 4.3 RG 回归表（RG-001~007，B8 独立复跑，EXIT 必须为 0）

| 回归ID | 命令 | EXIT | B8 真实计数 | 日志 |
|---|---|---|---|---|
| RG-001 | `npm run test:unit` | 0 | # tests 130 / # pass 130 / # fail 0（基线 119 + 新增 11：web 5 + convergence 6，ok 52-62） | `imp-004a-RG-001-acceptance.log` |
| RG-002 | `npm run test:contract` | 0 | # tests 8 / # pass 8 / # fail 0；TasksPage 三 token 断言通过 | `imp-004a-RG-002-acceptance.log` |
| RG-003 | `npm run test:integration` | 0 | # tests 50 / # pass 50 / # fail 0（基线 31 + 新增 IMP-004a 19，日志 19 条 `ok - IMP-004a`） | `imp-004a-RG-003-acceptance.log` |
| RG-004 | `npm run test:ui` | 0 | 29 [PASS] / 0 [FAIL] / 0 [WARN]，综合得分 100/100 | `imp-004a-RG-004-acceptance.log` |
| RG-005 | `npm run typecheck` | 0 | tsc 无任何 error TS（web 不参与） | `imp-004a-RG-005-acceptance.log` |
| RG-006 | `npm run build` | 0 | tsc+bundle-server+build:web 成功；`app/server/dist/index.js`（2032604 bytes）、`app/server/public/index.html`、`public/assets/`（47 文件）齐备 | `imp-004a-RG-006-acceptance.log` |
| RG-007 | `npm test` | 0 | # tests 188 / # pass 188 / # fail 0（130 unit + 8 contract + 50 integration），UI FAIL 0/WARN 0；IMP-004a 用例被通配纳入 | `imp-004a-RG-007-acceptance.log` |

> 计数与 A 第 5 步自检参考值（130/8/50/29/0/0/188）逐项一致；以上均为 B8 本会话独立进程复跑所得，非引用 A 日志。

### 4.4 安全红线副作用级强验证（Read 断言确认，非仅 200）

- **身份/授权/CSRF（AC-SEC-001/002/003）**：测试体分别用裸 `fetch`（无 `x-trim-*`/Cookie）、`x-trim-isadmin:0` 覆盖、缺/错 `x-fnbox-csrf` 打五端点，并以 `impDataSnapshot()`（tasks/backups/verifications/changes/audits 计数与 JSON 序列化）与 `GET /api/v1/plans` 计数断言**零写入/零建计划**；B8 另以 curl 活探针复现 401/403/403。
- **乐观锁/确认词（AC-SEC-004/005）**：错版本 apply 断言 412 且 `readAuditRows()` 无该 planId 的成功 `plan.apply`、`impReadChanges()` 无该 planId 账本；delete 缺/错 confirm 断言 412 且任务仍在，APPLY 后才删除；黄/绿动作免确认。
- **审计哈希链（AC-SEC-006）**：`impAssertAuditChain()` 对全部真实审计行校验 64hex hash、首行 GENESIS、其余 `prevHash` 等于上一行 hash；五动作成功 apply 均有 `plan.apply` 且 `actor=seven`、`detail.kind/planId` 匹配；失败 apply 无成功审计；`git diff -- src/core/store.ts` 为空。
- **变更账本（AC-SEC-007）**：成功 apply 后逐字段断言 change 行（ts/actor/target/before/after/planId），并对 delete/backup.create/backup.verify 的 `after` 形状做精确断言；412/403/缺确认/backup.create 域失败四类路径断言无该 planId change 行；五路由处理器片段经 AC-006 静态锁确认无 `change(` 绕过。
- **幂等（AC-SEC-008）**：通用端点与五路由兼容入口同 `Idempotency-Key` 两次返回同一 plan id；已 applied 计划重复 apply 后 tasks 记录数、审计行数、change 行数三者前后相等。
- **失败不伪造（AC-SEC-009）**：backup.create 故障注入（`tmp/var/backups` 被普通文件占位致 ENOTDIR）断言 apply HTTP 500、`ok=false`、`error.code=FNBOX_INTERNAL`、响应体 `data===undefined`；失败计划经 `GET /api/v1/plans/:id` 回读 `state=failed`（而非在错误响应体断言 data.state）；无成功 change/plan.apply，但域内 `status:'failed'` 备份记录与 `action=backup.create/detail.status=failed` 审计保留、哈希链连续；backup.verify 损坏目录走业务 `result:'fail'` 但 apply `state=applied` 并写成功 plan.apply/change，与域 IO 失败明确区分。

### 4.5 独立活探针摘要（B8-probe，真实 HTTP + curl）

- 方式：临时 `DATA_DIR=/tmp/fnbox-b8-probe-<pid>`（var/etc/app）、独立端口 **18923**、`FNBOX_ACCESS_MODE=port` 起 `node app/server/dist/index.js`，curl + cookie jar + `x-fnbox-csrf` 打真实服务；结束 `trap` 杀进程并 `rm -rf` 临时目录（已确认端口释放、无残留进程/目录）。
- 结果：**FAILS=0、PROBE_EXIT=0**，覆盖：未认证 401（tasks/backups）、非管理员 403、缺/错 CSRF 403；task.create 计划预览（summary/impacts/rollback）→ 错版本 412 → 正确 apply applied → GET 可见；task.delete 缺/错 confirm 412 → APPLY 200 `{deleted:id}` → GET 消失；同 `Idempotency-Key` 两次同一 plan id、重复 apply 不增任务；backup.create 域故障 500 `FNBOX_INTERNAL` 无 data + GET 回读 failed + 无成功 change/审计；backup.verify 业务 fail 但 apply applied。
- 透明说明：探针首跑因**探针脚本自身**漏带网关身份头（`x-trim-userid/username/isadmin`）导致鉴权层 401（非产品缺陷，恰反向印证身份层生效）；修正 `call()` 按 jar 注入身份头后重跑 FAILS=0。完整命令与响应摘要见 `tests/reports/imp-004a-B8-probe.log`（gitignored，仅留盘）。

### 4.6 范围与边界核对（AC-001 独立复核）

- `git diff a7e1138..13e7187 --stat` 仅 9 个文件：`ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md`、`src/domain/plans.ts`、`src/server.ts`、`tests/integration.test.mjs`、`tests/unit/imp-004a-plan-convergence.test.mjs`、`tests/unit/imp-004a-web-plan-flow.test.mjs`、`web/src/api/tasks-backups.ts`、`web/src/pages/TasksPage.vue`；其中代码/测试/Web 7 文件全部落在 AC-001 白名单。
- `package.json`/`package-lock.json` 零 diff（零新依赖）；`src/core/store.ts`、`src/core/identity.ts`、`src/core/fs-safe.ts` 零 diff（审计哈希格式、身份/CSRF、受控通道核心未改）；无数据迁移（`Plan.error` 仅为 plans.json 可选 JSON 字段）。
- `tasks/run`（`taskRun` marker）与 IMP-004b 四组（ssh/hosts、settings/theme、settings/dashboard、reports/run）相对 `a7e1138` 在 `git diff -- src/server.ts` 中**无任何增删行**，独立花括号配平五块逐字 EQUAL；`tasks/run` 仍走 `runTask`（AC-006 守卫用例锁定）。
- `git status` 无暂存内容；29 张 `docs/assets/task-b-nas-*.png` 仍为未跟踪且未被 add；`tests/reports/*.log`、`dist/`、`node_modules/` 均未被跟踪；未 push。

### 4.7 失败/阻塞项：实际 vs 预期与影响面

**无失败项、无阻塞项。** 29 行命令 EXIT 均为 0、断言成立、证据完整；RG-001~007 全绿；安全红线均有副作用级断言与独立探针旁证。A 自检参考计数与 B8 复跑一致，未发现回归或越界。本轮不存在“实际 vs 预期”偏差，故无影响面扩散需要评估。

### 4.8 冻结建议与下一步

- **不进入第 7 步修复循环**（无失败/阻塞可修）。
- **可进入 A 第 8 步归档/提交/本地合并**：由实施代理 A 统一 `git add` 白名单路径（`ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md`、`src/domain/plans.ts`、`src/server.ts`、`tests/integration.test.mjs`、`tests/unit/imp-004a-plan-convergence.test.mjs`、`tests/unit/imp-004a-web-plan-flow.test.mjs`、`web/src/api/tasks-backups.ts`、`web/src/pages/TasksPage.vue`），**不得** add 29 张 png、`tests/reports/*.log`、`dist/`；提交与本地合并由 A 在第 8 步执行，B8 未 commit/push。
- 相邻遗留（不在本轮）：`tasks/run` 已接通绿级 `task.run` 但未纳入本轮计划化清单，按矩阵抬头约定留待后续批次；IMP-004b 四组（ssh/hosts、settings/theme、settings/dashboard、reports/run）同样留待 004b 先补风险表与审计。

### 4.9 需用户/组织者批准事项

- **无新增需批准事项。** 零新依赖；未改审计/身份/CSRF/受控通道安全核心；无数据迁移；验收标准（ACCEPTANCE.md 第 1~8 列）未被 B8 修改。
- 既有公共接口行为变更（五路由响应体由领域对象变为 Plan 信封、执行统一走 `POST /api/v1/plans/:id/apply`）已在 IMP-004a 矩阵方案 C 与 B7 第 4 步复审（§3.11）中明确覆盖并获原则批准，B8 仅按该既定契约验收，未发现越界。

---

## 5. 第 5 步实施自检报告（实施代理 A，2026-12-13，C4 待验收）

> 本节为实施代理 A 的第 5 步自检记录，**不代表第 6 步验收结论**。`ACCEPTANCE.md` 29 行（13 功能 AC + 9 AC-SEC + 7 RG）状态列已全部置“待验收”，证据列填自检命令/EXIT/日志路径；**未自签“通过/失败/阻塞”**，通过与否由全新 B8 第 6 步独立重跑判定。本节不写第 4 节（B8 预留），B7 §3.11 原文原样保留。本轮未 push、未碰 NAS 与 `fnbox-v2-fpk-fix` worktree、未 add 29 张 png 与 `tests/reports/*.log`/dist/node_modules。

### 5.1 改动文件清单（均在 AC-001 白名单内，提交时显式 add 9 个路径）

- `src/domain/plans.ts`：① `Plan` 接口新增可选 `error?: { code: string; message: string }`；② 新增 `TARGET_KINDS` 集合（task.create/update/delete、backup.create/verify）与 `mapDomainError()`（“不存在”→`FNBOX_NOT_FOUND` 404；“不能为空/不支持的任务动作”→`FNBOX_BAD_REQUEST` 400；其余兜底 `FNBOX_INTERNAL` 500；`AppError` 原样透传）；③ 五动作合并进 `TARGET_KINDS.has(p.kind)` 分支 try/catch：task.delete 先做存在性检查（缺失抛 404，因 `deleteTask` 对缺失 id 静默 no-op）；backup.create 拿到 `status:'failed'` 记录时先经既有 `audit(actor,'backup.create',target,{planId,status:'failed',error})` 保留失败审计再抛 `FNBOX_INTERNAL`；catch 中先 `p.state='failed'; p.result=result; p.error=...; persist()` 再抛错，从而跳过尾部成功路径（不写成功 change 账本、不写成功 plan.apply 审计）。成功路径（置 applied/persist/change/audit）语义未改。
- `src/server.ts`：tasks POST/PATCH/DELETE 与 backups POST/verify 五处理器改为组装 `planInput`（kind/target/params/actor=p.username/mobile，透传 `idempotency-key` 头）后 `ok(res, await createPlan(planInput))`；import 收敛为 `startTaskScheduler, runTask` 与 `listBackups`（移除五个域写符号）。`tasks/run`（`taskRun` marker）与两个 GET 路由零改动。
- `web/src/api/tasks-backups.ts`：保留 `fetchTasks/fetchBackups/runTask`；新增 `TaskPlan` 类型与 10 个函数（五动作各 `createXxxPlan` POST `/api/v1/plans` 与 `applyXxxPlan` POST `/api/v1/plans/:id/apply`，apply 体带 expectedVersion 与可选 confirm）。
- `web/src/pages/TasksPage.vue`：五动作改为“建计划→`openPlanConfirm` 预览 summary/impacts→Modal 确认→apply→toast/刷新”；task.delete 以位置参数 `'APPLY'` 传确认（对齐 `web/src/api/files.ts` 范式）；新增计划预览 Modal 与样式；保留 `ResticBackupPanel`、`restic 快照备份`、`backupView` 三 token 与 `runTaskNow`（/run 未动）。
- `tests/integration.test.mjs`：末尾追加 19 个 `test('IMP-004a <ID> ...')`（AC-002-TC/TU/TD、AC-003-BC/BV、AC-004-TC/TU/TD/BC/BV、AC-SEC-001~009），未改 test.before/after 夹具与既有 31 个用例；每个用例自包含自播种（createPlan+apply 或写 tmp 夹具）、finally 清理，测试名与 `--test-name-pattern` 一一对应。
- `tests/unit/imp-004a-web-plan-flow.test.mjs`：**新增**零依赖静态单测 5 用例（五动作 create/apply 配对 URL/method；页面五 apply 调用且 delete 片段含 APPLY；Modal 引用 summary/impacts；旧 URL 直写负向锁且 GET//run 豁免；保留 fetch/run）。
- `tests/unit/imp-004a-plan-convergence.test.mjs`：**新增**零依赖静态单测 6 用例（五路由片段负向无直调+正向 createPlan；applyPlan 仍调五域写；server import 锁与 listBackups/runTask 保留；AC-SEC-004 过期 409 分支静态锁定；AC-SEC-007 五路由片段无 `change(`；AC-001 tasks/run 守卫未被误改）。
- `ACCEPTANCE.md`：29 行状态置“待验收”并填 selfcheck 证据（本提交）。
- `ACCEPTANCE_REPORT.md`：追加本节；B7 §3.11（此前未提交）原文随 C4 一并提交，未改。
- **未改/未 add**：`package.json`、`package-lock.json`（零 diff）、`src/core/store.ts`、`src/core/identity.ts`、`src/core/fs-safe.ts`、`scripts/**`、`web/src/router/**`；29 张 `docs/assets/task-b-nas-*.png` 未跟踪且不 add；`tests/reports/*.log` 被 `.gitignore` 忽略仅留盘；`app/server/dist` 与 `app/server/public/assets` 为构建产物（gitignored）。

### 5.2 实现要点与 AC 映射

- **AC-001 范围纪律**：`git diff --name-only a7e1138 -- src tests web package.json package-lock.json` 仅列 `src/domain/plans.ts`、`src/server.ts`、`tests/integration.test.mjs`、`web/src/api/tasks-backups.ts`、`web/src/pages/TasksPage.vue`（两个新增单测为未跟踪，提交时显式 add）；`package.json`/`package-lock.json` 零 diff。用花括号配平脚本对 `tasks/run`（343 字符）与 004b 四组（settings/theme 187、settings/dashboard 202、ssh/hosts 连续区域 1182、reports/run 691）相对 `a7e1138` 逐字比对全部 `EQUAL`；`git diff a7e1138 -- src/server.ts` 仅 3 个 hunk（:21 import 行、:909 五路由 tasks 区域、:933 backups 区域），变更行无 004b/`tasks/run` 路径标记。
- **AC-002/AC-003 计划全链路**：五端点保留 URL/方法作为 createPlan 入口，计划生成阶段零领域副作用（tasks.json/backups.json/verifications.json 与审计/账本无新增），`GET /api/v1/plans/:id` 预览 summary/impacts/rollback，错误版本 412 无副作用，正确版本 apply 才落库；task.delete 红级须 `confirm:'APPLY'`，黄/绿级免确认。
- **AC-004 成功契约**：apply 成功响应为 `{ok:true,data:Plan}`，Task/BackupRecord/校验行字段齐全，文件落盘与 `GET /api/v1/tasks|backups` 双证一致，响应无 `adminPasswordHash`。
- **AC-005 前端两步流（M7-01）**：函数体/标识符级静态断言五动作 create+apply 配对、TasksPage 五处 apply 调用且 delete 调用片段携带 APPLY（允许对象 `confirm:'APPLY'` 或位置参数 `'APPLY'` 等价写法，对齐 files.ts 范式）、预览 Modal 引用 `summary/impacts`、旧 URL 直写被负向静态锁禁止（GET 与 `/run` 豁免）；`build:web` 仅证明 vite 可打包（esbuild 不做 web 类型检查），web 类型/标识符一致性由本静态单测与集成 API 测试承载，**本项目无浏览器 E2E，未声称 E2E 通过**。
- **AC-006 静态收敛锁**：五路由处理器片段负向断言无 `createTask/updateTask/deleteTask/createBackup/verifyBackup(`、正向断言均调 `createPlan(`；反向断言 `applyPlan` 仍调用五域写；`src/server.ts` 不再 import 五写符号（`listBackups`/`runTask` 保留）；五路由片段不得自行调 `change(`。
- **AC-SEC-001~003 身份/授权/CSRF**：未认证裸 fetch 五端点 401 `FNBOX_UNAUTHORIZED`；非管理员带正确 CSRF 403 `FNBOX_FORBIDDEN` 且计划数/数据快照不变；缺/错 CSRF 均 403 且审计/数据不变。
- **AC-SEC-004/005 乐观锁与确认词**：task.update/delete、backup.verify 错版本 412 且无成功 plan.apply/change；正确版本逐条 apply 成功（delete 带 APPLY）；过期 409 语义由静态断言锁定（不等待 TTL）；delete 缺/错 confirm（undefined/NO/YES/apply）一律 412 且任务保留，`APPLY` 成功；黄/绿动作免确认。
- **AC-SEC-006 审计哈希链**：五动作成功 apply 均写 `plan.apply` 审计（actor=seven、detail.kind/planId 匹配），当日 JSONL 哈希链连续；失败 apply（412 等）不写成功 plan.apply；`src/core/store.ts` 零 diff，审计哈希格式与 GENESIS 首行不变。
- **AC-SEC-007 变更账本**：成功 apply 写 `changes/YYYY-MM-DD.jsonl`（ts/actor/target/before/after/planId），task.delete 的 after 为 `{deleted:id}`、backup.create 为备份记录、backup.verify 为校验行；412/403/缺确认/backup.create 域失败均无成功 change 行；五路由不自行写账本。
- **AC-SEC-008 幂等**：通用 `POST /api/v1/plans` 与五路由兼容入口透传 `Idempotency-Key`，同 key 两次返回同一 plan id；已 applied 计划重复 apply 早返回 200 且不重复写记录/审计/账本。
- **AC-SEC-009 诚实失败（M7-02/M7b-01）**：task.create 空名称→400 `FNBOX_BAD_REQUEST`；task.update/delete 目标缺失→404（delete 须先带 APPLY 过红级确认门）；backup.verify 记录缺失→404；**backup.create 故障注入**（`tmp/var/backups` 被普通文件占位致 ENOTDIR）apply 返回错误信封 `ok=false`、HTTP 500、`error.code=FNBOX_INTERNAL`、**响应体无 `data` 字段**（`fail()` 结构 `{ok:false,error:{code,message,hint,retriable}}`），失败计划经 `GET /api/v1/plans/:id` 回读 `data.state='failed'`（applyPlan 抛错前已 persist），无成功 change 账本与成功 plan.apply 审计，域内 `status:'failed'` 备份记录与 `backup.create` 失败审计保留，哈希链连续，finally 清理；backup.verify 对无可校验文件的损坏目录返回业务 `result:'fail'` 但 apply 成功（state=applied、写成功 plan.apply/change），与域 IO 失败明确区分。

### 5.3 自检命令、退出码与计数（日志均在 `tests/reports/imp-004a-<ID>-selfcheck.log`，*.log 被 gitignore 仅留盘）

| 验收/回归 | 命令 | EXIT | 关键计数/输出 |
|---|---|---|---|
| AC-001 | 范围/diff/块比对/typecheck/build（`imp-004a-AC-001-selfcheck.log`） | 0 | 白名单 5 tracked + 2 新单测；pkg 零 diff；tasks/run 与 004b 四块 EQUAL；typecheck error TS=0；build 成功 |
| AC-002-TC/TU/TD | `node --test --test-name-pattern="IMP-004a AC-002-<ID>" tests/integration.test.mjs` | 0 | 各 1/1 pass |
| AC-003-BC/BV | 同上 `AC-003-<ID>` | 0 | 各 1/1 pass |
| AC-004-TC/TU/TD/BC/BV | 同上 `AC-004-<ID>` | 0 | 各 1/1 pass |
| AC-005 | `node --test tests/unit/imp-004a-web-plan-flow.test.mjs` + build:web + test:ui + token grep | 0 | 静态 5/5；build:web 成功（仅打包）；ui 29 PASS/0/0；三 token 命中 |
| AC-006 | `node --test tests/unit/imp-004a-plan-convergence.test.mjs` + pkg diff | 0 | 静态 6/6；package 零 diff |
| AC-SEC-001~009 | `node --test --test-name-pattern="IMP-004a AC-SEC-00<N>" tests/integration.test.mjs` | 0 | 各 1/1 pass（9 个独立进程） |
| RG-001 | `npm run test:unit` | 0 | **130/130 pass / 0 fail**（IMP-003 基线 119 + 新增 11：web 5 + convergence 6） |
| RG-002 | `npm run test:contract` | 0 | 8/8 pass / 0 fail |
| RG-003 | `npm run test:integration` | 0 | **50/50 pass / 0 fail**（基线 31 + 新增 IMP-004a 19） |
| RG-004 | `npm run test:ui` | 0 | 29 PASS / 0 FAIL / 0 WARN，综合得分 100 |
| RG-005 | `npm run typecheck` | 0 | error TS=0（web 不参与） |
| RG-006 | `npm run build` | 0 | tsc+bundle-server+build:web 成功，dist 与 public/assets 齐备 |
| RG-007 | `npm test` | 0 | **188/188 pass / 0 fail**（130 unit + 8 contract + 50 integration），UI FAIL 0 |

19 个集成 AC 均按矩阵 `--test-name-pattern` 逐 ID 在独立 node 进程过滤运行，各自 EXIT=0、日志路径唯一；全量 `npm run test:integration` 同进程 50/50。

### 5.4 自检中修复的测试夹具/提取器问题（均为测试侧，非实现缺陷）

1. **AC-005(c) 锚点误命中**：初版静态测试用 `planModalOpen` 首现位置提取 Modal 片段，命中 `<script>` 内 ref 声明而非模板；改为锚定模板绑定 `:open="planModalOpen"` 后 5/5 通过。
2. **convergence 函数体提取器花括号误配**：`applyPlan(id, input: { actor: string; ... })` 参数类型内联对象含 `{}`，旧提取器取函数名后第一个 `{` 误锚参数类型；改为先按括号深度配对参数列表 `()`、再取其后函数体 `{` 做花括号配平，AC-006(3) 恢复通过。
3. **SEC-002 计划列表结构**：`GET /api/v1/plans` 经 `listPlans()` 直接返回数组（非 `{plans:[]}`），断言改为 `j.data.length`。
4. **审计链兼容既有合成夹具**：全量集成运行时，IMP-002 既有用例（`tests/integration.test.mjs` 约 :688）向审计 JSONL 注入合成 `seed.marker`（prevHash=GENESIS、hash 为测试自造）用于导出/搜索测试；`impAssertAuditChain()` 对所有真实审计行严格校验 64hex 与逐条衔接，仅豁免该 `actor='seed-admin'` 测试夹具自身的 prevHash 链接（其后真实行仍指向上一原始行 hash）。过滤运行 IMP-004a 时该夹具不执行，链为纯净 GENESIS 起头。
5. **SEC-009 缺失 task.delete 的确认门顺序**：红级确认词校验先于域执行，缺失目标的 delete 须先带 `confirm:'APPLY'` 通过确认门，才会到达 plans.ts 的存在性检查并返回 404；测试已据此补 APPLY。

### 5.5 偏差、合规说明与待 B8 复核点

1. **计数增量（以 B8 第 6 步独立重跑为准）**：unit 130（基线参考 119，+11）、integration 50（基线 31，+19）、`npm test` 188（基线 158，+30）；contract/ui/typecheck/build 与基线一致。矩阵保留基线参考计数，未把未重跑计数当通过证据。
2. **失败契约码**：backup.create 域失败按 B7 §3.11.5 提示默认固定 HTTP 500/`FNBOX_INTERNAL`（`fail()` 错误信封无 `data`），失败计划状态经 GET 回读 `failed`；task 域普通 Error 在计划通道映射为 400/404（`mapDomainError`），未改动 tasks.ts/backups.ts 业务语义。
3. **前端 confirm 写法**：task.delete 采用位置参数 `applyTaskDeletePlan(id, rv, 'APPLY')`（对齐 `web/src/api/files.ts` 位置参数范式）；AC-005 静态断言同时允许对象字面量与位置参数两种等价写法，未把实现绑死单一语法。
4. **零标准降低/零新依赖/无迁移**：未新增依赖（package.json/package-lock.json 零 diff）；无数据库/文件 schema 迁移，`Plan.error` 为 plans.json 可选 JSON 字段；未碰 `src/core/store.ts` 审计哈希格式、`identity.ts` 身份/CSRF、`fs-safe.ts` 受控通道；审计哈希链与 GENESIS 格式不变。
5. **AC-001 日志修正**：初版 AC-001 日志因 node `-e` 引号转义问题对 tasks/run 误报 `EQUAL=false`；已改用 `/tmp/imp004a-ac001-check.cjs` 花括号配平提取重生成，tasks/run 与 004b 四组全部 EQUAL、EXIT=0（见 `tests/reports/imp-004a-AC-001-selfcheck.log`）。
6. **日志仅留盘**：`tests/reports/imp-004a-*-selfcheck.log` 被 `.gitignore` 忽略，不随 C4 提交；B8 第 6 步验收日志同名 `-acceptance.log` 由 B8 写入。
7. **状态边界**：本轮仅把 29 行置“待验收”，未写任何“通过/失败/阻塞”；报告第 4 节（B8 独立验收）保持占位未写；未进入第 6 步、未 push、未碰 NAS 与 `fnbox-v2-fpk-fix` worktree。

**实施代理 A 自检结论：五写路由 createPlan-only 收敛、plans.ts 失败诚实补强、前端两步流、两个零依赖静态单测与 19 个集成用例均已落地，RG-001~007 与 19 个过滤 AC 自检 EXIT=0；29 行已置“待验收”。是否通过由全新 B8 第 6 步独立判定。**
