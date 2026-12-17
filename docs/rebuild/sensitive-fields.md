# FnBox 敏感字段与脱敏清单（P1-08 静态基线）

> 状态：**静态盘点 + 阶段 2 测试设计**。未读取 NAS 真实密钥，不代表真机密钥策略已验证。
> 依据：`src/core/secrets.ts`、`src/core/settings.ts`、`src/core/identity.ts`、`src/domain/credentials.ts`、`src/domain/ssh-hosts.ts`、`src/domain/media-library.ts`、`src/domain/restic-backup.ts`、`src/domain/certs.ts`、`src/domain/acme.ts`、`src/adapters/t5.ts`、`src/server.ts`。

## 1. 统一原则

1. 密钥、密码、Token、私钥、连接串和会话令牌不得出现在普通列表响应、审计 detail、前端日志、错误提示或截图中。
2. 列表接口只返回 `hasSecret`、`masked`、`lastRevealedAt`、`revealCount` 等元数据。
3. 明文揭示必须独立接口、管理员 + CSRF + 审计 + 短期有效期；前端默认掩码，点击小眼睛后短时显示。
4. 服务端内部使用密钥时只在内存和受控临时文件中解密；临时文件必须 `0600` 并在 finally 中清理。
5. 审计只记录“是否变更/是否揭示/数量/目标 ID”，不记录密钥值。
6. 浏览器复制属于客户端行为；P2-11 已新增显式复制审计上报接口，只记录 scope/source/sensitive/length/success，不记录剪贴板内容。
7. 备份、诊断包、日志导出和审计导出必须做敏感字段扫描；导出本身需要管理员权限并写审计。

## 2. 字段清单

