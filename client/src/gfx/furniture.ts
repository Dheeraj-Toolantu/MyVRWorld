import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CATALOGUE_SEED, type FurnitureMeta } from '../../../shared/catalogue.ts';
import { canvasTex, model, rng } from './kit.ts';

const META = new Map(CATALOGUE_SEED.filter((c) => c.category === 'home').map((c) => [c.id, { asset: c.asset, meta: c.meta as unknown as FurnitureMeta }]));
export const furnitureMeta = (item: string): FurnitureMeta | undefined => META.get(item)?.meta;
const made = new Map<string, Promise<THREE.Group>>();
const mesh = (g: THREE.BufferGeometry, m: THREE.Material, y = 0) => { const q = new THREE.Mesh(g, m); q.position.y = y; q.castShadow = q.receiveShadow = true; return q; };

function picture(item: string, w: number, h: number): THREE.Texture {
  const r = rng(item.length * 97), W = 512, H = Math.round((h / w) * 512);
  return canvasTex(W, H, (g) => {
    const sky = { 'art-dawn': ['#f6c9a0', '#e06f54', '#5b3a5e'], 'art-harbour': ['#cfe3ea', '#6fa3bd', '#1f4560'], 'art-grove': ['#eef0d4', '#9dbb7c', '#2f5a3a'] }[item] ?? ['#eee', '#aaa', '#444'];
    const a = g.createLinearGradient(0, 0, 0, H); a.addColorStop(0, sky[0]); a.addColorStop(1, sky[1]); g.fillStyle = a; g.fillRect(0, 0, W, H);
    g.fillStyle = item === 'art-dawn' ? '#fff1d6' : '#ffffffcc'; g.beginPath(); g.arc(W * 0.66, H * 0.34, W * 0.09, 0, 7); g.fill();
    for (let k = 0; k < 4; k++) { g.globalAlpha = 0.35 + k * 0.2; g.fillStyle = sky[2]; g.beginPath(); g.moveTo(0, H); for (let x = 0; x <= W; x += 16) g.lineTo(x, H * (0.55 + k * 0.12) + Math.sin(x / (60 + k * 30) + r() * 0.2 + k * 2) * H * 0.05); g.lineTo(W, H); g.fill(); } g.globalAlpha = 1;
    if (item === 'art-harbour') for (let i = 0; i < 4; i++) { const x = W * (0.15 + i * 0.22), y = H * (0.62 + (i % 2) * 0.1); g.fillStyle = '#f7f4ec'; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 70); g.lineTo(x + 38, y - 8); g.fill(); g.fillRect(x - 22, y, 60, 9); }
    if (item === 'art-grove') for (let i = 0; i < 9; i++) { const x = W * r(), y = H * (0.55 + r() * 0.3); g.fillStyle = sky[2]; g.fillRect(x - 4, y, 8, H); g.beginPath(); g.ellipse(x, y, 34, 64, 0, 0, 7); g.fill(); }
  });
}
function shape(item: string, m: FurnitureMeta, asset: string): THREE.Group {
  const g = new THREE.Group(), col = m.color ?? '#999';
  if (asset === 'rug') {
    const t = canvasTex(768, 512, (c, w, h) => { const q = new THREE.Color(col), r = rng(9), d = `#${q.clone().multiplyScalar(0.62).getHexString()}`, l = `#${q.clone().lerp(new THREE.Color('#fff3df'), 0.72).getHexString()}`; c.fillStyle = col; c.fillRect(0, 0, w, h); c.strokeStyle = l; c.lineWidth = 12; c.strokeRect(34, 34, w - 68, h - 68); c.lineWidth = 4; c.strokeRect(56, 56, w - 112, h - 112); for (let i = 0; i < 5; i++) { const x = 130 + i * 127; for (const [s, f] of [[84, l], [56, d], [26, l]] as const) { c.fillStyle = f; c.beginPath(); c.moveTo(x, 256 - s * 1.5); c.lineTo(x + s * 0.7, 256); c.lineTo(x, 256 + s * 1.5); c.lineTo(x - s * 0.7, 256); c.fill(); } } for (let i = 0; i < 9000; i++) { c.fillStyle = r() > 0.5 ? '#ffffff14' : '#00000018'; c.fillRect(r() * w, r() * h, 2, 5); } });
    g.add(mesh(new RoundedBoxGeometry(m.w, 0.018, m.d, 2, 0.008), new THREE.MeshStandardMaterial({ map: t, roughness: 1 }), 0.01)); g.children[0].castShadow = false;
  } else if (asset === 'art') {
    const frame = new THREE.MeshStandardMaterial({ color: '#3a2c20', roughness: 0.5 }); g.add(mesh(new RoundedBoxGeometry(m.w, m.h, 0.045, 2, 0.01), frame, m.h / 2));
    const p = mesh(new THREE.PlaneGeometry(m.w - 0.1, m.h - 0.1), new THREE.MeshStandardMaterial({ map: picture(item, m.w, m.h), roughness: 0.7 }), m.h / 2); p.position.z = 0.0245; g.add(p);
  } else {
    const metal = new THREE.MeshStandardMaterial({ color: '#2d3236', metalness: 0.8, roughness: 0.35 });
    g.add(mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.03, 28), metal, 0.015), mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.32, 10), metal, 0.68), mesh(new THREE.SphereGeometry(0.17, 24, 18), new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1.6, roughness: 0.4 }), 1.45)); g.children[2].castShadow = false;
  }
  return g;
}
/** A piece of furniture, origin on the floor at the centre of its footprint, front facing +z. Wall art hangs from its origin. */
export async function furniture(item: string): Promise<THREE.Group> {
  const e = META.get(item); if (!e) throw new Error(`unknown furniture ${item}`);
  let p = made.get(item);
  if (!p) { p = e.meta.kind === 'model' ? model(e.asset) : Promise.resolve(shape(item, e.meta, e.asset)); made.set(item, p); }
  const c = (await p).clone(); c.traverse((o) => { o.userData.shared = true; }); return c;
}
