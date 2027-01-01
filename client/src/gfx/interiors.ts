import * as THREE from 'three';
import { CATALOGUE_SEED, DEFAULT_APPEARANCE, type Appearance, type Slot } from '../../../shared/catalogue.ts';
import { HOME_SHELLS, INTERIORS, JOBS, NPCS, box, type HomeShell, type Solid, type StationJob } from '../../../shared/world.ts';
import { Avatar, nameTag } from './avatar.ts';
import { furniture } from './furniture.ts';
import { Batch, SignAtlas, at, boxGeo, disposeTree, slab, type MatName, type Mats } from './kit.ts';
import { Car } from './vehicle.ts';

/** What happens when the player uses something. */
export type Act =
  | { t: 'enter'; zone: string } | { t: 'leave' } | { t: 'onward' } | { t: 'screen'; id: string; arg?: string } | { t: 'greet'; npc: string } | { t: 'job'; id: string } | { t: 'station'; id: string } | { t: 'course'; id: string }
  | { t: 'car'; id: string } | { t: 'sit'; x: number; z: number; yaw: number; y: number } | { t: 'hoop' } | { t: 'emote'; e: string } | { t: 'deliver' };
/** Something the player can walk up to or point at. */
export interface Hot { x: number; y: number; z: number; r: number; label: string; act: Act; /** only while this job is running */ job?: string }
export interface Room { group: THREE.Group; hots: Hot[]; solids: Solid[]; w: number; d: number; h: number; update(dt: number, t: number): void; dispose(): void; ready: Promise<unknown> }

export const NPC_LOOK: Record<string, { ap: Partial<Appearance>; outfit: Partial<Record<Slot, string>> }> = {
  mira: { ap: { skin: 4, hair: 3, hairColor: 0, outline: 'curved', face: 1 }, outfit: { top: 'top-oxford', bottom: 'bottom-skirt', footwear: 'shoes-loafer', jewellery: 'jewel-beads' } },
  otis: { ap: { skin: 6, hair: 6, hairColor: 6, body: 2 }, outfit: { top: 'top-oxford', bottom: 'bottom-black', footwear: 'shoes-loafer', eyewear: 'eye-round', watch: 'watch-steel' } },
  june: { ap: { skin: 1, hair: 4, hairColor: 5, outline: 'curved', face: 1, eyes: 2 }, outfit: { top: 'top-forest', bottom: 'bottom-black', footwear: 'shoes-court' } },
  rafe: { ap: { skin: 3, hair: 1, hairColor: 0, body: 1, height: 2, face: 2 }, outfit: { top: 'top-oxford', outerwear: 'outer-bomber', bottom: 'bottom-chino', footwear: 'shoes-loafer' } },
  dita: { ap: { skin: 2, hair: 0, hairColor: 3, body: 2, face: 2 }, outfit: { top: 'top-starter', outerwear: 'outer-denim', bottom: 'bottom-starter', footwear: 'shoes-boot', headwear: 'hat-cap' } },
  sol: { ap: { skin: 5, hair: 5, hairColor: 0, outline: 'neutral', face: 1 }, outfit: { top: 'dress-dusk', footwear: 'shoes-court', jewellery: 'jewel-chain' } },
  nell: { ap: { skin: 0, hair: 2, hairColor: 4, face: 1, eyes: 3 }, outfit: { top: 'top-sport', bottom: 'bottom-sport', footwear: 'shoes-runner', headwear: 'hat-sun' } },
};
export function npcAvatar(id: string): Avatar { const a = new Avatar(), l = NPC_LOOK[id]; a.dress({ ...DEFAULT_APPEARANCE, ...l.ap }, l.outfit); return a; }
const NAME = new Map(CATALOGUE_SEED.map((c) => [c.id, c]));

