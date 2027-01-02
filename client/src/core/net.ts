import type { C2S, S2C } from '../../../shared/protocol.ts';

export class ApiError extends Error { constructor(public status: number, public code: string, message: string, public details?: { path: string; message: string }[]) { super(message); } }
type Any = any; // eslint-disable-line
interface Session { accessToken: string; refreshToken: string }
const KEY = 'vv.session';

/** REST client. The refresh token stays in this browser only; the access token lives in memory. */
class Net {
  private access = ''; private refresh = localStorage.getItem(KEY) ?? ''; private renewing?: Promise<boolean>; onSignedOut: () => void = () => {};
  get hasSession(): boolean { return !!this.refresh; }
  get token(): string { return this.access; }
  setSession(s: Session | null): void { this.access = s?.accessToken ?? ''; this.refresh = s?.refreshToken ?? ''; if (this.refresh) localStorage.setItem(KEY, this.refresh); else localStorage.removeItem(KEY); }
  /** Swaps the refresh token for a fresh access token; concurrent callers share one request. */
  renew(): Promise<boolean> {
    this.renewing ??= (async () => {
      if (!this.refresh) return false;
      try { this.setSession(await this.raw('POST', '/auth/refresh', { refreshToken: this.refresh })); return true; }
      catch (e) { if (e instanceof ApiError && e.status === 401) { this.setSession(null); return false; } throw e; }
    })().finally(() => { this.renewing = undefined; });
    return this.renewing;
  }
  private async raw(method: string, path: string, body?: unknown, key?: string): Promise<Any> {
    let r: Response;
    try { r = await fetch(`/api/v1${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.access ? { authorization: `Bearer ${this.access}` } : {}), ...(key ? { 'idempotency-key': key } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); }
    catch { throw new ApiError(0, 'OFFLINE', 'The city cannot be reached. Check your connection and try again.'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(r.status, j.error?.code ?? 'ERROR', j.error?.message ?? 'Something went wrong.', j.error?.details);
    return j;
  }
  async call(method: string, path: string, body?: unknown, key?: string): Promise<Any> {
    if (!this.access && this.refresh && !path.startsWith('/auth/')) await this.renew();
    try { return await this.raw(method, path, body, key); }
    catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401 || path.startsWith('/auth/')) throw e;
      if (await this.renew()) return this.raw(method, path, body, key);
      this.onSignedOut(); throw e;
    }
  }
  async bytes(path: string): Promise<Uint8Array> {
    const go = () => fetch(`/api/v1${path}`, { headers: { authorization: `Bearer ${this.access}` } }); if (!this.access) await this.renew();
    let r = await go(); if (r.status === 401 && (await this.renew())) r = await go(); if (!r.ok) throw new ApiError(r.status, 'ERROR', 'The map could not be loaded.'); return new Uint8Array(await r.arrayBuffer());
  }
  /** Sends a file as it is. */
  async upload(path: string, file: Blob, type: string): Promise<Any> {
    const go = () => fetch(`/api/v1${path}`, { method: 'PUT', headers: { authorization: `Bearer ${this.access}`, 'content-type': type }, body: file }).catch(() => { throw new ApiError(0, 'OFFLINE', 'The upload was interrupted. Check your connection and try again.'); });
    if (!this.access) await this.renew(); let r = await go(); if (r.status === 401 && (await this.renew())) r = await go(); const j = await r.json().catch(() => ({})); if (!r.ok) throw new ApiError(r.status, j.error?.code ?? 'ERROR', r.status === 413 ? 'That file is too large.' : j.error?.message ?? 'The upload did not work. Please try again.'); return j;
  }
  get = (p: string) => this.call('GET', p);
  post = (p: string, b: unknown = {}) => this.call('POST', p, b);
  put = (p: string, b: unknown) => this.call('PUT', p, b);
  del = (p: string, b?: unknown) => this.call('DELETE', p, b);
  /** A valuable action. A dropped connection is retried with the same key, so it can never be charged twice. */
  async pay(p: string, b: unknown = {}): Promise<Any> {
    const key = newKey();
    for (let i = 0; ; i++) try { return await this.call('POST', p, b, key); } catch (e) { if (!(e instanceof ApiError) || e.status !== 0 || i >= 2) throw e; await new Promise((r) => setTimeout(r, 800 * (i + 1))); }
  }
  async logout(): Promise<void> { const t = this.refresh; this.setSession(null); if (t) await this.raw('POST', '/auth/logout', { refreshToken: t }).catch(() => {}); }
}
/** crypto.randomUUID needs a secure context, which a plain-HTTP LAN address is not. */
const newKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
export const net = new Net();

type Handler = (m: Any) => void;
/** Realtime connection with automatic reconnect and a server clock estimate. */
class Live {
  private ws?: WebSocket; private subs = new Map<string, Handler[]>(); private tries = 0; private stop = true; private timer = 0; offset = 0; ping = 0; connected = false;
  on<K extends S2C['t'] | 'up' | 'down'>(t: K, f: (m: K extends S2C['t'] ? Extract<S2C, { t: K }> : undefined) => void): void { const l = this.subs.get(t) ?? []; l.push(f as Handler); this.subs.set(t, l); }
  private emit(t: string, m?: Any): void { for (const f of this.subs.get(t) ?? []) f(m); }
  now(): number { return Date.now() + this.offset; }
  async open(vr = false): Promise<void> {
    this.stop = false; clearTimeout(this.timer);
    try { if (!net.token) { if (!(await net.renew())) return net.onSignedOut(); } } catch { return this.retry(); }
    const ws = (this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)); let denied = false;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', token: net.token, vr }));
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data) as S2C;
      if (m.t === 'welcome') { this.offset = m.now - Date.now(); this.tries = 0; this.connected = true; this.emit('up'); this.beat(); }
      if (m.t === 'pong') { const rtt = Date.now() - m.c; this.ping = this.ping ? this.ping * 0.8 + rtt * 0.2 : rtt; this.offset += (m.now + rtt / 2 - Date.now() - this.offset) * 0.3; }
      if (m.t === 'kicked') { this.stop = true; }
      if (m.t === 'denied' && !this.connected) denied = true;
      this.emit(m.t, m);
    };
    ws.onclose = () => { if (this.ws !== ws) return; const was = this.connected; this.connected = false; if (was) this.emit('down'); if (this.stop) return; if (denied) void net.renew().then((ok) => (ok ? this.retry() : net.onSignedOut()), () => this.retry()); else this.retry(); };
  }
  private beat(): void { const ws = this.ws; const f = () => { if (ws !== this.ws || ws?.readyState !== 1) return; this.send({ t: 'ping', c: Date.now() }); setTimeout(f, 4000); }; f(); }
  private retry(): void { clearTimeout(this.timer); if (!this.stop) this.timer = window.setTimeout(() => void this.open(), Math.min(15000, 600 * 2 ** this.tries++) * (0.8 + Math.random() * 0.4)); }
  send(m: C2S): void { if (this.ws?.readyState === 1 && this.connected) this.ws.send(JSON.stringify(m)); }
  close(): void { this.stop = true; clearTimeout(this.timer); this.ws?.close(); this.connected = false; }
}
export const live = new Live();
