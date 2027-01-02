import type { FastifyBaseLogger } from 'fastify';
import { WebSocket } from 'ws';
import { z } from 'zod';
import { EMOTES, type VehicleMeta } from '../shared/catalogue.ts';
import type { C2S, PlayerInfo, Pose, S2C, VehicleInfo, VrPose } from '../shared/protocol.ts';
import { BOUNDS, BUILDING, INTERIORS, HOME_SHELLS, LANDMARKS, NPCS, PARKING, SAFE_SPAWN, doorOf, insideSolid, interiorSolids, isCityZone, plotBuilding, type HomeShell } from '../shared/world.ts';
import { AREA, isWorldZone, toLocal, validOrigin, worldZone, zoneOrigin, type Geo, type Origin } from '../shared/geo.ts';
import { WorldMap } from './world.ts';
import { loadIdentity, verifyAccess, type Privacy } from './auth.ts';
import { bus } from './bus.ts';
import type { Cache } from './cache.ts';
import { areFriends, canEnter, controls, lockVehicle, property, street } from './commerce.ts';
import { config } from './config.ts';
import type { Db, Row } from './db.ts';
import { AppError, bad, conflict, denied, missing } from './errors.ts';
import { audit, record } from './progress.ts';
import { cleanText } from './text.ts';
import { Activities } from './activities.ts';

export interface Client {
  ws: WebSocket; userId: string; info: PlayerInfo; zone: string; pose: Pose; anim: number; vr?: VrPose;
  seat?: string; presence: 'online' | 'busy' | 'invisible'; privacy: Privacy; blocked: Set<string>; muted: Set<string>;
  budget: number; lastMove: number; version: number; known: Map<string, number>; near: Set<string>; walked: number; strikes: number; chatUntil: number; msgs: number; eventSec: number; travelling: boolean;
}
export interface Veh { id: string; zone: string; pose: Pose; speed: number; driver?: string; info: VehicleInfo; controller?: string; meta: VehicleMeta; version: number; idleSince: number; auto?: boolean }

const num = z.number().finite();
const pose = z.tuple([num, num, num, num]);
const seven = z.array(num).length(7);
const C2S_SCHEMA = z.discriminatedUnion('t', [
  z.object({ t: z.literal('auth'), token: z.string().max(2000), vr: z.boolean().optional() }),
  z.object({ t: z.literal('move'), p: pose, a: z.number().int().min(0).max(9), vr: z.object({ h: seven, l: seven, r: seven }).optional(), veh: z.object({ id: z.string().max(60), p: pose, s: num }).optional(), tp: z.boolean().optional() }),
  z.object({ t: z.literal('enter'), zone: z.string().max(60) }),
  z.object({ t: z.literal('leave') }),
  z.object({ t: z.literal('world'), lat: num, lon: num, view: z.boolean().optional() }),
  z.object({ t: z.literal('respawn') }),
  z.object({ t: z.literal('chat'), ch: z.enum(['public', 'party', 'dm']), to: z.uuid().optional(), text: z.string().min(1).max(240) }),
  z.object({ t: z.literal('emote'), e: z.enum(EMOTES) }),
  z.object({ t: z.literal('greet'), npc: z.string().max(30) }),
  z.object({ t: z.literal('veh.enter'), id: z.string().max(60) }),
  z.object({ t: z.literal('veh.exit') }),
  z.object({ t: z.literal('presence'), v: z.enum(['online', 'busy', 'invisible']) }),
  z.object({ t: z.literal('party.leave') }),
  z.object({ t: z.literal('ping'), c: num }),
]);

const TICK = 100, WALK_BUDGET = 9, BUDGET_CAP = 16, VIEW = 95, VEH_VIEW = 150;
const near2 = (a: Pose, x: number, zz: number, r: number) => (a[0] - x) ** 2 + (a[2] - zz) ** 2 <= r * r;

/** Owns every connected player: zones, movement checks, interest management, chat and seats. */
export class Hub {
  clients = new Map<string, Client>();
  vehicles = new Map<string, Veh>();
  parties = new Map<string, Set<string>>();
  partyOf = new Map<string, string>();
  act: Activities;
  world = new WorldMap();
  /** Streets and buildings of every real-world zone in use. */
  geos = new Map<string, Geo>();
  metrics = { connections: 0, messages: 0, corrections: 0, tickMs: 0, snapBytes: 0 };
  private timer: NodeJS.Timeout;
  private ticks = 0;

