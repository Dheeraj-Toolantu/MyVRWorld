import { isWorldZone } from '../shared/geo.ts';
import { randomInt, randomUUID } from 'node:crypto';
import type { VehicleMeta } from '../shared/catalogue.ts';
import { simulateThrow, type V3 } from '../shared/hoop.ts';
import { ECONOMY, eventNow } from '../shared/progression.ts';
import type { CabView, CourseView, JobView, Pose } from '../shared/protocol.ts';
import { ADDRESSES, CAB_CLASSES, COURSES, HOOP, JOBS, LANDMARKS, PLAZA_EVENT, ROAD_NODES, alongPath, cabFare, findRoute, isCityZone, pathLength, snapToRoad, type Course, type Job, type Vec2 } from '../shared/world.ts';
import { bad, conflict, denied, missing, AppError } from './errors.ts';
import type { Client, Hub, Veh } from './hub.ts';
import { audit, dayKey, post, record, requireLevel, reward } from './progress.ts';

interface JobRun { def: Job; view: JobView; clean: boolean; runId: string; busy: boolean; /** set for shifts in the real world */ zone?: string }
interface CourseRun { def: Course; view: CourseView; loan?: string; runId: string }
interface CabRun { view: CabView; approach: Vec2[]; approachStart: number; user: string; zone: string; speed: number; length: number }
const at = (c: Client, x: number, z: number, r: number) => Math.hypot(c.pose[0] - x, c.pose[2] - z) <= r;
const pick = <T>(l: readonly T[]) => l[randomInt(l.length)];
/** Pavement point beside the road closest to somewhere. */
export function kerb(x: number, z: number): Vec2 {
  const s = snapToRoad(x, z), d = Math.hypot(x - s.x, z - s.z);
  return d < 7 ? [x, z] : [s.x + ((x - s.x) / d) * 7, s.z + ((z - s.z) / d) * 7];
}

/** Jobs, courses, cabs, hoops and community events: everything where the server watches what actually happens. */
export class Activities {
  jobs = new Map<string, JobRun>();
  courses = new Map<string, CourseRun>();
  cabs = new Map<string, CabRun>();
  /** how many cabs may be on the road at once; at the limit, booking fails without charge */
  cabCapacity = 16;
  constructor(private hub: Hub) {}
  private client(userId: string): Client {
    const c = this.hub.clients.get(userId);
    if (!c) throw bad('NOT_CONNECTED', 'Join the city first.');
    return c;
  }
  resume(c: Client): void {
    const j = this.jobs.get(c.userId), cab = [...this.cabs.values()].find((q) => q.user === c.userId);
    if (j && (j.zone ? c.zone.split('#')[0] !== j.zone.split('#')[0] : isWorldZone(c.zone))) this.hub.run(c.userId, this.quitJob(c.userId));
    else if (j) { if (j.zone) j.zone = c.zone; this.hub.send(c.userId, { t: 'job', job: j.view }); }
    if (cab) this.hub.send(c.userId, { t: 'cab', cab: cab.view });
  }
  disconnected(c: Client): void {
    const r = this.courses.get(c.userId);
    if (r) { this.courses.delete(c.userId); if (r.loan) this.hub.removeVehicle(r.loan); const v = c.seat && this.hub.vehicles.get(c.seat); if (v) v.zone = this.hub.pickCity(); c.zone = 'city'; }
    const cab = [...this.cabs.values()].find((q) => q.user === c.userId);
    if (cab) { // mid-ride disconnect: no charge, and the player wakes up safely at the kerb
      if (cab.view.status === 'riding') { const k = kerb(c.pose[0], c.pose[2]); c.pose = [k[0], 0, k[1], 0]; }
      this.closeCab(cab, 'cancelled', 0);
    }
  }
  zoneChanged(c: Client, force = false): void {
    const r = this.courses.get(c.userId);
    if (r && (force || (r.def.kind === 'foot' ? !isCityZone(c.zone) : !c.zone.startsWith('race:')))) this.endCourse(c, false);
    const j = this.jobs.get(c.userId);
    if (j && (j.zone ? j.zone !== c.zone : isWorldZone(c.zone) || (j.def.kind === 'stations' && j.def.zone !== c.zone))) this.hub.run(c.userId, this.quitJob(c.userId));
  }

