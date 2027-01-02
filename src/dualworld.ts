import * as THREE from 'three';
import { EDGES, PORTALS, TRACK, main, wAt, type Timeline } from './track';
import type { Fan } from './life';
import { fbm, height, normal, river, roadDist, sstep, vnoise } from './terrain';
import { Kit } from './kit';
import { World, type Quality } from './world';
import type { Car } from './sim';

export const CY = new THREE.Color(0.25, 1.7, 2.3), VI = new THREE.Color(1.5, 0.45, 2.6), AM = new THREE.Color(2.4, 1.0, 0.25);
const PEAKS = [[170, 1200], [1680, 520]];
let seed = 7; export const reseed = (n: number) => { seed = n; }; export const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
export const far = (x: number, y: number) => Math.min(roadDist(x, y, 0), roadDist(x, y, 1));

/** Dual Peaks: groen bergland in het heden, bevroren energiegebied in de poolnacht in de toekomst. */
export class DualWorld extends World {
  private snowU = { uCam: { value: new THREE.Vector3() }, uH: { value: 800 } }; private snow?: THREE.Points;
  constructor(q: Quality) { super(q); }

  async load(renderer: THREE.WebGLRenderer, onStep: (f: number) => void) {
    await super.load(renderer, onStep);
    const night = this.otherSky(this.q.mobile ? 1024 : 2048), pm = new THREE.PMREMGenerator(renderer);
    this.sky[1].dispose(); this.env[1].dispose(); this.sky[1] = night; this.env[1] = pm.fromEquirectangular(night).texture; pm.dispose();
    this.era(); this.build(); this.fans(); this.greens(); this.clutter(); this.skies();
  }
  /** Lucht van de andere tijd. */ protected otherSky(W: number): THREE.Texture { return polarSky(this.look[1].sun, W); }
  /** Wat alleen bij de andere tijd hoort. */ protected era() { this.deadTrees(); this.lines(); this.snowfall(); }
  /** Gebouw op een bouwplek in het verleden. */ protected house(_x: number, _y: number, _yaw: number, _k: number) {}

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
      const st = 2, col = e === main ? CY : VI; for (let i = e.gap ? e.gap[1] + 12 : 0; i + st < e.n; i += st) { // op de houten brug liggen planken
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
      if (this.past || st > 3440 && st < 3900) continue; const i = Math.round((st / main.to) * (main.n - 1)), hw = wAt(main, i, 1) / 2 + 1.7, yaw = Math.atan2(main.ty[i], main.tx[i]), z = Z(main.x[i], main.y[i]);
      const P = (o: number, h: number) => [main.x[i] - main.ty[i] * o - 900, z + h, 650 - main.y[i] - main.tx[i] * o], pts = [[-hw, -2], [-hw - 0.9, 4.6], [-hw + 2, 8], [hw - 2, 8], [hw + 0.9, 4.6], [hw, -2]];
      for (let k = 0; k < 5; k++) { std.beam(P(pts[k][0], pts[k][1]), P(pts[k + 1][0], pts[k + 1][1]), 0.8, 0x2a323d, 0.55); for (const f of [-0.45, 0.45]) { const a = P(pts[k][0] * 0.965, pts[k][1] - 0.25), b = P(pts[k + 1][0] * 0.965, pts[k + 1][1] - 0.25), dx = Math.cos(yaw) * f, dz = -Math.sin(yaw) * f; lit.beam([a[0] + dx, a[1], a[2] + dz], [b[0] + dx, b[1], b[2] + dz], 0.12, CY); } }
    }
    // Energielijn van top naar top
    seed = 33; const top: number[][] = []; const [A, B] = PEAKS;
    for (let k = 1; k < (this.past ? 0 : 11); k++) { let x = A[0] + ((B[0] - A[0]) * k) / 11, y = A[1] + ((B[1] - A[1]) * k) / 11; for (let n = 0; n < 200 && (far(x, y) < 9 || river(x, y)[0] < 22); n++) { x += (rnd() - 0.5) * 26; y += (rnd() - 0.5) * 26; }
      const z = Z(x, y), h = 46, X = x - 900, Q = 650 - y; for (const s of [-1, 1]) { std.beam([X + s * 5, z - 3, Q], [X + s * 1.1, z + h, Q], 1.5, 0x27303b, 1.1); lit.beam([X + s * 4.1, z + 3, Q + 0.8], [X + s * 1.4, z + h - 4, Q + 0.8], 0.16, CY); } std.box(X, z + h, Q, 3, 26, 1.1, 0.4, 0x27303b); lit.box(X, z + h + 1.6, Q, 0.7, 0.7, 1.6, 0, AM); top.push([X, z + h, Q]); }
    const peak = PEAKS.map(([x, y]) => [x - 900, Z(x, y), 650 - y]);
    const cable = (a: number[], b: number[]) => { for (const s of [-10, 10]) for (let k = 0; k < 10; k++) { const p = (u: number) => [a[0] + (b[0] - a[0]) * u + s * 0.4, a[1] + (b[1] - a[1]) * u - Math.sin(Math.PI * u) * 11, a[2] + (b[2] - a[2]) * u + s]; lit.beam(p(k / 10), p((k + 1) / 10), 0.22, k % 5 === 2 ? VI : CY); } };
    for (let k = 1; k < top.length; k++) cable(top[k - 1], top[k]);
    if (!this.past) cable([peak[0][0], peak[0][1] + 60, peak[0][2]], top[0]); if (!this.past) cable(top[top.length - 1], [peak[1][0], peak[1][1] + 60, peak[1][2]]);
    // Torens met ringen en lichtbundel op beide toppen
    const beamM = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: this.uni, vertexShader: 'varying float vH; varying vec3 vN; varying vec3 vV; void main(){ vH=uv.y; vN=normalize(normalMatrix*normal); vec4 m=modelViewMatrix*vec4(position,1.); vV=normalize(-m.xyz); gl_Position=projectionMatrix*m; }', fragmentShader: 'varying float vH; varying vec3 vN; varying vec3 vV; uniform float uTime; void main(){ float f=pow(abs(dot(vN,vV)),2.5); gl_FragColor=vec4(vec3(.12,.75,1.)*f*(1.-vH)*(.55+.12*sin(vH*90.-uTime*5.)),1.); }' });
    for (const p of this.past ? [] : peak) {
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
      if (this.past) this.house(x, y, yaw, put.length); else {
      std.box(X, (z - 6 + base) / 2, Q, L * 0.8, w * 0.8, base - z + 6, yaw, 0x59626d);
      const cr = [[L / 2, w / 2], [L / 2, -w / 2], [-L / 2, -w / 2], [-L / 2, w / 2]].map(([a, b]) => [X + c * a - s * b, Q - s * a - c * b]); const u0 = Math.floor(rnd() * 8) / 8;
      for (let k = 0; k < 4; k++) { const a = cr[k], b = cr[(k + 1) % 4], lw = k % 2 ? L : w; win.quad([b[0], base, b[1]], [a[0], base, a[1]], [a[0], base + h, a[1]], [b[0], base + h, b[1]], 0xffffff, [u0, 0, u0 + lw / 48, 0, u0 + lw / 48, h / 48, u0, h / 48], true); }
      std.box(X, base + h + 0.4, Q, L + 1, w + 1, 0.9, yaw, 0xb9c8dc); lit.box(X, base - 0.2, Q, L + 0.5, w + 0.5, 0.35, yaw, rnd() < 0.7 ? CY : AM); if (h > 40) { std.box(X, base + h + 8, Q, 0.5, 0.5, 16, yaw, 0x2b3440); lit.box(X, base + h + 16, Q, 0.8, 0.8, 0.8, yaw, AM); } }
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

  /** Plek langs de hoofdroute, o meter naast de hartlijn (links positief). */
  protected spot(st: number, o: number) { const i = Math.round((((st + main.to) % main.to) / main.to) * (main.n - 1)); return { i, x: main.x[i] - main.ty[i] * o, y: main.y[i] + main.tx[i] * o, yaw: Math.atan2(main.ty[i], main.tx[i]) }; }
  protected flat(x: number, y: number) { return normal(x, y, 0, 2)[2] > 0.87 && normal(x, y, 1, 2)[2] > 0.87 && river(x, y)[0] > 17 && !(x > 640 && x < 1150 && y > 1070); }

  /** Publiek in vakken bij start, haarspelden, portalen, steunen en dam, en kleine groepjes ertussen. */
  private fans() {
    seed = 404; const l: Fan[] = [], wide = (i: number) => Math.max(wAt(main, i, 0), wAt(main, i, 1)) / 2, m = this.q.mobile, std = new Kit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), !m), lit = new Kit(new THREE.MeshBasicMaterial({ vertexColors: true }), false), fut = new Kit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.4 }), !m);
    const zones: [number, number][] = [[-190, 235], [1440, 1590], [2660, 2800], [2985, 3060], [4020, 4130], [1350, 1400], [3440, 3530], [3850, 3930]]; for (const p of PORTALS) zones.push([p.from - 70, p.from + 25]); for (const s of TRACK.sections) zones.push([s.DL - 95, s.DL - 15]);
    const ads = [0xb8402c, 0x1f4b66, 0xc79a2a, 0x2f6b46, 0xe6e0d2];
    const place = (st: number, sg: number, rows: number, dens: number, rail: boolean) => {
      const a = this.spot(st, 0), w = wide(a.i) + 4.2, b = this.spot(st, sg * w); if (far(b.x, b.y) < 3.2 || !this.flat(b.x, b.y)) return;
      for (const t of [0, 1] as Timeline[]) { const z = height(b.x, b.y, t) - 1490, X = b.x - 900, Q = 650 - b.y, n = [-Math.sin(b.yaw) * -sg, -Math.cos(b.yaw) * -sg];
        if (rail) { const K = t ? fut : std, c = t && !this.past ? 0x202833 : t ? [0xf1ead8, 0xc8231a, 0xf1ead8, 0x2f6b9a, 0xe7b53c][Math.floor(st / 12) % 5] : ads[Math.floor(st / 12) % 5]; K.box(X + n[0] * 1.1, z + 0.55, Q + n[1] * 1.1, 2.86, 0.07, 0.85, b.yaw, c); for (const e of [-1.35, 1.35]) K.box(X + n[0] * 1.1 + Math.cos(b.yaw) * e, z + 0.4, Q + n[1] * 1.1 - Math.sin(b.yaw) * e, 0.08, 0.1, 1.3, b.yaw, t ? (this.past ? 0x9a7142 : 0x3a4450) : 0x8b8f90); if (t && !this.past) lit.box(X + n[0] * 1.15, z + 0.99, Q + n[1] * 1.15, 2.8, 0.08, 0.05, b.yaw, Math.floor(st / 12) % 3 ? CY : AM); else std.box(X + n[0] * 1.15, z + 0.55, Q + n[1] * 1.15, 1.7, 0.08, 0.3, b.yaw, 0xf2ece0); }
        for (let r = 0; r < rows; r++) for (let k = -1; k <= 1; k++) { if (rnd() > dens) continue; const c = this.spot(st + k * 0.95 + rnd() * 0.5, sg * (w + 0.2 + r * 0.95 + rnd() * 0.4)); if (far(c.x, c.y) < 3 || Math.abs(height(c.x, c.y, t) - height(b.x, b.y, t)) > 2.6) continue; l.push({ x: c.x - 900, y: height(c.x, c.y, t) - 1490 - 0.04, z: 650 - c.y, yaw: b.yaw + (sg > 0 ? Math.PI : 0) + (rnd() - 0.5) * 0.7, t }); } }
    };
    for (const [a, b] of zones) for (let st = a; st < b; st += 3) for (const sg of [-1, 1]) place(st, sg, m ? 2 : 4, m ? 0.55 : 0.72, true);
    for (let st = 260; st < main.to - 200; st += 26 + rnd() * 26) if (!zones.some(([a, b]) => st > a - 20 && st < b + 20)) { const sg = rnd() < 0.5 ? -1 : 1; for (let k = 0; k < 2 + rnd() * 3; k++) place(st + k * 3, sg, 2, 0.6, false); }
    // Kampeerplekken in het heden, verwarmde koepels in de toekomst
    for (let n = 0, k = 0; n < 900 && k < (m ? 34 : 60); n++) { const st = rnd() * main.to, sg = rnd() < 0.5 ? -1 : 1, a = this.spot(st, 0), b = this.spot(st, sg * (wide(a.i) + 13 + rnd() * 13)); if (far(b.x, b.y) < 9 || !this.flat(b.x, b.y)) continue; k++;
      const X = b.x - 900, Q = 650 - b.y, yaw = b.yaw + (rnd() - 0.5), c = Math.cos(yaw), s = Math.sin(yaw), z = height(b.x, b.y, 0) - 1490, z1 = height(b.x, b.y, 1) - 1490, P = (p: number, q: number, h: number) => [X + c * p - s * q, z + h, Q - s * p - c * q], col = [0xd8632b, 0x2f7f8f, 0xe0b23a, 0x6a8f3c, 0xb83a3a][k % 5];
      if (k % 3 === 0) { std.box(X, z + 1.35, Q, 5.6, 2.1, 1.9, yaw, 0xe9e4d6); const f = P(3.2, 0, 0.95); std.box(f[0], f[1], f[2], 1.4, 2, 1.1, yaw, 0xe9e4d6); std.box(X, z + 1.15, Q, 5.64, 2.14, 0.35, yaw, col); std.box(X, z + 1.85, Q, 3.6, 2.16, 0.55, yaw, 0x1a2126); for (const e of [-1.8, 2.7]) for (const g of [-0.95, 0.95]) { const q = P(e, g, 0.35); std.box(q[0], q[1], q[2], 0.72, 0.28, 0.72, yaw, 0x17181a); } const q = [P(-2.4, 1.05, 2.2), P(1.6, 1.05, 2.2), P(1.6, 3.3, 1.9), P(-2.4, 3.3, 1.9)]; std.quad(q[0], q[1], q[2], q[3], col, undefined, true); for (const e of [-2.3, 1.5]) std.beam(P(e, 3.2, 0), P(e, 3.2, 1.9), 0.06, 0x8b8f90); }
      else if (k % 3 === 1) { for (const e of [-1, 1]) std.quad(P(-1.7, e * 1.5, 0), P(1.7, e * 1.5, 0), P(1.5, 0, 1.75), P(-1.5, 0, 1.75), col, undefined, true); std.quad(P(-1.7, -1.5, 0), P(-1.7, 1.5, 0), P(-1.5, 0, 1.75), P(-1.5, 0, 1.75), 0xe9e4d6, undefined, true); }
      else { for (const [e, g] of [[-2.5, -2.5], [2.5, -2.5], [-2.5, 2.5], [2.5, 2.5]]) std.beam(P(e, g, -0.3), P(e, g, 2.4), 0.09, 0xb9bcbd); for (let e = 0; e < 4; e++) { const o = [[-2.8, -2.8], [2.8, -2.8], [2.8, 2.8], [-2.8, 2.8]], u = o[e], v = o[(e + 1) % 4]; std.quad(P(u[0], u[1], 2.4), P(v[0], v[1], 2.4), P(0, 0, 3.9), P(0, 0, 3.9), e % 2 ? col : 0xf2ece0, undefined, true); } std.box(X, z + 0.5, Q, 3.4, 0.9, 1, yaw, 0x7a5a38); }
      if (this.past) { const T = (a: number, h: number, r: number) => [X + Math.cos(a) * r, z1 + h, Q - Math.sin(a) * r]; for (let e = 0; e < 8; e++) { const u = e * 0.7854, v = u + 0.7854, cc = k % 2 ? 0xe9e0c6 : 0x8d8a5c; fut.quad(T(u, -0.3, 2.9), T(v, -0.3, 2.9), T(v, 1.2, 2.9), T(u, 1.2, 2.9), cc); fut.quad(T(u, 1.2, 3.1), T(v, 1.2, 3.1), T(v, 4.1, 0.05), T(u, 4.1, 0.05), e % 2 ? cc : 0xd8cba8); } continue; }
      const N = 9, R = 2.5 + (k % 3) * 0.7; for (let e = 0; e < N; e++) for (let h = 0; h < 3; h++) { const A = (e / N) * 6.283, B = ((e + 1) / N) * 6.283, u = (h / 3) * 1.5, v = ((h + 1) / 3) * 1.5, g = (a_: number, h_: number) => [X + Math.cos(a_) * Math.cos(h_) * R, z1 - 0.2 + Math.sin(h_) * R * 0.85, Q - Math.sin(a_) * Math.cos(h_) * R]; if (h < 1 && e % 3 === 0) lit.quad(g(A, u), g(B, u), g(B, v), g(A, v), new THREE.Color(1.9, 1.15, 0.5)); else fut.quad(g(A, u), g(B, u), g(B, v), g(A, v), h ? 0xc8d6e8 : 0x3a4654); }
    }
    std.build(this.sides[0]); fut.build(this.sides[1]); lit.build(this.sides[1]);
    this.life.people(l, [[0xc8402c, 0x2f6fa8, 0xe8e2d4, 0xe0a82e, 0x3f7a4c, 0x4a4f58, 0x8a4a86, 0xe07a34], this.past ? [0xf2ece0, 0xd9c9a0, 0x8a6a45, 0x5f7f9a, 0xb23a2e, 0xe7d27a, 0x4a5a44] : [0x2a3442, 0x3a2f4a, 0xb8c4d4, 0x1f5a66, 0x7a3a2c, 0x46505e]]);
  }

  /** Gras, varens en bloemen langs de weg; in de toekomst berijpte sprieten die door de sneeuw steken. */
  private greens() {
    const W = 512, c = document.createElement('canvas'), f = document.createElement('canvas'); c.width = f.width = W * 2; c.height = f.height = 256; seed = 808;
    [c, f].forEach((cv, fr) => { const x = cv.getContext('2d')!; seed = 808; for (let k = 0; k < 4; k++) { const n = k === 1 ? 64 : 170; for (let b = 0; b < n; b++) { const u = k * 256 + 128 + (rnd() - 0.5) * 170, h = (k === 1 ? 150 : 120) + rnd() * 110, lean = (rnd() - 0.5) * 150, l = 13 + rnd() * 19, g = rnd(); x.strokeStyle = fr && this.past ? `hsl(${42 + g * 22} ${26 + g * 16}% ${22 + g * 22}%)` : fr ? `hsl(${208 + g * 12} ${18 + g * 16}% ${46 + g * 38}%)` : k === 3 ? `hsl(${42 + g * 12} 30% ${l + 12}%)` : `hsl(${64 + g * 26} ${24 + g * 14}% ${l}%)`; x.lineWidth = (k === 1 ? 4 : 2.6) * (0.6 + rnd() * 0.8); x.lineCap = 'round'; x.beginPath(); x.moveTo(u, 256); const tx = Math.min(k * 256 + 246, Math.max(k * 256 + 10, u + lean)); x.quadraticCurveTo(u + lean * 0.15, 256 - h * 0.7, tx, 256 - h); x.stroke();
      if (k === 1) for (let q = 3; q < 9; q++) { const v = q / 9, px = u + (tx - u) * v * v, py = 256 - h * v; x.lineWidth = 2.6; x.beginPath(); x.moveTo(px - 15 * (1.2 - v), py - 8); x.lineTo(px, py); x.lineTo(px + 15 * (1.2 - v), py - 8); x.stroke(); }
      if (k === 2 && b % 4 === 0) { x.fillStyle = fr && this.past ? ['#d8432b', '#f4e9c8', '#e8b93a', '#d8432b'][(b / 4) % 4] : fr ? '#dfe9f6' : ['#c9a83a', '#cfcad8', '#8a68aa', '#b8604a'][(b / 4) % 4]; x.beginPath(); x.arc(tx, 256 - h, 5 + rnd() * 4, 0, 7); x.fill(); } } } });
    const T = (cv: HTMLCanvasElement) => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }, sway = (m: THREE.Material) => { m.onBeforeCompile = (s) => { Object.assign(s.uniforms, this.uni); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.x += sin(uTime*2.1+instanceMatrix[3].x*.6+instanceMatrix[3].z*.4)*position.y*.13;'); s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);'); }; return m; };
    const mats = [c, f].map((cv) => sway(new THREE.MeshLambertMaterial({ map: T(cv), alphaTest: 0.35, side: THREE.DoubleSide })));
    const geos = [0, 1, 2, 3].map((k) => { const p: number[] = [], uv: number[] = [], n: number[] = [], ix: number[] = []; for (let q = 0; q < 2; q++) { const a = q * 1.57, dx = Math.cos(a) * 0.55, dz = Math.sin(a) * 0.55, b = p.length / 3; p.push(-dx, 0, -dz, dx, 0, dz, dx, 1, dz, -dx, 1, -dz); uv.push(k / 4 + 0.004, 0, (k + 1) / 4 - 0.004, 0, (k + 1) / 4 - 0.004, 1, k / 4 + 0.004, 1); for (let i = 0; i < 4; i++) n.push(0, 1, 0); ix.push(b, b + 1, b + 2, b, b + 2, b + 3); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setIndex(ix); return g; });
    const by = new Map<string, number[][]>(), N = this.q.mobile ? 14000 : 42000; for (let k = 0; k < N; k++) { const e = rnd() < 0.72 ? main : EDGES[(rnd() * EDGES.length) | 0], i = (rnd() * e.n) | 0, o = (rnd() < 0.5 ? -1 : 1) * (Math.max(wAt(e, i, 0), wAt(e, i, 1)) / 2 + 1.6 + rnd() ** 1.6 * 24), x = e.x[i] - e.ty[i] * o, y = e.y[i] + e.tx[i] * o; if (far(x, y) < 2 || river(x, y)[0] < 12 || (x > 660 && x < 1130 && y > 1040) || normal(x, y, 0, 1.5)[2] < 0.76) continue; const v = vnoise(x / 17, y / 17), kind = v > 0.32 ? 1 : v < -0.3 ? 3 : rnd() < 0.16 ? 2 : 0, z = height(x, y, 0); if (z > 1660 || Math.abs(z - height(x, y, 1)) > 0.3) continue; const g = `${kind}|${Math.floor(x / 60)}|${Math.floor(y / 60)}`, l = by.get(g); const it = [x - 900, z - 1490 - 0.05, 650 - y, (0.3 + rnd() ** 2 * 0.75) * (kind === 1 ? 1.45 : 1), rnd() * 3.1]; if (l) l.push(it); else by.set(g, [it]); }
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), U = new THREE.Vector3(0, 1, 0); for (const [k, l] of by) { const im = new THREE.InstancedMesh(geos[+k[0]], mats[0], l.length); l.forEach((q, i) => im.setMatrixAt(i, M.compose(new THREE.Vector3(q[0], q[1], q[2]), Q.setFromAxisAngle(U, q[4]), new THREE.Vector3(q[3] * 1.5, q[3], q[3] * 1.5)))); im.computeBoundingSphere(); im.receiveShadow = !this.q.mobile; this.tufts.push({ m: im, c: im.boundingSphere!.center.clone() }); this.group.add(im); } this.tuftM = mats;
  }
  private mills: THREE.Mesh[] = []; private tufts: { m: THREE.InstancedMesh; c: THREE.Vector3 }[] = []; private tuftM: THREE.Material[] = [];

  /** Los spul langs en op de weg dat alle kanten op vliegt als je het raakt. */
  private clutter() {
    seed = 606; const S = (c: number, r = 0.85, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m }), hay = S(0xc29a48, 1), tyre = S(0x1b1c1e), white = S(0xe8e2d4), wood = S(0x8a6238), blue = S(0x2d6288, 0.5, 0.3), cyl = (r: number, h: number, y: number, n = 14) => new THREE.CylinderGeometry(r, r, h, n).translate(0, y, 0), box = (a: number, h: number, b: number, y: number) => new THREE.BoxGeometry(a, h, b).translate(0, y, 0);
    const kinds: [[THREE.BufferGeometry, THREE.Material][], [THREE.BufferGeometry, THREE.Material][]][] = [
      [[[new THREE.CylinderGeometry(0.62, 0.62, 1.15, 16).rotateZ(Math.PI / 2).translate(0, 0.62, 0), hay]], [[cyl(0.42, 1.2, 0.6, 8), this.steel], [cyl(0.435, 0.5, 0.62, 8), this.cyan]]],
      [[[cyl(0.42, 0.3, 0.15), tyre], [cyl(0.42, 0.28, 0.46), white], [cyl(0.42, 0.3, 0.77), tyre]], [[box(1, 0.9, 1, 0.45), this.steel], [box(1.03, 0.08, 1.03, 0.66), this.amber]]],
      [[[box(1, 0.95, 1, 0.48), wood], [box(1.05, 0.1, 1.05, 0.12), S(0x5b3f24)], [box(1.05, 0.1, 1.05, 0.86), S(0x5b3f24)]], [[new THREE.IcosahedronGeometry(0.62, 0).scale(1, 1.15, 0.9).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x9fc4e6, roughness: 0.12, metalness: 0.1 })]]],
      [[[cyl(0.3, 0.9, 0.45), blue], [cyl(0.31, 0.1, 0.62), white]], [[new THREE.ConeGeometry(0.26, 0.8, 8).translate(0, 0.4, 0), this.steel], [cyl(0.17, 0.12, 0.44, 8), this.cyan]]]];
    if (this.past) { const oak = S(0xa97840), hoop = S(0x3a3430, 0.5, 0.5), milk = S(0xc9ccd0, 0.35, 0.7), red = S(0xc0392b); // 1960: vaten, kisten, stammen en melkbussen
      kinds[0][1] = [[cyl(0.4, 1.05, 0.53), oak], [cyl(0.415, 0.08, 0.25), hoop], [cyl(0.415, 0.08, 0.8), hoop]]; kinds[1][1] = [[cyl(0.27, 0.75, 0.38), milk], [cyl(0.16, 0.25, 0.87), milk], [cyl(0.21, 0.07, 1), milk]]; kinds[2][1] = [[box(1, 0.8, 1, 0.4), S(0xd0a468)], [box(0.8, 0.6, 0.8, 1.1), S(0xc4955a)], [box(1.04, 0.1, 1.04, 0.42), S(0x8a5f34)]]; kinds[3][1] = [[new THREE.CylinderGeometry(0.3, 0.33, 2.6, 10).rotateZ(Math.PI / 2).translate(0, 0.32, 0), S(0x7a5230)], [new THREE.CylinderGeometry(0.27, 0.27, 2.64, 10).rotateZ(Math.PI / 2).translate(0, 0.32, 0), S(0xe0b87a)]]; void red; }
    const spots: [number, number, number][] = []; for (let st = 60; st < main.to - 60; st += 11) { if (rnd() > (this.q.mobile ? 0.5 : 0.72) || (st > 3540 && st < 3840) || PORTALS.some((p) => st > p.from - 25 && st < p.to + 10) || TRACK.sections.some((s) => (st > s.DL - 25 && st < s.DL + 45) || (st > s.MG - 45 && st < s.MG + 10))) continue; const i = this.spot(st, 0).i, s = rnd() < 0.5 ? -1 : 1, k = (rnd() * 4) | 0, n = 1 + ((rnd() * 4) | 0), o = Math.min(wAt(main, i, 0), wAt(main, i, 1)) / 2 - 0.5 + rnd() * 1.6; for (let q = 0; q < n; q++) spots.push([k, st + q * (k ? 1.3 : 1.7), s * (o + (q % 2) * 0.5)]); }
    // Een paar dwarse rijen op rechte stukken: gewoon doorheen
    for (const [st, k] of [[395, 0], [700, 2], [2360, 1], [2880, 0], [3300, 3], [3960, 2]]) for (let q = -2; q <= 2; q++) spots.push([k, st, q * 1.9]);
    const M = new THREE.Matrix4(); for (const t of [0, 1] as Timeline[]) kinds.forEach((kd, k) => { const l = spots.filter((q) => q[0] === k).map((q) => { const p = this.spot(q[1], q[2]); return { p, l: { x: p.x, y: p.y, z: height(p.x, p.y, t), at: [] as [THREE.InstancedMesh, number, THREE.Matrix4][], t: 0, ax: new THREE.Vector3(), tree: false, tl: t } }; }); for (const [g, m] of kd[t]) { const im = new THREE.InstancedMesh(g, m, l.length); l.forEach((q, i) => { M.makeRotationY(q.p.yaw + Math.PI / 2 + ((i * 7) % 5) * 0.08).setPosition(q.l.x - 900, q.l.z - 1490 - 0.03, 650 - q.l.y); im.setMatrixAt(i, M); q.l.at.push([im, i, M.clone()]); }); im.castShadow = !this.q.mobile; im.receiveShadow = true; im.frustumCulled = false; this.sides[t].add(im); } l.forEach((q) => this.addLoose(q.l)); });
  }

  /** Lucht vullen: ballonnen, vogels en een helikopter, tegenover verkeersstromen en vrachtschepen. */
  protected skies() {
    const L = this.life, m = this.q.mobile, V = (x: number, y: number, z: number) => new THREE.Vector3(x - 900, z - 1490, 650 - y);
    ([[520, 780, 1690, 0xd8432b, 0xf4ead2], [1180, 420, 1665, 0x2f7fc1, 0xf0b429], [1000, 900, 1700, 0x3c9a5f, 0xf4ead2], [300, 330, 1660, 0xf0b429, 0x8a3a7a], [1500, 860, 1680, 0xe0703a, 0x20445e], [760, 480, 1720, 0xf4ead2, 0xb8402c]] as number[][]).forEach(([x, y, z, a, b]) => { const p = V(x, y, z); L.balloon(p.x, p.y, p.z, a, b); });
    for (const [x, y, z, r] of [[420, 960, 1668, 70], [900, 300, 1560, 60], [1400, 620, 1620, 80], [900, 1180, 1610, 90]]) { const p = V(x, y, z); L.birds(0, p.x, p.y, p.z, r, m ? 14 : 30, 0x1c1f22); } L.chase(0xc8402c, this.flyer());
    if (!this.past) this.airways();
    // Windmolens op de ruggen in het heden
    { seed = 939; const tw = new Kit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }), false), bl = mergeBlades(), w = new THREE.MeshStandardMaterial({ color: 0xeeeae2, roughness: 0.5 }), at: number[][] = []; for (let n = 0; n < 4000 && at.length < 13; n++) { const x = 60 + rnd() * 1680, y = 60 + rnd() * 1180, z = height(x, y, 0); if (far(x, y) < 24 || far(x, y) > 130 || river(x, y)[0] < 60 || z < 1548 || at.some((q) => Math.hypot(q[0] - x, q[1] - y) < 190)) continue; at.push([x, y]); const X = x - 900, Q = 650 - y, g = new THREE.Mesh(bl, w); for (let k = 0; k < 6; k++) { const a = k * 1.047, b = a + 1.047, p = (u: number, h: number, r: number) => [X + Math.cos(u) * r, z - 1494 + h, Q - Math.sin(u) * r]; tw.quad(p(a, 0, 1.5), p(b, 0, 1.5), p(b, 47, 0.8), p(a, 47, 0.8), 0xeeeae2); } tw.box(X, z - 1494 + 48, Q, 4.6, 2, 2, 0.6, 0xe4e0d8); g.position.set(X + Math.cos(0.6) * 2.7, z - 1494 + 48, Q - Math.sin(0.6) * 2.7); g.rotation.set(0, 0.6 + Math.PI / 2, 0); g.userData.k = rnd() * 6; this.sides[0].add(g); this.mills.push(g); } tw.build(this.sides[0]); }
  }
  /** Vliegtuig dat in het verleden de race volgt. */ protected flyer(): { g: THREE.Group; prop: THREE.Object3D } | undefined { return undefined; }
  private airways() {
    const L = this.life, m = this.q.mobile, V = (x: number, y: number, z: number) => new THREE.Vector3(x - 900, z - 1490, 650 - y);
    const white = new THREE.Color(2.2, 2.3, 2.5), c = [white, CY, AM]; L.traffic(1, [V(-300, 1500, 1790), V(300, 1050, 1720), V(800, 760, 1690), V(1300, 560, 1700), V(2000, 180, 1800)], m ? 30 : 60, 46, c, 2.2, 14); L.traffic(1, [V(2000, 1300, 1760), V(1450, 900, 1680), V(980, 560, 1650), V(500, 420, 1660), V(-300, 300, 1760)], m ? 26 : 50, 38, c, 1.9, 12);
    // Lager verkeer dat een stuk met de baan meevliegt
    for (const [a, b, h, s] of [[60, 1100, 19, 1], [2150, 3400, 22, -1], [3300, 4300, 24, 1]]) { const p: THREE.Vector3[] = []; for (let st = a; st < b; st += 55) { const q = this.spot(st, s * 17); p.push(new THREE.Vector3(q.x - 900, Math.max(height(q.x, q.y, 1), height(main.x[q.i], main.y[q.i], 1)) - 1490 + h, 650 - q.y)); } L.traffic(1, s > 0 ? p : p.reverse(), m ? 9 : 18, 33, [CY, white, VI], 1.25, 5); }
    const hull = new Kit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 }), false), lit = new Kit(new THREE.MeshBasicMaterial({ vertexColors: true }), false); for (const [x, y, z, a] of [[640, 620, 1850, 0.5], [1500, 1150, 1900, 2.2]]) { const p = V(x, y, z); hull.box(p.x, p.y, p.z, 150, 34, 15, a, 0x2a323e); hull.box(p.x, p.y + 11, p.z, 96, 22, 9, a, 0x36404d); hull.box(p.x, p.y - 9, p.z, 110, 18, 6, a, 0x1d242d); for (let k = -6; k <= 6; k++) lit.box(p.x + Math.cos(a) * k * 10.5, p.y - 7.7, p.z - Math.sin(a) * k * 10.5, 4, 35, 0.6, a, k % 3 ? new THREE.Color(1.9, 1.3, 0.7) : CY); for (const e of [-1, 1]) lit.box(p.x + Math.cos(a) * e * 75, p.y, p.z - Math.sin(a) * e * 75, 1, 22, 6, a, e > 0 ? CY : VI); } hull.build(this.sides[1]); lit.build(this.sides[1]);
  }

  private snowfall() {
    const n = this.q.mobile ? 700 : 2200, p = new Float32Array(n * 3); for (let i = 0; i < p.length; i++) p[i] = Math.random(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { ...this.uni, ...this.snowU }, vertexShader: 'varying float vA; uniform float uTime,uH; uniform vec3 uCam; void main(){ vec3 B=vec3(46.,24.,46.); vec3 p=position*B+vec3(4.,-2.6-2.*fract(position.x*91.),2.)*uTime; p.x+=sin(uTime*1.3+position.z*40.)*.7; p=mod(p-uCam,B)-B*.5+uCam; vec4 q=viewMatrix*vec4(p,1.); vA=smoothstep(1.,4.,-q.z)*smoothstep(24.,14.,-q.z); gl_Position=projectionMatrix*q; gl_PointSize=min(9.,uH*.05/max(.5,-q.z)); }', fragmentShader: 'varying float vA; void main(){ float r=length(gl_PointCoord*2.-1.); gl_FragColor=vec4(.62,.72,.86,vA*.75*smoothstep(1.,.3,r)); }' });
    this.snow = new THREE.Points(g, m); this.snow.frustumCulled = false; this.snow.renderOrder = 6; this.sides[1].add(this.snow);
  }
  view(cam: THREE.Vector3, t: Timeline, through = false) { super.view(cam, t, through); const g = this.q.mobile ? 85 : 150; for (const f of this.tufts) { f.m.material = this.tuftM[t]; f.m.visible = f.c.distanceTo(cam) < g; } }
  update(cam: THREE.Vector3, t: Timeline, dt: number) { super.update(cam, t, dt); if (!t) for (const m of this.mills) m.rotation.z = this.uni.uTime.value * 1.1 + m.userData.k; this.snowU.uCam.value.copy(cam); this.snowU.uH.value = innerHeight * Math.min(devicePixelRatio, 1.75); }
  reflect(_r: THREE.WebGLRenderer, _s: THREE.Scene, _c: THREE.PerspectiveCamera, _me: Car) {}
}

function mergeBlades() { const p: number[] = [], n: number[] = [], w = [[0.35, 0.5], [1.25, 4], [0.9, 12], [0.2, 23]]; for (let b = 0; b < 3; b++) { const c = Math.cos(b * 2.0944), s = Math.sin(b * 2.0944), v = (x: number, y: number) => p.push(x * c - y * s, x * s + y * c, 0); for (let k = 0; k < 3; k++) for (const f of [0, 1]) { const [a, y0] = w[k], [d, y1] = w[k + 1], q = [[-a * 0.3, y0], [a * 0.7, y0], [d * 0.7, y1], [-d * 0.3, y1]]; for (const i of f ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) { v(q[i][0], q[i][1]); n.push(0, 0, f ? -1 : 1); } } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); return g; }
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
