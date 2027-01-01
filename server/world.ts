import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Geo, TILE_Z, areaTiles, decode, type Origin, type TileId } from '../shared/geo.ts';
import type { Cache } from './cache.ts';
import { config } from './config.ts';
import { AppError, missing } from './errors.ts';

const DAY = 86400000, unavailable = () => new AppError(503, 'MAP_UNAVAILABLE', 'The world map cannot be reached right now. Please try again in a moment.');
/** Real-world map tiles. Players ask this server, never the map provider, so their address and position stay here. */
export class WorldMap {
  private geos = new Map<string, Promise<Geo>>(); private busy = new Map<string, Promise<Uint8Array>>(); private template = { url: '', at: 0 }; private written = 0;
  private dir = path.join(config.dataDir, 'tiles');
  private async source(): Promise<string> {
    if (this.template.url && Date.now() - this.template.at < DAY) return this.template.url;
    try {
      const r = await fetch(config.worldTiles, { signal: AbortSignal.timeout(10000) }); if (!r.ok) throw new Error(String(r.status));
      const url = ((await r.json()) as { tiles?: string[] }).tiles?.[0]; if (!url) throw new Error('no tiles'); this.template = { url, at: Date.now() };
    } catch { if (!this.template.url) throw unavailable(); }
    return this.template.url;
  }
  /** One tile, from disk when it was fetched in the last 30 days. An empty answer means open sea. */
  async tile({ z: zoom, x, y }: TileId): Promise<Uint8Array> {
    if (config.worldTiles === 'off') throw new AppError(404, 'MAP_OFF', 'Real World is switched off on this server.');
    const key = `${zoom}-${x}-${y}`, file = path.join(this.dir, `${key}.pbf`), old = await fs.promises.stat(file).catch(() => null);
    if (old && Date.now() - old.mtimeMs < 30 * DAY) return fs.promises.readFile(file);
    let p = this.busy.get(key);
    if (!p) {
      p = (async () => {
        try {
          const r = await fetch((await this.source()).replace('{z}', String(zoom)).replace('{x}', String(x)).replace('{y}', String(y)), { signal: AbortSignal.timeout(15000) });
          if (!r.ok && r.status !== 404) throw unavailable();
          const data = r.status === 404 || r.status === 204 ? new Uint8Array() : new Uint8Array(await r.arrayBuffer());
          if (data.length > 8e6) throw unavailable(); try { decode(data); } catch { throw unavailable(); }
          await fs.promises.mkdir(this.dir, { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; await fs.promises.writeFile(tmp, data); await fs.promises.rename(tmp, file);
          if (++this.written % 100 === 0) void this.prune().catch(() => {});
          return data;
        } catch (e) { if (old) return fs.promises.readFile(file); throw e instanceof AppError ? e : unavailable(); }
      })().finally(() => this.busy.delete(key));
      this.busy.set(key, p);
    }
    return p;
  }
  /** Keeps the tile folder under its limit, oldest first. */
  private async prune(): Promise<void> {
    const l = await Promise.all((await fs.promises.readdir(this.dir)).map(async (f) => { const file = path.join(this.dir, f), s = await fs.promises.stat(file); return { file, size: s.size, at: s.mtimeMs }; })); let total = l.reduce((a, f) => a + f.size, 0);
    for (const f of l.sort((a, b) => a.at - b.at)) { if (total < config.worldCacheMb * 1e6) break; await fs.promises.rm(f.file, { force: true }); total -= f.size; }
  }
  geo(o: Origin): Promise<Geo> {
    const key = `${o.lat},${o.lon}`; let g = this.geos.get(key);
    if (g) this.geos.delete(key); else { g = Promise.all(areaTiles(o).map(async (id) => ({ id, data: await this.tile(id) }))).then((t) => new Geo(o, t)); g.catch(() => this.geos.delete(key)); }
    this.geos.set(key, g); while (this.geos.size > 24) this.geos.delete(this.geos.keys().next().value!); // zones in use keep their own reference
    return g;
  }
}
type City = [name: string, lower: string, country: string, lat: number, lon: number, people: number];
let cities: City[] | undefined;
/** Towns and cities from GeoNames, held in memory after the first search. */
function search(q: string): { name: string; where: string; lat: number; lon: number }[] {
  const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (!cities) { const require = createRequire(import.meta.url), id = require.resolve('all-the-cities'); cities = (require(id) as { name: string; country: string; population: number; loc: { coordinates: [number, number] } }[]).map((c): City => [c.name, plain(c.name), c.country, c.loc.coordinates[1], c.loc.coordinates[0], c.population]).sort((a, b) => b[5] - a[5]); delete require.cache[id]; }
  const [name, country = ''] = plain(q).split(',').map((s) => s.trim()), names = new Intl.DisplayNames(['en'], { type: 'region' }), of = (c: string) => { try { return names.of(c) ?? c; } catch { return c; } };
  const fits = (c: City) => !country || c[2].toLowerCase() === country || plain(of(c[2])).startsWith(country), out: City[] = [];
  for (const test of [(c: City) => c[1] === name, (c: City) => c[1].startsWith(name), (c: City) => c[1].includes(name)]) for (const c of cities) { if (out.length >= 12) break; if (test(c) && !out.includes(c) && fits(c)) out.push(c); }
  return out.sort((a, b) => Number(b[1] === name) - Number(a[1] === name) || b[5] - a[5]).map((c) => ({ name: c[0], where: of(c[2]), lat: c[3], lon: c[4] }));
}
export function worldRoutes(api: FastifyInstance, map: WorldMap, cache: Cache, here: () => { lat: number; lon: number; players: number }[]): void {
  const int = z.coerce.number().int().min(0);
  api.get('/world/tiles/:z/:x/:y', async (req, reply) => {
    const id = z.object({ z: int.max(TILE_Z), x: int, y: int }).parse(req.params), n = 2 ** id.z; if (id.x >= n || id.y >= n) throw missing('That part of the map');
    if ((await cache.hit(`tiles:${req.user.id}`, 60)) > 400 * config.rateScale) throw new AppError(429, 'RATE_LIMITED', 'The map is loading too quickly. Please wait a moment.');
    return reply.header('cache-control', 'private, max-age=86400').type('application/octet-stream').send(Buffer.from(await map.tile(id)));
  });
  api.get('/world/search', async (req) => {
    const { q } = z.object({ q: z.string().trim().min(2).max(60) }).parse(req.query);
    if ((await cache.hit(`search:${req.user.id}`, 60)) > 60 * config.rateScale) throw new AppError(429, 'RATE_LIMITED', 'Too many searches. Please wait a moment.');
    return { places: search(q) };
  });
  api.get('/world', async () => ({ on: config.worldTiles !== 'off', here: here() }));
}
