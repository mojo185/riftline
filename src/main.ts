import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import './style.css';
import { DualWorld } from './dualworld';
import { PastWorld } from './pastworld';
import { first } from './sections';
import { World, toW, type Quality } from './world';
import { NeonWorld } from './neonworld';
import { Fleet } from './cars';
import { Fx } from './fx';
import { Rifts, type Rift } from './rifts';
import { Pace } from './pace';
import { Controls } from './input';
import { Sound } from './audio';
import { $, Hud, fmt } from './hud';
import { SPECS, Sim, type Car, type ClassId, type SimEvent } from './sim';
import { Net, cleanCode, cleanName, newCode, type StartMsg } from './net';
import { WN, height, wallDist } from './terrain';
import { DEFS, EDGES, TRACK, WALL, main as road, useTrack, type Timeline, type TrackId } from './track';

const coarse = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900;
const Q: Quality = coarse ? { mobile: true, shadow: 1024, trees: 0.6, lod: 0.55, particles: 500 } : { mobile: false, shadow: 2048, trees: 1, lod: 1, particles: 1400 };
document.body.classList.toggle('touch', coarse);

const renderer = new THREE.WebGLRenderer({ canvas: $<HTMLCanvasElement>('gl'), antialias: coarse, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(62, 1, 0.3, 9000);
let world: World = new World(Q); const fleet = new Fleet(), fx = new Fx(Q.particles), sound = new Sound(), ctl = new Controls($('touch')), hud = new Hud();
const sun = new THREE.DirectionalLight(0xffffff, 3); sun.castShadow = true; sun.shadow.mapSize.set(Q.shadow, Q.shadow); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05;
const R = coarse ? 42 : 70; Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 1, far: 420 });
/** Koplampen van de speler, alleen aan in het donker. */
const head = new THREE.SpotLight(0xe6efff, 0, 95, 0.52, 0.65, 1.6);
const roofLight = new THREE.AmbientLight(0xdfe8ee, 0);
scene.add(roofLight, head, head.target, fleet.group, fx.points, fx.sparks, sun, sun.target); scene.fog = new THREE.FogExp2(0xffffff, 0.001);

let shown: Timeline = 0, rifts: Rifts | null = null; /** Je wagen is al door de scheur, de camera nog niet. */ let crossing: { r: Rift; t: number } | null = null;
function look(t: Timeline) {
  shown = t; crossing = null; renderer.shadowMap.autoUpdate = !world.look[t].noShadow; light(t);
}
/** Lucht en licht van een tijd. Het aantal lampen blijft gelijk, anders moeten alle materialen opnieuw gebouwd worden. */
function light(t: Timeline) {
  const l = world.look[t]; head.intensity = l.head ? 260 : 0; sun.shadow.intensity = l.noShadow ? 0 : 1; scene.background = world.sky[t]; scene.environment = world.env[t]; scene.environmentIntensity = l.env; scene.backgroundIntensity = l.bg;
  sun.color.set(l.col); sun.intensity = l.pow; (scene.fog as THREE.FogExp2).color.set(l.fog); (scene.fog as THREE.FogExp2).density = l.dens; renderer.toneMappingExposure = l.exp;
}
function through() {
  const own = fleet.views[sim.cars.indexOf(me)], ei = scene.environmentIntensity, si = sun.intensity, sp = sun.position.clone(), rl = roofLight.intensity; renderer.toneMappingExposure = 1;
  rifts?.render(renderer, scene, cam, (t, all) => { light(t); renderer.toneMappingExposure = 1; roofLight.intensity = 0; sun.position.copy(sun.target.position).addScaledVector(world.look[t].sun, 210); world.view(cam.position, t, true); fleet.side(t, own, all); },
    () => { light(shown); scene.environmentIntensity = ei; sun.intensity = si; sun.position.copy(sp); roofLight.intensity = rl; world.view(cam.position, shown); fleet.side(shown, own); if (mode === 'menu') fleet.views.forEach((v) => (v.root.visible = v === own)); }, coarse ? [fx.points, fx.sparks, ...world.extras] : [fx.points, fx.sparks]); renderer.toneMappingExposure = world.look[shown].exp;
}

