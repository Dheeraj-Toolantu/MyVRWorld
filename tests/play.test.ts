import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idealThrow, simulateThrow } from '../shared/hoop.ts';
import { ACHIEVEMENTS, LEVELS, MISSIONS } from '../shared/progression.ts';
import { ADDRESSES, BUILDINGS, COURSES, CITY_SOLIDS, HOOP, JOBS, LANDMARKS, NPCS, PARKING, ROAD_X, ROAD_Z, doorOf, findRoute, insideSolid, pathLength, type StationJob } from '../shared/world.ts';
import { cleanText } from '../server/text.ts';
import { Player, sleep, until, world, type World } from './helpers.ts';

let w: World;
beforeAll(async () => { w = await world(); });
afterAll(() => w.close());

describe('world data', () => {
  it('has the scope the PRD asks for', () => {
    expect(BUILDINGS.length).toBeGreaterThanOrEqual(20);
    const inside = new Set(BUILDINGS.map((b) => b.interior).filter(Boolean));
    expect(inside.size + 1).toBeGreaterThanOrEqual(5);
  });
  it('keeps every building off the road, and every point of interest reachable', () => {
    for (const b of BUILDINGS) {
      for (const x of ROAD_X) expect(Math.abs(b.x - x), `${b.id} on road ${x}`).toBeGreaterThan(b.w / 2 + 5);
      for (const z of ROAD_Z) expect(Math.abs(b.z - z), `${b.id} on road ${z}`).toBeGreaterThan(b.d / 2 + 5);
      const d = doorOf(b); expect(insideSolid(d.x, 0, d.z, -0.3), `${b.id} door`).toBe(false);
    }
    for (const p of [...ADDRESSES, ...LANDMARKS.filter((l) => l.id !== 'beacon'), ...NPCS.filter((n) => n.zone === 'city'), ...PARKING.flatMap((q) => q.spots)]) expect(insideSolid(p.x, 0, p.z, -0.3)).toBe(false);
    for (const a of ADDRESSES) for (const l of LANDMARKS) expect(pathLength(findRoute([a.x, a.z], [l.x, l.z]))).toBeLessThan(700);
    expect(CITY_SOLIDS.length).toBeGreaterThan(40);
  });
  it('mission, level and achievement data is consistent', () => {
    expect(new Set(MISSIONS.map((m) => m.id)).size).toBe(MISSIONS.length);
    for (let i = 1; i < LEVELS.length; i++) { expect(LEVELS[i].xp).toBeGreaterThan(LEVELS[i - 1].xp); expect(LEVELS[i].level).toBe(i + 1); }
    for (const l of LEVELS) for (const r of l.reqs) if (r.stat.startsWith('mission:')) expect(MISSIONS.some((m) => `mission:${m.id}` === r.stat)).toBe(true);
    expect(ACHIEVEMENTS.length).toBeGreaterThanOrEqual(6);
  });
  it('masks slurs, links and contact details', () => {
    expect(cleanText('see https://x.test now')).toBe('see [link removed] now');
    expect(cleanText('call 98765 432 10 99 or a@b.co')).not.toMatch(/\d{5}|@/);
    expect(cleanText('sh1t happens')).toBe('**** happens');
    expect(cleanText('Scunthorpe classic assassin')).toContain('classic assassin');
  });
});

describe('movement authority', () => {
  it('accepts walking, rejects speed hacks and walls, and supports return to a safe spawn', async () => {
    const p = await Player.create(w, { online: true }), c = () => w.ctx.hub.clients.get(p.id)!;
    p.place(-10, 20);
    for (let i = 1; i <= 10; i++) { p.send({ t: 'move', p: [-10 + i * 0.4, 0, 20, 0], a: 1 }); await sleep(60); }
    await until(() => Math.abs(c().pose[0] + 6) < 0.01, 'walk');
    p.send({ t: 'move', p: [60, 0, 20, 0], a: 1 });
    await until(() => p.got('fix').some((f) => f.reason === 'movement'), 'correction');
    expect(c().pose[0]).toBeCloseTo(-6);
    p.place(0, -52); p.send({ t: 'move', p: [0, 0, -56, 0], a: 1 });
    await until(() => p.got('fix').length >= 2, 'wall correction');
    p.send({ t: 'respawn' });
    await until(() => p.got('zone').length, 'respawn');
    expect(p.pose[0]).toBeCloseTo(-50.5);
    await p.disconnect();
  });
  it('doors only open up close, and position is restored after a disconnect', async () => {
    const p = await Player.create(w, { online: true });
    p.send({ t: 'leave' }); await until(() => p.zone.startsWith('city'), 'outside');
    p.send({ t: 'enter', zone: 'in:mall' });
    await until(() => p.got('denied').some((d) => d.code === 'NOT_AT_DOOR'), 'too far');
    p.place(58, -5); p.send({ t: 'enter', zone: 'in:mall' });
    await until(() => p.zone === 'in:mall', 'mall');
    await p.disconnect(); await p.connect();
    expect(p.zone).toBe('in:mall');
    await p.disconnect();
  });
});

