import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import SecretInput from './components/SecretInput.vue';
import router from './router';
import './styles/main.css';
import './styles/ui-foundation.css';

const app = createApp(App);
app.component('SecretInput', SecretInput);
app.use(createPinia()).use(router).mount('#app');
