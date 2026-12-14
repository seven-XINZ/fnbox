# fnbox 本地安装与冒烟测试记录（2026-12-14）

## 1. 环境

- 执行环境：云主机 Linux x86_64
- Node.js：v22.23.4
- npm：10.9.9
- 项目分支：`feat/fnbox-ai-batch`
- 测试数据目录：`/tmp/fnbox-local-var`（隔离临时目录，未使用 NAS 数据）
- 本地服务端口：`127.0.0.1:18621`
- 访问前缀：`/app/fnbox`

## 2. 安装、构建与全量测试

```bash
npm ci
npm run build
npm test
```

结果：

- `npm ci`：成功，安装 118 个包。
- `npm run build`：成功，服务端 TypeScript 与前端 Vite 产物均生成。
- `npm test`：首轮 **210/210 通过**；新增 AI 执行后核验闭环后复跑 **211/211 通过**；AI 导航改版后复跑 **212/212 通过**；全量导航美化后复跑 **213/213 通过**；侧边栏分组折叠后复跑 **214/214 通过**；站点管理复刻 1Panel 后复跑 **220/220 通过**，0 失败、0 跳过。

## 3. 本地服务启动

```bash
FNBOX_DEV_IDENTITY=1 \
FNBOX_ACCESS_MODE=port \
TRIM_SERVICE_PORT=18621 \
TRIM_PKGVAR=/tmp/fnbox-local-var \
TRIM_PKGETC=/tmp/fnbox-local-etc \
FNBOX_SOCKETS=/tmp/fnbox-local.sock \
npm start
```

健康检查：

```bash
curl http://127.0.0.1:18621/app/fnbox/api/health
```

返回：

```json
{"ok":true,"version":"1.5.2"}
```

## 4. REST 与 WebSocket 冒烟

使用开发身份会话和 CSRF 头完成以下链路：

1. `GET /api/health`：200，版本 1.5.2。
2. `GET /api/v1/session`：返回 CSRF。
3. `GET /app/fnbox/`：返回前端 HTML，包含 `#app` 挂载点和构建后的 JS 资源。
4. `GET /api/v1/ai/tools`：返回 8 个实际注册的 L0 只读工具。
5. `GET /api/v1/notifications`：返回通知列表与未读数。
6. `GET /api/v1/config/credentials`：隔离环境初始为空。
7. `POST /api/v1/ai/plan-draft`：输入“现在创建一个配置备份”，生成 `backup.create/new` 草案。
8. `POST /api/v1/plans`：创建黄色风险备份计划。
9. `POST /api/v1/plans/:id/apply`：使用 `expectedVersion` 与 `confirm=YES` 执行，计划状态为 `applied`。
10. `GET /api/v1/backups`：可读回本次备份记录。
11. 计划执行后自动生成面板通知。
12. 通知创建、全部已读、删除 REST 链路通过。
13. WebSocket `/app/fnbox/ws` 收到新通知推送。
14. `GET /api/v1/plans/:id/verify`：对已 applied 的备份计划执行只读核验，返回计划状态、备份记录和快照目录检查；对 planned 计划返回 412 前置条件错误。

## 5. 浏览器 UI 冒烟

浏览器打开：

```text
http://127.0.0.1:18621/app/fnbox/#/assistant
```

验证路径：

1. AI 助手页面正常渲染，侧边栏、对话区、工具边界和最近会话区域可见。
2. 工具边界显示 8/8 个只读工具。
3. 输入“现在创建一个配置备份”，点击“生成执行预演”。
4. 页面展示 `backup.create · new` 草案、执行影响、回滚说明和置信度。
5. 点击“创建计划并执行”，在全局确认框中点击“确认执行”。
6. 页面出现“AI 计划已执行：applied”提示，草案卡片消失。
7. 页面自动展开“执行后核验”卡片，显示“核验通过”、计划 ID、计划执行状态和备份记录/快照目录检查。

截图：

- 执行成功提示与工具目录：`docs/assets/local-ai-plan-applied-2026-12-14.png`
- 执行后核验卡片：`docs/assets/local-ai-plan-verified-2026-12-14.png`
- 最近计划历史与只读核验：`docs/assets/local-ai-plan-history-2026-12-14.png`

计划历史浏览器冒烟：

1. AI 助手侧栏新增“最近计划”，从 `GET /api/v1/plans` 读取最近 8 条计划。
2. 刚执行的备份计划显示“已执行”、计划 ID、动作、时间和风险等级。
3. 点击“只读核验”可重新打开核验卡片；失败或待执行计划会显示“重试/执行”入口，执行前仍走全局确认。

AI 回滚草案浏览器冒烟：

1. 输入“把 198.51.100.77 加入防护名单”，生成 `guard.add` 草案并确认执行，核验显示防护值存在。
2. 在最近计划中点击“回滚草案”，页面生成 `guard.remove · 198.51.100.77` 回滚草案，不直接执行。
3. 再次确认执行回滚草案，自动核验显示“防护值期望不存在，实际不存在”。
4. 截图：`docs/assets/local-ai-rollback-draft-2026-12-14.png`、`docs/assets/local-ai-rollback-verified-2026-12-14.png`。

