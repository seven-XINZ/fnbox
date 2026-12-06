export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/fnos/status',
      handler: async (req, res) => ctx.json(res, { ok: true, ...ctx.fnos.status() }),
    },
    {
      method: 'POST',
      path: '/api/fnos/test',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const host = String(body.host || '').trim();
        if (!/^[a-zA-Z0-9._\-:]+$/.test(host) || host.length > 200) throw Object.assign(new Error('NAS 地址无效'), { status: 400 });
        const port = Number(body.port || 5666);
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw Object.assign(new Error('端口无效'), { status: 400 });
        if (!body.username || !body.password) throw Object.assign(new Error('请填写用户名与密码'), { status: 400 });
        const result = await ctx.fnos.test({ host, port, username: String(body.username), password: String(body.password), save: false }).catch((e) => {
          throw Object.assign(new Error(`连接失败：${e.message}`), { status: 502 });
        });
        ctx.json(res, { ok: true, ...result });
      },
    },
    {
      method: 'POST',
      path: '/api/fnos/connect',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const host = String(body.host || '').trim();
        if (!/^[a-zA-Z0-9._\-:]+$/.test(host) || host.length > 200) throw Object.assign(new Error('NAS 地址无效'), { status: 400 });
        const port = Number(body.port || 5666);
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        if (!username || !password) throw Object.assign(new Error('请填写用户名与密码'), { status: 400 });
        const result = await ctx.fnos.test({ host, port, username, password, save: true }).catch((e) => {
          throw Object.assign(new Error(`连接失败：${e.message}`), { status: 502 });
        });
        ctx.fnos.saveCreds({ host, port, username, password, save: body.save !== false });
        ctx.fnos.disconnect();
        ctx.audit('连接 fnOS', `${host}:${port} 用户 ${username}`);
        ctx.json(res, { ok: true, ...result, status: ctx.fnos.status() });
      },
    },
    {
      method: 'POST',
      path: '/api/fnos/disconnect',
      handler: async (req, res) => {
        ctx.fnos.disconnect();
        ctx.audit('断开 fnOS', '');
        ctx.json(res, { ok: true, status: ctx.fnos.status() });
      },
    },
    {
      method: 'GET',
      path: '/api/fnos/apps',
      handler: async (req, res) => {
        try {
          const data = await ctx.fnos.withClient((c) => c.appList());
          ctx.json(res, { ok: true, list: data.list || [] });
        } catch (e) {
          throw Object.assign(new Error(e.message), { status: 503 });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/fnos/entries',
      handler: async (req, res) => {
        try {
          const data = await ctx.fnos.withClient((c) => c.entryList());
          ctx.json(res, { ok: true, list: data.list || [] });
        } catch (e) {
          throw Object.assign(new Error(e.message), { status: 503 });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/fnos/users',
      handler: async (req, res) => {
        try {
          const data = await ctx.fnos.withClient((c) => c.userList());
          ctx.json(res, { ok: true, list: data.users || [] });
        } catch (e) {
          throw Object.assign(new Error(e.message), { status: 503 });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/fnos/storage',
      handler: async (req, res) => {
        try {
          const data = await ctx.fnos.withClient((c) => c.storBasic());
          ctx.json(res, { ok: true, data });
        } catch (e) {
          throw Object.assign(new Error(e.message), { status: 503 });
        }
      },
    },
  ];
}
