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
- 上传路由与 installUploaded 接线（M5-06 订正，以实际代码为准）：`src/server.ts:275-285` `/api/v1/appstore/upload` 仅把上传 FPK 经 `rawToFile` 落盘（`:281`）、写 `appstore.upload` 审计（`:283`）并返回 `{path,name,bytes}`（`:284`），**不调用** `installUploaded`；`src/domain/appstore.ts:372-380` `installUploaded` 全仓零调用方（死代码）。github-install 路由在 `src/server.ts:271-274`（handler `:272-273`）。
- 计划红动作：`src/server.ts:818-823` `/api/v1/plans/:id/apply` 把 `b.adminPassword` 透传进 `applyPlan`；`src/domain/plans.ts:192` 形参声明 `adminPassword?: string`，`:204-207` 红级分支仅 `if ((input.confirm ?? '') !== 'APPLY') throw ...`，注释明确“管理员会话 + 确认词即可执行；不再依赖额外的应用口令”；`src/domain/plans.ts:8` 导入的 `hashPassword/verifyPassword` 在本文件无调用方（死导入，本轮不清理 src）。
- 站点：`src/server.ts:744-762` sites/action 在 `:749` 把 `b.adminPassword` 存入 `input.adminPassword`，`:761` 以 `() => p.isAdmin` 作为 `_adminPasswordOk` 回调传入 `src/domain/sites.ts:476` `siteAction`；该形参在 sites 域函数体未被调用（红级 `:495/:515/:582` 等仅校验 confirm）。
- 证书：`src/server.ts:797-809` cert 路由 `:800` 组 `common.adminPassword`，`:801` adopt 与 `:802-805` upload/selfsign/issue/delete 均以 `() => p.isAdmin` 回调下发；`src/domain/certs.ts:86-102` `applyToSite` 仅在 `:100` 把 `input.adminPassword` 透传进 payload、`:101` 转发 `siteAction`，certs 域自身对 `adminPasswordOk` 零调用（grep 实测仅形参声明与透传引用，调用点 `:172/:201/:224/:356` 均为引用而非调用），最终由 sites 域不消费。
- 其余红级确认点（仅 confirm、不读额外口令，M5-01 补登）：`src/domain/media-library.ts:1014-1022` `applyMediaPlan`（input 类型无 adminPassword，`:1021` 红级仅 confirm）；`src/domain/databases.ts:200-211` `executeDatabaseQuery`（`:209-210` 写操作仅 confirm，不读 `record.adminPassword`）；`src/server.ts:650-657` compose 保存（`:655`）、`:659-667` compose 升级（`:664`）、`:712-716` sites/install（`:714`）路由片段均仅 confirm。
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

1. **身份校验（部分可复用）**：会话管理员判定 `requireAdmin`（`src/core/identity.ts:101-103`）与口令原语 `adminPasswordOk`/`verifyPassword` 已存在；但红动作分散在 plan apply、native/action、appstore、sites、certs、media-library、databases、compose/sites-install 等多条链路，且多数域函数当前不接收/不调用校验回调，恢复需在每条链路接线并统一错误码与语义。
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

- 文档：`docs/security.md:19`、`README.md:198` 改为真实模型（通用红动作 = 会话管理员 + CSRF + 确认词；额外口令仅 fnpack 安装且哈希非空时生效，空哈希默认关闭；哈希 scrypt 兼容旧 SHA-256）。**不动** `docs/security.md:11` 的 Cookie 名（`fnbox_sid`→`fnbox_session` 漂移归 IMP-007，实际常量见 `src/core/identity.ts:55,75,90,113,118`）；`README.md` 全文无 Cookie 名表述（其 `:11` 实为 `## 产品定位` 标题），本轮 README 仅改 `:198` 附近，不新增/修改 Cookie 名段落（M5-02 订正）。
- 前端占位删除（后端忽略，删除安全）：`web/src/api/files.ts:63,99`、`web/src/api/docker.ts:190`、`web/src/pages/CertsPage.vue:147,180,209,479`。
- 新增零依赖一致性测试：`tests/unit/red-action-consistency.test.mjs`（文档断言 AC-SEC-001、前端扫描 AC-SEC-002、函数体/路由片段级静态执行图 AC-SEC-004，覆盖 plans/native/appstore/sites/certs/media-library/databases/compose/sites-install 并对 sites/certs/appstore 透传不消费链路显式白名单豁免）；`tests/integration.test.mjs` 末尾追加 fnpack 口令门 HTTP 用例（AC-SEC-003，复用 req/tmp/已启动服务）。
- 不改 `src/` 运行时；不改 `package.json`/`package-lock.json`；不提交 png/log；不 push。
- AC 映射：AC-001 范围/diff/构建；AC-002 边界/不削弱；AC-003 新单测交付；AC-SEC-001 文档一致；AC-SEC-002 前端占位一致；AC-SEC-003 fnpack 门不削弱；AC-SEC-004 函数体/路由片段级红动作执行图一致（含 sites/certs/media-library/databases/compose/sites-install 全链路与透传白名单，M5-01 加强）；RG-001~007 全量回归。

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
- AC-SEC-004 以函数体/路由片段级静态执行图覆盖 plans/native/appstore/sites/certs/media-library/databases/compose/sites-install 全链路，对 sites/certs/appstore“字段/回调透传但域函数体不调用校验”的链路给出显式白名单豁免与 file:line 理由，防止文档/前端再次漂移；明确本轮不新增绕过或无审计恢复路径。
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

---

## 4. 第 4 步矩阵复审报告（全新验收代理 B5，2026-12-13）

### 4.1 复审范围与角色隔离

- 代理：全新独立验收代理 B5（IMP-003 第 4 步矩阵复审，非第 6 步逐条执行验收）。
- 工作树核验：分支 `ai/improve-imp-003`，HEAD=`38603033fbf5fdc9a2e24ac5cb0c35a9012d16fc`（`git branch --show-current` / `git log --oneline -2` 实测）；未切换分支，未进入兄弟 worktree `/home/user/Doubao/chats/90371666548994/fnbox-v2-fpk-fix`。
- 复审对象：`ACCEPTANCE.md`（IMP-003 活跃矩阵，14 行）、`ACCEPTANCE_REPORT.md` 第 1~3 节；并按需**只读**核对 `docs/security.md`、`README.md`、`src/domain/plans.ts`、`src/server.ts`、`src/domain/fnpack-sources.ts`、`src/core/errors.ts`、`src/core/password.ts`、`src/core/settings.ts`、`src/config.ts`、`src/domain/appstore.ts`、`src/domain/sites.ts`、`src/domain/certs.ts`、`web/src/api/files.ts`、`web/src/api/docker.ts`、`web/src/pages/CertsPage.vue`、`web/src/pages/AppStorePage.vue`、`tests/integration.test.mjs`、`package.json` 与 `tests/reports/imp-002-*` 基线日志。
- 依据：`AI_AGENT.md` 第 0.8（停止并请求批准事项）、5.4（安全红线强验证）、6.x（实施约束）、第 10 节（矩阵 10 列、状态枚举 未开始/待验收/通过/失败/阻塞/不适用、RG 必跑、实施不得自签通过、验收代理不得改源码/测试/预期、第 4 步“审核不通过不得开始实施”、第 7 步修复≤3 次）。
- 本轮未执行矩阵验收命令去判通过/失败（属第 6 步）；未修改 `ACCEPTANCE.md`、`src/`、`web/`、`tests/`、`scripts/`、`package.json`、`package-lock.json`、`AI_AGENT.md`；未 `git add/commit/push`；仅向本文件追加本节，第 1~3 节原文保留未删改。

### 4.2 A. 形式合规结论：通过

