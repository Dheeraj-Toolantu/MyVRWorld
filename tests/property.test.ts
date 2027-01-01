import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Player, befriend, until, world, type World } from './helpers.ts';

let w: World;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vv-test-'));
beforeAll(async () => { w = await world(undefined, path.join(dir, 'db')); });
afterAll(async () => { await w.close(); fs.rmSync(dir, { recursive: true }); });

async function furnished(p: Player, id: string, items: string[]) {
  const inv: string[] = [];
  for (const i of items) inv.push((await p.api('POST', '/wallet/purchase', { itemId: i })).body.grantedId);
  return { inv, save: (base: number, l: unknown[]) => p.api('PUT', `/properties/${id}/layout`, { baseVersion: base, items: l }) };
}

describe('property ownership', () => {
  it('TC-05: two buyers at once, one owner, no stray debit', async () => {
    const ps = await Promise.all([1, 2, 3, 4].map(() => Player.create(w, { level: 3, vc: 5000 })));
    const rs = await Promise.all(ps.map((p) => p.api('POST', '/properties/plot-1/purchase', {})));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.body.error?.code === 'PROPERTY_UNAVAILABLE')).toHaveLength(3);
    const balances = await Promise.all(ps.map((p) => p.balance()));
    expect(balances.sort()).toEqual([3500, 5300, 5300, 5300]);
    expect((await w.db.one('SELECT count(*) AS n FROM property_ownerships WHERE property_id=\'plot-1\' AND status=\'active\''))!.n).toBe(1);
  });
  it('the database refuses a second active owner even if the code were wrong', async () => {
    const p = await Player.create(w);
    await expect(w.db.exec('INSERT INTO property_ownerships(property_id,owner_id) VALUES (\'plot-1\',$1)', [p.id])).rejects.toThrow();
  });
  it('requires level and funds', async () => {
    expect((await (await Player.create(w, { vc: 9000 })).api('POST', '/properties/plot-2/purchase', {})).body.error.code).toBe('LEVEL_TOO_LOW');
    expect((await (await Player.create(w, { level: 3 })).api('POST', '/properties/plot-2/purchase', {})).body.error.code).toBe('INSUFFICIENT_FUNDS');
  });
  it('builds an approved blueprint once, in the right zone', async () => {
    const p = await Player.create(w, { level: 4, vc: 9000 });
    await p.api('POST', '/properties/plot-3/purchase', {});
    expect((await p.api('POST', '/properties/plot-3/build', { blueprintId: 'bp-kiosk', rotation: 0 })).body.error.code).toBe('WRONG_USE');
    expect((await p.api('POST', '/properties/plot-3/build', { blueprintId: 'bp-castle', rotation: 0 })).body.error.code).toBe('NOT_FOUND');
    expect((await p.api('POST', '/properties/plot-3/build', { blueprintId: 'bp-cottage', rotation: 1 })).status).toBe(200);
    expect((await p.api('POST', '/properties/plot-3/build', { blueprintId: 'bp-modern', rotation: 0 })).body.error.code).toBe('ALREADY_BUILT');
    expect((await p.api('GET', '/properties/plot-3')).body).toMatchObject({ shell: 'cottage', building: { blueprint: 'bp-cottage', rot: 1 } });
  });
  it('leases, refunds whole unused days and returns furniture', async () => {
    const p = await Player.create(w, { level: 3, vc: 3000 });
    expect((await p.api('POST', '/properties/rowan-1/lease', { days: 7 })).status).toBe(200);
    const f = await furnished(p, 'rowan-1', ['vase']);
    expect((await f.save(0, [{ inv: f.inv[0], x: 0, z: 0, r: 0 }])).status).toBe(200);
    expect((await p.api('POST', '/properties/rowan-1/lease/cancel', {})).body.refund).toBe(6 * 70);
    expect((await p.inv()).find((i) => i.itemId === 'vase').placedIn).toBeNull();
    expect((await p.api('GET', '/properties/rowan-1')).body.status).toBe('available');
  });
  it('expires leases by itself', async () => {
    const p = await Player.create(w, { level: 3, vc: 3000 });
    await p.api('POST', '/properties/rowan-3/lease', { days: 1 });
    await w.db.exec('UPDATE rentals SET end_at=now()-interval \'1 minute\' WHERE renter_id=$1', [p.id]);
    const { expireRentals } = await import('../server/commerce.ts');
    await w.db.tx(expireRentals);
    expect((await p.api('GET', '/properties/rowan-3')).body).toMatchObject({ status: 'available', mine: false });
  });
});

