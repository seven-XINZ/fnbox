# ACCEPTANCE_REPORT — IMP-002 审计导出与日志搜索管理员授权（CWE-862 修复）

> 本文件为 IMP-002 验收报告。第 0~3 步由实施代理建立报告头与只读侦察记录；**第 4 步矩阵复审由全新独立验收代理 B 追加章节，第 6 步独立验收由全新验收代理 B2 追加章节，实施代理不代笔任何复审/验收结论**。
>
> **IMP-001 完整验收报告见 `acceptance/ACCEPTANCE_REPORT-IMP-001.md`（17/17 通过）**；IMP-001 终态矩阵见 `acceptance/ACCEPTANCE-IMP-001.md`。

## 1. 轮次元信息（实施代理第 0~3 步填写）

| 项 | 内容 |
|---|---|
| 改进项 | IMP-002 审计导出与日志搜索端点补齐管理员授权（越权读取审计/变更日志，CWE-862 类） |
| 仓库/分支 | `/home/user/Doubao/chats/90371666548994/fnbox-v2`，分支 `ai/improve-imp-002`（从 IMP-001 闭环提交 C1=`0f412a4bfc6d9cdfd0af70c2b39208ab1b1ca453` 切出，未切回 `feat/fnbox-ai-batch`） |
| 阶段 | 第 0~3 步：只读理解 + 验收矩阵编写；**矩阵待全新独立验收代理第 4 步复审，复审通过前不得实施** |
| 活跃矩阵 | `ACCEPTANCE.md`（17 行：AC-001、AC-002、AC-SEC-001~008、RG-001~007，状态全“未开始”，10 列） |
| 允许改动 | 仅 `src/server.ts` 授权逻辑与公共接口行为（非管理员 200→403），最小 diff、优先复用 `requireAdmin(p)`；不改审计写入格式/哈希链、CSRF、路径校验、受控通道、能力降级；零新增依赖 |
| 非范围 | 前端路由守卫 `router.beforeEach` 与非管理员隐藏导出按钮/403 空态 UX 归 IMP-006；本轮预期 `web/` 零改动（见 AC-002）；不做数据迁移、不安装依赖、不 push |
| 批准依据 | 用户在 IMP-002 轮次指令中明确“已正式批准 IMP-002 进入正式轮次，允许最小改动修改身份/审计红线与公共接口，安全默认不得削弱”，并授权连续完成第 0~3 步、分提交不 push |

### 1.1 只读侦察证据（文件:行号，以 HEAD=`0f412a4` 为准）

- 全局身份中间件：`src/server.ts:1181-1187`（`principalOf` 失败对 `/api/` 抛 401 `FNBOX_UNAUTHORIZED`，先于路由分发）。
- 审计导出：`src/server.ts:1082-1085`（`GET /api/v1/audit/export`，当前无 `requireAdmin`，返回 `{ok:true,data:rows}`）。
- 日志搜索：`src/server.ts:1076-1081`（`source` 默认 `events`，白名单 `events|audit|changes`，未知 400 `FNBOX_BAD_REQUEST`；返回最近 200 条 reverse）。
- 授权原语：`src/core/identity.ts:101-103`（`requireAdmin` → 403 `FNBOX_FORBIDDEN`）；`isAdmin` 判定 `identity.ts:46`。
- 写入侧：`src/core/store.ts:39-51`（audit 哈希链）、`:53-57`（changes before/after）、`:59-63`（events kind/message/data，全仓无 `event(` 调用方）。
- 并行读取路径：`src/server.ts:1074-1075`（通用 pages 路由无 `requireAdmin`）→ `src/domain/pages.ts:900-908`（`pages/audit` 返回 audit+changes）；events 只读页 `pages.ts:812-829`（map/logs）。
- 前端：`web/src/pages/LogsPage.vue:9-13`（三 Tab）、`:143`（仅 audit 显示导出按钮）、`:162`（既有错误卡兜底）；`web/src/api/logs.ts:6-14`；`web/src/router/index.ts:26-27`（无 admin meta/守卫）；`web/src/config/navigation.ts:37-38,50`（audit 隐藏主导航、logs 可见，无 isAdmin 过滤）。
- 现有测试：`tests/integration.test.mjs:493` 仅裸 fetch 断言未认证 `audit/export` 401；无已认证 `logs/search` 调用；`req()` 默认 `x-trim-isadmin:1`，可经 `opt.headers` 覆盖为 0。

### 1.2 source 区分决策（待第 4 步复审确认）

`logs/search` 存在真实三源区分，拟采用**分级授权**：`audit`/`changes` 仅管理员（`requireAdmin`）；`events` 对已认证用户开放（200、数组，空目录为 `[]`）。依据：events 为运行事件遥测（无 actor 审计哈希、无 before/after 快照），且被未做管理员限制的 `pages/logs`、`pages/map` 消费；audit/changes 为敏感源。`audit/export` 与并行路径 `pages/audit` 仅管理员。未知 source 维持 400（白名单先于授权）。若复审认为应整端点管理员化，按复审结论修订矩阵，实施阶段不得自行放宽/收紧。

## 2. 第 4 步矩阵复审（全新验收代理 B3，2026-12-13）