let composer: EffectComposer | null = null;
if (!coarse) { composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 })); composer.addPass(new RenderPass(scene, cam)); composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.22, 0.5, 1.0)); composer.addPass(new OutputPass()); }
let pr = Math.min(devicePixelRatio, coarse ? 1.5 : 1.75);
const pace = new Pace(), prMax = pr;
function size() { const w = innerWidth, h = innerHeight; pr = prMax * pace.level.k; fx.rate = pace.level.fx; renderer.setPixelRatio(pr); renderer.setSize(w, h, false); composer?.setPixelRatio(pr); composer?.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); fx.resize(h * pr); }
addEventListener('resize', size);

type Mode = 'menu' | 'count' | 'race' | 'done';
let mode: Mode = 'menu', paused = false, sim: Sim, me: Car, cls: ClassId = 'rally', laps = 3, countT = 0, acc = 0, shake = 0, flash = 0, menuA = 0.6;
const camP = new THREE.Vector3(), camL = new THREE.Vector3(); let camYaw = 0;

let want: TrackId = 'dual', busy: Promise<void> | null = null, ready = false; try { const t = localStorage.getItem('rl-baan'); if (t && Object.hasOwn(DEFS, t)) want = t as TrackId; } catch { /* opslag geblokkeerd */ }
/** Andere baan: spelregels, landschap en licht opnieuw opbouwen achter het laadscherm. */
function loadTrack(id: TrackId): Promise<void> {
  if (busy) return busy.then(() => loadTrack(id)); if (ready && TRACK.id === id) return Promise.resolve();
  const L = $('load'), bar = L.querySelector('i') as HTMLElement; L.hidden = false; L.style.opacity = '1'; bar.style.width = '4%'; $('loadt').textContent = `${DEFS[id].name} laden`; ready = false;
  return (busy = (async () => {
    await new Promise((r) => setTimeout(r, 60)); if (world.group.parent) world.dispose(); useTrack(id); world = id === 'neon' ? new NeonWorld(Q) : id === 'past' ? new PastWorld(Q) : new DualWorld(Q);
    await Promise.all([world.load(renderer, (f) => (bar.style.width = `${4 + f * 86}%`)), fleet.views.length ? null : fleet.load()]); scene.add(world.group); rifts?.dispose(); rifts = new Rifts(world, coarse);
    setup(); camera(0); world.sides.forEach((s) => (s.visible = true)); look(1); await renderer.compileAsync(scene, cam); look(0); await renderer.compileAsync(scene, cam); warm(); world.update(cam.position, 0, 0);
    ready = true; last = performance.now(); L.style.opacity = '0'; setTimeout(() => { if (ready) L.hidden = true; }, 450);
  })().catch((e) => { console.error(e); $('loadt').textContent = 'Laden mislukt. Controleer je verbinding en vernieuw de pagina.'; throw e; }).finally(() => { busy = null; }));
}
/** Elke scheur één keer van dichtbij tekenen achter het laadscherm. Anders moet de grafische kaart de andere tijd pas opbouwen op het moment dat je erdoor rijdt, en dan hapert het beeld. */
function warm() {
  const p = cam.position.clone(), q = cam.quaternion.clone(), cull: THREE.Object3D[] = [], was = mode; scene.traverse((o) => { if (o.frustumCulled) cull.push(o); }); mode = 'race'; // in het menu staat alleen je eigen wagen in beeld
  renderer.setPixelRatio(0.1); composer?.setPixelRatio(0.1); // piepklein tekenen: het gaat om shaders en vormen, niet om het beeld
  for (const t of [0, 1] as Timeline[]) {
    look(t); let n = 0;
    for (const r of rifts!.list) {
      if (r.from !== t || n > 1) continue; cam.position.copy(r.pos).addScaledVector(r.fwd, -24); cam.position.y += 3; cam.lookAt(r.pos.x, r.pos.y + 3, r.pos.z); rifts!.show(r);
      // Twee beelden per tijd met echt alles erin: eerst alle wagens aan deze kant, dan alle wagens erachter
      fleet.views.forEach((v) => (v.tl = (n === 1 ? 1 - t : t) as Timeline)); cull.forEach((o) => (o.frustumCulled = false)); world.update(cam.position, t, 0); draw(); cull.forEach((o) => (o.frustumCulled = true)); n++;
    }
  }
  size(); mode = was; fleet.keep(); fleet.views.forEach((v) => (v.tl = 0)); cam.position.copy(p); cam.quaternion.copy(q); look(0);
}
let net: Net | null = null, name = ''; try { name = localStorage.getItem('rl-naam') ?? ''; } catch { /* opslag geblokkeerd */ }
function setup(m?: StartMsg) { sim = m && net ? new Sim(m.laps, null, m.seed, net.toSlots(m)) : new Sim(laps, cls, 1 + Math.floor(Math.random() * 9999)); if (m && net) net.attach(sim, m); me = sim.cars.find((c) => c.player)!; fleet.build(sim.cars, true); world.cars = fleet.views.map((v) => v.root); world.buildSections(sim.sections); world.restore(); look(0); seen = []; noteT = 0; }
function begin(m?: StartMsg) {
  if (!ready) return;
  setup(m); mode = 'count'; countT = 3.6; paused = false; acc = 0; camYaw = me.yaw + Math.PI / 2; camP.set(0, 0, 0); ui(''); ctl.phone = coarse; ctl.still = true; $('hud').hidden = false; $('touch').hidden = !coarse; document.body.classList.add('racing'); sound.start();
  if (coarse && document.fullscreenEnabled) document.documentElement.requestFullscreen().then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape')).catch(() => {});
}
function toMenu() { net?.close(); net = null; toGarage(); menu(); }
function toGarage() { net?.detach(); mode = 'menu'; paused = false; $('hud').hidden = true; $('touch').hidden = true; document.body.classList.remove('racing'); setup(); }