class Builder implements Room {
  group = new THREE.Group(); hots: Hot[] = []; solids: Solid[] = []; b: Batch; signs = new SignAtlas(1024); private jobs: Promise<unknown>[] = []; private ticks: ((dt: number, t: number) => void)[] = []; private ends: (() => void)[] = [];
  ready: Promise<unknown> = Promise.resolve();
  constructor(private mats: Mats, public w: number, public d: number, public h: number) { this.b = new Batch(mats); }
  /** Floor, walls with skirting, ceiling with light panels, and the exit door on the +z wall. */
  shell(floor: MatName, floorTint: string, wall: string, o: { windows?: Facing2[]; lights?: boolean; wallMat?: MatName } = {}): this {
    const { w, d, h, b } = this, W = o.wallMat ?? 'matte';
    b.add(floor, slab(-w / 2, -d / 2, w / 2, d / 2, 0), undefined, floorTint);
    b.add('glow', slab(-w / 2, -d / 2, w / 2, d / 2, 0).rotateX(Math.PI), at(0, h, 0), o.lights === false ? '#1a1926' : '#bdb9b1');
    for (const [len, x, z, ry, f] of [[w, 0, -d / 2, 0, 'n'], [w, 0, d / 2, Math.PI, 's'], [d, -w / 2, 0, Math.PI / 2, 'w'], [d, w / 2, 0, -Math.PI / 2, 'e']] as const) {
      const m = at(x, 0, z, ry), put = (q: THREE.BufferGeometry, mat: MatName, px: number, py: number, pz: number, c: string) => b.add(mat, q, m.clone().multiply(at(px, py, pz)), c);
      const holes: [number, number, number, number][] = o.windows?.includes(f) ? Array.from({ length: Math.max(1, Math.floor(len / 4)) }, (_, i, ) => { const n = Math.max(1, Math.floor(len / 4)); return [(i - (n - 1) / 2) * 4, 0.85, 2.3, Math.min(h - 1.3, 2.1)]; }) : f === 's' ? [[0, 0, 1.3, 2.2]] : [];
      let cur = -len / 2;
      for (const [hx, hy, hw, hh] of holes) {
        put(boxGeo(hx - hw / 2 - cur + 0.012, h, 0.16), W, (hx - hw / 2 + cur) / 2, h / 2, -0.08, wall); if (hy) put(boxGeo(hw + 0.012, hy, 0.16), W, hx, hy / 2, -0.08, wall); put(boxGeo(hw + 0.012, h - hy - hh, 0.16), W, hx, (h + hy + hh) / 2, -0.08, wall); cur = hx + hw / 2;
        if (hy) { this.view(m, hx, hy, hw, hh); for (const [bx, by, bw, bh] of [[0, 0, hw + 0.16, 0.07], [0, hh, hw + 0.16, 0.07], [-hw / 2, hh / 2, 0.07, hh], [hw / 2, hh / 2, 0.07, hh], [0, hh / 2, 0.045, hh]]) put(boxGeo(bw, bh, 0.2), 'paint', hx + bx, hy + by, -0.05, '#faf7f0'); put(boxGeo(hw + 0.3, 0.04, 0.26), 'paint', hx, hy - 0.05, 0.05, '#faf7f0'); }
        else { put(boxGeo(hw - 0.12, hh - 0.06, 0.06), 'wood', hx, hh / 2 - 0.03, -0.06, '#c49a6c'); for (const k of [-1, 1]) put(boxGeo(0.09, hh + 0.09, 0.22), 'paint', hx + (k * hw) / 2, hh / 2, -0.05, '#faf7f0'); put(boxGeo(hw + 0.2, 0.09, 0.22), 'paint', hx, hh + 0.04, -0.05, '#faf7f0'); put(new THREE.SphereGeometry(0.035, 12, 8), 'metal', hx - 0.48, 1.02, 0.01, '#d8c08a'); }
      }
      put(boxGeo(len / 2 - cur + 0.012, h, 0.16), W, (len / 2 + cur) / 2, h / 2, -0.08, wall); 
      if (f === 's') for (const k of [-1, 1]) put(boxGeo(len / 2 - 0.75, 0.11, 0.03), 'paint', k * (len / 4 + 0.35), 0.055, 0.015, '#faf7f0'); else put(boxGeo(len, 0.11, 0.03), 'paint', 0, 0.055, 0.015, '#faf7f0');
    }
    if (o.lights !== false) { const nx = Math.max(1, Math.round(w / 5)), nz = Math.max(1, Math.round(d / 5)); for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) b.box('glow', ((i + 0.5) / nx - 0.5) * w, h - 0.015, ((j + 0.5) / nz - 0.5) * d, 1.3, 0.03, 0.22, '#fff3da'); }
    this.hot(0, 1.2, d / 2 - 0.5, 1.9, 'Step outside', { t: 'leave' });
    return this;
  }
  /** A painted street view behind the window glass. */
  private view(m: THREE.Matrix4, x: number, y: number, w: number, h: number): void {
    const c = document.createElement('canvas'); c.width = 256; c.height = 240; const g = c.getContext('2d')!, s = g.createLinearGradient(0, 0, 0, 240); s.addColorStop(0, '#8fbfe0'); s.addColorStop(0.7, '#e3eef0'); g.fillStyle = s; g.fillRect(0, 0, 256, 240);
    for (let i = 0; i < 7; i++) { const q = 30 + ((i * 53 + x * 31) % 47), t = 90 + ((i * 71 + Math.abs(x) * 17) % 70); g.fillStyle = ['#c9a58a', '#b6c3c9', '#d8c9b0', '#9fb4c2'][i % 4]; g.fillRect(i * 38, t, q, 240); g.fillStyle = '#ffffff66'; for (let a = 0; a < 3; a++) for (let e = 0; e < 5; e++) g.fillRect(i * 38 + 5 + a * 10, t + 8 + e * 16, 5, 8); }
    g.fillStyle = '#5f8f52'; for (let i = 0; i < 9; i++) { g.beginPath(); g.arc(i * 32, 226, 24, 0, 7); g.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t })); p.applyMatrix4(m.clone().multiply(at(x, y + h / 2, -0.15))); this.group.add(p);
  }
  hot(x: number, y: number, z: number, r: number, label: string, act: Act, job?: string): this { this.hots.push({ x, y, z, r, label, act, job }); return this; }
  solid(x: number, z: number, w: number, d: number, top = 1.1): this { this.solids.push(box(x, z, w, d, top)); return this; }
  tick(f: (dt: number, t: number) => void): this { this.ticks.push(f); return this; }
  sign(text: string, x: number, y: number, z: number, w = 1.6, h = 0.34, ry = 0, bg = '#14212b', sub?: string): this { this.signs.add(text, w, h, at(x, y, z, ry), bg, '#ffffff', sub); return this; }
  put(item: string, x: number, z: number, ry = 0, y = 0, buy = true): this {
    const c = NAME.get(item)!, m = c.meta as { w: number; d: number; h: number; layer: string };
    this.jobs.push(furniture(item).then((g) => { g.position.set(x, y, z); g.rotation.y = ry; this.group.add(g); }));
    if (m.layer === 'solid') { const s = Math.abs(Math.sin(ry)) > 0.7; this.solid(x, z, s ? m.d : m.w, s ? m.w : m.d, y + m.h); }
    if (buy) this.hot(x, y + Math.min(m.h, 1), z, 1.5 + Math.max(m.w, m.d) / 2, `${c.name}, ${c.price} VC`, { t: 'screen', id: 'item', arg: item });
    return this;
  }
  mannequin(outfit: Partial<Record<Slot, string>>, x: number, z: number, ry: number, buy: string, outline: Appearance['outline'] = 'neutral'): this {
    const a = new Avatar(); a.dress({ ...DEFAULT_APPEARANCE, outline }, outfit, true); a.update(0, { speed: 0 }); a.group.position.set(x, 0.12, z); a.group.rotation.y = ry; this.group.add(a.group); this.ends.push(() => a.dispose());
    this.b.cyl('paint', x, 0.06, z, 0.42, 0.45, 0.12, '#f7f4ec', 28); this.solid(x, z, 0.8, 0.8, 1.8); const c = NAME.get(buy)!; return this.hot(x, 1.25, z, 1.9, `${c.name}, ${c.price} VC`, { t: 'screen', id: 'item', arg: buy });
  }
  npcs(zone: string): this {
    for (const n of NPCS.filter((q) => q.zone === zone)) { const a = npcAvatar(n.id); a.group.position.set(n.x, 0, n.z); a.group.rotation.y = n.yaw; const tag = nameTag(n.name, n.role); tag.position.y = a.headHeight + 0.38; a.group.add(tag); this.group.add(a.group); this.tick((dt) => a.update(dt, { speed: 0 })); this.ends.push(() => { a.dispose(); tag.userData.dispose(); }); this.hot(n.x, 1.3, n.z, 2.8, `Talk to ${n.name}`, { t: 'greet', npc: n.id }); }
    return this;
  }
  car(item: string, x: number, z: number, ry: number, spin = 0, custom: Record<string, string> = {}): Car { const c = new Car({ item, custom, kind: 'owned' }); c.group.position.set(x, spin ? 0.25 : 0, z); c.group.rotation.y = ry; if (spin) this.tick((dt) => { c.group.rotation.y += dt * spin; }); this.group.add(c.group); this.ends.push(() => c.dispose()); return c; }
  /** Job board plus labelled stations. */
  job(id: string): this { const j = JOBS.find((q) => q.id === id) as StationJob; this.hot(j.x, 1.3, j.z, 2.2, `Work here: ${j.name}`, { t: 'job', id }); for (const s of j.stations) this.hot(s.x, 1.15, s.z, 2.4, s.label, { t: 'station', id: s.id }, id); return this; }
  jobSign(id: string, ry: number): this { const j = JOBS.find((q) => q.id === id)!; this.b.cyl('metal', j.x, 0.65, j.z, 0.025, 0.025, 1.3, '#39434a', 8); this.b.cyl('metal', j.x, 0.015, j.z, 0.2, 0.22, 0.03, '#39434a', 20); this.b.add('paint', boxGeo(0.9, 0.6, 0.04), at(j.x, 1.5, j.z, ry), '#f2b632'); this.signs.add('Shifts', 0.82, 0.52, at(j.x, 1.5, j.z, ry).multiply(at(0, 0, 0.025)), '#14212b', '#ffffff', j.name); return this; }
  done(): this { this.group.add(this.b.build(), this.signs.build()); this.ready = Promise.all(this.jobs); return this; }
  update(dt: number, t: number): void { for (const f of this.ticks) f(dt, t); }
  dispose(): void { for (const f of this.ends) f(); this.group.removeFromParent(); disposeTree(this.group, new Set(Object.values(this.mats))); }
}
type Facing2 = 'n' | 's' | 'e' | 'w';

