# FnBox 前端可交互元素清单（P1-03 初始汇总）

> 生成时间：2026-12-17T20:20:57.746Z
> 证据状态：**历史 1.6.4 本地 Playwright 运行时证据 + 当前分支 Vue 源码静态扫描**；重构分支尚未重跑浏览器。
> 本文件不是最终巡检报告；它为 P1-04 权限矩阵、P1-05 审计矩阵和后续 Playwright 脚本提供输入。

## 1. 汇总

| 指标 | 数量 |
| --- | ---: |
| 历史运行时路由 | 50 |
| 运行时元素文件 | 50 |
| 运行时元素总数 | 435 |
| 历史交互记录 | 199 |
| 复制专项记录 | 5 |
| 密钥专项记录 | 0 |
| 权限专项记录 | 1 |
| 移动视口检查 | 51 |
| 高危写阻断记录 | 19 |
| 密码输入记录 | 3 |
| 控制台错误记录 | 217 |
| 页面未捕获异常 | 0 |
| API 请求记录 | 428 |
| 当前 Vue 文件数 | 54 |
| 静态 `<button>` 数 | 627 |
| 静态 `@click` 数 | 646 |
| 静态 SecretInput 使用数 | 11 |
| 静态复制相关引用数 | 40 |

## 2. 路由级运行时元素清单

