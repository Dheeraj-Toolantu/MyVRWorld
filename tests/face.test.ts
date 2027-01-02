import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FACE_PTS_CHARS, jpegSize, type FacePack } from '../shared/face.ts';
import { Player, befriend, until, world, type World } from './helpers.ts';

let w: World; beforeAll(async () => { w = await world(); }); afterAll(() => w.close());
const jpeg = (px: number) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, px >> 8, px & 255, px >> 8, px & 255, 1, 1, 0x11, 0, 0xff, 0xd9]);
const pack = (o: Partial<FacePack> = {}): FacePack => ({ v: 1, img: `data:image/jpeg;base64,${jpeg(256).toString('base64')}`, pts: 'A'.repeat(FACE_PTS_CHARS), skin: '#c09070', ...o });
const put = (p: Player, audience: string, q = pack()) => p.api('PUT', '/me/face', { audience, pack: q }), see = async (p: Player, of: Player) => (await p.api('GET', `/players/${of.id}/face`)).status;

describe("a player's own face", () => {
  it('is shown to exactly the people the player chose', async () => {
    const [a, friend, blocked, other] = [await Player.create(w), await Player.create(w), await Player.create(w), await Player.create(w)]; await befriend(a, friend); await befriend(a, blocked); await a.api('PUT', `/social/blocks/${blocked.id}`, { kind: 'block', on: true });
    const all = () => Promise.all([a, friend, blocked, other].map((p) => see(p, a))); expect(await all()).toEqual([404, 404, 404, 404]); expect((await a.api('GET', '/me')).body.face).toBeNull();
    expect((await put(a, 'me')).status).toBe(200); expect(await all()).toEqual([200, 404, 404, 404]); expect((await a.api('GET', '/me/face')).body).toEqual({ audience: 'me', pack: pack() });
    await put(a, 'friends'); expect(await all()).toEqual([200, 200, 404, 404]); await put(a, 'everyone'); expect(await all()).toEqual([200, 200, 404, 200]); expect((await a.api('GET', '/me')).body.face).toEqual({ audience: 'everyone' });
    expect((await a.api('GET', '/me/export')).body.face).toMatchObject({ audience: 'everyone', pack: pack() }); await a.api('DELETE', '/me/face'); expect(await all()).toEqual([404, 404, 404, 404]);
  });
  it('tells players nearby when a face is shared, changed and removed', async () => {
    const a = await Player.create(w, { online: true }), b = await Player.create(w, { online: true }); a.place(0, 20); b.place(3, 20); const latest = () => b.log.flatMap((m) => JSON.stringify(m).includes(a.id) ? [JSON.stringify(m)] : []).filter((t) => t.includes('"appearance"')).at(-1) ?? '';
    await until(() => latest(), 'meeting'); expect(latest()).not.toContain('"face":"'); await put(a, 'me'); await put(a, 'everyone'); await until(() => latest().includes('"face":"'), 'the face'); const first = latest(); await put(a, 'everyone'); await until(() => latest().includes('"face":"') && latest() !== first, 'a new version');
    await a.api('DELETE', '/me/face'); await until(() => !latest().includes('"face":"'), 'the face to go'); await a.disconnect(); await b.disconnect();
  });
  it('keeps the faces of teens to themselves', async () => {
    const t = await Player.create(w, { ageBand: 'teen' }); expect((await put(t, 'me')).status).toBe(200); for (const to of ['friends', 'everyone']) expect((await put(t, to)).body.error.code).toBe('TEEN_PRIVACY');
  });
  it('accepts only a small face picture, nothing else', async () => {
    const p = await Player.create(w), img = (b: Buffer, type = 'jpeg') => pack({ img: `data:image/${type};base64,${b.toString('base64')}` }); expect(jpegSize(jpeg(256))).toEqual([256, 256]);
    for (const q of [img(jpeg(4000)), img(Buffer.from('<svg onload=alert(1)>'.repeat(3))), img(jpeg(256), 'svg+xml'), img(Buffer.concat([jpeg(256), Buffer.alloc(40000)])), pack({ img: 'https://example.com/me.jpg' }), pack({ pts: 'AAAA' }), pack({ skin: 'red;}' }), { ...pack(), name: 'x' }]) expect((await put(p, 'me', q)).status).toBe(400);
    expect((await put(p, 'world')).status).toBe(400);
  });
  it('can be taken down by staff, and then not shared again for a while unless an appeal succeeds', async () => {
    const a = await Player.create(w), m = await Player.create(w), b = await Player.create(w); await w.db.exec("UPDATE users SET role='moderator' WHERE id=$1", [m.id]); await put(a, 'everyone'); expect(await see(b, a)).toBe(200);
    expect((await m.api('POST', `/admin/players/${a.id}/action`, { action: 'remove_face', reason: 'This is not your face' })).status).toBe(200); expect(await see(b, a)).toBe(404); expect((await put(a, 'everyone')).body.error.code).toBe('FACE_REMOVED'); expect((await put(a, 'me')).status).toBe(200);
    await w.db.exec("UPDATE moderation_actions SET appeal_status='overturned' WHERE target_id=$1", [a.id]); expect((await put(a, 'everyone')).status).toBe(200);
  });
  it('disappears with the account', async () => {
    const a = await Player.create(w); await put(a, 'everyone'); expect((await a.api('DELETE', '/me', { confirm: 'DELETE' })).status).toBe(200); expect(await w.db.one('SELECT 1 AS x FROM player_faces WHERE user_id=$1', [a.id])).toBeFalsy();
  });
});
