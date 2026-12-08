# 终端与 AI 管家（1.17.0）

## 1. 定位

1.16.0 在导航新增「智能」组：

- **终端**：FnBox 内的受控 PTY，面向管理员做故障排查；不是公网 Shell，也不替代 SSH。
- **AI 管家**：多模型配置、只读接管开关、终端 AI 与「自动完善优化 FnBox」改进清单。

两项能力均为 **admin-only**。`operator` / `viewer` 的读与写都被服务端拒绝，前端隐藏只是体验层。

## 2. 终端

### 2.1 会话模型

- `server/lib/terminal.js`：固定 shell（优先 `bash`，降级 `sh`），优先用 `script` 分配 PTY；没有 `script` 时降级为管道模式。
- 不接受前端传入可执行文件、参数或环境变量；避免把终端变成任意命令执行 API。
- 最多 4 个活会话，单账号最多 2 个；空闲 30 分钟回收；服务退出时向子进程发 `SIGHUP`。
- 输出保留 ANSI，前端 `ansiToHtml` 处理 SGR 16/256/truecolor，移除光标控制序列；服务端只裁剪到 256KB。

### 2.2 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/terminal` | 当前操作者的会话列表 |
| POST | `/api/terminal` | 新建会话（无 body） |
| GET | `/api/terminal/stream?session=&after=` | SSE 输出；`after` 为最后 seq |
| GET | `/api/terminal/poll?session=&after=` | 轮询补发，SSE 不可用时降级 |
| POST | `/api/terminal/input` | `{session,data}`，单次 ≤4KB |
| POST | `/api/terminal/close` | 关闭并回收 |

SSE 不是唯一通道：轮询保留最近 256KB，断线后可按 `seq` 续读。多标签页可同时订阅同一会话。

### 2.3 审计

- `打开终端会话`、`终端输入`、`关闭终端会话` 全部写 append-only 审计。
- 输入只记录可打印字符的前 200 字，控制字符折叠为 `(控制字符)`；仍建议不要把密码直接敲进终端。
- 审计 `actor` 优先使用 Token 身份（`token:<id>`），其次登录用户；不自动继承为 `local`。

### 2.4 前端皮肤

五种皮肤：午夜蓝、黑客绿、琥珀、纸张浅色、Solarized。可独立选择等宽/系统/衬线/圆体字体、12–18px 字号与任意字体颜色；偏好存 `localStorage`，不上传服务端。

终端页右侧为「终端 AI」：模型下拉、对话记录、代码块“一键插入”输入框；命令不会自动执行，必须由管理员检查后按 Enter。

## 3. AI 管家

### 3.1 多模型

- 最多 8 个 OpenAI-compatible 端点；字段为 `name/baseUrl/model/apiKey/enabled`。
- `baseUrl` 支持 `.../v1`、`.../v1/chat/completions` 或裸域名；自动补 `/v1/chat/completions`。
- Key 用 AES-256-GCM 加密，主密钥 `data/ai/key.bin` 权限 `0600`；`data/ai/providers.json` 权限 `0600`，其中只有 `apiKeyEnc`。
- 列表/状态只返回 `keySet` 与掩码（如 `sk-…abcd`），任何 GET 都不返回明文。管理员可在模型卡点「查看 Key」，经二次确认后由专用 POST 接口返回单次明文，并写审计；界面 30 秒自动隐藏。
- 测试连接会发一条最小 `chat/completions`，返回耗时与回复片段；失败统一 `EAICALL`，不吞网络错误。

### 3.2 接管开关

| 设置 | 默认 | 行为 |
| --- | --- | --- |
| `takeover` | 关 | 开：AI 可读取仪表盘、告警、容器摘要、终端最近输出；关：只使用用户主动粘贴的终端输出。 |
| `autoImprove` | 关 | 开：每 24 小时（可配 6–168 小时）做一次只读体检，生成改进清单。**不改代码、不执行命令**。 |
| `takeoverModels` | `[defaultProviderId]` | 接管 FnBox 可勾选 1–8 个模型；空数组表示不启用。 |
| `improveModels` | `[defaultProviderId]` | FnBox 优化可勾选 1–8 个模型；空数组表示不启用。 |
| `improveHours` | 24 | 自动体检间隔。 |
| `systemPrompt` | 空 | 追加在只读安全规则之后，最多 1500 字。 |

