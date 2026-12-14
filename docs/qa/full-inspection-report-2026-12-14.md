# FnBox 全功能可用性巡检报告

- 巡检时间：2026-12-14
- 巡检版本：FnBox 1.6.2
- 本地 QA 地址：`http://127.0.0.1:8621/app/fnbox/`
- 巡检方式：源码路由/导航/组件清单 + Playwright 桌面端渲染、点击、网络、控制台、截图、读回结果 + 移动端视口 + 权限上下文 + 表单专项
- 证据目录：`qa/full-inspection/output/`
- 原始结果：`qa/full-inspection/output/results.json`
- 脚本原始 Markdown：`qa/full-inspection/output/inspection-results.md`
- 表单专项：`qa/full-inspection/output/form-validation.json`
- 截图目录：`qa/full-inspection/output/screenshots/`

## 1. 结论摘要

本轮共覆盖 **50 个路由目标**：37 个非根前端路由、6 个站点深链、7 个 Docker 深链；记录 **205 个桌面端交互动作**、**24 个弹窗/抽屉/确认框**、**51 个移动端路由/菜单检查**、**4 个空表单专项**、**12 项敏感凭据专项**、**1 个非管理员权限上下文**、**3 项外壳交互**和 **5 个复制专项结果**。

总体结论：

- **未发现白屏、未捕获页面异常、桌面端横向溢出或移动端横向溢出。**
- **未发现凭据明文泄露、非管理员绕过、复制假成功或高危操作被真实执行。**
- 凭据中心的列表掩码、管理员查看、DOM 明文、本地存储/URL 不泄露、切页隐藏、30 秒超时隐藏、单条展示、编辑不回填、删除二次确认和审计读取均有自动化证据。
- 本地云主机缺少 Docker Socket、OpenResty、飞牛 T5 授权、文件授权 Socket 和真实 NAS 网关会话，因此 Docker、站点引擎、防火墙、应用商店、文件授权等接口返回 503/401。这些响应有明确结构化错误，**优先判定为本地环境不具备，不能直接计为产品代码缺陷**；但前端错误态、重复请求和权限 UI 仍需优化。
- 发现 **1 项 P1 级功能覆盖缺口**：部分专用配置表单中的密码/密钥输入框仍缺少小眼睛明文切换，且未全部纳入统一凭据中心的查看/审计模型。
- 发现 **3 项 P2 级体验/权限问题**：非管理员仍可见凭据管理表单；能力缺失时部分高危入口仍可打开；本地能力错误存在重复请求和控制台噪音。
- 本轮是本地隔离 QA，不能替代 NAS 真机、真实 Docker/OpenResty、飞牛 T5、真实站点日志、证书签发、媒体 Key 和 SSH 终端回归。

## 2. 测试环境与边界

### 2.1 已执行环境

- 桌面视口：1440 × 1000。
- 移动视口：390 × 844，触摸与移动 UA。
- 浏览器：系统 Chromium 146.0.7680.31，Playwright 1.61.1。
- QA 数据目录：`/tmp/fnbox-qa/data`。
- QA 配置目录：`/tmp/fnbox-qa/etc`。
- QA Socket：`/tmp/fnbox-qa/app.sock`。
- 管理员身份：本地开发身份。
- 非管理员身份：`x-trim-userid: qa-nonadmin`、`x-trim-username: qa-nonadmin`、`x-trim-isadmin: 0`。

### 2.2 明确不具备的环境能力

| 能力 | 本地现象 | 判定 |
| --- | --- | --- |
| Docker / 容器 | `/var/run/docker.sock` 不存在，`docker/*`、`databases`、`sites/runtimes` 返回 503 | 🚧 环境不具备 |
| OpenResty / 站点引擎 | `sites/data`、`sites/certs` 等依赖 Docker/引擎，返回 503 | 🚧 环境不具备 |
| 飞牛防火墙 T5 | `firewall/fnos`、`firewall/ipblocker` 返回 T5 未授权 503 | 🚧 环境不具备 |
| 应用商店 T5 | `appstore/data` 返回 401，提示完成 T5 授权 | 🚧 环境不具备 |
| 文件授权 | `files?scope=granted` 返回缺少 `TRIM_API_TOKEN` 或 apiscope Socket | 🚧 环境不具备 |
| 真实站点日志/证书/媒体 Key/SSH | 本地无站点、容器、证书、已保存媒体 Key 和远端 SSH 主机 | 🚧 需 NAS 真机补测 |

### 2.3 写操作安全边界

