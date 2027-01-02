import * as THREE from 'three';
import { EDGES, edgeById, exists, PORTALS, TRACK, WALL, main, mainAt, stationAt, wAt, zAt, type Edge, type Timeline } from './track';
import { CELL, FIELD, NX, NY, X0, Y0, seaAt, wallDist } from './terrain';
import { NS, SEA, STREET } from './neondata';
import { PILLARS } from './scatter';
import type { Fan } from './life';
import { A, World, label, toW, type Look } from './world';
import { Kit } from './kit';
import type { Car } from './sim';

/** Neon Divide. Present: grijze, natte havenstad overdag. Future: dezelfde plek als neonstad bij nacht en regen. */
const Y = (z: number) => z - 1490, CY = 0x2fd8ff, MG = 0xff2f9a, AM = 0xffa02e;
let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0], range = (a: number, b: number) => a + rnd() * (b - a);
const inS = (s: number, a: string, b: string) => s >= NS[a] && s < NS[b];
interface Lamp { x: number; y: number; z: number; r: number; c: THREE.Color; t: Timeline }
const glow = (hex: number, k: number) => new THREE.Color(hex).multiplyScalar(k);
const SIGNS = ['KADE 7', 'ZENIT', 'MERIDIAAN', 'NOORDZIJ', 'VEER 12', 'HAVEN', 'SKYLINE', 'DOK NOORD', '◀ GARAGE', 'NEONWEG ▶', '◀ HEDEN', 'TOEKOMST ▶', 'BRUG', 'P', 'RIFTLINE', '24/7'];

/** Gedeelde GLSL: goedkope ruis. */
const NOISE = 'float hs(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);} float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hs(i),hs(i+vec2(1,0)),f.x),mix(hs(i+vec2(0,1)),hs(i+1.),f.x),f.y);}';

