import { CATALOGUE_SEED } from '../shared/catalogue.ts';
import { PROJECTS } from '../shared/progression.ts';
import { PROPERTY_SEEDS } from '../shared/world.ts';
import type { Db } from './db.ts';

const FLEET: [string, number][] = [['car-pebble', 2], ['car-avenue', 2], ['car-ridge', 1], ['car-haul', 1], ['car-comet', 1]];

/** Idempotent: adds anything new, never overwrites prices or availability an admin has changed. */
export async function seed(db: Db): Promise<void> {
  await db.tx(async (t) => {
    for (const [i, c] of CATALOGUE_SEED.entries()) {
      await t.exec(`INSERT INTO catalogue_items(id,category,name,price,asset_id,availability,min_level,collection,metadata,sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT (id) DO UPDATE SET metadata=EXCLUDED.metadata, asset_id=EXCLUDED.asset_id, sort=EXCLUDED.sort`,
      [c.id, c.category, c.name, c.price, c.asset, c.sold ? 'available' : 'reward', c.minLevel, c.collection, JSON.stringify(c.meta), i]);
    }
    for (const p of PROPERTY_SEEDS) {
      await t.exec(`INSERT INTO properties(id,plot_id,property_type,name,location,catalogue_price,rent_per_day,min_level,permitted_use,shell,building)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
      [p.id, p.plotId, p.type, p.name, JSON.stringify({ x: p.x, z: p.z, face: p.face, district: p.district, size: p.size }), p.price, p.rentPerDay, p.minLevel, p.use, p.shell ?? null, p.building ? JSON.stringify({ id: p.building }) : null]);
    }
    for (const [item, n] of FLEET) for (let i = 1; i <= n; i++) {
      await t.exec('INSERT INTO vehicles(catalogue_vehicle_id,fleet_no) SELECT $1,$2 WHERE NOT EXISTS (SELECT 1 FROM vehicles WHERE catalogue_vehicle_id=$1 AND fleet_no=$2)', [item, i]);
    }
    for (const p of PROJECTS) await t.exec('INSERT INTO community_projects(id) VALUES ($1) ON CONFLICT DO NOTHING', [p.id]);
    // nothing can still be driving after a restart
    await t.exec('UPDATE vehicles SET status=\'stored\' WHERE status=\'out\'');
    await t.exec('UPDATE cab_trips SET status=\'cancelled\' WHERE status IN (\'arriving\',\'waiting\',\'riding\')');
  });
}
