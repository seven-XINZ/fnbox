<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import Modal from '../../components/Modal.vue';
import StateView from '../../components/StateView.vue';
import { ApiError } from '../../api/client';
import { useUiStore } from '../../stores/ui';
import { useAutoRefresh } from '../../composables/useAutoRefresh';
import { useAsyncState } from '../../composables/useAsyncState';
import { useClipboard } from '../../composables/useClipboard';
import {
  backupSite,
  clearSiteAccess,
  clearSiteLog,
  fetchRuntimes,
  fetchSiteAccess,
  fetchSiteBackups,
  fetchSiteConfig,
  fetchSiteLogs,
  restoreSiteBackup,
  runSiteAction,
  saveSiteAccess,
  type RuntimeInfo,
  type SiteAccessStatus,
  type SiteBackup,
  type SiteConfig,
  type SiteInfo,
  type SiteLogsResponse
} from '../../api/sites';
import { batchApplyCert, fetchCertBundle, type ManagedCert } from '../../api/certs';
import { parseSiteConfigSummary } from '../../utils/siteConfig';
import {
  buildCorsSnippet,
  buildLoadBalanceLocation,
  buildLoadBalanceUpstream,
  buildPhpLocationSnippet,
  buildProxyLocationSnippet,
  buildRateLimitSnippet,
  buildRealIpSnippet,
  buildRedirectSnippet,
  buildRefererSnippet,
  buildRewriteSnippet,
  parseDirective,
  parseListenDirectives,
  parseServerNames,
  removeManagedSetting,
  REWRITE_PRESETS,
  setIndex,
  setListenPorts,
  setRoot,
  setServerNames,
  upsertManagedBlock,
  type CorsForm,
  type LoadBalanceForm,
  type PhpLocationForm,
  type ProxyLocationForm,
  type RateLimitForm,
  type RealIpForm,
  type RedirectForm,
  type RefererForm
} from '../../utils/siteSettings';

type SettingsTab =
  | 'basic' | 'directory' | 'index' | 'rate' | 'proxy' | 'loadbalance' | 'access' | 'cors' | 'https' | 'realip'
  | 'rewrite' | 'referer' | 'redirect' | 'php' | 'other' | 'file' | 'logs' | 'backups';

const props = defineProps<{
  open: boolean;
  row: SiteInfo | null;
  initialTab?: string;
}>();

const emit = defineEmits<{
  close: [];
  saved: [];
}>();

const ui = useUiStore();
const { copyText } = useClipboard();

const configState = useAsyncState<SiteConfig>(null);
const { data: configData, loading: configLoading, error: configError, run: runConfig } = configState;
const configForbidden = ref(false);
const configErrorCode = ref('');
const showConfigInitialLoading = computed(() => configLoading.value && !configData.value);
const showConfigForbidden = computed(() => configForbidden.value && !configData.value);
const showConfigCapability = computed(() => Boolean(configError.value) && !configData.value && !configForbidden.value && /FNBOX_CAPABILITY|FNBOX_PRECONDITION/.test(configErrorCode.value));
const showConfigInitialError = computed(() => Boolean(configError.value) && !configData.value && !configForbidden.value && !showConfigCapability.value);

const certState = useAsyncState<ManagedCert[]>([]);
const { data: certRows, loading: certLoading, error: certError, run: runCerts } = certState;
const certForbidden = ref(false);
const certs = computed(() => certRows.value ?? []);
const showCertInitialLoading = computed(() => certLoading.value && certs.value.length === 0);
const showCertForbidden = computed(() => certForbidden.value && certs.value.length === 0);
const showCertInitialError = computed(() => Boolean(certError.value) && certs.value.length === 0 && !certForbidden.value);

const runtimeState = useAsyncState<RuntimeInfo[]>([]);
const { data: runtimeRows, loading: runtimeLoading, error: runtimeError, run: runRuntimes } = runtimeState;
const runtimeForbidden = ref(false);
const phpRuntimes = computed(() => runtimeRows.value ?? []);
const showRuntimeInitialLoading = computed(() => runtimeLoading.value && phpRuntimes.value.length === 0);
const showRuntimeForbidden = computed(() => runtimeForbidden.value && phpRuntimes.value.length === 0);
const showRuntimeInitialError = computed(() => Boolean(runtimeError.value) && phpRuntimes.value.length === 0 && !runtimeForbidden.value);

const tabs: Array<{ id: SettingsTab; label: string; hint: string }> = [
  { id: 'basic', label: '域名设置', hint: '主域名、附加域名与端口' },
  { id: 'directory', label: '网站目录', hint: '静态站点 root 与运行目录' },
  { id: 'index', label: '默认文档', hint: 'index 顺序' },
  { id: 'rate', label: '流量限制', hint: '请求速率与并发连接' },
  { id: 'proxy', label: '反向代理', hint: '代理位置、WebSocket 与上游' },
  { id: 'loadbalance', label: '负载均衡', hint: '多后端 upstream 与策略' },
  { id: 'access', label: '密码访问', hint: 'Basic Auth 访问控制' },
  { id: 'cors', label: 'CORS', hint: '跨域来源与方法' },
  { id: 'https', label: 'HTTPS', hint: '证书绑定与 TLS' },
  { id: 'realip', label: '真实 IP', hint: '可信代理与转发头' },
  { id: 'rewrite', label: '伪静态', hint: 'SPA、框架与自定义 rewrite' },
  { id: 'referer', label: '防盗链', hint: 'Referer 白名单' },
  { id: 'redirect', label: '重定向', hint: '301 / 302 跳转' },
  { id: 'php', label: 'PHP', hint: 'PHP-FPM 与 FastCGI' },
  { id: 'other', label: '其他设置', hint: '分组与备注' },
  { id: 'file', label: '配置文件', hint: '原始 Nginx 配置' },
  { id: 'logs', label: '日志', hint: '访问、错误日志与追踪' },
  { id: 'backups', label: '备份恢复', hint: '站点配置备份' }
];

const tab = ref<SettingsTab>('basic');
const saving = ref(false);
const saveError = ref('');
const file = ref('');
const enabled = ref(true);
const content = ref('');
const original = ref('');
const certDomain = ref('');
const certApplying = ref(false);

const domains = ref('');
const httpPort = ref(80);
const httpsPort = ref(443);
const ipv6 = ref(false);
const root = ref('');
const indexDoc = ref('');
const group = ref('');
const note = ref('');

const rate = reactive<RateLimitForm>({ enabled: false, zone: 'fnbox_rate', rate: '10r/s', burst: '20', conn: '20' });
const proxyForm = reactive<ProxyLocationForm>({ enabled: false, path: '/fnbox-proxy/', target: 'http://127.0.0.1:8096', websocket: true });
const rewritePreset = ref('spa');
const rewriteCustom = ref('');
const referer = reactive<RefererForm>({ enabled: false, domains: '', allowEmpty: false });
const redirectForm = reactive<RedirectForm>({ enabled: false, path: '/old', target: '/new', code: '301' });
const cors = reactive<CorsForm>({ enabled: false, origin: '*', methods: 'GET, POST, PUT, DELETE, OPTIONS' });
const realIp = reactive<RealIpForm>({ enabled: false, cidr: '127.0.0.1', header: 'X-Forwarded-For' });
const loadBalance = reactive<LoadBalanceForm>({ enabled: false, name: 'fnbox_lb', strategy: 'round-robin', servers: '127.0.0.1:8081\n127.0.0.1:8082', proxyRoot: true });
const phpForm = reactive<PhpLocationForm>({ enabled: false, runtimeName: '', port: '9000', root: '' });