| 索引 | 路由 | 标题 | 分组 | 状态 | 元素 | 按钮 | 输入 | 下拉 | 文本域 | 小眼睛 | 弹窗 | 白屏 | 横向溢出 | 控制台错误 | API 错误 | 截图 |
| ---: | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- | ---: | ---: | --- |
| 0 | /dashboard | fnbox | 总览 | ok | 4 | 4 | 0 | 0 | 0 | 0 |  | 否 | 否 | 0 | 0 | screenshots/route-00--dashboard.png |
| 1 | /alerts | fnbox | 总览 | ok | 3 | 3 | 0 | 0 | 0 | 0 |  | 否 | 否 | 1 | 0 | screenshots/route-01--alerts.png |
| 2 | /guide | fnbox | 总览 | ok | 18 | 18 | 0 | 0 | 0 | 0 |  | 否 | 否 | 2 | 0 | screenshots/route-02--guide.png |
| 3 | /docker | fnbox | 运行 | ok | 8 | 8 | 0 | 0 | 0 | 0 |  | 否 | 否 | 10 | 8 | screenshots/route-03--docker.png |
| 4 | /databases | fnbox | 运行 | ok | 2 | 2 | 0 | 0 | 0 | 0 |  | 否 | 否 | 4 | 4 | screenshots/route-04--databases.png |
| 5 | /sites | fnbox | 运行 | ok | 12 | 12 | 0 | 0 | 0 | 0 | 新建网站 | 否 | 否 | 9 | 7 | screenshots/route-05--sites.png |
| 6 | /certs | fnbox | 运行 | ok | 7 | 7 | 0 | 0 | 0 | 0 | 接管现有证书？ | 否 | 否 | 7 | 4 | screenshots/route-06--certs.png |
| 7 | /files | fnbox | 媒体与文件 | ok | 12 | 11 | 1 | 0 | 0 | 0 | 新建文件夹 | 否 | 否 | 1 | 1 | screenshots/route-07--files.png |
| 8 | /medialib | fnbox | 媒体与文件 | ok | 8 | 8 | 0 | 0 | 0 | 0 |  | 否 | 否 | 1 | 0 | screenshots/route-08--medialib.png |
| 9 | /tasks | fnbox | 运行 | ok | 3 | 3 | 0 | 0 | 0 | 0 | 新建计划任务 | 否 | 否 | 1 | 0 | screenshots/route-09--tasks.png |
| 10 | /backups | fnbox | 运行 | ok | 5 | 5 | 0 | 0 | 0 | 0 | 创建配置备份 | 否 | 否 | 1 | 0 | screenshots/route-10--backups.png |
| 11 | /monitor | fnbox | 基础设施 | ok | 3 | 3 | 0 | 0 | 0 | 0 |  | 否 | 否 | 1 | 0 | screenshots/route-11--monitor.png |
| 12 | /logs | fnbox | 基础设施 | ok | 9 | 6 | 3 | 0 | 0 | 0 |  | 否 | 否 | 0 | 0 | screenshots/route-12--logs.png |
| 13 | /audit | fnbox | 安全 | ok | 8 | 5 | 3 | 0 | 0 | 0 |  | 否 | 否 | 1 | 0 | screenshots/route-13--audit.png |
| 14 | /network | fnbox | 基础设施 | ok | 3 | 0 | 3 | 0 | 0 | 0 |  | 否 | 否 | 0 | 0 | screenshots/route-14--network.png |
| 15 | /storage | fnbox | 基础设施 | ok | 2 | 0 | 2 | 0 | 0 | 0 |  | 否 | 否 | 0 | 0 | screenshots/route-15--storage.png |
| 16 | /hardware | fnbox | 系统与设置 | ok | 0 | 0 | 0 | 0 | 0 | 0 |  | 否 | 否 | 0 | 0 | screenshots/route-16--hardware.png |
| 17 | /guard | fnbox | 安全 | ok | 1 | 1 | 0 | 0 | 0 | 0 | 加入防护名单 | 否 | 否 | 1 | 0 | screenshots/route-17--guard.png |
| 18 | /firewall | fnbox | 安全 | ok | 23 | 13 | 5 | 3 | 2 | 0 |  | 否 | 否 | 7 | 6 | screenshots/route-18--firewall.png |
| 19 | /map | fnbox | 基础设施 | ok | 21 | 17 | 2 | 2 | 0 | 0 |  | 否 | 否 | 0 | 0 | screenshots/route-19--map.png |
| 20 | /security | fnbox |  | ok | 18 | 18 | 0 | 0 | 0 | 0 |  | 否 | 否 | 2 | 0 | screenshots/route-20--security.png |
| 21 | /apps | fnbox |  | ok | 8 | 8 | 0 | 0 | 0 | 0 |  | 否 | 否 | 10 | 8 | screenshots/route-21--apps.png |
| 22 | /appstore | fnbox | 应用 | ok | 4 | 4 | 0 | 0 | 0 | 0 | 手动安装 FPK | 否 | 否 | 2 | 2 | screenshots/route-22--appstore.png |
| 23 | /automate | fnbox | AI | ok | 3 | 3 | 0 | 0 | 0 | 0 | 新建计划任务 | 否 | 否 | 1 | 0 | screenshots/route-23--automate.png |
| 24 | /terminal | fnbox | 系统与设置 | ok | 13 | 9 | 3 | 1 | 0 | 0 | 快捷命令 | 否 | 否 | 1 | 0 | screenshots/route-24--terminal.png |
| 25 | /settings | fnbox | 系统与设置 | ok | 35 | 11 | 16 | 6 | 1 | 2 |  | 否 | 否 | 3 | 0 | screenshots/route-25--settings.png |
| 26 | /credentials | fnbox | 系统与设置 | ok | 8 | 4 | 3 | 1 | 0 | 1 |  | 否 | 否 | 0 | 0 | screenshots/route-26--credentials.png |
| 27 | /assistant | fnbox | AI | ok | 13 | 10 | 2 | 0 | 1 | 0 |  | 否 | 否 | 1 | 0 | screenshots/route-27--assistant.png |
| 28 | /insight | fnbox | AI | ok | 0 | 0 | 0 | 0 | 0 | 0 |  | 否 | 否 | 0 | 0 | screenshots/route-28--insight.png |
| 29 | /reports | fnbox | AI | ok | 2 | 1 | 1 | 0 | 0 | 0 |  | 否 | 否 | 1 | 0 | screenshots/route-29--reports.png |
| 30 | /governance | fnbox | AI | ok | 2 | 0 | 2 | 0 | 0 | 0 |  | 否 | 否 | 1 | 0 | screenshots/route-30--governance.png |
| 31 | /openapi | fnbox | 应用 | ok | 2 | 0 | 2 | 0 | 0 | 0 |  | 否 | 否 | 0 | 0 | screenshots/route-31--openapi.png |
| 32 | /native | fnbox | 应用 | ok | 1 | 1 | 0 | 0 | 0 | 0 |  | 否 | 否 | 0 | 0 | screenshots/route-32--native.png |
| 33 | /media | fnbox | 媒体与文件 | ok | 2 | 2 | 0 | 0 | 0 | 0 |  | 否 | 否 | 2 | 0 | screenshots/route-33--media.png |
| 34 | /shares | fnbox | 基础设施 | ok | 1 | 0 | 1 | 0 | 0 | 0 |  | 否 | 否 | 0 | 0 | screenshots/route-34--shares.png |
| 35 | /users | fnbox | 安全 | ok | 2 | 2 | 0 | 0 | 0 | 0 |  | 否 | 否 | 2 | 0 | screenshots/route-35--users.png |
| 36 | /access | fnbox | 安全 | ok | 0 | 0 | 0 | 0 | 0 | 0 |  | 否 | 否 | 0 | 0 | screenshots/route-36--access.png |
| 37 | /sites?tab=sites | fnbox | 服务管理 | ok | 12 | 12 | 0 | 0 | 0 | 0 | 新建网站 | 否 | 否 | 8 | 7 | screenshots/route-37--sites-tab-sites.png |
| 38 | /sites?tab=certs | fnbox | 服务管理 | ok | 13 | 13 | 0 | 0 | 0 | 0 |  | 否 | 否 | 7 | 6 | screenshots/route-38--sites-tab-certs.png |
| 39 | /sites?tab=dns | fnbox | 服务管理 | ok | 8 | 8 | 0 | 0 | 0 | 0 |  | 否 | 否 | 6 | 5 | screenshots/route-39--sites-tab-dns.png |
| 40 | /sites?tab=templates | fnbox | 服务管理 | ok | 9 | 9 | 0 | 0 | 0 | 0 |  | 否 | 否 | 6 | 5 | screenshots/route-40--sites-tab-templates.png |
| 41 | /sites?tab=runtimes | fnbox | 服务管理 | ok | 9 | 9 | 0 | 0 | 0 | 0 |  | 否 | 否 | 6 | 5 | screenshots/route-41--sites-tab-runtimes.png |
| 42 | /sites?tab=logs | fnbox | 服务管理 | ok | 15 | 11 | 1 | 3 | 0 | 0 |  | 否 | 否 | 5 | 4 | screenshots/route-42--sites-tab-logs.png |
| 43 | /docker?tab=overview | fnbox | 运行 | ok | 8 | 8 | 0 | 0 | 0 | 0 |  | 否 | 否 | 10 | 8 | screenshots/route-43--docker-tab-overview.png |
| 44 | /docker?tab=containers | fnbox | 运行 | ok | 15 | 12 | 1 | 2 | 0 | 0 |  | 否 | 否 | 9 | 7 | screenshots/route-44--docker-tab-containers.png |
| 45 | /docker?tab=compose | fnbox | 运行 | ok | 11 | 10 | 1 | 0 | 0 | 0 |  | 否 | 否 | 11 | 8 | screenshots/route-45--docker-tab-compose.png |
| 46 | /docker?tab=images | fnbox | 运行 | ok | 13 | 12 | 1 | 0 | 0 | 0 |  | 否 | 否 | 9 | 8 | screenshots/route-46--docker-tab-images.png |
| 47 | /docker?tab=registry | fnbox | 运行 | ok | 34 | 33 | 1 | 0 | 0 | 0 |  | 否 | 否 | 9 | 7 | screenshots/route-47--docker-tab-registry.png |
| 48 | /docker?tab=networks | fnbox | 运行 | ok | 11 | 10 | 1 | 0 | 0 | 0 |  | 否 | 否 | 11 | 9 | screenshots/route-48--docker-tab-networks.png |
| 49 | /docker?tab=volumes | fnbox | 运行 | ok | 11 | 10 | 1 | 0 | 0 | 0 |  | 否 | 否 | 9 | 8 | screenshots/route-49--docker-tab-volumes.png |