> 本节由全新独立验收代理 B3（未参与 IMP-002 矩阵编写与实施）于第 4 步矩阵复审追加；实施代理不代笔。本轮仅做矩阵复审，未实施代码、未执行第 6 步验收。报告章节号沿用脚手架第 2 节（任务书所称“第 4 步矩阵复审”内容块）。

### 2.1 元信息

| 项 | 内容 |
|---|---|
| 复审代理 | 全新独立验收代理 B3（只读复审，未参与 IMP-002 编写/实施） |
| 时间 | 2026-12-13 16:53 +08:00（Asia/Shanghai） |
| 仓库/分支 | `/home/user/Doubao/chats/90371666548994/fnbox-v2`，分支 `ai/improve-imp-002` |
| HEAD | `253d845ce62fe8ecbd004cd976015a117c1426bb`（C2，docs(imp-002) 矩阵提交）；父提交 C1=`0f412a4`（IMP-001 闭环）；本地未 push |
| 复审对象 | 活跃矩阵 `ACCEPTANCE.md`（IMP-002，17 数据行，全“未开始”）+ 本报告脚手架 + PROGRESS.md 第 6 轮 + IMPROVEMENTS.md IMP-002 行 |
| 复审依据 | `AI_AGENT.md` 第 2.2、3、4（第 4 步）、5.3、5.4、10、14 节；任务书第 1~5 条 |
| 本轮写入 | 仅本文件（ACCEPTANCE_REPORT.md）第 2 节；未改 ACCEPTANCE.md、源码、测试、package.json、package-lock.json |

### 2.2 总结论

# **【阻塞】**

矩阵格式与回归骨架合格，但存在 **2 项必须修改项（M4-01、M4-02）**：并行泄露路径 `/api/v1/pages/audit` 已被独立证实对任意已认证用户返回 audit+changes，矩阵却在 AC-SEC-006 保留“不适用”退路（证据不足以支持该退路）；events 分级开放决策缺少“events 200 结构 + 不含审计/变更字段 + 源隔离”的确定性负向断言。**修改并经 B3 复审通过前，不得进入第 5 步实施。** 本轮不实施、不执行第 6 步。

### 2.3 逐条核验表

