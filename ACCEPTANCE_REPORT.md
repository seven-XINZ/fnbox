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

## 2. 第 4 步矩阵复审（全新独立验收代理 B，待追加）

> 本节由全新独立验收代理 B 在第 4 步复审时追加；实施代理不代笔。复审要点建议：source 分级决策是否成立、AC-SEC-006 并行路径是否纳入本轮范围、AC 机器可判定性、RG-001~007 命令与证据路径、是否需要新增依赖/改红线/改公共接口的批准记录。

（待 B 填写：复审结论、必须修改项 M-xx、非阻塞建议 N-xx、复审提交/日期。）

## 3. 第 6 步独立验收（全新独立验收代理 B2，待追加）

> 本节由全新独立验收代理 B2 在实施完成后的第 6 步独立验收时追加；实施代理不代笔。

（待 B2 填写：17 行逐条结论、RG 回归计数、证据日志、最终总结论与合规声明。）
