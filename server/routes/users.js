import fs from 'node:fs';
import { sh } from '../lib/util.js';

function localUsers(groupList = []) {
  const users = [];
  const admins = new Set((groupList.find((g) => g.name === 'Administrators')?.members) || []);
  try {
    const passwd = fs.readFileSync('/etc/passwd', 'utf8').split('\n');
    for (const line of passwd) {
      const [name, , uid, gid, gecos, home, shell] = line.split(':');
      if (!name) continue;
      const id = Number(uid);
      // 只展示飞牛普通/管理员账号；过滤 root、daemon、nobody 等系统与服务账号
      if (!(id >= 1000 && id < 60000)) continue;
      users.push({ user: name, uid: id, gid: Number(gid), gecos: gecos || '', home: home || '', shell: shell || '', admin: admins.has(name) });
    }
  } catch {}
  return users;
}

function groups() {
  const out = [];
  try {
    for (const line of fs.readFileSync('/etc/group', 'utf8').split('\n')) {
      const [name, , gid, members] = line.split(':');
      if (!name) continue;
      out.push({ name, gid: Number(gid), members: members ? members.split(',').filter(Boolean) : [] });
    }
  } catch {}
  return out;
}

function visibleGroups(groupList, userList) {
  const humans = new Set(userList.map((u) => u.user));
  return groupList.filter((g) => (g.gid >= 1000 && g.gid < 60000) || g.members.some((m) => humans.has(m)));
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/users',
      handler: async (req, res) => {
        const st = ctx.fnos.status();
        if (st.configured) {
          try {
            const data = await ctx.fnos.withClient(async (c) => {
              const list = await c.userList();
              const me = await c.userInfo().catch(() => null);
              return { list, me };
            });
            ctx.json(res, {
              ok: true,
              source: 'fnos',
              users: (data.list.users || []).map((u) => ({
                user: u.user,
                uid: u.uid,
                admin: !!u.admin,
                groups: u.groups || [],
                online: !!u.online,
              })),
              current: data.me,
            });
            return;
          } catch (e) {
            const localGroupList = groups();
            const localUserList = localUsers(localGroupList);
            ctx.json(res, {
              ok: true,
              source: 'local',
              nativeAuth: ctx.fnos.status().authAvailable,
              reason: `fnOS 接口不可用：${e.message}；展示本机飞牛账号（只读）`,
              users: localUserList,
              groups: visibleGroups(localGroupList, localUserList),
            });
            return;
          }
        }
        const localGroupList = groups();
        const localUserList = localUsers(localGroupList);
        const nativeAuth = st.authAvailable;
        ctx.json(res, {
          ok: true,
          source: 'local',
          nativeAuth,
          reason: nativeAuth ? '飞牛账号已验证；本机账号列表只读，更多用户属性需连接 fnOS user.list' : '尚未连接 fnOS 原生接口，展示本机飞牛账号（只读）',
          users: localUserList,
          groups: visibleGroups(localGroupList, localUserList),
        });
      },
    },
    {
      method: 'GET',
      path: '/api/users/current',
      handler: async (req, res, _p, { session }) => {
        const st = ctx.fnos.status();
        if (session && session.user) {
          ctx.json(res, { ok: true, source: 'session', user: { user: session.user, admin: session.role === 'admin', role: session.role } });
          return;
        }
        if (!st.configured) {
          ctx.json(res, { ok: true, source: 'local', user: { user: process.env.USER || 'fnbox', uid: typeof process.getuid === 'function' ? process.getuid() : -1 } });
          return;
        }
        try {
          const me = await ctx.fnos.withClient((c) => c.userInfo());
          ctx.json(res, { ok: true, source: 'fnos', user: me });
        } catch (e) {
          ctx.json(res, { ok: true, source: 'local', reason: e.message, user: { user: process.env.USER || 'fnbox' } });
        }
      },
    },
    {
      method: 'POST',
      path: '/api/users/:name/password',
      handler: async (req, res, p) => {
        if (!ctx.fnos.status().configured) throw Object.assign(new Error('需要连接 fnOS 原生接口才能修改用户密码'), { status: 503 });
        const body = await ctx.readJson(req);
        if (!body.password) throw Object.assign(new Error('缺少新密码'), { status: 400 });
        await ctx.fnos.withClient((c) => c.call('user.changePassword', { user: p.name, password: body.password }));
        ctx.audit('修改用户密码', p.name);
        ctx.json(res, { ok: true });
      },
    },
  ];
// eslint-disable-line
}