const accessState = useAsyncState<SiteAccessStatus>(null);
const { data: accessStatus, loading: accessLoading, error: accessError, run: runAccess } = accessState;
const accessSaving = ref(false);
const accessUsername = ref('admin');
const accessPassword = ref('');
const accessForbidden = ref(false);
const showAccessInitialLoading = computed(() => accessLoading.value && !accessStatus.value);
const showAccessInitialError = computed(() => Boolean(accessError.value) && !accessStatus.value && !accessForbidden.value);
const showAccessForbidden = computed(() => accessForbidden.value && !accessStatus.value);

const logsState = useAsyncState<SiteLogsResponse>(null);
const { data: siteLogs, loading: logsLoading, error: logsError, run: runLogs } = logsState;
const logsForbidden = ref(false);
const showLogsInitialLoading = computed(() => logsLoading.value && !siteLogs.value);
const showLogsInitialError = computed(() => Boolean(logsError.value) && !siteLogs.value && !logsForbidden.value);
const showLogsForbidden = computed(() => logsForbidden.value && !siteLogs.value);
const logFilter = ref<'all' | 'access' | 'error'>('all');
const logTail = ref(300);
const logAuto = ref(true);
const logRecordingEnabled = ref(true);
const clearingLogPath = ref('');
const copiedLogPath = ref('');

const backupState = useAsyncState<SiteBackup[]>([]);
const { data: backupRows, loading: backupLoading, error: backupError, run: runBackups } = backupState;
const backupSaving = ref(false);
const backupForbidden = ref(false);
const showBackupInitialLoading = computed(() => backupLoading.value && backupRows.value.length === 0);
const showBackupInitialError = computed(() => Boolean(backupError.value) && backupRows.value.length === 0 && !backupForbidden.value);
const showBackupForbidden = computed(() => backupForbidden.value && backupRows.value.length === 0);

const summary = computed(() => parseSiteConfigSummary(content.value));
const dirty = computed(() => content.value !== original.value);
const currentTab = computed(() => tabs.find((item) => item.id === tab.value));
const visibleLogs = computed(() => (siteLogs.value?.logs ?? []).filter((log) => logFilter.value === 'all' || log.kind === logFilter.value));
const logCounts = computed(() => ({
  all: siteLogs.value?.logs.length ?? 0,
  access: siteLogs.value?.logs.filter((log) => log.kind === 'access').length ?? 0,
  error: siteLogs.value?.logs.filter((log) => log.kind === 'error').length ?? 0
}));

function splitList(value: string): string[] {
  return [...new Set(value.split(/[\s,，;；]+/).map((item) => item.trim()).filter(Boolean))];
}

function detectForms(): void {
  const text = content.value;
  domains.value = parseServerNames(text).join(' ');
  const listens = parseListenDirectives(text);
  httpPort.value = Number(listens.find((item) => !/\bssl\b/i.test(item))?.match(/(\d+)/)?.[1] ?? 80);
  httpsPort.value = Number(listens.find((item) => /\bssl\b/i.test(item))?.match(/(\d+)/)?.[1] ?? 443);
  ipv6.value = listens.some((item) => /\[::\]/.test(item));
  root.value = parseDirective(text, 'root');
  indexDoc.value = parseDirective(text, 'index');
  group.value = props.row?.group ?? '';
  note.value = props.row?.note ?? '';

  const rateZone = text.match(/limit_req_zone\s+\$binary_remote_addr\s+zone=([^:]+):[^;]+rate=([^;]+);/i);
  if (rateZone) {
    rate.enabled = true;
    rate.zone = rateZone[1] ?? rate.zone;
    rate.rate = rateZone[2] ?? rate.rate;
    rate.burst = text.match(/limit_req\s+zone=[^ ]+\s+burst=(\d+)/i)?.[1] ?? rate.burst;
    rate.conn = text.match(/limit_conn\s+\S+_conn\s+(\d+)/i)?.[1] ?? rate.conn;
  }

  const refererLine = text.match(/valid_referers\s+([^;]+);/i);
  if (refererLine) {
    referer.enabled = true;
    const parts = refererLine[1]!.split(/\s+/);
    referer.allowEmpty = parts.includes('none');
    referer.domains = parts.filter((item) => !['none', 'blocked', 'server_names'].includes(item)).join(' ');
  }

  const redirectMatch = text.match(/location\s*=\s*(\S+)\s*\{\s*return\s+(301|302)\s+([^;]+);/i);
  if (redirectMatch) {
    redirectForm.enabled = true;
    redirectForm.path = redirectMatch[1]!;
    redirectForm.code = redirectMatch[2] as '301' | '302';
    redirectForm.target = redirectMatch[3]!.trim();
  }

  const corsOrigin = text.match(/Access-Control-Allow-Origin\s+"?([^";]+)"?/i);
  if (corsOrigin) {
    cors.enabled = true;
    cors.origin = corsOrigin[1] ?? cors.origin;
    cors.methods = text.match(/Access-Control-Allow-Methods\s+"([^"]+)"/i)?.[1] ?? cors.methods;
  }

  const realIpFrom = text.match(/set_real_ip_from\s+([^;]+);/i);
  if (realIpFrom) {
    realIp.enabled = true;
    realIp.cidr = realIpFrom[1]!.trim();
    realIp.header = text.match(/real_ip_header\s+([^;]+);/i)?.[1] ?? realIp.header;
  }

  const proxyMatch = text.match(/location\s+(\S+)\s*\{[\s\S]*?proxy_pass\s+([^;]+);/i);
  if (proxyMatch) {
    proxyForm.enabled = true;
    proxyForm.path = proxyMatch[1]!;
    proxyForm.target = proxyMatch[2]!.trim();
    proxyForm.websocket = /Upgrade\s+\$http_upgrade/i.test(text);
  }

  const lbMatch = text.match(/upstream\s+([A-Za-z0-9_.-]+)\s*\{([\s\S]*?)\}/i);
  if (lbMatch) {
    loadBalance.enabled = true;
    loadBalance.name = lbMatch[1]!;
    const body = lbMatch[2] ?? '';
    loadBalance.strategy = /least_conn/i.test(body) ? 'least_conn' : /ip_hash/i.test(body) ? 'ip_hash' : 'round-robin';
    loadBalance.servers = [...body.matchAll(/^\s*server\s+([^;]+);/gim)].map((item) => item[1]!.trim()).join('\n');
    loadBalance.proxyRoot = text.includes(`proxy_pass http://${loadBalance.name}`);
  }

  const phpMatch = text.match(/location\s+~\\\.php\$\s*\{([\s\S]*?)\}/i);
  if (phpMatch) {
    phpForm.enabled = true;
    const body = phpMatch[1] ?? '';
    const fastcgi = body.match(/fastcgi_pass\s+([^;]+);/i)?.[1]?.trim() ?? '';
    const [runtimeName, port] = fastcgi.split(':');
    phpForm.runtimeName = runtimeName || '';
    phpForm.port = port || '9000';
    phpForm.root = body.match(/^\s*root\s+([^;]+);/im)?.[1]?.trim() ?? '';
  }
  logRecordingEnabled.value = !/# fnbox:begin:log-switch/.test(text);

  const rewrite = text.match(/# fnbox:begin:rewrite([\s\S]*?)# fnbox:end:rewrite/i);
  if (rewrite) rewriteCustom.value = rewrite[1]!.trim();
}

async function loadConfig(silent = false): Promise<SiteConfig | undefined> {
  if (!props.row) return undefined;
  configForbidden.value = false;
  configErrorCode.value = '';
  return runConfig(async (signal) => {
    try {
      return await fetchSiteConfig(props.row!.file, signal);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) configForbidden.value = true;
      if (cause instanceof ApiError) configErrorCode.value = cause.code ?? '';
      throw cause;
    }
  }, { resetDataOnRun: !silent, throwOnError: false });
}

