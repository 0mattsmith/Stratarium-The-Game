// Stratarium: a 3D war of industry on a 10x10 front.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/* ------------------------------------------------------------------ *
 * Rules and data
 * ------------------------------------------------------------------ */
const N = 10, T = 2, Z0 = 5, COLS = 'ABCDEFGHIJ';
const DEFS = {
  factory: { name: 'Ammo factory', plural: 'Ammo factories', w: 2, h: 2, count: 2, target: true, info: 'Turns coal, iron and power into shells.' },
  power:   { name: 'Power station', plural: 'Power stations', w: 2, h: 1, count: 1, info: 'Burns coal for 3 MW per intact section.' },
  rail:    { name: 'Rail yard', plural: 'Rail yards', w: 3, h: 1, count: 1, info: 'The train hauls 2 loads per intact section.' },
  coal:    { name: 'Coal mine', plural: 'Coal mines', w: 1, h: 1, count: 2, target: true, dep: 'coal', info: 'Digs 3 coal a turn. Must sit on a coal seam.' },
  iron:    { name: 'Iron mine', plural: 'Iron mines', w: 1, h: 1, count: 2, target: true, dep: 'iron', info: 'Digs 3 iron a turn. Must sit on an iron seam.' },
  battery: { name: 'Artillery battery', plural: 'Batteries', w: 1, h: 1, count: 3, info: 'Each fires one extra shell per turn.' },
  depot:   { name: 'Truck depot', plural: 'Truck depots', w: 1, h: 1, count: 1, info: 'Keeps the trucks running (2 loads each).' },
};
const ORDER = ['factory', 'power', 'rail', 'coal', 'iron', 'battery', 'depot'];
const TARGETS = ['factory', 'coal', 'iron'];
const FACTIONS = [
  { name: 'Ironmark League', short: 'Ironmark', roof: 0x56636f, cloth: 0x6f8296, flag: 0x3e5d82, css: 'var(--p0)' },
  { name: 'Ashford Dominion', short: 'Ashford', roof: 0x67703f, cloth: 0x8a8a52, flag: 0x6c7b2a, css: 'var(--p1)' },
];
const COST = { truck: { iron: 3 }, repair: { iron: 3, coal: 2 }, flare: { coal: 2 } };
const MAX_TRUCKS = 8;
const FIELD = 2; // free HE shots from the HQ field guns each turn

const K = (c, r) => c + ',' + r;
const inB = (c, r) => c >= 0 && c < N && r >= 0 && r < N;
const coordName = (c, r) => COLS[c] + (r + 1);
const an = w => (/^[aeiou]/i.test(w) ? 'an ' : 'a ') + w; // indefinite article
const rnd = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
const ri = n => Math.floor(Math.random() * n);
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = ri(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function foot(type, c, r, rot) {
  const d = DEFS[type]; const w = rot ? d.h : d.w, h = rot ? d.w : d.h; const t = [];
  for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) t.push([c + i, r + j]);
  return t;
}
const dead = b => b.hit.every(Boolean);
const hurt = b => b.hit.some(Boolean) && !dead(b);
const MAX_REPAIRS = 2;
const canRepair = b => hurt(b) && (b.fixes || 0) < MAX_REPAIRS;
const intactN = b => b.hit.filter(h => !h).length;
const ofType = (p, t) => p.buildings.filter(b => b.type === t);
const intactTiles = (p, t) => ofType(p, t).reduce((s, b) => s + intactN(b), 0);
const liveCount = (p, t) => ofType(p, t).filter(b => !dead(b)).length;
const batteries = p => liveCount(p, 'battery');
const enemyOf = p => S.players[1 - p.i];

function newPlayer(i, human) {
  const keys = shuffle([...Array(100).keys()]);
  const deposits = {};
  // seams avoid the very front row so mines are not trivially exposed
  const pick = keys.filter(k => Math.floor(k / 10) > 0);
  pick.slice(0, 5).forEach(k => deposits[K(k % 10, Math.floor(k / 10))] = 'coal');
  pick.slice(5, 10).forEach(k => deposits[K(k % 10, Math.floor(k / 10))] = 'iron');
  return { i, human, deposits, buildings: [], nextId: 1, res: { coal: 4, iron: 4, shells: i === 1 ? 9 : 4, trucks: 2 }, shots: {}, flares: {}, stats: { fired: 0, hits: 0, kills: 0 }, report: null, incoming: [], mw: 0 };
}
function occMap(p, ignore) { const m = {}; for (const b of p.buildings) if (b !== ignore) for (const [c, r] of b.tiles) m[K(c, r)] = b; return m; }
function canPlace(p, type, c, r, rot) {
  const d = DEFS[type]; const occ = occMap(p);
  for (const [x, y] of foot(type, c, r, rot)) {
    if (!inB(x, y) || occ[K(x, y)]) return false;
    if (d.dep && p.deposits[K(x, y)] !== d.dep) return false;
  }
  return true;
}
function place(p, type, c, r, rot) {
  if (DEFS[type].w === DEFS[type].h) rot = 0;
  const tiles = foot(type, c, r, rot);
  const b = { id: p.nextId++, type, c, r, rot, tiles, hit: tiles.map(() => false) };
  p.buildings.push(b); return b;
}
const remaining = (p, t) => DEFS[t].count - ofType(p, t).length;
const allPlaced = p => ORDER.every(t => remaining(p, t) <= 0);
function autoDeploy(p) {
  for (let attempt = 0; attempt < 200; attempt++) {
    p.buildings = p.buildings.filter(() => false);
    let ok = true;
    for (const t of ORDER) {
      for (let n = 0; n < DEFS[t].count && ok; n++) {
        let placed = false;
        for (let k = 0; k < 400 && !placed; k++) {
          const rot = ri(2), c = ri(N), r = ri(N);
          if (canPlace(p, t, c, r, rot)) { place(p, t, c, r, rot); placed = true; }
        }
        ok = placed;
      }
      if (!ok) break;
    }
    if (ok) return true;
  }
  return false;
}
function finishDeploy(p) { // place whatever is still missing, keeping the player's own choices
  for (const t of ORDER) while (remaining(p, t) > 0) {
    let placed = false;
    for (let k = 0; k < 600 && !placed; k++) { const rot = ri(2), c = ri(N), r = ri(N); if (canPlace(p, t, c, r, rot)) { place(p, t, c, r, rot); placed = true; } }
    if (!placed) { autoDeploy(p); return; }
  }
}

/* Economy: runs at the start of each of a player's turns. */
function economy(p) {
  const coalRaw = 3 * liveCount(p, 'coal'), ironRaw = 3 * liveCount(p, 'iron');
  const depotOk = liveCount(p, 'depot') > 0;
  const truckCap = p.res.trucks * (depotOk ? 2 : 1), railCap = 2 * intactTiles(p, 'rail');
  const cap = truckCap + railCap, total = coalRaw + ironRaw;
  let hc = coalRaw, hi = ironRaw;
  if (total > cap) { hc = Math.min(coalRaw, Math.round(cap * coalRaw / total)); hi = Math.min(ironRaw, cap - hc); }
  p.res.coal += hc; p.res.iron += hi;
  const stations = intactTiles(p, 'power');
  const burn = Math.min(stations, p.res.coal); p.res.coal -= burn; const mw = burn * 3;
  let lines = ofType(p, 'factory').reduce((s, b) => { const n = intactN(b); return s + (n >= 3 ? 2 : n > 0 ? 1 : 0); }, 0);
  const batches = Math.min(lines, Math.floor(mw / 2), p.res.coal, p.res.iron);
  p.res.coal -= batches; p.res.iron -= batches; p.res.shells += batches * 2;
  p.mw = mw;
  return { coalRaw, ironRaw, hc, hi, lost: total - hc - hi, cap, truckCap, railCap, mw, stations, burn, lines, batches, shells: batches * 2, depotOk };
}

/* Salvo cost: the HQ field guns fire FIELD free HE shells, every other shell needs a battery. */
function planCost(plan) {
  const he = plan.filter(s => s.kind === 'he').length, hv = plan.filter(s => s.kind === 'heavy').length;
  return { bat: Math.max(0, he - FIELD) + hv, shells: Math.max(0, he - FIELD) + 3 * hv, he, hv };
}
function planOk(p, plan) { const c = planCost(plan); return c.bat <= batteries(p) && c.shells <= p.res.shells; }
const plusTiles = (c, r) => [[c, r], [c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]].filter(([x, y]) => inB(x, y));

function strike(A, D, c, r) {
  const k = K(c, r);
  if (A.shots[k]) return { c, r, res: 'dupe' };
  delete A.flares[k];
  const b = D.buildings.find(b => b.tiles.some(t => t[0] === c && t[1] === r));
  A.stats.fired++;
  if (!b) { A.shots[k] = { res: 'miss' }; D.incoming.push({ c, r, res: 'miss' }); return { c, r, res: 'miss' }; }
  const idx = b.tiles.findIndex(t => t[0] === c && t[1] === r);
  b.hit[idx] = true; A.stats.hits++;
  A.shots[k] = { res: 'hit', type: b.type };
  const destroyed = dead(b);
  if (destroyed) { A.stats.kills++; for (const [x, y] of b.tiles) if (A.shots[K(x, y)]) A.shots[K(x, y)].sunk = true; }
  D.incoming.push({ c, r, res: 'hit', type: b.type, destroyed });
  return { c, r, res: 'hit', type: b.type, destroyed, b };
}
function defeated(D) { return D.buildings.filter(b => DEFS[b.type].target).every(dead); }
function knownKills(A, type) { // what the attacker knows: destroyed buildings were announced
  return enemyOf(A).buildings.filter(b => b.type === type && dead(b)).length;
}
function canAfford(p, cost) { return Object.entries(cost).every(([k, v]) => p.res[k] >= v); }
function pay(p, cost) { for (const [k, v] of Object.entries(cost)) p.res[k] -= v; }
function repairOne(p, b) {
  const idx = b.hit.findIndex(Boolean); if (idx < 0 || !canRepair(b)) return null;
  pay(p, COST.repair); b.hit[idx] = false; b.fixes = (b.fixes || 0) + 1;
  const [c, r] = b.tiles[idx]; const A = enemyOf(p); delete A.shots[K(c, r)];
  return [c, r];
}

/* ------------------------------------------------------------------ *
 * CPU commander
 * ------------------------------------------------------------------ */
