import { ACHIEVEMENTS, ACTIVITY_EVENTS, DAILY_COUNT, ECONOMY, LEVELS, MISSIONS, type LevelReq, type MissionDef, type Objective } from '../shared/progression.ts';
import { bus } from './bus.ts';
import type { Q, Tx } from './db.ts';
import { bad, conflict, denied, missing } from './errors.ts';

const MISSION = new Map(MISSIONS.map((m) => [m.id, m]));

// -------------------------------------------------------------- ledger
/** The only way VC moves. Inserting the row updates the wallet through a database trigger. */
export async function post(t: Tx, userId: string, delta: number, reason: string, ref: string | null, key: string): Promise<number> {
  const r = await t.one<{ balance_after: number }>('INSERT INTO ledger_entries(user_id,amount_delta,reason,reference_id,idempotency_key) VALUES ($1,$2,$3,$4,$5) RETURNING balance_after', [userId, delta, reason, ref, key]);
  t.after(() => bus.send(userId, { t: 'refresh', what: ['wallet'] }));
  return r!.balance_after;
}
export async function audit(q: Q, actor: string | null, kind: string, entity: string | null, details: unknown = {}): Promise<void> {
  await q.exec('INSERT INTO audit_log(actor_id,kind,entity,details) VALUES ($1,$2,$3,$4)', [actor, kind, entity, JSON.stringify(details)]);
}
export interface Reward { vc?: number; xp?: number; rep?: number; item?: string }
/** Grants a reward. `capped` income counts toward the daily earning cap. Returns the VC actually paid. */
export async function reward(t: Tx, userId: string, r: Reward, reason: string, ref: string, key: string, capped = true): Promise<number> {
  let vc = r.vc ?? 0;
  if (vc > 0 && capped) {
    await t.exec('SELECT 1 FROM wallets WHERE user_id=$1 FOR UPDATE', [userId]);
    const day = `earned:${dayKey()}`;
    const so = Number((await t.one('SELECT value FROM player_stats WHERE user_id=$1 AND stat=$2', [userId, day]))?.value ?? 0);
    const allowed = Math.max(0, Math.min(vc, ECONOMY.dailyEarnCap - so));
    if (allowed < vc) {
      if (so < ECONOMY.dailyEarnCap) await audit(t, userId, 'anomaly.daily_cap', reason, { asked: vc, allowed });
      t.after(() => bus.send(userId, { t: 'toast', kind: 'info', title: 'Daily earnings reached', text: 'You have earned the most VC possible today. XP still counts.' }));
    }
    vc = allowed;
    if (vc > 0) await bump(t, userId, day, vc);
  }
  if (vc > 0) { await post(t, userId, vc, reason, ref, key); await bump(t, userId, 'vc.earned', vc); }
  if (r.item) await grant(t, userId, r.item);
  if (r.xp || r.rep) await t.exec('UPDATE player_profiles SET xp=xp+$2, reputation=reputation+$3 WHERE user_id=$1', [userId, r.xp ?? 0, r.rep ?? 0]);
  await checkLevel(t, userId);
  return vc;
}
/** Adds a catalogue item to the inventory; unique rewards are not granted twice. */
export async function grant(t: Tx, userId: string, itemId: string): Promise<void> {
  const has = await t.one('SELECT 1 AS x FROM inventory_items i JOIN catalogue_items c ON c.id=i.catalogue_item_id WHERE i.user_id=$1 AND c.id=$2 AND c.availability=\'reward\' AND c.category<>\'product\'', [userId, itemId]);
  if (has) return;
  await t.exec('INSERT INTO inventory_items(user_id,catalogue_item_id) VALUES ($1,$2)', [userId, itemId]);
  t.after(() => bus.send(userId, { t: 'refresh', what: ['inventory'] }));
}

