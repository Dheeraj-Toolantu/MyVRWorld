import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// ---------------------------------------------------------------- textures & materials
const loader = new THREE.TextureLoader();
const texCache = new Map<string, THREE.Texture>();
export const pending: Promise<unknown>[] = [];
/** CC0 surface texture. UVs across the project are in metres; `size` is how many metres one tile covers. */
function tex(name: string, size: number, srgb: boolean): THREE.Texture {
  const key = `${name}|${size}`;
  let t = texCache.get(key);
  if (!t) {
    pending.push(new Promise<void>((done) => { t = loader.load(`/assets/tex/${name}.webp`, () => done(), undefined, () => done()); }));
    t!.wrapS = t!.wrapT = THREE.RepeatWrapping; t!.repeat.set(1 / size, 1 / size); t!.anisotropy = 8;
    if (srgb) t!.colorSpace = THREE.SRGBColorSpace;
    texCache.set(key, t!);
  }
  return t!;
}
const surf = (name: string, size: number, rough: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ map: tex(name, size, true), normalMap: tex(`${name}_n`, size, false), roughness: rough, vertexColors: true, ...extra });
const flat = (extra: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ vertexColors: true, ...extra });

export function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c); t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** Small deterministic random, so every client sees the same city. */
export function rng(seed: number): () => number { let s = seed >>> 0 || 1; return () => { s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 13), 3266489917); return ((t ^ (t >>> 16)) >>> 0) / 4294967296; }; }

function curtainWall(): THREE.MeshStandardMaterial {
  const r = rng(7), N = 8, panes = Array.from({ length: N * N }, () => r());
  const paint = (pane: (v: number) => string, bar: string, slab: string) => (g: CanvasRenderingContext2D, w: number) => {
    const c = w / N;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      g.fillStyle = pane(panes[y * N + x]); g.fillRect(x * c, y * c, c, c);
      g.fillStyle = slab; g.fillRect(x * c, y * c + c * 0.8, c, c * 0.2);
      g.fillStyle = bar; g.fillRect(x * c, y * c, c * 0.05, c); g.fillRect(x * c, y * c + c * 0.78, c, c * 0.035); g.fillRect(x * c, y * c, c, c * 0.03);
    }
  };
  const wrap = (t: THREE.Texture) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / (N * 1.7), 1 / (N * 3.4)); return t; };
  return flat({
    map: wrap(canvasTex(512, 512, paint((v) => `hsl(${204 + v * 14} ${24 + v * 12}% ${v > 0.9 ? 66 : 30 + v * 16}%)`, '#aeb6ba', '#56656e'))),
    roughnessMap: wrap(canvasTex(512, 512, paint((v) => `rgb(0,${18 + v * 30},225)`, 'rgb(0,110,160)', 'rgb(0,90,120)'), false)),
    metalnessMap: wrap(canvasTex(512, 512, paint((v) => `rgb(0,${18 + v * 30},225)`, 'rgb(0,110,160)', 'rgb(0,90,120)'), false)), roughness: 1, metalness: 1,
  });
}
function leafTexture(): THREE.Texture {
  const r = rng(21);
  return canvasTex(256, 256, (g) => {
    for (let i = 0; i < 620; i++) {
      const a = r() * 6.28, d = Math.sqrt(r()) * 108, x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d, l = 20 + r() * 17;
      g.save(); g.translate(x, y); g.rotate(r() * 6.28); g.fillStyle = `hsl(${78 + r() * 34} ${34 + r() * 18}% ${l}%)`;
      g.beginPath(); g.ellipse(0, 0, 9, 3.8, 0, 0, 6.28); g.fill(); g.strokeStyle = `hsl(90 30% ${l + 10}%)`; g.lineWidth = 0.8; g.beginPath(); g.moveTo(-8, 0); g.lineTo(8, 0); g.stroke(); g.restore();
    }
  });
}
function rippleNormals(): THREE.Texture {
  const S = 256, r = rng(3), waves = Array.from({ length: 18 }, () => ({ x: Math.round((r() - 0.5) * 16), y: Math.round((r() - 0.5) * 16), p: r() * 6.28, a: 0.3 + r() }));
  const t = canvasTex(S, S, (g) => {
    const d = g.createImageData(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      let dx = 0, dy = 0;
      for (const w of waves) { const c = Math.cos(((x * w.x + y * w.y) / S) * 6.283 + w.p) * w.a; dx += c * w.x; dy += c * w.y; }
      const i = (y * S + x) * 4; d.data[i] = 128 + dx * 2.1; d.data[i + 1] = 128 + dy * 2.1; d.data[i + 2] = 238; d.data[i + 3] = 255;
    }
    g.putImageData(d, 0, 0);
  }, false);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
/** Leaf cards keep their outward normals on both faces, so a crown shades as one soft volume. */
function foliage(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: leafTexture(), alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.9, vertexColors: true });
  m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0')); };
  return m;
}
export function makeMaterials() {
  const ripple = rippleNormals(); ripple.repeat.set(1 / 9, 1 / 9);
  return {
    asphalt: surf('asphalt', 6, 0.93), pavement: surf('pavement', 3.2, 0.9), plaza: surf('plaza', 3.4, 0.82), grass: surf('grass', 5, 1), sand: surf('sand', 6, 1),
    brick: surf('brick', 3, 0.92), plaster: surf('plaster', 3.5, 0.9), concrete: surf('concrete', 5, 0.86), wood: surf('wood', 2.6, 0.55), deck: surf('deck', 3, 0.75),
    tiles: surf('tiles', 3, 0.35), marble: surf('marble', 3.4, 0.22), roof: surf('roof', 2.6, 0.85), rubber: surf('rubber', 2.4, 0.92),
    curtain: curtainWall(),
    paint: flat({ roughness: 0.62 }), matte: flat({ roughness: 0.95 }), metal: flat({ roughness: 0.34, metalness: 0.85 }),
    glass: flat({ roughness: 0.06, metalness: 0.92, envMapIntensity: 1.15 }),
    clear: new THREE.MeshPhysicalMaterial({ color: '#dbe9ee', roughness: 0.03, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    water: new THREE.MeshStandardMaterial({ color: '#1d5f6e', roughness: 0.08, metalness: 0.35, normalMap: ripple, normalScale: new THREE.Vector2(0.55, 0.55), vertexColors: false }),
    leaf: foliage(),
    bark: flat({ roughness: 1 }),
  };
}
export type Mats = ReturnType<typeof makeMaterials>;
export type MatName = keyof Mats;

// ---------------------------------------------------------------- geometry helpers
/** Box whose UVs are in metres. */
export function boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i));
    uv.setXY(i, nx > 0.5 ? p.getZ(i) * Math.sign(-n.getX(i)) + d / 2 : p.getX(i) + w / 2, ny > 0.5 ? p.getZ(i) + d / 2 : p.getY(i) + h / 2);
  }
  return g;
}
/** Horizontal rectangle with world-aligned UVs. */
export function slab(x0: number, z0: number, x1: number, z1: number, y = 0): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([x0, -z0, x0, -z1, x1, -z1, x1, -z0], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}
export function tint(g: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
export const at = (x: number, y: number, z: number, ry = 0, s: number | [number, number, number] = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), Array.isArray(s) ? new THREE.Vector3(...s) : new THREE.Vector3(s, s, s));

