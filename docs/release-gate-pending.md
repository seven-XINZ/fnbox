# 发布挂起项（自动生成）

生成时间：2026-12-08T03:09:15.631Z
模式：block

| ID | Owner | 目标版本 | 影响面 | 降级说明 | 证据 |
|---|---|---|---|---|---|
| PENDING-CLIENT | seven | 1.18.1 | HTTP JSON-RPC 已 18/18；桌面客户端互操作仍未实测 | 文档标 PENDING-CLIENT，不宣称桌面互操作已通过 | docs/mcp-interop-checklist.md |
| PENDING-HW | seven | 1.18.1 | 仅影响物理故障演练的完整证明，不阻塞 1.18 发布 | 接口在无权限时返回 507 EDISK_READONLY 或显式 PENDING-HW，不伪造 PASS | docs/progress/T1-disk-fault.md |
