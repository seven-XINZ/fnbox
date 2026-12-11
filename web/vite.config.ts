import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root,
  base: '/app/fnbox/',
  plugins: [vue()],
  build: {
    outDir: path.resolve(root, '../app/server/public'),
    emptyOutDir: false,
    sourcemap: false,
    chunkSizeWarningLimit: 1800,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]'
      }
    }
  },
  server: {
    port: 18623,
    proxy: {
      '/app/fnbox/api': {
        target: 'http://127.0.0.1:18622',
        changeOrigin: true
      }
    }
  }
});
