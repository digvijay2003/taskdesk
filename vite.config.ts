import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: 'web',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    // where.html: the desktop app's own first screen where it has no service (Windows, web/where.tsx).
    rollupOptions: { input: { main: fileURLToPath(new URL('web/index.html', import.meta.url)), where: fileURLToPath(new URL('web/where.html', import.meta.url)) } },
  },
  server: {
    port: 5271,
    proxy: {
      '/api': { target: 'http://127.0.0.1:5270', headers: { host: '127.0.0.1:5270' } },
      '/ws': { target: 'ws://127.0.0.1:5270', ws: true },
      '/pty': { target: 'ws://127.0.0.1:5270', ws: true },
    },
  },
});
