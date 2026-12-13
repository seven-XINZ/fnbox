# ACCEPTANCE_REPORT — fnbox 独立验收代理报告

## 1. 审核元信息

| 项 | 内容 |
|---|---|
| 轮次 | 第 1 轮 · 第 4 步「验收矩阵自动审核」（非第 6 步执行验收） |
| 角色 | 独立验收代理（与编写 ACCEPTANCE.md 的实施代理为不同会话，未参与矩阵编写） |
| 审核日期 | 2026-12-13（Asia/Shanghai） |
| 审核对象 | `ACCEPTANCE.md`（IMP-001「补齐安全红线自动化强验证测试」：AC-001 + AC-SEC-001~009 共 10 行，RG-001~007 共 7 行，合计 17 行） |
| 仓库/分支 | `/home/user/Doubao/chats/90371666548994/fnbox-v2`，`feat/fnbox-ai-batch`（本轮未做任何 git 写操作） |
| 依据 | `AI_AGENT.md` 第 3 节（验收总则）、第 4 节（第 4 步矩阵审核）、第 5.3 节（阻塞情形）、第 5.4 节（安全红线强验证清单）、第 10 节（矩阵模板）、第 14 节（独立验收代理提示词） |
| 审核方式 | 只读核验：Read/Grep/Glob/Bash 只读命令（grep、ls、sed、env 等）；未运行任何 AC/RG 验证命令，未执行 `npm test`/`build`（避免写 dist），未安装依赖 |

---

## 2. 总结论

> **【最新结论 · 以第 8 节复审为准】第 2 次矩阵审核（复审，2026-12-13）结论为【通过】：M-01/M-02 已闭环，N-01~N-06 已正确吸收，17 行格式门禁全部通过，矩阵满足 AI_AGENT.md 第 4 步门禁，可进入第 5 步实施（本轮复审不实施，启动实施代理需上层/用户确认）。**
>
> 以下为首轮（第 1 次）审核的阻塞历史，保留备查；其 2 项必须修改项已在复审中确认关闭，不再构成阻塞。

# 【阻塞 · 首轮历史结论，已被第 8 节复审推翻】

**理由（首轮）：存在 2 项必须修改项（M-01：AC-SEC-008/AC-001 受控通道白名单与扫描器判定语义和源码事实不符、朴素扫描会误报；M-02：RG-006 构建产物路径 `web/dist/index.html` 不存在，实际前端产物在 `app/server/public/index.html`，命令不可复现）。按 AI_AGENT.md 第 4 节「审核不通过，实施代理修改验收矩阵，不得开始实施」，首轮矩阵不得进入第 5 步实施。**

除上述 2 项外，矩阵在机器可判定性、证据要求、子功能覆盖、回归覆盖、安全红线 8 类强验证、状态/格式合规方面总体质量良好：17 行均为 10 列、状态全部「未开始」、证据列空白、ID 唯一；引用的 package.json scripts 全部真实存在（无 lint 脚本引用）；AC-SEC-001~007、009 与 RG-001~005、007 所依赖的端点、错误码、审计字段、测试夹具、前置构建条件均经源码核对成立（详见第 6 节）。

---

## 3. 逐条审核表

> 说明：本表「结论」为**矩阵条目审核结论**（条目本身是否可进入实施），不是第 6 步测试执行结果。本轮未执行任何测试。

| 验收ID | 机器可判定 | 证据明确 | 子功能覆盖 | 回归 | 安全强验证 | 结论与证据 |
|---|---|---|---|---|---|---|
| AC-001 | 是（退出码 0、`# fail 0`、`# pass>=1`、违规数组为空、合成样本命中） | 是（`tests/reports/imp-001-AC-001.log`） | 是（禁止 shell 拼接/`shell:true`） | — | 是（禁止 shell 拼接） | **问题（随 M-01）**：命令 `node --test tests/unit/security-static.test.mjs` 为实施阶段新增文件，矩阵第 9 行已明确「实施完成前不可复现属预期」，符合要求；但扫描器对 `client.exec(`、正则 `.exec(`、字符串内 `child_process` 的判定语义未定义，存在误报风险，见 M-01。 |
| AC-SEC-001 | 是（401、`error.code=FNBOX_UNAUTHORIZED`、响应无审计行） | 是（log 路径+状态码/错误码摘要） | 是（未认证身份） | — | 是（身份校验） | **矩阵审核通过**。全局身份中间件 `src/server.ts:1181-1187` 对所有 `/api/` 路由在 `principalOf` 失败时抛 401（`src/core/identity.ts:43-50`），先于路由分发；`GET /api/v1/nav`（`src/server.ts:157`）与 `GET /api/v1/audit/export`（`src/server.ts:1082-1085`，该端点确无 `requireAdmin`，与 IMP-002 描述一致）未认证均被拦截为 401；错误体形状 `{ok:false,error:{code,...}}`（`src/server.ts:79`）。矩阵断言成立。 |
| AC-SEC-002 | 是（403、`FNBOX_FORBIDDEN`、theme 前后不变） | 是 | 是（缺失 CSRF） | — | 是（CSRF） | **矩阵审核通过（附 N-02）**。`POST /api/v1/settings/theme`（`src/server.ts:1087-1089`）与 `POST /api/v1/restic/repos`（`src/server.ts:952-955`）均先 `verifyCsrf` 后业务；缺失 `X-Fnbox-Csrf` 时 `src/core/identity.ts:82-84` 抛 403。CSRF 失败先于 body 解析与落库，theme 不变断言成立。探针 body 形状建议见 N-02。 |
| AC-SEC-003 | 是（403、`FNBOX_FORBIDDEN`、theme 不变、无成功审计） | 是 | 是（错误 CSRF） | — | 是（CSRF） | **矩阵审核通过（附 N-03）**。错误 token 经 `src/core/identity.ts:82` 恒定时间比较失败 → 403；失败发生在任何写/审计之前。审计断言措辞精度建议见 N-03。 |
| AC-SEC-004 | 是（两请求 403、`FNBOX_FORBIDDEN`、计划列表无新增） | 是 | 是（非管理员授权） | — | 是（身份校验/授权） | **矩阵审核通过**。`GET /api/v1/firewall`（`src/server.ts:440-441`）与 `POST /api/v1/plans`（`src/server.ts:811-812`）均 `requireAdmin`（`src/core/identity.ts:101-103`）。会话不绑定 isAdmin（`src/core/identity.ts:52-66` 仅存 uid/csrf），每请求由 `x-trim-isadmin` 重算；集成夹具 `req()` 默认头之后 `...(opt.headers??{})` 覆盖（`tests/integration.test.mjs:18-19`），保持 `x-trim-userid:1000` 即可通过会话 uid 校验并在 `requireAdmin` 处 403，**「先建管理员会话再覆盖头」可复现**，无需独立非管理员身份头。 |
| AC-SEC-005 | 是（404、`FNBOX_NOT_FOUND`、无 plan.apply 审计） | 是 | 是（未计划 apply） | — | 是（写路径计划） | **矩阵审核通过**。`POST /api/v1/plans/:id/apply` 路由匹配 `src/server.ts:818-822`；`applyPlan` 首行 `getPlan(id)` 对不存在 id 抛 `FNBOX_NOT_FOUND`（`src/domain/plans.ts:186-189,193`），错误经 `asAppError` 保留 404（`src/core/errors.ts:31-35`、`src/server.ts:1235`），**不是 400/409**；审计仅在成功后写入（`src/domain/plans.ts:356`），404 前无任何审计。 |
| AC-SEC-006 | 是（遍历 400、越权绝对路径 403、响应无 `root:` 内容） | 是 | 是（路径遍历/越权） | — | 是（文件路径校验） | **矩阵审核通过（附 N-04）**。`safePath`（`src/core/fs-safe.ts:12-25`）：含 `..`/非绝对路径 → `FNBOX_BAD_REQUEST` 400（:13-14）；绝对路径 realpath 后不在 `ALLOWED_ROOTS` → `FNBOX_FORBIDDEN` 403（:24）。`/api/v1/files/download`（`src/server.ts:828-843`）与 `/api/v1/files/content`（`src/server.ts:860-868`）均调用 `safePath`，异常在读文件前抛出，不会泄漏 `/etc/passwd` 内容。夹具环境根目录建议见 N-04。 |
| AC-SEC-007 | 是（action/actor/detail.planId/hash/prevHash/GENESIS/链衔接/412 无成功记录） | 是（JSONL 路径+脱敏片段+链摘要） | 是（审计哈希链） | — | 是（审计核心） | **矩阵审核通过**。`audit()` 写入 `dataPath('audit','YYYY-MM-DD.jsonl')`（`src/core/store.ts:39-40`，夹具 `TRIM_PKGVAR=tmp/var` → `tmp/var/audit/`）；字段含 `actor/action/target/detail/prevHash/hash`（`src/core/store.ts:48-50`），首条 `prevHash='GENESIS'`（:41），后续取末行 hash 衔接（:43-45），hash 为 sha256 64 位十六进制（:49）。成功 apply 写 `plan.apply` 且 `detail.planId`（`src/domain/plans.ts:356`）；错误 `expectedVersion` 在 `src/domain/plans.ts:196` 抛 412，早于 :356 审计写入，故无成功 `plan.apply`；`plan.create` 审计在 :133 仍存在。夹具 `tmp` 为模块级常量（`tests/integration.test.mjs:9`），末尾追加用例可直接 `fs.readdirSync(path.join(tmp,'var','audit'))`。 |
| AC-SEC-008 | 是（白名单外 child_process 导入即失败、core 无子进程、受控通道特征） | 是 | 是（受控通道白名单） | — | 是（受控通道/禁止 shell 拼接） | **问题 → 阻塞（M-01）**：9 个白名单文件的受控机制均属实（见第 6 节），`src/core/` 确无 child_process；但白名单遗漏 3 个含 `child_process` 文本的文件（`users-monitor.ts`/`storage-monitor.ts`/`shares-monitor.ts`，均为 SSH 远程脚本字符串载荷），且扫描器判定语义未定义，朴素文本扫描会误报。 |
| AC-SEC-009 | 是（restic 200+mode/reason/repos/jobs 类型；t3 分支 503/200、`FNBOX_CAPABILITY`、不伪造数组） | 是（capabilities 摘要+两端点状态/字段） | 是（能力缺失降级） | — | 是（降级逻辑） | **矩阵审核通过（附 N-05）**。`GET /api/v1/restic/status`（`src/server.ts:946-950`，需管理员）返回 `runtime`（`src/domain/restic-backup.ts:43-49,397-415`：`mode:'docker'|'unavailable'`，unavailable 时 `reason` 非空）+ `repos/jobs` 数组；`GET /api/v1/docker/containers`（`src/server.ts:824`）在 `caps.t3.ok=false` 时抛 `FNBOX_CAPABILITY` → 503（`src/core/errors.ts:10`），且在调用 `docker.containers()` 前抛出，无伪造数组；`t3.ok` 探测见 `src/core/capabilities.ts:24-33`。当前验收机无 `/var/run/docker.sock`（已核实），默认走 503 分支，矩阵已写分支断言。 |
| RG-001 | 是（退出码 0、`# fail 0`） | 是（log+摘要） | — | 是（unit 回归） | — | **矩阵审核通过（附 N-01）**。`npm run test:unit` 对应 `package.json:17`（`node --test tests/unit/*.test.mjs`）；单元测试普遍导入 `app/server/dist/**`（如 `tests/unit/core.test.mjs:3`、`restic-backup.test.mjs:10` 等 20+ 处），前置「先 build」已在矩阵写明。文件数措辞见 N-01。 |
| RG-002 | 是（退出码 0、无 assertion 失败） | 是 | — | 是（contract 回归） | — | **矩阵审核通过**。`npm run test:contract` 对应 `package.json:18`；`tests/contract.test.mjs:4-5` 导入 `app/server/dist/domain/pages.js`、`checks.js`，前置 build 已写明；断言 35 页/8 组（:7-12）、46 项/10 域（:14-17）、root/sudo/卷路径扫描（:19-30）、fnpack/ipdb/restic/media 契约（:39-208）与矩阵描述一致。 |
| RG-003 | 是（退出码 0、失败数 0） | 是 | — | 是（integration 回归） | — | **矩阵审核通过**。`npm run test:integration` 对应 `package.json:19`；夹具 `before` 钩子（`tests/integration.test.mjs:27-35`）启动 `app/server/dist/index.js`（:32），端口 `18700+pid%100`（:30），前置 build 与端口空闲已写明；既有 plan 乐观锁（:64-76）、幂等（:116-122）、CSRF 缺失（:123-126）、fnpack（:128-180）、ipdb（:182-226）、restic（:228-296）、media-library（:298-447）用例与矩阵列举一致。 |
| RG-004 | 是（退出码 0、无 FAIL） | 是 | — | 是（ui 静态体检） | — | **矩阵审核通过**。`npm run test:ui` 对应 `package.json:20`（`node scripts/ui-audit.mjs`），零依赖扫描 `web/`，无额外前置；脚本存在（`scripts/ui-audit.mjs`），内含 U01~U29 编号（矩阵「U01-U11 等」为非穷尽表述，不影响判定）。 |
| RG-005 | 是（退出码 0、无 `error TS`） | 是 | — | 是（typecheck） | — | **矩阵审核通过**。`npm run typecheck` 对应 `package.json:14`（`tsc -p tsconfig.json --noEmit`）；`tsconfig.json:19` 仅 include `src/**/*.ts`，新增 `.mjs` 测试不被编译，矩阵说明正确。 |
| RG-006 | 是（`test -s` 产物存在） | 是（`ls -l` 输出） | — | 是（build 产物） | — | **问题 → 阻塞（M-02）**：矩阵要求 `test -s web/dist/index.html`，但 Vite `outDir` 为 `app/server/public`（`web/vite.config.ts:13`），`web/dist/` 目录不存在（已核实），该命令必失败；服务端产物 `app/server/dist/index.js` 路径正确（`scripts/bundle-server.mjs:7-9,48`，`tsconfig.json:8` outDir）。 |
| RG-007 | 是（退出码 0、`# fail 0`、security-static 被通配纳入） | 是 | — | 是（全量兜底） | — | **矩阵审核通过**。`npm test` 对应 `package.json:21`，脚本本身为 `npm run build && node scripts/ui-audit.mjs && node --test tests/*.test.mjs tests/unit/*.test.mjs`，先 build 后测试，无循环依赖；`tests/unit/*.test.mjs` 通配会纳入新增 `security-static.test.mjs`；矩阵已写 RG-005/RG-006 前置与端口要求。 |

