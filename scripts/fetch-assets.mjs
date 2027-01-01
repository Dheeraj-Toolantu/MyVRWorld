// Re-creates public/assets from Poly Haven originals (all CC0, https://polyhaven.com/license).
// Needs `npm i --no-save @gltf-transform/cli sharp`. The optimised output is committed, so players never run this.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';

const req = createRequire(process.env.ASSET_TOOLS ? path.join(process.env.ASSET_TOOLS, 'x.js') : import.meta.url);
const sharp = req('sharp');
const run = promisify(execFile);
const BASE = 'https://dl.polyhaven.org/file/ph-assets';
const OUT = path.resolve('client/public/assets');
const TMP = process.env.ASSET_CACHE || fs.mkdtempSync(path.join(os.tmpdir(), 'vv-assets-'));

/** model -> target triangle ratio */
const MODELS = {
  sofa_02: 1, Sofa_01: 0.7, sofa_03: 0.5, WoodenTable_01: 1, wooden_table_02: 1, coffee_table_round_01: 0.5,
  potted_plant_01: 0.04, potted_plant_02: 0.08, potted_plant_04: 0.6, GothicBed_01: 0.25, ArmChair_01: 0.5,
  modern_arm_chair_01: 0.4, desk_lamp_arm_01: 0.12, Shelf_01: 1, street_lamp_01: 0.08, painted_wooden_bench: 1,
  Television_01: 1, modern_ceiling_lamp_01: 0.5, dining_chair_02: 0.15,
  planter_box_01: 0.3, fire_hydrant: 0.03, wooden_bookshelf_worn: 0.4, modern_wooden_cabinet: 0.15,
  ceramic_vase_01: 0.25,
};
const TEXTURES = {
  asphalt: 'asphalt_02', pavement: 'concrete_pavement', plaza: 'patio_tiles', grass: 'leafy_grass', sand: 'coast_sand_01',
  brick: 'red_brick_03', plaster: 'white_plaster_02', concrete: 'concrete_wall_006', wood: 'wood_floor',
  deck: 'wood_floor_deck', tiles: 'large_floor_tiles_02', marble: 'marble_01', roof: 'roof_tiles_14', rubber: 'rubber_tiles',
};
async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return Buffer.from(await r.arrayBuffer());
}
async function first(...urls) {
  let err;
  for (const u of urls) try { return await get(u); } catch (e) { err = e; }
  throw err;
}
async function model(m, ratio) {
  const d = path.join(TMP, m);
  const src = `${d}/${m}.gltf`;
  if (!fs.existsSync(src)) {
    fs.mkdirSync(path.join(d, 'textures'), { recursive: true });
    const g = JSON.parse(await get(`${BASE}/Models/gltf/1k/${m}/${m}_1k.gltf`));
    for (const { uri } of [...g.buffers, ...(g.images ?? [])]) {
      const n = path.basename(uri);
      const data = uri.endsWith('.bin')
        ? await first(`${BASE}/Models/gltf/4k/${m}/${n}`, `${BASE}/Models/gltf/1k/${m}/${n}`)
        : await first(`${BASE}/Models/jpg/1k/${m}/${n}`, `${BASE}/Models/png/1k/${m}/${n}`);
      fs.writeFileSync(path.join(d, uri.endsWith('.bin') ? n : `textures/${n}`), data);
    }
    fs.writeFileSync(src, JSON.stringify(g));
  }
  const args = ['optimize', src, `${OUT}/models/${m}.glb`, '--compress', 'quantize', '--texture-compress', 'webp', '--texture-size', '512',
    '--simplify', ratio < 1 ? 'true' : 'false', '--simplify-ratio', String(ratio), '--simplify-error', '0.02'];
  await run(process.env.ASSET_TOOLS ? `${process.env.ASSET_TOOLS}/node_modules/.bin/gltf-transform` : 'npx', process.env.ASSET_TOOLS ? args : ['gltf-transform', ...args]);
}
async function texture(name, id) {
  const diff = await get(`${BASE}/Textures/jpg/1k/${id}/${id}_diff_1k.jpg`);
  const nor = await get(`${BASE}/Textures/jpg/1k/${id}/${id}_nor_gl_1k.jpg`);
  await sharp(diff).resize(1024).webp({ quality: 78 }).toFile(`${OUT}/tex/${name}.webp`);
  await sharp(nor).resize(512).webp({ quality: 82 }).toFile(`${OUT}/tex/${name}_n.webp`);
}
fs.mkdirSync(`${OUT}/models`, { recursive: true });
fs.mkdirSync(`${OUT}/tex`, { recursive: true });
const jobs = [
  ...Object.entries(TEXTURES).map(([n, id]) => () => texture(n, id)),
  ...Object.entries(MODELS).map(([m, r]) => () => model(m, r)),
  async () => fs.writeFileSync(`${OUT}/sky.hdr`, await get(`${BASE}/HDRIs/hdr/1k/kloofendal_48d_partly_cloudy_puresky_1k.hdr`)),
];
let failed = 0;
await Promise.all([0, 1, 2, 3].map(async () => {
  for (let j; (j = jobs.shift());) await j().catch((e) => { failed++; console.error('FAILED', e.message); });
}));
console.log(failed ? `${failed} asset(s) failed` : 'assets ready');
process.exit(failed ? 1 : 0);
