<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../components/Modal.vue';
import StateView from '../components/StateView.vue';
import { useUiStore } from '../stores/ui';
import { useAutoRefresh } from '../composables/useAutoRefresh';
import {
  applyFilePlan,
  createFilePlan,
  downloadFileUrl,
  fetchFiles,
  fetchFileContent,
  fetchTrash,
  nativeFileAction,
  saveFileContent,
  uploadFile,
  type FileEntry,
  type FileFolder,
  type FileScope,
  type TrashEntry
} from '../api/files';

const ui = useUiStore();

const scope = ref<FileScope>('app');
const rootPath = ref('');
const currentPath = ref('');
const entries = ref<FileEntry[]>([]);
const folders = ref<FileFolder[]>([]);
const loading = ref(false);
const error = ref('');
const history = ref<string[]>([]);

const mkdirOpen = ref(false);
const mkdirName = ref('');
const mkdirSaving = ref(false);

const copyOpen = ref(false);
const copyRow = ref<FileEntry | null>(null);
const copyDest = ref('');
const copySaving = ref(false);

const moveOpen = ref(false);
const moveRow = ref<FileEntry | null>(null);
const moveDest = ref('');
const moveSaving = ref(false);

const view = ref<'browser' | 'trash'>('browser');
const trash = ref<TrashEntry[]>([]);
const trashLoading = ref(false);
const trashError = ref('');

const renameOpen = ref(false);
const renameRow = ref<FileEntry | null>(null);
const renameName = ref('');
const renameSaving = ref(false);

const uploadInput = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
const editorOpen = ref(false);
const editorPath = ref('');
const editorContent = ref('');
const editorLoading = ref(false);
const editorSaving = ref(false);

const crumbs = computed(() => currentPath.value.split('/').filter(Boolean));
const textExtensions = /\.(txt|md|log|conf|config|json|yaml|yml|xml|ini|env|sh|js|ts|vue|css|html|php|py|java|go|rs|sql|csv)$/i;

function isTextFile(entry: FileEntry): boolean {
  return entry.type === 'file' && textExtensions.test(entry.name);
}

function formatSize(size: number): string {
  if (!size) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = size;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function formatTime(value: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false });
}

function joinPath(parent: string, name: string): string {
  return `${parent.replace(/\/$/, '')}/${name}`;
}

async function loadRoots(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    const [app, granted] = await Promise.all([
      fetchFiles('app'),
      fetchFiles('granted').catch(() => null)
    ]);
    folders.value = granted?.folders ?? [];
    if (app.path) {
      scope.value = 'app';
      rootPath.value = app.path;
      currentPath.value = app.path;
      entries.value = app.entries ?? [];
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '文件目录加载失败';
  } finally {
    loading.value = false;
  }
}

async function load(path?: string, pushHistory = true, silent = false): Promise<void> {
  const target = path ?? currentPath.value;
  if (!target) {
    await loadRoots(silent);
    return;
  }
  if (pushHistory && currentPath.value && target !== currentPath.value) history.value.push(currentPath.value);
  if (!silent) loading.value = true;
  error.value = '';
  try {
    const result = await fetchFiles(scope.value, target);
    currentPath.value = result.path ?? target;
    entries.value = result.entries ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '目录读取失败';
  } finally {
    loading.value = false;
  }
}

function selectRoot(nextScope: FileScope, path: string): void {
  scope.value = nextScope;
  rootPath.value = path;
  history.value = [];
  void load(path, false);
}

function goUp(): void {
  if (!currentPath.value || currentPath.value === rootPath.value) return;
  const parent = currentPath.value.split('/').slice(0, -1).join('/') || '/';
  void load(parent, false);
}

function goCrumb(index: number): void {
  const parts = crumbs.value.slice(0, index + 1);
  void load(`/${parts.join('/')}`, false);
}

function openEntry(entry: FileEntry): void {
  if (entry.type === 'dir') void load(entry.path);
}

function openMkdir(): void {
  mkdirName.value = '';
  mkdirOpen.value = true;
}

