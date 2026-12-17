<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  deleteCredential,
  listCredentials,
  migrateAiCredentials,
  revealCredential,
  saveCredential,
  type Credential,
  type CredentialInput,
  type CredentialKind,
} from '../api/credentials';
import { useSessionStore } from '../stores/session';
import { useUiStore } from '../stores/ui';
import { useSecretReveal } from '../composables/useSecretReveal';
import CopyButton from '../components/CopyButton.vue';

const ui = useUiStore();
const session = useSessionStore();
const isAdmin = computed(() => session.principal?.isAdmin === true);
const loaded = ref(false);
const items = ref<Credential[]>([]);
const loading = ref(false);
const saving = ref(false);
const migrating = ref(false);
const editingId = ref('');
const form = ref<CredentialInput>({ kind: 'ai-primary', label: '', username: '', secret: '' });
const revealLoadingId = ref('');
const revealedSecret = ref('');
const secretReveal = useSecretReveal({
  ttlSec: 30,
  onExpire: () => { revealedSecret.value = ''; },
});
const revealedId = secretReveal.activeId;
const remaining = secretReveal.remaining;

const KIND_LABELS: Record<CredentialKind, string> = {
  'ai-primary': 'AI 主模型',
  'ai-fallback': 'AI 备用模型',
  ssh: 'SSH 主机',
  media: '媒体服务',
  webhook: 'Webhook',
  channel: '外部渠道',
  other: '其他',
};

function kindLabel(kind: CredentialKind): string {
  return KIND_LABELS[kind] ?? kind;
}

function hideReveal(): void {
  secretReveal.stop();
  revealedSecret.value = '';
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    items.value = await listCredentials();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '凭据列表加载失败', 'bad');
  } finally {
    loading.value = false;
  }
}

function startCreate(): void {
  editingId.value = '';
  form.value = { kind: 'ai-primary', label: '', username: '', secret: '' };
}

function startEdit(row: Credential): void {
  editingId.value = row.id;
  form.value = { id: row.id, kind: row.kind, label: row.label, username: row.username ?? '', secret: '' };
}

async function save(): Promise<void> {
  if (!form.value.label.trim()) {
    ui.toast('请填写凭据名称', 'bad');
    return;
  }
  if (!editingId.value && !form.value.secret?.trim()) {
    ui.toast('新建凭据必须填写凭据值', 'bad');
    return;
  }
  saving.value = true;
  try {
    await saveCredential(form.value);
    ui.toast(editingId.value ? '凭据已更新并加密保存' : '凭据已加密保存', 'ok');
    await load();
    startCreate();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '凭据保存失败', 'bad');
  } finally {
    saving.value = false;
  }
}

async function remove(row: Credential): Promise<void> {
  const ok = await ui.confirmAction({
    title: `删除凭据「${row.label}」？`,
    detail: '删除后使用该凭据的 AI、SSH、媒体或 Webhook 能力将需要重新配置；此操作会写入审计。',
    confirmLabel: '删除',
    tone: 'danger',
  });
  if (!ok) return;
  try {
    await deleteCredential(row.id);
    if (revealedId.value === row.id) hideReveal();
    ui.toast('凭据已删除', 'ok');
    await load();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '凭据删除失败', 'bad');
  }
}

async function reveal(row: Credential): Promise<void> {
  if (revealedId.value === row.id) {
    hideReveal();
    return;
  }
  hideReveal();
  revealLoadingId.value = row.id;
  try {
    const result = await revealCredential(row.id);
    revealedSecret.value = result.secret;
    secretReveal.start(result.id, result.expiresInSec);
    ui.toast('已临时显示，倒计时结束、切页或窗口失焦后自动隐藏', 'ok');
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '凭据查看失败', 'bad');
  } finally {
    revealLoadingId.value = '';
  }
}

async function migrateAi(): Promise<void> {
  migrating.value = true;
  try {
    const result = await migrateAiCredentials();
    ui.toast(`AI Key 迁移完成：新增 ${result.migrated} 条，跳过 ${result.skipped} 条`, 'ok');
    await load();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : 'AI Key 迁移失败', 'bad');
  } finally {
    migrating.value = false;
  }
}

watch(() => session.principal?.isAdmin, (isAdminValue) => {
  if (isAdminValue === true && !loaded.value) {
    loaded.value = true;
    void load();
  }
}, { immediate: true });
onBeforeUnmount(hideReveal);
</script>