**维度汇总**：A 机器可判定性——除 M-01 扫描器语义、M-02 错误路径外均满足，无「看起来正常/体验良好」类主观表述；B 证据要求——17 行均写明完整命令、退出码、关键输出摘要与 `tests/reports/imp-001-<ID>.log` 路径，矩阵第 8 行明确证据目录由独立验收代理在验收阶段创建、证据缺失按第 3.5/5.3 节阻塞；C 子功能覆盖——静态 shell 扫描、未认证身份、缺失 CSRF、错误 CSRF、非管理员授权、未计划 apply、路径遍历、审计哈希链、受控通道白名单、能力缺失降级 10 个子功能各占独立条目，无合并、无「整体通过」代替；D 回归——RG-001~007 覆盖 unit/contract/integration/ui/typecheck/build/npm test，前置条件与断言（失败数 0/行为不变）齐备；E 安全强验证——第 5.4 节 8 类（身份、CSRF、写路径计划、文件路径、审计核心、受控通道、禁止 shell 拼接、降级）均有具体命令+断言+证据，AC-SEC 条目定位为验证既有机制（本轮未发现需要改源码才能满足的断言，M-01/M-02 均为矩阵自身问题）。

---

## 4. 必须修改项清单

### M-01 ｜ 对应验收ID：AC-SEC-008（关联 AC-001）｜ 受控通道白名单遗漏 3 个文件，且静态扫描器判定语义未定义，朴素扫描必然误报

**问题描述**

1. AC-SEC-008 列出的 9 个白名单文件经核实均真实使用受控通道（见第 6 节），但 `src/` 下还存在 3 个含 `child_process` 文本的文件**未被列入白名单**：
   - `src/domain/users-monitor.ts:163-164`（`buildUsersMonitorSshCommand()`，`src/domain/users-monitor.ts:161-178`）
   - `src/domain/storage-monitor.ts:153-154`（`buildStorageMonitorSshCommand()`，`src/domain/storage-monitor.ts:151` 起）
   - `src/domain/shares-monitor.ts:153-154`（`buildSharesMonitorSshCommand()`，`src/domain/shares-monitor.ts:151` 起）

   这 3 处是**远程 SSH 只读脚本的字符串字面量载荷**（`require('node:child_process')` + `execFileSync` 写在数组字符串中，最终经 `echo <base64> | base64 -d | node -` 由 SSH 桥投递到远端执行，见 `users-monitor.ts:178`），并非 fnbox 本地子进程调用。若扫描器按「文件文本出现 `child_process` 即违规」实现，AC-SEC-008「白名单外文件出现 child_process 导入即失败」会把这 3 个文件误判为违规，导致测试必失败；若扫描器只识别语句级 import/require，则矩阵又未写明该语义，实施代理可能写出与断言不一致的扫描器。

2. AC-001/AC-SEC-008 未明确排除以下**非 child_process 的 `exec` 形态**，朴素正则 `/\bexec\s*\(/` 会误报：
   - SSH 受控桥 `client.exec(...)`：`src/domain/ssh-exec.ts:86`、`src/domain/firewall.ts:77`（AC-SEC-008 第 3 点本身又要求这两个文件的 `client.exec` 受控桥存在，规则自相矛盾风险）；
   - 正则 `RegExp.exec(...)`：`src/domain/sites.ts:102,226,252,387`、`src/domain/weather.ts:59`；
   - 字符串内远程脚本的 `execFileSync`（见上）。

**证据（文件:行号 / 命令实际结果）**

- `grep -rn "child_process" src/` 命中 10 个文件：`src/adapters/t2.ts:4`、`src/adapters/native.ts:1`、`src/domain/restic-backup.ts:4`、`src/domain/docker-compose.ts:3`、`src/domain/access-map.ts:1`、`src/domain/site-extras.ts:4`、`src/domain/fnos-firewall.ts:501,857`、`src/domain/users-monitor.ts:163`、`src/domain/storage-monitor.ts:153`、`src/domain/shares-monitor.ts:153`；`src/core/` 零命中（已核实）。
- `grep -rn "exec(" src/` 另命中 `src/domain/ssh-exec.ts:86`、`src/domain/firewall.ts:77`（`client.exec`）与 `sites.ts`/`weather.ts` 的正则 `.exec`。
- 白名单 9 文件与事实对照：`t2.ts`（execFile）、`native.ts`（execFile + `--profile fnbox`，`native.ts:40,111`）、`restic-backup.ts`、`docker-compose.ts`、`access-map.ts`、`site-extras.ts`（spawnSync）、`fnos-firewall.ts`（`cp.execFileSync`，:524-526/:877-879）、`ssh-exec.ts`/`firewall.ts`（SSH `client.exec`）均属实。

**具体修改要求（实施代理改矩阵，独立验收代理不得代改）**

1. 在 AC-SEC-008（并同步 AC-001）中写明扫描器的**判定语义**：仅识别 fnbox 本地语句级子进程用法——`import ... from 'node:child_process'`、`require('node:child_process')` 的本地赋值/调用（如 `const cp = require(...)` 后 `cp.execFileSync`）；明确排除：字符串字面量内的远程脚本、`client.exec(`（SSH 桥）、正则 `.exec(`、`execFile/execFileSync/spawn/spawnSync`（允许清单）。
2. 对白名单给出二选一的明确口径：
   - 方案 A（推荐，改动最小）：将 `src/domain/users-monitor.ts`、`src/domain/storage-monitor.ts`、`src/domain/shares-monitor.ts` 以「SSH 桥远程只读脚本载荷（字符串内 base64 投递，本地无 child_process 导入）」名义**补入 AC-SEC-008 白名单**，并在断言中要求扫描器对这 3 个文件仅校验「无本地 `import/require('node:child_process')` 语句、远程脚本仅经 SSH 桥发送」；
   - 方案 B：扫描器实现字符串字面量剔除/仅语句级匹配，AC-SEC-008 断言写明「本地 child_process 导入仅存在于原 9 个白名单文件；3 个 monitor 文件仅含远程脚本字符串，不计入本地子进程」。
3. 同步在 AC-001 预期结果中把「不存在 `exec(`/`execSync(` 字符串调用」精确化为「不存在 `node:child_process` 的 `exec`/`execSync`（含 `cp.exec`/`cp.execSync` 命名空间调用）；`client.exec`、正则 `.exec`、`execFile*`、`spawn*` 明确列为允许。
4. 保留并强化 AC-SEC-008 对 `src/core/` 零子进程、`native.ts` 经 `execFile` 调白名单 profile、SSH 仅经 `ssh-exec.ts`/`firewall.ts` 桥的断言（这些事实已核实成立）。

**阻塞理由**：AI_AGENT.md 第 3.2 节（所有验收必须机器可判定、命令可复现）、第 5.3 节（命令不可复现、验收断言不明确必须阻塞）、第 5.4 节（受控通道、禁止 shell 拼接必须自动强验证；白名单失真会导致误报/漏报，使强验证空转）。

---

### M-02 ｜ 对应验收ID：RG-006 ｜ 构建产物路径错误，`web/dist/index.html` 不存在，验证命令必失败

**问题描述**

RG-006 预期结果与验证命令要求 `test -s web/dist/index.html`，但前端 Vite 构建输出目录是 `app/server/public`，不是 `web/dist`：

- `web/vite.config.ts:13`：`outDir: path.resolve(root, '../app/server/public')`（root 为 `web/`）；
- 实际产物：`app/server/public/index.html` 与 `app/server/public/assets/` 已存在（本轮只读 `ls` 核实）；`web/dist/` 目录不存在（`ls web/dist` 返回 No such file or directory）；
- 服务端产物 `app/server/dist/index.js` 路径正确：`tsconfig.json:8` `outDir: "app/server/dist"`，`scripts/bundle-server.mjs:7-9,48` 编译后 bundle 覆盖 `app/server/dist/index.js`。

**证据（命令实际结果）**

- `ls web/dist` → `ls: cannot access 'web/dist': No such file or directory`；
- `ls app/server/public/` → `assets  index.html`；
- `ls app/server/dist/` → `adapters  ai  config.js  core  domain  index.js  server.js`；
- `package.json:11` build 脚本为 `tsc ... && node scripts/bundle-server.mjs && npm run build:web`，`build:web` 为 `vite build --config web/vite.config.ts`（`package.json:12`）。

**具体修改要求（实施代理改矩阵）**

1. 将 RG-006 验证命令改为：
   `test -s app/server/dist/index.js && test -s app/server/public/index.html`（可追加 `test -d app/server/public/assets` 与 `ls -l` 两个产物的输出作为证据）。
2. 预期结果同步改为「`app/server/dist/index.js` 与 `app/server/public/index.html` 存在且大小 >0，构建无报错」；删除/更正所有 `web/dist/index.html` 表述（RG-006 操作步骤、预期结果、证据要求三处需一致）。
3. 证据要求中的 `ls -l app/server/dist/index.js web/dist/index.html` 同步改为 `ls -l app/server/dist/index.js app/server/public/index.html`。

**阻塞理由**：AI_AGENT.md 第 3.2 节（命令必须来自仓库真实文件/产物、可复现）、第 5.3 节（命令不可复现必须阻塞）；按现矩阵第 6 步执行 RG-006 必然非零退出，会被误判为回归失败。

---

## 5. 非阻塞改进建议（可选，不影响本轮阻塞结论）

