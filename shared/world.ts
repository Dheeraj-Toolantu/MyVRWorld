/**
 * Single source of truth for the city. The client renders from it; the server validates
 * positions, proximity and routes against it. Units are metres: +x east, +z south, y up.
 */
export type Vec2 = [number, number];
export type DistrictId = 'residential' | 'cbd' | 'shopping' | 'auto' | 'entertainment' | 'adventure' | 'waterfront' | 'plaza';
/** Direction a building's door faces. */
export type Facing = 'n' | 's' | 'e' | 'w';

export const BOUNDS = { minX: -168, maxX: 264, minZ: -128, maxZ: 140 };

export interface District { id: DistrictId; name: string; color: string; icon: string; min: Vec2; max: Vec2 }
export const DISTRICTS: District[] = [
  { id: 'plaza', name: 'Beacon Plaza', color: '#f2c14e', icon: '★', min: [-45, -30], max: [45, 30] },
  { id: 'residential', name: 'Residential Quarter', color: '#7cc47f', icon: '⌂', min: [-168, -128], max: [-45, 100] },
  { id: 'cbd', name: 'Central Business District', color: '#7aa7e0', icon: '▦', min: [-45, -128], max: [45, -30] },
  { id: 'auto', name: 'Auto Mile', color: '#e07a5f', icon: '⛭', min: [45, -128], max: [140, -30] },
  { id: 'shopping', name: 'Shopping Boulevard', color: '#d98cc0', icon: '◈', min: [45, -30], max: [140, 30] },
  { id: 'entertainment', name: 'Entertainment Quarter', color: '#a98ce0', icon: '♪', min: [45, 30], max: [140, 100] },
  { id: 'adventure', name: 'Adventure Zone', color: '#f09a3e', icon: '⚑', min: [140, -128], max: [264, 100] },
  { id: 'waterfront', name: 'Waterfront & Greenleaf Park', color: '#5bb8c4', icon: '≈', min: [-168, 30], max: [264, 140] },
];
export function districtAt(x: number, z: number): District | undefined {
  return DISTRICTS.find((d) => x >= d.min[0] && x <= d.max[0] && z >= d.min[1] && z <= d.max[1]);
}

// ---------------------------------------------------------------- roads
export const ROAD_W = 10;
export const WALK_W = 4;
export const ROAD_X = [-130, -45, 45, 130];
export const ROAD_Z = [-95, -30, 30, 95];
export const STREETS: { name: string; a: Vec2; b: Vec2 }[] = [
  { name: 'Harbour Ring West', a: [-130, -95], b: [-130, 95] },
  { name: 'Maple Street', a: [-45, -95], b: [-45, 95] },
  { name: 'Lumen Street', a: [45, -95], b: [45, 95] },
  { name: 'Harbour Ring East', a: [130, -95], b: [130, 95] },
  { name: 'Northgate Road', a: [-130, -95], b: [130, -95] },
  { name: 'Exchange Avenue', a: [-130, -30], b: [130, -30] },
  { name: 'Solstice Avenue', a: [-130, 30], b: [130, 30] },
  { name: 'Promenade Drive', a: [-130, 95], b: [130, 95] },
  { name: 'Adventure Way', a: [130, 30], b: [158, 30] },
];

export interface RoadNode { id: number; x: number; z: number; links: number[] }
export const ROAD_NODES: RoadNode[] = [];
for (const z of ROAD_Z) for (const x of ROAD_X) ROAD_NODES.push({ id: ROAD_NODES.length, x, z, links: [] });
ROAD_NODES.push({ id: 16, x: 158, z: 30, links: [] });
for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
  const i = r * 4 + c;
  if (c < 3) { ROAD_NODES[i].links.push(i + 1); ROAD_NODES[i + 1].links.push(i); }
  if (r < 3) { ROAD_NODES[i].links.push(i + 4); ROAD_NODES[i + 4].links.push(i); }
}
ROAD_NODES[11].links.push(16); ROAD_NODES[16].links.push(11);

const dist = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);

