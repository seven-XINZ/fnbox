# FnBox 权限矩阵（P1-04 静态基线）

> 生成时间：2026-12-17T19:45:12.706Z
> 证据状态：**源码静态启发式，待契约测试和运行时验证**。本文件不把静态命中等同于已通过权限测试。

## 1. 全局身份与授权模型

| 角色/机制 | 静态结论 |
| --- | --- |
| 匿名 | `handle()` 对 `/api/` 调用 `principalOf(req)`；无网关身份且未启用开发身份时返回 401。 |
| 普通用户 | 可访问代码未声明 `requireAdmin` 的接口；非 GET 仍需 CSRF；管理员路由返回 403。 |
| 管理员 | 可访问静态命中 `requireAdmin(p)` 的路由；敏感写、审计、揭示、原生动作和防火墙等需逐项测试。 |
| CSRF | 非 GET/HEAD/OPTIONS 必须通过 `verifyCsrf`；GET 不校验 CSRF。 |
| 能力层 | T1/T3/T5/native 缺失时应返回 `FNBOX_CAPABILITY`，前端显示受限原因，不使用 mock。 |
| 敏感揭示 | reveal 类接口必须管理员、CSRF、审计、短期明文、前端掩码和复制审计；P1-05 继续细化。 |

## 2. 汇总

| 指标 | 数量 |
| --- | ---: |
| 精确路由 | 172 |
| 静态写路由 | 104 |
| 静态管理员路由 | 120 |
| 敏感/写路由 | 125 |
| 待人工/测试复核 | 84 |

## 3. 复核队列

