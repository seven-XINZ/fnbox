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

### 1.8 AC 映射（22 行，详见根 `ACCEPTANCE.md` 第三节）

| 分组 | 行 ID | 覆盖点 |
|---|---|---|
| 范围与链路 | AC-001 | 最小 diff、零新依赖、不碰 004b/IMP-005+、不 push、不提交 png/log |
| 域全链路 | AC-002 | tasks 三动作计划预览→确认→apply；计划生成零副作用；delete 红级 |
| 域全链路 | AC-003 | backups 两动作计划预览→apply；预览零副作用 |
| 成功路径 | AC-004 | 五动作响应字段、持久化、GET 一致、无敏感泄露 |
| 前端兼容 | AC-005 | web 两步计划流适配、build:web、test:ui、契约 token、静态扫描 |
| 静态收敛 | AC-006 | 五路由片段不得直调域写函数；仅 plans.ts applyPlan 可调用；零依赖 |
| 安全红线 | AC-SEC-001 | 未认证 401 且无副作用（五端点） |
| 安全红线 | AC-SEC-002 | 非管理员 403、计划不新增、数据不变 |
| 安全红线 | AC-SEC-003 | 缺/错 CSRF 403、审计与数据零变化 |
| 安全红线 | AC-SEC-004 | 错误/过期 resourceVersion 409/412 无副作用；正确版本成功 |
| 安全红线 | AC-SEC-005 | task.delete 红级 APPLY；黄/绿确认策略与风险等级一致 |
| 安全红线 | AC-SEC-006 | plan.apply 审计哈希链连续、actor、失败无成功审计、store.ts 零 diff |
| 安全红线 | AC-SEC-007 | changes 账本成功写/失败不写、字段完整、路由不绕过 |
| 安全红线 | AC-SEC-008 | Idempotency-Key 复用；重复 apply 幂等无重复副作用 |
| 安全红线 | AC-SEC-009 | 非法参数/缺失备份/域失败/损坏备份明确失败或如实 fail，不伪造成功 |
| 回归 | RG-001 | `npm run test:unit`（基线 119 + 新增静态用例） |
| 回归 | RG-002 | `npm run test:contract`（8/8，TasksPage token） |
| 回归 | RG-003 | `npm run test:integration`（基线 31 + 新增 IMP-004a 用例） |
| 回归 | RG-004 | `npm run test:ui`（29 PASS/0 FAIL/0 WARN） |
| 回归 | RG-005 | `npm run typecheck`（error TS=0） |
| 回归 | RG-006 | `npm run build`（含 build:web 与产物） |
| 回归 | RG-007 | `npm test`（基线 158 + 增量，全绿） |

---

## 2. 第 0~3 步矩阵自检（实施代理 A，提交前；仅文档/矩阵一致性检查，未跑实现测试）

### 2.1 格式与机器可判定性

- 根 `ACCEPTANCE.md` 第三节为 **22 个数据行、10 列**（验收ID/功能/子功能/前置条件/操作步骤/预期结果/验证命令断言/证据要求/状态/证据）；经脚本校验每行恰为 10 列（11 个竖线分隔符），**单元格内无 ASCII 竖线 `|`**（AC-005 初稿 grep 正则中的 `\|` 已改为 `grep -e` 多模式）。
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

> 以下由 B7 在第 4 步独立填写，实施代理 A 不代笔、不预判结论。复审要点（依据 `AI_AGENT.md` 第 3、4 节与第 14 节）：
> 1. 每条 AC 是否机器可判定、证据要求是否明确、日志路径是否规范；
> 2. 是否覆盖 tasks/backups 两域全部子功能与“计划强制 + 预览→确认→apply 全链路”；
> 3. AC-SEC 写路径红线是否强验证（401/403/CSRF/确认词/版本/审计哈希链/账本/幂等/失败降级），tasks 与 backups 是否分别覆盖；
> 4. RG-001~007 是否完整、基线计数与增量口径是否清楚；
> 5. 范围边界是否干净（不碰 004b、不混 IMP-005+、零新依赖、无迁移、不 push、不提交 png/log）；
> 6. 选定方案 C 与响应形状变更/前端适配 AC-005 是否可执行、可验收；若认为应改为方案 B 或拆分 web 适配为后续 AC，请出具阻塞/修订意见，由 A 在 C3 修订矩阵，B7 不得自行修改验收标准。
>
> **B7 复审通过前，A 不得进入第 5 步实施；复审不通过时，A 仅按 B7 意见修订本矩阵与本报告第 1~3 节，不得开始写实现代码。**

## 4. 第 6 步独立验收报告（待 B7 第 6 步填写）

> 本轮（C2）不写本节。第 5 步实施自检置“待验收”后，由全新 B7 逐条运行 `ACCEPTANCE.md` 命令、记录退出码/关键输出/日志路径，对每条判 通过/失败/阻塞，回填 `ACCEPTANCE.md` 第 9/10 列并在本节输出独立报告、回归结果、失败/阻塞与冻结建议。
