import * as THREE from 'three';
import { PORTALS, TRACK, edgeById, main, mainAt, stationAt, wAt, zAt, type Edge, type Timeline } from './track';
import { height, roadDist } from './terrain';
import { TREES } from './scatter';
import type { Car } from './sim';
import { toW, yawToW, type World } from './world';

/**
 * Scheuren in de werkelijkheid. Ze hangen in de baan zelf en door de opening zie je dezelfde plek in de andere tijd:
 * die wordt elk beeld met dezelfde camera getekend, afgekapt op het vlak van de scheur.
 */
type Kind = 'in' | 'out' | 'subA' | 'subB' | 'view';
export interface Rift { kind: Kind; /** Vanuit deze tijd staat hij open. */ from: Timeline; pos: THREE.Vector3; fwd: THREE.Vector3; station: number; w: number; h: number; branch: number; mesh: THREE.Mesh; mat: THREE.ShaderMaterial; open: number; pulse: number; box: THREE.Vector3[] }

const NOISE = `float h1(float p){ return fract(sin(p*127.1)*43758.5453); } float h2(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
float jag(float x){ float i=floor(x), f=x-i; return mix(h1(i),h1(i+1.),f)-.5; }
float ns(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+1.),f.x),f.y); }
// Hoekige lijn die in de tijd van vorm verandert: schokkerig van de ene knik naar de volgende.
float jm(float x, float t){ float i=floor(t), f=smoothstep(.25,.85,t-i); return mix(jag(x+h1(i)*57.),jag(x+h1(i+1.)*57.),f); }`;
const VERT = 'varying vec2 vP; varying vec4 vS; uniform mat4 uVP; void main(){ vP=position.xy; vec4 w=modelMatrix*vec4(position,1.); vS=uVP*w; gl_Position=projectionMatrix*viewMatrix*w; }';
const FRAG = (bolts: number) => `varying vec2 vP; varying vec4 vS; uniform sampler2D uTex; uniform vec2 uSize; uniform vec3 uRim, uCore, uHaze; uniform float uTime, uOpen, uSeed, uLive, uGain, uPulse;
${NOISE}
float wild(float y, float v, float k){ float T=uTime+k*3.1, up=.35+.65*smoothstep(.02,.3,v), big=1.+uPulse*1.6;
  float w = jm(y*.32+k-T*.25, T*.85)*uSize.x*.17 + jm(y*1.05-T*.9, T*2.1)*1.25 + jm(y*3.1+T*1.5, T*5.5)*.62; // kronkelen, rafelen, trillen
  float g = y-uSize.y*(fract(T*.19)*1.35-.15); w += exp(-g*g*.55)*(.5+.5*sin(T*23.+y*4.))*1.35; // een golf die langs de rand omhoog loopt
  float q = floor(T*3.7); w += step(.74,h1(q+k))*exp(-fract(T*3.7)*3.)*jag(y*1.7+q*9.)*2.6; // plotse schok
  return w*up*big*(1.-.45*v); }
// Rand van de scheur op hoogte y: hoekig gebroken, breed op de weg en spits naar boven.
float rim(float y, float s, float t){ float v=clamp(y/uSize.y,0.,1.); float k=uSeed*7.3+s*19.7; float a=mix(.9,1.9,h1(k)); return uSize.x*.5*pow(max(0.,1.-v),a*.72)*(1.+.55*v) + jag(y*.30+k)*uSize.x*.30*smoothstep(.06,.4,v)*(1.-.6*v) + jag(y*.95+k*2.)*1.7*smoothstep(0.,.25,v) + jag(y*2.9+k*3.+t)*.62 + wild(y,v,k); }
float lean(float y){ float v=max(0.,y)/uSize.y; return (h1(uSeed*4.1)-.5)*uSize.x*.75*v*v + jag(y*.5+uSeed*6.)*1.5*smoothstep(0.,.3,v) + (sin(uTime*1.1+uSeed*3.)+.6*sin(uTime*2.7+uSeed+v*3.))*uSize.x*.045*v*v; }
void main(){
  float fl = floor(uTime*11.), t = h1(fl+uSeed)*3.; vec2 vQ=vec2(vP.x-lean(vP.y),vP.y); float y=vP.y, br=.06*sin(uTime*1.7+uSeed*5.);
  float R = rim(y,1.,t*.12)+br, L = -rim(y,-1.,t*.12)-br, top = uSize.y - y;
  float nip = smoothstep(.72,1.,y/uSize.y); R = mix(R,.05,nip); L = mix(L,-.05,nip);
  float d = min(min(R-vQ.x, vQ.x-L)*.82, top*.7);
  d += (ns(vec2(vP.x*1.5+uSeed*5.,y*1.5-uTime*1.9))-.5)*1.5*exp(-abs(d)*1.1)*smoothstep(0.,1.5,y); // stukken scheuren los van de rand en vloeien terug
  float inside = smoothstep(-.02,.05,d);
  float n = ns(vec2(y*.9+uSeed*9., uTime*2.4)), k = .55+.75*n+.5*h1(fl*1.7+uSeed)*step(.72,h1(fl+uSeed*3.));
  float a = abs(d); float line = exp(-a*11.)*4.2*k + exp(-a*3.2)*.5*k + exp(-a*.8)*.06, tip = exp(-max(0.,y-uSize.y)*2.2); line *= tip;
  // Vertakte bliksem vanuit de rand, in de breuk en erbuiten
  float bolt=0.; for(int i=0;i<${bolts};i++){ float q=float(i), s=mod(q,2.)*2.-1., by=uSize.y*(.10+.88*h1(q*3.1+uSeed*11.)); vec2 o=vec2(s>0.? rim(by,1.,0.): -rim(by,-1.,0.), by); float an=(h1(q*5.7+uSeed)-.38)*1.9; vec2 dir=vec2(s*cos(an),sin(an)); vec2 e=vP-o-vec2(lean(by),0.); float u=dot(e,dir), v=dot(e,vec2(-dir.y,dir.x)); float len=uSize.x*(.22+.34*h1(q*7.7+uSeed*2.)); v-=jag(u*1.1+q*13.+uSeed)*u*.55+jag(u*4.3+q*7.+t)*.32; float on=smoothstep(-.1,.1,u)*smoothstep(len,len*.3,u); float fk=.25+.9*step(.45,h1(fl*.37+q*2.3+uSeed)); bolt+=(exp(-abs(v)*22.)*3.4+exp(-abs(v)*4.)*.28)*on*fk; }
  // Glasscherven langs de rand breken het beeld
  vec2 cell=floor(vec2(vP.x*1.1+jag(y*1.9)*1.6, y*.9+jag(vP.x*1.7)*1.4)); vec2 sh=(vec2(h2(cell+uSeed),h2(cell+uSeed+31.))-.5)*exp(-max(d,0.)*.85)*.055; sh += (vec2(ns(vec2(y*1.3-uTime*2.2,vP.x)),ns(vec2(vP.x*1.3,y+uTime*1.8)))-.5)*exp(-max(d,0.)*.45)*.045; // het beeld golft mee met de rand
  vec2 uv = vS.xy/vS.w*.5+.5; vec3 c = mix(uHaze, texture2D(uTex, clamp(uv+sh,.002,.998)).rgb*uGain, uLive);
  c *= 1.+.35*exp(-max(d,0.)*.8)*(h2(cell*1.7+uSeed)-.3);
  float op = inside*uOpen, hot = (.42+.58*uOpen)*(1.+uPulse*1.5)*mix(.38,1.,smoothstep(4.,20.,vS.w))*smoothstep(uSize.x*.874,uSize.x*.72,abs(vP.x)); op *= step(abs(vP.x),uSize.x*.86);
  vec3 g = (uRim*(line+bolt) + uCore*(exp(-a*26.)*4.2*k*tip + bolt*.35))*hot;
  // Vonken laten los en stijgen op
  vec2 sp = vec2(vP.x*1.15+jag(y*.4+uTime*.3)*1.2, y*.8-uTime*(1.6+h1(uSeed)*.8)), sc = floor(sp), so = fract(sp)-.25-.5*vec2(h2(sc+3.1),h2(sc+7.7)); float sk = step(.80,h2(sc+uSeed))*exp(-dot(so,so)*420.)*exp(-a*.5)*tip*(.5+.5*sin(uTime*17.+h2(sc)*40.)); g += (uRim*1.5+uCore)*sk*5.*hot;
  float al = clamp(op + min(.85,exp(-a*9.)*hot*tip),0.,1.); if (al<.03 && g.r+g.g+g.b<.035) discard;
  gl_FragColor = vec4(c*op+g, al);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Kijkscheuren zijn paars en hangen los van de grond: daar kun je niet door. */ const VIEW = new THREE.Color(1.15, 0.28, 2.0);
const PAD = 1.75, TO = [new THREE.Color(0.22, 0.62, 2.1), new THREE.Color(1.1, 1.25, 1.9)], BACK = [new THREE.Color(1.9, 0.62, 0.14), new THREE.Color(2.0, 1.45, 0.8)];

export class Rifts {
  group = new THREE.Group(); list: Rift[] = []; /** Opdracht om nu te wisselen van beeld, zodra de camera door het vlak is. */
  private rt: THREE.WebGLRenderTarget; private cam = new THREE.PerspectiveCamera(); private vp = { value: new THREE.Matrix4() }; private tex: { value: THREE.Texture | null } = { value: null }; private gain = { value: 1 }; private uTime: { value: number };
  private cracks: { m: THREE.Mesh; r: Rift }[] = []; private shown: Timeline = 0;
  constructor(private world: World, private mobile: boolean) {
    this.uTime = world.uni.uTime; this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: mobile ? 0 : 4 }); this.tex.value = this.rt.texture;
    const city = !!TRACK.city, z1 = (e: Edge, i: number) => toW(e.x[i], e.y[i], zAt(e, i, 1)).clone();
    const put = (kind: Kind, from: Timeline, e: Edge, i: number, w: number, h: number, branch: number, up = 0, side = 0, turn = 0) => {
      const p = z1(e, i), yaw = Math.atan2(e.ty[i], e.tx[i]); p.x -= e.ty[i] * side; p.z -= e.tx[i] * side; if (kind === 'view') p.y = height(p.x + 900, 650 - p.z, 0) - 1490; p.y += up; this.add(kind, from, p, yaw + turn, stationAt(e, i), w, h, branch); };
    TRACK.rifts.forEach((b, k) => {
      const e = edgeById.get(b.lane)!, at = PORTALS.find((p) => p.id === b.lane)!.at; let i = 0; while (i < e.n - 1 && stationAt(e, i) < at) i++;
      put('in', 0, e, i, 9.6, 12.5, k); const o = mainAt(b.out); put('out', 1, main, o, wAt(main, o, 1) + 8, 21, k);
      if (b.air) { const a = edgeById.get(b.air)!; let j = 0; while (j < a.n - 1 && stationAt(a, j) < b.out) j++; put('out', 1, a, j, wAt(a, j, 1) + 9, 21, k, -4); }
      for (const [s, t, id] of b.subs) { if (id) { const l = edgeById.get(id)!, idx = (st: number) => Math.round(((st - l.from) / (l.to - l.from)) * (l.n - 1)); put('subA', 1, l, idx(s), 15, 17, k, -2.5); put('subB', 0, l, idx(t), 17, 17, k, -2.5); continue; } const p = mainAt(s), q = mainAt(t); put('subA', 1, main, p, wAt(main, p, 1) + 7, 17, k, 0); put('subB', 0, main, q, wAt(main, q, 1) + 7, 17, k, 0); }
    });
    this.lookouts(); this.group.add(...this.zaps);
    this.rubble(city); world.group.add(this.group);
  }
  private add(kind: Kind, from: Timeline, pos: THREE.Vector3, yaw: number, station: number, w: number, h: number, branch: number) {
    const seed = Math.abs(Math.sin(this.list.length * 12.9 + station)) * 10, back = from === 1, l = this.world.look[1 - from], hz = new THREE.Color(l.fog).multiplyScalar(0.9);
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG(this.mobile ? 4 : 9), transparent: true, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uTex: this.tex, uVP: this.vp, uTime: this.uTime, uGain: this.gain, uSize: { value: new THREE.Vector2(w, h) }, uRim: { value: kind === 'view' ? VIEW : back ? BACK[0] : TO[0] }, uCore: { value: back ? BACK[1] : TO[1] }, uHaze: { value: hz }, uOpen: { value: 1 }, uSeed: { value: seed }, uLive: { value: 0 }, uPulse: { value: 0 } } });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w * PAD, h * 1.32).translate(0, h * 0.66 - 1.6, 0), mat); m.position.copy(pos); m.rotation.y = yawToW(yaw); m.renderOrder = 6; this.group.add(m);
    const box = [[-1, 0], [1, 0], [-1, 1], [1, 1]].map(([a, b]) => new THREE.Vector3(a * w * 0.5 * PAD, b * h - (b ? 0 : 1), 0).applyEuler(m.rotation).add(pos));
    this.list.push({ kind, from, pos, fwd: new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), station, w, h, branch, mesh: m, mat, open: 1, pulse: 0, box });
  }

  /** Kijkscheuren naast de weg in het heden, op de plekken waar je erdoorheen het langst en van het dichtst bij tegenstanders in de andere tijd ziet rijden. */
  private lookouts() {
    if (TRACK.city) return; // in de stad staan de gevels in de weg
    const dist = (x: number, y: number) => Math.min(...[0, 1].map((t) => roadDist(x, y, t as Timeline)));
    for (const b of TRACK.rifts) { const at = PORTALS.find((p) => p.id === b.lane)!.at; for (let n = 0, was = -1e9; n < 2; n++) { let best = 0.15, spot: (() => void) | null = null;
      for (let s = at + 75; s < b.out - 50; s += 6) { if (Math.abs(s - was) < 220 || b.subs.some(([p, q]) => s > p - 60 && s < q + 30)) continue;
        const c = mainAt(s), eyes = [60, 48, 36, 26].map((d) => mainAt(s - d)), trees = TREES.filter((q) => Math.hypot(q.x - main.x[c], q.y - main.y[c]) < 60);
        for (const sd of [-1, 1]) for (const o of [7, 10, 14, 19, 25]) { const w = sd * (Math.max(wAt(main, c, 0), wAt(main, c, 1)) / 2 + o), x = main.x[c] - main.ty[c] * w, y = main.y[c] + main.tx[c] * w; if (dist(x, y) < 6.2) continue; const z = height(x, y, 0), m = eyes[1]; if (Math.abs(z - zAt(main, c, 0)) > 4) continue;
          let score = 0; for (const e of eyes) { const ax = main.x[e], ay = main.y[e], az = zAt(main, e, 0) + 2.6, rx = x - ax, ry = y - ay, r = Math.hypot(rx, ry);
            for (let g = s - 10; g < s + 110 && g < b.out; g += 10) { const k = mainAt(g), dx = main.x[k] - ax, dy = main.y[k] - ay, D = Math.hypot(dx, dy), gz = zAt(main, k, 1) + 1.1, f = (dx * rx + dy * ry) / D, off = Math.abs(dx * ry - dy * rx) / D, up = az + ((gz - az) * f) / D - z - 0.8; if (f < 8 || D < f + 6 || off > 4.6 || up < 0.4 || up > 8) continue;
              let ok = true; for (let q = 5; q < D - 5 && ok; q += 4) if (height(ax + (dx * q) / D, ay + (dy * q) / D, q < f ? 0 : 1) > az + ((gz - az) * q) / D - 0.2) ok = false; if (!ok) continue;
              if (trees.some((q) => { const u = ((q.x - ax) * dx + (q.y - ay) * dy) / D; return u > 0 && u < r && Math.abs((q.x - ax) * dy - (q.y - ay) * dx) / D < 2.5; })) continue; score += 1 / D; } }
          if (score > best) { const yaw = Math.atan2(y - main.y[m], x - main.x[m]); best = score; spot = () => { was = s; const p = toW(x, y, z).clone(); p.y += 0.8; this.add('view', 0, p, yaw, s, 13, 13, -1); }; } } }
      (spot as (() => void) | null)?.(); } }
  }
  /** Zwevende brokken, losgescheurde wanden naast de beginscheur, gloeiende barsten in de weg en pijlborden. */
  private rubble(city: boolean) {
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), rn = (k: number) => { const v = Math.sin(k * 91.7 + 3.1) * 43758.5; return v - Math.floor(v); };
    const g = new THREE.IcosahedronGeometry(1, 1), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const f = 0.62 + 0.55 * rn(Math.round(P.getX(i) * 50) * 3 + Math.round(P.getY(i) * 50) * 7 + Math.round(P.getZ(i) * 50) * 11); P.setXYZ(i, P.getX(i) * f, P.getY(i) * f * 0.8, P.getZ(i) * f); } g.computeVertexNormals();
    const per = this.mobile ? 12 : 26, rock = new THREE.MeshStandardMaterial({ color: city ? 0x6f7276 : 0x59544e, roughness: 0.95, flatShading: true }); rock.onBeforeCompile = (s) => { s.uniforms.uTime = this.uTime; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', '#include <begin_vertex>\n{ float a=uTime*(.25+fract(instanceMatrix[3].x*.37)*.5)+instanceMatrix[3].z; mat2 r=mat2(cos(a),-sin(a),sin(a),cos(a)); transformed.xz=r*transformed.xz; transformed.y+=sin(a*1.7)*.5; }'); };
    const im = new THREE.InstancedMesh(g, rock, per * this.list.length); let n = 0; const o = new THREE.Vector3();
    this.list.forEach((r, k) => { for (let i = 0; i < per; i++) { const a = rn(k * 40 + i), low = i % 3 === 0, s = i % 2 ? 1 : -1, v = low ? 0.25 + a * 0.3 : 0.5 + a * 0.65, x = s * r.w * (0.5 * Math.pow(Math.max(0, 1 - Math.min(1, v) ** 2), 0.6) + 0.10 + rn(k * 77 + i) * 0.22), z = (rn(k * 13 + i * 3) - 0.5) * 5; o.set(x, v * r.h, z).applyEuler(r.mesh.rotation).add(r.pos); const sc = (0.12 + rn(i * 7 + k) ** 3 * 0.75) * (r.w > 14 ? 1.25 : 1); im.setMatrixAt(n++, M.compose(o, q.setFromEuler(eu.set(a * 6, i, k)), new THREE.Vector3(sc, sc, sc))); } });
    im.count = n; im.frustumCulled = false; this.group.add(im);
    // Barsten lopen over het wegdek naar de scheur toe
    const edge = (r: Rift, t: Timeline) => { const W = r.w * 0.62, N = 12, K = 14, p: number[] = [], uv: number[] = [], ix: number[] = [], c = Math.cos(r.mesh.rotation.y), s = Math.sin(r.mesh.rotation.y); for (let a = 0; a <= K; a++) for (let b = 0; b <= N; b++) { const u = (b / N - 0.5) * 2 * W, v = -17 + (a / K) * 24, x = r.pos.x + c * u + s * v, z = r.pos.z - s * u + c * v; p.push(x, height(x + 900, 650 - z, t) - 1490 + 0.1, z); uv.push(u, v); if (a && b) { const i = a * (N + 1) + b; ix.push(i - N - 2, i - 1, i - N - 1, i - N - 1, i - 1, i); } } const q2 = new THREE.BufferGeometry(); q2.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); q2.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); q2.setIndex(ix); return q2; };
    for (const r of this.list) { if (r.kind === 'view' || r.pos.y - (height(r.pos.x + 900, 650 - r.pos.z, r.from) - 1490) > 1.5) continue;
      const m = new THREE.Mesh(edge(r, r.from), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, blending: THREE.AdditiveBlending, uniforms: { uTime: this.uTime, uRim: r.mat.uniforms.uRim, uSeed: r.mat.uniforms.uSeed, uW: { value: r.w * 0.5 } }, vertexShader: 'varying vec2 vP; void main(){ vP=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
        fragmentShader: `varying vec2 vP; uniform float uTime, uSeed, uW; uniform vec3 uRim; ${NOISE} void main(){ float c=0., z=-vP.y; for(int i=0;i<5;i++){ float q=float(i), x0=(h1(q*3.3+uSeed)-.5)*1.7*uW, L=6.+10.*h1(q+uSeed*2.); float x=vP.x-x0-jag(z*.55+q*9.+uSeed)*2.6-jag(z*2.3+q*5.)*.6; float w=.05+.10*smoothstep(L,0.,z); c+=(smoothstep(w,0.,abs(x))*2.4+exp(-abs(x)*3.)*.18)*smoothstep(L,L*.4,z)*step(-4.,z); } float wash=exp(-abs(vP.y)*.28)*smoothstep(uW*1.2,uW*.5,abs(vP.x))*.10; c*=.7+.3*sin(uTime*5.+vP.y); gl_FragColor=vec4(uRim*(c+wash)*smoothstep(7.,3.,vP.y),1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` })); m.renderOrder = 2; this.group.add(m); this.cracks.push({ m, r }); }
    // Ledborden in de buitenbocht: de gele pijlen wijzen waar de weg heen gaat, de scheur staat rechtdoor
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128; const x = cv.getContext('2d')!; x.fillStyle = '#0b0c0e'; x.fillRect(0, 0, 256, 128); x.strokeStyle = '#ffc21a'; x.lineWidth = 20; for (const a of [30, 104, 178]) { x.beginPath(); x.moveTo(a, 20); x.lineTo(a + 44, 64); x.lineTo(a, 108); x.stroke(); } const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; const tl = tx.clone(); tl.wrapS = THREE.RepeatWrapping; tl.repeat.x = -1; tl.offset.x = 1; tl.needsUpdate = true;
    const led = [tx, tl].map((t) => new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(1.9, 1.9, 1.9) })), post = new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.6, metalness: 0.5 });
    for (const p of PORTALS) { const e = edgeById.get(p.id)!, right = p.off > 0, sd = right ? 1 : -1; for (const [st, off] of [[p.from - 42, 2.4], [p.from - 22, 2.4], [p.from - 2, 2.6]]) { const i = mainAt(st), w = sd * (wAt(main, i, 0) / 2 + off), X = main.x[i] + main.ty[i] * w, Y = main.y[i] - main.tx[i] * w, b = new THREE.Group(); toW(X, Y, Math.max(height(X, Y, 0), zAt(main, i, 0) - 0.6), b.position); b.rotation.y = yawToW(Math.atan2(main.ty[i], main.tx[i])) + Math.PI + sd * 0.25; const f = new THREE.Mesh(new THREE.PlaneGeometry(3, 1.5), led[right ? 1 : 0]); f.position.set(0, 2.1, 0.1); const k = new THREE.Mesh(new THREE.BoxGeometry(3.15, 1.65, 0.16), post); k.position.y = 2.1; b.add(f, k); for (const s of [-1.2, 1.2]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.6, 0.12), post); l.position.set(s, 0.4, 0); b.add(l); } this.world.sides[0].add(b); } void e; }
  }

  /** Lichtflits met bliksemtakken in het vlak van de scheur, op de plek waar iemand erdoor schiet. */
  private zaps = [0, 1, 2, 3].map(() => { const m = new THREE.Mesh(new THREE.PlaneGeometry(26, 26), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uAge: { value: 9 }, uK: { value: 1 }, uSeed: { value: 0 }, uRim: { value: TO[0] }, uCore: { value: TO[1] } }, vertexShader: 'varying vec2 vP; varying float vD; void main(){ vP=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); vD=gl_Position.w; }',
    fragmentShader: `varying vec2 vP; varying float vD; uniform float uAge, uSeed, uK; uniform vec3 uRim, uCore; ${NOISE} void main(){ float r=length(vP), k=max(0.,1.-uAge/.5), q=floor(uAge*30.); float core=exp(-r*(.45+(1.-uK)*.9+uAge*2.))*k*(3.+6.*k); float R=uAge*30., ring=exp(-abs(r-R-jag(atan(vP.y,vP.x)*5.+uSeed)*1.6)*2.2)*k*1.6; float b=0.;
      for(int i=0;i<8;i++){ float n=float(i), a=(n+h1(n+uSeed))*.785, c=cos(a), s=sin(a); float u=vP.x*c+vP.y*s, v=-vP.x*s+vP.y*c, L=4.5+7.*h1(n*3.+uSeed); v-=jag(u*.8+n*9.+q*3.)*1.5*smoothstep(0.,2.,u)+jag(u*2.9+n*5.+q)*.45; b+=(exp(-abs(v)*13.)*3.+exp(-abs(v)*3.)*.25)*smoothstep(-.2,.3,u)*smoothstep(L,L*.35,u)*step(.25,h1(q+n*2.7)); }
      vec3 g=(uRim*(ring+b*k*1.3+core*.6)+uCore*(core+b*k*.5))*smoothstep(13.,9.,r)*mix(.3,1.,smoothstep(4.,20.,vD))*uK; if(g.r+g.g+g.b<.01) discard; gl_FragColor=vec4(g,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` })); m.renderOrder = 7; m.visible = false; return m; }); private zi = 0;
  /** Alleen voor het opwarmen: deze scheur helemaal open. */
  show(r: Rift) { for (const q of this.list) { q.mesh.visible = true; q.open = 1; q.mat.uniforms.uOpen.value = q.open; } this.zaps.forEach((z) => { z.visible = true; z.position.copy(r.pos); }); }
  /** Iemand gaat door de breuk: hij klapt even open, ook voor wie er zelf niet door kan. */
  burst(c: Car, k = 1): Rift | null { let b: Rift | null = null, d = 40; const p = toW(c.x, c.y, c.z); for (const r of this.list) { if (r.kind === 'view') continue; const q = r.pos.distanceTo(p); if (q < d) { d = q; b = r; } } if (b) { b.pulse = Math.max(b.pulse, 0.25 + 0.75 * k); const z = this.zaps[(this.zi = (this.zi + 1) % this.zaps.length)], u = (z.material as THREE.ShaderMaterial).uniforms, e = b.fwd.x * (p.x - b.pos.x) + b.fwd.z * (p.z - b.pos.z), d = e + 0.8 * (Math.sign(b.fwd.x * c.vx - b.fwd.z * c.vy) || 1); z.position.set(p.x - b.fwd.x * d, p.y + 1, p.z - b.fwd.z * d); z.rotation.y = b.mesh.rotation.y; u.uAge.value = 0; u.uK.value = k; u.uSeed.value = (this.zi * 7.3 + b.station) % 31; u.uRim.value = b.mat.uniforms.uRim.value; u.uCore.value = b.mat.uniforms.uCore.value; z.renderOrder = b.mesh.renderOrder + 1; z.visible = true; } return b; }

  /** Is dit vlak al voorbij de camera? */
  passed(r: Rift, cam: THREE.Vector3) { return r.fwd.x * (cam.x - r.pos.x) + r.fwd.z * (cam.z - r.pos.z) > -0.25; }

  update(shown: Timeline, me: Car, dt: number, cam: THREE.Vector3) {
    for (const z of this.zaps) { const u = (z.material as THREE.ShaderMaterial).uniforms.uAge; u.value += dt; z.visible = u.value < 0.5; }
    this.shown = shown; const range = this.mobile ? 260 : 420;
    for (const r of this.list) {
      const d = r.pos.distanceTo(cam), can = r.from === shown && (r.kind === 'view' ? true : r.kind === 'in' ? me.branch < 0 || r.branch === me.branch : me.branch === r.branch || (r.kind === 'out' && shown === 1));
      r.pulse = Math.max(0, r.pulse - dt * 1.15); const want = Math.max(can ? 1 : 0, Math.min(1, r.pulse * 1.8)); r.open += (want - r.open) * (dt ? 1 - Math.exp(-dt * (want > r.open ? 22 : 7)) : 1); if (r.open < 0.01) r.open = 0;
      r.mesh.visible = d < range && (r.kind !== 'view' || can); const u = r.mat.uniforms; u.uOpen.value = r.open; u.uPulse.value = r.pulse; 
    }
    for (const c of this.cracks) c.m.visible = c.r.mesh.visible && c.r.from === shown && c.r.open > 0.4;
  }

  /** Tekent de andere tijd achter de dichtstbijzijnde open scheur. Geeft false als er niets te tekenen viel. */
  render(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, swap: (t: Timeline, all: boolean) => void, back: () => void, hide: THREE.Object3D[]) {
    this.vp.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); const range = this.mobile ? 85 : 230, v = new THREE.Vector3(), eye = cam.position; let near: Rift | null = null, nd = 1e9, x0 = 1, y0 = 1, x1 = -1, y1 = -1;
    for (const q of this.list) {
      q.mat.uniforms.uLive.value = 0; if (!q.mesh.visible || q.open < 0.02) continue; const d = q.pos.distanceTo(eye); if (d > range) continue;
      let a0 = 9, a1 = -9, b0 = 9, b1 = -9, behind = 0; for (const p of q.box) { v.copy(p).applyMatrix4(cam.matrixWorldInverse); if (v.z > -0.4) { behind++; continue; } v.applyMatrix4(cam.projectionMatrix); a0 = Math.min(a0, v.x); a1 = Math.max(a1, v.x); b0 = Math.min(b0, v.y); b1 = Math.max(b1, v.y); }
      if (behind === 4) continue; if (behind) { a0 = b0 = -1; a1 = b1 = 1; } if (a0 > 1 || a1 < -1 || b0 > 1 || b1 < -1) continue;
      x0 = Math.min(x0, a0); x1 = Math.max(x1, a1); y0 = Math.min(y0, b0); y1 = Math.max(y1, b1); if (d < nd) { nd = d; near = q; } q.mat.uniforms.uLive.value = THREE.MathUtils.clamp((range - d) / 30, 0, 1);
    }
    if (!near) return false;
    const sz = r.getDrawingBufferSize(new THREE.Vector2()), k = this.mobile ? 0.55 : 0.8, W = Math.max(64, Math.round(sz.x * k)), H = Math.max(64, Math.round(sz.y * k)); if (this.rt.width !== W || this.rt.height !== H) this.rt.setSize(W, H);
    const m = 0.06; x0 = Math.max(-1, x0 - m); y0 = Math.max(-1, y0 - m); x1 = Math.min(1, x1 + m); y1 = Math.min(1, y1 + m);
    const px = Math.floor((x0 * 0.5 + 0.5) * W), pw = Math.max(4, Math.min(W - px, Math.ceil((x1 - x0) * 0.5 * W))), py = Math.floor((y0 * 0.5 + 0.5) * H), ph = Math.max(4, Math.min(H - py, Math.ceil((y1 - y0) * 0.5 * H)));
    // Zelfde camera, maar alleen het stuk beeld achter de scheur
    const c = this.cam; c.position.copy(cam.position); c.quaternion.copy(cam.quaternion); c.updateMatrixWorld(); const E = c.projectionMatrix.copy(cam.projectionMatrix).elements, sx = W / pw, sy = H / ph, cx = ((px + pw / 2) / W) * 2 - 1, cy = ((py + ph / 2) / H) * 2 - 1;
    for (let i = 0; i < 4; i++) { const w = E[i * 4 + 3]; E[i * 4] = (E[i * 4] - cx * w) * sx; E[i * 4 + 1] = (E[i * 4 + 1] - cy * w) * sy; }
    const n = near.fwd.clone(), dist = n.dot(v.copy(near.pos).sub(eye)); if (dist < 0) n.negate();
    if (Math.abs(dist) > 0.6) { const pl = new THREE.Plane(n, -n.dot(near.pos) + 0.05).applyMatrix4(c.matrixWorldInverse), q = new THREE.Vector4((Math.sign(pl.normal.x) + E[8]) / E[0], (Math.sign(pl.normal.y) + E[9]) / E[5], -1, (1 + E[10]) / E[14]), w = new THREE.Vector4(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant); w.multiplyScalar(2 / w.dot(q)); E[2] = w.x; E[6] = w.y; E[10] = w.z + 1; E[14] = w.w; }
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert(); c.near = cam.near; c.far = cam.far;
    const o = (1 - this.shown) as Timeline, vis = hide.map((h) => h.visible), su = r.shadowMap.autoUpdate, old = r.getRenderTarget(); this.group.visible = false; hide.forEach((h) => (h.visible = false)); r.shadowMap.autoUpdate = false; this.tex.value = null; this.gain.value = this.world.look[o].exp / this.world.look[this.shown].exp;
    swap(o, near.from !== this.shown); this.rt.viewport.set(px, py, pw, ph); this.rt.scissor.set(px, py, pw, ph); this.rt.scissorTest = true; r.setRenderTarget(this.rt); r.clear(); r.render(scene, c); r.setRenderTarget(old); back();
    this.group.visible = true; hide.forEach((h, i) => (h.visible = vis[i])); r.shadowMap.autoUpdate = su; this.tex.value = this.rt.texture; return true;
  }
  dispose() { this.rt.dispose(); this.group.removeFromParent(); }
}