async function submitMkdir(): Promise<void> {
  const name = mkdirName.value.trim();
  if (!name || name.includes('/') || name === '..') {
    ui.toast('请输入合法文件夹名称', 'bad');
    return;
  }
  const target = joinPath(currentPath.value, name);
  mkdirSaving.value = true;
  try {
    await nativeFileAction('files.mkdir', { path: target }, 'YES');
    ui.toast('文件夹已创建', 'ok');
    mkdirOpen.value = false;
    await load(currentPath.value, false);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '新建文件夹失败', 'bad');
  } finally {
    mkdirSaving.value = false;
  }
}

function openCopy(entry: FileEntry): void {
  copyRow.value = entry;
  copyDest.value = `${entry.path}.copy`;
  copyOpen.value = true;
}

async function submitCopy(): Promise<void> {
  if (!copyRow.value || !copyDest.value.trim()) return ui.toast('请填写目标路径', 'bad');
  copySaving.value = true;
  try {
    const plan = await createFilePlan('files.copy', copyRow.value.path, { dest: copyDest.value.trim() });
    const confirmed = await ui.confirmAction({
      title: `确认复制「${copyRow.value.name}」？`,
      detail: `目标路径：${copyDest.value.trim()}\n${plan.summary}\n${plan.impacts.join('\n')}\n回滚：${plan.rollback}`,
      tone: 'warn',
      impact: plan.impacts,
      requireConfirmWord: true,
      confirmWord: 'YES',
      confirmWordLabel: '确认词',
      confirmLabel: '确认复制'
    });
    if (!confirmed) return;
    await applyFilePlan(plan.id, plan.resourceVersion, 'YES');
    ui.toast('复制计划已执行', 'ok');
    copyOpen.value = false;
    await load(currentPath.value, false);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '复制失败', 'bad');
  } finally {
    copySaving.value = false;
  }
}

function openMove(entry: FileEntry): void {
  moveRow.value = entry;
  moveDest.value = `${entry.path}.moved`;
  moveOpen.value = true;
}

async function submitMove(): Promise<void> {
  if (!moveRow.value || !moveDest.value.trim()) return ui.toast('请填写目标路径', 'bad');
  if (moveDest.value.trim() === moveRow.value.path) return ui.toast('目标路径不能与源路径相同', 'bad');
  moveSaving.value = true;
  try {
    const plan = await createFilePlan('files.move', moveRow.value.path, { dest: moveDest.value.trim() });
    const confirmed = await ui.confirmAction({
      title: `确认移动「${moveRow.value.name}」？`,
      detail: `目标路径：${moveDest.value.trim()}\n${plan.summary}\n${plan.impacts.join('\n')}\n回滚：${plan.rollback}`,
      tone: 'warn',
      impact: plan.impacts,
      requireConfirmWord: true,
      confirmWord: 'YES',
      confirmWordLabel: '确认词',
      confirmLabel: '确认移动'
    });
    if (!confirmed) return;
    await applyFilePlan(plan.id, plan.resourceVersion, 'YES');
    ui.toast('移动计划已执行', 'ok');
    moveOpen.value = false;
    await load(currentPath.value, false);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '移动失败', 'bad');
  } finally {
    moveSaving.value = false;
  }
}

const deleteSaving = ref(false);

async function removeEntry(entry: FileEntry): Promise<void> {
  deleteSaving.value = true;
  try {
    const plan = await createFilePlan('files.delete', entry.path);
    const confirmed = await ui.confirmAction({
      title: `确认删除「${entry.name}」？`,
      detail: `${plan.summary}\n${plan.impacts.join('\n')}\n回滚：${plan.rollback}`,
      tone: 'danger',
      impact: plan.impacts,
      requireConfirmWord: true,
      confirmWord: 'APPLY',
      confirmWordLabel: '确认词',
      confirmLabel: '确认删除'
    });
    if (!confirmed) return;
    await applyFilePlan(plan.id, plan.resourceVersion, 'APPLY');
    ui.toast('已移入回收站', 'ok');
    await load(currentPath.value, false);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '删除失败', 'bad');
  } finally {
    deleteSaving.value = false;
  }
}

async function loadTrash(silent = false): Promise<void> {
  if (!silent) trashLoading.value = true;
  trashError.value = '';
  try {
    const result = await fetchTrash();
    trash.value = result.entries ?? [];
  } catch (e) {
    trashError.value = e instanceof Error ? e.message : '回收站加载失败';
  } finally {
    trashLoading.value = false;
  }
}