/** Closest point on the road network, with the edge it lies on. */
export function snapToRoad(x: number, z: number): { x: number; z: number; a: number; b: number } {
  let best = { x: 0, z: 0, a: 0, b: 1 };
  let bd = Infinity;
  for (const n of ROAD_NODES) for (const l of n.links) if (l > n.id) {
    const m = ROAD_NODES[l];
    const dx = m.x - n.x, dz = m.z - n.z;
    const t = Math.max(0, Math.min(1, ((x - n.x) * dx + (z - n.z) * dz) / (dx * dx + dz * dz)));
    const px = n.x + dx * t, pz = n.z + dz * t, d = dist(x, z, px, pz);
    if (d < bd) { bd = d; best = { x: px, z: pz, a: n.id, b: l }; }
  }
  return best;
}
/** Shortest road route between two world points (Dijkstra over a 17-node graph). */
export function findRoute(from: Vec2, to: Vec2): Vec2[] {
  const s = snapToRoad(...from), e = snapToRoad(...to);
  if (s.a === e.a && s.b === e.b) return [[s.x, s.z], [e.x, e.z]];
  const cost = new Array<number>(ROAD_NODES.length).fill(Infinity);
  const prev = new Array<number>(ROAD_NODES.length).fill(-1);
  const open = new Set<number>();
  for (const i of [s.a, s.b]) { cost[i] = dist(s.x, s.z, ROAD_NODES[i].x, ROAD_NODES[i].z); open.add(i); }
  while (open.size) {
    const u = [...open].reduce((p, q) => (cost[q] < cost[p] ? q : p));
    open.delete(u);
    for (const v of ROAD_NODES[u].links) {
      const c = cost[u] + dist(ROAD_NODES[u].x, ROAD_NODES[u].z, ROAD_NODES[v].x, ROAD_NODES[v].z);
      if (c < cost[v]) { cost[v] = c; prev[v] = u; open.add(v); }
    }
  }
  const tail = (i: number) => cost[i] + dist(e.x, e.z, ROAD_NODES[i].x, ROAD_NODES[i].z);
  const path: Vec2[] = [[e.x, e.z]];
  for (let n = tail(e.a) <= tail(e.b) ? e.a : e.b; n >= 0; n = prev[n]) path.unshift([ROAD_NODES[n].x, ROAD_NODES[n].z]);
  path.unshift([s.x, s.z]);
  return path;
}
export function pathLength(p: Vec2[]): number {
  let l = 0;
  for (let i = 1; i < p.length; i++) l += dist(...p[i - 1], ...p[i]);
  return l;
}
/** Position and heading `d` metres along a polyline, offset to the right-hand lane. */
export function alongPath(p: Vec2[], d: number, lane = 2.4): { x: number; z: number; yaw: number } {
  let rest = Math.max(0, d);
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1], [bx, bz] = p[i];
    const l = dist(ax, az, bx, bz);
    if (l < 1e-6) continue;
    if (rest <= l || i === p.length - 1) {
      const t = Math.min(1, rest / l), dx = (bx - ax) / l, dz = (bz - az) / l;
      return { x: ax + (bx - ax) * t - dz * lane, z: az + (bz - az) * t + dx * lane, yaw: Math.atan2(-dx, -dz) };
    }
    rest -= l;
  }
  return { x: p[0][0], z: p[0][1], yaw: 0 };
}
/** Traffic lights: north-south is green for the first half of a 24 s cycle. */
export function signalState(t: number, axis: 'ns' | 'ew'): 'green' | 'amber' | 'red' {
  let p = (t / 1000) % 24;
  if (axis === 'ew') p = (p + 12) % 24;
  return p < 9.5 ? 'green' : p < 11.5 ? 'amber' : 'red';
}

// ---------------------------------------------------------------- buildings
export type BuildingStyle = 'glass' | 'brick' | 'plaster' | 'concrete' | 'villa' | 'showroom' | 'civic' | 'shop' | 'arena';
export interface Building {
  id: string; name: string; district: DistrictId; style: BuildingStyle;
  x: number; z: number; /** size along x */ w: number; /** size along z */ d: number; h: number;
  face: Facing; interior?: string; color?: string; sign?: string;
}
const b = (id: string, name: string, district: DistrictId, style: BuildingStyle, x: number, z: number, w: number, d: number, h: number, face: Facing, extra: Partial<Building> = {}): Building =>
  ({ id, name, district, style, x, z, w, d, h, face, ...extra });

