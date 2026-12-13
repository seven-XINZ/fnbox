# ACCEPTANCE_REPORT — IMP-003 红色动作“管理员口令”文档与实现漂移对齐（方案②）

> 本文件为 IMP-003 验收报告。第 0~3 步由实施代理建立报告头、只读侦察证据、方向选择与矩阵自检；**第 4 步矩阵复审由全新独立验收代理 B5 追加章节，第 6 步独立验收由全新验收代理追加章节，实施代理不代笔任何复审/验收结论，也不把任何 AC 置“通过”**。
> 本轮（第 0~3 步）**只改 `ACCEPTANCE.md` 与本文件**，未改 `src/`、`web/`、`tests/`、`package.json`、`package-lock.json`，未提交 png/log，未 push。

---

## 1. 第 0~3 步只读证据与方向选择（实施代理 A，2026-12-13）

### 1.1 元信息

- 改进项：IMP-003 红色动作“管理员口令”文档与实现漂移（`IMPROVEMENTS.md` 第 10 行，P0，原状态“待做”）。
- 仓库：`/home/user/Doubao/chats/90371666548994/fnbox-v2`；分支 `ai/improve-imp-003`，从 `feat/fnbox-ai-batch@33452da`（含 IMP-001 M1=`e874e03`、IMP-002 M2=`33452da`）切出。
- 侦察基线 HEAD：`33452da7a1c099f79ded64cc9f0f7173c08ed024`（只读，未 pull/push）。
- 约束：严格按 `AI_AGENT.md` 第 0.8/5.4/6.x/第 10 节；本轮只做矩阵与报告，不实施 src/web/tests 改动；零新增依赖；不进入兄弟 worktree `fnbox-v2-fpk-fix`，不切 `fix/fpk-1.5.0-startup`。
- 用户预授权默认决策（权威）：先只读核对方案①“恢复红色动作管理员口令因子”能否在本轮用现有受控通道、审计、限流/锁定、测试与回滚安全实现；若不能在本轮安全落地，则采用方案②对齐（文档 + 前端占位 + 一致性自动化测试），不得新增绕过、弱口令或无审计恢复路径。

### 1.2 只读侦察证据（文件:行号，以 HEAD=`33452da` 为准）

#### 1.2.1 口令原语与设置（存在，但仅 fnpack 活门调用）

- `src/core/password.ts:13` `hashPassword(secret)`：scrypt（N=32768/r=8/p=1，32 字节，随机 16 字节盐），输出 `scrypt$N$r$p$salt$hash`。
- `src/core/password.ts:23-37` `verifyPassword(secret, stored)`：空哈希返回 `{ok:false}`；64 位 hex 走旧 SHA-256 常量时间比较（`:25-28`）；`scrypt$...` 走 scrypt + `timingSafeEqual`（`:29-36`）。
- `src/core/settings.ts:21` `Settings.adminPasswordHash: string`；`:36` 默认 `''`；`:54` `publicSettings()` 把非空哈希掩码为 `'••••••'`，不下发明文/散列。
- 全仓 Grep `hashPassword(`：仅 `src/core/password.ts:13` 定义处与 `src/domain/plans.ts:8` 的未使用导入；**无任何运行时调用方**。

#### 1.2.2 口令置备仅在 FPK 安装/升级脚本，无运行时 HTTP 入口

- `cmd/install_init:6` 与 `:20-21`：FPK 安装向导 `wizard_admin_password` 经 `sha256sum` 生成 64hex 写入 `settings.adminPasswordHash`；向导未提供口令时随机生成并写入 `etc/admin-password.txt`（0600）。
- `cmd/upgrade_init:7-9`：升级向导 `wizard_admin_password_reset` 长度≥8 时以 SHA-256 hex 覆写；短于 8 忽略（`:11-12`）。
- 全仓 Grep `adminPasswordHash` 写入点：仅 `cmd/install_init`、`cmd/upgrade_init`（shell `node -e` 写 JSON）与 `src/core/settings.ts` 的读取/掩码；**不存在** `POST /api/v1/.../admin-password` 之类运行时设置/轮换端点。

#### 1.2.3 唯一“活”的额外口令门：fnpack 应用安装