  // ------------------------------------------------------------ jobs
  async startJob(userId: string, id: string): Promise<JobView> {
    const c = this.client(userId), def = JOBS.find((j) => j.id === id);
    if (!def) throw missing('That job');
    if (this.jobs.has(userId)) throw conflict('JOB_ACTIVE', 'Finish or leave your current shift first.');
    if (this.courses.has(userId) || c.seat) throw conflict('BUSY', 'Finish what you are doing first.');
    const geo = id === 'courier' ? this.hub.geos.get(c.zone) : undefined;
    if (!geo && ((def.zone === 'city' ? !c.zone.startsWith('city') : def.zone !== c.zone) || !at(c, def.x, def.z, 6))) throw bad('TOO_FAR', `Go to the ${def.name} sign to start.`);
    await requireLevel(this.hub.db, userId, def.minLevel, def.name);
    const wait = await this.hub.cache.getMany([`jobcd:${userId}`]);
    if (wait[0]) throw conflict('COOLDOWN', 'Take a short breather before your next shift.');
    const total = def.kind === 'stations' ? def.orders : def.stops;
    const view: JobView = { job: id, name: def.name, step: 0, total, earned: 0, endsAt: Date.now() + (def.kind === 'stations' ? 6 : 12) * 60000 };
    const run: JobRun = { def, view, zone: geo ? c.zone : undefined, clean: true, runId: randomUUID(), busy: false };
    this.nextStep(run, c);
    if (def.kind === 'route' && def.vehicle) {
      const v = await this.loan(c, 'car-taxi', c.zone, [60, 0, 32.4, -Math.PI / 2], 'City Taxi');
      view.vehicle = v.id;
      this.hub.seat(c, v, true);
    }
    this.jobs.set(userId, run);
    this.hub.send(userId, { t: 'job', job: view });
    return view;
  }
  private async loan(c: Client, item: string, zone: string, pose: Pose, label: string): Promise<Veh> {
    const it = (await this.hub.db.one('SELECT metadata FROM catalogue_items WHERE id=$1', [item]))!;
    const id = `loan-${randomUUID()}`;
    return this.hub.addVehicle({ id, zone, pose, controller: c.userId, meta: it.metadata as VehicleMeta, info: { id, item, custom: {}, label, kind: 'loan' } });
  }
  private nextStep(run: JobRun, c: Client): void {
    const { def, view } = run;
    run.clean = true;
    if (def.kind === 'stations') { const r = pick(def.recipes); view.ticket = { name: r.name, seq: r.seq, done: 0 }; return; }
    const geo = run.zone ? this.hub.geos.get(run.zone) : undefined;
    if (geo) { // a real address: a named place close to a street, or any street nearby
      const ok = (x: number, z: number) => { const d = Math.hypot(x - c.pose[0], z - c.pose[2]); return d > 60 && d < 320; }, l = geo.pois.filter((p) => ok(p.x, p.z) && p.name !== view.target?.name);
      for (let i = 0; i < 12 && l.length; i++) { const p = pick(l), s = geo.street(p.x, p.z, { max: 30 }); if (s && ok(s.x, s.z)) { view.target = { name: p.name, x: s.x, z: s.z, what: 'Deliver the parcel' }; return; } }
      const a = Math.random() * 6.28, s = geo.street(c.pose[0] + Math.sin(a) * 180, c.pose[2] + Math.cos(a) * 180, { free: ok }) ?? (view.step ? geo.street(c.pose[0], c.pose[2], { min: 40 }) : null); if (!s) throw bad('NO_ADDRESS', 'There are no addresses to deliver to around here. Try a busier place.');
      view.target = { name: geo.streetName(s.x, s.z) || 'a nearby address', x: s.x, z: s.z, what: 'Deliver the parcel' }; return;
    }
    const far = ADDRESSES.filter((a) => a.name !== view.target?.name && Math.hypot(a.x - c.pose[0], a.z - c.pose[2]) > (def.vehicle ? 60 : 25));
    const a = pick(far.length ? far : ADDRESSES);
    const [x, z] = def.vehicle ? (() => { const s = snapToRoad(a.x, a.z); return [s.x, s.z]; })() : [a.x, a.z];
    view.target = { name: a.name, x, z, what: def.vehicle ? (view.step % 2 === 0 ? 'Pick up a passenger' : 'Drop off') : 'Deliver the parcel' };
  }
  async act(userId: string, station: string): Promise<JobView | null> {
    const run = this.jobs.get(userId), c = this.client(userId);
    if (!run) throw conflict('NO_JOB', 'You are not on a shift.');
    if (run.busy) return run.view;
    const { def, view } = run;
    if (def.kind === 'route') {
      if (def.vehicle || !at(c, view.target!.x, view.target!.z, 5)) throw bad('TOO_FAR', 'You are not at the delivery address yet.');
      return this.stepDone(run, c);
    }
    const s = def.stations.find((q) => q.id === station), t = view.ticket!;
    if (!s) throw missing('That station');
    if (c.zone !== def.zone || !at(c, s.x, s.z, 3.4)) throw bad('TOO_FAR', `Move closer to ${s.label}.`);
    if (t.seq[t.done] !== station) {
      t.done = 0; run.clean = false;
      this.hub.send(userId, { t: 'job', job: view });
      throw bad('WRONG_STEP', 'Not quite. Start this one again, there is no rush.');
    }
    t.done++;
    if (t.done === t.seq.length) return this.stepDone(run, c);
    this.hub.send(userId, { t: 'job', job: view });
    return view;
  }
  private async stepDone(run: JobRun, c: Client): Promise<JobView | null> {
    const { def, view } = run;
    view.step++;
    view.earned += Math.round(def.pay / view.total) + (run.clean ? Math.round(def.tip / view.total) : 0);
    if (view.step >= view.total) { await this.finishJob(c.userId, run, true); return null; }
    this.nextStep(run, c);
    this.hub.send(c.userId, { t: 'job', job: view });
    return view;
  }
  private async finishJob(userId: string, run: JobRun, full: boolean): Promise<void> {
    if (run.busy) return;
    run.busy = true;
    this.jobs.delete(userId);
    await this.hub.cache.set(`jobcd:${userId}`, '1', ECONOMY.jobCooldownSec);
    const paid = await this.hub.db.tx(async (t) => {
      const vc = await reward(t, userId, { vc: run.view.earned, xp: full ? 30 : 0, rep: full ? 1 : 0 }, 'job', run.def.id, `job:${run.runId}`);
      if (full) await record(t, userId, 'job.complete', run.def.id);
      return vc;
    });
    if (run.view.vehicle) this.hub.removeVehicle(run.view.vehicle);
    this.hub.send(userId, { t: 'job', job: null });
    this.hub.send(userId, { t: 'toast', kind: full ? 'good' : 'info', title: full ? `Shift complete: ${run.def.name}` : 'Shift ended', text: paid ? `You were paid ${paid} VC.` : full ? 'XP earned.' : 'No orders were finished.' });
  }
  async quitJob(userId: string): Promise<void> {
    const run = this.jobs.get(userId);
    if (run) await this.finishJob(userId, run, false);
  }

