# 测试分层矩阵

基线：`1.14.0`。原则：**fake 只做回归，真机才做上线证据**；每个高风险链路至少有一条“成功 + 拒绝 + 读回”。

## 一、现有层级

| 层 | 命令 | 覆盖 | 当前结果 |
| --- | --- | --- | --- |
| 静态 | `npm run check` | 语法、零依赖、前端自包含、fpk 结构、图标 | 149 / 0 |
| 架构 | `npm run arch` | core/lib/routes/web 依赖方向、页面模块注册、横向依赖白名单 | 3 / 0 |
| 实跑 | `npm test` | 临时实例启动、读接口、媒体模板、站点、文件、任务、登录/角色、地图、Job、审计、`/api/v1` 四组 envelope | 170 / 0 |
| 管理验收 | `npm run accept:manage` | settings/alerts/tasks/backups/files/map/media/docker config/jobs 写读回 | 36 / 0 |
| Docker 验收 | `npm run accept:docker` | fake CLI：创建、重建、回滚、端口冲突、网络、卷、编排 | 79 / 0 |
| UI | `node scripts/ui-check.mjs` | 六视口 × 页面；当前未纳入本轮 | 待跑 |
| 真机 | `scripts/live-accept.mjs`（1.15.x） | 目标机角色矩阵、真实读写读回、审计证据 | 待建 |

## 二、高风险链路矩阵

| 链路 | fake/单元 | 真机 | 拒绝路径 | 读回 |
| --- | --- | --- | --- | --- |
| Docker 容器重建 | `accept:docker` 已覆盖 | 1.14.0 已做；1.16 继续 | 缺确认词、foreign/compose 容器 | 新容器 ID、资源限制、旧容器回滚 |
| OpenResty 配置变更 | 待 `accept:openresty` | 待做：临时站点 | 未接管、无 `-t`、端口冲突 | 配置 hash、`-t`、reload、站点状态 |
| 媒体库路径迁移 | 待 `accept:media-migrate` | 待做：临时目录 | 跨盘、目标已存在、非自管容器 | manifest、容器挂载、服务健康 |
| Job 并发/取消 | `npm test` 已覆盖并发 3、取消 | 不需要真机破坏性 | 超限、重复 idemKey | 状态、日志、审计 |
| SSE 断线重连 | `npm test` 已覆盖 hello/dashboard | 浏览器弱网 | 断开、重连、Last-Event-ID | 事件不丢/不重复 |
| 文件 scope/硬删 | `npm test` 已覆盖 | 1.15 真机临时文件 | 越界、危险目录、缺确认名 | 回收站/还原/硬删后 stat |
| 审计写入 | `npm test` 已覆盖 before/after | 真机每个写操作 | 无审计的写操作视为失败 | JSONL 可读、字段完整 |

## 三、缺口与下一步

1. `accept:openresty`：预览不写、`-t` 失败回滚、reload 成功读回。
2. `accept:jobs`：并发上限、resourceKey 互斥、cancel/retry 终态、历史清理。
3. `accept:sse`：断线重连、Last-Event-ID、后台标签页降频。
4. `live-accept`：三种角色 × 20 导航项；每个写操作记录请求/响应/读回/审计。
5. UI：六视口 × 20 页面 + viewer/operator 两种角色态；检查无权限按钮不出现、能力缺失有原因。

## 四、门禁规则

- 任一 API 未声明权限 → `nav-accept` 失败（1.15.1）。
- 任一写操作无审计/无读回 → 验收失败。
- 能力缺失时 500 或未捕获异常 → 验收失败。
- fake 验收不能替代真机证据；Release 说明必须区分两者。
- 真机破坏性测试只允许一次性资源；生产资源只做只读 + 可回滚操作。
