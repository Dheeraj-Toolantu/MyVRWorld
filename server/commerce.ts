import { BUSINESS_TEMPLATES, type FurnitureMeta, type Slot, type VehicleMeta } from '../shared/catalogue.ts';
import { ECONOMY, PROJECTS } from '../shared/progression.ts';
import { BLUEPRINTS, HOME_SHELLS, PARKING, plotBuilding, type Facing, type HomeShell } from '../shared/world.ts';
import { bus } from './bus.ts';
import type { Q, Row, Tx } from './db.ts';
import { bad, conflict, denied, missing } from './errors.ts';
import { audit, dayKey, post, record, requireLevel, reward } from './progress.ts';

const ESSENTIAL: Slot[] = ['top', 'bottom', 'footwear'];
const isDress = (r?: Row) => r?.asset_id === 'dress';
const touch = (t: Tx, u: string, ...what: Parameters<typeof refreshMsg>) => t.after(() => bus.send(u, refreshMsg(...what)));
const refreshMsg = (...what: ('wallet' | 'inventory' | 'properties' | 'vehicles' | 'business' | 'me')[]) => ({ t: 'refresh' as const, what });

// ---------------------------------------------------------------- shopping
export async function purchase(t: Tx, userId: string, itemId: string, key: string) {
  const it = await t.one('SELECT * FROM catalogue_items WHERE id=$1 FOR SHARE', [itemId]);
  if (!it) throw missing('That item');
  if (it.availability !== 'available') throw conflict('ITEM_UNAVAILABLE', `${it.name} is not on sale right now.`);
  await requireLevel(t, userId, it.min_level, it.name);
  // serialise this player's spending so ownership checks cannot race
  await t.exec('SELECT 1 FROM wallets WHERE user_id=$1 FOR UPDATE', [userId]);
  const unique = it.category !== 'home' && it.category !== 'vehicle';
  if (unique && await t.one('SELECT 1 AS x FROM inventory_items WHERE user_id=$1 AND catalogue_item_id=$2', [userId, itemId])) throw conflict('ALREADY_OWNED', `You already own ${it.name}.`);
  if (it.category === 'vehicle') {
    const n = Number((await t.one('SELECT count(*) AS n FROM vehicles WHERE owner_id=$1', [userId]))!.n);
    if (n >= 8) throw conflict('GARAGE_FULL', 'Your garage holds 8 vehicles.');
  }
  const balance = await post(t, userId, -it.price, `purchase:${it.category}`, itemId, `buy:${key}`);
  let grantedId: string;
  if (it.category === 'vehicle') {
    grantedId = (await t.one('INSERT INTO vehicles(catalogue_vehicle_id,owner_id) VALUES ($1,$2) RETURNING id', [itemId, userId]))!.id;
    await record(t, userId, 'vehicle.purchase', itemId);
  } else grantedId = (await t.one('INSERT INTO inventory_items(user_id,catalogue_item_id) VALUES ($1,$2) RETURNING id', [userId, itemId]))!.id;
  await record(t, userId, 'item.purchase', it.category);
  if (['clothing', 'footwear', 'accessories'].includes(it.category)) {
    const n = Number((await t.one('SELECT count(DISTINCT catalogue_item_id) AS n FROM inventory_items i JOIN catalogue_items c ON c.id=i.catalogue_item_id WHERE i.user_id=$1 AND c.category IN (\'clothing\',\'footwear\',\'accessories\')', [userId]))!.n);
    await record(t, userId, 'wardrobe.size', undefined, n, true);
  }
  touch(t, userId, 'inventory', 'vehicles');
  return { receipt: { item: it.name, price: it.price, balance, at: new Date().toISOString() }, grantedId };
}
export async function inventory(q: Q, userId: string) {
  return q.rows(`SELECT i.id, i.catalogue_item_id AS "itemId", i.acquired_at AS "acquiredAt", i.equipped_slot AS "equippedSlot", i.favourite, i.placed_property_id AS "placedIn", c.name, c.category, c.asset_id AS asset, c.collection, c.metadata AS meta
    FROM inventory_items i JOIN catalogue_items c ON c.id=i.catalogue_item_id WHERE i.user_id=$1 ORDER BY i.acquired_at DESC, i.id`, [userId]);
}
async function syncOutfit(t: Tx, userId: string): Promise<Record<string, string>> {
  const rows = await t.rows('SELECT equipped_slot,catalogue_item_id FROM inventory_items WHERE user_id=$1 AND equipped_slot IS NOT NULL', [userId]);
  const outfit = Object.fromEntries(rows.map((r) => [r.equipped_slot, r.catalogue_item_id]));
  await t.exec('UPDATE avatars SET equipped_item_ids=$2 WHERE user_id=$1', [userId, JSON.stringify(outfit)]);
  touch(t, userId, 'inventory', 'me');
  return outfit;
}
const worn = (t: Tx, userId: string, slot: Slot) => t.one('SELECT i.id,c.asset_id FROM inventory_items i JOIN catalogue_items c ON c.id=i.catalogue_item_id WHERE i.user_id=$1 AND i.equipped_slot=$2', [userId, slot]);
export async function equip(t: Tx, userId: string, invId: string, asSlot?: string) {
  await t.exec('SELECT 1 FROM avatars WHERE user_id=$1 FOR UPDATE', [userId]);
  const it = await t.one('SELECT i.*, c.metadata, c.asset_id, c.name FROM inventory_items i JOIN catalogue_items c ON c.id=i.catalogue_item_id WHERE i.id=$1 AND i.user_id=$2', [invId, userId]);
  if (!it) throw missing('That item');
  const slot = it.metadata.slot as Slot | undefined;
  if (!slot) throw bad('NOT_WEARABLE', `${it.name} cannot be worn.`);
  if (asSlot && asSlot !== slot) throw bad('INCOMPATIBLE_SLOT', `${it.name} belongs in the ${slot} slot.`);
  if (slot === 'bottom' && isDress(await worn(t, userId, 'top'))) throw bad('INCOMPATIBLE_SLOT', 'A dress already covers this slot. Change your top first.');
  await t.exec('UPDATE inventory_items SET equipped_slot=NULL WHERE user_id=$1 AND (equipped_slot=$2 OR ($3 AND equipped_slot=\'bottom\'))', [userId, slot, it.asset_id === 'dress']);
  await t.exec('UPDATE inventory_items SET equipped_slot=$2 WHERE id=$1', [invId, slot]);
  if (slot === 'top' && it.asset_id !== 'dress' && !(await worn(t, userId, 'bottom'))) {
    await t.exec('UPDATE inventory_items SET equipped_slot=\'bottom\' WHERE id=(SELECT i.id FROM inventory_items i JOIN catalogue_items c ON c.id=i.catalogue_item_id WHERE i.user_id=$1 AND c.metadata->>\'slot\'=\'bottom\' ORDER BY i.acquired_at DESC LIMIT 1)', [userId]);
  }
  const outfit = await syncOutfit(t, userId);
  await record(t, userId, 'item.equip', it.metadata.slot && it.catalogue_item_id.endsWith('-starter') ? 'starter' : 'new');
  return { outfit };
}
export async function unequip(t: Tx, userId: string, slot: Slot) {
  if (ESSENTIAL.includes(slot)) throw bad('ESSENTIAL_SLOT', 'Swap this for something else instead of taking it off.');
  await t.exec('UPDATE inventory_items SET equipped_slot=NULL WHERE user_id=$1 AND equipped_slot=$2', [userId, slot]);
  return { outfit: await syncOutfit(t, userId) };
}

