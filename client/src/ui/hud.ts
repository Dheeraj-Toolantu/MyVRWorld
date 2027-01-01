import { COURSES, INTERIORS, districtAt } from '../../../shared/world.ts';
import { captionsTo } from '../core/audio.ts';
import { live } from '../core/net.ts';
import { keyLabel, settings } from '../core/settings.ts';
import { onStore, store } from '../core/store.ts';
import { game } from '../play/api.ts';
import { el, icon, iconBtn } from './dom.ts';
import { drawPeople, drawWorld, viewHere } from './worldmap.ts';
import { drawMap, route } from './map.ts';
import { ui } from './ui.ts';
import { vc } from './widgets.ts';

/** Live values the game loop writes and both the page HUD and the VR wrist display read. */
export const hud = { prompt: '', promptKey: '', speed: null as number | null, power: null as number | null, caption: '', captionUntil: 0, dialog: null as { who: string; line: string; until: number } | null, place: '' };
export function say(text: string, ms = 2600): void { hud.caption = text; hud.captionUntil = Date.now() + ms; }
captionsTo((t) => say(t));

/** Street and neighbourhood, looked up again after a few steps. */
let named = { x: 1e9, z: 0, zone: '', text: '' };
function realName(): string { const g = game.geo, p = game.cityPose(); if (!g) return 'Travelling…'; if (named.zone !== game.zone || Math.hypot(p.x - named.x, p.z - named.z) > 6) named = { x: p.x, z: p.z, zone: game.zone, text: [g.streetName(p.x, p.z, 45), g.district(p.x, p.z)].filter(Boolean).join(', ') || 'Real World' }; return named.text; }
export function placeName(): string {
  if (game.zone.startsWith('in:')) return INTERIORS[game.zone.slice(3)]?.name ?? '';
  if (game.zone.startsWith('home:')) return store.properties?.find((p) => p.id === game.zone.slice(5))?.name ?? 'Home';
  if (game.zone.startsWith('race:')) return 'Ridgeline Circuit';
  if (game.zone.startsWith('world:')) return realName();
  const p = game.cityPose(); return districtAt(p.x, p.z)?.name ?? 'Beacon City';
}
const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** What the player is doing right now, most urgent first. */
export function activity(): { title: string; lines: string[]; quit?: 'job' | 'course' | 'cab' } | null {
  const t = live.now();
  if (store.course) { const c = store.course, d = COURSES.find((q) => q.id === c.id)!; return { title: d.name, lines: [t < c.startedAt ? `Starting in ${Math.ceil((c.startedAt - t) / 1000)}` : `${clock(c.endsAt - t)} left`, `Gate ${Math.min(c.next + 1, c.total)} of ${c.total}`], quit: 'course' }; }
  if (store.job) { const j = store.job; return { title: j.name, lines: [`${j.ticket ? 'Order' : 'Stop'} ${Math.min(j.step + 1, j.total)} of ${j.total}, earned ${vc(j.earned)}`, ...(j.ticket ? [j.ticket.name] : []), ...(j.target ? [`${j.target.what}: ${j.target.name}`, `${Math.round(Math.hypot(j.target.x - game.cityPose().x, j.target.z - game.cityPose().z))} m away`] : []), `${clock(j.endsAt - t)} left in the shift`], quit: 'job' }; }
  if (store.cab) { const c = store.cab; return { title: `Cab to ${c.destination}`, lines: [c.status === 'arriving' ? `Arrives in ${clock(c.readyAt - t)}` : c.status === 'waiting' ? 'Waiting for you at the kerb' : `${clock((c.endsAt ?? t) - t)} to go`, `Fare ${vc(c.fare)}`], quit: 'cab' }; }
  return null;
}
export function mission(): { name: string; step: string; done: boolean } | null {
  const l = store.missions?.missions ?? [], m = l.find((q: { status: string }) => q.status === 'active'), c = l.find((q: { status: string }) => q.status === 'completed');
  if (c) return { name: c.name, step: 'Complete. Claim your reward.', done: true };
  if (m) { const o = m.objectives.find((q: { have: number; need: number }) => q.have < q.need); return { name: m.name, step: o ? `${o.label}${o.need > 1 ? ` (${o.have}/${o.need})` : ''}` : 'Almost there', done: false }; }
  return l.some((q: { status: string }) => q.status === 'available') ? { name: 'Choose a mission', step: 'New missions are available', done: false } : null;
}
/** Direction to the waypoint in radians relative to where the player looks, and the distance. */
export function bearing(): { angle: number; metres: number; name: string } | null { const real = game.zone.startsWith('world:'), w = real ? game.pin : game.waypoint; if (!w) return null; const p = game.cityPose(), a = Math.atan2(-(w.x - p.x), -(w.z - p.z)) - p.yaw; return { angle: Math.atan2(Math.sin(a), Math.cos(a)), metres: real ? Math.hypot(w.x - p.x, w.z - p.z) : route()?.metres ?? 0, name: w.name }; }

