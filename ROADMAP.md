# FnBox 路线图

> 基线：`1.14.0`（`d7d4290`）。本文件是 FnBox 唯一公开路线图，按“版本 + 四栏”维护；README 只保留入口链接。
>
> 最后更新：2026-12-07

## 一、现状判断

FnBox 的底座优势已经成立：原生 `.fpk`、Node 单进程、零第三方依赖、root 运行 + `server/lib/exec.js` 单点执行器、Ed25519 更新校验、六视口适配、append-only 审计。

当前瓶颈不在“功能不够多”，而在“功能广度已经打开，体系化深度没有收口”：

- `server/core/` 与 `server/lib/` 的边界在变模糊：core 既承载领域契约，又直接调用 docker/proc/http/store 等实现；部分 `core` 文件只是 `lib` 的转发壳。
- `server/routes/` 之间出现横向依赖：`media.js`、`paths.js` 直接引用 `files.js` 的 `isGuarded`，新增路由容易继续复制。
- `web/modules/` 目前是 21 个 IIFE 文件、20 个导航项，共享全局 `FB` 与 `app.js`；公共层没有显式接口，新增页面倾向于往 `FB` 里继续塞方法。
- 成熟度不均：Docker 重建已有 `dryRun`、变更说明、失败回滚；OpenResty 配置、媒体库路径迁移仍缺少同等级的预检/回滚；媒体中心仍是“索引 + 风险提示”；IP 地图偏可视化，诊断钻取不足。
- 规划缺位：README 只有版本更新重点，没有 roadmap、issue 标签和废弃窗口；外部脚本与社区贡献者无法判断什么稳定、什么会变。

因此路线图不追求继续加页面，而是先把“边界、契约、验收、发布治理”补齐，再把 FnBox 从页面集合变成可安全调用的管理能力层。

## 二、四栏路线图

| 进行中（1.15.x） | 下一步（1.16.x–1.17.x） | 考虑中（1.18+） | 不做 |
| --- | --- | --- | --- |
| **1.15.0 工程底座收口**：模块分层契约、`scripts/arch-check.mjs` CI 校验、测试矩阵、ROADMAP + issue 模板、fnOS 兼容矩阵、`/api/v1` 四组别名与 envelope。 | **1.16.0 Procedure 层**：把 Docker `rebuild` 的 `dryRun → 变更说明 → 执行 → 回滚` 抽象为统一配方；首批落地 OpenResty 配置变更、媒体库路径迁移。 | **1.18.0 媒体中心半自动化**：一键生成 compose 片段、依赖冲突检测、端口/目录预检；仍不自动安装、不下载。 | 不做通用文件同步（只做 NAS 内文件管理与备份）。 |
| **1.15.1 导航与权限闭环**：路由权限清单、viewer/operator/admin 页面矩阵、能力缺失四态、逐页读写读回。 | **1.16.1 核心 API v1**：Docker / 文件 / 存储 / Job 四组稳定契约，OpenAPI 描述，minor 内不破坏。 | **1.18.1 IP 地图诊断化**：异常访问 → 站点/容器 → 审计/告警的纵向钻取；归属地库更新与隐私边界。 | 不做媒体服务器本体（Emby/Jellyfin/MoviePilot 只做部署与连接）。 |
| **1.15.2 真机验收**：三种角色 × 20 导航项、能力缺失注入、目标机真实读写读回。 | **1.17.0 OpenResty 接管闭环**：站点配置预演、备份、`-t` 校验、失败回滚、解除接管。 | **1.19.0 MCP / Agent 工具层**：默认关闭，只读 + dryRun 优先，写操作显式授权并强制审计。 | 不做多租户 SaaS 面板。 |
| **文档同步**：README 路线图入口、`docs/architecture-contract.md`、`docs/fnos-compatibility.md`、`docs/api-v1-contract.md`、`docs/procedure-contract.md`。 | **1.17.1 发布治理**：SBOM、x86/ARM 可复现构建、`.fpk` privilege 逐项说明、废弃窗口。 | **2.0 生态位收口**：稳定 API + Procedure + 审计的 Agent 可调用管理面。 | 不做绕过 fnOS 权限模型的特权通道。 |
|  |  |  | 不接管 1Panel 外部实例、不读 1Panel 面板数据、不调用 `1pctl`。 |
|  |  |  | 不连接远程 Docker TCP、不修改外部 Compose。 |
|  |  |  | 不引入 CDN、npm 运行时依赖、外部数据库。 |

## 三、阶段与出口条件

### 阶段一：1.15.x · 收口工程底座

