# fnbox 1.0.0

飞牛 fnOS 应用层统一管理面板。fnbox 运行在飞牛应用中心沙箱内，以 `package` 用户提供 Web 管理界面、Unix Socket 网关和受控 SSH 桥；不把应用改成 root，也不替代飞牛原生系统管理。

## 核心能力

- **Vue 3 新外壳**：Vite + TypeScript + Pinia + Naive UI，桌面/移动响应式布局，四套主题与命令面板。
- **总览与监控**：真实 CPU、内存、负载、磁盘、网络、温度、容器和天气数据；页面静默自动刷新，不做整页刷新。
- **Docker 管理**：概览、容器、Compose、镜像、网络、卷、仓库、服务设置、一次性命令、容器终端和监控曲线。
- **网站与证书**：站点配置、模板库、运行环境、OpenResty/Nginx 快照、证书上传/自签/ACME、DNS 账户和证书应用。
- **文件与任务**：授权目录浏览、在线编辑、上传、复制/移动/删除预演、计划任务和配置备份。
- **安全与网络**：防护名单、宿主防火墙只读接管、IP 防护批量操作、离线 IP 访问地图、端口转发和 SSH 主机/终端。
- **运维与审计**：系统监控、审计日志、配置变更、告警中心、飞牛通知、体检闭环和诊断包。
- **飞牛原生能力**：T1/T2/T3/T4/T5 分层探测，能力缺失时明确降级，不伪造数据。
- **只读边界**：存储与硬盘、电源和重启当前只做只读监控，不提供宿主级写操作。

## 本地开发

```bash
npm install
npm run dev:web
npm run dev
```

`npm run dev` 会先使用已编译的 `app/server/dist/index.js`。修改服务端 TypeScript 后执行 `npm run build`。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run typecheck` | TypeScript 严格类型检查 |
| `npm run test:unit` | 单元测试 |
| `npm run test:contract` | 导航、体检、清单和安全契约测试 |
| `npm run test:integration` | 启动临时服务执行集成测试 |
| `npm run test:ui` | fnbox 裁剪版 UI 基础静态体检 |
| `npm test` | 构建后运行 UI 体检和全部测试 |
| `npm run build` | 编译服务端、内联依赖并构建前端 |
| `npm run build:fpk` | 构建当前架构 FPK |
| `npm run fpk` | 构建并输出 x86/ARM 双架构 FPK |

构建产物位于 `dist/`，该目录不纳入 Git。

## 安装到飞牛 NAS

1. 在飞牛应用中心开启手动安装。
2. 上传 `dist/fnbox_1.0.0_x86.fpk`（ARM 设备使用 `fnbox_1.0.0_arm.fpk`）。
3. 安装向导选择网关模式或端口模式；网关模式推荐。
4. 安装完成后从飞牛桌面 fnbox 图标进入，或访问 `/app/fnbox/`。

命令行安装示例：

```bash
appcenter-cli install-fpk fnbox_1.0.0_x86.fpk -e install.env
appcenter-cli start fnbox
appcenter-cli status fnbox
```

`install.env` 示例：

```bash
wizard_access_mode=gateway
wizard_service_port=8621
wizard_ai_enabled=false
wizard_ai_provider=none
wizard_admin_password=<至少 8 位>
```

> 1.0.0 是正式版本号重置。若飞牛应用中心把 3.8.0 → 1.0.0 判定为降级并拒绝覆盖安装，先备份 `/vol1/@appcenter/fnbox` 与 `/vol1/@appdata/fnbox`，再按 [运行手册](docs/runbook.md) 的降级安装预案处理。

## 安全模型

- 只信任飞牛网关注入的 `X-Trim-Userid`、`X-Trim-Isadmin`、`X-Trim-Username`。
- 非 GET 请求校验 `X-Fnbox-Csrf` 与 `fnbox_csrf` Cookie。
- 写操作走计划、预演、`expectedVersion` 乐观锁、确认和审计；高危动作需要 `APPLY` 确认词与管理员口令。
- 文件路径经过 realpath 与授权根校验；命令使用参数数组和超时，不做 shell 字符串拼接。
- 应用以 `package` 用户运行，不声明 root；宿主防火墙等特权操作仅通过已授权 SSH 桥执行，并保留备份与审计。

详见 [安全模型](docs/security.md)、[能力探测与降级](docs/capabilities.md) 和 [运行手册](docs/runbook.md)。

## 目录结构

```text
app/ui/                 飞牛应用中心 iframe 配置与图标
cmd/                    安装、升级、启动、停止、卸载生命周期脚本
config/                 应用权限与资源声明
wizard/                 安装/配置/升级/卸载向导
src/                    Node 服务端 TypeScript 源码
web/src/                Vue 3 前端源码
scripts/                服务端打包与 FPK 构建脚本
tests/                  单元、契约和集成测试
docs/                   当前运维、安全、能力文档与历史规划归档
vendor/fnos-cli/        飞牛原生 CLI 双架构二进制
```

## 许可

见 [LICENSE](LICENSE) 与 [PRIVACY.md](PRIVACY.md)。
