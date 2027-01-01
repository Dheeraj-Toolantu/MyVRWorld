import * as THREE from 'three';
import { AREA, inside, toLocal, type Geo, type Road, type Structure } from '../../../shared/geo.ts';
import { PLACES } from '../../../shared/places.ts';
import type { Vec2 } from '../../../shared/world.ts';
import { nameTag } from './avatar.ts';
import { treeGeometry } from './city.ts';
import { canvasTex, rng, type Mats } from './kit.ts';

/** Plain arrays for one mesh; building a dense city block through many small geometries would be too slow. */
class Mesher {
  p: number[] = []; n: number[] = []; u: number[] = []; c: number[] = []; i: number[] = [];
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: THREE.Color): number { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.u.push(u, v); this.c.push(c.r, c.g, c.b); return this.p.length / 3 - 1; }
  /** Horizontal polygon with holes, seen from above, with UVs in metres. */
  flat(rings: Vec2[][], y: number, c: THREE.Color): void {
    const pts = rings.map((r) => r.map(([x, z]) => new THREE.Vector2(x, z))), start = this.p.length / 3; let tris: number[][]; try { tris = THREE.ShapeUtils.triangulateShape(pts[0], pts.slice(1)); } catch { return; }
    const all = pts.flat(); for (const q of all) this.vert(q.x, y, q.y, 0, 1, 0, q.x, -q.y, c);
    for (const [a, b, d] of tris) { const A = all[a], B = all[b], D = all[d], up = (B.y - A.y) * (D.x - A.x) - (B.x - A.x) * (D.y - A.y) > 0; this.i.push(start + a, start + (up ? b : d), start + (up ? d : b)); }
  }
  quad(a: number, b: number, c: number, d: number): void { this.i.push(a, b, c, a, c, d); }
  /** A strip along a line, rounded at the corners. */
  ribbon(pts: Vec2[], w: number, c: THREE.Color): void {
    const h = w / 2; for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i], l = Math.hypot(bx - ax, bz - az); if (l < 0.05) continue; const nx = (-(bz - az) / l) * h, nz = ((bx - ax) / l) * h, V = (x: number, z: number) => this.vert(x, 0, z, 0, 1, 0, x, -z, c);
      this.quad(V(ax - nx, az - nz), V(ax + nx, az + nz), V(bx + nx, bz + nz), V(bx - nx, bz - nz)); const o = V(bx, bz), ring = Array.from({ length: 10 }, (_, k) => V(bx + Math.cos((k * Math.PI) / 5) * h, bz + Math.sin((k * Math.PI) / 5) * h)); for (let k = 0; k < 10; k++) this.i.push(o, ring[(k + 1) % 10], ring[k]);
    }
  }
  mesh(m: THREE.Material): THREE.Mesh | null { if (!this.i.length) return null; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setIndex(this.i); const q = new THREE.Mesh(g, m); q.matrixAutoUpdate = false; return q; }
}

