import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EDGES, LAP, PORTALS, TRACK, edgeById, WALL, main, mainAt, nearest, exists, stationAt, useTrack, wAt, zAt, type Timeline } from '../src/track';
import { height, roadDist, wallDist } from '../src/terrain';
import { SPECS, Sim } from '../src/sim';
import { Body } from '../src/body';
import { canPass, createSections, hurt, isOpen, stepSections, type Racer } from '../src/sections';

describe('baan', () => {
  it('heeft de lengte en kleinste straal uit de specificatie', () => {
    expect(Math.abs(main.length - LAP)).toBeLessThan(25);
    const r = 1 / Math.max(...main.curv.map(Math.abs));
    expect(r).toBeGreaterThan(14); expect(r).toBeLessThan(24);
  });
  it('legt het wegdek op de ontworpen hoogte, in beide tijdlijnen', () => {
    const bad: string[] = [];
    for (const t of [0, 1] as Timeline[]) for (const e of EDGES) for (let i = 4; i < e.n - 4; i += 3) {
      if (!exists(e, i, t) || (e.gap && i >= e.gap[0] - 1 && i <= e.gap[1] + 1)) continue;
      const d = Math.abs(height(e.x[i], e.y[i], t) - zAt(e, i, t));
      if (d > 0.9 && e.id !== 'J8') bad.push(`${e.id}@${i} t${t} ${d.toFixed(2)}`);
    }
    expect(bad).toEqual([]);
  });
  it('vindt een route terug vanaf haar eigen hartlijn', () => {
    const h = nearest(main.x[500], main.y[500])!; expect(h.edge.id).toBe('M'); expect(h.i).toBe(500); expect(wAt(main, 0, 0)).toBe(24);
  });
});

describe('wederkerige destructie', () => {
  const run = (breakLap: number, laps = 3) => {
    const s = createSections().filter((q) => q.t === 0), sec = s[1], r: Racer = { station: 1700, prevStation: 1700, lap: 1 };
    const log: string[] = [];
    for (let k = 0; k < 9000 && r.lap <= laps; k++) {
      r.prevStation = r.station; r.station += 3.5;
      if (r.station >= LAP) { r.station -= LAP; r.prevStation = -1; r.lap++; }
      if (r.lap === breakLap && r.station > 2131) sec.integrity = 0;
      for (const e of stepSections(s, [r], laps, 0.1)) log.push(`${e.type}@${r.lap}`);
      if (sec.state === 'DESTRUCTION_PENDING') { expect(isOpen(sec.X, s, 0)).toBe(true); expect(isOpen(sec.Y, s, 0)).toBe(false); }
    }
    return { log, sec, s };
  };
  it('verandert de route pas in de volgende ronde, vóór de leider aankomt', () => {
    const { log, sec, s } = run(1);
    expect(log).toEqual(['broken@1', 'armed@2', 'transition@2', 'applied@2']);
    expect(isOpen(sec.X, s, 0)).toBe(false); expect(isOpen(sec.Y, s, 0)).toBe(true);
  });
  it('laat schade doorwerken naar de latere tijd, maar niet terug', () => {
    const go = (from: Timeline) => { const s = createSections(), r: Racer = { station: 1700, prevStation: 1700, lap: 1 }; hurt(s, s.find((q) => q.id === 'S6' && q.t === from)!, 100);
      for (let k = 0; k < 2600; k++) { r.prevStation = r.station; r.station += 3.5; if (r.station >= LAP) { r.station -= LAP; r.prevStation = -1; r.lap++; } stepSections(s, [r], 3, 0.1); } return ([0, 1] as Timeline[]).map((t) => s.find((q) => q.id === 'S6' && q.t === t)!.config); };
    expect(go(0)).toEqual(['B', 'B']); expect(go(1)).toEqual(['A', 'B']);
  });
  it('keert de rollen om in een race naar het verleden', () => { useTrack('past'); const hit = (from: Timeline) => { const s = createSections(); hurt(s, s.find((q) => q.id === 'S4' && q.t === from)!, 100); return ([0, 1] as Timeline[]).map((t) => s.find((q) => q.id === 'S4' && q.t === t)!.integrity); };
    const past = hit(1), now = hit(0); useTrack('dual'); expect(past).toEqual([0, 0]); expect(now).toEqual([0, 100]); }, 30000);
  it('doet niets in de laatste ronde', () => { expect(run(3).log).toEqual(['expired@3']); });
  it('wacht met de overgang zolang er een voertuig in de sectie staat', () => {
    const s = createSections().filter((q) => q.t === 0), sec = s[1]; sec.integrity = 0; sec.highestLapAL = 1;
    const parked: Racer = { station: 2300, prevStation: 2300, lap: 1 }, lead: Racer = { station: 1759, prevStation: 1758, lap: 2 };
    stepSections(s, [parked, lead], 3, 0.1); lead.prevStation = 1759; lead.station = 1762;
    stepSections(s, [parked, lead], 3, 0.1); expect(sec.state).toBe('EFFECT_ARMED');
    lead.prevStation = 1762; lead.station = 1830; stepSections(s, [parked, lead], 3, 0.1);
    expect(sec.state).toBe('DESTRUCTION_PENDING'); expect(sec.targetLap).toBe(3);
  });
});

