import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Player, befriend, sleep, until, world, type World } from './helpers.ts';

let w: World;
beforeAll(async () => { w = await world(); });
afterAll(() => w.close());
const role = (p: Player, r: string) => w.db.exec('UPDATE users SET role=$2 WHERE id=$1', [p.id, r]);

describe('friends and chat', () => {
  it('request, accept, message, and remove', async () => {
    const a = await Player.create(w, { online: true }), b = await Player.create(w, { online: true });
    a.send({ t: 'chat', ch: 'dm', to: b.id, text: 'hi' });
    await until(() => a.got('denied').some((d) => d.code === 'DM_REFUSED'), 'strangers cannot DM by default');
    await befriend(a, b);
    expect((await a.api('GET', '/social')).body.friends[0]).toMatchObject({ id: b.id, presence: 'online' });
    a.send({ t: 'chat', ch: 'dm', to: b.id, text: 'hello friend' });
    expect((await until(() => b.got('chat')[0], 'dm')).text).toBe('hello friend');
    b.send({ t: 'presence', v: 'invisible' });
    await until(async () => (await a.api('GET', '/social')).body.friends[0].presence === 'offline', 'invisible');
    await a.api('DELETE', `/social/friends/${b.id}`);
    expect((await b.api('GET', '/social')).body.friends).toHaveLength(0);
    await a.disconnect(); await b.disconnect();
  });
  it('TC-11: a blocked player cannot message, befriend, or see the blocker, and nobody is notified', async () => {
    const a = await Player.create(w, { online: true }), b = await Player.create(w, { online: true });
    await befriend(a, b);
    await a.api('PUT', `/social/blocks/${b.id}`, { kind: 'block', on: true });
    a.log = [];
    b.send({ t: 'chat', ch: 'dm', to: a.id, text: 'let me in' });
    const d = await until(() => b.got('denied')[0], 'refusal');
    expect(d.message).not.toMatch(/block/i);
    expect((await b.api('POST', '/social/requests', { playerId: a.id })).body.error.code).toBe('REQUESTS_CLOSED');
    a.place(5, 20); b.place(6, 20); b.send({ t: 'chat', ch: 'public', text: 'hey' });
    await sleep(400);
    expect(a.got('chat')).toHaveLength(0); expect(a.got('toast')).toHaveLength(0);
    expect(a.got('snap').flatMap((s) => s.players).some((p) => p.id === b.id)).toBe(false);
    expect((await w.db.one('SELECT count(*) AS n FROM direct_messages WHERE from_id=$1', [b.id]))!.n).toBe(0);
    await a.disconnect(); await b.disconnect();
  });
  it('public chat reaches people nearby only, respects mute and opt-out, and is rate limited', async () => {
    const [a, b, far, muted, teen] = await Promise.all([{}, {}, {}, {}, { ageBand: 'teen' }].map((o) => Player.create(w, { online: true, ...o })));
    a.place(0, 20); b.place(3, 20); far.place(120, -40); muted.place(4, 20); teen.place(2, 20);
    await muted.api('PUT', `/social/blocks/${a.id}`, { kind: 'mute', on: true });
    for (let i = 0; i < 9; i++) a.send({ t: 'chat', ch: 'public', text: `hello ${i}` });
    await until(() => a.got('denied').some((d) => d.code === 'RATE_LIMITED'), 'rate limit');
    expect(b.got('chat').length).toBe(6);
    expect([far, muted, teen].map((p) => p.got('chat').length)).toEqual([0, 0, 0]);
    teen.send({ t: 'chat', ch: 'public', text: 'hi' });
    await until(() => teen.got('denied').some((d) => d.code === 'PUBLIC_CHAT_OFF'), 'teen default');
    for (const p of [a, b, far, muted, teen]) await p.disconnect();
  });
  it('parties share a private channel', async () => {
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => Player.create(w, { online: true })));
    await befriend(a, b);
    expect((await a.api('POST', '/social/invitations', { playerId: c.id, kind: 'party' })).body.error.code).toBe('NOT_FRIENDS');
    await a.api('POST', '/social/invitations', { playerId: b.id, kind: 'party' });
    const inv = (await b.api('GET', '/social')).body.invites[0];
    await b.api('POST', `/social/invitations/${inv.id}/respond`, { accept: true });
    b.send({ t: 'chat', ch: 'party', text: 'made it' });
    await until(() => a.got('chat').some((m) => m.ch === 'party' && m.text === 'made it'), 'party chat');
    b.send({ t: 'party.leave' }); await until(() => a.got('party').at(-1)?.members.length === 0, 'party ends');
    for (const p of [a, b, c]) await p.disconnect();
  });
});

