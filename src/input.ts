import type { Input } from './sim';

/** Toetsenbord, controller en aanraakscherm. */
export class Controls {
  private keys = new Set<string>(); private touch = new Map<number, string>(); private steer = 0; private padBtn: boolean[] = [];
  onRecover = () => {}; onPause = () => {}; onStart = () => {}; pad = false; private root: HTMLElement;
  constructor(root: HTMLElement) {
    this.root = root;
    addEventListener('keydown', (e) => { if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && (e.target as HTMLElement).tagName !== 'BUTTON') e.preventDefault(); if (e.repeat) return; this.keys.add(e.code); if (e.code === 'KeyR') this.onRecover(); if (e.code === 'Escape' || e.code === 'KeyP') this.onPause(); });
    addEventListener('keyup', (e) => this.keys.delete(e.code)); addEventListener('blur', () => { this.keys.clear(); this.touch.clear(); this.paint(); });
    // Een vinger mag over de knoppen schuiven zonder los te laten.
    const at = (e: PointerEvent) => (document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-k]') as HTMLElement | null)?.dataset.k ?? '';
    root.addEventListener('pointerdown', (e) => { const k = at(e); if (!k) return; e.preventDefault(); if (k === 'recover') return this.onRecover(); this.touch.set(e.pointerId, k); this.paint(); });
    addEventListener('pointermove', (e) => { if (!this.touch.has(e.pointerId)) return; const k = at(e); if (k && k !== 'recover') { this.touch.set(e.pointerId, k); this.paint(); } });
    for (const n of ['pointerup', 'pointercancel']) addEventListener(n, (e) => { this.touch.delete((e as PointerEvent).pointerId); this.paint(); });
    root.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  private paint() { const on = new Set(this.touch.values()); this.root.querySelectorAll<HTMLElement>('[data-k]').forEach((b) => b.classList.toggle('on', on.has(b.dataset.k!))); }

  read(dt: number): Input {
    const k = (...c: string[]) => c.some((x) => this.keys.has(x)), t = new Set(this.touch.values());
    let thr = +(k('KeyW', 'KeyZ', 'ArrowUp') || t.has('gas')), br = +(k('KeyS', 'ArrowDown') || t.has('brake')), hand = k('Space') || t.has('hand');
    const goal = +(k('KeyD', 'ArrowRight') || t.has('right')) - +(k('KeyA', 'KeyQ', 'ArrowLeft') || t.has('left'));
    // Digitaal sturen bouwt op, zodat korte tikken kleine correcties zijn.
    const rate = goal === 0 ? 7 : Math.sign(goal) !== Math.sign(this.steer) && this.steer ? 9 : 3.4; this.steer += Math.max(-rate * dt, Math.min(rate * dt, goal - this.steer)); let st = this.steer;
    const p = navigator.getGamepads?.().find((g) => g?.connected); this.pad = !!p; document.body.classList.toggle('pad', this.pad);
    if (p) {
      const ax = p.axes[0] ?? 0, d = Math.abs(ax) < 0.1 ? 0 : (Math.abs(ax) - 0.1) / 0.9; if (d) st = Math.sign(ax) * Math.pow(d, 1.5); else if (p.buttons[14]?.pressed) st = -1; else if (p.buttons[15]?.pressed) st = 1;
      thr = Math.max(thr, p.buttons[7]?.value ?? 0); br = Math.max(br, p.buttons[6]?.value ?? 0); hand ||= !!p.buttons[0]?.pressed;
      const edge = (i: number) => { const n = !!p.buttons[i]?.pressed, o = this.padBtn[i]; this.padBtn[i] = n; return n && !o; }; if (edge(3)) this.onRecover(); if (edge(9)) { this.onStart(); this.onPause(); }
    }
    return { throttle: thr, brake: br, steer: st, hand };
  }
}
