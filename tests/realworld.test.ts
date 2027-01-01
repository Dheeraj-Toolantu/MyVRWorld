import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CATALOGUE_SEED } from '../shared/catalogue.ts';
import { AREA, Geo, areaTiles, inside, toGlobe, toLocal, worldZone, zoneOrigin } from '../shared/geo.ts';
import { KANPUR, MUMBAI, fakeMap, type FakeMap } from './maps.ts';
import { Player, sleep, until, world, type World } from './helpers.ts';

const load = (lat: number, lon: number) => new Geo({ lat, lon }, areaTiles({ lat, lon }).map((id) => ({ id, data: new Uint8Array(fs.readFileSync(path.join(import.meta.dirname, `fixtures/tiles/14-${id.x}-${id.y}.pbf`))) })));
describe('places built from map tiles', () => {
  const mumbai = load(18.922, 72.835), kanpur = load(26.45, 80.33);
  it('converts between the globe and local metres, also across the date line', () => {
    const o = { lat: -16.8, lon: 179.995 }, p = toGlobe(o, 800, -300), [x, z] = toLocal(o, p); expect(p.lon).toBeLessThan(0); expect(x).toBeCloseTo(800, 3); expect(z).toBeCloseTo(-300, 3);
    const north = toLocal({ lat: 28.6, lon: 77.2 }, { lat: 28.601, lon: 77.2 }); expect(north[1]).toBeLessThan(-110); expect(north[1]).toBeGreaterThan(-112); expect(areaTiles(o).every((t) => t.x >= 0 && t.x < 16384)).toBe(true);
  });
  it('reads the origin from zone names and nothing else', () => {
    expect(zoneOrigin(worldZone({ lat: -33.8568, lon: 151.2153 }, 3))).toEqual({ lat: -33.857, lon: 151.215 }); for (const z of ['city#1', 'world:', 'world:1,2#1', 'world:18.922,72.835#1;x']) expect(zoneOrigin(z)).toBeNull();
  });
  it('has the real streets, buildings and water of Mumbai', () => {
    expect(mumbai.buildings.length).toBeGreaterThan(800); expect(mumbai.names.some((n) => n.name.includes('Shahid Bhagat Singh'))).toBe(true); expect(mumbai.pois.some((p) => p.name.includes('Gateway'))).toBe(true); expect(mumbai.inWater(300, 300)).toBe(true);
    for (const b of mumbai.buildings) expect(b.h).toBeGreaterThan(b.min);
  });
  it('lets people arrive on a street, outside buildings, looking at the sight', () => {
    for (const g of [mumbai, kanpur]) for (let i = 0; i < 60; i++) { const s = g.arrive(((i * 137) % 1600) - 800, ((i * 311) % 1600) - 800)!; expect(g.open(s.x, s.z)).toBe(true); expect(g.inWater(s.x, s.z)).toBe(false); }
    const [x, z] = toLocal(mumbai.origin, MUMBAI), s = mumbai.arrive(x, z, true)!, d = Math.hypot(x - s.x, z - s.z); expect(d).toBeGreaterThan(50); expect(-Math.sin(s.yaw) * (x - s.x) - Math.cos(s.yaw) * (z - s.z)).toBeCloseTo(d, 3);
  });
  it('keeps walkers out of walls', () => {
    let tried = 0; for (const b of mumbai.buildings) { const x = (b.x0 + b.x1) / 2, z = (b.z0 + b.z1) / 2; if (b.min > 2 || b.x1 - b.x0 > 25 || !inside(b, x, z) || !mumbai.inBounds(x, z, 50)) continue; if (++tried > 150) break; expect(mumbai.open(x, z)).toBe(false); }
    expect(tried).toBeGreaterThan(50); const b = mumbai.buildings.find((q) => q.min < 1 && mumbai.inBounds(q.x0, q.z0, 100) && q.rings[0].length === 4 && mumbai.open(q.x0 - 1.5, (q.z0 + q.z1) / 2))!, r = b.rings[0], m = [(r[0][0] + r[1][0]) / 2, (r[0][1] + r[1][1]) / 2], p = mumbai.push(m[0], m[1], 0.35); expect(Math.hypot(p[0] - m[0], p[1] - m[1])).toBeGreaterThan(0.3);
  });
  it('fills unmapped residential streets the same way every time, clear of roads and real buildings', () => {
    const again = load(26.45, 80.33); expect(kanpur.filled).toBeGreaterThan(100); expect(again.buildings).toEqual(kanpur.buildings); const made = kanpur.buildings.slice(-kanpur.filled), real = kanpur.buildings.slice(0, -kanpur.filled);
    for (const b of made) for (const [x, z] of b.rings[0]) { expect(kanpur.onRoad(x, z)).toBe(false); expect(real.some((q) => inside(q, x, z))).toBe(false); }
  });
});

