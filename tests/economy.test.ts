import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Player, world, type World } from './helpers.ts';

let w: World;
beforeAll(async () => { w = await world(); });
afterAll(() => w.close());

describe('onboarding (TC-01)', () => {
  it('creates a wallet, outfit and starter home, and keeps the avatar', async () => {
    const p = await Player.create(w);
    const look = { body: 2, height: 1, skin: 5, face: 1, eyes: 2, hair: 3, hairColor: 4, outline: 'curved' };
    expect((await p.api('PUT', '/me/avatar', look)).status).toBe(200);
    const again = new Player(w);
    again.token = (await again.api('POST', '/auth/login', { accountId: p.account, password: 'correct horse' })).body.accessToken;
    const me = (await again.api('GET', '/me')).body;
    expect(me).toMatchObject({ name: p.name, appearance: look, avatarCreated: true, balance: 300, level: 1 });
    await again.connect();
    expect(again.zone).toMatch(/^home:maple-/);
    await again.disconnect();
  });
  it('refuses under-13s without storing anything, and requires terms', async () => {
    const p = new Player(w);
    const before = (await w.db.one('SELECT count(*) AS n FROM users'))!.n;
    const reg = { accountId: 'littleone', password: 'longenough', displayName: 'Little One', ageBand: 'under13', acceptTerms: true };
    expect((await p.api('POST', '/auth/register', reg)).body.error.code).toBe('AGE_RESTRICTED');
    expect((await p.api('POST', '/auth/register', { ...reg, ageBand: 'adult', acceptTerms: false })).body.error.code).toBe('TERMS_REQUIRED');
    expect((await w.db.one('SELECT count(*) AS n FROM users'))!.n).toBe(before);
  });
  it('gives teens stricter privacy that they cannot loosen past friends', async () => {
    const p = await Player.create(w, { ageBand: 'teen' });
    const me = (await p.api('GET', '/me')).body;
    expect(me.privacy).toMatchObject({ publicChat: false, friendRequests: 'nobody', dm: 'friends' });
    expect((await p.api('PUT', '/me/privacy', { ...me.privacy, dm: 'everyone' })).body.error.code).toBe('TEEN_PRIVACY');
  });
});

describe('sessions', () => {
  it('rotates refresh tokens and revokes the session if an old one is replayed', async () => {
    const p = await Player.create(w);
    const a = await p.api('POST', '/auth/refresh', { refreshToken: p.refreshToken });
    expect(a.status).toBe(200);
    expect((await p.api('POST', '/auth/refresh', { refreshToken: p.refreshToken })).status).toBe(401);
    expect((await p.api('POST', '/auth/refresh', { refreshToken: a.body.refreshToken })).status).toBe(401);
  });
  it('recovers an account with its recovery code, once', async () => {
    const p = await Player.create(w);
    expect((await p.api('POST', '/auth/recover', { accountId: p.account, recoveryCode: 'wrong', newPassword: 'new password' })).status).toBe(401);
    expect((await p.api('POST', '/auth/recover', { accountId: p.account, recoveryCode: p.recovery, newPassword: 'new password' })).status).toBe(200);
    expect((await p.api('POST', '/auth/login', { accountId: p.account, password: 'new password' })).status).toBe(200);
    expect((await p.api('POST', '/auth/recover', { accountId: p.account, recoveryCode: p.recovery, newPassword: 'another one' })).status).toBe(401);
  });
  it('rejects missing and forged tokens', async () => {
    const p = new Player(w);
    expect((await p.api('GET', '/me')).status).toBe(401);
    p.token = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.';
    expect((await p.api('GET', '/me')).status).toBe(401);
  });
});

