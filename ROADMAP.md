# FnBox 路线图

> 基线：`1.18.1`。本文件是 FnBox 唯一公开路线图，按“版本 + 四栏”维护；README 只保留入口链接。
>
> 最后更新：2026-12-08

## 一、现状判断

FnBox 的底座优势已经成立：原生 `.fpk`、Node 单进程、零第三方依赖、root 运行 + `server/lib/exec.js` 单点执行器、Ed25519 更新校验、六视口适配、append-only 审计。

1.15.0 已把“功能广度打开、体系化深度不足”的主要缺口收口：模块边界有 `npm run arch`，导航权限有 67 个权限键与三角色矩阵，核心 API v1 有 OpenAPI 与错误码冻结，Procedure 已落到 OpenResty 与媒体迁移，媒体索引升级为预检，地图升级为诊断钻取，MCP/SBOM/废弃策略也已落地。

**1.16.0 已交付「终端 + AI 管家」：受控 PTY、多皮肤/字体颜色、AI 多模型与加密 Key、只读接管、自动完善改进清单。**

**1.18.0 已交付安全与长期运行收口：`/api/session/public` 脱敏、ai-internal 一次性令牌、healthz/readyz、compat 60s 复验、guard degraded、10 条最小告警、Job 阶段/增量日志、文件回收站 Procedure、发布门禁。**

**1.18.1 继续清单加固：readyz 脱敏/SSE 水位、告警状态与滞回恢复、Procedure registry、能力键/网络聚合、OpenAPI 二进制、Token 轮换与只读矩阵、发布门禁全文档扫描。**

**1.15.1 的三阶段机制已全部交付，并已完成目标机 API 真机验收与六视口视觉回归（2026-12-07）**：工程底座、RBAC、API v1、Procedure、媒体预检、地图诊断、MCP/SBOM/废弃策略均有代码、文档与自动化证据；目标机 `xinz-fnos` 已验证 1.15.1 安装/启动、三角色导航、OpenResty 应用/回滚、MCP 8 只读工具，以及媒体同盘 rename 与 loop ext4 跨设备 copy+hash。目标机浏览器内嵌页已完成六视口 × 20 页面 120 项检查，媒体 768/1280 竖排缺陷在 1.15.1 修复；仍未覆盖物理双盘/磁盘故障场景，详见 [`docs/真机验收-1.15.1.md`](docs/真机验收-1.15.1.md)。

## 二、四栏路线图

| 已完成（1.15.1） | 下一步（1.16.x） | 考虑中（1.17+） | 不做 |
| --- | --- | --- | --- |
| **工程底座**：`ROADMAP.md`、issue 模板、架构契约 + `npm run arch`、测试矩阵、fnOS 兼容探测 + 启动自检。 | **真机收尾**：物理双盘/磁盘故障；真实 MCP 桌面客户端；App Center 图形界面升级路径。 | **1.17.0 Procedure 扩展**：把 Docker `rebuild` 的 `dryRun` 纳入统一 `planId`，不破坏现有接口。 | 不做通用文件同步（只做 NAS 内文件管理与备份）。 |
| **导航权限**：67 权限键、`/api/capabilities`、`/api/nav`、`admin/operator/viewer`、前端按角色隐藏、路由 fail-closed。 | **1.16.1 稳定面补全**：OpenAPI 从 17 条代表路径扩到四组全量；按 OpenAPI 生成契约测试。 | **1.17.1 媒体多选预检**：多项目组合的冲突/端口/目录预检；仍不下载、不安装。 | 不做媒体服务器本体（Emby/Jellyfin/MoviePilot 只做部署与连接）。 |
| **核心 API v1**：Docker/文件/存储/Job 四组别名 + envelope；21 个稳定错误码；`npm run api:check`。 | **1.16.2 外部消费方**：给脚本/Agent 的 Bearer Token 权限子集与过期策略做端到端验收。 | **1.18.0 地图归属地治理**：归属地库更新机制、隐私边界、旧 hits 的 `host` 回填。 | 不做多租户 SaaS 面板。 |
| **Procedure**：`planId`、10 分钟 TTL、一次性；OpenResty 应用/备份/`-t`/reload/回滚；媒体同盘 rename + 跨盘 copy+hash。 | **1.16.3 告警联动**：地图诊断 → 告警事件 → 审计的自动关联，而不是手工钻取。 | **1.18.1 Agent 写操作**：仅限显式授权 + Procedure 确认词；默认仍关闭。 | 不做绕过 fnOS 权限模型的特权通道。 |
| **媒体/地图**：生态冲突/端口预检/Compose 片段；地图命中 → 站点/容器 → Top URI/审计。 |  | **2.0 生态位收口**：稳定 API + Procedure + 审计的 Agent 可调用管理面。 | 不接管 1Panel 外部实例、不读 1Panel 面板数据、不调用 `1pctl`。 |
| **治理**：MCP 8 个只读工具默认关闭；SPDX SBOM；固定 mtime 可复现构建；`privilege.md`、`deprecation.md`。 |  |  | 不连接远程 Docker TCP、不修改外部 Compose。 |
|  |  |  | 不引入 CDN、npm 运行时依赖、外部数据库。 |

## 三、阶段与出口条件