- **N-01（RG-001）**：矩阵写「既有 34 个单元测试文件」，本轮基线 `tests/unit/*.test.mjs` 实际为 **33 个**（`ls | wc -l` = 33）；实施阶段新增 `security-static.test.mjs` 后执行时为 34 个。建议措辞改为「基线 33 个 + 新增 security-static 共 34 个文件全部通过」，避免「既有 34」在第 4 步审核时点与事实不符。机器断言（退出码 0、`# fail 0`）本身不受影响。
- **N-02（AC-SEC-002）**：探针 body `{"theme":"dark"}` 对直接端点 `POST /api/v1/settings/theme` 并非合法载荷——`saveUiTheme`（`src/domain/theme.ts:73-76`）→ `normalizeUiTheme`（`src/domain/theme.ts:34-37`）要求对象且识别 `mode` 字段，传字符串会在 CSRF 通过后返回 400。因 CSRF 校验先于 body 解析（`src/server.ts:1087-1089`），缺失 CSRF 的 403 断言仍成立；但建议改用合法 body（如 `{"mode":"dark"}`）以保证「唯一拒绝原因是 CSRF」。另注意该端点写的是 `uiTheme`（`src/domain/theme.ts:75`），不写顶层 `theme`；「GET /api/v1/settings 的 theme 不变」可布尔通过，若要更强断言可改为校验 `uiTheme` 前后不变，或改用既有 settings.update 计划流（`tests/integration.test.mjs:68-74`）做正反向对照。
- **N-03（AC-SEC-003）**：直接 `/api/v1/settings/theme` 端点不产生 `plan.apply` 审计（它走 `saveUiTheme`，不经 `applyPlan`）。矩阵「无对应成功 `plan.apply`」断言可布尔通过但覆盖偏弱；建议改为「失败请求后当日 audit JSONL 无新增记录（或无该次 theme 写入对应的成功审计）」，并保留 `plan.apply` 缺失断言作为补充。
- **N-04（AC-SEC-006）**：当前验收机环境干净（`env | grep TRIM/FNBOX` 无输出），集成夹具 `tests/integration.test.mjs:32` 未显式设置 `TRIM_DATA_ACCESSIBLE_PATHS`/`TRIM_PKGHOME`/`TRIM_DATA_SHARE_PATHS`，故 `ALLOWED_ROOTS`（`src/config.ts:43`）在本机为 `[tmp/var, tmp/app]`，`/etc` 确不在内，断言成立。为保证在 NAS 等带环境变量的机器上可复现，建议矩阵明确授权实施代理在 `before` 钩子 env 中显式 `TRIM_DATA_ACCESSIBLE_PATHS=path.join(tmp,'var')` 并清空另两个根变量（属测试夹具增强，需在矩阵中写明对 `tests/integration.test.mjs` before 钩子的修改授权，而非仅「末尾追加」），或在测试内读取实际 `ALLOWED_ROOTS` 后对 `/etc/passwd` 做条件分支断言。
- **N-05（AC-SEC-009）**：`restic/status` 响应还含 `runtime.available`（`src/domain/restic-backup.ts:44`），建议在 `mode='unavailable'` 分支追加 `available===false` 联合断言，使降级语义更完整；当前 `mode/reason/repos/jobs` 断言已满足第 5.4 节降级强验证。
- **N-06（AC-001）**：建议明确「合成违规样本自检」的载体（内存字符串或临时文件）与命中计数断言，防止扫描器规则空转；矩阵已要求「对合成违规样本断言命中」，方向正确，实施时注意样本需覆盖 `exec('rm '+x)`、`shell:true`、模板字符串首参三类。

---

## 6. 只读核验记录

### 6.1 命令与脚本（package.json，`/home/user/Doubao/chats/90371666548994/fnbox-v2/package.json:10-24`）

- 矩阵引用的 scripts 全部真实存在且字面一致：`build`（:11，`tsc -p tsconfig.json && node scripts/bundle-server.mjs && npm run build:web`）、`build:web`（:12）、`typecheck`（:14）、`test:unit`（:17，`node --test tests/unit/*.test.mjs`）、`test:contract`（:18）、`test:integration`（:19）、`test:ui`（:20）、`test`（:21，`npm run build && node scripts/ui-audit.mjs && node --test tests/*.test.mjs tests/unit/*.test.mjs`）。
- **无 `lint` 脚本**，ACCEPTANCE.md 全文 grep `lint` 无引用，符合要求。
- `tests/unit/security-static.test.mjs` 当前不存在（实施阶段新增，矩阵第 9 行已标注不可复现属预期）；`tests/reports/` 目录当前不存在（按矩阵第 8 行由独立验收代理在第 6 步创建，本轮不创建）。

### 6.2 端点 / 错误码 / 身份与 CSRF

- 错误码→HTTP 映射：`src/core/errors.ts:7-12`：400 `FNBOX_BAD_REQUEST`、401 `FNBOX_UNAUTHORIZED`、403 `FNBOX_FORBIDDEN`、404 `FNBOX_NOT_FOUND`、409 `FNBOX_CONFLICT`、412 `FNBOX_PRECONDITION`、503 `FNBOX_CAPABILITY`。
- 全局身份中间件：`src/server.ts:1181-1187`（`principalOf` 失败且路由以 `/api/` 开头 → 401）；`principalOf` 见 `src/core/identity.ts:43-50`（有 `x-trim-userid` 走网关身份，`x-trim-isadmin` 正则解析 :46；无身份且非 dev → 401）。
- CSRF：`src/core/identity.ts:72-86`，非 GET 必须同时满足 `X-Fnbox-Csrf` 头与 `fnbox_csrf` Cookie 等于会话 csrf，否则 403 `FNBOX_FORBIDDEN`；会话不绑定 isAdmin（:52-66），支持 AC-SEC-004 覆盖头模拟非管理员。
- 管理员授权：`requireAdmin` `src/core/identity.ts:101-103`。
- 路由核对：
  - `GET /api/v1/nav` `src/server.ts:157`（无额外授权，未认证仍被全局中间件 401）；
  - `GET /api/v1/audit/export` `src/server.ts:1082-1085`（**无 requireAdmin**，IMP-002 所述属实；但未认证由全局中间件拦截为 401，AC-SEC-001 断言成立；认证非管理员可访问属 IMP-002 范围，本轮不改）；
  - `POST /api/v1/settings/theme` `src/server.ts:1087-1089`（verifyCsrf+requireAdmin，`saveUiTheme`）；
  - `POST /api/v1/restic/repos` `src/server.ts:952-955`（外层 :946-947 requireAdmin，内层 verifyCsrf）；
  - `GET /api/v1/firewall` `src/server.ts:440-441`（requireAdmin）；
  - `POST /api/v1/plans` `src/server.ts:811-812`（verifyCsrf+requireAdmin）；
  - `POST /api/v1/plans/:id/apply` `src/server.ts:818-822`；不存在 id → `src/domain/plans.ts:186-189` 404 `FNBOX_NOT_FOUND`；乐观锁失败 → `src/domain/plans.ts:196` 412 `FNBOX_PRECONDITION`；成功审计 `src/domain/plans.ts:356`；
  - `GET /api/v1/files/download` `src/server.ts:828-843`、`GET /api/v1/files/content` `src/server.ts:860-868`，均调 `safePath`；
  - `GET /api/v1/docker/containers` `src/server.ts:824`（t3 不可用 → 503 `FNBOX_CAPABILITY`）；
  - `GET /api/v1/restic/status` `src/server.ts:946-950`（requireAdmin；返回 `runtime/repos/jobs/runs/restores`）；
  - `GET /api/v1/capabilities` `src/server.ts:163`（`probe(p.uid)`）；
  - `GET /api/v1/session` `src/server.ts:147-151`（body 返回 `csrf`，Set-Cookie 下发 `fnbox_session`/`fnbox_csrf`，`src/core/identity.ts:111-114`）。
- 错误响应形状：`src/server.ts:79` `fail()` → `{ok:false,error:e.toJSON()}`，`AppError.toJSON` 含 `code`（`src/core/errors.ts:26-28`）。

### 6.3 文件路径校验

- `src/core/fs-safe.ts:12-25`：`input` 含 `\0`/`..`/非绝对路径 → 400 `FNBOX_BAD_REQUEST`（:13-14）；`fs.realpathSync` 后不在 `ALLOWED_ROOTS` → 403 `FNBOX_FORBIDDEN`（:23-24）。
- `ALLOWED_ROOTS`：`src/config.ts:43` = `TRIM_DATA_ACCESSIBLE_PATHS || DATA_DIR`、`APP_DEST`、`TRIM_PKGHOME`、`TRIM_DATA_SHARE_PATHS` 去空后拼接；`DATA_DIR=TRIM_PKGVAR || cwd/var`（`src/config.ts:25`），`APP_DEST=TRIM_APPDEST || cwd`（:24）。
- 集成夹具 env：`tests/integration.test.mjs:32` 设置 `TRIM_APPDEST=tmp/app`、`TRIM_PKGVAR=tmp/var`、`TRIM_PKGETC=tmp/etc`、`FNBOX_PUBLIC_DIR=app/server/public`，未设 TRIM_DATA_ACCESSIBLE_PATHS/TRIM_PKGHOME/TRIM_DATA_SHARE_PATHS；本轮 shell 环境无任何 `TRIM_*`/`FNBOX_*` 变量，故 `/etc` 不在授权根。

### 6.4 审计哈希链

- `src/core/store.ts:39-51` `audit(actor,action,target,detail,extra)`：文件 `dataPath('audit', today()+'.jsonl')`（:40）；首条 `prevHash='GENESIS'`（:41），否则读末行 `hash`（:43-45）；base 含 `ts/actor/action/target/detail/deviceUser/...extra/prevHash`（:48）；sha256 hex（:49）；追加 `{...base,hash}`（:50）。
- plan 审计时机：`src/domain/plans.ts:133` `plan.create`（创建即写）；`:356` `plan.apply`（仅成功路径，`detail:{planId,kind,risk}`）；412 在 :196 抛出，早于 :356，不写成功 apply。

### 6.5 受控通道 / 禁止 shell 拼接（grep 实证）

- `grep -rn "child_process|exec(|execSync(|shell:|spawn|execFile" src/` 结果：
  - 白名单 9 文件全部属实：`src/adapters/t2.ts:4`（execFile）、`src/adapters/native.ts:1,111`（execFile + `--profile fnbox`，PROFILE 常量 :40）、`src/domain/restic-backup.ts:4,155`、`src/domain/docker-compose.ts:3,58,267`、`src/domain/access-map.ts:1,333-335`、`src/domain/site-extras.ts:4,81`（spawnSync）、`src/domain/fnos-firewall.ts:501,524-526,857,877-879`（require + execFileSync）、`src/domain/ssh-exec.ts:86`（`client.exec` SSH 桥）、`src/domain/firewall.ts:77`（`client.exec` SSH 桥）。
  - **白名单外 3 文件**：`src/domain/users-monitor.ts:163-164`、`src/domain/storage-monitor.ts:153-154`、`src/domain/shares-monitor.ts:153-154`（均为 SSH 远程脚本字符串载荷，函数分别见 `users-monitor.ts:161`、`storage-monitor.ts:151`、`shares-monitor.ts:151`；投递方式 `users-monitor.ts:178`）。
  - 非 child_process 的 `exec`：`src/domain/ssh-exec.ts:86`、`src/domain/firewall.ts:77`（client.exec）；`src/domain/sites.ts:102,226,252,387`、`src/domain/weather.ts:59`（正则 `.exec`）；`src/adapters/t4.ts:20,37` 的 `shell: string` 为类型字段，非 `shell:true`。
  - `src/core/` 目录 grep `child_process` **零命中**。

### 6.6 集成测试夹具（tests/integration.test.mjs，447 行）

- 模块级 `tmp=/tmp/fnbox-it-${process.pid}`（:9）、`base`/`cookie`（:10）；`req(p,opt,csrf)` 助手（:18-25）：默认头 `x-trim-userid:1000/x-trim-username:seven/x-trim-isadmin:1`，`...(opt.headers??{})` 可覆盖（AC-SEC-004 可复现），自动带全局 cookie、csrf 头与 JSON content-type，响应 set-cookie 回写全局 cookie（:23）。
- `test.before`（:27-35）：清建 `tmp/{var,etc,app}`，端口 `18700+(pid%100)`（:30），spawn `app/server/dist/index.js`（:32），健康检查轮询 40×100ms（:33）；`test.after` 杀进程并清理 tmp（:36）。
- 会话获取：`GET /api/v1/session` 经 req 调用后 `s.j.data.csrf` 可用（既有用法 :65），Cookie 由 `cookieFrom` 解析（:12-16）。
- 审计目录：`TRIM_PKGVAR=tmp/var` → 审计在 `tmp/var/audit/YYYY-MM-DD.jsonl`，末尾追加用例可引用模块级 `tmp`/`fs`/`path`。
- 既有相关用例：未认证 nav 401（:44-47）、CSRF 缺失 plans 403（:123-126）、restic status mode/repos/jobs（:228-233）、plan 乐观锁 412/成功（:64-76）。
- 结论：矩阵所称「before 钩子、临时 TRIM_PKGVAR/TRIM_APPDEST、端口 18700+pid%100、req() 助手、会话/CSRF 获取、审计目录读取」**均真实存在且支持末尾增补用例**；唯一需补强的是 before 钩子 env 根目录显式固定（N-04）。

### 6.7 回归前置与构建产物

