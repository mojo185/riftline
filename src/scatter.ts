import { EDGES, TRACK, edgeById, main, mainAt, onTrack, stationAt, type Timeline } from './track';
import { CELL, NX, NY, X0, Y0, fbm, height, normal, river, roadDist } from './terrain';

/** Vaste plekken voor bomen en rotsen. Zelfde wereld voor iedereen, dus ook voor de botsingen. */
export interface Prop { x: number; y: number; z: number; s: number; rot: number; kind: number; r: number; /** Alleen in deze tijdlijn. */ t?: Timeline }
let seed = 4242;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

export const TREES: Prop[] = [], ROCKS: Prop[] = [], MARKERS: Prop[] = [];
/** Pilaren (kind 0) en containerblokken (kind 1) midden op de weg in de stad. */
export const PILLARS: Prop[] = [];

export const bendy = (kind: number, s: number) => kind > 1 && s < 1.05;

const W = (NX - 1) * CELL, H = (NY - 1) * CELL;
function mountain() {
for (let k = 0; k < 60000 && TREES.length < 9500; k++) {
  const x = X0 + rnd() * W, y = Y0 + rnd() * H, d = roadDist(x, y, 0), d1 = roadDist(x, y, 1);
  if (d < 6.5) continue;
  const f = fbm(x / 95, y / 95, 3) + (d < 60 ? 0.12 : 0) + (x < 480 && y < 520 ? 0.25 : 0) + (x > 1120 && x < 1480 && y > 780 && y < 1040 ? 0.2 : 0);
  if (f < -0.02 + rnd() * 0.22) continue;
  const n = normal(x, y, 0, 3), z = height(x, y, 0);
  if (n[2] < 0.72 || z > 1690) continue;
  if (x > 660 && x < 1130 && y > 930) continue; // dam en stuwmeer
  if (river(x, y)[0] < 16) continue;
  const kind = (rnd() * 4) | 0;
  const s = 0.75 + rnd() * 0.65, rot = rnd() * 6.28;
  const p = { x, y, z: z - 0.25, s, rot, kind, r: bendy(kind, s) ? 0 : 0.4 }, z1 = height(x, y, 1); // jonge boompjes rijd je omver
  // Waar de tijden van elkaar verschillen staat de boom per tijd op zijn eigen hoogte, of alleen in het heden.
  if (d1 < 6.5) TREES.push({ ...p, t: 0 }); else if (Math.abs(z1 - z) > 0.5) TREES.push({ ...p, t: 0 }, { ...p, z: z1 - 0.25, t: 1 }); else TREES.push(p);
}
for (let k = 0; k < 40000 && ROCKS.length < 1500; k++) {
  const e = EDGES[(rnd() * EDGES.length) | 0], i = (rnd() * e.n) | 0, st = stationAt(e, i);
  if (st > 3480 && st < 3870) continue;
  const o = (rnd() < 0.5 ? -1 : 1) * (e.wP[i] / 2 + 2.2 + rnd() * rnd() * 34), x = e.x[i] - e.ty[i] * o, y = e.y[i] + e.tx[i] * o;
  const d = Math.min(roadDist(x, y, 0), roadDist(x, y, 1)); if (d < 2) continue; const z = height(x, y, 0), z1 = height(x, y, 1);
  const s = d < 5 ? 0.25 + rnd() * 0.45 : 0.5 + rnd() * rnd() * 2.6;
  const p = { x, y, z: z - s * 0.15, s, rot: rnd() * 6.28, kind: rnd() < 0.5 ? 0 : 1, r: s > 0.6 ? s * 0.8 : 0 }; if (Math.abs(z1 - z) > 0.5) ROCKS.push({ ...p, t: 0 }, { ...p, z: z1 - s * 0.15, t: 1 }); else ROCKS.push(p);
}
for (const b of TRACK.rifts) {
  const e = edgeById.get(b.lane)!, i = e.cut! - 2, o = mainAt(b.out); barrier(TRACK.portals.find((p) => p.id === b.lane)!.block, e.x[i], e.y[i], Math.atan2(e.ty[i], e.tx[i]), 0);
  barrier(b.end, main.x[o], main.y[o], Math.atan2(main.ty[o], main.tx[o]), 1);
  if (b.air) { const a = edgeById.get(b.air)!; let j = 0; while (j < a.n - 1 && stationAt(a, j) < b.out) j++; barrier(b.end, a.x[j], a.y[j], Math.atan2(a.ty[j], a.tx[j]), 1); }
}
for (let i = 0; i < main.n; i += 13) for (const sg of [-1, 1]) {
  const o = sg * (Math.max(main.wP[i], main.wF[i]) / 2 + 1.1), x = main.x[i] - main.ty[i] * o, y = main.y[i] + main.tx[i] * o;
  if (Math.min(roadDist(x, y, 0), roadDist(x, y, 1)) < 0.5 || (stationAt(main, i) > 3550 && stationAt(main, i) < 3835)) continue;
  MARKERS.push({ x, y, z: height(x, y, 0), s: 1, rot: Math.atan2(main.ty[i], main.tx[i]), kind: sg > 0 ? 1 : 0, r: 0 });
}

}
/** Rotswand of bosrand recht achter een scheur: zonder de scheur rijd je je hier te pletter. In het heden echt hard, in de andere tijd alleen beeld, want daar komt niemand voorbij de eindscheur. */
function barrier(kind: 'tower' | 'cliff' | 'forest', x: number, y: number, dir: number, t: Timeline) {
  const c = Math.cos(dir), s = Math.sin(dir), at = (a: number, l: number): [number, number] => [x + c * a - s * l, y + s * a + c * l], free = (p: [number, number], r: number) => t === 1 || roadDist(p[0], p[1], 0) > r, z0 = height(x, y, t), W = t ? 30 : 24;
  if (kind === 'cliff') for (let row = 0; row < 4; row++) for (let l = -W; l <= W; l += 9) {
    const q = at(13 + row * 4.5 + Math.abs(l) * -0.12, l + (row % 2) * 4.5), k = 1.15 + rnd() * 0.5 + row * 0.12; if (!free(q, 7 + row)) continue;
    ROCKS.push({ x: q[0], y: q[1], z: Math.max(height(q[0], q[1], t) - 1.5, z0 - 2 + row * 5.5), s: k, rot: dir + Math.PI / 2 + (rnd() - 0.5) * 0.7 + (rnd() < 0.5 ? Math.PI : 0), kind: 2, r: 0, t });
  } else for (let a = 9; a < 34; a += 2.6) for (let l = -W; l <= W; l += 2.8) {
    const q = at(a + (rnd() - 0.5) * 2, l + (rnd() - 0.5) * 2.2), kind = rnd() < 0.7 ? 0 : 1, k = 0.95 + rnd() * 0.5; if (!free(q, 3)) continue;
    TREES.push({ x: q[0], y: q[1], z: height(q[0], q[1], t) - 0.25, s: k, rot: rnd() * 6.28, kind, r: t ? 0 : 0.4, t });
  }
  if (!t) for (let l = -W; l <= W; l += 3) { const q = at(13, l); if (free(q, 3)) PILLARS.push({ x: q[0], y: q[1], z: height(q[0], q[1], 0) + 4, s: 0, rot: 0, kind: 0, r: 1.9, t: 0 }); }
}
function town() {
  for (const [a, b, t] of TRACK.median) {
    const kind = t === 2 ? 1 : 0, gap = kind ? 40 : 15;
    for (let st = a; st < b; st += gap) { const i = Math.round((st / main.to) * (main.n - 1)), rot = Math.atan2(main.ty[i], main.tx[i]), x = main.x[i], y = main.y[i], z = height(x, y, 0);
      if (!kind) PILLARS.push({ x, y, z, s: 1, rot, kind, r: 0.55, t: 0 }); else for (const o of [-4.8, -2.4, 0, 2.4, 4.8]) PILLARS.push({ x: x + Math.cos(rot) * o, y: y + Math.sin(rot) * o, z, s: o ? 0 : 1, rot, kind, r: 1.25 }); }
  }
}

const GC = 20, grid = new Map<number, Prop[]>();
onTrack(() => {
  seed = 4242; TREES.length = ROCKS.length = MARKERS.length = PILLARS.length = 0; grid.clear(); if (TRACK.city) town(); else mountain();
  for (const p of [...TREES, ...ROCKS, ...PILLARS]) if (p.r > 0) { const k = Math.floor(p.x / GC) * 4096 + Math.floor(p.y / GC); const l = grid.get(k); if (l) l.push(p); else grid.set(k, [p]); }
});
export function solidsNear(x: number, y: number, f: (p: Prop) => void) {
  const cx = Math.floor(x / GC), cy = Math.floor(y / GC);
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = grid.get((cx + a) * 4096 + cy + b); if (l) for (const p of l) f(p); }
}
