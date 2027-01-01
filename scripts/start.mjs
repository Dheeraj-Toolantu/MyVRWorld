import fs from 'node:fs';
if (!fs.existsSync('dist/server/main.js') || !fs.existsSync('dist/client/index.html')) { console.error('Nothing built yet. Run: npm run build'); process.exit(1); }
if (process.argv.includes('--https')) process.env.VV_HTTPS = '1';
await import('../dist/server/main.js');