| 核验维度 | 结论 | 证据与说明 |
|---|---|---|
| 格式门禁（17 行/10 列/ID/状态/证据列） | 通过 | 脚本解析 `ACCEPTANCE.md`：数据行 17（AC-001、AC-002、AC-SEC-001~008、RG-001~007 = 2+8+7）；表头与每行均 10 列，无破坏表格的裸 ASCII 竖线；ID 唯一；状态列全为“未开始”（第 4 步时点无通过/待验收）；证据列全空；每行证据要求含 `tests/reports/imp-002-<ID>.log` 路径；矩阵头部证据约定（ACCEPTANCE.md:8）要求完整命令/退出码/关键输出入日志。 |
| 命令真实性 | 通过 | `package.json` scripts 实测：`test:unit=node --test tests/unit/*.test.mjs`、`test:contract=node tests/contract.test.mjs`、`test:integration=node tests/integration.test.mjs`、`test:ui=node scripts/ui-audit.mjs`、`typecheck=tsc -p tsconfig.json --noEmit`、`build=tsc -p tsconfig.json && node scripts/bundle-server.mjs && npm run build:web`、`build:web=vite build --config web/vite.config.ts`、`test=npm run build && node scripts/ui-audit.mjs && node --test tests/*.test.mjs tests/unit/*.test.mjs`；矩阵引用命令全部真实存在；`git diff`/`git diff --name-only`/`test -s/-d` 为真实 shell 检查。 |
| 基线计数与可复现性 | 通过 | 单测 `tests/unit/*.test.mjs` 共 115 个 `test(`（对应 RG-001 基线 115/115）；集成 `tests/integration.test.mjs` 共 21 个用例（对应 RG-003“既有 21 用例”）；`tests/unit/security-static.test.mjs` 5 个 `test(`（对应 AC-SEC-008“5/5”）；契约 `tests/contract.test.mjs` 8 个 `test(`，含 `:7`“35 页、8 组”、`:14`“10 域 46 项体检”（对应 RG-002）；`scripts/ui-audit.mjs` 定义 U01~U29（对应 AC-002/RG-004 的 29）。`tests/reports/` 目录存在且可写，`*.log` 被 `.gitignore:11` 忽略。 |
| 安全目标闭环（401/403/200/400/授权先于读取/CSRF/哈希链/回归） | 基本通过，1 处条件化缺口 | 未认证 401：AC-SEC-001（全局中间件 `src/server.ts:1181-1187` 先于路由，未认证 `/api/` 抛 FNBOX_UNAUTHORIZED）；非管理员 403 无数据：AC-SEC-002/003/007（`requireAdmin` `src/core/identity.ts:101-103` → FNBOX_FORBIDDEN）；管理员 200 结构不变：AC-SEC-005（audit 元素字段 ts/actor/action/hash/prevHash 与 `src/core/store.ts:47-50` 一致）；未知 source 400 保留：AC-SEC-003（白名单 `src/server.ts:1078` 先于授权，顺序见 AC-001 步骤 2）；授权先于读取：AC-SEC-007 + AC-001 步骤顺序；CSRF 对 GET 不适用（`src/core/identity.ts:73` GET 直接放行）且写路由 CSRF 回归由 AC-SEC-008 + 集成用例 `tests/integration.test.mjs:501,518` 覆盖；审计哈希链/写入格式不改：AC-SEC-008 diff 为空清单 + AC-001 diff 审查；RG-001~007 独立成条（unit/contract/integration/ui/typecheck/build/npm test），未以“整体 npm test 通过”替代子功能判定。**缺口**：AC-SEC-001/007 对 pages/audit 仍为“若 AC-SEC-006 纳入”条件句，见 M4-01。 |
| source 分级决策（events/audit/changes） | 条件通过，需补断言 | 独立核实 events 当前为非敏感运行遥测（详见 2.4），“events 对已认证开放”在当前代码下可接受；但 AC-SEC-004 仅断言 events 200/数组与 audit/changes 403 对比，**缺少“events 响应不含审计/变更字段 + 源隔离”的机器断言**，见 M4-02。audit/changes 仅管理员的分级本身正确（`src/core/store.ts:39-51` 哈希链、`:53-57` before/after 快照）。 |
| 并行泄露路径裁决：`GET /api/v1/pages/audit` | **不通过（阻塞）** | 独立证实该端点对任意已认证用户返回 audit+changes，且无既有管理员中间件排除（详见 2.5）。AC-SEC-006 现留“若复审超出范围则置不适用”退路，证据不支持该退路，见 M4-01。 |
| 范围与最小改动 | 基本通过，需明确落点 | 矩阵明确本轮仅改 `src/server.ts` 授权逻辑与公共接口行为（非管理员 200→403，用户已正式批准，见报告 1 节批准依据）；零新增依赖（AC-001 校验 package.json/package-lock.json 无变更）；不改审计写入/哈希链（`src/core/store.ts:39-51`）、CSRF（`src/core/identity.ts:72-86`）、路径校验（`src/core/fs-safe.ts`）、受控通道、降级（AC-SEC-008 diff 为空清单）；web/ 零改动（AC-002 校验 `git diff --name-only -- web/` 为空 + test:ui + build:web），前端守卫/403 空态归 IMP-006。**待明确**：AC-001 对 pages 守卫落点（server.ts 通用 pages 路由 vs pages.ts）表述为条件句，见 M4-01(d)；AC-002 内部措辞矛盾见 N-01。 |
| 可实施性（非管理员会话夹具/确定性/无 NAS 依赖/日志目录） | 通过 | 集成夹具 `tests/integration.test.mjs:19-26` `req()` 默认头 `x-trim-isadmin:1`，`opt.headers` 在默认头之后展开可覆盖为 `0`；成功范式见 `:535-553`（IMP-001 AC-SEC-004 非管理员 firewall/plans 403）。`test.before`（`:28-39`）spawn 本地 `app/server/dist/index.js`，固定端口 18700+pid%100、tmp 数据目录、FNBOX_DEV_IDENTITY=0/FNBOX_ACCESS_MODE=port，不依赖本机 NAS/docker；`test.after` 杀进程并清理 tmp。管理员/非管理员断言均为 HTTP 状态码 + error.code + 响应体结构，确定性可复现；`tests/reports/` 可写。 |
| 分支累积与本轮未改 src | 通过 | `git log --oneline -4`：253d845（C2 矩阵）→ 0f412a4（C1 IMP-001 闭环）→ 5e8c5a6 → da17025。`git diff --stat 0f412a4..253d845`：仅 ACCEPTANCE.md、ACCEPTANCE_REPORT.md、IMPROVEMENTS.md、PROGRESS.md 四个文档（+115/-521），**本轮第 0~3 步未改 src/web/tests/scripts/package.json**。`git status --short`：无已跟踪文件修改，仅 31 个未跟踪 `docs/assets/task-b-nas-*.png`（历史截图，本轮未碰）。`git diff --stat feat/fnbox-ai-batch...HEAD -- src web scripts` 为空（分支累积差异仅 tests/ 与 acceptance/ 文档）。 |

### 2.4 独立核实：events 源敏感性结论（对应 M4-02）

- 写入器定义：`src/core/store.ts:59-63` `event(kind, message, data={})` 写入 `events/<date>.jsonl`，行结构为 `{ts, kind, message, ...data}`。
- 调用方核查：全仓 Grep `event\s*\(` 与 `event(`（排除 node_modules）仅命中定义处 `src/core/store.ts:59` 及 PROGRESS/ACCEPTANCE/本报告文档；**src 内零调用方**，当前 events 目录无应用写入（空目录时 `readJsonl` 返回 `[]`，`src/core/store.ts:65-72`）。
- 读取/消费面：`src/server.ts:1079-1080` logs/search 对 `source=events` 返回整行原始 JSON（`rows.slice(-200).reverse()`）；`src/domain/pages.ts:812-818`（map 页仅聚合 `e.ip/e.source` 计数与 `ts/kind/message` 时间轴）、`:822-826`（logs 页仅 `ts/kind/message` 表与文件条数）。
- 目录隔离：`listJsonlFiles('events')` 仅列 `dataPath('events')`（`src/core/store.ts:74-80`），logs/search 的 source 白名单（`src/server.ts:1077-1078`）使 events 源不可能读取 audit/changes 目录文件；audit/changes 由独立函数 `audit()`（`store.ts:39-51`）、`change()`（`store.ts:53-57`）写入独立目录。
- 前端普通用户入口：`web/src/pages/LogsPage.vue:9-13` 三 Tab（events/audit/changes）未引入 isAdmin/useSessionStore；`web/src/router/index.ts:26-27` `/logs`、`/audit` 无 admin meta、无 `router.beforeEach`（守卫归 IMP-006）；`web/src/config/navigation.ts:37-38` audit 隐藏主导航、`:50` logs 在 MIGRATED_PAGE_IDS 中可见。
- **结论**：当前代码下 events 为非敏感运行遥测（无 actor 哈希链、无 before/after 快照、目录隔离、消费方仅展示 ts/kind/message），“events 对已认证用户开放（非管理员 200、空数组合法不伪造）”**在补齐 M4-02 断言后可接受**；残余风险是 `event()` 的 `...data` 展开（`store.ts:61`）允许未来调用方写入任意字段，若未来出现含 actor/路径/密钥/快照的 events 写入方，本分级须重审。