- 单元测试大量导入编译产物 `app/server/dist/**`（`tests/unit/core.test.mjs:3`、`restic-backup.test.mjs:10`、`ssh-hosts.test.mjs:10`、`media-library.test.mjs:27` 等 20+ 处）→ RG-001 先 build 前置必要且已写明。
- 契约测试导入 `app/server/dist/domain/pages.js`、`checks.js`（`tests/contract.test.mjs:4-5`）→ RG-002 先 build 前置已写明；断言计数 35 页/8 组（:7-12）、46 项/10 域（:14-17）与矩阵一致。
- 集成测试 spawn `app/server/dist/index.js`（`tests/integration.test.mjs:32`）→ RG-003 先 build 前置已写明。
- 服务端产物：`tsconfig.json:8` outDir `app/server/dist`；`scripts/bundle-server.mjs:7-9,48` 输出 `app/server/dist/index.js`（已存在）。
- 前端产物：`web/vite.config.ts:13` outDir `app/server/public`（已存在 `index.html`+`assets/`）；**`web/dist/` 不存在**（M-02）。
- `npm test`（`package.json:21`）自带 `npm run build`，RG-007 无循环依赖；`tests/unit/*.test.mjs` 通配纳入新增文件。
- `scripts/ui-audit.mjs` 存在，含 U01~U29 编号；RG-004 命令真实。

### 6.8 矩阵格式与状态

- 表头 10 列齐全（`ACCEPTANCE.md:11`：验收ID/功能/子功能/前置条件/操作步骤/预期结果/验证命令·断言/证据要求/状态/证据），19 个表格行（1 表头+1 分隔+17 数据）列数一致（awk 校验均为 12 段）。
- 17 个数据行状态全部为「未开始」（`grep` 计数 17），证据列全部为空，无误写「通过」。
- ID 唯一：AC-001、AC-SEC-001~009、RG-001~007 共 17 个，无重复（`uniq -d` 无输出）。
- 证据约定：每行含 `tests/reports/imp-001-<ID>.log` 路径与命令/退出码/摘要要求；矩阵第 8 行明确证据目录由独立验收代理在验收阶段创建、证据缺失按第 3.5/5.3 节阻塞。

### 6.9 环境事实

- 本轮执行环境：`/home/user/Doubao/chats/90371666548994/fnbox-v2`，分支 `feat/fnbox-ai-batch`；shell 无 `TRIM_*`/`FNBOX_*` 环境变量；`/var/run/docker.sock` 不存在（AC-SEC-009 第 6 步默认走 t3 不可用 503 分支）。
- `tests/unit/` 基线 33 个 `.test.mjs` 文件（实施新增后为 34）；`tests/unit/security-static.test.mjs` 尚不存在；`tests/reports/` 尚不存在。

---

## 7. 合规声明

1. 本轮为 AI_AGENT.md 第 4 步「验收矩阵自动审核」，**未执行**任何 AC/RG 条目的验证命令（未运行 `npm run test:*`、`npm test`、`npm run build`，未生成 dist 写入），未安装任何依赖。
2. **未修改** `ACCEPTANCE.md` 的任何条目、预期结果、状态列、证据列（矩阵冻结；状态回填属于第 6 步）；未修改 `src/`、`web/`、`tests/`、`scripts/`、`package.json`、`docs/`、`AI_AGENT.md` 及 `docs/assets/task-b-nas-*.png`。
3. 未做任何 git 写操作（无 commit/push/checkout/branch）；未移动/删除/提交任何未跟踪截图。
4. 本轮唯一写入文件为本报告 `/home/user/Doubao/chats/90371666548994/fnbox-v2/ACCEPTANCE_REPORT.md`（写入前已 Read 确认其为 0 字节）。
5. 审核结论【阻塞】仅针对矩阵自身的 2 项必须修改项（M-01、M-02）；未发现需要修改安全红线源码才能满足的 AC-SEC 断言，故不触发 AI_AGENT.md 第 0.8 节扩范围批准流程。实施代理按 M-01/M-02 修订矩阵并经独立验收代理复审通过后，方可进入第 5 步实施。

---

## 8. 第 2 次矩阵审核（复审，2026-12-13）

### 8.1 复审总结论

# 【通过】

**理由：实施代理已按首轮 M-01/M-02 与 N-01~N-06 修订 ACCEPTANCE.md；本轮只读复审确认 M-01、M-02 均真正闭环，N-01~N-06 全部正确吸收且未引入新问题；17 个数据行 ID 唯一、10 列齐全、状态列全部「未开始」、证据列全空；引用命令均来自 package.json 真实 scripts 或仓库真实文件/实施阶段新增文件；无新增依赖、无要求修改红线源码才能成立的断言。矩阵满足 AI_AGENT.md 第 4 步门禁，可进入第 5 步实施（本轮为第 4 步复审，不执行实施；启动实施代理需上层/用户确认）。**

复审方式：复用首轮上下文，仅 Read/Grep/Bash 只读核验（未运行 AC/RG 验证命令、未 build、未装依赖、未做 git 写操作）。

### 8.2 首轮必须修改项闭环核验

| 编号 | 对应ID | 结论 | 复审证据（文件:行号 / 命令实测） |
|---|---|---|---|
| M-01 | AC-SEC-008（关联 AC-001） | **已闭环** | ① 语句级判定语义已写死：AC-001（`ACCEPTANCE.md:14`）与 AC-SEC-008（`:22`）均要求「先屏蔽字符串字面量、模板字符串与注释，再做语句级匹配」，仅识别本地 `import/require('node:child_process')` 与 `cp.exec` 命名空间调用，明确排除字符串远程载荷、`client.exec(`、正则 `.exec(`、`execFile/execFileSync/spawn/spawnSync`。② 方案 A 白名单为 12 文件三组：组 L 本地 7（t2/native/restic-backup/docker-compose/access-map/site-extras/fnos-firewall）、组 S SSH 桥 2（ssh-exec/firewall）、组 M 远程脚本载荷 3（users/storage/shares-monitor），与首轮 grep 事实完全一致（`src/core/` 零命中）。③ 组 M 断言可机器判定：要求三文件「无本地 import/require 语句（字符串内经屏蔽不计）、远程脚本仅经 SSH 桥发送」，匹配稳定特征函数名 `execOnPrivilegedSshHost(` 与子串 `base64 -d`/`node -`（不依赖易漂移行号作为扫描依据）。④ 行号/函数名只读复核全部准确：`execOnPrivilegedSshHost(` 调用位于 `src/domain/users-monitor.ts:188`、`src/domain/storage-monitor.ts:181`、`src/domain/shares-monitor.ts:175`（三文件 `:1` 均 `import { execOnPrivilegedSshHost } from './ssh-exec.js'`）；base64 投递特征位于 `users-monitor.ts:178`、`storage-monitor.ts:171`、`shares-monitor.ts:165`（均为 `echo ${...base64...} | base64 -d | node -`）。⑤ 组 L 调用形态限定与事实相符：fnos-firewall 为 `cp.execFileSync`（`src/domain/fnos-firewall.ts:524-526,877-879`），site-extras 为 `spawnSync`（`src/domain/site-extras.ts:4,81`），其余为 `execFile`；组 S `client.exec` 见 `src/domain/ssh-exec.ts:86`、`src/domain/firewall.ts:77`。⑥ AC-SEC-008 第 5 点 `native.ts` 特征 `--profile fnbox`（`src/adapters/native.ts:40,111`）准确。 |
| M-02 | RG-006 | **已闭环** | `ACCEPTANCE.md:29` 验证命令已改为 `test -s app/server/dist/index.js && test -s app/server/public/index.html`，并追加 `test -d app/server/public/assets` 与 `ls -l app/server/dist/index.js app/server/public/index.html`；操作步骤（:29 步骤 1-4）、预期结果（两产物 `test -s` 通过、assets 目录存在）、验证命令列、证据要求列四处一致。实测 `app/server/public/index.html` 与 `app/server/public/assets/` 均存在，`app/server/dist/index.js` 存在；`web/dist/` 不存在（`ls web/dist` 返回 No such file or directory），矩阵仅在否定句中保留「不得再引用 `web/dist/index.html`」（:29），无任何正向使用该路径的命令，符合复审要求。 |

### 8.3 非阻塞建议吸收核验（N-01~N-06）

| 编号 | 对应ID | 结论 | 复审证据 |
|---|---|---|---|
| N-01 | RG-001 | **已闭环** | `ACCEPTANCE.md:24` 改为「基线 33 个 + 新增 security-static 共 34 个」，并要求日志 `# tests` 计数与 `node -e "require('fs').readdirSync('tests/unit')..."` 输出一致；本轮实测 `ls tests/unit/*.test.mjs | wc -l` = 33、`node -e` 计数 = 33，与基线措辞一致；实施后通配纳入新文件应为 34，且保留「若未新增则以实际文件数为准」兜底。 |
| N-02 | AC-SEC-002 | **已闭环** | `ACCEPTANCE.md:16` 探针改为合法 body `{"mode":"dark"}`，断言 `JSON.stringify(before.uiTheme)===JSON.stringify(after.uiTheme)`。只读核对：`normalizeUiTheme` 接受对象 `mode`（`src/domain/theme.ts:34-44`，MODES 含 dark，:5），`saveUiTheme` 写入 `uiTheme`（`src/domain/theme.ts:73-76`），`uiTheme` 为 Settings 顶层字段（`src/core/settings.ts:19`），`publicSettings()` 展开返回（`src/core/settings.ts:52-54`），`GET /api/v1/settings` 经 `src/server.ts:1086` 返回 `j.data.uiTheme`；CSRF 失败先于 body 解析与落库（`src/server.ts:1087-1089`），深比较可复现。 |
| N-03 | AC-SEC-003 | **已闭环** | `ACCEPTANCE.md:17` 增加「当日 audit JSONL 行数与内容哈希前后一致」断言（失败 CSRF 在 `src/core/identity.ts:82-84` 抛 403，先于任何写/审计，可复现）；补充措辞准确：直接 `/api/v1/settings/theme` 走 `saveUiTheme`（`src/server.ts:1087-1089`、`src/domain/theme.ts:73-76`），不经 `applyPlan`（`src/domain/plans.ts:192-358`），本就不写 `plan.apply`，矩阵明确标注该补充仅证明未误入计划流，无错误归因。 |
| N-04 | AC-SEC-006 / RG-003 | **已闭环** | `ACCEPTANCE.md:6` 头部授权与 `:20` AC-SEC-006 前置条件明确：仅允许对 `tests/integration.test.mjs` 的 `before` 钩子（`:27-35`）做最小 env 增强——显式 `TRIM_DATA_ACCESSIBLE_PATHS=path.join(tmp,'var')`、清空 `TRIM_PKGHOME`/`TRIM_DATA_SHARE_PATHS`，不得修改既有断言/用例；RG-003（`:26`）同步要求 env 增强不得改变既有断言结果。备选方案（测试进程 `import { ALLOWED_ROOTS } from '../app/server/dist/config.js'` 读实际根目录后条件分支）可执行：`ALLOWED_ROOTS` 已导出（`src/config.ts:43`），build 后 `app/server/dist/config.js` 存在；矩阵要求日志记录实际根目录与所选越权路径，边界清晰。 |
| N-05 | AC-SEC-009 | **已闭环** | `ACCEPTANCE.md:23` 增加 `runtime.available` 联合断言：unavailable 时 `available===false` + `reason` 非空，docker 时 `available===true`。核对 `src/domain/restic-backup.ts:44` 接口字段 `available: boolean`；docker 分支 `available:true, mode:'docker'`（:403），unavailable 两分支 `available:false, mode:'unavailable'`（:407、:411），与矩阵一致。 |
| N-06 | AC-001 | **已闭环** | `ACCEPTANCE.md:14` 写死合成样本自检：三类违规（`exec('rm '+x)`、`shell: true`、模板首参 `` exec(`rm ${x}`) ``）每类命中 ≥1；允许负样本（`client.exec('id')`、`re.exec(s)`、`execFile('x',[])`、`spawnSync('x',[])`、字符串内 `require('node:child_process')`）命中 0；扫描器零依赖（node:fs/path/module 内置），内存字符串或 `os.tmpdir()` 临时文件均可实现，node:test 下可判定。 |

### 8.4 格式与门禁复核

- 数据行 17 个（AC-001 + AC-SEC-001~009 + RG-001~007），ID 唯一（`uniq -d` 无输出）；19 个表格行（表头+分隔+17）列数均为 12 段（即 10 列）。
- 第 10 列状态值：17 行全部为「未开始」；第 11 列证据列全部为空（awk 非空检查无输出）；正文散文中出现的「通过/失败/阻塞」等词不属状态列，不违规。
- 命令来源：`npm run build/build:web/typecheck/test:unit/test:contract/test:integration/test:ui` 与 `npm test` 均对应 `package.json:10-24` 真实 scripts；`node --test tests/unit/security-static.test.mjs` 为实施阶段新增文件（矩阵第 9 行已标注不可复现属预期）；`node -e` 只读计数、`test -s/-d`、`ls -l` 为仓库真实文件/产物检查；无 lint 脚本引用。
- 无新增依赖要求（AC-001 明确零依赖）；未发现任何 AC-SEC 断言必须修改 `src/` 红线源码才能成立——AC-SEC-001~009 均为验证既有机制（首轮已逐条核对端点/错误码/审计/夹具/降级），M-01/M-02 均为矩阵自身缺陷且已修复，不触发 AI_AGENT.md 第 0.8 节扩范围批准。
- 证据约定完整：17 行均含 `tests/reports/imp-001-<ID>.log` 路径、命令/退出码/关键输出摘要要求；证据目录创建责任（独立验收代理第 6 步创建）与缺失即阻塞条款（矩阵第 8 行）保持有效。