/** Folded clothes, boxed shoes and small goods for shop tables. */
function table(r: Builder, x: number, z: number, w: number, d: number, kind: 'shirts' | 'shoes' | 'watches'): void {
  const b = r.b; b.box('wood', x, 0.82, z, w, 0.07, d, '#e6cfae'); b.box('paint', x, 0.4, z, w - 0.3, 0.8, d - 0.3, '#f7f4ec'); r.solid(x, z, w, d, 0.9);
  const cols = ['#e6785a', '#3f6b4f', '#dfe8f2', '#f2b632', '#6a5a9a', '#2c4270', '#c0433a', '#8cb88a'];
  for (let i = 0; i < 6; i++) for (let k = 0; k < 2; k++) { const px = x - w / 2 + 0.4 + i * ((w - 0.8) / 5), pz = z + (k - 0.5) * d * 0.5;
    if (kind === 'shirts') for (let q = 0; q < 4; q++) b.box('matte', px + (q % 2) * 0.01, 0.88 + q * 0.05, pz, 0.44, 0.045, 0.34, cols[(i * 3 + k * 2 + q) % 8]);
    else if (kind === 'shoes') { b.box('paint', px, 0.9, pz, 0.4, 0.1, 0.3, cols[(i + k * 3) % 8]); for (const s of [-1, 1]) { b.add('paint', new THREE.SphereGeometry(0.05, 12, 8).scale(0.85, 0.75, 2.1), at(px + s * 0.07, 1.0, pz), cols[(i * 2 + k) % 8]); b.add('paint', new THREE.SphereGeometry(0.045, 10, 8).scale(0.9, 1, 1), at(px + s * 0.07, 1.02, pz - 0.055), cols[(i * 2 + k) % 8]); b.add('paint', new THREE.CylinderGeometry(0.05, 0.052, 0.02, 14).scale(0.85, 1, 2.15), at(px + s * 0.07, 0.965, pz), '#ffffff'); } }
    else { b.cyl('matte', px, 0.91, pz, 0.05, 0.06, 0.1, '#2b3a44', 16); b.add('metal', new THREE.TorusGeometry(0.05, 0.01, 8, 20).rotateX(Math.PI / 2), at(px, 0.95, pz), i % 2 ? '#d9a93f' : '#c9d0d5'); b.add('paint', new THREE.CylinderGeometry(0.026, 0.026, 0.014, 16).rotateX(Math.PI / 2), at(px, 0.95, pz + 0.055), i % 2 ? '#fbf6e6' : '#20242a'); }
  }
}
const chairs = (r: Builder, x: number, z: number) => { r.put('table-round', x, z, 0, 0, false); for (let i = 0; i < 2; i++) { const a = i * Math.PI + 0.5, cx = x + Math.cos(a) * 1.1, cz = z + Math.sin(a) * 1.1, yaw = Math.atan2(x - cx, z - cz); r.put('chair-dining', cx, cz, yaw, 0, false); r.solids.pop(); r.hot(cx, 0.9, cz, 1.3, 'Sit down', { t: 'sit', x: cx, z: cz, yaw: yaw + Math.PI, y: 0 }); } };

