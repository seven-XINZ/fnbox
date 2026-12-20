import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PAGE_DEFS, PAGE_GROUPS } from '../app/server/dist/domain/pages.js';
import { CHECK_DEFS } from '../app/server/dist/domain/checks.js';

test('39 页、8 组且 id 唯一', () => {
  assert.equal(PAGE_DEFS.length, 39);
  assert.equal(PAGE_GROUPS.length, 8);
  assert.equal(new Set(PAGE_DEFS.map((p) => p.id)).size, 39);
  const expected = ['dashboard','alerts','guide','plans','assistant','insight','reports','automate','governance','appstore','apps','openapi','native','docker','databases','sites','tasks','backups','media','medialib','files','downloads','photos','storage','shares','network','monitor','map','logs','users','security','guard','firewall','audit','access','terminal','hardware','credentials','settings'];
  assert.deepEqual(PAGE_DEFS.map((p) => p.id).sort(), expected.sort());
});
test('10 域 46 项体检', () => {
  assert.equal(CHECK_DEFS.length, 46);
  assert.equal(new Set(CHECK_DEFS.map((c) => c.domain)).size, 10);
  assert.ok(CHECK_DEFS.every((c) => c.id && c.title && c.why));
});
test('应用包默认不声明 root，硬编码卷路径仅限显式 SSH 桥', () => {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = `${d}/${e.name}`; if (e.isDirectory()) walk(f); else if (/\.(ts|sh|mjs)$/.test(e.name) || e.name === 'main') files.push(f); } };
  walk('src'); walk('cmd'); walk('config'); walk('scripts');
  const allowedVolumePaths = new Set(['src/domain/fnos-firewall.ts']);
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    assert.ok(!/run-as\s*[:=]\s*["']?root/.test(s), f);
    assert.ok(!/(^|[;&|\n])\s*sudo\s+/.test(s), f);
    if (!allowedVolumePaths.has(f)) assert.ok(!/\/vol[0-9]+\//.test(s), f);
  }
});
test('manifest 声明 micro_app 与 package 运行', () => {
  const m = fs.readFileSync('manifest', 'utf8');
  assert.match(m, /^micro_app\s*=\s*true$/m);
  assert.match(m, /^service_port\s*=\s*8621$/m);
  const p = JSON.parse(fs.readFileSync('config/privilege', 'utf8'));
  assert.equal(p.defaults['run-as'], 'package');
});

test('fnpack 外部源接口进入 OpenAPI 与服务端路由', () => {
  const spec = JSON.parse(fs.readFileSync('openapi.json', 'utf8'));
  const expected = [
    ['/api/v1/appstore/fnpack-sources', ['get', 'post']],
    ['/api/v1/appstore/fnpack-sources/{id}', ['patch', 'delete']],
    ['/api/v1/appstore/fnpack-sources/{id}/sync', ['post']],
    ['/api/v1/appstore/fnpack-sources/{id}/cache', ['get']],
    ['/api/v1/appstore/fnpack-install/preview', ['post']],
    ['/api/v1/appstore/fnpack-install/apply', ['post']],
  ];
  for (const [path, methods] of expected) {
    assert.ok(spec.paths[path], `缺少 OpenAPI 路径 ${path}`);
    for (const method of methods) assert.ok(spec.paths[path][method], `缺少 ${method} ${path}`);
  }
  assert.ok(spec.components.schemas.FnpackSource);
  assert.ok(spec.components.schemas.FnpackSourceInput);
  assert.ok(spec.components.schemas.FnpackInstallPreviewRequest);
  assert.ok(spec.components.schemas.FnpackInstallApplyRequest);
  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const route of [
    '/api/v1/appstore/fnpack-sources',
    '/api/v1/appstore/fnpack-sources/:id',
    '/api/v1/appstore/fnpack-sources/:id/sync',
    '/api/v1/appstore/fnpack-install/preview',
    '/api/v1/appstore/fnpack-install/apply',
  ]) assert.ok(server.includes(route), `服务端缺少路由 ${route}`);
});

test('任务 C：ip2region 离线库与城市聚合进入 OpenAPI、服务端和前端', () => {
  const spec = JSON.parse(fs.readFileSync('openapi.json', 'utf8'));
  const expected = [
    ['/api/v1/access-map/ipdb/status', ['get']],
    ['/api/v1/access-map/ipdb/import', ['post']],
    ['/api/v1/access-map/ipdb/settings', ['patch']],
    ['/api/v1/access-map/ipdb/update', ['post']],
    ['/api/v1/access-map/aggregates', ['get']],
  ];
  for (const [path, methods] of expected) {
    assert.ok(spec.paths[path], `缺少 OpenAPI 路径 ${path}`);
    for (const method of methods) assert.ok(spec.paths[path][method], `缺少 ${method} ${path}`);
  }
  for (const schema of ['IpdbStatus', 'IpdbFileStatus', 'IpdbSettings', 'AccessAggregateResult', 'AccessCityAggregate', 'AccessIpDetail']) {
    assert.ok(spec.components.schemas[schema], `缺少 schema ${schema}`);
  }
  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const route of [
    '/api/v1/access-map/ipdb/status',
    '/api/v1/access-map/ipdb/import',
    '/api/v1/access-map/ipdb/settings',
    '/api/v1/access-map/ipdb/update',
    '/api/v1/access-map/aggregates',
  ]) assert.ok(server.includes(route), `服务端缺少路由 ${route}`);
  const tab = fs.readFileSync('web/src/pages/firewall/AccessMapTab.vue', 'utf8');
  for (const token of ['实时地图', '城市聚合', '离线库管理', 'AccessCityAggregation', 'IpdbManager']) {
    assert.ok(tab.includes(token), `访问地图页缺少 ${token}`);
  }
  const api = fs.readFileSync('web/src/api/access-map.ts', 'utf8');
  for (const fn of ['fetchIpdbStatus', 'importIpdbFile', 'saveIpdbSettings', 'updateIpdb', 'fetchAccessAggregates']) {
    assert.ok(api.includes(fn), `前端 API 缺少 ${fn}`);
  }
});

test('任务 B：restic/backrest 接口、OpenAPI 与备份页子视图进入契约', () => {
  const spec = JSON.parse(fs.readFileSync('openapi.json', 'utf8'));
  const expected = [
    ['/api/v1/restic/status', ['get']],
    ['/api/v1/restic/repos', ['get', 'post']],
    ['/api/v1/restic/repos/{id}', ['patch', 'delete']],
    ['/api/v1/restic/repos/{id}/init', ['post']],
    ['/api/v1/restic/repos/{id}/test', ['post']],
    ['/api/v1/restic/repos/{id}/unlock', ['post']],
    ['/api/v1/restic/jobs', ['get', 'post']],
    ['/api/v1/restic/jobs/{id}', ['patch', 'delete']],
    ['/api/v1/restic/jobs/{id}/dry-run', ['post']],
    ['/api/v1/restic/jobs/{id}/run', ['post']],
    ['/api/v1/restic/repos/{id}/snapshots', ['get']],
    ['/api/v1/restic/repos/{id}/snapshots/{sid}/tree', ['get']],
    ['/api/v1/restic/repos/{id}/snapshots/{sid}', ['delete']],
    ['/api/v1/restic/restore', ['post']],
    ['/api/v1/restic/backrest', ['get']],
  ];
  for (const [path, methods] of expected) {
    assert.ok(spec.paths[path], `缺少 OpenAPI 路径 ${path}`);
    for (const method of methods) assert.ok(spec.paths[path][method], `缺少 ${method} ${path}`);
  }
  for (const schema of ['ResticRepo', 'ResticJob', 'ResticSnapshot', 'ResticRestoreResult', 'BackrestStatus']) {
    assert.ok(spec.components.schemas[schema], `缺少 schema ${schema}`);
  }
  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const route of [
    '/api/v1/restic/status',
    '/api/v1/restic/repos',
    '/api/v1/restic/jobs',
    'resticSnapshotsMatch',
    '/api/v1/restic/restore',
    '/api/v1/restic/backrest',
  ]) assert.ok(server.includes(route), `服务端缺少路由 ${route}`);
  const tasksPage = fs.readFileSync('web/src/pages/TasksPage.vue', 'utf8');
  for (const token of ['ResticBackupPanel', 'restic 快照备份', 'backupView']) {
    assert.ok(tasksPage.includes(token), `备份页缺少 ${token}`);
  }
  const panel = fs.readFileSync('web/src/pages/backups/ResticBackupPanel.vue', 'utf8');
  for (const token of ['restic 备份未启用', '新建仓库', '预演', '恢复演练', 'DELETE', 'RESTORE', 'backrest 只读状态', 'AES-256-GCM']) {
    assert.ok(panel.includes(token), `restic 面板缺少 ${token}`);
  }
  assert.ok(!panel.includes('/vol1/'), 'restic 面板不应硬编码 /vol1 示例路径');
  const api = fs.readFileSync('web/src/api/restic-backup.ts', 'utf8');
  for (const fn of ['fetchResticStatus', 'createResticRepo', 'dryRunResticJob', 'runResticJob', 'restoreResticSnapshot', 'deleteResticSnapshot', 'fetchBackrestStatus']) {
    assert.ok(api.includes(fn), `前端 API 缺少 ${fn}`);
  }
});

test('联动媒体库：状态、配置、扫描、Compose 预览与计划执行进入契约', () => {
  const spec = JSON.parse(fs.readFileSync('openapi.json', 'utf8'));
  const expected = [
    ['/api/v1/media-library/status', ['get']],
    ['/api/v1/media-library/stack-guides', ['get']],
    ['/api/v1/media-library/stack-inspection', ['get']],
    ['/api/v1/media-library/config', ['get', 'put']],
    ['/api/v1/media-library/config/reveal', ['post']],
    ['/api/v1/media-library/scan', ['post']],
    ['/api/v1/media-library/compose/preview', ['post']],
    ['/api/v1/media-library/plans', ['get', 'post']],
    ['/api/v1/media-library/plans/{id}/apply', ['post']],
  ];
  for (const [path, methods] of expected) {
    assert.ok(spec.paths[path], `缺少 OpenAPI 路径 ${path}`);
    for (const method of methods) assert.ok(spec.paths[path][method], `缺少 ${method} ${path}`);
  }
  for (const schema of ['MediaLibraryConfig', 'MediaLibrarySnapshot', 'MediaStackGuide', 'MediaStackGuidesResponse', 'MediaStackInspection', 'MediaStackInspectionContainer', 'MediaStackInspectionLink', 'MediaStackInspectionSummary', 'MediaStackInspectionFinding', 'MediaStackInspectionPort', 'MediaStackInspectionMount', 'MediaStackEndpointProbe', 'MediaComposePreview', 'MediaLibraryPlan', 'MediaApiKeyReveal', 'MediaImageOption', 'MediaServiceCatalogItem']) {
    assert.ok(spec.components.schemas[schema], `缺少 schema ${schema}`);
  }

  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const route of [
    '/api/v1/media-library/status',
    '/api/v1/media-library/stack-guides',
    '/api/v1/media-library/stack-inspection',
    '/api/v1/media-library/config',
    '/api/v1/media-library/config/reveal',
    '/api/v1/media-library/scan',
    '/api/v1/media-library/compose/preview',
    '/api/v1/media-library/plans',
    "path: '/api/v1/media-library/plans/:id/apply'",
  ]) assert.ok(server.includes(route), `服务端缺少路由 ${route}`);

  const page = fs.readFileSync('web/src/pages/MediaLibraryPage.vue', 'utf8');
  for (const token of [
    '联动总览', '联动巡检', '目录与硬链接', '媒体服务', '容器配置引导', 'Compose 编排', '操作记录',
    'APPLY', 'YES', 'MediaLibraryPage', '硬链接联动预览', '库扫描',
    'toggleApiKey', 'eye-btn', '查看 API Key',
    'imageOptions', 'datalist', 'media-image-options-', 'imageSourceLabel',
    'activeGuide', 'copyGuideCode', '明文配置字段', '分步配置', '填入 MoviePilot 的联动映射',
    'fetchMediaStackInspection', '联动链路', '巡检发现', '容器与挂载', '安全边界',
    'useSecretReveal', 'secretReveal.start', 'expiresInSec',
  ]) assert.ok(page.includes(token), `媒体库页面缺少 ${token}`);

  const api = fs.readFileSync('web/src/api/media-library.ts', 'utf8');
  for (const fn of [
    'fetchMediaStatus', 'fetchMediaStackGuides', 'fetchMediaStackInspection', 'fetchMediaConfig', 'saveMediaConfig', 'revealMediaApiKey', 'scanMediaLibrary',
    'previewMediaCompose', 'listMediaPlans', 'createMediaPlan', 'applyMediaPlan',
  ]) assert.ok(api.includes(fn), `媒体库前端 API 缺少 ${fn}`);
  assert.ok(api.includes('MediaImageOption') && api.includes('MediaServiceCatalogItem'), '媒体库前端 API 缺少镜像目录类型');
  assert.ok(api.includes('expiresInSec: number'), '媒体 Key 揭示响应必须声明短期有效期');
  const mediaDomain = fs.readFileSync('src/domain/media-library.ts', 'utf8');
  assert.ok(mediaDomain.includes('expiresInSec: 30'), '媒体 Key 揭示必须返回 30 秒有效期');

  const router = fs.readFileSync('web/src/router/index.ts', 'utf8');
  assert.ok(router.includes("path: '/medialib'") && router.includes('MediaLibraryPage.vue'));
  const navigation = fs.readFileSync('web/src/config/navigation.ts', 'utf8');
  const hiddenBlock = navigation.match(/const SIDEBAR_HIDDEN_IDS[\s\S]*?\[\s*([\s\S]*?)\s*\]\)/);
  assert.ok(hiddenBlock, '缺少 SIDEBAR_HIDDEN_IDS');
  assert.ok(!hiddenBlock[1].includes("'medialib'"), 'medialib 不应继续隐藏');
  assert.ok(!/id:\s*'medialib'/.test(navigation), 'medialib 必须使用显式 Vue 路由，不能再注册动态占位路由');
});

test('凭据中心：加密存储、管理员限时查看、审计与前端入口进入契约', () => {
  const spec = JSON.parse(fs.readFileSync('openapi.json', 'utf8'));
  const expected = [
    ['/api/v1/config/credentials', ['get', 'post']],
    ['/api/v1/config/credentials/migrate-ai', ['post']],
    ['/api/v1/config/credentials/{id}', ['delete']],
    ['/api/v1/config/credentials/{id}/reveal', ['post']],
  ];
  for (const [path, methods] of expected) {
    assert.ok(spec.paths[path], `缺少 OpenAPI 路径 ${path}`);
    for (const method of methods) assert.ok(spec.paths[path][method], `缺少 ${method} ${path}`);
  }
  for (const schema of ['Credential', 'CredentialInput', 'CredentialReveal', 'CredentialMigrationResult']) {
    assert.ok(spec.components.schemas[schema], `缺少 schema ${schema}`);
  }

  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const token of [
    '/api/v1/config/credentials',
    "path: '/api/v1/config/credentials/:id/reveal'",
    "path: '/api/v1/config/credentials/:id'",
    'listCredentials',
    'upsertCredential',
    'revealCredential',
    'migrateAiCredentials',
  ]) assert.ok(server.includes(token), `服务端缺少凭据中心实现 ${token}`);

  const domain = fs.readFileSync('src/domain/credentials.ts', 'utf8');
  for (const token of ['seal(', 'openSealed(', 'audit(', 'expiresInSec: 30', 'resolveAiCredential', 'migrateAiCredentials']) {
    assert.ok(domain.includes(token), `凭据领域层缺少 ${token}`);
  }

  const page = fs.readFileSync('web/src/pages/CredentialsPage.vue', 'utf8');
  for (const token of ['凭据中心', 'AES-256-GCM', 'revealCredential', 'migrateAiCredentials', '30 秒', 'useSecretReveal', 'secretReveal.start']) {
    assert.ok(page.includes(token), `凭据页面缺少 ${token}`);
  }
  assert.ok(page.includes('useSessionStore') && page.includes('isAdmin'), '凭据页面必须按管理员权限收敛 UI');
  assert.ok(page.includes('<SecretInput'), '凭据表单必须使用统一密钥输入组件');
  const revealComposable = fs.readFileSync('web/src/composables/useSecretReveal.ts', 'utf8');
  for (const token of ['visibilitychange', 'blur', 'onBeforeUnmount', 'DEFAULT_SECRET_REVEAL_TTL_SEC', 'MAX_SECRET_REVEAL_TTL_SEC']) {
    assert.ok(revealComposable.includes(token), `统一揭示组合式函数缺少 ${token}`);
  }
  const api = fs.readFileSync('web/src/api/credentials.ts', 'utf8');
  for (const fn of ['listCredentials', 'saveCredential', 'deleteCredential', 'revealCredential', 'migrateAiCredentials']) {
    assert.ok(api.includes(fn), `前端 API 缺少 ${fn}`);
  }
  const router = fs.readFileSync('web/src/router/index.ts', 'utf8');
  assert.ok(router.includes("path: '/credentials'") && router.includes('CredentialsPage.vue'));
  const navigation = fs.readFileSync('web/src/config/navigation.ts', 'utf8');
  assert.ok(navigation.includes("'credentials'"));
  const settingsPage = fs.readFileSync('web/src/pages/SettingsPage.vue', 'utf8');
  assert.ok(settingsPage.includes("to=\"/credentials\""));
});

test('敏感配置表单统一使用 SecretInput 明文切换组件', () => {
  const component = fs.readFileSync('web/src/components/SecretInput.vue', 'utf8');
  assert.ok(component.includes("'password'") && component.includes('eye-btn'), 'SecretInput 必须默认掩码并提供眼睛按钮');
  assert.ok(component.includes('visible = !visible'), 'SecretInput 必须支持本地明文切换');

  const pages = [
    'web/src/pages/CredentialsPage.vue',
    'web/src/pages/TerminalPage.vue',
    'web/src/pages/CertsPage.vue',
    'web/src/pages/SitesPage.vue',
    'web/src/pages/sites/SiteSettingsPanel.vue',
    'web/src/pages/sites/SiteDnsTab.vue',
    'web/src/pages/backups/ResticBackupPanel.vue',
    'web/src/pages/SettingsPage.vue',
  ];
  for (const file of pages) {
    const source = fs.readFileSync(file, 'utf8');
    assert.ok(!/type=["']password["']/.test(source), `${file} 不应再使用裸 password 输入框`);
    assert.ok(source.includes('<SecretInput'), `${file} 必须使用 SecretInput`);
  }

  const sitesPage = fs.readFileSync('web/src/pages/SitesPage.vue', 'utf8');
  assert.ok(sitesPage.includes('engineAvailable'), '站点引擎操作必须具备能力状态门禁');
  assert.ok(sitesPage.includes(':disabled="!!pending || !engineAvailable"'), '引擎不可用时必须禁用高危操作按钮');
});

test('AI 只读工具闭环：注册表、模型工具循环、SSE 时间线与会话留痕', () => {
  const registry = fs.readFileSync('src/ai/tool-registry.ts', 'utf8');
  for (const token of ['listAiToolDefinitions', 'executeAiToolCall', "name: 'metrics.read'", "name: 'containers.read'", "name: 'alerts.read'", 'L0 只读工具']) {
    assert.ok(registry.includes(token), `AI 工具注册表缺少 ${token}`);
  }
  assert.ok(!/docker\.container\.(start|stop|restart)/.test(registry), 'AI 工具注册表不得包含容器写操作');

  const toolsCatalog = fs.readFileSync('src/ai/tools.ts', 'utf8');
  assert.ok(toolsCatalog.includes('listAiToolDefinitions()'), '对外 AI 工具目录必须来自实际注册表');

  const provider = fs.readFileSync('src/ai/provider.ts', 'utf8');
  for (const token of ['AiToolExecutor', 'runOpenAiWithTools', 'tool_calls', "role: 'tool'", 'toolCalls']) {
    assert.ok(provider.includes(token), `AI provider 缺少工具循环 ${token}`);
  }

  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const token of ['listAiToolDefinitions()', 'executeAiToolCall(call, aiContext)', 'event: tool', 'toolCalls: r.toolCalls ?? []', 'toolCount']) {
    assert.ok(server.includes(token), `AI 路由缺少工具闭环 ${token}`);
  }

  const panel = fs.readFileSync('web/src/pages/AiAssistantPanel.vue', 'utf8');
  for (const token of ['AiToolCallTrace', "event === 'tool'", 'tool-call-list', 'toolCall.name', 'toolCall.summary']) {
    assert.ok(panel.includes(token), `AI 面板缺少工具时间线 ${token}`);
  }
});

test('AI 执行预演：草案生成、计划确认、执行与审计入口契约', () => {
  const spec = JSON.parse(fs.readFileSync('openapi.json', 'utf8'));
  for (const [path, method] of [
    ['/api/v1/ai/plan-draft', 'post'],
    ['/api/v1/plans/{id}/verify', 'get'],
    ['/api/v1/plans/{id}/rollback-draft', 'post'],
  ]) {
    assert.ok(spec.paths[path], `缺少 OpenAPI 路径 ${path}`);
    assert.ok(spec.paths[path][method], `缺少 ${method} ${path}`);
  }
  const draft = fs.readFileSync('src/ai/plan-draft.ts', 'utf8');
  for (const token of ['generateAiPlanDrafts', 'docker.container.restart', 'backup.create', 'guard.add', 'requiresConfirm', 'blockedByExperimental']) {
    assert.ok(draft.includes(token), `AI 计划草案缺少 ${token}`);
  }
  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const token of ['/api/v1/ai/plan-draft', 'generateAiPlanDrafts({', "audit(principal.username, 'ai.plan-draft'", "path: '/api/v1/plans/:id/verify'", 'verifyAppliedPlan(id)', "path: '/api/v1/plans/:id/rollback-draft'", 'buildPlanRollbackDraft(id)', "audit(principal.username, 'ai.rollback-draft'"]) {
    assert.ok(server.includes(token), `服务端缺少 AI 计划草案/核验/回滚路由 ${token}`);
  }
  const panel = fs.readFileSync('web/src/pages/AiAssistantPanel.vue', 'utf8');
  for (const token of ['/api/v1/ai/plan-draft', '/api/v1/ai/tools', '/api/v1/ai/sessions', '/api/v1/settings', '/api/v1/plans', 'generatePlanDraft', 'applyPlanDraft', 'planDrafts', 'confirmAction', '/api/v1/plans/${encodeURIComponent(plan.id)}/apply', 'verifyPlan', 'verification.checks', 'plans.value', 'applyExistingPlan', 'planStateLabel', '最近计划', '只读核验', '重试', 'createPlanRollbackDraft', 'generateRollbackDraft', '回滚草案']) {
    assert.ok(panel.includes(token), `AI 面板缺少执行预演闭环 ${token}`);
  }
  assert.ok(!panel.includes("api<AiTool[]>('/ai/tools')"), 'AI 面板工具目录必须使用 /api/v1 前缀');
  const aiApi = fs.readFileSync('web/src/api/ai.ts', 'utf8');
  for (const token of ['verifyAppliedPlan', '/api/v1/plans/${encodeURIComponent(planId)}/verify', 'createPlanRollbackDraft', '/api/v1/plans/${encodeURIComponent(planId)}/rollback-draft']) {
    assert.ok(aiApi.includes(token), `前端缺少 AI 计划核验/回滚 API 封装 ${token}`);
  }
});

test('通知中心：面板通知、WebSocket 推送、已读删除与顶栏入口进入契约', () => {
  const domain = fs.readFileSync('src/domain/notifications.ts', 'utf8');
  for (const token of ['listNotifications', 'createNotification', 'markNotificationRead', 'markAllNotificationsRead', 'deleteNotification', 'broadcastWs']) {
    assert.ok(domain.includes(token), `通知领域层缺少 ${token}`);
  }
  const hub = fs.readFileSync('src/core/ws-hub.ts', 'utf8');
  assert.ok(hub.includes('registerWsClient') && hub.includes('broadcastWs'));

  const spec = JSON.parse(fs.readFileSync('openapi.json', 'utf8'));
  for (const [path, methods] of [
    ['/api/v1/notifications', ['get', 'post']],
    ['/api/v1/notifications/read', ['post']],
    ['/api/v1/notifications/{id}', ['delete']],
  ]) {
    assert.ok(spec.paths[path], `缺少 OpenAPI 路径 ${path}`);
    for (const method of methods) assert.ok(spec.paths[path][method], `缺少 ${method} ${path}`);
  }

  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const token of [
    '/api/v1/notifications',
    '/api/v1/notifications/read',
    "path: '/api/v1/notifications/:id'",
    'handleNotificationWsUpgrade',
    'createNotification({',
  ]) assert.ok(server.includes(token), `服务端通知中心缺少 ${token}`);
  const wsGateway = fs.readFileSync('src/core/ws-gateway.ts', 'utf8');
  assert.ok(wsGateway.includes('registerWsClient(socket'), 'WebSocket 网关缺少客户端注册');

  const api = fs.readFileSync('web/src/api/notifications.ts', 'utf8');
  for (const fn of ['listNotifications', 'createNotification', 'markNotificationRead', 'markAllNotificationsRead', 'deleteNotification']) {
    assert.ok(api.includes(fn), `通知前端 API 缺少 ${fn}`);
  }
  const store = fs.readFileSync('web/src/stores/notifications.ts', 'utf8');
  for (const token of ['connect()', 'new WebSocket', "message.type === 'notification'", 'markAllRead', 'remove(id: string)']) {
    assert.ok(store.includes(token), `通知 store 缺少 ${token}`);
  }
  const shell = fs.readFileSync('web/src/components/layout/AppShell.vue', 'utf8');
  for (const token of ['notification-wrap', 'notifications.toggleOpen()', 'notification-badge', 'notification-panel', 'notifications.markAllRead()', 'notifications.remove(item.id)', 'watch(() => session.csrf', 'notifications.connect()']) {
    assert.ok(shell.includes(token), `顶栏通知入口缺少 ${token}`);
  }
});