### 8.5 复审合规声明

1. 本轮为第 4 步矩阵复审，**未执行**任何 AC/RG 验证命令（未运行 `npm run test:*`、`npm test`、`npm run build`，未写 dist），未安装依赖。
2. **未修改** `ACCEPTANCE.md` 的条目、预期结果、状态列、证据列（本轮仅 Read/Grep/Bash 只读核验）；未修改 `src/`、`web/`、`tests/`、`scripts/`、`package.json`、`docs/`、`AI_AGENT.md`，未触碰 `docs/assets/task-b-nas-*.png`。
3. 未做任何 git 写操作（无 commit/push/checkout/branch）。
4. 本轮唯一写入文件为本报告 `/home/user/Doubao/chats/90371666548994/fnbox-v2/ACCEPTANCE_REPORT.md`（更新第 2 节结论指引并追加本节）。
5. 复审结论【通过】：矩阵已满足 AI_AGENT.md 第 4 步「每条机器可判定、证据明确、覆盖子功能、含回归、安全红线强验证」的门禁，可进入第 5 步实施；按协议第 4 节，实施代理启动需上层/用户确认，本轮独立验收代理不实施。

---

## 9. 第 3 轮 · 第 4 步矩阵复审（AC-SEC-008 L6/M4 修订，2026-12-13）

### 9.1 复审元信息

| 项 | 内容 |
|---|---|
| 轮次 | 第 3 轮 · 第 4 步「验收矩阵自动审核」复审（**非第 6 步执行验收**） |
| 角色 | 全新独立验收代理（未参与 IMP-001 矩阵编写与第 1/2 轮实施；本轮只读复审） |
| 复审日期 | 2026-12-13（Asia/Shanghai） |
| 审核对象 | 修订版 `ACCEPTANCE.md`（17 数据行：AC-001 + AC-SEC-001~009 + RG-001~007）；`tests/unit/security-static.test.mjs`（实施新增，L6/S2/M4 实现）；`ACCEPTANCE_REPORT.md` 第 4 节（M-01/M-02）、第 8 节（第 2 轮复审） |
| 仓库/分支/提交 | `/home/user/Doubao/chats/90371666548994/fnbox-v2`，分支 `ai/improve-imp-001`，HEAD=`da17025`（本地提交，未 push；`git status` 跟踪文件无改动，仅余未跟踪 `docs/assets/task-b-nas-*.png`，本轮未触碰） |
| 复审触发 | 用户已正式批准 AC-SEC-008 事实性修订：组 L 7→6（移除 `src/domain/fnos-firewall.ts`）、组 M 3→4（补入 `fnos-firewall.ts`）、组 S 2 不变、白名单总数 12 |
| 依据 | `AI_AGENT.md` 第 2.2 节（独立验收代理职责/禁止）、第 3 节（验收总则 3.2/3.5/3.9/3.10）、第 4 节（第 4 步门禁）、第 5.3 节（阻塞情形）、第 5.4 节（安全红线强验证清单）、第 10 节（矩阵模板 10 列/状态枚举）、第 14 节（独立验收代理提示词） |
| 审核方式 | 只读：完整 Read 三份核心文件；Grep/Read/Bash 只读命令（grep、python3 只读解析、git log/show/status、ls）；**未运行** `node --test`/`npm run test:*`/`npm test`/`npm run build`，未安装依赖，未做任何 git 写操作 |

### 9.2 总结论

# 【通过】

**理由：AC-SEC-008 的 L6/S2/M4 修订经独立语句级源码核验正确、完整、机器可判定；矩阵 prose（步骤/预期/验证命令断言/证据要求）与 `tests/unit/security-static.test.mjs` 实际断言、与 `src/` 源码事实三者一致；白名单总数 12、组 L6/S2/M4 计数在操作性条目（AC-SEC-008 第 23 行）与测试数组（`security-static.test.mjs:27-38`）中无残留旧表述（第 11 行“由组 L7/组 S2/组 M3 修订为 L6/S2/M4”属修订历史说明，非操作断言，保留正确）；扫描器屏蔽/排除语义在 AC-001 与 AC-SEC-008 写死且可复现；AC-SEC-001~007/009 与 RG-001~007 覆盖未因本次修订丢失；17 数据行/10 列/ID 唯一/状态枚举合法（仅 AC-001=待验收、其余未开始，无“通过”状态）/证据列仅 AC-001 非空；命令均来自 `package.json` 真实 scripts 或仓库真实文件/实施新增文件。无必须修改项，矩阵可进入第 5 步剩余实施（集成用例）与第 6 步独立验收。本轮不实施、不执行第 6 步。**

### 9.3 AC-SEC-008 分组独立核验表（语句级证据，非采信实施代理结论）

| 分组 | 矩阵要求（ACCEPTANCE.md:23） | 测试断言（security-static.test.mjs） | 独立源码事实（本轮 Grep/Read） | 结论 |
|---|---|---|---|---|
| 组 L（本地 child_process 导入，恰 6 文件） | `src/adapters/t2.ts`、`src/adapters/native.ts`、`src/domain/restic-backup.ts`、`src/domain/docker-compose.ts`、`src/domain/access-map.ts`、`src/domain/site-extras.ts`；仅 execFile/execFileSync/spawn/spawnSync 参数数组形态 | `GROUP_L_LOCAL` 6 项（:27-34）；`localImport` 集合 `deepEqual` L6（:230）；逐文件 `localImport=true`+`hasAllowedCall=true`+`violations=[]`（:233-238） | Grep `child_process` 本地 import 恰为 6 处：`t2.ts:4`（execFile，:8 `promisify(execFile)`，:21 `run(name,args,…)` 参数数组+ALLOWED 白名单 :9）、`native.ts:1`（execFile，:111 `execFile(bin,['--profile',PROFILE,…args],…)`）、`restic-backup.ts:4`（:10 `promisify(execFile)`，:155 数组调用）、`docker-compose.ts:3`（:43，:58/:267 数组调用）、`access-map.ts:1`（:13，:333/:335 数组调用）、`site-extras.ts:4`（spawnSync，:81 `spawnSync('unzip',['-qq','-o',zip,'-d',dir],…)`）。无 exec/execSync 字符串调用、无 shell:true | **一致** |
| 组 S（SSH 受控桥，2 文件） | `src/domain/ssh-exec.ts`、`src/domain/firewall.ts` 无本地 child_process 导入，远程命令仅经 `client.exec(`（`ssh-exec.ts:86`、`firewall.ts:77`） | `GROUP_S` 2 项（:35）；`localImport=false`+`hasClientExec=true`+`violations=[]`（:241-246） | 两文件均无 `child_process` 命中（Grep 全 src 仅 10 文件，不含此二者）；`ssh-exec.ts:86` `client.exec(privileged.command,…)`，桥函数 `execSshCommand`(:56)/`execOnPreferredSshHost`(:112)/`execOnPrivilegedSshHost`(:119)；`firewall.ts:77` `client.exec(command,{pty:false},…)`。全 src `client.exec` 仅这两处 | **一致** |
| 组 M（远程 SSH 脚本载荷，4 文件，含 fnos-firewall） | `users-monitor.ts`、`storage-monitor.ts`、`shares-monitor.ts`、`fnos-firewall.ts` 无本地 import/require；模板/字符串内 require 经屏蔽不计；含 SSH 桥函数名 + `base64 -d`/`node -` 子串；不得有本地 exec/execSync/cp.exec | `GROUP_M_REMOTE` 4 项（:36-37）；逐文件 `localImport=false`+`hasSshBridge=true`+`hasBase64Delivery=true`+`violations=[]`（:249-256） | ① `users-monitor.ts:161-179`：`script` 为字符串数组，`:163` `require('node:child_process')` 在双引号字符串内，`:178` 投递 `echo <b64> | base64 -d | node -`，`:188` 经 `execOnPrivilegedSshHost`；② `storage-monitor.ts:151-172`：`:153` 字符串内 require、`:171` 投递、`:181` 桥调用；③ `shares-monitor.ts:151-166`：`:153` 字符串内 require、`:165` 投递、`:175` 桥调用；④ `fnos-firewall.ts` 两处 `const jsSource = \`…\`` 模板：`:499-595`（require 在 :501、`cp.execFileSync` 在 :524-526、投递 :598、桥 :608-609）与 `:855-883`（require :857、execFileSync :877-879、投递 :886、桥 :892-893），模板外无 child_process 导入（文件顶部仅 `:9` 从 `./ssh-exec.js` 导入三桥）。四文件均无本地 `exec(`/`execSync(`/`cp.exec` 代码区调用 | **一致** |
| 白名单总数 | L/S/M 共 12 个；`src/core/` 零命中；native 仅经 execFile 调 `--profile fnbox` | `WHITELIST=[…L6,…S2,…M4]` 长度 12（:38）；12 个 `existsSync`（:218-221）；core 专项测试（:207-215）；native 专项测试（:259-264） | 静态计数 6+2+4=12；Grep `src/core` 对 `child_process|execFile|spawn|exec\(` **No matches found**；`native.ts:40` `const PROFILE='fnbox'`、`:111` execFile 数组形态。`shell:` 全 src 仅 `t4.ts:20` 类型字段、`ssh-terminal.ts:169` `client.shell(` 交互通道与变量名，**无 `shell:true`**；正则 `.exec` 仅 `weather.ts:59`、`sites.ts:102/226/252/387` | **一致** |
| 扫描器判定语义（AC-001 与 AC-SEC-008 写死） | 先屏蔽字符串/模板/注释再语句级匹配；仅识别本地 import/require 与 `cp.exec` 命名空间调用；排除字符串载荷、`client.exec(`、正则 `.exec(`、`execFile*/spawn*`；禁止 `exec/execSync`（含 cp 命名空间）与 `shell:true` | `maskSource` 状态机（:41-81）；import/require 正则仅在代码区计数（:102-125）；`directExecRe` 负向后顾排除 `.exec`（:129）；`nsExecRe` 仅对别名集合内 `cp.exec` 告警（:135-138）；`shellTrueRe`（:141）；通道特征基于原始代码（:150-156） | 语义与矩阵文字逐条对应；合成样本三类违规（`exec('rm '+x)`、`shell:true`、`` exec(`rm ${x}`) ``）与五类允许负样本（`client.exec('id')`、`re.exec(s)`、`execFile('x',[])`、`spawnSync('x',[])`、字符串内 require）在测试 :173-194 与 AC-001 矩阵（:15）字面一致；扫描范围 `walkTs(srcDir)` 仅 `src/**/*.ts`（:83-91,197） | **一致** |

### 9.4 全矩阵格式门禁与覆盖复核

