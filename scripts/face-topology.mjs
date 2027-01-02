/** Writes client/src/gfx/face-topology.json from the tracker's list of edges: triangles that all face the same way, the outline of the face, and the eye and mouth openings. */
import fs from 'node:fs';
import { FaceLandmarker } from '@mediapipe/tasks-vision';
const e = FaceLandmarker.FACE_LANDMARKS_TESSELATION, tris = [], at = new Map(), key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`), edges = (t) => [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]];
for (let i = 0; i < e.length; i += 3) { const s = [...new Set([e[i], e[i + 1], e[i + 2]].flatMap((q) => [q.start, q.end]))]; if (s.length !== 3) throw new Error('the edges are no longer listed by triangle'); tris.push(s); }
tris.forEach((t, i) => { for (const [a, b] of edges(t)) at.set(key(a, b), [...(at.get(key(a, b)) ?? []), i]); });
// neighbours walk a shared edge in opposite directions
const done = new Set([0]), todo = [0]; while (todo.length) { const t = tris[todo.pop()]; for (const [a, b] of edges(t)) for (const n of at.get(key(a, b))) if (!done.has(n)) { if (edges(tris[n]).some(([p, q]) => p === a && q === b)) tris[n].reverse(); done.add(n); todo.push(n); } }
if (done.size !== tris.length) throw new Error('the face is not one surface');
const next = new Map(tris.flatMap((t) => edges(t).filter(([a, b]) => at.get(key(a, b)).length === 1))), loops = []; while (next.size) { const l = [next.keys().next().value]; for (let n; (n = next.get(l.at(-1))) !== l[0]; ) l.push(n); l.forEach((q) => next.delete(q)); loops.push(l); }
const oval = loops.find((l) => l.includes(10) && l.includes(152));
fs.writeFileSync(new URL('../client/src/gfx/face-topology.json', import.meta.url), `${JSON.stringify({ tris: tris.flat(), oval, holes: loops.filter((l) => l !== oval) })}\n`); console.log(tris.length, 'triangles, loops of', loops.map((l) => l.length).join(', '));
