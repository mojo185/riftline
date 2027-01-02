import { EDGES, J8_GAP, J8_LIP, LAP, PORTALS, TRACK, WALL, edgeById, main, nearest, onTrack, roughAt, stationAt, stationDelta, wAt, zAt, type Edge, type Timeline } from './track';
import { WN, height, wallDist } from './terrain';
import { Body, collideBodies, steerLimit, type Chassis } from './body';
import { solidsNear } from './scatter';
import { anchorDamage, canPass, createSections, hurt, isLittered, isOpen, stepSections, type Racer, type Section, type SectionEvent } from './sections';

export type ClassId = 'buggy' | 'rally' | 'truck';
export interface Spec {
  id: ClassId; name: string; label: string; top: number; accel: number; grip: number; roughMax: number;
  halfL: number; halfW: number; anchorHit: number; blurb: string; chassis: Chassis;
}
/** Waarden uit bijlage A en 7.3 van Dual Peaks v0.2. Namen en uiterlijk zijn eigen ontwerp. */
export const SPECS: Record<ClassId, Spec> = {
  buggy: { id: 'buggy', name: 'WESP', label: 'Buggy', top: 43, accel: 7.9, grip: 0.89, roughMax: 40, halfL: 1.35, halfW: 0.95, anchorHit: 35, blurb: 'Licht en wendbaar. Springt graag.',
    chassis: { mass: 850, hw: 0.97, hf: 1.36, hr: 1.30, R: 0.50, Rf: 0.45, L: 0.55, sag: 0.17, acc: 13, power: 262, vmax: 46, grip: 1.12, steer: 0.56, box: [0.85, 0.55, 1.75], cy: 0.22 } },
  rally: { id: 'rally', name: 'VALK', label: 'Rally', top: 46, accel: 8.0, grip: 0.96, roughMax: 36, halfL: 1.4, halfW: 0.95, anchorHit: 40, blurb: 'Snelst op glad terrein. Haat puin.',
    chassis: { mass: 1350, hw: 0.88, hf: 1.34, hr: 1.34, R: 0.42, Rf: 0.42, L: 0.52, sag: 0.16, acc: 13.2, power: 270, vmax: 49, grip: 1.14, steer: 0.52, box: [0.9, 0.5, 2.0], cy: 0.2 } },
  truck: { id: 'truck', name: 'BIZON', label: 'Truck', top: 42, accel: 7.2, grip: 0.88, roughMax: 46, halfL: 1.9, halfW: 1.2, anchorHit: 65, blurb: 'Zwaar. Duwt alles opzij en breekt steunen.',
    chassis: { mass: 3600, hw: 1.02, hf: 1.72, hr: 1.55, R: 0.62, Rf: 0.62, L: 0.6, sag: 0.17, acc: 11.2, power: 222, vmax: 44.5, grip: 1.04, steer: 0.48, box: [1.1, 0.95, 2.45], cy: 0.6 } },
};

