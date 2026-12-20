<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../../components/Modal.vue';
import StateView from '../../components/StateView.vue';
import { ApiError } from '../../api/client';
import { useUiStore } from '../../stores/ui';
import { useAsyncState } from '../../composables/useAsyncState';
import { useAutoRefresh } from '../../composables/useAutoRefresh';
import {
  createRuntime,
  deleteSiteTemplate,
  fetchRuntimes,
  fetchSiteTemplates,
  runRuntimeAction,
  saveSiteTemplate,
  type RuntimeInfo,
  type SiteTemplate
} from '../../api/sites';

const props = defineProps<{
  initialSubtab?: 'templates' | 'runtimes';
}>();

const emit = defineEmits<{
  (event: 'apply-template', config: string): void;
}>();

const ui = useUiStore();
const subtab = ref<'templates' | 'runtimes'>(props.initialSubtab ?? 'templates');
type ExtrasSnapshot = { templates: SiteTemplate[]; runtimes: RuntimeInfo[] };
const extrasState = useAsyncState<ExtrasSnapshot>(null);
const { data, loading, error, run } = extrasState;
const templates = computed<SiteTemplate[]>(() => data.value?.templates ?? []);
const runtimes = computed<RuntimeInfo[]>(() => data.value?.runtimes ?? []);
const forbidden = ref(false);
const showInitialLoading = computed(() => loading.value && !data.value);
const showInitialError = computed(() => Boolean(error.value) && !data.value && !forbidden.value);
const showForbidden = computed(() => forbidden.value && !data.value);
const showTemplatesEmpty = computed(() => Boolean(data.value) && !loading.value && !error.value && !forbidden.value && templates.value.length === 0);
const showRuntimesEmpty = computed(() => Boolean(data.value) && !loading.value && !error.value && !forbidden.value && runtimes.value.length === 0);
const busyKey = ref('');

const templateOpen = ref(false);
const templateSaving = ref(false);
const editingTemplateId = ref('');
const templateName = ref('');
const templateType = ref('反向代理');
const templateSummary = ref('');
const templateConfig = ref('');
const templateVars = ref('');

const runtimeOpen = ref(false);
const runtimeSaving = ref(false);
const runtimeKind = ref('PHP');
const runtimeName = ref('');
const runtimeImage = ref('');
const runtimePort = ref('');
const runtimeContainerPort = ref('');
const runtimeEnv = ref('');
const runtimeCommand = ref('');
const runtimeMemory = ref('');
const runtimeCpus = ref('');

const logsOpen = ref(false);
const logsLoading = ref(false);
const logsTitle = ref('');
const logsContent = ref('');

const extOpen = ref(false);
const extSaving = ref(false);
const extRow = ref<RuntimeInfo | null>(null);
const extName = ref('');
const extSource = ref<'builtin' | 'pecl'>('builtin');

const menuOpen = ref(false);
const menuRow = ref<RuntimeInfo | null>(null);

const runtimeKinds = ['PHP', 'Java', 'Node.js', 'Go', 'Python', '.NET'];

async function load(silent = false): Promise<void> {
  forbidden.value = false;
  await run(async (signal) => {
    try {
      const [templateRows, runtimeRows] = await Promise.all([
        fetchSiteTemplates(signal),
        fetchRuntimes(signal)
      ]);
      return { templates: templateRows, runtimes: runtimeRows };
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 403) forbidden.value = true;
      throw caught;
    }
  }, { resetDataOnRun: !silent, throwOnError: false });
}

function switchSubtab(next: 'templates' | 'runtimes'): void {
  subtab.value = next;
}

function openCreateTemplate(): void {
  editingTemplateId.value = '';
  templateName.value = '';
  templateType.value = '反向代理';
  templateSummary.value = '';
  templateConfig.value = '';
  templateVars.value = '';
  templateOpen.value = true;
}

function openEditTemplate(template: SiteTemplate): void {
  editingTemplateId.value = template.id;
  templateName.value = template.name;
  templateType.value = template.type;
  templateSummary.value = template.summary;
  templateConfig.value = template.config;
  templateVars.value = template.vars?.length ? JSON.stringify(template.vars, null, 2) : '';
  templateOpen.value = true;
}