describe('moderation', () => {
  it('TC-12: reports are private, visible to moderators only, and never name the reporter to the target', async () => {
    const a = await Player.create(w), b = await Player.create(w, { online: true }), m = await Player.create(w);
    const r = await a.api('POST', '/social/report', { targetId: b.id, category: 'harassment', description: 'following me' });
    expect(r.status).toBe(200);
    expect((await b.api('GET', '/admin/reports')).status).toBe(403);
    expect(await w.db.one('SELECT 1 AS x FROM audit_log WHERE kind=\'admin.denied\' AND actor_id=$1', [b.id])).toBeTruthy();
    await role(m, 'moderator');
    const rep = (await m.api('GET', '/admin/reports')).body.reports.find((x: { id: string }) => x.id === r.body.id);
    expect(rep).toMatchObject({ target: b.name, reporter: a.name, description: 'following me' });
    await m.api('POST', `/admin/players/${b.id}/action`, { action: 'chat_restriction', reason: 'Please keep chat friendly', hours: 1, reportId: rep.id });
    b.send({ t: 'chat', ch: 'public', text: 'what' });
    await until(() => b.got('denied').some((d) => d.code === 'CHAT_RESTRICTED'), 'restriction');
    const me = JSON.stringify((await b.api('GET', '/me')).body) + JSON.stringify(b.log);
    expect(me).not.toContain(a.name); expect(me).not.toContain(a.id);
    await b.disconnect();
  });
  it('suspends, accepts an appeal, and lifts it; moderators cannot ban', async () => {
    const b = await Player.create(w, { online: true }), m = await Player.create(w);
    await role(m, 'moderator');
    expect((await m.api('POST', `/admin/players/${b.id}/action`, { action: 'ban', reason: 'test ban' })).status).toBe(403);
    await m.api('POST', `/admin/players/${b.id}/action`, { action: 'suspension', reason: 'cool off', hours: 2 });
    await until(() => b.got('kicked').length, 'kick');
    expect((await b.api('GET', '/me')).body.error.code).toBe('ACCOUNT_SUSPENDED');
    expect((await b.api('POST', '/auth/login', { accountId: b.account, password: 'correct horse' })).body.error.code).toBe('ACCOUNT_SUSPENDED');
    b.token = '';
    expect((await b.api('POST', '/auth/appeal', { accountId: b.account, password: 'correct horse', message: 'This was a misunderstanding.' })).status).toBe(200);
    const ap = (await m.api('GET', '/admin/appeals')).body.appeals[0];
    await m.api('POST', `/admin/appeals/${ap.id}`, { outcome: 'overturned' });
    expect((await b.api('POST', '/auth/login', { accountId: b.account, password: 'correct horse' })).status).toBe(200);
  });
  it('limits repeated friend requests', async () => {
    const a = await Player.create(w); let last = 0;
    for (let i = 0; i < 16; i++) last = (await a.api('POST', '/social/requests', { name: `Nobody Here ${i}` })).status;
    expect(last).toBe(429);
  });
});

describe('admin', () => {
  it('economy dashboard agrees with the ledger; catalogue and ownership can be repaired', async () => {
    const a = await Player.create(w), p = await Player.create(w, { level: 3, vc: 4000 });
    await role(a, 'admin');
    await p.api('POST', '/properties/plot-5/purchase', {});
    expect((await p.api('GET', '/admin/economy')).status).toBe(403);
    const e = (await a.api('GET', '/admin/economy')).body;
    expect(e.ledgerDrift).toEqual([]); expect(e.days.length).toBeGreaterThan(0);
    await a.api('PATCH', '/admin/catalogue/hat-cap', { price: 20 });
    expect((await p.api('POST', '/wallet/purchase', { itemId: 'hat-cap' })).body.receipt.price).toBe(20);
    await a.api('PATCH', '/admin/catalogue/hat-sun', { availability: 'unavailable' });
    expect((await p.api('POST', '/wallet/purchase', { itemId: 'hat-sun' })).body.error.code).toBe('ITEM_UNAVAILABLE');
    await a.api('POST', '/admin/properties/plot-5/recover', { action: 'release', reason: 'disputed record' });
    expect((await p.api('GET', '/properties/plot-5')).body.status).toBe('available');
    const b0 = await p.balance(), key = 'adjust-key-1';
    await a.api('POST', `/admin/players/${p.id}/adjust`, { amount: 100, reason: 'goodwill' }, key); await a.api('POST', `/admin/players/${p.id}/adjust`, { amount: 100, reason: 'goodwill' }, key);
    expect(await p.balance()).toBe(b0 + 100);
  });
});

describe('recovery and load', () => {
  it('TC-09: a confirmed purchase survives an immediate disconnect', async () => {
    const p = await Player.create(w, { online: true });
    const r = p.api('POST', '/wallet/purchase', { itemId: 'hat-beanie' });
    p.ws!.terminate();
    expect((await r).status).toBe(200);
    await until(() => !w.ctx.hub.clients.has(p.id)); await p.connect();
    expect((await p.inv()).some((i) => i.itemId === 'hat-beanie')).toBe(true);
    await p.disconnect();
  });
  it('a second sign-in replaces the first, and bad frames are rejected', async () => {
    const p = await Player.create(w, { online: true }), first = p.ws!;
    const closed = new Promise((r) => first.on('close', r));
    await p.connect(); await closed;
    expect(w.ctx.hub.clients.size).toBe(1);
    p.send({ t: 'move', p: ['x'], a: 1 }); p.send({ t: 'give_vc', amount: 1e9 });
    await sleep(100); expect(await p.balance()).toBe(300);
    await p.disconnect();
  });
});
