import { EDGES, J8_GAP, J8_LIP, LAP, PORTALS, edgeById, main, nearest, stationAt, stationDelta, wAt, zAt, type Edge, type Timeline } from './track';
import { WATER_FORD, height, roadDist } from './terrain';
import { solidsNear } from './scatter';
import { anchorDamage, createSections, isOpen, stepSections, type Racer, type Section, type SectionEvent } from './sections';

export type ClassId = 'buggy' | 'rally' | 'truck';
export interface Spec {
  id: ClassId; name: string; label: string; top: number; accel: number; grip: number; roughMax: number;
  mass: number; radius: number; halfL: number; halfW: number; anchorHit: number; blurb: string;
}
/** Waarden uit bijlage A en 7.3 van Dual Peaks v0.2. Namen en uiterlijk zijn eigen ontwerp. */
export const SPECS: Record<ClassId, Spec> = {
  buggy: { id: 'buggy', name: 'WESP', label: 'Buggy', top: 43, accel: 7.9, grip: 0.89, roughMax: 40, mass: 850, radius: 1.35, halfL: 1.35, halfW: 0.95, anchorHit: 35, blurb: 'Licht en wendbaar. Springt graag.' },
  rally: { id: 'rally', name: 'VALK', label: 'Rally', top: 46, accel: 8.0, grip: 0.96, roughMax: 36, mass: 1300, radius: 1.4, halfL: 1.4, halfW: 0.95, anchorHit: 40, blurb: 'Snelst op glad terrein. Haat puin.' },
  truck: { id: 'truck', name: 'BIZON', label: 'Truck', top: 42, accel: 7.2, grip: 0.88, roughMax: 46, mass: 3200, radius: 1.75, halfL: 1.9, halfW: 1.2, anchorHit: 65, blurb: 'Zwaar. Duwt alles opzij en breekt steunen.' },
};

export interface Input { throttle: number; brake: number; steer: number; hand: boolean }
/** Startplaats in een kamer. mine = jouw auto, remote = wordt door een ander toestel gereden. */
export interface Slot { cls: ClassId; name: string; bot: boolean; mine: boolean; remote: boolean }
/** Laatste ontvangen stand van een auto op een ander toestel. */
export interface NetPose { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; yawRate: number; pitch: number; roll: number; age: number; progress: number; edge: Edge }
export interface Car extends Racer {
  net: NetPose | null;
  id: number; name: string; spec: Spec; player: boolean; bot: boolean; remote: boolean; color: number;
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  yaw: number; pitch: number; roll: number; yawRate: number;
  grounded: boolean; air: number; landing: number; slip: number; timeline: Timeline;
  progress: number; edge: Edge; side: number; dist: number;
  input: Input; steerPos: number; ghost: number; stuck: number; finished: number; hits: Record<string, number>;
  damage: number; lastPortal: number; wrongWay: number;
  route: Edge | null; decided: number; lane: number; laneNow: number; skill: number; bestLap: number; lapStart: number;
}
export type SimEvent =
  | { type: 'portal'; car: Car } | { type: 'crash'; car: Car; power: number } | { type: 'recover'; car: Car }
  | { type: 'land'; car: Car; power: number } | { type: 'anchorHit'; car: Car; section: Section; dmg: number } | { type: 'lap'; car: Car; time: number }
  | { type: 'finish'; car: Car } | { type: 'section'; ev: SectionEvent };

const G = 9.81;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const BOT_NAMES = ['Mika', 'Sanne', 'Rook', 'Ayla', 'Dries', 'Vos', 'Noor'];
export const COLORS = [0xb9bcbd, 0x1d5f8f, 0xb8a03a, 0x2f6b46, 0x8c1f1f, 0xc8420f, 0x4a3a78, 0x1f8a86];

