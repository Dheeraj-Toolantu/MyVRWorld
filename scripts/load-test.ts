/** Concurrent players against a running server: npm run test:load -- [url] [players] [seconds]. Start the server with RATE_SCALE=50, since every player here shares one address. */
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
const [url = 'http://localhost:8080', count = '100', secs = '45'] = process.argv.slice(2), N = Number(count), T = Number(secs) * 1000, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Any = any; // eslint-disable-line
const http: number[] = [], rtt: number[] = [], gaps: number[] = []; let fixes = 0, errors = 0, bytes = 0, drops = 0, buys = 0;
async function api(token: string, method: string, path: string, body?: unknown): Promise<Any> {
  const t = performance.now(), r = await fetch(`${url}/api/v1${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), 'idempotency-key': randomUUID() }, body: body === undefined ? undefined : JSON.stringify(body) });
  http.push(performance.now() - t); const j = await r.json(); if (r.status >= 500 || r.status === 429) errors++; return { status: r.status, body: j };
}
async function bot(i: number, end: number): Promise<void> {
  const id = randomUUID().slice(0, 12), { body } = await api('', 'POST', '/auth/register', { accountId: `load${id}`, password: 'load test only', displayName: `Load ${id.slice(0, 6)}`, ageBand: 'adult', acceptTerms: true }), token = body.accessToken as string; if (!token) { errors++; return; }
  let turn = false, p = [0, 0, 0, 0], zone = '', last = 0, closing = false; const ws = new WebSocket(`${url.replace('http', 'ws')}/ws`), send = (m: unknown) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
  ws.on('open', () => send({ t: 'auth', token })); ws.on('error', () => { errors++; }); ws.on('close', () => { if (!closing) drops++; });
  ws.on('message', (d: Buffer) => { bytes += d.length; const m = JSON.parse(String(d)); if (m.t === 'welcome' || m.t === 'zone') { zone = m.zone; p = [...m.pose]; } else if (m.t === 'fix') { fixes++; p = [...m.pose]; turn = true; } else if (m.t === 'pong') rtt.push(performance.now() - m.c); else if (m.t === 'snap') { const t = performance.now(); if (last) gaps.push(t - last); last = t; } });
  for (let k = 0; k < 100 && !zone; k++) await sleep(50); send({ t: 'leave' }); await sleep(500); let a = (i / N) * 7, n = 0; 
  while (Date.now() < end) { a += turn ? 2 + Math.random() * 2 : (Math.random() - 0.5) * 0.3; turn = false; p[3] = a; if (zone.startsWith('city')) { p[0] -= Math.sin(a) * 0.45; p[2] -= Math.cos(a) * 0.45; } send({ t: 'move', p, a: 0 }); if (n % 20 === i % 20) send({ t: 'ping', c: performance.now() }); if (n % 50 === i % 50) { await api(token, 'GET', ['/me', '/missions', '/properties', '/catalogue/items'][n % 4]); } if (n === 60 + (i % 40)) { const r = await api(token, 'POST', '/wallet/purchase', { itemId: 'top-breton' }); if (r.status === 200) buys++; } n++; await sleep(100); }
  closing = true; ws.close();
}
const q = (l: number[], k: number) => { const s = [...l].sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * k))] * 10) / 10 : 0; };
const ramp = Math.min(10000, N * 60), start = Date.now(), end = start + ramp + T, all = Array.from({ length: N }, async (_, i) => { await sleep((i / N) * ramp); await bot(i, end).catch((e) => { errors++; console.error((e as Error).message); }); });
await sleep(ramp + T / 2); const metrics = await fetch(`${url}/metrics`).then((r) => r.text()).catch(() => ''); await Promise.all(all); const s = (Date.now() - start) / 1000;
console.log(JSON.stringify({ players: N, seconds: Math.round(s), httpMs: { p50: q(http, 0.5), p95: q(http, 0.95), p99: q(http, 0.99), n: http.length }, socketRttMs: { p50: q(rtt, 0.5), p95: q(rtt, 0.95), p99: q(rtt, 0.99) }, snapshotGapMs: { p50: q(gaps, 0.5), p95: q(gaps, 0.95), p99: q(gaps, 0.99) }, kbPerPlayerPerSecond: Math.round((bytes / N / s / 1024) * 10) / 10, corrections: fixes, purchases: buys, errors, unexpectedDisconnects: drops }, null, 1));
console.log(metrics.split('\n').filter((l) => /tick|rss|players/.test(l) && !l.startsWith('#')).join('\n')); process.exit(errors || drops ? 1 : 0);
