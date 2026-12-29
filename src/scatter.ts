import { EDGES, TRACK, main, onTrack, stationAt, type Timeline } from './track';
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
  const x = X0 + rnd() * W, y = Y0 + rnd() * H, d = roadDist(x, y, 0);
  if (d < 6.5) continue;
  const f = fbm(x / 95, y / 95, 3) + (d < 60 ? 0.12 : 0) + (x < 480 && y < 520 ? 0.25 : 0) + (x > 1120 && x < 1480 && y > 780 && y < 1040 ? 0.2 : 0);
  if (f < -0.02 + rnd() * 0.22) continue;
  const n = normal(x, y, 0, 3), z = height(x, y, 0);
  if (n[2] < 0.72 || z > 1690) continue;
  if (x > 660 && x < 1130 && y > 930) continue; // dam en stuwmeer
  if (river(x, y)[0] < 16) continue;
  const kind = (rnd() * 4) | 0;
  const s = 0.75 + rnd() * 0.65, rot = rnd() * 6.28;
  TREES.push({ x, y, z: z - 0.25, s, rot, kind, r: bendy(kind, s) ? 0 : 0.4 }); // jonge boompjes rijd je omver
}
for (let k = 0; k < 40000 && ROCKS.length < 1500; k++) {
  const e = EDGES[(rnd() * EDGES.length) | 0], i = (rnd() * e.n) | 0, st = stationAt(e, i);
  if (st > 3480 && st < 3870) continue;
  const o = (rnd() < 0.5 ? -1 : 1) * (e.wP[i] / 2 + 2.2 + rnd() * rnd() * 34), x = e.x[i] - e.ty[i] * o, y = e.y[i] + e.tx[i] * o;
  const d = Math.min(roadDist(x, y, 0), roadDist(x, y, 1)); if (d < 2) continue;
  const s = d < 5 ? 0.25 + rnd() * 0.45 : 0.5 + rnd() * rnd() * 2.6;
  ROCKS.push({ x, y, z: height(x, y, 0) - s * 0.15, s, rot: rnd() * 6.28, kind: rnd() < 0.5 ? 0 : 1, r: s > 0.6 ? s * 0.8 : 0 });
}
for (let i = 0; i < main.n; i += 13) for (const sg of [-1, 1]) {
  const o = sg * (Math.max(main.wP[i], main.wF[i]) / 2 + 1.1), x = main.x[i] - main.ty[i] * o, y = main.y[i] + main.tx[i] * o;
  if (Math.min(roadDist(x, y, 0), roadDist(x, y, 1)) < 0.5 || (stationAt(main, i) > 3550 && stationAt(main, i) < 3835)) continue;
  MARKERS.push({ x, y, z: height(x, y, 0), s: 1, rot: Math.atan2(main.ty[i], main.tx[i]), kind: sg > 0 ? 1 : 0, r: 0 });
}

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