AI 导航菜单重设计浏览器冒烟：

1. 侧边栏 AI 分组改为“AI 工作台”卡片，主入口为“AI 助手”，并展示诊断洞察、报告中心、自动化、AI 治理四个二级入口。
2. 依次点击五个 AI 入口，URL 分别切换到 `/#/assistant`、`/#/insight`、`/#/reports`、`/#/automate`、`/#/governance`，当前菜单均显示激活态。
3. 移动端底部快捷栏新增“AI”直达，并保留概览、告警、容器、文件和更多入口；桌面端截图确认卡片层级、图标、描述和激活态正常。
4. 截图：`docs/assets/local-ai-nav-redesign-desktop-2026-12-14.png`、`docs/assets/local-ai-nav-redesign-assistant-2026-12-14.png`。

全量导航美化浏览器冒烟：

1. 总览、应用、运行、媒体与文件、基础设施、安全、系统与设置分组统一为圆角卡片，分组头包含图标、说明和数量徽标。
2. 普通导航项统一增加线性图标、悬停描边、激活卡片和渐变图标底；AI 工作台继续使用专属高亮卡片。
3. 滚动侧边栏检查基础设施、安全和系统与设置分组，图标与文字无错位；点击 Docker 后 URL 切换到 `/#/docker`，激活项显示渐变图标和高亮边框。
4. 在外观设置切换到“图标栏”，侧边栏收缩为 72px，分组图标和导航图标居中显示，文字与数量徽标隐藏；恢复“展开”后布局正常。
5. 截图：`docs/assets/local-nav-polish-desktop-2026-12-14.png`、`docs/assets/local-nav-polish-groups-2026-12-14.png`、`docs/assets/local-nav-polish-active-2026-12-14.png`、`docs/assets/local-nav-polish-icon-mode-2026-12-14.png`。

侧边栏分组折叠浏览器冒烟：

1. 桌面端默认只展开当前页面所属分组；总览页仅“总览”展开，AI 工作台、应用、运行、媒体与文件、基础设施、安全、系统与设置均收起到组标题，右侧箭头变为向右。
2. 点击“应用”组标题可展开“飞牛应用商店”；点击“运行”组标题可展开 Docker、数据库、站点和计划任务；点击 Docker 后 URL 切换到 `/#/docker`，当前子菜单显示激活态。
3. 手动折叠当前“运行”组后刷新页面，折叠状态仍保留；手动展开的“应用”组也按本地偏好恢复。
4. 分组标题使用 `aria-expanded`、`aria-controls` 和 `nav-group-body` 折叠区域；图标栏模式下仅显示分组图标，折叠/展开行为保持可用。
5. 截图：`docs/assets/local-nav-group-collapse-default-2026-12-14.png`、`docs/assets/local-nav-group-collapse-expanded-2026-12-14.png`、`docs/assets/local-nav-group-collapse-active-2026-12-14.png`、`docs/assets/local-nav-group-collapse-persisted-2026-12-14.png`、`docs/assets/local-nav-group-collapse-icon-mode-2026-12-14.png`。

凭据中心浏览器冒烟：

1. 打开 `/#/credentials`，页面正常渲染加密存储说明、新建表单、凭据列表和安全边界。
2. 新建一条本地测试凭据，列表只显示掩码 `loca••••cret`，不返回明文。
3. 点击“查看”，弹出 30 秒限时明文卡片；关闭后可删除测试凭据，列表恢复 0 条。
4. 截图：`docs/assets/local-credentials-smoke-2026-12-14.png`。

通知中心浏览器冒烟：

1. 顶栏铃铛显示未读角标，点击后打开通知下拉面板。
2. 面板展示计划执行成功通知、来源、计划 ID 和删除操作。
3. 修复会话初始化竞态后，面板显示“实时连接已建立”。
4. 截图：`docs/assets/local-notifications-ws-connected-2026-12-14.png`。

## 6. 本轮本地测试发现并修复的问题