- `src/server.ts:114-118` `adminPasswordOk(input)`：`const stored = getSettings().adminPasswordHash; if (!stored) return true; return verifyPassword(input, stored).ok;` —— **哈希为空时因子默认关闭（恒真）**。
- `src/server.ts:256-259` `POST /api/v1/appstore/fnpack-install/apply`：`verifyCsrf` + `requireAdmin` 后 `applyFnpackInstall(p.uid, b, p.username, adminPasswordOk)`。
- `src/domain/fnpack-sources.ts:434-439` `assertAdminPassword(input, verifyPwd)`：`const stored = getSettings().adminPasswordHash; if (!stored) return;` 非空时 `verifyPwd(input)`，失败抛 `FNBOX_FORBIDDEN`（403，“管理员确认口令不正确”）。
- `src/domain/fnpack-sources.ts:441-447` `applyFnpackInstall`：先 `confirm==='APPLY'`（`:445`），再 `assertAdminPassword`（`:446`），**之后**才 `previewFnpackInstall`（`:447`）；故错/缺口令在任何下载、SHA 校验、CLI 安装副作用之前被拒。
- 前端唯一真实口令输入：`web/src/pages/AppStorePage.vue:253`（仅当 `session.settings?.adminPasswordHash` 非空才要求）、`:263` 发送 `adminPassword: installPassword.value`、`:476-479` 口令输入框与“确认安装”按钮禁用条件；该请求发往 fnpack-install/apply。

#### 1.2.4 被透传但域内未调用的“死因子”（文档漂移的直接来源）

- 应用商店红级：`src/server.ts:267-270` appstore/action 传入 `adminPasswordOk`；`src/domain/appstore.ts:317-319` `requireRed(confirm, _adminPassword)` 形参下划线未使用，仅校验 `confirm==='APPLY'`；`appAction`（`:321-348`）接收 `verifyPwd` 但函数体从不调用。
- GitHub 安装：`src/server.ts:271-274` 传入 `adminPasswordOk`；`src/domain/appstore.ts:350-370` `installGithub` 接收 `verifyPwd` 但从不调用，仅 `confirm==='APPLY'`（`:352`）。
- 手动上传安装：`src/server.ts:275-283` 上传路由；`src/domain/appstore.ts:372-380` `installUploaded` 同样不调用 `verifyPwd`。
- 计划红动作：`src/server.ts:818-823` `/api/v1/plans/:id/apply` 把 `b.adminPassword` 透传进 `applyPlan`；`src/domain/plans.ts:192` 形参声明 `adminPassword?: string`，`:204-207` 红级分支仅 `if ((input.confirm ?? '') !== 'APPLY') throw ...`，注释明确“管理员会话 + 确认词即可执行；不再依赖额外的应用口令”；`src/domain/plans.ts:8` 导入的 `hashPassword/verifyPassword` 在本文件无调用方（死导入，本轮不清理 src）。
- 站点/证书：`src/server.ts:743-761` sites/action 把 `b.adminPassword` 存入 `input.adminPassword` 并以 `() => p.isAdmin` 作为 `_adminPasswordOk` 传入；`src/domain/sites.ts:476` `siteAction(..., _adminPasswordOk, ...)` 形参下划线未使用；`src/domain/certs.ts:100` 仅把 `input.adminPassword` 透传进 siteAction payload，sites 域不校验。
- 原生动作：`src/server.ts:183-193` `/api/v1/native/action` 红级仅在 `:189` 校验 `confirm==='APPLY'`，处理器**完全不读取** `body.adminPassword`。

#### 1.2.5 前端伪造占位字段（后端忽略）

- `web/src/api/files.ts:63` `applyFilePlan` 发送 `adminPassword: 'session'`（plans/apply，后端忽略）。
- `web/src/api/files.ts:99` `nativeFileAction` 发送 `adminPassword: 'session'`（native/action，后端不读）。
- `web/src/api/docker.ts:190` `nativeDockerAction` 发送 `adminPassword: 'session'`（native/action，后端不读）。
- `web/src/pages/CertsPage.vue:147,180,209,479` 四处发送 `adminPassword: 'session'`（certs/sites 链路，域内不校验）。
- 全 `web/src` 扫描 `adminPassword`：除上述 7 处字面量占位外，仅 `AppStorePage.vue:253,263,476-479` 为真实用户输入绑定。

#### 1.2.6 限流/锁定能力缺失（方案①的关键缺口）

- `src/core/errors.ts:4` 错误码联合类型含 `FNBOX_RATE_LIMIT`，`:10` 映射 HTTP 429；但全仓 Grep `FNBOX_RATE_LIMIT` 除定义外**零调用方**。
- Grep `rateLimit|lockout|locked|attempts|throttle|too many|429|loginFail|failCount`（忽略大小写）在 `src/` 仅命中无关的 `fnos-firewall.ts` 错误文案 `attempts` 与 `access-map` 的 `blocked` 字段；**不存在**口令失败计数、时间窗节流、账户/IP 锁定或解锁状态。