- **行列校验（机械解析）**：矩阵表头 `ACCEPTANCE.md:38`（10 列）、分隔行 `:39`、数据行 `:40-53` 共 **14 行 × 10 列**；每行管道符恰为 11 个（=10 列分隔），单元格内无裸 ASCII `|`、无转义竖线；ID 唯一（AC-001、AC-002、AC-003、AC-SEC-001~004、RG-001~007，共 14 个，无重复）。
- **状态枚举**：14 行状态列全部为“未开始”，证据列全部为空；实施代理未自签“通过”，符合协议第 0.4/6.9。
- **可执行性**：每行均含完整命令（`npm run typecheck/build/test:unit/test:contract/test:integration/test:ui/test`、`node --test tests/unit/red-action-consistency.test.mjs`、`git diff`、`grep`、`test -s/-d` 等）、预期退出码/计数/HTTP 状态码/`error.code`/`j.ok` 等关键断言，以及证据路径（每行“证据要求”列含 `tests/reports/imp-003-<ID>-selfcheck.log`）。`imp-003-<ID>-acceptance.log` 命名由矩阵前言 `ACCEPTANCE.md:9` 统一约定（“实施自检 selfcheck + 全新独立验收代理 acceptance”），与 IMP-002 归档矩阵同构（IMP-002 矩阵逐行仅写 selfcheck 路径，acceptance 日志由第 6 步独立代理写入证据列），判定满足“证据日志路径”要求。
- **无不可判定项**：未发现“人工目测/酌情/看起来正常”等措辞；AC-001 步骤 4“按需追加集成用例”的措辞强度问题见建议项 M5-03（不阻塞）。

### 4.3 B. 回归完整结论：通过

- **RG 覆盖**：RG-001 unit（`ACCEPTANCE.md:47`）、RG-002 contract（`:48`）、RG-003 integration（`:49`）、RG-004 ui（`:50`）、RG-005 typecheck（`:51`）、RG-006 build 含 build:web（`:52`）、RG-007 `npm test`（`:53`）七项齐全，命令、退出码、计数与日志路径齐备。
- **基线计数独立核对（只读 IMP-002 验收日志，未重跑）**：`tests/reports/imp-002-RG-001-acceptance.log` 尾部 `# pass 115 / # fail 0`；`imp-002-RG-003-acceptance.log` `# pass 30 / # fail 0`；`imp-002-RG-007-acceptance.log` `# tests 153 / # pass 153 / # fail 0`；`imp-002-RG-002-acceptance.log` `# tests 8 / # pass 8`。与矩阵声明的 unit 115、integration 30、npm test 153、contract 8 一致。
- **链路与纳入方式**：`package.json` 实测 `test:unit = node --test tests/unit/*.test.mjs`（现有 `tests/unit/` 34 个文件，新文件自动通配纳入）；`test:contract = node tests/contract.test.mjs`（独立显式 RG-002，未遗漏）；`npm test = npm run build && node scripts/ui-audit.mjs && node --test tests/*.test.mjs tests/unit/*.test.mjs`，其中 `tests/*.test.mjs` 含 `contract.test.mjs`(8) 与 `integration.test.mjs`(30)，115+8+30=153 与基线吻合。RG-001 要求“预期 115+N 并在证据注明增量”、RG-003“30+新增”、RG-007“153+N+M 并注明”，增量与纳入方式均已在矩阵写明。
- **结论**：B 通过；IMP-002 曾补跑 contract 与全量 `npm test` 的教训在本矩阵已由 RG-002 + RG-007 双重覆盖。

### 4.4 C. 方向合规独立核验（方案②）：通过（方案①证据成立，方案②不削弱安全）

B5 未采信报告结论，按任务要求对“方案①本轮不可安全最小落地”的四根支柱逐项只读复核：

1. **限流/锁定确实缺失**：`src/core/errors.ts:4` 错误码联合类型含 `FNBOX_RATE_LIMIT`、`:10` 映射 HTTP 429，但全仓 `grep FNBOX_RATE_LIMIT` 仅命中该定义两处，**零调用方**；`src/` 内 `rateLimit|lockout|failCount|throttle|loginFail|too many` 无任何失败计数/时间窗/锁定状态。
2. **运行时口令置备入口确实缺失**：`src/` 内 `adminPasswordHash` 仅被读取（`src/domain/fnpack-sources.ts:435`、`src/server.ts:115`），无任何运行时写入；写入点仅 `cmd/install_init:6,20-21`（向导口令经 `sha256sum` 写 64hex，缺省随机生成到 `etc/admin-password.txt`）与 `cmd/upgrade_init:7-9`（重置口令长度≥8 才覆写）。不存在 `POST /api/v1/.../admin-password` 之类置备/轮换端点。
3. **口令失败确实不写审计**：`src/domain/fnpack-sources.ts:434-439` `assertAdminPassword` 在 `applyFnpackInstall` 中于 confirm 校验（`:445`）之后、`previewFnpackInstall`（`:447`）之前抛 `FNBOX_FORBIDDEN`，早于该域任何成功审计；中央错误路径 `src/server.ts:1237` 与 `:1244` 为 `handle(...).catch((e) => fail(res, asAppError(e)))`，而 `fail`（`src/server.ts:79`）仅 `send(res, e.status, {ok:false,error:e.toJSON()})`，**不写审计**。
4. **恢复因子确实改变公共契约并破坏既有测试**：通用红动作当前“会话管理员 + CSRF + confirm=APPLY”即可执行——`src/server.ts:183-193` native/action 红级仅在 `:189` 校验 confirm，处理器不读 `body.adminPassword`；`src/domain/plans.ts:203-207` 红级仅校验 confirm（`:8` 的 `hashPassword/verifyPassword` 为未使用导入）；`src/domain/appstore.ts:317-319` `requireRed(confirm, _adminPassword)` 形参下划线未用，`appAction`（`:321-348`）、`installGithub`（`:350-370`）、`installUploaded`（`:372-380`）均不调用 `verifyPwd`。既有集成用例 `tests/integration.test.mjs:433-440` 对 `media.hardlink.apply` 红计划仅带 `confirm=APPLY`、不带口令即期望 200（`assert.equal(hardlinkApply.r.status, 200)`）；恢复口令因子后该类请求将变 403/412，属公共接口行为变更并须同步改测试预期（AI_AGENT.md 第 0.8/6.5 节须显式批准）。
5. **空哈希默认关闭使恢复因子空转**：`src/server.ts:114-118` `adminPasswordOk` 在 `adminPasswordHash` 为空时直接 `return true`；默认安装无运行时置备入口，若把因子接到 plan/native 等红动作，默认部署下因子恒真，要么空转、要么必须同时补置备/轮换/会话失效/迁移语义。

**独立判断**：方案①所需的“限流/锁定（新安全子系统 + 429 公共响应）、口令失败审计（触碰审计核心 `src/core/store.ts` 与各域调用点）、运行时置备/轮换与恢复后失效语义（公共接口 + 前端弹窗 + 数据迁移）”三项必备能力当前均不存在，且改变红动作公共契约与既有测试预期；`node:crypto` 虽可零新增依赖，但整体构成跨身份/审计/公共接口三类红线的新功能，超出本轮“矩阵 + 报告、最小可验证、不削弱安全”的预授权条件。B5 未发现“可用现有受控通道 + 现有审计 + 现有限流/锁定 + 测试 + 回滚”安全最小落地方案①的路径，故**方案②方向证据成立，予以确认，不要求升级方案①矩阵**。

**方案②不削弱安全的核验**：AC-001/AC-002 锁定本轮 `src/` 零 diff、`package.json`/`package-lock.json` 零变更、不新增限流/锁定/置备端点/失败审计写入；AC-SEC-002 禁止硬编码口令、默认口令、`'session'` 凭据与绕过分支；AC-SEC-003 锁定唯一真实活门 fnpack 安装口令门（`src/server.ts:114-118,258` 与 `src/domain/fnpack-sources.ts:434-446` 保持不被修改），断言空哈希放行、播种 legacy 64hex 后缺/错口令均 403 `FNBOX_FORBIDDEN` 且先于 preview/download 副作用、正确口令非 403；AC-SEC-004 以静态执行图防漂移。未发现新增绕过、弱口令或无审计恢复路径。**C 结论：通过。**

### 4.5 D. 断言强度结论：不通过（M5-01），其余满足

