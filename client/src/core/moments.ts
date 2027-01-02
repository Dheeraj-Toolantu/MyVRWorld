import { PHOTO_PX, VIDEO_MAX, VIDEO_SECONDS, type Moment, type MomentAudience, type MomentTab, type Pin, type Reaction } from '../../../shared/moments.ts';
import { ApiError, net } from './net.ts';
import { changed } from './store.ts';

/** Feeds as the server sent them, by tab, or by player as "user:id". */
export interface Feed { list: Moment[]; more: boolean; theme?: { name: string; text: string }; busy?: boolean; error?: string }
const feeds = new Map<string, Feed>(), known = new Map<string, Moment>();
const keep = (m: Moment) => { const o = known.get(m.id); if (o) { for (const k of Object.keys(o) as (keyof Moment)[]) if (!(k in m)) delete o[k]; return Object.assign(o, m); } known.set(m.id, m); return m; };
export function feed(key: string): Feed { let f = feeds.get(key); if (!f) { f = { list: [], more: false }; feeds.set(key, f); void more(key); } return f; }
export async function more(key: string): Promise<void> {
  const f = feed(key); if (f.busy) return; f.busy = true; delete f.error; const last = f.list.at(-1)?.id, q = key.startsWith('user:') ? `user=${key.slice(5)}` : `tab=${key as MomentTab}`;
  try { const r = await net.get(`/moments?${q}${last ? `&before=${last}` : ''}`); f.list.push(...(r.moments as Moment[]).map(keep)); f.more = r.more; f.theme = r.theme; } catch (e) { f.error = (e as Error).message; } f.busy = false; changed('moments-feed');
}
/** Feeds are read again the next time they are opened. */
export const forgetFeeds = (): void => { feeds.clear(); known.clear(); };
export const moment = (id: string): Moment | undefined => known.get(id);
export async function fetchMoment(id: string): Promise<Moment> { const m = keep(await net.get(`/moments/${id}`)); changed('moments-feed'); return m; }
export async function react(m: Moment, kind: Reaction): Promise<void> { keep(await net.put(`/moments/${m.id}/reaction`, { kind: m.my === kind ? null : kind })); changed('moments-feed'); }
export async function setAudience(m: Moment, audience: MomentAudience): Promise<void> { keep(await net.put(`/moments/${m.id}`, { audience })); changed('moments-feed'); }
export async function remove(id: string): Promise<void> { await net.del(`/moments/${id}`); known.delete(id); for (const f of feeds.values()) f.list = f.list.filter((m) => m.id !== id); changed('moments'); }
export const pinsHere = async (): Promise<Pin[]> => (await net.get('/moments/near')).pins;
export const topMoments = async (): Promise<Moment[]> => (await net.get('/moments/top')).moments;

