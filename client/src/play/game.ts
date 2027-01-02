import * as THREE from 'three';
import { BIG_SCREEN, HOOP, BUILDING, BUILDINGS, CITY_SOLIDS, COURSES, BENCHES, HOME_SHELLS, INTERIORS, JOBS, NPCS, PARKING, PROPERTY_SEEDS, SAFE_SPAWN, box, doorOf, plotBuilding, type HomeShell, type Solid } from '../../../shared/world.ts';
import { idealThrow, simulateThrow, type V3 } from '../../../shared/hoop.ts';
import type { Emote, VehicleMeta } from '../../../shared/catalogue.ts';
import { eventNow } from '../../../shared/progression.ts';
import type { Pose } from '../../../shared/protocol.ts';
import { ambience, engine, moodIsParty, musicTick, play, startAudio } from '../core/audio.ts';
import { live, net } from '../core/net.ts';
import { adoptServer, keyLabel, onSettings, settings, type Action } from '../core/settings.ts';
import { item, load, onStore, resetStore, store } from '../core/store.ts';
import { Avatar } from '../gfx/avatar.ts';
import { nameTag } from '../gfx/avatar.ts';
import { AREA, Geo, areaTiles, isWorldZone, toGlobe, zoneOrigin } from '../../../shared/geo.ts';
import { WorldScene } from '../gfx/world.ts';
import { City, groundY } from '../gfx/city.ts';
import { furnitureMeta } from '../gfx/furniture.ts';
import { buildHome, buildInterior, npcAvatar, type Act, type Hot, type Room } from '../gfx/interiors.ts';
import { makeMaterials, pending } from '../gfx/kit.ts';
import type { Stage } from '../gfx/stage.ts';
import { myFace } from '../core/faces.ts';
import { pinsHere, topMoments } from '../core/moments.ts';
import { BigScreen, Pins } from '../gfx/moments.ts';
import { snapshot } from '../gfx/snapshot.ts';
import { dayOf, themeOf } from '../../../shared/moments.ts';
import { hud, mountHud, say } from '../ui/hud.ts';
import { route } from '../ui/map.ts';
import { plotGhost } from '../ui/screens.ts';
import { ui } from '../ui/ui.ts';
import { game as api, type Waypoint } from './api.ts';
import { editor } from './editor.ts';
import { Others, type Ride } from './others.ts';
import { clearance, drive, floorAt, pushOut, type Drive, type Space } from './physics.ts';
import { Traffic, Walkers } from './traffic.ts';
import { Vr } from './vr.ts';

const WALK = 2.7, RUN = 5.6, UP = new THREE.Vector3(0, 1, 0), fwd = (yaw: number) => new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)), wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const SEATS: Record<string, number> = { 'sofa-linen': 0, 'sofa-classic': 0, 'sofa-chester': 0, 'armchair-classic': 0, 'armchair-modern': 0, 'chair-dining': 0, 'bench-painted': 0 };

export class Game {
  private mats = makeMaterials(); city!: City; private traffic!: Traffic; private walkers!: Walkers; private locals: { a: Avatar; zone: string }[] = []; private outdoors = new THREE.Group();
  private real: WorldScene | null = null; private arriving = false; others = new Others(); room: Room | null = null; space: Space = { city: true, solids: [], w: 0, d: 0, h: 0, cars: [] }; zone = ''; private hots: Hot[] = []; private citySpots: Hot[] = [];
  me = new Avatar(); pos = new THREE.Vector3(SAFE_SPAWN.x, 0, SAFE_SPAWN.z); yaw = SAFE_SPAWN.yaw; camYaw = SAFE_SPAWN.yaw; camPitch = -0.14; private vy = 0; private grounded = true; private speed = 0; private sitting: { yaw: number; until: number } | null = null; private first = settings.firstPerson;
  private seat: { id: string; drive: boolean } | null = null; private car: Drive = { x: 0, z: 0, yaw: 0, v: 0, steer: 0, braking: false, bump: 0 }; private exitAt = new THREE.Vector3();
  private keys = new Set<string>(); private pad = { x: 0, y: 0, lx: 0, ly: 0, gas: 0, brake: 0, was: [] as boolean[] }; private dragging = false; private moved = 0; private mouse = new THREE.Vector2(); private lastLook = 0;
  private pins = new Pins(); private bigScreen = new BigScreen(); private pinsAt = 0; private topAt = 0;
  private hot: Hot | null = null; private charge: number | null = null; private balls: { m: THREE.Mesh; path: V3[]; t: number; scored: boolean; rang: boolean }[] = []; private held = false; private ballInHand: THREE.Mesh; private ballGeo = new THREE.SphereGeometry(0.12, 24, 16); private ballMat = new THREE.MeshStandardMaterial({ color: '#d9762f', roughness: 0.75 });
  private trail: THREE.InstancedMesh; private gate: THREE.Mesh; private gate2: THREE.Mesh; private mark: THREE.Mesh; private ghost: THREE.Mesh; private spot: THREE.Mesh; private hudView?: { update(): void }; private sent = 0; private started = false; private frames = { n: 0, t: 0, fps: 0, sent: 0 }; private stepT = 0; private breakAt = 0; private trailAt = 0; private wasCourse = -1; private bootCam = true; vr: Vr; private parcel: THREE.Mesh;

