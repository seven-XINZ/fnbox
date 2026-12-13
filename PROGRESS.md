# PROGRESS

## 第 1 轮（第 0~3 步：只读理解 → 自主发现 → 排序 → 验收矩阵）

- 改进项：IMP-001「补齐安全红线自动化强验证测试」（第 2 步排序第 1 名，详见 IMPROVEMENTS.md）
- 开始时间：2026-12-13（Asia/Shanghai）
- 分支：`feat/fnbox-ai-batch`（本轮未做任何 git 写操作）
- 改动文件（仅允许写入的三个根目录文件，均为本轮写入）：
  - `/home/user/Doubao/chats/90371666548994/fnbox-v2/IMPROVEMENTS.md`（12 个候选 + 前 3 名排序）
  - `/home/user/Doubao/chats/90371666548994/fnbox-v2/ACCEPTANCE.md`（IMP-001 验收矩阵：AC 10 行、RG 7 行、AC-SEC 9 行）
  - `/home/user/Doubao/chats/90371666548994/fnbox-v2/PROGRESS.md`（本文件）
- 未修改任何源码/配置/测试/文档：`src/`、`web/`、`tests/`、`scripts/`、`package.json`、`docs/`、`AI_AGENT.md` 均未改动；未安装依赖；未运行会写 `dist/` 的 build/test 命令（本轮仅 Read/Grep/Glob/Bash 只读列举与 `git status`）。
- 未触碰 `docs/assets/task-b-nas-*.png` 等未跟踪截图（未提交、未删除、未移动、未修改，未纳入任何产出）。

---

### 第 0 步：只读理解摘要

#### 1. 架构分层

- **前端（`web/src/`，Vue 3 + TS + Vite + Pinia + Vue Router hash 路由）**
  - 入口 `web/src/main.ts`、`App.vue`；路由 `web/src/router/index.ts`（35 个页面 id，无全局 `beforeEach` 守卫）；导航 `web/src/config/navigation.ts`（`SIDEBAR_HIDDEN_IDS` 隐藏 audit/openapi/native 等入口）。
  - API 层 `web/src/api/*.ts`（统一经 `web/src/api/client.ts` 拼 `/app/fnbox` 前缀、自动带 `X-Fnbox-Csrf`、`credentials:'same-origin'`）；状态 `web/src/stores/*.ts`（session/theme/docker/ssh/sites 等）；页面 `web/src/pages/**/*.vue`（含 docker、firewall、backups、media-library 等子目录）；自研组件 `web/src/components/`（Modal、CommandPalette、OfflineAccessMap 等）；样式 `web/src/styles/`（main.css + ui-foundation.css）。
- **后端（`src/`，Node.js + TS，原生 `node:http`，无 Web 框架）**
  - 入口 `src/index.ts` → `src/server.ts`（`start()` 监听 Unix Socket `app.sock` 与可选 127.0.0.1 端口模式；`handle()` 统一安全头、OPTIONS、健康检查、身份解析、API 路由、静态文件与 SPA fallback；`attachWebSocket()` 挂载 `/ws/ssh`、`/ws/docker-exec`、通用 `/ws`）。
  - 核心层 `src/core/`：`identity.ts`（网关注入身份、会话、CSRF 双提交、requireAdmin、会话 Cookie）、`fs-safe.ts`（realpath + 授权根校验、跨卷移动/复制）、`store.ts`（JSON/JSONL 原子写、`audit()` 哈希链、`change()` 变更账本）、`plans.ts` 实际位于 `src/domain/plans.ts`（计划/预演/乐观锁/TTL/风险分级/执行）、`capabilities.ts`（T1~T5 探测缓存）、`errors.ts`（错误码→HTTP 状态映射，FNBOX_CAPABILITY=503）、`settings.ts`（0600 落盘、publicSettings 掩码）、`password.ts`、`secrets.ts`、`ip2region.ts`、`metrics.ts`、`ws.ts`、`net-safe.ts`、`config.ts`（环境变量/路径/TTL）。
  - 适配器 `src/adapters/`：`t1.ts`（飞牛官方 API/Unix Socket）、`t2.ts`（`/proc`、`/sys`、`execFile` 只读采集）、`t3.ts`（Docker socket 与 `execContainer`）、`t4.ts`（实验适配器）、`t5.ts`（OAuth PKCE 授权）、`native.ts`（`fnos-cli` 受控 profile，`execFile` 不经 shell）。
  - 领域层 `src/domain/`：约 40 个模块（pages 导航/体检、plans 写路径、files、restic-backup、media-library、media-stack-*、sites/certs/acme、fnos-firewall/firewall、access-map/access-aggregation、ssh-*、docker-*、appstore/fnpack-sources、tasks、backups、weather、theme、dashboard-prefs 等）。
  - AI 层 `src/ai/`：`provider.ts`（主/备模型 fallback）、`tools.ts`。
- **打包/脚本（`scripts/`）**：`bundle-server.mjs`（tsc 后内联依赖到 `app/server/dist`）、`build-fpk.mjs`（双架构 FPK）、`ui-audit.mjs`（零依赖前端静态体检 U01~U11）。
- **测试（`tests/`）**：`contract.test.mjs`（导航/体检数量、root/sudo/卷路径静态扫描、fnpack/ipdb/restic/media 契约）、`integration.test.mjs`（spawn 临时服务，覆盖健康头、401、导航、体检、plan 乐观锁/幂等、CSRF 缺失、fnpack、ipdb、restic、media-library）、`unit/*.test.mjs`（34 个文件，导入 `app/server/dist` 编译产物）。

#### 2. 安全边界（据 `docs/security.md`、`docs/capabilities.md`、`docs/ui-design-system.md` 与代码核实）

- **身份**：只信网关注入的 `X-Trim-Userid/X-Trim-Isadmin/X-Trim-Username`（`src/core/identity.ts:43-50`）；无三头且非 `FNBOX_DEV_IDENTITY` 直接 401；`FNBOX_DEV_IDENTITY=1` 仅本地开发。
- **会话/CSRF**：内存会话，`fnbox_session` HttpOnly、SameSite=Lax（`identity.ts:111-114`）；非 GET 校验 `X-Fnbox-Csrf` 与 `fnbox_csrf` Cookie 双提交且 `timingSafeEqual`（`identity.ts:72-86`）；WebSocket 终端通道用 `verifyWebSocketCsrf`（`ssh-terminal.ts:49`、`docker-exec-terminal.ts:61`）。
- **写路径**：计划含 summary/diff/impacts/rollback/expiresAt/resourceVersion；apply 必须带 `expectedVersion`（不匹配 412、过期 409）；红级需 `confirm=APPLY`；黑级默认关闭且移动端禁用；幂等键复用计划；创建/执行/失败写审计与变更账本（`src/domain/plans.ts`、`src/core/store.ts:39-57`）。**注意：代码现状与文档存在漂移**——`plans.ts:204-207` 注释表明红级动作不再校验额外应用口令，`adminPassword` 形参未使用，而 `docs/security.md:19`、`README.md:198` 仍声明需要管理员口令（已记为 IMP-003，需批准决策）。
- **文件路径**：`safePath()` 拒绝 `..`/空字节/非绝对路径，realpath 后校验 `ALLOWED_ROOTS`（`src/core/fs-safe.ts:12-26`、`src/config.ts:43`）；下载/在线编辑/上传均走该校验。
- **命令执行**：参数数组 + 超时，禁止 shell 字符串拼接；现有 `child_process` 使用点均为 `execFile/execFileSync/spawnSync` 数组形式（`adapters/t2.ts`、`adapters/native.ts`、`domain/restic-backup.ts`、`docker-compose.ts`、`access-map.ts`、`site-extras.ts`、`fnos-firewall.ts`）或 SSH 桥 `client.exec`（`ssh-exec.ts`、`firewall.ts`）；`tests/` 内的 child_process 仅用于测试自身（integration spawn、ui-foundation execFileSync），静态扫描须限定 `src/`。
- **密钥/浏览器**：`TRIM_API_TOKEN` 仅进程环境；AI Key 落 `etc/settings.json`（0600），公开接口掩码（`settings.ts:52-55`）；CSP、nosniff、Referrer-Policy、Permissions-Policy 由 `securityHeaders()` 统一设置（`server.ts:120-126`，静态文件经 `handle()` 先设置头再 `writeHead`，nosniff 实际生效）。
- **能力降级**：T1~T5 启动探测并经 `/api/v1/capabilities` 输出 ok/reason/detail；缺失能力返回 `FNBOX_CAPABILITY`（HTTP 503，`errors.ts:7-12`）或页面降级，不使用 mock 数据；存储/电源/重启保持只读。
- **已知授权缺口（本轮新发现，已记 IMP-002，需批准）**：`/api/v1/audit/export`（`server.ts:1082-1085`）与 `/api/v1/logs/search`（`server.ts:1076-1081`）未加 `requireAdmin`，而 access-map/firewall/ipblocker 等敏感端点均有管理员校验。

#### 3. 现有模块清单（按层）

- 前端页面：Dashboard、Alerts、Guide、AppStore、Docker（含 compose/images/networks/volumes/registry/settings/overview 子组件）、Sites（含 SiteExtras）、Certs、Files、Tasks（含 ResticBackupPanel）、MediaLibrary、Monitor、Databases、Firewall（含 AccessMapTab/AccessCityAggregation/IpdbManager/IpBlockerTab/FnosFirewallTab/PortForwardTab/DockerPortsTab）、Guard、Logs（审计/事件/变更）、Terminal、Settings、DynamicPage、OfflineAccessMap 等。
- 后端领域：pages、checks、plans、files、tasks/tasks-store、backups、restic-backup、media-library、media-stack-guides、media-stack-inspection、sites、site-extras、certs、acme、firewall、fnos-firewall、access-map、access-aggregation、geoip、ip2region、ssh-hosts/ssh-test/ssh-exec/ssh-terminal/ssh-diagnostics、docker-overview/docker-compose/docker-exec-terminal、databases、appstore、fnpack-sources、fnos-notifications、port-forwards、storage-monitor、shares-monitor、users-monitor、weather、theme、dashboard-prefs、security 相关（guard 走 plans）。
- 测试：unit 34 个文件 + contract + integration + ui-audit 脚本；无 lint 脚本（`package.json` 仅 typecheck/build/build:web/test:unit/test:contract/test:integration/test:ui/test/build:fpk/fpk/dev/dev:web/start）。

#### 4. 可用验证命令及实际含义（均来自 package.json，本轮未执行）

| 命令 | 实际含义 |
|---|---|
| `npm run typecheck` | `tsc -p tsconfig.json --noEmit`，仅检查 `src/**/*.ts`（strict、noUncheckedIndexedAccess、exactOptionalPropertyTypes），不产出文件 |
| `npm run build` | `tsc` 编译到 `app/server/dist` → `node scripts/bundle-server.mjs` 内联依赖 → `npm run build:web`（vite 构建到 `web/dist`）；会写 dist 产物 |
| `npm run build:web` | `vite build --config web/vite.config.ts`，仅前端构建 |
| `npm run test:unit` | `node --test tests/unit/*.test.mjs`；单元测试导入 `app/server/dist`，需先 build |
| `npm run test:contract` | `node tests/contract.test.mjs`；导航/体检数量、静态安全扫描、四组契约断言，需先 build |
| `npm run test:integration` | `node tests/integration.test.mjs`；spawn 临时服务（端口 18700+pid%100，临时 TRIM_PKGVAR/TRIM_APPDEST）跑 HTTP 用例，需先 build |
| `npm run test:ui` | `node scripts/ui-audit.mjs`；零依赖前端静态体检，不依赖 build |
| `npm test` | `npm run build` + `node scripts/ui-audit.mjs` + `node --test tests/*.test.mjs tests/unit/*.test.mjs`（含 contract/integration/unit） |
| `npm run build:fpk` / `npm run fpk` | FPK 打包，本轮不需要、不执行 |

---

### 第 1 步：自主发现（12 个候选，详见 IMPROVEMENTS.md 表格）

1. IMP-001 安全红线自动化强验证测试补齐（安全/测试，P0，本轮第 1 名）
2. IMP-002 审计导出/日志搜索端点缺管理员授权（安全/正确性，P0，触红线需批准）
3. IMP-003 红色动作管理员口令文档与实现漂移（安全/文档/正确性，P0，触红线需决策）
4. IMP-004 部分写路由绕过计划/乐观锁/账本双轨（正确性/可维护性，P1，触红线需批准）
5. IMP-005 审计保留天数无清理执行器（可维护性/性能，P1，涉审计生命周期）
6. IMP-006 前端路由无管理员守卫与 401/403 统一处理（UX/安全，P2）
7. IMP-007 README Cookie 名 `fnbox_sid` 与代码 `fnbox_session` 不一致（文档，P2）
8. IMP-008 审计哈希链无完整性校验/自检（正确性/测试/安全，P1）
9. IMP-009 OpenAPI 与服务端路由缺全量一致性契约测试（测试/文档，P2）
10. IMP-010 请求体按字符计数且超限后无 JSON 错误响应（正确性/UX，P1）
11. IMP-011 通用 `/ws` 通道未做 WebSocket CSRF 校验（安全一致性，P1，触 CSRF 红线）
12. IMP-012 UI 体检缺无障碍/弹窗角色静态规则（测试/UX，P2）

