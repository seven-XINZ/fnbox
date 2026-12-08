# 测试分层

| 层 | 目录 / 命令 | 内容 |
|---|---|---|
| 单元 | `test/unit/*.test.mjs` · `npm run test:unit` | 角色目录、Token 生命周期、迁移、纯函数 |
| 集成 | `test/integration/` · `npm run test:integration` | 临时目录启动真实服务，覆盖路由、权限、文件、Docker 只读、Procedure |
| 端到端 | `test/e2e/` · `npm run test:e2e` | 纯 HTTP 登录→Token→preview→confirm→apply→读回→审计 |

历史脚本保留在 `scripts/`，由上面的 npm 命令统一入口调用；CI 顺序为 unit → integration → e2e → api:check。
