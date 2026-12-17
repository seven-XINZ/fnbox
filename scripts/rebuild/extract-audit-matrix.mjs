#!/usr/bin/env node
/**
 * 阶段 1 P1-05：静态审计矩阵提取。
 *
 * 扫描 src 目录下所有 TypeScript 文件中的 audit() 调用与确认词守卫，输出已有审计点、明显缺口和测试点。
 * 静态存在 audit() 不等于运行时一定落盘；阶段 2 需用契约测试验证成功/拒绝/失败/取消路径。
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const srcRoot = path.join(root, 'src');
const outJson = path.join(root, 'docs/rebuild/audit-matrix.generated.json');
const outMd = path.join(root, 'docs/rebuild/audit-matrix.md');

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

function actionFromLine(line) {
  const m = line.match(/\baudit\s*\(\s*[^,]+,\s*([^,]+),/);
  if (!m) return '';
  return m[1].trim().replace(/^['"`]|['"`]$/g, '');
}

const auditCalls = [];
const confirmGuards = [];
for (const file of walk(srcRoot)) {
  const rel = path.relative(root, file);
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, idx) => {
    if (/\baudit\s*\(/.test(line)) {
      const action = actionFromLine(line);
      auditCalls.push({
        file: rel,
        line: idx + 1,
        action,
        success: /ok:\s*true|result:\s*['"]success|status:\s*['"]success/.test(line),
        failure: /ok:\s*false|result:\s*['"]failed|status:\s*['"]failed|error:/.test(line),
        reveal: /reveal/i.test(action),
        exec: /exec|terminal|session\.connect/i.test(action),
        native: action.startsWith('native.'),
        plan: action.startsWith('plan.'),
        snippet: line.trim().slice(0, 260),
      });
    }
    if (/confirm\s*(!==|===)\s*['"](YES|APPLY|DELETE|RESTORE)['"]/.test(line) || /confirm\s*===?\s*true/.test(line)) {
      confirmGuards.push({ file: rel, line: idx + 1, snippet: line.trim().slice(0, 220) });
    }
  });
}

const familyCounts = {};
for (const call of auditCalls) {
  const family = call.action.split('.').slice(0, 2).join('.') || '(dynamic)';
  familyCounts[family] = (familyCounts[family] ?? 0) + 1;
}

const requiredCoverage = [
  {
    category: '认证与会话',
    required: '会话撤销、T5 授权撤销、登录/网关身份失败、CSRF 失败、403 授权拒绝均应可追溯。',
    staticStatus: 'PARTIAL',
    evidence: 't5.revoke 有审计；session/revoke、verifyCsrf 拒绝、requireAdmin 拒绝未在静态扫描中发现 authz/session 审计。',
    testPoint: '普通用户访问管理员路由、错误 CSRF、过期会话、T5 撤销后访问均应返回正确错误并验证审计策略。',
  },
  {
    category: '成功写操作',
    required: '应用、Docker、文件、站点、证书、防火墙、备份、通知、凭据、媒体库、SSH 主机等成功动作记录 actor/action/target/detail。',
    staticStatus: 'IMPLEMENTED_PARTIAL',
    evidence: `静态发现 ${auditCalls.length} 个 audit() 调用，覆盖 ${Object.keys(familyCounts).length} 个动作族；仍需逐路由验证。`,
    testPoint: '每个写域至少一条成功审计，且 detail 不含密钥、完整密码或令牌明文。',
  },
  {
    category: '失败写操作',
    required: '外部命令失败、能力缺失、校验失败、回滚失败、备份失败和原生动作失败应记录 result=failed/ok=false/error。',
    staticStatus: 'PARTIAL',
    evidence: 'native.action、appstore.action、restic、fnpack source sync、firewall 等存在失败审计；通用 AppError 拒绝路径未统一审计。',
    testPoint: '注入 Docker/SSH/native 失败，验证审计落盘、错误响应不泄露敏感命令输出给普通用户。',
  },
  {
    category: '高危确认与取消',
    required: 'YES/APPLY/DELETE/RESTORE 确认词缺失、错误、成功执行、用户取消和计划取消均应可审计。',
    staticStatus: 'PARTIAL',
    evidence: `静态发现 ${confirmGuards.length} 处确认词守卫；plan.create/plan.apply 有审计，但取消/拒绝确认未发现统一审计事件。`,
    testPoint: '错误确认词不得产生副作用；取消弹窗应记录 canceled 或至少在前端测试中证明无写请求；阶段 2 决定是否补后端 cancel 审计。',
  },
  {
    category: '敏感信息揭示',
    required: '凭据、媒体 API Key、AI Key、证书私钥等揭示必须记录 actor、target、时间、revealCount/服务类型，不记录明文。',
    staticStatus: 'PARTIAL',
    evidence: 'credential.reveal 与 media-library.api-key.reveal 已存在；AI 配置 Key 与证书私钥下载/查看需逐项确认。',
    testPoint: '普通用户拒绝；管理员成功后审计存在；响应短期有效；审计 JSONL 不含明文；前端掩码和复制行为单独测试。',
  },
  {
    category: '复制操作',
    required: '密钥、配置片段、日志、主题 JSON 等复制应可追溯；若只在浏览器剪贴板完成，需明确服务端审计边界。',
    staticStatus: 'DESIGN_DECISION',
    evidence: '前端历史巡检记录 5 条复制；当前静态扫描未发现统一复制审计 API 或 audit() 调用。',
    testPoint: '阶段 2 决定是否新增审计上报端点；未实现前文档必须声明浏览器复制不产生服务端审计，不得宣称已审计。',
  },
  {
    category: '终端与 exec',
    required: 'SSH 会话连接、Docker exec 连接、一次性命令、命令内容/退出码/目标容器应审计；敏感命令需脱敏。',
    staticStatus: 'PARTIAL',
    evidence: 'ssh.session.connect、docker.exec.connect、docker.exec.once、database.query 已存在；交互式终端每条命令是否审计需运行时确认。',
    testPoint: '建立 SSH/Docker exec 会话、执行只读命令、断开连接；验证审计 actor、目标、会话 ID、退出码和脱敏策略。',
  },
  {
    category: '原生动作与宿主桥',
    required: 'native.action 成功/失败、官方 API 与 SSH 回退通道、参数摘要、耗时和错误码必须审计。',
    staticStatus: 'IMPLEMENTED_PARTIAL',
    evidence: 'src/adapters/native.ts 中 native.action 成功和失败均有 audit()；防火墙官方/SSH 通道也有 channel 字段。',
    testPoint: '模拟官方通道失败并走受控 SSH 回退；验证 channel、backup、ruleCount、错误摘要和权限校验。',
  },
  {
    category: '文件与存储',
    required: '上传、保存、删除、回收站、恢复、彻底删除、复制/移动计划和 ACL 检查应审计；存储/硬盘/电源保持只读。',
    staticStatus: 'PARTIAL',
    evidence: 'file.upload、file.content.save、file.trash、file.restore、file.purge 与 plan 审计存在；ACL 检查和只读存储监控不应产生写审计。',
    testPoint: '路径穿越、越权访问、回收站恢复、复制/移动计划取消和存储只读接口分别测试。',
  },
  {
    category: '站点、证书与 DNS',
    required: '站点保存/删除/重载/重启、证书申请/上传/自签/删除/接管、DNS 账号变更和 ACME 账户变更应审计。',
    staticStatus: 'IMPLEMENTED_PARTIAL',
    evidence: 'sites.*、certs.*、dns.*、acme.* 审计调用丰富；需与权限矩阵和前端按钮逐一核对。',
    testPoint: '删除站点/证书、接管证书、重载配置、ACME 账户修改均验证确认词、审计和回滚备份。',
  },
  {
    category: '备份与恢复',
    required: '仓库增删改、初始化/测试/解锁、备份、恢复、快照删除和失败恢复应审计。',
    staticStatus: 'IMPLEMENTED_PARTIAL',
    evidence: 'restic.repo.*、restic.job.*、restic.backup、restic.restore、restic.snapshot.delete 已存在。',
    testPoint: '恢复到原路径需 RESTORE 确认；失败恢复记录 warning/failed；审计不得包含仓库密码。',
  },
  {
    category: '通知与告警',
    required: '站内通知创建、已读、全部已读、删除、Webhook 测试和密封渠道变更应审计；飞牛通知只读同步不要求写审计。',
    staticStatus: 'IMPLEMENTED_PARTIAL',
    evidence: 'notification.create/read/read-all/delete、notify.test 与 notify-webhook 的 credential.create/update/delete 已存在；alerts/fnos-notifications 为只读快照，不产生写审计；失败路径仍需运行时逐域验证。',
    testPoint: 'Webhook 测试失败、通知删除、已读状态和渠道配置变更均验证审计与错误提示；审计详情不得包含 Webhook URL 中的 token。',
  },
];

const result = {
  generatedAt: new Date().toISOString(),
  evidenceStatus: 'STATIC_AUDIT_SCAN_NEEDS_RUNTIME_TEST',
  auditStorage: {
    implementation: 'src/core/store.ts audit() 追加到 DATA_DIR/audit/YYYY-MM-DD.jsonl，含 prevHash/hash 链式摘要。',
    note: '哈希链用于完整性线索，不等同于防篡改审计系统；权限、备份和轮转需在阶段 2 评估。',
  },
  counts: {
    auditCalls: auditCalls.length,
    actionFamilies: Object.keys(familyCounts).length,
    confirmGuards: confirmGuards.length,
    requiredCoverageRows: requiredCoverage.length,
  },
  familyCounts,
  auditCalls,
  confirmGuards,
  requiredCoverage,
};

fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, `${JSON.stringify(result, null, 2)}\n`, 'utf8');

function esc(v) {
  return String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 240);
}
function table(rows, columns) {
  if (!rows.length) return '| 结果 |\n| --- |\n| 无 |\n';
  const head = `| ${columns.map((c) => c.label).join(' | ')} |\n| ${columns.map(() => '---').join(' | ')} |\n`;
  return head + rows.map((row) => `| ${columns.map((c) => esc(row[c.key])).join(' | ')} |`).join('\n') + '\n';
}

const md = `# FnBox 审计矩阵（P1-05 静态基线）

> 生成时间：${result.generatedAt}
> 证据状态：**源码静态扫描，待运行时审计契约测试**。存在 \`audit()\` 调用不代表所有路径都已落盘，也不代表审计内容足够。

## 1. 审计存储现状

- 实现：\`src/core/store.ts\` 的 \`audit()\` 向 \`DATA_DIR/audit/YYYY-MM-DD.jsonl\` 追加 JSONL。
- 字段：\`ts、actor、action、target、detail、deviceUser、prevHash、hash\`。
- 注意：哈希链提供完整性线索，但不是独立防篡改存储；阶段 2 需评估轮转、备份、导出权限和敏感字段脱敏。

## 2. 汇总

| 指标 | 数量 |
| --- | ---: |
| 静态 audit() 调用 | ${result.counts.auditCalls} |
| 动作族 | ${result.counts.actionFamilies} |
| 确认词守卫 | ${result.counts.confirmGuards} |
| 必审覆盖域 | ${result.counts.requiredCoverageRows} |

## 3. 必审覆盖矩阵

| 域 | 要求 | 静态状态 | 证据 | 测试点 |
| --- | --- | --- | --- | --- |
${requiredCoverage.map((r) => `| ${esc(r.category)} | ${esc(r.required)} | ${esc(r.staticStatus)} | ${esc(r.evidence)} | ${esc(r.testPoint)} |`).join('\n')}

## 4. 动作族计数

| 动作族 | 调用数 |
| --- | ---: |
${Object.entries(familyCounts).sort((a, b) => b[1] - a[1]).map(([family, count]) => `| ${esc(family)} | ${count} |`).join('\n')}

## 5. 静态 audit() 调用明细

| 文件 | 行 | action | 成功线索 | 失败线索 | 揭示 | exec | native | plan |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
${auditCalls.map((c) => `| ${esc(c.file)} | ${c.line} | ${esc(c.action)} | ${c.success ? '是' : '否'} | ${c.failure ? '是' : '否'} | ${c.reveal ? '是' : '否'} | ${c.exec ? '是' : '否'} | ${c.native ? '是' : '否'} | ${c.plan ? '是' : '否'} |`).join('\n')}

## 6. 确认词守卫样本

${table(confirmGuards.slice(0, 80), [
  { key: 'file', label: '文件' },
  { key: 'line', label: '行' },
  { key: 'snippet', label: '代码片段' },
])}
## 7. 阶段 2 审计内核要求

1. 统一审计事件 schema：\`ts、actor、uid、sessionId、action、target、result、reason、requestId、ip、userAgent、detail、prevHash、hash\`。
2. 审计写入必须在权限校验、CSRF、确认词和能力检查之后；拒绝路径也要有可配置的安全审计。
3. 成功、失败、拒绝、取消、敏感揭示、复制上报、终端会话和原生动作均要有测试。
4. 审计 detail 必须脱敏：密码、API Key、Token、私钥、完整连接串和命令中的密钥参数不得落盘。
5. 审计查询/导出必须管理员权限并记录导出行为；普通用户只能看到自己的会话相关审计（如产品决定）。
6. 浏览器复制是否上报服务端需要在阶段 2 明确；未实现前不得在文档中声称复制已服务端审计。
`;

fs.writeFileSync(outMd, md, 'utf8');
console.log(JSON.stringify(result.counts, null, 2));
console.log(`written: ${path.relative(root, outJson)}`);
console.log(`written: ${path.relative(root, outMd)}`);
