# 安全策略

## 支持范围

只维护最新发布版本的 `.fpk` 与主分支。旧版本请先升级再复现。

## 报告漏洞

请通过 GitHub Security Advisory 私密报告，不要开公开 issue。请附：

- 受影响版本与平台（x86 / ARM）
- 复现步骤与影响
- 最小化日志，注意删除 token、密码、内网地址

## 登录加密

- FnBox 登录页不直接把密码放入请求体：浏览器用 WebCrypto 以 RSA-OAEP(SHA-256) 加密，服务端只在本进程内存持有私钥，解密后再交给 fnOS 本机接口校验。
- 公钥接口 `GET /api/login/key` 只返回公钥；私钥不落盘、不写日志、不出进程。
- 旧客户端没有 `passwordEnc` 时才走明文兼容路径；登录页始终使用密文。生产必须使用 fnOS 的 HTTPS 入口。
- 会话 Cookie：`HttpOnly`、`SameSite=Lax`，HTTPS 下追加 `Secure`；反向代理确认 HTTPS 时响应附带 HSTS。

## 更新链路

- 清单只从 `seven-XINZ/fnbox` 的 GitHub HTTPS 地址读取；跟随重定向后再次校验 host 必须是 GitHub 受信任域，拒绝 HTTP 或任意域名。
- 清单 Ed25519 签名、安装包 SHA256 双重校验；任一失败即删除临时文件并拒绝安装。
- 更新前备份 JSON 配置；schema 迁移幂等，失败不覆盖原配置。

## 设计边界

- FnBox 以 `run-as: package` 运行，默认不申请 root；需要 SMART、TRIM 等能力时由 fnOS 权限声明决定。
- 所有文件操作限制在「设置 → 存储授权」目录内，服务端再次校验，不信任前端。
- 写操作要求管理员角色与 CSRF；普通用户为只读。
- 媒体 API token 保存在 `data/media-connections.json`（600），接口只返回掩码。
