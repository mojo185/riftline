import { joinRoom } from '@trystero-p2p/nostr';
import { DEFS, EDGES, main, TRACK, type TrackId } from './track';
import { hurt, type Section, type SectionEvent, type SState } from './sections';
import type { Car, ClassId, Sim, Slot } from './sim';

/**
 * Samen rijden met een code. De toestellen vinden elkaar via openbare relays en
 * praten daarna rechtstreeks. Elk toestel rekent zijn eigen auto uit; de host
 * rekent de bots en de gebroken steunen uit.
 */
const RELAYS = ['relay.nostr.net', 'soloco.nl', 'nostr.data.haus', 'relay.angor.io', 'relay.fundstr.me', 'nostr.hifish.org'].map((h) => `wss://${h}`);
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newCode = () => [...crypto.getRandomValues(new Uint8Array(5))].map((v) => ABC[v % 32]).join('');
export const cleanCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
export const cleanName = (s: unknown) => String(s ?? '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 12) || 'Speler';
const CLS: ClassId[] = ['buggy', 'rally', 'truck'], STATES: SState[] = ['INTACT', 'DESTRUCTION_PENDING', 'EFFECT_ARMED', 'EFFECT_TRANSITION', 'EFFECT_APPLIED', 'EXPIRED'];
const EVS: SectionEvent['type'][] = ['broken', 'expired', 'armed', 'transition', 'applied', 'postponed'];
export const MAX = 8;
const BOTS = ['Mika', 'Sanne', 'Rook', 'Ayla', 'Dries', 'Vos', 'Noor', 'Pim'];

export interface Member { id: string; name: string; cls: ClassId }
export interface StartMsg { track: TrackId; laps: number; seed: number; slots: { id: string; cls: ClassId; name: string }[] }
type Raw = (number | string)[];
export type NetError = 'full' | 'missing' | 'relay' | 'connect';

const num = (v: unknown, lim = 1e6) => { const n = Number(v); return Number.isFinite(n) ? Math.max(-lim, Math.min(lim, n)) : 0; };
const track = (v: unknown): TrackId => (typeof v === 'string' && Object.hasOwn(DEFS, v) ? (v as TrackId) : 'dual');
const r2 = (v: number) => Math.round(v * 100) / 100, r3 = (v: number) => Math.round(v * 1000) / 1000;

export class Net {
  id = ''; hostId = ''; members = new Map<string, Member>(); laps = 3; track: TrackId = 'dual'; racing = false; ready = false;
  onLobby = () => {}; onStart = (_: StartMsg) => {}; onError = (_: NetError) => {}; onSection = (_: SectionEvent) => {}; onLeave = (_: string) => {};
  private room; private hi; private lobby; private start; private car; private world; private hit; private ev; private slots: string[] = []; private sim: Sim | null = null; private t = 0; private closed = false; private timers: number[] = [];

  constructor(public code: string, public creator: boolean, private me: { name: string; cls: ClassId }) {
    this.room = joinRoom({ appId: 'riftline-7', password: `rl7-${code}`, identity: 'none', maxUsers: MAX, relayConfig: { urls: RELAYS } }, code);
    this.hi = this.room.makeAction<Raw>('hi'); this.lobby = this.room.makeAction<Raw>('lobby'); this.start = this.room.makeAction<Raw>('start');
    this.car = this.room.makeAction<Raw>('car'); this.world = this.room.makeAction<Raw>('world'); this.hit = this.room.makeAction<Raw>('hit'); this.ev = this.room.makeAction<Raw>('ev');
    void this.room.getSelf().then((s) => { this.id = s.peerId; this.ready = true; if (creator) this.hostId = this.id; this.members.set(this.id, { id: this.id, ...me }); this.onLobby(); });
    this.room.onPeerJoin(({ peerId }) => { this.hi.send([this.me.name, this.me.cls], { target: peerId }).catch(() => {}); if (this.isHost) this.sendLobby(peerId); });
    this.room.onPeerLeave(({ peerId }) => this.left(peerId));
    this.room.onError((e) => { if (e.code === 'room-full') this.onError('full'); if (e.code === 'relay-failed') this.onError('relay'); if (e.code === 'peer-connect-failed' && !this.creator && !this.hostId) this.onError('connect'); });
    this.hi.onMessage((d, { peerId }) => { if (!Array.isArray(d)) return; this.members.set(peerId, { id: peerId, name: cleanName(d[0]), cls: CLS.includes(d[1] as ClassId) ? (d[1] as ClassId) : 'rally' }); this.onLobby(); });
    // De eerste die zich als host meldt blijft host, tot die weggaat.
    this.lobby.onMessage((d, { peerId }) => { if (!Array.isArray(d) || this.creator || (this.hostId && this.hostId !== peerId)) return; this.hostId = peerId; this.laps = Math.max(1, Math.min(3, Math.round(num(d[0])))); this.racing = d[1] === 1; this.track = track(d[2]); this.onLobby(); });
    this.start.onMessage((d, { peerId }) => {
      if (peerId !== this.hostId || !Array.isArray(d) || d.length !== 3 + MAX * 3) return;
      const slots = Array.from({ length: MAX }, (_, i) => ({ id: String(d[2 + i * 3]), cls: CLS.includes(d[3 + i * 3] as ClassId) ? (d[3 + i * 3] as ClassId) : 'rally', name: cleanName(d[4 + i * 3]) }));
      this.racing = true; if (slots.some((s) => s.id === this.id)) this.onStart({ laps: Math.max(1, Math.min(3, Math.round(num(d[0])))), seed: 1 + Math.abs(Math.round(num(d[1]))), track: track(d[2 + MAX * 3]), slots }); else this.onLobby();
    });
    this.car.onMessage((d, { peerId }) => { const i = this.slots.indexOf(peerId); if (i >= 0 && Array.isArray(d)) this.apply(i, d); });
    this.world.onMessage((d, { peerId }) => {
      const s = this.sim; if (!s || peerId !== this.hostId || !Array.isArray(d)) return; const t = num(d[0]); if (Math.abs(t - s.time) > 0.2 && !s.cars.some((c) => c.player && c.finished)) s.time = t;
      s.sections.forEach((q, k) => { const o = 1 + k * 5; q.state = STATES[num(d[o])] ?? q.state; q.config = d[o + 1] === 1 ? 'B' : 'A'; q.integrity = Math.max(0, num(d[o + 2], 100)); q.targetLap = num(d[o + 3]); q.timer = num(d[o + 4]); });
      for (let o = 1 + s.sections.length * 5; o + CARLEN < d.length; o += CARLEN + 1) { const i = num(d[o]); if (this.slots[i] === '') this.apply(i, d.slice(o + 1, o + 1 + CARLEN)); }
    });
    this.hit.onMessage((d, { peerId }) => { const s = this.sim; if (!s || !this.isHost || !Array.isArray(d) || !this.slots.includes(peerId)) return; const q = s.sections[num(d[0])]; if (q) hurt(s.sections, q, Math.max(0, num(d[1], 70))); });
    this.ev.onMessage((d, { peerId }) => { const q = this.sim?.sections[num(d[0])], type = EVS[num(d[1])]; if (peerId === this.hostId && q && type) this.onSection({ section: q, type }); });
    if (!creator) this.timers.push(window.setTimeout(() => { if (!this.hostId) this.onError('missing'); }, 25000));
  }
  get isHost() { return !!this.id && this.hostId === this.id; }
  get list() { return [...this.members.values()].sort((a, b) => (a.id === this.hostId ? -1 : b.id === this.hostId ? 1 : a.id < b.id ? -1 : 1)); }
  private sendLobby(target?: string) { this.lobby.send([this.laps, this.racing ? 1 : 0, this.track], target ? { target } : undefined).catch(() => {}); }
  setMe(cls: ClassId) { this.me.cls = cls; const m = this.members.get(this.id); if (m) m.cls = cls; this.hi.send([this.me.name, cls]).catch(() => {}); this.onLobby(); }
  setTrack(t: TrackId) { if (!this.isHost) return; this.track = t; this.sendLobby(); this.onLobby(); }
  setLaps(n: number) { if (!this.isHost) return; this.laps = n; this.sendLobby(); this.onLobby(); }

  launch() {
    if (!this.isHost) return; const ord: ClassId[] = ['rally', 'truck', 'buggy', 'rally', 'buggy', 'truck', 'buggy', 'rally'], ppl = this.list.slice(0, MAX), slots: StartMsg['slots'] = [];
    for (let i = 0; i < MAX; i++) { const b = i - (MAX - ppl.length); slots.push(b >= 0 ? { ...ppl[b] } : { id: '', cls: ord[i], name: BOTS[i] }); } // spelers starten achteraan
    const m: StartMsg = { track: this.track, laps: this.laps, seed: 1 + Math.floor(Math.random() * 9999), slots }; this.racing = true;
    this.start.send([m.laps, m.seed, ...slots.flatMap((s) => [s.id, s.cls, s.name]), m.track]).catch(() => {}); this.sendLobby(); this.onStart(m);
  }
  toSlots(m: StartMsg): Slot[] { return m.slots.map((s) => ({ cls: s.cls, name: s.name, bot: !s.id, mine: s.id === this.id, remote: s.id ? s.id !== this.id : !this.isHost })); }
  attach(sim: Sim, m: StartMsg) { this.sim = sim; sim.host = this.isHost; this.slots = m.slots.map((s) => s.id); this.t = 0; for (const [i, id] of this.slots.entries()) if (id && !this.members.has(id)) this.bot(i); }
  detach() { this.sim = null; if (this.isHost) { this.racing = false; this.sendLobby(); } }

  /** Na elke simulatiestap: 20 keer per seconde de eigen stand versturen. */
  tick(dt: number) {
    const s = this.sim; if (!s || this.members.size < 2) return; this.t += dt; if (this.t < 0.05) return; this.t %= 0.05;
    const mine = s.cars.find((c) => c.player); if (mine) this.car.send(this.pack(mine)).catch(() => {});
    if (this.isHost) this.world.send([r2(s.time), ...s.sections.flatMap((q) => [STATES.indexOf(q.state), q.config === 'B' ? 1 : 0, r2(q.integrity), q.targetLap, r2(q.timer)]), ...this.slots.flatMap((id, i) => (id ? [] : [i, ...this.pack(s.cars[i])]))]).catch(() => {});
  }
  sendHit(q: Section, dmg: number) { if (!this.isHost && this.sim) this.hit.send([this.sim.sections.indexOf(q), r2(dmg)], { target: this.hostId }).catch(() => {}); }
  sendEvent(e: SectionEvent) { if (this.isHost && this.sim) this.ev.send([this.sim.sections.indexOf(e.section), EVS.indexOf(e.type)]).catch(() => {}); }

  private pack(c: Car): Raw { return [r2(c.x), r2(c.y), r2(c.z), r2(c.vx), r2(c.vy), r2(c.vz), ...c.body.q.map(r3), r3(c.yawRate), r2(c.progress), c.lap, c.timeline, EDGES.indexOf(c.edge), r2(c.finished), r2(c.bestLap), r2(c.steerPos), (c.grounded ? 1 : 0) | (c.input.brake > 0 ? 2 : 0) | (c.input.throttle > 0 ? 4 : 0) | (c.ghost > 0 ? 8 : 0) | (c.body.wrecked ? 16 : 0) | (c.body.boosting ? 32 : 0), r2(c.damage), (c.branch + 1) * 2 + (c.flash ? 1 : 0)]; }
  private apply(i: number, d: Raw) {
    const c = this.sim?.cars[i]; if (!c || !c.remote || d.length !== CARLEN) return; const n = d.map((v) => num(v)), first = !c.net, tl = n[13] === 1 ? 1 : 0;
    const l = Math.hypot(n[6], n[7], n[8], n[9]); if (l < 0.5) return;
    c.net = { x: n[0], y: n[1], z: n[2], vx: num(n[3], 80), vy: num(n[4], 80), vz: num(n[5], 80), q: [n[6] / l, n[7] / l, n[8] / l, n[9] / l], yawRate: num(n[10], 12), age: 0, progress: n[11], edge: EDGES[n[14]] ?? main };
    if (first || tl !== c.timeline) { Object.assign(c, { x: n[0], y: n[1], z: n[2] }); c.body.q = [n[6] / l, n[7] / l, n[8] / l, n[9] / l]; } c.timeline = tl; c.lap = n[12]; c.finished = Math.max(0, n[15]); c.bestLap = Math.max(0, n[16]); c.steerPos = num(n[17], 1);
    const f = n[18]; c.grounded = !!(f & 1); c.input = { throttle: f & 4 ? 1 : 0, brake: f & 2 ? 1 : 0, steer: 0, hand: false, boost: false }; c.body.boosting = !!(f & 32); c.ghost = f & 8 ? 0.3 : 0; c.down = !!(f & 16); c.damage = Math.max(0, num(n[19], 100)); c.branch = Math.min(TRACK.rifts.length, Math.max(0, n[20] >> 1)) - 1; c.flash = !!(n[20] & 1);
  }
  private bot(i: number) { this.slots[i] = ''; const c = this.sim?.cars[i]; if (c && !c.finished) { c.bot = true; if (this.isHost) this.sim!.adopt(c); } }
  private left(id: string) {
    if (!this.members.delete(id) || this.closed) return; const name = this.sim?.cars[this.slots.indexOf(id)]?.name ?? '';
    if (id === this.hostId) { // iedereen kiest dezelfde opvolger
      this.hostId = [this.id, ...this.members.keys()].sort()[0]; this.creator = this.isHost;
      if (this.isHost) { if (this.sim) { this.sim.host = true; this.slots.forEach((s, i) => { if (!s) this.sim!.adopt(this.sim!.cars[i]); }); } this.sendLobby(); }
    }
    const i = this.slots.indexOf(id); if (i >= 0) this.bot(i); this.onLeave(name); this.onLobby();
  }
  close() { this.closed = true; this.timers.forEach(clearTimeout); this.sim = null; void this.room.leave(); }
}
const CARLEN = 21;
