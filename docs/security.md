# 安全模型

## 身份

- 只信网关注入的 `X-Trim-Userid`、`X-Trim-Isadmin`、`X-Trim-Username`。
- 客户端自带的同名头在网关下会被覆盖；应用不提供“输入用户名即登录”。
- 无三头的请求直接 401。`FNBOX_DEV_IDENTITY=1` 仅本地开发使用，生产不启用。

## 会话与 CSRF

- 会话内存保存，`fnbox_sid` 为 HttpOnly、SameSite=Lax。
- 非 GET 请求必须带 `X-Fnbox-Csrf`，并与 `fnbox_csrf` Cookie 双提交比对。
- Cookie Path 为 `/`，覆盖 `/app/fnbox` 与 `/api/v1`。

## 写路径

- 所有写操作先生成计划，计划包含 summary、diff、impacts、rollback、expiresAt、resourceVersion。
- `apply` 必须带 `expectedVersion`；不匹配返回 412，计划过期返回 409。
- 通用红色动作（计划 apply、native/action、appstore 红级、sites/cert、media-library、databases、compose 与 sites/install 等）以已认证管理员会话（网关注入 `X-Trim-Isadmin`）、非 GET 请求的 `X-Fnbox-Csrf` 双提交校验与显式确认词（`confirm=APPLY`，部分动作使用 `YES`）为门槛；不再设置额外应用管理员口令，请求体中的 `adminPassword` 字段不参与鉴权。
- fnpack 应用安装 `POST /api/v1/appstore/fnpack-install/apply` 同样只使用管理员会话、CSRF 与 `confirm=APPLY`；安装前仍执行预览、下载大小/SHA256 校验、审计与可回退记录，不再要求管理员确认口令。
- 幂等键写入计划表，重复提交返回同一计划。
- 每次创建、执行、失败都写审计与变更账本。

## 文件与命令

- 路径从 `TRIM_APPDEST`、`TRIM_PKGETC`、`TRIM_PKGVAR`、`TRIM_PKGTMP`、`TRIM_DATA_ACCESSIBLE_PATHS` 派生。
- 源码与脚本禁止硬编码 `/vol1` 等卷路径。
- 只读采集优先使用参数数组、超时和命令白名单；SSH 特权桥仅用于已保存并授权的主机与显式动作。
- 不做 shell 字符串拼接，不把用户输入直接拼进命令。

## 密钥

- `TRIM_API_TOKEN` 每次从进程环境读取，不写磁盘、不下发前端、不进日志。
- AI 主备 Key 通过面板 `POST /api/v1/settings/ai` 保存到 `etc/settings.json`（0600）或凭据中心，公开接口只返回 `••••••`；密钥留空表示不覆盖已有值。
- 诊断包导出前脱敏 IP、MAC、路径、用户名、Token、Key。

## 浏览器

- CSP：`default-src 'self'`，脚本仅同源，`frame-ancestors` 允许飞牛网关。
- `X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、Permissions-Policy 关闭敏感设备。
