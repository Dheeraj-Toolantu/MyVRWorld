import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CATALOGUE_SEED, EYE_COLORS, HAIR_COLORS, SKIN_TONES, type Appearance, type Slot } from '../../../shared/catalogue.ts';
import type { FacePack } from '../../../shared/face.ts';
import { faceOf, type Face, type FaceInfo } from './face.ts';
import type { VrPose } from '../../../shared/protocol.ts';

/** Bones in rest pose: arms hang straight down and the figure faces -z. [parent, x, y, z] in parent space. */
const RIG = {
  hips: [null, 0, 0.92, 0], spine: ['hips', 0, 0.09, 0], chest: ['spine', 0, 0.2, 0], neck: ['chest', 0, 0.25, 0.01], head: ['neck', 0, 0.09, -0.01], eyes: ['head', 0, 0.125, -0.115],
  armL: ['chest', -0.2, 0.17, 0.005], foreL: ['armL', 0, -0.275, 0], handL: ['foreL', 0, -0.25, 0], armR: ['chest', 0.2, 0.17, 0.005], foreR: ['armR', 0, -0.275, 0], handR: ['foreR', 0, -0.25, 0],
  legL: ['hips', -0.095, -0.03, 0], shinL: ['legL', 0, -0.41, 0], footL: ['shinL', 0, -0.4, 0], legR: ['hips', 0.095, -0.03, 0], shinR: ['legR', 0, -0.41, 0], footR: ['shinR', 0, -0.4, 0],
} as const;
type Bone = keyof typeof RIG;
const NAMES = Object.keys(RIG) as Bone[], INDEX = Object.fromEntries(NAMES.map((n, i) => [n, i])) as Record<Bone, number>;
const REST = {} as Record<Bone, THREE.Vector3>;
for (const n of NAMES) { const [p, x, y, z] = RIG[n]; REST[n] = new THREE.Vector3(x, y, z).add(p ? REST[p as Bone] : new THREE.Vector3()); }
/** Skin is matched to the photo when a player wears their own face. */
const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
const LOOK = new Map(CATALOGUE_SEED.map((c) => [c.id, { asset: c.asset, color: (c.meta.color as string) ?? '#888', accent: (c.meta.accent as string) ?? '#fff' }]));

interface Ring { y: number; rx: number; rz: number; x?: number; z?: number; w: [Bone, number][]; c: string; /** share of the weight that follows whichever leg is nearer */ legs?: number }
/** Builds clothing and limbs as stacked elliptical rings whose vertices blend between two bones, so joints bend smoothly. */
class Sculpt {
  private parts: THREE.BufferGeometry[] = [];
  /** Colour can vary with the angle around the body: `front` paints a strip facing forward. */
  loft(rings: Ring[], o: { front?: { c: string; half: number }; cap?: boolean; seg?: number } = {}): void {
    const S = o.seg ?? 18, P: number[] = [], N: number[] = [], C: number[] = [], SI: number[] = [], SW: number[] = [], I: number[] = [], col = new THREE.Color(), fc = o.front && new THREE.Color(o.front.c);
    const ring = (r: Ring, slope: number, color: string) => {
      for (let i = 0; i <= S; i++) {
        const a = (i / S) * Math.PI * 2, cx = Math.cos(a), cz = Math.sin(a), n = new THREE.Vector3(cx / r.rx, slope / Math.max(r.rx, r.rz), cz / r.rz).normalize();
        P.push((r.x ?? 0) + cx * r.rx, r.y, (r.z ?? 0) + cz * r.rz); N.push(n.x, n.y, n.z);
        const front = fc && cz < 0 && Math.abs(cx * r.rx) < o.front!.half; col.set(color); const k = front ? fc : col; C.push(k.r, k.g, k.b);
        if (r.legs) { const k = r.legs, L = THREE.MathUtils.clamp(0.5 - cx, 0, 1); SI.push(INDEX.hips, INDEX.legL, INDEX.legR, 0); SW.push(1 - k, k * L, k * (1 - L), 0); continue; }
        SI.push(INDEX[r.w[0][0]], r.w[1] ? INDEX[r.w[1][0]] : 0, 0, 0); SW.push(r.w[0][1], r.w[1]?.[1] ?? 0, 0, 0);
      }
    };
    const slopes = rings.slice(1).map((b, k) => { const a = rings[k], dy = b.y - a.y; return Math.abs(dy) < 1e-5 ? 0 : ((a.rx + a.rz) / 2 - (b.rx + b.rz) / 2) / dy; });
    // neighbouring bands share a normal unless the outline really turns a corner there, such as a hem
    const blend = (k: number, other: number) => (slopes[other] === undefined || Math.abs(Math.atan(slopes[k]) - Math.atan(slopes[other])) > 0.95 ? slopes[k] : (slopes[k] + slopes[other]) / 2);
    for (let k = 0; k + 1 < rings.length; k++) {
      const a = rings[k], b = rings[k + 1], dy = b.y - a.y, base = P.length / 3;
      ring(a, blend(k, k - 1), a.c); ring(b, blend(k, k + 1), a.c);
      for (let i = 0; i < S; i++) { const q = base + i, t = q + S + 1; if (dy < 0) I.push(q, q + 1, t, q + 1, t + 1, t); else I.push(q, t, q + 1, q + 1, t, t + 1); }
    }
    if (o.cap !== false) for (const [r, s] of [[rings[0], rings[1].y < rings[0].y ? 1 : -1], [rings.at(-1)!, rings.at(-1)!.y < rings.at(-2)!.y ? -1 : 1]] as const) {
      const c = P.length / 3; P.push(r.x ?? 0, r.y + s * Math.min(r.rx, r.rz) * 0.25, r.z ?? 0); N.push(0, s, 0); col.set(r.c); C.push(col.r, col.g, col.b); SI.push(INDEX[r.w[0][0]], r.w[1] ? INDEX[r.w[1][0]] : 0, 0, 0); SW.push(r.w[0][1], r.w[1]?.[1] ?? 0, 0, 0);
      const base = P.length / 3; ring(r, s * 2, r.c); for (let i = 0; i < S; i++) I.push(...(s > 0 ? [c, base + i + 1, base + i] : [c, base + i, base + i + 1]));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(SI, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(SW, 4)); g.setIndex(I);
    this.parts.push(g);
  }
  /** Rigid piece, positioned relative to a bone's rest position. */
  put(g: THREE.BufferGeometry, bone: Bone, color: THREE.ColorRepresentation, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s: [number, number, number] = [1, 1, 1]): void {
    if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
    g.deleteAttribute('uv');
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z).add(REST[bone]), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(...s)));
    const n = g.attributes.position.count, c = new THREE.Color(color), C = new Float32Array(n * 3), SI = new Uint16Array(n * 4), SW = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { c.toArray(C, i * 3); SI[i * 4] = INDEX[bone]; SW[i * 4] = 1; }
    g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('skinIndex', new THREE.BufferAttribute(SI, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(SW, 4));
    this.parts.push(g);
  }
  build(): THREE.BufferGeometry { return mergeGeometries(this.parts)!; }
}
const ball = (r: number, w = 16, h = 12) => new THREE.SphereGeometry(r, w, h);
const dark = (c: string, k = 0.8) => `#${new THREE.Color(c).multiplyScalar(k).getHexString()}`;

