import fs from 'node:fs';
import path from 'node:path';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AREA, toGlobe, toLocal, zoneOrigin } from '../shared/geo.ts';
import { CAPTION_MAX, COMMENT_MAX, PHOTO_MAX, PIN_DAYS, REACTIONS, VIDEO_MAX, VIDEO_SECONDS, dayOf, themeOf, type Moment, type Pin } from '../shared/moments.ts';
import { districtAt, insideSolid } from '../shared/world.ts';
import type { Ctx } from './app.ts';
import { bus } from './bus.ts';
import { config } from './config.ts';
import type { Db, Tx } from './db.ts';
import { AppError, bad, denied, missing } from './errors.ts';
import { cleanJpeg, cleanVideo } from './media.ts';
import { audit } from './progress.ts';
import { cleanText } from './text.ts';

type Row = Record<string, any>; // eslint-disable-line
const DIR = path.join(config.dataDir, 'media'), photoFile = (id: string) => path.join(DIR, `${id}.jpg`), videoFile = (id: string, type: string) => path.join(DIR, `${id}.${type}`);
const wipe = (id: string) => Promise.all(['jpg', 'mp4', 'webm'].map((e) => fs.promises.rm(path.join(DIR, `${id}.${e}`), { force: true })));
/** Who may see a moment, for the viewer in $1. Strangers' pictures are never shown to teens. */
const SEES = `(m.state='live' AND u.status='active' AND (m.user_id=$1 OR (NOT EXISTS(SELECT 1 FROM blocks b WHERE b.kind='block' AND ((b.user_id=$1 AND b.target_id=m.user_id) OR (b.user_id=m.user_id AND b.target_id=$1)))
  AND (m.audience<>'me' AND EXISTS(SELECT 1 FROM friendships f WHERE f.status='accepted' AND ((f.requester_id=$1 AND f.recipient_id=m.user_id) OR (f.recipient_id=$1 AND f.requester_id=m.user_id)))
    OR (m.audience='everyone' AND (SELECT age_band FROM users WHERE id=$1)<>'teen')))))`;
const COLS = `m.*, to_char(m.theme,'YYYY-MM-DD') AS day, u.display_name AS name, (SELECT COALESCE(jsonb_object_agg(k,n),'{}') FROM (SELECT kind AS k,count(*) AS n FROM moment_reactions WHERE moment_id=m.id GROUP BY kind) c) AS counts,
  (SELECT kind FROM moment_reactions WHERE moment_id=m.id AND user_id=$1) AS my, (SELECT count(*) FROM moment_comments WHERE moment_id=m.id)::int AS comments`;
const FROM = 'FROM moments m JOIN users u ON u.id=m.user_id';

