import { LAP, MAIN, SIDE } from './trackdata';

export { LAP };
/** Tijdlijn: 0 = Present, 1 = Future. */
export type Timeline = 0 | 1;
export type SectionId = 'S4' | 'S6' | 'S10';

export interface Edge {
  id: string;
  kind: 'main' | 'side' | 'portal';
  from: number; // station waar de route begint
  to: number; // station waar ze weer samenkomt
  section?: SectionId;
  config?: 'A' | 'B';
  rough: [number, number];
  n: number;
  step: number;
  length: number;
  x: Float32Array;
  y: Float32Array;
  zP: Float32Array;
  zF: Float32Array;
  wP: Float32Array;
  wF: Float32Array;
  tx: Float32Array; // richting
  ty: Float32Array;
  curv: Float32Array; // kromming 1/m, links positief
}

interface P { x: number; y: number }

/** Centripetale Catmull-Rom door p1..p2. */
function cr(p0: P, p1: P, p2: P, p3: P, u: number): P {
  const d = (a: P, b: P) => Math.max(1e-4, Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)));
  const t1 = d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const t = t1 + (t2 - t1) * u;
  const L = (a: P, b: P, ta: number, tb: number): P => {
    const k = (t - ta) / (tb - ta);
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  };
  const a1 = L(p0, p1, 0, t1), a2 = L(p1, p2, t1, t2), a3 = L(p2, p3, t2, t3);
  return L(L(a1, a2, 0, t2), L(a2, a3, t1, t3), t1, t2);
}

/** Monotone interpolatie (PCHIP), zodat er tussen de punten geen kuilen ontstaan. */
export function pchip(xs: number[], ys: number[]): (x: number) => number {
  const n = xs.length;
  const h: number[] = [], d: number[] = [], m = new Array<number>(n).fill(0);
  for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; d[i] = (ys[i + 1] - ys[i]) / h[i]; }
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] > 0) {
      const a = 2 * h[i] + h[i - 1], b = h[i] + 2 * h[i - 1];
      m[i] = (a + b) / (a / d[i - 1] + b / d[i]);
    }
  }
  return (x) => {
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const t = Math.min(1, Math.max(0, (x - xs[i]) / h[i])), t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i] + (3 * t2 - 2 * t3) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
  };
}

interface Ctl extends P { zP: number; zF: number; wP: number; wF: number }

function sample(id: string, kind: Edge['kind'], pre: P, ctl: Ctl[], post: P, from: number, to: number, rough: [number, number], linearZ = false): Edge {
  // Dichte polyline, daarna gelijkmatig herbemonsterd.
  const raw: P[] = [], knots: number[] = [0];
  let acc = 0;
  raw.push({ x: ctl[0].x, y: ctl[0].y });
  const cum = [0];
  for (let i = 0; i < ctl.length - 1; i++) {
    const p0 = i ? ctl[i - 1] : pre, p3 = i + 2 < ctl.length ? ctl[i + 2] : post;
    for (let k = 1; k <= 48; k++) {
      const p = cr(p0, ctl[i], ctl[i + 1], p3, k / 48), q = raw[raw.length - 1];
      acc += Math.hypot(p.x - q.x, p.y - q.y);
      raw.push(p); cum.push(acc);
    }
    knots.push(acc);
  }
  const n = Math.max(2, Math.round(acc / 2)) + 1, step = acc / (n - 1);
  const f = () => new Float32Array(n);
  const e: Edge = { id, kind, from, to, rough, n, step, length: acc, x: f(), y: f(), zP: f(), zF: f(), wP: f(), wF: f(), tx: f(), ty: f(), curv: f() };
  const lin = (key: 'zP' | 'zF' | 'wP' | 'wF') => (s: number) => {
    let i = 0;
    while (i < knots.length - 2 && s > knots[i + 1]) i++;
    const k = Math.min(1, Math.max(0, (s - knots[i]) / (knots[i + 1] - knots[i])));
    return ctl[i][key] + (ctl[i + 1][key] - ctl[i][key]) * k;
  };
  const zp = linearZ ? lin('zP') : pchip(knots, ctl.map((c) => c.zP)), zf = linearZ ? lin('zF') : pchip(knots, ctl.map((c) => c.zF));
  const wp = lin('wP'), wf = lin('wF');
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = i * step;
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const k = Math.min(1, (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]));
    e.x[i] = raw[j].x + (raw[j + 1].x - raw[j].x) * k;
    e.y[i] = raw[j].y + (raw[j + 1].y - raw[j].y) * k;
    e.zP[i] = zp(s); e.zF[i] = zf(s); e.wP[i] = wp(s); e.wF[i] = wf(s);
  }
  finish(e);
  return e;
}