- **AC-003 一致性测试**：规定零依赖 `node:test` + `node:fs/path`，可独立 `node --test tests/unit/red-action-consistency.test.mjs` 运行（本机 node v22.23.4），纯静态扫描不依赖 dist/端口/外网/时间随机；矩阵要求覆盖文档断言（AC-SEC-001）、前端占位扫描（AC-SEC-002）、静态执行图（AC-SEC-004）并保留用例名标记，具备真实漂移捕获能力。
- **AC-SEC-001**：精确禁止旧错误句（实测 `docs/security.md:19` 为“红色动作需 `confirm=APPLY` 与管理员口令（SHA-256 比对）”、`README.md:198` 为“红色动作需要 `confirm=APPLY` 确认词和管理员口令”），并要求必需模型 tokens，机器可判定。
- **AC-SEC-002**：`adminPassword:'session'` 单/双引号变体 0 命中、`files.ts`/`docker.ts`/`CertsPage.vue` 三文件无 `adminPassword`、全 `web/src` 唯一真实请求字段位于 `web/src/pages/AppStorePage.vue:253,263,476-479` 且绑定 `installPassword.value` 发往 `/api/v1/appstore/fnpack-install/apply`（实测 `web/src/api/files.ts:63,99`、`web/src/api/docker.ts:190`、`web/src/pages/CertsPage.vue:147,180,209,479` 共 7 处占位与矩阵一致），叠加 `build:web` 与 `test:ui`，强度充分。
- **AC-SEC-003**：HTTP 状态码 + `error.code=FNBOX_FORBIDDEN` + `j.ok===false` + 无下载产物 + 用例后恢复 settings.json，可复现；集成夹具 `tests/integration.test.mjs:19-40` 复用 `req()`/tmp/已启动服务（端口 18700+pid%100），`getSettings()` 每次请求经 `readJson` 读盘无缓存（`src/core/settings.ts:39-42`），`ETC_DIR=env('TRIM_PKGETC', cwd/etc)`（`src/config.ts:26`），播种 `tmp/etc/settings.json` legacy 64hex 可行。
- **AC-SEC-004**：plans/native/appstore 三段静态断言方向正确（函数体/路由片段级、避免文件级误报），但**遗漏 sites/certs 链路，见 M5-01**。

### 4.6 E. 范围边界结论：通过

- 矩阵前言 `ACCEPTANCE.md:8` 与 AC-002（`:41`）明确排除 IMP-004（写路径计划）、IMP-005（审计清理）、IMP-006（前端路由守卫与 403 空态）、IMP-007（Cookie 名漂移）、IMP-008（哈希链自检）；AC-001（`:40`）列明允许文件清单：`docs/security.md`、`README.md`、`web/src/api/files.ts`、`web/src/api/docker.ts`、`web/src/pages/CertsPage.vue`、`tests/unit/red-action-consistency.test.mjs`、`tests/integration.test.mjs`，并要求 `git diff --name-only -- src/` 为空、`package.json`/`package-lock.json` 无变更。
- 提交 `3860303` 实测仅含 `ACCEPTANCE.md` 与 `ACCEPTANCE_REPORT.md` 两个文件（`git show --stat`）；当前工作树 tracked 文件零修改（`git status --short` 无 `M` 条目），另有 29 个未跟踪 `docs/assets/task-b-nas-*.png` 为历史遗留、非本轮产物且未暂存。
- 本轮未混入 IMP-004~008 的实施动作；IMP-007 的引用事实错误见 M5-02（不改变“本轮不得修 Cookie 名”的范围意图）。

### 4.7 F. 标准正确性结论：存在必须修正项 M5-02

- `build:web` 已纳入 RG-006（`package.json` 的 `build = tsc -p tsconfig.json && node scripts/bundle-server.mjs && npm run build:web`）并在 AC-SEC-002 单独要求；文档静态断言经 AC-003 新单测进入 `test:unit` 通配并由 RG-001/RG-007 纳入 `npm test`；AC-SEC 与 RG 为交叉覆盖（如 AC-SEC-002 复用 test:ui、AC-SEC-003 复用 test:integration），无重复冲突；状态枚举与第 10 节模板一致。
- 发现 `README.md:11` 引用事实错误，见 M5-02。
- 报告第 1.2.4 节一处接线描述偏差（不影响方向结论，建议 A 订正报告措辞，非矩阵阻塞）：`src/server.ts:277-289` 的 `/api/v1/appstore/upload` 路由仅把上传文件落盘并写 `appstore.upload` 审计后返回 `{path,name,bytes}`，**并未调用** `installUploaded`；`src/domain/appstore.ts:372-380` 的 `installUploaded` 全仓零调用方（死代码），且报告所称 `server.ts:275` 行号亦不准确（github-install 在 `:273`，upload 路由在 `:277`）。方案①“改变公共契约/既有测试”的结论仍由 plans/native/appstore 与 `tests/integration.test.mjs:433-440` 充分支撑，不受此偏差影响。

### 4.8 阻塞问题清单（实施代理 A 须先修正矩阵，B5 不代改 ACCEPTANCE.md）

#### M5-01｜AC-SEC-004 静态执行图遗漏 sites/certs 等链路，覆盖不完整、断言强度不足

- **位置**：`ACCEPTANCE.md:46`（AC-SEC-004 操作步骤 1~3、验证命令/断言列）；关联 `ACCEPTANCE.md:43`（AC-SEC-001 已把 “sites/cert” 列入通用红动作模型）。
- **问题**：AC-SEC-004 步骤 1~3 仅锁定 `src/domain/plans.ts`（applyPlan 红级）、`src/server.ts:183-193`（native/action）、`src/domain/appstore.ts`（appAction/installGithub），**未覆盖任务第 4 步复审清单 D 明确点名的 sites 链路与 certs 链路**：
  - sites：`src/server.ts:744-762` `/api/v1/sites/action` 在 `:749` 读取 `b.adminPassword` 放入 `input.adminPassword`，并在 `:761` 以 `() => p.isAdmin` 作为 `_adminPasswordOk` 传入 `src/domain/sites.ts:476` `siteAction`；该形参在 sites 域函数体未被调用（`sites.ts:495/515/582/810` 等红级仅校验 confirm）。
  - certs：`src/server.ts:800-805` cert 路由（adopt `:801`、delete `:805`）透传 `adminPassword` 与 `() => p.isAdmin` 回调；`src/domain/certs.ts:86-101` `applyToSite` 仅把 `input.adminPassword` 塞进 payload 并在 `:101` 转发 `siteAction`，certs 域自身对 `adminPasswordOk` **零调用**（grep 实测）。
  - 其余红级确认点亦未登记：`src/domain/media-library.ts:1021`、`src/domain/databases.ts:209-210`、`src/server.ts:655/664/714`。
  矩阵 AC-SEC-001 的文档断言已声明 “sites/cert” 属通用红动作（仅会话管理员+CSRF+确认词），但静态锁不覆盖该链路，未来若在 sites/certs 接线消费额外口令，一致性测试不会失败，漂移可复发，不满足“覆盖完整、静态执行图可机器判定、不能是空泛注释”的第 4 步要求。
- **必须修正要求**：
  1. 在 AC-SEC-004（或 AC-003 新单测的“静态执行图”用例）中增加**函数体/路由片段级**机器断言：(a) `src/domain/sites.ts` 的 `siteAction` 函数体不调用其 `_adminPasswordOk` 形参；(b) `src/domain/certs.ts` 不调用 `adminPasswordOk`（仅允许形参透传/转发 `siteAction`），并锁定 `src/server.ts:744-762` sites/action 与 `:800-805` cert 路由不把 `b.adminPassword` 用于口令校验（仅允许字段透传、下游不消费）；(c) 对 `media-library.ts:1021`、`databases.ts:209-210`、`server.ts:655/664/714` 等其余红级链，以显式白名单/豁免清单登记“不消费额外 adminPassword”，或在矩阵中写明本轮不纳入的理由与后续 IMP 编号。
  2. 断言不得使用文件级 `grep adminPassword`（形参/导入/透传会误报），须限定函数体或路由处理器片段（正则或等价 AST 扫描），并保留用例名标记 “IMP-003 红动作口令执行图一致（AC-SEC-004）”。
  3. 修正不得降低既有断言强度：AC-SEC-003 fnpack 活门 HTTP 断言、AC-SEC-001/002 断言与 RG-001~007 不得删除或放宽。
