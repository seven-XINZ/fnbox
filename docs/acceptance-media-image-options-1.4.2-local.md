# fnbox 1.4.2 媒体镜像第三方可选目录本地验收

## 结论

1.4.2 在联动媒体库的“媒体服务”表格中为 11 类服务增加镜像候选目录。镜像输入框继续保留自由文本能力，管理员可从官方、LinuxServer 或社区候选中选择，也可手动填写可信镜像。

本次仅完成本地实现、自动化测试、浏览器 UI 验收和双架构 FPK 构建；未连接 NAS，未拉取镜像，未启动容器，未执行任何 `/vol` 写操作。

## 变更范围

- 后端 `src/domain/media-library.ts`
  - 新增 `MediaImageOption` 与 `MediaServiceCatalogItem` 类型。
  - `SERVICE_CATALOG` 为 11 类服务补充 `imageOptions`。
  - `GET /api/v1/media-library/config` 与状态快照返回 `catalog`。
  - 保存配置时通过 `normalizeImageRef` 校验镜像引用，拒绝空白、控制字符、空格、`//`、`..` 和非法字符。
- 前端 `web/src/pages/MediaLibraryPage.vue`
  - 镜像列改为带 `datalist` 的输入框。
  - 候选项展示来源、推荐标记和注意事项。
  - 保留手动输入自定义镜像的能力。
- 前端 API `web/src/api/media-library.ts`
  - 新增 `MediaImageOption`、`MediaServiceCatalogItem` 类型和 `catalog` 字段。
- 契约 `openapi.json`
  - 新增 `MediaImageOption`、`MediaServiceCatalogItem` schema。
  - `MediaLibraryConfig` 增加 `catalog` 字段。
- 测试
  - 单元测试覆盖目录结构、默认镜像一致性、Jellyfin 官方/LinuxServer 候选、Sonarr hotio 候选和非法镜像拒绝。
  - HTTP 集成测试覆盖配置接口返回 `catalog`。
  - 契约测试覆盖 OpenAPI schema、前端 `datalist`、`imageOptions`、`imageSourceLabel` 和 API 类型。

## 镜像候选目录

| 服务 | 默认镜像 | 可选镜像 |
| --- | --- | --- |
| Jellyfin | `jellyfin/jellyfin:latest` | `jellyfin/jellyfin:latest`；`lscr.io/linuxserver/jellyfin:latest` |
| Emby | `emby/embyserver:latest` | `emby/embyserver:latest`；`lscr.io/linuxserver/emby:latest` |
| Plex | `plexinc/pms-docker:latest` | `plexinc/pms-docker:latest`；`lscr.io/linuxserver/plex:latest` |
| qBittorrent | `linuxserver/qbittorrent:latest` | `linuxserver/qbittorrent:latest`；`qbittorrentofficial/qbittorrent-nox:latest` |
| Transmission | `linuxserver/transmission:latest` | `linuxserver/transmission:latest` |
| MoviePilot | `jxxghp/moviepilot-v3:latest` | `jxxghp/moviepilot-v3:latest`；`jxxghp/moviepilot:latest` |
| Sonarr | `linuxserver/sonarr:latest` | `linuxserver/sonarr:latest`；`ghcr.io/hotio/sonarr:release` |
| Radarr | `linuxserver/radarr:latest` | `linuxserver/radarr:latest`；`ghcr.io/hotio/radarr:release` |
| Prowlarr | `linuxserver/prowlarr:latest` | `linuxserver/prowlarr:latest`；`ghcr.io/hotio/prowlarr:release` |
| Navidrome | `deluan/navidrome:latest` | `deluan/navidrome:latest` |
| Audiobookshelf | `advplyr/audiobookshelf:latest` | `advplyr/audiobookshelf:latest` |

Sonarr、Radarr、Prowlarr 上游官方文档明确说明不提供官方 Docker 镜像，因此目录中没有把 `ghcr.io/sonarr/sonarr`、`ghcr.io/radarr/radarr`、`ghcr.io/prowlarr/prowlarr` 标记为官方镜像；对应第三方候选使用 LinuxServer 与 hotio。

## 本地验证

### 自动化测试

完整命令：

```bash
npm test
```

结果：

- UI 基础体检：100 / 100，FAIL 0，WARN 0。
- Node 测试：123 / 123 通过，0 失败。
- 测试日志：`docs/assets/media-image-options-1.4.2-test.log`。

### 浏览器验收

本地服务使用：

```bash
FNBOX_DEV_IDENTITY=1 \
FNBOX_ACCESS_MODE=port \
TRIM_SERVICE_PORT=18821 \
TRIM_APPDEST=/home/user/Doubao/chats/90371666548994/fnbox-v2 \
TRIM_PKGVAR=/tmp/fnbox-142-var \
TRIM_PKGETC=/tmp/fnbox-142-etc \
FNBOX_PUBLIC_DIR=/home/user/Doubao/chats/90371666548994/fnbox-v2/app/server/public \
FNBOX_MEDIA_ALLOWED_ROOTS=/tmp/fnbox-142-var \
node app/server/dist/index.js
```

浏览器打开：

```text
http://127.0.0.1:18821/app/fnbox/#/medialib
```

进入“媒体服务”视图后确认：

- 页面版本显示 `v1.4.2`。
- 11 个服务行均显示镜像输入框。
- Jellyfin 默认值为 `jellyfin/jellyfin:latest`。
- 镜像输入框带有原生下拉箭头和 `datalist` 候选。
- 手动输入 `linuxserver` 时输入框可正常编辑，未点击保存；刷新页面后未保存输入被丢弃。

截图：

- `docs/assets/media-image-options-1.4.2-browser.png`
- `docs/assets/media-image-options-1.4.2-datalist.png`

### API 读回

最终本地服务 `GET /app/fnbox/api/v1/media-library/config` 读回：

```text
catalog 11
sonarr linuxserver:linuxserver/sonarr:latest | community:ghcr.io/hotio/sonarr:release
radarr linuxserver:linuxserver/radarr:latest | community:ghcr.io/hotio/radarr:release
prowlarr linuxserver:linuxserver/prowlarr:latest | community:ghcr.io/hotio/prowlarr:release
```

## FPK 构建

构建命令：

```bash
npm run fpk
```

构建日志：`docs/assets/fpk-build-1.4.2.log`。

| 架构 | 文件 | 大小 | SHA256 |
| --- | --- | --- | --- |
| x86_64 | `dist/fnbox_1.4.2_x86.fpk` | 7.7 MB | `918815de5f430adf0baeff35038ed8dd7305b7e1694ad5e4afe04111e45aaf9e` |
| arm64 | `dist/fnbox_1.4.2_arm.fpk` | 7.5 MB | `107a22a90326ad7a496f5f341738e866e6a38e42abf269c85f870a16e9471861` |

## 边界与后续

- 候选目录只负责配置选择和格式校验，不代表 fnbox 已验证镜像可在当前 NAS 架构上运行。
- 第三方镜像的标签、架构、挂载路径、PUID/PGID、权限和升级策略需管理员在实际部署前确认。
- 本次未部署 NAS，未执行真实 Docker Compose 启动、镜像拉取、媒体服务器刷新或小米音响联动。
- 1.4.2 尚未提交 Git，尚未 push；NAS 真机部署需另行授权。
