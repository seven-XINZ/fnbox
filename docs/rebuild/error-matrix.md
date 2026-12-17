# FnBox 错误码与前端提示矩阵（P1-06 静态基线）

> 生成时间：2026-12-17T20:02:25.294Z
> 证据状态：**源码静态扫描，待契约测试和前端交互测试**。错误码存在不等于前端已正确处理。

## 1. 统一信封与当前缺口

- 成功：`{ ok: true, data, meta? }`。
- 失败：`{ ok: false, error: { code, message, hint, retriable } }`。
- 服务端 `fail()` 使用 `AppError.status`；未捕获异常经 `asAppError()` 转为 `FNBOX_INTERNAL`。
- 前端 `web/src/api/client.ts` 当前只抛出 `message/code`，**未保留 HTTP status、hint、retriable**；阶段 2 必须扩展错误对象并统一提示。

## 2. 汇总

| 指标 | 数量 |
| --- | ---: |
| 错误码 | 13 |
| 服务端 AppError 抛出点 | 548 |
| 前端 FNBOX_ 字面量引用 | 0 |

## 3. 错误码策略矩阵

| 错误码 | HTTP | 抛出点 | 前端引用 | 重试策略 | 前端提示 | 通知 | 测试点 |
| --- | ---: | ---: | ---: | --- | --- | --- | --- |
| FNBOX_BAD_REQUEST | 400 | 236 | 0 | 否，修正表单/参数后重试 | 内联字段错误 + 顶部轻提示；保留用户输入，不自动重放写请求。 | 否 | 缺参、格式错误、超大请求体、非法路径和 JSON 解析失败。 |
| FNBOX_UNAUTHORIZED | 401 | 10 | 0 | 否，重新建立飞牛网关会话 | 清理失效会话并引导从飞牛桌面/App 重新打开；避免无限刷新。 | 否 | 无身份、会话过期、T5 撤销和 WebSocket 未认证。 |
| FNBOX_FORBIDDEN | 403 | 14 | 0 | 否，提升权限或由管理员处理 | 明确无权限；隐藏/禁用入口不能替代后端拒绝；记录安全审计。 | 否 | 普通用户访问管理员路由、黑级动作、内网安全策略和内置模板删除。 |
| FNBOX_NOT_FOUND | 404 | 55 | 0 | 否，刷新列表或检查资源是否删除 | 空状态/资源不存在提示；提供返回列表和刷新动作。 | 否 | 未知 API、缺失资源、已删除计划/任务/凭据/站点。 |
| FNBOX_CONFLICT | 409 | 12 | 0 | 否，重新读取版本后再提交 | 提示资源版本变化或名称冲突；禁止盲目覆盖。 | 否 | 重复名称、计划过期、资源版本不一致、目标文件已存在。 |
| FNBOX_PRECONDITION | 412 | 64 | 0 | 否，满足确认词/前置条件后重试 | 高亮确认词输入和影响清单；未确认不得执行；取消不产生写操作。 | 否 | YES/APPLY/DELETE/RESTORE 缺失、配置检查失败、跨卷硬链接、恢复覆盖确认。 |
| FNBOX_CAPABILITY | 503 | 134 | 0 | 可在能力恢复后手动重试 | 显示缺失能力、原因和官方启用路径；不得用 mock 数据冒充真实状态。 | 是 | Docker/T1/T3/T5/native 缺失、Docker 不可用、文件授权不可用。 |
| FNBOX_NOT_IMPLEMENTED | 501 | 6 | 0 | 否 | 标记功能未接通，禁用入口或显示阶段说明；不得返回成功。 | 否 | 未实现计划动作和未接通原生能力。 |
| FNBOX_INTERNAL | 500 | 10 | 0 | 仅安全 GET 可有限重试；写请求不得自动重试 | 通用错误 + 诊断包入口；隐藏堆栈和密钥；记录 requestId。 | 是 | 未捕获异常、Webhook 失败、回读不一致、安装包写入失败。 |
| FNBOX_RATE_LIMIT | 429 | 0 | 0 | 是，按 Retry-After/退避重试 | 显示限流倒计时和手动重试；写操作不得自动重复提交。 | 否 | 连续登录/CSRF/API 请求触发限流（当前代码需确认是否已实现）。 |
| FNBOX_SSH_FAILED | 502 | 4 | 0 | 可手动重试 | 区分主机不可达、认证失败、sudo/权限失败；不回显私钥和密码。 | 是 | SSH 主机连接、指纹、特权通道和防火墙 SSH 回退。 |
| FNBOX_TIMEOUT | 504 | 1 | 0 | GET 可退避重试；写操作先查状态再决定 | 提示超时并提供任务状态/审计查询，避免重复执行。 | 是 | Docker、SSH、Webhook、备份和原生动作超时。 |
| FNBOX_EXEC_FAILED | 500 | 2 | 0 | 否，先检查命令输出和状态 | 展示脱敏后的退出码与 stderr 摘要；提供日志/诊断入口。 | 是 | restic、Docker、站点、证书和原生命令非零退出。 |

