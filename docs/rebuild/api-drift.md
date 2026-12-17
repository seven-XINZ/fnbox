# FnBox API 漂移报告（P1-02）

> 生成时间：2026-12-17T19:56:37.870Z
> 数据来源：`docs/rebuild/route-matrix.generated.json`、`openapi.json`、`web/src/**/*.{ts,vue}`。
> 本报告为静态只读分析；方法、鉴权、CSRF、审计和测试状态在 P1-04/P1-05 继续补齐。

## 1. 汇总

| 指标 | 数量 |
| --- | ---: |
| 服务端精确路径 | 172 |
| 服务端前缀/后缀族 | 0 |
| 服务端正则路由 | 1 |
| OpenAPI 路径 | 100 |
| 前端 API 调用点（去重） | 147 |
| 服务端有、OpenAPI 无 | 75 |
| OpenAPI 有、服务端未静态匹配 | 0 |
| 前端调用但服务端未静态匹配 | 0 |
| 前端调用但 OpenAPI 未覆盖 | 61 |

## 2. 服务端有、OpenAPI 无

这些路由当前可由 `src/server.ts` 静态提取，但未登记进 `openapi.json`。阶段 1 应补 OpenAPI 或明确标记为内部兼容接口。

| 路由 | 方法 | 出现次数 | 首行 |
| --- | --- | --- | --- |
| /api/v1/access-map | GET | 1 | 2352 |
| /api/v1/alerts/fnos-notifications | GET | 1 | 215 |
| /api/v1/appstore/action | POST | 1 | 2665 |
| /api/v1/appstore/data | GET | 1 | 2636 |
| /api/v1/appstore/detail | GET,POST | 2 | 2643 |
| /api/v1/appstore/github-install | POST | 1 | 2677 |
| /api/v1/appstore/icon | GET | 1 | 2707 |
| /api/v1/appstore/sources | DELETE,GET,POST | 3 | 1315 |
| /api/v1/appstore/upload | POST | 1 | 2689 |
| /api/v1/audit/verify | GET | 1 | 2625 |
| /api/v1/backups | GET,POST | 2 | 1136 |
| /api/v1/backups/:id/verify | POST | 1 | 1244 |
| /api/v1/databases | GET | 1 | 2088 |
| /api/v1/databases/:id/query | POST | 1 | 2097 |
| /api/v1/docker/compose/projects/:project/file | GET,POST | 2 | 2866 |
| /api/v1/docker/compose/projects/:project/upgrade | POST | 1 | 2896 |
| /api/v1/docker/containers/:id/commit | POST | 1 | 2848 |
| /api/v1/docker/containers/:id/exec | POST | 1 | 2801 |
| /api/v1/docker/containers/:id/inspect | GET | 1 | 2779 |
| /api/v1/docker/containers/:id/rename | POST | 1 | 2830 |
| /api/v1/docker/containers/:id/stats | GET | 1 | 2790 |
| /api/v1/docker/overview | GET | 1 | 2324 |
| /api/v1/docker/registry | GET | 1 | 2422 |
| /api/v1/docker/volumes/:name/delete | POST | 1 | 2129 |
| /api/v1/files/content | GET,POST | 2 | 285 |
| /api/v1/files/download | GET | 1 | 398 |
| /api/v1/files/trash | GET | 1 | 237 |
| /api/v1/files/upload | POST | 1 | 297 |
| /api/v1/firewall | GET | 1 | 2146 |
| /api/v1/firewall/fnos | GET | 1 | 2157 |
| /api/v1/firewall/fnos/enable | POST | 1 | 2214 |
| /api/v1/firewall/fnos/rules | POST | 1 | 2226 |
| /api/v1/firewall/fnos/ssh-probe | POST | 1 | 2200 |
| /api/v1/firewall/ipblocker | GET | 1 | 2167 |
| /api/v1/firewall/ipblocker/allow/add | POST | 1 | 2294 |
| /api/v1/firewall/ipblocker/allow/delete | POST | 1 | 2267 |
| /api/v1/firewall/ipblocker/auto-rule | POST | 1 | 2307 |
| /api/v1/firewall/ipblocker/deny/add | POST | 1 | 2280 |
| /api/v1/firewall/ipblocker/deny/delete | POST | 1 | 2254 |
| /api/v1/firewall/port-forwards | GET | 1 | 478 |
| /api/v1/firewall/rules | POST | 1 | 2176 |
| /api/v1/firewall/rules/delete | POST | 1 | 2188 |
| /api/v1/guard | GET,POST | 2 | 1265 |
| /api/v1/guard/remove | POST | 1 | 1299 |
| /api/v1/monitor/system | GET | 1 | 2064 |
| /api/v1/plans/:id/cancel | POST | 1 | 516 |
| /api/v1/restic/restores | GET | 1 | 1704 |
| /api/v1/restic/runs | GET | 1 | 1695 |
| /api/v1/session/revoke | POST | 1 | 896 |
| /api/v1/settings/dashboard | POST | 1 | 863 |
| /api/v1/settings/theme | POST | 1 | 845 |
| /api/v1/sites/acme-account | GET,POST | 2 | 754 |
| /api/v1/sites/backups | GET,POST | 2 | 1437 |
| /api/v1/sites/batch | POST | 1 | 1567 |
| /api/v1/sites/batch-cert | POST | 1 | 1579 |
| /api/v1/sites/cert/download | GET | 1 | 2472 |
| /api/v1/sites/changes | GET | 1 | 1664 |
| /api/v1/sites/install | POST | 1 | 1457 |
| /api/v1/sites/inventory | GET | 1 | 2342 |
| /api/v1/sites/inventory/import | POST | 1 | 1521 |
| /api/v1/sites/logs | GET | 1 | 2963 |
| /api/v1/sites/runtime | POST | 1 | 1492 |
| /api/v1/sites/runtimes | GET | 1 | 424 |
| /api/v1/sites/templates | GET,POST | 2 | 417 |
| /api/v1/ssh/hosts | GET,POST | 2 | 1014 |
| /api/v1/ssh/hosts/:id | DELETE,PUT | 2 | 1044 |
| /api/v1/ssh/hosts/:id/test | POST | 1 | 1033 |
| /api/v1/t5/finish | POST | 1 | 958 |
| /api/v1/t5/revoke | POST | 1 | 968 |
| /api/v1/t5/start | POST | 1 | 948 |
| /api/v1/t5/status | GET | 1 | 934 |
| /api/v1/t5/system | GET | 1 | 941 |
| /api/v1/tasks | GET,POST | 2 | 1129 |
| /api/v1/tasks/:id | DELETE,PATCH | 2 | 1165 |
| /api/v1/tasks/:id/run | POST | 1 | 1208 |

