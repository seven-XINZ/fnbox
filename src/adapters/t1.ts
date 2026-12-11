import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import { T1_SOCKET, APP_NAME, LANGUAGE } from '../config.js';
import { AppError } from '../core/errors.js';

const PLATFORM: Record<number, string> = {
  1000000: '飞牛服务异常，稍后重试',
  1000001: '登录已失效，请重新打开 fnbox',
  1000002: '应用权限或 Scope 不足，请在飞牛应用设置中补充',
  1000030: '请求不合法或路径不支持',
  1000300: '目标应用未安装',
  1000701: '路径不存在',
  1003103: '应用权限校验失败',
  1003201: '管理员关闭了普通用户授权',
  200001: '参数不合法',
  200003: '无权限，先检查 Scope 与令牌',
  200004: '未认证',
  200005: '接口不存在，检查 req 拼写与系统版本',
  200006: '飞牛服务内部错误',
};
interface T1Response { reqId?: string; code?: number; msg?: string; data?: unknown }

function call(reqName: string, data: Record<string, unknown>, timeoutMs = 8000): Promise<unknown> {
  const token = process.env.TRIM_API_TOKEN ?? '';
  if (!token) throw new AppError('FNBOX_CAPABILITY', '开放 API token 不可用', '请从飞牛桌面启动 fnbox，或检查应用权限');
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ reqId: crypto.randomUUID(), req: reqName, appName: APP_NAME, data });
    const req = http.request({
      socketPath: T1_SOCKET, path: '/api/v1/trimapp', method: 'POST', timeout: timeoutMs,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'content-length': Buffer.byteLength(body) },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(text) as T1Response;
          if (parsed.code !== 0) {
            reject(new AppError('FNBOX_CAPABILITY', parsed.msg || `开放 API 返回 code=${parsed.code}`, `${PLATFORM[parsed.code ?? -1] ?? '检查 Scope 与飞牛系统版本'}（平台码 ${parsed.code}）`));
          } else resolve(parsed.data);
        } catch { reject(new AppError('FNBOX_INTERNAL', '开放 API 返回非 JSON', '检查 trim_open_gateway_apiscope 服务')); }
      });
    });
    req.on('timeout', () => req.destroy(new AppError('FNBOX_CAPABILITY', '开放 API 超时', '稍后重试或检查 fnOS 服务状态')));
    req.on('error', (e) => reject(new AppError('FNBOX_CAPABILITY', `开放 API 不可达：${e.message}`, '确认 /var/run/trim_open_gateway_apiscope.socket 存在')));
    req.end(body);
  });
}

export const t1 = {
  available(): boolean { return Boolean(process.env.TRIM_API_TOKEN) && fs.existsSync(T1_SOCKET); },
  callTrimApp(reqName: string, data: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<unknown> {
    return call(reqName, data, timeoutMs);
  },
  platform(): Promise<unknown> { return call('trim.system.getPlatformConfig', {}); },
  sharedFolders(): Promise<unknown> { return call('trim.file.getSharedAccessibleFolders', {}); },
  userFolders(uid: string): Promise<unknown> { return call('trim.file.getUserAccessibleFolders', { uid }); },
  checkAcl(uid: string, paths: string[]): Promise<unknown> { return call('trim.file.checkUserACL', { uid, path: paths }); },
  convert(paths: string[], language = LANGUAGE): Promise<unknown> { return call('trim.file.convertPath', { path: paths, language }); },
  deleteShared(path: string): Promise<unknown> { return call('trim.file.delSharedAccessibleFolder', { path }); },
  deleteUser(uid: string, path: string): Promise<unknown> { return call('trim.file.delUserAccessibleFolder', { uid, path }); },
};
