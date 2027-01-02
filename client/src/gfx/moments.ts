import * as THREE from 'three';
import { REACTION_FACE, type Moment, type Pin, type Reaction } from '../../../shared/moments.ts';
import { BIG_SCREEN } from '../../../shared/world.ts';
import type { Hot } from './interiors.ts';

const HEAD = '"Bricolage Grotesque Variable", sans-serif', BODY = '"Figtree Variable", sans-serif', FAR = 60, MAX = 24, W = 1.15;
const picture = (src: string) => new Promise<HTMLImageElement>((done, fail) => { const i = new Image(); i.onload = () => done(i); i.onerror = fail; i.src = src; });
/** Draws text on one line, or as many as fit, ending in an ellipsis. */
function lines(g: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, lh: number, max: number): number {
  const out: string[] = []; let line = ''; for (const word of text.split(' ')) { const t = line ? `${line} ${word}` : word; if (g.measureText(t).width > w && line) { out.push(line); line = word; } else line = t; } out.push(line); const show = out.slice(0, max); if (out.length > max) show[max - 1] += '…'; show.forEach((l, i) => g.fillText(l, x, y + i * lh, w)); return show.length * lh;
}
interface Frame { pin: Pin; g: THREE.Group; card: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; h: number; phase: number; asked: boolean; film?: { v: HTMLVideoElement; m: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> } }
/** Moments left at a spot: framed pictures that float over a ring of light and turn towards whoever walks up. */
export class Pins {
  group = new THREE.Group(); hots: Hot[] = []; private frames = new Map<string, Frame>(); private ring = new THREE.RingGeometry(0.34, 0.42, 40).rotateX(-Math.PI / 2); private beam = new THREE.CylinderGeometry(0.34, 0.34, 1, 24, 1, true).translate(0, 0.5, 0);
  private light = new THREE.MeshBasicMaterial({ color: '#f2b632', transparent: true, opacity: 0.8, depthWrite: false }); private haze = new THREE.MeshBasicMaterial({ color: '#f2b632', transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false });
  get count(): number { return this.frames.size; }
  set(pins: Pin[], at: THREE.Vector3, ground: (x: number, z: number) => number): void {
    const near = pins.map((p) => ({ p, d: Math.hypot(p.x - at.x, p.z - at.z) })).sort((a, b) => a.d - b.d).slice(0, MAX).map((q) => q.p), keep = new Set(near.map((p) => p.id)); for (const [id, f] of this.frames) if (!keep.has(id)) this.drop(f);
    for (const p of near) { const f = this.frames.get(p.id) ?? this.make(p); f.pin = p; }
    const spots: [number, number][] = []; this.hots = [];
    for (const f of [...this.frames.values()].sort((a, b) => (a.pin.id < b.pin.id ? -1 : 1))) { // several left on one spot stand side by side
      let x = f.pin.x, z = f.pin.z; for (let i = 0; i < 24 && spots.some((s) => Math.hypot(s[0] - x, s[1] - z) < 1.5); i++) { const a = i * 2.4, r = 1.5 * Math.sqrt(i + 1); x = f.pin.x + Math.cos(a) * r; z = f.pin.z + Math.sin(a) * r; } spots.push([x, z]); f.g.position.set(x, ground(x, z), z);
      this.hots.push({ x, y: 1.3, z, r: 2.6, label: `See ${f.pin.name}’s moment`, act: { t: 'screen', id: 'moment', arg: f.pin.id } });
    }
  }
  private make(pin: Pin): Frame {
    const k = Math.min(W / pin.w, 1.05 / pin.h), h = pin.h * k, g = new THREE.Group(), H = h + 0.4, card = new THREE.Mesh(new THREE.PlaneGeometry(pin.w * k + 0.1, H), new THREE.MeshBasicMaterial({ color: '#f7f4ec', side: THREE.DoubleSide, toneMapped: false })); card.position.y = 0.95 + H / 2;
    const ring = new THREE.Mesh(this.ring, this.light), beam = new THREE.Mesh(this.beam, this.haze); ring.position.y = 0.05; beam.scale.y = 0.95; g.add(ring, beam, card); this.group.add(g); const f: Frame = { pin, g, card, h, phase: Math.random() * 6, asked: false }; this.frames.set(pin.id, f); return f;
  }
  /** Paints the frame, once the player is close enough to see what is on it. */
  private async paint(f: Frame): Promise<void> {
    f.asked = true; const p = f.card.geometry.parameters, px = 640 / p.width, c = document.createElement('canvas'); c.width = 640; c.height = Math.round(p.height * px); let im: HTMLImageElement; try { im = await picture(f.pin.photo); } catch { return; } if (this.frames.get(f.pin.id) !== f) return;
    const g = c.getContext('2d')!, m = 0.05 * px, h = f.h * px; g.fillStyle = '#fdfbf5'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, m, m, c.width - m * 2, h); g.textBaseline = 'top'; g.textAlign = 'left'; g.fillStyle = '#14212b'; let y = m + h + 20; if (f.pin.caption) { g.font = `600 36px ${BODY}`; y += lines(g, f.pin.caption, m, y, c.width - m * 2, 42, 2) + 6; } g.font = `500 ${f.pin.caption ? 30 : 38}px ${BODY}`; g.fillStyle = '#4b565c'; g.fillText(f.pin.name, m, y, c.width - m * 2);
    if (f.pin.kind === 'video') { const cx = c.width / 2, cy = m + h / 2; g.beginPath(); g.arc(cx, cy, 50, 0, 7); g.fillStyle = 'rgba(20,33,43,.72)'; g.fill(); g.beginPath(); g.moveTo(cx - 15, cy - 24); g.lineTo(cx + 27, cy); g.lineTo(cx - 15, cy + 24); g.fillStyle = '#fff'; g.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; f.card.material.map = t; f.card.material.color.set('#ffffff'); f.card.material.needsUpdate = true;
  }
  /** One video at a time plays without sound in its frame while somebody stands near it. */
  private film(f: Frame, on: boolean): void {
    if (!on) { if (f.film) { f.film.v.pause(); f.film.v.removeAttribute('src'); f.film.v.load(); f.film.m.material.map?.dispose(); f.film.m.material.dispose(); f.film.m.geometry.dispose(); f.film.m.removeFromParent(); delete f.film; } return; } if (f.film || !f.pin.video) return;
    const v = document.createElement('video'); v.muted = true; v.loop = true; v.playsInline = true; v.src = f.pin.video; const t = new THREE.VideoTexture(v); t.colorSpace = THREE.SRGBColorSpace; const p = f.card.geometry.parameters, m = new THREE.Mesh(new THREE.PlaneGeometry(p.width - 0.1, f.h), new THREE.MeshBasicMaterial({ map: t, toneMapped: false })); m.position.set(0, p.height / 2 - 0.05 - f.h / 2, 0.006); m.visible = false; v.onplaying = () => { m.visible = true; }; f.card.add(m); f.film = { v, m }; void v.play().catch(() => {});
  }
  update(t: number, at: THREE.Vector3, eye: THREE.Vector3, calm: boolean): void {
    let best: Frame | null = null, near = 7; for (const f of this.frames.values()) { const d = Math.hypot(f.g.position.x - at.x, f.g.position.z - at.z); f.g.visible = d < FAR; if (!f.g.visible) continue; if (!f.asked && d < 40) void this.paint(f); f.card.position.y = 0.95 + f.card.geometry.parameters.height / 2 + (calm ? 0 : Math.sin(t * 1.3 + f.phase) * 0.035); f.card.rotation.y = Math.atan2(eye.x - f.g.position.x, eye.z - f.g.position.z); if (f.pin.video && d < near) { near = d; best = f; } }
    for (const f of this.frames.values()) if (f.pin.video) this.film(f, f === best && !calm);
  }
  private drop(f: Frame): void { this.film(f, false); f.card.material.map?.dispose(); f.card.material.dispose(); f.card.geometry.dispose(); f.g.removeFromParent(); this.frames.delete(f.pin.id); }
  clear(): void { for (const f of [...this.frames.values()]) this.drop(f); this.hots = []; }
}

