# 架构边界契约

基线：`1.15.0`。目的不是把现有代码一次性重写，而是先把新增代码的边界钉住，避免 `core`、`lib`、`routes`、`web/modules` 继续互相渗透。

## 一、四层职责

| 层 | 职责 | 不应该做什么 |
| --- | --- | --- |
| `server/core/` | 稳定领域契约：会话/审计/Job/事件/路径/仪表盘聚合 | 不解析 HTTP、不拼 HTML、不直接依赖页面 |
| `server/lib/` | 实现适配器：Docker CLI、fnOS、文件、媒体、OpenResty、更新、执行器 | 不反向依赖 `core`，不依赖 `routes`，不读 `web` |
| `server/routes/` | HTTP 适配：参数校验、权限、状态码、统一 `{ok,data,code}` | 不直接写页面 HTML，不做跨路由横向调用（基线例外见下） |
| `web/modules/` | 页面模块：渲染、事件、清理，通过全局 `FB` 访问公共 UI/API | 不 import 服务端代码，不 import 另一个页面模块 |

依赖方向：

```text
server/routes  →  server/core  →  server/lib
       ↘──────────────↗
web/modules    →  web/ui.js / web/app.js 暴露的全局 FB（不反向依赖 server）
```

`server/core` 可以调用 `server/lib` 的适配器；`server/lib` 不能调用 `server/core` 或 `server/routes`。`server/routes` 可以同时调用 core/lib，但不能横向依赖另一个 route（当前仅保留两条基线例外）。

## 二、页面模块契约

每个 `web/modules/*.js` 必须是一个 IIFE，并注册到：

```js
window.FNBOX_MODULES = window.FNBOX_MODULES || {};
window.FNBOX_MODULES.<page> = { mount, refresh? };
```

JSDoc 契约：

```js
/**
 * @typedef {Object} FnboxPageModule
 * @property {(host: HTMLElement, ctx: FnboxPageContext) => void|Promise<void|Function>} mount 挂载页面；返回清理函数
 * @property {() => void} [refresh] 外部触发的重新加载
 */

/**
 * @typedef {Object} FnboxPageContext
 * @property {string} page 当前页面 id
 * @property {Object} session 当前会话（role/user/csrf）
 * @property {Object} caps 当前能力摘要
 * @property {(path: string) => void} goto 页内锚点跳转
 */
```

规则：

- 页面模块不得直接 `import` 另一个页面模块；共享能力放到 `web/ui.js` 的 `FB`，并先在架构文档登记。
- 新增 `FB` 方法必须说明“被哪些页面使用”；只被一个页面使用的方法留在该模块内。
- `mount` 可以返回清理函数；`web/app.js` 在切页前调用它。SSE、定时器、全局监听必须走清理函数。
- 页面注册名必须与 `web/app.js` 的 `PAGES` key 一致；新增页面必须同时更新 `PAGES`、导航 HTML 和验收矩阵。

## 三、服务端契约

### 3.1 路由声明

每条路由至少包含：

```js
{
  method: 'GET',
  path: '/api/...',
  perm: 'domain.read',        // 1.15 权限清单落地后必填；未声明默认拒绝
  handler: async (req, res, p, ctx) => { ... }
}
```

统一响应：

```js
// 成功
{ ok: true, data: ..., ...附加字段 }
// 失败
{ ok: false, code: 'EXXX', message: '可读原因' }
```

规则：

- 参数校验在 route 层完成；业务错误抛 `fail(message, status, code)`，不把内部异常原样返回。
- 破坏性操作必须带 `preview`/`dryRun` 或确认词；执行后必须能读回。
- 能力缺失返回明确的 `code`（如 `EDOCKER`、`ESMART`、`EFNOS`），不返回空数组冒充“无数据”。
- 新增 route 必须补 `scripts/selftest.mjs` 或对应 `accept:<domain>` 断言。

### 3.2 JSDoc 契约

`server/core` 对外导出的对象/函数必须写 JSDoc：参数、返回、错误码、是否幂等。`server/lib` 的实现细节可以少写，但适配器边界必须写清“是否阻塞、是否写盘、是否 root”。

示例：

```js
/**
 * 读取 Docker 容器摘要。
 * @param {{all?: boolean}} [opts]
 * @returns {Promise<Array<Object>>}
 * @throws {Error & {code?: string}} EDOCKER 当 CLI 不可用
 */
export async function listContainers(opts = {}) { ... }
```

## 四、当前基线例外

以下横向依赖在 1.15.0 仍存在，先登记，不在本次重写中扩散：

| 文件 | 依赖 | 处理 |
| --- | --- | --- |
| `server/routes/media.js` | `./files.js` 的 `isGuarded` | 后续抽到 `server/lib/paths.js` 或 `core/paths.js`，route 不再互相引用 |
| `server/routes/paths.js` | `./files.js` 的 `isGuarded` | 同上 |

除此之外，新增 route-to-route import 直接失败；新增 `lib → core/routes`、`core → routes/web`、`web → server` 依赖直接失败。

## 五、CI 校验

`scripts/arch-check.mjs` 检查：

1. `server/lib` 不得 import `server/core` 或 `server/routes`。
2. `server/core` 不得 import `server/routes` 或 `web`。
3. `server/routes` 不得 import `web`；route-to-route 仅允许基线表。
4. `web` 不得 import `server`。
5. `web/modules/*.js` 必须注册 `window.FNBOX_MODULES`；不得有相对 import。
6. `server`/`web` 不得出现 `1pctl` 或 `/api/onepanel`；`server/{lib,routes}/onepanel.js` 不存在。
7. 所有检查失败时输出文件与目标，退出码非 0。

运行：

```bash
npm run arch
```

CI 在 `npm run check` 之后执行 `npm run arch`。新增例外必须同时修改本文件与脚本中的 `BASELINE`，否则 PR 失败。
