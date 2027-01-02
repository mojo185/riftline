import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { A, type World } from './world';
import { Dents, refine } from './dents';
import { height } from './terrain';
import { SPECS, type Car, type ClassId, type Hit } from './sim';
import { TRACK, type Timeline } from './track';

type Wheel = { x: number; y: number; z: number; node: string; r: number; front: boolean };
const four = (x: number, zf: number, zr: number, y: number, nf: string, nr: string, xr = x, yr = y): Wheel[] => [1, -1].flatMap((s) => [
  { x: s * x, y, z: zf, node: nf, r: y, front: true }, { x: s * xr, y: yr, z: zr, node: nr, r: yr, front: false }]);
const WHEELS: Record<ClassId, Wheel[]> = {
  rally: four(0.88, 1.34, -1.34, 0.42, 'w_rally', 'w_rally'), // zelfde plek als in SPECS
  buggy: four(0.96, 1.36, -1.3, 0.45, 'w_buggy_f', 'w_buggy_r', 0.98, 0.5),
  truck: four(1.02, 1.72, -1.55, 0.62, 'w_truck', 'w_truck'),
};
/** Uitlaten: x (links en rechts), hoogte, lengteplek en straal van de vlam. */
const EXHAUST: Record<ClassId, [number, number, number, number]> = { rally: [0.32, 0.42, -2.05, 0.1], buggy: [0.2, 0.72, -1.72, 0.1], truck: [0.62, 0.85, -2.5, 0.16] };

export class CarView {
  root = new THREE.Group(); body = new THREE.Group();
  wheels: { o: THREE.Object3D; spin: THREE.Object3D; w: Wheel }[] = [];
  prev = new Float64Array(7); cur = new Float64Array(7); q = new THREE.Quaternion(); lost = 0; smoke = 0; tl: Timeline = 0; blink = false;
  dents!: Dents; flames: THREE.Object3D[] = [];
  tail!: THREE.MeshStandardMaterial; mats: THREE.MeshStandardMaterial[] = [];
  dirt = { value: 0 };
}

