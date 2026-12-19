// Stratarium campaign mode: the standard game of logistics and siege. 3D scene, UI and turn flow.
// Rules and the CPU commander live in rules.js.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as R from './rules.js';
const { BT, MAPS, K, unK } = R;

const T = 2, Z0 = 6;
const FACTIONS = [
  { name: 'Ironmark League', short: 'Ironmark', roof: 0x56636f, cloth: 0x6f8296, flag: 0x3e5d82 },
  { name: 'Ashford Dominion', short: 'Ashford', roof: 0x67703f, cloth: 0x8a8a52, flag: 0x6c7b2a },
];
const rnd = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const an = w => (/^[aeiou]/i.test(w) ? 'an ' : 'a ') + w;
const lc = s => s.toLowerCase();

/* ---------------- renderer, camera, lights ---------------- */
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
const SKY = 0x9c9883; scene.background = new THREE.Color(SKY); scene.fog = new THREE.Fog(SKY, 120, 400);
const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 1200);
camera.position.set(0, 90, 120);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = .08; controls.maxPolarAngle = 1.25; controls.minPolarAngle = .15; controls.minDistance = 10; controls.maxDistance = 320; controls.screenSpacePanning = false;
const hemi = new THREE.HemisphereLight(0xd8d2b8, 0x3b3426, 1.25); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe2b8, 2.1); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04; scene.add(sun); scene.add(sun.target);
const flashLights = [0, 1, 2, 3].map(() => { const l = new THREE.PointLight(0xffb060, 0, 26, 1.6); scene.add(l); return l; });
let flashIdx = 0;
function flashAt(pos, power = 60, color = 0xffb060) { const l = flashLights[flashIdx++ % flashLights.length]; l.color.set(color); l.position.copy(pos).setY(pos.y + 2); l.intensity = power; l.userData.decay = power; }
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w < h ? 58 : 42; if (w <= 620) camera.setViewOffset(w, h, 0, h * .2, w, h); else camera.clearViewOffset(); camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
let shake = 0;
let boards = [];

// ==== Shared pieces copied from game.js (classic mode): audio, textures, materials, particles, building models, effects ====
let AC = null, muted = false, noiseB = null;
function audio() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
  if (AC.state === 'suspended') AC.resume().catch(() => { });
  if (!noiseB) { noiseB = AC.createBuffer(1, AC.sampleRate * 2, AC.sampleRate); const d = noiseB.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  return AC;
}
function boom(vol = 1, freq = 500, len = 1.6) {
  const ac = AC; if (!ac || muted || ac.state !== 'running') return;
  const t = ac.currentTime;
  const src = ac.createBufferSource(); src.buffer = noiseB;
  const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(60, t + len);
  const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(.9 * vol, t + .015); g.gain.exponentialRampToValueAtTime(.0001, t + len);
  src.connect(f).connect(g).connect(ac.destination); src.start(t); src.stop(t + len + .05);
  const o = ac.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(28, t + .5);
  const g2 = ac.createGain(); g2.gain.setValueAtTime(.7 * vol, t); g2.gain.exponentialRampToValueAtTime(.0001, t + .6);
  o.connect(g2).connect(ac.destination); o.start(t); o.stop(t + .65);
}
function whistle(dur) {
  const ac = AC; if (!ac || muted || ac.state !== 'running') return;
  const t = ac.currentTime; const o = ac.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(1500 + rnd(200), t); o.frequency.exponentialRampToValueAtTime(420, t + dur);
  const g = ac.createGain(); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.045, t + dur * .6); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur + .02);
}
function click() {
  const ac = AC; if (!ac || muted || ac.state !== 'running') return;
  const t = ac.currentTime; const o = ac.createOscillator(); o.type = 'square'; o.frequency.value = 220;
  const g = ac.createGain(); g.gain.setValueAtTime(.04, t); g.gain.exponentialRampToValueAtTime(.0001, t + .06);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .07);
}

// ---- procedural helpers
function hash(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y) { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi; const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf); const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; }
function fbm(x, y) { let s = 0, a = .5, f = 1; for (let i = 0; i < 5; i++) { s += a * vnoise(x * f, y * f); a *= .5; f *= 2.03; } return s; }
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function canvasTex(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }
const grainTex = canvasTex(256, 256, (g, w, h) => { const id = g.createImageData(w, h); for (let i = 0; i < id.data.length; i += 4) { const v = 200 + Math.random() * 55; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 255; } g.putImageData(id, 0, 0); });
grainTex.wrapS = grainTex.wrapT = THREE.RepeatWrapping; grainTex.repeat.set(36, 36);
const softTex = canvasTex(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.45, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
const craterTex = canvasTex(128, 128, (g) => { const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64); gr.addColorStop(0, 'rgba(18,14,10,.95)'); gr.addColorStop(.35, 'rgba(40,30,20,.9)'); gr.addColorStop(.6, 'rgba(84,66,44,.75)'); gr.addColorStop(.8, 'rgba(70,56,38,.35)'); gr.addColorStop(1, 'rgba(60,50,35,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(30,22,15,${rnd(.2, .6)})`; const a = rnd(Math.PI * 2), d = rnd(30, 58); g.beginPath(); g.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, rnd(1, 4), 0, 7); g.fill(); } });
const ringTex = canvasTex(128, 128, (g) => { g.strokeStyle = '#fff'; g.lineWidth = 7; g.beginPath(); g.arc(64, 64, 50, 0, 7); g.stroke(); g.lineWidth = 5; for (const a of [0, 1, 2, 3]) { const an = a * Math.PI / 2; g.beginPath(); g.moveTo(64 + Math.cos(an) * 30, 64 + Math.sin(an) * 30); g.lineTo(64 + Math.cos(an) * 62, 64 + Math.sin(an) * 62); g.stroke(); } });
const crossTex = canvasTex(64, 64, (g) => { g.strokeStyle = '#fff'; g.lineWidth = 6; g.beginPath(); g.moveTo(14, 14); g.lineTo(50, 50); g.moveTo(50, 14); g.lineTo(14, 50); g.stroke(); });

// ---- materials
const matCache = {};
function M(color, o = {}) { return new THREE.MeshStandardMaterial({ color, roughness: o.r ?? .92, metalness: o.m ?? .04, flatShading: true, transparent: !!o.t, opacity: o.t ?? 1, depthWrite: o.t ? false : true }); }
function SM(color, o) { const k = color + JSON.stringify(o || {}); return matCache[k] || (matCache[k] = M(color, o)); } // shared
const C = { brick: 0x7b4935, brick2: 0x6a3d2c, concrete: 0x8d897a, concrete2: 0x77746a, wood: 0x5d4631, wood2: 0x7a6044, metal: 0x3b3b36, rust: 0x8c4b2b, coal: 0x1f1d1b, sand: 0x9b8a62, sand2: 0x857552, olive: 0x535a35, canvas: 0x8f8862, ballast: 0x5f5a50, black: 0x1a1a18 };

function mesh(geo, mat, parent, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; if (parent) parent.add(m); return m; }
const box = (p, w, h, d, mat, x, y, z) => mesh(new THREE.BoxGeometry(w, h, d), mat, p, x, y + h / 2, z);
const cyl = (p, rt, rb, h, mat, x, y, z, seg = 10) => mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat, p, x, y + h / 2, z);
function prism(p, len, w, h, mat, x, y, z, axis = 'x') { // gable roof
  const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(0, h); s.lineTo(-w / 2, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false }); g.translate(0, 0, -len / 2);
  const m = mesh(g, mat, p, x, y, z); if (axis === 'x') m.rotation.y = Math.PI / 2; return m;
}
function saw(p, len, w, h, mat, x, y, z) { // sawtooth roof section
  const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, h); s.lineTo(-w / 2, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false }); g.translate(0, 0, -len / 2);
  const m = mesh(g, mat, p, x, y, z); m.rotation.y = Math.PI / 2; return m;
}

// ---- text sprites for grid labels
function textSprite(txt, size = 1, color = '#efe6c8') {
  const tex = canvasTex(64, 64, (g) => { g.font = '600 44px Oswald, Arial Narrow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(0,0,0,.55)'; g.fillText(txt, 34, 35); g.fillStyle = color; g.fillText(txt, 32, 32); });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true })); s.scale.set(size, size, 1); return s;
}

const pools = { n: [], a: [] }; const pIdx = { n: 0, a: 0 };
for (const [key, n, blend] of [['n', 650, THREE.NormalBlending], ['a', 260, THREE.AdditiveBlending]]) {
  for (let i = 0; i < n; i++) { const m = new THREE.SpriteMaterial({ map: softTex, transparent: true, depthWrite: false, blending: blend, opacity: 0, fog: true }); const s = new THREE.Sprite(m); s.visible = false; s.renderOrder = 3; scene.add(s); pools[key].push({ s, life: 0, max: 1, v: new THREE.Vector3(), s0: 1, s1: 1, o: 1, g: 0, drag: 0 }); }
}
const PK = {
  smoke: { pool: 'n', col: [0x8a867a, 0xa8a495], life: [3.5, 5.5], v: [.25, .7, 1.1], s: [.7, 3.2], o: .42, g: 0, drag: .3 },
  dark: { pool: 'n', col: [0x2a2622, 0x3d3832], life: [3.5, 6], v: [.25, .9, 1.4], s: [.8, 3.6], o: .55, g: 0, drag: .3 },
  dust: { pool: 'n', col: [0x9a8a68, 0xb09f7c], life: [1, 1.8], v: [.3, .25, .5], s: [.3, 1.2], o: .35, g: 0, drag: 1 },
  dirt: { pool: 'n', col: [0x3a2d20, 0x56432f], life: [1, 1.6], v: [3.2, 7, 2], s: [.55, .35], o: .95, g: -14, drag: .2 },
  boomsmoke: { pool: 'n', col: [0x4a443a, 0x6b6456], life: [2.5, 4.5], v: [1.6, 1.4, 1.2], s: [1.2, 4.5], o: .6, g: 0, drag: 1.1 },
  fire: { pool: 'a', col: [0xff7a24, 0xffb347], life: [.45, .9], v: [.25, 1.6, .3], s: [.65, .1], o: .85, g: 0, drag: 0 },
  flash: { pool: 'a', col: [0xffe2a0, 0xfff1c8], life: [.22, .3], v: [0, 0, 0], s: [1.5, 6], o: 1, g: 0, drag: 0 },
  spark: { pool: 'a', col: [0xffa040, 0xffd080], life: [.5, 1], v: [4, 6, 4], s: [.25, .05], o: 1, g: -9, drag: .3 },
  trail: { pool: 'n', col: [0xb9b4a4, 0xd0cbb8], life: [.7, 1.1], v: [.05, .1, .05], s: [.25, .9], o: .35, g: 0, drag: 0 },
  flare: { pool: 'a', col: [0xfff4d0, 0xffffff], life: [.25, .35], v: [0, 0, 0], s: [1.8, 1.2], o: .9, g: 0, drag: 0 },
};
const tmpC = new THREE.Color();
function spawn(kind, pos, scale = 1) {
  const k = PK[kind]; const pool = pools[k.pool];
  const p = pool[pIdx[k.pool]]; pIdx[k.pool] = (pIdx[k.pool] + 1) % pool.length;
  p.max = p.life = rnd(k.life[0], k.life[1]);
  p.s.position.copy(pos);
  p.v.set(rnd(-k.v[0], k.v[0]), k.v[1] * rnd(.6, 1.2), rnd(-k.v[2], k.v[2]));
  if (kind === 'dirt' || kind === 'spark') p.v.y = k.v[1] * rnd(.5, 1.1);
  p.s0 = k.s[0] * scale; p.s1 = k.s[1] * scale; p.o = k.o; p.g = k.g; p.drag = k.drag;
  p.s.material.color.copy(tmpC.set(k.col[0]).lerp(new THREE.Color(k.col[1]), Math.random()));
  p.s.material.rotation = rnd(6.28);
  p.s.visible = true;
  return p;
}
function updateParticles(dt) {
  for (const key of ['n', 'a']) for (const p of pools[key]) {
    if (p.life <= 0) continue;
    p.life -= dt; if (p.life <= 0) { p.s.visible = false; continue; }
    const t = 1 - p.life / p.max;
    p.v.y += p.g * dt; p.v.multiplyScalar(1 - p.drag * dt);
    p.s.position.addScaledVector(p.v, dt);
    const sc = p.s0 + (p.s1 - p.s0) * Math.sqrt(t); p.s.scale.set(sc, sc, 1);
    p.s.material.opacity = p.o * (t < .1 ? t / .1 : 1 - (t - .1) / .9);
  }
}
const emitters = [];
function addEmitter(kind, pos, rate, owner = -1, extra = {}) { const e = { kind, pos: pos.clone(), rate, owner, acc: rnd(1), on: true, scale: 1, ...extra }; emitters.push(e); return e; }
function updateEmitters(dt) {
  for (const e of emitters) {
    if (!e.on || e.dead) continue;
    if (e.owner >= 0 && !boards[e.owner].structures.visible) continue;
    e.acc += e.rate * dt;
    while (e.acc > 1) { e.acc--; const p = spawn(e.kind, e.pos.clone().add(new THREE.Vector3(rnd(-.15, .15), 0, rnd(-.15, .15))), e.scale); if (e.wind) p.v.x += e.wind; }
  }
  for (let i = emitters.length - 1; i >= 0; i--) if (emitters[i].dead) emitters.splice(i, 1);
}

