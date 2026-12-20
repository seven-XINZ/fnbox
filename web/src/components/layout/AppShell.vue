<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useSessionStore } from '../../stores/session';
import { useThemeStore, THEME_PRESETS } from '../../stores/theme';
import { useUiStore } from '../../stores/ui';
import { useNotificationsStore } from '../../stores/notifications';
import CommandPalette from './CommandPalette.vue';
import { AI_NAV_ITEMS, NAV_GROUP_META, NAV_ICON_PATHS, SERVICE_NAV_TREE, SIDEBAR_HIDDEN_IDS } from '../../config/navigation';

const route = useRoute();
const router = useRouter();
const session = useSessionStore();
const theme = useThemeStore();
const ui = useUiStore();
const notifications = useNotificationsStore();
const paletteOpen = ref(false);
const confirmCancelRef = ref<HTMLButtonElement | null>(null);
const confirmWordRef = ref<HTMLInputElement | null>(null);

watch(() => session.csrf, (csrf) => {
  if (csrf) notifications.connect();
}, { immediate: true });

watch(() => ui.confirm.open, async (open) => {
  if (open) {
    document.body.style.overflow = 'hidden';
    await nextTick();
    if (ui.confirm.requireConfirmWord) confirmWordRef.value?.focus();
    else confirmCancelRef.value?.focus();
  } else {
    document.body.style.overflow = '';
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

function onConfirmKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Tab' || !ui.confirm.open) return;
  const panel = event.currentTarget as HTMLElement | null;
  if (!panel) return;
  const focusable = [...panel.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
  )].filter((element) => element.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function closeConfirmOnBackdrop(): void {
  if (!ui.confirm.busy) ui.resolveConfirm(false);
}

onMounted(() => {
  window.addEventListener('keydown', onShellKeydown);
  expandActiveGroup();
  void notifications.load();
  notifications.connect();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onShellKeydown);
  document.body.style.overflow = '';
  notifications.disconnect();
});

const visibleGroups = computed(() => session.groups
  .map((group) => ({ ...group, pages: group.pages.filter((page) => !SIDEBAR_HIDDEN_IDS.has(page.id)) }))
  .filter((group) => group.pages.length > 0));
const aiNavItems = computed(() => {
  const aiGroup = visibleGroups.value.find((group) => group.name === 'AI');
  if (!aiGroup) return [];
  const available = new Set(aiGroup.pages.map((page) => page.id));
  return AI_NAV_ITEMS.filter((item) => available.has(item.id));
});
function groupMeta(name: string) {
  return NAV_GROUP_META[name] ?? { description: '', iconPath: '' };
}
function navIcon(id: string): string {
  return NAV_ICON_PATHS[id] ?? '';
}
function serviceChildActive(child: { path: string; tab?: string }): boolean {
  if (route.path !== child.path) return false;
  if (!child.tab) return true;
  const currentTab = String(route.query.tab ?? (child.tab === 'sites' || child.tab === 'overview' ? child.tab : ''));
  return currentTab === child.tab;
}
function serviceParentActive(parent: { path: string; children: Array<{ path: string; tab?: string }> }): boolean {
  if (route.path !== parent.path) return false;
  return parent.children.length === 0 || parent.children.some(serviceChildActive);
}
function serviceRemainingPages(pages: Array<{ id: string; title: string }>): Array<{ id: string; title: string }> {
  const parentIds = new Set(SERVICE_NAV_TREE.map((parent) => parent.id));
  return pages.filter((page) => !parentIds.has(page.id));
}
const title = computed(() => String(route.meta.title ?? 'fnbox'));
const group = computed(() => String(route.meta.group ?? '总览'));
const activePath = computed(() => route.path);
const activePageId = computed(() => route.path.slice(1));

const GROUP_COLLAPSE_STORAGE_KEY = 'fnbox.sidebar.group-collapse.v1';
const groupOverrides = ref<Record<string, boolean>>(loadGroupOverrides());

function loadGroupOverrides(): Record<string, boolean> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(GROUP_COLLAPSE_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(([, value]) => typeof value === 'boolean'),
    ) as Record<string, boolean>;
  } catch {
    return {};
  }
}