// ---------------------------------------------------------------- property
const PROPERTY_SELECT = `SELECT p.*, o.owner_id, ou.display_name AS owner_name, r.renter_id, r.end_at AS lease_end, b.name AS business_name, b.template AS business_template, b.color AS business_color, b.is_open AS business_open
  FROM properties p LEFT JOIN property_ownerships o ON o.property_id=p.id AND o.status='active' LEFT JOIN users ou ON ou.id=o.owner_id
  LEFT JOIN rentals r ON r.asset_type='property' AND r.asset_id=p.id AND r.status='active' LEFT JOIN businesses b ON b.property_id=p.id`;
export async function property(q: Q, id: string): Promise<Row> {
  const p = await q.one(`${PROPERTY_SELECT} WHERE p.id=$1`, [id]);
  if (!p) throw missing('That property');
  return p;
}
export const holder = (p: Row): string | null => p.renter_id ?? p.owner_id ?? null;
export function propertyView(p: Row, me: string) {
  return {
    id: p.id, type: p.property_type, name: p.name, location: p.location, status: p.status, price: p.catalogue_price, rentPerDay: p.rent_per_day, minLevel: p.min_level, use: p.permitted_use,
    shell: p.shell, building: p.building, starter: p.starter, mine: holder(p) === me, owned: p.owner_id === me, leaseEnds: p.renter_id === me ? p.lease_end : null, visitorPolicy: holder(p) === me ? p.visitor_policy : undefined,
    maxItems: p.shell ? HOME_SHELLS[p.shell as HomeShell].maxItems : 0, business: p.business_name ? { name: p.business_name, template: p.business_template, color: p.business_color, open: p.business_open } : null,
  };
}
export async function listProperties(q: Q, me: string, where: 'all' | 'available' | 'mine', district?: string) {
  const rows = await q.rows(`${PROPERTY_SELECT} WHERE (NOT p.starter OR o.owner_id=$1) AND ($2='all' OR ($2='available' AND p.status='available') OR ($2='mine' AND COALESCE(r.renter_id,o.owner_id)=$1)) AND ($3::text IS NULL OR p.location->>'district'=$3) ORDER BY p.starter DESC, p.catalogue_price`, [me, where, district ?? null]);
  return rows.map((p) => propertyView(p, me));
}
async function lockProperty(t: Tx, id: string): Promise<Row> {
  if (!(await t.one('SELECT id FROM properties WHERE id=$1 FOR UPDATE', [id]))) throw missing('That property');
  return property(t, id);
}
async function requireHolder(userId: string, p: Row, action: string): Promise<void> {
  if (holder(p) === userId) return;
  throw Object.assign(denied('Only the current holder can change this property.', 'NOT_OWNER'), { audit: { kind: 'property.unauthorised', entity: p.id, details: { action } } });
}
export async function buyProperty(t: Tx, userId: string, id: string, key: string) {
  const p = await lockProperty(t, id); // row lock: a second buyer waits here, then sees status 'owned'
  if (p.status !== 'available') throw conflict('PROPERTY_UNAVAILABLE', `${p.name} has just been taken.`);
  await requireLevel(t, userId, Math.max(3, p.min_level), 'This property');
  const owned = Number((await t.one('SELECT count(*) AS n FROM property_ownerships WHERE owner_id=$1 AND status=\'active\'', [userId]))!.n);
  if (owned >= 6) throw conflict('PORTFOLIO_FULL', 'You can hold up to five properties besides your starter home.');
  const balance = await post(t, userId, -p.catalogue_price, 'purchase:property', id, `property:${key}`);
  await t.exec('INSERT INTO property_ownerships(property_id,owner_id) VALUES ($1,$2)', [id, userId]);
  await t.exec('UPDATE properties SET status=\'owned\', visitor_policy=\'private\' WHERE id=$1', [id]);
  await audit(t, userId, 'property.purchase', id, { price: p.catalogue_price });
  await record(t, userId, 'property.acquire', id);
  touch(t, userId, 'properties');
  return { receipt: { item: p.name, price: p.catalogue_price, balance, at: new Date().toISOString() } };
}
export async function leaseProperty(t: Tx, userId: string, id: string, days: number, key: string) {
  const p = await lockProperty(t, id);
  const extending = p.renter_id === userId;
  if (!extending && p.status !== 'available') throw conflict('PROPERTY_UNAVAILABLE', `${p.name} has just been taken.`);
  if (!p.rent_per_day) throw bad('NOT_FOR_LEASE', 'This property is for sale only.');
  await requireLevel(t, userId, Math.max(3, p.min_level), 'This property');
  const fee = p.rent_per_day * days;
  const balance = await post(t, userId, -fee, 'lease:property', id, `lease:${key}`);
  let ends: string;
  if (extending) {
    if (Date.parse(p.lease_end) - Date.now() > 14 * 86400000) throw bad('LEASE_LIMIT', 'Leases can run at most three weeks ahead.');
    ends = (await t.one('UPDATE rentals SET end_at=end_at + make_interval(days=>$2), fee=fee+$3 WHERE asset_type=\'property\' AND asset_id=$1 AND status=\'active\' RETURNING end_at', [id, days, fee]))!.end_at;
  } else {
    ends = new Date(Date.now() + days * 86400000).toISOString();
    await t.exec('INSERT INTO rentals(asset_type,asset_id,renter_id,end_at,fee) VALUES (\'property\',$1,$2,$3,$4)', [id, userId, ends, fee]);
    await t.exec('UPDATE properties SET status=\'leased\', visitor_policy=\'private\' WHERE id=$1', [id]);
    await record(t, userId, 'property.acquire', id);
  }
  touch(t, userId, 'properties');
  return { receipt: { item: `${p.name}, ${days} day lease`, price: fee, balance, at: new Date().toISOString() }, ends };
}
/** Hands a leased property back. Furniture returns to the tenant's inventory; nothing is lost. */
async function vacate(t: Tx, propertyId: string, renter: string, status: 'expired' | 'cancelled', refund: number): Promise<void> {
  const r = (await t.one('UPDATE rentals SET status=$2 WHERE asset_type=\'property\' AND asset_id=$1 AND status=\'active\' RETURNING id', [propertyId, status]))!;
  if (refund > 0) await post(t, renter, refund, 'refund:lease', propertyId, `lease-refund:${r.id}`);
  const biz = await t.one('DELETE FROM businesses WHERE property_id=$1 RETURNING till', [propertyId]);
  if (biz?.till > 0) await post(t, renter, biz!.till, 'business_close', propertyId, `biz-close:${r.id}`);
  await t.exec('UPDATE inventory_items SET placed_property_id=NULL WHERE placed_property_id=$1', [propertyId]);
  const v = Number((await t.one('SELECT COALESCE(max(version),0) AS v FROM property_layouts WHERE property_id=$1', [propertyId]))!.v);
  if (v) await t.exec('INSERT INTO property_layouts(property_id,version,layout_json,updated_by) VALUES ($1,$2,\'[]\',$3)', [propertyId, v + 1, renter]);
  await t.exec('UPDATE properties SET status=\'available\', visitor_policy=\'private\' WHERE id=$1', [propertyId]);
  touch(t, renter, 'properties', 'inventory', 'business');
}
export async function cancelLease(t: Tx, userId: string, id: string) {
  const p = await lockProperty(t, id);
  if (p.renter_id !== userId) throw denied('You do not lease this property.', 'NOT_OWNER');
  const refund = Math.floor((Date.parse(p.lease_end) - Date.now()) / 86400000) * p.rent_per_day; // whole unused days, as disclosed
  await vacate(t, id, userId, 'cancelled', refund);
  return { refund };
}
export async function expireRentals(t: Tx): Promise<number> {
  const due = await t.rows('SELECT * FROM rentals WHERE status=\'active\' AND end_at<now() FOR UPDATE SKIP LOCKED LIMIT 50');
  for (const r of due) {
    if (r.asset_type === 'property') await vacate(t, r.asset_id, r.renter_id, 'expired', 0);
    else await finishVehicleRental(t, r, 'expired');
    t.after(() => bus.send(r.renter_id, { t: 'toast', kind: 'info', title: r.asset_type === 'property' ? 'Lease ended' : 'Rental ended', text: r.asset_type === 'property' ? 'Your furniture is back in your inventory.' : 'Your deposit has been returned in full.' }));
  }
  return due.length;
}
export async function setVisitors(t: Tx, userId: string, id: string, policy: string) {
  const p = await lockProperty(t, id);
  await requireHolder(userId, p, 'visitors');
  await t.exec('UPDATE properties SET visitor_policy=$2 WHERE id=$1', [id, policy]);
  touch(t, userId, 'properties');
  return { visitorPolicy: policy };
}
export async function build(t: Tx, userId: string, id: string, blueprintId: string, rot: number, key: string) {
  const p = await lockProperty(t, id);
  await requireHolder(userId, p, 'build');
  if (p.property_type !== 'land_plot') throw bad('NOT_A_PLOT', 'Blueprints can only be placed on land plots.');
  if (p.building) throw conflict('ALREADY_BUILT', 'This plot already has a building.');
  const bp = BLUEPRINTS.find((b) => b.id === blueprintId);
  if (!bp) throw missing('That blueprint');
  if (bp.use !== p.permitted_use) throw bad('WRONG_USE', `This plot is zoned ${p.permitted_use}.`);
  await requireLevel(t, userId, bp.minLevel, bp.name);
  const b = plotBuilding({ id, name: p.name, x: p.location.x, z: p.location.z, face: p.location.face as Facing }, blueprintId, rot)!;
  if (b.w > 16 || b.d > 16) throw bad('INVALID_PLACEMENT', 'That building does not fit the plot.');
  const balance = await post(t, userId, -bp.price, 'purchase:blueprint', blueprintId, `build:${key}`);
  await t.exec('UPDATE properties SET building=$2, shell=$3 WHERE id=$1', [id, JSON.stringify({ blueprint: blueprintId, rot }), bp.shell]);
  await record(t, userId, 'property.build', blueprintId);
  t.after(() => bus.broadcast({ t: 'refresh', what: ['properties'] }));
  return { receipt: { item: `${bp.name} on ${p.name}`, price: bp.price, balance, at: new Date().toISOString() } };
}