- 自动化脚本对非 GET 请求安装了 mutation guard，本轮共阻断 **21 个自动化探测产生的写请求**。
- 高危按钮只执行到二次确认弹窗，随后点击取消或关闭。
- 凭据删除专项验证了确认弹窗、取消按钮、取消后无 DELETE 请求。
- 未在生产 NAS 执行删除、重启、停止、覆盖站点、清空日志或真实安装。
- 表单专项只提交空表单或非法表单，未产生成功写操作。

## 3. 页面级巡检结果

说明：

- “元素”列为页面采集到的可交互元素数/可见元素数。
- “网络”列为该路由归因的 4xx/5xx 请求数；全上下文统计还包含移动端和非管理员上下文。
- “控制台”列为该路由归因的控制台错误数。
- “弹窗”表示脚本实际打开并记录到弹窗/抽屉/确认框。
- 截图路径相对于 `qa/full-inspection/output/`。

| 页面 | 元素 | 预期 | 实际 | 网络 | 控制台 | 弹窗 | 截图 | 结论 |
| --- | --- | --- | --- | ---: | ---: | --- | --- | --- |
| `/dashboard` | 4/4 | 仪表盘渲染、无白屏 | 正常渲染，无错误 | 0 | 0 | 否 | `screenshots/route-00--dashboard.png` | ✅ 正常 |
| `/alerts` | 3/3 | 告警页可进入 | 正常渲染 | 0 | 0 | 否 | `screenshots/route-01--alerts.png` | ✅ 正常 |
| `/guide` | 18/18 | 体检引导与动作可渲染 | 正常渲染，1 条控制台资源错误 | 0 | 1 | 否 | `screenshots/route-02--guide.png` | ✅ 渲染正常，控制台噪音待查 |
| `/docker` | 8/8 | Docker 不可用时显示明确空态 | 页面可渲染，接口返回 Docker 不可用 | 8 | 9 | 否 | `screenshots/route-03--docker.png` | ⚠️ 本地环境缺失，错误态需复核 |
| `/databases` | 2/2 | 数据库页可进入 | 依赖 Docker，返回 503 | 4 | 4 | 否 | `screenshots/route-04--databases.png` | 🚧 环境不具备 |
| `/sites` | 12/12 | 站点管理、引擎操作和新建入口可用 | 页面可渲染；重启/停止可打开确认框；站点数据 503 | 7 | 7 | 是 | `screenshots/route-05--sites.png` | ⚠️ 弹窗保护存在，能力缺失时入口策略待优化 |
| `/certs` | 7/7 | 证书页和证书操作入口可用 | 页面可渲染；申请/上传/自签/ACME/DNS/接管弹窗均可打开 | 4 | 4 | 是 | `screenshots/route-06--certs.png` | ⚠️ 本地证书数据缺失，弹窗保护正常 |
| `/files` | 12/11 | 文件管理和复制/移动/删除入口可渲染 | 授权文件接口 503；无文件行时复制入口不可用 | 1 | 1 | 是 | `screenshots/route-07--files.png` | 🚧 环境不具备 |
| `/medialib` | 8/8 | 媒体库总览、引导和服务 Tab 可进入 | 正常渲染；媒体服务 Tab 下采集到 11 个密码输入框和 11 个眼睛按钮 | 0 | 0 | 否 | `screenshots/route-08--medialib.png` | ✅ 渲染正常，已保存 Key 查看需真机补测 |
| `/tasks` | 3/3 | 计划任务页可进入 | 新建任务弹窗可打开 | 0 | 0 | 是 | `screenshots/route-09--tasks.png` | ✅ 正常 |
| `/backups` | 5/5 | 备份页可进入 | 创建备份弹窗可打开 | 0 | 0 | 是 | `screenshots/route-10--backups.png` | ✅ 正常 |
| `/monitor` | 3/3 | 监控页可渲染 | 正常渲染 | 0 | 0 | 否 | `screenshots/route-11--monitor.png` | ✅ 正常 |
| `/logs` | 9/9 | 日志查询和筛选可用 | 查询请求 200，筛选“清空”为重置表单，不是高危清空 | 0 | 0 | 否 | `screenshots/route-12--logs.png` | ✅ 正常 |
| `/audit` | 8/8 | 审计日志可查询 | 正常渲染，查询可用 | 0 | 0 | 否 | `screenshots/route-13--audit.png` | ✅ 正常 |
| `/network` | 3/3 | 网络页可进入 | 正常渲染 | 0 | 0 | 否 | `screenshots/route-14--network.png` | ✅ 正常 |
| `/storage` | 2/2 | 存储页可进入 | 正常渲染 | 0 | 0 | 否 | `screenshots/route-15--storage.png` | ✅ 正常 |
| `/hardware` | 0/0 | 硬件信息页可渲染 | 有文本内容，但本地无可交互元素 | 0 | 0 | 否 | `screenshots/route-16--hardware.png` | ✅ 渲染正常，NAS 真机复核 |
| `/guard` | 1/1 | 防护名单入口可进入 | 加入名单弹窗可打开 | 0 | 0 | 是 | `screenshots/route-17--guard.png` | ✅ 正常 |
| `/firewall` | 23/5 | 防火墙和黑名单视图可渲染 | T5 未授权，接口 503；部分控件隐藏 | 6 | 6 | 否 | `screenshots/route-18--firewall.png` | 🚧 T5 环境不具备 |
| `/map` | 21/21 | 离线 IP 地图可渲染 | 正常渲染 | 0 | 0 | 否 | `screenshots/route-19--map.png` | ✅ 正常 |
| `/security` | 18/18 | 安全体检和闭环入口可进入 | 正常渲染，1 条控制台错误 | 0 | 1 | 否 | `screenshots/route-20--security.png` | ✅ 渲染正常 |
| `/apps` | 8/8 | 应用管理页可进入 | Docker 依赖 503 | 8 | 9 | 否 | `screenshots/route-21--apps.png` | 🚧 环境不具备 |
| `/appstore` | 4/4 | 应用商店可进入 | T5 未授权返回 401；手动安装弹窗可打开 | 2 | 2 | 是 | `screenshots/route-22--appstore.png` | 🚧 环境不具备 |
| `/automate` | 3/3 | 自动化页可进入 | 新建任务弹窗可打开 | 0 | 0 | 是 | `screenshots/route-23--automate.png` | ✅ 正常 |
| `/terminal` | 13/13 | SSH 终端和快捷命令入口可用 | 新增 SSH 主机、快捷命令弹窗可打开 | 0 | 0 | 是 | `screenshots/route-24--terminal.png` | ✅ 弹窗正常，真实 SSH 需 NAS 补测 |
| `/settings` | 21/21 | 设置页和主题复制可用 | 正常渲染，主题 JSON 复制成功 | 0 | 1 | 否 | `screenshots/route-25--settings.png` | ✅ 正常 |
| `/credentials` | 13/13 | 凭据中心、小眼睛、编辑、删除和审计可用 | 专项全部通过，详见第 4 节 | 0 | 2 | 否 | `screenshots/route-26--credentials.png` | ✅ 核心安全专项通过 |
| `/assistant` | 13/13 | AI 助手页可进入 | 正常渲染 | 0 | 0 | 否 | `screenshots/route-27--assistant.png` | ✅ 正常 |
| `/insight` | 0/0 | 洞察页可渲染 | 有文本内容，本地无可交互元素 | 0 | 0 | 否 | `screenshots/route-28--insight.png` | ✅ 渲染正常，NAS 真机复核 |
| `/reports` | 2/2 | 报告页可进入 | 正常渲染，1 条控制台错误 | 0 | 1 | 否 | `screenshots/route-29--reports.png` | ✅ 渲染正常 |
| `/governance` | 2/2 | 治理页可进入 | 正常渲染 | 0 | 0 | 否 | `screenshots/route-30--governance.png` | ✅ 正常 |
| `/openapi` | 2/2 | OpenAPI 页可渲染 | 正常渲染 | 0 | 0 | 否 | `screenshots/route-31--openapi.png` | ✅ 正常 |
| `/native` | 1/1 | 原生能力页可进入 | 正常渲染 | 0 | 0 | 否 | `screenshots/route-32--native.png` | ✅ 正常 |
| `/media` | 2/2 | 媒体联动页可进入 | 正常渲染，1 条控制台错误 | 0 | 1 | 否 | `screenshots/route-33--media.png` | ✅ 渲染正常 |
| `/shares` | 1/1 | 共享协议页可进入 | 正常渲染 | 0 | 0 | 否 | `screenshots/route-34--shares.png` | ✅ 正常 |
| `/users` | 2/2 | 用户页可进入 | 正常渲染，1 条控制台错误 | 0 | 1 | 否 | `screenshots/route-35--users.png` | ✅ 正常 |
| `/access` | 0/0 | 访问控制页可渲染 | 有文本内容，本地无可交互元素 | 0 | 0 | 否 | `screenshots/route-36--access.png` | ✅ 渲染正常，NAS 真机复核 |
| `/sites?tab=sites` | 12/12 | 站点 Tab 可切换 | 站点数据 503；引擎确认弹窗可打开 | 7 | 7 | 是 | `screenshots/route-37--sites-tab-sites.png` | ⚠️ 环境缺失，弹窗保护正常 |
| `/sites?tab=certs` | 13/13 | 证书 Tab 可切换 | 证书数据 503，弹窗可打开 | 6 | 6 | 否 | `screenshots/route-38--sites-tab-certs.png` | ⚠️ 环境缺失 |
| `/sites?tab=dns` | 8/8 | DNS Tab 可切换 | 站点/证书依赖 503 | 5 | 5 | 否 | `screenshots/route-39--sites-tab-dns.png` | ⚠️ 环境缺失 |
| `/sites?tab=templates` | 9/9 | 模板 Tab 可切换 | 依赖站点/运行时接口 503 | 5 | 5 | 否 | `screenshots/route-40--sites-tab-templates.png` | ⚠️ 环境缺失 |
| `/sites?tab=runtimes` | 9/9 | 运行环境 Tab 可切换 | Docker 不可达 503 | 5 | 5 | 否 | `screenshots/route-41--sites-tab-runtimes.png` | 🚧 环境不具备 |
| `/sites?tab=logs` | 15/15 | 网站日志 Tab 可切换 | 无站点和容器日志，按钮禁用符合预期 | 4 | 4 | 否 | `screenshots/route-42--sites-tab-logs.png` | 🚧 环境不具备 |
| `/docker?tab=overview` | 8/8 | Docker 总览可切换 | Docker 503 | 8 | 9 | 否 | `screenshots/route-43--docker-tab-overview.png` | 🚧 环境不具备 |
| `/docker?tab=containers` | 15/15 | 容器 Tab 可切换 | Docker 503 | 8 | 9 | 否 | `screenshots/route-44--docker-tab-containers.png` | 🚧 环境不具备 |
| `/docker?tab=compose` | 11/11 | Compose Tab 可切换 | Docker 503 | 8 | 10 | 否 | `screenshots/route-45--docker-tab-compose.png` | 🚧 环境不具备 |
| `/docker?tab=images` | 13/13 | 镜像 Tab 可切换 | Docker 503 | 8 | 9 | 否 | `screenshots/route-46--docker-tab-images.png` | 🚧 环境不具备 |
| `/docker?tab=registry` | 34/22 | 仓库 Tab 可切换 | 部分仓库表单可见，Docker 接口 503 | 7 | 8 | 否 | `screenshots/route-47--docker-tab-registry.png` | ⚠️ 环境缺失，表单需真机验证 |
| `/docker?tab=networks` | 11/11 | 网络 Tab 可切换 | Docker 503 | 9 | 10 | 否 | `screenshots/route-48--docker-tab-networks.png` | 🚧 环境不具备 |
| `/docker?tab=volumes` | 11/11 | 数据卷 Tab 可切换 | Docker 503 | 8 | 9 | 否 | `screenshots/route-49--docker-tab-volumes.png` | 🚧 环境不具备 |

