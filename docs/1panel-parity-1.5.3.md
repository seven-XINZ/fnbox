# fnbox × 1Panel v2.6.0 导航与能力对齐盘点

> 盘点时间：2026-12-13。依据：1Panel 公开仓库 `1Panel-dev/1Panel` tag `v2.6.0` 源码、用户提供的手机端截图（IMG_3496 / IMG_3497），以及 fnbox 当前分支 `fix/site-docker-1.5.3`。
>
> 说明：1Panel 真机 `https://1p.xinz.fun:26911` 登录接管被跳过，未进入内部页面；因此本文不把未实际点击的真机行为描述为“已验证”。按钮与字段以 v2.6.0 前端源码为准，手机端截图用于确认移动端导航层级。

## 1. 1Panel 网站导航

路由来源：`frontend/src/routers/modules/website.ts`。

### 1.1 一级导航与子项

| 1Panel 子项 | 路由 | 源码目录 | 主要能力 |
| --- | --- | --- | --- |
| 网站 | `/websites` | `frontend/src/views/website/website/index.vue` | 站点列表、新建、分组、排序、高级设置、批量操作 |
| 证书 | `/websites/ssl` | `frontend/src/views/website/ssl/index.vue` | 证书申请、上传、自签、ACME/DNS 账户、续期、下载、删除 |
| DNS 管理 | `/websites/dns-record` | `frontend/src/views/website/ssl/dns-record/index.vue` | DNS 记录管理 |
| 模板 | `/websites/templates` | `frontend/src/views/website/template/index.vue` | 网站模板列表与模板内容管理 |
| 运行环境 | `/websites/runtimes/php` | `frontend/src/views/website/runtime/{php,node,java,go,python,dotnet}` | PHP、Node.js、Java、Go、Python、.NET 运行时 |

隐藏但从证书页进入的页面：

- `/websites/ssl/ca`：自签 CA。
- `/websites/ssl/acme-account`：ACME 账户管理。
- `/websites/ssl/dns-account`：DNS 账户管理。
- `/websites/:id/config/:tab`：站点配置中心，Tab 为 `basic` / `log` / `resource`。

### 1.2 网站列表页按钮与列

源码：`frontend/src/views/website/website/index.vue`。

顶部左侧按钮：

1. **创建**：打开新建站点弹窗。
2. **排序模式**：进入卡片拖拽排序；排序模式下显示 **保存** / **取消**。
3. **分组**：打开网站分组管理。
4. **高级设置**：打开默认站点/全局高级设置。

顶部右侧控件：

1. 表格/卡片视图切换。
2. 网站类型级联筛选：全部、静态、反向代理、运行环境、子站点、流等；运行环境下含 PHP / Node.js / Java / Go / Python / .NET。
3. 分组下拉筛选。
4. 名称搜索。
5. 刷新。
6. 列显示设置。

列表列：

- 选择框。
- 站点名称/主域名；卡片视图中可进入配置、收藏、编辑域名。
- 类型：静态、反向代理、运行环境、子站点、流；部署型显示应用名，运行时显示运行时名。
- 站点目录：点击跳转文件管理。
- 状态：运行中可停止，停止可启动。
- 协议：HTTP / HTTPS。
- 到期时间：可直接日期选择，支持“永久”。
- SSL 到期时间：HTTPS 站点显示证书到期标签。
- 备注：行内读写切换。
- 操作：配置、备份列表、恢复备份、删除。

底部批量操作：

- 批量切换 PHP。
- 批量启动。
- 批量停止。
- 批量删除。
- 批量移动分组。
- 批量设置 HTTPS。
- 批量清理代理缓存。
- 批量操作按钮显示已选数量。

### 1.3 新建站点表单字段与按钮

源码：`frontend/src/views/website/website/create/index.vue`。

站点类型：

- `deployment`：一键部署/已安装应用。
- `static`：静态网站。
- `proxy`：反向代理。
- `runtime`：PHP / Node.js / Java / Go / Python / .NET 运行环境。
- `subsite`：子站点。
- `stream`：TCP/UDP 流转发。

通用字段：

