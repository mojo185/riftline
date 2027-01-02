import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EDGES, J8_GAP, J8_LIP, TRACK, edgeById, exists, main, wAt, zAt, type Timeline } from './track';
import { CELL, FIELD, NX, NY, X0, Y0, fbm, height, ridged, river, sstep } from './terrain';
import { MARKERS, ROCKS, TREES, bendy, type Prop } from './scatter';
import { blockers, type Car } from './sim';
import { isOpen, type Section } from './sections';
import { Life } from './life';
import { Kit } from './kit';

/** Licht en lucht per tijdlijn. */
export interface Look { sun: THREE.Vector3; col: number; pow: number; env: number; bg: number; fog: number; dens: number; exp: number; head: number; noShadow?: boolean }

/** Baancoördinaten (Z omhoog) naar Three.js (Y omhoog). */
export const toW = (x: number, y: number, z: number, v = new THREE.Vector3()) => v.set(x - 900, z - 1490, 650 - y);
export const yawToW = (yaw: number) => yaw + Math.PI / 2; // neus van de modellen wijst naar +Z

export interface Quality { mobile: boolean; shadow: number; trees: number; lod: number; particles: number }
export const A = import.meta.env.BASE_URL + 'assets/';

/** Paaltje of jong boompje dat je omver kunt rijden. Alleen beeld, dus elk toestel rekent het zelf uit. */
export interface Loose { x: number; y: number; z: number; at: [THREE.InstancedMesh, number, THREE.Matrix4][]; t: number; ax: THREE.Vector3; tree: boolean; /** Alleen in deze tijdlijn; vliegt weg in plaats van om te vallen. */ tl?: Timeline; o?: THREE.Vector3; v?: THREE.Vector3; w?: number; spin?: number }

