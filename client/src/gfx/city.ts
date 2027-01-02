import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BIG_SCREEN, BENCHES, BOUNDS, BUILDINGS, CIRCUIT_W, DISTRICTS, HOOP, LANDMARKS, PARKING, PLATFORMS, PLOT_SIZE, PROPERTY_SEEDS, ROAD_W, ROAD_X, ROAD_Z, STREETS, WALK_W, circuitPoint, doorOf, faceDir, plotBuilding, signalState, type Building, type Facing } from '../../../shared/world.ts';
import { Batch, SignAtlas, at, boxGeo, disposeTree, rng, scatter, slab, tint, type Mats } from './kit.ts';

const yawOf = (f: Facing) => ({ s: 0, n: Math.PI, e: Math.PI / 2, w: -Math.PI / 2 })[f];
const ROAD_Y = -0.12;
/** Roads sit slightly below the pavement. */
export function groundY(x: number, z: number): number {
  const onX = Math.abs(z) < 100 && ROAD_X.some((r) => Math.abs(x - r) < ROAD_W / 2), onZ = Math.abs(x) < 135 && ROAD_Z.some((r) => Math.abs(z - r) < ROAD_W / 2);
  return onX || onZ || (x >= 135 && x < 160 && Math.abs(z - 30) < ROAD_W / 2) ? ROAD_Y : 0;
}