function switchView(next: 'browser' | 'trash'): void {
  view.value = next;
  if (next === 'trash') void loadTrash();
}

function openRename(entry: FileEntry): void {
  renameRow.value = entry;
  renameName.value = entry.name;
  renameOpen.value = true;
}

async function submitRename(): Promise<void> {
  if (!renameRow.value) return;
  const name = renameName.value.trim();
  if (!name || name.includes('/') || name === '..' || name === renameRow.value.name) {
    ui.toast('请输入不同的合法名称', 'bad');
    return;
  }
  renameSaving.value = true;
  try {
    await nativeFileAction('files.rename', { path: renameRow.value.path, name }, 'YES');
    ui.toast('重命名完成', 'ok');
    renameOpen.value = false;
    await load(currentPath.value, false);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '重命名失败', 'bad');
  } finally {
    renameSaving.value = false;
  }
}

async function restoreTrashEntry(row: TrashEntry): Promise<void> {
  try {
    const plan = await createFilePlan('files.restore', row.id);
    const confirmed = await ui.confirmAction({
      title: `确认恢复「${row.name}」？`,
      detail: `${plan.summary}\n${plan.impacts.join('\n')}\n回滚：${plan.rollback}`,
      tone: 'warn',
      impact: plan.impacts,
      requireConfirmWord: true,
      confirmWord: 'YES',
      confirmWordLabel: '确认词',
      confirmLabel: '确认恢复'
    });
    if (!confirmed) return;
    await applyFilePlan(plan.id, plan.resourceVersion, 'YES');
    ui.toast('已恢复到原路径', 'ok');
    await loadTrash();
    if (view.value === 'browser') await load(currentPath.value, false);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '恢复失败', 'bad');
  }
}

async function purgeTrashEntry(row: TrashEntry): Promise<void> {
  try {
    const plan = await createFilePlan('files.purge', row.id);
    const confirmed = await ui.confirmAction({
      title: `确认彻底删除「${row.name}」？`,
      detail: `${plan.summary}\n${plan.impacts.join('\n')}\n回滚：${plan.rollback}`,
      tone: 'danger',
      impact: plan.impacts,
      requireConfirmWord: true,
      confirmWord: 'APPLY',
      confirmWordLabel: '确认词',
      confirmLabel: '彻底删除'
    });
    if (!confirmed) return;
    await applyFilePlan(plan.id, plan.resourceVersion, 'APPLY');
    ui.toast('已彻底删除', 'ok');
    await loadTrash();
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '彻底删除失败', 'bad');
  }
}

function fileDownloadUrl(entry: FileEntry): string {
  return downloadFileUrl(entry.path);
}

function triggerUpload(): void {
  uploadInput.value?.click();
}

async function onUploadChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const confirmed = await ui.confirmAction({
    title: `确认上传「${file.name}」？`,
    detail: `目标目录：${currentPath.value}\n大小：${formatSize(file.size)}；同名文件默认拒绝，覆盖需再次确认。`,
    tone: 'warn',
    impact: [`文件将写入 ${currentPath.value}`, '同名文件默认拒绝；覆盖必须另行输入 APPLY'],
    requireConfirmWord: true,
    confirmWord: 'YES',
    confirmWordLabel: '确认词',
    confirmLabel: '确认上传'
  });
  if (!confirmed) return;
  uploading.value = true;
  try {
    try {
      const result = await uploadFile(currentPath.value, file, false, 'YES');
      ui.toast(`已上传 ${result.name}`, 'ok');
    } catch (e) {
      if (!(e instanceof Error) || !e.message.includes('已存在')) throw e;
      const overwrite = await ui.confirmAction({
        title: `确认覆盖「${file.name}」？`,
        detail: '同名文件已存在；覆盖后旧内容会被替换，且不保留自动备份。',
        tone: 'danger',
        impact: ['旧文件内容将被上传文件替换', '覆盖前不会自动创建备份'],
        requireConfirmWord: true,
        confirmWord: 'APPLY',
        confirmWordLabel: '确认词',
        confirmLabel: '覆盖上传'
      });
      if (!overwrite) return;
      const result = await uploadFile(currentPath.value, file, true, 'APPLY');
      ui.toast(`已覆盖上传 ${result.name}`, 'ok');
    }
    await load(currentPath.value, false);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '上传失败', 'bad');
  } finally {
    uploading.value = false;
  }
}

