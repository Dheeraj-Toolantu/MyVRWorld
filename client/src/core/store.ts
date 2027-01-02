import type { CabView, CourseView, JobView, Refresh } from '../../../shared/protocol.ts';
import { ApiError, live, net } from './net.ts';

type Any = any; // eslint-disable-line
/** Everything the interface shows, loaded from the server on demand. `undefined` = not loaded yet, which screens draw as loading. */
export const store = {
  me: undefined as Any, inventory: undefined as Any[] | undefined, catalogue: undefined as Any[] | undefined, properties: undefined as Any[] | undefined, vehicles: undefined as Any[] | undefined, fleet: undefined as Any[] | undefined, missions: undefined as Any, social: undefined as Any, business: undefined as Any, projects: undefined as Any[] | undefined, ledger: undefined as Any[] | undefined, events: undefined as Any, classes: undefined as Any[] | undefined,
  job: null as JobView | null, cab: null as CabView | null, course: null as CourseView | null, party: [] as { id: string; name: string }[], chat: [] as { ch: string; from?: string; name?: string; to?: string; text: string; at: number }[], unread: 0, errors: {} as Record<string, string>,
};
export type Key = 'me' | 'inventory' | 'catalogue' | 'properties' | 'vehicles' | 'fleet' | 'missions' | 'social' | 'business' | 'projects' | 'ledger' | 'events' | 'classes';
const SOURCE: Record<Key, () => Promise<unknown>> = {
  me: () => net.get('/me'), inventory: async () => (await net.get('/inventory')).items, catalogue: async () => { const out = []; for (let o: number | null = 0; o !== null;) { const r = await net.get(`/catalogue/items?limit=100&offset=${o}&availability=all`); out.push(...r.items); o = r.nextOffset; } return out; },
  properties: async () => (await net.get('/properties')).properties, vehicles: async () => (await net.get('/vehicles')).vehicles, fleet: async () => (await net.get('/vehicles/rentals')).vehicles, missions: () => net.get('/missions'), social: () => net.get('/social'), business: async () => (await net.get('/business')).business, projects: async () => (await net.get('/projects')).projects, ledger: async () => (await net.get('/wallet/ledger?limit=50')).entries, events: () => net.get('/events'), classes: async () => (await net.get('/classes')).classes,
};
const subs = new Set<(k: string) => void>(), busy = new Map<Key, Promise<void>>();
export const onStore = (f: (k: string) => void) => { subs.add(f); };
export const changed = (k: string) => { for (const f of subs) f(k); };
export function load(k: Key, force = false): Promise<void> {
  if (!force && (store as Any)[k] !== undefined) return Promise.resolve();
  const run = busy.get(k); if (run) return force ? run.then(() => load(k, true)) : run;
  const p = SOURCE[k]().then((v) => { (store as Any)[k] = v; delete store.errors[k]; }, (e: Error) => { store.errors[k] = e.message; }).finally(() => { busy.delete(k); changed(k); });
  busy.set(k, p); return p;
}
/** For screens: loads if needed and says whether the data is ready. */
export function need(...ks: Key[]): boolean { let ok = true; for (const k of ks) if ((store as Any)[k] === undefined) { ok = false; if (!store.errors[k]) void load(k); } return ok; }
export const errorOf = (...ks: Key[]) => ks.map((k) => store.errors[k]).find(Boolean);
const MAP: Record<Refresh, Key[]> = { wallet: ['me', 'ledger'], missions: ['missions', 'me'], inventory: ['inventory'], social: ['social'], properties: ['properties'], vehicles: ['vehicles', 'fleet'], job: [], cab: [], business: ['business'], me: ['me'], moments: [] };
const pending = new Set<Key>(); let timer = 0;
/** Coalesces refresh hints from the server so a burst becomes one request per resource. */
export function refresh(...ks: Key[]): void { ks.forEach((k) => (store as Any)[k] !== undefined && pending.add(k)); clearTimeout(timer); timer = window.setTimeout(() => { const l = [...pending]; pending.clear(); l.forEach((k) => void load(k, true)); }, 120); }
live.on('refresh', (m) => { refresh(...m.what.flatMap((w) => MAP[w])); if (m.what.includes('moments')) changed('moments'); });
live.on('job', (m) => { store.job = m.job && { ...m.job }; changed('job'); }); live.on('cab', (m) => { store.cab = m.cab && { ...m.cab }; changed('cab'); }); live.on('course', (m) => { store.course = m.course && { ...m.course }; changed('course'); }); live.on('party', (m) => { store.party = m.members; changed('party'); });
live.on('chat', (m) => { store.chat.push(m); if (store.chat.length > 200) store.chat.shift(); if (m.ch === 'dm' && m.from !== store.me?.id) store.unread++; changed('chat'); });
live.on('up', () => { store.job = null; store.cab = null; store.course = null; store.party = []; refresh(...(Object.keys(SOURCE) as Key[]).filter((k) => !['catalogue', 'classes'].includes(k))); changed('live'); }); live.on('down', () => changed('live'));
export function resetStore(): void { for (const k of Object.keys(SOURCE)) (store as Any)[k] = undefined; store.job = store.cab = store.course = null; store.party = []; store.chat = []; store.unread = 0; }
export const explain = (e: unknown) => (e instanceof ApiError ? (e.details?.[0]?.message ? `${e.message} ${e.details[0].message}` : e.message) : 'Something went wrong. Please try again.');
export const item = (id: string): Any => store.catalogue?.find((c) => c.id === id);
export const owned = (id: string): Any => store.inventory?.find((i) => i.itemId === id);
