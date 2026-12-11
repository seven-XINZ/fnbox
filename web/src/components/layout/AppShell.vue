<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useSessionStore } from '../../stores/session';
import { useThemeStore, THEME_PRESETS } from '../../stores/theme';
import { useUiStore } from '../../stores/ui';
import CommandPalette from './CommandPalette.vue';
import { SIDEBAR_HIDDEN_IDS } from '../../config/navigation';

const route = useRoute();
const router = useRouter();
const session = useSessionStore();
const theme = useThemeStore();
const ui = useUiStore();
const paletteOpen = ref(false);
const confirmCancelRef = ref<HTMLButtonElement | null>(null);

watch(() => ui.confirm.open, async (open) => {
  if (open) {
    await nextTick();
    confirmCancelRef.value?.focus();
  }
});

function onShellKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (ui.confirm.open) {
    ui.resolveConfirm(false);
    return;
  }
  if (ui.sidebarOpen) ui.toggleSidebar(false);
}

onMounted(() => window.addEventListener('keydown', onShellKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onShellKeydown));

const visibleGroups = computed(() => session.groups
  .map((group) => ({ ...group, pages: group.pages.filter((page) => !SIDEBAR_HIDDEN_IDS.has(page.id)) }))
  .filter((group) => group.pages.length > 0));
const title = computed(() => String(route.meta.title ?? 'fnbox'));
const group = computed(() => String(route.meta.group ?? '总览'));
const activePath = computed(() => route.path);
const activePageId = computed(() => route.path.slice(1));

watch(() => route.path, () => ui.toggleSidebar(false));

function go(path: string): void {
  void router.push(path);
}
</script>

<template>
  <div class="app-shell" :data-sidebar="theme.sidebar">
    <aside class="sidebar" :class="{ open: ui.sidebarOpen }" aria-label="主导航">
      <div class="brand">
        <span class="brand-mark">F</span>
        <span class="brand-name">fnbox</span>
        <span class="brand-version">v{{ session.version || '1.0.0' }}</span>
        <button class="sidebar-close" type="button" aria-label="关闭导航" @click="ui.toggleSidebar(false)">×</button>
      </div>
      <nav class="nav-scroll">
        <section v-for="item in visibleGroups" :key="item.name" class="nav-group">
          <div class="nav-group-head">
            <b>{{ item.name }}</b>
            <small>{{ item.pages.length }}</small>
          </div>
          <button
            v-for="page in item.pages"
            :key="page.id"
            type="button"
            class="nav-item"
            :class="{ active: activePageId === page.id }"
            @click="go(`/${page.id}`)"
          >
            <span class="nav-dot"></span>
            <span>{{ page.title }}</span>
          </button>
        </section>
      </nav>
      <div class="sidebar-foot">
        <span class="state-dot" :class="session.booted ? 'ok' : 'warn'"></span>
        <span>{{ session.principal?.username ?? '连接中…' }}</span>
      </div>
    </aside>

    <div class="sidebar-backdrop" :class="{ show: ui.sidebarOpen }" @click="ui.toggleSidebar(false)"></div>

    <div class="main-column">
      <header class="topbar">
        <button class="icon-btn menu-btn" type="button" aria-label="打开导航" @click="ui.toggleSidebar(true)">
          <svg viewBox="0 0 24 24" width="20" height="20"><path d="M4 6h16M4 12h16M4 18h16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
        <div class="crumb">
          <span>{{ group }}</span>
          <b>{{ title }}</b>
        </div>
        <div class="top-actions">
          <button class="cmd-trigger" type="button" aria-label="打开全局命令面板" @click="paletteOpen = true">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="1.9" />
              <path d="m20 20-3.2-3.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
            </svg>
            <span>搜索</span>
            <kbd>⌘K</kbd>
          </button>
          <label class="theme-quick">
            <span>主题</span>
            <select :value="theme.preset" @change="theme.setPreset(($event.target as HTMLSelectElement).value as never)">
              <option v-for="preset in THEME_PRESETS" :key="preset.id" :value="preset.id">{{ preset.name }}</option>
            </select>
          </label>
          <button class="btn ghost" type="button" @click="go('/settings')">外观</button>
        </div>
      </header>

      <main class="content">
        <router-view v-slot="{ Component }">
          <transition name="page-fade" mode="out-in">
            <component :is="Component" />
          </transition>
        </router-view>
      </main>

      <footer class="statusbar">
        <span>fnbox v{{ session.version || '1.0.0' }} · Vue 3 正式版</span>
        <span>{{ session.error || '本地应用层 · 自动静默更新' }}</span>
      </footer>
    </div>

    <nav class="mobilebar" aria-label="快捷导航">
      <button :class="{ active: activePath === '/dashboard' }" @click="go('/dashboard')">概览</button>
      <button :class="{ active: activePath === '/alerts' }" @click="go('/alerts')">告警</button>
      <button :class="{ active: activePath === '/docker' }" @click="go('/docker')">容器</button>
      <button :class="{ active: activePath === '/files' }" @click="go('/files')">文件</button>
      <button :class="{ active: activePath === '/settings' }" @click="go('/settings')">更多</button>
    </nav>

    <CommandPalette v-model:open="paletteOpen" />

    <div class="toast-stack" aria-live="polite">
      <div v-for="toast in ui.toasts" :key="toast.id" class="toast" :class="toast.kind" role="status">
        <span class="toast-message">{{ toast.message }}</span>
        <button class="toast-close" type="button" aria-label="关闭提示" @click="ui.dismissToast(toast.id)">×</button>
      </div>
    </div>

    <div v-if="ui.confirm.open" class="modal-backdrop confirm-backdrop" @click="ui.resolveConfirm(false)">
      <section class="confirm-modal" :class="ui.confirm.tone" role="dialog" aria-modal="true">
        <div class="confirm-head">
          <div class="confirm-icon">{{ ui.confirm.tone === 'danger' ? '!' : '?' }}</div>
          <div>
            <h2>{{ ui.confirm.title }}</h2>
            <p>{{ ui.confirm.detail }}</p>
          </div>
        </div>
        <div class="confirm-foot">
          <button ref="confirmCancelRef" class="btn ghost" type="button" @click="ui.resolveConfirm(false)">{{ ui.confirm.cancelLabel }}</button>
          <button class="btn" :class="ui.confirm.tone === 'danger' ? 'danger' : 'primary'" type="button" @click="ui.resolveConfirm(true)">{{ ui.confirm.confirmLabel }}</button>
        </div>
      </section>
    </div>
  </div>
</template>
