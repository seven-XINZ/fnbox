<script setup lang="ts">
import { ref } from 'vue';
import { THEME_PRESETS, useThemeStore, type Density, type MotionLevel, type ThemeMode } from '../stores/theme';
import { useDashboardPrefsStore } from '../stores/dashboardPrefs';
import { useUiStore } from '../stores/ui';

const theme = useThemeStore();
const dashboardPrefs = useDashboardPrefsStore();
const ui = useUiStore();
const importText = ref('');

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
  void navigator.clipboard.writeText(theme.exportJson()).then(() => ui.toast('已复制主题 JSON', 'ok'));
}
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
