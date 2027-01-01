/** Plays the built game in a real browser against a real server: npm run build && npm run test:e2e [-- storyName ...] */
import { open, story } from './kit.ts';
import { STORIES } from './stories.ts';
const want = process.argv.slice(2).filter((a) => !a.startsWith('-')), list = Object.entries(STORIES).filter(([n]) => !want.length || want.includes(n)), { w, browser } = await open(), width = Number(process.env.E2E_PARALLEL ?? 3), queue = [...list], done: { name: string; ok: boolean }[] = [];
await Promise.all(Array.from({ length: width }, async () => { for (let n = queue.shift(); n; n = queue.shift()) done.push(...(await story(n[0], w, browser, n[1].run, n[1])).results); }));
await browser.close(); await w.close(); const bad = done.filter((r) => !r.ok).length; console.log(`\n${done.length - bad} of ${done.length} checks passed`); process.exit(bad ? 1 : 0);