/** Collects geometry and merges it into one mesh per material per chunk, which keeps draw calls low enough for a headset. */
export class Batch {
  private parts = new Map<string, THREE.BufferGeometry[]>();
  constructor(private mats: Mats, private chunk = 0) {}
  add(mat: MatName, g: THREE.BufferGeometry, m?: THREE.Matrix4, color: THREE.ColorRepresentation = '#ffffff'): this {
    let q = g.index ? g : g;
    if (!q.index) { const n = q.attributes.position.count; q.setIndex(Array.from({ length: n }, (_, i) => i)); }
    for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) q.deleteAttribute(k);
    if (!q.attributes.color) tint(q, color);
    if (m) q = q.applyMatrix4(m);
    let key: string = mat;
    if (this.chunk) { q.computeBoundingBox(); const c = q.boundingBox!.getCenter(new THREE.Vector3()); key = `${mat}|${Math.floor(c.x / this.chunk)}|${Math.floor(c.z / this.chunk)}`; }
    const l = this.parts.get(key);
    if (l) l.push(q); else this.parts.set(key, [q]);
    return this;
  }
  box(mat: MatName, x: number, y: number, z: number, w: number, h: number, d: number, color?: THREE.ColorRepresentation, ry = 0): this { return this.add(mat, boxGeo(w, h, d), at(x, y, z, ry), color); }
  cyl(mat: MatName, x: number, y: number, z: number, rt: number, rb: number, h: number, color?: THREE.ColorRepresentation, seg = 16): this { return this.add(mat, new THREE.CylinderGeometry(rt, rb, h, seg), at(x, y, z), color); }
  build(shadows = true): THREE.Group {
    const g = new THREE.Group();
    for (const [key, list] of this.parts) {
      const name = key.split('|')[0] as MatName, m = new THREE.Mesh(mergeGeometries(list)!, this.mats[name]);
      m.matrixAutoUpdate = false;
      m.receiveShadow = name !== 'glow'; m.castShadow = shadows && !['glow', 'clear', 'asphalt', 'grass', 'pavement', 'plaza', 'sand', 'water', 'rubber'].includes(name);
      g.add(m);
      for (const x of list) x.dispose();
    }
    this.parts.clear();
    return g;
  }
}
/** Every sign shares one canvas and one draw call. */
export class SignAtlas {
  private c = document.createElement('canvas'); private g: CanvasRenderingContext2D; private x = 0; private y = 0; private row = 0;
  private parts: THREE.BufferGeometry[] = [];
  constructor(private S = 2048) { this.c.width = this.c.height = S; this.g = this.c.getContext('2d')!; }
  add(text: string, w: number, h: number, m: THREE.Matrix4, bg: string, fg = '#ffffff', sub?: string): void {
    const H = Math.min(128, Math.max(48, Math.round(h * 90))), W = Math.min(this.S, Math.round((w / h) * H)), g = this.g;
    if (this.x + W > this.S) { this.x = 0; this.y += this.row + 2; this.row = 0; }
    const { x, y } = this; this.x += W + 2; this.row = Math.max(this.row, H);
    g.fillStyle = bg; g.fillRect(x, y, W, H); g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    let f = H * (sub ? 0.44 : 0.56); g.font = `700 ${f}px "Bricolage Grotesque Variable", sans-serif`;
    const tw = g.measureText(text).width; if (tw > W * 0.9) { f *= (W * 0.9) / tw; g.font = `700 ${f}px "Bricolage Grotesque Variable", sans-serif`; }
    g.fillText(text, x + W / 2, y + H * (sub ? 0.37 : 0.53));
    if (sub) { g.font = `500 ${H * 0.2}px "Figtree Variable", sans-serif`; g.fillText(sub, x + W / 2, y + H * 0.77, W * 0.92); }
    const q = new THREE.PlaneGeometry(w, h), uv = q.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (x + uv.getX(i) * W) / this.S, 1 - (y + (1 - uv.getY(i)) * H) / this.S);
    this.parts.push(q.applyMatrix4(m));
  }
  build(): THREE.Mesh {
    const t = new THREE.CanvasTexture(this.c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const m = new THREE.Mesh(this.parts.length ? mergeGeometries(this.parts)! : new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 0.28 }));
    m.matrixAutoUpdate = false;
    return m;
  }
}

