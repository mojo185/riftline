import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EDGES, PORTALS, main, wAt } from './track';
import { fbm, height, river, sstep } from './terrain';
import { Kit } from './kit';
import { DualWorld, far, reseed, rnd } from './dualworld';
import type { Timeline } from './track';

const Z = (x: number, y: number) => height(x, y, 1) - 1490;
const TIMBER = 0xb08050, DARK = 0x6e4a2a, CREAM = 0xf1ead8, RED = 0xc23a28, TIN = 0x9aa3a8;

/** Dual Peaks rond 1960: alles is nieuw en in bedrijf. Gekapte hellingen, zagerij, ertsbaan, de dam in aanbouw. */
export class PastWorld extends DualWorld {
  private std = new Kit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 }), !this.q.mobile);
  private lit = new Kit(new THREE.MeshBasicMaterial({ vertexColors: true }), false);
  private smokes: number[][] = []; private hooks: { o: THREE.Object3D; k: number; r: number }[] = [];

  protected otherSky(W: number) { return summerSky(this.look[1].sun, W); }
  protected era() { this.stumps(); this.poles(); this.gates(); this.ropeway(); this.works(); this.dams(); }
  protected house(x: number, y: number, yaw: number, k: number) {
    this.shed(x, y, yaw, 13 + (k % 3) * 3, 7.5, 4.2 + (k % 2) * 1.4, [0xb8432f, 0xe6d9b4, 0x5f8a6a, 0xc98d3e][k % 4], [0x4a4038, 0x7c3426, TIN][k % 3], k % 3 !== 1);
  }
  async load(r: THREE.WebGLRenderer, f: (k: number) => void) { await super.load(r, f); this.std.build(this.sides[1]); this.lit.build(this.sides[1]); this.steam(); }

  /** Houten gebouw met zadeldak, ramen en een rokende schoorsteen. */
  private shed(x: number, y: number, yaw: number, L: number, W: number, H: number, wall: number, roof: number, smoke: boolean) {
    const S = this.std, X = x - 900, Q = 650 - y, c = Math.cos(yaw), s = Math.sin(yaw), g = [[L, W], [L, -W], [-L, W], [-L, -W]].map(([a, b]) => Z(x + (c * a - s * b) / 2, y + (s * a + c * b) / 2)), z = Math.max(...g), lo = Math.min(...g) - 0.6; if (z - lo > (L > 17.5 ? 8 : 4.5)) return; const P = (a: number, b: number, h: number) => [X + c * a - s * b, z + h, Q - s * a - c * b];
    S.box(X, (lo + z) / 2 + 0.15, Q, L + 0.3, W + 0.3, z - lo + 0.3, yaw, 0x8d877a); S.box(X, z + H / 2, Q, L, W, H, yaw, wall);
    const e = W / 2 + 0.7, l = L / 2 + 0.7, top = H + W * 0.36; for (const f of [-1, 1]) { S.quad(P(-l, f * e, H - 0.25), P(l, f * e, H - 0.25), P(l, 0, top), P(-l, 0, top), roof, undefined, true); S.quad(P(f * L / 2, -W / 2, H), P(f * L / 2, W / 2, H), P(f * L / 2, 0, top - 0.25), P(f * L / 2, 0, top - 0.25), wall, undefined, true); }
    for (let a = -L / 2 + 1.8; a < L / 2 - 1; a += 2.9) for (const f of [-1, 1]) { const q = P(a, f * (W / 2 + 0.03), H * 0.55); S.box(q[0], q[1], q[2], 1.5, 0.12, 1.5, yaw, CREAM); const w = P(a, f * (W / 2 + 0.1), H * 0.55); this.lit.box(w[0], w[1], w[2], 1.2, 0.08, 1.2, yaw, new THREE.Color(1.15, 0.86, 0.42)); }
    if (smoke) { const q = P(L * 0.28, W * 0.18, top); S.box(q[0], q[1] - 0.4, q[2], 0.9, 0.9, 3, yaw, 0x8a4a38); this.smokes.push([q[0], q[1] + 1.1, q[2], 1, 0]); }
  }

  /** Stronken op elke plek waar in het heden een boom staat; ze staan ook echt in de weg. */
  private stumps() {
    const by = new Map<string, typeof this.cut>(); for (const t of this.cut) { const k = `${Math.floor(t.x / 240)}|${Math.floor(t.y / 240)}`, l = by.get(k); if (l) l.push(t); else by.set(k, [t]); }
    const n = this.q.mobile ? 6 : 9, bark = new THREE.MeshLambertMaterial({ color: 0x6b4a30 }), cut = new THREE.MeshLambertMaterial({ color: 0xe2bd82 }), M = new THREE.Matrix4(), g = new THREE.CylinderGeometry(0.42, 0.56, 1.3, n, 1, true).translate(0, 0.45, 0), h = new THREE.CircleGeometry(0.42, n).rotateX(-Math.PI / 2).translate(0, 1.1, 0);
    for (const l of by.values()) for (const [geo, m] of [[g, bark], [h, cut]] as const) { const im = new THREE.InstancedMesh(geo, m, l.length); l.forEach((t, i) => { const k = 0.75 + (t.rot % 1) * 0.5; im.setMatrixAt(i, M.makeRotationY(t.rot).scale(new THREE.Vector3(t.s, k, t.s)).setPosition(t.x - 900, t.z - 1490 + 0.1, 650 - t.y)); }); im.computeBoundingSphere(); im.receiveShadow = true; this.sides[1].add(im); }
    // Stapels stammen langs de weg
    reseed(1961); for (let k = 0, n = 0; n < 700 && k < (this.q.mobile ? 34 : 64); n++) { const st = n % 3 ? 610 + rnd() * 700 : rnd() * main.to, sg = rnd() < 0.5 ? -1 : 1, a = this.spot(st, 0), b = this.spot(st, sg * (Math.max(wAt(main, a.i, 1), 8) / 2 + 9 + rnd() * 9)); if (far(b.x, b.y) < 6 || !this.flat(b.x, b.y)) continue; k++;
      const z = Z(b.x, b.y), c = Math.cos(b.yaw), s = Math.sin(b.yaw), L = 7 + rnd() * 3; for (let r = 0; r < 4; r++) for (let q = 0; q < 5 - r; q++) { const o = (q - (4 - r) / 2) * 0.86, e = (rnd() - 0.5) * 0.8, X = b.x - 900 - s * o + c * e, Q = 650 - b.y - c * o - s * e; this.std.box(X, z + 0.35 + r * 0.74, Q, L, 0.74, 0.74, b.yaw, [0x7a5232, 0x86603c, 0x6b4a2e][(q + r) % 3]); this.std.box(X, z + 0.35 + r * 0.74, Q, L + 0.06, 0.56, 0.56, b.yaw, 0xe5c48c); } }
  }

  /** Telegraafpalen met draden langs de hele hoofdroute. */
  private poles() {
    let prev: number[][] | null = null; for (let st = 30; st < main.to - 30; st += 44) {
      const i = this.spot(st, 0).i, p = this.spot(st, wAt(main, i, 1) / 2 + 5.5); if (far(p.x, p.y) < 3 || (st > 3520 && st < 3860) || river(p.x, p.y)[0] < 14) { prev = null; continue; }
      const X = p.x - 900, Q = 650 - p.y, z = Z(p.x, p.y), nx = -Math.sin(p.yaw), nz = -Math.cos(p.yaw); this.std.beam([X, z - 1, Q], [X, z + 9, Q], 0.3, DARK); for (const h of [8.4, 7.5]) this.std.beam([X - nx * 1.3, z + h, Q - nz * 1.3], [X + nx * 1.3, z + h, Q + nz * 1.3], 0.17, DARK);
      const w = [-1.15, 1.15].map((o) => [X + nx * o, z + 8.6, Q + nz * o]); for (const a of w) this.std.box(a[0], a[1], a[2], 0.16, 0.16, 0.24, 0, 0xe8efe9);
      if (prev && Math.hypot(prev[0][0] - w[0][0], prev[0][2] - w[0][2]) < 60) w.forEach((b, k) => { const a = prev![k], P = (u: number) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u - Math.sin(Math.PI * u) * 1.1, a[2] + (b[2] - a[2]) * u]; for (let q = 0; q < 4; q++) this.std.beam(P(q / 4), P((q + 1) / 4), 0.045, 0x2b2622); }); prev = w; }
  }

  /** Houten erebogen met vlaggetjes, op de plek waar in de toekomst de lichtpoorten staan. */
  private gates() {
    const col = [RED, CREAM, 0x2f6b9a, 0xe7b53c]; for (let st = 170; st < main.to - 120; st += 290) {
      if (st > 3440 && st < 3900) continue; const { i, yaw } = this.spot(st, 0), hw = wAt(main, i, 1) / 2 + 2, P = (o: number, h: number) => { const p = this.spot(st, o); return [p.x - 900, height(main.x[i], main.y[i], 1) - 1490 + h, 650 - p.y]; };
      for (const s of [-1, 1]) { for (const d of [0, 1.5]) this.std.beam(P(s * (hw + d), -3), P(s * (hw + d * 0.6), 7.4), 0.34, TIMBER); for (let h = 0.6; h < 7; h += 1.6) this.std.beam(P(s * hw, h), P(s * (hw + 1.3), h + 1.2), 0.16, DARK); }
      for (const h of [6.5, 7.5]) this.std.beam(P(-hw - 1, h), P(hw + 1, h), 0.3, TIMBER); const b = P(0, 7); this.std.box(b[0], b[1], b[2], 0.14, Math.min(7, hw * 1.2), 0.86, yaw, st % 580 < 290 ? RED : CREAM);
      for (const d of [-14, 14]) { const A = (u: number) => { const q = this.spot(st + d * Math.abs(u) * 0 + d, u * hw); return [q.x - 900, height(main.x[q.i], main.y[q.i], 1) - 1490 + 6.4 - (1 - u * u) * 1.1, 650 - q.y]; }; for (const s of [-1, 1]) { const f = A(s); this.std.beam([f[0], f[1] - 9, f[2]], [f[0], f[1] + 0.2, f[2]], 0.16, CREAM); } for (let k = 0; k < 12; k++) { const u = -1 + k / 6, a = A(u), q = A(u + 1 / 6); this.std.beam(a, q, 0.04, 0x3a3028); this.std.quad(a, q, [(a[0] + q[0]) / 2, a[1] - 1, (a[2] + q[2]) / 2], [(a[0] + q[0]) / 2, a[1] - 1, (a[2] + q[2]) / 2], col[k % 4], undefined, true); } } }
  }

  /** Kabelbaan met ertsbakken boven de canyon, en een tweede bij de start. */
  private ropeway() {
    const ore = mergeGeometries([paint(new THREE.BoxGeometry(1.5, 1.1, 2.2).translate(0, -2.6, 0), 0x9a4a2c), paint(new THREE.BoxGeometry(1.2, 0.4, 1.8).translate(0, -1.95, 0), 0x3b332e), paint(new THREE.BoxGeometry(0.1, 2.2, 0.1).translate(0, -1.1, 0), 0x3a3a3a), paint(new THREE.BoxGeometry(0.2, 0.3, 0.9), 0x3a3a3a)]), mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
    for (const [a, b, sg] of [[1960, 3180, -1], [90, 1130, 1], [3920, 4300, 1]]) { const p: number[][] = []; let last = 0;
      for (let st = a; st <= b; st += 52) { const q = this.spot(st, sg * 19); if (p.length && Math.hypot(q.x - 900 - p[last][0], 650 - q.y - p[last][2]) < 34) continue; const z = Z(q.x, q.y), top = Math.max(z, height(main.x[q.i], main.y[q.i], 1) - 1490) + 17, X = q.x - 900, Q = 650 - q.y, nx = -Math.sin(q.yaw), nz = -Math.cos(q.yaw); p.push([X, top, Q]); last = p.length - 1;
        if (far(q.x, q.y) < 4 || river(q.x, q.y)[0] < 13) continue; for (const e of [-1, 1]) for (const d of [-1, 1]) this.std.beam([X + nx * e * 2.6 + nz * d * 1.6, z - 2, Q + nz * e * 2.6 - nx * d * 1.6], [X + nx * e * 0.9, top + 0.2, Q + nz * e * 0.9], 0.34, TIMBER);
        for (let h = 0.2; h < 0.95; h += 0.25) for (const d of [-1, 1]) { const w = 2.6 - 1.7 * h, y = z + (top - z) * h, o = d * 1.6 * (1 - h); this.std.beam([X + nx * w + nz * o, y, Q + nz * w - nx * o], [X - nx * w + nz * o, y, Q - nz * w - nx * o], 0.2, DARK); } this.std.beam([X - nx * 3, top + 0.35, Q - nz * 3], [X + nx * 3, top + 0.35, Q + nz * 3], 0.4, DARK); }
      for (const o of [-2.4, 2.4]) { const c = p.map((q, k) => { const u = p[Math.max(0, k - 1)], v = p[Math.min(p.length - 1, k + 1)], l = Math.hypot(v[0] - u[0], v[2] - u[2]) || 1; return new THREE.Vector3(q[0] - ((v[2] - u[2]) / l) * o, q[1] + 0.6, q[2] + ((v[0] - u[0]) / l) * o); }); for (let k = 1; k < c.length; k++) this.std.beam(c[k - 1].toArray(), c[k].toArray(), 0.09, 0x2a2826); this.life.traffic(1, o > 0 ? c : [...c].reverse(), Math.round((b - a) / 42), 7, [new THREE.Color(1, 1, 1)], 1, 0, ore, mat); } }
  }

  /** Zagerij, mijn, kamp en geparkeerde vrachtwagens. */
  private works() {
    ([[1300, 960, 0.5, 26, 13, 7], [1255, 1010, 0.2, 16, 10, 5], [1395, 905, 0.9, 22, 10, 6], [345, 925, 0.2, 20, 8, 4], [320, 900, 0.2, 20, 8, 4], [700, 1010, 0.1, 18, 11, 6], [1316, 872, 0.9, 15, 8, 5], [1225, 935, 0.4, 14, 8, 4.5], [1180, 985, 0.5, 14, 8, 4.5], [1330, 268, 0.6, 24, 11, 8], [1275, 325, 0.3, 15, 8, 5], [160, 740, 1.4, 18, 7, 4], [306, 648, 0.1, 18, 7, 4]] as number[][]).forEach(([x, y, r, L, W, H], k) => { if (far(x, y) < Math.hypot(L, W) / 2 + 1) return; this.shed(x, y, r, L, W, H, k < 3 || k === 6 ? TIMBER : k === 9 ? 0x8d3a2a : [CREAM, 0x7f9a78, 0xc98d3e][k % 3], k % 2 ? TIN : 0x4a4038, true); });
    const stack = (x: number, y: number, h: number, k: number) => this.smokes.push([x - 900, Z(x, y) + h, 650 - y, k, 1]); stack(1290, 950, 22.5, 7); stack(1300, 292, 25, 5);
    // Stoompluimen langs de rand van de mijn en de dam
    for (const [x, y] of [[1345, 300], [1262, 300], [820, 1085], [1040, 1090]]) if (far(x, y) > 6) this.smokes.push([x - 900, Z(x, y) + 1, 650 - y, 2, 0]);
    reseed(1958); for (let n = 0, k = 0; n < 500 && k < (this.q.mobile ? 26 : 52); n++) { const st = rnd() * main.to, sg = rnd() < 0.5 ? -1 : 1, i = this.spot(st, 0).i, p = this.spot(st, sg * (wAt(main, i, 1) / 2 + 6.5 + rnd() * 4)); if (far(p.x, p.y) < 5 || !this.flat(p.x, p.y) || PORTALS.some((q) => Math.abs(st - q.at) < 60)) continue; this.truck(p.x, p.y, p.yaw + (rnd() - 0.5) * 0.7, k++); }
  }
  private truck(x: number, y: number, yaw: number, k: number) {
    const S = this.std, z = Z(x, y), c = Math.cos(yaw), s = Math.sin(yaw), B = (a: number, b: number, h: number, L: number, W: number, H: number, col: number) => S.box(x - 900 + c * a - s * b, z + h, 650 - y - s * a - c * b, L, W, H, yaw, col), col = [0x5f7a4a, 0x2f6b8a, RED, 0xd9a13a][k % 4];
    B(0, 0, 0.75, 6.4, 1.1, 0.25, 0x2a2826); B(2.1, 0, 1.6, 1.5, 2, 1.7, col); B(2.0, 0, 2.05, 1.56, 1.8, 0.6, 0x1c2529); B(3.2, 0, 1.25, 1.1, 1.3, 0.9, col); B(3.78, 0, 1.2, 0.1, 1.1, 0.7, TIN); for (const e of [-1, 1]) { B(3.1, e * 0.95, 1.0, 1.2, 0.5, 0.25, col); B(3.8, e * 0.62, 1.35, 0.12, 0.3, 0.3, 0xfff2cc); for (const a of [3, -1.2, -2.3]) B(a, e * 0.95, 0.48, 0.95, 0.34, 0.95, 0x1a1a1b); }
    B(-1.4, 0, 1.05, 4.2, 2.2, 0.16, TIMBER); if (k % 2) for (let q = 0; q < 7; q++) B(-1.4, ((q % 4) - 1.5) * 0.52 + (q > 3 ? 0.26 : 0), 1.4 + (q > 3 ? 0.46 : 0), 4.8, 0.5, 0.5, 0x7a5232); else { B(-1.4, 0, 2.1, 4.1, 2.1, 1.9, 0xb9b184); }
  }

  /** De dam in aanbouw: torenkranen, steigers en vlaggen op nieuw beton. */
  private dams() {
    for (const [x, y, H, k] of [[835, 1088, 46, 0], [1012, 1098, 52, 2], [925, 1000, 40, 4], [1345, 865, 34, 1]] as number[][]) {
      if (far(x, y) < 5) continue; const X = x - 900, Q = 650 - y, z = Math.min(Z(x, y), 1575 - 1490), top = Math.max(z + H, (y > 960 && x < 1100 ? 1577 - 1490 : z) + 30), col = k % 2 ? 0xe0a92e : RED; for (const a of [-1, 1]) for (const b of [-1, 1]) this.std.beam([X + a, z - 6, Q + b], [X + a, top, Q + b], 0.26, col);
      for (let h = z, q = 0; h < top - 2.4; h += 2.6, q++) for (const [a, b, c, d] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) this.std.beam(q % 2 ? [X + a, h, Q + b] : [X + c, h, Q + d], q % 2 ? [X + c, h + 2.6, Q + d] : [X + a, h + 2.6, Q + b], 0.13, col);
      const g = new THREE.Group(), K = new Kit(this.std.mat, !this.q.mobile); for (const e of [-0.8, 0.8]) K.beam([-13, 0, e], [38, 0, e], 0.24, col); K.beam([-2, 3.6, 0], [36, 1.4, 0], 0.22, col); for (let a = -12; a < 37; a += 2.5) { K.beam([a, 0, -0.8], [a + 2.5, 0, 0.8], 0.1, col); if (a > -2) K.beam([a, 0, 0.8], [a + 1.2, 3.4 - (a + 2) * 0.055, 0], 0.1, col); } K.box(-11, -0.8, 0, 3.4, 2.4, 2.6, 0, 0x8d877a); K.box(1.6, -1.2, 1.7, 2, 1.6, 2.2, 0, CREAM); K.beam([0, 0, 0], [0, 7, 0], 0.4, col); K.beam([0, 7, 0], [36, 1.4, 0], 0.07, 0x2a2826); K.beam([0, 7, 0], [-12, 0, 0], 0.07, 0x2a2826); K.beam([27, 0, 0], [27, -14, 0], 0.08, 0x2a2826); K.box(27, -15, 0, 2, 2, 2, 0.3, 0xb9b3a4); K.build(g); g.position.set(X, top, Q); this.sides[1].add(g); this.hooks.push({ o: g, k, r: 0.5 });
    }
    // Vlaggenmasten op de kruin en steigerdoek langs de rand
    const col = [RED, CREAM, 0x2f6b9a, 0xe7b53c]; for (let st = 3566, k = 0; st < 3820; st += 14, k++) for (const s of [-1, 1]) { const i = this.spot(st, 0).i, p = this.spot(st, s * (wAt(main, i, 1) / 2 + 0.75)), z = height(main.x[i], main.y[i], 1) - 1490, X = p.x - 900, Q = 650 - p.y; this.std.beam([X, z, Q], [X, z + 6.5, Q], 0.12, CREAM); const c = Math.cos(p.yaw + 0.5), q = Math.sin(p.yaw + 0.5); this.std.quad([X, z + 4.7, Q], [X - c * 2.2, z + 4.9, Q + q * 2.2], [X - c * 2.2, z + 6.2, Q + q * 2.2], [X, z + 6.4, Q], col[(k + (s > 0 ? 2 : 0)) % 4], undefined, true); }
    // Houten steiger langs de rotswand
    for (const e of EDGES) { if (e !== main) continue; for (let st = 640; st < 4200; st += 3.2) { if (!((st > 1000 && st < 1190) || (st > 2700 && st < 2860))) continue; for (const s of [-1, 1]) { const i = this.spot(st, 0).i, o = s * (wAt(main, i, 1) / 2 + 6.5), p = this.spot(st, o); const g = Z(p.x, p.y), r = height(main.x[i], main.y[i], 1) - 1490; if (g < r + 2.2 || far(p.x, p.y) < 4) continue; const X = p.x - 900, Q = 650 - p.y; this.std.beam([X, r, Q], [X, g + 5, Q], 0.17, TIMBER); for (let h = r + 2; h < g + 4.6; h += 2.2) this.std.box(X, h, Q, 3.4, 1.3, 0.12, p.yaw, TIMBER); } } }
  }

  protected flyer() {
    const g = new THREE.Group(), S = (c: number, m = 0.1) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, metalness: m }), add = (q: THREE.BufferGeometry, m: THREE.Material) => g.add(new THREE.Mesh(q, m)), red = S(0xd23b28), cream = S(CREAM), dark = S(0x2a2826);
    add(new THREE.CylinderGeometry(0.62, 0.3, 6.2, 10).rotateX(Math.PI / 2).translate(0, 0, -0.6), red); add(new THREE.CylinderGeometry(0.66, 0.66, 0.9, 10).rotateX(Math.PI / 2).translate(0, 0, 2.7), dark); for (const h of [-0.45, 1.25]) add(new THREE.BoxGeometry(9.4, 0.12, 1.4).translate(0, h, 1.1), cream); for (const x of [-3.6, -1.4, 1.4, 3.6]) for (const z of [0.6, 1.6]) add(new THREE.BoxGeometry(0.08, 1.7, 0.08).translate(x, 0.4, z), dark);
    add(new THREE.BoxGeometry(3.4, 0.1, 0.9).translate(0, 0.1, -3.4), cream); add(new THREE.BoxGeometry(0.1, 1.3, 1).translate(0, 0.7, -3.5), red); for (const x of [-0.8, 0.8]) add(new THREE.CylinderGeometry(0.36, 0.36, 0.18, 10).rotateZ(Math.PI / 2).translate(x, -1.35, 1.8), dark); const prop = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.16, 0.06), dark); prop.position.z = 3.25; g.add(prop); return { g, prop };
  }

  /** Rook en stoom als bolletjes die opstijgen, afdrijven en uitdijen. */
  private steam() {
    const n = this.q.mobile ? 16 : 34, p: number[] = [], a: number[] = []; for (const s of this.smokes) for (let k = 0; k < Math.round(n * (s[3] > 1.5 ? 1 : 0.4)); k++) { p.push(s[0], s[1], s[2]); a.push(Math.random(), s[3], s[4]); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('aS', new THREE.Float32BufferAttribute(a, 3)); this.uH.value = innerHeight;
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { ...this.uni, uH: this.uH }, vertexShader: 'attribute vec3 aS; varying vec2 vA; uniform float uTime,uH; void main(){ float u=fract(aS.x+uTime*.045), s=aS.y; vec3 q=position+vec3((u*u*16.+sin(aS.x*70.+u*5.)*(1.+u*3.))*.5*s, u*(9.+3.*s)*s*.8, cos(aS.x*40.+u*4.)*(.4+u*2.)*s*.5-u*u*5.*s); vec4 v=viewMatrix*vec4(q,1.); gl_Position=projectionMatrix*v; gl_PointSize=min(uH*.45,uH*(.5+u*3.2)*s/max(1.,-v.z)); vA=vec2(smoothstep(0.,.08,u)*pow(1.-u,1.4)*smoothstep(3.,9.,-v.z),aS.z); }',
      fragmentShader: 'varying vec2 vA; void main(){ vec2 c=gl_PointCoord*2.-1.; float r=length(c); vec3 k=mix(vec3(.82,.83,.84),vec3(.34,.32,.31),vA.y)*(1.-.22*c.y); gl_FragColor=vec4(k,vA.x*.5*smoothstep(1.,.15,r)); }' });
    const o = new THREE.Points(g, m); o.frustumCulled = false; o.renderOrder = 5; this.sides[1].add(o);
  }
  private uH = { value: 800 };
  update(cam: THREE.Vector3, t: Timeline, dt: number) { super.update(cam, t, dt); this.uH.value = innerHeight * Math.min(devicePixelRatio, 1.75); if (t) for (const h of this.hooks) h.o.rotation.y = h.k + Math.sin(this.uni.uTime.value * 0.09 + h.k) * 1.1; }
}

