import type { Input } from './sim';

/** Toetsenbord, controller en aanraakscherm. */
export class Controls {
  private keys = new Set<string>(); private touch = new Set<string>(); /** Op een telefoon gaat het gas vanzelf, tot iemand een toets of controller pakt. */ phone = false; private steer = 0; private padBtn: boolean[] = [];
  onRecover = () => {}; onPause = () => {}; onStart = () => {}; pad = false; private root: HTMLElement;
  /** Wie met de boostknop uit een menu komt, houdt die nog even vast: dat telt niet. */ still = false;
  constructor(root: HTMLElement) {
    this.root = root;
    addEventListener('keydown', (e) => { if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && (e.target as HTMLElement).tagName !== 'BUTTON') e.preventDefault(); if (e.repeat) return; this.keys.add(e.code); this.phone = false; if (e.code === 'KeyR') this.onRecover(); if (e.code === 'Escape' || e.code === 'KeyP') this.onPause(); });
    addEventListener('keyup', (e) => this.keys.delete(e.code)); addEventListener('blur', () => { this.keys.clear(); this.touch.clear(); this.paint(); });
    // Net als in Dustbreak hoort elke vinger bij de dichtstbijzijnde knop: schuiven en net ernaast tikken werkt ook.
    const btn = [...root.querySelectorAll<HTMLElement>('[data-k]')];
    const read = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault(); const was = new Set(this.touch); this.touch = new Set(); this.phone = true;
      for (const f of Array.from(e.touches)) { let best = '', bd = 36; for (const b of btn) { const r = b.getBoundingClientRect(), d = Math.hypot(Math.max(r.left - f.clientX, 0, f.clientX - r.right), Math.max(r.top - f.clientY, 0, f.clientY - r.bottom)); if (d < bd) { bd = d; best = b.dataset.k!; } } if (best) this.touch.add(best); }
      if (this.touch.has('recover') && !was.has('recover')) this.onRecover(); this.paint();
    };
    for (const n of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) root.addEventListener(n, read, { passive: false });
    root.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  private paint() { const on = this.touch; this.root.querySelectorAll<HTMLElement>('[data-k]').forEach((b) => b.classList.toggle('on', on.has(b.dataset.k!))); }

  read(dt: number): Input {
    const k = (...c: string[]) => c.some((x) => this.keys.has(x)), t = this.touch;
    let thr = +(k('KeyW', 'KeyZ', 'ArrowUp')), br = +(k('KeyS', 'ArrowDown') || t.has('brake')), hand = k('Space') || t.has('hand'), boost = k('ShiftLeft', 'ShiftRight') || t.has('boost');
    const goal = +(k('KeyD', 'ArrowRight') || t.has('right')) - +(k('KeyA', 'KeyQ', 'ArrowLeft') || t.has('left'));
    // Digitaal sturen bouwt op, zodat korte tikken kleine correcties zijn.
    const rate = goal === 0 ? 7 : Math.sign(goal) !== Math.sign(this.steer) && this.steer ? 9 : 3.4; this.steer += Math.max(-rate * dt, Math.min(rate * dt, goal - this.steer)); let st = this.steer;
    if (this.phone && !br) thr = 1;
    const p = navigator.getGamepads?.().find((g) => g?.connected); this.pad = !!p; document.body.classList.toggle('pad', this.pad);
    if (p) {
      if (this.phone) thr = 0;
      const ax = p.axes[0] ?? 0, d = Math.abs(ax) < 0.1 ? 0 : (Math.abs(ax) - 0.1) / 0.9; if (d) st = Math.sign(ax) * Math.pow(d, 1.4); else if (p.buttons[14]?.pressed) st = -1; else if (p.buttons[15]?.pressed) st = 1;
      thr = Math.max(thr, p.buttons[7]?.value ?? 0); br = Math.max(br, p.buttons[6]?.value ?? 0); boost ||= !this.still && !!p.buttons[0]?.pressed; hand ||= !!p.buttons[1]?.pressed || !!p.buttons[5]?.pressed; if (!p.buttons[0]?.pressed) this.still = false;
      const edge = (i: number) => { const n = !!p.buttons[i]?.pressed, o = this.padBtn[i]; this.padBtn[i] = n; return n && !o; }; if (edge(3)) this.onRecover(); if (edge(9)) { this.onStart(); this.onPause(); }
    }
    return { throttle: thr, brake: br, steer: st, hand, boost };
  }
}
