import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanJpeg, cleanVideo } from '../server/media.ts';
import { sweepMoments } from '../server/moments.ts';
import { themeOf } from '../shared/moments.ts';
import { config } from '../server/config.ts';
import { Player, befriend, until, world, type World } from './helpers.ts';

type Any = any; // eslint-disable-line
let w: World; beforeAll(async () => { w = await world(); }); afterAll(() => w.close());
const file = (n: string) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url)), FACE = file('drawn-face.jpg'), MP4 = file('clip.mp4'), WEBM = file('clip.webm');
/** The same picture as a phone would save it, with a place and a comment inside. */
const tagged = Buffer.concat([FACE.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, 24]), Buffer.from('Exif\0\0GPS 18.9220 72.8'), Buffer.from([0xff, 0xfe, 0, 8]), Buffer.from('SECRET'), FACE.subarray(2), Buffer.from('SECRET AFTER THE END')]);
const share = (p: Player, o: Any = {}) => p.api('POST', '/moments', { kind: 'photo', audience: 'everyone', photo: tagged.toString('base64'), ...o });
const id = async (p: Player, o: Any = {}): Promise<string> => { const r = await share(p, o); expect(r.body).toHaveProperty('id'); return r.body.id; };
const get = (path: string, headers: Record<string, string> = {}) => fetch(`${w.url}${path}`, { headers });
const sees = async (p: Player, m: string) => (await p.api('GET', `/moments/${m}`)).status === 200;
const video = async (p: Player, m: string, body: Buffer, type = 'video/mp4') => { const r = await fetch(`${w.url}/api/v1/moments/${m}/video`, { method: 'PUT', headers: { authorization: `Bearer ${p.token}`, 'content-type': type }, body: new Uint8Array(body) }); return { status: r.status, body: await r.json() as Any }; };
const staff = async () => { const s = await Player.create(w); await w.db.exec("UPDATE users SET role='moderator' WHERE id=$1", [s.id]); return s; };
const kept = (m: string) => ['jpg', 'mp4', 'webm'].filter((e) => fs.existsSync(`${config.dataDir}/media/${m}.${e}`));

