import path from 'node:path';
import { defineConfig } from 'vite';
export default defineConfig({
  root: 'client',
  build: { outDir: '../dist/client', emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 1200, target: 'es2022', rollupOptions: { input: { main: path.resolve('client/index.html'), admin: path.resolve('client/admin.html') } } },
  server: { port: 5173, proxy: { '/api': 'http://localhost:8080', '/ws': { target: 'ws://localhost:8080', ws: true } } },
});