export class Sim {
  cars: Car[] = [];
  sections = createSections();
  time = 0;
  started = false;
  events: SimEvent[] = [];
  private seed: number;
  /** Alleen de host rekent bots en de gevolgen van gebroken steunen uit. */
  host = true;
  constructor(public laps: number, playerClass: ClassId | null, seed = 7, slots?: Slot[]) {
    this.seed = seed;
    if (slots) { slots.forEach((q, i) => { const c = this.spawn(i, q.name, SPECS[q.cls], q.mine, -(i < 4 ? 12 : 26), ((i % 4) - 1.5) * 5.2); c.bot = q.bot; c.remote = q.remote; this.cars.push(c); }); return; }
    const order: ClassId[] = ['rally', 'truck', 'buggy', 'rally', 'buggy', 'truck', 'buggy', 'rally'];
    for (let i = 0; i < 8; i++) {
      const player = playerClass !== null && i === 5; // speler start op de tweede rij
      const spec = SPECS[player ? playerClass! : order[i]];
      const back = i < 4 ? 12 : 26, lat = (i % 4 - 1.5) * 5.2;
      this.cars.push(this.spawn(i, player ? 'Jij' : BOT_NAMES[i > 5 && playerClass !== null ? i - 1 : i % 7], spec, player, -back, lat));
    }
  }
  private rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }

  private spawn(id: number, name: string, spec: Spec, player: boolean, progress: number, lat: number): Car {
    const st = (progress + LAP) % LAP, i = Math.round((st / LAP) * (main.n - 1));
    const x = main.x[i] - main.ty[i] * lat, y = main.y[i] + main.tx[i] * lat;
    return {
      id, name, spec, player, bot: !player, remote: false, net: null, color: COLORS[id], x, y, z: height(x, y, 0), vx: 0, vy: 0, vz: 0,
      yaw: Math.atan2(main.ty[i], main.tx[i]), pitch: 0, roll: 0, yawRate: 0, grounded: true, air: 0, landing: 0, slip: 0, timeline: 0,
      progress, station: st, prevStation: st, lap: Math.floor(progress / LAP) + 1, edge: main, side: lat, dist: Math.abs(lat),
      input: { throttle: 0, brake: 0, steer: 0, hand: false }, steerPos: 0, ghost: 0, stuck: 0, finished: 0, hits: {}, damage: 0, lastPortal: -9, wrongWay: 0,
      route: null, decided: -1, lane: (this.rnd() - 0.5) * 1.1, laneNow: clamp(lat / 9, -1, 1), skill: 0.93 + this.rnd() * 0.07, bestLap: 0, lapStart: 0,
    };
  }

  /** De host is weg of een speler stopt: deze auto rijdt hier verder als bot. */
  adopt(c: Car) { c.remote = false; c.bot = true; c.net = null; c.route = null; c.decided = -1; c.stuck = 0; }

  get ranking() {
    return [...this.cars].sort((a, b) => (a.finished && b.finished ? a.finished - b.finished : a.finished ? -1 : b.finished ? 1 : b.progress - a.progress));
  }

  step(dt: number) {
    this.events = [];
    if (this.started) this.time += dt;
    for (const c of this.cars) {
      if (c.remote) { this.follow(c, dt); continue; }
      if (c.bot || c.finished) this.drive(c, dt);
      if (!this.started) c.input.throttle = 0;
      this.move(c, dt);
    }
    this.collide();
    for (const c of this.cars) if (!c.remote) this.track(c, dt);
    if (this.started && this.host) for (const ev of stepSections(this.sections, this.cars.filter((c) => !c.finished), this.laps, dt)) this.events.push({ type: 'section', ev });
  }

  /** Auto van een ander toestel: vooruit rekenen en de fout rustig wegwerken. */
  private follow(c: Car, dt: number) {
    c.prevStation = c.station; const n = c.net; if (!n) return;
    n.age += dt; if (n.age > 0.6) { const k = Math.exp(-dt * 5); n.vx *= k; n.vy *= k; n.vz = 0; }
    n.x += n.vx * dt; n.y += n.vy * dt; n.z += n.vz * dt; if (n.age < 0.3) n.yaw += n.yawRate * dt;
    const g = height(n.x, n.y, c.timeline); if (c.grounded || n.z < g) n.z = Math.max(g, n.z - 6 * dt);
    const ex = n.x - c.x, ey = n.y - c.y, far = Math.hypot(ex, ey) > 14, k = far ? 1 : 1 - Math.exp(-dt * 9);
    c.x += c.vx * dt + (n.x - c.x - c.vx * dt) * k; c.y += c.vy * dt + (n.y - c.y - c.vy * dt) * k; c.z += (n.z - c.z) * (far ? 1 : 1 - Math.exp(-dt * 16));
    c.vx += (n.vx - c.vx) * k; c.vy += (n.vy - c.vy) * k; c.vz = n.vz; c.yawRate = n.yawRate;
    c.yaw += Math.atan2(Math.sin(n.yaw - c.yaw), Math.cos(n.yaw - c.yaw)) * k; c.pitch += (n.pitch - c.pitch) * k; c.roll += (n.roll - c.roll) * k; c.landing *= Math.exp(-dt * 6);
    c.progress = n.progress; c.station = ((n.progress % LAP) + LAP) % LAP; c.edge = n.edge; if (c.ghost > 0) c.ghost -= dt;
  }

  private move(c: Car, dt: number) {
    const s = c.spec, t = c.timeline, cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), L = s.halfL, W = s.halfW;
    const hf = height(c.x + cy * L, c.y + sy * L, t), hb = height(c.x - cy * L, c.y - sy * L, t);
    const hl = height(c.x - sy * W, c.y + cy * W, t), hr = height(c.x + sy * W, c.y - cy * W, t);
    const hc = height(c.x, c.y, t), gz = Math.max((hf + hb) / 2, hc);
    // Hangt een kant boven een afgrond, dan telt alleen de kant met houvast.
    const slope2 = (a: number, b: number, r: number) => (hc - a > r * 0.9 && hc - b < r * 0.9 ? (hc - b) / r : hc - b > r * 0.9 && hc - a < r * 0.9 ? (a - hc) / r : (a - b) / (2 * r));
    const sl = slope2(hf, hb, L), bank = slope2(hl, hr, W);
    // Grondnormaal in wereldassen
    let nx = -sl * cy + bank * sy, ny = -sl * sy - bank * cy, nz = 1; const nl = Math.hypot(nx, ny, 1); nx /= nl; ny /= nl; nz /= nl;
    const inp = c.input;
    c.steerPos += clamp(inp.steer - c.steerPos, -dt * 5.5, dt * 5.5);
    const was = c.grounded;
    c.grounded = c.z <= gz + 0.06;
    c.vz -= G * 1.25 * dt; // iets zwaarder dan echt: sprongen blijven leesbaar
    if (c.grounded) {
      const vn = c.vx * nx + c.vy * ny + c.vz * nz;
      if (vn < 0) {
        if (!was) { c.landing = Math.min(1, -vn / 9); if (-vn > 3) this.events.push({ type: 'land', car: c, power: -vn }); if (-vn > 9) c.damage = Math.min(100, c.damage + (-vn - 9) * 2); }
        c.vx -= vn * nx; c.vy -= vn * ny; c.vz -= vn * nz;
      }
      c.z += Math.max(0, gz - c.z);
      // Rij-assen in het vlak
      let fx = cy - nx * (cy * nx + sy * ny), fy = sy - ny * (cy * nx + sy * ny), fz = -nz * (cy * nx + sy * ny); const fl = Math.hypot(fx, fy, fz); fx /= fl; fy /= fl; fz /= fl;
      const rx = fy * nz - fz * ny, ry = fz * nx - fx * nz, rz = fx * ny - fy * nx;
      let v = c.vx * fx + c.vy * fy + c.vz * fz, lat = c.vx * rx + c.vy * ry + c.vz * rz;
      const off = roadDist(c.x, c.y, t), offroad = clamp((off - 0.5) / 3, 0, 1);
      const rough = c.edge.rough[t] * (1 - offroad) + 2.2 * offroad, wet = c.z < WATER_FORD + 0.1 ? 1 : 0;
      const tract = nz > 0.8 ? 1 : clamp((nz - 0.62) / 0.18, 0, 1), dmg = 1 - c.damage * 0.0012;
      const top = s.top * dmg, soft = Math.min(top, s.roughMax / Math.max(0.6, rough) * 1.0 + 6);
      if (inp.throttle > 0) v += s.accel * inp.throttle * tract * Math.max(0, 1 - Math.pow(Math.max(0, v) / top, 2.4)) * dt * (v < 0 ? 2 : 1.12);
      if (inp.brake > 0) { if (v > 0.5) v -= 15 * inp.brake * dt; else v = Math.max(-9, v - 5 * inp.brake * dt); }
      if (inp.throttle === 0 && inp.brake === 0) v -= Math.sign(v) * Math.min(Math.abs(v), 1.6 * dt);
      if (v > soft) v -= (v - soft) * (0.5 + offroad * 0.9) * dt;
      if (wet) v -= v * 0.10 * dt;
      const mu = s.grip * (1 - 0.18 * offroad) * (1 - 0.1 * wet) * 1.28 * tract;
      const av = Math.abs(v), kmax = Math.min(1 / 7, (mu * G * (inp.hand ? 1.5 : 1.12)) / Math.max(20, av * av));
      const target = -c.steerPos * kmax * v;
      c.yawRate += (target - c.yawRate) * Math.min(1, dt * 9);
      const hold = mu * G * (inp.hand ? 0.35 : 1.25) * dt;
      lat -= clamp(lat * Math.min(1, dt * 14), -hold, hold);
      if (inp.hand) v -= Math.sign(v) * Math.min(Math.abs(v), 3.5 * dt);
      c.slip = Math.abs(lat);
      c.vx = v * fx + lat * rx; c.vy = v * fy + lat * ry; c.vz = v * fz + lat * rz;
      // De snelheid draait grotendeels mee met de neus.
      const dy = c.yawRate * dt; c.yaw += dy;
      const g2 = inp.hand ? 0.45 : 0.92, ca = Math.cos(dy * g2), sa = Math.sin(dy * g2), ox = c.vx;
      c.vx = ox * ca - c.vy * sa; c.vy = ox * sa + c.vy * ca;
      const k = Math.min(1, dt * 11); c.pitch += (Math.atan(sl) - c.pitch) * k; c.roll += (Math.atan(bank) - c.roll) * k;
      if (was) c.air = 0;
    } else {
      c.air += dt; c.slip = 0;
      c.yawRate *= 1 - dt * 1.2; c.yaw += (c.yawRate - c.steerPos * 0.25) * dt;
      const sp = Math.hypot(c.vx, c.vy); c.pitch += (clamp(Math.atan2(c.vz, sp), -0.5, 0.35) - c.pitch) * dt * 1.3; c.roll *= 1 - dt * 0.8;
    }
    c.landing *= Math.exp(-dt * 6);
    c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
    const g = height(c.x, c.y, t);
    if (c.z < g) c.z = g;
    if (c.ghost > 0) c.ghost -= dt;
  }

  private track(c: Car, dt: number) {
    c.prevStation = c.station;
    const h = nearest(c.x, c.y, c.station, 130);
    if (!h || h.dist > 60) { this.recover(c); return; }
    const d = stationDelta(h.station, c.station), before = c.progress, old = c.edge, oldI = c.edge === h.edge ? h.i : -1; void old; void oldI;
    c.progress += d; c.station = h.station; c.edge = h.edge; c.side = h.side; c.dist = h.dist;
    const lap = Math.floor(c.progress / LAP) + 1;
    if (lap > c.lap) {
      if (c.lap >= 1) { const time = this.time - c.lapStart; if (!c.bestLap || time < c.bestLap) c.bestLap = time; this.events.push({ type: 'lap', car: c, time }); }
      c.lapStart = this.time; c.lap = lap;
      if (c.progress >= this.laps * LAP && !c.finished) { c.finished = this.time; this.events.push({ type: 'finish', car: c }); }
    }
    // Portalen: wie op de portalstrook het poortvlak passeert, wisselt.
    for (const p of PORTALS) {
      if (h.edge.id !== p.id || Math.abs(h.side) > 3.6 || this.time - c.lastPortal < 2) continue;
      const a = ((before % LAP) + LAP) % LAP;
      if (a < p.at && c.station >= p.at) { c.timeline = c.timeline ? 0 : 1; c.lastPortal = this.time; this.events.push({ type: 'portal', car: c }); }
    }
    // Borstwering op de dam (13.4)
    if (h.edge.kind === 'main' && c.station > 3556 && c.station < 3828) {
      const lim = wAt(main, h.i, c.timeline) / 2 - c.spec.halfW, over = Math.abs(h.side) - lim;
      if (over > 0 && over < 5) this.wall(c, main.ty[h.i] * Math.sign(h.side), -main.tx[h.i] * Math.sign(h.side), over);
    }
    // Kloof van J8, uit de baan of vast: herstel.
    const fell = h.edge.id === 'J8' && h.i > J8_LIP && h.i < J8_LIP + J8_GAP + 2 && c.z < 1560;
    const sp = Math.hypot(c.vx, c.vy);
    const fw = c.vx * h.edge.tx[h.i] + c.vy * h.edge.ty[h.i];
    c.wrongWay = fw < -4 ? c.wrongWay + dt : 0;
    if (this.started && !c.finished && sp < 2.2) c.stuck += dt; else c.stuck = Math.max(0, c.stuck - dt * 2);
    if (fell || h.dist > 46 || (c.bot && c.stuck > 2.4)) this.recover(c);
  }

  recover(c: Car) {
    let st = c.station - 8;
    for (let tries = 0; tries < 4; tries++, st -= 14) {
      const i = Math.round((((st + LAP) % LAP) / LAP) * (main.n - 1));
      if (tries === 3 || !this.cars.some((o) => o !== c && o.timeline === c.timeline && Math.hypot(o.x - main.x[i], o.y - main.y[i]) < 6)) {
        c.x = main.x[i]; c.y = main.y[i]; c.z = height(c.x, c.y, c.timeline) + 0.3;
        c.yaw = Math.atan2(main.ty[i], main.tx[i]); c.vx = main.tx[i] * 10; c.vy = main.ty[i] * 10; c.vz = 0;
        const ns = (i / (main.n - 1)) * LAP; c.progress += stationDelta(ns, c.station); c.station = c.prevStation = ns; c.edge = main; break;
      }
    }
    c.pitch = c.roll = c.yawRate = 0; c.ghost = 1.5; c.stuck = 0; c.route = null; c.decided = -1;
    this.events.push({ type: 'recover', car: c });
  }

  /** Harde wand. (nx, ny) wijst van de weg af, `over` is de overlap. */
  private wall(c: Car, nx: number, ny: number, over: number) {
    c.x -= nx * over; c.y -= ny * over;
    const v = c.vx * nx + c.vy * ny;
    if (v > 0) { c.vx -= nx * v * 1.25; c.vy -= ny * v * 1.25; const f = 1 - Math.min(0.25, v * 0.012); c.vx *= f; c.vy *= f; if (v > 3) this.bump(c, v); }
  }
  private bump(c: Car, v: number) { if (c.ghost <= 0 && !c.remote) c.damage = Math.min(100, c.damage + Math.max(0, v - 4) * 0.9); this.events.push({ type: 'crash', car: c, power: v }); }

  private collide() {
    const cs = this.cars;
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
      const a = cs[i], b = cs[j];
      if (a.timeline !== b.timeline || a.ghost > 0 || b.ghost > 0 || Math.abs(a.z - b.z) > 2.2) continue;
      if (Math.abs(a.x - b.x) > 9 || Math.abs(a.y - b.y) > 9) continue;
      // Elk voertuig is twee cirkels: voor en achter.
      for (const u of [-1, 1]) for (const w of [-1, 1]) {
        const oa = a.spec.halfL * 0.62 * u, ob = b.spec.halfL * 0.62 * w;
        let dx = b.x + Math.cos(b.yaw) * ob - a.x - Math.cos(a.yaw) * oa, dy = b.y + Math.sin(b.yaw) * ob - a.y - Math.sin(a.yaw) * oa;
        const d = Math.hypot(dx, dy) || 0.01, r = a.spec.radius * 0.85 + b.spec.radius * 0.85;
        if (d >= r) continue;
        dx /= d; dy /= d; const m = a.spec.mass + b.spec.mass, pa = b.spec.mass / m, pb = a.spec.mass / m, o = r - d;
        a.x -= dx * o * pa; a.y -= dy * o * pa; b.x += dx * o * pb; b.y += dy * o * pb;
        const rv = (b.vx - a.vx) * dx + (b.vy - a.vy) * dy;
        if (rv < 0) {
          const im = -1.3 * rv; a.vx -= dx * im * pa; a.vy -= dy * im * pa; b.vx += dx * im * pb; b.vy += dy * im * pb;
          a.yawRate += u * im * pa * 0.05 * (dx * Math.sin(a.yaw) - dy * Math.cos(a.yaw)); b.yawRate -= w * im * pb * 0.05 * (dx * Math.sin(b.yaw) - dy * Math.cos(b.yaw));
          if (-rv > 2.5) { this.bump(a, -rv * pa * 1.4); this.bump(b, -rv * pb * 1.4); }
        }
      }
    }
    for (const c of cs) {
      if (c.ghost > 0 || c.remote) continue;
      for (const s of this.sections) {
        // Anker: 10 m naast de hartlijn, alleen bewust te raken.
        if (s.integrity > 0) this.solid(c, s.ax, s.ay, 1.3, (v) => {
          const key = `${s.id}:${c.lap}`;
          if (v >= 12 && !c.hits[key]) { c.hits[key] = 1; const dmg = anchorDamage(c.spec.anchorHit, v); s.integrity = Math.max(0, s.integrity - dmg); this.events.push({ type: 'anchorHit', car: c, section: s, dmg }); }
        });
        for (const e of [s.X, s.Y]) if (!isOpen(e, this.sections)) for (const b of blockers(e)) this.solid(c, b[0], b[1], b[2]);
      }
      if (c.dist > 4) solidsNear(c.x, c.y, (p) => { if (c.z < p.z + 3) this.solid(c, p.x, p.y, p.r); });
      for (const p of PORTALS) for (const q of portalPosts(p.id)) this.solid(c, q[0], q[1], 0.45);
    }
  }
  private solid(c: Car, x: number, y: number, r: number, hit?: (v: number) => void) {
    const dx = x - c.x, dy = y - c.y; if (Math.abs(dx) > 8 || Math.abs(dy) > 8) return;
    for (const u of [-1, 1]) {
      const o = c.spec.halfL * 0.62 * u; let ex = x - c.x - Math.cos(c.yaw) * o, ey = y - c.y - Math.sin(c.yaw) * o;
      const d = Math.hypot(ex, ey) || 0.01, R = r + c.spec.radius * 0.8; if (d >= R) continue;
      ex /= d; ey /= d; const v = c.vx * ex + c.vy * ey;
      c.x -= ex * (R - d); c.y -= ey * (R - d);
      if (v > 0) { c.vx -= ex * v * 1.35; c.vy -= ey * v * 1.35; if (v > 2.5) this.bump(c, v * 0.8); hit?.(v); }
    }
  }

  // --- Bots ----------------------------------------------------------------
  /** Punt op de gekozen lijn, `ahead` meter vooruit. */
  private ahead(c: Car, m: number): { e: Edge; i: number } {
    let e = c.edge, i = 0;
    if (c.route && c.edge !== c.route && c.edge.kind !== 'main') e = c.edge;
    i = clamp(Math.round(((c.station - e.from) / (e.to - e.from)) * (e.n - 1)), 0, e.n - 1);
    let left = m;
    for (let g = 0; g < 5; g++) {
      if (e === main && c.route) {
        const d = c.route.from - (i / (main.n - 1)) * LAP; // nog te gaan tot de afslag
        if (d >= -1 && d < left) { left -= Math.max(0, d); e = c.route; i = 0; continue; }
      }
      const rem = (e.n - 1 - i) * e.step;
      if (left <= rem) return { e, i: Math.min(e.n - 1, i + Math.round(left / e.step)) };
      left -= rem; const to = e.to; e = main; i = Math.round(((to % LAP) / LAP) * (main.n - 1));
    }
    return { e, i };
  }

  private choose(c: Car) {
    // Eén beslissing per splitsing of portal, ruim vooraf.
    if (c.route && (c.station > c.route.to - 4 || stationDelta(c.station, c.route.from) < -160)) c.route = null;
    if (c.route || c.edge.kind !== 'main') return;
    const cands = EDGES.filter((e) => e.kind !== 'main' && e.from - c.station > 12 && e.from - c.station < 70);
    if (!cands.length) return;
    const key = cands[0].from + c.lap * 10000; if (c.decided === key) return; c.decided = key;
    if (cands[0].kind === 'portal') { if (this.rnd() < 0.33) c.route = cands[0]; return; }
    const w: Record<string, Record<ClassId, number>> = {
      K2: { buggy: 0.45, rally: 0.4, truck: 0.35 }, J8: { buggy: 0.7, rally: 0.55, truck: 0.45 },
      X4: { buggy: 0.35, rally: 0.5, truck: 0.12 }, Y4: { buggy: 0.35, rally: 0.1, truck: 0.7 },
      X6: { buggy: 0.5, rally: 0.2, truck: 0.7 }, Y6: { buggy: 0.6, rally: 0.7, truck: 0.35 },
      X10: { buggy: 0.35, rally: 0.6, truck: 0.05 }, Y10: { buggy: 0.45, rally: 0.3, truck: 0.7 },
    };
    const open = cands.filter((e) => isOpen(e, this.sections));
    const pick = open[0]; if (pick && this.rnd() < w[pick.id][c.spec.id]) c.route = pick;
  }

  private drive(c: Car, dt: number) {
    if (!this.started) return;
    if (c.route && !isOpen(c.route, this.sections) && c.edge !== c.route) c.route = null;
    this.choose(c);
    const v = Math.hypot(c.vx, c.vy), t = c.timeline;
    // Zijwaarts ontwijken van trager verkeer
    let lane = c.lane;
    for (const o of this.cars) {
      if (o === c || o.timeline !== t) continue;
      const dx = o.x - c.x, dy = o.y - c.y, f = dx * Math.cos(c.yaw) + dy * Math.sin(c.yaw), l = -dx * Math.sin(c.yaw) + dy * Math.cos(c.yaw);
      if (f > 0 && f < 7 + v * 0.6 && Math.abs(l) < 3) lane += l > 0 ? -0.7 : 0.7;
    }
    c.laneNow += clamp(clamp(lane, -1, 1) - c.laneNow, -dt * 0.9, dt * 0.9);
    const a = this.ahead(c, 6 + v * 0.42), e = a.e;
    const hw = wAt(e, a.i, t) / 2 - c.spec.halfW - 0.9, o = c.laneNow * Math.max(0, hw) * 0.8;
    const tx = e.x[a.i] - e.ty[a.i] * o, ty = e.y[a.i] + e.tx[a.i] * o;
    let da = Math.atan2(ty - c.y, tx - c.x) - c.yaw; da = Math.atan2(Math.sin(da), Math.cos(da));
    c.input.steer = clamp(-da * 3.4 + c.yawRate * 0.12, -1, 1);
    // Doelsnelheid uit de kromming verderop
    let target = 60;
    for (let m = 0; m < 14 + v * 2.1; m += 4) {
      const p = this.ahead(c, m), k = Math.max(0.002, Math.abs(p.e.curv[p.i]));
      const narrow = wAt(p.e, p.i, t) < 6 ? 0.9 : 1;
      let vc = Math.sqrt((c.spec.grip * G * 1.12) / k) * c.skill * narrow;
      if (p.e.kind === 'portal') vc = Math.min(vc, 32);
      if (p.e.id === 'J8' && Math.abs(p.i - J8_LIP) < 10) vc = Math.max(vc, 26);
      target = Math.min(target, Math.sqrt(vc * vc + 2 * 9 * m));
    }
    const off = c.dist > wAt(c.edge, 0, t) / 2 + 6; if (off) target = Math.min(target, 18);
    c.input.throttle = v < target ? 1 : 0; c.input.brake = v > target + 1.5 ? clamp((v - target) / 5, 0.2, 1) : 0; c.input.hand = false;
    if (c.finished) { c.input.throttle = v < 14 ? 0.5 : 0; if (v > 16) c.input.brake = 0.6; }
  }
}