  // ------------------------------------------------------------ courses
  async startCourse(userId: string, id: string): Promise<CourseView> {
    const c = this.client(userId), def = COURSES.find((q) => q.id === id);
    if (!def) throw missing('That course');
    if (this.courses.has(userId)) this.endCourse(c, false);
    if (this.jobs.has(userId)) throw conflict('BUSY', 'Finish your shift first.');
    if (!isCityZone(c.zone) || !at(c, def.start.x, def.start.z, 24)) throw bad('TOO_FAR', `Go to the ${def.kind === 'drive' ? 'Ridgeline Circuit' : 'Skyline Parkour'} start first.`);
    await requireLevel(this.hub.db, userId, def.minLevel, def.name);
    const run: CourseRun = { def, runId: randomUUID(), view: { id, next: 0, total: def.points.length, startedAt: Date.now() + 3000, endsAt: Date.now() + 3000 + def.timeLimit * 1000 } };
    const start: Pose = [def.start.x, 0, def.start.z, def.start.yaw];
    if (def.kind === 'drive') {
      const zone = `race:${userId}`; // own instance: no traffic and nobody to hit
      let v = c.seat ? this.hub.vehicles.get(c.seat) : undefined;
      if (v && (v.auto || v.driver !== userId)) throw conflict('BUSY', 'Finish your ride first.');
      if (id === 'driving-school' || !v) {
        if (id !== 'driving-school') throw bad('NEED_VEHICLE', 'Bring your own or a rented car to the start line.');
        this.hub.standUp(c);
        v = await this.loan(c, 'car-tutor', zone, start, 'Driving School Car');
        run.loan = v.id;
      }
      this.hub.standUp(c);
      this.hub.move(c, zone, start);
      v.zone = zone; v.pose = start; v.version++;
      this.hub.seat(c, v, true);
    }
    this.courses.set(userId, run);
    this.hub.send(userId, { t: 'course', course: run.view });
    return run.view;
  }
  quitCourse(userId: string): void { const c = this.hub.clients.get(userId); if (c) this.endCourse(c, false); }
  private endCourse(c: Client, finished: boolean): void {
    const run = this.courses.get(c.userId);
    if (!run) return;
    this.courses.delete(c.userId);
    const ms = Date.now() - run.view.startedAt;
    const settle = finished ? this.payCourse(c.userId, run, ms) : Promise.resolve({ reward: 0, best: false });
    this.hub.run(c.userId, settle.then((r) => this.hub.send(c.userId, { t: 'course', course: null, result: { finished, ms, ...r } })));
    if (c.zone.startsWith('race:')) {
      const v = c.seat ? this.hub.vehicles.get(c.seat) : undefined;
      const city = this.hub.pickCity();
      this.hub.standUp(c);
      if (run.loan) this.hub.removeVehicle(run.loan);
      else if (v) { v.zone = city; v.pose = [152, 0, 33, Math.PI / 2]; v.version++; }
      this.hub.move(c, city, [163, 0, 18, 1.2]);
    }
  }
  private async payCourse(userId: string, run: CourseRun, ms: number): Promise<{ reward: number; best: boolean }> {
    const first = (await this.hub.cache.hit(`course:${userId}:${run.def.id}`, ECONOMY.courseRewardCooldownSec)) === 1;
    return this.hub.db.tx(async (t) => {
      const stat = `best:${run.def.id}`;
      const prev = Number((await t.one('SELECT value FROM player_stats WHERE user_id=$1 AND stat=$2', [userId, stat]))?.value ?? 0);
      const best = !prev || ms < prev;
      if (best) await t.exec('INSERT INTO player_stats(user_id,stat,value) VALUES ($1,$2,$3) ON CONFLICT (user_id,stat) DO UPDATE SET value=EXCLUDED.value', [userId, stat, ms]);
      const vc = first ? await reward(t, userId, { vc: ECONOMY.courseReward[run.def.id], xp: 30 }, 'course', run.def.id, `course:${run.runId}`) : 0;
      await record(t, userId, 'course.finish', run.def.id);
      return { reward: vc, best };
    });
  }

