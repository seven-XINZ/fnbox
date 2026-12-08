/**
 * Procedure 元数据单一事实源：所有破坏性写操作必须 preview → confirm → apply。
 * 该表只描述契约，不执行动作；execute 仍由各路由的 consumePlan 校验。
 */
export const PROCEDURES = Object.freeze([
  {
    kind: 'apps.deploy', destructive: true, confirm: 'DEPLOY',
    preview: 'POST /api/apps/deploy/preview', apply: 'POST /api/apps/deploy',
    target: 'catalog app id', requires: ['docker'], audit: '部署应用',
    notes: '预演生成 compose、端口/目录/重复部署检查与 planId；正式部署校验目标 hash，漂移返回 EPLANSTALE。',
  },
  {
    kind: 'docker.rebuild', destructive: true, confirm: 'REBUILD_CONTAINER',
    preview: 'POST /api/docker/:id/rebuild/preview', apply: 'POST /api/docker/:id/rebuild',
    target: 'container id', requires: ['docker'], audit: '重建容器',
    notes: '适用于 compose 单容器重建；保留镜像/端口/卷/网络/环境变量，失败自动回滚旧容器。',
  },
  {
    kind: 'files.trash', destructive: true, confirm: 'TRASH',
    preview: 'POST /api/files/delete/preview', apply: 'POST /api/files/delete/apply',
    target: 'absolute path in authorized roots', requires: ['files'], audit: '文件移入回收站',
    notes: '不直接 unlink；移动到数据目录回收站，可在回收站恢复或永久删除。',
  },
  {
    kind: 'media.root.migrate', destructive: true, confirm: 'MIGRATE <basename>',
    preview: 'POST /api/media/roots/migrate/preview', apply: 'POST /api/media/roots/migrate/apply',
    target: 'source media root', requires: ['files'], audit: '迁移媒体根',
    notes: '同设备 rename，跨设备 copy；应用前校验目标父目录、设备与媒体根设置。',
  },
  {
    kind: 'ops.site.apply', destructive: true, confirm: 'APPLY <site-code>',
    preview: 'POST /api/ops/sites/:id/apply/preview', apply: 'POST /api/ops/sites/:id/apply',
    target: 'site id', requires: ['openresty'], audit: '应用站点配置',
    notes: '先备份旧 conf/stream，再写入并 reload；OpenResty 不可用时只允许预演。',
  },
]);

export function listProcedures() {
  return PROCEDURES.map((p) => ({ ...p }));
}
