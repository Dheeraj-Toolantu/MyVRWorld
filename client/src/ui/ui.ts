import { play } from '../core/audio.ts';
import { changed, explain, onStore } from '../core/store.ts';
import { btn, p, stats, vc, type Screen, type W } from './widgets.ts';

export interface Toast { id: number; kind: 'info' | 'good' | 'warn'; title: string; text?: string; at: number }
type Fn = (arg: string) => Screen;
export const screens: Record<string, Fn> = {};
/** Navigation, confirmation and feedback shared by every screen. */
class Ui {
  stack: { id: string; arg: string }[] = []; toasts: Toast[] = []; private seq = 0; private subs: (() => void)[] = []; private toastSubs: (() => void)[] = []; private frame = 0; private local = new Map<string, unknown>(); busy = ''; error = ''; onLeave = new Map<string, () => void>(); ask?: { title: string; lines: [string, string][]; note?: string; label: string; danger?: boolean; run: () => Promise<unknown>; done?: (r: unknown) => void };
  constructor() { onStore(() => this.redraw()); }
  get isOpen(): boolean { return this.stack.length > 0; }
  get top() { return this.stack.at(-1); }
  onDraw(f: () => void): void { this.subs.push(f); }
  onToast(f: () => void): void { this.toastSubs.push(f); }
  redraw(): void { if (!this.frame) this.frame = window.setTimeout(() => { this.frame = 0; for (const f of this.subs) f(); }, 0); }
  current(): Screen | null { const t = this.top; if (!t) return null; try { return screens[t.id](t.arg); } catch (e) { console.error(e); return { title: 'Not available', body: [p('This screen could not be drawn. Please go back and try again.', 'warn')] }; } }
  private left(id: string): void { this.onLeave.get(id)?.(); this.error = ''; }
  open(id: string, arg = ''): void { if (!screens[id]) return; if (this.top?.id === id && this.top.arg === arg) return; if (this.top) this.left(this.top.id); this.stack.push({ id, arg }); if (this.stack.length > 20) this.stack.shift(); play('click'); this.redraw(); }
  /** Starts a fresh stack, as the phone's home button does. */
  root(id: string, arg = ''): void { if (this.top) this.left(this.top.id); this.stack = id === 'phone' ? [{ id, arg }] : [{ id: 'phone', arg: '' }, { id, arg }]; play('click'); this.redraw(); }
  only(id: string, arg = ''): void { if (this.top) this.left(this.top.id); this.stack = [{ id, arg }]; this.redraw(); }
  back(): void { if (this.current()?.fixed) return; const t = this.stack.pop(); if (t) this.left(t.id); play('click'); this.redraw(); }
  close(): void { if (this.current()?.fixed) return; this.force(); }
  force(): void { if (this.top) this.left(this.top.id); this.stack = []; this.redraw(); }
  /** Small per-screen memory: filters, form fields, selected tabs. */
  state<T>(key: string, init: T): { get: T; set: (v: T, draw?: boolean) => void } { if (!this.local.has(key)) this.local.set(key, init); return { get: this.local.get(key) as T, set: (v, draw = true) => { this.local.set(key, v); if (draw) this.redraw(); } }; }
  forget(prefix: string): void { for (const k of [...this.local.keys()]) if (k.startsWith(prefix)) this.local.delete(k); }
  toast(kind: Toast['kind'], title: string, text?: string): void { this.toasts.push({ id: ++this.seq, kind, title, text, at: Date.now() }); if (this.toasts.length > 4) this.toasts.shift(); play(kind === 'good' ? 'good' : kind === 'warn' ? 'bad' : 'message', false); this.toastSubs.forEach((f) => f()); setTimeout(() => { this.toasts = this.toasts.filter((t) => Date.now() - t.at < 5900); this.toastSubs.forEach((f) => f()); }, 6000); }
  /** Runs an action with a busy state; failures stay on screen where the action was taken. */
  async run(name: string, f: () => Promise<unknown>, ok?: string): Promise<boolean> { if (this.busy) return false; this.busy = name; this.error = ''; this.redraw(); try { await f(); if (ok) this.toast('good', ok); return true; } catch (e) { this.error = explain(e); play('bad', false); if (!this.isOpen) this.toast('warn', this.error); return false; } finally { this.busy = ''; this.redraw(); } }
  confirm(ask: NonNullable<Ui['ask']>): void { this.ask = ask; this.open('confirm', ask.title); }
  /** Button whose action is a server call. */
  act(label: string, f: () => Promise<unknown>, o: Partial<ReturnType<typeof btn>> & { ok?: string } = {}): ReturnType<typeof btn> { return btn(label, () => void this.run(label, f, o.ok), { ...o, busy: this.busy === label, off: o.off || (this.busy && this.busy !== label ? 'Please wait' : false) }); }
  errors(): W[] { return this.error ? [p(this.error, 'warn')] : []; }
}
export const ui = new Ui();
screens.confirm = () => {
  const a = ui.ask!; if (!a) return { title: 'Confirm', body: [p('There is nothing to confirm.')] };
  return { title: a.title, sub: 'Check before you confirm', body: [stats(...a.lines), ...(a.note ? [p(a.note, 'soft')] : []), ...ui.errors(), { k: 'row', items: [btn('Cancel', () => ui.back()), ui.act(a.label, async () => { const r = await a.run() as { receipt?: { item: string; price: number; balance: number; at: string } } | undefined; ui.stack.pop(); if (r?.receipt) { play('coin'); receipt = { ...r.receipt, title: a.title }; ui.stack.push({ id: 'receipt', arg: '' }); } else play('good', false); a.done?.(r); changed('done'); }, { kind: a.danger ? 'danger' : 'primary', id: 'confirm' })] }] };
};
let receipt: { item: string; price: number; balance: number; at: string; title: string } | undefined;
screens.receipt = () => ({ title: 'Receipt', sub: receipt?.title, body: receipt ? [stats(['Item', receipt.item], ['Paid', vc(receipt.price)], ['Balance', vc(receipt.balance)], ['Time', new Date(receipt.at).toLocaleString()]), p('This is recorded in your Wallet history.', 'soft'), btn('Done', () => ui.back(), { kind: 'primary' })] : [p('No receipt to show.')] });