/** Pictures and videos are loaded by the page itself, which cannot send a sign-in header. Their address carries a pass for one person, and who may see the moment is still checked each time. */
const sign = (s: string) => createHmac('sha256', config.jwtSecret).update(`moment-media:${s}`).digest('base64url').slice(0, 32);
const pass = (viewer: string, id: string) => { const s = `${viewer}.${(Math.floor(Date.now() / 3600000) + 3) * 3600}`; return `${s}.${sign(`${s}.${id}`)}`; };
function viewerOf(t: string, id: string): string | null { const [v, exp, mac] = t.split('.'); if (!mac || !(Number(exp) * 1000 > Date.now())) return null; const want = Buffer.from(sign(`${v}.${exp}.${id}`)), got = Buffer.from(mac); return want.length === got.length && timingSafeEqual(want, got) ? v : null; }
const link = (viewer: string, id: string, kind: 'photo' | 'video') => `/api/v1/moments/${id}/media/${kind}?t=${pass(viewer, id)}`;
const view = (r: Row, me: string): Moment => ({
  id: r.id, kind: r.kind, by: { id: r.user_id, name: r.name }, mine: r.user_id === me, audience: r.audience, caption: r.caption, theme: r.day ? themeOf(r.day).name : null, w: r.width, h: r.height, seconds: r.seconds, at: new Date(r.created_at).toISOString(),
  photo: link(me, r.id, 'photo'), ...(r.kind === 'video' ? { video: link(me, r.id, 'video') } : {}), place: r.place, counts: Object.fromEntries(Object.entries(r.counts as object).map(([k, n]) => [k, Number(n)])), my: r.my, comments: r.comments, ...(r.state === 'hidden' ? { held: true } : {}),
});
/** With the account goes everything it posted. Files with an open report are kept for staff for 30 days, out of everybody else's sight. */
export async function eraseMoments(t: Tx, user: string): Promise<string[]> {
  await t.exec('DELETE FROM moment_comments WHERE user_id=$1', [user]); await t.exec('DELETE FROM moment_reactions WHERE user_id=$1', [user]);
  await t.exec("UPDATE moments m SET state='deleted',state_at=now() WHERE user_id=$1 AND state<>'removed' AND EXISTS(SELECT 1 FROM moderation_reports r WHERE r.moment_id=m.id AND r.status='open')", [user]);
  return (await t.rows("DELETE FROM moments WHERE user_id=$1 AND state NOT IN ('deleted','removed') RETURNING id", [user])).map((r) => r.id);
}
export const wipeFiles = async (ids: string[]) => { for (const id of ids) await wipe(id).catch(() => {}); };
/** Uploads that never finished, and removed moments whose time for an appeal is over. */
export async function sweepMoments(db: Db): Promise<void> {
  await wipeFiles((await db.rows("DELETE FROM moments m WHERE (state='uploading' AND created_at<now()-interval '1 hour') OR (state IN ('removed','deleted') AND state_at<now()-interval '30 days' AND NOT EXISTS(SELECT 1 FROM moderation_actions a WHERE a.moment_id=m.id AND a.appeal_status='open') AND NOT EXISTS(SELECT 1 FROM moderation_reports r WHERE r.moment_id=m.id AND r.status='open')) RETURNING id")).map((r) => r.id));
}
export const exportMoments = async (db: Db, id: string) => ({
  moments: (await db.rows('SELECT id,kind,state,audience,caption,place,lat,lon,x,z,created_at FROM moments WHERE user_id=$1 ORDER BY created_at', [id])).map((r) => ({ ...r, photo: link(id, r.id, 'photo'), ...(r.kind === 'video' ? { video: link(id, r.id, 'video') } : {}) })),
  momentComments: await db.rows('SELECT body,created_at FROM moment_comments WHERE user_id=$1 ORDER BY created_at', [id]),
});