function ui(html: string) { $('ui').innerHTML = html; }
function on(id: string, f: () => void) { $(id).onclick = f; }
const trackButtons = (id: TrackId) => Object.values(DEFS).map((d) => `<button data-t="${d.id}" class="trk ${d.id}" aria-pressed="${d.id === id}"><b>${d.name}</b><small>${d.blurb}</small></button>`).join('');
function chooseTrack(id: TrackId, then: () => void) { want = id; try { localStorage.setItem('rl-baan', id); } catch { /* niet erg */ } void loadTrack(id).then(then, () => {}); }
function menu() {
  const s = SPECS[cls], bar = (v: number) => `<i style="--v:${Math.round(v)}%"></i>`;
  ui(`<div class="panel"><h1>RIFTLINE</h1><div class="row tracks">${trackButtons(TRACK.id)}</div><p>${TRACK.past ? 'Wat je in het verleden breekt, is ook in het heden stuk.' : 'Wat je in het heden breekt, is ook in de toekomst stuk.'}</p>
  <div class="row">${(['buggy', 'rally', 'truck'] as ClassId[]).map((c) => `<button data-c="${c}" aria-pressed="${c === cls}">${SPECS[c].name[0] + SPECS[c].name.slice(1).toLowerCase()}</button>`).join('')}</div>
  <p>${s.label}. ${s.blurb}</p><div class="bars">Topsnelheid${bar((s.top - 36) * 9)}Grip${bar((s.grip - 0.8) * 560)}Terrein${bar((s.roughMax - 30) * 5.8)}Breekkracht${bar(s.anchorHit * 1.4)}</div>
  <div class="row">${[1, 2, 3].map((n) => `<button data-l="${n}" aria-pressed="${n === laps}">${n} ${n > 1 ? 'rondes' : 'ronde'}</button>`).join('')}</div>
  <button class="go" id="go">Start race</button>
  <div class="row"><button id="mk">Maak een kamer</button><button id="jn">Meedoen met code</button></div>
  <p>${coarse ? 'Gas gaat vanzelf. Stuur links, rem en boost rechts. Boost maakt je motor heet: laat los voor de balk vol is.' : 'Pijltjes of WASD/ZQSD rijden, Shift boost, spatie handrem, R herstel, Esc pauze. Een controller werkt ook.'}</p></div>`);
  document.querySelectorAll<HTMLElement>('[data-t]').forEach((b) => (b.onclick = () => chooseTrack(b.dataset.t as TrackId, menu)));
  document.querySelectorAll<HTMLElement>('[data-c]').forEach((b) => (b.onclick = () => { cls = b.dataset.c as ClassId; setup(); menu(); }));
  document.querySelectorAll<HTMLElement>('[data-l]').forEach((b) => (b.onclick = () => { laps = +b.dataset.l!; menu(); })); on('go', () => begin()); on('mk', () => ask(true)); on('jn', () => ask(false));
}
function pause(p: boolean) {
  if (mode !== 'race' && mode !== 'count') return; paused = p; sound.engine(me, false); if (!p) { ctl.still = true; ui(''); last = performance.now(); return; }
  ui(`<div class="panel"><h2>Pauze</h2><button class="go" id="res">Verder rijden</button>${net ? '<p>De anderen rijden gewoon door.</p>' : '<button id="again">Opnieuw beginnen</button>'}<button id="mute">${sound.on ? 'Geluid uit' : 'Geluid aan'}</button><button id="quit">Naar het menu</button></div>`);
  on('res', () => pause(false)); if (!net) on('again', () => begin()); on('quit', toMenu); on('mute', () => { sound.mute(sound.on); pause(true); });
}
let resT = 0;
function results() {
  const r = sim.ranking, p = r.indexOf(me) + 1;
  ui(`<div class="panel"><h2>${p === 1 ? 'Gewonnen' : `Je bent ${p}e geworden`}</h2><p>Beste ronde ${me.bestLap ? fmt(me.bestLap) : 'niet gereden'}</p><table>${r.map((c, i) => `<tr class="${c === me ? 'me' : ''}"><td>${i + 1}</td><td>${c.name}</td><td>${SPECS[c.spec.id].name[0] + SPECS[c.spec.id].name.slice(1).toLowerCase()}</td><td>${c.finished ? fmt(c.finished) : 'onderweg'}</td></tr>`).join('')}</table><button class="go" id="again">${net ? 'Terug naar de kamer' : 'Nog een race'}</button><button id="quit">Naar het menu</button></div>`);
  on('again', () => { if (net) { toGarage(); lobby(); } else begin(); }); on('quit', toMenu);
}

