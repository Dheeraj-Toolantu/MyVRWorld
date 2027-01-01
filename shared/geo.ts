import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { PYRAMIDS } from './places.ts';
import type { Vec2 } from './world.ts';

/** A playable square of the real world, in metres around an origin: +x is east, +z is south. Built from OpenStreetMap vector tiles. */
export const AREA = 900, TILE_Z = 14;
const EARTH = 40075016.686, CELL = 32;
export interface Origin { lat: number; lon: number }
export interface Structure { rings: Vec2[][]; h: number; min: number; color?: string; /** sloping to a point, and solid only at the bottom */ pyramid?: boolean; x0: number; z0: number; x1: number; z1: number }
export interface Road { cls: string; w: number; pts: Vec2[]; /** cars may use it */ drive: boolean; walk: boolean }
export interface Ground { kind: 'water' | 'green' | 'wood' | 'sand' | 'paved'; rings: Vec2[][]; x0: number; z0: number; x1: number; z1: number }
export interface Label { name: string; kind: string; x: number; z: number; rank: number }
export type TileId = { z: number; x: number; y: number };

// ---------------------------------------------------------------- projection
export const mercator = (o: Origin): Vec2 => { const r = (o.lat * Math.PI) / 180; return [(o.lon + 180) / 360, (1 - Math.asinh(Math.tan(r)) / Math.PI) / 2]; };
export const unmercator = (x: number, y: number): Origin => ({ lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI, lon: (((x % 1) + 1) % 1) * 360 - 180 });
const metres = (o: Origin) => EARTH * Math.cos((o.lat * Math.PI) / 180);
export function toLocal(o: Origin, p: Origin): Vec2 { const a = mercator(o), b = mercator(p), k = metres(o); let dx = b[0] - a[0]; if (dx > 0.5) dx -= 1; if (dx < -0.5) dx += 1; return [dx * k, (b[1] - a[1]) * k]; }
export function toGlobe(o: Origin, x: number, z: number): Origin { const a = mercator(o), k = metres(o); return unmercator(a[0] + x / k, a[1] + z / k); }

