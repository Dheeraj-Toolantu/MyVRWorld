import { drawPreview, thumb } from '../gfx/thumbs.ts';
import { ICONS } from './icons.ts';
import { ui } from './ui.ts';
import type { Btn, Card, Post, W } from './widgets.ts';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: (Node | string | null | false | undefined)[]): HTMLElementTagNameMap[K] { const e = document.createElement(tag); if (cls) e.className = cls; for (const k of kids) if (k) e.append(k); return e; }
export function icon(name: string, cls = 'ic'): SVGElement { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), q = document.createElementNS('http://www.w3.org/2000/svg', 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true'); q.setAttribute('d', ICONS[name] ?? ''); s.append(q); return s; }
function button(b: Btn): HTMLElement {
  const e = el('button', `btn ${b.kind ?? 'plain'}${b.busy ? ' busy' : ''}`, b.icon ? icon(b.icon) : null, el('span', '', b.busy ? 'Working…' : b.label)); e.type = 'button'; if (b.id) e.dataset.id = b.id; e.dataset.label = b.label; if (b.name) { e.setAttribute('aria-label', b.name); e.title = b.name; }
  if (b.off) { e.disabled = true; e.title = b.off; const w = el('span', 'offwrap', e, el('small', '', b.off)); return w; }
  if (!b.busy) e.onclick = b.on; return e;
}
const inner = (c: Card): Node[] => {
  const pic = c.thumb ? el('span', 'pic') : c.icon ? el('span', 'pic icon', icon(c.icon)) : c.swatch ? el('span', 'pic sw') : null;
  if (c.thumb && pic) { void thumb(c.thumb).then((v) => { const k = el('canvas'); k.width = k.height = 224; k.getContext('2d')!.drawImage(v, 0, 0); pic.replaceChildren(k); }); } if (c.swatch && pic && !c.thumb) pic.style.background = c.swatch;
  return [pic, el('span', 'txt', el('strong', '', c.title), c.sub ? el('span', 'sub', c.sub) : null, c.meta ? el('span', `meta ${c.tone ?? ''}`, c.meta) : null), c.badge ? el('span', `badge ${c.tone ?? ''}`, c.badge) : null].filter(Boolean) as Node[];
};
function cardEl(c: Card): HTMLElement {
  const main = c.on ? el('button', 'hit', ...inner(c)) : el('div', 'hit', ...inner(c)); if (c.on) { (main as HTMLButtonElement).type = 'button'; main.onclick = c.on; main.dataset.card = c.title; if (c.selected !== undefined) main.setAttribute('aria-pressed', String(c.selected)); }
  return el('div', `card${c.selected ? ' sel' : ''}${c.dim ? ' dim' : ''}`, main, c.actions?.length ? el('div', 'row', ...c.actions.map(button)) : null);
}
/** Videos outlive a redraw, so one that is playing keeps playing. */
const films = new Map<string, HTMLVideoElement>();
function film(w: Post): HTMLVideoElement {
  let v = films.get(w.video!); const on = !!v && !v.paused && !v.ended; if (!v) { for (const [k, o] of films) if (films.size > 12 && !o.isConnected) { o.removeAttribute('src'); o.load(); films.delete(k); } v = el('video'); v.controls = true; v.playsInline = true; v.loop = true; v.preload = 'none'; v.disablePictureInPicture = true; if (typeof w.photo === 'string') v.poster = w.photo; v.src = w.video!; v.setAttribute('aria-label', w.alt); v.onplay = () => { for (const o of films.values()) if (o !== v) o.pause(); }; films.set(w.video!, v); }
  if (on) requestAnimationFrame(() => { if (v!.isConnected) void v!.play().catch(() => {}); }); return v;
}
function postEl(w: Post): HTMLElement {
  let pic: HTMLElement; if (w.video) pic = film(w); else if (typeof w.photo !== 'string') { pic = w.photo; pic.setAttribute('role', 'img'); pic.setAttribute('aria-label', w.alt); } else { const i = el('img'); i.src = w.photo; i.alt = w.alt; i.loading = 'lazy'; i.draggable = false; i.onerror = () => { i.replaceWith(el('div', 'gone', 'This picture is no longer available.')); }; pic = i; }
  pic.style.aspectRatio = `${w.w} / ${w.h}`; const hold = el(w.on && !w.video ? 'button' : 'div', 'shot', pic); if (w.on && !w.video) { (hold as HTMLButtonElement).type = 'button'; hold.onclick = w.on; hold.setAttribute('aria-label', `Open ${w.alt}`); }
  return el('article', 'post', hold, w.text ? el('p', 'cap', w.text) : null, w.by || w.sub || w.badge ? el('div', 'from', el('span', '', w.by ? el('strong', '', w.by) : null, w.sub ? el('small', '', w.sub) : null), w.badge ? el('span', 'badge', w.badge) : null) : null, w.actions?.length ? el('div', 'row', ...w.actions.map(button)) : null);
}
let spins: (() => void)[] = [], spinTimer = 0, seq = 0;
export function draw(w: W): HTMLElement {
  switch (w.k) {
    case 'h': return el('h3', '', w.text); case 'p': return el('p', `note ${w.tone ?? ''}`, w.text); case 'btn': return button(w); case 'row': return el('div', 'row', ...w.items.map(button)); case 'card': return cardEl(w);
    case 'grid': { const g = el('div', 'grid', ...w.items.map(cardEl)); g.style.setProperty('--cols', String(w.cols ?? 2)); return g; }
    case 'stats': return el('dl', 'stats', ...w.items.flatMap(([a, b]) => [el('div', '', el('dt', '', a), el('dd', '', b))]));
    case 'bar': { const i = el('i'); i.style.width = `${Math.min(100, (w.have / Math.max(1, w.need)) * 100)}%`; return el('div', 'bar', el('span', '', w.label), el('b', '', w.text ?? `${w.have} / ${w.need}`), el('div', 'track', i)); }
    case 'toggle': { const c = el('input'); c.type = 'checkbox'; c.checked = w.value; c.setAttribute('role', 'switch'); c.onchange = () => w.on(c.checked); c.dataset.id = `t-${w.label}`; return el('label', 'toggle', el('span', '', w.label, w.note ? el('small', '', w.note) : null), c); }
    case 'choice': { const d = el('div', 'choice', ...w.options.map(([v, l]) => { const b = el('button', v === w.value ? 'on' : '', l); b.type = 'button'; b.setAttribute('aria-pressed', String(v === w.value)); b.onclick = () => w.on(v); b.dataset.id = `c-${w.label ?? ''}-${v}`; return b; })); return el('div', 'field', w.label ? el('span', 'lab', w.label) : null, d); }
    case 'range': { const r = el('input'), v = el('b', '', w.text(w.value)); r.type = 'range'; r.min = String(w.min); r.max = String(w.max); r.step = String(w.step); r.value = String(w.value); r.dataset.id = `r-${w.label}`; r.setAttribute('aria-label', w.label); r.oninput = () => { v.textContent = w.text(Number(r.value)); }; r.onchange = () => w.on(Number(r.value)); return el('label', 'field range', el('span', 'lab', w.label), v, r); }
    case 'input': { const i = el('input'), id = `f${++seq}`; i.id = id; i.type = w.type ?? 'text'; i.value = w.value; i.maxLength = w.max ?? 200; i.dataset.id = w.id; i.autocomplete = (w.auto ?? 'off') as AutoFill; i.oninput = () => w.on(i.value); i.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter' && w.enter) { e.preventDefault(); w.enter(); } if (e.key === 'Escape') i.blur(); }; const l = el('label', 'lab', w.label); l.htmlFor = id; return el('div', 'field', l, i, w.hint ? el('small', '', w.hint) : null); }
    case 'swatches': return el('div', 'field', el('span', 'lab', `${w.label}: ${w.names?.[w.value] ?? w.value + 1}`), el('div', 'swatches', ...w.colors.map((c, i) => { const b = el('button', i === w.value ? 'on' : ''); b.type = 'button'; b.style.background = c; b.setAttribute('aria-label', `${w.label} ${w.names?.[i] ?? i + 1}`); b.setAttribute('aria-pressed', String(i === w.value)); b.onclick = () => w.on(i); b.dataset.id = `s-${w.label}-${i}`; return b; })));
    case 'canvas': { const c = el('canvas', 'draw'); c.style.height = `${w.h}px`; c.setAttribute('role', 'img'); c.setAttribute('aria-label', w.label); requestAnimationFrame(() => { const q = Math.min(2, devicePixelRatio), b = c.getBoundingClientRect(), W = c.clientWidth; void b; c.width = W * q; c.height = w.h * q; const g = c.getContext('2d')!; g.scale(q, q); w.draw(g, W, w.h); }); if (w.click) { c.classList.add('clicky'); c.onclick = (e) => w.click!(e.offsetX / c.clientWidth, e.offsetY / c.clientHeight); } return c; }
    case 'preview': { const c = el('canvas', 'preview'); c.style.height = `${w.h}px`; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'Preview. Drag to turn.'); let d = false; c.onpointerdown = (e) => { d = true; c.setPointerCapture(e.pointerId); }; c.onpointerup = () => { d = false; }; c.onpointermove = (e) => { if (d) yaw += e.movementX * 0.012; }; spins.push(() => { if (!c.isConnected || !c.clientWidth) return; const q = Math.min(2, devicePixelRatio); if (c.width !== Math.round(c.clientWidth * q)) { c.width = Math.round(c.clientWidth * q); c.height = w.h * q; } drawPreview(w.spec, yaw, c); }); return c; }
    case 'post': return postEl(w);
    case 'loading': return el('div', 'loading', el('i'), el('span', '', w.text)); case 'log': { const l = el('div', 'log', ...w.items.map((m) => { const t = el('div', m.mine ? 'msg mine' : 'msg'); if (m.who) { const b = el('button', 'who', m.who); b.type = 'button'; if (m.on) b.onclick = m.on; else b.disabled = true; t.append(b); } t.append(el('span', '', m.text)); return t; })); requestAnimationFrame(() => { l.scrollTop = l.scrollHeight; }); return l; }
  }
}
let yaw = 0.35;
/** The phone: one panel whose content follows the navigation stack. */
export function mountPanel(root: HTMLElement): void {
  let last = '', held = false, stale = false; const panel = el('section', 'panel');
  // a redraw between press and release would swap the button out from under the pointer, so it waits
  panel.addEventListener('pointerdown', () => { held = true; }); const free = () => { if (held) setTimeout(() => { held = false; if (stale) { stale = false; render(); } }); }; addEventListener('pointerup', free); addEventListener('pointercancel', free); addEventListener('blur', free);
  panel.setAttribute('role', 'dialog'); root.append(panel);
  const render = () => {
    if (held) { stale = true; return; } const s = ui.current(), key = ui.top ? `${ui.stack.length}:${ui.top.id}:${ui.top.arg}` : ''; panel.hidden = !s || document.body.classList.contains('vr'); document.body.classList.toggle('panel-open', !!s); clearInterval(spinTimer); spins = []; if (!s) { panel.replaceChildren(); last = ''; return; }
    const f = document.activeElement as HTMLInputElement | null, id = panel.contains(f) ? f?.dataset.id ?? (f?.dataset.card ? `card:${f.dataset.card}` : undefined) : undefined, sel = id && f && 'selectionStart' in f && f.type !== 'checkbox' && f.type !== 'range' ? [f.selectionStart, f.selectionEnd] : null, scroll = key === last ? panel.querySelector('.body')?.scrollTop ?? 0 : 0;
    panel.className = `panel${s.wide ? ' wide' : ''}${s.fixed ? ' fixed' : ''} s-${ui.top!.id}`; panel.setAttribute('aria-label', s.title);
    const head = el('header', '', !s.fixed && ui.stack.length > 1 ? iconBtn('back', 'Back', () => ui.back()) : null, el('div', 'ttl', el('h2', '', s.title), s.sub ? el('span', '', s.sub) : null), !s.fixed ? iconBtn('close', 'Close', () => ui.close()) : null), body = el('div', 'body', ...s.body.map(draw)); panel.replaceChildren(head, body); body.scrollTop = scroll;
    if (id) { const n = id.startsWith('card:') ? [...panel.querySelectorAll<HTMLElement>('[data-card]')].find((q) => q.dataset.card === id.slice(5)) : [...panel.querySelectorAll<HTMLElement>('[data-id]')].find((q) => q.dataset.id === id); n?.focus({ preventScroll: true }); if (sel && n instanceof HTMLInputElement) try { n.setSelectionRange(sel[0], sel[1]); } catch { /* not a text field */ } }
    else if (key !== last) { (panel.querySelector('[data-auto]') as HTMLElement | null)?.focus(); }
    if (spins.length) { const go = () => spins.forEach((q) => q()); requestAnimationFrame(go); spinTimer = window.setInterval(go, 50); } last = key;
  };
  ui.onDraw(render);
}
export function iconBtn(name: string, label: string, on: () => void): HTMLButtonElement { const b = el('button', 'iconbtn', icon(name)); b.type = 'button'; b.setAttribute('aria-label', label); b.title = label; b.onclick = on; return b; }