### 3.1 网络错误分组

全上下文记录的主要错误请求如下：

| 数量 | 请求 | 状态 | 判定 |
| ---: | --- | ---: | --- |
| 32 | `GET /api/v1/docker/containers` | 503 | 本地无 Docker Socket |
| 28 | `GET /api/v1/docker/overview` | 503 | 本地无 Docker Socket |
| 25 | `GET /api/v1/sites/data` | 503 | 本地无 OpenResty/Docker |
| 24 | `GET /api/v1/sites/runtimes` | 503 | 本地无 Docker Socket |
| 18 | `GET /api/v1/sites/certs` | 503 | 本地无站点引擎 |
| 13 | `GET /api/v1/docker/images` | 503 | 本地无 Docker Socket |
| 13 | `GET /api/v1/docker/volumes` | 503 | 本地无 Docker Socket |
| 13 | `GET /api/v1/docker/networks` | 503 | 本地无 Docker Socket |
| 13 | `GET /api/v1/docker/stacks` | 503 | 本地无 Docker Socket |
| 6 | `GET /api/v1/files` | 503 | 缺少文件授权 Socket |
| 5 | `GET /api/v1/databases` | 503 | 本地无 Docker Socket |
| 5 | `GET /api/v1/firewall/fnos` | 503 | T5 未授权 |
| 5 | `GET /api/v1/firewall/ipblocker` | 503 | T5 未授权 |
| 5 | `GET /api/v1/appstore/data` | 401 | T5 未授权 |
| 1 | `GET /api/v1/config/credentials` | 403 | 非管理员权限专项，符合预期 |

