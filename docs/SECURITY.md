# FnBox 安全模型（1.6.0）

FnBox 1.5.0 起以 **root 运行**（1.6.0 延续），但 root 只用于完成 fnOS 系统级管理能力；所有外部命令、文件写入和破坏性动作仍经过独立闸门，不把 Web 请求直接变成任意 root shell。

## 1. 运行身份

- `fpk/config/privilege` 固定为 `{"defaults":{"run-as":"root"},"username":"fnbox","groupname":"fnbox"}`，不再声明附加组。
- `fpk/cmd/main` 在启动服务前执行 `id -u` 断言：必须为 `0`，否则 `report_failure` 并退出，**不静默降级**为非 root。
- 启动日志打印实际 uid，便于在 NAS 上核对。
- 1.5.0 不再写入 `/etc/sudoers.d/fnbox`，不再要求用户填写或保存 root 密码；`rootauth` 仅保留只读状态查询。所有原先的 `sudo -n` 调用改为直接执行。

## 2. 单点执行器

`server/lib/exec.js` 是 FnBox 唯一的外部命令入口，`server/` 下不再有第二处 `execFile` / `spawn`。

- **命令白名单**：只有固定 basename 可执行（appcenter-cli、docker、compose、smartctl、fstrim、rsync、iptables、nft、systemctl、journalctl、du、lsblk 等；不包含 1pctl）；绝对路径只允许系统 PATH 与 `/usr/trim/bin`、`/usr/local/bin` 等固定目录。
- **参数校验**：拒绝 `;`、`&`、`|`、反引号、`<`、`>`、换行与 NUL，不拼接 shell，不经过 `sh -c`。
- **资源边界**：统一 `timeout` 与 `maxBuffer`，超时/超限返回结构化错误，供页面显示。
- **审计**：调用方写入动作、参数摘要与结果；审计条目含 `uid`，root 操作单独标记 `root: true`。

## 2.1 Root 权限开关（1.19.1）

- 设置页「Root 权限」开关由管理员控制应用层系统特权，默认开启。
- `PUT /api/settings/security` 需 `ROOT_ON` / `ROOT_OFF` 确认词；关闭时结束终端并审计。
- 关闭后 `server/lib/exec.js` 拒绝变更类命令，`scope=root/all` 文件访问 403，终端创建 403；只保留只读监控与 Docker 只读查询。
- 该开关不改变进程身份；安装包仍按 `run-as: root` 启动。

## 3. root 下的四道闸

1. **网络面**：只监听 `127.0.0.1:8621` 与 fnOS 注入的 unix socket，不监听 `0.0.0.0`；外部访问由 fnOS 网关完成鉴权。
2. **文件面**：写操作仍按 `fnos` / `root` / `all` 三档 scope 判定，服务端解析绝对路径，不信任前端；`proc/sys/dev/run/boot` 只在根列表折叠，不再作为写入门槛。
3. **破坏性操作**：删除、卸载、覆盖、prune 等仍走四步确认；`viewer` 写请求服务端 403 `READONLY`。
4. **审计面**：所有写操作与系统命令记录 uid；root 命中单独标记，便于事后追溯。

## 4. 文件管理边界

- **危险目录**：`/etc`、`/boot`、`/usr`、`/bin`、`/sbin`、`/lib`、`/lib64`、`/proc`、`/sys`、`/dev`、`/vol1/@appcenter`、`/vol1/@appdata` 写入返回 `403 EGUARDED`；必须显式 `override` 才允许，并写审计。
- **回收站**：默认删除是软删，移动到 `data/trash/<ts>/`，页面可还原；永久删除要求 `body.hard=true` 且 `confirm` 等于文件名。
- **符号链接**：列表只展示，不跟随、不作为写入目标。
- **敏感读取**：`/etc/shadow`、`/etc/gshadow`、`/root/.ssh` 不提供在线读取；其余系统文件可读。
- **系统盘提示**：向 `/` 或系统分区上传/新建时，页面强制提示“系统盘写满会导致 NAS 无法启动”，确认后才提交。

## 5. 镜像来源与供应链

- 应用模板默认 `imagePolicy: official-first`，官方镜像为默认且标记“推荐”。
- 社区镜像明确标记“非官方，使用者自担后果”；选择社区镜像必须勾选风险确认，否则服务端返回 `400 IMAGE_RISK`。
- 部署记录写入 `imageSource=official|community` 并写审计；卡片和详情对社区镜像显示黄色标记。
- FnBox 不拦截自定义镜像名，但**不背书**第三方镜像的授权、完整性与供应链安全。

## 6. 登录与更新

- 登录密码由浏览器 RSA-OAEP(SHA-256) 加密，私钥仅驻内存；会话 Cookie `HttpOnly`、`SameSite=Lax`，HTTPS 下加 `Secure` 与 HSTS。
- 更新清单只从 GitHub HTTPS 读取，重定向后再次校验受信任域；Ed25519 签名 + SHA256 双重校验，任一失败即拒绝安装。
- 配置 schema 迁移幂等；更新前备份 JSON 配置，失败不覆盖原配置。

## 7. 报告漏洞

请通过 GitHub Security Advisory 私密报告，不要开公开 issue。请附受影响版本与平台、复现步骤与影响、脱敏后的最小日志。

## 5. Docker 资源清理边界（1.6.0）

- 预览接口 `GET /api/docker/prune/preview` 只读、幂等，不执行任何删除。
- 执行接口 `POST /api/docker/prune` 必须携带 `kind` 与精确 `ids`；空 `ids` 直接 400，禁止全量清理。
- 镜像默认只列 dangling；「全部未使用」需单独开关，并提示会删除所有未被引用镜像。
- 网络只列未被容器引用的资源；bridge/host/none 与 1Panel 网络不进入候选。
- 卷不使用全量 `docker volume prune`。目标机实测没有 `--filter all=false`，因此逐卷 `inspect` 复核 `LINKS=0`，命名卷必须逐项勾选并二次确认，删除后不可恢复。
- 构建缓存按 `--filter id=<ID>` 逐条清理，不执行 `docker system prune -a`。
- 审计记录资源 id/name/size、估算回收、df 前后差值、操作人 uid 与耗时；失败项逐条返回原因，成功项保留。