test('终端 WebSocket 心跳、帧大小限制和拒绝安全事件契约', () => {
  const guard = fs.readFileSync('src/core/ws-terminal.ts', 'utf8');
  for (const token of ['createTerminalWsGuard', 'heartbeatIntervalMs', 'idleTimeoutMs', 'DEFAULT_TERMINAL_MAX_FRAME_BYTES', 'isOversizedWsFrame', 'terminal heartbeat timeout', 'terminal idle timeout']) {
    assert.ok(guard.includes(token), `终端 WS 守护缺少 ${token}`);
  }
  for (const file of ['src/domain/ssh-terminal.ts', 'src/domain/docker-exec-terminal.ts']) {
    const source = fs.readFileSync(file, 'utf8');
    for (const token of [
      'createTerminalWsGuard',
      'isOversizedWsFrame',
      'ws.terminal.denied',
      'guard.markClientActivity()',
      'guard.markPong()',
      "cleanup(1009, 'terminal frame too large')",
      "cleanup(1003, 'invalid terminal message')",
    ]) {
      assert.ok(source.includes(token), `${file} 缺少终端 WS 安全契约 ${token}`);
    }
  }
});

test('飞牛运行设置只保留访问方式，AI 在面板内配置且无额外管理员口令', () => {
  const wizardFiles = ['wizard/install', 'wizard/config', 'wizard/upgrade'];
  for (const file of wizardFiles) {
    const wizard = JSON.parse(fs.readFileSync(file, 'utf8'));
    const text = JSON.stringify(wizard);
    assert.ok(!text.includes('wizard_admin_password'), `${file} 不得再收集管理员口令`);
    assert.ok(!text.includes('wizard_ai_'), `${file} 不得再收集 AI 配置，AI 应在面板内设置`);
  }
  const installWizard = JSON.parse(fs.readFileSync('wizard/install', 'utf8'));
  const installFields = JSON.stringify(installWizard);
  assert.ok(installFields.includes('wizard_access_mode') && installFields.includes('wizard_service_port'));

  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const token of [
    "path: '/api/v1/settings/ai'",
    'verifyCsrf(req, principal)',
    'requireAdmin(principal)',
    'saveAiSettings(',
    "migrateAiCredentials(principal.username)",
    "upsertCredential({\n        id: 'ai-primary'",
    "upsertCredential({\n        id: 'ai-fallback'",
    'clearApiKeys: true',
    "audit(principal.username, 'settings.ai.update'",
    "audit(principal.username, 'settings.theme.update'",
    "audit(principal.username, 'settings.dashboard.update'",
  ]) assert.ok(server.includes(token), `服务端缺少设置保存闭环：${token}`);
  assert.ok(!server.includes('adminPasswordOk'), '服务端不得保留额外管理员口令门');

  const settingsPage = fs.readFileSync('web/src/pages/SettingsPage.vue', 'utf8');
  for (const token of [
    '/api/v1/settings',
    '/api/v1/settings/ai',
    'SecretInput',
    'aiForm.provider',
    'aiForm.baseUrl',
    'aiForm.model',
    'aiForm.apiKey',
    'fallbackApiKey',
    '留空表示不修改',
  ]) assert.ok(settingsPage.includes(token), `面板设置页缺少 AI 配置项：${token}`);

  const appStore = fs.readFileSync('web/src/pages/AppStorePage.vue', 'utf8');
  assert.ok(!appStore.includes('installPassword'), '应用商店不得保留管理员确认口令输入');
  assert.ok(!appStore.includes('adminPassword'), '应用商店不得发送额外管理员口令字段');

  const fnpack = fs.readFileSync('src/domain/fnpack-sources.ts', 'utf8');
  assert.ok(!fnpack.includes('assertAdminPassword'), 'fnpack 安装域不得保留口令校验');
  assert.ok(!fnpack.includes('verifyPassword'), 'fnpack 安装域不得依赖口令哈希校验');

  for (const file of ['src/domain/appstore.ts', 'src/domain/sites.ts', 'src/domain/certs.ts', 'src/domain/plans.ts']) {
    const source = fs.readFileSync(file, 'utf8');
    assert.ok(!source.includes('adminPassword'), `${file} 不得残留 adminPassword 参数或透传`);
  }

  const settingsCore = fs.readFileSync('src/core/settings.ts', 'utf8');
  assert.ok(!/adminPasswordHash\s*:\s*string/.test(settingsCore), 'Settings 类型不得继续声明管理员口令哈希');
  assert.ok(settingsCore.includes('saveAiSettings'), '设置核心层必须提供 AI 保存函数');
  assert.ok(settingsCore.includes("hasSealedCredential('ai-primary')"), '公开设置必须根据密文库返回 AI Key 掩码');
  assert.ok(settingsCore.includes("hasSealedCredential('notify-webhook')"), '公开设置必须根据密文库返回 Webhook 掩码');

  const plansDomain = fs.readFileSync('src/domain/plans.ts', 'utf8');
  assert.ok(plansDomain.includes("webhookUrl.includes('•')"), '计划更新不得用 Webhook 掩码覆盖原值');
  assert.ok(plansDomain.includes('saveNotifyWebhook(webhookUrl, input.actor)'), 'Webhook 新值必须写入密封渠道库');
  assert.ok(plansDomain.includes('clearNotifyWebhook(input.actor)'), 'Webhook 清空必须删除密封渠道记录');
  const notifyChannels = fs.readFileSync('src/domain/notify-channels.ts', 'utf8');
  assert.ok(notifyChannels.includes('upsertCredential('), '通知渠道必须复用凭据密封内核');
  assert.ok(notifyChannels.includes('migrateNotifyWebhook'), '启动时必须迁移历史 Webhook 明文');
  assert.ok(notifyChannels.includes('testNotifyWebhook'), 'Webhook 测试必须走统一渠道域');
  const serverSource = fs.readFileSync('src/server.ts', 'utf8');
  assert.ok(serverSource.includes('migrateNotifyWebhook(\'system\')'), '服务启动必须执行 Webhook 迁移');
  assert.ok(serverSource.includes('testNotifyWebhook()'), 'Webhook 测试路由必须调用渠道域');
  const appShell = fs.readFileSync('web/src/components/layout/AppShell.vue', 'utf8');
  assert.ok(appShell.includes('v-if="session.principal?.isAdmin"'), '通知删除入口必须仅管理员可见');
  const pagesDomain = fs.readFileSync('src/domain/pages.ts', 'utf8');
  assert.ok(pagesDomain.includes('publicSettingsSnapshot.notify'), '动态告警页必须使用公开设置快照回填 Webhook');
  assert.ok(pagesDomain.includes('(pub.notify as Record<string, unknown>).webhookUrl'), '动态设置页不得回填明文 Webhook URL');

  const spec = JSON.parse(fs.readFileSync('openapi.json', 'utf8'));
  assert.ok(spec.paths['/api/v1/settings/ai']?.post, 'OpenAPI 必须声明 AI 设置保存接口');
  assert.ok(!JSON.stringify(spec).includes('adminPassword'), 'OpenAPI 不得声明旧管理员口令字段');
});

test('P2-11 剪贴板内核：统一复制、失败提示、敏感审计与页面接入契约', () => {
  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const token of [
    "path: '/api/v1/audit/copy'",
    'csrf: true',
    'verifyCsrf(req, principal)',
    'recordClipboardCopy(body as Parameters<typeof recordClipboardCopy>[0]',
  ]) assert.ok(server.includes(token), `服务端缺少剪贴板审计路由：${token}`);

  const domain = fs.readFileSync('src/domain/clipboard-audit.ts', 'utf8');
  for (const token of [
    "audit(actor, 'clipboard.copy', scope",
    'sensitive && !principalIsAdmin',
    'FNBOX_FORBIDDEN',
    'FNBOX_BAD_REQUEST',
    'length > MAX_LENGTH',
  ]) assert.ok(domain.includes(token), `剪贴板审计域缺少：${token}`);
  assert.ok(!/input\.content|copyText\s*[:=]/.test(domain), '审计域不得接收或记录剪贴板明文内容');

  const composable = fs.readFileSync('web/src/composables/useClipboard.ts', 'utf8');
  for (const token of [
    'window.isSecureContext',
    'navigator.clipboard?.writeText',
    "document.execCommand('copy')",
    'reportClipboardCopy(',
    'options.successMessage',
    'options.failureMessage',
    'onBeforeUnmount(clearResetTimer)',
  ]) assert.ok(composable.includes(token), `统一剪贴板组合式函数缺少：${token}`);

  const button = fs.readFileSync('web/src/components/CopyButton.vue', 'utf8');
  for (const token of ['defineProps', 'scope?: ClipboardScope', 'sensitive?: boolean', 'copiedLabel', "emit('copied')", "emit('failed')"]) {
    assert.ok(button.includes(token), `CopyButton 缺少：${token}`);
  }

  const api = fs.readFileSync('web/src/api/clipboard.ts', 'utf8');
  assert.ok(api.includes("'/api/v1/audit/copy'") && api.includes("method: 'POST'"), '前端剪贴板审计 API 必须 POST 到统一端点');

  const frontendFiles = fs.readdirSync('web/src', { recursive: true }).filter((name) => /\.(ts|vue)$/.test(name));
  for (const file of frontendFiles) {
    if (file === 'composables/useClipboard.ts') continue;
    const source = fs.readFileSync(`web/src/${file}`, 'utf8');
    assert.ok(!source.includes('navigator.clipboard.writeText'), `${file} 不得绕过 useClipboard 直接调用剪贴板 API`);
  }

  const credentialsPage = fs.readFileSync('web/src/pages/CredentialsPage.vue', 'utf8');
  assert.ok(credentialsPage.includes('CopyButton') && credentialsPage.includes('scope="secret"') && credentialsPage.includes(':source="`credential:${revealedId}`"'), '凭据明文复制必须使用敏感 CopyButton');
  const mediaPage = fs.readFileSync('web/src/pages/MediaLibraryPage.vue', 'utf8');
  assert.ok(mediaPage.includes('CopyButton') && mediaPage.includes('scope="secret"') && mediaPage.includes('useClipboard'), '媒体 Key 复制必须接入统一剪贴板内核');
  for (const file of [
    'web/src/pages/sites/SiteSettingsPanel.vue',
    'web/src/pages/sites/SiteLogsTab.vue',
    'web/src/pages/SettingsPage.vue',
  ]) {
    const source = fs.readFileSync(file, 'utf8');
    assert.ok(source.includes('useClipboard'), `${file} 必须接入 useClipboard`);
  }

  const spec = JSON.parse(fs.readFileSync('openapi.json', 'utf8'));
  assert.ok(spec.paths['/api/v1/audit/copy']?.post, 'OpenAPI 必须声明剪贴板复制审计接口');
});

