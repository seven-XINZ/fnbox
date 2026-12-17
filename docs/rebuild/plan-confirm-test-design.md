# FnBox 计划/确认契约测试设计（P1-07）

> 状态：**设计稿，未执行**。本文只定义阶段 2/逐域实现时必须落地的契约测试；不得把设计稿标记为测试通过。
> 依据：`src/domain/plans.ts`、`src/domain/media-library.ts`、`src/server.ts`、`docs/rebuild/permission-matrix.md`、`docs/rebuild/audit-matrix.md`。

## 1. 目标链路

所有生产写操作必须遵循：

1. **plan**：生成 `planId`、`kind`、`target`、`risk`、`summary`、`impacts`、`rollback`、`resourceVersion`、`expiresAt`。
2. **影响说明**：前端展示目标、影响范围、不可逆性、回滚方式、能力依赖和确认词。
3. **确认词**：
   - 黄色：`YES`。
   - 红色：`APPLY`。
   - 删除站点/证书/快照等专项动作：`DELETE` 或 `RESTORE`，以域内守卫为准。
4. **执行**：服务端重新校验身份、CSRF、管理员、能力、计划状态、过期时间、资源版本、确认词和风险等级。
5. **读回**：执行后重新读取目标资源/任务/审计/变更账本，不能只信执行函数返回。
6. **审计**：记录 `plan.create`、`plan.apply`、失败、拒绝、取消和域内成功/失败事件；审计 detail 不得含明文密钥。

自动模式下，Agent 不得替用户输入 `YES/APPLY/DELETE/RESTORE`，不得对 NAS 执行真实生产写。

## 2. 当前代码证据（静态）

- `createPlan()`：校验 kind、能力、黑级开关、实现状态、资源版本和 TTL；写入 `plan.create` 审计。
- `applyPlan()`：
  - 已应用计划幂等返回；
  - 过期返回 `FNBOX_CONFLICT`；
  - `expectedVersion` 不一致返回 `FNBOX_PRECONDITION`；
  - 黑级/未实现/能力缺失分别拒绝；
  - 红色动作缺少 `APPLY` 返回 `FNBOX_PRECONDITION`；
  - 成功后写 `change()` 与 `plan.apply` 审计。
- 专项确认守卫还存在于：
  - 原生动作：黄色 `YES`、红色 `APPLY`；
  - 应用安装/GitHub 安装/上传安装：`APPLY`；
  - Compose 保存/升级：`APPLY`；
  - 站点安装、证书接管、站点删除、日志清空、重载、重启、停止、默认站点、访问控制、批量动作、默认页面；
  - 证书删除：`DELETE`；
  - restic 快照删除：`DELETE`；
  - restic 原路径恢复：`RESTORE` + 覆盖确认；
  - 媒体库计划：黄色 `YES`、红色 `APPLY`；
  - 防火墙关闭：显式 `confirm=true`。

## 3. 通用契约测试用例

| ID | 场景 | 前置 | 操作 | 期望 | 读回/审计 |
| --- | --- | --- | --- | --- | --- |
| PC-01 | 匿名生成计划 | 无会话 | `POST /api/v1/plans` | 401 `FNBOX_UNAUTHORIZED` | 无 plan 落盘、无审计 actor |
| PC-02 | 普通用户生成管理员计划 | 普通会话 | 调用管理员 kind | 403 `FNBOX_FORBIDDEN`；前端隐藏不能替代 | 无 plan、无副作用 |
| PC-03 | 写请求缺 CSRF | 已登录 | 不带 `x-fnbox-csrf` | 403/401，不进入业务函数 | 无 plan/apply 审计 |
| PC-04 | 未知 kind | 管理员 | 提交不存在 kind | 400 `FNBOX_BAD_REQUEST` | 无 plan |
| PC-05 | 能力缺失 | Docker/T1/T3/T5 不可用 | 生成/执行依赖计划 | 503 `FNBOX_CAPABILITY`，hint 说明启用路径 | 不返回 mock 成功 |
| PC-06 | 黑级动作移动端 | 移动端 UA | 生成/执行 black 计划 | 403 `FNBOX_FORBIDDEN` | 无执行 |
| PC-07 | 未实现动作 | `implemented=false` | 生成/执行 | 501 `FNBOX_NOT_IMPLEMENTED` | 无执行 |
| PC-08 | 计划创建成功 | 合法参数 | `POST /api/v1/plans` | 200，返回影响/回滚/版本/过期时间 | `plan.create` 审计存在 |
| PC-09 | 计划过期执行 | 等待/构造过期 | apply | 409 `FNBOX_CONFLICT`，要求重新生成 | 状态仍为 planned，无 apply 审计 |
| PC-10 | 资源版本变化 | 计划生成后资源被改 | apply 旧版本 | 412 `FNBOX_PRECONDITION` | 不执行旧计划 |
| PC-11 | 红色动作缺确认词 | 红色计划 | apply 无 confirm | 412 `FNBOX_PRECONDITION` | 无执行、无 `plan.apply` 成功审计 |
| PC-12 | 红色动作错误确认词 | 红色计划 | `confirm=YES` | 412，不执行 | 无副作用 |
| PC-13 | 黄色动作缺确认词 | 黄色计划 | apply 无 confirm | 412，不执行 | 无副作用 |
| PC-14 | 正确确认词执行成功 | 合法计划 | apply `APPLY/YES` | 200，状态 applied，返回结果 | 读回目标资源；`change` 与 `plan.apply` 审计存在 |
| PC-15 | 重复 apply 幂等 | 已 applied | 再次 apply | 返回同一结果，不重复执行 | 不产生第二条成功 apply 审计/副作用 |
| PC-16 | 执行失败 | 外部命令失败 | apply | 错误码/状态明确，计划记录失败或可重试状态 | 失败审计/变更账本存在，错误不泄露密钥 |
| PC-17 | 执行中途取消 | 长任务/可取消动作 | 取消或离开页面 | 不产生未确认写；若支持取消，必须有取消审计和状态读回 | 审计/任务状态可查 |
| PC-18 | 前端取消弹窗 | 任意高危弹窗 | 点击取消/遮罩/Esc | 不发 apply 请求；表单保留或安全重置 | 浏览器网络面板无写请求 |
| PC-19 | 写请求自动重试 | 500/504 | 前端 client | 不得自动重放写请求；只允许用户显式重试 | 无重复执行 |
| PC-20 | 审计脱敏 | 含密钥/密码参数 | 创建计划并执行 | 审计 detail 不含明文 secret/password/token/私钥 | 审计 JSONL 扫描通过 |

