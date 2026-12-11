# 任务 C 验收记录：IP 访问地图改用 ip2region 离线库

- 分支：`feat/fnbox-ai-batch`
- 版本：`1.2.0`
- 验收日期：2026-12-12
- 范围：ip2region IPv4/IPv6 离线库、手动导入与 URL+SHA256 更新、缺失/损坏降级、城市聚合与下钻、访问日志解析、OpenAPI、单元/集成/契约测试、浏览器截图和双架构 FPK。

## 1. 完成结论

任务 C 的代码、自动化测试、本地真实 xdb 查询、浏览器降级截图、双架构 FPK 构建与验收文档已完成。

本地云 VM 使用真实 `ip2region_v4.xdb`（11,123,858 bytes）和 `ip2region_v6.xdb`（37,283,761 bytes）验证了 IPv4/IPv6 城市级查询；使用确定性最小 xdb 夹具覆盖缺失、损坏、正常加载、损坏导入不替换旧库和固定 IP 断言。城市聚合覆盖 24h/7d/30d、放行/拦截/未知过滤、未知桶、城市下钻分页和 10 万条记录性能。

**未完成项（按硬边界停下报告）**：任务 C 尚未部署到飞牛 NAS 生产环境，也未把 47MB 真实 xdb 提交进 Git 或安装到 NAS `/vol1/@appdata/fnbox/ipdb/`。生产部署、真实宿主日志历史覆盖和 NAS 浏览器冒烟需要在用户验收后另行执行；本记录中的浏览器截图来自本地开发身份服务，不能等同于 NAS 生产验收。

## 2. 改动文件

### 新增

- `src/core/ip2region.ts`：xdb 头解析、IPv4/IPv6 内存搜索器、私网/环回识别、状态查询、手动导入、URL+SHA256 更新、失败保留旧库、审计所需状态与国家级离线库降级。
- `src/domain/access-aggregation.ts`：城市 key、时间范围、决策过滤、城市汇总、未知桶、城市下钻、IP 明细分页和批量地理解析。
- `src/domain/access-log-parser.ts`：Nginx/Syslog/ISO 时间解析、首个 IP 提取、放行/拦截线索识别。
- `tests/unit/ip2region.test.mjs`：临时 `TRIM_PKGVAR` 中的最小合法 v4/v6 xdb 生成器，覆盖缺失、损坏、正常加载、5 个固定 IP 和损坏导入不替换旧库。
- `tests/unit/access-aggregation.test.mjs`：10 万条唯一 IP 聚合性能、未知桶、24h/7d/30d、城市下钻分页和日志解析测试。
- `web/src/pages/firewall/AccessCityAggregation.vue`：城市聚合列表、范围/决策筛选、城市下钻、IP 明细分页和返回。
- `web/src/pages/firewall/IpdbManager.vue`：离线库状态、文件列表、手动导入、URL/SHA256 配置、更新和确认弹窗。
- `docs/acceptance-task-c.md`：本验收记录。
- `docs/assets/task-c-*.png/json/log`：浏览器截图、接口状态、固定 IP 查询、聚合响应、全量测试日志和 FPK 构建日志。

### 修改

- `src/domain/access-map.ts`：接入 ip2region 与访问日志解析，扩展实时地图记录和 `meta.ipdb`。
- `src/server.ts`：新增 5 个任务 C 路由，启动时执行 `initIpdb()`，导入/设置/更新写审计。
- `web/src/api/access-map.ts`：新增 ipdb 状态、导入、设置、更新和城市聚合 API 类型与请求函数。
- `web/src/pages/firewall/AccessMapTab.vue`：在不新增 Vue 路由、不改变 35 个一级页面契约的前提下，增加“实时地图 / 城市聚合 / 离线库管理”三个子视图。
- `openapi.json`：新增 5 个路径和 6 个 schema；相对任务 A 提交仅新增，不删除既有字段。当前共 65 个路径、15 个 schema。
- `tests/contract.test.mjs`：新增任务 C OpenAPI、服务端和前端契约断言。
- `tests/integration.test.mjs`：新增 ipdb status/aggregates/settings/损坏导入/CSRF 测试，并允许原始 xdb 上传使用自定义 `content-type`。
- `CHANGELOG.md`、`README.md`、`package.json`、`package-lock.json`、`src/config.ts`、`manifest`：更新 1.2.0 版本、变更说明和 README 能力描述。

