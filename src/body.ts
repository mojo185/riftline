import { WATER_FORD, height, roadDist } from './terrain';
import type { Timeline } from './track';

/**
 * Rijtechniek overgenomen uit Dustbreak (src/vehicle.js): een star lichaam op vier
 * geveerde wielen, met grip per band. Assen als in beeld: X oost, Y omhoog, Z zuid.
 * Lokaal: +z vooruit, +y omhoog, +x links.
 */
export const G = 13.5;
export interface Chassis {
  mass: number; hw: number; hf: number; hr: number; R: number; Rf: number; L: number; sag: number;
  acc: number; power: number; vmax: number; grip: number; steer: number; box: [number, number, number]; cy: number;
}
export type V3 = [number, number, number];
export interface Wheel { x: number; z: number; R: number; front: boolean; comp: number; spin: number; om: number; ground: boolean; slip: number }
export type BodyEvent = { t: 'land'; a: number } | { t: 'hit'; a: number; x: number; y: number; z: number; n: V3 } | { t: 'wreck' };

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const DOWN = (v: number) => Math.min(4.5, v * 0.13); // neerwaartse druk
const n3: V3 = [0, 1, 0];
const hAt = (x: number, z: number, t: Timeline) => height(x, -z, t);
function normalAt(x: number, z: number, t: Timeline, e = 0.7) {
  const a = (hAt(x - e, z, t) - hAt(x + e, z, t)) / (2 * e), b = (hAt(x, z - e, t) - hAt(x, z + e, t)) / (2 * e), l = Math.hypot(a, 1, b); n3[0] = a / l; n3[1] = 1 / l; n3[2] = b / l;
}
/** Korte hobbels die de vering laten werken, te klein voor het hoogteraster. */
const bump = (x: number, z: number) => Math.sin(x * 1.9 + Math.sin(z * 0.7) * 2) * Math.sin(z * 2.3 + Math.sin(x * 0.9) * 2);

/** Boost uit Dustbreak: vanaf HOT waarschuwt de motor, bij 1 ontploft hij. */
export const HOT = 0.66;
export const BOOST = { top: 1.24, heat: 0.2, cool: 0.115, air: 0.12, water: 0.75 };

export const steerLimit = (s: Chassis, v: number) => s.steer * lerp(1, 0.24, smooth(4, 42, Math.abs(v)));