### 阶段一：1.15.0 · 收口工程底座（已完成）

目标：功能继续增长，但“零依赖单进程”不变成维护负担。

| 工作项 | 交付 | 出口条件 | 状态 |
| --- | --- | --- | --- |
| 模块边界契约 | `docs/architecture-contract.md`：core/lib/routes/modules 四层职责、允许依赖、页面模块接口 | `npm run arch` 通过；新增跨层依赖必须显式登记 | 完成（4/0） |
| 测试分层 | `accept:manage`、`accept:docker`、`accept:procedure`、`accept:jobs`、`accept:sse`、`mcp`；矩阵见 `docs/testing-matrix.md` | 高风险链路有场景级验收；fake 与真机证据分开记录 | 完成（fake/临时实例 + API 真机） |
| 公开路线图 | `ROADMAP.md`、`.github/ISSUE_TEMPLATE/*`、`.github/labels.yml` | 四栏与版本号挂钩；bug/功能/安全入口可用 | 完成 |
| 兼容性矩阵 | `docs/fnos-compatibility.md` + `GET /api/compat` + 启动自检 | 记录已验证 fnOS 版本；失败给出降级提示，不静默 | 完成（机制） |

### 阶段二：1.15.0 · 可编程管理平面（已完成）

目标：外部脚本、Agent 和内部前端都通过“稳定契约 + 配方”操作，而不是散落的底层接口。

| 工作项 | 交付 | 出口条件 | 状态 |
| --- | --- | --- | --- |
| 核心 API v1 | `/api/v1` 契约 + OpenAPI；Docker / 文件 / 存储 / Job | 统一 `{ok,data,code,message}`；minor 内不破坏；废弃走窗口 | 完成（17 路径 / 21 错误码）；全量扩展列入 1.16 |
| Procedure 层 | `docs/procedure-contract.md`；OpenResty 配置变更、媒体库路径迁移 | `preview → 确认 → execute → rollback/readback`；每步有审计 | 完成（18/0；目标机应用/回滚已验收） |
| 媒体中心半自动化 | Compose 片段、依赖冲突、端口预检 | 不自动安装、不下载；生成物需用户确认 | 完成（单项目） |
| 可观测性诊断 | 访问异常 → 站点/容器 → 审计钻取 | 能从地图事件跳到具体对象与记录 | 完成（API + UI） |

### 阶段三：1.15.0 · 生态位与治理（已完成）

目标：明确 FnBox 在飞牛生态中的独特位置，并建立可持续治理。

- **边界**：只做 fnOS 网关内的可信管理闭环；不做通用同步、媒体服务器本体、多租户 SaaS、特权旁路。
- **Agent 可调用**：MCP 默认关闭，只暴露 8 个只读工具；写操作仍必须回 UI 走 Procedure 确认，全部审计。
- **供应链**：`dist/SBOM.json`（SPDX-2.3）；x86/ARM 固定 mtime 可复现构建；`docs/privilege.md` 逐项解释 root 用途；签名与 SHA256 双校验保持。
- **版本节奏**：minor 只新增、不破坏；major 才移除已标记废弃的接口/行为；至少保留一个 minor 的迁移窗口（`docs/deprecation.md`）。

## 四、优先级

1. **目标机真机收尾**：六视口视觉回归、物理双盘/磁盘故障、真实 MCP 桌面客户端。三角色导航、OpenResty 应用/回滚、媒体 loop ext4 跨设备、MCP HTTP JSON-RPC 已在 2026-12-07 验收。
2. **OpenAPI 全量与契约测试**：四组从 17 条代表路径扩到全量，按 OpenAPI 生成测试。
3. **Procedure 扩展**：Docker rebuild 纳入统一 planId；再评估更多高风险操作。

其余方向（媒体多选、地图告警联动、MCP 写操作）在真机回归通过后再排期。

## 五、版本与废弃规则

- `1.15.x`：核心 API v1 字段与错误码冻结；minor 只追加可选字段/错误码。
- `1.16.x`：真机回归与 OpenAPI 全量；minor 内只加字段、不加必填参数、不改语义。
- `1.17.x`：Procedure 扩展；旧底层接口标记 `deprecated`，保留至少一个 minor。
- `2.0`：只移除已公开废弃至少一个 minor 的接口/行为；移除前提供迁移说明。
- 每个版本发布时同步更新本文件四栏；`README.md` 只链接本文件，不再复制整份路线图。

## 六、相关文档

- [架构边界契约](docs/architecture-contract.md)
- [fnOS 兼容性矩阵](docs/fnos-compatibility.md)
- [测试分层矩阵](docs/testing-matrix.md)
- [1.15.0 阶段验收记录](docs/验收-1.15.0.md)
- [1.15.1 视觉补丁与真机回归](docs/真机验收-1.15.1.md)
- [核心 API v1 契约](docs/api-v1-contract.md)
- [Procedure 配方契约](docs/procedure-contract.md)
- [MCP 只读工具层](docs/mcp.md)
- [root 运行与 fpk 权限](docs/privilege.md)
- [版本节奏与废弃策略](docs/deprecation.md)
- [贡献指南](CONTRIBUTING.md)
- [安全策略](SECURITY.md)
