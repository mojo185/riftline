import * as THREE from 'three';

/** Deuken, naar Dustbreak (src/dents.js): elke klap drukt het plaatwerk rond de geraakte plek in. Rekent alleen op het moment van de klap. */
const fold = (t: number) => Math.abs(t - 2 * Math.floor(t * 0.5) - 1) * 2 - 1;
type G = THREE.BufferGeometry;

/** Knipt lange driehoeken in kleinere, zodat een vlak paneel kan kreuken. Behoudt alle eigenschappen per hoekpunt. */
export function refine(g0: G, max: number): G {
  const g = g0.index ? g0.toNonIndexed() : g0, names = ['position', ...Object.keys(g.attributes).filter((k) => k !== 'position')], A = names.map((k) => g.attributes[k]), out: number[][] = [];
  const far = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), mix = (a: number[], b: number[]) => a.map((q, i) => (q + b[i]) / 2);
  const cut = (a: number[], b: number[], c: number[], r: number): void => {
    const x = far(a, b), y = far(b, c), z = far(c, a), m = Math.max(x, y, z); if (r > 7 || m <= max) { out.push(a, b, c); return; }
    // Altijd de langste rand halveren: buren delen die rand, dus er ontstaan geen kieren.
    if (m === x) { const p = mix(a, b); cut(a, p, c, r + 1); cut(p, b, c, r + 1); } else if (m === y) { const p = mix(b, c); cut(a, b, p, r + 1); cut(a, p, c, r + 1); } else { const p = mix(c, a); cut(a, b, p, r + 1); cut(p, b, c, r + 1); }
  };
  const get = (i: number) => A.flatMap((a) => Array.from({ length: a.itemSize }, (_, c) => a.getComponent(i, c)));
  for (let i = 0; i < A[0].count; i += 3) cut(get(i), get(i + 1), get(i + 2), 0);
  const o = new THREE.BufferGeometry(); let at = 0; names.forEach((k, q) => { const n = A[q].itemSize, d = new Float32Array(out.length * n); out.forEach((v, i) => { for (let c = 0; c < n; c++) d[i * n + c] = v[at + c]; }); at += n; o.setAttribute(k, new THREE.BufferAttribute(d, n)); }); return o;
}

export class Dents {
  private rest: { g: G; p: Float32Array; n: Float32Array; d: Float32Array }[]; private used = false;
  constructor(geos: G[], private limit: number) { this.rest = geos.map((g) => ({ g, p: (g.attributes.position.array as Float32Array).slice(), n: (g.attributes.normal.array as Float32Array).slice(), d: new Float32Array(g.attributes.position.count * 3) })); }
  reset() { if (!this.used) return; this.used = false; for (const r of this.rest) { r.d.fill(0); (r.g.attributes.position.array as Float32Array).set(r.p); (r.g.attributes.normal.array as Float32Array).set(r.n); r.g.attributes.position.needsUpdate = r.g.attributes.normal.needsUpdate = true; } }
  /** x,y,z = plek, n = richting naar binnen, power = klap in m/s. */
  hit(x: number, y: number, z: number, nx: number, ny: number, nz: number, power: number) {
    const deep = Math.min(0.42, Math.max(0, (power - 1.5) * 0.04)), rad = 0.5 + Math.min(0.7, power * 0.05); if (deep < 0.02) return; this.used = true;
    // De botsvorm is een doos: zoek eerst het plaatwerk dat er het dichtst bij ligt.
    let bd = 1e9, bx = x, by = y, bz = z; for (const { p } of this.rest) for (let i = 0; i < p.length; i += 9) { const d = (p[i] - x) ** 2 + (p[i + 1] - y) ** 2 + (p[i + 2] - z) ** 2; if (d < bd) { bd = d; bx = p[i]; by = p[i + 1]; bz = p[i + 2]; } }
    for (const { g, p, d } of this.rest) {
      const P = g.attributes.position.array as Float32Array, N = g.attributes.normal.array as Float32Array; let any = false;
      for (let t = 0; t < p.length; t += 9) {
        let touched = false;
        for (let i = t; i < t + 9; i += 3) {
          const X = p[i], Y = p[i + 1], Z = p[i + 2], q = ((X - bx) ** 2 + (Y - by) ** 2 + (Z - bz) ** 2) / (rad * rad); if (q >= 1) continue; touched = true;
          const w = (1 - q) * (1 - q), f1 = fold(X * 3.1 + Y * 5.3 + Z * 1.7), f2 = fold(Z * 4.7 - Y * 3.4 + X * 1.3), k = deep * w * (0.86 + 0.26 * f1), c = deep * w * 0.34;
          let a = d[i] + nx * k + c * f2 * (1 - Math.abs(nx)), b = d[i + 1] + ny * k + c * f1 * 0.7, e = d[i + 2] + nz * k + c * fold(X * 4.1 - Y * 2.9) * (1 - Math.abs(nz)); const m = Math.hypot(a, b, e); if (m > this.limit) { const s = (this.limit + (m - this.limit) * 0.15) / m; a *= s; b *= s; e *= s; }
          d[i] = a; d[i + 1] = b; d[i + 2] = e; P[i] = X + a; P[i + 1] = Y + b; P[i + 2] = Z + e;
        }
        if (!touched) continue; any = true; // scherpe vouwen: normaal per driehoek
        const ux = P[t + 3] - P[t], uy = P[t + 4] - P[t + 1], uz = P[t + 5] - P[t + 2], vx = P[t + 6] - P[t], vy = P[t + 7] - P[t + 1], vz = P[t + 8] - P[t + 2], a = uy * vz - uz * vy, b = uz * vx - ux * vz, c = ux * vy - uy * vx, l = Math.hypot(a, b, c); if (l < 1e-9) continue;
        for (let i = t; i < t + 9; i += 3) { N[i] = a / l; N[i + 1] = b / l; N[i + 2] = c / l; }
      }
      if (any) g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = true;
    }
  }
}