- 站点类型。
- 已安装应用或应用列表。
- 运行时资源、运行时类型、端口。
- PHP 代理类型：TCP / Unix Socket；TCP 时填写端口。
- 域名列表：主域名 + 附加域名，支持域名级 SSL 标记。
- 别名/站点目录。
- IPv6 开关。
- HTTPS 开关。
- ACME 账户选择：`导入证书` 或已有 ACME 邮箱账户。
- 证书选择：按 ACME 账户过滤，显示主域名、到期时间、组织；域名不匹配时警告。
- 已选证书详情预览。
- 静态站点模板输出选择。
- FTP 开关、FTP 用户名、FTP 密码、随机密码按钮。
- 反向代理地址：协议前缀 `http://` / `https://` / 自定义 + 地址输入。
- 关联已安装应用。
- 运行时站点可创建数据库：数据库类型、名称、用户名、密码、主机、字符集。
- 流站点：流端口、UDP 开关、负载均衡配置。

提交前行为：

1. 表单校验。
2. 部署型站点额外校验安装表单。
3. 运行时非 PHP 站点校验端口。
4. 流站点校验负载均衡。
5. 调用预检接口；有风险项时弹出预检确认。
6. 组装 `proxy`、`taskID`、SSL、FTP、数据库、流配置等字段。
7. 创建成功后打开任务日志。

### 1.4 站点配置中心

入口：`/websites/:id/config/:tab`，源码 `frontend/src/views/website/website/config/index.vue`。

顶部 Tab：

1. **基本**：`basic/index.vue`。
2. **日志**：`log/index.vue`。
3. **资源**：`resource/index.vue`。

基本配置左侧二级 Tab（源码 `config/basic/index.vue`）：

1. 域名配置。
2. 站点目录。
3. 默认文档。
4. 限流连接。
5. 反向代理。
6. 负载均衡。
7. Basic Auth。
8. CORS。
9. HTTPS。
10. Real IP。
11. 伪静态/重写。
12. 防盗链。
13. 重定向。
14. PHP（静态或 PHP 运行时）。
15. 资源限制（静态或运行时）。
16. 其他配置。

流站点仅显示：其他配置、Stream 配置。

### 1.5 证书页按钮与行操作

源码：`frontend/src/views/website/ssl/index.vue`。

顶部按钮：

1. **创建证书/申请证书**。
2. **上传证书**。
3. **自签证书/CA**。
4. **ACME 账户管理**。
5. **DNS 账户管理**。
6. **批量删除**。

右侧控件：域名搜索、刷新、列设置。

列表列：ID、主域名、其他域名、申请类型、ACME 账户、状态、申请日志、品牌/组织、备注、自动续期、到期时间、操作。

行操作：

1. 详情。
2. 申请/续期。
3. 上传更新（手动证书）。
4. 编辑。
5. 同步到节点（企业版/主节点）。
6. 下载证书 ZIP。
7. 删除；DNS/HTTP 类证书显示“删除并吊销”。

### 1.6 模板与运行环境

- 模板：`frontend/src/views/website/template/index.vue`，用于网站模板列表、新建、编辑、删除、导入导出等；具体按钮需在实现对应页时继续按该文件逐按钮核对。
- 运行环境：`frontend/src/views/website/runtime/php/index.vue` 为默认入口，Node/Java/Go/Python/.NET 页面隐藏在 PHP 入口下；覆盖运行时安装、版本、端口、资源限制、配置与删除。

## 2. 1Panel 容器导航

路由来源：`frontend/src/routers/modules/container.ts`。

### 2.1 顶部导航/Tab

源码：`frontend/src/views/container/index.vue`。

1. 概览：`/containers/dashboard`。
2. 容器：`/containers/container`。
3. 编排：`/containers/compose`。
4. 镜像：`/containers/image`。
5. 网络：`/containers/network`。
6. 存储卷：`/containers/volume`。
7. 仓库：`/containers/repo`。
8. 编排模板：`/containers/template`。
9. 设置：`/containers/setting`。

手机截图 IMG_3497 显示的是移动端横向/折叠导航：编排、存储卷、配置，以及“已启动 *10 / 已停止 *10”状态胶囊。

### 2.2 容器列表页

源码：`frontend/src/views/container/container/index.vue`。

顶部按钮：

