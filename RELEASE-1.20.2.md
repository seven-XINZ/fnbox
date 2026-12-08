# FnBox 1.20.2

- 版本：1.20.2
- 源码提交：`adefb3c1f6e2006d85fb11ef60dfc5c13b42dd29`
- 签名：fnpack 1.3.4，当前 fnOS 开发者证书
- 证书指纹：`2B:35:BC:CA:08:02:E9:BB:E5:D0:0B:F9:AC:FF:79:82:C5:38:FD:1C:B5:B8:45:A7:5B:2A:08:6F:E8:AF:98:2A`

## 签名产物

| 平台 | 文件 | 大小 | SHA-256 |
|---|---|---:|---|
| x86 | `fnbox_1.20.2_x86.fpk` | 976651 B | `6aa0e8fefb828064e819aa621d874c218e56db7392758eb81f6739dedcba77d6` |
| ARM | `fnbox_1.20.2_arm.fpk` | 976813 B | `51ee218dfbe0735eb338b55fe18ec42e1fa0d9ea7eb83c9fa12daf9fe4d30bbe` |

两包均包含 `META-INF/signature.json`、`META-INF/checksums.json`、`META-INF/developer.crt`；包内 18 个文件的 SHA-256 已全量复核，`app.tgz` MD5 与 manifest 一致，`verify-store-package.mjs` x86/ARM 均通过。

## 安装与验证

已在 fnOS 1.2.1202（x86_64）上完成升级安装并验证：

- 应用版本 `1.20.2`，应用中心状态 `running`
- `/api/healthz`：`ok=true`，`version=1.20.2`
- `/api/readyz`：`ready=true`，fnos/tcp/gateway/schema/ws/dataDir 六项全部通过
- 发布闸门：`state=ok`，`procedureHash=bd1ce6e0d075fa273c63`
- Web UI：HTTP 200，应用数据与配置保留

安装方式：fnOS 应用中心 → 手动安装 → 选择对应平台的 `.fpk`，或通过应用中心的升级流程。