function persistGroupOverrides(): void {
  try {
    window.localStorage.setItem(GROUP_COLLAPSE_STORAGE_KEY, JSON.stringify(groupOverrides.value));
  } catch {
    // 本地存储不可用时仅保留当前会话状态。
  }
}

const activeGroupName = computed(() => visibleGroups.value
  .find((item) => item.pages.some((page) => page.id === activePageId.value))?.name ?? '');

function isGroupCollapsed(name: string): boolean {
  const override = groupOverrides.value[name];
  if (typeof override === 'boolean') return override;
  // 默认只展开当前页面所属分组，其余分组收起到组标题。
  return name !== activeGroupName.value;
}

function toggleGroup(name: string): void {
  groupOverrides.value = {
    ...groupOverrides.value,
    [name]: !isGroupCollapsed(name),
  };
  persistGroupOverrides();
}

function expandActiveGroup(): void {
  const name = activeGroupName.value;
  if (!name || groupOverrides.value[name] === false) return;
  groupOverrides.value = { ...groupOverrides.value, [name]: false };
  persistGroupOverrides();
}

watch(() => route.path, () => {
  ui.toggleSidebar(false);
  expandActiveGroup();
});

function go(path: string): void {
  void router.push(path);
}

function formatNotificationTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || '—';
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function notificationLevelClass(level: string): string {
  if (level === 'bad') return 'bad';
  if (level === 'warn') return 'warn';
  if (level === 'success') return 'ok';
  return 'info';
}