### 第 2 步：自主排序（前 3 名）

1. **IMP-001（第 1 名）**：安全红线强验证当前在测试层大面积缺失（AI_AGENT.md 3.9/5.4 强制），且仅新增/增强测试、不改红线源码、不新增依赖、不改变公共接口，下一轮可直接小步实施并由独立验收代理逐条机器判定。
2. **IMP-002（第 2 名）**：真实越权读取缺口，修复小而明确，但修改身份/审计红线并改变公共接口行为，按协议第 0.8/6.3/6.5 节需先批准。
3. **IMP-003（第 3 名）**：安全预期文档/实现漂移，修复方向需产品/安全决策且触写路径红线，需批准。

### 第 3 步：验收矩阵（仅针对 IMP-001）

- 产出文件：`ACCEPTANCE.md`。
- 行数统计：AC 功能验收 **10 行**（AC-001 + AC-SEC-001~009）；RG 回归 **7 行**（RG-001~007）；其中 AC-SEC **9 行**（覆盖身份、CSRF 缺失/错误 token、非管理员授权、未计划 apply、路径遍历、审计哈希链、受控通道、降级逻辑）。
- 阻塞/不可自动验收条目：**0 条**（全部子功能均可机器判定；无“看起来正常”类条目）。
- 所有行状态均为“未开始”，证据列留空；未把任何条目写成“通过”。
- 证据目录约定：`tests/reports/imp-001-<验收ID>.log`（独立验收代理验收阶段创建）。

### 子功能完成情况（本轮为规划轮，无代码实施）

- AC-001：未开始（待实施阶段新增 `tests/unit/security-static.test.mjs`）
- AC-SEC-001~009：未开始（待实施阶段在 `tests/integration.test.mjs` 增补用例/静态扫描）
- RG-001~007：未开始（回归命令已在矩阵中列明）

### 验收失败与修复

- 本轮未进入实施与独立验收，无失败、无修复次数。

### 冻结项

- 无。IMP-002/IMP-003 等触红线项仅记录候选，未实施、未冻结；待独立验收代理审核 ACCEPTANCE.md（第 4 步）并按协议决定是否批准红线改动。

### 备注

- 本轮严格停止在第 3 步：未进入第 4 步之后的实施；等待独立验收代理审核 `ACCEPTANCE.md`（逐条机器可判定性、证据要求、子功能覆盖、回归覆盖、AC-SEC 强验证）。
- 未修改任何源码、未做 git 操作、未触碰 `docs/assets/task-b-nas-*.png`；`ACCEPTANCE_REPORT.md` 仍为 0 字节，由独立验收代理填写。

---

## 第 1 轮 · 第 4 步矩阵修订（独立验收代理结论：阻塞 → 实施代理修订矩阵）

- 时间：2026-12-13（Asia/Shanghai）；本轮仍处于 AI_AGENT.md 第 4 步「验收矩阵自动审核不通过 → 实施代理修改验收矩阵」，**未进入第 5 步实施**。
- 修订原因：独立验收代理出具 `ACCEPTANCE_REPORT.md`（第 4 节 M-01/M-02 为必须修改项，第 5 节 N-01~N-06 为非阻塞建议，第 6 节为只读核验证据）。本轮仅写入 `ACCEPTANCE.md` 与本文件；未修改 `ACCEPTANCE_REPORT.md`（验收代理产物）、`src/`、`web/`、`tests/`、`scripts/`、`package.json`、`docs/`、`AI_AGENT.md`；未做 git 写操作、未安装依赖、未触碰 `docs/assets/task-b-nas-*.png`。

### 必须修改项闭环

- **M-01（AC-SEC-008，关联 AC-001）——选定方案 A（推荐方案，改动最小）**：
  - 扫描器判定语义已在 AC-001 与 AC-SEC-008 写死为**语句级**：先屏蔽字符串字面量/模板字符串/注释，仅识别 fnbox 本地 `import ... from 'node:child_process'` 与 `require('node:child_process')` 的本地赋值/调用（如 `const cp = require(...)` 后 `cp.execFileSync`）；明确排除字符串字面量内远程脚本载荷、`client.exec(`（SSH 受控桥）、正则 `.exec(`、允许清单 `execFile/execFileSync/spawn/spawnSync`。
  - 白名单按方案 A 扩为 **12 个文件分三组**：组 L 本地子进程 7 文件（`src/adapters/t2.ts`、`src/adapters/native.ts`、`src/domain/restic-backup.ts`、`src/domain/docker-compose.ts`、`src/domain/access-map.ts`、`src/domain/site-extras.ts`、`src/domain/fnos-firewall.ts`）；组 S SSH 桥 2 文件（`src/domain/ssh-exec.ts`、`src/domain/firewall.ts`，`client.exec` 允许）；组 M SSH 远程只读脚本载荷 3 文件（`src/domain/users-monitor.ts`、`src/domain/storage-monitor.ts`、`src/domain/shares-monitor.ts`，以“无本地 import/require 语句、远程脚本仅经 `execOnPrivilegedSshHost(` + `base64 -d`/`node -` 投递”名义补入，已只读核实 `users-monitor.ts:163,178,188`、`storage-monitor.ts:153,171,181`、`shares-monitor.ts:153,165,175`）。
  - AC-001 禁止项精确化为：不存在 `node:child_process` 的 `exec`/`execSync`（含 `cp.exec`/`cp.execSync` 命名空间调用）；`client.exec`、正则 `.exec`、`execFile*`、`spawn*` 明确允许。
  - 保留并强化 AC-SEC-008 既有断言：`src/core/` 零 child_process；`native.ts` 经 `execFile` 调 `--profile fnbox`（`native.ts:40,111`）；SSH 远程命令仅经 `ssh-exec.ts:86`、`firewall.ts:77` 的 `client.exec` 受控桥。
  - 改动行 ID：**AC-001、AC-SEC-008**（AC-SEC-008 为主要重写，AC-001 同步语义与样本要求）。
- **M-02（RG-006）**：验证命令改为 `npm run build` 后 `test -s app/server/dist/index.js && test -s app/server/public/index.html`，追加 `test -d app/server/public/assets` 与 `ls -l app/server/dist/index.js app/server/public/index.html`；预期结果改为两产物存在且大小 >0、构建无报错；操作步骤/预期/证据三处已同步删除 `web/dist/index.html` 表述（仅保留一句“不得再引用 `web/dist/index.html`（该目录不存在）”的否定性说明）。已只读核实 `web/vite.config.ts:13` outDir=`app/server/public`、`app/server/public/index.html`+`assets/` 存在、`app/server/dist/index.js` 存在、`web/dist/` 不存在。
  - 改动行 ID：**RG-006**。

### 建议项 N-01~N-06 处理（全部采纳）

- **N-01（RG-001）采纳**：措辞改为“基线 33 个单元测试文件（`ls tests/unit/*.test.mjs` 实测 33）+ 实施阶段新增 `security-static.test.mjs` 共 34 个文件全部通过”；断言 `# fail 0` 且 `# tests` 计数与 `node -e` 只读计数一致。改动行 ID：RG-001。
- **N-02（AC-SEC-002/003）采纳**：探针 body 由 `{"theme":"dark"}` 改为合法载荷 `{"mode":"dark"}`（已读 `src/domain/theme.ts:34-44,73-76` 确认 `normalizeUiTheme` 识别 `mode`、`saveUiTheme` 写顶层 `uiTheme` 字段，`src/core/settings.ts:19,52-54` 确认 GET /api/v1/settings 回读 `uiTheme`）；断言改为请求前后 `j.data.uiTheme` 深比较一致，保证唯一拒绝原因是 CSRF。改动行 ID：AC-SEC-002、AC-SEC-003。
- **N-03（AC-SEC-003）采纳**：审计断言改为“错误 CSRF 请求后当日 audit JSONL 行数与内容哈希无新增（CSRF 失败先于任何写/审计）”，并保留“无 `settings.update` 的 `plan.apply` 成功记录”作为补充；明确注明直接 `/api/v1/settings/theme` 端点走 `saveUiTheme`、不经 `applyPlan`，本就不写 `plan.apply`，避免措辞失真。改动行 ID：AC-SEC-003。
- **N-04（AC-SEC-006）采纳**：矩阵显式授权实施阶段对 `tests/integration.test.mjs` 的 `before` 钩子（`:27-35`）做**最小 env 增强**——显式 `TRIM_DATA_ACCESSIBLE_PATHS=path.join(tmp,'var')` 并清空 `TRIM_PKGHOME`/`TRIM_DATA_SHARE_PATHS`，确保 `ALLOWED_ROOTS`（`src/config.ts:43`）不含 `/etc`；不得修改既有断言/用例。同时保留备选方案：测试内 `import { ALLOWED_ROOTS } from '../app/server/dist/config.js'` 读取实际根目录后条件分支断言。矩阵范围说明由“仅末尾追加”更新为“末尾追加 + 必要的 before 钩子 env 最小增强”。改动行 ID：AC-SEC-006（另同步更新矩阵顶部范围说明与 RG-003 前置）。
- **N-05（AC-SEC-009）采纳**：`mode='unavailable'` 分支追加 `runtime.available===false` 联合断言（已核对 `src/domain/restic-backup.ts:43-49` 字段定义），`mode='docker'` 分支断言 `available===true`。改动行 ID：AC-SEC-009。
- **N-06（AC-001）采纳**：明确合成违规样本自检载体为内存字符串（或 `os.tmpdir()` 临时文件），三类违规样本 `exec('rm '+x)`、`shell: true`、模板字符串首参 `` exec(`rm ${x}`) `` 每类命中计数 ≥1；允许形态负样本（`client.exec(`、正则 `.exec(`、`execFile(`、`spawnSync(`、字符串内 `require('node:child_process')`）命中 0。改动行 ID：AC-001。

### 修订后自检（只读，未跑 build/test）

- 数据行仍为 **17 行**（AC-001 + AC-SEC-001~009 + RG-001~007），ID 唯一无重复；10 列表头齐全，awk 按 `|` 分段均为 12 段（已修复 AC-SEC-008 与 RG-001 单元格内两处字面竖线，改为文字描述/`node -e` 计数，避免破坏表格列）。
- 17 行状态全部为“未开始”，证据列全部留空；无“通过”字样误写（状态枚举说明行除外）。
- 无残留 `web/dist/index.html` 正向引用（仅 RG-006 保留一句“不得再引用”的否定说明）；M-01/M-02/N-01~N-06 关键词与断言均已落地。
- 引用命令均为 `package.json` 真实 scripts（typecheck/build/build:web/test:unit/test:contract/test:integration/test:ui/test）或仓库真实文件/实施阶段新增文件（`tests/unit/security-static.test.mjs`）；未臆造 lint 脚本。

### 未改源码声明与下一步

- 本轮未修改任何源码/测试/脚本/配置/文档（仅写 `ACCEPTANCE.md`、`PROGRESS.md`）；未做 git 写操作；未安装依赖；未运行 build/test（未写 dist）；未触碰 `docs/assets/task-b-nas-*.png`（29 张未跟踪截图原样保留）。
- 现已停止在第 4 步矩阵修订，等待独立验收代理复审（第 4 步复审）；复审通过前不得进入第 5 步实施。

---

## 第 2 轮 · 第 5 步实施（IMP-001，实施代理自检 → 触发冻结红线，停止于 AC-SEC-008 矩阵分组冲突）

- 时间：2026-12-13（Asia/Shanghai）；本轮依据已通过第 4 步复审的 `ACCEPTANCE.md`（17 行，第 8 节复审通过版）实施 IMP-001。**本轮在静态扫描器（AC-001/AC-SEC-008）自检通过后，因发现 AC-SEC-008 矩阵 prose 分组与源码事实冲突（属冻结红线“验收标准本身需变更”）而停止，未进入集成用例实施，未进入第 6 步验收。**

### 一、本轮改动文件（均在允许写入范围内）

1. **新增 `tests/unit/security-static.test.mjs`**（零依赖，仅 `node:test`/`node:assert`/`node:fs`/`node:path`）：语句级静态扫描器 + 5 个 `node:test` 子测试（AC-001 合成样本、AC-001 src 违规数组为空、AC-SEC-008 core 零用法、AC-SEC-008 白名单三组特征与本地导入集合、AC-SEC-008 native profile）。
2. **新增 `tests/reports/` 目录与 3 份 `-selfcheck` 日志**（未使用无后缀文件名，避免覆盖独立验收代理第 6 步将写的 `imp-001-<ID>.log`）：
   - `tests/reports/imp-001-AC-001-selfcheck.log`
   - `tests/reports/imp-001-AC-SEC-008-selfcheck.log`
   - `tests/reports/imp-001-RG-001-selfcheck.log`（RG 行本轮仍“未开始”，仅作单元回归补充证据）
