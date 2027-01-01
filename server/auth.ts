import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { SignJWT, jwtVerify } from 'jose';
import { DEFAULT_APPEARANCE, STARTER_ITEMS, type Slot } from '../shared/catalogue.ts';
import { ECONOMY } from '../shared/progression.ts';
import { BUILDING, HOME_SHELLS } from '../shared/world.ts';
import { config } from './config.ts';
import type { Db, Q, Row, Tx } from './db.ts';
import { AppError, bad, conflict } from './errors.ts';
import { audit, post, startAutoMissions } from './progress.ts';

const scrypt = promisify(scryptCb) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
const key = new TextEncoder().encode(config.jwtSecret);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

async function hash(pw: string): Promise<string> { const s = randomBytes(16); return `${s.toString('hex')}:${(await scrypt(pw, s, 32)).toString('hex')}`; }
async function verify(pw: string, stored: string): Promise<boolean> {
  const [s, h] = stored.split(':');
  return timingSafeEqual(await scrypt(pw, Buffer.from(s, 'hex'), 32), Buffer.from(h, 'hex'));
}
const DUMMY = `${'00'.repeat(16)}:${'00'.repeat(32)}`;

export interface Identity { id: string; role: 'player' | 'moderator' | 'admin' }
export interface Tokens { accessToken: string; refreshToken: string; expiresIn: number }
/** Swap point for a managed identity provider (PRD 13.1 suggests Cognito): only this function decides who a token is. */
export async function verifyAccess(token: string): Promise<string> {
  try {
    const { payload } = await jwtVerify(token, key, { issuer: 'virtualverse', audience: 'vv-client', algorithms: ['HS256'] });
    return payload.sub!;
  } catch { throw new AppError(401, 'UNAUTHENTICATED', 'Your session has expired. Please sign in again.'); }
}
const access = (id: string) => new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(id).setIssuer('virtualverse').setAudience('vv-client').setIssuedAt().setExpirationTime(`${config.accessTtlSec}s`).sign(key);

async function openSession(q: Q, userId: string): Promise<Tokens> {
  const refreshToken = randomBytes(32).toString('base64url');
  await q.exec('INSERT INTO sessions(user_id,token_hash,expires_at) VALUES ($1,$2,$3)', [userId, sha(refreshToken), new Date(Date.now() + config.refreshTtlDays * 86400000).toISOString()]);
  return { accessToken: await access(userId), refreshToken, expiresIn: config.accessTtlSec };
}
/** Loads the account and refuses suspended, banned or deleted ones. Called on every request. */
export async function loadIdentity(q: Q, id: string): Promise<Identity> {
  const u = await q.one('SELECT id,role,status,suspended_until FROM users WHERE id=$1', [id]);
  if (!u || u.status === 'deleted') throw new AppError(401, 'UNAUTHENTICATED', 'This account no longer exists.');
  assertStanding(u);
  return { id: u.id, role: u.role };
}
function assertStanding(u: Row): void {
  if (u.status === 'banned') throw new AppError(403, 'ACCOUNT_BANNED', 'This account has been closed by moderation. You can appeal from the sign-in screen.');
  if (u.status === 'suspended' && (!u.suspended_until || Date.parse(u.suspended_until) > Date.now())) throw new AppError(403, 'ACCOUNT_SUSPENDED', `This account is suspended until ${u.suspended_until ? new Date(u.suspended_until).toUTCString() : 'further notice'}.`);
}
export const DEFAULT_PRIVACY = {
  adult: { presence: 'friends', dm: 'friends', friendRequests: 'everyone', publicChat: true, showAchievements: true },
  teen: { presence: 'friends', dm: 'friends', friendRequests: 'nobody', publicChat: false, showAchievements: false },
} as const;
export type Privacy = { presence: 'everyone' | 'friends' | 'nobody'; dm: 'everyone' | 'friends' | 'nobody'; friendRequests: 'everyone' | 'nobody'; publicChat: boolean; showAchievements: boolean };