describe('vehicles', () => {
  it('TC-07: a rented car cannot be rented again, and the loser is not charged', async () => {
    const [a, b] = await Promise.all([1, 2].map(() => Player.create(w, { level: 2, vc: 1000 })));
    const car = (await a.api('GET', '/vehicles/rentals')).body.vehicles[0];
    const rs = await Promise.all([a, b].map((p) => p.api('POST', `/vehicles/${car.id}/rent`, { hours: 2 })));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await Promise.all([a, b].map((p) => p.balance()))).sort()).toEqual([1300 - 80 - 60, 1300]);
    const winner = rs[0].status === 200 ? a : b, loser = winner === a ? b : a;
    expect((await loser.api('POST', `/vehicles/${car.id}/return`, {})).status).toBe(403);
    expect((await winner.api('POST', `/vehicles/${car.id}/return`, {})).body).toEqual({ depositReturned: 60, feeRefunded: 80 });
    expect(await winner.balance()).toBe(1300);
  });
  it('buy, take out, drive, and store', async () => {
    const p = await Player.create(w, { level: 4, vc: 3000, online: true }), q = await Player.create(w, { online: true });
    const id = (await p.api('POST', '/wallet/purchase', { itemId: 'car-pebble' })).body.grantedId;
    p.place(0, 20);
    expect((await p.api('POST', `/vehicles/${id}/spawn`, {})).body.error.code).toBe('NOT_AT_PARKING');
    p.place(62, -41); q.place(62, -41);
    expect((await q.api('POST', `/vehicles/${id}/spawn`, {})).body.error.code).toBe('NOT_OWNER');
    expect((await p.api('POST', `/vehicles/${id}/spawn`, {})).status).toBe(200);
    q.send({ t: 'veh.enter', id }); await until(() => q.got('denied').some((d) => d.code === 'NOT_OWNER'), 'theft refused');
    p.send({ t: 'veh.enter', id }); await until(() => p.got('seat').length, 'seat');
    const v = w.ctx.hub.vehicles.get(id)!, x0 = v.pose[0];
    for (let i = 1; i <= 8; i++) { p.send({ t: 'move', p: [x0 + i, 0, v.pose[2], 0], a: 0, veh: { id, p: [x0 + i, 0, -36, 0], s: 8 } }); await sleep(60); }
    await until(() => v.pose[0] > x0 + 7, 'drive');
    p.send({ t: 'move', p: [0, 0, 0, 0], a: 0, veh: { id, p: [-100, 0, 95, 0], s: 8 } });
    await until(() => p.got('fix').some((f) => f.reason === 'vehicle'), 'vehicle teleport refused');
    p.send({ t: 'move', p: [0, 0, 0, 0], a: 0, veh: { id, p: [...v.pose], s: 0 } });
    p.send({ t: 'veh.exit' }); await until(() => p.got('seat').at(-1)?.veh === null, 'exit');
    expect((await p.api('POST', `/vehicles/${id}/store`, {})).status).toBe(200);
    expect(w.ctx.hub.vehicles.has(id)).toBe(false);
    await p.disconnect(); await q.disconnect();
  });
  it('driving school runs in its own instance and validates every gate in order', async () => {
    const p = await Player.create(w, { level: 2, online: true });
    p.place(166, 20);
    expect((await p.api('POST', '/courses/driving-school/start', {})).status).toBe(200);
    expect(p.zone).toBe(`race:${p.id}`);
    const c = w.ctx.hub.clients.get(p.id)!, v = w.ctx.hub.vehicles.get(c.seat!)!, run = w.ctx.hub.act.courses.get(p.id)!;
    run.view.startedAt = Date.now() - 30000;
    const gates = COURSES[0].points;
    v.pose = [gates[3][0], 0, gates[3][2], 0]; c.pose = [...v.pose]; await sleep(250);
    expect(run.view.next).toBe(0); // skipping ahead does nothing
    for (const g of gates) { v.pose = [g[0], 0, g[2], 0]; c.pose = [...v.pose]; await sleep(130); }
    const r = await until(() => p.got('course').find((m) => m.result), 'result');
    expect(r.result).toMatchObject({ finished: true, reward: 40, best: true });
    expect(p.zone.startsWith('city')).toBe(true);
    expect((await p.inv()).some((i) => i.itemId === 'decal-safe')).toBe(true);
    await p.disconnect();
  });
});