function sculpt(ap: Appearance, outfit: Partial<Record<Slot, string>>, dummy = false, face?: FaceInfo): THREE.BufferGeometry {
  const s = new Sculpt(), skin = face?.skin ?? (dummy ? '#d8d2c8' : SKIN_TONES[ap.skin]), hair = HAIR_COLORS[ap.hairColor], look = (k: Slot) => (outfit[k] ? LOOK.get(outfit[k]!) : undefined);
  const g = [0.92, 1, 1.1, 1.22][ap.body], belly = [0, 0, 0.005, 0.045][ap.body], waist = { straight: 1.02, neutral: 0.97, curved: 0.88 }[ap.outline], hip = { straight: 0.96, neutral: 1, curved: 1.07 }[ap.outline], sh = { straight: 1.05, neutral: 1, curved: 0.94 }[ap.outline];
  const top = look('top') ?? { asset: 'tee', color: '#8899aa', accent: '#fff' }, bottom = look('bottom'), dress = top.asset === 'dress', coat = look('outerwear'), shoe = look('footwear') ?? { asset: 'sneaker', color: '#eee', accent: '#999' };
  const stripes = top.asset === 'tee-stripe';

  // --- torso
  const torso = (pad: number, c: (i: number) => string, yEnd = 0.86): Ring[] => {
    const R = (y: number, rx: number, rz: number, w: Ring['w'], z = 0): Ring => ({ y, rx: rx * g + pad, rz: rz * g + pad, z, w, c: '' });
    const base = [R(1.455, 0.062, 0.062, [['neck', 0.5], ['chest', 0.5]], 0.008), R(1.425, 0.115 * sh, 0.083, [['chest', 1]], 0.006), R(1.395, 0.172 * sh, 0.1, [['chest', 1]], 0.004), R(1.33, 0.188 * sh, 0.116, [['chest', 1]], -0.002), R(1.25, 0.177 * sh, 0.122 + (ap.outline === 'curved' ? 0.014 : 0), [['chest', 1]], -0.006), R(1.17, 0.158 * waist, 0.108 + belly * 0.5, [['chest', 0.6], ['spine', 0.4]], -0.003), R(1.08, 0.148 * waist, 0.102 + belly, [['spine', 0.8], ['hips', 0.2]], -belly * 0.4), R(1.0, 0.156 * (waist + hip) / 2, 0.107 + belly, [['hips', 0.8], ['spine', 0.2]], -belly * 0.4), R(0.93, 0.168 * hip, 0.116 + belly * 0.5, [['hips', 1]]), R(yEnd, 0.17 * hip, 0.116, [['hips', 1]])];
    if (!stripes || pad > 0.01) return base.map((r, i) => ({ ...r, c: c(i) }));
    const out: Ring[] = []; let n = 0; // split into bands for striped tops
    for (let i = 0; i + 1 < base.length; i++) for (let k = 0; k < 2; k++) { const a = base[i], b = base[i + 1], t = k / 2, m = (p: number, q: number) => p + (q - p) * t; out.push({ y: m(a.y, b.y), rx: m(a.rx, b.rx), rz: m(a.rz, b.rz), z: m(a.z!, b.z!), w: t < 0.5 ? a.w : b.w, c: n++ % 3 === 2 ? top.accent : top.color }); }
    out.push({ ...base.at(-1)!, c: top.color });
    return out;
  };
  s.loft([{ y: 1.58, rx: 0.052, rz: 0.055, z: 0.004, w: [['head', 0.5], ['neck', 0.5]], c: skin }, { y: 1.5, rx: 0.05, rz: 0.053, z: 0.008, w: [['neck', 1]], c: skin }, { y: 1.44, rx: 0.062, rz: 0.06, z: 0.008, w: [['chest', 1]], c: skin }]);
  s.loft(torso(0, () => top.color, dress ? 0.9 : 0.875));
  if (top.asset === 'shirt') { s.put(new THREE.TorusGeometry(0.064, 0.016, 8, 20), 'neck', top.accent, 0, 0.0, -0.002, Math.PI / 2 - 0.15, 0, 0, [1, 1, 1.5]); for (let i = 0; i < 4; i++) s.put(ball(0.006, 6, 5), i < 2 ? 'chest' : 'spine', top.accent, 0, i < 2 ? 0.1 - i * 0.09 : 0.1 - (i - 2) * 0.09, -0.124 * g); }

  const skirt = (yTop: number, yHem: number, flare: number, c: string, c2: string, pad = 0.008) => {
    const rings: Ring[] = [], n = 7;
    for (let i = 0; i <= n; i++) { const t = i / n, y = yTop + (yHem - yTop) * t; rings.push({ y, rx: 0.168 * hip * g + pad + flare * t, rz: 0.116 * g + belly * 0.5 + pad + flare * t, w: [['hips', 1]], c: i === n - 1 ? c2 : c, legs: t * 0.8 || undefined }); }
    s.loft(rings, { cap: false, seg: 24 }); s.loft(rings.map((r) => ({ ...r, rx: r.rx - 0.004, rz: r.rz - 0.004, c: dark(c, 0.5) })).reverse(), { cap: false, seg: 24 });
  };
  if (dress) skirt(0.95, 0.5, 0.11, top.color, top.accent);

  // --- legs
  const bt = dress ? undefined : bottom ?? { asset: 'trousers', color: '#3c4f73', accent: '#fff' };
  for (const k of ['L', 'R'] as const) {
    const X = REST[`leg${k}`].x, thigh = `leg${k}` as Bone, shin = `shin${k}` as Bone, foot = `foot${k}` as Bone, cloth = bt && bt.asset !== 'skirt' ? (bt.asset === 'shorts' ? 0.56 : 0.09) : 1, pad = 0.008;
    const spec: [number, number, number, Ring['w']][] = [[0.9, 0.086, 0.098, [['hips', 0.7], [thigh, 0.3]]], [0.83, 0.086, 0.096, [[thigh, 0.8], ['hips', 0.2]]], [0.7, 0.077, 0.085, [[thigh, 1]]], [0.56, 0.063, 0.069, [[thigh, 0.85], [shin, 0.15]]], [0.48, 0.055, 0.061, [[thigh, 0.5], [shin, 0.5]]], [0.4, 0.055, 0.061, [[shin, 0.9], [thigh, 0.1]]], [0.28, 0.054, 0.06, [[shin, 1]]], [0.15, 0.042, 0.047, [[shin, 1]]], [0.07, 0.039, 0.044, [[shin, 0.6], [foot, 0.4]]]];
    const lg = (g + 1) / 2;
    s.loft(spec.filter(([y]) => y <= cloth + 0.1).map(([y, rx, rz, w]) => ({ y, rx: rx * lg, rz: rz * lg, x: X, w, c: skin })), { seg: 14 });
    if (bt && bt.asset !== 'skirt') {
      const c = spec.filter(([y]) => y >= cloth - 0.03), rings = c.map(([y, rx, rz, w]): Ring => ({ y, rx: rx * lg + pad + (bt.asset === 'shorts' ? (0.9 - y) * 0.03 : y < 0.4 ? 0.01 : 0), rz: rz * lg + pad + (bt.asset === 'shorts' ? (0.9 - y) * 0.03 : y < 0.4 ? 0.01 : 0), x: X, w, c: bt.color }));
      if (bt.asset === 'shorts') rings[rings.length - 1].y = 0.53;
      s.loft(rings, { seg: 14 });
      if (bt.asset === 'trousers-stripe') for (const [y, b] of [[0.7, thigh], [0.28, shin]] as const) s.put(new THREE.BoxGeometry(0.008, 0.36, 0.022), b, bt.accent, (k === 'L' ? -1 : 1) * (b === thigh ? 0.08 : 0.063) * lg, y - REST[b].y, 0);
    }
    // footwear
    const fc = shoe.color, sole = shoe.asset === 'shoe' ? '#2a1c14' : shoe.accent;
    s.put(ball(0.055, 14, 10), foot, fc, 0, -0.035, -0.055, 0, 0, 0, [0.95, 0.82, 2.05]); s.put(ball(0.05, 12, 8), foot, fc, 0, -0.022, 0.018, 0, 0, 0, [0.98, 1.05, 1.05]);
    s.put(new THREE.CylinderGeometry(0.056, 0.058, 0.022, 18), foot, sole, 0, -0.078, -0.045, 0, 0, 0, [0.96, 1, 2.05]);
    if (shoe.asset === 'sneaker') for (let i = 0; i < 3; i++) s.put(new THREE.BoxGeometry(0.055, 0.006, 0.01), foot, sole, 0, 0.012 - i * 0.008, -0.06 - i * 0.022, -0.35);
    if (shoe.asset === 'boot') s.loft([{ y: 0.23, rx: 0.062, rz: 0.066, x: X, w: [[shin, 1]], c: shoe.accent }, { y: 0.21, rx: 0.06, rz: 0.064, x: X, w: [[shin, 1]], c: fc }, { y: 0.07, rx: 0.053, rz: 0.06, x: X, w: [[foot, 1]], c: fc }], { seg: 14 });
  }
  if (bt) s.loft([{ y: 0.965, rx: 0.16 * hip * g + 0.008, rz: 0.11 * g + belly + 0.008, w: [['hips', 1]], c: bt.color }, { y: 0.9, rx: 0.172 * hip * g + 0.01, rz: 0.118 * g + belly * 0.5 + 0.008, w: [['hips', 1]], c: bt.color }, { y: 0.825, rx: 0.14 * g, rz: 0.1 * g, w: [['hips', 1]], c: bt.color }]);
  if (bt?.asset === 'skirt') skirt(0.96, 0.54, 0.1, bt.color, dark(bt.color, 0.85));

  // --- arms
  const sleeve = (pad: number, yEnd: number, c: string, cuff: string, k: 'L' | 'R') => {
    const X = REST[`arm${k}`].x * sh * ((g + 1) / 2), up = `arm${k}` as Bone, fore = `fore${k}` as Bone, ag = (g + 1) / 2;
    // the top rings lean in under the collar, which gives a sloping shoulder instead of a stuck-on tube
    const spec: [number, number, Ring['w'], number?][] = [[1.432, 0.03, [['chest', 0.8], [up, 0.2]], 0.6], [1.415, 0.045, [['chest', 0.55], [up, 0.45]], 0.78], [1.385, 0.055, [[up, 0.75], ['chest', 0.25]], 0.92], [1.34, 0.058, [[up, 1]]], [1.22, 0.05, [[up, 1]]], [1.13, 0.044, [[up, 0.6], [fore, 0.4]]], [1.07, 0.043, [[fore, 0.85], [up, 0.15]]], [0.98, 0.041, [[fore, 1]]], [0.85, 0.032, [[fore, 1]]], [0.83, 0.031, [[fore, 1]]]];
    const use = spec.filter(([y]) => y >= yEnd);
    s.loft(use.map(([y, r, w, lean], i) => ({ y, rx: r * ag + pad, rz: r * ag + pad, x: X * (lean ?? 1), z: 0.005, w, c: i >= use.length - 2 ? cuff : c })), { seg: 16 });
  };
  const handSkin = (k: 'L' | 'R') => {
    const d = k === 'L' ? 1 : -1, b = `hand${k}` as Bone, ox = REST[`arm${k}`].x * (sh * ((g + 1) / 2) - 1);
    s.put(ball(0.036, 12, 10), b, skin, ox, -0.045, -0.002, 0, 0, 0, [0.62, 1.3, 1.05]);
    for (let i = 0; i < 4; i++) { s.put(new THREE.CapsuleGeometry(0.0095, 0.042, 3, 8), b, skin, ox + d * 0.004, -0.108 + Math.abs(i - 1.4) * 0.006, -0.027 + i * 0.018, 0, 0, d * 0.16); }
    s.put(new THREE.CapsuleGeometry(0.011, 0.034, 3, 8), b, skin, ox + d * 0.012, -0.055, -0.042, 0.55, 0, 0);
  };
  for (const k of ['L', 'R'] as const) {
    sleeve(0, 0.8, skin, skin, k); handSkin(k);
    if (top.asset === 'shirt') sleeve(0.008, 0.84, top.color, top.accent, k); else sleeve(0.011, 1.2, top.color, stripes || dress ? top.accent : top.color, k);
  }

  // --- outerwear, watch, chain, backpack
  if (coat) {
    s.loft(torso(0.02, () => coat.color, coat.asset === 'coat' ? 0.86 : 0.9).slice(1), { front: { c: top.color, half: 0.045 } });
    for (const k of ['L', 'R'] as const) sleeve(0.019, 0.84, coat.color, coat.accent, k);
    if (coat.asset === 'coat') skirt(0.92, 0.56, 0.05, coat.color, coat.color, 0.022);
    s.put(new THREE.TorusGeometry(0.078, 0.02, 8, 20), 'neck', coat.accent, 0, -0.012, 0.006, Math.PI / 2 - 0.2, 0, 0, [1.05, 1, 1.3]);
  }
  const watch = look('watch');
  if (watch) { const ox = REST.armL.x * (sh * ((g + 1) / 2) - 1); s.put(new THREE.TorusGeometry(0.034, 0.007, 8, 18), 'foreL', watch.color, ox, -0.215, 0.005, Math.PI / 2); s.put(new THREE.CylinderGeometry(0.019, 0.019, 0.012, 18), 'foreL', watch.accent, ox - 0.037, -0.215, 0.005, 0, 0, Math.PI / 2); }
  const chain = look('jewellery');
  if (chain) { const pearls = outfit.jewellery === 'jewel-beads'; for (let i = 0; i < 22; i++) { const a = (i / 22) * Math.PI * 2, f = Math.max(0, -Math.sin(a)); s.put(ball(pearls ? 0.0085 : 0.0052, 7, 5), 'chest', chain.color, Math.cos(a) * (0.072 + f * 0.012), 0.222 - f * 0.085, 0.004 + Math.sin(a) * 0.073 - f * (coat ? 0.066 : 0.046) * g); } }
  const bag = look('backpack');
  if (bag) { const z = 0.19 * g + (coat ? 0.02 : 0); s.put(new THREE.CapsuleGeometry(0.1, 0.2, 6, 16), 'spine', bag.color, 0, 0.19, z, 0, 0, 0, [1.3, 1, 0.75]); s.put(new THREE.CapsuleGeometry(0.06, 0.08, 4, 12), 'spine', dark(bag.color, 0.8), 0, 0.1, z + 0.07, 0, 0, Math.PI / 2, [0.9, 1.2, 0.6]); s.put(new THREE.BoxGeometry(0.16, 0.012, 0.01), 'spine', bag.accent, 0, 0.25, z + 0.078); for (const k of [-1, 1]) s.put(new THREE.TorusGeometry(0.125, 0.014, 6, 18, Math.PI), 'chest', bag.accent, k * 0.105 * g, 0.06, 0.02, 0, Math.PI / 2, 0, [1.25, 1.15, 1]); }

  // --- head
  const H = (geo: THREE.BufferGeometry, c: string, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sc: [number, number, number] = [1, 1, 1]) => s.put(geo, 'head', c, x, y, z, rx, ry, rz, sc);
  const skull = ball(0.118, 28, 22), sp = skull.attributes.position;
  for (let i = 0; i < sp.count; i++) { const y = sp.getY(i), z = sp.getZ(i), t = Math.max(0, -y / 0.118); sp.setXYZ(i, sp.getX(i) * (0.94 - t * t * 0.27), y * 1.16, z * (1 - t * 0.1) - t * t * 0.012); if (face) { const a = THREE.MathUtils.smoothstep(-z, -0.03, 0.02); sp.setXYZ(i, sp.getX(i) * (1 - a * 0.3), sp.getY(i) * (1 - a * (y < 0 ? 0.34 : 0.1)), sp.getZ(i) * (1 - a * 0.55)); } } skull.computeVertexNormals();
  H(skull, skin, 0, 0.125, 0);
  for (const k of [-1, 1]) H(ball(0.022, 10, 8), skin, k * 0.109, 0.115, 0.008, 0, 0, k * 0.15, [0.5, 1.15, 0.85]);
  if (!face) H(ball(0.0155, 10, 8), dark(skin, 0.95), 0, 0.098, -0.119, 0.2, 0, 0, [0.95, 1.15, 1.05]);
  if (!dummy && !face) {
  const f = [{ brow: 0, mouth: 0.022, arc: 2.0, eye: 1 }, { brow: -0.12, mouth: 0.028, arc: 2.6, eye: 1.1 }, { brow: 0.2, mouth: 0.024, arc: 1.5, eye: 0.95 }, { brow: -0.22, mouth: 0.02, arc: 1.9, eye: 1.06 }][ap.face];
  for (const k of [-1, 1]) {
    const E = (geo: THREE.BufferGeometry, c: string, x: number, y: number, z: number, sc: [number, number, number] = [1, 1, 1]) => s.put(geo, 'eyes', c, k * 0.0405 + x, y, z, 0, k * -0.2, 0, sc);
    E(ball(0.0195 * f.eye, 14, 10), '#fbfaf6', 0, 0, 0.013, [1, 1.12, 0.62]); E(ball(0.0118 * f.eye, 12, 8), EYE_COLORS[ap.eyes], k * -0.001, -0.001, 0.0045, [1, 1.08, 0.5]); E(ball(0.0066 * f.eye, 8, 6), '#0d0b0a', k * -0.001, -0.001, 0.0004, [1, 1.05, 0.5]); E(ball(0.0026, 6, 5), '#ffffff', k * -0.001 + 0.004, 0.005, -0.0027);
    H(new THREE.CapsuleGeometry(0.0042, 0.027, 3, 8), dark(hair, 0.75), k * 0.042, 0.163, -0.106, 0, k * -0.28, Math.PI / 2 + k * f.brow);
  }
  H(new THREE.TorusGeometry(f.mouth, 0.0034, 6, 16, f.arc), dark(skin, 0.52), 0, 0.062 + f.mouth * 0.55, -0.1075, -0.16, 0, Math.PI * 1.5 - f.arc / 2);
  }

  // --- hair & hats
  const hat = look('headwear'), covered = hat && hat.asset !== 'sunhat', cap = (r: number, th: number, c = hair, tilt = -0.32, sy = 1.1) => H(new THREE.SphereGeometry(r, 26, 14, 0, Math.PI * 2, 0, th), c, 0, 0.13, 0.008, -tilt, 0, 0, [0.96, sy, 1.04]);
  const st = ap.hair;
  if (dummy) { /* shop mannequins have no hair */ } else if (st === 7) { cap(0.131, 1.75, hair, -0.42); s.loft([{ y: 1.66, rx: 0.122, rz: 0.12, z: 0.03, w: [['head', 1]], c: hair }, { y: 1.55, rx: 0.098, rz: 0.094, z: 0.018, w: [['head', 0.6], ['neck', 0.4]], c: hair }, { y: 1.47, rx: 0.105, rz: 0.09, z: 0.01, w: [['neck', 0.6], ['chest', 0.4]], c: hair }, { y: 1.41, rx: 0.15, rz: 0.118, z: 0, w: [['chest', 1]], c: dark(hair, 0.9) }], { cap: false, front: undefined }); }
  else if (st === 6) cap(0.1205, 1.42, `#${new THREE.Color(skin).lerp(new THREE.Color(hair), 0.55).getHexString()}`, -0.3, 1.14);
  else {
    if (!covered || st !== 5) cap(0.1275, 1.5, hair);
    if (!covered) {
      if (st === 0) for (let i = 0; i < 9; i++) { const a = (i - 4) * 0.27; H(ball(0.03, 8, 6), hair, Math.sin(a) * 0.088, 0.232 - Math.abs(a) * 0.02, -0.066 + Math.abs(a) * 0.02, 0.5, 0, -a, [0.9, 1, 1.2]); }
      if (st === 1) { for (let i = 0; i < 7; i++) H(ball(0.036, 10, 8), hair, -0.06 + i * 0.023, 0.226 - i * 0.006, -0.078 + i * 0.004, 0.3, 0, -0.5, [1.4, 0.75, 1]); H(ball(0.05, 12, 8), hair, -0.02, 0.252, -0.01, 0, 0, 0.1, [1.7, 0.55, 1.8]); }
      if (st === 2) for (let i = 0; i < 70; i++) { const a = i * 2.4, v = (i / 70) * 1.75, x = Math.sin(v) * Math.cos(a), z = Math.sin(v) * Math.sin(a); if (z < -0.55 && v > 0.95) continue; H(ball(0.027 + (i % 3) * 0.004, 8, 6), i % 4 ? hair : dark(hair, 1.15), x * 0.122, 0.142 + Math.cos(v) * 0.13, z * 0.128 + 0.008); }
    }
    if (st === 5) for (let i = 0; i < 120; i++) { const a = i * 2.4, v = Math.acos(1 - 1.5 * (i / 120)), x = Math.sin(v) * Math.cos(a), z = Math.sin(v) * Math.sin(a), q = covered ? 0.128 : 0.17; if ((z < -0.42 && v > 0.95) || (covered && v < 1.1)) continue; H(ball(0.036, 8, 6), i % 5 ? hair : dark(hair, 1.2), x * q, 0.15 + Math.cos(v) * q, z * q + 0.02); }
    if (st === 3) s.loft([{ y: 1.73, rx: 0.1, rz: 0.1, z: 0.03, w: [['head', 1]], c: hair }, { y: 1.64, rx: 0.124, rz: 0.09, z: 0.052, w: [['head', 1]], c: hair }, { y: 1.52, rx: 0.12, rz: 0.06, z: 0.078, w: [['head', 0.8], ['neck', 0.2]], c: hair }, { y: 1.38, rx: 0.11, rz: 0.042, z: 0.112 * g, w: [['head', 0.35], ['chest', 0.65]], c: hair }, { y: 1.27, rx: 0.075, rz: 0.025, z: 0.128 * g, w: [['chest', 1]], c: dark(hair, 0.9) }]);
    if (st === 4) { H(ball(0.055, 16, 12), hair, 0, covered ? 0.1 : 0.275, covered ? 0.15 : 0.05, 0, 0, 0, [1, 0.9, 1]); H(new THREE.TorusGeometry(0.034, 0.009, 6, 16), dark(hair, 0.6), 0, covered ? 0.11 : 0.24, covered ? 0.115 : 0.04, covered ? 0 : Math.PI / 2); }
  }
  if (hat) {
    if (hat.asset === 'cap') { H(new THREE.SphereGeometry(0.137, 26, 12, 0, Math.PI * 2, 0, 1.42), hat.color, 0, 0.138, 0.006, 0.12, 0, 0, [0.97, 1.02, 1.06]); H(new THREE.CylinderGeometry(0.105, 0.105, 0.012, 24, 1, false, Math.PI / 2, Math.PI), hat.color, 0, 0.17, -0.105, -0.16, 0, 0, [1, 1, 1.05]); H(ball(0.012, 8, 6), hat.accent, 0, 0.277, 0.01); }
    if (hat.asset === 'beanie') { H(new THREE.SphereGeometry(0.14, 26, 14, 0, Math.PI * 2, 0, 1.5), hat.color, 0, 0.142, 0.012, 0.2, 0, 0, [0.97, 1.14, 1.05]); H(new THREE.TorusGeometry(0.13, 0.019, 10, 28), dark(hat.color, 0.85), 0, 0.158, 0.006, Math.PI / 2 + 0.2, 0, 0, [0.98, 1.06, 1.3]); }
    if (hat.asset === 'sunhat') { H(new THREE.SphereGeometry(0.139, 24, 10, 0, Math.PI * 2, 0, 1.4), hat.color, 0, 0.16, 0.006, 0.08, 0, 0, [1, 0.95, 1.05]); H(new THREE.CylinderGeometry(0.14, 0.27, 0.035, 36, 1, true), hat.color, 0, 0.17, 0.004, 0.08); H(new THREE.CylinderGeometry(0.265, 0.14, 0.035, 36, 1, true), dark(hat.color, 0.7), 0, 0.168, 0.004, 0.08 + Math.PI); H(new THREE.TorusGeometry(0.138, 0.012, 8, 28), hat.accent, 0, 0.192, 0.005, Math.PI / 2 + 0.08); }
  }
  const eye = look('eyewear'), ez = face ? face.bridge + 0.112 : 0;
  if (eye) for (const k of [-1, 1]) { const sh2 = eye.asset === 'shades'; H(new THREE.TorusGeometry(0.0285, 0.0036, 6, 22), eye.color, k * 0.041, 0.126, -0.1265 + ez, 0, k * -0.16, 0, [1.08, sh2 ? 0.85 : 1, 1]); H(new THREE.CapsuleGeometry(0.0026, 0.1, 3, 6), eye.color, k * 0.1, 0.132, -0.07, Math.PI / 2, k * 0.17); if (sh2) H(new THREE.CircleGeometry(0.0285, 20), eye.accent, k * 0.041, 0.126, -0.128 + ez, 0, Math.PI - k * 0.16, 0, [1.08, 0.85, 1]); if (k === 1) H(new THREE.CapsuleGeometry(0.0026, 0.02, 3, 6), eye.color, 0, 0.132, -0.13 + ez, 0, 0, Math.PI / 2); }
  return s.build();
}