3. **更新 `PROGRESS.md`**（本文件，追加本节）。
4. **更新 `IMPROVEMENTS.md`**：IMP-001 状态由“待做”改为“进行中（第 5 步实施中冻结：AC-SEC-008 矩阵分组待修订）”。
5. **更新 `ACCEPTANCE.md`**：仅 AC-001 行状态由“未开始”改为“待验收”并填 selfcheck 证据；**AC-SEC-008 及 AC-SEC-001~007/009、RG-001~007 均保持“未开始”**（AC-SEC-008 因冻结未自签；集成 AC 未实施）。

> 未修改 `tests/integration.test.mjs`（仍为基线 447 行，before 钩子未动）；未修改 `src/`、`web/`（含 `web/src`）、`scripts/`、`package.json`、`package-lock.json`、`docs/`、`AI_AGENT.md`、`ACCEPTANCE_REPORT.md`；未做任何 git 写操作；未安装依赖；未运行 `npm run build`（直接复用现有 `app/server/dist`）；未触碰 `docs/assets/task-b-nas-*.png`。

### 二、子功能自检命令 / 退出码 / 日志

| AC / 子功能 | 自检命令 | 退出码 | 结果摘要 | 日志 |
|---|---|---|---|---|
| AC-001（合成样本 + src 违规数组） | `node --test tests/unit/security-static.test.mjs` | 0 | 5/5 子测试 pass、`# fail 0`；AC-001 两类子测试（合成三类违规各命中、五类允许负样本零命中；`src/**/*.ts` 违规数组为空）通过 | `tests/reports/imp-001-AC-001-selfcheck.log` |
| AC-SEC-008（core/白名单/native） | 同上（同一次运行） | 0 | 5/5 pass；`src/core/` 零 child_process；native.ts 含 `execFile`+`--profile fnbox`；白名单 12 文件存在、三组通道特征断言通过（**分组口径见第三节冻结说明**） | `tests/reports/imp-001-AC-SEC-008-selfcheck.log` |
| RG-001（单元回归，补充） | `npm run test:unit`（`node --test tests/unit/*.test.mjs`） | 0 | `ls tests/unit/*.test.mjs | wc -l` = **34**（基线 33 + 新增 1）；`# tests 115 / # pass 115 / # fail 0`，新文件被通配纳入且未破坏既有 33 文件 | `tests/reports/imp-001-RG-001-selfcheck.log` |

- 集成类 AC-SEC-001~007、AC-SEC-009：**本轮未实施、未运行**（冻结，见第三节），故无 `imp-001-AC-SEC-*.log`；`npm run test:integration` 未执行，`tests/integration.test.mjs` 零改动，RG-003 既有集成用例不受影响（待恢复后全量回归）。

### 三、冻结原因：AC-SEC-008 矩阵 prose 分组与源码事实冲突（验收标准本身需变更）

- **矩阵现状（第 4 步复审通过版 AC-SEC-008 操作步骤第 2 步）**：把 `src/domain/fnos-firewall.ts` 列入“组 L 本地子进程 7 文件”，并断言其 `cp.execFileSync` 命名空间调用允许；组 M 仅列 users/storage/shares 三个 monitor。
- **实施时语句级复核的源码事实（只读，未改 src）**：`src/domain/fnos-firewall.ts` 顶层导入（`:1-10`）**不含** `node:child_process`；文件内仅有的 `require('node:child_process')`（`:501`、`:857`）与 `cp.execFileSync`（`:524-526`、`:877-879`）**全部位于** `const jsSource = \`...\`` 远程 SSH 脚本模板字符串内（模板分别起于 `:499`、`:855`，止于 `:595`、`:883`）；随后 `Buffer.from(jsSource,'utf8').toString('base64')`（`:596`、`:884`）并拼 `` `echo ${scriptB64} | base64 -d | node - ${payloadB64}` ``（`:597`、`:885`），经 `execSshCommand`/`execOnPrivilegedSshHost` 投递（`:609`、`:893`，另一构造器在 `:449`、`:451`）。即它与三个 monitor 同属**组 M 远程 SSH 脚本载荷**，而非组 L 本地导入。
- **语句级真实分组（扫描器实测，`localImport` 集合）**：组 L 本地 **6** 文件 = `adapters/t2.ts`、`adapters/native.ts`、`domain/restic-backup.ts`、`domain/docker-compose.ts`、`domain/access-map.ts`、`domain/site-extras.ts`（均为 `execFile`/`spawnSync` 参数数组形态，已逐个只读核实）；组 S SSH 桥 **2** = `domain/ssh-exec.ts`（`client.exec` 在 `:86`）、`domain/firewall.ts`（`:77`）；组 M 远程载荷 **4** = `domain/users-monitor.ts`、`domain/storage-monitor.ts`、`domain/shares-monitor.ts`、`domain/fnos-firewall.ts`。总数仍为 12。
- **与矩阵预期的差异**：矩阵 AC-SEC-008 步骤 2/步骤 4 的枚举与计数（组 L 7、组 M 3，且要求 fnos-firewall 有本地导入与 `cp.execFileSync`）与语句级语义及真实文件内容不符；若按字面断言“fnos-firewall 本地导入=true”，扫描器要么误报模板内载荷（违背 M-01“先屏蔽模板/字符串再语句级匹配、避免朴素正则误报”），要么需要修改 `src/`（禁止）。这触发任务书冻结红线“**验收标准本身需变更**”。
- **已采取的处置（仅测试代码，未改矩阵断言正文）**：扫描器测试按 M-01 要求的语句级真实语义实现并 5/5 自检通过（`tests/unit/security-static.test.mjs` 顶部注释与 test 4 已注明该差异）；但**未把 AC-SEC-008 行标记为“待验收”**（避免自签与批准版矩阵不一致的口径），该行保持“未开始”。
- **建议的第 4 步矩阵修订（供上层/独立验收代理决策，本轮不自行改 ACCEPTANCE 断言）**：AC-SEC-008 步骤 2 组 L 由 7 改为 6（移除 fnos-firewall），步骤 4 组 M 由 3 改为 4（补入 `src/domain/fnos-firewall.ts`，证据为模板字符串载荷 + `base64 -d`/`node -` + `execSshCommand`/`execOnPrivilegedSshHost` 投递）；AC-001 判定语义与其余断言不变。修订复审通过后，恢复实施集成用例（AC-SEC-001~007、AC-SEC-009）并对 AC-SEC-008 行回填“待验收”。

### 四、扫描器失败与修复记录（均只改测试代码，未改 src；共 4 轮修复，非同一问题重复 3 次）

1. 首跑（`/tmp/sec-static-run.log`，3 pass / 2 fail）：缺陷①把白名单内合法本地 `import` 误计为 AC-001 违规（`violations` 非空）；缺陷②`localImport` 对命名导入（`import { execFile } from 'node:child_process'`）漏判（仅收 default 别名）。修复：import/require 命中只置 `hasLocalImport` 布尔标志、不再 push 违规；返回 `localImport=hasLocalImport`。
2. 二跑（`/tmp/sec-static-run2.log`，4 pass / 1 fail）：`fnos-firewall.ts` 未出现在本地导入集合——经只读核实其 `require` 位于模板字符串内（本就不应计本地导入），由此暴露第三节矩阵分组错误；测试断言改为语句级真实分组（L=6 / M=4）。
3. 三跑（`/tmp/sec-static-run3.log`，4 pass / 1 fail）：`adapters/t2.ts` 经 `promisify(execFile)` 包装后以 `run(...)` 调用，无 `execFile(` 直接括号，`hasAllowedCall` 误判 false；修复为代码区出现允许符号（`execFile*`/`spawn*`，含 promisify 引用与命名空间调用）即置 true，禁止调用仍由 `violations` 兜底。
4. 四跑（`/tmp/sec-static-run4.log`，4 pass / 1 fail）：`domain/ssh-exec.ts` 的 `client.exec(`（`:86`）特性标志基于 `masked` 文本，masker 对模板/引号组合状态失步导致漏判；修复为受控通道**结构特征**（`client.exec`、`execOnPrivilegedSshHost/execOnPreferredSshHost/execSshCommand`、`base64 -d`+`node -`、允许符号）基于原始 `code` 检测，而**违规检测**（exec/execSync/shell:true）仍严格基于 masked 语句级匹配。
5. 五跑（`/tmp/sec-static-run5.log`）：**5/5 pass、exit 0**。

### 五、待办与状态

- **冻结 IMP-001**：等待上层/用户/独立验收代理就 AC-SEC-008 矩阵 prose 分组（L6/M4）作出决策并完成第 4 步复审修订；恢复后再实施 `tests/integration.test.mjs` 末尾追加 AC-SEC-001~007、AC-SEC-009 及 N-04 授权的 before 钩子最小 env 增强（本轮未动该文件）。
- AC-001 已自检通过并在 `ACCEPTANCE.md` 标“待验收”（**未写“通过”**，最终由独立验收代理第 6 步判定）；AC-SEC-008 与全部集成 AC、RG 行保持“未开始”。
- 本轮未运行第 6 步验收（实施代理不得自证通过），未开始 IMP-002/003。

---

## 第 3 轮 · 解除冻结与 AC-SEC-008 矩阵修订（用户批准 L6/M4）+ 本地检查点提交

- 时间：2026-12-13（Asia/Shanghai）；本轮仅做**第 4 步矩阵修订 + 本地检查点提交**，不实施集成用例、不跑第 6 步验收。
- **批准来源**：用户在第 3 轮指令中明确“所有都批准、全部完成再停”，批准 AC-SEC-008 事实性修订（组 L 7→6 移除 `src/domain/fnos-firewall.ts`；组 M 3→4 补入 `src/domain/fnos-firewall.ts`；组 S 2 不变；白名单总数仍 12），并允许本地 `ai/improve-*` 分支与按轮次提交（**不 push、不提交无关 png**）。

### 一、AC-SEC-008 修订前后差异（矩阵 prose 与测试、源码三者一致）

| 组 | 修订前（第 4 步复审通过版 prose） | 修订后（用户批准版） | 依据 |
|---|---|---|---|
| 组 L 本地 | 7 文件（含 `fnos-firewall.ts`，称其 `cp.execFileSync` 允许） | **6 文件**：`adapters/t2.ts`、`adapters/native.ts`、`domain/restic-backup.ts`、`domain/docker-compose.ts`、`domain/access-map.ts`、`domain/site-extras.ts`（均 `execFile`/`spawnSync` 参数数组形态）；**移除 `fnos-firewall.ts`** | 语句级扫描器实测 `localImport` 集合恰为这 6 个；`fnos-firewall.ts` 顶层无 `node:child_process` 导入 |
| 组 S SSH 桥 | 2 文件：`ssh-exec.ts`、`firewall.ts`（`client.exec`） | **2 文件不变** | `ssh-exec.ts:86`、`firewall.ts:77` 的 `client.exec(` |
| 组 M 远程载荷 | 3 文件：users/storage/shares-monitor | **4 文件**：users/storage/shares-monitor + **`fnos-firewall.ts`** | `fnos-firewall.ts` 的 `require`（`:501`、`:857`）与 `cp.execFileSync`（`:524-526`、`:877-879`）位于 `const jsSource=\`...\`` 模板内（`:499-595`、`:855-883`），经 `base64 -d` 解码后 `node -` 由 `execSshCommand`/`execOnPrivilegedSshHost` 投递（`:596-597`、`:609`、`:884-885`、`:893`） |
| 总数 | 12 | **12（L6+S2+M4）** | 白名单并集不变 |

- **稳定特征口径**：组 M 断言改为扫描器实际使用的函数名 + 子串特征（代码区含 `execOnPrivilegedSshHost(`/`execOnPreferredSshHost(`/`execSshCommand(`，且源码含 `base64 -d` 与 `node -` 子串），**不依赖易漂移行号**；矩阵单元格内不书写 ASCII 竖线（已校验 10 列）。
- **保留断言**：`src/core/` 零 child_process；`native.ts` 经 `execFile` 调白名单 profile（含 `--profile fnbox`）；SSH 远程命令仅经 `ssh-exec.ts`/`firewall.ts` 的 `client.exec` 受控桥；组 L 禁止 `exec/execSync` 字符串调用；`client.exec`、正则 `.exec`、`execFile*`、`spawn*`、字符串/模板内远程载荷均不误报。
- **测试同步**：`tests/unit/security-static.test.mjs` 顶部注释与分组常量清理为 `GROUP_L_LOCAL`(6)/`GROUP_S`(2)/`GROUP_M_REMOTE`(4)、`WHITELIST = L6+S2+M4`（纯注释/常量重构，断言行为不变）；重跑 `node --test tests/unit/security-static.test.mjs` 仍 **5/5 pass、exit 0**。
- **AC-001 不变**：判定语义（语句级屏蔽 + 禁止 `exec/execSync`/`shell:true` + 三类合成样本/五类负样本）与合成样本要求保持原样；仅证据列指针补注“第 3 轮解除冻结”。

### 二、状态分布（修订后自检）

- 17 个数据行、10 列、ID 唯一；状态分布：**待验收 1（AC-001，实施自检已过，待独立验收代理第 6 步正式判定）、未开始 16**。
- **AC-SEC-008 本轮保持“未开始”**（矩阵修订待全新独立验收代理第 4 步复审通过后，下一阶段再置“待验收”）；AC-SEC-001~007/009 与 RG-001~007 均“未开始”；证据列除 AC-001 的 `-selfcheck` 日志外均为空，未写“通过”。

