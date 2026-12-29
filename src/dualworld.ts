import * as THREE from 'three';
import { EDGES, main, wAt, type Timeline } from './track';
import { fbm, height, river, roadDist, sstep, vnoise } from './terrain';
import { Kit } from './kit';
import { World, type Quality } from './world';
import type { Car } from './sim';

const CY = new THREE.Color(0.25, 1.7, 2.3), VI = new THREE.Color(1.5, 0.45, 2.6), AM = new THREE.Color(2.4, 1.0, 0.25);
const PEAKS = [[170, 1200], [1680, 520]];
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const far = (x: number, y: number) => Math.min(roadDist(x, y, 0), roadDist(x, y, 1));

/** Dual Peaks: groen bergland in het heden, bevroren energiegebied in de poolnacht in de toekomst. */
export class DualWorld extends World {
  private snowU = { uCam: { value: new THREE.Vector3() }, uH: { value: 800 } }; private snow!: THREE.Points;
  constructor(q: Quality) { super(q); }

  async load(renderer: THREE.WebGLRenderer, onStep: (f: number) => void) {
    await super.load(renderer, onStep);
    const night = polarSky(this.look[1].sun, this.q.mobile ? 1024 : 2048), pm = new THREE.PMREMGenerator(renderer);
    this.sky[1].dispose(); this.env[1].dispose(); this.sky[1] = night; this.env[1] = pm.fromEquirectangular(night).texture; pm.dispose();
    this.deadTrees(); this.lines(); this.build(); this.snowfall();
  }