export class Body {
  p: V3 = [0, 0, 0]; q: [number, number, number, number] = [0, 0, 0, 1]; v: V3 = [0, 0, 0]; w: V3 = [0, 0, 0];
  x: V3 = [1, 0, 0]; u: V3 = [0, 1, 0]; f: V3 = [0, 0, 1];
  heat = 0; boosting = false; wet = 0;
  I: V3; wheels: Wheel[] = []; hull: V3[] = []; steer = 0; speed = 0; ground = 4; air = 0; upside = 0; damage = 0; wrecked = 0; tumble = 0; slip = 0; ghost = 0; ride: number; events: BodyEvent[] = [];
  constructor(public s: Chassis) {
    const b = s.box, m = s.mass / 3;
    this.I = [m * (b[1] ** 2 + b[2] ** 2) * 1.15, m * (b[0] ** 2 + b[2] ** 2) * 1.1, m * (b[0] ** 2 + b[1] ** 2) * 1.6];
    for (let i = 0; i < 4; i++) { const front = i < 2; this.wheels.push({ x: (i % 2 ? -1 : 1) * s.hw, z: front ? s.hf : -s.hr, R: front ? s.Rf : s.R, front, comp: s.sag, spin: 0, om: 0, ground: true, slip: 0 }); }
    for (const a of [-1, 1]) for (const c of [-1, 1]) { this.hull.push([a * b[0], s.cy - b[1] * 0.62, c * b[2]]); this.hull.push([a * b[0] * 0.72, s.cy + b[1], c * b[2] * 0.45]); }
    this.ride = s.R + s.L - s.sag - 0.13; // hoogte van het midden boven de grond in rust
  }
  /** x, y in baancoördinaten; yaw zoals in de rest van de game. */
  place(x: number, y: number, z: number, yaw: number, speed = 0) {
    const th = yaw + Math.PI / 2; this.p = [x, z + this.ride + 0.12, -y]; this.q = [0, Math.sin(th / 2), 0, Math.cos(th / 2)]; this.v = [Math.cos(yaw) * speed, 0, -Math.sin(yaw) * speed]; this.w = [0, 0, 0];
    this.steer = this.air = this.upside = this.wrecked = this.tumble = this.damage = this.slip = this.heat = this.wet = 0; this.boosting = false; for (const w of this.wheels) w.comp = this.s.sag; this.axes();
  }
  axes() {
    const [a, b, c, d] = this.q, { x, u, f } = this;
    x[0] = 1 - 2 * (b * b + c * c); x[1] = 2 * (a * b + c * d); x[2] = 2 * (a * c - b * d); u[0] = 2 * (a * b - c * d); u[1] = 1 - 2 * (a * a + c * c); u[2] = 2 * (b * c + a * d); f[0] = 2 * (a * c + b * d); f[1] = 2 * (b * c - a * d); f[2] = 1 - 2 * (a * a + b * b);
  }
  impulse(rx: number, ry: number, rz: number, jx: number, jy: number, jz: number) {
    const m = this.s.mass, { v, w, x, u, f, I } = this; v[0] += jx / m; v[1] += jy / m; v[2] += jz / m;
    const tx = ry * jz - rz * jy, ty = rz * jx - rx * jz, tz = rx * jy - ry * jx, a = (tx * x[0] + ty * x[1] + tz * x[2]) / I[0], b = (tx * u[0] + ty * u[1] + tz * u[2]) / I[1], c = (tx * f[0] + ty * f[1] + tz * f[2]) / I[2];
    w[0] += a * x[0] + b * u[0] + c * f[0]; w[1] += a * x[1] + b * u[1] + c * f[1]; w[2] += a * x[2] + b * u[2] + c * f[2];
  }
  invMass(rx: number, ry: number, rz: number, nx: number, ny: number, nz: number) {
    const { x, u, f, I } = this, cx = ry * nz - rz * ny, cy = rz * nx - rx * nz, cz = rx * ny - ry * nx;
    return 1 / this.s.mass + (cx * x[0] + cy * x[1] + cz * x[2]) ** 2 / I[0] + (cx * u[0] + cy * u[1] + cz * u[2]) ** 2 / I[1] + (cx * f[0] + cy * f[1] + cz * f[2]) ** 2 / I[2];
  }
  wreck() {
    if (this.wrecked || this.ghost > 0) return; this.wrecked = 0.0001; this.boosting = false; const { v, w, x, f, p } = this, sp = Math.min(50, Math.hypot(v[0], v[2])), h = Math.abs(Math.sin(p[0] * 12.9 + p[2] * 78.2)), a = (h > 0.5 ? 1 : -1) * (4 + sp * 0.12), b = (h - 0.35) * (2 + sp * 0.13);
    v[1] = Math.max(v[1], 0) + 4 + sp * 0.09; for (let k = 0; k < 3; k++) w[k] += f[k] * a + x[k] * b; this.events.push({ t: 'wreck' });
  }