## 3. OpenAPI 有、服务端未静态匹配

可能由前缀/正则/动态参数匹配规则未覆盖，也可能是文档漂移；P1-04 需结合运行时路由确认。

| 结果 |
| --- |
| 无 |

## 4. 前端调用但服务端未静态匹配

优先检查模板字符串、动态拼接、WS 路径、下载 URL 或已删除接口。

| 结果 |
| --- |
| 无 |

## 5. 前端调用但 OpenAPI 未覆盖

这些调用不一定缺失服务端实现，但说明 OpenAPI 契约未覆盖前端真实使用面。

| 文件 | 行 | 归一化路径 |
| --- | --- | --- |
| web/src/api/alerts.ts | 64 | /api/v1/alerts/fnos-notifications{} |
| web/src/pages/AppStorePage.vue | 162 | /api/v1/appstore/action |
| web/src/pages/AppStorePage.vue | 116 | /api/v1/appstore/data |
| web/src/pages/AppStorePage.vue | 160 | /api/v1/appstore/github-install |
| web/src/pages/AppStorePage.vue | 174 | /api/v1/appstore/sources |
| web/src/pages/AppStorePage.vue | 275 | /api/v1/appstore/upload |
| web/src/api/tasks-backups.ts | 125 | /api/v1/backups |
| web/src/api/databases.ts | 37 | /api/v1/databases |
| web/src/api/databases.ts | 41 | /api/v1/databases/{}/query |
| web/src/api/docker.ts | 86 | /api/v1/docker/{} |
| web/src/api/docker.ts | 128 | /api/v1/docker/compose/projects/{}/file |
| web/src/api/docker.ts | 124 | /api/v1/docker/compose/projects/{}/file{} |
| web/src/api/docker.ts | 135 | /api/v1/docker/compose/projects/{}/upgrade |
| web/src/api/docker.ts | 190 | /api/v1/docker/containers/{}/commit |
| web/src/api/docker.ts | 164 | /api/v1/docker/containers/{}/exec |
| web/src/api/docker.ts | 147 | /api/v1/docker/containers/{}/inspect |
| web/src/api/docker.ts | 183 | /api/v1/docker/containers/{}/rename |
| web/src/api/docker.ts | 151 | /api/v1/docker/containers/{}/stats |
| web/src/api/docker.ts | 55 | /api/v1/docker/overview |
| web/src/api/docker.ts | 70 | /api/v1/docker/registry |
| web/src/api/docker.ts | 97 | /api/v1/docker/volumes/{}/delete |
| web/src/api/files.ts | 86 | /api/v1/files/content |
| web/src/api/files.ts | 68 | /api/v1/files/trash |
| web/src/api/files.ts | 78 | /api/v1/files/upload |
| web/src/api/firewall.ts | 36 | /api/v1/firewall |
| web/src/api/fnos-firewall.ts | 102 | /api/v1/firewall/fnos{} |
| web/src/api/fnos-firewall.ts | 110 | /api/v1/firewall/fnos/enable |
| web/src/api/fnos-firewall.ts | 114 | /api/v1/firewall/fnos/rules |
| web/src/api/fnos-firewall.ts | 106 | /api/v1/firewall/fnos/ssh-probe |
| web/src/api/fnos-firewall.ts | 119 | /api/v1/firewall/ipblocker{} |
| web/src/api/fnos-firewall.ts | 135 | /api/v1/firewall/ipblocker/allow/add |
| web/src/api/fnos-firewall.ts | 127 | /api/v1/firewall/ipblocker/allow/delete |
| web/src/api/fnos-firewall.ts | 139 | /api/v1/firewall/ipblocker/auto-rule |
| web/src/api/fnos-firewall.ts | 131 | /api/v1/firewall/ipblocker/deny/add |
| web/src/api/fnos-firewall.ts | 123 | /api/v1/firewall/ipblocker/deny/delete |
| web/src/api/firewall.ts | 71 | /api/v1/firewall/port-forwards |
| web/src/api/firewall.ts | 40 | /api/v1/firewall/rules |
| web/src/api/firewall.ts | 44 | /api/v1/firewall/rules/delete |
| web/src/api/guard.ts | 35 | /api/v1/guard |
| web/src/api/guard.ts | 43 | /api/v1/guard/remove |
| web/src/api/monitor.ts | 35 | /api/v1/monitor/system |
| web/src/stores/dashboardPrefs.ts | 46 | /api/v1/settings/dashboard |
| web/src/stores/theme.ts | 96 | /api/v1/settings/theme |
| web/src/api/certs.ts | 91 | /api/v1/sites/acme-account |
| web/src/api/sites.ts | 183 | /api/v1/sites/backups |
| web/src/api/sites.ts | 196 | /api/v1/sites/backups{} |
| web/src/api/sites.ts | 175 | /api/v1/sites/batch |
| web/src/api/certs.ts | 62 | /api/v1/sites/batch-cert |
| web/src/api/certs.ts | 58 | /api/v1/sites/cert/download |
| web/src/api/sites.ts | 167 | /api/v1/sites/changes |
| web/src/api/sites.ts | 179 | /api/v1/sites/install |
| web/src/api/sites.ts | 151 | /api/v1/sites/inventory/import |
| web/src/api/sites.ts | 161 | /api/v1/sites/logs |
| web/src/api/sites.ts | 339 | /api/v1/sites/runtime |
| web/src/api/sites.ts | 335 | /api/v1/sites/runtimes |
| web/src/api/sites.ts | 316 | /api/v1/sites/templates |
| web/src/api/ssh.ts | 41 | /api/v1/ssh/hosts |
| web/src/api/ssh.ts | 49 | /api/v1/ssh/hosts/{} |
| web/src/api/ssh.ts | 67 | /api/v1/ssh/hosts/{}/test |
| web/src/api/tasks-backups.ts | 75 | /api/v1/tasks |
| web/src/api/tasks-backups.ts | 121 | /api/v1/tasks/{}/run |

## 6. 结论

- 当前 OpenAPI 不能作为完整接口契约；服务端路由和前端调用均存在未覆盖项。
- 阶段 1 后续以本报告为输入生成权限矩阵和审计矩阵，不直接删除未登记路由。
- 对前端未匹配项必须先确认是静态提取限制、兼容 URL、WebSocket/下载链接，还是真实死链；确认前不得标记为失效。