| 域 | 敏感字段/对象 | 当前存储/传输线索 | 列表/返回策略 | 揭示/使用路径 | 审计要求 | 阶段 2 测试点 |
| --- | --- | --- | --- | --- | --- | --- |
| 网关会话 | `fnbox_session`、`fnbox_csrf` | HttpOnly、SameSite=Lax，HTTPS 下 Secure；服务端内存会话表 | 不通过业务 API 返回 cookie 值；`/api/v1/session` 返回 CSRF token 供前端请求头使用 | 登录由飞牛网关身份建立；`/api/v1/session/revoke` 撤销 | 会话撤销当前未发现独立审计，需补安全审计 | 过期、伪造、跨用户、CSRF 不匹配、登出后旧 cookie 失效 |
| AI 主/备模型 | `ai.apiKey`、`ai.fallback.apiKey` | `settings.json` 中存在历史明文配置；`publicSettings()` 返回 `••••••`；可迁移到凭据库 | 公共设置只返回掩码占位 | `saveAiSettings()` 保存；`resolveAiCredential()` 优先读密封凭据，兼容旧 settings | `settings.ai.update` 只记录 provider/enabled，不记录 Key | 旧明文迁移、迁移后 settings 清空、公共设置无明文、更新时空值保持旧值 |
| 通用凭据库 | `secretSealed`、`masked` | AES-256-GCM，`data/credentials.json`；密钥文件 `data/secrets.key` 0600 | `CredentialPublic` 只返回 `hasSecret/masked/revealCount` | `POST /api/v1/config/credentials/:id/reveal`，管理员 + CSRF，响应带 30 秒展示有效期；前端 `useSecretReveal` 倒计时/失焦/切页清理 | `credential.create/update/delete/reveal`；reveal 记录 kind/revealCount | 普通用户 403、错误 CSRF 403、揭示审计、响应 `no-store`、审计无明文；服务端不保存明文 reveal session |
| SSH 主机 | `passwordSealed`、`privateKeySealed` | AES-256-GCM，`ssh-hosts.json`；列表返回 `hasPassword/hasPrivateKey` | 不返回密码/私钥；内部 `openSealed()` 供 SSH 连接使用 | 终端、SSH exec、防火墙 SSH 回退、用户监控等内部调用 | `ssh.host.create/update/delete/fingerprint`、`ssh.session.connect` | 列表无密文、更新空密码不覆盖、私钥格式校验、连接失败不回显私钥 |
| 媒体库 | 各服务 `apiKeySealed`、`apiKeyMasked` | AES-256-GCM，媒体配置 JSON；列表返回掩码 | `hasApiKey/apiKeyMasked` | `POST /api/v1/media-library/config/reveal` 返回 30 秒有效期；前端 `useSecretReveal` 倒计时/失焦/切页清理；扫描/编排内部解密 | `media-library.api-key.reveal` 记录 service/revealed | 普通用户拒绝、揭示审计、掩码展示、保存时 `•` 占位不覆盖原 Key；超时/手动隐藏清空当前行内存值 |
| restic 仓库 | `passwordSealed`、`AWS_SECRET_ACCESS_KEY`、临时密码文件 | AES-256-GCM；运行时写入 `password-*.tmp` 0600 并清理；Docker 环境变量/只读挂载 | `SafeResticRepo` 返回 `passwordMasked=••••••••`、`hasPassword` | 备份/恢复/测试/解锁时解密并传入容器 | `restic.repo.create/update/delete/init/test/unlock`；更新只记 `passwordChanged` | 仓库列表无密码、临时文件清理、失败日志无密码、审计无密码、S3 密钥不进错误 |
| DNS 账户 | `accessKeyId`、`accessKeySecret` | `dns-accounts.json` 中 `auth` 密封；申请证书时解密 | `DnsPublic` 应只返回账户元数据，不返回 secret | DNS-01 挑战时内部使用 | `dns.create/update/delete` 记录 zone/provider，不记录密钥 | 列表无 AccessKeySecret、错误提示不泄露、删除账户后证书申请失败明确 |
| ACME 账户 | `privateKey`、`jwk`、`kid` | `acme.json` 保存 EC P-256 私钥和 JWK；当前静态扫描未见密封封装 | 账户状态接口只返回 exists/email/ca/keyType 等元数据 | ACME 注册、签名、续期内部使用 | `certs.acme-account.create/update-email/delete` | 账户列表无私钥、导出/诊断包脱敏、删除后不可恢复提示 |
| 证书与私钥 | `certPath`、`keyPath`、PEM 内容、下载响应 | 证书文件位于应用数据/站点挂载目录；下载路由需核对管理员权限 | 列表返回域名、来源、到期时间、路径元数据 | 证书下载/安装/接管/续期；站点 OpenResty 读取 | `certs.issue/upload/selfsign/delete/adopt-all/batch-apply/renew` | 普通用户不能下载私钥、下载审计、删除需 `DELETE`、错误不返回 PEM |
| 通知 Webhook | `notify.webhookUrl`、URL 中可能的 token/key | P2-09 已迁入 `credentials.json` 的 `notify-webhook` `v1:` 密封记录；`settings.json` 仅保留空字段，启动时迁移历史明文 | 公共响应和动态页面只返回 `••••••`；凭据列表不返回密文 | 测试发送和告警发送时由 `resolveNotifyWebhookUrl()` 内部解密 | `credential.create/update/delete` 与 `notify.test` 记录渠道变更和 HTTP status | Webhook URL 含 token 时公共响应/诊断/审计脱敏；测试失败不回显完整 URL 或底层异常；ClawBot/Koishi 尚未实现，不得宣称支持 |
| T5 授权 | `accessToken`、`refreshToken`、`deviceId`、`scopes` | `data/t5/u<uid-hash>.json`，`writeJson` 0600；当前静态未见 AES 密封 | 状态接口只返回授权状态、tier、scopes、过期时间 | T5 原生能力、应用商店源、飞牛通知等内部调用 | 授权/撤销需补审计；`t5.revoke` 已有审计 | 会话文件权限、过期刷新、撤销后拒绝、日志不打印 token |
| 数据库查询 | 数据库连接凭据、SQL 结果、查询内容 | 来自 Docker 容器环境/实例发现；查询接口管理员 + CSRF | 实例列表不返回密码；查询结果可能含业务数据 | `POST /api/v1/databases/:id/query` | `database.query` 记录 engine/write/database/exitCode/duration/queryLength | 普通用户拒绝、写 SQL 需 `APPLY`、审计不记录完整 SQL 结果 |
| 站点 Basic Auth | 用户名、密码、htpasswd 内容 | 站点访问控制动作生成/更新配置；密码经命令参数/临时文件使用 | 站点配置接口不应返回明文密码 | 保存访问控制时写入 OpenResty 配置 | `sites.access` 记录 username，不记录密码 | 密码长度/换行校验、配置回读脱敏、审计无密码 |
| 终端与 exec | SSH 密码/私钥、Docker exec 命令、终端输出 | 内存解密；WS 传输；终端输出可能含密钥 | 终端页面不展示已保存密钥；连接状态只显示主机/认证方式 | SSH WS、Docker exec WS、一次性命令 | `ssh.session.connect`、`docker.exec.connect`、`docker.exec.once` | WS 鉴权/CSRF、跨用户隔离、命令审计策略、输出脱敏、断开审计 |
| 文件与下载 | 文件内容、配置、日志、回收站、备份 | 应用目录和 T1 授权目录；下载/编辑/上传接口 | 文件列表返回元数据；内容接口按权限读取 | 上传、在线编辑、下载、回收站、计划复制/移动/删除 | `file.upload/content.save/trash/restore/purge`、plan 审计 | 路径穿越、越权、下载审计、敏感文件内容不进审计 |
| 备份与诊断包 | `settings.json`、凭据、审计、日志、证书、媒体配置 | 应用数据目录；备份可能包含历史明文 AI Key/SSH 配置 | 备份列表只返回元数据 | 备份创建/验证/恢复、诊断导出 | `backup.create/verify`、`report.create`、诊断导出需管理员审计 | 备份加密/权限、恢复确认、导出脱敏、备份文件不进入前端静态目录 |
| 浏览器剪贴板 | 主题 JSON、配置片段、日志、密钥明文 | 前端统一 `useClipboard`/`CopyButton`；非安全上下文回退临时 textarea | 复制成功/失败由前端提示，失败不假装成功 | 点击复制按钮 | `POST /api/v1/audit/copy` 写 `clipboard.copy`，只记录元数据；敏感复制要求管理员 | P2-11 已落地统一内核、敏感复制审计和凭据/媒体/日志/主题入口；剩余复制入口在 P2-13 全量收敛，真机剪贴板权限仍需 QA |