  /** De helft van het bos is dood hout, de rest zit onder de sneeuw. Zelfde stammen op dezelfde plek. */
  private deadTrees() {
    const src = this.treeMats[0] as THREE.MeshLambertMaterial, img = src.map!.image as HTMLImageElement, W = 1024, H = 512, w = W / 4;
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true })!; x.drawImage(img, 0, 0, W, H);
    const d = x.getImageData(0, 0, W, H), p = d.data;
    for (let i = 0; i < p.length; i += 4) { const l = (p[i] * 0.3 + p[i + 1] * 0.59 + p[i + 2] * 0.11) / 255, k = sstep(0.10, 0.32, l + ((i / 4) % 7) * 0.006); p[i] = 26 + 178 * k; p[i + 1] = 38 + 180 * k; p[i + 2] = 50 + 190 * k; }
    x.putImageData(d, 0, 0); seed = 91; x.lineCap = 'round';
    for (const col of [0, 2]) {
      x.clearRect(col * w, 0, w, H); x.save(); x.beginPath(); x.rect(col * w, 0, w, H); x.clip();
      const twig = (px: number, py: number, a: number, len: number, th: number, n: number) => {
        const qx = px + Math.cos(a) * len, qy = py + Math.sin(a) * len; x.strokeStyle = '#23262c'; x.lineWidth = th; x.beginPath(); x.moveTo(px, py); x.lineTo(qx, qy); x.stroke();
        x.strokeStyle = '#c4d2e6'; x.lineWidth = Math.max(1, th * 0.4); x.beginPath(); x.moveTo(px, py - th * 0.34); x.lineTo(qx, qy - th * 0.34); x.stroke();
        if (n > 0) for (let k = 0; k < 2; k++) twig(px + (qx - px) * (0.45 + k * 0.5), py + (qy - py) * (0.45 + k * 0.5), a + (rnd() - 0.5) * 1.5, len * (0.5 + rnd() * 0.25), Math.max(2, th * 0.6), n - 1);
      };
      const cx = (col + 0.5) * w; let px = cx, py = H; const N = 13; for (let k = 0; k < N; k++) { const qx = cx + (rnd() - 0.5) * 10, qy = H - ((k + 1) / N) * H * 0.96, th = 14 * (1 - k / N) + 3; x.strokeStyle = '#26292f'; x.lineWidth = th; x.beginPath(); x.moveTo(px, py); x.lineTo(qx, qy); x.stroke(); x.strokeStyle = '#8d9cb2'; x.lineWidth = th * 0.25; x.beginPath(); x.moveTo(px - th * 0.3, py); x.lineTo(qx - th * 0.3, qy); x.stroke(); if (k > 2) for (const s of [-1, 1]) if (rnd() < 0.85) twig(qx, qy, s > 0 ? -0.35 - rnd() * 0.5 : Math.PI + 0.35 + rnd() * 0.5, (1.1 - k / N) * w * 0.36, Math.max(3, th * 0.5), 2); px = qx; py = qy; }
      x.restore();
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; const m = src.clone(); m.onBeforeCompile = (s, r) => { src.onBeforeCompile(s, r); }; m.customProgramCacheKey = () => 'dood'; m.map = t; m.alphaTest = 0.3; m.color.set(0xffffff); m.emissive.set(0x05070b); this.treeMats[1] = m;
  }

  /** Lichtlijnen in de rand van het wegdek: blauw voor de hoofdroute, paars voor zijroutes. */
  private lines() {
    const lit = new Kit(new THREE.MeshBasicMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), false);
    for (const e of EDGES) for (const s of [-1, 1]) {
      const at = (i: number, o: number) => { const q = s * (wAt(e, i, 1) / 2 + o), x = e.x[i] - e.ty[i] * q, y = e.y[i] + e.tx[i] * q; return [x - 900, height(x, y, 1) + 0.07 - 1490, 650 - y]; };
      const st = 2, col = e === main ? CY : VI; for (let i = 0; i + st < e.n; i += st) {
        if (e === main ? Math.floor(i / 60) % 7 === 6 : i % 10 > 5) continue; // hier en daar uitgevallen, zijroutes gestippeld
        const q = s * wAt(e, i, 1) / 2, x = e.x[i] - e.ty[i] * q, y = e.y[i] + e.tx[i] * q; if (roadDist(x, y, 1) < -0.8 || roadDist(e.x[i], e.y[i], 1) > 0) continue;
        const a = at(i, -0.35), b = at(i, -0.1), c = at(i + st, -0.1), d = at(i + st, -0.35); if (Math.abs(a[1] - d[1]) > 1.6) continue; if (s > 0) lit.quad(a, d, c, b, col); else lit.quad(a, b, c, d, col);
      }
    }
    lit.build(this.sides[1]);
  }

  private build() {
    const sm = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.45 }), std = new Kit(sm(), !this.q.mobile), lit = new Kit(new THREE.MeshBasicMaterial({ vertexColors: true }), false), win = new Kit(windows(), false, true), old = new Kit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), !this.q.mobile);
    const Z = (x: number, y: number, t: Timeline = 1) => height(x, y, t) - 1490;
    // Poorten over de weg
    for (let st = 170; st < main.to - 120; st += 290) {
      if (st > 3440 && st < 3900) continue; const i = Math.round((st / main.to) * (main.n - 1)), hw = wAt(main, i, 1) / 2 + 1.7, yaw = Math.atan2(main.ty[i], main.tx[i]), z = Z(main.x[i], main.y[i]);
      const P = (o: number, h: number) => [main.x[i] - main.ty[i] * o - 900, z + h, 650 - main.y[i] - main.tx[i] * o], pts = [[-hw, -2], [-hw - 0.9, 4.6], [-hw + 2, 8], [hw - 2, 8], [hw + 0.9, 4.6], [hw, -2]];
      for (let k = 0; k < 5; k++) { std.beam(P(pts[k][0], pts[k][1]), P(pts[k + 1][0], pts[k + 1][1]), 0.8, 0x2a323d, 0.55); for (const f of [-0.45, 0.45]) { const a = P(pts[k][0] * 0.965, pts[k][1] - 0.25), b = P(pts[k + 1][0] * 0.965, pts[k + 1][1] - 0.25), dx = Math.cos(yaw) * f, dz = -Math.sin(yaw) * f; lit.beam([a[0] + dx, a[1], a[2] + dz], [b[0] + dx, b[1], b[2] + dz], 0.12, CY); } }
    }
    // Energielijn van top naar top
    seed = 33; const top: number[][] = []; const [A, B] = PEAKS;
    for (let k = 1; k < 11; k++) { let x = A[0] + ((B[0] - A[0]) * k) / 11, y = A[1] + ((B[1] - A[1]) * k) / 11; for (let n = 0; n < 200 && (far(x, y) < 9 || river(x, y)[0] < 22); n++) { x += (rnd() - 0.5) * 26; y += (rnd() - 0.5) * 26; }
      const z = Z(x, y), h = 46, X = x - 900, Q = 650 - y; for (const s of [-1, 1]) { std.beam([X + s * 5, z - 3, Q], [X + s * 1.1, z + h, Q], 1.5, 0x27303b, 1.1); lit.beam([X + s * 4.1, z + 3, Q + 0.8], [X + s * 1.4, z + h - 4, Q + 0.8], 0.16, CY); } std.box(X, z + h, Q, 3, 26, 1.1, 0.4, 0x27303b); lit.box(X, z + h + 1.6, Q, 0.7, 0.7, 1.6, 0, AM); top.push([X, z + h, Q]); }
    const peak = PEAKS.map(([x, y]) => [x - 900, Z(x, y), 650 - y]);
    const cable = (a: number[], b: number[]) => { for (const s of [-10, 10]) for (let k = 0; k < 10; k++) { const p = (u: number) => [a[0] + (b[0] - a[0]) * u + s * 0.4, a[1] + (b[1] - a[1]) * u - Math.sin(Math.PI * u) * 11, a[2] + (b[2] - a[2]) * u + s]; lit.beam(p(k / 10), p((k + 1) / 10), 0.22, k % 5 === 2 ? VI : CY); } };
    for (let k = 1; k < top.length; k++) cable(top[k - 1], top[k]);
    cable([peak[0][0], peak[0][1] + 60, peak[0][2]], top[0]); cable(top[top.length - 1], [peak[1][0], peak[1][1] + 60, peak[1][2]]);
    // Torens met ringen en lichtbundel op beide toppen
    const beamM = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: this.uni, vertexShader: 'varying float vH; varying vec3 vN; varying vec3 vV; void main(){ vH=uv.y; vN=normalize(normalMatrix*normal); vec4 m=modelViewMatrix*vec4(position,1.); vV=normalize(-m.xyz); gl_Position=projectionMatrix*m; }', fragmentShader: 'varying float vH; varying vec3 vN; varying vec3 vV; uniform float uTime; void main(){ float f=pow(abs(dot(vN,vV)),2.5); gl_FragColor=vec4(vec3(.12,.75,1.)*f*(1.-vH)*(.55+.12*sin(vH*90.-uTime*5.)),1.); }' });
    for (const p of peak) {
      for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + 0.4, c = Math.cos(a), s = Math.sin(a); std.beam([p[0] + c * 17, p[1] - 12, p[2] + s * 17], [p[0] + c * 3, p[1] + 118, p[2] + s * 3], 4.4, 0x242c36, 3); lit.beam([p[0] + c * 18.6, p[1] + 2, p[2] + s * 18.6], [p[0] + c * 5, p[1] + 112, p[2] + s * 5], 0.7, CY); }
      std.box(p[0], p[1] + 118, p[2], 14, 14, 8, 0.4, 0x2b3440);
      for (const [h, r] of [[52, 30], [84, 21]]) { const g = new THREE.Group(); g.position.set(p[0], p[1] + h, p[2]); g.rotation.set(0.14, 0, 0.1); g.add(new THREE.Mesh(new THREE.TorusGeometry(r, 1.9, 8, 48).rotateX(Math.PI / 2), this.steel), new THREE.Mesh(new THREE.TorusGeometry(r - 1.9, 0.5, 6, 48).rotateX(Math.PI / 2), this.cyan)); this.sides[1].add(g); }
      const b = new THREE.Mesh(new THREE.CylinderGeometry(7, 4, 1500, 20, 1, true), beamM); b.position.set(p[0], p[1] + 860, p[2]); this.sides[1].add(b);
    }
    // Woonblokken op hoge sokkels in de toekomst; houten berghutten op dezelfde hellingen in het heden
    seed = 515; const put: number[][] = [];
    for (let n = 0; n < 9000 && put.length < (this.q.mobile ? 34 : 52); n++) {
      const x = 60 + rnd() * 1660, y = 60 + rnd() * 1180, d = far(x, y); if (d < 26 || d > 78 || river(x, y)[0] < 40 || Math.hypot((x - 900) / 250, (y - 1205) / 125) < 1 || put.some((p) => Math.hypot(p[0] - x, p[1] - y) < 46)) continue; if (vnoise(x / 170 + 9, y / 170) < -0.05) continue; put.push([x, y]);
      const yaw = rnd() * 3.14, w = 13 + rnd() * 9, L = 18 + rnd() * 18, h = 12 + rnd() * rnd() * 62, z = Math.min(Z(x, y), Z(x + 8, y), Z(x - 8, y), Z(x, y + 8), Z(x, y - 8)), X = x - 900, Q = 650 - y, c = Math.cos(yaw), s = Math.sin(yaw), base = Z(x, y) + 7;
      std.box(X, (z - 6 + base) / 2, Q, L * 0.8, w * 0.8, base - z + 6, yaw, 0x59626d);
      const cr = [[L / 2, w / 2], [L / 2, -w / 2], [-L / 2, -w / 2], [-L / 2, w / 2]].map(([a, b]) => [X + c * a - s * b, Q - s * a - c * b]); const u0 = Math.floor(rnd() * 8) / 8;
      for (let k = 0; k < 4; k++) { const a = cr[k], b = cr[(k + 1) % 4], lw = k % 2 ? L : w; win.quad([b[0], base, b[1]], [a[0], base, a[1]], [a[0], base + h, a[1]], [b[0], base + h, b[1]], 0xffffff, [u0, 0, u0 + lw / 48, 0, u0 + lw / 48, h / 48, u0, h / 48], true); }
      std.box(X, base + h + 0.4, Q, L + 1, w + 1, 0.9, yaw, 0xb9c8dc); lit.box(X, base - 0.2, Q, L + 0.5, w + 0.5, 0.35, yaw, rnd() < 0.7 ? CY : AM); if (h > 40) { std.box(X, base + h + 8, Q, 0.5, 0.5, 16, yaw, 0x2b3440); lit.box(X, base + h + 16, Q, 0.8, 0.8, 0.8, yaw, AM); }
      if (d < 50) { // hut
        const zz = Z(x, y, 0), wood = [0x6b4a2c, 0x7d5a36, 0x8a2f22, 0x59432e][put.length % 4], P = (a: number, b: number, e: number) => [X + c * a - s * b, zz + e, Q - s * a - c * b]; old.box(X, zz + 0.6, Q, 9, 6.4, 5.2, yaw, wood); old.box(X, zz - 1, Q, 9.3, 6.7, 2.4, yaw, 0x77736a);
        for (const f of [-1, 1]) { const q = [P(-5.2, f * 4.1, 2.6), P(5.2, f * 4.1, 2.6), P(5.2, 0, 5.9), P(-5.2, 0, 5.9)]; old.quad(q[0], q[1], q[2], q[3], 0x3f3a36, undefined, true); } for (const a of [-4.5, 4.5]) old.quad(P(a, -3.2, 3.1), P(a, 3.2, 3.1), P(a, 0, 5.7), P(a, 0, 5.7), wood, undefined, true);
        old.box(P(2.4, 1.5, 0)[0], zz + 5.6, P(2.4, 1.5, 0)[2], 0.9, 0.9, 2.4, yaw, 0x77736a); for (const a of [-2.4, 0, 2.4]) for (const f of [-1, 1]) { const q = P(a, f * 3.22, 1.7); old.box(q[0], q[1], q[2], 1.1, 0.12, 1.1, yaw, 0xe8d9a8); }
      }
    }
    // Vrolijke vlaggen langs start en haarspelden in het heden
    const fl = [0xd8432b, 0xf0b429, 0x2f7fc1, 0xf2ece0, 0x3c9a5f];
    for (const [a, b] of [[4110, main.to - 8], [14, 190], [1440, 1580], [2660, 2790], [4010, 4110]]) for (let st = a; st < b; st += 11) for (const s of [-1, 1]) { const i = Math.round((st / main.to) * (main.n - 1)), o = s * (Math.max(wAt(main, i, 0), wAt(main, i, 1)) / 2 + 3.4), x = main.x[i] - main.ty[i] * o, y = main.y[i] + main.tx[i] * o; if (far(x, y) < 2) continue; const z = Z(x, y, 0), X = x - 900, Q = 650 - y, yaw = Math.atan2(main.ty[i], main.tx[i]) + 0.25, f = fl[(st * 7 + (s > 0 ? 2 : 0)) % 5 | 0]; old.box(X, z + 2, Q, 0.07, 0.07, 5, 0, 0xd8d4c8); const c = Math.cos(yaw), q = Math.sin(yaw); old.quad([X, z + 1.7, Q], [X - c * 0.9, z + 1.9, Q + q * 0.9], [X - c * 0.75, z + 4.3, Q + q * 0.75], [X, z + 4.5, Q], f, undefined, true); }
    std.build(this.sides[1]); lit.build(this.sides[1]); win.build(this.sides[1]); old.build(this.sides[0]);
  }

  private snowfall() {
    const n = this.q.mobile ? 700 : 2200, p = new Float32Array(n * 3); for (let i = 0; i < p.length; i++) p[i] = Math.random(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { ...this.uni, ...this.snowU }, vertexShader: 'varying float vA; uniform float uTime,uH; uniform vec3 uCam; void main(){ vec3 B=vec3(46.,24.,46.); vec3 p=position*B+vec3(4.,-2.6-2.*fract(position.x*91.),2.)*uTime; p.x+=sin(uTime*1.3+position.z*40.)*.7; p=mod(p-uCam,B)-B*.5+uCam; vec4 q=viewMatrix*vec4(p,1.); vA=smoothstep(1.,4.,-q.z)*smoothstep(24.,14.,-q.z); gl_Position=projectionMatrix*q; gl_PointSize=min(9.,uH*.05/max(.5,-q.z)); }', fragmentShader: 'varying float vA; void main(){ float r=length(gl_PointCoord*2.-1.); gl_FragColor=vec4(.62,.72,.86,vA*.75*smoothstep(1.,.3,r)); }' });
    this.snow = new THREE.Points(g, m); this.snow.frustumCulled = false; this.snow.renderOrder = 6; this.sides[1].add(this.snow);
  }
  update(cam: THREE.Vector3, t: Timeline, dt: number) { super.update(cam, t, dt); this.snowU.uCam.value.copy(cam); this.snowU.uH.value = innerHeight * Math.min(devicePixelRatio, 1.75); }
  reflect(_r: THREE.WebGLRenderer, _s: THREE.Scene, _c: THREE.PerspectiveCamera, _me: Car) {}
}

