import type { Quality } from '../gfx/stage.ts';
import { net } from './net.ts';

export const ACTIONS = { forward: ['Move forward', 'KeyW'], back: ['Move back', 'KeyS'], left: ['Move left', 'KeyA'], right: ['Move right', 'KeyD'], run: ['Run', 'ShiftLeft'], jump: ['Jump / handbrake', 'Space'], interact: ['Use / enter / exit', 'KeyE'], phone: ['Open phone', 'Tab'], map: ['Open map', 'KeyM'], missions: ['Missions', 'KeyJ'], chat: ['Chat', 'Enter'], emote: ['Emotes', 'KeyG'], camera: ['First / third person', 'KeyV'], stuck: ['Return to safe spot', 'KeyK'], rotate: ['Rotate (decorating)', 'KeyR'] } as const;
export type Action = keyof typeof ACTIONS;
export const DEFAULTS = {
  quality: (/OculusBrowser|Quest|Pico/i.test(navigator.userAgent) ? 'low' : 'medium') as Quality, sensitivity: 1, invertY: false, fov: 62, uiScale: 1, contrast: false, captions: true, reduceMotion: matchMedia('(prefers-reduced-motion: reduce)').matches, firstPerson: false,
  volMaster: 0.8, volMusic: 0.35, volFx: 0.9, vrMove: 'teleport', vrTurn: 'snap', vrVignette: 0.6, vrSeated: false, vrLeftHanded: false, breakMinutes: 60, notifySocial: true, notifyMissions: true, routeLine: true,
  keys: Object.fromEntries(Object.entries(ACTIONS).map(([k, v]) => [k, v[1]])) as Record<string, string>,
};
export type Settings = typeof DEFAULTS;
const KEY = 'vv.settings', subs: ((s: Settings) => void)[] = [];
const merge = (o: Partial<Settings> | null | undefined): Settings => { const s = structuredClone(DEFAULTS) as Settings; for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) if (o && typeof o[k] === typeof DEFAULTS[k]) (s as Record<string, unknown>)[k] = k === 'keys' ? { ...DEFAULTS.keys, ...o.keys } : o[k]; return s; };
let saved: Partial<Settings> | null = null; try { saved = JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { /* corrupted: use defaults */ }
export let settings = merge(saved);
let timer = 0, account = '';
/** Names the account whose latest change has not reached the server yet, so closing the page early cannot undo it. */
const UNSENT = 'vv.settings.unsent';
const send = async () => { const sent = settings; try { await net.put('/me/settings', sent); if (sent === settings) localStorage.removeItem(UNSENT); } catch { /* sent again at the next start */ } };
/** Applies at once, keeps a copy in this browser, and stores it on the account. */
export function setSettings(p: Partial<Settings>, sync = true): void {
  settings = merge({ ...settings, ...p }); localStorage.setItem(KEY, JSON.stringify(settings)); subs.forEach((f) => f(settings));
  clearTimeout(timer); if (sync && net.hasSession) { if (account) localStorage.setItem(UNSENT, account); timer = window.setTimeout(() => void send(), 600); }
}
export const onSettings = (f: (s: Settings) => void) => { subs.push(f); f(settings); };
export const adoptServer = (o: object, id: string) => { account = id; if (localStorage.getItem(UNSENT) === id) setSettings({}); else if (Object.keys(o).length) setSettings(o as Partial<Settings>, false); else setSettings({}); };
export const keyLabel = (a: Action) => { const c = settings.keys[a]; return c.replace(/^(Key|Digit)/, '').replace('ShiftLeft', 'Shift').replace('ControlLeft', 'Ctrl').replace('Arrow', ''); };
