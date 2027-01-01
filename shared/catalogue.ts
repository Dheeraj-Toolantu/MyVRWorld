/** Seed data for the catalogue. After first boot the database copy is authoritative and admin-editable. */
export const SLOTS = ['top', 'bottom', 'footwear', 'outerwear', 'headwear', 'eyewear', 'watch', 'jewellery', 'backpack'] as const;
export type Slot = (typeof SLOTS)[number];
export type Category = 'clothing' | 'footwear' | 'accessories' | 'home' | 'vehicle' | 'vehicle_cosmetic' | 'badge' | 'product';
export interface CatalogueSeed {
  id: string; category: Category; name: string; price: number; asset: string; minLevel: number; collection: string;
  /** false = granted only as a reward, never sold */ sold: boolean; meta: Record<string, unknown>;
}
export interface FurnitureMeta { w: number; d: number; h: number; layer: 'solid' | 'rug' | 'wall'; color?: string; kind: 'model' | 'shape' }
export interface VehicleMeta { body: string; topSpeed: number; accel: number; handling: number; color: string; rentPerHour: number; deposit: number; seats: number }
const out: CatalogueSeed[] = [];
const add = (category: Category, id: string, name: string, price: number, asset: string, meta: Record<string, unknown>, minLevel = 1, collection = 'City Basics', sold = true) =>
  out.push({ id, category, name, price, asset, minLevel, collection, sold, meta });
const wear = (slot: Slot, id: string, name: string, price: number, asset: string, color: string, accent = '#ffffff', minLevel = 1, collection = 'City Basics', sold = true) =>
  add(slot === 'footwear' ? 'footwear' : ['top', 'bottom', 'outerwear'].includes(slot) ? 'clothing' : 'accessories', id, name, price, asset, { slot, color, accent }, minLevel, collection, sold);

// Starter wardrobe (granted, not sold)
wear('top', 'top-starter', 'Plain Tee', 0, 'tee', '#6f9fc8', '#ffffff', 1, 'Starter', false);
wear('bottom', 'bottom-starter', 'Everyday Jeans', 0, 'trousers', '#3c4f73', '#ffffff', 1, 'Starter', false);
wear('footwear', 'shoes-starter', 'Canvas Shoes', 0, 'sneaker', '#e8e4dc', '#9a9a9a', 1, 'Starter', false);

