import { height } from './terrain';
import { TRACK, edgeById, main, type Edge, type SectionId, type Timeline } from './track';

/** Toestanden uit Dual Peaks v0.2, hoofdstuk 9.3. */
export type SState = 'INTACT' | 'DESTRUCTION_PENDING' | 'EFFECT_ARMED' | 'EFFECT_TRANSITION' | 'EFFECT_APPLIED' | 'EXPIRED';
/** Minimale kijk op een racer. station loopt binnen de ronde, lap begint bij 1. */
export interface Racer { station: number; prevStation: number; lap: number; recovering?: boolean }

export interface Section {
  id: SectionId; /** Elke tijd heeft haar eigen stand van hetzelfde bouwwerk. */ t: Timeline; anchor: string; label: string;
  AL: number; LV: number; DL: number; MG: number;
  ax: number; ay: number; az: number;
  X: Edge; Y: Edge;
  state: SState; config: 'A' | 'B'; integrity: number;
  highestLapAL: number; targetLap: number; activeLap: number; timer: number;
}
export type SectionEvent = { section: Section; type: 'broken' | 'expired' | 'armed' | 'transition' | 'applied' | 'postponed' };

export const createSections = (): Section[] => TRACK.sections.flatMap((d) => ([0, 1] as Timeline[]).map((t): Section => ({
  id: d.id, t, anchor: d.anchor, label: d.label, AL: d.AL, LV: d.LV, DL: d.DL, MG: d.MG, ax: d.x, ay: d.y, az: height(d.x, d.y, t), X: edgeById.get(d.X)!, Y: edgeById.get(d.Y)!,
  state: 'INTACT', config: 'A', integrity: 100, highestLapAL: 0, targetLap: 0, activeLap: 0, timer: 0,
})));

/** De vroegste tijd van deze race. */
export const first = (): Timeline => (TRACK.past ? 1 : 0);
/** Schade werkt door naar de latere tijd: wat vroeger breekt, is later ook stuk. Andersom niet. */
export function hurt(sections: Section[], s: Section, dmg: number) {
  for (const q of sections) if (q.id === s.id && (q === s || s.t === first())) q.integrity = Math.max(0, q.integrity - dmg);
}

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

/** Vrij van puin. Tijdens de overgang geldt dat voor X noch Y. */
export function isOpen(e: Edge, sections: Section[], t: Timeline) {
  if (e.only !== undefined && e.only !== t) return false;
  if (!e.section) return true;
  const s = sections.find((q) => q.id === e.section && q.t === t)!;
  return s.state !== 'EFFECT_TRANSITION' && s.config === e.config;
}

/** Een route die door destructie haar voordeel verliest blijft altijd berijdbaar, met obstakels om te ontwijken.
 *  Alleen een route die nog niet is vrijgekomen is echt dicht. */
export const isLittered = (e: Edge, sections: Section[], t: Timeline) => e.config === 'A' && !!e.section && (e.only === undefined || e.only === t) && !isOpen(e, sections, t);
export const canPass = (e: Edge, sections: Section[], t: Timeline) => isOpen(e, sections, t) || isLittered(e, sections, t);

/** Schade aan een anker volgens 7.3. speed = snelheid loodrecht op het anker. */
export function anchorDamage(base: number, speed: number) {
  if (speed < 12) return 0;
  return base * Math.min(1, 0.5 + 0.5 * ((speed - 12) / 8));
}
export const mainIndex = (station: number) => Math.round((station / main.to) * (main.n - 1));
export type { Timeline };
