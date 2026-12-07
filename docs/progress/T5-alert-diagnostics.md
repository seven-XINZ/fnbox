# T5 告警联动诊断快照

状态：DONE

## 实现

- 告警事件入库时统一带 `diagnostics: 'pending'`；测试告警与阈值告警走同一路径。
- 异步任务复用地图采集单例 `server/lib/map/instance.js` 的 12 分钟内存窗口，不新建采集器；诊断数据由 `server/lib/map/diagnose.js` 生成，地图页 `/api/map/diagnose` 与告警快照共用。
- 快照补全为 `{status:'ready', at, sites, topUris, auditRefs}`；`sites` 为命中域名的站点，`topUris` 为 URI Top10，`auditRefs` 为 `{id, at, action, target}`。
- 快照生成写审计 `生成告警诊断快照`，并把该审计事件本身加入 `auditRefs`，保证引用至少一条可解析。
- 失败时写 `diagnostics:{status:'error', error, sites:[], topUris:[], auditRefs:[]}`，不静默丢事件。
- 告警页展示“诊断：N 站点 / M URI / K 审计”，并给审计入口；测试告警后 1.5 秒自动刷新一次。

## 验收

- `node scripts/procedure-accept.mjs` 24/24：测试告警先落库 `pending`；轮询后 `sites/topUris/auditRefs` 字段完整；`auditRefs[0].id` 能在 `/api/audit` 列表中解析。
- `npm run check` 170/170、`npm test` 168/168、`npm run arch` 4/4。

## 边界

- 诊断只读：不修改站点、容器、日志，原始 IP 仍只在 12 分钟内存窗口内可见且掩码 /24。
- 同步接口只负责落库；诊断异步执行，不阻塞告警写入与 Webhook。