export class World {
  protected loose = new Map<number, Loose[]>(); private falling: Loose[] = []; private felled: Loose[] = [];
  protected addLoose(l: Loose) { const k = Math.floor(l.x / 10) * 4096 + Math.floor(l.y / 10), g = this.loose.get(k); if (g) g.push(l); else this.loose.set(k, [l]); }
  group = new THREE.Group();
  sides: [THREE.Group, THREE.Group] = [new THREE.Group(), new THREE.Group()];
  uni = { uFuture: { value: 0 }, uTime: { value: 0 }, uPast: { value: 0 } };
  /** Race naar het verleden: kant 1 toont 1960 in plaats van de toekomst. */ protected past = !!TRACK.past;
  protected chunks: { mesh: [THREE.Mesh, THREE.Mesh]; c: THREE.Vector3; geo: [THREE.BufferGeometry[], THREE.BufferGeometry[]] }[] = [];
  protected forests: { m: THREE.InstancedMesh; c: THREE.Vector3; all: number; few: number }[] = [];
  protected barriers = new Map<string, THREE.Group>();
  protected anchors = new Map<string, { root: THREE.Group; lines: THREE.Mesh[] }>();
  sky: [THREE.Texture, THREE.Texture] = [null!, null!];
  env: [THREE.Texture, THREE.Texture] = [null!, null!];
  protected rocks: THREE.Mesh[] = [];
  protected conc!: THREE.MeshStandardMaterial;
  protected steel = new THREE.MeshStandardMaterial({ color: 0x23272c, roughness: 0.42, metalness: 0.8 });
  protected rust = new THREE.MeshStandardMaterial({ color: 0x6a4a35, roughness: 0.85, metalness: 0.35 });
  protected wood = new THREE.MeshStandardMaterial({ color: 0x5b4a38, roughness: 0.95 });
  readonly cyan = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 1.7, 2.3) });
  readonly amber = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.0, 0.25) });

  /** Present: laag, warm licht door ochtendnevel. Future: poolnacht met maan en noorderlicht. */
  look: [Look, Look] = [
    { sun: new THREE.Vector3(0.61, 0.44, 0.66).normalize(), col: 0xffd9a8, pow: 4.2, env: 0.62, bg: 0.8, fog: 0xb7b9b4, dens: 0.00052, exp: 0.92, head: 0 },
    { sun: new THREE.Vector3(0.74, 0.42, 0.55).normalize(), col: 0xb4ccff, pow: 3.2, env: 1.7, bg: 0.95, fog: 0x1b2f49, dens: 0.0008, exp: 1.12, head: 1 },
  ];
  /** Wagens in beeld; verre wagens hoeven niet in de spiegel. */ cars: THREE.Object3D[] = [];
  /** 0 = buiten, 1 = onder een dak. */ indoor = 0;
  protected life = new Life(this.sides, this.uni, false); /** Klein spul dat op een telefoon niet door een scheur getekend wordt. */ get extras() { return this.life.meshes; } get cheer() { return this.life.cheer; }
  dispose() { this.group.removeFromParent(); this.group.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; m.geometry.dispose(); for (const q of Array.isArray(m.material) ? m.material : [m.material]) { for (const v of Object.values(q)) if (v instanceof THREE.Texture) v.dispose(); q.dispose(); } }); this.sky.forEach((t) => t?.dispose()); this.env.forEach((t) => t?.dispose()); }
  /** Spiegelbeeld voor nat wegdek; alleen in de stad. */
  reflect(_r: THREE.WebGLRenderer, _s: THREE.Scene, _c: THREE.PerspectiveCamera, _me: Car) {}
  /** Botst een wagen op puin dat een route verspert, dan is dit het puin. */
  protected rubble(k: number, n: number): THREE.Mesh { const src = this.rocks[(k + n) % 2], r = new THREE.Mesh(src.geometry, src.material); r.scale.setScalar(1.35 - n * 0.35); return r; }
  constructor(protected q: Quality) { this.group.add(...this.sides); this.life = new Life(this.sides, this.uni, q.mobile);
    if (this.past) { this.steel.color.set(0x3f6f55); this.steel.metalness = 0.1; this.steel.roughness = 0.6; this.cyan.color.setRGB(0.92, 0.84, 0.64); this.look[1] = { sun: new THREE.Vector3(-0.42, 0.72, 0.55).normalize(), col: 0xfff0d2, pow: 5, env: 0.7, bg: 0.95, fog: 0xc9d8e2, dens: 0.00032, exp: 0.9, head: 0 }; }
  }
  protected white = new THREE.MeshStandardMaterial({ color: 0xbdb7a6, roughness: 0.85 });

  async load(renderer: THREE.WebGLRenderer, onStep: (f: number) => void) {
    const tl = new THREE.TextureLoader(); let done = 0; const total = 12;
    const tick = <T,>(p: Promise<T>) => p.then((r) => { onStep(++done / total); return r; });
    const tex = (n: string, srgb: boolean) => tick(tl.loadAsync(A + n + '.webp').then((t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = this.q.mobile ? 4 : 8; return t; }));
    const [ground, groundN, road, roadN, rock, rockN, concrete, trees, s0, s1, rocks] = await Promise.all([
      tex('ground', true), tex('ground_n', false), tex('road', true), tex('road_n', false), tex('rock', true), tex('rock_n', false), tex('concrete', true), tex('trees', true), tex('sky_present', true), tex('sky_future', true),
      tick(new GLTFLoader().loadAsync(A + 'rocks.glb')),
    ]);
    const pm = new THREE.PMREMGenerator(renderer);
    [s0, s1].forEach((t, i) => { t.mapping = THREE.EquirectangularReflectionMapping; t.wrapT = THREE.ClampToEdgeWrapping; this.sky[i] = t; this.env[i] = pm.fromEquirectangular(t).texture; });
    pm.dispose();
    rocks.scene.updateMatrixWorld(true);
    rocks.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) this.rocks.push(o as THREE.Mesh); });
    this.rocks.sort((a, b) => a.name.localeCompare(b.name)); // boulder_02, boulder_04, cliff
    for (const r of this.rocks) { r.geometry.applyMatrix4(r.matrixWorld); const m = r.material as THREE.MeshStandardMaterial; m.color.set(0x8493ad); m.roughness = 1; m.metalness = 0; m.onBeforeCompile = (s) => { Object.assign(s.uniforms, this.uni); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vUp;').replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
        vUp = normalize(mat3(instanceMatrix)*normal).y;
        #else
        vUp = normalize(mat3(modelMatrix)*normal).y;
        #endif`); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vUp; uniform float uFuture;').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb*.4, vec3(.62,.72,.86), smoothstep(.35,.7,vUp+diffuseColor.g*.3)), uFuture);'); }; }
    this.conc = this.boxMapped(concrete, 0.14);
    const tm = this.terrainMaterial({ ground, groundN, road, roadN, rock, rockN, concrete });
    this.terrain(tm); this.outer(tm);
    this.trees(trees); this.scatterRocks(); this.markers(); this.water(); this.dam(); this.summit(); this.landmarks(); this.timbers();
    onStep(1);
  }

  protected boxMapped(map: THREE.Texture, scale: number) {
    const m = new THREE.MeshStandardMaterial({ color: 0xb4b8bb, roughness: 0.88 });
    m.onBeforeCompile = (s) => {
      s.uniforms.uMap = { value: map };
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn;').replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 wq = vec4(position,1.); vec3 wm = normal;
        #ifdef USE_INSTANCING
        wq = instanceMatrix * wq; wm = mat3(instanceMatrix) * wm;
        #endif
        vWp = (modelMatrix * wq).xyz; vWn = normalize(mat3(modelMatrix) * wm);`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn; uniform sampler2D uMap;').replace('#include <map_fragment>', `
        vec3 bw = pow(abs(vWn), vec3(6.)); bw /= bw.x+bw.y+bw.z;
        vec3 q = vWp * ${scale.toFixed(3)};
        vec3 cc = texture2D(uMap,q.zy).rgb*bw.x + texture2D(uMap,q.xz).rgb*bw.y + texture2D(uMap,q.xy).rgb*bw.z;
        float streak = texture2D(uMap, vec2((vWp.x+vWp.z)*.05, vWp.y*.008)).g;
        diffuseColor.rgb *= cc * mix(.62, 1.15, smoothstep(.25,.6,streak));`);
    };
    return m;
  }

  protected terrainMaterial(t: Record<string, THREE.Texture>) {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    m.onBeforeCompile = (s) => {
      for (const k of Object.keys(t)) s.uniforms['t_' + k] = { value: t[k] };
      Object.assign(s.uniforms, this.uni);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aInfo; varying vec2 vInfo; varying vec3 vWp; varying vec3 vWn;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvInfo = aInfo; vWp = (modelMatrix*vec4(position,1.)).xyz; vWn = normal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vInfo; varying vec3 vWp; varying vec3 vWn; uniform float uFuture, uTime, uPast;
        ${Object.keys(t).map((k) => `uniform sampler2D t_${k};`).join('\n')}
        vec3 gBump; float gRough, vGlow;
        vec3 desat(vec3 c, float a){ return mix(vec3(dot(c,vec3(.3,.59,.11))), c, a); }`)
        .replace('#include <map_fragment>', `
        vec3 N = normalize(vWn); float dist = length(vWp - cameraPosition);
        float n1 = texture2D(t_ground, vWp.xz*.0113).g, n2 = texture2D(t_rock, vWp.xz*.031).g, n3 = texture2D(t_road, vWp.xz*.0041).g;
        float farK = smoothstep(25., 160., dist);
        vec3 g = texture2D(t_ground, vWp.xz*.24).rgb; g = mix(g, texture2D(t_ground, vWp.xz*.031).rgb, farK*.75);
        g = desat(g,.75) * mix(vec3(.62,.74,.46), vec3(1.12,1.02,.86), smoothstep(.12,.42,n1)) * mix(vec3(1.02,1.24,.86), vec3(1.), uFuture);
        vec3 bw = pow(abs(N), vec3(5.)); bw /= bw.x+bw.y+bw.z; vec3 q = vWp*.085, q2 = vWp*.013;
        vec3 r = texture2D(t_rock,q.zy).rgb*bw.x + texture2D(t_rock,q.xz).rgb*bw.y + texture2D(t_rock,q.xy).rgb*bw.z;
        vec3 rf = texture2D(t_rock,q2.zy).rgb*bw.x + texture2D(t_rock,q2.xz).rgb*bw.y + texture2D(t_rock,q2.xy).rgb*bw.z;
        r = mix(r, r*rf*2.6, .55); r = mix(r, rf*1.05, farK*.6); r = desat(r,.42)*vec3(.98,.97,1.0)*(.92+.12*sin(vWp.y*.32+n3*9.)*(1.-smoothstep(120.,700.,dist)));
        r *= mix(vec3(1.), vec3(.30,.36,.46), uFuture); g = mix(g, vec3(.10,.12,.15)*(.6+n2), uFuture);
        // Verleden: kaalgekapte, zongebleekte hellingen en vers grind
        g = mix(g, desat(texture2D(t_ground, vWp.xz*.24).rgb,.35)*mix(vec3(2.3,1.72,.92), vec3(1.75,1.62,.72), smoothstep(.2,.5,n1+n3*.3)), uPast*.9); r = mix(r, r*vec3(1.5,1.32,1.08), uPast);
        float steep = smoothstep(.86,.70, N.y + (n2-.35)*.35);
        vec3 c = mix(g, r, steep);
        float rough = .95;
        vec3 rd = texture2D(t_road, vWp.xz*.19).rgb; rd = mix(rd, texture2D(t_road, vWp.xz*.043).rgb, farK*.6);
        rd = mix(desat(rd,.55)*vec3(1.19,1.10,.99), desat(rd,.2)*vec3(.34,.38,.45), uFuture); rd = mix(rd, desat(rd,.4)*vec3(1.75,1.68,1.5), uPast);
        float rk = smoothstep(1.6, -1.1, vInfo.x + (n2-.35)*5. + (texture2D(t_road, vWp.xz*.09).g-.35)*4.);
        // Donkere wielsporen in het midden van de baan
        rd *= 1. - .22*smoothstep(-1.2,-3.2,vInfo.x)*(.6+.8*texture2D(t_road, vWp.xz*vec2(.02)).g);
        // Toekomst: alles buiten de weg ligt onder sneeuw, behalve steile wanden
        float ice = uFuture*smoothstep(.60,.80, N.y + (n1-.3)*.30 + (n2-.35)*.45); vec3 snow = vec3(.62,.72,.86)*(.86+.35*n1+.25*(n2-.35)); c = mix(c, snow, ice);
        c = mix(c, rd, rk); c = mix(c, snow, uFuture*(1.-vInfo.y)*rk*smoothstep(.50,.62,n3*.55+n1*.45+smoothstep(-2.,0.,vInfo.x)*.12)*.55);
        // Dam en betonnen delen
        float con = vInfo.y; vec3 cc = texture2D(t_concrete, vWp.xz*.13).rgb*bw.y + texture2D(t_concrete, vWp.xy*.11).rgb*bw.z + texture2D(t_concrete, vWp.zy*.11).rgb*bw.x;
        float slab = smoothstep(.02,.0,abs(fract(vWp.x/9.)-.5)-.488) * 1.; float lift = smoothstep(.0,.03,abs(fract(vWp.y/4.)-.5)-.47);
        cc *= (1.-.35*lift*(1.-bw.y))*mix(.62,1.1,smoothstep(.2,.55,texture2D(t_concrete, vec2(vWp.x*.045, vWp.y*.007)).g)); slab*=0.;
        cc = mix(cc, rd*1.05, bw.y*.55*(1.-uFuture)*(1.-uPast)); cc = mix(cc, vec3(.40,.385,.34)*(.7+1.1*cc.g)*(1.-.18*lift), uPast);
        c = mix(c, cc*1.05, con); 
        // Water maakt de oever donker
        float wet = smoothstep(5.6,4.2,vWp.y); wet = max(wet, smoothstep(1.4,.2,abs(vWp.y-81.))*step(vWp.z,-430.)); c *= 1.-.45*wet;
        rough = mix(rough,.5,wet*.8); rough = mix(rough, .44+.35*n1, uFuture*max(rk*.9,con*bw.y)); rough = mix(rough, .7, ice*(1.-rk)); vGlow = uFuture*exp(-abs(vInfo.x+.1)*.75);
        // Sneeuw op de toppen
        float sn = smoothstep(214., 262., vWp.y + (n1-.3)*90.)*smoothstep(.55,.8,N.y+(n2-.35)*.3); c = mix(c, vec3(.80,.85,.92), sn);
        gRough = rough; diffuseColor.rgb = c;
        vec3 a1 = texture2D(t_groundN, vWp.xz*.24).xyz*2.-1., a2 = texture2D(t_roadN, vWp.xz*.19).xyz*2.-1., a3 = (texture2D(t_rockN,q.zy).xyz*bw.x+texture2D(t_rockN,q.xz).xyz*bw.y+texture2D(t_rockN,q.xy).xyz*bw.z)*2.-1.;
        vec3 a = mix(mix(a1,a3*1.5,steep), a2, rk); a = mix(a, vec3(0.,0.,1.), max(con*.8,sn)); a.xy *= (1.-.7*farK)*(1.-uFuture*mix(.45,.6,rk));
        vec3 T = normalize(vec3(1.,0.,0.)-N*N.x), B = normalize(cross(T,N)); gBump = normalize(N + (T*a.x + B*a.y)*.9);`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vGlow*vec3(.05,.55,.80)*(.10+diffuseColor.rgb);')
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix*vec4(gBump,0.)).xyz);');
    };
    return m;
  }

  protected terrain(mat: THREE.Material) {
    const S = 50, nx = (NX - 1) / S, ny = (NY - 1) / S, V = S + 1;
    // Rand: extra ring onder het terrein, zodat er geen kieren zijn tussen detailniveaus.
    const ring: number[] = []; for (let i = 0; i < S; i++) ring.push(i); for (let i = 0; i < S; i++) ring.push(i * V + S); for (let i = S; i > 0; i--) ring.push(S * V + i); for (let i = S; i > 0; i--) ring.push(i * V);
    const indices = [1, 2, 5, 10].map((st) => {
      const a: number[] = [];
      for (let y = 0; y < S; y += st) for (let x = 0; x < S; x += st) { const p = y * V + x, b = p + st, c = p + st * V, d = c + st; a.push(p, b, c, b, d, c); }
      const n = ring.length; for (let i = 0; i < n; i += st) { const j = (i + st) % n, p = ring[i], r = ring[j], ps = V * V + i, rs = V * V + j; a.push(p, ps, r, r, ps, rs); a.push(p, r, ps, r, rs, ps); }
      return new THREE.BufferAttribute(new Uint16Array(a), 1);
    });
    const conc = (x: number, y: number, z: number, t: Timeline) => {
      const r = FIELD[t].road[Math.min(NY - 1, Math.max(0, Math.round((y - Y0) / CELL))) * NX + Math.min(NX - 1, Math.max(0, Math.round((x - X0) / CELL)))];
      if (x > 770 && x < 1085 && y > 958 && y < 1108 && z > 1536) return 1 - sstep(1055, 1085, x) - (1 - sstep(770, 800, x));
      if (t === 1 && !this.past && r < 0.5 && ((x > 845 && x < 1085 && y < 262 && y > 140) || (y < 395 && x < 410 && y > 100))) return 1 - sstep(-1.5, 0.5, r);
      return 0;
    };
    for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) {
      const geoms: THREE.BufferGeometry[][] = [];
      const make = (t: Timeline) => {
        const h = FIELD[t].h, road = FIELD[t].road, pos = new Float32Array((V * V + ring.length) * 3), nor = new Float32Array(pos.length), info = new Float32Array((V * V + ring.length) * 2);
        let lo = 1e9, hi = -1e9;
        for (let y = 0; y < V; y++) for (let x = 0; x < V; x++) {
          const gx = cx * S + x, gy = cy * S + y, k = gy * NX + gx, i = y * V + x, z = h[k]; lo = Math.min(lo, z); hi = Math.max(hi, z);
          const wx = X0 + gx * CELL, wy = Y0 + gy * CELL; pos[i * 3] = wx - 900; pos[i * 3 + 1] = z - 1490; pos[i * 3 + 2] = 650 - wy;
          const l = h[k - (gx > 0 ? 1 : 0)], r = h[k + (gx < NX - 1 ? 1 : 0)], d = h[k - (gy > 0 ? NX : 0)], u = h[k + (gy < NY - 1 ? NX : 0)], a = (l - r) / (2 * CELL), b = (u - d) / (2 * CELL), q = Math.hypot(a, 1, b);
          nor[i * 3] = a / q; nor[i * 3 + 1] = 1 / q; nor[i * 3 + 2] = b / q; info[i * 2] = road[k]; info[i * 2 + 1] = conc(wx, wy, z, t);
        }
        ring.forEach((p, j) => { const i = V * V + j; for (let k = 0; k < 3; k++) { pos[i * 3 + k] = pos[p * 3 + k]; nor[i * 3 + k] = nor[p * 3 + k]; } pos[i * 3 + 1] -= 9; info[i * 2] = info[p * 2]; info[i * 2 + 1] = info[p * 2 + 1]; });
        const at = { position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nor, 3), aInfo: new THREE.BufferAttribute(info, 2) };
        const sph = new THREE.Sphere(new THREE.Vector3(X0 + (cx + 0.5) * S * CELL - 900, (lo + hi) / 2 - 1490, 650 - Y0 - (cy + 0.5) * S * CELL), Math.hypot(71, (hi - lo) / 2 + 9));
        return indices.map((ix) => { const g = new THREE.BufferGeometry(); g.setIndex(ix); for (const [n, v] of Object.entries(at)) g.setAttribute(n, v); g.boundingSphere = sph; return g; });
      };
      geoms[0] = make(0);
      let same = true; for (let y = 0; y < V && same; y++) for (let x = 0; x < V; x++) { const k = (cy * S + y) * NX + cx * S + x; if (Math.abs(FIELD[0].h[k] - FIELD[1].h[k]) > 0.01 || Math.abs(FIELD[0].road[k] - FIELD[1].road[k]) > 0.05) { same = false; break; } }
      geoms[1] = same ? geoms[0] : make(1);
      const mesh = [0, 1].map((t) => { const me = new THREE.Mesh(geoms[t][3], mat); me.receiveShadow = true; me.matrixAutoUpdate = false; this.sides[t].add(me); return me; }) as [THREE.Mesh, THREE.Mesh];
      this.chunks.push({ mesh, c: geoms[0][0].boundingSphere!.center, geo: [geoms[0], geoms[1]] });
    }
  }

  /** Ver randgebergte, los van de rijdbare kaart. */
  protected outer(mat: THREE.Material) {
    const N = this.q.mobile ? 190 : 280, ext = 5200, pos: number[] = [], nor: number[] = [], info: number[] = [], idx: number[] = [], id = new Map<number, number>();
    const co = (i: number) => { const u = (i / N) * 2 - 1; return Math.sign(u) * (Math.abs(u) ** 1.55) * ext; };
    const hh = (x: number, y: number) => {
      const cx = Math.min(1890, Math.max(-90, x)), cy = Math.min(1390, Math.max(-90, y)), d = Math.hypot(x - cx, y - cy), e = height(cx, cy, 0);
      const k = sstep(0, 1300, d), pk = ridged(x / 2100 + 3.3, y / 2100 + 1.7, 6);
      return e * (1 - k) + k * (1470 + pk * 760 + fbm(x / 420, y / 420, 4) * 130) - (d < 1 ? 14 : 0);
    };
    const vtx = (i: number, j: number) => { const k = i * 1000 + j; let v = id.get(k); if (v === undefined) { v = pos.length / 3; id.set(k, v); const x = 900 + co(i), y = 650 + co(j), z = hh(x, y), a = (hh(x - 12, y) - hh(x + 12, y)) / 24, b = (hh(x, y + 12) - hh(x, y - 12)) / 24, q = Math.hypot(a, 1, b); pos.push(x - 900, z - 1490, 650 - y); nor.push(a / q, 1 / q, b / q); info.push(60, 0); } return v; };
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const x1 = 900 + co(i), x2 = 900 + co(i + 1), y1 = 650 + co(j), y2 = 650 + co(j + 1);
      if (x1 > -80 && x2 < 1880 && y1 > -80 && y2 < 1380) continue;
      const a = vtx(i, j), b = vtx(i + 1, j), c = vtx(i, j + 1), d = vtx(i + 1, j + 1); idx.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 2)); g.setIndex(idx);
    const m = new THREE.Mesh(g, mat); m.frustumCulled = false; this.group.add(m);
  }

  protected trees(map: THREE.Texture) {
    map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
    // Twee gekruiste vlakken; hoogte uit tools/nature.py
    const H = [19.03, 14.57, 10.08, 8.62], CS = 200, by = new Map<string, Prop[]>();
    for (const t of TREES) { const k = `${t.kind}|${t.t ?? 2}|${Math.floor(t.x / CS)}|${Math.floor(t.y / CS)}`; const l = by.get(k); if (l) l.push(t); else by.set(k, [t]); }
    const geos = H.map((h, k) => {
      const p: number[] = [], uv: number[] = [], n: number[] = [], ix: number[] = [];
      for (let q = 0; q < 2; q++) { const a = (q * Math.PI) / 2, w = h / 4, dx = Math.cos(a) * w, dz = Math.sin(a) * w, b = p.length / 3;
        p.push(-dx, 0, -dz, dx, 0, dz, dx, h, dz, -dx, h, -dz); uv.push(k / 4 + 0.002, 0.002, (k + 1) / 4 - 0.002, 0.002, (k + 1) / 4 - 0.002, 0.998, k / 4 + 0.002, 0.998);
        for (let i = 0; i < 4; i++) { const s = i === 0 || i === 3 ? -1 : 1, v = new THREE.Vector3(dx * s * 0.8 / w, 0.75, dz * s * 0.8 / w).normalize(); n.push(v.x, v.y, v.z); }
        ix.push(b, b + 1, b + 2, b, b + 2, b + 3); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setIndex(ix); return g;
    });
    const mat = new THREE.MeshLambertMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, color: 0xf4f2dc, emissive: 0x10140c });
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uni);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat sw = position.y*position.y*.0011; transformed.x += sin(uTime*1.3 + instanceMatrix[3].x*.3 + position.y*.2)*sw;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uFuture;').replace('#include <map_fragment>', '#include <map_fragment>\n{ float l = dot(diffuseColor.rgb, vec3(.3,.59,.11)); diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(l), diffuseColor.rgb, .7)*vec3(.72,.86,.92), uFuture); }')
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    };
    const m4 = new THREE.Matrix4(), p = new THREE.Vector3(), qn = new THREE.Quaternion(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    for (const [k, l] of by) {
      const kind = +k.split('|')[0], keep = l.filter((_, i) => (i % 10) / 10 < this.q.trees); if (!keep.length) continue;
      let few = keep.length; if (this.past) { const w = (t: Prop) => (bendy(t.kind, t.s) ? 0 : Math.abs(Math.sin(t.x * 12.9 + t.y * 78.2)) < 0.16 ? 1 : 2); keep.sort((a, b) => w(a) - w(b)); few = keep.filter((t) => w(t) < 2).length; this.cut.push(...keep.slice(few)); }
      const im = new THREE.InstancedMesh(geos[kind], mat, keep.length); im.castShadow = !this.q.mobile;
      keep.forEach((t, i) => { toW(t.x, t.y, t.z, p); im.setMatrixAt(i, m4.compose(p, qn.setFromAxisAngle(up, t.rot), sc.set(t.s * 1.15, t.s, t.s * 1.15))); if (bendy(t.kind, t.s)) this.addLoose({ x: t.x, y: t.y, z: t.z, at: [[im, i, m4.clone()]], t: 0, ax: new THREE.Vector3(), tree: true }); im.setColorAt(i, col.setHSL(0.13 + (t.rot % 1) * 0.06, 0.12, 0.62 + (t.s - 0.75) * 0.35)); });
      (this.treeMats[0] = mat); im.computeBoundingSphere(); this.forests.push({ m: im, c: im.boundingSphere!.center.clone(), all: keep.length, few }); (keep[0].t === undefined ? this.group : this.sides[keep[0].t]).add(im);
    }
  }
  /** Bomen die in het verleden gekapt zijn. */ protected cut: Prop[] = [];

  /** Boommateriaal per tijdlijn; zonder tweede materiaal blijven de bomen gelijk. */ protected treeMats: THREE.Material[] = [];
  protected scatterRocks() {
    const m4 = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), CS = 300, by = new Map<string, Prop[]>();
    for (const r of ROCKS) { const k = `${r.kind}|${r.t ?? 2}|${Math.floor(r.x / CS)}|${Math.floor(r.y / CS)}`; const l = by.get(k); if (l) l.push(r); else by.set(k, [r]); }
    for (const [k, l] of by) {
      const src = this.rocks[+k[0]], im = new THREE.InstancedMesh(src.geometry, +k[0] === 2 ? this.crag() : src.material, l.length); im.castShadow = im.receiveShadow = true;
      l.forEach((r, i) => im.setMatrixAt(i, m4.compose(toW(r.x, r.y, r.z, p), q.setFromEuler(e.set((r.rot * 7) % 0.6, r.rot, (r.rot * 3) % 0.5)), sc.setScalar(r.s))));
      im.computeBoundingSphere(); (l[0].t === undefined ? this.group : this.sides[l[0].t]).add(im);
    }
  }

  /** Rotswand achter een scheur staat vaak in tegenlicht: iets lichter gesteente, zodat de vorm leesbaar blijft. */
  private cragMat: THREE.Material | null = null;
  private crag() { if (this.cragMat) return this.cragMat; const src = this.rocks[2].material as THREE.MeshStandardMaterial, m = src.clone(); m.onBeforeCompile = (s, r) => { src.onBeforeCompile(s, r); s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb*vec3(.30,.33,.38);'); }; m.customProgramCacheKey = () => 'wand'; m.color.multiplyScalar(1.9); return (this.cragMat = m); }

  protected markers() {
    const posts: Loose[] = MARKERS.map((k) => ({ x: k.x, y: k.y, z: k.z, at: [], t: 0, ax: new THREE.Vector3(), tree: false })); posts.forEach((l) => this.addLoose(l));
    const m4 = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    const add = (t: Timeline, g: THREE.BufferGeometry, m: THREE.Material, dy: number) => { const im = new THREE.InstancedMesh(g, m, MARKERS.length); MARKERS.forEach((k, i) => { toW(k.x, k.y, k.z + dy, p); im.setMatrixAt(i, m4.compose(p, q.setFromAxisAngle(up, yawToW(k.rot) + (k.kind ? 0.06 : -0.06)), one)); posts[i].at.push([im, i, m4.clone()]); }); im.computeBoundingSphere(); im.castShadow = !this.q.mobile; this.sides[t].add(im); };
    add(0, new THREE.BoxGeometry(0.09, 1.3, 0.09), this.wood, 0.55); add(0, new THREE.BoxGeometry(0.11, 0.2, 0.11), new THREE.MeshStandardMaterial({ color: 0xd9571a, roughness: 0.7 }), 1.02);
    add(1, new THREE.BoxGeometry(0.12, 1.1, 0.16), this.steel, 0.45); add(1, new THREE.BoxGeometry(0.13, 0.34, 0.05), this.cyan, 0.8);
  }

  protected water() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x0c1d20, roughness: 0.16, metalness: 0, transparent: true, opacity: 0.9 });
    mat.onBeforeCompile = (s) => { Object.assign(s.uniforms, this.uni); s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectSpecular *= .5;');
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp=(modelMatrix*vec4(position,1.)).xyz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; uniform float uTime, uFuture;\nfloat wv(vec2 p){ return sin(p.x*1.1+uTime*1.2)*.5+sin(p.y*1.7-uTime*1.5+p.x*.6)*.35+sin((p.x+p.y)*3.1+uTime*2.3)*.18+sin((p.x*.8-p.y)*5.3-uTime*2.9)*.1; }')
        .replace('#include <map_fragment>', '#include <map_fragment>\n{ vec2 q=vWp.xz*.05; float k=abs(sin(q.x*1.7+sin(q.y*2.3)*1.4)+sin(q.y*1.9-sin(q.x*1.3)*1.7)); float d=.5+.5*sin(q.x*.31+sin(q.y*.47)*2.); diffuseColor=mix(diffuseColor, vec4(mix(vec3(.16,.27,.36),vec3(.48,.60,.72),d*.7+.5*smoothstep(.07,.0,k)),1.), uFuture); }').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness,.3,uFuture);')
        .replace('#include <normal_fragment_maps>', 'float wf = (1.-uFuture*.93)*.10/(1.+length(vWp-cameraPosition)*.012); vec2 wp=vWp.xz; float w0=wv(wp); normal = normalize((viewMatrix*vec4(normalize(vec3((w0-wv(wp+vec2(.2,0.)))*wf*3., 1., (w0-wv(wp+vec2(0.,.2)))*wf*3.)),0.)).xyz);'); };
    const lake = new THREE.Mesh(new THREE.PlaneGeometry(620, 290).rotateX(-Math.PI / 2), mat); toW(900, 1236, 1571, lake.position); this.group.add(lake);
    const pts: number[] = [], ix: number[] = []; let prev: number[] | null = null; const line: number[][] = [];
    const R = [[930, 960], [960, 800], [920, 640], [965, 480], [935, 340], [965, 250], [965, 165], [990, 0], [1000, -100]];
    for (let i = 0; i < R.length - 1; i++) for (let k = 0; k < 16; k++) line.push([R[i][0] + ((R[i + 1][0] - R[i][0]) * k) / 16, R[i][1] + ((R[i + 1][1] - R[i][1]) * k) / 16]);
    line.forEach((c, i) => { const n = line[Math.min(line.length - 1, i + 1)], b = line[Math.max(0, i - 1)], dx = n[0] - b[0], dy = n[1] - b[1], l = Math.hypot(dx, dy) || 1, z = river(c[0], c[1])[1] + 0.75, w = 13; for (const s of [-1, 1]) pts.push(c[0] - (dy / l) * w * s - 900, z - 1490, 650 - (c[1] + (dx / l) * w * s)); const q = i * 2; if (prev) ix.push(q - 2, q - 1, q, q, q - 1, q + 1); prev = c; });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.setIndex(ix); g.computeVertexNormals(); const rm = mat.clone(); rm.onBeforeCompile = mat.onBeforeCompile; rm.side = THREE.DoubleSide; this.group.add(new THREE.Mesh(g, rm));
  }

  /** Extrusie langs de hoofdroute: profiel in [zijwaarts, omhoog]. */
  protected along(from: number, to: number, prof: number[][], t: Timeline, mat: THREE.Material, side: number, edgeOff = 0, edge = main) {
    const i0 = edge === main ? Math.round((from / main.to) * (main.n - 1)) : from, i1 = edge === main ? Math.round((to / main.to) * (main.n - 1)) : to, p: number[] = [], ix: number[] = [], m = prof.length;
    for (let i = i0; i <= i1; i++) { const w = wAt(edge, i, t) / 2 + edgeOff, z = zAt(edge, i, t); for (const [a, b] of prof) { const o = side * (w + a); p.push(edge.x[i] - edge.ty[i] * o - 900, z + b - 1490, 650 - edge.y[i] - edge.tx[i] * o); } if (i > i0) { const q = (i - i0) * m; for (let k = 0; k < m - 1; k++) { const a = q - m + k, b = a + 1, c = q + k, d = c + 1; side > 0 ? ix.push(a, c, b, b, c, d) : ix.push(a, b, c, b, d, c); } } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); const g2 = g.toNonIndexed(); g2.computeVertexNormals(); const me = new THREE.Mesh(g2, mat); me.castShadow = me.receiveShadow = true; this.sides[t].add(me);
  }

  protected dam() {
    const wall = [[0, -1.5], [0, 0.95], [0.12, 1.05], [0.6, 1.05], [0.7, 0.95], [0.7, -3.5]], strip = [[-0.03, 0.55], [-0.03, 0.66]];
    for (const t of [0, 1] as Timeline[]) for (const s of [-1, 1]) this.along(3556, 3828, wall, t, t && this.past ? this.white : this.conc, s, -0.1);
    for (const s of [-1, 1]) this.along(3560, 3824, strip, 1, this.cyan, s, -0.1);
    // Future: verlichte randen op het boomdek en de lage brug
    for (const [a, b] of [[1868, 2060]]) for (const s of [-1, 1]) { this.along(a, b, [[0, -0.6], [0, 0.32], [0.3, 0.32], [0.3, -2.5]], 1, this.steel, s, 0.5); this.along(a, b, [[-0.02, 0.12], [-0.02, 0.2]], 1, this.cyan, s, 0.5); }
    // Lampen (Future) en slanke palen (Present) op de kruin
    for (let st = 3575; st < 3825; st += 25) { const i = Math.round((st / main.to) * (main.n - 1)), o = main.wP[i] / 2 + 0.3, x = main.x[i] - main.ty[i] * -o, y = main.y[i] + main.tx[i] * -o, yaw = Math.atan2(main.ty[i], main.tx[i]);
      for (const t of [0, 1] as Timeline[]) { const g = new THREE.Group(); toW(x, y, zAt(main, i, t), g.position); g.rotation.y = yaw; const po = this.box(0.14, 5, 0.14, t ? this.steel : this.rust); po.position.y = 2.5; g.add(po); const la = this.box(0.18, 0.07, 1.6, t ? this.cyan : this.steel); la.position.set(0, 5, -0.6); g.add(la); this.sides[t].add(g); } }
    // Energieringen op de dalzijde
    for (const x of this.past ? [] : [860, 905, 950, 995]) { const g = new THREE.Group(); toW(x, 1062, 1557, g.position); g.rotation.x = -0.5; const r1 = new THREE.Mesh(new THREE.TorusGeometry(6.2, 0.7, 10, 40), this.steel), r2 = new THREE.Mesh(new THREE.TorusGeometry(5.2, 0.13, 6, 40), this.cyan), r3 = new THREE.Mesh(new THREE.TorusGeometry(2.4, 0.1, 6, 30), this.cyan), d = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 2, 36).rotateX(Math.PI / 2), this.steel); d.position.z = -1.4; g.add(r1, r2, r3, d); this.sides[1].add(g); }
  }
  protected box(x: number, y: number, z: number, m: THREE.Material) { const b = new THREE.Mesh(new THREE.BoxGeometry(x, y, z), m); b.castShadow = b.receiveShadow = true; return b; }

  protected summit() {
    for (const t of [0, 1] as Timeline[]) for (const [st, w] of [[0, 0], [main.to - 28, 0]]) {
      const i = Math.round((st / main.to) * (main.n - 1)), g = new THREE.Group(), hw = wAt(main, i, t) / 2 + 1.2 + w; toW(main.x[i], main.y[i], zAt(main, i, t), g.position); g.rotation.y = yawToW(Math.atan2(main.ty[i], main.tx[i]));
      const m = t ? this.steel : this.rust;
      for (const s of [-1, 1]) { const c = this.box(0.9, 8.6, 0.9, m); c.position.set(s * hw, 4, 0); c.rotation.z = s * 0.10; g.add(c); const c2 = this.box(0.25, 7.6, 0.25, t ? this.cyan : this.wood); c2.position.set(s * (hw - 0.7), 4, 0); c2.rotation.z = s * 0.10; g.add(c2); }
      const b = this.box(hw * 2 - 0.4, 1.5, 0.8, m); b.position.y = 8; g.add(b); if (!st) { const l = label(`RIFTLINE  ·  ${TRACK.name.toUpperCase()}`, t && !this.past ? '#6fe6ff' : '#f3e3cc', 14); l.position.set(0, 8.02, -0.45); l.rotation.y = Math.PI; g.add(l); }
      this.sides[t].add(g);
    }
    // Finishlijn
    const c = document.createElement('canvas'); c.width = 256; c.height = 32; const x = c.getContext('2d')!; for (let a = 0; a < 16; a++) for (let b = 0; b < 2; b++) { x.fillStyle = (a + b) % 2 ? '#ddd8cc' : '#1b1b1c'; x.fillRect(a * 16, b * 16, 16, 16); }
    const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; const l = new THREE.Mesh(new THREE.PlaneGeometry(main.wP[0], 2.6).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tx, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    toW(main.x[0], main.y[0], height(main.x[0], main.y[0], 0) + 0.07, l.position); l.rotation.y = yawToW(Math.atan2(main.ty[0], main.tx[0])); l.receiveShadow = true; this.group.add(l);
  }

  protected landmarks() {
    const put = (o: THREE.Object3D, x: number, y: number, t: Timeline | 2, dz = 0, rot = 0) => { toW(x, y, height(x, y, 0) + dz, o.position); o.rotation.y = rot; (t === 2 ? this.group : this.sides[t]).add(o); };
    // Zendmast bij de start (herkenningspunt zone 1), in beide tijdlijnen
    for (const t of [0, 1] as Timeline[]) { const g = new THREE.Group(), m = t ? this.steel : this.rust; for (let k = 0; k < 4; k++) { const a = (k * Math.PI) / 2 + 0.78, p = this.box(0.18, 34, 0.18, m); p.position.set(Math.cos(a) * 1.1, 17, Math.sin(a) * 1.1); g.add(p); } for (let h = 1; h < 34; h += 3) { const b = this.box(1.9, 0.1, 1.9, m); b.position.y = h; g.add(b); } const d = new THREE.Mesh(new THREE.SphereGeometry(1.7, 16, 8, 0, 6.3, 0, 1.1), m); d.position.set(0.9, 27, 0); d.rotation.z = -1.4; g.add(d); const l = this.box(0.3, 0.5, 0.3, t ? this.cyan : this.amber); l.position.y = 34.4; g.add(l); put(g, 330, 1088, t, -0.5); }
    // Schachttoren van de mijn / geautomatiseerde winning
    for (const t of [0, 1] as Timeline[]) { const g = new THREE.Group(), m = t ? this.steel : this.rust; for (const [x, z] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) { const p = this.box(0.5, 24, 0.5, m); p.position.set(x * 0.8, 11.5, z * 0.8); p.rotation.set(z * 0.02, 0, -x * 0.02); g.add(p); } for (let h = 3; h < 23; h += 5) { const b = this.box(5.4, 0.3, 5.4, m); b.position.y = h; g.add(b); } for (const s of [-1, 1]) { const w = new THREE.Mesh(new THREE.TorusGeometry(2, 0.18, 8, 28), t ? this.cyan : this.steel); w.position.set(s * 1.1, 24.5, 0); w.rotation.y = Math.PI / 2; g.add(w); } const h = this.box(9, 6, 14, t ? this.steel : this.conc); h.position.set(8, 2.5, 0); g.add(h); if (t) { const s = this.box(0.1, 0.3, 12, this.cyan); s.position.set(3.4, 4, 0); g.add(s); } put(g, 1300, 292, t, -0.6, 0.6); }
    // Containers en loodsen van het basiskamp (Present) en het onderzoekscomplex (Future)
    const cols = [0x7a3a24, 0x2f4a58, 0x6d6a5e, 0x4c5a3a];
    [[352, 930, 0.2], [340, 912, 0.3], [160, 740, 1.4], [300, 640, 0.1], [312, 655, 0.9]].forEach(([x, y, r], k) => { const c = new THREE.Group(), mm = new THREE.MeshStandardMaterial({ color: cols[k % 4], roughness: 0.75, metalness: 0.3 }); const b = this.box(2.5, 2.6, 6.1, mm); b.position.y = 1.2; c.add(b); for (let q = -2.8; q < 3; q += 0.4) for (const s of [-1, 1]) { const rb = this.box(0.05, 2.3, 0.14, mm); rb.position.set(s * 1.27, 1.2, q); c.add(rb); } put(c, x, y, 0, -0.1, r); });
    const win = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.9, 1.05, 1.15) });
    [[1300, 960, 14, 9, 24, 0.5], [1255, 1010, 12, 14, 12, 0.2], [1395, 905, 10, 7, 20, 0.9], [345, 925, 12, 6, 18, 0.2], [700, 1010, 11, 12, 16, 0.1]].slice(this.past ? 9 : 0).forEach(([x, y, w, h, d, r]) => { const g = new THREE.Group(), b = this.box(w, h + 6, d, this.conc); b.position.y = h / 2 - 3; g.add(b); for (let f = 2; f < h - 1; f += 3) { for (const s of [-1, 1]) { const l = this.box(0.12, 0.9, d * 0.86, this.steel); l.position.set((s * w) / 2, f, 0); g.add(l); const q = this.box(0.14, 0.45, d * 0.3, win); q.position.set((s * w) / 2, f, (s * d) / (f % 2 ? 5 : -6)); g.add(q); } } const e = this.box(w + 0.6, 0.5, d + 0.6, this.steel); e.position.y = h; g.add(e); put(g, x, y, 1, 0, r); });
    // Ruïne van de zagerij (Present)
    for (const [x, y, r, w, h] of [[1316, 872, 0.9, 9, 2.6], [1296, 925, 0.7, 12, 3.4], [1225, 935, 0.4, 8, 2.1], [1180, 985, 0.5, 10, 2.8]]) { if (FIELD[0].road[Math.round((y - Y0) / 2) * NX + Math.round((x - X0) / 2)] < 2) continue; const b = this.box(w, h + 1, 0.6, this.conc); put(b, x, y, 0, h / 2 - 0.5, r); }
    const ch = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.9, 24, 14), this.conc); ch.castShadow = true; put(ch, 1290, 950, 2, 11);
    // Bochtborden bij de twee haarspelden
    for (const [st, side] of [[1524, 1], [4086, -1], [1373, -1], [2728, 1], [3018, -1]]) for (const t of [0, 1] as Timeline[]) for (let k = -2; k <= 2; k++) { const i = Math.round(((st + k * 6 + 4) / main.to) * (main.n - 1)), o = side * (wAt(main, i, t) / 2 + 3), x = main.x[i] - main.ty[i] * o, y = main.y[i] + main.tx[i] * o; if (TRACK.city || [0, 1].some((q) => FIELD[q].road[Math.round((y - Y0) / 2) * NX + Math.round((x - X0) / 2)] < 1)) continue; const s = chevron(side > 0 ? -1 : 1, t, this.past); toW(x, y, height(x, y, t) + 1.2, s.position); s.rotation.y = yawToW(Math.atan2(main.ty[i], main.tx[i])) + Math.PI + side * 0.5; this.sides[t].add(s); }
  }

  /** Houten schansen en bruggen bij alle sprongen: een plankendek op schragen dat bij de rand ophoudt, en een houten landing erachter. */
  protected timbers() {
    const K = [0, 1].map((t) => new Kit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), !this.q.mobile)), rn = (k: number) => { const v = Math.sin(k * 127.1 + 3.7) * 43758.5; return v - Math.floor(v); };
    const deck = (e: typeof main, i0: number, i1: number, t: Timeline, o: { lip?: boolean; rail?: boolean; wall?: number; truss?: boolean }) => {
      const k = K[t], [beam, plank, pale, rope] = t && !this.past ? [0x6a4b30, 0x94704a, 0xb08a5e, 0xd9b36a] : t ? [0xa8763e, 0xcf9c5c, 0xe0b679, 0xd8452a] : [0x5a4632, 0x80664a, 0x9b8060, 0xc8452e], at = (i: number, s: number, h: number) => { const j = Math.max(0, Math.min(e.n - 1, i)), f = Math.floor(j), u = j - f, q = Math.min(e.n - 1, f + 1), L = (a: Float32Array) => a[f] + (a[q] - a[f]) * u, z = t ? e.zF : e.zP; return [L(e.x) - L(e.ty) * s - 900, L(z) - 1490 + h, 650 - L(e.y) - L(e.tx) * s]; }, hw = (i: number) => wAt(e, Math.round(i), t) / 2 - 0.1;
      // Planken: dwars op de weg, net boven het wegdek zodat de banden er niet doorheen zakken
      const end = i1 - (o.lip ? 0.1 : 0); for (let i = i0, n = 0; i < end; i += 0.56 / e.step, n++) { const a = at(i, 0, 0), b = at(i + 0.4, 0, 0), g = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1, r = n * 7 + i0, wob = o.lip && i > i1 - 3 ? 0.6 : 0.25, c = rn(r); k.box(a[0], a[1] + 0.02, a[2], 0.5, 2 * hw(i) + (rn(r + 1) - 0.3) * wob * 2, 0.13, Math.atan2(-(b[2] - a[2]), b[0] - a[0]) + (rn(r + 2) - 0.5) * 0.03, c < 0.45 ? plank : c < 0.85 ? pale : beam, Math.atan2(b[1] - a[1], g)); }
      if (o.lip) for (let n = 0; n < 9; n++) { const s = (n / 8 - 0.5) * 2 * (hw(i1) - 0.3), a = at(i1 - 0.9, s, -0.02), b = at(i1, s, 0.02), l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1, x = (0.5 + rn(n + i1) * 1.3) / l; k.beam([a[0], a[1], a[2]], [b[0] + (b[0] - a[0]) * x, b[1] + (b[1] - a[1]) * x * 0.7, b[2] + (b[2] - a[2]) * x], 0.3, n % 2 ? beam : plank, 0.14); } // afgebroken uiteinden steken over de rand
      const bay = 4.6 / e.step; for (const s of [-1, 1]) for (let i = i0, n = 0; i < i1 - 0.4; i += bay, n++) {
        const j = Math.min(i1, i + bay), w = s * (hw(i) + 0.15), v = s * (hw(j) + 0.15); k.beam(at(i, w, -0.1), at(j, v, -0.1), 0.34, beam, 0.5);
        const p = at(i, w, 0), ground = height(p[0] + 900, 650 - p[2], t) - 1490, foot = Math.max(3, o.wall ? o.wall : Math.min(9, p[1] - ground + 3)); k.beam(at(i, w, o.rail ? 1.25 : 0.45), at(i, w + s * foot * 0.12, -foot), 0.3, beam); if (foot > 4) { k.beam(at(i, w + s * 0.3, -1), at(j, v + s * foot * 0.1, -foot * 0.8), 0.2, beam); k.beam(at(j, v + s * 0.3, -1), at(i, w + s * foot * 0.1, -foot * 0.8), 0.2, plank); }
        if (o.rail) { const gone = rn(n * 3 + i0 + s) < 0.16; if (!gone) { k.beam(at(i, w, 1.15), at(j, v, 1.15), 0.16, pale); k.beam(at(i, w, 0.65), at(j, v, 0.65), 0.12, plank); } }
        if (n % 2 === 0) { const f = at(i, w, 1.5); k.box(f[0], f[1] + 0.35, f[2], 0.5, 0.05, 0.36, rn(n) * 3, rope); k.beam(at(i, w, 0.4), at(i, w, 2.05), 0.1, pale); } // vlaggetjes
        if (o.truss && n % 3 === 1 && s > 0) { const H = 5.6; for (const q of [-1, 1]) { k.beam(at(i, q * (hw(i) + 0.3), -0.5), at(i, q * (hw(i) + 0.3), H), 0.34, beam); k.beam(at(i, q * (hw(i) + 0.3), H - 1.6), at(i, q * (hw(i) - 1.5), H), 0.2, plank); } k.beam(at(i, -hw(i) - 0.8, H), at(i, hw(i) + 0.8, H), 0.36, beam); } }
      if (o.lip) for (let s = -hw(i1); s <= hw(i1) + 0.01; s += hw(i1) / 2) { const a = at(i1, s, 0); k.box(a[0], a[1] - 2.3, a[2], 0.3, 0.3, 4.4, 0, beam); k.beam(at(i1, s, -0.4), at(i1 - 3.4 / e.step, s, -2.6), 0.22, beam); }
    };
    const idx = (e: typeof main, st: number) => ((st - e.from) / (e.to - e.from)) * (e.n - 1);
    for (const j of TRACK.jumps) { const e = edgeById.get(j.edge)!, lip = Math.round(idx(e, j.at)); for (const t of [0, 1] as Timeline[]) if (j.only === undefined || j.only === t) deck(e, lip - (j.run + 6) / e.step, lip, t, { lip: true, rail: true }); }
    const j8 = edgeById.get('J8'); if (j8) for (const t of [0, 1] as Timeline[]) { deck(j8, J8_LIP - 34 / j8.step, J8_LIP, t, { lip: true, rail: true }); deck(j8, J8_LIP + J8_GAP + 1, J8_LIP + J8_GAP + 24 / j8.step, t, {}); }
    for (const e of EDGES) if (e.gap && e.kind === 'side') for (const t of [0, 1] as Timeline[]) if (exists(e, 0, t)) { deck(e, 30 / e.step, e.gap[0], t, { lip: true, rail: true, wall: 8, truss: true }); deck(e, e.gap[1], e.gap[1] + 22 / e.step, t, { rail: true, wall: 6 }); }
    K.forEach((k, t) => k.build(this.sides[t]));
  }

  /** Ankers en puin voor de drie secties. */
  buildSections(secs: Section[]) {
    for (const [, g] of this.barriers) g.removeFromParent(); this.barriers.clear(); for (const [, g] of this.spans) g.forEach((q) => q.removeFromParent()); this.spans.clear();
    for (const [, a] of this.anchors) { a.root.removeFromParent(); a.lines.forEach((l) => l.removeFromParent()); } this.anchors.clear();
    const e = new THREE.Euler();
    for (const s of secs) {
      const t = s.t; for (const ed of [s.X, s.Y]) {
        if (ed.only !== undefined && ed.only !== t) continue; const g = new THREE.Group();
        blockers(ed).forEach((b, k) => { const f = b[2] / 1.5, z = height(b[0], b[1], t);
          for (let n = 0; n < 2; n++) { const r = this.rubble(k, n); r.scale.multiplyScalar(f); toW(b[0] + n * 0.7 * f, b[1] - n * 0.8 * f, z - 0.2 + n * 0.7 * f, r.position); r.setRotationFromEuler(e.set(k * 1.3, k * 2.1 + n, n)); r.castShadow = r.receiveShadow = true; g.add(r); }
          if (ed === s.X) { const l = this.box(0.14, 1.5, 0.14, this.amber); toW(b[0], b[1], z + 1.5, l.position); g.add(l); } });
        // Smalle brug: geen losse obstakels, maar een verzakt dek met losse planken en waarschuwingspalen
        if (ed === s.X && TRACK.side[ed.id].worn) { const k = ed.id + t; if (!this.spanCache.has(k)) this.spanCache.set(k, [this.trestle(ed, t, false), this.trestle(ed, t, true)]); const sp = this.spanCache.get(k)!; this.sides[t].add(...sp); this.spans.set(k, sp); }
        if (ed === s.X && TRACK.side[ed.id].worn) for (let i = 8; i < ed.n - 8; i += 3) { const o = Math.sin(i * 12.9) * ed.wP[i] * 0.42, x = ed.x[i] - ed.ty[i] * o, y = ed.y[i] + ed.tx[i] * o, p = this.box(0.35, 0.07, 2.2, t ? this.steel : this.wood); toW(x, y, height(x, y, t) + 0.06, p.position); p.rotation.set(Math.sin(i * 3.1) * 0.05, yawToW(Math.atan2(ed.ty[i], ed.tx[i])) + 1.57 + Math.sin(i * 7.7) * 0.6, 0); g.add(p); if (i % 12 === 8) for (const q of [-1, 1]) { const w = (q * ed.wP[i]) / 2, u = ed.x[i] - ed.ty[i] * w, v = ed.y[i] + ed.tx[i] * w, l = this.box(0.12, 1.1, 0.12, this.amber); toW(u, v, height(u, v, t) + 0.5, l.position); g.add(l); } }
        this.sides[t].add(g); this.barriers.set(ed.id + t, g);
      }
      // Hetzelfde bouwwerk in beide tijden; in de toekomst oud, verstevigd en verlicht
      const root = (() => {
        const g = new THREE.Group(); toW(s.ax, s.ay, height(s.ax, s.ay, t), g.position);
        const m = t && this.past ? new THREE.MeshStandardMaterial({ color: s.id === 'S10' ? 0xc2452a : 0xb98a50, roughness: 0.8 }) : s.id === 'S10' ? this.rust : this.wood, h = s.id === 'S10' ? 11 : 7.5, body = new THREE.Group(); body.name = 'body'; g.add(body);
        for (const [x, z] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) { const p = this.box(0.32, h, 0.32, m); p.position.set(x, h / 2 - 0.4, z); body.add(p); } for (let q = 1.4; q < h; q += 1.9) { const b = this.box(1.6, 0.2, 1.6, m); b.position.y = q; body.add(b); const d = this.box(0.14, 2.2, 0.14, m); d.position.set(0.62, q + 0.9, 0); d.rotation.x = 0.7; body.add(d); }
        const cap = this.box(2.6, 0.6, 2.6, t ? this.steel : this.conc); cap.position.y = h - 0.4; body.add(cap); const ft = this.box(2.4, 0.9, 2.4, this.conc); ft.position.y = 0.05; g.add(ft);
        const cl = this.box(1.75, 0.5, 1.75, new THREE.MeshStandardMaterial({ color: 0xb08a2e, roughness: 0.45, metalness: 0.7 })); cl.position.y = 1.0; cl.name = 'clamp'; body.add(cl); if (t && !this.past) { for (let q = 2.3; q < h; q += 1.9) { const j = this.box(1.72, 0.42, 1.72, this.steel); j.position.y = q; body.add(j); } const l = this.box(0.1, h - 2, 1.32, this.cyan); l.position.y = h / 2; body.add(l); }
        this.sides[t].add(g); return g;
      })();
      // Riftlijnen tussen de gebroken steun en de zijroute die gaat verdwijnen
      const mid = Math.round(s.X.n * 0.3), a = toW(s.ax, s.ay, s.az + 3), b = toW(s.X.x[mid], s.X.y[mid], zAt(s.X, mid, t) + 3), lines: THREE.Mesh[] = [];
      for (let k = 0; k < 3; k++) { const c = a.clone().lerp(b, 0.5); c.y += 6 + k * 3; c.x += (k - 1) * 5; const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, c, b), 30, 0.07, 5), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 1.8, 2.4), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false })); m.visible = false; this.sides[t].add(m); lines.push(m); }
      this.anchors.set(s.id + t, { root, lines });
    }
    this.syncSections(secs, 0);
  }
  private spans = new Map<string, [THREE.Group, THREE.Group]>(); private spanCache = new Map<string, [THREE.Group, THREE.Group]>();
  /** Vakwerkbrug op de smalle route, heel of gebroken. Alleen beeld: het dek volgt het wegdek, en gebroken blijft het midden vrij. */
  private trestle(e: (typeof main), t: Timeline, broken: boolean) {
    const g = new THREE.Group(), fut = t === 1 && !this.past, K = new Kit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: fut ? 0.5 : 0.88, metalness: fut ? 0.35 : 0 }), !this.q.mobile), L = new Kit(this.cyan, false);
    const [beam, plank, pale] = fut ? [0x3a4654, 0x66727f, 0x8a98a8] : t ? [0xb8844a, 0xd2a263, 0xe0b679] : [0x5f5142, 0x7d6d5a, 0x92816b], rn = (k: number) => { const v = Math.sin(k * 127.1 + 3.7) * 43758.5; return v - Math.floor(v); };
    const i0 = Math.round(e.n * 0.2), i1 = Math.round(e.n * 0.8), at = (i: number, o: number, h: number) => [e.x[i] - e.ty[i] * o - 900, zAt(e, i, t) - 1490 + h, 650 - e.y[i] - e.tx[i] * o], hw = (i: number) => wAt(e, i, t) / 2 + 0.55, bay = Math.max(2, Math.round(5 / e.step)), H = 5.4;
    // Dek van losse planken
    for (let s = i0 * e.step, k = 0; s < i1 * e.step; s += 0.62, k++) { const f = s / e.step, i = Math.floor(f), u = f - i, a = at(i, 0, 0), b = at(i + 1, 0, 0), yaw = Math.atan2(-(b[2] - a[2]), b[0] - a[0]), p = [0, 1, 2].map((q) => a[q] + (b[q] - a[q]) * u), gone = broken && rn(k) < 0.34, w = 2 * hw(i); if (gone) { K.box(p[0], p[1] + 0.03, p[2], 0.6, w, 0.06, yaw, 0x14110e); continue; } K.box(p[0], p[1] + 0.05 + (broken ? rn(k + 9) * 0.05 : 0), p[2], 0.55, w + (rn(k + 5) - 0.5) * 0.5, 0.12, yaw + (broken ? (rn(k + 2) - 0.5) * 0.16 : (rn(k + 2) - 0.5) * 0.02), rn(k + 1) < 0.5 ? plank : pale, Math.asin((b[1] - a[1]) / Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]))); }
    for (const sd of [-1, 1]) { let n = 0; for (let i = i0; i < i1; i += bay, n++) {
      const j = Math.min(i1, i + bay), o = sd * hw(i), q = sd * hw(j), fall = (k: number) => (broken && (sd < 0 ? rn(k) < 0.75 : rn(k + 40) < 0.4) ? 0.75 + rn(k + 7) * 0.5 : 0), A = fall(n), B = fall(n + 1), top = (i_: number, o_: number, a: number) => at(i_, o_ + sd * Math.sin(a) * H, Math.cos(a) * H);
      K.beam(at(i, o, 0.1), at(j, q, 0.1), 0.42, beam, 0.7); if (fut) L.beam(at(i, o - sd * 0.24, 0.32), at(j, q - sd * 0.24, 0.32), 0.07, 0xffffff); // langsligger
      K.beam(at(i, o, -0.4), top(i, o, A), 0.34, beam); K.beam(at(i, o + sd * 0.3, 0), at(i, o + sd * 2.6, -8), 0.4, beam); K.beam(at(i, o + sd * 1.2, -3.4), at(j, q + sd * 2.3, -7), 0.22, beam); K.beam(at(i, o + sd * 0.05, 1.05), at(j, q + sd * 0.05, 1.05), 0.14, pale);
      if (!broken || (!A && !B)) { K.beam(top(i, o, 0), top(j, q, 0), 0.34, beam); if (fut) L.beam(top(i, o - sd * 0.2, 0), top(j, q - sd * 0.2, 0), 0.07, 0xffffff); n % 2 ? K.beam(at(i, o, 0.4), top(j, q, 0), 0.22, plank) : K.beam(top(i, o, 0), at(j, q, 0.4), 0.22, plank); } else if (rn(n + 60) < 0.7) K.beam(top(i, o, A), at(j, q + sd * (1.5 + rn(n) * 2), -0.6), 0.24, plank);
      if (sd > 0 && (!broken || n % 4 === 3)) { K.beam(top(i, o, 0), at(i, -hw(i), H), 0.3, beam); for (const s2 of [-1, 1]) K.beam(at(i, s2 * hw(i), H - 1.3), at(i, s2 * (hw(i) - 1.5), H), 0.18, plank); }
    } }
    K.build(g); L.build(g); return g;
  }
  syncSections(secs: Section[], dt: number) {
    for (const s of secs) {
      const mv = s.state === 'EFFECT_TRANSITION' ? Math.min(1, s.timer / 3.5) : 1;
      for (const ed of [s.X, s.Y]) { const g = this.barriers.get(ed.id + s.t); if (!g) continue; const shut = !isOpen(ed, secs, s.t); g.visible = shut; const sp = this.spans.get(ed.id + s.t); if (sp) { sp[0].visible = !shut; sp[1].visible = shut; } g.position.y = shut && s.state === 'EFFECT_TRANSITION' && ed === s.X ? (1 - mv) * 14 : 0; }
      const a = this.anchors.get(s.id + s.t)!, broken = s.integrity <= 0;
      { const b = a.root.getObjectByName('body')!; b.rotation.x += ((broken ? 1.18 : (100 - s.integrity) * 0.0012) - b.rotation.x) * Math.min(1, dt * 1.8 + (dt ? 0 : 1)); }
      const on = s.state === 'DESTRUCTION_PENDING' || s.state === 'EFFECT_ARMED';
      a.lines.forEach((l, k) => { l.visible = on; (l.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.4 * Math.abs(Math.sin(this.uni.uTime.value * (s.state === 'EFFECT_ARMED' ? 14 : 3) + k * 2)); });
    }
  }

  restore() { for (const l of [...this.felled, ...this.falling]) { l.t = 0; l.spin = 0; l.o?.set(0, 0, 0); this.pose(l, 0); } this.felled.length = this.falling.length = 0; }
  protected rot = new THREE.Matrix4(); private mv = new THREE.Matrix4();
  protected pose(l: Loose, a: number) { const X = l.x - 900, Y = l.z - 1490, Z = 650 - l.y; for (const [im, i, m] of l.at) { this.mv.makeTranslation(X + (l.o?.x ?? 0), Y + (l.o?.y ?? 0), Z + (l.o?.z ?? 0)).multiply(a ? this.rot.makeRotationAxis(l.ax, a) : this.rot.identity()).multiply(new THREE.Matrix4().makeTranslation(-X, -Y, -Z)).multiply(m); im.setMatrixAt(i, this.mv); im.instanceMatrix.needsUpdate = true; } }
  /** Rijdt er een wagen tegen iets loszittends aan, dan valt het in de rijrichting om. */
  knock(cars: Car[], t: Timeline, dt: number, hit: (l: Loose) => void) {
    for (const c of cars) {
      if (c.timeline !== t || Math.abs(c.vx) + Math.abs(c.vy) < 3) continue; const gx = Math.floor(c.x / 10), gy = Math.floor(c.y / 10), r = c.spec.halfW + 0.35;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const l of this.loose.get((gx + a) * 4096 + gy + b) ?? []) {
        if (l.t || (l.tl !== undefined && l.tl !== t)) continue; const dx = l.x - c.x, dy = l.y - c.y, f = dx * Math.cos(c.yaw) + dy * Math.sin(c.yaw), s = dy * Math.cos(c.yaw) - dx * Math.sin(c.yaw); if (Math.abs(f) > c.spec.halfL + 0.8 || Math.abs(s) > r || Math.abs(l.z - c.z) > 2) continue;
        const v = Math.hypot(c.vx, c.vy); l.ax.set(-c.vy / v, 0, -c.vx / v); l.t = 0.001; if (l.tl !== undefined) { l.o = new THREE.Vector3(); const k = 0.65 + Math.random() * 0.5; l.v = new THREE.Vector3(c.vx * k + dy * 1.5 * (Math.random() - 0.5), 2.5 + v * 0.14 * Math.random(), -c.vy * k - dx * 1.5 * (Math.random() - 0.5)); l.w = 4 + v * 0.3 * Math.random(); } this.falling.push(l); hit(l);
      }
    }
    for (let i = this.falling.length - 1; i >= 0; i--) { const l = this.falling[i]; if (l.v && l.o) { l.t += dt; l.v.y -= 13.5 * dt; l.o.addScaledVector(l.v, dt); const g = height(l.x + l.o.x, l.y - l.o.z, l.tl!) - l.z; if (l.o.y < g) { l.o.y = g; l.v.y *= -0.4; const k = Math.exp(-dt * 7); l.v.x *= k; l.v.z *= k; l.w! *= Math.exp(-dt * 4); } l.spin = (l.spin ?? 0) + l.w! * dt; this.pose(l, l.spin); if (l.t > 4) { this.falling.splice(i, 1); this.felled.push(l); } continue; }
      l.t += dt * (l.tree ? 2.2 : 4.5); this.pose(l, Math.min(1, l.t * l.t) * 1.46); if (l.t >= 1) { this.falling.splice(i, 1); this.felled.push(l); } }
  }

  update(cam: THREE.Vector3, t: Timeline, dt: number) { this.uni.uTime.value += dt; this.life.update(cam, t, dt, this.cars); this.view(cam, t); }
  /** Zet alles klaar om deze tijd te tekenen. through = gezien door een scheur vanuit de andere tijd. */
  view(cam: THREE.Vector3, t: Timeline, _through = false) {
    this.uni.uFuture.value = this.past ? 0 : t; this.uni.uPast.value = this.past ? t : 0; this.sides[0].visible = t === 0; this.sides[1].visible = t === 1;
    const k = this.q.lod * (_through && this.q.mobile ? 0.5 : 1); for (const c of this.chunks) { const d = c.c.distanceTo(cam), l = d < 190 * k ? 0 : d < 420 * k ? 1 : d < 900 * k ? 2 : 3; c.mesh[t].geometry = c.geo[t][l]; }
    for (const f of this.forests) { if (this.treeMats[1]) f.m.material = this.treeMats[t]; if (this.past) f.m.count = t ? f.few : f.all; f.m.visible = f.c.distanceTo(cam) < (this.q.mobile ? (_through ? 200 : 620) : 1300); }
  }
}