  constructor(public db: Db, public cache: Cache, public log: FastifyBaseLogger) {
    this.act = new Activities(this);
    bus.send = (u, m) => this.send(u, m);
    bus.broadcast = (m) => { for (const c of this.clients.values()) this.raw(c, m); };
    bus.isOnline = (u) => this.clients.has(u);
    street.remove = (id) => this.removeVehicle(id);
    street.position = (id) => { const v = this.vehicles.get(id); return v ? { x: v.pose[0], z: v.pose[2] } : null; };
    this.timer = setInterval(() => this.tick(), TICK);
  }
  async close(): Promise<void> {
    clearInterval(this.timer);
    await Promise.all([...this.clients.values()].map((c) => this.drop(c, 'Server restarting')));
  }
  private raw(c: Client, m: S2C): void { if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(m)); }
  send(userId: string, m: S2C): void { const c = this.clients.get(userId); if (c) this.raw(c, m); }
  /** Runs background work for a player and reports failures without dropping the connection. */
  run(userId: string, p: Promise<unknown>): void {
    p.catch((e) => {
      if (e instanceof AppError) this.send(userId, { t: 'denied', code: e.code, message: e.message });
      else { this.log.error({ err: e }, 'realtime task failed'); this.send(userId, { t: 'denied', code: 'INTERNAL', message: 'Something went wrong. Please try again.' }); }
    });
  }

  // ------------------------------------------------------------ connection
  attach(ws: WebSocket): void {
    let client: Client | undefined, authed = false;
    const deadline = setTimeout(() => { if (!authed) ws.close(4001, 'auth timeout'); }, 8000);
    let queue = Promise.resolve();
    ws.on('message', (data, binary) => {
      if (binary) return ws.close(1003);
      let m: C2S;
      try { m = C2S_SCHEMA.parse(JSON.parse(String(data))) as C2S; } catch { if (client) client.strikes++; if (!client || client.strikes > 20) ws.close(1007, 'invalid message'); return; }
      if (!authed) {
        if (m.t !== 'auth') return ws.close(4001, 'auth first');
        authed = true; clearTimeout(deadline);
        queue = this.join(ws, m.token).then((c) => { client = c; }).catch((e) => { ws.send(JSON.stringify({ t: 'denied', code: e.code ?? 'INTERNAL', message: e instanceof AppError ? e.message : 'Could not join the city.' })); ws.close(4001); });
        return;
      }
      void queue.then(() => { if (client && this.clients.get(client.userId) === client) this.receive(client, m); });
    });
    ws.on('close', () => { clearTimeout(deadline); void queue.then(() => client && this.drop(client)); });
    ws.on('error', () => ws.terminate());
  }
  private async join(ws: WebSocket, token: string): Promise<Client> {
    const id = (await loadIdentity(this.db, await verifyAccess(token))).id;
    const old = this.clients.get(id);
    if (old) { this.raw(old, { t: 'kicked', message: 'You signed in somewhere else.' }); await this.drop(old); }
    const u = (await this.db.one('SELECT u.display_name,u.privacy_settings,u.chat_restricted_until,p.level,p.last_safe_spawn,a.appearance_json,a.equipped_item_ids,(SELECT version FROM player_faces f WHERE f.user_id=u.id AND f.audience<>\'me\') AS face FROM users u JOIN player_profiles p ON p.user_id=u.id JOIN avatars a ON a.user_id=u.id WHERE u.id=$1', [id]))!;
    const c: Client = {
      ws, userId: id, info: { id, name: u.display_name, level: u.level, appearance: u.appearance_json, outfit: u.equipped_item_ids, face: u.face ?? undefined, presence: 'online' }, zone: '', pose: [0, 0, 0, 0], anim: 0,
      presence: 'online', privacy: u.privacy_settings, blocked: new Set(), muted: new Set(), budget: BUDGET_CAP, lastMove: Date.now(), version: 1, known: new Map(), near: new Set(), walked: 0, strikes: 0, chatUntil: u.chat_restricted_until ? Date.parse(u.chat_restricted_until) : 0, msgs: 0, eventSec: 0, travelling: false,
    };
    await this.loadBlocks(c);
    const spot = await this.restore(c, u.last_safe_spawn);
    if (ws.readyState !== WebSocket.OPEN) return c;
    c.zone = spot.zone; c.pose = spot.pose;
    this.clients.set(id, c);
    this.metrics.connections++;
    await this.setPresence(c);
    await this.db.exec('UPDATE users SET last_seen_at=now() WHERE id=$1', [id]);
    this.raw(c, { t: 'welcome', you: id, zone: c.zone, pose: c.pose, now: Date.now(), online: this.clients.size });
    this.act.resume(c);
    return c;
  }
  /** Last confirmed place if it is still open to this player, otherwise their own home. */
  private async restore(c: Client, s: { zone?: string; pose?: Pose } | null): Promise<{ zone: string; pose: Pose }> {
    if (s?.zone?.startsWith('city') && s.pose && !insideSolid(s.pose[0], 0, s.pose[2], 0)) return { zone: this.pickCity(), pose: [s.pose[0], 0, s.pose[2], s.pose[3]] };
    const o = s?.zone ? zoneOrigin(s.zone) : null;
    if (o && s?.pose) try { const g = await this.world.geo(o), zone = this.pickWorld(o); this.geos.set(zone, g); const p: Pose = [s.pose[0], 0, s.pose[2], s.pose[3]]; return { zone, pose: g.open(p[0], p[2]) && !g.inWater(p[0], p[2]) ? p : this.landing(g, 0, 0) }; } catch { return this.homeSpot(c.userId); }
    if (s?.zone) try { return { zone: s.zone, pose: s.pose ?? (await this.entrance(c, s.zone)) }; } catch { /* no longer available */ }
    return this.homeSpot(c.userId);
  }
  async homeSpot(userId: string): Promise<{ zone: string; pose: Pose }> {
    const h = await this.db.one('SELECT p.id FROM properties p JOIN property_ownerships o ON o.property_id=p.id AND o.status=\'active\' WHERE p.starter AND o.owner_id=$1', [userId]);
    return { zone: `home:${h!.id}`, pose: [0, 0, HOME_SHELLS.studio.d / 2 - 1.3, 0] };
  }
  private async drop(c: Client, reason?: string): Promise<void> {
    if (this.clients.get(c.userId) !== c) return;
    this.clients.delete(c.userId);
    if (reason) this.raw(c, { t: 'kicked', message: reason });
    c.ws.close();
    const v = c.seat ? this.vehicles.get(c.seat) : undefined;
    if (v && v.driver === c.userId) { v.driver = undefined; v.speed = 0; v.idleSince = Date.now(); }
    this.act.disconnected(c);
    this.leaveParty(c.userId);
    await this.cache.del(`presence:${c.userId}`).catch(() => {});
    await this.save(c).catch((e) => this.log.warn({ err: e }, 'position not saved'));
    this.notifyFriends(c.userId);
  }
  private async save(c: Client): Promise<void> {
    const city = isCityZone(c.zone);
    await this.db.exec('UPDATE player_profiles SET last_safe_spawn=$2 WHERE user_id=$1', [c.userId, JSON.stringify(city ? { zone: 'city', pose: this.onFoot(c.zone, c.pose) } : { zone: c.zone, pose: c.pose })]);
  }
  private onFoot(zone: string, p: Pose): Pose { const g = this.geos.get(zone); if (g) return g.open(p[0], p[2]) ? [p[0], 0, p[2], p[3]] : this.landing(g, p[0], p[2]); return insideSolid(p[0], 0, p[2], -0.4) ? [SAFE_SPAWN.x, 0, SAFE_SPAWN.z, SAFE_SPAWN.yaw] : [p[0], 0, p[2], p[3]]; }

  // ------------------------------------------------------------ zones
  pickCity(): string {
    const load = new Map<string, number>();
    for (const c of this.clients.values()) if (c.zone.startsWith('city')) load.set(c.zone, (load.get(c.zone) ?? 0) + 1);
    for (let i = 1; ; i++) if ((load.get(`city#${i}`) ?? 0) < config.zoneCapacity) return `city#${i}`;
  }
  // ------------------------------------------------------------ the real world
  /** Visitors to the same place share a zone, up to its capacity. */
  private pickWorld(o: Origin): string {
    for (let i = 1; ; i++) { const zone = worldZone(o, i); let n = 0; for (const c of this.clients.values()) if (c.zone === zone) n++; if (n < config.zoneCapacity) return zone; }
  }
  private landing(g: Geo, x: number, z: number, view = false): Pose {
    const s = g.arrive(x, z, view) ?? g.arrive(0, 0); if (!s) throw bad('NO_LAND', 'There is nowhere to stand there. Pick a spot on land.');
    return [s.x, 0, s.z, s.yaw];
  }
  async travel(c: Client, to: Origin, view = false): Promise<void> {
    if (c.travelling) return;
    if (!validOrigin(to)) throw bad('OFF_THE_MAP', 'The map does not reach that far.');
    if (c.seat) throw bad('IN_VEHICLE', 'Get out of the vehicle first.');
    if (c.zone.startsWith('race:')) throw bad('BUSY', 'Finish your race first.');
    if ((await this.cache.hit(`travel:${c.userId}`, 60)) > 12 * config.rateScale) throw new AppError(429, 'RATE_LIMITED', 'That is a lot of travelling. Please wait a minute.');
    c.travelling = true;
    try {
      // join people who are already close by, if the spot lies well inside their area
      const busy = new Map<string, number>(); for (const o of this.clients.values()) if (isWorldZone(o.zone)) busy.set(o.zone, (busy.get(o.zone) ?? 0) + 1);
      const shared = [...busy].filter(([, n]) => n < config.zoneCapacity).map(([zone]) => { const [x, z] = toLocal(zoneOrigin(zone)!, to); return { zone, d: Math.max(Math.abs(x), Math.abs(z)) }; }).filter((q) => q.d < AREA / 2).sort((a, b) => a.d - b.d)[0]?.zone;
      const o = shared ? zoneOrigin(shared)! : { lat: Number(to.lat.toFixed(3)), lon: Number(to.lon.toFixed(3)) }, g = await this.world.geo(o), zone = shared ?? this.pickWorld(o), [x, z] = toLocal(o, to), pose = this.landing(g, x, z, view);
      if (this.clients.get(c.userId) !== c) return;
      this.geos.set(zone, g); this.move(c, zone, pose);
    } finally { c.travelling = false; }
  }
  private async entrance(c: Client, zone: string): Promise<Pose> {
    const [kind, id] = [zone.slice(0, zone.indexOf(':')), zone.slice(zone.indexOf(':') + 1)];
    if (kind === 'in' && INTERIORS[id]) return [0, 0, INTERIORS[id].d / 2 - 1.6, 0];
    if (kind === 'home') {
      const p = await property(this.db, id);
      if (!(await canEnter(this.db, c.userId, p))) throw denied('This home is not open to you right now.', 'PRIVATE_HOME');
      return [0, 0, HOME_SHELLS[p.shell as HomeShell].d / 2 - 1.3, 0];
    }
    throw missing('That place');
  }
  /** Street-side door of an interior or home. */
  private async outside(zone: string): Promise<Pose> {
    const id = zone.slice(zone.indexOf(':') + 1);
    let b = zone.startsWith('in:') ? BUILDING.get(INTERIORS[id].building) : undefined;
    if (zone.startsWith('home:')) { const p = await property(this.db, id).catch(() => null); b = p ? buildingOf(p) ?? undefined : undefined; }
    if (!b) return [SAFE_SPAWN.x, 0, SAFE_SPAWN.z, SAFE_SPAWN.yaw];
    const d = doorOf(b);
    return [d.x, 0, d.z, d.yaw];
  }
  move(c: Client, zone: string, pose: Pose, reason?: string): void {
    this.standUp(c);
    c.zone = zone; c.pose = pose; c.known.clear(); c.near.clear(); c.budget = BUDGET_CAP; c.version++;
    this.raw(c, { t: 'zone', zone, pose, reason });
    this.act.zoneChanged(c);
    this.run(c.userId, this.save(c));
  }
  async enter(c: Client, zone: string, remote = false): Promise<void> {
    if (c.travelling) return;
    c.travelling = true;
    try {
      const pose = await this.entrance(c, zone);
      if (!remote) {
        if (!isCityZone(c.zone)) throw bad('NOT_AT_DOOR', 'Step outside first.');
        const door = await this.outside(zone);
        if (!near2(c.pose, door[0], door[2], 6)) throw bad('NOT_AT_DOOR', 'Walk up to the door first.');
      }
      if (c.seat) throw bad('IN_VEHICLE', 'Get out of the vehicle first.');
      if (this.clients.get(c.userId) !== c) return;
      this.move(c, zone, pose);
      await this.db.tx(async (t) => {
        await record(t, c.userId, 'door.use');
        await record(t, c.userId, 'zone.enter', zone.startsWith('home:') ? 'home' : zone);
        if (zone.startsWith('home:')) { const p = await property(t, zone.slice(5)); if (p.owner_id !== c.userId && p.renter_id !== c.userId) await record(t, c.userId, 'home.visit', zone.slice(5)); }
      });
    } finally { c.travelling = false; }
  }
  private async leave(c: Client): Promise<void> {
    if (isCityZone(c.zone) || c.travelling) return;
    c.travelling = true;
    try {
      const p = await this.outside(c.zone);
      this.move(c, this.pickCity(), p);
      await this.db.tx((t) => record(t, c.userId, 'door.use'));
    } finally { c.travelling = false; }
  }

  // ------------------------------------------------------------ messages
  private receive(c: Client, m: C2S): void {
    this.metrics.messages++;
    if (++c.msgs > 60) { if (c.msgs === 61) this.run(c.userId, audit(this.db, c.userId, 'anomaly.flood', null)); return; } // reset every second
    switch (m.t) {
      case 'move': return this.onMove(c, m);
      case 'enter': return this.run(c.userId, this.enter(c, m.zone));
      case 'world': return this.run(c.userId, this.travel(c, { lat: m.lat, lon: m.lon }, m.view));
      case 'leave': return this.run(c.userId, this.leave(c));
      case 'respawn': return this.run(c.userId, this.respawn(c));
      case 'chat': return this.run(c.userId, this.chat(c, m.ch, m.text, m.to));
      case 'emote': return this.run(c.userId, this.emote(c, m.e));
      case 'greet': return this.run(c.userId, this.greet(c, m.npc));
      case 'veh.enter': return this.run(c.userId, this.sit(c, m.id));
      case 'veh.exit': return this.run(c.userId, this.exit(c));
      case 'presence': c.presence = m.v; c.info = { ...c.info, presence: m.v === 'busy' ? 'busy' : 'online' }; c.version++; return this.run(c.userId, this.setPresence(c));
      case 'party.leave': return this.leaveParty(c.userId);
      case 'ping': return this.raw(c, { t: 'pong', c: m.c, now: Date.now() });
      case 'auth': return;
    }
  }
  private fix(c: Client, reason: string): void {
    this.metrics.corrections++; c.strikes++;
    this.raw(c, { t: 'fix', pose: c.pose, reason });
    if (c.strikes === 15 || c.strikes % 100 === 0) this.run(c.userId, audit(this.db, c.userId, 'anomaly.movement', reason, { strikes: c.strikes, zone: c.zone }));
  }
  private onMove(c: Client, m: Extract<C2S, { t: 'move' }>): void {
    if (c.travelling) return;
    const now = Date.now(), dt = Math.min(2, (now - c.lastMove) / 1000);
    c.lastMove = now;
    const veh = c.seat ? this.vehicles.get(c.seat) : undefined;
    if (veh) {
      if (m.vr) c.vr = m.vr;
      if (veh.driver !== c.userId || !m.veh || m.veh.id !== veh.id) return; // passengers follow the vehicle
      const [x, , zz] = m.veh.p, top = veh.meta.topSpeed * 1.35 + 3;
      c.budget = Math.min(top * 1.5, c.budget + top * dt);
      const d = Math.hypot(x - veh.pose[0], zz - veh.pose[2]);
      const g = this.geos.get(c.zone);
      if (d > c.budget || (g ? !g.open(x, zz, 1.2) : !inBounds(x, zz) || insideSolid(x, 0, zz, 0.9))) { c.pose = [...veh.pose]; return this.fix(c, 'vehicle'); }
      c.budget -= d;
      veh.pose = [x, 0, zz, m.veh.p[3]]; veh.speed = m.veh.s; veh.version++;
      c.pose = [x, 0, zz, m.p[3]]; c.version++;
      return;
    }
    const [x, y, zz] = m.p, d = Math.hypot(x - c.pose[0], zz - c.pose[2]);
    c.budget = Math.min(BUDGET_CAP, c.budget + WALK_BUDGET * dt);
    const city = isCityZone(c.zone);
    if (d > c.budget || y < -1 || y > (city ? 9 : isWorldZone(c.zone) ? 3 : 4) || !this.validSpot(c.zone, x, y, zz)) return this.fix(c, 'movement');
    c.budget -= d;
    c.walked += d;
    if (c.walked > 8 && c.walked - d <= 8) this.run(c.userId, this.db.tx((t) => record(t, c.userId, 'move')));
    c.pose = m.p; c.anim = m.a; c.vr = m.vr; c.version++;
  }
  private validSpot(zone: string, x: number, y: number, zz: number): boolean {
    if (isWorldZone(zone)) return this.geos.get(zone)?.open(x, zz, 0.6) ?? false;
    if (isCityZone(zone)) return inBounds(x, zz) && !insideSolid(x, y, zz);
    if (zone.startsWith('in:')) { const i = INTERIORS[zone.slice(3)]; return Math.abs(x) < i.w / 2 && Math.abs(zz) < i.d / 2 && !insideSolid(x, y, zz, 0.6, interiorSolids(i)); }
    return Math.abs(x) < 10 && Math.abs(zz) < 8;
  }
  async respawn(c: Client): Promise<void> {
    if ((await this.cache.hit(`respawn:${c.userId}`, 10)) > 2) throw new AppError(429, 'RATE_LIMITED', 'Please wait a few seconds before using this again.');
    this.act.zoneChanged(c, true);
    const g = this.geos.get(c.zone); if (g) return this.move(c, c.zone, this.landing(g, 0, 0), 'You are back where this area starts.');
    this.move(c, this.pickCity(), [SAFE_SPAWN.x, 0, SAFE_SPAWN.z, SAFE_SPAWN.yaw], 'You are back at Maple Court.');
  }
  private async greet(c: Client, id: string): Promise<void> {
    const n = NPCS.find((q) => q.id === id);
    if (!n || (n.zone === 'city' ? !isCityZone(c.zone) : n.zone !== c.zone) || !near2(c.pose, n.x, n.z, 5)) throw bad('TOO_FAR', 'Move a little closer to talk.');
    const k = await this.cache.hit(`greet:${c.userId}:${id}`, 600);
    this.raw(c, { t: 'greeted', npc: id, line: n.lines[(k - 1) % n.lines.length] });
    if (k === 1 || k % 20 === 0) await this.db.tx((t) => record(t, c.userId, 'npc.greet', id));
  }
  private async emote(c: Client, e: string): Promise<void> {
    if ((await this.cache.hit(`emote:${c.userId}`, 5)) > 5) throw new AppError(429, 'RATE_LIMITED', 'Slow down a little.');
    if (e === 'cheer' && !(await this.db.one('SELECT 1 AS x FROM inventory_items WHERE user_id=$1 AND catalogue_item_id=\'emote-cheer\'', [c.userId]))) throw denied('Attend a community event to unlock this emote.', 'LOCKED');
    for (const o of this.audience(c, 60)) this.raw(o, { t: 'emote', id: c.userId, e });
    if ((await this.cache.hit(`emote-rec:${c.userId}:${e}`, 300)) === 1) await this.db.tx((t) => record(t, c.userId, 'emote.use', e));
  }
  private *audience(c: Client, r: number): Generator<Client> {
    for (const o of this.clients.values()) if (o.zone === c.zone && !o.blocked.has(c.userId) && near2(o.pose, c.pose[0], c.pose[2], r)) yield o;
  }

  // ------------------------------------------------------------ chat & social
  async loadBlocks(c: Client): Promise<void> {
    const rows = await this.db.rows('SELECT * FROM blocks WHERE user_id=$1 OR (target_id=$1 AND kind=\'block\')', [c.userId]);
    c.blocked = new Set(rows.filter((r) => r.kind === 'block').map((r) => (r.user_id === c.userId ? r.target_id : r.user_id)));
    c.muted = new Set(rows.filter((r) => r.kind === 'mute').map((r) => r.target_id));
  }
  async socialChanged(...ids: string[]): Promise<void> { for (const id of ids) { const c = this.clients.get(id); if (c) await this.loadBlocks(c); } }
  async chat(c: Client, ch: 'public' | 'party' | 'dm', raw: string, to?: string): Promise<void> {
    if (c.chatUntil > Date.now()) throw denied(`Chat is restricted on your account until ${new Date(c.chatUntil).toUTCString()}.`, 'CHAT_RESTRICTED');
    if ((await this.cache.hit(`chat:${c.userId}`, 10)) > 6) throw new AppError(429, 'RATE_LIMITED', 'You are sending messages too quickly.');
    const text = cleanText(raw);
    if (!text) return;
    const msg = { t: 'chat' as const, ch, from: c.userId, name: c.info.name, text, at: Date.now() };
    if (ch === 'public') {
      if (!c.privacy.publicChat) throw denied('Public chat is off in your privacy settings.', 'PUBLIC_CHAT_OFF');
      for (const o of this.audience(c, 40)) if (o.privacy.publicChat && !o.muted.has(c.userId)) this.raw(o, msg);
      return;
    }
    if (ch === 'party') {
      const p = this.parties.get(this.partyOf.get(c.userId) ?? '');
      if (!p) throw bad('NO_PARTY', 'You are not in a party.');
      for (const id of p) { const o = this.clients.get(id); if (o && !o.blocked.has(c.userId) && !o.muted.has(c.userId)) this.raw(o, msg); }
      return;
    }
    const target = to && await this.db.one('SELECT id,privacy_settings,status FROM users WHERE id=$1', [to]);
    // one generic answer, so a sender cannot tell a block from a privacy setting
    const refuse = denied('This player is not accepting messages from you.', 'DM_REFUSED');
    if (!target || target.status !== 'active' || to === c.userId) throw refuse;
    if (await this.db.one('SELECT 1 AS x FROM blocks WHERE kind=\'block\' AND ((user_id=$1 AND target_id=$2) OR (user_id=$2 AND target_id=$1))', [c.userId, to])) throw refuse;
    const rule = (target.privacy_settings as Privacy).dm;
    if (rule === 'nobody' || (rule === 'friends' && !(await areFriends(this.db, c.userId, to!)))) throw refuse;
    await this.db.exec('INSERT INTO direct_messages(from_id,to_id,body) VALUES ($1,$2,$3)', [c.userId, to, text]);
    const o = this.clients.get(to!);
    if (o && !o.muted.has(c.userId)) this.raw(o, { ...msg, to });
    this.raw(c, { ...msg, to });
  }
  private async setPresence(c: Client): Promise<void> { await this.cache.set(`presence:${c.userId}`, c.presence, 90); this.notifyFriends(c.userId); }
  private notifyFriends(id: string): void {
    this.run(id, this.db.rows('SELECT CASE WHEN requester_id=$1 THEN recipient_id ELSE requester_id END AS f FROM friendships WHERE status=\'accepted\' AND (requester_id=$1 OR recipient_id=$1)', [id]).then((rows) => rows.forEach((r) => this.send(r.f, { t: 'refresh', what: ['social'] }))));
  }
  joinParty(host: string, guest: string): void {
    this.leaveParty(guest);
    let id = this.partyOf.get(host);
    if (!id) { id = host; this.parties.set(id, new Set([host])); this.partyOf.set(host, id); }
    const p = this.parties.get(id)!;
    if (p.size >= 8) throw conflict('PARTY_FULL', 'That party is full.');
    p.add(guest); this.partyOf.set(guest, id);
    this.partyUpdate(p);
  }
  leaveParty(u: string): void {
    const id = this.partyOf.get(u), p = id && this.parties.get(id);
    this.partyOf.delete(u);
    if (!p) return;
    p.delete(u);
    this.send(u, { t: 'party', members: [] });
    if (p.size < 2) { for (const m of p) this.partyOf.delete(m); this.parties.delete(id); for (const m of p) this.send(m, { t: 'party', members: [] }); } else this.partyUpdate(p);
  }
  private partyUpdate(p: Set<string>): void {
    const members = [...p].map((id) => ({ id, name: this.clients.get(id)?.info.name ?? 'Away' }));
    for (const id of p) this.send(id, { t: 'party', members });
  }
  async refreshInfo(userId: string): Promise<void> {
    const c = this.clients.get(userId);
    if (!c) return;
    const u = (await this.db.one('SELECT u.display_name,u.privacy_settings,u.chat_restricted_until,p.level,a.appearance_json,a.equipped_item_ids,(SELECT version FROM player_faces f WHERE f.user_id=u.id AND f.audience<>\'me\') AS face FROM users u JOIN player_profiles p ON p.user_id=u.id JOIN avatars a ON a.user_id=u.id WHERE u.id=$1', [userId]))!;
    c.info = { ...c.info, name: u.display_name, level: u.level, appearance: u.appearance_json, outfit: u.equipped_item_ids, face: u.face ?? undefined };
    c.privacy = u.privacy_settings; c.chatUntil = u.chat_restricted_until ? Date.parse(u.chat_restricted_until) : 0;
    for (const o of this.clients.values()) o.known.delete(userId); // resend appearance to everyone nearby
  }
  kick(userId: string, message: string): void { const c = this.clients.get(userId); if (c) this.run(userId, this.drop(c, message)); }

  // ------------------------------------------------------------ vehicles
  addVehicle(v: Omit<Veh, 'version' | 'idleSince' | 'speed'>): Veh { const x: Veh = { ...v, speed: 0, version: 1, idleSince: Date.now() }; this.vehicles.set(x.id, x); return x; }
  removeVehicle(id: string): void {
    const v = this.vehicles.get(id);
    if (!v) return;
    for (const c of this.clients.values()) if (c.seat === id) this.standUp(c);
    this.vehicles.delete(id);
  }
  /** Brings an owned or rented car out at the nearest parking area, if the player is standing at one. */
  async spawnVehicle(userId: string, id: string): Promise<{ lot: string }> {
    const c = this.clients.get(userId);
    const geo = c && this.geos.get(c.zone);
    if (!c || (!geo && !c.zone.startsWith('city'))) throw bad('NOT_IN_CITY', 'Go to a parking area in the city first.');
    if (c.seat) throw bad('IN_VEHICLE', 'Get out of the vehicle first.');
    const taken = (x: number, z: number) => [...this.vehicles.values()].some((v) => v.zone === c.zone && near2(v.pose, x, z, 5));
    const kerb = geo?.street(c.pose[0], c.pose[2], { drive: true, max: 150, free: (x, z) => !taken(x, z) && Math.hypot(x - c.pose[0], z - c.pose[2]) > 3 });
    if (geo && !kerb) throw bad('NO_STREET', 'There is no street for a car near you. Walk to one first.');
    const lot = kerb ? { id: null, name: geo!.streetName(kerb.x, kerb.z) || 'the nearest street', spots: [kerb] } : PARKING.find((p) => near2(c.pose, p.x, p.z, 34));
    if (!lot) throw bad('NOT_AT_PARKING', 'Walk to a parking area first: Auto Mile, Maple Court Bays or the Adventure Zone lot.');
    const spot = lot.spots.filter((s) => kerb || ![...this.vehicles.values()].some((v) => v.zone === c.zone && near2(v.pose, s.x, s.z, 3))).sort((a, b) => Math.hypot(a.x - c.pose[0], a.z - c.pose[2]) - Math.hypot(b.x - c.pose[0], b.z - c.pose[2]))[0];
    if (!spot) throw conflict('LOT_FULL', 'Every bay here is taken. Try again in a moment.');
    for (const v of this.vehicles.values()) if (v.controller === userId && !v.auto && v.info.kind !== 'loan') await this.storeVehicle(userId, v.id); // one at a time on the street
    await this.db.tx(async (t) => {
      const v = await lockVehicle(t, id);
      if (!controls(v, userId)) throw denied('This is not your vehicle.', 'NOT_OWNER');
      await t.exec(`UPDATE vehicles SET status='out', garage_id=COALESCE($2::text, garage_id)${v.fleet_no ? ', customisation=\'{"driven":"1"}\'' : ''} WHERE id=$1`, [id, lot.id]);
      if (v.owner_id === userId) await record(t, userId, 'vehicle.spawn', v.catalogue_vehicle_id);
      t.after(() => this.addVehicle({ id, zone: c.zone, pose: [spot.x, 0, spot.z, spot.yaw], controller: userId, meta: v.meta, info: { id, item: v.catalogue_vehicle_id, custom: v.customisation, label: v.name, kind: v.fleet_no ? 'rental' : 'owned' } }));
    });
    bus.send(userId, { t: 'refresh', what: ['vehicles'] });
    return { lot: lot.name };
  }
  async storeVehicle(userId: string, id: string): Promise<void> {
    await this.db.tx(async (t) => {
      const v = await lockVehicle(t, id);
      if (!controls(v, userId)) throw denied('This is not your vehicle.', 'NOT_OWNER');
      await t.exec('UPDATE vehicles SET status=\'stored\' WHERE id=$1', [id]);
    });
    this.removeVehicle(id);
    bus.send(userId, { t: 'refresh', what: ['vehicles'] });
  }
  async sit(c: Client, id: string): Promise<void> {
    const v = this.vehicles.get(id);
    if (!v || v.zone !== c.zone) throw missing('That vehicle');
    if (c.seat) throw bad('IN_VEHICLE', 'You are already in a vehicle.');
    if (!near2(c.pose, v.pose[0], v.pose[2], 5)) throw bad('TOO_FAR', 'Move closer to the vehicle.');
    if (v.auto) return this.act.boardCab(c, v);
    if (v.controller !== c.userId) throw denied('This is not your vehicle.', 'NOT_OWNER');
    this.seat(c, v, true);
  }
  seat(c: Client, v: Veh, drive: boolean): void {
    c.seat = v.id; c.budget = 30; c.pose = [v.pose[0], 0, v.pose[2], v.pose[3]]; c.version++;
    if (drive) v.driver = c.userId;
    v.version++;
    this.raw(c, { t: 'seat', veh: v.id, drive });
  }
  /** Puts a seated player on the pavement beside the vehicle. */
  standUp(c: Client): void {
    const v = c.seat ? this.vehicles.get(c.seat) : undefined;
    if (!c.seat) return;
    c.seat = undefined;
    if (v) {
      if (v.driver === c.userId) v.driver = undefined;
      v.speed = 0; v.idleSince = Date.now(); v.version++;
      const [x, , zz, yaw] = v.pose;
      const side = [-1, 1].map((s): Pose => [x + Math.cos(yaw) * 2 * s, 0, zz - Math.sin(yaw) * 2 * s, yaw]).find((p) => (this.geos.get(v.zone) ? this.geos.get(v.zone)!.open(p[0], p[2]) : !insideSolid(p[0], 0, p[2], -0.3)));
      c.pose = side ?? this.onFoot(v.zone, v.pose);
    }
    c.version++; c.budget = BUDGET_CAP;
    this.raw(c, { t: 'seat', veh: null, drive: false });
    this.raw(c, { t: 'fix', pose: c.pose, reason: 'exit' });
  }
  private async exit(c: Client): Promise<void> {
    const v = c.seat && this.vehicles.get(c.seat);
    if (!v) return;
    if (v.auto) return this.act.endCabEarly(c);
    if (Math.abs(v.speed) > 4) throw bad('MOVING', 'Stop the vehicle first.');
    this.standUp(c);
  }

  // ------------------------------------------------------------ tick
  private tick(): void {
    const t0 = performance.now(), now = Date.now();
    this.ticks++;
    this.act.tick(now);
    const sec = this.ticks % 10 === 0;
    if (sec) {
      for (const c of this.clients.values()) { c.msgs = 0; this.observe(c, now); }
      if (this.ticks % 300 === 0) for (const c of this.clients.values()) void this.cache.set(`presence:${c.userId}`, c.presence, 90).catch(() => {});
      if (this.ticks % 600 === 0) for (const zone of this.geos.keys()) if (![...this.clients.values()].some((c) => c.zone === zone) && ![...this.vehicles.values()].some((v) => v.zone === zone)) this.geos.delete(zone);
      for (const v of [...this.vehicles.values()]) if (!v.auto && !v.driver && v.info.kind !== 'loan' && now - v.idleSince > 120000 && v.controller && !this.clients.has(v.controller)) this.run(v.controller, this.storeVehicle(v.controller, v.id));
    }
    const zones = new Map<string, Client[]>();
    for (const c of this.clients.values()) { const l = zones.get(c.zone); if (l) l.push(c); else zones.set(c.zone, [c]); }
    let bytes = 0;
    for (const [zone, list] of zones) {
      const vs = [...this.vehicles.values()].filter((v) => v.zone === zone);
      for (const c of list) {
        const seen = new Set<string>(), players = [], vehicles = [];
        for (const o of list) {
          if (o === c || o.presence === 'invisible' || c.blocked.has(o.userId) || !near2(o.pose, c.pose[0], c.pose[2], VIEW)) continue;
          seen.add(o.userId);
          const k = c.known.get(o.userId);
          if (k === o.version) continue;
          players.push({ id: o.userId, p: o.pose, a: o.anim, veh: o.seat, vr: o.vr, info: k === undefined ? o.info : undefined });
          c.known.set(o.userId, o.version);
        }
        for (const v of vs) {
          if (!near2(v.pose, c.pose[0], c.pose[2], VEH_VIEW)) continue;
          seen.add(v.id);
          const k = c.known.get(v.id);
          if (k === v.version) continue;
          vehicles.push({ id: v.id, p: v.pose, s: v.speed, drv: v.driver, info: k === undefined ? v.info : undefined });
          c.known.set(v.id, v.version);
        }
        const gone = [...c.known.keys()].filter((id) => !seen.has(id));
        for (const id of gone) c.known.delete(id);
        // skip frames for clients that cannot keep up instead of queueing stale positions
        if ((players.length || vehicles.length || gone.length) && c.ws.readyState === WebSocket.OPEN && c.ws.bufferedAmount < 256000) {
          const s = JSON.stringify({ t: 'snap', now, players, vehicles, gone } satisfies S2C);
          bytes += s.length; c.ws.send(s);
        }
      }
    }
    this.metrics.tickMs = this.metrics.tickMs * 0.95 + (performance.now() - t0) * 0.05;
    this.metrics.snapBytes += bytes;
  }
  /** Once a second: what has this player physically reached? */
  private observe(c: Client, now: number): void {
    if (!c.zone.startsWith('city')) return;
    for (const l of LANDMARKS) {
      const at = near2(c.pose, l.x, l.z, l.r);
      if (at && !c.near.has(l.id)) { c.near.add(l.id); this.run(c.userId, this.db.tx((t) => record(t, c.userId, 'landmark.visit', l.id))); } else if (!at) c.near.delete(l.id);
    }
    this.act.observeEvent(c, now);
  }
}
const inBounds = (x: number, zz: number) => x > BOUNDS.minX && x < BOUNDS.maxX && zz > BOUNDS.minZ && zz < BOUNDS.maxZ;
export function buildingOf(p: Row) {
  if (p.building?.id) return BUILDING.get(p.building.id) ?? null;
  if (p.building?.blueprint) return plotBuilding({ id: p.id, name: p.name, x: p.location.x, z: p.location.z, face: p.location.face }, p.building.blueprint, p.building.rot);
  return null;
}