export class NeonWorld extends World {
  look: [Look, Look] = [
    { sun: new THREE.Vector3(-0.45, 0.8, 0.4).normalize(), col: 0xf3efe6, pow: 1.5, env: 0.95, bg: 0.95, fog: 0xa9afb4, dens: 0.0011, exp: 0.92, head: 0 },
    { sun: new THREE.Vector3(0.4, 0.75, 0.5).normalize(), col: 0x8fa4ff, pow: 0.35, env: 1.25, bg: 1, fog: 0x111625, dens: 0.0017, exp: 1.12, head: 1, noShadow: true },
  ];
  private tx: Record<string, THREE.Texture> = {}; private lamps: Lamp[] = []; private decks: THREE.Mesh[] = []; /** Klein spul dat op een telefoon niet gespiegeld wordt. */ private small: THREE.Object3D[] = [];
  private ref = { uRef: { value: null as THREE.Texture | null }, uRefM: { value: new THREE.Matrix4() }, uRefK: { value: 0 } };
  private rt: THREE.WebGLRenderTarget; private rcam = new THREE.PerspectiveCamera(); private rain!: THREE.LineSegments; private rainU = { uCam: { value: new THREE.Vector3() }, uA: { value: 0 } };
  private kits: Kit[][] = []; private glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }); private signMat!: THREE.MeshBasicMaterial;

  constructor(q: World['q']) { super(q); this.rt = new THREE.WebGLRenderTarget(512, 256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); }
  dispose() { super.dispose(); this.rt.dispose(); Object.values(this.tx).forEach((t) => t.dispose()); }

  async load(renderer: THREE.WebGLRenderer, onStep: (f: number) => void) {
    const tl = new THREE.TextureLoader(); let done = 0; const names: [string, boolean][] = [['asphalt', true], ['asphalt_n', false], ['cobble', true], ['cobble_n', false], ['road', true], ['road_n', false], ['brick', true], ['paint', false], ['concrete', true]];
    const get = (n: string, srgb: boolean) => tl.loadAsync(A + n + '.webp').then((t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = this.q.mobile ? 4 : 8; onStep((++done / (names.length + 1)) * 0.6); return t; });
    const [day, ...rest] = await Promise.all([get('sky_haven', true), ...names.map(([n, s]) => get(n, s))]); names.forEach(([n], i) => (this.tx[n] = rest[i]));
    day.mapping = THREE.EquirectangularReflectionMapping; day.wrapT = THREE.ClampToEdgeWrapping;
    const pm = new THREE.PMREMGenerator(renderer), night = nightSky(); this.sky = [day, night]; this.env = [pm.fromEquirectangular(day).texture, pm.fromScene(neonRoom(), 0.02).texture]; pm.dispose();
    this.conc = this.boxMapped(this.tx.concrete, 0.16); seed = 77; this.signMat = signMaterial();
    const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ vertexColors: true, ...o }), conc = this.boxMapped(this.tx.concrete, 0.16); conc.vertexColors = true; conc.color.setScalar(2.1);
    this.kits = [0, 1].map(() => [new Kit(conc), new Kit(std({ roughness: 0.5, metalness: 0.45 })), new Kit(this.glowMat, false), new Kit(this.signMat, false, true)]);
    this.roads(); this.garage(); this.harbour(); this.works(); this.bridge(); this.square(); this.buildings(); this.skyline(); this.arrows(); this.bustle();
    this.kits.forEach((k, t) => k.forEach((q) => q.build(this.sides[t]))); onStep(0.8);
    this.ground(); this.deck(); this.sea(); this.props(); this.summit(); this.rainfall(); onStep(1);
  }
  protected rubble(k: number, n: number) { const m = new THREE.Mesh(new THREE.BoxGeometry(2.3 - n * 0.7, 1.5 - n * 0.4, 1.4), k % 3 && !n ? this.conc : this.rust); return m; }

  // --- Wegdek ----------------------------------------------------------------
  /** Loopt langs een weg en geeft stukken waar de rand echt vrij ligt, dus niet in de monding van een andere weg. */
  private runs(e: Edge, t: Timeline, sd: number, f: (i0: number, i1: number) => void, off = WALL) {
    let a = -1; const free = (i: number) => { const o = sd * (wAt(e, i, t) / 2 + off); return wallDist(e.x[i] - e.ty[i] * o, e.y[i] + e.tx[i] * o, t) > off - 0.45; };
    let end = e.n - 1; while (end > 0 && !exists(e, end, t)) end--;
    for (let i = 0; i <= end; i++) { if (free(i)) { if (a < 0) a = Math.max(0, i - 1); } else if (a >= 0) { if (i - a > 2) f(a, i); a = -1; } } if (a >= 0) f(a, end);
  }
  private pt(e: Edge, i: number, t: Timeline, o: number, z: number) { return [e.x[i] - e.ty[i] * o - 900, Y(z), 650 - e.y[i] - e.tx[i] * o]; }
  /** Strook tussen twee lijnen langs een weg: [zijwaarts, hoogte] per monster. */
  private strip(k: Kit, e: Edge, t: Timeline, i0: number, i1: number, a: (i: number) => [number, number], b: (i: number) => [number, number], c: number | THREE.Color, flip = false, st = 2) {
    for (let i = i0; i < i1; i += st) { const j = Math.min(i1, i + st), [ao, az] = a(i), [bo, bz] = b(i), [co, cz] = a(j), [d, dz] = b(j), p = this.pt(e, i, t, ao, az), q = this.pt(e, i, t, bo, bz), r = this.pt(e, j, t, co, cz), s = this.pt(e, j, t, d, dz); flip ? k.quad(p, q, s, r, c) : k.quad(p, r, s, q, c); }
  }
  private zone(e: Edge, i: number, t: Timeline) { const s = stationAt(e, i); return e.id === 'X5' || e.id === 'Y5' || (e.kind === 'main' && inS(s, 'd1', 'N5')) ? 'work' : e.id === 'Q6' || inS(s, 'N5', 'N8') ? 'port' : e.id === 'F7' || inS(s, 'f0', 'N9') ? 'bridge' : t === 0 && zAt(e, i, 0) < 1499.4 ? 'park' : 'city'; }
  private neon(e: Edge, i: number) { const z = this.zone(e, i, 1), s = stationAt(e, i); return e.id === 'K2' ? MG : e.id === 'F7' ? AM : z === 'work' ? AM : z === 'port' ? 0x2fffc0 : z === 'bridge' ? CY : inS(s, 'N1', 'N2') ? CY : s > NS.h2 ? MG : s < NS.N1 ? (Math.floor(s / 160) % 2 ? MG : CY) : 0x8a5cff; }

  private roads() {
    const base = (x: number, y: number) => (seaAt(x, y) ? SEA - 3 : STREET);
    for (const t of [0, 1] as Timeline[]) { const [con, std, lit] = this.kits[t]; for (const e of EDGES) {
      if (e.only !== undefined && e.only !== t) continue; const hw = (i: number) => wAt(e, i, t) / 2, z = (i: number) => { const l = e.lips?.find((q) => i > q && i <= q + 2); void l; return zAt(e, i, t); };
      for (const s of [-1, 1]) this.runs(e, t, s, (i0, i1) => {
        for (let a = i0; a < i1; a += 6) { const b = Math.min(i1, a + 6), m = (a + b) >> 1, zn = this.zone(e, m, t), W = WALL;
          const wall = (o1: number, o2: number, h: (i: number) => number, c: number, k = con, lo = (i: number) => z(i) - 0.4) => { this.strip(k, e, t, a, b, (i) => [s * (hw(i) + o1), lo(i)], (i) => [s * (hw(i) + o1), h(i)], c, s < 0); this.strip(k, e, t, a, b, (i) => [s * (hw(i) + o1), h(i)], (i) => [s * (hw(i) + o2), h(i)], c, s < 0); this.strip(k, e, t, a, b, (i) => [s * (hw(i) + o2), h(i)], (i) => [s * (hw(i) + o2), lo(i)], c, s < 0); };
          const up = z(m) > base(e.x[m], e.y[m]) + 0.7, skirt = (d: number, c: number) => { const o = (i: number) => s * (hw(i) + W + 0.42); this.strip(con, e, t, a, b, (i) => [o(i), z(i) - 0.3], (i) => [o(i), z(i) - d], c, s < 0); this.strip(con, e, t, a, b, (i) => [o(i), z(i) - d], (i) => [0, z(i) - d], c, s < 0); };
          if (t === 0) {
            if (zn === 'park') wall(W, W + 0.5, () => STREET + 0.9, 0xb4b6b4);
            else if (zn === 'bridge') { wall(W, W + 0.35, (i) => z(i) + 0.35, 0x8d8f8c); for (const h of [0.75, 1.15]) this.strip(std, e, t, a, b, (i) => [s * (hw(i) + W), z(i) + h - 0.11], (i) => [s * (hw(i) + W), z(i) + h + 0.11], 0x8f9698, s < 0); }
            else if (zn === 'port') wall(W, W + 0.5, (i) => Math.max(z(i) + 0.55, STREET + 0.4), 0x9a9c98);
            else wall(W, W + 0.45, (i) => (zn === 'work' && z(i) < 1499.3 ? STREET + 0.5 : z(i) + 0.95), zn === 'work' ? (Math.floor(m / 6) % 2 ? 0xd8683a : 0xe4e0d6) : Math.floor(m / 6) % 9 === 0 ? 0xc8452e : 0xc4c6c4);
            if (up) skirt(1.7, 0x9a9b98);
          } else {
            const deep = z(m) < 1499.3, n = this.neon(e, m), top = (i: number) => (deep ? STREET + 0.6 : z(i) + 1.05); wall(W, W + 0.4, top, 0x2b2f38, std);
            for (const [h, k] of [[0.82, 0.13], [0.25, 0.05]]) this.strip(lit, e, t, a, b, (i) => [s * (hw(i) + W - 0.02), z(i) + h - k / 2], (i) => [s * (hw(i) + W - 0.02), z(i) + h + k / 2], glow(n, 3.2), s < 0);
            if (up) { skirt(2, 0x3a3f4a); this.strip(lit, e, t, a, b, (i) => [s * (hw(i) + W + 0.45), z(i) - 0.62], (i) => [s * (hw(i) + W + 0.45), z(i) - 0.5], glow(n, 2.4), s < 0); }
          } }
        for (let i = i0 + 3; i < i1; i += 5) if (t) this.lamps.push({ x: e.x[i] - e.ty[i] * s * (hw(i) + 0.6), y: e.y[i] + e.tx[i] * s * (hw(i) + 0.6), z: z(i), r: 9, c: glow(this.neon(e, i), 0.34), t });
      });
      // Pijlers onder alles wat boven de straat of het water hangt
      for (let i = 14; i < e.n - 6; i += 19) { const b = base(e.x[i], e.y[i]), top = z(i) - 1.9; if (top - b < 2.2 || e.kind === 'portal') continue; const yaw = Math.atan2(e.ty[i], e.tx[i]), c = this.pt(e, i, t, 0, 0), w = hw(i) * 1.1; if (t) { std.box(c[0], (Y(b) + Y(top)) / 2, c[2], 1.6, w * 0.7, top - b, yaw, 0x343a46); std.box(c[0], Y(top) - 0.6, c[2], 2, w * 1.8, 1.2, yaw, 0x2a2f3a); lit.box(c[0], (Y(b) + Y(top)) / 2, c[2], 1.66, 0.12, (top - b) * 0.8, yaw, glow(this.neon(e, i), 1.6)); } else { for (const s of [-1, 1]) { const q = this.pt(e, i, t, s * w * 0.6, 0); con.box(q[0], (Y(b) + Y(top)) / 2, q[2], 1.3, 1.3, top - b, yaw, 0xa7a8a4); } con.box(c[0], Y(top) - 0.5, c[2], 1.7, w * 1.9, 1, yaw, 0xa7a8a4); } }
      // Lijnen op het wegdek
      if (e.kind === 'main') { const mark = (o: number, w: number, on: number, off: number, c: number | THREE.Color, k: Kit, z1 = 0.035) => { for (let i = 2; i + on < e.n; i += on + off) { const zn = this.zone(e, i, t); if (t === 0 && (zn === 'work' || inS(stationAt(e, i), 'h7', 'h7') || (stationAt(e, i) > NS.a1 && stationAt(e, i) < NS.a4))) continue; if (e.lips?.some((l) => l >= i - 1 && l <= i + on)) continue; const O = (j: number) => (o === 9 ? hw(j) - 0.45 : o === -9 ? -hw(j) + 0.45 : o); this.strip(k, e, t, i, i + on, (j) => [O(j) - w, z(j) + z1], (j) => [O(j) + w, z(j) + z1], c, true, 1); } };
        if (t) { mark(9, 0.07, 4, 0, glow(CY, 1.5), lit); mark(-9, 0.07, 4, 0, glow(MG, 1.6), lit); mark(0, 0.06, 3, 5, glow(0xb8dcff, 0.7), lit); } else { mark(9, 0.08, 4, 0, 0xc9c9c2, std); mark(-9, 0.08, 4, 0, 0xc9c9c2, std); mark(0, 0.07, 2, 4, 0xc9c9c2, std); } }
    } }
  }

  /** Rijdbaar vlak: precies het hoogteveld van de simulatie, bijgesneden op de wand. */
  private deck() {
    const S = 50, V = S + 1, grid = [new Map<number, Lamp[]>(), new Map<number, Lamp[]>()], G = 24; for (const l of this.lamps) { const k = Math.floor(l.x / G) * 4096 + Math.floor(l.y / G), g = grid[l.t].get(k); if (g) g.push(l); else grid[l.t].set(k, [l]); }
    const near = (x: number, y: number) => { let b = 1e9, s = 0, id = ''; for (const e of EDGES) for (let i = 0; i < e.n; i += 4) { const d = (e.x[i] - x) ** 2 + (e.y[i] - y) ** 2; if (d < b) { b = d; s = stationAt(e, i); id = e.id; } } return [s, id] as [number, string]; };
    for (const t of [0, 1] as Timeline[]) { const mat = this.deckMaterial(t), h = FIELD[t].h, rd = FIELD[t].road;
      for (let cy = 0; cy < (NY - 1) / S; cy++) for (let cx = 0; cx < (NX - 1) / S; cx++) {
        const pos: number[] = [], nor: number[] = [], inf: number[] = [], lit: number[] = [], ix: number[] = [], id = new Int32Array(V * V).fill(-1); const memo = new Map<number, number>(), c = new THREE.Color();
        const vtx = (x: number, y: number) => { const q = y * V + x; if (id[q] >= 0) return id[q]; const gx = cx * S + x, gy = cy * S + y, k = gy * NX + gx, wx = X0 + gx * CELL, wy = Y0 + gy * CELL, z = h[k]; id[q] = pos.length / 3; pos.push(wx - 900, Y(z), 650 - wy);
          const g = (d: number) => (rd[k + d] < WALL + 3 ? h[k + d] : z), a = (g(-1) - g(1)) / (2 * CELL), b = (g(NX) - g(-NX)) / (2 * CELL), l = Math.hypot(a, 1, b); nor.push(a / l, 1 / l, b / l);
          const mk = (x >> 2) * 64 + (y >> 2); let su = memo.get(mk); if (su === undefined) { const [s, i] = near(wx, wy); su = i === 'Y5' || (inS(s, 'd1', 'N5') && i !== 'X5') ? 2 : z < 1499 || inS(s, 'N8', 'N9') || i === 'X5' ? 3 : s > NS.a1 - 60 && s < NS.a5 ? 1 : 0; memo.set(mk, su); } inf.push(rd[k], su);
          c.setRGB(0, 0, 0); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const l of grid[t].get((Math.floor(wx / G) + i) * 4096 + Math.floor(wy / G) + j) ?? []) { const d = (l.x - wx) ** 2 + (l.y - wy) ** 2 + (l.z - z) ** 2, f = 1 - d / (l.r * l.r); if (f > 0) { c.r += l.c.r * f * f; c.g += l.c.g * f * f; c.b += l.c.b * f * f; } } lit.push(c.r, c.g, c.b); return id[q]; };
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const k = (cy * S + y) * NX + cx * S + x; if (Math.min(rd[k], rd[k + 1], rd[k + NX], rd[k + NX + 1]) > WALL + 0.4) continue; const a = vtx(x, y), b = vtx(x + 1, y), e = vtx(x, y + 1), d = vtx(x + 1, y + 1); ix.push(a, b, e, b, d, e); }
        if (!ix.length) continue; const g = new THREE.BufferGeometry(), f = (a: number[], n: number) => new THREE.Float32BufferAttribute(a, n); g.setAttribute('position', f(pos, 3)); g.setAttribute('normal', f(nor, 3)); g.setAttribute('aInfo', f(inf, 2)); g.setAttribute('aLit', f(lit, 3)); g.setIndex(ix); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.matrixAutoUpdate = false; this.sides[t].add(m); this.decks.push(m);
      } }
  }
  private deckMaterial(t: Timeline) {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0, side: THREE.DoubleSide }), tx = this.tx; m.defines = { FUT: t };
    m.onBeforeCompile = (s) => {
      for (const k of ['asphalt', 'asphalt_n', 'cobble', 'cobble_n', 'road', 'road_n', 'concrete']) s.uniforms['t_' + k] = { value: tx[k] }; Object.assign(s.uniforms, this.uni, this.ref);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aInfo; attribute vec3 aLit; varying vec2 vInfo; varying vec3 vLit; varying vec3 vWp; varying vec3 vWn; varying vec4 vRf; uniform mat4 uRefM;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvInfo=aInfo; vLit=aLit; vWp=(modelMatrix*vec4(position,1.)).xyz; vWn=normal; vRf=uRefM*vec4(vWp,1.);');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vInfo; varying vec3 vLit; varying vec3 vWp; varying vec3 vWn; varying vec4 vRf; uniform float uTime, uRefK; uniform sampler2D uRef, t_asphalt, t_asphalt_n, t_cobble, t_cobble_n, t_road, t_road_n, t_concrete; ${NOISE} vec3 gN; float gR, gW;`)
        .replace('#include <map_fragment>', `if (vInfo.x > ${(WALL + 0.3).toFixed(2)}) discard; vec2 w = vWp.xz; float dist = length(vWp-cameraPosition), far = smoothstep(20.,120.,dist);
        float cob = 1.-smoothstep(.25,.75,abs(vInfo.y-1.)), mud = 1.-smoothstep(.25,.75,abs(vInfo.y-2.)), con = smoothstep(2.4,2.9,vInfo.y);
        vec3 c = mix(texture2D(t_asphalt,w*.22).rgb, texture2D(t_asphalt,w*.031).rgb, .35+far*.45)*.62; vec3 n = texture2D(t_asphalt_n,w*.22).xyz*2.-1.;
        float big = ns(w*.045)*.6+ns(w*.17+7.)*.4;
        #if FUT == 1
          vec2 pn = w/vec2(7.,7.); vec2 e = abs(fract(pn)-.5); float seam = smoothstep(.488,.497,max(e.x,e.y)); c = c*vec3(.34,.37,.44)*(.8+.4*hs(floor(pn))); c *= 1.-.6*seam; n.xy *= .5; float pud = smoothstep(.50,.62,big); gR = .34+.2*big;
          float dirt = mud*.5; c = mix(c, texture2D(t_concrete,w*.1).rgb*.25, dirt);
        #else
          c = mix(c, texture2D(t_cobble,w*.23).rgb*vec3(.72,.74,.78), cob); n = mix(n, (texture2D(t_cobble_n,w*.23).xyz*2.-1.)*1.3, cob);
          vec3 mc = mix(texture2D(t_road,w*.17).rgb, texture2D(t_road,w*.04).rgb, .4)*vec3(.62,.48,.36); c = mix(c, mc, mud); n = mix(n, texture2D(t_road_n,w*.17).xyz*2.-1., mud);
          vec3 cc = texture2D(t_concrete,w*.12).rgb*vec3(.6,.61,.6); vec2 je = abs(fract(w/9.)-.5); cc *= 1.-.5*smoothstep(.49,.498,max(je.x,je.y)); c = mix(c, cc, con); n = mix(n, vec3(0.,0.,1.), con*.8);
          c *= .72+.5*ns(w*.4); float pud = smoothstep(.57,.68,big-mud*.03)*(1.-.35*mud); gR = mix(.62,.5,cob); c = mix(c, c*vec3(.55,.5,.45), pud*mud);
        #endif
        gW = pud*(1.-.75*con*step(vWp.y,8.6)); c *= mix(.72,.5,gW); n.xy *= (1.-gW*.93)*(1.-.75*far); gR = mix(gR*.8,.05,gW);
        // Regenringen in de plassen
        #if FUT == 1
          { vec2 rp = w*1.6, ri = floor(rp), rf = fract(rp)-.5; float rt = fract(uTime*1.3+hs(ri)), rr = length(rf-(vec2(hs(ri+3.),hs(ri+9.))-.5)*.5); n.xy += normalize(rf+1e-4)*sin((rr-rt*.5)*60.)*smoothstep(.06,.0,abs(rr-rt*.5))*(1.-rt)*.35*(1.-far); }
        #endif
        diffuseColor.rgb = c; vec3 N = normalize(vWn); vec3 T = normalize(vec3(1.,0.,0.)-N*N.x), B = cross(T,N); gN = normalize(N+(T*n.x+B*n.y)*.7);`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gR;').replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix*vec4(gN,0.)).xyz);')
        .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += diffuseColor.rgb*vLit*${t ? '5.5' : '2.4'};
        { vec3 V = normalize(cameraPosition-vWp); float ct = max(.0,dot(V,gN)); float F = ${t ? '.16+.84' : '.07+.93'}*pow(1.-ct,3.2); vec2 uv = vRf.xy/vRf.w + gN.xz*.05/(1.+dist*.03); float lod = mix(4.2,.6,gW)+far; float str = mix(.028,.006,gW);
          vec3 r = textureLod(uRef,uv,lod).rgb*.4 + textureLod(uRef,uv+vec2(0.,str),lod).rgb*.3 + textureLod(uRef,uv-vec2(0.,str),lod).rgb*.3; totalEmissiveRadiance += min(r,vec3(6.))*F*mix(${t ? '.62' : '.36'},1.,gW)*(1.-.45*mud)*uRefK; }`)
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectSpecular *= 1.-.85*uRefK;');
    }; return m;
  }
  reflect(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, me: Car) {
    const sz = r.getDrawingBufferSize(new THREE.Vector2()), k = this.q.mobile ? 0.34 : 0.5, w = Math.max(64, Math.round(sz.x * k)), h = Math.max(64, Math.round(sz.y * k)); if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    // Spiegelvlak ligt in het wegdek onder de speler en kantelt mee met de helling.
    const e = me.edge, i = Math.min(e.n - 1, Math.max(0, Math.round(((me.station - e.from) / (e.to - e.from)) * (e.n - 1)))), a = Math.max(0, i - 7), b = Math.min(e.n - 1, i + 14), t = me.timeline, g = (zAt(e, b, t) - zAt(e, a, t)) / ((b - a) * e.step || 1);
    const n = new THREE.Vector3(-e.tx[i] * g, 1, e.ty[i] * g).normalize(), p = toW(e.x[i], e.y[i], zAt(e, i, t)); const d = -n.dot(p), M = new THREE.Matrix4().set(1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z, -2 * n.x * d, -2 * n.x * n.y, 1 - 2 * n.y * n.y, -2 * n.y * n.z, -2 * n.y * d, -2 * n.x * n.z, -2 * n.y * n.z, 1 - 2 * n.z * n.z, -2 * n.z * d, 0, 0, 0, 1);
    const c = this.rcam, eye = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld).applyMatrix4(M), dir = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld).transformDirection(M), up = new THREE.Vector3(0, 1, 0).transformDirection(cam.matrixWorld).transformDirection(M);
    c.position.copy(eye); c.up.copy(up); c.lookAt(eye.clone().add(dir)); c.near = cam.near; c.far = this.q.mobile ? 420 : 2600; c.fov = cam.fov; c.aspect = cam.aspect; c.updateProjectionMatrix(); c.updateMatrixWorld();
    this.ref.uRefM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    // Alles onder het wegdek wegsnijden (schuin nabijvlak).
    const pl = new THREE.Plane(n, d + 0.03).applyMatrix4(c.matrixWorldInverse), P = c.projectionMatrix.elements, q = new THREE.Vector4((Math.sign(pl.normal.x) + P[8]) / P[0], (Math.sign(pl.normal.y) + P[9]) / P[5], -1, (1 + P[10]) / P[14]), v = new THREE.Vector4(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant); v.multiplyScalar(2 / v.dot(q)); P[2] = v.x; P[6] = v.y; P[10] = v.z + 1; P[14] = v.w; c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    const far = this.q.mobile ? 38 : 110, off = this.cars.filter((o) => o.visible && o.position.distanceTo(cam.position) > far); off.forEach((o) => (o.visible = false)); if (this.q.mobile) for (const o of this.small) o.visible = false;
    for (const m of this.decks) m.visible = false; this.rain.visible = false; const su = r.shadowMap.autoUpdate, tm = r.toneMapping, old = r.getRenderTarget(); r.shadowMap.autoUpdate = false; r.toneMapping = THREE.NoToneMapping; this.ref.uRefK.value = 0; this.ref.uRef.value = null;
    r.setRenderTarget(this.rt); r.clear(); r.render(scene, c); r.setRenderTarget(old); r.shadowMap.autoUpdate = su; r.toneMapping = tm; for (const m of this.decks) m.visible = true; this.rain.visible = true; off.forEach((o) => (o.visible = true)); for (const o of this.small) o.visible = true; this.ref.uRef.value = this.rt.texture; this.ref.uRefK.value = 1;
  }

  /** Straatniveau: open waar de weg erin zakt, dicht waar hij diep genoeg ligt. */
  private ground() {
    const S = 50, q = [0, 1].map((t) => { const m = new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide }), tx = this.tx; m.defines = { FUT: t }; m.onBeforeCompile = (s) => { s.uniforms.t_a = { value: tx.asphalt }; s.uniforms.t_c = { value: tx.cobble };
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aCut; varying float vCut; varying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCut=aCut; vWp=(modelMatrix*vec4(position,1.)).xyz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying float vCut; varying vec3 vWp; uniform sampler2D t_a, t_c; ${NOISE}`).replace('#include <map_fragment>', `if (vCut < ${(WALL + 0.2).toFixed(2)}) discard; vec2 w=vWp.xz; vec3 c = texture2D(t_a,w*.13).rgb*.5; float b = ns(w*.05);
        #if FUT == 1
        c *= vec3(.30,.32,.42); c += (vec3(.02,.10,.13)+vec3(.12,.02,.08)*b)*smoothstep(.55,.9,ns(w*.02))*.35;
        #else
        c = mix(c, texture2D(t_c,w*.2).rgb*.55, step(.5,b)); c *= .75+.4*ns(w*.3);
        #endif
        diffuseColor.rgb = c;`).replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(.95,${t ? '.3' : '.6'},smoothstep(.5,.7,b));`); }; return m; });
    for (const t of [0, 1] as Timeline[]) { const h = FIELD[t].h, rd = FIELD[t].road, con = new Kit(this.kits[t][0].mat, false);
      for (let cy = 0; cy < (NY - 1) / S; cy++) for (let cx = 0; cx < (NX - 1) / S; cx++) {
        const cut = (k: number) => (h[k] < STREET + 0.12 && h[k] > 1495.3 ? rd[k] : 99); let fine = false; for (let y = 0; y <= S && !fine; y++) for (let x = 0; x <= S; x++) if (cut((cy * S + y) * NX + cx * S + x) < WALL + 2) { fine = true; break; }
        const st = fine ? 1 : 5, pos: number[] = [], cu: number[] = [], ix: number[] = [], id = new Map<number, number>(), v = (x: number, y: number) => { const q = y * 64 + x; let i = id.get(q); if (i === undefined) { i = cu.length; id.set(q, i); const k = (cy * S + y) * NX + cx * S + x; pos.push(X0 + (cx * S + x) * CELL - 900, Y(STREET) - 0.02, 650 - Y0 - (cy * S + y) * CELL); cu.push(fine ? cut(k) : 99); } return i; };
        for (let y = 0; y < S; y += st) for (let x = 0; x < S; x += st) { if (seaAt(X0 + (cx * S + x + st / 2) * CELL, Y0 + (cy * S + y + st / 2) * CELL)) continue; const a = v(x, y), b = v(x + st, y), e = v(x, y + st), d = v(x + st, y + st); ix.push(a, b, e, b, d, e); }
        // Kademuur
        for (let y = 0; y < S; y += 5) for (let x = 0; x < S; x += 5) { const wx = X0 + (cx * S + x) * CELL, wy = Y0 + (cy * S + y) * CELL; if (seaAt(wx + 5, wy + 5)) continue; for (const [dx, dy] of [[10, 0], [-10, 0], [0, 10], [0, -10]]) if (seaAt(wx + 5 + dx, wy + 5 + dy)) con.box(wx + 5 + dx / 2 - 900, Y(1495.2), 650 - wy - 5 - dy / 2, 10, 0.8, 9.8, dx ? Math.PI / 2 : 0, t ? 0x4a5060 : 0x8c8d88); }
        if (!ix.length) continue; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(cu.flatMap(() => [0, 1, 0]), 3)); g.setAttribute('aCut', new THREE.Float32BufferAttribute(cu, 1)); g.setIndex(ix); const m = new THREE.Mesh(g, q[t]); m.receiveShadow = true; m.matrixAutoUpdate = false; this.sides[t].add(m);
      }
      con.build(this.sides[t]); const far = new THREE.Mesh(new THREE.RingGeometry(1050, 5200, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: t ? 0x0c0e18 : 0x5b6064, roughness: 0.9 })); far.position.set(0, Y(1496.5), -400); this.sides[t].add(far); }
  }
  private sea() {
    for (const t of [0, 1] as Timeline[]) { const m = new THREE.MeshStandardMaterial({ color: t ? 0x070a16 : 0x2b3a40, roughness: 0.14 }); m.onBeforeCompile = (s) => { Object.assign(s.uniforms, this.uni); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp=(modelMatrix*vec4(position,1.)).xyz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vWp; uniform float uTime; ${NOISE} float wv(vec2 p){ return ns(p*.35+uTime*.25)+ns(p*.9-uTime*.4)*.5+ns(p*2.3+uTime*.7)*.22; }`).replace('#include <normal_fragment_maps>', 'float wk=.35/(1.+length(vWp-cameraPosition)*.01); vec2 wp=vWp.xz; float w0=wv(wp); normal = normalize((viewMatrix*vec4(normalize(vec3((w0-wv(wp+vec2(.25,0.)))*wk*3.,1.,(w0-wv(wp+vec2(0.,.25)))*wk*3.)),0.)).xyz);'); };
      const p = new THREE.Mesh(new THREE.PlaneGeometry(2600, 1500).rotateX(-Math.PI / 2), m); p.position.set(100, Y(SEA), 650 - 100 + 150); this.sides[t].add(p); }
  }

  // --- Aankleding per wijk ---------------------------------------------------
  private at(st: number, t: Timeline, o = 0, e = main): { x: number; y: number; z: number; yaw: number; i: number } { const i = e === main ? mainAt(st) : Math.round(((st - e.from) / (e.to - e.from)) * (e.n - 1)); return { x: e.x[i] - e.ty[i] * o - 900, y: Y(zAt(e, i, t)), z: 650 - e.y[i] - e.tx[i] * o, yaw: Math.atan2(e.ty[i], e.tx[i]), i }; }
  private lamp(p: { x: number; y: number; z: number }, c: THREE.Color, r: number, t: Timeline) { this.lamps.push({ x: p.x + 900, y: 650 - p.z, z: p.y + 1490, c, r, t }); }
  /** Tekstvlak uit de letterkaart. yaw = kant waar het vlak naartoe kijkt. */
  private sign(k: Kit, n: number, x: number, y: number, z: number, w: number, h: number, yaw: number, c: number | THREE.Color, vert = false, two = false) {
    const r = [Math.sin(yaw), 0, Math.cos(yaw)].map((v) => (-v * w) / 2), U = vert ? [0.5 + (n % 8) / 16, 0.5 + (n % 8) / 16 + 1 / 16] : [n % 2 ? 0.25 : 0, n % 2 ? 0.5 : 0.25], mid = 1 - (Math.floor(n / 2) * 256 + 130) / 2048, V = vert ? [n < 8 ? 0.5 : 0, n < 8 ? 1 : 0.5] : [mid - 0.034, mid + 0.034];
    k.quad([x - r[0], y - h / 2, z - r[2]], [x + r[0], y - h / 2, z + r[2]], [x + r[0], y + h / 2, z + r[2]], [x - r[0], y + h / 2, z - r[2]], c, [U[0], V[0], U[1], V[0], U[1], V[1], U[0], V[1]]); if (two) this.sign(k, n, x, y, z, w, h, yaw + Math.PI, c, vert);
  }

  private garage() {
    // Present: betonnen parkeergarage met tl-licht, kolommen en geparkeerde wagens
    const [con, std, lit, sg] = this.kits[0], roof = 1498.5;
    for (const e of EDGES.filter((q) => q.id === 'M' || q.id === 'K2')) { const deep = (i: number) => zAt(e, i, 0) < 1495.4; let was = false;
      for (let i = 0; i < e.n - 1; i++) { const d = deep(i); if (d) { const o = (j: number) => wAt(e, j, 0) / 2 + WALL + 0.5; this.strip(con, e, 0, i, i + 1, (j) => [-o(j), roof], (j) => [o(j), roof], 0x8e908e, false, 1); }
        if (d !== was) { was = d; const j = i, yaw = Math.atan2(e.ty[j], e.tx[j]), w = wAt(e, j, 0) + 3, c = this.pt(e, j, 0, 0, 0); con.box(c[0], (Y(roof) + Y(1501.2)) / 2 - 0.1, c[2], 0.8, w, 2.9, yaw, 0xa9aaa6); const f = d ? -1 : 1, fx = Math.cos(yaw) * f * 0.45, fz = -Math.sin(yaw) * f * 0.45; std.box(c[0] + fx, Y(1499.4), c[2] + fz, 0.06, w * 0.8, 0.7, yaw, 0xd8b32a); this.sign(sg, 13, c[0] + fx * 1.3, Y(1500.6), c[2] + fz * 1.3, 5, 1.2, yaw + (d ? Math.PI : 0), 0xffffff); }
        if (d && i % 7 === 0) { const p = this.pt(e, i, 0, 0, roof - 0.12), yaw = Math.atan2(e.ty[i], e.tx[i]); for (const s of e === main ? [-1, 1] : [0]) { const q = this.pt(e, i, 0, s * 4.6, roof - 0.12); std.box(q[0], q[1], q[2], 2.6, 0.34, 0.12, yaw, 0x777a7c); lit.box(q[0], q[1] - 0.08, q[2], 2.4, 0.18, 0.05, yaw, glow(0xe9f6ff, 3)); this.lamps.push({ x: q[0] + 900, y: 650 - q[2], z: zAt(e, i, 0) + 2, r: 15, c: glow(0xdff0ff, 0.55), t: 0 }); } if (i % 14 === 0) con.box(p[0], Y(roof) - 0.3, p[2], 0.7, wAt(e, i, 0) + 2.4, 0.6, yaw, 0x9a9b98); }
      } }
    for (const p of PILLARS) { const w = toW(p.x, p.y, 0), b = Y(p.kind ? STREET : p.z); if (p.kind || !p.s) continue; con.box(w.x, (b + Y(roof)) / 2, w.z, 0.8, 0.8, Y(roof) - b, p.rot, 0xaaaca8); for (let k = 0; k < 3; k++) std.box(w.x, b + 0.35 + k * 0.4, w.z, 0.84, 0.84, 0.2, p.rot, k % 2 ? 0x1c1c1c : 0xe0b020); }
  }

  /** Containers (kleur, maat) op één hoop per stuk stad. */
  private box40: { x: number; y: number; z: number; yaw: number; c: number; t: Timeline; l: number }[] = [];
  private harbour() {
    const paint = [0x8c2f23, 0x23495e, 0xa8501f, 0x2e5548, 0x7a7d78, 0x5a2320, 0x9b7424, 0x35404e], night = [0x20242e, 0x2a2438, 0x1c2c34, 0x33222e];
    const stack = (x: number, z: number, yaw: number, n: number, t: Timeline, y0 = Y(STREET)) => { for (let k = 0; k < n; k++) this.box40.push({ x, y: y0 + k * 2.6, z, yaw, c: t ? pick(night) : pick(paint), t, l: 12.2 }); };
    for (const t of [0, 1] as Timeline[]) { const [con, std, lit, sg] = this.kits[t]; seed = 501;
      for (const s of [-1, 1]) for (let st = NS.N5 + 25; st < NS.N8 - 10; st += 12.6) { for (let row = 0; row < 3; row++) { const n = Math.floor(range(row ? 2 : 1.6, 5.4)); const w = Math.max(wAt(main, mainAt(st), 0), wAt(main, mainAt(st), 1)) / 2 + WALL + 1.9 + row * 2.7, p = this.at(st, t, s * w), X = p.x + 900, Yy = 650 - p.z; if (rnd() < 0.08) break;
        const f = [-6, 0, 6].every((o) => [-1.25, 1.25].every((q) => { const a = X + Math.cos(p.yaw) * o - Math.sin(p.yaw) * q, b = Yy + Math.sin(p.yaw) * o + Math.cos(p.yaw) * q; return !seaAt(a, b) && wallDist(a, b, 0) > WALL + 0.4 && wallDist(a, b, 1) > WALL + 0.4; })); if (!f) break; stack(p.x, p.z, p.yaw, n, t); if (row === 0 && rnd() < 0.5) { const k = pick([0, 1, 2, 3]), side = s > 0 ? -1 : 1; this.sign(sg, k, p.x - Math.sin(p.yaw) * side * 1.26, Y(STREET) + 1.5 + 2.6 * Math.floor(rnd() * n), p.z - Math.cos(p.yaw) * side * 1.26, 5, 0.9, p.yaw + (side > 0 ? Math.PI / 2 : -Math.PI / 2), t ? glow(pick([CY, MG, AM]), 1.5) : 0xd8d6cc); } if (t && row === 0 && rnd() < 0.4) { const side = s > 0 ? -1 : 1; lit.box(p.x - Math.sin(p.yaw) * side * 1.27, Y(STREET) + n * 2.6 - 0.15, p.z - Math.cos(p.yaw) * side * 1.27, 12, 0.06, 0.1, p.yaw, glow(0x2fffc0, 2)); } } }
      // Blokken midden op de weg
      for (const p of PILLARS) if (p.kind && p.s) { const w = toW(p.x, p.y, 0); this.box40.push({ x: w.x, y: Y(STREET + (t ? 2 : 0)), z: w.z, yaw: p.rot, c: t ? 0x20242e : pick(paint), t, l: 12.2 }); if (rnd() < 0.5) this.box40.push({ x: w.x, y: Y(STREET + (t ? 2 : 0)) + 2.6, z: w.z, yaw: p.rot, c: t ? 0x2a2438 : pick(paint), t, l: 12.2 }); for (const f of [-1, 1]) (t ? lit : std).box(w.x + Math.cos(p.rot) * f * 6.3, Y(STREET + (t ? 2 : 0)) + 0.6, w.z - Math.sin(p.rot) * f * 6.3, 0.25, 2.4, 0.5, p.rot, t ? glow(AM, 2.4) : 0xe0b020); }
      // Kadekranen over de weg
      for (const [st, c] of [[NS.N6 + 40, 0xb8432c], [NS.e2 + 70, 0x3f6d94], [NS.N7 + 40, 0xb8432c], [NS.e5 + 55, 0x3f6d94]]) this.crane(st, c, t);
      // Schip aan de kade
      const hull = toW(700, 66, SEA), dk = t ? 0x171b28 : 0x3a1f1d; std.box(hull.x, hull.y + 4, hull.z, 190, 30, 11, 0, dk); std.box(hull.x - 78, hull.y + 20, hull.z, 14, 26, 24, 0, t ? 0x2a3040 : 0xd6d4cc); for (let y = 0; y < 5; y++) lit.box(hull.x - 70.9, hull.y + 14 + y * 4, hull.z, 0.1, 22, 0.9, 0, t ? glow(CY, 1.6) : new THREE.Color(0x1a2226)); seed = 88; for (let a = -4; a < 7; a++) for (let b = -4; b < 5; b++) for (let k = 0, n = Math.floor(range(2, 6)); k < n; k++) this.box40.push({ x: hull.x + a * 12.8, y: hull.y + 9.5 + k * 2.6, z: hull.z + b * 2.7, yaw: 0, c: t ? pick(night) : pick(paint), t, l: 12.2 });
      // Lage kade: meerpalen en lichtmasten
      for (let st = NS.N6 + 30; st < NS.N7; st += 34) { const q = EDGES.find((e) => e.id === 'Q6')!, p = this.at(Math.min(st, q.to - 5), 0, -7.4, q); if (!t) std.box(p.x, Y(STREET) + 0.4, p.z, 0.6, 0.6, 0.9, 0, 0x2a2c2c); }
      for (let st = NS.N5 + 30; st < NS.N8; st += 46) for (const s of [-1, 1]) { const p = this.at(st, t, s * (wAt(main, mainAt(st), t) / 2 + WALL + 0.35)); if (wallDist(p.x + 900, 650 - p.z, t) < WALL) continue; std.box(p.x, p.y + 6.5, p.z, 0.24, 0.24, 13, 0, t ? 0x2a2f3a : 0x9aa0a2); std.box(p.x, p.y + 13, p.z, 0.4, 3.2, 0.18, p.yaw, 0x70767a); lit.box(p.x, p.y + 12.88, p.z, 0.3, 3, 0.06, p.yaw, t ? glow(0xbfe8ff, 4) : glow(0xfff2dc, 2.2)); this.lamp(p, t ? glow(0x9fd6ff, 0.42) : glow(0xffe9c8, 0.16), 20, t); }
      void con;
    }
    this.containers();
  }
  private crane(st: number, c: number, t: Timeline) {
    const [, std, lit] = this.kits[t], p = this.at(st, t), o = wAt(main, p.i, t) / 2 + WALL + 1.2, y0 = Y(STREET), H = 34, C = t ? 0x2b3140 : c, f = [Math.cos(p.yaw), -Math.sin(p.yaw)], l = [-Math.sin(p.yaw), -Math.cos(p.yaw)], q = (a: number, b: number, h: number) => [p.x + f[0] * a + l[0] * b, y0 + h, p.z + f[1] * a + l[1] * b];
    for (const a of [-8, 8]) { for (const s of [-1, 1]) { std.beam(q(a, s * o, 0), q(a, s * o, H), 1.3, C); std.beam(q(a, s * o, 15), q(a, s * o * 0.1, H), 0.5, C); std.box(...(q(a, s * o, 0.6) as [number, number, number]), 3.4, 1.5, 1.2, p.yaw, 0x26282a); } std.beam(q(a, -o, 15), q(a, o, 15), 1.1, C); std.beam(q(a, -o, H), q(a, o, H), 1.3, C); std.beam(q(a, 0, H), q(a * 0.25, 0, H + 20), 0.7, C); }
    for (const s of [-1, 1]) { std.beam(q(-8, s * o, 15), q(8, s * o, 15), 0.9, C); std.beam(q(-8, s * o, H), q(8, s * o, H), 1.1, C); }
    for (const a of [-2.6, 2.6]) { std.beam(q(a, -o - 14, H + 1.6), q(a, o + 40, H + 1.6), 1.0, C, 1.7); } for (let b = -o - 12; b < o + 40; b += 7) std.beam(q(-2.6, b, H + 1.6), q(2.6, b, H + 1.6), 0.4, C); for (const b of [-o - 12, o + 36, o + 14]) std.beam(q(0, 0, H + 20), q(0, b, H + 2.4), 0.28, C);
    std.box(...(q(0, -o - 6, H + 4.5) as [number, number, number]), 6, 9, 4.4, p.yaw, t ? 0x1c212c : 0xc9c7be); std.box(...(q(0, o + 9, H - 1.4) as [number, number, number]), 2.4, 2.4, 2.6, p.yaw, 0xc9c7be); std.beam(q(0, o + 14, H), q(0, o + 14, 17), 0.1, 0x222222);
    for (const a of [-8, 8]) for (const s of [-1, 1]) { const w = q(a, s * o * 0.6, 14.3); lit.box(w[0], w[1], w[2], 0.8, 1.2, 0.16, p.yaw, glow(0xfff0d0, t ? 5 : 3)); } const r = q(0, 0, H + 20.6); lit.box(r[0], r[1], r[2], 0.6, 0.6, 0.6, 0, glow(0xff2a1a, 4)); this.lamp(p, glow(0xfff0d0, t ? 0.4 : 0.15), 24, t);
    if (t) for (const a of [-8, 8]) for (const s of [-1, 1]) lit.beam(q(a, s * (o - 0.68), 2), q(a, s * (o - 0.68), H - 2), 0.12, glow(0x2fffc0, 2.4));
  }
  private containers() {
    const tx = this.tx, mats = [0, 1].map((t) => { const m = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.25, envMapIntensity: t ? 0.5 : 1 }); m.onBeforeCompile = (s) => { s.uniforms.t_p = { value: tx.paint }; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vO; varying vec3 vOn; varying float vSd;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvO=position; vOn=normal; vSd=fract(instanceMatrix[3].x*.137+instanceMatrix[3].y*.31+instanceMatrix[3].z*.071);');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vO; varying vec3 vOn; varying float vSd; uniform sampler2D t_p;').replace('#include <map_fragment>', `float side = step(.5,abs(vOn.z)), end = step(.5,abs(vOn.x)); float u = mix(vO.x, vO.z, end); vec2 q = vec2(u*.16+vSd*7., vO.y*.3+vSd*3.); if (abs(vOn.y)>.5) q = vO.xz*.16; vec4 p = texture2D(t_p,q); float fr = max(step(6.0,abs(vO.x))*side, max(step(2.42,vO.y),1.-step(.16,vO.y))); fr = max(fr, end*step(1.1,abs(vO.z)));
        diffuseColor.rgb *= mix(.55,1.15,p.b*2.2)*(1.-.35*fr); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.13,.055,.025), p.g*.75*smoothstep(.15,.7,vSd)); float cor = (1.-fr)*(1.-step(.5,abs(vOn.y))); float ph = u*22.4; float ds = length(vViewPosition); float kf = cor*(1.-smoothstep(18.,70.,ds)); diffuseColor.rgb *= 1.-.28*kf*smoothstep(-.2,.9,sin(ph)); diffuseColor.rgb *= mix(.7,1.,smoothstep(0.,.7,vO.y));`); }; return m; });
    const g = new THREE.BoxGeometry(12.19, 2.59, 2.44).translate(0, 1.3, 0), by = new Map<string, typeof this.box40>(), M = new THREE.Matrix4(), c = new THREE.Color(); for (const b of this.box40) { const k = `${b.t}|${Math.floor(b.x / 260)}|${Math.floor(b.z / 260)}`, l = by.get(k); if (l) l.push(b); else by.set(k, [b]); }
    for (const [k, l] of by) { const im = new THREE.InstancedMesh(g, mats[+k[0]], l.length); l.forEach((b, i) => { im.setMatrixAt(i, M.makeRotationY(b.yaw).setPosition(b.x, b.y, b.z)); im.setColorAt(i, c.set(b.c).multiplyScalar(0.8 + rnd() * 0.4)); }); im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); this.sides[+k[0] as Timeline].add(im); }
  }

  private works() {
    // Present: ruwbouw, steigers, torenkraan en betonblokken. Future: magneetringen over de helling.
    const [con, std, lit, sg] = this.kits[0]; seed = 909; const put = (st: number, o: number) => this.at(st, 0, o);
    for (const [st, o, w, d, n] of [[NS.d1 + 40, 38, 26, 18, 5], [NS.d2 + 20, -40, 30, 18, 7], [NS.d3 + 40, 36, 24, 20, 4], [NS.d1 - 30, -36, 22, 16, 3]]) { const p = put(st, o), y0 = Y(STREET); for (let f = 0; f <= n; f++) { con.box(p.x, y0 + f * 3.6 + 0.15, p.z, w, d, 0.35, p.yaw, 0xb0b1ad); if (f < n) for (let a = -2; a <= 2; a++) for (const b of [-1, 0, 1]) { const u = (a * (w - 1)) / 4, v = (b * (d - 1)) / 2; con.box(p.x + Math.cos(p.yaw) * u - Math.sin(p.yaw) * v, y0 + f * 3.6 + 1.9, p.z - Math.sin(p.yaw) * u - Math.cos(p.yaw) * v, 0.5, 0.5, 3.4, p.yaw, 0xa5a6a2); } } for (let k = 0; k < 14; k++) { const u = range(-w / 2, w / 2), v = range(-d / 2, d / 2); std.box(p.x + Math.cos(p.yaw) * u - Math.sin(p.yaw) * v, y0 + n * 3.6 + 0.9, p.z - Math.sin(p.yaw) * u - Math.cos(p.yaw) * v, 0.06, 0.06, 1.5, 0, 0x6b3a22); } }
    for (const [st, o] of [[NS.d1 + 95, 26], [NS.d3 + 75, -27]]) { const p = put(st, o), H = 52, C = 0xd9a520; for (const a of [-0.9, 0.9]) for (const b of [-0.9, 0.9]) std.box(p.x + a, Y(STREET) + H / 2, p.z + b, 0.2, 0.2, H, 0, C); for (let h = 2; h < H; h += 2.6) { std.box(p.x, Y(STREET) + h, p.z, 2, 0.1, 0.1, 0, C); std.box(p.x, Y(STREET) + h, p.z, 0.1, 2, 0.1, 0, C); std.beam([p.x - 0.9, Y(STREET) + h, p.z - 0.9], [p.x + 0.9, Y(STREET) + h + 2.6, p.z - 0.9], 0.1, C); } const top = [p.x, Y(STREET) + H, p.z], a = p.yaw + 0.9, e = (l: number, h: number) => [top[0] + Math.cos(a) * l, top[1] + h, top[2] - Math.sin(a) * l]; std.beam(e(-14, 0), e(46, 0), 0.5, C); std.beam(e(0, 2), e(46, 1.2), 0.25, C); for (let l = 2; l < 45; l += 3) std.beam(e(l, 0), e(l + 1.5, 1.5), 0.12, C); std.beam(e(0, 0), e(0, 8), 0.5, C); std.beam(e(0, 8), e(40, 1.2), 0.1, 0x333333); std.beam(e(0, 8), e(-13, 0.4), 0.1, 0x333333); con.box(...(e(-12, -1.5) as [number, number, number]), 3, 2, 3, a, 0x9a9b98); lit.box(...(e(0, 8.4) as [number, number, number]), 0.5, 0.5, 0.5, 0, glow(0xff2a1a, 3)); }
    for (let st = NS.d1; st < NS.N4 - 20; st += 9) for (const s of [-1, 1]) if (rnd() < 0.55) { const w = wAt(main, mainAt(st), 0) / 2 + WALL + range(1.4, 5), p = put(st, s * w); if (wallDist(p.x + 900, 650 - p.z, 0) < WALL + 1) continue; const k = rnd(); if (k < 0.4) for (let q = 0; q < 1 + rnd() * 2; q++) con.box(p.x, Y(STREET) + 0.45 + q * 0.85, p.z, 1.9, 0.85, 0.85, p.yaw + range(-0.2, 0.2), 0xb3b4b0); else if (k < 0.7) for (let q = 0; q < 6; q++) std.box(p.x + range(-0.4, 0.4), Y(STREET) + 0.2 + q * 0.14, p.z + range(-0.4, 0.4), 5, 0.14, 0.12, p.yaw, 0x7a4a2c); else { std.box(p.x, Y(STREET) + 1, p.z, 3.2, 0.1, 2, p.yaw, 0xc9571f); this.sign(sg, 7, p.x, Y(STREET) + 1.2, p.z, 3, 0.7, p.yaw + (s > 0 ? -Math.PI / 2 : Math.PI / 2), 0xe4e0d6, false, true); } }
    { const [, st2, li2] = this.kits[1]; for (let st = NS.d1 - 20; st < NS.d3 + 40; st += 32) { const p = this.at(st, 1), r = wAt(main, p.i, 1) / 2 + 2.6, n = 22; for (let k = 0; k < n; k++) { const a0 = -0.35 + ((Math.PI + 0.7) * k) / n, a1 = -0.35 + ((Math.PI + 0.7) * (k + 1)) / n, q = (a: number, R: number) => [p.x - Math.sin(p.yaw) * Math.cos(a) * R, p.y + Math.sin(a) * R * 0.86, p.z - Math.cos(p.yaw) * Math.cos(a) * R]; st2.beam(q(a0, r), q(a1, r), 1.3, 0x2a303c, 0.7); li2.beam(q(a0, r - 0.45), q(a1, r - 0.45), 0.3, glow(AM, 2.6), 0.08); } this.lamp(p, glow(AM, 0.5), 16, 1); } }
  }

  private bridge() {
    // Present: roestige vakwerkbrug met gaten. Future: hoge skyline met bogen.
    const [, std, lit] = this.kits[0]; seed = 31; for (const s of [-1, 1]) { let a: number[] | null = null; for (let st = NS.f0 + 20, k = 0; st < NS.f4 - 10; st += 11, k++) { const o = s * (wAt(main, mainAt(st), 0) / 2 + WALL + 0.7), p = this.at(st, 0, o), b = [p.x, p.y, p.z], u = [p.x, p.y + 7.4, p.z], C = k % 5 ? 0x5d4436 : 0x4a5a58; if (rnd() < 0.86) std.beam(b, u, 0.45, C); if (a) { if (rnd() < 0.88) std.beam([a[0], a[1] + 7.4, a[2]], u, 0.55, C); if (rnd() < 0.8) std.beam(k % 2 ? a : [a[0], a[1] + 7.4, a[2]], k % 2 ? u : b, 0.36, C); std.beam([a[0], a[1] - 0.9, a[2]], [b[0], b[1] - 0.9, b[2]], 0.6, 0x5d4436, 1.3); } if (s > 0 && k % 2 === 0) { const q = this.at(st, 0, -o); std.beam(u, [q.x, q.y + 7.4, q.z], 0.4, C); } a = b; } }
    void lit; const [, s2, l2] = this.kits[1]; for (const [st, h] of [[NS.f1, 46], [NS.f3, 58]]) for (const s of [-1, 1]) { const o = wAt(main, mainAt(st), 1) / 2 + WALL + 1.6, p = this.at(st, 1, s * o), top = this.at(st, 1, s * 2); s2.beam([p.x, Y(SEA) - 2, p.z], [p.x, p.y + 4, p.z], 2.4, 0x2a303c); s2.beam([p.x, p.y + 4, p.z], [top.x, p.y + h, top.z], 2, 0x2a303c); l2.beam([p.x, p.y + 5, p.z], [top.x, p.y + h, top.z], 2.06, glow(CY, 0.9), 0.14); for (let k = 1; k < 9; k++) for (const d of [-1, 1]) { const c = this.at(st + d * k * 14, 1, s * (o - 0.6)); s2.beam([top.x, p.y + h - k * 1.6, top.z], [c.x, c.y + 0.6, c.z], 0.14, 0x9fd8e8); } }
  }

  private square() {
    // Plein: toren, tribunes met publiek en spandoeken
    seed = 17; const people: { x: number; y: number; z: number; r: number; t: Timeline }[] = [];
    for (const t of [0, 1] as Timeline[]) { const [con, std, lit, sg] = this.kits[t], p = toW(520, 1085, STREET);
      if (!t) { con.box(p.x, p.y + 24, p.z, 11, 11, 48, 0.2, 0xb59a7c); for (let k = 0; k < 4; k++) con.box(p.x, p.y + 12 + k * 11, p.z, 11.8, 11.8, 0.7, 0.2, 0xd8ccb8); for (let k = 0; k < 8; k++) con.box(p.x, p.y + 49.5 + k * 2.4, p.z, 10 - k * 1.25, 10 - k * 1.25, 2.5, 0.2, 0x4d5a5c); lit.box(p.x, p.y + 42, p.z, 11.3, 4.4, 4.4, 0.2, new THREE.Color(0xe8e2d0)); lit.box(p.x, p.y + 42, p.z, 4.4, 11.3, 4.4, 0.2, new THREE.Color(0xe8e2d0)); }
      else { std.box(p.x, p.y + 60, p.z, 10, 10, 120, 0.2, 0x1c212e); for (let k = 0; k < 7; k++) for (let a = 0; a < 28; a++) { const A0 = (a / 28) * 6.2832, A1 = ((a + 1) / 28) * 6.2832, R = 13 + Math.sin(k * 1.3) * 4, h = p.y + 26 + k * 13; if ((a + k * 5) % 9 < 7) lit.beam([p.x + Math.cos(A0) * R, h, p.z + Math.sin(A0) * R], [p.x + Math.cos(A1) * R, h, p.z + Math.sin(A1) * R], 0.45, glow(k % 2 ? MG : CY, 2.4), 0.45); } }
      for (const [a, b, s] of [[NS.h7 - 60, NS.h7 + 70, 1], [10, 130, 1], [30, 140, -1], [NS.h6, NS.h7 - 30, -1]]) for (let st = a; st < b; st += 12) { const w = wAt(main, mainAt(st), t) / 2 + WALL + 2, y0 = Y(STREET); for (let r = 0; r < 6; r++) { const q = this.at(st, t, s * (w + r * 1.05)); std.box(q.x, y0 + 0.4 + r * 0.3, q.z, 11.8, 1.05, 0.8 + r * 0.6, q.yaw, t ? 0x252a36 : 0x7d8286); for (let k = 0; k < 9; k++) if (rnd() < 0.72) { const c = this.at(st - 5 + k * 1.25 + rnd() * 0.5, t, s * (w + r * 1.05)); people.push({ x: c.x, y: y0 + 0.8 + r * 0.6, z: c.z, r: q.yaw + (s > 0 ? Math.PI : 0), t }); } } const q = this.at(st, t, s * (w - 1.35)); std.box(q.x, y0 + 1.35, q.z, 11.6, 0.08, 0.95, q.yaw, t ? 0x10131c : pick([0xb8402c, 0x1f4b66, 0xc79a2a])); this.sign(sg, pick([14, 0, 1, 2]), q.x + Math.sin(q.yaw) * s * 0.06, y0 + 1.36, q.z + Math.cos(q.yaw) * s * 0.06, 6, 0.8, q.yaw + (s > 0 ? -Math.PI / 2 : Math.PI / 2), t ? glow(pick([CY, MG]), 2) : 0xf2eee6); } }
    this.fans.push(...people.filter((_, i) => !this.q.mobile || i % 2 === 0).map((q) => ({ x: q.x, y: q.y, z: q.z, yaw: q.r, t: q.t })));
  }

  /** Borden boven de weg, ruim voor elke keuze. */
  private arrows() {
    for (const t of [0, 1] as Timeline[]) { const [, std, lit, sg] = this.kits[t], gate = (st: number, L: number, R: number, cl: number, cr: number) => { const p = this.at(st, t), w = wAt(main, p.i, t) / 2 + WALL + 0.3, f = [Math.cos(p.yaw), -Math.sin(p.yaw)], l = [-Math.sin(p.yaw), -Math.cos(p.yaw)], q = (b: number, h: number, a = 0) => [p.x + l[0] * b + f[0] * a, p.y + h, p.z + l[1] * b + f[1] * a]; for (const s of [-1, 1]) std.beam(q(s * w, -0.5), q(s * w, 8.4), 0.5, t ? 0x2a303c : 0x82888a); std.beam(q(-w, 8.2), q(w, 8.2), 0.5, t ? 0x2a303c : 0x82888a); for (const [s, n, c] of [[1, L, cl], [-1, R, cr]]) { const b = q(s * w * 0.48, 7.2); std.box(b[0], b[1], b[2], 0.2, w * 0.86, 2.1, p.yaw, t ? 0x0c0f18 : n === 11 || n === 10 ? 0x14394a : 0x1d4e7a); const k = q(s * w * 0.48, 7.2, -0.13); this.sign(sg, n, k[0], k[1], k[2], w * 0.8, w * 0.17, p.yaw + Math.PI, glow(c, t ? 2.6 : 1.4)); } if (t) lit.beam(q(-w, 8.55), q(w, 8.55), 0.12, glow(CY, 2.4)); };
      if (!t) for (const p of PORTALS) gate(p.from - 55, 5, 11, 0xf2eee6, CY); gate(NS.N1 - 30, t ? 6 : 13, t ? 2 : 13, t ? CY : 0xf2eee6, t ? MG : 0xf2eee6); }
  }

  // --- Stad --------------------------------------------------------------------
  private buildings() {
    const occ = new Uint8Array(1100 * 800), list: { x: number; y: number; w: number; d: number; yaw: number; floors: number; far: boolean }[] = []; seed = 4711;
    const test = (x: number, y: number, w: number, d: number, yaw: number, put: boolean) => { for (let a = -w / 2; a <= w / 2 + 0.01; a += 2) for (let b = -d / 2; b <= d / 2 + 0.01; b += 2) { const X = x + Math.cos(yaw) * a - Math.sin(yaw) * b, Yy = y + Math.sin(yaw) * a + Math.cos(yaw) * b, k = Math.floor((Yy + 200) / 2) * 1100 + Math.floor((X + 200) / 2); if (put) occ[k] = 1; else if (occ[k] || seaAt(X, Yy) || wallDist(X, Yy, 0) < WALL + 1.2 || wallDist(X, Yy, 1) < WALL + 1.2) return false; } return true; };
    // Plein en werf blijven open
    for (const [x, y, r] of [[520, 1085, 62], [870, 690, 48], [760, 650, 40], [640, 740, 30]]) for (let a = -r; a < r; a += 2) for (let b = -r; b < r; b += 2) if (a * a + b * b < r * r) occ[Math.floor((y + b + 200) / 2) * 1100 + Math.floor((x + a + 200) / 2)] = 1;
    for (const e of EDGES) { if (e.kind === 'portal') continue; for (const s of [-1, 1]) for (let i = 2; i < e.n - 2;) { const st = stationAt(e, i), w = range(9, 22), d = range(12, 18), zn = this.zone(e, i, 0), j = Math.min(e.n - 1, i + Math.round(w / 2 / e.step)); i += Math.max(3, Math.round((w + (rnd() < 0.1 ? 6 : 0.3)) / e.step)); if (zn === 'port' || (zn === 'bridge' && st < NS.N9) || (e.kind === 'main' && inS(st, 'c2', 'g1')) || e.section) continue; const hw = Math.max(wAt(e, j, 0), wAt(e, j, 1)) / 2 + WALL + 1.6, stand = (st > NS.h6 - 10 || st < 150) && e === main ? 8 : 0, o = s * (hw + stand + d / 2), x = e.x[j] - e.ty[j] * o, y = e.y[j] + e.tx[j] * o, yaw = Math.atan2(e.ty[j], e.tx[j]); if (test(x, y, w - 0.6, d, yaw, false)) { test(x, y, w - 0.6, d, yaw, true); list.push({ x, y, w, d, yaw, floors: Math.floor(range(4, 7.9)), far: false }); } } }
    for (let k = 0; k < 2600 && list.length < (this.q.mobile ? 420 : 640); k++) { const x = range(60, 1760), y = range(130, 1380), w = range(14, 34), d = range(14, 26), yaw = pick([0, 1.5708, 0.35]); if ((x < 1200 && y < 330) || !test(x, y, w, d, yaw, false)) continue; test(x, y, w, d, yaw, true); list.push({ x, y, w, d, yaw, floors: Math.floor(range(3, 9)), far: true }); }
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), by = new Map<string, { m: THREE.Matrix4; b: number[]; c: THREE.Color }[]>(), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const add = (t: Timeline, x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, c: number, style: number) => { const k = `${t}|${Math.floor(x / 300)}|${Math.floor(z / 300)}`, l = by.get(k) ?? []; by.set(k, l); l.push({ m: M.clone().compose(new THREE.Vector3(x, y, z), Q.setFromAxisAngle(up, yaw), new THREE.Vector3(w, h, d)), b: [w, h, d, style + rnd() * 0.98], c: new THREE.Color(c) }); };
    const brick = [0x9a5a42, 0x7d4636, 0xb08a68, 0x8c6a54, 0x6d4a40], plaster = [0xc9c1ae, 0xb7b9b4, 0xa9a08c, 0xcfc8ba, 0x9fa9a8];
    const roofK = new Kit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 })), [, st1, lit1, sg1] = this.kits[1], st0 = this.kits[0][1];
    for (const b of list) { const p = toW(b.x, b.y, STREET), h0 = b.floors * 3.3 + 1.2, br = rnd() < 0.6, c0 = pick(br ? brick : plaster);
      add(0, p.x, p.y, p.z, b.w - 0.1, h0, b.d, b.yaw, c0, br ? 0 : 1); st0.box(p.x, p.y + h0 + 0.1, p.z, b.w + 0.3, b.d + 0.5, 0.45, b.yaw, 0xbdb7aa);
      const f = [Math.cos(b.yaw), -Math.sin(b.yaw)], l = [-Math.sin(b.yaw), -Math.cos(b.yaw)], q = (a: number, s: number, h: number) => [p.x + f[0] * a + l[0] * s, p.y + h, p.z + f[1] * a + l[1] * s];
      if (b.w < 16 || rnd() < 0.35) { const rh = range(3, 5), y = h0 + 0.3, a = b.w / 2, s = b.d / 2, rc = pick([0x5b3a32, 0x3c4146, 0x6b4438]); // zadeldak met de punt naar de straat
        roofK.quad(q(-a, -s, y), q(-a, s, y), q(0, s, y + rh), q(0, -s, y + rh), rc, undefined, true); roofK.quad(q(a, s, y), q(a, -s, y), q(0, -s, y + rh), q(0, s, y + rh), rc, undefined, true); for (const e of [-s, s]) roofK.quad(q(-a, e, y), q(a, e, y), q(0, e, y + rh), q(0, e, y + rh), c0, undefined, true); if (rnd() < 0.7) { const u = q(a * 0.5, s * 0.3, y + rh * 0.7); st0.box(u[0], u[1], u[2], 0.9, 0.9, 2.2, b.yaw, 0x7d4636); } }
      else for (let k = 0; k < 3; k++) { const u = q(range(-b.w * 0.3, b.w * 0.3), range(-b.d * 0.3, b.d * 0.3), h0 + 1); st0.box(u[0], u[1], u[2], range(1.5, 4), range(1.5, 3), range(1, 2.4), b.yaw, 0x83878a); }
      // Future: hetzelfde perceel, veel hoger
      const near = !b.far, h1 = near ? range(26, 74) : range(34, 150), k1 = pick([0x1a2030, 0x141824, 0x232034, 0x1a2a34]); add(1, p.x, p.y, p.z, b.w - 0.1, h1, b.d, b.yaw, k1, 2); if (h1 > 60 && rnd() < 0.6) { const h2 = h1 * range(0.2, 0.5); add(1, p.x, p.y + h1, p.z, b.w * 0.6, h2, b.d * 0.6, b.yaw, k1, 2); lit1.box(p.x, p.y + h1 + h2 + 3, p.z, 0.5, 0.5, 0.5, 0, glow(0xff2a1a, 5)); st1.box(p.x, p.y + h1 + h2 + 1.5, p.z, 0.2, 0.2, 3, 0, 0x222222); }
      if (near && rnd() < 0.5) { const s = pick([-1, 1]), c = glow(pick([CY, MG, AM, 0x8a5cff]), 2.6); for (const e of [-1, 1]) { const u = q((s * b.w) / 2, (e * b.d) / 2, h1 * 0.5 + 2); lit1.box(u[0], u[1], u[2], 0.16, 0.16, h1 * 0.92, b.yaw, c); } }
      if (near && rnd() < 0.42) { const n = pick([0, 1, 2, 3, 4, 5, 7]), H = Math.min(h1 * 0.6, range(12, 24)), W = H / 6.4, c = pick([CY, MG, AM, 0xff4fc0]); for (const e of [-1, 1]) { const u = q(b.w * 0.28, e * (b.d / 2 + W / 2 + 0.4), H / 2 + range(5, 12)); st1.box(u[0], u[1], u[2], 0.5, W + 0.3, H + 0.6, b.yaw, 0x0d0f18); for (const g of [-1, 1]) this.sign(sg1, n, u[0] + f[0] * g * 0.3, u[1], u[2] + f[1] * g * 0.3, W, H, b.yaw + (g > 0 ? 0 : Math.PI), glow(c, 2.8), true); this.lamps.push({ x: u[0] + 900, y: 650 - u[2], z: STREET + 4, r: 22, c: glow(c, 0.55), t: 1 }); } } }
    // Tegen de gevel: in het heden eindigt de weg achter de beginscheur op een gebouw, in de andere tijd staat er een toren over de weg achter de eindscheur
    const slab = (t: Timeline, x: number, y: number, dir: number, off: number, d: number, h: number, c: number, style: number) => {
      const f = [Math.cos(dir), Math.sin(dir)], at = (a: number, s: number) => [x + f[0] * a - f[1] * s, y + f[1] * a + f[0] * s], ok = (s: number) => { for (let a = off; a <= off + d; a += 2) { const [X, Yy] = at(a, s); if (wallDist(X, Yy, t) < WALL + 0.6 && Math.abs(s) > 5) return false; } return true; };
      let l = -6, r = 6; if (t) { l = -30; r = 30; } else { while (l > -26 && ok(l - 2)) l -= 2; while (r < 26 && ok(r + 2)) r += 2; }
      const [X, Yy] = at(off + d / 2, (l + r) / 2), p = toW(X, Yy, t ? STREET - 8 : STREET), w = r - l, yaw = dir + Math.PI / 2; add(t, p.x, p.y, p.z, w, h, d, yaw, c, style); return { p: p.clone(), w, yaw };
    };
    TRACK.rifts.forEach((b, k) => { const e = edgeById.get(b.lane)!, i = e.cut! - 2, yaw = Math.atan2(e.ty[i], e.tx[i]), g = slab(0, e.x[i], e.y[i], yaw, 10.5, 16, [30, 34, 27][k % 3], [0x9a5a42, 0xb7b9b4, 0x7d4636][k % 3], k % 3 === 1 ? 1 : 0); st0.box(g.p.x, g.p.y + [30, 34, 27][k % 3] + 0.2, g.p.z, g.w + 0.6, 16.8, 0.6, g.yaw, 0xbdb7aa);
      const o = mainAt(b.out), q = slab(1, main.x[o], main.y[o], Math.atan2(main.ty[o], main.tx[o]), 7, 20, 96, 0x1a2030, 2); for (const s of [-1, 1]) lit1.box(q.p.x + Math.cos(q.yaw) * s * 30, q.p.y + 48, q.p.z - Math.sin(q.yaw) * s * 30, 0.3, 20.4, 92, q.yaw, glow([CY, MG, AM][k % 3], 2.6)); });
    // Straatlantaarns
    for (let st = 20; st < main.to; st += 38) { const z = this.zone(main, mainAt(st), 0); if (z !== 'city') continue; for (const t of [0, 1] as Timeline[]) { const s = Math.floor(st / 38) % 2 ? 1 : -1, [, sd, li] = this.kits[t], p = this.at(st, t, s * (wAt(main, mainAt(st), t) / 2 + WALL + 0.7)), i = this.at(st, t, s * (wAt(main, mainAt(st), t) / 2 - 1.6)); if (wallDist(p.x + 900, 650 - p.z, t) < WALL) continue; sd.box(p.x, p.y + 4, p.z, 0.18, 0.18, 9, 0, t ? 0x2a303c : 0x4c5254); sd.beam([p.x, p.y + 8.4, p.z], [i.x, i.y + 8.9, i.z], 0.14, t ? 0x2a303c : 0x4c5254); li.box(i.x, i.y + 8.8, i.z, 1.1, 0.4, 0.1, p.yaw, t ? glow(0xcfefff, 5) : glow(0xfff0d8, 1.1)); if (t) this.lamp(i, glow(0xa8dcff, 0.42), 15, 1); } }
    roofK.build(this.sides[0]);
    const mat = this.facade(); for (const [k, l] of by) { const t = +k[0] as Timeline, g = box.clone(), im = new THREE.InstancedMesh(g, mat[t], l.length); g.setAttribute('aB', new THREE.InstancedBufferAttribute(new Float32Array(l.flatMap((q) => q.b)), 4)); l.forEach((q, i) => { im.setMatrixAt(i, q.m); im.setColorAt(i, q.c); }); im.castShadow = im.receiveShadow = !t; im.computeBoundingSphere(); this.sides[t].add(im); }
  }
  /** Gevels: ramen, plinten en licht komen uit de shader, dus elk blok kost bijna niets. */
  private facade() {
    return ([0, 1] as Timeline[]).map((t) => { const m = new THREE.MeshStandardMaterial({ roughness: 0.8 }), tx = this.tx; m.defines = { FUT: t }; m.onBeforeCompile = (s) => {
      s.uniforms.t_b = { value: tx.brick }; s.uniforms.t_c = { value: tx.concrete }; Object.assign(s.uniforms, this.uni);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aB; varying vec4 vB; varying vec3 vL; varying vec3 vLn;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvB=aB; vL=position*aB.xyz; vLn=normal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec4 vB; varying vec3 vL; varying vec3 vLn; uniform sampler2D t_b, t_c; uniform float uTime; ${NOISE} float bR, bM; vec3 bE;`)
        .replace('#include <map_fragment>', `bR=.85; bM=0.; bE=vec3(0.); if (abs(vLn.y)<.5) { float sx = step(.5,abs(vLn.x)); float W = mix(vB.x,vB.z,sx); float u = mix(vL.x*sign(vLn.z),-vL.z*sign(vLn.x),sx)+W*.5, v = vL.y; float sd = floor(fract(vB.w)*997.+.5)*.37+sx*13.+floor(sign(vLn.x+vLn.z)+.5)*5.;
        #if FUT == 0
          float st = floor(vB.w); float n = max(2.,floor(W/2.9)); float cw = W/n; float fu = fract(u/cw), iu = floor(u/cw); float g = step(v,4.); float fv = g>.5 ? v/4. : fract((v-4.)/3.3), iv = g>.5 ? -1. : floor((v-4.)/3.3);
          vec2 q = vec2(u,v)*.42; vec3 wall = mix(texture2D(t_b,q).rgb*1.5*diffuseColor.rgb/vec3(.62,.36,.26)*.55, diffuseColor.rgb*(.72+.5*texture2D(t_c,vec2(u,v)*.12).g), st);
          float a = g>.5 ? .08 : .27, b = 1.-a, lo = g>.5 ? .10 : .20, hi = g>.5 ? .80 : .80; float px = max(fwidth(u)/cw,.002), py = max(fwidth(v)/3.3,.002);
          float win = smoothstep(a-px,a+px,fu)*smoothstep(b+px,b-px,fu)*smoothstep(lo-py,lo+py,fv)*smoothstep(hi+py,hi-py,fv); win *= step(v, vB.y-.9);
          float m1 = abs(fu-.5)*cw, fr = 1.-smoothstep(.035,.055,m1); fr = max(fr, 1.-smoothstep(.06,.09,min(fu-a,b-fu)*cw)); fr = max(fr, 1.-smoothstep(.06,.09,min(fv-lo,hi-fv)*3.3)); fr = max(fr, (1.-smoothstep(.03,.05,abs(fv-.62)*3.3))*(1.-g));
          float r = hs(vec2(iu,iv)+sd); vec3 gl = mix(vec3(.02,.026,.03), vec3(.30,.27,.22)*(.6+.5*fv), step(.62,r)*step(.5,fract(r*7.))*.55); float shade = smoothstep(hi-.22,hi,fv); 
          vec3 w = mix(gl*(1.-.6*shade), mix(vec3(.62,.6,.55),vec3(.16,.17,.16),step(.6,hs(vec2(sd)))), fr*.9);
          float sill = smoothstep(lo-.075,lo-.06,fv)*smoothstep(lo,lo-.012,fv)*step(a-.03,fu)*step(fu,b+.03); wall = mix(wall, vec3(.5,.48,.44), sill*(1.-g)); wall *= 1.-.35*smoothstep(hi+.07,hi,fv)*step(hi,fv)*step(a,fu)*step(fu,b);
          float band = smoothstep(.12,.08,abs(v-4.05)); wall = mix(wall, vec3(.45,.44,.41), band); wall *= mix(.62,1.,smoothstep(0.,1.6,v))*(1.-.3*smoothstep(vB.y-1.8,vB.y,v))*(.82+.3*ns(vec2(u*.7,v*.12)+sd));
          diffuseColor.rgb = mix(wall, w, win); bR = mix(.85,.12,win*(1.-fr)); bE = win*(1.-fr)*step(.9,fract(r*13.))*vec3(1.,.66,.34)*.35*(g>.5?2.2:1.);
        #else
          float cw = 3.1, fh = 3.6; float fu = fract(u/cw), fv = fract(v/fh); vec2 id = vec2(floor(u/cw),floor(v/fh)); float px = max(fwidth(u)/cw,.002), py = max(fwidth(v)/fh,.002);
          float win = smoothstep(.09,.09+px,fu)*smoothstep(.92,.92-px,fu)*smoothstep(.17,.17+py,fv)*smoothstep(.93,.93-py,fv); float r = hs(id+sd), blk = hs(vec2(floor(id.x/4.),id.y)+sd+4.); float on = step(r*.55+blk*.45, .36);
          vec3 col = mix(vec3(1.,.63,.30), vec3(.5,.8,1.), step(.62,hs(id*1.7+sd))); float inner = (.35+.8*fv)*(.5+.9*ns(vec2(u,v)*1.3))*pow(hs(id+sd*2.),1.3);
          bE = win*on*col*inner*2.1; float base = step(v,5.); bE = mix(bE, (hs(vec2(floor(u/6.),3.)+sd)>.6 ? mix(vec3(.05,.6,.9),vec3(.9,.08,.45),step(.5,hs(vec2(floor(u/6.),sd)))) : vec3(1.,.72,.45))*step(.35,hs(vec2(floor(u/6.),9.)+sd))*step(.09,fract(u/1.5))*step(.08,fract(u/6.))*smoothstep(.5,.6,v)*step(v,3.4)*(.10+.5*ns(vec2(u*1.7,v*2.3))*smoothstep(3.6,1.,v)), base);
          float ln = step(.93,hs(vec2(id.y,sd)))*smoothstep(.05,.03,fv); bE += ln*mix(vec3(.1,.8,1.1),vec3(1.1,.12,.6),step(.5,hs(vec2(sd,7.))))*1.6;
          diffuseColor.rgb = mix(diffuseColor.rgb*.8, vec3(.012,.016,.024), win); bR = mix(.5,.1,win); bM = .3;
        #endif
        } else { diffuseColor.rgb = vec3(FUT==1?.02:.2); }`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = bR;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = bM;').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += bE;');
    }; m.customProgramCacheKey = () => 'gevel' + t; return m; });
  }
  /** Verre stad rondom, achter de rijdbare kaart. */
  private skyline() {
    seed = 99; const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), mats = this.facade(), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (const t of [0, 1] as Timeline[]) { const n = t ? 330 : 260, im = new THREE.InstancedMesh(g.clone(), mats[t], n), b = new Float32Array(n * 4), c = new THREE.Color(), lit = this.kits[1][2]; for (let i = 0; i < n; i++) { let a = rnd() * 6.283; if (Math.sin(a) > 0.55) a += 3.14; const R = range(1080, t ? 2300 : 1700), w = range(24, t ? 60 : 50), d = range(20, 50), h = t ? (rnd() < 0.3 ? range(180, 430) : range(60, 190)) : rnd() < 0.08 ? range(50, 90) : range(12, 34), x = Math.cos(a) * R, z = Math.sin(a) * R * 0.85; im.setMatrixAt(i, M.compose(new THREE.Vector3(x, Y(1496), z), Q.setFromAxisAngle(up, rnd() * 3), new THREE.Vector3(w, h, d))); im.setColorAt(i, c.set(t ? 0x161b28 : pick([0x8d857a, 0x8a5a48, 0x979a98]))); b.set([w, h, d, (t ? 2 : 1) + rnd() * 0.98], i * 4); if (t && h > 180) { lit.box(x, Y(1496) + h + 3, z, 3, 3, 3, 0, glow(0xff2a1a, 5)); if (rnd() < 0.5) lit.box(x, Y(1496) + h * 0.55, z, w * 1.02, 1.4, h * 0.7, 0, glow(pick([CY, MG]), 1.4)); } } im.geometry.setAttribute('aB', new THREE.InstancedBufferAttribute(b, 4)); im.frustumCulled = false; this.sides[t].add(im); }
  }

  /** Losse spullen die je omver rijdt: kegels, vaten, kisten, schotten. */
  private props() {
    seed = 1234; const spots: [number, number, number, Timeline][] = []; // soort, station, zijwaarts, tijdlijn
    const row = (k: number, t: Timeline, a: number, n: number, gap: number, o: number, d = 0) => { for (let i = 0; i < n; i++) spots.push([k, a + i * gap, o + i * d, t]); };
    for (const t of [0, 1] as Timeline[]) for (let st = 60; st < main.to - 40; st += 17) { if (rnd() > 0.5) continue; const i = mainAt(st), hw = wAt(main, i, t) / 2, zn = this.zone(main, i, t), s = rnd() < 0.5 ? -1 : 1, near = PORTALS.some((p) => st > p.from - 30 && st < p.to + 10); if (near) continue; const k = zn === 'work' ? pick([0, 2, 3, 1]) : zn === 'port' ? pick([1, 2, 2]) : zn === 'park' ? pick([0, 3]) : pick([0, 3, 1]); const n = 1 + ((rnd() * 4) | 0); row(k, t, st, n, k === 0 ? 2.2 : 1.6, s * (hw - range(0.4, 1.8)), rnd() < 0.3 ? -s * 0.5 : 0); }
    for (const t of [0, 1] as Timeline[]) for (const st of [NS.d1 + 78, NS.e2 - 30, NS.h2 + 40, NS.a2 + 30]) for (let k = -2; k <= 2; k++) spots.push([t ? 1 : 3, st, k * 2.3, t]); // dwars over de weg: gewoon doorheen
    const wood = new THREE.MeshStandardMaterial({ color: 0x9a7348, roughness: 0.9 }), or = new THREE.MeshStandardMaterial({ color: 0xe2561c, roughness: 0.6 }), wh = new THREE.MeshStandardMaterial({ color: 0xe6e2d8, roughness: 0.7 }), bl = new THREE.MeshStandardMaterial({ color: 0x2a5c86, roughness: 0.4, metalness: 0.5 });
    const G: [THREE.BufferGeometry, THREE.Material, THREE.Material][][] = [
      [[new THREE.ConeGeometry(0.2, 0.75, 10).translate(0, 0.4, 0), or, this.steel], [new THREE.CylinderGeometry(0.105, 0.14, 0.14, 10).translate(0, 0.42, 0), wh, this.cyan]],
      [[new THREE.CylinderGeometry(0.3, 0.3, 0.9, 12).translate(0, 0.45, 0), bl, this.steel], [new THREE.CylinderGeometry(0.31, 0.31, 0.08, 12).translate(0, 0.62, 0), wh, this.amber]],
      [[new THREE.BoxGeometry(1, 0.9, 1).translate(0, 0.45, 0), wood, this.steel], [new THREE.BoxGeometry(1.04, 0.1, 1.04).translate(0, 0.72, 0), this.wood, this.cyan]],
      [[new THREE.BoxGeometry(1.9, 0.28, 0.06).translate(0, 0.85, 0), wh, this.steel], [new THREE.BoxGeometry(1.9, 0.12, 0.07).translate(0, 0.85, 0), or, new THREE.MeshBasicMaterial({ color: glow(MG, 2) })], [new THREE.BoxGeometry(0.08, 0.95, 0.5).translate(0.75, 0.47, 0), this.wood, this.steel], [new THREE.BoxGeometry(0.08, 0.95, 0.5).translate(-0.75, 0.47, 0), this.wood, this.steel]]];
    const M = new THREE.Matrix4(); for (const t of [0, 1] as Timeline[]) for (let k = 0; k < 4; k++) { const l = spots.filter((s) => s[0] === k && s[3] === t).map((s) => { const p = this.at(s[1], t, s[2]); return { p, l: { x: p.x + 900, y: 650 - p.z, z: p.y + 1490, at: [] as [THREE.InstancedMesh, number, THREE.Matrix4][], t: 0, ax: new THREE.Vector3(), tree: false, tl: t } }; }); if (!l.length) continue;
      for (const [g, a, b] of G[k]) { const im = new THREE.InstancedMesh(g, t ? b : a, l.length); l.forEach((q, i) => { M.makeRotationY(q.p.yaw + Math.PI / 2).setPosition(q.p.x, q.p.y, q.p.z); im.setMatrixAt(i, M); q.l.at.push([im, i, M.clone()]); }); im.castShadow = !t; im.frustumCulled = false; this.small.push(im); this.sides[t].add(im); } l.forEach((q) => this.addLoose(q.l)); }
  }

  private fans: Fan[] = [];
  /** Volk achter de vangrail, geparkeerd verkeer in de haven, meeuwen, een helikopter en stromen luchtverkeer. */
  private bustle() {
    seed = 3131; const L = this.life, m = this.q.mobile, white = new THREE.Color(2.2, 2.3, 2.5), cy = glow(CY, 2.4), mg = glow(MG, 2.4), am = glow(AM, 2.4);
    for (const t of [0, 1] as Timeline[]) for (const e of EDGES) { if (e.kind === 'portal' || (e.only !== undefined && e.only !== t)) continue; for (const s of [-1, 1]) this.runs(e, t, s, (i0, i1) => { let busy = 0; for (let g = (i0 + 4) * 2; g < (i1 - 4) * 2; g++) { const i = g >> 1; if (g % 60 === 0) busy = rnd() < 0.72 ? 0.85 : 0.15; const o = s * (wAt(e, i, t) / 2 + WALL + (g % 2 ? 1.35 : 0.8) + rnd() * 0.15), x = e.x[i] - e.ty[i] * o, y = e.y[i] + e.tx[i] * o, z = zAt(e, i, t); if (rnd() > busy * (m ? 0.35 : 0.85) || Math.abs(z - STREET) > 0.35 || seaAt(x, y) || wallDist(x, y, t) < WALL + 0.6) continue; this.fans.push({ x: x - 900, y: Y(STREET), z: 650 - y, yaw: Math.atan2(e.ty[i], e.tx[i]) + (s > 0 ? Math.PI : 0) + (rnd() - 0.5) * 0.8, t }); } }); }
    L.people(this.fans, [[0xb8402c, 0x2a5a86, 0xd8d2c4, 0xd0982a, 0x3f6f4c, 0x3a3f48, 0x7a4676, 0x8a8f94], [0x2a2f44, 0x43285a, 0x1f5a66, 0x7a2450, 0x9aa4c0, 0x20242e]]); L.chase(0x1f4b66);
    for (const [x, y, z, r] of [[760, 140, 1540, 80], [1400, 330, 1550, 90], [520, 1085, 1548, 45]]) { const p = toW(x, y, z); L.birds(0, p.x, p.y, p.z, r, m ? 16 : 34, 0xe9ecee); }
    // Vliegende auto's: boven de baan uit, dwars door de straten en hoog tussen de torens
    const line = (a: number, b: number, o: number, h: number, back: boolean) => { const p: THREE.Vector3[] = []; for (let st = a; st < b; st += 60) { const q = this.at((st + main.to) % main.to, 1, o); p.push(new THREE.Vector3(q.x, q.y + h, q.z)); } return back ? p.reverse() : p; };
    for (const [a, b, o, h, k] of [[40, main.to * 0.33, 5, 17, 0], [40, main.to * 0.33, -5, 22, 1], [main.to * 0.33, main.to * 0.62, -4, 19, 0], [main.to * 0.62, main.to - 60, 5, 18, 0], [main.to * 0.62, main.to - 60, -5, 24, 1]]) L.traffic(1, line(a, b, o, h, !!k), m ? 16 : 34, 27 + k * 8, k ? [mg, white, am] : [cy, white, mg], 1.15, 3);
    const V = (x: number, y: number, z: number) => toW(x, y, z).clone(); for (const [p, n, v] of [[[V(-100, 780, 1590), V(500, 800, 1575), V(1000, 760, 1585), V(1900, 820, 1600)], 44, 42], [[V(1700, 1350, 1610), V(1300, 1000, 1590), V(900, 850, 1595), V(300, 300, 1620)], 40, 36], [[V(900, 1500, 1580), V(880, 1000, 1570), V(1000, 500, 1590), V(1050, -100, 1610)], 40, 39]] as [THREE.Vector3[], number, number][]) for (const s of [0, 1]) L.traffic(1, s ? p.map((q) => q.clone().add(new THREE.Vector3(9, 7, 9))).reverse() : p, m ? n / 2 : n, v, [cy, white, am, mg], 1.7, 6);
    // Heden: vlaggetjes tussen de gevels en vaandels aan de muren. Toekomst: lichtslingers en zwevende reclame.
    { const [, st0, , sg0] = this.kits[0], [, , li1, sg1] = this.kits[1], flags = new Kit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), false), fc = [0xc8402c, 0xe0a82e, 0x2f6fa8, 0xe8e2d4, 0x3f7a4c];
      for (let st = 70; st < main.to - 60; st += 27 + rnd() * 14) for (const t of [0, 1] as Timeline[]) { const i = mainAt(st), z = zAt(main, i, t), zn = this.zone(main, i, t); if ((zn !== 'city' && !(t && zn === 'work')) || PORTALS.some((p) => st > p.from - 75 && st < p.to + 10)) continue; const w = wAt(main, i, t) / 2 + WALL + 1.4, sk = (rnd() - 0.5) * 9, h0 = t ? 11 + rnd() * 6 : 8.5 + rnd() * 2.5, a = this.at(st + sk, t, w), b = this.at(st - sk, t, -w), n = Math.round(w * 2 / 1.25), P = (u: number) => [a.x + (b.x - a.x) * u, Y(z) + h0 - Math.sin(Math.PI * u) * 2.1, a.z + (b.z - a.z) * u];
        for (let k = 0; k < n; k++) { const p = P(k / n), q = P((k + 1) / n); if (t) { li1.box(p[0], p[1], p[2], 0.22, 0.22, 0.3, 0, glow([CY, MG, AM][k % 3], 2.6)); if (k % 4 === 0) li1.beam(p, P(Math.min(1, (k + 4) / n)), 0.03, glow(0x4a5a80, 0.8)); } else { st0.beam(p, q, 0.03, 0x33363a); const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2 - 0.85, (p[2] + q[2]) / 2]; flags.quad([p[0], p[1], p[2]], m, m, [q[0], q[1], q[2]], fc[k % 5]); } }
        if (!t && w < 17) for (const s of [-1, 1]) { const u = this.at(st + 9, 0, s * (w - 0.1)), n2 = [Math.sin(u.yaw) * s, Math.cos(u.yaw) * s], c = fc[(st | 0) % 5]; st0.box(u.x + n2[0] * 0.7, Y(z) + 7.4, u.z + n2[1] * 0.7, 0.08, 1.7, 0.08, u.yaw, 0x4c5254); flags.quad([u.x + n2[0] * 1.5, Y(z) + 7.3, u.z + n2[1] * 1.5], [u.x + n2[0] * 0.2, Y(z) + 7.3, u.z + n2[1] * 0.2], [u.x + n2[0] * 0.2, Y(z) + 3.9, u.z + n2[1] * 0.2], [u.x + n2[0] * 1.5, Y(z) + 3.9, u.z + n2[1] * 1.5], c); }
        if (t && rnd() < 0.4) { const s = rnd() < 0.5 ? -1 : 1, u = this.at(st + 12, 1, s * (w - 4)); this.sign(sg1, pick([0, 1, 2, 3]), u.x, Y(z) + 8.5, u.z, 9, 2.1, u.yaw + Math.PI, glow(pick([CY, MG, AM]), 2.4)); } } void sg0; flags.build(this.sides[0]); }
    this.small.push(...L.meshes);
    // Reclameluchtschip boven het plein
    const [, std, lit] = this.kits[1], b = V(700, 1130, 1562); void std; for (let k = 0; k < 12; k++) lit.box(b.x - 26 + k * 4.7, b.y - 5.2, b.z, 2.6, 7, 0.3, 0, k % 2 ? mg : cy);
    const H = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 14).scale(38, 7, 9), new THREE.MeshStandardMaterial({ color: 0x2a2f42, roughness: 0.35, metalness: 0.6 })); H.position.copy(b); this.sides[1].add(H); for (const s of [-1, 1]) { const l = label('RIFTLINE', s > 0 ? '#6fe6ff' : '#ff6fc8', 46); l.position.set(b.x, b.y + 0.5, b.z + s * 9.3); if (s < 0) l.rotation.y = Math.PI; this.sides[1].add(l); }
  }

  private rainfall() {
    const n = this.q.mobile ? 700 : 1700, p = new Float32Array(n * 6), a = new Float32Array(n * 2); for (let i = 0; i < n; i++) { const x = rnd(), y = rnd(), z = rnd(); p.set([x, y, z, x, y, z], i * 6); a[i * 2 + 1] = 1; } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aE', new THREE.BufferAttribute(a, 1));
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...this.uni, ...this.rainU }, vertexShader: 'attribute float aE; varying float vA; uniform float uTime; uniform vec3 uCam; void main(){ vec3 B=vec3(44.,26.,44.); vec3 p=position*B+vec3(3.,-27.-6.*fract(position.x*91.),1.5)*uTime; p=mod(p-uCam,B)-B*.5+uCam; p+=aE*vec3(-.07,.85,-.04); vA=(1.-aE)*smoothstep(1.5,5.,distance(p,cameraPosition)); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }', fragmentShader: 'varying float vA; uniform float uA; void main(){ gl_FragColor=vec4(vec3(.62,.74,.95)*uA*vA,1.); }' });
    this.rain = new THREE.LineSegments(g, m); this.rain.frustumCulled = false; this.group.add(this.rain);
  }
  update(cam: THREE.Vector3, t: Timeline, dt: number) {
    super.update(cam, t, dt); this.rainU.uCam.value.copy(cam); const x = cam.x + 900, y = 650 - cam.z, in_ = t === 0 && cam.y < Y(1498.4) && !seaAt(x, y) ? 1 : 0; this.indoor += (in_ - this.indoor) * (dt ? 1 - Math.exp(-dt * 5) : 1); this.wet(t);
  }
  private wet(t: Timeline) { this.rainU.uA.value = (t ? 0.42 : 0.07) * (1 - this.indoor); }
  view(cam: THREE.Vector3, t: Timeline, through = false) { super.view(cam, t, through); this.ref.uRefK.value = through ? 0 : 1; if (this.rain) this.wet(t); }
}

/** Letterkaart: links twee kolommen liggend, rechts twee rijen staand. */
function signMaterial() {
  const c = document.createElement('canvas'); c.width = c.height = 2048; const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; const F = '"Barlow Condensed","Arial Narrow",Arial,sans-serif';
  SIGNS.forEach((s, i) => { x.font = `800 150px ${F}`; x.fillText(s, (i % 2) * 512 + 256, Math.floor(i / 2) * 256 + 132, 480); const w = s.replace(/[◀▶]/g, '').trim(), H = 1024 / Math.max(6, w.length + 0.6); x.font = `800 ${Math.min(128, H * 0.95)}px ${F}`; [...w].forEach((q, k) => x.fillText(q, 1024 + (i % 8) * 128 + 64, (i < 8 ? 0 : 1024) + 512 + (k - (w.length - 1) / 2) * H, 118)); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return new THREE.MeshBasicMaterial({ map: t, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
}
function nightSky() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const x = c.getContext('2d')!, g = x.createLinearGradient(0, 0, 0, 512); g.addColorStop(0, '#06060f'); g.addColorStop(0.3, '#0b0f1c'); g.addColorStop(0.44, '#161d35'); g.addColorStop(0.5, '#2b3552'); g.addColorStop(0.53, '#121728'); g.addColorStop(1, '#07070d'); x.fillStyle = g; x.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 130; i++) { const a = rnd() * 1024, b = 40 + rnd() * 215, r = 40 + rnd() * 120, k = b / 260, q = x.createRadialGradient(a, b, 0, a, b, r); q.addColorStop(0, `rgba(${52 + 50 * k},${62 + 44 * k},${88 + 50 * k},.12)`); q.addColorStop(1, 'rgba(40,30,80,0)'); x.fillStyle = q; for (const o of [-1024, 0, 1024]) { x.save(); x.translate(o, 0); x.fillRect(a - r, b - r * 0.5, r * 2, r); x.restore(); } }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping; return t;
}
/** Kleine lichtkamer voor de weerkaatsing op lak en glas in de neonstad. */
function neonRoom() {
  const s = new THREE.Scene(); s.background = new THREE.Color(0x0c0c1c); const P = (x: number, y: number, z: number, w: number, h: number, c: number, k: number) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: glow(c, k), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
  P(9, 2, 3, 1.2, 9, CY, 5); P(-9, 3, -2, 1.4, 8, MG, 5); P(4, 2, -9, 6, 0.8, AM, 4); P(-5, 1.5, 9, 7, 0.7, CY, 4); P(0, 10, 0, 9, 1.2, 0xbfd8ff, 3); P(6, 6, -6, 2, 5, 0x6a5cff, 2.5); P(-7, 5, 6, 2.5, 4, 0xffc890, 2); P(0, -8, 0, 30, 30, 0x101020, 1); return s;
}