### 2.5 独立核实：pages/audit 并行泄露路径裁决（对应 M4-01）

- 路由入口：`src/server.ts:1074-1075` 通用路由 `const page = pathname.match(/^\/api\/v1\/pages\/([^/]+)$/); if (page && method === 'GET') { ... const d = await getPage(decodeURIComponent(page[1]!), p.uid, url.searchParams); ... }`，**路由前无 requireAdmin**；`p` 来自全局身份中间件（`src/server.ts:1181-1187`，仅保证已认证，不做管理员判定）。
- 数据出口：`src/domain/pages.ts:900-908` `if (id === 'audit')` 读取 audit（`:901`，每文件 100 行）与 changes（`:902`），返回“操作审计”表（`:904`，列 ts/actor/action/target）与“变更回放”表（`:905`，列 ts/target/planId/before/after），并附指向 `/api/v1/audit/export` 的导出动作（`:906`）。
- 无内部门控：`getPage(id, uid, query)` 签名仅 `uid`（`src/domain/pages.ts:994`），函数体（`:994-1002`）仅 `probe(uid)` + `pageBody`；对 `src/domain/pages.ts` 全文 Grep `requireAdmin|isAdmin` **零命中**（仅 import store、PAGE_DEFS、标签映射与 audit 数据块）。
- 穷尽性：全 src 对 audit/changes 的读取仅三处——`src/server.ts:1079`（logs/search 泛 source）、`src/server.ts:1083`（audit/export）、`src/domain/pages.ts:901-902`（pages/audit）；无其他并行读取路径。
- **裁决**：`GET /api/v1/pages/audit` 与 `/api/v1/audit/export` 数据同等敏感（audit 含 actor/action/detail/hash，changes 含 before/after/planId 快照），且可被任意已认证用户直接调用（前端是否有入口不影响服务端越权成立）。IMP-002 安全目标“越权读取审计/变更日志”**必须覆盖该端点**；AC-SEC-006 的“不适用”退路缺乏代码证据支持，判【阻塞】，须改为确定 AC（见 M4-01）。

### 2.6 必须修改项（实施代理修订矩阵后回 B3 复审；本轮不得实施）

**M4-01（阻塞；AC-SEC-006，连带 AC-SEC-001、AC-SEC-007、AC-001）——pages/audit 并行路径必须确定纳入并补齐断言。**

- 证据：`src/server.ts:1074-1075`（通用 pages 路由无 requireAdmin、先于 getPage 无授权）；`src/domain/pages.ts:900-908`（audit+changes 出口，`:905` 含 before/after、`:906` 导出动作）；`src/domain/pages.ts:994-1002`（getPage 无管理员门控）；`src/domain/pages.ts` 全文无 isAdmin/requireAdmin；全局中间件仅认证 `src/server.ts:1181-1187`。
- 修改要求：
  1. AC-SEC-006 删除“若超出范围置不适用”退路，改为**确定在范围**：isadmin=0 `GET /api/v1/pages/audit` → 403 `FNBOX_FORBIDDEN`，响应不含“操作审计/变更回放”区块标题且 JSON 不含 `prevHash/hash/actor/action/target/before/after/planId/deviceUser`；isadmin=1 → 200 且含两区块（标题与关键字段断言）；isadmin=0 `GET /api/v1/pages/logs`、`/api/v1/pages/map` 仍 200（events-only，`src/domain/pages.ts:812-829`），与 AC-SEC-004 分级一致。
  2. AC-SEC-001 未认证 401 用例**无条件**包含 `/api/v1/pages/audit`（现行为“若 AC-SEC-006 纳入”条件句）。
  3. AC-SEC-007 403 无敏感数据、授权先于读取**无条件**包含 pages/audit；代码审查要求 `requireAdmin` 位于 `src/server.ts:1075` 调用 `getPage` 之前（先于 `probe(uid)` 与文件读取，避免越权读取副作用）。
  4. AC-001 明确允许改动文件与落点：首选**仅改 `src/server.ts`**，在 `:1074-1075` 通用 pages 路由内对 `page[1]==='audit'` 前置 `requireAdmin(p)`；若实施代理选择改 `src/domain/pages.ts`（如 getPage/pageBody 内授权），必须在 AC-001 显式列出该文件、授权位置与“先于读取”论证，且仍零依赖、不改审计写入/哈希链/CSRF/路径/降级。
  5. 矩阵显式裁决 `pages/logs` 动态页导出动作（`src/domain/pages.ts:827`，href=`/api/v1/audit/export`）：该链接本身不泄露数据，本轮以后端 403 为控制、前端隐藏/403 空态归 IMP-006（在 AC-002 或 AC-SEC-006 写明）；若选择本轮服务端隐藏该 action 项，则须改 pages.ts 并补独立 AC（非管理员响应不含该导出动作），不得在第 6 步遗留未裁决路径。