目标：功能继续增长，但“零依赖单进程”不变成维护负担。

| 工作项 | 交付 | 出口条件 |
| --- | --- | --- |
| 模块边界契约 | `docs/architecture-contract.md`：core/lib/routes/modules 四层职责、允许依赖、JSDoc 契约、页面模块接口 | `npm run arch` 通过；新增跨层依赖必须显式登记；CI 阻断未登记依赖 |
| 测试分层 | 现有 `accept:manage`、`accept:docker`；待补 `accept:openresty`、`accept:jobs`、`accept:sse`；矩阵见 `docs/testing-matrix.md` | 高风险链路有场景级验收；fake 只做回归，真机证据单独记录 |
| 公开路线图 | `ROADMAP.md`、`.github/ISSUE_TEMPLATE/*`、`.github/labels.yml` | 四栏与版本号挂钩；bug/功能/安全入口可用 |
| 兼容性矩阵 | `docs/fnos-compatibility.md` + `GET /api/compat` + 设置页状态 | 记录已验证 fnOS 版本；网关/WS/关键 API 失败时给出降级提示，不静默 |

### 阶段二：1.16.x–1.17.x · 可编程管理平面

目标：外部脚本、Agent 和内部前端都通过“稳定契约 + 配方”操作，而不是散落的底层接口。

| 工作项 | 交付 | 出口条件 |
| --- | --- | --- |
| 核心 API v1 | `/api/v1` 契约文档 + OpenAPI；Docker / 文件 / 存储 / Job 四组 | 响应统一 `{ok,data,code,message}`；minor 内不破坏；废弃走窗口 |
| Procedure 层 | `docs/procedure-contract.md`；OpenResty 配置变更、媒体库路径迁移接入 | 四阶段统一：`preview → diff → execute → rollback/readback`；每步有审计 |
| 媒体中心半自动化 | compose 片段生成、依赖冲突、端口/目录预检 | 不自动安装、不下载；生成物需用户确认后才落盘/部署 |
| 可观测性诊断 | 访问异常 → 站点/容器 → 审计/告警钻取 | 能从地图事件跳到具体对象与记录，不只展示热力 |

### 阶段三：1.18+ · 生态位与治理

目标：明确 FnBox 在飞牛生态中的独特位置，并建立可持续治理。

- **边界**：只做 fnOS 网关内的可信管理闭环；不做通用同步、媒体服务器本体、多租户 SaaS、特权旁路。
- **Agent 可调用**：在稳定 API 之上提供受限 MCP 工具集；默认关闭，只读 + dryRun 优先，写操作显式授权，全部审计。
- **供应链**：发布附 SBOM；x86/ARM 可复现构建；`.fpk` privilege 逐项解释；签名与 SHA256 双校验保持。
- **版本节奏**：minor 只新增、不破坏；major 才移除已标记废弃的接口/行为；至少保留一个 minor 的迁移窗口。

## 四、优先级

如果只能先做三件事，按顺序：

1. **ROADMAP + issue 模板 + 标签体系**：成本最低，先把项目预期公开。
2. **Procedure 抽象并落地两个高风险场景**：OpenResty 配置变更、媒体库路径迁移；用实践检验通用性。
3. **核心 API v1 契约**：Docker / 文件 / 存储 / Job 四组；这是从“好用的面板”走向“可编程管理平面”的分水岭。

其余方向（媒体半自动化、地图诊断化、MCP、SBOM）可以在前三件事推进中并行，不必等阶段一完全结束。

## 五、版本与废弃规则

- `1.15.x`：工程底座与导航权限，不承诺外部 API 稳定。
- `1.16.x`：`/api/v1` 进入稳定期；minor 内只加字段、不加必填参数、不改语义。
- `1.17.x`：Procedure 与接管闭环；旧的底层接口标记 `deprecated`，保留至少一个 minor。
- `2.0`：只移除已公开废弃至少一个 minor 的接口/行为；移除前提供迁移说明。
- 每个版本发布时同步更新本文件四栏；`README.md` 只链接本文件，不再复制整份路线图。

## 六、相关文档

- [架构边界契约](docs/architecture-contract.md)
- [fnOS 兼容性矩阵](docs/fnos-compatibility.md)
- [测试分层矩阵](docs/testing-matrix.md)
- [1.15.0 阶段验收记录](docs/验收-1.15.0.md)
- [核心 API v1 契约](docs/api-v1-contract.md)
- [Procedure 配方契约](docs/procedure-contract.md)
- [贡献指南](CONTRIBUTING.md)
- [安全策略](SECURITY.md)
