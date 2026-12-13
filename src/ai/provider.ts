import http from 'node:http';
import dns from 'node:dns/promises';
import https from 'node:https';
import { URL } from 'node:url';
import { getSettings } from '../core/settings.js';
import { resolveAiCredential } from '../domain/credentials.js';
import { AppError } from '../core/errors.js';

export interface AiEvidence { type: string; ref: string; excerpt: string }
export interface AiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  tool_calls?: unknown;
}
export interface AiToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}
export interface AiToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}
export interface AiToolExecutionResult {
  ok: boolean;
  summary: string;
  evidence: AiEvidence[];
  data?: unknown;
}
export type AiToolExecutor = (call: AiToolCall) => Promise<AiToolExecutionResult>;
export interface AiToolCallTrace extends AiToolCall {
  status: 'ok' | 'error';
  summary: string;
  evidence: AiEvidence[];
  at: string;
  durationMs: number;
}
export interface AiResult {
  answer: string;
  model: string;
  evidence: AiEvidence[];
  provider: string;
  toolCalls?: AiToolCallTrace[];
}
interface AiEndpoint { name: string; baseUrl: string; model: string; apiKey: string; local: boolean }
interface OpenAiToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}
interface OpenAiMessage {
  content?: string | null;
  tool_calls?: OpenAiToolCall[];
}

function sanitize(text: string): string {
  return text
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[IP]')
    .replace(/\b([0-9A-F]{2}:){5}[0-9A-F]{2}\b/gi, '[MAC]')
    .replace(/\/vol\d+\/[^\s"']+/g, '[PATH]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL]');
}

function privateIp(ip: string): boolean {
  if (ip === '::1' || ip === '0.0.0.0' || ip.startsWith('127.') || ip.startsWith('169.254.') || ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  if (/^(fc|fd|fe[89ab])/i.test(ip)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) return true;
  return false;
}
async function assertOutbound(raw: string, allowLocal: boolean): Promise<void> {
  const u = new URL(raw);
  if (u.protocol !== 'https:' && !(allowLocal && u.protocol === 'http:')) throw new AppError('FNBOX_PRECONDITION', '出站地址协议不允许', '远程 AI 必须 HTTPS；本地只允许 http://127.0.0.1');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const list = await dns.lookup(host, { all: true }).catch(() => []);
  if (!list.length) throw new AppError('FNBOX_CAPABILITY', 'AI 域名无法解析', '检查 DNS 或服务地址');
  for (const x of list) {
    if (privateIp(x.address) && !(allowLocal && (x.address === '127.0.0.1' || x.address === '::1'))) throw new AppError('FNBOX_FORBIDDEN', 'AI 地址指向内网', '为避免 SSRF，远程 AI 只允许公网 HTTPS 地址；本地模型请用 127.0.0.1');
  }
}
function postJson(url: string, body: unknown, headers: Record<string,string>, timeout = 30_000): Promise<unknown> {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request({ hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, method: 'POST', timeout,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8'); res.on('data', (c: string) => { text += c; });
      res.on('end', () => { try { resolve(JSON.parse(text)); } catch { reject(new AppError('FNBOX_INTERNAL', 'AI 返回非 JSON', text.slice(0,160))); } });
    });
    req.on('timeout', () => req.destroy(new AppError('FNBOX_CAPABILITY', 'AI 请求超时', '检查服务地址与网络')));
    req.on('error', (e) => reject(new AppError('FNBOX_CAPABILITY', `AI 不可达：${e.message}`, '检查 provider 设置')));
    req.end(payload);
  });
}

function chatEndpoint(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(base)) return base;
  return `${base}/chat/completions`;
}
function loopbackBase(baseUrl: string): boolean {
  try {
    const u = new URL(baseUrl);
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch { return false; }
}
async function callOpenAi(
  ep: AiEndpoint,
  input: AiMessage[],
  tools: AiToolDefinition[] = [],
): Promise<{ answer: string; model: string; evidence: []; provider: string; rawMessage?: OpenAiMessage | undefined }> {
  await assertOutbound(ep.baseUrl, ep.local);
  const body: Record<string, unknown> = { model: ep.model, messages: input, temperature: 0.2 };
  if (tools.length) {
    body.tools = tools.map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }));
  }
  const r = await postJson(chatEndpoint(ep.baseUrl), body, { authorization: `Bearer ${ep.apiKey}` }, 20_000) as { choices?: Array<{ message?: OpenAiMessage }> };
  const message = r.choices?.[0]?.message;
  const answer = message?.content ?? '';
  if (!answer && !message?.tool_calls?.length) throw new AppError('FNBOX_CAPABILITY', `${ep.name} 未返回内容`, '检查模型是否支持对话或更换模型');
  return { answer, model: ep.model, evidence: [], provider: ep.name || 'openai-compatible', rawMessage: message };
}