interface Win { m: THREE.Matrix4; tint: THREE.Color }
/** Adds one building: walls, ground floor, windows, roof and signage. `f` is a local frame with +z pointing out of the door. */
function addBuilding(b: Building, batch: Batch, signs: SignAtlas, wins: Win[], r: () => number): void {
  const side = b.face === 'e' || b.face === 'w', W = side ? b.d : b.w, D = side ? b.w : b.d, H = b.h;
  const base = at(b.x, 0, b.z, yawOf(b.face)), put = (x: number, y: number, z: number, ry = 0) => base.clone().multiply(at(x, y, z, ry));
  const box = (mat: Parameters<Batch['add']>[0], x: number, y: number, z: number, w: number, h: number, d: number, c?: string) => batch.add(mat, boxGeo(w, h, d), put(x, y, z), c);
  const windowAt = (x: number, y: number, z: number, ry: number, w: number, h: number) => wins.push({ m: put(x, y, z, ry).multiply(new THREE.Matrix4().makeScale(w, h, 1)), tint: new THREE.Color().setHSL(0.56 + r() * 0.05, 0.25, r() > 0.86 ? 0.62 : 0.2 + r() * 0.16) });
  const facade = (y0: number, y1: number, floor: number, bay: number, ww: number, wh: number, skipFront = false) => {
    for (const [len, ry, off] of [[W, 0, D / 2], [W, Math.PI, D / 2], [D, Math.PI / 2, W / 2], [D, -Math.PI / 2, W / 2]] as const) {
      if (skipFront && ry === 0) continue;
      const n = Math.max(1, Math.floor((len - 1) / bay)), rot = new THREE.Matrix4().makeRotationY(ry);
      for (let y = y0; y + wh < y1; y += floor) for (let i = 0; i < n; i++) { const p = new THREE.Vector3((i - (n - 1) / 2) * bay, y + wh / 2, off).applyMatrix4(rot); windowAt(p.x, p.y, p.z, ry, ww, wh); }
    }
  };
  const sign = (w: number, h: number, y: number, z: number, bg: string, fg?: string) => signs.add(b.name, w, h, put(0, y, z + 0.02), bg, fg);
  const door = (w = 2.4, h = 2.6, c = '#2b2f33') => {
    box('metal', 0, h / 2, D / 2 + 0.06, w + 0.3, h + 0.15, 0.16, c);
    for (const s of [-1, 1]) { box('glass', (s * w) / 4, h / 2, D / 2 + 0.14, w / 2 - 0.1, h - 0.15, 0.06, '#3a5560'); box('metal', s * 0.1, 1.1, D / 2 + 0.21, 0.04, 0.7, 0.05, '#d9dcde'); }
    box('concrete', 0, 0.02, D / 2 + 1, w + 1.2, 0.06, 2, '#b9b6ae');
  };
  const parapet = (c: string, t = 0.5) => { for (const s of [-1, 1]) { box('concrete', 0, H + t / 2, (s * (D - 0.3)) / 2, W + 0.24, t, 0.4, c); box('concrete', (s * (W - 0.3)) / 2, H + t / 2, 0, 0.4, t, D, c); } };
  const rooftop = () => { for (let i = 0; i < Math.min(5, Math.floor((W * D) / 90)); i++) box('metal', (r() - 0.5) * (W - 5), H + 0.6, (r() - 0.5) * (D - 5), 1.6 + r() * 1.4, 1.2, 1.4 + r(), '#a9afb2'); };
  const c = b.color ?? '#ffffff';

  switch (b.style) {
    case 'glass': {
      box('curtain', 0, (H + 4.5) / 2, 0, W, H - 4.5, D);
      box('concrete', 0, 2.2, 0, W - 1.6, 4.4, D - 1.6, '#8f979b');
      for (let i = 0; i < 5; i++) for (const s of [-1, 1]) batch.add('concrete', new THREE.CylinderGeometry(0.35, 0.35, 4.6, 12), put((i - 2) * (W - 1.2) / 4, 2.3, s * (D / 2 - 0.5)), '#d7d9d8');
      for (const s of [-1, 1]) box('glass', 0, 1.9, s * (D / 2 - 0.78), W - 2.4, 3.4, 0.1, '#3c5560');
      box('metal', 0, 4.55, 0, W + 0.5, 0.35, D + 0.5, '#c6cccf');
      box('curtain', 0, H + 2.4, 0, W * 0.62, 4.8, D * 0.62); box('metal', 0, H + 0.15, 0, W + 0.3, 0.4, D + 0.3, '#b9c1c5');
      batch.add('metal', new THREE.CylinderGeometry(0.06, 0.14, 9, 6), put(0, H + 9, 0), '#d5d9db');
      signs.add(b.name, 7, 1.1, put(0, 3.7, D / 2 + 0.3), '#1d2a33');
      break;
    }
    case 'brick': case 'plaster': case 'concrete': {
      const wall = b.style, trim = wall === 'brick' ? '#e6dfd2' : '#f4f1ea', wc = wall === 'plaster' ? ['#efe2cf', '#dfe3df', '#ead3c4'][Math.floor(r() * 3)] : wall === 'brick' ? ['#ffffff', '#ffe3d2', '#e7d3d0'][Math.floor(r() * 3)] : '#c6d0e2';
      box(wall, 0, H / 2, 0, W, H, D, wc);
      box('concrete', 0, 0.45, 0, W + 0.16, 0.9, D + 0.16, '#a8a49b');
      box('concrete', 0, 3.7, 0, W + 0.22, 0.28, D + 0.22, trim);
      facade(4.5, H - 0.6, 3.3, 2.6, 1.35, 1.75);
      facade(1.05, 3.6, 9, 3.4, 1.9, 1.9, true);
      for (const s of [-1, 1]) for (let x = 2.8; x < W / 2 - 1.2; x += 3) windowAt(s * (x + 0.3), 2.0, D / 2, 0, 2.1, 2);
      door(); box('paint', 0, 3.05, D / 2 + 0.9, 3.6, 0.14, 1.8, b.sign ?? '#3a4a52');
      if (b.sign || b.id === 'stride') sign(Math.min(W - 2, 8), 0.95, 4.15, D / 2 + 0.16, b.sign ?? '#7a4a2c');
      // balconies give apartment blocks some life
      if (b.district === 'residential' && H > 15) for (let y = 7.7; y < H - 3; y += 3.3) for (let x = -W / 2 + 3; x < W / 2 - 2; x += 5.2) {
        box('concrete', x, y - 0.08, D / 2 + 0.6, 2.4, 0.14, 1.2, '#cfcabf'); box('metal', x, y + 0.9, D / 2 + 1.16, 2.4, 0.05, 0.05, '#39434a');
        for (let k = 0; k < 9; k++) box('metal', x - 1.16 + k * 0.29, y + 0.45, D / 2 + 1.16, 0.025, 0.9, 0.025, '#39434a');
        for (const s of [-1, 1]) box('metal', x + s * 1.18, y + 0.9, D / 2 + 0.6, 0.05, 0.05, 1.15, '#39434a');
      }
      parapet(trim); rooftop();
      break;
    }
    case 'villa': {
      box('plaster', 0, 1.65, 0, W, 3.3, D, c); box('plaster', -W * 0.16, 4.2, -0.4, W * 0.68, 1.8, D - 0.8, c);
      box('concrete', 0, 0.2, 0, W + 0.3, 0.4, D + 0.3, '#9d988d');
      const hip = (w: number, d: number, y: number, h: number, x = 0, z = 0) => {
        const a = w / 2 + 0.55, e = d / 2 + 0.55, k = Math.max(0, a - e), L = Math.hypot(h, e), g = new THREE.BufferGeometry(), P: number[] = [], U: number[] = [];
        const tri = (...v: number[][]) => v.forEach((q) => { P.push(q[0], q[1], q[2]); U.push(q[3], q[4]); });
        for (const s of [1, -1]) { tri([-a * s, 0, e * s, 0, 0], [a * s, 0, e * s, a * 2, 0], [k * s, h, 0, a + k, L]); tri([-a * s, 0, e * s, 0, 0], [k * s, h, 0, a + k, L], [-k * s, h, 0, a - k, L]); tri([a * s, 0, e * s, 0, 0], [a * s, 0, -e * s, e * 2, 0], [k * s, h, 0, e, L]); }
        g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.computeVertexNormals();
        batch.add('roof', g, put(x, y, z), '#d9a48c'); box('paint', x, y - 0.06, z, w + 1, 0.14, d + 1, '#f3efe6');
      };
      hip(W, D, 3.4, 1.5); hip(W * 0.68, D - 0.8, 5.15, 1.9, -W * 0.16, -0.4);
      for (const x of [-W * 0.32, W * 0.3]) windowAt(x, 1.75, D / 2, 0, 2.2, 1.6);
      for (const x of [-W * 0.34, -W * 0.16, W * 0.02]) windowAt(x, 4.25, D / 2 - 0.8, 0, 1.3, 1.1);
      for (const s of [-1, 1]) for (const z of [-D * 0.25, D * 0.2]) windowAt((s * W) / 2, 1.75, z, (s * Math.PI) / 2, 1.5, 1.5);
      box('paint', 0, 1.15, D / 2 + 0.05, 1.15, 2.3, 0.14, '#5a3d2a'); box('metal', 0.4, 1.1, D / 2 + 0.16, 0.05, 0.25, 0.06, '#d9b36a');
      box('roof', 0, 2.75, D / 2 + 0.9, 3, 0.14, 1.9, '#d9a48c'); for (const s of [-1, 1]) box('paint', s * 1.3, 1.35, D / 2 + 1.65, 0.16, 2.7, 0.16, '#f3efe6');
      box('deck', 0, 0.06, D / 2 + 1, 3.4, 0.14, 2);
      break;
    }
    case 'shop': case 'showroom': {
      const fh = Math.min(H - 1.6, b.style === 'showroom' ? 5.6 : 3.3);
      box('plaster', 0, H / 2, -0.15, W, H, D - 0.3, c);
      box('metal', 0, fh / 2 + 0.1, D / 2 - 0.1, W - 0.8, fh + 0.2, 0.2, '#30373c');
      const n = Math.max(3, Math.round(W / 3.2)) | 1, pw = (W - 1) / n;
      for (let i = 0; i < n; i++) if (i !== (n - 1) / 2 || pw > 3.4) box('glass', (i - (n - 1) / 2) * pw, fh / 2 + 0.16, D / 2 + 0.02, pw - 0.14, fh - 0.12, 0.05, '#3b5561');
      box('concrete', 0, 0.16, D / 2 + 0.04, W - 0.6, 0.32, 0.14, '#8d8f8c');
      box('paint', 0, fh + 0.85, D / 2 + 0.06, W, 1.3, 0.34, b.sign ?? '#3a4a52');
      sign(Math.min(W - 1, 11), 1.05, fh + 0.85, D / 2 + 0.24, b.sign ?? '#3a4a52');
      if (b.style === 'shop') batch.add('matte', awning(W - 1, 1.7), put(0, fh + 0.16, D / 2 + 0.2), '#ffffff'); else { box('metal', 0, fh + 0.05, D / 2 + 1.5, W + 1, 0.22, 3.2, '#e8ecee'); for (const s of [-1, 1]) box('metal', s * (W / 2 - 1), fh / 2, D / 2 + 2.9, 0.24, fh, 0.24, '#cfd4d6'); }
      door(2.6, 2.7);
      facade(1.1, Math.min(H, 4), 9, 4, 2, 1.5, true);
      if (H > 11) facade(fh + 3, H - 0.8, 3.6, 3, 1.9, 2);
      parapet('#e4e1da', 0.45); rooftop();
      break;
    }
    case 'civic': {
      box('marble', 0, H / 2, 0, W, H, D, c); box('concrete', 0, 0.25, D / 2 + 1.3, W * 0.72, 0.5, 3, '#cfc8b8');
      for (let i = 0; i < 3; i++) box('concrete', 0, 0.08 + i * 0.16, D / 2 + 3.5 - i * 0.35, W * 0.5, 0.16, 0.4, '#d9d3c5');
      for (let i = 0; i < 6; i++) { const x = (i - 2.5) * (W * 0.68) / 5; batch.add('marble', new THREE.CylinderGeometry(0.42, 0.52, 7.4, 18), put(x, 4.2, D / 2 + 2), '#f6f1e6'); box('marble', x, 8, D / 2 + 2, 1.25, 0.35, 1.25, '#f6f1e6'); box('marble', x, 0.62, D / 2 + 2, 1.25, 0.25, 1.25, '#f6f1e6'); }
      box('marble', 0, 8.75, D / 2 + 1.3, W * 0.76, 1.2, 3.4, '#f0eadc');
      const ped = new THREE.Shape([new THREE.Vector2(-W * 0.39, 0), new THREE.Vector2(W * 0.39, 0), new THREE.Vector2(0, 3)]);
      batch.add('marble', new THREE.ExtrudeGeometry(ped, { depth: 3.4, bevelEnabled: false }), put(0, 9.35, D / 2 - 0.4), '#f0eadc');
      signs.add('City Hall', 7, 0.9, put(0, 8.78, D / 2 + 3.03), '#f0eadc', '#4a5d7a');
      batch.add('metal', new THREE.SphereGeometry(4, 28, 14, 0, 6.3, 0, Math.PI / 2), put(0, H + 1.2, -1), '#6f9a94'); batch.add('marble', new THREE.CylinderGeometry(4.3, 4.3, 1.6, 28), put(0, H + 0.5, -1), '#f0eadc'); batch.add('metal', new THREE.ConeGeometry(0.3, 2.6, 8), put(0, H + 6.3, -1), '#d9b36a');
      facade(1.4, 7.5, 9, 3.6, 1.6, 3.2, true); facade(9.6, H, 9, 3.6, 1.6, 1.8, true); door(2.8, 3.2, '#4a3a2a'); parapet('#f0eadc', 0.7);
      break;
    }
    case 'arena': {
      box('concrete', 0, H / 2, 0, W, H, D, c);
      for (let i = 0; i <= 14; i++) { const x = (i / 14 - 0.5) * (W - 0.6), h = H * (0.72 + 0.32 * Math.sin((i / 14) * Math.PI)); for (const s of [-1, 1]) if (s < 0 || Math.abs(x) > 2.6) box('metal', x, h / 2, s * (D / 2 + 0.35), 0.28, h, 0.7, '#8d8aa8'); }
      box('glow', 0, H * 0.58, D / 2 + 0.06, W - 1, 0.18, 0.1, '#b79bff'); box('glow', 0, H * 0.3, D / 2 + 0.06, W - 1, 0.1, 0.1, '#62e0ea');
      box('paint', 0, 4.5, D / 2 + 1.2, 9, 1.4, 1.2, b.sign); signs.add(b.name, 8.6, 1.2, put(0, 4.5, D / 2 + 1.84), b.sign!, '#ffffff'); door(4, 3); parapet('#3a3950', 0.8);
      break;
    }
  }
  if (b.interior || b.id === 'maple') { const g = new THREE.RingGeometry(0.85, 1.02, 40).rotateX(-Math.PI / 2); batch.add('glow', g, put(0, 0.07, D / 2 + 1.7), '#ffd35c'); }
}
function awning(w: number, d: number): THREE.BufferGeometry {
  const n = Math.round(w / 0.6), parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) { const q = boxGeo(w / n, 0.05, d); q.rotateX(0.38).translate((i + 0.5 - n / 2) * (w / n), -0.25, d / 2); parts.push(tint(q, i % 2 ? '#f4efe4' : '#c65a3e')); }
  return mergeGeometries(parts)!;
}
/** Foliage as crossed leaf cards whose normals point away from the crown, which shades like a soft volume. */
export function treeGeometry(seed: number, height: number, spread: number): { leaves: THREE.BufferGeometry; trunk: THREE.BufferGeometry } {
  const r = rng(seed), cards: THREE.BufferGeometry[] = [], crown = new THREE.Vector3(0, height * 0.68, 0);
  for (let i = 0; i < 46; i++) {
    const a = r() * 6.28, v = Math.acos(2 * r() - 1), k = 0.45 + 0.55 * Math.cbrt(r()), p = new THREE.Vector3(Math.sin(v) * Math.cos(a) * spread * k, Math.cos(v) * height * 0.3 * k, Math.sin(v) * Math.sin(a) * spread * k);
    const s = spread * (0.75 + r() * 0.4), q = new THREE.PlaneGeometry(s, s);
    q.applyMatrix4(new THREE.Matrix4().compose(p.clone().add(crown), new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 3, r() * 6, r() * 3)), new THREE.Vector3(1, 1, 1)));
    const pos = q.attributes.position, nor = q.attributes.normal, col = new Float32Array(pos.count * 3), t = new THREE.Vector3();
    for (let j = 0; j < pos.count; j++) { t.fromBufferAttribute(pos, j).sub(crown); const sh = 0.62 + 0.5 * THREE.MathUtils.clamp(t.y / (height * 0.3) * 0.5 + 0.5, 0, 1); t.y += 0.5; t.normalize(); nor.setXYZ(j, t.x, t.y, t.z); col.set([sh, sh, sh * 0.92], j * 3); }
    q.setAttribute('color', new THREE.BufferAttribute(col, 3)); cards.push(q);
  }
  const wood: THREE.BufferGeometry[] = [tint(new THREE.CylinderGeometry(0.1, 0.2, height * 0.62, 8).translate(0, height * 0.31, 0), '#6b5644')];
  for (let i = 0; i < 4; i++) wood.push(tint(new THREE.CylinderGeometry(0.03, 0.08, height * 0.34, 5).translate(0, height * 0.17, 0).rotateZ(0.6).rotateY(i * 1.6 + r()).translate(0, height * 0.45, 0), '#6b5644'));
  return { leaves: mergeGeometries(cards)!, trunk: mergeGeometries(wood)! };
}