function density(A, D, exclude = new Set()) {
  const W = new Float64Array(100);
  const shots = A.shots;
  const alive = D.buildings.filter(b => !dead(b)).map(b => b.type);
  const openHits = Object.entries(shots).filter(([, s]) => s.res === 'hit' && !s.sunk).length;
  for (const type of alive) {
    const d = DEFS[type]; const rots = d.w === d.h ? [0] : [0, 1];
    for (const rot of rots) for (let c = 0; c < N; c++) for (let r = 0; r < N; r++) {
      const t = foot(type, c, r, rot); let ok = true, h = 0;
      for (const [x, y] of t) {
        if (!inB(x, y)) { ok = false; break; }
        const s = shots[K(x, y)];
        if (s) { if (s.res === 'miss' || s.sunk || s.type !== type) { ok = false; break; } h++; }
        if (A.flares[K(x, y)] === false) { ok = false; break; }
      }
      if (!ok) continue;
      const w = openHits ? (h ? Math.pow(40, h) : 0.02) : 1;
      for (const [x, y] of t) { const k = K(x, y); if (!shots[k] && !exclude.has(k)) W[y * 10 + x] += w * (A.flares[k] ? 4 : 1); }
    }
  }
  return { W, openHits };
}
function argmax(W, A, exclude) {
  let best = -1, bv = -1;
  for (let i = 0; i < 100; i++) {
    const k = K(i % 10, Math.floor(i / 10)); if (A.shots[k] || exclude.has(k)) continue;
    const v = W[i] + Math.random() * 1e-3; if (v > bv) { bv = v; best = i; }
  }
  return best < 0 ? null : [best % 10, Math.floor(best / 10)];
}
function randomOpen(A, exclude) {
  const open = []; for (let c = 0; c < N; c++) for (let r = 0; r < N; r++) { const k = K(c, r); if (!A.shots[k] && !exclude.has(k)) open.push([c, r]); }
  return open.length ? open[ri(open.length)] : null;
}
function aiOrders(p) {
  const acts = [];
  const pri = ['power', 'factory', 'rail', 'battery', 'depot', 'coal', 'iron'];
  const dmg = p.buildings.filter(canRepair).sort((a, b) => pri.indexOf(a.type) - pri.indexOf(b.type));
  for (const b of dmg) { while (canRepair(b) && canAfford(p, COST.repair) && (S.diff > 0 || Math.random() < .5)) { const t = repairOne(p, b); if (t) acts.push({ kind: 'repair', b, t }); } }
  const prod = 3 * (liveCount(p, 'coal') + liveCount(p, 'iron'));
  const cap = p.res.trucks * (liveCount(p, 'depot') ? 2 : 1) + 2 * intactTiles(p, 'rail');
  while (cap + (acts.filter(a => a.kind === 'truck').length * 2) < prod && p.res.trucks < MAX_TRUCKS && p.res.iron >= COST.truck.iron + 1) { pay(p, COST.truck); p.res.trucks++; acts.push({ kind: 'truck' }); }
  return acts;
}
function aiPlan(A) {
  const D = enemyOf(A); const plan = []; const ex = new Set(); const diff = S.diff;
  let { W, openHits } = density(A, D, ex);
  let flare = null;
  if (diff === 2 && !openHits && A.res.coal >= COST.flare.coal + 7) {
    let best = null, bv = -1;
    for (let c = 1; c < N - 1; c++) for (let r = 1; r < N - 1; r++) { let v = 0, unknown = 0; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const k = K(c + dx, r + dy); if (!A.shots[k] && A.flares[k] === undefined) { v += W[(r + dy) * 10 + c + dx]; unknown++; } } if (unknown >= 6 && v > bv) { bv = v; best = [c, r]; } }
    if (best) flare = best;
  }
  const bat = batteries(A);
  let shells = A.res.shells, usedBat = 0;
  if (diff >= 1 && !openHits && bat > 0 && shells >= 3 + Math.min(bat - 1, 2) && Math.random() < .7) {
    let best = null, bv = -1;
    for (let c = 0; c < N; c++) for (let r = 0; r < N; r++) { const pt = plusTiles(c, r).filter(([x, y]) => !A.shots[K(x, y)]); const v = pt.reduce((s, [x, y]) => s + W[y * 10 + x], 0) + Math.random() * 1e-3; if (pt.length >= 3 && v > bv) { bv = v; best = [c, r]; } }
    if (best) { plan.push({ c: best[0], r: best[1], kind: 'heavy' }); usedBat++; shells -= 3; plusTiles(...best).forEach(([x, y]) => ex.add(K(x, y))); }
  }
  const heCount = FIELD + Math.min(bat - usedBat, shells);
  for (let n = 0; n < heCount; n++) {
    ({ W } = density(A, D, ex));
    let t = (diff === 0 && Math.random() < (openHits ? .35 : .75)) ? randomOpen(A, ex) : argmax(W, A, ex);
    if (!t) break;
    plan.push({ c: t[0], r: t[1], kind: 'he' }); ex.add(K(t[0], t[1]));
  }
  return { plan, flare };
}

/* ------------------------------------------------------------------ *
 * Game state
 * ------------------------------------------------------------------ */
let S = null;           // the whole game, plain JSON
let viewer = 'all';     // whose eyes the scene is drawn for: 0, 1 or 'all'
let busy = false;       // animations running
let ui = { sel: null, rot: 0, hover: null, mode: 'he' };
let lastStable = null;
function saveStable() { try { lastStable = JSON.stringify(S); } catch (e) { } }
function log(text, cls = '') { S.log.unshift({ t: S.turn, text, cls }); if (S.log.length > 80) S.log.length = 80; }

/* ------------------------------------------------------------------ *
 * Audio (synthesised, no files)
 * ------------------------------------------------------------------ */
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

/* ------------------------------------------------------------------ *
 * Scene
 * ------------------------------------------------------------------ */
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
const SKY = 0x9c9883;
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 70, 175);
const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 400);
camera.position.set(0, 60, 70);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = .08;
controls.maxPolarAngle = 1.25; controls.minPolarAngle = .2; controls.minDistance = 10; controls.maxDistance = 110;
controls.screenSpacePanning = false;

const hemi = new THREE.HemisphereLight(0xd8d2b8, 0x3b3426, 1.25); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe2b8, 2.1); sun.position.set(-34, 52, 22);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 1, far: 160 });
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
scene.add(sun);
const flashLights = [0, 1, 2, 3].map(() => { const l = new THREE.PointLight(0xffb060, 0, 22, 1.6); scene.add(l); return l; });
let flashIdx = 0;
function flashAt(pos, power = 60, color = 0xffb060) { const l = flashLights[flashIdx++ % flashLights.length]; l.color.set(color); l.position.copy(pos).setY(pos.y + 2); l.intensity = power; l.userData.decay = power; }

function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w < h ? 58 : 42; if (w <= 620) camera.setViewOffset(w, h, 0, h * .2, w, h); else camera.clearViewOffset(); camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

// ---- procedural helpers
function hash(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y) { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi; const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf); const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; }
function fbm(x, y) { let s = 0, a = .5, f = 1; for (let i = 0; i < 5; i++) { s += a * vnoise(x * f, y * f); a *= .5; f *= 2.03; } return s; }
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function zoneDist(x, z) { const dx = Math.max(0, Math.abs(x) - 12), dz = Math.max(0, Math.abs(z) - 27); return Math.hypot(dx, dz); }
const nmlCraters = Array.from({ length: 46 }, () => [rnd(-30, 30), rnd(-3.4, 3.4), rnd(.6, 1.6)]);
function hgt(x, z) {
  const d = zoneDist(x, z);
  let h = (fbm(x * .05, z * .05) - .45) * 7 * smooth(0, 14, d) + d * .06;
  if (Math.abs(z) < 4.2) { h += (fbm(x * .4, z * .4) - .5) * .35; for (const [cx, cz, cr] of nmlCraters) { const q = Math.hypot(x - cx, z - cz) / cr; if (q < 1.3) h += q < 1 ? -.45 * (1 - q * q) : .15 * (1.3 - q) / .3; } }
  if (Math.abs(Math.abs(z) - 2.4) < .55 && Math.abs(x) < 26) h -= .55; // trench line
  return h;
}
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