| 路由 | 方法 | CSRF | 管理员 | 能力线索 | 复核原因 | 前端调用 |
| --- | --- | --- | --- | --- | --- | ---: |
| /api/v1/access-map | GET | 否 | 否 | T3,probe | NOT_IN_OPENAPI | 4 |
| /api/v1/access-map/ipdb/import | POST | 否 | 是 |  | WRITE_WITHOUT_STATIC_CSRF | 1 |
| /api/v1/ai/ask | POST | 是 | 否 | T1,T3,probe | SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN | 2 |
| /api/v1/alerts/fnos-notifications | GET | 否 | 是 |  | NOT_IN_OPENAPI | 0 |
| /api/v1/appstore/action | POST | 是 | 否 |  | SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI | 1 |
| /api/v1/appstore/data | GET | 否 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/appstore/detail | GET,POST | 否 | 否 |  | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI | 0 |
| /api/v1/appstore/github-install | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/appstore/icon | GET | 是 | 是 |  | NOT_IN_OPENAPI | 0 |
| /api/v1/appstore/sources | DELETE,GET,POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/appstore/upload | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/audit/verify | GET | 否 | 是 |  | NOT_IN_OPENAPI | 0 |
| /api/v1/backups | GET,POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/backups/:id/verify | POST | 是 | 是 |  | NOT_IN_OPENAPI | 0 |
| /api/v1/config/credentials | GET,POST | 否 | 是 |  | WRITE_WITHOUT_STATIC_CSRF | 4 |
| /api/v1/databases | GET | 否 | 否 |  | NOT_IN_OPENAPI | 2 |
| /api/v1/databases/:id/query | POST | 否 | 否 | T3,probe | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI | 0 |
| /api/v1/docker/compose/projects/:project/file | GET,POST | 是 | 是 | T3,probe | NOT_IN_OPENAPI | 0 |
| /api/v1/docker/compose/projects/:project/upgrade | POST | 是 | 是 | T3,probe | NOT_IN_OPENAPI | 0 |
| /api/v1/docker/containers/:id/commit | POST | 是 | 是 | T3,probe | NOT_IN_OPENAPI | 0 |
| /api/v1/docker/containers/:id/exec | POST | 否 | 否 | T3,probe | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI | 0 |
| /api/v1/docker/containers/:id/inspect | GET | 否 | 否 | T3,probe | NOT_IN_OPENAPI | 0 |
| /api/v1/docker/containers/:id/rename | POST | 是 | 是 | T3,probe | NOT_IN_OPENAPI | 0 |
| /api/v1/docker/containers/:id/stats | GET | 否 | 否 | T3,probe | NOT_IN_OPENAPI | 0 |
| /api/v1/docker/overview | GET | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/docker/registry | GET | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/docker/volumes/:name/delete | POST | 是 | 是 | T3,probe | NOT_IN_OPENAPI | 0 |
| /api/v1/files/acl | POST | 是 | 否 | T1,probe | SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN | 0 |
| /api/v1/files/content | GET,POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/files/download | GET | 否 | 否 |  | NOT_IN_OPENAPI | 0 |
| /api/v1/files/trash | GET | 否 | 否 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/files/upload | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/firewall | GET | 是 | 是 | T3,probe | NOT_IN_OPENAPI | 14 |
| /api/v1/firewall/fnos | GET | 否 | 是 |  | NOT_IN_OPENAPI | 3 |
| /api/v1/firewall/fnos/enable | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/firewall/fnos/rules | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/firewall/fnos/ssh-probe | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/firewall/ipblocker | GET | 否 | 是 |  | NOT_IN_OPENAPI | 5 |
| /api/v1/firewall/ipblocker/allow/add | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/firewall/ipblocker/allow/delete | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/firewall/ipblocker/auto-rule | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/firewall/ipblocker/deny/add | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/firewall/ipblocker/deny/delete | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/firewall/port-forwards | GET | 否 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/firewall/rules | POST | 否 | 是 |  | WRITE_WITHOUT_STATIC_CSRF,NOT_IN_OPENAPI | 2 |
| /api/v1/firewall/rules/delete | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/guard | GET,POST | 是 | 是 |  | NOT_IN_OPENAPI | 2 |
| /api/v1/guard/remove | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/media-library/config/reveal | POST | 否 | 是 |  | WRITE_WITHOUT_STATIC_CSRF | 1 |
| /api/v1/monitor/system | GET | 否 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/native/action | POST | 否 | 否 | native-cli | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN | 3 |
| /api/v1/notifications/:id | DELETE | 是 | 否 |  | SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN | 0 |
| /api/v1/plans/:id/cancel | POST | 是 | 是 |  | NOT_IN_OPENAPI | 0 |
| /api/v1/reports/run | POST | 否 | 否 | probe | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN | 0 |
| /api/v1/restic/repos | GET,POST | 否 | 是 |  | WRITE_WITHOUT_STATIC_CSRF | 8 |
| /api/v1/restic/restores | GET | 否 | 是 |  | NOT_IN_OPENAPI | 0 |
| /api/v1/restic/runs | GET | 否 | 是 |  | NOT_IN_OPENAPI | 0 |
| /api/v1/session/revoke | POST | 否 | 否 |  | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI | 0 |
| /api/v1/settings/dashboard | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/settings/theme | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/acme-account | GET,POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/backups | GET,POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/batch | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/batch-cert | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/cert/download | GET | 否 | 否 | T3,probe | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/changes | GET | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/install | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/inventory | GET | 否 | 否 | T3,probe | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/inventory/import | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/logs | GET | 否 | 否 | T3,probe | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/runtime | POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/runtimes | GET | 否 | 否 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/sites/templates | GET,POST | 是 | 是 |  | NOT_IN_OPENAPI | 1 |
| /api/v1/ssh/hosts | GET,POST | 否 | 否 |  | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI | 3 |
| /api/v1/ssh/hosts/:id | DELETE,PUT | 是 | 是 |  | NOT_IN_OPENAPI | 0 |
| /api/v1/ssh/hosts/:id/test | POST | 是 | 是 |  | NOT_IN_OPENAPI | 0 |
| /api/v1/t5/finish | POST | 是 | 否 |  | SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI | 0 |
| /api/v1/t5/revoke | POST | 是 | 否 |  | SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI | 0 |
| /api/v1/t5/start | POST | 否 | 否 |  | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI | 0 |
| /api/v1/t5/status | GET | 否 | 否 | probe | NOT_IN_OPENAPI | 0 |
| /api/v1/t5/system | GET | 否 | 否 | T5 | NOT_IN_OPENAPI | 0 |
| /api/v1/tasks | GET,POST | 否 | 否 |  | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI | 2 |
| /api/v1/tasks/:id | DELETE,PATCH | 是 | 是 |  | NOT_IN_OPENAPI | 0 |
| /api/v1/tasks/:id/run | POST | 是 | 是 |  | NOT_IN_OPENAPI | 0 |