async function saveTemplate(): Promise<void> {
  if (!templateName.value.trim()) {
    ui.toast('请填写模板名称', 'bad');
    return;
  }
  if (templateConfig.value.trim().length < 10) {
    ui.toast('模板配置内容过短', 'bad');
    return;
  }
  let vars: unknown;
  if (templateVars.value.trim()) {
    try {
      vars = JSON.parse(templateVars.value);
    } catch {
      ui.toast('变量定义不是合法 JSON', 'bad');
      return;
    }
  }
  const isUpdate = !!editingTemplateId.value;
  const confirmResult = await ui.confirmAction({
    title: isUpdate ? `确认保存模板「${templateName.value.trim()}」的修改？` : `确认创建模板「${templateName.value.trim()}」？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `模板名称：${templateName.value.trim()}`,
      `模板类型：${templateType.value}`,
      isUpdate ? '将覆盖现有自定义模板内容；已经基于该模板创建的站点配置不会被自动修改。' : '将把模板保存到 FnBox 本地模板库，供新建站点时带入配置。',
      '保存动作会写入审计。'
    ],
    confirmLabel: isUpdate ? '保存修改' : '创建模板'
  });
  if (!confirmResult) return;
  templateSaving.value = true;
  try {
    await saveSiteTemplate({
      id: editingTemplateId.value || undefined,
      name: templateName.value.trim(),
      type: templateType.value,
      summary: templateSummary.value.trim(),
      config: templateConfig.value,
      vars
    }, 'APPLY');
    ui.toast('模板已保存', 'ok');
    templateOpen.value = false;
    await load();
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '模板保存失败', 'bad');
  } finally {
    templateSaving.value = false;
  }
}

async function removeTemplate(template: SiteTemplate): Promise<void> {
  const ok = await ui.confirmAction({
    title: `确认删除模板「${template.name}」？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `模板名称：${template.name}`,
      `模板 ID：${template.id}`,
      '删除后模板不可恢复；已经基于该模板创建的站点配置不受影响。',
      '删除动作会写入审计。'
    ],
    confirmLabel: '确认删除'
  });
  if (!ok) return;
  busyKey.value = `template-delete:${template.id}`;
  try {
    await deleteSiteTemplate(template.id, 'APPLY');
    ui.toast('模板已删除', 'ok');
    await load();
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '模板删除失败', 'bad');
  } finally {
    busyKey.value = '';
  }
}

function applyTemplate(template: SiteTemplate): void {
  emit('apply-template', template.config);
  ui.toast('模板配置已带入新建站点', 'ok');
}

function openCreateRuntime(): void {
  runtimeKind.value = 'PHP';
  runtimeName.value = '';
  runtimeImage.value = '';
  runtimePort.value = '';
  runtimeContainerPort.value = '';
  runtimeEnv.value = '';
  runtimeCommand.value = '';
  runtimeMemory.value = '';
  runtimeCpus.value = '';
  runtimeOpen.value = true;
}