export interface Input { throttle: number; brake: number; steer: number; hand: boolean; boost: boolean }
/** Startplaats in een kamer. mine = jouw auto, remote = wordt door een ander toestel gereden. */
export interface Slot { cls: ClassId; name: string; bot: boolean; mine: boolean; remote: boolean }
/** Klap op de carrosserie: plek en richting in de assen van de wagen. */
export interface Hit { x: number; y: number; z: number; nx: number; ny: number; nz: number; a: number }
/** Laatste ontvangen stand van een auto op een ander toestel. */
export interface NetPose { x: number; y: number; z: number; vx: number; vy: number; vz: number; q: number[]; yawRate: number; age: number; progress: number; edge: Edge }
export interface Car extends Racer {
  body: Body; /** Elders total loss gemeld. */ down: boolean;
  net: NetPose | null;
  id: number; name: string; spec: Spec; player: boolean; bot: boolean; remote: boolean; color: number;
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  yaw: number; pitch: number; roll: number; yawRate: number;
  grounded: boolean; air: number; landing: number; slip: number; timeline: Timeline;
  /** Uitstap naar de andere tijd waar deze wagen in zit, of -1. flash = even in het heden, op weg naar de volgende scheur. */ branch: number; flash: boolean;
  progress: number; edge: Edge; side: number; dist: number;
  input: Input; steerPos: number; ghost: number; stuck: number; finished: number; hits: Record<string, number>;
  /** Bots: tot welke hitte ze durven boosten, en hoelang nog. */ nerve: number; boostT: number; /** Bots: ronde waarin deze een steun wil rammen. */ ram: number;
  damage: number; lastPortal: number; wrongWay: number;
  route: Edge | null; decided: number; lane: number; laneNow: number; skill: number; bestLap: number; lapStart: number;
}
const gapCache = new Map<string, number[][]>(), exitCache = new Map<string, number>(), blockCache = new Map<string, number[][]>();
export type SimEvent =
  | { type: 'portal'; car: Car; kind: 'in' | 'out' | 'subA' | 'subB' } | { type: 'crash'; car: Car; power: number; hit?: Hit } | { type: 'wreck'; car: Car } | { type: 'recover'; car: Car }
  | { type: 'land'; car: Car; power: number } | { type: 'anchorHit'; car: Car; section: Section; dmg: number } | { type: 'lap'; car: Car; time: number }
  | { type: 'finish'; car: Car } | { type: 'section'; ev: SectionEvent };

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
    const x = main.x[i] - main.ty[i] * lat, y = main.y[i] + main.tx[i] * lat, body = new Body(spec.chassis); body.place(x, y, height(x, y, 0), Math.atan2(main.ty[i], main.tx[i]));
    return {
      body, down: false,
      id, name, spec, player, bot: !player, remote: false, net: null, color: COLORS[id], x, y, z: height(x, y, 0), vx: 0, vy: 0, vz: 0,
      yaw: Math.atan2(main.ty[i], main.tx[i]), pitch: 0, roll: 0, yawRate: 0, grounded: true, air: 0, landing: 0, slip: 0, timeline: 0, branch: -1, flash: false,
      progress, station: st, prevStation: st, lap: Math.floor(progress / LAP) + 1, edge: main, side: lat, dist: Math.abs(lat),
      input: { throttle: 0, brake: 0, steer: 0, hand: false, boost: false }, nerve: 0.72 + this.rnd() * 0.2, boostT: 0, ram: 0, steerPos: 0, ghost: 0, stuck: 0, finished: 0, hits: {}, damage: 0, lastPortal: -9, wrongWay: 0,
      route: null, decided: -1, lane: (this.rnd() - 0.5) * 1.1, laneNow: clamp(lat / 9, -1, 1), skill: 0.93 + this.rnd() * 0.07, bestLap: 0, lapStart: 0,
    };
  }

  /** De host is weg of een speler stopt: deze auto rijdt hier verder als bot. */
  adopt(c: Car) { if (c.net && c.remote) { const b = c.body; b.v = [c.vx, 0, -c.vy]; } c.remote = false; c.bot = true; c.net = null; c.route = null; c.decided = -1; c.stuck = 0; }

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
    for (const c of this.cars) this.settle(c);
    for (const c of this.cars) if (!c.remote) this.track(c, dt);
    if (this.started && this.host) for (const ev of stepSections(this.sections, this.cars.filter((c) => !c.finished), this.laps, dt)) this.events.push({ type: 'section', ev });
  }

  /** Auto van een ander toestel: vooruit rekenen en de fout rustig wegwerken. */
  private follow(c: Car, dt: number) {
    c.prevStation = c.station; const n = c.net; if (!n) return;
    n.age += dt; if (n.age > 0.6) { const k = Math.exp(-dt * 5); n.vx *= k; n.vy *= k; n.vz = 0; }
    n.x += n.vx * dt; n.y += n.vy * dt; n.z += n.vz * dt; 
    n.z = Math.max(height(n.x, n.y, c.timeline) - 0.3, n.z);
    const ex = n.x - c.x, ey = n.y - c.y, far = Math.hypot(ex, ey) > 14, k = far ? 1 : 1 - Math.exp(-dt * 9);
    c.x += c.vx * dt + (n.x - c.x - c.vx * dt) * k; c.y += c.vy * dt + (n.y - c.y - c.vy * dt) * k; c.z += (n.z - c.z) * (far ? 1 : 1 - Math.exp(-dt * 16));
    c.vx += (n.vx - c.vx) * k; c.vy += (n.vy - c.vy) * k; c.vz = n.vz; c.yawRate = n.yawRate;
    const b = c.body, q = b.q, sg = q[0] * n.q[0] + q[1] * n.q[1] + q[2] * n.q[2] + q[3] * n.q[3] < 0 ? -1 : 1; for (let i = 0; i < 4; i++) q[i] += (n.q[i] * sg - q[i]) * k; const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; for (let i = 0; i < 4; i++) q[i] /= l;
    b.p[0] = c.x; b.p[1] = c.z + b.ride; b.p[2] = -c.y; b.v[0] = c.vx; b.v[1] = c.vz; b.v[2] = -c.vy; b.w[0] = b.w[1] = b.w[2] = 0; b.ghost = c.ghost; b.axes(); if (c.down && !b.wrecked) this.events.push({ type: 'wreck', car: c }); if (!c.down && b.wrecked) this.events.push({ type: 'recover', car: c }); b.wrecked = c.down ? 1 : 0; b.damage = c.damage / 100; c.yaw = Math.atan2(-b.f[2], b.f[0]); c.pitch = Math.asin(clamp(b.f[1], -1, 1)); c.roll = Math.asin(clamp(b.x[1], -1, 1)); b.events.length = 0;
    b.speed = Math.hypot(c.vx, c.vy); for (const w of b.wheels) { w.om = b.speed / w.R; w.spin += w.om * dt; w.comp += ((c.grounded ? c.spec.chassis.sag : 0.03) - w.comp) * Math.min(1, dt * 12); }
    c.progress = n.progress; c.station = ((n.progress % LAP) + LAP) % LAP; c.edge = n.edge; if (c.ghost > 0) c.ghost -= dt;
  }

  private move(c: Car, dt: number) {
    const b = c.body, s = c.spec, t = c.timeline; b.ghost = c.ghost; if (c.ghost > 0) c.ghost -= dt;
    // Rem vasthouden tot het startsein.
    if (!this.started) { b.v[0] *= 0.9; b.v[2] *= 0.9; }
    const worn = c.edge.config === 'A' && isLittered(c.edge, this.sections, t) ? TRACK.side[c.edge.id].worn : undefined, rough = worn ?? roughAt(c.edge, c.station, t), soft = Math.min(s.top, s.roughMax / Math.max(0.6, rough) + 6);
    b.step(dt / 2, c.input, t, rough, soft); b.step(dt / 2, c.input, t, rough, soft); this.sync(c);
  }
  /** Lichaam naar de baancoördinaten waar bots, telling en netwerk mee werken. */
  private sync(c: Car) {
    const b = c.body, r = b.ride; b.axes(); c.x = b.p[0] - b.u[0] * r; c.z = b.p[1] - b.u[1] * r; c.y = -(b.p[2] - b.u[2] * r); c.vx = b.v[0]; c.vy = -b.v[2]; c.vz = b.v[1];
    if (Math.hypot(b.f[0], b.f[2]) > 0.2) c.yaw = Math.atan2(-b.f[2], b.f[0]); c.pitch = Math.asin(clamp(b.f[1], -1, 1)); c.roll = Math.asin(clamp(b.x[1], -1, 1)); c.yawRate = b.w[1];
    c.steerPos = b.steer; c.grounded = b.ground > 0; c.air = b.air; c.slip = b.slip; c.damage = b.damage * 100;
  }
  private settle(c: Car) {
    const b = c.body; if (!c.remote) this.sync(c);
    for (const e of b.events) {
      if (e.t === 'land') { const p = Math.min(9, e.a * 7); if (p > 2.5) { c.landing = p / 9; this.events.push({ type: 'land', car: c, power: p }); } }
      else if (e.t === 'wreck') { if (!c.remote) this.events.push({ type: 'wreck', car: c }); }
      else { const d = [e.x - b.p[0], e.y - b.p[1], e.z - b.p[2]], L = (a: number[], v: number[]) => a[0] * v[0] + a[1] * v[1] + a[2] * v[2]; this.events.push({ type: 'crash', car: c, power: e.a, hit: { x: L(b.x, d), y: L(b.u, d) + b.ride, z: L(b.f, d), nx: L(b.x, e.n), ny: L(b.u, e.n), nz: L(b.f, e.n), a: e.a } }); }
    }
    b.events.length = 0; if (!c.remote) c.landing *= 0.9;
  }

  private track(c: Car, dt: number) {
    c.prevStation = c.station;
    const h = nearest(c.x, c.y, c.station, 130, 2, c.timeline);
    if (!h || h.dist > 60) { this.recover(c); return; }
    const d = stationDelta(h.station, c.station), before = c.progress, old = c.edge, oldI = c.edge === h.edge ? h.i : -1; void old; void oldI;
    c.progress += d; c.station = h.station; c.edge = h.edge; c.side = h.side; c.dist = h.dist;
    const lap = Math.floor(c.progress / LAP) + 1;
    if (lap > c.lap) {
      if (c.lap >= 1) { const time = this.time - c.lapStart; if (!c.bestLap || time < c.bestLap) c.bestLap = time; this.events.push({ type: 'lap', car: c, time }); }
      c.lapStart = this.time; c.lap = lap;
      if (c.progress >= this.laps * LAP && !c.finished) { c.finished = this.time; this.events.push({ type: 'finish', car: c }); }
    }
    this.rift(c, before);
    // Borstwering op de dam (13.4)
    if (h.edge.kind === 'main' && TRACK.parapet.some(([a, b]) => c.station > a && c.station < b)) {
      const lim = wAt(main, h.i, c.timeline) / 2 - c.spec.halfW, over = Math.abs(h.side) - lim;
      if (over > 0 && over < 5) this.wall(c, Math.sign(h.side), h.i, over);
    }
    // Kloof van J8, uit de baan of vast: herstel.
    const fell = h.edge.id === 'J8' && h.i > J8_LIP && h.i < J8_LIP + J8_GAP + 2 && c.z < 1560;
    const sp = Math.hypot(c.vx, c.vy);
    const fw = c.vx * h.edge.tx[h.i] + c.vy * h.edge.ty[h.i];
    c.wrongWay = fw < -4 ? c.wrongWay + dt : 0;
    if (this.started && !c.finished && sp < 2.2) c.stuck += c.body.wrecked ? 0 : dt; else c.stuck = Math.max(0, c.stuck - dt * 2);
    if (fell || c.body.wrecked > 2.4 || c.body.upside > 1.5 || h.dist > 46 || (TRACK.city && !c.flash && wallDist(c.x, c.y, c.timeline) > WALL + 2.5) || (c.bot && c.stuck > 2.4)) this.recover(c);
  }

  /** Scheuren. Je stapt vrijwillig in, maar de eindscheur ligt over de hele weg: verder dan daar kom je in de andere tijd nooit. */
  private rift(c: Car, before: number) {
    if (c.branch < 0) {
      if (c.timeline || c.edge.kind !== 'portal' || Math.abs(c.side) > 7) return; const k = TRACK.rifts.findIndex((q) => q.lane === c.edge.id), p = PORTALS.find((q) => q.id === c.edge.id)!;
      if (k >= 0 && ((before % LAP) + LAP) % LAP < p.at && c.station >= p.at) { c.branch = k; this.shift(c, 1, 'in'); } return;
    }
    const b = TRACK.rifts[c.branch], at = PORTALS.find((q) => q.id === b.lane)!.at, d = stationDelta(c.station, at);
    if (d >= b.out - at || d < -60) { c.branch = -1; const was = c.timeline; c.flash = false; if (was) this.shift(c, 0, 'out'); return; }
    const sub = c.flash ? b.subs.find((q) => this.within(c, q)) : b.subs.find((q) => c.station >= q[0] && c.station < q[1] && c.edge.id === (q[2] ?? 'M'));
    if (!c.flash && sub && c.station < sub[0] + 12) { c.flash = true; this.shift(c, 0, 'subA'); } else if (c.flash && !sub) { c.flash = false; this.shift(c, 1, 'subB'); }
  }
  /** Nog binnen de flits? Boven het ravijn telt de vlucht zelf, want daar ligt in het heden alleen de weg eronder. Wie erin valt is meteen terug. */
  private within(c: Car, q: [number, number, string?]) {
    if (!q[2]) return c.station >= q[0] && c.station < q[1];
    const e = edgeById.get(q[2])!, [a, z] = e.gap!, dx = e.x[z] - e.x[a], dy = e.y[z] - e.y[a], l = Math.hypot(dx, dy), u = ((c.x - e.x[a]) * dx + (c.y - e.y[a]) * dy) / l;
    return u > -6 && u < l - 6 && !c.grounded && Math.abs(c.station - q[0]) < 90;
  }
  private shift(c: Car, t: Timeline, kind: 'in' | 'out' | 'subA' | 'subB') {
    // De wagen houdt precies dezelfde veerstand boven het wegdek, anders wipt hij op bij elke scheur.
    const was = c.z - height(c.x, c.y, c.timeline), now = c.z - height(c.x, c.y, t), up = c.grounded && Math.abs(now - was) < 0.6 ? was - now : Math.max(0, Math.min(was, 0) - now);
    c.timeline = t; c.lastPortal = this.time; if (up) { c.body.p[1] += up; this.sync(c); }
    // Komt er net iemand voorbij, dan rijd je elkaar heel even niet aan.
    if (this.cars.some((o) => o !== c && o.timeline === t && Math.hypot(o.x - c.x, o.y - c.y) < 6)) c.ghost = Math.max(c.ghost, 0.7);
    this.events.push({ type: 'portal', car: c, kind });
  }

  recover(c: Car) {
    let st = c.station - 8;
    for (let tries = 0; tries < 4; tries++, st -= 14) {
      const i = Math.round((((st + LAP) % LAP) / LAP) * (main.n - 1));
      if (tries === 3 || !this.cars.some((o) => o !== c && o.timeline === c.timeline && Math.hypot(o.x - main.x[i], o.y - main.y[i]) < 6)) {
        c.x = main.x[i]; c.y = main.y[i]; c.body.place(c.x, c.y, height(c.x, c.y, c.timeline), Math.atan2(main.ty[i], main.tx[i]), 14);
        const ns = (i / (main.n - 1)) * LAP; c.progress += stationDelta(ns, c.station); c.station = c.prevStation = ns; c.edge = main; break;
      }
    }
    this.sync(c); c.ghost = 1.5; c.stuck = 0; c.route = null; c.decided = -1;
    this.events.push({ type: 'recover', car: c });
  }

  /** Borstwering: terugzetten binnen de rand en de zijwaartse snelheid wegnemen. */
  private wall(c: Car, sg: number, i: number, over: number) {
    const b = c.body, nx = main.ty[i] * sg, nz = main.tx[i] * sg; b.p[0] += nx * over; b.p[2] += nz * over; // van de rand af
    const out = -(b.v[0] * nx + b.v[2] * nz); if (out <= 0) return; b.v[0] += nx * out * 1.15; b.v[2] += nz * out * 1.15;
    if (out > 3) { b.damage = Math.min(1, b.damage + (out - 3) * 0.012); b.events.push({ t: 'hit', a: out, x: b.p[0] - nx * c.spec.halfW, y: b.p[1], z: b.p[2] - nz * c.spec.halfW, n: [nx, 0, nz] }); }
  }

  private collide() {
    const cs = this.cars;
    // Wie door het heden flitst, raakt het verkeer van het heden niet.
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) if (cs[i].timeline === cs[j].timeline && cs[i].flash === cs[j].flash && !(cs[i].remote && cs[j].remote)) collideBodies(cs[i].body, cs[j].body);
    for (const c of cs) {
      if (c.ghost > 0 || c.remote) continue;
      for (const s of this.sections) {
        if (s.t !== c.timeline) continue;
        // Anker: 10 m naast de hartlijn, alleen bewust te raken. Een klap ertegen kost schade, nooit de wagen.
        if (s.integrity > 0) this.solid(c, s.ax, s.ay, 1.3, 1e9, (v) => {
          const key = `${s.id}:${c.lap}`;
          if (v >= 12 && !c.hits[key]) { c.hits[key] = 1; const dmg = anchorDamage(c.spec.anchorHit, v) * (TRACK.past && c.timeline ? 0.8 : 1); /* nieuw bouwwerk is sterker */ hurt(this.sections, s, dmg); this.events.push({ type: 'anchorHit', car: c, section: s, dmg }); }
        });
        for (const e of [s.X, s.Y]) if (!isOpen(e, this.sections, c.timeline)) for (const b of blockers(e)) this.solid(c, b[0], b[1], b[2], 19);
      }
      if (TRACK.city && !c.flash) this.walls(c);
      if (c.dist > 4 || TRACK.city) solidsNear(c.x, c.y, (p) => { if (c.flash && c.z > p.z + 3) return; if (p.t !== undefined && p.t !== c.timeline) return; if (TRACK.city || c.z < p.z + 3) this.solid(c, p.x, p.y, p.r, p.r < 0.7 ? 19 : 17); });
    }
  }
  /** Stadswanden: alles verder dan WALL naast de weg is gevel, betonrand of container. */
  private walls(c: Car) {
    const b = c.body, bx = b.s.box; if (wallDist(c.x, c.y, c.timeline) < WALL - bx[2] - 0.5) return;
    for (const o of [-1, 0, 1]) {
      const l = o * bx[2] * 0.72, r = bx[0] * 0.95, cx = b.p[0] + b.f[0] * l, cy = b.p[1] + b.f[1] * l, cz = b.p[2] + b.f[2] * l, pen = wallDist(cx, -cz, c.timeline) + r - WALL; if (pen <= 0) continue;
      const nx = -WN[0], nz = WN[1]; b.contact(cx - nx * r - b.p[0], cy - b.p[1], cz - nz * r - b.p[2], nx, 0, nz, pen * 2.2, 0.15, 0.12, 21);
    }
  }
  private solid(c: Car, x: number, y: number, r: number, limit: number, hit?: (v: number) => void) {
    if (Math.abs(x - c.x) > 8 || Math.abs(y - c.y) > 8) return; const b = c.body, bx = b.s.box;
    for (const o of [-1, 0, 1]) {
      const l = o * bx[2] * 0.62, cx = b.p[0] + b.f[0] * l, cy = b.p[1] + b.f[1] * l, cz = b.p[2] + b.f[2] * l, dx = cx - x, dz = cz + y, d = Math.hypot(dx, dz) || 0.01, R = r + bx[0] * 0.9; if (d >= R) continue;
      const nx = dx / d, nz = dz / d, v = b.contact(cx - nx * bx[0] * 0.8 - b.p[0], cy + 0.15 - b.p[1], cz - nz * bx[0] * 0.8 - b.p[2], nx, 0, nz, (R - d) * 2.2, 0.2, 0.3, limit); if (v > 0) hit?.(v);
    }
  }

  // --- Bots ----------------------------------------------------------------
  /** Punt op de gekozen lijn, `ahead` meter vooruit. */
  private ahead(c: Car, m: number): { e: Edge; i: number } {
    // Een gekozen route blijft de leidraad, ook als een andere weg er even dichter bij ligt.
    let e = main, i = 0; const on = (q: Edge) => c.station >= q.from - 1 && c.station < q.to;
    if (c.route && on(c.route)) e = c.route; else if (!c.route && c.edge.kind !== 'main' && this.mainDist(c) > 11 && canPass(c.edge, this.sections, c.timeline)) e = c.edge;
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

  private mainDist(c: Car) { const i = Math.round((c.station / LAP) * (main.n - 1)); return Math.hypot(main.x[i] - c.x, main.y[i] - c.y); }

  private choose(c: Car) {
    const t: Timeline = c.flash ? 1 : c.timeline; // een flits door het heden verandert de route niet
    // Eén beslissing per splitsing of portal, ruim vooraf.
    if (c.route && (c.station > c.route.to - 4 || stationDelta(c.station, c.route.from) < -160)) c.route = null;
    if (c.route || c.edge.kind !== 'main') return;
    const cands = EDGES.filter((e) => e.kind !== 'main' && e.from - c.station > 12 && e.from - c.station < 70);
    if (!cands.length) return;
    const key = cands[0].from + c.lap * 10000; if (c.decided === key) return; c.decided = key;
    if (cands[0].kind === 'portal') { if (!t && this.rnd() < TRACK.portalBots) c.route = cands[0]; return; }
    const open = cands.filter((e) => isOpen(e, this.sections, t));
    const any = open.sort((a, b) => Number(b.only !== undefined) - Number(a.only !== undefined)), cl = c.spec.id === 'buggy' ? 0 : c.spec.id === 'rally' ? 1 : 2; for (const pick of any) if (this.rnd() < TRACK.side[pick.id].bots[cl]) { c.route = pick; return; }
    const rest = cands.find((e) => !any.includes(e) && isLittered(e, this.sections, t) && canPass(e, this.sections, t)); if (rest && this.rnd() < TRACK.side[rest.id].bots[cl] * 0.4) c.route = rest;
  }

  private drive(c: Car, dt: number) {
    if (!this.started) return;
    if (c.route && !canPass(c.route, this.sections, c.flash ? 1 : c.timeline) && c.edge !== c.route) c.route = null;
    this.choose(c);
    const v = Math.hypot(c.vx, c.vy), t = c.timeline;
    // Zijwaarts ontwijken van trager verkeer
    let lane = c.lane;
    for (const o of this.cars) {
      if (o === c || o.timeline !== t) continue;
      const dx = o.x - c.x, dy = o.y - c.y, f = dx * Math.cos(c.yaw) + dy * Math.sin(c.yaw), l = -dx * Math.sin(c.yaw) + dy * Math.cos(c.yaw);
      if (f > 0 && f < 7 + v * 0.6 && Math.abs(l) < 3) lane += l > 0 ? -0.7 : 0.7;
    }
    // Ruim voor een afslag aan de goede kant gaan rijden, daarna eerst recht op de zijroute.
    if (c.route) { const q = c.route.from - c.station; if (q > 0 && q < 75) lane = exitSide(c.route) * (c.route.id === 'X4' ? 0.35 : 0.8); else if (q <= 0 && q > -45) lane = 0; }
    c.laneNow += clamp(clamp(lane, -1, 1) - c.laneNow, -dt * 0.9, dt * 0.9);
    const a = this.ahead(c, 5 + v * 0.36), e = a.e;
    const hw = wAt(e, a.i, t) / 2 - c.spec.halfW - 0.9, free = c.laneNow * Math.max(0, hw) * 0.8;
    // Pilaren of containers in het midden: kies links of rechts.
    const dodge = e.section && isLittered(e, this.sections, c.timeline) ? gapAt(e, a.i) : null;
    const mid = e === main && !c.route && TRACK.median.some(([p, q, k]) => c.station > p - 60 && c.station < q + 12 && (k === 2 || k === t)), o = mid ? (c.lane < 0 ? -1 : 1) * Math.max(Math.min(4.6 + c.spec.halfW * 0.6, hw), Math.abs(free)) : dodge ?? free;
    let tx = e.x[a.i] - e.ty[a.i] * o, ty = e.y[a.i] + e.tx[a.i] * o;
    // Soms ramt een bot bewust een steun, vooral de truck. Dat verandert de route van de volgende ronde.
    const s = c.lap < this.laps && c.edge === main ? this.sections.find((q) => q.t === t && q.integrity > 0 && Math.abs(q.ax - c.x) < 75 && Math.abs(q.ay - c.y) < 75 && (q.ax - c.x) * Math.cos(c.yaw) + (q.ay - c.y) * Math.sin(c.yaw) > 4) : undefined;
    if (s && Math.abs(c.ram) !== c.lap) c.ram = this.rnd() < (c.spec.id === 'truck' ? 0.4 : 0.12) * (TRACK.sections.length > 1 ? 1 : 2.1) ? c.lap : -c.lap;
    if (s && c.ram === c.lap && !c.hits[`${s.id}:${c.lap}`]) { tx = s.ax; ty = s.ay; }
    let da = Math.atan2(ty - c.y, tx - c.x) - c.yaw; da = Math.atan2(Math.sin(da), Math.cos(da));
    const ch = c.spec.chassis, lx = Math.sin(da), D = Math.hypot(tx - c.x, ty - c.y) || 1, des = Math.atan2(2 * lx * (ch.hf + ch.hr), D) * 1.35; // lijn naar het mikpunt
    c.input.steer = Math.cos(da) < 0 ? (lx > 0 ? -1 : 1) : clamp(-des / steerLimit(ch, c.body.speed), -1, 1);
    // Doelsnelheid uit de kromming verderop
    let target = 60;
    for (let m = 0; m < 14 + v * 2.1; m += 4) {
      const p = this.ahead(c, m), k = Math.max(0.002, Math.abs(p.e.curv[p.i]));
      const narrow = wAt(p.e, p.i, t) < 6 ? 0.9 : 1;
      let vc = Math.sqrt((c.spec.chassis.grip * 13.5 * 0.6) / k) * c.skill * narrow;
      if (p.e.kind === 'side' && p.i * p.e.step < 30) vc = Math.min(vc, p.e.id === 'X4' ? 25 : 33);
      if (dodge !== null && p.e === e && nearRow(e, p.i)) vc = Math.min(vc, 31 * c.skill);
      if (p.e.id === 'J8' && Math.abs(p.i - J8_LIP) < 10) vc = Math.max(vc, 26);
      if (p.e.gap && p.i < p.e.gap[1] && p.i > p.e.gap[0] - 12) vc = 35;
      target = Math.min(target, Math.sqrt(vc * vc + 2 * 9 * m));
    }
    // Wie ver voor de mensen uit ligt neemt gas terug. Niemand krijgt extra snelheid.
    let lead = 1e9; for (const o of this.cars) if (!o.bot && !o.finished) lead = Math.min(lead, c.progress - o.progress); if (lead < 1e8 && lead > 90) target *= 1 - 0.13 * clamp((lead - 90) / 250, 0, 1);
    const off = c.dist > wAt(c.edge, 0, t) / 2 + 6; if (off) target = Math.min(target, 18);
    c.input.throttle = v < target ? 1 : 0; c.input.brake = v > target + 1.5 ? clamp((v - target) / 5, 0.2, 1) : 0; c.input.hand = false;
    // Bots boosten alleen op rechte stukken, en laten ruim voor de motor het begeeft weer los.
    const straight = target > 34 && Math.abs(c.input.steer) < 0.4 && c.grounded && !off;
    if (c.boostT > 0) { c.boostT -= dt; if (c.body.heat > c.nerve) c.boostT = 0; } else if (this.time > 3 && straight && target > 40 && c.body.heat < 0.3 && !(lead < 1e8 && lead > 60) && this.rnd() < dt * (0.12 + 0.2 * c.nerve)) c.boostT = 1.2 + this.rnd() * 2;
    c.input.boost = c.boostT > 0 && straight && c.body.heat < c.nerve;
    if (c.finished) { c.input.boost = false; c.input.throttle = v < 14 ? 0.5 : 0; if (v > 16) c.input.brake = 0.6; }
  }
}