function buildGun() {
  const g = new THREE.Group();
  box(g, .7, .25, 1.1, SM(C.olive), 0, .25, .1);
  for (const x of [-.45, .45]) { const w = mesh(new THREE.CylinderGeometry(.34, .34, .12, 12), SM(C.wood), g, x, .34, .05); w.rotation.z = Math.PI / 2; }
  const pivot = new THREE.Group(); pivot.position.set(0, .55, 0); g.add(pivot);
  const barrel = mesh(new THREE.CylinderGeometry(.09, .13, 1.7, 8), SM(C.metal, { m: .4, r: .55 }), pivot, 0, 0, -.55); barrel.rotation.x = Math.PI / 2;
  box(pivot, .32, .28, .6, SM(C.olive), 0, -.14, .15);
  pivot.rotation.x = .38; g.userData.pivot = pivot; g.userData.barrel = barrel;
  box(g, .2, .1, 1.2, SM(C.olive), 0, .1, .85);
  return g;
}
function buildTruck(pi) {
  const g = new THREE.Group();
  box(g, .5, .16, 1.15, SM(C.black), 0, .14, 0);
  box(g, .5, .38, .36, SM(C.olive), 0, .26, -.36);
  box(g, .44, .12, .2, SM(0x2a2a26), 0, .5, -.36);
  box(g, .52, .44, .72, SM(FACTIONS[pi].cloth), 0, .28, .2);
  for (const z of [-.38, .3]) for (const x of [-.27, .27]) { const w = mesh(new THREE.CylinderGeometry(.13, .13, .1, 8), SM(C.black), g, x, .13, z); w.rotation.z = Math.PI / 2; }
  return g;
}
function headframe(g, x, z) {
  for (const [dx, dz] of [[-.4, -.3], [.4, -.3], [-.4, .3], [.4, .3]]) { const l = box(g, .08, 2.1, .08, SM(C.wood), x + dx * .7, 0, z + dz * .7); l.rotation.z = -dx * .12; l.rotation.x = dz * .12; }
  box(g, .7, .08, .55, SM(C.wood), x, 1.2, z); box(g, .5, .08, .4, SM(C.wood), x, 2, z);
  const wh = mesh(new THREE.TorusGeometry(.36, .05, 5, 14), SM(C.metal, { m: .4 }), g, x, 2.35, z); wh.rotation.y = Math.PI / 2; g.userData.wheel = wh;
  const brace = box(g, .06, 2.4, .06, SM(C.wood2), x + .6, 0, z); brace.rotation.z = .45;
}
function buildModel(type, pi) {
  const g = new THREE.Group(); const F = FACTIONS[pi]; const roof = M(F.roof); const emits = [];
  if (type === 'factory') {
    box(g, 3.8, .15, 3.8, M(C.concrete2), 0, 0, 0);
    box(g, 3.1, 1.5, 2.5, M(C.brick), -.15, .15, .35);
    for (let i = 0; i < 4; i++) saw(g, 3.1, .62, .55, roof, -.15, 1.65, -.6 + i * .62);
    for (let x = -1.3; x <= 1.1; x += .55) box(g, .3, .45, .03, M(0x24231e, { r: .4 }), x, .6, -.92);
    box(g, 1.1, 1, 1, M(C.brick2), 1.25, .15, -1.25); prism(g, 1.1, 1.1, .4, roof, 1.25, 1.15, -1.25);
    cyl(g, .2, .27, 3.6, M(C.brick2), -1.45, .15, -1.3, 10); cyl(g, .23, .23, .2, M(C.black), -1.45, 3.65, -1.3, 10);
    emits.push(['dark', new THREE.Vector3(-1.45, 3.95, -1.3), 2.2]);
    for (let i = 0; i < 6; i++) box(g, .32, .26, .32, M(C.olive), .2 + (i % 3) * .36, .15 + Math.floor(i / 3) * .26, -1.55);
  } else if (type === 'power') {
    box(g, 3.8, .15, 1.8, M(C.concrete2), 0, 0, 0);
    box(g, 2.2, 1.6, 1.5, M(C.concrete), -.6, .15, 0); box(g, 2.3, .14, 1.6, roof, -.6, 1.75, 0);
    for (let x = -1.4; x <= .2; x += .4) box(g, .22, .5, .03, M(0x24231e), x, .8, -.76);
    for (const x of [.85, 1.45]) { cyl(g, .22, .32, 3.2, M(C.concrete2), x, .15, .15, 10); cyl(g, .24, .24, .18, M(C.black), x, 3.35, .15, 10); emits.push(['smoke', new THREE.Vector3(x, 3.6, .15), 2.6]); }
    box(g, .5, .5, .4, M(C.metal, { m: .3 }), 1.15, .15, -.6);
    for (const x of [1, 1.3]) cyl(g, .04, .04, .3, M(0xc9c3b0), x, .65, -.6, 5);
    cyl(g, .05, .06, 2.4, M(C.wood), -1.75, .15, -.75, 5); box(g, .8, .06, .06, M(C.wood), -1.75, 2.35, -.75);
  } else if (type === 'rail') {
    box(g, 5.9, .18, 1.2, M(C.ballast), 0, 0, -.2);
    const sl = new THREE.InstancedMesh(new THREE.BoxGeometry(.14, .06, 1), M(C.wood), 24); const m4 = new THREE.Matrix4();
    for (let i = 0; i < 24; i++) sl.setMatrixAt(i, m4.makeTranslation(-2.85 + i * .248, .2, -.2)); sl.castShadow = sl.receiveShadow = true; g.add(sl);
    for (const z of [-.5, .1]) box(g, 5.9, .05, .05, M(C.metal, { m: .7, r: .4 }), 0, .23, z);
    box(g, 1.3, .9, .7, M(C.wood2), -2.1, 0, .6); prism(g, 1.3, .8, .35, roof, -2.1, .9, .6);
    cyl(g, .3, .3, .6, M(C.wood), 2.3, 1.1, .6, 10); for (const [dx, dz] of [[-.2, -.2], [.2, -.2], [-.2, .2], [.2, .2]]) box(g, .05, 1.1, .05, M(C.wood), 2.3 + dx, 0, .6 + dz);
    const train = new THREE.Group(); train.position.set(0, .26, -.2); g.add(train);
    const boiler = mesh(new THREE.CylinderGeometry(.22, .22, .9, 10), M(C.black, { m: .4, r: .5 }), train, -.1, .34, 0); boiler.rotation.z = Math.PI / 2;
    box(train, .4, .5, .46, M(0x2b2b27), .5, .08, 0); box(train, .46, .06, .5, roof, .5, .58, 0);
    cyl(train, .06, .08, .3, M(C.black), -.4, .5, 0, 6);
    for (let w = 0; w < 2; w++) { const x = 1.05 + w * .8; box(train, .7, .35, .46, M(C.wood), x, .08, 0); box(train, .62, .1, .4, M(w ? C.rust : C.coal), x, .43, 0); }
    g.userData.train = train; emits.push(['smoke', new THREE.Vector3(0, 1.1, -.2), 1.6, 'train']);
  } else if (type === 'coal' || type === 'iron') {
    box(g, 1.8, .1, 1.8, M(C.wood2), 0, 0, 0);
    headframe(g, -.35, -.2);
    box(g, .75, .55, .6, M(C.wood), .45, .1, .45); prism(g, .75, .6, .28, roof, .45, .65, .45);
    const heap = mesh(new THREE.ConeGeometry(.6, .7, 7), M(type === 'coal' ? C.coal : C.rust), g, .45, .45, -.45);
    box(g, .3, .2, .4, M(C.metal), -.35, .1, .6);
  } else if (type === 'battery') {
    const ring = 9; for (let i = 0; i < ring; i++) { const a = i / ring * Math.PI * 2; if (Math.abs(a - Math.PI * 1.5) < .5) continue; const b = box(g, .5, .32, .3, M(C.sand2), Math.cos(a) * .82, 0, Math.sin(a) * .82); b.rotation.y = -a + Math.PI / 2; const b2 = box(g, .5, .3, .3, M(C.sand), Math.cos(a + .2) * .82, .32, Math.sin(a + .2) * .82); b2.rotation.y = -a + Math.PI / 2; }
    const gun = buildGun(); gun.position.z = -.05; g.add(gun); g.userData.gun = gun;
    for (let i = 0; i < 3; i++) box(g, .25, .2, .3, M(C.olive), .55, i * .2, .5);
  } else if (type === 'depot') {
    box(g, 1.8, .1, 1.8, M(C.concrete2), 0, 0, 0);
    box(g, 1.3, .8, 1, M(C.wood2), -.15, .1, .25); prism(g, 1.36, 1.1, .36, roof, -.15, .9, .25);
    box(g, .7, .55, .03, M(0x1d1c19), -.15, .1, -.26);
    for (let i = 0; i < 4; i++) cyl(g, .12, .12, .36, M(i % 2 ? C.rust : 0x5a5f40), .62, .1, -.3 + i * .27, 8);
    const t = buildTruck(pi); t.position.set(-.2, .1, -.65); t.rotation.y = Math.PI / 2; g.add(t);
  }
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { g, emits };
}
function buildRubble(tiles) {
  const g = new THREE.Group(); const n = tiles * 7;
  for (let i = 0; i < n; i++) { const s = rnd(.2, .6); const m = box(g, s * rnd(1, 2), s * .6, s, SM(i % 3 ? 0x3a332c : 0x5a3a2a), 0, 0, 0); m.position.set(rnd(-.8, .8), rnd(0, .2), rnd(-.8, .8)); m.rotation.set(rnd(.6), rnd(6), rnd(.6)); }
  const beam = box(g, .08, .08, 1.4, SM(0x2a2622), .2, .3, 0); beam.rotation.set(.4, .7, .2);
  return g;
}
const shellG = new THREE.SphereGeometry(.14, 6, 4); const shellM = new THREE.MeshBasicMaterial({ color: 0x1a1814 });
function muzzle(pos, dir) {
  spawn('flash', pos, .6); for (let i = 0; i < 5; i++) { const p = spawn('boomsmoke', pos, .5); p.v.addScaledVector(dir, 2); }
  flashAt(pos, 25, 0xffc070);
}
function gunRecoil(gun) { if (!gun) return; gun.userData.recoil = 1; }
function launch(from, to, { dur = 1.7, height = 14, onImpact, trail = true, flare = false } = {}) {
  return new Promise(res => {
    const m = new THREE.Mesh(shellG, shellM); m.position.copy(from); scene.add(m);
    const st = performance.now(); let lastTrail = 0; let whistled = false;
    const tick = () => {
      const t = Math.min(1, (performance.now() - st) / (dur * 1000));
      const p = from.clone().lerp(to, t); p.y += Math.sin(Math.PI * t) * height * (flare ? 1 : 1);
      if (flare) { const tt = Math.min(1, t * 1.4); p.copy(from).lerp(to, tt); p.y = from.y + Math.sin(Math.PI * .5 * tt) * height + (to.y - from.y) * tt; }
      m.position.copy(p);
      if (trail && t - lastTrail > .02) { lastTrail = t; spawn(flare ? 'spark' : 'trail', p, flare ? .6 : 1); }
      if (!whistled && t > .45 && !flare) { whistled = true; whistle(dur * .55); }
      if (t < 1) requestAnimationFrame(tick); else { scene.remove(m); if (onImpact) onImpact(to); res(); }
    };
    requestAnimationFrame(tick);
  });
}
function explode(pos, big = 1, hit = false) {
  spawn('flash', pos.clone().setY(.8), big * 1.2);
  for (let i = 0; i < 14 * big; i++) spawn('dirt', pos.clone().setY(.3), big);
  for (let i = 0; i < 8 * big; i++) { const p = spawn('boomsmoke', pos.clone().setY(.5), big); p.v.y *= 1.4; }
  if (hit) { for (let i = 0; i < 14; i++) spawn('spark', pos.clone().setY(.6)); for (let i = 0; i < 6; i++) spawn('fire', pos.clone().setY(.5), 2); }
  flashAt(pos, 90 * big, hit ? 0xff8a3a : 0xffc080);
  boom(Math.min(1, .55 + .25 * big + (hit ? .2 : 0)), hit ? 700 : 480);
  // shake scaled by distance to the camera
  const d = camera.position.distanceTo(pos); shake = Math.max(shake, Math.min(1, 30 / d) * (hit ? .8 : .5) * big);
}

let bannerT = null;
function banner(h, p = '', hot = false, ms = 1900) {
  const b = $('banner'); b.querySelector('h2').textContent = h; b.querySelector('p').textContent = p; b.classList.toggle('hot', hot); b.classList.add('show');
  clearTimeout(bannerT); bannerT = setTimeout(() => b.classList.remove('show'), ms);
}


/* ---------------- world (rebuilt for each map size) ---------------- */
let SZ = 20;                       // tiles per side
let world = null;
const half = () => (SZ - 1) / 2;
const sideOf = pi => pi === 0 ? 1 : -1;
const depth = () => Z0 + SZ * T;   // distance from the centre line to the back of a sector
function tileWorld(pi, c, r, y = 0) { const s = sideOf(pi); return new THREE.Vector3(s * (c - half()) * T, y, s * (Z0 + r * T)); }
function worldTile(x, z) { for (const pi of [0, 1]) { const s = sideOf(pi); const c = Math.round(s * x / T + half()), r = Math.round((s * z - Z0) / T); if (c >= 0 && r >= 0 && c < SZ && r < SZ) return { pi, c, r }; } return null; }
function footCenter(pi, tiles) { const v = new THREE.Vector3(); for (const [c, r] of tiles) v.add(tileWorld(pi, c, r)); return v.multiplyScalar(1 / tiles.length); }
function zoneDist(x, z) { const dx = Math.max(0, Math.abs(x) - (SZ + 2)), dz = Math.max(0, Math.abs(z) - (depth() + 3)); return Math.hypot(dx, dz); }
let craters0 = [];
function hgt(x, z) {
  const d = zoneDist(x, z);
  let h = (fbm(x * .04, z * .04) - .45) * 9 * smooth(0, 18, d) + d * .05;
  if (Math.abs(z) < Z0 - .8) { h += (fbm(x * .4, z * .4) - .5) * .35; for (const [cx, cz, cr] of craters0) { const q = Math.hypot(x - cx, z - cz) / cr; if (q < 1.3) h += q < 1 ? -.45 * (1 - q * q) : .15 * (1.3 - q) / .3; } }
  if (Math.abs(Math.abs(z) - 3.2) < .55 && Math.abs(x) < SZ + 14) h -= .55;
  return h;
}
function buildWorld(size) {
  for (const e of emitters) e.dead = true;
  if (world) { scene.remove(world); world.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
  SZ = size; world = new THREE.Group(); scene.add(world);
  const D = depth(); const span = 2 * D + 140;
  scene.fog.near = D * 1.6; scene.fog.far = D * 4 + 120;
  sun.position.set(-D * .7, D * 1.1, D * .45); sun.target.position.set(0, 0, 0);
  Object.assign(sun.shadow.camera, { left: -D - 8, right: D + 8, top: D + 8, bottom: -D - 8, near: 1, far: D * 4 }); sun.shadow.camera.updateProjectionMatrix();
  craters0 = Array.from({ length: Math.round(SZ * 2.5) }, () => [rnd(-SZ - 10, SZ + 10), rnd(-Z0 + 1.6, Z0 - 1.6), rnd(.6, 1.6)]);
  // ground
  const seg = Math.min(260, Math.round(span / 1.6));
  const g = new THREE.PlaneGeometry(span, span, seg, seg); g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position; const col = new Float32Array(pos.count * 3); const cc = new THREE.Color();
  const grass = new THREE.Color(0x67683f), grass2 = new THREE.Color(0x7d7a4c), mud = new THREE.Color(0x5b4a35), mud2 = new THREE.Color(0x3f3326), field = new THREE.Color(0x857754);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i); const y = hgt(x, z); pos.setY(i, y);
    const n = fbm(x * .09 + 9, z * .09), n2 = fbm(x * .5, z * .5);
    cc.copy(grass).lerp(grass2, n2 * .8).lerp(mud, smooth(.45, .75, n));
    if (Math.abs(x) < SZ + .6 && Math.abs(z) > Z0 - 1.4 && Math.abs(z) < D + .6) cc.lerp(field, .5).lerp(mud, n2 * .35);
    if (Math.abs(z) < Z0 - .8) cc.copy(mud).lerp(mud2, .3 + n2 * .6);
    if (y < -.2) cc.lerp(mud2, .6);
    col.set([cc.r, cc.g, cc.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const ground = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, map: grainTex, roughness: 1, metalness: 0 })); ground.receiveShadow = true; world.add(ground);
  // trees and rocks
  const trunkG = new THREE.CylinderGeometry(.08, .16, 3.2, 5); trunkG.translate(0, 1.6, 0);
  const crownG = new THREE.IcosahedronGeometry(1.4, 0); const rockG = new THREE.DodecahedronGeometry(.6, 0);
  const trees = [], rocks = [];
  for (let i = 0; i < Math.round(span * span / 70); i++) { const x = rnd(-span / 2, span / 2), z = rnd(-span / 2, span / 2); const d = zoneDist(x, z); if (d < 3 && Math.abs(z) > Z0 - 1) continue; if (Math.abs(z) < Z0 && Math.abs(x) < SZ + 10 && Math.random() < .7) continue; trees.push([x, z, d < 14 || Math.abs(z) < Z0 ? 1 : 0]); if (Math.random() < .3) rocks.push([x + rnd(-3, 3), z + rnd(-3, 3)]); }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  const trunks = new THREE.InstancedMesh(trunkG, SM(0x3d3429), trees.length);
  const live = trees.filter(t => !t[2]); const crowns = new THREE.InstancedMesh(crownG, SM(0x4c5630), Math.max(1, live.length));
  trees.forEach(([x, z], i) => { const s = rnd(.7, 1.3); e.set(rnd(-.12, .12), rnd(6), rnd(-.12, .12)); q.setFromEuler(e); m4.compose(p.set(x, hgt(x, z) - .1, z), q, sc.set(s, s, s)); trunks.setMatrixAt(i, m4); });
  live.forEach(([x, z], i) => { const s = rnd(.8, 1.5); e.set(rnd(3), rnd(3), 0); q.setFromEuler(e); m4.compose(p.set(x, hgt(x, z) + 3 * s, z), q, sc.set(s, s * rnd(1, 1.4), s)); crowns.setMatrixAt(i, m4); });
  crowns.count = live.length;
  const rk = new THREE.InstancedMesh(rockG, SM(0x6b6658), Math.max(1, rocks.length)); rocks.forEach(([x, z], i) => { const s = rnd(.4, 1.4); e.set(rnd(3), rnd(3), rnd(3)); q.setFromEuler(e); m4.compose(p.set(x, hgt(x, z), z), q, sc.set(s, s * .6, s)); rk.setMatrixAt(i, m4); }); rk.count = rocks.length;
  for (const m of [trunks, crowns, rk]) { m.castShadow = m.receiveShadow = true; world.add(m); }
  // trenches, sandbags, wire across no-man's-land
  const bagG = new THREE.BoxGeometry(.7, .32, .4); const bags = [];
  for (const s of [1, -1]) for (let x = -SZ - 12; x <= SZ + 12; x += .72) for (let row = 0; row < 2; row++) bags.push([x + (row ? .36 : 0), s * 4.0, row]);
  const bagM = new THREE.InstancedMesh(bagG, SM(C.sand2), bags.length);
  bags.forEach(([x, z, row], i) => { e.set(0, rnd(-.1, .1), 0); q.setFromEuler(e); m4.compose(p.set(x, hgt(x, z) + .16 + row * .3, z), q, sc.set(1, 1, 1)); bagM.setMatrixAt(i, m4); });
  bagM.castShadow = bagM.receiveShadow = true; world.add(bagM);
  const wirePts = []; for (const zz of [-1.4, 1.4]) for (let x = -SZ - 14; x < SZ + 14; x += .4) { const y1 = hgt(x, zz) + .3 + Math.abs(Math.sin(x * 3)) * .5, y2 = hgt(x + .4, zz) + .3 + Math.abs(Math.sin((x + .4) * 3)) * .5; wirePts.push(x, y1, zz + Math.sin(x * 5) * .2, x + .4, y2, zz + Math.sin((x + .4) * 5) * .2); }
  const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wirePts, 3)); world.add(new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x24221e })));
  const cg = new THREE.PlaneGeometry(1, 1); cg.rotateX(-Math.PI / 2);
  for (const [cx, cz, cr] of craters0) { const m = new THREE.Mesh(cg, new THREE.MeshBasicMaterial({ map: craterTex, transparent: true, depthWrite: false, opacity: .7 })); m.position.set(cx, hgt(cx, cz) + .05, cz); m.scale.set(cr * 2.4, 1, cr * 2.4); m.renderOrder = 1; world.add(m); }
  boards = [0, 1].map(pi => makeBoard(pi));
}
function makeBoard(pi) {
  const g = new THREE.Group(); world.add(g);
  const b = { pi, g, structures: new THREE.Group(), pub: new THREE.Group(), intel: new THREE.Group(), water: new THREE.Group(), vis: new Map(), fires: {}, marks: {}, trucks: [], trains: [], netOwn: null, netIntel: null, rings: new THREE.Group(), seams: new THREE.Group(), blobs: new THREE.Group(), fog: null };
  g.add(b.water, b.structures, b.pub, b.intel); b.structures.add(b.seams, b.rings); b.intel.add(b.blobs);
  // grid
  const pts = [];
  for (let i = 0; i <= SZ; i++) { const a = tileWorld(pi, i - .5, -.5), c = tileWorld(pi, i - .5, SZ - .5); pts.push(a.x, .03, a.z, c.x, .03, c.z); const d = tileWorld(pi, -.5, i - .5), e2 = tileWorld(pi, SZ - .5, i - .5); pts.push(d.x, .03, d.z, e2.x, .03, e2.z); }
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x2e2a1f, transparent: true, opacity: .4 })));
  const step = SZ > 20 ? 2 : 1;
  for (let i = 0; i < SZ; i += 1) {
    if (i % step && i !== SZ - 1) continue;
    for (const r of [-1.1, SZ + .1]) { const l = textSprite(R.COLS(i), 1.2); l.position.copy(tileWorld(pi, i, r, .8)); g.add(l); }
    for (const c of [-1.1, SZ + .1]) { const l = textSprite(String(i + 1), 1.2); l.position.copy(tileWorld(pi, c, i, .8)); g.add(l); }
  }
  // fog for the attacker's view: a dark veil over the whole sector
  const fogG = new THREE.PlaneGeometry(SZ * T, SZ * T); fogG.rotateX(-Math.PI / 2);
  b.fog = new THREE.Mesh(fogG, new THREE.MeshBasicMaterial({ color: 0x1d1c16, transparent: true, opacity: .38, depthWrite: false }));
  b.fog.position.copy(tileWorld(pi, half(), half() - .0, .07)); b.fog.renderOrder = 2; b.intel.add(b.fog);
  b.mist = []; for (let i = 0; i < Math.round(SZ * .8); i++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTex, color: 0xb5b19e, transparent: true, opacity: .2, depthWrite: false })); sp.position.copy(tileWorld(pi, rnd(-1, SZ), rnd(-1, SZ), rnd(1.5, 4))); sp.scale.set(rnd(8, 14), rnd(4, 7), 1); sp.userData.ph = rnd(6); b.intel.add(sp); b.mist.push(sp); }
  b.overlay = new THREE.Group(); g.add(b.overlay);
  return b;
}

