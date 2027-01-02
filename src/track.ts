import { cr, pchip, type P } from './spline';
import { DUAL, PAST } from './trackdata';
import { NEON } from './neondata';

export type TrackId = 'dual' | 'neon' | 'past';
/** Steile rand op een route: de weg loopt op en valt dan weg. gap = kloof erachter. */
export interface Jump { edge: string; at: number; run: number; h: number; only?: Timeline }
export interface SideDef { from: number; to: number; pts: number[][]; rough: [number, number]; section?: SectionId; config?: 'A' | 'B'; linear?: boolean; /** Bestaat maar in één tijdlijn. */ only?: Timeline; bots: [number, number, number]; /** Rijen obstakels zodra de route verstoord is. */ rows?: number; /** Ruwheid van een verstoorde route zonder losse obstakels, voor smalle bruggen. */ worn?: number; /** Sprong over het ravijn: nummer van het punt met de rand en van het punt waar je landt. */ leap?: [number, number] }
/** Beginscheur op de hoofdweg. De weg buigt af op `from`, de scheur staat `line` meter rechtdoor. In het heden houdt het daar op; alleen in de andere tijd loopt er een weg verder, terug naar de hoofdweg op `to`. */
export interface PortalDef { id: string; from: number; to: number; line: number; /** Wat er in het heden achter de scheur staat. */ block: 'tower' | 'cliff' | 'forest'; /** Station van de scheur en kant van de hoofdweg (positief is rechts); wordt uitgerekend. */ at: number; off: number }
/** Een uitstap naar de andere tijd: beginscheur op de strook `lane`, verplichte eindscheur over de hele weg op station `out`, en onderweg flitsen door het heden (van, tot). */
export interface RiftDef { lane: string; out: number; /** Van, tot, en eventueel de zijroute waarop de flits hangt. */ subs: [number, number, string?][]; /** Eindscheur hangt ook boven de kloof van deze route. */ air?: string; /** Wat er in de andere tijd achter de eindscheur staat. */ end: 'tower' | 'cliff' | 'forest' }
export interface SectionDef { id: SectionId; anchor: string; label: string; AL: number; LV: number; DL: number; MG: number; x: number; y: number; X: string; Y: string }
/** Alles wat een baan bijzonder maakt. De spelregels en de rijtechniek zijn voor alle banen gelijk. */
export interface TrackDef {
  id: TrackId; name: string; blurb: string; lap: number;
  main: [string, number, number, number, number, number, number, number][];
  side: Record<string, SideDef>; portals: PortalDef[]; rifts: RiftDef[]; sections: SectionDef[]; jumps: Jump[];
  rough: (st: number, t: Timeline) => number;
  /** Stad: verticale wanden op WALL meter naast elke weg, in plaats van open terrein. */ city: boolean;
  parapet: [number, number][]; ford: number;
  /** Stukken waar pilaren of containers midden op de weg staan. */ median: [number, number, Timeline | 2][];
  portalBots: number;
  /** Ravijn: de hoofdweg ligt hier diep tussen steile wanden met de bovenrand op `rim`. */ ravine?: { from: number; to: number; rim: number };
  /** De andere tijd is het verleden in plaats van de toekomst. */ past?: boolean;
}
export const WALL = 1.1;
/** Tijdlijn: 0 = Present, 1 = de andere tijd (Future, of Past als TRACK.past). */
export type Timeline = 0 | 1;
export type SectionId = string;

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
  only?: Timeline;
  lips?: number[]; // randen van sprongen
  cut?: number; // in het heden houdt de weg na dit monster op
  gap?: [number, number]; // geen wegdek tussen deze monsters
}
/** Ligt dit stuk weg er in deze tijd? */
export const exists = (e: Edge, i: number, t: Timeline) => (e.only === undefined || e.only === t) && (t === 1 || e.cut === undefined || i <= e.cut);

interface Ctl extends P { zP: number; zF: number; wP: number; wF: number }