/** Naam en code vragen, daarna de kamer openen. */
function ask(make: boolean, code = '', err = '') {
  ui(`<div class="panel"><h2>${make ? 'Maak een kamer' : 'Meedoen met code'}</h2>${err ? `<p role="alert" style="color:#ffb27a">${err}</p>` : ''}
  <p><label for="nm">Je naam</label></p><input id="nm" maxlength="12" autocomplete="off" value="${cleanName(name) === 'Speler' ? '' : cleanName(name)}">
  ${make ? '<p>Je krijgt een code om te delen. Er passen acht spelers in een kamer; bots vullen de lege plaatsen.</p>' : `<p><label for="cd">Code</label></p><input id="cd" maxlength="5" autocomplete="off" autocapitalize="characters" value="${cleanCode(code)}">`}
  <button class="go" id="ok">${make ? 'Kamer openen' : 'Meedoen'}</button><button id="bk">Terug</button></div>`);
  on('bk', menu); on('ok', () => { name = cleanName($<HTMLInputElement>('nm').value); try { localStorage.setItem('rl-naam', name); } catch { /* niet erg */ } const c = make ? newCode() : cleanCode($<HTMLInputElement>('cd').value); if (c.length !== 5) { ask(false, c, 'Een code heeft vijf letters of cijfers.'); return; } open(c, make); });
}
function open(code: string, make: boolean) {
  net?.close(); const n = (net = new Net(code, make, { name, cls }));
  n.onLobby = () => { if (n === net && mode === 'menu') lobby(); }; n.track = TRACK.id; n.onStart = (m) => { if (n === net) void loadTrack(m.track).then(() => { if (n === net) begin(m); }, () => {}); };
  n.onSection = (ev) => { if (n === net) events([{ type: 'section', ev }]); };
  n.onLeave = (who) => { if (n === net && mode !== 'menu' && who) hud.msg(`${who} is weg. Een bot rijdt verder.`); };
  n.onError = (e) => { if (n !== net || mode !== 'menu') return; const t = { full: 'Deze kamer is vol.', missing: 'Geen kamer gevonden met deze code. Controleer de code en vraag of de kamer nog open is.', relay: 'De verbindingsdienst reageert niet. Probeer het opnieuw.', connect: 'Rechtstreeks verbinden lukt niet op dit netwerk. Probeer allebei wifi, of een ander netwerk.' }[e]; if (e === 'relay' && (make || n.hostId)) return; net = null; n.close(); ask(make, code, t); };
  lobby();
}
function lobby() {
  const n = net; if (!n) return; const seen = !!n.hostId, link = `${location.origin}${location.pathname}?kamer=${n.code}`;
  ui(`<div class="panel"><p>Code van de kamer</p><div class="code">${n.code}</div><button id="sh">Uitnodiging delen</button>
  ${seen ? `<table>${n.list.map((m) => `<tr class="${m.id === n.id ? 'me' : ''}"><td>${m.name}${m.id === n.hostId ? ' (host)' : ''}</td><td>${SPECS[m.cls].name[0] + SPECS[m.cls].name.slice(1).toLowerCase()}</td></tr>`).join('')}</table>` : '<p aria-live="polite">Verbinden. Dit duurt meestal enkele seconden.</p>'}
  <div class="row">${(['buggy', 'rally', 'truck'] as ClassId[]).map((c) => `<button data-c="${c}" aria-pressed="${c === cls}">${SPECS[c].name[0] + SPECS[c].name.slice(1).toLowerCase()}</button>`).join('')}</div>
  ${n.isHost ? `<div class="row tracks">${trackButtons(n.track)}</div><div class="row">${[1, 2, 3].map((k) => `<button data-l="${k}" aria-pressed="${k === n.laps}">${k} ${k > 1 ? 'rondes' : 'ronde'}</button>`).join('')}</div><button class="go" id="go">Start race</button>` : seen ? `<p>${n.racing ? 'Er wordt nu gereden. Je doet mee met de volgende race.' : `De host start de race op ${DEFS[n.track].name}. ${n.laps} ${n.laps > 1 ? 'rondes' : 'ronde'}.`}</p>` : ''}
  <button id="bk">Kamer verlaten</button></div>`);
  document.querySelectorAll<HTMLElement>('[data-c]').forEach((b) => (b.onclick = () => { cls = b.dataset.c as ClassId; setup(); n.setMe(cls); }));
  document.querySelectorAll<HTMLElement>('[data-l]').forEach((b) => (b.onclick = () => n.setLaps(+b.dataset.l!)));
  document.querySelectorAll<HTMLElement>('[data-t]').forEach((b) => (b.onclick = () => { n.setTrack(b.dataset.t as TrackId); chooseTrack(n.track, lobby); }));
  // Wie meedoet laadt de gekozen baan alvast.
  if (!n.isHost && seen && !n.racing && !busy && TRACK.id !== n.track) void loadTrack(n.track).then(lobby, () => {});
  if (n.isHost) on('go', () => n.launch()); on('bk', toMenu);
  on('sh', () => { const t = `Rijd mee in Riftline. Code ${n.code}`; if (navigator.share) navigator.share({ text: t, url: link }).catch(() => {}); else navigator.clipboard?.writeText(link).then(() => ($('sh').textContent = 'Link gekopieerd')).catch(() => ($('sh').textContent = link)); });
}
ctl.onPause = () => pause(!paused); ctl.onRecover = () => { if (mode === 'race' && !paused && !me.finished) sim.recover(me); }; ctl.onStart = () => { if (mode === 'menu' && !net) begin(); };
addEventListener('pagehide', () => net?.close());
$('pause').onclick = () => pause(!paused);
document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'race' && !net) pause(true); });
// Een kamer loopt door als dit tabblad even niet zichtbaar is.
setInterval(() => { if (document.hidden && net && mode !== 'menu') { const n = performance.now(), d = Math.min(3, (n - last) / 1000); last = n; for (let k = 0; k < d * 30; k++) tick(1 / 30); } }, 250);