let w: World, map: FakeMap, a: Player, b: Player;
beforeAll(async () => { map = await fakeMap(); w = await world(); a = await Player.create(w, { level: 40, vc: 900000, online: true }); b = await Player.create(w, { level: 3, online: true }); }, 60000);
afterAll(async () => { await w.close(); map.close(); });
const fly = async (p: Player, to: { lat: number; lon: number }, view = true) => { p.log = []; p.send({ t: 'world', ...to, view }); await until(() => p.got('zone').length || p.got('denied').length, 'arrival'); };
const pose = (p: Player) => w.ctx.hub.clients.get(p.id)!.pose, zone = (p: Player) => w.ctx.hub.clients.get(p.id)!.zone, geo = (p: Player) => w.ctx.hub.geos.get(zone(p))!;
describe('travelling in the real world', () => {
  it('takes players to the place they chose, and brings neighbours together', async () => {
    await fly(a, MUMBAI); expect(a.zone).toBe('world:18.922,72.835#1'); expect(geo(a).open(a.pose[0], a.pose[2])).toBe(true);
    await fly(b, { lat: MUMBAI.lat + 0.001, lon: MUMBAI.lon - 0.0005 }); expect(b.zone).toBe(a.zone); b.place(a.pose[0] + 3, a.pose[2], 0, a.zone);
    await until(() => a.got('snap').some((s) => s.players.some((p) => p.id === b.id)), 'seeing each other'); const r = await b.api('GET', '/world'); expect(r.body).toEqual({ on: true, here: [{ lat: 18.922, lon: 72.835, players: 2 }] });
  });
  it('accepts walking, and refuses walls and the edge of the area', async () => {
    const g = geo(a), [x, , z] = pose(a); let step = [x, z]; for (let i = 0; i < 16; i++) { const c = [x + Math.cos(i) * 0.5, z + Math.sin(i) * 0.5]; if (g.open(c[0], c[1])) { step = c; break; } } a.send({ t: 'move', p: [step[0], 0, step[1], 0], a: 1 }); await until(() => Math.abs(pose(a)[0] - step[0]) < 1e-6, 'a step');
    const q = g.buildings.find((v) => { const X = (v.x0 + v.x1) / 2, Z = (v.z0 + v.z1) / 2; return v.min < 1 && v.x1 - v.x0 < 14 && v.z1 - v.z0 < 14 && g.inBounds(X, Z, 50) && !g.open(X, Z, 2.5); })!, X = (q.x0 + q.x1) / 2, Z = (q.z0 + q.z1) / 2, out = g.street(X, Z)!;
    a.place(out.x, out.z, 0, a.zone); const c = w.ctx.hub.clients.get(a.id)!; c.pose = [X + 7, 0, Z, 0]; c.budget = 16; a.log = []; a.send({ t: 'move', p: [X, 0, Z, 0], a: 1 }); await until(() => a.got('fix').length, 'a correction at the wall'); expect(pose(a)[0]).toBe(X + 7);
    c.pose = [AREA - 1, 0, 0, 0]; c.budget = 16; a.log = []; a.send({ t: 'move', p: [AREA + 2, 0, 0, 0], a: 1 }); await until(() => a.got('fix').length, 'a correction at the edge'); a.send({ t: 'respawn' }); await until(() => a.got('zone').length, 'respawn'); expect(a.zone).toBe('world:18.922,72.835#1');
  });
  it('explains sea, the far poles and an unreachable map, and leaves the player where they are', async () => {
    const before = zone(a); await fly(a, { lat: 0, lon: -30 }); expect(a.got('denied')[0].code).toBe('NO_LAND'); await fly(a, { lat: 89, lon: 0 }); expect(a.got('denied')[0].code).toBe('OFF_THE_MAP');
    map.down = true; await fly(a, { lat: 40.758, lon: -73.9855 }); expect(a.got('denied')[0].code).toBe('MAP_UNAVAILABLE'); map.down = false; expect(zone(a)).toBe(before);
  });
  it('brings a car to the street, drives it, and refuses driving into a building', async () => {
    await fly(a, KANPUR, false); expect((await a.api('POST', '/wallet/purchase', { itemId: cheapestCar() })).body).not.toHaveProperty('error'); const v = (await a.api('GET', '/vehicles')).body.vehicles.find((q: { owned?: boolean; id: string }) => q.id), r = await a.api('POST', `/vehicles/${v.id}/spawn`); expect(r.body, JSON.stringify(r.body)).toHaveProperty('lot');
    const car = [...w.ctx.hub.vehicles.values()].find((q) => q.zone === zone(a))!, g = geo(a); expect(g.onRoad(car.pose[0], car.pose[2])).toBe(true); a.place(car.pose[0] + 1.5, car.pose[2], 0, a.zone); a.log = []; a.send({ t: 'veh.enter', id: car.id }); await until(() => a.got('seat').length, 'sitting down');
    await sleep(400); const from = car.pose.slice(), p = [from[0] - Math.sin(from[3]) * 0.5, 0, from[2] - Math.cos(from[3]) * 0.5, from[3]]; a.send({ t: 'move', p, a: 0, veh: { id: car.id, p, s: 2 } }); await until(() => Math.abs(car.pose[0] - p[0]) < 1e-6, 'the car to move');
    const h = g.buildings.at(-1)!, X = (h.x0 + h.x1) / 2, Z = (h.z0 + h.z1) / 2; car.pose = [X + 8, 0, Z, 0]; await sleep(500); a.send({ t: 'move', p: [X, 0, Z, 0], a: 0, veh: { id: car.id, p: [X, 0, Z, 0], s: 2 } }); await sleep(300); expect(Math.abs(car.pose[0] - X)).toBeGreaterThan(4);
    const s = g.street(0, 0, { drive: true })!; car.pose = [s.x, 0, s.z, s.yaw]; a.send({ t: 'veh.exit' }); await until(() => !w.ctx.hub.clients.get(a.id)!.seat, 'getting out'); expect(g.open(pose(a)[0], pose(a)[2])).toBe(true);
  });
  it('runs courier shifts to real addresses and pays once per delivery', async () => {
    await fly(b, MUMBAI); const r = await b.api('POST', '/jobs/courier/start'); expect(r.status, JSON.stringify(r.body)).toBe(200); const job = await until(() => b.got('job').findLast((m) => m.job)?.job, 'the job'), t = job.target!; expect(t.name.length).toBeGreaterThan(1); expect(geo(b).open(t.x, t.z)).toBe(true); const d = Math.hypot(t.x - pose(b)[0], t.z - pose(b)[2]); expect(d).toBeGreaterThan(50); expect(d).toBeLessThan(330);
    expect((await b.api('POST', '/jobs/act', { station: 'deliver' })).body.error.code).toBe('TOO_FAR'); b.place(t.x, t.z, 0, b.zone); expect((await b.api('POST', '/jobs/act', { station: 'deliver' })).body.job).toMatchObject({ step: 1 }); expect((await b.api('POST', '/jobs/act', { station: 'deliver' })).status).toBe(400); b.log = []; b.send({ t: 'leave' }); await until(() => b.got('zone').length && b.got('job').some((m) => !m.job), 'the shift to end'); expect(b.zone.startsWith('city')).toBe(true);
  });
  it('keeps other city services out, and remembers the place after a reconnect', async () => {
    await fly(b, KANPUR, false); expect((await b.api('POST', '/jobs/barista/start')).status).toBeGreaterThanOrEqual(400); const at = pose(b).slice(); await b.disconnect(); b.zone = ''; await b.connect(); expect(b.zone.startsWith('world:26.450,80.330#')).toBe(true); expect(Math.hypot(b.pose[0] - at[0], b.pose[2] - at[2])).toBeLessThan(1);
  });
  it('serves tiles to signed-in players only, fetches each once, and tells the provider nothing about them', async () => {
    const url = `${w.url}/api/v1/world/tiles/14/11506/7314`; expect((await fetch(url)).status).toBe(401); const h = { authorization: `Bearer ${a.token}` }, r = await fetch(url, { headers: h }); expect(r.status).toBe(200); expect((await r.arrayBuffer()).byteLength).toBeGreaterThan(50000);
    for (const bad of ['15/1/1', '2/9/0', '1/-1/0', '14/../../etc']) expect((await fetch(`${w.url}/api/v1/world/tiles/${bad}`, { headers: h })).status).toBeGreaterThanOrEqual(400);
    const asked = map.seen.filter((q) => q.url.endsWith('11506/7314.pbf')); expect(asked.length).toBe(1); for (const q of map.seen) { expect(Object.keys(q.headers).filter((k) => /auth|cookie|forward|refer|origin/.test(k))).toEqual([]); expect(q.url).toMatch(/^\/(planet|\d+\/\d+\/\d+\.pbf)$/); }
  });
  it('finds towns by name and country', async () => {
    const find = async (q: string) => (await a.api('GET', `/world/search?q=${encodeURIComponent(q)}`)).body.places; expect((await find('kanpur'))[0]).toMatchObject({ name: 'Kanpur', where: 'India' }); expect((await find('paris, united states'))[0].where).toBe('United States'); expect((await find('sao paulo'))[0].where).toBe('Brazil'); expect(await find('zzzzqq')).toEqual([]);
  });
});
const cheapestCar = () => CATALOGUE_SEED.filter((i) => i.category === 'vehicle' && i.price > 0).sort((x, y) => x.price - y.price)[0].id;