/* ---------------- materials for logistics ---------------- */
const MAT = {
  road: new THREE.MeshStandardMaterial({ color: 0x7a6a50, roughness: 1 }),
  roadX: new THREE.MeshStandardMaterial({ color: 0x3a2f24, roughness: 1 }),
  rail: new THREE.MeshStandardMaterial({ color: 0x3b3b36, roughness: .5, metalness: .6 }),
  railX: new THREE.MeshStandardMaterial({ color: 0x6a3a24, roughness: .8 }),
  sleeper: new THREE.MeshStandardMaterial({ color: 0x4a3828, roughness: 1 }),
  deck: new THREE.MeshStandardMaterial({ color: 0x6b5238, roughness: 1, flatShading: true }),
  ghostRoad: new THREE.MeshBasicMaterial({ color: 0xd8c9a0, transparent: true, opacity: .55, depthWrite: false }),
  ghostRail: new THREE.MeshBasicMaterial({ color: 0xa8b8c8, transparent: true, opacity: .6, depthWrite: false }),
  ghostX: new THREE.MeshBasicMaterial({ color: 0xff6a3a, transparent: true, opacity: .7, depthWrite: false }),
  water: new THREE.MeshStandardMaterial({ color: 0x5f7c7c, roughness: .22, metalness: .25, transparent: true, opacity: .95 }),
  bank: new THREE.MeshStandardMaterial({ color: 0x4a3c2b, roughness: 1 }),
};
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
// Build instanced pieces for a net map {key: {road:0|1, rail:0|1}} on board pi.
function netMesh(pi, net, ghost, water) {
  const grp = new THREE.Group(); const pieces = {};
  const add = (mat, pos, sx, sy, sz, yaw = 0) => { (pieces[mat.uuid] = pieces[mat.uuid] || { mat, list: [] }).list.push([pos.x, pos.y, pos.z, sx, sy, sz, yaw]); };
  for (const [k, n] of Object.entries(net)) {
    const [c, r] = unK(k); const ctr = tileWorld(pi, c, r); const wet = water && water[r * SZ + c];
    if (wet && !ghost) { add(MAT.deck, ctr.clone().setY(.32), T * 1.02, .14, T * .9); for (const dx of [-.7, .7]) add(MAT.deck, ctr.clone().add(new THREE.Vector3(dx, .1, 0)), .16, .5, .16); }
    const lift = wet ? .4 : 0;
    for (const kind of ['road', 'rail']) {
      if (n[kind] === undefined) continue; const ok = n[kind] === 1;
      const nb = []; for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nn = net[K(c + dc, r + dr)]; if (nn && nn[kind] !== undefined) nb.push(tileWorld(pi, c + dc, r + dr)); }
      if (kind === 'road') {
        const m = ghost ? (ok ? MAT.ghostRoad : MAT.ghostX) : ok ? MAT.road : MAT.roadX;
        add(m, ctr.clone().setY(.05 + lift), T * .52, .06, T * .52);
        for (const o of nb) { const mid = ctr.clone().lerp(o, .25).setY(.05 + lift); const yaw = Math.atan2(o.x - ctr.x, o.z - ctr.z); add(m, mid, T * .52, .06, T * .5, yaw); }
      } else {
        const m = ghost ? (ok ? MAT.ghostRail : MAT.ghostX) : ok ? MAT.rail : MAT.railX;
        const dirs = nb.length ? nb : [ctr.clone().add(new THREE.Vector3(1, 0, 0))];
        for (const o of dirs) {
          const yaw = Math.atan2(o.x - ctr.x, o.z - ctr.z); const len = nb.length ? T * .5 : T * .3; const mid = ctr.clone().lerp(o, nb.length ? .25 : 0).setY(.12 + lift);
          const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(.32);
          if (!ghost) for (const f of [-.3, .3]) { const sp = ctr.clone().lerp(o, nb.length ? .25 + f * .5 : 0).setY(.07 + lift); add(MAT.sleeper, sp, .95, .06, .16, yaw); }
          for (const sgn of [-1, 1]) add(m, mid.clone().addScaledVector(side, sgn), .07, .07, len, yaw);
        }
      }
    }
  }
  for (const { mat, list } of Object.values(pieces)) {
    const im = new THREE.InstancedMesh(unitBox, mat, list.length);
    list.forEach(([x, y, z, sx, sy, sz, yaw], i) => { _q.setFromAxisAngle(_up, yaw); _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz)); im.setMatrixAt(i, _m); });
    im.receiveShadow = true; im.castShadow = !ghost; if (ghost) im.renderOrder = 3; grp.add(im);
  }
  return grp;
}
function buildWater(pi) {
  const bd = boards[pi]; bd.water.clear(); const p = S.players[pi]; const list = [];
  for (let c = 0; c < SZ; c++) for (let r = 0; r < SZ; r++) if (p.map.water[r * SZ + c]) list.push(tileWorld(pi, c, r));
  if (!list.length) return;
  const g = new THREE.PlaneGeometry(T, T); g.rotateX(-Math.PI / 2);
  const im = new THREE.InstancedMesh(g, MAT.water, list.length); const bank = new THREE.InstancedMesh(unitBox, MAT.bank, list.length);
  list.forEach((v, i) => { _m.makeTranslation(v.x, .04, v.z); im.setMatrixAt(i, _m); _m.compose(_p.set(v.x, -.06, v.z), _q.identity(), _s.set(T * 1.06, .1, T * 1.06)); bank.setMatrixAt(i, _m); });
  im.receiveShadow = true; im.renderOrder = 1; bd.water.add(bank, im);
}

/* ---------------- building models ---------------- */
const BASE = { factory: [2, 2], power: [2, 1], station: [3, 1], coal: [1, 1], iron: [1, 1], battery: [1, 1], depot: [1, 1] };
function buildHQ(pi) {
  const g = new THREE.Group(); const F = FACTIONS[pi];
  box(g, 5.6, .2, 5.6, M(C.concrete2), 0, 0, 0);
  const core = box(g, 3.6, 1.7, 3.6, M(C.concrete), 0, .2, 0); box(g, 4, .3, 4, M(C.concrete2), 0, 1.9, 0); box(g, 2.2, .9, 2.2, M(C.concrete), 0, 2.2, 0);
  for (const [x, z] of [[-1.2, -1.81], [0, -1.81], [1.2, -1.81]]) box(g, .5, .14, .04, M(0x141310), x, 1.1, z);
  cyl(g, .05, .05, 4, M(C.metal), 1.4, 2.2, 1.4, 5);
  const flag = mesh(new THREE.PlaneGeometry(1.6, 1, 6, 3), new THREE.MeshStandardMaterial({ color: F.flag, side: THREE.DoubleSide, roughness: 1 }), g, 2.2, 5.6, 1.4); g.userData.flag = flag;
  const bags = new THREE.Group(); g.add(bags); g.userData.bags = bags;
  for (let i = 0; i < 28; i++) { const a = i / 28 * Math.PI * 2; const r = 2.55; const bb = box(bags, .62, .34, .36, M(C.sand2), Math.cos(a) * r, .2, Math.sin(a) * r); bb.rotation.y = -a + Math.PI / 2; }
  for (const x of [-1.9, 1.9]) { const gun = buildGun(); gun.position.set(x, .2, -2.2); gun.scale.setScalar(.9); g.add(gun); }
  g.userData.core = core;
  return g;
}
function buildSiege(pi) {
  const g = new THREE.Group();
  box(g, 3.6, .18, 3.6, M(C.concrete2), 0, 0, 0);
  for (let i = 0; i < 14; i++) { const a = Math.PI * (.15 + i / 13 * 1.7); const bb = box(g, .6, .34, .36, M(C.sand2), Math.cos(a) * 1.6, .18, Math.sin(a) * 1.6 * -1 + 0); bb.rotation.y = a; }
  const base = box(g, 1.3, .5, 1.6, M(C.olive), 0, .18, .2);
  const pivot = new THREE.Group(); pivot.position.set(0, 1, 0); g.add(pivot);
  const barrel = mesh(new THREE.CylinderGeometry(.16, .26, 3.4, 10), M(C.metal, { m: .4, r: .5 }), pivot, 0, 0, -1.1); barrel.rotation.x = Math.PI / 2;
  box(pivot, .7, .5, 1, M(C.olive), 0, -.25, .3); pivot.rotation.x = .6;
  g.userData.gun = { userData: { barrel, recoil: 0 } }; g.userData.siegeBarrel = barrel;
  for (let i = 0; i < 4; i++) box(g, .3, .3, .45, M(C.olive), 1.1, .18 + (i % 2) * .3, .6 + Math.floor(i / 2) * .5);
  return g;
}
function buildPlane(pi) {
  const g = new THREE.Group(); const F = FACTIONS[pi];
  box(g, .22, .22, 1.3, M(F.cloth), 0, 0, 0); for (const y of [.05, .45]) box(g, 1.8, .04, .34, M(F.roof), 0, y, -.1);
  for (const x of [-.7, .7]) box(g, .03, .4, .03, M(C.wood), x, .05, -.1);
  box(g, .7, .04, .22, M(F.roof), 0, .12, .58); box(g, .04, .25, .2, M(F.roof), 0, .14, .6);
  const prop = box(g, .6, .06, .03, M(C.black), 0, .1, -.68); g.userData.prop = prop;
  return g;
}
function buildAirfield(pi) {
  const g = new THREE.Group();
  box(g, 5.8, .05, 1.2, M(0x8a8a5e), 0, 0, -.9);
  const hang = mesh(new THREE.CylinderGeometry(.9, .9, 1.8, 10, 1, false, 0, Math.PI), M(FACTIONS[pi].roof), g, -1.6, 0, .9); hang.rotation.z = Math.PI / 2; hang.rotation.y = Math.PI / 2;
  box(g, .04, 1.4, .04, M(C.wood), 2.4, 0, .9); const sock = mesh(new THREE.ConeGeometry(.12, .5, 6), M(0xd06a30), g, 2.6, 1.35, .9); sock.rotation.z = Math.PI / 2;
  const pl = buildPlane(pi); pl.position.set(.6, .25, -.9); pl.rotation.y = Math.PI / 2; g.add(pl); g.userData.plane = pl;
  return g;
}
function modelFor(b, pi) {
  const [w0, h0] = BT[b.type].sizes[b.si];
  if (b.type === 'hq') return { g: buildHQ(pi), emits: [] };
  if (b.type === 'siege') return { g: buildSiege(pi), emits: [] };
  if (b.type === 'airfield') return { g: buildAirfield(pi), emits: [] };
  if (b.type === 'depot') { const g = new THREE.Group(); const em = []; for (const dx of [-1, 1]) { const m = buildModel('depot', pi); m.g.position.x = dx; g.add(m.g); } return { g, emits: em }; }
  const key = b.type === 'station' ? 'rail' : b.type; const [bw, bh] = BASE[b.type];
  const m = buildModel(key, pi); const sx = w0 / bw, sz = h0 / bh, sy = 1 + .18 * b.si;
  m.g.scale.set(sx, sy, sz); m.emits = m.emits.map(([k, v, rate, tag]) => [k, v.clone().multiply(new THREE.Vector3(sx, sy, sz)), rate * (1 + b.si * .5), tag]);
  return m;
}
function addBuildingVisual(pi, b) {
  const bd = boards[pi];
  const { g, emits } = modelFor(b, pi);
  const center = footCenter(pi, b.tiles);
  const root = new THREE.Group(); root.position.copy(center); root.add(g);
  const [w0, h0] = BT[b.type].sizes[b.si];
  const yaw = (b.rot && w0 !== h0 ? -Math.PI / 2 : 0) + (pi === 1 ? Math.PI : 0); root.rotation.y = yaw;
  // scaffolding while under construction
  const scaf = new THREE.Group(); root.add(scaf);
  const fw = w0 * T * .9, fh = h0 * T * .9;
  for (const [x, z] of [[-fw / 2, -fh / 2], [fw / 2, -fh / 2], [-fw / 2, fh / 2], [fw / 2, fh / 2]]) box(scaf, .08, 1.6, .08, SM(C.wood2), x, 0, z);
  for (const y of [.6, 1.4]) { box(scaf, fw, .06, .06, SM(C.wood2), 0, y, -fh / 2); box(scaf, fw, .06, .06, SM(C.wood2), 0, y, fh / 2); box(scaf, .06, .06, fh, SM(C.wood2), -fw / 2, y, 0); box(scaf, .06, .06, fh, SM(C.wood2), fw / 2, y, 0); }
  // fit-outs
  const fit = new THREE.Group(); root.add(fit);
  const rubble = new THREE.Group(); rubble.position.copy(center); rubble.visible = false;
  for (const [c, r] of b.tiles) { const rb = buildRubble(1); rb.position.copy(tileWorld(pi, c, r)).sub(center); rubble.add(rb); }
  bd.structures.add(root, rubble);
  const mats = []; g.traverse(o => { if (o.isMesh && !mats.some(m => m.m === o.material)) mats.push({ m: o.material, base: o.material.color.clone() }); });
  const em = emits.map(([kind, local, rate, tag]) => addEmitter(kind, local.clone().applyAxisAngle(_up, yaw).add(center), rate, pi, { tag, local }));
  const lvl = textSprite('', 1.4, '#f4d58a'); lvl.position.copy(center).setY(3.6); bd.structures.add(lvl);
  const v = { root, g, rubble, mats, em, b, scaf, fit, lvl, fitShown: null, lvlShown: 0 };
  bd.vis.set(b.id, v); refreshBuilding(pi, b);
  return v;
}
function setSpriteText(sp, txt) {
  if (sp.userData.txt === txt) return; sp.userData.txt = txt;
  const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d');
  g.font = '700 40px Oswald, Arial Narrow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(0,0,0,.6)'; g.fillText(txt, 34, 35); g.fillStyle = '#f4d58a'; g.fillText(txt, 32, 32);
  sp.material.map?.dispose(); sp.material.map = new THREE.CanvasTexture(c); sp.material.map.colorSpace = THREE.SRGBColorSpace; sp.material.needsUpdate = true; sp.visible = !!txt;
}
function refreshBuilding(pi, b) {
  const v = boards[pi].vis.get(b.id); if (!v) return;
  const h = R.health(b); const isDead = R.dead(b); const building = b.build > 0;
  v.g.visible = !isDead; v.rubble.visible = isDead;
  v.scaf.visible = building && !isDead;
  const tSc = building ? Math.max(.25, 1 - b.build / Math.max(1, BT[b.type].time[b.si] + 1)) : 1;
  v.g.scale.y = (v.g.userData.sy0 ??= v.g.scale.y) * tSc;
  if (b.type === 'hq') { const bags = v.g.userData.bags; bags.children.forEach((m, i) => m.visible = i < Math.round(bags.children.length * b.hq.sand / R.HQ_MAX.sand)); const k = 1 - .5 * (1 - b.hq.conc / R.HQ_MAX.conc) - .3 * (1 - b.hq.core / R.HQ_MAX.core); for (const { m, base } of v.mats) m.color.copy(base).multiplyScalar(Math.max(.25, k)); }
  else for (const { m, base } of v.mats) m.color.copy(base).multiplyScalar(1 - (1 - h) * .55);
  for (const e of v.em) e.on = !isDead && !building && h > .4;
  if (v.fitShown !== b.fit) {
    v.fit.clear(); v.fitShown = b.fit; const [w0, h0] = BT[b.type].sizes[b.si];
    if (b.fit === 'camo') { const net = box(v.fit, w0 * T * .95, .05, h0 * T * .95, M(0x4f5a2e, { t: .75 }), 0, 1.9 + b.si * .3, 0); net.castShadow = true; for (let i = 0; i < 8; i++) box(v.fit, rnd(.3, .7), .06, rnd(.3, .7), M(0x3c4524), rnd(-w0, w0) * .8, 1.93 + b.si * .3, rnd(-h0, h0) * .8); }
    if (b.fit === 'armour') { const fw = w0 * T * .98, fh = h0 * T * .98; for (const [x, z, w, d] of [[0, -fh / 2, fw, .2], [0, fh / 2, fw, .2], [-fw / 2, 0, .2, fh], [fw / 2, 0, .2, fh]]) box(v.fit, w, .6, d, M(C.concrete2), x, 0, z); }
    if (b.fit === 'eff') { cyl(v.fit, .08, .08, 1.4, M(0xb08a40, { m: .5, r: .4 }), w0 * T * .4, 0, h0 * T * .4, 6); }
  }
  setSpriteText(v.lvl, b.lvl > 1 ? (b.lvl === 2 ? 'II' : 'III') : '');
}

