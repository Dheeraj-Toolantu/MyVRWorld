import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CATALOGUE_SEED, DEFAULT_APPEARANCE, type Slot } from '../../../shared/catalogue.ts';
import { Avatar } from './avatar.ts';
import { furniture } from './furniture.ts';
import { Car } from './vehicle.ts';

/** Product pictures rendered from the real models, one at a time, and cached. */
const ITEM = new Map(CATALOGUE_SEED.map((c) => [c.id, c])), cache = new Map<string, Promise<HTMLCanvasElement>>(), VIEW: Partial<Record<Slot, [number, number, number]>> = { top: [1.22, 1.15, 0], bottom: [0.62, 1.3, 0], footwear: [0.08, 0.62, 0.9], outerwear: [1.12, 1.4, 0], headwear: [1.72, 0.62, 0.35], eyewear: [1.66, 0.5, 0.25], watch: [0.93, 0.42, 1.2], jewellery: [1.36, 0.5, 0], backpack: [1.2, 1.1, 2.7] };
let r: THREE.WebGLRenderer | undefined, scene: THREE.Scene, cam: THREE.PerspectiveCamera, queue: Promise<unknown> = Promise.resolve();
function setup(): void {
  r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true }); r.setSize(224, 224, false); r.toneMapping = THREE.ACESFilmicToneMapping; scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(30, 1, 0.05, 60);
  const p = new THREE.PMREMGenerator(r); scene.environment = p.fromScene(new RoomEnvironment()).texture; scene.environmentIntensity = 0.7; p.dispose(); const k = new THREE.DirectionalLight('#fff2dd', 2.2); k.position.set(2, 4, 3); scene.add(k);
}
async function render(id: string): Promise<HTMLCanvasElement> {
  if (!r) setup();
  const c = ITEM.get(id), out = document.createElement('canvas'); out.width = out.height = 224; if (!c) return out;
  let o: THREE.Object3D | undefined, end = () => {}; const aim = (t: THREE.Vector3, size: number, yaw: number, pitch = 0.18) => { const d = size / 2 / Math.tan(THREE.MathUtils.degToRad(15)) * 1.08; cam.position.set(t.x + Math.sin(yaw) * Math.cos(pitch) * d, t.y + Math.sin(pitch) * d, t.z + Math.cos(yaw) * Math.cos(pitch) * d); cam.lookAt(t); };
  if (c.meta.slot) { const slot = c.meta.slot as Slot, a = new Avatar(); a.dress({ ...DEFAULT_APPEARANCE, outline: c.asset === 'dress' || c.asset === 'skirt' ? 'curved' : 'neutral' }, { top: 'top-oxford', bottom: 'bottom-black', footwear: 'shoes-court', ...(slot === 'outerwear' || slot === 'jewellery' ? { top: 'top-starter' } : {}), [slot]: id }, true); a.update(0, { speed: 0 }); a.group.rotation.y = Math.PI; o = a.group; end = () => a.dispose(); const [y, s, yaw] = VIEW[slot]!; aim(new THREE.Vector3(slot === 'watch' ? 0.2 : 0, c.asset === 'dress' ? 0.98 : y, 0), c.asset === 'dress' ? 1.35 : s, yaw + 0.35, slot === 'footwear' ? 0.45 : 0.1); }
  else if (c.category === 'home') { o = await furniture(id); const b = new THREE.Box3().setFromObject(o), q = b.getSize(new THREE.Vector3()); aim(b.getCenter(new THREE.Vector3()), q.length() * 0.95, c.asset === 'art' ? 0.3 : 0.6, c.asset === 'rug' ? 0.9 : 0.3); }
  else if (c.category === 'vehicle' || c.category === 'vehicle_cosmetic') { const k = new Car({ item: c.category === 'vehicle' ? id : 'car-avenue', kind: 'owned', custom: c.category === 'vehicle' ? {} : { paint: '#f0efe9', [c.meta.kind as string]: c.meta.value as string } }); o = k.group; end = () => k.dispose(); const kind = c.meta.kind; if (kind === 'wheels') aim(new THREE.Vector3(0.9, 0.35, -1.45), 0.95, 1.35, 0.05); else aim(new THREE.Vector3(0, 0.7, 0), 3.9, kind === 'decal' ? 1.25 : 2.45, kind === 'interior' ? 0.5 : 0.24); }
  const g = out.getContext('2d')!;
  if (!o) { g.font = '120px serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#1f7a78'; g.fillText(String(c.meta.icon ?? { cup: '☕', pin: '✿', gadget: '⚙' }[c.asset] ?? '◆'), 112, 118); return out; }
  scene.add(o); r!.render(scene, cam); g.drawImage(r!.domElement, 0, 0); scene.remove(o); end(); return out;
}
export function thumb(id: string): Promise<HTMLCanvasElement> {
  let p = cache.get(id); if (!p) { p = queue.then(() => render(id)) as Promise<HTMLCanvasElement>; queue = p.catch(() => {}).then(() => new Promise((f) => setTimeout(f, 0))); cache.set(id, p); } return p;
}
import type { PreviewSpec } from '../ui/widgets.ts';
let live: { key: string; o: THREE.Object3D; update: (dt: number) => void; end: () => void; h: number } | undefined;
/** Draws a turning avatar or car into a canvas: used for trying things on before buying. */
export function drawPreview(spec: PreviewSpec, yaw: number, out: HTMLCanvasElement | { g: CanvasRenderingContext2D; x: number; y: number; w: number; h: number }, dt = 0.05): void {
  if (!r) setup(); const key = JSON.stringify(spec);
  if (live?.key !== key) { live?.end(); if ('car' in spec) { const c = new Car({ item: spec.car, custom: spec.custom, kind: 'owned' }); live = { key, o: c.group, update: () => {}, end: () => c.dispose(), h: 0 }; } else { const a = new Avatar(); a.dress(spec.appearance, spec.outfit, false, spec.face); live = { key, o: a.group, update: (d) => a.update(d, { speed: 0 }), end: () => a.dispose(), h: spec.close ? a.headHeight : 1 }; } live.update(0.01); }
  const g = out instanceof HTMLCanvasElement ? out.getContext('2d')! : out.g, w = out instanceof HTMLCanvasElement ? out.width : out.w, hh = out instanceof HTMLCanvasElement ? out.height : out.h, x = out instanceof HTMLCanvasElement ? 0 : out.x, y = out instanceof HTMLCanvasElement ? 0 : out.y;
  live!.update(dt); const person = live!.h, close = 'close' in spec && spec.close; cam.aspect = w / hh; const fit = close ? 0.56 : person ? 2.08 : Math.max(3.7, 5.4 / cam.aspect), d = fit / 2 / Math.tan(THREE.MathUtils.degToRad(15)), t = new THREE.Vector3(0, close ? person - 0.03 : person ? 0.94 : 0.72, 0), a = yaw + Math.PI;
  cam.position.set(Math.sin(a) * d, t.y + d * (close ? 0.02 : person ? 0.06 : 0.22), Math.cos(a) * d); cam.lookAt(t); cam.updateProjectionMatrix(); const W = Math.min(1000, Math.round(w)), HH = Math.min(1000, Math.round(hh)); r!.setSize(W, HH, false); scene.add(live!.o); r!.render(scene, cam); scene.remove(live!.o);
  if (out instanceof HTMLCanvasElement) g.clearRect(0, 0, w, hh); g.drawImage(r!.domElement, x, y, w, hh); r!.setSize(224, 224, false); cam.aspect = 1; cam.updateProjectionMatrix();
}