## 4. 分域专项测试

### 4.1 文件复制/移动/删除

- 复制/移动：验证源路径、目标路径、跨卷行为、同名冲突、`safePath` 越界、回收站/删除差异。
- 删除：红色计划必须 `APPLY`；删除后读回回收站或磁盘状态；审计记录目标和 planId。
- 取消：计划生成后不执行，不允许前端直接调用旧写接口绕过 plan。

### 4.2 Docker 容器/Compose/镜像/卷/网络

- 启动/停止/重启：验证状态读回、依赖站点影响说明、失败退出码和审计。
- Compose 保存/升级：保存与重建均需 `APPLY`；升级前必须备份/展示 YAML 差异；失败回滚或保留备份。
- 镜像清理/卷删除：明确不可恢复性；`docker.prune` 不得删除运行中容器镜像层的表述需与实际 Docker 返回一致。
- 一次性 exec：记录容器、shell、退出码、命令摘要；敏感参数脱敏。

### 4.3 站点、证书、DNS、ACME

- 站点删除：`DELETE` 确认词；删除前备份、删除后读回配置/容器状态；审计包含备份文件。
- 重载/重启/停止：先 `nginx -t` 或等价检查；失败回滚并记录输出摘要。
- 证书申请/上传/自签/接管/删除：删除需 `DELETE`；接管现有证书需 `APPLY`；证书私钥不得进入审计。
- ACME 账户：邮箱变更、删除和创建均需管理员与 CSRF；审计不记录私钥。

### 4.4 防火墙与宿主 SSH

- 官方通道优先；SSH 写桥仅作受控回退。
- 关闭防火墙必须显式确认；IP 封禁/放行/自动规则记录 channel、数量、备份和失败项。
- SSH 探测只读；任何规则写入必须有 plan、影响说明、确认词、备份、读回和审计。
- 存储/硬盘/电源/重启永远只读，不进入写计划。

### 4.5 restic 备份/恢复

- 仓库密码至少 8 位且密文保存；审计不得记录密码。
- 备份任务创建/更新/删除、仓库初始化/测试/解锁、快照删除和恢复分别测试。
- 快照删除需 `DELETE`；原路径恢复需 `RESTORE` 与覆盖确认；恢复后读回文件/校验结果。
- 备份失败必须记录 `result=failed/warning` 和脱敏错误。

### 4.6 媒体库联动

- 扫描、预览、计划、写入 Compose、应用计划分离。
- 红色媒体编排需 `APPLY`，黄色需 `YES`；跨卷硬链接失败时给出 copy 替代。
- API Key 揭示走独立 reveal 接口：管理员、CSRF、审计、短期明文、前端掩码。
- 媒体 Compose 写入前备份；回读不一致返回 500，不得声称成功。

### 4.7 应用中心

- 安装/升级/GitHub 安装/上传 FPK 均需 `APPLY`；黄色动作按域内规则 `YES`。
- 安装前检查包名、版本、签名、大小和来源；失败不得留下半安装状态而不记录。
- 不自动卸载旧面板或删除旧数据；旧名称不得出现在产品界面。

### 4.8 通知与告警

- 通知创建/已读/删除、Webhook 测试和告警规则变更需权限与 CSRF。
- Webhook 测试失败返回明确错误但不泄露完整密钥；测试动作也写审计。
- 告警认领/关闭通过 plan 通道时验证幂等和状态读回。

## 5. 自动化落地建议

1. 后端契约测试新增 `tests/contract/plan-confirm.test.ts`：
   - 使用内存/临时数据目录和 mock 域执行器；
   - 覆盖 PC-01 至 PC-20 的拒绝、确认、过期、版本、幂等、失败和审计。
2. 前端 Playwright 新增 `qa/full-inspection/rebuild/plan-confirm.spec.ts`：
   - 只验证到确认弹窗、错误确认词、取消和无写请求；
   - 不自动输入真实 `APPLY/DELETE/RESTORE`，不触碰 NAS 生产写。
3. 每个域 DoD 必须包含：
   - 代码路径；
   - 权限校验；
   - 错误处理；
   - 审计点；
   - 后端测试点；
   - 前端验收步骤；
   - 真机只读/写操作边界说明。

## 6. 禁止事项

- 禁止为了测试通过而把 `UNVERIFIED` 标成完成。
- 禁止在自动模式下执行 NAS 生产写、停止/重启/删除、防火墙写入、存储/电源操作。
- 禁止用前端隐藏按钮代替后端权限。
- 禁止写请求在 500/504 后自动重试。
- 禁止审计日志记录明文密钥、密码、Token、私钥或完整敏感连接串。