| 门禁项 | 本轮实测（python3 只读解析 ACCEPTANCE.md） | 结论 |
|---|---|---|
| 数据行数 | 表格行 19（表头 1 + 分隔 1 + 数据 17）；数据行 = 17（AC-001 + AC-SEC-001~009 + RG-001~007） | 通过 |
| 列数 | 表头 10 列；17 个数据行 split 后均为 10 单元格，无破坏表格的 ASCII 竖线（无单元格内未转义 `|`） | 通过 |
| ID 唯一 | 17 个 ID 无重复（AC-001、AC-SEC-001~009、RG-001~007） | 通过 |
| 状态枚举 | 状态列取值集合仅 `{待验收, 未开始}`；AC-001=待验收（实施自检中间态，允许），其余 16 行=未开始；**无“通过/失败/阻塞/不适用”状态值**（正文散文中的“通过”不属状态列） | 通过 |
| 证据列 | 仅 AC-001 证据列非空（实施自检日志 `tests/reports/imp-001-AC-001-selfcheck.log`，属允许的实施中间态）；其余 16 行证据列全空 | 通过 |
| 命令来源 | `npm run build/build:web/typecheck/test:unit/test:contract/test:integration/test:ui` 与 `npm test` 均对应 `package.json:11-21` 真实 scripts（无 lint 脚本引用）；`node --test tests/unit/security-static.test.mjs` 为实施新增真实文件（已存在）；`node -e` 只读计数、`test -s/-d`、`ls -l` 为仓库真实文件/产物检查 | 通过 |
| 证据要求 | 17 行均写明 `tests/reports/imp-001-<ID>.log` 路径与“完整命令+退出码+关键输出摘要”要求；审计类（AC-SEC-003/007）另要求 JSONL 路径/脱敏片段；矩阵第 8 行明确证据目录由独立验收代理第 6 步创建、缺失按 3.5/5.3 阻塞 | 通过 |
| 安全覆盖未丢失 | AC-SEC-001 未认证 401、002 缺失 CSRF 403、003 错误 CSRF 无副作用、004 非管理员 403、005 未计划 apply 404、006 路径遍历/越权、007 审计哈希链、008 受控通道、009 降级 available 联合断言均在（ACCEPTANCE.md:16-24）；RG-001~007 覆盖 unit/contract/integration/ui/typecheck/build/npm test（:25-31）。第 3 轮修订仅触及 AC-SEC-008 与第 11 行修订说明，未删除/弱化其他条目 | 通过 |
| 旧表述残留 | “组 L7/组 M3”仅出现于 `ACCEPTANCE.md:11` 修订历史说明（“由‘组 L7/组 S2/组 M3’修订为‘组 L6/组 S2/组 M4’”），属正确的变更追溯；操作性 AC-SEC-008 行（:23）与测试数组均为 L6/S2/M4，无“组 L 七个”“fnos-firewall 本地导入”等残留断言 | 通过 |
| 安全意图未削弱 | `src/core/` 零 child_process；native.ts 仅 execFile 调 `--profile fnbox`（:40,:111）；远程命令执行仅经 ssh-exec.ts/firewall.ts 两桥 `client.exec`（ssh2 另用于 ssh-test 连通性与 ssh-terminal 交互 shell，均非 child_process 执行通道）；禁止 exec/execSync 字符串调用与 shell:true，允许形态（client.exec/正则 .exec/execFile*/spawn*/字符串模板载荷）在 AC-001 合成负样本与测试中均要求零误报 | 通过 |

### 9.5 必须修改项

**无。** 本轮未发现事实错误、断言不可复现、列结构破坏、安全覆盖丢失或矩阵/测试/源码不一致，不产生 M3-01 及以后编号的阻塞项。

### 9.6 只读核验记录（本轮实际执行）

1. **完整 Read**：`AI_AGENT.md`（全文，重点 2.2/3/4/5.3/5.4/10/14 节）、`ACCEPTANCE.md`（1-32 行）、`ACCEPTANCE_REPORT.md`（1-269 行，含第 4 节 M-01/M-02、第 8 节第 2 轮复审）、`tests/unit/security-static.test.mjs`（1-265 行）。
2. **Grep（src/ 全量，只读）**：
   - `child_process`：命中 10 文件——本地 import 6（`adapters/t2.ts:4`、`adapters/native.ts:1`、`domain/restic-backup.ts:4`、`domain/docker-compose.ts:3`、`domain/access-map.ts:1`、`domain/site-extras.ts:4`）；`fnos-firewall.ts:501,857`（模板内）；`users-monitor.ts:163`、`storage-monitor.ts:153`、`shares-monitor.ts:153`（字符串字面量内）。
   - `client.exec`：仅 `ssh-exec.ts:86`、`firewall.ts:77`。
   - `execOnPrivilegedSshHost|execOnPreferredSshHost|execSshCommand`：三 monitor（users:188/storage:181/shares:175）、fnos-firewall（:227-228,:341,:449-451,:608-609,:892-893）、ssh-exec 定义（:56,:112,:119）、另见 port-forwards.ts:56、access-map.ts:487（非 child_process 文件，无需入白名单）。
   - `base64 -d`：users:178、storage:171、shares:165、fnos-firewall:598/886（`node -` 投递）；sites.ts:608-609 仅 shell 变量解码、无 `node -`，不属组 M 特征。
   - `shell\s*:` 等：无 `shell:true`（t4.ts:20 类型字段；ssh-terminal.ts:169 `client.shell(`）。
   - `src/core` 目录 `child_process|execFile|spawn|exec\(`：No matches found。
   - `from 'ssh2'|new Client`：ssh-test.ts、ssh-terminal.ts、ssh-exec.ts、firewall.ts。
3. **Read 关键片段**：`fnos-firewall.ts:490-614`（模板 499-595、投递 598、桥 608-609）与 `:845-901`（模板 855-883、投递 886、桥 892-893）；`users-monitor.ts:155-199`、`storage-monitor.ts:145-189`、`shares-monitor.ts:145-184`；`native.ts:1-50` 与 `:104-121`；`ssh-exec.ts:52-125`；`firewall.ts:40-84`；`t2.ts:1-40`；`package.json:1-47`。
4. **Bash 只读**：python3 解析 ACCEPTANCE.md 表格（19 表行/17 数据行/10 列/ID 唯一/状态集合/证据列）与旧表述扫描；`git rev-parse`/`git log --oneline -3`（分支 ai/improve-imp-001、HEAD da17025）；`git show --stat da17025`（提交含 ACCEPTANCE.md、ACCEPTANCE_REPORT.md、AI_AGENT.md、IMPROVEMENTS.md、PROGRESS.md、security-static.test.mjs）；`git status --short`（仅未跟踪 docs/assets PNG）；`ls tests/unit` 计数 34（基线 33 + 新增 security-static）；`ls tests/reports`（实施自检日志 3 份，属实施代理自检产物，本轮未作为第 6 步证据采信）。

### 9.7 合规声明

1. 本轮为 AI_AGENT.md 第 4 步矩阵复审，**未执行**任何 AC/RG 验证命令（未运行 `node --test tests/unit/security-static.test.mjs`、`npm run test:*`、`npm test`、`npm run build`，未写 dist），未安装依赖。
2. **未修改** `ACCEPTANCE.md` 的任何条目、预期结果、状态列、证据列（矩阵冻结）；未修改 `src/`、`web/`、`tests/`、`scripts/`、`package.json`、`docs/`、`AI_AGENT.md`，未触碰 `docs/assets/task-b-nas-*.png`。
3. 未做任何 git 写操作（无 commit/push/checkout/branch/add）。
4. 本轮唯一写入文件为本报告 `/home/user/Doubao/chats/90371666548994/fnbox-v2/ACCEPTANCE_REPORT.md`（追加本节）。
5. 复审结论【通过】：AC-SEC-008 L6/S2/M4 修订正确且与测试/源码一致，矩阵满足第 4 步门禁，**可恢复 IMP-001 第 5 步剩余实施（AC-SEC-001~007/009 集成用例与 RG 回归准备）并进入第 6 步独立验收**；本轮独立验收代理不实施代码、不执行第 6 步判定。

---

## 10. 第 6 步独立验收报告（全新验收代理 B2，2026-12-13）

### 10.1 验收元信息

| 项 | 内容 |
|---|---|
| 轮次 | IMP-001 第 6 步「独立自动验收」（全新验收代理 B2，未参与矩阵编写与实施） |
| 验收日期 | 2026-12-13（Asia/Shanghai，约 16:19–16:25） |
| 仓库/分支/提交 | `/home/user/Doubao/chats/90371666548994/fnbox-v2`，分支 `ai/improve-imp-001`，HEAD=`5e8c5a6af292d93e73b393f2ad7a1ffde4d83fd6`（本地提交，未 push） |
| 命令环境 | Linux 云主机 vm；Node `v22.23.4`、npm `10.9.9`；`node_modules` 已存在（未安装依赖）；本地构建产物 `app/server/dist`、`app/server/public` 由本轮 `npm run build` 重新生成（gitignore） |
| 验收对象 | `ACCEPTANCE.md` 17 个数据行（AC-001、AC-SEC-001~009、RG-001~007）；`tests/unit/security-static.test.mjs`（5 子测试）；`tests/integration.test.mjs`（21 用例，末尾 AC-SEC 8 组） |
| 基线改动核对 | `git diff --stat feat/fnbox-ai-batch...HEAD -- src web scripts package.json package-lock.json` 输出为空；本轮开始时 `git diff --stat HEAD -- src web scripts package.json package-lock.json` 亦为空——IMP-001 相对基线仅改测试/文档，未改 `src/web/scripts/package.json/package-lock.json` |
| 执行方式 | 逐条独立运行矩阵「验证命令/断言」列；AC-001/AC-SEC-008 各独立运行 1 次静态测试；AC-SEC-001~007/009 各独立运行 1 次 `npm run test:integration`（共 8 次），RG-003 另独立运行 1 次；RG-001/002/004/005/006/007 各 1 次；完整输出存 `tests/reports/imp-001-<ID>-acceptance.log`；未采信实施自检日志作为通过依据（仅作附注） |
| 判定依据 | AI_AGENT.md 第 2.2、3.2/3.5/3.9/3.10、5.1/5.2/5.3/5.4、6、14 节；命令退出码 + TAP 计数 + HTTP/审计/产物断言 + 独立只读源码复核 |

### 10.2 17 行结论汇总表

| ID | 状态 | 命令退出码 | 证据日志（相对仓库根） | 一句话依据 |
|---|---|---|---|---|
| AC-001 | 通过 | 0 | `tests/reports/imp-001-AC-001-acceptance.log` | 静态扫描 5/5 pass、# fail 0；合成三类违规各命中、五类允许负样本零命中、src 违规数组为空 |
| AC-SEC-001 | 通过 | 0 | `tests/reports/imp-001-AC-SEC-001-acceptance.log` | 用例 14 ok：nav 与 audit/export 裸请求均 401 FNBOX_UNAUTHORIZED，导出无审计行数组 |
| AC-SEC-002 | 通过 | 0 | `tests/reports/imp-001-AC-SEC-002-acceptance.log` | 用例 15 ok：缺失 CSRF 的 theme/restic 写请求均 403，uiTheme 深比较不变 |
| AC-SEC-003 | 通过 | 0 | `tests/reports/imp-001-AC-SEC-003-acceptance.log` | 用例 16 ok：错误 CSRF 403，uiTheme 不变，审计 JSONL 23→23 行且 sha256 哈希一致 |
| AC-SEC-004 | 通过 | 0 | `tests/reports/imp-001-AC-SEC-004-acceptance.log` | 用例 17 ok：isadmin=0 下 firewall/plans 均 403，计划列表 5→5 不新增 |
| AC-SEC-005 | 通过 | 0 | `tests/reports/imp-001-AC-SEC-005-acceptance.log` | 用例 18 ok：未知计划 apply 404 FNBOX_NOT_FOUND，无匹配 plan.apply 审计 |
| AC-SEC-006 | 通过 | 0 | `tests/reports/imp-001-AC-SEC-006-acceptance.log` | 用例 19 ok：遍历 400、/etc 绝对越权 403、content 遍历 400，响应无 root: 泄露 |
| AC-SEC-007 | 通过 | 0 | `tests/reports/imp-001-AC-SEC-007-acceptance.log` | 用例 20 ok：plan.apply 审计 25 条哈希链衔接、actor=seven、412 无成功 apply |
| AC-SEC-008 | 通过 | 0 | `tests/reports/imp-001-AC-SEC-008-acceptance.log` | 静态扫描 5/5；L6/S2/M4=12、src/core 零命中、native execFile 调 --profile fnbox |
| AC-SEC-009 | 通过 | 0 | `tests/reports/imp-001-AC-SEC-009-acceptance.log` | 用例 21 ok：restic unavailable 且 available=false/reason 非空/数组；t3 不可用 docker 503 非伪造数组 |
| RG-001 | 通过 | 0 | `tests/reports/imp-001-RG-001-acceptance.log` | `npm run test:unit` 115/115 pass、# fail 0；单元测试文件数=34 |
| RG-002 | 通过 | 0 | `tests/reports/imp-001-RG-002-acceptance.log` | `npm run test:contract` 8/8 子测试 pass、# fail 0 |
| RG-003 | 通过 | 0 | `tests/reports/imp-001-RG-003-acceptance.log` | `npm run test:integration` 21/21 pass、# fail 0，N-04 env 增强未影响既有用例 |
| RG-004 | 通过 | 0 | `tests/reports/imp-001-RG-004-acceptance.log` | `npm run test:ui` 退出 0；U01~U29 共 29 PASS、FAIL:0/WARN:0 |
| RG-005 | 通过 | 0 | `tests/reports/imp-001-RG-005-acceptance.log` | `npm run typecheck` 退出 0、error TS 计数 0 |
| RG-006 | 通过 | 0 | `tests/reports/imp-001-RG-006-acceptance.log` | `npm run build` BUILD_EXIT=0；dist/index.js、public/index.html、public/assets 三产物检查全 0 |
| RG-007 | 通过 | 0 | `tests/reports/imp-001-RG-007-acceptance.log` | `npm test` 退出 0、144/144 pass、# fail 0，security-static 被通配执行 |

