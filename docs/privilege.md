# root 运行与 fpk 权限声明

FnBox 是 fnOS 上的管理助手，必须读取系统容器、网络、存储、日志和 root 所有的配置文件，因此 `.fpk` 采用 `run-as: root`，而不是通过 sudoers 或运行时提权。

## 当前声明

`fpk/config/privilege`：

```json
{
  "defaults": { "run-as": "root" },
  "username": "fnbox",
  "groupname": "fnbox"
}
```

- `run-as: root`：用于 Docker CLI、磁盘 SMART/trim、系统服务、OpenResty 配置与文件管理。启动时断言 `uid=0`，失败即退出，不静默降级。
- `username/groupname`：应用自有文件和运行目录归属；不创建可登录系统用户，不写入 sudoers。
- 不声明额外 capability；不使用 `setcap`；不开放远程 root 登录。

## 约束

- 所有外部命令只经 `server/lib/exec.js` 单点执行器，固定 basename 白名单、参数校验、超时、maxBuffer、禁止拼接 shell。
- 文件写入按 scope 判定；`/etc` 等危险目录默认 403，必须显式 override；破坏性操作需预览、数量确认、确认词和审计。
- 更新包使用 Ed25519 签名 + SHA256 校验；不自动安装、不执行远程脚本。
- MCP 工具层默认关闭，开启后只暴露只读查询；写操作仍必须走 UI 的 preview → 确认 → 执行。
- 审计 append-only，记录 uid=0、目标、前后状态和请求来源。

## 验证

```bash
npm run sbom
npm run release
node scripts/verify-fpk.mjs dist/fnbox_<version>_x86.fpk
```

发布产物附 `dist/SBOM.json`，x86/ARM 使用同一套源码和固定 `SOURCE_DATE_EPOCH` 构建；`SOURCE_DATE_EPOCH` 不设置时 tar mtime 固定为 0。