未新增运行时依赖；未新增前端路由，未改变 `data-page` 数量，未修改既有 `/api/v1/access-map` 实时地图响应的基础字段。

## 3. 接口与数据落盘

### 新增接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/access-map/ipdb/status` | 离线库模式、v4/v6 文件、加载状态、错误、SHA256 和更新设置 |
| POST | `/api/v1/access-map/ipdb/import?version=0\|4\|6` | 管理员上传原始 xdb；校验头、结构版本、IP 版本并在内存中构造搜索器后原子替换 |
| PATCH | `/api/v1/access-map/ipdb/settings` | 保存 v4/v6 更新 URL 与 64 位 SHA256；URL 与哈希必须成对出现 |
| POST | `/api/v1/access-map/ipdb/update?version=0\|4\|6` | 按设置下载、校验 SHA256、导入并刷新内存搜索器；校验失败保留旧库 |
| GET | `/api/v1/access-map/aggregates` | 城市聚合与下钻；参数为 `range=24h\|7d\|30d`、`decision=all\|allow\|deny\|unknown`、`page`、`pageSize`、`city` |

导入、设置和更新均要求管理员身份与 CSRF 头；导入和更新写入 `access.ipdb.import`、`access.ipdb.settings`、`access.ipdb.update` 审计。

### 生产数据位置

- 离线库目录：`/vol1/@appdata/fnbox/ipdb/`
- IPv4 文件名：`ip2region_v4.xdb`
- IPv6 文件名：`ip2region_v6.xdb`
- 兼容旧文件名：`ip2region.xdb`
- 更新设置：`/vol1/@appdata/fnbox/ipdb/ipdb-settings.json`

设置文件使用 `0600` 权限写入，临时文件通过 `rename` 原子替换；xdb 文件导入后使用 `0600` 权限。真实 xdb 体积较大，不提交 Git，部署时由用户手动导入或通过配置 URL+SHA256 更新。

## 4. 自动化验证

### 全量测试

命令：

```bash
npm test
```

结果：

- `npm run build`：通过，TypeScript 严格模式、服务端打包和 Vite 前端构建成功。
- UI 基础体检：100/100 通过，FAIL=0、WARN=0。
- Node 测试：103/103 通过，0 fail，测试 duration 约 14638ms。
- 任务 C 10 万条记录聚合耗时：**272.7ms**，低于文档要求的 1000ms。
- 契约测试：35 页、8 组且 id 唯一；任务 C OpenAPI、服务端和前端断言通过。

完整日志：`docs/assets/task-c-npm-test.log`。

单独复跑契约测试：

```bash
npm run test:contract
```

结果：6/6 通过。

### 固定 IP 断言

真实 xdb 与本地模块查询结果：

| IP | 结果 | 来源 |
| --- | --- | --- |
| `114.114.114.114` | 中国 / 江苏省 / 南京市 / 南京新锋信息 / CN | `ip2region-v4` |
| `240e:3b7:3272:d8d0:db09:c067:8d59:539e` | 中国 / 广东省 / 深圳市 / 电信 / CN | `ip2region-v6` |
| `192.168.3.20` | 内网 / 内网/本机 | `local` |
| `127.0.0.1` | 内网 / 内网/本机 | `local` |
| `203.0.113.250` | 未知，降级标记 `degraded=true` | `unknown` |

证据：`docs/assets/task-c-fixed-ip-lookup.json`。单元测试还使用确定性最小 xdb 夹具断言相同类别，避免把 47MB 真实库提交进仓库。

### 缺失与损坏降级

本地开发服务分别使用三个 `TRIM_PKGVAR` 数据目录启动：

| 场景 | 接口模式 | 降级状态 | 证据 |
| --- | --- | --- | --- |
| 正常 v4/v6 xdb | `ip2region` | `degraded=false`，两个文件均 `loaded=true` | `docs/assets/task-c-ipdb-status.json` |
| 空 ipdb 目录 | `country-fallback` | `degraded=true`，文件列表为空 | `docs/assets/task-c-ipdb-missing-status.json` |
| 损坏 xdb | `country-fallback` | `degraded=true`，文件 `loaded=false`，错误为“xdb 头读取不完整” | `docs/assets/task-c-ipdb-corrupt-status.json` |

损坏文件不会导致服务启动失败；查询会继续走现有国家级离线库或返回未知桶。

## 5. 本地浏览器验收

本地服务以 `FNBOX_DEV_IDENTITY=1`、端口模式启动，浏览器访问：

