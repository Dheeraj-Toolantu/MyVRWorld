import * as THREE from 'three';
import { BOUNDS, type Solid } from '../../../shared/world.ts';
import { AREA, type Geo } from '../../../shared/geo.ts';
import { groundY } from '../gfx/city.ts';

const R = 0.34, STEP = 0.36;
export interface Space { city: boolean; /** set in the real world */ geo?: Geo; solids: Solid[]; /** half extents of a room */ w: number; d: number; h: number; cars: { x: number; z: number; yaw: number; L: number; W: number }[] }

/** Height of whatever a player standing at (x, z) with feet near y would stand on. */
export function floorAt(s: Space, x: number, y: number, z: number): number {
  let best = s.city ? groundY(x, z) : 0;
  for (const q of s.solids) if (q.top > best && q.top <= y + STEP && x > q.minX - 0.15 && x < q.maxX + 0.15 && z > q.minZ - 0.15 && z < q.maxZ + 0.15) best = q.top;
  return best;
}
/** Keeps a point out of walls, water, cars and the edge of the world. */
export function pushOut(s: Space, p: THREE.Vector3): void {
  for (let pass = 0; pass < 2; pass++) for (const q of s.solids) {
    if (p.y >= q.top - STEP) continue;
    const nx = THREE.MathUtils.clamp(p.x, q.minX, q.maxX), nz = THREE.MathUtils.clamp(p.z, q.minZ, q.maxZ), dx = p.x - nx, dz = p.z - nz, d = Math.hypot(dx, dz);
    if (d >= R) continue;
    if (d > 1e-5) { p.x = nx + (dx / d) * R; p.z = nz + (dz / d) * R; continue; }
    const out = [[q.minX - R - p.x, 0], [q.maxX + R - p.x, 0], [0, q.minZ - R - p.z], [0, q.maxZ + R - p.z]].sort((a, b) => Math.abs(a[0] + a[1]) - Math.abs(b[0] + b[1]))[0];
    p.x += out[0]; p.z += out[1];
  }
  for (const c of s.cars) {
    if (p.y > 1) continue;
    const cos = Math.cos(c.yaw), sin = Math.sin(c.yaw), dx = p.x - c.x, dz = p.z - c.z;
    let lx = dx * cos - dz * sin, lz = dx * sin + dz * cos; const hw = c.W / 2 + R, hl = c.L / 2 + R;
    if (Math.abs(lx) >= hw || Math.abs(lz) >= hl) continue;
    if (hw - Math.abs(lx) < hl - Math.abs(lz)) lx = Math.sign(lx || 1) * hw; else lz = Math.sign(lz || 1) * hl;
    p.x = c.x + lx * cos + lz * sin; p.z = c.z - lx * sin + lz * cos;
  }
  if (s.geo) { const [x, z] = s.geo.push(THREE.MathUtils.clamp(p.x, 2 - AREA, AREA - 2), THREE.MathUtils.clamp(p.z, 2 - AREA, AREA - 2), R), dry = s.geo as Geo & { last?: [number, number] }; if (s.geo.inWater(x, z) && dry.last) [p.x, p.z] = dry.last; else { p.x = x; p.z = z; dry.last = [x, z]; } return; }
  if (!s.city) { p.x = THREE.MathUtils.clamp(p.x, -s.w / 2 + R, s.w / 2 - R); p.z = THREE.MathUtils.clamp(p.z, -s.d / 2 + R, s.d / 2 - R); return; }
  const ex = (p.x + 13) / 12.5, ez = (p.z - 73.4) / 6.9, e = Math.hypot(ex, ez); // pond
  if (e < 1 && e > 0) { p.x = -13 + (ex / e) * 12.5; p.z = 73.4 + (ez / e) * 6.9; }
  p.x = THREE.MathUtils.clamp(p.x, BOUNDS.minX + 1.5, BOUNDS.maxX - 1.5); p.z = Math.max(p.z, BOUNDS.minZ + 1.5);
  if (p.z > 111.4) { if (Math.abs(p.x) < 3.6) { p.z = Math.min(p.z, 137.5); if (p.z > 112) p.x = THREE.MathUtils.clamp(p.x, -3.1, 3.1); } else p.z = 111.4; }
}
/** Distance a ray can travel before meeting a solid or the room's walls. */
export function clearance(s: Space, from: THREE.Vector3, dir: THREE.Vector3, max: number): number {
  let t = max; const lim = (o: number, d: number, lo: number, hi: number) => (d > 1e-6 ? (hi - o) / d : d < -1e-6 ? (lo - o) / d : Infinity);
  if (s.geo) { t = s.geo.ray(from.x, from.y, from.z, dir.x, dir.y, dir.z, t) - 0.2; if (dir.y < 0) t = Math.min(t, (0.25 - from.y) / dir.y); }
  else if (!s.city) t = Math.min(t, lim(from.x, dir.x, -s.w / 2 + 0.25, s.w / 2 - 0.25), lim(from.z, dir.z, -s.d / 2 + 0.25, s.d / 2 - 0.25), lim(from.y, dir.y, 0.2, s.h - 0.25));
  else if (dir.y < 0) t = Math.min(t, (0.25 - from.y) / dir.y);
  const ray = new THREE.Ray(from, dir), hit = new THREE.Vector3(), b = new THREE.Box3();
  for (const q of s.solids) { b.min.set(q.minX - 0.2, -1, q.minZ - 0.2); b.max.set(q.maxX + 0.2, q.top + 0.2, q.maxZ + 0.2); if (!b.containsPoint(from) && ray.intersectBox(b, hit)) t = Math.min(t, hit.distanceTo(from)); }
  return Math.max(0.25, t);
}