describe('cabs', () => {
  it('TC-08: no driver means no charge, and the player can retry', async () => {
    const p = await Player.create(w, { level: 2, online: true });
    p.place(-45, 0);
    w.ctx.hub.act.cabCapacity = 0;
    const r = await p.api('POST', '/cab/book', { destination: 'velora', cabClass: 'hop' });
    expect([r.status, r.body.error.code]).toEqual([503, 'NO_DRIVER']);
    expect(await p.balance()).toBe(300);
    w.ctx.hub.act.cabCapacity = 16;
    expect((await p.api('POST', '/cab/book', { destination: 'velora', cabClass: 'hop' })).status).toBe(200);
    expect((await p.api('POST', '/cab/cancel', {})).body).toEqual({ charged: 0 });
    expect(await p.balance()).toBe(300);
    await p.disconnect();
  });
  it('charges the quoted fare once, on arrival', async () => {
    const p = await Player.create(w, { level: 2, online: true });
    p.place(-50, 0);
    const q = (await p.api('POST', '/cab/quote', { destination: 'velora' })).body, fare = q.options[0].fare;
    const cab = (await p.api('POST', '/cab/book', { destination: 'velora', cabClass: 'hop' })).body;
    const run = w.ctx.hub.act.cabs.get(cab.id)!;
    run.view.readyAt = Date.now();
    await until(() => run.view.status === 'waiting', 'pickup');
    const v = w.ctx.hub.vehicles.get(cab.vehicle)!;
    p.place(v.pose[0], v.pose[2] + 2);
    p.send({ t: 'veh.enter', id: cab.vehicle });
    await until(() => run.view.status === 'riding', 'riding');
    expect(await p.balance()).toBe(300);
    run.view.startedAt = Date.now() - 60000; run.view.endsAt = Date.now();
    await until(() => p.got('toast').some((t) => t.title.startsWith('Arrived')), 'arrival');
    expect(await p.balance()).toBe(300 - fare);
    await p.disconnect();
  });
  it('a disconnect mid-ride is not charged', async () => {
    const p = await Player.create(w, { level: 2, online: true });
    p.place(-50, 0);
    const cab = (await p.api('POST', '/cab/book', { destination: 'orbit', cabClass: 'hop' })).body, run = w.ctx.hub.act.cabs.get(cab.id)!;
    run.view.readyAt = Date.now(); await until(() => run.view.status === 'waiting', 'pickup');
    const v = w.ctx.hub.vehicles.get(cab.vehicle)!; p.place(v.pose[0], v.pose[2] + 2);
    p.send({ t: 'veh.enter', id: cab.vehicle }); await until(() => run.view.status === 'riding', 'riding');
    await p.disconnect(); await p.connect();
    expect(p.zone.startsWith('city')).toBe(true);
    expect(await p.balance()).toBe(300);
    await p.disconnect();
  });
});

