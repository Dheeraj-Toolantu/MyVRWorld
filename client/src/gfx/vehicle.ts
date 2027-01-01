import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CATALOGUE_SEED } from '../../../shared/catalogue.ts';
import type { VehicleInfo } from '../../../shared/protocol.ts';
import { tint } from './kit.ts';

interface Spec { L: number; W: number; belt: number; roof: number; wheel: number; axle: [number, number]; /** side profile: nose to tail, as [fraction of length, height] */ top: [number, number][]; cabin: [number, number, number, number]; seat: [number, number, number] }
/** Cars face -z. Cabin = windscreen base, windscreen top, rear glass top, rear glass base (fraction of length from the nose). */
export const SPECS: Record<string, Spec> = {
  compact: { L: 3.75, W: 1.72, belt: 0.95, roof: 1.5, wheel: 0.31, axle: [0.18, 0.82], top: [[0, 0.55], [0.03, 0.74], [0.24, 0.92], [0.9, 0.96], [0.985, 0.9], [1, 0.6]], cabin: [0.23, 0.4, 0.86, 0.97], seat: [0.36, 0.5, 0.02] },
  sedan: { L: 4.65, W: 1.84, belt: 0.93, roof: 1.44, wheel: 0.33, axle: [0.185, 0.8], top: [[0, 0.52], [0.02, 0.7], [0.27, 0.9], [0.8, 0.96], [0.985, 0.92], [1, 0.58]], cabin: [0.27, 0.42, 0.68, 0.86], seat: [0.37, 0.45, 0.03] },
  suv: { L: 4.7, W: 1.94, belt: 1.12, roof: 1.78, wheel: 0.38, axle: [0.19, 0.8], top: [[0, 0.68], [0.02, 0.93], [0.25, 1.09], [0.92, 1.13], [0.99, 1.08], [1, 0.7]], cabin: [0.24, 0.37, 0.88, 0.975], seat: [0.4, 0.66, 0.02] },
  utility: { L: 5.3, W: 1.96, belt: 1.15, roof: 1.84, wheel: 0.4, axle: [0.175, 0.79], top: [[0, 0.72], [0.02, 0.98], [0.22, 1.13], [0.56, 1.15], [0.995, 1.15], [1, 0.72]], cabin: [0.22, 0.33, 0.52, 0.555], seat: [0.4, 0.7, -0.04] },
  sports: { L: 4.4, W: 1.94, belt: 0.8, roof: 1.2, wheel: 0.345, axle: [0.185, 0.8], top: [[0, 0.42], [0.03, 0.55], [0.2, 0.74], [0.3, 0.76], [0.78, 0.86], [0.985, 0.82], [1, 0.5]], cabin: [0.3, 0.47, 0.6, 0.88], seat: [0.38, 0.28, 0.06] },
};
const BODY = new Map(CATALOGUE_SEED.filter((c) => c.category === 'vehicle').map((c) => [c.id, { body: c.meta.body as string, color: c.meta.color as string }]));
export const bodyOf = (info: Pick<VehicleInfo, 'item' | 'custom'>) => info.custom.body ?? BODY.get(info.item)?.body ?? 'sedan';
export const trim = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 });
export const glass = new THREE.MeshStandardMaterial({ color: '#16232b', roughness: 0.04, metalness: 0.9, envMapIntensity: 1.2 });
export const lamp = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

function box(w: number, h: number, d: number, x: number, y: number, z: number, c: string, rx = 0): THREE.BufferGeometry { return tint(new THREE.BoxGeometry(w, h, d).rotateX(rx).translate(x, y, z), c); }
const plain = (l: THREE.BufferGeometry[]) => { for (const g of l) { g.deleteAttribute('uv'); if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i)); } return mergeGeometries(l)!; };