describe('race met acht bots', () => {
  for (const seed of [7, 21, 99]) it(`rijdt twee rondes uit (seed ${seed})`, () => {
    const s = new Sim(2, null, seed); s.started = true;
    let recovers = 0, portals = 0; const used = new Set<string>(), where: string[] = [];
    while (s.time < 420 && s.cars.some((c) => !c.finished)) {
      s.step(1 / 60);
      for (const c of s.cars) used.add(c.edge.id);
      for (const e of s.events) { if (e.type === 'recover') { recovers++; where.push(`${e.car.spec.id}:${Math.round(e.car.station)}`); } if (e.type === 'portal') portals++; }
    }
    console.log(seed, 'oververhit', s.cars.filter((c) => c.body.heat >= 1).length, s.ranking.map((c) => `${c.spec.id} ${c.finished.toFixed(1)}/${c.bestLap.toFixed(1)} d${c.damage.toFixed(0)} p${(c.progress / LAP).toFixed(2)}`).join(' | '), { recovers, portals }, [...used].join(' '), where.join(' '));
    expect(s.cars.every((c) => c.finished > 0)).toBe(true);
    expect(recovers).toBeLessThan(12); expect(portals).toBeGreaterThan(0);
    const best = Math.min(...s.cars.map((c) => c.bestLap)); expect(best).toBeGreaterThan(115); expect(best).toBeLessThan(190);
  }, 60000);
});

describe('sturen', () => {
  it.each(['buggy', 'rally', 'truck'] as const)('%s reageert snel en blijft beheersbaar', (cls) => {
    const c = new Body(SPECS[cls].chassis), i = Math.round(100 / main.step), m = main; c.place(m.x[i], m.y[i], height(m.x[i], m.y[i], 0), Math.atan2(m.ty[i], m.tx[i]), 28);
    const yr = () => c.w[0] * c.u[0] + c.w[1] * c.u[1] + c.w[2] * c.u[2], go = (sec: number, steer: number) => { for (let k = 0; k < sec * 120; k++) c.step(1 / 120, { throttle: 1, brake: 0, steer, hand: false }, 0, 1, 40); };
    go(0.3, 0); const a = yr(); go(0.25, 1); const right = yr() - a; go(0.35, -1); const left = yr();
    expect(right).toBeLessThan(-0.45); expect(left).toBeGreaterThan(0.1); expect(c.u[1]).toBeGreaterThan(0.7); expect(c.wrecked).toBe(0);
  });
});

