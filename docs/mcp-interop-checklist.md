# MCP 桌面互操作验收清单（T7）

状态：HTTP JSON-RPC 部分 **PASS**；真实桌面客户端 **PENDING-CLIENT**（当前环境无 Claude Desktop / Cursor / 其他 MCP 桌面客户端，未做客户端侧握手与工具发现）。

## 环境

- 服务：`server/index.js`，临时数据目录，伪 docker 仅提供 `ps/info`。
- 传输：HTTP JSON-RPC 2.0，`POST /app/fnbox/api/mcp`。
- 认证：admin 本地账号 Cookie + CSRF；另由 T3 覆盖 Bearer Token 审计身份。
- 脚本：`npm run mcp`（`scripts/mcp-accept.mjs`）。

## 清单

| 项 | 期望 | 结果 | 证据 |
| --- | --- | --- | --- |
| 默认关闭 | `/api/mcp/status` `enabled=false`、`mode=read-only`、8 工具 | PASS | `默认关闭 + 只读模式` |
| 未开启调用 | `POST /api/mcp` 返回 `403 EMCP_DISABLED` | PASS | `未开启时拒绝 MCP 调用` |
| 显式开启 | `POST /api/mcp/config {enabled:true}` 成功，仍只读 | PASS | `显式开启 MCP` |
| 握手 | `initialize` 返回 `serverInfo.name=fnbox`、`protocolVersion=2025-06-18`、`capabilities.tools` | PASS | `initialize 握手 + 协议版本` |
| 工具发现 | `tools/list` 恰好 8 个，名称不含 write/delete/apply/remove/prune | PASS | `tools/list 8 只读工具`、`工具集只读，无写操作名` |
| 全量调用 | 8 个工具逐个 `tools/call` 返回 `result.isError=false` + text content | PASS | 8 行 `调用 fnbox_*` |
| 未知写工具 | `fnbox_docker_remove` 返回 `ENOTFOUND`，不落入任何写路径 | PASS | `未知写工具被拒绝` |
| 审计完整 | 每次成功调用写 `MCP 只读调用`，`target` 覆盖全部 8 个工具 | PASS | `8 只读工具全部写审计` |
| 关闭 | `POST /api/mcp/config {enabled:false}` 后再调用仍 403 | PASS（开启/关闭闭环） | `关闭 MCP` |
| 桌面客户端 | Claude Desktop / 其他 MCP 客户端能完成 initialize + tools/list + 至少一次 call | PENDING-CLIENT | 环境无客户端，未伪造结果 |

## 8 个只读工具

`fnbox_capabilities`、`fnbox_nav`、`fnbox_docker_list`、`fnbox_jobs_list`、`fnbox_audit_list`、`fnbox_compat`、`fnbox_media_ecosystem`、`fnbox_procedure_list`。

全部只读；不暴露 Docker 变更、文件删除、Procedure 执行、MCP 配置修改。写操作仍必须回到 FnBox UI 走 preview → confirm → execute。

## 复现

```bash
npm run mcp
```

结果：18 通过，0 失败。

## 客户端待办（PENDING-CLIENT）

1. 在装有 Claude Desktop 的桌面机添加 MCP server：URL `http://<fnOS>:8621/app/fnbox/api/mcp`，Bearer Token 或本机会话。
2. 确认客户端握手、8 工具发现、一次 `fnbox_capabilities` 调用成功，且 FnBox 审计出现 `MCP 只读调用`。
3. 确认客户端没有写工具可调用；任何执行请求只能作为文本建议返回。
4. 记录客户端版本、协议版本与截图；若客户端要求 SSE/stdio 传输而当前仅 HTTP，如实标为不兼容，不临时开写接口。
