# fnbox 1.4.0 联动媒体库第一期本地实现验收

日期：2026-12-12  
范围：本地代码实现、构建、单元/契约/集成测试与 UI 静态体检  
状态：**本地实现完成，未连接 NAS，未执行真机 Docker、`/vol` 写操作或媒体服务器扫描**

## 1. 本期目标

用户确认第一期采用“全链路编排闭环”，但本轮先在本地实现与测试，不连接 NAS。目标是把媒体容器、挂载、端口、宿主目录、硬件转码、媒体服务器状态、配置保存、Compose 预览、目录创建、硬链接/复制整理、Compose 启动和媒体服务器扫描串成可审计的计划链路。

## 2. 已交付能力

### 2.1 前端页面

- 新增 `/medialib` 显式路由与 `web/src/pages/MediaLibraryPage.vue`。
- 侧边栏取消隐藏 `medialib`，保留旧 `media` 动态占位页隐藏，避免重复入口。
- 页面包含五个视图：
  1. **联动总览**：媒体容器、运行状态、目录挂载、媒体服务器、检查项和统计卡片。
  2. **目录与硬链接**：下载/媒体库/临时目录、PUID/PGID、时区、工作流开关、只读扫描、硬链接/复制计划。
  3. **媒体服务**：Jellyfin、Emby、Plex、qBittorrent、Transmission、MoviePilot、Sonarr、Radarr、Prowlarr、Navidrome、Audiobookshelf 配置。
  4. **Compose 编排**：服务选择、项目/目录、重启策略、YAML 预览、写入计划和启动计划。
  5. **操作记录**：媒体编排计划列表、风险等级、状态和待执行计划入口。
- 所有写操作均通过统一 Modal 展示影响、回滚说明、计划 diff 和确认词输入。

### 2.2 后端 API