## 4. 服务端抛出点样本（每码前 12 条）

### FNBOX_BAD_REQUEST（400，236 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| src/adapters/native.ts | 173 | `未知原生域：${id}` | '使用 /api/v1/native/status 查看可用域' |
| src/adapters/native.ts | 190 | `缺少参数 ${key}` | '填写后重试' |
| src/adapters/native.ts | 191 | `参数 ${key} 不合法` | '不要包含控制字符' |
| src/adapters/native.ts | 196 | `缺少参数 ${key}` | '填写后重试' |
| src/adapters/native.ts | 201 | `缺少参数 ${key}` | '填写 true 或 false 后重试' |
| src/adapters/native.ts | 206 | `缺少参数 ${key}` | '填写 JSON 对象后重试' |
| src/adapters/native.ts | 208 | `参数 ${key} 不合法` | '不要包含控制字符' |
| src/adapters/native.ts | 216 | `参数 ${key} 不合法` | '不要包含控制字符' |
| src/adapters/native.ts | 222 | `参数 ${key} 不合法` | '不要包含控制字符' |
| src/adapters/native.ts | 229 | '缺少 Compose 项目名' | '填写 project 或 fields.project_name' |
| src/adapters/native.ts | 246 | '只允许 appcgi.dockermgr.* 端点' | '从官方 Docker 端点列表选择' |
| src/adapters/native.ts | 248 | `未登记的 Docker 端点：${name}` | '从官方 Docker 端点列表选择' |

### FNBOX_UNAUTHORIZED（401，10 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| src/adapters/native.ts | 104 | '尚未完成 T5 授权' | '在设置页完成飞牛授权后再使用原生能力' |
| src/adapters/native.ts | 138 | '尚未完成 T5 授权' | '在设置页完成飞牛授权' |
| src/adapters/native.ts | 175 | '尚未完成 T5 授权' | '在设置页完成飞牛授权' |
| src/adapters/native.ts | 454 | '尚未完成 T5 授权' | '在设置页完成飞牛授权' |
| src/core/identity.ts | 49 | '缺少可信身份' | '请从飞牛桌面或飞牛 App 打开 fnbox' |
| src/core/identity.ts | 80 | '会话已过期' | '刷新页面重新建立会话' |
| src/core/identity.ts | 93 | '会话已过期' | '刷新页面重新建立会话' |
| src/domain/appstore.ts | 55 | '尚未完成 T5 授权' | '在设置页完成 3 级授权后使用应用商店' |
| src/domain/fnpack-sources.ts | 379 | '尚未完成 T5 授权' | '在设置页完成 3 级授权后使用应用商店' |
| src/server.ts | 3065 | '缺少可信身份' | '请从飞牛桌面或飞牛 App 打开' |