/* ---------------- board contents ---------------- */
function addSeam(pi, c, r, kind) {
  const g = new THREE.Group(); const col = kind === 'coal' ? C.coal : C.rust;
  for (let i = 0; i < 5; i++) { const m = mesh(new THREE.DodecahedronGeometry(rnd(.15, .3), 0), SM(col, { r: kind === 'coal' ? .5 : .9, m: kind === 'coal' ? .2 : .1 }), g, rnd(-.6, .6), .05, rnd(-.6, .6)); m.rotation.set(rnd(3), rnd(3), rnd(3)); }
  const ring = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ color: kind === 'coal' ? 0x111111 : 0x7a3b1d, transparent: true, opacity: .35, depthWrite: false })); ring.scale.set(1.8, 1, 1.8); ring.position.y = .04; g.add(ring);
  g.position.copy(tileWorld(pi, c, r)); g.userData = { c, r }; boards[pi].seams.add(g);
}
const decalG = new THREE.PlaneGeometry(1, 1); decalG.rotateX(-Math.PI / 2);
function addCrater(pi, c, r, size = 1) {
  const p = tileWorld(pi, c, r, .045 + Math.random() * .01); p.x += rnd(-.3, .3); p.z += rnd(-.3, .3);
  const m = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ map: craterTex, transparent: true, depthWrite: false, opacity: .9 }));
  m.position.copy(p); const s = rnd(1.7, 2.3) * size; m.scale.set(s, 1, s); m.rotation.y = rnd(6); m.renderOrder = 1; boards[pi].pub.add(m);
  if (boards[pi].pub.children.length > 600) boards[pi].pub.remove(boards[pi].pub.children[0]);
}
function setFire(pi, c, r, on) {
  const k = K(c, r); const bd = boards[pi];
  if (on && !bd.fires[k]) { const p = tileWorld(pi, c, r, .3); bd.fires[k] = [addEmitter('fire', p, 6), addEmitter('dark', p.clone().setY(.9), 1.1, -1, { wind: .4 })]; }
  if (!on && bd.fires[k]) { bd.fires[k].forEach(e => e.dead = true); delete bd.fires[k]; }
}
function refreshFires(pi) {
  const p = S.players[pi]; const want = new Set();
  for (const b of p.b) { if (b.type === 'hq') { if (b.hq.sand === 0) want.add(K(b.c + 1, b.r + 1)); continue; } b.tiles.forEach(([c, r], i) => { if (b.hp[i] <= 0) want.add(K(c, r)); }); }
  for (const k of Object.keys(boards[pi].fires)) if (!want.has(k)) setFire(pi, ...unK(k), false);
  for (const k of want) setFire(pi, ...unK(k), true);
}
function setMark(pi, c, r) { // attacker's last result at this tile of board pi
  const bd = boards[pi]; const k = K(c, r); const A = S.players[1 - pi];
  if (bd.marks[k]) { bd.intel.remove(bd.marks[k]); bd.marks[k] = null; }
  const s = A.shots[k]; if (!s) return;
  const g = new THREE.Group();
  if (s.res === 'miss') { cyl(g, .04, .05, .7, SM(0xd8d2bc), 0, 0, 0, 5); mesh(new THREE.PlaneGeometry(.35, .22), new THREE.MeshBasicMaterial({ color: 0xe7e1cc, side: THREE.DoubleSide }), g, .18, .58, 0); }
  else if (s.res === 'hit' || s.res === 'hq') { for (let i = 0; i < 4; i++) { const m = box(g, rnd(.3, .7), rnd(.15, .5), rnd(.3, .7), SM(s.res === 'hq' ? 0x77746a : s.destroyed ? 0x2d2722 : 0x4a3328), rnd(-.5, .5), 0, rnd(-.5, .5)); m.rotation.set(rnd(.4), rnd(6), rnd(.4)); } const ring = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ map: ringTex, color: s.res === 'hq' ? 0xffe08a : s.destroyed ? 0xff6a3a : 0xffa060, transparent: true, depthWrite: false, opacity: .85 })); ring.scale.set(1.8, 1, 1.8); ring.position.y = .1; g.add(ring); }
  else if (s.res === 'net') { const x = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ map: crossTex, color: 0xff8a4a, transparent: true, depthWrite: false })); x.scale.set(1.2, 1, 1.2); x.position.y = .15; g.add(x); }
  g.position.copy(tileWorld(pi, c, r)); bd.intel.add(g); bd.marks[k] = g;
}
function refreshNet(pi) {
  const bd = boards[pi]; const p = S.players[pi]; const A = S.players[1 - pi];
  if (bd.netOwn) bd.structures.remove(bd.netOwn); bd.netOwn = netMesh(pi, p.net, false, p.map.water); bd.structures.add(bd.netOwn);
  if (bd.netIntel) bd.intel.remove(bd.netIntel); bd.netIntel = netMesh(pi, A.intel.roads, true, null); bd.intel.add(bd.netIntel);
}
function refreshIntel(pi) { // blobs and spotted zones that the other player knows about board pi
  const bd = boards[pi]; const A = S.players[1 - pi]; bd.blobs.clear();
  for (const b of A.intel.blobs) {
    const age = S.turn - b.turn; const o = Math.max(.15, .55 - age * .06);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 32), new THREE.MeshBasicMaterial({ color: b.big ? 0xff9a3a : 0xffc060, transparent: true, opacity: o * .5, depthWrite: false }));
    disc.rotation.x = -Math.PI / 2; const s = (b.rad + .5) * T; disc.scale.set(s, s, 1); disc.position.copy(tileWorld(pi, b.c, b.r, .12)); disc.renderOrder = 3; bd.blobs.add(disc);
    const q = textSprite('?', 1.6, '#ffd890'); q.position.copy(tileWorld(pi, b.c, b.r, 1.6)); q.material.opacity = Math.min(1, o * 1.6); bd.blobs.add(q);
  }
  for (const s of A.intel.spots) if (s.until >= S.turn) {
    const w = (2 * s.rad + 1) * T; const fr = new THREE.Mesh(new THREE.PlaneGeometry(w, w), new THREE.MeshBasicMaterial({ color: 0xfff1c0, transparent: true, opacity: .1, depthWrite: false }));
    fr.rotation.x = -Math.PI / 2; fr.position.copy(tileWorld(pi, s.c, s.r, .09)); fr.renderOrder = 3; bd.blobs.add(fr);
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, .01, w)), new THREE.LineBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: .6 })); edge.position.copy(tileWorld(pi, s.c, s.r, .12)); bd.blobs.add(edge);
  }
  if (A.intel.hq) { const h = A.intel.hq; const t = textSprite('HQ', 2, '#ffe08a'); t.position.copy(tileWorld(pi, h.c + 1, h.r + 1, 4.5)); bd.blobs.add(t); }
}
function railPath(p, b, sup) { // a rail route from a station to a tile beside the HQ, for the train animation
  const hq = R.hqOf(p); if (!hq) return null;
  const goal = new Set(R.accessTiles(p, hq).filter(([c, r]) => R.netIntact(p, c, r, 'rail')).map(([c, r]) => K(c, r))); if (!goal.size) return null;
  const start = R.accessTiles(p, b).filter(([c, r]) => R.netIntact(p, c, r, 'rail')); if (!start.length) return null;
  const prev = new Map(); const q = []; for (const [c, r] of start) { prev.set(K(c, r), null); q.push([c, r]); }
  for (let i = 0; i < q.length; i++) { const [c, r] = q[i]; const k = K(c, r); if (goal.has(k)) { const path = []; let kk = k; while (kk) { path.push(unK(kk)); kk = prev.get(kk); } return path.reverse(); } for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = c + dc, y = r + dr, k2 = K(x, y); if (!prev.has(k2) && R.netIntact(p, x, y, 'rail')) { prev.set(k2, k); q.push([x, y]); } } }
  return null;
}
function buildTrain(pi) { const g = new THREE.Group(); const boiler = mesh(new THREE.CylinderGeometry(.24, .24, .9, 10), M(C.black, { m: .4, r: .5 }), g, 0, .45, -.1); boiler.rotation.x = Math.PI / 2; box(g, .5, .5, .44, M(0x2b2b27), 0, .15, .45); box(g, .56, .06, .5, M(FACTIONS[pi].roof), 0, .66, .45); cyl(g, .06, .08, .3, M(C.black), 0, .6, -.45, 6); for (let w = 0; w < 2; w++) { box(g, .5, .36, .7, M(C.wood), 0, .15, 1.15 + w * .85); box(g, .44, .1, .62, M(w ? C.rust : C.coal), 0, .5, 1.15 + w * .85); } return g; }
function refreshLogistics(pi) {
  const bd = boards[pi]; const p = S.players[pi];
  for (const t of bd.trucks) bd.structures.remove(t.m); for (const t of bd.trains) bd.structures.remove(t.m); bd.trucks = []; bd.trains = []; bd.rings.clear();
  const hq = R.hqOf(p); if (!hq) return; const sup = R.supply(p);
  // supply rings: green on the road network, blue by rail, red when cut off
  for (const b of p.b) {
    if (b.type === 'hq' || R.dead(b)) continue;
    const col = sup.rail[b.id] !== undefined ? 0x6aa8e8 : sup.road[b.id] !== undefined ? 0x9fdc6a : 0xff4a2a;
    const ring = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ map: ringTex, color: col, transparent: true, opacity: ui.supplyView ? .85 : 0, depthWrite: false }));
    const s = Math.max(b.w, b.h) * T * .9 + .6; ring.scale.set(s, 1, s); ring.position.copy(footCenter(pi, b.tiles)).setY(.11); ring.renderOrder = 3; bd.rings.add(ring);
  }
  // trucks shuttle along real routes
  const dests = p.b.filter(b => ['coal', 'iron', 'power', 'factory'].includes(b.type) && R.ready(b) && sup.routes[b.id]);
  let trucks = R.HQ_TRUCKS; for (const b of p.b) if (b.type === 'depot' && R.ready(b) && sup.road[b.id] !== undefined) trucks += 4 * b.lvl;
  const n = dests.length ? Math.min(trucks, 30) : 0;
  for (let i = 0; i < n; i++) {
    const b = dests[i % dests.length]; const path = sup.routes[b.id]; if (!path || !path.length) continue;
    const pts = [footCenter(pi, b.tiles), ...path.map(([c, r]) => tileWorld(pi, c, r)), footCenter(pi, hq.tiles)];
    const m = buildTruck(pi); bd.structures.add(m);
    bd.trucks.push({ m, pts, t: rnd(pts.length - 1), dir: Math.random() < .5 ? 1 : -1, speed: rnd(1.4, 2) });
  }
  for (const b of p.b) if (b.type === 'station' && R.ready(b)) { const path = railPath(p, b, sup); if (!path) continue; const pts = [footCenter(pi, b.tiles), ...path.map(([c, r]) => tileWorld(pi, c, r))]; if (pts.length < 2) continue; const m = buildTrain(pi); bd.structures.add(m); bd.trains.push({ m, pts, t: 0, dir: 1, speed: 2.6, e: addEmitter('smoke', pts[0], 2, pi) }); }
}
function rebuildBoard(pi) {
  const bd = boards[pi]; const p = S.players[pi]; const A = S.players[1 - pi];
  for (const v of bd.vis.values()) { bd.structures.remove(v.root, v.rubble, v.lvl); v.em.forEach(e => e.dead = true); }
  bd.vis.clear(); for (const k in bd.fires) bd.fires[k].forEach(e => e.dead = true); bd.fires = {};
  for (const t of bd.trains) t.e.dead = true;
  bd.pub.clear(); bd.seams.clear(); for (const k in bd.marks) if (bd.marks[k]) bd.intel.remove(bd.marks[k]); bd.marks = {};
  buildWater(pi);
  for (const [k, kind] of Object.entries(p.map.seams)) addSeam(pi, ...unK(k), kind);
  for (const b of p.b) addBuildingVisual(pi, b);
  refreshFires(pi);
  for (const k of Object.keys(A.shots)) { const [c, r] = unK(k); addCrater(pi, c, r); setMark(pi, c, r); }
  refreshNet(pi); refreshIntel(pi); refreshLogistics(pi); refreshSeams(pi);
}
function refreshSeams(pi) { const occ = R.occMap(S.players[pi]); for (const s of boards[pi].seams.children) s.visible = !occ[K(s.userData.c, s.userData.r)]; }
function applyVisibility() {
  for (const pi of [0, 1]) { const own = viewer === 'all' || viewer === pi || S.phase === 'over'; boards[pi].structures.visible = own; boards[pi].intel.visible = !own && viewer !== 'none'; }
}

/* ---------------- overlays ---------------- */
const ghostMat = { ok: new THREE.MeshBasicMaterial({ color: 0x9fdc6a, transparent: true, opacity: .45, depthWrite: false }), bad: new THREE.MeshBasicMaterial({ color: 0xff5a3a, transparent: true, opacity: .45, depthWrite: false }) };
const tileBoxG = new THREE.BoxGeometry(T * .92, .12, T * .92);
const ghost = new THREE.Group(); scene.add(ghost);
const cursor = new THREE.Group(); scene.add(cursor); cursor.visible = false;
{ const r = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ map: ringTex, color: 0xff4a2a, transparent: true, depthWrite: false })); r.scale.set(2.1, 1, 2.1); r.position.y = .14; r.renderOrder = 4; cursor.add(r); cursor.userData.ring = r; }
const planGroup = new THREE.Group(); scene.add(planGroup);
function drawGhostTiles(pi, tiles, ok) { ghost.clear(); for (const [x, y] of tiles) { if (x < 0 || y < 0 || x >= SZ || y >= SZ) continue; const m = new THREE.Mesh(tileBoxG, ok ? ghostMat.ok : ghostMat.bad); m.position.copy(tileWorld(pi, x, y, .12)); m.renderOrder = 4; ghost.add(m); } }
function drawPlan() {
  planGroup.clear(); if (!S || !S.ts) return; const D = S.players[1 - S.cur];
  for (const s of S.ts.plan) { const g = new THREE.Group(); g.position.copy(tileWorld(D.i, s.c, s.r)); cyl(g, .04, .04, 1.4, SM(0x2a2622), 0, 0, 0, 5); mesh(new THREE.PlaneGeometry(.6, .38), new THREE.MeshBasicMaterial({ color: s.kind === 'heavy' ? 0xff8a2a : 0xd8341e, side: THREE.DoubleSide }), g, .3, 1.2, 0); const r = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ map: ringTex, color: s.kind === 'heavy' ? 0xff8a2a : 0xd8341e, transparent: true, depthWrite: false })); r.scale.set(1.8, 1, 1.8); r.position.y = .12; g.add(r); planGroup.add(g); }
}

