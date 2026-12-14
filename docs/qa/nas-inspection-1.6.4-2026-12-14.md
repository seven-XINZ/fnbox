# FnBox 1.6.4 NAS 真机巡查报告

- 日期：2026-12-14
- 主机：`xinz-fnos`
- NAS 内网地址：`192.168.3.20`
- SSH：`seven@www.xinz.fun:22`
- 应用目录：`/vol1/@appcenter/fnbox`
- 数据目录：`/vol1/@appdata/fnbox`
- 配置目录：`/vol1/@appconf/fnbox`
- Unix Socket：`/vol1/@appcenter/fnbox/app.sock`
- 官方 Node：`/var/apps/nodejs_v22/target/bin/node` v22.23.5

## 1. 部署与回滚备份

最终 x86 签名包已上传至：

- `/vol1/1000/backups/fnbox_1.6.4_x86_signed_clean.fpk`
- SHA256：`0d484fea225ae39b64e5520fa34c08e2fe662afe8807d5fa984b7d6a4d862290`

ARM 签名包已在本地完成结构与签名校验，但未在 ARM 真机安装：

- `dist/fnbox_1.6.4_arm_signed.fpk`
- SHA256：`afb1ee6b7624beea1caf2ffddae1a9e11270b2f3adc758360cbfede3d45b5fdc`

最终热更新执行成功，新进程 PID 为 `2152824`。热更新前完整应用备份：

- `/vol1/@appdata/fnbox/deploy-backup/pre-hot-20261214-224601`

热更新脚本本次会先清理可由载荷重建的 `server/dist` 与 `server/public/assets`，再覆盖文件，避免已删除源码对应的旧编译产物残留。

飞牛应用详情使用的外层向导、生命周期脚本和 manifest 已单独同步，同步前备份：

- `/vol1/@appdata/fnbox/deploy-backup/wizard-cmd-final-20261214-224714`

更早的迁移与部署备份仍保留：

- `/vol1/@appdata/fnbox/deploy-backup/pre-hot-20261214-222957`
- `/vol1/@appdata/fnbox/deploy-backup/wizard-cmd-20261214-223107`
- `/vol1/@appdata/fnbox/deploy-backup/settings-before-hash-clean-20261214-223232.json`

## 2. 运行状态

部署后健康接口返回：

```json
{"ok":true,"version":"1.6.4"}
```

NAS 运行模式保持网关模式：

- `accessMode=gateway`
- `port=8621`
- 网关 Socket 健康检查正常
- 导航接口返回 36 个页面
- 访问地图、告警、Docker 只读冒烟均返回 200

最终 manifest：

- `version=1.6.4`
- `platform=x86`
- `checksum=e4a7f5625749711fddabfbbbced54ea2`

## 3. 运行设置与管理员口令迁移

飞牛应用详情“运行设置”的安装/配置向导已同步为仅包含：

- 访问模式：网关 / 回环端口
- 服务端口：仅回环端口模式使用

向导中不存在 `wizard_ai_*` 或 `wizard_admin_*` 输入字段；帮助文案仅提示 AI、API Key、通知、备份等配置在 FnBox 面板内维护。AI 配置统一由 FnBox 面板“设置 → AI 模型设置”维护。

NAS 公开设置接口显示：

- AI 已启用
- Provider：`openai-compatible`
- 服务地址：`https://ark.cn-beijing.volces.com/api/v3`
- 主模型：`deepseek-v4-1-flash-economy-261017`
- 备用模型：`minimaxai/minimax-m3.1-flash`
- 公开响应不返回明文 API Key

旧的 `adminPasswordHash` 已从 `/vol1/@appconf/fnbox/settings.json` 清除，`admin-password.txt` 不存在。旧口令模块 `server/dist/core/password.js` 也已从 NAS 运行目录清除，部署后的 `openapi.json` 不再包含 `adminPassword` 字段。

## 4. 只读接口巡查

执行脚本：

```bash
/var/apps/nodejs_v22/target/bin/node /tmp/nas-readonly-smoke.mjs \
  --socket /vol1/@appcenter/fnbox/app.sock \
  --results /tmp/fnbox-qa-results-1.6.4.json \
  --timeout 12000
```

结果文件：`qa/full-inspection/output/nas-smoke-1.6.4.json`

汇总：

- 总请求：62
- 200：59
- 400：1
- 401：1
- 503：1
- 5xx 或 Socket 错误：0
- 关键接口失败：0

非 200 项均为只读回放参数或能力边界，不是服务故障：

| 路径 | 状态 | 原因 |
| --- | --- | --- |
| `api/v1/appstore/data` | 401 | 外部应用源 T5 授权未完成，属于既有授权边界 |
| `api/v1/docker/registry` | 400 | 冒烟脚本回放 GET 时未携带搜索关键词 |
| `api/v1/files` | 503 | 冒烟脚本回放时未携带有效文件作用域，能力层返回 `FNBOX_CAPABILITY` |

关键接口 `health`、`session`、`nav`、`pages/dashboard`、`sites/data`、`docker/containers`、`config/credentials`、`access-map`、`alerts` 均通过。

## 5. 证据文件

- `qa/full-inspection/output/nas-smoke-1.6.4.json`
- `qa/full-inspection/output/nas-system-1.6.4.txt`

## 6. 未覆盖项与边界

- ARM 真机全新安装仍未执行；本次仅完成 ARM 包结构、ELF 架构、签名、共享脚本和静态校验。
- NAS 本机未安装 Playwright，且 Unix Socket 不适合直接作为浏览器 HTTP 入口；本次 NAS 真机验证以 Unix Socket 只读 API 冒烟、文件迁移和服务健康为主，浏览器级点击回归在本地 1.6.4 构建实例完成。
- 按用户明确要求，本次未向开发者中心提交 1.6.4 审核；开发者中心页面保持提交前草稿状态。
