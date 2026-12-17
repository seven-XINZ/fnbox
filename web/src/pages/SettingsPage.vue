<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { THEME_PRESETS, useThemeStore, type Density, type MotionLevel, type ThemeMode } from '../stores/theme';
import { useDashboardPrefsStore } from '../stores/dashboardPrefs';
import { useUiStore } from '../stores/ui';
import { useSessionStore } from '../stores/session';
import { api } from '../api/client';
import { useClipboard } from '../composables/useClipboard';

interface AiSettings {
  enabled: boolean;
  provider: 'none' | 'local' | 'openai-compatible';
  name: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  fallback: { enabled: boolean; name: string; baseUrl: string; model: string; apiKey: string };
}

const theme = useThemeStore();
const dashboardPrefs = useDashboardPrefsStore();
const ui = useUiStore();
const session = useSessionStore();
const { copyText } = useClipboard();
const importText = ref('');

const aiLoading = ref(true);
const aiSaving = ref(false);
const aiError = ref('');
const aiSavedAt = ref('');
const aiForm = ref({
  enabled: false,
  provider: 'local' as AiSettings['provider'],
  name: '',
  baseUrl: '',
  model: '',
  apiKey: '',
  fallbackEnabled: false,
  fallbackName: '',
  fallbackBaseUrl: '',
  fallbackModel: '',
  fallbackApiKey: '',
});

function applyAiSettings(ai: AiSettings): void {
  aiForm.value = {
    enabled: ai.enabled,
    provider: ai.provider,
    name: ai.name ?? '',
    baseUrl: ai.baseUrl ?? '',
    model: ai.model ?? '',
    apiKey: '',
    fallbackEnabled: ai.fallback?.enabled ?? false,
    fallbackName: ai.fallback?.name ?? '',
    fallbackBaseUrl: ai.fallback?.baseUrl ?? '',
    fallbackModel: ai.fallback?.model ?? '',
    fallbackApiKey: '',
  };
}

async function loadAiSettings(): Promise<void> {
  aiLoading.value = true;
  aiError.value = '';
  try {
    const data = await api<{ ai: AiSettings }>('/api/v1/settings');
    applyAiSettings(data.ai);
  } catch (error) {
    aiError.value = error instanceof Error ? error.message : 'AI 设置加载失败';
  } finally {
    aiLoading.value = false;
  }
}

async function saveAiSettings(): Promise<void> {
  if (!session.principal?.isAdmin) {
    aiError.value = '仅管理员可保存 AI 设置';
    return;
  }
  const form = aiForm.value;
  if (form.enabled && form.provider === 'none') {
    aiError.value = '启用 AI 时请选择 Provider';
    return;
  }
  if (form.enabled && form.provider === 'openai-compatible' && (!form.baseUrl.trim() || !form.model.trim())) {
    aiError.value = 'OpenAI 兼容 Provider 需要填写服务地址和模型名';
    return;
  }
  if (form.enabled && form.provider === 'local' && !form.model.trim()) {
    aiError.value = '本地 Ollama Provider 需要填写模型名';
    return;
  }
  if (form.fallbackEnabled && !form.fallbackModel.trim()) {
    aiError.value = '启用备用模型时需要填写模型名';
    return;
  }

  aiSaving.value = true;
  aiError.value = '';
  try {
    const payload: Record<string, unknown> = {
      enabled: form.enabled,
      provider: form.provider,
      name: form.name.trim(),
      baseUrl: form.baseUrl.trim(),
      model: form.model.trim(),
      fallback: {
        enabled: form.fallbackEnabled,
        name: form.fallbackName.trim(),
        baseUrl: form.fallbackBaseUrl.trim(),
        model: form.fallbackModel.trim(),
      },
    };
    if (form.apiKey.trim() && !form.apiKey.includes('•')) payload.apiKey = form.apiKey.trim();
    if (form.fallbackApiKey.trim() && !form.fallbackApiKey.includes('•')) {
      (payload.fallback as Record<string, unknown>).apiKey = form.fallbackApiKey.trim();
    }
    const data = await api<{ ai: AiSettings }>('/api/v1/settings/ai', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyAiSettings(data.ai);
    session.settings = data as unknown as Record<string, unknown>;
    aiSavedAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    ui.toast('AI 设置已保存', 'ok');
  } catch (error) {
    aiError.value = error instanceof Error ? error.message : 'AI 设置保存失败';
  } finally {
    aiSaving.value = false;
  }
}

function exportTheme(): void {
  importText.value = theme.exportJson();
  ui.toast('主题 JSON 已生成，可复制或备份', 'ok');
}

function importTheme(): void {
  try {
    theme.importJson(importText.value);
    ui.toast('主题已导入并实时应用', 'ok');
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '主题导入失败', 'bad');
  }
}