/* ---------------- camera ---------------- */
let curView = 'over', camAnim = null, menuSpin = false;
const viewSide = () => typeof viewer === 'number' ? sideOf(viewer) : 1;
function viewDef(v) {
  const s = viewSide(); const D = depth(); const L = SZ * T; const k = innerWidth < innerHeight ? 1.25 : 1;
  if (v === 'own') return { p: new THREE.Vector3(0, (L * .8 + 12) * k, s * (Z0 + L * 1.25 + 12) * (k > 1 ? 1.1 : 1)), t: new THREE.Vector3(0, 0, s * (Z0 + L * .5)) };
  if (v === 'enemy') return { p: new THREE.Vector3(0, (L * .8 + 12) * k, s * (Z0 + L * .35) * k), t: new THREE.Vector3(0, 0, -s * (Z0 + L * .5)) };
  return { p: new THREE.Vector3(0, (D * 1.5 + 14) * k, s * (D * 1.3 + 16) * k), t: new THREE.Vector3(0, 0, s * 2) };
}
function flyTo(v, dur = 1.2) { curView = v; menuSpin = false; const d = viewDef(v); setViewButtons(); return new Promise(res => { camAnim = { p0: camera.position.clone(), t0: controls.target.clone(), p1: d.p, t1: d.t, t: 0, dur, res }; }); }
function focusOn(pi, pos, dist = 18) { const s = sideOf(pi) * viewSide(); menuSpin = false; camAnim = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos.clone().add(new THREE.Vector3(0, dist, dist * .8 * viewSide())), t1: pos.clone(), t: 0, dur: .8, res: () => { } }; }
function setViewButtons() { for (const [id, v] of [['vOwn', 'own'], ['vEnemy', 'enemy'], ['vOver', 'over']]) $(id)?.classList.toggle('on', curView === v); }

/* ---------------- state ---------------- */
let S = null; let viewer = 'all'; let busy = false; let lastStable = null;
const ui = { tab: 'build', tool: null, sel: 'coal', si: 0, rot: 0, selB: null, mode: 'he', hover: null, supplyView: true, autoRoad: true };
const saveStable = () => { try { lastStable = JSON.stringify(S); } catch (e) { } };
function log(text, cls = '') { S.log.unshift({ t: S.turn, text, cls }); if (S.log.length > 120) S.log.length = 120; }
const mob = () => MAPS[S.size].mob;
const warOn = () => S.turn > mob();
const me = () => S && S.players[typeof viewer === 'number' ? viewer : S.mode === 'cpu' || viewer === 'all' ? 0 : S.cur];
const curP = () => S.players[S.cur];
const myTurn = () => S && S.phase === 'play' && S.ts && viewer === S.cur && curP().human && !busy;
const bName = b => BT[b.type].name + (BT[b.type].sizes.length > 1 ? ` (${R.SIZE_NAMES[b.si].toLowerCase()})` : '');

/* ---------------- UI ---------------- */
const RES = [['coal', 'Coal', '#2a2826'], ['iron', 'Iron', '#9a5530'], ['shells', 'Shells', '#c9a85a'], ['heavy', 'Heavy', '#e0773a']];
function renderTop() {
  const t = $('turn'), r = $('res');
  if (!S || S.phase === 'menu') { t.innerHTML = ''; r.innerHTML = ''; return; }
  const p = S.phase === 'deploy' ? S.players[S.deployer] : curP();
  t.innerHTML = S.phase === 'deploy' ? `Choose HQ site · <b class="fac${p.i}">${FACTIONS[p.i].name}</b>` : S.phase === 'over' ? `Armistice · turn ${S.turn}` : `${warOn() ? 'War' : `Mobilisation ${S.turn}/${mob()}`} · turn ${S.turn} · <b class="fac${p.i}">${FACTIONS[p.i].name}</b>${p.human ? '' : ' (CPU)'}`;
  const v = me(); if (!v || S.phase === 'deploy') { r.innerHTML = ''; return; }
  const hq = R.hqOf(v); const rep = v.report;
  r.innerHTML = RES.map(([k, n, c]) => `<div class="chip"><i style="background:${c}"></i>${n} <b>${v.res[k]}</b></div>`).join('') +
    `<div class="chip"><i style="background:#e3d27a"></i>Power <b>${v.mw} MW</b></div>` +
    `<div class="chip"><i style="background:#6f7a4a"></i>Trucks <b>${rep ? rep.trucks : R.HQ_TRUCKS}</b></div>` +
    (hq ? `<div class="chip"><i style="background:#8d897a"></i>HQ <b>${Math.round(R.health(hq) * 100)}%</b></div>` : '');
}
function tabBtn(id, label, dis) { return `<button data-act="tab" data-t="${id}" class="${ui.tab === id ? 'on' : ''}" ${dis ? 'disabled' : ''}>${label}</button>`; }
function renderLeft() {
  const L = $('left');
  if (!S || S.phase === 'menu') { L.style.display = 'none'; return; }
  L.style.display = '';
  if (S.phase === 'deploy') {
    L.innerHTML = `<h3>Choose your HQ site</h3><p>Click your sector to place your headquarters (3×3). Every resource your base produces must reach it by road or rail, so central ground near coal and iron seams is best. Rivers can be bridged later, but bridges are weak points.</p><p>Black rocks are coal seams, rust-red rocks are iron.</p>`;
    return;
  }
  if (S.phase === 'over') { L.innerHTML = `<h3>Armistice</h3><p>${esc(FACTIONS[S.winner].name)} has razed the enemy HQ. Every work is now revealed.</p><div class="row"><button class="red" data-act="newgame">New campaign</button></div>`; return; }
  const p = curP();
  if (!p.human || viewer !== p.i) { L.innerHTML = `<h3>Enemy turn</h3><p>${esc(FACTIONS[p.i].name)} is moving.</p>`; return; }
  if (!S.ts) { L.innerHTML = `<h3>Overnight report</h3><p>Watching where the enemy's shells landed.</p>`; return; }
  const tabs = `<div class="seg">${tabBtn('build', 'Build')}${tabBtn('base', 'Base')}${tabBtn('war', warOn() ? 'War' : `War (turn ${mob() + 1})`, !warOn())}</div>`;
  let body = '';
  if (ui.tab === 'build') body = buildTab(p);
  else if (ui.tab === 'base') body = baseTab(p);
  else body = warTab(p);
  L.innerHTML = `${tabs}${body}<div class="row" style="margin-top:10px"><button class="big" data-act="end" ${busy ? 'disabled' : ''}>End turn</button></div>`;
}
function buildTab(p) {
  const tools = [['road', 'Road', '1 iron a tile'], ['rail', 'Rail', '2 iron a tile'], ['erase', 'Clear', 'remove road/rail']];
  return `<h4 style="border:0;margin-top:4px;padding-top:0">Roads and rails</h4>
  <div class="seg">${tools.map(([t, n, c]) => `<button data-act="tool" data-t="${t}" class="${ui.tool === t ? 'on' : ''}">${n}<small>${c}</small></button>`).join('')}</div>
  <p>Drag across your sector to lay them. A tile over the river becomes a bridge (+4 iron). Right-drag still moves the camera.</p>
  <label class="tog"><input type="checkbox" id="autoRoad" ${ui.autoRoad ? 'checked' : ''}> Lay a road to the HQ automatically when placing a building</label>
  <h4>Buildings</h4>
  <div class="blist">${R.BUILD_ORDER.map(t => { const d = BT[t]; const si = ui.sel === t ? Math.min(ui.si, d.sizes.length - 1) : 0; const [w, h] = d.sizes[si]; const cost = d.cost[si]; const okc = R.canAfford(p, cost);
    return `<div class="bitem ${ui.sel === t && ui.tool === 'place' ? 'on' : ''}"><button class="bsel" data-act="sel" data-t="${t}"><b>${d.name}</b><span class="${okc ? '' : 'warn'}">${R.costText(cost)}</span><small>${w}×${h} · ${d.time[si]} turn${d.time[si] > 1 ? 's' : ''} · ${d.info}</small></button>${d.sizes.length > 1 ? `<div class="sizes">${d.sizes.map((s, i) => `<button class="sm ${ui.sel === t && si === i ? 'on' : ''}" data-act="size" data-t="${t}" data-s="${i}">${R.SIZE_NAMES[i]}</button>`).join('')}</div>` : ''}</div>`; }).join('')}</div>
  <p>R rotates. Click one of your buildings (with no tool selected) to manage it.</p>`;
}
function baseTab(p) {
  const b = p.b.find(x => x.id === ui.selB);
  const sup = R.supply(p);
  if (b) {
    const conn = b.type === 'hq' ? 'Headquarters' : sup.rail[b.id] !== undefined ? 'Supplied by rail' : sup.road[b.id] !== undefined ? `Supplied by road (${sup.road[b.id]} tiles from HQ)` : '<span class="warn">Cut off: no route to the HQ</span>';
    let html = `<h4 style="border:0;margin-top:4px;padding-top:0">${esc(bName(b))}${b.lvl > 1 ? ` · level ${b.lvl}` : ''}</h4><p>${conn}</p>`;
    if (b.type === 'hq') {
      const h = b.hq; const fed = p.report && p.report.hqFed;
      html += `<div class="kv"><span>Sandbags</span><b>${h.sand}/${R.HQ_MAX.sand}</b><span>Concrete</span><b>${h.conc}/${R.HQ_MAX.conc}</b><span>Core</span><b>${h.core}/${R.HQ_MAX.core}</b><span>Throughput</span><b>${Math.round((.4 + .6 * R.health(b)) * 100)}%</b></div>
      <p>${fed ? 'A working factory keeps the HQ supplied: it restores 2 sandbags and 1 concrete each turn.' : '<span class="warn">No factory can reach the HQ, so it is not repairing itself.</span>'} HE shells only strip sandbags; the enemy needs siege howitzers to break concrete.</p>
      ${['sand', 'conc', 'core'].map(L => { const f = R.HQ_FORTIFY[L]; const n = { sand: 'sandbags', conc: 'concrete', core: 'the core' }[L]; return `<div class="row" style="margin-top:4px"><button data-act="fortify" data-l="${L}" ${h[L] < R.HQ_MAX[L] && R.canAfford(p, f.cost) ? '' : 'disabled'}>Restore ${n} (+${f.amount}) · ${R.costText(f.cost)}</button></div>`; }).join('')}`;
    } else {
      const h = R.health(b);
      html += `<div class="kv"><span>Condition</span><b>${b.build > 0 ? `building, ${b.build} turn${b.build > 1 ? 's' : ''} left` : R.dead(b) ? 'ruined' : Math.round(h * 100) + '%'}</b>${b.seams ? `<span>Seams covered</span><b>${b.seams}</b>` : ''}<span>Fit-out</span><b>${b.fit ? R.FITS[b.fit].name : 'none'}</b></div>`;
      if (R.hurt(b)) html += `<div class="row" style="margin-top:6px"><button data-act="repair" ${R.canAfford(p, R.REPAIR.section) ? '' : 'disabled'}>${R.dead(b) ? 'Rebuild' : 'Repair'} a section · ${R.costText(R.REPAIR.section)}</button></div>`;
      if (!R.dead(b) && b.lvl < R.MAX_LEVEL) html += `<div class="row" style="margin-top:6px"><button data-act="upgrade" ${R.canAfford(p, R.upgradeCost(b)) && b.build <= 0 ? '' : 'disabled'}>Upgrade to level ${b.lvl + 1} · ${R.costText(R.upgradeCost(b))}</button></div><p>${upgradeText(b)}</p>`;
      if (!b.fit && !R.dead(b)) html += `<h4>Fit-out (one per building)</h4>${Object.entries(R.FITS).filter(([k]) => !(k === 'eff' && ['battery', 'siege'].includes(b.type))).map(([k, f]) => `<div class="row" style="margin-top:4px"><button data-act="fit" data-f="${k}" ${R.canAfford(p, f.cost) ? '' : 'disabled'}>${f.name} · ${R.costText(f.cost)}<small style="display:block;color:var(--dim)">${f.info}</small></button></div>`).join('')}`;
      if (b.type === 'factory' && !R.dead(b)) { const st = b.stock || { he: 0, heavy: 0 }; html += `<h4>Store</h4><p>${st.he} HE${st.heavy ? ` and ${st.heavy} heavy` : ''} ready of ${R.stockCap(b)} capacity. A full store stops the lines, and a hit destroys half of it.</p>${R.ready4pick(b) ? `<div class="row"><button class="red" data-act="collect" data-id="${b.id}">Collect ${collectText(st)}</button></div>` : ''}`; }
      if (b.type === 'factory') html += `<h4>Production</h4><div class="seg">${[['he', 'HE shells'], ['heavy', 'Heavy shells'], ['idle', 'Idle']].map(([m, n]) => `<button data-act="fmode" data-m="${m}" class="${b.mode === m ? 'on' : ''}" ${m === 'heavy' && b.lvl < 2 ? 'disabled' : ''}>${n}${m === 'heavy' && b.lvl < 2 ? '<small>level 2</small>' : ''}</button>`).join('')}</div>`;
      if (sup.road[b.id] === undefined && sup.rail[b.id] === undefined && !R.dead(b)) html += `<div class="row" style="margin-top:6px"><button data-act="autoroute">Lay a road to the HQ · ${routeQuote(p, b)}</button></div>`;
      html += `<div class="row" style="margin-top:10px"><button class="sm" data-act="demolish">Demolish (40% back)</button><button class="sm" data-act="desel">Done</button></div>`;
    }
    return html;
  }
  const broken = R.brokenNet(p); const bcost = broken.reduce((s, [c, r, k]) => s + R.netCost(p, c, r, k).iron, 0);
  const rep = p.report;
  const waiting = R.stockOf(p);
  return `${waiting.he || waiting.heavy ? `<div class="row" style="margin-bottom:8px"><button class="red" data-act="collectall">Collect ${collectText(waiting)} from your factories</button></div>` : ''}<h4 style="border:0;margin-top:4px;padding-top:0">Your works</h4>
  <div class="worklist">${p.b.map(b => { const cut = b.type !== 'hq' && !R.connected(sup, b) && !R.dead(b); return `<button class="sm" data-act="pick" data-id="${b.id}">${esc(bName(b))}${b.lvl > 1 ? ' L' + b.lvl : ''} <span class="${cut || R.dead(b) ? 'warn' : ''}">${b.build > 0 ? 'building' : R.dead(b) ? 'ruined' : cut ? 'cut off' : Math.round(R.health(b) * 100) + '%'}</span></button>`; }).join('')}</div>
  ${broken.length ? `<div class="row" style="margin-top:6px"><button data-act="fixall" ${p.res.iron >= bcost ? '' : 'disabled'}>Repair ${broken.length} broken road/rail tile${broken.length > 1 ? 's' : ''} · ${bcost} iron</button></div>` : '<p>All roads and rails intact.</p>'}
  <label class="tog"><input type="checkbox" id="supplyView" ${ui.supplyView ? 'checked' : ''}> Show supply rings (green road, blue rail, red cut off)</label>
  ${rep ? `<h4>Last turn</h4><div class="rep">
    <span>Mined</span><span>${Math.round(rep.raw.coal)} coal, ${Math.round(rep.raw.iron)} iron</span>
    <span>Delivered</span><span>${rep.coal} coal, ${rep.iron} iron <small>(incl. foragers)</small>${rep.stuck >= 1 ? ` <span class="warn">${Math.round(rep.stuck)} stuck at the mines</span>` : ''}</span>
    <span>Trucks</span><span>${rep.trucks}, ${Math.round(rep.truckUse * 100)}% busy</span>
    <span>Power</span><span>${rep.mw} MW from ${rep.burn} coal</span>
    <span>Shells</span><span>+${rep.shells} HE, +${rep.heavy} heavy</span>
    <span>HQ</span><span>${Math.round(rep.hqEff * 100)}% throughput</span></div>` : ''}`;
}
function upgradeText(b) {
  const nx = b.lvl + 1; const m = 1 + .5 * (nx - 1);
  return { battery: `Fires ${nx} shells a turn.`, siege: `Fires ${nx} heavy shells a turn.`, depot: `${4 * nx} trucks.`, station: `Train hauls ${8 * nx} loads.`, airfield: `${nx} recon flights a turn.` }[b.type] || `Output ×${m}.`;
}
function routeQuote(p, b) { const hq = R.hqOf(p); const goal = new Set(R.accessTiles(p, hq).map(([c, r]) => K(c, r))); for (const [k, n] of Object.entries(p.net)) if (n.road === 1) goal.add(k); const path = R.findPath(p, R.accessTiles(p, b), goal, 'road'); return path ? R.costText(R.routeCost(p, path, 'road')) : 'no route'; }
function warTab(p) {
  const g = R.guns(p); const ts = S.ts; const c = R.planCost(ts.plan); const ok = R.planOk(p, ts.plan, g);
  const flights = R.flightsLeft(p, ts.flights);
  const E = S.players[1 - p.i]; const hq = p.intel.hq;
  return `${ts.fired ? '<p>Salvo away. You can still build, repair and fly recon, then end your turn.</p>' : `<p>Plot shots on the enemy sector. Shots outside a recently scouted zone may land a tile off.</p>
  <div class="seg">
    <button data-act="mode" data-m="he" class="${ui.mode === 'he' ? 'on' : ''}">HE shell<small>${g.he} field + ${g.batteries.length} battery · 1 shell each</small></button>
    <button data-act="mode" data-m="heavy" class="${ui.mode === 'heavy' ? 'on' : ''}" ${g.sieges.length ? '' : 'disabled'}>Heavy shell<small>${g.sieges.length} siege gun${g.sieges.length === 1 ? '' : 's'}</small></button>
    <button data-act="mode" data-m="recon" class="${ui.mode === 'recon' ? 'on' : ''}" ${flights && p.res.coal >= 1 ? '' : 'disabled'}>Recon flight<small>${flights} left · 1 coal</small></button>
  </div>
  <div class="plan">${ts.plan.length ? ts.plan.map((s, i) => `<span class="pin">${R.coordName(s.c, s.r)} ${s.kind === 'heavy' ? 'heavy' : 'HE'}<button data-act="unplot" data-i="${i}" aria-label="Remove">✕</button></span>`).join('') : '<p>No targets plotted yet.</p>'}</div>
  ${(() => { const w = R.stockOf(p); return w.he || w.heavy ? `<p class="warn">${collectText(w)} waiting at your factories. <button class="sm" data-act="collectall">Collect</button></p>` : ''; })()}
  <div class="cost">HE <b>${c.he}/${g.he + g.batteries.length}</b> (shells <b>${c.shells}/${p.res.shells}</b>) · heavy <b>${c.hv}/${g.sieges.length}</b> (shells <b>${c.heavy}/${p.res.heavy}</b>)</div>
  ${!ok ? '<p class="warn">Not enough guns or shells for this salvo.</p>' : ''}
  <div class="row"><button class="red big" data-act="fire" ${ts.plan.length && ok && !busy ? '' : 'disabled'}>Fire salvo (Enter)</button></div>`}
  ${ts.fired && flights && p.res.coal >= 1 ? `<div class="row" style="margin-top:6px"><button data-act="mode" data-m="recon" class="${ui.mode === 'recon' ? 'on' : ''}">Recon flight (${flights} left)</button></div>` : ''}
  <h4>Enemy HQ</h4>${hq ? (() => { const s = Object.entries(p.shots).filter(([k, v]) => v.res === 'hq').sort((a, b) => b[1].turn - a[1].turn)[0]; return `<p>Located at ${R.coordName(hq.c + 1, hq.r + 1)}. ${s ? `Last report: ${s[1].layer === 'deflect' ? 'shells bouncing off concrete' : s[1].layer === 'sand' ? 'sandbags hit' : s[1].layer === 'conc' ? 'concrete cracking' : 'core damaged'}.` : ''} Cut its roads and rails to stop it repairing, scout it so shells land true, then bring siege guns.</p>`; })() : '<p>Not found yet. Fly recon: roads lead to buildings, and the biggest blobs may be the HQ.</p>'}`;
}
function renderRight() {
  if (!S || S.phase === 'menu' || S.phase === 'deploy') { $('right').style.display = 'none'; return; }
  $('right').style.display = '';
  const v = me(); const E = S.players[1 - v.i];
  const known = v.intel.hq; const lastHq = Object.values(v.shots).filter(s => s.res === 'hq').sort((a, b) => b.turn - a.turn)[0];
  $('intel').innerHTML = `<div><span>Enemy HQ</span><b>${known ? R.coordName(known.c + 1, known.r + 1) : 'unknown'}</b></div><div><span>Recon sightings</span><b>${v.intel.blobs.length}</b></div><div><span>Roads/rails mapped</span><b>${Object.keys(v.intel.roads).length}</b></div><div><span>Hits / shots</span><b>${v.stats.hits} / ${v.stats.fired}</b></div>`;
  const hq = R.hqOf(v); const sup = R.supply(v);
  $('own').innerHTML = hq ? `<div><span>HQ</span><b>${hq.hq.sand}·${hq.hq.conc}·${hq.hq.core}</b></div><div><span>Works supplied</span><b>${v.b.filter(b => b.type !== 'hq' && R.connected(sup, b) && !R.dead(b)).length} of ${v.b.filter(b => b.type !== 'hq' && !R.dead(b)).length}</b></div><div><span>Broken road/rail</span><b>${R.brokenNet(v).length}</b></div>` : '';
  $('log').innerHTML = S.log.slice(0, 50).map(l => `<div class="${l.cls}"><em>Turn ${l.t}</em>${esc(l.text)}</div>`).join('');
}
const collectText = g => [g.he ? `${g.he} shell${g.he === 1 ? '' : 's'}` : '', g.heavy ? `${g.heavy} heavy` : ''].filter(Boolean).join(' and ');
function collectFx(p, b, g, quiet) {
  log(`Collected ${collectText(g)} from the ${lc(bName(b))}.`, 'eco');
  const at = footCenter(p.i, b.tiles); for (let i = 0; i < 8; i++) spawn('dust', at.clone().setY(1.2), 1.2);
  boom(.15, 520, .25); if (!quiet) { renderUI(); saveStable(); }
}
const pops = new Map(); const popV = new THREE.Vector3();
function updatePops() {
  const p = S && S.phase === 'play' ? curP() : null;
  const show = p && p.human && viewer === p.i && !busy && !$('screen')?.classList.contains('show');
  const seen = new Set();
  if (show) for (const b of p.b) {
    if (!R.ready4pick(b)) continue; seen.add(b.id);
    let el = pops.get(b.id);
    if (!el) { el = document.createElement('button'); el.className = 'pop'; el.dataset.act = 'collect'; el.dataset.id = b.id; $('pops').appendChild(el); pops.set(b.id, el); }
    const txt = `Collect ${collectText(b.stock)}`; if (el.textContent !== txt) el.textContent = txt;
    popV.copy(footCenter(p.i, b.tiles)).setY(3.2).project(camera);
    const vis = popV.z < 1 && Math.abs(popV.x) < 1.05 && Math.abs(popV.y) < 1.05;
    el.style.display = vis ? '' : 'none';
    if (vis) el.style.transform = `translate(${(popV.x + 1) / 2 * innerWidth}px, ${(1 - popV.y) / 2 * innerHeight}px) translate(-50%, -100%)`;
  }
  for (const [id, el] of pops) if (!seen.has(id)) { el.remove(); pops.delete(id); }
}
function renderUI() { renderTop(); renderLeft(); renderRight(); setViewButtons(); $('bottom').style.display = S && S.phase !== 'menu' ? '' : 'none'; drawPlan(); for (const bd of boards) bd.rings.children.forEach(r => r.material.opacity = ui.supplyView ? .85 : 0); }