export interface LayoutItem { inv: string; x: number; z: number; r: number; y?: number }
/** Pure placement rules, shared by the API and its tests. Returns a problem or null. */
export function checkLayout(shell: HomeShell, items: (LayoutItem & { meta: FurnitureMeta; name: string })[]): string | null {
  const s = HOME_SHELLS[shell], EPS = 0.02;
  if (items.length > s.maxItems) return `This home holds up to ${s.maxItems} items.`;
  const boxes = items.map((i) => {
    const side = i.r % 2 === 1, w = side ? i.meta.d : i.meta.w, d = side ? i.meta.w : i.meta.d;
    return { ...i, minX: i.x - w / 2, maxX: i.x + w / 2, minZ: i.z - d / 2, maxZ: i.z + d / 2 };
  });
  for (const b of boxes) {
    if (b.minX < -s.w / 2 - EPS || b.maxX > s.w / 2 + EPS || b.minZ < -s.d / 2 - EPS || b.maxZ > s.d / 2 + EPS) return `${b.name} is outside the room.`;
    if (b.meta.layer === 'wall') {
      const near = Math.min(b.minX + s.w / 2, s.w / 2 - b.maxX, b.minZ + s.d / 2, s.d / 2 - b.maxZ);
      if (near > 0.12) return `${b.name} must hang on a wall.`;
    } else if (b.meta.layer === 'solid' && b.maxZ > s.d / 2 - 1.1 && b.minX < 0.7 && b.maxX > -0.7) return `${b.name} blocks the door.`;
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.meta.layer !== b.meta.layer) continue;
    if (a.minX < b.maxX - EPS && a.maxX > b.minX + EPS && a.minZ < b.maxZ - EPS && a.maxZ > b.minZ + EPS) return `${a.name} overlaps ${b.name}.`;
  }
  return null;
}
export async function getLayout(q: Q, id: string) {
  const r = await q.one('SELECT version,layout_json,updated_at FROM property_layouts WHERE property_id=$1 ORDER BY version DESC LIMIT 1', [id]);
  return { version: Number(r?.version ?? 0), items: (r?.layout_json ?? []) as (LayoutItem & { item: string })[] };
}
export async function saveLayout(t: Tx, userId: string, id: string, baseVersion: number, items: LayoutItem[]) {
  const p = await lockProperty(t, id);
  await requireHolder(userId, p, 'layout');
  await requireLevel(t, userId, 3, 'Decorating');
  if (!p.shell) throw bad('NO_BUILDING', 'Build something on this plot first.');
  const cur = await getLayout(t, id);
  if (cur.version !== baseVersion) throw conflict('LAYOUT_CONFLICT', 'This home was changed somewhere else. Reload the layout and try again.');
  const ids = items.map((i) => i.inv);
  if (new Set(ids).size !== ids.length) throw bad('INVALID_PLACEMENT', 'The same item was placed twice.');
  const inv = new Map((await t.rows('SELECT i.id,i.placed_property_id,c.id AS item,c.name,c.category,c.metadata FROM inventory_items i JOIN catalogue_items c ON c.id=i.catalogue_item_id WHERE i.user_id=$1 AND i.id=ANY($2::uuid[]) FOR UPDATE OF i', [userId, ids])).map((r) => [r.id, r]));
  const full = items.map((i) => {
    const r = inv.get(i.inv);
    if (!r || r.category !== 'home') throw bad('INVALID_PLACEMENT', 'One of these items is not yours to place.');
    if (r.placed_property_id && r.placed_property_id !== id) throw bad('INVALID_PLACEMENT', `${r.name} is already placed in another home.`);
    return { ...i, item: r.item as string, name: r.name as string, meta: r.metadata as FurnitureMeta };
  });
  const problem = checkLayout(p.shell, full);
  if (problem) throw bad('INVALID_PLACEMENT', problem);
  await t.exec('UPDATE inventory_items SET placed_property_id=NULL WHERE placed_property_id=$1', [id]);
  await t.exec('UPDATE inventory_items SET placed_property_id=$1 WHERE id=ANY($2::uuid[])', [id, ids]);
  const saved = full.map(({ inv: i, item, x, z, r, y }) => ({ inv: i, item, x, z, r, y }));
  await t.exec('INSERT INTO property_layouts(property_id,version,layout_json,updated_by) VALUES ($1,$2,$3,$4)', [id, cur.version + 1, JSON.stringify(saved), userId]);
  await t.exec('DELETE FROM property_layouts WHERE property_id=$1 AND version<=$2', [id, cur.version - 20]);
  if (items.length) await record(t, userId, 'layout.items', undefined, items.length, true);
  touch(t, userId, 'inventory');
  return { version: cur.version + 1 };
}
export async function areFriends(q: Q, a: string, b: string): Promise<boolean> {
  return !!(await q.one('SELECT 1 AS x FROM friendships WHERE status=\'accepted\' AND LEAST(requester_id,recipient_id)=LEAST($1::uuid,$2::uuid) AND GREATEST(requester_id,recipient_id)=GREATEST($1::uuid,$2::uuid)', [a, b]));
}
export async function isBlocked(q: Q, a: string, b: string): Promise<boolean> {
  return !!(await q.one('SELECT 1 AS x FROM blocks WHERE kind=\'block\' AND ((user_id=$1 AND target_id=$2) OR (user_id=$2 AND target_id=$1))', [a, b]));
}
export async function canEnter(q: Q, userId: string, p: Row): Promise<boolean> {
  const h = holder(p);
  if (!h || !p.shell) return false;
  if (h === userId) return true;
  if (await isBlocked(q, userId, h)) return false;
  if (p.business_open || p.visitor_policy === 'public') return true;
  if (p.visitor_policy === 'friends' && await areFriends(q, userId, h)) return true;
  return !!(await q.one('SELECT 1 AS x FROM invitations WHERE kind=\'home\' AND target=$1 AND from_id=$2 AND to_id=$3 AND status=\'accepted\' AND expires_at>now()', [p.id, h, userId]));
}

