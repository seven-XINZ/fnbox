<script setup lang="ts">
import { onMounted, ref } from 'vue';
import {
  fetchIpdbStatus,
  importIpdbFile,
  saveIpdbSettings,
  updateIpdb,
  type IpdbStatus,
} from '../../api/access-map';
import { useUiStore } from '../../stores/ui';

const ui = useUiStore();
const status = ref<IpdbStatus | null>(null);
const loading = ref(false);
const busy = ref(false);
const error = ref('');
const selectedFile = ref<File | null>(null);
const importVersion = ref<4 | 6 | 0>(0);
const settingsForm = ref({ v4Url: '', v4Sha256: '', v6Url: '', v6Sha256: '' });

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    status.value = await fetchIpdbStatus();
    settingsForm.value = {
      v4Url: status.value.settings.v4Url,
      v4Sha256: status.value.settings.v4Sha256,
      v6Url: status.value.settings.v6Url,
      v6Sha256: status.value.settings.v6Sha256,
    };
  } catch (e) {
    error.value = e instanceof Error ? e.message : '离线库状态读取失败';
  } finally {
    loading.value = false;
  }
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  selectedFile.value = input.files?.[0] ?? null;
}

async function doImport(): Promise<void> {
  if (!selectedFile.value) {
    ui.toast('请先选择 ip2region xdb 文件', 'bad');
    return;
  }
  const confirmed = await ui.confirmAction({
    title: '导入离线 IP 库',
    detail: `将校验并原子替换${importVersion.value === 4 ? ' IPv4' : importVersion.value === 6 ? ' IPv6' : '自动识别'} xdb，操作会写入审计。`,
    confirmLabel: '确认导入',
    tone: 'warn',
  });
  if (!confirmed) return;
  busy.value = true;
  error.value = '';
  try {
    const result = await importIpdbFile(selectedFile.value, importVersion.value);
    status.value = result.status;
    selectedFile.value = null;
    ui.toast(`已导入 ${result.bytes} 字节离线库`, 'ok');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '导入失败';
    ui.toast(error.value, 'bad');
  } finally {
    busy.value = false;
  }
}

async function saveSettings(): Promise<void> {
  busy.value = true;
  error.value = '';
  try {
    const result = await saveIpdbSettings(settingsForm.value);
    if (status.value) status.value.settings = result.settings;
    ui.toast('离线库更新配置已保存', 'ok');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '配置保存失败';
    ui.toast(error.value, 'bad');
  } finally {
    busy.value = false;
  }
}