test('P2-12 前端 API client：统一 baseURL、CSRF、错误、401、超时取消与竞态状态契约', () => {
  const client = fs.readFileSync('web/src/api/client.ts', 'utf8');
  for (const token of [
    "export const API_BASE = '/app/fnbox'",
    'DEFAULT_REQUEST_TIMEOUT_MS',
    'class ApiError',
    'status?: number',
    'hint?: string',
    'retriable?: boolean',
    'requestId?: string',
    'setUnauthorizedHandler',
    'x-fnbox-csrf',
    "credentials: 'same-origin'",
    'AbortController',
    'timeoutTimer',
    'FNBOX_REQUEST_TIMEOUT',
    'FNBOX_REQUEST_ABORTED',
    'FNBOX_NETWORK_ERROR',
    "response.status === 401 && path !== '/api/v1/session'",
    "response.headers.get('x-request-id')",
  ]) assert.ok(client.includes(token), `API client 缺少：${token}`);

  const asyncState = fs.readFileSync('web/src/composables/useAsyncState.ts', 'utf8');
  for (const token of [
    'const data = ref<T | null>(initialData)',
    'const loading = ref(false)',
    'const error = ref(\'\')',
    'let sequence = 0',
    'AbortController',
    'requestId !== sequence',
    'onBeforeUnmount(reset)',
    'resetDataOnRun',
  ]) assert.ok(asyncState.includes(token), `useAsyncState 缺少：${token}`);

  const dashboard = fs.readFileSync('web/src/pages/DashboardPage.vue', 'utf8');
  for (const token of ['useAsyncState<DashboardData>', 'dashboardState.run(', 'api<DashboardData>(\'/api/v1/pages/dashboard\', { signal })', 'throwOnError: false']) {
    assert.ok(dashboard.includes(token), `仪表盘必须接入竞态保护状态：${token}`);
  }

  const main = fs.readFileSync('web/src/main.ts', 'utf8');
  assert.ok(main.includes('setUnauthorizedHandler') && main.includes('useSessionStore(pinia).markUnauthorized()'), '应用入口必须注册 401 会话失效处理');
  const sessionStore = fs.readFileSync('web/src/stores/session.ts', 'utf8');
  assert.ok(sessionStore.includes('markUnauthorized(') && sessionStore.includes("setCsrfToken('')"), '会话 store 必须提供 401 清理动作');

  const apiFiles = fs.readdirSync('web/src/api', { recursive: true }).filter((name) => name.endsWith('.ts'));
  for (const file of apiFiles) {
    if (file === 'client.ts') continue;
    const source = fs.readFileSync(`web/src/api/${file}`, 'utf8');
    assert.ok(!/\bfetch\s*\(/.test(source), `${file} 不得绕过统一 API client 直接 fetch`);
  }
});

test('P2-13a 统一状态视图：加载、空态、错误、权限与能力受限状态', () => {
  const stateView = fs.readFileSync('web/src/components/StateView.vue', 'utf8');
  for (const token of [
    "type StateVariant = 'loading' | 'empty' | 'error' | 'forbidden' | 'capability'",
    'variant: StateVariant',
    'defineEmits<{ retry: [] }>()',
    ":role=\"variant === 'loading' ? 'status' : 'alert'\"",
    'state-loading',
    'state-empty',
    'state-error',
    'state-forbidden',
    'state-capability',
    'prefers-reduced-motion',
  ]) assert.ok(stateView.includes(token), `StateView 缺少：${token}`);

  const dashboard = fs.readFileSync('web/src/pages/DashboardPage.vue', 'utf8');
  assert.ok(dashboard.includes("import StateView from '../components/StateView.vue'"), '仪表盘必须使用统一 StateView');
  assert.ok(dashboard.includes('variant="loading"') && dashboard.includes('variant="error"'), '仪表盘必须区分加载与错误状态');
  assert.ok(!dashboard.includes('class="card loading-card"'), '仪表盘不得继续使用页面级加载卡片');
  assert.ok(!dashboard.includes('class="card error-card"'), '仪表盘不得继续使用页面级错误卡片');
});

test('P2-13b 危险确认内核：影响说明、确认词、提交态、焦点与滚动锁定', () => {
  const uiStore = fs.readFileSync('web/src/stores/ui.ts', 'utf8');
  for (const token of [
    'impact?: string[]',
    'requireConfirmWord?: boolean',
    'confirmWord?: string',
    'onConfirm?: () => Promise<void>',
    'wordInput: string',
    'error: string',
    'busy: boolean',
    'setConfirmWordInput(',
    'async submitConfirm()',
    'this.confirm.busy = true',
    'if (this.confirm.busy && !value) return',
  ]) assert.ok(uiStore.includes(token), `UI store 缺少危险确认能力：${token}`);

  const shell = fs.readFileSync('web/src/components/layout/AppShell.vue', 'utf8');
  for (const token of [
    'confirmWordRef',
    'document.body.style.overflow = \'hidden\'',
    'document.body.style.overflow = \'\'',
    'onConfirmKeydown',
    'closeConfirmOnBackdrop',
    'aria-labelledby="confirm-title"',
    'aria-describedby="confirm-detail confirm-impact confirm-error"',
    'ui.confirm.impact.length',
    'ui.confirm.requireConfirmWord',
    'ui.setConfirmWordInput',
    'ui.submitConfirm()',
    'ui.confirm.busy',
    '执行中…',
  ]) assert.ok(shell.includes(token), `AppShell 危险确认弹窗缺少：${token}`);

  const imagesTab = fs.readFileSync('web/src/pages/docker/ImagesTab.vue', 'utf8');
  for (const token of [
    'requireConfirmWord: true',
    'confirmWord,',
    'confirmWordLabel: confirmWord',
    'impact,',
  ]) assert.ok(imagesTab.includes(token), `Docker 镜像操作必须接入黄/红确认词：${token}`);

  const css = fs.readFileSync('web/src/styles/main.css', 'utf8');
  for (const token of ['.confirm-impact', '.confirm-word-field', '.confirm-error', '.confirm-foot .btn:disabled']) {
    assert.ok(css.includes(token), `全局确认弹窗样式缺少：${token}`);
  }
});

test('P2-13c 统一数据表格：桌面表、移动卡片、状态视图与网络页接入', () => {
  const dataTable = fs.readFileSync('web/src/components/DataTable.vue', 'utf8');
  for (const token of [
    'generic="T extends object"',
    'interface DataTableColumn',
    'rowKey: (row: T) => string',
    'loading?: boolean',
    'emptyTitle?: string',
    "import StateView from './StateView.vue'",
    'variant="loading"',
    'variant="empty"',
    'resource-table-scroll desktop-table',
    'resource-mobile-cards',
    'name="cell"',
    'name="actions"',
    'name="mobile-title"',
    'name="mobile-subtitle"',
    'name="mobile-status"',
  ]) assert.ok(dataTable.includes(token), `DataTable 缺少：${token}`);

  const networks = fs.readFileSync('web/src/pages/docker/NetworksTab.vue', 'utf8');
  for (const token of [
    "import DataTable from '../../components/DataTable.vue'",
    '<DataTable',
    ':columns="columns"',
    ':rows="filtered"',
    ':row-key="(row) => row.id"',
    ':loading="store.loading.networks"',
    '#cell="{ row, column }"',
    '#mobile-title="{ row }"',
    '#mobile-subtitle="{ row }"',
    '#mobile-status="{ row }"',
    '#actions="{ row }"',
    'requireConfirmWord: true',
    'confirmWord,',
    'confirmWordLabel: confirmWord',
  ]) assert.ok(networks.includes(token), `NetworksTab 未接入统一表格/确认词：${token}`);
  assert.ok(!networks.includes('resource-mobile-cards'), 'NetworksTab 不应继续维护页面级移动卡片结构');
});

test('P2-13d 统一抽屉：焦点循环、滚动锁定、Esc、移动底部 sheet 与网络详情接入', () => {
  const drawer = fs.readFileSync('web/src/components/Drawer.vue', 'utf8');
  for (const token of [
    '<Teleport to="body">',
    'role="dialog"',
    'aria-modal="true"',
    ':aria-labelledby="titleId"',
    'closeOnBackdrop?: boolean',
    'closeOnEsc?: boolean',
    'function focusableElements()',
    "event.key !== 'Tab'",
    'event.shiftKey && document.activeElement === first',
    'last?.focus()',
    "document.body.style.overflow = 'hidden'",
    "document.body.style.overflow = previousOverflow",
    "event.key === 'Escape' && props.closeOnEsc && !ui.confirm.open",
    'name="footer"',
    '@media (max-width: 560px)',
    'max-height: 92dvh',
    'env(safe-area-inset-bottom)',
  ]) assert.ok(drawer.includes(token), `Drawer 缺少：${token}`);

  const networks = fs.readFileSync('web/src/pages/docker/NetworksTab.vue', 'utf8');
  for (const token of [
    "import Drawer from '../../components/Drawer.vue'",
    '<Drawer :open="detailOpen"',
    'width="680px"',
    '@close="detailOpen = false"',
    '网络详情 ·',
    '<template #footer>',
    '关闭详情',
  ]) assert.ok(networks.includes(token), `NetworksTab 未接入统一抽屉：${token}`);
  assert.ok(!networks.includes('<Modal :open="detailOpen"'), '网络详情不应继续使用居中 Modal');
});

test('P2-13e 敏感输入收敛：多行密钥组件、动态密码字段与裸 password 扫描', () => {
  const secretTextarea = fs.readFileSync('web/src/components/SecretTextarea.vue', 'utf8');
  for (const token of [
    'const visible = ref(false)',
    'const maskedDisplay = computed',
    'v-if="visible"',
    'v-else',
    'readonly',
    'aria-readonly="true"',
    'class="eye-btn"',
    ':aria-pressed="visible"',
    'spellcheck="false"',
  ]) assert.ok(secretTextarea.includes(token), `SecretTextarea 缺少：${token}`);

  const main = fs.readFileSync('web/src/main.ts', 'utf8');
  assert.ok(main.includes("import SecretTextarea from './components/SecretTextarea.vue'"));
  assert.ok(main.includes("app.component('SecretTextarea', SecretTextarea)"));

  const terminal = fs.readFileSync('web/src/pages/TerminalPage.vue', 'utf8');
  assert.ok(terminal.includes('<SecretTextarea v-model="form.privateKey"'));
  assert.ok(!terminal.includes('<textarea v-model="form.privateKey"'), 'SSH 私钥不应使用明文 textarea');

  const sites = fs.readFileSync('web/src/pages/SitesPage.vue', 'utf8');
  assert.ok(sites.includes('<SecretTextarea v-model="createCertKey"'));
  assert.ok(!sites.includes('<textarea v-model="createCertKey"'), '站点证书私钥不应使用明文 textarea');

  const certs = fs.readFileSync('web/src/pages/CertsPage.vue', 'utf8');
  assert.ok(certs.includes('<SecretTextarea v-model="uploadKey"'));
  assert.ok(!certs.includes('<textarea v-model="uploadKey"'), '上传证书私钥不应使用明文 textarea');

  const dynamic = fs.readFileSync('web/src/pages/DynamicPage.vue', 'utf8');
  assert.ok(dynamic.includes("field.type === 'password'"));
  assert.ok(dynamic.includes('<SecretInput'));
  assert.ok(!dynamic.includes("field.type === 'password' ? 'password'"), '动态表单不应再渲染裸 password input');

  const pageFiles = fs.readdirSync('web/src/pages', { recursive: true }).filter((file) => file.endsWith('.vue'));
  const rawPasswordInputs = [];
  for (const file of pageFiles) {
    const content = fs.readFileSync(path.join('web/src/pages', file), 'utf8');
    if (/<input\b[^>]*\btype=["']password["']/.test(content)) rawPasswordInputs.push(file);
  }
  assert.deepEqual(rawPasswordInputs, [], `页面仍存在裸 password input：${rawPasswordInputs.join(', ')}`);

  const media = fs.readFileSync('web/src/pages/MediaLibraryPage.vue', 'utf8');
  assert.ok(media.includes('useSecretReveal'));
  assert.ok(media.includes('toggleApiKey'));
  assert.ok(media.includes('revealMediaApiKey'));
});

test('D3.1-01 应用中心：五态、红/黄动作确认词、手动 FPK 先确认后上传与后端审计', () => {
  const page = fs.readFileSync('web/src/pages/AppStorePage.vue', 'utf8');
  for (const token of [
    "import StateView from '../components/StateView.vue'",
    'variant="loading"',
    'variant="error"',
    '@retry="load"',
    'variant="empty"',
    'requireConfirmWord: red || yellow',
    'confirmWord: confirmWord || undefined',
    'action === \'uninstall\'',
    '不会自动删除备份或旧面板数据',
    "confirmWord: 'APPLY'",
  ]) assert.ok(page.includes(token), `AppStorePage 缺少：${token}`);

  const uploadStart = page.indexOf('async function uploadAndInstall');
  const confirmIndex = page.indexOf('await ui.confirmAction', uploadStart);
  const uploadIndex = page.indexOf("fetch('/app/fnbox/api/v1/appstore/upload'", uploadStart);
  assert.ok(uploadStart >= 0 && confirmIndex > uploadStart, '手动 FPK 安装函数缺少确认流程');
  assert.ok(uploadIndex > confirmIndex, '手动 FPK 必须先完成 APPLY 确认，再上传安装包');

  const domain = fs.readFileSync('src/domain/appstore.ts', 'utf8');
  for (const token of [
    'if (RED.has(action)) requireRed(confirm)',
    "if (YELLOW.has(action) && confirm !== 'YES')",
    "if (confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 APPLY'",
    "audit(actor, 'appstore.action', action",
    "audit(actor, 'appstore.github.install', repo",
    "audit(actor, 'appstore.upload.install'",
  ]) assert.ok(domain.includes(token), `appstore 域缺少：${token}`);
});

test('D3.1-02 应用中心源管理：fnpack/GitHub 源状态、删除影响与提交中状态', () => {
  const page = fs.readFileSync('web/src/pages/AppStorePage.vue', 'utf8');
  for (const token of [
    'const fnpackLoading = ref(false)',
    'const fnpackError = ref(\'\')',
    'const sourceRemovingId = ref(\'\')',
    'const deletingSourceId = ref(\'\')',
    'const togglingSourceId = ref(\'\')',
    'variant="loading"\n          title="正在加载 fnpack 源"',
    'variant="error"\n          title="fnpack 源加载失败"',
    '@retry="loadFnpackSources"',
    'variant="empty"\n            title="还没有 fnpack 源"',
    'impact: [\n        `目标源：${source.repo}',
    'impact: [\n        `目标源：${source.name}（${source.url}）。`',
    ':disabled="fnpackLoading || deletingSourceId === source.id"',
    ':disabled="fnpackLoading || togglingSourceId === source.id"',
    'sourceRemovingId === source.id ? \'移除中…\' : \'删除\'',
    'deletingSourceId === source.id ? \'删除中…\' : \'删除\'',
  ]) assert.ok(page.includes(token), `AppStorePage 源管理缺少：${token}`);

  const domain = fs.readFileSync('src/domain/fnpack-sources.ts', 'utf8');
  assert.ok(domain.includes('audit('), 'fnpack 源域应保留审计写入');
  const server = fs.readFileSync('src/server.ts', 'utf8');
  assert.ok(server.includes("path: '/api/v1/appstore/fnpack-sources/:id'"), 'fnpack 源动态路由应在注册器中');
  assert.ok(server.includes("path: '/api/v1/appstore/sources'"), 'GitHub 源路由应在注册器中');
});

test('D3.1-03 fnpack 安装预览：加载/失败/执行错误/读回结果与 APPLY 执行', () => {
  const page = fs.readFileSync('web/src/pages/AppStorePage.vue', 'utf8');
  for (const token of [
    'const fnpackPreviewLoading = ref(false)',
    'const fnpackPreviewError = ref(\'\')',
    'const fnpackInstallError = ref(\'\')',
    'const fnpackInstallResult = ref<FnpackInstallResult | null>(null)',
    'function closeFnpackPreview()',
    'variant="loading" title="正在生成安装预览"',
    'variant="error" title="安装预览失败"',
    '@retry="previewApp && openFnpackPreview(previewApp)"',
    'variant="error" compact :message="fnpackInstallError"',
    'class="preview-success" role="status" aria-live="polite"',
    'fnpackInstallResult.readback',
    'const result = await api<FnpackInstallResult>(\'/api/v1/appstore/fnpack-install/apply\'',
    "confirm: 'APPLY'",
  ]) assert.ok(page.includes(token), `fnpack 预览/执行缺少：${token}`);

  const domain = fs.readFileSync('src/domain/fnpack-sources.ts', 'utf8');
  for (const token of [
    "if (String(body.confirm ?? '') !== 'APPLY')",
    'const readback = await appCenterCli<NativeList>(uid, [\'app\', \'list\'])',
    'audit(actor, \'appstore.fnpack.install\'',
    'return { action: \'install-fpk\', result: result.data, ms: Date.now() - started, path: finalPath, readback: installed ?? null }',
  ]) assert.ok(domain.includes(token), `fnpack 安装域缺少：${token}`);
});

test('D3.1-04 应用中心验收收口：图标代理白名单、动作确认与审计测试固定', () => {
  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const token of [
    "const hosts = new Set(['appcenter-static.fnnas.com','github.com','avatars.githubusercontent.com']);",
    'if (target.protocol !== \'https:\' || !hosts.has(target.hostname))',
    'if (!r.ok || !hosts.has(finalHost))',
    'if (!/^image\\/(png|jpeg|webp|gif)$/i.test(type))',
    'if (buf.length < 64 || buf.length > 5 * 1024 * 1024)',
  ]) assert.ok(server.includes(token), `图标代理缺少安全约束：${token}`);

  const domain = fs.readFileSync('src/domain/appstore.ts', 'utf8');
  for (const token of [
    'if (RED.has(action)) requireRed(confirm);',
    "if (YELLOW.has(action) && confirm !== 'YES')",
    "audit(actor, 'appstore.action', action, { appName, ok: true, ms: r.ms });",
  ]) assert.ok(domain.includes(token), `应用中心动作域缺少：${token}`);

  const actionUnit = fs.readFileSync('tests/unit/appstore-action.test.mjs', 'utf8');
  assert.ok(actionUnit.includes('appstore 红/黄动作确认词在调用原生 CLI 前校验'));
  assert.ok(actionUnit.includes('"target":"start"'));
  assert.ok(actionUnit.includes('"target":"uninstall"'));

  const integration = fs.readFileSync('tests/integration.test.mjs', 'utf8');
  assert.ok(integration.includes('D3.1-04 应用中心图标代理只允许 HTTPS 白名单主机'));
  assert.ok(integration.includes("'http://github.com/owner/repo.png'"));
  assert.ok(integration.includes("'https://evil.example.com/owner/repo.png'"));
});

test('D3.2-01 Docker 容器动作：单/批量影响说明、确认词与后端执行前校验', () => {
  const page = fs.readFileSync('web/src/pages/DockerPage.vue', 'utf8');
  for (const token of [
    'const impact = isRemove',
    'requireConfirmWord: true',
    'confirmWordLabel: confirmWord',
    '后端独立校验管理员、CSRF、APPLY 确认词和 docker.container.rm 审计',
    '后端逐个校验管理员、CSRF、确认词和原生动作审计；单个失败不会回滚已成功动作',
    "runBatch('docker.container.start', '启动', 'yellow', 'YES')",
    "runBatch('docker.container.stop', '停止', 'red', 'APPLY')",
    "runBatch('docker.container.rm', '删除', 'red', 'APPLY')",
  ]) assert.ok(page.includes(token), `Docker 容器确认缺少：${token}`);

  const server = fs.readFileSync('src/server.ts', 'utf8');
  assert.ok(server.includes("if (found.risk === 'yellow' && String(b.confirm ?? '') !== 'YES')"));
  assert.ok(server.includes("if (found.risk === 'red' && String(b.confirm ?? '') !== 'APPLY')"));

  const integration = fs.readFileSync('tests/integration.test.mjs', 'utf8');
  assert.ok(integration.includes('D3.2-01 Docker 容器原生动作确认词在调用执行器前校验'));
  assert.ok(integration.includes("action: 'docker.container.start'"));
  assert.ok(integration.includes("action: 'docker.container.stop'"));
});

test('D3.2-02 Docker 数据卷：创建 YES、删除 APPLY、影响说明与审计', () => {
  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const token of [
    "if (String(b.confirm ?? '') !== 'YES') throw new AppError('FNBOX_PRECONDITION', '创建数据卷需要确认词 YES'",
    "if (String(b.confirm ?? '') !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '删除数据卷需要确认词 APPLY'",
    "audit(principal.username, 'docker.volume.create', name, { driver, ok: true })",
    "audit(principal.username, 'docker.volume.delete', name, { force, ok: true })",
  ]) assert.ok(server.includes(token), `数据卷后端缺少：${token}`);

  const page = fs.readFileSync('web/src/pages/docker/VolumesTab.vue', 'utf8');
  for (const token of [
    "import StateView from '../../components/StateView.vue'",
    'retry-label="重新探测"',
    "confirmWord: 'YES'",
    "confirmWord: 'APPLY'",
    '卷内数据不可恢复；后端独立校验管理员、CSRF、APPLY 确认词和 docker.volume.delete 审计',
    'createDockerVolume(name, driver, \'YES\')',
    "deleteDockerVolume(row.name, true, 'APPLY')",
  ]) assert.ok(page.includes(token), `数据卷页面缺少：${token}`);

  const api = fs.readFileSync('web/src/api/docker.ts', 'utf8');
  assert.ok(api.includes("confirm: 'YES' = 'YES'"));
  assert.ok(api.includes("confirm: 'APPLY' = 'APPLY'"));

  const integration = fs.readFileSync('tests/integration.test.mjs', 'utf8');
  assert.ok(integration.includes('D3.2-02 Docker 数据卷创建/删除在 Docker 调用前校验确认词'));
});

test('D3.2-02b Docker 镜像/网络：五态、黄红确认词、影响说明与提交态', () => {
  const images = fs.readFileSync('web/src/pages/docker/ImagesTab.vue', 'utf8');
  for (const token of [
    "import StateView from '../../components/StateView.vue'",
    'retry-label="重新探测"',
    'requireConfirmWord: true',
    'confirmWordLabel: confirmWord',
    '目标动作：${label}；动作标识：${action}',
    ':disabled="!!pending" @click="openExport(row)"',
  ]) assert.ok(images.includes(token), `镜像页缺少：${token}`);

  const networks = fs.readFileSync('web/src/pages/docker/NetworksTab.vue', 'utf8');
  for (const token of [
    "import StateView from '../../components/StateView.vue'",
    'retry-label="重新探测"',
    'requireConfirmWord: true',
    'confirmWordLabel: confirmWord',
    '断开操作不会删除容器或其数据',
    '后端独立校验管理员、CSRF、APPLY 确认词和原生动作审计',
  ]) assert.ok(networks.includes(token), `网络页缺少：${token}`);

  const integration = fs.readFileSync('tests/integration.test.mjs', 'utf8');
  assert.ok(integration.includes('D3.2-02b Docker 镜像/网络原生动作在执行器前校验确认词'));
});

test('D3.2-03a Docker Compose/仓库/设置：确认词、影响说明与统一状态', () => {
  const compose = fs.readFileSync('web/src/pages/docker/ComposeTab.vue', 'utf8');
  for (const token of [
    "import StateView from '../../components/StateView.vue'",
    'retry-label="重新探测"',
    'requireConfirmWord: true',
    'confirmWordLabel: confirmWord',
    '目标项目：${row.name}；动作标识：${action}',
    '确认创建 Compose 项目',
    "confirmWord: 'YES'",
    ':disabled="!!pending" @click="openEditor(row)"',
  ]) assert.ok(compose.includes(token), `Compose 页缺少：${token}`);

  const registry = fs.readFileSync('web/src/pages/docker/RegistryTab.vue', 'utf8');
  for (const token of [
    "import StateView from '../../components/StateView.vue'",
    'retry-label="重新搜索"',
    'requireConfirmWord: true',
    "confirmWord: 'YES'",
    'docker.image.pull 原生动作审计',
  ]) assert.ok(registry.includes(token), `仓库页缺少：${token}`);

  const settings = fs.readFileSync('web/src/pages/docker/SettingsTab.vue', 'utf8');
  for (const token of [
    "import StateView from '../../components/StateView.vue'",
    'variant="loading"',
    'variant="error"',
    'retry-label="重新读取"',
    '当前为只读视图',
  ]) assert.ok(settings.includes(token), `Docker 设置页缺少：${token}`);

  const integration = fs.readFileSync('tests/integration.test.mjs', 'utf8');
  assert.ok(integration.includes('D3.2-03a Docker Compose 原生动作在执行器前校验确认词'));
});

test('D3.2-03b Compose 编辑器：APPLY、备份回读、升级步骤与统一状态', () => {
  const modal = fs.readFileSync('web/src/pages/docker/ComposeEditorModal.vue', 'utf8');
  for (const token of [
    "import StateView from '../../components/StateView.vue'",
    'variant="loading"',
    'variant="error"',
    'retry-label="重新读取"',
    'requireConfirmWord: true',
    "confirmWord: 'APPLY'",
    '保存前在 fnbox 数据目录保留备份',
    '部分步骤失败不会自动回滚已写入文件或已完成的容器动作',
    'saveComposeFile(props.row.name, content.value, props.row.file || undefined)',
    'upgradeComposeProject(props.row.name, saved.file, { build: true, restart: true })',
  ]) assert.ok(modal.includes(token), `Compose 编辑器缺少：${token}`);

  const api = fs.readFileSync('web/src/api/docker.ts', 'utf8');
  assert.ok(api.includes("body: JSON.stringify({ project, file, content, confirm: 'APPLY' })"));
  assert.ok(api.includes("body: JSON.stringify({ project, file, confirm: 'APPLY', build: options.build !== false, restart: options.restart !== false })"));

  const server = fs.readFileSync('src/server.ts', 'utf8');
  assert.ok(server.includes("if (String(b.confirm ?? '') !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '保存 Compose 需要确认词 APPLY'"));
  assert.ok(server.includes("if (String(b.confirm ?? '') !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '升级重建需要确认词 APPLY'"));

  const domain = fs.readFileSync('src/domain/docker-compose.ts', 'utf8');
  for (const token of [
    "audit(actor, 'docker.compose.file.save', ref.name, { file: ref.file, source, bytes: Buffer.byteLength(content, 'utf8'), backup })",
    'if (after.content.replace(/\\r\\n/g, \'\\n\') !== content.replace(/\\r\\n/g, \'\\n\'))',
    'const backupDir = dataPath(\'compose-backups\', ref.name)',
  ]) assert.ok(domain.includes(token), `Compose 域缺少：${token}`);
});

test('D3.2-03c Docker 日志与镜像详情：加载/错误/重试状态', () => {
  const dockerPage = fs.readFileSync('web/src/pages/DockerPage.vue', 'utf8');
  for (const token of [
    "import StateView from '../components/StateView.vue'",
    'const logsError = ref(\'\')',
    'logsError.value = error instanceof Error ? error.message : String(error)',
    'variant="loading"',
    'title="正在读取容器日志"',
    'title="容器日志读取失败"',
    'retry-label="重新读取"',
    '@retry="loadLogs"',
    ':disabled="logsLoading"',
  ]) assert.ok(dockerPage.includes(token), `容器日志缺少：${token}`);

  const images = fs.readFileSync('web/src/pages/docker/ImagesTab.vue', 'utf8');
  for (const token of [
    'const inspectError = ref(\'\')',
    'inspectError.value = error instanceof Error ? error.message : \'镜像详情读取失败\'',
    'title="正在读取镜像配置"',
    'title="镜像详情读取失败"',
    '@retry="inspectRow && openInspect(inspectRow)"',
  ]) assert.ok(images.includes(token), `镜像详情缺少：${token}`);
});

test('D3.3-01 文件计划：复制/移动/恢复 YES，删除/彻底删除 APPLY', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  for (const token of [
    "if (p.kind.startsWith('files.'))",
    "if (p.risk === 'yellow' && (input.confirm ?? '') !== 'YES')",
    "if (p.risk === 'red' && (input.confirm ?? '') !== 'APPLY')",
  ]) assert.ok(plans.includes(token), `文件计划后端缺少：${token}`);

  const page = fs.readFileSync('web/src/pages/FilesPage.vue', 'utf8');
  for (const token of [
    "createFilePlan('files.copy'",
    "createFilePlan('files.move'",
    "createFilePlan('files.delete'",
    "createFilePlan('files.restore'",
    "createFilePlan('files.purge'",
    "requireConfirmWord: true",
    "confirmWord: 'YES'",
    "confirmWord: 'APPLY'",
    "applyFilePlan(plan.id, plan.resourceVersion, 'YES')",
    "applyFilePlan(plan.id, plan.resourceVersion, 'APPLY')",
    "const deleteSaving = ref(false)",
  ]) assert.ok(page.includes(token), `文件页缺少：${token}`);
});

test('D3.3-02 文件上传/在线保存：确认词、统一状态与 API 透传', () => {
  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const token of [
    "const uploadConfirm = url.searchParams.get('confirm') ?? ''",
    "if (overwrite) {",
    "if (uploadConfirm !== 'APPLY')",
    "if (uploadConfirm !== 'YES')",
    "if (String(b.confirm ?? '') !== 'YES')",
  ]) assert.ok(server.includes(token), `文件写路由缺少：${token}`);

  const api = fs.readFileSync('web/src/api/files.ts', 'utf8');
  for (const token of [
    "export function uploadFile(dir: string, file: File, overwrite = false, confirm: 'YES' | 'APPLY' = 'YES')",
    "new URLSearchParams({ path: dir, confirm })",
    "export function saveFileContent(path: string, content: string, confirm: 'YES' = 'YES')",
    "body: JSON.stringify({ path, content, confirm })",
  ]) assert.ok(api.includes(token), `文件 API 缺少：${token}`);

  const page = fs.readFileSync('web/src/pages/FilesPage.vue', 'utf8');
  for (const token of [
    "import StateView from '../components/StateView.vue'",
    "uploadFile(currentPath.value, file, false, 'YES')",
    "uploadFile(currentPath.value, file, true, 'APPLY')",
    "saveFileContent(editorPath.value, editorContent.value, 'YES')",
    'title="文件目录不可用"',
    'title="回收站加载失败"',
    ':variant="loading ? \'loading\' : \'empty\'"',
  ]) assert.ok(page.includes(token), `文件页状态/上传保存缺少：${token}`);
});

test('D3.3-03 文件路径安全：空字节、realpath 根边界与 2MB 保存上限', () => {
  const safe = fs.readFileSync('src/core/fs-safe.ts', 'utf8');
  for (const token of [
    "input.includes('\\0')",
    'fs.realpathSync(abs)',
    'const roots = ALLOWED_ROOTS.map',
    "throw new AppError('FNBOX_FORBIDDEN', '路径越界'",
  ]) assert.ok(safe.includes(token), `路径安全内核缺少：${token}`);

  const server = fs.readFileSync('src/server.ts', 'utf8');
  assert.ok(server.includes('if (Buffer.byteLength(content, \'utf8\') > 2 * 1024 * 1024)'), '在线保存必须限制 2MB');
});

test('D3.4-01 存储与电源只读：计划、原生适配器和存储页静态收敛', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  for (const token of [
    "const READ_ONLY_DENIED_PREFIXES = ['storage.', 'power.']",
    "throw new AppError('FNBOX_FORBIDDEN', '存储、硬盘、电源与重启能力保持只读'",
    '.filter((kind) => !isPermanentlyReadOnlyKind(kind))',
  ]) assert.ok(plans.includes(token), `计划只读策略缺少：${token}`);

  const native = fs.readFileSync('src/adapters/native.ts', 'utf8');
  assert.ok(!native.includes("id: 'storage.mount'"), '不得暴露 storage.mount 原生写动作');
  assert.ok(!native.includes("id: 'storage.umount'"), '不得暴露 storage.umount 原生写动作');
  for (const token of [
    "id.startsWith('power.')",
    "id.startsWith('storage.') && id !== 'storage.overview'",
    "throw new AppError('FNBOX_FORBIDDEN', '存储、硬盘、电源与重启能力保持只读'",
  ]) assert.ok(native.includes(token), `原生只读守卫缺少：${token}`);

  const pages = fs.readFileSync('src/domain/pages.ts', 'utf8');
  const start = pages.indexOf("if (id === 'storage')");
  const end = pages.indexOf("if (id === 'shares')", start);
  assert.ok(start >= 0 && end > start, '缺少 storage 页面定义');
  const storageBlock = pages.slice(start, end);
  assert.ok(storageBlock.includes("title: '只读边界'"), '存储页必须展示只读边界');
  assert.ok(storageBlock.includes('不提供格式化、挂载、卸载、存储池变更、快照删除、关机或重启操作'), '存储页必须明确禁止写操作');
  assert.ok(!storageBlock.includes("type: 'actions'"), '存储页不得包含动作区');

  const router = fs.readFileSync('web/src/router/index.ts', 'utf8');
  assert.ok(router.includes("path: '/storage'") && router.includes("pageId: 'storage'"), '存储路由必须挂载到只读动态页');
});

test('D3.5-01 用户域只读：写动作移除、页面边界、管理员门禁和敏感字段收敛', () => {
  const native = fs.readFileSync('src/adapters/native.ts', 'utf8');
  for (const actionId of ["id: 'users.add'", "id: 'users.mod'", "id: 'users.set-admin'"]) {
    assert.ok(!native.includes(actionId), `不得暴露未验证用户写动作：${actionId}`);
  }
  assert.ok(native.includes("id.startsWith('users.') && id !== 'users.list' && id !== 'users.info'"), '用户写动作必须有执行器纵深守卫');
  assert.ok(native.includes("用户写操作尚未获得官方能力证据"), '用户写动作拒绝原因必须明确');

  const pages = fs.readFileSync('src/domain/pages.ts', 'utf8');
  const start = pages.indexOf("if (id === 'users')");
  const end = pages.indexOf("if (id === 'security')", start);
  assert.ok(start >= 0 && end > start, '缺少 users 页面定义');
  const usersBlock = pages.slice(start, end);
  assert.ok(usersBlock.includes("title: '只读边界'"), '用户页必须展示只读边界');
  assert.ok(usersBlock.includes('不创建、删除、改名或重置用户'), '用户页必须明确禁止账号写操作');
  assert.ok(!usersBlock.includes("nativeAction: 'users."), '用户页不得绑定用户写动作');
  assert.ok(!usersBlock.includes("users.add") && !usersBlock.includes("users.mod") && !usersBlock.includes("users.set-admin"), '用户页不得引用未验证写动作');

  const server = fs.readFileSync('src/server.ts', 'utf8');
  assert.ok(server.includes("if (id === 'audit' || id === 'users') requireAdmin(principal);"), '用户动态页必须管理员门禁');

  const monitor = fs.readFileSync('src/domain/users-monitor.ts', 'utf8');
  assert.ok(!monitor.includes('/etc/shadow'), '用户监控不得读取 shadow 密码哈希文件');
  assert.ok(monitor.includes("getent', ['passwd']"), '用户监控只能读取 passwd 元数据');

  const router = fs.readFileSync('web/src/router/index.ts', 'utf8');
  assert.ok(router.includes("path: `/${page.id}`") && router.includes("pageId: page.id"), 'PAGE_DEFS 中的用户页必须由动态路由挂载');
  assert.ok(pages.includes("users: '用户与权限'"), '用户页必须登记在页面定义中');
});

test('D3.6-01 日志域查询边界、审计导出和前端状态收敛', () => {
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const searchStart = server.indexOf("path: '/api/v1/logs/search'");
  const searchEnd = server.indexOf("path: '/api/v1/monitor/system'", searchStart);
  assert.ok(searchStart >= 0 && searchEnd > searchStart, '缺少日志搜索路由');
  const searchRoute = server.slice(searchStart, searchEnd);
  assert.ok(searchRoute.includes('qRaw.length > 200'), '搜索关键字必须限制长度');
  assert.ok(searchRoute.includes('limit < 1 || limit > 200'), '日志条数必须限制在 1-200');
  assert.ok(searchRoute.includes('from && to && from > to'), '日期范围必须校验顺序');
  assert.ok(searchRoute.includes("if (source !== 'events') requireAdmin(principal)"), '审计/变更日志必须管理员门禁');

  const exportStart = server.indexOf("path: '/api/v1/audit/export'");
  const exportEnd = server.indexOf("path: '/api/v1/audit/verify'", exportStart);
  const exportRoute = server.slice(exportStart, exportEnd);
  assert.ok(exportRoute.includes('admin: true'), '审计导出必须注册管理员策略');
  assert.ok(exportRoute.includes("audit(principal.username, 'audit.export'"), '审计导出必须写审计');

  const logsApi = fs.readFileSync('web/src/api/logs.ts', 'utf8');
  assert.ok(logsApi.includes('query.from') && logsApi.includes('query.to') && logsApi.includes('query.limit'), '前端日志 API 必须传递日期和条数范围');

  const page = fs.readFileSync('web/src/pages/LogsPage.vue', 'utf8');
  assert.ok(page.includes("import StateView from '../components/StateView.vue'"), '日志页必须使用统一状态视图');
  assert.ok(page.includes('import { ApiError } from \'../api/client\''), '日志页必须识别 403 状态');
  assert.ok(page.includes('visibleSources') && page.includes('canExportAudit'), '审计来源和导出按钮必须按管理员身份收敛');
  assert.ok(page.includes('from: fromDate.value || undefined') && page.includes('limit: 200'), '日志查询必须传递日期范围和固定上限');
  assert.ok(!page.includes('<div v-if="error" class="card error-card">'), '旧错误卡片必须迁移到 StateView');
});