function events(evs: SimEvent[]) {
  fx.handle(evs, me.timeline, sim.cars, fleet);
  for (const e of evs) {
    if (e.type === 'section') {
      net?.sendEvent(e.ev);
      const s = e.ev.section, n = s.label, k = e.ev.type; if (s.t !== me.timeline) continue;
      const f = first(), late = s.t !== f && sim.sections.some((q) => q.id === s.id && q.t === f && q.integrity <= 0), where = TRACK.past ? ['het heden', 'het verleden'] : ['het heden', 'de toekomst'];
      if (k === 'broken') { hud.msg(late ? `${n} is in ${where[f]} gebroken, dus ook hier. De route verandert volgende ronde.` : s.t !== f ? `${n} gebroken. Alleen in ${where[s.t]} verandert de route volgende ronde.` : `${n} gebroken, ook in ${where[1 - f]}. De route verandert volgende ronde.`, 4.5); sound.break_(); }
      if (k === 'expired') { hud.msg(`${n} gebroken, maar de race eindigt voor het gevolg.`, 4); sound.break_(); }
      if (k === 'armed') hud.msg(`${n}: de tijdlijn schuift zodra de sectie leeg is.`);
      if (k === 'transition') { sound.break_(); hud.msg('De route verschuift.'); }
      if (k === 'applied') hud.msg('Nieuwe zijroute open. Op de oude liggen obstakels.');
      continue;
    }
    if (e.car !== me) continue;
    if (e.type === 'portal') { const r = rifts?.burst(me, 0.3) ?? null; sound.portal(); sound.zap(1); fx.spark(me.x, me.y, me.z + 0.8, 30); if (TRACK.past && e.kind === 'in') sound.whistle(); if (e.kind === 'subA') hud.msg('Flits door het heden', 1.4); if (e.kind === 'out') hud.msg('Terug in het heden', 1.8); if (r && mode === 'race') crossing = { r, t: 0.5 }; else look(me.timeline); }
    if (e.type === 'wreck') { sound.break_(); sound.crash(16); shake = 1; hud.msg(me.body.heat >= 1 ? 'Motor oververhit' : 'Total loss', 2); }
    if (e.type === 'crash') { sound.crash(e.power); shake = Math.max(shake, Math.min(0.9, e.power * 0.05)); }
    if (e.type === 'land') { sound.land(e.power); shake = Math.max(shake, Math.min(0.8, e.power * 0.055)); }
    if (e.type === 'anchorHit') { sound.crash(14); shake = 0.9; net?.sendHit(e.section, e.dmg); if (e.section.integrity > 0) hud.msg(`${e.section.label} beschadigd: nog ${Math.round(e.section.integrity)}%`); }
    if (e.type === 'lap' && me.lap <= sim.laps) hud.msg(me.lap === sim.laps ? `Laatste ronde. ${fmt(e.time)}` : `Ronde ${me.lap}. ${fmt(e.time)}`);
    if (e.type === 'recover') { camYaw = me.yaw + Math.PI / 2; camP.set(0, 0, 0); }
    if (e.type === 'finish') { mode = 'done'; $('hud').hidden = true; $('touch').hidden = true; resT = 0; results(); }
  }
}

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
function camera(dt: number) {
  const v = fleet.views[sim.cars.indexOf(me)], p = v.root.position, sp = Math.hypot(me.vx, me.vy), big = me.spec.id === 'truck' ? 1.35 : 1;
  if (mode === 'menu' || mode === 'done') {
    menuA += dt * 0.12; const d = 7.4 * big; tmp.set(p.x + Math.cos(menuA) * d, p.y + 1.7 * big, p.z + Math.sin(menuA) * d);
    tmp.y = Math.max(tmp.y, height(tmp.x + 900, 650 - tmp.z, me.timeline) - 1490 + 0.8); cam.position.copy(tmp); cam.lookAt(p.x, p.y + 0.8 * big, p.z); cam.setViewOffset(innerWidth, innerHeight, -innerWidth * (innerWidth > 700 ? 0.17 : 0), 0, innerWidth, innerHeight); cam.fov = 48; cam.updateProjectionMatrix(); return;
  }
  if (cam.view?.enabled) cam.clearViewOffset();
  boostK += ((me.body.boosting ? 1 : 0) - boostK) * (1 - Math.exp(-dt * 7));
  // Camera uit Dustbreak: strak achter de wagen, en hij kijkt een stuk mee de slip in.
  const hy = Math.atan2(me.body.f[0], me.body.f[2]), vy = sp > 5 && me.body.speed > 0 ? Math.atan2(me.vx, -me.vy) : hy, wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)), snap = camP.lengthSq() === 0;
  if (!me.body.wrecked) camYaw += wrap(hy + THREE.MathUtils.clamp(wrap(vy - hy), -0.7, 0.7) * 0.55 - camYaw) * (snap ? 1 : 1 - Math.exp(-dt * 6.5));
  const sy = Math.sin(camYaw), cy = Math.cos(camYaw), d = (big > 1 ? 8.1 : me.spec.id === 'buggy' ? 5.6 : 6.1) * (1 + 0.1 * (sp / 45) + boostK * 0.08) * (cam.aspect < 0.9 ? 1.35 : 1), k = snap ? 1 : 1 - Math.exp(-dt * 16), ky = snap ? 1 : 1 - Math.exp(-dt * 8);
  tmp.set(p.x - sy * d, p.y + 1.75 * big + me.body.ride, p.z - cy * d); tmp2.set(p.x + sy * 5, p.y + 1.05 * big + me.body.ride * 0.6, p.z + cy * 5);
  camP.x += (tmp.x - camP.x) * k; camP.z += (tmp.z - camP.z) * k; camP.y += (tmp.y - camP.y) * ky; camL.x += (tmp2.x - camL.x) * k; camL.z += (tmp2.z - camL.z) * k; camL.y += (tmp2.y - camL.y) * ky;
  if (TRACK.city) { const o = wallDist(camP.x + 900, 650 - camP.z, me.timeline) - WALL + 0.5; if (o > 0 && o < 12) { camP.x -= WN[0] * o; camP.z += WN[1] * o; } }
  const g = height(camP.x + 900, 650 - camP.z, me.timeline) - 1490 + 0.9; if (camP.y < g) camP.y = g; cam.position.copy(camP); cam.lookAt(camL);
  shake *= Math.exp(-dt * 4.5); const sh = shake * 0.16; cam.position.x += (Math.random() - 0.5) * sh; cam.position.y += (Math.random() - 0.5) * sh; cam.rotation.z += (Math.random() - 0.5) * sh * 0.1;
  cam.fov = (innerHeight > innerWidth ? 76 : 60) + THREE.MathUtils.smoothstep(sp, 8, 50) * 16 + boostK * 9; cam.updateProjectionMatrix();
}