export function buildInterior(id: string, mats: Mats, ctx: { car?: { item: string; custom: Record<string, string> } | null } = {}): Room {
  const I = INTERIORS[id], r = new Builder(mats, I.w, I.d, I.h), b = r.b;
  switch (id) {
    case 'mall': {
      r.shell('marble', '#f4efe6', '#f3ede4', { windows: ['w', 'e'] }); table(r, -9, -3, 4, 2, 'shirts'); table(r, 0, -3, 4, 2, 'shoes'); table(r, 9, -3, 4, 2, 'watches');
      r.sign('Shirts', -9, 2.9, -3, 2, 0.45, 0, '#b5478f').sign('Shoes', 0, 2.9, -3, 2, 0.45, 0, '#1f7a78').sign('Accessories', 9, 2.9, -3, 2.4, 0.45, 0, '#3f6f8f');
      for (const [x, n] of [[-9, 2], [0, 2], [9, 2.4]]) for (const k of [-1, 1]) b.cyl('metal', x + (k * n) / 2.2, 4.5, -3, 0.01, 0.01, 2.8, '#39434a', 6);
      for (const [x, n, cat] of [[-9, 'Browse clothing', 'clothing'], [0, 'Browse footwear', 'footwear'], [9, 'Browse accessories', 'accessories']] as const) r.hot(x, 1.1, -1.7, 2.3, n, { t: 'screen', id: 'shop', arg: cat });
      b.box('paint', 0, 0.55, -8.4, 6, 1.1, 1, '#b5478f'); b.box('marble', 0, 1.12, -8.4, 6.2, 0.06, 1.15, '#ffffff'); b.box('metal', 1.6, 1.32, -8.4, 0.4, 0.3, 0.06, '#22282c'); r.solid(0, -8.4, 6, 1); r.sign('Lumen Mall', 0, 4.2, -10.95, 7, 1.3, 0, '#b5478f', 'Fashion, footwear and accessories');
      const M: [Partial<Record<Slot, string>>, string, Appearance['outline']][] = [[{ top: 'top-breton', bottom: 'bottom-chino', footwear: 'shoes-court' }, 'top-breton', 'neutral'], [{ top: 'dress-meadow', footwear: 'shoes-loafer', headwear: 'hat-sun' }, 'dress-meadow', 'curved'], [{ top: 'top-sport', bottom: 'bottom-sport', footwear: 'shoes-sport' }, 'top-sport', 'neutral'], [{ outerwear: 'outer-rain', top: 'top-starter', bottom: 'bottom-black', footwear: 'shoes-boot' }, 'outer-rain', 'neutral'], [{ top: 'top-oxford', outerwear: 'outer-bomber', bottom: 'bottom-black', footwear: 'shoes-loafer' }, 'outer-bomber', 'straight'], [{ top: 'dress-dusk', footwear: 'shoes-court', jewellery: 'jewel-chain' }, 'dress-dusk', 'curved'], [{ outerwear: 'outer-denim', top: 'top-sunset', bottom: 'bottom-skirt', footwear: 'shoes-runner' }, 'outer-denim', 'curved'], [{ outerwear: 'outer-icon', top: 'top-icon', bottom: 'bottom-black', footwear: 'shoes-loafer', watch: 'watch-gold' }, 'outer-icon', 'neutral']];
      M.forEach(([o, buy, ol], i) => r.mannequin(o, i < 4 ? -12.4 : 12.4, [-8, -3, 2, 7][i % 4], i < 4 ? -Math.PI / 2 : Math.PI / 2, buy, ol));
      for (const x of [-6, 6]) { b.box('metal', x, 1.25, 9.9, 1.5, 2.5, 0.06, '#c9a24a'); b.add('glass', new THREE.PlaneGeometry(1.36, 2.36), at(x, 1.25, 9.86, Math.PI), '#dfe8ec'); r.hot(x, 1.3, 9.5, 2, 'Try things on', { t: 'screen', id: 'wardrobe' }); }
      r.put('bench-painted', -4, 4.5, 0, 0, false).put('bench-painted', 4, 4.5, 0, 0, false).put('plant-tall', -12.8, 9.8, 0, 0, false).put('plant-tall', 12.8, 9.8, 0, 0, false); r.hot(-4, 0.8, 4.9, 1.4, 'Sit down', { t: 'sit', x: -4, z: 4.55, yaw: Math.PI, y: 0 });
      r.job('shop-assistant').jobSign('shop-assistant', 0); break;
    }
    case 'nestwell': {
      r.shell('wood', '#f0dcc0', '#e9e2d2', { windows: ['w'] }); r.sign('Nestwell Home', 0, 3.6, -7.95, 5, 0.9, 0, '#40725a', 'Everything here can be yours');
      r.put('rug-clay', -6.5, -4.5).put('sofa-linen', -6.5, -6.1).put('table-coffee', -6.5, -4.4).put('armchair-modern', -8.8, -3.4, Math.PI / 2 - 0.3).put('lamp-floor', -4.6, -6.4).put('plant-tall', -9.3, -7.2);
      r.put('rug-tide', 0, -4.5).put('sofa-chester', 0, -6.9).put('table-round', 0, -4.6).put('armchair-classic', 2.2, -3.6, -2.2).put('plant-leafy', -2.5, -7.2);
      r.put('bed-carved', 7.4, -6.2).put('lamp-desk', 9, -5.6).put('shelf-open', 9.4, -2.6, -Math.PI / 2).put('bookshelf', 9.3, -0.6, -Math.PI / 2);
      r.put('cabinet-media', -7.5, 1.2).put('tv-retro', -7.9, 1.2, 0, 0.68).put('vase', -6.8, 1.2, 0, 0.68).put('sofa-classic', -7.5, 4.2, Math.PI).put('table-dining', -1.2, 1.6).put('chair-dining', -1.2, 2.5, Math.PI).put('chair-dining', -1.2, 0.7).put('plant-small', -1.2, 1.6, 0, 0.8).put('planter', 2.8, 1.5).put('bench-painted', 4.4, 7.2, Math.PI);
      r.put('art-dawn', -3.3, -7.94, 0, 1.5).put('art-harbour', 3.4, -7.94, 0, 1.5).put('art-grove', 9.94, 1.5, -Math.PI / 2, 1.4);
      b.box('wood', 7, 0.5, 4, 3, 1, 1, '#d9b98a'); b.box('paint', 7, 1.03, 4, 3.1, 0.06, 1.1, '#40725a'); r.solid(7, 4, 3, 1); r.hot(7, 1.2, 4.6, 2, 'Browse furniture', { t: 'screen', id: 'shop', arg: 'home' }); break;
    }
    case 'showroom': {
      r.shell('tiles', '#dfe5e8', '#e8ecee', { windows: ['w', 'e'] }); r.sign('Velora Motors', 0, 4.6, -9.95, 7, 1.2, 0, '#d4553a', 'Find your kind of driving');
      for (const [x, z, item, c] of [[-9, -3, 'car-ridge', {}], [0, -4, 'car-comet', { decal: 'stripe', wheels: 'alloy' }], [9, -3, 'car-pebble', {}]] as const) { b.cyl('paint', x, 0.11, z, 2.75, 2.85, 0.22, '#f7f4ec', 56); b.add('glow', new THREE.TorusGeometry(2.8, 0.025, 6, 64).rotateX(Math.PI / 2), at(x, 0.2, z), '#ffd873'); r.solid(x, z, 5.4, 5.4, 1.5); r.car(item, x, z, x * 0.1, 0.12, c); const q = NAME.get(item)!; r.hot(x, 1.1, z + 2.9, 2.7, `${q.name}, ${q.price.toLocaleString()} VC`, { t: 'screen', id: 'item', arg: item }); }
      for (const [x, item, ry] of [[-10.5, 'car-avenue', 2.6], [5, 'car-haul', -2.6]] as const) { r.car(item, x, 5.5, ry); r.solid(x, 5.5, 4, 4, 1.5); const q = NAME.get(item)!; r.hot(x, 1.1, 5.5, 3.6, `${q.name}, ${q.price.toLocaleString()} VC`, { t: 'screen', id: 'item', arg: item }); }
      b.box('paint', 11, 0.5, 6, 3, 1, 1, '#d4553a'); b.box('marble', 11, 1.03, 6, 3.1, 0.06, 1.1, '#ffffff'); r.solid(11, 6, 3, 1); r.hot(11, 1.2, 6.7, 2.2, 'Rentals and your cars', { t: 'screen', id: 'cars' }); r.put('plant-tall', -14.2, -9.2, 0, 0, false).put('plant-tall', 14.2, -9.2, 0, 0, false); break;
    }
    case 'garage': {
      r.shell('concrete', '#c9cdd0', '#cfd3d4', { windows: ['e'] }); r.sign('Torque Works', 0, 3.9, -7.95, 5, 0.9, 0, '#e0902f', 'Paint, wheels, decals and interiors');
      const lift = ctx.car; r.car(lift?.item ?? 'car-tutor', 0, -3, 0, 0, lift?.custom ?? {}).group.position.y = 0.55; for (const k of [-1, 1]) { b.box('metal', k * 1.35, 1.1, -3, 0.2, 2.2, 0.35, '#e0902f'); b.box('metal', k * 0.7, 0.48, -3, 0.5, 0.1, 3.4, '#39434a'); } r.solid(0, -3, 2.2, 4.6, 2);
      r.hot(0, 1.3, -0.2, 2.6, lift ? 'Customise your car' : 'Customisation', { t: 'screen', id: 'garage' });
      b.box('metal', -7, 0.45, -7, 5, 0.9, 1, '#4a5d7a'); b.box('wood', -7, 0.93, -7, 5.1, 0.06, 1.05, '#d9b98a'); r.solid(-7, -7, 5, 1); b.box('paint', -7, 2.1, -7.9, 5, 1.5, 0.05, '#39434a');
      for (let i = 0; i < 11; i++) { b.box('metal', -9.2 + i * 0.43, 2.1, -7.84, 0.05, 0.35 + (i % 4) * 0.16, 0.04, '#c9d0d5'); b.cyl('metal', -9.2 + i * 0.43, 1.9 - (i % 4) * 0.08, -7.84, 0.07, 0.07, 0.04, '#c9d0d5', 10); }
      for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) b.add('rubber', new THREE.TorusGeometry(0.26, 0.11, 10, 24).rotateY(Math.PI / 2), at(7.4 + i * 0.5, 0.5 + j * 0.85, -7.3), '#4a4a4e'); b.box('metal', 8.2, 0.9, -7.3, 2.4, 0.05, 0.6, '#e0902f'); r.solid(8.2, -7.3, 2.4, 0.8, 1.8);
      for (const [x, c] of [[-6.3, '#2f9f6a'], [-5.8, '#2f9f6a'], [-5.5, '#d4553a']] as const) b.cyl('paint', x, 1.16, -7, 0.1, 0.1, 0.4, c, 14); b.box('metal', -2.2, 0.55, -3.6, 0.6, 1.1, 0.5, '#d4553a'); b.box('glow', -2.2, 1.3, -3.5, 0.5, 0.35, 0.04, '#4cc3c9'); b.box('paint', 2.2, 0.5, -3.6, 0.35, 1, 0.3, '#f2b632');
      r.job('mechanic').jobSign('mechanic', 0); break;
    }
    case 'cafe': {
      r.shell('wood', '#e3c7a2', '#efdfc8', { windows: ['w', 'e'] }); r.sign('Cafe Solstice', 0, 3.1, -5.95, 4.4, 0.8, 0, '#7a3f20', 'Small drinks, big mugs');
      b.box('wood', 0, 0.5, -3, 8, 1, 0.8, '#b98a5c'); b.box('marble', 0, 1.03, -3, 8.2, 0.06, 0.95, '#f7f4ec'); r.solid(0, -3, 8, 0.9);
      const S = (JOBS[0] as StationJob).stations; for (const s of S) r.sign(s.label, s.x, 0.72, -2.58, 1.15, 0.26, 0, '#7a3f20');
      const X = (id2: string) => S.find((s) => s.id === id2)!.x; for (let i = 0; i < 3; i++) { b.cyl('paint', X('cup-s') - 0.2 + i * 0.2, 1.13, -3, 0.045, 0.035, 0.13, '#ffffff', 16); b.cyl('paint', X('cup-l') - 0.24 + i * 0.24, 1.17, -3, 0.06, 0.045, 0.21, '#ffffff', 16); }
      b.box('metal', X('espresso'), 1.34, -3.05, 0.75, 0.55, 0.5, '#c0433a'); b.box('metal', X('espresso'), 1.2, -2.76, 0.6, 0.06, 0.14, '#22282c'); for (const k of [-0.15, 0.15]) b.cyl('metal', X('espresso') + k, 1.28, -2.76, 0.035, 0.03, 0.08, '#22282c', 12);
      b.cyl('metal', X('milk'), 1.17, -3, 0.07, 0.09, 0.2, '#dfe4e6', 18); b.box('clear', X('ice'), 1.2, -3, 0.5, 0.28, 0.4); for (let i = 0; i < 9; i++) b.box('paint', X('ice') - 0.15 + (i % 3) * 0.15, 1.12 + Math.floor(i / 5) * 0.09, -3.1 + (i % 4) * 0.07, 0.08, 0.08, 0.08, '#dff1f6', i); b.cyl('paint', X('cocoa'), 1.18, -3, 0.12, 0.12, 0.24, '#5a3320', 20); b.cyl('metal', X('cocoa'), 1.31, -3, 0.125, 0.125, 0.03, '#d9b36a', 20);
      b.box('wood', 0, 1.9, -5.8, 7, 0.05, 0.3, '#8f6a45'); for (let i = 0; i < 14; i++) b.cyl('paint', -3.2 + i * 0.5, 2.02, -5.8, 0.06, 0.05, 0.18, ['#e07a5f', '#f7f4ec', '#1f7a78'][i % 3], 12);
      chairs(r, -5.6, 1.5); chairs(r, -2.4, 3.2); chairs(r, 5.6, 2.6); r.put('plant-leafy', -7.3, 5.3, 0, 0, false).put('plant-tall', 7.4, -5.2, 0, 0, false); r.job('cafe-helper').jobSign('cafe-helper', 0); break;
    }
    case 'arena': {
      r.shell('rubber', '#77779a', '#55547a', { lights: false }); r.sign('Orbit Arena', 0, 6.3, -10.95, 9, 1.5, 0, '#8f6bea', 'Dance floor, parties and mini-games');
      b.box('wood', 0, 0.35, -9, 12, 0.7, 3, '#8a7cc0'); r.solid(0, -9, 12, 3, 0.7); b.box('glow', 0, 0.69, -7.48, 12, 0.05, 0.04, '#b79cff'); for (const k of [-4.6, 4.6]) { b.box('matte', k, 1.6, -9.4, 1.1, 1.8, 0.9, '#1d1c2b'); for (const y of [1.2, 1.95]) b.add('metal', new THREE.CylinderGeometry(0.34, 0.34, 0.06, 24).rotateX(Math.PI / 2), at(k, y, -8.93), '#3a3a52'); } b.box('matte', 0, 1.2, -9.3, 2, 1, 0.8, '#2a2940'); b.box('glow', 0, 1.3, -8.88, 1.8, 0.2, 0.02, '#52d0e0');
      const floor = new THREE.InstancedMesh(new THREE.BoxGeometry(1.15, 0.05, 1.15), new THREE.MeshBasicMaterial({ toneMapped: false }), 80), c = new THREE.Color(); for (let i = 0; i < 80; i++) { floor.setMatrixAt(i, at(-5.4 + (i % 10) * 1.2, 0.015, -4.5 + Math.floor(i / 10) * 1.2)); floor.setColorAt(i, c.set('#333')); } r.group.add(floor);
      // gentle, slow colour waves: nothing flashes faster than once a second
      r.tick((_dt, t) => { for (let i = 0; i < 80; i++) { const v = Math.sin(t * 1.1 + (i % 10) * 0.6) + Math.cos(t * 0.8 + Math.floor(i / 10) * 0.7); floor.setColorAt(i, c.setHSL((0.62 + v * 0.1 + t * 0.01) % 1, 0.6, 0.22 + v * 0.07)); } floor.instanceColor!.needsUpdate = true; });
      for (let i = 0; i < 6; i++) b.box('glow', -12.9, 1.5 + i * 0.9, 0, 0.05, 0.08, 18, i % 2 ? '#8f6bea' : '#52d0e0').box('glow', 12.9, 1.5 + i * 0.9, 0, 0.05, 0.08, 18, i % 2 ? '#8f6bea' : '#52d0e0'); for (let i = 0; i < 5; i++) b.box('glow', -8 + i * 4, 7.9, 0, 0.6, 0.06, 0.6, '#efe6ff');
      r.hot(0, 1, -1, 3.4, 'Dance', { t: 'emote', e: 'dance' }); r.put('sofa-chester', -10.8, 5, Math.PI / 2, 0, false).put('sofa-linen', 11.2, 5, -Math.PI / 2, 0, false); r.hot(-10.6, 0.8, 5, 2, 'Sit down', { t: 'sit', x: -10.7, z: 5, yaw: -Math.PI / 2, y: 0 });
      b.box('paint', 8, 1.5, 9.9, 2.4, 1.6, 0.06, '#f2b632'); r.sign('What is on', 8, 1.5, 9.85, 2.2, 1.4, Math.PI, '#14212b', 'Events, hoops and courses'); r.hot(8, 1.4, 9.4, 2.2, 'See what is on', { t: 'screen', id: 'events' }); break;
    }
    case 'cityhall': {
      r.shell('marble', '#efe9dc', '#f0eadc', { windows: ['w', 'e'] }); r.sign('City Hall', 0, 4.5, -7.95, 5, 0.9, 0, '#4a5d7a', 'Classes, property help and community projects');
      b.box('wood', 0, 0.52, -5, 7, 1.04, 1.1, '#a8794e'); b.box('marble', 0, 1.07, -5, 7.2, 0.06, 1.25, '#ffffff'); r.solid(0, -5, 7, 1.2); for (const x of [-8, 8]) for (const z of [-5, 0, 5]) { b.cyl('marble', x, 3, z, 0.34, 0.4, 6, '#faf6ec', 24); b.box('marble', x, 0.15, z, 1, 0.3, 1, '#faf6ec'); r.solid(x, z, 0.9, 0.9, 6); }
      r.hot(-2, 1.2, -4, 2.4, 'Take a class', { t: 'screen', id: 'classes' }).hot(2.2, 1.2, -4, 2.2, 'Property listings', { t: 'screen', id: 'estate' });
      b.box('wood', 6, 1.2, -7.6, 2.8, 0.1, 0.5, '#a8794e'); r.sign('Skyline Garden', 6, 2.2, -7.9, 2.8, 1.5, 0, '#1f7a78', 'A community project'); b.box('grass', 6, 1.3, -7.6, 2.4, 0.08, 0.4, '#9ccc74'); r.hot(6, 1.3, -7, 2.3, 'Community projects', { t: 'screen', id: 'projects' });
      for (const z of [1, 3.2]) for (const x of [-3.6, -1.9, 1.9, 3.6]) { r.put('chair-dining', x, z, Math.PI, 0, false); r.solids.pop(); } r.hot(-1.9, 0.9, 1, 1.3, 'Sit down', { t: 'sit', x: -1.9, z: 1, yaw: 0, y: 0 }); r.put('plant-tall', -9.2, 7.2, 0, 0, false).put('plant-tall', 9.2, 7.2, 0, 0, false); break;
    }
  }
  return r.npcs(`in:${id}`).done();
}

