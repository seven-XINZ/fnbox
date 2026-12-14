# FnBox 巡检静态清单

生成时间：2026-12-14T10:55:38.151Z

- 前端路由：38
- 导航 AI 项：5
- 服务管理父级：4
- 动态页面：10
- 后端 API 路由：163
- 含交互元素的 Vue 组件：43

## 前端路由
| 路径 | 名称 | 标题 | 分组 | 组件 | 重定向 |
| --- | --- | --- | --- | --- | --- |
| / |  |  |  |  | /dashboard |
| /dashboard | dashboard | 仪表盘 | 总览 | ../pages/DashboardPage.vue |  |
| /alerts | alerts | 告警中心 | 总览 | ../pages/AlertsPage.vue |  |
| /guide | guide | 体检与闭环 | 总览 | ../pages/GuidePage.vue |  |
| /docker | docker | Docker | 运行 | ../pages/DockerPage.vue |  |
| /databases | databases | 数据库管理 | 运行 | ../pages/DatabasesPage.vue |  |
| /sites | sites | 站点管理 | 运行 | ../pages/SitesPage.vue |  |
| /certs | certs | 证书 | 运行 | ../pages/CertsPage.vue |  |
| /files | files | 文件管理 | 媒体与文件 | ../pages/FilesPage.vue |  |
| /medialib | medialib | 媒体库 | 媒体与文件 | ../pages/MediaLibraryPage.vue |  |
| /tasks | tasks | 计划任务 | 运行 | ../pages/TasksPage.vue |  |
| /backups | backups | 备份同步 | 运行 | ../pages/TasksPage.vue |  |
| /monitor | monitor | 系统监控 | 基础设施 | ../pages/MonitorPage.vue |  |
| /logs | logs | 日志 | 基础设施 | ../pages/LogsPage.vue |  |
| /audit | audit | 审计 | 安全 | ../pages/LogsPage.vue |  |
| /network | network | 网络 | 基础设施 | ../pages/DynamicPage.vue |  |
| /storage | storage | 存储与硬盘 | 基础设施 | ../pages/DynamicPage.vue |  |
| /hardware | hardware | 系统与硬件 | 系统与设置 | ../pages/DynamicPage.vue |  |
| /guard | guard | 防护名单 | 安全 | ../pages/GuardPage.vue |  |
| /firewall | firewall | 宿主防火墙 | 安全 | ../pages/FirewallPage.vue |  |
| /map | map | IP 访问地图 | 基础设施 | ../pages/firewall/AccessMapTab.vue |  |
| /security | security |  |  |  | /guide |
| /apps | apps |  |  |  | /docker |
| /appstore | appstore | 飞牛应用商店 | 应用 | ../pages/AppStorePage.vue |  |
| /automate | automate | 自动化编排 | AI | ../pages/TasksPage.vue |  |
| /terminal | terminal | 终端 | 系统与设置 | ../pages/TerminalPage.vue |  |
| /settings | settings | 外观与主题 | 系统与设置 | ../pages/SettingsPage.vue |  |
| /credentials | credentials | 凭据中心 | 系统与设置 | ../pages/CredentialsPage.vue |  |
| /assistant | assistant | 对话助手 | AI | ../pages/DynamicPage.vue |  |
| /insight | insight | 诊断与洞察 | AI | ../pages/DynamicPage.vue |  |
| /reports | reports | 报告中心 | AI | ../pages/DynamicPage.vue |  |
| /governance | governance | AI 治理 | AI | ../pages/DynamicPage.vue |  |
| /openapi | openapi | 开放能力 | 应用 | ../pages/DynamicPage.vue |  |
| /native | native | 原生能力 | 应用 | ../pages/DynamicPage.vue |  |
| /media | media | 媒体中心 | 媒体与文件 | ../pages/DynamicPage.vue |  |
| /shares | shares | 共享与协议 | 基础设施 | ../pages/DynamicPage.vue |  |
| /users | users | 用户与权限 | 安全 | ../pages/DynamicPage.vue |  |
| /access | access | 接入与令牌 | 安全 | ../pages/DynamicPage.vue |  |

## 服务管理三级导航
### 网站（/sites）
- 站点 → /sites?tab=sites
- 证书 → /sites?tab=certs
- ACME / DNS → /sites?tab=dns
- 模板 → /sites?tab=templates
- 运行环境 → /sites?tab=runtimes
- 网站日志 → /sites?tab=logs
### Docker（/docker）
- 概览 → /docker?tab=overview
- 容器 → /docker?tab=containers
- 编排 → /docker?tab=compose
- 镜像 → /docker?tab=images
- 仓库 → /docker?tab=registry
- 网络 → /docker?tab=networks
- 存储卷 → /docker?tab=volumes
### 数据库（/databases）
### 终端（/terminal）

## 敏感输入与复制入口
### web/src/components/layout/CommandPalette.vue
- 明文/查看相关命中：1
### web/src/pages/AppStorePage.vue
- password 输入：输入 fnbox 高危动作口令；v-model=installPassword
### web/src/pages/CertsPage.vue
- password 输入：无占位；v-model=dnsSecret
### web/src/pages/CredentialsPage.vue
- password 输入：密钥、密码、Token 或私钥内容；v-model=form.secret
- 明文/查看相关命中：22
### web/src/pages/MediaLibraryPage.vue
- 复制：code
- 明文/查看相关命中：16
### web/src/pages/SettingsPage.vue
- 复制：theme.exportJson(
### web/src/pages/SitesPage.vue
- password 输入：设置 1-128 位密码；v-model=accessPassword
### web/src/pages/TerminalPage.vue
- password 输入：editingId ? ；v-model=form.sudoPassword
- password 输入：editingId ? ；v-model=form.password
- password 输入：私钥有口令时填写；留空表示不修改；v-model=form.passphrase
- 明文/查看相关命中：6
### web/src/pages/backups/ResticBackupPanel.vue
- password 输入：至少 8 位；v-model=repoForm.password
### web/src/pages/sites/SiteDnsTab.vue
- password 输入：编辑时需重新填写；v-model=accessKeySecret
### web/src/pages/sites/SiteLogsTab.vue
- 复制：diagnosisPrompt.value
### web/src/pages/sites/SiteSettingsPanel.vue
- password 输入：设置 1-128 位密码；v-model=accessPassword
- 复制：log.content || ''