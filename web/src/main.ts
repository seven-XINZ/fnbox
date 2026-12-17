import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import SecretInput from './components/SecretInput.vue';
import SecretTextarea from './components/SecretTextarea.vue';
import router from './router';
import { setUnauthorizedHandler } from './api/client';
import { useSessionStore } from './stores/session';
import './styles/main.css';
import './styles/ui-foundation.css';

const app = createApp(App);
const pinia = createPinia();

app.component('SecretInput', SecretInput);
app.component('SecretTextarea', SecretTextarea);
app.use(pinia);

setUnauthorizedHandler(() => {
  useSessionStore(pinia).markUnauthorized();
});

app.use(router).mount('#app');