  constructor(private stage: Stage) {
    const sc = stage.scene, glow = (g: THREE.BufferGeometry, c: string, o = 0.5) => { const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, side: THREE.DoubleSide, depthWrite: false })); m.visible = false; sc.add(m); return m; };
    this.outdoors.add(this.bigScreen.group); sc.add(this.pins.group, this.outdoors, this.others.group, this.me.group, editor.group); this.me.group.visible = false;
    const chevron = new THREE.Shape([new THREE.Vector2(0, 0.55), new THREE.Vector2(0.42, 0), new THREE.Vector2(0.42, -0.32), new THREE.Vector2(0, 0.22), new THREE.Vector2(-0.42, -0.32), new THREE.Vector2(-0.42, 0)]);
    this.trail = new THREE.InstancedMesh(new THREE.ShapeGeometry(chevron).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#f2b632', transparent: true, opacity: 0.85, depthWrite: false }), 60); this.trail.frustumCulled = false; this.trail.count = 0; sc.add(this.trail);
    const ring = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true).translate(0, 0.5, 0); this.gate = glow(ring, '#f2b632', 0.4); this.gate2 = glow(ring, '#f7f4ec', 0.16); this.mark = glow(ring, '#8a5fc0', 0.4); this.ghost = glow(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), '#4cc3c9', 0.45); this.spot = glow(new THREE.RingGeometry(0.16, 0.21, 28), '#f2b632', 0.95); (this.spot.material as THREE.Material).depthTest = false; this.spot.renderOrder = 8;
    this.ballInHand = new THREE.Mesh(this.ballGeo, this.ballMat); this.ballInHand.visible = false; sc.add(this.ballInHand); this.parcel = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.26, 0.3), new THREE.MeshStandardMaterial({ color: '#c49a6c', roughness: 0.9 })); this.parcel.position.set(0, 1.12, -0.42); this.parcel.castShadow = true; this.parcel.visible = false; this.me.group.add(this.parcel);
    this.vr = new Vr(stage, {
      landing: (a, b) => this.landing(a, b), moved: () => { this.sitting = null; }, slide: (p, v) => { p.add(v); pushOut(this.space, p); }, use: () => this.use(), aim: (r) => { if (editor.active) editor.aim(r); },
      press: (r) => { if (editor.active) { editor.press(r); return true; } if (this.hot?.act.t === 'hoop' && !this.held) { this.held = true; return true; } return false; }, turnHeld: () => { if (editor.active && editor.held) { editor.rotate(); return true; } return false; },
      release: (p, v) => { if (!this.held) return false; this.held = false; if (v.length() > 1.5) void this.throwBall(p, v.clampLength(0, 13.5)); return true; }, seated: () => !!this.seat, editing: () => editor.active,
    });
    this.vr.onEnd = () => { this.camYaw = this.yaw; api.inVr = false; this.first = settings.firstPerson; };
    Object.assign(api, { cityPose: () => this.cityPose(), others: () => [...this.others.people.values()].filter((p) => p.avatar.group.visible).map((p) => ({ id: p.info.id, x: p.avatar.group.position.x, z: p.avatar.group.position.z, friend: !!store.social?.friends.some((f: { id: string }) => f.id === p.info.id) })), act: (a: Act) => this.act(a), setWaypoint: (w: Waypoint | null) => this.setWaypoint(w), enter: (z: string) => live.send({ t: 'enter', zone: z }), startEditor: async (id: string) => { if (this.zone !== `home:${id}`) return; await editor.start(); this.camPitch = -0.95; }, respawn: () => live.send({ t: 'respawn' }), travel: (lat: number, lon: number, view?: boolean) => { live.send({ t: 'world', lat, lon, view }); }, enterVr: () => this.enterVr(), exitVr: () => this.vr.exit(), signOut: (m?: string) => this.signOut(m), start: () => this.start(), fps: () => this.frames.fps, photo: (k: 'selfie' | 'view') => this.photo(k) });
    void navigator.xr?.isSessionSupported('immersive-vr').then((ok) => { api.vrSupported = ok; ui.redraw(); }, () => {});
    this.listen(); this.input(); editor.onChange = () => this.homeSpots();
  }

  /** Builds the city once. It stays in memory while the player is indoors. */
  async build(progress: (t: string) => void): Promise<void> {
    progress('Laying out the streets'); const full = this.stage.quality !== 'low'; await new Promise((r) => setTimeout(r, 20));
    this.city = new City(this.mats, full); this.city.setPlots([]); this.outdoors.add(this.city.group); progress('Waking up the neighbours'); await new Promise((r) => setTimeout(r, 20));
    this.traffic = new Traffic(full ? 14 : 7); this.walkers = new Walkers(full ? 12 : 5); this.outdoors.add(this.traffic.group, this.walkers.group);
    for (const n of NPCS.filter((q) => q.zone === 'city')) { const a = npcAvatar(n.id), t = nameTag(n.name, n.role); t.position.y = a.headHeight + 0.38; a.group.add(t); a.group.position.set(n.x, 0, n.z); a.group.rotation.y = n.yaw; this.outdoors.add(a.group); this.locals.push({ a, zone: 'city' }); }
    progress('Opening the shops'); await Promise.race([Promise.all(pending), new Promise((r) => setTimeout(r, 25000))]); this.cityHots();
    onStore((k) => { if (k === 'properties') { this.syncPlots(); this.cityHots(); } if (k === 'me' && store.me) this.dressMe(); if (k === 'moments') { const soon = performance.now() + 300 + Math.random() * 1500; this.pinsAt = Math.min(this.pinsAt, soon); this.topAt = Math.min(this.topAt, soon + 1000); } });
    onSettings((s) => { this.stage.setQuality(s.quality); this.stage.camera.fov = s.fov; this.stage.camera.updateProjectionMatrix(); document.documentElement.style.setProperty('--ui', String(s.uiScale)); document.body.classList.toggle('contrast', s.contrast); document.body.classList.toggle('calm', s.reduceMotion); });
  }
  async start(): Promise<void> {
    if (this.started) return; adoptServer(store.me.settings ?? {}, store.me.id); this.first = settings.firstPerson; this.started = true; this.bootCam = false; api.waypoint = store.me.waypoint; this.dressMe(); this.hudView ??= mountHud(document.getElementById('hud')!); document.getElementById('hud')!.hidden = false; this.breakAt = Date.now() + settings.breakMinutes * 60000;
    void Promise.all((['missions', 'properties', 'vehicles', 'catalogue', 'social', 'inventory'] as const).map((k) => load(k))); await live.open(this.vr.active); if (store.me.notices?.length) ui.only('notice');
  }
  async signOut(message?: string): Promise<void> { live.close(); if (this.vr.active) this.vr.exit(); await net.logout(); this.reset(message); }
  private reset(message?: string): void { live.close(); this.started = false; this.bootCam = true; this.seat = null; editor.clear(); this.others.clear(); this.leaveRoom(); this.zone = api.zone = ''; this.me.group.visible = false; document.getElementById('hud')!.hidden = true; engine(null); ambience('none'); document.exitPointerLock?.(); resetStore(); ui.only('welcome'); if (message) ui.toast('info', message); }

  // ------------------------------------------------------------------ server messages
  private listen(): void {
    net.onSignedOut = () => this.reset('Please sign in again.');
    live.on('welcome', (m) => { void this.go(m.zone, m.pose); }); live.on('zone', (m) => { play('door', false); if (m.reason) ui.toast('info', m.reason); if (ui.top && !['receipt', 'notice'].includes(ui.top.id) && !editor.active) ui.force(); void this.go(m.zone, m.pose); });
    live.on('snap', (m) => this.others.snap(m.now, m.players, m.vehicles, m.gone));
    live.on('fix', (m) => { if (this.seat?.drive && m.reason === 'vehicle') { this.car.x = m.pose[0]; this.car.z = m.pose[2]; this.car.v = 0; return; } this.place(m.pose, m.reason !== 'movement'); });
    live.on('seat', (m) => { if (m.veh) { this.seat = { id: m.veh, drive: m.drive }; this.sitting = null; const r = this.others.rides.get(m.veh); this.car = { x: r?.x ?? this.pos.x, z: r?.z ?? this.pos.z, yaw: r?.yaw ?? this.yaw, v: 0, steer: 0, braking: false, bump: 0 }; this.carReady = !!r; this.camYaw = this.car.yaw; play('door'); if (ui.isOpen) ui.force(); } else { this.seat = null; engine(null); hud.speed = null; this.vr.leaveSeat(); } });
    live.on('emote', (m) => { if (m.id === store.me?.id) { this.me.play(m.e); if (this.first) say(`[you ${m.e}]`); } else this.others.people.get(m.id)?.avatar.play(m.e); });
    live.on('greeted', (m) => { const n = NPCS.find((q) => q.id === m.npc)!; hud.dialog = { who: n.name, line: m.line, until: Date.now() + 7000 }; play('message', false); });
    live.on('toast', (m) => { if (!settings.notifyMissions && /mission/i.test(m.title)) return; if (/level/i.test(m.title)) play('level'); ui.toast(m.kind, m.title, m.text); }); live.on('denied', (m) => ui.toast('warn', m.message)); live.on('kicked', (m) => { this.reset(m.message); });
    live.on('chat', (m) => { if (m.from && m.from !== store.me?.id) { if (m.ch !== 'public' && settings.notifySocial) { play('message'); ui.toast('info', `Message from ${m.name}`, m.text); } if (settings.captions && m.ch === 'public') say(`${m.name}: ${m.text}`, 5000); } });
    live.on('course', (m) => { if (m.course) { if (m.course.next > 0 && m.course.next !== this.wasCourse) play('gate'); if (this.wasCourse === -1) play('start'); this.wasCourse = m.course.next; } else { this.wasCourse = -1; if (m.result) ui.toast(m.result.finished ? 'good' : 'info', m.result.finished ? `Finished in ${(m.result.ms / 1000).toFixed(1)} s${m.result.best ? ', your best yet' : ''}` : 'Course ended', m.result.finished ? (m.result.reward ? `+${m.result.reward} VC` : 'Rewards refresh every five minutes.') : 'You can try again whenever you like.'); } });
    addEventListener('vv-quit', (e) => { const k = (e as CustomEvent).detail; if (k === 'cab') ui.root('cab'); else void ui.run('quit', () => net.post(k === 'job' ? '/jobs/quit' : '/courses/quit')); });
  }
  private carReady = false;

  // ------------------------------------------------------------------ places
  /** Looks for moments left around here every minute, and sooner when the server says there is something new. */
  private async moments(now: number): Promise<void> {
    const out = this.space.city ? this.zone.startsWith('city') : !!this.space.geo; if (!out) return; const zone = this.zone;
    if (now > this.pinsAt) { this.pinsAt = now + 60000; try { const l = await pinsHere(); if (this.zone === zone) this.pins.set(l, this.pos, (x, z) => (this.space.city ? groundY(x, z) : 0)); } catch { /* next time */ } }
    if (this.space.city && now > this.topAt) { this.topAt = now + 300000; this.bigScreen.theme = themeOf(dayOf(live.now())); try { await this.bigScreen.set(await topMoments()); } catch { /* next time */ } }
  }
  private photo(kind: 'selfie' | 'view'): HTMLCanvasElement {
    const cam = new THREE.PerspectiveCamera(kind === 'selfie' ? 58 : 62, 4 / 3, 0.08, this.stage.camera.far), g = this.me.group, was = { on: g.visible, p: g.position.clone(), y: g.rotation.y }, hide = [this.trail, this.gate, this.gate2, this.mark, this.ghost, this.spot, this.vr.rig].filter((m) => m.visible), vr = this.vr.active;
    if (kind === 'selfie') { // from arm's length, a little to the side and above the eyes, and never from inside a wall
      const f = fwd(this.yaw), side = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)), free = !this.seat && !this.sitting; if (free) { g.position.copy(this.pos); g.rotation.y = this.yaw; } g.visible = true; if (vr || this.first) this.me.update(0.016, { speed: 0, sit: !free }); const head = g.position.clone().add(new THREE.Vector3(0, this.me.headHeight * (free ? 1 : 0.76), 0)), way = f.clone().multiplyScalar(0.98).addScaledVector(side, 0.34).add(new THREE.Vector3(0, 0.12, 0)), far = way.length(), d = this.seat ? far : clearance(this.space, head, way.normalize(), far);
      cam.position.copy(head).addScaledVector(way, Math.max(0.55, d)); cam.lookAt(head.clone().addScaledVector(side, 0.16).add(new THREE.Vector3(0, -0.14, 0)));
    } else { const c = vr ? this.stage.renderer.xr.getCamera() : this.stage.camera; c.matrixWorld.decompose(cam.position, cam.quaternion, new THREE.Vector3()); }
    hide.forEach((m) => { m.visible = false; }); try { return snapshot(this.stage.renderer, this.stage.scene, cam); } finally { hide.forEach((m) => { m.visible = true; }); g.visible = was.on; g.position.copy(was.p); g.rotation.y = was.y; }
  }
  private leaveRoom(): void { this.pins.clear(); this.pinsAt = 0; this.room?.dispose(); this.room = null; this.real?.dispose(); this.real = null; api.geo = null; api.pin = null; this.arriving = false; this.others.road = -0.12; editor.clear(); }
  private async go(zone: string, pose: Pose): Promise<void> {
    const city = zone.startsWith('city') || zone.startsWith('race:'); this.others.clear(); this.leaveRoom(); this.zone = api.zone = zone; this.seat = null; this.sitting = null; this.held = false; this.charge = null; this.hot = null; this.outdoors.visible = city; this.stage.setOutdoors(city || isWorldZone(zone)); if (isWorldZone(zone)) return this.arrive(zone, pose);
    const open = zone.startsWith('city'); if (this.traffic) this.traffic.group.visible = this.walkers.group.visible = open;
    if (city) { this.space = { city: true, solids: [...CITY_SOLIDS, ...this.plotSolids()], w: 0, d: 0, h: 0, cars: [] }; this.hots = []; }
    else {
      const id = zone.slice(zone.indexOf(':') + 1);
      if (zone.startsWith('in:')) { const car = store.vehicles?.find((v) => v.owned); this.room = buildInterior(id, this.mats, { car: car ? { item: car.itemId, custom: car.custom } : null }); }
      else { let p = store.properties?.find((q) => q.id === id); if (!p) { await load('properties', true); p = store.properties?.find((q) => q.id === id); } if (!p) { try { p = await net.get(`/properties/${id}`); } catch { /* fall back to a plain room */ } } if (this.zone !== zone) return; const shell = (p?.shell ?? 'studio') as HomeShell; this.room = buildHome(shell, this.mats, { mine: !!p?.mine, business: p?.business ?? null, id }); void editor.load(id, shell); }
      this.stage.scene.add(this.room.group); this.space = { city: false, solids: this.room.solids, w: this.room.w, d: this.room.d, h: this.room.h, cars: [] }; this.hots = this.room.hots;
    }
    this.place(pose, true); ambience(zone === 'in:arena' ? 'arena' : city ? 'city' : 'inside'); this.camPitch = -0.14;
  }
  /** Loads a real place, then lets the player walk. The ground under them waits for the map, so they never fall into an empty world. */
  private async arrive(zone: string, pose: Pose): Promise<void> {
    const o = zoneOrigin(zone)!; this.arriving = true; this.others.road = 0; this.hots = []; this.space = { city: false, solids: [], w: AREA * 2, d: AREA * 2, h: 99, cars: [] }; this.place(pose, true); this.camPitch = -0.05; say('Building the streets around you…', 20000);
    try {
      const geo = new Geo(o, await Promise.all(areaTiles(o).map(async (id) => ({ id, data: await net.bytes(`/world/tiles/${id.z}/${id.x}/${id.y}`) })))); if (this.zone !== zone) return;
      WorldScene.mats = this.mats; this.real = new WorldScene(geo, this.mats, this.stage.quality !== 'low'); this.stage.scene.add(this.real.group); this.real.update(this.pos, this.stage.camera.far, 0, true); this.space.geo = geo; api.geo = geo; this.arriving = false; ambience('city');
      const at = geo.district(pose[0], pose[2]); say(at ? `Welcome to ${at}` : 'You have arrived', 3000); ui.redraw();
    } catch { if (this.zone !== zone) return; ui.toast('warn', 'This place could not be loaded', 'You are back in Beacon City. Please try again in a moment.'); live.send({ t: 'leave' }); }
  }
  private place(p: Pose, face: boolean): void { this.pos.set(p[0], Math.max(p[1], 0), p[2]); this.vy = 0; if (face) { this.yaw = p[3]; this.camYaw = p[3]; } if (this.vr.active) this.vr.put(this.pos, face ? p[3] : undefined); }
  private plotSolids(): Solid[] { return (store.properties ?? []).filter((p) => p.type === 'land_plot' && p.building?.blueprint).map((p) => { const s = PROPERTY_SEEDS.find((q) => q.id === p.id)!, b = plotBuilding(s, p.building.blueprint, p.building.rot)!; return box(b.x, b.z, b.w, b.d, b.h); }); }
  private syncPlots(): void { const l = store.properties ?? []; this.city.setPlots(l.filter((p) => p.type === 'land_plot').map((p) => ({ id: p.id, building: p.building?.blueprint ? p.building : null, status: p.status === 'available' ? 'available' : 'owned' }))); this.city.setBusinesses(l.filter((p) => p.business && p.building?.id).map((p) => { const b = BUILDING.get(p.building.id)!; return { id: p.id, x: b.x, z: b.z + b.d / 2, name: p.business.name, color: p.business.color, open: p.business.open }; })); if (this.space.city) this.space.solids = [...CITY_SOLIDS, ...this.plotSolids()]; }
  /** Everything usable on the street. */
  private cityHots(): void {
    const h: Hot[] = [], add = (x: number, z: number, r: number, label: string, act: Act, y = 1.3) => h.push({ x, y, z, r, label, act });
    for (const i of Object.values(INTERIORS)) { const d = doorOf(BUILDING.get(i.building)!, 0.4); add(d.x, d.z, 3, `Enter ${i.name}`, { t: 'enter', zone: `in:${i.id}` }); }
    const props = store.properties ?? []; for (const b of BUILDINGS) { const l = props.filter((p) => p.building?.id === b.id); if (!l.length) continue; const d = doorOf(b, 0.4), mine = l.filter((p) => p.mine); if (mine.length === 1 && (l.length === 1 || mine[0].starter)) add(d.x, d.z, 3, mine[0].starter ? 'Go home' : `Enter ${mine[0].name}`, { t: 'enter', zone: `home:${mine[0].id}` }); else if (l.length === 1) add(d.x, d.z, 3, l[0].business?.open ? `Enter ${l[0].business.name}` : `View ${l[0].name}`, l[0].business?.open ? { t: 'enter', zone: `home:${l[0].id}` } : { t: 'screen', id: 'property', arg: l[0].id }); else add(d.x, d.z, 3, `${b.name} residents and listings`, { t: 'screen', id: 'estate', arg: b.id }); }
    for (const s of PROPERTY_SEEDS.filter((p) => p.type === 'land_plot')) { const p = props.find((q) => q.id === s.id), b = p?.building?.blueprint ? plotBuilding(s, p.building.blueprint, p.building.rot) : null; if (b) { const d = doorOf(b, 0.4); add(d.x, d.z, 3, p.mine || p.business?.open ? `Enter ${p.name}` : `View ${p.name}`, p.mine || p.business?.open ? { t: 'enter', zone: `home:${s.id}` } : { t: 'screen', id: 'property', arg: s.id }); } else { const z = s.face === 'n' ? -1 : 1; add(s.x, s.z + z * 6.5, 4.5, p?.mine ? `Build on ${s.name}` : `View ${s.name}`, { t: 'screen', id: p?.mine ? 'build' : 'property', arg: s.id }); } }
    for (const n of NPCS.filter((q) => q.zone === 'city')) add(n.x, n.z, 3, `Talk to ${n.name}`, { t: 'greet', npc: n.id }); for (const j of JOBS.filter((q) => q.zone === 'city')) add(j.x, j.z, 2.6, `Work here: ${j.name}`, { t: 'job', id: j.id });
    add(167, 20, 4, 'Driving school and races', { t: 'screen', id: 'course' }); const k = COURSES.find((c) => c.kind === 'foot')!; add(k.start.x, k.start.z, 2.8, `Start ${k.name}`, { t: 'course', id: k.id }); add(HOOP.x, HOOP.throwZ - 1, 4, 'Hold to shoot a hoop', { t: 'hoop' }); for (const p of PARKING) add(p.x, p.z, 4.5, `${p.name}: your cars`, { t: 'screen', id: 'garage' });
    for (const b of BENCHES) add(b.x, b.z, 1.6, 'Sit down', { t: 'sit', x: b.x, z: b.z, yaw: b.yaw + Math.PI, y: 0 }, 0.9); add(BIG_SCREEN.x + Math.sin(BIG_SCREEN.yaw) * 2, BIG_SCREEN.z + Math.cos(BIG_SCREEN.yaw) * 2, 3.5, 'Moments on the big screen', { t: 'screen', id: 'moments' }); add(0, 21.5, 2.4, 'See what is on', { t: 'screen', id: 'events' }); this.citySpots = h;
  }
  /** Furniture becomes solid and sittable once it is placed. */
  private homeSpots(): void {
    if (!this.room || !this.zone.startsWith('home:')) return; const extra: Solid[] = [], spots: Hot[] = [];
    for (const i of editor.items) { const m = furnitureMeta(i.item); if (!m || m.layer !== 'solid') continue; const s = i.r % 2; extra.push(box(i.x, i.z, s ? m.d : m.w, s ? m.w : m.d, m.h)); if (i.item in SEATS) { const a = (i.r * Math.PI) / 2; spots.push({ x: i.x, y: 0.9, z: i.z, r: 1.6, label: 'Sit down', act: { t: 'sit', x: i.x, z: i.z, yaw: a + Math.PI, y: 0 } }); } }
    this.space.solids = [...this.room.solids, ...extra]; this.hots = [...this.room.hots, ...spots];
  }

  // ------------------------------------------------------------------ actions
  private async setWaypoint(w: Waypoint | null): Promise<void> { const q = w && { x: Math.round(w.x * 10) / 10, z: Math.round(w.z * 10) / 10, name: w.name.slice(0, 40) }; await net.put('/me/waypoint', { waypoint: q }); api.waypoint = q; if (store.me) store.me.waypoint = q; this.trailAt = 0; ui.redraw(); }
  private async enterVr(): Promise<void> { try { document.exitPointerLock?.(); startAudio(); if (ui.isOpen) ui.force(); await this.vr.enter(this.pos, this.camYaw); api.inVr = true; } catch (e) { ui.toast('warn', 'VR could not start', e instanceof Error ? e.message : undefined); } }
  act(a: Act): void {
    switch (a.t) {
      case 'enter': live.send({ t: 'enter', zone: a.zone }); break; case 'leave': live.send({ t: 'leave' }); break; case 'screen': if (a.id === 'shop') ui.forget('shopa'); ui.root(a.id, a.arg ?? ''); break; case 'greet': live.send({ t: 'greet', npc: a.npc }); break; case 'job': ui.root('job', a.id); break;
      case 'station': void ui.run('station', async () => { await net.post('/jobs/act', { station: a.id }); play('good', false); }); break; case 'deliver': void ui.run('deliver', async () => { await net.post('/jobs/act', { station: 'deliver' }); play('good', false); }); break;
      case 'onward': { const o = zoneOrigin(this.zone); if (o) { const q = toGlobe(o, this.pos.x, this.pos.z); live.send({ t: 'world', lat: q.lat, lon: q.lon }); } break; }
      case 'course': void ui.run('course', () => net.post(`/courses/${a.id}/start`)); break; case 'car': live.send({ t: 'veh.enter', id: a.id }); break; case 'emote': live.send({ t: 'emote', e: a.e as Emote }); this.sitting = null; break;
      case 'sit': { const off = fwd(a.yaw).multiplyScalar(0.12); this.pos.set(a.x + off.x, a.y, a.z + off.z); this.yaw = this.camYaw = a.yaw; this.sitting = { yaw: a.yaw, until: 0 }; if (this.vr.active) this.vr.put(this.pos, a.yaw); break; } case 'hoop': break;
    }
  }
  private use(): void { if (this.seat) { live.send({ t: 'veh.exit' }); return; } if (this.sitting) { this.stand(); return; } if (this.hot && this.hot.act.t !== 'hoop') this.act(this.hot.act); }
  private stand(): void { if (!this.sitting) return; this.pos.add(fwd(this.sitting.yaw).multiplyScalar(0.75)); this.sitting = null; pushOut(this.space, this.pos); if (this.vr.active) this.vr.put(this.pos); }
  private async throwBall(from: THREE.Vector3, v: THREE.Vector3): Promise<void> {
    const f: V3 = [from.x, Math.min(2.7, from.y), from.z], w: V3 = [v.x, v.y, v.z], sim = simulateThrow(f, w), m = new THREE.Mesh(this.ballGeo, this.ballMat); m.castShadow = true; this.stage.scene.add(m); this.balls.push({ m, path: sim.path, t: 0, scored: sim.scored, rang: false });
    try { const r = await net.post('/hoop/throw', { from: f, velocity: w }); if (r.scored) setTimeout(() => { if (r.reward) play('coin', false); ui.toast('good', 'Scored!', r.reward ? `+${r.reward} VC` : 'Daily hoop rewards are used up, but it still counts.'); }, sim.time * 500); } catch (e) { ui.toast('warn', (e as Error).message); }
  }
  private aimThrow(): void { const c = this.charge; this.charge = null; hud.power = null; if (c === null) return; const a = new THREE.Vector3(this.pos.x, this.pos.y + 1.95, this.pos.z).add(fwd(this.camYaw).multiplyScalar(0.3)), v = new THREE.Vector3(...idealThrow([a.x, a.y, a.z])), to = Math.atan2(-v.x, -v.z), off = wrap(this.camYaw - to); v.multiplyScalar(0.72 + c * 0.4); v.applyAxisAngle(UP, THREE.MathUtils.clamp(off, -0.6, 0.6) * (Math.abs(off) < 0.035 ? 0 : 1)); void this.throwBall(a, v.clampLength(0, 13.5)); }

  // ------------------------------------------------------------------ input
  private down(a: Action): boolean { return this.keys.has(settings.keys[a]); }
  private input(): void {
    const c = this.stage.renderer.domElement, typing = () => { const a = document.activeElement; return a instanceof HTMLInputElement && !['checkbox', 'range'].includes(a.type); };
    addEventListener('keydown', (e) => {
      if (!this.started || typing()) return; const k = settings.keys, hit = (a: Action) => k[a] === e.code; if (Object.values(k).includes(e.code) && !(ui.isOpen && ['Space', 'Enter', 'Tab'].includes(e.code))) e.preventDefault(); if (e.repeat) return;
      if (e.code === 'Escape') { if (editor.active) { if (editor.held) editor.drop(); } else if (ui.isOpen) ui.close(); else ui.only('pause'); return; }
      if (editor.active) { if (hit('rotate')) editor.rotate(); if (e.ctrlKey && e.code === 'KeyZ') { e.preventDefault(); editor.undo(); } if (e.ctrlKey && e.code === 'KeyY') { e.preventDefault(); editor.redo(); } if (e.code === 'Delete') editor.remove(); if (e.code.startsWith('Arrow') && editor.held) { e.preventDefault(); editor.nudge(e.code === 'ArrowLeft' ? -1 : e.code === 'ArrowRight' ? 1 : 0, e.code === 'ArrowUp' ? -1 : e.code === 'ArrowDown' ? 1 : 0); } this.keys.add(e.code); return; }
      const toggle = (id: string) => (ui.top?.id === id ? ui.close() : ui.root(id)); if (ui.isOpen && ui.current()?.fixed) return;
      if (hit('phone') && !ui.isOpen) { ui.root('phone'); return; } if (hit('phone') && ui.top?.id === 'phone') { e.preventDefault(); ui.close(); return; } if (hit('map')) return toggle('map'); if (hit('missions')) return toggle('missions'); if (e.code === 'Backspace' && ui.isOpen) { ui.back(); return; } if (ui.isOpen) return;
      this.keys.add(e.code); if (hit('interact')) this.press(); if (hit('jump')) this.jump(); if (hit('camera')) this.first = !this.first; if (hit('emote')) ui.root('emotes'); if (hit('chat')) dispatchEvent(new Event('vv-chat')); if (hit('stuck')) live.send({ t: 'respawn' });
    });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); if (e.code === settings.keys.interact) this.aimThrow(); }); addEventListener('blur', () => { this.keys.clear(); this.charge = null; hud.power = null; });
    c.addEventListener('pointerdown', () => { startAudio(); if (!this.started) return; (document.activeElement as HTMLElement | null)?.blur(); this.dragging = true; this.moved = 0; if (editor.active) return; if (ui.isOpen) { ui.close(); return; } if (document.pointerLockElement === c) { if (this.hot?.act.t === 'hoop') this.press(); } else { try { (c.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {}); } catch { /* dragging still works */ } } });
    addEventListener('pointerup', (e) => { const click = this.dragging && this.moved < 6; this.dragging = false; if (this.charge !== null) this.aimThrow(); if (editor.active && click && e.target === c) editor.press(this.mouseRay()); });
    addEventListener('pointermove', (e) => { this.mouse.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2); const look = document.pointerLockElement === c || this.dragging; if (this.dragging) this.moved += Math.abs(e.movementX) + Math.abs(e.movementY); if (look && !(editor.active && editor.held && !this.dragging)) { this.turnCam(-e.movementX * 0.0024, -e.movementY * 0.0024); } if (editor.active && editor.held && e.target === c) editor.aim(this.mouseRay()); });
    c.addEventListener('contextmenu', (e) => e.preventDefault()); addEventListener('resize', () => this.stage.resize()); ui.onDraw(() => { if (ui.isOpen) { document.exitPointerLock?.(); this.keys.clear(); } });
  }
  private mouseRay(): THREE.Ray { const r = new THREE.Raycaster(); r.setFromCamera(this.mouse, this.stage.camera); return r.ray; }
  private turnCam(x: number, y: number): void { const s = settings.sensitivity; this.camYaw = wrap(this.camYaw + x * s); this.camPitch = THREE.MathUtils.clamp(this.camPitch + y * s * (settings.invertY ? -1 : 1), -1.25, this.first ? 1.25 : 0.55); this.lastLook = performance.now(); }
  private press(): void { if (this.hot?.act.t === 'hoop' && !this.seat) { this.charge = 0; return; } this.use(); }
  private jump(): void { if (this.sitting) { this.stand(); return; } if (this.grounded && !this.seat && !editor.active) { this.vy = 5.7; this.grounded = false; play('jump', false); } }
  private gamepad(dt: number): void {
    const g = [...(navigator.getGamepads?.() ?? [])].find((q) => q?.connected && q.mapping === 'standard'), z = (v: number) => (Math.abs(v) < 0.16 ? 0 : v); this.pad.x = this.pad.y = this.pad.gas = this.pad.brake = 0; if (!g || this.vr.active) return;
    const on = (i: number) => { const d = g.buttons[i]?.pressed ?? false, w = this.pad.was[i] ?? false; this.pad.was[i] = d; return d !== w ? (d ? 1 : -1) : 0; }, e = [0, 1, 2, 3, 8, 9].map(on);
    if (e[3] > 0) { if (ui.isOpen) ui.close(); else ui.root('phone'); } if (e[5] > 0) { if (ui.isOpen) ui.close(); else ui.only('pause'); } if (e[4] > 0 && !ui.isOpen) ui.root('map');
    if (ui.isOpen) { const f = [...document.querySelectorAll<HTMLElement>('.panel button:not(:disabled), .panel input')], i = f.indexOf(document.activeElement as HTMLElement), nx = on(13) > 0 || on(15) > 0 ? 1 : on(12) > 0 || on(14) > 0 ? -1 : 0; if (nx) { const t = f[(i + nx + f.length) % f.length]; t?.focus(); t?.scrollIntoView({ block: 'nearest' }); } if (e[0] > 0 && i >= 0) f[i].click(); if (e[1] > 0) ui.back(); return; }
    this.pad.x = z(g.axes[0]); this.pad.y = z(g.axes[1]); this.pad.gas = g.buttons[7]?.value ?? 0; this.pad.brake = g.buttons[6]?.value ?? 0; const lx = z(g.axes[2]), ly = z(g.axes[3]); if (lx || ly) this.turnCam(-lx * dt * 2.6, -ly * dt * 1.9); if (e[0] > 0) this.press(); if (e[0] < 0) this.aimThrow(); if (e[2] > 0) this.jump();
  }

  // ------------------------------------------------------------------ frame
  update(dt: number, t: number): void {
    const f = this.frames; f.n++; f.t += dt; if (f.t >= 1) { f.fps = f.n / f.t; f.n = f.t = 0; } const now = live.now(), cam = this.stage.camera; musicTick(moodIsParty() || (this.zone.startsWith('city') && !!eventNow(now) && Math.hypot(this.pos.x, this.pos.z - 17) < 30));
    if (this.bootCam) { if (this.city) { this.bigScreen.theme = themeOf(dayOf(now)); this.bigScreen.update(t); } const a = settings.reduceMotion ? 0.6 : t * 0.03 + 0.6; this.outdoors.visible = true; cam.position.set(Math.sin(a) * 34, 15, Math.cos(a) * 34 + 2); cam.lookAt(0, 6, 0); this.stage.follow(new THREE.Vector3()); this.traffic?.update(dt, now, []); this.walkers?.update(dt, new THREE.Vector3(0, 0, 0)); this.city?.update(now, t, cam.position); this.locals.forEach((l) => l.a.update(dt, { speed: 0 })); return; }
    if (!this.zone) return; const before = this.pos.clone(); this.gamepad(dt);
    this.space.cars = this.space.geo || this.zone.startsWith('city') || this.zone.startsWith('race') ? [...[...this.others.rides.values()].filter((r) => r.id !== this.seat?.id).map((r) => ({ x: r.x, z: r.z, yaw: r.yaw, L: r.car.spec.L, W: r.car.spec.W })), ...(this.zone.startsWith('city') ? this.traffic.cars.map((c) => ({ x: c.x, z: c.z, yaw: c.yaw, L: 4.4, W: 1.8 })) : [])] : [];
    if (this.arriving) { this.camera(dt); this.hudView?.update(); this.me.group.visible = false; return; }
    this.others.update(dt, now, this.seat?.drive ? this.seat.id : null, this.pos); const n = Math.max(1, Math.ceil(dt / 0.034)); // slow frames are split so nobody moves through a wall or falls behind
    if (this.vr.active) this.vr.align(); if (this.vr.active && !this.seat) this.walkVr(dt); else for (let i = 0; i < n; i++) if (this.seat) this.ride(dt / n, now); else this.walk(dt / n);
    const v = Math.hypot(this.pos.x - before.x, this.pos.z - before.z) / Math.max(dt, 0.001); this.speed += (Math.min(v, 8) - this.speed) * Math.min(1, dt * 12); if (this.speed > 1 && this.grounded && !this.seat && !this.vr.active && (this.stepT -= dt * this.speed) < 0) { this.stepT = 1.5; play('step', false); }
    this.findHot(); const carry = store.job?.job === 'courier' && !this.seat; this.parcel.visible = carry; const showMe = !this.vr.active && !(this.first && !this.seat) && !(this.first && this.seat); this.me.group.visible = showMe;
    if (showMe) { this.me.update(dt, { speed: this.seat || this.speed < 0.15 ? 0 : this.speed, air: !this.grounded, sit: !!this.sitting || !!this.seat, carry }); if (!this.seat) { this.me.group.position.copy(this.pos); this.me.group.rotation.y = this.yaw; } }
    this.room?.update(dt, t); this.real?.update(this.pos, this.stage.camera.far, t); this.camera(dt); this.stage.follow(this.pos); void this.moments(performance.now()); if (this.pins.count) this.pins.update(t, this.pos, this.stage.camera.getWorldPosition(new THREE.Vector3()), settings.reduceMotion); if (this.space.city) this.bigScreen.update(t);
    if (this.space.city) { this.city.update(now, t, this.pos); this.city.banner.visible = !!eventNow(now); if (this.zone.startsWith('city')) { const o = [{ x: this.pos.x, z: this.pos.z }, ...[...this.others.people.values()].map((p) => p.avatar.group.position), ...[...this.others.rides.values()]]; this.traffic.update(dt, now, o); this.walkers.update(dt, this.pos); } this.locals.forEach((l) => { l.a.group.visible = l.a.group.position.distanceTo(this.pos) < 70; if (l.a.group.visible) l.a.update(dt, { speed: 0 }); }); }
    this.markers(t); this.flyBalls(dt); if (this.charge !== null) { this.charge = Math.min(1, this.charge + dt * 0.75); hud.power = this.charge; }
    this.vr.active && this.vr.update(dt, this.hot ? { text: this.hot.act.t === 'hoop' ? 'Hold the trigger, swing and let go' : this.hot.label, at: new THREE.Vector3(this.hot.x, this.hot.y, this.hot.z) } : null);
    if (this.hudView) { hud.prompt = this.seat ? '' : this.sitting ? 'Stand up' : this.hot?.label ?? ''; hud.promptKey = keyLabel('interact'); this.hudView.update(); }
    if (performance.now() - this.sent > 100) this.report(); if (settings.breakMinutes && Date.now() > this.breakAt) { this.breakAt = Date.now() + settings.breakMinutes * 60000; ui.toast('info', 'Time for a short break?', 'Nothing in the city will run out while you rest.'); }
    if (performance.now() - f.sent > 300000) { f.sent = performance.now(); if (f.fps) void net.post('/client-events', { kind: 'perf', message: 'sample', fps: Math.round(f.fps), quality: settings.quality, vr: this.vr.active }).catch(() => {}); }
  }
  private walk(dt: number): void {
    const busy = ui.isOpen && !editor.active, x = busy ? 0 : (this.down('right') ? 1 : 0) - (this.down('left') ? 1 : 0) + this.pad.x, y = busy ? 0 : (this.down('forward') ? 1 : 0) - (this.down('back') ? 1 : 0) - this.pad.y, l = Math.min(1, Math.hypot(x, y)); if (!busy) { const k = (a: string) => (this.keys.has(a) ? 1 : 0); if (!editor.active) this.turnCam((k('ArrowLeft') - k('ArrowRight')) * dt * 2, (k('ArrowUp') - k('ArrowDown')) * dt * 1.4); }
    if (this.sitting) { if (l > 0.3) this.stand(); else return; }
    if (l > 0.05) { const run = this.down('run') || (this.pad.x || this.pad.y ? l > 0.92 : false), d = fwd(this.camYaw).multiplyScalar(y).add(new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw)).multiplyScalar(x)).normalize(); this.pos.addScaledVector(d, (run ? RUN : WALK) * l * dt); const want = Math.atan2(-d.x, -d.z); this.yaw = wrap(this.yaw + wrap(want - this.yaw) * Math.min(1, dt * 12)); } else if (this.first) this.yaw = this.camYaw;
    pushOut(this.space, this.pos); const g = floorAt(this.space, this.pos.x, this.pos.y, this.pos.z); if (this.grounded && this.pos.y - g < 0.38 && this.vy <= 0) { this.pos.y += (g - this.pos.y) * Math.min(1, dt * 18); } else { this.vy -= 14 * dt; this.pos.y += this.vy * dt; this.grounded = false; if (this.pos.y <= g && this.vy <= 0) { this.pos.y = g; this.vy = 0; this.grounded = true; } } if (this.grounded && this.pos.y - g > 0.38) this.grounded = false;
  }
  private walkVr(dt: number): void { void dt; const p = this.vr.feet(), q = p.clone(); pushOut(this.space, q); this.pos.set(q.x, floorAt(this.space, q.x, p.y, q.z), q.z); this.yaw = this.vr.yaw; this.grounded = true; if (this.sitting && Math.hypot(p.x - q.x, p.z - q.z) > 0.6) this.sitting = null; }
  /** First surface a teleport arc meets, if a person could stand there. */
  private landing(a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3 | null {
    for (const s of this.space.solids) if (b.x > s.minX && b.x < s.maxX && b.z > s.minZ && b.z < s.maxZ && b.y < s.top) return a.y >= s.top && s.top < 8 && s.maxX - s.minX > 1 ? new THREE.Vector3(THREE.MathUtils.clamp(b.x, s.minX + 0.3, s.maxX - 0.3), s.top, THREE.MathUtils.clamp(b.z, s.minZ + 0.3, s.maxZ - 0.3)) : null;
    if (this.space.geo) { if (b.y > 0) return null; const [x, z] = this.space.geo.push(b.x, b.z, 0.35); return Math.hypot(x - b.x, z - b.z) < 0.5 && this.space.geo.open(x, z) && !this.space.geo.inWater(x, z) ? new THREE.Vector3(x, 0, z) : null; }
    const g = this.space.city ? groundY(b.x, b.z) : 0; if (b.y > g) return null; const p = new THREE.Vector3(b.x, g, b.z), q = p.clone(); pushOut(this.space, q); return Math.hypot(q.x - p.x, q.z - p.z) < 0.5 ? q : null;
  }
  private ride(dt: number, now: number): void {
    void now; const r = this.others.rides.get(this.seat!.id); if (!r) return; if (!this.carReady) { this.carReady = true; this.car.x = r.x; this.car.z = r.z; this.car.yaw = this.camYaw = r.yaw; }
    if (this.seat!.drive) {
      const m = (item(r.info.item)?.meta ?? { topSpeed: 30, accel: 7, handling: 1 }) as VehicleMeta, stop = (store.course && live.now() < store.course.startedAt) || ui.isOpen, D = this.vr.active ? this.vr.drive : { gas: (this.down('forward') ? 1 : 0) - (this.down('back') ? 1 : 0) + this.pad.gas - this.pad.brake, steer: (this.down('right') ? 1 : 0) - (this.down('left') ? 1 : 0) + this.pad.x, handbrake: this.down('jump') }, i = stop ? { gas: 0, steer: 0, handbrake: true } : { gas: THREE.MathUtils.clamp(D.gas, -1, 1), steer: THREE.MathUtils.clamp(D.steer, -1, 1), handbrake: D.handbrake };
      const b = this.car.bump; drive(this.car, { ...m, L: r.car.spec.L, W: r.car.spec.W }, i, dt, this.space); if (this.car.bump > b + 0.2) play('bounce', false); r.x = this.car.x; r.z = this.car.z; r.yaw = this.car.yaw; r.speed = this.car.v; r.car.group.position.set(r.x, this.others.road, r.z); r.car.group.rotation.y = r.yaw; r.car.update(dt, this.car.v, this.car.steer, this.car.braking); engine(this.car.v, Math.abs(i.gas)); hud.speed = this.car.v;
    } else { hud.speed = r.speed; engine(r.speed, 0.3); }
    this.pos.set(r.x, 0, r.z); this.yaw = r.yaw; const e = r.car.eye, side = this.seat!.drive ? 1 : -1, g = this.me.group, eye = new THREE.Vector3(e.x * side, e.y, e.z).applyAxisAngle(UP, r.yaw).add(r.car.group.position); g.position.set(e.x * side, e.y - 1.1, e.z + 0.05).applyAxisAngle(UP, r.yaw).add(r.car.group.position); g.rotation.y = r.yaw; if (this.vr.active) this.vr.ride(eye, r.yaw);
    if (!this.vr.active && performance.now() - this.lastLook > 1400 && Math.abs(r.speed) > 1) this.camYaw = wrap(this.camYaw + wrap(r.yaw - this.camYaw) * Math.min(1, dt * 2.5)); void this.exitAt;
  }
  private findHot(): void {
    let best: Hot | null = null, score = Infinity; if (!this.seat && !editor.active) { const look = fwd(this.vr.active ? this.vr.yaw : this.camYaw), job = store.job, l = this.space.city ? (this.zone.startsWith('city') ? [...this.citySpots, ...this.carHots(), ...this.pins.hots] : []) : this.space.geo ? [...this.carHots(), ...this.onward(), ...this.pins.hots] : this.hots;
      const all = job?.job === 'courier' && job.target ? [...l, { x: job.target.x, y: 1.2, z: job.target.z, r: 4, label: 'Deliver the parcel', act: { t: 'deliver' } } as Hot] : l;
      for (const h of all) { if (h.job ? job?.job !== h.job : job && h.act.t === 'job') continue; const dx = h.x - this.pos.x, dz = h.z - this.pos.z, d = Math.hypot(dx, dz); if (d > h.r || Math.abs(this.pos.y - Math.max(0, h.y - 1.3)) > 1.6) continue; const facing = d < 0.3 ? 1 : (dx * look.x + dz * look.z) / d, s = d * (1.7 - facing) - (h.job ? 1.5 : 0) - (h.act.t === 'deliver' ? 3 : h.act.t === 'car' ? 2 : 0); if (s < score) { score = s; best = h; } } }
    this.hot = best; const s = this.spot; s.visible = !!best && !ui.isOpen && !this.sitting; if (best && s.visible) { s.position.set(best.x, best.y, best.z); const eye = this.stage.camera.getWorldPosition(new THREE.Vector3()); s.lookAt(eye); const d = eye.distanceTo(s.position); s.scale.setScalar(Math.min(1, d / 5)); if (Math.hypot(best.x - this.pos.x, best.z - this.pos.z) < 0.9 || d < 1.6) s.visible = false; }
  }
  /** At the edge of an area the walk goes on into the next one. */
  private onward(): Hot[] { const p = this.pos, e = AREA - 30; if (Math.abs(p.x) < e && Math.abs(p.z) < e) return []; const d = Math.abs(p.x) > Math.abs(p.z) ? [Math.sign(p.x), 0] : [0, Math.sign(p.z)]; return [{ x: p.x + d[0], y: 1.3, z: p.z + d[1], r: 3, label: 'Walk on into the next area', act: { t: 'onward' } }]; }
  private carHots(): Hot[] {
    const out: Hot[] = []; for (const r of this.others.rides.values()) { const near = Math.hypot(r.x - this.pos.x, r.z - this.pos.z); if (near > 4.5 || r.driver) continue; const cab = store.cab?.vehicle === r.id; if (r.info.kind === 'cab' ? cab && store.cab!.status === 'waiting' : store.vehicles?.some((v) => v.id === r.id) || store.job?.vehicle === r.id) out.push({ x: r.x, y: 1.1, z: r.z, r: 4.3, label: cab ? 'Get in the cab' : `Drive ${r.info.label}`, act: { t: 'car', id: r.id } }); } return out;
  }
  private shift = 0; private look = new THREE.Vector3(); private camDist = 4;
  private camera(dt: number): void {
    if (this.vr.active) return; const c = this.stage.camera; { const on = editor.active && innerWidth > 760, w = on ? (document.querySelector('.panel')?.clientWidth ?? 0) / 2 : 0; if (w !== this.shift) { this.shift = w; if (w) c.setViewOffset(innerWidth, innerHeight, w, 0, innerWidth, innerHeight); else c.clearViewOffset(); } } // keeps the room clear of the decorating panel
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(this.camPitch, this.camYaw, 0, 'YXZ')), r: Ride | undefined = this.seat ? this.others.rides.get(this.seat.id) : undefined;
    if (this.first && !editor.active) { if (r) { const e = r.car.eye, s = this.seat!.drive ? 1 : -1; c.position.set(e.x * s, e.y, e.z).applyAxisAngle(UP, r.yaw).add(r.car.group.position); } else c.position.set(this.pos.x, this.pos.y + (this.sitting ? 1.15 : this.me.headHeight - 0.08), this.pos.z); c.lookAt(c.position.clone().add(dir)); this.look.copy(this.pos); return; }
    const want = editor.active ? new THREE.Vector3(0, 0.6, 0) : new THREE.Vector3(this.pos.x, this.pos.y + (r ? 1.25 : 1.5), this.pos.z); this.look.distanceTo(want) > 8 ? this.look.copy(want) : this.look.lerp(want, settings.reduceMotion ? 1 : Math.min(1, dt * 16));
    const dist = editor.active ? Math.max(this.space.w, this.space.d) * 0.95 : r ? 6.6 : this.space.city || this.space.geo ? 4.3 : 3.2, back = dir.clone().negate(), from = this.look.clone(); const free = editor.active ? dist : clearance(this.space, from, back, dist); this.camDist += (free - this.camDist) * (free < this.camDist ? 1 : Math.min(1, dt * 4)); c.position.copy(from).addScaledVector(back, this.camDist); if (!r && !editor.active) c.position.add(new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw)).multiplyScalar(this.camDist < 2.4 ? 0.5 : 0.35)); c.lookAt(c.position.clone().add(dir)); if (this.room) this.room.group.visible = true;
  }
  private markers(t: number): void {
    const pulse = settings.reduceMotion ? 1 : 1 + Math.sin(t * 3) * 0.04, put = (m: THREE.Mesh, x: number, y: number, z: number, r: number, h: number) => { m.visible = true; m.position.set(x, y, z); m.scale.set(r * pulse, h, r * pulse); }; this.gate.visible = this.gate2.visible = this.mark.visible = this.ghost.visible = false; this.ballInHand.visible = this.held || (this.hot?.act.t === 'hoop' && !this.vr.active);
    if (this.held && this.vr.aimHand) this.ballInHand.position.copy(this.vr.aimHand.origin).addScaledVector(this.vr.aimHand.direction, 0.1); else if (this.ballInHand.visible) this.ballInHand.position.set(this.pos.x, this.pos.y + 1.15, this.pos.z).addScaledVector(fwd(this.yaw), 0.42);
    const c = store.course; if (c && this.space.city) { const d = COURSES.find((q) => q.id === c.id)!, drv = d.kind === 'drive', a = d.points[c.next], b = d.points[c.next + 1]; if (a) put(this.gate, a[0], a[1], a[2], drv ? 5.2 : 1, drv ? 2.6 : 2.2); if (b) put(this.gate2, b[0], b[1], b[2], drv ? 5.2 : 1, drv ? 2.6 : 2.2); } const j = store.job?.target; if (j && (this.space.geo || this.zone.startsWith('city'))) put(this.mark, j.x, 0, j.z, store.job!.vehicle ? 5 : 1.6, 3); else if (store.cab?.status === 'waiting') put(this.mark, ...[store.cab.pickup[0], 0, store.cab.pickup[1]] as const, 1, 2.5);
    if (api.pin) { put(this.gate2, api.pin.x, 0, api.pin.z, 1.2, 30); if (Math.hypot(api.pin.x - this.pos.x, api.pin.z - this.pos.z) < 5) { ui.toast('good', `You have arrived: ${api.pin.name}`); api.pin = null; } }
    if (plotGhost && this.space.city) { const s = PROPERTY_SEEDS.find((p) => p.id === plotGhost!.id)!, b = plotBuilding(s, plotGhost.blueprint, plotGhost.rot); if (b) { this.ghost.visible = true; this.ghost.position.set(b.x, 0, b.z); this.ghost.scale.set(b.w, b.h, b.d); } }
    if (t > this.trailAt) { this.trailAt = t + 0.4; let n = 0; const r = settings.routeLine && this.zone.startsWith('city') ? route() : null; if (r && r.metres > 6) { const m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1), q = new THREE.Quaternion(); let skip = 3; for (let i = 1; i < r.path.length && n < 60; i++) { const [ax, az] = r.path[i - 1], [bx, bz] = r.path[i], l = Math.hypot(bx - ax, bz - az); if (l < 0.1) continue; q.setFromAxisAngle(UP, Math.atan2(-(bx - ax), -(bz - az))); let d = skip; for (; d < l && n < 60; d += 3) { const x = ax + ((bx - ax) * d) / l, z = az + ((bz - az) * d) / l; m.compose(new THREE.Vector3(x, groundY(x, z) + 0.06, z), q, one); this.trail.setMatrixAt(n++, m); } skip = d - l; } } this.trail.count = n; this.trail.instanceMatrix.needsUpdate = true; const w = api.waypoint; if (w && this.zone.startsWith('city') && Math.hypot(w.x - this.pos.x, w.z - this.pos.z) < 4) { ui.toast('good', `You have arrived: ${w.name}`); void this.setWaypoint(null).catch(() => {}); api.waypoint = null; } }
  }
  private flyBalls(dt: number): void { for (const b of [...this.balls]) { const before = b.t; b.t += dt; const i = Math.min(b.path.length - 1, Math.floor(b.t * 120)), p = b.path[i]; b.m.position.set(...p); b.m.rotation.x -= dt * 6; if (b.scored && !b.rang && p[1] < HOOP.h && i > 20 && b.path[Math.max(0, i - 30)][1] > HOOP.h - 0.2) { b.rang = true; play('swish'); } void before; if (b.t * 120 > b.path.length + 60) { b.m.removeFromParent(); this.balls.splice(this.balls.indexOf(b), 1); } } }
  private report(): void {
    if (this.arriving) return;
    this.sent = performance.now(); const r3 = (v: number) => Math.round(v * 1000) / 1000, p: Pose = [r3(this.pos.x), r3(Math.max(0, this.pos.y)), r3(this.pos.z), r3(wrap(this.yaw))], a = this.sitting ? 2 : !this.grounded ? 1 : store.job?.job === 'courier' ? 3 : 0, vr = this.vr.active ? this.vr.pose(p) : undefined;
    const key = JSON.stringify([p, a, vr, this.car.v && this.seat?.drive ? 1 : 0]); if (key === this.lastKey && performance.now() - this.lastSent < 1000) return; this.lastKey = key; this.lastSent = performance.now(); live.send({ t: 'move', p, a, vr, veh: this.seat?.drive ? { id: this.seat.id, p: [r3(this.car.x), 0, r3(this.car.z), r3(wrap(this.car.yaw))], s: r3(this.car.v) } : undefined });
  }
  private lastKey = ''; private lastSent = 0; private lastCity = { x: SAFE_SPAWN.x, z: SAFE_SPAWN.z };
  /** Where the player is on the city map, including the building they are inside. */
  private cityPose(): { x: number; z: number; yaw: number } {
    const yaw = this.vr.active ? this.vr.yaw : this.camYaw; if (isWorldZone(this.zone)) return { x: this.pos.x, z: this.pos.z, yaw }; if (this.space.city) { this.lastCity = { x: this.pos.x, z: this.pos.z }; return { x: this.pos.x, z: this.pos.z, yaw }; }
    const id = this.zone.slice(this.zone.indexOf(':') + 1), p = store.properties?.find((q) => q.id === id), b = this.zone.startsWith('in:') ? BUILDING.get(INTERIORS[id]?.building) : p?.building?.id ? BUILDING.get(p.building.id) : undefined; if (b) { const d = doorOf(b); return { x: d.x, z: d.z, yaw }; } return { ...this.lastCity, yaw };
  }
  private dressMe(): void { if (store.me?.appearance) this.me.dress(store.me.appearance, store.me.outfit, false, myFace()); }
}
void HOME_SHELLS;