test('D3.7-01 下载域只读收口：未验证写动作移除、只读页面登记和执行器守卫', () => {
  const native = fs.readFileSync('src/adapters/native.ts', 'utf8');
  for (const actionId of ["id: 'download.add'", "id: 'download.pause'", "id: 'download.resume'", "id: 'download.rm'"]) {
    assert.ok(!native.includes(actionId), `不得暴露未验证下载写动作：${actionId}`);
  }
  assert.ok(native.includes("id.startsWith('download.') && id !== 'download.list'"), '下载写动作必须有执行器纵深守卫');
  assert.ok(native.includes('下载任务写操作尚未获得官方能力证据'), '下载写动作拒绝原因必须明确');
  assert.ok(native.includes("id: 'download.list'"), '必须保留 download.list 只读探测');

  const pages = fs.readFileSync('src/domain/pages.ts', 'utf8');
  assert.ok(pages.includes("pages: ['media', 'medialib', 'files', 'downloads', 'photos']"), '下载页必须进入媒体与文件导航组');
  assert.ok(pages.includes("downloads: '下载任务'"), '下载页必须登记标题');
  assert.ok(pages.includes("downloads: ['t5']"), '下载页必须标注 T5 能力要求');
  const start = pages.indexOf("if (id === 'downloads')");
  const end = pages.indexOf("if (id === 'files')", start);
  assert.ok(start >= 0 && end > start, '缺少 downloads 页面定义');
  const downloadBlock = pages.slice(start, end);
  assert.ok(downloadBlock.includes('只读边界'), '下载页必须展示只读边界');
  assert.ok(downloadBlock.includes('不提供新增、暂停、继续、删除或移动任务'), '下载页必须明确禁止任务写操作');
  assert.ok(downloadBlock.includes('UNVERIFIED'), '下载页必须标明真机结构未验证');
  assert.ok(!downloadBlock.includes("nativeAction: 'download."), '下载页不得绑定下载写动作');
  assert.ok(!downloadBlock.includes('download.add') && !downloadBlock.includes('download.pause') && !downloadBlock.includes('download.resume') && !downloadBlock.includes('download.rm'), '下载页不得引用未验证写动作');

  const router = fs.readFileSync('web/src/router/index.ts', 'utf8');
  assert.ok(router.includes("path: `/${page.id}`") && router.includes("pageId: page.id"), '下载页必须由动态路由挂载');
});

test('D3.8-01 相册域只读收口：目录探测、审计、未验证写动作守卫和页面登记', () => {
  const native = fs.readFileSync('src/adapters/native.ts', 'utf8');
  assert.ok(native.includes("id.startsWith('photos.') && !['photos.folders', 'photos.search', 'photos.info'].includes(id)"), '相册写动作必须有执行器纵深守卫');
  assert.ok(native.includes('相册写操作尚未获得官方能力证据'), '相册写动作拒绝原因必须明确');
  assert.ok(native.includes("id: 'photos.folders'"), '必须保留 photos.folders 只读探测');
  for (const actionId of ["id: 'photos.upload'", "id: 'photos.delete'", "id: 'photos.move'", "id: 'photos.share'"]) {
    assert.ok(!native.includes(actionId), `不得暴露未验证相册写动作：${actionId}`);
  }

  const pages = fs.readFileSync('src/domain/pages.ts', 'utf8');
  assert.ok(pages.includes("pages: ['media', 'medialib', 'files', 'downloads', 'photos']"), '相册页必须进入媒体与文件导航组');
  assert.ok(pages.includes("photos: '相册'"), '相册页必须登记标题');
  assert.ok(pages.includes("photos: ['t5']"), '相册页必须标注 T5 能力要求');
  const start = pages.indexOf("if (id === 'photos')");
  const end = pages.indexOf("if (id === 'files')", start);
  assert.ok(start >= 0 && end > start, '缺少 photos 页面定义');
  const photoBlock = pages.slice(start, end);
  assert.ok(photoBlock.includes('只读边界'), '相册页必须展示只读边界');
  assert.ok(photoBlock.includes('不提供上传、删除、移动、分享或修改照片'), '相册页必须明确禁止照片写操作');
  assert.ok(photoBlock.includes('UNVERIFIED'), '相册页必须标明真机结构未验证');
  assert.ok(photoBlock.includes("audit(uid, 'photos.read'"), '相册只读读取必须写审计');
  assert.ok(!photoBlock.includes("nativeAction: 'photos."), '相册页不得绑定相册写动作');

  const navigation = fs.readFileSync('web/src/config/navigation.ts', 'utf8');
  assert.ok(navigation.includes("photos: 'M4 5h16v14H4z"), '相册导航必须有图标');
  assert.ok(navigation.includes("{ id: 'photos', title: '相册', group: '媒体与文件' }"), '相册必须进入前端动态路由配置');
  assert.ok(navigation.includes("'downloads', 'photos'"), '相册必须进入 Vue 外壳迁移集合');
});

test('D3.9-01 百度网盘移除：原生域、动作和 T5 scope 不得残留', () => {
  const native = fs.readFileSync('src/adapters/native.ts', 'utf8');
  assert.ok(!native.includes("id: 'baidu'"), '原生域目录不得保留 baidu');
  assert.ok(!native.includes("id: 'baidu.status'"), '不得保留 baidu.status 动作');
  assert.ok(!native.includes("id: 'baidu.ls'"), '不得保留 baidu.ls 动作');
  assert.ok(!native.includes("id: 'baidu.mkdir'"), '不得保留 baidu.mkdir 动作');
  assert.ok(!native.includes("id: 'baidu.rm'"), '不得保留 baidu.rm 动作');
  assert.ok(!native.includes('trim.baidu_netdisk.all'), '原生适配器不得保留百度网盘 scope');
  assert.ok(native.includes("id.startsWith('baidu.')"), '百度网盘直调必须有执行器纵深守卫');
  assert.ok(native.includes('百度网盘能力已移除'), '百度网盘拒绝原因必须明确');

  const t5 = fs.readFileSync('src/adapters/t5.ts', 'utf8');
  assert.ok(!t5.includes('trim.baidu_netdisk.all'), 'T5 三级授权不得继续申请百度网盘 scope');

  const pages = fs.readFileSync('src/domain/pages.ts', 'utf8');
  assert.ok(!pages.includes('百度网盘'), '动态页面不得继续展示百度网盘入口');
});

test('D3.10-01 系统监控只读边界、五态和采集降级', () => {
  const page = fs.readFileSync('web/src/pages/MonitorPage.vue', 'utf8');
  assert.ok(page.includes("import StateView from '../components/StateView.vue'"), '系统监控页必须使用统一状态视图');
  assert.ok(page.includes("import { ApiError } from '../api/client'"), '系统监控页必须识别 403 错误');
  assert.ok(page.includes("import { useAsyncState } from '../composables/useAsyncState'"), '系统监控页必须使用竞态安全异步状态');
  assert.ok(page.includes('不提供关机、重启、挂载、格式化或 Docker 服务控制'), '系统监控页必须明确只读边界');
  assert.ok(page.includes('variant="forbidden"') && page.includes('variant="error"') && page.includes('variant="loading"'), '系统监控页必须覆盖权限、错误和加载态');
  assert.ok(page.includes('degradedRows'), '系统监控页必须展示后端降级项');
  for (const forbidden of ['power.reboot', 'power.poweroff', 'system.reboot', 'system.poweroff', 'docker.system.restart', 'docker.system.stop']) {
    assert.ok(!page.includes(forbidden), `系统监控页不得绑定写动作：${forbidden}`);
  }

  const monitorApi = fs.readFileSync('web/src/api/monitor.ts', 'utf8');
  assert.ok(monitorApi.includes('signal?: AbortSignal'), '监控 API 必须支持请求取消');
  assert.ok(monitorApi.includes('degraded?: string[]'), '监控 API 必须声明降级字段');

  const domain = fs.readFileSync('src/domain/system-monitor.ts', 'utf8');
  assert.ok(domain.includes('export async function collectSystemMonitor'), '系统监控必须有统一采集器');
  assert.ok(domain.includes('safeCollect'), '系统监控采集器必须逐来源安全降级');
  assert.ok(domain.includes('degraded.push'), '采集失败必须记录降级原因');
  assert.ok(domain.includes('sanitizeError'), '降级错误必须脱敏');

  const server = fs.readFileSync('src/server.ts', 'utf8');
  const routeStart = server.indexOf("path: '/api/v1/monitor/system'");
  const routeEnd = server.indexOf("path: '/api/v1/databases'", routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart, '缺少系统监控路由');
  const route = server.slice(routeStart, routeEnd);
  assert.ok(route.includes('collectSystemMonitor'), '系统监控路由必须使用统一采集器');
  assert.ok(!route.includes('Promise.all(['), '系统监控路由不得因单个来源失败而整体 500');

  const native = fs.readFileSync('src/adapters/native.ts', 'utf8');
  assert.ok(native.includes("id: 'system.info'"), '必须保留 system.info 只读动作');
  assert.ok(native.includes("id: 'system.vols'"), '必须保留 system.vols 只读动作');
  for (const actionId of ["id: 'system.reboot'", "id: 'system.poweroff'", "id: 'power.reboot'", "id: 'power.poweroff'"]) {
    assert.ok(!native.includes(actionId), `不得暴露电源写动作：${actionId}`);
  }
});

test('D3.11-01 网络只读概览、采集降级与前端五态契约', () => {
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const routeStart = server.indexOf("path: '/api/v1/network/overview'");
  const routeEnd = server.indexOf("path: '/api/v1/databases'", routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart, '缺少网络概览路由');
  const route = server.slice(routeStart, routeEnd);
  assert.ok(route.includes('collectNetworkOverview'), '网络概览路由必须使用统一采集器');
  assert.ok(route.includes('t2NetworkInterfaces'), '网络概览必须采集本机接口');
  assert.ok(!route.includes('Promise.all(['), '网络路由不得因单个来源失败而整体 500');

  const domain = fs.readFileSync('src/domain/network-overview.ts', 'utf8');
  assert.ok(domain.includes('export async function collectNetworkOverview'), '网络域必须有统一采集器');
  assert.ok(domain.includes('safeCollect'), '网络采集器必须逐来源安全降级');
  assert.ok(domain.includes('degraded.push'), '网络采集失败必须记录降级原因');
  assert.ok(domain.includes('sanitizeError'), '网络降级错误必须脱敏');

  const adapter = fs.readFileSync('src/adapters/t2.ts', 'utf8');
  assert.ok(adapter.includes('export function networkInterfaces'), 'T2 适配器必须提供网络接口只读采集');

  const page = fs.readFileSync('web/src/pages/NetworkPage.vue', 'utf8');
  for (const token of ['StateView', 'useAsyncState', 'fetchNetworkOverview', '只读网络边界', 'degradedRows']) {
    assert.ok(page.includes(token), `网络页缺少 ${token}`);
  }
  for (const forbidden of [
    'network.interface.up', 'network.interface.down', 'network.route.add', 'network.dns.set',
    'firewall.rule.add', 'port-forward.create', 'docker.system.restart', 'power.reboot', 'power.poweroff',
  ]) {
    assert.ok(!page.includes(forbidden), `网络只读页不得绑定写动作：${forbidden}`);
  }

  const api = fs.readFileSync('web/src/api/network.ts', 'utf8');
  assert.ok(api.includes('signal?: AbortSignal'), '网络 API 必须支持请求取消');
  assert.ok(api.includes('degraded: string[]'), '网络 API 必须声明降级字段');

  const router = fs.readFileSync('web/src/router/index.ts', 'utf8');
  const networkRoute = router.slice(router.indexOf("path: '/network'"), router.indexOf("path: '/storage'"));
  assert.ok(networkRoute.includes('NetworkPage.vue'), '/network 必须使用专用网络页');
  assert.ok(!networkRoute.includes("pageId: 'network'"), '/network 不得继续使用旧动态页占位');
});

test('D3.12-01 数据库查询引擎识别、确认词、参数化与审计契约', () => {
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const routeStart = server.indexOf("path: '/api/v1/databases/:id/query'");
  const routeEnd = server.indexOf("path: '/api/v1/docker/volumes'", routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart, '缺少数据库查询路由');
  const route = server.slice(routeStart, routeEnd);
  assert.ok(route.includes("method: 'POST'"), '数据库查询必须为 POST');
  assert.ok(route.includes('admin: true'), '数据库查询必须管理员门禁');
  assert.ok(route.includes('csrf: true'), '数据库查询必须校验 CSRF');
  assert.ok(route.includes('executeDatabaseQuery'), '路由必须调用数据库查询域');

  const domain = fs.readFileSync('src/domain/databases.ts', 'utf8');
  assert.ok(domain.includes('export function detectDatabaseWrite'), '必须提供引擎感知写操作识别');
  assert.ok(domain.includes("engine === 'redis'"), 'Redis 写命令必须单独识别');
  assert.ok(domain.includes("engine === 'mongodb'"), 'MongoDB 写方法必须单独识别');
  assert.ok(domain.includes('"$1"'), 'Redis/Mongo 查询参数必须加引号，避免空格拆分和 shell 分词');
  assert.ok(domain.includes('query.length > 8000'), '查询长度必须限制');
  assert.ok(domain.includes('Math.min(60, Math.max(1'), '查询超时必须限制在 1-60 秒');
  assert.ok(domain.includes('maxOutput = 256 * 1024'), '查询输出必须截断');
  assert.ok(domain.includes("audit(actor, 'database.query'"), '数据库查询必须写审计');
  assert.ok(domain.includes('ok: false'), '执行异常必须记录失败审计');
  assert.ok(domain.includes('ok,'), '成功/失败审计必须包含结果状态');
  assert.ok(!domain.includes('query: query'), '审计不得记录完整查询文本，避免 SQL/命令中的敏感数据落盘');

  const confirmIndex = domain.indexOf("if (write && record.confirm !== 'APPLY')");
  const execIndex = domain.indexOf('await execContainer(', confirmIndex);
  assert.ok(confirmIndex >= 0 && execIndex > confirmIndex, '写操作必须在容器执行前校验 APPLY');
});

test('D3.12-02 数据库页五态、请求取消与容器写入口收敛契约', () => {
  const page = fs.readFileSync('web/src/pages/DatabasesPage.vue', 'utf8');
  assert.ok(page.includes('StateView'), '数据库页必须使用统一状态视图');
  assert.ok(page.includes('useAsyncState'), '数据库页必须使用统一异步状态');
  assert.ok(page.includes('ApiError'), '数据库页必须识别 API 错误类型');
  assert.ok(page.includes('fetchDatabases(signal)'), '数据库列表请求必须支持 AbortSignal');
  assert.ok(page.includes('useAutoRefresh'), '数据库页必须保留静默自动刷新');
  assert.ok(page.includes('variant="forbidden"'), '数据库页必须覆盖 403 状态');
  assert.ok(page.includes('variant="capability"'), '数据库页必须覆盖 Docker 能力缺失状态');
  assert.ok(page.includes('variant="loading"'), '数据库页必须覆盖初始加载状态');
  assert.ok(page.includes('variant="error"'), '数据库页必须覆盖初始错误状态');
  assert.ok(page.includes('variant="empty"'), '数据库页必须覆盖空实例状态');
  assert.ok(page.includes('queryError'), '查询弹窗必须展示内联错误');
  assert.ok(page.includes('result.truncated'), '查询结果必须提示输出截断');
  assert.ok(page.includes('maxlength="8000"'), '查询输入必须在前端限制 8000 字符');
  assert.ok(page.includes("confirm: write ? 'APPLY' : undefined"), '前端写查询必须传递 APPLY 确认词');
  assert.ok(page.includes('detectDatabaseWrite'), '前端必须按引擎提示写操作');
  assert.ok(page.includes('databaseWriteWarning'), '前端必须展示引擎级写风险提示');
  assert.ok(!page.includes('nativeDockerAction'), '数据库页不得直接调用 Docker 原生动作');
  assert.ok(!/docker\.container\.(start|restart|stop)/.test(page), '数据库页不得暴露容器启动/重启/停止动作');
  assert.ok(page.includes('to="/docker"'), '容器生命周期必须引导到 Docker 统一页面');

  const api = fs.readFileSync('web/src/api/databases.ts', 'utf8');
  assert.ok(api.includes('export function fetchDatabases(signal?: AbortSignal)'), '数据库列表 API 必须支持取消信号');
  assert.ok(api.includes('signal?: AbortSignal'), '数据库查询 API 必须支持取消信号');

  const util = fs.readFileSync('web/src/utils/database-query.ts', 'utf8');
  assert.ok(util.includes("engine === 'redis'"), '前端 Redis 写识别必须覆盖 Redis 命令');
  assert.ok(util.includes("engine === 'mongodb'"), '前端 MongoDB 写识别必须覆盖 Mongo 方法');
  assert.ok(util.includes('服务端会再次校验'), '前端提示必须声明服务端权威校验');
});

test('D3.13-01 SSH 标准防火墙写确认、读回与审计契约', () => {
  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const route of [
    "path: '/api/v1/firewall/rules'",
    "path: '/api/v1/firewall/rules/delete'",
  ]) {
    const start = server.indexOf(route);
    assert.ok(start >= 0, `服务端缺少路由 ${route}`);
    const block = server.slice(start, server.indexOf('});', start));
    assert.ok(block.includes('admin: true'), `${route} 必须要求管理员`);
    assert.ok(block.includes('csrf: true'), `${route} 必须校验 CSRF`);
    assert.ok(block.includes('verifyCsrf(req, principal)'), `${route} 必须显式校验 CSRF`);
    assert.ok(block.includes('requireAdmin(principal)'), `${route} 必须显式校验管理员`);
  }

  const domain = fs.readFileSync('src/domain/firewall.ts', 'utf8');
  assert.ok(domain.includes("input.confirm !== 'APPLY'"), 'SSH 防火墙写必须在服务端校验 APPLY');
  assert.ok(domain.includes('readbackFirewallWrite'), 'SSH 防火墙写后必须执行读回');
  assert.ok(domain.includes('ruleRawMatches'), '删除读回必须优先匹配规则原文，避免同端口其他规则造成误判');
  assert.ok(domain.includes("audit(actor, 'firewall.rule.add'"), '新增防火墙规则必须写审计');
  assert.ok(domain.includes("audit(actor, 'firewall.rule.delete'"), '删除防火墙规则必须写审计');
  assert.ok(domain.includes('readbackOk: readback.ok'), '审计必须记录读回结果');
  assert.ok(domain.includes('ok: false'), 'SSH 执行失败必须写失败审计');
  const addConfirm = domain.indexOf("input.confirm !== 'APPLY'");
  const addExec = domain.indexOf('await runSshCommand(input.hostId, command, 25_000)', addConfirm);
  assert.ok(addConfirm >= 0 && addExec > addConfirm, '新增确认必须在 SSH 执行前');
  const deleteConfirm = domain.indexOf("input.confirm !== 'APPLY'", addConfirm + 1);
  const deleteExec = domain.indexOf('await runSshCommand(input.hostId, command, 25_000)', deleteConfirm);
  assert.ok(deleteConfirm > addConfirm && deleteExec > deleteConfirm, '删除确认必须在 SSH 执行前');

  const page = fs.readFileSync('web/src/pages/FirewallPage.vue', 'utf8');
  assert.ok(page.includes("confirmWord: 'APPLY'"), 'SSH 防火墙前端必须要求 APPLY 确认词');
  assert.ok(page.includes("confirm: 'APPLY'"), 'SSH 防火墙请求必须携带 APPLY');
  assert.ok(page.includes('readbackOk'), '前端必须展示写后读回结果');
  assert.ok(page.includes('raw: rule.raw'), '删除请求必须携带规则原文供服务端读回匹配');
  assert.ok(page.includes('writeNotice'), '前端必须保留读回/失败内联提示');
  assert.ok(page.includes('impact:'), '前端确认弹窗必须展示影响说明');
  assert.ok(page.includes('requireConfirmWord: true'), '前端必须启用确认词输入');

  const api = fs.readFileSync('web/src/api/firewall.ts', 'utf8');
  assert.ok(api.includes('export interface FirewallWriteResult'), '防火墙写响应必须包含读回类型');
  assert.ok(api.includes('readbackOk?: boolean'), '防火墙写响应必须声明读回状态');
  assert.ok(api.includes('fetchFirewall(hostId: string, signal?: AbortSignal)'), '防火墙读取 API 必须支持取消信号');
});

test('D3.13-02 防火墙 SSH Tab 五态、取消与静默刷新契约', () => {
  const page = fs.readFileSync('web/src/pages/FirewallPage.vue', 'utf8');
  assert.ok(page.includes("import StateView from '../components/StateView.vue'"), 'SSH 防火墙页必须使用统一状态视图');
  assert.ok(page.includes("import { ApiError } from '../api/client'"), 'SSH 防火墙页必须识别 ApiError 403');
  assert.ok(page.includes("import { useAsyncState } from '../composables/useAsyncState'"), 'SSH 防火墙页必须使用异步状态内核');
  assert.ok(page.includes('useAsyncState<FirewallSnapshot>(null)'), '防火墙快照必须由 useAsyncState 管理');
  assert.ok(page.includes('fetchFirewall(hostId.value, signal)'), '防火墙读取必须把 AbortSignal 传入 API');
  assert.ok(page.includes('resetDataOnRun: !silent'), '非静默加载重置旧快照，静默刷新必须保留旧快照');
  assert.ok(page.includes('showInitialLoading'), '必须覆盖初始加载态');
  assert.ok(page.includes('showInitialError'), '必须覆盖初始错误态');
  assert.ok(page.includes('showForbidden'), '必须覆盖 403 无权限态');
  assert.ok(page.includes('variant="forbidden"'), '模板必须渲染无权限状态');
  assert.ok(page.includes('variant="error"'), '模板必须渲染错误状态');
  assert.ok(page.includes('variant="loading"'), '模板必须渲染加载状态');
  assert.ok(page.includes('variant="empty"'), '模板必须渲染空状态');
  assert.ok(page.includes('v-else-if="snapshot"'), '成功快照必须在状态视图之后渲染');
  assert.ok(page.includes('v-else-if="error"'), '静默刷新失败且有旧快照时必须显示内联错误');
  assert.ok(page.includes('await loadSnapshot(true)'), '写操作完成后必须静默刷新并保留当前页面上下文');
  assert.ok(!page.includes('const snapshot = ref<FirewallSnapshot'), '不得继续使用手工 snapshot ref');
  assert.ok(!page.includes('loading.value = true'), '不得继续手工维护 loading 状态');
});

