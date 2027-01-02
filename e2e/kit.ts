import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { Player, world, type World } from '../tests/helpers.ts';
import { fakeMap } from '../tests/maps.ts';

type Any = any; // eslint-disable-line
const require = createRequire(import.meta.url);
export const SHOTS = path.resolve(process.env.E2E_SHOTS ?? '.data/e2e');
/** Slow machines get more time before a check gives up. What is checked stays the same. */
const PATIENCE = Number(process.env.E2E_PATIENCE ?? 1);
export interface Story { page: Page; ctx: BrowserContext; w: World; errors: string[]; step(name: string, ok: unknown, detail?: unknown): void; shot(name: string): Promise<void>; results: { name: string; ok: boolean; detail?: unknown }[] }

const ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
/** A full Chromium with a camera, which the lighter test browser lacks. The camera shows a drawn face, so that no real person is in the tests. */
async function withCamera(): Promise<Browser> {
  const camera = path.join(SHOTS, 'camera.mjpeg'); fs.copyFileSync(path.resolve('tests/fixtures/drawn-face.jpg'), camera);
  return chromium.launch({ channel: 'chromium', args: [...ARGS, '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${camera}`] });
}
export async function open(): Promise<{ w: World; browser: Browser }> {
  process.env.RATE_SCALE ??= '20'; fs.mkdirSync(SHOTS, { recursive: true });
  await fakeMap(); const w = await world(), browser = await chromium.launch({ args: ARGS });
  return { w, browser };
}
export async function story(name: string, w: World, browser: Browser, run: (s: Story) => Promise<void>, o: { quality?: string; vr?: boolean; camera?: boolean; size?: [number, number] } = {}): Promise<Story> {
  const own = o.camera ? await withCamera() : null; browser = own ?? browser;
  const [width, height] = o.size ?? [960, 600], ctx = await browser.newContext({ viewport: { width, height } }), page = await ctx.newPage(), errors: string[] = [], results: Story['results'] = [];
  page.setDefaultTimeout(20000 * PATIENCE); page.on('pageerror', (e) => errors.push(`${e.message} ${e.stack?.split('\n')[1] ?? ''}`)); page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d|^INFO: /.test(m.text())) errors.push(m.text()); });
  await ctx.addInitScript(([q]) => { localStorage.setItem('vv.debug', '1'); (window as Any).__name = (f: unknown) => f; if (!localStorage.getItem('vv.settings')) localStorage.setItem('vv.settings', JSON.stringify({ quality: q })); }, [o.quality ?? 'low']);
  if (o.vr) { await ctx.addInitScript({ path: require.resolve('iwer/build/iwer.min.js') }); await ctx.addInitScript(() => { const I = (window as Any).IWER, d = new I.XRDevice(I.metaQuest3); d.installRuntime({ forceInstall: true }); (window as Any).xr = d; }); }
  const s: Story = { page, ctx, w, errors, results, step: (n, ok, detail) => { results.push({ name: n, ok: !!ok, detail }); console.log(`${ok ? '  ok ' : 'FAIL '} ${name}: ${n}${!ok && detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}`); }, shot: async (n) => { await page.evaluate(() => { (window as Any).vv?.slow?.(false); }); await settle(s, 150); await page.evaluate(() => { (window as Any).vv?.hold?.(true); }); try { await page.screenshot({ path: path.join(SHOTS, `${name}-${n}.png`) }); } finally { await page.evaluate(() => { const v = (window as Any).vv; v?.hold?.(false); v?.slow?.(true); }); } } };
  const t = Date.now();
  try { await run(s); } catch (e) { s.step('ran to the end', false, (e as Error).message.split('\n').slice(0, 8).join(' | ')); await s.shot('failed').catch(() => {}); }
  s.step('no page errors', !errors.length, errors.slice(0, 4)); console.log(`      ${name} took ${((Date.now() - t) / 1000).toFixed(0)} s`); await ctx.close(); await own?.close(); return s;
}
/** Signs in a prepared account the way a returning player would: from the saved session. */
export async function signedIn(s: Story, o: { level?: number; vc?: number; done?: boolean } = {}): Promise<Player> {
  const p = await Player.create(s.w, o); await s.w.db.exec('UPDATE avatars SET created=true WHERE user_id=$1', [p.id]);
  await s.ctx.addInitScript(([t]) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('vv.session', t); } }, [p.refreshToken]); await s.page.goto(s.w.url); await ready(s); await until(s, 'game.zone && store.missions && store.properties', 20000); return p;
}
export const ready = async (s: Story) => { await s.page.waitForSelector('#boot', { state: 'detached', timeout: 60000 * PATIENCE }); await s.page.waitForFunction(() => (window as Any).vv?.game.zone || (window as Any).vv?.ui.isOpen, null, { timeout: 20000 * PATIENCE }); await s.page.evaluate(() => { const v = (window as Any).vv, r = v.stage.renderer; const set = r.setPixelRatio.bind(r); let on = true; r.setPixelRatio = () => { if (!r.xr.isPresenting) set(on ? 0.25 : 1); }; v.slow = (q: boolean) => { on = q; r.setPixelRatio(); }; v.slow(true);
  // counts drawn frames, and can stop the frame loop so that a screenshot does not compete with the game for the processor
  const update = v.game.update.bind(v.game), raf = window.requestAnimationFrame.bind(window), waiting: FrameRequestCallback[] = []; let held = false; v.frames = 0; v.game.update = (dt: number, t: number) => { update(dt, t); v.frames++; };
  window.requestAnimationFrame = (f) => raf((t) => { if (held) waiting.push(f); else f(t); }); v.hold = (q: boolean) => { held = q; if (!q) for (const f of waiting.splice(0)) window.requestAnimationFrame(f); }; }); await s.page.waitForTimeout(300); };