- 依据：`AI_AGENT.md` 3.2（断言机器可判定）、3.8（影响面/漏网路径回归）、3.9 与 5.4（身份校验、审计核心强验证）、第 4 步（覆盖子功能 + 安全红线强验证）、2.2（独立验收代理只读与复审职责）。

**M4-02（阻塞；AC-SEC-004，连带矩阵第二节 source 决策）——events 分级开放须写死源码依据与负向/源隔离断言。**

- 证据：`src/core/store.ts:59-63`（event schema 含 `...data` 展开）；全仓 `event(` 零调用方（仅 `store.ts:59` 定义）；`src/server.ts:1079-1080`（events 返回整行原始 JSON）；`src/domain/pages.ts:812-818,822-826`（仅消费 ts/kind/message 与 ip 聚合）；`src/core/store.ts:74-80`（events 目录隔离）；前端普通用户入口 `web/src/pages/LogsPage.vue:9-13`、`web/src/router/index.ts:26-27`。
- 修改要求：
  1. AC-SEC-004 增补确定性断言：夹具向 tmp 数据目录播种一条良性 events 行（如 `{ts,kind:'test',message:'benign'}`）并分别播种 audit/changes 标记行；isadmin=0 `GET /api/v1/logs/search?source=events` → 200、`ok=true`、`Array.isArray(data)`；返回行不得含 `prevHash/hash/actor/action/target/deviceUser/before/after/planId` 键，且不得出现 audit/changes 播种标记（源隔离）；events 行结构限定为 event schema（ts/kind/message + 可选 data）。空 events 目录时 `[]` 合法、不得伪造（保留现断言）。
  2. 矩阵第二节把第 4 步复审结论锁定为“events 对已认证用户开放（当前代码下可接受）”，附上述 file:line 依据与“event() 零调用方”核查事实；写明残余风险：`...data` 展开（`store.ts:61`）允许未来写入任意字段，若未来出现含 actor/路径/密钥/快照的 events 写入方，本决策须重审并改为管理员或更细粒度授权；实施阶段不得自行放宽或收紧。
  3. events 200 与 audit/changes 403 的对比须在同一夹具、同一身份会话下稳定可复现（isadmin=0 与 isadmin=1 各一次），不依赖本机 NAS/docker。
- 依据：`AI_AGENT.md` 3.2（断言明确、机器可判定）、3.6（无法自动判定即阻塞）、3.9 与 5.4（审计核心/身份强验证）、第 4 步审核要点（source 分级决策须可判定）。

### 2.7 非阻塞建议（不影响本轮阻塞判定，供实施代理修订时参考）

- N-01（AC-002 措辞矛盾）：预期结果中“非管理员隐藏导出按钮”与“隐藏/守卫/403 空态归 IMP-006、本轮不做”并存，建议改写为：本轮 web/ 零改动，仅验证 `git diff --name-only -- web/` 为空、`test:ui` 与 `build:web` 不回归，非管理员 audit/changes 403 由 `web/src/pages/LogsPage.vue:162` 既有错误卡兜底；按钮隐藏、`router.beforeEach`、403 空态明确归 IMP-006，避免第 6 步误判。
- N-02（AC-002 步骤 4 非机器步骤）：“管理员会话打开 /logs 与 /audit 人工确认三 Tab/导出按钮”无对应自动命令，建议删除或注明由 AC-SEC-005 管理员 200 结构断言覆盖（AI_AGENT.md 3.2）。
- N-03（证据列措辞）：AC-SEC-001~007 与 RG-001~007 的“证据要求”列可显式补“退出码 + 关键输出摘要”，与 ACCEPTANCE.md:8 头部证据约定对齐；当前由头部约定 + 验证命令列兜底，不阻塞。
- N-04（范围外硬化记录）：`src/server.ts:1076` logs/search 路由当前无 method 守卫（任意 method 进入读取），属既有现象、非本轮引入；建议记录为 IMP-002 之外的后续硬化项（限定 GET），本轮不扩大范围。
- N-05（AC-SEC-007 确定性）：“必要时审计 JSONL 行数前后不变”建议固化为请求前后 audit 目录行数/内容哈希恒等断言（GET 只读且 requireAdmin 先于读取，预期恒等）。

### 2.8 只读核验记录（实际 Read/Grep/Bash 与结论）

