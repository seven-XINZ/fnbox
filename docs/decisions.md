# FnBox 工程决策记录

本文件记录实现与规划不一致、或需要长期保留判断的决策。任务书要求“实现与规划矛盾时以仓库实现为准”，以下条目均以此为准。

## D1 目录命名映射（T1）

任务书中的目录名与仓库实际布局存在系统性偏移，后续所有任务按实际路径执行：

| 任务书 | 仓库实际 |
| --- | --- |
| `core/` | `server/core/` |
| `lib/` | `server/lib/` |
| `routes/` | `server/routes/` |
| `modules/` | `web/modules/` |
| `lib/errors.js` | `server/core/errors.js` |
| `lib/procedure/kinds/` | 目前无此目录，仅有 `server/lib/procedure.js`；T4 按现有结构扩展 |
| `core/audit/schema.json` | `server/core/audit/schema.json` |

## D2 磁盘故障分类（T1）

新增稳定错误码：

- `EDISK_OFFLINE` = 503，表示挂载点不可达、设备消失或底层 I/O 失败。
- `EDISK_READONLY` = 507，表示文件系统只读或写保护。

失败原因 `reason` 仅允许四值：`disk_offline`、`disk_readonly`、`io_error`、`hash_mismatch`。分类规则：

- `EROFS`，或带 `syscall`/`path` 的 `EACCES`/`EPERM` → `EDISK_READONLY / disk_readonly`。
- `EIO`/`ENODEV`/`ESTALE`/`ENXIO`/`ENOTCONN` → `EDISK_OFFLINE`；其中 `EIO` 的 reason 为 `io_error`，其余为 `disk_offline`。
- `ENOENT` 仅在 `offlineOnMissing` 场景判为离线；普通文件不存在仍保持 `ENOTFOUND`，避免把用户路径错误说成掉盘。
- `EVERIFY`/`EBACKUPINVALID`/`EHASHMISMATCH`，或消息含 hash/校验不一致 → `hash_mismatch`。

## D3 Job 失败审计不回流业务代码（T1）

Job 失败由 `jobs.configure({ onFailure })` 单点注入回调，`server/index.js` 负责写 `任务失败` 审计。业务 runner 不需要自己写审计，避免每个 Job 重复实现。

## D4 不增加测试专用后门（T1）

`accept-disk-fault.sh` 的 E3 使用隔离数据目录直接驱动 `core/jobs` + `core/audit`，不新增“故意失败”路由或测试开关。E1 通过真实 HTTP 路由验证；E2 需要真实 loop/只读挂载，无权限时明确输出 `PENDING-HW`，不伪造 PASS。