后端错误体均包含结构化 `code`、`message` 和 `hint`，例如：

- `FNBOX_CAPABILITY / Docker 不可用 / docker.sock 不存在或不可访问`
- `FNBOX_CAPABILITY / 文件授权不可用 / 缺少 TRIM_API_TOKEN 或 apiscope socket`
- `FNBOX_CAPABILITY / 飞牛安全接口调用失败 / 尚未完成 T5 授权`
- `FNBOX_UNAUTHORIZED / 尚未完成 T5 授权`

这些不是 500 未捕获异常，但前端仍应避免在能力不可用时重复并发请求，并提供统一空态/授权引导。

## 4. 小眼睛与明文查看专项

### 4.1 凭据中心自动化结果

| 检查项 | 预期 | 实际 | 结论 |
| --- | --- | --- | --- |
| 凭据列表 | 不返回明文 | 200，`leaksSecretField=false`，列表为 2 条 QA 临时凭据 | ✅ 通过 |
| 管理员查看 A | 返回临时明文并显示 | 200，DOM 文本与接口 `secret` 完全一致 | ✅ 通过 |
| 本地存储/URL | 不写入明文 | `localStorage`、`sessionStorage`、`location.href` 均未命中明文 | ✅ 通过 |
| 切页隐藏 | 离开凭据页后清除明文 | 跳转 `/dashboard` 后 `.secret-plain` 数量为 0 | ✅ 通过 |
| 超时隐藏 | 30 秒后自动隐藏 | 等待 31.5 秒后 `.secret-plain` 数量为 0 | ✅ 通过 |
| 单条展示 | 同一时间只显示当前一条 | 再次查看 A 时可见明文卡片数为 1 | ✅ 通过 |
| 手动隐藏 | 再次点击可隐藏 | 点击“隐藏”后明文节点移除 | ✅ 通过 |
| 编辑表单 | 不回填密钥 | 编辑密码框 `valueLength=0` | ✅ 通过 |
| 删除确认 | 高危删除必须二次确认，取消不执行 | 弹窗标题为“删除凭据「QA 巡检临时凭据 A」？”，按钮为“取消/删除”；取消后 DELETE 数为 0 | ✅ 通过 |
| 审计读取 | 查看动作可审计 | 审计接口 200，记录到 10 条 `credential.reveal` 事件 | ✅ 通过 |
| 非管理员 | 列表和 reveal 均拒绝 | 列表 403、reveal 403 | ✅ 后端权限通过 |