async function openEditor(entry: FileEntry): Promise<void> {
  editorPath.value = entry.path;
  editorContent.value = '';
  editorOpen.value = true;
  editorLoading.value = true;
  try {
    const result = await fetchFileContent(entry.path);
    editorContent.value = result.content;
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '文件读取失败', 'bad');
    editorOpen.value = false;
  } finally {
    editorLoading.value = false;
  }
}

async function saveEditor(): Promise<void> {
  if (!editorPath.value) return;
  const confirmed = await ui.confirmAction({
    title: '确认保存文件？',
    detail: `${editorPath.value}\n保存会覆盖当前文本内容；在线编辑上限 2MB。`,
    tone: 'warn',
    impact: ['当前文件内容将被编辑器内容覆盖', '在线保存上限 2MB，保存动作写入审计'],
    requireConfirmWord: true,
    confirmWord: 'YES',
    confirmWordLabel: '确认词',
    confirmLabel: '确认保存'
  });
  if (!confirmed) return;
  editorSaving.value = true;
  try {
    await saveFileContent(editorPath.value, editorContent.value, 'YES');
    ui.toast('文件已保存', 'ok');
    editorOpen.value = false;
    await load(currentPath.value, false);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '保存失败', 'bad');
  } finally {
    editorSaving.value = false;
  }
}

useAutoRefresh(() => view.value === 'trash' ? loadTrash(true) : load(currentPath.value, false, true), 20_000, { immediate: false });
onMounted(() => void loadRoots());
</script>

