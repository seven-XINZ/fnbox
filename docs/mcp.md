# MCP 只读工具层

FnBox 的 MCP 入口是 HTTP JSON-RPC 2.0：`POST /api/mcp`。默认关闭，必须在设置页显式开启；开启后也只暴露只读工具。

## 启用

- 设置 → 关于 → MCP 只读工具层 → 开启。
- 或 `POST /api/mcp/config { "enabled": true }`（admin + CSRF）。
- 关闭后 `POST /api/mcp` 返回 `403 EMCP_DISABLED`。

## 传输

请求：

```json
{ "jsonrpc": "2.0", "id": 1, "method": "initialize" }
```

支持 `initialize`、`tools/list`、`tools/call`。认证沿用 FnBox 会话/Bearer Token；`GET /api/mcp/status` 返回 `enabled`、`mode`、工具数量。

## 工具

| 工具 | 能力 |
| --- | --- |
| `fnbox_capabilities` | 能力摘要 |
| `fnbox_nav` | 角色可见导航 |
| `fnbox_docker_list` | 容器只读列表 |
| `fnbox_jobs_list` | Job 列表/排队计数 |
| `fnbox_audit_list` | 审计只读 |
| `fnbox_compat` | fnOS 兼容性探测 |
| `fnbox_media_ecosystem` | 影视生态索引 |
| `fnbox_procedure_list` | Procedure 计划元数据 |

不暴露任何写工具、不暴露文件删除、不暴露 Docker 变更、不暴露 MCP 配置修改（配置只能走 UI/管理 API）。每次 `tools/call` 写审计 `MCP 只读调用`。

## 与 Procedure 的关系

MCP 只展示 Procedure 计划和只读结果；真正执行必须回到 FnBox UI 的 preview → 确认词 → 执行 → 读回/回滚。这样 Agent 可以“看”和“建议”，但不能越权“改”。
