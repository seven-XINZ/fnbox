# FnBox 审计矩阵（P1-05 静态基线）

> 生成时间：2026-12-17T20:17:45.057Z
> 证据状态：**源码静态扫描，待运行时审计契约测试**。存在 `audit()` 调用不代表所有路径都已落盘，也不代表审计内容足够。

## 1. 审计存储现状

- 实现：`src/core/store.ts` 的 `audit()` 向 `DATA_DIR/audit/YYYY-MM-DD.jsonl` 追加 JSONL。
- 字段：`ts、actor、action、target、detail、deviceUser、prevHash、hash`。
- 注意：哈希链提供完整性线索，但不是独立防篡改存储；阶段 2 需评估轮转、备份、导出权限和敏感字段脱敏。

## 2. 汇总

| 指标 | 数量 |
| --- | ---: |
| 静态 audit() 调用 | 142 |
| 动作族 | 91 |
| 确认词守卫 | 19 |
| 必审覆盖域 | 12 |

## 3. 必审覆盖矩阵

| 域 | 要求 | 静态状态 | 证据 | 测试点 |
| --- | --- | --- | --- | --- |
| 认证与会话 | 会话撤销、T5 授权撤销、登录/网关身份失败、CSRF 失败、403 授权拒绝均应可追溯。 | PARTIAL | t5.revoke 有审计；session/revoke、verifyCsrf 拒绝、requireAdmin 拒绝未在静态扫描中发现 authz/session 审计。 | 普通用户访问管理员路由、错误 CSRF、过期会话、T5 撤销后访问均应返回正确错误并验证审计策略。 |
| 成功写操作 | 应用、Docker、文件、站点、证书、防火墙、备份、通知、凭据、媒体库、SSH 主机等成功动作记录 actor/action/target/detail。 | IMPLEMENTED_PARTIAL | 静态发现 142 个 audit() 调用，覆盖 91 个动作族；仍需逐路由验证。 | 每个写域至少一条成功审计，且 detail 不含密钥、完整密码或令牌明文。 |
| 失败写操作 | 外部命令失败、能力缺失、校验失败、回滚失败、备份失败和原生动作失败应记录 result=failed/ok=false/error。 | PARTIAL | native.action、appstore.action、restic、fnpack source sync、firewall 等存在失败审计；通用 AppError 拒绝路径未统一审计。 | 注入 Docker/SSH/native 失败，验证审计落盘、错误响应不泄露敏感命令输出给普通用户。 |
| 高危确认与取消 | YES/APPLY/DELETE/RESTORE 确认词缺失、错误、成功执行、用户取消和计划取消均应可审计。 | PARTIAL | 静态发现 19 处确认词守卫；plan.create/plan.apply 有审计，但取消/拒绝确认未发现统一审计事件。 | 错误确认词不得产生副作用；取消弹窗应记录 canceled 或至少在前端测试中证明无写请求；阶段 2 决定是否补后端 cancel 审计。 |
| 敏感信息揭示 | 凭据、媒体 API Key、AI Key、证书私钥等揭示必须记录 actor、target、时间、revealCount/服务类型，不记录明文。 | PARTIAL | credential.reveal 与 media-library.api-key.reveal 已存在；AI 配置 Key 与证书私钥下载/查看需逐项确认。 | 普通用户拒绝；管理员成功后审计存在；响应短期有效；审计 JSONL 不含明文；前端掩码和复制行为单独测试。 |
| 复制操作 | 密钥、配置片段、日志、主题 JSON 等复制应可追溯；若只在浏览器剪贴板完成，需明确服务端审计边界。 | DESIGN_DECISION | 前端历史巡检记录 5 条复制；当前静态扫描未发现统一复制审计 API 或 audit() 调用。 | 阶段 2 决定是否新增审计上报端点；未实现前文档必须声明浏览器复制不产生服务端审计，不得宣称已审计。 |
| 终端与 exec | SSH 会话连接、Docker exec 连接、一次性命令、命令内容/退出码/目标容器应审计；敏感命令需脱敏。 | PARTIAL | ssh.session.connect、docker.exec.connect、docker.exec.once、database.query 已存在；交互式终端每条命令是否审计需运行时确认。 | 建立 SSH/Docker exec 会话、执行只读命令、断开连接；验证审计 actor、目标、会话 ID、退出码和脱敏策略。 |
| 原生动作与宿主桥 | native.action 成功/失败、官方 API 与 SSH 回退通道、参数摘要、耗时和错误码必须审计。 | IMPLEMENTED_PARTIAL | src/adapters/native.ts 中 native.action 成功和失败均有 audit()；防火墙官方/SSH 通道也有 channel 字段。 | 模拟官方通道失败并走受控 SSH 回退；验证 channel、backup、ruleCount、错误摘要和权限校验。 |
| 文件与存储 | 上传、保存、删除、回收站、恢复、彻底删除、复制/移动计划和 ACL 检查应审计；存储/硬盘/电源保持只读。 | PARTIAL | file.upload、file.content.save、file.trash、file.restore、file.purge 与 plan 审计存在；ACL 检查和只读存储监控不应产生写审计。 | 路径穿越、越权访问、回收站恢复、复制/移动计划取消和存储只读接口分别测试。 |
| 站点、证书与 DNS | 站点保存/删除/重载/重启、证书申请/上传/自签/删除/接管、DNS 账号变更和 ACME 账户变更应审计。 | IMPLEMENTED_PARTIAL | sites.*、certs.*、dns.*、acme.* 审计调用丰富；需与权限矩阵和前端按钮逐一核对。 | 删除站点/证书、接管证书、重载配置、ACME 账户修改均验证确认词、审计和回滚备份。 |
| 备份与恢复 | 仓库增删改、初始化/测试/解锁、备份、恢复、快照删除和失败恢复应审计。 | IMPLEMENTED_PARTIAL | restic.repo.*、restic.job.*、restic.backup、restic.restore、restic.snapshot.delete 已存在。 | 恢复到原路径需 RESTORE 确认；失败恢复记录 warning/failed；审计不得包含仓库密码。 |
| 通知与告警 | 站内通知创建、已读、全部已读、删除、Webhook 测试和密封渠道变更应审计；飞牛通知只读同步不要求写审计。 | IMPLEMENTED_PARTIAL | notification.create/read/read-all/delete、notify.test 与 notify-webhook 的 credential.create/update/delete 已存在；alerts/fnos-notifications 为只读快照，不产生写审计；失败路径仍需运行时逐域验证。 | Webhook 测试失败、通知删除、已读状态和渠道配置变更均验证审计与错误提示；审计详情不得包含 Webhook URL 中的 token。 |

