import { isWorldZone, zoneOrigin } from '../shared/geo.ts';
import { worldRoutes } from './world.ts';
import fs from 'node:fs';
import path from 'node:path';
import Fastify, { LogController, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { WebSocketServer } from 'ws';
import { z, ZodError } from 'zod';
import { BODIES, EYE_COLORS, FACES, HAIR_COLORS, HAIR_STYLES, SKIN_TONES, SLOTS } from '../shared/catalogue.ts';
import { eventNow, nextEvent } from '../shared/progression.ts';
import { LANDMARKS, NPCS } from '../shared/world.ts';
import { adminRoutes } from './admin.ts';
import * as auth from './auth.ts';
import { bus } from './bus.ts';
import type { Cache } from './cache.ts';
import { CLASSES, type ClassId } from './classes.ts';
import { randomUUID } from 'node:crypto';
import { FACE_IMG_MAX, FACE_PTS_CHARS, FACE_PX, jpegSize } from '../shared/face.ts';
import * as shop from './commerce.ts';
import { areFriends, isBlocked } from './commerce.ts';
import { config } from './config.ts';
import { idempotent, type Db, type Tx } from './db.ts';
import { AppError, bad, missing } from './errors.ts';
import { Hub } from './hub.ts';
import * as prog from './progress.ts';
import { socialRoutes } from './social.ts';
import { eraseMoments, exportMoments, momentRoutes, sweepMoments, wipeFiles } from './moments.ts';
import { validName } from './text.ts';

export interface Ctx { db: Db; cache: Cache; hub: Hub }
declare module 'fastify' { interface FastifyRequest { user: auth.Identity } }

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.wasm': 'application/wasm' };
const ID = z.string().regex(/^[a-z0-9-]{1,60}$/);
export const param = (r: FastifyRequest, k = 'id') => ID.parse((r.params as Record<string, string>)[k]);
const uuidParam = (r: FastifyRequest) => z.uuid().parse((r.params as { id: string }).id);

/** Wraps a valuable action: requires an Idempotency-Key header and runs the work exactly once. */
export function valuable<B>(ctx: Ctx, schema: z.ZodType<B>, fn: (t: Tx, req: FastifyRequest, body: B, key: string) => Promise<unknown>) {
  return async (req: FastifyRequest) => {
    const key = z.string().regex(/^[\w-]{8,80}$/, 'Idempotency-Key header is required').safeParse(req.headers['idempotency-key']);
    if (!key.success) throw bad('IDEMPOTENCY_KEY_REQUIRED', 'This request needs a unique Idempotency-Key header.');
    const body = schema.parse(req.body ?? {});
    return idempotent(ctx.db, req.user.id, key.data, `${req.method} ${req.url} ${JSON.stringify(body)}`, (t) => fn(t, req, body, key.data));
  };
}

export async function buildApp(db: Db, cache: Cache, opts: { https?: { key: string; cert: string }; logLevel?: string; clientDir?: string } = {}): Promise<{ app: FastifyInstance; ctx: Ctx }> {
  const app = Fastify({
    logger: { level: opts.logLevel ?? config.logLevel, redact: ['req.headers.authorization'] }, bodyLimit: 64 * 1024, trustProxy: config.trustProxy, logController: new LogController({ disableRequestLogging: true }),
    ...(opts.https ? { https: opts.https } : {}),
  }) as unknown as FastifyInstance;
  const hub = new Hub(db, cache, app.log);
  const ctx: Ctx = { db, cache, hub };
  const http = { requests: 0, errors: 0, ms: 0 };

  // ---------------------------------------------------------- cross-cutting
  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'permissions-policy': 'xr-spatial-tracking=(self), camera=(self), microphone=(), geolocation=(self)',
      'content-security-policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' ws: wss: blob: data:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'",
    });
    if (!req.url.startsWith('/api/')) return;
    reply.header('cache-control', 'no-store');
    const { open, media } = (req.routeOptions.config ?? {}) as { open?: boolean; /** pictures and videos: many small requests */ media?: boolean };
    if (!open) {
      const h = req.headers.authorization;
      if (!h?.startsWith('Bearer ')) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in.');
      req.user = await auth.loadIdentity(db, await auth.verifyAccess(h.slice(7)));
    }
    const write = req.method !== 'GET';
    const [limit, who] = media ? [900, `media:${req.ip}`] : open ? [write ? 20 : 120, `ip:${req.ip}`] : [write ? 90 : 240, req.user.id];
    if ((await cache.hit(`rl:${write ? 'w' : 'r'}:${who}`, 60)) > limit * config.rateScale) throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment.');
  });
  app.addHook('onResponse', async (req, reply) => {
    http.requests++; http.ms += reply.elapsedTime; if (reply.statusCode >= 500) http.errors++;
    if (req.url.startsWith('/api/')) req.log.debug({ method: req.method, route: req.routeOptions.url, status: reply.statusCode, ms: Math.round(reply.elapsedTime), user: req.user?.id });
  });
  app.setErrorHandler(async (e: Error & { statusCode?: number; audit?: { kind: string; entity: string; details: unknown } }, req, reply) => {
    if (e.audit && req.user) await prog.audit(db, req.user.id, e.audit.kind, e.audit.entity, e.audit.details);
    if (e instanceof AppError) return reply.code(e.status).send({ error: { code: e.code, message: e.message, details: e.details } });
    if (e instanceof ZodError) return reply.code(400).send({ error: { code: 'INVALID_INPUT', message: 'Some of that information is not valid.', details: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) } });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: { code: 'BAD_REQUEST', message: e.message } });
    req.log.error({ err: e, route: req.routeOptions.url }, 'request failed');
    return reply.code(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong on our side. Nothing was charged.' } });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 8192 });
  app.server.on('upgrade', (req, socket, head) => {
    const origin = req.headers.origin;
    let same = true;
    try { same = !origin || new URL(origin).host === req.headers.host; } catch { same = false; }
    if (req.url !== '/ws' || (config.production && !same)) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => hub.attach(ws));
  });

  // ---------------------------------------------------------- operations
  app.get('/healthz', async (_req, reply) => {
    try { await db.one('SELECT 1 AS x'); await cache.hit('health', 5); return { ok: true }; } catch { return reply.code(503).send({ ok: false }); }
  });
  app.get('/metrics', async (req, reply) => {
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip) && !req.headers['x-forwarded-for'];
    if (!local && (!process.env.METRICS_TOKEN || req.headers.authorization !== `Bearer ${process.env.METRICS_TOKEN}`)) return reply.code(404).send();
    const m: Record<string, number> = { players_online: hub.clients.size, vehicles_out: hub.vehicles.size, ws_messages_total: hub.metrics.messages, ws_connections_total: hub.metrics.connections, movement_corrections_total: hub.metrics.corrections, tick_ms: hub.metrics.tickMs, snapshot_bytes_total: hub.metrics.snapBytes, http_requests_total: http.requests, http_errors_total: http.errors, http_ms_total: http.ms, rss_bytes: process.memoryUsage().rss };
    return reply.type('text/plain').send(Object.entries(m).map(([k, v]) => `vv_${k} ${v}`).join('\n') + '\n');
  });

  await app.register(async (api) => {
    // -------------------------------------------------------- identity
    const password = z.string().min(8).max(128), account = z.string().regex(/^[a-zA-Z0-9_.-]{3,32}$/);
    const name = z.string().trim().refine(validName, 'Choose another display name');
    const open = { config: { open: true } };
    api.post('/auth/register', open, async (req) => auth.register(db, z.object({ accountId: account, password, displayName: name, ageBand: z.enum(['under13', 'teen', 'adult']), acceptTerms: z.boolean() }).parse(req.body)));
    api.post('/auth/login', open, async (req) => {
      const b = z.object({ accountId: account, password: z.string().max(128) }).parse(req.body);
      if ((await cache.hit(`login:${b.accountId.toLowerCase()}`, 300)) > 10 * config.rateScale) throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Try again in a few minutes.');
      return auth.login(db, b.accountId, b.password);
    });
    api.post('/auth/refresh', open, async (req) => auth.refresh(db, z.object({ refreshToken: z.string().max(100) }).parse(req.body).refreshToken));
    api.post('/auth/logout', open, async (req) => { await auth.logout(db, z.object({ refreshToken: z.string().max(100) }).parse(req.body).refreshToken); return { ok: true }; });
    api.post('/auth/recover', open, async (req) => {
      const b = z.object({ accountId: account, recoveryCode: z.string().max(60), newPassword: password }).parse(req.body);
      if ((await cache.hit(`login:${b.accountId.toLowerCase()}`, 300)) > 10) throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Try again in a few minutes.');
      return auth.recover(db, b.accountId, b.recoveryCode, b.newPassword);
    });
    api.post('/auth/appeal', open, async (req) => {
      const b = z.object({ accountId: account, password: z.string().max(128), message: z.string().trim().min(10).max(1000) }).parse(req.body);
      if ((await cache.hit(`login:${b.accountId.toLowerCase()}`, 300)) > 10) throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Try again in a few minutes.');
      return appeal(db, await auth.proveAccount(db, b.accountId, b.password), b.message);
    });
    // privacy-conscious crash reports: no identity, truncated
    api.post('/client-events', { config: { open: true }, bodyLimit: 8192 }, async (req) => {
      const b = z.object({ kind: z.enum(['crash', 'perf', 'webgl']), message: z.string().max(500).optional(), stack: z.string().max(3000).optional(), fps: z.number().optional(), quality: z.string().max(20).optional(), vr: z.boolean().optional() }).parse(req.body);
      await db.exec('INSERT INTO client_events(kind,details) VALUES ($1,$2)', [b.kind, JSON.stringify(b)]);
      return { ok: true };
    });

    // -------------------------------------------------------- player
    const me = async (id: string) => {
      const u = (await db.one(`SELECT u.id,u.display_name AS name,u.role,u.age_band AS "ageBand",u.privacy_settings AS privacy,u.settings,u.chat_restricted_until AS "chatRestrictedUntil",p.level,p.xp,p.reputation,p.waypoint,
        a.appearance_json AS appearance,a.equipped_item_ids AS outfit,a.created AS "avatarCreated",w.earned_balance AS balance,(SELECT jsonb_build_object('audience',audience) FROM player_faces f WHERE f.user_id=u.id) AS face FROM users u JOIN player_profiles p ON p.user_id=u.id JOIN avatars a ON a.user_id=u.id JOIN wallets w ON w.user_id=u.id WHERE u.id=$1`, [id]))!;
      const notices = await db.rows('SELECT id,action,reason,expires_at AS "expiresAt",appeal_status AS "appealStatus",created_at AS "createdAt" FROM moderation_actions WHERE target_id=$1 AND NOT acknowledged AND action<>\'lift\' ORDER BY created_at DESC LIMIT 5', [id]);
      return { ...u, notices };
    };
    api.get('/me', async (req) => me(req.user.id));
    api.patch('/me/profile', async (req) => {
      const b = z.object({ displayName: name }).parse(req.body);
      if ((await cache.hit(`rename:${req.user.id}`, 86400)) > 2) throw new AppError(429, 'RATE_LIMITED', 'You can change your name twice a day.');
      try { await db.exec('UPDATE users SET display_name=$2 WHERE id=$1', [req.user.id, b.displayName]); } catch (e) { if ((e as { code?: string }).code === '23505') throw bad('NAME_TAKEN', 'That display name is taken.'); throw e; }
      await hub.refreshInfo(req.user.id);
      return me(req.user.id);
    });
    const idx = (l: readonly unknown[]) => z.number().int().min(0).max(l.length - 1);
    api.put('/me/avatar', async (req) => {
      const b = z.strictObject({ body: idx(BODIES), height: z.number().int().min(0).max(2), skin: idx(SKIN_TONES), face: idx(FACES), eyes: idx(EYE_COLORS), hair: idx(HAIR_STYLES), hairColor: idx(HAIR_COLORS), outline: z.enum(['straight', 'curved', 'neutral']) }).parse(req.body);
      await db.exec('UPDATE avatars SET appearance_json=$2, created=true WHERE user_id=$1', [req.user.id, JSON.stringify(b)]);
      await hub.refreshInfo(req.user.id);
      return { appearance: b };
    });
    // a face made from the player's own photo, stored only when they ask for it
    api.get('/me/face', async (req) => { const f = await db.one('SELECT pack,audience FROM player_faces WHERE user_id=$1', [req.user.id]); if (!f) throw missing('Your face'); return f; });
    api.put('/me/face', async (req) => {
      const b = z.strictObject({ audience: z.enum(['me', 'friends', 'everyone']), pack: z.strictObject({ v: z.literal(1), img: z.string().max(FACE_IMG_MAX).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/), pts: z.string().length(FACE_PTS_CHARS).regex(/^[A-Za-z0-9+/]+$/), skin: z.string().regex(/^#[0-9a-f]{6}$/) }) }).parse(req.body);
      const size = jpegSize(Buffer.from(b.pack.img.slice(b.pack.img.indexOf(',') + 1), 'base64')); if (!size || size[0] !== FACE_PX || size[1] !== FACE_PX) throw bad('BAD_PICTURE', 'That picture cannot be used.');
      if ((await cache.hit(`face:${req.user.id}`, 3600)) > 20 * config.rateScale) throw new AppError(429, 'RATE_LIMITED', 'You have changed this many times. Please try again later.');
      if (b.audience !== 'me') {
        if ((await db.one('SELECT age_band FROM users WHERE id=$1', [req.user.id]))!.age_band === 'teen') throw bad('TEEN_PRIVACY', 'On a teen account, your own face stays visible to you only.');
        if (await db.one("SELECT 1 AS x FROM moderation_actions WHERE target_id=$1 AND action='remove_face' AND appeal_status IS DISTINCT FROM 'overturned' AND created_at>now()-interval '30 days'", [req.user.id])) throw bad('FACE_REMOVED', 'Moderation removed a face you shared. You can share one again after 30 days, or appeal.');
      }
      await db.exec('INSERT INTO player_faces(user_id,pack,audience,version) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id) DO UPDATE SET pack=$2,audience=$3,version=$4,updated_at=now()', [req.user.id, JSON.stringify(b.pack), b.audience, randomUUID().slice(0, 8)]);
      await hub.refreshInfo(req.user.id); return { audience: b.audience };
    });
    api.delete('/me/face', async (req) => { await db.exec('DELETE FROM player_faces WHERE user_id=$1', [req.user.id]); await hub.refreshInfo(req.user.id); return { ok: true }; });
    api.get('/players/:id/face', async (req) => {
      const id = uuidParam(req), f = await db.one('SELECT pack,audience FROM player_faces WHERE user_id=$1', [id]), mine = id === req.user.id;
      if (!f || (!mine && (f.audience === 'me' || await isBlocked(db, req.user.id, id) || (f.audience === 'friends' && !(await areFriends(db, req.user.id, id)))))) throw missing('That face');
      return { pack: f.pack };
    });
    api.put('/me/privacy', async (req) => {
      const b = z.strictObject({ presence: z.enum(['everyone', 'friends', 'nobody']), dm: z.enum(['everyone', 'friends', 'nobody']), friendRequests: z.enum(['everyone', 'nobody']), publicChat: z.boolean(), showAchievements: z.boolean() }).parse(req.body);
      const u = (await db.one('SELECT age_band FROM users WHERE id=$1', [req.user.id]))!;
      if (u.age_band === 'teen' && (b.dm === 'everyone' || b.presence === 'everyone')) throw bad('TEEN_PRIVACY', 'On a teen account, messages and presence can be shared with friends at most.');
      await db.exec('UPDATE users SET privacy_settings=$2 WHERE id=$1', [req.user.id, JSON.stringify(b)]);
      await hub.refreshInfo(req.user.id);
      return b;
    });
    api.put('/me/settings', async (req) => {
      const b = z.record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean(), z.record(z.string().max(30), z.string().max(30))])).refine((o) => Object.keys(o).length <= 40).parse(req.body);
      await db.exec('UPDATE users SET settings=$2 WHERE id=$1', [req.user.id, JSON.stringify(b)]);
      return b;
    });
    // tutorial steps about the interface itself; they carry no reward on their own
    api.post('/me/seen', async (req) => {
      const b = z.object({ what: z.enum(['phone.open', 'safety.read']) }).parse(req.body);
      await db.tx((t) => prog.record(t, req.user.id, b.what));
      return { ok: true };
    });
    api.post('/me/skip-tutorial', async (req) => { await db.tx((t) => prog.skipTutorial(t, req.user.id)); return { ok: true }; });
    api.put('/me/waypoint', async (req) => {
      const b = z.object({ waypoint: z.object({ x: z.number().min(-400).max(400), z: z.number().min(-400).max(400), name: z.string().max(60) }).nullable() }).parse(req.body);
      await db.tx(async (t) => { await t.exec('UPDATE player_profiles SET waypoint=$2 WHERE user_id=$1', [req.user.id, b.waypoint ? JSON.stringify(b.waypoint) : null]); if (b.waypoint) await prog.record(t, req.user.id, 'map.waypoint'); });
      return b;
    });
    api.post('/me/notices/:id/acknowledge', async (req) => { await db.exec('UPDATE moderation_actions SET acknowledged=true WHERE id=$1 AND target_id=$2', [uuidParam(req), req.user.id]); return { ok: true }; });
    api.post('/me/appeal', async (req) => appeal(db, req.user.id, z.object({ message: z.string().trim().min(10).max(1000) }).parse(req.body).message));
    api.get('/me/export', async (req) => {
      const q = (sql: string) => db.rows(sql, [req.user.id]);
      return { exportedAt: new Date().toISOString(), account: (await q('SELECT account_id,display_name,age_band,privacy_settings,settings,created_at FROM users WHERE id=$1'))[0], profile: (await q('SELECT * FROM player_profiles WHERE user_id=$1'))[0], face: (await q('SELECT pack,audience,updated_at FROM player_faces WHERE user_id=$1'))[0] ?? null, inventory: await q('SELECT catalogue_item_id,acquired_at FROM inventory_items WHERE user_id=$1'), ledger: await q('SELECT amount_delta,reason,reference_id,created_at FROM ledger_entries WHERE user_id=$1 ORDER BY id'), properties: await q('SELECT property_id,acquired_at FROM property_ownerships WHERE owner_id=$1'), messagesSent: await q('SELECT to_id,body,created_at FROM direct_messages WHERE from_id=$1'), blocked: await q('SELECT target_id,kind FROM blocks WHERE user_id=$1'), ...(await exportMoments(db, req.user.id)) };
    });
    api.delete('/me', async (req) => {
      const b = z.object({ confirm: z.literal('DELETE') }).parse(req.body);
      void b;
      hub.kick(req.user.id, 'Your account has been deleted.');
      await eraseAccount(db, req.user.id);
      return { ok: true };
    });

    // -------------------------------------------------------- catalogue, wallet, inventory
    api.get('/catalogue/items', async (req) => {
      const f = z.object({ category: z.string().max(200).optional(), q: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0), availability: z.enum(['available', 'all']).default('available') }).parse(req.query);
      const rows = await db.rows(`SELECT id,category,name,price,currency,asset_id AS asset,availability,min_level AS "minLevel",collection,metadata AS meta,count(*) OVER() AS total FROM catalogue_items
        WHERE ($1::text[] IS NULL OR category=ANY($1::text[])) AND ($2::text IS NULL OR position(lower($2) in lower(name))>0) AND ($3='all' OR availability='available') ORDER BY sort LIMIT $4 OFFSET $5`, [f.category?.split(',') ?? null, f.q ?? null, f.availability, f.limit, f.offset]);
      return { items: rows.map(({ total: _t, ...r }) => r), total: Number(rows[0]?.total ?? 0), nextOffset: f.offset + rows.length < Number(rows[0]?.total ?? 0) ? f.offset + rows.length : null };
    });
    api.get('/wallet', async (req) => (await db.one('SELECT earned_balance AS balance, version FROM wallets WHERE user_id=$1', [req.user.id]))!);
    api.get('/wallet/ledger', async (req) => {
      const f = z.object({ before: z.coerce.number().int().optional(), limit: z.coerce.number().int().min(1).max(50).default(20) }).parse(req.query);
      const entries = await db.rows('SELECT id,amount_delta AS amount,balance_after AS balance,reason,reference_id AS ref,created_at AS at FROM ledger_entries WHERE user_id=$1 AND ($2::bigint IS NULL OR id<$2) ORDER BY id DESC LIMIT $3', [req.user.id, f.before ?? null, f.limit]);
      return { entries };
    });
    api.post('/wallet/purchase', valuable(ctx, z.strictObject({ itemId: ID }), (t, req, b, key) => shop.purchase(t, req.user.id, b.itemId, key)));
    api.get('/inventory', async (req) => ({ items: await shop.inventory(db, req.user.id) }));
    api.post('/inventory/:id/equip', async (req) => { const r = await db.tx((t) => shop.equip(t, req.user.id, uuidParam(req), z.object({ slot: z.string().max(20).optional() }).parse(req.body ?? {}).slot)); await hub.refreshInfo(req.user.id); return r; });
    api.post('/inventory/unequip', async (req) => { const r = await db.tx((t) => shop.unequip(t, req.user.id, z.object({ slot: z.enum(SLOTS) }).parse(req.body).slot)); await hub.refreshInfo(req.user.id); return r; });
    api.put('/inventory/:id/favourite', async (req) => {
      const b = z.object({ favourite: z.boolean() }).parse(req.body);
      if (!(await db.exec('UPDATE inventory_items SET favourite=$3 WHERE id=$1 AND user_id=$2', [uuidParam(req), req.user.id, b.favourite]))) throw missing('That item');
      return b;
    });

    // -------------------------------------------------------- property
    const district = (req: FastifyRequest) => z.object({ district: z.string().max(30).optional() }).parse(req.query).district;
    api.get('/properties/available', async (req) => ({ properties: await shop.listProperties(db, req.user.id, 'available', district(req)) }));
    api.get('/properties', async (req) => ({ properties: await shop.listProperties(db, req.user.id, 'all', district(req)) }));
    api.get('/properties/mine', async (req) => ({ properties: await shop.listProperties(db, req.user.id, 'mine') }));
    api.get('/properties/:id', async (req) => shop.propertyView(await shop.property(db, param(req)), req.user.id));
    api.post('/properties/:id/purchase', valuable(ctx, z.strictObject({}), (t, req, _b, key) => shop.buyProperty(t, req.user.id, param(req), key)));
    api.post('/properties/:id/lease', valuable(ctx, z.strictObject({ days: z.union([z.literal(1), z.literal(3), z.literal(7)]) }), (t, req, b, key) => shop.leaseProperty(t, req.user.id, param(req), b.days, key)));
    api.post('/properties/:id/lease/cancel', valuable(ctx, z.strictObject({}), (t, req) => shop.cancelLease(t, req.user.id, param(req))));
    api.post('/properties/:id/build', valuable(ctx, z.strictObject({ blueprintId: ID, rotation: z.number().int().min(0).max(3) }), (t, req, b, key) => shop.build(t, req.user.id, param(req), b.blueprintId, b.rotation, key)));
    api.put('/properties/:id/visitors', async (req) => db.tx((t) => shop.setVisitors(t, req.user.id, param(req), z.object({ policy: z.enum(['private', 'friends', 'public']) }).parse(req.body).policy)));
    api.get('/properties/:id/layout', async (req) => {
      const p = await shop.property(db, param(req));
      if (!(await shop.canEnter(db, req.user.id, p))) throw new AppError(403, 'PRIVATE_HOME', 'This home is not open to you right now.');
      return { ...(await shop.getLayout(db, p.id)), property: shop.propertyView(p, req.user.id) };
    });
    const layoutItem = z.strictObject({ inv: z.uuid(), x: z.number().min(-20).max(20), z: z.number().min(-20).max(20), r: z.number().int().min(0).max(3), y: z.number().min(0).max(3).optional() });
    api.put('/properties/:id/layout', async (req) => {
      const b = z.strictObject({ baseVersion: z.number().int().min(0), items: z.array(layoutItem).max(100) }).parse(req.body), id = param(req);
      const r = await db.tx((t) => shop.saveLayout(t, req.user.id, id, b.baseVersion, b.items));
      for (const c of hub.clients.values()) if (c.zone === `home:${id}` && c.userId !== req.user.id) bus.send(c.userId, { t: 'refresh', what: ['properties'] });
      return r;
    });

    worldRoutes(api, hub.world, cache, () => { const m = new Map<string, number>(); for (const c of hub.clients.values()) if (isWorldZone(c.zone) && c.presence !== 'invisible') { const k = c.zone.slice(0, c.zone.indexOf('#')); m.set(k, (m.get(k) ?? 0) + 1); } return [...m].map(([k, players]) => ({ ...zoneOrigin(`${k}#1`)!, players })); });

    // -------------------------------------------------------- vehicles & cabs
    api.get('/vehicles', async (req) => ({ vehicles: await shop.myVehicles(db, req.user.id) }));
    api.get('/vehicles/rentals', async (req) => ({ vehicles: await shop.fleet(db, req.user.id) }));
    api.post('/vehicles/:id/rent', valuable(ctx, z.strictObject({ hours: z.number().int().min(1).max(12) }), (t, req, b, key) => shop.rentVehicle(t, req.user.id, uuidParam(req), b.hours, key)));
    api.post('/vehicles/:id/return', valuable(ctx, z.strictObject({}), (t, req) => shop.returnVehicle(t, req.user.id, uuidParam(req))));
    api.post('/vehicles/:id/spawn', async (req) => hub.spawnVehicle(req.user.id, uuidParam(req)));
    api.post('/vehicles/:id/store', async (req) => { await hub.storeVehicle(req.user.id, uuidParam(req)); return { ok: true }; });
    api.put('/vehicles/:id/customisation', async (req) => {
      const b = z.strictObject({ kind: z.enum(['paint', 'wheels', 'decal', 'interior']), itemId: ID.nullable() }).parse(req.body), id = uuidParam(req);
      const r = await db.tx((t) => shop.customise(t, req.user.id, id, b.kind, b.itemId));
      const v = hub.vehicles.get(id);
      if (v) { v.info = { ...v.info, custom: r.custom }; for (const c of hub.clients.values()) c.known.delete(id); }
      return r;
    });
    api.post('/cab/quote', async (req) => hub.act.quote(req.user.id, z.object({ destination: ID }).parse(req.body).destination));
    api.post('/cab/book', async (req) => { const b = z.object({ destination: ID, cabClass: ID }).parse(req.body); return hub.act.bookCab(req.user.id, b.destination, b.cabClass); });
    api.post('/cab/cancel', async (req) => hub.act.cancelCab(req.user.id));

    // -------------------------------------------------------- missions, jobs, courses
    api.get('/missions', async (req) => prog.listMissions(db, req.user.id));
    api.post('/missions/:id/accept', async (req) => { await db.tx((t) => prog.acceptMission(t, req.user.id, param(req))); return { ok: true }; });
    api.post('/missions/:id/claim', async (req) => db.tx((t) => prog.claimMission(t, req.user.id, param(req))));
    api.post('/jobs/:id/start', async (req) => hub.act.startJob(req.user.id, param(req)));
    api.post('/jobs/act', async (req) => ({ job: await hub.act.act(req.user.id, z.object({ station: ID }).parse(req.body).station) }));
    api.post('/jobs/quit', async (req) => { await hub.act.quitJob(req.user.id); return { ok: true }; });
    api.post('/courses/:id/start', async (req) => hub.act.startCourse(req.user.id, param(req)));
    api.post('/courses/quit', async (req) => { hub.act.quitCourse(req.user.id); return { ok: true }; });
    const v3 = z.tuple([z.number(), z.number(), z.number()]);
    api.post('/hoop/throw', async (req) => { const b = z.object({ from: v3, velocity: v3 }).parse(req.body); return hub.act.throwBall(req.user.id, b.from, b.velocity); });
    api.get('/classes', async () => ({ classes: Object.entries(CLASSES).map(([id, c]) => ({ id, name: c.name, minLevel: c.minLevel, cards: c.cards, quiz: c.quiz.map(({ q, options }) => ({ q, options })) })) }));
    api.post('/classes/:id/complete', async (req) => {
      const c = CLASSES[param(req) as ClassId];
      if (!c) throw missing('That class');
      const b = z.object({ answers: z.array(z.number().int()).max(10) }).parse(req.body), p = hub.clients.get(req.user.id), desk = NPCS.find((n) => n.id === 'otis')!;
      if (p?.zone !== desk.zone || Math.hypot(p.pose[0] - desk.x, p.pose[2] - desk.z) > 8) throw bad('TOO_FAR', 'Classes are held at the desk in City Hall.');
      await prog.requireLevel(db, req.user.id, c.minLevel, c.name);
      const wrong = c.quiz.findIndex((q, i) => q.a !== b.answers[i]);
      if (wrong >= 0) return { passed: false, wrong };
      await db.tx((t) => prog.record(t, req.user.id, 'class.complete', param(req)));
      return { passed: true };
    });

    // -------------------------------------------------------- business & community
    api.get('/business', async (req) => db.tx((t) => shop.businessDashboard(t, req.user.id)));
    api.post('/business', valuable(ctx, z.strictObject({ propertyId: ID, template: ID, name: z.string().trim().refine(validName, 'Choose another name'), color: z.string().regex(/^#[0-9a-f]{6}$/) }), (t, req, b, key) => shop.openBusiness(t, req.user.id, b, key)));
    api.post('/business/restock', valuable(ctx, z.strictObject({ units: z.number().int().min(1).max(200) }), (t, req, b, key) => shop.restock(t, req.user.id, b.units, key)));
    api.post('/business/collect', valuable(ctx, z.strictObject({}), (t, req, _b, key) => shop.collectTill(t, req.user.id, key)));
    api.put('/business', async (req) => { const b = z.strictObject({ isOpen: z.boolean(), openHour: z.number().int().min(0).max(23), closeHour: z.number().int().min(1).max(24), pricePct: z.number().int().min(80).max(130), staff: z.number().int().min(0).max(3), color: z.string().regex(/^#[0-9a-f]{6}$/) }).parse(req.body); return db.tx((t) => shop.updateBusiness(t, req.user.id, b)); });
    api.post('/business/:id/buy', valuable(ctx, z.strictObject({}), async (t, req, _b, key) => {
      if (hub.clients.get(req.user.id)?.zone !== `home:${param(req)}`) throw bad('TOO_FAR', 'Visit the shop to buy something.');
      return shop.buyFromBusiness(t, req.user.id, param(req), key);
    }));
    api.get('/projects', async (req) => ({ projects: await shop.projects(db, req.user.id) }));
    api.post('/projects/:id/contribute', valuable(ctx, z.strictObject({ amount: z.number().int().min(10).max(5000) }), (t, req, b, key) => shop.contribute(t, req.user.id, param(req), b.amount, key)));
    api.get('/events', async () => { const t = Date.now(), n = eventNow(t), u = nextEvent(t); return { now: n && { ...n.event, endsAt: n.endsAt }, next: { ...u.event, startsAt: u.startsAt }, landmarks: LANDMARKS.length }; });

    socialRoutes(api, ctx);
    momentRoutes(api, ctx);
    adminRoutes(api, ctx);
  }, { prefix: '/api/v1' });

  // ---------------------------------------------------------- client files: a fixed list read at start-up, so no path can escape it
  const dir = opts.clientDir ?? path.resolve('dist/client');
  const files = new Map<string, string>();
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) if (f.isFile()) { const full = path.join(f.parentPath, f.name); files.set(`/${path.relative(dir, full).split(path.sep).join('/')}`, full); }
  app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'No such endpoint.' } });
    let p = req.url.split('?')[0];
    if (p === '/') p = '/index.html'; else if (p === '/admin') p = '/admin.html';
    const f = req.method === 'GET' ? files.get(p) : undefined;
    if (!f) return reply.code(404).type('text/plain').send(files.size ? 'Not found' : 'The client has not been built. Run: npm run build');
    const hashed = /-[\w-]{8}\.(js|css)$/.test(p);
    return reply.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : p.startsWith('/assets/') ? 'public, max-age=86400' : 'no-cache').type(MIME[path.extname(p)] ?? 'application/octet-stream').send(fs.createReadStream(f));
  });

  const sweep = setInterval(() => { void db.tx(shop.expireRentals).catch((e) => app.log.error({ err: e }, 'rental sweep failed')); void db.exec('DELETE FROM idempotency_keys WHERE created_at < now() - interval \'3 days\'').catch(() => {}); void db.exec('DELETE FROM client_events WHERE created_at < now() - interval \'30 days\'').catch(() => {}); void sweepMoments(db).catch((e) => app.log.error({ err: e }, 'moments sweep failed')); }, 60000);
  app.addHook('preClose', async () => { clearInterval(sweep); await hub.close(); wss.close(); });
  return { app, ctx };
}

async function appeal(db: Db, userId: string, message: string) {
  const n = await db.exec('UPDATE moderation_actions SET appeal=$2, appeal_status=\'open\' WHERE id=(SELECT id FROM moderation_actions WHERE target_id=$1 AND action<>\'lift\' AND appeal IS NULL ORDER BY created_at DESC LIMIT 1)', [userId, message]);
  if (!n) throw bad('NOTHING_TO_APPEAL', 'There is no open moderation decision to appeal.');
  return { ok: true };
}
/** Erases personal data. The ledger and audit rows stay, keyed to an anonymous id, so the economy still adds up. */
async function eraseAccount(db: Db, id: string): Promise<void> {
  const files = await db.tx(async (t) => {
    const gone = await eraseMoments(t, id);
    await t.exec('DELETE FROM businesses WHERE owner_id=$1', [id]);
    const held = await t.rows('UPDATE property_ownerships SET status=\'ended\', ended_at=now() WHERE owner_id=$1 AND status=\'active\' RETURNING property_id', [id]);
    const leased = await t.rows('UPDATE rentals SET status=\'cancelled\' WHERE renter_id=$1 AND status=\'active\' RETURNING asset_type,asset_id', [id]);
    const ids = [...held.map((r) => r.property_id), ...leased.filter((r) => r.asset_type === 'property').map((r) => r.asset_id)];
    await t.exec('DELETE FROM property_layouts WHERE property_id=ANY($1::text[])', [ids]);
    await t.exec('UPDATE properties SET status=CASE WHEN starter THEN \'held\' ELSE \'available\' END, name=CASE WHEN starter THEN \'Empty apartment\' ELSE name END, building=CASE WHEN property_type=\'land_plot\' THEN NULL ELSE building END, shell=CASE WHEN property_type=\'land_plot\' THEN NULL ELSE shell END, visitor_policy=\'private\' WHERE id=ANY($1::text[])', [ids]);
    await t.exec('DELETE FROM player_faces WHERE user_id=$1', [id]);
    await t.exec('DELETE FROM vehicles WHERE owner_id=$1', [id]);
    for (const [table, where] of [['direct_messages', 'from_id=$1 OR to_id=$1'], ['friendships', 'requester_id=$1 OR recipient_id=$1'], ['friend_favourites', 'user_id=$1 OR friend_id=$1'], ['blocks', 'user_id=$1 OR target_id=$1'], ['invitations', 'from_id=$1 OR to_id=$1'], ['sessions', 'user_id=$1'], ['inventory_items', 'user_id=$1'], ['mission_progress', 'user_id=$1'], ['player_stats', 'user_id=$1'], ['discoveries', 'user_id=$1'], ['achievements', 'user_id=$1'], ['idempotency_keys', 'user_id=$1']]) await t.exec(`DELETE FROM ${table} WHERE ${where}`, [id]);
    await t.exec('UPDATE users SET status=\'deleted\', account_id=\'deleted-\'||id, display_name=\'Former resident \'||left(id::text,8), password_hash=\'\', recovery_hash=\'\', settings=\'{}\', privacy_settings=\'{}\' WHERE id=$1', [id]);
    await prog.audit(t, id, 'account.deleted', null);
    return gone;
  });
  await wipeFiles(files);
}
