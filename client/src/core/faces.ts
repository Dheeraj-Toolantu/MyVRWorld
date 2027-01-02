import type { FaceAudience, FacePack } from '../../../shared/face.ts';
import { net } from './net.ts';
import { changed, store } from './store.ts';

/** Keeps the player's own face on this device unless they choose otherwise, and fetches the faces others share. */
const KEY = (id: string) => `vv.face.${id}`, others = new Map<string, Promise<FacePack | null>>(); let mine: { id: string; pack: FacePack | null } | null = null;
export const myFace = (): FacePack | null => {
  const id = store.me?.id; if (!id) return null; let m = mine; if (!m || m.id !== id) { let pack: FacePack | null = null; try { pack = JSON.parse(localStorage.getItem(KEY(id)) ?? 'null'); } catch { /* damaged: start again */ } m = mine = { id, pack }; const slot = m; if (!pack && store.me.face) void net.get('/me/face').then((r) => { if (mine === slot && !slot.pack) { slot.pack = r.pack; changed('me'); } }).catch(() => {}); }
  return m.pack;
};
const keep = (pack: FacePack | null) => { const id = store.me.id; mine = { id, pack }; try { if (pack) localStorage.setItem(KEY(id), JSON.stringify(pack)); else localStorage.removeItem(KEY(id)); } catch { /* storage is full or off: the face lasts until the page closes */ } changed('me'); };
export const audience = (): FaceAudience | 'device' => store.me?.face?.audience ?? 'device';
/** A new photo always starts private, whatever the last one was set to. */
export async function wearFace(pack: FacePack): Promise<void> { if (store.me.face) { await net.del('/me/face'); store.me.face = null; } keep(pack); }
export async function removeFace(): Promise<void> { if (store.me.face) { await net.del('/me/face'); store.me.face = null; } keep(null); }
export async function shareFace(to: FaceAudience | 'device'): Promise<void> { const pack = myFace(); if (!pack) return; store.me.face = to === 'device' ? (await net.del('/me/face'), null) : await net.put('/me/face', { audience: to, pack }); keep(pack); }
export const forgetFace = (): void => { if (store.me?.id) localStorage.removeItem(KEY(store.me.id)); mine = null; };
export const faceFor = (id: string, version: string): Promise<FacePack | null> => { const k = `${id}:${version}`; let p = others.get(k); if (!p) { p = net.get(`/players/${id}/face?v=${version}`).then((r) => r.pack as FacePack, () => { others.delete(k); return null; }); others.set(k, p); while (others.size > 60) others.delete(others.keys().next().value!); } return p; };