export const BUILDINGS: Building[] = [
  // Auto Mile
  b('showroom', 'Velora Motors', 'auto', 'showroom', 74, -62, 32, 22, 8, 's', { interior: 'showroom', color: '#e9edf0', sign: '#d4553a' }),
  b('garage', 'Torque Works Service Centre', 'auto', 'shop', 106, -62, 24, 20, 7, 's', { interior: 'garage', color: '#c9ced2', sign: '#e0902f' }),
  // Shopping Boulevard
  b('mall', 'Lumen Mall', 'shopping', 'showroom', 76, -5, 32, 27, 13, 'w', { interior: 'mall', color: '#efe8dc', sign: '#b5478f' }),
  b('nestwell', 'Nestwell Home', 'shopping', 'shop', 109, -10, 22, 19, 9, 'e', { interior: 'nestwell', color: '#d9c7a8', sign: '#40725a' }),
  b('stride', 'Stride & Sole Offices', 'shopping', 'brick', 109, 12, 22, 15, 14, 's'),
  b('unit-1', 'Market Row 1', 'shopping', 'shop', 65, 15.5, 9, 9, 5, 's', { color: '#e7d7c3', sign: '#3f6f8f' }),
  b('unit-2', 'Market Row 2', 'shopping', 'shop', 76, 15.5, 9, 9, 5, 's', { color: '#d5dfd2', sign: '#8f5a3f' }),
  b('unit-3', 'Market Row 3', 'shopping', 'shop', 87, 15.5, 9, 9, 5, 's', { color: '#dcd3e4', sign: '#5a4f8f' }),
  // Entertainment Quarter
  b('arena', 'Orbit Arena', 'entertainment', 'arena', 72, 62, 28, 26, 14, 'n', { interior: 'arena', color: '#4b4a63', sign: '#8f6bea' }),
  b('cafe', 'Cafe Solstice', 'entertainment', 'shop', 106, 50, 20, 14, 6, 'n', { interior: 'cafe', color: '#c98f66', sign: '#7a3f20' }),
  b('cinema', 'Halcyon Cinema', 'entertainment', 'brick', 106, 75, 26, 18, 13, 's', { color: '#8d4a3f', sign: '#f2c14e' }),
  b('nova', 'Club Nova', 'entertainment', 'concrete', 72, 82, 28, 8, 9, 's', { color: '#3a3f55', sign: '#52d0e0' }),
  // Central Business District
  b('cityhall', 'City Hall', 'cbd', 'civic', 0, -64, 28, 20, 13, 's', { interior: 'cityhall', color: '#ece6d8', sign: '#4a5d7a' }),
  b('meridian', 'Meridian Tower', 'cbd', 'glass', -25, -74, 17, 18, 62, 'n'),
  b('axis', 'Axis One', 'cbd', 'glass', 25, -74, 17, 18, 78, 'n'),
  b('ledger', 'Ledger House', 'cbd', 'brick', -26, -48, 16, 14, 24, 's', { sign: '#4a5d7a' }),
  b('exchange', 'Harbor Exchange', 'cbd', 'concrete', 26, -48, 16, 14, 30, 's'),
  // Residential Quarter
  b('maple', 'Maple Court Apartments', 'residential', 'brick', -67, 0, 18, 30, 22, 'e', { sign: '#3f7a4a' }),
  b('willow', 'Willow Heights', 'residential', 'plaster', -101, -9, 26, 18, 28, 'n', { sign: '#3f6f8f' }),
  b('fern', 'Fern Villa', 'residential', 'villa', -102, 12, 16, 11, 6.4, 's', { color: '#e8dfcf' }),
  b('aster', 'Aster Villa', 'residential', 'villa', -110, -50, 15, 12, 6.4, 's', { color: '#dfe5e6' }),
  b('birch', 'Birch Villa', 'residential', 'villa', -88, -50, 15, 12, 6.4, 's', { color: '#eadccb' }),
  b('cedar', 'Cedar Villa', 'residential', 'villa', -66, -50, 15, 12, 6.4, 's', { color: '#d8dccd' }),
  b('juniper', 'Juniper Block', 'residential', 'brick', -108, -77, 20, 15, 18, 'n'),
  b('hazel', 'Hazel House', 'residential', 'plaster', -86, -77, 18, 15, 21, 'n'),
  b('rowan', 'Rowan Court', 'residential', 'brick', -65, -77, 18, 15, 16, 'n'),
  // Northern skyline, across Northgate Road
  b('north-1', 'Northgate Lofts', 'residential', 'brick', -100, -114, 30, 16, 26, 's'),
  b('north-2', 'Copperfield Flats', 'residential', 'plaster', -67, -114, 24, 16, 20, 's'),
  b('north-3', 'Summit Plaza', 'cbd', 'glass', -18, -114, 24, 18, 54, 's'),
  b('north-4', 'Keystone Offices', 'cbd', 'concrete', 18, -114, 24, 16, 36, 's'),
  b('north-5', 'Foundry Studios', 'auto', 'brick', 66, -114, 28, 16, 17, 's'),
  b('north-6', 'Pinnacle Works', 'auto', 'concrete', 102, -114, 30, 16, 22, 's'),
  b('west-1', 'Westbrook Terrace', 'residential', 'plaster', -152, -62, 16, 40, 19, 'e'),
  b('west-2', 'Orchard Terrace', 'residential', 'brick', -152, 0, 16, 44, 16, 'e'),
  b('west-3', 'Heron Terrace', 'residential', 'plaster', -152, 62, 16, 40, 18, 'e'),
];
export const BUILDING = new Map(BUILDINGS.map((x) => [x.id, x]));
export function faceDir(f: Facing): Vec2 { return f === 'n' ? [0, -1] : f === 's' ? [0, 1] : f === 'e' ? [1, 0] : [-1, 0]; }
export function doorOf(q: { x: number; z: number; w: number; d: number; face: Facing }, out = 1.6): { x: number; z: number; yaw: number } {
  const [dx, dz] = faceDir(q.face);
  return { x: q.x + dx * (q.w / 2 + out), z: q.z + dz * (q.d / 2 + out), yaw: Math.atan2(-dx, -dz) };
}

