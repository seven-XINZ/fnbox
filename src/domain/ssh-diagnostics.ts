import type { SshConnectHost } from './ssh-hosts.js';

export interface SshErrorDiagnosis {
  code: string;
  message: string;
  hint: string;
}

function asError(error: unknown): { message: string; level?: string; code?: string } {
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; level?: string; code?: string };
    return {
      message: String(record.message ?? error),
      ...(record.level ? { level: record.level } : {}),
      ...(record.code ? { code: record.code } : {}),
    };
  }
  return { message: String(error ?? 'SSH 连接失败') };
}

export function describeSshError(
  error: unknown,
  host?: Pick<SshConnectHost, 'authType' | 'host' | 'port' | 'username'>,
  allowedMethods: string[] = []
): SshErrorDiagnosis {
  const e = asError(error);
  const raw = e.message || 'SSH 连接失败';
  const methods = allowedMethods.length ? `；服务端允许的认证方式：${allowedMethods.join(', ')}` : '';
  const target = host ? `${host.username}@${host.host}:${host.port}` : 'SSH 主机';

  if (e.level === 'client-authentication' || /All configured authentication methods failed/i.test(raw)) {
    const rootHint = host?.username === 'root'
      ? ' 若服务端配置 PermitRootLogin no，即使凭据正确也会拒绝 root 直连；可先用普通用户登录，再在终端内执行 su 或 sudo。'
      : '';
    const serverOnlyPublicKey = allowedMethods.length > 0
      && !allowedMethods.includes('password')
      && host?.authType === 'password';
    if (serverOnlyPublicKey) {
      return {
        code: 'FNBOX_SSH_AUTH_METHOD',
        message: 'SSH 认证失败：服务端未开放密码登录',
        hint: `${target} 仅允许 ${allowedMethods.join(', ')}。请在编辑主机时改用私钥认证，或在飞牛 SSH 设置中启用密码登录后重试。${rootHint}`,
      };
    }
    if (host?.authType === 'password') {
      return {
        code: 'FNBOX_SSH_AUTH',
        message: 'SSH 密码认证失败',
        hint: `请确认用户名、密码正确，且服务端允许密码登录${methods}。飞牛 NAS 默认可能关闭密码登录；若已关闭，请改用私钥认证。${rootHint}`,
      };
    }
    return {
      code: 'FNBOX_SSH_AUTH',
      message: 'SSH 私钥认证失败',
      hint: `请确认私钥完整、私钥口令正确，且对应公钥已加入远端 authorized_keys${methods}。${rootHint}`,
    };
  }

  if (/Cannot parse privateKey|private key/i.test(raw)) {
    return {
      code: 'FNBOX_SSH_KEY',
      message: 'SSH 私钥格式或口令不正确',
      hint: '请粘贴完整 PEM/OpenSSH 私钥，包含 BEGIN/END 行；带口令的私钥还需填写正确口令。',
    };
  }

  if (/Host key verification failed|host key/i.test(raw)) {
    return {
      code: 'FNBOX_SSH_HOSTKEY',
      message: 'SSH 主机指纹校验失败',
      hint: '首次连接请在弹窗中核对指纹；若指纹已变化，需确认主机重装、密钥轮换或中间人风险后再信任。',
    };
  }

  if (e.code === 'ECONNREFUSED' || /connection refused/i.test(raw)) {
    return {
      code: 'FNBOX_SSH_NETWORK',
      message: 'SSH 端口连接被拒绝',
      hint: `请确认 ${target} 的 SSH 服务已启动、端口正确，且防火墙允许访问。`,
    };
  }

  if (e.code === 'ETIMEDOUT' || /timed out|timeout/i.test(raw)) {
    return {
      code: 'FNBOX_SSH_TIMEOUT',
      message: 'SSH 连接超时',
      hint: `请检查 ${target} 的网络连通性、VPN/内网访问、端口和防火墙规则。`,
    };
  }

  if (e.code === 'ENETUNREACH' || /network is unreachable/i.test(raw)) {
    return {
      code: 'FNBOX_SSH_NETWORK',
      message: 'SSH 网络不可达',
      hint: '请确认 fnbox 所在 NAS 与目标主机在同一可路由网络，或检查 VPN/网关配置。',
    };
  }

  if (e.code === 'EAI_AGAIN' || e.code === 'ENOTFOUND' || /getaddrinfo/i.test(raw)) {
    return {
      code: 'FNBOX_SSH_DNS',
      message: 'SSH 地址解析失败',
      hint: '请检查主机名、DNS 或改用 IP 地址。',
    };
  }

  return {
    code: 'FNBOX_SSH_FAILED',
    message: raw,
    hint: `请检查 ${target} 的地址、端口、网络、SSH 服务和认证凭据。`,
  };
}