async function loadCerts(silent = false): Promise<ManagedCert[] | undefined> {
  if (!file.value) {
    certState.reset();
    return undefined;
  }
  certForbidden.value = false;
  return runCerts(async (signal) => {
    try {
      const bundle = await fetchCertBundle(signal);
      return bundle.certificates;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) certForbidden.value = true;
      throw cause;
    }
  }, { resetDataOnRun: !silent, throwOnError: false });
}

async function loadRuntimes(silent = false): Promise<RuntimeInfo[] | undefined> {
  runtimeForbidden.value = false;
  return runRuntimes(async (signal) => {
    try {
      return await fetchRuntimes(signal);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) runtimeForbidden.value = true;
      throw cause;
    }
  }, { resetDataOnRun: !silent, throwOnError: false });
}

async function load(silent = false): Promise<SiteConfig | undefined> {
  if (!props.row) return undefined;
  const config = await loadConfig(silent);
  if (!config) return undefined;
  file.value = config.file;
  enabled.value = config.enabled;
  content.value = config.content;
  original.value = config.content;
  detectForms();
  const certificates = await loadCerts(silent);
  if (certificates) {
    if (!certificates.some((item) => item.domain === certDomain.value)) {
      certDomain.value = certificates[0]?.domain ?? '';
    }
  }
  void loadRuntimes(silent);
  if (tab.value === 'logs') void loadLogs(silent);
  if (tab.value === 'backups') void loadBackups(silent);
  if (tab.value === 'access') void loadAccess(silent);
  return config;
}

function switchTab(next: SettingsTab): void {
  tab.value = next;
  if (next === 'logs' && !siteLogs.value) void loadLogs();
  if (next === 'backups' && !backupRows.value.length) void loadBackups();
  if (next === 'access' && !accessStatus.value) void loadAccess();
  if (next === 'https' && !certs.value.length && !certLoading.value) void loadCerts();
  if (next === 'php' && !phpRuntimes.value.length && !runtimeLoading.value) void loadRuntimes();
}

function applyBasic(): void {
  try {
    let next = content.value;
    next = setServerNames(next, splitList(domains.value));
    if (root.value.trim()) next = setRoot(next, root.value);
    next = setIndex(next, indexDoc.value);
    content.value = next;
    ui.toast('域名、目录和默认文档已加入待保存配置', 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '基础设置生成失败', 'bad');
  }
}

function applyPorts(): void {
  try {
    content.value = setListenPorts(content.value, httpPort.value, httpsPort.value, ipv6.value);
    ui.toast('监听端口已加入待保存配置', 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '端口设置失败', 'bad');
  }
}

function applyRate(): void {
  try {
    content.value = rate.enabled
      ? upsertManagedBlock(content.value, 'rate-limit', buildRateLimitSnippet(rate), 'http')
      : removeManagedSetting(content.value, 'rate-limit');
    ui.toast(rate.enabled ? '流量限制片段已加入待保存配置' : '流量限制片段已移除', 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '流量限制生成失败', 'bad');
  }
}

function applyProxy(): void {
  try {
    content.value = proxyForm.enabled
      ? upsertManagedBlock(content.value, 'proxy-location', buildProxyLocationSnippet(proxyForm), 'server')
      : removeManagedSetting(content.value, 'proxy-location');
    ui.toast(proxyForm.enabled ? '反向代理片段已加入待保存配置' : '代理片段已移除', 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '反向代理片段生成失败', 'bad');
  }
}

function applyLoadBalance(): void {
  try {
    if (!loadBalance.enabled) {
      content.value = removeManagedSetting(content.value, 'lb-upstream');
      content.value = removeManagedSetting(content.value, 'lb-proxy');
      ui.toast('负载均衡片段已移除', 'ok');
      return;
    }
    const upstream = buildLoadBalanceUpstream(loadBalance);
    content.value = upsertManagedBlock(content.value, 'lb-upstream', upstream, 'http');
    const location = buildLoadBalanceLocation(loadBalance);
    content.value = location
      ? upsertManagedBlock(content.value, 'lb-proxy', location, 'server')
      : removeManagedSetting(content.value, 'lb-proxy');
    ui.toast('负载均衡片段已加入待保存配置', 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '负载均衡片段生成失败', 'bad');
  }
}

function selectPhpRuntime(id: string): void {
  const runtime = phpRuntimes.value.find((item) => item.id === id);
  if (!runtime) return;
  phpForm.runtimeName = runtime.name;
  if (runtime.kind === 'PHP') phpForm.port = '9000';
  else {
    const privatePort = runtime.ports.match(/->(\d+)\//)?.[1];
    if (privatePort) phpForm.port = privatePort;
  }
}

function applyPhp(): void {
  try {
    content.value = phpForm.enabled
      ? upsertManagedBlock(content.value, 'php-location', buildPhpLocationSnippet(phpForm), 'server')
      : removeManagedSetting(content.value, 'php-location');
    ui.toast(phpForm.enabled ? 'PHP FastCGI 片段已加入待保存配置' : 'PHP 片段已移除', 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : 'PHP 片段生成失败', 'bad');
  }
}

function applyRewrite(): void {
  try {
    const body = buildRewriteSnippet(rewritePreset.value, rewriteCustom.value);
    content.value = body
      ? upsertManagedBlock(content.value, 'rewrite', body, 'server')
      : removeManagedSetting(content.value, 'rewrite');
    ui.toast(body ? '伪静态规则已加入待保存配置' : '伪静态规则已移除', 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '伪静态规则生成失败', 'bad');
  }
}

function applyReferer(): void {
  try {
    content.value = referer.enabled
      ? upsertManagedBlock(content.value, 'referer', buildRefererSnippet(referer), 'server')
      : removeManagedSetting(content.value, 'referer');
    ui.toast(referer.enabled ? '防盗链片段已加入待保存配置' : '防盗链片段已移除', 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '防盗链生成失败', 'bad');
  }
}

function applyRedirect(): void {
  try {
    content.value = redirectForm.enabled
      ? upsertManagedBlock(content.value, 'redirect', buildRedirectSnippet(redirectForm), 'server')
      : removeManagedSetting(content.value, 'redirect');
    ui.toast(redirectForm.enabled ? '重定向片段已加入待保存配置' : '重定向片段已移除', 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '重定向生成失败', 'bad');
  }
}

function applyCors(): void {
  try {
    content.value = cors.enabled
      ? upsertManagedBlock(content.value, 'cors', buildCorsSnippet(cors), 'server')
      : removeManagedSetting(content.value, 'cors');
    ui.toast(cors.enabled ? 'CORS 片段已加入待保存配置' : 'CORS 片段已移除', 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : 'CORS 生成失败', 'bad');
  }
}

function applyRealIp(): void {
  try {
    content.value = realIp.enabled
      ? upsertManagedBlock(content.value, 'real-ip', buildRealIpSnippet(realIp), 'server')
      : removeManagedSetting(content.value, 'real-ip');
    ui.toast(realIp.enabled ? '真实 IP 片段已加入待保存配置' : '真实 IP 片段已移除', 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '真实 IP 生成失败', 'bad');
  }
}

async function saveConfig(): Promise<void> {
  if (!file.value || !content.value.trim()) {
    ui.toast('配置内容不能为空', 'bad');
    return;
  }
  const confirmed = await ui.confirmAction({
    title: '保存站点配置并 reload？',
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `目标配置：${file.value}`,
      '保存前执行 nginx -t；语法或 reload 失败时后端会尝试回滚原配置。',
      '成功后会重载 OpenResty，站点可能出现短暂中断。',
      '请确认已核对域名、代理、证书和端口，避免覆盖正在运行的配置。'
    ]
  });
  if (!confirmed) return;
  saveError.value = '';
  saving.value = true;
  try {
    await runSiteAction('save', { file: file.value, content: content.value, enabled: enabled.value, confirm: 'APPLY' });
    const readback = await load(true);
    if (readback) {
      ui.toast('配置已保存、重载并读回', 'ok');
    } else {
      ui.toast('配置已提交，但写后读回失败，请刷新核对', 'bad');
    }
    emit('saved');
  } catch (error_) {
    saveError.value = error_ instanceof Error ? error_.message : '保存失败，已回滚';
    ui.toast(saveError.value, 'bad');
  } finally {
    saving.value = false;
  }
}