/** Het beeld wisselt pas als de camera door de scheur gaat: tot dan zie je je wagen er half doorheen steken. */
function cross(dt: number) {
  if (crossing) { crossing.t -= dt; if (crossing.t <= 0 || rifts!.passed(crossing.r, cam.position)) { look(me.timeline); flash = 0.42; $('flash').style.setProperty('--fc', me.timeline || me.flash ? '#8fc4ff' : '#ffc58a'); } } else if (shown !== me.timeline) look(me.timeline);
  sim.cars.forEach((c, i) => { const was = seen[i]; seen[i] = c.timeline; if (c === me || was === undefined || was === c.timeline) return; const r = rifts?.burst(c), far = Math.hypot(c.x - me.x, c.y - me.y); if (r && mode === 'race' && far < 170) { sound.zap(0.75 * (1 - far / 170) ** 1.5); if (c.timeline === shown || was === shown) fx.spark(c.x, c.y, c.z + 0.8, 24); } if (!r || mode !== 'race' || Math.hypot(c.x - me.x, c.y - me.y) > 150 || sim.time < noteT || (c.timeline !== shown && was !== shown)) return; const f = (c.x - me.x) * Math.cos(me.yaw) + (c.y - me.y) * Math.sin(me.yaw); if (f < 0) return; noteT = sim.time + 5; hud.note(`${sim.ranking.indexOf(c) + 1}e  ${c.name} ${c.timeline === shown ? 'komt uit een scheur' : 'verdwijnt in een scheur'}`); });
}
let seen: Timeline[] = [], noteT = 0;
let last = 0, boostK = 0;
const DT = 1 / 60;
function frame(now: number) {
  requestAnimationFrame(frame); const raw = now - last; last = now; const dt = Math.min(0.1, raw / 1000);
  if (!ready || (paused && !net)) return; if (!document.hidden && mode === 'race' && pace.step(raw, now)) size(); tick(dt); draw();
}
function draw() { cam.updateMatrixWorld(); world.reflect(renderer, scene, cam, me); through(); if (composer) composer.render(); else renderer.render(scene, cam); }
function tick(dt: number) {
  const inp = ctl.read(dt);
  if (mode !== 'menu') {
    if (mode === 'count') { const b = Math.ceil(countT); countT -= dt; const n = Math.ceil(countT); if (n !== b && n <= 3) sound.beep(n <= 0); hud.count(n > 0 && n <= 3 ? String(n) : ''); if (countT <= 0) { mode = 'race'; sim.started = true; hud.count('Rijden'); setTimeout(() => { hud.count(''); hud.msg('Rijd door een blauwe scheur naar de andere tijd. Een tweede scheur brengt je altijd terug.', 5); }, 1200); } }
    acc += dt; while (acc >= DT) { acc -= DT; if (!me.finished && !auto) me.input = paused ? { throttle: 0, brake: 0, steer: 0, hand: false, boost: false } : { ...inp }; sim.step(DT); net?.tick(DT); fleet.store(sim.cars); if (sim.events.length) events(sim.events); }
    if (mode === 'done') { resT += dt; if (resT > 1) { resT = 0; const f = document.activeElement?.id; results(); if (f) $(f)?.focus(); } }
  }
  world.syncSections(sim.sections, dt); world.knock(sim.cars, shown, dt, (l) => { fx.burst(l.x, l.y, l.z + 0.5, l.tree ? 7 : 3, 1, shown); if (Math.hypot(l.x - me.x, l.y - me.y) < 5) { sound.crash(l.tree ? 7 : 4); shake = Math.max(shake, l.tree ? 0.35 : 0.15); } }); fleet.update(sim.cars, acc / DT, dt, shown, me, world); if (mode === 'menu') fleet.views.forEach((v, i) => (v.root.visible = sim.cars[i] === me)); camera(dt); cross(dt); fx.update(sim.cars, shown, dt, cam.position); world.update(cam.position, shown, dt); rifts?.update(shown, me, dt, cam.position);
  // Schaduwbeeld volgt de speler in vaste stappen, anders trillen de randen.
  const l = world.look[shown], st = (R * 2) / Q.shadow * 8; toW(me.x + Math.cos(me.yaw) * R * 0.55, me.y + Math.sin(me.yaw) * R * 0.55, me.z, tmp2); tmp2.set(Math.round(tmp2.x / st) * st, Math.round(tmp2.y / st) * st, Math.round(tmp2.z / st) * st); sun.target.position.copy(tmp2); sun.position.copy(tmp2).addScaledVector(l.sun, 210);
  if (head.intensity) { const f = me.body.f, r = fleet.views[sim.cars.indexOf(me)].root.position; head.position.set(r.x + f[0] * 1.6, r.y + 0.95, r.z + f[2] * 1.6); head.target.position.set(r.x + f[0] * 22, r.y + f[1] * 22 - 0.4, r.z + f[2] * 22); }
  scene.environmentIntensity = l.env * (1 - world.indoor * 0.45); roofLight.intensity = world.indoor * 0.75; if (sun.intensity !== l.pow * (1 - world.indoor)) sun.intensity = l.pow * (1 - world.indoor);
  if (flash > 0) { flash = Math.max(0, flash - dt * 2.1); $('flash').style.opacity = String(flash * flash); }
  sound.crowd(world.cheer, !paused && mode !== 'menu'); sound.boost(me, !paused && mode === 'race', dt); if (mode === 'race' || mode === 'count') hud.update(sim, me, dt); sound.engine(me, !paused && (mode === 'race' || mode === 'count'));
}

