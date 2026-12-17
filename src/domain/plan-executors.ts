import { registerPlanExecutor } from '../core/plan-executor-registry.js';
import { dataPath, readJson, writeJson } from '../core/store.js';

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
