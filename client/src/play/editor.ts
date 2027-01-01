import * as THREE from 'three';
import { checkLayout, type LayoutItem } from '../../../shared/layout.ts';
import { HOME_SHELLS, type HomeShell } from '../../../shared/world.ts';
import { play } from '../core/audio.ts';
import { net } from '../core/net.ts';
import { load, store } from '../core/store.ts';
import { furniture, furnitureMeta } from '../gfx/furniture.ts';
import { ui, screens } from '../ui/ui.ts';
import { btn, grid, h, p, row, type Btn } from '../ui/widgets.ts';

export type Placed = LayoutItem & { item: string };
const GRID = 0.25, WALL_Y = 1.4;
/** Furniture in the home the player is standing in. Anyone sees it; only the holder can start editing. */
export class Editor {
  group = new THREE.Group(); items: Placed[] = []; version = 0; id = ''; shell: HomeShell = 'studio'; active = false; held: string | null = null; problem: string | null = null;
  private past: string[] = []; private future: string[] = []; private saved = '[]'; private meshes = new Map<string, THREE.Group>(); private token = 0;
  private marker = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.45, depthWrite: false })); private lines: THREE.GridHelper | null = null;
  onChange: () => void = () => {};
  constructor() { this.marker.visible = false; this.marker.renderOrder = 2; this.group.add(this.marker); }

  async load(id: string, shell: HomeShell): Promise<void> {
    this.clear(); this.id = id; this.shell = shell; const k = this.token;
    try { const r = await net.get(`/properties/${id}/layout`); if (k !== this.token) return; this.items = r.items; this.version = r.version; this.saved = JSON.stringify(this.items); await this.sync(); } catch { /* an empty room is still usable */ }
  }
  clear(): void { this.token++; this.stop(); for (const m of this.meshes.values()) m.removeFromParent(); this.meshes.clear(); this.items = []; this.past = []; this.future = []; this.saved = '[]'; this.version = 0; this.id = ''; }
  /** Brings the 3D objects in line with the list. */
  private async sync(): Promise<void> {
    const k = this.token;
    for (const [inv, m] of this.meshes) if (!this.items.some((i) => i.inv === inv)) { m.removeFromParent(); this.meshes.delete(inv); }
    await Promise.all(this.items.map(async (i) => {
      let m = this.meshes.get(i.inv);
      if (!m) { m = new THREE.Group(); this.meshes.set(i.inv, m); this.group.add(m); const g = await furniture(i.item).catch(() => null); if (k !== this.token) return; if (g) m.add(g); }
      this.pose(i);
    }));
    this.onChange();
  }
  private pose(i: Placed): void { const m = this.meshes.get(i.inv); if (!m) return; m.position.set(i.x, i.y ?? 0, i.z); m.rotation.y = (i.r * Math.PI) / 2; }
  get dirty(): boolean { return JSON.stringify(this.items) !== this.saved; }
  get heldItem(): Placed | undefined { return this.items.find((i) => i.inv === this.held); }
  private check(): void { this.problem = checkLayout(this.shell, this.items.map((i) => ({ ...i, meta: furnitureMeta(i.item)!, name: nameOf(i) }))); }

  async start(): Promise<void> {
    await load('inventory', true); this.active = true; this.past = []; this.future = []; const s = HOME_SHELLS[this.shell], n = Math.max(s.w, s.d);
    this.lines = new THREE.GridHelper(n, n * 2, '#1f7a78', '#8fa9a8'); const m = this.lines.material as THREE.Material; m.transparent = true; m.opacity = 0.35; this.lines.position.y = 0.012; this.lines.scale.set(s.w / n, 1, s.d / n); this.group.add(this.lines);
    this.check(); ui.only('decorate'); play('good', false);
  }
  stop(): void { this.active = false; this.held = null; this.marker.visible = false; if (this.lines) { this.lines.removeFromParent(); this.lines.geometry.dispose(); (this.lines.material as THREE.Material).dispose(); this.lines = null; } if (ui.top?.id === 'decorate') ui.force(); }
  private remember(): void { this.past.push(JSON.stringify(this.items)); if (this.past.length > 60) this.past.shift(); this.future = []; }
  private step(from: string[], to: string[]): void { const s = from.pop(); if (!s) return; to.push(JSON.stringify(this.items)); this.items = JSON.parse(s); this.held = null; this.marker.visible = false; this.check(); void this.sync(); play('click', false); ui.redraw(); }
  undo(): void { this.step(this.past, this.future); } redo(): void { this.step(this.future, this.past); }
  get canUndo(): boolean { return this.past.length > 0; } get canRedo(): boolean { return this.future.length > 0; }

  add(inv: string, item: string): void { if (this.held) return; this.remember(); const m = furnitureMeta(item)!, s = HOME_SHELLS[this.shell]; this.items.push({ inv, item, x: 0, z: m.layer === 'wall' ? -s.d / 2 + m.d / 2 : 0, r: 0, ...(m.layer === 'wall' ? { y: WALL_Y } : {}) }); this.held = inv; this.check(); void this.sync(); this.mark(); play('click', false); ui.redraw(); }
  pick(inv: string): void { this.remember(); this.held = inv; this.mark(); play('click', false); ui.redraw(); }
  drop(): void { this.check(); if (this.problem) { play('bad', false); ui.redraw(); return; } this.held = null; this.marker.visible = false; play('place', false); ui.redraw(); this.onChange(); }
  remove(): void { if (!this.held) return; this.items = this.items.filter((i) => i.inv !== this.held); this.held = null; this.marker.visible = false; this.check(); void this.sync(); play('click', false); ui.redraw(); }
  rotate(): void { const i = this.heldItem; if (!i || furnitureMeta(i.item)!.layer === 'wall') return; i.r = (i.r + 1) % 4; this.moveTo(i.x, i.z); play('click', false); }
  /** Keyboard and panel nudging, so decorating never depends on a mouse. */
  nudge(dx: number, dz: number): void { const i = this.heldItem; if (!i) return; if (furnitureMeta(i.item)!.layer === 'wall') { const side = i.r % 2 === 1; this.moveTo(side ? i.x : i.x + dx * GRID, side ? i.z + dz * GRID : i.z, true); } else this.moveTo(i.x + dx * GRID, i.z + dz * GRID); ui.redraw(); }
  private moveTo(x: number, z: number, keepWall = false): void {
    const i = this.heldItem; if (!i) return; const m = furnitureMeta(i.item)!, s = HOME_SHELLS[this.shell], snap = (v: number) => Math.round(v / GRID) * GRID, c = THREE.MathUtils.clamp;
    if (m.layer === 'wall') {
      const gaps = [z + s.d / 2, x + s.w / 2, s.d / 2 - z, s.w / 2 - x]; if (!keepWall) i.r = gaps.indexOf(Math.min(...gaps)); const along = (v: number, l: number) => c(snap(v), -l / 2 + m.w / 2, l / 2 - m.w / 2);
      i.y ??= WALL_Y; if (i.r % 2) { i.x = (i.r === 1 ? -1 : 1) * (s.w / 2 - m.d / 2); i.z = along(z, s.d); } else { i.z = (i.r === 0 ? -1 : 1) * (s.d / 2 - m.d / 2); i.x = along(x, s.w); }
    } else { const w = i.r % 2 ? m.d : m.w, d = i.r % 2 ? m.w : m.d; i.x = c(snap(x), -s.w / 2 + w / 2, s.w / 2 - w / 2); i.z = c(snap(z), -s.d / 2 + d / 2, s.d / 2 - d / 2); }
    this.pose(i); const was = this.problem; this.check(); this.mark(); if (was !== this.problem) ui.redraw();
  }
  private mark(): void { const i = this.heldItem; this.marker.visible = !!i; if (!i) return; const m = furnitureMeta(i.item)!; this.marker.scale.set((i.r % 2 ? m.d : m.w) + 0.1, 1, (i.r % 2 ? m.w : m.d) + 0.1); this.marker.position.set(i.x, 0.02, i.z); (this.marker.material as THREE.MeshBasicMaterial).color.set(this.problem ? '#d4553a' : '#2f9f6a'); }
  /** Mouse or controller ray: carries the held piece across the floor or walls. */
  aim(ray: THREE.Ray): void { if (!this.held) return; const v = new THREE.Vector3(); if (ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), v) && v.distanceTo(ray.origin) < 40) this.moveTo(v.x, v.z); }
  press(ray: THREE.Ray): void {
    if (this.held) { this.drop(); return; }
    const hits = new THREE.Raycaster(ray.origin, ray.direction).intersectObjects([...this.meshes.values()], true), o = hits[0]?.object;
    for (const [inv, m] of this.meshes) { let q: THREE.Object3D | null = o ?? null; while (q) { if (q === m) { this.pick(inv); return; } q = q.parent; } }
  }
  async save(): Promise<void> {
    if (this.held) this.drop(); if (this.held) return;
    const r = await net.put(`/properties/${this.id}/layout`, { baseVersion: this.version, items: this.items.map(({ inv, x, z, r: q, y }) => ({ inv, x, z, r: q, ...(y === undefined ? {} : { y }) })) });
    this.version = r.version; this.saved = JSON.stringify(this.items); await load('inventory', true); ui.toast('good', 'Home saved', `Version ${r.version}. Visitors will see it next time they come in.`);
  }
  async revert(): Promise<void> { this.items = JSON.parse(this.saved); this.held = null; this.past = []; this.future = []; this.check(); this.marker.visible = false; await this.sync(); }
}
const nameOf = (i: { item: string }) => store.catalogue?.find((c) => c.id === i.item)?.name ?? 'This item';
export const editor = new Editor();