1. `/api/v1/ai/tools` 原先返回旧的 6 条静态元数据，和实际 8 个只读工具注册表不一致；已改为从 `src/ai/tool-registry.ts` 的实际注册表生成目录。
2. AI 助手面板的 `loadAll()` 误用 `/ai/tools`、`/ai/sessions`、`/settings` 路径，缺少 `/api/v1` 前缀，导致页面提示“AI 状态加载失败”；已修正为 `/api/v1/ai/tools`、`/api/v1/ai/sessions`、`/api/v1/settings`。
3. 补充集成测试与契约测试，防止工具目录和 AI 面板 API 前缀回退。
4. 新增 AI 计划执行后只读核验：`GET /api/v1/plans/:id/verify` 会复查备份记录与快照目录、Docker 容器状态、告警状态、防护名单、任务记录、任务运行结果和设置项；AI 面板在 apply 成功后自动调用并展示逐项检查，核验本身不触发写操作。
5. 修复通知 WebSocket 初始化竞态：AppShell 原先在会话 CSRF 就绪前调用 `connect()`，空 CSRF 会直接返回且不再重试；现已监听 `session.csrf`，会话启动完成后自动建立连接。
6. AI 助手新增最近计划历史：侧栏展示计划状态、风险、时间和错误摘要；已执行计划可一键只读核验，待执行/失败计划可在确认后重试或继续执行，避免只能依赖当前草案卡片。
7. AI 助手新增安全回滚草案：已执行计划可生成反向动作草案（如 `guard.add` → `guard.remove`、容器停止 → 启动、任务创建 → 删除、文件移动 → 反向移动），草案仍需全局确认后执行；不支持自动回滚的动作会明确提示手动恢复。
8. AI 导航菜单重新设计：AI 组从仅显示“对话助手”改为“AI 工作台”卡片，突出 AI 助手主入口，并恢复诊断洞察、报告中心、自动化和 AI 治理入口；移动端底部快捷栏增加 AI 直达。
9. 全量侧边导航美化：普通分组统一卡片化，补齐分组图标/说明/数量和导航项图标，优化悬停、激活态与图标栏模式；命令面板、路由和后端导航契约保持不变。
10. 侧边栏分组折叠：普通分组与 AI 工作台均支持点击组标题折叠/展开；默认仅展开当前路由所属分组，手动状态写入 localStorage，路由切换时自动展开当前组；补充 `aria-expanded`、`aria-controls`、折叠动画和图标栏兼容，命令面板仍搜索全部页面。

## 7. 边界说明

- 本次只在云主机本地隔离目录运行，未部署到 NAS，未修改 NAS 现网 1.5.2。
- 未执行 `git push`。
- 本地冒烟产生的备份、通知和计划均位于 `/tmp/fnbox-local-var`，可直接删除该临时目录清理。

## 8. 站点管理复刻 1Panel 本地冒烟（1.5.5 候选）

### 8.1 自动化验证

- `npm run typecheck`：通过。
- `npm run build:web`：通过，生成新的 `SitesPage`、`SiteDnsTab` 与 `CertsPage` 资源。
- `npm test`：**220/220 通过，0 失败、0 跳过**；新增 `tests/unit/sites-ia.test.mjs` 6 项契约测试。
- `node scripts/ui-audit.mjs`：100/100，0 FAIL、0 WARN。

### 8.2 浏览器验证

本地隔离服务使用 `FNBOX_DEV_IDENTITY=1` 启动，健康检查返回 `{"ok":true,"version":"1.5.4"}`（版本号将在发布提交中升至 1.5.5）。

1. 打开 `/#/sites`，顶部主导航显示“网站 / 证书 / DNS 管理 / 模板 / 运行环境”，当前“网站”激活。
2. “网站”页保留业务网站与全局配置二级切换；本地云主机无 Docker socket，因此网站列表显示能力降级错误，但证书、DNS、模板和运行环境标签仍可独立打开，避免一个引擎依赖阻塞全部站点管理能力。
3. “证书”标签嵌入完整证书中心，显示申请、上传、自签、ACME 账户、DNS 账户和接管现有证书入口；本地无 Docker 时显示证书数据不可用降级。
4. “DNS 管理”标签可打开新建弹窗；使用隔离测试值完成创建，列表显示脱敏 AccessKey，随后通过全局确认框删除，列表恢复空态。
5. “模板”标签默认定位模板库，“运行环境”标签默认定位运行环境；本地 Docker 不可达时显示明确错误，不伪造容器数据。
6. “创建网站”弹窗改为类型卡片 + 双列表单，包含主域名、HTTP 端口、网站代号、其他域名、代理地址/网站目录、IPv6、分组、备注、HTTPS 端口、PROXY protocol、证书来源和高级 server 配置；切换静态网站后表单由代理地址切换为网站目录，勾选 HTTPS 后展开证书字段。
7. 站点设置新增 HTTPS 标签、证书库选择与“应用到本站”入口；列表操作新增“日志”，更多菜单新增“备份与恢复”，备份弹窗支持列表、立即备份和恢复确认。

截图：

- `docs/assets/local-sites-certs-tab-2026-12-14.png`
- `docs/assets/local-sites-dns-tab-2026-12-14.png`
- `docs/assets/local-sites-dns-created-2026-12-14.png`
- `docs/assets/local-sites-templates-tab-2026-12-14.png`
- `docs/assets/local-sites-runtimes-tab-2026-12-14.png`
- `docs/assets/local-sites-create-wizard-2026-12-14.png`
- `docs/assets/local-sites-create-wizard-https-2026-12-14.png`

### 8.3 本地限制

云主机没有 `/var/run/docker.sock`，因此未在本地执行真实 OpenResty 建站、证书绑定、备份恢复和 reload；这些写链路沿用既有后端领域实现与单元测试，真机验收在 NAS 1.5.5 热更新后进行。