/** Waits at least `ms`, and until the game has drawn a few frames, so that a slow machine has had time to react. */
export async function settle(s: Story, ms = 500): Promise<void> {
  const frames = () => s.page.evaluate(() => (window as Any).vv?.frames as number | undefined).catch(() => undefined), from = await frames(); await s.page.waitForTimeout(ms); if (from === undefined) return;
  for (const end = Date.now() + 15000 * PATIENCE; Date.now() < end;) { const n = await frames(); if (n === undefined || n < from || n >= from + 3) return; await s.page.waitForTimeout(50); }
}
export const g = <T>(s: Story, f: string): Promise<T> => s.page.evaluate(`(()=>{const {game,ui,store,stage,api}=window.vv;return (${f})})()`) as Promise<T>;
/** Polls from outside the page: the game's content policy rightly refuses eval inside it. */
export async function until(s: Story, f: string, ms = 15000): Promise<boolean> { for (const end = Date.now() + ms * PATIENCE; ;) { if (await g(s, `!!(${f})`).catch(() => false)) return true; if (Date.now() > end) return false; await s.page.waitForTimeout(80); } }
/** Server-side shortcut for crossing the city; the walk itself is covered by the movement story. */
/** Moves a player at once. A step the page had already sent can undo it, so this looks again and repeats it if needed. */
export async function put(s: Story, p: Player, x: number, z: number, yaw = 0, y = 0): Promise<void> {
  const c = s.w.ctx.hub.clients.get(p.id)!, zone = c.zone;
  for (let i = 0; i < 5; i++) { c.pose = [x, y, z, yaw]; c.near.clear(); c.budget = 20; s.w.ctx.hub.send(p.id, { t: 'fix', pose: [x, y, z, yaw], reason: 'test' }); await settle(s, 600); if (c.zone !== zone || Math.hypot(c.pose[0] - x, c.pose[2] - z) < 2) return; }
}
/** Holds the walk key while steering straight for a point. */
export async function walkTo(s: Story, x: number, z: number, near = 1, ms = 15000): Promise<boolean> {
  await s.page.evaluate(([X, Z]) => { const g = (window as Any).vv.game; (window as Any).steer = setInterval(() => { g.camYaw = Math.atan2(-(X - g.pos.x), -(Z - g.pos.z)); }, 50); }, [x, z]); await s.page.keyboard.down('ShiftLeft'); await s.page.keyboard.down('KeyW');
  const ok = await until(s, `Math.hypot(game.pos.x-(${x}),game.pos.z-(${z}))<${near}`, ms); await s.page.keyboard.up('KeyW'); await s.page.keyboard.up('ShiftLeft'); await s.page.evaluate(() => clearInterval((window as Any).steer)); return ok;
}
