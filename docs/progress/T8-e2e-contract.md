# T8 2.0 可替代性检查

状态：DONE

## 交付

- `scripts/e2e-contract.js`：纯 HTTP 走登录/Token → 查询 → preview → 错误确认拒绝 → 正确确认执行 → 读回 → 审计核对。
- `docs/2.0-readiness.md`：按能力列“已可替代/仍依赖前端/契约缺口”。
- `package.json` 增加 `e2e:contract`，并接入 `accept:all` 与 CI。

## 验收

- `npm run e2e:contract`：11 通过，0 失败。
- 链路使用 admin Token，不依赖浏览器；媒体迁移真实落盘；审计同时核对业务明细与通用写记录的 `token:<id>` 身份。
- `npm run check` 172/172。

## 结论

- 核心四组 Docker / 文件 / 存储 / Job 的“仍依赖前端”为 0。
- 契约缺口集中在 v1 覆盖范围、二进制/SSE 描述、Procedure 生命周期、业务明细审计身份、MCP 桌面客户端；均已写收口计划。
