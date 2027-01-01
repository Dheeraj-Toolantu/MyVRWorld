import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Appearance, Slot } from '../../../shared/catalogue.ts';
import { ROAD_NODES, ROAD_W, ROAD_X, ROAD_Z, alongPath, pathLength, signalState, type Vec2 } from '../../../shared/world.ts';
import { Avatar } from '../gfx/avatar.ts';
import { rng, tint } from '../gfx/kit.ts';
import { Car, glass, lamp, trim } from '../gfx/vehicle.ts';

const LOOPS = [[0, 1, 2, 3, 7, 11, 15, 14, 13, 12, 8, 4], [5, 9, 10, 6], [1, 2, 6, 10, 9, 5], [4, 5, 9, 8], [6, 7, 11, 10], [15, 11, 7, 3, 2, 6, 10, 14], [12, 13, 9, 5, 4, 8]];
const COLORS = ['#3f5f8f', '#c0342f', '#e9edf0', '#5ab0a8', '#2f3438', '#d98e3a', '#6b705c', '#a9b4bb'];
interface T { loop: Vec2[]; len: number; d: number; v: number; stuck: number; x: number; z: number; yaw: number; kind: number; slot: number }
/** Everyday city traffic. Purely decorative and local: it obeys lights, keeps its distance and always gives way to players. */
export class Traffic {
  group = new THREE.Group(); cars: T[] = []; private sets: THREE.InstancedMesh[][] = [];
  constructor(n: number) {
    const r = rng(77), kinds = ['car-avenue', 'car-pebble', 'car-ridge'], count = [0, 0, 0];
    for (let i = 0; i < n; i++) { const loop = LOOPS[i % LOOPS.length].map((k): Vec2 => [ROAD_NODES[k].x, ROAD_NODES[k].z]); loop.push(loop[0], loop[1]); const len = pathLength(loop.slice(0, -1)), kind = i % 3; this.cars.push({ loop, len, d: (len * Math.floor(i / LOOPS.length) * 0.47 + r() * 20) % len, v: 0, stuck: 0, x: 0, z: 0, yaw: 0, kind, slot: count[kind]++ }); }
    const paint = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.3 });
    kinds.forEach((item, k) => {
      const c = new Car({ item, custom: {}, kind: 'owned' }), by = new Map<THREE.Material, THREE.BufferGeometry[]>(); c.group.updateMatrixWorld(true);
      c.group.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; const src = m.material as THREE.Material, key = src === glass ? glass : src === trim ? trim : src === lamp ? lamp : src instanceof THREE.MeshPhysicalMaterial ? paint : trim, g = m.geometry.clone().applyMatrix4(m.matrixWorld); g.deleteAttribute('uv'); if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i)); if (key === paint) g.deleteAttribute('color'); else if (key === glass) g.deleteAttribute('color'); else if (!g.attributes.color || src !== key) tint(g, '#8a1a15'); const l = by.get(key); if (l) l.push(g); else by.set(key, [g]); });
      this.sets.push([...by].map(([mat, l]) => { const im = new THREE.InstancedMesh(mergeGeometries(l)!, mat, Math.max(1, count[k])); im.count = count[k]; im.castShadow = mat === paint; im.frustumCulled = false; if (mat === paint) this.cars.filter((q) => q.kind === k).forEach((_q, i) => im.setColorAt(i, new THREE.Color(COLORS[(i * 3 + k) % COLORS.length]))); this.group.add(im); return im; })); c.dispose();
    });
    for (const c of this.cars) this.place(c, 1);
  }
  private place(c: T, k: number): void { const a = alongPath(c.loop, c.d, 2.5), b = alongPath(c.loop, c.d + 5.5, 2.5); c.x = (a.x + b.x) / 2; c.z = (a.z + b.z) / 2; const want = Math.atan2(-(b.x - a.x), -(b.z - a.z)), dy = Math.atan2(Math.sin(want - c.yaw), Math.cos(want - c.yaw)); c.yaw += dy * k; }
  update(dt: number, now: number, obstacles: { x: number; z: number }[]): void {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    for (const c of this.cars) {
      let target = 9, d = 0; const front = c.d + 5.5;
      for (let i = 1; i < c.loop.length; i++) { const [ax, az] = c.loop[i - 1], [bx, bz] = c.loop[i], l = Math.hypot(bx - ax, bz - az); d += l; const gap = d - front; if (gap > -2 && gap < 24) { const axis = Math.abs(bx - ax) > Math.abs(bz - az) ? 'ew' : 'ns', stop = gap - 11.5; if (signalState(now, axis) !== 'green' && stop > -1.5 && stop < 14) target = Math.min(target, Math.max(0, stop) * 1.1); if (gap < 12) target = Math.min(target, 5.5); } }
      const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw), ahead = (x: number, z: number, wide: number) => { const dx = x - c.x, dz = z - c.z, f = dx * fx + dz * fz, s = Math.abs(dx * -fz + dz * fx); return f > 0.5 && f < 11 && s < wide ? f : Infinity; };
      let near = Infinity; for (const o of this.cars) if (o !== c && Math.cos(o.yaw - c.yaw) > 0.3) near = Math.min(near, ahead(o.x, o.z, 1.6)); for (const o of obstacles) near = Math.min(near, ahead(o.x, o.z, 2));
      c.stuck = near < 7 && c.v < 0.5 ? c.stuck + dt : 0; if (c.stuck < 10) target = Math.min(target, Math.max(0, (near - 6.2) * 1.4));
      c.v += THREE.MathUtils.clamp(target - c.v, -9 * dt, 2.6 * dt); c.d = (c.d + c.v * dt) % c.len; this.place(c, Math.min(1, dt * 6));
      m.compose(new THREE.Vector3(c.x, -0.12, c.z), q.setFromAxisAngle(up, c.yaw), one); for (const s of this.sets[c.kind]) s.setMatrixAt(c.slot, m);
    }
    for (const s of this.sets) for (const i of s) i.instanceMatrix.needsUpdate = true;
  }
}
/** People out for a walk, each circling one block on the pavement. */
export class Walkers {
  group = new THREE.Group(); private list: { a: Avatar; rect: [number, number, number, number]; d: number; v: number; dir: number }[] = [];
  constructor(n: number) {
    const r = rng(5150), pick = <X,>(l: readonly X[]) => l[Math.floor(r() * l.length)], tops = ['top-breton', 'top-sunset', 'top-forest', 'top-oxford', 'top-sport', 'dress-meadow', 'dress-dusk'], bottoms = ['bottom-chino', 'bottom-black', 'bottom-shorts', 'bottom-starter', 'bottom-skirt'], shoes = ['shoes-runner', 'shoes-court', 'shoes-loafer'], extra: [Slot, string][] = [['headwear', 'hat-cap'], ['eyewear', 'eye-round'], ['backpack', 'bag-day'], ['outerwear', 'outer-denim'], ['headwear', 'hat-beanie']], half = ROAD_W / 2 + 1.7;
    for (let i = 0; i < n; i++) {
      const gx = [1, 1, 0, 2, 1, 2, 0, 1][i % 8], gz = [1, 2, 1, 1, 0, 2, 2, 1][i % 8], a = new Avatar(), top = pick(tops), ap: Appearance = { body: Math.floor(r() * 4), height: Math.floor(r() * 3), skin: Math.floor(r() * 8), face: Math.floor(r() * 4), eyes: Math.floor(r() * 5), hair: Math.floor(r() * 8), hairColor: Math.floor(r() * 8), outline: pick(['straight', 'neutral', 'curved'] as const) };
      a.dress(ap, { top, ...(top.startsWith('dress') ? {} : { bottom: pick(bottoms) }), footwear: pick(shoes), ...(r() > 0.4 ? Object.fromEntries([pick(extra)]) : {}) }); this.group.add(a.group);
      this.list.push({ a, rect: [ROAD_X[gx] + half, ROAD_Z[gz] + half, ROAD_X[gx + 1] - half, ROAD_Z[gz + 1] - half], d: r() * 250, v: 1.1 + r() * 0.5, dir: i % 2 ? 1 : -1 });
    }
  }
  update(dt: number, me: THREE.Vector3): void {
    for (const w of this.list) {
      const [x0, z0, x1, z1] = w.rect, W = x1 - x0, D = z1 - z0, L = 2 * (W + D), at = (d: number): [number, number] => { let q = ((d % L) + L) % L; if (q < W) return [x0 + q, z0]; if ((q -= W) < D) return [x1, z0 + q]; if ((q -= D) < W) return [x1 - q, z1]; return [x0, z1 - (q - W)]; };
      const [x, z] = at(w.d), [nx, nz] = at(w.d + w.dir * 1.1), close = Math.hypot(nx - me.x, nz - me.z) < 1.1, v = close ? 0 : w.v; w.d += w.dir * v * dt; const far = Math.hypot(x - me.x, z - me.z) > 75; w.a.group.visible = !far; if (far) continue;
      const want = Math.atan2(-(nx - x), -(nz - z)), g = w.a.group; g.position.set(x, 0, z); g.rotation.y += Math.atan2(Math.sin(want - g.rotation.y), Math.cos(want - g.rotation.y)) * Math.min(1, dt * 5); w.a.update(dt, { speed: v });
    }
  }
}
