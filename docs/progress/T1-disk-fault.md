# T1 磁盘故障验收包

## 目标

磁盘离线/只读/哈希异常时，API、Job 与审计给出稳定、可区分的错误码与原因，而不是统一的 500 或“操作失败”。

## 变更

- `server/core/errors.js`：新增 `EDISK_OFFLINE=503`、`EDISK_READONLY=507`；新增 `DISK_FAILURE_REASONS`、`classifyDiskFailure`、`normalizeDiskError`、`jobFailureFields`。
- `server/core/jobs.js`：失败时写入 `errCode`、`failureReason`、`diskRef`；`finish()` 在 failed 终态回调 `onFailure`。
- `server/index.js`：审计先于 Job 初始化；Job 失败写 `任务失败` 审计；路由 catch 统一 `normalizeDiskError`。
- `server/core/audit.js` + `server/core/audit/schema.json`：审计事件新增 `jobFailed:{reason,diskRef}|null`，schema 登记四值枚举。
- `server/routes/mediaops.js`：迁移 preview/apply 的源目录 stat 与 copy 异常映射为磁盘错误。
- `web/ui.js`、`web/modules/media.js`、`web/modules/tasks.js`：新增 `FB.errorText()`，磁盘错误给出可操作提示。
- `scripts/extract-media-symbols.js`：扫描 `server/lib/media*.js` 真实导出，生成 `media-symbols.json`（3 模块 35 导出）。
- `scripts/accept-disk-fault.sh`：隔离环境启动真实服务，输出 Markdown 报告。

## 验收结果

| 项 | 结果 | 证据 |
| --- | --- | --- |
| E1 离线挂载/媒体根不可达 → 503 `EDISK_OFFLINE` | PASS | `acceptance/disk-fault-20261207-190020.md` |
| E2 只读挂载 → 507 `EDISK_READONLY` | PENDING-HW | 沙箱无 mount/loop 权限 |
| E3 hash 不一致 → `reason=hash_mismatch` + 审计可查 | PASS (SIMULATED) | 同上，`diskRef=/media/accept/a.bin` |
| `npm run check` | PASS | 语法与静态检查 |
| `npm test` | PASS 168/168 | 含新增磁盘分类断言 |
| `npm run arch` | PASS 4/4 | 零依赖与分层约束 |

## 真机待办

见验收报告 `PENDING-HW` 清单：物理拔盘、真实只读存储、跨盘迁移中断、fnOS 重建挂载点后恢复。

## 回滚

恢复上述文件到本提交前版本即可；无数据迁移、无数据库变更。`media-symbols.json` 为生成物，可删除后重新生成。
