import { EDGES, exists, main, mainAt, J8_GAP, J8_LIP, TRACK, WALL, onTrack, wAt, zAt, type Edge, type Timeline } from './track';

/** Hoogteveld van 1.800 x 1.300 m plus een rand, om de 2 m. */
export const CELL = 2, X0 = -100, Y0 = -100, NX = 1001, NY = 751;
export let WATER_FORD = 1494.4;

const P = new Uint8Array(512);
{ let s = 1337; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647); const a = Array.from({ length: 256 }, (_, i) => i); for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } for (let i = 0; i < 512; i++) P[i] = a[i & 255]; }
export function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y); let u = x - xi, v = y - yi;
  u = u * u * u * (u * (u * 6 - 15) + 10); v = v * v * v * (v * (v * 6 - 15) + 10);
  const h = (i: number, j: number) => P[P[i & 255] + (j & 255)] / 127.5 - 1;
  const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x: number, y: number, o = 5) { let s = 0, a = 0.5; for (let i = 0; i < o; i++) { s += a * vnoise(x, y); const nx = x * 1.6 + y * 1.2; y = -x * 1.2 + y * 1.6; x = nx; a *= 0.5; } return s; }
export function ridged(x: number, y: number, o = 6) { let s = 0, a = 0.5, w = 1; for (let i = 0; i < o; i++) { let n = 1 - Math.abs(vnoise(x, y)); n = n * n * w; w = Math.min(1, n * 1.7); s += a * n; const nx = x * 1.6 + y * 1.2; y = -x * 1.2 + y * 1.6; x = nx; a *= 0.5; } return s; }
export const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const RIVER = [[930, 960, 1538], [960, 800, 1528], [920, 640, 1519], [965, 480, 1509], [935, 340, 1500], [965, 250, 1495.5], [965, 165, 1494], [990, 0, 1484], [1000, -120, 1478]];
export function river(x: number, y: number): [number, number] {
  let bd = 1e9, bz = 0;
  for (let i = 0; i < RIVER.length - 1; i++) {
    const a = RIVER[i], b = RIVER[i + 1], dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
    const d = Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
    if (d < bd) { bd = d; bz = a[2] + (b[2] - a[2]) * t; }
  }
  return [bd, bz];
}

export interface Field { h: Float32Array; road: Float32Array }

