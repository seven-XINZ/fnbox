<script setup lang="ts">
import { computed, nextTick, ref, watch, onMounted, onUnmounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useSessionStore } from '../../stores/session';
import { useThemeStore, THEME_PRESETS, type PresetId } from '../../stores/theme';
import { useUiStore } from '../../stores/ui';


interface Command {
  id: string;
  title: string;
  group: string;
  kind: 'nav' | 'theme' | 'action';
  payload?: string;
  keywords?: string;
}

interface CommandGroup {
  name: string;
  items: Command[];
}

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>();

const route = useRoute();
const router = useRouter();
const session = useSessionStore();
const theme = useThemeStore();
const ui = useUiStore();

const RECENT_KEY = 'fnbox38.recent.v1';
const query = ref('');
const activeIndex = ref(0);
const inputRef = ref<HTMLInputElement | null>(null);
const recentIds = ref<string[]>([]);

function readRecent(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

function writeRecent(ids: string[]): void {
  recentIds.value = ids;
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(ids)); } catch { /* 隐私模式下忽略 */ }
}

function navPath(id: string): string {
  return `/${encodeURIComponent(id)}`;
}

const allCommands = computed<Command[]>(() => {
  const navCommands: Command[] = session.pages.map((page) => ({
    id: `nav:${page.id}`,
    title: page.title,
    group: page.group,
    kind: 'nav',
    payload: page.id,
    keywords: `${page.id} ${page.title} ${page.group}`
  }));
  const themeCommands: Command[] = THEME_PRESETS.map((preset) => ({
    id: `theme:${preset.id}`,
    title: `切换主题：${preset.name}`,
    group: '外观主题',
    kind: 'theme',
    payload: preset.id,
    keywords: `主题 外观 ${preset.name} ${preset.description}`
  }));
  const actionCommands: Command[] = [
    { id: 'action:sidebar', title: '切换侧边导航', group: '快捷操作', kind: 'action', payload: 'sidebar', keywords: '侧边栏 导航 菜单 sidebar' }
  ];
  return [...navCommands, ...themeCommands, ...actionCommands];
});

const groups = computed<CommandGroup[]>(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) {
    const recent = recentIds.value
      .map((id) => allCommands.value.find((cmd) => cmd.kind === 'nav' && cmd.payload === id))
      .filter((cmd): cmd is Command => Boolean(cmd));
    const result: CommandGroup[] = [];
    if (recent.length) result.push({ name: '最近访问', items: recent });
    result.push({ name: '快捷操作', items: allCommands.value.filter((cmd) => cmd.kind === 'action') });
    result.push({ name: '外观主题', items: allCommands.value.filter((cmd) => cmd.kind === 'theme') });
    return result;
  }
  const matches = allCommands.value.filter((cmd) => `${cmd.title} ${cmd.group} ${cmd.keywords ?? ''}`.toLowerCase().includes(q));
  const map = new Map<string, Command[]>();
  for (const cmd of matches) {
    const list = map.get(cmd.group) ?? [];
    list.push(cmd);
    map.set(cmd.group, list);
  }
  return Array.from(map.entries()).map(([name, items]) => ({ name, items }));
});

const flatCommands = computed(() => groups.value.flatMap((group) => group.items));

watch(() => props.open, async (open) => {
  if (open) {
    query.value = '';
    activeIndex.value = 0;
    await nextTick();
    inputRef.value?.focus();
  }
});

watch(query, () => { activeIndex.value = 0; });

watch(() => route.path, (path) => {
  const id = path.slice(1).split('/')[0];
  if (!id) return;
  writeRecent([id, ...recentIds.value.filter((item) => item !== id)].slice(0, 6));
}, { immediate: true });

function close(): void {
  emit('update:open', false);
}

function execute(command: Command | undefined): void {
  if (!command) return;
  if (command.kind === 'nav' && command.payload) {
    void router.push(navPath(command.payload));
    ui.toast(`已打开 ${command.title}`, 'info');
  } else if (command.kind === 'theme' && command.payload) {
    theme.setPreset(command.payload as PresetId);
    ui.toast(`主题已切换：${command.title.replace('切换主题：', '')}`, 'ok');
  } else if (command.kind === 'action' && command.payload === 'sidebar') {
    ui.toggleSidebar();
  }
  close();
}

function moveActive(delta: number): void {
  const total = flatCommands.value.length;
  if (!total) return;
  activeIndex.value = (activeIndex.value + delta + total) % total;
  void nextTick(() => {
    document.querySelector<HTMLElement>('.cmd-item.active')?.scrollIntoView({ block: 'nearest' });
  });
}

function onInputKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    moveActive(1);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    moveActive(-1);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    execute(flatCommands.value[activeIndex.value]);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    close();
  }
}

function onGlobalKeydown(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    emit('update:open', !props.open);
  }
}

onMounted(() => {
  recentIds.value = readRecent();
  window.addEventListener('keydown', onGlobalKeydown);
});

