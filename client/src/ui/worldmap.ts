import { decode, mercator, nameOf, polygons, toGlobe, unmercator, zoneOrigin, type Origin } from '../../../shared/geo.ts';
import type { Vec2 } from '../../../shared/world.ts';
import { net } from '../core/net.ts';
import { game } from '../play/api.ts';
import { ui } from './ui.ts';

/** World map drawn from the same tiles the 3D city is built from. Zoom n shows the whole world 512 * 2^n pixels wide. */
export interface WorldView { lat: number; lon: number; zoom: number }
export const CREDIT = '© OpenStreetMap contributors, OpenMapTiles, OpenFreeMap. Place names: GeoNames (CC BY 4.0).';
interface Tile { img?: HTMLCanvasElement; names: { x: number; y: number; name: string; rank: number; big: boolean }[]; failed?: number }
const tiles = new Map<string, Tile>(), SIZE = 1024;
const ROADS: [RegExp, string, number][] = [[/^(path|track)$/, '#d9cbb0', 2], [/^rail$/, '#a7a29a', 2], [/^(service|minor)$/, '#ffffff', 7], [/^(tertiary|secondary)$/, '#ffffff', 11], [/^(primary|trunk)$/, '#f6d98e', 13], [/^motorway$/, '#eeb26b', 14]];
function paint(data: Uint8Array, z: number): Tile {
  const c = document.createElement('canvas'); c.width = c.height = SIZE; const g = c.getContext('2d')!, t = decode(data), out: Tile = { img: c, names: [] }; g.fillStyle = z < 8 ? '#e7e5d2' : '#ebe7da'; g.fillRect(0, 0, SIZE, SIZE); if (!t) { g.fillStyle = '#a9d3dc'; g.fillRect(0, 0, SIZE, SIZE); return out; }
  const all = (layer: string, f: (q: import('@mapbox/vector-tile').VectorTileFeature, c: string) => void) => { const l = t.layers[layer]; if (l) for (let i = 0; i < l.length; i++) { const q = l.feature(i); f(q, String(q.properties.class ?? '')); } }, s = SIZE / (Object.values(t.layers)[0]?.extent ?? 4096);
  const fill = (layer: string, col: (c: string) => string | null) => all(layer, (q, k) => { const f = col(k); if (!f || q.type !== 3) return; g.beginPath(); for (const p of polygons(q)) for (const r of p) { r.forEach(([x, y], i) => (i ? g.lineTo(x * s, y * s) : g.moveTo(x * s, y * s))); g.closePath(); } g.fillStyle = f; g.fill('evenodd'); });
  const line = (q: import('@mapbox/vector-tile').VectorTileFeature, col: string, w: number) => { g.beginPath(); for (const l of q.loadGeometry()) l.forEach((p, i) => (i ? g.lineTo(p.x * s, p.y * s) : g.moveTo(p.x * s, p.y * s))); g.strokeStyle = col; g.lineWidth = w; g.stroke(); };
  fill('landcover', (k) => ({ wood: '#c3d8a8', grass: '#d3e2b8', sand: '#f1e4c0', ice: '#f7fafa' })[k] ?? null); fill('park', () => 'rgba(180,212,150,.35)'); fill('water', () => '#a9d3dc'); g.lineCap = g.lineJoin = 'round';
  all('boundary', (q) => { if (Number(q.properties.admin_level) <= (z < 5 ? 2 : 4) && !q.properties.maritime) line(q, q.properties.admin_level === 2 ? '#8d8391' : '#c3b9c4', q.properties.admin_level === 2 ? 3 : 1.5); });
  const k = z >= 14 ? 1 : z >= 12 ? 0.5 : 0.28; if (z >= 12) all('transportation', (q, c2) => { const r = ROADS.find(([e]) => e.test(c2)); if (r && r[2] > 5 && q.type === 2) line(q, '#c8c1b0', r[2] * k + 2); });
  for (const [e, col, w] of ROADS) all('transportation', (q, c2) => { if (e.test(c2) && q.type === 2 && q.properties.brunnel !== 'tunnel' && (z > 7 || w > 12)) line(q, col, Math.max(1, w * k)); }); fill('building', () => '#cfc4b3');
  all('place', (q, c2) => { const p = q.loadGeometry()[0]?.[0], name = nameOf(q.properties); if (p && name && !['continent'].includes(c2)) out.names.push({ x: p.x * s / SIZE, y: p.y * s / SIZE, name, rank: Number(q.properties.rank ?? 20) + ({ country: 0, state: 8, city: 2, town: 10, suburb: 14, village: 16 } as Record<string, number>)[c2] || 24, big: c2 === 'country' || c2 === 'city' }); }); return out;
}
function tile(z: number, x: number, y: number): Tile {
  const key = `${z}/${x}/${y}`; let t = tiles.get(key); if (t && !(t.failed && Date.now() - t.failed > 8000)) { tiles.delete(key); tiles.set(key, t); return t; }
  t = { names: [] }; tiles.set(key, t); const slot = t; void net.bytes(`/world/tiles/${key}`).then((d) => { Object.assign(slot, paint(d, z), { failed: undefined }); }).catch(() => { slot.failed = Date.now(); }).finally(() => ui.redraw());
  while (tiles.size > 48) tiles.delete(tiles.keys().next().value!); return t;
}
export const pixels = (v: WorldView, w: number, h: number, p: Origin): Vec2 => { const S = 512 * 2 ** v.zoom, a = mercator(v), b = mercator(p); let dx = b[0] - a[0]; if (dx > 0.5) dx--; if (dx < -0.5) dx++; return [w / 2 + dx * S, h / 2 + (b[1] - a[1]) * S]; };
export const fromPixels = (v: WorldView, w: number, h: number, px: number, py: number): Origin => { const S = 512 * 2 ** v.zoom, a = mercator(v); return unmercator(a[0] + (px - w / 2) / S, Math.min(0.999, Math.max(0.001, a[1] + (py - h / 2) / S))); };
/** Returns false while parts are still loading. */
export function drawWorld(g: CanvasRenderingContext2D, w: number, h: number, v: WorldView, labels = true): boolean {
  g.fillStyle = '#dfe3dc'; g.fillRect(0, 0, w, h); const z = Math.max(0, Math.min(14, Math.round(v.zoom))), n = 2 ** z, px = 512 * 2 ** (v.zoom - z), [mx, my] = mercator(v), left = mx * n - w / 2 / px, top = my * n - h / 2 / px, names: { a: number; b: number; name: string; rank: number; big: boolean }[] = []; let ready = true;
  for (let y = Math.max(0, Math.floor(top)); y < Math.min(n, top + h / px); y++) for (let x = Math.floor(left); x < left + w / px; x++) { const t = tile(z, ((x % n) + n) % n, y), X = (x - left) * px, Y = (y - top) * px; if (t.img) g.drawImage(t.img, X, Y, px + 0.6, px + 0.6); else ready = false; for (const q of t.names) names.push({ a: X + q.x * px, b: Y + q.y * px, name: q.name, rank: q.rank, big: q.big }); }
  if (labels) { const used: [number, number, number, number][] = []; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; for (const q of names.sort((a, b) => a.rank - b.rank)) { g.font = `${q.big ? 700 : 600} ${q.big ? 14 : 12}px "Figtree Variable", sans-serif`; const W = g.measureText(q.name).width / 2 + 6, r: [number, number, number, number] = [q.a - W, q.b - 11, q.a + W, q.b + 11]; if (r[0] < 0 || r[2] > w || r[1] < 0 || r[3] > h || used.some((u) => u[0] < r[2] && u[2] > r[0] && u[1] < r[3] && u[3] > r[1])) continue; used.push(r); g.lineWidth = 3.5; g.strokeStyle = '#ffffffdd'; g.strokeText(q.name, q.a, q.b); g.fillStyle = '#14212b'; g.fillText(q.name, q.a, q.b); } }
  return ready;
}
/** Places only the player's own client knows: them, people nearby, their pin and the current delivery. */
export function drawPeople(g: CanvasRenderingContext2D, w: number, h: number, v: WorldView, job?: { x: number; z: number } | null): void {
  const o = zoneOrigin(game.zone); if (!o) return; const P = (x: number, z: number) => pixels(v, w, h, toGlobe(o, x, z)), dot = (x: number, z: number, c: string, r: number, t = '') => { const [a, b] = P(x, z); g.beginPath(); g.arc(a, b, r, 0, 7); g.fillStyle = c; g.fill(); g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke(); if (t) { g.fillStyle = '#fff'; g.font = `700 ${r * 1.3}px "Figtree Variable", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, a, b + 0.5); } };
  for (const q of game.others()) dot(q.x, q.z, q.friend ? '#c8548f' : '#6b7a85', 5); if (job) dot(job.x, job.z, '#8a5fc0', 9, '▼'); if (game.pin) dot(game.pin.x, game.pin.z, '#b07a00', 9, '◎');
  const me = game.cityPose(), [a, b] = P(me.x, me.z); g.save(); g.translate(a, b); g.rotate(-me.yaw); g.beginPath(); g.moveTo(0, -11); g.lineTo(8, 9); g.lineTo(0, 4.5); g.lineTo(-8, 9); g.closePath(); g.fillStyle = '#d4553a'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke(); g.restore();
}
/** A view centred on the player, `s` pixels to the metre. */
export const viewHere = (s: number): WorldView | null => { const o = zoneOrigin(game.zone); if (!o) return null; const p = game.cityPose(), c = toGlobe(o, p.x, p.z); return { ...c, zoom: Math.log2((s * 40075016.686 * Math.cos((c.lat * Math.PI) / 180)) / 512) }; };