- **验收标准建议**：`node --test tests/unit/red-action-consistency.test.mjs` 退出码 0 且用例名含 AC-SEC-004 标记；在当前代码上断言通过；变异抽查（临时在 `sites.ts` 或 `certs.ts` 加入一次回调调用）测试非 0 并报出漂移位置；`npm run test:unit` 全过且增量计数在 RG-001/RG-007 证据注明。

#### M5-02｜README.md:11 Cookie 名引用为事实错误，矩阵标准本身不正确

- **位置**：`ACCEPTANCE.md:8`（前言范围外说明 “IMP-007 README/security 中 Cookie 名 `fnbox_sid` 与实际 `fnbox_session` 漂移（`docs/security.md:11`、`README.md:11`）”）；`ACCEPTANCE.md:41`（AC-002 步骤 3 “确认未改 `docs/security.md:11` 与 `README.md:11` 的 Cookie 名（IMP-007 范围）”）。
- **问题**：实测 `README.md:11` 为 `## 产品定位` 标题行；`grep fnbox_sid|fnbox_session README.md` **零命中**，README 全文不含 Cookie 名表述。Cookie 名漂移仅存在于 `docs/security.md:11`（写 `fnbox_sid`，实际 `src/core/identity.ts:55,75,90,113,118` 为 `fnbox_session`）。矩阵把不存在的 “README.md:11 Cookie 行” 写成验收锚点，属标准事实错误，第 6 步代理按行号核对会产生歧义，违反第 4 步“标准正确”。
- **必须修正要求**：将 README 侧引用改为准确表述，例如：“本轮 README 不含 Cookie 名表述，IMP-007 仅涉及 `docs/security.md:11` 的 `fnbox_sid`→`fnbox_session` 漂移，本轮不得修改 `docs/security.md:11`；`README.md` 仅允许第 198 行附近改动，不得新增/修改 Cookie 名段落”；AC-002 步骤 3 同步改为对 `docs/security.md:11` 零 diff 与 `README.md` 仅第 198 行附近 diff 的双重断言。修正仅纠正引用事实，**不得借此放宽** AC-001/AC-002 的允许文件与 diff 范围。
- **验收标准建议**：`git diff -- docs/security.md README.md` 仅命中 `docs/security.md:19` 与 `README.md:198` 附近；`docs/security.md:11` 零 diff；`README.md` 无 Cookie 名相关 diff；AC-002 命令退出码 0 且断言可复现。

### 4.9 建议项（不阻塞，供 A 第 5 步前参考）

- **M5-03（措辞一致性）**：AC-001 步骤 4 “按需在 `tests/integration.test.mjs` 末尾追加” 与 AC-SEC-003 强制要求集成用例不一致，建议改为“必须追加（AC-SEC-003 要求）”，避免第 6 步对“按需”产生弹性解释。
- **M5-04（命令显式化）**：AC-002 步骤 1 的“未新增限流/锁定/置备/失败审计写入”可落成显式可复现命令（如 `git diff -- src/ | grep -E 'FNBOX_RATE_LIMIT|rateLimit|lockout|adminPasswordHash'` 期望无新增、`grep -rn FNBOX_RATE_LIMIT src/` 仍仅 errors.ts 定义处），减少第 6 步解释空间。
- **M5-05（证据路径）**：每行“证据要求”可补写 `tests/reports/imp-003-<ID>-acceptance.log` 文件名；前言 `ACCEPTANCE.md:9` 已统一约定，不补亦合规。
- **M5-06（报告订正）**：建议 A 订正 `ACCEPTANCE_REPORT.md` 第 1.2.4 节关于 upload 路由与 `installUploaded` 接线的描述（见 4.7），仅改报告第 1 节措辞，不影响矩阵。

### 4.10 最终结论

**【阻塞】**

理由：M5-01（AC-SEC-004 静态执行图遗漏 sites/certs 等链路，不满足第 4 步“覆盖完整、断言强度、静态执行图可机器判定”与复审清单 D 的明确要求）与 M5-02（`ACCEPTANCE.md:8` 与 `:41` 对 `README.md:11` Cookie 名的事实性错误，违反“标准正确”）。

按 `AI_AGENT.md` 第 4 步“审核不通过，实施代理修改验收矩阵，不得开始实施”，**本轮不得进入第 5 步实施**。请实施代理 A 仅修改 `ACCEPTANCE.md`（矩阵）并可顺带订正 `ACCEPTANCE_REPORT.md` 第 1 节措辞（M5-06），修正后重新提交全新 B5 复审；B5 复审通过前不得改动 `src/`、`web/`、`tests/`、`scripts/`、`package.json`、`package-lock.json`。M5-01/M5-02 修正不得降低既有断言强度（不得删除 AC-SEC-003/004 或放宽 RG-001~007），不得借修正扩大到方案①，也不得混入 IMP-004~008 范围。

B5 本轮仅追加本报告章节，未修改 `ACCEPTANCE.md` 及任何源码/测试/配置，未执行 git add/commit/push。

---

## 5. 第 4 步复审结论（C3，验收代理 B5，2026-12-13）

### 5.1 复审范围、提交与角色隔离

- 复审对象：实施代理 A 按 B5 第 4 节初审意见提交的修订 **C3=`ff1a1d9c29796f0846c4a69993def69623b35b78`**（分支 `ai/improve-imp-003`，父 C2=`3860303`）；仍属**第 4 步矩阵复审**，未执行第 6 步验收命令判通过/失败。
- 提交核验：`git log --oneline -3` 为 `ff1a1d9 docs(imp-003): 按B5复审修订矩阵 补全静态执行图并纠正文档引用` → `3860303` → `33452da`；`git show --stat ff1a1d9` 仅含 `ACCEPTANCE.md`（+51/-…）与 `ACCEPTANCE_REPORT.md`（+116/-…）两份 md，**无 src/web/tests/scripts/package.json/package-lock.json/AI_AGENT.md 改动**；复审时点 `git status --short` tracked 区干净（仅 29 个历史遗留未跟踪 `docs/assets/task-b-nas-*.png`，非本轮产物、未暂存）。
- 报告完整性：B5 第 4 节 4.1~4.10（本文件 L151-247）**原文保留未删改**；A 的 C3 修订集中在第 1 节（§1.2.4/1.2.5/1.3/1.5 等）与第 2 节（§2.1/2.2），第 3 节占位未被代笔。
- 本轮 B5 仅向本文件追加本节，未改 `ACCEPTANCE.md` 及任何源码/测试/配置，未 `git add/commit/push`。

### 5.2 形式与回归复核（C3）：通过

- 机械解析：矩阵仍为 **14 数据行 × 10 列**（表头 L45、分隔 L46、数据 L47-60），每行管道符 11 个、单元格无裸 ASCII `|`/转义竖线；14 个 ID 唯一且与 C2 一致（AC-001/002/003、AC-SEC-001~004、RG-001~007）；状态列 14 行逐行实测全部为 **“未开始”**，证据列空，A 未自签通过。
- 证据路径：14 行“证据要求”列均同时含 `tests/reports/imp-003-<ID>-selfcheck.log` 与 `tests/reports/imp-003-<ID>-acceptance.log`（M5-05 闭环）。
- 回归与红线保留：RG-001~007（unit/contract/integration/ui/typecheck/build 含 build:web/npm test）与 AC-SEC-001~003 全部保留，未因修订删弱；AC-001 允许文件清单与 `src/` 零 diff、零新依赖约束不变。

### 5.3 M5-01 闭环核验：通过（AC-SEC-004 已升级为函数体/路由片段级静态执行图）

**矩阵标准层面**（`ACCEPTANCE.md:53`）：