test('D3.13-03 飞牛原生防火墙与 IP 封禁写确认、读回和审计契约', () => {
  const server = fs.readFileSync('src/server.ts', 'utf8');
  for (const route of [
    "path: '/api/v1/firewall/fnos/enable'",
    "path: '/api/v1/firewall/fnos/rules'",
    "path: '/api/v1/firewall/ipblocker/deny/delete'",
    "path: '/api/v1/firewall/ipblocker/allow/delete'",
    "path: '/api/v1/firewall/ipblocker/deny/add'",
    "path: '/api/v1/firewall/ipblocker/allow/add'",
    "path: '/api/v1/firewall/ipblocker/auto-rule'",
  ]) {
    const start = server.indexOf(route);
    assert.ok(start >= 0, `服务端缺少路由 ${route}`);
    const block = server.slice(start, server.indexOf('});', start));
    assert.ok(block.includes('admin: true'), `${route} 必须要求管理员`);
    assert.ok(block.includes('csrf: true'), `${route} 必须校验 CSRF`);
    assert.ok(block.includes('verifyCsrf(req, principal)'), `${route} 必须显式校验 CSRF`);
    assert.ok(block.includes('requireAdmin(principal)'), `${route} 必须显式校验管理员`);
    assert.ok(block.includes('b.confirm'), `${route} 必须把 APPLY 确认传入领域层`);
  }

  const domain = fs.readFileSync('src/domain/fnos-firewall.ts', 'utf8');
  assert.ok(domain.includes("if (confirm !== 'APPLY')"), '飞牛防火墙写操作必须在领域层校验 APPLY');
  assert.ok(domain.includes('async function readbackIpBlockerWrite'), 'IP 封禁写后必须执行统一读回');
  assert.ok(domain.includes('readbackOk: readback.ok'), 'IP 封禁审计必须记录读回结果');
  assert.ok(domain.includes('readbackOk, readbackError'), '原生防火墙启用/规则写后必须记录读回结果');
  assert.ok(domain.includes("audit(actor, 'firewall.ipblocker.deny.delete'"), '黑名单删除必须写审计');
  assert.ok(domain.includes("audit(actor, 'firewall.ipblocker.allow.delete'"), '白名单删除必须写审计');
  assert.ok(domain.includes("audit(actor, 'firewall.ipblocker.deny.add'"), '黑名单新增必须写审计');
  assert.ok(domain.includes("audit(actor, 'firewall.ipblocker.allow.add'"), '白名单新增必须写审计');
  assert.ok(domain.includes("audit(actor, 'firewall.ipblocker.auto-rule'"), '自动封禁规则必须写审计');
  assert.ok(domain.includes("'firewall.fnos.enable'"), '防火墙启用/停用必须传入审计动作');
  assert.ok(domain.includes("'firewall.fnos.rule.add'"), '原生防火墙规则新增必须传入审计动作');
  assert.ok(domain.includes('audit(actor, action,'), '原生防火墙 Profile 写入必须统一写审计');
  assert.ok(domain.includes('ok: false, error: sanitizeFnosError(error)'), '写失败必须写脱敏失败审计');
  const confirmCount = (domain.match(/assertFnosWriteConfirm\(confirm\)/g) ?? []).length;
  assert.ok(confirmCount >= 7, `七个飞牛写入口都必须调用 APPLY 校验，实际 ${confirmCount}`);

  const fnosTab = fs.readFileSync('web/src/pages/firewall/FnosFirewallTab.vue', 'utf8');
  assert.ok(fnosTab.includes("confirmWord: 'APPLY'"), '飞牛防火墙 Tab 必须要求 APPLY 确认词');
  assert.ok(fnosTab.includes("confirm: 'APPLY'"), '飞牛防火墙规则请求必须携带 APPLY');
  assert.ok(fnosTab.includes('requireConfirmWord: true'), '飞牛防火墙 Tab 必须启用确认词输入');
  assert.ok(fnosTab.includes('impact:'), '飞牛防火墙写确认必须展示影响说明');
  assert.ok(fnosTab.includes('writeNotice'), '飞牛防火墙 Tab 必须展示读回/失败提示');
  assert.ok(fnosTab.includes('result.readbackOk === false'), '飞牛防火墙 Tab 必须处理读回失败');

  const blockerTab = fs.readFileSync('web/src/pages/firewall/IpBlockerTab.vue', 'utf8');
  assert.ok(blockerTab.includes("confirmWord: 'APPLY'"), 'IP 封禁 Tab 必须要求 APPLY 确认词');
  assert.ok(blockerTab.includes("confirm: 'APPLY'"), 'IP 封禁写请求必须携带 APPLY');
  assert.ok(blockerTab.includes('requireConfirmWord: true'), 'IP 封禁 Tab 必须启用确认词输入');
  assert.ok(blockerTab.includes('impact:'), 'IP 封禁写确认必须展示影响说明');
  assert.ok(blockerTab.includes('writeNotice'), 'IP 封禁 Tab 必须展示读回/失败提示');
  assert.ok(blockerTab.includes('result.readbackOk === false'), 'IP 封禁 Tab 必须处理读回失败');

  const api = fs.readFileSync('web/src/api/fnos-firewall.ts', 'utf8');
  assert.ok(api.includes('readbackOk?: boolean'), '飞牛防火墙 API 必须声明读回状态');
  assert.ok(api.includes('readbackError?: string | undefined'), '飞牛防火墙 API 必须声明读回错误');
  assert.ok(api.includes("confirm: 'APPLY'"), '飞牛防火墙 API 写函数必须携带 APPLY');
});

test('D3.13-04 端口转发只读快照、五态与取消契约', () => {
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const routeStart = server.indexOf("path: '/api/v1/firewall/port-forwards'");
  assert.ok(routeStart >= 0, '服务端必须注册端口转发只读路由');
  const routeObjectStart = server.lastIndexOf('routeRegistry.add({', routeStart);
  const routeBlock = server.slice(routeObjectStart, server.indexOf('});', routeStart));
  assert.ok(routeBlock.includes("method: 'GET'"), '端口转发路由必须是 GET 只读接口');
  assert.ok(routeBlock.includes('admin: true'), '宿主 NAT 快照必须要求管理员');
  assert.ok(routeBlock.includes('requireAdmin(principal)'), '端口转发路由必须显式执行管理员校验');
  assert.ok(routeBlock.includes('getPortForwardSnapshot()'), '端口转发路由必须调用统一只读采集器');

  const domain = fs.readFileSync('src/domain/port-forwards.ts', 'utf8');
  assert.ok(domain.includes('iptables -t nat -S'), 'NAT 采集必须使用固定只读 iptables 命令');
  assert.ok(domain.includes('parseNatForwardRules(raw)'), 'NAT 输出必须经过结构化解析');
  assert.ok(domain.includes("channel: 'ssh-privileged-readonly'"), '成功快照必须标记受控 SSH 只读通道');
  assert.ok(domain.includes("channel: 'unavailable'"), '无特权 SSH 主机时必须返回安全不可用快照');

  const api = fs.readFileSync('web/src/api/firewall.ts', 'utf8');
  assert.ok(api.includes('fetchPortForwards(signal?: AbortSignal)'), '端口转发读取 API 必须支持 AbortSignal');

  const page = fs.readFileSync('web/src/pages/firewall/PortForwardTab.vue', 'utf8');
  assert.ok(page.includes("import StateView from '../../components/StateView.vue'"), '端口转发页必须使用统一状态视图');
  assert.ok(page.includes("import { ApiError } from '../../api/client'"), '端口转发页必须识别 ApiError 403');
  assert.ok(page.includes("import { useAsyncState } from '../../composables/useAsyncState'"), '端口转发页必须使用异步状态内核');
  assert.ok(page.includes('useAsyncState<PortForwardSnapshot>(null)'), '端口转发快照必须由 useAsyncState 管理');
  assert.ok(page.includes('fetchPortForwards(signal)'), '端口转发读取必须把 AbortSignal 传入 API');
  assert.ok(page.includes('resetDataOnRun: !silent'), '非静默加载重置旧快照，静默刷新必须保留旧快照');
  assert.ok(page.includes('showInitialLoading'), '必须覆盖初始加载态');
  assert.ok(page.includes('showInitialError'), '必须覆盖初始错误态');
  assert.ok(page.includes('showForbidden'), '必须覆盖 403 无权限态');
  assert.ok(page.includes('variant="forbidden"'), '模板必须渲染无权限状态');
  assert.ok(page.includes('variant="error"'), '模板必须渲染错误状态');
  assert.ok(page.includes('variant="loading"'), '模板必须渲染加载状态');
  assert.ok(page.includes('variant="empty"'), '模板必须渲染空规则状态');
  assert.ok(page.includes('readonly-banner'), '端口转发页必须固定只读边界');
  assert.ok(!/method:\s*'POST'/.test(page), '端口转发只读页不得直接发起写请求');
  assert.ok(!page.includes('新增转发'), '只读页不得提供未验收的端口转发新增按钮');
  assert.ok(!page.includes('删除转发'), '只读页不得提供未验收的端口转发删除按钮');
  assert.ok(!page.includes('loading.value = true'), '不得继续手工维护 loading 状态');
});

test('D3.13-04b SSH 特权文件通道、服务激活与防火墙审计读回契约', () => {
  const domain = fs.readFileSync('src/domain/fnos-firewall.ts', 'utf8');
  assert.ok(domain.includes("const file = '/usr/trim/etc/fw.conf'"), '飞牛防火墙 SSH 回退必须限定固定 fw.conf 路径');
  assert.ok(domain.includes("const FNOS_IPBLOCKER_DIR = '/var/trim/ipblocker'"), 'IP 防护 SSH 回退必须限定固定 ipblocker 目录');
  assert.ok(domain.includes('fs.writeFileSync(backup, beforeText, { mode: 0o600 })'), 'fw.conf 写前必须生成 0600 备份');
  assert.ok(domain.includes('fs.renameSync(tmp, file)'), 'fw.conf 必须通过同目录临时文件原子替换');
  assert.ok(domain.includes("systemctl', ['restart', 'security_service.service']"), 'fw.conf 写入后必须重启 security_service');
  assert.ok(domain.includes("systemctl', ['is-active', 'security_service.service']"), 'fw.conf 写入后必须检查 security_service 激活状态');
  assert.ok(domain.includes('fs.writeFileSync(backup, beforeText, { mode: 0o600 })'), 'IP 防护文件写前必须生成 0600 备份');
  assert.ok(domain.includes('fs.renameSync(tmp, file)'), 'IP 防护配置必须通过同目录临时文件原子替换');
  assert.ok(domain.includes("systemctl', ['restart', 'ipblocker.service']"), 'IP 防护写入后必须重启 ipblocker.service');
  assert.ok(domain.includes("systemctl', ['is-active', 'ipblocker.service']"), 'IP 防护写入后必须检查 ipblocker 激活状态');

  const activeCheckCount = domain.split("if (parsed.active !== 'active')").length - 1;
  assert.ok(activeCheckCount >= 2, 'fw.conf 与 ipblocker SSH 写回必须都校验服务 active');
  assert.ok(domain.includes('特权 SSH 写入后 security_service 未处于 active 状态'), 'security_service 未激活必须显式失败');
  assert.ok(domain.includes('特权 SSH 写入后 ipblocker 服务未处于 active 状态'), 'ipblocker 未激活必须显式失败');

  const saveStart = domain.indexOf('async function saveFnosFirewallProfile(');
  const saveEnd = domain.indexOf('\nexport async function setFnosFirewallEnabled', saveStart);
  const saveBody = domain.slice(saveStart, saveEnd);
  const readbackIndex = saveBody.indexOf('after = await getFnosFirewallSnapshot');
  const auditIndex = saveBody.indexOf("audit(actor, action, 'fnos-firewall', {");
  assert.ok(readbackIndex >= 0 && auditIndex > readbackIndex, '防火墙 Profile 必须先写后读回，再写成功审计');
  assert.ok(saveBody.includes('readbackOk,'), '防火墙成功审计必须记录 readbackOk');
  assert.ok(saveBody.includes('readbackError,'), '防火墙成功审计必须记录 readbackError');
  assert.ok(saveBody.includes('verifyReadback?'), '防火墙 Profile 保存必须支持调用方精确读回校验');

  const enableStart = domain.indexOf('export async function setFnosFirewallEnabled');
  const enableEnd = domain.indexOf('\nfunction buildFnosRulePorts', enableStart);
  const enableBody = domain.slice(enableStart, enableEnd);
  assert.ok(enableBody.includes('saveFnosFirewallProfile('), '启用/停用必须走统一 Profile 保存与审计');
  assert.ok(enableBody.includes('after?.profiles.find'), '启用/停用必须精确回读 Profile.enable');

  const ruleStart = domain.indexOf('export async function addFnosFirewallRule');
  const ruleBody = domain.slice(ruleStart);
  assert.ok(ruleBody.includes('saveFnosFirewallProfile('), '新增规则必须走统一 Profile 保存与审计');
  assert.ok(ruleBody.includes('after?.rules.find'), '新增规则必须按 memo/方向/动作精确回读');

  const api = fs.readFileSync('web/src/api/fnos-firewall.ts', 'utf8');
  assert.ok(api.includes('after?: FnosFirewallSnapshot | null'), '读回快照失败时前端类型必须允许 after 为空');
});

test('D3.14-01 站点模板与运行环境只读状态五态契约', () => {
  const page = fs.readFileSync('web/src/pages/sites/SiteExtrasTab.vue', 'utf8');
  const api = fs.readFileSync('web/src/api/sites.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');

  assert.ok(api.includes('export function fetchSiteTemplates(signal?: AbortSignal)'), '站点模板读取 API 必须支持 AbortSignal');
  assert.ok(api.includes("api('/api/v1/sites/templates', { signal })"), '站点模板请求必须透传取消信号');
  assert.ok(api.includes('export function fetchRuntimes(signal?: AbortSignal)'), '运行环境读取 API 必须支持 AbortSignal');
  assert.ok(api.includes("api('/api/v1/sites/runtimes', { signal })"), '运行环境请求必须透传取消信号');

  assert.ok(page.includes("import StateView from '../../components/StateView.vue'"), '站点附加 Tab 必须使用统一 StateView');
  assert.ok(page.includes("import { ApiError } from '../../api/client'"), '站点附加 Tab 必须识别 ApiError 状态码');
  assert.ok(page.includes("import { useAsyncState } from '../../composables/useAsyncState'"), '站点附加 Tab 必须使用统一异步状态机');
  assert.ok(page.includes('useAsyncState<ExtrasSnapshot>(null)'), '模板与运行环境必须合并为一个可空快照状态');
  assert.ok(page.includes('fetchSiteTemplates(signal)'), '加载模板时必须传入 AbortSignal');
  assert.ok(page.includes('fetchRuntimes(signal)'), '加载运行环境时必须传入 AbortSignal');
  assert.ok(page.includes('resetDataOnRun: !silent'), '非静默加载必须重置旧快照，静默刷新必须保留旧数据');
  assert.ok(page.includes('throwOnError: false'), '页面必须自行渲染错误态而不是让未捕获异常中断');
  assert.ok(page.includes('caught instanceof ApiError && caught.status === 403'), '403 必须进入专用无权限状态');
  assert.ok(page.includes('showInitialLoading'), '必须覆盖初始加载态');
  assert.ok(page.includes('showInitialError'), '必须覆盖初始错误态');
  assert.ok(page.includes('showForbidden'), '必须覆盖 403 无权限态');
  assert.ok(page.includes('showTemplatesEmpty'), '模板空列表必须有统一空态');
  assert.ok(page.includes('showRuntimesEmpty'), '运行环境空列表必须有统一空态');
  assert.ok(page.includes('variant="forbidden"'), '必须渲染 forbidden StateView');
  assert.ok(page.includes('variant="error"'), '必须渲染 error StateView');
  assert.ok(page.includes('variant="loading"'), '必须渲染 loading StateView');
  assert.ok(page.includes('variant="empty"'), '必须渲染 empty StateView');
  assert.ok(!page.includes('loading.value = true'), '不得继续手工维护加载状态');
  assert.ok(!page.includes('templates.value = templateRows'), '模板列表必须由异步快照派生，不得手工赋值');
  assert.ok(!page.includes('runtimes.value = runtimeRows'), '运行环境列表必须由异步快照派生，不得手工赋值');

  assert.ok(page.includes('ui.confirmAction('), '运行环境创建、启停、重启、删除和扩展安装必须保留前端确认');
  assert.ok(server.includes("path: '/api/v1/sites/templates'"), '站点模板路由必须经注册器注册');
  assert.ok(server.includes("path: '/api/v1/sites/runtimes'"), '运行环境只读路由必须经注册器注册');
  const templateWritePath = server.indexOf("path: '/api/v1/sites/templates'");
  const templateWriteStart = server.lastIndexOf('routeRegistry.add({', templateWritePath);
  const templateWriteEnd = server.indexOf("path: '/api/v1/sites/runtime'", templateWriteStart);
  const templateWriteBlock = server.slice(templateWriteStart, templateWriteEnd);
  assert.ok(templateWriteBlock.includes('method: \'POST\''), '模板写路由必须是 POST');
  assert.ok(templateWriteBlock.includes('admin: true'), '模板写路由必须要求管理员');
  assert.ok(templateWriteBlock.includes('csrf: true'), '模板写路由必须校验 CSRF');
  assert.ok(templateWriteBlock.includes('requireAdmin(principal)'), '模板写处理器必须纵深校验管理员');
  const runtimeWritePath = server.indexOf("path: '/api/v1/sites/runtime'");
  const runtimeWriteStart = server.lastIndexOf('routeRegistry.add({', runtimeWritePath);
  const runtimeWriteEnd = server.indexOf('routeRegistry.add({', runtimeWriteStart + 10);
  const runtimeWriteBlock = server.slice(runtimeWriteStart, runtimeWriteEnd);
  assert.ok(runtimeWriteBlock.includes('method: \'POST\''), '运行环境写路由必须是 POST');
  assert.ok(runtimeWriteBlock.includes('admin: true'), '运行环境写路由必须要求管理员');
  assert.ok(runtimeWriteBlock.includes('csrf: true'), '运行环境写路由必须校验 CSRF');
  assert.ok(runtimeWriteBlock.includes('requireAdmin(principal)'), '运行环境写处理器必须纵深校验管理员');
});

test('D3.14-02 站点日志与变更时间线只读状态契约', () => {
  const page = fs.readFileSync('web/src/pages/sites/SiteLogsTab.vue', 'utf8');
  const api = fs.readFileSync('web/src/api/sites.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');

  assert.ok(api.includes('export function fetchSiteLogs(file: string, tail = 300, since?: string, signal?: AbortSignal)'), '站点日志 API 必须支持 AbortSignal');
  assert.ok(api.includes('return api<SiteLogsResponse>(`/api/v1/sites/logs?${query.toString()}`, { signal })'), '站点日志请求必须透传取消信号');
  assert.ok(api.includes('export function fetchSiteChanges(file: string, domain = \'\', limit = 100, signal?: AbortSignal)'), '站点变更 API 必须支持 AbortSignal');
  assert.ok(api.includes('return api<SiteChangesResponse>(`/api/v1/sites/changes?${query.toString()}`, { signal })'), '站点变更请求必须透传取消信号');

  assert.ok(page.includes("import StateView from '../../components/StateView.vue'"), '站点日志页必须使用统一 StateView');
  assert.ok(page.includes("import { ApiError } from '../../api/client'"), '站点日志页必须识别 ApiError 状态码');
  assert.ok(page.includes("import { useAsyncState } from '../../composables/useAsyncState'"), '站点日志页必须使用统一异步状态机');
  assert.ok(page.includes('useAsyncState<SiteLogsResponse>(null)'), '日志快照必须使用可空异步状态');
  assert.ok(page.includes('useAsyncState<SiteChangeEvent[]>(null)'), '变更时间线必须使用可空异步状态');
  assert.ok(page.includes('fetchSiteLogs(selectedFile.value, tail.value, sinceIso(), signal)'), '日志加载必须传入 AbortSignal');
  assert.ok(page.includes('fetchSiteChanges(selectedFile.value, selectedSite.value?.domain ?? \'\', 100, signal)'), '变更加载必须传入 AbortSignal');
  assert.ok(page.includes('resetDataOnRun: true'), '切换站点/条件时必须重置旧日志和旧时间线，避免串站展示');
  assert.ok(page.includes('throwOnError: false'), '页面必须自行渲染错误态');
  assert.ok(page.includes('cause instanceof ApiError && cause.status === 403'), '日志和变更 403 必须进入专用无权限状态');
  assert.ok(page.includes('showLogsInitialLoading'), '日志初始加载态必须覆盖');
  assert.ok(page.includes('showLogsInitialError'), '日志初始错误态必须覆盖');
  assert.ok(page.includes('showLogsForbidden'), '日志 403 态必须覆盖');
  assert.ok(page.includes('showChangesInitialLoading'), '变更初始加载态必须覆盖');
  assert.ok(page.includes('showChangesInitialError'), '变更初始错误态必须覆盖');
  assert.ok(page.includes('showChangesForbidden'), '变更 403 态必须覆盖');
  assert.ok(page.includes('variant="forbidden"'), '必须渲染 forbidden StateView');
  assert.ok(page.includes('variant="error"'), '必须渲染 error StateView');
  assert.ok(page.includes('variant="loading"'), '必须渲染 loading StateView');
  assert.ok(page.includes('variant="empty"'), '必须渲染 empty StateView');
  assert.ok(!page.includes('loading.value = true'), '不得继续手工维护日志加载状态');
  assert.ok(!page.includes('changesLoading.value = true'), '不得继续手工维护变更加载状态');
  assert.ok(!page.includes('data.value = await fetchSiteLogs'), '日志数据必须由异步状态机写入');
  assert.ok(!page.includes('changes.value = result.events'), '变更列表必须由异步状态派生');

  const logsPath = server.indexOf("path: '/api/v1/sites/logs'");
  const logsStart = server.lastIndexOf('routeRegistry.add({', logsPath);
  const logsEnd = server.indexOf('routeRegistry.add({', logsStart + 10);
  const logsBlock = server.slice(logsStart, logsEnd);
  assert.ok(logsBlock.includes("method: 'GET'"), '站点日志路由必须是 GET');
  assert.ok(logsBlock.includes('probe()'), '站点日志必须保留 Docker/OpenResty 能力探测与诚实降级');
  assert.ok(logsBlock.includes('readSiteLogs('), '站点日志必须经领域层读取');

  const changesPath = server.indexOf("path: '/api/v1/sites/changes'");
  const changesStart = server.lastIndexOf('routeRegistry.add({', changesPath);
  const changesEnd = server.indexOf('routeRegistry.add({', changesStart + 10);
  const changesBlock = server.slice(changesStart, changesEnd);
  assert.ok(changesBlock.includes("method: 'GET'"), '站点变更路由必须是 GET');
  assert.ok(changesBlock.includes('admin: true'), '站点变更时间线必须要求管理员');
  assert.ok(changesBlock.includes('requireAdmin(principal)'), '站点变更处理器必须纵深校验管理员');
  assert.ok(changesBlock.includes('listSiteChanges('), '站点变更必须经领域层读取');
});

test('D3.14-02b DNS 管理子 Tab 只读状态与写守卫契约', () => {
  const page = fs.readFileSync('web/src/pages/sites/SiteDnsTab.vue', 'utf8');
  const api = fs.readFileSync('web/src/api/certs.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');

  assert.ok(api.includes('export function fetchDnsAccounts(signal?: AbortSignal)'), 'DNS 账户 API 必须支持 AbortSignal');
  assert.ok(api.includes("return api<DnsAccount[]>('/api/v1/sites/dns', { signal })"), 'DNS 账户请求必须透传取消信号');

  assert.ok(page.includes("import StateView from '../../components/StateView.vue'"), 'DNS 页必须使用统一 StateView');
  assert.ok(page.includes("import { ApiError } from '../../api/client'"), 'DNS 页必须识别 ApiError 状态码');
  assert.ok(page.includes("import { useAsyncState } from '../../composables/useAsyncState'"), 'DNS 页必须使用统一异步状态机');
  assert.ok(page.includes('useAsyncState<DnsAccount[]>([])'), 'DNS 列表必须由异步状态机管理');
  assert.ok(page.includes('const accounts = computed<DnsAccount[]>(() => accountsData.value ?? [])'), 'DNS 列表必须从状态快照派生');
  assert.ok(page.includes('fetchDnsAccounts(signal)'), 'DNS 加载必须传入 AbortSignal');
  assert.ok(page.includes('resetDataOnRun: !silent'), '非静默刷新必须重置旧列表，静默刷新保留快照');
  assert.ok(page.includes('throwOnError: false'), '页面必须自行渲染错误态');
  assert.ok(page.includes('cause instanceof ApiError && cause.status === 403'), 'DNS 403 必须进入专用无权限状态');
  assert.ok(page.includes('showInitialLoading'), 'DNS 初始加载态必须覆盖');
  assert.ok(page.includes('showInitialError'), 'DNS 初始错误态必须覆盖');
  assert.ok(page.includes('showForbidden'), 'DNS 403 态必须覆盖');
  assert.ok(page.includes('variant="forbidden"'), '必须渲染 forbidden StateView');
  assert.ok(page.includes('variant="error"'), '必须渲染 error StateView');
  assert.ok(page.includes('variant="loading"'), '必须渲染 loading StateView');
  assert.ok(page.includes('variant="empty"'), '必须渲染 empty StateView');
  assert.ok(!page.includes('accounts.value = await fetchDnsAccounts'), '不得手工写入 DNS 列表');
  assert.ok(!page.includes('loading.value = true'), '不得继续手工维护 DNS 加载状态');
  assert.ok(page.includes('await ui.confirmAction({'), 'DNS 删除必须保留前端确认');
  assert.ok(page.includes("action: editing.value ? 'update' : 'create'"), 'DNS 保存必须保留 create/update 动作');
  assert.ok(page.includes("action: 'delete', id: account.id"), 'DNS 删除必须保留 delete 动作');

  const dnsGetPath = server.indexOf("path: '/api/v1/sites/dns'");
  const dnsGetStart = server.lastIndexOf('routeRegistry.add({', dnsGetPath);
  const dnsGetEnd = server.indexOf('routeRegistry.add({', dnsGetStart + 10);
  const dnsGetBlock = server.slice(dnsGetStart, dnsGetEnd);
  assert.ok(dnsGetBlock.includes("method: 'GET'"), 'DNS 列表路由必须是 GET');
  assert.ok(dnsGetBlock.includes('dnsAccounts()'), 'DNS 列表必须经领域层读取');
  assert.ok(!dnsGetBlock.includes('admin: true'), '当前 DNS 列表保持登录可读语义，敏感密钥不得返回；权限收紧需单独评审');

  const dnsPostPath = server.indexOf("path: '/api/v1/sites/dns'", dnsGetPath + 1);
  const dnsPostStart = server.lastIndexOf('routeRegistry.add({', dnsPostPath);
  const dnsPostEnd = server.indexOf('routeRegistry.add({', dnsPostStart + 10);
  const dnsPostBlock = server.slice(dnsPostStart, dnsPostEnd);
  assert.ok(dnsPostBlock.includes("method: 'POST'"), 'DNS 写路由必须是 POST');
  assert.ok(dnsPostBlock.includes('admin: true'), 'DNS 写路由必须要求管理员');
  assert.ok(dnsPostBlock.includes('csrf: true'), 'DNS 写路由必须校验 CSRF');
  assert.ok(dnsPostBlock.includes('verifyCsrf(req, principal)'), 'DNS 写处理器必须校验 CSRF');
  assert.ok(dnsPostBlock.includes('requireAdmin(principal)'), 'DNS 写处理器必须纵深校验管理员');
  assert.ok(dnsPostBlock.includes('dnsSave('), 'DNS 写操作必须经领域层保存并审计');
});