  // ------------------------------------------------------------ cabs
  quote(userId: string, destination: string) {
    const c = this.client(userId);
    if (!c.zone.startsWith('city')) throw bad('NOT_IN_CITY', 'Step outside to book a cab.');
    const d = LANDMARKS.find((l) => l.id === destination) ?? ADDRESSES.find((a) => a.id === destination);
    if (!d) throw missing('That destination');
    const pickup = kerb(c.pose[0], c.pose[2]), drop = kerb(d.x, d.z);
    const path = findRoute(pickup, drop), metres = pathLength(path);
    if (metres < 40) throw bad('TOO_CLOSE', `${d.name} is just around the corner. You can walk it.`);
    return { destination: d.name, pickup, drop, path, metres: Math.round(metres), options: CAB_CLASSES.map((k) => ({ id: k.id, name: k.name, blurb: k.blurb, fare: cabFare(k.id, metres), seconds: Math.round(metres / k.speed) })) };
  }
  async bookCab(userId: string, destination: string, cls: string): Promise<CabView> {
    const c = this.client(userId), k = CAB_CLASSES.find((q) => q.id === cls);
    if (!k) throw missing('That cab class');
    await requireLevel(this.hub.db, userId, 2, 'The cab service');
    const q = this.quote(userId, destination), fare = cabFare(cls, q.metres);
    if ([...this.cabs.values()].some((x) => x.user === userId)) throw conflict('CAB_ACTIVE', 'You already have a cab on the way.');
    if (c.seat) throw bad('IN_VEHICLE', 'Get out of your vehicle first.');
    const w = await this.hub.db.one('SELECT earned_balance FROM wallets WHERE user_id=$1', [userId]);
    if (w!.earned_balance < fare) throw bad('INSUFFICIENT_FUNDS', `This trip costs ${fare} VC.`);
    if (this.cabs.size >= this.cabCapacity) throw new AppError(503, 'NO_DRIVER', 'No cab is free right now. You have not been charged.');
    const s = snapToRoad(...q.pickup);
    const from = [ROAD_NODES[s.a], ROAD_NODES[s.b]].sort((a, b) => Math.hypot(b.x - s.x, b.z - s.z) - Math.hypot(a.x - s.x, a.z - s.z))[0];
    const approach: Vec2[] = [[from.x, from.z], [s.x, s.z]], now = Date.now();
    const trip = (await this.hub.db.one('INSERT INTO cab_trips(user_id,destination,cab_class,fare,status) VALUES ($1,$2,$3,$4,\'arriving\') RETURNING id', [userId, destination, cls, fare]))!;
    const vid = `cab-${trip.id}`, p = alongPath(approach, 0);
    this.hub.addVehicle({ id: vid, zone: c.zone, pose: [p.x, 0, p.z, p.yaw], auto: true, controller: userId, meta: { body: k.body, topSpeed: 20, accel: 5, handling: 1, color: '#f2c14e', rentPerHour: 0, deposit: 0, seats: 4 }, info: { id: vid, item: 'car-taxi', custom: { body: k.body, paint: cls === 'lux' ? '#15161a' : '#f2c14e' }, label: `${k.name} cab`, kind: 'cab' } });
    const view: CabView = { id: trip.id, status: 'arriving', cls, fare, destination: q.destination, pickup: q.pickup, drop: q.drop, path: q.path, vehicle: vid, readyAt: now + (pathLength(approach) / k.speed) * 1000 };
    this.cabs.set(trip.id, { view, approach, approachStart: now, user: userId, zone: c.zone, speed: k.speed, length: pathLength(q.path) });
    this.hub.send(userId, { t: 'cab', cab: view });
    return view;
  }
  cancelCab(userId: string): { charged: 0 } {
    const cab = [...this.cabs.values()].find((q) => q.user === userId);
    if (!cab) throw missing('Your cab');
    if (cab.view.status === 'riding') throw conflict('ON_TRIP', 'You are already on your way. Use "Leave cab" to get out early.');
    this.closeCab(cab, 'cancelled', 0);
    return { charged: 0 };
  }
  async boardCab(c: Client, v: Veh): Promise<void> {
    const cab = this.cabs.get(v.id.slice(4));
    if (!cab || cab.user !== c.userId) throw denied('This cab is waiting for someone else.', 'NOT_YOUR_CAB');
    if (cab.view.status !== 'waiting') throw bad('NOT_READY', 'Your cab is still pulling up.');
    cab.view.status = 'riding'; cab.view.startedAt = Date.now(); cab.view.endsAt = Date.now() + (cab.length / cab.speed) * 1000;
    this.hub.seat(c, v, false);
    this.hub.send(c.userId, { t: 'cab', cab: cab.view });
  }
  endCabEarly(c: Client): Promise<void> {
    const cab = [...this.cabs.values()].find((q) => q.user === c.userId && q.view.status === 'riding');
    return cab ? this.arrive(cab, Math.min(1, (Date.now() - cab.view.startedAt!) / (cab.view.endsAt! - cab.view.startedAt!))) : Promise.resolve();
  }
  /** Charges at the end of the ride: the full quoted fare, or the travelled share when leaving early. */
  private async arrive(cab: CabRun, share: number): Promise<void> {
    const c = this.hub.clients.get(cab.user);
    const v = this.hub.vehicles.get(cab.view.vehicle);
    if (!this.cabs.delete(cab.view.id)) return;
    if (c) { this.hub.standUp(c); const k = share >= 1 ? cab.view.drop : kerb(v!.pose[0] + 0.5, v!.pose[2] + 7); c.pose = [k[0], 0, k[1], c.pose[3]]; this.hub.send(cab.user, { t: 'fix', pose: c.pose, reason: 'arrived' }); }
    this.hub.removeVehicle(cab.view.vehicle);
    const fare = Math.max(1, Math.round(cab.view.fare * share));
    const charge = (amount: number) => this.hub.db.tx(async (t) => {
      if (amount) await post(t, cab.user, -amount, 'cab', cab.view.id, `cab:${cab.view.id}`);
      await t.exec('UPDATE cab_trips SET status=\'completed\', charged=$2, completed_at=now() WHERE id=$1', [cab.view.id, amount]);
      if (share >= 1) await record(t, cab.user, 'cab.complete', cab.view.cls);
    });
    let charged = fare;
    try { await charge(fare); } catch (e) {
      if (!(e instanceof AppError) || e.code !== 'INSUFFICIENT_FUNDS') throw e;
      charged = 0; await charge(0); await audit(this.hub.db, cab.user, 'anomaly.cab_unpaid', cab.view.id, { fare }); // spent mid-ride: waive it rather than create debt
    }
    this.hub.send(cab.user, { t: 'cab', cab: null });
    this.hub.send(cab.user, { t: 'toast', kind: 'good', title: share >= 1 ? `Arrived: ${cab.view.destination}` : 'Trip ended early', text: `Fare: ${charged} VC` });
  }
  private closeCab(cab: CabRun, status: string, charged: number): void {
    this.cabs.delete(cab.view.id);
    this.hub.removeVehicle(cab.view.vehicle);
    this.hub.run(cab.user, this.hub.db.exec('UPDATE cab_trips SET status=$2, charged=$3, completed_at=now() WHERE id=$1', [cab.view.id, status, charged]));
    this.hub.send(cab.user, { t: 'cab', cab: null });
  }