## 4. 路由权限矩阵

| 路由 | 方法 | CSRF 静态 | 管理员静态 | 能力线索 | 敏感/写 | 前端调用 | 复核 |
| --- | --- | --- | --- | --- | --- | ---: | --- |
| /api/health | GET? | 否 | 否 |  |  | 0 |  |
| /api/v1/access-map | GET | 否 | 否 | T3,probe | 否 | 4 | NOT_IN_OPENAPI |
| /api/v1/access-map/aggregates | GET | 否 | 是 |  | 否 | 0 |  |
| /api/v1/access-map/ipdb/import | POST | 否 | 是 |  |  | 1 | WRITE_WITHOUT_STATIC_CSRF |
| /api/v1/access-map/ipdb/settings | PATCH | 是 | 是 |  | upload | 1 |  |
| /api/v1/access-map/ipdb/status | GET | 否 | 是 |  | 否 | 1 |  |
| /api/v1/access-map/ipdb/update | POST | 是 | 是 |  |  | 1 |  |
| /api/v1/ai/ask | POST | 是 | 否 | T1,T3,probe | cert | 2 | SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN |
| /api/v1/ai/plan-draft | POST | 是 | 是 | T3,probe |  | 1 |  |
| /api/v1/ai/sessions | GET | 是 | 是 |  | delete | 1 |  |
| /api/v1/ai/sessions/:id | GET | 否 | 否 |  | 否 | 0 |  |
| /api/v1/ai/tools | GET | 否 | 否 |  | 否 | 1 |  |
| /api/v1/alerts | GET | 否 | 否 |  | 否 | 6 |  |
| /api/v1/alerts/:id/ack | POST | 是 | 是 |  | apply | 0 |  |
| /api/v1/alerts/:id/close | POST | 是 | 是 |  | apply | 0 |  |
| /api/v1/alerts/channels/test | POST | 是 | 是 |  | webhook | 0 |  |
| /api/v1/alerts/fnos-notifications | GET | 否 | 是 |  | 否 | 0 | NOT_IN_OPENAPI |
| /api/v1/alerts/rules | GET,POST | 是 | 是 |  | apply | 2 |  |
| /api/v1/alerts/rules/:id | DELETE,PATCH | 是 | 是 |  | apply,delete | 0 |  |
| /api/v1/appstore/action | POST | 是 | 否 |  |  | 1 | SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI |
| /api/v1/appstore/data | GET | 否 | 是 |  | 否 | 1 | NOT_IN_OPENAPI |
| /api/v1/appstore/detail | GET,POST | 否 | 否 |  |  | 0 | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI |
| /api/v1/appstore/fnpack-install/apply | POST | 是 | 是 |  | apply,install | 1 |  |
| /api/v1/appstore/fnpack-install/preview | POST | 是 | 是 |  | install | 1 |  |
| /api/v1/appstore/fnpack-sources | GET,POST | 是 | 是 |  | delete | 3 |  |
| /api/v1/appstore/fnpack-sources/:id | DELETE,PATCH | 是 | 是 |  |  | 0 |  |
| /api/v1/appstore/fnpack-sources/:id/cache | GET | 否 | 否 |  | 否 | 0 |  |
| /api/v1/appstore/fnpack-sources/:id/sync | POST | 是 | 是 |  | delete | 0 |  |
| /api/v1/appstore/github-install | POST | 是 | 是 |  | install | 1 | NOT_IN_OPENAPI |
| /api/v1/appstore/icon | GET | 是 | 是 |  | upload | 0 | NOT_IN_OPENAPI |
| /api/v1/appstore/sources | DELETE,GET,POST | 是 | 是 |  | apply | 1 | NOT_IN_OPENAPI |
| /api/v1/appstore/upload | POST | 是 | 是 |  | install,upload | 1 | NOT_IN_OPENAPI |
| /api/v1/audit/export | GET | 否 | 否 | probe | 否 | 1 |  |
| /api/v1/audit/verify | GET | 否 | 是 |  | 否 | 0 | NOT_IN_OPENAPI |
| /api/v1/backups | GET,POST | 是 | 是 |  |  | 1 | NOT_IN_OPENAPI |
| /api/v1/backups/:id/verify | POST | 是 | 是 |  |  | 0 | NOT_IN_OPENAPI |
| /api/v1/capabilities | GET | 否 | 否 |  | 否 | 0 |  |
| /api/v1/checks | GET | 否 | 是 |  | 否 | 2 |  |
| /api/v1/checks/run | POST | 是 | 是 |  |  | 1 |  |
| /api/v1/config/credentials | GET,POST | 否 | 是 |  | credential,cert | 4 | WRITE_WITHOUT_STATIC_CSRF |
| /api/v1/config/credentials/:id | DELETE | 是 | 是 |  | credential,reveal | 0 |  |
| /api/v1/config/credentials/:id/reveal | POST | 是 | 是 |  | credential,reveal | 0 |  |
| /api/v1/config/credentials/migrate-ai | POST | 是 | 是 |  | credential | 1 |  |
| /api/v1/dashboard/live | GET | 是 | 是 |  | apply | 0 |  |
| /api/v1/databases | GET | 否 | 否 |  | dns | 2 | NOT_IN_OPENAPI |
| /api/v1/databases/:id/query | POST | 否 | 否 | T3,probe |  | 0 | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI |
| /api/v1/diagnostics | GET | 是 | 是 |  | credential,delete | 0 |  |
| /api/v1/diagnostics/export | GET | 是 | 是 |  | 否 | 0 |  |
| /api/v1/docker/compose/projects/:project/file | GET,POST | 是 | 是 | T3,probe |  | 0 | NOT_IN_OPENAPI |
| /api/v1/docker/compose/projects/:project/upgrade | POST | 是 | 是 | T3,probe | apply | 0 | NOT_IN_OPENAPI |
| /api/v1/docker/containers | GET | 否 | 否 |  | 否 | 7 |  |
| /api/v1/docker/containers/:id/commit | POST | 是 | 是 | T3,probe |  | 0 | NOT_IN_OPENAPI |
| /api/v1/docker/containers/:id/exec | POST | 否 | 否 | T3,probe |  | 0 | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI |
| /api/v1/docker/containers/:id/inspect | GET | 否 | 否 | T3,probe | 否 | 0 | NOT_IN_OPENAPI |
| /api/v1/docker/containers/:id/logs | GET | 否 | 否 | T3,probe | 否 | 0 |  |
| /api/v1/docker/containers/:id/rename | POST | 是 | 是 | T3,probe |  | 0 | NOT_IN_OPENAPI |
| /api/v1/docker/containers/:id/stats | GET | 否 | 否 | T3,probe | 否 | 0 | NOT_IN_OPENAPI |
| /api/v1/docker/overview | GET | 是 | 是 |  | firewall | 1 | NOT_IN_OPENAPI |
| /api/v1/docker/registry | GET | 是 | 是 |  | 否 | 1 | NOT_IN_OPENAPI |
| /api/v1/docker/volumes | POST | 是 | 是 | T3,probe |  | 2 |  |
| /api/v1/docker/volumes/:name/delete | POST | 是 | 是 | T3,probe | delete | 0 | NOT_IN_OPENAPI |
| /api/v1/files | GET | 否 | 否 | T1,probe | 否 | 4 |  |
| /api/v1/files/acl | POST | 是 | 否 | T1,probe | acl | 0 | SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN |
| /api/v1/files/content | GET,POST | 是 | 是 |  |  | 1 | NOT_IN_OPENAPI |
| /api/v1/files/download | GET | 否 | 否 |  | 否 | 0 | NOT_IN_OPENAPI |
| /api/v1/files/plan-copy | POST | 是 | 是 |  |  | 0 |  |
| /api/v1/files/plan-delete | POST | 是 | 是 |  | delete | 0 |  |
| /api/v1/files/plan-move | POST | 是 | 是 |  |  | 0 |  |
| /api/v1/files/trash | GET | 否 | 否 |  | 否 | 1 | NOT_IN_OPENAPI |
| /api/v1/files/upload | POST | 是 | 是 |  | upload | 1 | NOT_IN_OPENAPI |
| /api/v1/firewall | GET | 是 | 是 | T3,probe | firewall,delete | 14 | NOT_IN_OPENAPI |
| /api/v1/firewall/fnos | GET | 否 | 是 |  | ssh,firewall | 3 | NOT_IN_OPENAPI |
| /api/v1/firewall/fnos/enable | POST | 是 | 是 |  | ssh,firewall | 1 | NOT_IN_OPENAPI |
| /api/v1/firewall/fnos/rules | POST | 是 | 是 |  | firewall | 1 | NOT_IN_OPENAPI |
| /api/v1/firewall/fnos/ssh-probe | POST | 是 | 是 |  | ssh,firewall,delete | 1 | NOT_IN_OPENAPI |
| /api/v1/firewall/ipblocker | GET | 否 | 是 |  | firewall | 5 | NOT_IN_OPENAPI |
| /api/v1/firewall/ipblocker/allow/add | POST | 是 | 是 |  | firewall | 1 | NOT_IN_OPENAPI |
| /api/v1/firewall/ipblocker/allow/delete | POST | 是 | 是 |  | firewall,delete | 1 | NOT_IN_OPENAPI |
| /api/v1/firewall/ipblocker/auto-rule | POST | 是 | 是 |  | firewall | 1 | NOT_IN_OPENAPI |
| /api/v1/firewall/ipblocker/deny/add | POST | 是 | 是 |  | firewall,delete | 1 | NOT_IN_OPENAPI |
| /api/v1/firewall/ipblocker/deny/delete | POST | 是 | 是 |  | firewall,delete | 1 | NOT_IN_OPENAPI |
| /api/v1/firewall/port-forwards | GET | 否 | 是 |  | firewall | 1 | NOT_IN_OPENAPI |
| /api/v1/firewall/rules | POST | 否 | 是 |  | firewall | 2 | WRITE_WITHOUT_STATIC_CSRF,NOT_IN_OPENAPI |
| /api/v1/firewall/rules/delete | POST | 是 | 是 |  | firewall,delete | 1 | NOT_IN_OPENAPI |
| /api/v1/guard | GET,POST | 是 | 是 |  |  | 2 | NOT_IN_OPENAPI |
| /api/v1/guard/remove | POST | 是 | 是 |  | apply | 1 | NOT_IN_OPENAPI |
| /api/v1/logs/search | GET | 否 | 否 |  | 否 | 1 |  |
| /api/v1/media-library/compose/preview | POST | 是 | 是 |  |  | 1 |  |
| /api/v1/media-library/config | GET,PUT | 是 | 是 |  | reveal,apikey | 2 |  |
| /api/v1/media-library/config/reveal | POST | 否 | 是 |  | reveal | 1 | WRITE_WITHOUT_STATIC_CSRF |
| /api/v1/media-library/plans | GET,POST | 是 | 是 |  |  | 2 |  |
| /api/v1/media-library/plans/:id/apply | POST | 是 | 是 |  | apply | 0 |  |
| /api/v1/media-library/scan | POST | 是 | 是 |  |  | 1 |  |
| /api/v1/media-library/stack-guides | GET | 是 | 是 |  | restore | 1 |  |
| /api/v1/media-library/stack-inspection | GET | 否 | 是 |  | 否 | 1 |  |
| /api/v1/media-library/status | GET | 否 | 是 |  | 否 | 1 |  |
| /api/v1/metrics | GET | 否 | 否 | T3,probe | 否 | 1 |  |
| /api/v1/monitor/system | GET | 否 | 是 |  | 否 | 1 | NOT_IN_OPENAPI |
| /api/v1/native/action | POST | 否 | 否 | native-cli | native/action | 3 | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN |
| /api/v1/native/domains | GET | 否 | 否 | native-cli | 否 | 0 |  |
| /api/v1/native/read/:id | GET | 否 | 否 |  | 否 | 0 |  |
| /api/v1/native/status | GET | 是 | 是 | T3,probe | apply | 0 |  |
| /api/v1/nav | GET | 是 | 否 |  | 否 | 1 |  |
| /api/v1/notifications | GET,POST | 是 | 是 |  | ssh,delete | 3 |  |
| /api/v1/notifications/:id | DELETE | 是 | 否 |  |  | 0 | SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN |
| /api/v1/notifications/read | POST | 是 | 是 |  |  | 1 |  |
| /api/v1/openapi | GET | 否 | 否 |  | 否 | 0 |  |
| /api/v1/overview | GET | 是 | 否 |  | 否 | 0 |  |
| /api/v1/pages/:id | GET | 否 | 否 | T3,probe | 否 | 0 |  |
| /api/v1/plans | GET,POST | 是 | 是 |  |  | 11 |  |
| /api/v1/plans/:id | GET | 否 | 否 |  | 否 | 0 |  |
| /api/v1/plans/:id/apply | POST | 是 | 是 |  | apply | 0 |  |
| /api/v1/plans/:id/cancel | POST | 是 | 是 |  |  | 0 | NOT_IN_OPENAPI |
| /api/v1/plans/:id/rollback-draft | POST | 是 | 是 |  |  | 0 |  |
| /api/v1/plans/:id/verify | GET | 否 | 是 |  | 否 | 0 |  |
| /api/v1/plans/kinds | GET | 否 | 否 |  | 否 | 0 |  |
| /api/v1/reports/run | POST | 否 | 否 | probe |  | 0 | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN |
| /api/v1/restic/backrest | GET | 否 | 是 |  | restore | 1 |  |
| /api/v1/restic/jobs | GET,POST | 是 | 是 |  |  | 4 |  |
| /api/v1/restic/jobs/:id | DELETE,PATCH | 是 | 是 |  |  | 0 |  |
| /api/v1/restic/jobs/:id/dry-run | POST | 是 | 是 |  | delete | 0 |  |
| /api/v1/restic/jobs/:id/run | POST | 是 | 是 |  |  | 0 |  |
| /api/v1/restic/repos | GET,POST | 否 | 是 |  |  | 8 | WRITE_WITHOUT_STATIC_CSRF |
| /api/v1/restic/repos/:id | DELETE,PATCH | 是 | 是 |  |  | 0 |  |
| /api/v1/restic/repos/:id/init | POST | 是 | 是 |  | delete | 0 |  |
| /api/v1/restic/repos/:id/snapshots | GET | 是 | 是 | T3,T5,native-cli,probe | credential,reveal,apikey,cert,dns,ssh,firewall,native/action,apply,delete,restore,install,upload | 0 |  |
| /api/v1/restic/repos/:id/snapshots/:snapshot | DELETE | 是 | 是 |  |  | 0 |  |
| /api/v1/restic/repos/:id/snapshots/:snapshot/tree | GET | 否 | 否 |  | 否 | 0 |  |
| /api/v1/restic/repos/:id/test | POST | 是 | 是 |  |  | 0 |  |
| /api/v1/restic/repos/:id/unlock | POST | 是 | 是 |  |  | 0 |  |
| /api/v1/restic/restore | POST | 是 | 是 |  | delete,restore | 1 |  |
| /api/v1/restic/restores | GET | 否 | 是 |  | restore | 0 | NOT_IN_OPENAPI |
| /api/v1/restic/runs | GET | 否 | 是 |  | 否 | 0 | NOT_IN_OPENAPI |
| /api/v1/restic/status | GET | 否 | 是 |  | 否 | 1 |  |
| /api/v1/session | GET | 是 | 是 |  | 否 | 1 |  |
| /api/v1/session/revoke | POST | 否 | 否 |  | token | 0 | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI |
| /api/v1/settings | GET | 否 | 否 |  | 否 | 5 |  |
| /api/v1/settings/ai | POST | 是 | 是 |  | credential,secret,apikey,settings/ai | 1 |  |
| /api/v1/settings/dashboard | POST | 是 | 是 |  |  | 1 | NOT_IN_OPENAPI |
| /api/v1/settings/probe | POST | 是 | 是 | probe |  | 0 |  |
| /api/v1/settings/theme | POST | 是 | 是 |  | credential,secret,apikey,settings/ai | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/acme-account | GET,POST | 是 | 是 |  | cert,apply | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/action | POST | 是 | 是 | T3,probe | apply | 1 |  |
| /api/v1/sites/backups | GET,POST | 是 | 是 |  | apply,install | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/batch | POST | 是 | 是 |  | password,delete | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/batch-cert | POST | 是 | 是 |  | cert,delete | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/cert | POST | 是 | 是 |  | secret,cert,dns | 3 |  |
| /api/v1/sites/cert/adopt | GET | 否 | 否 |  | cert | 1 |  |
| /api/v1/sites/cert/download | GET | 否 | 否 | T3,probe | cert,dns | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/certs | GET | 否 | 否 | T5,native-cli | cert | 1 |  |
| /api/v1/sites/changes | GET | 是 | 是 |  | cert,apply,delete,upload | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/config | GET | 是 | 是 | native-cli | native/action,apply | 1 |  |
| /api/v1/sites/data | GET | 否 | 否 | T3,probe | 否 | 0 |  |
| /api/v1/sites/dns | GET,POST | 是 | 是 |  | dns,delete | 1 |  |
| /api/v1/sites/install | POST | 是 | 是 |  | restore,install | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/inventory | GET | 否 | 否 | T3,probe | 否 | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/inventory/import | POST | 是 | 是 |  |  | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/logs | GET | 否 | 否 | T3,probe | 否 | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/runtime | POST | 是 | 是 |  | delete | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/runtimes | GET | 否 | 否 |  | 否 | 1 | NOT_IN_OPENAPI |
| /api/v1/sites/templates | GET,POST | 是 | 是 |  | apply,install | 1 | NOT_IN_OPENAPI |
| /api/v1/ssh/hosts | GET,POST | 否 | 否 |  | ssh | 3 | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI |
| /api/v1/ssh/hosts/:id | DELETE,PUT | 是 | 是 |  | ssh | 0 | NOT_IN_OPENAPI |
| /api/v1/ssh/hosts/:id/test | POST | 是 | 是 |  | ssh | 0 | NOT_IN_OPENAPI |
| /api/v1/t5/finish | POST | 是 | 否 |  |  | 0 | SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI |
| /api/v1/t5/revoke | POST | 是 | 否 |  |  | 0 | SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI |
| /api/v1/t5/start | POST | 否 | 否 |  |  | 0 | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI |
| /api/v1/t5/status | GET | 否 | 否 | probe | 否 | 0 | NOT_IN_OPENAPI |
| /api/v1/t5/system | GET | 否 | 否 | T5 | 否 | 0 | NOT_IN_OPENAPI |
| /api/v1/tasks | GET,POST | 否 | 否 |  |  | 2 | WRITE_WITHOUT_STATIC_CSRF,SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN,NOT_IN_OPENAPI |
| /api/v1/tasks/:id | DELETE,PATCH | 是 | 是 |  |  | 0 | NOT_IN_OPENAPI |
| /api/v1/tasks/:id/run | POST | 是 | 是 |  | delete | 0 | NOT_IN_OPENAPI |

## 5. 必须补齐的契约测试

1. 匿名访问所有 `/api/v1` 路由：期望 401；`/api/health` 与静态资源除外。
2. 普通用户访问管理员路由：期望 403；前端隐藏不能替代后端校验。
3. 写请求缺少或携带错误 CSRF：期望 403。
4. 管理员写请求缺少 `YES/APPLY`：期望 412/400，且不产生执行副作用。
5. T1/T3/T5/native 缺失：期望 503 `FNBOX_CAPABILITY`。
6. reveal 接口：普通用户拒绝；管理员成功但写审计；响应不进入长期缓存。
7. WebSocket：未身份、错误 CSRF、跨用户终端或容器访问必须拒绝。
8. 每个写路由必须在 P1-05 审计矩阵中找到成功、拒绝、取消、失败四类审计点。

## 6. 结论

当前代码已具备网关身份、会话 CSRF、管理员门槛和能力探测基础，但 `server.ts` 路由集中、部分授权位于嵌套块或业务函数中，静态矩阵只能作为测试组织清单。阶段 2 重构路由注册器时，应把本表转为可执行契约测试，而不是继续依赖人工阅读。