describe('decorating', () => {
  it('validates ownership, bounds, overlap, the door, walls, duplicates and versions', async () => {
    const p = await Player.create(w, { level: 3, vc: 6000 });
    const id = (await p.api('GET', '/properties/mine')).body.properties[0].id;
    const f = await furnished(p, id, ['sofa-linen', 'table-dining', 'art-dawn', 'rug-tide']);
    const [sofa, table, art, rug] = f.inv;
    const msg = async (l: unknown[]) => (await f.save(0, l)).body.error?.message as string;
    expect(await msg([{ inv: sofa, x: 3.9, z: 0, r: 0 }])).toMatch(/outside/);
    expect(await msg([{ inv: sofa, x: 0, z: 0, r: 0 }, { inv: table, x: 0.5, z: 0.2, r: 0 }])).toMatch(/overlaps/);
    expect(await msg([{ inv: sofa, x: 0, z: 3, r: 0 }])).toMatch(/door/);
    expect(await msg([{ inv: art, x: 0, z: 0, r: 0, y: 1.5 }])).toMatch(/wall/);
    expect(await msg([{ inv: table, x: 0, z: 0, r: 0 }, { inv: table, x: 2, z: 0, r: 0 }])).toMatch(/twice/);
    const good = [{ inv: sofa, x: 0, z: -2.5, r: 0 }, { inv: table, x: 2, z: 0, r: 1 }, { inv: art, x: 0, z: -3.46, r: 0, y: 1.5 }, { inv: rug, x: 0, z: -1.5, r: 0 }];
    expect((await f.save(0, good)).body).toEqual({ version: 1 });
    expect((await f.save(0, good)).body.error.code).toBe('LAYOUT_CONFLICT');
    expect((await p.api('GET', `/properties/${id}/layout`)).body.items).toHaveLength(4);
  });
  it('TC-06: a non-owner cannot edit, and the attempt is audited', async () => {
    const a = await Player.create(w, { level: 3, vc: 500 }), b = await Player.create(w, { level: 3, vc: 500 });
    const id = (await a.api('GET', '/properties/mine')).body.properties[0].id;
    const f = await furnished(b, id, ['vase']);
    const r = await f.save(0, [{ inv: f.inv[0], x: 0, z: 0, r: 0 }]);
    expect([r.status, r.body.error.code]).toEqual([403, 'NOT_OWNER']);
    expect(await w.db.one('SELECT * FROM audit_log WHERE kind=\'property.unauthorised\' AND actor_id=$1 AND entity=$2', [b.id, id])).toBeTruthy();
    expect((await a.api('PUT', `/properties/${id}/layout`, { baseVersion: 0, items: [{ inv: f.inv[0], x: 0, z: 0, r: 0 }] })).body.error.code).toBe('INVALID_PLACEMENT');
  });
  it('visitor permissions decide who can see and enter a home', async () => {
    const a = await Player.create(w, { online: true }), b = await Player.create(w, { online: true });
    const id = (await a.api('GET', '/properties/mine')).body.properties[0].id;
    const look = async () => (await b.api('GET', `/properties/${id}/layout`)).status;
    expect(await look()).toBe(403);
    await befriend(a, b);
    expect(await look()).toBe(403);
    await a.api('PUT', `/properties/${id}/visitors`, { policy: 'friends' });
    expect(await look()).toBe(200);
    expect((await b.api('PUT', `/properties/${id}/visitors`, { policy: 'public' })).body.error.code).toBe('NOT_OWNER');
    await a.api('PUT', `/properties/${id}/visitors`, { policy: 'private' });
    await a.api('POST', '/social/invitations', { playerId: b.id, kind: 'home', propertyId: id });
    const inv = (await b.api('GET', '/social')).body.invites[0];
    await b.api('POST', `/social/invitations/${inv.id}/respond`, { accept: true });
    await until(() => b.zone === `home:${id}`, 'visit');
    await a.api('PUT', `/social/blocks/${b.id}`, { kind: 'block', on: true });
    await until(() => b.zone !== `home:${id}`, 'removal after block');
    expect(await look()).toBe(403);
    await a.disconnect(); await b.disconnect();
  });
});

describe('business', () => {
  it('needs a commercial unit, sells stock, caps buyers, and pays through the till', async () => {
    const a = await Player.create(w, { level: 5, vc: 9000 }), b = await Player.create(w, { online: true, vc: 500 });
    const home = (await a.api('GET', '/properties/mine')).body.properties[0].id;
    const open = { template: 'cafe', name: 'Bean There', color: '#3f6f8f' };
    expect((await a.api('POST', '/business', { ...open, propertyId: home })).body.error.code).toBe('WRONG_USE');
    await a.api('POST', '/properties/unit-1/lease', { days: 1 });
    expect((await a.api('POST', '/business', { ...open, propertyId: 'unit-1' })).body.business.stock).toBe(20);
    expect((await b.api('POST', '/business/unit-1/buy', {})).body.error.code).toBe('TOO_FAR');
    b.place(0, 0, 0, 'home:unit-1');
    for (let i = 0; i < 3; i++) expect((await b.api('POST', '/business/unit-1/buy', {})).status).toBe(200);
    expect((await b.api('POST', '/business/unit-1/buy', {})).body.error.code).toBe('DAILY_LIMIT');
    await w.db.exec('UPDATE businesses SET settled_at=now()-interval \'30 hours\' WHERE owner_id=$1', [a.id]);
    const d = (await a.api('GET', '/business')).body.business;
    expect(d).toMatchObject({ stock: 0, sold: 20 });
    const before = await a.balance(), r = await a.api('POST', '/business/collect', {});
    expect(await a.balance()).toBe(before + r.body.collected);
    expect((await a.api('POST', '/business/collect', {})).body.error.code).toBe('NOTHING_TO_COLLECT');
    await b.disconnect();
  });
});

describe('TC-13: restart', () => {
  it.skipIf(!!process.env.TEST_REDIS_URL && !process.env.TEST_DATABASE_URL)('ownership, inventory, layout and ledger survive', async () => {
    const p = await Player.create(w, { level: 3, vc: 4000 });
    await p.api('POST', '/properties/hazel-2/purchase', {});
    const f = await furnished(p, 'hazel-2', ['armchair-classic']);
    await f.save(0, [{ inv: f.inv[0], x: 1, z: 1, r: 2 }]);
    const snap = async () => JSON.stringify([await p.inv(), (await p.api('GET', '/properties/mine')).body, (await p.api('GET', '/properties/hazel-2/layout')).body, (await p.api('GET', '/wallet/ledger')).body]);
    const before = await snap();
    w = await w.restart(); p.w = w;
    expect(await snap()).toBe(before);
    expect(await w.db.rows('SELECT 1 AS x FROM wallets w WHERE earned_balance<>(SELECT sum(amount_delta) FROM ledger_entries l WHERE l.user_id=w.user_id)')).toHaveLength(0);
  });
});