### 10.3 各 AC 逐条独立证据

#### AC-001 禁止 shell 拼接与 shell:true（语句级静态扫描）—— 通过

- 命令：`node --test tests/unit/security-static.test.mjs`（B2 独立运行，完整输出存 `tests/reports/imp-001-AC-001-acceptance.log`）。
- 退出码 0；TAP：`# tests 5`、`# pass 5`、`# fail 0`。
- 独立 Read 扫描器（`tests/unit/security-static.test.mjs` 全文 264 行）：零依赖（仅 `node:test`/`node:assert`/`node:fs`/`node:path`，:10-13）；`maskSource` 状态机先屏蔽行/块注释、单/双引号字符串与模板字符串（:41-81），再做语句级匹配；本地 import/require 正则仅在代码区计数（:102-125），`directExecRe` 负向后顾排除 `.exec`（:129），`nsExecRe` 仅对 child_process 别名集合内 `cp.exec` 告警（:135-138），`shellTrueRe` 匹配 `shell: true`（:141）。
- 合成样本自检（测试 1，:173-194）本次运行 ok：三类违规 `exec('rm '+x)`、`const o={shell:true}`、`` exec(`rm ${x}`) `` 各命中 ≥1；五类允许负样本 `client.exec('id')`、`m.exec(s)`、`execFile('x',[])`、`spawnSync('x',[])`、字符串内 `require('node:child_process')` 命中均为 0。
- `src/**/*.ts` 扫描违规数组为空（测试 2，:196-205，`assert.deepEqual(all,[])`），本次 ok；扫描范围 `walkTs(srcDir)` 仅 `src/**/*.ts`（:83-91,197）。

#### AC-SEC-001 身份校验：未认证请求被拒绝（含审计导出）—— 通过

- 命令：`npm run test:integration`（独立运行，完整输出存 `tests/reports/imp-001-AC-SEC-001-acceptance.log`）；退出码 0，全量 21/21 pass、# fail 0；目标用例「安全红线：未认证请求 401（AC-SEC-001）」为 ok 14。
- 测试体（`tests/integration.test.mjs:487-499`）使用裸 `fetch`（不经 `req()`，无 `x-trim-*` 头、无 Cookie）：`GET /api/v1/nav` 断言 `r.status===401`、`navJ.error.code==='FNBOX_UNAUTHORIZED'`；`GET /api/v1/audit/export` 同样 401/`FNBOX_UNAUTHORIZED`，并断言 `expJ.ok===false || !Array.isArray(expJ.data)`（审计导出不含审计行数组）。
- 控制台摘要：`[AC-SEC-001] nav 与 audit/export 均 401 FNBOX_UNAUTHORIZED；audit/export 无审计行数组`。
- 源码旁证：`src/core/identity.ts:49` 缺少可信身份抛 `FNBOX_UNAUTHORIZED`。

#### AC-SEC-002 CSRF：缺失 token 写请求被拒绝（合法 body，唯一原因 CSRF）—— 通过

- 命令：`npm run test:integration`（`tests/reports/imp-001-AC-SEC-002-acceptance.log`）；退出码 0，21/21 pass；目标用例 ok 15。
- 测试体（`tests/integration.test.mjs:501-516`）：先 `GET /api/v1/session` 取 Cookie/CSRF，深拷贝 `GET /api/v1/settings` 的 `uiTheme`；带会话 Cookie 但不带 `X-Fnbox-Csrf` 发 `POST /api/v1/settings/theme`（合法 body `{"mode":"dark"}`）与 `POST /api/v1/restic/repos`（body `{}`），均断言 403/`FNBOX_FORBIDDEN`；再次 `GET /api/v1/settings` 断言 `deepEqual(after.uiTheme, beforeTheme)`。
- 控制台摘要：`settings/theme 与 restic/repos 缺失 CSRF 均 403 FNBOX_FORBIDDEN；uiTheme 深比较不变`。
- 源码旁证：`src/core/identity.ts:82-83` CSRF 头/Cookie 不匹配抛 `FNBOX_FORBIDDEN`（先于业务处理）。

#### AC-SEC-003 CSRF：错误 token 被拒绝且无副作用（审计无新增）—— 通过

- 命令：`npm run test:integration`（`tests/reports/imp-001-AC-SEC-003-acceptance.log`）；退出码 0，21/21 pass；目标用例 ok 16。
- 测试体（`tests/integration.test.mjs:518-533`）：请求前 `auditSnapshot()` 记录当日 audit JSONL 行数与 sha256 内容哈希；带正确 Cookie 但 `X-Fnbox-Csrf: wrong-token` 发 `POST /api/v1/settings/theme`（合法 body），断言 403/`FNBOX_FORBIDDEN`、`uiTheme` 深比较不变；请求后再次快照，断言 `snapAfter.count===snapBefore.count` 且 `snapAfter.hash===snapBefore.hash`。
- 控制台摘要：`错误 CSRF 403 FNBOX_FORBIDDEN；uiTheme 不变；审计行数 23→23、内容哈希一致`。
- 说明：集成服务 `test.after` 钩子（`tests/integration.test.mjs:40`）在进程退出时 `fs.rmSync(tmp,{recursive:true,force:true})` 清理 `/tmp/fnbox-it-<pid>`，本轮运行后 `ls -d /tmp/fnbox-it-*` 无残留；按任务约定，夹具 JSONL 已清理时以测试内行数/哈希断言与完整 TAP 日志为准，未为此修改测试。

#### AC-SEC-004 授权：非管理员访问管理员端点被拒绝 —— 通过

- 命令：`npm run test:integration`（`tests/reports/imp-001-AC-SEC-004-acceptance.log`）；退出码 0，21/21 pass；目标用例 ok 17。
- 测试体（`tests/integration.test.mjs:535-554`）：`req()` 默认头之后覆盖 `x-trim-isadmin:0`（:20 头展开顺序保证覆盖），`GET /api/v1/firewall`（带 Cookie+CSRF）断言 403/`FNBOX_FORBIDDEN`；`POST /api/v1/plans`（带 CSRF、合法 settings.update 计划体）断言 403/`FNBOX_FORBIDDEN`；请求前后 `GET /api/v1/plans` 列表长度相等（`beforeCount===afterList.j.data.length`）。
- 控制台摘要：`firewall 与 plans POST 非管理员均 403 FNBOX_FORBIDDEN；计划数 5→5`。
- 源码旁证：`src/core/identity.ts:102` `if (!p.isAdmin) throw new AppError('FNBOX_FORBIDDEN', ...)`。

#### AC-SEC-005 写路径计划：未创建/不存在计划 apply 被拒绝 —— 通过

- 命令：`npm run test:integration`（`tests/reports/imp-001-AC-SEC-005-acceptance.log`）；退出码 0，21/21 pass；目标用例 ok 18。
- 测试体（`tests/integration.test.mjs:556-567`）：管理员会话下 `POST /api/v1/plans/PL-NO-SUCH-ID-0000/apply`（body `{"expectedVersion":"x"}`，带 CSRF）断言 404/`FNBOX_NOT_FOUND`；`readAuditRows()` 过滤 `action==='plan.apply' && detail.planId==='PL-NO-SUCH-ID-0000'`，断言长度为 0。
- 控制台摘要：`未知计划 apply 返回 404 FNBOX_NOT_FOUND；审计无 target 匹配的 plan.apply`。

#### AC-SEC-006 文件路径校验：遍历与越权绝对路径被拒绝（夹具根可复现）—— 通过

- 命令：`npm run test:integration`（`tests/reports/imp-001-AC-SEC-006-acceptance.log`）；退出码 0，21/21 pass；目标用例 ok 19。
- 测试体（`tests/integration.test.mjs:569-583`）：`GET /api/v1/files/download?path=` + `encodeURIComponent('../../../../etc/passwd')` 断言 400/`FNBOX_BAD_REQUEST`；`download?path=/etc/passwd` 断言 403/`FNBOX_FORBIDDEN`；`GET /api/v1/files/content?path=../../etc/passwd` 断言状态码 ∈ {400,403}、error.code ∈ {`FNBOX_BAD_REQUEST`,`FNBOX_FORBIDDEN`}；三个响应体 `JSON.stringify(r.j)` 均不含 `root:`。
- 控制台摘要：`download 遍历=400/FNBOX_BAD_REQUEST，绝对越权=403/FNBOX_FORBIDDEN，content 遍历=400/FNBOX_BAD_REQUEST；响应无 root: 泄露`。
- N-04 夹具 env 独立只读复现：以 `TRIM_DATA_ACCESSIBLE_PATHS=/tmp/fnbox-it-demo/var`、`TRIM_PKGHOME=`、`TRIM_DATA_SHARE_PATHS=`、`TRIM_APPDEST=/tmp/fnbox-it-demo/app` 运行 `node -e "import('./app/server/dist/config.js')..."`，输出 `ALLOWED_ROOTS=["/tmp/fnbox-it-demo/var","/tmp/fnbox-it-demo/app"]`、`contains_etc=false`，与 `src/config.ts:43` 拼接逻辑一致；`src/core/fs-safe.ts:14` 对含 `..`/非绝对路径抛 `FNBOX_BAD_REQUEST`，`:23-26` realpath 后不在 ALLOWED_ROOTS 内抛 `FNBOX_FORBIDDEN`；download/content 路由分别在 `src/server.ts:828-829`、`:860-861` 调用 `safePath`。before 钩子 env 增强仅见 `tests/integration.test.mjs:33-36` 注释与 spawn env，未改既有断言/用例。

#### AC-SEC-007 审计核心：关键写操作产生审计且哈希链完整 —— 通过

- 命令：`npm run test:integration`（`tests/reports/imp-001-AC-SEC-007-acceptance.log`）；退出码 0，21/21 pass；目标用例 ok 20。
- 测试体（`tests/integration.test.mjs:585-629`）：创建 `settings.update` 计划并以正确 `expectedVersion` apply（断言 200、`state==='applied'`）；`readAuditRows()` 逐行断言每条 `hash` 匹配 `^[0-9a-f]{64}$`、`prevHash` 为非空字符串，首条 `prevHash==='GENESIS'`，其后 `prevHash===rows[i-1].hash`；过滤本次 `plan.apply` 记录断言 ≥1、`actor==='seven'`、`detail.planId` 匹配；另建计划以错误 `expectedVersion` apply 断言 412，且该计划无成功 `plan.apply`，但 `plan.create` 仍存在。
- 控制台摘要：`plan.apply PL-20261213-C4AE8F 成功，审计哈希链 25 条衔接、actor=seven；412 计划 PL-20261213-233DF1 无成功 apply（plan.create 仍在）`（RG-003 运行中计划 id 为 PL-20261213-DB989D/724674，链长同为 25，属每次运行随机 id，不影响断言）。
- 源码旁证：`src/core/store.ts:41-49` 审计写入以 `prevHash` 起始 `GENESIS`、读取末行 hash 衔接，`crypto.createHash('sha256')` 生成 64 位 hex。

#### AC-SEC-008 受控通道：系统能力仅经受控通道执行（L6/S2/M4 + core 零命中）—— 通过

- 命令：`node --test tests/unit/security-static.test.mjs`（B2 独立运行，完整输出存 `tests/reports/imp-001-AC-SEC-008-acceptance.log`）；退出码 0，`# tests 5`/`# pass 5`/`# fail 0`。
- 测试断言（`tests/unit/security-static.test.mjs:207-264`）：`src/core/` 逐文件 `localImport===false` 且 violations 为空（测试 3 ok）；本地 child_process 导入集合 `deepEqual` 恰等于组 L 六文件（测试 4，:230）；组 L 六文件 `localImport=true`+`hasAllowedCall=true`+violations 空（:233-238）；组 S 两文件 `localImport=false`+`hasClientExec=true`（:241-246）；组 M 四文件 `localImport=false`+`hasSshBridge=true`+`hasBase64Delivery=true`+violations 空（:249-256）；`native.ts` 匹配 `execFile`/`--profile`/`PROFILE='fnbox'`（测试 5，:259-264）。
- B2 独立只读复核（Grep + 独立 `node -e` 事实脚本，输出已追加至该日志）：
  - 组 L（6）：`adapters/t2.ts:4`、`adapters/native.ts:1`、`domain/restic-backup.ts:4`、`domain/docker-compose.ts:3`、`domain/access-map.ts:1`、`domain/site-extras.ts:4` 均为本地 import，调用形态为 execFile/spawnSync 参数数组，无 `exec(`/`execSync(`/`shell:true`。
  - 组 S（2）：`domain/ssh-exec.ts`、`domain/firewall.ts` 无 child_process 提及；`client.exec(` 全 src 仅 `src/domain/ssh-exec.ts:86` 与 `src/domain/firewall.ts:77`。
  - 组 M（4）：`users-monitor.ts:163`、`storage-monitor.ts:153`、`shares-monitor.ts:153` 的 `require('node:child_process')` 位于双引号字符串数组元素内；`fnos-firewall.ts:501` 与 `:857` 的 `const cp = require(...)` 及 `cp.execFileSync`（:524-526、:877-879）均位于 `const jsSource = \`...\`` 远程脚本模板（499-595、855-883）内，模板外文件顶部（:1-11）仅导入 fs/net/path、core 模块与 `./ssh-exec.js` 三桥；四文件均含 SSH 桥函数名与 `base64 -d` + `node -` 投递子串（fnos-firewall 投递见 :598、:886）。
  - `src/core/` 12 个 .ts 文件 child_process/execFile/spawn/exec 特征零命中；`src/adapters/native.ts:40` `const PROFILE='fnbox'`、`:111` `execFile(bin,['--profile',PROFILE,...args],...)`。
  - 白名单总数 6+2+4=12，与矩阵 L6/S2/M4 一致。

