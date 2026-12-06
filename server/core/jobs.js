/* 轻量任务登记：长任务返回 jobId，进度通过 SSE 的 job 主题推送。 */
const jobs = new Map();
let seq = 0;

export function create(kind, label = '') {
  const id = `job_${Date.now().toString(36)}_${(seq++).toString(36)}`;
  const job = { id, kind, label, status: 'queued', progress: 0, message: '等待开始', at: Date.now(), updatedAt: Date.now(), result: null, error: '' };
  jobs.set(id, job);
  return job;
}

export function update(id, patch = {}) {
  const job = jobs.get(id);
  if (!job) return null;
  Object.assign(job, patch, { updatedAt: Date.now() });
  if (job.status === 'done' || job.status === 'failed') {
    setTimeout(() => jobs.delete(id), 30 * 60 * 1000).unref?.();
  }
  return job;
}

export function get(id) { return jobs.get(id) || null; }
export function list() { return [...jobs.values()].sort((a, b) => b.at - a.at); }