## 3. 复制专项历史记录（前 30 条）

| 路由 | 元素 | 剪贴板一致 | 提示 | 跳过原因 |
| --- | --- | --- | --- | --- |
| /settings | 主题 JSON 复制 | true | 已复制主题 JSON × |  |
| /medialib | 容器配置片段复制 | true | 已复制主题 JSON × \| 配置片段已复制 × |  |
| /files | 文件复制计划入口 |  |  | 本地无可用文件行，环境不具备 |
| /sites?tab=logs | 站点日志复制 |  |  | 本地 QA 实例无站点与容器日志，环境不具备；NAS 真机需补测 |
| /settings | 复制 null null |  | 已复制主题 JSON × |  |

## 4. 密钥/密码输入专项历史记录

| 路由 | 元素 | 小眼睛 | 占位提示 |
| --- | --- | --- | --- |
| /settings |  |  | 留空表示不修改；保存后仅显示掩码 |
| /settings |  |  | 留空表示不修改 |
| /credentials |  |  | 密钥、密码、Token 或私钥内容 |

历史 `secrets` 专项数组长度为 0；当前 1.6.4 产物中未形成独立明文泄露样本，不代表重构分支已通过密钥专项。

## 5. 权限与高危阻断历史记录

### 5.1 权限专项（前 30 条）

