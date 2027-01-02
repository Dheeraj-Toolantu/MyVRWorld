import * as THREE from 'three';
import { FACE_POINTS, type FacePack } from '../../../shared/face.ts';
import topology from './face-topology.json';

const N = FACE_POINTS, WIDTH = 0.197, { tris, oval, holes } = topology as { tris: number[]; oval: number[]; holes: number[][] };
/** Upper lid points and the lower lid points they meet when the eyes close. */
const LIDS = [[[246, 161, 160, 159, 158, 157, 173], [7, 163, 144, 145, 153, 154, 155]], [[466, 388, 387, 386, 385, 384, 398], [249, 390, 373, 374, 380, 381, 382]]];
export interface FaceInfo { skin: string; /** how far the nose bridge is in front of the head's centre */ bridge: number }
/** A head's worth of geometry from a photo: the tracked face, with a rim that runs back into the skull. */
export class Face {
  geo = new THREE.BufferGeometry(); material: THREE.MeshStandardMaterial; info: FaceInfo; private uses = 0;
  constructor(public id: string, pack: FacePack) {
    const raw = Uint8Array.from(atob(pack.pts), (c) => c.charCodeAt(0)), q = new DataView(raw.buffer), P: number[] = [], U: number[] = [], cl = THREE.MathUtils.clamp, at = (i: number) => new THREE.Vector3().fromArray(P, i * 3);
    for (let i = 0; i < N; i++) { const g = (k: number) => q.getInt16((i * 5 + k) * 2, true) / 10000; P.push(cl(g(0), -0.8, 0.8) * WIDTH, 0.125 + cl(g(1), -1.1, 0.9) * WIDTH, 0.004 + cl(g(2), -1, 0.4) * WIDTH); U.push(cl(g(3), 0, 1), 1 - cl(g(4), 0, 1)); }
    const I = [...tris], add = (l: number[]) => { const c = P.length / 3; for (const [a, s] of [[P, 3], [U, 2]] as const) for (let k = 0; k < s; k++) a.push(l.reduce((t, i) => t + a[i * s + k], 0) / l.length); l.forEach((a, i) => I.push(l[(i + 1) % l.length], a, c)); return c; };
    const mids = holes.map(add); let prev = oval;
    // the rim runs from the edge of the face onto the back of the skull and ends just under its surface
    const skull = (a: number, z: number, k: number) => { const r = Math.sqrt(0.118 ** 2 - z * z) * k, x = Math.cos(a) * r, y = Math.sin(a) * r, t = Math.max(0, -y / 0.118); return new THREE.Vector3(x * (0.94 - t * t * 0.27), 0.125 + y * 1.16, z * (1 - t * 0.1) - t * t * 0.012); };
    const rim: ((p: THREE.Vector3, a: number) => THREE.Vector3)[] = [(p, a) => p.clone().lerp(skull(a, 0.034, 1.01), 0.33), (p, a) => p.clone().lerp(skull(a, 0.034, 1.01), 0.68), (_, a) => skull(a, 0.034, 1.01), (_, a) => skull(a, 0.06, 0.95)];
    for (const f of rim) { const ring = oval.map((i) => { const p = at(i); P.push(...f(p, Math.atan2((p.y - 0.125) / 1.16, p.x / 0.94)).toArray()); U.push(U[i * 2], U[i * 2 + 1]); return P.length / 3 - 1; }); oval.forEach((_, i) => { const j = (i + 1) % oval.length; I.push(prev[j], prev[i], ring[i], prev[j], ring[i], ring[j]); }); prev = ring; }
    // the triangles agree on which side is out; the whole surface is turned over if that side points into the head
    let front = 0; for (let i = 0; i < tris.length; i += 3) { const a = at(I[i]); front -= at(I[i + 1]).sub(a).cross(at(I[i + 2]).sub(a)).z; } if (front < 0) I.reverse();
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); this.geo.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); this.geo.setIndex(I); this.geo.computeVertexNormals();
    const shut = [...P]; for (const [up, low] of LIDS) up.forEach((a, i) => { for (let k = 0; k < 3; k++) shut[a * 3 + k] = P[low[i] * 3 + k]; }); holes.forEach((h, i) => { if (h.some((a) => a === 159 || a === 386)) for (let k = 0; k < 3; k++) shut[mids[i] * 3 + k] = h.reduce((t, a) => t + shut[a * 3 + k], 0) / h.length; });
    this.geo.morphAttributes.position = [new THREE.Float32BufferAttribute(shut, 3)];
    const map = new THREE.Texture(); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4; const img = new Image(); img.onload = () => { map.image = img; map.needsUpdate = true; this.material.map = map; this.material.color.set('#ffffff'); this.material.needsUpdate = true; }; img.src = pack.img;
    this.material = new THREE.MeshStandardMaterial({ color: pack.skin, roughness: 0.78 }); this.info = { skin: pack.skin, bridge: P[168 * 3 + 2] };
  }
  mesh(): THREE.Mesh { this.uses++; const m = new THREE.Mesh(this.geo, this.material); m.castShadow = m.receiveShadow = true; m.morphTargetInfluences = [0]; return m; }
  release(): void { if (--this.uses <= 0) { this.geo.dispose(); this.material.map?.dispose(); this.material.dispose(); known.delete(this.id); } }
}
const known = new Map<string, Face>();
/** One copy per face, however many avatars wear it. */
export const faceOf = (pack: FacePack): Face => { const id = `${pack.skin}|${pack.pts.length}|${pack.pts.slice(0, 400)}|${pack.img.length}|${pack.img.slice(-200)}`; let f = known.get(id); if (!f) known.set(id, (f = new Face(id, pack))); return f; };
