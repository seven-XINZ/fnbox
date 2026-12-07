# 测试分层矩阵

基线：`1.15.0`。原则：**fake 只做回归，真机才做上线证据**；每个高风险链路至少有一条“成功 + 拒绝 + 读回”。

## 一、现有层级

| 层 | 命令 | 覆盖 | 当前结果 |
| --- | --- | --- | --- |
| 静态 | `npm run check` | 语法、零依赖、前端自包含、fpk 结构、图标 | 159 / 0 |
| 架构 | `npm run arch` | core/lib/routes/web 依赖方向、页面模块注册、横向依赖白名单 | 4 / 0 |
| 实跑 | `npm test` | 临时实例启动、读接口、媒体模板、站点、文件、任务、登录/角色、地图、Job、审计、`/api/v1` 四组 envelope | 168 / 0 |
| 管理验收 | `npm run accept:manage` | settings/alerts/tasks/backups/files/map/media/docker config/jobs 写读回 | 36 / 0 |
| 导航 | `npm run nav` | 261 条路由可解析权限、admin/operator/viewer 可见性 | 13 / 0 |
| RBAC | `npm run rbac` | 三角色登录、读写拒绝、admin 高危操作 | 18 / 0 |
| API 契约 | `npm run api:check` | OpenAPI 17 路径/18 方法、21 错误码、内部路由映射 | 8 / 0 |
| Procedure | `npm run accept:procedure` | OpenResty 预览/应用/回滚、媒体迁移、生态预检、地图诊断 | 18 / 0 |
| Job | `npm run accept:jobs` | 完成、idemKey、取消、resourceKey 排队 | 6 / 0 |
| SSE | `npm run accept:sse` | hello/dashboard/change、Last-Event-ID 补发、旧入口兼容 | 6 / 0 |
| MCP | `npm run mcp` | 默认关闭、8 只读工具、写工具拒绝、审计 | 11 / 0 |
| Docker 验收 | `npm run accept:docker` | fake CLI：创建、重建、回滚、端口冲突、网络、卷、编排 | 79 / 0 |
| UI | `node scripts/ui-check.mjs` | 六视口 × 20 页面；无脚本异常、无横向溢出 | 全绿 |
| 真机 | 目标机手工矩阵 | 目标机角色矩阵、真实读写读回、审计证据 | 待目标机回归 |

## 二、高风险链路矩阵

| 链路 | fake/单元 | 真机 | 拒绝路径 | 读回 |
| --- | --- | --- | --- | --- |
| Docker 容器重建 | `accept:docker` 已覆盖 | 1.14.0 已做；1.16 继续 | 缺确认词、foreign/compose 容器 | 新容器 ID、资源限制、旧容器回滚 |
| OpenResty 配置变更 | `accept:procedure` 已覆盖 | 待目标机临时站点 | 未接管、无 `-t`、端口冲突 | 配置 hash、`-t`、reload、站点状态 |
| 媒体库路径迁移 | `accept:procedure` 已覆盖同盘/冲突 | 待目标机临时目录 | 跨盘、目标已存在、非自管容器 | manifest、媒体根设置 |
| Job 并发/取消 | `accept:jobs` + `npm test` | 不需要真机破坏性 | 超限、重复 idemKey | 状态、日志、审计 |
| SSE 断线重连 | `accept:sse` + `npm test` | 浏览器弱网 | 断开、重连、Last-Event-ID | 事件不丢/不重复 |
| 文件 scope/硬删 | `npm test` 已覆盖 | 1.15 真机临时文件 | 越界、危险目录、缺确认名 | 回收站/还原/硬删后 stat |
| 审计写入 | `npm test` 已覆盖 before/after | 真机每个写操作 | 无审计的写操作视为失败 | JSONL 可读、字段完整 |

## 三、缺口与下一步

1. 目标机 `192.168.3.20` 跑三种角色 × 20 导航项，每个写操作记录请求/响应/读回/审计；本 VM 无法直连其 SSH/服务端口。
2. OpenResty 应用与媒体跨盘迁移需在目标机临时站点/临时目录做一次真实回归；fake 只证明逻辑，不证明宿主环境。
3. UI 六视口 × 20 页面已全绿，但 viewer/operator 两种角色态的按钮隐藏仍需目标机会话复核。
4. MCP 只读工具层的客户端兼容性（Claude Desktop / 其他 MCP 客户端）需在目标机实际连一次。

## 四、门禁规则

- 任一 API 未声明权限 → `nav-accept` 失败（1.15.1）。
- 任一写操作无审计/无读回 → 验收失败。
- 能力缺失时 500 或未捕获异常 → 验收失败。
- fake 验收不能替代真机证据；Release 说明必须区分两者。
- 真机破坏性测试只允许一次性资源；生产资源只做只读 + 可回滚操作。
