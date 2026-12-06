import * as proc from '../lib/proc.js';
import { bytes } from '../lib/util.js';

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/checkup',
      handler: async (req, res) => {
        const checks = [];
        const add = (name, level, detail, advice = '') => checks.push({ name, level, detail, advice });
        const caps = await ctx.caps();
        const mem = proc.memInfo();
        const load = proc.loadAvg();
        const cores = (await import('node:os')).cpus().length;

        // 负载
        if (load.one > cores * 1.0) add('系统负载', 'bad', `1 分钟负载 ${load.one}，超过 ${cores} 核`, '检查高占用进程或减少并发任务');
        else if (load.one > cores * 0.7) add('系统负载', 'warn', `1 分钟负载 ${load.one}（${cores} 核）`, '关注是否有突发任务');
        else add('系统负载', 'ok', `1 分钟负载 ${load.one}（${cores} 核）`);

        // 内存
        if (mem.pct >= 90) add('内存', 'bad', `已用 ${mem.pct}%（${bytes(mem.used)} / ${bytes(mem.total)}）`, '考虑关闭闲置容器或增加内存');
        else if (mem.pct >= 80) add('内存', 'warn', `已用 ${mem.pct}%`, '观察趋势');
        else add('内存', 'ok', `已用 ${mem.pct}%（${bytes(mem.used)} / ${bytes(mem.total)}）`);

        // 存储
        let volBad = false;
        for (const m of proc.diskUsage()) {
          const st = proc.statfs(m.mount);
          if (!st || st.total < 1024 ** 3) continue;
          if (st.pct >= 95) {
            add(`存储 ${m.mount}`, 'bad', `使用率 ${st.pct}%，剩余 ${bytes(st.free)}`, '立即清理或扩容');
            volBad = true;
          } else if (st.pct >= 85) {
            add(`存储 ${m.mount}`, 'warn', `使用率 ${st.pct}%，剩余 ${bytes(st.free)}`, '建议清理回收站与闲置镜像');
            volBad = true;
          }
        }
        if (!volBad) add('存储空间', 'ok', '各卷使用率正常');

        // 温度
        const hot = proc.temps()[0];
        if (hot) {
          if (hot.celsius >= 80) add('温度', 'bad', `${hot.name} ${hot.celsius}°C`, '检查散热与风扇');
          else if (hot.celsius >= 70) add('温度', 'warn', `${hot.name} ${hot.celsius}°C`, '留意通风');
          else add('温度', 'ok', `${hot.name} ${hot.celsius}°C`);
        } else add('温度', 'info', '未读取到温度传感器', '部分虚拟化环境不暴露温度');

        // Docker
        if (caps.docker && caps.docker.version) add('Docker', 'ok', `运行中 v${caps.docker.version}`);
        else add('Docker', 'info', '未检测到 Docker 守护进程', '如需容器管理请在应用中心安装 Docker');

        // SMART
        if (caps.smartctl) add('SMART', 'ok', 'smartctl 可用，可在「存储」页查看硬盘健康');
        else add('SMART', 'info', '未安装 smartctl', '在 fnOS 应用中心安装 smartmontools 后可读硬盘 SMART');

        // fnOS 原生接口 / 本机认证
        const st = ctx.fnos.status();
        if (st.connected) add('fnOS 原生接口', 'ok', `已连接 ${st.host}:${st.port}${st.viaToken ? '（令牌免密）' : ''}`);
        else if (st.configured) add('fnOS 原生接口', 'warn', `已配置但未连接：${st.lastError || '未建立会话'}`, '到「设置 → fnOS 连接」重新测试');
        else if (st.authAvailable) add('fnOS 原生接口', 'ok', '本机 fnOS 账号验证可用（无需远程连接配置）');
        else add('fnOS 原生接口', 'info', '未配置', '配置后可读取用户、应用、系统入口与存储池详情');

        // 访问保护：本机密码或飞牛原生账号都算已保护
        if (ctx.authEnabled()) add('访问保护', 'ok', '已启用访问密码');
        else if (st.authAvailable) add('访问保护', 'ok', '已启用飞牛账号登录');
        else add('访问保护', 'warn', '未设置访问密码', '内网可信可忽略；多人共用建议开启');

        // 授权目录
        const roots = ctx.roots();
        if (roots.length) add('文件授权', 'ok', `${roots.length} 个目录可用`);
        else add('文件授权', 'warn', '无可用授权目录', '在「应用设置 → 可访问的文件」中授权');

        // 计划任务
        const tasks = ctx.store.get('tasks') || [];
        const failed = tasks.filter((t) => t.lastStatus === 'failed');
        if (failed.length) add('计划任务', 'warn', `${failed.length} 个任务上次执行失败`, '到「计划任务」查看输出');
        else add('计划任务', 'ok', `${tasks.length} 个任务，无失败记录`);

        // 告警
        const alerts = ctx.store.get('alerts');
        const unread = (alerts.events || []).filter((e) => !e.read).length;
        if (unread > 5) add('告警', 'warn', `${unread} 条未读告警`, '到「告警中心」查看');
        else add('告警', 'ok', unread ? `${unread} 条未读` : '无未读告警');

        const bad = checks.filter((c) => c.level === 'bad').length;
        const warn = checks.filter((c) => c.level === 'warn').length;
        const ok = checks.filter((c) => c.level === 'ok').length;
        const score = Math.max(0, Math.round((ok * 100 + warn * 60) / Math.max(1, checks.length)));
        ctx.json(res, {
          ok: true,
          checks,
          summary: { bad, warn, ok, total: checks.length },
          score,
          level: bad ? 'bad' : warn ? 'warn' : 'ok',
          at: Date.now(),
        });
      },
    },
  ];
}