1. 明确要求零依赖 fs 读源码并实现**函数体/路由片段提取器**（函数签名+花括号配平，或路由 marker 切到下一同级 `if (pathname`），并明文“**禁止仅用文件级 grep**”（形参/导入/透传会误报）。
2. **6 条直接不消费片段**逐条列 file:line 与断言点：(a) `plans.ts:204-207` applyPlan 红级（形参 :192、导入 :8 未用）；(b) `server.ts:183-193` native/action（:189 仅 confirm）；(c) `media-library.ts:1014-1022` applyMediaPlan（input 类型无 adminPassword，:1021 仅 confirm）；(d) `databases.ts:200-211` executeDatabaseQuery（:209-210 仅 confirm）；(e) `server.ts:650-657` compose 保存（:655）与 `:659-667` 升级（:664）；(f) `server.ts:712-716` sites/install（:714）。
3. **3 组透传但不消费显式白名单**，每组均要求“函数体不调用校验回调”而非文件级字样判过：(a) sites `server.ts:744-762`（:749 读字段、:761 传 `() => p.isAdmin`）→ `sites.ts:476` siteAction 函数体不得调用 `_adminPasswordOk(`；(b) certs `server.ts:797-809`（:800 组字段、:801-805 传回调）→ `certs.ts:86-102` applyToSite 函数体不得调用 `adminPasswordOk(`（仅 :100 透传 payload、:101 转发 siteAction），最终 sites 不消费；(c) appstore `server.ts:267-274`（:269/:273 传 adminPasswordOk）→ `appstore.ts:317-319` requireRed 仅 confirm，`appAction:321-348`/`installGithub:350-370`/`installUploaded:372-380` 函数体不得调用 `verifyPwd(`。
4. **唯一活门反向锚点**：`fnpack-sources.ts:437` 必须存在 `verifyPwd`/`verifyPassword` 调用，防误删；该活门不在豁免内，由 AC-SEC-003 HTTP 断言 + `git diff -- src/` 为空双重锁定。
5. **变异抽查要求**（实施自检）：在 sites.ts/certs.ts 函数体临时插入一次回调调用，单测必须非 0 且报错定位到文件/函数，随即还原复跑至 0，变异不提交；命令与日志路径齐备。
6. 断言零依赖 `node:test` 可独立 `node --test tests/unit/red-action-consistency.test.mjs` 执行，用例名含 “IMP-003 红动作口令执行图一致（AC-SEC-004）”，并纳入 `npm run test:unit` 与 RG-001/RG-007 增量注明。

**B5 独立只读核对源码（C3 未改 src，行号以当前 HEAD 为准）**：

- `media-library.ts:1014` 签名 `input: { actor; uid; expectedVersion; confirm? }` **无 adminPassword 字段**，`:1021` 红级仅校验 confirm；`databases.ts:200-211` 仅读 query/database/confirm/timeout，`:209-210` 写操作仅 confirm；`server.ts:650-657`/`:659-667` compose 两路由与 `:712-716` sites/install 路由片段均不读 `b.adminPassword`（实测 sed 片段与 grep 一致）。
- `sites.ts` 全文件 `_adminPasswordOk` 仅出现于 `:476` 形参声明，**零调用**；`certs.ts` 中 `adminPasswordOk` 除形参/透传引用外，`applyToSite:86-102` 函数体仅在 `:101` 把回调作为参数传给 `siteAction`（引用传参，非 `adminPasswordOk(` 调用表达式），certs 域自身零调用；`appstore.ts` 中 `verifyPwd` 仅出现于 `:321/:350/:372` 三个函数签名，**零调用**。
- `fnpack-sources.ts:437` 实测为 `const ok = verifyPwd ? verifyPwd(input) : verifyPassword(input, stored).ok;`，反向锚点成立。
- 白名单理由（路由层已 `verifyCsrf`+`requireAdmin`、字段/回调仅透传、下游函数体不消费）在矩阵步骤 3 与报告 §1.2.4 均有 file:line 记录，理由成立。

**实现注意（非矩阵缺陷，留待第 5 步/第 6 步）**：certs 链中 `certUpload:134`、`certSelfSign:191`、`certIssue:206`、`batchApplyCert:349` 等亦把回调向下透传，测试提取器须严格区分“调用表达式 `adminPasswordOk(`”与“引用传参 `adminPasswordOk,`”，矩阵已用“不得调用 `adminPasswordOk(`”措辞覆盖；`sites.ts:810` 等其余 sites 红级函数不持有该回调形参，全文件无隐藏消费。

### 5.4 M5-02 闭环核验：通过

- 前言 `ACCEPTANCE.md:8` 已纠正：IMP-007 仅 `docs/security.md:11` 写 `fnbox_sid`（实际 `src/core/identity.ts:55,75,90,113,118` 为 `fnbox_session`），**`README.md` 全文无 Cookie 名表述、其 `:11` 实为 `## 产品定位` 标题，不得作为 Cookie 锚点**。
- AC-002 步骤 3（`ACCEPTANCE.md:48`）改为双重精确 diff 断言：`git diff -- docs/security.md` 仅命中 :19 附近且 `:11` 零 diff；`git diff -- README.md` 仅命中 :198 附近、不得新增/修改 Cookie 名段落；AC-SEC-001 步骤 5 同步要求 `docs/security.md:11` 零 diff。
- 范围未放宽：AC-001 允许文件清单、AC-002 的 src 零 diff/红线文件零 diff/路由守卫零 diff 等约束均保留。

### 5.5 M5-03~06 闭环核验：通过

- **M5-03（措辞）**：全文 grep “按需” 零残留；AC-001 步骤 4 已改为“**必须**在 `tests/integration.test.mjs` 末尾追加 AC-SEC-003 强制用例”，并明确 AC-SEC-004 强制交付为零依赖静态单测、不设可选 HTTP 探针。
- **M5-04（显式命令）**：AC-002 步骤 1 已补可复现 grep 与预期：`FNBOX_RATE_LIMIT` 仅 `errors.ts:4/:10` 两处定义、`loginFail/failCount/lockout/passwordAttempt` 零命中、`adminPasswordHash[[:space:]]*=` 在 src 零赋值、`hashPassword(` 仅 `password.ts:13` 定义与 `plans.ts:8` 未使用导入。
- **M5-05（证据路径）**：14 行均补齐 selfcheck + acceptance 双日志路径（机械校验通过）。
- **M5-06（报告订正）**：`ACCEPTANCE_REPORT.md` §1.2.4（L45）已订正为 `server.ts:275-285` upload 路由仅 `rawToFile` 落盘（`:281`）、写 `appstore.upload` 审计（`:283`）、返回 `{path,name,bytes}`（`:284`），**不调用** `installUploaded`；`appstore.ts:372-380` `installUploaded` 全仓零调用方（死代码）；github-install 路由行号订正为 `:271-274`。B5 复核 `grep -n` 与代码一致。

### 5.6 方向合规与安全不削弱（维持第 4.4 节结论）

C3 仅改两份 md，`src/`、`web/`、`tests/`、`scripts/`、`package.json`、`package-lock.json` 零改动；方案①“限流/锁定缺失、无运行时口令置备、口令失败不审计、改变红动作公共契约与既有测试”四支柱证据在 C3 报告 §1.2/§1.3 与矩阵前言中保持成立，方案②方向无需升级。AC-SEC-003 fnpack 活门非削弱断言（空哈希放行/播种后缺错 403 `FNBOX_FORBIDDEN` 且先于副作用/正确口令非 403）与 AC-SEC-004 静态执行图反向锚点共同锁定“不新增绕过、弱口令或无审计恢复路径”。

### 5.7 最终结论

**【通过：可进入第 5 步实施】**

C3 已真正闭环 B5 初审 M5-01、M5-02 两项阻塞，并采纳 M5-03~06 建议；矩阵满足协议第 4 步“可机器判定、覆盖完整、标准正确、方向合规”，14 行 ×10 列形式合规、状态全“未开始”、RG-001~007 与 AC-SEC-001~004 齐备、提交隔离干净。

**进入第 5 步的约束（提请实施代理 A 注意，不改变本复审结论）**：

1. 严格按 AC-001 允许文件清单实施（2 文档 + 3 web 文件 + 1 新单测 + `tests/integration.test.mjs`），`src/` 零 diff、零新依赖、不改公共接口；
2. AC-SEC-004 测试必须按函数体/路由片段级提取实现，禁止文件级 grep 判过，白名单以“函数体不调用校验回调”为准，并按步骤 5 完成变异抽查（插桩非 0 报位置、还原复跑 0、变异不提交）；
3. A 完成后仅可把状态置“待验收”并写 selfcheck 日志，**不得自签“通过”**；第 6 步由全新独立验收代理逐条执行并写 `imp-003-<ID>-acceptance.log` 与证据列；
4. 若实施中发现必须改 `src/` 才能满足某条 AC，立即停止该 AC 并按 AI_AGENT.md 第 0.8/8 节上报，不得自行扩大范围或混入 IMP-004~008。

