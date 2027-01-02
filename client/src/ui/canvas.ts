import { drawPreview, thumb } from '../gfx/thumbs.ts';
import { drawIcon } from './icons.ts';
import { ui } from './ui.ts';
import type { Btn, Card, Post, W } from './widgets.ts';

export const PW = 1024, PH = 1180;
const INK = '#14212b', PAPER = '#f7f4ec', TEAL = '#1f7a78', AMBER = '#f2b632', RED = '#b93c26', HEAD = 110, PAD = 36;
interface Hit { x: number; y: number; w: number; h: number; on: (u: number, v: number) => void; fixed?: boolean }
type G = CanvasRenderingContext2D;
const font = (px: number, w = 500, head = false) => `${w} ${px}px "${head ? 'Bricolage Grotesque' : 'Figtree'} Variable", sans-serif`;

/** Draws the same screens as the page, large enough to read on a panel in VR, and answers a laser pointer. */
export class PanelUi {
  canvas = document.createElement('canvas'); scroll = 0; height = 0; dirty = true; live = false; private g: G; private hits: Hit[] = []; private key = ''; private pics = new Map<string, HTMLCanvasElement>(); private typing: Extract<W, { k: 'input' }> | null = null; private caps = false; private cursor: [number, number] | null = null; private yaw = 0.35;
  constructor() { this.canvas.width = PW; this.canvas.height = PH; this.g = this.canvas.getContext('2d')!; ui.onDraw(() => { this.dirty = true; }); }
  get open(): boolean { return ui.isOpen; }
  move(x: number, y: number): void { const o = this.cursor; if (!o || Math.hypot(o[0] - x, o[1] - y) > 3) { this.cursor = [x, y]; this.dirty = true; } }
  out(): void { if (this.cursor) { this.cursor = null; this.dirty = true; } }
  wheel(d: number): void { const s = Math.max(0, Math.min(this.height - (PH - HEAD - (this.typing ? 420 : 0)), this.scroll + d)); if (s !== this.scroll) { this.scroll = s; this.dirty = true; } }
  press(x: number, y: number): boolean { for (const h of [...this.hits].reverse()) if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h && (h.fixed || y > HEAD)) { h.on((x - h.x) / h.w, (y - h.y) / h.h); this.dirty = true; return true; } return false; }

  private rr(x: number, y: number, w: number, h: number, r: number, fill?: string, stroke?: string, lw = 3): void { const g = this.g; g.beginPath(); g.roundRect(x, y, w, h, r); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); } }
  private text(s: string, x: number, y: number, w: number, px: number, color = INK, weight = 500, head = false, draw = true): number {
    const g = this.g, lh = px * 1.32; g.font = font(px, weight, head); g.textAlign = 'left'; g.textBaseline = 'alphabetic'; let n = 0;
    for (const para of String(s).split('\n')) { let line = ''; for (const word of para.split(' ')) { const t = line ? `${line} ${word}` : word; if (g.measureText(t).width > w && line) { if (draw) { g.fillStyle = color; g.fillText(line, x, y + n * lh + px); } n++; line = word; } else line = t; } if (draw) { g.fillStyle = color; g.fillText(line, x, y + n * lh + px, w); } n++; }
    return n * lh;
  }
  private over(x: number, y: number, w: number, h: number): boolean { const c = this.cursor; return !!c && c[1] > HEAD && c[0] >= x && c[0] <= x + w && c[1] >= y && c[1] <= y + h; }
  private button(b: Btn, x: number, y: number, w: number): number {
    const off = b.off, k = b.kind ?? 'plain', h = 76, bg = off ? '#ddd9cd' : k === 'primary' ? TEAL : k === 'danger' ? '#fbe3dc' : k === 'quiet' ? 'transparent' : '#ffffff', fg = off ? '#6c6f70' : k === 'primary' ? '#ffffff' : k === 'danger' ? RED : INK;
    this.rr(x, y, w, h, 18, bg, off ? undefined : this.over(x, y, w, h) ? AMBER : k === 'primary' ? TEAL : '#c9c4b5', this.over(x, y, w, h) ? 6 : 3); const g = this.g, label = b.busy ? 'Working…' : b.label; g.font = font(30, 650); g.fillStyle = fg; g.textAlign = 'center'; g.fillText(label, x + w / 2, y + 48, w - 24);
    if (!off && !b.busy) this.hits.push({ x, y, w, h, on: () => b.on() }); return off ? h + this.text(off, x + 6, y + h + 4, w - 12, 23, '#5c6468') + 6 : h;
  }
  private buttons(l: Btn[], x: number, y: number, w: number): number { this.g.font = font(30, 650); let cx = x, cy = y, rowH = 0; for (const b of l) { this.g.font = font(30, 650); const bw = Math.min(w, Math.max(150, this.g.measureText(b.label).width + 64)); if (cx + bw > x + w && cx > x) { cx = x; cy += rowH + 14; rowH = 0; } rowH = Math.max(rowH, this.button(b, cx, cy, bw)); cx += bw + 14; } return cy + rowH - y; }
  private pic(id: string): HTMLCanvasElement | undefined { const c = this.pics.get(id); if (!c) void thumb(id).then((v) => { this.pics.set(id, v); this.dirty = true; }); return c; }
  private card(c: Card, x: number, y: number, w: number, tall: boolean): number {
    const g = this.g, icon = tall ? Math.min(150, w - 30) : 96, hasPic = !!(c.thumb || c.icon || c.swatch), tx = tall || !hasPic ? x + 22 : x + icon + 36, tw = tall ? w - 44 : x + w - 24 - tx - (c.badge ? 130 : 0);
    const measure = (d: boolean, y0: number) => { let q = y0; q += this.text(c.title, tx, q, tw, 30, c.dim ? '#5c6468' : INK, 650, false, d); if (c.sub) q += this.text(c.sub, tx, q + 2, tw, 25, '#4b565c', 500, false, d) + 2; if (c.meta) q += this.text(c.meta, tx, q + 2, tw, 25, c.tone === 'good' ? '#23724b' : '#4b565c', 550, false, d) + 2; if (tall && c.badge) q += this.text(c.badge, tx, q + 2, tw, 24, c.tone === 'good' ? '#23724b' : '#8a5a00', 700, false, d); return q - y0; };
    const th = measure(false, 0), head = tall ? (hasPic ? icon + 20 : 18) + th + 18 : Math.max(hasPic ? icon + 28 : 0, th + 36), start = this.hits.length; let H = head; if (c.actions?.length) { const keep = this.hits.length; const a = this.buttons(c.actions, x + 20, -99999, w - 40); this.hits.length = keep; H += a + 20; } void start;
    this.rr(x, y, w, H, 22, '#ffffff', c.selected ? TEAL : c.on && this.over(x, y, w, head) ? AMBER : '#dcd7c9', c.selected || (c.on && this.over(x, y, w, head)) ? 6 : 2);
    if (hasPic) { const px = tall ? x + (w - icon) / 2 : x + 16, py = y + 14; if (c.thumb) { const im = this.pic(c.thumb); this.rr(px, py, icon, icon, 16, '#ece7da'); if (im) g.drawImage(im, px, py, icon, icon); } else if (c.icon) { this.rr(px + (tall ? 20 : 0), py + (tall ? 20 : 0), icon - (tall ? 40 : 0), icon - (tall ? 40 : 0), 24, c.swatch ?? '#e4eeec'); drawIcon(g, c.icon, px + icon * 0.24, py + icon * 0.24, icon * 0.52, c.swatch ? '#ffffff' : TEAL); } else this.rr(px, py, icon, icon, 16, c.swatch); }
    measure(true, tall ? y + (hasPic ? icon + 20 : 14) : y + 16); if (c.badge && !tall) { g.font = font(23, 650); const bw = Math.min(200, g.measureText(c.badge).width + 30); this.rr(x + w - bw - 16, y + 16, bw, 40, 20, c.tone === 'good' ? '#d9efe2' : '#f6e6bd'); g.fillStyle = INK; g.textAlign = 'center'; g.fillText(c.badge, x + w - 16 - bw / 2, y + 44, bw - 16); }
    if (c.on) this.hits.push({ x, y, w, h: head, on: () => c.on!() }); if (c.actions?.length) this.buttons(c.actions, x + 20, y + head, w - 40); return H;
  }
  private shots = new Map<string, HTMLImageElement>(); private films = new Map<string, HTMLVideoElement>();
  private post(w: Post, x: number, y: number, W2: number): number {
    const g = this.g, pw = W2 - 40, k = Math.min(pw / w.w, 640 / w.h), iw = w.w * k, ih = w.h * k, tx = x + 30, tw = W2 - 60; let im: CanvasImageSource | undefined; if (typeof w.photo !== 'string') im = w.photo; else { let i = this.shots.get(w.photo); if (!i) { if (this.shots.size > 40) this.shots.clear(); i = new Image(); i.onload = () => { this.dirty = true; }; i.src = w.photo; this.shots.set(w.photo, i); } if (i.complete && i.naturalWidth) im = i; }
    const film = w.video ? this.films.get(w.video) : undefined, seen = y < PH && y + ih > HEAD; if (film && !film.paused) { if (seen) this.live = true; else film.pause(); } if (film && film.readyState > 1) im = film;
    const words = (d: boolean, y0: number) => { let q = y0; if (w.text) q += this.text(w.text, tx, q, tw, 31, INK, 600, false, d) + 8; if (w.by) q += this.text(w.by, tx, q, tw - (w.badge ? 190 : 0), 27, INK, 650, false, d); if (w.sub) q += this.text(w.sub, tx, q, tw, 24, '#4b565c', 500, false, d); return q - y0; };
    const th = words(false, 0), keep = this.hits.length, ah = w.actions?.length ? this.buttons(w.actions, x + 20, -99999, pw) + 18 : 0; this.hits.length = keep; const H = ih + 20 + (th ? th + 26 : 20) + ah, on = (w.on || w.video) && this.over(x, y, W2, ih + 20);
    this.rr(x, y, W2, H, 14, '#ffffff', on ? AMBER : '#dcd7c9', on ? 6 : 2); g.fillStyle = '#1b242a'; g.fillRect(x + 20, y + 20, pw, ih); if (im) g.drawImage(im, x + 20 + (pw - iw) / 2, y + 20, iw, ih);
    if (w.video && (!film || film.paused)) { const cx = x + W2 / 2, cy = y + 20 + ih / 2; g.beginPath(); g.arc(cx, cy, 58, 0, 7); g.fillStyle = 'rgba(20,33,43,.75)'; g.fill(); g.beginPath(); g.moveTo(cx - 18, cy - 28); g.lineTo(cx + 32, cy); g.lineTo(cx - 18, cy + 28); g.fillStyle = '#fff'; g.fill(); }
    words(true, y + ih + 34); if (w.badge && w.by) { g.font = font(23, 650); g.textAlign = 'right'; g.fillStyle = '#8a5a00'; g.fillText(w.badge, x + W2 - 30, y + H - ah - 22, 200); }
    if (w.video) this.hits.push({ x, y, w: W2, h: ih + 20, on: () => { let f = this.films.get(w.video!); if (!f) { f = document.createElement('video'); f.playsInline = true; f.loop = true; f.src = w.video!; this.films.set(w.video!, f); } if (f.paused) { for (const o of this.films.values()) o.pause(); void f.play().catch(() => {}); } else f.pause(); this.dirty = true; } }); else if (w.on) this.hits.push({ x, y, w: W2, h: ih + 20, on: w.on });
    if (ah) this.buttons(w.actions!, x + 20, y + H - ah, pw); return H;
  }
  private widget(w: W, x: number, y: number, W2: number): number {
    const g = this.g;
    switch (w.k) {
      case 'h': return this.text(w.text, x, y + 10, W2, 38, INK, 700, true) + 12;
      case 'p': { const warn = w.tone === 'warn', good = w.tone === 'good'; if (warn || good) { const h = this.text(w.text, 0, 0, W2 - 48, 28, INK, 550, false, false); this.rr(x, y, W2, h + 30, 16, warn ? '#fbe3dc' : '#d9efe2'); this.text(w.text, x + 24, y + 12, W2 - 48, 28, warn ? '#7d2413' : '#174f34', 550); return h + 30; } return this.text(w.text, x, y, W2, 28, w.tone === 'soft' ? '#5c6468' : '#33424b'); }
      case 'btn': return this.button(w, x, y, W2); case 'row': return this.buttons(w.items, x, y, W2); case 'card': return this.card(w, x, y, W2, false);
      case 'grid': { const n = Math.min(3, w.cols ?? 2), cw = (W2 - 16 * (n - 1)) / n; let cy = y; for (let i = 0; i < w.items.length; i += n) { const hs = w.items.slice(i, i + n).map((c, j) => this.card(c, x + j * (cw + 16), cy, cw, true)); cy += Math.max(...hs) + 16; } return cy - y - 16; }
      case 'stats': { let cy = y; for (const [a, b] of w.items) { const lh = Math.max(this.text(b, 0, 0, W2 * 0.56, 29, INK, 650, false, false), 38); this.text(a, x + 4, cy + 8, W2 * 0.4, 27, '#5c6468'); this.text(b, x + W2 * 0.43, cy + 7, W2 * 0.56, 29, INK, 650); cy += lh + 18; g.fillStyle = '#dcd7c9'; g.fillRect(x, cy - 3, W2, 2); } return cy - y; }
      case 'bar': { this.text(w.label, x, y, W2 * 0.65, 27); g.font = font(27, 650); g.textAlign = 'right'; g.fillStyle = INK; g.fillText(w.text ?? `${w.have} / ${w.need}`, x + W2, y + 27); this.rr(x, y + 44, W2, 18, 9, '#dcd7c9'); this.rr(x, y + 44, Math.max(18, W2 * Math.min(1, w.have / Math.max(1, w.need))), 18, 9, TEAL); return 66; }
      case 'toggle': { const h = Math.max(70, this.text(w.label, x, y + 6, W2 - 140, 29, INK, 600) + (w.note ? this.text(w.note, x, y + 46, W2 - 140, 24, '#5c6468') : 0) + 14); this.rr(x + W2 - 112, y + 8, 108, 56, 28, w.value ? TEAL : '#aeb2ae', this.over(x, y, W2, h) ? AMBER : undefined, 5); g.beginPath(); g.arc(x + W2 - (w.value ? 34 : 84), y + 36, 22, 0, 7); g.fillStyle = '#fff'; g.fill(); this.hits.push({ x, y, w: W2, h, on: () => w.on(!w.value) }); return h; }
      case 'choice': { let cy = y; if (w.label) cy += this.text(w.label, x, cy, W2, 26, '#4b565c', 600) + 6; let cx = x; for (const [v, l] of w.options) { g.font = font(28, 600); const bw = g.measureText(l).width + 44; if (cx + bw > x + W2 && cx > x) { cx = x; cy += 76; } const on = v === w.value; this.rr(cx, cy, bw, 64, 32, on ? INK : '#ffffff', this.over(cx, cy, bw, 64) ? AMBER : on ? INK : '#c9c4b5', this.over(cx, cy, bw, 64) ? 6 : 3); g.fillStyle = on ? '#fff' : INK; g.textAlign = 'center'; g.font = font(28, 600); g.fillText(l, cx + bw / 2, cy + 42); this.hits.push({ x: cx, y: cy, w: bw, h: 64, on: () => w.on(v) }); cx += bw + 10; } return cy + 64 - y; }
      case 'range': { this.text(w.label, x, y, W2 * 0.6, 28, INK, 600); g.font = font(28, 650); g.textAlign = 'right'; g.fillStyle = INK; g.fillText(w.text(w.value), x + W2, y + 28); const step = (d: number) => w.on(Math.max(w.min, Math.min(w.max, Number((w.value + d * w.step).toFixed(4))))); const k = (w.value - w.min) / (w.max - w.min); this.button({ k: 'btn', label: '–', on: () => step(-1) }, x, y + 46, 90); this.button({ k: 'btn', label: '+', on: () => step(1) }, x + W2 - 90, y + 46, 90); const sx = x + 120, sw = W2 - 240; this.rr(sx, y + 76, sw, 16, 8, '#dcd7c9'); this.rr(sx, y + 76, Math.max(16, sw * k), 16, 8, TEAL); g.beginPath(); g.arc(sx + sw * k, y + 84, 22, 0, 7); g.fillStyle = TEAL; g.fill(); this.hits.push({ x: sx, y: y + 50, w: sw, h: 70, on: (u) => w.on(Number((w.min + Math.round((u * (w.max - w.min)) / w.step) * w.step).toFixed(4))) }); return 128; }
      case 'input': { let cy = y + this.text(w.label, x, y, W2, 26, '#4b565c', 600) + 6; const on = this.typing?.id === w.id; this.rr(x, cy, W2, 76, 16, '#fff', on ? TEAL : '#c9c4b5', on ? 6 : 3); g.font = font(30); g.textAlign = 'left'; g.fillStyle = w.value ? INK : '#767d80'; const v = w.type === 'password' ? '•'.repeat(w.value.length) : w.value; g.fillText(v ? v + (on ? '|' : '') : on ? '|' : 'Point here and press to type', x + 22, cy + 49, W2 - 44); this.hits.push({ x, y: cy, w: W2, h: 76, on: () => { this.typing = w; } }); cy += 82; if (w.hint) cy += this.text(w.hint, x, cy, W2, 23, '#5c6468'); return cy - y; }
      case 'swatches': { let cy = y + this.text(`${w.label}: ${w.names?.[w.value] ?? w.value + 1}`, x, y, W2, 26, '#4b565c', 600) + 8, cx = x; w.colors.forEach((c, i) => { if (cx + 72 > x + W2) { cx = x; cy += 84; } this.rr(cx, cy, 68, 68, 34, c, i === w.value ? INK : this.over(cx, cy, 68, 68) ? AMBER : '#c9c4b5', i === w.value ? 8 : 4); this.hits.push({ x: cx, y: cy, w: 68, h: 68, on: () => w.on(i) }); cx += 82; }); return cy + 72 - y; }
      case 'canvas': { const k = 1.35, h = w.h * k; g.save(); g.beginPath(); g.roundRect(x, y, W2, h, 20); g.clip(); g.translate(x, y); g.scale(k, k); w.draw(g, W2 / k, w.h); g.restore(); if (w.click) this.hits.push({ x, y, w: W2, h, on: (u, v) => w.click!(u, v) }); return h; }
      case 'preview': { const h = 420; this.rr(x, y, W2, h, 20, '#dfe7e4'); if (y < PH && y + h > HEAD) { this.live = true; drawPreview(w.spec, this.yaw, { g, x: x + (W2 - h) / 2, y, w: h, h }, 0.1); } return h; }
      case 'post': return this.post(w, x, y, W2);
      case 'loading': return this.text(w.text, x, y + 30, W2, 30, '#5c6468') + 40;
      case 'log': { let cy = y; for (const m of w.items.slice(-8)) { const s = m.who ? `${m.who}: ${m.text}` : m.text, h = this.text(s, 0, 0, W2 - 40, 28, INK, 500, false, false) + 24; this.rr(x, cy, W2, h, 16, m.mine ? '#d5e8e6' : '#ffffff'); this.text(s, x + 20, cy + 8, W2 - 40, 28); if (m.on) this.hits.push({ x, y: cy, w: W2, h, on: () => m.on!() }); cy += h + 8; } return cy - y; }
    }
  }
  private keyboard(): void {
    const t = this.typing!; const rows = ['1234567890', 'qwertyuiop', 'asdfghjkl-', 'zxcvbnm_.!'], top = PH - 420, kw = (PW - 60) / 10; this.rr(0, top, PW, 420, 0, '#dfe3df');
    const set = (v: string) => { const m = t.max ?? 200; t.value = v.slice(0, m); t.on(t.value); }, key = (label: string, x: number, y: number, w: number, on: () => void, main = false) => { this.rr(x, y, w - 8, 70, 12, main ? TEAL : '#ffffff', this.over(x, y, w - 8, 70) ? AMBER : '#b9beb9', this.over(x, y, w - 8, 70) ? 6 : 2); const g = this.g; g.font = font(32, 600); g.textAlign = 'center'; g.fillStyle = main ? '#fff' : INK; g.fillText(label, x + (w - 8) / 2, y + 46); this.hits.push({ x, y, w: w - 8, h: 70, on, fixed: true }); };
    this.hits.push({ x: 0, y: top, w: PW, h: 420, on: () => {}, fixed: true }); rows.forEach((r, j) => [...r].forEach((c, i) => { const l = this.caps ? c.toUpperCase() : c; key(l, 30 + i * kw, top + 14 + j * 78, kw, () => set(t.value + l)); }));
    const y = top + 14 + 4 * 78; key(this.caps ? 'abc' : 'ABC', 30, y, kw * 1.4, () => { this.caps = !this.caps; }); key('Space', 30 + kw * 1.4, y, kw * 3.6, () => set(`${t.value} `)); key('Delete', 30 + kw * 5, y, kw * 2, () => set(t.value.slice(0, -1))); key('Done', 30 + kw * 7, y, kw * 3, () => { this.typing = null; t.enter?.(); ui.redraw(); }, true);
  }
  /** Returns true when the texture needs uploading. */
  paint(): boolean {
    if (!this.dirty && !this.live) return false; this.dirty = false; if (this.live) this.yaw += 0.05; this.live = false; const s = ui.current(), g = this.g; if (!s) { for (const f of this.films.values()) f.pause(); return false; } const key = `${ui.stack.length}:${ui.top!.id}:${ui.top!.arg}`; if (key !== this.key) { this.key = key; for (const f of this.films.values()) f.pause(); this.scroll = 0; this.typing = null; }
    this.hits = []; g.fillStyle = PAPER; g.fillRect(0, 0, PW, PH); let y = HEAD + 24 - this.scroll; if (this.typing) { const t = s.body.find((w) => w.k === 'input' && w.id === this.typing!.id) as typeof this.typing | undefined; if (t) this.typing = t; else this.typing = null; }
    for (const w of s.body) y += this.widget(w, PAD, y, PW - PAD * 2) + 20; this.height = y + this.scroll - HEAD + 20;
    g.fillStyle = INK; g.fillRect(0, 0, PW, HEAD); const back = !s.fixed && ui.stack.length > 1; g.textAlign = 'left'; g.fillStyle = '#fff'; g.font = font(42, 700, true); g.fillText(s.title, back ? 120 : PAD, s.sub ? 52 : 68, PW - 260); if (s.sub) { g.font = font(26); g.fillStyle = '#d5dde0'; g.fillText(s.sub, back ? 120 : PAD, 90, PW - 260); }
    if (back) { drawIcon(g, 'back', 30, 25, 60, '#ffffff'); this.hits.push({ x: 0, y: 0, w: 110, h: HEAD, on: () => ui.back(), fixed: true }); } if (!s.fixed) { drawIcon(g, 'close', PW - 90, 25, 60, '#ffffff'); this.hits.push({ x: PW - 120, y: 0, w: 120, h: HEAD, on: () => ui.close(), fixed: true }); }
    const view = PH - HEAD; if (this.height > view) { const bh = Math.max(60, (view * view) / this.height); this.rr(PW - 14, HEAD + (this.scroll / (this.height - view)) * (view - bh), 8, bh, 4, '#9aa5a8'); } if (this.typing) this.keyboard();
    if (this.cursor) { g.beginPath(); g.arc(this.cursor[0], this.cursor[1], 11, 0, 7); g.fillStyle = AMBER; g.fill(); g.strokeStyle = INK; g.lineWidth = 4; g.stroke(); } return true;
  }
}