describe('purchases', () => {
  it('TC-02: one debit, one ledger entry, one grant', async () => {
    const p = await Player.create(w);
    const r = await p.api('POST', '/wallet/purchase', { itemId: 'top-breton' });
    expect(r.body.receipt).toMatchObject({ price: 60, balance: 240 });
    expect(await p.balance()).toBe(240);
    expect((await p.ledger()).filter((l) => l.reason === 'purchase:clothing')).toHaveLength(1);
    expect((await p.inv()).filter((i) => i.itemId === 'top-breton')).toHaveLength(1);
  });
  it('TC-03: insufficient VC changes nothing and the same request can be retried later', async () => {
    const p = await Player.create(w, { level: 3 }), key = randomUUID();
    const before = (await p.inv()).length;
    expect((await p.api('POST', '/wallet/purchase', { itemId: 'sofa-linen' }, key)).body.error.code).toBe('INSUFFICIENT_FUNDS');
    expect(await p.balance()).toBe(300);
    expect((await p.inv()).length).toBe(before);
    await w.db.exec('INSERT INTO ledger_entries(user_id,amount_delta,reason,idempotency_key) VALUES ($1,500,\'test\',\'x\')', [p.id]);
    expect((await p.api('POST', '/wallet/purchase', { itemId: 'sofa-linen' }, key)).status).toBe(200);
  });
  it('TC-04: retries and simultaneous duplicates charge once and return the same receipt', async () => {
    const p = await Player.create(w, { level: 3, vc: 2000 }), key = randomUUID();
    const rs = await Promise.all(Array.from({ length: 8 }, () => p.api('POST', '/wallet/purchase', { itemId: 'vase' }, key)));
    expect(rs.map((r) => r.status)).toEqual(Array(8).fill(200));
    expect(new Set(rs.map((r) => r.body.grantedId)).size).toBe(1);
    expect(await p.balance()).toBe(2300 - 45);
    expect((await p.inv()).filter((i) => i.itemId === 'vase')).toHaveLength(1);
    expect((await p.api('POST', '/wallet/purchase', { itemId: 'planter' }, key)).body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });
  it('never overspends when different purchases race', async () => {
    const p = await Player.create(w);
    const rs = await Promise.all(['shoes-runner', 'shoes-court', 'top-oxford', 'bottom-chino', 'bag-day', 'eye-shades'].map((itemId) => p.api('POST', '/wallet/purchase', { itemId })));
    const spent = rs.filter((r) => r.status === 200).reduce((s, r) => s + r.body.receipt.price, 0);
    expect(rs.some((r) => r.body.error?.code === 'INSUFFICIENT_FUNDS')).toBe(true);
    expect(await p.balance()).toBe(300 - spent);
  });
  it('refuses unknown, unavailable, locked and already owned items', async () => {
    const p = await Player.create(w, { vc: 5000 });
    const code = async (itemId: string) => (await p.api('POST', '/wallet/purchase', { itemId })).body.error?.code;
    expect(await code('nope')).toBe('NOT_FOUND');
    expect(await code('badge-explorer')).toBe('ITEM_UNAVAILABLE');
    expect(await code('watch-gold')).toBe('LEVEL_TOO_LOW');
    expect(await code('hat-cap')).toBeUndefined();
    expect(await code('hat-cap')).toBe('ALREADY_OWNED');
  });
  it('ignores client prices and requires a request ID', async () => {
    const p = await Player.create(w);
    expect((await p.api('POST', '/wallet/purchase', { itemId: 'hat-cap', price: 1 })).body.error.code).toBe('INVALID_INPUT');
    expect((await p.api('POST', '/wallet/purchase', { itemId: 'hat-cap' }, null)).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });
  it('the database itself refuses to edit the ledger or a balance directly', async () => {
    const p = await Player.create(w);
    await expect(w.db.exec('UPDATE wallets SET earned_balance=999999 WHERE user_id=$1', [p.id])).rejects.toThrow(/ledger/);
    await expect(w.db.exec('UPDATE ledger_entries SET amount_delta=5 WHERE user_id=$1', [p.id])).rejects.toThrow(/append-only/);
    await expect(w.db.exec('DELETE FROM ledger_entries WHERE user_id=$1', [p.id])).rejects.toThrow(/append-only/);
  });
});

describe('wardrobe', () => {
  it('equips, persists, and rejects bad slots, bad ids and other people\'s items', async () => {
    const p = await Player.create(w, { vc: 500 }), q = await Player.create(w);
    const shoe = (await p.api('POST', '/wallet/purchase', { itemId: 'shoes-runner' })).body.grantedId;
    expect((await p.api('POST', `/inventory/${shoe}/equip`, { slot: 'headwear' })).body.error.code).toBe('INCOMPATIBLE_SLOT');
    expect((await q.api('POST', `/inventory/${shoe}/equip`, {})).status).toBe(404);
    expect((await p.api('POST', '/inventory/not-an-id/equip', {})).status).toBe(400);
    expect((await p.api('POST', `/inventory/${shoe}/equip`, {})).body.outfit.footwear).toBe('shoes-runner');
    expect((await p.api('GET', '/me')).body.outfit.footwear).toBe('shoes-runner');
    expect((await p.inv()).filter((i) => i.equippedSlot === 'footwear')).toHaveLength(1);
  });
  it('keeps dresses and bottoms from overlapping', async () => {
    const p = await Player.create(w, { vc: 500 });
    const dress = (await p.api('POST', '/wallet/purchase', { itemId: 'dress-meadow' })).body.grantedId;
    expect((await p.api('POST', `/inventory/${dress}/equip`, {})).body.outfit).toEqual({ top: 'dress-meadow', footwear: 'shoes-starter' });
    const items = await p.inv();
    expect((await p.api('POST', `/inventory/${items.find((i) => i.itemId === 'bottom-starter').id}/equip`, {})).body.error.code).toBe('INCOMPATIBLE_SLOT');
    expect((await p.api('POST', `/inventory/${items.find((i) => i.itemId === 'top-starter').id}/equip`, {})).body.outfit.bottom).toBe('bottom-starter');
    expect((await p.api('POST', '/inventory/unequip', { slot: 'top' })).body.error.code).toBe('ESSENTIAL_SLOT');
  });
});

describe('persistence', () => {
  it('data export and account deletion', async () => {
    const p = await Player.create(w);
    expect((await p.api('GET', '/me/export')).body.ledger).toHaveLength(1);
    expect((await p.api('DELETE', '/me', { confirm: 'DELETE' })).status).toBe(200);
    expect((await p.api('GET', '/me')).status).toBe(401);
    expect((await p.api('POST', '/auth/login', { accountId: p.account, password: 'correct horse' })).status).toBe(401);
    expect((await w.db.one('SELECT display_name FROM users WHERE id=$1', [p.id]))!.display_name).toMatch(/^Former resident/);
  });
});
