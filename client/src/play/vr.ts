import * as THREE from 'three';
import type { Pose, VrPose } from '../../../shared/protocol.ts';
import { play } from '../core/audio.ts';
import { settings } from '../core/settings.ts';
import { store } from '../core/store.ts';
import type { Stage } from '../gfx/stage.ts';
import { PanelUi, PH, PW } from '../ui/canvas.ts';
import { activity, bearing, hud, mission, stationName } from '../ui/hud.ts';
import { ui } from '../ui/ui.ts';
import { vc } from '../ui/widgets.ts';

export interface VrHooks { /** where a teleport arc may land, or null */ landing(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 | null; moved(p: THREE.Vector3): void; slide(p: THREE.Vector3, v: THREE.Vector3): void; use(): void; aim(ray: THREE.Ray): void; press(ray: THREE.Ray): boolean; turnHeld(): boolean; release(from: THREE.Vector3, v: THREE.Vector3): boolean; seated(): boolean; editing(): boolean }
interface Hand { side: 'left' | 'right'; ray: THREE.Group; grip: THREE.Group; laser: THREE.Line; dot: THREE.Mesh; src?: XRInputSource; was: boolean[]; past: { t: number; p: THREE.Vector3 }[] }
const RANGE = 9;

/** Where the headset is taken to be until it reports for itself. */
const START = new THREE.Vector3(0, 1.62, 0);
/** Everything specific to a headset: the tracked rig, comfort options, teleporting, hands, and panels that live in the world. */
export class Vr {
  rig = new THREE.Group(); active = false; panel = new PanelUi(); drive = { gas: 0, steer: 0, handbrake: false }; aimHand: THREE.Ray | null = null;
  private hands: Hand[] = []; private session?: XRSession; private arc: THREE.Line; private ring: THREE.Mesh; private target: THREE.Vector3 | null = null; private aiming = false; private turned = false;
  private vignette: THREE.Mesh; private fade: THREE.Mesh; private fadeT = 0; private tunnel = 0; private board: THREE.Mesh; private boardTex: THREE.CanvasTexture; private wrist: THREE.Mesh; private wristTex: THREE.CanvasTexture; private wristG: CanvasRenderingContext2D; private tip: THREE.Mesh; private tipTex: THREE.CanvasTexture; private tipG: CanvasRenderingContext2D; private tipText = ''; private n = 0; private placed = ''; private lift = 0; private lastHead = new THREE.Vector3(); onEnd: () => void = () => {};
  constructor(private stage: Stage, private hooks: VrHooks) {
    const r = stage.renderer;
    for (const i of [0, 1]) {
      const ray = r.xr.getController(i), grip = r.xr.getControllerGrip(i), laser = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: '#f2b632', transparent: true, opacity: 0.85 })), dot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8), new THREE.MeshBasicMaterial({ color: '#f2b632', depthTest: false })); laser.visible = dot.visible = false; dot.renderOrder = 20;
      const shell = new THREE.Mesh(new THREE.CapsuleGeometry(0.021, 0.085, 4, 14).rotateX(Math.PI / 2 - 0.5), new THREE.MeshStandardMaterial({ color: '#2b3a44', roughness: 0.5 })), halo = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.006, 8, 28).rotateX(0.6).translate(0, 0.02, -0.055), new THREE.MeshStandardMaterial({ color: '#f2b632', roughness: 0.4 })); grip.add(shell, halo); ray.add(laser); this.rig.add(ray, grip); stage.scene.add(dot);
      const h: Hand = { side: i ? 'right' : 'left', ray, grip, laser, dot, was: [], past: [] }; this.hands.push(h);
      ray.addEventListener('connected', ((e: { data: XRInputSource }) => { h.src = e.data; if (e.data.handedness !== 'none') h.side = e.data.handedness; }) as never); ray.addEventListener('disconnected', (() => { h.src = undefined; laser.visible = dot.visible = false; }) as never);
    }
    this.arc = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(40 * 3), 3)), new THREE.LineBasicMaterial({ color: '#4cc3c9' })); this.arc.frustumCulled = false; this.ring = new THREE.Mesh(new THREE.RingGeometry(0.26, 0.36, 36).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#4cc3c9', transparent: true, opacity: 0.9, side: THREE.DoubleSide })); this.arc.visible = this.ring.visible = false; stage.scene.add(this.arc, this.ring);
    const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!, q = g.createRadialGradient(128, 128, 34, 128, 128, 92); q.addColorStop(0, 'rgba(0,0,0,0)'); q.addColorStop(1, 'rgba(0,0,0,1)'); g.fillStyle = q; g.fillRect(0, 0, 256, 256);
    const overlay = (m: THREE.MeshBasicMaterialParameters, z: number, size: number) => { const o = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false, toneMapped: false, ...m })); o.position.z = z; o.renderOrder = 50; o.visible = false; o.frustumCulled = false; stage.camera.add(o); return o; };
    this.vignette = overlay({ map: new THREE.CanvasTexture(c) }, -0.3, 1.9); this.fade = overlay({ color: '#000000' }, -0.25, 3);
    const face = (w: number, h: number, can: HTMLCanvasElement, order: number): [THREE.Mesh, THREE.CanvasTexture] => { const t = new THREE.CanvasTexture(can); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, toneMapped: false, fog: false, transparent: true, depthTest: false })); o.renderOrder = order; o.visible = false; return [o, t]; };
    [this.board, this.boardTex] = face(1.06, (1.06 * PH) / PW, this.panel.canvas, 10); this.rig.add(this.board);
    const wc = document.createElement('canvas'); wc.width = 640; wc.height = 420; this.wristG = wc.getContext('2d')!; [this.wrist, this.wristTex] = face(0.24, 0.1575, wc, 9);
    const tc = document.createElement('canvas'); tc.width = 1024; tc.height = 256; this.tipG = tc.getContext('2d')!; [this.tip, this.tipTex] = face(0.84, 0.21, tc, 11); this.rig.add(this.tip);
  }
  private hand(main: boolean): Hand | undefined { const s = (settings.vrLeftHanded ? 'left' : 'right') === 'right' ? 'right' : 'left'; return this.hands.find((h) => h.src && (h.side === s) === main); }

  async enter(feet: THREE.Vector3, yaw: number): Promise<void> {
    const s = await navigator.xr!.requestSession('immersive-vr', { requiredFeatures: ['local-floor'], optionalFeatures: ['bounded-floor', 'layers'] }); this.session = s; const r = this.stage.renderer; r.xr.setReferenceSpaceType('local-floor'); r.xr.setFramebufferScaleFactor(this.stage.quality === 'high' ? 1.1 : this.stage.quality === 'low' ? 0.85 : 1); await r.xr.setSession(s); r.xr.setFoveation(1);
    this.active = true; this.rig.position.copy(feet); this.rig.rotation.set(0, yaw, 0); this.stage.scene.add(this.rig); this.rig.add(this.stage.camera); this.stage.camera.position.copy(START); this.stage.camera.rotation.set(0, 0, 0); this.waiting = true; this.seatRef = null; this.lift = 0; document.body.classList.add('vr'); this.fadeT = 0.4; this.placed = '';
    s.addEventListener('end', () => { this.active = false; this.session = undefined; this.stage.scene.add(this.stage.camera); this.stage.camera.rotation.set(0, 0, 0); this.rig.removeFromParent(); for (const h of this.hands) { h.laser.visible = h.dot.visible = false; } this.vignette.visible = this.fade.visible = this.arc.visible = this.ring.visible = false; document.body.classList.remove('vr'); this.stage.setQuality(this.stage.quality); this.stage.resize(); this.onEnd(); ui.redraw(); });
  }
  exit(): void { void this.session?.end(); }
  private waiting = false;
  /** The headset reports where it is only after the first picture. Then the player is put back on the spot they entered from, wherever they stand in their room. */
  align(): void { if (!this.waiting || this.stage.camera.position.distanceTo(START) < 1e-4) return; this.waiting = false; this.seatRef = null; const r = this.rig.position; this.put(new THREE.Vector3(r.x, r.y - this.lift, r.z), this.rig.rotation.y, false); }
  private head(): { p: THREE.Vector3; yaw: number; q: THREE.Quaternion } { const c = this.stage.camera, p = new THREE.Vector3(), q = new THREE.Quaternion(); c.updateWorldMatrix(true, false); c.matrixWorld.decompose(p, q, new THREE.Vector3()); const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q); return { p, q, yaw: Math.atan2(-f.x, -f.z) }; }
  get yaw(): number { return this.head().yaw; }
  /** Moves the whole play space so the player's head ends up over `p`, optionally facing `yaw`. */
  put(p: THREE.Vector3, yaw?: number, blink = true): void {
    const c = this.stage.camera.position; if (yaw !== undefined) { const local = new THREE.Euler().setFromQuaternion(this.stage.camera.quaternion, 'YXZ').y; this.rig.rotation.y = yaw - local; }
    const o = new THREE.Vector3(c.x, 0, c.z).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.rig.rotation.y); this.rig.position.set(p.x - o.x, p.y + this.lift, p.z - o.z); this.rig.updateMatrixWorld(true); if (blink) this.fadeT = 0.22; this.placed = '';
  }
  /** Sits the player in a car: their eyes go to the driver's eye point and travel with it. */
  ride(eye: THREE.Vector3, yaw: number): void { const c = this.stage.camera.position, o = new THREE.Vector3(c.x, 0, c.z); if (this.seatRef === null) this.seatRef = { o: o.clone(), y: c.y, yaw: new THREE.Euler().setFromQuaternion(this.stage.camera.quaternion, 'YXZ').y }; const s = this.seatRef, ry = yaw - s.yaw; this.rig.rotation.y = ry; const k = s.o.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), ry); this.rig.position.set(eye.x - k.x, eye.y - s.y, eye.z - k.z); this.tunnel = 1; }
  private seatRef: { o: THREE.Vector3; y: number; yaw: number } | null = null; leaveSeat(): void { this.seatRef = null; }
  /** Feet position under the head, for the game and the network. */
  feet(): THREE.Vector3 { const h = this.head().p; return new THREE.Vector3(h.x, this.rig.position.y - this.lift, h.z); }
  pose(feet: Pose): VrPose {
    const inv = new THREE.Matrix4().compose(new THREE.Vector3(feet[0], feet[1], feet[2]), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), feet[3]), new THREE.Vector3(1, 1, 1)).invert();
    const f = (o: THREE.Object3D, rest?: [number, number, number]) => { if (rest) return [...rest, 0, 0, 0, 1]; o.updateWorldMatrix(true, false); const p = new THREE.Vector3(), q = new THREE.Quaternion(); new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld).decompose(p, q, new THREE.Vector3()); return [p.x, p.y, p.z, q.x, q.y, q.z, q.w].map((v) => Math.round(v * 1000) / 1000); };
    const L = this.hands.find((h) => h.src && h.side === 'left'), R = this.hands.find((h) => h.src && h.side === 'right'); return { h: f(this.stage.camera), l: f(L?.grip ?? this.rig, L ? undefined : [-0.25, 0.85, -0.05]), r: f(R?.grip ?? this.rig, R ? undefined : [0.25, 0.85, -0.05]) };
  }
  private pulse(h: Hand | undefined, k = 0.4, ms = 30): void { (h?.src?.gamepad as unknown as { hapticActuators?: { pulse(a: number, b: number): void }[] })?.hapticActuators?.[0]?.pulse(k, ms); }

  update(dt: number, prompt: { text: string; at: THREE.Vector3 } | null): void {
    this.n++; const H = this.head(), seat = this.hooks.seated(), main = this.hand(true), off = this.hand(false), cam = this.stage.camera;
    // seated play raises the view to standing height; the change is made once, when it is needed
    const want = settings.vrSeated && !seat && cam.position.y > 0.5 && cam.position.y < 1.45 ? 1.62 - cam.position.y : settings.vrSeated && this.lift > 0 && !seat ? this.lift : 0; if (Math.abs(want - this.lift) > 0.25) { this.rig.position.y += want - this.lift; this.lift = want; }
    const edge = (h: Hand, i: number): number => { const d = !!h.src?.gamepad?.buttons[i]?.pressed, w = h.was[i] ?? false; h.was[i] = d; return d && !w ? 1 : !d && w ? -1 : 0; }, axis = (h: Hand | undefined, i: number) => { const a = h?.src?.gamepad?.axes; const v = a ? a[i + 2] ?? a[i] ?? 0 : 0; return Math.abs(v) < 0.18 ? 0 : v; };
    for (const h of this.hands) if (h.src) { const p = new THREE.Vector3(); h.grip.getWorldPosition(p); h.past.push({ t: performance.now(), p }); if (h.past.length > 8) h.past.shift(); }
    // --- panel placement: opens in front of the player, then stays put
    const top = ui.top, key = top ? 'open' : ''; if (key && this.placed !== key) { const d = new THREE.Vector3(-Math.sin(H.yaw), 0, -Math.cos(H.yaw)), side = this.hooks.editing() ? 0.75 : 0, w = H.p.clone().addScaledVector(d, 1.15).add(new THREE.Vector3(-Math.cos(H.yaw), 0, Math.sin(H.yaw)).multiplyScalar(side)); w.y = H.p.y - 0.14; this.rig.worldToLocal(w); this.board.position.copy(w); const e = this.rig.worldToLocal(H.p.clone()); this.board.lookAt(this.rig.localToWorld(e)); } this.placed = key; this.board.visible = !!top; if (top && this.n % 2 === 0 && this.panel.paint()) this.boardTex.needsUpdate = true;
    // --- pointers
    this.aimHand = null; let onPanel = false;
    for (const h of this.hands) {
      if (!h.src) continue; const o = new THREE.Vector3(), q = new THREE.Quaternion(); h.ray.updateWorldMatrix(true, false); h.ray.matrixWorld.decompose(o, q, new THREE.Vector3()); const ray = new THREE.Ray(o, new THREE.Vector3(0, 0, -1).applyQuaternion(q)), isMain = h === main; let hit: THREE.Intersection | undefined;
      if (this.board.visible && isMain) { const c = new THREE.Raycaster(ray.origin, ray.direction, 0, 6); hit = c.intersectObject(this.board)[0]; } h.laser.visible = isMain && (this.board.visible || this.hooks.editing()); h.dot.visible = !!hit; h.laser.scale.z = hit ? hit.distance : 3; if (hit) h.dot.position.copy(hit.point);
      const trig = edge(h, 0);
      if (isMain) {
        if (hit?.uv) { onPanel = true; const x = hit.uv.x * PW, y = (1 - hit.uv.y) * PH; this.panel.move(x, y); if (trig > 0) { if (this.panel.press(x, y)) { this.pulse(h); play('click', false); } } const s = axis(h, 1); if (s) this.panel.wheel(s * dt * 1500); } else this.panel.out();
        this.aimHand = ray; if (!hit) { if (trig > 0 && !this.hooks.press(ray) && prompt && !seat) { this.pulse(h); this.hooks.use(); } if (trig < 0) { const v = this.throwSpeed(h); this.hooks.release(h.past.at(-1)!.p.clone(), v); } this.hooks.aim(ray); }
      }
      if (edge(h, 4) > 0) { if (this.hooks.turnHeld()) this.pulse(h); else { this.hooks.use(); this.pulse(h); } } if (edge(h, 5) > 0) { if (ui.isOpen) ui.close(); else ui.root('phone'); this.pulse(h); }
    }
    // --- moving
    this.tunnel = Math.max(0, this.tunnel - dt * 3); this.drive = { gas: 0, steer: 0, handbrake: false };
    if (seat) { const g = (h: Hand | undefined) => h?.src?.gamepad?.buttons[0]?.value ?? 0; this.drive = { gas: onPanel ? 0 : g(main) - g(off), steer: axis(off, 0) || axis(main, 0), handbrake: !!off?.src?.gamepad?.buttons[1]?.pressed }; this.arc.visible = this.ring.visible = false; this.aiming = false; }
    else {
      const tx = axis(main, 0); if (!onPanel) { if (settings.vrTurn === 'snap') { if (Math.abs(tx) > 0.6 && !this.turned) { this.turn(-Math.sign(tx) * (Math.PI / 6)); this.turned = true; } else if (Math.abs(tx) < 0.3) this.turned = false; } else if (tx) { this.turn(-tx * dt * 1.7); this.tunnel = Math.max(this.tunnel, 0.7); } }
      const sx = axis(off, 0), sy = axis(off, 1);
      if (settings.vrMove === 'smooth') { this.aiming = false; if (sx || sy) { const v = new THREE.Vector3(sx, 0, sy).applyAxisAngle(new THREE.Vector3(0, 1, 0), H.yaw).multiplyScalar(2.6 * dt), p = this.feet(), a = p.clone(); this.hooks.slide(p, v); this.rig.position.add(p.sub(a)); this.tunnel = 1; } }
      else if (off && (sy < -0.5 || (this.aiming && Math.hypot(sx, sy) > 0.3))) this.aim(off); else if (this.aiming) { this.aiming = false; if (this.target) { this.put(this.target); play('teleport', false); this.hooks.moved(this.target); } }
      this.arc.visible = this.aiming; this.ring.visible = this.aiming && !!this.target;
    }
    // --- comfort overlays
    const v = this.vignette.material as THREE.MeshBasicMaterial; v.opacity = this.tunnel * settings.vrVignette; this.vignette.visible = v.opacity > 0.01; this.fadeT = Math.max(0, this.fadeT - dt); const f = this.fade.material as THREE.MeshBasicMaterial; f.opacity = Math.min(1, this.fadeT / 0.12); this.fade.visible = f.opacity > 0.01;
    // --- prompt and captions, in front of the player and below eye level
    const d = hud.dialog && Date.now() < hud.dialog.until ? `${hud.dialog.who}: ${hud.dialog.line}` : '', toast = ui.toasts.at(-1), msg = d || (toast ? `${toast.title}${toast.text ? `. ${toast.text}` : ''}` : '') || (prompt && !ui.isOpen ? prompt.text : '') || (settings.captions && Date.now() < hud.captionUntil ? hud.caption : ''); this.tip.visible = !!msg; if (msg !== this.tipText) { this.tipText = msg; if (msg) this.drawTip(msg, !!prompt && msg === prompt.text); }
    if (msg) { const w = H.p.clone().add(new THREE.Vector3(-Math.sin(H.yaw), 0, -Math.cos(H.yaw)).multiplyScalar(1.3)); w.y = H.p.y - (ui.isOpen ? 0.86 : 0.5); this.rig.worldToLocal(w); if (this.lastHead.distanceTo(w) > 0.35 || !this.tip.userData.on) this.lastHead.copy(w); this.tip.position.lerp(this.lastHead, this.tip.userData.on ? Math.min(1, dt * 4) : 1); this.tip.lookAt(H.p); } this.tip.userData.on = !!msg;
    // --- wrist display
    const wr = off?.grip; this.wrist.visible = !!wr; if (wr && this.wrist.parent !== wr) { wr.add(this.wrist); this.wrist.position.set(0, 0.075, 0.07); this.wrist.rotation.set(-0.9, 0, 0); } if (wr && this.n % 20 === 0) this.drawWrist();
  }
  private throwSpeed(h: Hand): THREE.Vector3 { const b = h.past.at(-1)!, a = h.past.find((q) => b.t - q.t < 130 && q !== b) ?? h.past.at(-2) ?? b; // the last moments before release decide the throw
    const s = Math.max(0.02, (b.t - a.t) / 1000); return b.p.clone().sub(a.p).divideScalar(s).multiplyScalar(1.35); }
  private turn(a: number): void { const h = this.head().p, d = this.rig.position.clone().sub(h); d.applyAxisAngle(new THREE.Vector3(0, 1, 0), a); this.rig.position.set(h.x + d.x, this.rig.position.y, h.z + d.z); this.rig.rotation.y += a; this.rig.updateMatrixWorld(true); }
  private aim(h: Hand): void {
    this.aiming = true; const o = new THREE.Vector3(), q = new THREE.Quaternion(); h.ray.matrixWorld.decompose(o, q, new THREE.Vector3()); const v = new THREE.Vector3(0, 0, -1).applyQuaternion(q).multiplyScalar(8.5), p = o.clone(), a = this.arc.geometry.attributes.position as THREE.BufferAttribute, start = this.feet(); let land: THREE.Vector3 | null = null, n = 0;
    for (; n < 40; n++) { a.setXYZ(n, p.x, p.y, p.z); const next = p.clone().addScaledVector(v, 0.045); v.y -= 9.8 * 0.045; const hit = this.hooks.landing(p, next); if (hit) { if (Math.hypot(hit.x - start.x, hit.z - start.z) <= RANGE) land = hit; a.setXYZ(n, hit.x, hit.y, hit.z); n++; break; } p.copy(next); if (p.y < -3) break; }
    this.arc.geometry.setDrawRange(0, n); a.needsUpdate = true; if (land && !this.target) this.pulse(h, 0.2, 15); this.target = land; if (land) this.ring.position.set(land.x, land.y + 0.03, land.z); (this.arc.material as THREE.LineBasicMaterial).color.set(land ? '#4cc3c9' : '#d4553a');
  }
  private drawTip(s: string, use: boolean): void {
    const g = this.tipG; g.clearRect(0, 0, 1024, 256); g.font = '600 46px "Figtree Variable", sans-serif'; const words = (use && !s.startsWith('Hold') ? `${s}  (trigger or A)` : s).split(' '), lines = ['']; for (const w of words) { const t = `${lines.at(-1)} ${w}`.trim(); if (g.measureText(t).width > 920) lines.push(w); else lines[lines.length - 1] = t; } const l = lines.slice(0, 4), h = l.length * 56 + 40, w = Math.min(1010, Math.max(...l.map((x) => g.measureText(x).width)) + 70), y = (256 - h) / 2;
    g.fillStyle = 'rgba(20,33,43,.92)'; g.beginPath(); g.roundRect(512 - w / 2, y, w, h, 28); g.fill(); if (use) { g.strokeStyle = '#f2b632'; g.lineWidth = 5; g.stroke(); } g.fillStyle = '#fff'; g.textAlign = 'center'; l.forEach((x, i) => g.fillText(x, 512, y + 62 + i * 56, 960)); this.tipTex.needsUpdate = true;
  }
  private drawWrist(): void {
    const g = this.wristG, a = activity(), m = mission(), b = bearing(), t = store.job?.ticket; g.fillStyle = '#14212b'; g.fillRect(0, 0, 640, 420); const line = (s: string, y: number, px: number, c = '#ffffff', w = 600) => { g.font = `${w} ${px}px "Figtree Variable", sans-serif`; g.fillStyle = c; g.textAlign = 'left'; g.fillText(s, 28, y, 584); };
    line(store.me ? `Level ${store.me.level}` : '', 56, 38); g.textAlign = 'right'; g.fillStyle = '#f2b632'; g.font = '700 40px "Figtree Variable", sans-serif'; if (store.me) g.fillText(vc(store.me.balance), 612, 56);
    if (hud.speed !== null) { line(`${Math.round(Math.abs(hud.speed) * 3.6)} km/h`, 190, 84, '#f2b632', 700); line(a ? a.lines[0] ?? a.title : 'A gets out when you have stopped', 250, 32); }
    else if (a) { line(a.title, 124, 40, '#f2b632', 700); a.lines.slice(0, 3).forEach((s, i) => line(s, 176 + i * 46, 34)); if (t) line(`Next: ${stationName(t.seq[t.done])}`, 334, 40, '#8fe0c0', 700); } else if (m) { line(m.name, 124, 40, '#f2b632', 700); line(m.step, 176, 34); }
    if (b) { g.save(); g.translate(60, 376); g.rotate(-b.angle); g.beginPath(); g.moveTo(0, -26); g.lineTo(18, 20); g.lineTo(0, 9); g.lineTo(-18, 20); g.closePath(); g.fillStyle = '#f2b632'; g.fill(); g.restore(); g.font = '600 32px "Figtree Variable", sans-serif'; g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText(`${b.name}, ${Math.round(b.metres)} m`, 100, 388, 510); } else line('B or Y opens your phone', 388, 30, '#c3ced3'); this.wristTex.needsUpdate = true;
  }
}