/* ---------------- screens ---------------- */
function screen(html, cls = 'dim') { const s = $('screen'); s.className = 'show ' + cls; s.innerHTML = html; s.querySelector('button')?.focus({ preventScroll: true }); }
function hideScreen() { $('screen').className = ''; $('screen').innerHTML = ''; }
let menuSize = 20, menuDiff = 1, curtainThen = null;
const RULES = `<div class="rules">
<p><b>Goal.</b> Destroy the enemy headquarters. Nothing else ends the war: a player with only an HQ left can rebuild from foragers' scraps.</p>
<p><b>Build.</b> Place your HQ, then mines on seams, power, factories, depots, stations, batteries, an airfield and siege guns. Bigger sizes cost more and take longer. Upgrade to level 3 and add one fit-out: camouflage, armour or efficiency.</p>
<p><b>Supply.</b> Everything flows to the HQ. Trucks need roads and lose capacity on long routes; trains carry 8 loads per station level along any length of rail. A building with no route produces nothing. Damaged buildings, and a damaged HQ, produce less.</p>
<p><b>Munitions.</b> Each factory line turns 1 coal, 1 iron and 2 MW into 1 shell a turn. Finished shells wait in the factory's store until you collect them (tap the Collect sign above the factory). A full store stops the lines, and a hit on the factory destroys half of what is waiting. Every shot uses a shell, field guns included.</p>
<p><b>Rivers.</b> Roads and rails cross rivers on bridges. A broken bridge or road tile stops traffic until it is repaired or a detour exists.</p>
<p><b>Recon.</b> Airfields fly recon over a zone: roads and rails show exactly, buildings only as rough "?" areas, wider on bigger maps. Shots into a zone scouted in the last two turns land true; others may land a tile off.</p>
<p><b>The HQ.</b> HE shells only strip its sandbags. Concrete and the core need heavy shells from siege howitzers, fed by a level 2 factory set to heavy shells. While a working factory can reach it, the HQ restores 2 sandbags and 1 concrete a turn. So: find it, cut its supply lines, scout it, and siege it.</p>
<p><b>Controls.</b> Left-drag rotates (or draws, with a road or rail tool), right-drag pans, scroll zooms. R rotates buildings. Enter fires. Tab switches sector.</p></div>`;
const duelLink = location.hash === '#duel';
function showMenu() {
  screen(`<div class="card">
  <p class="sub" style="margin:0"><a href="index.html" style="color:var(--brass)">← Main menu</a></p>
  <h1 class="title" style="font-size:clamp(40px,8vw,80px)">Stratarium</h1>
  <p class="sub">${duelLink ? 'Campaign versus: two commanders on one screen. Build' : 'Campaign: build'} an industrial base on a big map, lay roads, rails and bridges, and bring down the enemy's headquarters.</p>
  <h4 style="margin:0 0 6px;color:var(--dim);font-weight:500">Map size</h4>
  <div class="seg">${[20, 30, 40].map(s => `<button data-act="msize" data-s="${s}" class="${menuSize === s ? 'on' : ''}">${s} × ${s}<small>${s === 20 ? '1 river, ~30 rounds' : s === 30 ? '2 rivers, ~40 rounds' : '2 rivers, ~40+ rounds'}</small></button>`).join('')}</div>
  <div class="modes" style="margin-top:12px">
    <div class="mode"${duelLink ? '' : ' style="border-color:var(--brass)"'}><h3>Versus CPU</h3><div class="seg">${['Recruit', 'Veteran', 'Marshal'].map((n, i) => `<button data-act="diff" data-d="${i}" class="${menuDiff === i ? 'on' : ''}">${n}</button>`).join('')}</div><button class="red big" data-act="start" data-mode="cpu">Begin campaign</button></div>
    <div class="mode"${duelLink ? ' style="border-color:var(--brass);order:-1"' : ''}><h3>Versus</h3><p>Two commanders, hot seat on one screen.</p><button class="big" data-act="start" data-mode="pvp">Begin versus</button></div>
  </div>
  ${S && (S.phase === 'play' || S.phase === 'deploy') ? '<div class="row" style="margin-top:12px"><button data-act="resume">Return to the current campaign</button></div>' : ''}
  <details><summary>How the campaign works</summary>${RULES}</details></div>`);
}
function curtain(pi, text, then) { screen(`<div class="card center"><p class="sub">${esc(text)}</p><h2 class="title fac${pi}" style="font-size:clamp(34px,6vw,60px)">${FACTIONS[pi].name}</h2><p class="sub">The other commander should look away now.</p><button class="red big" data-act="curtain">I'm ready</button></div>`, 'solid'); curtainThen = then; }
function showVictory() {
  const W = S.players[S.winner], L = S.players[1 - S.winner]; const acc = p => p.stats.fired ? Math.round(100 * p.stats.hits / p.stats.fired) + '%' : '0%';
  const title = S.mode === 'cpu' ? (S.winner === 0 ? 'Victory' : 'Defeat') : 'Victory';
  screen(`<div class="card center"><h2 class="title" style="font-size:clamp(40px,8vw,76px)">${title}</h2><p class="sub"><b class="fac${W.i}">${FACTIONS[W.i].name}</b> razed the enemy headquarters on turn ${S.turn}.</p>
  <div class="stats"><div><b>${W.stats.hits}/${W.stats.fired}</b><span>${FACTIONS[W.i].short} hits, ${acc(W)}</span></div><div><b>${L.stats.hits}/${L.stats.fired}</b><span>${FACTIONS[L.i].short} hits, ${acc(L)}</span></div></div>
  <div class="row"><button class="red big" data-act="newgame">New campaign</button><button class="big" data-act="viewfield">Survey the field</button></div></div>`);
}