test('D3.14-02c-1 站点设置访问控制只读状态契约', () => {
  const page = fs.readFileSync('web/src/pages/sites/SiteSettingsPanel.vue', 'utf8');
  const api = fs.readFileSync('web/src/api/sites.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');

  assert.ok(api.includes('export function runSiteAction(action: SiteActionName, payload: Record<string, unknown> = {}, signal?: AbortSignal)'), '站点动作 API 必须支持 AbortSignal');
  assert.ok(api.includes("return api('/api/v1/sites/action', { method: 'POST', body: JSON.stringify({ action, ...payload }), signal })"), '站点动作请求必须透传取消信号');
  assert.ok(api.includes('export function fetchSiteAccess(file: string, signal?: AbortSignal)'), '访问控制读取 API 必须支持 AbortSignal');
  assert.ok(api.includes("runSiteAction('access-get', { file }, signal)"), '访问控制读取必须透传 signal');

  assert.ok(page.includes("import StateView from '../../components/StateView.vue'"), '站点设置面板必须使用统一 StateView');
  assert.ok(page.includes("import { ApiError } from '../../api/client'"), '站点设置面板必须识别 ApiError 状态码');
  assert.ok(page.includes("import { useAsyncState } from '../../composables/useAsyncState'"), '站点设置面板必须使用统一异步状态机');
  assert.ok(page.includes('useAsyncState<SiteAccessStatus>(null)'), '访问控制状态必须使用可空异步状态');
  assert.ok(page.includes('const { data: accessStatus, loading: accessLoading, error: accessError, run: runAccess } = accessState;'), '访问控制状态必须从状态机派生');
  assert.ok(page.includes('fetchSiteAccess(file.value, signal)'), '访问控制加载必须传入 AbortSignal');
  assert.ok(page.includes('resetDataOnRun: !silent'), '非静默访问控制刷新必须重置旧状态，保存后静默刷新保留快照');
  assert.ok(page.includes('throwOnError: false'), '页面必须自行渲染访问控制错误态');
  assert.ok(page.includes('cause instanceof ApiError && cause.status === 403'), '访问控制 403 必须进入专用无权限状态');
  assert.ok(page.includes('showAccessInitialLoading'), '访问控制初始加载态必须覆盖');
  assert.ok(page.includes('showAccessInitialError'), '访问控制初始错误态必须覆盖');
  assert.ok(page.includes('showAccessForbidden'), '访问控制 403 态必须覆盖');
  assert.ok(page.includes('variant="forbidden"'), '必须渲染 forbidden StateView');
  assert.ok(page.includes('variant="error"'), '必须渲染 error StateView');
  assert.ok(page.includes('variant="loading"'), '必须渲染 loading StateView');
  assert.ok(page.includes('variant="empty"'), '必须渲染 empty StateView');
  assert.ok(!page.includes('accessLoading.value = true'), '不得继续手工维护访问控制加载状态');
  assert.ok(!page.includes('accessStatus.value = await fetchSiteAccess'), '访问控制数据必须由异步状态机写入');
  assert.ok(page.includes("title: '确认更新站点访问控制？'"), '访问控制保存必须保留前端确认');
  assert.ok(page.includes("title: '确认关闭访问控制？'"), '关闭访问控制必须保留前端确认');
  assert.ok(page.includes("saveSiteAccess(file.value, accessUsername.value.trim(), accessPassword.value, 'APPLY')"), '访问控制保存必须携带 APPLY 调用受控写 API');
  assert.ok(page.includes("clearSiteAccess(file.value, 'APPLY')"), '关闭访问控制必须携带 APPLY 调用受控写 API');

  const actionPath = server.indexOf("path: '/api/v1/sites/action'");
  const actionStart = server.lastIndexOf('routeRegistry.add({', actionPath);
  const actionEnd = server.indexOf('routeRegistry.add({', actionStart + 10);
  const actionBlock = server.slice(actionStart, actionEnd);
  assert.ok(actionBlock.includes("method: 'POST'"), '站点动作路由必须是 POST');
  assert.ok(actionBlock.includes('admin: true'), '站点动作路由必须要求管理员');
  assert.ok(actionBlock.includes('csrf: true'), '站点动作路由必须校验 CSRF');
  assert.ok(actionBlock.includes('verifyCsrf(req, principal)'), '站点动作处理器必须校验 CSRF');
  assert.ok(actionBlock.includes('requireAdmin(principal)'), '站点动作处理器必须纵深校验管理员');
  assert.ok(actionBlock.includes("'access-get'"), '访问控制读取必须在站点动作白名单内');
  assert.ok(actionBlock.includes('siteAction(action, input, principal.username)'), '访问控制读取和写入必须经领域层并审计');
});

test('D3.14-02c-2 站点设置备份恢复只读状态与写守卫契约', () => {
  const page = fs.readFileSync('web/src/pages/sites/SiteSettingsPanel.vue', 'utf8');
  const api = fs.readFileSync('web/src/api/sites.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');

  assert.ok(api.includes('export function fetchSiteBackups(file?: string, signal?: AbortSignal)'), '备份列表 API 必须支持 AbortSignal');
  assert.ok(api.includes("return api<SiteBackup[]>(`/api/v1/sites/backups${query}`, { signal })"), '备份列表请求必须透传取消信号');

  assert.ok(page.includes('useAsyncState<SiteBackup[]>([])'), '备份列表必须使用异步状态机');
  assert.ok(page.includes('const { data: backupRows, loading: backupLoading, error: backupError, run: runBackups } = backupState;'), '备份列表必须从状态机派生');
  assert.ok(page.includes('fetchSiteBackups(file.value, signal)'), '备份列表加载必须传入 AbortSignal');
  assert.ok(page.includes('resetDataOnRun: !silent'), '非静默备份刷新必须重置旧列表，备份/恢复后静默刷新保留快照');
  assert.ok(page.includes('throwOnError: false'), '页面必须自行渲染备份错误态');
  assert.ok(page.includes('cause instanceof ApiError && cause.status === 403'), '备份列表 403 必须进入专用无权限状态');
  assert.ok(page.includes('showBackupInitialLoading'), '备份初始加载态必须覆盖');
  assert.ok(page.includes('showBackupInitialError'), '备份初始错误态必须覆盖');
  assert.ok(page.includes('showBackupForbidden'), '备份 403 态必须覆盖');
  assert.ok(page.includes('variant="forbidden"'), '必须渲染 forbidden StateView');
  assert.ok(page.includes('variant="error"'), '必须渲染 error StateView');
  assert.ok(page.includes('variant="loading"'), '必须渲染 loading StateView');
  assert.ok(page.includes('variant="empty"'), '必须渲染 empty StateView');
  assert.ok(!page.includes('backupLoading.value = true'), '不得继续手工维护备份加载状态');
  assert.ok(!page.includes('backupRows.value = await fetchSiteBackups'), '备份列表数据必须由异步状态机写入');
  assert.ok(page.includes('title: `确认恢复备份「${item.backup}」？`'), '恢复备份必须保留前端确认');
  assert.ok(page.includes('requireConfirmWord: true'), '恢复备份必须要求确认词');
  assert.ok(page.includes("confirmWord: 'APPLY'"), '恢复备份必须使用 APPLY');
  assert.ok(page.includes('await backupSite(file.value)'), '立即备份必须调用受控写 API');
  assert.ok(page.includes("await restoreSiteBackup(item.id, 'APPLY')"), '恢复备份必须携带 APPLY 调用受控写 API');

  const backupGetPath = server.indexOf("path: '/api/v1/sites/backups'");
  const backupGetStart = server.lastIndexOf('routeRegistry.add({', backupGetPath);
  const backupGetEnd = server.indexOf('routeRegistry.add({', backupGetStart + 10);
  const backupGetBlock = server.slice(backupGetStart, backupGetEnd);
  assert.ok(backupGetBlock.includes("method: 'GET'"), '备份列表路由必须是 GET');
  assert.ok(backupGetBlock.includes('listSiteBackups('), '备份列表必须经领域层读取');
  assert.ok(!backupGetBlock.includes('admin: true'), '当前备份列表保持登录可读；备份恢复写操作必须管理员');

  const backupPostPath = server.indexOf("path: '/api/v1/sites/backups'", backupGetPath + 1);
  const backupPostStart = server.lastIndexOf('routeRegistry.add({', backupPostPath);
  const backupPostEnd = server.indexOf('routeRegistry.add({', backupPostStart + 10);
  const backupPostBlock = server.slice(backupPostStart, backupPostEnd);
  assert.ok(backupPostBlock.includes("method: 'POST'"), '备份/恢复写路由必须是 POST');
  assert.ok(backupPostBlock.includes('admin: true'), '备份/恢复写路由必须要求管理员');
  assert.ok(backupPostBlock.includes('csrf: true'), '备份/恢复写路由必须校验 CSRF');
  assert.ok(backupPostBlock.includes('verifyCsrf(req, principal)'), '备份/恢复写处理器必须校验 CSRF');
  assert.ok(backupPostBlock.includes('requireAdmin(principal)'), '备份/恢复写处理器必须纵深校验管理员');
  assert.ok(backupPostBlock.includes('restoreSiteBackup(String(b.id ?? \'\'), principal.username, String(b.confirm ?? \'\'))'), '恢复必须透传确认词并经领域层审计');
  assert.ok(backupPostBlock.includes('backupSite(String(b.file ?? \'\'), principal.username)'), '备份必须经领域层并审计');
});

test('D3.14-02c-3 站点设置面板日志只读状态与清空守卫契约', () => {
  const page = fs.readFileSync('web/src/pages/sites/SiteSettingsPanel.vue', 'utf8');
  const api = fs.readFileSync('web/src/api/sites.ts', 'utf8');

  assert.ok(api.includes('export function fetchSiteLogs(file: string, tail = 300, since?: string, signal?: AbortSignal)'), '站点日志 API 必须支持 AbortSignal');
  assert.ok(page.includes('useAsyncState<SiteLogsResponse>(null)'), '面板日志必须使用可空异步状态');
  assert.ok(page.includes('const { data: siteLogs, loading: logsLoading, error: logsError, run: runLogs } = logsState;'), '面板日志状态必须从状态机派生');
  assert.ok(page.includes('fetchSiteLogs(file.value, logTail.value, undefined, signal)'), '面板日志加载必须传入 AbortSignal');
  assert.ok(page.includes('resetDataOnRun: !silent'), '非静默日志刷新必须重置旧快照，10 秒静默轮询保留快照');
  assert.ok(page.includes('throwOnError: false'), '页面必须自行渲染日志错误态');
  assert.ok(page.includes('cause instanceof ApiError && cause.status === 403'), '面板日志 403 必须进入专用无权限状态');
  assert.ok(page.includes('showLogsInitialLoading'), '面板日志初始加载态必须覆盖');
  assert.ok(page.includes('showLogsInitialError'), '面板日志初始错误态必须覆盖');
  assert.ok(page.includes('showLogsForbidden'), '面板日志 403 态必须覆盖');
  assert.ok(page.includes('variant="forbidden"'), '必须渲染 forbidden StateView');
  assert.ok(page.includes('variant="error"'), '必须渲染 error StateView');
  assert.ok(page.includes('variant="loading"'), '必须渲染 loading StateView');
  assert.ok(page.includes('variant="empty"'), '必须渲染 empty StateView');
  assert.ok(!page.includes('logsLoading.value = true'), '不得继续手工维护面板日志加载状态');
  assert.ok(!page.includes('siteLogs.value = await fetchSiteLogs'), '面板日志数据必须由异步状态机写入');
  assert.ok(page.includes("title: `确认清空日志「${log.path}」？`"), '清空日志必须保留前端确认');
  assert.ok(page.includes("requireConfirmWord: true"), '清空日志必须要求确认词');
  assert.ok(page.includes("confirmWord: 'APPLY'"), '清空日志必须使用 APPLY');
  assert.ok(page.includes("await clearSiteLog(file.value, log.path, 'APPLY')"), '清空日志必须携带 APPLY 调用受控写 API');
  assert.ok(page.includes('await loadLogs(true)'), '清空日志后必须静默刷新列表');
});