// ---------------------------------------------------------------- vehicles
export const VEHICLE_SELECT = `SELECT v.*, c.name, c.metadata AS meta, c.price, r.id AS rental_id, r.renter_id, r.end_at AS rental_end, r.deposit, r.fee, r.start_at
  FROM vehicles v JOIN catalogue_items c ON c.id=v.catalogue_vehicle_id LEFT JOIN rentals r ON r.asset_type='vehicle' AND r.asset_id=v.id::text AND r.status='active'`;
export const vehicleView = (v: Row, me: string) => ({ id: v.id, itemId: v.catalogue_vehicle_id, name: v.fleet_no ? `${v.name} (fleet ${v.fleet_no})` : v.name, meta: v.meta as VehicleMeta, custom: v.customisation, status: v.status, garage: v.garage_id, condition: v.condition, owned: v.owner_id === me, rentedByMe: v.renter_id === me, rentalEnds: v.renter_id === me ? v.rental_end : null, available: !v.renter_id });
export async function myVehicles(q: Q, me: string) { return (await q.rows(`${VEHICLE_SELECT} WHERE v.owner_id=$1 OR r.renter_id=$1 ORDER BY v.fleet_no NULLS FIRST, c.price`, [me])).map((v) => vehicleView(v, me)); }
export async function fleet(q: Q, me: string) { return (await q.rows(`${VEHICLE_SELECT} WHERE v.fleet_no IS NOT NULL ORDER BY c.price, v.fleet_no`)).map((v) => vehicleView(v, me)); }
export async function lockVehicle(t: Tx, id: string): Promise<Row> {
  if (!(await t.one('SELECT id FROM vehicles WHERE id=$1 FOR UPDATE', [id]))) throw missing('That vehicle');
  return (await t.one(`${VEHICLE_SELECT} WHERE v.id=$1`, [id]))!;
}
export const controls = (v: Row, me: string) => v.owner_id === me || v.renter_id === me;
export async function rentVehicle(t: Tx, userId: string, id: string, hours: number, key: string) {
  const v = await lockVehicle(t, id);
  if (!v.fleet_no) throw bad('NOT_RENTABLE', 'This vehicle is not part of the rental fleet.');
  if (v.renter_id) throw conflict('VEHICLE_UNAVAILABLE', `${v.name} is already rented.`);
  await requireLevel(t, userId, 2, 'Car rental');
  if (await t.one('SELECT 1 AS x FROM rentals WHERE asset_type=\'vehicle\' AND renter_id=$1 AND status=\'active\'', [userId])) throw conflict('ONE_RENTAL', 'Return your current rental first.');
  const m = v.meta as VehicleMeta, fee = m.rentPerHour * hours;
  await post(t, userId, -fee, 'rental:fee', id, `rent:${key}`);
  const balance = await post(t, userId, -m.deposit, 'rental:deposit', id, `rent-dep:${key}`);
  const ends = new Date(Date.now() + hours * 3600000).toISOString();
  await t.exec('INSERT INTO rentals(asset_type,asset_id,renter_id,end_at,fee,deposit) VALUES (\'vehicle\',$1,$2,$3,$4,$5)', [id, userId, ends, fee, m.deposit]);
  await t.exec('UPDATE vehicles SET status=\'stored\', customisation=\'{}\' WHERE id=$1', [id]);
  await record(t, userId, 'vehicle.rent', v.catalogue_vehicle_id);
  touch(t, userId, 'vehicles');
  return { receipt: { item: `${v.name}, ${hours} h rental`, price: fee + m.deposit, balance, at: new Date().toISOString() }, fee, deposit: m.deposit, ends };
}
/** Set by the realtime hub so storing a car also removes it from the street. */
export const street = { remove: (_vehicleId: string): void => {}, position: (_vehicleId: string): { x: number; z: number } | null => null };
export async function finishVehicleRental(t: Tx, r: Row, status: 'returned' | 'expired' | 'cancelled'): Promise<void> {
  await t.exec('UPDATE rentals SET status=$2 WHERE id=$1', [r.id, status]);
  if (r.deposit > 0) await post(t, r.renter_id, r.deposit, 'refund:deposit', r.asset_id, `deposit:${r.id}`);
  await t.exec('UPDATE vehicles SET status=\'stored\' WHERE id=$1', [r.asset_id]);
  touch(t, r.renter_id, 'vehicles');
  t.after(() => street.remove(r.asset_id));
}
export async function returnVehicle(t: Tx, userId: string, id: string) {
  const v = await lockVehicle(t, id);
  if (v.renter_id !== userId) throw denied('You are not renting this vehicle.', 'NOT_OWNER');
  const pos = street.position(id);
  if (v.status === 'out' && pos && !PARKING.some((p) => Math.hypot(p.x - pos.x, p.z - pos.z) < 34)) throw bad('NOT_AT_RETURN_POINT', 'Park at any marked parking area, then return it.');
  const unused = v.status === 'stored' && Date.now() - Date.parse(v.start_at) < 300000 && !v.customisation.driven;
  await finishVehicleRental(t, { id: v.rental_id, renter_id: userId, deposit: v.deposit, asset_id: id }, unused ? 'cancelled' : 'returned');
  if (unused) await post(t, userId, v.fee, 'refund:rental', id, `rent-refund:${v.rental_id}`);
  return { depositReturned: v.deposit, feeRefunded: unused ? v.fee : 0 };
}
export async function customise(t: Tx, userId: string, id: string, kind: string, itemId: string | null) {
  const v = await lockVehicle(t, id);
  if (v.owner_id !== userId) throw denied('Only the owner can customise this vehicle.', 'NOT_OWNER');
  const custom = { ...v.customisation };
  if (itemId === null) delete custom[kind];
  else {
    const it = await t.one('SELECT c.metadata FROM inventory_items i JOIN catalogue_items c ON c.id=i.catalogue_item_id WHERE i.user_id=$1 AND c.id=$2 AND c.category=\'vehicle_cosmetic\'', [userId, itemId]);
    if (!it) throw missing('That upgrade');
    if (it.metadata.kind !== kind) throw bad('INCOMPATIBLE_SLOT', 'That upgrade does not fit there.');
    custom[kind] = it.metadata.value;
  }
  await t.exec('UPDATE vehicles SET customisation=$2 WHERE id=$1', [id, JSON.stringify(custom)]);
  touch(t, userId, 'vehicles');
  return { custom };
}

