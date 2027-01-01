import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import pg from 'pg';
import type { AddressInfo } from 'node:net';
import { buildApp, type Ctx } from '../server/app.ts';
import { MemoryCache, RedisCache, type Cache } from '../server/cache.ts';
import { Db } from '../server/db.ts';
import { post } from '../server/progress.ts';
import { seed } from '../server/seed.ts';
import type { S2C, Pose } from '../shared/protocol.ts';

type Any = any; // eslint-disable-line
export interface World { ctx: Ctx; url: string; db: Db; close(): Promise<void>; restart(): Promise<World> }
/** Real PostgreSQL when TEST_DATABASE_URL is set (a fresh database per file), otherwise embedded in memory. */
export async function world(existing?: { url?: string; drop: () => Promise<void> }, liteDir?: string): Promise<World> {
  const admin = process.env.TEST_DATABASE_URL;
  let dbUrl = existing?.url, drop = existing?.drop ?? (async () => {});
  if (admin && !existing) {
    const name = `vv_${randomUUID().replaceAll('-', '')}`;
    const c = new pg.Client(admin); await c.connect(); await c.query(`CREATE DATABASE ${name}`); await c.end();
    const u = new URL(admin); u.pathname = `/${name}`; dbUrl = u.toString();
    drop = async () => { const d = new pg.Client(admin); await d.connect(); await d.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); await d.end(); };
  }
  const db = await Db.open(dbUrl, liteDir);
  await db.migrate(); await seed(db);
  const cache: Cache = process.env.TEST_REDIS_URL ? new RedisCache(process.env.TEST_REDIS_URL) : new MemoryCache();
  const { app, ctx } = await buildApp(db, cache, { logLevel: 'error' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const stop = async () => { await app.close(); await cache.close(); await db.close(); };
  return { ctx, db, url: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`, close: async () => { await stop(); await drop(); }, restart: async () => { await stop(); return world({ url: dbUrl, drop }, liteDir); } };
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until<T>(f: () => T | Promise<T>, what = 'condition', ms = 8000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end;) { const r = await f(); if (r) return r as NonNullable<T>; await sleep(25); }
  throw new Error(`timed out waiting for ${what}`);
}
let n = 0;
export class Player {
  token = ''; refreshToken = ''; id = ''; name = ''; account = ''; recovery = ''; ws?: WebSocket; log: S2C[] = []; zone = ''; pose: Pose = [0, 0, 0, 0];
  constructor(public w: World) {}
  static async create(w: World, o: { ageBand?: string; level?: number; vc?: number; online?: boolean } = {}): Promise<Player> {
    const p = new Player(w);
    p.name = `Tester ${++n}${randomUUID().slice(0, 4)}`; p.account = `t${randomUUID().slice(0, 12)}`;
    const r = await p.api('POST', '/auth/register', { accountId: p.account, password: 'correct horse', displayName: p.name, ageBand: o.ageBand ?? 'adult', acceptTerms: true });
    if (r.status !== 200) throw new Error(JSON.stringify(r));
    p.token = r.body.accessToken; p.refreshToken = r.body.refreshToken; p.recovery = r.body.recoveryCode;
    p.id = (await p.api('GET', '/me')).body.id;
    if (o.level) await w.db.exec('UPDATE player_profiles SET level=$2 WHERE user_id=$1', [p.id, o.level]);
    if (o.vc) await w.db.tx((t) => post(t, p.id, o.vc!, 'test_grant', null, 'test'));
    if (o.online) await p.connect();
    return p;
  }
  async api(method: string, path: string, body?: unknown, key?: string | null): Promise<{ status: number; body: Any }> {
    const r = await fetch(`${this.w.url}/api/v1${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...(key === null ? {} : { 'idempotency-key': key ?? randomUUID() }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  }
  async connect(): Promise<void> {
    this.log = [];
    const ws = new WebSocket(`${this.w.url.replace('http', 'ws')}/ws`);
    this.ws = ws;
    ws.on('message', (d) => { const m = JSON.parse(String(d)) as S2C; this.log.push(m); if (m.t === 'welcome' || m.t === 'zone') { this.zone = m.zone; this.pose = m.pose; } if (m.t === 'fix') this.pose = m.pose; });
    await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
    this.send({ t: 'auth', token: this.token });
    await until(() => this.zone && this.log.some((m) => m.t === 'welcome'), 'welcome');
  }
  async disconnect(): Promise<void> { this.ws?.close(); await until(() => !this.w.ctx.hub.clients.has(this.id), 'disconnect'); }
  send(m: unknown): void { this.ws!.send(JSON.stringify(m)); }
  got<K extends S2C['t']>(t: K): Extract<S2C, { t: K }>[] { return this.log.filter((m) => m.t === t) as never; }
  /** Test shortcut: the server places the player, as a seat or door would. */
  place(x: number, z: number, y = 0, zone = 'city#1'): void { const c = this.w.ctx.hub.clients.get(this.id)!; c.zone = zone; c.pose = [x, y, z, 0]; c.near.clear(); this.zone = zone; this.pose = [x, y, z, 0]; }
  balance = async (): Promise<number> => (await this.api('GET', '/wallet')).body.balance;
  ledger = async (): Promise<Any[]> => this.w.db.rows('SELECT * FROM ledger_entries WHERE user_id=$1 ORDER BY id', [this.id]);
  inv = async (): Promise<Any[]> => (await this.api('GET', '/inventory')).body.items;
}
export async function befriend(a: Player, b: Player): Promise<void> { await a.api('POST', '/social/requests', { playerId: b.id }); await b.api('POST', `/social/requests/${a.id}/respond`, { accept: true }); }