// ---------------------------------------------------------------- properties
export type HomeShell = 'studio' | 'premium' | 'villa' | 'cottage' | 'modern' | 'shop' | 'tower';
export const HOME_SHELLS: Record<HomeShell, { w: number; d: number; h: number; maxItems: number; label: string }> = {
  studio: { w: 8, d: 7, h: 2.8, maxItems: 20, label: 'Studio, one room' },
  premium: { w: 13, d: 10, h: 3, maxItems: 40, label: 'Large open-plan apartment' },
  villa: { w: 16, d: 12, h: 3.4, maxItems: 60, label: 'Villa with garden outlook' },
  cottage: { w: 11, d: 9, h: 2.9, maxItems: 34, label: 'Cottage' },
  modern: { w: 15, d: 12, h: 3.4, maxItems: 56, label: 'Modern house' },
  shop: { w: 9, d: 8, h: 3.4, maxItems: 24, label: 'Commercial unit' },
  tower: { w: 18, d: 14, h: 4, maxItems: 80, label: 'Landmark residence' },
};
export type PropertyType = 'starter_apartment' | 'premium_apartment' | 'villa' | 'land_plot' | 'commercial_unit';
export interface PropertySeed {
  id: string; plotId: string; type: PropertyType; name: string; building?: string; x: number; z: number; face: Facing;
  price: number; rentPerDay: number; minLevel: number; shell?: HomeShell; use: 'residential' | 'commercial'; size: number; district: DistrictId;
}
const home = (id: string, plotId: string, type: PropertyType, name: string, bid: string, price: number, rent: number, minLevel: number, shell: HomeShell, use: 'residential' | 'commercial' = 'residential'): PropertySeed => {
  const q = BUILDING.get(bid)!;
  const s = HOME_SHELLS[shell];
  return { id, plotId, type, name, building: bid, x: q.x, z: q.z, face: q.face, price, rentPerDay: rent, minLevel, shell, use, size: s.w * s.d, district: q.district };
};
const plot = (id: string, name: string, x: number, z: number, face: Facing, price: number, use: 'residential' | 'commercial', minLevel = 3): PropertySeed =>
  ({ id, plotId: id, type: 'land_plot', name, x, z, face, price, rentPerDay: 0, minLevel, use, size: 256, district: 'residential' });
export const PLOT_SIZE = 16;
export const PROPERTY_SEEDS: PropertySeed[] = [
  home('willow-4a', 'willow:4a', 'premium_apartment', 'Willow Heights 4A', 'willow', 2600, 160, 3, 'premium'),
  home('willow-7b', 'willow:7b', 'premium_apartment', 'Willow Heights 7B', 'willow', 3000, 180, 3, 'premium'),
  home('willow-9c', 'willow:9c', 'premium_apartment', 'Willow Heights 9C', 'willow', 3400, 200, 3, 'premium'),
  home('hazel-2', 'hazel:2', 'premium_apartment', 'Hazel House 2', 'hazel', 2400, 150, 3, 'premium'),
  home('rowan-1', 'rowan:1', 'starter_apartment', 'Rowan Court 1', 'rowan', 1200, 70, 3, 'studio'),
  home('rowan-3', 'rowan:3', 'starter_apartment', 'Rowan Court 3', 'rowan', 1300, 75, 3, 'studio'),
  home('fern', 'fern', 'villa', 'Fern Villa', 'fern', 7800, 420, 4, 'villa'),
  home('aster', 'aster', 'villa', 'Aster Villa', 'aster', 8600, 460, 4, 'villa'),
  home('birch', 'birch', 'villa', 'Birch Villa', 'birch', 8200, 440, 4, 'villa'),
  home('cedar', 'cedar', 'villa', 'Cedar Villa (luxury)', 'cedar', 14500, 760, 6, 'villa'),
  plot('plot-1', 'Southfield Plot 1', -110, 50, 'n', 1800, 'residential'),
  plot('plot-2', 'Southfield Plot 2', -90, 50, 'n', 1800, 'residential'),
  plot('plot-3', 'Southfield Plot 3', -69, 50, 'n', 2000, 'residential'),
  plot('plot-4', 'Southfield Plot 4', -110, 76, 's', 1700, 'residential'),
  plot('plot-5', 'Southfield Plot 5', -90, 76, 's', 1700, 'residential'),
  plot('plot-6', 'Southfield Corner (commercial)', -69, 76, 's', 2600, 'commercial', 5),
  home('unit-1', 'unit-1', 'commercial_unit', 'Market Row 1', 'unit-1', 4200, 220, 5, 'shop', 'commercial'),
  home('unit-2', 'unit-2', 'commercial_unit', 'Market Row 2', 'unit-2', 4200, 220, 5, 'shop', 'commercial'),
  home('unit-3', 'unit-3', 'commercial_unit', 'Market Row 3', 'unit-3', 4400, 230, 5, 'shop', 'commercial'),
];
export interface Blueprint { id: string; name: string; shell: HomeShell; w: number; d: number; h: number; price: number; minLevel: number; use: 'residential' | 'commercial' }
export const BLUEPRINTS: Blueprint[] = [
  { id: 'bp-cottage', name: 'Garden Cottage', shell: 'cottage', w: 10, d: 9, h: 5.2, price: 1400, minLevel: 3, use: 'residential' },
  { id: 'bp-modern', name: 'Modern House', shell: 'modern', w: 14, d: 11, h: 6.6, price: 3600, minLevel: 4, use: 'residential' },
  { id: 'bp-kiosk', name: 'Corner Shop', shell: 'shop', w: 10, d: 9, h: 5, price: 2400, minLevel: 5, use: 'commercial' },
  { id: 'bp-landmark', name: 'Landmark Residence', shell: 'tower', w: 14, d: 13, h: 20, price: 12000, minLevel: 7, use: 'residential' },
];
/** Resolve a placed blueprint to a building footprint. Rotation is in quarter turns from the plot's own facing. */
export function plotBuilding(p: { id: string; name: string; x: number; z: number; face: Facing }, blueprintId: string, rot: number): Building | null {
  const bp = BLUEPRINTS.find((q) => q.id === blueprintId);
  if (!bp) return null;
  const order: Facing[] = ['n', 'e', 's', 'w'];
  const face = order[(order.indexOf(p.face) + rot) % 4];
  const side = face === 'e' || face === 'w';
  return { id: `plot:${p.id}`, name: p.name, district: 'residential', style: bp.h > 12 ? 'glass' : bp.use === 'commercial' ? 'shop' : 'villa', x: p.x, z: p.z, w: side ? bp.d : bp.w, d: side ? bp.w : bp.d, h: bp.h, face, color: '#e6dccb' };
}