// ------------------------------------------------------------------ making one
export interface Draft { kind: 'photo' | 'video'; /** the picture, or the still of a video, before any filter */ pic: HTMLCanvasElement; file?: Blob; url?: string }
/** Drawing a picture again leaves its camera, date and location data behind. */
export function toCanvas(s: CanvasImageSource, w: number, h: number): HTMLCanvasElement { const k = Math.min(1, PHOTO_PX / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.max(16, Math.round(w * k)); c.height = Math.max(16, Math.round(h * k)); const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(s, 0, 0, c.width, c.height); return c; }
function still(file: Blob): Promise<Draft> {
  return new Promise((done, fail) => {
    const v = document.createElement('video'), url = URL.createObjectURL(file), no = (m: string) => { clearTimeout(late); URL.revokeObjectURL(url); fail(new ApiError(0, 'FILE', m)); }, late = setTimeout(() => no('This video could not be opened. Please try an MP4.'), 20000); v.muted = true; v.playsInline = true; v.preload = 'auto';
    v.onerror = () => no('This browser cannot play that video. Please try an MP4.'); let asked = false;
    v.onloadeddata = () => { if (asked) return; asked = true; if (Number.isFinite(v.duration) && v.duration > VIDEO_SECONDS + 1) { no(`Videos can be up to ${VIDEO_SECONDS} seconds long. This one is ${Math.round(v.duration)}.`); return; } v.currentTime = Math.min(0.4, (Number.isFinite(v.duration) ? v.duration : 1) / 3); };
    v.onseeked = () => { clearTimeout(late); if (!v.videoWidth) { no('There is no picture in that video.'); return; } const pic = toCanvas(v, v.videoWidth, v.videoHeight); v.onerror = null; v.removeAttribute('src'); done({ kind: 'video', pic, file, url }); }; v.src = url;
  });
}
export async function readFile(file: File): Promise<Draft> {
  if (file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(file.name)) { if (file.size > VIDEO_MAX) throw new ApiError(0, 'FILE', `Videos can be up to ${VIDEO_MAX / 1048576} MB. This one is ${Math.round(file.size / 1048576)} MB.`); return still(file); }
  const b = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new ApiError(0, 'FILE', 'That file is not a picture this browser can open.'); }); const pic = toCanvas(b, b.width, b.height); b.close(); return { kind: 'photo', pic };
}
/** Looks, as plain arithmetic on each pixel, so they are the same in every browser. */
export const LOOKS: Record<string, [string, ((r: number, g: number, b: number) => [number, number, number]) | null]> = {
  none: ['Original', null], warm: ['Warm', (r, g, b) => [r * 1.1 + 10, g * 1.02 + 4, b * 0.86]], cool: ['Cool', (r, g, b) => [r * 0.88, g * 1.0 + 2, b * 1.1 + 10]],
  mono: ['Mono', (r, g, b) => { const l = (r * 0.3 + g * 0.59 + b * 0.11 - 128) * 1.15 + 130; return [l, l, l]; }], dusk: ['Dusk', (r, g, b) => { const l = (r * 0.3 + g * 0.59 + b * 0.11) / 255; return [r * 0.72 + l * 92, g * 0.72 + l * 48, b * 0.72 + 58 - l * 8]; }],
  pop: ['Pop', (r, g, b) => { const l = r * 0.3 + g * 0.59 + b * 0.11; return [l + (r - l) * 1.5, l + (g - l) * 1.5, l + (b - l) * 1.5]; }],
};
const done = new WeakMap<HTMLCanvasElement, Map<string, HTMLCanvasElement>>();
export function looked(pic: HTMLCanvasElement, look: string): HTMLCanvasElement {
  const f = LOOKS[look]?.[1]; if (!f) return pic; let m = done.get(pic); if (!m) done.set(pic, (m = new Map())); let c = m.get(look); if (c) return c; c = document.createElement('canvas'); c.width = pic.width; c.height = pic.height; const g = c.getContext('2d')!; g.drawImage(pic, 0, 0); const d = g.getImageData(0, 0, c.width, c.height), p = d.data; for (let i = 0; i < p.length; i += 4) { const q = f(p[i], p[i + 1], p[i + 2]); p[i] = q[0]; p[i + 1] = q[1]; p[i + 2] = q[2]; } g.putImageData(d, 0, 0); m.set(look, c); return c;
}
export async function share(d: Draft, o: { look: string; audience: MomentAudience; caption: string; theme: boolean; pin: boolean }): Promise<string> {
  const c = d.kind === 'photo' ? looked(d.pic, o.look) : d.pic; const { id } = await net.post('/moments', { kind: d.kind, audience: o.audience, caption: o.caption.trim(), theme: o.theme, pin: o.pin, photo: c.toDataURL('image/jpeg', 0.86).split(',')[1] });
  if (d.file) { const webm = /webm/.test(d.file.type) || new TextDecoder('latin1').decode(await d.file.slice(0, 4).arrayBuffer()) === '\x1aE\xdf\xa3'; await net.upload(`/moments/${id}/video`, d.file, webm ? 'video/webm' : 'video/mp4'); }
  feeds.clear(); changed('moments'); return id;
}
