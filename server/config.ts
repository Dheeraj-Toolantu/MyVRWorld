import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const env = process.env;
const dataDir = path.resolve(env.DATA_DIR ?? '.data');

/** Production must supply JWT_SECRET; for local play one is generated once and kept out of git in .data/. */
function secret(): string {
  if (env.JWT_SECRET) {
    if (env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
    return env.JWT_SECRET;
  }
  if (env.NODE_ENV === 'production') throw new Error('JWT_SECRET is required in production');
  const file = path.join(dataDir, 'jwt-secret');
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, randomBytes(48).toString('base64url'), { mode: 0o600 });
  return fs.readFileSync(file, 'utf8').trim();
}

export const config = {
  port: Number(env.PORT ?? 8080),
  host: env.HOST ?? '0.0.0.0',
  databaseUrl: env.DATABASE_URL,
  redisUrl: env.REDIS_URL,
  dataDir,
  jwtSecret: secret(),
  accessTtlSec: 15 * 60,
  refreshTtlDays: 30,
  https: env.VV_HTTPS === '1',
  production: env.NODE_ENV === 'production',
  trustProxy: env.TRUST_PROXY === '1',
  logLevel: env.LOG_LEVEL ?? 'info',
  zoneCapacity: Number(env.ZONE_CAPACITY ?? 50),
  /** Multiplies API rate limits; raised only by load tests. */
  rateScale: Number(env.RATE_SCALE ?? 1),
  /** TileJSON address of OpenMapTiles vector tiles for the Real World mode, or "off". */
  worldTiles: env.WORLD_TILES || 'https://tiles.openfreemap.org/planet',
  worldCacheMb: Number(env.WORLD_CACHE_MB ?? 500),
  /** Space one player's shared photos and videos may take. */
  mediaMbPerPlayer: Number(env.MEDIA_MB_PER_PLAYER ?? 300),
  termsVersion: '2027-01',
};