describe('missions and progression', () => {
  const play = (p: Player, e: string, v?: string, n = 1) => w.db.tx(async (t) => (await import('../server/progress.ts')).record(t, p.id, e, v, n));
  it('TC-10: a reward is granted once, even when claims race', async () => {
    const p = await Player.create(w);
    expect((await p.api('POST', '/missions/first-day/claim', {})).body.error.code).toBe('NOT_COMPLETE');
    await play(p, 'landmark.visit', 'beacon'); await play(p, 'npc.greet', 'mira'); await play(p, 'zone.enter', 'in:mall');
    const rs = await Promise.all([1, 2, 3, 4].map(() => p.api('POST', '/missions/first-day/claim', {})));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await p.balance()).toBe(550);
    expect((await p.inv()).filter((i) => i.itemId === 'hat-firststeps')).toHaveLength(1);
  });
  it('client claims of completion are ignored', async () => {
    const p = await Player.create(w);
    expect((await p.api('POST', '/me/seen', { what: 'npc.greet' })).status).toBe(400);
    expect((await p.api('POST', '/missions/intro-work/claim', { progress: 99 })).status).toBe(409);
  });
  it('levels need both XP and varied activity', async () => {
    const p = await Player.create(w);
    await w.db.exec('UPDATE player_profiles SET xp=5000 WHERE user_id=$1', [p.id]);
    await play(p, 'move');
    expect((await p.api('GET', '/me')).body.level).toBe(1);
    await p.api('POST', '/me/skip-tutorial', {}); await p.api('POST', '/me/seen', { what: 'safety.read' });
    expect((await p.api('POST', '/missions/tutorial/claim', {})).status).toBe(200);
    for (const id of ['intro-look', 'intro-work', 'intro-sights']) await p.api('POST', `/missions/${id}/accept`, {});
    await play(p, 'item.equip', 'new'); await play(p, 'job.complete', 'courier');
    for (const l of ['beacon', 'pond', 'pier']) await play(p, 'landmark.visit', l);
    for (const id of ['intro-look', 'intro-work', 'intro-sights']) expect((await p.api('POST', `/missions/${id}/claim`, {})).status).toBe(200);
    expect((await p.api('GET', '/me')).body.level).toBe(2);
  });
  it('expired dailies stop progressing but stay claimable if they were finished', async () => {
    const p = await Player.create(w), daily = (await p.api('GET', '/missions')).body.missions.find((m: { cadence: string }) => m.cadence === 'daily');
    await w.db.exec('INSERT INTO mission_progress(user_id,mission_id,period) VALUES ($1,$2,\'2026-01-01\')', [p.id, daily.id]);
    for (const o of daily.objectives) await play(p, o.event, 'x', o.need);
    expect((await w.db.one('SELECT status FROM mission_progress WHERE user_id=$1 AND period=\'2026-01-01\'', [p.id]))!.status).toBe('active');
    expect((await p.api('POST', `/missions/${daily.id}/accept`, {})).status).toBe(200);
    expect((await p.api('POST', `/missions/${daily.id}/accept`, {})).body.error.code).toBe('ALREADY_ACCEPTED');
  });
  it('enforces the daily earning cap', async () => {
    const p = await Player.create(w), { reward } = await import('../server/progress.ts');
    const pay = (vc: number, k: string) => w.db.tx((t) => reward(t, p.id, { vc }, 'job', 'x', k));
    expect(await pay(2900, 'a')).toBe(2900); expect(await pay(500, 'b')).toBe(100); expect(await pay(500, 'c')).toBe(0);
    expect(await p.balance()).toBe(3300);
  });
});

describe('jobs and mini-games', () => {
  it('cafe shift: the server checks place and order, and pays at the end', async () => {
    const p = await Player.create(w, { online: true }), job = JOBS[0] as StationJob;
    expect((await p.api('POST', '/jobs/cafe-helper/start', {})).body.error.code).toBe('TOO_FAR');
    p.place(job.x, job.z, 0, job.zone);
    expect((await p.api('POST', '/jobs/cafe-helper/start', {})).status).toBe(200);
    const run = w.ctx.hub.act.jobs.get(p.id)!, wrong = job.stations.find((s) => s.id !== run.view.ticket!.seq[0])!;
    p.place(wrong.x, wrong.z + 1, 0, job.zone);
    expect((await p.api('POST', '/jobs/act', { station: wrong.id })).body.error.code).toBe('WRONG_STEP');
    while (w.ctx.hub.act.jobs.has(p.id)) {
      const s = job.stations.find((q) => q.id === run.view.ticket!.seq[run.view.ticket!.done])!;
      p.place(s.x, s.z + 1, 0, job.zone);
      expect((await p.api('POST', '/jobs/act', { station: s.id })).status).toBe(200);
    }
    expect(await p.balance()).toBe(300 + 4 * 28 + 3 * 10); // one order lost its tip
    p.place(job.x, job.z, 0, job.zone);
    expect((await p.api('POST', '/jobs/cafe-helper/start', {})).body.error.code).toBe('COOLDOWN');
    await p.disconnect();
  });
  it('hoops are scored by the server from the throw itself', async () => {
    const p = await Player.create(w, { level: 2, online: true });
    p.place(HOOP.x, HOOP.throwZ);
    const from: [number, number, number] = [HOOP.x, 1.9, HOOP.throwZ + 0.4], v = idealThrow(from);
    expect(simulateThrow(from, v).scored).toBe(true);
    expect((await p.api('POST', '/hoop/throw', { from, velocity: v, scored: false })).body).toEqual({ scored: true, reward: 6 });
    expect((await p.api('POST', '/hoop/throw', { from, velocity: [0, 1, 1], scored: true })).body).toEqual({ scored: false, reward: 0 });
    p.place(HOOP.x, HOOP.z - 1);
    expect((await p.api('POST', '/hoop/throw', { from, velocity: v })).body.error.code).toBe('OVER_THE_LINE');
    await p.disconnect();
  });
});
