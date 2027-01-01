import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Ctx } from './app.ts';
import type { Privacy } from './auth.ts';
import { bus } from './bus.ts';
import { areFriends, canEnter, holder, isBlocked, property } from './commerce.ts';
import { AppError, bad, conflict, denied, missing } from './errors.ts';
import { audit } from './progress.ts';

const PAIR = 'LEAST(requester_id,recipient_id)=LEAST($1::uuid,$2::uuid) AND GREATEST(requester_id,recipient_id)=GREATEST($1::uuid,$2::uuid)';

export function socialRoutes(api: FastifyInstance, { db, cache, hub }: Ctx): void {
  const uid = (r: FastifyRequest) => z.uuid().parse((r.params as { id: string }).id);
  const limit = async (key: string, max: number, ttl: number, what: string) => { if ((await cache.hit(key, ttl)) > max) throw new AppError(429, 'RATE_LIMITED', `You have sent a lot of ${what}. Please wait a while.`); };
  const ping = (...ids: string[]) => { for (const id of ids) bus.send(id, { t: 'refresh', what: ['social'] }); };

  api.get('/social', async (req) => {
    const me = req.user.id;
    const rows = await db.rows(`SELECT f.*, u.id, u.display_name AS name, u.privacy_settings AS privacy, p.level, EXISTS(SELECT 1 FROM friend_favourites x WHERE x.user_id=$1 AND x.friend_id=u.id) AS favourite
      FROM friendships f JOIN users u ON u.id=CASE WHEN f.requester_id=$1 THEN f.recipient_id ELSE f.requester_id END JOIN player_profiles p ON p.user_id=u.id WHERE (f.requester_id=$1 OR f.recipient_id=$1) AND u.status='active' ORDER BY favourite DESC, name`, [me]);
    const friends = rows.filter((r) => r.status === 'accepted');
    const seen = await cache.getMany(friends.map((f) => `presence:${f.id}`));
    const invites = await db.rows('SELECT i.id,i.kind,i.target,i.expires_at AS "expiresAt",u.display_name AS "from",u.id AS "fromId",p.name AS "propertyName" FROM invitations i JOIN users u ON u.id=i.from_id LEFT JOIN properties p ON p.id=i.target WHERE i.to_id=$1 AND i.status=\'pending\' AND i.expires_at>now() ORDER BY i.created_at DESC', [me]);
    const blocked = await db.rows('SELECT b.kind,u.id,u.display_name AS name FROM blocks b JOIN users u ON u.id=b.target_id WHERE b.user_id=$1 ORDER BY name', [me]);
    return {
      friends: friends.map((f, i) => ({ id: f.id, name: f.name, level: f.level, favourite: f.favourite, presence: (f.privacy as Privacy).presence === 'nobody' || !seen[i] || seen[i] === 'invisible' ? 'offline' : seen[i] })),
      incoming: rows.filter((r) => r.status === 'pending' && r.recipient_id === me).map((r) => ({ id: r.id, name: r.name, level: r.level })),
      outgoing: rows.filter((r) => r.status === 'pending' && r.requester_id === me).map((r) => ({ id: r.id, name: r.name })),
      invites, blocked: blocked.filter((b) => b.kind === 'block').map(({ id, name }) => ({ id, name })), muted: blocked.filter((b) => b.kind === 'mute').map(({ id, name }) => ({ id, name })),
    };
  });
  /** People standing near you right now. */
  api.get('/social/nearby', async (req) => {
    const c = hub.clients.get(req.user.id);
    if (!c) return { players: [] };
    return { players: [...hub.clients.values()].filter((o) => o !== c && o.zone === c.zone && o.presence !== 'invisible' && !c.blocked.has(o.userId) && Math.hypot(o.pose[0] - c.pose[0], o.pose[2] - c.pose[2]) < 60).slice(0, 30).map((o) => ({ id: o.userId, name: o.info.name, level: o.info.level })) };
  });
  api.get('/social/players/:id', async (req) => {
    const id = uid(req), me = req.user.id;
    const u = await db.one('SELECT u.id,u.display_name AS name,u.privacy_settings,p.level,p.reputation FROM users u JOIN player_profiles p ON p.user_id=u.id WHERE u.id=$1 AND u.status=\'active\'', [id]);
    if (!u || (id !== me && await isBlocked(db, me, id) && !(await db.one('SELECT 1 AS x FROM blocks WHERE user_id=$1 AND target_id=$2 AND kind=\'block\'', [me, id])))) throw missing('That player');
    const friend = await areFriends(db, me, id);
    return { id: u.id, name: u.name, level: u.level, reputation: u.reputation, friend, achievements: (u.privacy_settings as Privacy).showAchievements || id === me ? (await db.rows('SELECT achievement_id AS id FROM achievements WHERE user_id=$1', [id])).map((r) => r.id) : null };
  });

  // ------------------------------------------------------------ friends
  api.post('/social/requests', async (req) => {
    const b = z.union([z.object({ playerId: z.uuid() }), z.object({ name: z.string().trim().min(2).max(24) })]).parse(req.body), me = req.user.id;
    await limit(`freq:${me}`, 15, 3600, 'friend requests');
    const u = 'playerId' in b ? await db.one('SELECT id,privacy_settings FROM users WHERE id=$1 AND status=\'active\'', [b.playerId]) : await db.one('SELECT id,privacy_settings FROM users WHERE lower(display_name)=lower($1) AND status=\'active\'', [b.name]);
    if (!u) throw missing('That player');
    if (u.id === me) throw bad('SELF', 'That is you!');
    // same answer for a block and for "no requests", so neither can be told apart
    if (await isBlocked(db, me, u.id) || (u.privacy_settings as Privacy).friendRequests === 'nobody') {
      // a pending request from them still means yes
      if (!(await db.one('SELECT 1 AS x FROM friendships WHERE requester_id=$1 AND recipient_id=$2 AND status=\'pending\'', [u.id, me])) || await isBlocked(db, me, u.id)) throw denied('This player is not accepting friend requests.', 'REQUESTS_CLOSED');
    }
    const r = await db.tx(async (t) => {
      const ex = await t.one(`SELECT * FROM friendships WHERE ${PAIR} FOR UPDATE`, [me, u.id]);
      if (ex?.status === 'accepted') throw conflict('ALREADY_FRIENDS', 'You are already friends.');
      if (ex && ex.requester_id === me) throw conflict('ALREADY_SENT', 'Your request is already on its way.');
      if (ex) { await t.exec(`UPDATE friendships SET status='accepted' WHERE ${PAIR}`, [me, u.id]); return 'accepted'; }
      await t.exec('INSERT INTO friendships(requester_id,recipient_id,status) VALUES ($1,$2,\'pending\') ON CONFLICT DO NOTHING', [me, u.id]);
      return 'pending';
    });
    if (r === 'pending') bus.send(u.id, { t: 'toast', kind: 'info', title: 'New friend request', text: 'Open Social to answer.' });
    ping(me, u.id);
    return { status: r };
  });
  api.post('/social/requests/:id/respond', async (req) => {
    const b = z.object({ accept: z.boolean() }).parse(req.body), from = uid(req);
    const n = b.accept ? await db.exec('UPDATE friendships SET status=\'accepted\' WHERE requester_id=$1 AND recipient_id=$2 AND status=\'pending\'', [from, req.user.id]) : await db.exec('DELETE FROM friendships WHERE requester_id=$1 AND recipient_id=$2 AND status=\'pending\'', [from, req.user.id]);
    if (!n) throw missing('That request');
    ping(req.user.id, ...(b.accept ? [from] : []));
    return { ok: true };
  });
  api.delete('/social/friends/:id', async (req) => { await db.exec(`DELETE FROM friendships WHERE ${PAIR}`, [req.user.id, uid(req)]); await db.exec('DELETE FROM friend_favourites WHERE (user_id=$1 AND friend_id=$2) OR (user_id=$2 AND friend_id=$1)', [req.user.id, uid(req)]); ping(req.user.id, uid(req)); return { ok: true }; });
  api.put('/social/friends/:id/favourite', async (req) => {
    const b = z.object({ favourite: z.boolean() }).parse(req.body), id = uid(req);
    if (!(await areFriends(db, req.user.id, id))) throw missing('That friend');
    await db.exec(b.favourite ? 'INSERT INTO friend_favourites(user_id,friend_id) VALUES ($1,$2) ON CONFLICT DO NOTHING' : 'DELETE FROM friend_favourites WHERE user_id=$1 AND friend_id=$2', [req.user.id, id]);
    return b;
  });
  api.get('/social/messages/:id', async (req) => {
    const id = uid(req);
    if (await isBlocked(db, req.user.id, id)) return { messages: [] };
    const rows = await db.rows('SELECT id,from_id AS "from",body AS text,created_at AS at FROM direct_messages WHERE LEAST(from_id,to_id)=LEAST($1::uuid,$2::uuid) AND GREATEST(from_id,to_id)=GREATEST($1::uuid,$2::uuid) ORDER BY id DESC LIMIT 30', [req.user.id, id]);
    return { messages: rows.reverse() };
  });

  // ------------------------------------------------------------ safety
  api.put('/social/blocks/:id', async (req) => {
    const b = z.object({ kind: z.enum(['block', 'mute']), on: z.boolean() }).parse(req.body), id = uid(req), me = req.user.id;
    if (id === me) throw bad('SELF', 'You cannot do that to yourself.');
    if (!(await db.one('SELECT 1 AS x FROM users WHERE id=$1', [id]))) throw missing('That player');
    await db.tx(async (t) => {
      if (!b.on) { await t.exec('DELETE FROM blocks WHERE user_id=$1 AND target_id=$2 AND kind=$3', [me, id, b.kind]); return; }
      await t.exec('INSERT INTO blocks(user_id,target_id,kind) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [me, id, b.kind]);
      if (b.kind === 'block') {
        await t.exec(`DELETE FROM friendships WHERE ${PAIR}`, [me, id]);
        await t.exec('DELETE FROM invitations WHERE (from_id=$1 AND to_id=$2) OR (from_id=$2 AND to_id=$1)', [me, id]);
      }
    });
    await hub.socialChanged(me, id);
    if (b.kind === 'block' && b.on) {
      if (hub.partyOf.get(me) && hub.partyOf.get(me) === hub.partyOf.get(id)) hub.leaveParty(me);
      const them = hub.clients.get(id);
      if (them?.zone.startsWith('home:')) { const p = await property(db, them.zone.slice(5)); if (holder(p) === me) { const h = await hub.homeSpot(id); hub.move(them, h.zone, h.pose, 'This home is no longer open to visitors.'); } }
    }
    ping(me);
    return b;
  });
  api.post('/social/report', async (req) => {
    const b = z.strictObject({ targetId: z.uuid(), category: z.enum(['harassment', 'hate', 'sexual', 'threat', 'scam', 'cheating', 'personal_info', 'other']), description: z.string().max(1000).default('') }).parse(req.body), me = req.user.id;
    await limit(`report:${me}`, 10, 3600, 'reports');
    if (b.targetId === me || !(await db.one('SELECT 1 AS x FROM users WHERE id=$1', [b.targetId]))) throw missing('That player');
    const a = hub.clients.get(me), o = hub.clients.get(b.targetId);
    const recent = await db.rows('SELECT body,created_at FROM direct_messages WHERE from_id=$1 AND to_id=$2 ORDER BY id DESC LIMIT 10', [b.targetId, me]);
    const context = { zone: a?.zone, targetZone: o?.zone, near: !!a && !!o && a.zone === o.zone, at: new Date().toISOString(), recentMessages: recent };
    const r = (await db.one('INSERT INTO moderation_reports(reporter_id,target_id,category,description,context) VALUES ($1,$2,$3,$4,$5) RETURNING id', [me, b.targetId, b.category, b.description, JSON.stringify(context)]))!;
    await audit(db, me, 'report.created', r.id, { category: b.category });
    return { id: r.id, message: 'Thank you. A moderator will look at this. The other player is never told who reported them.' };
  });

  // ------------------------------------------------------------ invitations
  api.post('/social/invitations', async (req) => {
    const b = z.strictObject({ playerId: z.uuid(), kind: z.enum(['home', 'party', 'event']), propertyId: z.string().max(60).optional() }).parse(req.body), me = req.user.id;
    await limit(`inv:${me}`, 20, 600, 'invitations');
    if (!(await areFriends(db, me, b.playerId)) || await isBlocked(db, me, b.playerId)) throw denied('You can invite friends only.', 'NOT_FRIENDS');
    let target: string = b.kind;
    if (b.kind === 'home') {
      const p = await property(db, b.propertyId ?? '');
      if (holder(p) !== me || !p.shell) throw denied('You can only invite people to your own home.', 'NOT_OWNER');
      target = p.id;
    }
    await db.exec('INSERT INTO invitations(from_id,to_id,kind,target,expires_at) VALUES ($1,$2,$3,$4,now()+interval \'30 minutes\')', [me, b.playerId, b.kind, target]);
    bus.send(b.playerId, { t: 'toast', kind: 'info', title: `${hub.clients.get(me)?.info.name ?? 'A friend'} invited you`, text: b.kind === 'home' ? 'Visit their home from Social.' : b.kind === 'party' ? 'Join their party from Social.' : 'Meet at the plaza event.' });
    ping(b.playerId);
    return { ok: true };
  });
  api.post('/social/invitations/:id/respond', async (req) => {
    const b = z.object({ accept: z.boolean() }).parse(req.body), me = req.user.id;
    const i = await db.one('UPDATE invitations SET status=$3 WHERE id=$1 AND to_id=$2 AND status=\'pending\' AND expires_at>now() RETURNING *', [uid(req), me, b.accept ? 'accepted' : 'declined']);
    if (!i) throw missing('That invitation');
    ping(me);
    if (!b.accept) return { ok: true };
    const c = hub.clients.get(me);
    if (i.kind === 'party') { if (!hub.clients.has(i.from_id)) throw conflict('HOST_AWAY', 'Your friend has gone offline.'); hub.joinParty(i.from_id, me); }
    if (i.kind === 'home') {
      if (!(await canEnter(db, me, await property(db, i.target)))) throw denied('This home is not open right now.', 'PRIVATE_HOME');
      if (c) await hub.enter(c, `home:${i.target}`, true);
    }
    return { ok: true, kind: i.kind };
  });
  /** Ask a visitor to leave your home. */
  api.post('/social/remove-visitor/:id', async (req) => {
    const t = hub.clients.get(uid(req)), me = hub.clients.get(req.user.id);
    if (!t || !me || t.zone !== me.zone || !me.zone.startsWith('home:') || holder(await property(db, me.zone.slice(5))) !== me.userId) throw missing('That visitor');
    await db.exec('UPDATE invitations SET status=\'declined\' WHERE from_id=$1 AND to_id=$2', [me.userId, t.userId]);
    const h = await hub.homeSpot(t.userId);
    hub.move(t, h.zone, h.pose, 'The host has ended your visit.');
    return { ok: true };
  });
}
