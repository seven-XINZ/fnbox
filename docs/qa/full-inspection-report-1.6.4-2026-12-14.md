# FnBox 1.6.4 全功能可用性巡检报告

- 日期：2026-12-14
- 版本：1.6.4
- 本地 QA 地址：`http://127.0.0.1:8621/app/fnbox/`
- QA 数据目录：`/tmp/fnbox-qa-164`
- 浏览器：Playwright Chromium
- 主结果：`qa/full-inspection/output-1.6.4/results.json`
- 专项 UI 验证：`qa/full-inspection/output-1.6.4/verify-1.6.4-settings-ui.json`

## 1. 自动化验证

完整命令：

```bash
npm test
```

结果：

- TypeScript 类型检查：通过
- 服务端构建：通过
- 前端构建：通过，220 个模块转换成功
- UI 基础体检：29/29 通过，综合得分 100/100
- 自动化测试：242/242 通过，0 失败、0 跳过

新增或强化的回归覆盖：

- 飞牛安装/配置/升级向导只保留访问方式。
- 安装、升级、配置回调不再生成或保留额外管理员口令散列。
- 面板新增 `POST /api/v1/settings/ai`。
- AI Key 保存后公开响应掩码返回，留空不覆盖原 Key。
- AI 设置接口执行 CSRF 与管理员门禁。
- 前端设置页提供 AI 主模型、备用模型、服务地址和密钥表单。
- 应用商店安装弹窗不再出现管理员口令输入。
- 旧 `adminPassword` 请求字段被忽略，fnpack 安装链路不再依赖额外口令。

## 2. 浏览器全页面巡检

执行命令：

```bash
FNBOX_QA_OUT_DIR="$PWD/qa/full-inspection/output-1.6.4" \
FNBOX_QA_ADMIN_HEADERS=1 \
FNBOX_QA_SKIP_SECRETS=1 \
FNBOX_QA_BASE='http://127.0.0.1:8621/app/fnbox/' \
node qa/full-inspection/run-inspection.mjs
```

汇总：

| 项目 | 结果 |
| --- | --- |
| 路由 | 50 |
| 交互动作 | 199 |
| 复制动作 | 5 |
| 移动端检查 | 51 |
| 页面级 JS 异常 | 0 |
| 被守卫拦截的写操作 | 19 |
| 密码/密钥输入框 | 3 |

3 个密码输入框分别位于：

- 设置页主 AI API Key
- 设置页备用 AI API Key
- 凭据中心密钥输入框

均使用统一 `SecretInput` 组件，默认掩码并提供受控明文切换；应用商店手动安装 FPK 弹窗无口令输入框。

### 控制台错误说明

巡检记录 217 条控制台错误，主要由本地隔离 QA 环境缺少真实 NAS 能力造成：

- 150 条为本地 Docker、站点、防火墙、文件等能力返回 503。
- 46 条为本地端口模式下 WebSocket 握手未携带网关注入身份头，浏览器侧连接被关闭；服务端 WebSocket 集线器与升级逻辑由自动化测试覆盖。
- 18 条为本地能力不可达产生的 `net::ERR_FAILED`。
- 3 条为应用商店外部源 T5 授权未完成的 401。

未发现页面白屏、路由崩溃、未捕获 `pageerror` 或新增管理员口令表单。

## 3. AI 设置专项浏览器验证

执行脚本：

```bash
FNBOX_QA_OUT_DIR="$PWD/qa/full-inspection/output-1.6.4" \
node qa/full-inspection/verify-1.6.4-settings-ui.mjs
```

10 项检查全部通过：

1. 设置页不再出现管理员确认口令文案。
2. AI 面板提供 Provider 与密钥表单。
3. AI 保存接口返回 200。
4. 保存响应不回显明文 Key。
5. 保存成功提示出现。
6. 刷新后模型名回显。
7. 刷新后密钥输入框留空。
8. 刷新后启用状态回显。
9. 应用商店页无管理员口令输入。
10. 应用商店页无管理员口令文案。

截图证据：

- `qa/full-inspection/output-1.6.4/settings-ai-saved.png`
- `qa/full-inspection/output-1.6.4/appstore-no-admin-password.png`

## 4. 产物与发布边界

最终 1.6.4 双架构签名包已在本地生成：

- `dist/fnbox_1.6.4_x86_signed.fpk`
- SHA256：`0d484fea225ae39b64e5520fa34c08e2fe662afe8807d5fa984b7d6a4d862290`
- `dist/fnbox_1.6.4_arm_signed.fpk`
- SHA256：`afb1ee6b7624beea1caf2ffddae1a9e11270b2f3adc758360cbfede3d45b5fdc`

最终构建前会清理 `app/server/dist`，避免已删除源码对应的旧编译产物残留；FPK 打包脚本还会拒绝包含旧 `server/dist/core/password.js` 或 OpenAPI `adminPassword` 字段的载荷。

x86 包已部署到 NAS 并完成只读冒烟；ARM 包仅完成本地结构、签名和架构校验。按用户要求，本次未向开发者中心提交审核。