  /** rough = ruwheid van de weg volgens het baanontwerp, top = topsnelheid op dit wegdek. */
  step(dt: number, input: { throttle: number; brake: number; steer: number; hand: boolean; boost?: boolean }, t: Timeline, rough: number, top: number) {
    const { p, v, w, x, u, f, s } = this, m = s.mass; this.axes();
    if (this.ghost > 0) this.ghost -= dt; if (this.wrecked) this.wrecked += dt; if (this.tumble > 0) this.tumble -= dt;
    v[1] -= G * dt; const vf = v[0] * f[0] + v[1] * f[1] + v[2] * f[2], spd = Math.hypot(v[0], v[1], v[2]), alive = !this.wrecked, loose = this.tumble > 0; this.speed = vf;
    this.steer += clamp((alive ? input.steer * steerLimit(s, vf) : 0) - this.steer, -dt * 2.6, dt * 2.6);
    // Boost maakt de motor heet. Loslaten, springen en water koelen hem af.
    this.boosting = alive && !!input.boost && input.throttle > 0.1; const bo = this.boosting ? 1 : 0;
    if (alive) { this.heat = Math.max(0, this.heat + dt * (bo ? BOOST.heat : -(BOOST.cool + (this.air > 0.25 ? BOOST.air : 0) + this.wet * BOOST.water))); if (this.heat >= 1) { this.heat = 1; this.ghost = 0; this.wreck(); } }
    if (bo) top *= BOOST.top; const vmax = s.vmax * (1 + (BOOST.top - 1) * bo);
    let drive = 0, wets = 0;
    if (alive) {
      drive = input.throttle * Math.min(s.acc, (s.power * (1 + 0.5 * bo)) / Math.max(4, Math.abs(vf))) * (1 + 0.35 * bo) * clamp((vmax - vf) / 6);
      if (input.brake > 0) { if (vf > 1.5) drive -= input.brake * 15; else drive = -input.brake * 6.5 * clamp((11 + vf) / 4); }
    }
    let ground = 0, slip = 0; const cd = Math.cos(this.steer), sd = -Math.sin(this.steer), k = (m * G) / 4 / s.sag, c = 2 * Math.sqrt((k * m) / 4);
    if (alive || this.wrecked < 0.02) for (const wh of this.wheels) {
      const rx0 = x[0] * wh.x + u[0] * 0.13 + f[0] * wh.z, ry0 = x[1] * wh.x + u[1] * 0.13 + f[1] * wh.z, rz0 = x[2] * wh.x + u[2] * 0.13 + f[2] * wh.z, ax = p[0] + rx0, ay = p[1] + ry0, az = p[2] + rz0, ex = ax - u[0] * s.L, ez = az - u[2] * s.L;
      normalAt(ex, ez, t); const off = clamp((roadDist(ex, -ez, t) - 0.5) / 3), rg = lerp(rough, 2.2, off), h = hAt(ex, ez, t) + bump(ex, ez) * 0.014 * rg * clamp(spd / 8), un = u[0] * n3[0] + u[1] * n3[1] + u[2] * n3[2], old = wh.comp;
      wh.ground = false; let comp = 0; if (un > 0.25) comp = s.L + wh.R - ((ax - ex) * n3[0] + (ay - h) * n3[1] + (az - ez) * n3[2]) / un;
      if (comp > 0) {
        const cv = clamp((comp - old) / dt, -8, 8), over = comp - s.L * 0.72; let F = k * comp + c * (cv > 0 ? 0.5 : 1.25) * cv; if (over > 0) F += k * 3 * over + (cv > 0 ? c * 0.8 * cv : 0); F = clamp(F, 0, m * G * 2.2); wh.comp = Math.min(comp, s.L); wh.ground = true; ground++;
        const l = s.L + wh.R - comp, rx = rx0 - u[0] * l, ry = ry0 - u[1] * l, rz = rz0 - u[2] * l; this.impulse(rx, ry, rz, n3[0] * F * dt, n3[1] * F * dt, n3[2] * F * dt);
        let dx = f[0], dy = f[1], dz = f[2]; if (wh.front) { dx = f[0] * cd + x[0] * sd; dy = f[1] * cd + x[1] * sd; dz = f[2] * cd + x[2] * sd; }
        const dn = dx * n3[0] + dy * n3[1] + dz * n3[2]; dx -= dn * n3[0]; dy -= dn * n3[1]; dz -= dn * n3[2]; const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
        const lx = n3[1] * dz - n3[2] * dy, ly = n3[2] * dx - n3[0] * dz, lz = n3[0] * dy - n3[1] * dx, px = v[0] + w[1] * rz - w[2] * ry, py = v[1] + w[2] * rx - w[0] * rz, pz = v[2] + w[0] * ry - w[1] * rx, vl = px * dx + py * dy + pz * dz, vs = px * lx + py * ly + pz * lz;
        const wet = clamp((WATER_FORD - h) * 2), steep = smooth(0.45, 0.72, n3[1]), mu = s.grip * 1.12 * (1 - 0.14 * off) * (1 - 0.08 * wet) * (0.15 + 0.85 * steep), hb = input.hand && !wh.front && alive, grip = mu * lerp(F, (m * G) / 4, 0.35);
        let Fs = -Math.sin(1.45 * Math.atan(7.5 * Math.atan2(vs, Math.abs(vl) + 2.2))) * grip * (hb ? 0.5 : wh.front ? 1 : 1.08), Fl = ((drive * m) / 4) * (0.4 + 0.6 * steep);
        const cap = Math.abs(vs) * m * 0.25 / dt; Fs = clamp(Fs, -cap, cap);
        if (hb) Fl = -Math.sign(vl) * Math.min(grip * 0.75, (Math.abs(vl) * m * 0.2) / dt);
        Fl -= vl * m * (0.006 + 0.02 * off + 0.035 * wet) + (vl > top ? (vl - top) * m * 0.14 : 0); if (alive && input.throttle < 0.05 && input.brake < 0.05) Fl -= vl * m * 0.03; Fl = clamp(Fl, -grip * 1.25, grip * 1.25);
        const lift = loose ? 0.1 : 0.62; this.impulse(rx + u[0] * lift, ry + u[1] * lift, rz + u[2] * lift, (dx * Fl + lx * Fs) * dt, (dy * Fl + ly * Fs) * dt, (dz * Fl + lz * Fs) * dt);
        wh.slip = Math.abs(vs) + (hb ? Math.abs(vl) * 0.6 : 0); slip += wh.slip / 4; wets += wet / 4; wh.om = hb ? 0 : vl / wh.R;
      } else { wh.comp = Math.max(0, old - dt * 3); wh.slip = 0; wh.om += input.throttle * 12 * dt; }
      wh.spin += wh.om * dt;
    }
    this.ground = ground; this.slip = slip; this.wet = wets;
    if (alive && ground > 1) { const g = DOWN(spd) * dt; v[0] -= u[0] * g; v[1] -= u[1] * g; v[2] -= u[2] * g; }
    if (ground) { if (this.air > 0.3) this.events.push({ t: 'land', a: this.air }); this.air = 0; }
    else if (alive) { // in de lucht zacht met het terrein mee draaien, met een beetje invloed van gas en rem
      this.air += dt; normalAt(p[0] + v[0] * 0.35, p[2] + v[2] * 0.35, t, 1.4); const g = (loose ? 0 : 3.4) * dt; w[0] += (u[1] * n3[2] - u[2] * n3[1]) * g; w[1] += (u[2] * n3[0] - u[0] * n3[2]) * g * 0.2; w[2] += (u[0] * n3[1] - u[1] * n3[0]) * g;
      const pc = (input.brake - input.throttle * 0.25) * 0.9 * dt; for (let i = 0; i < 3; i++) w[i] += x[i] * pc; w[1] -= input.steer * 0.8 * dt;
    }
    if (alive && ground > 1) { // stuurhulp: de neus volgt het stuur, en een te grote slip wordt opgevangen
      const want = clamp((-this.steer * vf) / (s.hf + s.hr), -1.5, 1.5) * (input.hand ? 1.35 : 1), yr = w[0] * u[0] + w[1] * u[1] + w[2] * u[2], sl = vf > 6 ? Math.asin(clamp((v[0] * x[0] + v[2] * x[2]) / (spd || 1), -1, 1)) : 0, over = input.hand ? 0 : Math.sign(sl) * Math.max(0, Math.abs(sl) - 0.36) * 9, a = (clamp(want - yr, -3, 3) * 2.2 + over) * dt * (ground / 4);
      for (let i = 0; i < 3; i++) w[i] += u[i] * a;
    }
    if (alive && !loose && ground < 3 && this.air < 0.3 && u[1] < 0.88 && u[1] > -0.2) { const g = 5.5 * dt; w[0] -= u[2] * g; w[2] += u[0] * g; }
    const dmp = Math.exp(-dt * (this.wrecked ? 0.25 : loose ? 0.35 : ground ? 1.5 : 1.3)); for (let i = 0; i < 3; i++) w[i] *= dmp;
    const dr = Math.exp(-dt * (0.004 + spd * 0.0006)); v[0] *= dr; v[2] *= dr;
    if (alive && ground > 2 && !input.throttle && !input.brake && spd < 1.5) { const h = Math.exp(-dt * 7); v[0] *= h; v[2] *= h; }
    for (const b of this.hull) { // carrosserie tegen de grond
      const rx = x[0] * b[0] + u[0] * b[1] + f[0] * b[2], ry = x[1] * b[0] + u[1] * b[1] + f[1] * b[2], rz = x[2] * b[0] + u[2] * b[1] + f[2] * b[2], pen = hAt(p[0] + rx, p[2] + rz, t) - (p[1] + ry); if (pen <= 0) continue;
      if (u[1] < -0.2 && b[1] > s.cy) this.wreck();
      normalAt(p[0] + rx, p[2] + rz, t); this.contact(rx, ry, rz, n3[0], n3[1], n3[2], pen * n3[1], n3[1] > 0.7 ? 0 : 0.1, 0.45, n3[1] < 0.62 ? 17 : 1e9);
    }
    const wm = Math.hypot(w[0], w[1], w[2]), wx = this.wrecked ? 12 : 9; if (wm > wx) for (let i = 0; i < 3; i++) w[i] *= wx / wm;
    for (let i = 0; i < 3; i++) p[i] += v[i] * dt;
    const q = this.q, h = dt * 0.5, [a, b, cc, d] = q; q[0] += h * (w[0] * d + w[1] * cc - w[2] * b); q[1] += h * (w[1] * d + w[2] * a - w[0] * cc); q[2] += h * (w[2] * d + w[0] * b - w[1] * a); q[3] += h * (-w[0] * a - w[1] * b - w[2] * cc); const l = Math.hypot(q[0], q[1], q[2], q[3]); for (let i = 0; i < 4; i++) q[i] /= l;
    if (u[1] < 0.25 && spd < 9) this.upside += dt; else this.upside = Math.max(0, this.upside - dt * 2);
  }
  /** Botsing in punt r met normaal n. Geeft de snelheid waarmee de wagen het vlak raakte. */
  contact(rx: number, ry: number, rz: number, nx: number, ny: number, nz: number, pen: number, rest: number, mu: number, limit: number) {
    const { p, v, w } = this, px = v[0] + w[1] * rz - w[2] * ry, py = v[1] + w[2] * rx - w[0] * rz, pz = v[2] + w[0] * ry - w[1] * rx, vn = px * nx + py * ny + pz * nz, push = Math.min(pen, 0.6) * 0.3; p[0] += nx * push; p[1] += ny * push; p[2] += nz * push;
    if (vn >= 0) return 0; const j = (-(1 + rest) * vn) / this.invMass(rx, ry, rz, nx, ny, nz); this.impulse(rx, ry, rz, nx * j, ny * j, nz * j);
    let tx = px - vn * nx, ty = py - vn * ny, tz = pz - vn * nz; const tl = Math.hypot(tx, ty, tz); if (tl > 0.05) { tx /= tl; ty /= tl; tz /= tl; const jt = Math.min(mu * j, tl / this.invMass(rx, ry, rz, tx, ty, tz)); this.impulse(rx, ry, rz, -tx * jt, -ty * jt, -tz * jt); }
    if (-vn > 3) { this.events.push({ t: 'hit', a: -vn, x: p[0] + rx, y: p[1] + ry, z: p[2] + rz, n: [nx, ny, nz] }); this.damage = Math.min(1, this.damage + (-vn - 3) * 0.012); if (-vn > limit) this.wreck(); }
    return -vn;
  }
}

