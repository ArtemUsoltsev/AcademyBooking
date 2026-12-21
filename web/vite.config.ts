import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Інтерфейс живе під /booking/ (так само на демо-стенді). API — /booking/api, у розробці проксі на прототипний бекенд.
export default defineConfig({
  base: '/booking/',
  plugins: [react()],
  server: {
    port: 5173,
    fs: { allow: ['..'] }, // токени, шрифти й іконки лежать у ../design
    proxy: { '/booking/api': 'http://localhost:8787', '/booking/healthz': 'http://localhost:8787' },
  },
  build: { outDir: 'dist', sourcemap: true },
});
