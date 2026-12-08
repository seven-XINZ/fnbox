import { run as runExternal } from './exec.js';
import { rootEnabled, rootState, requireRoot } from './privilege.js';

/**
 * 运行身份（1.5.0）：
 * - 应用由 fpk/config/privilege 固定以 root 运行，不再写 /etc/sudoers.d/fnbox；
 * - 不再接收、保存或校验 root 密码；
 * - 本模块只保留只读状态查询与受 exec.js 约束的 root 命令执行。
 *
 * 所有外部命令仍必须经过 server/lib/exec.js 白名单，不允许任意 shell。
 */
export function rootStatus() {
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  return {
    configured: uid === 0,
    enabled: rootEnabled(),
    processRoot: rootState().processRoot,
    username: 'root',
    uid,
    updatedAt: null,
    method: 'process',
    readOnly: true,
  };
}

export async function setRootAuth() {
  throw Object.assign(new Error('1.5.0 起 fnbox 以 root 运行，不再需要 sudoers 授权或 root 密码'), { status: 410, code: 'ROOTAUTH_REMOVED' });
}

export async function clearRootAuth() {
  return rootStatus();
}

export async function runAsRoot(_dir, command, args = [], { input = '', timeout = 20000 } = {}) {
  requireRoot('执行 root 命令');
  const st = rootStatus();
  if (!st.configured) {
    throw Object.assign(new Error('fnbox 未以 root 运行，拒绝执行系统级操作'), { status: 403, code: 'ROOT_REQUIRED' });
  }
  let r;
  try {
    r = await runExternal(command, args, { input, timeout, maxBuffer: 16 * 1024 * 1024 });
  } catch (e) {
    throw Object.assign(new Error(e.message), { status: 400, code: 'COMMAND_REJECTED' });
  }
  if (!r.ok) {
    throw Object.assign(new Error((r.stderr || r.stdout || 'root 命令执行失败').trim().slice(0, 220)), { status: 500, code: 'ROOT_EXEC_FAILED' });
  }
  return r;
}

export async function testRootAuth() {
  const st = rootStatus();
  if (!st.configured) throw Object.assign(new Error('fnbox 未以 root 运行（uid 不是 0）'), { status: 400, code: 'ROOT_INVALID' });
  return { ok: true, uid: st.uid, method: 'process' };
}

export function validateOnePanelAction(action) {
  return ['start', 'stop', 'restart', 'uninstall'].includes(String(action));
}