#### 1.2.7 口令失败审计缺口（方案①审计要求的缺口）

- `src/domain/fnpack-sources.ts:438` 错口令在 `assertAdminPassword` 内直接抛 `FNBOX_FORBIDDEN`，早于该域任何 `audit()` 调用（fnpack 安装成功审计在更靠后的安装完成路径）。
- 中央错误路径 `src/server.ts:1237` 与 `:1244`：`handle(...).catch((e) => fail(res, asAppError(e)))`；`fail`（`src/server.ts:79`）仅 `send(res, e.status, {ok:false,error:e.toJSON()})`，**不写审计**。
- 因此当前错口令 403 既无审计记录，也无失败计数；方案①若要求“口令失败写审计 + 限流/锁定”，需新增审计写入与限流状态（均触碰安全红线代码）。

#### 1.2.8 现有测试基线与夹具（可复用，零新增依赖）

- IMP-002 闭环后基线（`feat/fnbox-ai-batch@33452da`）：`test:unit` 115/115、`test:contract` 8/8、`test:integration` 30/30、`test:ui` 29 PASS/0 FAIL、`typecheck` 0、`build` 0、`npm test` 153/153。
- 集成夹具 `tests/integration.test.mjs:19-26` `req(p,opt={},csrf='')` 默认头 `x-trim-userid:1000/x-trim-username:seven/x-trim-isadmin:1`，`opt.headers` 在默认头之后展开可覆盖；`test.before`（`:28-39`）清 tmp、建 `var/etc/app`、端口 `18700+(process.pid%100)`、spawn `app/server/dist/index.js`，env 含 `FNBOX_DEV_IDENTITY=0/FNBOX_ACCESS_MODE=port/TRIM_SERVICE_PORT/TRIM_APPDEST=tmp/app/TRIM_PKGVAR=tmp/var/TRIM_PKGETC=tmp/etc/TRIM_DATA_ACCESSIBLE_PATHS=tmp/var/TRIM_PKGHOME=''/TRIM_DATA_SHARE_PATHS=''/FNBOX_PUBLIC_DIR=.../app/server/public/FNBOX_MEDIA_ALLOWED_ROOTS=tmp`，轮询 `/api/health`；`test.after` kill+rm。
- `getSettings()`（`src/core/settings.ts:39-42`）每次请求经 `readJson` 读盘、无内存缓存，故集成测试可在运行期 `fs.writeFileSync(path.join(tmp,'etc','settings.json'), JSON.stringify({adminPasswordHash}))` 播种 legacy 64hex 哈希（与 `cmd/install_init` 的 SHA-256 产物一致，`verifyPassword` legacy 分支可验）。
- 契约测试 `tests/contract.test.mjs:1-60` 已有“静态扫描 src/cmd/scripts 禁止 root/shell 拼接/硬编码卷路径”范式，可作为新增零依赖一致性测试的风格参照；`tests/unit/` 现有 34 个文件，新增 `red-action-consistency.test.mjs` 会被 `npm run test:unit` 的 `tests/unit/*.test.mjs` 通配纳入。

### 1.3 方案①“恢复红色动作管理员口令因子”可行性核查

按用户要求逐项核对现有受控通道、审计、限流/锁定、测试与回滚：