### 三、Git 检查点（仅本地，禁止 push）

- 分支：由 `feat/fnbox-ai-batch` 创建并切换到 **`ai/improve-imp-001`**（若已存在则直接切换）。
- 仅用显式路径 `git add` 提交：`AI_AGENT.md`、`ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md`、`IMPROVEMENTS.md`、`PROGRESS.md`、`tests/unit/security-static.test.mjs`；**未使用 `git add -A`/`git add .`**。
- 提交信息：`chore(imp-001): 安全红线强验证测试矩阵修订 L6/M4 与静态扫描器`；**未 push**。
- `docs/assets/task-b-nas-*.png`（31 张截图）未提交；`tests/reports/*.log` 被 `.gitignore` 的 `*.log` 规则忽略，属正常，未强制添加。

### 四、边界声明

- 本轮**未修改** `tests/integration.test.mjs`（仍 447 行基线，集成用例下一阶段实施）；未运行第 6 步验收；未把任何条目标记为“通过”；未开始 IMP-002 及以后；未修改 `src/`、`web/`、`scripts/`、`package.json`、`package-lock.json`、`docs/`；未安装依赖。
- 现已停止，等待全新独立验收代理对 AC-SEC-008 矩阵修订做第 4 步复审。

---

## 第 4 轮 · IMP-001 集成安全用例实施与自检（第 5 步剩余实施）

- 时间：2026-12-13（Asia/Shanghai）；前置：全新独立验收代理 B1 已在 `ACCEPTANCE_REPORT.md` 第 9 节对 AC-SEC-008 L6/M4 修订判【通过】（0 必须修改项）。本轮**只改测试与三份 md**：`tests/integration.test.mjs`、`ACCEPTANCE.md`、`PROGRESS.md`、`IMPROVEMENTS.md`；未改 `src/`、`web/`、`scripts/`、`package.json`、`package-lock.json`。
- 分支：`ai/improve-imp-001`（HEAD 起点 `da17025`）；仅本地检查点提交，**不 push**。

### 一、新增集成用例清单（node:test，复用 req()/cookie/csrf/tmp 与 before/after 夹具，不新起服务、不改端口 18700+pid%100）

| AC ID | 用例名（TAP ok 序号） | 关键断言与本机实测 |
|---|---|---|
| AC-SEC-001 | 安全红线：未认证请求 401（ok 14） | 裸 `fetch`（无 x-trim-* 头、无 Cookie）GET `/api/v1/nav`、`/api/v1/audit/export` 均 **401 FNBOX_UNAUTHORIZED**；audit/export 响应 `ok===false` 或 `data` 非数组，无审计行数组。 |
| AC-SEC-002 | 安全红线：缺失 CSRF 写请求 403 且 uiTheme 不变（ok 15） | 带 Cookie 不带 `X-Fnbox-Csrf`：POST `/api/v1/settings/theme` body `{"mode":"dark"}` 与 POST `/api/v1/restic/repos` body `{}` 均 **403 FNBOX_FORBIDDEN**；请求前后 GET `/api/v1/settings` 的 `uiTheme` 深比较相等（CSRF 先于落库）。 |
| AC-SEC-003 | 安全红线：错误 CSRF 403 且当日审计无新增（ok 16） | 正确 Cookie + 错误 `X-Fnbox-Csrf: wrong-token` POST theme → **403**；`uiTheme` 不变；当日 `var/audit/*.jsonl` 行数 **23→23**、全部文件内容 sha256 快照前后一致（CSRF 失败先于写/审计）。 |
| AC-SEC-004 | 安全红线：非管理员覆盖头 403 且计划不新增（ok 17） | `req()` 默认头之后覆盖 `x-trim-isadmin:0`：GET `/api/v1/firewall` 与 POST `/api/v1/plans`（合法 settings.update body、带 CSRF）均 **403 FNBOX_FORBIDDEN**；GET `/api/v1/plans` 列表数 **5→5**，无新增计划。 |
| AC-SEC-005 | 安全红线：不存在计划 apply 404 且无 plan.apply 审计（ok 18） | 管理员会话 POST `/api/v1/plans/PL-NO-SUCH-ID-0000/apply` body `{"expectedVersion":"x"}` 带 CSRF → **404 FNBOX_NOT_FOUND**；审计逐行扫描无 `action=plan.apply` 且 `detail.planId=PL-NO-SUCH-ID-0000`。 |
| AC-SEC-006 | 安全红线：路径遍历 400/越权绝对路径 403 且无 root: 泄露（ok 19） | N-04 env 增强后：`files/download?path=../../../../etc/passwd`（URLSearchParams 编码）→ **400 FNBOX_BAD_REQUEST**；`files/download?path=/etc/passwd` → **403 FNBOX_FORBIDDEN**；`files/content?path=../../etc/passwd` → **400 FNBOX_BAD_REQUEST**；三个响应 JSON 均不含 `root:`。 |
| AC-SEC-007 | 安全红线：plan.apply 审计哈希链完整且 412 无成功 apply（ok 20） | 建 settings.update 计划（`params.theme=dark`）并用正确 `expectedVersion` apply → 200 `state=applied`；读 `tmp/var/audit/*.jsonl` 逐行解析：存在 `action=plan.apply`、`actor=seven`、`detail.planId` 匹配；每条 `hash` 为 64 位 hex、含 `prevHash`，首条 `prevHash=GENESIS`，其后逐条等于上一条 `hash`（实测链 **25 条**衔接）；另一计划用错误 `expectedVersion` apply → **412**，无对应成功 `plan.apply`（`plan.create` 仍在）。 |
| AC-SEC-009 | 安全红线：能力缺失降级明确且不伪造数据（ok 21） | GET `/api/v1/capabilities` 取 t3；GET `/api/v1/restic/status` 200，`runtime.mode∈{docker,unavailable}`、`repos/jobs` 为数组；本机实测 `mode=unavailable`、`available=false`、`reason` 非空；`t3.ok=false` 时 GET `/api/v1/docker/containers` → **503 FNBOX_CAPABILITY** 且 `ok=false`、`data` 非数组；响应无 mock/demo/fake 容器标识。用例按实际 capabilities 分支断言，未假设必有 docker。 |

- 用例名均含矩阵 ID 与中文语义；未改动既有 13 个用例的断言/语义，仅在文件末尾追加并在 `before` 钩子做最小 env 增强。

### 二、N-04 before 钩子最小 env 增强（diff 摘要）

- 依据 `src/config.ts:24-43`：`APP_DEST=TRIM_APPDEST`、`DATA_DIR=TRIM_PKGVAR`，`ALLOWED_ROOTS=[env('TRIM_DATA_ACCESSIBLE_PATHS','')||DATA_DIR, APP_DEST, env('TRIM_PKGHOME',''), env('TRIM_DATA_SHARE_PATHS','')].flatMap(x=>x.split(':')).filter(Boolean)`，**config 不强制追加 /etc 系统根**。
- 在 `test.before` 的 spawn env 中**新增 3 个键**（其余 env 与端口/目录逻辑不变）：
  - `TRIM_DATA_ACCESSIBLE_PATHS: path.join(tmp, 'var')`（显式固定授权根）；
  - `TRIM_PKGHOME: ''`（清空宿主继承，避免追加额外根）；
  - `TRIM_DATA_SHARE_PATHS: ''`（同上）。
- 增强后 `ALLOWED_ROOTS` 固定为 `[tmp/var, tmp/app]`（二者均在钩子中 `mkdirSync`），不含 `/etc`；`/etc/passwd` 真实存在 → 越权 403，`../` 遍历在 `safePath` 入口即 400。**未启用矩阵备选的测试内 import `ALLOWED_ROOTS` 分支**（env 方案在本机确定性生效）。

### 三、构建与自检命令、退出码

| 命令 | 退出码 | 结果 | 日志 |
|---|---|---|---|
| `npm run build`（tsc + bundle + build:web，仅写 gitignored `app/server/dist` 与 `app/server/public`） | 0 | 重新生成 `app/server/dist/index.js`（约 2.03MB）与 `app/server/public/index.html`+assets | 控制台输出（未单独归档） |
| `npm run test:integration`（`node tests/integration.test.mjs`） | **0** | **# tests 21 / # pass 21 / # fail 0**（原 13 + 新增 8） | `tests/reports/imp-001-RG-003-selfcheck.log` |
| `npm run test:unit`（`node --test tests/unit/*.test.mjs`） | **0** | **# tests 115 / # pass 115 / # fail 0**（含 `security-static.test.mjs` 5/5） | `tests/reports/imp-001-RG-001-selfcheck.log`（覆盖刷新） |

- 各 AC 独立自检摘录（命令/退出码/对应用例 ok 行/关键 HTTP 状态、error.code、审计摘要）：`tests/reports/imp-001-AC-SEC-001-selfcheck.log` … `imp-001-AC-SEC-007-selfcheck.log`、`imp-001-AC-SEC-009-selfcheck.log`（从 RG-003 完整日志提取，未编造）；AC-SEC-008 沿用 `imp-001-AC-SEC-008-selfcheck.log`（第 3 轮扫描器 5/5）。
- 上述均为**实施自检**，证据列与本记录**不写“通过”**；正式判定由全新独立验收代理 B2 第 6 步执行。

### 四、ACCEPTANCE.md 状态分布（17 数据行、10 列）

- **待验收 10**：AC-001（维持，实施自检已过待 B2 判定）+ AC-SEC-001~009（本轮 9 行，证据列填对应 `-selfcheck.log` 相对路径 + 命令/退出码/关键摘要）。
- **未开始 7**：RG-001~007（第 6 步由独立 B2 执行，本轮未触碰）。
- 未把任何条目置为“通过”。

### 五、遗留失败 / 阻塞

- **无**。8 组目标用例全部 ok；本机无 `/var/run/docker.sock`、restic 走 `unavailable` 分支，AC-SEC-009 已按实际能力分支断言（503 FNBOX_CAPABILITY + 非伪造数组），未假设必有 docker；未发现既有 `src/` 行为与矩阵断言冲突，故**未改 src、未放宽断言、未置任何 AC 为待验收之外的状态**。
- 集成测试确定性：端口沿用 `18700+pid%100`；临时目录 `/tmp/fnbox-it-<pid>` 由 `after` 清理；审计按 `tmp/var/audit/*.jsonl` 读取（测试与服务进程同时区，跨日时 `readAuditRows()` 汇总目录下全部 jsonl）；不依赖外网/NAS/真实 docker。

### 六、边界声明与提交

- 本轮**未修改** `src/`、`web/`、`scripts/`、`package.json`、`package-lock.json`、`docs/`；未安装依赖；未运行第 6 步独立验收；未开始 IMP-002 及以后。
- 仅显式 `git add tests/integration.test.mjs ACCEPTANCE.md PROGRESS.md IMPROVEMENTS.md`（`security-static.test.mjs` 本轮无改动，不 add）；**未使用 `git add -A`/`git add .`**；`tests/reports/*.log` 被 `.gitignore` 忽略、`docs/assets/task-b-nas-*.png`（31 张）未提交；**未 push**。提交信息：`test(imp-001): 增补安全红线集成用例 AC-SEC-001~009 与夹具 env 增强`。
- 现已停止，等待全新独立验收代理 B2 执行第 6 步验收。

---

## 第 5 轮 · 第 6 步独立验收（B2）与第 8 步闭环（IMP-001 完成）

- 时间：2026-12-13（Asia/Shanghai）；分支 `ai/improve-imp-001`，闭环起点 HEAD=`5e8c5a6`（本地提交，未 push）。
- **第 6 步独立验收结果：17/17 行全部「通过」**（AC-001、AC-SEC-001~009、RG-001~007），由全新验收代理 B2 独立重跑并回填 `ACCEPTANCE.md` 状态/证据列；完整报告见 `ACCEPTANCE_REPORT.md` 第 10 节（`## 10. 第 6 步独立验收报告（全新验收代理 B2，2026-12-13）`，最终结论 `# 【通过】IMP-001 第 6 步独立验收：17/17 行全部通过`）。实施代理**未改 B2 任何判定**，仅做只读复核与闭环归档。

### 一、RG-001~007 回归命令 / 退出码 / 关键计数（B2 独立运行，均 exit 0）