export function label(txt: string, color: string, w = 6) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 128; const x = c.getContext('2d')!; x.font = '700 84px "Segoe UI", Roboto, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; (x as unknown as { letterSpacing: string }).letterSpacing = '10px'; x.fillStyle = color; x.fillText(txt, 512, 68, 1000);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return new THREE.Mesh(new THREE.PlaneGeometry(w, w / 8), new THREE.MeshBasicMaterial({ map: t, transparent: true, color: new THREE.Color(1.5, 1.5, 1.5) }));
}
const chevCache = new Map<string, THREE.Material>();
function chevron(dir: number, t: Timeline, past: boolean) {
  const k = `${dir}${t}${past}`; let m = chevCache.get(k);
  if (!m) { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d')!; x.fillStyle = t ? (past ? '#f1ead8' : '#0c1418') : '#c9b48a'; x.fillRect(0, 0, 128, 128); x.strokeStyle = t ? (past ? '#c8231a' : '#62e4ff') : '#8f2d12'; x.lineWidth = 22; x.beginPath(); x.moveTo(64 - dir * 26, 20); x.lineTo(64 + dir * 26, 64); x.lineTo(64 - dir * 26, 108); x.stroke(); const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; m = t && !past ? new THREE.MeshBasicMaterial({ map: tx, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ map: tx, roughness: 0.9, side: THREE.DoubleSide }); chevCache.set(k, m); }
  const p = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7), m); p.castShadow = true; return p;
}
