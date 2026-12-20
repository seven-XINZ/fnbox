import { registerPlanExecutor } from '../core/plan-executor-registry.js';
import { dataPath, readJson, writeJson } from '../core/store.js';
import { dnsSave } from './certs.js';

registerPlanExecutor({
  id: 'alerts.status',
  kinds: ['alerts.ack', 'alerts.close'],
  async execute({ plan }) {
    const file = dataPath('alerts.json');
    const alerts = readJson<Array<Record<string, unknown>>>(file, []);
    const found = alerts.find((alert) => String(alert.id) === plan.target) ?? null;
    if (found) {
      found.status = plan.kind === 'alerts.ack' ? 'ack' : 'closed';
      writeJson(file, alerts);
    }
    return {
      before: found,
      result: { updated: Boolean(found) },
    };
  },
});

registerPlanExecutor({
  id: 'sites.dns.delete',
  kinds: ['sites.dns.delete'],
  async execute({ plan, actor }) {
    const id = String(plan.target || plan.params.id || '');
    const result = dnsSave({ action: 'delete', id, confirm: 'APPLY' }, actor);
    return { result, before: null };
  },
});