describe('boost', () => {
  const drive = (boost: boolean, sec: number) => { const c = new Body(SPECS.rally.chassis), i = Math.round(3410 / main.step); c.place(main.x[i], main.y[i], height(main.x[i], main.y[i], 0), Math.atan2(main.ty[i], main.tx[i]), 25); for (let k = 0; k < sec * 120; k++) c.step(1 / 120, { throttle: 1, brake: 0, steer: 0, hand: false, boost }, 0, 1, 46); return c; };
  it('is sneller en maakt de motor heet', () => { const a = drive(false, 2), b = drive(true, 2); expect(b.speed).toBeGreaterThan(a.speed + 3); expect(b.heat).toBeCloseTo(0.4, 1); expect(a.heat).toBe(0); });
  it('ontploft pas bij een volle balk en koelt daarna af', () => {
    const c = drive(true, 0); c.heat = 0.99; c.step(1 / 60, { throttle: 1, brake: 0, steer: 0, hand: false, boost: true }, 0, 1, 46); expect(c.wrecked).toBe(0);
    c.step(1 / 10, { throttle: 0, brake: 0, steer: 0, hand: false, boost: true }, 0, 1, 46); expect(c.heat).toBeLessThan(0.99); c.heat = 0.999; c.step(1 / 60, { throttle: 1, brake: 0, steer: 0, hand: false, boost: true }, 0, 1, 46); expect(c.wrecked).toBeGreaterThan(0);
  });
});

describe('Neon Divide', () => {
  beforeAll(() => useTrack('neon')); afterAll(() => useTrack('dual'));
  it('heeft wegen op de ontworpen hoogte, met veel verschil tussen heden en toekomst', () => {
    let most = 0; const bad: string[] = [];
    for (const t of [0, 1] as Timeline[]) for (const e of EDGES) { for (let i = 4; i < e.n - 4; i += 3) { if (!exists(e, i, t)) continue; if (e.lips?.some((l) => i > l - 2 && i < l + 6)) continue; if (Math.abs(height(e.x[i], e.y[i], t) - zAt(e, i, t)) > 0.7) bad.push(`${e.id}@${i} t${t}`); if (wallDist(e.x[i], e.y[i], t) > -1.8) bad.push(`smal ${e.id}@${i}`); if (e === main) most = Math.max(most, zAt(e, i, 1) - zAt(e, i, 0)); } }
    expect(bad).toEqual([]); expect(most).toBeGreaterThan(20);
  });
  it('legt de activatielijn minstens negen seconden voor de splitsing', () => { const s = TRACK.sections[0]; expect((s.DL - s.AL) / (49 * 1.24)).toBeGreaterThan(9); });
  it('wordt door bots uitgereden, binnen de wanden en in de verwachte tijd', () => {
    const s = new Sim(2, null, 21); s.started = true; let recovers = 0, portals = 0, out = 0;
    while (s.time < 420 && s.cars.some((c) => !c.finished)) { s.step(1 / 60); for (const c of s.cars) if (wallDist(c.x, c.y, c.timeline) > WALL + 0.5) out++; for (const e of s.events) { if (e.type === 'recover') recovers++; if (e.type === 'portal') portals++; } }
    expect(s.cars.every((c) => c.finished > 0)).toBe(true); expect(recovers).toBeLessThan(12); expect(portals).toBeGreaterThan(3); expect(out).toBe(0);
    const best = Math.min(...s.cars.map((c) => c.bestLap)); expect(best).toBeGreaterThan(120); expect(best).toBeLessThan(180);
  }, 60000);
});