test('D3.14-02c-4 站点主配置、证书与运行环境状态及写后读回契约', () => {
  const page = fs.readFileSync('web/src/pages/sites/SiteSettingsPanel.vue', 'utf8');
  const sitesApi = fs.readFileSync('web/src/api/sites.ts', 'utf8');
  const certsApi = fs.readFileSync('web/src/api/certs.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const sitesDomain = fs.readFileSync('src/domain/sites.ts', 'utf8');
  const certsDomain = fs.readFileSync('src/domain/certs.ts', 'utf8');

  assert.ok(sitesApi.includes('export function fetchSiteConfig(file: string, signal?: AbortSignal)'), '站点配置读取 API 必须支持 AbortSignal');
  assert.ok(certsApi.includes('export function fetchCertBundle(signal?: AbortSignal)'), '证书库读取 API 必须支持 AbortSignal');
  assert.ok(certsApi.includes('export function batchApplyCert(files: string[], domain: string, confirm?: string, signal?: AbortSignal)'), '证书应用 API 必须支持确认词与 AbortSignal');

  assert.ok(page.includes('useAsyncState<SiteConfig>(null)'), '主配置必须使用可空异步状态');
  assert.ok(page.includes('useAsyncState<ManagedCert[]>([])'), '证书库必须使用数组异步状态');
  assert.ok(page.includes('useAsyncState<RuntimeInfo[]>([])'), '运行环境必须使用数组异步状态');
  assert.ok(page.includes('const { data: configData, loading: configLoading, error: configError, run: runConfig } = configState;'), '主配置状态必须从状态机派生');
  assert.ok(page.includes('const { data: certRows, loading: certLoading, error: certError, run: runCerts } = certState;'), '证书状态必须从状态机派生');
  assert.ok(page.includes('const { data: runtimeRows, loading: runtimeLoading, error: runtimeError, run: runRuntimes } = runtimeState;'), '运行环境状态必须从状态机派生');

  assert.ok(page.includes('fetchSiteConfig(props.row!.file, signal)'), '主配置加载必须透传 AbortSignal');
  assert.ok(page.includes('fetchCertBundle(signal)'), '证书库加载必须透传 AbortSignal');
  assert.ok(page.includes('fetchRuntimes(signal)'), '运行环境加载必须透传 AbortSignal');
  assert.ok(page.includes('showConfigForbidden'), '主配置 403 专用态必须覆盖');
  assert.ok(page.includes('showConfigCapability'), '主配置能力缺失态必须覆盖');
  assert.ok(page.includes('showConfigInitialError'), '主配置初始错误态必须覆盖');
  assert.ok(page.includes('showConfigInitialLoading'), '主配置初始加载态必须覆盖');
  assert.ok(page.includes('showCertInitialLoading'), '证书库初始加载态必须覆盖');
  assert.ok(page.includes('showCertInitialError'), '证书库初始错误态必须覆盖');
  assert.ok(page.includes('showCertForbidden'), '证书库 403 态必须覆盖');
  assert.ok(page.includes('showRuntimeInitialLoading'), '运行环境初始加载态必须覆盖');
  assert.ok(page.includes('showRuntimeInitialError'), '运行环境初始错误态必须覆盖');
  assert.ok(page.includes('showRuntimeForbidden'), '运行环境 403 态必须覆盖');
  assert.ok(page.includes('variant="capability"'), '必须渲染 capability StateView');

  assert.ok(page.includes('await runSiteAction(\'save\', { file: file.value, content: content.value, enabled: enabled.value, confirm: \'APPLY\' })'), '保存必须走站点动作 API 并携带 APPLY');
  assert.ok(page.includes('const readback = await load(true);'), '保存和证书应用后必须静默读回配置');
  assert.ok(page.includes("ui.toast('配置已保存、重载并读回'"), '保存成功必须明确提示写后读回');
  assert.ok(page.includes("ui.toast('证书已应用并读回站点配置'"), '证书应用成功必须明确提示写后读回');
  assert.ok(page.includes('saveError.value = error_ instanceof Error ? error_.message'), '保存失败必须展示内联错误');
  assert.ok(!page.includes('loading.value = true'), '不得继续手工维护主配置加载状态');
  assert.ok(!page.includes('error.value = '), '不得继续手工维护主配置错误状态');
  assert.ok(!page.includes('certs.value = bundle.certificates'), '证书数据必须由异步状态机写入');
  assert.ok(!page.includes('phpRuntimes.value = runtimes'), '运行环境数据必须由异步状态机写入');

  const actionStart = server.indexOf("path: '/api/v1/sites/action'");
  const actionBlock = server.slice(actionStart, server.indexOf("path: '/api/v1/sites/batch-cert'", actionStart));
  assert.match(actionBlock, /admin: true/);
  assert.match(actionBlock, /csrf: true/);
  assert.match(actionBlock, /requireAdmin\(principal\)/);
  assert.match(sitesDomain, /audit\(actor, 'sites\.save'/);
  const certStart = server.indexOf("path: '/api/v1/sites/batch-cert'");
  const certBlock = server.slice(certStart, server.indexOf("path: '/api/v1/sites/acme-account'", certStart));
  assert.match(certBlock, /admin: true/);
  assert.match(certBlock, /csrf: true/);
  assert.match(certBlock, /requireAdmin\(principal\)/);
  assert.match(certsDomain, /audit\(actor, 'certs\.batch-apply'/);
});

test('D3.14-03a 站点保存与证书应用 APPLY 确认词契约', () => {
  const panel = fs.readFileSync('web/src/pages/sites/SiteSettingsPanel.vue', 'utf8');
  const sitesPage = fs.readFileSync('web/src/pages/SitesPage.vue', 'utf8');
  const certsPage = fs.readFileSync('web/src/pages/CertsPage.vue', 'utf8');
  const certsApi = fs.readFileSync('web/src/api/certs.ts', 'utf8');
  const sitesDomain = fs.readFileSync('src/domain/sites.ts', 'utf8');
  const certsDomain = fs.readFileSync('src/domain/certs.ts', 'utf8');

  assert.match(sitesDomain, /if \(action === 'save' && input\.confirm !== 'APPLY'\)/, 'sites.save 必须在写通道前校验 APPLY');
  assert.match(certsDomain, /if \(confirm !== 'APPLY'\)/, 'certs.batch-apply 必须在写通道前校验 APPLY');
  assert.ok(sitesDomain.includes("siteAction('save', { file, content, enabled: true, confirm: 'APPLY' }"), '备份恢复内部保存必须透传 APPLY');
  assert.ok(sitesDomain.includes("siteAction('save', { file: cur.file, content: next, enabled: cur.enabled, confirm: 'APPLY' }"), '默认页面内部保存必须透传 APPLY');
  assert.ok(certsDomain.includes("const payload: SiteActionInput = { file: cur.file, content: text, enabled: cur.enabled, confirm: 'APPLY' };"), '证书应用内部保存必须透传 APPLY');

  assert.ok(certsApi.includes('export function batchApplyCert(files: string[], domain: string, confirm?: string, signal?: AbortSignal)'), '证书应用 API 必须接收 confirm');
  assert.ok(certsApi.includes('body: JSON.stringify({ files, domain, confirm })'), '证书应用请求必须发送 confirm');

  assert.ok(panel.includes("requireConfirmWord: true"), '站点设置保存必须要求确认词');
  assert.ok(panel.includes("confirmWord: 'APPLY'"), '站点设置保存必须使用 APPLY');
  assert.ok(panel.includes("runSiteAction('save', { file: file.value, content: content.value, enabled: enabled.value, confirm: 'APPLY' })"), '面板保存必须发送 APPLY');
  assert.ok(panel.includes("batchApplyCert([file.value], certDomain.value, 'APPLY')"), '面板证书应用必须发送 APPLY');

  assert.ok(sitesPage.includes("runSiteAction('save', { file: configFile.value, content: configContent.value, enabled: configEnabled.value, confirm: 'APPLY' })"), '旧站点编辑弹窗保存必须发送 APPLY');
  assert.ok(sitesPage.includes("batchApplyCert([configFile.value], configCertDomain.value, 'APPLY')"), '旧站点编辑弹窗证书应用必须发送 APPLY');
  assert.ok(sitesPage.includes("runSiteAction('save', { file: generated.file, content: generated.content, enabled: true, confirm: 'APPLY' })"), '新建站点保存必须发送 APPLY');
  assert.ok(certsPage.includes("batchApplyCert([...applyFiles.value], applyRow.value.domain, 'APPLY')"), '证书页批量应用必须发送 APPLY');
});

test('D3.14-03b-1 站点备份恢复 APPLY 确认词契约', () => {
  const panel = fs.readFileSync('web/src/pages/sites/SiteSettingsPanel.vue', 'utf8');
  const sitesPage = fs.readFileSync('web/src/pages/SitesPage.vue', 'utf8');
  const sitesApi = fs.readFileSync('web/src/api/sites.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const sitesDomain = fs.readFileSync('src/domain/sites.ts', 'utf8');

  assert.match(sitesDomain, /export async function restoreSiteBackup\(id: string, actor: string, confirm\?: string\)/, '恢复领域函数必须接收 confirm');
  assert.match(sitesDomain, /if \(confirm !== 'APPLY'\)/, '恢复备份必须在写通道前校验 APPLY');
  assert.ok(server.includes("restoreSiteBackup(String(b.id ?? ''), principal.username, String(b.confirm ?? ''))"), '备份恢复路由必须透传 confirm');
  assert.ok(sitesApi.includes('export function restoreSiteBackup(id: string, confirm?: string, signal?: AbortSignal)'), '恢复 API 必须支持 confirm 与 AbortSignal');
  assert.ok(sitesApi.includes("body: JSON.stringify({ action: 'restore', id, confirm })"), '恢复请求必须发送 confirm');

  assert.ok(panel.includes("requireConfirmWord: true"), '面板恢复备份必须要求确认词');
  assert.ok(panel.includes("confirmWord: 'APPLY'"), '面板恢复备份必须使用 APPLY');
  assert.ok(panel.includes("await restoreSiteBackup(item.id, 'APPLY')"), '面板恢复必须发送 APPLY');
  assert.ok(panel.includes('目标站点：${item.file}'), '面板恢复影响说明必须包含目标站点');

  assert.ok(sitesPage.includes("requireConfirmWord: true"), '旧站点弹窗恢复备份必须要求确认词');
  assert.ok(sitesPage.includes("confirmWord: 'APPLY'"), '旧站点弹窗恢复备份必须使用 APPLY');
  assert.ok(sitesPage.includes("await restoreSiteBackup(backup.id, 'APPLY')"), '旧站点弹窗恢复必须发送 APPLY');
  assert.ok(sitesPage.includes('目标站点：${backupRow.value.file}'), '旧站点弹窗恢复影响说明必须包含目标站点');
});

test('D3.14-03b-2 站点 Basic Auth 保存与关闭 APPLY 确认词契约', () => {
  const panel = fs.readFileSync('web/src/pages/sites/SiteSettingsPanel.vue', 'utf8');
  const sitesPage = fs.readFileSync('web/src/pages/SitesPage.vue', 'utf8');
  const sitesApi = fs.readFileSync('web/src/api/sites.ts', 'utf8');
  const sitesDomain = fs.readFileSync('src/domain/sites.ts', 'utf8');

  assert.match(sitesDomain, /if \(action === 'access' && input\.confirm !== 'APPLY'\)/, 'Basic Auth 保存必须在写通道前校验 APPLY');
  assert.match(sitesDomain, /if \(action === 'access-clear' && input\.confirm !== 'APPLY'\)/, 'Basic Auth 关闭必须在写通道前校验 APPLY');
  assert.ok(sitesApi.includes('export function saveSiteAccess(file: string, username: string, password: string, confirm?: string, signal?: AbortSignal)'), 'Basic Auth 保存 API 必须支持 confirm 与 AbortSignal');
  assert.ok(sitesApi.includes('export function clearSiteAccess(file: string, confirm?: string, signal?: AbortSignal)'), 'Basic Auth 关闭 API 必须支持 confirm 与 AbortSignal');
  assert.ok(sitesApi.includes('{ file, username, password, confirm }'), 'Basic Auth 保存请求必须发送 confirm');
  assert.ok(sitesApi.includes("confirm: confirm ?? 'APPLY'"), 'Basic Auth 关闭 API 必须默认发送 APPLY');

  assert.ok(panel.includes("title: '确认更新站点访问控制？'"), '面板保存 Basic Auth 必须保留危险确认');
  assert.ok(panel.includes("title: '确认关闭访问控制？'"), '面板关闭 Basic Auth 必须保留危险确认');
  assert.ok(panel.includes("saveSiteAccess(file.value, accessUsername.value.trim(), accessPassword.value, 'APPLY')"), '面板保存 Basic Auth 必须发送 APPLY');
  assert.ok(panel.includes("clearSiteAccess(file.value, 'APPLY')"), '面板关闭 Basic Auth 必须发送 APPLY');

  assert.ok(sitesPage.includes("title: `确认更新「${accessRow.value.domain}」访问控制？`"), '旧站点弹窗保存 Basic Auth 必须保留危险确认');
  assert.ok(sitesPage.includes("title: `确认关闭「${accessRow.value.domain}」访问控制？`"), '旧站点弹窗关闭 Basic Auth 必须保留危险确认');
  assert.ok(sitesPage.includes("saveSiteAccess(accessRow.value.file, username, password, 'APPLY')"), '旧站点弹窗保存 Basic Auth 必须发送 APPLY');
  assert.ok(sitesPage.includes("clearSiteAccess(accessRow.value.file, 'APPLY')"), '旧站点弹窗关闭 Basic Auth 必须发送 APPLY');
});

test('D3.14-03b-3 站点日志清空 APPLY 确认词契约', () => {
  const panel = fs.readFileSync('web/src/pages/sites/SiteSettingsPanel.vue', 'utf8');
  const sitesApi = fs.readFileSync('web/src/api/sites.ts', 'utf8');
  const sitesDomain = fs.readFileSync('src/domain/sites.ts', 'utf8');

  assert.match(sitesDomain, /if \(action === 'logs-clear'\) \{\s*if \(input\.confirm !== 'APPLY'\)/, '日志清空必须在截断前校验 APPLY');
  assert.ok(sitesApi.includes('export function clearSiteLog(file: string, logPath: string, confirm?: string, signal?: AbortSignal)'), '日志清空 API 必须支持 confirm 与 AbortSignal');
  assert.ok(sitesApi.includes('{ file, logPath, confirm: confirm ?? \'APPLY\' }'), '日志清空请求必须发送 confirm');

  assert.ok(panel.includes("title: `确认清空日志「${log.path}」？`"), '日志清空必须保留危险确认');
  assert.ok(panel.includes("requireConfirmWord: true"), '日志清空必须要求确认词');
  assert.ok(panel.includes("confirmWord: 'APPLY'"), '日志清空必须使用 APPLY');
  assert.ok(panel.includes("目标站点：${file.value}"), '日志清空影响说明必须包含目标站点');
  assert.ok(panel.includes("日志文件：${log.path}"), '日志清空影响说明必须包含日志路径');
  assert.ok(panel.includes("await clearSiteLog(file.value, log.path, 'APPLY')"), '日志清空必须发送 APPLY');
  assert.ok(panel.includes('await loadLogs(true)'), '日志清空后必须静默读回');
});

test('D3.14-03b-4 站点运行环境写动作 APPLY 确认词契约', () => {
  const page = fs.readFileSync('web/src/pages/sites/SiteExtrasTab.vue', 'utf8');
  const api = fs.readFileSync('web/src/api/sites.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const domain = fs.readFileSync('src/domain/site-extras.ts', 'utf8');

  assert.match(domain, /if \(writeActions\.has\(action\) && extra\.confirm !== 'APPLY'\)/, '运行环境生命周期写动作必须在 Docker 操作前校验 APPLY');
  assert.match(domain, /export async function createRuntime\([\s\S]*?actor: string, confirm\?: string\)/, '创建运行环境必须接收 confirm');
  assert.ok(server.includes("}, principal.username, String(b.confirm ?? '')));"), '创建运行环境路由必须透传 confirm');
  assert.ok(server.includes("confirm: String(b.confirm ?? ''),"), '运行环境动作路由必须透传 confirm');

  assert.ok(api.includes('export function runRuntimeAction(action: string, id: string, payload: Record<string, unknown> = {}, signal?: AbortSignal)'), '运行环境动作 API 必须支持 AbortSignal');
  assert.ok(api.includes('export function createRuntime(payload: CreateRuntimePayload, confirm?: string, signal?: AbortSignal)'), '创建运行环境 API 必须支持 confirm 与 AbortSignal');
  assert.ok(api.includes("body: JSON.stringify({ action: 'create', ...payload, confirm })"), '创建运行环境请求必须发送 confirm');

  assert.match(page, /createRuntime\(\{[\s\S]*?\}, 'APPLY'\)/, '创建运行环境必须发送 APPLY');
  assert.ok(page.includes("runRuntimeAction(action, row.id, { confirm: 'APPLY' })"), '运行环境启停重启删除必须发送 APPLY');
  assert.ok(page.includes("runRuntimeAction('ext', extRow.value.id, { extension, source: extSource.value, confirm: 'APPLY' })"), 'PHP 扩展安装必须发送 APPLY');
  assert.ok(page.includes("runRuntimeAction('cache', row.id, { confirm: 'APPLY' })"), '构建缓存清理必须发送 APPLY');
  assert.ok(page.includes('容器 ID：${row.id}'), '运行环境动作影响说明必须包含容器 ID');
  assert.ok(page.includes('扩展名称：${extension}'), '扩展安装影响说明必须包含扩展名');
});

test('D3.14-03b-4b 站点模板保存删除 APPLY 确认词契约', () => {
  const page = fs.readFileSync('web/src/pages/sites/SiteExtrasTab.vue', 'utf8');
  const api = fs.readFileSync('web/src/api/sites.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const domain = fs.readFileSync('src/domain/site-extras.ts', 'utf8');

  assert.match(domain, /export function saveSiteTemplate\([\s\S]*?actor: string, confirm\?: string\)/, '模板保存必须接收 confirm');
  assert.match(domain, /export function deleteSiteTemplate\(id: string, actor: string, confirm\?: string\)/, '模板删除必须接收 confirm');
  assert.ok(domain.includes("if (confirm !== 'APPLY')"), '模板保存和删除必须在写文件前校验 APPLY');
  assert.ok(server.includes("deleteSiteTemplate(String(b.id ?? ''), principal.username, String(b.confirm ?? ''))"), '模板删除路由必须透传 confirm');
  assert.ok(server.includes("}, principal.username, String(b.confirm ?? '')));"), '模板保存路由必须透传 confirm');

  assert.ok(api.includes('export function saveSiteTemplate(payload: {'), '模板保存 API 必须保留 payload 类型');
  assert.ok(api.includes('}, confirm?: string, signal?: AbortSignal): Promise<SiteTemplate>'), '模板保存 API 必须支持 confirm 与 AbortSignal');
  assert.ok(api.includes("body: JSON.stringify({ action: 'save', ...payload, confirm })"), '模板保存请求必须发送 confirm');
  assert.ok(api.includes('export function deleteSiteTemplate(id: string, confirm?: string, signal?: AbortSignal)'), '模板删除 API 必须支持 confirm 与 AbortSignal');
  assert.ok(api.includes("body: JSON.stringify({ action: 'delete', id, confirm })"), '模板删除请求必须发送 confirm');

  assert.ok(page.includes("await saveSiteTemplate({"), '模板保存必须调用 API');
  assert.ok(page.includes("}, 'APPLY');"), '模板保存必须发送 APPLY');
  assert.ok(page.includes("await deleteSiteTemplate(template.id, 'APPLY')"), '模板删除必须发送 APPLY');
  assert.ok(page.includes('模板名称：${templateName.value.trim()}'), '模板保存影响说明必须包含名称');
  assert.ok(page.includes('模板 ID：${template.id}'), '模板删除影响说明必须包含 ID');
});

test('D3.14-03b-4c 站点启停与批量动作 APPLY 确认词契约', () => {
  const page = fs.readFileSync('web/src/pages/SitesPage.vue', 'utf8');
  const api = fs.readFileSync('web/src/api/sites.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const domain = fs.readFileSync('src/domain/sites.ts', 'utf8');

  assert.match(domain, /if \(\(action === 'enable' \|\| action === 'disable'\) && input\.confirm !== 'APPLY'\)/, '单站点启停必须在容器操作前校验 APPLY');
  assert.match(domain, /export async function siteBatch\([\s\S]*?confirm\?: string\)/, '批量站点动作必须接收 confirm');
  assert.ok(domain.includes("if (confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '批量站点写操作需要 APPLY 确认词'"), '批量站点动作必须在容器操作前校验 APPLY');
  assert.ok(server.includes("siteBatch(String(b.action ?? '') as 'enable' | 'disable' | 'delete', Array.isArray(b.files) ? b.files.map(String) : [], principal.username, String(b.confirm ?? ''))"), '批量路由必须透传 confirm');

  assert.ok(api.includes('export function runSiteBatch(action: \'enable\' | \'disable\' | \'delete\', files: string[], confirm?: string, signal?: AbortSignal)'), '批量 API 必须支持 confirm 与 AbortSignal');
  assert.ok(api.includes("body: JSON.stringify({ action, files, confirm })"), '批量请求必须发送 confirm');
  assert.ok(page.includes("await runSiteAction(action, { file: row.file, confirm: 'APPLY' })"), '单站点启停必须发送 APPLY');
  assert.ok(page.includes("await runSiteBatch(action, files, 'APPLY')"), '批量启停删除必须发送 APPLY');
  assert.ok(page.includes('配置文件：${row.file}'), '单站点启停影响说明必须包含配置文件');
  assert.ok(page.includes('目标配置：${files.join(\'、\')}'), '批量动作影响说明必须包含目标文件');
});

test('D3.14-03b-4d-1 DNS 账户写动作 APPLY 确认词契约', () => {
  const dnsPage = fs.readFileSync('web/src/pages/sites/SiteDnsTab.vue', 'utf8');
  const certsPage = fs.readFileSync('web/src/pages/CertsPage.vue', 'utf8');
  const api = fs.readFileSync('web/src/api/certs.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const domain = fs.readFileSync('src/domain/certs.ts', 'utf8');

  assert.ok(domain.includes('confirm?: string }, actor: string'), 'DNS 保存必须接收 confirm');
  assert.ok(domain.includes("if (input.confirm !== 'APPLY')"), 'DNS 保存和删除必须在写凭据文件前校验 APPLY');
  assert.ok(server.includes("confirm: String(b.confirm ?? ''),"), 'DNS 路由必须透传 confirm');
  assert.ok(api.includes('export function saveDnsAccount(payload: Record<string, unknown>, confirm?: string, signal?: AbortSignal)'), 'DNS API 必须支持 confirm 与 AbortSignal');
  assert.ok(api.includes("body: JSON.stringify({ ...payload, confirm })"), 'DNS 请求必须发送 confirm');

  assert.ok(dnsPage.includes("await saveDnsAccount({"), 'DNS 子页保存必须调用 API');
  assert.ok(dnsPage.includes("}, 'APPLY')"), 'DNS 子页保存必须发送 APPLY');
  assert.ok(dnsPage.includes("await saveDnsAccount({ action: 'delete', id: account.id }, 'APPLY')"), 'DNS 子页删除必须发送 APPLY');
  assert.ok(certsPage.includes("}, 'APPLY')"), '证书页 DNS 保存必须发送 APPLY');
  assert.ok(certsPage.includes("await saveDnsAccount({ action: 'delete', id: account.id }, 'APPLY')"), '证书页 DNS 删除必须发送 APPLY');
  assert.ok(dnsPage.includes('DNS 区域：${zone.value.trim().toLowerCase()}'), 'DNS 保存影响说明必须包含区域');
  assert.ok(dnsPage.includes('DNS 区域：${account.zone}'), 'DNS 删除影响说明必须包含区域');
});

test('D3.14-03b-4d-2 ACME 账户写动作 APPLY 确认词契约', () => {
  const page = fs.readFileSync('web/src/pages/CertsPage.vue', 'utf8');
  const api = fs.readFileSync('web/src/api/certs.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const domain = fs.readFileSync('src/domain/acme.ts', 'utf8');

  assert.ok(domain.includes('confirm?: string }, actor: string'), 'ACME 创建必须接收 confirm');
  assert.ok(domain.includes('export async function updateAcmeAccountEmail(email: string, actor: string, confirm?: string)'), 'ACME 邮箱更新必须接收 confirm');
  assert.ok(domain.includes('export function deleteAcmeAccount(actor: string, confirm?: string)'), 'ACME 删除必须接收 confirm');
  assert.ok(domain.includes("if (input.confirm !== 'APPLY')"), 'ACME 创建必须在注册/写文件前校验 APPLY');
  assert.ok(domain.includes("if (confirm !== 'APPLY')"), 'ACME 更新和删除必须在网络/文件操作前校验 APPLY');
  assert.ok(server.includes("confirm: String(b.confirm ?? '')"), 'ACME 路由必须透传 confirm');
  assert.ok(api.includes('export function saveAcmeAccount(payload: {'), 'ACME API 必须保留 payload 类型');
  assert.ok(api.includes('}, confirm?: string, signal?: AbortSignal): Promise<AcmeAccountInfo | { deleted: boolean }>'), 'ACME API 必须支持 confirm 与 AbortSignal');
  assert.ok(api.includes("body: JSON.stringify({ ...payload, confirm })"), 'ACME 请求必须发送 confirm');

  assert.ok(page.includes("}, 'APPLY')"), 'ACME 三个写动作必须发送 APPLY');
  assert.ok(page.includes('ACME CA：${acmeCa.value === \'letsencrypt-staging\' ? \'Let’s Encrypt 预发环境\' : \'Let’s Encrypt 生产环境\'}'), 'ACME 创建影响说明必须包含 CA');
  assert.ok(page.includes('新联系邮箱：${email || \'清空联系邮箱\'}'), 'ACME 更新影响说明必须包含邮箱');
  assert.ok(page.includes('将删除 FnBox 本地保存的 ACME 账户配置、KID 和私钥。'), 'ACME 删除影响说明必须包含本地私钥删除语义');
});

test('D3.14-03c-1 站点 DNS 删除接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.dns.delete': risk('red', true)"), 'DNS 删除必须注册为红级已实现计划动作');
  assert.ok(plans.includes("'sites.dns.delete': `删除 DNS 账户 ${target}`"), 'DNS 删除必须有计划摘要');
  assert.ok(plans.includes('会删除 FnBox 本地保存的 DNS 账户与密封凭据'), 'DNS 删除计划必须有影响说明');
  assert.ok(plans.includes('DNS 密封凭据删除后无自动回滚'), 'DNS 删除计划必须诚实说明回滚边界');
  assert.ok(executors.includes("id: 'sites.dns.delete'"), '必须注册统一计划执行器');
  assert.ok(executors.includes("kinds: ['sites.dns.delete']"), '执行器必须绑定 sites.dns.delete');
  assert.ok(executors.includes("dnsSave({ action: 'delete', id, confirm: 'APPLY' }, actor)"), '计划执行器必须复用 DNS 领域守卫与审计');
  assert.ok(verification.includes("dnsAccounts"), '计划核验必须读取 DNS 账户列表');
  assert.ok(verification.includes("plan.kind === 'sites.dns.delete'"), '必须有 DNS 删除写后读回分支');
  assert.ok(verification.includes("'DNS 账户删除读回'"), '读回检查必须命名 DNS 账户删除');
});

test('D3.14-03c-2 站点证书删除接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.cert.delete': risk('red', true)"), '证书删除必须注册为红级已实现计划动作');
  assert.ok(plans.includes("'sites.cert.delete': `删除证书 ${target}`"), '证书删除必须有计划摘要');
  assert.ok(plans.includes('会把证书从 FnBox 证书库和 OpenResty 容器证书目录移入回收站'), '证书删除计划必须有影响说明');
  assert.ok(plans.includes('证书会移入容器回收站'), '证书删除计划必须说明回收站/恢复边界');
  assert.ok(executors.includes("id: 'sites.cert.delete'"), '必须注册证书删除执行器');
  assert.ok(executors.includes("kinds: ['sites.cert.delete']"), '执行器必须绑定 sites.cert.delete');
  assert.ok(executors.includes("certDelete({ domain, force, confirm: 'DELETE' }, actor)"), '计划执行器必须复用证书领域守卫与审计');
  assert.ok(verification.includes("import { dnsAccounts, managedCertificates } from './certs.js'"), '计划核验必须读取证书库');
  assert.ok(verification.includes("plan.kind === 'sites.cert.delete'"), '必须有证书删除写后读回分支');
  assert.ok(verification.includes("'证书删除读回'"), '读回检查必须命名证书删除');
});

test('D3.14-03c-3 站点自签证书接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.cert.selfsign': risk('red', true)"), '自签证书必须注册为红级已实现计划动作');
  assert.ok(plans.includes("'sites.cert.selfsign': `生成自签证书 ${target}`"), '自签证书必须有计划摘要');
  assert.ok(plans.includes('会在 OpenResty 容器内生成 EC P-256 自签证书与私钥'), '自签证书计划必须有影响说明');
  assert.ok(plans.includes('可通过证书删除计划把新证书移入回收站'), '自签证书计划必须说明回滚边界');
  assert.ok(executors.includes("id: 'sites.cert.selfsign'"), '必须注册自签证书执行器');
  assert.ok(executors.includes("kinds: ['sites.cert.selfsign']"), '执行器必须绑定 sites.cert.selfsign');
  assert.ok(executors.includes("certSelfSign({"), '计划执行器必须复用自签证书领域函数与审计');
  assert.ok(verification.includes("plan.kind === 'sites.cert.selfsign'"), '必须有自签证书入库读回分支');
  assert.ok(verification.includes("'自签证书入库读回'"), '读回检查必须命名自签证书入库');
});

test('D3.14-03c-4 计划参数密钥密封与 API 脱敏', () => {
  const secrets = fs.readFileSync('src/core/plan-secrets.ts', 'utf8');
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');

  assert.ok(secrets.includes('export function sealPlanParams'), '必须提供计划参数密封函数');
  assert.ok(secrets.includes('export function openPlanParams'), '执行期必须支持解密');
  assert.ok(secrets.includes('export function redactPlanParams'), 'API 返回必须支持脱敏');
  assert.ok(secrets.includes("'privatekey'"), '必须识别私钥字段');
  assert.ok(secrets.includes("'webhookurl'"), '必须识别 Webhook URL 字段');
  assert.ok(plans.includes('sealPlanParams(plan.params)'), 'plans.json 落盘前必须密封参数');
  assert.ok(plans.includes('p.params = openPlanParams(p.params)'), '计划执行前必须在内存解密');
  assert.ok(plans.includes('return publicPlan(p)'), '计划创建/执行/列表必须返回脱敏对象');
  assert.ok(server.includes('publicPlan(getPlan'), '单计划 GET 必须返回脱敏对象');
});

test('D3.14-03c-5 站点证书上传接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.cert.upload': risk('red', true)"), '证书上传必须注册为红级已实现计划动作');
  assert.ok(plans.includes("'sites.cert.upload': `上传证书 ${target}`"), '证书上传必须有计划摘要');
  assert.ok(plans.includes('会把证书链与私钥 PEM 临时传入 OpenResty 容器'), '证书上传计划必须有影响说明');
  assert.ok(plans.includes('可通过证书删除计划把新证书移入回收站'), '证书上传计划必须说明回滚边界');
  assert.ok(executors.includes("id: 'sites.cert.upload'"), '必须注册证书上传执行器');
  assert.ok(executors.includes("kinds: ['sites.cert.upload']"), '执行器必须绑定 sites.cert.upload');
  assert.ok(executors.includes('certUpload({'), '计划执行器必须复用证书上传领域函数与审计');
  assert.ok(verification.includes("plan.kind === 'sites.cert.selfsign' || plan.kind === 'sites.cert.upload'"), '必须有上传证书入库读回分支');
  assert.ok(verification.includes("'上传证书入库读回'"), '读回检查必须命名上传证书入库');
});

test('D3.14-03c-6 站点 ACME 账户删除接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.acme-account.delete': risk('red', true)"), 'ACME 账户删除必须注册为红级已实现计划动作');
  assert.ok(plans.includes("'sites.acme-account.delete': `删除 ACME 账户 ${target}`"), 'ACME 账户删除必须有计划摘要');
  assert.ok(plans.includes('会删除 FnBox 本地保存的 ACME 账户配置、KID 与账户私钥'), 'ACME 账户删除计划必须有影响说明');
  assert.ok(plans.includes('本地 ACME 账户私钥删除后无自动回滚'), 'ACME 账户删除计划必须说明回滚边界');
  assert.ok(executors.includes("id: 'sites.acme-account.delete'"), '必须注册 ACME 账户删除执行器');
  assert.ok(executors.includes("kinds: ['sites.acme-account.delete']"), '执行器必须绑定 sites.acme-account.delete');
  assert.ok(executors.includes("deleteAcmeAccount(actor, 'APPLY')"), '计划执行器必须复用 ACME 账户删除领域函数与审计');
  assert.ok(verification.includes("plan.kind === 'sites.acme-account.delete'"), '必须有 ACME 账户删除读回分支');
  assert.ok(verification.includes("'ACME 账户删除读回'"), '读回检查必须命名 ACME 账户删除');
});

test('D3.14-03c-7 站点 DNS 账户保存接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.dns.save': risk('red', true)"), 'DNS 账户保存必须注册为红级已实现计划动作');
  assert.ok(plans.includes("'sites.dns.save': `保存 DNS 账户 ${target}`"), 'DNS 账户保存必须有计划摘要');
  assert.ok(plans.includes('AccessKey Secret 使用密封存储'), 'DNS 账户保存计划必须有密封影响说明');
  assert.ok(plans.includes('更新会覆盖本地密封凭据且无自动旧值回滚'), 'DNS 账户保存计划必须说明回滚边界');
  assert.ok(executors.includes("id: 'sites.dns.save'"), '必须注册 DNS 账户保存执行器');
  assert.ok(executors.includes("kinds: ['sites.dns.save']"), '执行器必须绑定 sites.dns.save');
  assert.ok(executors.includes("dnsSave({"), '计划执行器必须复用 DNS 账户保存领域函数与审计');
  assert.ok(verification.includes("plan.kind === 'sites.dns.save'"), '必须有 DNS 账户保存读回分支');
  assert.ok(verification.includes("'DNS 账户保存读回'"), '读回检查必须命名 DNS 账户保存');
});

test('D3.14-03c-8 站点模板删除接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.template.delete': risk('red', true)"), '模板删除必须注册为红级已实现计划动作');
  assert.ok(plans.includes("'sites.template.delete': `删除站点模板 ${target}`"), '模板删除必须有计划摘要');
  assert.ok(plans.includes('内置模板受保护不可删除'), '模板删除计划必须说明内置模板保护');
  assert.ok(plans.includes('自定义模板删除后无自动回滚'), '模板删除计划必须说明回滚边界');
  assert.ok(executors.includes("id: 'sites.template.delete'"), '必须注册模板删除执行器');
  assert.ok(executors.includes("kinds: ['sites.template.delete']"), '执行器必须绑定 sites.template.delete');
  assert.ok(executors.includes("deleteSiteTemplate(id, actor, 'APPLY')"), '计划执行器必须复用模板删除领域函数与审计');
  assert.ok(verification.includes("plan.kind === 'sites.template.delete'"), '必须有模板删除读回分支');
  assert.ok(verification.includes("'站点模板删除读回'"), '读回检查必须命名站点模板删除');
});

test('D3.14-03c-9 站点模板保存接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.template.save': risk('red', true)"), '模板保存必须注册为红级已实现计划动作');
  assert.ok(plans.includes("'sites.template.save': `保存站点模板 ${target}`"), '模板保存必须有计划摘要');
  assert.ok(plans.includes('覆盖同 ID 模板会替换原模板内容'), '模板保存计划必须说明覆盖影响');
  assert.ok(plans.includes('计划层不自动保存旧模板快照'), '模板保存计划必须说明回滚边界');
  assert.ok(executors.includes("id: 'sites.template.save'"), '必须注册模板保存执行器');
  assert.ok(executors.includes("kinds: ['sites.template.save']"), '执行器必须绑定 sites.template.save');
  assert.ok(executors.includes("saveSiteTemplate({"), '计划执行器必须复用模板保存领域函数');
  assert.ok(executors.includes("}, actor, 'APPLY')"), '计划执行器必须传入 APPLY 确认词');
  assert.ok(verification.includes("plan.kind === 'sites.template.save'"), '必须有模板保存读回分支');
  assert.ok(verification.includes("'站点模板保存读回'"), '读回检查必须命名站点模板保存');
});

test('D3.14-03c-10 站点运行环境创建接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');
  const secrets = fs.readFileSync('src/core/plan-secrets.ts', 'utf8');

  assert.ok(plans.includes("'sites.runtime.create': risk('red', true)"), '运行环境创建必须注册为红级已实现计划动作');
  assert.ok(plans.includes("'sites.runtime.create': `创建站点运行环境 ${target}`"), '运行环境创建必须有计划摘要');
  assert.ok(plans.includes('环境变量文本可能包含数据库口令'), '运行环境创建计划必须说明环境变量密钥风险');
  assert.ok(plans.includes('创建计划不提供自动销毁回滚'), '运行环境创建计划必须说明回滚边界');
  assert.ok(executors.includes("id: 'sites.runtime.create'"), '必须注册运行环境创建执行器');
  assert.ok(executors.includes("kinds: ['sites.runtime.create']"), '执行器必须绑定 sites.runtime.create');
  assert.ok(executors.includes('await createRuntime({'), '计划执行器必须复用运行环境创建领域函数');
  assert.ok(executors.includes("}, actor, 'APPLY')"), '计划执行器必须传入 APPLY 确认词');
  assert.ok(verification.includes("plan.kind === 'sites.runtime.create'"), '必须有运行环境创建读回分支');
  assert.ok(verification.includes("'运行环境创建读回'"), '读回检查必须命名运行环境创建');
  assert.ok(secrets.includes("'env'"), '运行环境 env 参数必须纳入计划密钥密封');
});

