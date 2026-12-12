# fnbox 1.5.0 MoviePilot 容器配置引导本地验收

## 1. 验收结论

1.5.0 在“联动媒体库”中新增“容器配置引导”视图，覆盖 MoviePilot V3、Emby、qBittorrent、Jackett、FlareSolverr、SubFinderPro 六个容器。页面按官方文档、官方镜像说明或 NAS 容器内项目 README 整理端口、挂载、环境变量、首次初始化、MoviePilot 联动映射、验证步骤和数据安全边界。

本次验收为本地代码、接口、前端构建、自动化测试和浏览器渲染验收；未连接 NAS 执行容器启停、Compose 写入、媒体文件移动、字幕清理或任何破坏性操作。

## 2. 交付内容

- 新增 `src/domain/media-stack-guides.ts`：六容器结构化引导数据与查询函数。
- 新增 `GET /api/v1/media-library/stack-guides`：管理员只读接口。
- 前端 `MediaLibraryPage.vue` 新增“容器配置引导”Tab、容器切换、明文字段表、分步配置、代码片段复制、MoviePilot 映射和验证清单。
- `web/src/api/media-library.ts` 新增引导类型与 `fetchMediaStackGuides`。
- `openapi.json` 新增 `MediaStackGuide`、`MediaStackGuidesResponse` schema 和只读路径。
- 新增单元测试 `tests/unit/media-stack-guides.test.mjs`，扩展集成测试与契约测试。
- 新增 `docs/guide-moviepilot-stack-containers-1.5.0.md` 明文配置说明文档。
- 更新 `CHANGELOG.md`、`README.md`、`manifest`、`package.json`、`package-lock.json`、`src/config.ts` 与 OpenAPI 版本号至 1.5.0。

## 3. 自动化验证

### 3.1 类型检查与构建

- `npm run typecheck`：通过。
- `npm run build`：通过，服务端与前端均构建成功。

### 3.2 完整测试

执行命令：

```bash
npm test
```

结果：

- UI 基础体检：`100 / 100`，`FAIL: 0`，`WARN: 0`。
- Node 测试：`127 / 127` 通过，`fail 0`。
- 测试日志：`docs/assets/media-stack-guides-1.5.0-test.log`。

新增测试覆盖：

- 六个容器 ID 与顺序完整。
- 每个容器均包含来源、端口、前置条件、字段、步骤、MP 映射、验证和安全说明。
- MoviePilot 引导包含 qBittorrent、Emby、Jackett、FlareSolverr、SubFinderPro 五条联动地址。
- SubFinderPro 明确标注未检索到公开官方文档，并保留项目来源。
- 引导数据不包含私钥块、真实密码哈希或 `sk-` 形式密钥。

### 3.3 本地只读接口

本地启动 1.5.0 服务后请求：

```bash
curl -fsS http://127.0.0.1:18822/api/v1/media-library/stack-guides
```

返回六个容器 ID：

```text
moviepilot, emby, qbittorrent, jackett, flaresolverr, subfinder-pro
```

结构化数据规模：50 个配置字段、33 个分步配置片段。

## 4. 浏览器验收

本地前端地址：

```text
http://127.0.0.1:18822/#/medialib
```

验收路径：

1. 打开“联动媒体库”。
2. 点击“容器配置引导”。
3. 默认显示 MoviePilot V3 引导，官方文档链接、镜像、网络、端口、NAS 只读盘点、前置条件和安全边界正常渲染。
4. 切换到 SubFinderPro，页面显示项目来源说明、19040 端口、媒体目录、字幕源字段、初始化步骤和安全提示。
5. 页面未出现空白、控制台阻断、布局溢出或不可读代码块。

截图证据：

- `docs/assets/media-stack-guides-1.5.0-moviepilot.png`
- `docs/assets/media-stack-guides-1.5.0-subfinder.png`

## 5. FPK 构建

执行命令：

```bash
node scripts/build-fpk.mjs --platform both
```

| 架构 | 文件 | 大小 | SHA256 |
| --- | --- | --- | --- |
| x86_64 | `dist/fnbox_1.5.0_x86.fpk` | 7.8 MB | `1202e0ef4e97192c34f2bf411d3160ff5b92bc3ae0c1424c77412adb2cf86107` |
| arm64 | `dist/fnbox_1.5.0_arm.fpk` | 7.6 MB | `265d4873b743b9407d93e1a3598ac14c5ff3d2b6ba75ced19faa9a95d47418ab` |

FPK 仅在本地构建，未部署到 NAS，也未 push 到 GitHub。

## 6. 数据安全边界

- 本功能是静态配置引导，不读取、导出或提交 NAS 上的真实 `app.env`、`user.db`、`settings.json`、qBittorrent 配置或字幕 Provider Token。
- 页面中的密码、API Key、Token、Cookie 均为占位说明；真实凭据仍通过各服务控制台或 fnbox 加密配置录入。
- fnbox 既有媒体 API Key 仍使用 AES-256-GCM 加密保存，普通 GET 只返回掩码，管理员小眼睛查看需鉴权、CSRF 并写审计。
- 本次未执行任何容器启停、Compose 写入、媒体文件移动、字幕删除、数据库修改或 NAS 部署。

## 7. 尚未覆盖的真机事项

- 未在 NAS 上安装 1.5.0 FPK。
- 未在真机上按引导完成六个容器的首次初始化和联动测试。
- 未验证 SubFinderPro 实际镜像版本的健康检查路径与 `/api/status` 字段。
- 未执行 MoviePilot 栈的自动巡检、容器状态采集、Compose 编排或联动动作；这些属于 1.5.0 后续只读巡检与写操作闭环。
- 未获得 push 授权，因此未提交远端或更新 GitHub Release。