export class Fleet {
  group = new THREE.Group(); views: CarView[] = [];
  private cone = new THREE.ConeGeometry(1, 1, 10, 1, true).translate(0, 0.5, 0).rotateX(-Math.PI / 2); // punt naar achteren
  private fire = [[2.6, 0.75, 0.12, 0.5], [1.2, 2.0, 3.2, 0.75]].map(([r, g, b, o]) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  private debris: { o: THREE.Object3D; v: THREE.Vector3; w: THREE.Vector3; r: number; t: number; tl: Timeline }[] = []; private shard = new THREE.TetrahedronGeometry(0.16);
  private nodes = new Map<string, THREE.Object3D>();
  async load() {
    const g = await new GLTFLoader().loadAsync(A + 'vehicles.glb'); g.scene.updateMatrixWorld(true);
    for (const o of g.scene.children) {
      o.position.set(0, 0, 0); this.nodes.set(o.name, o); if (!(o.name in SPECS)) continue;
      // Plaatwerk fijner verdelen, zodat deuken er echt in passen.
      o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh && !Array.isArray(m.material) && /paint|trim|glass/.test(m.material.name)) { m.geometry = refine(m.geometry, 0.34); m.userData.soft = true; } });
    }
  }

  make(cls: ClassId, color: number, shadow = true) {
    const v = new CarView(), cache = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    const mat = (src: THREE.Material) => {
      let m = cache.get(src); if (m) return m; m = (src as THREE.MeshStandardMaterial).clone(); cache.set(src, m); v.mats.push(m);
      const n = src.name;
      if (n.startsWith('paint')) { m.color.set(color); m.roughness = 0.38; m.metalness = 0.25; }
      if (n.startsWith('glass')) { m.color.set(0x07090b); m.roughness = 0.06; m.metalness = 0.4; m.transparent = false; m.opacity = 1; }
      if (n.startsWith('tail')) { v.tail = m; m.emissive.set(0xff1b0a); m.emissiveIntensity = 0.9; }
      if (n.startsWith('light')) { m.emissive.set(0xfff0d0); m.emissiveIntensity = 2.2; }
      if (n.startsWith('rift')) { m.emissive.set(0x55ddff); m.emissiveIntensity = 1.8; }
      if (!/light|tail|rift/.test(n)) this.dirty(m, v);
      return m;
    };
    const copy = (name: string) => { const c = this.nodes.get(name)!.clone(true); c.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = Array.isArray(m.material) ? m.material.map(mat) : mat(m.material); m.userData.mat = m.material; m.castShadow = shadow; m.receiveShadow = true; } }); return c; };
    const shell = copy(cls), soft: THREE.BufferGeometry[] = []; shell.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.userData.soft) { m.geometry = m.geometry.clone(); soft.push(m.geometry); } }); v.dents = new Dents(soft, cls === 'truck' ? 0.38 : 0.3);
    v.body.add(shell); v.root.add(v.body);
    for (const w of WHEELS[cls]) { const o = new THREE.Group(), spin = new THREE.Group(), m = copy(w.node); if (w.x < 0) m.rotation.y += Math.PI; spin.add(m); o.add(spin); o.position.set(w.x, w.y, w.z); v.root.add(o); v.wheels.push({ o, spin, w }); }
    for (const x of [-1, 1]) { const f = new THREE.Group(), [px, py, pz, r] = EXHAUST[cls]; f.position.set(x * px, py, pz); this.fire.forEach((m, k) => { const c = new THREE.Mesh(this.cone, m); c.scale.set(r * (k ? 0.55 : 1), r * (k ? 0.55 : 1), k ? 0.55 : 1); f.add(c); }); f.visible = false; v.body.add(f); v.flames.push(f); }
    return v;
  }
  /** Modder en stof: onderaan dichter, groeit tijdens de race. */
  private dirty(m: THREE.MeshStandardMaterial, v: CarView) {
    m.onBeforeCompile = (s) => {
      s.uniforms.uDirt = v.dirt;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vObj; uniform float uDirt; float hh(vec3 p){ return fract(sin(dot(p,vec3(12.98,78.23,37.71)))*43758.54); }
        float nn(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(mix(hh(i),hh(i+vec3(1,0,0)),f.x),mix(hh(i+vec3(0,1,0)),hh(i+vec3(1,1,0)),f.x),f.y),mix(mix(hh(i+vec3(0,0,1)),hh(i+vec3(1,0,1)),f.x),mix(hh(i+vec3(0,1,1)),hh(i+1.),f.x),f.y),f.z); } float dK;`)
        .replace('#include <map_fragment>', 'float q = nn(vObj*5.)*.5+nn(vObj*17.)*.3+nn(vObj*48.)*.2; dK = clamp(smoothstep(1.25,.15,vObj.y + (q-.5)*1.5)*(.35+uDirt) , 0., .92)*smoothstep(.25,.6,q+uDirt*.25); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.17,.125,.085)*(.7+q*.6), dK);')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .95, dK);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.-dK;');
    };
    m.customProgramCacheKey = () => 'dirt';
  }

  private kept: THREE.Material[] = [];
  /** Houdt de materialen van deze wagens vast: zo blijven hun shaders voor beide tijden klaarstaan wanneer een nieuwe race nieuwe wagens maakt. */
  keep() { const old = this.kept, now = this.views.flatMap((v) => v.mats); this.kept = now; old.forEach((m) => { if (!now.includes(m as THREE.MeshStandardMaterial)) m.dispose(); }); }
  build(cars: Car[], shadow: boolean) {
    for (const v of this.views) { v.root.removeFromParent(); v.mats.forEach((m) => { if (!this.kept.includes(m)) m.dispose(); }); } this.clear();
    this.views = cars.map((c) => { const v = this.make(c.spec.id, c.color, shadow); this.group.add(v.root); this.snap(c, v); return v; });
  }
  private snap(c: Car, v: CarView) { this.read(c, v.cur); v.prev.set(v.cur); }
  private read(c: Car, a: Float64Array) { const b = c.body; a[0] = b.p[0]; a[1] = b.p[1]; a[2] = b.p[2]; for (let k = 0; k < 4; k++) a[3 + k] = b.q[k]; }
  /** Na elke simulatiestap. */
  store(cars: Car[]) { cars.forEach((c, i) => { const v = this.views[i]; v.prev.set(v.cur); this.read(c, v.cur); if (Math.hypot(v.cur[0] - v.prev[0], v.cur[2] - v.prev[2]) > 5) v.prev.set(v.cur); }); }

  private q2 = new THREE.Quaternion(); private tmp = new THREE.Vector3();
  update(cars: Car[], a: number, dt: number, tl: Timeline, focus: Car, world: World) {
    cars.forEach((c, i) => {
      const v = this.views[i], p = v.prev, q = v.cur, l = (k: number) => p[k] + (q[k] - p[k]) * a, b = c.body, ch = b.s;
      v.q.set(p[3], p[4], p[5], p[6]).slerp(this.q2.set(q[3], q[4], q[5], q[6]), a); v.root.quaternion.copy(v.q);
      this.tmp.set(0, -b.ride, 0).applyQuaternion(v.q); v.root.position.set(l(0) - 900 + this.tmp.x, l(1) - 1490 + this.tmp.y, l(2) + 650 + this.tmp.z);
      v.tl = c.timeline; v.blink = c.ghost > 0 && Math.floor(world.uni.uTime.value * 9) % 2 === 1;
      const st = c.remote ? c.steerPos : b.steer;
      v.wheels.forEach((w, k) => { const n = b.wheels.find((u) => u.front === w.w.front && u.x > 0 === w.w.x > 0)!; w.spin.rotation.x = n.spin; if (w.w.front) w.o.rotation.y = -st; w.o.position.y = b.ride + 0.13 - ch.L + n.comp; w.o.visible = !(v.lost & (1 << k)); });
      for (const w of v.flames) { w.visible = b.boosting; w.scale.set(1, 1, (c.spec.id === 'truck' ? 1.5 : 1.1) * (0.7 + Math.random() * 0.6)); }
      const f = Math.abs(b.speed); v.tail.emissiveIntensity = b.wrecked ? 0 : c.input.brake > 0 || c.input.hand ? 5 : 0.9;
      const wet = TRACK.city || (c.z < 1494.5 && (c.timeline === 0 || !!TRACK.past)); v.dirt.value = THREE.MathUtils.clamp(v.dirt.value + (wet ? -0.25 : (f / 45) * 0.009) * dt, 0.05, 0.85);
    });
    this.side(tl, this.views[cars.indexOf(focus)]);
    for (let i = this.debris.length - 1; i >= 0; i--) { // losse wielen en scherven
      const d = this.debris[i]; d.t -= dt; if (d.t < 0) { d.o.removeFromParent(); this.debris.splice(i, 1); continue; }
      d.v.y -= 13.5 * dt; d.o.position.addScaledVector(d.v, dt); const s = d.w.length(); if (s > 0.01) d.o.quaternion.premultiply(this.q2.setFromAxisAngle(this.tmp.copy(d.w).divideScalar(s), s * dt));
      const g = height(d.o.position.x + 900, 650 - d.o.position.z, d.tl) - 1490 + d.r; if (d.o.position.y < g) { d.o.position.y = g; if (d.v.y < 0) d.v.y *= -0.42; const k = Math.exp(-dt * 3); d.v.x *= k; d.v.z *= k; d.w.multiplyScalar(k); }
    }
  }
  /** Wagens van deze tijd in beeld. De eigen wagen is in beide te zien, want die kan half door een scheur steken. all = ook wie net uit een scheur komt. */
  side(tl: Timeline, own: CarView, all = false) { for (const v of this.views) v.root.visible = (all || v.tl === tl || v === own) && !v.blink; for (const d of this.debris) d.o.visible = d.tl === tl; }
  dent(i: number, h: Hit) { this.views[i].dents.hit(h.x, h.y, h.z, h.nx, h.ny, h.nz, h.a); }
  /** Total loss: een of twee wielen en scherven vliegen eraf. */
  wreck(i: number, c: Car, n: number) {
    const v = this.views[i], V = new THREE.Vector3(c.vx, c.vz, -c.vy), R = () => Math.random() - 0.5, a = (Math.random() * 4) | 0; v.root.updateMatrixWorld(true);
    const add = (o: THREE.Object3D, r: number, t: number, push: number) => { this.group.add(o); this.debris.push({ o, v: V.clone().multiplyScalar(0.7).add(new THREE.Vector3(R() * push, 3 + Math.random() * push * 0.6, R() * push)), w: new THREE.Vector3(R() * 18, R() * 18, R() * 18), r, t, tl: c.timeline }); };
    for (const k of [a, (a + 1 + ((Math.random() * 2) | 0)) % 4]) { if (v.lost & (1 << k)) continue; const w = v.wheels[k], o = w.spin.clone(); w.spin.matrixWorld.decompose(o.position, o.quaternion, o.scale); v.lost |= 1 << k; add(o, w.w.r, 7, 9); }
    const m = v.mats.find((q) => q.name.startsWith('paint'))!; for (let k = 0; k < n; k++) { const o = new THREE.Mesh(this.shard, m); o.scale.set(0.5 + Math.random() * 1.8, 0.25, 0.5 + Math.random() * 1.4); o.position.copy(v.root.position).add(new THREE.Vector3(R() * 1.6, 0.8, R() * 1.6)); add(o, 0.08, 4 + Math.random() * 2, 14); }
  }
  repair(i: number) { const v = this.views[i]; v.lost = 0; v.dents.reset(); }
  clear() { for (const d of this.debris) d.o.removeFromParent(); this.debris.length = 0; }
}
