import { game as api } from './play/api.ts';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import './style.css';
import * as THREE from 'three';
import { ApiError, net } from './core/net.ts';
import { settings } from './core/settings.ts';
import { store } from './core/store.ts';
import { Stage } from './gfx/stage.ts';
import { Game } from './play/game.ts';
import { mountPanel } from './ui/dom.ts';
import { afterSignIn } from './ui/screens.ts';
import { ui } from './ui/ui.ts';

const text = document.getElementById('boot-text')!, boot = document.getElementById('boot')!;
let reports = 0;
function report(kind: 'crash' | 'webgl', message: string, stack?: string): void {
  if (reports++ > 5 || !net.token) return;
  void net.post('/client-events', { kind, message: message.slice(0, 300), stack: stack?.slice(0, 2000), quality: settings.quality, vr: document.body.classList.contains('vr') }).catch(() => {});
}
addEventListener('error', (e) => report('crash', e.message, e.error?.stack));
addEventListener('unhandledrejection', (e) => report('crash', String(e.reason?.message ?? e.reason), e.reason?.stack));

async function main(): Promise<void> {
  const canvas = document.getElementById('view') as HTMLCanvasElement; let stage: Stage;
  try { stage = new Stage(canvas); } catch { text.textContent = 'This device or browser cannot show 3D graphics (WebGL 2 is needed). Try a current version of Chrome, Edge, Firefox or Safari.'; return; }
  stage.setQuality(settings.quality); mountPanel(document.getElementById('ui')!);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); report('webgl', 'context lost'); ui.toast('warn', 'The graphics driver restarted', 'Please reload the page. Your progress is saved.'); });
  await Promise.all([document.fonts.load('500 20px "Figtree Variable"'), document.fonts.load('700 20px "Bricolage Grotesque Variable"')]).catch(() => {});
  const game = new Game(stage); if (localStorage.getItem('vv.debug')) Object.assign(window, { vv: { game, api, stage, ui, store } });
  text.textContent = 'Painting the sky'; await stage.loadSky().catch(() => {});
  await game.build((t) => { text.textContent = t; });
  const clock = new THREE.Timer(); clock.connect(document);
  stage.renderer.setAnimationLoop((t) => { clock.update(t); const dt = Math.min(0.25, clock.getDelta()); game.update(dt, clock.getElapsed()); stage.renderer.render(stage.scene, stage.camera); });
  // the tutorial's "open your phone" step is the only progress the page itself reports, once
  let told = false; ui.onDraw(() => { if (told || ui.top?.id !== 'phone') return; told = true; void net.post('/me/seen', { what: 'phone.open' }).catch(() => { told = false; }); });
  if (net.hasSession) { text.textContent = 'Finding your place in the city'; try { await net.renew(); if (net.hasSession) await afterSignIn(); else ui.only('welcome'); } catch (e) { ui.only('welcome'); ui.toast('warn', e instanceof ApiError ? e.message : 'Could not sign you in.'); } } else ui.only('welcome');
  boot.classList.add('gone'); setTimeout(() => boot.remove(), 700);
}
void main().catch((e) => { text.textContent = 'The city could not be loaded. Please reload the page.'; console.error(e); report('crash', String(e?.message ?? e), e?.stack); });