export interface PlotState { id: string; building: { blueprint: string; rot: number } | null; status: string }
export class City {
  group = new THREE.Group();
  private signals: { mesh: THREE.InstancedMesh; axis: ('ns' | 'ew')[] };
  private plots = new Map<string, { key: string; group: THREE.Group }>();
  private glass: THREE.MeshStandardMaterial; private frame: THREE.MeshStandardMaterial; private winGeo: { frame: THREE.BufferGeometry; glass: THREE.BufferGeometry };
  private beacon = new THREE.Group(); private shops = new Map<string, THREE.Mesh>();
  banner = new THREE.Group();

  constructor(private mats: Mats, private full: boolean) {
    this.glass = new THREE.MeshStandardMaterial({ roughness: 0.08, metalness: 0.85 }); this.frame = new THREE.MeshStandardMaterial({ color: '#ece8df', roughness: 0.7 });
    const bar = (x: number, y: number, w: number, h: number, d = 0.1) => new THREE.BoxGeometry(w, h, d).translate(x, y, d / 2 - 0.02);
    this.winGeo = { frame: mergeGeometries([bar(0, 0.5, 1.12, 0.08), bar(0, -0.5, 1.2, 0.1, 0.2), bar(-0.52, 0, 0.08, 1.04), bar(0.52, 0, 0.08, 1.04), bar(0, 0.12, 1, 0.035, 0.07)])!, glass: new THREE.PlaneGeometry(1, 1).translate(0, 0, 0.03) };
    const batch = new Batch(mats, 95), signs = new SignAtlas(), wins: Win[] = [], r = rng(42);
    this.ground(batch); this.roads(batch); this.landmarks(batch, signs); this.adventure(batch, signs);
    for (const b of BUILDINGS) addBuilding(b, batch, signs, wins, r);
    this.streetSigns(batch, signs);
    this.group.add(batch.build(), signs.build(), this.windows(wins), this.beacon, this.banner);
    this.signals = this.lights();
    this.greenery(r);
    void this.furniture();
    this.buildBanner();
  }
  private windows(list: Win[]): THREE.Group {
    const g = new THREE.Group(), cells = new Map<string, Win[]>(), v = new THREE.Vector3();
    for (const w of list) { v.setFromMatrixPosition(w.m); const k = `${Math.floor(v.x / 95)}|${Math.floor(v.z / 95)}`; const l = cells.get(k); if (l) l.push(w); else cells.set(k, [w]); }
    for (const l of cells.values()) {
      const f = new THREE.InstancedMesh(this.winGeo.frame, this.frame, l.length), q = new THREE.InstancedMesh(this.winGeo.glass, this.glass, l.length);
      l.forEach((w, i) => { f.setMatrixAt(i, w.m); q.setMatrixAt(i, w.m); q.setColorAt(i, w.tint); });
      f.receiveShadow = true; f.userData.shared = q.userData.shared = true; f.computeBoundingSphere(); q.computeBoundingSphere(); g.add(f, q);
    }
    return g;
  }
  private ground(b: Batch): void {
    const half = ROAD_W / 2, xs = [-135, ...ROAD_X.flatMap((x) => [x - half, x + half]).slice(1, -1), 135], zs = [-100, ...ROAD_Z.flatMap((z) => [z - half, z + half]).slice(1, -1), 100];
    b.add('asphalt', slab(-135, -100, 135, 100, ROAD_Y), undefined, '#c9c9cc'); b.add('asphalt', slab(135, 25, 160, 35, ROAD_Y), undefined, '#c9c9cc');
    const inner: Record<string, ['plaza' | 'grass' | 'pavement', string]> = { '1|1': ['plaza', '#a9bbe4'], '1|2': ['grass', '#93c46c'], '0|0': ['grass', '#93c46c'], '0|1': ['grass', '#93c46c'], '0|2': ['grass', '#93c46c'] };
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const x0 = xs[i * 2 + 1], x1 = xs[i * 2 + 2], z0 = zs[j * 2 + 1], z1 = zs[j * 2 + 2];
      b.box('pavement', (x0 + x1) / 2, -0.1, (z0 + z1) / 2, x1 - x0, 0.2, z1 - z0, '#e2dfd8');
      const [mat, c] = inner[`${i}|${j}`] ?? ['pavement', '#d8d5ce'];
      b.add(mat, slab(x0 + WALK_W, z0 + WALK_W, x1 - WALK_W, z1 - WALK_W, 0.012), undefined, c);
      for (const [x, z, w, d] of [[(x0 + x1) / 2, z0, x1 - x0, 0.22], [(x0 + x1) / 2, z1, x1 - x0, 0.22], [x0, (z0 + z1) / 2, 0.22, z1 - z0], [x1, (z0 + z1) / 2, 0.22, z1 - z0]]) b.box('concrete', x, -0.055, z, w, 0.14, d, '#f2f0ea');
    }
    // outer pavement, then grassland to the horizon, and the shore to the south
    for (const [x0, z0, x1, z1] of [[-139, -104, 139, -100], [-139, 100, 139, 104], [-139, -100, -135, 100], [135, -100, 139, 25], [135, 35, 139, 100]]) { b.box('pavement', (x0 + x1) / 2, -0.1, (z0 + z1) / 2, x1 - x0, 0.2, z1 - z0, '#e2dfd8'); }
    const far = 620;
    for (const q of [[-far, -far, far, -104], [-far, -104, -139, 104], [139, -104, far, 25], [139, 35, far, 104], [160, 25, far, 35]] as [number, number, number, number][]) b.add('grass', slab(q[0], q[1], q[2], q[3], -0.01), undefined, '#8fbf6b');
    for (const z of [25, 35]) b.box('concrete', 149, -0.055, z, 22, 0.14, 0.22, '#f2f0ea');
    b.add('deck', slab(-150, 104, 150, 112, 0.02), undefined, '#f0e2cf'); b.add('pavement', slab(-far, 104, -150, 112, 0)); b.add('pavement', slab(150, 104, far, 112, 0));
    const beach = slab(-far, 112, far, 150, 0); beach.attributes.position.setY(1, -1.6); beach.attributes.position.setY(2, -1.6); beach.computeVertexNormals(); b.add('sand', beach);
    for (let x = -148; x <= 148; x += 4) if (Math.abs(x) > 4) { b.box('metal', x, 0.5, 112, 0.07, 1, 0.07, '#dfe4e5'); }
    for (const s of [-1, 1]) for (const y of [0.55, 1]) b.box('metal', s * 76, y, 112, 144, 0.05, 0.05, '#dfe4e5');
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(1800, 900, 1, 1).rotateX(-Math.PI / 2), this.mats.water); { const uv = sea.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1800, uv.getY(i) * 900); }
    sea.position.set(0, -0.62, 127 + 450); this.group.add(sea);
  }
  private roads(b: Batch): void {
    const y = ROAD_Y + 0.008, line = (x: number, z: number, w: number, d: number, c = '#f4f2ea') => b.add('matte', slab(x - w / 2, z - d / 2, x + w / 2, z + d / 2, y), undefined, c);
    const clear = (v: number, l: number[]) => l.every((q) => Math.abs(v - q) > 9.5);
    for (const x of ROAD_X) for (let z = -92; z <= 92; z += 5) if (clear(z, ROAD_Z)) line(x, z, 0.14, 2.4);
    for (const z of ROAD_Z) for (let x = -127; x <= 127; x += 5) if (clear(x, ROAD_X)) line(x, z, 2.4, 0.14);
    for (let x = 139; x < 158; x += 5) line(x, 30, 2.4, 0.14);
    for (const x of ROAD_X) for (const z of ROAD_Z) for (let k = -4; k <= 4; k += 1.1) {
      if (z > -95) line(x + k, z - 6.6, 0.55, 2.2); if (z < 95) line(x + k, z + 6.6, 0.55, 2.2);
      if (x > -130) line(x - 6.6, z + k, 2.2, 0.55); if (x < 130) line(x + 6.6, z + k, 2.2, 0.55);
    }
    for (const p of PARKING) {
      const ys = p.spots[0], n = p.spots.length, step = p.spots[1].x - p.spots[0].x;
      b.add('asphalt', slab(ys.x - step / 2, ys.z - 3.2, p.spots[n - 1].x + step / 2, ys.z + 3.2, 0.016), undefined, '#b9babf');
      for (let i = 0; i <= n; i++) b.add('matte', slab(ys.x - step / 2 + i * step - 0.07, ys.z - 2.8, ys.x - step / 2 + i * step + 0.07, ys.z + 2.8, 0.024), undefined, '#f4f2ea');
    }
  }
  private streetSigns(b: Batch, s: SignAtlas): void {
    for (const st of STREETS) {
      const mid = [(st.a[0] + st.b[0]) / 2, (st.a[1] + st.b[1]) / 2], ns = st.a[0] === st.b[0], x = mid[0] + (ns ? 7 : 12), z = mid[1] + (ns ? 12 : 7);
      b.cyl('metal', x, 1.4, z, 0.04, 0.04, 2.8, '#4b565c', 8);
      for (const f of [0, Math.PI]) s.add(st.name, 2.3, 0.36, at(x, 2.65, z, (ns ? Math.PI / 2 : 0) + f).multiply(at(0, 0, 0.03)), '#1f5f5c');
    }
    for (const p of PARKING) { const x = p.spots[0].x - 3.4, z = p.spots[0].z; b.cyl('metal', x, 1.3, z, 0.05, 0.05, 2.6, '#4b565c', 8); for (const f of [0, Math.PI]) s.add('P', 0.8, 0.8, at(x, 2.5, z, f).multiply(at(0, 0, 0.06)), '#2a6fb0', '#ffffff', p.name); }
    const gates: Partial<Record<string, [number, number]>> = { auto: [68, -37], shopping: [56, -19.6], entertainment: [56, 41], adventure: [141, 23], cbd: [-34, -37], waterfront: [30, 41] };
    for (const d of DISTRICTS) { const g = gates[d.id]; if (!g) continue; b.box('paint', g[0], 1.15, g[1], 2.6, 2.3, 0.22, d.color); for (const f of [0, Math.PI]) s.add(d.name, 2.5, 1, at(g[0], 1.6, g[1], f).multiply(at(0, 0, 0.12)), '#17252e', '#ffffff', LANDMARKS.filter((l) => l.district === d.id).map((l) => l.name).join('  ·  ')); }
  }
  private landmarks(b: Batch, s: SignAtlas): void {
    // The Beacon: fountain basin and a rising helix of light
    b.cyl('marble', 0, 0.28, 0, 3.9, 4.1, 0.56, '#efe6d6', 48); b.add('marble', new THREE.TorusGeometry(3.85, 0.16, 10, 60).rotateX(Math.PI / 2), at(0, 0.58, 0), '#f6efe2');
    const pool = new THREE.Mesh(new THREE.CircleGeometry(3.7, 40).rotateX(-Math.PI / 2), this.mats.water.clone()); (pool.material as THREE.MeshStandardMaterial).color.set('#3f97a5'); { const uv = pool.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 9, uv.getY(i) * 9); } pool.position.y = 0.6;
    b.cyl('marble', 0, 1, 0, 0.9, 1.3, 1.2, '#efe6d6', 24);
    const pts = (ph: number) => Array.from({ length: 60 }, (_, i) => { const t = i / 59, a = t * 9 + ph, q = 1.15 * (1 - t) + 0.12; return new THREE.Vector3(Math.cos(a) * q, 1.5 + t * 11, Math.sin(a) * q); });
    for (let i = 0; i < 3; i++) b.add(i === 1 ? 'glow' : 'metal', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts((i * Math.PI * 2) / 3)), 120, 0.085, 8), undefined, i === 1 ? '#ffd873' : '#e9d3a0');
    const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 3), new THREE.MeshBasicMaterial({ color: '#fff0c0', toneMapped: false })); orb.position.y = 13;
    const halo = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.045, 8, 48), new THREE.MeshStandardMaterial({ color: '#f2c14e', metalness: 1, roughness: 0.25 })); halo.position.y = 13; halo.name = 'halo';
    this.beacon.add(pool, orb, halo);
    for (let i = 0; i < 3; i++) b.add('plaza', new THREE.RingGeometry(7 + i * 4.2, 7.5 + i * 4.2, 64).rotateX(-Math.PI / 2), at(0, 0.02, 0), i % 2 ? '#c9a36a' : '#8f7a5e');
    // event stage
    b.cyl('wood', 0, 0.02, 17, 6, 6, 0.1, '#e8dcc8', 48); for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.28; b.cyl('metal', Math.cos(a) * 9, 2, 17 + Math.sin(a) * 9 > 21 ? 20.6 : 17 + Math.sin(a) * 9, 0.03, 0.04, 4, '#e9e4d8', 8); }
    // Greenleaf Park: pond, paths, hoop court
    b.add('pavement', slab(-36, 60, 36, 62.6, 0.02), undefined, '#e9dfcb'); b.add('pavement', slab(8, 39, 10.6, 86, 0.02), undefined, '#e9dfcb');
    const pond = new THREE.Mesh(new THREE.CircleGeometry(9, 48).scale(1.35, 0.72, 1).rotateX(-Math.PI / 2), this.mats.water); { const uv = pond.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 24, uv.getY(i) * 13); } pond.position.set(-13, 0.03, 73.4); this.beacon.add(pond);
    const r = rng(5); for (let i = 0; i < 46; i++) { const a = (i / 46) * 6.28; b.add('concrete', new THREE.DodecahedronGeometry(0.34 + r() * 0.3, 0), at(-13 + Math.cos(a) * 12.4, 0.05, 73.4 + Math.sin(a) * 6.75, r() * 6, [1, 0.6, 1]), '#b9b4a8'); }
    b.add('rubber', slab(HOOP.x - 6, 65, HOOP.x + 6, 77.5, 0.025), undefined, '#c9714e'); b.add('matte', slab(HOOP.x - 6, HOOP.throwZ - 0.06, HOOP.x + 6, HOOP.throwZ + 0.06, 0.035));
    b.add('matte', new THREE.RingGeometry(1.75, 1.85, 40, 1, 0, Math.PI).rotateX(-Math.PI / 2), at(HOOP.x, 0.035, HOOP.throwZ, 0));
    b.cyl('metal', HOOP.x, 1.75, HOOP.z + 1.6, 0.09, 0.11, 3.5, '#39434a'); b.box('metal', HOOP.x, 3.35, HOOP.z + 1, 0.1, 0.1, 1.2, '#39434a');
    b.box('paint', HOOP.x, 3.45, HOOP.z + 0.46, 1.84, 1.15, 0.06, '#f7f6f2'); b.box('paint', HOOP.x, 3.32, HOOP.z + 0.425, 0.64, 0.05, 0.02, '#d4553a'); b.box('paint', HOOP.x, 3.74, HOOP.z + 0.425, 0.64, 0.05, 0.02, '#d4553a'); for (const k of [-1, 1]) b.box('paint', HOOP.x + k * 0.3, 3.53, HOOP.z + 0.425, 0.05, 0.46, 0.02, '#d4553a');
    b.add('metal', new THREE.TorusGeometry(HOOP.r, 0.018, 8, 32).rotateX(Math.PI / 2), at(HOOP.x, HOOP.h, HOOP.z), '#e0662f'); b.box('metal', HOOP.x, HOOP.h, HOOP.z + 0.33, 0.12, 0.05, 0.2, '#e0662f');
    for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.28, x0 = Math.cos(a) * HOOP.r, z0 = Math.sin(a) * HOOP.r; b.add('matte', new THREE.TubeGeometry(new THREE.LineCurve3(new THREE.Vector3(x0, 0, z0), new THREE.Vector3(Math.cos(a + 0.5) * 0.14, -0.42, Math.sin(a + 0.5) * 0.14)), 1, 0.007, 4), at(HOOP.x, HOOP.h, HOOP.z), '#ffffff'); }
    // Sunset Pier
    b.box('deck', 0, -0.06, 126, 7, 0.16, 28, '#efe0c9'); for (let z = 114; z <= 139; z += 5) for (const k of [-3.2, 3.2]) { b.cyl('bark', k, -0.9, z, 0.16, 0.18, 2.2, '#8a735a', 8); b.cyl('bark', k, 0.55, z, 0.08, 0.08, 1.1, '#a78f72', 8); }
    for (const k of [-3.2, 3.2]) b.box('bark', k, 1.05, 126.5, 0.1, 0.09, 26, '#a78f72');
    for (const [x, z] of [[-2.6, 133], [2.6, 133], [-2.6, 138], [2.6, 138]]) b.cyl('paint', x, 1.5, z, 0.11, 0.11, 3, '#f6f2e8', 10);
    b.add('roof', new THREE.ConeGeometry(5, 1.9, 4).rotateY(Math.PI / 4).scale(0.95, 1, 0.95), at(0, 3.9, 135.5), '#d9a48c'); s.add('Sunset Pier', 3.4, 0.55, at(0, 3.3, 112.3, Math.PI), '#1f5f5c'); s.add('Sunset Pier', 3.4, 0.55, at(0, 3.3, 112.25), '#1f5f5c'); for (const k of [-1.9, 1.9]) b.cyl('paint', k, 1.8, 112.3, 0.07, 0.07, 3.6, '#f6f2e8', 8);
  }
  private adventure(b: Batch, s: SignAtlas): void {
    const N = 260, strip = (w0: number, w1: number, y: number, color: (i: number) => string) => {
      const P: number[] = [], U: number[] = [], C: number[] = [], I: number[] = []; let run = 0;
      for (let i = 0; i <= N; i++) {
        const [x, z] = circuitPoint(i / N), [x2, z2] = circuitPoint((i + 0.5) / N), l = Math.hypot(x2 - x, z2 - z) || 1, nx = -(z2 - z) / l, nz = (x2 - x) / l, c = new THREE.Color(color(i));
        P.push(x + nx * w0, y, z + nz * w0, x + nx * w1, y, z + nz * w1); U.push(w0, run, w1, run); C.push(c.r, c.g, c.b, c.r, c.g, c.b); run += l * 2;
        if (i < N) { const k = i * 2; I.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(w1 > w0 ? I.reverse() : I); g.computeVertexNormals();
      if (g.attributes.normal.getY(0) < 0) { g.setIndex([...g.index!.array].reverse()); g.computeVertexNormals(); }
      return g;
    };
    const h = CIRCUIT_W / 2;
    b.add('asphalt', strip(-h, h, 0.03, () => '#a9abb2')); for (const k of [-1, 1]) b.add('paint', strip(k * h, k * (h + 0.7), 0.05, (i) => (i % 4 < 2 ? '#c8402f' : '#f4f2ea')));
    for (let i = 0; i < 10; i++) for (let j = 0; j < 2; j++) b.add('matte', slab(172 - h + i * 1.1, 8 + j * 0.8, 172 - h + (i + 1) * 1.1, 8.8 + j * 0.8, 0.045), undefined, (i + j) % 2 ? '#1c1f22' : '#f4f2ea');
    for (const k of [-1, 1]) b.box('metal', 172 + k * (h + 1.3), 2.8, 8.4, 0.35, 5.6, 0.35, '#39434a'); b.box('paint', 172, 5.6, 8.4, CIRCUIT_W + 3, 1.2, 0.5, '#e07a3f');
    for (const f of [0, Math.PI]) s.add('Ridgeline Circuit', 9, 1, at(172, 5.6, 8.4, f).multiply(at(0, 0, 0.27)), '#e07a3f');
    b.add('asphalt', slab(158, 20, 172 - h + 0.5, 36, 0.02), undefined, '#b9babf'); b.add('asphalt', slab(142, 36, 168, 45, 0.02), undefined, '#b9babf');
    for (let i = 0; i < 22; i++) { const [x, z] = circuitPoint(0.03 + i / 22), [x2, z2] = circuitPoint(0.035 + i / 22), l = Math.hypot(x2 - x, z2 - z), q = h + 2.6; for (let k = 0; k < 3; k++) b.add('matte', new THREE.TorusGeometry(0.34, 0.16, 8, 14).rotateX(Math.PI / 2), at(x - ((z2 - z) / l) * q, 0.16 + k * 0.3, z + ((x2 - x) / l) * q), k === 1 ? '#f4f2ea' : '#2a2c30'); }
    // grandstand
    for (let i = 0; i < 5; i++) b.box('concrete', 158 - i * 1.1, 0.3 + i * 0.3, -18, 1.1, 0.6 + i * 0.6, 30, '#cfcdc6'); for (let i = 0; i < 5; i++) for (let z = -32; z < -4; z += 1) b.box('paint', 158 - i * 1.1, 0.75 + i * 0.6, z, 0.5, 0.12, 0.62, ['#e07a3f', '#2f7f86', '#f2c14e'][(i + Math.round(z)) % 3 < 0 ? 0 : (i + Math.abs(Math.round(z))) % 3]);
    // parkour
    b.add('rubber', slab(160, 50, 214, 90, 0.018), undefined, '#8fa7b5');
    PLATFORMS.forEach((p, i) => { const c = ['#e07a3f', '#2f9f9a', '#f2c14e', '#8f6bea'][i % 4]; b.box('concrete', p.x, p.top / 2 - 0.06, p.z, p.w - 0.1, p.top - 0.12, p.d - 0.1, '#e4e1da'); b.box('rubber', p.x, p.top - 0.07, p.z, p.w, 0.14, p.d, c); });
    b.box('rubber', 168.3, 0.3, 62, 2.2, 0.6, 3, '#e07a3f');
    b.cyl('metal', 164, 2, 58.5, 0.07, 0.07, 4, '#39434a', 8); b.cyl('metal', 164, 2, 65.5, 0.07, 0.07, 4, '#39434a', 8); s.add('Skyline Parkour', 6.9, 0.9, at(164, 3.8, 62, -Math.PI / 2), '#2f9f9a'); s.add('Skyline Parkour', 6.9, 0.9, at(164.02, 3.8, 62, Math.PI / 2), '#2f9f9a');
  }
  private lights() {
    const axis: ('ns' | 'ew')[] = [], ms: THREE.Matrix4[] = [], b = new Batch(this.mats, 0);
    for (const x of ROAD_X) for (const z of ROAD_Z) {
      for (const [dx, dz, ry, ax] of [[6.2, 6.2, 0, 'ns'], [-6.2, -6.2, Math.PI, 'ns'], [6.2, -6.2, Math.PI / 2, 'ew'], [-6.2, 6.2, -Math.PI / 2, 'ew']] as const) {
        b.cyl('metal', x + dx, 1.6, z + dz, 0.06, 0.08, 3.2, '#39434a', 8); b.add('metal', boxGeo(0.34, 0.95, 0.24), at(x + dx, 3.2, z + dz, ry), '#22282c');
        for (let k = 0; k < 3; k++) { ms.push(at(x + dx, 3.5 - k * 0.3, z + dz, ry).multiply(at(0, 0, 0.13))); axis.push(ax); }
      }
    }
    const mesh = new THREE.InstancedMesh(new THREE.CircleGeometry(0.11, 12), new THREE.MeshBasicMaterial({ toneMapped: false }), ms.length);
    ms.forEach((m, i) => { mesh.setMatrixAt(i, m); mesh.setColorAt(i, new THREE.Color('#333')); });
    this.group.add(b.build(), mesh);
    return { mesh, axis };
  }
  private greenery(r: () => number): void {
    const spots: [number, number, number][] = [], ok = (x: number, z: number, q = 2.4) => !BUILDINGS.some((b) => { const d = doorOf(b); return (Math.abs(x - b.x) < b.w / 2 + q && Math.abs(z - b.z) < b.d / 2 + q) || Math.hypot(x - d.x, z - d.z) < 4.5; }) && !PROPERTY_SEEDS.some((p) => p.type === 'land_plot' && Math.abs(p.x - x) < 9 && Math.abs(p.z - z) < 9) && !PARKING.some((p) => p.spots.some((s) => Math.hypot(s.x - x, s.z - z) < 5)) && Math.hypot(x - HOOP.x, z - 71) > 9 && Math.hypot(x, z - 17) > 11 && Math.hypot(x - BIG_SCREEN.x, z - BIG_SCREEN.z) > 5 && Math.hypot((x + 13) / 1.35, (z - 73.4) / 0.72) > 10.5;
    const add = (x: number, z: number, s = 1) => { if (ok(x, z)) spots.push([x, z, s]); };
    for (const x of ROAD_X) for (let z = -84; z < 90; z += 11) for (const k of [-7.6, 7.6]) if (ROAD_Z.every((q) => Math.abs(z - q) > 11)) add(x + k, z, 0.9);
    for (const z of ROAD_Z) for (let x = -120; x < 125; x += 11) for (const k of [-7.6, 7.6]) if (ROAD_X.every((q) => Math.abs(x - q) > 11) && !(z === 95 && k > 0)) add(x, z + k, 0.9);
    for (let i = 0; i < 50; i++) { const x = -35 + r() * 70, z = 41 + r() * 44; if (Math.abs(x - 9.3) > 3 && Math.abs(z - 61.3) > 3.2) add(x, z, 0.9 + r() * 0.6); }
    for (const [x, z] of [[-30, -16], [30, -16], [-30, 14], [30, 14], [-22, -18], [22, -18]]) add(x, z, 1);
    for (let i = 0; i < 120; i++) { const q = r() * 3, x = q < 1 ? -168 - r() * 60 : q < 2 ? 250 + r() * 60 : -170 + r() * 430, z = q < 2 ? -130 + r() * 230 : -130 - r() * 50; spots.push([x, z, 1.1 + r() * 0.9]); }
    const kinds = [[11, 6.2, 2.3], [29, 7.4, 2.5], [47, 5.4, 2.6]] as const, trees = this.full ? spots : spots.filter((_, i) => i % 2 === 0), c = new THREE.Color();
    kinds.forEach(([seed, h, w], k) => {
      const g = treeGeometry(seed, h, w), mine = trees.filter((_, i) => i % 3 === k);
      for (const cell of [0, 1, 2]) {
        const set = mine.filter(([x]) => (x < -45 ? 0 : x < 45 ? 1 : 2) === cell);
        if (!set.length) continue;
        const L = new THREE.InstancedMesh(g.leaves, this.mats.leaf, set.length), T = new THREE.InstancedMesh(g.trunk, this.mats.bark, set.length);
        set.forEach(([x, z, s], i) => { const m = at(x, 0, z, r() * 6.28, [s, s * (0.9 + r() * 0.2), s]); L.setMatrixAt(i, m); T.setMatrixAt(i, m); L.setColorAt(i, c.setHSL(0.24 + r() * 0.05, 0.25, 0.78 + r() * 0.2)); });
        L.castShadow = T.castShadow = true; L.receiveShadow = true; L.computeBoundingSphere(); T.computeBoundingSphere(); this.group.add(L, T);
      }
    });
    // hedges and flower beds
    const hedge = treeGeometry(77, 1.15, 0.75), beds: THREE.Matrix4[] = [];
    for (const a of [0.5, 1, 2.1, 2.6, 3.6, 4.1, 5.2, 5.7]) for (let k = 0; k < 4; k++) beds.push(at(Math.cos(a + k * 0.07) * 12.6, -0.35, Math.sin(a + k * 0.07) * 12.6, k));
    for (const b of BUILDINGS.filter((q) => q.style === 'villa')) for (let x = -b.w / 2 + 1; x < b.w / 2; x += 1.2) if (Math.abs(x) > 2.3) beds.push(at(b.x + x, -0.3, b.z + b.d / 2 + 0.9, x));
    const H = new THREE.InstancedMesh(hedge.leaves, this.mats.leaf, beds.length); beds.forEach((m, i) => H.setMatrixAt(i, m)); H.computeBoundingSphere(); H.receiveShadow = true; this.group.add(H);
  }
  private async furniture(): Promise<void> {
    const lamps: THREE.Matrix4[] = [], pots: THREE.Matrix4[] = [], hydrants: THREE.Matrix4[] = [];
    for (const x of ROAD_X) for (let z = -79; z < 90; z += 22) if (ROAD_Z.every((q) => Math.abs(z - q) > 10)) lamps.push(at(x + (Math.round(z) % 2 ? 6 : -6), 0, z, Math.round(z) % 2 ? Math.PI / 2 : -Math.PI / 2, 1.25));
    for (const z of ROAD_Z) for (let x = -109; x < 125; x += 22) if (ROAD_X.every((q) => Math.abs(x - q) > 10)) lamps.push(at(x, 0, z + 6, 0, 1.25));
    for (const s of [-1, 1]) for (const t of [-1, 1]) { lamps.push(at(s * 15, 0, t * 13, 0, 1.25)); pots.push(at(s * 8.6, 0, t * 7, (s * t * Math.PI) / 4, 1.5)); }
    for (const b of BUILDINGS.filter((q) => q.interior)) { const d = doorOf(b, 0.7), [dx, dz] = faceDir(b.face); for (const s of [-1, 1]) pots.push(at(d.x + dz * s * 2.4, 0, d.z + dx * s * 2.4, dz ? 0 : Math.PI / 2, 1.1)); }
    for (const x of [-38, 52, 122]) hydrants.push(at(x, 0, -24)); hydrants.push(at(38.5, 0, 24), at(-38.4, 0, 70));
    const done = await Promise.all([scatter('street_lamp_01', this.full ? lamps : lamps.filter((_, i) => i % 2 === 0)), scatter('painted_wooden_bench', BENCHES.map((b) => at(b.x, 0, b.z, b.yaw, 1.25))), scatter('planter_box_01', pots), scatter('fire_hydrant', hydrants)]);
    this.group.add(...done);
  }
  /** Bunting over the plaza stage, shown while a community event is on. */
  private buildBanner(): void {
    const b = new Batch(this.mats), cols = ['#f2c14e', '#e07a5f', '#5bb8c4', '#a98ce0', '#7cc47f'];
    for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.28, c = ((i + 3) / 8) * 6.28, p = new THREE.Vector3(Math.cos(a) * 9, 4, 17 + Math.sin(a) * 9), q = new THREE.Vector3(Math.cos(c) * 9, 4, 17 + Math.sin(c) * 9); for (const v of [p, q]) v.z = Math.min(v.z, 20.6); const curve = new THREE.QuadraticBezierCurve3(p, p.clone().lerp(q, 0.5).setY(3), q); b.add('matte', new THREE.TubeGeometry(curve, 12, 0.015, 4), undefined, '#ffffff'); for (let k = 1; k < 14; k++) { const t = curve.getPoint(k / 14); b.add('glow', new THREE.SphereGeometry(0.07, 8, 6), at(t.x, t.y - 0.08, t.z), cols[k % 5]); } }
    this.banner.add(b.build(false)); this.banner.visible = false;
  }
  /** Player-built houses and shops on land plots. */
  setPlots(list: PlotState[]): void {
    for (const s of PROPERTY_SEEDS.filter((p) => p.type === 'land_plot')) {
      const st = list.find((q) => q.id === s.id), key = JSON.stringify([st?.building ?? null, st?.status]), cur = this.plots.get(s.id);
      if (cur?.key === key) continue;
      if (cur) { this.group.remove(cur.group); disposeTree(cur.group, new Set([...Object.values(this.mats), this.glass, this.frame])); }
      const g = new THREE.Group(), b = new Batch(this.mats), signs = new SignAtlas(512), wins: Win[] = [], h = PLOT_SIZE / 2, built = st?.building && plotBuilding(s, st.building.blueprint, st.building.rot);
      b.add('grass', slab(s.x - h, s.z - h, s.x + h, s.z + h, 0.03), undefined, built ? '#9ccc74' : '#c9c088');
      for (let i = 0; i <= 8; i++) for (const k of [-h, h]) { b.box('bark', s.x - h + i * 2, 0.35, s.z + k, 0.1, 0.7, 0.1, '#d9cbb0'); b.box('bark', s.x + k, 0.35, s.z - h + i * 2, 0.1, 0.7, 0.1, '#d9cbb0'); }
      if (built) { addBuilding({ ...built, interior: undefined }, b, signs, wins, rng(s.x * 31 + s.z)); const d = doorOf(built, 1.7); b.add('glow', new THREE.RingGeometry(0.85, 1.02, 40).rotateX(-Math.PI / 2), at(d.x, 0.08, d.z), '#9fe0c0'); }
      else { const [dx, dz] = faceDir(s.face), x = s.x + dx * 6, z = s.z + dz * 6; b.cyl('bark', x, 1, z, 0.06, 0.06, 2, '#d9cbb0', 8); for (const f of [0, Math.PI]) signs.add(st?.status === 'owned' ? 'Sold' : 'For sale', 2.2, 0.9, at(x, 1.9, z, yawOf(s.face) + f).multiply(at(0, 0, 0.07)), st?.status === 'owned' ? '#8a8f93' : '#2f7f5f', '#ffffff', s.name); }
      g.add(b.build(), signs.build(), this.windows(wins)); this.group.add(g); this.plots.set(s.id, { key, group: g });
    }
  }
  /** Coloured name boards over open player businesses. */
  setBusinesses(list: { id: string; x: number; z: number; name: string; color: string; open: boolean }[]): void {
    for (const m of this.shops.values()) { this.group.remove(m); disposeTree(m); } this.shops.clear();
    for (const s of list) { const a = new SignAtlas(512); a.add(s.name, 6, 0.9, at(s.x, 3.75, s.z + 0.1), s.color, '#ffffff', s.open ? 'Open' : 'Closed'); const m = a.build(); this.group.add(m); this.shops.set(s.id, m); }
  }
  update(now: number, t: number, near: THREE.Vector3): void {
    const n = this.mats.water.normalMap!; n.offset.set(t * 0.012, t * 0.02);
    const halo = this.beacon.getObjectByName('halo')!; halo.rotation.set(Math.sin(t * 0.5) * 0.5, t * 0.6, 0);
    const c = new THREE.Color(), on = { red: '#ff4b3a', amber: '#ffb930', green: '#45e07a' } as const, order = ['red', 'amber', 'green'] as const;
    this.signals.axis.forEach((a, i) => { const lit = signalState(now, a) === order[i % 3]; this.signals.mesh.setColorAt(i, c.set(lit ? on[order[i % 3]] : '#2a2a2a')); }); this.signals.mesh.instanceColor!.needsUpdate = true;
    void near;
  }
  static inside(x: number, z: number): [number, number] { return [THREE.MathUtils.clamp(x, BOUNDS.minX + 1.5, BOUNDS.maxX - 1.5), THREE.MathUtils.clamp(z, BOUNDS.minZ + 1.5, BOUNDS.maxZ - 1.5)]; }
}