- 治理文件：完整 Read `AI_AGENT.md`（重点 2.2、3、4、5.3、5.4、10、14 节）；Read `ACCEPTANCE.md`（17 行矩阵全文）；Read `ACCEPTANCE_REPORT.md`（脚手架全文）；Bash 定位并 Read `PROGRESS.md` 第 6 轮（:340-383）、`IMPROVEMENTS.md` IMP-002 行（:9）。
- 源码（独立 Read/Grep 复核，未只信矩阵）：`src/server.ts:1040-1209`（路由 :1073-1085、全局身份中间件 :1181-1187）；`src/core/identity.ts` 全文（requireAdmin :101-103、isAdmin :46、CSRF GET 放行 :72-86）；`src/core/store.ts` 全文（audit :39-51、change :53-57、event :59-63、readJsonl/listJsonlFiles :65-80）；`src/domain/pages.ts:790-919` 与 `:994-1002`（map/logs :812-829、audit :900-908、getPage :994-1002），并 Grep 全文 requireAdmin/isAdmin 零命中；Grep 全 src audit/changes 读取路径仅 server.ts:1079/1083 与 pages.ts:901-902；Grep 全仓 `event(` 零调用方；`web/src/pages/LogsPage.vue` 全文（三 Tab :9-13、导出按钮 :143、错误卡 :162、无 isAdmin）；`web/src/api/logs.ts` 全文（:6-14）；`web/src/router/index.ts` 全文（:26-27 无守卫）；`web/src/config/navigation.ts:35-52`（audit 隐藏、logs 可见）。
- 测试与夹具：`tests/integration.test.mjs:1-75`（req 助手 :19-26、before 夹具 :28-39）、`:485-564`（IMP-001 AC-SEC-001~004 范式，含 :540-546 覆盖 x-trim-isadmin:0）；Grep 全部 21 个用例标题（CSRF :501/:518、非管理员 :535、路径遍历 :569、哈希链 :585、降级 :631）；`tests/unit/security-static.test.mjs` 5 个 test；`tests/contract.test.mjs` 8 个 test 与基线断言；`scripts/ui-audit.mjs` U01~U29。
- 仓库状态：`git log --oneline -4`、`git status --short`、`git diff --stat 0f412a4..253d845`、`git diff --stat feat/fnbox-ai-batch...HEAD -- src web scripts`、`git branch -a`；`package.json` scripts 实测；`tests/reports/` 目录与 `.gitignore:11`。
- 归档参考：`acceptance/ACCEPTANCE-IMP-001.md`、`acceptance/ACCEPTANCE_REPORT-IMP-001.md` 存在（IMP-001 17/17 归档），本轮未改动。

### 2.9 合规声明

- 未修改 `ACCEPTANCE.md`（矩阵预期列/状态列/证据列均未动）、任何源码、测试、`package.json`、`package-lock.json`；本轮唯一写入为本文件 `ACCEPTANCE_REPORT.md` 第 2 节。
- 未执行第 6 步验收命令（未运行 `npm test`/`test:integration`/`test:unit`/`test:contract`/`test:ui`/`typecheck`/`build`；仅使用 Read/Grep 与只读 `git`/`node -e` 读 package.json/`python3` 解析矩阵/`ls`/`date`）。
- 未 `git add/commit/push`，未安装任何依赖，未操作 NAS/SSH，未触碰 `docs/assets/task-b-nas-*.png`（仅 `git status` 列出）。
- 下一步：实施代理按 M4-01、M4-02 修订 `ACCEPTANCE.md`（仅矩阵文档）后回 B3 做第 4 步复审；**复审通过前不得进入第 5 步实施**；通过后才可进入第 5 步（A 改授权 + 测试，自检置“待验收”）与第 6 步全新 B2 独立验收。

## 3. 第 6 步独立验收（全新独立验收代理 B2，待追加）

> 本节由全新独立验收代理 B2 在实施完成后的第 6 步独立验收时追加；实施代理不代笔。

（待 B2 填写：17 行逐条结论、RG 回归计数、证据日志、最终总结论与合规声明。）

## 3. 第 4 步矩阵复审（C3 修订回复审，全新验收代理 B3，2026-12-13）

> 本节为 C3 修订回复审（按任务书指定标题追加于文件末尾）；上方脚手架“## 3. 第 6 步独立验收（全新独立验收代理 B2，待追加）”为第 6 步占位，保留不动。本轮仍属第 4 步矩阵复审，未实施代码、未执行第 6 步验收。

### 3.1 元信息

| 项 | 内容 |
|---|---|
| 复审代理 | 全新独立验收代理 B3（初审代理，未参与 IMP-002 矩阵编写与实施） |
| 时间 | 2026-12-13 17:07 +08:00（Asia/Shanghai） |
| 仓库/分支 | `/home/user/Doubao/chats/90371666548994/fnbox-v2`，分支 `ai/improve-imp-002` |
| C3 提交 | `67f737e044c5d435685c5ff5371067730677fa09`（docs(imp-002) 按 B3 复审修订矩阵），父提交 C2=`253d845`；本地未 push |
| C3 改动面 | 仅 `ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md`、`IMPROVEMENTS.md`、`PROGRESS.md`（+159/-35）；`git diff --stat 253d845..67f737e -- src web tests package.json package-lock.json` 为空，**本轮修订未改代码/测试/依赖**；工作区无已跟踪文件修改（仅未跟踪 `docs/assets/task-b-nas-*.png`） |
| 复审对象 | C3 版 `ACCEPTANCE.md`（18 数据行，全“未开始”）+ 本报告第 2 节初审结论 + PROGRESS 第 6 轮第六节/IMPROVEMENTS IMP-002 行 |