// ---------------------------------------------------------------- models
const gltf = new GLTFLoader();
const models = new Map<string, Promise<THREE.Group>>();
/** Loads a model once, recentred so its origin is the middle of its footprint at floor level. */
export function model(name: string): Promise<THREE.Group> {
  let p = models.get(name);
  if (!p) {
    p = gltf.loadAsync(`/assets/models/${name}.glb`).then((g) => {
      const box = new THREE.Box3().setFromObject(g.scene), c = box.getCenter(new THREE.Vector3()), root = new THREE.Group();
      g.scene.position.set(-c.x, -box.min.y, -c.z); root.add(g.scene);
      root.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = o.receiveShadow = true; } });
      return root;
    });
    models.set(name, p);
  }
  return p;
}
/** Draws many copies of a model with one draw call per material. */
export async function scatter(name: string, places: THREE.Matrix4[]): Promise<THREE.Group> {
  const src = await model(name), out = new THREE.Group();
  src.updateMatrixWorld(true);
  src.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const im = new THREE.InstancedMesh(m.geometry, m.material, places.length), t = new THREE.Matrix4();
    places.forEach((p, i) => im.setMatrixAt(i, t.multiplyMatrices(p, m.matrixWorld)));
    im.castShadow = im.receiveShadow = true; im.computeBoundingSphere();
    out.add(im);
  });
  return out;
}
export function disposeTree(o: THREE.Object3D, keep: Set<THREE.Material> = new Set()): void {
  o.traverse((q) => {
    const m = q as THREE.Mesh;
    if (!m.isMesh || m.userData.shared) return;
    m.geometry.dispose();
    for (const x of Array.isArray(m.material) ? m.material : [m.material]) if (!keep.has(x)) { const map = (x as THREE.MeshStandardMaterial).map; if (map instanceof THREE.CanvasTexture) map.dispose(); x.dispose(); }
  });
}
