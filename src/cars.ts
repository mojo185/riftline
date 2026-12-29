import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { A, toW, yawToW, type World } from './world';
import type { Car, ClassId } from './sim';
import type { Timeline } from './track';

type Wheel = { x: number; y: number; z: number; node: string; r: number; front: boolean };
const four = (x: number, zf: number, zr: number, y: number, nf: string, nr: string, xr = x, yr = y): Wheel[] => [1, -1].flatMap((s) => [
  { x: s * x, y, z: zf, node: nf, r: y, front: true }, { x: s * xr, y: yr, z: zr, node: nr, r: yr, front: false }]);
const WHEELS: Record<ClassId, Wheel[]> = {
  rally: four(0.88, 1.34, -1.34, 0.42, 'w_rally', 'w_rally'),
  buggy: four(0.96, 1.36, -1.3, 0.45, 'w_buggy_f', 'w_buggy_r', 0.98, 0.5),
  truck: four(1.02, 1.72, -1.55, 0.62, 'w_truck', 'w_truck'),
};
/** Zones waar de tijdlijnen elkaar raken: tegenstanders uit de andere tijdlijn zijn er zichtbaar als schim. */
const BREACH = [[1640, 1820], [2870, 2990], [4150, 4300]];

export class CarView {
  root = new THREE.Group(); body = new THREE.Group();
  wheels: { o: THREE.Object3D; spin: THREE.Object3D; w: Wheel }[] = [];
  spin = 0; prev = new Float64Array(6); cur = new Float64Array(6); bob = 0; bobV = 0; lean = 0; dive = 0; lastV = 0;
  tail!: THREE.MeshStandardMaterial; mats: THREE.MeshStandardMaterial[] = []; ghosted = false;
  dirt = { value: 0 };
}

export class Fleet {
  group = new THREE.Group(); views: CarView[] = [];
  private nodes = new Map<string, THREE.Object3D>();
  private ghostMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.9, 1.25), transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false });
  async load() {
    const g = await new GLTFLoader().loadAsync(A + 'vehicles.glb'); g.scene.updateMatrixWorld(true);
    for (const o of g.scene.children) { o.position.set(0, 0, 0); this.nodes.set(o.name, o); }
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
    v.body.add(copy(cls)); v.root.add(v.body);
    for (const w of WHEELS[cls]) { const o = new THREE.Group(), spin = new THREE.Group(), m = copy(w.node); if (w.x < 0) m.rotation.y += Math.PI; spin.add(m); o.add(spin); o.position.set(w.x, w.y, w.z); v.root.add(o); v.wheels.push({ o, spin, w }); }
    v.root.rotation.order = 'YXZ'; return v;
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

  build(cars: Car[], shadow: boolean) {
    for (const v of this.views) { v.root.removeFromParent(); v.mats.forEach((m) => m.dispose()); }
    this.views = cars.map((c) => { const v = this.make(c.spec.id, c.color, shadow); this.group.add(v.root); this.snap(c, v); return v; });
  }
  private snap(c: Car, v: CarView) { this.read(c, v.cur); v.prev.set(v.cur); }
  private read(c: Car, a: Float64Array) { a[0] = c.x; a[1] = c.y; a[2] = c.z; a[3] = c.yaw; a[4] = c.pitch; a[5] = c.roll; }
  /** Na elke simulatiestap. */
  store(cars: Car[]) { cars.forEach((c, i) => { const v = this.views[i]; v.prev.set(v.cur); this.read(c, v.cur); if (Math.hypot(v.cur[0] - v.prev[0], v.cur[1] - v.prev[1]) > 5) v.prev.set(v.cur); }); }

  update(cars: Car[], a: number, dt: number, tl: Timeline, focus: Car, world: World) {
    cars.forEach((c, i) => {
      const v = this.views[i], p = v.prev, q = v.cur, l = (k: number) => p[k] + (q[k] - p[k]) * a;
      toW(l(0), l(1), l(2), v.root.position); v.root.rotation.set(-l(4), yawToW(l(3)), l(5));
      const same = c.timeline === tl, br = !same && BREACH.some(([s, e]) => c.station > s && c.station < e && focus.station > s - 60 && focus.station < e + 60);
      v.root.visible = same || br;
      if (!v.root.visible) return;
      if (br !== v.ghosted) { v.ghosted = br; v.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = br ? this.ghostMat : m.userData.mat; m.castShadow = !br; } }); }
      if (c.ghost > 0 && Math.floor(world.uni.uTime.value * 9) % 2) v.root.visible = false;
      const f = Math.cos(c.yaw) * c.vx + Math.sin(c.yaw) * c.vy, acc = (f - v.lastV) / Math.max(dt, 0.004); v.lastV = f;
      // Vering: klap bij landen, wat gewiebel op ruw terrein, rollen en duiken.
      const rough = c.grounded ? Math.min(1, Math.abs(f) / 22) * c.edge.rough[c.timeline] * 0.011 : 0;
      const target = c.grounded ? -c.landing * 0.24 : 0.1; v.bobV += ((target - v.bob) * 190 - v.bobV * 15) * Math.min(dt, 0.02); v.bobV += (Math.random() - 0.5) * rough * 26 * Math.min(1, dt * 60); v.bob += v.bobV * Math.min(dt, 0.02);
      v.lean += (THREE.MathUtils.clamp(c.yawRate * f * 0.0052, -0.09, 0.09) - v.lean) * Math.min(1, dt * 6); v.dive += (THREE.MathUtils.clamp(-acc * 0.0035, -0.045, 0.06) - v.dive) * Math.min(1, dt * 6);
      v.body.position.y = v.bob; v.body.rotation.set(v.dive, 0, -v.lean);
      v.spin += (f * dt) / v.wheels[0].w.r;
      for (const w of v.wheels) { w.spin.rotation.x = v.spin; if (w.w.front) w.o.rotation.y = -c.steerPos * 0.42; w.o.position.y = w.w.y + (c.grounded ? (Math.random() - 0.5) * rough * 0.6 : -0.12); }
      v.tail.emissiveIntensity = c.input.brake > 0 || c.input.hand ? 5 : 0.9;
      const wet = c.z < 1494.5 && c.timeline === 0; v.dirt.value = THREE.MathUtils.clamp(v.dirt.value + (wet ? -0.25 : (Math.abs(f) / 45) * 0.009) * dt, 0.05, 0.85);
    });
  }
}
