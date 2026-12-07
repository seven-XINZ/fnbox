/** 地图采集单例：告警诊断与地图页面复用同一份 12 分钟内存窗口，不另建采集器。 */
import { createMapService } from './service.js';

let svc = null;

export function mapService(ctx) {
  if (!svc) {
    svc = createMapService(ctx);
    svc.start();
  }
  return svc;
}