## 3. 当前静态发现的风险/缺口

1. **AI Key 历史明文兼容路径**：P2-08 已覆盖两种情况：凭据库无记录时迁移并清空 settings；凭据库已有权威 `ai-primary`/`ai-fallback` 记录但 settings 仍残留明文时，`migrateAiCredentials()` 也会清空历史明文并返回 `cleared`。后续逐域验收仍需在 NAS 真实备份恢复场景验证迁移幂等性。
2. **T5 Token 文件未使用统一密封**：`src/adapters/t5.ts` 使用 `writeJson()` 保存 access/refresh token，依赖文件权限 0600；阶段 2 应评估 AES-GCM 密封或明确飞牛网关令牌存储边界。
3. **Webhook URL 可能内嵌 Token**：P2-08 已让 `publicSettings()` 和动态页面整体掩码 Webhook URL，计划更新也拒绝用掩码覆盖原值；但内部仍暂存于 `settings.json`，P2-09 需迁入统一密封渠道库并补 URL query token 脱敏/诊断扫描。
4. **ACME 私钥与证书私钥**：当前主要依赖文件系统权限和应用沙箱；诊断包/备份/导出必须显式排除或脱敏。
5. **终端输出与命令内容**：交互式 SSH/Docker exec 目前只确认连接和一次性 exec 审计，逐命令审计、敏感命令脱敏和会话回放策略需阶段 2 明确。
6. **浏览器复制审计已建立但入口未全量收敛**：P2-11 已提供 `clipboard.copy` 审计端点和统一前端内核；P2-13e 已完成敏感输入静态收敛（`SecretInput`/`SecretTextarea`/动态密码字段），剩余复制入口仍需在逐域实现和真机 QA 中继续核对。
7. **错误消息可能携带外部命令摘要**：例如 restic/站点/原生动作失败会截取 stderr；必须确保其中不含密码、Token、私钥或完整连接串。