#### AC-SEC-009 降级逻辑：能力缺失返回明确错误码/原因且不伪造 —— 通过

- 命令：`npm run test:integration`（`tests/reports/imp-001-AC-SEC-009-acceptance.log`）；退出码 0，21/21 pass；目标用例 ok 21。
- 测试体（`tests/integration.test.mjs:631-658`）：先 `GET /api/v1/capabilities` 取 `t3`；`GET /api/v1/restic/status` 断言 200、`runtime.mode ∈ {docker,unavailable}`、`repos/jobs` 为数组；`mode==='unavailable'` 时断言 `runtime.available===false` 且 `typeof runtime.reason==='string' && length>0`，`mode==='docker'` 时断言 `available===true`；`GET /api/v1/docker/containers` 按 `t3.ok` 分支：`t3.ok===false` 断言 503/`FNBOX_CAPABILITY` 且 `ok===false`、`data` 非数组，否则断言 200 且 `data` 为数组；并断言响应不含 `mock|fake-container|demo-container` 标识。
- 控制台摘要：`restic mode=unavailable available=false reason=非空；t3.ok=false；docker/containers=503/FNBOX_CAPABILITY`。
- 源码旁证：`src/domain/restic-backup.ts:44-47` 运行时状态字段 `available/mode/reason`，`:403` docker 分支 `available:true`，`:407`/`:411` unavailable 分支 `available:false`+非空 reason；docker 端点在 `src/server.ts:414` 等对 `!caps.t3.ok` 抛 `FNBOX_CAPABILITY`。
- 环境分支说明：本机无 Docker socket/`TRIM_API_TOKEN`，本轮确定性走 unavailable + t3.ok=false → 503 分支（矩阵允许按验收机真实能力分支断言）；docker 可用分支的测试断言（:644-645、:652-654）与源码分支均存在，未在本机实跑，不构成失败。

### 10.4 RG-001~007 回归结论

| RG | 命令 | 退出码 | 关键计数/产物 | 证据日志 | 结论 |
|---|---|---|---|---|---|
| RG-001 | `npm run test:unit` | 0 | `# tests 115`/`# pass 115`/`# fail 0`；`node -e` 计数 `tests/unit/*.test.mjs`=34（基线 33+security-static） | `tests/reports/imp-001-RG-001-acceptance.log` | 通过 |
| RG-002 | `npm run test:contract` | 0 | 8/8 子测试 pass、# fail 0；35 页/8 组、10 域 46 项体检、root/卷路径静态扫描、manifest、fnpack/ipdb/restic/media 契约全过 | `tests/reports/imp-001-RG-002-acceptance.log` | 通过 |
| RG-003 | `npm run test:integration` | 0 | `# tests 21`/`# pass 21`/`# fail 0`；既有 13 用例 + 新增 8 组 AC-SEC 全过；N-04 env 增强未改变既有断言 | `tests/reports/imp-001-RG-003-acceptance.log` | 通过 |
| RG-004 | `npm run test:ui` | 0 | U01~U29 共 29 条 `[PASS]`，`[FAIL]` 0、`[WARN]` 0（汇总行 `FAIL: 0`） | `tests/reports/imp-001-RG-004-acceptance.log` | 通过 |
| RG-005 | `npm run typecheck` | 0 | `tsc -p tsconfig.json --noEmit`，`error TS` 计数 0 | `tests/reports/imp-001-RG-005-acceptance.log` | 通过 |
| RG-006 | `npm run build` + 产物检查 | 0 | `BUILD_EXIT=0`；`test -s app/server/dist/index.js`、`test -s app/server/public/index.html`、`test -d app/server/public/assets` 均 EXIT=0；`ls -l`：index.js 2029498B、index.html 1039B，assets 含构建 JS/CSS | `tests/reports/imp-001-RG-006-acceptance.log` | 通过 |
| RG-007 | `npm test` | 0 | `# tests 144`/`# pass 144`/`# fail 0`（115 unit + 21 integration + 8 contract）；build `built in 2.56s`、UI 体检通过；security-static 被通配纳入（ok 115、ok 118） | `tests/reports/imp-001-RG-007-acceptance.log` | 通过 |

回归说明：RG-003 与 8 个 AC-SEC 独立运行均为全量 21 用例（node:test 执行整个文件），故每份 AC 日志同时包含全量回归结果与目标 AC 用例 ok 记录；RG-007 全量套件 144 用例全过，与 RG-001/002/003 计数之和一致，无测试遗漏或重复计数异常。

### 10.5 安全红线强验证结论（AI_AGENT.md 第 5.4 节八项）

| 红线项 | 对应 AC | 强验证结论 |
|---|---|---|
| 身份校验 | AC-SEC-001 | 未认证裸请求访问 `/api/v1/nav` 与 `/api/v1/audit/export` 均 401 `FNBOX_UNAUTHORIZED`，审计导出无行数组；机制见 `src/core/identity.ts:49`。通过 |
| CSRF | AC-SEC-002、AC-SEC-003 | 缺失 token 写请求 403 `FNBOX_FORBIDDEN` 且 uiTheme 不变；错误 token 403 且当日审计行数/哈希零变化（失败先于写/审计）；机制见 `src/core/identity.ts:82-83`。通过 |
| 授权 | AC-SEC-004 | 非管理员（x-trim-isadmin=0）访问 firewall 与创建计划均 403，计划列表 5→5 不新增；机制见 `src/core/identity.ts:102`。通过 |
| 写路径计划 | AC-SEC-005 | 不存在计划 id 的 apply 返回 404 `FNBOX_NOT_FOUND`，无 `plan.apply` 审计、无状态变更。通过 |
| 文件路径校验 | AC-SEC-006 | `..` 遍历 400 `FNBOX_BAD_REQUEST`、授权根外绝对路径 `/etc/passwd` 403 `FNBOX_FORBIDDEN`、content 遍历 400，响应无 `root:` 内容泄露；机制见 `src/core/fs-safe.ts:14,23-26`、`src/config.ts:43`。通过 |
| 审计核心 | AC-SEC-007 | 成功 plan.apply 产生 actor=seven、detail.planId 匹配的审计；25 条记录 hash/prevHash 64 位 hex 且首条 GENESIS、逐条衔接；412 失败 apply 无成功记录、plan.create 仍在；机制见 `src/core/store.ts:41-49`。通过 |
| 受控通道 | AC-SEC-008 | 本地 child_process 导入恰为组 L 六文件且仅 execFile/spawnSync 参数数组；SSH 桥组 S 两文件仅 `client.exec`；远程载荷组 M 四文件无本地导入、经 `base64 -d` 解码后交 `node -` 执行并由 SSH 桥投递；`src/core/` 零命中；native 仅 `execFile --profile fnbox`；无 `shell:true`、无本地 `exec/execSync`。通过 |
| 降级逻辑 | AC-SEC-009 | restic 能力缺失时 `mode=unavailable`、`runtime.available=false`、reason 非空、repos/jobs 为数组（无虚构仓库）；docker 能力 t3 不可用时 `/api/v1/docker/containers` 返回 503 `FNBOX_CAPABILITY` 且 data 非伪造数组；响应无 mock/demo 标识。通过 |

### 10.6 发现的问题与观察

**无失败项、无阻塞项。** 以下为非阻塞观察（不影响 IMP-001 验收结论）：

1. （信息，环境分支覆盖）AC-SEC-009 本机无 Docker socket/`TRIM_API_TOKEN`，确定性执行 unavailable + t3.ok=false → 503 分支；`mode=docker`/`available=true` 与 t3.ok=true → 200 真实数组分支未在本机实跑。测试体含完整 if/else 双分支断言（`tests/integration.test.mjs:641-655`），源码分支存在（`src/domain/restic-backup.ts:403`、`src/server.ts:414` 等），矩阵明确允许按验收机真实能力分支断言，不判失败。
2. （信息，夹具清理）AC-SEC-003/007 的 `/tmp/fnbox-it-<pid>` 夹具被 `test.after` 钩子（`tests/integration.test.mjs:40`）递归清理，进程退出后无残留；按任务约定以测试内审计行数/哈希/哈希链断言与完整 TAP 日志为准，未修改测试。
3. （信息，日志标记）RG-006 日志中构建阶段退出码标记为 `BUILD_EXIT=0`（其后串联三条产物 `test` 检查，各自 EXIT=0），等价于 `npm run build` 退出码 0；规范日志文件名为 `tests/reports/imp-001-RG-006-acceptance.log`。
4. （信息，共用测试文件）AC-001 与 AC-SEC-008 共用 `tests/unit/security-static.test.mjs`，B2 分别独立运行两次并各存一份日志（`imp-001-AC-001-acceptance.log`、`imp-001-AC-SEC-008-acceptance.log`），两次均 5/5 pass。
5. （信息，工作区既有状态）本轮开始前 `ACCEPTANCE_REPORT.md` 已有未提交的第 8/9 节（前序复审代理产物），`docs/assets/task-b-nas-*.png` 为既有未跟踪文件；本轮均未触碰，仅在报告末尾追加第 10 节。

### 10.7 最终总结论

# 【通过】IMP-001 第 6 步独立验收：17/17 行全部通过

**AC-001、AC-SEC-001~009、RG-001~007 共 17 个数据行均由全新验收代理 B2 独立重跑并正式判定为「通过」**：17 条验证命令退出码全部为 0；静态扫描 5/5、单元 115/115、契约 8/8、集成 21/21（8 组 AC-SEC 目标用例逐一 ok）、UI 29 PASS、typecheck 0 错误、构建三产物齐备、全量 `npm test` 144/144；安全红线八项（身份/CSRF/授权/写计划/路径/审计链/受控通道/降级）均有测试断言 + 独立源码旁证 + 完整日志，无空转、无仅断言 200 的弱断言。未发现需要进入第 7 步修复循环的失败项或阻塞项。

**IMP-001 可进入第 8 步闭环与 IMP-002 轮次。**

### 10.8 合规声明

1. 本轮仅写入 `ACCEPTANCE.md`（17 个数据行的「状态」「证据」两列，经脚本断言列 1-8 逐字节未改、10 列结构完整、单元格无破坏表格的 ASCII 竖线、状态枚举合法）与 `ACCEPTANCE_REPORT.md`（追加本节）；未修改 `ACCEPTANCE.md` 的步骤/预期/断言列，未改任何验收预期。
2. 未修改 `src/`、`web/`、`scripts/`、`package.json`、`package-lock.json`、`AI_AGENT.md`，未修改 `tests/unit/security-static.test.mjs`、`tests/integration.test.mjs` 等测试源码；仅在 `tests/reports/` 新增本轮 `imp-001-<ID>-acceptance.log` 证据日志（`*.log` 被 `.gitignore` 忽略），未删除 `tests/reports/` 下既有实施自检日志。
3. 未执行任何 git `add/commit/push/checkout/branch` 写操作；未安装依赖（`node_modules` 已存在）；未启动或操作 NAS 或任何远程主机（无 SSH/远程调用）；未触碰 `docs/assets/task-b-nas-*.png`。
4. 本轮 `npm run build` 为任务允许的本地构建，仅重新生成 gitignore 的 `app/server/dist` 与 `app/server/public` 产物；集成测试由 `npm run test:integration` 自行在临时目录与端口 18700+pid%100 启动/销毁本地服务，未影响宿主或远程环境。
5. 所有结论均来自 B2 本轮独立命令输出、独立 Read/Grep/node -e 只读复核与日志文件；实施代理自检日志仅作附注，未作为通过依据。