function parseToolArguments(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

async function runOpenAiWithTools(
  ep: AiEndpoint,
  input: AiMessage[],
  tools: AiToolDefinition[],
  executeTool: AiToolExecutor | undefined,
  initialEvidence: AiEvidence[],
): Promise<AiResult> {
  const messages = [...input];
  const traces: AiToolCallTrace[] = [];
  const evidence = [...initialEvidence];
  let last: Awaited<ReturnType<typeof callOpenAi>> | null = null;

  for (let round = 0; round < 3; round += 1) {
    const result = await callOpenAi(ep, messages, tools);
    last = result;
    const calls = result.rawMessage?.tool_calls ?? [];
    if (!calls.length) {
      return { answer: result.answer, model: result.model, evidence, provider: result.provider, toolCalls: traces };
    }

    messages.push({
      role: 'assistant',
      content: result.answer || '',
      tool_calls: calls,
    });

    for (const call of calls) {
      const id = call.id || `call-${traces.length + 1}`;
      const name = call.function?.name ?? '';
      const args = parseToolArguments(call.function?.arguments);
      const started = Date.now();
      let execution: AiToolExecutionResult;
      try {
        execution = executeTool
          ? await executeTool({ id, name, arguments: args })
          : { ok: false, summary: '当前模型请求了工具，但服务端未启用工具执行器', evidence: [] };
      } catch (error) {
        execution = {
          ok: false,
          summary: error instanceof Error ? error.message : '工具执行失败',
          evidence: [],
        };
      }
      const trace: AiToolCallTrace = {
        id,
        name,
        arguments: args,
        status: execution.ok ? 'ok' : 'error',
        summary: execution.summary,
        evidence: execution.evidence,
        at: new Date().toISOString(),
        durationMs: Date.now() - started,
      };
      traces.push(trace);
      evidence.push(...execution.evidence);
      messages.push({
        role: 'tool',
        tool_call_id: id,
        content: sanitize(JSON.stringify({
          ok: execution.ok,
          summary: execution.summary,
          evidence: execution.evidence,
          data: execution.data ?? null,
        })),
      });
    }
  }

  const finalResult = await callOpenAi(ep, messages);
  return { answer: finalResult.answer || last?.answer || '模型已完成工具调用，但未返回最终文本。', model: finalResult.model, evidence, provider: finalResult.provider, toolCalls: traces };
}

export async function ask(
  messages: AiMessage[],
  evidence: AiEvidence[],
  options: { tools?: AiToolDefinition[]; executeTool?: AiToolExecutor } = {},
): Promise<AiResult> {
  const s = getSettings();
  if (!s.ai.enabled || s.ai.provider === 'none') {
    return { answer: rulesAnswer(evidence), model: 'rule-engine', evidence, provider: 'none', toolCalls: [] };
  }
  const system: AiMessage = { role: 'system', content: '你是 fnbox 的诊断助手。只能依据给定证据和只读工具结果回答；没有证据就回答“数据不足”。不得建议 root、sudo、改系统文件或绕过用户权限。回答中文优先，并列出证据编号。工具只允许读取本机状态，不得尝试写操作。' };
  const input = [system, ...messages.map((m) => ({ ...m, content: sanitize(m.content) }))];
  const tools = options.tools ?? [];
  if (s.ai.provider === 'local') {
    const base = s.ai.baseUrl.replace(/\/$/, '') || 'http://127.0.0.1:11434';
    await assertOutbound(base, true);
    const r = await postJson(`${base}/api/chat`, { model: s.ai.model || 'qwen2.5:7b', stream: false, messages: input }, {}) as { message?: { content?: string } };
    return { answer: r.message?.content ?? '模型未返回内容', model: s.ai.model, evidence, provider: 'local', toolCalls: [] };
  }
  const primary: AiEndpoint = { name: s.ai.name || '主模型', baseUrl: s.ai.baseUrl, model: s.ai.model, apiKey: resolveAiCredential('primary'), local: loopbackBase(s.ai.baseUrl) };
  try {
    return await runOpenAiWithTools(primary, input, tools, options.executeTool, evidence);
  } catch (e) {
    const first = e instanceof AppError ? `${e.message}（${e.hint}）` : String(e);
    const fb = s.ai.fallback;
    if (!fb.enabled || !fb.baseUrl || !fb.model) throw new AppError('FNBOX_CAPABILITY', `主模型不可用：${first}`, '修正主模型，或启用备用模型');
    try {
      const fallback: AiEndpoint = { name: fb.name || '备用模型', baseUrl: fb.baseUrl, model: fb.model, apiKey: resolveAiCredential('fallback'), local: loopbackBase(fb.baseUrl) };
      return await runOpenAiWithTools(fallback, input, tools, options.executeTool, evidence);
    } catch (err2) {
      const second = err2 instanceof AppError ? `${err2.message}（${err2.hint}）` : String(err2);
      throw new AppError('FNBOX_CAPABILITY', `主模型失败：${first}；备用模型失败：${second}`, '检查两个模型的地址、模型名与密钥');
    }
  }
}

function rulesAnswer(evidence: AiEvidence[]): string {
  if (!evidence.length) return '数据不足：当前没有可引用的指标、日志或事件。请在“体检与闭环”运行一次体检后再问。';
  return `当前没有启用 AI 模型，已使用规则引擎回答。\n\n${evidence.map((e, i) => `${i + 1}. [${e.type}] ${e.excerpt}`).join('\n')}\n\n建议：先在“体检与闭环”处理 bad / warn 项；如需要自然语言解释，在“设置 → AI”启用本地模型。`;
}
