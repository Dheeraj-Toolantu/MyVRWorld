import type { FurnitureMeta } from './catalogue.ts';
import { HOME_SHELLS, type HomeShell } from './world.ts';

export interface LayoutItem { inv: string; x: number; z: number; r: number; y?: number }
/** Pure placement rules, shared by the server, which decides, and the editor, which shows problems while you drag. Returns a problem or null. */
export function checkLayout(shell: HomeShell, items: (LayoutItem & { meta: FurnitureMeta; name: string })[]): string | null {
  const s = HOME_SHELLS[shell], EPS = 0.02;
  if (items.length > s.maxItems) return `This home holds up to ${s.maxItems} items.`;
  const boxes = items.map((i) => {
    const side = i.r % 2 === 1, w = side ? i.meta.d : i.meta.w, d = side ? i.meta.w : i.meta.d;
    return { ...i, minX: i.x - w / 2, maxX: i.x + w / 2, minZ: i.z - d / 2, maxZ: i.z + d / 2 };
  });
  for (const b of boxes) {
    if (b.minX < -s.w / 2 - EPS || b.maxX > s.w / 2 + EPS || b.minZ < -s.d / 2 - EPS || b.maxZ > s.d / 2 + EPS) return `${b.name} is outside the room.`;
    if (b.meta.layer === 'wall') {
      const near = Math.min(b.minX + s.w / 2, s.w / 2 - b.maxX, b.minZ + s.d / 2, s.d / 2 - b.maxZ);
      if (near > 0.12) return `${b.name} must hang on a wall.`;
    } else if (b.meta.layer === 'solid' && b.maxZ > s.d / 2 - 1.1 && b.minX < 0.7 && b.maxX > -0.7) return `${b.name} blocks the door.`;
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.meta.layer !== b.meta.layer) continue;
    if (a.minX < b.maxX - EPS && a.maxX > b.minX + EPS && a.minZ < b.maxZ - EPS && a.maxZ > b.minZ + EPS) return `${a.name} overlaps ${b.name}.`;
  }
  return null;
}