describe('een verstoorde zijroute', () => {
  afterAll(() => useTrack('dual'));
  it.each(['dual', 'neon', 'past'] as const)('blijft op %s altijd berijdbaar, voor elke wagen en in elke tijdlijn', (id) => {
    useTrack(id);
    for (const d of TRACK.sections) for (const t of [0, 1] as Timeline[]) for (const cls of ['buggy', 'truck'] as const) {
      const s = new Sim(3, null, 5), c = s.cars[0], e = edgeById.get(d.X)!, q = s.sections.find((z) => z.id === d.id && z.t === t)!; s.cars.length = 1; Object.assign(q, { config: 'B', state: 'EFFECT_APPLIED', integrity: 0 }); expect(isOpen(e, s.sections, t)).toBe(false); expect(canPass(e, s.sections, t)).toBe(true);
      const st = d.DL - 170, i = Math.round((st / LAP) * (main.n - 1)); (s as unknown as { rnd: () => number }).rnd = () => 0.99; c.spec = SPECS[cls]; c.body.s = SPECS[cls].chassis; Object.assign(c, { skill: 1, lane: 0, timeline: t, ram: -1, progress: st, station: st, prevStation: st, lap: 1 }); s.started = true; s.time = 5;
      c.body.place(main.x[i], main.y[i], height(main.x[i], main.y[i], t), Math.atan2(main.ty[i], main.tx[i]), 24); let on = 0, bad = 0;
      while (s.time < 40 && c.station < d.MG + 40) { c.route = c.station > d.DL - 150 && c.station < e.to - 4 ? e : null; s.step(1 / 60); if (c.edge === e) on++; bad += s.events.filter((v) => v.type === 'recover').length; }
      expect([d.id, t, cls, bad, c.station > d.MG, on > 120]).toEqual([d.id, t, cls, 0, true, true]);
    }
  }, 60000);
});