// ---------------------------------------------------------------- business
const TEMPLATE = new Map(BUSINESS_TEMPLATES.map((b) => [b.id as string, b]));
const priceOf = (b: Row) => Math.round((TEMPLATE.get(b.template)!.basePrice * b.price_pct) / 100);
/** Simulated customers since the last settlement. Limited by stock, hours, and a cap on time away. */
async function settle(t: Tx, b: Row): Promise<Row> {
  const tpl = TEMPLATE.get(b.template)!, now = Date.now();
  const from = Math.max(Date.parse(b.settled_at), now - ECONOMY.businessOfflineHours * 3600000);
  let open = 0;
  for (let s = from; s < now; s += 300000) { const h = new Date(s).getUTCHours(); if (b.is_open && h >= b.open_hour && h < b.close_hour) open += Math.min(300000, now - s); }
  const hours = open / 3600000;
  const demand = Math.floor(tpl.demandPerHour * hours * (0.6 + 0.2 * b.staff) * (0.5 + b.reputation / 100) * (1 - (b.price_pct - 100) / 80));
  if (demand < 1 && b.is_open && hours > 0) return b;
  const sold = Math.min(b.stock, demand), gross = sold * priceOf(b), wages = Math.min(gross, Math.round(b.staff * 6 * hours));
  const rep = sold < demand ? -1 : sold > 5 ? 1 : 0;
  const r = (await t.one(`UPDATE businesses SET stock=stock-$2, sold=sold+$2, visitors=visitors+$3, revenue=revenue+$4, expenses=expenses+$5, till=till+$4-$5, reputation=GREATEST(10,LEAST(100,reputation+$6)), settled_at=$7 WHERE id=$1 RETURNING *`,
    [b.id, sold, demand, gross, wages, rep, new Date(now).toISOString()]))!;
  if (sold) await record(t, b.owner_id, 'business.sale', b.template, sold);
  return r;
}
const bizView = (b: Row, propertyName?: string) => ({ id: b.id, propertyId: b.property_id, propertyName, template: b.template, name: b.name, color: b.color, isOpen: b.is_open, openHour: b.open_hour, closeHour: b.close_hour, pricePct: b.price_pct, price: priceOf(b), unitCost: TEMPLATE.get(b.template)!.unitCost, staff: b.staff, stock: b.stock, reputation: b.reputation, till: b.till, revenue: b.revenue, expenses: b.expenses, sold: b.sold, visitors: b.visitors });
async function myBiz(t: Tx, userId: string): Promise<Row> {
  const b = await t.one('SELECT * FROM businesses WHERE owner_id=$1 FOR UPDATE', [userId]);
  if (!b) throw missing('Your business');
  return settle(t, b);
}
export async function businessDashboard(t: Tx, userId: string) {
  const b = await t.one('SELECT 1 AS x FROM businesses WHERE owner_id=$1', [userId]);
  if (!b) return { business: null };
  const s = await myBiz(t, userId);
  return { business: bizView(s, (await property(t, s.property_id)).name) };
}
export async function openBusiness(t: Tx, userId: string, x: { propertyId: string; template: string; name: string; color: string }, key: string) {
  await requireLevel(t, userId, 5, 'Running a business');
  const tpl = TEMPLATE.get(x.template);
  if (!tpl) throw missing('That business type');
  const p = await lockProperty(t, x.propertyId);
  await requireHolder(userId, p, 'business');
  if (p.permitted_use !== 'commercial' || !p.shell) throw bad('WRONG_USE', 'Businesses need a commercial unit.');
  if (await t.one('SELECT 1 AS x FROM businesses WHERE owner_id=$1 OR property_id=$2', [userId, x.propertyId])) throw conflict('BUSINESS_EXISTS', 'You already run a business.');
  await post(t, userId, -tpl.setup, 'business:setup', x.propertyId, `biz:${key}`);
  const b = (await t.one('INSERT INTO businesses(owner_id,property_id,template,name,color,stock,expenses) VALUES ($1,$2,$3,$4,$5,20,$6) RETURNING *', [userId, x.propertyId, x.template, x.name, x.color, tpl.setup]))!;
  await record(t, userId, 'business.open', x.template);
  t.after(() => bus.broadcast({ t: 'refresh', what: ['properties'] }));
  return { business: bizView(b, p.name) };
}
export async function restock(t: Tx, userId: string, units: number, key: string) {
  const b = await myBiz(t, userId);
  if (b.stock + units > 200) throw bad('STOCK_LIMIT', `There is room for ${200 - b.stock} more units.`);
  const cost = units * TEMPLATE.get(b.template)!.unitCost;
  await post(t, userId, -cost, 'business:stock', b.id, `stock:${key}`);
  return { business: bizView((await t.one('UPDATE businesses SET stock=stock+$2, expenses=expenses+$3 WHERE id=$1 RETURNING *', [b.id, units, cost]))!) };
}
export async function updateBusiness(t: Tx, userId: string, x: { isOpen: boolean; openHour: number; closeHour: number; pricePct: number; staff: number; color: string }) {
  if (x.closeHour <= x.openHour) throw bad('INVALID_HOURS', 'Closing time must be after opening time.');
  const b = await myBiz(t, userId);
  t.after(() => bus.broadcast({ t: 'refresh', what: ['properties'] }));
  return { business: bizView((await t.one('UPDATE businesses SET is_open=$2,open_hour=$3,close_hour=$4,price_pct=$5,staff=$6,color=$7,settled_at=now() WHERE id=$1 RETURNING *', [b.id, x.isOpen, x.openHour, x.closeHour, x.pricePct, x.staff, x.color]))!) };
}
export async function collectTill(t: Tx, userId: string, key: string) {
  const b = await myBiz(t, userId);
  const today = Number((await t.one('SELECT COALESCE(sum(amount_delta),0) AS n FROM ledger_entries WHERE user_id=$1 AND reason=\'business_income\' AND created_at>=$2', [userId, `${dayKey()}T00:00:00Z`]))!.n);
  const want = Math.min(b.till, ECONOMY.businessDailyCap - today);
  if (want <= 0) throw bad(b.till ? 'DAILY_CAP' : 'NOTHING_TO_COLLECT', b.till ? 'You have collected the most business income possible today. The rest stays in the till.' : 'The till is empty.');
  const paid = await reward(t, userId, { vc: want }, 'business_income', b.id, `till:${key}`);
  if (!paid) throw bad('DAILY_CAP', 'You have reached today\'s earning cap. The till keeps its balance.');
  return { collected: paid, business: bizView((await t.one('UPDATE businesses SET till=till-$2 WHERE id=$1 RETURNING *', [b.id, paid]))!) };
}
export async function buyFromBusiness(t: Tx, userId: string, propertyId: string, key: string) {
  let b = await t.one('SELECT * FROM businesses WHERE property_id=$1 FOR UPDATE', [propertyId]);
  if (!b) throw missing('That business');
  if (b.owner_id === userId) throw bad('OWN_BUSINESS', 'You cannot buy from yourself.');
  b = await settle(t, b);
  const h = new Date().getUTCHours();
  if (!b.is_open || h < b.open_hour || h >= b.close_hour) throw conflict('SHOP_CLOSED', `${b.name} is closed right now.`);
  if (b.stock < 1) throw conflict('OUT_OF_STOCK', `${b.name} has sold out.`);
  const n = Number((await t.one('SELECT count(*) AS n FROM ledger_entries WHERE user_id=$1 AND reason=\'business_purchase\' AND reference_id=$2 AND created_at>=$3', [userId, b.id, `${dayKey()}T00:00:00Z`]))!.n);
  if (n >= ECONOMY.playerPurchasesPerBusinessPerDay) throw bad('DAILY_LIMIT', 'You have bought as much as one shop sells a person per day.');
  const price = priceOf(b), tpl = TEMPLATE.get(b.template)!;
  const balance = await post(t, userId, -price, 'business_purchase', b.id, `shop:${key}`);
  await t.exec('INSERT INTO inventory_items(user_id,catalogue_item_id) VALUES ($1,$2)', [userId, tpl.product]);
  const share = Math.floor((price * (100 - ECONOMY.businessFeePct)) / 100);
  await t.exec('UPDATE businesses SET stock=stock-1, sold=sold+1, visitors=visitors+1, revenue=revenue+$2, till=till+$2 WHERE id=$1', [b.id, share]);
  await record(t, b.owner_id, 'business.sale', b.template);
  touch(t, userId, 'inventory'); touch(t, b.owner_id, 'business');
  return { receipt: { item: `${tpl.name} item from ${b.name}`, price, balance, at: new Date().toISOString() } };
}

