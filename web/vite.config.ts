import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Інтерфейс живе під /booking/ (так само на демо-стенді). API — /booking/api, у розробці проксі на прототипний бекенд.
// API_PORT — інший сервер для проксі (кілька копій для перевірок), за замовчуванням 8787.
const api = `http://localhost:${process.env.API_PORT ?? 8787}`;
export default defineConfig({
  base: '/booking/',
  plugins: [react()],
  server: {
    port: 5173,
    fs: { allow: ['..'] }, // токени, шрифти й іконки лежать у ../design
    proxy: { '/booking/api': api, '/booking/healthz': api },
  },
  build: { outDir: 'dist' }, // без карт коду: на стенді вони вдвічі збільшували б викладку
});