onUnmounted(() => {
  window.removeEventListener('keydown', onGlobalKeydown);
});
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="cmd-overlay" @click.self="close">
      <section class="cmd-panel" role="dialog" aria-modal="true" aria-label="全局命令面板">
        <div class="cmd-search">
          <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
            <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="1.9" />
            <path d="m20 20-3.2-3.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
          </svg>
          <input
            ref="inputRef"
            v-model="query"
            type="text"
            placeholder="搜索页面、主题或操作…"
            aria-label="搜索命令"
            @keydown="onInputKeydown"
          />
          <kbd>ESC</kbd>
        </div>
        <div class="cmd-results" role="listbox" aria-label="命令列表">
          <div v-for="group in groups" :key="group.name" class="cmd-group">
            <div class="cmd-group-title">{{ group.name }}</div>
            <button
              v-for="command in group.items"
              :key="command.id"
              type="button"
              class="cmd-item"
              :class="{ active: flatCommands[activeIndex]?.id === command.id }"
              role="option"
              :aria-selected="flatCommands[activeIndex]?.id === command.id"
              @mouseenter="activeIndex = flatCommands.indexOf(command)"
              @click="execute(command)"
            >
              <span class="cmd-icon">
                <svg v-if="command.kind === 'nav'" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
                  <rect x="3" y="3" width="7" height="7" rx="2" fill="none" stroke="currentColor" stroke-width="1.8" />
                  <rect x="14" y="3" width="7" height="7" rx="2" fill="none" stroke="currentColor" stroke-width="1.8" />
                  <rect x="3" y="14" width="7" height="7" rx="2" fill="none" stroke="currentColor" stroke-width="1.8" />
                  <rect x="14" y="14" width="7" height="7" rx="2" fill="none" stroke="currentColor" stroke-width="1.8" />
                </svg>
                <svg v-else-if="command.kind === 'theme'" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
                  <path d="M12 3a9 9 0 1 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.4-4-7.7-9-7.7Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
                  <circle cx="7.5" cy="11.5" r="1.2" fill="currentColor" />
                  <circle cx="10.5" cy="7.5" r="1.2" fill="currentColor" />
                  <circle cx="15" cy="8" r="1.2" fill="currentColor" />
                </svg>
                <svg v-else viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
                  <path d="M4 6h16M4 12h16M4 18h16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
                </svg>
              </span>
              <span class="cmd-title">
                <b>{{ command.title }}</b>
                <small>{{ command.group }}</small>
              </span>
              <span class="cmd-tag">{{ command.kind === 'theme' ? '主题' : command.kind === 'action' ? '操作' : '页面' }}</span>
            </button>
          </div>
          <div v-if="!flatCommands.length" class="cmd-empty">没有匹配命令，试试“Docker”“证书”或“主题”。</div>
        </div>
        <div class="cmd-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
          <span><kbd>Enter</kbd> 执行</span>
          <span><kbd>Esc</kbd> 关闭</span>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.cmd-overlay {
  position: fixed;
  inset: 0;
  z-index: 1400;
  display: grid;
  place-items: start center;
  padding: min(12vh, 96px) 16px 24px;
  background: rgba(15, 23, 42, .34);
  backdrop-filter: blur(10px);
  animation: cmd-fade .18s ease both;
}
.cmd-panel {
  width: min(680px, 100%);
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: color-mix(in srgb, var(--panel) 94%, transparent);
  box-shadow: 0 28px 80px rgba(15, 23, 42, .32), 0 0 0 1px color-mix(in srgb, var(--accent) 12%, transparent);
  animation: cmd-pop .22s cubic-bezier(.2, .9, .2, 1) both;
}
.cmd-search { display: flex; align-items: center; gap: 10px; padding: 14px 16px; border-bottom: 1px solid var(--line); color: var(--muted); }
.cmd-search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--text); font-size: 15px; font-weight: 650; }
.cmd-search kbd, .cmd-footer kbd { border: 1px solid var(--line); border-bottom-width: 2px; border-radius: 7px; padding: 2px 7px; background: var(--panel-soft); color: var(--muted); font-size: 11px; font-family: inherit; }
.cmd-results { max-height: min(52vh, 460px); overflow: auto; padding: 8px; }
.cmd-group { margin-bottom: 6px; }
.cmd-group-title { padding: 8px 10px 5px; color: var(--muted); font-size: 11px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
.cmd-item { width: 100%; display: flex; align-items: center; gap: 11px; padding: 10px 11px; border: 0; border-radius: 12px; background: transparent; color: var(--text); text-align: left; cursor: pointer; transition: background .16s ease, transform .16s ease; }
.cmd-item:hover, .cmd-item.active { background: var(--accent-soft); }
.cmd-item.active { transform: translateX(2px); }
.cmd-icon { width: 32px; height: 32px; display: grid; place-items: center; border-radius: 10px; color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, var(--panel-soft)); flex: 0 0 auto; }
.cmd-title { min-width: 0; flex: 1; display: grid; gap: 2px; }
.cmd-title b { font-size: 13.5px; font-weight: 750; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cmd-title small { color: var(--muted); font-size: 11px; }
.cmd-tag { color: var(--muted); font-size: 11px; font-weight: 750; }
.cmd-empty { padding: 34px 16px; text-align: center; color: var(--muted); font-size: 13px; }
.cmd-footer { display: flex; gap: 16px; padding: 10px 16px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; background: var(--panel-soft); }
.cmd-footer span { display: inline-flex; align-items: center; gap: 5px; }
@keyframes cmd-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes cmd-pop { from { opacity: 0; transform: translateY(-10px) scale(.985); } to { opacity: 1; transform: translateY(0) scale(1); } }
@media (max-width: 640px) {
  .cmd-overlay { padding: 56px 10px 16px; }
  .cmd-panel { border-radius: 16px; }
  .cmd-footer { gap: 10px; overflow-x: auto; }
  .cmd-tag { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .cmd-overlay, .cmd-panel, .cmd-item { animation: none !important; transition: none !important; }
}
</style>