/** Twee wagens tegen elkaar. Alleen een echte ram met vaart maakt een wagen stuk; schuren niet. */
export function collideBodies(a: Body, b: Body) {
  const dx = a.p[0] - b.p[0], dy = a.p[1] - b.p[1], dz = a.p[2] - b.p[2]; if (a.ghost > 0 || b.ghost > 0 || dx * dx + dy * dy + dz * dz > 60) return;
  const av = [...a.v], bv = [...b.v];
  for (const i of [-1, 1]) for (const j of [-1, 1]) {
    const la = i * a.s.box[2] * 0.5, lb = j * b.s.box[2] * 0.5, ra = a.s.box[0] * 1.12, rb = b.s.box[0] * 1.12, ax = a.f[0] * la, ay = a.f[1] * la, az = a.f[2] * la, bx = b.f[0] * lb, by = b.f[1] * lb, bz = b.f[2] * lb;
    let nx = dx + ax - bx, ny = (dy + ay - by) * 0.8, nz = dz + az - bz; const d = Math.hypot(nx, ny, nz), pen = ra + rb - d; if (pen <= 0 || d < 1e-4) continue; nx /= d; ny /= d; nz /= d;
    const ma = a.s.mass, mb = b.s.mass, t = ma + mb, k = pen * 0.35; for (const [q, n] of [nx, ny, nz].entries()) { a.p[q] += (n * k * mb) / t; b.p[q] -= (n * k * ma) / t; }
    const vn = (a.v[0] - b.v[0]) * nx + (a.v[1] - b.v[1]) * ny + (a.v[2] - b.v[2]) * nz; if (vn >= 0) continue;
    const J = (-1.3 * vn) / (a.invMass(ax, ay, az, nx, ny, nz) + b.invMass(bx, by, bz, nx, ny, nz)); a.impulse(ax, ay, az, nx * J, ny * J, nz * J); b.impulse(bx, by, bz, -nx * J, -ny * J, -nz * J);
    const mx = b.p[0] + bx + nx * rb, my = b.p[1] + by + ny * rb, mz = b.p[2] + bz + nz * rb;
    for (const [c, o, q, ov] of [[a, b, 1, bv], [b, a, -1, av]] as [Body, Body, number, number[]][]) {
      const dv = J / c.s.mass, to = (e: number[]) => q * (nx * e[0] + ny * e[1] + nz * e[2]); if (-vn > 1.5) c.events.push({ t: 'hit', a: -vn, x: mx, y: my, z: mz, n: [nx * q, ny * q, nz * q] });
      const heavy = o.s.mass > c.s.mass * 2.2, struck = to(o.f) > 0.55 && to(ov) > 0, rams = !struck && to(c.f) < -0.55 && to(ov) < 4, side = to(c.x);
      if (dv > (struck && c.s.mass < o.s.mass * 2.2 ? 4.5 : 8) && !c.wrecked && Math.abs(side) > 0.55) { c.tumble = Math.max(c.tumble, Math.min(1.5, dv * 0.13)); const r = -side * Math.min(5, dv * 0.55); for (let i2 = 0; i2 < 3; i2++) c.w[i2] += c.f[i2] * r; c.v[1] += Math.min(3, dv * 0.35); }
      const limit = (struck ? (o.boosting ? (heavy ? 7.5 : 5.5) : 10.5) : rams ? (heavy ? 17 : 1e9) : 15) * (1 - 0.35 * c.damage); if (dv > limit) c.wreck(); else if (dv > 2) c.damage = Math.min(1, c.damage + (dv - 2) * (struck ? 0.045 : 0.018));
    }
  }
}