1. **创建容器**：进入 `/containers/container/operate`。
2. **导入容器**：上传 `.tar.gz` 容器备份。
3. **清理容器**：打开 Prune 弹窗。
4. **镜像更新检查**：检查镜像更新并可设置计划。
5. 表格/卡片视图切换。

状态筛选：全部、运行中、已暂停、重启中、删除中、已创建、dead、已退出等；手机端截图对应“已启动 / 已停止”。

列表列：选择框、容器名/固定标记、镜像、状态、资源占用、IP/端口、来源应用/网站、创建时间、操作。

状态下拉操作：

- 启动。
- 停止。
- 重启。
- Kill。
- 暂停。
- 恢复。

行操作：

1. 终端（仅运行中且有权限）。
2. 日志。
3. 容器文件管理（仅运行中）。
4. 编辑。
5. 升级镜像（有更新红点）。
6. 备份。
7. 监控（仅运行中）。
8. 重命名（Compose 容器禁用）。
9. 制作镜像。
10. 删除。

批量操作：升级、启动、停止、重启、Kill、暂停、恢复、删除；批量按钮显示数量。

弹窗/抽屉：端口详情、容器详情、Prune、重命名、升级、制作镜像、监控、终端、文件浏览器、端口跳转、备份、上传、任务日志。

### 2.3 编排（Compose）

源码：`frontend/src/views/container/compose/index.vue`。

顶部按钮：

1. **创建编排**。
2. **导入编排**。

列表/卡片操作：

- 启动。
- 停止。
- 重启。
- 重建（可勾选强制拉取镜像）。
- 打开编排目录。
- 备份。
- 删除。
- 进入容器终端。
- 查看容器日志。

详情区：

- Compose / 日志 / 环境变量三个视图。
- 保存编辑。
- 多 Compose 文件路径切换。
- Compose 文件缺失警告。
- 容器列表及单容器终端/日志。
- 创建来源：编辑 YAML、选择路径、使用模板。
- 路径选择后读取 `.env`。
- 重建确认弹窗含“强制拉取镜像”。
- 任务日志与“返回列表 / 保留编辑”。

### 2.4 存储卷

源码：`frontend/src/views/container/volume/index.vue`。

顶部按钮：

1. **创建卷**。
2. **清理卷（Volume Prune）**。
3. **批量删除**。

右侧控件：搜索、刷新、表格设置。

列表列：选择框、卷名（点击查看 inspect JSON）、Options（device 等，可展开/收起）、挂载点（可跳转文件管理）、驱动、创建时间、操作。

行操作：删除。

### 2.5 镜像

源码：`frontend/src/views/container/image/index.vue`。

顶部按钮：

1. 拉取镜像。
2. 远程镜像搜索。
3. 导入镜像。
4. 构建镜像。
5. 清理构建缓存。
6. 清理镜像（Prune）。

行操作：推送、导出、更新、打标签、删除；多标签镜像删除时弹出标签选择。

### 2.6 网络

源码：`frontend/src/views/container/network/index.vue`。

顶部按钮：创建网络、清理网络、批量删除。

列表列：选择框、名称、系统网络标记、驱动、子网、网关、标签、创建时间、操作。

系统网络 `bridge / none / host` 禁止删除；`1panel-network` 删除时有额外警告。行操作：删除；卷名点击查看详情抽屉。

### 2.7 仓库

源码：`frontend/src/views/container/repo/index.vue`。

顶部按钮：新增仓库。

列表列：名称、下载地址、协议、状态、创建时间、操作。

行操作：同步/测试连接、编辑、删除；HTTP 仓库删除时提示重启 Docker。

### 2.8 编排模板与设置

- 编排模板：`frontend/src/views/container/template/index.vue`，提供 Compose 模板列表、新建、编辑、删除、导入导出等。
- 容器设置：`frontend/src/views/container/setting/index.vue`，覆盖 Docker 引擎配置、镜像加速、注册表、日志、存储等设置；实现时需继续按该文件逐控件核对。

## 3. 1Panel 终端导航

路由来源：`frontend/src/routers/modules/terminal.ts`。终端为管理员专属路由 `protectedRoleOnly: true`。

主页面：`frontend/src/views/terminal/index.vue`，使用缓存 Tabs，包含：

