import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';

const apiPort = loadEnv('development', '..', 'LIM_API_').LIM_API_PORT || '3001';

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:' + apiPort, changeOrigin: true },
    },
  },
});
