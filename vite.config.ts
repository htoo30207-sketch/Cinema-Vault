import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    port: 8080,
    strictPort: true,
    allowedHosts: ['.up.railway.app'],
    proxy: {
      '/api': { target: 'http://127.0.0.1:10000', changeOrigin: true },
      '/media': { target: 'http://127.0.0.1:10000', changeOrigin: true },
      '/source': { target: 'http://127.0.0.1:10000', changeOrigin: true },
      '/healthz': { target: 'http://127.0.0.1:10000', changeOrigin: true },
    },
  },
});
