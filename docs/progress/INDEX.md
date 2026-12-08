# FnBox 自主推进进度

任务书：T1–T8，一任务一 commit `[T<n>]`。状态只有 DONE / BLOCKED / PENDING-HW / PENDING-ENV / PENDING-CLIENT。

| 任务 | 状态 | 交付 |
| --- | --- | --- |
| T1 磁盘故障验收包 | DONE（E2 PENDING-HW） | `docs/progress/T1-disk-fault.md`、`acceptance/disk-fault-20261207-190020.md` |
| T2 OpenAPI 全量契约 | DONE | `docs/progress/T2-openapi.md`、`openapi.json`、`routes-manifest.json` |
| T3 Token 拒绝路径验收 | DONE | `docs/progress/T3-token-negative.md`、`scripts/accept-token-negative.js` |
| T4 Docker rebuild 纳入 Procedure | DONE | `docs/progress/T4-procedure.md` |
| T5 告警联动诊断快照 | DONE | `docs/progress/T5-alert-diagnostics.md` |
| T6 归属地溯源 | DONE | `docs/geoip-provenance.md`、`docs/geoip-sample-report.json` |
| T7 MCP 桌面互操作验收 | PENDING-CLIENT | `docs/mcp-interop-checklist.md`；HTTP 18/18 PASS |
| T8 2.0 可替代性检查 | DONE | `docs/2.0-readiness.md`、`scripts/e2e-contract.js` |
| H1 1.18.6 AI 体检异步化 | DONE | `docs/1.18.6-ai-async.md`；后台体检、进度/具体错误、完成自动刷新 |
| H1 1.18.5 AI 按体检批次保留 | DONE | `docs/1.18.5-ai-batches.md`；最新+前一次、全部复制取最新 |
| H1 1.18.4 AI 清单保留两组 | DONE | `docs/1.18.4-ai-retention.md`；仅保留最近 2 组、可清理任意一组 |
| H1 1.18.3 打包契约修复 | DONE | `docs/1.18.3-packaging.md`；FPK 载荷补入 openapi/manifest |
| H1 1.18.2 静态资源缓存修复 | DONE | `docs/1.18.2-cachefix.md`；资源版本统一、原子写、告警误恢复修复 |
| H1 1.18.1 清单加固 | DONE | `docs/1.18.1-hardening.md`；readyz 脱敏、告警状态、Procedure registry、网络聚合、Token rotate |

## T8 摘要

- 纯 HTTP E2E：公开会话脱敏/内部令牌负向 + 登录/Token → 查询 → preview → 确认 → 执行 → 读回 → 审计，25/25。
- 核心四组“仍依赖前端”为 0；契约缺口与 2.0 收口计划写入 `docs/2.0-readiness.md`。
- `e2e:contract` 已接入 `accept:all` 与 CI。

## 1.18 摘要

- P0：`/api/session/public` 脱敏、`/api/session` 401、ai-internal 一次性令牌（loopback + GET + 只读）。
- P1：healthz/readyz、compat 60s 复验、guard degraded、10 条最小告警与 dry-run。
- P2：Job phase/logSince/ETag、compose 纳入 Job、文件回收站 Procedure、release gate、E2E 扩到 22。
- 验收：check 183/0、test 168/0、e2e 22/0、guard 5/0、alerts 12/0、jobs:incremental 4/0、release:gate PASS。

## T7 摘要

- HTTP JSON-RPC 验收清单完成：握手、8 只读工具全调、默认关闭 403、8 条审计全覆盖，`npm run mcp` 18/18。
- 真实桌面客户端未接入，按任务书标 `PENDING-CLIENT`，未伪造互操作结果。

## T6 摘要

- 口径文档覆盖来源/许可/版本（SHA-256 固定）/更新频率/掩码/不更新器边界。
- `scripts/geoip-sample.js` 确定性抽检 200/200，准确率 100%，报告提交。
- 低准确率报告会让地图诊断与告警快照 `geo.confidence=low`；`procedure-accept` 25/25。

## T5 摘要

- 告警先落库 `diagnostics:'pending'`，异步复用地图单例与审计查询补全 `sites/topUris/auditRefs`。
- 快照生成写审计 `生成告警诊断快照`，审计引用自包含一条可解析记录。
- `procedure-accept` 24/24；告警页展示诊断摘要。

## T4 摘要

- 重建改为 `preview → planId+confirm → 执行 → dockercli 回滚`；跳过确认词/重复计划/容器变化均拒绝。
- 预览单列 `docker.read`，执行恢复 `docker.container.destructive`；失败响应带 `planId/rollback` 并写审计。
- `docker-accept` 79/79、`procedure-accept` 21/21、`accept:token` 12/12。

## T3 摘要

- Token 新增权限子集与过期时间；过期返回 `ETOKENEXPIRED`，子集外写操作 `READONLY`。
- 只读 Token 可 dryRun rebuild，执行被拒；MCP 审计 `actor=token:<id>`。
- `accept:token` 12/12 通过，已接入 CI。

## T2 摘要

- 四组 60 条 / 56 路径 100% 覆盖；25 条字段冻结；86 错误码收敛。
- `api:tamper` 反断言通过：删除 `containers` 后检查失败。

## T1 摘要

- 已落地：`EDISK_OFFLINE`/`EDISK_READONLY`、`jobFailureFields`、Job 失败审计 `jobFailed`、媒体迁移 stat/copy 映射、前端错误文案、媒体符号导出脚本、磁盘故障验收脚本与报告。
- 验证：`npm run check`、`npm test`（168 通过）、`npm run arch`（4 通过）、`accept-disk-fault.sh` E1 PASS / E3 PASS(SIMULATED)。
- 未闭环：E2 需要真实 loop/只读挂载，当前沙箱无 mount 权限，标 `PENDING-HW` 并附清单。