wear('top', 'top-breton', 'Breton Stripe Tee', 60, 'tee-stripe', '#f4f1ea', '#2c4270');
wear('top', 'top-sunset', 'Sunset Tee', 55, 'tee', '#e6785a');
wear('top', 'top-forest', 'Forest Shirt', 80, 'shirt', '#3f6b4f', '#e8e4d2');
wear('top', 'top-oxford', 'Oxford Shirt', 95, 'shirt', '#dfe8f2', '#5b7aa8');
wear('top', 'top-sport', 'Volt Sports Top', 110, 'tee-stripe', '#2a2d36', '#c8e64a', 2, 'Motion');
wear('top', 'dress-meadow', 'Meadow Dress', 140, 'dress', '#8cb88a', '#f2e6b8');
wear('top', 'dress-dusk', 'Dusk Dress', 160, 'dress', '#6a5a9a', '#e8c8dc', 2, 'Evening');
wear('top', 'top-icon', 'Aurora Sequin Top', 900, 'tee-stripe', '#b78cf0', '#5ee0d0', 6, 'Icon');
wear('bottom', 'bottom-chino', 'Sand Chinos', 75, 'trousers', '#c9ae82');
wear('bottom', 'bottom-black', 'Tailored Trousers', 120, 'trousers', '#26272d');
wear('bottom', 'bottom-shorts', 'Park Shorts', 50, 'shorts', '#6d8064');
wear('bottom', 'bottom-sport', 'Volt Joggers', 105, 'trousers-stripe', '#2a2d36', '#c8e64a', 2, 'Motion');
wear('bottom', 'bottom-skirt', 'Pleated Skirt', 85, 'skirt', '#9a3f4c');
wear('outerwear', 'outer-denim', 'Denim Jacket', 180, 'jacket', '#4a6a94', '#d9c48c');
wear('outerwear', 'outer-rain', 'Harbour Raincoat', 210, 'coat', '#e4b93c', '#3a3a3a', 2);
wear('outerwear', 'outer-bomber', 'Night Bomber', 260, 'jacket', '#2e3a34', '#e07a3f', 3, 'Evening');
wear('outerwear', 'outer-icon', 'Gilded Coat', 1400, 'coat', '#f0e6cf', '#c89b3c', 6, 'Icon');
wear('footwear', 'shoes-runner', 'Cloud Runners', 90, 'sneaker', '#5ec0d0', '#ffffff');
wear('footwear', 'shoes-court', 'Court Classics', 100, 'sneaker', '#ffffff', '#c0433a');
wear('footwear', 'shoes-loafer', 'Walnut Loafers', 130, 'shoe', '#6a432a');
wear('footwear', 'shoes-boot', 'Trail Boots', 150, 'boot', '#7a5a3a', '#2c2420', 2);
wear('footwear', 'shoes-sport', 'Volt Sprinters', 170, 'sneaker', '#c8e64a', '#2a2d36', 2, 'Motion');
wear('headwear', 'hat-cap', 'City Cap', 45, 'cap', '#c0433a');
wear('headwear', 'hat-beanie', 'Ribbed Beanie', 50, 'beanie', '#4a5d7a');
wear('headwear', 'hat-sun', 'Wide Sun Hat', 85, 'sunhat', '#e2c995', '#8a4f3a');
wear('eyewear', 'eye-round', 'Round Glasses', 60, 'glasses', '#2b2b2b', '#cfe4ee');
wear('eyewear', 'eye-shades', 'Shoreline Shades', 95, 'shades', '#1f1f24', '#1b2733');
wear('watch', 'watch-steel', 'Meridian Steel', 220, 'watch', '#b9c0c6', '#20242a');
wear('watch', 'watch-gold', 'Meridian Gold', 1100, 'watch', '#d9a93f', '#fbf6e6', 6, 'Icon');
wear('jewellery', 'jewel-chain', 'Fine Chain', 140, 'chain', '#e0bd62');
wear('jewellery', 'jewel-beads', 'Shore Beads', 65, 'chain', '#4fb0b8');
wear('backpack', 'bag-day', 'Day Pack', 110, 'backpack', '#4d6b57', '#d9b36a');
wear('backpack', 'bag-courier', 'Courier Pack', 160, 'backpack', '#e07a3f', '#2a2a2a', 2);
// Reward-only
wear('headwear', 'hat-firststeps', 'First Steps Cap', 0, 'cap', '#f2c14e', '#2c4270', 1, 'Reward', false);

const furn = (id: string, name: string, price: number, asset: string, w: number, d: number, h: number, layer: FurnitureMeta['layer'] = 'solid', kind: FurnitureMeta['kind'] = 'model', group = 'furniture', color?: string, minLevel = 1) =>
  add('home', id, name, price, asset, { w, d, h, layer, kind, group, color }, minLevel, group === 'furniture' ? 'Nestwell Living' : group === 'lighting' ? 'Nestwell Light' : 'Nestwell Detail');
