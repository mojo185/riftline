import { EDGES, J8_GAP, J8_LIP, PORTALS, wAt, zAt, type Timeline } from './track';

/** Hoogteveld van 1.800 x 1.300 m plus een rand, om de 2 m. */
export const CELL = 2, X0 = -100, Y0 = -100, NX = 1001, NY = 751;
export const WATER_LAKE = 1571, WATER_FORD = 1494.4;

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
        const j = Math.min(e.n - 1, i + 1), slope = gap || (e.id === 'J8' && Math.abs(i - J8_LIP) < 3) ? 0 : (zAt(e, j, t) - z) / e.step;
        const zz = z + slope * Math.max(-e.step, Math.min(e.step, dx * e.tx[i] + dy * e.ty[i]));
        if (edge < best[k]) { best[k] = edge; bz[k] = zz; }
        if (wide && !gap) { const w = 1 / Math.pow(Math.max(1, edge + 1), 2.6); ws[k] += w; wz[k] += w * z; }
      }
    }
  }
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
      // Aan de dalkant van de dam en in de canyon mag het terrein echt wegvallen.
      if (rd < 40 && y < 1075) v = v + (Math.min(v, canyon) - v) * sstep(2.5, 10, d) * (1 - sstep(24, 40, rd));
      if (lake < 1 && y > 1090) v = v + (Math.min(v, 1556) - v) * sstep(3, 12, d);
      if (d < 3) { const b = sstep(0, 3, d); v = bz[k] * (1 - b) + (v + 0.25) * b; }
    }
    h[k] = v; road[k] = d;
  }
  // Rivierbedding onder de weg door bij de doorwaadbare plaats hoeft niet: die ligt al op waterpeil.
  void PORTALS;
  return { h, road };
}

export const FIELD: [Field, Field] = [build(0), build(1)];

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
