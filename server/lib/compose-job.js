/** 把 compose 动作纳入 Job，提供阶段进度与增量日志。 */
import { start as startCommand } from './exec.js';
import * as dockercli from './dockercli.js';

function phaseFromLine(line) {
  if (/Pulling|Pull complete|Downloaded/i.test(line)) return '拉取镜像';
  if (/Creating|Created|Recreating/i.test(line)) return '创建容器/网络';
  if (/Starting|Started|Waiting/i.test(line)) return '启动容器';
  if (/Removing|Stopping|Stopped/i.test(line)) return '停止并清理';
  return '';
}

export function runComposeJob(ctx, { entry, file, cwd, action = 'up', onDone }) {
  const title = `Compose ${action} · ${entry?.name || entry?.id || 'stack'}`;
  const job = ctx.jobs.run({
    type: `compose.${action}`,
    title,
    resourceKey: `compose:${entry?.id || entry?.dir || ''}`,
    args: { dir: cwd, file, action, entryId: entry?.id || '' },
    timeoutMs: 15 * 60 * 1000,
    runner: async ({ progress, log, signal }) => {
      progress(1, 4, '阶段', '准备 Compose');
      log(`docker compose ${action} · ${file}`);
      const args = ['compose', '-f', file, action, ...(action === 'up' ? ['-d', '--remove-orphans'] : [])];
      let child;
      try { child = startCommand('docker', args, { cwd, env: process.env }); }
      catch (e) {
        try { onDone?.('failed', e.message); } catch {}
        throw e;
      }
      let out = '';
      let lastPhase = '';
      let stage = 1;
      const consume = (chunk) => {
        const text = chunk.toString();
        out += text;
        if (out.length > 200000) out = out.slice(-200000);
        for (const line of text.split(/\r?\n/).filter(Boolean)) {
          log(line);
          const ph = phaseFromLine(line);
          if (ph && ph !== lastPhase) {
            lastPhase = ph;
            stage = Math.min(3, stage + 1);
            progress(stage, 4, '阶段', ph);
          }
        }
      };
      child.stdout.on('data', consume);
      child.stderr.on('data', consume);
      const result = await new Promise((resolve, reject) => {
        const onAbort = () => {
          try { child.kill('SIGTERM'); } catch {}
          reject(Object.assign(new Error('任务已取消'), { code: 'EJOBCANCELED' }));
        };
        if (signal && signal.aborted) return onAbort();
        signal?.addEventListener('abort', onAbort, { once: true });
        child.on('error', (e) => reject(e));
        child.on('close', (code) => resolve({ code, output: out }));
      });
      dockercli.invalidate();
      progress(4, 4, '阶段', '完成');
      const status = result.code === 0 ? (action === 'down' ? 'stopped' : 'running') : 'failed';
      try { onDone?.(status, result.output || `exit ${result.code}`); } catch {}
      if (result.code !== 0) throw Object.assign(new Error(`compose ${action} 退出码 ${result.code}`), { code: 'ECOMPOSE_FAIL', output: result.output.slice(-4000) });
      return { action, code: result.code, output: result.output.slice(-4000) };
    },
  });
  if (entry) {
    entry.lastJobId = job.id;
    entry.lastJobAt = Date.now();
  }
  return job;
}
