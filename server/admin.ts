import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Ctx } from './app.ts';
import { bus } from './bus.ts';
import { AppError, bad, missing } from './errors.ts';
import { momentReview } from './moments.ts';
import { audit, post } from './progress.ts';

/** Moderator and administrator tools. Every action leaves an audit entry. */
export function adminRoutes(api: FastifyInstance, ctx: Ctx): void {
  const { db, hub } = ctx;
  const need = (role: 'moderator' | 'admin') => async (req: FastifyRequest) => {
    if (req.user.role !== 'admin' && !(role === 'moderator' && req.user.role === 'moderator')) { await audit(db, req.user.id, 'admin.denied', req.routeOptions.url ?? null); throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do that.'); }
  };
  const mod = { preHandler: need('moderator') }, adm = { preHandler: need('admin') };
  momentReview(api, ctx, mod);
  const uid = (r: FastifyRequest) => z.uuid().parse((r.params as { id: string }).id);

  api.get('/admin/reports', mod, async (req) => {
    const s = z.object({ status: z.enum(['open', 'actioned', 'dismissed']).default('open') }).parse(req.query).status;
    return { reports: await db.rows('SELECT r.id,r.category,r.description,r.context,r.status,r.created_at AS at,t.id AS "targetId",t.display_name AS target,x.display_name AS reporter,(SELECT count(*) FROM moderation_reports q WHERE q.target_id=r.target_id) AS "targetReports",(SELECT count(*) FROM moderation_actions m WHERE m.target_id=r.target_id) AS "targetActions" FROM moderation_reports r JOIN users t ON t.id=r.target_id JOIN users x ON x.id=r.reporter_id WHERE r.status=$1 AND (r.moment_id IS NULL OR r.status<>\'open\') ORDER BY r.created_at LIMIT 100', [s]) };
  });
  api.post('/admin/reports/:id/dismiss', mod, async (req) => {
    if (!(await db.exec('UPDATE moderation_reports SET status=\'dismissed\',handled_by=$2 WHERE id=$1 AND status=\'open\'', [uid(req), req.user.id]))) throw missing('That report');
    await audit(db, req.user.id, 'report.dismissed', uid(req));
    return { ok: true };
  });
  api.get('/admin/players', mod, async (req) => {
    const q = z.object({ q: z.string().max(40).default('') }).parse(req.query).q;
    return { players: await db.rows('SELECT u.id,u.display_name AS name,u.status,u.role,u.suspended_until AS "suspendedUntil",u.chat_restricted_until AS "chatRestrictedUntil",u.created_at AS "createdAt",p.level,w.earned_balance AS balance FROM users u JOIN player_profiles p ON p.user_id=u.id JOIN wallets w ON w.user_id=u.id WHERE position(lower($1) in lower(u.display_name))>0 AND u.status<>\'deleted\' ORDER BY u.display_name LIMIT 50', [q]) };
  });
  api.post('/admin/players/:id/action', mod, async (req) => {
    const b = z.strictObject({ action: z.enum(['warning', 'chat_restriction', 'suspension', 'ban', 'lift', 'remove_face']), reason: z.string().trim().min(3).max(500), hours: z.number().int().min(1).max(8760).optional(), reportId: z.uuid().optional() }).parse(req.body), id = uid(req);
    const target = await db.one('SELECT role FROM users WHERE id=$1', [id]);
    if (!target) throw missing('That player');
    if (id === req.user.id || (target.role !== 'player' && req.user.role !== 'admin')) throw new AppError(403, 'FORBIDDEN', 'You cannot moderate this account.');
    if (b.action === 'ban' && req.user.role !== 'admin') throw new AppError(403, 'FORBIDDEN', 'Only administrators can close accounts.');
    if (['chat_restriction', 'suspension'].includes(b.action) && !b.hours) throw bad('DURATION_REQUIRED', 'Choose how long this lasts.');
    const until = b.hours ? new Date(Date.now() + b.hours * 3600000).toISOString() : null;
    await db.tx(async (t) => {
      await t.exec('INSERT INTO moderation_actions(moderator_id,target_id,action,reason,report_id,expires_at) VALUES ($1,$2,$3,$4,$5,$6)', [req.user.id, id, b.action, b.reason, b.reportId ?? null, until]);
      if (b.action === 'chat_restriction') await t.exec('UPDATE users SET chat_restricted_until=$2 WHERE id=$1', [id, until]);
      if (b.action === 'suspension') await t.exec('UPDATE users SET status=\'suspended\',suspended_until=$2 WHERE id=$1', [id, until]);
      if (b.action === 'remove_face') await t.exec('DELETE FROM player_faces WHERE user_id=$1', [id]);
      if (b.action === 'ban') await t.exec('UPDATE users SET status=\'banned\' WHERE id=$1', [id]);
      if (b.action === 'lift') await t.exec('UPDATE users SET status=\'active\',suspended_until=NULL,chat_restricted_until=NULL WHERE id=$1', [id]);
      if (b.reportId) await t.exec('UPDATE moderation_reports SET status=\'actioned\',handled_by=$2 WHERE id=$1', [b.reportId, req.user.id]);
      await audit(t, req.user.id, `moderation.${b.action}`, id, { reason: b.reason, until });
    });
    await hub.refreshInfo(id);
    if (b.action === 'suspension' || b.action === 'ban') hub.kick(id, 'Your account has been restricted by moderation.');
    else if (b.action !== 'lift') { bus.send(id, { t: 'toast', kind: 'warn', title: b.action === 'warning' ? 'A message from moderation' : b.action === 'remove_face' ? 'Your shared face was removed' : 'Chat restricted', text: b.reason }); bus.send(id, { t: 'refresh', what: ['me'] }); }
    return { ok: true };
  });
  api.get('/admin/appeals', mod, async () => ({ appeals: await db.rows('SELECT m.id,m.action,m.reason,m.appeal,m.expires_at AS "expiresAt",m.created_at AS at,u.display_name AS target,u.id AS "targetId" FROM moderation_actions m JOIN users u ON u.id=m.target_id WHERE m.appeal_status=\'open\' ORDER BY m.created_at') }));
  api.post('/admin/appeals/:id', mod, async (req) => {
    const b = z.strictObject({ outcome: z.enum(['upheld', 'overturned']) }).parse(req.body);
    await db.tx(async (t) => {
      const m = await t.one('UPDATE moderation_actions SET appeal_status=$2 WHERE id=$1 AND appeal_status=\'open\' RETURNING target_id,action,moment_id', [uid(req), b.outcome]);
      if (!m) throw missing('That appeal');
      if (b.outcome === 'overturned' && m.action === 'remove_moment') await t.exec('UPDATE moments SET state=\'live\',reviewed=true WHERE id=$1 AND state=\'removed\'', [m.moment_id]);
      else if (b.outcome === 'overturned') await t.exec('UPDATE users SET status=\'active\',suspended_until=NULL,chat_restricted_until=NULL WHERE id=$1 AND status<>\'deleted\'', [m.target_id]);
      await audit(t, req.user.id, 'moderation.appeal', uid(req), b);
    });
    return { ok: true };
  });
  api.get('/admin/audit', mod, async (req) => {
    const f = z.object({ kind: z.string().max(40).default(''), before: z.coerce.number().int().optional() }).parse(req.query);
    return { entries: await db.rows('SELECT a.id,a.kind,a.entity,a.details,a.created_at AS at,u.display_name AS actor FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id WHERE a.kind LIKE $1||\'%\' AND ($2::bigint IS NULL OR a.id<$2) ORDER BY a.id DESC LIMIT 100', [f.kind, f.before ?? null]) };
  });

  // ------------------------------------------------------------ economy
  api.get('/admin/economy', adm, async () => {
    const days = await db.rows(`SELECT to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS day, sum(CASE WHEN amount_delta>0 THEN amount_delta ELSE 0 END)::bigint AS created, -sum(CASE WHEN amount_delta<0 THEN amount_delta ELSE 0 END)::bigint AS spent, count(DISTINCT user_id) AS players FROM ledger_entries WHERE created_at>now()-interval '14 days' GROUP BY 1 ORDER BY 1`);
    const byReason = await db.rows('SELECT reason, sum(amount_delta)::bigint AS total, count(*) AS n FROM ledger_entries WHERE created_at>now()-interval \'7 days\' GROUP BY reason ORDER BY abs(sum(amount_delta)) DESC');
    const supply = (await db.one('SELECT COALESCE(sum(earned_balance),0)::bigint AS total, COALESCE(avg(earned_balance),0)::int AS mean, COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY earned_balance),0)::int AS median, COALESCE(max(earned_balance),0)::bigint AS top FROM wallets'))!;
    const drift = await db.rows('SELECT w.user_id,w.earned_balance,COALESCE(sum(l.amount_delta),0)::bigint AS ledger FROM wallets w LEFT JOIN ledger_entries l ON l.user_id=w.user_id GROUP BY w.user_id,w.earned_balance HAVING w.earned_balance<>COALESCE(sum(l.amount_delta),0)');
    const suspicious = await db.rows('SELECT l.user_id AS id,u.display_name AS name,sum(l.amount_delta)::bigint AS earned,count(*) AS entries FROM ledger_entries l JOIN users u ON u.id=l.user_id WHERE l.amount_delta>0 AND l.reason NOT LIKE \'refund%\' AND l.created_at>now()-interval \'1 hour\' GROUP BY 1,2 HAVING sum(l.amount_delta)>1500 OR count(*)>60 ORDER BY 3 DESC LIMIT 20');
    const anomalies = await db.rows('SELECT a.kind,a.details,a.created_at AS at,u.display_name AS name,u.id FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id WHERE a.kind LIKE \'anomaly.%\' ORDER BY a.id DESC LIMIT 30');
    return { days, byReason, supply, ledgerDrift: drift, suspicious, anomalies, online: hub.clients.size };
  });
  api.post('/admin/players/:id/adjust', adm, async (req) => {
    const b = z.strictObject({ amount: z.number().int().min(-100000).max(100000).refine((n) => n !== 0), reason: z.string().trim().min(3).max(200) }).parse(req.body), id = uid(req), key = z.string().min(8).max(80).parse(req.headers['idempotency-key']);
    const balance = await db.tx(async (t) => {
      const prior = await t.one('SELECT balance_after FROM ledger_entries WHERE user_id=$1 AND idempotency_key=$2', [id, `admin:${key}`]);
      if (prior) return prior.balance_after;
      await audit(t, req.user.id, 'economy.adjust', id, b);
      return post(t, id, b.amount, 'admin_adjustment', b.reason, `admin:${key}`);
    });
    return { balance };
  });
  api.get('/admin/catalogue', adm, async () => ({ items: await db.rows('SELECT id,category,name,price,availability,min_level AS "minLevel" FROM catalogue_items ORDER BY sort') }));
  api.patch('/admin/catalogue/:id', adm, async (req) => {
    const b = z.strictObject({ price: z.number().int().min(0).max(1000000).optional(), availability: z.enum(['available', 'unavailable', 'reward']).optional(), minLevel: z.number().int().min(1).max(7).optional(), name: z.string().trim().min(2).max(60).optional() }).parse(req.body), id = z.string().max(60).parse((req.params as { id: string }).id);
    const r = await db.one('UPDATE catalogue_items SET price=COALESCE($2,price),availability=COALESCE($3,availability),min_level=COALESCE($4,min_level),name=COALESCE($5,name) WHERE id=$1 RETURNING id,name,price,availability', [id, b.price ?? null, b.availability ?? null, b.minLevel ?? null, b.name ?? null]);
    if (!r) throw missing('That item');
    await audit(db, req.user.id, 'catalogue.update', id, b);
    return r;
  });

  // ------------------------------------------------------------ ownership recovery
  api.get('/admin/properties', adm, async () => ({ properties: await db.rows('SELECT p.id,p.name,p.status,o.owner_id AS "ownerId",u.display_name AS owner,r.end_at AS "leaseEnds",ru.display_name AS tenant FROM properties p LEFT JOIN property_ownerships o ON o.property_id=p.id AND o.status=\'active\' LEFT JOIN users u ON u.id=o.owner_id LEFT JOIN rentals r ON r.asset_type=\'property\' AND r.asset_id=p.id AND r.status=\'active\' LEFT JOIN users ru ON ru.id=r.renter_id WHERE NOT p.starter ORDER BY p.id') }));
  /** Repairs a disputed or corrupted record: hold it, release it, or assign it. Refunds are a separate, explicit adjustment. */
  api.post('/admin/properties/:id/recover', adm, async (req) => {
    const b = z.strictObject({ action: z.enum(['hold', 'release', 'assign']), ownerId: z.uuid().optional(), reason: z.string().trim().min(3).max(300) }).parse(req.body), id = z.string().max(60).parse((req.params as { id: string }).id);
    if (b.action === 'assign' && !b.ownerId) throw bad('OWNER_REQUIRED', 'Choose the new owner.');
    await db.tx(async (t) => {
      const p = await t.one('SELECT id FROM properties WHERE id=$1 AND NOT starter FOR UPDATE', [id]);
      if (!p) throw missing('That property');
      const before = await t.rows('SELECT owner_id FROM property_ownerships WHERE property_id=$1 AND status=\'active\'', [id]);
      await t.exec('UPDATE property_ownerships SET status=\'ended\',ended_at=now() WHERE property_id=$1 AND status=\'active\'', [id]);
      await t.exec('UPDATE rentals SET status=\'cancelled\' WHERE asset_type=\'property\' AND asset_id=$1 AND status=\'active\'', [id]);
      await t.exec('DELETE FROM businesses WHERE property_id=$1', [id]);
      await t.exec('UPDATE inventory_items SET placed_property_id=NULL WHERE placed_property_id=$1', [id]);
      await t.exec('INSERT INTO property_layouts(property_id,version,layout_json,updated_by) SELECT $1,max(version)+1,\'[]\',$2 FROM property_layouts WHERE property_id=$1 HAVING max(version) IS NOT NULL', [id, req.user.id]);
      if (b.action === 'assign') await t.exec('INSERT INTO property_ownerships(property_id,owner_id) VALUES ($1,$2)', [id, b.ownerId]);
      await t.exec('UPDATE properties SET status=$2 WHERE id=$1', [id, { hold: 'held', release: 'available', assign: 'owned' }[b.action]]);
      await audit(t, req.user.id, 'property.recover', id, { ...b, before });
    });
    bus.broadcast({ t: 'refresh', what: ['properties'] });
    return { ok: true };
  });
}