export function mountHud(root: HTMLElement): { update(): void } {
  const top = el('button', 'hud-me'), miss = el('button', 'hud-mission'), act = el('div', 'hud-act'), mapBox = el('div', 'hud-map'), map = el('canvas'), where = el('div', 'hud-where'), prompt = el('div', 'hud-prompt'), cap = el('div', 'hud-cap'), dialog = el('div', 'hud-dialog'), toasts = el('div', 'hud-toasts'), chat = el('div', 'hud-chat'), log = el('div', 'hud-log'), input = el('input'), speed = el('div', 'hud-speed'), power = el('div', 'hud-power', el('i'), el('b')), net = el('div', 'hud-net', 'Reconnecting to the city…'), count = el('div', 'hud-count');
  top.type = miss.type = 'button'; top.onclick = () => ui.root('profile'); miss.onclick = () => ui.root('missions'); toasts.setAttribute('aria-live', 'polite'); cap.setAttribute('aria-live', 'polite');
  map.width = map.height = 400; map.setAttribute('role', 'img'); map.setAttribute('aria-label', 'Mini map'); const mapBtn = el('button', 'mapbtn', map); mapBtn.type = 'button'; mapBtn.setAttribute('aria-label', 'Open city map'); mapBtn.onclick = () => ui.root('map'); const credit = el('div', 'hud-credit', '© OpenStreetMap'); credit.hidden = true; mapBox.append(mapBtn, credit, where);
  const bar = el('nav', 'hud-bar', iconBtn('bag', 'Phone', () => ui.root('phone')), iconBtn('chat', 'Chat', () => openChat()), iconBtn('smile', 'Emotes', () => ui.root('emotes')), iconBtn('gear', 'Menu', () => ui.only('pause'))), vr = el('button', 'hud-vr', icon('headset'), 'Enter VR'); vr.type = 'button'; vr.onclick = () => void game.enterVr(); bar.prepend(vr);
  input.maxLength = 240; input.placeholder = 'Say something to people nearby'; input.setAttribute('aria-label', 'Chat message'); input.hidden = true; chat.append(log, input);
  const openChat = () => { if (!store.me?.privacy.publicChat) { ui.state('soct', 'friends').set('chat', false); ui.root('social'); return; } input.hidden = false; document.exitPointerLock?.(); input.focus(); }, shut = () => { input.hidden = true; input.value = ''; input.blur(); };
  input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { const t = input.value.trim(); if (t) live.send({ t: 'chat', ch: 'public', text: t }); shut(); } if (e.key === 'Escape') shut(); }; addEventListener('vv-chat', openChat);
  root.append(top, miss, act, mapBox, bar, prompt, cap, dialog, toasts, chat, speed, power, net, count);
  ui.onToast(() => { toasts.replaceChildren(...ui.toasts.map((t) => el('div', `toast ${t.kind}`, icon(t.kind === 'good' ? 'check' : t.kind === 'warn' ? 'bell' : 'chat'), el('div', '', el('strong', '', t.title), t.text ? el('span', '', t.text) : null)))); });
  const drawLog = () => { const l = store.chat.filter((m) => Date.now() - m.at < 30000 && m.ch !== 'system').slice(-5); log.replaceChildren(...l.map((m) => { const b = el('button', 'who', m.name ?? ''); b.type = 'button'; b.onclick = () => m.from && ui.root('player', m.from); return el('div', '', b, ` ${m.ch === 'dm' ? '(private) ' : m.ch === 'party' ? '(party) ' : ''}${m.text}`); })); };
  onStore((k) => { if (k === 'chat') drawLog(); }); setInterval(drawLog, 5000);
  const set = (e: HTMLElement, t: string) => { if (e.textContent !== t) e.textContent = t; }, show = (e: HTMLElement, v: boolean) => { if (e.hidden === v) e.hidden = !v; }; let actKey = '', promptKey = '', dlg = '', n = 0, mk = '', tk = '';
  return { update() {
    n++; const me = store.me, m = mission(), a = activity(), now = Date.now(); show(net, !live.connected); show(vr, game.vrSupported); root.classList.toggle('editing', game.editing);
    const nk = me ? `${me.name}|${me.level}|${me.balance}` : ''; if (nk !== tk) { tk = nk; top.replaceChildren(...(me ? [el('b', '', `Level ${me.level}`), el('span', 'vc', vc(me.balance))] : [])); }
    const k = m ? `${m.name}|${m.step}` : ''; if (k !== mk) { mk = k; miss.replaceChildren(...(m ? [icon(m.done ? 'star' : 'flag'), el('div', '', el('strong', '', m.name), el('span', '', m.step))] : [])); miss.classList.toggle('done', !!m?.done); } show(miss, !!m);
    const ak = a ? `${a.title}|${a.lines.join('|')}|${JSON.stringify(store.job?.ticket)}` : ''; show(act, !!a);
    if (ak !== actKey) { const btn = act.querySelector('button'), same = a && actKey.split('|')[0] === a.title; actKey = ak; if (a) { const list = el('div', 'lines', ...a.lines.map((l) => el('span', '', l))), t = store.job?.ticket, steps = t ? el('ol', '', ...t.seq.map((s, i) => el('li', i < t.done ? 'done' : i === t.done ? 'now' : '', stationName(s)))) : null; const q = same && btn ? btn : Object.assign(el('button', 'btn quiet', a.quit === 'cab' ? 'Details' : a.quit === 'job' ? 'End shift' : 'Leave course'), { type: 'button', onclick: () => dispatchEvent(new CustomEvent('vv-quit', { detail: a.quit })) }); act.replaceChildren(el('strong', '', a.title), list, ...(steps ? [steps] : []), q); } }
    const cd = store.course ? Math.ceil((store.course.startedAt - live.now()) / 1000) : 0; show(count, cd > 0 || (!!store.course && live.now() - store.course.startedAt < 900)); set(count, cd > 0 ? String(cd) : 'Go');
    const pk = hud.prompt + hud.promptKey; show(prompt, !!hud.prompt && !ui.isOpen); if (pk !== promptKey) { promptKey = pk; prompt.replaceChildren(el('kbd', '', hud.promptKey), el('span', '', hud.prompt)); }
    show(cap, settings.captions && now < hud.captionUntil); set(cap, hud.caption); const d = hud.dialog && now < hud.dialog.until ? hud.dialog : null; show(dialog, !!d); if (d && dlg !== d.line) { dlg = d.line; dialog.replaceChildren(el('strong', '', d.who), el('span', '', d.line)); }
    show(speed, hud.speed !== null); if (hud.speed !== null) set(speed, `${Math.round(Math.abs(hud.speed) * 3.6)} km/h`); show(power, hud.power !== null); if (hud.power !== null) (power.firstChild as HTMLElement).style.height = `${hud.power * 100}%`;
    if (n % 6 === 0 && !document.body.classList.contains('vr')) { const real = game.zone.startsWith('world:'), city = real || game.zone.startsWith('city') || game.zone.startsWith('race'); show(mapBtn, city); show(credit, real); if (real) { const g = map.getContext('2d')!, v = viewHere(0.75); if (v) { g.save(); g.scale(2, 2); drawWorld(g, 200, 200, v, false); drawPeople(g, 200, 200, v, store.job?.target); g.restore(); } } else if (city) { const g = map.getContext('2d')!, p = game.cityPose(); g.save(); g.scale(2, 2); drawMap(g, 200, 200, { cx: p.x, cz: p.z, s: 1.35, mini: true }); g.restore(); } const b = bearing(); set(where, b && city ? `${b.name}, ${Math.round(b.metres)} m` : placeName()); }
  } };
}
import { JOBS } from '../../../shared/world.ts';
export const stationName = (id: string): string => { const j = JOBS.find((q) => q.id === store.job?.job); return (j?.kind === 'stations' && j.stations.find((s) => s.id === id)?.label) || id; };
void keyLabel;