// ---------------------------------------------------------------- landmarks & points of interest
export interface Landmark { id: string; name: string; district: DistrictId; x: number; z: number; r: number; blurb: string }
export const LANDMARKS: Landmark[] = [
  { id: 'beacon', name: 'The Beacon', district: 'plaza', x: 0, z: 0, r: 13, blurb: 'The light sculpture at the heart of the city.' },
  { id: 'cityhall', name: 'City Hall', district: 'cbd', x: 0, z: -50, r: 9, blurb: 'Guidance on property, business and staying safe.' },
  { id: 'lumen', name: 'Lumen Mall', district: 'shopping', x: 57, z: -5, r: 9, blurb: 'Fashion, footwear and accessories.' },
  { id: 'velora', name: 'Velora Motors', district: 'auto', x: 74, z: -47, r: 10, blurb: 'The showroom for every kind of driver.' },
  { id: 'orbit', name: 'Orbit Arena', district: 'entertainment', x: 72, z: 45, r: 9, blurb: 'Mini-games, shows and parties.' },
  { id: 'pond', name: 'Greenleaf Pond', district: 'waterfront', x: -8, z: 64, r: 16, blurb: 'The quiet side of town.' },
  { id: 'pier', name: 'Sunset Pier', district: 'waterfront', x: 0, z: 122, r: 14, blurb: 'The best light for photographs.' },
  { id: 'circuit', name: 'Ridgeline Circuit', district: 'adventure', x: 166, z: 22, r: 14, blurb: 'Races and driving school.' },
  { id: 'parkour', name: 'Skyline Parkour', district: 'adventure', x: 166, z: 62, r: 9, blurb: 'Jump, climb, and beat the clock.' },
];
export const PLAZA_EVENT = { x: 0, z: 17, r: 16 };
export const SAFE_SPAWN = { zone: 'city', x: -50.5, z: 0, yaw: -Math.PI / 2 };
export const HOOP = { x: 24, z: 74, h: 3.05, r: 0.24, throwZ: 68.5 };

/** Where a player can collect and store their own or rented cars. */
export const PARKING: { id: string; name: string; x: number; z: number; spots: { x: number; z: number; yaw: number }[] }[] = [
  { id: 'auto-mile', name: 'Auto Mile Parking', x: 88, z: -44, spots: Array.from({ length: 10 }, (_, i) => ({ x: 62 + i * 5.6, z: -44.2, yaw: Math.PI })) },
  { id: 'maple-bays', name: 'Maple Court Bays', x: -66, z: 20, spots: [0, 1, 2, 3].map((i) => ({ x: -78 + i * 5, z: 19.6, yaw: Math.PI })) },
  { id: 'adventure-lot', name: 'Adventure Zone Lot', x: 152, z: 41, spots: [0, 1, 2, 3].map((i) => ({ x: 146 + i * 5, z: 41, yaw: 0 })) },
];
export const BENCHES: { x: number; z: number; yaw: number }[] = [
  ...[-1, 1].flatMap((s) => [-1, 1].map((t) => ({ x: s * 11, z: t * 9, yaw: Math.atan2(-s, -t) + Math.PI }))),
  { x: -24, z: 48, yaw: 0 }, { x: 8, z: 48, yaw: 0 }, { x: -24, z: 80, yaw: Math.PI }, { x: -12, z: 108, yaw: 0 }, { x: 14, z: 108, yaw: 0 }, { x: 40, z: 108, yaw: 0 }, { x: -40, z: 108, yaw: 0 },
];

