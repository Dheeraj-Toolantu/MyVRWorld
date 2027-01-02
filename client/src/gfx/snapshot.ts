import * as THREE from 'three';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const WIDTH = 1280, HEIGHT = 960; let pass: OutputPass | undefined;
/** Takes a picture of the scene off screen, so it has the same size and look on a page and inside VR. */
export function snapshot(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera): HTMLCanvasElement {
  const from = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { type: THREE.HalfFloatType, samples: 4 }), to = new THREE.WebGLRenderTarget(WIDTH, HEIGHT), was = r.getRenderTarget(), xr = r.xr.enabled; pass ??= new OutputPass(); pass.renderToScreen = false;
  try { r.xr.enabled = false; r.setRenderTarget(from); r.render(scene, cam); (pass as unknown as { render(r: THREE.WebGLRenderer, w: THREE.WebGLRenderTarget, q: THREE.WebGLRenderTarget, dt: number, mask: boolean): void }).render(r, to, from, 0, false); const px = new Uint8ClampedArray(WIDTH * HEIGHT * 4); r.readRenderTargetPixels(to, 0, 0, WIDTH, HEIGHT, px);
    const c = document.createElement('canvas'), g = c.getContext('2d')!, out = g.createImageData(WIDTH, HEIGHT), row = WIDTH * 4; c.width = WIDTH; c.height = HEIGHT; for (let y = 0; y < HEIGHT; y++) out.data.set(px.subarray((HEIGHT - 1 - y) * row, (HEIGHT - y) * row), y * row); for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255; g.putImageData(out, 0, 0); return c;
  } finally { r.xr.enabled = xr; r.setRenderTarget(was); from.dispose(); to.dispose(); }
}
