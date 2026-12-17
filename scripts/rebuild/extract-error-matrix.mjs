#!/usr/bin/env node
/**
 * 阶段 1 P1-06：错误码与前端提示静态矩阵。
 * 汇总 src/core/errors.ts、服务端 AppError 抛出点和前端 FNBOX_ 引用。
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const srcRoot = path.join(root, 'src');
const webRoot = path.join(root, 'web/src');
const outJson = path.join(root, 'docs/rebuild/error-matrix.generated.json');
const outMd = path.join(root, 'docs/rebuild/error-matrix.md');

function walk(dir, ext) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, ext));
    else if (entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

const errorsSource = fs.readFileSync(path.join(srcRoot, 'core/errors.ts'), 'utf8');
const httpMap = {};
for (const m of errorsSource.matchAll(/(FNBOX_[A-Z_]+):\s*(\d{3})/g)) httpMap[m[1]] = Number(m[2]);
const codes = Object.keys(httpMap);

const throws = [];
for (const file of walk(srcRoot, '.ts')) {
  const rel = path.relative(root, file);
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, idx) => {
    const m = line.match(/new AppError\(\s*['"](FNBOX_[A-Z_]+)['"]\s*,\s*([^,]+?)(?:\s*,\s*([^)]*?))?\)/);
    if (!m) return;
    throws.push({
      file: rel,
      line: idx + 1,
      code: m[1],
      message: m[2].trim().slice(0, 220),
      hint: (m[3] ?? '').trim().slice(0, 220),
      snippet: line.trim().slice(0, 260),
    });
  });
}

const frontendFiles = walk(webRoot, '.ts').concat(walk(webRoot, '.vue'));
const frontendText = frontendFiles.map((file) => ({ file: path.relative(root, file), text: fs.readFileSync(file, 'utf8') }));
const frontendReferences = {};
for (const code of codes) {
  const refs = [];
  for (const item of frontendText) {
    const lines = item.text.split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (line.includes(code)) refs.push({ file: item.file, line: idx + 1, snippet: line.trim().slice(0, 220) });
    });
  }
  frontendReferences[code] = refs;
}

const policy = {
  FNBOX_BAD_REQUEST: { http: 400, retry: '否，修正表单/参数后重试', ui: '内联字段错误 + 顶部轻提示；保留用户输入，不自动重放写请求。', notify: false, test: '缺参、格式错误、超大请求体、非法路径和 JSON 解析失败。' },
  FNBOX_UNAUTHORIZED: { http: 401, retry: '否，重新建立飞牛网关会话', ui: '清理失效会话并引导从飞牛桌面/App 重新打开；避免无限刷新。', notify: false, test: '无身份、会话过期、T5 撤销和 WebSocket 未认证。' },
  FNBOX_FORBIDDEN: { http: 403, retry: '否，提升权限或由管理员处理', ui: '明确无权限；隐藏/禁用入口不能替代后端拒绝；记录安全审计。', notify: false, test: '普通用户访问管理员路由、黑级动作、内网安全策略和内置模板删除。' },
  FNBOX_NOT_FOUND: { http: 404, retry: '否，刷新列表或检查资源是否删除', ui: '空状态/资源不存在提示；提供返回列表和刷新动作。', notify: false, test: '未知 API、缺失资源、已删除计划/任务/凭据/站点。' },
  FNBOX_CONFLICT: { http: 409, retry: '否，重新读取版本后再提交', ui: '提示资源版本变化或名称冲突；禁止盲目覆盖。', notify: false, test: '重复名称、计划过期、资源版本不一致、目标文件已存在。' },
  FNBOX_PRECONDITION: { http: 412, retry: '否，满足确认词/前置条件后重试', ui: '高亮确认词输入和影响清单；未确认不得执行；取消不产生写操作。', notify: false, test: 'YES/APPLY/DELETE/RESTORE 缺失、配置检查失败、跨卷硬链接、恢复覆盖确认。' },
  FNBOX_CAPABILITY: { http: 503, retry: '可在能力恢复后手动重试', ui: '显示缺失能力、原因和官方启用路径；不得用 mock 数据冒充真实状态。', notify: true, test: 'Docker/T1/T3/T5/native 缺失、Docker 不可用、文件授权不可用。' },
  FNBOX_NOT_IMPLEMENTED: { http: 501, retry: '否', ui: '标记功能未接通，禁用入口或显示阶段说明；不得返回成功。', notify: false, test: '未实现计划动作和未接通原生能力。' },
  FNBOX_INTERNAL: { http: 500, retry: '仅安全 GET 可有限重试；写请求不得自动重试', ui: '通用错误 + 诊断包入口；隐藏堆栈和密钥；记录 requestId。', notify: true, test: '未捕获异常、Webhook 失败、回读不一致、安装包写入失败。' },
  FNBOX_RATE_LIMIT: { http: 429, retry: '是，按 Retry-After/退避重试', ui: '显示限流倒计时和手动重试；写操作不得自动重复提交。', notify: false, test: '连续登录/CSRF/API 请求触发限流（当前代码需确认是否已实现）。' },
  FNBOX_SSH_FAILED: { http: 502, retry: '可手动重试', ui: '区分主机不可达、认证失败、sudo/权限失败；不回显私钥和密码。', notify: true, test: 'SSH 主机连接、指纹、特权通道和防火墙 SSH 回退。' },
  FNBOX_TIMEOUT: { http: 504, retry: 'GET 可退避重试；写操作先查状态再决定', ui: '提示超时并提供任务状态/审计查询，避免重复执行。', notify: true, test: 'Docker、SSH、Webhook、备份和原生动作超时。' },
  FNBOX_EXEC_FAILED: { http: 500, retry: '否，先检查命令输出和状态', ui: '展示脱敏后的退出码与 stderr 摘要；提供日志/诊断入口。', notify: true, test: 'restic、Docker、站点、证书和原生命令非零退出。' },
};

const byCode = {};
for (const code of codes) byCode[code] = throws.filter((t) => t.code === code);

const result = {
  generatedAt: new Date().toISOString(),
  evidenceStatus: 'STATIC_ERROR_MATRIX_NEEDS_CONTRACT_TEST',
  envelope: {
    success: '{ ok: true, data, meta? }',
    error: '{ ok: false, error: { code, message, hint, retriable } }',
    frontendClientGap: 'web/src/api/client.ts 当前只保留 message/code，未透传 status/hint/retriable；阶段 2 需扩展 ApiError。',
  },
  counts: { codes: codes.length, throwSites: throws.length, frontendCodeReferences: Object.values(frontendReferences).reduce((s, r) => s + r.length, 0) },
  codes: codes.map((code) => ({
    code,
    http: httpMap[code],
    throwSites: byCode[code].length,
    frontendReferences: frontendReferences[code].length,
    policy: policy[code] ?? null,
    samples: byCode[code].slice(0, 12),
  })),
  throws,
  frontendReferences,
};

fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, `${JSON.stringify(result, null, 2)}\n`, 'utf8');

function esc(v) { return String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 260); }
const md = `# FnBox 错误码与前端提示矩阵（P1-06 静态基线）

> 生成时间：${result.generatedAt}
> 证据状态：**源码静态扫描，待契约测试和前端交互测试**。错误码存在不等于前端已正确处理。

## 1. 统一信封与当前缺口

- 成功：\`{ ok: true, data, meta? }\`。
- 失败：\`{ ok: false, error: { code, message, hint, retriable } }\`。
- 服务端 \`fail()\` 使用 \`AppError.status\`；未捕获异常经 \`asAppError()\` 转为 \`FNBOX_INTERNAL\`。
- 前端 \`web/src/api/client.ts\` 当前只抛出 \`message/code\`，**未保留 HTTP status、hint、retriable**；阶段 2 必须扩展错误对象并统一提示。

## 2. 汇总

| 指标 | 数量 |
| --- | ---: |
| 错误码 | ${result.counts.codes} |
| 服务端 AppError 抛出点 | ${result.counts.throwSites} |
| 前端 FNBOX_ 字面量引用 | ${result.counts.frontendCodeReferences} |

## 3. 错误码策略矩阵

| 错误码 | HTTP | 抛出点 | 前端引用 | 重试策略 | 前端提示 | 通知 | 测试点 |
| --- | ---: | ---: | ---: | --- | --- | --- | --- |
${result.codes.map((c) => `| ${esc(c.code)} | ${c.http} | ${c.throwSites} | ${c.frontendReferences} | ${esc(c.policy?.retry)} | ${esc(c.policy?.ui)} | ${c.policy?.notify ? '是' : '否'} | ${esc(c.policy?.test)} |`).join('\n')}

## 4. 服务端抛出点样本（每码前 12 条）

${result.codes.map((c) => `### ${c.code}（${c.http}，${c.throwSites} 处）

| 文件 | 行 | 消息 | hint |
| --- | ---: | --- | --- |
${c.samples.map((t) => `| ${esc(t.file)} | ${t.line} | ${esc(t.message)} | ${esc(t.hint)} |`).join('\n') || '| 无 | | | |'}
`).join('\n')}
## 5. 前端引用明细

${codes.map((code) => `### ${code}

${frontendReferences[code].length ? frontendReferences[code].map((r) => `- \`${r.file}:${r.line}\` ${esc(r.snippet)}`).join('\n') : '- 未发现字面量引用；需确认是否通过通用 message 展示。'}`).join('\n\n')}

## 6. 阶段 2 落地要求

1. 扩展前端 \`ApiError\`：\`status、code、message、hint、retriable、requestId\`。
2. 建立统一错误提示器：表单错误、全局 Toast、空状态、能力缺失、确认词缺失和超时重试分别处理。
3. 写请求不得因 500/504 自动重试；必须先查询计划/任务/审计状态，避免重复执行。
4. 401 只做一次会话恢复/跳转，不循环刷新；403 不允许通过前端隐藏替代后端鉴权。
5. 503 能力错误必须展示官方启用路径；502/504/500 不得泄露密钥、私钥、完整连接串或未脱敏命令输出。
6. 每个错误码至少一个后端契约测试和一个前端提示测试；P1-07 继续设计计划/确认契约测试。
`;

fs.writeFileSync(outMd, md, 'utf8');
console.log(JSON.stringify(result.counts, null, 2));
console.log(`written: ${path.relative(root, outJson)}`);
console.log(`written: ${path.relative(root, outMd)}`);