/** Puin dat een gesloten zijroute verspert, vlak na de afslag en vlak voor het einde. */
const blockCache = new Map<string, number[][]>();
export function blockers(e: Edge): number[][] {
  let b = blockCache.get(e.id); if (b) return b;
  b = [];
  // Eerste punt waar de zijroute los van de hoofdweg ligt.
  const clear = (from: number, dir: number) => {
    for (let i = from; i > 0 && i < e.n; i += dir) {
      let d = 1e9; for (let k = 0; k < main.n; k += 1) d = Math.min(d, Math.hypot(main.x[k] - e.x[i], main.y[k] - e.y[i]) - main.wP[k] / 2);
      const o = EDGES.filter((q) => q !== e && q.section === e.section && q.config !== e.config && e.section)[0];
      let d2 = 1e9; if (o) for (let k = 0; k < o.n; k++) d2 = Math.min(d2, Math.hypot(o.x[k] - e.x[i], o.y[k] - e.y[i]) - o.wP[k] / 2);
      if (d > e.wP[i] / 2 + 2 && d2 > e.wP[i] / 2 + 1.5) return i;
    }
    return Math.round(e.n / 2);
  };
  for (const i of [clear(3, 1), clear(e.n - 4, -1)]) {
    const w = e.wP[i] / 2, n = Math.ceil((w * 2 + 2) / 2.6);
    for (let k = 0; k < n; k++) { const o = -w - 0.6 + ((k + 0.5) / n) * (w * 2 + 1.2); b.push([e.x[i] - e.ty[i] * o, e.y[i] + e.tx[i] * o, 1.5]); }
  }
  blockCache.set(e.id, b); return b;
}
const postCache = new Map<string, number[][]>();
export function portalPosts(id: string): number[][] {
  let p = postCache.get(id); if (p) return p;
  const e = edgeById.get(id)!, i = portalIndex(id); p = [-3.6, 3.6].map((o) => [e.x[i] - e.ty[i] * o, e.y[i] + e.tx[i] * o]);
  postCache.set(id, p); return p;
}
export function portalIndex(id: string) {
  const e = edgeById.get(id)!, p = PORTALS.find((q) => q.id === id)!; let i = 0; while (i < e.n - 1 && stationAt(e, i) < p.at) i++; return i;
}
export { zAt };