### FNBOX_FORBIDDEN（403，14 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| src/ai/provider.ts | 80 | 'AI 地址指向内网' | '为避免 SSRF，远程 AI 只允许公网 HTTPS 地址；本地模型请用 127.0.0.1' |
| src/core/fs-safe.ts | 24 | '路径越界' | '只能访问应用目录或飞牛已授权的目录' |
| src/core/identity.ts | 83 | 'CSRF 校验失败' | '刷新页面后重试；非 GET 请求必须携带 X-Fnbox-Csrf' |
| src/core/identity.ts | 96 | 'WebSocket CSRF 校验失败' | '刷新页面后重试' |
| src/core/identity.ts | 102 | '仅管理员可执行' | '请让飞牛管理员在应用设置中授权' |
| src/core/net-safe.ts | 40 | '禁止访问云元数据地址' | '该地址可能泄露实例凭据，fnbox 不会访问' |
| src/core/net-safe.ts | 44 | '默认禁止访问内网地址' | '如确为 NAS 内网源，请在源设置中显式开启“允许内网地址”' |
| src/core/net-safe.ts | 51 | '禁止访问云元数据地址' | '该地址可能泄露实例凭据' |
| src/core/net-safe.ts | 53 | '默认禁止访问内网地址' | '如确为 NAS 内网源，请显式开启“允许内网地址”' |
| src/core/net-safe.ts | 69 | '源地址解析结果被安全策略拒绝' | '检查内网开关与云元数据限制' |
| src/domain/clipboard-audit.ts | 25 | '普通用户不能审计敏感明文复制' | '敏感内容复制仅允许管理员会话' |
| src/domain/plans.ts | 119 | '黑级操作默认关闭' | '在桌面端设置页显式开启实验能力后再执行；移动端永久禁用' |

### FNBOX_NOT_FOUND（404，55 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| src/core/fs-safe.ts | 19 | '路径不存在' | '刷新目录后重试' |
| src/domain/acme.ts | 329 | 'ACME 账户不存在' | '先创建 ACME 账户' |
| src/domain/certs.ts | 117 | '证书文件不存在' | '刷新证书列表后重试' |
| src/domain/certs.ts | 125 | '证书不存在' | '刷新证书列表后重试' |
| src/domain/certs.ts | 235 | '证书库中没有该域名' | '只删除 fnbox 管理的证书' |
| src/domain/certs.ts | 322 | 'DNS 账户不存在' | '刷新后重试' |
| src/domain/certs.ts | 334 | 'DNS 账户不存在' | '刷新后重试' |
| src/domain/certs.ts | 351 | '证书库中没有该域名' | '先在证书页申请或上传' |
| src/domain/credentials.ts | 149 | '凭据不存在' | '刷新凭据列表后重试' |
| src/domain/credentials.ts | 158 | '凭据不存在' | '刷新凭据列表后重试' |
| src/domain/docker-compose.ts | 146 | `未找到 Compose 项目：${name}` | '先在 Docker 页刷新项目列表' |
| src/domain/docker-compose.ts | 148 | `项目 ${name} 缺少可编辑的 Compose 文件路径` | '可在编辑框中手动指定 docker-compose.yml 路径' |

### FNBOX_CONFLICT（409，12 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| src/domain/databases.ts | 207 | '数据库容器未运行' | '先启动该数据库容器' |
| src/domain/fnpack-sources.ts | 127 | '相同 URL 的源已存在' | '直接编辑已有源或更换 URL' |
| src/domain/fnpack-sources.ts | 146 | '相同 URL 的源已存在' | '直接编辑已有源或更换 URL' |
| src/domain/media-library.ts | 1020 | '计划已过期' | '重新生成计划' |
| src/domain/plans.ts | 199 | '已执行计划不能取消' | '如需回滚请生成回滚草案或反向操作计划' |
| src/domain/plans.ts | 200 | '失败计划不能取消' | '请查看错误后重新生成计划' |
| src/domain/plans.ts | 232 | '计划已取消' | '重新生成计划' |
| src/domain/plans.ts | 233 | '计划已过期' | '重新生成计划' |
| src/domain/restic-backup.ts | 337 | '仓库名称已存在' |  |
| src/domain/restic-backup.ts | 372 | '仓库名称已存在' |  |
| src/domain/restic-backup.ts | 571 | '备份任务名称已存在' |  |
| src/server.ts | 313 | '目标文件已存在' | '确认覆盖时传入 overwrite=1' |

