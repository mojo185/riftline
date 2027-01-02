import { HOT } from './body';
import type { Car } from './sim';

/** Alles wordt live opgewekt; er zijn geen geluidsbestanden. */
export class Sound {
  private c?: AudioContext; private out!: GainNode; private o: OscillatorNode[] = []; private eg!: GainNode; private lp!: BiquadFilterNode; private ng!: GainNode; private nf!: BiquadFilterNode; private wg!: GainNode; private noise!: AudioBuffer; private rpm = 0.2; private warnT = 0; private bg!: GainNode; private cg!: GainNode; private cn = 0; private gear = 0;
  on = true;
  start() {
    if (this.c) { void this.c.resume(); return; }
    const c = (this.c = new AudioContext()); this.out = c.createGain(); this.out.gain.value = 0.5; const comp = c.createDynamicsCompressor(); this.out.connect(comp).connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.Q.value = 1.5; this.eg = c.createGain(); this.eg.gain.value = 0;
    const sh = c.createWaveShaper(), cv = new Float32Array(256); for (let i = 0; i < 256; i++) cv[i] = Math.tanh((i / 128 - 1) * 2.4); sh.curve = cv; this.lp.connect(sh).connect(this.eg).connect(this.out);
    for (const [t, g] of [['sawtooth', 0.34], ['square', 0.2], ['sawtooth', 0.22]] as [OscillatorType, number][]) { const o = c.createOscillator(), a = c.createGain(); o.type = t; a.gain.value = g; o.connect(a).connect(this.lp); o.start(); this.o.push(o); }
    const loop = (f: BiquadFilterNode) => { const s = c.createBufferSource(), g = c.createGain(); s.buffer = this.noise; s.loop = true; g.gain.value = 0; s.connect(f).connect(g).connect(this.out); s.start(); return g; };
    const bf = c.createBiquadFilter(); bf.type = 'bandpass'; bf.frequency.value = 950; bf.Q.value = 0.8; this.bg = loop(bf); const cf = c.createBiquadFilter(); cf.type = 'bandpass'; cf.frequency.value = 1150; cf.Q.value = 1.1; this.cg = loop(cf);
    this.nf = c.createBiquadFilter(); this.nf.type = 'bandpass'; this.nf.frequency.value = 700; this.nf.Q.value = 0.5; this.ng = loop(this.nf); const wf = c.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 380; this.wg = loop(wf);
  }
  mute(m: boolean) { this.on = !m; if (this.c) this.out.gain.setTargetAtTime(m ? 0 : 0.5, this.c.currentTime, 0.05); }
  /** Sissen van de boost, en piepjes die sneller gaan naarmate de motor heter wordt. */
  boost(car: Car, live: boolean, dt: number) {
    if (!this.c) return; const b = car.body, on = live && b.boosting; this.bg.gain.setTargetAtTime(on ? 0.3 : 0, this.c.currentTime, 0.05);
    if (on && b.heat > HOT) { if ((this.warnT -= dt) <= 0) { const k = (b.heat - HOT) / (1 - HOT); this.tone(900 + k * 700, 900 + k * 700, 0.08, 0.3 + k * 0.15, 'square'); this.warnT = 0.3 - 0.225 * k; } } else this.warnT = 0;
  }
  /** Gejuich van het publiek; k is hoe dichtbij het staat. */
  crowd(k: number, live: boolean) { if (!this.c) return; this.cn += 0.05; this.cg.gain.setTargetAtTime(live ? k * (0.15 + 0.06 * Math.sin(this.cn * 1.7) + 0.05 * Math.sin(this.cn * 4.1)) : 0, this.c.currentTime, 0.12); }
  engine(car: Car, live: boolean) {
    if (!this.c) return; const t = this.c.currentTime, v = Math.hypot(car.vx, car.vy) / (car.body.boosting ? 1.12 : 1), id = car.spec.id, base = id === 'truck' ? 31 : id === 'buggy' ? 58 : 46, G = [0, 9, 17, 26, 35, 99];
    if (v > G[this.gear + 1]) this.gear++; else if (this.gear && v < G[this.gear] - 2.5) this.gear--;
    const lo = this.gear ? G[this.gear] * 0.62 : 0, hi = Math.min(48, G[this.gear + 1]), tg = car.grounded ? 0.22 + 0.78 * Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 1.0; this.rpm += (Math.max(tg, car.input.throttle * 0.3) - this.rpm) * 0.16;
    const f = base * (0.75 + this.rpm * 2.1); [1, 0.5, 2.01].forEach((m, i) => this.o[i].frequency.setTargetAtTime(f * m, t, 0.03));
    this.lp.frequency.setTargetAtTime(240 + this.rpm * 1100 + car.input.throttle * 1300, t, 0.05); this.eg.gain.setTargetAtTime(live ? 0.07 + 0.11 * car.input.throttle : 0, t, 0.06);
    this.ng.gain.setTargetAtTime(live && car.grounded ? Math.min(0.2, v * 0.0028 + car.slip * 0.03) : 0, t, 0.06); this.nf.frequency.setTargetAtTime(400 + v * 18, t, 0.1); this.wg.gain.setTargetAtTime(live ? Math.min(0.16, v * v * 0.00009) : 0, t, 0.2);
  }
  private burst(dur: number, f0: number, f1: number, gain: number, type: BiquadFilterType = 'lowpass') { if (!this.c) return; const c = this.c, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime; s.buffer = this.noise; f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); s.connect(f).connect(g).connect(this.out); s.start(t, Math.random()); s.stop(t + dur); }
  tone(f0: number, f1: number, dur: number, gain: number, type: OscillatorType = 'sine') { if (!this.c) return; const c = this.c, o = c.createOscillator(), g = c.createGain(), t = c.currentTime; o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g).connect(this.out); o.start(); o.stop(t + dur); }
  crash(p: number) { this.burst(0.35, 1800, 90, Math.min(0.9, p * 0.06)); this.tone(110, 38, 0.25, Math.min(0.7, p * 0.05)); }
  land(p: number) { this.burst(0.25, 600, 70, Math.min(0.7, p * 0.07)); }
  portal() { this.burst(0.9, 300, 4200, 0.28, 'bandpass'); this.tone(70, 420, 0.9, 0.22); this.tone(880, 220, 1.2, 0.12, 'triangle'); }
  /** Elektrische knal zodra iemand door een scheur schiet; k is hoe dichtbij. */
  zap(k: number) { if (k < 0.02) return; this.burst(0.09, 7000, 2400, 0.55 * k, 'highpass'); this.burst(0.42, 4200, 260, 0.5 * k, 'bandpass'); this.tone(1900, 90, 0.16, 0.16 * k, 'sawtooth'); this.tone(120, 46, 0.3, 0.4 * k); }
  /** Stoomfluit: aankomst in het verleden. */
  whistle() { for (const f of [620, 780, 932]) this.tone(f, f * 1.03, 1.1, 0.07, 'triangle'); this.burst(1, 3000, 1800, 0.12, 'bandpass'); }
  break_() { this.burst(1.8, 1400, 50, 1); this.tone(60, 28, 1.6, 0.8); }
  beep(hi: boolean) { this.tone(hi ? 880 : 440, hi ? 880 : 440, hi ? 0.6 : 0.2, 0.25, 'triangle'); }
}