// ---- terrain
const world = new THREE.Group(); scene.add(world);
{
  const size = 200, seg = 200;
  const g = new THREE.PlaneGeometry(size, size, seg, seg); g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position; const col = new Float32Array(pos.count * 3); const cc = new THREE.Color();
  const grass = new THREE.Color(0x67683f), grass2 = new THREE.Color(0x7d7a4c), mud = new THREE.Color(0x5b4a35), mud2 = new THREE.Color(0x3f3326), field = new THREE.Color(0x857754);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i); const y = hgt(x, z); pos.setY(i, y);
    const n = fbm(x * .09 + 9, z * .09); const n2 = fbm(x * .5, z * .5);
    cc.copy(grass).lerp(grass2, n2 * .8).lerp(mud, smooth(.45, .75, n));
    const onBoard = Math.abs(x) < 10.6 && Math.abs(z) > 3.4 && Math.abs(z) < 24.6;
    if (onBoard) cc.lerp(field, .55).lerp(mud, n2 * .35);
    if (Math.abs(z) < 4.2) cc.copy(mud).lerp(mud2, .3 + n2 * .6);
    if (y < -.2) cc.lerp(mud2, .6);
    col[i * 3] = cc.r; col[i * 3 + 1] = cc.g; col[i * 3 + 2] = cc.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const ground = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, map: grainTex, roughness: 1, metalness: 0 }));
  ground.receiveShadow = true; world.add(ground);
}
// decor: trees, rocks, wire, sandbags, poles
{
  const trunkG = new THREE.CylinderGeometry(.08, .16, 3.2, 5); trunkG.translate(0, 1.6, 0);
  const branchG = new THREE.CylinderGeometry(.03, .07, 1.4, 4); branchG.translate(0, .7, 0);
  const crownG = new THREE.IcosahedronGeometry(1.4, 0);
  const rockG = new THREE.DodecahedronGeometry(.6, 0);
  const deadT = [], liveT = [], rocks = [];
  for (let i = 0; i < 520; i++) {
    const x = rnd(-95, 95), z = rnd(-95, 95); const d = zoneDist(x, z);
    if (d < 2.5 && Math.abs(z) > 4.5) continue;
    if (Math.abs(z) < 4.5 && Math.abs(x) < 30) { if (Math.random() < .5) deadT.push([x, z]); continue; }
    if (d < 2.5) continue;
    (Math.random() < (d < 12 ? .55 : .2) ? deadT : liveT).push([x, z]);
    if (Math.random() < .35) rocks.push([x + rnd(-3, 3), z + rnd(-3, 3)]);
  }
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  const trunks = new THREE.InstancedMesh(trunkG, SM(0x3d3429), deadT.length + liveT.length);
  const branches = new THREE.InstancedMesh(branchG, SM(0x3d3429), deadT.length * 3);
  const crowns = new THREE.InstancedMesh(crownG, SM(0x4c5630), liveT.length);
  let ti = 0, bi = 0;
  for (const [x, z] of [...deadT, ...liveT]) { const s = rnd(.7, 1.3); e.set(rnd(-.12, .12), rnd(6), rnd(-.12, .12)); q.setFromEuler(e); mat.compose(p.set(x, hgt(x, z) - .1, z), q, sc.set(s, s, s)); trunks.setMatrixAt(ti++, mat); }
  for (const [x, z] of deadT) for (let k = 0; k < 3; k++) { const s = rnd(.6, 1.1); e.set(rnd(.5, 1.1), rnd(6), 0); q.setFromEuler(e); mat.compose(p.set(x, hgt(x, z) + rnd(1.3, 2.7), z), q, sc.set(s, s, s)); branches.setMatrixAt(bi++, mat); }
  liveT.forEach(([x, z], i) => { const s = rnd(.8, 1.5); e.set(rnd(3), rnd(3), 0); q.setFromEuler(e); mat.compose(p.set(x, hgt(x, z) + 3 * s, z), q, sc.set(s, s * rnd(1, 1.4), s)); crowns.setMatrixAt(i, mat); });
  const rk = new THREE.InstancedMesh(rockG, SM(0x6b6658), rocks.length);
  rocks.forEach(([x, z], i) => { const s = rnd(.4, 1.4); e.set(rnd(3), rnd(3), rnd(3)); q.setFromEuler(e); mat.compose(p.set(x, hgt(x, z), z), q, sc.set(s, s * .6, s)); rk.setMatrixAt(i, mat); });
  for (const m of [trunks, branches, crowns, rk]) { m.castShadow = true; m.receiveShadow = true; world.add(m); }
  // sandbag parapets along both trench lines
  const bagG = new THREE.BoxGeometry(.7, .32, .4);
  const bags = []; for (const s of [1, -1]) for (let x = -25; x <= 25; x += .72) for (let row = 0; row < 2; row++) bags.push([x + (row ? .36 : 0) + rnd(-.04, .04), s * 3.15, row]);
  const bagM = new THREE.InstancedMesh(bagG, SM(C.sand2), bags.length);
  bags.forEach(([x, z, row], i) => { e.set(0, rnd(-.1, .1), 0); q.setFromEuler(e); mat.compose(p.set(x, hgt(x, z) + .16 + row * .3, z), q, sc.set(1, 1, 1)); bagM.setMatrixAt(i, mat); });
  bagM.castShadow = bagM.receiveShadow = true; world.add(bagM);
  // barbed wire screw pickets and wire
  const postG = new THREE.CylinderGeometry(.04, .05, 1.1, 4); postG.translate(0, .55, 0);
  const posts = []; for (const zz of [-1.2, 1.2]) for (let x = -28; x <= 28; x += 1.6) posts.push([x + rnd(-.2, .2), zz + rnd(-.2, .2)]);
  const postM = new THREE.InstancedMesh(postG, SM(0x2d2a25), posts.length);
  posts.forEach(([x, z], i) => { e.set(rnd(-.2, .2), 0, rnd(-.2, .2)); q.setFromEuler(e); mat.compose(p.set(x, hgt(x, z), z), q, sc.set(1, 1, 1)); postM.setMatrixAt(i, mat); });
  postM.castShadow = true; world.add(postM);
  const wirePts = []; for (const zz of [-1.2, 1.2]) for (let x = -28; x < 28; x += .4) { const y1 = hgt(x, zz) + .3 + Math.abs(Math.sin(x * 3)) * .5, y2 = hgt(x + .4, zz) + .3 + Math.abs(Math.sin((x + .4) * 3)) * .5; wirePts.push(x, y1, zz + Math.sin(x * 5) * .2, x + .4, y2, zz + Math.sin((x + .4) * 5) * .2); }
  const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wirePts, 3));
  world.add(new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x24221e })));
  // static no-man's-land craters
  const cg = new THREE.PlaneGeometry(1, 1); cg.rotateX(-Math.PI / 2);
  for (const [cx, cz, cr] of nmlCraters) { const m = new THREE.Mesh(cg, new THREE.MeshBasicMaterial({ map: craterTex, transparent: true, depthWrite: false, opacity: .7 })); m.position.set(cx, hgt(cx, cz) + .05, cz); m.scale.set(cr * 2.4, 1, cr * 2.4); m.renderOrder = 1; world.add(m); }
  // telegraph poles behind each line
  for (const s of [1, -1]) for (let x = -30; x <= 30; x += 7.5) { const z = s * 33; const g = new THREE.Group(); cyl(g, .07, .09, 4, SM(C.wood), 0, 0, 0, 5); box(g, 1.2, .08, .08, SM(C.wood), 0, 3.6, 0); g.position.set(x, hgt(x, z), z); world.add(g); }
}

// ---- text sprites for grid labels
function textSprite(txt, size = 1, color = '#efe6c8') {
  const tex = canvasTex(64, 64, (g) => { g.font = '600 44px Oswald, Arial Narrow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(0,0,0,.55)'; g.fillText(txt, 34, 35); g.fillStyle = color; g.fillText(txt, 32, 32); });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true })); s.scale.set(size, size, 1); return s;
}

/* ------------------------------------------------------------------ *
 * Particles
 * ------------------------------------------------------------------ */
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

/* ------------------------------------------------------------------ *
 * Boards
 * ------------------------------------------------------------------ */
const sideOf = pi => pi === 0 ? 1 : -1;
function tileWorld(pi, c, r, y = 0) { const s = sideOf(pi); return new THREE.Vector3(s * (c - 4.5) * T, y, s * (Z0 + r * T)); }
function worldTile(x, z) {
  for (const pi of [0, 1]) { const s = sideOf(pi); const c = Math.floor(s * x / T + 5), r = Math.floor((s * z - Z0) / T + .5); if (inB(c, r)) return { pi, c, r }; }
  return null;
}
function footCenter(pi, tiles) { const v = new THREE.Vector3(); for (const [c, r] of tiles) v.add(tileWorld(pi, c, r)); return v.multiplyScalar(1 / tiles.length); }
function hqPos(pi) { return new THREE.Vector3(0, 0, sideOf(pi) * (Z0 + N * T + 3.2)); }

const boards = [0, 1].map(pi => {
  const g = new THREE.Group(); world.add(g);
  const b = { pi, g, structures: new THREE.Group(), pub: new THREE.Group(), intel: new THREE.Group(), fog: {}, marks: {}, fires: {}, vis: new Map(), trucks: [], deposits: new THREE.Group(), hq: null, overlay: null };
  g.add(b.structures, b.pub, b.intel); b.structures.add(b.deposits);
  // grid lines
  const pts = []; const s = sideOf(pi);
  for (let i = 0; i <= N; i++) {
    const a = tileWorld(pi, i - .5, -.5), bb = tileWorld(pi, i - .5, N - .5); pts.push(a.x, .03, a.z, bb.x, .03, bb.z);
    const c = tileWorld(pi, -.5, i - .5), d = tileWorld(pi, N - .5, i - .5); pts.push(c.x, .03, c.z, d.x, .03, d.z);
  }
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x2e2a1f, transparent: true, opacity: .55 })));
  // corner stakes and a low earth berm frame
  for (const [c, r] of [[-.5, -.5], [N - .5, -.5], [-.5, N - .5], [N - .5, N - .5]]) { const p = tileWorld(pi, c, r); cyl(g, .07, .1, .8, SM(C.wood2), p.x, 0, p.z, 5); }
  // labels
  for (let i = 0; i < N; i++) {
    for (const r of [-.85, N - .15]) { const l = textSprite(COLS[i], 1.1); l.position.copy(tileWorld(pi, i, r, .7)); g.add(l); }
    for (const c of [-.85, N - .15]) { const l = textSprite(String(i + 1), 1.1); l.position.copy(tileWorld(pi, c, i, .7)); g.add(l); }
  }
  // fog tiles for the attacker's view
  const fg = new THREE.PlaneGeometry(T * .96, T * .96); fg.rotateX(-Math.PI / 2);
  const fm = new THREE.MeshBasicMaterial({ color: 0x1d1c16, transparent: true, opacity: .42, depthWrite: false });
  for (let c = 0; c < N; c++) for (let r = 0; r < N; r++) { const m = new THREE.Mesh(fg, fm); m.position.copy(tileWorld(pi, c, r, .06)); m.renderOrder = 2; b.intel.add(m); b.fog[K(c, r)] = m; }
  // drifting mist over the enemy sector
  b.mist = [];
  for (let i = 0; i < 14; i++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTex, color: 0xb5b19e, transparent: true, opacity: .22, depthWrite: false })); const p = tileWorld(pi, rnd(-1, 10), rnd(-1, 10), rnd(1.5, 3.5)); sp.position.copy(p); sp.scale.set(rnd(7, 12), rnd(4, 6), 1); sp.userData.ph = rnd(6); b.intel.add(sp); b.mist.push(sp); }
  // HQ bunker with field gun and flag (public, it is the visible line)
  const hq = new THREE.Group(); const hp = hqPos(pi); hq.position.copy(hp).setY(hgt(hp.x, hp.z) - .1); hq.rotation.y = pi === 0 ? 0 : Math.PI;
  box(hq, 4.5, 1.4, 2.6, SM(C.concrete2), 0, 0, .6); box(hq, 4.9, .25, 3, SM(C.concrete), 0, 1.4, .6);
  for (let x = -2.4; x <= 2.4; x += .7) box(hq, .66, .3, .4, SM(C.sand2), x, 0, -1);
  const gun = buildGun(); gun.position.set(0, 0, -2.2); gun.scale.setScalar(1.15); hq.add(gun); b.fieldGun = gun;
  cyl(hq, .05, .05, 5, SM(C.metal), 1.9, 1.5, 1.2, 5);
  const flag = mesh(new THREE.PlaneGeometry(1.6, 1, 6, 3), new THREE.MeshStandardMaterial({ color: FACTIONS[pi].flag, side: THREE.DoubleSide, roughness: 1 }), hq, 2.7, 5.9, 1.2); b.flag = flag;
  g.add(hq); b.hq = hq;
  b.overlay = new THREE.Group(); g.add(b.overlay);
  return b;
});

// ---- building models (local units: 1 tile = 2 units; built along +x for width, +z for depth; front faces -z)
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
function addBuildingVisual(pi, b) {
  const bd = boards[pi];
  const { g, emits } = buildModel(b.type, pi);
  const center = footCenter(pi, b.tiles);
  const root = new THREE.Group(); root.position.copy(center); root.add(g);
  const d = DEFS[b.type]; const yaw = (b.rot && d.w !== d.h ? -Math.PI / 2 : 0) + (pi === 1 ? Math.PI : 0);
  root.rotation.y = yaw;
  // flags of the faction on bigger works
  bd.structures.add(root);
  const rubble = new THREE.Group(); rubble.position.copy(center); rubble.visible = false;
  for (const [c, r] of b.tiles) { const rb = buildRubble(1); rb.position.copy(tileWorld(pi, c, r)).sub(center); rubble.add(rb); }
  bd.structures.add(rubble);
  const mats = []; g.traverse(o => { if (o.isMesh && !mats.some(m => m.m === o.material)) mats.push({ m: o.material, base: o.material.color.clone() }); });
  const em = emits.map(([kind, local, rate, tag]) => { const wp = local.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(center); return addEmitter(kind, wp, rate, pi, { tag, local }); });
  const v = { root, g, rubble, mats, em, b };
  bd.vis.set(b.id, v);
  refreshBuilding(pi, b);
  return v;
}
function refreshBuilding(pi, b) {
  const v = boards[pi].vis.get(b.id); if (!v) return;
  const frac = b.hit.filter(Boolean).length / b.hit.length; const isDead = dead(b);
  v.g.visible = !isDead; v.rubble.visible = isDead;
  for (const { m, base } of v.mats) m.color.copy(base).multiplyScalar(1 - frac * .55);
  v.g.rotation.z = frac > 0 && !isDead ? .04 * frac : 0;
  for (const e of v.em) e.on = !isDead && frac < .6; // smoke stops when badly wrecked
}