furn('sofa-linen', 'Leather Sofa', 320, 'sofa_02', 1.85, 0.9, 0.75);
furn('sofa-classic', 'Classic Two-Seater', 260, 'Sofa_01', 1.6, 0.75, 0.8);
furn('sofa-chester', 'Button-back Sofa', 640, 'sofa_03', 2.75, 0.95, 1.12, 'solid', 'model', 'furniture', undefined, 4);
furn('armchair-classic', 'Classic Armchair', 190, 'ArmChair_01', 0.9, 0.85, 1.06);
furn('armchair-modern', 'Modern Armchair', 240, 'modern_arm_chair_01', 0.85, 1.05, 1.02);
furn('chair-dining', 'Dining Chair', 70, 'dining_chair_02', 0.45, 0.6, 0.97);
furn('table-dining', 'Work Table', 180, 'wooden_table_02', 1.15, 0.75, 0.8);
furn('table-coffee', 'Long Coffee Table', 140, 'WoodenTable_01', 1.8, 0.7, 0.55);
furn('table-round', 'Round Coffee Table', 170, 'coffee_table_round_01', 1.3, 1.3, 0.49);
furn('bed-carved', 'Carved Bed', 480, 'GothicBed_01', 1.5, 2.1, 1.53);
furn('shelf-open', 'Open Shelf', 120, 'Shelf_01', 1.0, 0.4, 2.08);
furn('bookshelf', 'Worn Bookshelf', 280, 'wooden_bookshelf_worn', 1.4, 0.6, 2.06);
furn('cabinet-media', 'Media Cabinet', 340, 'modern_wooden_cabinet', 2.45, 0.55, 0.68);
furn('tv-retro', 'Retro Television', 150, 'Television_01', 0.6, 0.5, 0.46);
furn('bench-painted', 'Painted Bench', 95, 'painted_wooden_bench', 1.2, 0.5, 0.89);
furn('plant-tall', 'Tall Potted Plant', 85, 'potted_plant_01', 0.65, 0.65, 1.33, 'solid', 'model', 'plants');
furn('plant-leafy', 'Leafy Potted Plant', 75, 'potted_plant_02', 0.7, 0.7, 0.84, 'solid', 'model', 'plants');
furn('plant-small', 'Small Succulent', 35, 'potted_plant_04', 0.2, 0.2, 0.27, 'solid', 'model', 'plants');
furn('planter', 'Wooden Planter', 60, 'planter_box_01', 0.95, 0.45, 0.42, 'solid', 'model', 'plants');
furn('vase', 'Ceramic Vase', 45, 'ceramic_vase_01', 0.25, 0.25, 0.4, 'solid', 'model', 'decor');
furn('lamp-floor', 'Globe Floor Lamp', 110, 'floorlamp', 0.4, 0.4, 1.6, 'solid', 'shape', 'lighting', '#f7d9a0');
furn('lamp-desk', 'Arm Lamp', 90, 'desk_lamp_arm_01', 0.25, 0.65, 0.89, 'solid', 'model', 'lighting');
furn('rug-clay', 'Clay Rug', 90, 'rug', 2.4, 1.6, 0.02, 'rug', 'shape', 'decor', '#b8694a');
furn('rug-tide', 'Tide Rug', 90, 'rug', 2.4, 1.6, 0.02, 'rug', 'shape', 'decor', '#3f7f8c');
furn('art-dawn', 'Print: Dawn', 65, 'art', 1.1, 0.06, 0.8, 'wall', 'shape', 'wall art', '#e88f5a');
furn('art-harbour', 'Print: Harbour', 65, 'art', 1.1, 0.06, 0.8, 'wall', 'shape', 'wall art', '#3f6f9a');
furn('art-grove', 'Print: Grove', 65, 'art', 0.8, 0.06, 1.1, 'wall', 'shape', 'wall art', '#5a8f5c');

const car = (id: string, name: string, price: number, body: string, topSpeed: number, accel: number, handling: number, color: string, rentPerHour: number, deposit: number, seats: number, minLevel = 4, sold = true) =>
  add('vehicle', id, name, price, body, { body, topSpeed, accel, handling, color, rentPerHour, deposit, seats } satisfies VehicleMeta as unknown as Record<string, unknown>, minLevel, body, sold);
car('car-pebble', 'Velora Pebble', 2400, 'compact', 28, 6.5, 1.05, '#5ab0a8', 40, 60, 4);
car('car-avenue', 'Velora Avenue', 3800, 'sedan', 33, 7.5, 1, '#3f5f8f', 60, 90, 5);
car('car-ridge', 'Torrado Ridge', 5200, 'suv', 31, 7, 0.88, '#6b705c', 75, 120, 5);
car('car-haul', 'Torrado Haul', 4600, 'utility', 27, 6, 0.82, '#d98e3a', 65, 110, 2);
car('car-comet', 'Aurelio Comet', 9800, 'sports', 42, 11, 1.15, '#c0342f', 140, 220, 2, 5);
car('car-taxi', 'City Taxi', 0, 'sedan', 30, 7, 1, '#f2c14e', 0, 0, 5, 1, false);
car('car-tutor', 'Driving School Car', 0, 'compact', 24, 6, 1.1, '#f4f4f0', 0, 0, 2, 1, false);

const vc = (kind: 'paint' | 'wheels' | 'decal' | 'interior', id: string, name: string, price: number, value: string, minLevel = 4, sold = true) =>
  add('vehicle_cosmetic', id, name, price, `${kind}:${value}`, { kind, value }, minLevel, 'Torque Works', sold);
