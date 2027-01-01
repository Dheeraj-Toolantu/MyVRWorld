import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from './app.ts';
import { MemoryCache, RedisCache } from './cache.ts';
import { config } from './config.ts';
import { Db } from './db.ts';
import { seed } from './seed.ts';

/** Self-signed certificate for trying a headset over the local network (WebXR needs HTTPS). */
async function localCert() {
  const file = path.join(config.dataDir, 'tls.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')) as { key: string; cert: string };
  const { generate } = await import('selfsigned');
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4').map((i) => i!.address);
  const c = await generate([{ name: 'commonName', value: 'virtualverse.local' }], { keySize: 2048, extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, ...ips.map((ip) => ({ type: 7 as const, ip }))] }] });
  const out = { key: c.private, cert: c.cert };
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out), { mode: 0o600 });
  return out;
}
const db = await Db.open(config.databaseUrl, path.join(config.dataDir, 'db'));
await db.migrate();
await seed(db);
const cache = config.redisUrl ? new RedisCache(config.redisUrl) : new MemoryCache();
const { app } = await buildApp(db, cache, { https: config.https ? await localCert() : undefined });
await app.listen({ port: config.port, host: config.host });
const scheme = config.https ? 'https' : 'http';
console.log(`\n  VirtualVerse is running: ${scheme}://localhost:${config.port}`);
if (config.https) for (const i of Object.values(os.networkInterfaces()).flat()) if (i?.family === 'IPv4' && !i.internal) console.log(`  On your headset:        https://${i.address}:${config.port}  (accept the certificate warning)`);
console.log(`  Database: ${db.kind}${config.redisUrl ? ', Redis connected' : ''}\n`);
let closing = false;
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, async () => { if (closing) return; closing = true; await app.close(); await cache.close(); await db.close(); process.exit(0); });