/** A home or shop unit: bare shell, furnished separately from its saved layout. */
export function buildHome(shell: HomeShell, mats: Mats, o: { mine: boolean; business?: { name: string; template: string; color: string; open: boolean } | null; id: string }): Room {
  const s = HOME_SHELLS[shell], r = new Builder(mats, s.w, s.d, s.h), b = r.b, [mat, floor, wall] = ({ studio: ['wood', '#e9d3b2', '#f1ebe0'], premium: ['wood', '#c9a67c', '#e9ece8'], villa: ['tiles', '#efe6d8', '#f4efe6'], cottage: ['wood', '#dcb88a', '#efe6cf'], modern: ['concrete', '#dfe0dd', '#f2f2ef'], shop: ['tiles', '#e8e8e4', '#eeeae2'], tower: ['marble', '#f4efe6', '#ece9e4'] } as Record<HomeShell, [MatName, string, string]>)[shell];
  r.shell(mat, floor, wall, { windows: shell === 'studio' ? ['n'] : shell === 'shop' ? ['e'] : ['n', 'w', 'e'] });
  if (o.mine) r.hot(s.w / 2 - 0.5, 1.4, s.d / 2 - 0.6, 1.5, 'Home controls', { t: 'screen', id: 'home', arg: o.id }); b.box('paint', s.w / 2 - 0.02, 1.4, s.d / 2 - 0.6, 0.03, 0.34, 0.24, '#14212b'); b.box('glow', s.w / 2 - 0.045, 1.4, s.d / 2 - 0.6, 0.01, 0.26, 0.18, '#4cc3c9');
  if (o.business) { b.box('paint', 0, 0.5, -s.d / 2 + 1.5, 3, 1, 0.7, o.business.color); b.box('wood', 0, 1.03, -s.d / 2 + 1.5, 3.1, 0.06, 0.8, '#e6cfae'); r.solid(0, -s.d / 2 + 1.5, 3, 0.7); for (let i = 0; i < 6; i++) { const x = -1.2 + i * 0.48; if (o.business.template === 'cafe') b.cyl('paint', x, 1.16, -s.d / 2 + 1.5, 0.055, 0.042, 0.19, '#ffffff', 16); else if (o.business.template === 'boutique') b.add('metal', new THREE.CylinderGeometry(0.07, 0.07, 0.02, 20).rotateX(1.2), at(x, 1.12, -s.d / 2 + 1.5), ['#e07a5f', '#f2b632', '#5bb8c4'][i % 3]); else b.box('metal', x, 1.15, -s.d / 2 + 1.5, 0.16, 0.18, 0.12, ['#4cc3c9', '#39434a', '#f2b632'][i % 3]); } r.sign(o.business.name, 0, s.h - 0.6, -s.d / 2 + 0.05, 3.6, 0.6, 0, o.business.color, o.business.open ? 'Open' : 'Closed'); r.hot(0, 1.2, -s.d / 2 + 2.2, 2.3, o.mine ? 'Run your business' : `Buy from ${o.business.name}`, { t: 'screen', id: o.mine ? 'business' : 'buyfrom', arg: o.id }); }
  return r.done();
}