onTrack(() => { gapCache.clear(); exitCache.clear(); blockCache.clear(); });
/** Kant waar een zijroute de hoofdweg verlaat: 1 = links, -1 = rechts. */
export function exitSide(e: Edge) {
  let v = exitCache.get(e.id); if (v) return v; v = 1;
  for (let i = 0; i < e.n / 2; i++) { const m = Math.round((stationAt(e, i) / LAP) * (main.n - 1)), d = main.tx[m] * (e.y[i] - main.y[m]) - main.ty[m] * (e.x[i] - main.x[m]); if (Math.abs(d) > 4) { v = Math.sign(d); break; } }
  exitCache.set(e.id, v); return v;
}

/** Vrije doorgang (zijwaarts, meter) bij elke rij obstakels van een verstoorde route. */
export function gapAt(e: Edge, i: number): number | null {
  const g = gapCache.get(e.id) ?? (blockers(e), gapCache.get(e.id)!); if (!g.length || i < g[0][0] - 20 / e.step) return null; if (i <= g[0][0]) return g[0][1];
  for (let k = 1; k < g.length; k++) if (i <= g[k][0]) { const u = (i - g[k - 1][0]) / (g[k][0] - g[k - 1][0]), q = clamp((u - 0.1) / 0.8, 0, 1), s = q * q * (3 - 2 * q); return g[k - 1][1] + (g[k][1] - g[k - 1][1]) * s; }
  return i < g[g.length - 1][0] + 8 / e.step ? g[g.length - 1][1] : null;
}
const nearRow = (e: Edge, i: number) => gapCache.get(e.id)!.some(([r]) => i > r - 16 / e.step && i < r + 6 / e.step);
/** Ruimte die altijd vrij blijft naast een obstakel, genoeg voor de breedste wagen. */
export const GAP = 4.1;
/** Puin. Op een nog niet vrijgekomen route (Y) een dichte versperring aan beide kanten; op een verstoorde route (X) losse obstakels, om en om, met steeds een vrije doorgang. */
export function blockers(e: Edge): number[][] {
  let b = blockCache.get(e.id); if (b) return b;
  b = [];
  // Eerste punt waar de zijroute los van de hoofdweg ligt.
  const clear = (from: number, dir: number) => {
    for (let i = from; i > 0 && i < e.n; i += dir) {
      let d = 1e9; for (let k = 0; k < main.n; k += 1) d = Math.min(d, Math.hypot(main.x[k] - e.x[i], main.y[k] - e.y[i]) - main.wP[k] / 2);
      const o = EDGES.filter((q) => q !== e && q.section === e.section && q.config !== e.config && e.section)[0];
      let d2 = 1e9; if (o) for (let k = 0; k < o.n; k++) d2 = Math.min(d2, Math.hypot(o.x[k] - e.x[i], o.y[k] - e.y[i]) - o.wP[k] / 2);
      if (d > e.wP[i] / 2 + 2 && d2 > e.wP[i] / 2 + (e.config === 'A' ? 4 : 1.5)) return i;
    }
    return Math.round(e.n / 2);
  };
  if (e.config === 'A' && TRACK.side[e.id].worn) { gapCache.set(e.id, []); blockCache.set(e.id, b); return b; }
  if (e.config === 'A') {
    const a = clear(3, 1) + 6 / e.step, z = clear(e.n - 4, -1) - 4 / e.step, rows = TRACK.side[e.id].rows ?? 3, g: number[][] = [];
    for (let k = 0; k < rows; k++) {
      const i = Math.round(a + (z - a) * (rows > 1 ? k / (rows - 1) : 0.5)), w = e.wP[i], sg = k % 2 ? 1 : -1, fill = Math.max(1.3, w + 0.8 - GAP), n = Math.max(1, Math.round(fill / 2)), r = fill / n / 2;
      for (let q = 0; q < n; q++) { const o = sg * (w / 2 + 0.8 - (q + 0.5) * r * 2); b.push([e.x[i] - e.ty[i] * o, e.y[i] + e.tx[i] * o, r]); }
      g.push([i, -sg * (fill / 2)]);
    }
    gapCache.set(e.id, g); blockCache.set(e.id, b); return b;
  }
  for (const i of [clear(3, 1), clear(e.n - 4, -1)]) {
    const w = e.wP[i] / 2, n = Math.ceil((w * 2 + 2) / 2.6);
    for (let k = 0; k < n; k++) { const o = -w - 0.6 + ((k + 0.5) / n) * (w * 2 + 1.2); b.push([e.x[i] - e.ty[i] * o, e.y[i] + e.tx[i] * o, 1.5]); }
  }
  blockCache.set(e.id, b); return b;
}
export { zAt };