### 3.2 总结论

# **【通过】**

初审阻塞项 **M4-01、M4-02 均已闭环且机器可判定**，非阻塞建议 **N-01~N-05 全部合理吸收**；全矩阵格式门禁、安全覆盖、回归完整性、范围最小化与可实施性复核通过，**无遗留必须修改项（无 M5）**。**可进入第 5 步实施**（实施代理 A：改 `src/server.ts` 授权 + logs/search method 守卫、追加集成测试，自检后置“待验收”），实施完成后进入第 6 步由全新 B2 独立验收。

### 3.3 M4/N 闭环核验表

| 项 | 初审要求 | C3 落点（AC/行号） | 复核结论 |
|---|---|---|---|
| M4-01 pages/audit 并行路径 | 确定纳入、删除“不适用”退路；非管理员 403 无区块/敏感字段，管理员 200 两区块；id 级精确回归 logs/map/dashboard/access；AC-SEC-001/007 无条件含该端点；AC-001 写明 getPage 前前置 requireAdmin、授权先于读文件；AC-002 消除 web 按钮矛盾 | AC-SEC-006（`ACCEPTANCE.md:44`）三态 + 四普通页 id 级回归；AC-SEC-001（`:39`）步骤 1 无条件含 `/api/v1/pages/audit`；AC-SEC-007（`:45`）步骤 1 无条件含 + 步骤 3 授权位置代码审查；AC-001（`:37`）步骤 3 明确 `server.ts:1074-1075` 调 `getPage` 前对 `page[1]==='audit'` 前置 `requireAdmin(p)`、先于 `probe(uid)` 与 `pages.ts:901-902` 读文件、不得在 getPage 内事后过滤；AC-002（`:38`）web/ 零 diff、后端 403 兜底、UX 归 IMP-006 | **闭环通过**。Grep 确认“不适用”仅存于状态词（`:3`）与“无‘不适用’退路”声明（`:17,:30,:44`），无任何 AC 行以“不适用”收口；非管理员断言含区块标题缺失 + `prevHash/hash/actor/action/target/before/after/planId/deviceUser` 敏感键 + marker + `j.data` 无 sections，管理员按 getPage 实际 `sections`/type=table/title 断言两区块（不硬编码行数）；logs/map/dashboard/access 四页 200 证明非一刀切。 |
| M4-02 events 源隔离 | tmp 播种 evt/audit/change 三 marker；events 200 且每条无敏感键、响应不含 audit/changes marker；非管理员 audit/changes 403 无 marker；管理员三源 200；未知 source 400；第二节锁定决策与 `...data` 残余风险/未来重审条件 | AC-SEC-004（`:42`）完整播种与三态断言；矩阵第二节（`:28`）决策锁定 | **闭环通过**。播种路径明确（`tmp/var/events|audit|changes/YYYY-MM-DD.jsonl`，marker 带 pid，audit 行字段按 `store.ts:47-50`、hash 64hex，changes 按 `:54-56`，after 清理）；events 负向断言覆盖敏感键集合与两类 marker 缺失，管理员 events 同样无敏感键/marker，非管理员 audit/changes 403 不含 marker、管理员 200 含 marker（交叉 AC-SEC-005），未知 source 400，空目录 `[]` 合法不伪造；第二节写明 `store.ts:61` `...data` 残余风险与“未来出现含 actor/路径/密钥/快照写入方即重审改管理员/细粒度”条件，实施不得自行放宽/收紧。 |
| N-01 web 按钮隐藏措辞矛盾 | AC-002 消除“本轮隐藏按钮”与“归 IMP-006”矛盾 | AC-002（`:38`）明确 web/ 零 diff、本轮不做按钮隐藏/`router.beforeEach`/403 空态（归 IMP-006），`pages.ts:827` 仅 href 链接、目标端点已保护、本轮不服务端隐藏（若隐藏须改 pages.ts 另立 AC） | **采纳通过**。 |
| N-02 人工浏览器步骤 | 删除/自动化 AC-002 步骤 4 人工确认 | AC-002（`:38`）步骤 4 改为“管理员 200 流程由 AC-SEC-005 自动化断言覆盖（不做人工浏览器步骤）” | **采纳通过**。 |
| N-03 证据退出码/关键输出 | 每条证据含命令/退出码/关键输出/日志路径 | 证据约定（`:8`）新增“退出码”硬性要求；脚本核验 18 行证据列均含 `tests/reports/imp-002-<ID>.log` 与“退出码/exit”字样，AC-SEC/RG 行预期列含状态码/计数/marker 等关键输出 | **采纳通过**。 |
| N-04 logs/search method 守卫 | 记录或加固非 GET 行为，不削弱安全 | 新增 AC-SEC-009（`:47`）：管理员 `POST /api/v1/logs/search` → 404 `FNBOX_NOT_FOUND`、`!Array.isArray(j.data)`，GET events 仍 200；AC-001（`:37`）步骤 4 补 `&& method==='GET'`；源码事实（`:14,:20`）记录框架无统一 405、非 GET 落 `server.ts:1171` 404；明确“仅限 logs/search，不扩大到其他端点” | **合理吸收通过**。属同一端点最小方法收敛，独立 AC + diff 审查，无新依赖、不削弱安全；前端 `web/src/api/logs.ts:6-10` 仅 GET 无回归。 |
| N-05 审计行数不硬编码 | AC-SEC-007 改前后恒等不变量，避免测试间漂移 | AC-SEC-007（`:45`）改为请求前后 `tmp/var/audit|changes/*.jsonl` 行数与 sha256 内容哈希恒等（不硬编码固定条数）；哈希链衔接/字段完整/planId/412 无成功 apply 等不变量由 IMP-001 RG-003 集成用例持续覆盖，本 AC 不重复硬编码 | **采纳通过**。 |