async function saveMeta(): Promise<void> {
  if (!props.row) return;
  saving.value = true;
  try {
    await runSiteAction('meta', { file: props.row.file, group: group.value.trim(), note: note.value.trim() });
    ui.toast('分组与备注已保存', 'ok');
    emit('saved');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '分组备注保存失败', 'bad');
  } finally {
    saving.value = false;
  }
}

async function applyCert(): Promise<void> {
  if (!file.value || !certDomain.value) {
    ui.toast('请选择要绑定的证书', 'bad');
    return;
  }
  const confirmed = await ui.confirmAction({
    title: '将证书应用到站点？',
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `目标站点：${file.value}`,
      `证书域名：${certDomain.value}`,
      '将替换 ssl_certificate / ssl_certificate_key，并执行配置检查与 reload。',
      '若配置检查或 reload 失败，后端会尝试回滚；成功后会静默读回站点配置。'
    ]
  });
  if (!confirmed) return;
  certApplying.value = true;
  try {
    const result = await batchApplyCert([file.value], certDomain.value, 'APPLY');
    if (Number(result.failed ?? 0)) throw new Error(String(result.results?.[0]?.reason ?? '证书应用失败'));
    const readback = await load(true);
    if (readback) {
      ui.toast('证书已应用并读回站点配置', 'ok');
    } else {
      ui.toast('证书已提交，但站点配置读回失败，请刷新核对', 'bad');
    }
    emit('saved');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '证书应用失败', 'bad');
  } finally {
    certApplying.value = false;
  }
}

async function loadAccess(silent = false): Promise<void> {
  if (!file.value) {
    accessForbidden.value = false;
    accessState.reset();
    return;
  }
  accessForbidden.value = false;
  await runAccess(async (signal) => {
    try {
      const status = await fetchSiteAccess(file.value, signal);
      accessUsername.value = status.users[0] || 'admin';
      return status;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) accessForbidden.value = true;
      throw cause;
    }
  }, { resetDataOnRun: !silent, throwOnError: false });
}

async function saveAccess(): Promise<void> {
  if (!file.value) return;
  if (!/^[A-Za-z0-9_.-]{1,32}$/.test(accessUsername.value)) return ui.toast('用户名只能包含字母、数字、点、下划线、短横线', 'bad');
  if (!accessPassword.value || accessPassword.value.length > 128 || accessPassword.value.includes('\n')) return ui.toast('请输入 1-128 位密码', 'bad');
  const ok = await ui.confirmAction({
    title: '确认更新站点访问控制？',
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `目标站点：${file.value}`,
      `Basic Auth 用户名：${accessUsername.value.trim()}`,
      '将写入密码文件和 include 配置，执行 nginx -t；失败时后端尝试回滚，成功后 reload。',
      '密码不会回显，审计只记录用户名和站点；保存后需使用新凭据访问站点。'
    ],
    confirmLabel: '确认保存'
  });
  if (!ok) return;
  accessSaving.value = true;
  try {
    await saveSiteAccess(file.value, accessUsername.value.trim(), accessPassword.value, 'APPLY');
    ui.toast('访问控制已生效', 'ok');
    accessPassword.value = '';
    await loadAccess(true);
    emit('saved');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '访问控制保存失败', 'bad');
  } finally {
    accessSaving.value = false;
  }
}

async function clearAccess(): Promise<void> {
  if (!file.value) return;
  const ok = await ui.confirmAction({
    title: '确认关闭访问控制？',
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `目标站点：${file.value}`,
      '将移除 Basic Auth include 和密码文件，并执行 nginx -t 与 reload。',
      '关闭后站点可能允许匿名访问；站点配置文件本身不会删除。'
    ],
    confirmLabel: '确认关闭'
  });
  if (!ok) return;
  accessSaving.value = true;
  try {
    await clearSiteAccess(file.value, 'APPLY');
    ui.toast('访问控制已关闭', 'ok');
    await loadAccess(true);
    emit('saved');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '关闭访问控制失败', 'bad');
  } finally {
    accessSaving.value = false;
  }
}

async function loadLogs(silent = false): Promise<void> {
  if (!file.value) {
    logsForbidden.value = false;
    logsState.reset();
    return;
  }
  logsForbidden.value = false;
  await runLogs(async (signal) => {
    try {
      return await fetchSiteLogs(file.value, logTail.value, undefined, signal);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) logsForbidden.value = true;
      throw cause;
    }
  }, { resetDataOnRun: !silent, throwOnError: false });
}

function applyLogSwitch(): void {
  try {
    content.value = logRecordingEnabled.value
      ? removeManagedSetting(content.value, 'log-switch')
      : upsertManagedBlock(content.value, 'log-switch', 'access_log off;\nerror_log off;', 'server');
    ui.toast(logRecordingEnabled.value ? '日志记录开关已恢复为配置文件原值' : '已加入关闭访问/错误日志的受管片段', 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '日志开关生成失败', 'bad');
  }
}

function downloadLog(log: SiteLogsResponse['logs'][number]): void {
  const blob = new Blob([log.content || ''], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${log.path.split('/').pop() || 'site.log'}.log`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  ui.toast('日志已开始下载', 'ok');
}

async function copyLog(log: SiteLogsResponse['logs'][number]): Promise<void> {
  const success = await copyText(log.content || '', {
    scope: 'log',
    source: `site-log:${log.path}`,
    successMessage: '日志内容已复制',
    failureMessage: '浏览器拒绝剪贴板访问，请使用下载',
  });
  if (success) {
    copiedLogPath.value = log.path;
    window.setTimeout(() => { if (copiedLogPath.value === log.path) copiedLogPath.value = ''; }, 1800);
  }
}

async function clearLog(log: SiteLogsResponse['logs'][number]): Promise<void> {
  const ok = await ui.confirmAction({
    title: `确认清空日志「${log.path}」？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `目标站点：${file.value}`,
      `日志文件：${log.path}`,
      '将截断容器内当前日志文件，历史内容不可恢复；建议先下载留存。',
      '站点配置不会被删除，清空动作会写入审计。'
    ],
    confirmLabel: '确认清空'
  });
  if (!ok) return;
  clearingLogPath.value = log.path;
  try {
    await clearSiteLog(file.value, log.path, 'APPLY');
    ui.toast('日志已清空', 'ok');
    await loadLogs(true);
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '日志清空失败', 'bad');
  } finally {
    clearingLogPath.value = '';
  }
}