### 4.2 媒体库小眼睛

- 进入 `/medialib` 的“媒体服务”Tab 后，采集到 **11 个密码输入框和 11 个 `.eye-btn` 眼睛按钮**。
- 本地没有已保存媒体 API Key，点击第一个眼睛后页面提示“请先输入 API Key 并保存”，**没有发起 reveal 请求，也没有假成功**。
- 已保存媒体 Key 的真实 reveal、30 秒隐藏和审计需要在 NAS 或带测试媒体配置的环境补测。

### 4.3 仍存在的小眼睛覆盖缺口

以下专用表单存在密码/密钥输入框，但当前源码中未看到统一的小眼睛切换或统一凭据中心查看链路：

| 文件位置 | 输入项 | 风险/缺口 |
| --- | --- | --- |
| `web/src/pages/TerminalPage.vue:814` | sudo 密码 | 专用表单密码框，无小眼睛 |
| `web/src/pages/TerminalPage.vue:817` | SSH 密码 | 专用表单密码框，无小眼睛 |
| `web/src/pages/TerminalPage.vue:823` | SSH 私钥口令 | 专用表单密码框，无小眼睛 |
| `web/src/pages/sites/SiteDnsTab.vue:158` | DNS AccessKey Secret | 专用表单密码框，无小眼睛 |
| `web/src/pages/CertsPage.vue:718` | DNS AccessKey Secret | 专用表单密码框，无小眼睛 |
| `web/src/pages/backups/ResticBackupPanel.vue:579` | 备份仓库密码 | 专用表单密码框，无小眼睛 |
| `web/src/pages/sites/SiteSettingsPanel.vue:742` | 站点 Basic Auth 新密码 | 专用表单密码框，无小眼睛 |
| `web/src/pages/SitesPage.vue:1591` | 站点 Basic Auth 新密码 | 专用表单密码框，无小眼睛 |
| `web/src/pages/AppStorePage.vue:476` | 高危安装管理员口令 | 专用表单密码框，无小眼睛 |