// ---------------------------------------------------------------- community projects
export async function projects(q: Q, userId: string) {
  const rows = new Map((await q.rows('SELECT * FROM community_projects')).map((r) => [r.id, r]));
  const mine = new Map((await q.rows('SELECT reference_id, -sum(amount_delta) AS n FROM ledger_entries WHERE user_id=$1 AND reason=\'project\' GROUP BY reference_id', [userId])).map((r) => [r.reference_id, Number(r.n)]));
  return PROJECTS.map((p) => ({ ...p, raised: Number(rows.get(p.id)?.raised ?? 0), completedAt: rows.get(p.id)?.completed_at ?? null, mine: mine.get(p.id) ?? 0 }));
}
export async function contribute(t: Tx, userId: string, id: string, amount: number, key: string) {
  const def = PROJECTS.find((p) => p.id === id);
  const row = def && await t.one('SELECT * FROM community_projects WHERE id=$1 FOR UPDATE', [id]);
  if (!def || !row) throw missing('That project');
  await requireLevel(t, userId, 6, 'Community projects');
  if (row.completed_at) throw conflict('PROJECT_COMPLETE', `${def.name} is fully funded. Thank you!`);
  const give = Math.min(amount, def.goal - Number(row.raised));
  const balance = await post(t, userId, -give, 'project', id, `project:${key}`);
  const done = Number(row.raised) + give >= def.goal;
  await t.exec('UPDATE community_projects SET raised=raised+$2, completed_at=CASE WHEN $3 THEN now() END WHERE id=$1', [id, give, done]);
  await t.exec('UPDATE player_profiles SET reputation=reputation+$2 WHERE user_id=$1', [userId, Math.min(5, Math.floor(give / 100))]);
  await record(t, userId, 'project.contribute', id);
  if (done) t.after(() => bus.broadcast({ t: 'toast', kind: 'good', title: `${def.name} is fully funded!`, text: 'Look up: the garden has opened above Beacon Plaza.' }));
  return { receipt: { item: def.name, price: give, balance, at: new Date().toISOString() } };
}