| RG | 命令 | 退出码 | 关键计数 / 产物 | 证据日志 |
|---|---|---|---|---|
| RG-001 | `npm run test:unit` | 0 | `# tests 115`/`# pass 115`/`# fail 0`；`tests/unit/*.test.mjs`=34 文件 | `tests/reports/imp-001-RG-001-acceptance.log`（另存 `imp-001-RG-001-unit-acceptance.log`） |
| RG-002 | `npm run test:contract` | 0 | 8/8 子测试 pass、`# fail 0`；35 页/8 组、10 域 46 项体检 | `tests/reports/imp-001-RG-002-acceptance.log`（另存 `imp-001-RG-002-contract-acceptance.log`） |
| RG-003 | `npm run test:integration` | 0 | `# tests 21`/`# pass 21`/`# fail 0`；既有 13 + 新增 8 组 AC-SEC | `tests/reports/imp-001-RG-003-acceptance.log`（另存 `imp-001-RG-003-integration-acceptance.log`） |
| RG-004 | `npm run test:ui` | 0 | U01~U29 共 29 `[PASS]`、`[FAIL] 0`、`[WARN] 0` | `tests/reports/imp-001-RG-004-acceptance.log`（另存 `imp-001-RG-004-ui-acceptance.log`） |
| RG-005 | `npm run typecheck` | 0 | `tsc -p tsconfig.json --noEmit`，error TS 计数 0 | `tests/reports/imp-001-RG-005-acceptance.log` |
| RG-006 | `npm run build` + 产物检查 | 0 | `BUILD_EXIT=0`；`app/server/dist/index.js`、`app/server/public/index.html`、`app/server/public/assets/` 齐备 | `tests/reports/imp-001-RG-006-acceptance.log` |
| RG-007 | `npm test` | 0 | `# tests 144`/`# pass 144`/`# fail 0`（115 unit + 21 integration + 8 contract），security-static 被通配纳入 | `tests/reports/imp-001-RG-007-acceptance.log`（另存 `imp-001-RG-007-npm-test-acceptance.log`） |

- AC 级证据（10 份，均 exit 0）：`tests/reports/imp-001-AC-001-acceptance.log`、`imp-001-AC-SEC-001-acceptance.log` … `imp-001-AC-SEC-009-acceptance.log`（AC-SEC-001~007/009 各独立运行一次 `npm run test:integration`，AC-001/AC-SEC-008 各独立运行一次静态扫描）。
- 17 份规范 `<ID>-acceptance.log` 全部存在；RG 子命令另存的 5 份带后缀日志（RG-001-unit / RG-002-contract / RG-003-integration / RG-004-ui / RG-007-npm-test）为补充证据，不替代规范日志。

### 二、第 8 步闭环动作

1. 只读复核：`git status --short` 仅 `ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md` 修改（B2 回填）+ 未跟踪 `docs/assets/task-b-nas-*.png`；awk 核对 17 个数据行状态列均为「通过」（表头图例与第 3/4 轮历史说明 prose 中的“未开始/失败/阻塞”为模板枚举与历史记录，非当前状态列）。
2. 归档 17/17 通过终态快照到新建 `acceptance/` 目录：
   - `acceptance/ACCEPTANCE-IMP-001.md`（复制自 `ACCEPTANCE.md`，17 行全「通过」终态）；
   - `acceptance/ACCEPTANCE_REPORT-IMP-001.md`（复制自 `ACCEPTANCE_REPORT.md`，含第 8/9/10 节，最终结论 17/17 通过）。
3. 更新 `IMPROVEMENTS.md`：IMP-001 状态置为「已完成（B2 第 6 步 17/17 通过）」，保留历史摘要。
4. 显式路径提交（**禁止 `git add -A`/`git add .`**；不 add 任何 png、不 add `tests/reports/*.log`）：`ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md`、`PROGRESS.md`、`IMPROVEMENTS.md`、`acceptance/ACCEPTANCE-IMP-001.md`、`acceptance/ACCEPTANCE_REPORT-IMP-001.md`；提交信息 `chore(imp-001): 第8步闭环 独立验收17/17通过并归档矩阵与报告`（commit hash 见 git log / 最终回复 C1）。

### 三、IMP-001 最终状态与边界

- **IMP-001 已完成（独立验收通过）**：安全红线强验证测试（静态 shell 扫描器 `tests/unit/security-static.test.mjs` 5/5 + 集成安全用例 8 组）落地，17/17 行由 B2 独立判定通过，RG-001~007 全量回归 exit 0；相对基线 `feat/fnbox-ai-batch...HEAD` 仅改测试/文档，未改 `src/web/scripts/package.json/package-lock.json`（B2 第 10.1 节基线改动核对为空）。
- 本轮闭环**未改 B2 判定与证据**；未 push；`docs/assets/task-b-nas-*.png`（31 张，其中 2 张历史已跟踪、29 张未跟踪）与 `tests/reports/*.log` 均未提交；未开始 IMP-002 实施（IMP-002 第 0~3 步矩阵另起分支 `ai/improve-imp-002`）。

---

## 第 6 轮 · IMP-002 第 0~3 步 · 只读理解与验收矩阵编写（待第 4 步复审）

- 时间：2026-12-13（Asia/Shanghai）；阶段：IMP-002 第 0~3 步（只读理解 + 拆矩阵），**矩阵待全新独立验收代理第 4 步复审，复审通过前不得实施**。
- 分支：先在 `ai/improve-imp-001` 完成 IMP-001 第 8 步闭环提交 **C1=`0f412a4bfc6d9cdfd0af70c2b39208ab1b1ca453`**（6 文件：ACCEPTANCE.md、ACCEPTANCE_REPORT.md、PROGRESS.md、IMPROVEMENTS.md、`acceptance/ACCEPTANCE-IMP-001.md`、`acceptance/ACCEPTANCE_REPORT-IMP-001.md`，839 insertions）；随后从 C1 切出 **`ai/improve-imp-002`**（未切回 `feat/fnbox-ai-batch`），IMP-001 测试作为回归基线保留。
- 批准依据：用户在 IMP-002 轮次指令中明确“已正式批准 IMP-002 进入正式轮次，允许最小改动修改身份/审计红线与公共接口，安全默认不得削弱（未认证拒绝、CSRF、管理员授权、审计链、路径校验、受控通道、降级不伪造必须保留并自动验证）”，并授权连续完成两阶段、分两个提交、不 push。

### 一、第 0 步只读理解（源码事实，文件:行号，HEAD=`0f412a4`）

- **全局身份中间件** `src/server.ts:1181-1187`：`principalOf(req)` 失败时对所有 `/api/` 路由先抛 `FNBOX_UNAUTHORIZED`（401），再 `api()` 分发；未认证 401 由全局兜底，新授权不得绕过（对应 AC-SEC-001）。
- **审计导出** `src/server.ts:1082-1085`：`GET /api/v1/audit/export` 当前**无 `requireAdmin`**；`listJsonlFiles('audit')` 全量（每文件上限 500）后 `send(res,200,{ok:true,data:rows})`。
- **日志搜索** `src/server.ts:1076-1081`：`/api/v1/logs/search` 当前无方法守卫、无 `requireAdmin`；`source` 默认 `events`，白名单 `['events','audit','changes']`，未知 source 抛 `FNBOX_BAD_REQUEST`（400，`:1078`）；`q` 小写子串过滤；`ok(res, rows.slice(-200).reverse())` 信封 `{ok:true,data:[]}`。
- **授权原语** `src/core/identity.ts:101-103`：`requireAdmin(p)` 在 `!p.isAdmin` 时抛 `FNBOX_FORBIDDEN`（403）；`isAdmin` 由 `x-trim-isadmin` 头正则判定（`identity.ts:46`）；集成 `req()` 默认头 `x-trim-isadmin:1`，可经 `opt.headers` 覆盖为 `0`。
- **写入侧敏感性**：`events` 为运行事件遥测 `src/core/store.ts:59-63`（`{ts,kind,message,...data}`，全仓 grep 无 `event(` 调用方，属预留写入器，当前可能为空）；`audit` 为带哈希链的管理员写操作审计 `store.ts:39-51`（actor/action/target/detail/prevHash/hash）；`changes` 为计划执行前后快照 `store.ts:53-57`（actor/target/before/after/planId，可能含配置密文）。
- **并行读取路径（侦察新增）**：`GET /api/v1/pages/audit` 经通用 pages 路由 `src/server.ts:1074-1075`（无 `requireAdmin`）进入 `src/domain/pages.ts:900-908`，向任意已认证用户返回 audit（`:901`）与 changes（`:902`）；而 `pages.ts:812-829` 的 `map`/`logs` 动态页仅读 `events`（IP 聚合、统一事件检索）。
- **前端事实**：`web/src/pages/LogsPage.vue:9-13` 三 Tab（events 系统事件 / audit 操作审计“管理员写操作与哈希链” / changes 配置变更）；`:143` 导出按钮仅 `source==='audit'` 显示；页面未引入 `useSessionStore`/isAdmin；`web/src/api/logs.ts:6-14` 真实调用 logs/search 与 audit/export；`web/src/router/index.ts:26-27` `/logs`、`/audit` 均无 `requiresAdmin` meta、无 `router.beforeEach`（路由守卫归 IMP-006）；`web/src/config/navigation.ts:37-38` audit 隐藏主导航、`:50` logs 为已迁移可见页，导航无 isAdmin 过滤。
- **现有测试**：`tests/integration.test.mjs:493`（IMP-001 AC-SEC-001）仅以裸 fetch 断言未认证 `audit/export` 401；无已认证 `logs/search` 调用；默认管理员 `req()` 不会被新增授权破坏。

### 二、source 区分决策（拟，待第 4 步复审确认）

`logs/search` 存在真实三源区分（`server.ts:1077-1078`），**采用分级授权而非整端点管理员**：

- `audit`、`changes`：敏感源（审计哈希链 / 配置前后快照），仅管理员（`requireAdmin`），非管理员 403 `FNBOX_FORBIDDEN` 且无行数据。
- `events`：运行事件遥测（无 actor 审计哈希、无 before/after 快照），且被未做管理员限制的 `/api/v1/pages/logs`、`/api/v1/pages/map` 消费，故对**已认证用户开放**（非管理员 200、`data` 为数组，空目录为 `[]` 不伪造）。
- `audit/export` 与并行路径 `/api/v1/pages/audit`：仅管理员。
- 未知 source 维持 400 `FNBOX_BAD_REQUEST`（白名单校验先于授权，避免授权差异泄露）。
- 若第 4 步复审认为 events 亦应整端点管理员化，则按复审结论修订矩阵；实施阶段不得自行放宽或收紧。

### 三、第 3 步验收矩阵（覆盖写 `ACCEPTANCE.md`，17 行 10 列，状态全“未开始”）

- ID 清单：**AC-001**（后端授权补齐与最小改动/零依赖）、**AC-002**（本轮不改 web/，UX 守卫归 IMP-006）、**AC-SEC-001~008**（未认证 401 回归、非管理员 export 403、logs/search 敏感源 403+未知源 400、events 分级开放、管理员结构不变、并行 pages/audit 授权〔侦察新增，范围待复审，含“不适用”退路〕、403 无敏感数据/授权先于读取、安全默认不削弱回归）、**RG-001~007**（unit/contract/integration/ui/typecheck/build/npm test）。
- 状态分布：**未开始 17 / 待验收 0 / 通过 0 / 失败 0 / 阻塞 0 / 不适用 0**；证据列全空；每行机器可判定（真实 package.json scripts 或仓库内测试文件、退出码、HTTP 状态码/error.code/响应结构、`tests/reports/imp-002-<ID>.log` 证据路径）。
- 实施阶段计划：新增 IMP-002 集成用例追加到 `tests/integration.test.mjs` 末尾（复用 `req()`/cookie/csrf/tmp，不新起服务、不改端口、不改 IMP-001 既有用例断言）；证据日志 `tests/reports/imp-002-<ID>.log`（实施自检）与 `-acceptance.log`（B2 独立验收）；`*.log` 被 gitignore。
- 允许改动：仅 `src/server.ts` 授权逻辑与公共接口行为（非管理员 200→403），优先复用 `requireAdmin(p)`；不改审计写入格式/哈希链、CSRF、路径校验、受控通道、降级；零新增依赖（若确需依赖须先写理由/版本/锁文件/回滚并停下等批准）。

### 四、文档与提交

- 重置 `ACCEPTANCE_REPORT.md` 为 IMP-002 报告头（保留 `IMP-001 完整验收报告见 acceptance/ACCEPTANCE_REPORT-IMP-001.md（17/17 通过）` 指针）；第 4 步复审与第 6 步验收章节留空，由全新独立验收代理追加，实施代理不代笔结论。
- 更新 `IMPROVEMENTS.md`：IMP-002 状态置“进行中（矩阵已编写，待全新独立验收代理第 4 步复审）”；IMP-001 保持“已完成（B2 第 6 步 17/17 通过）”。
- 显式 `git add ACCEPTANCE.md ACCEPTANCE_REPORT.md PROGRESS.md IMPROVEMENTS.md`（禁止 `-A`/`.`；不 add png、不 add `tests/reports/*.log`）；提交信息 `docs(imp-002): 审计导出与日志搜索管理员授权验收矩阵（第0~3步）`（commit hash 见 git log / 最终回复 C2）。

### 五、边界声明

- 本轮（第 0~3 步）**仅写文档/矩阵**：未改 `src/`、`web/`、`tests/`、`scripts/`、`package.json`、`package-lock.json`；未安装依赖；未运行第 4 步复审或第 6 步验收；未开始 IMP-002 实施；未 push；`docs/assets/task-b-nas-*.png` 与 `tests/reports/*.log` 未提交。
- 现已停止，等待全新独立验收代理对 IMP-002 矩阵做第 4 步复审。

### 六、B3 第 4 步复审【阻塞】与矩阵修订（C3，仅文档/矩阵，未实施）