// -------------------------------------------------------------- stats
export const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);
export function weekKey(d = new Date()): string {
  const day = Math.floor(d.getTime() / 86400000);
  return `w${Math.floor((day + 3) / 7)}`; // weeks start on Monday
}
async function bump(t: Tx, userId: string, stat: string, by = 1): Promise<void> {
  await t.exec('INSERT INTO player_stats(user_id,stat,value) VALUES ($1,$2,$3) ON CONFLICT (user_id,stat) DO UPDATE SET value=player_stats.value+EXCLUDED.value', [userId, stat, by]);
}
async function raise(t: Tx, userId: string, stat: string, to: number): Promise<void> {
  await t.exec('INSERT INTO player_stats(user_id,stat,value) VALUES ($1,$2,$3) ON CONFLICT (user_id,stat) DO UPDATE SET value=GREATEST(player_stats.value,EXCLUDED.value)', [userId, stat, to]);
}
async function statMap(q: Q, userId: string): Promise<Map<string, number>> {
  const m = new Map((await q.rows('SELECT stat,value FROM player_stats WHERE user_id=$1', [userId])).map((r) => [r.stat as string, Number(r.value)]));
  const p = await q.one(`SELECT reputation, (SELECT count(*) FROM achievements a WHERE a.user_id=p.user_id) AS ach,
    (SELECT count(*) FROM mission_progress m WHERE m.user_id=p.user_id AND m.status='claimed') AS claimed FROM player_profiles p WHERE user_id=$1`, [userId]);
  for (const r of await q.rows('SELECT kind,count(*) AS n FROM discoveries WHERE user_id=$1 GROUP BY kind', [userId])) m.set(`distinct:${r.kind}`, Number(r.n));
  m.set('reputation', Number(p?.reputation ?? 0)); m.set('achievements', Number(p?.ach ?? 0)); m.set('missions:claimed', Number(p?.claimed ?? 0));
  return m;
}

/**
 * Records something the server itself observed (an arrival, a sale, a finished shift). `absolute` events
 * report a current total instead of an increment. Advances missions, achievements and levels in the same transaction.
 */
