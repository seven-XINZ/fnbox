<script setup lang="ts">
import { onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { NConfigProvider, NMessageProvider, NDialogProvider, zhCN, dateZhCN } from 'naive-ui';
import AppShell from './components/layout/AppShell.vue';
import { useSessionStore } from './stores/session';
import { useThemeStore } from './stores/theme';
import { useDashboardPrefsStore } from './stores/dashboardPrefs';

const route = useRoute();
const session = useSessionStore();
const theme = useThemeStore();
const dashboardPrefs = useDashboardPrefsStore();

onMounted(async () => {
  theme.apply();
  await session.boot();
  const uiTheme = session.settings?.uiTheme;
  if (uiTheme && typeof uiTheme === 'object') theme.hydrate(uiTheme);
  dashboardPrefs.hydrate(session.settings?.dashboard);
});
</script>

<template>
  <NConfigProvider :theme-overrides="theme.overrides" :locale="zhCN" :date-locale="dateZhCN">
    <NMessageProvider>
      <NDialogProvider>
        <router-view v-if="route.meta.bare" />
        <AppShell v-else />
      </NDialogProvider>
    </NMessageProvider>
  </NConfigProvider>
</template>
