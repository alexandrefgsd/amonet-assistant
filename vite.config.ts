import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

export default defineConfig({
  root: 'frontend',
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'frontend/src'),
    },
  },
  server: {
    port: 5174,
    proxy: {
      '/api': 'http://localhost:3334',
      '/whatsapp-qr': 'http://localhost:3334',
    },
  },
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist-frontend'),
    emptyOutDir: true,
  },
});
