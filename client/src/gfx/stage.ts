import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

export type Quality = 'low' | 'medium' | 'high';
const PRESET = { low: { pr: 0.8, shadow: 0, far: 260 }, medium: { pr: 1.25, shadow: 1024, far: 420 }, high: { pr: 2, shadow: 2048, far: 620 } } as const;
const SUN = new THREE.Vector3(0.52, 0.62, 0.42).normalize();

/** Renderer, sky, sun and quality settings. The scene contains the city or one interior at a time. */
export class Stage {
  renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(62, 1, 0.08, 620);
  sun = new THREE.DirectionalLight('#ffe9c9', 3.1); hemi = new THREE.HemisphereLight('#cfe3f2', '#7d7361', 0.55);
  private sky?: THREE.Texture; private env?: THREE.Texture; quality: Quality = 'medium'; outdoors = true; private fog = new THREE.Fog('#cddbe0', 130, 560);
  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    const r = this.renderer; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.92; r.shadowMap.type = THREE.PCFShadowMap; r.xr.enabled = true;
    this.sun.castShadow = true; const c = this.sun.shadow.camera; c.left = c.bottom = -46; c.right = c.top = 46; c.near = 1; c.far = 220; this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.05;
    this.scene.add(this.sun, this.sun.target, this.hemi); this.scene.fog = this.fog; this.scene.background = new THREE.Color('#bcd4e0');
    this.setQuality('medium'); this.resize();
  }
  async loadSky(): Promise<void> {
    const t = await new HDRLoader().loadAsync('/assets/sky.hdr'); t.mapping = THREE.EquirectangularReflectionMapping;
    const p = new THREE.PMREMGenerator(this.renderer); this.env = p.fromEquirectangular(t).texture; p.dispose(); this.sky = t;
    this.scene.environment = this.env; this.setOutdoors(this.outdoors);
  }
  setQuality(q: Quality): void {
    this.quality = q; const s = PRESET[q], r = this.renderer;
    if (!r.xr.isPresenting) r.setPixelRatio(Math.min(devicePixelRatio, s.pr));
    this.sun.castShadow = s.shadow > 0;
    if (s.shadow && this.sun.shadow.mapSize.x !== s.shadow) { this.sun.shadow.mapSize.set(s.shadow, s.shadow); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
    r.shadowMap.enabled = true; this.camera.far = s.far; this.camera.updateProjectionMatrix(); this.fog.far = s.far * 0.95; this.fog.near = s.far * 0.3;
  }
  setOutdoors(on: boolean): void {
    this.outdoors = on; this.scene.fog = on ? this.fog : null; this.scene.background = on ? this.sky ?? new THREE.Color('#bcd4e0') : new THREE.Color('#1b242a');
    this.scene.environmentIntensity = on ? 0.75 : 0.62; this.sun.intensity = on ? 3.1 : 1.5; this.hemi.intensity = on ? 0.55 : 1.15;
  }
  /** Keeps the shadow map centred on the player, snapped so edges do not shimmer. */
  follow(p: THREE.Vector3): void {
    const s = 4, x = Math.round(p.x / s) * s, z = Math.round(p.z / s) * s, d = this.outdoors ? SUN : new THREE.Vector3(0.25, 1, 0.3).normalize();
    this.sun.target.position.set(x, 0, z); this.sun.position.set(x, 0, z).addScaledVector(d, 110); this.sun.target.updateMatrixWorld();
  }
  resize(): void { if (this.renderer.xr.isPresenting) return; const w = innerWidth, h = innerHeight; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
}