let auto = false; const HOLD = import.meta.env.DEV && new URLSearchParams(location.search).has('hold');
async function boot() {
  size(); try { await loadTrack(want); } catch { return; }
  menu(); const inv = cleanCode(new URLSearchParams(location.search).get('kamer') ?? ''); if (inv) { history.replaceState(null, '', location.pathname); ask(false, inv); }
  if (import.meta.env.DEV) debug(); last = performance.now(); if (!HOLD) requestAnimationFrame(frame);
}
/** Alleen in ontwikkeling: speler op een station zetten en stap voor stap tekenen. */
function debug() {
  Object.assign(window, { rift: {
    begin, loadTrack, cam, renderer, scene, get world() { return world; }, get rifts() { return rifts; }, get sim() { return sim; }, get me() { return me; }, get net() { return net; }, get mode() { return mode; }, tick, set auto(v: boolean) { auto = v; me.bot = v; }, info: () => renderer.info.render, road, h: height,
    at(st: number, t: Timeline, v = 25, id = 'M') { const e = EDGES.find((q) => q.id === id)!, i = Math.round(((st - e.from) / (e.to - e.from)) * (e.n - 1)); mode = 'race'; sim.started = true; me.timeline = t; me.flash = false; me.branch = t ? Math.max(0, TRACK.rifts.findIndex((q) => st < q.out)) : -1; me.x = e.x[i]; me.y = e.y[i]; me.yaw = Math.atan2(e.ty[i], e.tx[i]); me.body.place(me.x, me.y, height(me.x, me.y, t), me.yaw, v); me.progress += st - me.station; me.station = me.prevStation = st; look(t); camYaw = me.yaw + Math.PI / 2; camP.set(0, 0, 0); me.lastPortal = sim.time; me.edge = e; me.route = e === road ? null : e; me.decided = id === 'M' ? -1 : e.from + me.lap * 10000; },
    run(sec: number) { for (let k = 0; k < sec * 30; k++) tick(1 / 30); draw(); },
  } });
}
void boot();