// ---------------------------------------------------------------- driving & parkour courses
export const CIRCUIT: Vec2[] = [
  [172, 8], [172, -20], [172, -50], [176, -74], [194, -86], [218, -86], [238, -76], [242, -56], [230, -40], [212, -34], [206, -20],
  [216, -6], [236, 2], [246, 14], [240, 28], [222, 32], [200, 30], [180, 24],
];
export const CIRCUIT_W = 11;
/** Catmull-Rom sample of the closed circuit. */
export function circuitPoint(t: number): Vec2 {
  const n = CIRCUIT.length, f = ((t % 1) + 1) % 1 * n, i = Math.floor(f), u = f - i;
  const p = (k: number) => CIRCUIT[(i + k + n) % n];
  const h = (k: 0 | 1) => {
    const [a, c, d, e] = [p(-1)[k], p(0)[k], p(1)[k], p(2)[k]];
    return 0.5 * (2 * c + (d - a) * u + (2 * a - 5 * c + 4 * d - e) * u * u + (3 * c - a - 3 * d + e) * u * u * u);
  };
  return [h(0), h(1)];
}
export interface Course { id: string; name: string; kind: 'drive' | 'foot'; minLevel: number; timeLimit: number; radius: number; points: [number, number, number][]; start: { x: number; z: number; yaw: number }; help: string }
const lap = (n: number, laps = 1): [number, number, number][] =>
  Array.from({ length: n * laps }, (_, i) => { const [x, z] = circuitPoint(((i + 1) % n) / n); return [x, 0, z]; });
/** Parkour platforms: centre x/z, top height, size. */
export const PLATFORMS: { x: number; z: number; top: number; w: number; d: number }[] = [
  { x: 172, z: 62, top: 0.9, w: 5, d: 5 }, { x: 179, z: 62, top: 1.6, w: 4, d: 4 }, { x: 185.5, z: 60, top: 2.3, w: 3.4, d: 3.4 },
  { x: 191.5, z: 62.5, top: 3.0, w: 3.4, d: 3.4 }, { x: 198, z: 62.5, top: 3.0, w: 5, d: 1.4 }, { x: 204.5, z: 62.5, top: 3.7, w: 3.4, d: 3.4 },
  { x: 204.5, z: 69, top: 4.3, w: 3, d: 3 }, { x: 204.5, z: 75.5, top: 4.3, w: 1.4, d: 5 }, { x: 204.5, z: 82, top: 4.9, w: 4, d: 4 },
  { x: 197.5, z: 82, top: 4.2, w: 3, d: 3 }, { x: 191, z: 82, top: 3.4, w: 3, d: 3 }, { x: 184, z: 80, top: 2.4, w: 3.4, d: 3.4 }, { x: 177, z: 78, top: 1.2, w: 5, d: 5 },
];
export const COURSES: Course[] = [
  { id: 'driving-school', name: 'Driving School', kind: 'drive', minLevel: 2, timeLimit: 150, radius: 7, points: lap(8), start: { x: 172, z: 12, yaw: 0 }, help: 'One calm lap. Follow the lit gates; there is plenty of time.' },
  { id: 'ridgeline-sprint', name: 'Ridgeline Sprint', kind: 'drive', minLevel: 4, timeLimit: 75, radius: 7.5, points: lap(12), start: { x: 172, z: 12, yaw: 0 }, help: 'One lap against the clock.' },
  { id: 'ridgeline-endurance', name: 'Ridgeline Double', kind: 'drive', minLevel: 4, timeLimit: 140, radius: 7.5, points: lap(12, 2), start: { x: 172, z: 12, yaw: 0 }, help: 'Two laps. Smooth beats fast.' },
  { id: 'skyline-parkour', name: 'Skyline Parkour', kind: 'foot', minLevel: 2, timeLimit: 120, radius: 2.4, points: [2, 5, 8, 10, 12].map((i) => [PLATFORMS[i].x, PLATFORMS[i].top, PLATFORMS[i].z]), start: { x: 166, z: 62, yaw: -Math.PI / 2 }, help: 'Touch every beacon in order. In VR, teleport from platform to platform.' },
];