## 4. 动作族计数

| 动作族 | 调用数 |
| --- | ---: |
| firewall.ipblocker | 10 |
| appstore.fnpack | 9 |
| restic.repo | 6 |
| native.action | 4 |
| sites.runtime | 4 |
| ssh.host | 4 |
| certs.acme-account | 3 |
| docker.compose | 3 |
| media.plan | 3 |
| restic.job | 3 |
| access.ipdb | 3 |
| appstore.source | 2 |
| appstore.action | 2 |
| appstore.upload | 2 |
| backup.create | 2 |
| docker.exec | 2 |
| firewall.rule | 2 |
| action | 2 |
| restic.backup | 2 |
| sites.template | 2 |
| sites.${action} | 2 |
| action: string | 1 |
| ws.connect | 1 |
| appstore.github | 1 |
| backup.verify | 1 |
| certs.${source} | 1 |
| certs.selfsign | 1 |
| certs.issue | 1 |
| certs.delete | 1 |
| certs.adopt-all | 1 |
| dns.delete | 1 |
| existing ? 'dns.update' : 'dns | 1 |
| certs.batch-apply | 1 |
| certs.renew | 1 |
| clipboard.copy | 1 |
| existing ? 'credential.update' : 'credential | 1 |
| credential.delete | 1 |
| credential.reveal | 1 |
| database.query | 1 |
| file.trash | 1 |
| file.restore | 1 |
| file.purge | 1 |
| firewall.fnos | 1 |
| media-library.config | 1 |
| media-library.api-key | 1 |
| media.compose | 1 |
| media.server | 1 |
| notification.create | 1 |
| notification.read | 1 |
| notification.read-all | 1 |
| notification.delete | 1 |
| plan.create | 1 |
| plan.cancel | 1 |
| (dynamic) | 1 |
| plan.apply | 1 |
| restic.snapshot | 1 |
| restic.restore | 1 |
| sites.inventory-import | 1 |
| sites.logs-clear | 1 |
| sites.backup | 1 |
| sites.restore | 1 |
| sites.engine | 1 |
| sites.test | 1 |
| sites.reload | 1 |
| sites.default | 1 |
| sites.meta | 1 |
| sites.access-clear | 1 |
| sites.access | 1 |
| sites.save | 1 |
| sites.delete | 1 |
| sites.batch | 1 |
| sites.default-pages | 1 |
| ssh.session | 1 |
| task.create | 1 |
| task.update | 1 |
| task.delete | 1 |
| task.run | 1 |
| notify.test | 1 |
| file.upload | 1 |
| file.content | 1 |
| ai.rollback-draft | 1 |
| ai.ask | 1 |
| ai.plan-draft | 1 |
| settings.ai | 1 |
| settings.theme | 1 |
| settings.dashboard | 1 |
| t5.revoke | 1 |
| cert.download | 1 |
| report.create | 1 |
| audit.export | 1 |
| audit.verify | 1 |