1. **终端**：`terminal/terminal/index.vue`。
2. **主机**：`terminal/host/index.vue`，仅管理员。
3. **快捷命令**：`terminal/command/index.vue`。
4. **设置**：`terminal/setting/index.vue`，仅管理员。

### 3.1 终端 Tab

源码：`frontend/src/views/terminal/terminal/index.vue`。

能力：

- 多终端标签页，可新增、关闭、重连。
- 标签显示在线状态、延迟毫秒数；离线显示重连按钮。
- 新建连接菜单：本地连接、SSH 主机连接。
- 每个终端实例独立 xterm 插槽、自适应尺寸。
- 快捷命令级联选择器：按命令树过滤，选择后发送到当前终端；批量模式可发送到全部标签。
- 批量输入框：输入命令后回车，可发送到当前或全部终端。
- 非移动端显示 AI 设置入口。
- 全屏切换。
- 支持从 URL `?path=` 进入后自动 `cd`。
- 每 5 秒同步终端会话状态。

### 3.2 主机 Tab

源码：`frontend/src/views/terminal/host/index.vue`。

顶部按钮：

1. 添加主机。
2. 分组管理。
3. 批量删除。

筛选控件：分组、用户名、搜索、刷新、列设置。

列表列：选择框、IP、用户名、端口、分组（行内切换）、名称、描述、认证方式（密码/密钥/免密）、操作。

行操作：编辑、删除。

### 3.3 快捷命令 Tab

源码：`frontend/src/views/terminal/command/index.vue`。

顶部按钮：

1. 创建命令。
2. 分组管理。
3. 批量删除。
4. 导入。
5. 导出。

筛选控件：分组、名称搜索、刷新。

列表列：选择框、名称、命令、分组（行内切换）、操作。

行操作：编辑、删除。

### 3.4 终端设置 Tab

源码：`frontend/src/views/terminal/setting/index.vue`。

设置项：

- 行高。
- 字间距。
- 字号。
- 字体族（可多选/自定义）。
- 背景色。
- 前景色。
- 终端预览。
- 光标闪烁。
- 光标样式：block / underline / bar。
- 滚动缓冲行数。
- 滚动灵敏度。
- 恢复默认。
- 重置。
- 保存。
- 默认连接开关与默认连接信息。

## 4. fnbox 当前实现与差距

### 4.1 网站

已具备：

- 站点列表、全局配置、扩展 Tab。
- 站点配置读取、编辑、保存、语法检查、reload。
- 站点日志、访问控制、默认站点、默认错误页。
- 证书库、证书上传、自签、ACME DNS-01、批量应用、接管现有证书。
- 1.5.3 已修复站点编辑弹窗因非全局正则调用 `matchAll` 导致的崩溃。
- 1.5.3 新建站点已支持选择已有证书或上传证书链/私钥，并生成 HTTPS、TLS、PROXY protocol、Real IP、ACME challenge 配置。

主要差距：

1. 站点配置中心尚未完全对齐 1Panel 的 16 个基本二级 Tab：域名、目录、默认文档、限流、代理、负载均衡、Basic Auth、CORS、HTTPS、Real IP、Rewrite、防盗链、重定向、PHP、资源、其他。
2. 新建站点尚未完整覆盖 1Panel 的部署型应用、运行时、子站点、Stream、FTP、数据库、模板输出、IPv6 与 ACME 账户联动。
3. 证书页已有后端能力，但前端信息架构和操作密度仍需对齐：申请向导、DNS 账户、ACME 账户、续期日志、下载、吊销、同步节点。
4. 模板与运行环境已有部分后端/页面能力，但移动端按钮和表单仍需逐项验收。

### 4.2 容器

已具备：

- Docker 概览、容器、镜像、数据卷、网络、Compose、仓库、设置 8 个 Tab。
- 容器启动、停止、重启、删除、批量操作、日志、Exec 终端、一次性命令、详情、重命名、制作镜像。
- 数据卷、网络、Compose、仓库等资源页。
- 1.5.3 已修复仓库搜索 `pulls=null` 导致页面崩溃。
- 1.5.3 数据卷新增容器挂载关系聚合，前端显示挂载容器、状态、挂载点和只读标记。

主要差距：