- 时间：2026-12-13；分支 `ai/improve-imp-002`，修订基线 HEAD=`253d845`（C2）。全新独立验收代理 B3 第 4 步复审结论【阻塞】，报告见 `ACCEPTANCE_REPORT.md` 第 2 节（§2.1~2.9，原文随 C3 一并提交，未改写）。
- **M4-01（必须，pages/audit 并行泄露路径确定纳入，删除“不适用”退路）**：B3 独立证实 `server.ts:1074-1075` 通用 pages 路由无 requireAdmin → `pages.ts:900-908` 返回 audit+changes（含 before/after），`getPage`（`pages.ts:994-1002`）无管理员判定。修订落点：
  - AC-SEC-006 重写为确定性三态：isadmin=0 GET `/api/v1/pages/audit` → 403 `FNBOX_FORBIDDEN` 且响应无“操作审计/变更回放”区块、无 `prevHash/hash/actor/action/target/before/after/planId/deviceUser`；isadmin=1 → 200 且按 getPage 实际 `sections`/type=table/title 断言两区块（不硬编码行数）。
  - id 级精确回归：非管理员 `/api/v1/pages/logs`、`/api/v1/pages/map` 仍 200（events-only，`pages.ts:812-829`），并只读核对后把 `dashboard`（`pages.ts:180-213`，能力降级不影响 200）、`access`（`pages.ts:909-915`，静态文本）列入“仍 200”清单，证明非一刀切。
  - AC-SEC-001 无条件包含 pages/audit 未认证 401；AC-SEC-007 无条件包含 pages/audit 403 无敏感数据。
  - AC-001 写清首选最小实现：在 `server.ts:1074-1075` 调 `getPage` **之前**对 `page[1]==='audit'` 前置 `requireAdmin(p)`，授权先于 `probe`/读文件，不得在 getPage 内事后过滤；断言以 HTTP 三态+无泄露为准，不强制具体代码行。
  - pages.ts:827 导出链接采用最小零 web 方案：pages/audit 非管理员在 getPage 前即 403，其 `:906` 导出动作不渲染；`/api/v1/audit/export` 另有 requireAdmin 双保险；logs 页 `:827` 链接仅为 href、目标端点 403，本轮不服务端隐藏（隐藏须改 pages.ts 另立 AC）；前端按钮隐藏/路由守卫/403 空态归 IMP-006。AC-002 已消除“按钮隐藏”措辞矛盾（N-01），明确 web/ 零 diff、后端 403 兜底。
- **M4-02（必须，events 分级开放写死源隔离与负向断言）**：events 写入器 `store.ts:59-63` 全仓零调用、events 目录与 audit/changes 隔离（`store.ts:74-80`）、当前非敏感，“已认证可读取 events”在补断言后可接受；但 logs/search 对 events 返回整行原始 JSON（`server.ts:1079-1080`）。AC-SEC-004 重写为：
  - 测试在临时数据目录（`TRIM_PKGVAR=tmp/var`）播种一条良性 events 行（唯一 marker `evt-marker-<pid>`，schema `{ts,kind,message,...data}`），并各播种 audit（`audit-marker-<pid>`，字段按 `store.ts:47-50`）与 changes（`change-marker-<pid>`，按 `store.ts:54-56`）标记行；实施阶段优先用既有审计/变更产生路径，直接写 JSONL 须字段齐全。
  - 管理员与非管理员 `source=events` → 200 数组；每条 events 记录不得出现 `prevHash/hash/actor/before/after/planId` 等键，响应不含 audit/changes 播种 marker（源隔离负向断言）。
  - 非管理员 audit/changes → 403 且不含对应 marker；管理员三源 → 200 结构不变；未知 source → 400 保留。
  - 矩阵第二节锁定 events 当前非敏感依据（零写入调用方、目录隔离、固定 schema、`pages.ts:812-826` 仅展示 ts/kind/message），残余 `...data` 整行展开风险由负向断言锁死；未来 event() 写入敏感载荷必须重新评审授权。
- **N 建议采纳情况**：
  - N-01（AC-002 措辞矛盾）：**采纳**，改为 web/ 零 diff、后端 403 兜底、UX 归 IMP-006，并说明 :827 链接不服务端隐藏的裁决。
  - N-02（人工步骤）：**采纳**，删除 AC-002 人工开页步骤，管理员 200 由 AC-SEC-005 集成用例自动断言；本轮无人工步骤。
  - N-03（证据列退出码+关键输出）：**采纳**，每条 AC/RG 证据要求显式写明退出码与 `# tests/# pass/# fail` 或 HTTP 状态+error.code+结构/marker。
  - N-04（logs/search method 守卫）：**采纳并纳入 AC-001/新增 AC-SEC-009**。只读确认框架逐路由判定 method、无统一 405，未匹配在 `server.ts:1171` 抛 404 `FNBOX_NOT_FOUND`；故实施时给 logs/search（`:1076`）补 `&& method==='GET'`，非 GET 落 404，AC-SEC-009 断言 POST 404 且不返回数据、GET 仍 200；前端 `web/src/api/logs.ts:6-10` 仅 GET 无回归。
  - N-05（AC-SEC-007 审计行数不得硬编码）：**采纳**，改为非管理员 403 请求前后 audit/changes 目录行数与 sha256 内容哈希恒等（零写入不变量），不硬编码固定条数；哈希链衔接/字段完整/目标 planId/412 无成功 apply 等不变量由 IMP-001 RG-003 集成用例持续覆盖，本 AC 不重复硬编码。
- **矩阵变更**：17 行 → **18 行**（新增 AC-SEC-009 承接 N-04）；ID 清单 AC-001、AC-002、AC-SEC-001~009、RG-001~007；状态分布全“未开始”18/18，证据列空（第 4 步复审时点）；10 列、单元格无 ASCII 竖线、命令真实可复现、证据日志 `tests/reports/imp-002-<ID>.log`。
- **提交与边界**：显式 `git add ACCEPTANCE.md ACCEPTANCE_REPORT.md PROGRESS.md IMPROVEMENTS.md`（`ACCEPTANCE_REPORT.md` 含 B3 第 2 节原文，原样提交不改写）；提交信息 `docs(imp-002): 按B3复审修订矩阵 补pages-audit授权与events源隔离断言`（hash 见最终回复 C3）。本轮**未改** `src/`、`tests/`、`web/`、`package.json`、`package-lock.json`；未安装依赖；未进入第 5 步实施；未 push；png 与 `tests/reports/*.log` 未提交。修订后停止，等待 B3 复审。

## 第 7 轮 · IMP-002 第 5 步实施与自检（后端授权 + 集成测试，待 B4 第 6 步验收）

- 时间：2026-12-13（Asia/Shanghai）；分支 `ai/improve-imp-002`，实施基线 HEAD=`67f737e`（C3，B3 第 3 节判【通过】0 必须修改项）。本轮严格按 C3 矩阵 18 行实施，**仅改 `src/server.ts` 与 `tests/integration.test.mjs`**；未改 `web/`、`scripts/`、`package.json`、`package-lock.json`、审计写入/哈希链/CSRF/路径校验/降级逻辑；零新增依赖。

### 一、源码最小改动（`src/server.ts`，diff 见 `tests/reports/imp-002-AC-001-selfcheck.log`）

1. `GET /api/v1/audit/export`（`:1082`）：handler 首行、读取审计文件**之前**加 `requireAdmin(p)`（复用 `src/core/identity.ts:101-103`，非管理员抛 403 `FNBOX_FORBIDDEN`）；既有 `{ok:true,data:rows}` 结构与 content-type 不变。
2. `GET /api/v1/logs/search`（`:1076`）：路由条件补 `&& method === 'GET'`（N-04/AC-SEC-009，非 GET 不进入处理器，落 `server.ts:1171` 既有 404 `FNBOX_NOT_FOUND`）；source 白名单校验（`:1078`，未知 400）之后、`listJsonlFiles/readJsonl`（`:1079`）之前加 `if (src !== 'events') requireAdmin(p);`（audit/changes 仅管理员，events 对已认证用户开放）；events 默认值、q 过滤、`slice(-200).reverse()` 与返回结构不变。
3. 通用 pages 路由（`:1074-1075`）：在调用 `getPage(...)` **之前**加 id 级守卫 `if (page[1] === 'audit') requireAdmin(p);`（M4-01/AC-SEC-006，授权先于 `probe`/读文件，不在 getPage 内事后过滤）；其余 page id（logs/map/dashboard/access 等）不拦截。
4. 未改全局身份中间件（`server.ts:1181-1187` 未认证 `/api/` →401）、CSRF 中间件、`src/core/store.ts` 审计写入/哈希链、`fs-safe`、降级分支。

### 二、新增集成用例（`tests/integration.test.mjs` 末尾追加 9 个，复用 req()/tmp/已启动服务，不新起服务、不改 before/after 夹具语义）

| 用例（TAP ok 序号） | 映射 AC | 关键断言 |
|---|---|---|
| IMP-002 AC-SEC-001（ok 22） | AC-SEC-001 | 裸 fetch 对 audit/export、logs/search 三源、pages/audit 均 401 `FNBOX_UNAUTHORIZED`，无数据/sections |
| IMP-002 AC-SEC-002（ok 23） | AC-SEC-002 | isadmin=0 对 audit/export、logs audit/changes 均 403 `FNBOX_FORBIDDEN`，data 非数组、无 prevHash |
| IMP-002 AC-SEC-003（ok 24） | AC-SEC-003 | 管理员 export 与 logs 三源 200 数组；未知 source=bogus 400 `FNBOX_BAD_REQUEST` |
| IMP-002 AC-SEC-005（ok 25） | AC-SEC-005 | export 26 行 ts/actor/action/hash(64hex)/prevHash 结构不变；logs 三源 ≤200 数组 |
| IMP-002 AC-SEC-004（ok 26） | AC-SEC-004 | tmp 播种 evt/audit/change 三 marker；events 非管理员/管理员 200 且无敏感键、无异源 marker；audit/changes 非管理员 403 无 marker、管理员 200 含 marker；未知 source 400 |
| IMP-002 AC-SEC-006（ok 27） | AC-SEC-006 | 非管理员 pages/audit 403 无两区块/敏感字段；管理员 200 含两 type=table 区块；logs/map/dashboard/access 非管理员均 200 |
| IMP-002 AC-SEC-007（ok 28） | AC-SEC-007 | 4 个 403 请求前后 audit 27→27、changes 8→8，行数与 sha256 恒等（零写入，不硬编码条数） |
| IMP-002 AC-SEC-008（ok 29） | AC-SEC-008 | 未认证 401、缺失 CSRF 403、非管理员 firewall 403、路径遍历 400 保持；IMP-001 21 用例随全量回归通过 |
| IMP-002 AC-SEC-009（ok 30） | AC-SEC-009 | 管理员 POST logs/search=404 `FNBOX_NOT_FOUND` 无数组；GET events 仍 200 |

- 播种实现：测试内 `fs.appendFileSync` 写 `tmp/var/events|audit|changes/<UTC日期>.jsonl`，marker 带 `process.pid`（`evt-marker-/audit-marker-/change-marker-<pid>`），audit 行字段按 `store.ts:47-50`（含 64hex hash）、changes 按 `store.ts:54-56`；tmp 随 `test.after` 清理，确定性、不依赖 NAS/docker/外网。

### 三、自检命令与退出码/计数（日志在 `tests/reports/`，`*.log` 被 gitignore）

- `npm run typecheck`：**exit 0**，error TS=0（`imp-002-RG-005-selfcheck.log`）。
- `npm run build`：**exit 0**，`app/server/dist/index.js` 与 `app/server/public/` 产物生成（`imp-002-RG-006-build-selfcheck.log`）。
- `npm run test:integration`：**exit 0**，`# tests 30 / # pass 30 / # fail 0`（IMP-001 21 + IMP-002 9；`imp-002-RG-003-selfcheck.log`）；AC-SEC-001~009 各有 `imp-002-AC-SEC-00<ID>-selfcheck.log`。
- `npm run test:unit`：**exit 0**，`# tests 115 / # pass 115 / # fail 0`（`imp-002-RG-001-selfcheck.log`）。
- `npm run test:ui`（AC-002）：**exit 0**，`FAIL: 0 / WARN: 0`、综合 100/100（`imp-002-AC-002-selfcheck.log`）；`npm run build:web` exit 0；`git diff --name-only -- web/` 为空。
- AC-001 证据：`imp-002-AC-001-selfcheck.log`（typecheck/build 退出码、package.json/lock diff 为空、src/server.ts diff）。
- 未单独运行 `test:contract`（RG-002）与全量 `npm test`（RG-007），按矩阵留待 B4 第 6 步独立执行；RG-001~007 在 ACCEPTANCE.md 保持“未开始”。

### 四、AC 状态与边界

