import net from 'node:net';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * fnOS 原生 WebSocket 协议客户端（纯 Node，无第三方依赖）
 * -------------------------------------------------------
 * 协议要点（对齐 fnOS 前端）：
 *   ws://<host>:<port>/websocket?type=main|file
 *   JSON 文本帧 {req, reqid, ...}
 *   敏感请求走 encrypted 外层：{req:"encrypted", iv, rsa, aes, v:1}
 *     rsa = RSA-OAEP-SHA256(32位随机 secret)，aes = AES-256-CBC(内层JSON)
 *   登录后每条报文前缀 HMAC-SHA256 签名（base64）
 *   reqid = 8位hex时间戳 + 16位backId + 4位hex序号（file.* 必需）
 */

const ENCRYPTED_REQS = new Set([
  'user.login',
  'user.loginIntl',
  'user.changePassword',
  'user.add',
  'user.add1000',
  'user.2fa.loginVerify',
  'user.2fa.resetPassword',
]);

const PLAIN_REQS = new Set(['util.crypto.getRSAPub', 'util.getSI']);

/* ==================== 极简 WebSocket ==================== */

class WSClient {
  constructor(host, port, sockType = 'main', timeout = 10000) {
    this.host = host;
    this.port = port;
    this.sockType = sockType;
    this.timeout = timeout;
    this.socket = null;
    this.buf = Buffer.alloc(0);
    this.handshakeDone = false;
    this.onText = () => {};
    this.onClose = () => {};
    this.closed = false;
    this._frag = '';
  }

  connect() {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      const timer = setTimeout(() => {
        this.destroy();
        reject(new Error(`连接 fnOS WebSocket 超时 (${this.host}:${this.port})`));
      }, this.timeout);

      this.socket = net.connect({ host: this.host, port: this.port }, () => {
        this.socket.write(
          `GET /websocket?type=${this.sockType} HTTP/1.1\r\n` +
            `Host: ${this.host}:${this.port}\r\n` +
            `Upgrade: websocket\r\n` +
            `Connection: Upgrade\r\n` +
            `Sec-WebSocket-Key: ${key}\r\n` +
            `Sec-WebSocket-Version: 13\r\n` +
            `User-Agent: fnbox/1.0\r\n\r\n`
        );
      });

      this.socket.on('data', (chunk) => {
        this.buf = Buffer.concat([this.buf, chunk]);
        if (!this.handshakeDone) {
          const idx = this.buf.indexOf('\r\n\r\n');
          if (idx < 0) return;
          const head = this.buf.slice(0, idx).toString('utf8');
          this.buf = this.buf.slice(idx + 4);
          if (!/101/.test(head.split('\r\n')[0] || '')) {
            clearTimeout(timer);
            this.destroy();
            reject(new Error(`WebSocket 握手失败: ${head.split('\r\n')[0]}`));
            return;
          }
          this.handshakeDone = true;
          clearTimeout(timer);
          resolve(this);
        }
        this._drain();
      });

      this.socket.on('error', (e) => {
        clearTimeout(timer);
        if (!this.handshakeDone) reject(e);
      });
      this.socket.on('close', () => {
        this.closed = true;
        this.onClose();
      });
    });
  }

  _drain() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const op = b0 & 0x0f;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2));
        off = 10;
      }
      const masked = (b1 & 0x80) !== 0;
      let mask = null;
      if (masked) {
        if (this.buf.length < off + 4) return;
        mask = this.buf.slice(off, off + 4);
        off += 4;
      }
      if (this.buf.length < off + len) return;
      let payload = this.buf.slice(off, off + len);
      if (masked) {
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      }
      this.buf = this.buf.slice(off + len);

      if (op === 0x1 || op === 0x0) {
        this._frag += payload.toString('utf8');
        if (fin) {
          const text = this._frag;
          this._frag = '';
          try {
            this.onText(text);
          } catch {}
        }
      } else if (op === 0x8) {
        this.destroy();
        return;
      } else if (op === 0x9) {
        this._frame(0xa, payload);
      }
    }
  }

  _frame(opcode, payload) {
    const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
    const mask = crypto.randomBytes(4);
    const head = [];
    head.push(0x80 | opcode);
    if (data.length < 126) head.push(0x80 | data.length);
    else if (data.length < 65536) {
      head.push(0x80 | 126);
      head.push((data.length >> 8) & 0xff, data.length & 0xff);
    } else {
      head.push(0x80 | 127);
      const be = Buffer.alloc(8);
      be.writeBigUInt64BE(BigInt(data.length));
      head.push(...be);
    }
    head.push(...mask);
    const masked = Buffer.from(data);
    for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
    return Buffer.concat([Buffer.from(head), masked]);
  }

  send(text) {
    if (!this.socket || this.closed) throw new Error('WebSocket 未连接');
    this.socket.write(this._frame(0x1, text));
  }

  destroy() {
    this.closed = true;
    try {
      this.socket?.destroy();
    } catch {}
  }
}