// ---------------------------------------------------------------- interiors
export interface Station { id: string; label: string; x: number; z: number }
export interface Interior { id: string; name: string; building: string; w: number; d: number; h: number; floor: 'marble' | 'wood' | 'tiles' | 'concrete' | 'rubber'; wall: string; solids: { x: number; z: number; w: number; d: number }[] }
/** Interiors are separate instances in their own coordinates; the door is always centred on the +z wall. */
export const INTERIORS: Record<string, Interior> = {
  mall: { id: 'mall', name: 'Lumen Mall', building: 'mall', w: 28, d: 22, h: 6, floor: 'marble', wall: '#f3ede4', solids: [{ x: -9, z: -3, w: 4, d: 2 }, { x: 0, z: -3, w: 4, d: 2 }, { x: 9, z: -3, w: 4, d: 2 }, { x: 0, z: -8.4, w: 6, d: 1 }] },
  nestwell: { id: 'nestwell', name: 'Nestwell Home', building: 'nestwell', w: 20, d: 16, h: 4.5, floor: 'wood', wall: '#e9e2d2', solids: [{ x: 7, z: 4, w: 3, d: 1 }] },
  showroom: { id: 'showroom', name: 'Velora Motors', building: 'showroom', w: 30, d: 20, h: 6, floor: 'tiles', wall: '#e8ecee', solids: [{ x: -9, z: -3, w: 5.4, d: 5.4 }, { x: 0, z: -4, w: 5.4, d: 5.4 }, { x: 9, z: -3, w: 5.4, d: 5.4 }, { x: 11, z: 6, w: 3, d: 1 }] },
  garage: { id: 'garage', name: 'Torque Works', building: 'garage', w: 20, d: 16, h: 5, floor: 'concrete', wall: '#cfd3d4', solids: [{ x: 0, z: -3, w: 2.2, d: 4.6 }, { x: -7, z: -7, w: 5, d: 1 }] },
  cafe: { id: 'cafe', name: 'Cafe Solstice', building: 'cafe', w: 16, d: 12, h: 4, floor: 'wood', wall: '#efdfc8', solids: [{ x: 0, z: -3, w: 8, d: 0.9 }] },
  arena: { id: 'arena', name: 'Orbit Arena', building: 'arena', w: 26, d: 22, h: 8, floor: 'rubber', wall: '#3c3b55', solids: [{ x: 0, z: -9, w: 12, d: 3 }] },
  cityhall: { id: 'cityhall', name: 'City Hall', building: 'cityhall', w: 20, d: 16, h: 6, floor: 'marble', wall: '#f0eadc', solids: [{ x: 0, z: -5, w: 7, d: 1.2 }] },
};
export interface Npc { id: string; name: string; zone: string; x: number; z: number; yaw: number; role: string; lines: string[] }
export const NPCS: Npc[] = [
  { id: 'mira', name: 'Mira', zone: 'city', x: -6, z: 9.5, yaw: 0.4, role: 'City guide', lines: ['Welcome to Beacon Plaza! Every street here leads back to the light.', 'Lumen Mall is straight across the road to the east. Have a look around, it costs nothing to browse.', 'Open the map on your phone and tap any landmark to get walking directions.'] },
  { id: 'otis', name: 'Otis', zone: 'in:cityhall', x: 0, z: -6.4, yaw: Math.PI, role: 'City clerk', lines: ['Property orientation and business class are both free. Pick one from the desk.', 'Nothing you own here can be taken away for being offline. Take all the breaks you like.'] },
  { id: 'june', name: 'June', zone: 'in:cafe', x: 0, z: -4.2, yaw: Math.PI, role: 'Barista', lines: ['We could use a hand behind the counter if you fancy a shift.'] },
  { id: 'rafe', name: 'Rafe', zone: 'in:showroom', x: 11, z: 5, yaw: Math.PI, role: 'Sales advisor', lines: ['Take a seat in anything you like. Rentals are on the Car Market app too.'] },
  { id: 'dita', name: 'Dita', zone: 'in:garage', x: -5, z: -5, yaw: Math.PI, role: 'Lead mechanic', lines: ['Paint, wheels, decals: bring me a car you own and we will sort it.'] },
  { id: 'sol', name: 'Sol', zone: 'in:mall', x: 0, z: -9.4, yaw: Math.PI, role: 'Stylist', lines: ['Try anything on before you buy. That is what the mirror is for.'] },
  { id: 'nell', name: 'Nell', zone: 'city', x: 163, z: 14, yaw: -1.2, role: 'Race marshal', lines: ['Driving school first, then the clock. Public roads are for cruising, keep the racing in here.'] },
];