async function doUpdate(version: 4 | 6 | 0): Promise<void> {
  const confirmed = await ui.confirmAction({
    title: version === 0 ? '更新全部离线库' : `更新 IPv${version} 离线库`,
    detail: '将从已配置 URL 下载并校验 SHA256，校验通过后原子替换本地 xdb。',
    confirmLabel: '开始更新',
    tone: 'warn',
  });
  if (!confirmed) return;
  busy.value = true;
  error.value = '';
  try {
    const result = await updateIpdb(version);
    await load();
    ui.toast(`已更新 ${result.results.length} 个离线库`, 'ok');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '在线更新失败';
    ui.toast(error.value, 'bad');
  } finally {
    busy.value = false;
  }
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 2)} ${units[index]}`;
}

function shortSha(value: string | null): string {
  return value ? value.slice(0, 16) : '—';
}

onMounted(() => void load());
</script>

<template>
  <section class="card ipdb-card">
    <div class="ipdb-head">
      <div>
        <h2>离线库管理</h2>
        <p>ip2region xdb 仅保存在飞牛应用数据目录，查询不依赖外部服务；缺失或损坏时自动降级到内置国家级库，不影响地图页面打开。</p>
      </div>
      <div class="status-line">
        <span class="state-pill" :class="status?.mode === 'ip2region' ? 'ok' : 'warn'">
          {{ status?.mode === 'ip2region' ? 'ip2region 已加载' : '降级模式' }}
        </span>
        <button class="btn secondary" type="button" :disabled="loading" @click="load">刷新状态</button>
      </div>
    </div>

    <div v-if="error" class="card error-card"><b>离线库操作失败</b><p>{{ error }}</p></div>

    <div class="info-grid">
      <div class="info-tile"><span>数据目录</span><code>{{ status?.dir ?? '—' }}</code></div>
      <div class="info-tile"><span>检查时间</span><code>{{ status?.checkedAt ?? '—' }}</code></div>
      <div class="info-tile"><span>降级状态</span><code>{{ status?.degraded ? '是，使用内置库兜底' : '否' }}</code></div>
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr><th>文件</th><th>版本</th><th>状态</th><th class="num">大小</th><th>SHA256</th><th>错误</th></tr>
        </thead>
        <tbody>
          <tr v-for="file in status?.files ?? []" :key="file.name">
            <td class="mono">{{ file.name }}</td>
            <td>{{ file.ipVersion ? `IPv${file.ipVersion}` : '未知' }}</td>
            <td><span class="state-pill" :class="file.loaded ? 'ok' : 'bad'">{{ file.loaded ? '已加载' : '未加载' }}</span></td>
            <td class="num">{{ formatBytes(file.bytes) }}</td>
            <td class="mono small">{{ shortSha(file.sha256) }}</td>
            <td class="small bad-text">{{ file.error || '—' }}</td>
          </tr>
          <tr v-if="!status?.files?.length">
            <td colspan="6" class="empty-row">尚未发现 xdb 文件，可先手动导入或配置 URL 更新。</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="two-col">
      <div class="sub-card">
        <h3>手动导入</h3>
        <p>支持 IPv4 / IPv6 xdb；导入前先在内存中构造搜索器，失败不会替换旧库。</p>
        <div class="form-grid">
          <input type="file" accept=".xdb,application/octet-stream" class="file-input" @change="onFileChange" />
          <select v-model="importVersion" class="select">
            <option :value="0">自动识别版本</option>
            <option :value="4">强制 IPv4</option>
            <option :value="6">强制 IPv6</option>
          </select>
          <button class="btn" type="button" :disabled="busy || !selectedFile" @click="doImport">导入并校验</button>
        </div>
        <p v-if="selectedFile" class="small">已选择：{{ selectedFile.name }}（{{ formatBytes(selectedFile.size) }}）</p>
      </div>

      <div class="sub-card">
        <h3>URL + SHA256 更新</h3>
        <p>更新地址必须同时配置 64 位 SHA256；下载完成后先校验哈希，再原子替换。</p>
        <div class="form-grid vertical">
          <label>IPv4 URL<input v-model="settingsForm.v4Url" class="input" placeholder="https://example.com/ip2region_v4.xdb" /></label>
          <label>IPv4 SHA256<input v-model="settingsForm.v4Sha256" class="input mono" placeholder="64 位十六进制" /></label>
          <label>IPv6 URL<input v-model="settingsForm.v6Url" class="input" placeholder="https://example.com/ip2region_v6.xdb" /></label>
          <label>IPv6 SHA256<input v-model="settingsForm.v6Sha256" class="input mono" placeholder="64 位十六进制" /></label>
          <div class="button-row">
            <button class="btn secondary" type="button" :disabled="busy" @click="saveSettings">保存配置</button>
            <button class="btn secondary" type="button" :disabled="busy" @click="doUpdate(4)">更新 IPv4</button>
            <button class="btn secondary" type="button" :disabled="busy" @click="doUpdate(6)">更新 IPv6</button>
            <button class="btn" type="button" :disabled="busy" @click="doUpdate(0)">全部更新</button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ipdb-card { padding: 16px; display: grid; gap: 14px; }
.ipdb-head { display: flex; justify-content: space-between; gap: 14px; align-items: flex-start; flex-wrap: wrap; }
.ipdb-head h2 { margin: 0 0 5px; font-size: 18px; }
.ipdb-head p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.55; max-width: 760px; }
.status-line { display: flex; gap: 10px; align-items: center; }
.info-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.info-tile { border: 1px solid var(--line); border-radius: 14px; padding: 12px; background: var(--panel-soft); display: grid; gap: 7px; min-width: 0; }
.info-tile span { color: var(--muted); font-size: 12px; }
.info-tile code { font-size: 11px; word-break: break-all; }
.table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 14px; }
.data-table { min-width: 760px; font-size: 12px; }
.data-table th, .data-table td { padding: 11px 12px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
.data-table th { color: var(--muted); font-weight: 600; background: var(--panel-soft); white-space: nowrap; }
.data-table tr:last-child td { border-bottom: 0; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.small { font-size: 11px; color: var(--muted); }
.bad-text { color: #dc2626; }
.two-col { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.sub-card { border: 1px solid var(--line); border-radius: 16px; padding: 14px; display: grid; gap: 10px; background: var(--panel-soft); }
.sub-card h3 { margin: 0; font-size: 14px; }
.sub-card p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.55; }
.form-grid { display: grid; grid-template-columns: minmax(180px, 1.2fr) minmax(130px, .6fr) auto; gap: 10px; align-items: center; }
.form-grid.vertical { grid-template-columns: 1fr; }
.form-grid label { display: grid; gap: 6px; color: var(--muted); font-size: 12px; }
.input, .select, .file-input { min-height: 38px; border: 1px solid var(--line); border-radius: 11px; background: var(--panel); color: var(--text); padding: 0 12px; box-sizing: border-box; font: inherit; font-size: 12px; }
.file-input { padding: 7px 10px; }
.button-row { display: flex; gap: 10px; flex-wrap: wrap; }
.btn { min-height: 38px; border-radius: 11px; border: 1px solid var(--line); background: var(--accent); color: #fff; padding: 0 14px; cursor: pointer; font: inherit; font-size: 12px; }
.btn.secondary { background: transparent; color: var(--text); }
.btn:disabled { opacity: .55; cursor: not-allowed; }
@media (max-width: 900px) { .info-grid, .two-col { grid-template-columns: 1fr; } .form-grid { grid-template-columns: 1fr; } }
@media (max-width: 640px) { .ipdb-head { flex-direction: column; } .status-line { width: 100%; justify-content: space-between; } }
</style>