function copyTheme(): void {
  void copyText(theme.exportJson(), {
    scope: 'config',
    source: 'theme-json',
    successMessage: '已复制主题 JSON',
  });
}

onMounted(loadAiSettings);
</script>

<template>
  <div class="settings-grid">
    <section class="card settings-hero">
      <div>
        <p class="eyebrow">外观与主题</p>
        <h1>简约、炫酷、高级，同时保留管理台密度</h1>
        <p>所有调整实时生效；主题可导出为 fnbox-theme-v1 JSON，便于备份和分享。</p>
      </div>
      <button class="btn primary" @click="theme.reset()">恢复默认</button>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>AI 模型设置</h2>
        <span class="muted">面板内配置 · 密钥掩码 · 保存审计</span>
      </div>
      <p class="help-text">飞牛应用详情的“运行设置”只保留访问方式；AI Provider、服务地址、模型和 Key 均在此处维护。密钥输入框留空表示不修改已有密钥。</p>
      <div v-if="aiLoading" class="muted">正在读取 AI 设置…</div>
      <div v-else>
        <div v-if="!session.principal?.isAdmin" class="form-error">当前会话为只读身份，仅管理员可保存 AI 设置。</div>
        <div v-if="aiError" class="form-error">{{ aiError }}</div>
        <div class="form-grid">
          <label class="field checkbox-field">
            <input v-model="aiForm.enabled" type="checkbox" :disabled="!session.principal?.isAdmin" />
            <span>启用 AI</span>
          </label>
          <label class="field">
            <span>Provider</span>
            <select v-model="aiForm.provider" :disabled="!session.principal?.isAdmin">
              <option value="local">本地 Ollama</option>
              <option value="openai-compatible">OpenAI 兼容接口</option>
              <option value="none">关闭</option>
            </select>
          </label>
          <label class="field">
            <span>显示名称</span>
            <input v-model="aiForm.name" placeholder="例如：本地 Ollama" autocomplete="off" :disabled="!session.principal?.isAdmin" />
          </label>
          <label class="field">
            <span>模型名</span>
            <input v-model="aiForm.model" placeholder="例如：qwen2.5:7b" autocomplete="off" :disabled="!session.principal?.isAdmin" />
          </label>
          <label class="field wide">
            <span>服务地址</span>
            <input v-model="aiForm.baseUrl" placeholder="本地可留空；OpenAI 兼容填写 https://example.com/v1" autocomplete="off" :disabled="!session.principal?.isAdmin" />
          </label>
          <label class="field wide">
            <span>API Key</span>
            <SecretInput v-model="aiForm.apiKey" placeholder="留空表示不修改；保存后仅显示掩码" autocomplete="off" :disabled="!session.principal?.isAdmin" />
          </label>
        </div>

        <div class="subhead">备用模型</div>
        <div class="form-grid">
          <label class="field checkbox-field">
            <input v-model="aiForm.fallbackEnabled" type="checkbox" :disabled="!session.principal?.isAdmin" />
            <span>启用备用模型</span>
          </label>
          <label class="field">
            <span>备用名称</span>
            <input v-model="aiForm.fallbackName" placeholder="备用模型名称" autocomplete="off" :disabled="!session.principal?.isAdmin" />
          </label>
          <label class="field">
            <span>备用模型名</span>
            <input v-model="aiForm.fallbackModel" placeholder="例如：deepseek-chat" autocomplete="off" :disabled="!session.principal?.isAdmin" />
          </label>
          <label class="field wide">
            <span>备用服务地址</span>
            <input v-model="aiForm.fallbackBaseUrl" placeholder="https://example.com/v1" autocomplete="off" :disabled="!session.principal?.isAdmin" />
          </label>
          <label class="field wide">
            <span>备用 API Key</span>
            <SecretInput v-model="aiForm.fallbackApiKey" placeholder="留空表示不修改" autocomplete="off" :disabled="!session.principal?.isAdmin" />
          </label>
        </div>

        <div class="button-row">
          <button class="btn primary" :disabled="aiSaving || !session.principal?.isAdmin" @click="saveAiSettings">
            {{ aiSaving ? '保存中…' : '保存 AI 设置' }}
          </button>
          <span v-if="aiSavedAt" class="muted">最近保存：{{ aiSavedAt }}</span>
        </div>
      </div>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>凭据与密钥</h2>
        <span class="muted">AES-256-GCM 加密、掩码展示、限时查看与审计</span>
      </div>
      <p class="help-text">AI 主备 Key、SSH、媒体、Webhook 与外部渠道凭据统一在凭据中心管理；列表不返回明文，查看动作写入审计。</p>
      <router-link class="btn primary" to="/credentials">打开凭据中心</router-link>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>仪表盘显示</h2>
        <span class="muted">问候语与天气可独立开关</span>
      </div>
      <div class="form-grid">
        <label class="field checkbox-field">
          <input
            type="checkbox"
            :checked="dashboardPrefs.showGreeting"
            @change="dashboardPrefs.update({ showGreeting: ($event.target as HTMLInputElement).checked })"
          />
          <span>显示问候语与日期</span>
        </label>
        <label class="field checkbox-field">
          <input
            type="checkbox"
            :checked="dashboardPrefs.showWeather"
            @change="dashboardPrefs.update({ showWeather: ($event.target as HTMLInputElement).checked })"
          />
          <span>显示当前天气、未来一周与温湿度</span>
        </label>
      </div>
      <p class="help-text">天气开关独立生效；关闭后仪表盘仍保留 CPU、内存、磁盘、趋势、容量和快捷操作。</p>
    </section>

    <section class="card">
      <div class="card-head"><h2>内置风格</h2></div>
      <div class="theme-preset-grid">
        <button
          v-for="preset in THEME_PRESETS"
          :key="preset.id"
          class="preset-card"
          :class="{ active: theme.preset === preset.id }"
          @click="theme.setPreset(preset.id)"
        >
          <span class="preset-preview" :style="{ background: `linear-gradient(135deg, ${preset.accent}, ${preset.accent2})` }">
            <i></i><i></i><i></i>
          </span>
          <b>{{ preset.name }}</b>
          <small>{{ preset.description }}</small>
        </button>
      </div>
    </section>

    <section class="card">
      <div class="card-head"><h2>自定义规范</h2><span class="muted">实时预览</span></div>
      <div class="form-grid">
        <label class="field">
          <span>外观模式</span>
          <select :value="theme.mode" @change="theme.update({ mode: ($event.target as HTMLSelectElement).value as ThemeMode })">
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        <label class="field">
          <span>表格密度</span>
          <select :value="theme.density" @change="theme.update({ density: ($event.target as HTMLSelectElement).value as Density })">
            <option value="comfortable">舒适</option>
            <option value="compact">紧凑</option>
          </select>
        </label>
        <label class="field">
          <span>动效强度</span>
          <select :value="theme.motion" @change="theme.update({ motion: ($event.target as HTMLSelectElement).value as MotionLevel })">
            <option value="off">关闭</option>
            <option value="subtle">克制</option>
            <option value="standard">标准</option>
            <option value="cool">炫酷</option>
          </select>
        </label>
        <label class="field">
          <span>侧边栏</span>
          <select :value="theme.sidebar" @change="theme.update({ sidebar: ($event.target as HTMLSelectElement).value as 'expanded' | 'icon' | 'auto' })">
            <option value="expanded">展开</option>
            <option value="icon">图标栏</option>
            <option value="auto">自动</option>
          </select>
        </label>
        <label class="field">
          <span>主色</span>
          <input type="color" :value="theme.accent" @input="theme.update({ accent: ($event.target as HTMLInputElement).value })" />
        </label>
        <label class="field">
          <span>渐变副色</span>
          <input type="color" :value="theme.accent2" @input="theme.update({ accent2: ($event.target as HTMLInputElement).value })" />
        </label>
        <label class="field wide">
          <span>圆角：{{ theme.radius }}px</span>
          <input type="range" min="8" max="22" :value="theme.radius" @input="theme.update({ radius: Number(($event.target as HTMLInputElement).value) })" />
        </label>
        <label class="field">
          <span>背景风格</span>
          <select :value="theme.background" @change="theme.update({ background: ($event.target as HTMLSelectElement).value as 'solid' | 'grid' | 'aurora' | 'none' })">
            <option value="solid">纯色</option>
            <option value="grid">细网格</option>
            <option value="aurora">极光</option>
            <option value="none">无背景</option>
          </select>
        </label>
        <label class="field checkbox-field">
          <input type="checkbox" :checked="theme.glass" @change="theme.update({ glass: ($event.target as HTMLInputElement).checked })" />
          <span>玻璃模糊（低端设备建议关闭）</span>
        </label>
      </div>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>主题 JSON</h2>
        <div class="button-row">
          <button class="btn" @click="exportTheme">生成导出</button>
          <button class="btn" @click="copyTheme">复制</button>
          <button class="btn primary" @click="importTheme">导入应用</button>
        </div>
      </div>
      <textarea v-model="importText" class="json-editor" spellcheck="false" placeholder='{"version":1,"preset":"nebula-dark","tokens":{...}}'></textarea>
      <p class="help-text">允许变量：--bg、--panel、--line、--text、--accent、--accent-2、--ok、--warn、--bad、--radius、--shadow 等；不允许外部 URL、脚本或 expression。</p>
    </section>
  </div>
</template>
