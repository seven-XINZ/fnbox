# AI 管家多模型接管与优化设计（1.17.0）

## 1. 目标与边界

本次把 AI 管家从“一个默认模型”升级为“按用途多选”：

- **接管 FnBox**：勾选 1–8 个已启用模型。聊天时并行调用所有勾选模型，分别展示回答；模型之间互不阻塞，一个失败不影响其它模型。
- **FnBox 优化**：勾选 1–8 个已启用模型。手动体检与定时体检并行运行，每个模型独立产出一份改进清单，按模型分组展示。
- **全范围读取**：优化上下文包含仪表盘、存储、Docker、告警、任务、作业、审计、本地账户、能力摘要、进度文档和全部 GET 路由目录。
- **可请求全部 GET API**：优化模型可在第一轮输出 `{"reads":[...]}`，由服务端以内部管理员只读会话真实请求 FnBox 自身 API，再把结果回灌给模型。最多 8 个路径、最多 2 轮。
- **写操作不开放**：只读桥只允许 `GET` 且权限为 `public` 或 `*.read` 的 JSON 接口；下载、流式、导出、事件等路径直接拒绝。写操作仍走界面 preview + 用户确认。

## 2. 数据模型

`DATA_DIR/ai/providers.json` 的 `settings` 新增两个数组：

```json
{
  "takeoverModels": ["ai_xxx", "ai_yyy"],
  "improveModels": ["ai_yyy", "ai_zzz"],
  "defaultProviderId": "ai_xxx",
  "takeover": true,
  "autoImprove": true,
  "improveHours": 24
}
```

- 数组只保存 provider id；服务端按当前 provider 列表做去重和非法 id 过滤。
- 旧数据没有数组时，回退为 `[defaultProviderId]`，升级后行为不变。
- 显式空数组代表“不启用”，不会自动回填默认模型；此时聊天/体检返回 `ENOPROVIDER`。
- `defaultProviderId` 保留给终端 AI 单选；不影响接管/优化的多选。

## 3. 接口

`GET /api/ai/status` 新增：

- `settings.takeoverModels`
- `settings.improveModels`
- `coverage: { total, get, readOnlyBridge }`

`POST /api/ai/settings` 接受：

- `takeoverModels: string[]`
- `improveModels: string[]`

`POST /api/ai/chat`：

- `providerId`：显式单模型，兼容终端 AI。
- `providerIds`：显式多模型；不传则使用 `takeoverModels`。
- 单模型返回原有 `content`；多模型额外返回 `mode: "multi"`、`answers[]`，顶层 `content` 为各模型回答的 Markdown 拼接。

`POST /api/ai/improve`：

- 并行运行 `improveModels`。
- 返回 `batchId`、`runs[]`、`failures[]`；同时保留首份结果的顶层字段，兼容旧调用。
- 每个 `run` 含 `providerId/providerName/model/items`。

## 4. 只读 API 桥安全设计

内部会话只存在于进程内，使用 `role=admin`、`user=ai-steward`，不落盘。每次读取：

1. 只接受本站 `/api/` 路径。
2. 只允许 `GET`。
3. 权限必须是 `public` 或 `*.read`。
4. 拒绝 `stream/download/export/raw/archive/events`。
5. 响应必须是 JSON、不超过 1MB。
6. 写审计 `AI 只读 API`，记录路径、字节数和 600 字摘要。

风险与取舍：管理员本来就能读取这些接口；本次把“AI 可读”显式化、审计化，并严格排除写接口。模型仍可能把敏感只读数据发给外部模型端点，因此该能力只对管理员开放，并在界面提示“全范围只读”。

## 5. 多模型编排

- 并发使用 `Promise.allSettled`，单模型 60s 超时。
- 限流按“模型调用数”计：一次 3 模型对话消耗 3 个请求额度，防止多选绕过限流。
- 失败隔离：对话返回失败模型及错误；体检把失败写入 `failures` 和审计，成功模型照常落盘。
- 成本：多选会线性增加 token 消耗，界面明确显示“已选 N 个”，不默认全选。
- 审计：多模型对话写一条 `AI 多模型对话`；体检每个成功/失败模型各写一条，带 `batchId`。

## 6. UI

- 接管卡片内新增模型多选：勾选、全选、清空、已选计数。
- 优化卡片内新增同样的模型多选。
- 新增「管家对话 · 接管 FnBox」卡片：多模型并行提问，按模型分卡展示回答与失败。
- 自动完善清单按模型分组，显示模型名、模型 ID、时间、摘要和条目。
- 移动端 390/414 下单列排列，按钮和模型名可换行。

## 7. 验收

`npm run accept:terminal-ai` 覆盖：

- 按用途返回模型数组。
- 接管/优化同时选择 2 个模型。
- 多模型对话返回 2 份回答，单模型仍为 `single`。
- 多模型体检返回 2 份清单并落盘。
- 模型请求 `/api/health` 后写 `AI 只读 API` 审计。
- 显式清空后聊天返回 400。

## 8. 不做

- 不自动执行写操作、不自动改代码。
- 不把多模型回答做自动投票/合并成单一结论；保留每个模型的原始回答，避免掩盖分歧。
- 不把模型 Key、内部会话或审计原文放进规划上下文。
