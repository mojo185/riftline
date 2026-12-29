import * as THREE from 'three';
import type { Car, SimEvent } from './sim';
import { WATER_FORD, height, roadDist } from './terrain';
import { TRACK, roughAt, type Timeline } from './track';
import { toW } from './world';
import type { Fleet } from './cars';

const DUST: [number[], number[]] = [[0.60, 0.50, 0.38], [0.42, 0.50, 0.62]];
export class Fx {
  points: THREE.Points; sparks: THREE.Points;
  private n: number; private i = 0; private pos: Float32Array; private vel: Float32Array; private dat: Float32Array; private col: Float32Array; private life: Float32Array;
  private sn = 260; private si = 0; private sp: Float32Array; private sv: Float32Array; private sl: Float32Array;
  private acc: number[] = [];
  private mat: THREE.ShaderMaterial;
  constructor(n: number) {
    this.n = n; this.pos = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.dat = new Float32Array(n * 3); this.col = new Float32Array(n * 3); this.life = new Float32Array(n * 2);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('aD', new THREE.BufferAttribute(this.dat, 3)); g.setAttribute('aC', new THREE.BufferAttribute(this.col, 3));
    this.mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uH: { value: 800 } },
      vertexShader: 'attribute vec3 aD; attribute vec3 aC; varying vec3 vD; varying vec3 vC; uniform float uH; void main(){ vD=aD; vC=aC; vec4 m=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*m; gl_PointSize = aD.y<=0. ? 0. : min(uH*.55, aD.x*uH*projectionMatrix[1][1]*.5/max(.5,-m.z)); vD.y*=smoothstep(1.2,5.,-m.z); }',
      fragmentShader: `varying vec3 vD; varying vec3 vC; float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);} float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
        void main(){ vec2 p=gl_PointCoord*2.-1.; float r=length(p); float f=n(p*2.2+vD.z*37.)*.6+n(p*5.+vD.z*91.)*.4; float a=smoothstep(1.,.15,r+(f-.5)*.9)*smoothstep(1.,.65,r)*vD.y; if(a<.004) discard; gl_FragColor=vec4(vC*(.82+.36*f-.18*p.y),a); #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`.replace('#include <tonemapping', '\n#include <tonemapping') });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.renderOrder = 5;
    this.sp = new Float32Array(this.sn * 3); this.sv = new Float32Array(this.sn * 3); this.sl = new Float32Array(this.sn);
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(this.sp, 3));
    this.sparks = new THREE.Points(sg, new THREE.PointsMaterial({ color: new THREE.Color(4, 1.9, 0.6), size: 0.09, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false })); this.sparks.frustumCulled = false; this.sp.fill(-9999);
  }
  /** Stof van de andere tijdlijn blijft niet hangen na een portal. */ clear() { this.life.fill(0); for (let k = 0; k < this.n; k++) this.dat[k * 3 + 1] = 0; }
  resize(h: number) { this.mat.uniforms.uH.value = h; }
  private emit(p: THREE.Vector3, vx: number, vy: number, vz: number, size: number, life: number, alpha: number, c: number[]) {
    const k = (this.i = (this.i + 1) % this.n), a = k * 3; this.pos[a] = p.x; this.pos[a + 1] = p.y; this.pos[a + 2] = p.z; this.vel[a] = vx; this.vel[a + 1] = vy; this.vel[a + 2] = vz;
    this.dat[a] = size; this.dat[a + 1] = 0.001; this.dat[a + 2] = Math.random(); this.col.set(c, a); this.life[k * 2] = this.life[k * 2 + 1] = life; this.alpha[k] = alpha;
  }
  private alpha: Record<number, number> = {};
  private v = new THREE.Vector3();
  spark(x: number, y: number, z: number, n: number) { toW(x, y, z, this.v); for (let q = 0; q < n; q++) { const k = (this.si = (this.si + 1) % this.sn), a = k * 3; this.sp[a] = this.v.x; this.sp[a + 1] = this.v.y; this.sp[a + 2] = this.v.z; this.sv[a] = (Math.random() - 0.5) * 13; this.sv[a + 1] = Math.random() * 8; this.sv[a + 2] = (Math.random() - 0.5) * 13; this.sl[k] = 0.3 + Math.random() * 0.6; } }
  burst(x: number, y: number, z: number, n: number, size: number, tl: Timeline) { toW(x, y, z, this.v); for (let k = 0; k < n; k++) this.emit(this.v, (Math.random() - 0.5) * 9, Math.random() * 4, (Math.random() - 0.5) * 9, size * (0.6 + Math.random()), 1 + Math.random() * 1.5, 0.35, TRACK.city ? (tl ? [0.2, 0.22, 0.3] : [0.4, 0.4, 0.4]) : DUST[TRACK.past ? 0 : tl]); }

  /** Vuurbal en rook bij total loss. */
  boom(x: number, y: number, z: number, k: number) {
    toW(x, y, z + 0.8, this.v); const R = () => Math.random() - 0.5;
    for (let i = 0; i < 26 * k; i++) this.emit(this.v, R() * 9, 1 + Math.random() * 7, R() * 9, 1.2 + Math.random() * 1.6, 0.35 + Math.random() * 0.45, 0.85, [2.3, 0.5 + Math.random() * 0.45, 0.06]);
    for (let i = 0; i < 22 * k; i++) this.emit(this.v, R() * 6, 2 + Math.random() * 5, R() * 6, 1.6 + Math.random() * 1.6, 1.6 + Math.random() * 2, 0.5, [0.05, 0.05, 0.055]); this.spark(x, y, z + 1, 60);
  }
  rate = 1;
  handle(evs: SimEvent[], tl: Timeline, cars: Car[], fleet: Fleet) {
    for (const e of evs) {
      if (e.type === 'section') { const s = e.ev.section; if (s.t !== tl) continue; if (e.ev.type === 'broken' || e.ev.type === 'expired') this.burst(s.ax, s.ay, s.az + 2, 40, 3.5, tl); if (e.ev.type === 'transition') { const i = Math.round(s.X.n * 0.25); this.burst(s.X.x[i], s.X.y[i], height(s.X.x[i], s.X.y[i], tl) + 3, 60, 6, tl); } continue; }
      const c = e.car, id = cars.indexOf(c);
      if (e.type === 'crash' && e.hit) fleet.dent(id, e.hit); if (e.type === 'recover') fleet.repair(id);
      if (e.type === 'wreck') fleet.wreck(id, c, Math.round(9 * this.rate));
      if (c.timeline !== tl) continue; if (e.type === 'wreck') this.boom(c.x, c.y, c.z, this.rate);
      if (e.type === 'crash' && e.power > 4) this.spark(c.x, c.y, c.z + 0.7, Math.min(24, e.power * 2));
      if (e.type === 'anchorHit') { this.spark(c.x, c.y, c.z + 1, 50); this.burst(c.x, c.y, c.z + 1, 16, 2.2, tl); }
      if (e.type === 'land') this.burst(c.x, c.y, c.z + 0.2, Math.min(18, e.power * 2.2), 1.9, tl);
    }
  }

  update(cars: Car[], tl: Timeline, dt: number, cam: THREE.Vector3) {
    cars.forEach((c, i) => {
      if (c.timeline !== tl || (!c.grounded && !c.body.wrecked)) return; const sp = Math.hypot(c.vx, c.vy); if (sp < 4 && !c.body.wrecked) return;
      toW(c.x, c.y, c.z, this.v); const d = this.v.distanceTo(cam); if (d > 260) return;
      const wet = c.z < WATER_FORD + 0.15, dam = TRACK.parapet.some(([a, b]) => c.station > a && c.station < b), city = TRACK.city, mud = city && roughAt(c.edge, c.station, tl) > 1, off = roadDist(c.x, c.y, tl) > 0.5;
      const rate = (wet ? 95 : city ? (mud ? 26 : 20) : dam ? 5 : tl && !off && !TRACK.past ? 12 : 34) * Math.min(1.4, sp / 24 + c.slip * 0.12) * (c.spec.id === 'truck' ? 1.3 : 1) * (d > 110 ? 0.45 : 1) * (this.n / 1400) * this.rate; if (c.body.wrecked || c.damage > 65) { if (Math.random() < dt * 22 * this.rate) { toW(c.x + Math.cos(c.yaw) * c.spec.halfL * 0.7, c.y + Math.sin(c.yaw) * c.spec.halfL * 0.7, c.z + 1, this.v); this.emit(this.v, c.vx * 0.3, 1.6, -c.vy * 0.3, 0.6, 1.6, 0.4, [0.07, 0.07, 0.075]); } }
      this.acc[i] = (this.acc[i] || 0) + rate * dt;
      while (this.acc[i] > 1) { this.acc[i]--; const s = Math.random() < 0.5 ? 1 : -1, back = c.spec.halfL, cy = Math.cos(c.yaw), sy = Math.sin(c.yaw);
        toW(c.x - cy * back - sy * s * 0.85, c.y - sy * back + cy * s * 0.85, c.z + 0.2, this.v);
        if (wet) this.emit(this.v, c.vx * 0.35 + (Math.random() - 0.5) * 7, 2.5 + Math.random() * 4, -c.vy * 0.35 + (Math.random() - 0.5) * 7, 0.5 + Math.random() * 0.8, 0.5 + Math.random() * 0.4, 0.42, [0.72, 0.78, 0.8]);
        else if (city && !mud) this.emit(this.v, c.vx * 0.3 + (Math.random() - 0.5) * 3, 0.8 + Math.random() * 2.2, -c.vy * 0.3 + (Math.random() - 0.5) * 3, 0.35 + Math.random() * 0.6, 0.45 + Math.random() * 0.5, tl ? 0.13 : 0.2, tl ? [0.3, 0.36, 0.5] : [0.62, 0.65, 0.68]);
        else this.emit(this.v, c.vx * 0.14 + (Math.random() - 0.5) * 2, 0.5 + Math.random() * 1.4, -c.vy * 0.14 + (Math.random() - 0.5) * 2, 0.7 + Math.random() * 0.9, 1.4 + Math.random() * 1.8, city ? 0.34 : 0.26, city ? [0.2, 0.15, 0.1] : DUST[TRACK.past ? 0 : tl]); }
    });
    for (let k = 0; k < this.n; k++) { const l = k * 2; if (this.life[l] <= 0) continue; const a = k * 3; this.life[l] -= dt; const f = Math.max(0, this.life[l] / this.life[l + 1]);
      const dr = Math.exp(-dt * 1.6); this.vel[a] = this.vel[a] * dr + 0.5 * dt; this.vel[a + 1] = this.vel[a + 1] * dr + 0.12 * dt; this.vel[a + 2] *= dr;
      for (let q = 0; q < 3; q++) this.pos[a + q] += this.vel[a + q] * dt; this.dat[a] += dt * 2.3 * (0.4 + f); this.dat[a + 1] = this.alpha[k] * f * Math.min(1, (1 - f) * 9 + 0.15); if (this.life[l] <= 0) this.dat[a + 1] = 0; }
    for (const k of ['position', 'aD', 'aC']) this.points.geometry.attributes[k].needsUpdate = true;
    for (let k = 0; k < this.sn; k++) { if (this.sl[k] <= 0) continue; const a = k * 3; this.sl[k] -= dt; this.sv[a + 1] -= 14 * dt; for (let q = 0; q < 3; q++) this.sp[a + q] += this.sv[a + q] * dt; if (this.sl[k] <= 0) this.sp[a + 1] = -9999; } this.sparks.geometry.attributes.position.needsUpdate = true;
  }
}