新增 `/api/v1/media-library/` 路由块，全部要求管理员，非 GET 请求校验 CSRF：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/status` | 媒体库只读快照 |
| GET | `/config` | 读取公开配置，不返回 API Key 密文 |
| PUT | `/config` | 保存媒体库配置，API Key 加密落盘 |
| POST | `/scan` | 有界只读扫描媒体目录 |
| POST | `/compose/preview` | 生成并校验 Compose YAML，不写文件 |
| GET | `/plans` | 列出媒体编排计划 |
| POST | `/plans` | 创建预览/执行计划 |
| POST | `/plans/{id}/apply` | 校验版本、确认词并执行计划 |

### 2.3 安全与执行边界

- 媒体目录默认只接受 `/volN` 飞牛存储卷绝对路径，拒绝 `/etc`、相对路径和系统敏感目录。
- 媒体服务 API Key 使用 AES-256-GCM 加密保存；GET 配置只返回 `hasApiKey` 与掩码。
- 目录创建、Compose 写入、媒体服务器扫描为黄色动作，执行确认词为 `YES`。
- 硬链接/复制整理、Compose 启动为红色动作，执行确认词为 `APPLY`。
- 计划 15 分钟过期，执行必须携带 `resourceVersion`，防止旧预览被重复提交。
- 硬链接/复制不覆盖已存在目标，不删除源文件；同 inode 或目标已存在时跳过并记录。
- Compose 写入前备份旧 `docker-compose.yml` 到 fnbox 数据目录；Compose 启动复用既有 `upgradeComposeProject` 链路。
- 执行结果写入审计与变更账本；失败计划标记为 `failed` 并保留错误信息。
- 不做 root/宿主级操作，不修改宿主 iptables、nginx、cron、systemd，不请求提权，不安装系统包。

### 2.4 媒体服务器扫描边界

- Jellyfin/Emby：调用 `/Library/Refresh`。
- Plex：调用 `/library/sections/all/refresh`。
- qBittorrent、Transmission、MoviePilot、Sonarr、Radarr、Prowlarr、Navidrome、Audiobookshelf 本期只做配置保存与只读连通性探测；这些服务可能需要账号、Cookie、API Token 或专用认证流程，未伪造扫描能力。

## 3. 测试与验证

### 3.1 自动化测试

- `npm run build`：TypeScript 后端类型检查、服务端 bundle、Vue/Vite 前端构建均通过。
- `node scripts/ui-audit.mjs`：UI 基础体检 100/100，FAIL 0、WARN 0。
- `npm test`：完整构建、UI 体检、契约测试、集成测试和单元测试全部通过。
- 新增媒体库单元测试 7 个：
  - `/vol` 路径与系统目录拒绝；
  - API Key 加密与公开视图脱敏；
  - 只读媒体扫描；
  - Compose 预览不写文件；
  - 目录计划 `YES` 确认与读回；
  - 硬链接计划 `APPLY` 确认、同 inode 与源文件保留；
  - 已存在目标跳过且不覆盖。
- 新增媒体库 HTTP 集成测试 1 个：
  - 状态/配置读取；
  - 配置保存与密钥不回显；
  - 扫描与 Compose 预览；
  - 目录计划错误确认词拒绝、`YES` 执行和目录读回；
  - 复制计划错误确认词拒绝、`APPLY` 执行和文件内容读回；
  - 缺失 CSRF 写请求返回 403。
- 契约测试新增媒体库 OpenAPI、服务端路由、前端页面、API 函数、显式路由和侧边栏取消隐藏断言。

### 3.2 OpenAPI 与文档

- `openapi.json` 新增媒体库 6 个路径键、8 个操作和 4 个核心 schema。
- `CHANGELOG.md`、`README.md`、`PRIVACY.md`、`manifest`、`package.json`、`package-lock.json`、`src/config.ts` 已同步到 1.4.0。
- 本验收文档记录本地实现范围、测试结果和真机验收前置条件。

## 4. 本地验证命令

```bash
cd /home/user/Doubao/chats/90371666548994/fnbox-v2
npm run build
node scripts/ui-audit.mjs
node --test tests/unit/media-library.test.mjs
node tests/contract.test.mjs
node tests/integration.test.mjs
npm test
```

## 5. 未完成与真机验收限制

本轮按用户选择未连接 NAS，因此以下事项不能表述为已在生产环境验证：

1. 未在 NAS 真实 Docker Socket 上读取媒体容器、挂载、端口和硬件转码设备。
2. 未在真实 `/vol1` 媒体目录执行创建目录、硬链接、复制或扫描。
3. 未写入或启动真实媒体 Compose 项目，未验证 `docker compose` CLI 或飞牛原生 Compose 桥。
4. 未连接真实 Jellyfin/Emby/Plex 服务触发库刷新。
5. 未进行 NAS 浏览器端到端点击、移动端视口和真实媒体库截图验收。
6. 未构建 1.4.0 FPK，未部署到 NAS，未 push 到 GitHub。

## 6. 后续 NAS 验收建议

获得明确授权后，建议按以下顺序执行，每一步都保留截图、API 读回和审计记录：

1. 构建 x86/arm FPK 并在 NAS 测试环境安装 1.4.0。
2. 打开 `/medialib`，验证无 Docker、无媒体目录和无媒体服务时的降级空态。
3. 配置只读下载/媒体库目录，先执行扫描，不执行写操作。
4. 生成 Compose 预览，核对端口、卷映射、`latest` 标签和缺失目录警告。
5. 先执行 `media.directories.ensure` 的 `YES` 计划并读回目录。
6. 在测试目录中验证硬链接同卷路径；跨卷时验证复制兜底和目标不覆盖。
7. 写入测试 Compose 备份后，再由用户明确授权执行 `media.compose.up`。
8. 对测试 Jellyfin/Emby/Plex 实例执行库刷新并读回服务状态。
9. 验证审计、变更账本、计划过期、乐观锁、CSRF 和管理员权限。
10. 完成移动端 390px 视口、Modal、Toast、确认词输入和自动刷新验收。

## 7. 结论

联动媒体库第一期的本地代码、前端页面、API 契约、安全计划链路、单元/集成/契约测试、UI 体检和版本文档已完成；完整 `npm test` 全绿。当前结论仅限本地实现与测试，NAS 真机写操作和媒体服务联动仍需单独授权后验收。