/** Zone names carry their origin, so every client builds the same place. */
export const isWorldZone = (zone: string) => zone.startsWith('world:');
export const worldZone = (o: Origin, n: number) => `world:${o.lat.toFixed(3)},${o.lon.toFixed(3)}#${n}`;
export function zoneOrigin(zone: string): Origin | null { const m = /^world:(-?\d{1,2}\.\d{3}),(-?\d{1,3}\.\d{3})#\d{1,4}$/.exec(zone); return m ? { lat: Number(m[1]), lon: Number(m[2]) } : null; }
/** The map projection ends near the poles. */
export const validOrigin = (o: Origin) => Math.abs(o.lat) <= 84 && Math.abs(o.lon) <= 180;
export function areaTiles(o: Origin): TileId[] {
  const n = 2 ** TILE_Z, [mx, my] = mercator(o), d = AREA / metres(o), out: TileId[] = [];
  for (let y = Math.max(0, Math.floor((my - d) * n)); y <= Math.min(n - 1, Math.floor((my + d) * n)); y++) for (let x = Math.floor((mx - d) * n); x <= Math.floor((mx + d) * n); x++) out.push({ z: TILE_Z, x: ((x % n) + n) % n, y });
  return out;
}

// ---------------------------------------------------------------- tiles
const WIDTH: Record<string, number> = { motorway: 15, trunk: 13, primary: 12, secondary: 10, tertiary: 8.5, minor: 7, busway: 6, service: 4.5, track: 3, raceway: 9, path: 2.6, rail: 3.2, transit: 3 };
const NO_WALK = new Set(['motorway', 'rail', 'transit', 'raceway']), NO_DRIVE = new Set(['path', 'rail', 'transit', 'track']);
const area2 = (r: Vec2[]) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a; };
/** Tiles overlap at their edges; cutting polygons at the border stops neighbouring tiles from drawing the same wall twice. */
function clip(ring: Vec2[], lo: number, hi: number): Vec2[] {
  let r = ring;
  for (const [axis, v, keep] of [[0, lo, 1], [0, hi, -1], [1, lo, 1], [1, hi, -1]] as const) {
    if (r.every((p) => (p[axis] - v) * keep >= 0)) continue;
    const out: Vec2[] = [];
    for (let i = 0; i < r.length; i++) {
      const a = r[(i + r.length - 1) % r.length], b = r[i], ia = (a[axis] - v) * keep >= 0, ib = (b[axis] - v) * keep >= 0;
      if (ia !== ib) { const k = (v - a[axis]) / (b[axis] - a[axis]); out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]); }
      if (ib) out.push(b);
    }
    r = out; if (r.length < 3) return [];
  }
  return r;
}
/** Splits a feature into polygons of one outline and its holes. Coordinates stay in tile units. */
export function polygons(f: VectorTileFeature, cut?: number): Vec2[][][] {
  const out: Vec2[][][] = [];
  for (const raw of f.loadGeometry()) {
    let r = raw.map((p): Vec2 => [p.x, p.y]); const l = r.at(-1); if (l && r.length > 1 && l[0] === r[0][0] && l[1] === r[0][1]) r.pop();
    const outer = area2(r) > 0; if (cut) r = clip(r, 0, cut); if (r.length < 3) { if (outer) out.push([]); continue; }
    if (outer || !out.length) out.push([r]); else if (out.at(-1)!.length) out.at(-1)!.push(r);
  }
  return out.filter((p) => p.length);
}
export const decode = (data: Uint8Array): VectorTile | null => (data.length ? new VectorTile(new PbfReader(data)) : null);
export const nameOf = (p: Record<string, unknown>): string => String(p['name:latin'] ?? p.name_en ?? p.name ?? '').slice(0, 60);
const box = (rings: Vec2[][]) => { let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const [x, z] of rings[0]) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); } return { x0, z0, x1, z1 }; };
const inRing = (r: Vec2[], x: number, z: number) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > z !== r[j][1] > z && x < ((r[j][0] - r[i][0]) * (z - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
export const inside = (s: { rings: Vec2[][]; x0: number; z0: number; x1: number; z1: number }, x: number, z: number) => { if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) return false; let c = false; for (const r of s.rings) if (inRing(r, x, z)) c = !c; return c; };
/** Nearest point of a segment. */
const onto = (ax: number, az: number, bx: number, bz: number, x: number, z: number): Vec2 => { const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz, k = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)) : 0; return [ax + dx * k, az + dz * k]; };
function nearestEdge(s: Structure, x: number, z: number): { p: Vec2; d: number } { let p: Vec2 = [x, z], d = Infinity; for (const r of s.rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const q = onto(r[j][0], r[j][1], r[i][0], r[i][1], x, z), e = Math.hypot(q[0] - x, q[1] - z); if (e < d) { d = e; p = q; } } return { p, d }; }

