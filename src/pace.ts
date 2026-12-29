/**
 * Tempobewaker uit Dustbreak (src/pace.js). Loopt het spel te traag, dan gaat het beeld stap voor stap
 * naar een lagere resolutie en daarna gaan er effecten uit. Is er weer ruimte, dan komt alles terug.
 */
export const LEVELS = [{ k: 1, fx: 1 }, { k: 0.85, fx: 1 }, { k: 0.7, fx: 1 }, { k: 0.55, fx: 1 }, { k: 0.55, fx: 0.5 }];
const WAIT = 50, CALM = 15000, HOLD = 60000;
export class Pace {
  private i = 0; private ft = 0; private n = 0; private good = 0; private calm = 0; private wait = CALM; private up = -1e9; private lower = -1e9; private from: { i: number; ft: number } | null = null; private hold = HOLD;
  get level() { return LEVELS[this.i]; }
  /** raw = duur van het vorige beeld en t = nu, in ms. Geeft true als het niveau verandert. */
  step(raw: number, t: number, goal = 60) {
    if (raw > 200) return false; this.ft += (raw - this.ft) * (this.ft ? 0.06 : 1); if (++this.n < WAIT) return false;
    const slow = 1120 / goal, fast = 1040 / goal, was = this.i;
    if (this.ft > slow) {
      this.good = 0; if (t < this.calm && this.from === null) return false;
      if (this.i < LEVELS.length - 1) {
        if (this.from === null) this.from = { i: this.i, ft: this.ft }; const early = t - this.up < 10000; if (early) this.wait = Math.min(600000, this.wait * 2);
        this.i = !early && this.ft > slow * 1.55 ? Math.max(this.i + 1, 3) : this.i + 1; this.lower = t;
      } else if (this.from && this.ft > this.from.ft * 0.93) { this.i = this.from.i; this.from = null; this.calm = t + this.hold; this.hold *= 2; } // lager hielp niet: dan liever het mooie beeld terug
    } else { this.from = null; if (this.ft < fast && this.i > 0 && t - this.lower > this.wait && ++this.good > 400) { this.i--; this.up = t; this.good = 0; } }
    if (this.i !== was) { this.n = 0; return true; } return false;
  }
}
