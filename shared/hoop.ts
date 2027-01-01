import { HOOP } from './world.ts';
export type V3 = [number, number, number];
/** Deterministic ball flight. The client animates the same path the server scores. */
export function simulateThrow(from: V3, vel: V3): { path: V3[]; scored: boolean; time: number } {
  const DT = 1 / 120, R = 0.12;
  let [x, y, z] = from, [vx, vy, vz] = vel, scored = false;
  const path: V3[] = [[x, y, z]];
  let t = 0;
  const board = HOOP.z + 0.42;
  for (; t < 4; t += DT) {
    const py = y, pz = z;
    vy -= 9.81 * DT;
    x += vx * DT; y += vy * DT; z += vz * DT;
    if (pz + R <= board && z + R > board && Math.abs(x - HOOP.x) < 0.92 && y > 2.85 && y < 4.05) { z = board - R; vz = -vz * 0.55; vx *= 0.85; }
    const dx = x - HOOP.x, dz = z - HOOP.z, r = Math.hypot(dx, dz);
    if (!scored && py >= HOOP.h && y < HOOP.h) {
      if (r < HOOP.r - 0.02) { scored = true; vx *= 0.25; vz *= 0.25; }
      else if (r < HOOP.r + R) { vy = Math.abs(vy) * 0.45; y = HOOP.h + 0.01; vx += (dx / r) * (r < HOOP.r ? -0.7 : 0.9); vz += (dz / r) * (r < HOOP.r ? -0.7 : 0.9); }
    }
    if (y < R) { y = R; vy = Math.abs(vy) * 0.6; vx *= 0.8; vz *= 0.8; if (vy < 0.6) break; }
    path.push([x, y, z]);
  }
  return { path, scored, time: t };
}
/** Launch velocity that would swish from `from`, used for desktop aim. */
export function idealThrow(from: V3, angle = 0.95): V3 {
  const dx = HOOP.x - from[0], dz = HOOP.z - from[2], d = Math.hypot(dx, dz), h = HOOP.h - from[1];
  const c = Math.cos(angle), s = Math.sin(angle);
  const v = Math.sqrt((9.81 * d * d) / (2 * c * c * Math.max(0.1, d * (s / c) - h)));
  return [(dx / d) * v * c, v * s, (dz / d) * v * c];
}