// public marks: craters and fires; intel marks: miss stakes, wreck markers, flare results
const decalG = new THREE.PlaneGeometry(1, 1); decalG.rotateX(-Math.PI / 2);
function addCrater(pi, c, r, size = 1) {
  const p = tileWorld(pi, c, r, .045 + Math.random() * .01); p.x += rnd(-.3, .3); p.z += rnd(-.3, .3);
  const m = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ map: craterTex, transparent: true, depthWrite: false, opacity: .9 }));
  m.position.copy(p); const s = rnd(1.7, 2.3) * size; m.scale.set(s, 1, s); m.rotation.y = rnd(6); m.renderOrder = 1; boards[pi].pub.add(m);
}
function setFire(pi, c, r, on) {
  const k = K(c, r); const bd = boards[pi];
  if (on && !bd.fires[k]) { const p = tileWorld(pi, c, r, .3); bd.fires[k] = [addEmitter('fire', p, 7), addEmitter('dark', p.clone().setY(.9), 1.3, -1, { wind: .4 })]; }
  if (!on && bd.fires[k]) { bd.fires[k].forEach(e => e.dead = true); delete bd.fires[k]; }
}
function setMark(pi, c, r) { // the attacker's knowledge of defender board pi
  const bd = boards[pi]; const k = K(c, r); const A = S.players[1 - pi];
  if (bd.marks[k]) { bd.intel.remove(bd.marks[k]); bd.marks[k] = null; }
  const s = A.shots[k]; const fl = A.flares[k];
  bd.fog[k].visible = !s;
  let g = null;
  if (s && s.res === 'miss') { g = new THREE.Group(); cyl(g, .04, .05, .7, SM(0xd8d2bc), 0, 0, 0, 5); const fl = mesh(new THREE.PlaneGeometry(.35, .22), new THREE.MeshBasicMaterial({ color: 0xe7e1cc, side: THREE.DoubleSide }), g, .18, .58, 0); }
  else if (s && s.res === 'hit') { g = new THREE.Group(); for (let i = 0; i < 5; i++) { const m = box(g, rnd(.3, .7), rnd(.15, .5), rnd(.3, .7), SM(s.sunk ? 0x2d2722 : 0x4a3328), rnd(-.5, .5), 0, rnd(-.5, .5)); m.rotation.set(rnd(.4), rnd(6), rnd(.4)); } const ring = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ map: ringTex, color: s.sunk ? 0xff6a3a : 0xffa060, transparent: true, depthWrite: false, opacity: .8 })); ring.scale.set(1.8, 1, 1.8); ring.position.y = .08; g.add(ring); }
  else if (fl === true) { g = new THREE.Group(); const ring = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ map: ringTex, color: 0xffd36b, transparent: true, depthWrite: false })); ring.scale.set(1.6, 1, 1.6); ring.position.y = .1; g.add(ring); }
  else if (fl === false) { g = new THREE.Group(); const x = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ map: crossTex, color: 0xcfc8b0, transparent: true, depthWrite: false, opacity: .6 })); x.scale.set(1, 1, 1); x.position.y = .08; g.add(x); }
  if (g) { g.position.copy(tileWorld(pi, c, r)); bd.intel.add(g); bd.marks[k] = g; }
}
function refreshTrucks(pi) {
  const bd = boards[pi]; const p = S.players[pi];
  for (const t of bd.trucks) bd.structures.remove(t.m);
  bd.trucks = [];
  const depot = p.buildings.find(b => b.type === 'depot' && !dead(b));
  const mines = p.buildings.filter(b => (b.type === 'coal' || b.type === 'iron') && !dead(b));
  const dests = p.buildings.filter(b => (b.type === 'factory' || b.type === 'power') && !dead(b));
  if (!mines.length) return;
  const home = depot ? footCenter(pi, depot.tiles) : hqPos(pi).add(new THREE.Vector3(0, 0, -sideOf(pi) * 4));
  const n = Math.min(p.res.trucks, MAX_TRUCKS);
  for (let i = 0; i < n; i++) {
    const m = buildTruck(pi); bd.structures.add(m);
    const mine = footCenter(pi, mines[i % mines.length].tiles); const dest = dests.length ? footCenter(pi, dests[i % dests.length].tiles) : home;
    const route = [home, mine, dest, home].map(v => v.clone().add(new THREE.Vector3(rnd(-.4, .4), 0, rnd(-.4, .4))));
    bd.trucks.push({ m, route, t: rnd(route.length - 1), speed: rnd(.12, .18) });
  }
}
function rebuildBoard(pi) {
  const bd = boards[pi];
  for (const v of bd.vis.values()) { bd.structures.remove(v.root, v.rubble); v.em.forEach(e => e.dead = true); }
  bd.vis.clear();
  for (const k in bd.fires) bd.fires[k].forEach(e => e.dead = true); bd.fires = {};
  bd.pub.clear(); bd.deposits.clear();
  for (const k in bd.marks) if (bd.marks[k]) bd.intel.remove(bd.marks[k]); bd.marks = {};
  if (!S) return;
  const p = S.players[pi]; const A = S.players[1 - pi];
  for (const [k, kind] of Object.entries(p.deposits)) { const [c, r] = k.split(',').map(Number); addDeposit(pi, c, r, kind); }
  for (const b of p.buildings) addBuildingVisual(pi, b);
  for (const b of p.buildings) b.tiles.forEach(([c, r], i) => { if (b.hit[i]) setFire(pi, c, r, true); });
  for (let c = 0; c < N; c++) for (let r = 0; r < N; r++) { if (A.shots[K(c, r)]) addCrater(pi, c, r); setMark(pi, c, r); }
  refreshTrucks(pi);
}
function addDeposit(pi, c, r, kind) {
  const g = new THREE.Group(); const col = kind === 'coal' ? C.coal : C.rust;
  for (let i = 0; i < 6; i++) { const m = mesh(new THREE.DodecahedronGeometry(rnd(.15, .3), 0), SM(col, { r: kind === 'coal' ? .5 : .9, m: kind === 'coal' ? .2 : .1 }), g, rnd(-.6, .6), .05, rnd(-.6, .6)); m.rotation.set(rnd(3), rnd(3), rnd(3)); }
  const ring = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ color: kind === 'coal' ? 0x111111 : 0x7a3b1d, transparent: true, opacity: .35, depthWrite: false })); ring.scale.set(1.8, 1, 1.8); ring.position.y = .04; g.add(ring);
  g.position.copy(tileWorld(pi, c, r)); g.userData = { c, r, kind }; boards[pi].deposits.add(g);
}
function applyVisibility() {
  for (const pi of [0, 1]) {
    const own = viewer === 'all' || viewer === pi || (S && S.phase === 'over');
    boards[pi].structures.visible = own;
    boards[pi].intel.visible = !own;
  }
  const showDeps = S && S.phase === 'setup';
  for (const pi of [0, 1]) for (const d of boards[pi].deposits.children) { const occ = S && S.players[pi].buildings.some(b => b.tiles.some(t => t[0] === d.userData.c && t[1] === d.userData.r)); d.visible = !occ || showDeps; }
}