/** The screen on the plaza: the week's best-loved photos, one after another, and an invitation when there are none. */
export class BigScreen {
  group = new THREE.Group(); private c = document.createElement('canvas'); private tex: THREE.CanvasTexture; private show: { m: Moment; im: HTMLImageElement }[] = []; private at = 0; private next = 0; theme = { name: '', text: '' };
  constructor() {
    this.c.width = 1280; this.c.height = 720; this.tex = new THREE.CanvasTexture(this.c); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8; const { x, z, yaw, w, h, y } = BIG_SCREEN, steel = new THREE.MeshStandardMaterial({ color: '#2a353d', metalness: 0.6, roughness: 0.45 }), add = (a: number, b: number, d: number, px: number, py: number, pz: number, mat: THREE.Material = steel) => { const m = new THREE.Mesh(new THREE.BoxGeometry(a, b, d), mat); m.position.set(px, py, pz); m.castShadow = m.receiveShadow = true; this.group.add(m); };
    add(w + 0.4, h + 0.4, 0.3, 0, y + h / 2, -0.17); for (const s of [-3.4, 3.4]) { add(0.28, y + 0.6, 0.28, s, (y + 0.6) / 2, -0.2); add(0.9, 0.16, 0.9, s, 0.08, -0.2); } add(w + 0.4, 0.06, 0.1, 0, y - 0.24, 0.02, new THREE.MeshBasicMaterial({ color: '#f2b632' }));
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false })); face.position.set(0, y + h / 2, 0); this.group.add(face); this.group.position.set(x, 0, z); this.group.rotation.y = yaw;
  }
  async set(list: Moment[]): Promise<void> { const l = await Promise.all(list.map(async (m) => { try { return { m, im: await picture(m.photo) }; } catch { return null; } })); this.show = l.filter((q) => q !== null); this.at = -1; this.next = 0; }
  update(t: number): void { if (t < this.next) return; this.next = t + (this.show.length > 1 ? 9 : 60); this.at = this.show.length ? (this.at + 1) % this.show.length : 0; this.draw(); }
  private draw(): void {
    const g = this.c.getContext('2d')!, w = 1280, h = 720, q = this.show[this.at]; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    if (!q) { g.fillStyle = '#14212b'; g.fillRect(0, 0, w, h); ([['#1f7a78', 820, 90, -0.12], ['#c04a30', 960, 250, 0.09], ['#f2b632', 790, 380, 0.05]] as const).forEach(([c, x, y, a]) => { g.save(); g.translate(x + 140, y + 120); g.rotate(a); g.fillStyle = '#fdfbf5'; g.fillRect(-150, -130, 300, 270); g.fillStyle = c; g.fillRect(-135, -115, 270, 200); g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(0, -35, 34, 0, 7); g.fill(); g.beginPath(); g.ellipse(0, 62, 78, 58, 0, Math.PI, 0); g.fill(); g.restore(); }); g.fillStyle = '#f7f4ec'; g.font = `700 120px ${HEAD}`; g.fillText('Moments', 70, 230); g.font = `500 42px ${BODY}`; lines(g, 'Your photos on the big screen. Open Moments on your phone and share one with everyone.', 74, 310, 620, 54, 4); g.fillStyle = '#f2b632'; g.font = `650 40px ${BODY}`; g.fillText(`Today: ${this.theme.name}`, 74, 620, 680); this.tex.needsUpdate = true; return; }
    const { im, m } = q, fill = Math.max(w / im.width, h / im.height); g.filter = 'blur(28px) brightness(.55)'; g.drawImage(im, (w - im.width * fill) / 2 - 30, (h - im.height * fill) / 2 - 30, im.width * fill + 60, im.height * fill + 60); g.filter = 'none'; const k = Math.min((w - 40) / im.width, (h - 150) / im.height), iw = im.width * k, ih = im.height * k; g.drawImage(im, (w - iw) / 2, 20, iw, ih);
    g.fillStyle = 'rgba(20,33,43,.86)'; g.fillRect(0, h - 118, w, 118); g.fillStyle = '#ffffff'; g.font = `700 42px ${HEAD}`; g.fillText(m.caption || `A moment by ${m.by.name}`, 36, h - 64, 900); g.font = `500 30px ${BODY}`; g.fillStyle = '#d5dde0'; g.fillText([m.by.name, m.place].filter(Boolean).join(', '), 36, h - 22, 900); g.textAlign = 'right'; g.font = `600 38px ${BODY}`; g.fillStyle = '#fff'; g.fillText((Object.entries(m.counts) as [Reaction, number][]).map(([r, n]) => `${REACTION_FACE[r][0]} ${n}`).join('   '), w - 36, h - 46, 330); this.tex.needsUpdate = true;
  }
}