const cache = new Map<string, { geo: THREE.BufferGeometry; refs: number }>();
export interface Motion { speed: number; air?: boolean; sit?: boolean; emote?: string; vr?: VrPose; turn?: number; carry?: boolean }
const V = THREE.Vector3, Q = THREE.Quaternion, DOWN = new V(0, -1, 0);

/** A single skinned mesh per person: one draw call, procedurally animated. */
export class Avatar {
  group = new THREE.Group();
  private mesh?: THREE.SkinnedMesh; private face?: { f: Face; mesh: THREE.Mesh }; private bones: Record<Bone, THREE.Bone>; private skeleton: THREE.Skeleton; private key = ''; private phase = Math.random() * 6; private t = Math.random() * 20; private blink = 2; private run = 0; private emoteT = 0; private emote?: string; private scale = 1;
  constructor() {
    this.bones = Object.fromEntries(NAMES.map((n) => { const b = new THREE.Bone(); b.position.set(RIG[n][1], RIG[n][2], RIG[n][3]); return [n, b]; })) as never;
    for (const n of NAMES) { const p = RIG[n][0]; if (p) this.bones[p as Bone].add(this.bones[n]); }
    this.skeleton = new THREE.Skeleton(NAMES.map((n) => this.bones[n]), NAMES.map((n) => new THREE.Matrix4().makeTranslation(-REST[n].x, -REST[n].y, -REST[n].z)));
    this.group.add(this.bones.hips);
  }
  dress(ap: Appearance, outfit: Partial<Record<Slot, string>>, dummy = false, pack?: FacePack | null): void {
    const f = pack ? faceOf(pack) : undefined, key = JSON.stringify([ap, Object.entries(outfit).sort(), dummy, f?.info]);
    if (key === this.key && f === this.face?.f) return;
    this.release(); this.key = key;
    let e = cache.get(key);
    if (!e) { e = { geo: sculpt(ap, outfit, dummy, f?.info), refs: 0 }; cache.set(key, e); }
    e.refs++;
    this.mesh = new THREE.SkinnedMesh(e.geo, material); this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.mesh.userData.shared = true;
    this.mesh.bind(this.skeleton, new THREE.Matrix4()); this.group.add(this.mesh);
    if (f) { this.face = { f, mesh: f.mesh() }; this.bones.head.add(this.face.mesh); }
    this.scale = [0.94, 1, 1.05][ap.height]; this.group.scale.setScalar(this.scale);
  }
  private release(): void { this.face?.mesh.removeFromParent(); this.face?.f.release(); this.face = undefined; const e = cache.get(this.key); if (this.mesh) { this.group.remove(this.mesh); this.mesh = undefined; } if (e && --e.refs <= 0) { e.geo.dispose(); cache.delete(this.key); } this.key = ''; }
  dispose(): void { this.release(); this.skeleton.dispose(); this.group.removeFromParent(); }
  get headHeight(): number { return 1.68 * this.scale; }
  play(e: string): void { this.emote = e; this.emoteT = 0; }
  update(dt: number, m: Motion): void {
    const b = this.bones, s = Math.min(1.6, m.speed / 3.2); this.t += dt; this.emoteT += dt;
    this.run += (THREE.MathUtils.clamp((m.speed - 2.6) / 2.4, 0, 1) - this.run) * Math.min(1, dt * 6);
    this.phase += dt * (m.speed > 0.1 ? 4.2 + m.speed * 1.35 : 0);
    const moving = THREE.MathUtils.clamp(m.speed / 1.1, 0, 1), p = this.phase, r = this.run, set = (n: Bone, x: number, y = 0, z = 0) => b[n].rotation.set(x, y, z), br = Math.sin(this.t * 1.7) * 0.012;
    const amp = (0.34 + r * 0.42) * moving * Math.min(1, 0.6 + s * 0.5), sw = Math.sin(p) * amp;
    b.hips.position.set(0, 0.92 + Math.abs(Math.cos(p)) * 0.03 * moving * (1 + r) - 0.015 * moving, 0);
    set('hips', 0, Math.sin(p) * 0.06 * moving, Math.cos(p) * 0.02 * moving); set('spine', -0.03 * moving - r * 0.14, -Math.sin(p) * 0.08 * moving); set('chest', br, -Math.sin(p) * 0.06 * moving); set('neck', r * 0.08); set('head', -br + Math.sin(this.t * 0.6) * 0.02, Math.sin(this.t * 0.37) * 0.1 * (1 - moving));
    // positive x rotation swings a limb forward (toward -z)
    set('legL', sw); set('legR', -sw); set('shinL', -Math.max(0, Math.sin(p - 1.1)) * (0.55 + r * 0.9) * moving - 0.03); set('shinR', -Math.max(0, Math.sin(p - 1.1 + Math.PI)) * (0.55 + r * 0.9) * moving - 0.03);
    set('footL', Math.max(0, sw) * 0.3); set('footR', Math.max(0, -sw) * 0.3);
    set('armL', -sw * 0.85, 0, -0.07 - r * 0.05); set('armR', sw * 0.85, 0, 0.07 + r * 0.05); set('foreL', 0.14 + r * 1.2 + Math.max(0, -sw) * 0.5); set('foreR', 0.14 + r * 1.2 + Math.max(0, sw) * 0.5); set('handL', 0); set('handR', 0);
    if (m.air) { set('legL', 0.5); set('shinL', -0.9); set('legR', 0.05); set('shinR', -0.4); set('armL', 0.3, 0, -0.7); set('armR', 0.3, 0, 0.7); }
    if (m.sit) { b.hips.position.y = 0.5; for (const k of ['L', 'R'] as const) { set(`leg${k}`, 1.45, 0, (k === 'L' ? -1 : 1) * 0.08); set(`shin${k}`, -1.35); set(`foot${k}`, 0.05); set(`arm${k}`, 0.95, 0, (k === 'L' ? 1 : -1) * 0.1); set(`fore${k}`, 0.55); } set('spine', 0.06); }
    if (m.carry) { set('armL', 0.75, 0, 0.1); set('armR', 0.75, 0, -0.1); set('foreL', 0.85); set('foreR', 0.85); }
    if (m.emote) { if (m.emote !== this.emote) this.play(m.emote); } 
    if (this.emote && moving < 0.3 && !m.sit) this.pose(this.emote, this.emoteT); else if (moving >= 0.3) this.emote = undefined;
    this.blink -= dt; b.eyes.scale.y = this.blink < 0.12 ? 0.12 : 1; if (this.face) this.face.mesh.morphTargetInfluences![0] = this.blink < 0.14 ? Math.min(1, 1.5 - Math.abs(this.blink - 0.07) * 20) : 0; if (this.blink < 0) this.blink = 2 + Math.random() * 4;
    if (m.vr) this.track(m.vr, m.sit);
  }
  private pose(e: string, t: number): void {
    const b = this.bones, set = (n: Bone, x: number, y = 0, z = 0) => b[n].rotation.set(x, y, z), long = e === 'dance' ? 12 : e === 'pose' ? 6 : 3;
    if (t > long) { this.emote = undefined; return; }
    const k = Math.min(1, t * 5, (long - t) * 5), w = Math.sin(t * 9);
    switch (e) {
      case 'wave': set('armR', 0.15 * k, 0, 2.5 * k); set('foreR', 0.1, 0, (0.35 + w * 0.35) * k); set('head', 0, 0, 0.08 * k); break;
      case 'cheer': for (const q of ['L', 'R'] as const) { set(`arm${q}`, 0.1, 0, (q === 'L' ? -1 : 1) * (2.7 + w * 0.12) * k); set(`fore${q}`, 0.25); } b.hips.position.y += Math.abs(Math.sin(t * 7)) * 0.11 * k; break;
      case 'clap': for (const q of ['L', 'R'] as const) { const d = q === 'L' ? 1 : -1; set(`arm${q}`, 1.05 * k, d * -0.1, d * 0.12 * k); set(`fore${q}`, 0.75 * k, 0, d * (0.42 + Math.sin(t * 16) * 0.2) * k); } break;
      case 'bow': set('spine', -0.55 * k); set('chest', -0.3 * k); set('head', -0.25 * k); set('armR', 0.9 * k, 0, -0.35 * k); set('foreR', 1.3 * k); break;
      case 'point': set('armR', 1.5 * k, 0, 0.05); set('foreR', 0.05); set('head', 0, -0.12 * k); break;
      case 'pose': set('hips', 0, 0.35 * k, 0.05 * k); set('armL', 0.35 * k, 0, -0.75 * k); set('foreL', 1.2 * k, 0, 1.1 * k); set('armR', 0.4 * k, 0, 2.2 * k); set('foreR', 1.5 * k, 0, 0.6 * k); set('legL', 0.2 * k, 0, -0.15 * k); set('head', 0.05, -0.3 * k, 0.1 * k); break;
      case 'dance': { const q = t * 6.2, a = Math.sin(q), c = Math.sin(q / 2); b.hips.position.y -= 0.05 + Math.abs(a) * 0.05; b.hips.position.x = c * 0.06; set('hips', 0, c * 0.35, a * 0.08); set('spine', 0, -c * 0.25, -a * 0.1); set('legL', 0.22 + a * 0.18, 0, -0.1); set('shinL', -0.45 - a * 0.2); set('legR', 0.22 - a * 0.18, 0, 0.1); set('shinR', -0.45 + a * 0.2); set('armL', 0.9 + a * 0.5, 0, -0.6 - c * 0.5); set('foreL', 1.3 + c * 0.4); set('armR', 0.9 - a * 0.5, 0, 0.6 - c * 0.5); set('foreR', 1.3 - c * 0.4); set('head', a * 0.08, c * 0.2); break; }
    }
  }
  /** Drives head and arms from tracked poses, solving each arm as a two-bone chain. */
  private track(vr: VrPose, sit?: boolean): void {
    const b = this.bones, k = 1 / this.scale, hq = new Q(vr.h[3], vr.h[4], vr.h[5], vr.h[6]), e = new THREE.Euler().setFromQuaternion(hq, 'YXZ');
    if (!sit) { const drop = THREE.MathUtils.clamp(vr.h[1] * k - 1.67, -0.75, 0.04); b.hips.position.set(THREE.MathUtils.clamp(vr.h[0] * k, -0.5, 0.5), 0.92 + Math.min(0, drop), THREE.MathUtils.clamp(vr.h[2] * k, -0.5, 0.5)); if (drop < -0.05) for (const q of ['L', 'R'] as const) { const a = Math.acos(THREE.MathUtils.clamp(1 + drop / 0.81, 0.1, 1)); b[`leg${q}`].rotation.x = a; b[`shin${q}`].rotation.x = -a * 2; b[`foot${q}`].rotation.x = a; } }
    b.hips.rotation.set(0, e.y * 0.6, 0); b.spine.rotation.set(0, 0, 0); b.chest.rotation.set(0, 0, 0); b.neck.rotation.set(e.x * 0.3, e.y * 0.15, 0); b.head.rotation.set(e.x * 0.7, e.y * 0.25, e.z);
    this.group.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.group.matrixWorld).invert(), wp = (o: THREE.Object3D) => new V().setFromMatrixPosition(o.matrixWorld).applyMatrix4(inv), wq = (o: THREE.Object3D) => { const q = new Q(); new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld).decompose(new V(), q, new V()); return q; };
    for (const side of ['L', 'R'] as const) {
      const d = side === 'L' ? vr.l : vr.r, hand = new Q(d[3], d[4], d[5], d[6]), T = new V(d[0], d[1], d[2]).multiplyScalar(k).add(new V(0, 0, 0.06).applyQuaternion(hand)), up = b[`arm${side}`], fo = b[`fore${side}`], S = wp(up), A = 0.275, B = 0.27;
      const dir = T.clone().sub(S), L = THREE.MathUtils.clamp(dir.length(), 0.12, A + B - 0.002); dir.normalize();
      const pole = new V(side === 'L' ? -0.55 : 0.55, -1, 0.5).applyAxisAngle(new V(0, 1, 0), e.y * 0.6); pole.addScaledVector(dir, -pole.dot(dir)).normalize();
      const ca = (A * A + L * L - B * B) / (2 * A * L), E = S.clone().addScaledVector(dir, A * ca).addScaledVector(pole, A * Math.sqrt(Math.max(0, 1 - ca * ca))), W = S.clone().addScaledVector(dir, L);
      const uq = new Q().setFromUnitVectors(DOWN, E.clone().sub(S).normalize()), fq = new Q().setFromUnitVectors(DOWN, W.sub(E).normalize());
      up.quaternion.copy(wq(up.parent!).invert().multiply(uq)); fo.quaternion.copy(uq.clone().invert().multiply(fq));
      b[`hand${side}`].quaternion.copy(fq.clone().invert().multiply(hand.multiply(new Q().setFromEuler(new THREE.Euler(Math.PI / 2, side === 'L' ? Math.PI / 2 : -Math.PI / 2, 0, 'XZY')))));
    }
  }
}
/** Floating name plate. */
export function nameTag(text: string, sub = '', color = '#ffffff'): THREE.Sprite {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128; const g = c.getContext('2d')!;
  g.font = '700 50px "Figtree Variable", sans-serif'; const w = Math.min(490, g.measureText(text).width + 56);
  g.fillStyle = 'rgba(16,28,36,.72)'; g.beginPath(); g.roundRect(256 - w / 2, 6, w, sub ? 112 : 78, 30); g.fill(); g.textAlign = 'center'; g.fillStyle = color; g.fillText(text, 256, 60, 460);
  if (sub) { g.font = '500 32px "Figtree Variable", sans-serif'; g.fillStyle = 'rgba(255,255,255,.78)'; g.fillText(sub, 256, 102, 460); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, transparent: true })); s.scale.set(1.1, 0.275, 1); s.userData.dispose = () => { t.dispose(); s.material.dispose(); };
  return s;
}