## 4. 阶段 2 敏感内核要求

1. 统一 `SecretStore`：
   - `seal/openSealed/mask` 已存在，应扩展字段级策略、版本号、密钥轮换和损坏错误。
   - 所有新密钥字段必须默认密封，禁止直接写入 `settings.json`。
2. 统一 `PublicSerializer`：
   - 所有 API 响应经过敏感字段白名单/黑名单扫描；
   - 列表接口禁止返回 `*Sealed`、`privateKey`、`password`、`token`、`secret`、`apiKey`、`accessToken`、`refreshToken`。
3. 统一 reveal 服务：
   - 管理员 + CSRF + 能力检查 + 审计 + 30 秒有效期 + 响应 no-store；
   - 前端 `SecretInput`/小眼睛组件统一调用，不允许各页面自行拼接明文。
4. 统一日志脱敏：
   - 审计、事件、错误、诊断包、备份清单和前端控制台均使用同一脱敏规则；
   - 支持 `password=`、`api_key=`、`Authorization: Bearer`、PEM 私钥、URL query token、连接串密码。
5. 统一导出与备份：
   - 审计导出、诊断包、配置备份必须管理员权限；
   - 导出动作写审计；备份内容默认排除明文密钥或使用应用数据加密。
6. 前端组件：
   - `SecretInput` 支持掩码、小眼睛、复制、留空不修改、保存后不回显；
   - `SecretTextarea` 用于 SSH 私钥、证书私钥等多行 PEM，默认只读掩码，点击眼睛后才可编辑；
   - 动态表单 `password` 字段必须使用 `SecretInput`，页面不得出现裸 `type="password"`；媒体库 API Key 因需要服务端限时 reveal，保留专用 `useSecretReveal` + 小眼睛实现；
   - 复制失败要有降级提示，不得把密钥写入 `localStorage`；
   - 小眼睛显示期间设置自动隐藏和离开页面清理。

## 5. 必做测试点

### 后端契约

- 匿名访问所有 reveal/export/backup/download 接口：401。
- 普通用户访问 reveal/export/审计/诊断：403。
- 缺少/错误 CSRF：403。
- 所有列表响应不含明文敏感字段。
- reveal 成功后审计存在，审计 detail 不含明文。
- 错误响应、诊断包、审计导出和备份清单不含测试密钥。
- 旧 AI settings 明文迁移/清空路径有自动化测试。
- 临时密码文件在成功、失败、超时和进程异常后均被清理。

### 前端 UI

- 所有密码/Key/Token/私钥输入默认 `type=password` 或 `SecretInput`。
- 小眼睛点击后才请求 reveal，显示倒计时/自动隐藏。
- 复制按钮有成功/失败反馈；复制内容不进入 URL、localStorage 或控制台日志。
- 普通用户看不到 reveal/导出/审计入口；即使直接调用 API 也被后端拒绝。
- 移动端不得展示长期明文或允许高危黑级动作。

### NAS 真机只读巡查（需批准）

- 检查 `DATA_DIR`、`secrets.key`、`credentials.json`、`ssh-hosts.json`、`dns-accounts.json`、`acme.json`、T5 session 文件权限。
- 只执行 `ls -l`、`stat`、`find ... -maxdepth` 等只读命令；不得读取/打印密钥内容。
- 不执行备份、恢复、删除、防火墙、存储、电源或重启写操作。