### 3.4 全矩阵门禁复核（第 4 步时点）

- **格式门禁**：脚本解析 `ACCEPTANCE.md` 得 **18 数据行**（AC-001、AC-002、AC-SEC-001~009、RG-001~007 = 2+9+7）；表头与每行均 **10 列**，无破坏表格的裸 ASCII 竖线；ID 唯一；状态分布 Counter 为 `{'未开始': 18}`（无通过/待验收/失败/阻塞）；证据列全空。
- **命令真实性**：`test:unit`/`test:contract`/`test:integration`/`test:ui`/`typecheck`/`build`/`build:web`/`test` 均为 `package.json` 真实 scripts（初审已实测）；新增用例均追加到既有真实文件 `tests/integration.test.mjs`，无虚构脚本/文件；证据要求含命令、退出码、关键输出与 `tests/reports/imp-002-<ID>.log`（`tests/reports/` 可写、`*.log` 被 `.gitignore:11` 忽略）。
- **回归完整性**：RG-001~007 独立成条（unit/contract/integration/ui/typecheck/build/npm test），每条独立日志与判定；RG-007 整体 `npm test` 仅作全量兜底，未以“整体通过”替代子功能判定；AC-SEC-008 覆盖 IMP-001 安全红线回归（CSRF、非管理员 403、路径遍历、哈希链、受控通道、降级）。
- **范围与红线**：范围行（`:6`）与 AC-001 明确零新增依赖（`git diff --stat -- package.json package-lock.json` 为空）、不改审计写入/哈希链（`src/core/store.ts:39-51`）、CSRF（`src/core/identity.ts:72-86`）、路径校验（`src/core/fs-safe.ts`）、受控通道、能力降级；AC-SEC-008 列 `src/core/identity.ts`、`store.ts`、`fs-safe.ts`、`ssh-exec.ts`、`firewall.ts`、`restic-backup.ts` diff 为空，授权改动仅在 `src/server.ts`；web/ 零改动由 AC-002 验证。
- **基线计数**：unit 115 个 `test(`（RG-001）、integration 既有 21 用例（RG-003，新增 IMP-002 用例追加）、security-static 5（AC-SEC-008）、contract 8 子测试含 35 页/8 组与 10 域 46 项（RG-002）、ui-audit U01~U29（RG-004），与 C3 矩阵预期一致。
- **可实施性**：`tests/integration.test.mjs:19-26` `req()` 默认 `x-trim-isadmin:1`、`opt.headers` 覆盖范式经 `:535-553`（IMP-001 AC-SEC-004）验证可行；`src/config.ts:25` `DATA_DIR=env('TRIM_PKGVAR', cwd/var)`，before 钩子（`tests/integration.test.mjs:36`）固定 `TRIM_PKGVAR=tmp/var`，支撑 AC-SEC-004 marker 播种与 AC-SEC-007 目录快照；夹具 spawn 本地 `app/server/dist/index.js`、固定端口 18700+pid%100、tmp 隔离，不依赖本机 NAS/docker。
- **C3 新增源码引用独立复核**：`src/domain/pages.ts:180-213` dashboard 仅读 summary/disk/containers/runChecks/recent/weather 与 `alerts.json`（`:185`），不读 audit/changes；`src/domain/pages.ts:909-915` access 为静态说明文本，不读 audit/changes；`src/server.ts:1171` 未匹配路由抛 `FNBOX_NOT_FOUND`（404），支撑 AC-SEC-009 非 GET 落 404 的确定性断言。

### 3.5 遗留必须修改项

无（无 M5）。矩阵第 4 步复审通过。

### 3.6 合规声明

- 未修改 `ACCEPTANCE.md`（仅 Read 与 python 只读解析）、任何源码、测试、`package.json`、`package-lock.json`；本轮唯一写入为本文件末尾第 3 节。
- 未执行第 6 步验收命令（未运行 `npm test`/`test:integration`/`test:unit`/`test:contract`/`test:ui`/`typecheck`/`build`；仅使用 Read/Grep、只读 `git log/show/diff/status`、`python3` 解析矩阵与 `date`）。
- 未 `git add/commit/push`，未安装任何依赖，未操作 NAS/SSH，未触碰未跟踪的 `docs/assets/task-b-nas-*.png`。
- 下一步：可恢复 IMP-002 实施——第 5 步由实施代理 A 按 AC-001/AC-002/AC-SEC-001~009/RG-001~007 改 `src/server.ts`（audit/export 与 logs/search 敏感源 requireAdmin、pages/audit 在 getPage 前守卫、logs/search 限定 GET）并追加集成测试，自检通过后置“待验收”；第 6 步由全新独立验收代理 B2 逐条执行并出具报告。