function windows() {
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d')!, e = document.createElement('canvas'); e.width = e.height = 512; const y = e.getContext('2d')!; x.fillStyle = '#3a434e'; x.fillRect(0, 0, 512, 512); y.fillStyle = '#000'; y.fillRect(0, 0, 512, 512); seed = 77;
  for (let r = 0; r < 16; r++) for (let k = 0; k < 24; k++) { const px = k * 21.33 + 2, py = r * 32 + 8; x.fillStyle = '#0c1118'; x.fillRect(px, py, 18, 17); const q = rnd(); if (q < 0.34) { y.fillStyle = q < 0.2 ? `hsl(${36 + rnd() * 10} 85% ${45 + rnd() * 25}%)` : `hsl(195 70% ${45 + rnd() * 30}%)`; y.fillRect(px, py, 18, 17); } }
  const T = (q: HTMLCanvasElement) => { const t = new THREE.CanvasTexture(q); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
  return new THREE.MeshStandardMaterial({ map: T(c), emissiveMap: T(e), emissive: 0xffffff, emissiveIntensity: 1.5, roughness: 0.35, metalness: 0.2 });
}

/** Poolnacht: sterren, maan in de richting van het licht en gordijnen van noorderlicht. */
function polarSky(moon: THREE.Vector3, W: number) {
  const H = W / 2, d = new Uint8Array(W * H * 4), enc = (v: number) => 255 * Math.min(1, Math.max(0, v)) ** (1 / 2.2); seed = 1234;
  const A = new Float32Array(W * 6); // per richting: onderrand en sterkte van drie gordijnen
  for (let i = 0; i < W; i++) { const a = (i / W) * Math.PI * 2, cx = Math.cos(a), cz = Math.sin(a); for (let k = 0; k < 3; k++) { A[i * 6 + k * 2] = 0.13 + k * 0.13 + fbm(cx * 1.6 + k * 7, cz * 1.6 + 3, 4) * 0.22; const ray = 0.7 + 0.55 * vnoise(cx * 30 + k * 11, cz * 30) + 0.2 * vnoise(cx * 80, cz * 80 + k * 5); A[i * 6 + k * 2 + 1] = Math.max(0, ray) * sstep(-0.12, 0.38, fbm(cx * 1.3 + k * 3.7, cz * 1.3 - k * 5, 3) + 0.12) * [1, 0.75, 0.55][k]; } }
  for (let j = 0; j < H; j++) { const el = ((j + 0.5) / H - 0.5) * Math.PI, y = Math.sin(el), ce = Math.cos(el);
    for (let i = 0; i < W; i++) {
      const az = ((i + 0.5) / W - 0.5) * Math.PI * 2, x = Math.cos(az) * ce, z = Math.sin(az) * ce, k = (j * W + i) * 4, h = Math.exp(-Math.max(0, y) * 5); let r = 0.004 + 0.012 * h, g = 0.009 + 0.034 * h, b = 0.026 + 0.075 * h;
      if (y > -0.02) for (let c = 0; c < 3; c++) { const lo = A[i * 6 + c * 2], s = A[i * 6 + c * 2 + 1], q = y - lo; if (q < -0.03 || !s) continue; const f = s * sstep(-0.03, 0.025, q) * Math.exp(-Math.max(0, q) * 5.5), v = sstep(0.04, 0.32, q); r += f * (0.03 + 0.24 * v) * 0.8; g += f * (0.52 * (1 - v) + 0.07) * 0.8; b += f * (0.26 + 0.24 * v) * 0.8; }
      const m = x * moon.x + y * moon.y + z * moon.z; if (m > 0.9) { const disc = sstep(0.99925, 0.9994, m), tone = 0.75 + 0.35 * vnoise(x * 60, y * 60 + z * 40), gl = Math.exp(-(1 - m) * 260) * 0.35 + Math.exp(-(1 - m) * 32) * 0.10; r += disc * tone * 0.95 + gl * 0.6; g += disc * tone * 0.98 + gl * 0.75; b += disc * tone + gl; }
      if (y > 0 && rnd() < 0.0011 * (W / 2048)) { const s = rnd() ** 4 * 0.95 + 0.1; r += s; g += s; b += s; }
      const n = (rnd() - 0.5) * 1.6; d[k] = enc(r) + n; d[k + 1] = enc(g) + n; d[k + 2] = enc(b) + n; d[k + 3] = 255;
    } }
  const t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true; return t;
}