function finish(e: Edge) {
  const n = e.n;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    const dx = e.x[b] - e.x[a], dy = e.y[b] - e.y[a], l = Math.hypot(dx, dy) || 1;
    e.tx[i] = dx / l; e.ty[i] = dy / l;
  }
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 3), b = Math.min(n - 1, i + 3);
    const cross = e.tx[a] * e.ty[b] - e.ty[a] * e.tx[b], dot = e.tx[a] * e.tx[b] + e.ty[a] * e.ty[b];
    e.curv[i] = Math.atan2(cross, dot) / ((b - a) * e.step);
  }
}

const nodeStation: number[] = [];
const nodeIdx: number[] = [];
MAIN.forEach((r, i) => { if (r[0].startsWith('N')) { nodeStation.push(r[1]); nodeIdx.push(i); } });
export const NODES = nodeStation;

const mctl = MAIN.map((r): Ctl => ({ x: r[2], y: r[3], zP: r[4], wP: r[5], zF: r[6], wF: r[7] }));
const at = (i: number) => mctl[(i + mctl.length) % mctl.length];

const loop = [...mctl, mctl[0]];
export const main: Edge = sample('M', 'main', at(-1), loop, at(1), 0, LAP, [0.6, 0.6]);

export const PORTALS = [
  { id: 'PT1', from: 485, to: 625, at: 555, off: 15 },
  { id: 'PT2', from: 1219, to: 1347, at: 1283, off: 12 },
  { id: 'PT3', from: 3254, to: 3386, at: 3320, off: 13 },
];

const SIDE_META: Record<string, { rough: [number, number]; section?: SectionId; config?: 'A' | 'B' }> = {
  K2: { rough: [1.2, 1.2] }, J8: { rough: [1.0, 1.0] },
  X4: { rough: [0.8, 0.8], section: 'S4', config: 'A' }, Y4: { rough: [1.6, 1.5], section: 'S4', config: 'B' },
  X6: { rough: [1.5, 1.5], section: 'S6', config: 'A' }, Y6: { rough: [0.8, 0.8], section: 'S6', config: 'B' },
  X10: { rough: [1.2, 1.2], section: 'S10', config: 'A' }, Y10: { rough: [1.35, 1.4], section: 'S10', config: 'B' },
};

const sides = Object.entries(SIDE).map(([id, s]) => {
  const a = nodeIdx[s.from], b = nodeIdx[s.to];
  const pts: Ctl[] = [mctl[a], ...s.pts.map((p) => ({ x: p[0], y: p[1], zP: p[2], zF: p[3], wP: p[4], wF: p[4] })), mctl[b]];
  // Verbreed de aansluiting niet tot de volle knoopbreedte: de zijroute houdt haar eigen maat.
  pts[0] = { ...pts[0], wP: 14, wF: 14 }; pts[pts.length - 1] = { ...pts[pts.length - 1], wP: 14, wF: 14 };
  const m = SIDE_META[id];
  const e = sample(id, 'side', at(a - 1), pts, at(b + 1), nodeStation[s.from], nodeStation[s.to], m.rough, id === 'J8');
  e.section = m.section; e.config = m.config;
  return e;
});

const smooth = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };

const portalEdges = PORTALS.map((p) => {
  const i0 = Math.round((p.from / LAP) * (main.n - 1)), i1 = Math.round((p.to / LAP) * (main.n - 1)), n = i1 - i0 + 1;
  const f = () => new Float32Array(n);
  const e: Edge = { id: p.id, kind: 'portal', from: p.from, to: p.to, rough: [0.5, 0.5], n, step: main.step, length: 0, x: f(), y: f(), zP: f(), zF: f(), wP: f().fill(6.5), wF: f().fill(6.5), tx: f(), ty: f(), curv: f() };
  const ramp = 0.36;
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1), o = p.off * Math.min(smooth(u / ramp), smooth((1 - u) / ramp)), j = i0 + i;
    e.x[i] = main.x[j] + main.ty[j] * o; e.y[i] = main.y[j] - main.tx[j] * o; // rechts van de rijrichting
    e.zP[i] = main.zP[j]; e.zF[i] = main.zF[j];
    if (i) e.length += Math.hypot(e.x[i] - e.x[i - 1], e.y[i] - e.y[i - 1]);
  }
  e.step = e.length / (n - 1);
  finish(e);
  return e;
});