1. 缺少独立“编排模板”Tab 与模板 CRUD。
2. 容器创建/导入、Prune、镜像构建/导入/导出/推送/标签、网络创建、卷创建等写操作仍需按风险分级补齐。
3. Compose 详情尚未完全对齐 1Panel 的 YAML/日志/环境变量三视图、多文件切换、强制拉取重建、目录/备份/删除闭环。
4. 容器监控、文件浏览器、端口跳转、备份、升级等弹窗能力需要继续与现有计划/审计体系打通。
5. 移动端卡片信息密度和批量操作仍需真机验收。

### 4.3 终端

已具备：

- SSH 多主机保存、密码/私钥、AES-256-GCM 加密、测试连接、指纹确认、多标签会话、连接/断开/清屏/编辑/删除。
- Docker 容器 Exec 终端与一次性命令。
- 终端连接和配置变更写入审计。
- 1.5.3 新增浏览器本地快捷命令库：名称、分组、命令内容、新增/编辑/删除、下拉选择发送。
- 1.5.3 新增批量输入栏：可勾选“批量发送”，将命令发送到全部已连接 SSH 标签。
- 1.5.3 新增终端工作台全屏切换，全屏后自动 fit 并同步尺寸。

主要差距：

1. 缺少 fnbox 本机终端/本地连接入口（需明确安全边界与权限模型）。
2. 快捷命令目前保存在当前浏览器 localStorage，尚缺服务端同步、分组管理、导入导出和跨设备共享。
3. 缺少终端外观设置：字号、字体、行高、字间距、颜色、光标、滚动缓冲。
4. 缺少终端会话延迟、断线重连状态、URL 路径自动 `cd` 等体验；现有 SSH 会话可手动断开后重连。
5. 容器终端目前在 Docker 页弹窗中，尚未与统一终端工作台形成同一套标签/会话体系。

### 4.4 AI 管理面板

1.5.3 已落地：

- 新增 `web/src/pages/AiAssistantPanel.vue`，集中提供对话、流式输出、证据、模型/备用模型状态、工具白名单、最近会话。
- `DynamicPage.vue` 支持 `ai-assistant` 区块；`/assistant` 动态页使用该面板。
- 后端 `/api/v1/ai/ask` 证据从仅指标/能力扩展到容器、告警、任务、备份、体检。
- AI 会话仍写入 `ai-sessions.json`，工具白名单来自 `src/ai/tools.ts`。

下一步核心：

1. 让 AI 能调用只读工具并在回答中展示工具调用链。
2. 对写操作生成 `plans` 预演，而不是直接执行；AI 只负责解释、diff、影响和回滚。
3. 增加会话持久化、重命名、删除、导出和移动端历史抽屉。
4. 接入快捷运维意图：异常容器、证书到期、磁盘增长、失败任务、待处理告警、Compose 状态。
5. 增加 AI 生成报告/计划的前端闭环，复用现有 `/api/v1/plans` 与二次确认。

## 5. 1.5.3 验证记录

已执行并通过：

- `npm run typecheck`
- `npm run build`
- `npm run test:unit`：117 项通过。
- `npm run test:contract`：8 项通过。
- `npm run test:integration`：30 项通过。
- `npm run test:ui`：100/100，0 FAIL / 0 WARN。

备注：契约测试曾因 `scripts/build-fpk.mjs` 注释中出现字面量 `/vol1/` 被硬编码卷路径规则误判；已将注释改为“系统数据卷下”，不改变构建逻辑。

## 6. 建议实施顺序

1. **P0 真机缺陷闭环**：站点编辑、Docker 仓库、数据卷挂载、新建站点证书；部署 NAS 后用手机端复验。
2. **P1 AI 运维助手核心**：只读工具调用、证据链、会话管理、计划生成入口。
3. **P1 终端补齐**：快捷命令库、终端外观设置、容器终端统一标签。
4. **P2 网站配置中心对齐**：优先 HTTPS、Real IP、代理、Basic Auth、Rewrite、重定向、CORS。
5. **P2 Docker 写操作补齐**：卷/网络创建、镜像拉取/导入/导出、Compose 模板与重建。
6. **P3 移动端信息架构**：按 1Panel 手机截图收敛 Tab、卡片、底部操作和批量栏。
