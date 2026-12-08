import fs from 'node:fs';
import path from 'node:path';
import { FnOSClient, loadToken, saveToken, dropToken, tokenPath } from './fnosws.js';
import { readJson, writeJson } from './util.js';

/**
 * fnOS 连接管理器：复用连接、令牌优先、失败回退账密。
 */
export class FnOSManager {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.credFile = path.join(dataDir, 'fnos-cred.json');
    this.tokenDir = path.join(dataDir, 'tokens');
    this.client = null;
    this.lastUse = 0;
    this.lastError = '';
    this.identity = null;
    // 仅存进程内存：登录时记住 fnOS 账号，供原生防护等本机 RPC 使用；绝不落盘。
    this.sessionCred = null;
  }

  creds() {
    const saved = readJson(this.credFile, {}) || {};
    return {
      host: saved.host || process.env.FNOS_HOST || '',
      port: Number(saved.port || process.env.FNOS_PORT || 5666),
      username: saved.username || process.env.FNOS_USERNAME || '',
      password: saved.password || process.env.FNOS_PASSWORD || '',
      save: saved.save !== false,
    };
  }

  saveCreds(c) {
    const obj = { host: c.host, port: Number(c.port) || 5666, username: c.username || '', save: c.save !== false };
    if (c.save !== false && c.password) obj.password = c.password;
    fs.mkdirSync(this.dataDir, { recursive: true });
    writeJson(this.credFile, obj);
    try {
      fs.chmodSync(this.credFile, 0o600);
    } catch {}
  }

  configured() {
    const c = this.creds();
    return !!(c.host && c.username && c.password);
  }

  effectiveCreds() {
    const c = this.creds();
    if (c.host && c.username && c.password) return c;
    if (this.sessionCred) return { ...this.sessionCred, save: false };
    return { ...c, host: c.host || this.nativeHost(), save: false };
  }

  /** 原生 fPK 运行在 fnOS 上时，默认用本机 fnOS 私有接口校验账号，无需用户先配“服务账号”。 */
  nativeHost() {
    if (process.env.FNBOX_FNOS_HOST) return String(process.env.FNBOX_FNOS_HOST).trim();
    try {
      if (fs.existsSync('/usr/trim') || fs.existsSync('/usr/trim/bin/trim_app_center')) return '127.0.0.1';
    } catch {}
    return '';
  }

  authHost() {
    return this.creds().host || this.nativeHost();
  }

  authAvailable() {
    return !!this.authHost();
  }

  tokenFile(c) {
    return tokenPath(this.tokenDir, c.host, c.port);
  }

  async ensure(cfg = null) {
    const c = cfg || this.effectiveCreds();
    if (!c.host) throw new Error('尚未配置 fnOS 地址');
    if (this.client && this.client.connected && Date.now() - this.lastUse < 90000) {
      this.lastUse = Date.now();
      return this.client;
    }
    if (this.client) {
      try {
        this.client.close();
      } catch {}
      this.client = null;
    }

    const client = new FnOSClient(c.host, Number(c.port) || 5666, 10000);
    await client.connect('main');

    const tf = this.tokenFile(c);
    const saved = loadToken(tf);
    if (saved) {
      client.did = saved.did || '';
      if (saved.long_token) {
        try {
          client.backId = String(saved.backId || '0'.repeat(16));
          const hmac = saved.hmac_key ? Buffer.from(saved.hmac_key, 'base64') : null;
          await client.tokenLogin(saved.long_token, hmac);
          this.client = client;
          this.lastUse = Date.now();
          this.identity = { host: c.host, port: c.port, viaToken: true };
          return client;
        } catch (e) {
          try {
            client.close();
          } catch {}
          dropToken(tf);
        }
      }
    }

    if (!c.username || !c.password) {
      try {
        client.close();
      } catch {}
      throw new Error('登录令牌已失效，且未配置账号密码');
    }

    const fresh = this.client === client ? client : new FnOSClient(c.host, Number(c.port) || 5666, 10000);
    if (fresh !== client) await fresh.connect('main');
    await fresh.login(c.username, c.password);
    if (c.save !== false && fresh.longToken) saveToken(tf, fresh);
    this.client = fresh;
    this.lastUse = Date.now();
    this.identity = { host: c.host, port: c.port, viaToken: false };
    return fresh;
  }

  async withClient(fn) {
    let err = null;
    for (let i = 0; i < 2; i++) {
      try {
        const cli = await this.ensure();
        this.lastUse = Date.now();
        return await fn(cli);
      } catch (e) {
        err = e;
        const c = this.effectiveCreds();
        if (i === 0 && /token|登录|超时|断开|未连接/i.test(String(e.message))) {
          dropToken(this.tokenFile(c));
          try {
            this.client?.close();
          } catch {}
          this.client = null;
          continue;
        }
        break;
      }
    }
    this.lastError = String(err && err.message);
    throw err;
  }

  /**
   * 以指定 fnOS 账号登录，仅用于校验「谁是管理员」。
   * 使用临时连接，不保存令牌、不影响面板自身的服务账号会话。
   */
  async loginAs(username, password) {
    const c = this.creds();
    const host = c.host || this.nativeHost();
    if (!host) throw Object.assign(new Error('尚未配置 fnOS 地址与管理员账号'), { status: 400 });
    const client = new FnOSClient(host, Number(c.port) || 5666, 8000);
    await client.connect('main');
    try {
      await client.login(username, password, 'fnbox-Web');
      this.sessionCred = { host, port: Number(c.port) || 5666, username, password };
      const info = (await client.userInfo()) || {};
      const adminFlag = (obj) => {
        if (!obj || typeof obj !== 'object') return undefined;
        for (const k of ['is_admin', 'isAdmin', 'admin', 'is_superuser', 'isSuperuser']) {
          if (obj[k] !== undefined) return [true, 1, '1', 'true', 'admin', 'administrator', 'superuser'].includes(String(obj[k]).toLowerCase());
        }
        const role = String(obj.role || obj.user_type || obj.type || '').toLowerCase();
        if (role) return ['admin', 'administrator', 'superuser', 'owner'].includes(role);
        return undefined;
      };
      let admin = adminFlag(info);
      if (admin === undefined && info.user && typeof info.user === 'object') admin = adminFlag(info.user);
      if (admin === undefined) {
        try {
          const list = await client.userList();
          const users = list.users || list.list || [];
          const me = users.find((x) => [x.user, x.username, x.name].includes(username));
          admin = !!(me && adminFlag(me) === true);
        } catch {}
      }
      const uname = typeof info.user === 'string' ? info.user : info.user?.username || info.username || username;
      return { user: uname, uid: info.uid, admin: admin === true, host };
    } finally {
      try {
        client.close();
      } catch {}
    }
  }

  async test(cfg) {
    const client = new FnOSClient(cfg.host, Number(cfg.port) || 5666, 10000);
    await client.connect('main');
    try {
      await client.login(cfg.username, cfg.password);
      const info = await client.userInfo();
      let apps = null;
      try {
        apps = await client.entryList();
      } catch {}
      if (cfg.save !== false && client.longToken) saveToken(this.tokenFile(cfg), client);
      return { ok: true, user: info, apps: Array.isArray(apps?.list) ? apps.list.length : 0 };
    } finally {
      client.close();
    }
  }

  disconnect() {
    try {
      this.client?.close();
    } catch {}
    this.client = null;
    const c = this.creds();
    if (c.host) dropToken(this.tokenFile(c));
    this.identity = null;
    this.lastError = '';
  }

  status() {
    const c = this.creds();
    return {
      configured: !!(c.host && c.username),
      authAvailable: !!this.authHost(),
      native: !!this.nativeHost() && !c.host,
      connected: !!(this.client && this.client.connected),
      host: c.host || this.nativeHost(),
      port: c.port,
      username: c.username,
      passwordSet: !!c.password,
      viaToken: !!(this.identity && this.identity.viaToken),
      tokenPath: c.host ? this.tokenFile(c) : '',
      lastError: this.lastError,
    };
  }
}