async function submitCreateRuntime(): Promise<void> {
  if (!runtimeKind.value) {
    ui.toast('请选择运行环境类型', 'bad');
    return;
  }
  const ok = await ui.confirmAction({
    title: `确认创建 ${runtimeKind.value} 运行环境？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `运行环境类型：${runtimeKind.value}`,
      `名称：${runtimeName.value.trim() || '自动生成'}`,
      `镜像：${runtimeImage.value.trim() || '使用官方默认镜像'}`,
      '镜像不存在时会自动拉取，容器将以 unless-stopped 策略启动；端口、环境变量和资源限制会写入容器配置。',
      '容器启动后可能影响站点运行环境，创建动作会写入审计。'
    ],
    confirmLabel: '创建并启动'
  });
  if (!ok) return;
  runtimeSaving.value = true;
  try {
    await createRuntime({
      kind: runtimeKind.value,
      name: runtimeName.value.trim(),
      image: runtimeImage.value.trim(),
      port: Number(runtimePort.value) || 0,
      containerPort: Number(runtimeContainerPort.value) || 0,
      env: runtimeEnv.value,
      command: runtimeCommand.value,
      memoryMb: Number(runtimeMemory.value) || 0,
      cpus: Number(runtimeCpus.value) || 0
    }, 'APPLY');
    ui.toast('运行环境已创建并启动', 'ok');
    runtimeOpen.value = false;
    await load();
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '运行环境创建失败', 'bad');
  } finally {
    runtimeSaving.value = false;
  }
}

async function runtimeAction(row: RuntimeInfo, action: 'start' | 'stop' | 'restart' | 'delete'): Promise<void> {
  if (busyKey.value) return;
  const label = action === 'start' ? '启动' : action === 'stop' ? '停止' : action === 'restart' ? '重启' : '删除';
  const impact = action === 'delete'
    ? ['会强制删除运行环境容器；容器内未挂载到站点目录的数据可能丢失。', '删除后该运行环境上的站点和服务将不可用，操作写入审计。']
    : action === 'start'
      ? ['将启动运行环境容器，站点和服务可能恢复访问。', '启动动作会写入审计。']
      : ['操作会影响该运行环境上的站点和服务，可能出现短暂中断。', '执行后会更新当前列表，操作写入审计。'];
  const ok = await ui.confirmAction({
    title: `确认${label}运行环境「${row.name}」？`,
    tone: action === 'delete' ? 'danger' : 'warn',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `运行环境：${row.name}`,
      `容器 ID：${row.id}`,
      ...impact
    ],
    confirmLabel: `确认${label}`
  });
  if (!ok) return;
  busyKey.value = `${action}:${row.id}`;
  try {
    await runRuntimeAction(action, row.id, { confirm: 'APPLY' });
    ui.toast(`运行环境${action === 'start' ? '已启动' : action === 'stop' ? '已停止' : action === 'restart' ? '已重启' : '已删除'}`, 'ok');
    await load();
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '运行环境操作失败', 'bad');
  } finally {
    busyKey.value = '';
  }
}

async function openLogs(row: RuntimeInfo): Promise<void> {
  logsTitle.value = `运行日志 · ${row.name}`;
  logsContent.value = '';
  logsOpen.value = true;
  logsLoading.value = true;
  try {
    const result = await runRuntimeAction('logs', row.id);
    logsContent.value = String(result.logs ?? result.output ?? '没有日志输出');
  } catch (error_) {
    logsContent.value = error_ instanceof Error ? error_.message : '日志读取失败';
  } finally {
    logsLoading.value = false;
  }
}

function openExt(row: RuntimeInfo): void {
  extRow.value = row;
  extName.value = '';
  extSource.value = 'builtin';
  extOpen.value = true;
}

async function saveExt(): Promise<void> {
  if (!extRow.value) return;
  const extension = extName.value.trim();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(extension)) {
    ui.toast('扩展名只能包含字母、数字、下划线和短横线', 'bad');
    return;
  }
  const ok = await ui.confirmAction({
    title: `确认安装 PHP 扩展「${extension}」？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `运行环境：${extRow.value.name}`,
      `扩展名称：${extension}`,
      extSource.value === 'pecl'
        ? '将通过 PECL 编译安装，可能需要数分钟；失败时会返回容器内日志末尾。'
        : '将使用 docker-php-ext-install 编译安装，可能需要数分钟。',
      '扩展安装会修改容器文件系统并写入审计。'
    ],
    confirmLabel: '确认安装'
  });
  if (!ok) return;
  extSaving.value = true;
  try {
    const result = await runRuntimeAction('ext', extRow.value.id, { extension, source: extSource.value, confirm: 'APPLY' });
    ui.toast(`扩展 ${String(result.extension ?? extension)} 已安装`, 'ok');
    extOpen.value = false;
    await load();
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '扩展安装失败', 'bad');
  } finally {
    extSaving.value = false;
  }
}

async function cleanCache(row: RuntimeInfo): Promise<void> {
  if (busyKey.value) return;
  const ok = await ui.confirmAction({
    title: `确认清理「${row.name}」构建缓存？`,
    tone: 'warn',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `运行环境：${row.name}`,
      '会删除容器内 /tmp 下的 pear、pecl、tgz 与 PHP 临时文件，不会删除站点数据。',
      '清理动作会写入审计。'
    ],
    confirmLabel: '确认清理'
  });
  if (!ok) return;
  busyKey.value = `cache:${row.id}`;
  try {
    const result = await runRuntimeAction('cache', row.id, { confirm: 'APPLY' });
    ui.toast(`已清理，释放约 ${Number(result.freedKb ?? 0)} KB`, 'ok');
  } catch (error_) {
    ui.toast(error_ instanceof Error ? error_.message : '缓存清理失败', 'bad');
  } finally {
    busyKey.value = '';
  }
}

function openMenu(row: RuntimeInfo): void {
  menuRow.value = row;
  menuOpen.value = true;
}

