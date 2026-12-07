# T3 Token 拒绝路径四组验收

## 目标

Token 的权限子集、过期、只读 dryRun、MCP 审计四条拒绝路径都有可执行证据，不依赖手工点页面。

## 实现

- `server/routes/adminops.js` `POST /api/access/tokens` 新增：
  - `permissions` / `perms`：非空字符串数组，Token 只能在此子集内调用路由；缺省表示继承角色全部权限。
  - `expiresAt`：毫秒时间戳或可解析日期；缺省为长期有效。
  - 返回 `permissions` 与 `expiresAt`，明文 Token 仍只返回一次。
- `server/index.js` Bearer 鉴权：
  - 过期先于 `lastAt` 更新判断，返回 `401 ETOKENEXPIRED`，与未登录 `UNAUTHORIZED` 可区分。
  - session 携带 `tokenId/tokenName/perms`；路由权限同时满足角色 `can()` 与 Token 子集，否则返回 `403 READONLY`。
  - `previewRead` 允许只读 Token 进入 `POST /api/docker/:id/rebuild` 的 `dryRun:true`；执行分支在 handler 内再次校验写权限。
- `server/index.js` 通用写审计与 `server/routes/mcp.js` MCP 审计：`actor=token:<id>`，`after.tokenId` 可解析。
- `scripts/accept-token-negative.js`：隔离启动真实服务，R1–R4 共 12 条断言。

## 验证

```text
node scripts/accept-token-negative.js
✓ R1 权限子集写操作 403 READONLY
✓ R2 过期 Token 401 ETOKENEXPIRED
✓ R2 未登录 401 UNAUTHORIZED，码可区分
✓ R3 dryRun 可调用（未被权限拦截）
✓ R3 执行被 403 READONLY 拒绝
✓ R4 MCP 只读工具调用成功
✓ R4 MCP 审计含 token:<id>
结果：12 通过，0 失败
```

## 说明

- R3 dryRun 使用不存在的容器 ID，目的是证明权限层放行；业务层返回 Docker 不可用/目标不存在不属于权限拒绝，因此断言只看“不是 403 READONLY”。
- 无外部 Token 签发环境不影响本脚本：由脚本自行创建临时 admin 账号并调用现有 Token 接口，故不标 PENDING-ENV。

## 回滚

恢复 `adminops.js`、`index.js`、`mcp.js`、`package.json`、`ci.yml`、`docs/api-v1-contract.md` 即可；已签发 Token 的 `perms/expiresAt` 字段缺省时行为与旧版一致。