接管不等于写权限：AI 只能提出 `preview → 用户确认 → 执行` 的步骤；MCP 写工具仍默认关闭。

### 3.3 自动完善优化 FnBox

- 手动：AI 管家页「立即体检」→ `POST /api/ai/improve`。
- 自动：开关打开后，服务每小时检查一次，距上次体检超过 `improveHours` 才调用 `improveModels` 中勾选的模型；启动后 5 分钟首次检查。
- 上下文：版本、路由数、仪表盘、告警、`docs/progress/INDEX.md`、`docs/2.0-readiness.md` 的只读摘要。
- 输出：严格 JSON，落 `data/ai/improvements.json`，保留最近 20 次；页面按 P0/P1/P2 与模型分组展示。
- 批量复制：清单顶部「复制全部」导出所有模型，每组「复制本组」导出当前模型；内容为 Markdown，含摘要、优先级、问题、改法、验收与风险。
- 目的：把“下一步该做什么”变成可审阅的清单，而不是让模型直接改生产代码。实际落地仍由开发者/编码 Agent 在仓库内完成并走测试门禁。

### 3.4 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/ai/status` | 模型列表（掩码）、接管/自动完善设置、限额 |
| POST | `/api/ai/providers` | 新增模型 |
| PUT | `/api/ai/providers/:id` | 更新；`apiKey` 留空表示不改 |
| DELETE | `/api/ai/providers/:id` | 需 `{confirm:"DELETE_MODEL"}` |
| POST | `/api/ai/providers/:id/test` | 连通测试 |
| POST | `/api/ai/providers/:id/reveal` | 管理员查看单次明文 Key；写审计、禁缓存，界面 30 秒自动隐藏 |
| POST | `/api/ai/settings` | `takeover/autoImprove/improveHours/defaultProviderId/takeoverModels/improveModels/systemPrompt` |
| POST | `/api/ai/chat` | `{providerId?,providerIds?,messages,terminalOutput?}`；单模型或多模型只读上下文 |
| GET | `/api/ai/improvements` | 最近改进清单与上次体检时间 |
| POST | `/api/ai/improve` | 立即体检 |

## 4. 权限与审计

- `terminal.read` / `terminal.write`、`ai.read` / `ai.write` 均只授予 `admin`。
- `ai.read` 与 `terminal.read` 同时加入 operator/viewer 的读拒绝集；写路径不进入 operator 白名单。
- 新增模型、更新模型、删除模型、保存设置、AI 对话、自动体检均写审计。
- AI 对话审计不保存完整对话正文，只记录提供方、模型、消息条数与用量，减少隐私面。

## 5. 多模型（1.17.0）

接管与优化按用途分别多选，详见 [`ai-multi-model.md`](ai-multi-model.md)。优化模型可通过只读 API 桥请求全部 GET 接口，写操作仍不开放。

## 6. 验收

```bash
npm run check
npm test
npm run arch
npm run accept:terminal-ai
npm run api:check
```

`accept:terminal-ai` 覆盖：PTY 创建、SSE 实时输出、轮询补发、输入审计、关闭会话、operator/viewer Token 拒绝、Key 掩码与密文落盘/0600、接管与自动完善开关、不可达模型 502、mock 模型成功对话与成功体检、改进清单落盘、删除确认词、无模型 400、管理员查看明文 Key 与审计（29 项）。

## 7. UI 证据

六视口截图已写入 `docs/screenshots/`：`ui-{390,414,768,1024,1280,1920}-{terminal,ai}.png`。`node scripts/ui-check.mjs` 的页面清单已加入 `terminal` 与 `ai`，覆盖横向溢出、页面脚本异常与标题单行检查；可用 `UI_VP=768,1280` 只跑指定宽度。

## 8. 已知边界

- 终端是**行式命令输入**，不是全屏 TUI：`vim`/`htop` 等交互式全屏程序不适合；需要时仍用 SSH。
- 不做窗口 resize、不做多用户共享终端、不做公网暴露。
- AI 自动完善只产出清单，不自动提交代码、不自动创建 PR、不自动部署。
- 自动体检会产生模型调用费用；关闭开关或删除模型即停止。