/* ---------------- flow ---------------- */
function newDemo() {
  S = { phase: 'menu', mode: 'demo', diff: 1, size: menuSize, turn: 6, cur: 0, deployer: 0, players: [R.newPlayer(0, false, menuSize), R.newPlayer(1, false, menuSize)], log: [], ts: null, winner: null };
  buildWorld(menuSize);
  for (const p of S.players) { R.aiDeploy(p); p.res.iron += 200; p.res.coal += 60; for (let t = 1; t <= 6; t++) { R.economy(p); R.aiBuild(p, t, false, 1); } for (const b of p.b) b.build = 0; }
  viewer = 'all'; rebuildBoard(0); rebuildBoard(1); applyVisibility(); renderUI(); menuSpin = true;
}
function startGame(mode) {
  S = { phase: 'deploy', mode, diff: menuDiff, size: menuSize, turn: 1, cur: 0, deployer: 0, players: [R.newPlayer(0, true, menuSize), R.newPlayer(1, mode === 'pvp', menuSize)], log: [], ts: null, winner: null };
  if (mode === 'cpu') { R.aiDeploy(S.players[1]); if (S.diff === 2) { S.players[1].res.iron += 30; S.players[1].res.coal += 10; } }
  buildWorld(menuSize); rebuildBoard(0); rebuildBoard(1);
  ui.tab = 'build'; ui.tool = null; ui.selB = null; ui.mode = 'he';
  if (mode === 'pvp') curtain(0, 'Choose your HQ site', () => beginDeploy(0)); else { hideScreen(); beginDeploy(0); }
}
function beginDeploy(pi) { S.phase = 'deploy'; S.deployer = pi; viewer = pi; applyVisibility(); renderUI(); flyTo('own'); saveStable(); }
function placeHQ(pi, c, r) {
  const p = S.players[pi]; const b = R.addBuilding(p, 'hq', 0, c - 1, r - 1, 0, true); if (!b) return false;
  addBuildingVisual(pi, b); refreshSeams(pi); boom(.4, 300, .6); for (let i = 0; i < 20; i++) spawn('dust', footCenter(pi, b.tiles).setY(.3), 2.5);
  ghost.clear();
  if (S.mode === 'pvp' && pi === 0) { viewer = 'none'; applyVisibility(); setTimeout(() => curtain(1, 'Choose your HQ site', () => beginDeploy(1)), 700); return true; }
  S.phase = 'play'; S.cur = 0; S.turn = 1;
  log(`Mobilisation: ${mob()} turns to build before the guns open fire.`, 'info');
  if (S.mode === 'pvp') { viewer = 'none'; applyVisibility(); setTimeout(() => curtain(0, 'Turn 1', () => startTurn()), 700); } else setTimeout(() => startTurn(), 600);
  return true;
}
async function startTurn() {
  const p = curP(); ghost.clear(); ui.tool = null; ui.mode = 'he'; ui.selB = null;
  if (!p.human) return aiTurn();
  viewer = p.i; applyVisibility();
  if (S.mode === 'pvp' && p.incoming.length) {
    busy = true; renderUI(); await flyTo('own', 1.1);
    banner('Enemy barrage', `${p.incoming.length} ${p.incoming.length === 1 ? 'shell' : 'shells'} fell on our sector`, true);
    await replayIncoming(p); await sleep(400);
  }
  p.incoming = [];
  const rep = R.economy(p);
  for (const b of rep.built) { log(`${bName(b)} is complete.`, 'eco'); refreshBuilding(p.i, b); }
  for (const b of p.b) refreshBuilding(p.i, b);
  log(`Supply: ${rep.coal} coal and ${rep.iron} iron delivered, ${rep.mw} MW, factories made ${rep.shells} shells${rep.heavy ? ` and ${rep.heavy} heavy` : ''}${rep.shells || rep.heavy ? ' (collect them from the factory)' : ''}.`, 'eco');
  if (rep.lines.some(l => l.full)) log('A factory store is full and its lines have stopped. Collect the shells.', 'bad');
  if (rep.stuck >= 3) log(`${Math.round(rep.stuck)} loads are stuck at the mines: more trucks, shorter roads or a railway would help.`, 'bad');
  S.ts = { plan: [], fired: false, flights: 0 };
  busy = false; ui.tab = warOn() ? 'war' : 'build';
  if (S.turn === mob() + 1) banner('The guns open fire', 'Mobilisation is over', true, 2200);
  resumeTurn();
}
function resumeTurn() { const p = curP(); viewer = p.i; busy = false; applyVisibility(); refreshLogistics(p.i); refreshIntel(1 - p.i); flyTo(ui.tab === 'war' && !S.ts.fired ? 'enemy' : 'own'); renderUI(); saveStable(); }
async function replayIncoming(p) {
  const A = S.players[1 - p.i]; const hqA = R.hqOf(A);
  await Promise.all(p.incoming.map((s, i) => sleep(i * 240).then(() => { const to = tileWorld(p.i, s.c, s.r); const from = (hqA ? footCenter(A.i, hqA.tiles) : tileWorld(A.i, half(), SZ)).setY(3); return launch(from, to, { dur: 2, height: 18 + SZ * .4, onImpact: () => explode(to, s.kind === 'heavy' ? 1.4 : 1, s.res !== 'miss') }); })));
  reportIncoming(p, p.incoming);
}
function reportIncoming(p, list) {
  for (const s of list) {
    if (s.res === 'hit') log(`Enemy ${s.kind === 'heavy' ? 'heavy shell' : 'shell'} hit our ${lc(BT[s.type].name)} at ${R.coordName(s.c, s.r)}${s.destroyed ? ', and it is ruined' : ''}${s.lostStock ? `, destroying ${collectText(s.lostStock)} waiting in its store` : ''}.`, s.destroyed ? 'bad' : 'hit');
    if (s.res === 'hq') log(s.layer === 'deflect' ? `A shell bounced off our HQ's concrete.` : `Our HQ was hit (${s.layer === 'sand' ? 'sandbags' : s.layer === 'conc' ? 'concrete cracked' : 'core damaged'}).`, 'bad');
    if (s.res === 'net') log(`Enemy fire cut our ${s.bridge ? 'bridge' : s.net && s.net.rail !== undefined ? 'railway' : 'road'} at ${R.coordName(s.c, s.r)}.`, 'hit');
    if (s.splash) log(`The blast also cut ${s.splash.length} nearby road or rail tile${s.splash.length > 1 ? 's' : ''}.`, 'hit');
  }
  renderUI();
}
function gunOrigins(A) {
  const hq = R.hqOf(A); const list = { field: hq ? footCenter(A.i, hq.tiles).add(new THREE.Vector3(0, 1.5, -sideOf(A.i) * 2.6)) : tileWorld(A.i, half(), 0, 2), bat: [], siege: [] };
  for (const b of A.b) if (R.ready(b)) { if (b.type === 'battery') list.bat.push({ pos: footCenter(A.i, b.tiles).setY(1), b }); if (b.type === 'siege') list.siege.push({ pos: footCenter(A.i, b.tiles).setY(1.6), b }); }
  return list;
}
async function runSalvo(A, plan) {
  const D = S.players[1 - A.i]; const o = gunOrigins(A); const c = R.planCost(plan); A.res.shells -= c.shells; A.res.heavy -= c.heavy;
  const visible = boards[A.i].structures.visible; const results = [];
  let he = 0, hv = 0, bi = 0;
  const proms = plan.map((s, i) => {
    let from; let gunB = null;
    if (s.kind === 'heavy') { const g = o.siege[hv++ % Math.max(1, o.siege.length)]; from = g?.pos || o.field; gunB = g?.b; }
    else if (he++ < R.FIELD_SHOTS) from = o.field; else { const g = o.bat[bi++ % Math.max(1, o.bat.length)]; from = g?.pos || o.field; gunB = g?.b; }
    if (!visible) from = o.field.clone().setY(3);
    const res = R.shell(A, D, s.c, s.r, s.kind, S.turn); results.push(res);
    return sleep(i * (s.kind === 'heavy' ? 520 : 320)).then(() => {
      if (visible) { muzzle(from.clone().setY(from.y + .5), new THREE.Vector3(0, .5, -sideOf(A.i))); if (gunB) { const v = boards[A.i].vis.get(gunB.id); const gun = v?.g.userData.gun; if (gun) gun.userData.recoil = 1; } }
      boom(.3, 1200, .6);
      const to = tileWorld(D.i, res.c, res.r);
      return launch(from, to, { dur: 1.7 + rnd(.3) + SZ * .01, height: 16 + SZ * .35, onImpact: () => {
        explode(to, s.kind === 'heavy' ? 1.5 : 1, res.res !== 'miss');
        addCrater(D.i, res.c, res.r, s.kind === 'heavy' ? 1.3 : 1);
        if (res.bid) { const b = D.b.find(x => x.id === res.bid); if (b) refreshBuilding(D.i, b); }
        if (res.res === 'hq') { const b = R.hqOf(D); refreshBuilding(D.i, b); }
        setMark(D.i, res.c, res.r); refreshFires(D.i);
      } });
    });
  });
  await Promise.all(proms);
  refreshNet(D.i); refreshLogistics(D.i);
  return results;
}
function reportOutgoing(A, results) {
  const hits = results.filter(r => r.res === 'hit'), kills = hits.filter(r => r.destroyed), nets = results.filter(r => r.res === 'net'), hqs = results.filter(r => r.res === 'hq');
  for (const r of hits) log(`${R.coordName(r.c, r.r)}: ${r.destroyed ? `enemy ${lc(BT[r.type].name)} ruined!` : r.armoured ? `armoured ${lc(BT[r.type].name)} hit but holding.` : `hit on an enemy ${lc(BT[r.type].name)}.`}`, r.destroyed ? 'kill' : 'hit');
  for (const r of nets) log(`${R.coordName(r.c, r.r)}: enemy ${r.bridge ? 'bridge' : r.net && r.net.rail !== undefined ? 'railway' : 'road'} cut.`, 'hit');
  for (const r of hqs) log(`${R.coordName(r.c, r.r)}: ${r.layer === 'deflect' ? 'shell bounced off the enemy HQ. We need heavy shells.' : `enemy HQ hit (${r.layer === 'sand' ? 'sandbags' : r.layer === 'conc' ? 'concrete cracked' : 'core damaged'}).`}`, 'kill');
  const sc = results.filter(r => r.scattered).length; if (sc) log(`${sc} shell${sc > 1 ? 's' : ''} drifted off target. Scout the area first for accurate fire.`, '');
  const miss = results.filter(r => r.res === 'miss').length; if (miss) log(`${miss} shell${miss > 1 ? 's' : ''} fell in empty ground.`, '');
  if (hqs.some(r => r.destroyed)) return;
  if (hqs.length) banner(hqs.some(r => r.layer === 'deflect') && !hqs.some(r => r.layer !== 'deflect') ? 'Bounced off the HQ' : 'Enemy HQ hit', hqs.some(r => r.layer === 'deflect') ? 'Only heavy shells crack concrete' : 'Keep up the pressure', false);
  else if (kills.length) banner(`${BT[kills[0].type].name} ruined`, kills.length > 1 ? `and ${kills.length - 1} more` : 'The enemy line burns');
  else if (hits.length || nets.length) banner(`${hits.length + nets.length} hit${hits.length + nets.length > 1 ? 's' : ''}`, nets.length ? 'Supply lines cut' : BT[hits[0].type].name, false, 1500);
  else banner('No hits', 'Scout before you shoot', false, 1300);
}
async function fireSalvo() {
  if (busy || !S.ts || S.ts.fired) return; const A = curP(); const plan = S.ts.plan.slice(); if (!plan.length || !R.planOk(A, plan)) return;
  busy = true; S.ts.plan = []; renderUI(); if (curView !== 'enemy') await flyTo('enemy', .8);
  const results = await runSalvo(A, plan); S.ts.fired = true; reportOutgoing(A, results); refreshIntel(1 - A.i);
  await sleep(600); busy = false;
  if (R.dead(R.hqOf(S.players[1 - A.i]))) return victory(A.i);
  renderUI(); saveStable();
}
async function flyRecon(c, r) {
  const A = curP(); const D = S.players[1 - A.i]; if (busy || R.flightsLeft(A, S.ts.flights) <= 0 || A.res.coal < 1) return;
  busy = true; S.ts.flights++; renderUI();
  const res = R.recon(A, D, c, r, S.turn);
  if (curView !== 'enemy') await flyTo('enemy', .8);
  await animatePlane(A, tileWorld(D.i, c, r, 8));
  refreshNet(D.i); refreshIntel(D.i);
  log(`Recon over ${R.coordName(c, r)}: ${res.blobs.length ? `${res.blobs.length} possible building${res.blobs.length > 1 ? 's' : ''}` : 'no buildings seen'}, ${res.roads} road or rail tile${res.roads === 1 ? '' : 's'} mapped. The area is scouted for ${R.SPOT_TURNS} turns.`, 'info');
  banner('Recon report', res.blobs.length ? `${res.blobs.length} possible building${res.blobs.length > 1 ? 's' : ''} spotted` : 'Nothing seen from the air', false, 1500);
  ui.mode = 'he'; busy = false; renderUI(); saveStable();
}
function animatePlane(A, target) {
  const af = A.b.find(b => b.type === 'airfield' && R.ready(b)); const from = (af ? footCenter(A.i, af.tiles) : footCenter(A.i, R.hqOf(A).tiles)).setY(1);
  const pl = buildPlane(A.i); pl.scale.setScalar(2.2); scene.add(pl); const st = performance.now(); const dur = 3600;
  const v = af && boards[A.i].vis.get(af.id); if (v) v.g.userData.plane.visible = false;
  return new Promise(res => {
    const tick = () => {
      const t = Math.min(1, (performance.now() - st) / dur); let p;
      if (t < .4) p = from.clone().lerp(target, t / .4).setY(1 + Math.sin(t / .4 * Math.PI / 2) * 8);
      else if (t < .6) { const a = (t - .4) / .2 * Math.PI * 2; p = target.clone().add(new THREE.Vector3(Math.cos(a) * 5, 0, Math.sin(a) * 5)); }
      else p = target.clone().lerp(from, (t - .6) / .4).setY(9 - (t - .6) / .4 * 8);
      const prev = pl.position.clone(); pl.position.copy(p); if (prev.distanceTo(p) > .001) pl.lookAt(p.clone().add(p.clone().sub(prev))); pl.rotateY(Math.PI);
      pl.userData.prop.rotation.z += .8;
      if (t >= .4 && t < .6 && Math.random() < .3) spawn('flare', target.clone().setY(7), .4);
      if (t < 1) requestAnimationFrame(tick); else { scene.remove(pl); if (v) v.g.userData.plane.visible = true; res(); }
    };
    tick(); boom(.15, 300, 2);
  });
}
function endTurn() {
  if (busy || S.phase !== 'play') return;
  const next = 1 - S.cur; S.cur = next; if (next === 0) S.turn++;
  S.ts = null; planGroup.clear(); cursor.visible = false; ghost.clear(); ui.tool = null;
  if (S.mode === 'pvp') { viewer = 'none'; applyVisibility(); renderUI(); saveStable(); curtain(next, `Turn ${S.turn}`, () => startTurn()); }
  else startTurn();
}
async function aiTurn() {
  busy = true; const A = curP(); const D = S.players[1 - A.i];
  viewer = D.i; applyVisibility(); renderUI();
  A.incoming = []; R.economy(A);
  const acts = R.aiBuild(A, S.turn, warOn(), S.diff);
  rebuildBoard(A.i); // its buildings are hidden from us, but keep visuals in step
  if (acts.some(a => a.kind === 'fixnet')) log('Enemy engineers are repairing their roads.', 'info');
  if (warOn()) {
    await flyTo('own', 1);
    const flights = R.aiRecon(A, D, S.turn, 0, S.diff);
    for (const f of flights) await animatePlaneEnemy(A, tileWorld(D.i, f.c, f.r, 8));
    if (flights.length) log(`Enemy recon plane${flights.length > 1 ? 's' : ''} seen over our sector.`, 'info');
    const plan = R.aiTargets(A, D, S.turn, S.diff);
    banner('Incoming!', `${FACTIONS[A.i].name} opens fire`, true, 1300); await sleep(500);
    const results = await runSalvo(A, plan);
    D.incoming = []; reportIncoming(D, results);
    for (const b of D.b) refreshBuilding(D.i, b);
    await sleep(1000);
  } else { await sleep(400); log(`${FACTIONS[A.i].name} is still mobilising.`, 'info'); }
  busy = false;
  if (R.dead(R.hqOf(D))) return victory(A.i);
  S.cur = D.i; S.turn++; startTurn();
}
function animatePlaneEnemy(A, target) { const hq = R.hqOf(A); const from = footCenter(A.i, hq.tiles).setY(10); const pl = buildPlane(A.i); pl.scale.setScalar(2.2); scene.add(pl); const st = performance.now(); return new Promise(res => { const tick = () => { const t = Math.min(1, (performance.now() - st) / 2600); const p = t < .5 ? from.clone().lerp(target, t * 2) : target.clone().lerp(from, (t - .5) * 2); p.y = 9; const prev = pl.position.clone(); pl.position.copy(p); if (prev.distanceTo(p) > .001) pl.lookAt(p.clone().add(p.clone().sub(prev))); pl.rotateY(Math.PI); pl.userData.prop.rotation.z += .8; if (t < 1) requestAnimationFrame(tick); else { scene.remove(pl); res(); } }; tick(); }); }
function victory(wi) { S.phase = 'over'; S.winner = wi; viewer = 'all'; log(`${FACTIONS[wi].name} wins the campaign.`, 'kill'); rebuildBoard(0); rebuildBoard(1); applyVisibility(); renderUI(); flyTo('over', 2); setTimeout(showVictory, 1600); }

/* ---------------- actions ---------------- */
function placeBuilding(pi, c, r) {
  const p = S.players[pi]; const type = ui.sel, si = Math.min(ui.si, BT[type].sizes.length - 1);
  const chk = R.placeCheck(p, type, si, c, r, ui.rot); if (!chk.ok) { banner(chk.why, '', true, 1100); return; }
  if (!R.canAfford(p, BT[type].cost[si])) { banner('Not enough resources', R.costText(BT[type].cost[si]), true, 1200); return; }
  const b = R.addBuilding(p, type, si, c, r, ui.rot); if (!b) return;
  let routed = '';
  if (ui.autoRoad) { const path = R.autoRoute(p, b, 'road'); routed = path ? '' : ' No road could be laid automatically: draw one.'; }
  addBuildingVisual(pi, b); click(); boom(.25, 300, .4);
  const pos = footCenter(pi, b.tiles); for (let i = 0; i < 10; i++) spawn('dust', pos.clone().setY(.2), 2);
  log(`Construction started: ${lc(bName(b))}, ready in ${b.build} turn${b.build > 1 ? 's' : ''}.${routed}`, 'eco');
  refreshNet(pi); refreshLogistics(pi); refreshSeams(pi); renderUI(); saveStable();
}
let stroke = null;
function paint(pi, c, r) {
  const p = S.players[pi];
  if (ui.tool === 'erase') { let any = false; for (const k of ['road', 'rail']) any = R.unlay(p, c, r, k) || any; return any; }
  if (!R.canLay(p, c, r, ui.tool)) return false;
  const cost = R.netCost(p, c, r, ui.tool); if (!R.canAfford(p, cost)) { if (!stroke.warned) { banner('Out of iron', '', true, 900); stroke.warned = true; } return false; }
  return R.lay(p, c, r, ui.tool);
}
function strokeTo(t) {
  if (!stroke || t.pi !== stroke.pi) return;
  let [c, r] = stroke.last; let changed = false;
  while (c !== t.c || r !== t.r) { if (c !== t.c) c += Math.sign(t.c - c); else r += Math.sign(t.r - r); changed = paint(t.pi, c, r) || changed; }
  stroke.last = [t.c, t.r];
  if (changed) { refreshNet(t.pi); stroke.dirty = true; renderTop(); }
}
function setTool(t) {
  ui.tool = t; ghost.clear();
  const draw = t === 'road' || t === 'rail' || t === 'erase';
  controls.mouseButtons.LEFT = draw ? null : THREE.MOUSE.ROTATE;
  controls.touches.ONE = draw ? null : THREE.TOUCH.ROTATE;
}