describe('scheuren', () => {
  it.each(['dual', 'past', 'neon'] as const)('komen in paren en brengen iedereen terug (%s)', (id) => {
    useTrack(id); const s = new Sim(2, null, 5); s.started = true; let ins = 0, outs = 0, subs = 0, wrong = 0; const open = new Map<object, number>();
    while (s.time < 420 && s.cars.some((c) => !c.finished)) {
      s.step(1 / 60);
      for (const e of s.events) if (e.type === 'portal') { if (e.kind === 'in') { ins++; open.set(e.car, e.car.branch); } else if (e.kind === 'out') { outs++; open.delete(e.car); } else { subs++; if (!open.has(e.car)) wrong++; } }
      for (const c of s.cars) { // in de andere tijd alleen tussen begin- en eindscheur, en nooit voorbij de eindscheur
        if (c.timeline && c.branch < 0) wrong++; if (c.flash && c.timeline) wrong++;
        if (c.branch >= 0) { const b = TRACK.rifts[c.branch], at = PORTALS.find((p) => p.id === b.lane)!.at; if (c.station > b.out + 1 || c.station < at - 61) wrong++; }
      }
    }
    expect(s.cars.every((c) => c.finished > 0)).toBe(true); expect(ins).toBeGreaterThan(5); expect(subs).toBeGreaterThan(5); expect(outs).toBeGreaterThan(0); expect(wrong).toBe(0); useTrack('dual');
  }, 90000);
  it('hebben aan beide kanten een even hoge weg', () => {
    for (const id of ['dual', 'past', 'neon'] as const) { useTrack(id); for (const b of TRACK.rifts) { const i = mainAt(b.out), e = edgeById.get(b.lane)!, k = e.cut! - 2; expect(Math.abs(main.zP[i] - main.zF[i])).toBeLessThan(0.8); expect(Math.abs(e.zP[k] - e.zF[k])).toBeLessThan(0.8); } } useTrack('dual');
  }, 60000);
  it('staan recht vooruit in een bocht van de hoofdweg, en in het heden is de weg daar op', () => {
    for (const id of ['dual', 'past', 'neon'] as const) { useTrack(id); for (const p of PORTALS) { const e = edgeById.get(p.id)!, a = mainAt(p.from), i = e.cut! - 2, far = Math.round(i + 24 / e.step);
      const ahead = (e.x[i] - main.x[a]) * main.tx[a] + (e.y[i] - main.y[a]) * main.ty[a], side = (e.x[i] - main.x[a]) * main.ty[a] - (e.y[i] - main.y[a]) * main.tx[a];
      expect(Math.abs(side)).toBeLessThan(1); expect(ahead).toBeGreaterThan(80); expect(Math.abs(p.off)).toBeGreaterThan(18); expect(exists(e, far, 0)).toBe(false); expect(roadDist(e.x[far], e.y[far], 0)).toBeGreaterThan(4); expect(roadDist(e.x[far], e.y[far], 1)).toBeLessThan(0); } } useTrack('dual');
  }, 60000);
  it.each(['dual', 'past'] as const)('laten je op %s over het ravijn springen en flitsen, en wie te traag is valt en gaat beneden verder', (id) => {
    useTrack(id); const e = edgeById.get('L2')!; for (const cls of [0, 1, 2]) for (const v of [10, 30, 38]) {
      const s = new Sim(3, null, 5), c = s.cars[cls === 0 ? 2 : cls === 1 ? 0 : 1]; s.cars.splice(0, 99, c); s.started = true; s.time = 5; const i = e.gap![0] - Math.round((v < 20 ? 12 : 45) / e.step), st = stationAt(e, i); Object.assign(c, { timeline: 1, branch: 0, flash: false, progress: st, station: st, prevStation: st, lap: 1, skill: 1, lane: 0, edge: e, route: e });
      c.body.place(e.x[i], e.y[i], height(e.x[i], e.y[i], 1), Math.atan2(e.ty[i], e.tx[i]), v); const log: string[] = []; let low = 1e9, rec = 0;
      while (s.time < 25 && c.station < 1150) { s.step(1 / 60); if (v < 20 && c.edge === e && !log.length) c.input.throttle = 0; for (const q of s.events) { if (q.type === 'portal') log.push(q.kind); if (q.type === 'recover' || q.type === 'wreck') rec++; } if (c.station < 1040) low = Math.min(low, c.z); }
      expect([cls, v, log.join(), v > 20 ? rec : 0, c.station >= 1150, c.timeline, c.flash]).toEqual([cls, v, 'subA,subB', 0, true, 1, false]); if (v > 20) expect(low).toBeGreaterThan(1538); }
    useTrack('dual');
  }, 60000);
  it.each(['dual', 'past', 'neon'] as const)('laten verkeer in het heden niet mee en botsen er niet op (%s)', (id) => {
    useTrack(id); const at = (s: Sim, k: number, st: number, lift: number) => { const c = s.cars[k], i = mainAt(st); Object.assign(c, { timeline: 0, branch: -1, flash: false, progress: st, station: st, prevStation: st, lap: 1, skill: 1, lane: 0 }); c.body.place(main.x[i], main.y[i], height(main.x[i], main.y[i], 0) + lift, Math.atan2(main.ty[i], main.tx[i]), 30); return c; };
    for (const b of TRACK.rifts) for (const [p, q, id] of b.subs) for (const lift of [0, 2, 5, 9]) { if (id && lift) continue; // ook wie hoog door de lucht komt, blijft in het heden
      const s = new Sim(3, null, 5); s.cars.length = 1; s.started = true; s.time = 5; const c = at(s, 0, p - 15, lift); let wrong = 0; while (s.time < 15 && c.station < q + 15) { s.step(1 / 60); if (c.timeline || c.branch >= 0 || c.flash) wrong++; } expect([p, lift, wrong, c.station > q]).toEqual([p, lift, 0, true]);
    }
    const hit = (flash: boolean) => { const s = new Sim(3, null, 5); s.cars.length = 2; s.started = true; s.time = 5; const sub = TRACK.rifts[0].subs[0], x = at(s, 0, sub[0] + 20, 0), y = at(s, 1, sub[0] + 20, 0); y.body.p[0] += 0.8; y.body.p[2] += 0.5; if (flash) { y.branch = 0; y.flash = true; } const v = [...x.body.p], w = [...y.body.p]; (s as unknown as { collide(): void }).collide(); return [...x.body.p.map((k, i) => k - v[i]), ...y.body.p.map((k, i) => k - w[i])].some((k) => Math.abs(k) > 1e-9); };
    expect(hit(true)).toBe(false); expect(hit(false)).toBe(true); useTrack('dual');
  }, 60000);
});