- ACCEPTANCE.md：AC-001、AC-002、AC-SEC-001~009 共 **11 行置“待验收”**（证据列填 selfcheck 日志路径+命令/退出码/关键摘要，**未标“通过”**）；RG-001~007 保持“未开始”。
- 遗留问题：无；9 个新增用例与 IMP-001 21 用例全部通过，无失败 AC。
- 合规：未改 `web/`、`scripts/`、`package.json`、`package-lock.json`；零新增依赖；未 push；`docs/assets/task-b-nas-*.png` 与 `tests/reports/*.log` 未提交；`test.after` 已 kill 服务，`ss` 确认无 1870x 监听、无残留 `node app/server/dist/index.js` 进程。
- 提交：显式 `git add src/server.ts tests/integration.test.mjs ACCEPTANCE.md ACCEPTANCE_REPORT.md PROGRESS.md IMPROVEMENTS.md`（ACCEPTANCE_REPORT.md 含 B3 第 3 节原文，一并提交不改写），提交信息 `feat(imp-002): 审计导出/日志搜索/pages-audit 管理员授权与GET守卫+集成测试`（hash 见最终回复 C4）。提交后停止，等待全新独立验收代理 B4 第 6 步。

---

## 第 8 轮 · 第 6 步独立验收（B4）与第 8 步闭环（IMP-002 完成）

- 时间：2026-12-13（Asia/Shanghai）；分支 `ai/improve-imp-002`，闭环起点 HEAD=`16b93d2`（C4，本地提交，未 push）。
- **第 6 步独立验收结果：18/18 行全部「通过」**（AC-001、AC-002、AC-SEC-001~009、RG-001~007），由全新验收代理 B4 独立重跑并回填 `ACCEPTANCE.md` 状态/证据列；完整报告见 `ACCEPTANCE_REPORT.md` 第 4 节（`## 4. 第 6 步独立验收报告（全新验收代理 B4，2026-12-13）`）。实施代理**未改 B4 任何判定与证据内容**，仅做只读复核与闭环归档。

### 一、RG-001~007 回归命令 / 退出码 / 关键计数（B4 独立运行，均 exit 0，日志在 `tests/reports/`）

| RG | 命令 | 退出码 | 关键计数 / 产物 | 证据日志 |
|---|---|---|---|---|
| RG-001 | `npm run test:unit` | 0 | `# tests 115`/`# pass 115`/`# fail 0` | `tests/reports/imp-002-RG-001-acceptance.log` |
| RG-002 | `npm run test:contract` | 0 | `# tests 8`/`# pass 8`/`# fail 0`（8/8 子测试） | `tests/reports/imp-002-RG-002-acceptance.log` |
| RG-003 | `npm run test:integration` | 0 | `# tests 30`/`# pass 30`/`# fail 0`（IMP-001 21 + IMP-002 9） | `tests/reports/imp-002-RG-003-acceptance.log` |
| RG-004 | `npm run test:ui` | 0 | U01~U29 共 29 `[PASS]`、`[FAIL] 0`、`[WARN] 0` | `tests/reports/imp-002-RG-004-acceptance.log` |
| RG-005 | `npm run typecheck` | 0 | `tsc -p tsconfig.json --noEmit`，error TS 计数 0 | `tests/reports/imp-002-RG-005-acceptance.log` |
| RG-006 | `npm run build` + 产物检查 | 0 | `EXIT_BUILD=0`；`app/server/dist/index.js`、`app/server/public/index.html`、`assets/` 齐备 | `tests/reports/imp-002-RG-006-acceptance.log` |
| RG-007 | `npm test` | 0 | `# tests 153`/`# pass 153`/`# fail 0`（115 unit + 30 integration + 8 contract） | `tests/reports/imp-002-RG-007-acceptance.log` |

- AC 级证据 11 份（均 exit 0）：`tests/reports/imp-002-AC-001-acceptance.log`、`imp-002-AC-002-acceptance.log`、`imp-002-AC-SEC-001-acceptance.log` … `imp-002-AC-SEC-009-acceptance.log`；连同 RG-001~007 共 **18 份规范 `<ID>-acceptance.log` 全部存在**。
- B4 独立活探针：`tests/reports/imp-002-B4-independent-probe.log`，**20 PASS / 0 FAIL（PROBE_FAILURES=0）**，覆盖未认证 401、非管理员 403、管理员 200、pages/audit 两区块、events 分级、未知 source 400、POST 404 等真实 HTTP 行为。

### 二、第 8 步闭环动作（复刻 IMP-001 第 8 步先例，commit 0f412a4）

1. 只读复核：`git status --short` 仅 `ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md` 修改（B4 回填）+ 未跟踪 `docs/assets/task-b-nas-*.png`（29 张）；awk 核对 18 个数据行状态列均为「通过」（表头图例与历史 prose 中的枚举词非当前状态列）。
2. 归档 18/18 通过终态快照到 `acceptance/`（与 IMP-001 同目录）：
   - `acceptance/ACCEPTANCE-IMP-002.md`（复制自根 `ACCEPTANCE.md`，18 行全「通过」终态）；
   - `acceptance/ACCEPTANCE_REPORT-IMP-002.md`（复制自根 `ACCEPTANCE_REPORT.md`，含 B3 第 2/3 节与 B4 第 4 节，最终结论 18/18 通过）。
3. 根目录 `ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md` **保留**（同 IMP-001 先例：C1 未删除/未重置根文件，而是随闭环提交 B2 回填终态），与归档副本一并提交。
4. 更新 `IMPROVEMENTS.md`：IMP-002 状态置为「已完成（B4 第 6 步 18/18 通过）」，保留历史摘要。
5. 显式路径提交（**禁止 `git add -A`/`git add .`**；不 add 任何 png、不 add `tests/reports/*.log`）：`ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md`、`acceptance/ACCEPTANCE-IMP-002.md`、`acceptance/ACCEPTANCE_REPORT-IMP-002.md`、`PROGRESS.md`、`IMPROVEMENTS.md`；提交信息 `chore(imp-002): 第8步闭环 归档验收矩阵/报告并更新PROGRESS/IMPROVEMENTS`（commit hash 见 git log / 最终回复 C5）。

### 三、IMP-002 最终状态、提交链与本地合并

- **IMP-002 已完成（独立验收通过）**：审计导出 `/api/v1/audit/export`、日志搜索 `/api/v1/logs/search`（audit/changes 敏感源）与并行路径 `/api/v1/pages/audit` 补齐管理员授权（CWE-862），logs/search 收敛为 GET；events 对已认证用户开放并以源隔离负向断言锁死；最小 diff 仅 `src/server.ts`（+6/-2）与 `tests/integration.test.mjs`（+233，9 用例），未改 `web/`、`scripts/`、`package.json`、`package-lock.json`，零新增依赖，未触碰审计写入/哈希链/CSRF/路径校验/降级。
- 提交链（分支 `ai/improve-imp-002`，均本地未 push）：C2=`253d845ce62fe8ecbd004cd976015a117c1426bb`（第 0~3 步矩阵）→ C3=`67f737e044c5d435685c5ff5371067730677fa09`（B3 复审修订）→ C4=`16b93d2950e37959f9a6787acf146ba3d85707c8`（第 5 步实施+自检）→ **C5=本轮第 8 步闭环提交**。
- 本地合并回基线（用户已原则批准，**禁止 push**）：`feat/fnbox-ai-batch`（HEAD=`0a84a6b`）此前不含 IMP-001（`git branch --contains 0f412a4` 仅 `ai/improve-imp-001`、`ai/improve-imp-002`），且 `0a84a6b` 即两 ai 分支的 merge-base、feat 无分叉提交；故先 `git merge --no-ff ai/improve-imp-001` 再 `git merge --no-ff ai/improve-imp-002` 到 `feat/fnbox-ai-batch`，预期无冲突；合并提交 hash 与 `git log --oneline -8`/`git status`/`git branch -vv` 见最终回复。
- 本轮闭环**未改 B4 判定与证据**；未 push；`docs/assets/task-b-nas-*.png`（29 张未跟踪）与 `tests/reports/*.log`（gitignore，仅留盘）均未提交；未开始 IMP-003，等待下一步指令。

---

## 第 9 轮 · 第 6 步独立验收（B6）与第 8 步闭环（IMP-003 完成）

- 时间：2026-12-13（Asia/Shanghai）；分支 `ai/improve-imp-003`，闭环起点 HEAD=`ebfd186`（C4，本地提交，未 push）。
- **第 6 步独立验收结果：14/14 行全部「通过」**（AC-001、AC-002、AC-003、AC-SEC-001~004、RG-001~007），由全新验收代理 B6 独立重跑并回填 `ACCEPTANCE.md` 第 9/10 列；完整报告见 `ACCEPTANCE_REPORT.md` 第 7 节（`## 7. 第 6 步独立验收报告（全新验收代理 B6，2026-12-13）`）。实施代理**未改 B6 任何判定与证据内容**，仅做只读复核与闭环归档。
- 全程脉络：第 0~3 步只读侦察后判定方案①（恢复红动作额外口令因子）本轮不可安全最小落地（缺限流/锁定——`FNBOX_RATE_LIMIT` 仅错误码定义零调用、无运行时口令置备入口、口令失败不写审计、改变红动作公共契约并破坏既有集成测试），按用户预授权默认选**方案②对齐**；C2=`3860303` 建 14 行矩阵（全“未开始”）。第 4 步 B5 初审【阻塞】提 M5-01（AC-SEC-004 静态执行图遗漏 sites/certs/media/databases/compose 等链路，须升级函数体/路由片段级断言 + 显式透传白名单）与 M5-02（`README.md:11` 实为 `## 产品定位`、README 全文无 Cookie 名；Cookie 漂移仅 `docs/security.md:11` 且归 IMP-007，不得混入），并建议 M5-03~06；C3=`ff1a1d9` 按 B5 修订矩阵（AC-SEC-004 扩为 6 条直接片段 + 3 组透传白名单 + fnpack 反向锚点 + 变异抽查，AC-002 改逐令牌 grep 与 docs:11/README 双 diff），B5 第 5 节复审判【通过：可进入第 5 步】。第 5 步 C4=`ebfd186` 实施方案②并自检置“待验收”；B6 第 6 步 14/14 通过。

### 一、RG-001~007 回归命令 / 退出码 / 关键计数（B6 独立运行，均 exit 0，日志在 `tests/reports/`）

| RG | 命令 | 退出码 | 关键计数 / 产物 | 证据日志 |
|---|---|---|---|---|
| RG-001 | `npm run test:unit` | 0 | `# tests 119`/`# pass 119`/`# fail 0`（IMP-002 基线 115 + 新增 4；35 个单元文件） | `tests/reports/imp-003-RG-001-acceptance.log` |
| RG-002 | `npm run test:contract` | 0 | `# tests 8`/`# pass 8`/`# fail 0` | `tests/reports/imp-003-RG-002-acceptance.log` |
| RG-003 | `npm run test:integration` | 0 | `# tests 31`/`# pass 31`/`# fail 0`（基线 30 + 新增 AC-SEC-003 用例） | `tests/reports/imp-003-RG-003-acceptance.log` |
| RG-004 | `npm run test:ui` | 0 | 29 `[PASS]`、`[FAIL] 0`、`[WARN] 0`，综合 100 | `tests/reports/imp-003-RG-004-acceptance.log` |
| RG-005 | `npm run typecheck` | 0 | `error TS` 计数 0 | `tests/reports/imp-003-RG-005-acceptance.log` |
| RG-006 | `npm run build` | 0 | tsc + bundle-server + build:web 成功；`app/server/dist/index.js`（2029640B）、`public/index.html`、`assets/`（47 文件）齐备 | `tests/reports/imp-003-RG-006-acceptance.log` |
| RG-007 | `npm test` | 0 | `# tests 158`/`# pass 158`/`# fail 0`（基线 153 + 新增 5） | `tests/reports/imp-003-RG-007-acceptance.log` |

- AC 级证据：`tests/reports/imp-003-AC-001-acceptance.log`、`imp-003-AC-002-acceptance.log`、`imp-003-AC-003-acceptance.log`、`imp-003-AC-SEC-002-acceptance.log`、`imp-003-AC-SEC-003-acceptance.log`、`imp-003-AC-SEC-004-acceptance.log` 共 6 份独立 AC 日志；**AC-SEC-001 由 AC-003 一致性测试用例 ok 1 承载**（B6 报告 7.2 明确，未单开日志）；连同 RG-001~007 共 **13 份 `<ID>-acceptance.log`**。
- B6 独立活探针：`tests/reports/imp-003-B6-probe.log`，**PROBE_EXIT=0、六态全 PASS**（S0 未认证 401 身份层；S1/S2 缺/错口令 403 `FNBOX_FORBIDDEN` 口令门；S3 正确口令 401 门后 T5 `FNBOX_UNAUTHORIZED`，正向证明已越过 `verifyPwd`；S4 空哈希默认关闭到达门后 401；S5 正确口令缺 CSRF 仍 403；S6 非管理员 403；tmp/var 0 个 `.fpk` 副作用）。
- AC-SEC-004 静态执行图：B6 过滤运行 `node --test --test-name-pattern=AC-SEC-004 tests/unit/red-action-consistency.test.mjs` EXIT=0、2/2 pass（主执行图 + 提取器“调用表达式 vs 引用传参”变异负样本）；独立 Read 核对 6 条直接不消费片段与 3 组透传白名单、fnpack 反向锚点 `fnpack-sources.ts:437` 均属实。

### 二、第 8 步闭环动作（复刻 IMP-001/IMP-002 先例）