### FNBOX_PRECONDITION（412，64 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| src/ai/provider.ts | 75 | '出站地址协议不允许' | '远程 AI 必须 HTTPS；本地只允许 http://127.0.0.1' |
| src/ai/rollback-draft.ts | 126 | '只有已执行计划可生成回滚草案' | '先执行计划并完成执行后核验' |
| src/domain/appstore.ts | 318 | '该动作需要确认词 APPLY' | '确认影响后传入 confirm=APPLY' |
| src/domain/appstore.ts | 328 | '该动作需要确认词 YES' | '确认影响后传入 confirm=YES' |
| src/domain/appstore.ts | 352 | '该动作需要确认词 APPLY' | '确认影响后传入 confirm=APPLY' |
| src/domain/appstore.ts | 374 | '该动作需要确认词 APPLY' | '确认影响后传入 confirm=APPLY' |
| src/domain/certs.ts | 90 | `${cur.file} 没有 ssl_certificate，无法替换证书` | '先在站点配置中启用 HTTPS' |
| src/domain/certs.ts | 142 | '未发现 OpenResty 容器' | '先创建 OpenResty' |
| src/domain/certs.ts | 194 | '未发现 OpenResty 容器' | '先创建 OpenResty' |
| src/domain/certs.ts | 209 | '请选择 DNS 账户' | '先在 DNS 账户中创建阿里云密钥' |
| src/domain/certs.ts | 210 | 'DNS 账户已停用' | '启用后再申请' |
| src/domain/certs.ts | 214 | '未发现 OpenResty 容器' | '先创建 OpenResty' |