1. **身份校验（部分可复用）**：会话管理员判定 `requireAdmin`（`src/core/identity.ts:101-103`）与口令原语 `adminPasswordOk`/`verifyPassword` 已存在；但红动作分散在 plan apply、native/action、appstore、sites/cert 四条链路，且多数域函数当前不接收/不调用校验回调，恢复需在每条链路接线并统一错误码与语义。
2. **CSRF（可复用）**：写路由已普遍 `verifyCsrf`（如 `server.ts:812,822,184,268`），恢复口令因子不改变 CSRF 模型。
3. **审计（不满足，需新增）**：错口令当前在 `fnpack-sources.ts:438` 与中央 `fail`（`server.ts:79`）路径均不写审计；方案①矩阵若要求“口令失败写审计”，必须新增审计写入（触碰审计核心 `src/core/store.ts` 与各域调用点），属于安全红线改动。
4. **限流/锁定（不满足，需新建）**：`FNBOX_RATE_LIMIT`（429）仅有错误码定义、零调用方；无失败计数/锁定/节流状态。用户明确要求方案①矩阵覆盖“限流/锁定”，本轮需新建内存或持久化失败计数、锁定窗口、429 公共响应与对应测试，构成新安全子系统并改变公共接口（新增 429 行为）。
5. **恢复后口令失效/置备（不满足，需补）**：无运行时口令设置/轮换端点，哈希仅由 FPK 安装/升级脚本写入；恢复到 plan/native 等红动作后，默认空哈希会使 `adminPasswordOk` 恒真（因子空转），必须同时解决“首次设置/轮换/重置/会话内口令失效”语义，否则要么默认无防护、要么需要数据迁移与前端口令弹窗（跨 web/src 公共接口）。
6. **回归 RG（可复用）**：unit/contract/integration/ui/typecheck/build/npm test 全套齐备，可对恢复后的 403/412/429 与既有红动作流程做回归；但红动作执行条件改变会影响既有集成用例（如 `tests/integration.test.mjs:68-80` plan apply 仅带 confirm 即成功），需同步改测试预期（属验收标准/公共接口变更，需批准）。
7. **回滚方式**：方案①改变红动作执行条件（当前“会话管理员 + CSRF + confirm=APPLY”可执行；恢复后缺/错口令将 403/412），属公共接口行为变更；回滚可 revert 提交，但新增的锁定状态/失败计数/审计字段虽无 schema 迁移，行为面与测试面较广，且与 FPK 安装口令门语义需保持一致。
8. **依赖/迁移必要性**：口令哈希用 `node:crypto` 可零新增依赖；但限流锁定状态、置备端点、失败审计与前端口令输入构成跨层新功能，不只是“接一个校验函数”，且触碰身份/审计/公共接口三类红线，按 `AI_AGENT.md` 第 0.8、6.3、6.5、8 节须显式批准，超出本轮“矩阵 + 报告、最小可验证、不削弱安全”的条件授权。

**可行性结论**：方案①在本轮**不能安全、最小、可自动验收地落地**——缺失限流/锁定、运行时置备/轮换、口令失败审计三项必备能力，且改变红动作公共契约与既有测试预期，属于需单独批准的红线/公共接口变更。按用户预授权默认决策，**本轮选定方案②**。

### 1.4 方案① vs 方案② 对比与最终选择

| 维度 | 方案①恢复口令因子 | 方案②对齐真实行为（**选定**） |
|---|---|---|
| 受控通道 | 复用 adminPasswordOk，但需多链路接线 | 复用并锁定 fnpack 活门，零运行时改动 |
| 审计 | 需新增失败审计（碰审计核心） | 不新增写入，仅断言现有门 403 无成功副作用 |
| 限流/锁定 | 需新建（429 公共接口 + 状态） | 不需要 |
| 置备/失效 | 需补运行时设置/轮换/迁移 | 沿用 FPK 脚本置备，文档如实说明默认关闭 |
| 公共接口 | 改变红动作执行条件，需批准 | 后端零行为变更；仅删被忽略的前端占位字段 |
| 回滚 | 行为面广、需改测试预期 | 纯文档/前端/测试，revert 即可 |
| 依赖 | 可零新增但安全面大 | 零新增依赖 |
| 本轮可安全落地 | 否 | 是 |

**最终选择：方案②对齐。** 理由：(a) 现状唯一真实额外口令门是 fnpack 安装（`fnpack-sources.ts:434-446`，空哈希默认关闭），通用红动作实际依赖“网关会话管理员 + CSRF + 确认词”，文档 `docs/security.md:19` 与 `README.md:198` 的“所有红色动作均需管理员口令（SHA-256 比对）”属过度声明，前端 `adminPassword:'session'` 是被后端忽略的伪占位；(b) 方案②以最小 diff 消除文档/前端/代码三方漂移，新增零依赖一致性测试锁死真实执行图，不新增绕过、不削弱 fnpack 门、不触碰 src 红线；(c) 方案①的恢复因子应作为独立改进项，在用户显式批准限流锁定/置备/失败审计/公共接口变更后另开分支实施（建议后续 IMP-013 或在 IMP-003 第 4 步由 B5 复审时确认是否升级为①）。

### 1.5 方案②实施范围与 AC 映射（第 5 步待 B5 通过后执行）

- 文档：`docs/security.md:19`、`README.md:198` 改为真实模型（通用红动作 = 会话管理员 + CSRF + 确认词；额外口令仅 fnpack 安装且哈希非空时生效，空哈希默认关闭；哈希 scrypt 兼容旧 SHA-256）。**不动** `docs/security.md:11`、`README.md:11` 的 Cookie 名（IMP-007）。
- 前端占位删除（后端忽略，删除安全）：`web/src/api/files.ts:63,99`、`web/src/api/docker.ts:190`、`web/src/pages/CertsPage.vue:147,180,209,479`。
- 新增零依赖一致性测试：`tests/unit/red-action-consistency.test.mjs`（文档断言 AC-SEC-001、前端扫描 AC-SEC-002、静态执行图 AC-SEC-004）；`tests/integration.test.mjs` 末尾追加 fnpack 口令门 HTTP 用例（AC-SEC-003，复用 req/tmp/已启动服务）。
- 不改 `src/` 运行时；不改 `package.json`/`package-lock.json`；不提交 png/log；不 push。
- AC 映射：AC-001 范围/diff/构建；AC-002 边界/不削弱；AC-003 新单测交付；AC-SEC-001 文档一致；AC-SEC-002 前端占位一致；AC-SEC-003 fnpack 门不削弱；AC-SEC-004 红动作契约静态一致；RG-001~007 全量回归。

