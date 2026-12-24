import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    proxy: {
      '/api/jewellery-prep': {
        target: process.env.VITE_JEWELLERY_API_URL || 'http://127.0.0.1:8765',
        changeOrigin: true,
      },
    },
  },
});