<template>
  <section class="files-page">
    <div class="card page-toolbar">
      <div>
        <h1>文件管理</h1>
        <p>浏览应用数据与已授权目录；复制、移动、删除均生成计划并二次确认。</p>
      </div>
      <div class="toolbar-actions">
        <template v-if="view === 'browser'">
          <button class="btn" :disabled="!currentPath || currentPath === rootPath" @click="goUp">上一级</button>
          <button class="btn" :disabled="uploading" @click="triggerUpload">{{ uploading ? '上传中…' : '上传文件' }}</button>
          <button class="btn primary" @click="openMkdir">新建文件夹</button>
          <input ref="uploadInput" type="file" class="hidden-file-input" @change="onUploadChange" />
        </template>

      </div>
    </div>

    <div class="card view-switch">
      <button class="switch-btn" :class="{ active: view === 'browser' }" @click="switchView('browser')">文件浏览</button>
      <button class="switch-btn" :class="{ active: view === 'trash' }" @click="switchView('trash')">回收站</button>
      <span class="muted">删除先进入回收站；恢复与彻底删除均生成计划并二次确认。</span>
    </div>

    <div v-if="view === 'browser'" class="card root-bar">
      <button class="root-chip" :class="{ active: scope === 'app' }" @click="selectRoot('app', rootPath)">应用导出目录</button>
      <button
        v-for="folder in folders"
        :key="folder.path"
        class="root-chip"
        :class="{ active: scope === 'granted' && currentPath === folder.path }"
        @click="selectRoot('granted', folder.path)"
      >{{ folder.name }}</button>
      <span v-if="!folders.length" class="muted">暂无飞牛授权目录；可在飞牛应用设置中授权。</span>
    </div>

    <StateView
      v-if="view === 'browser' && error"
      variant="error"
      title="文件目录不可用"
      :message="error"
      retry-label="重新探测"
      @retry="loadRoots"
    />

    <template v-else-if="view === 'browser'">
      <div class="card breadcrumb-card">
        <button class="crumb-root" @click="selectRoot(scope, rootPath)">根目录</button>
        <template v-for="(part, index) in crumbs" :key="`${part}-${index}`">
          <span class="crumb-sep">/</span>
          <button class="crumb-item" :class="{ current: index === crumbs.length - 1 }" @click="goCrumb(index)">{{ part }}</button>
        </template>
      </div>

      <section class="card table-card">
        <div class="table-scroll desktop-table">
          <table class="files-table">
            <thead>
              <tr>
                <th>名称</th>
                <th>类型</th>
                <th>大小</th>
                <th>修改时间</th>
                <th class="actions-col">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="entry in entries" :key="entry.path" :class="{ clickable: entry.type === 'dir' }" @click="openEntry(entry)">
                <td>
                  <div class="file-name">
                    <span class="file-icon" :class="entry.type">{{ entry.type === 'dir' ? '▸' : entry.type === 'link' ? '↗' : '•' }}</span>
                    <span>{{ entry.name }}</span>
                  </div>
                </td>
                <td>{{ entry.type === 'dir' ? '文件夹' : entry.type === 'link' ? '链接' : '文件' }}</td>
                <td>{{ formatSize(entry.size) }}</td>
                <td>{{ formatTime(entry.mtime) }}</td>
                <td @click.stop>
                  <div class="row-actions">
                    <button v-if="entry.type === 'dir'" class="btn mini" @click="openEntry(entry)">打开</button>
                    <button v-if="isTextFile(entry)" class="btn mini" @click="openEditor(entry)">编辑</button>
                    <button class="btn mini" @click="openRename(entry)">重命名</button>
                    <a v-if="entry.type !== 'dir'" class="btn mini" :href="fileDownloadUrl(entry)" download>下载</a>
                    <button class="btn mini" @click="openCopy(entry)">复制</button>
                    <button class="btn mini" @click="openMove(entry)">移动</button>
                    <button class="btn mini danger" :disabled="deleteSaving" @click="removeEntry(entry)">{{ deleteSaving ? '处理中…' : '删除' }}</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!entries.length">
                <td colspan="5">
                  <StateView
                    compact
                    :variant="loading ? 'loading' : 'empty'"
                    :title="loading ? '正在读取目录' : '当前目录为空'"
                    :message="loading ? '正在读取应用目录或已授权目录。' : '可上传文件、新建文件夹，或切换到其他授权根目录。'"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="mobile-cards">
          <article v-for="entry in entries" :key="`m-${entry.path}`" class="file-card" @click="openEntry(entry)">
            <div class="file-card-top">
              <b>{{ entry.name }}</b>
              <span class="file-type">{{ entry.type === 'dir' ? '文件夹' : entry.type === 'link' ? '链接' : '文件' }}</span>
            </div>
            <div class="file-card-meta">
              <span>{{ formatSize(entry.size) }}</span>
              <span>{{ formatTime(entry.mtime) }}</span>
            </div>
            <div class="row-actions" @click.stop>
              <button v-if="entry.type === 'dir'" class="btn mini" @click="openEntry(entry)">打开</button>
              <button v-if="isTextFile(entry)" class="btn mini" @click="openEditor(entry)">编辑</button>
              <button class="btn mini" @click="openRename(entry)">重命名</button>
              <a v-if="entry.type !== 'dir'" class="btn mini" :href="fileDownloadUrl(entry)" download>下载</a>
              <button class="btn mini" @click="openCopy(entry)">复制</button>
              <button class="btn mini" @click="openMove(entry)">移动</button>
              <button class="btn mini danger" :disabled="deleteSaving" @click="removeEntry(entry)">{{ deleteSaving ? '处理中…' : '删除' }}</button>
            </div>
          </article>
          <StateView
            v-if="!entries.length"
            compact
            :variant="loading ? 'loading' : 'empty'"
            :title="loading ? '正在读取目录' : '当前目录为空'"
            :message="loading ? '正在读取应用目录或已授权目录。' : '可上传文件、新建文件夹，或切换到其他授权根目录。'"
          />
        </div>
      </section>
    </template>

    <section v-else class="card table-card">
      <StateView
        v-if="trashError"
        variant="error"
        title="回收站加载失败"
        :message="trashError"
        retry-label="重新加载"
        @retry="loadTrash"
      />
      <div class="table-scroll desktop-table">
        <table class="files-table">
          <thead>
            <tr>
              <th>名称</th>
              <th>类型</th>
              <th>原路径</th>
              <th>删除时间</th>
              <th>操作人</th>
              <th class="actions-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in trash" :key="row.id">
              <td><div class="file-name"><span class="file-icon" :class="row.type">{{ row.type === 'dir' ? '▸' : '•' }}</span>{{ row.name }}</div></td>
              <td>{{ row.type === 'dir' ? '文件夹' : '文件' }}</td>
              <td class="path-cell">{{ row.original }}</td>
              <td>{{ formatTime(row.at) }}</td>
              <td>{{ row.actor }}</td>
              <td>
                <div class="row-actions">
                  <button class="btn mini" @click="restoreTrashEntry(row)">恢复</button>
                  <button class="btn mini danger" @click="purgeTrashEntry(row)">彻底删除</button>
                </div>
              </td>
            </tr>
            <tr v-if="!trash.length">
              <td colspan="6">
                <StateView
                  compact
                  :variant="trashLoading ? 'loading' : 'empty'"
                  :title="trashLoading ? '正在读取回收站' : '回收站为空'"
                  :message="trashLoading ? '正在读取已删除文件记录。' : '删除的文件会先进入回收站，可在此恢复或彻底删除。'"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="mobile-cards">
        <article v-for="row in trash" :key="`m-${row.id}`" class="file-card">
          <div class="file-card-top"><b>{{ row.name }}</b><span class="file-type">{{ row.type === 'dir' ? '文件夹' : '文件' }}</span></div>
          <div class="file-card-meta"><span>{{ formatTime(row.at) }}</span><span>{{ row.actor }}</span></div>
          <p class="trash-original">{{ row.original }}</p>
          <div class="row-actions">
            <button class="btn mini" @click="restoreTrashEntry(row)">恢复</button>
            <button class="btn mini danger" @click="purgeTrashEntry(row)">彻底删除</button>
          </div>
        </article>
        <StateView
          v-if="!trash.length"
          compact
          :variant="trashLoading ? 'loading' : 'empty'"
          :title="trashLoading ? '正在读取回收站' : '回收站为空'"
          :message="trashLoading ? '正在读取已删除文件记录。' : '删除的文件会先进入回收站，可在此恢复或彻底删除。'"
        />
      </div>
    </section>

    <Modal :open="renameOpen" title="重命名" width="460px" @close="renameOpen = false">
      <label class="form-field"><span>新名称</span><input v-model="renameName" placeholder="输入新的文件或文件夹名称" @keyup.enter="submitRename" /></label>
      <p class="help-text">只修改当前目录内的名称，不移动到其他目录；跨目录移动请使用“移动”。</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="renameOpen = false">取消</button>
        <button class="btn primary" :disabled="renameSaving" @click="submitRename">{{ renameSaving ? '处理中…' : '确认重命名' }}</button>
      </div>
    </Modal>

    <Modal :open="mkdirOpen" title="新建文件夹" width="460px" @close="mkdirOpen = false">
      <label class="form-field"><span>文件夹名称</span><input v-model="mkdirName" placeholder="例如 backups" @keyup.enter="submitMkdir" /></label>
      <p class="help-text">将在当前目录创建；路径必须位于应用目录或已授权目录内。</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="mkdirOpen = false">取消</button>
        <button class="btn primary" :disabled="mkdirSaving" @click="submitMkdir">{{ mkdirSaving ? '创建中…' : '创建' }}</button>
      </div>
    </Modal>

    <Modal :open="copyOpen" title="复制文件或文件夹" width="560px" @close="copyOpen = false">
      <label class="form-field"><span>目标绝对路径</span><input v-model="copyDest" placeholder="/vol1/..." /></label>
      <p class="help-text">复制会先生成计划并展示影响，二次确认后执行；目标父目录不存在时会自动创建。</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="copyOpen = false">取消</button>
        <button class="btn primary" :disabled="copySaving" @click="submitCopy">{{ copySaving ? '处理中…' : '生成计划并确认' }}</button>
      </div>
    </Modal>

    <Modal :open="moveOpen" title="移动文件或文件夹" width="560px" @close="moveOpen = false">
      <label class="form-field"><span>目标绝对路径</span><input v-model="moveDest" placeholder="/vol1/..." /></label>
      <p class="help-text">同卷移动使用 rename，跨卷会复制后删除源文件；执行前需二次确认。</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="moveOpen = false">取消</button>
        <button class="btn primary" :disabled="moveSaving" @click="submitMove">{{ moveSaving ? '处理中…' : '生成计划并确认' }}</button>
      </div>
    </Modal>

    <Modal :open="editorOpen" title="在线文本编辑" width="820px" @close="editorOpen = false">
      <div class="editor-path">{{ editorPath }}</div>
      <textarea v-model="editorContent" class="editor-area" spellcheck="false" placeholder="正在读取文件…"></textarea>
      <p class="help-text">仅支持文本文件，在线保存上限 2MB；保存前会再次确认。</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="editorOpen = false">取消</button>
        <button class="btn primary" :disabled="editorLoading || editorSaving" @click="saveEditor">{{ editorSaving ? '保存中…' : '确认保存' }}</button>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.files-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 13px; }