test('D3.14-03c-11 站点运行环境生命周期动作接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.runtime.action': risk('red', true)"), '运行环境动作必须注册为红级已实现计划动作');
  assert.ok(plans.includes("'sites.runtime.action': `运行环境动作 ${target}`"), '运行环境动作必须有计划摘要');
  assert.ok(plans.includes("action === 'delete'"), '计划影响说明必须覆盖删除动作');
  assert.ok(plans.includes('扩展安装无自动卸载回滚'), '计划回滚说明必须覆盖扩展安装');
  assert.ok(executors.includes("id: 'sites.runtime.action'"), '必须注册运行环境动作执行器');
  assert.ok(executors.includes("kinds: ['sites.runtime.action']"), '执行器必须绑定 sites.runtime.action');
  assert.ok(executors.includes("new Set(['start', 'stop', 'restart', 'delete', 'ext', 'cache'])"), '执行器必须限制运行环境写动作白名单');
  assert.ok(executors.includes('await runtimeAction(action, id, actor'), '计划执行器必须复用运行环境动作领域函数');
  assert.ok(executors.includes("confirm: 'APPLY'"), '计划执行器必须向领域层传入 APPLY 确认词');
  assert.ok(verification.includes("plan.kind === 'sites.runtime.action'"), '必须有运行环境动作读回分支');
  assert.ok(verification.includes("'运行环境删除读回'"), '删除动作必须有独立读回检查');
  assert.ok(verification.includes("'运行环境动作读回'"), '生命周期动作必须有读回检查');
});

test('D3.14-03c-12 站点 Basic Auth 保存与关闭接入统一计划执行器', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.auth.save': risk('red', true)"), 'Basic Auth 保存必须注册为红级计划动作');
  assert.ok(plans.includes("'sites.auth.clear': risk('red', true)"), 'Basic Auth 关闭必须注册为红级计划动作');
  assert.ok(plans.includes('写入 Basic Auth 配置'), '保存计划必须说明 Basic Auth 影响');
  assert.ok(plans.includes('移除指定站点的 Basic Auth'), '关闭计划必须说明移除影响');
  assert.ok(executors.includes("id: 'sites.auth'"), '必须注册站点访问控制执行器');
  assert.ok(executors.includes("kinds: ['sites.auth.save', 'sites.auth.clear']"), '执行器必须绑定保存和关闭动作');
  assert.ok(executors.includes("siteAction('access', { file, username, password, confirm: 'APPLY' }"), '保存必须复用 access 领域动作');
  assert.ok(executors.includes("siteAction('access-clear', { file, confirm: 'APPLY' }"), '关闭必须复用 access-clear 领域动作');
  assert.ok(verification.includes("plan.kind === 'sites.auth.save' || plan.kind === 'sites.auth.clear'"), '必须有访问控制读回分支');
  assert.ok(verification.includes("'站点访问控制启用读回'"), '保存必须有启用读回检查');
  assert.ok(verification.includes("'站点访问控制关闭读回'"), '关闭必须有关闭读回检查');
});

test('D3.14-03c-13 默认站点设置接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.default-set': risk('red', true)"), '默认站点设置必须注册为红级计划动作');
  assert.ok(plans.includes("'sites.default-set': `设置默认站点 ${target}`"), '默认站点设置必须有计划摘要');
  assert.ok(plans.includes('清除所有站点配置中的 default_server'), '计划影响必须说明全局默认标记清理');
  assert.ok(plans.includes('语法/reload 失败时领域执行器自动恢复临时备份'), '计划回滚必须说明失败自动恢复');
  assert.ok(executors.includes("id: 'sites.default-set'"), '必须注册默认站点执行器');
  assert.ok(executors.includes("kinds: ['sites.default-set']"), '执行器必须绑定 sites.default-set');
  assert.ok(executors.includes("siteAction('default-set', { file, confirm: 'APPLY' }"), '执行器必须复用 default-set 领域动作');
  assert.ok(verification.includes("plan.kind === 'sites.default-set'"), '必须有默认站点读回分支');
  assert.ok(verification.includes("'默认站点设置读回'"), '读回检查必须命名默认站点设置');
  assert.ok(verification.includes("siteAction('default-get', {}, plan.actor)"), '读回必须复用 default-get 领域动作');
});

test('D3.14-03c-14 站点启停接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.site.toggle': risk('red', true)"), '站点启停必须注册为红级计划动作');
  assert.ok(plans.includes("'sites.site.toggle': `${String(params.action ?? target) === 'disable' ? '停用' : '启用'}站点 ${target}`"), '站点启停必须有动作化摘要');
  assert.ok(plans.includes('`.conf.disabled` 改名为 `.conf`'), '启用影响必须说明配置改名');
  assert.ok(plans.includes('`.conf` 改名为 `.conf.disabled`'), '停用影响必须说明配置改名');
  assert.ok(executors.includes("id: 'sites.site.toggle'"), '必须注册站点启停执行器');
  assert.ok(executors.includes("kinds: ['sites.site.toggle']"), '执行器必须绑定 sites.site.toggle');
  assert.ok(executors.includes("siteAction(action as 'enable' | 'disable', { file, confirm: 'APPLY' }"), '执行器必须复用 enable/disable 领域动作');
  assert.ok(verification.includes("plan.kind === 'sites.site.toggle'"), '必须有站点启停读回分支');
  assert.ok(verification.includes("readSiteConfig(file)"), '读回必须复用 readSiteConfig');
  assert.ok(verification.includes("'站点启用状态读回'"), '启用必须有启用状态读回检查');
  assert.ok(verification.includes("'站点停用状态读回'"), '停用必须有停用状态读回检查');
});

test('D3.14-03c-15 站点批量动作接入统一计划执行器与逐文件读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.batch.action': risk('red', true)"), '批量站点动作必须注册为红级计划动作');
  assert.ok(plans.includes('批量${String(params.action'), '批量摘要必须按动作和文件数生成');
  assert.ok(plans.includes('移动到 OpenResty 容器') && plans.includes('.trash'), '批量删除影响必须说明回收站移动');
  assert.ok(plans.includes('批量停用后这些站点不再由 OpenResty 加载'), '批量停用影响必须说明加载状态');
  assert.ok(executors.includes("id: 'sites.batch.action'"), '必须注册批量站点执行器');
  assert.ok(executors.includes("kinds: ['sites.batch.action']"), '执行器必须绑定 sites.batch.action');
  assert.ok(executors.includes("siteBatch(action as 'enable' | 'disable' | 'delete', files, actor, 'APPLY')"), '执行器必须复用 siteBatch');
  assert.ok(verification.includes("plan.kind === 'sites.batch.action'"), '必须有批量站点读回分支');
  assert.ok(verification.includes("批量站点${action === 'delete' ? '删除'"), '读回检查必须按批量动作命名');
  assert.ok(verification.includes("error.code === 'FNBOX_NOT_FOUND'"), '批量删除必须把不存在读回视为成功');
});

test('D3.14-03c-16 ACME 账户创建与邮箱更新接入统一计划执行器', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.acme-account.create': risk('red', true)"), 'ACME 创建必须注册为红级计划动作');
  assert.ok(plans.includes("'sites.acme-account.email-update': risk('red', true)"), 'ACME 邮箱更新必须注册为红级计划动作');
  assert.ok(plans.includes('EC P-256 账户密钥'), '创建影响必须说明密钥生成');
  assert.ok(plans.includes('acme-account.backup-*.json'), '创建回滚必须说明旧账户备份');
  assert.ok(plans.includes('向 ACME CA 提交新的账户联系邮箱'), '邮箱更新影响必须说明 CA 提交');
  assert.ok(executors.includes("id: 'sites.acme-account.create'"), '必须注册 ACME 创建执行器');
  assert.ok(executors.includes("id: 'sites.acme-account.email-update'"), '必须注册 ACME 邮箱更新执行器');
  assert.ok(executors.includes("createAcmeAccount({"), '创建执行器必须复用 createAcmeAccount');
  assert.ok(executors.includes("updateAcmeAccountEmail(String(p.email ?? ''), actor, 'APPLY')"), '邮箱更新执行器必须复用领域函数');
  assert.ok(verification.includes("plan.kind === 'sites.acme-account.create'"), '必须有 ACME 创建读回分支');
  assert.ok(verification.includes("plan.kind === 'sites.acme-account.email-update'"), '必须有 ACME 邮箱更新读回分支');
  assert.ok(verification.includes("'ACME 账户创建读回'"), '创建读回检查必须命名');
  assert.ok(verification.includes("'ACME 账户邮箱更新读回'"), '邮箱更新读回检查必须命名');
});

test('D3.14-03c-17 站点备份与恢复接入统一计划执行器与读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.backup.create': risk('yellow', true)"), '站点备份必须注册为黄级计划动作');
  assert.ok(plans.includes("'sites.backup.restore': risk('red', true)"), '站点恢复必须注册为红级计划动作');
  assert.ok(plans.includes('0600 权限写入 FnBox 本地站点备份目录'), '备份影响必须说明权限和范围');
  assert.ok(plans.includes('覆盖当前 `.conf` 配置'), '恢复影响必须说明覆盖风险');
  assert.ok(executors.includes("id: 'sites.backup.create'"), '必须注册备份执行器');
  assert.ok(executors.includes("id: 'sites.backup.restore'"), '必须注册恢复执行器');
  assert.ok(executors.includes("backupSite(file, actor)"), '备份执行器必须复用 backupSite');
  assert.ok(executors.includes("restoreSiteBackup(id, actor, 'APPLY')"), '恢复执行器必须复用 restoreSiteBackup');
  assert.ok(verification.includes("plan.kind === 'sites.backup.create'"), '必须有备份读回分支');
  assert.ok(verification.includes("plan.kind === 'sites.backup.restore'"), '必须有恢复读回分支');
  assert.ok(verification.includes("listSiteBackups(file)"), '备份读回必须复用备份列表');
  assert.ok(verification.includes("config.content === backupContent"), '恢复读回必须比较配置内容');
});

test('D3.14-03c-18 站点日志清空接入统一计划执行器与大小读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');
  const sites = fs.readFileSync('src/domain/sites.ts', 'utf8');

  assert.ok(plans.includes("'sites.logs.clear': risk('red', true)"), '日志清空必须注册为红级计划动作');
  assert.ok(plans.includes('截断为 0 字节'), '计划影响必须说明截断语义');
  assert.ok(plans.includes('日志截断不提供内容回滚'), '计划回滚必须说明不可恢复');
  assert.ok(executors.includes("id: 'sites.logs.clear'"), '必须注册日志清空执行器');
  assert.ok(executors.includes("clearSiteLog(file, logPath, actor)"), '执行器必须复用 clearSiteLog');
  assert.ok(verification.includes("plan.kind === 'sites.logs.clear'"), '必须有日志清空读回分支');
  assert.ok(verification.includes("siteLogFileStatus(file, logPath)"), '读回必须复用 siteLogFileStatus');
  assert.ok(verification.includes("'站点日志清空读回'"), '读回检查必须命名');
  assert.ok(sites.includes('export async function siteLogFileStatus'), '站点域必须提供只读日志状态函数');
  assert.ok(sites.includes("stat -c %s"), '日志状态必须通过容器内 stat 读取大小');
});

test('D3.14-03c-19 站点配置保存接入统一计划执行器、密封与内容读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');
  const secrets = fs.readFileSync('src/core/plan-secrets.ts', 'utf8');

  assert.ok(plans.includes("'sites.save': risk('red', true)"), '站点保存必须注册为红级计划动作');
  assert.ok(plans.includes('覆盖指定站点的 Nginx/OpenResty 配置文本'), '保存影响必须说明覆盖和语法检查');
  assert.ok(executors.includes("id: 'sites.save'"), '必须注册站点保存执行器');
  assert.ok(executors.includes("siteAction('save', { file, content, enabled: p.enabled !== false, confirm: 'APPLY' }"), '执行器必须复用 sites.save 领域动作');
  assert.ok(secrets.includes("'content'"), '站点配置文本必须进入计划参数密封集合');
  assert.ok(verification.includes("plan.kind === 'sites.save'"), '必须有站点保存读回分支');
  assert.ok(verification.includes("'站点配置保存读回'"), '保存读回检查必须命名');
  assert.ok(verification.includes('config.content === expectedContent'), '读回必须比较配置内容');
  assert.ok(verification.includes('openPlanParams(plan.params)'), '核验前必须解密计划参数');
});

test('D3.14-03c-20 批量证书应用接入统一计划执行器与站点证书路径读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'certs.batch-apply': risk('red', true)"), '批量证书应用必须注册为红级计划动作');
  assert.ok(plans.includes('批量写入已启用 HTTPS 的站点配置'), '影响说明必须覆盖批量站点替换');
  assert.ok(executors.includes("id: 'certs.batch-apply'"), '必须注册批量证书执行器');
  assert.ok(executors.includes('batchApplyCert(files, domain, actor, \'APPLY\')'), '执行器必须复用 batchApplyCert');
  assert.ok(executors.includes('Number(result.failed ?? 0) > 0'), '部分失败必须让计划失败，不能伪成功');
  assert.ok(verification.includes("plan.kind === 'certs.batch-apply'"), '必须有批量证书读回分支');
  assert.ok(verification.includes("'批量证书应用读回'"), '批量证书读回检查必须命名');
  assert.ok(verification.includes('ssl_certificate ${certificate.certPath};'), '读回必须比较站点证书指令路径');
});

test('D3.14-03c-21 ACME 签发接入统一计划执行器与证书/站点读回', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const executors = fs.readFileSync('src/domain/plan-executors.ts', 'utf8');
  const verification = fs.readFileSync('src/domain/plan-verification.ts', 'utf8');

  assert.ok(plans.includes("'sites.cert.acme-issue': risk('red', true)"), 'ACME 签发必须注册为红级计划动作');
  assert.ok(plans.includes('DNS-01 TXT 挑战'), '影响说明必须覆盖 DNS-01 挑战');
  assert.ok(executors.includes("id: 'sites.cert.acme-issue'"), '必须注册 ACME 签发执行器');
  assert.ok(executors.includes('certIssue({'), '执行器必须复用 certIssue');
  assert.ok(executors.includes("if (!accountId)"), '执行器必须校验 DNS 账户');
  assert.ok(verification.includes("plan.kind === 'sites.cert.acme-issue'"), '必须有 ACME 签发读回分支');
  assert.ok(verification.includes("'ACME 证书签发读回'"), 'ACME 读回检查必须命名');
  assert.ok(verification.includes("certificate.source === 'acme'"), '读回必须确认证书来源为 ACME');
});

test('D3.14-03c-22 站点计划回滚草案覆盖确定性反向动作', () => {
  const draft = fs.readFileSync('src/ai/rollback-draft.ts', 'utf8');
  for (const token of [
    "plan.kind === 'sites.site.toggle'",
    "inverse = action === 'enable' ? 'disable' : 'enable'",
    "plan.kind === 'sites.batch.action'",
    "plan.kind === 'sites.default-set'",
    "params: { file: '' }",
    "plan.kind === 'sites.auth.save'",
    "kind: 'sites.auth.clear'",
    "plan.kind === 'sites.dns.save'",
    "kind: 'sites.dns.delete'",
    "plan.kind === 'sites.runtime.create'",
    "kind: 'sites.runtime.action'",
    "plan.kind === 'sites.runtime.action'"
  ]) {
    assert.ok(draft.includes(token), `回滚草案缺少 ${token}`);
  }
  assert.ok(!draft.includes("kind: 'sites.logs.clear'"), '日志清空不得生成虚假内容恢复草案');
  assert.ok(!draft.includes("kind: 'sites.save'"), '配置保存缺少旧内容快照时不得虚构回滚');
});

test('D3.14-03c-23 前端计划中心接入路由、导航、统一 API 与安全执行闭环', () => {
  const router = fs.readFileSync('web/src/router/index.ts', 'utf8');
  const navigation = fs.readFileSync('web/src/config/navigation.ts', 'utf8');
  const pages = fs.readFileSync('src/domain/pages.ts', 'utf8');
  const api = fs.readFileSync('web/src/api/plans.ts', 'utf8');
  const page = fs.readFileSync('web/src/pages/PlansPage.vue', 'utf8');

  assert.ok(router.includes("path: '/plans'") && router.includes('PlansPage.vue'), '计划中心必须有独立 Vue 路由');
  assert.ok(navigation.includes("plans: 'M7 3h7l4 4v14H7z"), '计划中心必须有导航图标');
  assert.ok(navigation.includes("'dashboard', 'alerts', 'guide', 'plans'"), '计划中心必须进入迁移页面集合');
  assert.ok(pages.includes("pages: ['dashboard', 'alerts', 'guide', 'plans']"), '计划中心必须进入后端导航数据');
  assert.ok(pages.includes("plans: '计划中心'"), '计划中心必须有中文标题');

  for (const fn of ['listPlans', 'getPlan', 'createPlan', 'applyPlan', 'cancelPlan', 'verifyPlan', 'createRollbackDraft']) {
    assert.ok(api.includes(`export function ${fn}`), `计划 API 缺少 ${fn}`);
  }
  assert.ok(api.includes("method: 'POST'") && api.includes('/apply'), '执行计划必须走 POST apply');
  assert.ok(api.includes('/cancel'), '取消计划必须走 POST cancel');

  for (const token of [
    'StateView',
    'listPlans(signal)',
    'applyPlan(plan.id, plan.resourceVersion, highRisk ? \'APPLY\' : \'YES\')',
    'requireConfirmWord: highRisk',
    "confirmWord: 'APPLY'",
    'cancelPlan(plan.id, plan.resourceVersion',
    'verifyPlan(plan.id)',
    'createRollbackDraft(plan.id)',
    'createPlan({ kind: draft.kind, target: draft.target, params: draft.params })',
    'canWrite.value',
    'mobile-cards',
    '读回核验',
    '回滚草案不自动执行'
  ]) {
    assert.ok(page.includes(token), `计划中心页面缺少 ${token}`);
  }
  assert.ok(!page.includes('window.confirm('), '计划中心不得使用浏览器原生确认框');
  assert.ok(!page.includes('naive-ui'), '计划中心不得重新引入未使用的 Naive UI 依赖');
});

test('D3.15-01 告警中心接入五态、取消信号与管理员写门禁', () => {
  const api = fs.readFileSync('web/src/api/alerts.ts', 'utf8');
  const page = fs.readFileSync('web/src/pages/AlertsPage.vue', 'utf8');
  const asyncState = fs.readFileSync('web/src/composables/useAsyncState.ts', 'utf8');

  for (const signature of [
    'export function fetchAlerts(signal?: AbortSignal)',
    'export function fetchFnosNotifications(',
    'signal?: AbortSignal',
    'export function fetchAlertRules(signal?: AbortSignal)'
  ]) {
    assert.ok(api.includes(signature), `告警 API 缺少取消信号签名：${signature}`);
  }

  for (const token of [
    'StateView',
    'useAsyncState',
    'useSessionStore',
    'const overview = useAsyncState',
    'const fnosState = useAsyncState',
    'const canWrite = computed(() => session.principal?.isAdmin === true)',
    'overview.errorStatus.value === 403',
    'fnosState.errorStatus.value === 403',
    "overviewForbidden ? 'forbidden' : 'error'",
    "fnosForbidden ? 'forbidden' : 'error'",
    'variant="capability"',
    ':disabled="!canWrite"',
    'mobile-cards',
    '仅管理员可'
  ]) {
    assert.ok(page.includes(token), `告警中心缺少 ${token}`);
  }
  assert.ok(asyncState.includes('errorStatus'), '异步状态内核必须保留 HTTP 状态以区分 403');
  assert.ok(!page.includes('window.confirm('), '告警中心不得使用浏览器原生确认框');
  assert.ok(!page.includes('naive-ui'), '告警中心不得重新引入未使用的 Naive UI 依赖');
});

test('D3.15-02 告警规则写操作具备 YES/APPLY 确认闭环', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const api = fs.readFileSync('web/src/api/alerts.ts', 'utf8');
  const page = fs.readFileSync('web/src/pages/AlertsPage.vue', 'utf8');

  assert.ok(plans.includes("p.kind === 'alerts.rule.create' || p.kind === 'alerts.rule.update'"), '告警规则黄级动作必须有服务端 YES 守卫');
  assert.ok(plans.includes("(input.confirm ?? '') !== 'YES'"), '告警规则缺少 YES 确认词校验');
  assert.ok(server.includes("confirm: String(b.confirm ?? '')"), '告警规则创建路由必须透传确认词');
  assert.ok(api.includes("confirm = 'YES'"), '告警规则 API 必须默认携带 YES');
  assert.ok(api.includes("body: JSON.stringify({ ...input, confirm })"), '告警规则更新必须把确认词放入请求体');

  for (const token of [
    "requireConfirmWord: true",
    "confirmWord: 'YES'",
    "confirmWord: 'APPLY'",
    '监控指标：',
    '触发阈值：',
    '删除后不可在当前界面直接恢复',
    'plan.create / plan.apply 审计'
  ]) {
    assert.ok(page.includes(token), `告警规则确认闭环缺少 ${token}`);
  }
  assert.ok(!page.includes('window.confirm('), '告警规则不得使用浏览器原生确认框');
});

test('D3.15-03 Webhook 渠道测试与保存具备状态、权限和确认闭环', () => {
  const plans = fs.readFileSync('src/domain/plans.ts', 'utf8');
  const alertsApi = fs.readFileSync('web/src/api/alerts.ts', 'utf8');
  const settingsApi = fs.readFileSync('web/src/api/settings.ts', 'utf8');
  const page = fs.readFileSync('web/src/pages/AlertsPage.vue', 'utf8');

  assert.ok(plans.includes("'notifyEnabled' in p.params || 'webhookUrl' in p.params"), '通知渠道设置必须有服务端 YES 守卫');
  assert.ok(alertsApi.includes("'/api/v1/alerts/channels/test'"), '前端必须封装 Webhook 测试接口');
  assert.ok(alertsApi.includes('signal?: AbortSignal'), 'Webhook 测试必须支持取消信号');
  assert.ok(settingsApi.includes("'/api/v1/settings'"), '渠道设置必须通过公开设置接口读取掩码状态');

  for (const token of [
    "selectTab('channels')",
    '发送测试通知',
    'saveChannelSettings',
    'clearChannelWebhook',
    'loadChannelSettings',
    "requireConfirmWord: true",
    "confirmWord: 'YES'",
    'Webhook 地址：留空表示不修改已保存凭据',
    '保存后可发送固定测试通知',
    'notify.test',
    'channelState.error',
    'channelSettingsState.error'
  ]) {
    assert.ok(page.includes(token), `Webhook 渠道 UI 缺少 ${token}`);
  }
  assert.ok(!page.includes('window.confirm('), 'Webhook 渠道不得使用浏览器原生确认框');
  assert.ok(!page.includes('${rawUrl}'), '确认影响清单不得直接插值回显 Webhook 明文地址');
});

test('D3.15-04 站内通知支持显式去重、审计与重复次数展示', () => {
  const domain = fs.readFileSync('src/domain/notifications.ts', 'utf8');
  const server = fs.readFileSync('src/server.ts', 'utf8');
  const api = fs.readFileSync('web/src/api/notifications.ts', 'utf8');
  const shell = fs.readFileSync('web/src/components/layout/AppShell.vue', 'utf8');

  for (const token of [
    'dedupKey',
    'dedupWindowMs',
    'findDedupCandidate',
    'notification.dedup',
    'existing.dedupCount',
    'broadcastWs(\'notification\', existing)'
  ]) {
    assert.ok(domain.includes(token), `通知去重领域层缺少 ${token}`);
  }
  assert.ok(server.includes("plan-apply:${id}:${state}"), '计划成功/状态通知必须使用计划级去重键');
  assert.ok(server.includes("plan-apply:${id}:failed"), '计划失败通知必须使用失败去重键');
  assert.ok(api.includes('dedupCount?: number'), '前端通知类型必须暴露重复次数');
  assert.ok(shell.includes('重复 {{ item.dedupCount }} 次'), '通知面板必须展示合并后的重复次数');
});