screens.decorate = () => {
  const e = editor, held = e.heldItem, placed = new Set(e.items.map((i) => i.inv)), spare = (store.inventory ?? []).filter((i) => i.category === 'home' && !placed.has(i.id) && (!i.placedIn || i.placedIn === e.id)), groups = new Map<string, typeof spare>();
  for (const i of spare) groups.set(i.itemId, [...(groups.get(i.itemId) ?? []), i]);
  const leave = () => (e.dirty ? ui.confirm({ title: 'Leave without saving?', lines: [['Unsaved changes', 'Will be lost']], label: 'Leave', danger: true, run: async () => { await e.revert(); }, done: () => e.stop() }) : e.stop());
  const nud = (l: string, x: number, z: number): Btn => btn(l, () => e.nudge(x, z));
  return { title: 'Decorate', sub: `${e.items.length} of ${HOME_SHELLS[e.shell].maxItems} items placed`, fixed: true, body: [
    ...(held ? [h(nameOf(held)), p(e.problem ?? 'Click to place it. R turns it.', e.problem ? 'warn' : 'good'), row(btn('Place here', () => e.drop(), { kind: 'primary', off: e.problem ? 'Does not fit here' : false }), btn('Turn', () => e.rotate()), btn('Put away', () => e.remove(), { kind: 'danger' })), row(nud('Left', -1, 0), nud('Right', 1, 0), nud('Back', 0, -1), nud('Forward', 0, 1))] : [p('Click furniture in the room to move it, or pick something below.')]),
    row(btn('Undo', () => e.undo(), { off: e.canUndo ? false : 'Nothing to undo' }), btn('Redo', () => e.redo(), { off: e.canRedo ? false : 'Nothing to redo' })), ...ui.errors(),
    row(ui.act('Save', () => e.save(), { kind: 'primary', off: e.held ? 'Place the item first' : e.dirty ? false : 'No changes' }), btn('Finish', leave)),
    h('In storage'), ...(groups.size ? [grid([...groups].map(([id, l]) => ({ title: nameOf({ item: id }), thumb: id, badge: l.length > 1 ? `× ${l.length}` : undefined, dim: !!held, on: () => e.add(l[0].id, id) })), 2)] : [p('Nothing in storage. Buy furniture in the Shopping app or at Nestwell Home.')])] };
};