describe('moments', () => {
  it('are seen by exactly the people their author chose', async () => {
    const [a, friend, blocked, other, teen] = await Promise.all([Player.create(w), Player.create(w), Player.create(w), Player.create(w), Player.create(w, { ageBand: 'teen' })]); for (const p of [friend, blocked]) await befriend(a, p); await befriend(teen, a); await a.api('PUT', `/social/blocks/${blocked.id}`, { kind: 'block', on: true });
    const all = async (m: string) => Promise.all([a, friend, blocked, other, teen].map((p) => sees(p, m)));
    const [me, fr, ev] = [await id(a, { audience: 'me' }), await id(a, { audience: 'friends' }), await id(a)];
    expect(await all(me)).toEqual([true, false, false, false, false]); expect(await all(fr)).toEqual([true, true, false, false, true]); expect(await all(ev)).toEqual([true, true, false, true, true]);
    const stranger = await Player.create(w, { ageBand: 'teen' }); expect(await sees(stranger, ev)).toBe(false);
    const list = async (p: Player, tab: string) => (await p.api('GET', `/moments?tab=${tab}&user=${a.id}`)).body.moments.map((m: Any) => m.id).sort(); expect(await list(other, 'everyone')).toEqual([ev]); expect(await list(friend, 'friends')).toEqual([fr, ev].sort()); expect(await list(blocked, 'everyone')).toEqual([]);
    expect((await friend.api('GET', '/moments?tab=friends')).body.moments).toHaveLength(2); expect((await other.api('GET', '/moments?tab=mine')).body.moments).toHaveLength(0);
    await a.api('PUT', `/moments/${ev}`, { audience: 'me' }); expect(await sees(other, ev)).toBe(false); expect((await other.api('PUT', `/moments/${fr}`, { audience: 'everyone' })).status).toBe(404); expect((await other.api('DELETE', `/moments/${fr}`)).status).toBe(404);
  });
  it('keep picture addresses personal, and check them every time', async () => {
    const a = await Player.create(w), b = await Player.create(w), m = await id(a), other = await id(a), url = (await b.api('GET', `/moments/${m}`)).body.photo as string, ok = await get(url);
    expect(ok.status).toBe(200); expect(ok.headers.get('content-type')).toBe('image/jpeg'); expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
    for (const bad of [url.replace(/\?.*/, ''), url.replace(m, other), url.replace(b.id, a.id), url.replace(/\.\d+\./, '.9999999999.'), `${url}x`]) expect((await get(bad)).status).toBeGreaterThanOrEqual(400);
    await a.api('PUT', `/social/blocks/${b.id}`, { kind: 'block', on: true }); expect((await get(url)).status).toBe(404);
  });
  it('carry nothing about the camera, the time or the place', async () => {
    expect(tagged.includes('SECRET')).toBe(true); const a = await Player.create(w), m = (await a.api('GET', `/moments/${await id(a)}`)).body, saved = Buffer.from(await (await get(m.photo)).arrayBuffer()); expect(saved.includes('SECRET')).toBe(false); expect(saved.includes('GPS')).toBe(false); expect([m.w, m.h]).toEqual([cleanJpeg(FACE).w, cleanJpeg(FACE).h]); expect(saved.length).toBeGreaterThan(FACE.length * 0.9);
    const v = Buffer.from(MP4); expect(v.includes('+18.9220')).toBe(true); expect(cleanVideo(v)).toEqual({ type: 'mp4', seconds: 2 }); expect(v.includes('18.9220')).toBe(false); expect(v.includes('SecretTitle')).toBe(false); expect(v.length).toBe(MP4.length);
    const x = Buffer.from(WEBM); expect(x.includes('SecretTitle')).toBe(true); expect(cleanVideo(x).type).toBe('webm'); expect(x.includes('SecretTitle')).toBe(false);
  });
  it('refuse files that are not what they say', async () => {
    const a = await Player.create(w); for (const b of [Buffer.from('<svg onload=alert(1)></svg>'.repeat(4)), FACE.subarray(0, 300), Buffer.from([0xff, 0xd8, 0xff, 0xd9]), Buffer.concat([FACE.subarray(0, 2), Buffer.from([0xff, 0xe1, 0xff, 0xff])])]) expect((await share(a, { photo: b.toString('base64') })).status).toBe(400);
    for (const o of [{ audience: 'world' }, { caption: 'x'.repeat(281) }, { photo: 'https://example.com/a.jpg' }, { extra: 1 }]) expect((await share(a, o)).status).toBe(400);
    const m = await id(a, { kind: 'video' }); for (const b of [Buffer.from('not a video at all '.repeat(9)), Buffer.from(MP4.toString('latin1').replaceAll('avc1', 'hvc1'), 'latin1'), MP4.subarray(0, MP4.length - 50)]) expect((await video(a, m, b)).status).toBe(400); const long = Buffer.from(MP4), at = long.indexOf('mvhd') + 4; long.writeUInt32BE(long.readUInt32BE(at + 12) * 90, at + 16); expect((await video(a, m, long)).body.error.code).toBe('TOO_LONG'); expect((await video(a, m, MP4)).status).toBe(200);
  });
  it('show a video once it has arrived, and let players skip through it', async () => {
    const a = await Player.create(w), b = await Player.create(w), m = await id(a, { kind: 'video' }); expect(await sees(b, m)).toBe(false); expect((await video(b, m, MP4)).status).toBe(404); expect((await video(a, m, MP4)).status).toBe(200); expect((await video(a, m, MP4)).status).toBe(404);
    const v = (await b.api('GET', `/moments/${m}`)).body; expect(v).toMatchObject({ kind: 'video', seconds: 2 }); const part = await get(v.video, { range: 'bytes=4-7' }); expect(part.status).toBe(206); expect(part.headers.get('content-range')).toBe(`bytes 4-7/${MP4.length}`); expect(await part.text()).toBe('ftyp'); expect((await get(v.video, { range: 'bytes=-5' })).headers.get('content-length')).toBe('5'); expect((await get(v.video, { range: 'bytes=99999999-' })).status).toBe(416); expect((await get(v.video)).headers.get('content-type')).toBe('video/mp4');
    const late = await id(a, { kind: 'video' }); await w.db.exec("UPDATE moments SET created_at=now()-interval '2 hours' WHERE id=$1", [late]); await sweepMoments(w.db); expect(kept(late)).toEqual([]); expect(kept(m)).toEqual(['jpg', 'mp4']);
  });
  it('keep teens among friends', async () => {
    const t = await Player.create(w, { ageBand: 'teen' }), f = await Player.create(w), s = await Player.create(w); await befriend(t, f); expect((await share(t)).body.error.code).toBe('TEEN_PRIVACY'); const m = await id(t, { audience: 'friends' }); expect((await t.api('PUT', `/moments/${m}`, { audience: 'everyone' })).body.error.code).toBe('TEEN_PRIVACY'); expect([await sees(f, m), await sees(s, m)]).toEqual([true, false]);
    const open = await id(f), close = await id(f, { audience: 'friends' }); expect((await t.api('POST', `/moments/${open}/comments`, { text: 'hi' })).body.error.code).toBe('TEEN_PRIVACY'); expect((await t.api('POST', `/moments/${close}/comments`, { text: 'hi' })).status).toBe(200);
  });
  it('collect reactions and comments, and tell the author', async () => {
    const a = await Player.create(w, { online: true }), b = await Player.create(w), c = await Player.create(w), m = await id(a, { caption: 'Call me on +44 7700 900123, or shit happens' }); const v = (await b.api('GET', `/moments/${m}`)).body; expect(v.caption).toBe('Call me on [contact removed], or **** happens');
    await b.api('PUT', `/moments/${m}/reaction`, { kind: 'love' }); await b.api('PUT', `/moments/${m}/reaction`, { kind: 'fire' }); const r = (await c.api('PUT', `/moments/${m}/reaction`, { kind: 'fire' })).body; expect(r).toMatchObject({ counts: { fire: 2 }, my: 'fire' }); expect((await c.api('PUT', `/moments/${m}/reaction`, { kind: null })).body).toMatchObject({ counts: { fire: 1 }, my: null }); expect((await c.api('PUT', `/moments/${m}/reaction`, { kind: 'hate' })).status).toBe(400);
    await b.api('POST', `/moments/${m}/comments`, { text: 'Lovely!' }); await until(() => a.got('toast').some((t) => t.text === 'Lovely!'), 'a note'); const l = async (p: Player) => (await p.api('GET', `/moments/${m}/comments`)).body.comments; expect(await l(c)).toMatchObject([{ text: 'Lovely!', name: b.name, canDelete: false }]); expect((await l(a))[0].canDelete).toBe(true);
    await c.api('PUT', `/social/blocks/${b.id}`, { kind: 'block', on: true }); expect(await l(c)).toEqual([]); expect((await c.api('DELETE', `/moments/comments/${(await l(a))[0].id}`)).status).toBe(404); expect((await a.api('DELETE', `/moments/comments/${(await l(a))[0].id}`)).status).toBe(200); expect(await l(a)).toEqual([]);
    await w.db.exec("UPDATE users SET chat_restricted_until=now()+interval '1 hour' WHERE id=$1", [b.id]); expect((await b.api('POST', `/moments/${m}/comments`, { text: 'again' })).body.error.code).toBe('CHAT_RESTRICTED'); expect((await share(b)).body.error.code).toBe('CHAT_RESTRICTED'); await a.disconnect();
  });
  it('can be left at a spot, in the city and in the real world', async () => {
    const a = await Player.create(w, { online: true }), b = await Player.create(w, { online: true }); a.place(12, -6); b.place(-50, 0); const m = await id(a, { pin: true, caption: 'Here' }), hidden = await id(a, { pin: true, audience: 'me' }); await until(() => b.got('refresh').some((r) => r.what.includes('moments')), 'word of it');
    const pins = async (p: Player) => (await p.api('GET', '/moments/near')).body.pins; expect((await pins(b)).filter((p: Any) => p.name === a.name)).toMatchObject([{ id: m, x: 12, z: expect.closeTo(-7.4, 2), caption: 'Here' }]); expect((await pins(a)).some((p: Any) => p.id === hidden)).toBe(true); expect((await b.api('GET', `/moments/${m}`)).body.place).toBe('Beacon Plaza');
    a.place(1, 1, 0, 'in:mall'); expect((await share(a, { pin: true })).body.error.code).toBe('NO_PIN'); expect(await pins(a)).toEqual([]);
    const zone = 'world:18.922,72.835#1'; a.place(40, -25, 0, zone); b.place(0, 0, 0, 'world:18.922,72.835#2'); const r = await id(a, { pin: true }), near = (await pins(b)).find((p: Any) => p.id === r); expect(near.x).toBeCloseTo(40, 0); expect(near.z).toBeCloseTo(-26.4, 0); b.place(0, 0, 0, 'world:48.858,2.294#1'); expect(await pins(b)).toEqual([]);
    await w.db.exec("UPDATE moments SET created_at=now()-interval '8 days' WHERE id=$1", [m]); b.place(0, 0); expect((await pins(b)).some((p: Any) => p.id === m)).toBe(false); await a.disconnect(); await b.disconnect();
  });
  it('fill a feed page by page, a theme for the day and the plaza screen', async () => {
    const a = await Player.create(w), b = await Player.create(w); for (let i = 0; i < 12; i++) await id(a, { caption: `n${i}`, theme: i === 3 }); const one = (await b.api('GET', `/moments?user=${a.id}`)).body; expect(one.more).toBe(true); const two = (await b.api('GET', `/moments?user=${a.id}&before=${one.moments[9].id}`)).body; expect(two.more).toBe(false); expect([...one.moments, ...two.moments].map((m: Any) => m.caption)).toEqual(Array.from({ length: 12 }, (_, i) => `n${11 - i}`));
    const day = (await b.api('GET', '/moments?tab=theme')).body; expect(day.moments.filter((m: Any) => m.by.id === a.id).map((m: Any) => m.caption)).toEqual(['n3']); expect(day.theme).toEqual(themeOf(new Date().toISOString().slice(0, 10)));
    await b.api('PUT', `/moments/${one.moments[5].id}/reaction`, { kind: 'wow' }); await a.api('PUT', `/moments/${one.moments[5].id}/reaction`, { kind: 'wow' }); expect((await b.api('GET', '/moments/top')).body.moments[0].id).toBe(one.moments[5].id);
  });
  it('have a limit for each day and for space', async () => {
    const a = await Player.create(w); await id(a); for (let i = 0; i < 20 * config.rateScale; i++) await w.ctx.cache.hit(`moment:${a.id}`, 86400); expect((await share(a)).status).toBe(429); const b = await Player.create(w); await w.db.exec('UPDATE moments SET user_id=$1,bytes=400000000 WHERE user_id=$2', [b.id, a.id]); expect((await share(b)).body.error.code).toBe('NO_SPACE');
  });
  it('are hidden when three people report them, until staff decide', async () => {
    const a = await Player.create(w, { online: true }), s = await staff(), crowd = await Promise.all([1, 2, 3, 4].map(() => Player.create(w))), m = await id(a), n = await id(a), report = (p: Player, q: string) => p.api('POST', `/moments/${q}/report`, { category: 'sexual', description: 'Not ok' });
    await report(crowd[0], m); await report(crowd[0], m); await report(crowd[1], m); expect(await sees(crowd[3], m)).toBe(true); await report(crowd[2], m); expect(await sees(crowd[3], m)).toBe(false); expect((await a.api('GET', `/moments/${m}`)).body.held).toBe(true); expect((await report(a, n)).status).toBe(400);
    expect((await crowd[0].api('GET', '/admin/moments')).status).toBe(403); const q = (await s.api('GET', '/admin/moments')).body.moments.find((x: Any) => x.id === m); expect(q).toMatchObject({ state: 'hidden', name: a.name }); expect(q.reports).toHaveLength(3); expect((await get(q.photo)).status).toBe(200); expect((await s.api('GET', '/admin/reports')).body.reports.some((r: Any) => r.targetId === a.id)).toBe(false);
    expect((await s.api('POST', `/admin/moments/${m}`, { decision: 'keep' })).status).toBe(200); expect(await sees(crowd[3], m)).toBe(true); for (const p of crowd) await report(p, m); expect(await sees(crowd[3], m)).toBe(true);
    await report(crowd[0], n); await s.api('POST', `/admin/moments/${n}`, { decision: 'remove', reason: 'Not for everyone' }); expect(await sees(a, n)).toBe(false); await until(() => a.got('toast').some((t) => t.text === 'Not for everyone'), 'a word to the author'); expect((await a.api('GET', '/me')).body.notices[0]).toMatchObject({ action: 'remove_moment', reason: 'Not for everyone' });
    await a.api('POST', '/me/appeal', { message: 'This was a picture of my cat.' }); await w.db.exec("UPDATE moments SET state_at=now()-interval '40 days' WHERE id=$1", [n]); await sweepMoments(w.db); expect(kept(n)).toEqual(['jpg']); const ap = (await s.api('GET', '/admin/appeals')).body.appeals.find((x: Any) => x.targetId === a.id); await s.api('POST', `/admin/appeals/${ap.id}`, { outcome: 'overturned' }); expect(await sees(crowd[3], n)).toBe(true); await a.disconnect();
  });
  it('are gone when deleted, unless staff still have to look', async () => {
    const a = await Player.create(w), b = await Player.create(w), s = await staff(), m = await id(a), r = await id(a); await b.api('POST', `/moments/${r}/report`, { category: 'threat' }); await a.api('DELETE', `/moments/${m}`); expect(kept(m)).toEqual([]); await a.api('DELETE', `/moments/${r}`); expect([await sees(a, r), await sees(b, r)]).toEqual([false, false]); expect(kept(r)).toEqual(['jpg']);
    await s.api('POST', `/admin/moments/${r}`, { decision: 'keep' }); expect(await sees(b, r)).toBe(false); await w.db.exec("UPDATE moments SET state_at=now()-interval '31 days' WHERE id=$1", [r]); await sweepMoments(w.db); expect(kept(r)).toEqual([]);
  });
  it('are in the data export, and leave with the account', async () => {
    const a = await Player.create(w), b = await Player.create(w), m = await id(a, { caption: 'Mine' }), other = await id(b); await a.api('POST', `/moments/${other}/comments`, { text: 'Hello' }); await a.api('PUT', `/moments/${other}/reaction`, { kind: 'love' });
    const x = (await a.api('GET', '/me/export')).body; expect(x.moments).toMatchObject([{ id: m, caption: 'Mine' }]); expect((await get(x.moments[0].photo)).status).toBe(200); expect(x.momentComments).toMatchObject([{ body: 'Hello' }]);
    expect((await a.api('DELETE', '/me', { confirm: 'DELETE' })).status).toBe(200); expect(await sees(b, m)).toBe(false); expect(kept(m)).toEqual([]); expect((await b.api('GET', `/moments/${other}`)).body).toMatchObject({ comments: 0, counts: {} });
  });
});
