# 测试分层矩阵

基线：`1.15.1`。原则：**fake 只做回归，真机才做上线证据**；每个高风险链路至少有一条“成功 + 拒绝 + 读回”。

## 一、现有层级

| 层 | 命令 | 覆盖 | 当前结果 |
| --- | --- | --- | --- |
| 静态 | `npm run check` | 语法、零依赖、前端自包含、fpk 结构、图标 | 189 / 0 |
| 架构 | `npm run arch` | core/lib/routes/web 依赖方向、页面模块注册、横向依赖白名单 | 4 / 0 |
| 实跑 | `npm test` | 临时实例启动、读接口、媒体模板、站点、文件、任务、登录/角色、地图、Job、审计、`/api/v1` 四组 envelope | 168 / 0 |
| 管理验收 | `npm run accept:manage` | settings/alerts/tasks/backups/files/map/media/docker config/jobs 写读回 | 36 / 0 |
| 导航 | `npm run nav` | 285 条路由可解析权限、admin/operator/viewer 可见性 | 13 / 0 |
| RBAC | `npm run rbac` | 三角色登录、读写拒绝、admin 高危操作 | 18 / 0 |
| API 契约 | `npm run api:check` | 四组 63 条操作 100% 覆盖、25 条冻结字段、107 错误码收敛 | 3 组断言 / 0 |
| API 反断言 | `npm run api:tamper` | 删除 `containers` 响应字段后必须失败 | 2 / 0 |
| Procedure | `npm run accept:procedure` | OpenResty 预览/应用/回滚、媒体迁移、生态预检、地图诊断 | 25 / 0 |
| Job | `npm run accept:jobs` | 完成、idemKey、取消、resourceKey 排队 | 6 / 0 |
| Job 增量 | `npm run accept:jobs:incremental` | `phase`、`logSince` 不重复不丢行、日志序号 | 4 / 0 |
| Guard | `npm run accept:guard` | 真实 ban_list、RPC 空名单交叉、结构漂移、文件改名 | 5 / 0 |
| 告警 | `npm run accept:alerts` | 10 规则命中、dry-run、resourceKey、审计、诊断 Job | 12 / 0 |
| SSE | `npm run accept:sse` | hello/dashboard/change、Last-Event-ID 补发、旧入口兼容 | 6 / 0 |
| 终端/AI | `npm run accept:terminal-ai` | PTY/SSE/轮询、审计、Key 加密与掩码/明文查看、admin-only、按用途多模型、多模型对话/体检、只读 API 桥、失败路径 | 37 / 0 |
| MCP | `npm run mcp` | 默认关闭、8 只读工具全调、写工具拒绝、8 条审计 | 18 / 0 |
| 2.0 E2E | `npm run e2e:contract` | 公开会话/内部令牌负向、登录/Token、媒体迁移、文件回收站、审计 | 22 / 0 |
| Docker 验收 | `npm run accept:docker` | fake CLI：创建、重建、回滚、端口冲突、网络、卷、编排 | 79 / 0 |
| UI | `node scripts/ui-check.mjs` | 六视口 × 22 页面；无脚本异常、无横向溢出 | 132 / 132 |
| 真机 | 目标机手工矩阵 | 三角色导航、OpenResty 应用/回滚、媒体同盘 + loop ext4 跨设备、MCP HTTP JSON-RPC、审计、六视口 × 20 页面 | 通过（2026-12-07，详见 `docs/真机验收-1.15.1.md`） |

## 二、高风险链路矩阵