### FNBOX_CAPABILITY（503，134 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| src/adapters/native.ts | 106 | '原生执行引擎未随包安装' | '重新安装 fnbox' |
| src/adapters/native.ts | 107 | '原生执行引擎文件缺失' | '重新安装 fnbox 或检查架构' |
| src/adapters/native.ts | 176 | `缺少 ${d.scope}` | '在设置页用 3 级全量授权重新授权' |
| src/adapters/native.ts | 178 | `${d.label} 读取失败` | r.stderr \|\| `退出码 ${r.code}` |
| src/adapters/native.ts | 456 | `缺少 ${d.scope}` | '在设置页用 3 级全量授权重新授权' |
| src/adapters/native.ts | 467 | `${a.label} 执行失败` | e instanceof Error ? e.message : String(e |
| src/adapters/native.ts | 475 | `${a.label} 执行失败` | r.stderr \|\| `退出码 ${r.code}` |
| src/adapters/t1.ts | 26 | '开放 API token 不可用' | '请从飞牛桌面启动 fnbox，或检查应用权限' |
| src/adapters/t1.ts | 40 | parsed.msg \|\| `开放 API 返回 code=${parsed.code}` | `${PLATFORM[parsed.code ?? -1] ?? '检查 Scope 与飞牛系统版本'}（平台码 ${parsed.code}）` |
| src/adapters/t1.ts | 45 | '开放 API 超时' | '稍后重试或检查 fnOS 服务状态' |
| src/adapters/t1.ts | 46 | `开放 API 不可达：${e.message}` | '确认 /var/run/trim_open_gateway_apiscope.socket 存在' |
| src/adapters/t3.ts | 18 | `Docker API ${res.statusCode}: ${text.slice(0 | 200 |

### FNBOX_NOT_IMPLEMENTED（501，6 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| src/adapters/native.ts | 452 | `${a.label} 尚未接通` | '等待后续版本' |
| src/ai/rollback-draft.ts | 130 | '该计划暂不支持自动回滚草案' | '请参考计划卡片中的回滚说明，或在对应管理页面手动恢复' |
| src/ai/rollback-draft.ts | 134 | '回滚动作尚未接通' | '请使用对应管理页面的已接通操作' |
| src/domain/media-library.ts | 1047 | '未知媒体编排动作' | '重新生成计划' |
| src/domain/plans.ts | 121 | '该动作尚未接通' | '3.0 的 T5 写能力落地后再开放' |
| src/domain/plans.ts | 238 | '该动作尚未接通' | 'T5 写能力落地后再开放' |

### FNBOX_INTERNAL（500，10 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| src/adapters/t1.ts | 42 | '开放 API 返回非 JSON' | '检查 trim_open_gateway_apiscope 服务' |
| src/ai/provider.ts | 92 | 'AI 返回非 JSON' | text.slice(0,160 |
| src/core/errors.ts | 34 | message | '查看应用日志并在“设置 → 诊断包”导出上下文', true |
| src/core/fs-safe.ts | 71 | '跨卷移动失败' | e instanceof Error ? e.message : '复制或回滚失败' |
| src/core/middleware.ts | 124 | '服务器内部错误' | '查看应用日志或在“设置 → 诊断包”导出上下文', true |
| src/domain/media-library.ts | 992 | 'Compose 回读不一致' | '检查文件系统或权限' |
| src/domain/notify-channels.ts | 82 | 'Webhook 发送失败' | '检查地址、网络和目标服务状态；详细错误已记录到服务端日志' |
| src/domain/plans.ts | 226 | msg | '查看应用日志或在“设置 → 诊断包”导出上下文' |
| src/domain/plans.ts | 361 | `备份创建失败：${rec.error ?? '未知错误'}` | '检查应用数据目录权限与磁盘空间' |
| src/server.ts | 3018 | '写入安装包失败' | '检查数据目录空间' |

### FNBOX_RATE_LIMIT（429，0 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| 无 | | | |

### FNBOX_SSH_FAILED（502，4 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| src/domain/firewall.ts | 79 | 'SSH 命令执行失败' | '检查主机、凭据与指纹' |
| src/domain/firewall.ts | 189 | '无法读取宿主防火墙状态' | result.stderr.slice(-800 |
| src/domain/firewall.ts | 274 | '防火墙规则写入失败' | (result.stderr \|\| result.stdout |
| src/domain/firewall.ts | 318 | '防火墙规则删除失败' | (result.stderr \|\| result.stdout |

### FNBOX_TIMEOUT（504，1 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| src/domain/firewall.ts | 86 | 'SSH 命令超时' | '缩小命令范围后重试' |

### FNBOX_EXEC_FAILED（500，2 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
| src/domain/databases.ts | 221 | `数据库命令退出码 ${result.exitCode}` | output.slice(-1200 |
| src/domain/restic-backup.ts | 466 | `restic 命令失败：${result.stderr.slice(0 | 500 |

## 5. 前端引用明细

### FNBOX_BAD_REQUEST

- 未发现字面量引用；需确认是否通过通用 message 展示。

### FNBOX_UNAUTHORIZED

- 未发现字面量引用；需确认是否通过通用 message 展示。

### FNBOX_FORBIDDEN

- 未发现字面量引用；需确认是否通过通用 message 展示。

### FNBOX_NOT_FOUND

- 未发现字面量引用；需确认是否通过通用 message 展示。

### FNBOX_CONFLICT

- 未发现字面量引用；需确认是否通过通用 message 展示。

### FNBOX_PRECONDITION

- 未发现字面量引用；需确认是否通过通用 message 展示。

### FNBOX_CAPABILITY

- 未发现字面量引用；需确认是否通过通用 message 展示。

### FNBOX_NOT_IMPLEMENTED

- 未发现字面量引用；需确认是否通过通用 message 展示。

### FNBOX_INTERNAL

- 未发现字面量引用；需确认是否通过通用 message 展示。

### FNBOX_RATE_LIMIT

- 未发现字面量引用；需确认是否通过通用 message 展示。

### FNBOX_SSH_FAILED

- 未发现字面量引用；需确认是否通过通用 message 展示。

### FNBOX_TIMEOUT

- 未发现字面量引用；需确认是否通过通用 message 展示。

### FNBOX_EXEC_FAILED

- 未发现字面量引用；需确认是否通过通用 message 展示。

## 6. 阶段 2 落地要求

1. 扩展前端 `ApiError`：`status、code、message、hint、retriable、requestId`。
2. 建立统一错误提示器：表单错误、全局 Toast、空状态、能力缺失、确认词缺失和超时重试分别处理。
3. 写请求不得因 500/504 自动重试；必须先查询计划/任务/审计状态，避免重复执行。
4. 401 只做一次会话恢复/跳转，不循环刷新；403 不允许通过前端隐藏替代后端鉴权。
5. 503 能力错误必须展示官方启用路径；502/504/500 不得泄露密钥、私钥、完整连接串或未脱敏命令输出。
6. 每个错误码至少一个后端契约测试和一个前端提示测试；P1-07 继续设计计划/确认契约测试。