function notificationLevelLabel(level: string): string {
  if (level === 'bad') return '严重';
  if (level === 'warn') return '警告';
  if (level === 'success') return '成功';
  return '信息';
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
        <section
          v-for="(item, index) in visibleGroups"
          :key="item.name"
          class="nav-group"
          :class="{ 'ai-nav-group': item.name === 'AI' }"
        >
          <template v-if="item.name === 'AI'">
            <button
              type="button"
              class="ai-nav-head nav-group-head nav-group-toggle"
              :class="{ collapsed: isGroupCollapsed(item.name) }"
              :aria-expanded="!isGroupCollapsed(item.name)"
              :aria-controls="`nav-group-${index}`"
              @click="toggleGroup(item.name)"
            >
              <span class="ai-nav-mark" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="15" height="15"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" fill="currentColor"/></svg>
              </span>
              <span class="ai-nav-head-text">
                <b>AI 工作台</b>
                <small>证据 · 计划 · 核验</small>
              </span>
              <span class="nav-group-count">{{ aiNavItems.length }}</span>
              <svg class="nav-chevron" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </button>
            <div
              :id="`nav-group-${index}`"
              class="nav-group-body ai-nav-body"
              :class="{ collapsed: isGroupCollapsed(item.name) }"
              :aria-hidden="isGroupCollapsed(item.name)"
            >
              <div class="nav-group-body-inner">
                <button
                  v-for="ai in aiNavItems"
                  :key="ai.id"
                  type="button"
                  class="ai-nav-item"
                  :class="{ active: activePageId === ai.id, primary: ai.primary }"
                  @click="go(`/${ai.id}`)"
                >
                  <span class="ai-nav-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <path :d="ai.iconPath" />
                    </svg>
                  </span>
                  <span class="ai-nav-text">
                    <b>{{ ai.title }}</b>
                    <small>{{ ai.description }}</small>
                  </span>
                  <span v-if="ai.badge" class="ai-nav-badge">{{ ai.badge }}</span>
                </button>
              </div>
            </div>
          </template>
          <template v-else>
            <button
              type="button"
              class="nav-group-head nav-group-toggle"
              :class="{ collapsed: isGroupCollapsed(item.name) }"
              :aria-expanded="!isGroupCollapsed(item.name)"
              :aria-controls="`nav-group-${index}`"
              @click="toggleGroup(item.name)"
            >
              <span class="nav-group-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path :d="groupMeta(item.name).iconPath" />
                </svg>
              </span>
              <span class="nav-group-text">
                <b>{{ item.name }}</b>
                <small>{{ groupMeta(item.name).description }}</small>
              </span>
              <span class="nav-group-count">{{ item.pages.length }}</span>
              <svg class="nav-chevron" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </button>
            <div
              :id="`nav-group-${index}`"
              class="nav-group-body"
              :class="{ collapsed: isGroupCollapsed(item.name) }"
              :aria-hidden="isGroupCollapsed(item.name)"
            >
              <div class="nav-group-body-inner">
                <template v-if="item.name === '服务管理'">
                  <div v-for="parent in SERVICE_NAV_TREE" :key="parent.id" class="service-nav-parent">
                    <button
                      type="button"
                      class="service-nav-parent-btn"
                      :class="{ active: serviceParentActive(parent) }"
                      @click="go(parent.path)"
                    >
                      <span class="nav-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                          <path :d="parent.iconPath" />
                        </svg>
                      </span>
                      <span class="service-nav-parent-label">{{ parent.label }}</span>
                      <svg v-if="parent.children.length" class="service-nav-arrow" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                        <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                      </svg>
                    </button>
                    <div v-if="parent.children.length" class="service-nav-children">
                      <button
                        v-for="child in parent.children"
                        :key="child.id"
                        type="button"
                        class="service-nav-child"
                        :class="{ active: serviceChildActive(child) }"
                        @click="go(child.path)"
                      >
                        {{ child.label }}
                      </button>
                    </div>
                  </div>
                  <button
                    v-for="page in serviceRemainingPages(item.pages)"
                    :key="page.id"
                    type="button"
                    class="nav-item"
                    :class="{ active: activePageId === page.id }"
                    @click="go(`/${page.id}`)"
                  >
                    <span class="nav-icon" aria-hidden="true">
                      <svg v-if="navIcon(page.id)" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                        <path :d="navIcon(page.id)" />
                      </svg>
                      <span v-else class="nav-dot"></span>
                    </span>
                    <span class="nav-label">{{ page.title }}</span>
                  </button>
                </template>
                <template v-else>
                  <button
                    v-for="page in item.pages"
                    :key="page.id"
                    type="button"
                    class="nav-item"
                    :class="{ active: activePageId === page.id }"
                    @click="go(`/${page.id}`)"
                  >
                    <span class="nav-icon" aria-hidden="true">
                      <svg v-if="navIcon(page.id)" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                        <path :d="navIcon(page.id)" />
                      </svg>
                      <span v-else class="nav-dot"></span>
                    </span>
                    <span class="nav-label">{{ page.title }}</span>
                  </button>
                </template>
              </div>
            </div>
          </template>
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
          <div class="notification-wrap">
            <button class="icon-btn notification-trigger" type="button" aria-label="打开通知中心" @click="notifications.toggleOpen()">
              <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
                <path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M10 21h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
              </svg>
              <span v-if="notifications.unread" class="notification-badge">{{ notifications.unread > 99 ? '99+' : notifications.unread }}</span>
            </button>
            <section v-if="notifications.open" class="notification-panel card" aria-label="通知中心">
              <header class="notification-panel-head">
                <div>
                  <b>通知中心</b>
                  <small>{{ notifications.connected ? '实时连接已建立' : '实时连接未连接，将自动重连' }}</small>
                </div>
                <div class="notification-head-actions">
                  <button class="btn ghost mini" type="button" @click="notifications.markAllRead()">全部已读</button>
                  <button class="icon-btn" type="button" aria-label="关闭通知中心" @click="notifications.open = false">×</button>
                </div>
              </header>
              <div class="notification-list">
                <div v-if="notifications.loading && !notifications.items.length" class="notification-empty">正在加载通知…</div>
                <div v-else-if="!notifications.items.length" class="notification-empty">暂无面板通知。计划执行、失败和系统事件会在这里实时出现。</div>
                <article
                  v-for="item in notifications.items"
                  :key="item.id"
                  class="notification-item"
                  :class="{ unread: !item.read }"
                  @click="!item.read && notifications.markRead(item.id)"
                >
                  <div class="notification-item-head">
                    <span class="state-pill" :class="notificationLevelClass(item.level)">{{ notificationLevelLabel(item.level) }}</span>
                    <b>{{ item.title }}</b>
                    <small>{{ formatNotificationTime(item.at) }}</small>
                  </div>
                  <p v-if="item.body">{{ item.body }}</p>
                  <div class="notification-item-foot">
                    <small>
                      {{ item.source }}<span v-if="item.ref"> · {{ item.ref }}</span>
                      <span v-if="item.dedupCount && item.dedupCount > 1"> · 重复 {{ item.dedupCount }} 次</span>
                    </small>
                    <button v-if="session.principal?.isAdmin" class="btn ghost mini" type="button" @click.stop="notifications.remove(item.id)">删除</button>
                  </div>
                </article>
              </div>
            </section>
          </div>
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
      <button :class="{ active: activePath === '/assistant' }" @click="go('/assistant')">AI</button>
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

    <div v-if="ui.confirm.open" class="modal-backdrop confirm-backdrop" @click="closeConfirmOnBackdrop">
      <section
        class="confirm-modal"
        :class="ui.confirm.tone"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-detail confirm-impact confirm-error"
        @keydown="onConfirmKeydown"
      >
        <div class="confirm-head">
          <div class="confirm-icon">{{ ui.confirm.tone === 'danger' ? '!' : '?' }}</div>
          <div class="confirm-copy">
            <h2 id="confirm-title">{{ ui.confirm.title }}</h2>
            <p id="confirm-detail">{{ ui.confirm.detail }}</p>
            <ul v-if="ui.confirm.impact.length" id="confirm-impact" class="confirm-impact">
              <li v-for="item in ui.confirm.impact" :key="item">{{ item }}</li>
            </ul>
            <label v-if="ui.confirm.requireConfirmWord" class="confirm-word-field">
              <span>请输入{{ ui.confirm.confirmWordLabel }} <code>{{ ui.confirm.confirmWord }}</code> 后继续</span>
              <input
                ref="confirmWordRef"
                :value="ui.confirm.wordInput"
                type="text"
                autocomplete="off"
                spellcheck="false"
                :disabled="ui.confirm.busy"
                @input="ui.setConfirmWordInput(($event.target as HTMLInputElement).value)"
              />
            </label>
            <p v-if="ui.confirm.error" id="confirm-error" class="confirm-error" role="alert">{{ ui.confirm.error }}</p>
          </div>
        </div>
        <div class="confirm-foot">
          <button ref="confirmCancelRef" class="btn ghost" type="button" :disabled="ui.confirm.busy" @click="ui.resolveConfirm(false)">{{ ui.confirm.cancelLabel }}</button>
          <button
            class="btn"
            :class="ui.confirm.tone === 'danger' ? 'danger' : 'primary'"
            type="button"
            :disabled="ui.confirm.busy || (ui.confirm.requireConfirmWord && ui.confirm.wordInput.trim() !== ui.confirm.confirmWord)"
            @click="ui.submitConfirm()"
          >
            {{ ui.confirm.busy ? '执行中…' : ui.confirm.confirmLabel }}
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.notification-wrap { position: relative; }
.notification-trigger { position: relative; }
.notification-badge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--bad);
  color: #fff;
  font-size: 10px;
  line-height: 17px;
  text-align: center;
  font-weight: 700;
}
.notification-panel {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  width: min(420px, calc(100vw - 24px));
  max-height: min(70vh, 560px);
  display: grid;
  grid-template-rows: auto 1fr;
  z-index: 80;
  padding: 0;
  overflow: hidden;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.22);
}
.notification-panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 13px 14px;
  border-bottom: 1px solid var(--line);
  background: var(--panel-soft);
}
.notification-panel-head b { display: block; font-size: 14px; }
.notification-panel-head small { color: var(--muted); font-size: 11px; }
.notification-head-actions { display: flex; align-items: center; gap: 6px; }
.notification-list { overflow: auto; padding: 8px; display: grid; gap: 8px; }
.notification-empty { padding: 24px 14px; color: var(--muted); font-size: 12px; text-align: center; line-height: 1.7; }
.notification-item { border: 1px solid var(--line); border-radius: 12px; padding: 10px 11px; background: var(--panel); cursor: pointer; }
.notification-item.unread { border-color: color-mix(in srgb, var(--accent) 42%, var(--line)); background: color-mix(in srgb, var(--accent) 7%, var(--panel)); }
.notification-item-head { display: grid; grid-template-columns: auto 1fr auto; gap: 8px; align-items: center; }
.notification-item-head b { font-size: 12px; line-height: 1.45; }
.notification-item-head small { color: var(--muted); font-size: 10px; white-space: nowrap; }
.notification-item p { margin: 7px 0 8px; color: var(--text-soft); font-size: 12px; line-height: 1.6; white-space: pre-wrap; }
.notification-item-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.notification-item-foot small { color: var(--muted); font-size: 10px; word-break: break-all; }
@media (max-width: 640px) {
  .notification-panel { position: fixed; top: 64px; right: 12px; left: 12px; width: auto; max-height: 65vh; }
  .notification-item-head { grid-template-columns: auto 1fr; }
  .notification-item-head small { grid-column: 2; }
}