// overlays: setup ghost, target cursor, planned shots
const ghostMat = { ok: new THREE.MeshBasicMaterial({ color: 0x9fdc6a, transparent: true, opacity: .45, depthWrite: false }), bad: new THREE.MeshBasicMaterial({ color: 0xff5a3a, transparent: true, opacity: .45, depthWrite: false }) };
const tileBoxG = new THREE.BoxGeometry(T * .92, .12, T * .92);
const cursor = new THREE.Group(); scene.add(cursor); cursor.visible = false;
{ const r = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ map: ringTex, color: 0xff4a2a, transparent: true, depthWrite: false })); r.scale.set(2.1, 1, 2.1); r.position.y = .12; r.renderOrder = 4; cursor.add(r); cursor.userData.ring = r; }
const planGroup = new THREE.Group(); scene.add(planGroup);
const ghost = new THREE.Group(); scene.add(ghost);
function drawGhost(pi, type, c, r, rot) {
  ghost.clear(); if (type == null) return;
  const ok = canPlace(S.players[pi], type, c, r, rot);
  for (const [x, y] of foot(type, c, r, rot)) { if (!inB(x, y)) continue; const m = new THREE.Mesh(tileBoxG, ok ? ghostMat.ok : ghostMat.bad); m.position.copy(tileWorld(pi, x, y, .1)); m.renderOrder = 4; ghost.add(m); }
}
function drawPlan() {
  planGroup.clear(); if (!S || !S.ts) return;
  const D = S.players[1 - S.cur];
  for (const s of S.ts.plan) {
    const tiles = s.kind === 'heavy' ? plusTiles(s.c, s.r) : [[s.c, s.r]];
    for (const [x, y] of tiles) {
      const g = new THREE.Group(); g.position.copy(tileWorld(D.i, x, y));
      const pole = cyl(g, .04, .04, 1.4, SM(0x2a2622), 0, 0, 0, 5);
      const flag = mesh(new THREE.PlaneGeometry(.6, .38), new THREE.MeshBasicMaterial({ color: s.kind === 'heavy' ? 0xff8a2a : 0xd8341e, side: THREE.DoubleSide }), g, .3, 1.2, 0);
      const r = new THREE.Mesh(decalG, new THREE.MeshBasicMaterial({ map: ringTex, color: s.kind === 'heavy' ? 0xff8a2a : 0xd8341e, transparent: true, depthWrite: false })); r.scale.set(1.8, 1, 1.8); r.position.y = .1; g.add(r);
      planGroup.add(g);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Camera views
 * ------------------------------------------------------------------ */
let curView = 'over', camAnim = null, shake = 0, menuSpin = false;
function viewSide() { return viewer === 'all' ? 1 : sideOf(viewer); }
function viewDef(v) {
  const s = viewSide(); const narrow = innerWidth < innerHeight;
  const k = narrow ? 1.12 : 1;
  if (v === 'own') return { p: new THREE.Vector3(0, 30 * k, s * (14 + 24 * k)), t: new THREE.Vector3(0, 0, s * 13) };
  if (v === 'enemy') return { p: new THREE.Vector3(0, 31 * k, s * (6 + 14 * k)), t: new THREE.Vector3(0, 0, -s * 14) };
  return { p: new THREE.Vector3(0, 54 * k, s * (30 + 26 * k)), t: new THREE.Vector3(0, 0, s * 1) };
}
function flyTo(v, dur = 1.3) {
  curView = v; const d = viewDef(v); menuSpin = false;
  return new Promise(res => { camAnim = { p0: camera.position.clone(), t0: controls.target.clone(), p1: d.p, t1: d.t, t: 0, dur, res }; });
}
function setViewButtons() { for (const [id, v] of [['vOwn', 'own'], ['vEnemy', 'enemy'], ['vOver', 'over']]) $(id).classList.toggle('on', curView === v); }

/* ------------------------------------------------------------------ *
 * Effects: shells, explosions, flares
 * ------------------------------------------------------------------ */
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

/* ------------------------------------------------------------------ *
 * Banner, tooltip, log
 * ------------------------------------------------------------------ */
let bannerT = null;
function banner(h, p = '', hot = false, ms = 1900) {
  const b = $('banner'); b.querySelector('h2').textContent = h; b.querySelector('p').textContent = p; b.classList.toggle('hot', hot); b.classList.add('show');
  clearTimeout(bannerT); bannerT = setTimeout(() => b.classList.remove('show'), ms);
}

/* ------------------------------------------------------------------ *
 * UI rendering
 * ------------------------------------------------------------------ */
const RES = [['coal', 'Coal', '#2a2826'], ['iron', 'Iron', '#9a5530'], ['shells', 'Shells', '#c9a85a'], ['mw', 'Power', '#e3d27a'], ['trucks', 'Trucks', '#6f7a4a']];
function me() { if (!S) return null; return S.players[typeof viewer === 'number' ? viewer : S.mode === 'cpu' || viewer === 'all' ? 0 : S.cur]; }
function renderTop() {
  const t = $('turn'), r = $('res');
  if (!S || S.phase === 'menu') { t.innerHTML = ''; r.innerHTML = ''; return; }
  const p = S.phase === 'setup' ? S.players[S.setupPlayer] : S.players[S.cur];
  const F = FACTIONS[p.i];
  t.innerHTML = S.phase === 'setup' ? `Deployment · <b class="fac${p.i}">${F.name}</b>` : S.phase === 'over' ? `Armistice · turn ${S.turn}` : `Turn ${S.turn} · <b class="fac${p.i}">${F.name}</b>${p.human ? '' : ' (CPU)'}`;
  const v = me(); if (!v || S.phase === 'setup') { r.innerHTML = ''; return; }
  const cap = v.res.trucks * (liveCount(v, 'depot') ? 2 : 1) + 2 * intactTiles(v, 'rail');
  r.innerHTML = RES.map(([k, n, c]) => `<div class="chip"><i style="background:${c}"></i>${n} <b>${k === 'mw' ? v.mw + ' MW' : v.res[k]}</b>${k === 'trucks' ? `<span>haul ${cap}</span>` : ''}</div>`).join('');
}
function renderLeft() {
  const L = $('left');
  if (!S || S.phase === 'menu') { L.style.display = 'none'; return; }
  L.style.display = '';
  if (S.phase === 'setup') {
    const p = S.players[S.setupPlayer];
    L.innerHTML = `<h3>Deploy your works</h3>
      <p>Pick a building, then click your sector to place it. Mines must sit on a matching seam: black rocks are coal, rust-red rocks are iron. Click a placed building to pick it up.</p>
      <div class="blist">${ORDER.map(t => { const d = DEFS[t]; const left = remaining(p, t); return `<button class="bitem ${ui.sel === t ? 'on' : ''} ${left <= 0 ? 'done' : ''}" data-act="sel" data-t="${t}" ${left <= 0 ? 'disabled' : ''}><b>${d.name}</b><span>${left} left</span><small>${d.w}×${d.h} · ${d.info}</small></button>`; }).join('')}</div>
      <div class="row"><button data-act="rot">Rotate (R)</button><button data-act="auto">Random deploy</button><button data-act="clear">Clear</button></div>
      <div class="row" style="margin-top:8px"><button class="red big" data-act="ready" ${allPlaced(p) ? '' : 'disabled'}>Ready for battle</button></div>`;
    return;
  }
  if (S.phase === 'over') { L.innerHTML = `<h3>Armistice</h3><p>${esc(FACTIONS[S.winner].name)} has broken the enemy's industry. Every building is now revealed.</p><div class="row"><button class="red" data-act="newgame">New game</button></div>`; return; }
  const p = S.players[S.cur];
  if (!p.human || viewer !== p.i) { L.innerHTML = `<h3>Enemy turn</h3><p>${esc(FACTIONS[p.i].name)} is firing. Shells incoming on our sector.</p>`; return; }
  if (!S.ts) { L.innerHTML = `<h3>Overnight report</h3><p>The enemy shelled our sector during their turn. Watch where the shells land.</p>`; return; }
  const ts = S.ts; const c = planCost(ts.plan); const bat = batteries(p);
  const D = enemyOf(p);
  const ok = planOk(p, ts.plan);
  const heavyOk = bat - c.bat >= 1 && p.res.shells - c.shells >= 3;
  const flareOk = !ts.flare && canAfford(p, COST.flare);
  const rep = p.report;
  const dmg = p.buildings.filter(hurt);
  L.innerHTML = `<h3>Fire control</h3>
    ${ts.fired ? `<p>Salvo away. Order repairs or trucks, then end your turn.</p>` : `
    <p>Click the enemy sector or type a coordinate to plot shots. Your HQ field guns fire 2 free shells, every battery adds one more.</p>
    <div class="seg">
      <button data-act="mode" data-m="he" class="${ui.mode === 'he' ? 'on' : ''}">HE shell<small>1 shell</small></button>
      <button data-act="mode" data-m="heavy" class="${ui.mode === 'heavy' ? 'on' : ''}" ${heavyOk || ui.mode === 'heavy' ? '' : 'disabled'}>Heavy barrage<small>3 shells, + shape</small></button>
      <button data-act="mode" data-m="flare" class="${ui.mode === 'flare' ? 'on' : ''}" ${flareOk ? '' : 'disabled'}>Recon flare<small>2 coal, 3×3</small></button>
    </div>
    <div class="plan">${ts.plan.length ? ts.plan.map((s, i) => `<span class="pin">${coordName(s.c, s.r)} ${s.kind === 'heavy' ? 'heavy' : 'HE'}<button data-act="unplot" data-i="${i}" aria-label="Remove">✕</button></span>`).join('') : '<p>No targets plotted yet.</p>'}</div>
    <div class="cost">Field guns <b>${Math.min(c.he, FIELD)}/${FIELD}</b> · batteries <b>${c.bat}/${bat}</b> · shells <b>${c.shells}/${p.res.shells}</b></div>
    ${!ok ? '<p class="warn">Not enough guns or shells for this salvo.</p>' : ''}
    <div class="row"><button class="red big" data-act="fire" ${ts.plan.length && ok && !busy ? '' : 'disabled'}>Fire salvo (Enter)</button></div>`}
    <div class="row" style="margin-top:6px"><button data-act="end" ${busy ? 'disabled' : ''}>${ts.fired ? 'End turn' : 'End turn without firing'}</button></div>
    <h4>Logistics</h4>
    <div class="row"><button data-act="truck" ${canAfford(p, COST.truck) && p.res.trucks < MAX_TRUCKS && !busy ? '' : 'disabled'}>Build truck · 3 iron</button></div>
    ${dmg.length ? dmg.map(b => `<div class="row" style="margin-top:5px"><button data-act="repair" data-id="${b.id}" ${canRepair(b) && canAfford(p, COST.repair) && !busy ? '' : 'disabled'}>${canRepair(b) ? `Repair ${DEFS[b.type].name.toLowerCase()} (${intactN(b)}/${b.hit.length}) · 3 iron, 2 coal` : `${DEFS[b.type].name} beyond field repair`}</button></div>`).join('') : '<p>No damaged works to repair.</p>'}
    <p>Each building takes at most ${MAX_REPAIRS} section repairs.</p>
    ${rep ? `<h4>This turn's production</h4><div class="rep">
      <span>Mined</span><span>${rep.coalRaw} coal, ${rep.ironRaw} iron</span>
      <span>Hauled</span><span>${rep.hc + rep.hi} of ${rep.coalRaw + rep.ironRaw} <small>(trucks ${rep.truckCap}, rail ${rep.railCap})</small>${rep.lost ? ` <span class="warn">${rep.lost} left at the pithead</span>` : ''}</span>
      <span>Power</span><span>${rep.mw} MW from ${rep.burn} coal</span>
      <span>Shells</span><span>+${rep.shells} (${rep.batches} of ${rep.lines} lines ran)</span>
    </div>` : ''}`;
}
function pips(total, lost) { return `<span class="pips">${Array.from({ length: total }, (_, i) => `<i class="${i < lost ? 'x' : ''}"></i>`).join('')}</span>`; }
function renderRight() {
  const intel = $('intel'), own = $('own');
  if (!S || S.phase === 'menu' || S.phase === 'setup') { $('right').style.display = 'none'; return; }
  $('right').style.display = '';
  const v = me(); const E = enemyOf(v);
  intel.innerHTML = TARGETS.map(t => `<div><span>${DEFS[t].plural}</span>${pips(DEFS[t].count, knownKills(v, t))}</div>`).join('') + `<div><span>Hits / shots</span><b>${v.stats.hits} / ${v.stats.fired}</b></div>`;
  own.innerHTML = ORDER.map(t => { const bs = ofType(v, t); const tot = bs.reduce((s, b) => s + b.hit.length, 0); const lost = bs.reduce((s, b) => s + b.hit.filter(Boolean).length, 0); return `<div><span>${DEFS[t].plural}</span>${pips(tot, lost)}</div>`; }).join('');
  $('log').innerHTML = S.log.slice(0, 40).map(l => `<div class="${l.cls}"><em>Turn ${l.t}</em>${esc(l.text)}</div>`).join('');
}
function renderUI() { renderTop(); renderLeft(); renderRight(); setViewButtons(); $('bottom').style.display = S && S.phase !== 'menu' ? '' : 'none'; drawPlan(); }

/* ------------------------------------------------------------------ *
 * Screens
 * ------------------------------------------------------------------ */
function screen(html, cls = 'dim') { const s = $('screen'); s.className = 'show ' + cls; s.innerHTML = html; const f = s.querySelector('button'); if (f) f.focus({ preventScroll: true }); }
function hideScreen() { $('screen').className = ''; $('screen').innerHTML = ''; }
const RULES = `<div class="rules">
  <p><b>Goal.</b> Destroy every enemy <b>ammo factory, coal mine and iron mine</b>. Their sector is hidden: find their works by shelling coordinates, like a naval battle on land.</p>
  <p><b>Deploy.</b> Place 2 ammo factories (2×2), a power station (2×1), a rail yard (3×1), 2 coal and 2 iron mines on matching seams, 3 artillery batteries and a truck depot.</p>
  <p><b>Fire.</b> Each turn your HQ field guns fire 2 free HE shells. Every surviving battery adds a shot, costing 1 shell. A heavy barrage uses one battery and 3 shells to hit a + shape. A recon flare (2 coal) shows which of 9 tiles hold buildings.</p>
  <p><b>Industry.</b> Mines dig 3 a turn, but only what your trucks (2 each) and train (2 per rail section) can haul reaches the stockpile. The power station burns coal for 3 MW a section. Each factory line turns 1 coal, 1 iron and 2 MW into 2 shells.</p>
  <p><b>Hurt them where it counts.</b> Wreck the power station and their factories go cold. Hit batteries to silence guns, the rail yard and depot to starve their stockpile. Repair your own works with 3 iron and 2 coal per section, up to 2 sections per building.</p>
  <p><b>Controls.</b> Drag to rotate, right-drag to pan, scroll to zoom. R rotates while deploying, Enter fires, Tab switches sector.</p>
</div>`;
function showMenu() {
  screen(`<div class="card">
    <h1 class="title">Stratarium</h1>
    <p class="sub">A war of industry on the Western Front. Hide your works, find theirs, and shell the enemy's factories and mines into the mud.</p>
    <div class="modes">
      <div class="mode"><h3>Quick Match</h3><p>Fast-paced: a 10×10 grid and a battle over in minutes. Hide your mines and factories, then shell the enemy by coordinates. A Recruit fires half-blind, a Veteran hunts methodically, a Marshal also uses flares.</p>
        <div class="seg">${['Recruit', 'Veteran', 'Marshal'].map((n, i) => `<button data-act="diff" data-d="${i}" class="${(S?.diff ?? menuDiff) === i ? 'on' : ''}">${n}</button>`).join('')}</div>
        <button class="red big" data-act="start" data-mode="cpu">Take command</button>
        <button data-act="start" data-mode="pvp">Two players, hot seat</button></div>
      <div class="mode"><h3>Campaign</h3><p>The standard game against a CPU commander: big maps with rivers, roads, rails and bridges, upgrades, recon planes and an HQ to besiege.</p>
        <a class="btnlink" href="campaign.html">Open campaign</a></div>
      <div class="mode"><h3>Duel</h3><p>The campaign for two commanders, hot seat on one screen. Pass the device between turns while the other player looks away.</p>
        <a class="btnlink" href="campaign.html#duel">Start a duel</a></div>
    </div>
    ${resumeAvailable() ? '<div class="row" style="margin-top:12px"><button data-act="resume">Return to the current battle</button></div>' : ''}
    <details><summary>How to play</summary>${RULES}</details>
  </div>`, 'dim');
}
let menuDiff = 1;
function resumeAvailable() { return S && (S.phase === 'play' || S.phase === 'setup'); }
function curtain(pi, text, then) {
  screen(`<div class="card center"><p class="sub">${esc(text)}</p><h2 class="title fac${pi}" style="font-size:clamp(34px,6vw,60px)">${FACTIONS[pi].name}</h2><p class="sub">The other commander should look away now.</p><button class="red big" data-act="curtain">I'm ready</button></div>`, 'solid');
  curtainThen = then;
}
let curtainThen = null;
function showVictory() {
  const W = S.players[S.winner], L = S.players[1 - S.winner];
  const acc = p => p.stats.fired ? Math.round(100 * p.stats.hits / p.stats.fired) + '%' : '0%';
  const human = S.mode === 'cpu' ? (S.winner === 0 ? 'Victory' : 'Defeat') : 'Victory';
  screen(`<div class="card center">
    <h2 class="title" style="font-size:clamp(40px,8vw,76px)">${human}</h2>
    <p class="sub"><b class="fac${W.i}">${FACTIONS[W.i].name}</b> silenced the enemy's industry on turn ${S.turn}.</p>
    <div class="stats">
      <div><b>${W.stats.hits}/${W.stats.fired}</b><span>${FACTIONS[W.i].short} hits, ${acc(W)} accuracy</span></div>
      <div><b>${L.stats.hits}/${L.stats.fired}</b><span>${FACTIONS[L.i].short} hits, ${acc(L)} accuracy</span></div>
    </div>
    <div class="row"><button class="red big" data-act="newgame">New game</button><button class="big" data-act="viewfield">Survey the field</button></div>
  </div>`, 'dim');
}

/* ------------------------------------------------------------------ *
 * Flow
 * ------------------------------------------------------------------ */
function newDemo() {
  S = { phase: 'menu', mode: 'demo', diff: menuDiff, turn: 1, cur: 0, setupPlayer: 0, players: [newPlayer(0, false), newPlayer(1, false)], log: [], ts: null, winner: null };
  autoDeploy(S.players[0]); autoDeploy(S.players[1]);
  viewer = 'all'; rebuildBoard(0); rebuildBoard(1); applyVisibility(); renderUI();
}
function startGame(mode) {
  S = { phase: 'setup', mode, diff: menuDiff, turn: 1, cur: 0, setupPlayer: 0, players: [newPlayer(0, true), newPlayer(1, mode === 'pvp')], log: [], ts: null, winner: null };
  if (mode === 'cpu') { autoDeploy(S.players[1]); if (S.diff === 2) { S.players[1].res.trucks = 4; S.players[1].res.shells += 4; } }
  ui.sel = 'factory'; ui.rot = 0; ui.mode = 'he';
  rebuildBoard(0); rebuildBoard(1);
  if (mode === 'pvp') curtain(0, 'Deployment', () => beginSetup(0)); else { hideScreen(); beginSetup(0); }
}
function beginSetup(pi) {
  S.phase = 'setup'; S.setupPlayer = pi; viewer = pi; ui.sel = ORDER.find(t => remaining(S.players[pi], t) > 0) ?? null;
  applyVisibility(); renderUI(); flyTo('own'); saveStable();
  banner('Deploy your works', FACTIONS[pi].name);
}
function readySetup() {
  ghost.clear();
  if (S.mode === 'pvp' && S.setupPlayer === 0) { viewer = 'none'; applyVisibilityNone(); curtain(1, 'Deployment', () => beginSetup(1)); return; }
  S.phase = 'play'; S.cur = 0; S.turn = 1;
  log('The guns are ready. The war of industry begins.', 'info');
  if (S.mode === 'pvp') { viewer = 'none'; applyVisibilityNone(); curtain(0, `Turn 1`, () => startTurn()); } else startTurn();
}
function applyVisibilityNone() { for (const pi of [0, 1]) { boards[pi].structures.visible = false; boards[pi].intel.visible = true; } renderUI(); }
async function startTurn() {
  const p = S.players[S.cur];
  ui.mode = 'he'; ghost.clear();
  if (!p.human) return aiTurn();
  viewer = p.i; applyVisibility();
  // replay what landed on us during the enemy's turn (hot seat)
  if (S.mode === 'pvp' && p.incoming.length) {
    busy = true; renderUI();
    await flyTo('own', 1.1);
    banner('Enemy barrage', `${p.incoming.length} ${p.incoming.length === 1 ? 'shell' : 'shells'} landed on our sector`, true);
    await replayIncoming(p);
    await sleep(500);
  }
  p.incoming = [];
  p.report = economy(p);
  const r = p.report;
  log(`Production: ${r.coalRaw + r.ironRaw} dug, ${r.hc + r.hi} hauled, ${r.mw} MW, +${r.shells} shells.`, 'eco');
  S.ts = { plan: [], fired: false, flare: false };
  busy = false;
  resumeTurn();
}
function resumeTurn() {
  const p = S.players[S.cur]; viewer = p.i; busy = false; applyVisibility();
  if (S.ts && S.ts.fired) flyTo('own'); else flyTo('enemy');
  renderUI(); refreshTrucks(p.i); saveStable();
}
async function replayIncoming(p) {
  const A = enemyOf(p);
  const proms = p.incoming.map((s, i) => sleep(i * 280).then(() => {
    const to = tileWorld(p.i, s.c, s.r); const from = hqPos(A.i).setY(2);
    return launch(from, to, { dur: 1.9, height: 18, onImpact: () => explode(to, 1, s.res === 'hit') });
  }));
  await Promise.all(proms);
  for (const s of p.incoming) if (s.res === 'hit') log(`Enemy shell hit our ${DEFS[s.type].name.toLowerCase()} at ${coordName(s.c, s.r)}${s.destroyed ? ', and it was destroyed' : ''}.`, s.destroyed ? 'bad' : 'hit');
  renderUI();
}
function gunsFor(A) { // world positions + gun objects available to attacker A
  const list = [{ pos: hqPos(A.i).add(new THREE.Vector3(0, 1.2, -sideOf(A.i) * 2.6)), gun: boards[A.i].fieldGun, field: true }];
  for (const b of ofType(A, 'battery').filter(b => !dead(b))) { const v = boards[A.i].vis.get(b.id); list.push({ pos: footCenter(A.i, b.tiles).setY(1), gun: v?.g.userData.gun, b }); }
  return list;
}
async function runSalvo(A, plan) {
  const D = enemyOf(A); const guns = gunsFor(A); const results = [];
  const c = planCost(plan); A.res.shells -= c.shells;
  let bi = 1; let fieldUsed = 0; const shots = [];
  for (const s of plan) {
    let g;
    if (s.kind === 'he' && fieldUsed < FIELD) { g = guns[0]; fieldUsed++; } else { g = guns[bi++] || guns[0]; }
    const visibleGun = boards[A.i].structures.visible;
    const origin = visibleGun ? g.pos.clone() : hqPos(A.i).setY(3);
    const tiles = s.kind === 'heavy' ? plusTiles(s.c, s.r) : [[s.c, s.r]];
    shots.push({ g: visibleGun ? g : null, origin, tiles, kind: s.kind });
  }
  let delay = 0; const proms = [];
  for (const sh of shots) {
    sh.tiles.forEach(([x, y], j) => {
      const d = delay + j * 170;
      proms.push(sleep(d).then(() => {
        if (j === 0 || sh.kind === 'heavy') { if (sh.g) { muzzle(sh.origin.clone().setY(sh.origin.y + .5), new THREE.Vector3(0, .5, -sideOf(A.i))); gunRecoil(sh.g.gun); } boom(.35, 1200, .7); }
        const to = tileWorld(D.i, x, y);
        return launch(sh.origin, to, { dur: 1.6 + rnd(.2), height: 16 + rnd(4), onImpact: () => {
          const res = strike(A, D, x, y); if (res.res === 'dupe') { explode(to, .8, false); return; }
          results.push(res);
          explode(to, sh.kind === 'heavy' ? 1.2 : 1, res.res === 'hit');
          addCrater(D.i, x, y, sh.kind === 'heavy' ? 1.15 : 1);
          if (res.res === 'hit') { setFire(D.i, x, y, true); refreshBuilding(D.i, res.b); if (res.destroyed) { refreshTrucks(D.i); } }
          setMark(D.i, x, y);
        } });
      }));
    });
    delay += sh.kind === 'heavy' ? 900 : 380;
  }
  await Promise.all(proms);
  return results;
}
function reportResults(A, results, perspective) {
  const D = enemyOf(A); const hits = results.filter(r => r.res === 'hit'); const kills = hits.filter(r => r.destroyed);
  const mine = perspective === A.i;
  for (const r of hits) {
    const nm = DEFS[r.type].name.toLowerCase();
    if (mine) log(r.destroyed ? `${coordName(r.c, r.r)}: direct hit, enemy ${nm} destroyed!` : `${coordName(r.c, r.r)}: hit on an enemy ${nm}.`, r.destroyed ? 'kill' : 'hit');
    else log(r.destroyed ? `Our ${nm} at ${coordName(r.c, r.r)} has been destroyed.` : `Enemy shell hit our ${nm} at ${coordName(r.c, r.r)}.`, r.destroyed ? 'bad' : 'hit');
  }
  const misses = results.length - hits.length;
  if (mine && misses) log(`${misses} shell${misses > 1 ? 's' : ''} fell in empty mud.`, '');
  if (kills.length) banner(mine ? `${DEFS[kills[0].type].name} destroyed` : `We lost ${an(DEFS[kills[0].type].name.toLowerCase())}`, kills.length > 1 ? `and ${kills.length - 1} more` : (mine ? 'The enemy line burns' : 'Repair what you can'), !mine);
  else if (hits.length) banner(mine ? `${hits.length} direct hit${hits.length > 1 ? 's' : ''}` : `${hits.length} hit${hits.length > 1 ? 's' : ''} on our works`, mine ? DEFS[hits[0].type].name : '', !mine, 1500);
  else if (mine) banner('All shells missed', 'Nothing but mud', false, 1300);
  else banner('Enemy shells missed', 'Our works stand', false, 1300);
}
async function fireSalvo() {
  if (busy || !S.ts || S.ts.fired) return;
  const A = S.players[S.cur]; const plan = S.ts.plan.slice();
  if (!plan.length || !planOk(A, plan)) return;
  busy = true; S.ts.plan = []; renderUI();
  if (curView !== 'enemy') await flyTo('enemy', .8);
  const results = await runSalvo(A, plan);
  S.ts.fired = true;
  reportResults(A, results, A.i);
  await sleep(700);
  busy = false;
  if (defeated(enemyOf(A))) return victory(A.i);
  renderUI(); saveStable();
}
function endTurn() {
  if (busy || S.phase !== 'play') return;
  const next = 1 - S.cur;
  S.cur = next; if (next === 0) S.turn++;
  S.ts = null; ui.mode = 'he'; planGroup.clear(); cursor.visible = false;
  if (S.mode === 'pvp') { viewer = 'none'; applyVisibilityNone(); saveStable(); curtain(next, `Turn ${S.turn}`, () => startTurn()); }
  else startTurn();
}
async function aiTurn() {
  busy = true; const A = S.players[S.cur]; const D = enemyOf(A);
  viewer = D.i; applyVisibility(); renderUI();
  await flyTo('own', 1.1);
  A.incoming = [];
  A.report = economy(A);
  const acts = aiOrders(A);
  for (const a of acts) if (a.kind === 'repair') { const [c, r] = a.t; setFire(A.i, c, r, false); setMark(A.i, c, r); refreshBuilding(A.i, a.b); }
  if (acts.some(a => a.kind === 'repair')) log('Enemy repair crews are rebuilding damaged works.', 'info');
  const { plan, flare } = aiPlan(A);
  if (flare && canAfford(A, COST.flare)) { pay(A, COST.flare); doFlareState(A, flare[0], flare[1]); }
  banner('Incoming!', `${FACTIONS[A.i].name} opens fire`, true, 1400);
  await sleep(600);
  const results = await runSalvo(A, plan);
  D.incoming = [];
  reportResults(A, results, D.i);
  renderUI();
  await sleep(1300);
  busy = false;
  if (defeated(D)) return victory(A.i);
  S.cur = D.i; S.turn++;
  startTurn();
}
function doFlareState(A, c, r) {
  const D = enemyOf(A); const occ = occMap(D); const out = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const x = c + dx, y = r + dy; if (!inB(x, y) || A.shots[K(x, y)]) continue; A.flares[K(x, y)] = !!occ[K(x, y)]; out.push([x, y]); }
  return out;
}
async function fireFlare(c, r) {
  const A = S.players[S.cur]; if (S.ts.flare || !canAfford(A, COST.flare) || busy) return;
  busy = true; pay(A, COST.flare); S.ts.flare = true; ui.mode = 'he'; renderUI();
  const D = enemyOf(A); const to = tileWorld(D.i, c, r, 9);
  boom(.3, 1500, .5);
  await launch(hqPos(A.i).setY(2), to, { dur: 1.4, height: 6, trail: true, flare: true });
  const light = flashLights[0]; const st = performance.now();
  await new Promise(res => { const tick = () => { const t = (performance.now() - st) / 1800; if (t >= 1) { light.intensity = 0; return res(); } light.color.set(0xfff4d8); light.position.set(to.x, 9 - t * 5, to.z); light.intensity = 140 * (1 - t * .4); light.distance = 30; light.userData.decay = 0; spawn('flare', light.position, 1); requestAnimationFrame(tick); }; tick(); });
  light.distance = 22;
  const tiles = doFlareState(A, c, r); tiles.forEach(([x, y]) => setMark(D.i, x, y));
  const found = tiles.filter(([x, y]) => A.flares[K(x, y)]).length;
  log(`Recon flare over ${coordName(c, r)}: ${found} of ${tiles.length} tiles ${found === 1 ? 'shows' : 'show'} enemy works.`, 'info');
  banner('Flare report', found ? `${found} ${found === 1 ? 'tile holds' : 'tiles hold'} enemy works` : 'The ground is empty', false, 1500);
  busy = false; renderUI(); saveStable();
}
function victory(wi) {
  S.phase = 'over'; S.winner = wi; viewer = 'all';
  log(`${FACTIONS[wi].name} wins the war of industry.`, 'kill');
  applyVisibility(); renderUI(); flyTo('over', 2);
  rebuildBoard(0); rebuildBoard(1); applyVisibility();
  setTimeout(showVictory, 1600); saveStable();
}

/* ------------------------------------------------------------------ *
 * Input
 * ------------------------------------------------------------------ */
const ray = new THREE.Raycaster(); const ndc = new THREE.Vector2(); const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0); const hitP = new THREE.Vector3();
function pick(ev) {
  const r = canvas.getBoundingClientRect(); ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera); if (!ray.ray.intersectPlane(plane, hitP)) return null;
  return worldTile(hitP.x, hitP.z);
}
let down = null;
canvas.addEventListener('pointerdown', e => { audio(); down = { x: e.clientX, y: e.clientY }; });
canvas.addEventListener('pointermove', e => { const t = pick(e); ui.hover = t; updateHover(e); });
canvas.addEventListener('pointerleave', () => { ui.hover = null; $('tip').style.display = 'none'; cursor.visible = false; ghost.clear(); });
canvas.addEventListener('pointerup', e => {
  if (!down) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y); down = null;
  if (moved > 7 || e.button !== 0) return;
  const t = pick(e); if (t) tileClick(t);
});
function updateHover(e) {
  const t = ui.hover; const tip = $('tip');
  cursor.visible = false; ghost.clear(); tip.style.display = 'none';
  if (!S || !t || busy) return;
  if (S.phase === 'setup' && t.pi === S.setupPlayer) {
    if (ui.sel) drawGhost(t.pi, ui.sel, t.c, t.r, ui.rot);
    const p = S.players[t.pi]; const b = occMap(p)[K(t.c, t.r)]; const dep = p.deposits[K(t.c, t.r)];
    tip.textContent = `${coordName(t.c, t.r)}${b ? ' · ' + DEFS[b.type].name : ''}${dep ? ' · ' + dep + ' seam' : ''}`;
  } else if (S.phase === 'play' && S.ts && viewer === S.cur && t.pi !== S.cur) {
    const A = S.players[S.cur]; const s = A.shots[K(t.c, t.r)]; const fl = A.flares[K(t.c, t.r)];
    if (!S.ts.fired || ui.mode === 'flare') { cursor.visible = true; cursor.position.copy(tileWorld(t.pi, t.c, t.r)); const sc = ui.mode === 'flare' ? 3 : ui.mode === 'heavy' ? 1.6 : 1; cursor.scale.set(sc, 1, sc); cursor.userData.ring.material.color.set(ui.mode === 'flare' ? 0xffd36b : 0xff4a2a); }
    tip.textContent = `${coordName(t.c, t.r)} · ${s ? (s.res === 'miss' ? 'shelled, empty' : (s.sunk ? 'destroyed ' : 'hit: ') + DEFS[s.type].name.toLowerCase()) : fl === true ? 'flare: works spotted' : fl === false ? 'flare: empty' : 'unknown'}`;
  } else if (S.phase !== 'menu') {
    const p = S.players[t.pi]; const own = viewer === t.pi || viewer === 'all' || S.phase === 'over';
    const b = own ? occMap(p)[K(t.c, t.r)] : null; tip.textContent = `${coordName(t.c, t.r)}${b ? ' · ' + DEFS[b.type].name + (dead(b) ? ' (destroyed)' : hurt(b) ? ' (damaged)' : '') : ''}`;
  } else return;
  tip.style.display = 'block'; tip.style.left = (e.clientX + 16) + 'px'; tip.style.top = (e.clientY + 12) + 'px';
}
function tileClick(t) {
  if (!S || busy) return;
  if (S.phase === 'setup') {
    if (t.pi !== S.setupPlayer) return;
    const p = S.players[t.pi]; const existing = occMap(p)[K(t.c, t.r)];
    if (existing && (!ui.sel || !canPlace(p, ui.sel, t.c, t.r, ui.rot))) { // pick it up
      p.buildings.splice(p.buildings.indexOf(existing), 1); ui.sel = existing.type; ui.rot = existing.rot; click();
      rebuildBoard(t.pi); applyVisibility(); renderUI(); drawGhost(t.pi, ui.sel, t.c, t.r, ui.rot); return;
    }
    if (!ui.sel) return;
    if (!canPlace(p, ui.sel, t.c, t.r, ui.rot)) { const d = DEFS[ui.sel]; banner(d.dep ? `Needs ${an(d.dep)} seam` : 'No room there', '', true, 1000); return; }
    const b = place(p, ui.sel, t.c, t.r, ui.rot); addBuildingVisual(t.pi, b); click(); boom(.25, 300, .4);
    const pos = footCenter(t.pi, b.tiles); for (let i = 0; i < 10; i++) spawn('dust', pos.clone().setY(.2), 2);
    if (remaining(p, ui.sel) <= 0) ui.sel = ORDER.find(x => remaining(p, x) > 0) ?? null;
    applyVisibility(); renderUI(); ghost.clear(); saveStable();
    return;
  }
  if (S.phase === 'play' && S.ts && viewer === S.cur && t.pi !== S.cur) plot(t.c, t.r);
}
function plot(c, r) {
  const A = S.players[S.cur]; const ts = S.ts;
  if (ui.mode === 'flare') { if (!ts.flare) fireFlare(c, r); return; }
  if (ts.fired) { banner('Guns are reloading', 'End your turn', false, 1000); return; }
  const i = ts.plan.findIndex(s => s.c === c && s.r === r);
  if (i >= 0) { ts.plan.splice(i, 1); click(); renderUI(); return; }
  if (ui.mode === 'he' && A.shots[K(c, r)]) { banner('Already shelled', coordName(c, r), false, 900); return; }
  if (ui.mode === 'heavy' && plusTiles(c, r).every(([x, y]) => A.shots[K(x, y)])) { banner('Already shelled', coordName(c, r), false, 900); return; }
  const next = [...ts.plan, { c, r, kind: ui.mode }];
  if (!planOk(A, next)) { banner(ui.mode === 'heavy' ? 'Not enough shells' : 'All guns assigned', 'Fire the salvo or remove a target', true, 1200); return; }
  ts.plan = next; click();
  if (ui.mode === 'heavy') ui.mode = 'he';
  renderUI();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return; audio();
  const act = b.dataset.act;
  const p = S && S.players[S.cur];
  switch (act) {
    case 'sel': ui.sel = b.dataset.t; renderLeft(); break;
    case 'rot': ui.rot ^= 1; renderLeft(); break;
    case 'auto': { const sp = S.players[S.setupPlayer]; if (allPlaced(sp)) autoDeploy(sp); else finishDeploy(sp); rebuildBoard(sp.i); ui.sel = null; applyVisibility(); renderUI(); saveStable(); break; }
    case 'clear': { const sp = S.players[S.setupPlayer]; sp.buildings = []; rebuildBoard(sp.i); ui.sel = 'factory'; applyVisibility(); renderUI(); break; }
    case 'ready': if (allPlaced(S.players[S.setupPlayer])) readySetup(); break;
    case 'mode': ui.mode = b.dataset.m; renderLeft(); break;
    case 'unplot': S.ts.plan.splice(+b.dataset.i, 1); renderUI(); break;
    case 'fire': fireSalvo(); break;
    case 'end': endTurn(); break;
    case 'truck': if (canAfford(p, COST.truck) && p.res.trucks < MAX_TRUCKS) { pay(p, COST.truck); p.res.trucks++; refreshTrucks(p.i); log(`A new truck joins the convoy (${p.res.trucks} trucks).`, 'eco'); click(); renderUI(); saveStable(); } break;
    case 'repair': { const bb = p.buildings.find(x => x.id === +b.dataset.id); if (bb && canAfford(p, COST.repair)) { const t = repairOne(p, bb); if (t) { setFire(p.i, t[0], t[1], false); setMark(p.i, t[0], t[1]); refreshBuilding(p.i, bb); log(`Repair crews restored a section of our ${DEFS[bb.type].name.toLowerCase()} at ${coordName(t[0], t[1])}.`, 'eco'); const pos = tileWorld(p.i, t[0], t[1]); for (let i = 0; i < 8; i++) spawn('dust', pos.clone().setY(.3), 2); click(); renderUI(); saveStable(); } } break; }
    case 'diff': menuDiff = +b.dataset.d; b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); break;
    case 'start': startGame(b.dataset.mode); break;
    case 'resume': hideScreen(); break;
    case 'curtain': { hideScreen(); const f = curtainThen; curtainThen = null; if (f) f(); break; }
    case 'newgame': hideScreen(); newDemo(); showMenu(); menuSpin = true; break;
    case 'viewfield': hideScreen(); break;
  }
});
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => { if (!camAnim) flyTo(b.dataset.view, 1); setViewButtons(); });
$('btnMenu').addEventListener('click', () => { if (busy) return; showMenu(); });
$('btnSnd').addEventListener('click', () => { audio(); muted = !muted; $('btnSnd').textContent = muted ? 'Sound off' : 'Sound on'; });
$('btnLog').addEventListener('click', () => $('right').classList.toggle('open'));
$('left').addEventListener('click', e => { if (e.target.tagName === 'H3' && innerWidth <= 620) $('left').classList.toggle('min'); });
function coordGo() {
  const v = $('coord').value.trim().toUpperCase(); const m = v.match(/^([A-J])\s*(10|[1-9])$/);
  if (!m) { banner('Use a letter and a number', 'For example C7', true, 1100); return; }
  if (S && S.phase === 'play' && S.ts && viewer === S.cur) { plot(COLS.indexOf(m[1]), +m[2] - 1); $('coord').value = ''; }
}
$('coordGo').addEventListener('click', coordGo);
$('coord').addEventListener('keydown', e => { if (e.key === 'Enter') { e.stopPropagation(); coordGo(); } });
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  if (!S) return;
  if ((e.key === 'r' || e.key === 'R') && S.phase === 'setup') { ui.rot ^= 1; renderLeft(); if (ui.hover) drawGhost(ui.hover.pi, ui.sel, ui.hover.c, ui.hover.r, ui.rot); }
  if (e.key === 'Enter' && S.phase === 'play' && !$('screen').classList.contains('show')) fireSalvo();
  if (e.key === 'Tab' && S.phase !== 'menu' && !$('screen').classList.contains('show')) { e.preventDefault(); flyTo(curView === 'enemy' ? 'own' : 'enemy', .9); setViewButtons(); }
  if (e.key === 'Escape') { ui.mode = 'he'; renderLeft(); }
});