/** One texture covers four window bays by four floors. Walls stretch it to a whole number of both, so no window is cut in half. */
function facade(seed: number, wall: string, mortar: string | null, win: [number, number], frame: string, sill: string): THREE.MeshStandardMaterial {
  const N = 4, r = rng(seed), lit = Array.from({ length: N * N }, () => r()), S = 512, c = S / N, [ww, wh] = win;
  const map = canvasTex(S, S, (g) => {
    g.fillStyle = wall; g.fillRect(0, 0, S, S);
    if (mortar) { g.fillStyle = mortar; for (let y = 0; y < S; y += 8) { g.fillRect(0, y, S, 1.2); for (let x = (y / 8) % 2 ? 0 : 11; x < S; x += 22) g.fillRect(x, y, 1.2, 8); } } else for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(${r() > 0.5 ? '255,255,255' : '60,50,40'},.045)`; g.fillRect(r() * S, r() * S, 6 + r() * 40, 2 + r() * 8); }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const v = lit[y * N + x], w = ww * c, h = wh * c, X = x * c + (c - w) / 2, Y = y * c + c * 0.16; g.fillStyle = sill; g.fillRect(X - 5, Y - 6, w + 10, h + 15); g.fillStyle = frame; g.fillRect(X, Y, w, h); const s = g.createLinearGradient(X, Y, X + w, Y + h); s.addColorStop(0, `hsl(206 ${22 + v * 14}% ${34 + v * 20}%)`); s.addColorStop(1, `hsl(212 26% ${16 + v * 12}%)`); g.fillStyle = s; g.fillRect(X + 4, Y + 4, w / 2 - 6, h - 8); g.fillRect(X + w / 2 + 2, Y + 4, w / 2 - 6, h - 8); if (v > 0.55) { g.fillStyle = `rgba(235,228,210,${v * 0.55})`; g.fillRect(X + 4, Y + 4, w / 2 - 6, (h - 8) * (v - 0.4)); } }
  });
  const rough = canvasTex(S, S, (g) => { g.fillStyle = 'rgb(0,235,0)'; g.fillRect(0, 0, S, S); g.fillStyle = 'rgb(0,40,0)'; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) g.fillRect(x * c + (c - ww * c) / 2 + 4, y * c + c * 0.16 + 4, ww * c - 8, wh * c - 8); }, false);
  for (const t of [map, rough]) t.wrapS = t.wrapT = THREE.RepeatWrapping; return new THREE.MeshStandardMaterial({ map, roughnessMap: rough, vertexColors: true });
}
function shopfront(): THREE.MeshStandardMaterial {
  const r = rng(91), fascia = ['#3c5a52', '#7a3b35', '#33465c', '#6b5a33']; const map = canvasTex(1024, 256, (g) => { g.fillStyle = '#c9c2b6'; g.fillRect(0, 0, 1024, 256); for (let i = 0; i < 4; i++) { const x = i * 256; g.fillStyle = fascia[i]; g.fillRect(x + 12, 20, 232, 40); g.fillStyle = '#2a3238'; g.fillRect(x + 12, 64, 232, 176); const s = g.createLinearGradient(x, 64, x + 200, 240); s.addColorStop(0, '#6d8490'); s.addColorStop(0.5, '#35454e'); s.addColorStop(1, '#4a5a61'); g.fillStyle = s; g.fillRect(x + 20, 72, 130, 150); g.fillRect(x + 164, 72, 70, 168); for (let k = 0; k < 9; k++) { g.fillStyle = `hsla(${r() * 360},35%,62%,.5)`; g.fillRect(x + 26 + r() * 104, 150 + r() * 50, 8 + r() * 14, 22); } } });
  map.wrapS = THREE.RepeatWrapping; return new THREE.MeshStandardMaterial({ map, roughness: 0.55, vertexColors: true });
}
/** Pale cut stone in courses, tinted per landmark. */
function ashlar(): THREE.MeshStandardMaterial {
  const r = rng(77), map = canvasTex(512, 512, (g) => { g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 512); for (let y = 0; y < 8; y++) for (let x = 0; x < 5; x++) { const X = ((x + (y % 2) / 2) * 512) / 4, v = 226 + r() * 29; g.fillStyle = `rgb(${v},${v},${v - 4})`; g.fillRect(X - 128, y * 64, 126, 62); } for (let i = 0; i < 1500; i++) { g.fillStyle = `rgba(90,80,70,${r() * 0.06})`; g.fillRect(r() * 512, r() * 512, 2 + r() * 20, 2 + r() * 9); } });
  map.wrapS = map.wrapT = THREE.RepeatWrapping; return new THREE.MeshStandardMaterial({ map, roughness: 0.85, vertexColors: true });
}
/** Open ironwork, for towers that are not buildings. */
function lattice(): THREE.MeshStandardMaterial {
  const map = canvasTex(256, 256, (g) => { g.clearRect(0, 0, 256, 256); g.strokeStyle = '#fff'; g.lineWidth = 20; g.strokeRect(0, 0, 256, 256); g.lineWidth = 13; for (const [a, b, c, d] of [[0, 0, 256, 256], [256, 0, 0, 256], [0, 128, 256, 128], [128, 0, 0, 128], [128, 0, 256, 128], [0, 128, 128, 256], [256, 128, 128, 256]]) { g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); } });
  map.wrapS = map.wrapT = THREE.RepeatWrapping; return new THREE.MeshStandardMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.7, vertexColors: true });
}
type Skin = 'plain' | 'iron' | 'stone' | 'brick' | 'block' | 'shop' | 'curtain' | 'roof' | 'tiles' | 'paint';
let skins: Record<Skin, THREE.MeshStandardMaterial> | undefined, layers: Record<'base' | 'paved' | 'green' | 'wood' | 'sand' | 'water' | 'walk' | 'path' | 'road' | 'rail' | 'line', THREE.Material> | undefined;
/** Ground layers lie in one plane. They are painted in order without writing depth, so they can never flicker through each other. */
function materials(mats: Mats) {
  skins ??= { plain: ashlar(), iron: lattice(), stone: facade(3, '#e9e3d6', null, [0.42, 0.62], '#f4f1ea', '#d8d0c0'), brick: facade(5, '#c9968a', '#d9c3b8', [0.44, 0.58], '#eeeae2', '#ddd3c6'), block: facade(8, '#dedbd4', null, [0.66, 0.5], '#8b9196', '#c9c6bf'), shop: shopfront(), curtain: mats.curtain, roof: mats.concrete, tiles: mats.roof, paint: mats.matte };
  const g = (m: THREE.MeshStandardMaterial) => { const q = m.clone(); q.depthWrite = false; return q; };
  layers ??= { base: g(mats.sand), paved: g(mats.pavement), green: g(mats.grass), wood: g(mats.grass), sand: g(mats.sand), water: g(mats.water), walk: g(mats.pavement), path: g(mats.pavement), road: g(mats.asphalt), rail: g(mats.matte), line: g(mats.paint) };
  return { skins, layers };
}
const TONES = ['#f2e8d5', '#e8d9bd', '#f4f0e6', '#dccbb0', '#e3dcd0', '#efdcc4', '#d9d5cc', '#f0e2c9', '#e6cfae'].map((c) => new THREE.Color(c)), TILE = ['#a8563c', '#8f4a38', '#6a5f5a', '#b06a48'].map((c) => new THREE.Color(c)), WHITE = new THREE.Color('#ffffff'), hash = (x: number, z: number) => { let h = (Math.round(x * 3) * 73856093) ^ (Math.round(z * 3) * 19349663); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const BLOCK = 110;

/** The visible city of one real-world area. Streets are laid at once; buildings and trees appear around the player as they move. */
export class WorldScene {
  group = new THREE.Group(); private blocks = new Map<string, { list: Structure[]; x: number; z: number; group?: THREE.Group }>(); private tags = new Map<string, THREE.Sprite>(); private m; private at = new THREE.Vector3(Infinity, 0, 0); private tagAt = 0; private own: { dispose(): void }[] = []; private pitched: boolean;
  constructor(public geo: Geo, mats: Mats, private full: boolean) {
    this.m = materials(mats); this.pitched = Math.abs(geo.origin.lat) > 35;
    for (const p of PLACES) if (p.finish && Math.abs(p.lat - geo.origin.lat) < 0.02) { const [x, z] = toLocal(geo.origin, p); if (Math.abs(x) < 1400) this.sights.push({ x, z, finish: p.finish }); }
    for (const b of geo.buildings) { const x = Math.floor((b.x0 + b.x1) / 2 / BLOCK), z = Math.floor((b.z0 + b.z1) / 2 / BLOCK), k = `${x},${z}`, q = this.blocks.get(k); if (q) q.list.push(b); else this.blocks.set(k, { list: [b], x: (x + 0.5) * BLOCK, z: (z + 0.5) * BLOCK }); }
    this.lay(); this.plant(); this.lamps(); for (const s of this.sights) if (s.finish.kind === 'iron') this.tower(s.x, s.z, new THREE.Color(s.finish.color));
  }
  private add(m: THREE.Mesh | null, order?: number): void { if (!m) return; if (order !== undefined) { m.renderOrder = order; m.receiveShadow = true; } this.group.add(m); this.own.push(m.geometry); }
  private lay(): void {
    const L = this.m.layers, g = this.geo, c = (s: string) => new THREE.Color(s), E = AREA + 700, base = new Mesher(); base.flat([[[-E, -E], [E, -E], [E, E], [-E, E]]], 0, c('#b9b596')); this.add(base.mesh(L.base), -20);
    const tone = { paved: c('#cfcbc2'), green: c('#b9cf95'), wood: c('#8fae74'), sand: c('#f0dfba'), water: WHITE }; let order = -19;
    for (const kind of ['paved', 'sand', 'green', 'wood', 'water'] as const) { const m = new Mesher(); for (const q of g.ground) if (q.kind === kind) m.flat(q.rings, 0, tone[kind]); this.add(m.mesh(L[kind]), order++); }
    const city = (r: Road) => r.drive && r.w >= 5 && !['motorway', 'trunk', 'raceway'].includes(r.cls), by = (f: (r: Road) => boolean, pad: number, col: string, mat: THREE.Material) => { const m = new Mesher(), k = c(col); for (const r of g.roads) if (f(r)) m.ribbon(r.pts, r.w + pad, k); this.add(m.mesh(mat), order++); };
    by((r) => r.cls === 'path', 0, '#efe2c8', L.path); by(city, 4.2, '#e2ddd2', L.walk); by((r) => r.cls === 'rail' || r.cls === 'transit', 0, '#6f6a62', L.rail); by((r) => r.drive || r.cls === 'track', 0, '#c9c9c6', L.road);
    const line = new Mesher(), white = c('#eeeae0'); for (const r of g.roads) if (r.drive && r.w >= 7) for (let i = 1; i < r.pts.length; i++) { const [a, b] = [r.pts[i - 1], r.pts[i]], l = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let d = 3; d + 2.4 < l; d += 7) { const p = (k: number): Vec2 => [a[0] + ((b[0] - a[0]) * k) / l, a[1] + ((b[1] - a[1]) * k) / l], s = p(d), e = p(d + 2.4), nx = (-(b[1] - a[1]) / l) * 0.07, nz = ((b[0] - a[0]) / l) * 0.07, V = (x: number, z: number) => line.vert(x, 0, z, 0, 1, 0, x, z, white); line.quad(V(s[0] - nx, s[1] - nz), V(s[0] + nx, s[1] + nz), V(e[0] + nx, e[1] + nz), V(e[0] - nx, e[1] - nz)); } }
    for (const r of g.roads) if (r.cls === 'rail') for (const o of [-0.72, 0.72]) line.ribbon(r.pts.map((p, i): Vec2 => { const a = r.pts[Math.max(0, i - 1)], b = r.pts[Math.min(r.pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [p[0] - ((b[1] - a[1]) / l) * o, p[1] + ((b[0] - a[0]) / l) * o]; }), 0.1, c('#a9adb0')); this.add(line.mesh(L.line), order++);
  }
  /** Parks and woods are real. The position of each single tree is not in the map data, so they are scattered, the same way for everyone. */
  private plant(): void {
    const g = this.geo, spots: { x: number; z: number; s: number; r: number }[] = [], max = this.full ? 1100 : 320;
    const parks = g.ground.filter((q) => q.kind === 'wood' || q.kind === 'green').map((q) => ({ q, size: (q.x1 - q.x0) * (q.z1 - q.z0) })), want = parks.map(({ q, size }) => Math.min(260, size / (q.kind === 'wood' ? 75 : 900))), scale = Math.min(1, max / Math.max(1, want.reduce((a, b) => a + b, 0)));
    parks.forEach(({ q }, i) => { const r = rng(Math.floor(hash(q.x0, q.z0) * 1e9)); for (let n = 0; n < want[i] * scale; n++) { const x = q.x0 + r() * (q.x1 - q.x0), z = q.z0 + r() * (q.z1 - q.z0), s = 0.75 + r() * 0.6, a = r() * 6.28; if (g.inBounds(x, z, -60) && inside(q, x, z) && !g.onRoad(x, z, 1.4) && !g.inBuilding(x, z) && !g.inWater(x, z)) spots.push({ x, z, s, r: a }); } });
    const cells = new Map<string, typeof spots>(); spots.forEach((s, i) => { const k = `${i % 3}|${Math.floor(s.x / 240)}|${Math.floor(s.z / 240)}`, l = cells.get(k); if (l) l.push(s); else cells.set(k, [s]); }); const kinds = [[11, 7.5, 2.4], [12, 9.5, 3], [13, 6, 2.1]].map(([a, b, d]) => treeGeometry(a, b, d)); for (const t of kinds) this.own.push(t.leaves, t.trunk);
    for (const [k, l] of cells) { const t = kinds[Number(k[0])]; for (const [geo, mat] of [[t.leaves, 'leaf'], [t.trunk, 'bark']] as const) this.instances(geo, mat === 'leaf' ? this.leaf : this.bark, l.map((s) => new THREE.Matrix4().compose(new THREE.Vector3(s.x, 0, s.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.r), new THREE.Vector3(s.s, s.s, s.s)))); }
  }
  private get leaf(): THREE.Material { return WorldScene.mats.leaf; } private get bark(): THREE.Material { return WorldScene.mats.bark; } static mats: Mats;
  private instances(g: THREE.BufferGeometry, m: THREE.Material, l: THREE.Matrix4[]): void { const q = new THREE.InstancedMesh(g, m, l.length); l.forEach((t, i) => q.setMatrixAt(i, t)); q.computeBoundingSphere(); q.castShadow = true; q.receiveShadow = true; this.group.add(q); this.own.push(q); }
  private lamps(): void {
    const g = this.geo, l: THREE.Matrix4[] = [], cells = new Map<string, THREE.Matrix4[]>(); for (const r of g.roads) { if (!r.drive || r.w < 7 || ['motorway', 'trunk'].includes(r.cls)) continue; let skip = 14; for (let i = 1; i < r.pts.length; i++) { const [a, b] = [r.pts[i - 1], r.pts[i]], len = Math.hypot(b[0] - a[0], b[1] - a[1]); let d = skip; for (; d < len; d += 36) { const side = hash(a[0], d) > 0.5 ? 1 : -1, nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len, o = (r.w / 2 + 0.9) * side, x = a[0] + ((b[0] - a[0]) * d) / len + nx * o, z = a[1] + ((b[1] - a[1]) * d) / len + nz * o; if (g.inBounds(x, z) && !g.onRoad(x, z, 0.3) && !g.inBuilding(x, z) && l.length < (this.full ? 1400 : 500)) { const m = new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-nx * side, -nz * side)), new THREE.Vector3(1, 1, 1)); l.push(m); const k = `${Math.floor(x / 240)},${Math.floor(z / 240)}`, c = cells.get(k); if (c) c.push(m); else cells.set(k, [m]); } } skip = d - len; } }
    const q = new Mesher(), dark = new THREE.Color('#3b4448'), tube = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, w: number) => { const b = new THREE.BoxGeometry(w, Math.hypot(x1 - x0, y1 - y0, z1 - z0), w).applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0).normalize()), new THREE.Vector3(1, 1, 1))), o = q.p.length / 3; for (let i = 0; i < b.attributes.position.count; i++) q.vert(b.attributes.position.getX(i), b.attributes.position.getY(i), b.attributes.position.getZ(i), b.attributes.normal.getX(i), b.attributes.normal.getY(i), b.attributes.normal.getZ(i), 0, 0, dark); for (const k of b.index!.array) q.i.push(o + k); };
    tube(0, 0, 0, 0, 6.2, 0, 0.12); tube(0, 6.1, 0, 0, 6.4, 1.3, 0.08); tube(0, 6.38, 1.2, 0, 6.42, 1.9, 0.2); const geo = q.mesh(this.m.skins.paint)!.geometry; this.own.push(geo); for (const c of cells.values()) this.instances(geo, this.m.skins.paint, c);
  }
  private raise(list: Structure[]): THREE.Group {
    const out = new THREE.Group(), by = new Map<Skin, Mesher>(), of = (s: Skin) => { let m = by.get(s); if (!m) by.set(s, (m = new Mesher())); return m; };
    for (const b of list) {
      const sight = this.sights.find((s) => Math.hypot((b.x0 + b.x1) / 2 - s.x, (b.z0 + b.z1) / 2 - s.z) < s.finish.radius); if (b.pyramid || sight) { this.sight(of, b, sight?.finish); continue; }
      const r = hash(b.x0, b.z0), tall = b.h - b.min, skin: Skin = b.h > 48 && r < 0.75 ? 'curtain' : r < 0.42 ? 'stone' : r < 0.62 ? 'brick' : 'block', col = b.color ? new THREE.Color(b.color).lerp(WHITE, 0.25) : skin === 'curtain' ? WHITE : TONES[Math.floor(r * 97) % TONES.length], floors = Math.max(1, Math.round(tall / 3.3)), size = (b.x1 - b.x0) * (b.z1 - b.z0), shops = b.min < 1 && b.h > 9 && size > 90 && r > 0.25, y1 = shops ? 3.7 : b.min, wall = of(skin), small = tall < 3.2 && size < 30;
      for (const ring of b.rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, az] = ring[j], [bx, bz] = ring[i], dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 0.02) continue; const nx = dz / l, nz = -dx / l, bays = Math.round(l / 3.2), u = (k: number) => (skin === 'curtain' ? k * l : bays && !small ? (k * bays) / 4 + Math.floor(r * 4) / 4 : 0.004), side = (m: Mesher, lo: number, hi: number, u0: number, u1: number, v0: number, v1: number) => m.quad(m.vert(bx, lo, bz, nx, 0, nz, u0, v0, col), m.vert(ax, lo, az, nx, 0, nz, u1, v0, col), m.vert(ax, hi, az, nx, 0, nz, u1, v1, col), m.vert(bx, hi, bz, nx, 0, nz, u0, v1, col));
        if (skin === 'curtain') side(wall, y1, b.h, 0, l, 0, b.h - y1); else side(wall, y1, b.h, u(0), u(1), 0, (shops ? Math.max(1, floors - 1) : floors) / 4); if (shops) { const n = Math.round(l / 5); side(of('shop'), b.min, y1, 0, n ? n / 4 : 0.01, 0, 1); }
      }
      if (this.pitched && b.rings.length === 1 && b.rings[0].length === 4 && b.h < 12 && size < 320 && b.min < 1) this.hip(of('tiles'), b, TILE[Math.floor(r * 53) % TILE.length]); else of('roof').flat(b.rings, b.h, new THREE.Color().setHSL(0.09, 0.06, 0.55 + r * 0.2)); if (b.min > 2) of('roof').flat(b.rings, b.min, new THREE.Color('#8f8a82'));
    }
    for (const [s, m] of by) { const q = m.mesh(this.m.skins[s]); if (q) { q.castShadow = q.receiveShadow = true; out.add(q); } } return out;
  }
  private sights: { x: number; z: number; finish: NonNullable<(typeof PLACES)[number]['finish']> }[] = [];
  /** A 330 m iron tower on four piers, by its published profile: [height, distance of the pier's outer corner line from the axis, pier width]. */
  private tower(x: number, z: number, c: THREE.Color): void {
    const m = new Mesher(), L: [number, number, number][] = [[0, 62, 25], [20, 50, 21], [57, 35, 15], [85, 26, 12], [115, 19, 9]], top: [number, number][] = [[115, 19], [150, 13.5], [200, 9.5], [276, 5.5], [300, 3], [330, 0.4]], A = Math.PI / 4;
    const ring = (lo: [number, number, number][], hi: [number, number, number][]) => { for (let i = 0; i < 4; i++) { const j = (i + 1) % 4, v = [lo[i], lo[j], hi[j], hi[i]].map((p) => new THREE.Vector3(...p)), n = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).normalize(), w = v[0].distanceTo(v[1]) / 7, h = v[0].distanceTo(v[3]) / 7, q = [[0, 0], [w, 0], [w, h], [0, h]], id = v.map((p, k) => m.vert(p.x, p.y, p.z, n.x, n.y, n.z, q[k][0], q[k][1], c)); m.quad(id[0], id[1], id[2], id[3]); } };
    const at = (a: number, b: number, y: number): [number, number, number] => [x + a * Math.cos(A) - b * Math.sin(A), y, z + a * Math.sin(A) + b * Math.cos(A)];
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) { const sq = ([y, o, w]: [number, number, number]) => [at(sx * o, sz * o, y), at(sx * (o - w), sz * o, y), at(sx * (o - w), sz * (o - w), y), at(sx * o, sz * (o - w), y)]; for (let i = 1; i < L.length; i++) ring(sq(L[i - 1]), sq(L[i])); }
    const full = (o: number, y: number) => [at(o, o, y), at(-o, o, y), at(-o, -o, y), at(o, -o, y)]; for (let i = 1; i < top.length; i++) ring(full(top[i - 1][1], top[i - 1][0]), full(top[i][1], top[i][0])); for (const [y, o, h] of [[55, 37, 5], [113, 21, 4], [274, 8, 4]]) { ring(full(o, y), full(o, y + h)); for (const e of [y, y + h]) m.flat([full(o, e).map((p): Vec2 => [p[0], p[2]])], e, c); }
    const q = m.mesh(this.m.skins.iron); if (q) q.castShadow = true; this.add(q);
  }
  /** Landmarks: plain stone, domes or ironwork over the real outline and height. */
  private sight(of: (s: Skin) => Mesher, b: Structure, f?: { kind: 'plain' | 'iron'; color: string; domes?: boolean }): void {
    const c = new THREE.Color(f?.color ?? b.color ?? '#d9bd8a'), m = of(f?.kind ?? 'plain'), w = b.x1 - b.x0, d = b.z1 - b.z0, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2, unit = f?.kind === 'iron' ? 6 : 4;
    const face = (p: [number, number, number][], u: number[][]) => { const A = new THREE.Vector3(...p[0]), n = new THREE.Vector3(...p[1]).sub(A).cross(new THREE.Vector3(...p[2]).sub(A)).normalize(), v = p.map((q, i) => m.vert(...q, n.x, n.y, n.z, u[i][0] / unit, u[i][1] / unit, c)); for (let i = 2; i < v.length; i++) m.i.push(v[0], v[i - 1], v[i]); };
    if (f?.kind === 'iron' && b.h > 20) return; // the tower itself is drawn by irons()
    if (b.pyramid) { const r = b.rings[0]; for (let i = 0; i < 4; i++) { const p = r[i], q = r[(i + 1) % 4]; face([[q[0], 0, q[1]], [p[0], 0, p[1]], [cx, b.h, cz]], [[0, 0], [w, 0], [w / 2, b.h]]); } return; }
    const round = f?.domes && b.rings[0].length >= 8 && Math.abs(w - d) < w * 0.15 && w < 32, rad = (w + d) / 4, top = round ? Math.max(b.min + 0.5, b.h - rad * 1.15) : b.h;
    for (const ring of b.rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [ax, az] = ring[j], [bx, bz] = ring[i], l = Math.hypot(bx - ax, bz - az); if (l > 0.02) face([[bx, b.min, bz], [ax, b.min, az], [ax, top, az], [bx, top, bz]], [[0, 0], [l, 0], [l, top - b.min], [0, top - b.min]]); }
    if (round) { const S = 20, V = (i: number, k: number): [number, number, number] => { const a = (i / S) * 6.2832, e = (k / 8) * 1.5708; return [cx + Math.cos(a) * Math.cos(e) * rad, top + Math.sin(e) * (b.h - top), cz + Math.sin(a) * Math.cos(e) * rad]; }, N = (i: number, k: number) => { const q = V(i, k); const n = new THREE.Vector3(q[0] - cx, q[1] - top, q[2] - cz).normalize(); return m.vert(...q, n.x, n.y, n.z, i / 3, k / 3, c); }; for (let i = 0; i < S; i++) for (let k = 0; k < 8; k++) m.quad(N(i + 1, k), N(i, k), N(i, k + 1), N(i + 1, k + 1)); }
    else m.flat(b.rings, b.h, c); if (b.min > 2) m.flat(b.rings, b.min, c);
  }
  private hip(m: Mesher, b: Structure, c: THREE.Color): void {
    let q = b.rings[0]; const len = (i: number) => Math.hypot(q[(i + 1) % 4][0] - q[i][0], q[(i + 1) % 4][1] - q[i][1]); if (len(0) < len(1)) q = [q[1], q[2], q[3], q[0]]; const w = len(1), h = Math.min(3, w * 0.34), mid = (a: Vec2, d: Vec2): Vec2 => [(a[0] + d[0]) / 2, (a[1] + d[1]) / 2], e0 = mid(q[3], q[0]), e1 = mid(q[1], q[2]), k = Math.min(0.45, (w * 0.4) / Math.max(1, len(0))), r0: Vec2 = [e0[0] + (e1[0] - e0[0]) * k, e0[1] + (e1[1] - e0[1]) * k], r1: Vec2 = [e1[0] + (e0[0] - e1[0]) * k, e1[1] + (e0[1] - e1[1]) * k], T = (p: Vec2, up = 0) => new THREE.Vector3(p[0], b.h + up, p[1]);
    const face = (...v: THREE.Vector3[]) => { const n = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).normalize(); if (n.y < 0) { v.reverse(); n.negate(); } const e = v[1].clone().sub(v[0]).setY(0).normalize(), f = new THREE.Vector3().crossVectors(n, e), ids = v.map((p) => m.vert(p.x, p.y, p.z, n.x, n.y, n.z, p.dot(e), p.dot(f), c)); for (let i = 2; i < ids.length; i++) m.i.push(ids[0], ids[i - 1], ids[i]); };
    face(T(q[0]), T(q[1]), T(r1, h), T(r0, h)); face(T(q[2]), T(q[3]), T(r0, h), T(r1, h)); face(T(q[1]), T(q[2]), T(r1, h)); face(T(q[3]), T(q[0]), T(r0, h));
  }
  /** Raises the blocks within sight, nearest first and a few per frame, and lets go of those far behind. */
  update(p: THREE.Vector3, far: number, t: number, all = false): void {
    const near = [...this.blocks.values()].map((b) => ({ b, d: Math.hypot(b.x - p.x, b.z - p.z) })).sort((a, b) => a.d - b.d); let n = all ? Infinity : 2; const reach = Math.min(far, this.full ? 600 : 260) + 40;
    if (all || this.at.distanceTo(p) > 15 || this.more) { this.more = false; for (const { b, d } of near) { if (!b.group && d < reach && (!all || d < 240)) { if (n-- <= 0) { this.more = true; break; } b.group = this.raise(b.list); this.group.add(b.group); if (all) this.more = true; } else if (b.group && d > reach + 120) { this.drop(b.group); b.group = undefined; } } if (!this.more) this.at.copy(p); }
    if (t > this.tagAt) { this.tagAt = t + 0.6; const g = this.geo, want = g.pois.map((q) => ({ q, d: Math.hypot(q.x - p.x, q.z - p.z) })).filter((q) => q.d < 75).sort((a, b) => a.d + a.q.rank * 0.15 - b.d - b.q.rank * 0.15), keep = new Set<string>(), used: Vec2[] = []; for (const { q } of want) { if (keep.size >= 9) break; const [x, z] = g.push(q.x, q.z, 0.5); if (used.some((u) => Math.hypot(u[0] - x, u[1] - z) < 7)) continue; used.push([x, z]); const k = `${q.name}|${q.x}`; keep.add(k); if (!this.tags.has(k)) { const s = nameTag(q.name, q.kind.replaceAll('_', ' ')); s.scale.set(3.6, 0.9, 1); s.position.set(x, 3.5, z); this.group.add(s); this.tags.set(k, s); } } for (const [k, s] of this.tags) if (!keep.has(k)) { s.removeFromParent(); s.userData.dispose(); this.tags.delete(k); } }
  }
  private more = false; private drop(g: THREE.Group): void { g.removeFromParent(); for (const m of g.children) (m as THREE.Mesh).geometry.dispose(); }
  dispose(): void { this.group.removeFromParent(); for (const b of this.blocks.values()) if (b.group) this.drop(b.group); for (const o of this.own) o.dispose(); for (const s of this.tags.values()) s.userData.dispose(); }
}