.ai-nav-group {
  margin: 10px 6px 6px;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background:
    radial-gradient(circle at 12% 0%, color-mix(in srgb, var(--accent) 13%, transparent), transparent 42%),
    var(--panel-soft);
}
.ai-nav-head { display: flex; align-items: center; gap: 9px; padding: 2px 4px 9px; }
.ai-nav-head.nav-group-toggle { width: 100%; border: 0; background: transparent; font: inherit; color: inherit; text-align: left; cursor: pointer; border-radius: 10px; }
.ai-nav-head.nav-group-toggle:hover { background: color-mix(in srgb, var(--panel) 72%, transparent); }
.ai-nav-head-text { min-width: 0; flex: 1; display: grid; gap: 2px; }
.ai-nav-mark {
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: 10px;
  color: #fff;
  background: linear-gradient(135deg, var(--accent), var(--accent-2));
  box-shadow: 0 8px 18px color-mix(in srgb, var(--accent) 28%, transparent);
}
.ai-nav-head b { display: block; font-size: 12px; line-height: 1.35; }
.ai-nav-head small { display: block; margin-top: 2px; color: var(--muted); font-size: 10px; line-height: 1.35; }
.ai-nav-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 9px 8px;
  border: 1px solid transparent;
  border-radius: 12px;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out);
}
.ai-nav-item:hover { background: var(--panel); border-color: var(--line); transform: translateX(1px); }
.ai-nav-item.active {
  background: var(--panel);
  border-color: color-mix(in srgb, var(--accent) 38%, var(--line));
  box-shadow: 0 8px 22px color-mix(in srgb, var(--accent) 10%, transparent);
}
.ai-nav-item.primary {
  margin-bottom: 4px;
  background: color-mix(in srgb, var(--accent) 10%, var(--panel));
  border-color: color-mix(in srgb, var(--accent) 24%, var(--line));
}
.ai-nav-icon {
  width: 30px;
  height: 30px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: 10px;
  color: var(--accent);
  background: var(--accent-soft);
}
.ai-nav-item.active .ai-nav-icon { color: #fff; background: linear-gradient(135deg, var(--accent), var(--accent-2)); }
.ai-nav-text { min-width: 0; flex: 1; display: grid; gap: 2px; }
.ai-nav-text b { font-size: 12px; line-height: 1.35; }
.ai-nav-text small { color: var(--muted); font-size: 10px; line-height: 1.35; }
.ai-nav-badge {
  flex: 0 0 auto;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 9px;
  font-weight: 800;
}
[data-sidebar="icon"] .ai-nav-group { padding: 6px; }
[data-sidebar="icon"] .ai-nav-head { justify-content: center; padding: 2px 0 7px; }
[data-sidebar="icon"] .ai-nav-head-text,
[data-sidebar="icon"] .ai-nav-text,
[data-sidebar="icon"] .ai-nav-badge { display: none; }
[data-sidebar="icon"] .ai-nav-item { justify-content: center; padding: 8px 0; }
@media (max-width: 900px) {
  .ai-nav-group { margin: 8px 4px 4px; }
  .ai-nav-text small { display: none; }
}
</style>