interface Seg { a: Vec2; b: Vec2; road: Road }
/** Streets, buildings and water of one area, with the questions walking, driving and the server's checks need answered. */
export class Geo {
  buildings: Structure[] = []; roads: Road[] = []; ground: Ground[] = []; names: { name: string; pts: Vec2[] }[] = []; pois: Label[] = []; places: Label[] = [];
  /** how many simple houses were added on residential streets whose real ones are not mapped */ filled = 0;
  private homes: Ground[] = []; private blocks = new Map<number, Structure[]>(); private ways = new Map<number, Seg[]>(); private water: Ground[] = [];
  constructor(public origin: Origin, tiles: { id: TileId; data: Uint8Array }[]) {
    const [mx, my] = mercator(origin), k = metres(origin), n = 2 ** TILE_Z, far = AREA + 320, seen = new Set<string>();
    for (const { id, data } of tiles) {
      const t = decode(data); let tx = id.x; if (tx / n - mx > 0.5) tx -= n; if (tx / n - mx < -0.5) tx += n;
      if (!t) { const x = (tx / n - mx) * k, z = (id.y / n - my) * k, w = k / n, rings: Vec2[][] = [[[x, z], [x + w, z], [x + w, z + w], [x, z + w]]]; this.ground.push({ kind: 'water', rings, ...box(rings) }); continue; } // nothing mapped at all: open sea
      const ext = Object.values(t.layers)[0]?.extent ?? 4096, s = k / n / ext, ox = (tx / n - mx) * k, oz = (id.y / n - my) * k, local = (r: Vec2[]): Vec2[] => r.map(([x, y]) => [ox + x * s, oz + y * s]);
      const each = (layer: string, f: (q: VectorTileFeature, c: string) => void) => { const l = t.layers[layer]; if (l) for (let i = 0; i < l.length; i++) { const q = l.feature(i); f(q, String(q.properties.class ?? '')); } };
      const near = (b: { x0: number; z0: number; x1: number; z1: number }) => b.x1 > -far && b.x0 < far && b.z1 > -far && b.z0 < far;
      const shapes = (q: VectorTileFeature) => polygons(q, ext).map((p) => { const rings = p.map(local); return { rings, ...box(rings) }; }).filter(near);
      each('building', (q) => { const h = Math.max(2.6, Number(q.properties.render_height) || 5), min = Number(q.properties.render_min_height) || 0; if (q.type !== 3 || h <= min) return; for (const b of shapes(q)) if (b.x1 - b.x0 > 0.8 || b.z1 - b.z0 > 0.8) this.buildings.push({ ...b, h, min, color: typeof q.properties.colour === 'string' && /^#[0-9a-f]{6}$/i.test(q.properties.colour) ? q.properties.colour : undefined }); });
      each('water', (q) => { if (q.type === 3 && q.properties.brunnel !== 'tunnel') for (const b of shapes(q)) this.ground.push({ kind: 'water', ...b }); });
      each('landcover', (q, c) => { const kind = c === 'wood' ? 'wood' : c === 'sand' ? 'sand' : ['grass', 'farmland', 'wetland'].includes(c) ? 'green' : null; if (kind && q.type === 3) for (const b of shapes(q)) this.ground.push({ kind, ...b }); });
      each('landuse', (q, c) => { if (q.type === 3 && ['residential', 'commercial', 'retail', 'industrial', 'school', 'university', 'college', 'hospital', 'railway', 'bus_station', 'stadium'].includes(c)) for (const b of shapes(q)) { const a: Ground = { kind: 'paved', ...b }; this.ground.push(a); if (c === 'residential') this.homes.push(a); } });
      each('transportation', (q, c) => {
        const cls = c.replace('_construction', ''), w = WIDTH[cls]; if (!w || c !== cls || q.properties.brunnel === 'tunnel' || q.properties.indoor) return;
        if (q.type === 3) { for (const b of shapes(q)) this.ground.push({ kind: 'paved', ...b }); return; } if (q.type !== 2) return;
        for (const l of q.loadGeometry()) { const pts = local(l.map((p): Vec2 => [p.x, p.y])); if (pts.length > 1 && pts.some(([x, z]) => Math.abs(x) < far && Math.abs(z) < far)) this.roads.push({ cls, w, pts, walk: !NO_WALK.has(cls), drive: !NO_DRIVE.has(cls) }); }
      });
      each('transportation_name', (q) => { const name = nameOf(q.properties); if (name && q.type === 2 && q.properties.class !== 'ferry') for (const l of q.loadGeometry()) this.names.push({ name, pts: local(l.map((p): Vec2 => [p.x, p.y])) }); });
      for (const [layer, into, max] of [['poi', this.pois, 400], ['place', this.places, 99]] as const) each(layer, (q, c) => { const name = nameOf(q.properties), g = q.loadGeometry()[0]?.[0]; if (!name || !g || q.type !== 1) return; const [[x, z]] = local([[g.x, g.y]]), rank = Number(q.properties.rank ?? 50), key = `${name}|${Math.round(x / 8)}|${Math.round(z / 8)}`; if (rank > max || seen.has(key) || (layer === 'poi' && (Math.abs(x) > AREA || Math.abs(z) > AREA))) return; seen.add(key); into.push({ name, kind: String(q.properties.subclass ?? c), x, z, rank }); });
    }
    for (const [lat, lon, side, h] of PYRAMIDS) { if (Math.abs(lat - origin.lat) > 0.03 || Math.abs(lon - origin.lon) > 0.03) continue; const [x, z] = toLocal(origin, { lat, lon }), s = side / 2, rings: Vec2[][] = [[[x - s, z - s], [x + s, z - s], [x + s, z + s], [x - s, z + s]]]; this.buildings = this.buildings.filter((b) => Math.hypot((b.x0 + b.x1) / 2 - x, (b.z0 + b.z1) / 2 - z) > s * 0.7); this.buildings.push({ rings, ...box(rings), h, min: 0, pyramid: true, color: '#d9bd8a' }); }
    const put = <T>(m: Map<number, T[]>, b: { x0: number; z0: number; x1: number; z1: number }, v: T, pad: number) => { for (let i = Math.floor((b.x0 - pad) / CELL); i <= Math.floor((b.x1 + pad) / CELL); i++) for (let j = Math.floor((b.z0 - pad) / CELL); j <= Math.floor((b.z1 + pad) / CELL); j++) { const key = i * 4096 + j, l = m.get(key); if (l) l.push(v); else m.set(key, [v]); } };
    for (const b of this.buildings) if (b.min < 2.4) put(this.blocks, b, b, 1);
    for (const r of this.roads) for (let i = 1; i < r.pts.length; i++) { const a = r.pts[i - 1], b = r.pts[i]; put(this.ways, { x0: Math.min(a[0], b[0]), z0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), z1: Math.max(a[1], b[1]) }, { a, b, road: r }, r.w / 2 + 2); }
    this.water = this.ground.filter((g) => g.kind === 'water');
    for (const b of this.fill()) { this.buildings.push(b); put(this.blocks, b, b, 1); this.filled++; }
  }
  /** Many towns have their streets on the map but not their houses. Simple ones stand in there. The same tiles always give the same houses, here and on the server. */
  private fill(): Structure[] {
    const out: Structure[] = [], G = 120, cell = (x: number, z: number) => `${Math.floor(x / G)},${Math.floor(z / G)}`, known = new Map<string, number>(), mine = new Map<string, Vec2[]>(); for (const b of this.buildings) { const k = cell((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2); known.set(k, (known.get(k) ?? 0) + 1); }
    const sparse = (x: number, z: number) => { let n = 0; for (const a of [-60, 60]) for (const b of [-60, 60]) n += known.get(cell(x + a, z + b)) ?? 0; return n < 8; }, rnd = (x: number, z: number, n: number) => { let h = (Math.round(x) * 73856093) ^ (Math.round(z) * 19349663) ^ (n * 83492791); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
    for (const r of this.roads) { if (!['minor', 'tertiary', 'secondary'].includes(r.cls)) continue; for (let i = 1; i < r.pts.length; i++) {
      const [a, b] = [r.pts[i - 1], r.pts[i]], l = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l;
      for (let d = 7; d < l - 5; d += 12) for (const side of [-1, 1]) {
        const k = rnd(a[0] + ux * d, a[1] + uz * d, side), hw = 3.8 + k * 1.7, hd = 4.2 + ((k * 7) % 1) * 2.4, o = (r.w / 2 + 3 + hd) * side, x = a[0] + ux * d - uz * o, z = a[1] + uz * d + ux * o; if (k > 0.9 || out.length > 2500 || Math.abs(x) > AREA || Math.abs(z) > AREA || !sparse(x, z)) continue;
        const c = (p: number, q: number): Vec2 => [x + ux * hw * p - uz * hd * q, z + uz * hw * p + ux * hd * q], ring = [c(-1, -1), c(1, -1), c(1, 1), c(-1, 1)], cells = mine.get(cell(x, z)) ?? [];
        if (!this.homes.some((h) => inside(h, x, z)) || [...ring, [x, z] as Vec2].some((p) => this.onRoad(p[0], p[1], 1.5) || this.inBuilding(p[0], p[1]) || this.water.some((w) => inside(w, p[0], p[1])))) continue;
        let close = false; for (const s of [-15, 0, 15]) for (const t of [-15, 0, 15]) for (const p of mine.get(cell(x + s, z + t)) ?? []) if (Math.hypot(p[0] - x, p[1] - z) < 11.5) close = true; if (close) continue;
        cells.push([x, z]); mine.set(cell(x, z), cells); const rings = [ring]; out.push({ rings, ...box(rings), h: 3.4 * (1 + Math.floor(((k * 13) % 1) * 2.6)) + 0.5, min: 0 });
      }
    } }
    return out;
  }
  private at<T>(m: Map<number, T[]>, x: number, z: number): T[] { return m.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)) ?? []; }
  inBounds(x: number, z: number, pad = 0): boolean { return Math.abs(x) < AREA - pad && Math.abs(z) < AREA - pad; }
  /** True when a point is more than `depth` metres inside a building. */
  inBuilding(x: number, z: number, depth = 0): boolean { return this.at(this.blocks, x, z).some((b) => inside(b, x, z) && (!depth || nearestEdge(b, x, z).d > depth)); }
  onRoad(x: number, z: number, pad = 0): boolean { return this.at(this.ways, x, z).some((s) => { const p = onto(s.a[0], s.a[1], s.b[0], s.b[1], x, z); return Math.hypot(p[0] - x, p[1] - z) < s.road.w / 2 + pad; }); }
  /** Water is closed to walkers and cars except where a street crosses it. */
  inWater(x: number, z: number): boolean { return this.water.some((w) => inside(w, x, z)) && !this.onRoad(x, z, 1.5); }
  /** Could somebody be standing (or a car be) here? `slack` allows for rounding and prediction. */
  open(x: number, z: number, slack = 0): boolean { return this.inBounds(x, z) && !this.inBuilding(x, z, slack); }
  /** Moves a circle out of any wall it touches. */
  push(x: number, z: number, r: number): Vec2 {
    for (let pass = 0; pass < 3; pass++) { let hit = false; for (const b of this.at(this.blocks, x, z)) {
      if (x < b.x0 - r || x > b.x1 + r || z < b.z0 - r || z > b.z1 + r) continue; const within = inside(b, x, z), { p, d } = nearestEdge(b, x, z); if (!within && d >= r) continue;
      let nx = within ? p[0] - x : x - p[0], nz = within ? p[1] - z : z - p[1]; const l = Math.hypot(nx, nz); if (l < 1e-6) { nx = 1; nz = 0; } else { nx /= l; nz /= l; } x = p[0] + nx * (r + 1e-3); z = p[1] + nz * (r + 1e-3); hit = true;
    } if (!hit) break; }
    return [x, z];
  }
  /** Distance along a level ray to the first wall taller than the ray at that point. */
  ray(x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number): number {
    let t = max; const done = new Set<Structure>();
    for (let s = 0; s <= max + CELL; s += CELL / 2) { const q = Math.min(s, max); for (const b of this.at(this.blocks, x + dx * q, z + dz * q)) { if (done.has(b)) continue; done.add(b); for (const r of b.rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const ex = r[i][0] - r[j][0], ez = r[i][1] - r[j][1], det = ex * dz - ez * dx; if (Math.abs(det) < 1e-9) continue; const wx = r[j][0] - x, wz = r[j][1] - z, k = (ex * wz - ez * wx) / det, u = (dx * wz - dz * wx) / det; if (k > 0 && k < t && u >= 0 && u <= 1 && y + dy * k < b.h) t = k; } } }
    return t;
  }
  private *along(f: (r: Road) => boolean): Generator<Seg> { for (const road of this.roads) if (f(road)) for (let i = 1; i < road.pts.length; i++) yield { a: road.pts[i - 1], b: road.pts[i], road }; }
  /** Nearest usable point on a street, with the direction the street runs. Prefers at least `min` metres away. */
  street(x: number, z: number, o: { drive?: boolean; min?: number; max?: number; free?: (x: number, z: number) => boolean } = {}): { x: number; z: number; yaw: number } | null {
    let best: { x: number; z: number; yaw: number } | null = null, score = Infinity;
    for (const s of this.along((r) => (o.drive ? r.drive && r.w > 4 : r.walk))) {
      const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), q = onto(s.a[0], s.a[1], s.b[0], s.b[1], x, z), tries: Vec2[] = [q]; if (o.min || o.free) for (let d = 0; d < len; d += 8) tries.push([s.a[0] + ((s.b[0] - s.a[0]) * d) / len, s.a[1] + ((s.b[1] - s.a[1]) * d) / len]);
      for (const p of tries) { const d = Math.hypot(p[0] - x, p[1] - z), c = d < (o.min ?? 0) ? 5000 + (o.min ?? 0) - d : d; if (c >= score || d > (o.max ?? Infinity) || !this.inBounds(p[0], p[1], 20) || this.inBuilding(p[0], p[1]) || (o.free && !o.free(p[0], p[1]))) continue; score = c; best = { x: p[0], z: p[1], yaw: Math.atan2(-(s.b[0] - s.a[0]), -(s.b[1] - s.a[1])) }; }
    }
    return best;
  }
  /** Where a visitor to (x, z) starts: on a street close by. With `view`, far enough back to see what stands there. */
  arrive(x: number, z: number, view = false): { x: number; z: number; yaw: number } | null {
    if (view && this.onRoad(x, z, 1)) view = false;
    const far = this.buildings.reduce((d, b) => (Math.hypot((b.x0 + b.x1) / 2 - x, (b.z0 + b.z1) / 2 - z) < 40 ? Math.max(d, Math.min(220, b.h * 0.75), (b.x1 - b.x0) / 2 + 60) : d), 70), sees = (px: number, pz: number) => { const d = Math.hypot(x - px, z - pz); return d > far * 0.8 && d < 320 && this.ray(px, 1.7, pz, (x - px) / d, 0, (z - pz) / d, d) > d * 0.5; };
    const s = (view && this.street(x, z, { min: far, max: 320, free: sees })) || this.street(x, z, { min: view ? far : 0 }); if (s) return { ...s, yaw: view ? Math.atan2(-(x - s.x), -(z - s.z)) : s.yaw };
    const [px, pz] = this.push(x, z, 1); return !this.water.some((w) => inside(w, px, pz)) && this.open(px, pz) ? { x: px, z: pz, yaw: 0 } : null;
  }
  streetName(x: number, z: number, within = 30): string { let n = '', d = within; for (const s of this.names) for (let i = 1; i < s.pts.length; i++) { const p = onto(s.pts[i - 1][0], s.pts[i - 1][1], s.pts[i][0], s.pts[i][1], x, z), e = Math.hypot(p[0] - x, p[1] - z); if (e < d) { d = e; n = s.name; } } return n; }
  district(x: number, z: number): string { const big = ['city', 'town', 'village', 'suburb', 'quarter', 'neighbourhood', 'hamlet', 'locality']; return [...this.places].filter((p) => big.includes(p.kind)).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0]?.name ?? ''; }
}