| 链路 | fake/单元 | 真机 | 拒绝路径 | 读回 |
| --- | --- | --- | --- | --- |
| Docker 容器重建 | `accept:docker` 已覆盖 | 1.14.0 已做；1.16 继续 | 缺确认词、foreign/compose 容器 | 新容器 ID、资源限制、旧容器回滚 |
| OpenResty 配置变更 | `accept:procedure` 已覆盖 | 已做：临时站点 + pause 注入 reload 失败 | 未接管、无 `-t`、端口冲突 | 配置 hash、`-t`、reload、站点状态、回滚删除 |
| 媒体库路径迁移 | `accept:procedure` 已覆盖同盘/冲突 | 已做：同盘 rename + loop ext4 跨设备 copy | 跨盘、目标已存在、非自管容器 | manifest、媒体根设置 |
| Job 并发/取消 | `accept:jobs` + `npm test` | 不需要真机破坏性 | 超限、重复 idemKey | 状态、日志、审计 |
| SSE 断线重连 | `accept:sse` + `npm test` | 浏览器弱网 | 断开、重连、Last-Event-ID | 事件不丢/不重复 |
| 文件 scope/硬删 | `npm test` 已覆盖 | 1.15 真机临时文件 | 越界、危险目录、缺确认名 | 回收站/还原/硬删后 stat |
| 审计写入 | `npm test` 已覆盖 before/after | 真机每个写操作 | 无审计的写操作视为失败 | JSONL 可读、字段完整 |

## 三、缺口与下一步

1. 目标机 `192.168.3.20` API 真机矩阵已完成（三角色导航、写拒绝、OpenResty 应用/回滚、MCP、媒体同盘/跨设备），六视口 × 20 页面浏览器回归 120/120；证据见 `docs/真机验收-1.15.1.md`。
2. OpenResty 应用/回滚与媒体跨设备已在目标机真实回归；跨设备使用临时 ext4 loop 设备，物理双盘故障场景仍待补。
3. 目标机浏览器内嵌页的六视口视觉回归未做；viewer/operator 角色态页面仍需桌面内嵌页复核。
4. MCP HTTP JSON-RPC 已在目标机实测；Claude Desktop 等桌面客户端兼容性仍需接入一次。

## 四、门禁规则

- 任一 API 未声明权限 → `nav-accept` 失败（1.15.1）。
- 任一写操作无审计/无读回 → 验收失败。
- 能力缺失时 500 或未捕获异常 → 验收失败。
- fake 验收不能替代真机证据；Release 说明必须区分两者。
- 真机破坏性测试只允许一次性资源；生产资源只做只读 + 可回滚操作。

## 1.18.1 增量验收

| 类型 | 命令 | 覆盖 | 结果 |
|---|---|---|---|
| 契约 | `npm run api:check` | 四组 63 条 v1 操作、25 条冻结字段、二进制下载 | 通过 |
| 导航/能力 | `npm run nav:caps` | 22 个导航页 cap 与 capabilities 项一致 | 22/22 |
| Procedure | `npm run procedure:registry` | 4 个 kind 的 preview/apply 均在 manifest | 4/4 |
| Token | `npm run accept:token` | 权限子集、过期、只读高危矩阵、MCP 审计 | 16/0 |
| E2E | `npm run e2e:contract` | 公开会话、内部令牌、Token 轮换、二进制下载、媒体/文件 Procedure | 29/0 |
| 告警 | `npm run accept:alerts` | 状态/阈值/峰值、滞回恢复、审计与 Job | 16/0 |
| SSE | `npm run accept:sse` | hello/dashboard、Last-Event-ID、旧入口 | 6/0 |


## 1.19.0 增量验收

| 类型 | 命令 | 覆盖 | 结果 |
|---|---|---|---|
| 静态 | `npm run check` | 语法、零依赖、FPK 结构、图标 | 192 / 0 |
| 架构 | `npm run arch` | core/lib/routes/web 依赖方向、23 页模块 | 4 / 0 |
| 实跑 | `npm test` | 1.19 接口、通知级别/来源、天气缓存回退、Token、Procedure | 181 / 0 |
| 导航 | `npm run nav` | 23 页、285+ 路由权限、三角色可见性 | 17 / 0；23/18/16 |
| RBAC | `npm run rbac` | 三角色登录、读写拒绝、admin 导航 23 | 18 / 0 |
| API 契约 | `npm run api:check` | 63 条 v1 操作、25 冻结字段、116 错误码 | 通过 |
| 全量验收 | `npm run accept:all` | nav/rbac/token/api/procedure/sse/mcp/e2e/manage/terminal-ai/docker/guard/jobs/alerts | 全绿 |
| UI | `node scripts/ui-check.mjs` | 六视口 × 23 页，无脚本异常、无横向溢出 | 138 / 138 |
| 浏览器实测 | Playwright | 深链、搜索、Tab 顺序、P0 五页、天气四状态、问候六边界 | 通过 |