function build(t: Timeline): Field {
  const N = NX * NY, h = new Float32Array(N), road = new Float32Array(N);
  const best = new Float32Array(N).fill(1e9), bz = new Float32Array(N), ws = new Float32Array(N), wz = new Float32Array(N);
  const R = 70;
  for (const e of EDGES) {
    const stride = 1;
    for (let i = 0; i < e.n; i += stride) {
      if (!exists(e, i, t) || (e.gap && i > e.gap[0] && i < e.gap[1])) continue;
      const gap = e.id === 'J8' && i > J8_LIP && i < J8_LIP + J8_GAP;
      const z = zAt(e, i, t), hw = wAt(e, i, t) / 2, x = e.x[i], y = e.y[i];
      const r = gap ? 14 : R, wide = i % 4 === 0;
      const rr = wide ? r : hw + 8;
      const x1 = Math.max(0, Math.ceil((x - rr - X0) / CELL)), x2 = Math.min(NX - 1, Math.floor((x + rr - X0) / CELL));
      const y1 = Math.max(0, Math.ceil((y - rr - Y0) / CELL)), y2 = Math.min(NY - 1, Math.floor((y + rr - Y0) / CELL));
      for (let iy = y1; iy <= y2; iy++) for (let ix = x1; ix <= x2; ix++) {
        const dx = X0 + ix * CELL - x, dy = Y0 + iy * CELL - y, d = Math.hypot(dx, dy);
        if (d > rr) continue;
        const k = iy * NX + ix, edge = d - hw + (e.kind === 'main' ? 0 : 0.4);
        // Hoogte langs de rijrichting bijschuiven, zodat het wegdek niet trapt.
        const j = Math.min(e.n - 1, i + 1), slope = gap || e.gap?.[0] === i || (e.id === 'J8' && Math.abs(i - J8_LIP) < 3) ? 0 : (zAt(e, j, t) - z) / e.step;
        const zz = z + slope * Math.max(-e.step, Math.min(e.step, dx * e.tx[i] + dy * e.ty[i]));
        if (edge < best[k]) { best[k] = edge; bz[k] = zz; }
        if (wide && !gap) { const w = 1 / Math.pow(Math.max(1, edge + 1), 2.6); ws[k] += w; wz[k] += w * z; }
      }
    }
  }
  // Ravijn: hoeveel de steile wand hier telt
  const rv = TRACK.ravine, rw = rv ? new Float32Array(N) : null;
  if (rv && rw) for (let i = mainAt(rv.from); i <= mainAt(rv.to); i += 2) { const st = (i / (main.n - 1)) * main.to, f = sstep(rv.from, rv.from + 70, st) * (1 - sstep(rv.to - 60, rv.to, st)), ix = Math.round((main.x[i] - X0) / CELL), iy = Math.round((main.y[i] - Y0) / CELL); for (let b = -22; b <= 22; b++) for (let a = -22; a <= 22; a++) { const k = (iy + b) * NX + ix + a, w = f * (1 - sstep(24, 44, Math.hypot(a, b) * CELL)); if (w > rw[k]) rw[k] = w; } }
  for (let iy = 0; iy < NY; iy++) for (let ix = 0; ix < NX; ix++) {
    const k = iy * NX + ix, x = X0 + ix * CELL, y = Y0 + iy * CELL, d = best[k];
    // Natuurlijk terrein: dal in het midden, twee toppen en randgebergte.
    const pk = (cx: number, cy: number, z: number, w: number) => z * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (w * w));
    const out = Math.max(0, 90 - x, x - 1640, 60 - y, y - 1230);
    let n = 1548 + pk(170, 1200, 190, 230) + pk(1680, 520, 195, 210) + pk(1450, 1100, 95, 220) + pk(380, 560, 45, 170) + pk(1230, 640, 42, 170) + pk(700, 760, 32, 190);
    n += out * 0.55 + (ridged(x / 210, y / 210) - 0.35) * 46 + fbm(x / 38, y / 38) * 9;
    const [rd, rz] = river(x, y);
    const inCanyon = sstep(300, 380, y) * (1 - sstep(900, 1000, y));
    const canyon = rz + sstep(9, 30 + 34 * (1 - inCanyon), rd + fbm(x / 22, y / 22) * 9) * (34 + 22 * inCanyon) + Math.max(0, rd - 30) * 0.12;
    if (y < 1010) n = Math.min(n, canyon + Math.max(0, rd - 90) * 0.7);
    // Stuwmeer
    const lake = Math.hypot((x - 900) / 235, (y - 1205) / 112);
    n = n + (1552 - n) * (1 - sstep(0.75, 1.15, lake));
    let v = n;
    if (ws[k] > 0) {
      const near = wz[k] / ws[k], a = sstep(6, 62, d);
      const bumps = (fbm(x / 13, y / 13, 4) * 2.6 + ridged(x / 60, y / 60, 4) * 7) * sstep(4, 34, d);
      v = (near + bumps) * (1 - a) + n * a;
      if (rw && rw[k]) v += (Math.max(v, rv!.rim + fbm(x / 9, y / 9, 3) * 2.2) - v) * rw[k] * sstep(1, 7, d);
      // Aan de dalkant van de dam en in de canyon mag het terrein echt wegvallen.
      if (rd < 40 && y < 1075) v = v + (Math.min(v, canyon) - v) * sstep(2.5, 10, d) * (1 - sstep(24, 40, rd));
      if (lake < 1 && y > 1090) v = v + (Math.min(v, 1556) - v) * sstep(3, 12, d);
      if (d < 3) { const b = sstep(0, 3, d); v = bz[k] * (1 - b) + (v + 0.25) * b; }
    }
    h[k] = v; road[k] = d;
  }
  return { h, road };
}

