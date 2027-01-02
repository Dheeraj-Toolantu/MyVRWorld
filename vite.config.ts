import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
/** Serves the face tracker from this site, and disconnects the usage log it would otherwise send to its maker. */
const WASM = path.resolve('node_modules/@mediapipe/tasks-vision/wasm'), FILES = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'], LOG = 'https://odml.pa.googleapis.com/v1/log';
const faceTracker = (): Plugin => ({
  name: 'face-tracker', enforce: 'pre',
  transform(code, id) { if (!id.includes('tasks-vision')) return null; if (!code.includes(LOG)) throw new Error('The face tracker changed where it logs to: check vite.config.ts'); return { code: code.replaceAll(LOG, 'data:,'), map: null }; },
  configureServer(s) { s.middlewares.use('/vendor/face', (q, r, next) => { const f = FILES.find((n) => q.url?.split('?')[0] === `/${n}`); if (!f) return next(); r.setHeader('content-type', f.endsWith('.js') ? 'text/javascript' : 'application/wasm'); fs.createReadStream(path.join(WASM, f)).pipe(r); }); },
  closeBundle() { const out = path.resolve('dist/client/vendor/face'); fs.mkdirSync(out, { recursive: true }); for (const f of FILES) fs.copyFileSync(path.join(WASM, f), path.join(out, f)); },
});
export default defineConfig({
  root: 'client', plugins: [faceTracker()], optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
  build: { outDir: '../dist/client', emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 1200, target: 'es2022', rollupOptions: { input: { main: path.resolve('client/index.html'), admin: path.resolve('client/admin.html') } } },
  server: { port: 5173, proxy: { '/api': 'http://localhost:8080', '/ws': { target: 'ws://localhost:8080', ws: true } } },
});
