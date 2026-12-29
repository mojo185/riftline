export interface P { x: number; y: number }

/** Centripetale Catmull-Rom door p1..p2. */
export function cr(p0: P, p1: P, p2: P, p3: P, u: number): P {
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

/** Afstand langs de gesloten vloeiende lijn tot elk punt; het laatste getal is de hele ronde. */
export function arc(pts: P[]): number[] {
  const n = pts.length, at = (i: number) => pts[(i + n) % n], out = [0]; let d = 0;
  for (let i = 0; i < n; i++) { let q = at(i); for (let k = 1; k <= 48; k++) { const p = cr(at(i - 1), at(i), at(i + 1), at(i + 2), k / 48); d += Math.hypot(p.x - q.x, p.y - q.y); q = p; } out.push(d); }
  return out;
}
