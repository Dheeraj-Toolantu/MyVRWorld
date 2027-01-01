import fs from 'node:fs';
import http, { type IncomingHttpHeaders } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { config } from '../server/config.ts';

/** Stands in for the map provider with a few saved tiles, so that tests never use the internet. Everything else is open sea. Call before `world()`. */
export const MUMBAI = { lat: 18.922, lon: 72.8347 }, KANPUR = { lat: 26.45, lon: 80.33 };
export interface FakeMap { seen: { url: string; headers: IncomingHttpHeaders }[]; down: boolean; close(): void }
export async function fakeMap(): Promise<FakeMap> {
  const dir = path.resolve(import.meta.dirname, 'fixtures/tiles'), cache = fs.mkdtempSync(path.join(os.tmpdir(), 'vv-tiles-')), m: FakeMap = { seen: [], down: false, close: () => { s.close(); fs.rmSync(cache, { recursive: true, force: true }); } };
  const s = http.createServer((q, r) => {
    m.seen.push({ url: q.url!, headers: q.headers }); if (m.down) { r.writeHead(500).end(); return; }
    if (q.url === '/planet') { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ tiles: [`${base}/{z}/{x}/{y}.pbf`] })); return; }
    const f = path.join(dir, `${q.url!.slice(1, -4).replaceAll('/', '-').replace(/[^\d-]/g, '')}.pbf`); if (fs.existsSync(f)) r.end(fs.readFileSync(f)); else r.writeHead(204).end();
  });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`; config.worldTiles = `${base}/planet`; config.dataDir = cache; return m;
}