| 路由 | 元素 | 预期 | 实际 | 状态 |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

### 5.2 高危写阻断（前 30 条）

| 路由 | 元素 | 风险 | 是否阻断 | 确认词 |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |

## 6. 当前 Vue 源码静态入口（按点击处理数排序）

| 文件 | button | 链接 | @click | input | select | SecretInput | 复制引用 | Modal |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| web/src/pages/SitesPage.vue | 65 | 0 | 65 | 24 | 7 | 1 | 0 | 10 |
| web/src/pages/DockerPage.vue | 41 | 0 | 41 | 6 | 3 | 0 | 0 | 5 |
| web/src/pages/FilesPage.vue | 37 | 2 | 41 | 5 | 0 | 0 | 10 | 5 |
| web/src/pages/CertsPage.vue | 35 | 2 | 35 | 19 | 7 | 1 | 0 | 9 |
| web/src/pages/AppStorePage.vue | 31 | 2 | 33 | 13 | 2 | 0 | 0 | 4 |
| web/src/pages/sites/SiteExtrasTab.vue | 30 | 0 | 30 | 10 | 3 | 0 | 0 | 5 |
| web/src/pages/sites/SiteSettingsPanel.vue | 30 | 0 | 30 | 39 | 6 | 1 | 5 | 1 |
| web/src/pages/backups/ResticBackupPanel.vue | 28 | 0 | 28 | 13 | 5 | 1 | 0 | 7 |
| web/src/components/layout/AppShell.vue | 24 | 0 | 27 | 1 | 1 | 0 | 0 | 0 |
| web/src/pages/MediaLibraryPage.vue | 23 | 1 | 23 | 19 | 2 | 0 | 9 | 1 |
| web/src/pages/TasksPage.vue | 23 | 0 | 23 | 4 | 1 | 0 | 0 | 3 |
| web/src/pages/AlertsPage.vue | 21 | 0 | 21 | 2 | 4 | 0 | 0 | 1 |
| web/src/pages/docker/ComposeTab.vue | 21 | 0 | 21 | 5 | 0 | 0 | 0 | 4 |
| web/src/pages/TerminalPage.vue | 19 | 0 | 20 | 9 | 3 | 3 | 0 | 2 |
| web/src/pages/docker/ImagesTab.vue | 18 | 0 | 18 | 4 | 0 | 0 | 0 | 4 |
| web/src/pages/FirewallPage.vue | 14 | 0 | 14 | 2 | 3 | 0 | 0 | 1 |
| web/src/pages/DatabasesPage.vue | 13 | 0 | 13 | 1 | 0 | 0 | 0 | 1 |
| web/src/pages/GuidePage.vue | 12 | 0 | 14 | 1 | 2 | 0 | 0 | 2 |
| web/src/pages/AiAssistantPanel.vue | 13 | 0 | 12 | 0 | 0 | 0 | 0 | 0 |
| web/src/pages/DynamicPage.vue | 9 | 0 | 11 | 3 | 1 | 0 | 0 | 1 |
| web/src/pages/docker/NetworksTab.vue | 10 | 0 | 10 | 2 | 2 | 0 | 0 | 3 |
| web/src/pages/docker/OverviewTab.vue | 10 | 0 | 10 | 0 | 0 | 0 | 0 | 0 |
| web/src/pages/firewall/AccessCityAggregation.vue | 10 | 0 | 10 | 0 | 1 | 0 | 0 | 0 |
| web/src/pages/docker/VolumesTab.vue | 8 | 0 | 8 | 3 | 0 | 0 | 0 | 2 |
| web/src/components/OfflineAccessMap.vue | 6 | 0 | 8 | 0 | 0 | 0 | 0 | 0 |
| web/src/pages/CredentialsPage.vue | 7 | 0 | 7 | 2 | 1 | 1 | 2 | 0 |
| web/src/pages/LogsPage.vue | 6 | 0 | 8 | 3 | 0 | 0 | 0 | 1 |
| web/src/pages/GuardPage.vue | 6 | 0 | 6 | 3 | 1 | 0 | 0 | 1 |
| web/src/pages/SettingsPage.vue | 6 | 1 | 6 | 14 | 6 | 2 | 5 | 0 |
| web/src/pages/firewall/FnosFirewallTab.vue | 6 | 0 | 6 | 8 | 5 | 0 | 0 | 1 |
| web/src/pages/firewall/IpBlockerTab.vue | 6 | 0 | 6 | 9 | 2 | 0 | 0 | 0 |
| web/src/pages/firewall/IpdbManager.vue | 6 | 0 | 6 | 5 | 1 | 0 | 0 | 0 |
| web/src/pages/sites/SiteDnsTab.vue | 6 | 0 | 6 | 4 | 0 | 1 | 0 | 1 |
| web/src/pages/sites/SiteLogsTab.vue | 6 | 0 | 6 | 1 | 4 | 0 | 5 | 0 |
| web/src/pages/docker/ComposeEditorModal.vue | 4 | 0 | 4 | 0 | 0 | 0 | 0 | 1 |
| web/src/pages/docker/RegistryTab.vue | 3 | 0 | 3 | 1 | 0 | 0 | 0 | 0 |
| web/src/pages/MonitorPage.vue | 2 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| web/src/pages/docker/ContainerCommandModal.vue | 2 | 0 | 2 | 0 | 1 | 0 | 0 | 1 |
| web/src/pages/docker/ContainerExecModal.vue | 2 | 0 | 2 | 0 | 1 | 0 | 0 | 1 |
| web/src/pages/firewall/AccessMapTab.vue | 2 | 0 | 2 | 2 | 2 | 0 | 0 | 0 |

## 7. 后续补全要求

1. P1-04：把每个路由的按钮/API 映射到普通用户、管理员、CSRF、能力层和审计要求。
2. P1-05：把复制、小眼睛、高危确认、原生动作和终端 exec 映射到审计点。
3. 重构分支重跑 Playwright：覆盖 50 路由、199 交互基线，并补充弹窗/抽屉、移动端、复制失败、密钥超时和权限拒绝。
4. NAS 真机只读巡查需用户批准；高危操作只验证到确认弹窗并取消。
5. 历史截图和 JSON 只作为回归基线；当前分支结果必须重新生成，不能把历史 PASS 标成当前 PASS。