useAutoRefresh(() => load(true), 15_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="card extras-card">
    <div class="resource-toolbar extras-toolbar">
      <div class="resource-tabs">
        <button class="resource-tab" :class="{ active: subtab === 'templates' }" @click="switchSubtab('templates')">模板库（{{ templates.length }}）</button>
        <button class="resource-tab" :class="{ active: subtab === 'runtimes' }" @click="switchSubtab('runtimes')">运行环境（{{ runtimes.length }}）</button>
      </div>
      <div class="toolbar-spacer"></div>
      <button v-if="subtab === 'templates'" class="btn primary" @click="openCreateTemplate">新建模板</button>
      <button v-else class="btn primary" @click="openCreateRuntime">创建运行环境</button>
    </div>

    <StateView
      v-if="showForbidden"
      variant="forbidden"
      title="无权读取站点模板与运行环境"
      message="当前账号缺少站点管理读取权限，请联系管理员授权后重试。"
    >
      <template #actions>
        <button class="btn primary" type="button" @click="load()">重新加载</button>
      </template>
    </StateView>
    <StateView
      v-else-if="showInitialError"
      variant="error"
      title="模板与运行环境加载失败"
      :message="error"
      retry-label="重试"
      @retry="load()"
    />
    <StateView v-else-if="showInitialLoading" variant="loading" title="正在加载模板与运行环境…" />

    <template v-else-if="data">
      <div v-if="forbidden" class="error-inline">无权读取站点模板与运行环境，请联系管理员授权。</div>
      <div v-else-if="error" class="error-inline">{{ error }}<button class="btn mini" @click="load(true)">重试</button></div>

      <template v-if="subtab === 'templates'">
        <StateView
          v-if="showTemplatesEmpty"
          variant="empty"
          title="还没有站点模板"
          message="可新建反向代理、静态站点或运行环境模板，也可以先从内置模板开始。"
        />
        <template v-else>
      <div class="resource-table-scroll">
        <table class="resource-table">
          <thead>
            <tr>
              <th>模板</th>
              <th>类型</th>
              <th>说明</th>
              <th>变量 / 文件</th>
              <th>更新时间</th>
              <th class="actions-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="template in templates" :key="template.id">
              <td><div class="cell-main">{{ template.name }}</div><div class="cell-sub">{{ template.id }}</div></td>
              <td>{{ template.type }}</td>
              <td class="cell-sub">{{ template.summary || '—' }}</td>
              <td>{{ template.vars?.length ?? 0 }} 个变量 · {{ Object.keys(template.files ?? {}).length }} 个文件</td>
              <td class="mono">{{ template.updatedAt }}</td>
              <td>
                <div class="resource-row-actions">
                  <button class="btn mini primary" @click="applyTemplate(template)">套用</button>
                  <button class="btn mini" @click="openEditTemplate(template)">编辑</button>
                  <button class="btn mini danger" :disabled="template.id.startsWith('builtin-') || !!busyKey" @click="removeTemplate(template)">删除</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="resource-mobile-cards">
        <article v-for="template in templates" :key="template.id" class="resource-card">
          <div class="resource-card-top">
            <div><b>{{ template.name }}</b><small>{{ template.type }} · {{ template.id }}</small></div>
          </div>
          <div class="resource-card-meta">
            <span>{{ template.summary || '无说明' }}</span>
            <span>变量 {{ template.vars?.length ?? 0 }} · 文件 {{ Object.keys(template.files ?? {}).length }}</span>
            <span>{{ template.updatedAt }}</span>
          </div>
          <div class="resource-row-actions">
            <button class="btn mini primary" @click="applyTemplate(template)">套用</button>
            <button class="btn mini" @click="openEditTemplate(template)">编辑</button>
            <button class="btn mini danger" :disabled="template.id.startsWith('builtin-')" @click="removeTemplate(template)">删除</button>
          </div>
        </article>
      </div>
        </template>
      </template>

      <template v-else>
        <StateView
          v-if="showRuntimesEmpty"
          variant="empty"
          title="未发现运行环境容器"
          message="可创建 PHP、Java、Node.js、Go、Python 或 .NET 运行环境；镜像拉取和容器启动属于受控写操作。"
        />
        <template v-else>
      <div class="resource-table-scroll">
        <table class="resource-table">
          <thead>
            <tr>
              <th>运行环境</th>
              <th>镜像 / 版本</th>
              <th>状态</th>
              <th>端口</th>
              <th>目录 / 来源</th>
              <th class="actions-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in runtimes" :key="row.id">
              <td><div class="cell-main">{{ row.name }}</div><div class="cell-sub">{{ row.kind }}</div></td>
              <td><div class="mono">{{ row.image }}</div><div class="cell-sub">{{ row.version || '—' }}</div></td>
              <td><span class="state-pill" :class="row.state === 'running' ? 'ok' : 'warn'">{{ row.state || '—' }}</span></td>
              <td class="mono">{{ row.ports }}</td>
              <td><div class="cell-sub">{{ row.dir || '—' }}</div><div class="cell-sub">{{ row.source || '本地' }}</div></td>
              <td>
                <div class="resource-row-actions">
                  <button class="btn mini" @click="openLogs(row)">日志</button>
                  <button v-if="row.state === 'running'" class="btn mini" :disabled="!!busyKey" @click="runtimeAction(row, 'stop')">停止</button>
                  <button v-else class="btn mini primary" :disabled="!!busyKey" @click="runtimeAction(row, 'start')">启动</button>
                  <button v-if="row.state === 'running'" class="btn mini" :disabled="!!busyKey" @click="runtimeAction(row, 'restart')">重启</button>
                  <button class="btn mini" @click="openMenu(row)">更多</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="resource-mobile-cards">
        <article v-for="row in runtimes" :key="row.id" class="resource-card">
          <div class="resource-card-top">
            <div><b>{{ row.name }}</b><small>{{ row.kind }} · {{ row.image }}</small></div>
            <span class="state-pill" :class="row.state === 'running' ? 'ok' : 'warn'">{{ row.state || '—' }}</span>
          </div>
          <div class="resource-card-meta">
            <span>端口：{{ row.ports }}</span>
            <span>目录：{{ row.dir || '—' }}</span>
            <span>来源：{{ row.source || '本地' }} · {{ row.version || '未知版本' }}</span>
          </div>
          <div class="resource-row-actions">
            <button class="btn mini" @click="openLogs(row)">日志</button>
            <button v-if="row.state === 'running'" class="btn mini" @click="runtimeAction(row, 'stop')">停止</button>
            <button v-else class="btn mini primary" @click="runtimeAction(row, 'start')">启动</button>
            <button v-if="row.state === 'running'" class="btn mini" @click="runtimeAction(row, 'restart')">重启</button>
            <button class="btn mini" @click="openMenu(row)">更多</button>
          </div>
        </article>
      </div>
        </template>
      </template>
    </template>

    <Modal :open="templateOpen" :title="editingTemplateId ? '编辑站点模板' : '新建站点模板'" width="880px" @close="templateOpen = false">
      <div class="resource-modal-grid">
        <div class="form-grid">
          <label class="form-field"><span>模板名称</span><input v-model="templateName" placeholder="例如 我的反向代理模板" /></label>
          <label class="form-field"><span>模板类型</span>
            <select v-model="templateType">
              <option>反向代理</option>
              <option>静态</option>
              <option>运行环境</option>
              <option>TCP/UDP</option>
            </select>
          </label>
        </div>
        <label class="form-field"><span>说明</span><input v-model="templateSummary" placeholder="记录适用场景、端口或注意事项" /></label>
        <label class="form-field"><span>server 配置</span><textarea v-model="templateConfig" class="template-editor" spellcheck="false"></textarea></label>
        <label class="form-field"><span>变量定义（可选 JSON 数组）</span><textarea v-model="templateVars" class="vars-editor" spellcheck="false" placeholder='[{"name":"domain","label":"域名","type":"text","defaultValue":"example.com","options":[],"required":true}]'></textarea></label>
      </div>
      <div class="resource-modal-actions">
        <button class="btn ghost" @click="templateOpen = false">取消</button>
        <button class="btn primary" :disabled="templateSaving" @click="saveTemplate">{{ templateSaving ? '保存中…' : '保存模板' }}</button>
      </div>
    </Modal>

    <Modal :open="runtimeOpen" title="创建运行环境" width="760px" @close="runtimeOpen = false">
      <div class="resource-modal-grid">
        <div class="form-grid">
          <label class="form-field"><span>类型</span><select v-model="runtimeKind"><option v-for="kind in runtimeKinds" :key="kind">{{ kind }}</option></select></label>
          <label class="form-field"><span>名称（可选）</span><input v-model="runtimeName" placeholder="例如 web-php83" /></label>
          <label class="form-field"><span>镜像（可选）</span><input v-model="runtimeImage" placeholder="留空使用类型默认镜像" /></label>
          <label class="form-field"><span>宿主端口</span><input v-model="runtimePort" inputmode="numeric" placeholder="例如 9000" /></label>
          <label class="form-field"><span>容器端口</span><input v-model="runtimeContainerPort" inputmode="numeric" placeholder="例如 9000" /></label>
          <label class="form-field"><span>内存上限 MB</span><input v-model="runtimeMemory" inputmode="numeric" placeholder="例如 512" /></label>
          <label class="form-field"><span>CPU 核数</span><input v-model="runtimeCpus" inputmode="decimal" placeholder="例如 1" /></label>
        </div>
        <label class="form-field"><span>环境变量（每行 KEY=VALUE）</span><textarea v-model="runtimeEnv" rows="4" placeholder="PHP_INI_MEMORY_LIMIT=256M"></textarea></label>
        <label class="form-field"><span>启动命令（可选）</span><input v-model="runtimeCommand" placeholder="留空使用镜像默认命令" /></label>
      </div>
      <div class="resource-modal-actions">
        <button class="btn ghost" @click="runtimeOpen = false">取消</button>
        <button class="btn primary" :disabled="runtimeSaving" @click="submitCreateRuntime">{{ runtimeSaving ? '创建中…' : '创建并启动' }}</button>
      </div>
    </Modal>

    <Modal :open="logsOpen" :title="logsTitle" width="860px" @close="logsOpen = false">
      <div v-if="logsLoading" class="muted">正在读取容器日志…</div>
      <pre v-else class="logs-pre">{{ logsContent }}</pre>
      <div class="resource-modal-actions">
        <button class="btn primary" @click="logsOpen = false">关闭</button>
      </div>
    </Modal>

    <Modal :open="extOpen" :title="`PHP 扩展 · ${extRow?.name ?? ''}`" width="520px" @close="extOpen = false">
      <div class="resource-modal-grid">
        <label class="form-field"><span>扩展名</span><input v-model="extName" placeholder="例如 redis、swoole、mysqli" /></label>
        <label class="form-field"><span>安装来源</span>
          <select v-model="extSource">
            <option value="builtin">docker-php-ext-install（内置编译）</option>
            <option value="pecl">PECL（适合第三方扩展）</option>
          </select>
        </label>
        <p class="help-text">仅 PHP 运行环境支持扩展安装；编译可能需要数分钟，失败时会返回容器日志末尾。</p>
      </div>
      <div class="resource-modal-actions">
        <button class="btn ghost" @click="extOpen = false">取消</button>
        <button class="btn primary" :disabled="extSaving" @click="saveExt">{{ extSaving ? '安装中…' : '确认安装' }}</button>
      </div>
    </Modal>

    <Modal :open="menuOpen" :title="`更多操作 · ${menuRow?.name ?? ''}`" width="420px" @close="menuOpen = false">
      <div class="menu-list">
        <button class="btn" @click="menuRow && openExt(menuRow); menuOpen = false">安装 PHP 扩展</button>
        <button class="btn" @click="menuRow && cleanCache(menuRow); menuOpen = false">清理构建缓存</button>
        <button class="btn danger" @click="menuRow && runtimeAction(menuRow, 'delete'); menuOpen = false">删除运行环境</button>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.extras-card { padding: 0; overflow: hidden; }
.extras-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 14px 14px 0; }
.toolbar-spacer { margin-left: auto; }
.error-inline { margin: 12px 14px; color: var(--bad); background: var(--bad-soft); border: 1px solid color-mix(in srgb, var(--bad) 30%, var(--line)); border-radius: 10px; padding: 10px 12px; font-size: 13px; }
.extras-loading { padding: 22px 14px; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }

.form-field input, .form-field select, .form-field textarea { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 9px 11px; color: var(--text); font-weight: 400; }
.template-editor { width: 100%; min-height: 300px; resize: vertical; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); color: var(--text); padding: 12px; font: 12px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.vars-editor { width: 100%; min-height: 130px; resize: vertical; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); color: var(--text); padding: 12px; font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.logs-pre { max-height: 58vh; overflow: auto; margin: 0; padding: 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); color: var(--text); font: 12px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; word-break: break-word; }
.help-text { color: var(--muted); font-size: 12px; line-height: 1.6; margin: 0; }
.menu-list { display: grid; gap: 10px; }
.menu-list .btn { width: 100%; justify-content: flex-start; }
@media (max-width: 900px) { .form-grid { grid-template-columns: 1fr; } }
</style>