/* ==================== 业务客户端 ==================== */

export class FnOSClient {
  constructor(host, port = 5666, timeout = 10000) {
    this.host = host;
    this.port = port;
    this.timeout = timeout;
    this.ws = null;
    this.si = '';
    this.token = '';
    this.longToken = '';
    this.hmacKey = null;
    this.did = '';
    this.backId = '0'.repeat(16);
    this.secret = Array.from({ length: 32 }, () =>
      'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[Math.floor(Math.random() * 62)]
    ).join('');
    this.aesKey = Buffer.from(this.secret, 'utf8');
    this.iv = crypto.randomBytes(16);
    this.rsaKey = null;
    this.pending = new Map();
    this.seq = 0;
    this.sockType = 'main';
  }

  get connected() {
    return !!this.ws && !this.ws.closed;
  }

  async connect(sockType = 'main') {
    this.sockType = sockType;
    this.ws = new WSClient(this.host, this.port, sockType, this.timeout);
    this.ws.onText = (t) => this._onText(t);
    this.ws.onClose = () => this._failAll('连接已断开');
    await this.ws.connect();
    return this;
  }

  _failAll(msg) {
    for (const [, slot] of this.pending) {
      clearTimeout(slot.timer);
      slot.reject(new Error(msg));
    }
    this.pending.clear();
  }

  _onText(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    const reqid = msg.reqid;
    const slot = this.pending.get(reqid);
    if (!slot) return;
    if (msg.result === 'doing') return; // 中间帧，保留等待
    clearTimeout(slot.timer);
    this.pending.delete(reqid);
    const ok = msg.result === undefined || ['suc', 'succ', 'success', 'ok'].includes(msg.result);
    if (!ok) {
      slot.reject(
        Object.assign(new Error(`请求 ${slot.req} 失败: ${msg.result || 'unknown'} errno=${msg.errno ?? ''} ${msg.errmsg || msg.msg || ''}`), {
          errno: msg.errno,
          response: msg,
        })
      );
    } else {
      slot.resolve(msg.data !== undefined ? msg.data : msg);
    }
  }

  _nextReqid() {
    this.seq += 1;
    return (
      Math.floor(Date.now() / 1000).toString(16).padStart(8, '0') +
      this.backId +
      this.seq.toString(16).padStart(4, '0')
    );
  }

  _sendRaw(payload) {
    let text = JSON.stringify(payload);
    if (this.hmacKey) {
      const sig = crypto.createHmac('sha256', this.hmacKey).update(text, 'utf8').digest('base64');
      text = sig + text;
    }
    this.ws.send(text);
  }

