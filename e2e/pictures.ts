/** Takes the pictures used in the documentation: npx tsx e2e/pictures.ts [folder] */
import { chromium } from 'playwright';
import { Player, world } from '../tests/helpers.ts';
const out = process.argv[2] ?? 'docs/images', w = await world(), b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
type Any = any; // eslint-disable-line
const p = await Player.create(w, { level: 4, vc: 9000 }), pal = await Player.create(w, { level: 4, online: true }); await w.db.exec('UPDATE avatars SET created=true');
const c = await b.newContext({ viewport: { width: 1440, height: 810 } }), page = await c.newPage(); await c.addInitScript(([t]) => { localStorage.setItem('vv.debug', '1'); localStorage.setItem('vv.settings', JSON.stringify({ quality: 'high' })); localStorage.setItem('vv.session', t); }, [p.refreshToken]);
await page.goto(w.url); await page.waitForSelector('#boot', { state: 'detached', timeout: 60000 }); await page.waitForFunction(() => (window as Any).vv.game.zone); await page.evaluate(() => (window as Any).vv.game.act({ t: 'leave' })); await page.waitForFunction(() => (window as Any).vv.game.zone.startsWith('city'));
const go = async (name: string, x: number, z: number, yaw: number, pitch = -0.1, zone = '') => { const k = w.ctx.hub.clients.get(p.id)!; if (zone) { await page.evaluate((q) => (window as Any).vv.game.act({ t: 'enter', zone: q }), zone); } k.pose = [x, 0, z, yaw]; k.near.clear(); k.budget = 20; w.ctx.hub.send(p.id, { t: 'fix', pose: [x, 0, z, yaw], reason: 'picture' }); await page.waitForTimeout(600); await page.evaluate((q) => { (window as Any).vv.game.camPitch = q; }, pitch); await page.waitForTimeout(2500); await page.screenshot({ path: `${out}/${name}.png` }); };
const z = await page.evaluate(() => (window as Any).vv.game.zone); pal.place(3, 15, 0, z); pal.send({ t: 'move', p: [3, 0, 15, 1.2], a: 0 });
await go('plaza', 1.5, 19.5, 0.12, 0.06); await go('street', 45, 8, -0.5, 0.02); await go('park', 20, 60, 0.5, -0.05);
await b.close(); await w.close(); process.exit(0);