/* ------------------------------------------------------------------ *
 * Loop
 * ------------------------------------------------------------------ */
const clock = new THREE.Clock(); let elapsed = 0;
const tmpV = new THREE.Vector3();
function frame() {
  const dt = Math.min(.05, clock.getDelta()); elapsed += dt;
  if (camAnim) {
    camAnim.t += dt; const t = Math.min(1, camAnim.t / camAnim.dur); const e = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    camera.position.lerpVectors(camAnim.p0, camAnim.p1, e); controls.target.lerpVectors(camAnim.t0, camAnim.t1, e);
    if (t >= 1) { const r = camAnim.res; camAnim = null; r(); setViewButtons(); }
  } else if (menuSpin) {
    const a = elapsed * .05; const r = 70; camera.position.set(Math.sin(a) * r, 46, Math.cos(a) * r); controls.target.set(0, 0, 0);
  }
  controls.enabled = !camAnim && !menuSpin;
  controls.update();
  if (shake > 0) { camera.position.add(tmpV.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(shake * .35)); shake = Math.max(0, shake - dt * 2.2); }
  for (const l of flashLights) if (l.userData.decay) { l.intensity = Math.max(0, l.intensity - l.userData.decay * dt * 4); if (l.intensity <= 0) l.userData.decay = 0; }
  updateEmitters(dt); updateParticles(dt);
  for (const bd of boards) {
    for (const t of bd.trucks) {
      const n = t.route.length - 1; t.t = (t.t + dt * t.speed) % n; const i = Math.floor(t.t), f = t.t - i;
      const a = t.route[i], b = t.route[i + 1]; t.m.position.lerpVectors(a, b, f); t.m.position.y = .02;
      t.m.rotation.y = Math.atan2(b.x - a.x, b.z - a.z) + Math.PI;
      if (bd.structures.visible && Math.random() < dt * 3) spawn('dust', t.m.position.clone().setY(.2), .8);
    }
    for (const v of bd.vis.values()) {
      const u = v.g.userData;
      if (u.train && !dead(v.b)) { const x = Math.sin(elapsed * .35 + v.b.id) * 1.2; u.train.position.x = x; const e = v.em.find(e => e.tag === 'train'); if (e) e.pos.copy(tmpV.set(x - .4, 1.1, -.2).applyAxisAngle(new THREE.Vector3(0, 1, 0), v.root.rotation.y).add(v.root.position)); }
      if (u.wheel) u.wheel.rotation.x += dt * 1.5;
      if (u.gun && u.gun.userData.recoil) { const g = u.gun.userData; g.recoil = Math.max(0, g.recoil - dt * 2.5); g.barrel.position.z = -.55 + g.recoil * .35; }
    }
    if (bd.intel.visible) for (const m of bd.mist) { m.userData.ph += dt * .08; m.position.x += Math.sin(m.userData.ph) * dt * .4; m.material.opacity = .16 + Math.sin(m.userData.ph * 1.7) * .06; }
    const fp = bd.flag.geometry.attributes.position; for (let i = 0; i < fp.count; i++) { const x = fp.getX(i); fp.setZ(i, Math.sin(elapsed * 4 + x * 3) * .12 * (x + .8)); } fp.needsUpdate = true;
    const fg = bd.fieldGun.userData; if (fg.recoil) { fg.recoil = Math.max(0, fg.recoil - dt * 2.5); fg.barrel.position.z = -.55 + fg.recoil * .35; }
  }
  if (cursor.visible) cursor.userData.ring.rotation.y += dt;
  // a distant rumble now and then
  if (S && S.phase === 'play' && Math.random() < dt * .08) { const x = rnd(-60, 60), z = rnd(-6, 6) + (Math.random() < .5 ? 60 : -60); flashAt(new THREE.Vector3(x, 4, z), 12, 0xffa050); boom(.12, 220, 2.2); }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

/* ------------------------------------------------------------------ *
 * Boot (restores a game in progress across page reloads)
 * ------------------------------------------------------------------ */
function boot(data) {
  $('loading').remove();
  if (data && data.S && data.S.players && (data.S.phase === 'play' || data.S.phase === 'setup')) {
    S = data.S; menuDiff = S.diff ?? 1;
    rebuildBoard(0); rebuildBoard(1);
    if (S.phase === 'setup') { if (S.mode === 'pvp') { viewer = 'none'; applyVisibilityNone(); curtain(S.setupPlayer, 'Deployment', () => beginSetup(S.setupPlayer)); } else beginSetup(S.setupPlayer); }
    else if (!S.players[S.cur].human) startTurn();
    else if (S.mode === 'pvp') { viewer = 'none'; applyVisibilityNone(); curtain(S.cur, `Turn ${S.turn}`, () => S.ts ? resumeTurn() : startTurn()); }
    else S.ts ? resumeTurn() : startTurn();
  } else { newDemo(); menuSpin = true; showMenu(); }
  requestAnimationFrame(frame);
}
window.claude?.hot?.snapshot?.(() => lastStable ? { S: JSON.parse(lastStable) } : {});
if (window.claude?.hot?.ready) window.claude.hot.ready(boot); else boot(window.claude?.hot?.data ?? {});

// test hook
window.__strat = { get S() { return S; }, set S(v) { S = v; }, newPlayer, strike, defeated, aiOrders, density, planOk, runSalvo, setViewer: v => { viewer = v; applyVisibility(); }, startGame, autoDeploy, readySetup, fireSalvo, endTurn, plot, aiPlan, economy, get busy() { return busy; }, set viewer(v) { viewer = v; }, flyTo, ui };
