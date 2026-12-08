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
    kind: 'files.delete', legacyKind: 'files.trash', destructive: true, confirm: 'TRASH',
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
  {
    kind: 'backupv2.restore', destructive: true, confirm: 'RESTORE <backup-dir>', mode: 'plan',
    preview: 'POST /api/backupv2/restore/preview', apply: 'POST /api/backupv2/restore/apply',
    target: 'backup dir', requires: ['files'], audit: '恢复备份',
    notes: '恢复前校验 manifest 每个文件 hash；不通过禁止恢复。1.20 起纳入统一 Procedure 注册表。',
  },
  {
    kind: 'docker.container.remove', destructive: true, confirm: 'REMOVE_CONTAINER', mode: 'confirm',
    preview: 'GET /api/docker/:id/remove-preview', apply: 'POST /api/docker/:id/remove',
    target: 'container id', requires: ['docker'], audit: '删除容器',
    notes: 'remove-preview 列出容器与卷/端口影响；apply 需要确认词，force/volumes 必须显式传入。',
  },
  {
    kind: 'apps.fpk.install', destructive: true, confirm: 'INSTALL', mode: 'confirm',
    preview: '', apply: 'POST /api/apps/fpk/:id/install',
    target: 'uploaded fpk id', requires: ['appcenter'], audit: '安装本地 FPK',
    previewExemptReason: 'FPK 已完成 tar 路径与 manifest 预检并校验 SHA-256，安装前再次展示应用名/版本并要求确认',
    notes: '只安装本机上传且预检通过的 FPK；执行前复核文件 hash，调用 fnOS appcenter-cli，失败如实返回。',
  },
  {
    kind: 'docker.image.remove', destructive: true, confirm: 'REMOVE_IMAGE', mode: 'confirm',
    preview: 'GET /api/docker/images/:id/remove-preview', apply: 'POST /api/docker/images/:id/remove',
    target: 'image ref', requires: ['docker'], audit: '删除镜像',
    notes: 'remove-preview 返回镜像标签、引用容器与磁盘占用；apply 需要确认词 REMOVE_IMAGE。',
  },
  {
    kind: 'docker.prune', destructive: true, confirm: 'PRUNE', mode: 'confirm',
    preview: 'GET /api/docker/prune/preview', apply: 'POST /api/docker/prune',
    target: 'image/container/volume/network ids', requires: ['docker'], audit: 'Docker 精确清理',
    notes: 'preview 返回可清理对象与 idSetHash；apply 只接受 preview 给出的 ids 与 idSetHash，漂移返回 EPLANSTALE，并要求确认词 PRUNE。',
  },
  {
    kind: 'logs.clear', destructive: true, confirm: 'CLEAR_LOGS', mode: 'confirm',
    preview: '', apply: 'POST /api/logs/clear',
    target: 'app log', requires: ['files'], audit: '清空应用日志',
    notes: '仅允许 source=app，不触碰系统日志。', previewExemptReason: '仅截断应用日志，不删除日志文件，确认词 CLEAR_LOGS 足够',
  },
  {
    kind: 'alerts.clear', destructive: true, confirm: 'CLEAR_ALERTS', mode: 'confirm',
    preview: '', apply: 'POST /api/alerts/clear',
    target: 'alert events', requires: [], audit: '清空告警',
    notes: '清空事件列表；规则与通知配置不变。', previewExemptReason: '仅清空事件列表，规则与通知配置不变，确认词 CLEAR_ALERTS 足够',
  },
  {
    kind: 'apps.remove', destructive: true, confirm: 'REMOVE_APP', mode: 'confirm',
    preview: '', apply: 'POST /api/apps/deploy/:id/:action',
    target: 'deploy id', requires: ['docker'], audit: '移除应用部署',
    notes: '执行 compose down 并删除部署记录，数据目录保留。', previewExemptReason: '数据目录保留，compose down 由应用列表二次确认',
  },
  {
    kind: 'media.remove', destructive: true, confirm: 'REMOVE_MEDIA', mode: 'confirm',
    preview: '', apply: 'POST /api/media/deploy/:id/:action',
    target: 'deploy id', requires: ['docker'], audit: '移除媒体部署',
    notes: '执行 compose down 并删除部署记录；已接管容器只读。', previewExemptReason: '数据目录保留，compose down 由媒体部署列表二次确认',
  },
  {
    kind: 'files.hard_delete', destructive: true, confirm: '<basename>', mode: 'legacy',
    preview: '', apply: 'POST /api/files/delete',
    target: 'single absolute path', requires: ['files'], audit: '永久删除',
    notes: '兼容旧接口；新调用应走 files.delete 的 preview/apply。hard=true 时确认词为文件名。', previewExemptReason: '旧兼容接口，新调用必须走 files.delete 预演',
  },
  {
    kind: 'files.trash.purge', destructive: true, confirm: 'DELETE <trashId>', mode: 'legacy',
    preview: '', apply: 'DELETE /api/files/trash/:id',
    target: 'trash id', requires: ['files'], audit: '清空回收站项目',
    notes: '永久删除回收站记录；UI 现有二次确认。', previewExemptReason: '仅删除回收站记录，UI 已有二次确认',
  },
  {
    kind: 'jobs.clear', destructive: true, confirm: 'CLEAR_JOBS', mode: 'legacy',
    preview: '', apply: 'DELETE /api/jobs/history',
    target: 'terminal jobs', requires: ['jobs'], audit: '清理任务历史',
    notes: '只清理终态任务，不影响运行中的作业。', previewExemptReason: '只清理终态任务历史，不影响运行作业',
  },
  {
    kind: 'process.kill', destructive: true, confirm: 'KILL <pid>', mode: 'legacy',
    preview: '', apply: 'POST /api/processes/kill',
    target: 'pid', requires: ['procfs'], audit: '结束进程',
    notes: '禁止杀 fnbox 自身；非 root 返回 403。', previewExemptReason: '结束进程需 PID 确认词，无法可靠预演',
  },
  {
    kind: 'storage.trim', destructive: true, confirm: 'TRIM <mount>', mode: 'legacy',
    preview: '', apply: 'POST /api/storage/trim',
    target: 'mount point', requires: ['fstrim'], audit: 'TRIM',
    notes: '仅对授权挂载点执行 fstrim，不格式化、不删除数据。', previewExemptReason: 'TRIM 不删除数据，挂载点确认词足够',
  },
  {
    kind: 'access.session.kick', destructive: true, confirm: 'KICK <sid>', mode: 'legacy',
    preview: '', apply: 'POST /api/access/sessions/:sid/kick',
    target: 'session id', requires: [], audit: '踢下线会话',
    notes: '踢下线指定浏览器会话；Token 需单独吊销。', previewExemptReason: '踢下线可重新登录，SID 确认词足够',
  },
]);

export function listProcedures() {
  return PROCEDURES.map((p) => {
    const previewRequired = p.previewRequired !== undefined ? p.previewRequired : !!p.preview;
    return {
      mode: p.mode || 'plan',
      previewRequired,
      previewExemptReason: previewRequired ? '' : (p.previewExemptReason || '无预演接口，确认词与审计兜底'),
      ...p,
    };
  });
}

export function destructiveRoutes() {
  return listProcedures().map((p) => ({ kind: p.kind, apply: p.apply, preview: p.preview || '', confirm: p.confirm, mode: p.mode || 'plan', previewRequired: p.previewRequired, requires: p.requires || [] }));
}