async function loadBackups(silent = false): Promise<void> {
  if (!file.value) {
    backupForbidden.value = false;
    backupState.reset();
    return;
  }
  backupForbidden.value = false;
  await runBackups(async (signal) => {
    try {
      return await fetchSiteBackups(file.value, signal);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) backupForbidden.value = true;
      throw cause;
    }
  }, { resetDataOnRun: !silent, throwOnError: false });
}

async function backupNow(): Promise<void> {
  if (!file.value) return;
  backupSaving.value = true;
  try {
    await backupSite(file.value);
    ui.toast('已创建站点配置备份', 'ok');
    await loadBackups(true);
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '备份失败', 'bad');
  } finally {
    backupSaving.value = false;
  }
}

async function restoreBackup(item: SiteBackup): Promise<void> {
  const ok = await ui.confirmAction({
    title: `确认恢复备份「${item.backup}」？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `备份文件：${item.backup}`,
      `目标站点：${item.file}`,
      '将覆盖当前站点配置并执行 nginx -t；语法或 reload 失败时后端尝试回滚，成功后会重载 OpenResty。',
      '恢复前请确认已保留当前配置备份；恢复动作会写入审计。'
    ],
    confirmLabel: '确认恢复'
  });
  if (!ok) return;
  backupSaving.value = true;
  try {
    await restoreSiteBackup(item.id, 'APPLY');
    ui.toast('备份已恢复', 'ok');
    emit('saved');
    await load(true);
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '备份恢复失败', 'bad');
  } finally {
    backupSaving.value = false;
  }
}

useAutoRefresh(() => {
  if (props.open && tab.value === 'logs' && logAuto.value) void loadLogs(true);
}, 10_000, { immediate: false });

watch(() => [props.open, props.row?.file, props.initialTab] as const, ([open, , initialTab]) => {
  if (!open || !props.row) return;
  tab.value = (initialTab as SettingsTab) || 'basic';
  configState.reset();
  configForbidden.value = false;
  configErrorCode.value = '';
  certState.reset();
  certForbidden.value = false;
  runtimeState.reset();
  runtimeForbidden.value = false;
  saveError.value = '';
  logsState.reset();
  logsForbidden.value = false;
  backupState.reset();
  backupForbidden.value = false;
  accessState.reset();
  accessForbidden.value = false;
  accessPassword.value = '';
  void load();
}, { immediate: true });
</script>

<template>
  <Modal :open="open" :title="`网站设置 · ${row?.domain ?? file}`" width="1120px" @close="emit('close')">
    <StateView
      v-if="showConfigForbidden"
      variant="forbidden"
      title="无权读取站点配置"
      message="当前账号缺少站点配置读取权限，请联系管理员授权后重试。"
    >
      <template #actions>
        <button class="btn primary" type="button" @click="load()">重新加载</button>
      </template>
    </StateView>
    <StateView
      v-else-if="showConfigCapability"
      variant="capability"
      title="站点配置能力不可用"
      :message="configError"
    >
      <template #actions>
        <button class="btn primary" type="button" @click="load()">重试</button>
      </template>
    </StateView>
    <StateView
      v-else-if="showConfigInitialError"
      variant="error"
      title="站点设置加载失败"
      :message="configError"
      retry-label="重试"
      @retry="load()"
    />
    <StateView v-else-if="showConfigInitialLoading" variant="loading" title="正在读取容器内站点配置…" />
    <div v-else class="sp-layout">
      <aside class="sp-nav" aria-label="网站设置导航">
        <button v-for="item in tabs" :key="item.id" type="button" :class="{ active: tab === item.id }" @click="switchTab(item.id)">
          <b>{{ item.label }}</b><small>{{ item.hint }}</small>
        </button>
      </aside>

      <main class="sp-main">
        <div class="sp-panel-head">
          <div><h3>{{ currentTab?.label }}</h3><p>{{ currentTab?.hint }}</p></div>
          <span v-if="dirty" class="state-pill warn">有未保存修改</span>
        </div>

        <section v-show="tab === 'basic'" class="sp-panel">
          <label class="form-field"><span>主域名与其他域名</span><input v-model="domains" placeholder="app.example.com, www.example.com" /></label>
          <div class="sp-grid">
            <label class="form-field"><span>HTTP 端口</span><input v-model.number="httpPort" inputmode="numeric" /></label>
            <label class="form-field"><span>HTTPS 端口</span><input v-model.number="httpsPort" inputmode="numeric" /></label>
            <label class="form-field checkbox-field"><input v-model="ipv6" type="checkbox" /><span>监听 IPv6</span></label>
          </div>
          <p class="help-text">域名和端口修改会写入当前 server 块；保存时由 OpenResty 执行语法检查，失败自动回滚。</p>
          <div class="modal-actions"><button class="btn primary" @click="applyBasic">应用域名/目录/默认文档</button><button class="btn" @click="applyPorts">应用监听端口</button></div>
        </section>

        <section v-show="tab === 'directory'" class="sp-panel">
          <label class="form-field"><span>网站根目录 root</span><input v-model="root" placeholder="/www/sites/app.example.com" /></label>
          <p class="help-text">静态网站、前端构建产物或 PHP 运行目录通常使用绝对路径；反向代理站点可留空。</p>
          <div class="modal-actions"><button class="btn primary" @click="applyBasic">应用目录</button></div>
        </section>

        <section v-show="tab === 'index'" class="sp-panel">
          <label class="form-field"><span>默认文档顺序</span><input v-model="indexDoc" placeholder="index.html index.htm index.php" /></label>
          <p class="help-text">多个默认文档用空格分隔；留空可移除显式 index 指令并使用 Nginx 默认值。</p>
          <div class="modal-actions"><button class="btn primary" @click="applyBasic">应用默认文档</button></div>
        </section>

        <section v-show="tab === 'rate'" class="sp-panel">
          <label class="form-field checkbox-field"><input v-model="rate.enabled" type="checkbox" /><span>启用流量限制</span></label>
          <div class="sp-grid">
            <label class="form-field"><span>限流区域名</span><input v-model="rate.zone" /></label>
            <label class="form-field"><span>请求速率</span><input v-model="rate.rate" placeholder="10r/s" /></label>
            <label class="form-field"><span>突发请求</span><input v-model="rate.burst" inputmode="numeric" /></label>
            <label class="form-field"><span>并发连接</span><input v-model="rate.conn" inputmode="numeric" /></label>
          </div>
          <p class="help-text">片段写入 http 上下文，包含 limit_req_zone、limit_req 与 limit_conn；保存后执行语法检查。</p>
          <div class="modal-actions"><button class="btn primary" @click="applyRate">{{ rate.enabled ? '生成并加入配置' : '移除限制片段' }}</button></div>
        </section>

        <section v-show="tab === 'proxy'" class="sp-panel">
          <label class="form-field checkbox-field"><input v-model="proxyForm.enabled" type="checkbox" /><span>启用代理位置片段</span></label>
          <div class="sp-grid">
            <label class="form-field"><span>代理路径</span><input v-model="proxyForm.path" placeholder="/fnbox-proxy/" /></label>
            <label class="form-field"><span>代理目标</span><input v-model="proxyForm.target" placeholder="http://127.0.0.1:8096" /></label>
          </div>
          <label class="form-field checkbox-field"><input v-model="proxyForm.websocket" type="checkbox" /><span>转发 WebSocket Upgrade 头</span></label>
          <p class="help-text">为避免与现有 location / 冲突，默认使用独立路径；如需代理根路径，请先在配置文件中调整旧 location。</p>
          <div class="modal-actions"><button class="btn primary" @click="applyProxy">{{ proxyForm.enabled ? '生成并加入配置' : '移除代理片段' }}</button></div>
        </section>

        <section v-show="tab === 'loadbalance'" class="sp-panel">
          <label class="form-field checkbox-field"><input v-model="loadBalance.enabled" type="checkbox" /><span>启用负载均衡</span></label>
          <div class="sp-grid">
            <label class="form-field"><span>upstream 名称</span><input v-model="loadBalance.name" placeholder="fnbox_lb" /></label>
            <label class="form-field"><span>调度策略</span>
              <select v-model="loadBalance.strategy">
                <option value="round-robin">轮询 round-robin</option>
                <option value="least_conn">最少连接 least_conn</option>
                <option value="ip_hash">IP Hash</option>
              </select>
            </label>
          </div>
          <label class="form-field"><span>后端地址（每行一个 host:port）</span><textarea v-model="loadBalance.servers" rows="5" class="sp-code" placeholder="127.0.0.1:8081\n127.0.0.1:8082"></textarea></label>
          <label class="form-field checkbox-field"><input v-model="loadBalance.proxyRoot" type="checkbox" /><span>同时生成根路径 location / 代理到该 upstream</span></label>
          <p class="help-text">upstream 写入 http 上下文，根路径代理写入当前 server；保存时由 OpenResty 执行语法检查。</p>
          <div class="modal-actions"><button class="btn primary" @click="applyLoadBalance">{{ loadBalance.enabled ? '生成并加入配置' : '移除负载均衡片段' }}</button></div>
        </section>

        <section v-show="tab === 'access'" class="sp-panel">
          <StateView
            v-if="showAccessForbidden"
            variant="forbidden"
            title="无权读取访问控制"
            message="当前账号缺少站点访问控制读取权限，请联系管理员授权后重试。"
          >
            <template #actions>
              <button class="btn primary" type="button" @click="loadAccess()">重新加载</button>
            </template>
          </StateView>
          <StateView
            v-else-if="showAccessInitialError"
            variant="error"
            title="访问控制读取失败"
            :message="accessError"
            retry-label="重试"
            @retry="loadAccess()"
          />
          <StateView v-else-if="showAccessInitialLoading" variant="loading" title="正在读取访问控制…" />
          <StateView v-else-if="!accessStatus" variant="empty" title="暂无访问控制状态" message="切换到该页签后将读取当前 Basic Auth 配置。" />
          <template v-else>
            <div class="access-status">
              <span class="state-pill" :class="accessStatus.enabled ? 'ok' : 'warn'">{{ accessStatus.enabled ? '已启用' : '未启用' }}</span>
              <span v-if="accessStatus.users.length" class="muted">已有用户：{{ accessStatus.users.join('、') }}</span>
            </div>
            <label class="form-field"><span>用户名</span><input v-model="accessUsername" autocomplete="off" /></label>
            <label class="form-field"><span>新密码</span><SecretInput v-model="accessPassword" placeholder="设置 1-128 位密码" /></label>
            <div class="modal-actions">
              <button v-if="accessStatus.enabled" class="btn danger" :disabled="accessSaving" @click="clearAccess">关闭访问控制</button>
              <button class="btn primary" :disabled="accessSaving" @click="saveAccess">{{ accessSaving ? '保存中…' : '保存并生效' }}</button>
            </div>
          </template>
        </section>

        <section v-show="tab === 'cors'" class="sp-panel">
          <label class="form-field checkbox-field"><input v-model="cors.enabled" type="checkbox" /><span>启用 CORS 跨域响应头</span></label>
          <div class="sp-grid">
            <label class="form-field"><span>允许来源 Origin</span><input v-model="cors.origin" placeholder="* 或 https://app.example.com" /></label>
            <label class="form-field"><span>允许方法</span><input v-model="cors.methods" placeholder="GET, POST, PUT, DELETE, OPTIONS" /></label>
          </div>
          <p class="help-text">片段会写入当前 server 块；带凭据的跨域请求不应使用 *，请填写明确来源。</p>
          <div class="modal-actions"><button class="btn primary" @click="applyCors">{{ cors.enabled ? '生成并加入配置' : '移除 CORS 片段' }}</button></div>
        </section>

        <section v-show="tab === 'https'" class="sp-panel">
          <StateView
            v-if="showCertForbidden"
            variant="forbidden"
            title="无权读取证书库"
            message="当前账号缺少证书读取权限，请联系管理员授权后重试。"
          >
            <template #actions>
              <button class="btn primary" type="button" @click="loadCerts()">重新加载</button>
            </template>
          </StateView>
          <StateView
            v-else-if="showCertInitialError"
            variant="error"
            title="证书库读取失败"
            :message="certError"
            retry-label="重试"
            @retry="loadCerts()"
          />
          <StateView v-else-if="showCertInitialLoading" variant="loading" title="正在读取证书库…" />
          <template v-else>
            <div class="https-current">
              <div><span class="muted">当前证书路径</span><b>{{ summary.keyValues.find((item) => item.label === '证书')?.value || '未配置' }}</b></div>
              <span class="state-pill" :class="summary.features.find((item) => item.label === 'HTTPS / SSL')?.enabled ? 'ok' : 'warn'">
                {{ summary.features.find((item) => item.label === 'HTTPS / SSL')?.enabled ? 'HTTPS 已配置' : 'HTTP 站点' }}
              </span>
            </div>
            <p v-if="certError && certs.length" class="inline-error" role="alert">{{ certError }}</p>
            <label class="form-field"><span>从证书库选择并替换</span>
              <select v-model="certDomain">
                <option value="" disabled>{{ certs.length ? '请选择证书' : '证书库为空' }}</option>
                <option v-for="cert in certs" :key="cert.domain" :value="cert.domain">{{ cert.domain }} · {{ cert.source }} · 到期 {{ cert.expiresAt ? new Date(cert.expiresAt).toLocaleDateString('zh-CN') : '—' }}</option>
              </select>
            </label>
            <p class="help-text">应用证书会替换 ssl_certificate / ssl_certificate_key 并 reload。HTTP 跳转、HSTS、协议版本和加密算法可在“配置文件”中按站点需要补充。</p>
            <div class="modal-actions">
              <button class="btn" type="button" :disabled="certLoading" @click="loadCerts()">{{ certLoading ? '读取中…' : '刷新证书' }}</button>
              <button class="btn" @click="emit('close')">关闭</button>
              <button class="btn primary" :disabled="certApplying || !certDomain" @click="applyCert">{{ certApplying ? '应用中…' : '应用到本站' }}</button>
            </div>
          </template>
        </section>

        <section v-show="tab === 'realip'" class="sp-panel">
          <label class="form-field checkbox-field"><input v-model="realIp.enabled" type="checkbox" /><span>启用真实 IP 还原</span></label>
          <div class="sp-grid">
            <label class="form-field"><span>可信代理 CIDR</span><input v-model="realIp.cidr" placeholder="127.0.0.1 或 10.0.0.0/8" /></label>
            <label class="form-field"><span>真实 IP 请求头</span><input v-model="realIp.header" placeholder="X-Forwarded-For" /></label>
          </div>
          <p class="help-text">仅在请求确实经过可信代理或 CDN 时启用；错误信任外部来源会导致访问 IP 被伪造。</p>
          <div class="modal-actions"><button class="btn primary" @click="applyRealIp">{{ realIp.enabled ? '生成并加入配置' : '移除真实 IP 片段' }}</button></div>
        </section>

        <section v-show="tab === 'rewrite'" class="sp-panel">
          <label class="form-field"><span>常用伪静态模板</span>
            <select v-model="rewritePreset">
              <option v-for="preset in REWRITE_PRESETS" :key="preset.id" :value="preset.id">{{ preset.label }}</option>
              <option value="custom">自定义规则</option>
            </select>
          </label>
          <label v-if="rewritePreset === 'custom'" class="form-field"><span>自定义 rewrite / try_files</span><textarea v-model="rewriteCustom" rows="6" class="sp-code"></textarea></label>
          <p class="help-text">规则以受管注释块写入 server 上下文；保存时由 OpenResty 校验，失败自动回滚。</p>
          <div class="modal-actions"><button class="btn primary" @click="applyRewrite">生成并加入配置</button></div>
        </section>

        <section v-show="tab === 'referer'" class="sp-panel">
          <label class="form-field checkbox-field"><input v-model="referer.enabled" type="checkbox" /><span>启用防盗链</span></label>
          <label class="form-field"><span>允许的 Referer 域名</span><input v-model="referer.domains" placeholder="example.com, www.example.com" /></label>
          <label class="form-field checkbox-field"><input v-model="referer.allowEmpty" type="checkbox" /><span>允许空 Referer（直接访问）</span></label>
          <div class="modal-actions"><button class="btn primary" @click="applyReferer">{{ referer.enabled ? '生成并加入配置' : '移除防盗链片段' }}</button></div>
        </section>

        <section v-show="tab === 'redirect'" class="sp-panel">
          <label class="form-field checkbox-field"><input v-model="redirectForm.enabled" type="checkbox" /><span>启用重定向</span></label>
          <div class="sp-grid">
            <label class="form-field"><span>匹配路径</span><input v-model="redirectForm.path" placeholder="/old" /></label>
            <label class="form-field"><span>目标地址</span><input v-model="redirectForm.target" placeholder="/new 或 https://example.com" /></label>
            <label class="form-field"><span>状态码</span><select v-model="redirectForm.code"><option value="301">301 永久</option><option value="302">302 临时</option></select></label>
          </div>
          <div class="modal-actions"><button class="btn primary" @click="applyRedirect">{{ redirectForm.enabled ? '生成并加入配置' : '移除重定向片段' }}</button></div>
        </section>

        <section v-show="tab === 'php'" class="sp-panel">
          <StateView
            v-if="showRuntimeForbidden"
            variant="forbidden"
            title="无权读取运行环境"
            message="当前账号缺少运行环境读取权限，请联系管理员授权后重试。"
          >
            <template #actions>
              <button class="btn primary" type="button" @click="loadRuntimes()">重新加载</button>
            </template>
          </StateView>
          <StateView
            v-else-if="showRuntimeInitialError"
            variant="error"
            title="运行环境读取失败"
            :message="runtimeError"
            retry-label="重试"
            @retry="loadRuntimes()"
          />
          <StateView v-else-if="showRuntimeInitialLoading" variant="loading" title="正在读取 PHP 运行环境…" />
          <template v-else>
            <label class="form-field checkbox-field"><input v-model="phpForm.enabled" type="checkbox" /><span>启用 PHP FastCGI 解析</span></label>
            <div class="sp-grid">
              <label class="form-field"><span>PHP 运行环境</span>
                <select :value="phpForm.runtimeName" @change="selectPhpRuntime(($event.target as HTMLSelectElement).value)">
                  <option value="" disabled>{{ phpRuntimes.length ? '选择 PHP 运行容器' : '暂无运行环境，可先在运行环境页创建' }}</option>
                  <option v-for="runtime in phpRuntimes.filter((item) => item.kind === 'PHP')" :key="runtime.id" :value="runtime.name">{{ runtime.name }} · {{ runtime.image }} · {{ runtime.state || runtime.status }}</option>
                </select>
              </label>
              <label class="form-field"><span>FastCGI 端口</span><input v-model="phpForm.port" inputmode="numeric" placeholder="9000" /></label>
            </div>
            <label class="form-field"><span>PHP 运行目录（可选）</span><input v-model="phpForm.root" placeholder="/www/sites/app.example.com" /></label>
            <p class="help-text">生成 location ~ \.php$ 与 fastcgi_pass；请确保 OpenResty 与 PHP-FPM 容器网络可达，保存前会执行 nginx -t。</p>
            <div class="modal-actions">
              <button class="btn" type="button" :disabled="runtimeLoading" @click="loadRuntimes()">{{ runtimeLoading ? '读取中…' : '刷新运行环境' }}</button>
              <button class="btn primary" @click="applyPhp">{{ phpForm.enabled ? '生成并加入配置' : '移除 PHP 片段' }}</button>
            </div>
          </template>
        </section>

        <section v-show="tab === 'other'" class="sp-panel">
          <div class="sp-grid">
            <label class="form-field"><span>分组</span><input v-model="group" placeholder="例如 媒体、办公" /></label>
            <label class="form-field"><span>备注</span><input v-model="note" placeholder="用途、负责人或注意事项" /></label>
          </div>
          <p class="help-text">CORS 与真实 IP 已拆到独立设置页；分组和备注保存在 fnbox 站点元数据中，不直接改写 Nginx 配置。</p>
          <div class="modal-actions"><button class="btn primary" :disabled="saving" @click="saveMeta">保存分组备注</button></div>
        </section>

        <section v-show="tab === 'file'" class="sp-panel">
          <label class="check-field"><input type="checkbox" v-model="enabled" /> 保存为启用配置（取消勾选则保存为 .conf.disabled）</label>
          <textarea v-model="content" class="sp-editor" spellcheck="false"></textarea>
          <p class="help-text">保存时后端先执行 nginx/openresty -t，失败自动回滚；成功后自动 reload。</p>
        </section>

        <section v-show="tab === 'logs'" class="sp-panel">
          <div class="logs-toolbar">
            <div class="segmented" role="tablist" aria-label="日志类型">
              <button type="button" :class="{ active: logFilter === 'all' }" @click="logFilter = 'all'">全部 {{ logCounts.all }}</button>
              <button type="button" :class="{ active: logFilter === 'access' }" @click="logFilter = 'access'">访问 {{ logCounts.access }}</button>
              <button type="button" :class="{ active: logFilter === 'error' }" @click="logFilter = 'error'">错误 {{ logCounts.error }}</button>
            </div>
            <div class="logs-tools">
              <label class="form-field checkbox-field"><input v-model="logRecordingEnabled" type="checkbox" @change="applyLogSwitch" /><span>记录日志</span></label>
              <select v-model.number="logTail" @change="loadLogs()" aria-label="日志行数">
                <option :value="100">最近 100 行</option>
                <option :value="300">最近 300 行</option>
                <option :value="1000">最近 1000 行</option>
                <option :value="2000">最近 2000 行</option>
              </select>
              <label class="form-field checkbox-field"><input v-model="logAuto" type="checkbox" /><span>实时追踪（10 秒轮询）</span></label>
              <button class="btn" :disabled="logsLoading" @click="loadLogs()">{{ logsLoading ? '读取中…' : '刷新' }}</button>
            </div>
          </div>
          <StateView
            v-if="showLogsForbidden"
            variant="forbidden"
            title="无权读取站点日志"
            message="当前账号缺少站点日志读取权限，请联系管理员授权后重试。"
          >
            <template #actions>
              <button class="btn primary" type="button" @click="loadLogs()">重新加载</button>
            </template>
          </StateView>
          <StateView
            v-else-if="showLogsInitialError"
            variant="error"
            title="站点日志读取失败"
            :message="logsError"
            retry-label="重试"
            @retry="loadLogs()"
          />
          <StateView v-else-if="showLogsInitialLoading" variant="loading" title="正在读取站点日志…" />
          <StateView v-else-if="!siteLogs" variant="empty" title="暂无站点日志" message="切换到日志页签后将读取当前站点的 access/error 日志。" />
          <template v-else>
            <div class="logs-meta">
              <span class="muted">生成时间：{{ siteLogs.generatedAt ? new Date(siteLogs.generatedAt).toLocaleString('zh-CN', { hour12: false }) : '—' }}</span>
              <span class="muted">当前显示 {{ visibleLogs.length }} 个日志文件；清空操作会截断容器内文件且不可恢复。</span>
            </div>
            <StateView v-if="!visibleLogs.length" variant="empty" title="当前筛选下没有可读取的日志文件" message="可切换日志类型、增加行数或点击刷新后重试。" />
            <section v-if="visibleLogs.length" v-for="log in visibleLogs" :key="log.path" class="sp-log-block">
              <header>
                <div class="log-title"><b>{{ log.kind === 'access' ? '访问日志' : log.kind === 'error' ? '错误日志' : '日志' }}</b><span>{{ log.path }} · {{ log.bytes }} bytes</span></div>
                <div class="log-actions">
                  <button class="btn mini" @click="copyLog(log)">{{ copiedLogPath === log.path ? '已复制' : '复制' }}</button>
                  <button class="btn mini" @click="downloadLog(log)">下载</button>
                  <button class="btn mini danger" :disabled="clearingLogPath === log.path" @click="clearLog(log)">{{ clearingLogPath === log.path ? '清空中…' : '清空' }}</button>
                </div>
              </header>
              <pre>{{ log.content || '（空文件）' }}</pre>
            </section>
          </template>
        </section>

        <section v-show="tab === 'backups'" class="sp-panel">
          <div class="backup-toolbar">
            <span class="muted">备份保存在 fnbox 数据目录，恢复前覆盖当前配置并执行语法检查。</span>
            <div class="backup-toolbar-actions">
              <button class="btn ghost" type="button" :disabled="backupLoading" @click="loadBackups()">刷新</button>
              <button class="btn primary" :disabled="backupSaving" @click="backupNow">立即备份</button>
            </div>
          </div>
          <StateView
            v-if="showBackupForbidden"
            variant="forbidden"
            title="无权读取站点备份"
            message="当前账号缺少站点备份读取权限，请联系管理员授权后重试。"
          >
            <template #actions>
              <button class="btn primary" type="button" @click="loadBackups()">重新加载</button>
            </template>
          </StateView>
          <StateView
            v-else-if="showBackupInitialError"
            variant="error"
            title="备份列表读取失败"
            :message="backupError"
            retry-label="重试"
            @retry="loadBackups()"
          />
          <StateView v-else-if="showBackupInitialLoading" variant="loading" title="正在读取备份列表…" />
          <StateView v-else-if="!backupRows.length" variant="empty" title="还没有该站点的配置备份" message="点击“立即备份”可保存当前站点配置快照。" />
          <div v-else class="backup-list">
            <article v-for="item in backupRows" :key="item.id" class="backup-item">
              <div><b>{{ item.backup }}</b><small>{{ new Date(item.createdAt).toLocaleString('zh-CN', { hour12: false }) }} · {{ item.bytes }} bytes</small></div>
              <button class="btn mini primary" :disabled="backupSaving" @click="restoreBackup(item)">恢复</button>
            </article>
          </div>
        </section>

        <div v-if="tab !== 'access' && tab !== 'https' && tab !== 'backups'" class="sp-footer">
          <div class="sp-footer-status">
            <span class="muted">{{ dirty ? '配置已修改，尚未保存' : '配置与容器内一致' }}</span>
            <p v-if="saveError" class="inline-error" role="alert">{{ saveError }}</p>
          </div>
          <div class="modal-actions">
            <button class="btn ghost" @click="emit('close')">关闭</button>
            <button class="btn primary" :disabled="!dirty || saving" @click="saveConfig">{{ saving ? '保存中…' : '保存并重载' }}</button>
          </div>
        </div>
      </main>
    </div>
  </Modal>
</template>

<style scoped>
.sp-loading { padding: 24px; }
.sp-layout { display: grid; grid-template-columns: 230px minmax(0, 1fr); gap: 14px; align-items: start; }
.sp-nav { display: grid; gap: 6px; position: sticky; top: 0; }
.sp-nav button { display: grid; gap: 3px; text-align: left; border: 1px solid var(--line); background: var(--panel-soft); color: var(--text); border-radius: 12px; padding: 10px 12px; cursor: pointer; }
.sp-nav button b { font-size: 13px; }
.sp-nav button small { color: var(--muted); font-size: 11px; line-height: 1.45; }
.sp-nav button.active { border-color: var(--accent); background: var(--accent-soft); box-shadow: 0 8px 22px color-mix(in srgb, var(--accent) 16%, transparent); }
.sp-main { min-width: 0; display: grid; gap: 14px; }
.sp-panel-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.sp-panel-head h3 { margin: 0 0 4px; font-size: 17px; }
.sp-panel-head p { margin: 0; color: var(--muted); font-size: 12px; }
.sp-panel { display: grid; gap: 12px; }
.sp-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.sp-grid .span-2 { grid-column: span 2; }
.sp-code, .sp-editor { width: 100%; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); color: var(--text); padding: 12px; font: 12px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.sp-code { min-height: 150px; }
.sp-editor { min-height: 430px; resize: vertical; }
.sp-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-top: 10px; border-top: 1px solid var(--line); }
.sp-footer-status { display: grid; gap: 5px; min-width: 0; }
.inline-error { margin: 0; color: var(--bad); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.sp-log-block { border: 1px solid var(--line); border-radius: 12px; overflow: hidden; background: var(--panel-soft); }
.sp-log-block header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--panel); }
.sp-log-block header b { font-size: 13px; }
.sp-log-block header span { color: var(--muted); font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sp-log-block pre { margin: 0; padding: 12px; max-height: 260px; overflow: auto; color: #dbeafe; background: #0b1220; font: 11px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; word-break: break-word; }
.logs-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.logs-tools { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.logs-tools select { width: auto; min-width: 132px; }
.logs-meta { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.segmented { display: inline-flex; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; background: var(--panel); }
.segmented button { border: 0; background: transparent; padding: 7px 12px; color: var(--muted); cursor: pointer; font-size: 12px; }
.segmented button.active { background: var(--primary-soft); color: var(--primary); font-weight: 700; }
.sp-log-block header { flex-wrap: wrap; }
.log-title { display: grid; gap: 3px; min-width: 0; }
.log-title span { color: var(--muted); font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.log-actions { display: flex; gap: 6px; flex-shrink: 0; }
.https-current { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 14px; border: 1px solid var(--line); border-radius: 14px; background: var(--panel-soft); }
.https-current div { display: grid; gap: 5px; min-width: 0; }
.https-current b { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.backup-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; }
.backup-toolbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.backup-list { display: grid; gap: 10px; max-height: 420px; overflow: auto; }
.backup-item { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 13px; background: var(--panel-soft); }
.backup-item div { display: grid; gap: 5px; min-width: 0; }
.backup-item b { font-size: 13px; word-break: break-all; }
.backup-item small { color: var(--muted); font-size: 11px; }
@media (max-width: 900px) {
  .sp-layout { grid-template-columns: 1fr; }
  .sp-nav { position: static; grid-auto-flow: column; overflow-x: auto; padding-bottom: 4px; }
  .sp-nav button { min-width: 150px; }
  .sp-grid { grid-template-columns: 1fr; }
  .sp-grid .span-2 { grid-column: span 1; }
}
</style>