function sample(id: string, kind: Edge['kind'], pre: P, ctl: Ctl[], post: P, from: number, to: number, rough: [number, number], linearZ = false as boolean | undefined): Edge {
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


export let TRACK: TrackDef, LAP = 0, NODES: number[] = [], main: Edge, EDGES: Edge[] = [], PORTALS: PortalDef[] = [], J8_LIP = -1, J8_GAP = 0;
export let edgeById = new Map<string, Edge>();
export const DEFS: Record<TrackId, TrackDef> = { dual: DUAL, neon: NEON, past: PAST };
const listeners: (() => void)[] = [];
/** Alles wat van de baan afhangt meldt zich hier en rekent zichzelf opnieuw uit. */
export function onTrack(f: () => void) { listeners.push(f); f(); }
export function useTrack(id: TrackId) { if (TRACK?.id === id) return; build(DEFS[id]); for (const f of listeners) f(); }

function build(def: TrackDef) {
  TRACK = def; LAP = def.lap; PORTALS = def.portals.map((p) => ({ ...p }));
  const nodeStation: number[] = [], nodeIdx: number[] = [];
  def.main.forEach((r, i) => { if (r[0].startsWith('N')) { nodeStation.push(r[1]); nodeIdx.push(i); } }); NODES = nodeStation;
  const mctl = def.main.map((r): Ctl => ({ x: r[2], y: r[3], zP: r[4], wP: r[5], zF: r[6], wF: r[7] })), at = (i: number) => mctl[(i + mctl.length) % mctl.length];
  main = sample('M', 'main', at(-1), [...mctl, mctl[0]], at(1), 0, LAP, [0.6, 0.6]);
  const sides = Object.entries(def.side).map(([id, s]) => {
    const a = nodeIdx[s.from], b = nodeIdx[s.to];
    const pts: Ctl[] = [mctl[a], ...s.pts.map((p) => ({ x: p[0], y: p[1], zP: p[2], zF: p[3], wP: p[4], wF: p[4] })), mctl[b]];
    // Verbreed de aansluiting niet tot de volle knoopbreedte: de zijroute houdt haar eigen maat.
    pts[0] = { ...pts[0], wP: 14, wF: 14 }; pts[pts.length - 1] = { ...pts[pts.length - 1], wP: 14, wF: 14 };
    const e = sample(id, 'side', at(a - 1), pts, at(b + 1), nodeStation[s.from], nodeStation[s.to], s.rough, s.linear); e.section = s.section; e.config = s.config; e.only = s.only;
    if (s.leap) { const near = (k: number) => { let b = 1e9, j = 0; for (let i = 0; i < e.n; i++) { const d = Math.hypot(e.x[i] - s.pts[k][0], e.y[i] - s.pts[k][1]); if (d < b) { b = d; j = i; } } return j; }; e.gap = [near(s.leap[0]), near(s.leap[1])]; (e.lips ??= []).push(e.gap[0]); }
    return e;
  });
  J8_LIP = -1; J8_GAP = 0; const j8 = sides.find((e) => e.id === 'J8'); if (j8) gap(j8);
  for (const j of def.jumps) {
    const e = j.edge === 'M' ? main : sides.find((q) => q.id === j.edge)!, lip = Math.round(((j.at - e.from) / (e.to - e.from)) * (e.n - 1)); (e.lips ??= []).push(lip);
    for (let i = Math.max(0, lip - Math.ceil(j.run / e.step)); i <= lip; i++) { const u = 1 - ((lip - i) * e.step) / j.run; if (u <= 0) continue; if (j.only !== 1) e.zP[i] += j.h * u * u; if (j.only !== 0) e.zF[i] += j.h * u * u; }
    for (let i = lip + 1; i < e.n; i++) { const u = 1 - ((i - lip) * e.step) / 7; if (u <= 0) break; if (j.only !== 1) e.zP[i] += j.h * u; if (j.only !== 0) e.zF[i] += j.h * u; } // steile achterkant
  }
  const portalEdges = PORTALS.map((p) => {
    const a = mainAt(p.from), b = mainAt(p.to), L = p.line, x0 = main.x[a], y0 = main.y[a], tx = main.tx[a], ty = main.ty[a], x1 = x0 + tx * L, y1 = y0 + ty * L, m = Math.hypot(main.x[b] - x1, main.y[b] - y1) * 1.15;
    const raw: P[] = [], cum = [0]; for (let k = 0; k <= 50; k++) raw.push({ x: x0 + (tx * L * k) / 50, y: y0 + (ty * L * k) / 50 });
    for (let k = 1; k <= 120; k++) { const u = k / 120, h = 2 * u ** 3 - 3 * u * u + 1, h1 = u ** 3 - 2 * u * u + u, h2 = 3 * u * u - 2 * u ** 3, h3 = u ** 3 - u * u; raw.push({ x: h * x1 + h1 * tx * m + h2 * main.x[b] + h3 * main.tx[b] * m, y: h * y1 + h1 * ty * m + h2 * main.y[b] + h3 * main.ty[b] * m }); }
    for (let k = 1; k < raw.length; k++) cum.push(cum[k - 1] + Math.hypot(raw[k].x - raw[k - 1].x, raw[k].y - raw[k - 1].y));
    const len = cum[cum.length - 1], n = Math.round(len / 2) + 1, step = len / (n - 1), rift = Math.round((L - 18) / step);
    const f = () => new Float32Array(n);
    const e: Edge = { id: p.id, kind: 'portal', from: p.from, to: p.to, rough: [0.5, 0.5], n, step, length: len, x: f(), y: f(), zP: f(), zF: f(), wP: f().fill(9), wF: f().fill(9), tx: f(), ty: f(), curv: f(), cut: rift + 2 };
    for (let i = 0, j = 0; i < n; i++) {
      while (j < cum.length - 2 && cum[j + 1] < i * step) j++; const k = Math.min(1, (i * step - cum[j]) / (cum[j + 1] - cum[j])), q = mainAt(stationAt(e, i)), w = Math.min(1, Math.max(0, (i - rift) / (n - 1 - rift) / 0.7));
      e.x[i] = raw[j].x + (raw[j + 1].x - raw[j].x) * k; e.y[i] = raw[j].y + (raw[j + 1].y - raw[j].y) * k;
      e.zP[i] = main.zP[q]; e.zF[i] = main.zP[q] + (main.zF[q] - main.zP[q]) * w; // tot de scheur even hoog in beide tijden
    }
    finish(e); p.at = stationAt(e, rift); const q = mainAt(p.at); p.off = tx * (main.y[q] - e.y[rift]) - ty * (main.x[q] - e.x[rift]);
    return e;
  });
  EDGES = [main, ...sides, ...portalEdges];
  // Een flits boven het ravijn begint bij de rand en eindigt net voor de landing.
  TRACK = { ...def, rifts: def.rifts.map((r) => ({ ...r, subs: r.subs.map((q): [number, number, string?] => { const e = q[2] ? sides.find((s) => s.id === q[2])! : null; return e?.gap ? [stationAt(e, e.gap[0] + 1), stationAt(e, e.gap[1] - 3), e.id] : q; }) })) }; edgeById = new Map(EDGES.map((e) => [e.id, e]));
  grid.clear();
  EDGES.forEach((e, k) => { for (let i = 0; i < e.n; i++) { const c = key(Math.floor(e.x[i] / CELL), Math.floor(e.y[i] / CELL)); let l = grid.get(c); if (!l) grid.set(c, (l = [])); l.push(k * 65536 + i); } });
}

/** Station langs de hoofdroute voor monster i van een route. */
export const stationAt = (e: Edge, i: number) => e.from + (i / (e.n - 1)) * (e.to - e.from);
export const zAt = (e: Edge, i: number, t: Timeline) => (t ? e.zF : e.zP)[i];
export const wAt = (e: Edge, i: number, t: Timeline) => (t ? e.wF : e.wP)[i];
export const mainAt = (st: number) => Math.round(((((st % LAP) + LAP) % LAP) / LAP) * (main.n - 1));
export const roughAt = (e: Edge, st: number, t: Timeline) => (e.kind === 'main' ? TRACK.rough(st, t) : e.rough[t]);

// --- J8: de sprong. De kloof is 18 m breed en begint achter de lip op (1398, 670).
function gap(j8: Edge) {
let lip = 0, best = 1e9;
for (let i = 0; i < j8.n; i++) { const d = Math.hypot(j8.x[i] - 1398, j8.y[i] - 670); if (d < best) { best = d; lip = i; } }
J8_LIP = lip; J8_GAP = Math.round(18 / j8.step);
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
}

export interface Hit { edge: Edge; i: number; dist: number; side: number; station: number }

const CELL = 24;
const grid = new Map<number, number[]>();
const key = (cx: number, cy: number) => cx * 1000 + cy;
/** Kortste afstand tussen twee stations op de gesloten ronde. */
export function stationDelta(a: number, b: number) {
  let d = a - b; if (d > LAP / 2) d -= LAP; if (d < -LAP / 2) d += LAP; return d;
}

/**
 * Dichtstbijzijnde route. Met `near` tellen alleen routes rond dat station, zodat
 * een parallelle weg elders op de berg nooit voortgang oplevert.
 */
export function nearest(x: number, y: number, near?: number, window = 130, maxR = 2, t?: Timeline): Hit | null {
  const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
  let bd = 1e12, be: Edge | null = null, bi = 0;
  for (let a = -maxR; a <= maxR; a++) for (let b = -maxR; b <= maxR; b++) {
    const l = grid.get(key(cx + a, cy + b)); if (!l) continue;
    for (const v of l) {
      const e = EDGES[(v / 65536) | 0], i = v & 65535; if (t !== undefined && !exists(e, i, t)) continue; const dx = x - e.x[i], dy = y - e.y[i];
      let d = dx * dx + dy * dy;
      if (e.kind !== 'main') d += 0.5; // bij overlap wint de hoofdroute
      if (d < bd && (near === undefined || Math.abs(stationDelta(stationAt(e, i), near)) < window)) { bd = d; be = e; bi = i; }
    }
  }
  if (!be) return null;
  const dx = x - be.x[bi], dy = y - be.y[bi];
  return { edge: be, i: bi, dist: Math.hypot(dx, dy), side: be.tx[bi] * dy - be.ty[bi] * dx, station: stationAt(be, bi) };
}

useTrack('dual');
