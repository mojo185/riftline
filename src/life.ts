import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Timeline } from './track';

/** Alles wat uit zichzelf beweegt: publiek, helikopter en drones, luchtverkeer, vogels en ballonnen. Alleen beeld, dus elk toestel rekent het zelf uit. */
export interface Fan { x: number; y: number; z: number; yaw: number; t: Timeline }
interface Lane { im: THREE.InstancedMesh; pts: THREE.Vector3[]; at: Float32Array; speed: number; t: Timeline; off: Float32Array }
let seed = 21; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const UP = new THREE.Vector3(0, 1, 0);

export class Life {
  private uCars = { value: Array.from({ length: 8 }, () => new THREE.Vector3(0, -999, 0)) }; private lanes: Lane[] = []; private flocks: { im: THREE.InstancedMesh; c: THREE.Vector3; r: number; t: Timeline }[] = [];
  private balloons: { g: THREE.Group; p: THREE.Vector3; k: number }[] = []; private air: { g: THREE.Group; rotor: THREE.Object3D[] }[] = []; private crowd: { x: number; z: number; t: Timeline; n: number }[] = []; private clusters: { im: THREE.InstancedMesh; c: THREE.Vector3 }[] = [];
  /** Hoe dicht de speler bij het publiek rijdt, 0 tot 1. Stuurt het gejuich. */ cheer = 0;
  private fly = false;
  private hv = new THREE.Vector3(); private hx = new THREE.Vector3(); private set_ = false;
  /** Voor de spiegeling: op een telefoon blijven deze weg. */ get meshes(): THREE.Object3D[] { return [...this.clusters.map((c) => c.im), ...this.lanes.map((l) => l.im)]; }
  constructor(private sides: [THREE.Group, THREE.Group], private uni: { uTime: { value: number } }, private mobile: boolean) { seed = 21; }