export function momentRoutes(api: FastifyInstance, { db, cache, hub }: Ctx): void {
  const uid = (r: FastifyRequest) => z.uuid().parse((r.params as { id: string }).id), audience = z.enum(['me', 'friends', 'everyone']);
  const limit = async (key: string, max: number, ttl: number, text: string) => { if ((await cache.hit(key, ttl)) > max * config.rateScale) throw new AppError(429, 'RATE_LIMITED', text); };
  const one = async (me: string, id: string): Promise<Row> => { const r = await db.one(`SELECT ${COLS} ${FROM} WHERE m.id=$2 AND (${SEES} OR (m.user_id=$1 AND m.state='hidden'))`, [me, id]); if (!r) throw missing('That moment'); return r; };
  const talker = async (me: string) => { const u = (await db.one('SELECT age_band,chat_restricted_until>now() AS quiet FROM users WHERE id=$1', [me]))!; if (u.quiet) throw denied('Posting is paused on your account while chat is restricted.', 'CHAT_RESTRICTED'); return u; };
  const teenLimit = (u: Row, a: string) => { if (u.age_band === 'teen' && a === 'everyone') throw bad('TEEN_PRIVACY', 'On a teen account, moments can be shared with friends only.'); };
  /** Tells people around a new pin to look again. It says nothing about who or what, because not everyone may see it. */
  const nudge = (zone?: string) => { for (const c of hub.clients.values()) if (c.zone === zone) bus.send(c.userId, { t: 'refresh', what: ['moments'] }); };

  api.get('/moments', async (req) => {
    const q = z.object({ tab: z.enum(['everyone', 'friends', 'mine', 'theme']).default('everyone'), user: z.uuid().optional(), before: z.uuid().optional() }).parse(req.query), me = req.user.id, today = themeOf(dayOf(Date.now()));
    const rows = await db.rows(`SELECT ${COLS} ${FROM} WHERE (${SEES} OR ($2='mine' AND m.user_id=$1 AND m.state='hidden')) AND ($3::uuid IS NULL OR m.user_id=$3) AND ($3::uuid IS NOT NULL OR CASE $2 WHEN 'mine' THEN m.user_id=$1 WHEN 'friends' THEN m.user_id<>$1 AND EXISTS(SELECT 1 FROM friendships f WHERE f.status='accepted' AND ((f.requester_id=$1 AND f.recipient_id=m.user_id) OR (f.recipient_id=$1 AND f.requester_id=m.user_id))) WHEN 'theme' THEN m.theme=$5::date ELSE m.audience='everyone' END)
      AND ($4::uuid IS NULL OR (m.created_at,m.id)<(SELECT created_at,id FROM moments WHERE id=$4)) ORDER BY m.created_at DESC,m.id DESC LIMIT 11`, [me, q.tab, q.user ?? null, q.before ?? null, today.day]);
    return { theme: today, moments: rows.slice(0, 10).map((r) => view(r, me)), more: rows.length > 10 };
  });
  /** What the plaza screen shows: the most loved public photos of the week. */
  api.get('/moments/top', async (req) => ({ moments: (await db.rows(`SELECT ${COLS} ${FROM} WHERE ${SEES} AND m.audience='everyone' AND m.kind='photo' AND m.created_at>now()-interval '7 days' ORDER BY (SELECT count(*) FROM moment_reactions WHERE moment_id=m.id) DESC,m.created_at DESC LIMIT 6`, [req.user.id])).map((r) => view(r, req.user.id)) }));
  /** Moments left at a spot around the player. */
  api.get('/moments/near', async (req) => {
    const me = req.user.id, zone = hub.clients.get(me)?.zone ?? '', o = zoneOrigin(zone); if (!o && !zone.startsWith('city')) return { pins: [] };
    const a = o && toGlobe(o, -AREA, AREA), b = o && toGlobe(o, AREA, -AREA), rows = await db.rows(`SELECT m.id,m.kind,m.caption,m.width,m.height,m.x,m.z,m.lat,m.lon,u.display_name AS name ${FROM} WHERE ${SEES} AND m.created_at>now()-interval '${PIN_DAYS} days' AND ${o ? 'm.lat BETWEEN $2 AND $3 AND m.lon BETWEEN $4 AND $5' : 'm.x IS NOT NULL'} ORDER BY m.created_at DESC LIMIT 40`, o ? [me, a!.lat, b!.lat, a!.lon, b!.lon] : [me]);
    return { pins: rows.map((r): Pin => { const [x, zz] = o ? toLocal(o, { lat: r.lat, lon: r.lon }) : [r.x, r.z]; return { id: r.id, kind: r.kind, name: r.name, caption: r.caption, w: r.width, h: r.height, x, z: zz, photo: link(me, r.id, 'photo'), ...(r.kind === 'video' ? { video: link(me, r.id, 'video') } : {}) }; }) };
  });
  api.get('/moments/:id', async (req) => view(await one(req.user.id, uid(req)), req.user.id));

  api.post('/moments', { bodyLimit: Math.ceil(PHOTO_MAX * 1.4) + 4096 }, async (req) => {
    const b = z.strictObject({ kind: z.enum(['photo', 'video']), audience, caption: z.string().max(CAPTION_MAX).default(''), photo: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(Math.ceil(PHOTO_MAX * 1.34)), theme: z.boolean().default(false), pin: z.boolean().default(false) }).parse(req.body), me = req.user.id;
    teenLimit(await talker(me), b.audience); await limit(`moment:${me}`, 20, 86400, 'You have shared 20 moments today. Please come back tomorrow.');
    const used = Number((await db.one('SELECT COALESCE(sum(bytes),0) AS n FROM moments WHERE user_id=$1', [me]))!.n); if (used > config.mediaMbPerPlayer * 1048576) throw bad('NO_SPACE', 'Your moments have used all their space. Delete some older ones first.');
    const pic = cleanJpeg(Buffer.from(b.photo, 'base64')), c = hub.clients.get(me), o = c && zoneOrigin(c.zone), city = !!c?.zone.startsWith('city');
    if (b.pin && !o && !city) throw bad('NO_PIN', 'Moments can be left outdoors only. Step outside first, or share it without a spot.');
    // it floats a step in front of its author, unless there is a wall
    const [px, , pz, yaw] = c?.pose ?? [0, 0, 0, 0], ax = px - Math.sin(yaw) * 1.4, az = pz - Math.cos(yaw) * 1.4, geo = c && hub.geos.get(c.zone), free = city ? !insideSolid(ax, 0.5, az, -0.4) : geo?.open(ax, az, 0.4) ?? true, x = free ? ax : px, zz = free ? az : pz;
    const g = o && b.pin ? toGlobe(o, x, zz) : null, place = !b.pin ? null : city ? districtAt(c!.pose[0], c!.pose[2])?.name ?? 'Beacon City' : hub.geos.get(c!.zone)?.district(c!.pose[0], c!.pose[2]) ?? 'Real World';
    const r = (await db.one('INSERT INTO moments(user_id,kind,state,audience,caption,theme,width,height,bytes,place,x,z,lat,lon) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id', [me, b.kind, 'uploading', b.audience, cleanText(b.caption), b.theme ? dayOf(Date.now()) : null, pic.w, pic.h, pic.data.length, place, city && b.pin ? x : null, city && b.pin ? zz : null, g?.lat ?? null, g?.lon ?? null]))!;
    await fs.promises.mkdir(DIR, { recursive: true }); await fs.promises.writeFile(photoFile(r.id), pic.data, { mode: 0o600 });
    if (b.kind === 'photo') { await db.exec("UPDATE moments SET state='live' WHERE id=$1", [r.id]); if (b.pin) nudge(c!.zone); }
    return { id: r.id };
  });
  {
    const waiting = async (req: FastifyRequest) => { if (!(await db.one("SELECT 1 AS x FROM moments WHERE id=$1 AND user_id=$2 AND kind='video' AND state='uploading'", [uid(req), req.user.id]))) throw missing('That upload'); };
    for (const t of ['video/mp4', 'video/webm', 'video/quicktime']) api.addContentTypeParser(t, { parseAs: 'buffer', bodyLimit: VIDEO_MAX }, (_q, body, done) => done(null, body));
    // whether this upload is expected is settled before its megabytes are read
    api.put('/moments/:id/video', { bodyLimit: VIDEO_MAX, preParsing: async (req) => { await waiting(req); } }, async (req) => {
      const id = uid(req); if (!Buffer.isBuffer(req.body)) throw bad('BAD_FILE', 'Please choose an MP4 or WebM video.'); const v = cleanVideo(req.body); if (v.seconds > VIDEO_SECONDS + 1) throw bad('TOO_LONG', `Videos can be up to ${VIDEO_SECONDS} seconds long.`);
      await fs.promises.writeFile(videoFile(id, v.type), req.body, { mode: 0o600 }); const n = await db.exec("UPDATE moments SET state='live',video_type=$2,seconds=$3,bytes=bytes+$4 WHERE id=$1 AND state='uploading'", [id, v.type, v.seconds || null, req.body.length]); if (!n) { await wipe(id); throw missing('That upload'); }
      nudge(hub.clients.get(req.user.id)?.zone); return { id };
    });
  }
  api.get('/moments/:id/media/:kind', { config: { open: true, media: true } }, async (req, reply) => {
    const id = uid(req), kind = z.enum(['photo', 'video']).parse((req.params as { kind: string }).kind), me = viewerOf(z.object({ t: z.string().max(200) }).parse(req.query).t, id); if (!me) throw missing('That picture');
    const r = await db.one(`SELECT m.video_type ${FROM} WHERE m.id=$2 AND EXISTS(SELECT 1 FROM users v WHERE v.id=$1 AND v.status='active') AND (${SEES} OR (m.user_id=$1 AND m.state='hidden') OR (m.state<>'uploading' AND EXISTS(SELECT 1 FROM users s WHERE s.id=$1 AND s.role IN ('moderator','admin'))))`, [me, id]); if (!r || (kind === 'video' && !r.video_type)) throw missing('That picture');
    const file = kind === 'photo' ? photoFile(id) : videoFile(id, r.video_type), size = (await fs.promises.stat(file).catch(() => null))?.size; if (!size) throw missing('That picture');
    reply.header('cache-control', 'private, max-age=600').header('accept-ranges', 'bytes').header('content-disposition', 'inline').type(kind === 'photo' ? 'image/jpeg' : `video/${r.video_type}`);
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? ''); if (!m || (!m[1] && !m[2])) return reply.header('content-length', size).send(fs.createReadStream(file));
    const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])), to = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1; if (from > to) return reply.code(416).header('content-range', `bytes */${size}`).send();
    return reply.code(206).header('content-range', `bytes ${from}-${to}/${size}`).header('content-length', to - from + 1).send(fs.createReadStream(file, { start: from, end: to }));
  });
  api.put('/moments/:id', async (req) => {
    const b = z.strictObject({ audience }).parse(req.body), me = req.user.id; teenLimit(await talker(me), b.audience);
    if (!(await db.exec("UPDATE moments SET audience=$3 WHERE id=$1 AND user_id=$2 AND state='live'", [uid(req), me, b.audience]))) throw missing('That moment'); return view(await one(me, uid(req)), me);
  });
  api.delete('/moments/:id', async (req) => {
    const id = uid(req), n = await db.exec("UPDATE moments SET state='deleted',state_at=now() WHERE id=$1 AND user_id=$2 AND state IN ('live','hidden','uploading')", [id, req.user.id]); if (!n) throw missing('That moment');
    if (await db.exec("DELETE FROM moments m WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM moderation_reports r WHERE r.moment_id=m.id AND r.status='open')", [id])) await wipe(id); nudge(hub.clients.get(req.user.id)?.zone); return { ok: true };
  });
  api.put('/moments/:id/reaction', async (req) => {
    const b = z.strictObject({ kind: z.enum(REACTIONS).nullable() }).parse(req.body), me = req.user.id, m = await one(me, uid(req));
    if (b.kind) await db.exec('INSERT INTO moment_reactions(moment_id,user_id,kind) VALUES ($1,$2,$3) ON CONFLICT (moment_id,user_id) DO UPDATE SET kind=$3', [m.id, me, b.kind]); else await db.exec('DELETE FROM moment_reactions WHERE moment_id=$1 AND user_id=$2', [m.id, me]);
    if (b.kind && !m.my && m.user_id !== me && (await cache.hit(`mreact:${m.id}:${me}`, 86400)) === 1 && (await cache.hit(`mnote:${m.user_id}`, 60)) <= 3) bus.send(m.user_id, { t: 'toast', kind: 'good', title: 'Someone likes your moment', text: m.caption || undefined });
    return view(await one(me, m.id), me);
  });
  api.get('/moments/:id/comments', async (req) => {
    const me = req.user.id, m = await one(me, uid(req));
    return { comments: (await db.rows(`SELECT c.id,c.body AS text,c.created_at AS at,u.id AS "byId",u.display_name AS name FROM moment_comments c JOIN users u ON u.id=c.user_id WHERE c.moment_id=$2 AND u.status='active' AND NOT EXISTS(SELECT 1 FROM blocks b WHERE b.kind='block' AND ((b.user_id=$1 AND b.target_id=c.user_id) OR (b.user_id=c.user_id AND b.target_id=$1))) ORDER BY c.created_at DESC LIMIT 100`, [me, m.id])).reverse().map((c) => ({ ...c, canDelete: c.byId === me || m.user_id === me })) };
  });
  api.post('/moments/:id/comments', async (req) => {
    const b = z.strictObject({ text: z.string().trim().min(1).max(COMMENT_MAX) }).parse(req.body), me = req.user.id, u = await talker(me), m = await one(me, uid(req)), text = cleanText(b.text); if (!text) throw bad('EMPTY', 'Write something first.');
    if (u.age_band === 'teen' && m.audience === 'everyone') throw bad('TEEN_PRIVACY', 'On a teen account, you can comment on moments shared with friends only.'); await limit(`mcomment:${me}`, 30, 600, 'You have written a lot of comments. Please wait a while.');
    await db.exec('INSERT INTO moment_comments(moment_id,user_id,body) VALUES ($1,$2,$3)', [m.id, me, text]); if (m.user_id !== me && (await cache.hit(`mnote:${m.user_id}`, 60)) <= 3) bus.send(m.user_id, { t: 'toast', kind: 'info', title: `${hub.clients.get(me)?.info.name ?? 'Someone'} commented on your moment`, text }); return { ok: true };
  });
  api.delete('/moments/comments/:id', async (req) => { if (!(await db.exec('DELETE FROM moment_comments c WHERE id=$1 AND (user_id=$2 OR EXISTS(SELECT 1 FROM moments m WHERE m.id=c.moment_id AND m.user_id=$2))', [uid(req), req.user.id]))) throw missing('That comment'); return { ok: true }; });
  /** Three different people reporting a moment hides it until staff have looked. Staff can keep it, and then it stays. */
  api.post('/moments/:id/report', async (req) => {
    const b = z.strictObject({ category: z.enum(['harassment', 'hate', 'sexual', 'threat', 'scam', 'personal_info', 'other']), description: z.string().max(1000).default('') }).parse(req.body), me = req.user.id, m = await one(me, uid(req)); if (m.user_id === me) throw bad('SELF', 'This moment is yours. You can delete it.');
    await limit(`report:${me}`, 10, 3600, 'You have sent a lot of reports. Please wait a while.'); const comments = await db.rows('SELECT u.display_name AS name,c.body FROM moment_comments c JOIN users u ON u.id=c.user_id WHERE c.moment_id=$1 ORDER BY c.created_at DESC LIMIT 20', [m.id]);
    if (!(await db.one("SELECT 1 AS x FROM moderation_reports WHERE moment_id=$1 AND reporter_id=$2 AND status='open'", [m.id, me]))) { const r = (await db.one('INSERT INTO moderation_reports(reporter_id,target_id,category,description,context,moment_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [me, m.user_id, b.category, b.description, JSON.stringify({ moment: m.id, caption: m.caption, comments }), m.id]))!; await audit(db, me, 'report.created', r.id, { category: b.category, moment: m.id }); }
    await db.exec("UPDATE moments SET state='hidden',state_at=now() WHERE id=$1 AND state='live' AND NOT reviewed AND (SELECT count(DISTINCT reporter_id) FROM moderation_reports WHERE moment_id=$1 AND status='open')>=3", [m.id]);
    return { message: 'Thank you. A moderator will look at this. The other player is never told who reported them.' };
  });
}
/** Staff tools. Routes are registered next to the other team tools, which check the role first. */
export function momentReview(api: FastifyInstance, { db }: Ctx, mod: { preHandler: (r: FastifyRequest) => Promise<void> }): void {
  api.get('/admin/moments', mod, async (req) => ({
    moments: (await db.rows(`SELECT m.id,m.kind,m.state,m.audience,m.caption,m.place,m.created_at AS at,u.id AS "byId",u.display_name AS name,(SELECT jsonb_agg(jsonb_build_object('category',r.category,'description',r.description,'by',x.display_name) ORDER BY r.created_at) FROM moderation_reports r JOIN users x ON x.id=r.reporter_id WHERE r.moment_id=m.id AND r.status='open') AS reports
      ${FROM} WHERE EXISTS(SELECT 1 FROM moderation_reports r WHERE r.moment_id=m.id AND r.status='open') OR m.state='hidden' ORDER BY m.state='hidden' DESC,m.created_at LIMIT 50`)).map((r) => ({ ...r, photo: link(req.user.id, r.id, 'photo'), ...(r.kind === 'video' ? { video: link(req.user.id, r.id, 'video') } : {}) })),
  }));
  api.post('/admin/moments/:id', mod, async (req) => {
    const b = z.discriminatedUnion('decision', [z.strictObject({ decision: z.literal('keep') }), z.strictObject({ decision: z.literal('remove'), reason: z.string().trim().min(3).max(500) })]).parse(req.body), id = z.uuid().parse((req.params as { id: string }).id), me = req.user.id;
    const m = await db.one('SELECT m.user_id,u.role FROM moments m JOIN users u ON u.id=m.user_id WHERE m.id=$1', [id]); if (!m) throw missing('That moment'); if (m.user_id === me || (m.role !== 'player' && req.user.role !== 'admin')) throw new AppError(403, 'FORBIDDEN', 'You cannot moderate this account.');
    await db.tx(async (t) => {
      if (b.decision === 'keep') { await t.exec("UPDATE moments SET reviewed=true,state=CASE WHEN state='hidden' THEN 'live' ELSE state END WHERE id=$1", [id]); await t.exec("UPDATE moderation_reports SET status='dismissed',handled_by=$2 WHERE moment_id=$1 AND status='open'", [id, me]); }
      else { await t.exec("UPDATE moments SET state='removed',state_at=now() WHERE id=$1", [id]); await t.exec("UPDATE moderation_reports SET status='actioned',handled_by=$2 WHERE moment_id=$1 AND status='open'", [id, me]); await t.exec("INSERT INTO moderation_actions(moderator_id,target_id,action,reason,moment_id) VALUES ($1,$2,'remove_moment',$3,$4)", [me, m.user_id, b.reason, id]); }
      await audit(t, me, `moment.${b.decision}`, id, b);
    });
    if (b.decision === 'remove') { bus.send(m.user_id, { t: 'toast', kind: 'warn', title: 'A moment you shared was removed', text: b.reason }); bus.send(m.user_id, { t: 'refresh', what: ['me'] }); } return { ok: true };
  });
}