export async function record(t: Tx, userId: string, event: string, value?: string, count = 1, absolute = false): Promise<void> {
  if (absolute) await raise(t, userId, `max:${event}`, count);
  else {
    await bump(t, userId, event, count);
    if (value) { await bump(t, userId, `${event}:${value}`, count); await t.exec('INSERT INTO discoveries(user_id,kind,ref) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [userId, event, value]); }
  }
  if (ACTIVITY_EVENTS.includes(event)) await bump(t, userId, 'activities');
  if (event === 'course.finish' && value?.startsWith('ridgeline')) await bump(t, userId, 'races');

  for (const row of await t.rows('SELECT * FROM mission_progress WHERE user_id=$1 AND status=\'active\' ORDER BY mission_id FOR UPDATE', [userId])) {
    const def = MISSION.get(row.mission_id);
    if (!def || (def.cadence !== 'once' && row.period !== periodOf(def))) continue;
    const prog = row.progress_json as Record<string, { n: number; seen?: string[] }>;
    let changed = false;
    def.objectives.forEach((ob, i) => {
      const cur = prog[i] ?? { n: 0 };
      if (ob.event !== event || (ob.match && ob.match !== value) || cur.n >= ob.count) return;
      if (ob.distinct) {
        if (!value || cur.seen?.includes(value)) return;
        cur.seen = [...(cur.seen ?? []), value]; cur.n = cur.seen.length;
      } else cur.n = Math.min(ob.count, absolute ? Math.max(cur.n, count) : cur.n + count);
      prog[i] = cur; changed = true;
    });
    if (!changed) continue;
    const done = def.objectives.every((ob, i) => (prog[i]?.n ?? 0) >= ob.count);
    await t.exec('UPDATE mission_progress SET progress_json=$4, status=$5 WHERE user_id=$1 AND mission_id=$2 AND period=$3', [userId, row.mission_id, row.period, JSON.stringify(prog), done ? 'completed' : 'active']);
    t.after(() => {
      bus.send(userId, { t: 'refresh', what: ['missions'] });
      if (done) bus.send(userId, { t: 'toast', kind: 'good', title: `Mission complete: ${def.name}`, text: 'Claim your reward in Missions.' });
    });
  }
  await checkAchievements(t, userId);
  await checkLevel(t, userId);
}

async function checkAchievements(t: Tx, userId: string): Promise<void> {
  const have = new Set((await t.rows('SELECT achievement_id FROM achievements WHERE user_id=$1', [userId])).map((r) => r.achievement_id));
  const open = ACHIEVEMENTS.filter((a) => !have.has(a.id));
  if (!open.length) return;
  const stats = await statMap(t, userId);
  for (const a of open) {
    if ((stats.get(a.stat) ?? 0) < a.count) continue;
    const n = await t.exec('INSERT INTO achievements(user_id,achievement_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, a.id]);
    if (!n) continue;
    await reward(t, userId, a.reward, 'achievement', a.id, `ach:${a.id}`, false);
    t.after(() => { bus.send(userId, { t: 'toast', kind: 'good', title: `Achievement: ${a.name}`, text: a.trigger }); bus.send(userId, { t: 'refresh', what: ['missions'] }); });
  }
}
export async function checkLevel(t: Tx, userId: string): Promise<void> {
  const p = (await t.one('SELECT level,xp FROM player_profiles WHERE user_id=$1 FOR UPDATE', [userId]))!;
  let level = p.level as number;
  let stats: Map<string, number> | undefined;
  for (let next = LEVELS[level]; next && p.xp >= next.xp; next = LEVELS[level]) {
    stats ??= await statMap(t, userId);
    if (!next.reqs.every((r) => (stats!.get(r.stat) ?? 0) >= r.count)) break;
    level = next.level;
  }
  if (level === p.level) return;
  await t.exec('UPDATE player_profiles SET level=$2 WHERE user_id=$1', [userId, level]);
  const d = LEVELS[level - 1];
  t.after(() => { bus.send(userId, { t: 'toast', kind: 'good', title: `Level ${level}: ${d.title}`, text: `Unlocked: ${d.unlocks}` }); bus.send(userId, { t: 'refresh', what: ['me', 'missions'] }); });
}
export async function requireLevel(q: Q, userId: string, level: number, what: string): Promise<void> {
  const p = await q.one('SELECT level FROM player_profiles WHERE user_id=$1', [userId]);
  if ((p?.level ?? 0) < level) throw denied(`${what} unlocks at level ${level} (${LEVELS[level - 1].title}).`, 'LEVEL_TOO_LOW');
}

// -------------------------------------------------------------- missions
export function periodOf(d: MissionDef): string { return d.cadence === 'daily' ? dayKey() : d.cadence === 'weekly' ? weekKey() : 'once'; }
/** Today's rotating daily set, chosen from what this level can actually do. */
export function dailySet(level: number, day = dayKey()): string[] {
  const pool = MISSIONS.filter((m) => m.cadence === 'daily' && m.minLevel <= level);
  const n = Math.floor(Date.parse(day) / 86400000);
  return Array.from({ length: Math.min(DAILY_COUNT, pool.length) }, (_, i) => pool[(n + i) % pool.length].id);
}
function offered(level: number): MissionDef[] {
  const daily = new Set(dailySet(level));
  return MISSIONS.filter((m) => m.minLevel <= level && (m.cadence !== 'daily' || daily.has(m.id)));
}
export async function startAutoMissions(t: Tx, userId: string): Promise<void> {
  for (const m of MISSIONS) if (m.auto) await t.exec('INSERT INTO mission_progress(user_id,mission_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, m.id]);
}
export async function listMissions(q: Q, userId: string) {
  const p = (await q.one('SELECT level,xp,reputation FROM player_profiles WHERE user_id=$1', [userId]))!;
  const rows = new Map((await q.rows('SELECT * FROM mission_progress WHERE user_id=$1', [userId])).map((r) => [`${r.mission_id}|${r.period}`, r]));
  const stats = await statMap(q, userId);
  const ach = new Map((await q.rows('SELECT * FROM achievements WHERE user_id=$1', [userId])).map((r) => [r.achievement_id, r.unlocked_at]));
  // a daily accepted before levelling up stays listed even if the rotation shifts
  const list = [...new Set([...offered(p.level), ...MISSIONS.filter((m) => rows.has(`${m.id}|${periodOf(m)}`))])];
  const next = LEVELS[p.level];
  const req = (r: LevelReq) => ({ label: r.label, have: Math.min(r.count, stats.get(r.stat) ?? 0), need: r.count });
  return {
    level: p.level, title: LEVELS[p.level - 1].title, xp: p.xp, reputation: p.reputation,
    next: next ? { level: next.level, title: next.title, unlocks: next.unlocks, xp: next.xp, reqs: next.reqs.map(req) } : null,
    missions: list.map((m) => {
      const r = rows.get(`${m.id}|${periodOf(m)}`);
      return {
        id: m.id, category: m.category, cadence: m.cadence, name: m.name, brief: m.brief, reward: m.reward, status: (r?.status ?? 'available') as 'available' | 'active' | 'completed' | 'claimed',
        objectives: m.objectives.map((ob: Objective, i) => ({ label: ob.label, event: ob.event, match: ob.match, have: Number(r?.progress_json?.[i]?.n ?? 0), need: ob.count })),
      };
    }),
    achievements: ACHIEVEMENTS.map((a) => ({ id: a.id, name: a.name, trigger: a.trigger, reward: a.reward, have: Math.min(a.count, stats.get(a.stat) ?? 0), need: a.count, unlockedAt: ach.get(a.id) ?? null })),
    earnedToday: stats.get(`earned:${dayKey()}`) ?? 0, dailyCap: ECONOMY.dailyEarnCap,
  };
}
export async function acceptMission(t: Tx, userId: string, id: string): Promise<void> {
  const def = MISSION.get(id);
  if (!def) throw missing('That mission');
  const { level } = (await t.one('SELECT level FROM player_profiles WHERE user_id=$1', [userId]))!;
  if (!offered(level).includes(def)) throw conflict('MISSION_UNAVAILABLE', 'This mission is not on offer right now.');
  const n = await t.exec('INSERT INTO mission_progress(user_id,mission_id,period) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [userId, id, periodOf(def)]);
  if (!n) throw conflict('ALREADY_ACCEPTED', 'You have already accepted this mission.');
  // state-based objectives may already be satisfied
  for (const ob of def.objectives) {
    if (ob.event === 'layout.items' || ob.event === 'wardrobe.size') {
      const v = Number((await t.one('SELECT value FROM player_stats WHERE user_id=$1 AND stat=$2', [userId, `max:${ob.event}`]))?.value ?? 0);
      if (v) await record(t, userId, ob.event, undefined, v, true);
    } else if (ob.event === 'class.complete' || ob.event === 'business.open') {
      const v = Number((await t.one('SELECT value FROM player_stats WHERE user_id=$1 AND stat=$2', [userId, ob.match ? `${ob.event}:${ob.match}` : ob.event]))?.value ?? 0);
      if (v) await creditMission(t, userId, id, periodOf(def), def.objectives.indexOf(ob), ob.count);
    }
  }
}
async function creditMission(t: Tx, userId: string, id: string, period: string, i: number, n: number): Promise<void> {
  const def = MISSION.get(id)!;
  const row = (await t.one('SELECT progress_json FROM mission_progress WHERE user_id=$1 AND mission_id=$2 AND period=$3 FOR UPDATE', [userId, id, period]))!;
  row.progress_json[i] = { n };
  const done = def.objectives.every((ob, k) => (row.progress_json[k]?.n ?? 0) >= ob.count);
  await t.exec('UPDATE mission_progress SET progress_json=$4,status=$5 WHERE user_id=$1 AND mission_id=$2 AND period=$3', [userId, id, period, JSON.stringify(row.progress_json), done ? 'completed' : 'active']);
}
/** One-time claim: the status flip and the reward commit together. */
export async function claimMission(t: Tx, userId: string, id: string) {
  const def = MISSION.get(id);
  if (!def) throw missing('That mission');
  const row = await t.one('SELECT * FROM mission_progress WHERE user_id=$1 AND mission_id=$2 AND status<>\'claimed\' ORDER BY accepted_at DESC LIMIT 1 FOR UPDATE', [userId, id]);
  if (!row) throw conflict('ALREADY_CLAIMED', 'This reward has already been claimed.');
  if (row.status !== 'completed') throw bad('NOT_COMPLETE', 'Finish every objective first.');
  await t.exec('UPDATE mission_progress SET status=\'claimed\', claimed_at=now() WHERE user_id=$1 AND mission_id=$2 AND period=$3', [userId, id, row.period]);
  await bump(t, userId, `mission:${id}`);
  const vc = await reward(t, userId, def.reward, 'mission_reward', id, `mission:${id}:${row.period}`, def.cadence !== 'once');
  await checkAchievements(t, userId);
  await checkLevel(t, userId);
  t.after(() => bus.send(userId, { t: 'refresh', what: ['missions', 'me'] }));
  return { id, vc, xp: def.reward.xp, item: def.reward.item ?? null };
}
/** Skipping the tutorial completes its objectives; the safety card must still be read. */
export async function skipTutorial(t: Tx, userId: string): Promise<void> {
  const def = MISSION.get('tutorial')!;
  const row = await t.one('SELECT * FROM mission_progress WHERE user_id=$1 AND mission_id=\'tutorial\' FOR UPDATE', [userId]);
  if (!row || row.status !== 'active') return;
  def.objectives.forEach((ob, i) => { if (ob.event !== 'safety.read') row.progress_json[i] = { n: ob.count }; });
  const done = def.objectives.every((ob, i) => (row.progress_json[i]?.n ?? 0) >= ob.count);
  await t.exec('UPDATE mission_progress SET progress_json=$2,status=$3 WHERE user_id=$1 AND mission_id=\'tutorial\'', [userId, JSON.stringify(row.progress_json), done ? 'completed' : 'active']);
  t.after(() => bus.send(userId, { t: 'refresh', what: ['missions'] }));
}
