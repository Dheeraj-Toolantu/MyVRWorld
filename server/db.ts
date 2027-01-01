import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { AppError, bad } from './errors.ts';

// bigint and timestamps as JS numbers / ISO strings, identically on both drivers
pg.types.setTypeParser(20, Number);
pg.types.setTypeParser(1184, (v) => new Date(v).toISOString());
const LITE_PARSERS = { 20: Number, 1184: (v: string) => new Date(v).toISOString() };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;
export interface Q {
  rows<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Row>(sql: string, params?: unknown[]): Promise<T | undefined>;
  exec(sql: string, params?: unknown[]): Promise<number>;
}
/** A transaction. `after` callbacks run only once the commit has succeeded. */
export interface Tx extends Q { after(fn: () => void): void }
type Raw = (sql: string, params: unknown[]) => Promise<{ rows: Row[]; count: number }>;

const wrap = (raw: Raw): Q => ({
  rows: async <T>(sql: string, p: unknown[] = []) => (await raw(sql, p)).rows as T[],
  one: async <T>(sql: string, p: unknown[] = []) => (await raw(sql, p)).rows[0] as T | undefined,
  exec: async (sql, p = []) => (await raw(sql, p)).count,
});
const RETRYABLE = new Set(['40001', '40P01']);

export class Db implements Q {
  rows!: Q['rows']; one!: Q['one']; exec!: Q['exec'];
  private constructor(raw: Raw, private begin: <T>(fn: (raw: Raw) => Promise<T>) => Promise<T>, private script: (sql: string) => Promise<unknown>, public close: () => Promise<void>, public kind: 'postgres' | 'embedded') {
    Object.assign(this, wrap(raw));
  }
  /** PostgreSQL when a URL is given; otherwise an embedded PostgreSQL (PGlite) in `dir`, or in memory. */
  static async open(url?: string, dir?: string): Promise<Db> {
    if (url) {
      const pool = new pg.Pool({ connectionString: url, max: 20 });
      pool.on('error', () => { /* idle client dropped; the pool replaces it */ });
      const from = (c: pg.Pool | pg.PoolClient): Raw => async (sql, p) => { const r = await c.query(sql, p); return { rows: r.rows, count: r.rowCount ?? 0 }; };
      return new Db(from(pool), async (fn) => {
        const c = await pool.connect();
        let broken: Error | undefined;
        try {
          await c.query('BEGIN');
          const r = await fn(from(c));
          await c.query('COMMIT');
          return r;
        } catch (e) { await c.query('ROLLBACK').catch((x) => { broken = x; }); throw e; } finally { c.release(broken); }
      }, (s) => pool.query(s), () => pool.end(), 'postgres');
    }
    if (dir) fs.mkdirSync(path.dirname(dir), { recursive: true });
    const lite = await PGlite.create({ dataDir: dir, parsers: LITE_PARSERS });
    const from = (c: Pick<PGlite, 'query'>): Raw => async (sql, p) => { const r = await c.query<Row>(sql, p as never[]); return { rows: r.rows, count: r.affectedRows ?? r.rows.length }; };
    return new Db(from(lite), (fn) => lite.transaction((t) => fn(from(t as unknown as PGlite))) as never, (s) => lite.exec(s), () => lite.close(), 'embedded');
  }
  async tx<T>(fn: (t: Tx) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const after: (() => void)[] = [];
      try {
        const r = await this.begin((raw) => fn({ ...wrap(raw), after: (f) => after.push(f) }));
        for (const f of after) f();
        return r;
      } catch (e) {
        const x = e as { code?: string; constraint?: string };
        if (x.code && RETRYABLE.has(x.code) && attempt < 3) continue;
        if (x.code === '23514' && x.constraint === 'wallet_non_negative') throw bad('INSUFFICIENT_FUNDS', 'You do not have enough VC for this.');
        throw e;
      }
    }
  }
  async migrate(dir = path.resolve('server/migrations')): Promise<void> {
    await this.script('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await this.rows<{ name: string }>('SELECT name FROM schema_migrations')).map((r) => r.name));
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      await this.script(`BEGIN;\n${fs.readFileSync(path.join(dir, f), 'utf8')}\nINSERT INTO schema_migrations(name) VALUES ('${f}');\nCOMMIT;`);
    }
  }
}

/**
 * Runs `fn` at most once per (user, key). The key row commits atomically with the effect, so a concurrent
 * duplicate blocks on the insert and then receives the stored response, and a failure leaves no trace to retry against.
 */
export async function idempotent<T>(db: Db, userId: string, key: string, fingerprint: string, fn: (t: Tx) => Promise<T>): Promise<T> {
  return db.tx(async (t) => {
    const fresh = await t.exec('INSERT INTO idempotency_keys(user_id,key,fingerprint) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [userId, key, fingerprint]);
    if (!fresh) {
      const prior = await t.one<{ fingerprint: string; response: T }>('SELECT fingerprint, response FROM idempotency_keys WHERE user_id=$1 AND key=$2', [userId, key]);
      if (prior?.fingerprint !== fingerprint) throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This request ID was already used for a different action.');
      return prior.response;
    }
    const r = await fn(t);
    await t.exec('UPDATE idempotency_keys SET response=$3 WHERE user_id=$1 AND key=$2', [userId, key, JSON.stringify(r)]);
    return r;
  });
}