export interface DriveInput { gas: number; steer: number; handbrake: boolean }
export interface Drive { x: number; z: number; yaw: number; v: number; steer: number; braking: boolean; bump: number }
/** Arcade driving: a bicycle model with speed-dependent steering, rolling drag and solid walls. Distances stay inside what the server allows. */
export function drive(c: Drive, spec: { topSpeed: number; accel: number; handling: number; L: number; W: number }, i: DriveInput, dt: number, s: Space): void {
  c.braking = (i.gas < 0 && c.v > 0.5) || (i.gas > 0 && c.v < -0.5) || i.handbrake;
  if (i.handbrake) c.v -= Math.sign(c.v) * Math.min(Math.abs(c.v), 17 * dt);
  else if (i.gas > 0) c.v += (c.v < 0 ? 14 : spec.accel * (1 - Math.max(0, c.v) / spec.topSpeed)) * i.gas * dt;
  else if (i.gas < 0) c.v += (c.v > 0.3 ? 14 : 4 * (1 + c.v / 7)) * i.gas * dt;
  else c.v -= Math.sign(c.v) * Math.min(Math.abs(c.v), (1.1 + Math.abs(c.v) * 0.09) * dt);
  c.v = THREE.MathUtils.clamp(c.v, -7, spec.topSpeed);
  c.steer += (i.steer - c.steer) * Math.min(1, dt * 7);
  const max = (0.58 * spec.handling) / (1 + Math.abs(c.v) * 0.085);
  const ox = c.x, oz = c.z, oy = c.yaw;
  c.yaw -= (c.v / (spec.L * 0.6)) * Math.tan(c.steer * max) * dt;
  c.x -= Math.sin(c.yaw) * c.v * dt; c.z -= Math.cos(c.yaw) * c.v * dt; c.bump = Math.max(0, c.bump - dt);
  const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw), hl = spec.L / 2, hw = spec.W / 2;
  const bad = [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => {
    const x = c.x + fx * hl * a - fz * hw * b, z = c.z + fz * hl * a + fx * hw * b;
    if (s.geo) return !s.geo.open(x, z) || s.geo.inWater(x, z) || s.cars.some((o) => Math.hypot(o.x - x, o.z - z) < 1.5);
    return x < BOUNDS.minX + 2 || x > BOUNDS.maxX - 2 || z < BOUNDS.minZ + 2 || z > 111 || Math.hypot((x + 13) / 12.3, (z - 73.4) / 6.7) < 1 || s.solids.some((q) => q.top > 0.3 && x > q.minX && x < q.maxX && z > q.minZ && z < q.maxZ) || s.cars.some((o) => Math.hypot(o.x - x, o.z - z) < 1.5);
  });
  if (bad) { c.x = ox; c.z = oz; c.yaw = oy; if (Math.abs(c.v) > 2) c.bump = 0.3; c.v = Math.abs(c.v) < 0.8 ? 0 : -c.v * 0.25; }
}