**判定：P1 功能覆盖缺口，不是已确认明文泄露。** 凭据中心本身的安全链路通过，但任务要求覆盖 SSH、API Key、Webhook、机器人 Token、通知渠道、DNS/ACME、证书私钥、镜像仓库和第三方密钥；专用表单仍需统一的可复用密码输入组件、掩码/小眼睛、编辑不回填、查看审计和权限控制。

### 4.4 尚未由自动化完整覆盖的敏感专项

- 失焦、锁屏、浏览器后台恢复后的掩码恢复。
- Webhook、机器人 Token、通知渠道、Koishi/ClawBot/WebSocket/AI 外部渠道请求明文拒绝。
- 证书私钥、镜像仓库凭据、备份仓库密码、SSH 私钥口令的真实查看审计。
- 小眼睛解锁后复制明文的敏感操作审计。
- 手机端小眼睛和复制按钮的触控遮挡与点击热区。

这些项目前不能判定为通过，应在 NAS 真机和后端权限测试中补齐。

## 5. 复制功能专项

| 场景 | 预期 | 实际 | 结论 |
| --- | --- | --- | --- |
| 主题 JSON 复制 | 剪贴板与页面内容一致并提示成功 | 复制内容与 `navigator.clipboard.readText()` 完全一致，提示“已复制主题 JSON” | ✅ 通过 |
| 媒体配置片段复制 | 复制 Compose/配置片段并提示成功 | 复制内容与剪贴板一致，提示“配置片段已复制” | ✅ 通过 |
| 文件复制计划入口 | 无文件时不假装复制成功 | 本地无可用文件行，记录为环境不具备 | 🚧 待 NAS 补测 |
| 站点日志复制 | 有日志时可复制 | 本地无站点和容器日志，按钮禁用/无数据 | 🚧 待 NAS 补测 |
| 通用复制按钮遍历 | 所有可见复制入口均被尝试 | 桌面端仅发现设置页复制入口；其他复制入口依赖数据或弹窗 | ⚠️ 覆盖受环境限制 |

未发现复制假成功。浏览器剪贴板权限被拒绝时的失败提示路径未在本轮主动模拟，建议补测权限拒绝和非安全上下文。

## 6. 表单校验专项

| 表单 | 预期 | 实际 | 网络/写操作 | 结论 |
| --- | --- | --- | --- | --- |
| 凭据中心空表单 | 名称/凭据值校验，不提交 | 提示“请填写凭据名称”，弹窗/表单保持打开 | 0 个写请求 | ✅ 通过 |
| 新建站点空表单 | 域名等必填校验，不创建站点 | 提示“请输入合法域名，例如 app.example.com”，弹窗保持打开 | 0 个写请求 | ✅ 通过 |
| SSH 主机空表单 | 主机名称等必填校验，不保存 | 提示“请填写主机名称”，弹窗保持打开 | 0 个写请求 | ✅ 通过 |
| DNS 账户空表单 | 名称和区域不能为空 | 提示“名称和 DNS 区域不能为空”，弹窗保持打开 | 0 个写请求 | ✅ 通过 |

说明：站点表单专项的 toast 中混入了上一个凭据表单的残留提示，属于测试脚本跨用例 toast 未清理；站点自身的域名校验提示已明确出现。产品侧建议将关键字段校验改为字段级内联错误，减少只依赖顶部 toast 的情况。

## 7. 高危操作保护

脚本实际打开并记录了以下确认弹窗/危险操作入口：

- 站点引擎：测试配置、重载引擎、重启引擎、停止引擎。
- 证书：申请 ACME、上传证书、自签证书、ACME 账户、DNS 账户、接管现有证书。
- 文件：新建文件夹。
- 计划任务：新建任务。
- 备份：创建配置备份。
- 防护：加入防护名单。
- 应用商店：GitHub 源、手动安装 FPK。
- 自动化：新建任务。
- 终端：新增 SSH 主机、快捷命令。
- 凭据：删除凭据。

凭据删除已完成“打开确认 → 截图 → 取消 → 验证无 DELETE”的闭环。其他高危动作本轮只验证到弹窗和取消，不执行真实确认。

## 8. 权限与外壳专项

### 8.1 非管理员权限

- 非管理员会话身份为 `isAdmin=false`，来源为 `gateway`。
- `GET /api/v1/config/credentials` 返回 403。
- `POST /api/v1/config/credentials/cred-qa/reveal` 返回 403。
- 但凭据中心页面仍渲染“新建凭据”、空表单和“加密保存”按钮。

**判定：后端权限未绕过，但前端最小权限展示不足，列为 P2。** 建议凭据中心及其他管理员专属页面读取 `session.principal.isAdmin`，对非管理员隐藏新建/编辑/删除/查看入口，并展示“仅管理员可访问”的明确空态。