B5 本轮仅追加本第 5 节，未修改 `ACCEPTANCE.md` 及任何源码/测试/配置，未执行 git add/commit/push。

---

## 6. 第 5 步实施自检报告（实施代理 A，2026-12-13）

> 本节为实施代理 A 的自检记录，**不代表第 6 步验收结论**；AC-001/002/003 与 AC-SEC-001~004 已在 `ACCEPTANCE.md` 置“待验收”，RG-001~007 按 IMP-002 先例保留“未开始”，由全新验收代理 B6 独立重跑并写 `imp-003-<ID>-acceptance.log`。本轮 `src/` 零 diff、零新依赖、不改公共接口；未 push、未 merge、未进入兄弟 worktree。

### 6.1 改动文件清单（均在 AC-001 允许范围内）

- `docs/security.md`：仅第 19 行附近红色动作口令表述改写为真实模型（通用红动作=管理员会话+CSRF+确认词；额外口令仅 fnpack 安装活门、空哈希默认关闭）；**第 11 行 `fnbox_sid` Cookie 行零 diff**（IMP-007 范围）。
- `README.md`：仅第 198 行附近红色动作口令描述对齐；`README.md:11` 为 `## 产品定位` 标题，全文无 Cookie 名，未新增/改动 Cookie 段落。
- `web/src/api/files.ts`：删除 `applyFilePlan`（:63）与 `nativeFileAction`（:99）中被后端忽略的 `adminPassword: 'session'`。
- `web/src/api/docker.ts`：删除 `nativeDockerAction`（:190）同名占位。
- `web/src/pages/CertsPage.vue`：删除 issue/upload/selfsign（:147/:180/:209）与 adopt（:479）四处 `adminPassword: 'session'`；`runCertAction` 形参为 `Record<string, unknown>`，删字段无类型影响。
- `tests/unit/red-action-consistency.test.mjs`：**新增**零依赖 `node:test` 一致性测试（4 个用例）。
- `tests/integration.test.mjs`：末尾**追加** AC-SEC-003 fnpack 口令门集成用例（1 个），未改 before/after 夹具与既有 30 个用例。
- `ACCEPTANCE.md`：7 个已实施 AC 行置“待验收”并填 selfcheck 证据；RG 行保留“未开始”并在证据列注明自检结果。
- `ACCEPTANCE_REPORT.md`：追加本节；B5 第 5 节（C3 复审结论，此前未提交）随 C4 一并纳入，原文未改。
- **未改**：`src/**`、`package.json`、`package-lock.json`、`scripts/**`、`web/src/router/**`；未提交 `docs/assets/task-b-nas-*.png`（29 张未跟踪）与 `tests/reports/*.log`（gitignore，仅留盘）。

### 6.2 实现要点与 AC 映射

- **AC-SEC-001 文档一致**：`docs/security.md` 与 `README.md` 删除“所有红动作需管理员口令/SHA-256 比对”的错误 blanket 句，改为会话管理员+CSRF+确认词的通用门槛，并如实写明 fnpack 活门 `adminPasswordOk`/`verifyPassword`（scrypt 兼容旧 64hex SHA-256、空哈希默认关闭、错口令先于副作用返回 403 `FNBOX_FORBIDDEN`）。单测断言必备 token、旧句零命中、`docs/security.md:11` 基线 `fnbox_sid` 未改。
- **AC-SEC-002 前端占位**：删除 7 处 `adminPassword:'session'`；全 `web/src` 仅 `web/src/pages/AppStorePage.vue:263` 保留真实绑定 `adminPassword: installPassword.value`，发往 `/api/v1/appstore/fnpack-install/apply`（:253/:476/:479 为口令输入与禁用条件）。单测逐文件/片段扫描占位字面量、校验唯一绑定、确认三文件无 `adminPassword`。
- **AC-SEC-004 静态执行图（M5-01 加强）**：新增函数体/路由片段提取器（`function` 签名+括号配平切函数体；路由 marker+if 块花括号配平），在片段内判定“调用表达式 `name(`”以区分引用传参。覆盖 6 条直接不消费片段（plans `applyPlan`、native/action、media-library `applyMediaPlan`、databases `executeDatabaseQuery`、compose 保存/升级、sites/install）与 3 组透传白名单（sites `server.ts:744-762`→`sites.ts:476`、certs `server.ts:797-809`→`certs.ts:86-102`、appstore `server.ts:267-274`→`appstore.ts:317-380`），并反向锚定 fnpack `fnpack-sources.ts:437` 的 `verifyPwd(input)`/`verifyPassword(input, stored).ok` 活门。另含提取器变异负样本自检（引用传参不误报、注入调用必检出）。
- **AC-SEC-003 fnpack 门非削弱**：集成用例在隔离 `tmp/etc/settings.json` 播种 legacy 64hex SHA-256（`crypto.createHash('sha256')`，与 `cmd/install_init` 一致），不碰 `src`。空哈希与正确口令均不返回 403/`FNBOX_FORBIDDEN`；缺/错口令均 403 `FNBOX_FORBIDDEN`、`j.ok=false`；`tmp/var` 无新增 `.fpk`。
- **AC-001/AC-002 范围边界**：`git diff --name-only -- src/` 为空、`package.json`/`package-lock.json` 零变更；`FNBOX_RATE_LIMIT` 仅 `src/core/errors.ts:4,10` 定义，`loginFail/failCount/lockout/passwordAttempt` 零命中，`adminPasswordHash` 在 `src/` 无运行时赋值；fnpack 活门与身份/审计/CSRF/fs-safe 红线文件零 diff；`web/src/router` 零 diff。

### 6.3 自检命令、退出码与计数（日志均在 `tests/reports/imp-003-<ID>-selfcheck.log`）

| 验收/回归 | 命令 | 退出码 | 关键计数/输出 |
|---|---|---|---|
| AC-001 | 范围/diff/构建汇总（见 `imp-003-AC-001-selfcheck.log`） | 0 | src 0 行、pkg 0 行；typecheck/build/unit/integration/ui 均 0 |
| AC-002 | 边界 grep/git 汇总（`imp-003-AC-002-selfcheck.log`） | 0 | src 0、红线文件 0、router 0；限流令牌零调用 |
| AC-003 | `node --test tests/unit/red-action-consistency.test.mjs` | 0 | # tests 4 / # pass 4 / # fail 0 |
| AC-SEC-001 | `node --test --test-name-pattern=AC-SEC-001 …` | 0 | 1/1 pass |
| AC-SEC-002 | `node --test --test-name-pattern=AC-SEC-002 …` | 0 | 1/1 pass |
| AC-SEC-003 | `node --test --test-name-pattern="IMP-003 AC-SEC-003" tests/integration.test.mjs` | 0 | 1/1 pass |
| AC-SEC-004 | `node --test --test-name-pattern=AC-SEC-004 …` | 0 | 2/2 pass（含提取器负样本） |
| RG-001 | `npm run test:unit` | 0 | 119/119 pass（IMP-002 基线 115 + 新增 4） |
| RG-002 | `npm run test:contract` | 0 | 8/8 pass |
| RG-003 | `npm run test:integration` | 0 | 31/31 pass（基线 30 + 新增 1） |
| RG-004 | `npm run test:ui` | 0 | 29 PASS / 0 FAIL / 0 WARN，综合 100 |
| RG-005 | `npm run typecheck` | 0 | error TS=0 |
| RG-006 | `npm run build` | 0 | tsc+bundle+build:web 成功，`app/server/dist/index.js` 与 `app/server/public/assets/` 齐备 |
| RG-007 | `npm test` | 0 | 158/158 pass（基线 153 + 新增 5），UI FAIL 0 |

### 6.4 AC-SEC-004 变异抽查（实施自检，变异未提交）