  // ------------------------------------------------------------ hoops & events
  async throwBall(userId: string, p: V3, v: V3): Promise<{ scored: boolean; reward: number }> {
    const c = this.client(userId);
    if (!isCityZone(c.zone) || !at(c, HOOP.x, HOOP.z, 14)) throw bad('TOO_FAR', 'Head to the hoop in Greenleaf Park.');
    if (c.pose[2] > HOOP.throwZ + 0.9) throw bad('OVER_THE_LINE', 'Throw from behind the line.');
    if (Math.hypot(p[0] - c.pose[0], p[2] - c.pose[2]) > 2.5 || p[1] > 2.8 || p[1] < 0 || Math.hypot(...v) > 14) throw bad('INVALID_THROW', 'That throw did not register.');
    await requireLevel(this.hub.db, userId, 2, 'Mini-games');
    if ((await this.hub.cache.hit(`throw:${userId}`, 2)) > 2) throw new AppError(429, 'RATE_LIMITED', 'Wait for the ball to come back.');
    const { scored } = simulateThrow(p, v);
    if (!scored) return { scored, reward: 0 };
    const k = `hoop:${dayKey()}`;
    return this.hub.db.tx(async (t) => {
      const paid = Number((await t.one('SELECT value FROM player_stats WHERE user_id=$1 AND stat=$2 FOR UPDATE', [userId, k]))?.value ?? 0);
      const due = Math.min(ECONOMY.hoopReward, ECONOMY.hoopDailyCap - paid);
      const vc = due > 0 ? await reward(t, userId, { vc: due, xp: 2 }, 'hoop', null as never, `hoop:${randomUUID()}`) : 0;
      if (vc) await t.exec('INSERT INTO player_stats(user_id,stat,value) VALUES ($1,$2,$3) ON CONFLICT (user_id,stat) DO UPDATE SET value=player_stats.value+EXCLUDED.value', [userId, k, vc]);
      await record(t, userId, 'hoop.score');
      const n = Number((await t.one('SELECT value FROM player_stats WHERE user_id=$1 AND stat=\'hoop.score\'', [userId]))!.value);
      if (n % 5 === 0) await record(t, userId, 'hoop.game');
      return { scored, reward: vc };
    });
  }
  observeEvent(c: Client, now: number): void {
    const e = eventNow(now);
    if (!e || !at(c, PLAZA_EVENT.x, PLAZA_EVENT.z, PLAZA_EVENT.r)) { c.eventSec = 0; return; }
    if (++c.eventSec !== 20) return;
    const key = `event:${e.event.id}:${new Date(now).toISOString().slice(0, 13)}`;
    this.hub.run(c.userId, this.hub.db.tx(async (t) => {
      if (!(await t.exec('INSERT INTO discoveries(user_id,kind,ref) VALUES ($1,\'event\',$2) ON CONFLICT DO NOTHING', [c.userId, key]))) return;
      await reward(t, c.userId, { vc: ECONOMY.eventReward, xp: 25, rep: 1 }, 'event', e.event.id, key);
      await record(t, c.userId, 'event.attend', e.event.id);
      t.after(() => this.hub.send(c.userId, { t: 'toast', kind: 'good', title: `Thanks for joining ${e.event.name}`, text: `+${ECONOMY.eventReward} VC` }));
    }));
  }