.toolbar-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.view-switch { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.switch-btn { border: 1px solid var(--line); background: var(--panel-soft); color: var(--muted); border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 750; cursor: pointer; }
.switch-btn.active { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }
.root-bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.root-chip { border: 1px solid var(--line); background: var(--panel-soft); color: var(--muted); border-radius: 999px; padding: 7px 12px; font-size: 12px; font-weight: 700; cursor: pointer; }
.root-chip.active { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }
.breadcrumb-card { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 12px 14px; }
.crumb-root, .crumb-item { border: 0; background: transparent; color: var(--accent); font-size: 13px; font-weight: 700; cursor: pointer; padding: 2px 4px; border-radius: 6px; }
.crumb-item.current { color: var(--text); cursor: default; }
.crumb-sep { color: var(--muted); }
.table-card { padding: 0; overflow: hidden; }
.files-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.files-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 12px 14px; border-bottom: 1px solid var(--line); background: var(--panel-soft); }
.files-table td { padding: 11px 14px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.files-table tbody tr.clickable { cursor: pointer; }
.files-table tbody tr:hover { background: var(--panel-soft); }
.file-name { display: flex; align-items: center; gap: 9px; font-weight: 650; min-width: 0; }
.file-icon { width: 24px; height: 24px; border-radius: 8px; display: inline-grid; place-items: center; background: var(--accent-soft); color: var(--accent); font-size: 12px; flex: 0 0 auto; }
.file-icon.dir { background: color-mix(in srgb, var(--warn) 14%, var(--panel)); color: var(--warn); }
.file-icon.link { background: color-mix(in srgb, var(--ok) 14%, var(--panel)); color: var(--ok); }
.actions-col { width: 430px; }
.row-actions { flex-wrap: nowrap; }
.row-actions a.btn { text-decoration: none; display: inline-flex; align-items: center; justify-content: center; }
.hidden-file-input { display: none; }
.editor-path { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; color: var(--muted); background: var(--panel-soft); border: 1px solid var(--line); border-radius: 9px; padding: 8px 10px; margin-bottom: 10px; word-break: break-all; }
.editor-area { width: 100%; min-height: 360px; resize: vertical; border: 1px solid var(--line); border-radius: 12px; background: var(--panel); color: var(--text); padding: 12px; font: 12px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; outline: none; }
.editor-area:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.path-cell { color: var(--muted); font-size: 12px; word-break: break-all; max-width: 360px; }
.trash-original { margin: 0; color: var(--muted); font-size: 12px; word-break: break-all; }
.trash-error { margin-bottom: 12px; }
.form-field { margin-bottom: 12px; }
.form-field input { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 9px 11px; color: var(--text); font-weight: 400; }
.help-text { color: var(--muted); font-size: 12px; line-height: 1.6; }


.file-card { display: grid; gap: 9px; padding: 13px 14px; border-bottom: 1px solid var(--line); }
.file-card-top { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
.file-card-top b { font-size: 14px; word-break: break-all; }
.file-type { color: var(--muted); font-size: 11px; white-space: nowrap; }
.file-card-meta { display: flex; justify-content: space-between; gap: 10px; color: var(--muted); font-size: 12px; }
@media (max-width: 860px) {
  .desktop-table { display: none; }
  .mobile-cards { display: grid; }
  .actions-col { width: auto; }
  .row-actions { flex-wrap: wrap; }
}
</style>