vc('paint', 'paint-red', 'Signal Red Paint', 120, '#c0342f');
vc('paint', 'paint-blue', 'Deep Blue Paint', 120, '#1f4a8a');
vc('paint', 'paint-green', 'Racing Green Paint', 120, '#1f5a3c');
vc('paint', 'paint-white', 'Pearl White Paint', 140, '#f0efe9');
vc('paint', 'paint-black', 'Obsidian Paint', 140, '#15161a');
vc('paint', 'paint-violet', 'Violet Pearl Paint', 240, '#6a46b0', 6);
vc('wheels', 'wheels-alloy', 'Five-spoke Alloys', 180, 'alloy');
vc('wheels', 'wheels-dark', 'Dark Turbines', 220, 'dark');
vc('wheels', 'wheels-gold', 'Gold Mesh', 380, 'gold', 6);
vc('decal', 'decal-stripe', 'Twin Stripe Decal', 90, 'stripe');
vc('decal', 'decal-wave', 'Side Wave Decal', 90, 'wave');
vc('decal', 'decal-safe', 'Safe Driver Decal', 0, 'safe', 1, false);
vc('interior', 'interior-tan', 'Tan Interior', 160, '#b9834f');
vc('interior', 'interior-red', 'Crimson Interior', 160, '#8a2b2b');

add('badge', 'badge-explorer', 'Explorer Badge', 0, 'badge', { kind: 'badge', icon: '✦' }, 1, 'Reward', false);
add('badge', 'frame-home', 'Home Profile Frame', 0, 'frame', { kind: 'frame', icon: '⌂' }, 1, 'Reward', false);
add('badge', 'emote-cheer', 'Cheer Emote', 0, 'emote', { kind: 'emote', emote: 'cheer', icon: '✧' }, 1, 'Reward', false);
add('product', 'product-cafe', 'Takeaway Coffee', 18, 'cup', { kind: 'product' }, 1, 'Player business', false);
add('product', 'product-boutique', 'Enamel Pin', 24, 'pin', { kind: 'product' }, 1, 'Player business', false);
add('product', 'product-gadget', 'Desk Gadget', 32, 'gadget', { kind: 'product' }, 1, 'Player business', false);

export const CATALOGUE_SEED = out;
export const STARTER_ITEMS = ['top-starter', 'bottom-starter', 'shoes-starter'];
export const BUSINESS_TEMPLATES = [
  { id: 'cafe', name: 'Coffee Bar', product: 'product-cafe', unitCost: 7, basePrice: 18, demandPerHour: 40, setup: 600 },
  { id: 'boutique', name: 'Pin Boutique', product: 'product-boutique', unitCost: 10, basePrice: 24, demandPerHour: 32, setup: 700 },
  { id: 'gadget', name: 'Gadget Corner', product: 'product-gadget', unitCost: 14, basePrice: 32, demandPerHour: 28, setup: 850 },
] as const;

export interface Appearance { body: number; height: number; skin: number; face: number; eyes: number; hair: number; hairColor: number; outline: 'straight' | 'curved' | 'neutral' }
export const SKIN_TONES = ['#fbe0cf', '#f1c7a5', '#dfa77c', '#c48a5d', '#a0693f', '#7c4c2c', '#593420', '#3c2317'];
export const HAIR_COLORS = ['#17130f', '#3a2517', '#6b4226', '#a8713c', '#d9b36a', '#b5502f', '#8d8d92', '#e8e6e0', '#4f6fb0', '#b0568f'];
export const EYE_COLORS = ['#3a2616', '#6a4a2a', '#4f7a4a', '#4a7fa8', '#7a7f86'];
export const HAIR_STYLES = ['Short crop', 'Side part', 'Curls', 'Long', 'Bun', 'Afro', 'Shaved', 'Headscarf'];
export const FACES = ['Calm', 'Bright', 'Bold', 'Soft'];
export const BODIES = ['Slim', 'Medium', 'Broad', 'Full'];
export const DEFAULT_APPEARANCE: Appearance = { body: 1, height: 1, skin: 3, face: 0, eyes: 0, hair: 1, hairColor: 1, outline: 'neutral' };
export const EMOTES = ['wave', 'dance', 'clap', 'bow', 'point', 'pose', 'cheer'] as const;
export type Emote = (typeof EMOTES)[number];