  /** Publiek dat springt, zwaait en opzij stuift voor een wagen. */
  people(list: Fan[], pal: [number[], number[]]) {
    const geo = person(this.mobile), by = new Map<string, Fan[]>(); for (const f of list) { const k = `${f.t}|${Math.floor(f.x / 70)}|${Math.floor(f.z / 70)}`; const l = by.get(k); if (l) l.push(f); else by.set(k, [f]); }
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true }); mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uni, { uCars: this.uCars });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aP; uniform float uTime; uniform vec3 uCars[8];')
        .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb = aP<.5||(aP>2.5&&aP<4.5) ? instanceColor.rgb : color.rgb;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 ip = instanceMatrix[3].xyz; float ph = fract(sin(dot(ip.xz,vec2(12.98,78.23)))*4375.5)*6.283, mood = fract(ph*7.3);
        vec3 dodge = vec3(0.); float near = 0.; for(int k=0;k<8;k++){ vec3 d = ip-uCars[k]; float l = length(d); near = max(near, smoothstep(75.,18.,l)); dodge += normalize(d*vec3(1.,0.,1.)+vec3(.001))*smoothstep(6.,1.5,l)*4.; }
        float ex = .25+.75*near, T = uTime*(5.+mood*3.)+ph;
        if(aP>2.5){ float s = aP<3.5||(aP>4.5&&aP<5.5) ? 1. : -1.; float up = mood<.35+.55*near ? 2.5+.35*sin(T) : .15+.1*sin(T*.3); vec2 q = transformed.xy-vec2(s*.21,1.34); float c=cos(up*s), n=sin(up*s); transformed.xy = vec2(q.x*c-q.y*n, q.x*n+q.y*c)+vec2(s*.21,1.34); }
        transformed.y += abs(sin(T*.8))*.26*ex*step(.4,mood); transformed.x += sin(T*.35)*.05;
        transformed += transpose(mat3(instanceMatrix))*(dodge+vec3(0.,length(dodge)*.12,0.));`);
    };
    const M = new THREE.Matrix4(), c = new THREE.Color(); for (const l of by.values()) { const t = l[0].t, im = new THREE.InstancedMesh(geo, mat, l.length); l.forEach((f, i) => { const s = 0.93 + rnd() * 0.17; im.setMatrixAt(i, M.makeRotationY(f.yaw).scale(new THREE.Vector3(s, s, s)).setPosition(f.x, f.y, f.z)); im.setColorAt(i, c.set(pal[t][(rnd() * pal[t].length) | 0]).multiplyScalar(0.75 + rnd() * 0.4)); });
      im.computeBoundingSphere(); im.boundingSphere!.radius += 6; im.castShadow = !this.mobile; this.sides[t].add(im); const b = im.boundingSphere!.center.clone(); this.clusters.push({ im, c: b }); this.crowd.push({ x: b.x, z: b.z, t, n: l.length }); }
  }

  /** Verkeer langs een lijn door de lucht. */
  traffic(t: Timeline, pts: THREE.Vector3[], n: number, speed: number, cols: THREE.Color[], size = 1, spread = 3, geo = pod(), mat: THREE.Material = new THREE.MeshBasicMaterial({ vertexColors: true })) {
    const curve = new THREE.CatmullRomCurve3(pts), P = curve.getSpacedPoints(Math.max(60, pts.length * 8)), im = new THREE.InstancedMesh(geo, mat, n), at = new Float32Array(n), off = new Float32Array(n * 2); im.frustumCulled = false; im.scale.setScalar(1);
    for (let i = 0; i < n; i++) { at[i] = (i + rnd() * 0.7) / n; off[i * 2] = (rnd() - 0.5) * spread; off[i * 2 + 1] = (rnd() - 0.5) * spread * 0.5; im.setColorAt(i, cols[i % cols.length]); } im.userData.size = size; this.sides[t].add(im); this.lanes.push({ im, pts: P, at, speed: speed / curve.getLength(), t, off });
  }

  birds(t: Timeline, x: number, y: number, z: number, r: number, n: number, color: number) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.22, -0.62, 0, -0.06, 0, 0, -0.16, 0, 0, 0.22, 0, 0, -0.16, 0.62, 0, -0.06], 3));
    const m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }); m.onBeforeCompile = (s) => { Object.assign(s.uniforms, this.uni); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y += abs(position.x)*sin(uTime*9.+instanceMatrix[3].x*.7)*.7;'); };
    const im = new THREE.InstancedMesh(g, m, n); im.frustumCulled = false; this.sides[t].add(im); this.flocks.push({ im, c: new THREE.Vector3(x, y, z), r, t });
  }

  balloon(x: number, y: number, z: number, a: number, b: number) {
    const g = new THREE.Group(), prof: THREE.Vector2[] = []; for (let k = 0; k <= 16; k++) { const u = k / 16, r = u < 0.32 ? 1.1 + (u / 0.32) ** 0.8 * 5.6 : 6.7 * Math.sqrt(Math.max(0, 1 - ((u - 0.42) / 0.58) ** 2)); prof.push(new THREE.Vector2(r, u * 17)); }
    const q = new THREE.LatheGeometry(prof, 24), c = new Float32Array(q.attributes.position.count * 3), A = new THREE.Color(a), B = new THREE.Color(b); for (let i = 0; i < c.length / 3; i++) { const s = Math.floor(i / 17), v = (Math.floor(s / 3) % 2 ? A : B); c[i * 3] = v.r; c[i * 3 + 1] = v.g; c[i * 3 + 2] = v.b; } q.setAttribute('color', new THREE.BufferAttribute(c, 3));
    g.add(new THREE.Mesh(q, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }))); const w = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 1.6).translate(0, -3, 0), new THREE.MeshLambertMaterial({ color: 0x6b4526 })); g.add(w); for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3.2, 4).translate(i * 0.85, -1, j * 0.85), w.material)); this.sides[0].add(g); this.balloons.push({ g, p: new THREE.Vector3(x, y, z), k: rnd() * 6 });
  }

  /** Camerahelikopter in het heden, zoeklichtdrones in de toekomst. Ze volgen de race. */
  chase(red: number, past?: { g: THREE.Group; prop: THREE.Object3D }) {
    const S = (c: number) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.35, metalness: 0.4 }), h = new THREE.Group(), body = new THREE.Mesh(new THREE.SphereGeometry(1.25, 14, 10).scale(1, 1, 1.75), S(red)), gl = new THREE.Mesh(new THREE.SphereGeometry(1.12, 12, 8).scale(1, 0.85, 1.2).translate(0, 0.18, 1), S(0x11181d)), tail = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.42, 5.4, 8).rotateX(Math.PI / 2).translate(0, 0.35, -4.2), S(red)), fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.7, 0.9).translate(0, 1, -6.7), S(0xe8e4da)), mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 0.8, 6).translate(0, 1.5, 0), S(0x333333)), blade = new THREE.Mesh(mergeGeometries([new THREE.BoxGeometry(11, 0.05, 0.32), new THREE.BoxGeometry(0.32, 0.05, 11)]), S(0x22262a)), tr = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.7, 0.16), S(0x22262a)); blade.position.y = 1.95; tr.position.set(0.2, 1.1, -6.8);
    for (const s of [-1, 1]) { const k = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.8, 6).rotateX(Math.PI / 2).translate(s * 1.05, -1.65, 0.2), S(0x333333)); h.add(k); } h.add(body, gl, tail, fin, mast, blade, tr); this.sides[0].add(h);
    if (past) { this.sides[1].add(past.g); this.air = [{ g: h, rotor: [blade, tr] }, { g: past.g, rotor: [past.prop] }]; this.fly = true; return; }
    const d = new THREE.Group(), cy = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 1.7, 2.3) }); for (const [x, y, z] of [[0, 0, 0], [16, 6, -10], [-15, 4, 8]]) { const q = new THREE.Group(); q.position.set(x, y, z); q.add(new THREE.Mesh(new THREE.SphereGeometry(0.75, 12, 8).scale(1.3, 0.6, 1.3), S(0x1b222b)), new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.1, 6, 24).rotateX(Math.PI / 2), cy)); const cone = new THREE.Mesh(new THREE.ConeGeometry(6, 26, 20, 1, true).translate(0, -13.4, 0), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, vertexShader: 'varying float vH; void main(){ vH=uv.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying float vH; void main(){ gl_FragColor=vec4(vec3(.35,.75,1.)*vH*vH*.17,1.); }' })); cone.rotation.z = x * 0.012; q.add(cone); d.add(q); } this.sides[1].add(d);
    this.air = [{ g: h, rotor: [blade, tr] }, { g: d, rotor: [] }];
  }

  private M = new THREE.Matrix4(); private q = new THREE.Quaternion(); private s = new THREE.Vector3(); private p = new THREE.Vector3(); private F = new THREE.Vector3(0, 0, 1); private d = new THREE.Vector3();
  update(cam: THREE.Vector3, t: Timeline, dt: number, cars: THREE.Object3D[]) {
    const T = this.uni.uTime.value; for (let k = 0; k < 8; k++) { const c = cars[k]; if (c?.visible) this.uCars.value[k].copy(c.position); else this.uCars.value[k].set(0, -999, 0); }
    let ch = 0; for (const c of this.crowd) if (c.t === t) ch = Math.max(ch, (1 - Math.hypot(c.x - cam.x, c.z - cam.z) / 75) * Math.min(1, c.n / 14)); this.cheer += (Math.max(0, ch) - this.cheer) * Math.min(1, dt * 3);
    const far = this.mobile ? 130 : 330; for (const c of this.clusters) c.im.visible = c.c.distanceTo(cam) < far;
    for (const l of this.lanes) { if (l.t !== t) continue; const N = l.pts.length - 1, z = l.im.userData.size as number; for (let i = 0; i < l.at.length; i++) { l.at[i] = (l.at[i] + l.speed * dt) % 1; const u = l.at[i] * N, a = Math.floor(u), f = u - a; this.p.copy(l.pts[a]).lerp(l.pts[Math.min(N, a + 1)], f); this.d.copy(l.pts[Math.min(N, a + 1)]).sub(l.pts[a]).normalize(); this.p.x += this.d.z * l.off[i * 2]; this.p.z -= this.d.x * l.off[i * 2]; this.p.y += l.off[i * 2 + 1]; const k = z * Math.min(1, u / 2, (N - u) / 2); l.im.setMatrixAt(i, this.M.compose(this.p, this.q.setFromUnitVectors(this.F, this.d), this.s.setScalar(Math.max(0.001, k)))); } l.im.instanceMatrix.needsUpdate = true; }
    for (const f of this.flocks) { if (f.t !== t) continue; for (let i = 0; i < f.im.count; i++) { const a = T * (0.16 + (i % 5) * 0.012) + i * 0.41, r = f.r * (0.55 + ((i * 37) % 23) / 40); this.p.set(f.c.x + Math.cos(a) * r, f.c.y + Math.sin(a * 2.3 + i) * 5 + ((i * 13) % 11), f.c.z + Math.sin(a) * r); f.im.setMatrixAt(i, this.M.compose(this.p, this.q.setFromAxisAngle(UP, -a), this.s.setScalar(1.5))); } f.im.instanceMatrix.needsUpdate = true; }
    for (const b of this.balloons) b.g.position.set(b.p.x + Math.sin(T * 0.03 + b.k) * 40, b.p.y + Math.sin(T * 0.11 + b.k) * 7, b.p.z + Math.cos(T * 0.025 + b.k) * 30);
    const A = this.air[t], me = cars.reduce<THREE.Object3D | null>((a, c) => (c.visible && (!a || c.position.distanceToSquared(cam) < a.position.distanceToSquared(cam)) ? c : a), null); if (A && me) { // vooruit en opzij, zodat hij in beeld hangt
      this.d.copy(me.position).sub(cam).setY(0).normalize(); this.p.copy(me.position).addScaledVector(this.d, 62); this.p.x += this.d.z * (22 + Math.sin(T * 0.3) * 12); this.p.z -= this.d.x * (22 + Math.sin(T * 0.3) * 12); this.p.y += (t ? 20 : 19) + Math.sin(T * 0.7) * 2;
      if (!this.set_ || this.hx.distanceTo(this.p) > 260) { this.hx.copy(this.p); this.set_ = true; } this.hv.copy(this.p).sub(this.hx); this.hx.addScaledVector(this.hv, 1 - Math.exp(-dt * 1.3)); A.g.position.copy(this.hx); const y = Math.atan2(me.position.x - this.hx.x, me.position.z - this.hx.z); if (t && this.fly) A.g.rotation.set(0, Math.atan2(this.d.x, this.d.z), Math.sin(T * 0.7) * 0.18, 'YXZ'); else A.g.rotation.set(0.12, t ? T * 0.2 : y + 0.9, 0, 'YXZ'); for (const r of A.rotor) t ? (r.rotation.z += dt * 37) : r === A.rotor[0] ? (r.rotation.y += dt * 31) : (r.rotation.x += dt * 40);
    }
  }
}

function pod() { const paint = (g: THREE.BufferGeometry, k: number[]) => { const q = g.toNonIndexed(), n = q.attributes.position.count; q.deleteAttribute('uv'); q.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => k[i % 3]), 3)); return q; }; return mergeGeometries([paint(new THREE.BoxGeometry(1.5, 0.7, 3.6), [0.05, 0.06, 0.08]), paint(new THREE.BoxGeometry(1.3, 0.16, 0.2).translate(0, 0, 1.82), [1, 1, 1]), paint(new THREE.BoxGeometry(0.9, 0.5, 1.7).translate(0, 0.5, -0.2), [0.03, 0.04, 0.06]), ...[-1, 1].map((s) => paint(new THREE.BoxGeometry(0.07, 0.09, 3.2).translate(s * 0.77, -0.2, 0), [0.7, 0.7, 0.7])), paint(new THREE.BoxGeometry(1.2, 0.2, 0.2).translate(0, 0.05, -1.82), [1.4, 0.12, 0.1])]); }
/** aP: 0 jas, 1 broek, 2 huid en haar, 3 en 4 mouwen, 5 en 6 handen. */
function person(low: boolean) {
  const q = (n: number, m: number) => (low ? m : n);
  const G: [THREE.BufferGeometry, number, number][] = [[new THREE.CylinderGeometry(0.185, 0.15, 0.6, q(7, 4), 1, true).scale(1, 1, 0.68).translate(0, 1.1, 0), 0, 0xffffff], [new THREE.SphereGeometry(0.185, q(7, 4), q(4, 1), 0, 6.29, 0, 1.57).scale(1, 0.45, 0.68).translate(0, 1.4, 0), 0, 0xffffff], [new THREE.CylinderGeometry(0.085, 0.065, 0.82, q(5, 3), 1, true).translate(-0.09, 0.41, 0), 1, 0x262a35], [new THREE.CylinderGeometry(0.085, 0.065, 0.82, q(5, 3), 1, true).translate(0.09, 0.41, 0), 1, 0x262a35], [new THREE.SphereGeometry(0.115, q(8, 5), q(6, 4)).scale(0.9, 1.12, 1).translate(0, 1.6, 0), 2, 0xb98566], [new THREE.SphereGeometry(0.125, q(8, 5), q(4, 2), 0, 6.29, 0, 1.5).translate(0, 1.63, -0.015), 2, 0x2a1d16],
    ...[1, -1].flatMap((s) => [[new THREE.CylinderGeometry(0.055, 0.045, 0.5, q(5, 3), 1, true).translate(s * 0.23, 1.12, 0), s > 0 ? 3 : 4, 0xffffff], [new THREE.SphereGeometry(0.05, q(5, 3), q(4, 2)).translate(s * 0.23, 0.84, 0), s > 0 ? 5 : 6, 0xb98566]] as [THREE.BufferGeometry, number, number][])], c = new THREE.Color();
  return mergeGeometries(G.map(([g, p, h]) => { const n = g.attributes.position.count; c.set(h); g.deleteAttribute('uv'); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => [c.r, c.g, c.b][i % 3]), 3)); g.setAttribute('aP', new THREE.BufferAttribute(new Float32Array(n).fill(p), 1)); return g; }));
}