export class Car {
  group = new THREE.Group(); spec: Spec; private wheels: THREE.Group[] = []; private steer = new THREE.Group(); private paint: THREE.MeshPhysicalMaterial; private own: THREE.BufferGeometry[] = []; private brake: THREE.Mesh; tag?: THREE.Sprite;
  /** Driver's eye point and the steering wheel, for first-person and VR driving. */
  eye = new THREE.Vector3(); wheelHub = this.steer;
  constructor(info: Pick<VehicleInfo, 'item' | 'custom' | 'kind'>) {
    const body = bodyOf(info), s = (this.spec = SPECS[body] ?? SPECS.sedan), { L, W } = s, Z = (f: number) => (f - 0.5) * L, c = info.custom;
    this.paint = new THREE.MeshPhysicalMaterial({ color: c.paint ?? BODY.get(info.item)?.color ?? '#888', roughness: 0.38, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.06 });
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, shadow = true) => { const q = new THREE.Mesh(g, m); q.castShadow = shadow; q.receiveShadow = true; this.own.push(g); this.group.add(q); return q; };
    const sill = s.wheel * 0.72, R = s.wheel * 1.2, bevel = 0.07;
    // --- painted shell with wheel arches
    const sh = new THREE.Shape(); sh.moveTo(Z(0) + 0.06, sill);
    for (const a of s.axle) { sh.lineTo(Z(a) - R, sill); sh.absarc(Z(a), s.wheel * 0.95, R, Math.PI + 0.22, -0.22, true); sh.lineTo(Z(a) + R, sill); }
    sh.lineTo(Z(1) - 0.05, sill + 0.05); const pts = s.top.map(([f, y]) => new THREE.Vector2(Z(f), y)).reverse(); sh.splineThru(pts); sh.lineTo(Z(0) + 0.06, sill);
    const side = (g: THREE.BufferGeometry, w: number) => g.rotateY(-Math.PI / 2).translate(w / 2, 0, 0);
    const shell = side(new THREE.ExtrudeGeometry(sh, { depth: W - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: 0.05, bevelSegments: 4, curveSegments: 14 }), W - bevel * 2), P = shell.attributes.position;
    for (let i = 0; i < P.count; i++) { const y = P.getY(i), z = P.getZ(i), e = Math.abs(z) / (L / 2), pinch = 1 - 0.1 * Math.max(0, e - 0.72) / 0.28 - 0.035 * Math.max(0, (y - s.belt * 0.72) / s.belt) - 0.03 * Math.max(0, (s.belt * 0.45 - y) / s.belt); P.setX(i, P.getX(i) * pinch); }
    shell.computeVertexNormals(); mesh(shell, this.paint);
    // --- glasshouse
    const [a, b2, d, e] = s.cabin.map(Z), base = s.belt - 0.06, gs = new THREE.Shape([new THREE.Vector2(a, base), new THREE.Vector2(b2, s.roof - 0.03), new THREE.Vector2(d, s.roof - 0.03), new THREE.Vector2(e, base)]), gw = W - 0.24, taper = (g: THREE.BufferGeometry, k = 0.17) => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * (1 - (k * Math.max(0, p.getY(i) - base)) / (s.roof - base))); g.computeVertexNormals(); return g; };
    mesh(taper(side(new THREE.ExtrudeGeometry(gs, { depth: gw, bevelEnabled: false }), gw)), glass);
    const rw = gw * 0.84, roof = new THREE.BoxGeometry(rw, 0.07, d - b2 + 0.16, 6, 1, 8).translate(0, s.roof - 0.01, (b2 + d) / 2), rp = roof.attributes.position; for (let i = 0; i < rp.count; i++) { const u = rp.getX(i) / (rw / 2), v = (rp.getZ(i) - (b2 + d) / 2) / ((d - b2) / 2 + 0.08); rp.setY(i, rp.getY(i) - 0.045 * u * u - 0.03 * v * v); } roof.computeVertexNormals(); mesh(roof, this.paint);
    const pillars: THREE.BufferGeometry[] = [], post = (z0: number, y0: number, z1: number, y1: number, t = 0.07) => { for (const k of [-1, 1]) { const x0 = (k * gw) / 2, x1 = x0 * 0.83, A = new THREE.Vector3(x0, y0, z0), B = new THREE.Vector3(x1, y1, z1), g = new THREE.BoxGeometry(0.06, A.distanceTo(B) + 0.04, t); g.applyMatrix4(new THREE.Matrix4().compose(A.clone().lerp(B, 0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()), new THREE.Vector3(1, 1, 1))); pillars.push(g); } };
    post(a, base, b2, s.roof - 0.03); post(e, base, d, s.roof - 0.03, 0.12); const mid = b2 + (d - b2) * (body === 'utility' ? 0.98 : body === 'sports' ? 0.9 : 0.46); post(mid, base, mid, s.roof - 0.03, 0.08); mesh(mergeGeometries(pillars)!, this.paint);
    // --- trim, cabin and lights
    const inC = c.interior ?? '#3a3d42', T: THREE.BufferGeometry[] = [], G: THREE.BufferGeometry[] = [];
    T.push(box(W * 0.9, 0.14, L * 0.96, 0, sill + 0.02, 0, '#1a1c1f'), box(W * 0.7, 0.16, 0.08, 0, s.top[0][1] - 0.13, Z(0) - 0.02, '#15171a'), box(W * 0.8, 0.12, 0.06, 0, sill + 0.12, Z(0) + 0.01, '#24272b'), box(W * 0.8, 0.14, 0.06, 0, sill + 0.14, Z(1) + 0.0, '#24272b'));
    for (const [f, z] of [[0, Z(0) - 0.07], [1, Z(1) + 0.05]] as const) { T.push(box(0.5, 0.12, 0.02, 0, f ? 0.62 * s.belt : s.top[0][1] - 0.12, z, '#f4f2e8')); }
    for (const k of [-1, 1]) {
      T.push(box(0.2, 0.13, 0.11, k * (W / 2 + 0.06), s.belt + 0.05, a + 0.28, '#1e2124'), box(0.02, 0.025, 0.2, k * (W / 2 + 0.004), s.belt - 0.14, mid - 0.34, '#d7dbdd'), box(0.012, 0.55 * s.belt, 0.014, k * (W / 2 - 0.004), s.belt * 0.66, mid, '#16181a'));
      const hy = s.top[1][1] - 0.06; G.push(tint(new THREE.SphereGeometry(0.11, 14, 10).scale(1.5, 0.7, 0.55).translate(k * W * 0.35, hy, Z(0.018)), '#fff7df'));
    }
    const sx = W * 0.21, [sf, sy] = s.seat, sz = Z(sf) + 0.35;
    for (const k of [-1, 1]) T.push(box(0.48, 0.14, 0.5, k * sx, sy, sz, inC), box(0.46, 0.6, 0.13, k * sx, sy + 0.32, sz + 0.27, inC, 0.18), box(0.26, 0.17, 0.1, k * sx, sy + 0.7, sz + 0.34, inC, 0.1));
    if (body !== 'utility' && body !== 'sports') T.push(box(W * 0.72, 0.14, 0.5, 0, sy, sz + 0.98, inC), box(W * 0.72, 0.56, 0.13, 0, sy + 0.3, sz + 1.25, inC, 0.18));
    T.push(box(W * 0.84, 0.2, 0.34, 0, s.belt - 0.12, a + 0.3, '#24272b'), box(0.3, 0.1, 0.02, 0.0, s.belt - 0.09, a + 0.485, '#4cc3c9'), box(0.24, 0.22, 0.9, 0, sy + 0.04, sz - 0.25, '#2b2e32'), box(W * 0.9, 0.03, L * 0.5, 0, sill + 0.1, 0.1, '#26282b'));
    // the painted shell runs through the cabin, so it is lined with dark trim and a raised dashboard for the view from the seats
    T.push(box(W * 0.86, 0.05, d - a - 0.3, 0, s.belt + 0.03, (a + d) / 2 + 0.08, '#1b1e21'), box(W * 0.84, 0.1, 0.34, 0, s.belt + 0.06, a + 0.34, '#24272b'), box(W * 0.84, 0.03, 0.4, 0, s.belt + 0.115, a + 0.33, '#303439'), box(0.32, 0.15, 0.03, 0, s.belt + 0.15, a + 0.5, '#15181b'), box(0.28, 0.115, 0.01, 0, s.belt + 0.15, a + 0.518, '#3f9fa5'), box(0.26, 0.07, 0.06, -sx, s.belt + 0.15, a + 0.48, '#15181b'));
    if (body === 'utility') { T.push(box(W * 0.84, 0.04, L * 0.4, 0, 0.78, Z(0.78), '#2c2f33')); for (const k of [-1, 1]) T.push(box(0.05, 0.06, L * 0.41, k * W * 0.45, s.belt + 0.06, Z(0.78), '#1e2124')); }
    if (body === 'sports') T.push(box(W * 0.78, 0.03, 0.26, 0, s.belt + 0.26, Z(0.95), '#17191c'), box(0.04, 0.2, 0.12, -W * 0.28, s.belt + 0.15, Z(0.95), '#17191c'), box(0.04, 0.2, 0.12, W * 0.28, s.belt + 0.15, Z(0.95), '#17191c'));
    if (body === 'suv') for (const k of [-1, 1]) T.push(box(0.04, 0.05, (d - b2) * 0.9, k * rw * 0.42, s.roof + 0.07, (b2 + d) / 2, '#1e2124'));
    if (info.kind === 'cab' || info.item === 'car-taxi') { T.push(box(0.62, 0.05, 0.26, 0, s.roof + 0.05, (b2 + d) / 2, '#1e2124')); G.push(box(0.54, 0.16, 0.18, 0, s.roof + 0.15, (b2 + d) / 2, '#ffe9a0')); for (let i = 0; i < 14; i++) for (const k of [-1, 1]) T.push(box(0.012, 0.09, 0.1, k * (W / 2 + 0.002), s.belt - 0.28 + (i % 2) * 0.09, mid - 0.75 + i * 0.1, '#15161a')); }
    if (info.item === 'car-tutor') T.push(box(0.5, 0.18, 0.24, 0, s.roof + 0.12, (b2 + d) / 2, '#c0342f'));
    mesh(plain(T), trim); mesh(plain(G), lamp, false);
    const bl = plain([-1, 1].map((k) => tint(new THREE.BoxGeometry(W * 0.22, 0.1, 0.05).translate(k * W * 0.33, s.belt * 0.83, Z(1) + 0.035), '#ffffff'))); this.brake = mesh(bl, new THREE.MeshBasicMaterial({ color: '#7a1512', toneMapped: false }), false);
    // --- decals
    if (c.decal) this.decal(c.decal, s, a, b2, d, W);
    // --- steering wheel
    const rim = plain([tint(new THREE.TorusGeometry(0.17, 0.014, 10, 48), '#1b1d20'), tint(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 16).rotateX(Math.PI / 2), '#2b2e32'), box(0.34, 0.03, 0.015, 0, 0, 0, '#2b2e32'), box(0.03, 0.17, 0.015, 0, -0.09, 0, '#2b2e32')]); this.own.push(rim); const rimM = new THREE.Mesh(rim, trim); this.steer.add(rimM);
    const holder = new THREE.Group(); holder.position.set(-sx, s.belt + 0.08, Math.max(sz - 0.42, a + 0.6)); holder.rotation.x = -0.38; holder.add(this.steer); this.group.add(holder);
    this.eye.set(-sx, Math.min(s.roof - 0.16, sy + 0.8), sz + 0.1);
    // --- wheels
    const wk = c.wheels ?? 'steel', wc = { steel: '#b4babd', alloy: '#e4e8ea', dark: '#3a3e43', gold: '#d9a93f' }[wk] ?? '#b4babd', n = { steel: 10, alloy: 5, dark: 9, gold: 12 }[wk] ?? 10, w = 0.22, tw: THREE.BufferGeometry[] = [tint(new THREE.CylinderGeometry(s.wheel, s.wheel, w, 30).rotateZ(Math.PI / 2), '#17181a'), tint(new THREE.TorusGeometry(s.wheel * 0.93, s.wheel * 0.09, 8, 30).rotateY(Math.PI / 2).translate(w / 2 - 0.01, 0, 0), '#1d1e21'), tint(new THREE.CylinderGeometry(s.wheel * 0.68, s.wheel * 0.68, 0.02, 26).rotateZ(Math.PI / 2).translate(w / 2 + 0.004, 0, 0), '#2a2d31'), tint(new THREE.TorusGeometry(s.wheel * 0.67, 0.016, 8, 30).rotateY(Math.PI / 2).translate(w / 2 + 0.01, 0, 0), wc), tint(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 14).rotateZ(Math.PI / 2).translate(w / 2 + 0.02, 0, 0), wc)];
    for (let i = 0; i < n; i++) tw.push(tint(new THREE.BoxGeometry(0.025, s.wheel * 0.62, wk === 'alloy' ? 0.075 : 0.032).translate(w / 2 + 0.012, s.wheel * 0.35, 0).rotateX((i / n) * Math.PI * 2), wc));
    const wg = plain(tw); this.own.push(wg);
    for (const f of s.axle) for (const k of [-1, 1]) { const g = new THREE.Group(), m = new THREE.Mesh(wg, trim); m.castShadow = true; if (k < 0) m.rotation.y = Math.PI; const spin = new THREE.Group(); spin.add(m); g.add(spin); g.position.set(k * (W / 2 - 0.13), s.wheel, Z(f)); this.group.add(g); this.wheels.push(g); }
  }
  private decal(kind: string, s: Spec, a: number, b: number, d: number, W: number): void {
    const col = this.paint.color.getHSL({ h: 0, s: 0, l: 0 }).l > 0.55 ? '#20242a' : '#f6f4ee', parts: THREE.BufferGeometry[] = [];
    if (kind === 'stripe') for (const k of [-1, 1]) { parts.push(box(0.2, 0.012, d - b, k * 0.18, s.roof + 0.032, (b + d) / 2, col)); const n = 8; for (let i = 0; i < n; i++) { const z0 = -s.L / 2 + 0.14 + ((a + s.L / 2 - 0.16) * i) / n, z1 = -s.L / 2 + 0.14 + ((a + s.L / 2 - 0.16) * (i + 1)) / n, y = (z: number) => { const f = z / s.L + 0.5, t = s.top; for (let j = 1; j < t.length; j++) if (f <= t[j][0]) { const q = (f - t[j - 1][0]) / (t[j][0] - t[j - 1][0]); return t[j - 1][1] + (t[j][1] - t[j - 1][1]) * q; } return t.at(-1)![1]; }; const l = Math.hypot(z1 - z0, y(z1) - y(z0)); parts.push(box(0.2, 0.012, l, k * 0.18, (y(z0) + y(z1)) / 2 + 0.065, (z0 + z1) / 2, col, -Math.atan2(y(z1) - y(z0), z1 - z0))); } }
    else for (const k of [-1, 1]) for (let i = 0; i < 16; i++) { const t = i / 15; parts.push(box(0.01, kind === 'safe' ? 0.07 : 0.06 + 0.1 * Math.sin(t * Math.PI), (s.L * 0.5) / 14, k * (W / 2 + 0.004), s.belt * 0.62 + (kind === 'safe' ? 0 : Math.sin(t * 6) * 0.07), -s.L * 0.24 + t * s.L * 0.48, kind === 'safe' ? (i % 2 ? '#2f9f6a' : '#f6f4ee') : col)); }
    const g = plain(parts); this.own.push(g); const m = new THREE.Mesh(g, trim); this.group.add(m);
  }
  update(dt: number, speed: number, steer: number, braking: boolean): void {
    this.wheels.forEach((w, i) => { w.children[0].rotation.x -= (speed * dt) / this.spec.wheel; if (i < 2) w.rotation.y = steer * 0.5; });
    this.steer.rotation.z = steer * 2.2; (this.brake.material as THREE.MeshBasicMaterial).color.set(braking ? '#ff3a2a' : '#7a1512');
  }
  dispose(): void { this.group.removeFromParent(); for (const g of this.own) g.dispose(); this.paint.dispose(); (this.brake.material as THREE.Material).dispose(); this.tag?.userData.dispose(); }
}
