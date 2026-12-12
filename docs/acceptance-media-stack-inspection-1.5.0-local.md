# fnbox 1.5.0 MoviePilot 联动栈只读巡检本地验收

## 1. 验收结论

1.5.0 在“联动媒体库”中新增“联动巡检”视图和 `GET /api/v1/media-library/stack-inspection` 管理员只读接口。功能覆盖 MoviePilot V3、Emby、qBittorrent、Jackett、FlareSolverr、SubFinderPro 六个容器，输出容器匹配、运行状态、端口、挂载、五条联动链路、媒体根一致性、巡检发现和安全边界。

本次验收为本地代码、类型、自动化测试、OpenAPI 契约、前端构建和浏览器渲染验收；未连接 NAS 执行容器启停、Compose 写入、媒体文件移动、字幕清理、数据库修改或 FPK 部署。

## 2. 实现范围

- 新增 `src/domain/media-stack-inspection.ts`：Docker 只读列表解析、六容器匹配、挂载/端口检查、本机 TCP/HTTP GET 探测、五条链路状态和媒体根一致性检查。
- `src/server.ts` 新增管理员只读路由 `GET /api/v1/media-library/stack-inspection`。
- `web/src/api/media-library.ts` 新增巡检类型与 `fetchMediaStackInspection()`。
- `MediaLibraryPage.vue` 新增“联动巡检”Tab、统计卡片、链路状态表、巡检发现、容器与挂载明细和安全边界。
- `openapi.json` 新增 `MediaStackInspection`、`MediaStackInspectionContainer`、`MediaStackInspectionLink`、`MediaStackInspectionSummary`、`MediaStackInspectionFinding` schema 和只读路径。
- 新增 `tests/unit/media-stack-inspection.test.mjs`，扩展集成测试与契约测试。
- 更新 `CHANGELOG.md`、`README.md`、`manifest`。

## 3. 只读与数据安全边界

巡检只使用以下只读输入：

1. Docker API `GET /containers/json?all=1`，不调用 start/stop/restart、exec、archive 写入、镜像拉取或容器创建/删除接口。
2. 对本机候选地址执行 TCP 连接探测；对少量已知只读 HTTP 路径执行 GET，例如 Emby `/System/Info/Public`、qBittorrent `/api/v2/app/version`、Jackett `/UI/Dashboard`、SubFinderPro `/docs`。
3. Docker 列表中的名称、镜像、状态、端口和挂载元数据。

巡检不读取或返回：

- 容器环境变量；
- MoviePilot `app.env`、`user.db`、日志或插件数据；
- SubFinderPro `settings.json`、字幕数据库或 Provider Token；
- qBittorrent `qBittorrent.conf`、Jackett `ServerConfig.json` 或任何密码、API Key、Cookie。

端口可达只证明网络层可连接，不代表 MoviePilot 内已经填写正确地址、API Key、路径前缀或完成插件配置。

## 4. 自动化验证

执行命令：

```bash
npm test
```

结果：

- TypeScript 类型检查：通过。
- 前端/服务端构建：通过。
- UI 基础体检：`100 / 100`，`FAIL: 0`，`WARN: 0`。
- Node 测试：`131 / 131` 通过，`fail 0`。
- 测试日志：`docs/assets/media-stack-inspection-1.5.0-test.log`。

新增单元测试覆盖：

- Docker Socket 不可用时返回六个缺失容器、五条未知链路和只读边界。
- 健康夹具匹配六容器、五条链路全部可达且无异常发现。
- 容器缺失、停止、端口不可达时生成对应巡检发现。
- MoviePilot 与 Emby 的 `/media` 源目录不一致时生成媒体根一致性警告。

集成测试覆盖 `GET /api/v1/media-library/stack-inspection` 返回 200、`readOnly=true`、六个容器、五条链路、发现数组、边界数组和摘要对象。

## 5. 本地接口与浏览器验收

本地启动 1.5.0 服务后请求：

```bash
curl -fsS http://127.0.0.1:18823/api/v1/media-library/stack-inspection
```

云主机本地没有 `/var/run/docker.sock`，接口按预期降级：

```text
docker False containers 6 links 5
summary: matched=0 running=0 missing=6 reachableEndpoints=0
```

浏览器验收路径：

1. 打开 `http://127.0.0.1:18823/#/medialib`。
2. 点击“联动巡检”。
3. 页面显示六张统计卡、Docker Socket 降级提示、五条联动链路表、巡检发现、容器与挂载区域和安全边界。
4. 本地无 Docker Socket 时，链路状态显示“未知”，发现区显示 Docker 不可用和六个容器缺失，没有白屏或未捕获异常。

截图证据：

- `docs/assets/media-stack-inspection-1.5.0-local.png`

## 6. FPK 构建

巡检功能加入后重新构建 1.5.0 双架构 FPK：

| 架构 | 文件 | 大小 | SHA256 |
| --- | --- | --- | --- |
| x86_64 | `dist/fnbox_1.5.0_x86.fpk` | 7.71 MB / 8,086,063 bytes | `1615c2c40609569b7c94acb20c7d9aa917e72fe2be4332c4e46e4ea50e0c7b58` |
| arm64 | `dist/fnbox_1.5.0_arm.fpk` | 7.57 MB / 7,936,981 bytes | `d97c6b2fe929f99fed92fad9f3dd9e2db4e0c10993517a679a18516cadc466a8` |

FPK 仅在本地构建，未部署到 NAS，也未 push 到 GitHub。

## 7. 尚未覆盖的真机事项

- 未在 NAS 上安装 1.5.0 FPK。
- 未在 NAS 真机读取 Docker Socket；fnbox 用户已属于 docker 组，预期可只读访问，但仍需部署后验证。
- 未验证 NAS 上 host 网络、bridge 绑定 LAN IP、Emby 8920 HTTPS 和 SubFinderPro 实际健康路径。
- 未执行容器启停、Compose 写入、媒体文件整理、字幕清理、备份恢复或任何写操作。
- 未获得 push 授权，因此未提交远端或更新 GitHub Release。
