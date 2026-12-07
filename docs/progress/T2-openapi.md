# T2 OpenAPI 四组全量与 schema 驱动契约

## 目标

`routes-manifest.json` 作为唯一路由事实源，`openapi.json` 由它生成，四组 100% 覆盖；字段与错误码漂移由脚本断言拦截。

## 交付

- `scripts/extract-routes.js`：读取 `server/index.js` 的模块导入，调用各 `routes(ctx)`，经 `permFor` 计算权限；同时提取 `ctx.json` 顶层 responseKeys 与源码错误码。
- `routes-manifest.json`：253 条全量路由，四组 60 条（Docker 32 / Files 17 / Storage 4 / Jobs 7）。
- `scripts/api-contracts.js`：25 条核心响应字段冻结契约。
- `scripts/build-openapi.js`：生成 `openapi.json`，56 个路径、60 个操作、86 个错误码；`x-manifest-sha256` 防止 spec 与 manifest 脱节。
- `scripts/api-check.js`：覆盖、字段、错误码、operationId、manifest sha 五项校验；`--tamper-check` 删除 `containers` 后必须失败。
- `package.json` + `.github/workflows/ci.yml`：`api:check` 先抽取再生成再断言；CI 增加 `api:tamper` 反断言。

## 验证

```text
node scripts/extract-routes.js
[routes-manifest] 253 routes, v1 core 60
node scripts/api-check.js
✓ 四组 60 条操作 100% 覆盖
✓ 25 条冻结契约字段一致
✓ 86 个错误码收敛
结果：通过

node scripts/api-check.js --tamper-check
✓ 篡改后失败，符合预期：响应 schema 字段漂移：GET /api/docker
```

## 设计说明

- 不做手写路由表；新增路由后 `api:check` 自动把它纳入 v1 覆盖断言。
- 只对 25 条响应结构稳定的接口做字段冻结；`ctx.json(res, await ...)` 等动态结构只断言契约字段存在，不做全等。
- 错误码从 `server/routes|core|lib` 扫描并与 `ERROR_CODES` 合并；OpenAPI 枚举必须完全等于该集合，出现未定义 code 即失败。
- 历史 `docs/openapi-v1.yaml` 保留为 1.15.0 的 17 路径冻结样本，新契约以 `openapi.json` 为准。

## 回滚

删除新增脚本与生成物，恢复 `package.json`、`ci.yml`、`docs/api-v1-contract.md`、`docs/testing-matrix.md` 到本提交前；运行期无行为变化。
