# 安全策略

## 支持范围

只维护最新发布版本的 `.fpk` 与主分支。旧版本请先升级再复现。

## 报告漏洞

请通过 GitHub Security Advisory 私密报告，不要开公开 issue。请附：

- 受影响版本与平台（x86 / ARM）
- 复现步骤与影响
- 最小化日志，注意删除 token、密码、内网地址

## 设计边界

- FnBox 以 `run-as: package` 运行，默认不申请 root；需要 SMART、TRIM 等能力时由 fnOS 权限声明决定。
- 所有文件操作限制在「设置 → 存储授权」目录内，服务端再次校验，不信任前端。
- 写操作要求管理员角色与 CSRF；普通用户为只读。
- 媒体 API token 保存在 `data/media-connections.json`（600），接口只返回掩码。