## 5. 静态 audit() 调用明细

| 文件 | 行 | action | 成功线索 | 失败线索 | 揭示 | exec | native | plan |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| src/adapters/native.ts | 463 | native.action | 是 | 否 | 否 | 否 | 是 | 否 |
| src/adapters/native.ts | 466 | native.action | 否 | 是 | 否 | 否 | 是 | 否 |
| src/adapters/native.ts | 474 | native.action | 否 | 是 | 否 | 否 | 是 | 否 |
| src/adapters/native.ts | 477 | native.action | 是 | 否 | 否 | 否 | 是 | 否 |
| src/core/store.ts | 70 | action: string | 否 | 否 | 否 | 否 | 否 | 否 |
| src/core/ws-gateway.ts | 62 | ws.connect | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/acme.ts | 322 | certs.acme-account.create | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/acme.ts | 334 | certs.acme-account.update-email | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/acme.ts | 341 | certs.acme-account.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/appstore.ts | 84 | appstore.source.add | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/appstore.ts | 90 | appstore.source.remove | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/appstore.ts | 345 | appstore.action | 否 | 是 | 否 | 否 | 否 | 否 |
| src/domain/appstore.ts | 346 | appstore.action | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/appstore.ts | 368 | appstore.github.install | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/appstore.ts | 378 | appstore.upload.install | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/backups.ts | 32 | backup.create | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/backups.ts | 56 | backup.verify | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/certs.ts | 172 | certs.${source} | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/certs.ts | 201 | certs.selfsign | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/certs.ts | 227 | certs.issue | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/certs.ts | 244 | certs.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/certs.ts | 288 | certs.adopt-all | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/certs.ts | 324 | dns.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/certs.ts | 344 | existing ? 'dns.update' : 'dns.create | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/certs.ts | 359 | certs.batch-apply | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/certs.ts | 375 | certs.renew | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/clipboard-audit.ts | 32 | clipboard.copy | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/credentials.ts | 137 | existing ? 'credential.update' : 'credential.create | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/credentials.ts | 151 | credential.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/credentials.ts | 163 | credential.reveal | 否 | 否 | 是 | 否 | 否 | 否 |
| src/domain/databases.ts | 219 | database.query | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/docker-compose.ts | 249 | docker.compose.file.save | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/docker-compose.ts | 278 | docker.compose.upgrade | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/docker-compose.ts | 304 | docker.compose.upgrade | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/docker-exec-terminal.ts | 146 | docker.exec.connect | 否 | 否 | 否 | 是 | 否 | 否 |
| src/domain/files.ts | 22 | file.trash | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/files.ts | 34 | file.restore | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/files.ts | 44 | file.purge | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/firewall.ts | 275 | firewall.rule.add | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/firewall.ts | 319 | firewall.rule.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 342 | firewall.fnos.ssh_probe | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 723 | firewall.ipblocker.deny.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 731 | firewall.ipblocker.deny.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 740 | firewall.ipblocker.allow.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 748 | firewall.ipblocker.allow.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 760 | firewall.ipblocker.deny.add | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 768 | firewall.ipblocker.deny.add | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 777 | firewall.ipblocker.allow.add | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 785 | firewall.ipblocker.allow.add | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 814 | firewall.ipblocker.auto-rule | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 818 | firewall.ipblocker.auto-rule | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 915 | action | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnos-firewall.ts | 921 | action | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnpack-sources.ts | 134 | appstore.fnpack.source.add | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnpack-sources.ts | 150 | appstore.fnpack.source.update | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnpack-sources.ts | 158 | appstore.fnpack.source.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnpack-sources.ts | 305 | appstore.fnpack.source.sync | 否 | 是 | 否 | 否 | 否 | 否 |
| src/domain/fnpack-sources.ts | 312 | appstore.fnpack.source.sync | 否 | 是 | 否 | 否 | 否 | 否 |
| src/domain/fnpack-sources.ts | 322 | appstore.fnpack.source.sync | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnpack-sources.ts | 348 | appstore.fnpack.source.sync | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/fnpack-sources.ts | 460 | appstore.fnpack.install | 否 | 是 | 否 | 否 | 否 | 否 |
| src/domain/fnpack-sources.ts | 465 | appstore.fnpack.install | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/media-library.ts | 512 | media-library.config.save | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/media-library.ts | 530 | media-library.api-key.reveal | 否 | 否 | 是 | 否 | 否 | 否 |
| src/domain/media-library.ts | 969 | media.plan.create | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/media-library.ts | 993 | media.compose.write | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/media-library.ts | 1011 | media.server.scan | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/media-library.ts | 1057 | media.plan.apply.failed | 否 | 是 | 否 | 否 | 否 | 否 |
| src/domain/media-library.ts | 1062 | media.plan.apply | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/notifications.ts | 81 | notification.create | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/notifications.ts | 94 | notification.read | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/notifications.ts | 113 | notification.read-all | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/notifications.ts | 124 | notification.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/plans.ts | 137 | plan.create | 否 | 否 | 否 | 否 | 否 | 是 |
| src/domain/plans.ts | 209 | plan.cancel | 否 | 否 | 否 | 否 | 否 | 是 |
| src/domain/plans.ts | 358 |  | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/plans.ts | 360 | backup.create | 否 | 是 | 否 | 否 | 否 | 否 |
| src/domain/plans.ts | 436 | plan.apply | 否 | 否 | 否 | 否 | 否 | 是 |
| src/domain/restic-backup.ts | 353 | restic.repo.create | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/restic-backup.ts | 384 | restic.repo.update | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/restic-backup.ts | 393 | restic.repo.delete | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/restic-backup.ts | 521 | restic.repo.init | 否 | 是 | 否 | 否 | 否 | 否 |
| src/domain/restic-backup.ts | 546 | restic.repo.test | 否 | 是 | 否 | 否 | 否 | 否 |
| src/domain/restic-backup.ts | 593 | restic.job.create | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/restic-backup.ts | 614 | restic.job.update | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/restic-backup.ts | 622 | restic.job.delete | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/restic-backup.ts | 693 | restic.backup.dry-run | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/restic-backup.ts | 747 | restic.backup | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/restic-backup.ts | 757 | restic.repo.unlock | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/restic-backup.ts | 837 | restic.snapshot.delete | 是 | 否 | 否 | 否 | 否 | 否 |
| src/domain/restic-backup.ts | 928 | restic.restore | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/site-extras.ts | 120 | sites.template.save | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/site-extras.ts | 129 | sites.template.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/site-extras.ts | 186 | sites.runtime.ext | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/site-extras.ts | 195 | sites.runtime.cache | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/site-extras.ts | 199 | sites.runtime.${action} | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/site-extras.ts | 227 | sites.runtime.create | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/site-inventory.ts | 177 | sites.inventory-import | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 423 | sites.logs-clear | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 444 | sites.backup | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 466 | sites.restore | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 504 | sites.engine.install | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 523 | sites.test | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 525 | sites.reload | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 536 | sites.${action} | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 578 | sites.default | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 599 | sites.meta | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 633 | sites.access-clear | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 662 | sites.access | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 702 | sites.save | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 748 | sites.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 776 | sites.${action} | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 823 | sites.batch.${action} | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/sites.ts | 877 | sites.default-pages.set | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/ssh-hosts.ts | 193 | ssh.host.create | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/ssh-hosts.ts | 256 | ssh.host.update | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/ssh-hosts.ts | 265 | ssh.host.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/ssh-hosts.ts | 293 | ssh.host.fingerprint | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/ssh-terminal.ts | 190 | ssh.session.connect | 否 | 否 | 否 | 是 | 否 | 否 |
| src/domain/tasks.ts | 21 | task.create | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/tasks.ts | 31 | task.update | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/tasks.ts | 36 | task.delete | 否 | 否 | 否 | 否 | 否 | 否 |
| src/domain/tasks.ts | 68 | task.run | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 234 | notify.test | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 316 | file.upload | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 335 | file.content.save | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 545 | ai.rollback-draft | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 699 | ai.ask | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 741 | ai.plan-draft | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 838 | settings.ai.update | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 856 | settings.theme.update | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 874 | settings.dashboard.update | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 977 | t5.revoke | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 2381 | access.ipdb.import | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 2403 | access.ipdb.settings | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 2419 | access.ipdb.update | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 2481 | cert.download | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 2588 | report.create | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 2632 | audit.export | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 2643 | audit.verify | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 2714 | appstore.upload | 否 | 否 | 否 | 否 | 否 | 否 |
| src/server.ts | 2831 | docker.exec.once | 否 | 否 | 否 | 是 | 否 | 否 |