---

## 2. 第 0~3 步矩阵自检（实施代理 A，提交前）

### 2.1 格式与机器可判定性

- 矩阵共 **14 行**（AC-001、AC-002、AC-003、AC-SEC-001~004、RG-001~007），10 列（验收ID/功能/子功能/前置条件/操作步骤/预期结果/验证命令断言/证据要求/状态/证据），与 `AI_AGENT.md` 第 10 节及 IMP-002 归档矩阵同构。
- 每个单元格未使用 ASCII 竖线 `|` 作为内容分隔（仅表格列分隔符使用 `|`）；长步骤以 `1. 2. 3.` 与中文分号组织，避免裸竖线破坏 Markdown 表格。
- 每条均给出可复现命令（`npm run typecheck/build/test:unit/test:contract/test:integration/test:ui/test`、`node --test tests/unit/red-action-consistency.test.mjs`、`git diff/grep`）、退出码/计数/状态码/error.code 等关键输出与 `tests/reports/imp-003-<ID>-selfcheck.log` 证据路径；无“看起来正常”类不可判定条目。
- 状态列在第 0~3 步时点全部为“未开始”，证据列留空；实施代理未自签任何“通过”。

### 2.2 安全红线与回归覆盖

- AC-SEC-001 覆盖文档安全声明与代码一致（静态强断言，含旧错误句 0 命中）。
- AC-SEC-002 覆盖前端伪口令占位清除与唯一真实口令入口（静态扫描 + build:web + test:ui）。
- AC-SEC-003 覆盖 fnpack 口令门身份校验不被削弱（默认空哈希放行、播种后缺/错口令 403 `FNBOX_FORBIDDEN` 且先于副作用、正确口令非 403），对应 AI_AGENT.md 第 5.4 节身份校验与审计副作用面。
- AC-SEC-004 覆盖通用红动作“无隐藏口令因子”的静态执行图，防止文档/前端再次漂移；明确本轮不新增绕过或无审计恢复路径。
- RG-001~007 必跑：unit（含新增一致性用例，基线 115 增量注明）、contract 8/8、integration（基线 30 + 新增）、ui 29、typecheck 0、build 0（含 build:web）、`npm test`（基线 153 + 新增）。

### 2.3 范围与合规声明

- 本轮仅写 `ACCEPTANCE.md` 与 `ACCEPTANCE_REPORT.md`；未改 `src/`、`web/`、`tests/`、`scripts/`、`package.json`、`package-lock.json`；未新增依赖。
- 未进入兄弟 worktree `/home/user/Doubao/chats/90371666548994/fnbox-v2-fpk-fix`，未切换 `fix/fpk-1.5.0-startup`；未 git pull/push。
- 未提交 `docs/assets/task-b-nas-*.png`（29 张未跟踪）与 `tests/reports/*.log`（gitignore，仅留盘）。
- PROGRESS.md / IMPROVEMENTS.md 按本轮显式 `git add` 范围（仅两份验收文件）暂不修改，留待第 5 步实施自检与第 8 步闭环时更新；IMP-003 在 `IMPROVEMENTS.md` 仍为“待做”，实施代理不自行改状态。
- 方案①若 B5 复审认为必须本轮恢复，应在第 4 步判阻塞并要求用户显式批准限流锁定/置备/失败审计/公共接口变更，实施代理不擅自升级范围。

---

## 3. 第 4 步矩阵复审（待全新独立验收代理 B5）

> **待全新验收代理 B5 第 4 步复审。** 实施代理不代笔本节结论。B5 请按 `AI_AGENT.md` 第 4 步审核：每条是否机器可判定、证据要求是否明确、是否覆盖方案②子功能与 fnpack 口令门回归、是否包含 RG-001~007、安全红线是否强验证、方案①/②方向选择证据是否充分、是否存在越界（src 改动/新依赖/公共接口/数据迁移）。复审结论（通过/阻塞 + 必须修改项）由 B5 追加于本节。