export interface Registration { accountId: string; password: string; displayName: string; ageBand: 'under13' | 'teen' | 'adult'; acceptTerms: boolean }
export async function register(db: Db, r: Registration): Promise<Tokens & { recoveryCode: string }> {
  if (!r.acceptTerms) throw bad('TERMS_REQUIRED', 'Please accept the terms to continue.');
  if (r.ageBand === 'under13') throw new AppError(403, 'AGE_RESTRICTED', 'VirtualVerse is not available to players under 13. Nothing you typed has been saved.');
  const recoveryCode = randomBytes(10).toString('hex').match(/.{5}/g)!.join('-');
  const [ph, rh] = await Promise.all([hash(r.password), hash(recoveryCode)]);
  try {
    return await db.tx(async (t) => {
      const u = (await t.one('INSERT INTO users(account_id,password_hash,recovery_hash,display_name,age_band,privacy_settings,terms_version) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
        [r.accountId.toLowerCase(), ph, rh, r.displayName, r.ageBand, JSON.stringify(DEFAULT_PRIVACY[r.ageBand as 'teen' | 'adult']), config.termsVersion]))!;
      await provision(t, u.id, r.displayName);
      return { ...(await openSession(t, u.id)), recoveryCode };
    });
  } catch (e) {
    const x = e as { code?: string; constraint?: string };
    if (x.code === '23505') throw conflict('NAME_TAKEN', x.constraint === 'users_display_name' ? 'That display name is taken.' : 'That sign-in name is taken.');
    throw e;
  }
}
/** Starter wallet, wardrobe, apartment and missions. */
async function provision(t: Tx, id: string, name: string): Promise<void> {
  await t.exec('INSERT INTO player_profiles(user_id) VALUES ($1)', [id]);
  await t.exec('INSERT INTO wallets(user_id) VALUES ($1)', [id]);
  await post(t, id, ECONOMY.starterBalance, 'starter_grant', null, 'starter');
  const equipped: Partial<Record<Slot, string>> = {};
  const slots: Slot[] = ['top', 'bottom', 'footwear'];
  for (const [i, item] of STARTER_ITEMS.entries()) {
    await t.exec('INSERT INTO inventory_items(user_id,catalogue_item_id,equipped_slot) VALUES ($1,$2,$3)', [id, item, slots[i]]);
    equipped[slots[i]] = item;
  }
  await t.exec('INSERT INTO avatars(user_id,appearance_json,equipped_item_ids) VALUES ($1,$2,$3)', [id, JSON.stringify(DEFAULT_APPEARANCE), JSON.stringify(equipped)]);
  const pid = `maple-${id.slice(0, 8)}`, m = BUILDING.get('maple')!;
  await t.exec(`INSERT INTO properties(id,plot_id,property_type,name,location,status,catalogue_price,permitted_use,shell,building,starter,visitor_policy)
    VALUES ($1,$1,'starter_apartment',$2,$3,'owned',0,'residential','studio',$4,true,'private')`,
  [pid, `${name}'s apartment`, JSON.stringify({ x: m.x, z: m.z, face: m.face, district: m.district, size: HOME_SHELLS.studio.w * HOME_SHELLS.studio.d }), JSON.stringify({ id: 'maple' })]);
  await t.exec('INSERT INTO property_ownerships(property_id,owner_id) VALUES ($1,$2)', [pid, id]);
  await t.exec('UPDATE player_profiles SET last_safe_spawn=$2 WHERE user_id=$1', [id, JSON.stringify({ zone: `home:${pid}` })]);
  await startAutoMissions(t, id);
}
export async function login(db: Db, accountId: string, password: string): Promise<Tokens> {
  const u = await db.one('SELECT id,password_hash,status,suspended_until FROM users WHERE account_id=$1', [accountId.toLowerCase()]);
  const ok = await verify(password, u?.password_hash ?? DUMMY);
  if (!u || !ok || u.status === 'deleted') { await audit(db, u?.id ?? null, 'auth.failed', null); throw new AppError(401, 'BAD_CREDENTIALS', 'That sign-in name and password do not match.'); }
  assertStanding(u);
  return openSession(db, u.id);
}
/** Rotating refresh tokens. Replaying an already-rotated token revokes the whole session. */
export async function refresh(db: Db, token: string): Promise<Tokens> {
  const h = sha(token);
  const r = await db.tx(async (t) => {
    const s = await t.one('SELECT * FROM sessions WHERE (token_hash=$1 OR previous_hash=$1) FOR UPDATE', [h]);
    if (!s || s.revoked_at || Date.parse(s.expires_at) < Date.now()) return null;
    if (s.token_hash !== h) { await t.exec('UPDATE sessions SET revoked_at=now() WHERE id=$1', [s.id]); await audit(t, s.user_id, 'auth.refresh_reuse', s.id); return null; }
    await loadIdentity(t, s.user_id);
    const next = randomBytes(32).toString('base64url');
    await t.exec('UPDATE sessions SET token_hash=$2, previous_hash=$1 WHERE id=$3', [h, sha(next), s.id]);
    return { accessToken: await access(s.user_id), refreshToken: next, expiresIn: config.accessTtlSec };
  });
  if (!r) throw new AppError(401, 'UNAUTHENTICATED', 'Your session has expired. Please sign in again.');
  return r;
}
export async function logout(db: Db, token: string): Promise<void> { await db.exec('UPDATE sessions SET revoked_at=now() WHERE token_hash=$1', [sha(token)]); }
export async function recover(db: Db, accountId: string, code: string, newPassword: string): Promise<{ recoveryCode: string }> {
  const u = await db.one('SELECT id,recovery_hash FROM users WHERE account_id=$1 AND status<>\'deleted\'', [accountId.toLowerCase()]);
  if (!(await verify(code.trim().toLowerCase(), u?.recovery_hash ?? DUMMY)) || !u) throw new AppError(401, 'BAD_CREDENTIALS', 'That sign-in name and recovery code do not match.');
  const recoveryCode = randomBytes(10).toString('hex').match(/.{5}/g)!.join('-');
  const [ph, rh] = await Promise.all([hash(newPassword), hash(recoveryCode)]);
  await db.tx(async (t) => {
    await t.exec('UPDATE users SET password_hash=$2, recovery_hash=$3 WHERE id=$1', [u.id, ph, rh]);
    await t.exec('UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [u.id]);
    await audit(t, u.id, 'auth.recovered', null);
  });
  return { recoveryCode };
}
/** Proof of password for appeals from accounts that cannot sign in. */
export async function proveAccount(db: Db, accountId: string, password: string): Promise<string> {
  const u = await db.one('SELECT id,password_hash FROM users WHERE account_id=$1', [accountId.toLowerCase()]);
  if (!(await verify(password, u?.password_hash ?? DUMMY)) || !u) throw new AppError(401, 'BAD_CREDENTIALS', 'That sign-in name and password do not match.');
  return u.id;
}