## 6. 确认词守卫样本

| 文件 | 行 | 代码片段 |
| --- | --- | --- |
| src/domain/appstore.ts | 318 | if (confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 APPLY', '确认影响后传入 confirm=APPLY'); |
| src/domain/appstore.ts | 328 | if (YELLOW.has(action) && confirm !== 'YES') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 YES', '确认影响后传入 confirm=YES'); |
| src/domain/appstore.ts | 352 | if (confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 APPLY', '确认影响后传入 confirm=APPLY'); |
| src/domain/appstore.ts | 374 | if (confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 APPLY', '确认影响后传入 confirm=APPLY'); |
| src/domain/certs.ts | 233 | if (input.confirm !== 'DELETE') throw new AppError('FNBOX_PRECONDITION', '删除证书需要确认词 DELETE', '传入 confirm=DELETE'); |
| src/domain/databases.ts | 209 | if (write && record.confirm !== 'APPLY') { |
| src/domain/media-library.ts | 1022 | if (plan.risk === 'red' && input.confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '高危动作需要确认词 APPLY', '确认影响清单后传入 confirm=APPLY'); |
| src/domain/media-library.ts | 1023 | if (plan.risk === 'yellow' && input.confirm !== 'YES') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 YES', '确认影响后传入 confirm=YES'); |
| src/domain/restic-backup.ts | 819 | if (confirm !== 'DELETE') throw new AppError('FNBOX_PRECONDITION', '删除快照必须输入确认词 DELETE'); |
| src/domain/restic-backup.ts | 880 | if (input.confirm !== 'RESTORE') throw new AppError('FNBOX_PRECONDITION', '恢复到原路径必须输入确认词 RESTORE'); |
| src/domain/sites.ts | 515 | if (input.confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '清空站点日志需要确认词 APPLY', '传入 confirm=APPLY'); |
| src/domain/sites.ts | 520 | if (action === 'reload' && input.confirm !== 'YES') throw new AppError('FNBOX_PRECONDITION', '重载配置需要确认词 YES', '传入 confirm=YES'); |
| src/domain/sites.ts | 532 | if (input.confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '高危动作需要确认词 APPLY', '传入 confirm=APPLY'); |
| src/domain/sites.ts | 552 | if (input.confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '设置默认站点需要确认词 APPLY', '传入 confirm=APPLY'); |
| src/domain/sites.ts | 619 | if (input.confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '关闭访问控制需要确认词 APPLY', '传入 confirm=APPLY'); |
| src/domain/sites.ts | 710 | if (input.confirm !== 'DELETE') throw new AppError('FNBOX_PRECONDITION', '删除站点需要确认词 DELETE', '传入 confirm=DELETE'); |
| src/domain/sites.ts | 847 | if (input.confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '修改默认页面需要确认词 APPLY', '传入 confirm=APPLY'); |
| src/server.ts | 1531 | if (b.confirm !== 'APPLY') throw new AppError('FNBOX_BAD_REQUEST', '需要 APPLY 确认', '导入登记只写 fnbox 数据，不修改站点配置'); |
| src/server.ts | 2224 | ok(res, await setFnosFirewallEnabled(principal.uid, Boolean(b.enable), principal.username, b.confirm === true, b.hostId ? String(b.hostId) : undefined)); |

## 7. 阶段 2 审计内核要求

1. 统一审计事件 schema：`ts、actor、uid、sessionId、action、target、result、reason、requestId、ip、userAgent、detail、prevHash、hash`。
2. 审计写入必须在权限校验、CSRF、确认词和能力检查之后；拒绝路径也要有可配置的安全审计。
3. 成功、失败、拒绝、取消、敏感揭示、复制上报、终端会话和原生动作均要有测试。
4. 审计 detail 必须脱敏：密码、API Key、Token、私钥、完整连接串和命令中的密钥参数不得落盘。
5. 审计查询/导出必须管理员权限并记录导出行为；普通用户只能看到自己的会话相关审计（如产品决定）。
6. 浏览器复制是否上报服务端需要在阶段 2 明确；未实现前不得在文档中声称复制已服务端审计。