/* ---------------- input ---------------- */
const ray = new THREE.Raycaster(); const ndc = new THREE.Vector2(); const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0); const hitP = new THREE.Vector3();
function pick(ev) { const r = canvas.getBoundingClientRect(); ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera); if (!ray.ray.intersectPlane(plane, hitP)) return null; return worldTile(hitP.x, hitP.z); }
let down = null;
canvas.addEventListener('pointerdown', e => {
  audio(); down = { x: e.clientX, y: e.clientY, b: e.button };
  if (e.button === 0 && myTurn() && (ui.tool === 'road' || ui.tool === 'rail' || ui.tool === 'erase')) { const t = pick(e); if (t && t.pi === S.cur) { stroke = { pi: t.pi, last: [t.c, t.r], dirty: false }; if (paint(t.pi, t.c, t.r)) { refreshNet(t.pi); stroke.dirty = true; renderTop(); } canvas.setPointerCapture(e.pointerId); } }
});
canvas.addEventListener('pointermove', e => { const t = pick(e); ui.hover = t; if (stroke && t) strokeTo(t); updateHover(e); });
canvas.addEventListener('pointerup', e => {
  if (stroke) { if (stroke.dirty) { refreshLogistics(stroke.pi); renderUI(); saveStable(); click(); } stroke = null; down = null; return; }
  if (!down) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y); const btn = down.b; down = null;
  if (moved > 7 || btn !== 0) return; const t = pick(e); if (t) tileClick(t);
});
canvas.addEventListener('pointerleave', () => { $('tip').style.display = 'none'; cursor.visible = false; if (!stroke) ghost.clear(); });
function updateHover(e) {
  const t = ui.hover; const tip = $('tip'); cursor.visible = false; tip.style.display = 'none';
  if (!S || !t || busy) { if (!stroke) ghost.clear(); return; }
  const p = S.players[t.pi]; let text = R.coordName(t.c, t.r);
  if (S.phase === 'deploy' && t.pi === S.deployer) { const chk = R.placeCheck(p, 'hq', 0, t.c - 1, t.r - 1, 0); drawGhostTiles(t.pi, R.footprint('hq', 0, t.c - 1, t.r - 1, 0).tiles, chk.ok); if (!chk.ok) text += ' · ' + chk.why; }
  else if (S.phase === 'play' && myTurn() && t.pi === S.cur) {
    if (ui.tool === 'place') { const si = Math.min(ui.si, BT[ui.sel].sizes.length - 1); const chk = R.placeCheck(p, ui.sel, si, t.c, t.r, ui.rot); drawGhostTiles(t.pi, R.footprint(ui.sel, si, t.c, t.r, ui.rot).tiles, chk.ok && R.canAfford(p, BT[ui.sel].cost[si])); text += chk.ok ? ` · ${BT[ui.sel].name}` : ' · ' + chk.why; }
    else if (ui.tool === 'road' || ui.tool === 'rail') { if (!stroke) drawGhostTiles(t.pi, [[t.c, t.r]], R.canLay(p, t.c, t.r, ui.tool)); text += ` · ${R.costText(R.netCost(p, t.c, t.r, ui.tool))}${R.isWater(p, t.c, t.r) ? ' (bridge)' : ''}`; }
    else { ghost.clear(); }
    const b = R.occMap(p)[K(t.c, t.r)]; if (b) text += ` · ${bName(b)}${b.build > 0 ? ' (building)' : R.dead(b) ? ' (ruined)' : ''}`; else { const s = p.map.seams[K(t.c, t.r)]; if (s) text += ` · ${s} seam`; if (R.isWater(p, t.c, t.r)) text += ' · river'; const n = p.net[K(t.c, t.r)]; if (n) text += ` · ${['road', 'rail'].filter(k => n[k] !== undefined).map(k => k + (n[k] === 0 ? ' (cut)' : '')).join(' + ')}`; }
  } else if (S.phase === 'play' && myTurn() && t.pi !== S.cur) {
    ghost.clear(); const A = curP(); const s = A.shots[K(t.c, t.r)];
    if (!S.ts.fired || ui.mode === 'recon') { cursor.visible = true; cursor.position.copy(tileWorld(t.pi, t.c, t.r)); const zr = ui.mode === 'recon' ? (2 * MAPS[S.size].zone + 1) / 2.1 * 2 : 1; cursor.scale.set(zr, 1, zr); cursor.userData.ring.material.color.set(ui.mode === 'recon' ? 0xffd36b : ui.mode === 'heavy' ? 0xff8a2a : 0xff4a2a); }
    if (R.spotted(A, t.c, t.r, S.turn)) text += ' · scouted'; if (s) text += ` · last shot: ${s.res === 'miss' ? 'empty' : s.res === 'net' ? 'road/rail cut' : s.res === 'hq' ? 'HQ' : (s.destroyed ? 'ruined ' : 'hit ') + lc(BT[s.type].name)}`;
    const n = A.intel.roads[K(t.c, t.r)]; if (n) text += ` · ${['road', 'rail'].filter(k => n[k] !== undefined).join(' + ')} seen`;
  } else { ghost.clear(); const own = viewer === t.pi || viewer === 'all' || S.phase === 'over'; const b = own ? R.occMap(p)[K(t.c, t.r)] : null; if (b) text += ' · ' + bName(b); }
  tip.textContent = text; tip.style.display = 'block'; tip.style.left = (e.clientX + 16) + 'px'; tip.style.top = (e.clientY + 12) + 'px';
}
function tileClick(t) {
  if (!S || busy) return;
  if (S.phase === 'deploy') { if (t.pi === S.deployer) { const ok = placeHQ(t.pi, t.c, t.r); if (!ok) banner(R.placeCheck(S.players[t.pi], 'hq', 0, t.c - 1, t.r - 1, 0).why, '', true, 1100); } return; }
  if (!myTurn()) return;
  const p = curP();
  if (t.pi === S.cur) {
    if (ui.tool === 'place') return placeBuilding(t.pi, t.c, t.r);
    if (ui.tool) return;
    const b = R.occMap(p)[K(t.c, t.r)]; if (b) { ui.selB = b.id; ui.tab = 'base'; click(); renderUI(); }
    return;
  }
  if (!warOn()) { banner('Still mobilising', `The guns open fire on turn ${mob() + 1}`, false, 1200); return; }
  if (ui.mode === 'recon') return flyRecon(t.c, t.r);
  if (S.ts.fired) { banner('Guns are reloading', 'End your turn', false, 1000); return; }
  const ts = S.ts; const i = ts.plan.findIndex(s => s.c === t.c && s.r === t.r && s.kind === ui.mode);
  if (i >= 0) { ts.plan.splice(i, 1); click(); renderUI(); return; }
  const next = [...ts.plan, { c: t.c, r: t.r, kind: ui.mode }];
  if (!R.planOk(p, next)) { banner(ui.mode === 'heavy' ? 'No heavy guns or shells left' : 'All guns assigned', 'Fire, or remove a target', true, 1200); return; }
  ts.plan = next; click(); renderUI();
}
document.addEventListener('change', e => { if (e.target.id === 'autoRoad') ui.autoRoad = e.target.checked; if (e.target.id === 'supplyView') { ui.supplyView = e.target.checked; renderUI(); } });
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return; audio();
  const act = el.dataset.act; const p = S && S.players[S.cur];
  const sel = () => p && p.b.find(x => x.id === ui.selB);
  const after = (pi) => { refreshLogistics(pi); renderUI(); saveStable(); click(); };
  switch (act) {
    case 'tab': ui.tab = el.dataset.t; setTool(null); if (ui.tab === 'war') flyTo('enemy', .9); else if (curView === 'enemy') flyTo('own', .9); renderUI(); break;
    case 'tool': setTool(ui.tool === el.dataset.t ? null : el.dataset.t); renderLeft(); break;
    case 'sel': if (ui.sel !== el.dataset.t) ui.si = 0; ui.sel = el.dataset.t; setTool('place'); renderLeft(); break;
    case 'size': ui.sel = el.dataset.t; ui.si = +el.dataset.s; setTool('place'); renderLeft(); break;
    case 'pick': { ui.selB = +el.dataset.id; const b = sel(); if (b) focusOn(p.i, footCenter(p.i, b.tiles)); renderUI(); break; }
    case 'desel': ui.selB = null; renderUI(); break;
    case 'upgrade': { const b = sel(); if (b && R.canAfford(p, R.upgradeCost(b))) { R.pay(p, R.upgradeCost(b)); b.lvl++; refreshBuilding(p.i, b); log(`${bName(b)} upgraded to level ${b.lvl}.`, 'eco'); after(p.i); } break; }
    case 'fit': { const b = sel(); const f = R.FITS[el.dataset.f]; if (b && !b.fit && R.canAfford(p, f.cost)) { R.pay(p, f.cost); b.fit = el.dataset.f; if (b.fit === 'armour') b.hp = b.hp.map(v => v > 0 ? v + 1 : v); refreshBuilding(p.i, b); log(`${bName(b)} fitted with ${lc(f.name)}.`, 'eco'); after(p.i); } break; }
    case 'collect': { const b = p.b.find(x => x.id === +el.dataset.id); const g = b && R.collect(p, b); if (g) collectFx(p, b, g); break; }
    case 'collectall': { const list = p.b.filter(R.ready4pick); for (const b of list) { const g = R.collect(p, b); if (g) collectFx(p, b, g, true); } if (list.length) { renderUI(); saveStable(); } break; }
    case 'fmode': { const b = sel(); if (b) { b.mode = el.dataset.m; after(p.i); } break; }
    case 'repair': { const b = sel(); if (b && R.repairSection(p, b)) { refreshBuilding(p.i, b); refreshFires(p.i); log(`Repair crews restored a section of our ${lc(bName(b))}.`, 'eco'); after(p.i); } break; }
    case 'demolish': { const b = sel(); if (b && R.demolish(p, b)) { const v = boards[p.i].vis.get(b.id); if (v) { boards[p.i].structures.remove(v.root, v.rubble, v.lvl); v.em.forEach(x => x.dead = true); boards[p.i].vis.delete(b.id); } ui.selB = null; refreshFires(p.i); refreshSeams(p.i); log(`${bName(b)} demolished.`, 'eco'); after(p.i); } break; }
    case 'autoroute': { const b = sel(); if (b && R.autoRoute(p, b, 'road')) { refreshNet(p.i); log(`A road now links our ${lc(bName(b))} to the HQ.`, 'eco'); after(p.i); } else banner('No route found', 'Draw one or clear the way', true, 1200); break; }
    case 'fixall': { let n = 0; for (const [c, r, k] of R.brokenNet(p)) if (R.repairNet(p, c, r, k)) n++; if (n) { refreshNet(p.i); log(`Engineers repaired ${n} road/rail tile${n > 1 ? 's' : ''}.`, 'eco'); after(p.i); } break; }
    case 'fortify': { if (R.fortify(p, el.dataset.l)) { refreshBuilding(p.i, R.hqOf(p)); refreshFires(p.i); log('Work crews reinforced the HQ.', 'eco'); after(p.i); } break; }
    case 'mode': ui.mode = el.dataset.m; renderLeft(); if (curView !== 'enemy') flyTo('enemy', .8); break;
    case 'unplot': S.ts.plan.splice(+el.dataset.i, 1); renderUI(); break;
    case 'fire': fireSalvo(); break;
    case 'end': endTurn(); break;
    case 'msize': menuSize = +el.dataset.s; el.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === el)); if (S?.phase === 'menu') newDemo(); break;
    case 'diff': menuDiff = +el.dataset.d; el.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === el)); break;
    case 'start': startGame(el.dataset.mode); break;
    case 'resume': hideScreen(); break;
    case 'curtain': { hideScreen(); const f = curtainThen; curtainThen = null; f && f(); break; }
    case 'newgame': hideScreen(); newDemo(); showMenu(); break;
    case 'viewfield': hideScreen(); break;
  }
});
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => { if (!camAnim) flyTo(b.dataset.view, 1); });
$('btnMenu').addEventListener('click', () => { if (!busy) showMenu(); });
$('btnSnd').addEventListener('click', () => { audio(); muted = !muted; $('btnSnd').textContent = muted ? 'Sound off' : 'Sound on'; });
$('btnLog').addEventListener('click', () => $('right').classList.toggle('open'));
$('left').addEventListener('click', e => { if (e.target.tagName === 'H3' && innerWidth <= 620) $('left').classList.toggle('min'); });
function coordGo() {
  const v = R.parseCoord($('coord').value, SZ); if (!v) { banner('Use a letter and a number', 'For example C7', true, 1100); return; }
  if (myTurn() && warOn()) { tileClick({ pi: 1 - S.cur, c: v[0], r: v[1] }); $('coord').value = ''; }
}
$('coordGo').addEventListener('click', coordGo);
$('coord').addEventListener('keydown', e => { if (e.key === 'Enter') { e.stopPropagation(); coordGo(); } });
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || !S) return; const open = $('screen').classList.contains('show');
  if ((e.key === 'r' || e.key === 'R') && ui.tool === 'place') { ui.rot ^= 1; updateHover({ clientX: +($('tip').style.left.replace('px', '') || 0) - 16, clientY: +($('tip').style.top.replace('px', '') || 0) - 12 }); }
  if (e.key === 'Enter' && S.phase === 'play' && !open) fireSalvo();
  if (e.key === 'Tab' && S.phase !== 'menu' && !open) { e.preventDefault(); flyTo(curView === 'enemy' ? 'own' : 'enemy', .9); }
  if (e.key === 'Escape') { setTool(null); ui.mode = 'he'; ghost.clear(); renderLeft(); }
});

/* ---------------- loop ---------------- */
const clock = new THREE.Clock(); let elapsed = 0; const tmpV = new THREE.Vector3();
function along(pts, t) { const n = pts.length - 1; const i = Math.max(0, Math.min(n - 1, Math.floor(t))); const f = Math.min(1, Math.max(0, t - i)); return [pts[i].clone().lerp(pts[i + 1], f), pts[i], pts[i + 1]]; }
function frame() {
  const dt = Math.min(.05, clock.getDelta()); elapsed += dt;
  if (camAnim) { camAnim.t += dt; const t = Math.min(1, camAnim.t / camAnim.dur); const e = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; camera.position.lerpVectors(camAnim.p0, camAnim.p1, e); controls.target.lerpVectors(camAnim.t0, camAnim.t1, e); if (t >= 1) { const r = camAnim.res; camAnim = null; r(); } }
  else if (menuSpin) { const a = elapsed * .04; const r = depth() * 2; camera.position.set(Math.sin(a) * r, depth() * 1.3, Math.cos(a) * r); controls.target.set(0, 0, 0); }
  controls.enabled = !camAnim && !menuSpin; controls.update();
  if (shake > 0) { camera.position.add(tmpV.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(shake * .35)); shake = Math.max(0, shake - dt * 2.2); }
  for (const l of flashLights) if (l.userData.decay) { l.intensity = Math.max(0, l.intensity - l.userData.decay * dt * 4); if (l.intensity <= 0) l.userData.decay = 0; }
  updateEmitters(dt); updateParticles(dt);
  for (const bd of boards) {
    for (const t of bd.trucks) { const n = t.pts.length - 1; t.t += t.dir * dt * t.speed / T; if (t.t >= n) { t.t = n; t.dir = -1; } if (t.t <= 0) { t.t = 0; t.dir = 1; } const [p, a, b] = along(t.pts, t.t); t.m.position.copy(p).setY(.05); const fw = t.dir > 0 ? b : a; t.m.rotation.y = Math.atan2(fw.x - p.x, fw.z - p.z) + Math.PI; if (bd.structures.visible && Math.random() < dt * 2) spawn('dust', p.clone().setY(.2), .7); }
    for (const t of bd.trains) { const n = t.pts.length - 1; t.t += t.dir * dt * t.speed / T; if (t.t >= n) { t.t = n; t.dir = -1; } if (t.t <= 0) { t.t = 0; t.dir = 1; } const [p, a, b] = along(t.pts, t.t); t.m.position.copy(p).setY(.1); const fw = t.dir > 0 ? b : a; t.m.rotation.y = Math.atan2(fw.x - p.x, fw.z - p.z) + Math.PI; t.e.pos.copy(p).setY(1.2); }
    for (const v of bd.vis.values()) { const u = v.g.userData; if (u.wheel) u.wheel.rotation.x += dt * 1.5; if (u.gun && u.gun.userData.recoil) { const g = u.gun.userData; g.recoil = Math.max(0, g.recoil - dt * 2.5); g.barrel.position.z = (v.b.type === 'siege' ? -1.1 : -.55) + g.recoil * .45; } if (u.flag) { const fp = u.flag.geometry.attributes.position; for (let i = 0; i < fp.count; i++) { const x = fp.getX(i); fp.setZ(i, Math.sin(elapsed * 4 + x * 3) * .12 * (x + .8)); } fp.needsUpdate = true; } if (u.train) u.train.position.x = Math.sin(elapsed * .35 + v.b.id) * 1.2; }
    if (bd.intel.visible) for (const m of bd.mist) { m.userData.ph += dt * .08; m.position.x += Math.sin(m.userData.ph) * dt * .4; m.material.opacity = .14 + Math.sin(m.userData.ph * 1.7) * .05; }
  }
  if (cursor.visible) cursor.userData.ring.rotation.y += dt;
  if (S && S.phase === 'play' && Math.random() < dt * .08) { const x = rnd(-80, 80), z = (Math.random() < .5 ? 1 : -1) * (depth() + 40); flashAt(new THREE.Vector3(x, 4, z), 12, 0xffa050); boom(.1, 220, 2.2); }
  updatePops();
  renderer.render(scene, camera); requestAnimationFrame(frame);
}

/* ---------------- boot ---------------- */
function boot(data) {
  $('loading')?.remove();
  if (data && data.S && data.S.players && (data.S.phase === 'play' || data.S.phase === 'deploy')) {
    S = data.S; menuSize = S.size; menuDiff = S.diff ?? 1; buildWorld(S.size); rebuildBoard(0); rebuildBoard(1);
    if (S.phase === 'deploy') { if (S.mode === 'pvp') { viewer = 'none'; applyVisibility(); curtain(S.deployer, 'Choose your HQ site', () => beginDeploy(S.deployer)); } else beginDeploy(S.deployer); }
    else if (!curP().human) startTurn();
    else if (S.mode === 'pvp') { viewer = 'none'; applyVisibility(); curtain(S.cur, `Turn ${S.turn}`, () => S.ts ? resumeTurn() : startTurn()); }
    else S.ts ? resumeTurn() : startTurn();
  } else { newDemo(); showMenu(); }
  requestAnimationFrame(frame);
}
window.claude?.hot?.snapshot?.(() => lastStable ? { S: JSON.parse(lastStable) } : {});
if (window.claude?.hot?.ready) window.claude.hot.ready(boot); else boot(window.claude?.hot?.data ?? {});
window.__camp = { screenOf: (pi, c, r) => { const v = tileWorld(pi, c, r).project(camera); return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; }, flyTo, get S() { return S; }, R, startGame, placeHQ, endTurn, fireSalvo, flyRecon, tileClick, setTool, ui, get busy() { return busy; }, placeBuilding, get viewer() { return viewer; } };
