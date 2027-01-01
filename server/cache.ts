import { Redis } from 'ioredis';

/** Short-lived shared state: rate limits and presence. Redis when configured, otherwise in-process. */
export interface Cache {
  /** Increment a counter that resets `ttl` seconds after its first hit. */
  hit(key: string, ttl: number): Promise<number>;
  set(key: string, value: string, ttl: number): Promise<void>;
  getMany(keys: string[]): Promise<(string | null)[]>;
  del(key: string): Promise<void>;
  close(): Promise<void>;
}
export class MemoryCache implements Cache {
  private m = new Map<string, { v: string; exp: number }>();
  private timer = setInterval(() => { const n = Date.now(); for (const [k, e] of this.m) if (e.exp < n) this.m.delete(k); }, 30000).unref();
  private live(k: string) { const e = this.m.get(k); return e && e.exp > Date.now() ? e : undefined; }
  async hit(k: string, ttl: number) {
    const e = this.live(k);
    if (!e) { this.m.set(k, { v: '1', exp: Date.now() + ttl * 1000 }); return 1; }
    e.v = String(Number(e.v) + 1);
    return Number(e.v);
  }
  async set(k: string, v: string, ttl: number) { this.m.set(k, { v, exp: Date.now() + ttl * 1000 }); }
  async getMany(keys: string[]) { return keys.map((k) => this.live(k)?.v ?? null); }
  async del(k: string) { this.m.delete(k); }
  async close() { clearInterval(this.timer); }
}
export class RedisCache implements Cache {
  private r: Redis;
  constructor(url: string) { this.r = new Redis(url, { keyPrefix: 'vv:', maxRetriesPerRequest: 2 }); this.r.on('error', () => { /* surfaced by failing commands and /healthz */ }); }
  async hit(k: string, ttl: number) {
    const res = await this.r.multi().set(k, 0, 'EX', ttl, 'NX').incr(k).exec();
    return Number(res?.[1]?.[1] ?? 1);
  }
  async set(k: string, v: string, ttl: number) { await this.r.set(k, v, 'EX', ttl); }
  async getMany(keys: string[]) { return keys.length ? this.r.mget(keys) : []; }
  async del(k: string) { await this.r.del(k); }
  async close() { await this.r.quit(); }
}