### 8.2 导航与外壳

| 检查项 | 结果 |
| --- | --- |
| 命令面板 | `Ctrl/Cmd+K` 可打开，输入“站点”后结果文本存在 |
| 通知中心 | 可打开通知面板 |
| 侧边栏分组折叠 | `aria-expanded` 从 `true` 变为 `false`，折叠生效 |
| 移动端路由 | 50 个路由目标均无横向溢出、无脚本错误 |
| 移动菜单 | 可打开侧边栏菜单 |
| 页面白屏 | 0 个 |
| 未捕获页面异常 | 0 个 |

## 9. 问题分级与最小修复建议

### P0：安全漏洞或核心不可用

本轮本地巡检**未确认 P0**。

但“未确认 P0”不等于生产验收通过：Docker、OpenResty、T5、真实站点、证书、SSH、媒体 Key 和 NAS 网关会话均需真机补测。

### P1：主要功能或安全覆盖缺口

1. **专用密码/密钥表单缺少统一小眼睛与审计模型**
   - 证据：第 4.3 节列出的 9 处输入框；凭据中心本身通过，但专用表单未覆盖。
   - 最小修复：
     1. 新增统一 `SecretInput` 组件，默认 `type=password`，提供眼睛切换、`autocomplete`、粘贴/清空和错误态。
     2. 已保存密钥优先走凭据中心的 reveal 接口，不直接回填；编辑时留空表示不轮换。
     3. 查看、复制、修改均写审计；非管理员隐藏或禁用。
     4. 对 SSH、DNS、备份、站点 Basic Auth、应用商店口令和证书私钥逐页补测。

### P2：体验、权限或错误处理问题

1. **非管理员仍可见凭据管理表单**
   - 证据：非管理员 API 403，但 `/credentials` 页面仍显示新建/保存表单。
   - 最小修复：使用 `session.principal.isAdmin` 控制按钮和表单渲染；非管理员显示 403 空态，避免用户填写后才收到接口错误。

2. **能力缺失时部分高危入口仍可打开确认框**
   - 证据：本地无 Docker/OpenResty 时，`/sites` 的重启/停止引擎按钮仍可点击并打开确认框。
   - 最小修复：基于 `sites/data`、Docker 能力和引擎状态禁用重启/停止/重载；无引擎时显示“未安装 OpenResty/Nginx”和安装引导，而不是允许进入高危确认。

3. **本地能力错误存在重复请求和控制台噪音**
   - 证据：Docker、站点、证书、防火墙、应用商店和文件接口在多个 Tab/自动刷新中重复 503/401；全上下文记录 215 条错误请求。
   - 最小修复：增加共享能力状态缓存和失败退避；同一能力不可用时合并并发请求，停止无意义轮询；页面内显示统一错误横幅和授权/安装引导。浏览器网络面板的红色资源日志无法完全消除，但 UI 不应重复触发无效请求。

### P3：增强与测试覆盖

1. 表单校验目前主要依赖 toast，建议增加字段级错误文本、焦点定位和提交按钮禁用态。
2. 补测剪贴板权限拒绝、非安全上下文、复制失败提示和敏感明文复制审计。
3. 补测失焦、锁屏、切后台、30 秒超时、单条展示和手机端触控热区。
4. 对 `/hardware`、`/insight`、`/access` 等本地无交互元素页面在 NAS 真机确认数据加载和操作入口。
5. 移动端除横向溢出外，增加小眼睛、复制、弹窗、表格横向滚动和底部安全区的视觉/点击断言。
6. 自动化脚本中的首轮 hash 双斜杠、弹窗 `offsetParent` 误判、高危关键词误分类和跨用例 toast 残留已在最终脚本中修正；后续应把这些回归点加入脚本自检。

## 10. 专项缺失清单

### 缺失功能

- 本地环境未发现 50 个路由整体缺失。
- 专用密码/密钥表单的统一小眼睛能力存在 P1 覆盖缺口。
- 真实站点日志复制、证书私钥查看、SSH 密码查看、备份仓库密码查看、媒体已保存 Key 查看需 NAS/测试数据补测。

### 点了没反应

- 本轮未确认产品级“点击无响应”。
- 高危按钮均能打开确认框；环境依赖动作在本地未真实执行。
- 部分无数据按钮处于禁用状态，属于预期。

### 接口报错