export const EDGES: Edge[] = [main, ...sides, ...portalEdges];
export const edgeById = new Map(EDGES.map((e) => [e.id, e]));

/** Station langs de hoofdroute voor monster i van een route. */
export const stationAt = (e: Edge, i: number) => e.from + (i / (e.n - 1)) * (e.to - e.from);
export const zAt = (e: Edge, i: number, t: Timeline) => (t ? e.zF : e.zP)[i];
export const wAt = (e: Edge, i: number, t: Timeline) => (t ? e.wF : e.wP)[i];

// --- J8: de sprong. De kloof is 18 m breed en begint achter de lip op (1398, 670).
const j8 = edgeById.get('J8')!;
let lip = 0, best = 1e9;
for (let i = 0; i < j8.n; i++) { const d = Math.hypot(j8.x[i] - 1398, j8.y[i] - 670); if (d < best) { best = d; lip = i; } }
export const J8_LIP = lip;
export const J8_GAP = Math.round(18 / j8.step);
const rampBase = j8.zP[lip - Math.floor(15 / j8.step)];
for (let i = 0; i < j8.n; i++) {
  const d = (i - lip) * j8.step;
  if (d > -15 && d <= 0) { const u = (d + 15) / 15, z = rampBase + 0.9 * u * u; j8.zP[i] = z; j8.zF[i] = z; }
  else if (d > 0 && d < 18) { j8.zP[i] = 1549; j8.zF[i] = 1549; }
  else if (d >= 18) {
    const rest = (j8.n - 1 - lip) * j8.step, down = 1565 - (d - 18) * 0.25;
    const z = Math.max(down, 1543 - Math.max(0, (d - 106) / Math.max(1, rest - 106)) * 7);
    j8.zP[i] = z; j8.zF[i] = z;
  }
}

export interface Hit { edge: Edge; i: number; dist: number; side: number; station: number }

const CELL = 24;
const grid = new Map<number, number[]>();
const key = (cx: number, cy: number) => cx * 1000 + cy;
EDGES.forEach((e, k) => {
  for (let i = 0; i < e.n; i++) {
    const c = key(Math.floor(e.x[i] / CELL), Math.floor(e.y[i] / CELL));
    let l = grid.get(c); if (!l) grid.set(c, (l = [])); l.push(k * 65536 + i);
  }
});

/** Kortste afstand tussen twee stations op de gesloten ronde. */
export function stationDelta(a: number, b: number) {
  let d = a - b; if (d > LAP / 2) d -= LAP; if (d < -LAP / 2) d += LAP; return d;
}

/**
 * Dichtstbijzijnde route. Met `near` tellen alleen routes rond dat station, zodat
 * een parallelle weg elders op de berg nooit voortgang oplevert.
 */
export function nearest(x: number, y: number, near?: number, window = 130, maxR = 2): Hit | null {
  const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
  let bd = 1e12, be: Edge | null = null, bi = 0;
  for (let a = -maxR; a <= maxR; a++) for (let b = -maxR; b <= maxR; b++) {
    const l = grid.get(key(cx + a, cy + b)); if (!l) continue;
    for (const v of l) {
      const e = EDGES[(v / 65536) | 0], i = v & 65535, dx = x - e.x[i], dy = y - e.y[i];
      let d = dx * dx + dy * dy;
      if (e.kind !== 'main') d += 0.5; // bij overlap wint de hoofdroute
      if (d < bd && (near === undefined || Math.abs(stationDelta(stationAt(e, i), near)) < window)) { bd = d; be = e; bi = i; }
    }
  }
  if (!be) return null;
  const dx = x - be.x[bi], dy = y - be.y[bi];
  return { edge: be, i: bi, dist: Math.hypot(dx, dy), side: be.tx[bi] * dy - be.ty[bi] * dx, station: stationAt(be, bi) };
}