  _wrapEncrypted(msg) {
    if (!this.rsaKey) throw new Error('尚未获取 RSA 公钥');
    msg.si = this.si;
    const rsa = crypto.publicEncrypt(
      { key: this.rsaKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      Buffer.from(this.secret, 'utf8')
    );
    const cipher = crypto.createCipheriv('aes-256-cbc', this.aesKey, this.iv);
    let enc = cipher.update(JSON.stringify(msg), 'utf8', 'base64');
    enc += cipher.final('base64');
    return {
      req: 'encrypted',
      iv: this.iv.toString('base64'),
      rsa: rsa.toString('base64'),
      aes: enc,
      v: 1,
    };
  }

  _decryptMaybe(data) {
    if (typeof data !== 'string') return data;
    try {
      const decipher = crypto.createDecipheriv('aes-256-cbc', this.aesKey, this.iv);
      let dec = decipher.update(data, 'base64', 'utf8');
      dec += decipher.final('utf8');
      return JSON.parse(dec);
    } catch {
      return data;
    }
  }

  call(req, params = {}, opts = {}) {
    if (!this.connected) return Promise.reject(new Error('WebSocket 未连接'));
    const reqid = this._nextReqid();
    let msg = { reqid, req, ...params };
    const encrypt = opts.encrypt;
    if (PLAIN_REQS.has(req)) {
      // 明文直通
    } else if (encrypt === true || (encrypt !== false && ENCRYPTED_REQS.has(req))) {
      msg = this._wrapEncrypted(msg);
      msg.reqid = reqid;
    } else {
      if (this.token) msg.token = this.token;
      if (this.si) msg.si = this.si;
    }
    const timeout = opts.timeout || this.timeout;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqid);
        reject(new Error(`请求 ${req} 超时 (${timeout}ms)`));
      }, timeout);
      this.pending.set(reqid, { resolve, reject, timer, req });
      try {
        this._sendRaw(msg);
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(reqid);
        reject(e);
      }
    });
  }

  async getRsaPub() {
    const data = await this.call('util.crypto.getRSAPub');
    if (!data || !data.pub) throw new Error('获取 RSA 公钥失败');
    this.si = data.si || '';
    this.rsaKey = data.pub;
    return data.pub;
  }

  async getSi() {
    const data = await this.call('util.getSI');
    if (data && data.si) this.si = data.si;
    return data;
  }

  async login(username, password, deviceName = 'fnbox') {
    await this.getRsaPub();
    if (!this.did) this.did = crypto.randomBytes(16).toString('hex');
    let data = await this.call('user.login', {
      user: username,
      password,
      stay: 1,
      deviceName,
      deviceType: 'Browser',
      did: this.did,
    });
    data = this._decryptMaybe(data);
    if (data && typeof data === 'object') {
      this.token = data.token || data.sid || '';
      this.longToken = data.longToken || '';
      if (data.backId) {
        this.backId = String(data.backId).padEnd(16, '0').slice(0, 16);
        this.seq = 0;
      }
      if (data.secret) {
        try {
          const decipher = crypto.createDecipheriv('aes-256-cbc', this.aesKey, this.iv);
          let raw = decipher.update(data.secret, 'base64');
          raw = Buffer.concat([raw, decipher.final()]);
          // 去 PKCS7 填充
          const pad = raw[raw.length - 1];
          this.hmacKey = raw.slice(0, raw.length - (pad >= 1 && pad <= 16 ? pad : 0));
        } catch (e) {
          // 某些版本 secret 明文
          if (typeof data.secret === 'string' && data.secret.length >= 16) this.hmacKey = Buffer.from(data.secret, 'utf8');
        }
      }
      if (!this.hmacKey) this.hmacKey = Buffer.from(this.secret, 'utf8');
    }
    return data;
  }

  async tokenLogin(longToken, hmacKey) {
    if (hmacKey) this.hmacKey = hmacKey;
    await this.getSi();
    if (!this.did) this.did = crypto.randomBytes(16).toString('hex');
    let data = await this.call('user.tokenLogin', {
      token: longToken,
      deviceType: 'Browser',
      deviceName: 'fnbox',
      did: this.did,
    });
    data = this._decryptMaybe(data);
    if (data && data.token) this.token = data.token;
    if (data && data.backId) this.backId = String(data.backId).padEnd(16, '0').slice(0, 16);
    if (!this.longToken) this.longToken = longToken;
    return data;
  }

  /* ---------- 业务接口 ---------- */
  userInfo() {
    return this.call('user.info');
  }
  userList() {
    return this.call('user.list');
  }
  storBasic() {
    return this.call('stor.general.getStorBasic');
  }
  appList() {
    return this.call('appcgi.sac.entry.v1.appStoreList');
  }
  dockerList() {
    return this.call('appcgi.sac.entry.v1.dockerList');
  }
  entryList() {
    return this.call('appcgi.sac.entry.v1.getEntryList');
  }
  fileList(p) {
    return this.call('file.ls', p ? { path: p } : {});
  }
  fileMkdir(p) {
    return this.call('file.mkdir', { path: p });
  }
  fileRename(p, newName) {
    return this.call('file.rename', { path: p, newName });
  }
  fileRemove(files) {
    return this.call('file.rm', { files, moveToTrashbin: true });
  }

  close() {
    this._failAll('连接已关闭');
    this.ws?.destroy();
    this.ws = null;
  }
}

/* ==================== 令牌持久化 ==================== */

export function tokenPath(dir, host, port) {
  return path.join(dir, `${String(host).replace(/[^\w.\-]/g, '_')}_${port}_token.json`);
}

export function loadToken(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function saveToken(file, client) {
  const obj = {
    host: client.host,
    port: client.port,
    token: client.token,
    long_token: client.longToken,
    did: client.did,
    backId: client.backId,
    ts: Date.now(),
  };
  if (client.hmacKey) obj.hmac_key = Buffer.from(client.hmacKey).toString('base64');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
}

export function dropToken(file) {
  try {
    fs.unlinkSync(file);
  } catch {}
}
