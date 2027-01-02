import { EDGES, LAP, PORTALS, stationDelta, TRACK, main, onTrack, stationAt } from './track';
import { HOT } from './body';
import { canPass, isLittered } from './sections';
import type { Car, Sim } from './sim';

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0').replace('.', ',')}`;
/** Afslagen: kant bepaald uit de ligging halverwege de zijroute. */
let TURNS: { e: (typeof EDGES)[0]; left: boolean }[] = [];
onTrack(() => { TURNS = EDGES.filter((e) => e.kind !== 'main').map((e) => {
  const i = Math.round(e.n * (e.kind === 'portal' ? 0.5 : 0.3)), m = Math.round((stationAt(e, i) / LAP) * (main.n - 1));
  const s = main.tx[m] * (e.y[i] - main.y[m]) - main.ty[m] * (e.x[i] - main.x[m]);
  return { e, left: s > 0 };
}); });

export class Hud {
  private last: Record<string, string> = {}; private msgT = 0; private heat = 0; private g = $<HTMLCanvasElement>('map').getContext('2d')!; private base = document.createElement('canvas');
  constructor() { onTrack(() => this.draw()); }
  private draw() {
    this.base.width = 300; this.base.height = 225; const g = this.base.getContext('2d')!; g.lineCap = 'round'; g.lineJoin = 'round';
    const path = (e: (typeof EDGES)[0]) => { g.beginPath(); for (let i = 0; i < e.n; i += 4) g.lineTo(...this.xy(e.x[i], e.y[i])); if (e.kind === 'main') g.closePath(); };
    for (const [w, c] of [[9, 'rgba(0,0,0,.55)'], [5, '#e9e4d8']] as [number, string][]) { path(main); g.lineWidth = w; g.strokeStyle = c; g.stroke(); }
    g.lineWidth = 2; g.strokeStyle = 'rgba(233,228,216,.55)'; for (const e of EDGES) if (e.kind !== 'main') { path(e); g.stroke(); }
    g.fillStyle = '#6fdcf5'; for (const p of PORTALS) { const i = Math.round((p.at / LAP) * (main.n - 1)); g.beginPath(); g.arc(...this.xy(main.x[i] + main.ty[i] * p.off, main.y[i] - main.tx[i] * p.off), 6, 0, 7); g.fill(); }
    g.fillStyle = '#ff9a3d'; for (const r of TRACK.rifts) { const i = Math.round((r.out / LAP) * (main.n - 1)); g.beginPath(); g.arc(...this.xy(main.x[i], main.y[i]), 5, 0, 7); g.fill(); }
  }
  private xy(x: number, y: number): [number, number] { return [12 + ((x - 60) / 1680) * 276, 212 - ((y - 80) / 1230) * 200]; }
  private set(id: string, html: string) { if (this.last[id] !== html) { this.last[id] = html; $(id).innerHTML = html; } }
  msg(t: string, sec = 3.2) { $('msg').textContent = t; $('msg').style.opacity = '1'; this.msgT = sec; }
  /** Korte melding onderaan over een tegenstander. */ note(t: string) { $('note').textContent = t; $('note').style.opacity = '1'; this.noteT = 2.4; }
  private noteT = 0;
  count(t: string) { this.set('count', t); }
  update(sim: Sim, me: Car, dt: number) {
    const rank = sim.ranking.indexOf(me) + 1; this.set('pos', `${rank}<small>/${sim.cars.length}</small>`);
    const lap = Math.min(sim.laps, Math.max(1, me.lap)), t = me.finished || sim.time;
    this.set('lap', `<span>Ronde</span> ${lap}/${sim.laps}<br><span>Tijd</span> ${fmt(t).slice(0, -1)}${me.bestLap ? `<br><span>Beste</span> ${fmt(me.bestLap)}` : ''}`);
    this.set('spd', String(Math.round(Math.hypot(me.vx, me.vy) * 3.6))); this.set('line', me.timeline ? (TRACK.past ? 'PAST' : 'FUTURE') : 'PRESENT'); $('line').className = me.timeline ? (TRACK.past ? 'p' : 'f') : '';
    $('dmg').querySelector('i')!.style.width = `${100 - me.damage}%`;
    const h = me.body.heat, hk = $('heat'); hk.querySelector('i')!.style.width = `${h * 100}%`; hk.classList.toggle('hot', h > HOT && h >= this.heat); hk.classList.toggle('cold', h < this.heat); this.heat = h;
    this.msgT -= dt; if (this.msgT < 0) $('msg').style.opacity = '0'; this.noteT -= dt; if (this.noteT < 0) $('note').style.opacity = '0';
    let hint = ''; if (me.wrongWay > 1.2) hint = 'Verkeerde richting'; else if (me.stuck > 2.5) hint = 'Vast? Druk op Herstel (R)'; else if (me.edge === main) {
      const a = TURNS.map((q) => ({ ...q, d: q.e.from - me.station })).filter((q) => q.d > -15 && q.d < 190 && !(q.e.kind === 'portal' && me.timeline) && canPass(q.e, sim.sections, me.timeline)).sort((p, q) => Number(isLittered(p.e, sim.sections, me.timeline)) - Number(isLittered(q.e, sim.sections, me.timeline)) || p.d - q.d)[0];
      if (a) { const n = a.e.kind === 'portal' ? `Scheur naar ${TRACK.past ? 'het verleden' : 'de toekomst'}` : isLittered(a.e, sim.sections, me.timeline) ? 'Zijroute met obstakels' : 'Zijroute'; hint = a.e.kind === 'portal' ? `▲ ${n}: rechtdoor` : a.left ? `◀ ${n}` : `${n} ▶`; } }
    const exit = me.branch >= 0 ? stationDelta(TRACK.rifts[me.branch].out, me.station) : 999; if (!hint && exit > 0 && exit < 170) hint = 'Scheur terug naar het heden';
    if (!hint) for (const s of sim.sections) { const dx = s.ax - me.x, dy = s.ay - me.y, f = dx * Math.cos(me.yaw) + dy * Math.sin(me.yaw), l = dy * Math.cos(me.yaw) - dx * Math.sin(me.yaw); if (s.t === me.timeline && s.integrity > 0 && f > 4 && f < 130 && Math.abs(l) < 60) hint = `${l > 0 ? '◀ ' : ''}Breekbaar: ${s.label}${l > 0 ? '' : ' ▶'}`; }
    this.set('hint', hint);
    const g = this.g; g.clearRect(0, 0, 300, 225); g.drawImage(this.base, 0, 0);
    for (const c of sim.cars) { if (c === me) continue; g.fillStyle = c.name && !c.bot ? '#ffd257' : c.timeline === me.timeline ? '#f08a4a' : '#777b80'; g.beginPath(); g.arc(...this.xy(c.x, c.y), 5, 0, 7); g.fill(); }
    const [x, y] = this.xy(me.x, me.y); g.save(); g.translate(x, y); g.rotate(-me.yaw); g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 2; g.beginPath(); g.moveTo(13, 0); g.lineTo(-8, 8); g.lineTo(-8, -8); g.closePath(); g.fill(); g.stroke(); g.restore();
  }
}