// ---------------------------------------------------------------- jobs
export interface StationJob { id: string; kind: 'stations'; name: string; zone: string; x: number; z: number; minLevel: number; pay: number; tip: number; orders: number; brief: string; stations: Station[]; recipes: { name: string; seq: string[] }[] }
export interface RouteJob { id: string; kind: 'route'; name: string; zone: 'city'; x: number; z: number; minLevel: number; pay: number; tip: number; stops: number; vehicle: boolean; brief: string }
export type Job = StationJob | RouteJob;
const row = (labels: [string, string][], x0: number, dx: number, z: number): Station[] => labels.map(([id, label], i) => ({ id, label, x: x0 + dx * i, z }));
export const JOBS: Job[] = [
  {
    id: 'cafe-helper', kind: 'stations', name: 'Cafe Helper', zone: 'in:cafe', x: 5.4, z: -2.2, minLevel: 1, pay: 110, tip: 40, orders: 4, brief: 'Read the ticket and prepare each drink in order.',
    stations: row([['cup-s', 'Small cup'], ['cup-l', 'Large cup'], ['espresso', 'Espresso'], ['milk', 'Steamed milk'], ['ice', 'Ice'], ['cocoa', 'Cocoa']], -3.5, 1.4, -3),
    recipes: [{ name: 'Small flat white', seq: ['cup-s', 'espresso', 'milk'] }, { name: 'Large iced latte', seq: ['cup-l', 'espresso', 'ice', 'milk'] }, { name: 'Large mocha', seq: ['cup-l', 'cocoa', 'espresso', 'milk'] }, { name: 'Small hot chocolate', seq: ['cup-s', 'cocoa', 'milk'] }, { name: 'Large iced coffee', seq: ['cup-l', 'espresso', 'ice'] }],
  },
  {
    id: 'mechanic', kind: 'stations', name: 'Mechanic Assistant', zone: 'in:garage', x: 6.5, z: 2, minLevel: 2, pay: 130, tip: 45, orders: 3, brief: 'Use the tools in the order on the job card.',
    stations: [{ id: 'jack', label: 'Lift', x: 2.2, z: -3 }, { id: 'wrench', label: 'Wrench', x: -8.5, z: -6 }, { id: 'tyre', label: 'Tyre rack', x: 8.5, z: -6 }, { id: 'oil', label: 'Oil', x: -6, z: -6 }, { id: 'scan', label: 'Diagnostics', x: -2.2, z: -3 }],
    recipes: [{ name: 'Tyre change', seq: ['jack', 'wrench', 'tyre'] }, { name: 'Oil service', seq: ['jack', 'oil', 'scan'] }, { name: 'Full check', seq: ['scan', 'jack', 'wrench', 'oil'] }],
  },
  {
    id: 'shop-assistant', kind: 'stations', name: 'Shop Assistant', zone: 'in:mall', x: 4.6, z: -7, minLevel: 1, pay: 100, tip: 35, orders: 4, brief: 'Collect what the customer asked for, then ring it up.',
    stations: [{ id: 'shirts', label: 'Shirts', x: -9, z: -1.4 }, { id: 'shoes', label: 'Shoes', x: 0, z: -1.4 }, { id: 'watches', label: 'Accessories', x: 9, z: -1.4 }, { id: 'till', label: 'Till', x: 0, z: -7.4 }],
    recipes: [{ name: 'Shirt and shoes', seq: ['shirts', 'shoes', 'till'] }, { name: 'A watch, as a gift', seq: ['watches', 'till'] }, { name: 'Full outfit', seq: ['shirts', 'shoes', 'watches', 'till'] }, { name: 'New trainers', seq: ['shoes', 'till'] }],
  },
  { id: 'courier', kind: 'route', name: 'Courier', zone: 'city', x: -26, z: -38.6, minLevel: 1, pay: 130, tip: 50, stops: 3, vehicle: false, brief: 'Carry parcels from Ledger House to three addresses. On foot or on wheels.' },
  { id: 'taxi-driver', kind: 'route', name: 'Taxi Driver', zone: 'city', x: 52, z: 37.2, minLevel: 2, pay: 170, tip: 60, stops: 4, vehicle: true, brief: 'Drive the loan taxi. Stop in each marker to pick up and drop off.' },
];
/** Kerbside addresses used by courier and taxi routes and as cab pick-up points. */
export const ADDRESSES: { id: string; name: string; x: number; z: number }[] = BUILDINGS
  .filter((q) => !q.id.startsWith('north') && !q.id.startsWith('west'))
  .map((q) => { const d = doorOf(q, 2.2); return { id: q.id, name: q.name, x: d.x, z: d.z }; });

export const CAB_CLASSES = [
  { id: 'hop', name: 'Hop', blurb: 'Compact and cheap', base: 12, perKm: 60, speed: 13, body: 'compact' },
  { id: 'comfort', name: 'Comfort', blurb: 'Roomy sedan', base: 22, perKm: 95, speed: 14, body: 'sedan' },
  { id: 'lux', name: 'Lux', blurb: 'Arrive in style', base: 45, perKm: 180, speed: 15, body: 'suv' },
] as const;
export function cabFare(cls: string, metres: number): number {
  const c = CAB_CLASSES.find((q) => q.id === cls)!;
  return Math.round(c.base + (c.perKm * metres) / 1000);
}

// ---------------------------------------------------------------- collision
export interface Solid { minX: number; maxX: number; minZ: number; maxZ: number; top: number }
export const box = (x: number, z: number, w: number, d: number, top: number): Solid => ({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, top });
export const CITY_SOLIDS: Solid[] = [
  ...BUILDINGS.map((q) => box(q.x, q.z, q.w, q.d, q.h)),
  ...PLATFORMS.map((p) => box(p.x, p.z, p.w, p.d, p.top)),
  box(0, 0, 5, 5, 1.1),
];
/** The big screen on the plaza that shows the best-loved moments. `yaw` turns its face from +z. */
export const BIG_SCREEN = { x: 24, z: -17, yaw: -1.06, w: 8, h: 4.5, y: 2.5 };
CITY_SOLIDS.push(...[-3.4, 3.4].map((k) => box(BIG_SCREEN.x + Math.cos(BIG_SCREEN.yaw) * k, BIG_SCREEN.z - Math.sin(BIG_SCREEN.yaw) * k, 0.5, 0.5, 7.2)));
export function interiorSolids(i: Interior): Solid[] { return i.solids.map((s) => box(s.x, s.z, s.w, s.d, 1.1)); }
/** True when a point is at least `margin` inside a solid and below its top: used by the server to reject wall clipping. */
export function insideSolid(x: number, y: number, z: number, margin = 0.6, solids: Solid[] = CITY_SOLIDS): boolean {
  return solids.some((s) => x > s.minX + margin && x < s.maxX - margin && z > s.minZ + margin && z < s.maxZ - margin && y < s.top - 0.5);
}
/** Zone ids: `city#n`, `in:<interior>`, `home:<propertyId>`, `race:<userId>`. */
export const isCityZone = (zone: string) => zone.startsWith('city') || zone.startsWith('race:');