1. 只读复核：`git status --short` 仅 `ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md` 修改（B6 回填第 9/10 列与第 7 节）+ 未跟踪 `docs/assets/task-b-nas-*.png`（29 张）；awk 核对 14 个数据行状态列均为「通过」（14/14）。
2. 归档 14/14 通过终态快照到 `acceptance/`（与 IMP-001/002 同目录，根文件保留）：
   - `acceptance/ACCEPTANCE-IMP-003.md`（逐字复制自根 `ACCEPTANCE.md`，14 行全「通过」终态）；
   - `acceptance/ACCEPTANCE_REPORT-IMP-003.md`（逐字复制自根 `ACCEPTANCE_REPORT.md`，含 B5 第 4/5 节、实施代理 A 第 6 节、B6 第 7 节，最终结论 14/14 通过）。
3. 根目录 `ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md` **保留**（同 IMP-001/002 先例），与归档副本一并提交。
4. 更新 `IMPROVEMENTS.md`：IMP-003 状态置为「已完成（B6 第 6 步 14/14 通过，C5，归档路径）」，保留历史摘要（方案②对齐、src 零 diff、零新依赖）；IMP-007 行的 Cookie 名误引按范围留待 IMP-007，本轮不改。
5. 显式路径提交（**禁止 `git add -A`/`git add .`**；不 add 任何 png、不 add `tests/reports/*.log`）：`ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md`、`acceptance/ACCEPTANCE-IMP-003.md`、`acceptance/ACCEPTANCE_REPORT-IMP-003.md`、`PROGRESS.md`、`IMPROVEMENTS.md`；提交信息 `chore(imp-003): 第8步闭环 归档验收矩阵/报告并更新PROGRESS/IMPROVEMENTS`（hash 见 git log / 最终回复 C5）。

### 三、IMP-003 最终状态、提交链与本地合并

- **IMP-003 已完成（独立验收通过）**：采用方案②对齐真实口令模型——通用红动作 = 已认证管理员会话 + CSRF + 显式确认词（`confirm=APPLY/YES`），不额外校验应用口令；真实管理员口令门仅保留于 fnpack/应用安装（`src/server.ts:114-118,256-259` → `src/domain/fnpack-sources.ts:434-446`，`adminPasswordOk`/`assertAdminPassword`，空哈希默认关闭、scrypt 兼容旧 64hex SHA-256、错口令先于副作用 403）。改动为 `docs/security.md`、`README.md` 文档对齐 + 删除前端 7 处被忽略的 `adminPassword:'session'` 占位（`web/src/api/files.ts`、`web/src/api/docker.ts`、`web/src/pages/CertsPage.vue`）+ 新增零依赖 `tests/unit/red-action-consistency.test.mjs`（4 用例）与 AC-SEC-003 集成用例；**`src/` 运行时零 diff、零新增依赖、不改公共接口、未削弱 fnpack 口令门**；`docs/security.md:11` Cookie 名漂移按范围归 IMP-007，本轮零 diff。
- 提交链（分支 `ai/improve-imp-003`，均本地未 push）：C2=`38603033fbf5fdc9a2e24ac5cb0c35a9012d16fc`（第 0~3 步矩阵）→ C3=`ff1a1d9c29796f0846c4a69993def69623b35b78`（B5 阻塞后修订、复审通过）→ C4=`ebfd186f4c69dae880f16c82fa67368c3f5bb793`（第 5 步实施 + 自检）→ **C5=本轮第 8 步闭环提交**。
- 本地合并回基线（用户已批准，**禁止 push**）：`feat/fnbox-ai-batch`（合并前 HEAD=`33452da7a1c099f79ded64cc9f0f7173c08ed024`，即 IMP-003 分支 merge-base、feat 无分叉提交）执行 `git merge --no-ff ai/improve-imp-003`，预期无冲突；合并提交 M3 hash 与 `git log --oneline -8`/`git status`/`git branch -vv` 见最终回复。
- 本轮闭环**未改 B6 判定与证据**；未 push；`docs/assets/task-b-nas-*.png`（29 张未跟踪）与 `tests/reports/*.log`（gitignore，仅留盘）均未提交；未进入兄弟 worktree `fnbox-v2-fpk-fix`（`fix/fpk-1.5.0-startup` 待组织者确认后另行合并）；未开始 IMP-004~008，等待下一步指令。

---

## 第 10 轮 · IMP-004a 第 1~8 步闭环（tasks/backups 写路径计划收敛；C2→C3→C3.1→C4→B7→B8→C5→M4，B8 29/29 通过）

> 范围严格限定 IMP-004a：仅收敛 **tasks**（`POST/PATCH/DELETE /api/v1/tasks`）与 **backups**（`POST /api/v1/backups`、`POST /api/v1/backups/:id/verify`）两域共五路由；ssh/hosts、settings/theme、settings/dashboard、reports/run 四组无 RISK 条目路由明确拆为 **IMP-004b（待做，串行下一项）**，本轮不碰。分支 `ai/improve-imp-004a`，基线 feat HEAD=`a7e1138`；全程本地提交、**未 push**、未碰 NAS 与 `fnbox-v2-fpk-fix` worktree。

### 一、提交链与各轮要点（均本地，未 push）

- **C2=`28ef6a9`（第 0~3 步）**：只读侦察 + 建 29 行十列验收矩阵（13 功能 AC + 9 AC-SEC + 7 RG）与报告第 1~3 节；仅改两 md，未写 src/web/tests。
- **C3=`399de48`（B7 第 4 步初审【阻塞】修订）**：按 M7-01（AC-005 前端细化为函数体/标识符级静态断言，明确无浏览器 E2E）、M7-02（AC-SEC-009/007 固定 backup.create 域失败诚实契约）、M7-03（五端点拆独立 AC 行、独立测试名/日志/状态列）修订矩阵，并采纳 4 条非阻塞建议（tasks/run 零 diff 锁、五路由 Idempotency-Key 透传、AC-006 createPlan 正向断言、build:web 仅构建非类型验收）。
- **C3.1=`041ab15`（B7 复审 C3 后澄清）**：按 M7b-01 把 apply 失败响应改为错误信封（`fail()` 无 `data`，HTTP 500/`FNBOX_INTERNAL`），失败计划状态改由 `GET /api/v1/plans/:id` 回读 `state='failed'`；按 M7b-02 明确过滤运行独立进程、自包含自播种、跨 AC 数据不共享；采纳 3 条备注（delete confirm 允许对象/位置参数、AC-002-TD 自造 run 记录、基线计数仅参考由 B8 重跑）。B7 §3.11 总判【矩阵通过】（该节当时未提交，随 C4 一并入库，原文未改）。
- **C4=`13e71876d71003e02cbf999b5f4f1f5965d8e39e`（第 5 步实施 + 自检，状态置“待验收”）**：
  - 后端 `src/server.ts` 五路由改 createPlan-only（保留 URL/方法，执行统一走 `POST /api/v1/plans/:id/apply`），import 收敛（移除五域写符号，保留 `runTask`/`listBackups`）；`tasks/run` 与 GET 路由零改动。
  - `src/domain/plans.ts` 最小补强：`TARGET_KINDS` + `mapDomainError`（400/404/500），apply 域失败先 `state='failed'`+`persist()` 再抛错（不写成功 change/plan.apply 审计），backup.create 域失败补写显式 failed 审计；成功路径语义不变。
  - 前端 `web/src/api/tasks-backups.ts` 新增 10 个 create/apply 函数；`web/src/pages/TasksPage.vue` 改两步流（建计划→预览 summary/impacts→Modal 确认→apply），task.delete 位置参数 `'APPLY'`，保留三 restic token 与 /run。
  - 新增零依赖静态单测 `tests/unit/imp-004a-web-plan-flow.test.mjs`（5 用例）、`tests/unit/imp-004a-plan-convergence.test.mjs`（6 用例）；`tests/integration.test.mjs` 追加 19 个 `IMP-004a <ID>` 用例（自包含、finally 清理、可 `--test-name-pattern` 过滤）。
  - 自检 RG 全绿：unit 130（基线119+11）/contract 8/integration 50（31+19）/ui 29 PASS/0/0/typecheck 0/build 0/`npm test` 188；19 个过滤 AC 独立进程 EXIT=0；日志落 `tests/reports/imp-004a-*-selfcheck.log`（gitignore 仅留盘）。
- **B8 第 6 步独立验收（未 commit，由 B8 回填）**：**29/29 全部通过**，ACCEPTANCE.md 第 9 列全“通过”、第 10 列证据回填；ACCEPTANCE_REPORT.md 新增 §4 第 6 步报告（4.1 总判、4.2 逐行表、4.3 RG 表）；RG-001~007 独立复跑 EXIT=0（unit130/contract8/integration50/ui29/typecheck0/build0/npm test188，与 A 自检一致）；独立活探针 `tests/reports/imp-004a-B8-probe.log` FAILS=0；无 M8 失败/阻塞，无需第 7 步。B8 未改代码/测试/web（C4 起零改动），仅改两 md。
- **C5=本轮第 8 步归档提交**（hash 见 `git log`/最终回复）：复制终态到 `acceptance/ACCEPTANCE-IMP-004a.md`、`acceptance/ACCEPTANCE_REPORT-IMP-004a.md`（沿用 IMP-001/002/003 复制手法，根文件保留），更新 PROGRESS.md 与 IMPROVEMENTS.md（IMP-004a 完成、IMP-004b 待做）。
- **M4=本地合并回 `feat/fnbox-ai-batch`**（`git merge --no-ff ai/improve-imp-004a`，合并前 feat HEAD=`a7e1138` 即 merge-base、无分叉，预期无冲突；合并 hash 见最终回复）。**禁止 push**。

### 二、B8 独立验收证据（第 6 步）

- 29 份逐 AC 独立验收日志：`tests/reports/imp-004a-<ID>-acceptance.log`（13 功能 AC + 9 AC-SEC + 7 RG，路径唯一）。
- B8 独立活探针：`tests/reports/imp-004a-B8-probe.log`（临时 DATA_DIR/端口 curl，FAILS=0）。
- 关键契约独立复核：backup.create 故障注入（`tmp/var/backups` 被普通文件占位）apply 返回 500 错误信封且无 `data`、GET 回读 `state='failed'`、无成功 change/plan.apply 但域内 failed 记录与 backup.create 审计保留、哈希链连续；backup.verify 业务 `result='fail'` 但 apply 成功；五路由 Idempotency-Key 同 key 同一 plan id；审计哈希链与 change 账本成功/失败语义；前端函数体级静态断言与 build:web/test:ui 边界（无浏览器 E2E）。

### 三、第 8 步闭环动作与合规

1. 只读复核：`git status --short` 仅 `ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md` 被 B8 修改（+29 张未跟踪 png）；`git diff --stat` 仅两 md；代码/测试/web 自 C4 起零改动。
2. 归档 29/29 通过终态快照到 `acceptance/`（根文件保留，同 IMP-001/002/003 先例）：`acceptance/ACCEPTANCE-IMP-004a.md`（80 行，逐字复制）、`acceptance/ACCEPTANCE_REPORT-IMP-004a.md`（571 行，含 B7 §3.11、A 第 5 节、B8 §4）。
3. 更新 `IMPROVEMENTS.md`：IMP-004 行标注 **IMP-004a 已完成（B8 29/29，C5 归档）**，并新增 **IMP-004b** 行（ssh/hosts、settings/theme、settings/dashboard、reports/run 四组无 RISK 条目路由，P1 待做，串行下一项，须先补风险表与审计）。
4. 显式路径提交 C5（**禁止 `git add -A`/`.`**；不 add 29 张 png、`tests/reports/*.log`、dist/node_modules）：`ACCEPTANCE.md`、`ACCEPTANCE_REPORT.md`、`acceptance/ACCEPTANCE-IMP-004a.md`、`acceptance/ACCEPTANCE_REPORT-IMP-004a.md`、`PROGRESS.md`、`IMPROVEMENTS.md`。
5. 切 `feat/fnbox-ai-batch` 执行 `git merge --no-ff ai/improve-imp-004a`（M4）；若冲突立即停止报告，不强推/重置。

### 四、IMP-004a 最终状态

- **已完成（B8 独立验收 29/29 通过，本地合并 M4）**：tasks/backups 五写路由计划收敛（createPlan-only + 统一 apply）、前端同轮两步流、失败不伪装成功语义、审计/账本/幂等/乐观锁/CSRF/授权全覆盖；零新增依赖、无数据迁移、未碰 `src/core/store.ts` 审计哈希格式与 identity/fs-safe 核心。
- 提交链（分支 `ai/improve-imp-004a`，均本地未 push）：C2=`28ef6a9` → C3=`399de48` → C3.1=`041ab15` → C4=`13e7187` → **C5=本轮归档**；合并 M4 到 `feat/fnbox-ai-batch`。
- 本轮未改 B8 判定与证据；未 push；29 张 `docs/assets/task-b-nas-*.png` 与 `tests/reports/*.log`（gitignore）均未提交；未进入 `fnbox-v2-fpk-fix` worktree；**IMP-004b 待组织者另行派发新实施代理，本轮不启动**。
