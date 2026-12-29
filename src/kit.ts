import * as THREE from 'three';

/** Verzamelt veel kleine vormen tot enkele grote meshes per stuk stad. Punten in beeldcoördinaten. */
class Buf { p: number[] = []; n: number[] = []; c: number[] = []; u: number[] = []; i: number[] = []; }
const CH = 220, col = new THREE.Color();
export class Kit {
  private bufs = new Map<string, Buf>();
  constructor(public mat: THREE.Material, private shadow = true, private uv = false) {}
  private at(x: number, z: number) { const k = `${Math.floor(x / CH)}|${Math.floor(z / CH)}`; let b = this.bufs.get(k); if (!b) this.bufs.set(k, (b = new Buf())); return b; }
  /** Vier hoeken tegen de klok in, gezien vanaf de zichtbare kant. */
  quad(a: number[], b: number[], c: number[], d: number[], color: number | THREE.Color, uv?: number[], two = false) {
    const g = this.at(a[0], a[2]), k = g.p.length / 3, ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const q = color instanceof THREE.Color ? color : col.set(color); for (const v of [a, b, c, d]) { g.p.push(v[0], v[1], v[2]); g.n.push(nx, ny, nz); g.c.push(q.r, q.g, q.b); } if (this.uv) g.u.push(...(uv ?? [0, 0, 1, 0, 1, 1, 0, 1]));
    g.i.push(k, k + 1, k + 2, k, k + 2, k + 3); if (two) g.i.push(k, k + 2, k + 1, k, k + 3, k + 2);
  }
  /** Doos om (x,y,z): L langs yaw, W dwars, H hoog. pitch kantelt de lengteas omhoog. */
  box(x: number, y: number, z: number, L: number, W: number, H: number, yaw: number, color: number | THREE.Color, pitch = 0) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), f = [cy * cp, sp, -sy * cp], s = [-sy, 0, -cy], u = [-cy * sp, cp, sy * sp], v = (a: number, b: number, c: number) => [0, 1, 2].map((k) => [x, y, z][k] + (f[k] * L * a + s[k] * W * b + u[k] * H * c) / 2);
    const F = (a: number[], b: number[], c: number[], d: number[]) => this.quad(v(a[0], a[1], a[2]), v(b[0], b[1], b[2]), v(c[0], c[1], c[2]), v(d[0], d[1], d[2]), color);
    F([1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]); F([-1, 1, -1], [-1, -1, -1], [-1, -1, 1], [-1, 1, 1]); F([1, 1, -1], [-1, 1, -1], [-1, 1, 1], [1, 1, 1]); F([-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]); F([-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]); F([-1, 1, -1], [1, 1, -1], [1, -1, -1], [-1, -1, -1]);
  }
  /** Balk tussen twee punten. */
  beam(a: number[], b: number[], w: number, color: number | THREE.Color, h = w) { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(d[0], d[1], d[2]); this.box((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, l, w, h, Math.atan2(-d[2], d[0]), color, Math.asin(d[1] / l)); }
  build(into: THREE.Object3D) {
    for (const b of this.bufs.values()) { const g = new THREE.BufferGeometry(), f = (a: number[], n: number) => new THREE.Float32BufferAttribute(a, n); g.setAttribute('position', f(b.p, 3)); g.setAttribute('normal', f(b.n, 3)); g.setAttribute('color', f(b.c, 3)); if (this.uv) g.setAttribute('uv', f(b.u, 2)); g.setIndex(b.i); const m = new THREE.Mesh(g, this.mat); m.castShadow = this.shadow; m.receiveShadow = this.shadow; m.matrixAutoUpdate = false; into.add(m); }
    this.bufs.clear();
  }
}
