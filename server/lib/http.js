import fs from 'node:fs';

export function sendJson(res, obj, status = 200) {
  if (res.headersSent) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

export function sendError(res, err) {
  const status = (err && err.status) || 500;
  const message = (err && err.message) || '内部错误';
  const raw = String((err && err.code) || 'ERROR');
  const code = raw.replace(/[^A-Za-z0-9_]/g, '_').toUpperCase();
  const extra = {};
  for (const key of ['rollback', 'planId', 'confirm', 'expiresAt']) {
    if (err && err[key] !== undefined) extra[key] = err[key];
  }
  sendJson(res, { ok: false, data: null, error: message, message, code, fixHint: (err && err.fixHint) || '', ...extra }, status);
}

export function sendText(res, text, status = 200, type = 'text/plain; charset=utf-8') {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(text);
}

export function readJson(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('JSON 解析失败'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

/** 把请求体流式写入文件（大文件上传） */
export function pipeToFile(req, file, maxBytes = 8 * 1024 ** 3) {
  return new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(file);
    let size = 0;
    let done = false;
    const fail = (e) => {
      if (done) return;
      done = true;
      ws.destroy();
      fs.promises.unlink(file).catch(() => {});
      reject(e);
    };
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) req.destroy();
    });
    req.on('error', fail);
    ws.on('error', fail);
    ws.on('finish', () => {
      if (done) return;
      done = true;
      resolve(size);
    });
    req.pipe(ws);
  });
}

export function sseStart(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  return {
    send(event, data, id) {
      if (res.writableEnded) return;
      res.write(`${id ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    end() {
      try {
        res.end();
      } catch {}
    },
  };
}