/** Stad: straatniveau met zee en havenbekken, en wegen die eronderdoor of erboven gaan. */
export const seaAt = (x: number, y: number) => y < 110 || (y < 170 && x > 620 && x < 840) || (x > 1180 && x < 1720 && y < 610);
function city(t: Timeline): Field {
  const N = NX * NY, h = new Float32Array(N), road = new Float32Array(N).fill(60), sw = new Float32Array(N), sz = new Float32Array(N), d1 = new Float32Array(N), z1 = new Float32Array(N), mark = new Int32Array(N).fill(-1), R = 30;
  EDGES.forEach((e: Edge, id) => {
    if (e.only !== undefined && e.only !== t) return; const cells: number[] = [];
    for (let i = 0; i < e.n; i++) {
      if (!exists(e, i, t)) break;
      const hw = wAt(e, i, t) / 2, x = e.x[i], y = e.y[i], z = zAt(e, i, t), rr = i % 4 ? hw + 8 : R, j = Math.min(e.n - 1, i + 1), q = (zAt(e, j, t) - z) / e.step, slope = Math.abs(q) > 0.6 ? 0 : q;
      const x1 = Math.max(0, Math.ceil((x - rr - X0) / CELL)), x2 = Math.min(NX - 1, Math.floor((x + rr - X0) / CELL)), y1 = Math.max(0, Math.ceil((y - rr - Y0) / CELL)), y2 = Math.min(NY - 1, Math.floor((y + rr - Y0) / CELL));
      for (let iy = y1; iy <= y2; iy++) for (let ix = x1; ix <= x2; ix++) {
        const dx = X0 + ix * CELL - x, dy = Y0 + iy * CELL - y, d = Math.hypot(dx, dy) - hw; if (d > rr - hw) continue; const k = iy * NX + ix;
        if (mark[k] !== id) { mark[k] = id; cells.push(k); d1[k] = 1e9; }
        if (d < d1[k]) { d1[k] = d; z1[k] = z + slope * Math.max(-e.step, Math.min(e.step, dx * e.tx[i] + dy * e.ty[i])); }
      }
    }
    // Waar twee wegen samenkomen lopen hun hoogtes vloeiend in elkaar over.
    for (const k of cells) { const w = Math.exp(-Math.min(40, Math.max(-14, d1[k])) / 1.1); sw[k] += w; sz[k] += w * z1[k]; road[k] = Math.min(road[k], d1[k]); }
  });
  for (let iy = 0; iy < NY; iy++) for (let ix = 0; ix < NX; ix++) { const k = iy * NX + ix, base = seaAt(X0 + ix * CELL, Y0 + iy * CELL) ? 1490 : 1500; h[k] = sw[k] > 0 && road[k] < WALL + 7 ? sz[k] / sw[k] : base; }
  return { h, road };
}
export let FIELD: [Field, Field];
onTrack(() => { WATER_FORD = TRACK.ford; FIELD = TRACK.city ? [city(0), city(1)] : [build(0), build(1)]; });

/** Afstand tot de rand van de dichtstbijzijnde weg, vloeiend, met de richting van de weg af in WN. */
export const WN = [0, 0];
export function wallDist(x: number, y: number, t: Timeline) {
  const f = FIELD[t].road, gx = Math.min(NX - 1.001, Math.max(0, (x - X0) / CELL)), gy = Math.min(NY - 1.001, Math.max(0, (y - Y0) / CELL)), ix = gx | 0, iy = gy | 0, u = gx - ix, v = gy - iy, k = iy * NX + ix, a = f[k], b = f[k + 1], c = f[k + NX], d = f[k + NX + 1];
  const dx = (b - a) * (1 - v) + (d - c) * v, dy = (c - a) * (1 - u) + (d - b) * u, l = Math.hypot(dx, dy) || 1; WN[0] = dx / l; WN[1] = dy / l; return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

export function height(x: number, y: number, t: Timeline) {
  const f = FIELD[t].h, gx = Math.min(NX - 1.001, Math.max(0, (x - X0) / CELL)), gy = Math.min(NY - 1.001, Math.max(0, (y - Y0) / CELL));
  const ix = gx | 0, iy = gy | 0, u = gx - ix, v = gy - iy, k = iy * NX + ix;
  // Zelfde driehoeken als het zichtbare terrein.
  return u + v < 1
    ? f[k] + (f[k + 1] - f[k]) * u + (f[k + NX] - f[k]) * v
    : f[k + NX + 1] + (f[k + NX] - f[k + NX + 1]) * (1 - u) + (f[k + 1] - f[k + NX + 1]) * (1 - v);
}
export function normal(x: number, y: number, t: Timeline, e = 1.4): [number, number, number] {
  const a = (height(x - e, y, t) - height(x + e, y, t)) / (2 * e), b = (height(x, y - e, t) - height(x, y + e, t)) / (2 * e), l = Math.hypot(a, b, 1);
  return [a / l, b / l, 1 / l];
}
export function roadDist(x: number, y: number, t: Timeline) {
  const ix = Math.min(NX - 1, Math.max(0, Math.round((x - X0) / CELL))), iy = Math.min(NY - 1, Math.max(0, Math.round((y - Y0) / CELL)));
  return FIELD[t].road[iy * NX + ix];
}