<template>
  <div class="credentials-page">
    <section class="card settings-hero">
      <div>
        <p class="eyebrow">凭据中心</p>
        <h1>统一加密存储、掩码展示与限时查看</h1>
        <p>AI 主备 Key、SSH、媒体、Webhook 与渠道凭据均使用 AES-256-GCM 密文保存；列表不返回明文，单条查看需管理员权限、CSRF 并写入审计。</p>
      </div>
      <div v-if="isAdmin" class="button-row">
        <button class="btn" type="button" :disabled="migrating" @click="migrateAi">
          {{ migrating ? '迁移中…' : '迁移旧 AI Key' }}
        </button>
        <button class="btn primary" type="button" @click="startCreate">新建凭据</button>
      </div>
    </section>

    <section v-if="!session.booted" class="card">
      <div class="card-head"><h2>正在加载会话权限…</h2></div>
    </section>

    <section v-else-if="!isAdmin" class="card">
      <div class="card-head">
        <h2>仅管理员可访问凭据中心</h2>
      </div>
      <p class="help-text">当前会话没有管理员权限，无法查看、创建、编辑或解密凭据。后端接口也会拒绝非管理员请求。</p>
    </section>

    <section v-if="isAdmin" class="card">
      <div class="card-head">
        <h2>{{ editingId ? '编辑凭据' : '新建凭据' }}</h2>
        <span class="muted">编辑时留空凭据值表示不轮换</span>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>类型</span>
          <select v-model="form.kind">
            <option v-for="(label, value) in KIND_LABELS" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <label class="field">
          <span>名称</span>
          <input v-model="form.label" class="input" maxlength="80" placeholder="例如：火山方舟主模型" />
        </label>
        <label class="field">
          <span>用户名 / 标识（可选）</span>
          <input v-model="form.username" class="input" maxlength="120" placeholder="例如：API Key 别名、SSH 用户或渠道 ID" />
        </label>
        <label class="field wide">
          <span>{{ editingId ? '新凭据值（留空不修改）' : '凭据值' }}</span>
          <SecretInput v-model="form.secret" mono :maxlength="500" placeholder="密钥、密码、Token 或私钥内容" />
        </label>
      </div>
      <div class="button-row">
        <button class="btn primary" type="button" :disabled="saving" @click="save">{{ saving ? '保存中…' : '加密保存' }}</button>
        <button v-if="editingId" class="btn" type="button" @click="startCreate">取消编辑</button>
      </div>
    </section>

    <section v-if="isAdmin && revealedId" class="card reveal-card">
      <div class="card-head">
        <h2>临时明文</h2>
        <span class="state-pill warn">30 秒限时 · {{ remaining }} 秒后自动隐藏</span>
      </div>
      <pre class="secret-plain">{{ revealedSecret }}</pre>
      <div class="reveal-actions">
        <CopyButton
          :text="revealedSecret"
          label="复制明文"
          copied-label="已复制"
          scope="secret"
          :source="`credential:${revealedId}`"
          sensitive
        />
      </div>
      <p class="help-text">明文仅保留在当前页面内存中；刷新、关闭页面或倒计时结束后立即清除。请不要截图或转发。</p>
    </section>

    <section v-if="isAdmin" class="card">
      <div class="card-head">
        <h2>凭据列表</h2>
        <span class="muted">{{ loading ? '加载中…' : `${items.length} 条` }}</span>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>名称</th>
              <th>类型</th>
              <th>用户名 / 标识</th>
              <th>掩码</th>
              <th>查看次数</th>
              <th>更新时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in items" :key="row.id">
              <td><b>{{ row.label }}</b></td>
              <td><span class="state-pill">{{ kindLabel(row.kind) }}</span></td>
              <td>{{ row.username || '—' }}</td>
              <td class="mono">{{ row.masked }}</td>
              <td>{{ row.revealCount }}</td>
              <td class="muted">{{ new Date(row.updatedAt).toLocaleString() }}</td>
              <td>
                <div class="row-actions">
                  <button class="btn mini" type="button" :disabled="revealLoadingId === row.id" @click="reveal(row)">
                    {{ revealLoadingId === row.id ? '读取中' : revealedId === row.id ? '隐藏' : '查看' }}
                  </button>
                  <button class="btn mini" type="button" @click="startEdit(row)">编辑</button>
                  <button class="btn mini danger" type="button" @click="remove(row)">删除</button>
                </div>
              </td>
            </tr>
            <tr v-if="!loading && items.length === 0">
              <td colspan="7" class="empty-row">暂无凭据；可先迁移旧 AI Key，或手动新建。</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <div class="card-head"><h2>安全边界</h2></div>
      <ul class="boundary-list">
        <li>凭据密文只写入 fnbox 应用数据目录，不进入前端普通列表响应。</li>
        <li>查看动作要求管理员会话与 CSRF，并记录 actor、凭据 ID、类型和查看次数。</li>
        <li>AI 模型调用在服务端解密；浏览器不持有长期明文，也不能直接调用任意 Shell 或 Docker API。</li>
        <li>外部渠道后续只能通过统一审批模型访问凭据，不允许 AI 自行读取或执行高危写操作。</li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.credentials-page { display: grid; gap: 16px; }
.button-row { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 16px; margin-bottom: 14px; }
.field.wide { grid-column: 1 / -1; }
.table-wrap { overflow-x: auto; }
.secret-plain { margin: 0; padding: 12px; border-radius: 10px; background: var(--bg, #0b1220); color: var(--ok, #34d399); white-space: pre-wrap; word-break: break-all; font-size: 12px; }
.reveal-actions { display: flex; justify-content: flex-end; margin-top: 10px; }
.boundary-list { margin: 0; padding-left: 18px; display: grid; gap: 8px; color: var(--muted); font-size: 13px; line-height: 1.6; }
@media (max-width: 760px) { .form-grid { grid-template-columns: 1fr; } .button-row { justify-content: stretch; } .button-row .btn { flex: 1; } }
</style>
