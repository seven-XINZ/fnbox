import http from 'node:http';
import dns from 'node:dns/promises';
import https from 'node:https';
import { URL } from 'node:url';
import { getSettings } from '../core/settings.js';
import { resolveAiCredential } from '../domain/credentials.js';
import { AppError } from '../core/errors.js';

export interface AiMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface AiResult { answer: string; model: string; evidence: Array<{ type: string; ref: string; excerpt: string }>; provider: string }
interface AiEndpoint { name: string; baseUrl: string; model: string; apiKey: string; local: boolean }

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
async function callOpenAi(ep: AiEndpoint, input: AiMessage[]): Promise<AiResult> {
  await assertOutbound(ep.baseUrl, ep.local);
  const r = await postJson(chatEndpoint(ep.baseUrl), { model: ep.model, messages: input, temperature: 0.2 }, { authorization: `Bearer ${ep.apiKey}` }, 20_000) as { choices?: Array<{ message?: { content?: string } }> };
  const answer = r.choices?.[0]?.message?.content;
  if (!answer) throw new AppError('FNBOX_CAPABILITY', `${ep.name} 未返回内容`, '检查模型是否支持对话或更换模型');
  return { answer, model: ep.model, evidence: [], provider: ep.name || 'openai-compatible' };
}
export async function ask(messages: AiMessage[], evidence: Array<{ type: string; ref: string; excerpt: string }>): Promise<AiResult> {
  const s = getSettings();
  if (!s.ai.enabled || s.ai.provider === 'none') {
    return { answer: rulesAnswer(evidence), model: 'rule-engine', evidence, provider: 'none' };
  }
  const system: AiMessage = { role: 'system', content: '你是 fnbox 的诊断助手。只能依据给定证据回答；没有证据就回答“数据不足”。不得建议 root、sudo、改系统文件或绕过用户权限。回答中文优先，并列出证据编号。' };
  const input = [system, ...messages.map((m) => ({ ...m, content: sanitize(m.content) }))];
  if (s.ai.provider === 'local') {
    const base = s.ai.baseUrl.replace(/\/$/, '') || 'http://127.0.0.1:11434';
    await assertOutbound(base, true);
    const r = await postJson(`${base}/api/chat`, { model: s.ai.model || 'qwen2.5:7b', stream: false, messages: input }, {}) as { message?: { content?: string } };
    return { answer: r.message?.content ?? '模型未返回内容', model: s.ai.model, evidence, provider: 'local' };
  }
  const primary: AiEndpoint = { name: s.ai.name || '主模型', baseUrl: s.ai.baseUrl, model: s.ai.model, apiKey: resolveAiCredential('primary'), local: loopbackBase(s.ai.baseUrl) };
  try {
    const r = await callOpenAi(primary, input);
    return { ...r, evidence };
  } catch (e) {
    const first = e instanceof AppError ? `${e.message}（${e.hint}）` : String(e);
    const fb = s.ai.fallback;
    if (!fb.enabled || !fb.baseUrl || !fb.model) throw new AppError('FNBOX_CAPABILITY', `主模型不可用：${first}`, '修正主模型，或启用备用模型');
    try {
      const r = await callOpenAi({ name: fb.name || '备用模型', baseUrl: fb.baseUrl, model: fb.model, apiKey: resolveAiCredential('fallback'), local: loopbackBase(fb.baseUrl) }, input);
      return { ...r, evidence };
    } catch (err2) {
      const second = err2 instanceof AppError ? `${err2.message}（${err2.hint}）` : String(err2);
      throw new AppError('FNBOX_CAPABILITY', `主模型失败：${first}；备用模型失败：${second}`, '检查两个模型的地址、模型名与密钥');
    }
  }
}

function rulesAnswer(evidence: Array<{ type: string; ref: string; excerpt: string }>): string {
  if (!evidence.length) return '数据不足：当前没有可引用的指标、日志或事件。请在“体检与闭环”运行一次体检后再问。';
  return `当前没有启用 AI 模型，已使用规则引擎回答。\n\n${evidence.map((e, i) => `${i + 1}. [${e.type}] ${e.excerpt}`).join('\n')}\n\n建议：先在“体检与闭环”处理 bad / warn 项；如需要自然语言解释，在“设置 → AI”启用本地模型。`;
}