- 变异：临时在 `src/domain/sites.ts` 的 `siteAction` 函数体首行插入 `_adminPasswordOk('mutation-probe');`。
- 结果：`node --test --test-name-pattern=AC-SEC-004 tests/unit/red-action-consistency.test.mjs` **EXIT=1**，`not ok 1`，断言信息 `sites.ts siteAction 函数体不得调用 _adminPasswordOk`，并列出命中 `_adminPasswordOk`（日志 `imp-003-AC-SEC-004-mutation-selfcheck.log`）。
- 还原：删除插入行后 `git diff --name-only -- src/` 为空；复跑 **EXIT=0**，2/2 pass / 0 fail。变异代码未进入提交。

### 6.5 已知限制与需 B6 独立复核点

1. **AC-SEC-003 的 post-gate 401**：集成夹具会话无 T5 `trim.appcenter.all` 授权，空哈希与正确口令在越过 fnpack 口令门后，于 `previewFnpackInstall → requireAppCenterScope`（`src/domain/fnpack-sources.ts:379-382`）抛 `FNBOX_UNAUTHORIZED`(401)；该错误发生在口令门**之后**且非 `FNBOX_FORBIDDEN`，满足矩阵“不得为 403/FNBOX_FORBIDDEN”的断言。缺/错播种口令在口令门即返回 403 `FNBOX_FORBIDDEN`。若 B6 希望覆盖完整 preview/下载路径，可在独立验收中用 mock 源 + 有效 appcenter scope 构造，本轮按矩阵允许的“无登记源 4xx/5xx”口径实现。
2. **RG 状态留待 B6**：RG-001~007 状态列保留“未开始”，证据列仅记录实施自检命令与计数；第 6 步由全新 B6 独立重跑并写 acceptance 日志，A 不自签通过。
3. **日志仅留盘**：`tests/reports/imp-003-*-selfcheck.log` 被 `.gitignore` 忽略，不随 C4 提交；B6 验收日志同名 `-acceptance.log` 由 B6 写入。
4. **B5 第 5 节纳入 C4**：B5 第 5 步复审结论（C3 通过）此前仅在工作树未提交，按本轮指令随 C4 一并提交，原文未改。
5. 本轮未开始 IMP-004~008；`IMPROVEMENTS.md:14` IMP-007 行对 `README.md:11` 的同类误引留待 IMP-007 自身处理，本轮未改 `IMPROVEMENTS.md`。

**实施代理 A 自检结论：7 个实施类 AC 已置“待验收”，RG 留“未开始”；全部自检命令退出码 0（变异抽查按预期非 0 后已还原复跑 0）。是否通过由全新验收代理 B6 第 6 步独立判定。**

---

## 7. 第 6 步独立验收报告（全新验收代理 B6，2026-12-13）

> 本节由全新独立验收代理 B6 按 AI_AGENT.md 第 6 节执行；B6 未修改 src/web/tests/scripts/package.json/package-lock.json/AI_AGENT.md，未改任何验收预期，未 git add/commit/push。仅回填 ACCEPTANCE.md 第 9/10 列并追加本节。实施代理 A 的第 1~6 节原文保留未改。

### 7.1 角色隔离、分支与执行核验

- 分支 `ai/improve-imp-003`，`git rev-parse HEAD`=`ebfd186f4c69dae880f16c82fa67368c3f5bb793`（`git branch --show-current` 实测一致）；未切换分支，未进入兄弟 worktree `/home/user/Doubao/chats/90371666548994/fnbox-v2-fpk-fix`。
- 逐条独立重跑矩阵命令，完整输出与 `; echo EXIT=$?` 落盘 `tests/reports/imp-003-<ID>-acceptance.log`（新文件，未覆盖任何 `*-selfcheck.log`）；AC-SEC-003 另存独立探针日志 `tests/reports/imp-003-B6-probe.log`。
- 工作区 tracked 区在验收开始时干净；29 张 `docs/assets/task-b-nas-*.png` 为历史遗留未跟踪文件，不在 `33452da...HEAD` diff 内、未被暂存；`tests/reports/*.log` 被 `.gitignore` 忽略仅留盘。
- 验收结束无残留 `app/server/dist/index.js` 测试服务进程，探针运行数据目录已清理（探针脚本 `/tmp/fnbox-b6-probe.mjs` 按任务约定可留 /tmp）。

### 7.2 逐行结论表（14/14 通过）

| 验收ID | B6 状态 | 关键独立证据（EXIT/计数/日志） |
|---|---|---|
| AC-001 | 通过 | diff 9 文件全在允许清单；src 与 package.json/package-lock.json 零 diff；无 png/log/dist/node_modules；imp-003-AC-001-acceptance.log EXIT=0 |
| AC-002 | 通过 | src 零 diff；限流四令牌零命中、FNBOX_RATE_LIMIT 仅 errors.ts:4,10；红线文件零 diff；docs 仅:19-20、:11 零 diff；README 仅红动作行、无会话 Cookie 段；router 零 diff；imp-003-AC-002-acceptance.log EXIT=0 |
| AC-003 | 通过 | node --test 一致性测试 EXIT=0，4/4 pass；测试真实覆盖文档/前端/执行图/变异负样本；imp-003-AC-003-acceptance.log |
| AC-SEC-001 | 通过 | 文档用例 ok 1；人工 Read docs/security.md:19-20、README.md:198 确认真实口令模型，旧 blanket 句零命中；由 AC-003 日志承载 |
| AC-SEC-002 | 通过 | web/src 仅 AppStorePage.vue 4 处真实绑定；占位/硬编码零命中；build:web EXIT=0（196 模块）；test:ui 29 PASS/0 FAIL/0 WARN；imp-003-AC-SEC-002-acceptance.log |
| AC-SEC-003 | 通过 | 精确过滤集成用例 EXIT=0、1/1；独立探针六态全 PASS（见 7.4）；imp-003-AC-SEC-003-acceptance.log、imp-003-B6-probe.log |
| AC-SEC-004 | 通过 | AC-SEC-004 过滤测试 EXIT=0、2/2；独立 Read 全部登记源码片段属实；imp-003-AC-SEC-004-acceptance.log（见 7.5） |
| RG-001 | 通过 | npm run test:unit EXIT=0，119/119 pass/0 fail（35 个单元文件，新增 4 用例 ok79-82）；imp-003-RG-001-acceptance.log |
| RG-002 | 通过 | npm run test:contract EXIT=0，8/8 pass；imp-003-RG-002-acceptance.log |
| RG-003 | 通过 | npm run test:integration EXIT=0，31/31 pass（新增 AC-SEC-003 ok31）；imp-003-RG-003-acceptance.log |
| RG-004 | 通过 | npm run test:ui EXIT=0，29 PASS/0 FAIL/0 WARN，综合 100；imp-003-RG-004-acceptance.log |
| RG-005 | 通过 | npm run typecheck EXIT=0，error TS=0；imp-003-RG-005-acceptance.log |
| RG-006 | 通过 | npm run build EXIT=0；dist/index.js、public/index.html、assets(47) 齐备；imp-003-RG-006-acceptance.log |
| RG-007 | 通过 | npm test EXIT=0，158/158 pass/0 fail，链路真实补跑；imp-003-RG-007-acceptance.log |

### 7.3 RG-001~007 退出码与计数

| 回归ID | 命令 | EXIT | 计数 | 日志 |
|---|---|---|---|---|
| RG-001 | npm run test:unit | 0 | # tests 119 / # pass 119 / # fail 0；35 个单元文件 | tests/reports/imp-003-RG-001-acceptance.log |
| RG-002 | npm run test:contract | 0 | # tests 8 / # pass 8 / # fail 0 | tests/reports/imp-003-RG-002-acceptance.log |
| RG-003 | npm run test:integration | 0 | # tests 31 / # pass 31 / # fail 0 | tests/reports/imp-003-RG-003-acceptance.log |
| RG-004 | npm run test:ui | 0 | 29 PASS / 0 FAIL / 0 WARN，综合 100 | tests/reports/imp-003-RG-004-acceptance.log |
| RG-005 | npm run typecheck | 0 | error TS 0 | tests/reports/imp-003-RG-005-acceptance.log |
| RG-006 | npm run build | 0 | tsc+bundle+build:web 成功；三产物齐备 | tests/reports/imp-003-RG-006-acceptance.log |
| RG-007 | npm test | 0 | # tests 158 / # pass 158 / # fail 0 | tests/reports/imp-003-RG-007-acceptance.log |