  // ------------------------------------------------------------ tick
  tick(now: number): void {
    for (const cab of [...this.cabs.values()]) {
      const v = this.hub.vehicles.get(cab.view.vehicle), c = this.hub.clients.get(cab.user);
      if (!v) continue;
      if (cab.view.status === 'arriving') {
        const p = alongPath(cab.approach, ((now - cab.approachStart) / 1000) * cab.speed);
        v.pose = [p.x, 0, p.z, p.yaw]; v.speed = cab.speed; v.version++;
        if (now >= cab.view.readyAt) { v.speed = 0; cab.view.status = 'waiting'; cab.view.readyAt = now; this.hub.send(cab.user, { t: 'cab', cab: cab.view }); this.hub.send(cab.user, { t: 'toast', kind: 'info', title: 'Your cab is here', text: 'Walk up to it and get in.' }); }
      } else if (cab.view.status === 'waiting') {
        if (now - cab.view.readyAt > 120000) { this.closeCab(cab, 'cancelled', 0); this.hub.send(cab.user, { t: 'toast', kind: 'info', title: 'Your cab left', text: 'You have not been charged.' }); }
      } else {
        const p = alongPath(cab.view.path, ((now - cab.view.startedAt!) / 1000) * cab.speed);
        v.pose = [p.x, 0, p.z, p.yaw]; v.speed = cab.speed; v.version++;
        if (c) { c.pose = [p.x, 0, p.z, p.yaw]; c.version++; }
        if (now >= cab.view.endsAt!) this.hub.run(cab.user, this.arrive(cab, 1));
      }
    }
    for (const [u, r] of [...this.courses]) {
      const c = this.hub.clients.get(u);
      if (!c) { this.courses.delete(u); continue; }
      if (now > r.view.endsAt) { this.endCourse(c, false); continue; }
      const [x, y, z] = r.def.points[r.view.next];
      if (now >= r.view.startedAt && at(c, x, z, r.def.radius) && (r.def.kind === 'drive' ? !!c.seat : c.pose[1] > y - 0.5)) {
        r.view.next++;
        if (r.view.next >= r.view.total) this.endCourse(c, true);
        else this.hub.send(u, { t: 'course', course: r.view });
      }
    }
    for (const [u, j] of [...this.jobs]) {
      if (now > j.view.endsAt) { this.hub.run(u, this.quitJob(u)); continue; }
      const c = this.hub.clients.get(u);
      if (!c || j.busy || j.def.kind !== 'route' || !j.def.vehicle || c.seat !== j.view.vehicle) continue;
      const v = this.hub.vehicles.get(c.seat!);
      if (v && Math.abs(v.speed) < 1.5 && at(c, j.view.target!.x, j.view.target!.z, 9)) this.hub.run(u, this.stepDone(j, c));
    }
  }
}