- 本地 503/401 主要来自 Docker、OpenResty、T5、文件授权和应用商店授权缺失，已在第 3.1 节分组列出。
- 这些错误有结构化错误体，不是 500 崩溃；但前端重复请求和错误态需优化。

### 假成功

- 未发现复制假成功：主题 JSON 和媒体片段均通过剪贴板读回校验。
- 未发现空表单假提交：4 个表单专项均停留在校验提示，无写请求。
- 媒体眼睛在无 Key 时明确提示先保存，未发起 reveal。

### 明文泄露

- 凭据中心列表、DOM、localStorage、sessionStorage、URL 和审计链路未发现明文泄露。
- 非管理员 reveal/list 均为 403。
- 其他专用密钥表单和外部渠道明文拒绝链路尚未完成运行时验证，不能宣称全部通过。

### 小眼睛缺失

- 凭据中心和媒体库存在眼睛/限时查看能力。
- 第 4.3 节列出的 9 处专用密码输入框缺少统一小眼睛/查看审计链路，需补齐。

### 复制失效

- 已测复制入口均成功。
- 站点日志、文件、证书、命令、Compose、分享链接等场景受本地数据限制，尚未覆盖。

### 权限绕过

- 未发现非管理员绕过凭据 API。
- 前端管理员入口未按权限隐藏，属于 P2 体验/最小权限问题，不构成后端绕过。

### 高危操作保护缺失

- 已测凭据删除、站点引擎、证书、文件、任务、备份、防护、应用商店、自动化和终端等弹窗均有确认 UI。
- 本轮未真实执行高危确认；NAS 真机需验证确认词、二次密码、审计、回滚和取消后无请求。

## 11. 全功能验收通过标准

只有满足以下条件，才可判定 FnBox 全功能巡检通过：

1. 50 个路由及所有三级导航、深链、弹窗、抽屉和 Tab 均可进入，无白屏、无未捕获异常、无死链。
2. 桌面端和 390px 移动端均无横向溢出；弹窗、表格、小眼睛、复制按钮在手机端可点击且不被遮挡。
3. 所有密钥/密码/Token/私钥输入默认掩码；已保存密钥通过统一凭据中心或受控 reveal 查看，具备权限、CSRF、审计、30 秒自动隐藏、切页/失焦隐藏、单条展示和编辑不回填。
4. 非管理员无法读取或 reveal 凭据，前端也不展示管理员写入口；外部渠道、AI、WebSocket、Koishi、ClawBot 不得获取未授权明文。
5. 所有复制入口点击后剪贴板内容与页面一致，成功/失败均有明确提示；敏感明文复制写入审计。
6. 空表单、非法值和取消操作均有校验或关闭反馈，不产生误写；高危操作必须二次确认，取消后无写请求，真实执行需有审计、备份和回滚。
7. Docker、OpenResty、T5、文件授权、证书、日志、SSH、媒体库等环境不可用时显示明确状态，不出现假成功、无限加载或无反馈按钮。
8. NAS 真机完成 Docker/容器、站点/OpenResty、证书/DNS、防火墙/T5、文件授权、媒体库、SSH 终端、备份和通知渠道回归。
9. P0/P1 问题清零；P2 问题完成修复或由负责人书面确认接受风险；P3 问题有明确排期。
10. 最终报告需附可复现脚本、`results.json`、截图、网络请求、控制台错误、审计读回和 NAS 真机证据。

## 12. 复现方式

```bash
cd /home/user/Doubao/chats/90371666548994/fnbox-v2

# 1. 重新生成静态清单
node qa/full-inspection/extract-inventory.mjs

# 2. 启动本地 QA 实例后执行桌面/移动/权限/敏感专项
node qa/full-inspection/run-inspection.mjs

# 3. 执行空表单校验专项
node qa/full-inspection/run-form-validation.mjs
```

主要产物：

- `qa/full-inspection/output/inventory.json`
- `qa/full-inspection/output/inventory.md`
- `qa/full-inspection/output/results.json`
- `qa/full-inspection/output/inspection-results.md`
- `qa/full-inspection/output/form-validation.json`
- `qa/full-inspection/output/screenshots/`

## 13. 本轮处置建议

1. 先修 P1：统一专用密钥输入组件和查看审计模型。
2. 再修 P2：非管理员 UI 收敛、能力缺失时高危入口禁用、重复能力请求合并与错误态统一。
3. 随后在 NAS 真机执行环境依赖专项，补齐 Docker、OpenResty、T5、文件授权、站点日志、证书、媒体 Key、SSH 和通知渠道证据。
4. NAS 回归通过后，再结合开发者中心审核状态决定是否重新提交 1.6.2 或提交修复版本。