### 7.4 AC-SEC-003 fnpack 口令门非削弱——B6 独立门判定专节

**关注点（任务明示）**：A 自陈空哈希/正确口令越过口令门后在 `requireAppCenterScope` 因无 T5 scope 返回 401（post-gate，非 FORBIDDEN）。B6 须确认测试以可区分的错误码/阶段/顺序证明“门已放行”，而非把“任意非 403”误当通过；若正确口令路径未真正越过 `verifyPwd` 则判失败。

**源码顺序独立核对**：`src/server.ts:256-259` 路由先 `verifyCsrf`+`requireAdmin`，再调 `applyFnpackInstall(..., adminPasswordOk)`；`src/domain/fnpack-sources.ts:445` 先校验 `confirm=APPLY`，`:446` 调 `assertAdminPassword`（`:434-439`：空哈希直接 return；非空经 `verifyPwd(input)`/`verifyPassword(input,stored).ok`，失败抛 `FNBOX_FORBIDDEN`“管理员确认口令不正确”），**之后** `:447` 才 `previewFnpackInstall`；`previewFnpackInstall:411`→`findFnpackApp:393`→`requireAppCenterScope:379-383`（无 T5 会话抛 401 `FNBOX_UNAUTHORIZED`“尚未完成 T5 授权”，有会话缺 scope 抛 503 `FNBOX_CAPABILITY`）。即口令门拒绝码（403 FORBIDDEN）与门后 T5 阶段码（401/503）在代码上明确可分，且门位于 preview/download 之前。

**集成用例精确过滤**：`node --test --test-name-pattern="IMP-003 AC-SEC-003" tests/integration.test.mjs` EXIT=0、1/1 pass（用例名含 `IMP-003` 前缀，避开 `tests/integration.test.mjs:518` 的 IMP-002 同名旧用例“错误 CSRF 403（AC-SEC-003）”）。用例控制台实测：`空哈希=401/FNBOX_UNAUTHORIZED；缺口令=403；错口令=403；正确口令=401/FNBOX_UNAUTHORIZED；fpk 前后=0/0`。

**B6 独立探针（隔离 tmp 数据目录 + freshly built server，脚本 /tmp/fnbox-b6-probe.mjs，日志 tests/reports/imp-003-B6-probe.log，PROBE_EXIT=0，六态全 PASS）**：

| 状态 | 请求 | 实测 | 判定 |
|---|---|---|---|
| S0 | 无网关注入头/无 cookie | 401 FNBOX_UNAUTHORIZED“缺少可信身份” | 身份层先于口令门 |
| S1 | 播种 legacy SHA-256 后缺口令 | 403 FNBOX_FORBIDDEN“管理员确认口令不正确”，ok=false | 口令门拒绝 |
| S2 | 播种后错误口令 | 403 FNBOX_FORBIDDEN，ok=false | 口令门拒绝 |
| S3 | 播种后正确口令 | 401 FNBOX_UNAUTHORIZED“尚未完成 T5 授权” | 到达门后 requireAppCenterScope，正向证明已越过 verifyPwd（非门内失败） |
| S4 | 删除哈希（空哈希）+任意口令 | 401 FNBOX_UNAUTHORIZED（门后 T5） | 因子默认关闭，门放行 |
| S5 | 正确口令但缺 X-Fnbox-Csrf | 403 FNBOX_FORBIDDEN“CSRF 校验失败” | CSRF 未被口令门绕过 |
| S6 | 非管理员 x-trim-isadmin=0 | 403 FNBOX_FORBIDDEN | requireAdmin 先于口令门 |
| 副作用 | 全部请求后扫描 tmp/var | 0 个 .fpk | 门拒绝/门后失败均无下载安装副作用 |

**判定**：AC-SEC-003 **通过**。缺/错口令在口令门返回 403 `FNBOX_FORBIDDEN`；空哈希默认关闭与正确口令均越过口令门，且正确口令以**门后专属的 401 T5 错误**（区别于门内 403）正向证明 `verifyPwd` 返回真；门源码零 diff（AC-002），未被削弱，无新增绕过/弱口令/无审计恢复路径。补充说明（非失败项）：集成用例对“正确口令”仅做“非 403/FORBIDDEN”的负向断言，未在测试内硬断言门后 401 码；B6 已用独立探针补齐阶段/顺序的正向证据，且门拒绝码在本路径唯一为 FORBIDDEN、错/缺口令对照成立，故不构成“任意非 403 误当通过”。建议后续若增强该用例，可把正确口令路径断言为门后 `FNBOX_UNAUTHORIZED`/`FNBOX_CAPABILITY` 或 mock 有效 T5 scope+登记源以覆盖完整 preview（属测试增强，不影响本轮验收结论）。

### 7.5 AC-SEC-004 静态执行图独立判定与变异说明

- 过滤运行 `node --test --test-name-pattern=AC-SEC-004 tests/unit/red-action-consistency.test.mjs` EXIT=0、2/2 pass（主执行图用例 + 提取器“调用表达式 vs 引用传参”变异负样本用例）。
- B6 独立 Read 登记源码片段并核对结论属实：`plans.ts:204-207`（红级仅 confirm，形参 :192 与导入 :8 不消费）；`server.ts:183-193` native/action（:189 仅 confirm，不读 body.adminPassword）；`media-library.ts:1014-1022`（input 类型无 adminPassword，:1021 仅 confirm）；`databases.ts:200-211`（:209-210 写操作仅 confirm）；`server.ts:650-657` compose 保存、`:659-667` 升级、`:712-716` sites/install 均仅 confirm；透传白名单 `server.ts:744-762`→`sites.ts:476`（`_adminPasswordOk` 形参函数体零调用）、`server.ts:797-809`→`certs.ts:86-102`（仅 :100 透传 payload、:101 引用传参转发 siteAction，本域零调用）、`server.ts:267-274`→`appstore.ts:317-380`（requireRed 仅 confirm，appAction/installGithub/installUploaded 函数体零 verifyPwd 调用）；唯一活门反向锚点 `fnpack-sources.ts:437` 保留 `verifyPwd(input)`/`verifyPassword(input,stored).ok`。白名单理由（路由层已 verifyCsrf+requireAdmin、字段/回调仅透传、下游函数体不消费）成立。
- 变异抽查：实施代理 A 已在 `tests/reports/imp-003-AC-SEC-004-mutation-selfcheck.log` 记录 sites.ts 插桩 EXIT=1 并报 `siteAction` 漂移位置、还原后 EXIT=0。B6 本轮因 wall-clock 预算未再重复 live 插桩，但独立运行了测试内置的提取器变异负样本用例（注入 `cb(a)` 必检出、引用传参 `cb,` 不误报），并在变异前备份 `src/domain/sites.ts` 至 /tmp、**未实际写入变异**，验收结束 `git diff --name-only -- src/` 为空，源码无残留改动。

### 7.6 失败 / 阻塞明细

无。14 行全部“通过”，RG-001~007 全部 EXIT=0 且计数达标；无阻塞项、无验收标准变更、无新增依赖、无公共接口/数据迁移变更。

### 7.7 最终总结论

**IMP-003 第 6 步独立验收：14/14 通过（AC-001、AC-002、AC-003、AC-SEC-001~004、RG-001~007），RG 七项全绿（119/119、8/8、31/31、29 PASS、typecheck 0、build 0、npm test 158/158）。** 方案②（文档/前端占位/零依赖一致性测试对齐真实口令模型）范围最小、src 运行时零 diff、fnpack 安装口令门经独立探针证明未削弱，未发现新增绕过、弱口令或无审计恢复路径。B6 未 git add/commit/push；ACCEPTANCE.md 第 9/10 列与本第 7 节为 B6 唯一写入的验收产物（`tests/reports/imp-003-*-acceptance.log` 与探针日志为任务要求的证据留盘，被 gitignore）。是否提交/闭环由 OrganizerAgent 与用户决定。