function paint(g: THREE.BufferGeometry, c: number) { const q = g.toNonIndexed(), k = new THREE.Color(c), n = q.attributes.position.count; q.deleteAttribute('uv'); q.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => [k.r, k.g, k.b][i % 3]), 3)); return q; }

/** Strakblauwe zomerlucht met stapelwolken. */
function summerSky(sun: THREE.Vector3, W: number) {
  const H = W / 2, d = new Uint8Array(W * H * 4), enc = (v: number) => 255 * Math.min(1, Math.max(0, v)) ** (1 / 2.2);
  for (let j = 0; j < H; j++) { const el = ((j + 0.5) / H - 0.5) * Math.PI, y = Math.sin(el), ce = Math.cos(el), h = Math.exp(-Math.max(0, y) * 4.2);
    for (let i = 0; i < W; i++) {
      const az = ((i + 0.5) / W - 0.5) * Math.PI * 2, x = Math.cos(az) * ce, z = Math.sin(az) * ce, k = (j * W + i) * 4; let r = 0.055 + 0.52 * h, g = 0.19 + 0.47 * h, b = 0.50 + 0.30 * h;
      const m = x * sun.x + y * sun.y + z * sun.z, gl = Math.exp(-(1 - m) * 9) * 0.22 + (m > 0.9993 ? 1 : 0); r += gl; g += gl * 0.93; b += gl * 0.75;
      if (y > 0.015) { const q = 1 / (y + 0.16), u = x * q * 1.5, v = z * q * 1.5, n = fbm(u + 3, v + 7, 5), c = sstep(0.07, 0.26, n) * sstep(0.015, 0.09, y), lit = sstep(-0.05, 0.22, n - fbm(u + sun.x * 0.22 + 3, v + sun.z * 0.22 + 7, 4)), w = 0.62 + 0.38 * lit; r += (w - r) * c; g += (w * 0.985 - g) * c; b += (w * 0.98 + 0.02 - b) * c; }
      const n = (Math.random() - 0.5) * 1.4; d[k] = enc(r) + n; d[k + 1] = enc(g) + n; d[k + 2] = enc(b) + n; d[k + 3] = 255;
    } }
  const t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true; return t;
}