```text
http://127.0.0.1:<port>/app/fnbox/#/map
```

截图证据：

- `docs/assets/task-c-live-desktop.png`：实时地图子视图，保留原有地图与访问来源能力。
- `docs/assets/task-c-cities-desktop.png`：城市聚合列表，支持时间范围、决策过滤和城市汇总。
- `docs/assets/task-c-city-drill-desktop.png`：城市下钻后的 IP 明细分页。
- `docs/assets/task-c-ipdb-manager-desktop.png`：正常加载 v4/v6 xdb 的离线库管理页。
- `docs/assets/task-c-ipdb-missing-desktop.png`：缺失 xdb 时的国家库降级状态。
- `docs/assets/task-c-ipdb-corrupt-desktop.png`：损坏 xdb 时显示未加载与错误原因。

本地云 VM 的 `/proc/net` 与 fnbox 内存请求数据较少，城市聚合接口只返回 4 条本地记录；城市下钻可见 `127.0.0.1` 与链路本地地址。这是本地运行数据覆盖限制，不代表聚合逻辑失败。城市聚合、未知桶、分页和 10 万条性能由单元测试覆盖；真实公网 IP 的城市级解析由上述真实 xdb 脚本验证。

聚合接口本地响应样例：`docs/assets/task-c-aggregates-24h.json`。

## 6. 双架构 FPK 产物

构建命令：

```bash
npm run fpk
```

产物与 SHA256：

| 架构 | 文件 | 大小 | SHA256 |
| --- | --- | ---: | --- |
| x86 | `dist/fnbox_1.2.0_x86.fpk` | 7,978,214 bytes（7.7MiB） | `27ceb321b939fae91c9bf76b88a122e459598e650b8ef1abe86a532c6ee7125b` |
| ARM | `dist/fnbox_1.2.0_arm.fpk` | 7,831,699 bytes（7.5MiB） | `449542612ef7a1c1b62c43942d39272ff562e15e7adca047775cf965f1e19c84` |

`dist/SHA256SUMS.txt` 已通过 `sha256sum -c` 校验；两个 FPK 内 `manifest` 均为 `version = 1.2.0`，平台分别为 `x86`/`arm`。构建日志：`docs/assets/task-c-fpk-build.log`。

## 7. 已知限制与真机验收缺口

1. **NAS 生产未部署**：生产仍为 1.0.0；任务 C 的 1.2.0 FPK 尚未安装到 NAS，也未在 `/vol1/@appdata/fnbox/ipdb/` 放置真实 xdb。
2. **历史日志覆盖取决于飞牛日志保留与可读性**：24h/7d/30d 聚合只基于当前可读取的访问日志和 fnbox 内存记录，不能伪造不存在的历史访问。
3. **本地浏览器数据量有限**：云 VM 本地没有 NAS 宿主完整 Nginx/Syslog 流量，截图用于验证 UI、降级和交互，不代表生产城市流量分布。
4. **真实 xdb 不入库**：v4/v6 库合计约 47MB，Git 仓库只保留确定性测试夹具；生产部署需手动导入或配置 URL+SHA256。
5. **IPv6 兼容范围**：实现支持标准 IPv6 与 IPv4-mapped IPv6；非常规 IPv6 表示会返回非法地址错误并进入未知/降级路径。
6. 任务 C 尚未进行 NAS 真机浏览器冒烟、真实日志城市聚合和生产 xdb 更新演练。

## 8. 回滚办法

- 代码回滚：使用任务 C 的独立 commit 执行 `git revert <commit>`，或切回任务 A 提交 `ccd8032`。
- NAS 回滚：先备份 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`；卸载 1.2.0 后安装 1.1.0 FPK。
- 数据回滚：`/vol1/@appdata/fnbox/ipdb/` 是任务 C 新增目录；1.1.0 不读取该目录，如需清理可先备份再删除。`ipdb-settings.json` 与 xdb 文件不影响旧版实时地图。
- 本地临时数据：云 VM 验收目录位于 `/home/user/Doubao/chats/90371666548994/.fnbox-c-ui-tmp/`，删除即可清理，不影响仓库源码。

## 9. 待用户验收后继续

按文档工作方式，任务 C 完成并停下等待验收。用户确认后再进入任务 B（restic 备份接入与 backrest 只读对接）；任务 B 开始前会先核对现有 `src/domain/backups.ts`、旧 `/api/v1/backups` 路由和备份页面，避免破坏既有 JSON 配置备份能力。
