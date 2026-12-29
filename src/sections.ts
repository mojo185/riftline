import { edgeById, main, type Edge, type SectionId, type Timeline } from './track';

/** Toestanden uit Dual Peaks v0.2, hoofdstuk 9.3. */
export type SState = 'INTACT' | 'DESTRUCTION_PENDING' | 'EFFECT_ARMED' | 'EFFECT_TRANSITION' | 'EFFECT_APPLIED' | 'EXPIRED';
/** Minimale kijk op een racer. station loopt binnen de ronde, lap begint bij 1. */
export interface Racer { station: number; prevStation: number; lap: number; recovering?: boolean }

export interface Section {
  id: SectionId; anchor: string; label: [string, string];
  AL: number; LV: number; DL: number; MG: number;
  ax: number; ay: number; az: number;
  X: Edge; Y: Edge;
  state: SState; config: 'A' | 'B'; integrity: number;
  highestLapAL: number; targetLap: number; activeLap: number; timer: number;
}
export type SectionEvent = { section: Section; type: 'broken' | 'expired' | 'armed' | 'transition' | 'applied' | 'postponed' };

const mk = (id: SectionId, anchor: string, label: [string, string], l: number[], a: number[], x: string, y: string): Section => ({
  id, anchor, label, AL: l[0], LV: l[1], DL: l[2], MG: l[3], ax: a[0], ay: a[1], az: a[2], X: edgeById.get(x)!, Y: edgeById.get(y)!,
  state: 'INTACT', config: 'A', integrity: 100, highestLapAL: 0, targetLap: 0, activeLap: 0, timer: 0,
});

export const createSections = (): Section[] => [
  mk('S4', 'A4', ['Schraagbrug', 'Magneetpyloon'], [1580, 1606, 1829, 2095], [817.9, 241.9, 1519.8], 'X4', 'Y4'),
  mk('S6', 'A6', ['Mijnsteun M-05', 'Stabilisator M-05'], [1760, 1829, 2166, 2629], [1126.2, 223.9, 1511.6], 'X6', 'Y6'),
  mk('S10', 'A10', ['Hijstoren', 'Debietregelaar'], [3195, 3243, 3511, 3852], [1122.8, 1014.8, 1558.3], 'X10', 'Y10'),
];

export const TRANSITION = 4; // 0,25 s voorsprong + 3,75 s beweging

/** Eén simulatiestap, na het verplaatsen van alle voertuigen (bijlage B). */
export function stepSections(sections: Section[], racers: Racer[], laps: number, dt: number): SectionEvent[] {
  const ev: SectionEvent[] = [];
  for (const s of sections) {
    const pend = (): SState => (s.targetLap > laps ? 'EXPIRED' : 'DESTRUCTION_PENDING');
    for (const r of racers) {
      if (r.prevStation < s.AL && r.station >= s.AL && r.station - r.prevStation < 200 && r.lap > s.highestLapAL) {
        s.highestLapAL = r.lap;
        if (s.state === 'DESTRUCTION_PENDING' && r.lap >= s.targetLap) { s.state = 'EFFECT_ARMED'; s.activeLap = r.lap; ev.push({ section: s, type: 'armed' }); }
      }
    }
    if (s.state === 'INTACT' && s.integrity <= 0) {
      s.targetLap = s.highestLapAL + 1; s.state = pend();
      ev.push({ section: s, type: s.state === 'EXPIRED' ? 'expired' : 'broken' });
    }
    if (s.state === 'EFFECT_ARMED') {
      const inside = (r: Racer, a: number, b: number) => r.station >= a && r.station <= b;
      const safe = !racers.some((r) => inside(r, s.LV, s.MG) || (r.lap < s.activeLap && inside(r, s.AL, s.MG)));
      if (safe) { s.state = 'EFFECT_TRANSITION'; s.timer = 0; ev.push({ section: s, type: 'transition' }); }
      else if (racers.some((r) => r.lap === s.activeLap && r.station >= s.LV && r.station < s.LV + 400)) {
        s.targetLap = s.activeLap + 1; s.state = pend(); ev.push({ section: s, type: 'postponed' });
      }
    }
    if (s.state === 'EFFECT_TRANSITION') {
      s.timer += dt;
      if (s.timer >= TRANSITION) { s.state = 'EFFECT_APPLIED'; s.config = 'B'; ev.push({ section: s, type: 'applied' }); }
    }
  }
  return ev;
}

/** Tijdens de overgang zijn X en Y allebei dicht. */
export function isOpen(e: Edge, sections: Section[]) {
  if (!e.section) return true;
  const s = sections.find((q) => q.id === e.section)!;
  return s.state !== 'EFFECT_TRANSITION' && s.config === e.config;
}

/** Schade aan een anker volgens 7.3. speed = snelheid loodrecht op het anker. */
export function anchorDamage(base: number, speed: number) {
  if (speed < 12) return 0;
  return base * Math.min(1, 0.5 + 0.5 * ((speed - 12) / 8));
}
export const mainIndex = (station: number) => Math.round((station / main.to) * (main.n - 1));
export type { Timeline };
