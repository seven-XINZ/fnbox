# fnbox 1.4.1 媒体 API Key 小眼睛查看本地验收

日期：2026-12-12
范围：媒体服务 API Key 默认掩码、管理员点击小眼睛临时查看、审计、前端回显与路由修复
状态：**本地实现、自动化测试、本地浏览器点击验收和双架构 FPK 构建完成；未连接 NAS，未执行真机媒体服务写操作**

## 1. 本期目标

用户要求媒体服务个人配置在前端默认不明文展示，输入框旁提供小眼睛；管理员点击后可临时查看已保存的 API Key。实现保持“默认掩码 + 管理员鉴权 + CSRF + 审计”的安全边界，不把普通配置 GET 改成默认返回明文。

## 2. 已交付能力

### 2.1 后端

- 新增 `POST /api/v1/media-library/config/reveal`。
- 请求体：`{ "kind": "jellyfin" }`。
- 响应：`{ "kind": "jellyfin", "apiKey": "<解密后的明文>" }`。
- 接口位于媒体库管理员路由块内，要求管理员 Session 与 `x-fnbox-csrf`。
- 后端复用 AES-256-GCM 密文存储，仅在 reveal 时解密。
- 每次成功查看写入审计：
  - action：`media-library.api-key.reveal`
  - target：服务类型，例如 `jellyfin`
  - detail：`{ "service": "jellyfin", "revealed": true }`
- 未知服务类型返回参数错误，不返回任何密钥。

### 2.2 前端

- `web/src/api/media-library.ts` 新增 `revealMediaApiKey(kind)`。
- `MediaLibraryPage.vue` 的媒体服务表格新增小眼睛按钮：
  - 已保存 Key 默认显示为密码输入框，占位提示为 `已保存 ui••••56，点击眼睛查看`。
  - 点击眼睛后调用 reveal 接口，输入框切换为文本框并显示明文。
  - 再次点击可恢复掩码。
  - 若用户已手动输入尚未保存的新 Key，眼睛只做本地显示/隐藏，不请求后端，避免把未保存草稿误当成已保存密钥解密。
  - 保存配置或重新初始化表单后清空临时明文状态。
- 小眼睛按钮具备 `aria-label`、按钮语义和触控尺寸，移动端可点按。

### 2.3 路由修复

本地浏览器验收时发现 `/medialib` 曾被 `DYNAMIC_PAGES` 中的同名动态占位路由覆盖，页面落到“媒体容器 · 能力受限”的通用动态渲染器，而不是 `MediaLibraryPage.vue`。

已修复：

- 从 `web/src/config/navigation.ts` 的 `DYNAMIC_PAGES` 移除 `medialib`。
- 保留 `web/src/router/index.ts` 中 `/medialib` 的显式 Vue 路由。
- 保留侧边栏可见性和命令面板搜索契约。
- 契约测试新增断言：`medialib` 不能再注册为动态占位路由。

## 3. 测试与验证

### 3.1 自动化测试

完整命令：

```bash
cd /home/user/Doubao/chats/90371666548994/fnbox-v2
npm test
```

结果：

- `npm run build`：TypeScript 后端、服务端 bundle、Vue/Vite 前端构建全部通过。
- UI 基础体检：100/100，FAIL 0、WARN 0。
- 完整测试：122/122 通过，0 失败、0 跳过。
- 单元测试覆盖 reveal 成功解密和未知服务拒绝。
- 集成测试覆盖缺失 CSRF 返回 403、携带 CSRF 后返回 200 和正确 Key。
- 契约测试覆盖 reveal 路由、OpenAPI schema、前端 API 函数、`toggleApiKey`、眼睛按钮和“查看 API Key”文案。

### 3.2 本地浏览器验收

使用本地开发身份启动 1.4.1 服务，写入测试 Jellyfin 配置后，在浏览器打开：

`http://127.0.0.1:18821/app/fnbox/#/medialib`

验收步骤：

1. 进入“媒体库 → 媒体服务”。
2. Jellyfin 行默认显示密码框和“查看 API Key”按钮。
3. 点击小眼睛后，按钮变为“隐藏 API Key”，输入框显示测试明文 `ui-eye-secret-123456`。
4. 再次点击后恢复 `input[type=password]` 掩码状态。
5. 本地审计文件读回 `media-library.api-key.reveal` 记录，actor 为 `dev`，target 为 `jellyfin`。

浏览器展开状态截图：

![媒体 API Key 小眼睛展开状态](./assets/media-key-reveal-1.4.1-browser.png)

> 截图中的 Key 是本地临时测试值，不是真实 NAS 或媒体服务器凭据。

### 3.3 双架构 FPK 构建

`npm run fpk` 已完成 x86/arm 双架构构建：

| 架构 | 文件 | 大小 | SHA-256 |
| --- | --- | --- | --- |
| x86_64 | `dist/fnbox_1.4.1_x86.fpk` | 7.7 MB | `a09644f538272962a05433582ffadd00564fa1eee3bbeb902bef12ff91f584fd` |
| arm64 | `dist/fnbox_1.4.1_arm.fpk` | 7.5 MB | `24865f07b86bbaf63272b652202e660638fe9cf615de3f41548175af3881f616` |

## 4. 文档与版本同步

- 版本从 1.4.0 推进到 1.4.1。
- 已同步 `package.json`、`package-lock.json`、`src/config.ts`、`manifest`、`CHANGELOG.md`、`README.md`、`PRIVACY.md`、`openapi.json`。
- `openapi.json` 新增 `MediaApiKeyReveal` schema 与 `/api/v1/media-library/config/reveal` 路径。
- `PRIVACY.md` 明确 reveal 仅管理员可用、需要 CSRF、查看行为写入审计。

## 5. 未完成与真机限制

本轮未连接 NAS，以下事项尚未验证：

1. 未在飞牛网关真实 Session、`x-trim-*` 身份头和 CSRF Cookie 下进行浏览器点击。
2. 未在 NAS 真实 Jellyfin/Emby/Plex 配置上查看 Key。
3. 未验证生产 HTTPS、飞牛桌面 iframe 和移动端 390px 视口下的小眼睛交互。
4. 已在本地构建 1.4.1 双架构 FPK，但未部署 NAS，未提交 Git，未 push。

## 6. 结论

1.4.1 已完成默认掩码、管理员 reveal、CSRF、审计、前端小眼睛切换、OpenAPI、自动化测试、本地浏览器点击验收和双架构 FPK 构建；完整 `npm test` 122/122 全绿。当前结论仅限本地实现、测试和构建，NAS 真机验收、Git 提交与 push 需按项目流程继续执行。
