// Stratarium campaign: rules, economy, logistics, combat and the CPU commander.
// Pure logic on plain JSON state, no DOM or 3D, so it can be simulated headless.

export const MAPS = {
  20: { rivers: 1, seams: 5, scatter: .3, zone: 3, fuzz: 2, mob: 3, start: { coal: 30, iron: 70, shells: 6, heavy: 0 } },
  30: { rivers: 2, seams: 8, scatter: .4, zone: 4, fuzz: 3, mob: 3, start: { coal: 40, iron: 100, shells: 8, heavy: 0 } },
  40: { rivers: 2, seams: 11, scatter: .5, zone: 5, fuzz: 3, mob: 4, start: { coal: 50, iron: 130, shells: 10, heavy: 0 } },
};
export const SIZE_NAMES = ['Small', 'Medium', 'Large'];
// sizes: footprints per size; cost per size; time: turns to build
export const BT = {
  hq:       { name: 'Headquarters', sizes: [[3, 3]], cost: [{}], time: [0], info: 'Everything your base produces passes through here. Lose it and you lose the war.' },
  coal:     { name: 'Coal mine', sizes: [[1, 1], [2, 2]], cost: [{ iron: 6 }, { iron: 14, coal: 4 }], time: [1, 2], seam: 'coal', info: 'Digs 3 coal a turn for every coal seam it covers.' },
  iron:     { name: 'Iron mine', sizes: [[1, 1], [2, 2]], cost: [{ iron: 6 }, { iron: 14, coal: 4 }], time: [1, 2], seam: 'iron', info: 'Digs 3 iron a turn for every iron seam it covers.' },
  power:    { name: 'Power station', sizes: [[2, 1], [2, 2], [3, 2]], cost: [{ iron: 10, coal: 2 }, { iron: 18, coal: 4 }, { iron: 28, coal: 6 }], time: [1, 2, 3], out: [4, 9, 15], info: 'Burns 1 coal for every 3 MW it makes.' },
  factory:  { name: 'Ammo factory', sizes: [[2, 2], [3, 2], [3, 3]], cost: [{ iron: 14, coal: 4 }, { iron: 24, coal: 6 }, { iron: 36, coal: 10 }], time: [1, 2, 3], lines: [2, 3, 5], info: 'Each line turns 1 coal, 1 iron and 2 MW into 1 shell a turn. Shells wait at the factory until you collect them, and a hit destroys some of them. From level 2 it can make heavy shells instead.' },
  battery:  { name: 'Artillery battery', sizes: [[1, 1]], cost: [{ iron: 8, coal: 2 }], time: [1], info: 'Fires one HE shell per level each turn. Needs a supply route.' },
  siege:    { name: 'Siege howitzer', sizes: [[2, 2]], cost: [{ iron: 34, coal: 10 }], time: [3], info: 'Fires heavy shells (4 damage) that crack concrete. The only gun that can break an HQ.' },
  depot:    { name: 'Truck depot', sizes: [[2, 1]], cost: [{ iron: 8 }], time: [1], info: '4 trucks per level. Trucks carry 3 loads a turn on short roads, less on long ones.' },
  station:  { name: 'Rail station', sizes: [[3, 1]], cost: [{ iron: 16, coal: 4 }], time: [2], info: 'Runs a train that hauls 8 loads per level along its rail line, however long.' },
  airfield: { name: 'Airfield', sizes: [[3, 2]], cost: [{ iron: 20, coal: 6 }], time: [2], info: 'One recon flight per level each turn (1 coal of fuel each).' },
};
export const BUILD_ORDER = ['coal', 'iron', 'power', 'factory', 'depot', 'station', 'battery', 'airfield', 'siege'];
export const FITS = {
  camo: { name: 'Camouflage', info: 'Hidden from recon planes.', cost: { iron: 6, coal: 2 } },
  armour: { name: 'Armour', info: 'Every section takes two hits.', cost: { iron: 10 } },
  eff: { name: 'Efficiency', info: '+25% output.', cost: { iron: 8, coal: 2 } },
};
export const NET_COST = { road: { iron: 1 }, rail: { iron: 2 }, bridge: { iron: 4 } };
export const REPAIR = { section: { iron: 3, coal: 1 } };
export const HQ_MAX = { sand: 6, conc: 12, core: 10 };
export const HQ_FORTIFY = { sand: { cost: { iron: 3, coal: 1 }, amount: 3 }, conc: { cost: { iron: 6, coal: 3 }, amount: 2 }, core: { cost: { iron: 10, coal: 5 }, amount: 1 } };
export const FIELD_SHOTS = 2;
export const FORAGE = { coal: 2, iron: 2 };
export const HQ_TRUCKS = 3; // the HQ motor pool always runs a couple of trucks
export const SPOT_TURNS = 2;
export const MAX_LEVEL = 3;

export const K = (c, r) => c + ',' + r;
export const unK = k => k.split(',').map(Number);
const rnd = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
const ri = n => Math.floor(Math.random() * n);
export const COLS = i => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
export const coordName = (c, r) => COLS(c) + (r + 1);
export const parseCoord = (txt, size) => { const m = String(txt).trim().toUpperCase().match(/^([A-Z]{1,2})\s*(\d{1,2})$/); if (!m) return null; let c = 0; for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64); c--; const r = +m[2] - 1; return c >= 0 && c < size && r >= 0 && r < size ? [c, r] : null; };
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function canAfford(p, cost) { return Object.entries(cost).every(([k, v]) => (p.res[k] || 0) >= v); }
export function pay(p, cost) { for (const [k, v] of Object.entries(cost)) p.res[k] -= v; }
export const costText = cost => Object.entries(cost).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(', ') || 'free';
export const scaleCost = (cost, f) => Object.fromEntries(Object.entries(cost).map(([k, v]) => [k, Math.ceil(v * f)]));

/* ---------------- map ---------------- */
export function makeMap(size) {
  const M = MAPS[size]; const water = new Array(size * size).fill(0);
  for (let i = 0; i < M.rivers; i++) {
    // rivers cross the sector side to side, kept away from the front row so the HQ can sit anywhere behind
    const band = M.rivers === 1 ? [0.35, 0.75] : i === 0 ? [0.22, 0.45] : [0.6, 0.85];
    let r = Math.floor(size * rnd(band[0], band[1]));
    for (let c = 0; c < size; c++) {
      water[r * size + c] = 1;
      if (Math.random() < .35 && c < size - 1) { const nr = Math.max(2, Math.min(size - 3, r + (Math.random() < .5 ? -1 : 1))); water[nr * size + c] = 1; r = nr; }
    }
  }
  const seams = {};
  const free = (c, r) => c >= 0 && r >= 0 && c < size && r < size && !water[r * size + c] && !seams[K(c, r)];
  for (const kind of ['coal', 'iron']) for (let s = 0; s < M.seams; s++) {
    let c, r, t = 0; do { c = ri(size); r = 1 + ri(size - 1); t++; } while (!free(c, r) && t < 200);
    if (!free(c, r)) continue;
    seams[K(c, r)] = kind; const extra = ri(3);
    for (let e = 0; e < extra; e++) { const [dx, dy] = N4[ri(4)]; if (free(c + dx, r + dy)) seams[K(c + dx, r + dy)] = kind; }
  }
  return { size, water, seams };
}
export const isWater = (p, c, r) => !!p.map.water[r * p.map.size + c];
export const inB = (p, c, r) => c >= 0 && r >= 0 && c < p.map.size && r < p.map.size;

/* ---------------- players & buildings ---------------- */
export function newPlayer(i, human, size) {
  const M = MAPS[size];
  return { i, human, map: makeMap(size), b: [], nextId: 1, net: {}, res: { ...M.start }, shots: {}, intel: { roads: {}, blobs: [], spots: [], hq: null }, stats: { fired: 0, hits: 0, flights: 0 }, report: null, incoming: [], mw: 0, ai: {} };
}
export function footprint(type, si, c, r, rot) { const [w0, h0] = BT[type].sizes[si]; const w = rot ? h0 : w0, h = rot ? w0 : h0; const t = []; for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) t.push([c + i, r + j]); return { w, h, tiles: t }; }
export function occMap(p) { const m = {}; for (const b of p.b) for (const [c, r] of b.tiles) m[K(c, r)] = b; return m; }
export function placeCheck(p, type, si, c, r, rot) {
  const { tiles } = footprint(type, si, c, r, rot); const occ = occMap(p); let seams = 0;
  for (const [x, y] of tiles) {
    if (!inB(p, x, y)) return { ok: false, why: 'Off the map' };
    if (isWater(p, x, y)) return { ok: false, why: 'Cannot build on the river' };
    if (occ[K(x, y)]) return { ok: false, why: 'Something is already there' };
    if (p.net[K(x, y)]) return { ok: false, why: 'Clear the road or rail first' };
    if (BT[type].seam && p.map.seams[K(x, y)] === BT[type].seam) seams++;
  }
  if (BT[type].seam && !seams) return { ok: false, why: `Needs at least one ${BT[type].seam} seam` };
  if (type === 'hq' && p.b.some(b => b.type === 'hq')) return { ok: false, why: 'You already have an HQ' };
  if (type !== 'hq' && !p.b.some(b => b.type === 'hq')) return { ok: false, why: 'Place your HQ first' };
  return { ok: true, seams, tiles };
}
export function addBuilding(p, type, si, c, r, rot, free = false) {
  const chk = placeCheck(p, type, si, c, r, rot); if (!chk.ok) return null;
  const cost = BT[type].cost[si]; if (!free) { if (!canAfford(p, cost)) return null; pay(p, cost); }
  const { w, h, tiles } = footprint(type, si, c, r, rot);
  const b = { id: p.nextId++, type, si, c, r, rot: rot ? 1 : 0, w, h, tiles, hp: tiles.map(() => 1), lvl: 1, fit: null, mode: 'he', build: BT[type].time[si], seams: chk.seams || 0 };
  if (type === 'hq') { b.hq = { ...HQ_MAX }; b.build = 0; }
  p.b.push(b); return b;
}
export const hqOf = p => p.b.find(b => b.type === 'hq');
export const maxHp = b => b.fit === 'armour' ? 2 : 1;
export function health(b) { if (b.type === 'hq') { const h = b.hq; return (h.sand + h.conc + h.core) / (HQ_MAX.sand + HQ_MAX.conc + HQ_MAX.core); } return b.hp.reduce((s, v) => s + v, 0) / (b.hp.length * maxHp(b)); }
export const dead = b => b.type === 'hq' ? b.hq.core <= 0 : b.hp.every(v => v <= 0);
export const hurt = b => b.type === 'hq' ? (b.hq.sand < HQ_MAX.sand || b.hq.conc < HQ_MAX.conc || b.hq.core < HQ_MAX.core) : b.hp.some((v) => v < maxHp(b));
export const ready = b => b.build <= 0 && !dead(b);
export const lvlMult = b => 1 + .5 * (b.lvl - 1);
export const effMult = b => b.fit === 'eff' ? 1.25 : 1;
export const upgradeCost = b => scaleCost(BT[b.type].cost[b.si], b.lvl);
export function demolish(p, b) {
  if (b.type === 'hq') return false;
  p.b.splice(p.b.indexOf(b), 1);
  const back = scaleCost(BT[b.type].cost[b.si], .4); for (const [k, v] of Object.entries(back)) p.res[k] += v;
  return true;
}

/* ---------------- roads, rails, bridges ---------------- */
export function netCost(p, c, r, kind) { const cost = { ...NET_COST[kind] }; if (isWater(p, c, r)) cost.iron += NET_COST.bridge.iron; return cost; }
export function canLay(p, c, r, kind) {
  if (!inB(p, c, r)) return false; if (occMap(p)[K(c, r)]) return false;
  const n = p.net[K(c, r)]; if (n && n[kind] !== undefined) return false;
  return true;
}
export function lay(p, c, r, kind, free = false) {
  if (!canLay(p, c, r, kind)) return false; const cost = netCost(p, c, r, kind);
  if (!free) { if (!canAfford(p, cost)) return false; pay(p, cost); }
  const k = K(c, r); p.net[k] = p.net[k] || {}; p.net[k][kind] = 1; return true;
}
export function unlay(p, c, r, kind) { const k = K(c, r); const n = p.net[k]; if (!n || n[kind] === undefined) return false; delete n[kind]; if (n.road === undefined && n.rail === undefined) delete p.net[k]; return true; }
export const netIntact = (p, c, r, kind) => { const n = p.net[K(c, r)]; return !!n && n[kind] === 1; };
export function brokenNet(p) { const out = []; for (const [k, n] of Object.entries(p.net)) for (const kind of ['road', 'rail']) if (n[kind] === 0) out.push([...unK(k), kind]); return out; }
export function repairNet(p, c, r, kind) { const n = p.net[K(c, r)]; if (!n || n[kind] !== 0) return false; const cost = netCost(p, c, r, kind); if (!canAfford(p, cost)) return false; pay(p, cost); n[kind] = 1; return true; }

function around(p, b) { const s = new Set(b.tiles.map(([c, r]) => K(c, r))); const out = []; for (const [c, r] of b.tiles) for (const [dx, dy] of N4) { const x = c + dx, y = r + dy, k = K(x, y); if (!s.has(k) && inB(p, x, y)) { s.add(k); out.push([x, y]); } } return out; }

// Supply analysis: who can reach the HQ, how far, and over what.
export function supply(p) {
  const hq = hqOf(p); const res = { road: {}, rail: {}, railComp: {}, routes: {}, dist: null };
  if (!hq || dead(hq)) return res;
  const size = p.map.size; const dist = new Map(); const prev = new Map(); const q = [];
  for (const [c, r] of around(p, hq)) if (netIntact(p, c, r, 'road')) { const k = K(c, r); dist.set(k, 1); q.push(k); }
  for (let qi = 0; qi < q.length; qi++) {
    const k = q[qi]; const [c, r] = unK(k); const d = dist.get(k);
    for (const [dx, dy] of N4) { const x = c + dx, y = r + dy, kk = K(x, y); if (!dist.has(kk) && netIntact(p, x, y, 'road')) { dist.set(kk, d + 1); prev.set(kk, k); q.push(kk); } }
  }
  res.dist = dist;
  // rail components
  const comp = new Map(); let ci = 0;
  for (const k of Object.keys(p.net)) {
    const [c0, r0] = unK(k); if (!netIntact(p, c0, r0, 'rail') || comp.has(k)) continue;
    const stack = [k]; comp.set(k, ci);
    while (stack.length) { const kk = stack.pop(); const [c, r] = unK(kk); for (const [dx, dy] of N4) { const x = c + dx, y = r + dy, k2 = K(x, y); if (!comp.has(k2) && netIntact(p, x, y, 'rail')) { comp.set(k2, ci); stack.push(k2); } } }
    ci++;
  }
  const compsNear = b => new Set(around(p, b).map(([c, r]) => comp.get(K(c, r))).filter(v => v !== undefined));
  const hqComps = compsNear(hq);
  const cap = {}; // rail capacity per component that touches the HQ
  for (const b of p.b) if (b.type === 'station' && ready(b)) for (const cc of compsNear(b)) if (hqComps.has(cc)) cap[cc] = (cap[cc] || 0) + 8 * b.lvl * health(b);
  res.railCap = cap;
  const hqTiles = new Set(hq.tiles.map(([c, r]) => K(c, r)));
  for (const b of p.b) {
    if (b.type === 'hq') continue;
    let best = null, bestK = null;
    for (const [c, r] of around(p, b)) { const k = K(c, r); const d = dist.get(k); if (d !== undefined && (best === null || d < best)) { best = d; bestK = k; } }
    if (best === null && hqTiles.size && around(p, b).some(([c, r]) => hqTiles.has(K(c, r)))) { res.road[b.id] = 0; res.routes[b.id] = []; continue; }
    if (best !== null) { res.road[b.id] = best; const path = []; let k = bestK; while (k) { path.push(unK(k)); k = prev.get(k); } res.routes[b.id] = path; }
    for (const cc of compsNear(b)) if (cap[cc]) { res.rail[b.id] = cc; break; }
  }
  return res;
}
export const stockCap = b => 3 * BT.factory.lines[b.si] * b.lvl; // about three turns of output
export const ready4pick = b => b.type === 'factory' && !dead(b) && b.stock && (b.stock.he > 0 || b.stock.heavy > 0);
export function collect(p, b) {
  if (!ready4pick(b)) return null;
  const g = { he: b.stock.he, heavy: b.stock.heavy }; p.res.shells += g.he; p.res.heavy += g.heavy; b.stock.he = 0; b.stock.heavy = 0; return g;
}
export function collectAll(p) { const t = { he: 0, heavy: 0 }; for (const b of p.b) { const g = collect(p, b); if (g) { t.he += g.he; t.heavy += g.heavy; } } return t; }
export const stockOf = p => p.b.reduce((t, b) => (b.type === 'factory' && b.stock && !dead(b) ? { he: t.he + b.stock.he, heavy: t.heavy + b.stock.heavy } : t), { he: 0, heavy: 0 });
export const connected = (sup, b) => b.type === 'hq' || sup.road[b.id] !== undefined || sup.rail[b.id] !== undefined;

/* ---------------- economy ---------------- */
export function economy(p) {
  const sup = supply(p); const hq = hqOf(p); const rep = { lines: [], built: [], raw: { coal: 0, iron: 0 }, got: { coal: 0, iron: 0 }, stuck: 0 };
  // construction
  for (const b of p.b) if (b.build > 0 && !dead(b)) { b.build--; if (b.build === 0) rep.built.push(b); }
  const hqH = hq && !dead(hq) ? health(hq) : 0; const hqEff = .4 + .6 * hqH;
  rep.hqEff = hqEff;
  // haul capacity
  let trucks = 0; for (const b of p.b) if (b.type === 'depot' && ready(b) && sup.road[b.id] !== undefined) trucks += 4 * b.lvl * health(b);
  trucks = Math.floor(trucks) + (hq && !dead(hq) ? HQ_TRUCKS : 0); rep.trucks = trucks;
  let truckPool = trucks * 30; // load-tiles per turn
  const railLeft = { ...sup.railCap };
  // short routes first, but the resource we're shorter of jumps the queue
  const other = { coal: 'iron', iron: 'coal' };
  const prio = m => (sup.rail[m.id] !== undefined ? 0 : (sup.road[m.id] ?? 99)) + (p.res[m.type] > 2 * p.res[other[m.type]] + 10 ? 500 : 0);
  const mines = p.b.filter(b => (b.type === 'coal' || b.type === 'iron') && ready(b)).sort((a, b) => prio(a) - prio(b));
  for (const m of mines) {
    const out = 3 * m.seams * lvlMult(m) * effMult(m) * health(m); rep.raw[m.type] += out;
    let left = out;
    const cc = sup.rail[m.id]; if (cc !== undefined && railLeft[cc] > 0) { const t = Math.min(left, railLeft[cc]); railLeft[cc] -= t; left -= t; }
    const d = sup.road[m.id]; if (left > 0 && d !== undefined && truckPool > 0) { const per = Math.max(10, d); const t = Math.min(left, truckPool / per); truckPool -= t * per; left -= t; }
    const got = out - left; rep.got[m.type] += got; rep.stuck += left;
  }
  const add = { coal: rep.got.coal * hqEff + FORAGE.coal, iron: rep.got.iron * hqEff + FORAGE.iron };
  p.carry = p.carry || { coal: 0, iron: 0, shells: 0, heavy: 0 };
  for (const k of ['coal', 'iron']) { const v = add[k] + p.carry[k]; const whole = Math.floor(v); p.carry[k] = v - whole; p.res[k] += whole; rep[k] = whole; }
  rep.truckUse = trucks ? 1 - truckPool / (trucks * 30) : 0;
  // power
  let mw = 0; for (const b of p.b) if (b.type === 'power' && ready(b) && connected(sup, b)) mw += BT.power.out[b.si] * lvlMult(b) * effMult(b) * health(b);
  mw = Math.floor(mw); const burn = Math.min(p.res.coal, Math.ceil(mw / 3)); mw = Math.min(mw, burn * 3); p.res.coal -= burn; rep.mw = mw; rep.burn = burn; p.mw = mw;
  // factories: output waits in the factory's store until it is collected
  let power = mw; rep.shells = 0; rep.heavy = 0;
  for (const b of p.b) {
    if (b.type !== 'factory') continue;
    b.stock = b.stock || { he: 0, heavy: 0, cHe: 0, cHv: 0 };
    if (!ready(b) || !connected(sup, b) || b.mode === 'idle') continue;
    let lines = Math.max(1, Math.round(BT.factory.lines[b.si] * lvlMult(b) * effMult(b) * health(b)));
    const cap = stockCap(b); let ran = 0, he = 0, hv = 0, full = false;
    for (let l = 0; l < lines; l++) {
      if (b.stock.he + b.stock.heavy + he + hv >= cap) { full = true; break; }
      if (b.mode === 'heavy' && b.lvl >= 2) { if (power >= 3 && p.res.iron >= 2 && p.res.coal >= 1) { power -= 3; p.res.iron -= 2; p.res.coal -= 1; hv++; ran++; } }
      else if (power >= 2 && p.res.iron >= 1 && p.res.coal >= 1) { power -= 2; p.res.iron--; p.res.coal--; he++; ran++; }
    }
    // finished shells also go through the HQ dump
    b.stock.cHe += he * hqEff; b.stock.cHv += hv * hqEff;
    const wHe = Math.floor(b.stock.cHe + 1e-9), wHv = Math.floor(b.stock.cHv + 1e-9);
    b.stock.cHe -= wHe; b.stock.cHv -= wHv; b.stock.he += wHe; b.stock.heavy += wHv;
    rep.shells += wHe; rep.heavy += wHv;
    rep.lines.push({ id: b.id, lines, ran, full });
  }
  // HQ self-repair while it is supplied by at least one working factory
  if (hq && !dead(hq)) {
    const fed = p.b.some(b => b.type === 'factory' && ready(b) && connected(sup, b));
    rep.hqFed = fed;
    if (fed) { hq.hq.sand = Math.min(HQ_MAX.sand, hq.hq.sand + 2); hq.hq.conc = Math.min(HQ_MAX.conc, hq.hq.conc + 1); }
  }
  rep.sup = { road: Object.keys(sup.road).length, rail: Object.keys(sup.rail).length };
  p.report = rep;
  return rep;
}

/* ---------------- guns & combat ---------------- */
export function guns(p) {
  const sup = supply(p); const hq = hqOf(p);
  const g = { he: hq && !dead(hq) ? FIELD_SHOTS : 0, heavy: 0, batteries: [], sieges: [] };
  for (const b of p.b) {
    if (!ready(b) || !connected(sup, b)) continue;
    if (b.type === 'battery') { for (let i = 0; i < b.lvl; i++) g.batteries.push(b.id); }
    if (b.type === 'siege') { for (let i = 0; i < b.lvl; i++) g.sieges.push(b.id); }
  }
  return g;
}
export function planCost(plan) { const he = plan.filter(s => s.kind === 'he').length, hv = plan.filter(s => s.kind === 'heavy').length; return { he, hv, bat: Math.max(0, he - FIELD_SHOTS), shells: he, heavy: hv }; } // every HE shot, field gun or battery, uses a shell
export function planOk(p, plan, g = guns(p)) { const c = planCost(plan); return c.he <= g.he + g.batteries.length && c.shells <= p.res.shells && c.hv <= g.sieges.length && c.heavy <= p.res.heavy; }
export const spotted = (A, c, r, turn) => A.intel.spots.some(s => s.until >= turn && Math.abs(s.c - c) <= s.rad && Math.abs(s.r - r) <= s.rad);

// Fire one shell from A at D's tile (c, r). Returns what happened, for the log and the effects.
export function shell(A, D, c, r, kind, turn) {
  const size = D.map.size; let x = c, y = r, scattered = false;
  if (!spotted(A, c, r, turn) && Math.random() < MAPS[size].scatter) {
    const dx = ri(3) - 1, dy = ri(3) - 1; if (dx || dy) { x = Math.max(0, Math.min(size - 1, c + dx)); y = Math.max(0, Math.min(size - 1, r + dy)); scattered = x !== c || y !== r; }
  }
  A.stats.fired++;
  const k = K(x, y); const out = { c: x, r: y, aim: [c, r], scattered, kind, res: 'miss' };
  const dmg = kind === 'heavy' ? 4 : 1;
  const b = occMap(D)[k];
  const n = D.net[k];
  const breakNet = (xx, yy) => { const nn = D.net[K(xx, yy)]; let hit = false; if (nn) for (const kk of ['road', 'rail']) if (nn[kk] === 1) { nn[kk] = 0; hit = true; } return hit; };
  if (b && b.type === 'hq') {
    const h = b.hq; out.res = 'hq'; out.type = 'hq'; A.intel.hq = { c: b.c, r: b.r, turn };
    if (kind === 'he') { if (h.sand > 0) { h.sand--; out.layer = 'sand'; } else { out.layer = 'deflect'; } }
    else { // sandbags soak only one point of a heavy shell, the rest hits the concrete and then the core
      let d = dmg; if (h.sand > 0) { h.sand--; d--; out.layer = 'sand'; }
      for (const L of ['conc', 'core']) { const t = Math.min(d, h[L]); h[L] -= t; d -= t; if (t) out.layer = L; } }
    out.hq = { ...h }; out.destroyed = h.core <= 0; A.stats.hits++;
  } else if (b) {
    const i = b.tiles.findIndex(t => t[0] === x && t[1] === y); const before = b.hp[i];
    b.hp[i] = Math.max(0, b.hp[i] - dmg); out.res = 'hit'; out.type = b.type; out.destroyed = dead(b); out.bid = b.id; out.armoured = before > 0 && b.hp[i] > 0;
    if (b.type === 'factory' && b.stock && (b.stock.he || b.stock.heavy)) { const f = out.destroyed ? 1 : .5; const l = { he: Math.ceil(b.stock.he * f), heavy: Math.ceil(b.stock.heavy * f) }; b.stock.he -= l.he; b.stock.heavy -= l.heavy; if (l.he || l.heavy) out.lostStock = l; }
    A.stats.hits++;
  } else if (n && (n.road === 1 || n.rail === 1)) {
    breakNet(x, y); out.res = 'net'; out.net = { ...n }; out.bridge = isWater(D, x, y); A.stats.hits++;
  }
  if (kind === 'heavy') for (const [dx, dy] of N4) if (inB(D, x + dx, y + dy) && breakNet(x + dx, y + dy)) (out.splash = out.splash || []).push([x + dx, y + dy]);
  A.shots[k] = { res: out.res, type: out.type, turn, layer: out.layer, destroyed: out.destroyed };
  if (out.res === 'net') A.intel.roads[k] = { ...D.net[k] };
  if (out.splash) for (const [sx, sy] of out.splash) A.intel.roads[K(sx, sy)] = { ...D.net[K(sx, sy)] };
  D.incoming.push(out);
  return out;
}
export function repairSection(p, b) {
  if (b.type === 'hq') return false; // ruins can be rebuilt section by section
  const i = b.hp.findIndex(v => v < maxHp(b)); if (i < 0) return false;
  if (!canAfford(p, REPAIR.section)) return false; pay(p, REPAIR.section); b.hp[i] = Math.min(maxHp(b), b.hp[i] + 1); return true;
}
export function fortify(p, layer) {
  const hq = hqOf(p); if (!hq || dead(hq)) return false; const f = HQ_FORTIFY[layer];
  if (hq.hq[layer] >= HQ_MAX[layer] || !canAfford(p, f.cost)) return false; pay(p, f.cost); hq.hq[layer] = Math.min(HQ_MAX[layer], hq.hq[layer] + f.amount); return true;
}
export function flightsLeft(p, used) { let n = 0; for (const b of p.b) if (b.type === 'airfield' && ready(b)) n += b.lvl; return Math.max(0, n - used); }
// Recon flight over D around (c, r): exact roads and rails, fuzzy blobs for buildings, and a spotted zone.
export function recon(A, D, c, r, turn) {
  const M = MAPS[D.map.size]; const R = M.zone; const out = { c, r, rad: R, roads: 0, blobs: [] };
  if (A.res.coal < 1) return null; A.res.coal--; A.stats.flights++;
  for (let x = c - R; x <= c + R; x++) for (let y = r - R; y <= r + R; y++) { if (!inB(D, x, y)) continue; const n = D.net[K(x, y)]; if (n) { A.intel.roads[K(x, y)] = { ...n }; out.roads++; } else delete A.intel.roads[K(x, y)]; }
  A.intel.blobs = A.intel.blobs.filter(b => !(Math.abs(b.c - c) <= R && Math.abs(b.r - r) <= R));
  for (const b of D.b) {
    if (dead(b) || b.fit === 'camo') continue;
    if (!b.tiles.some(([x, y]) => Math.abs(x - c) <= R && Math.abs(y - r) <= R)) continue;
    const cx = b.c + b.w / 2 - .5, cy = b.r + b.h / 2 - .5;
    const f = M.fuzz; const bx = Math.round(cx + rnd(-f, f)), by = Math.round(cy + rnd(-f, f));
    const blob = { c: Math.max(0, Math.min(D.map.size - 1, bx)), r: Math.max(0, Math.min(D.map.size - 1, by)), rad: f + (b.tiles.length >= 6 ? 1 : 0), big: b.tiles.length >= 6, turn };
    A.intel.blobs.push(blob); out.blobs.push(blob);
  }
  A.intel.spots = A.intel.spots.filter(s => s.until >= turn); A.intel.spots.push({ c, r, rad: R, until: turn + SPOT_TURNS });
  return out;
}

/* ---------------- pathfinding (used by the CPU and by the "auto road" helper) ---------------- */
export function findPath(p, from, goalSet, kind) {
  // A*-ish Dijkstra on tiles; existing net of this kind is cheap, water is pricey (bridges), buildings block
  const size = p.map.size; const occ = occMap(p); const D = new Float64Array(size * size).fill(Infinity); const P = new Int32Array(size * size).fill(-1);
  const open = []; const push = (i, d) => { open.push([d, i]); let j = open.length - 1; while (j > 0) { const pj = (j - 1) >> 1; if (open[pj][0] <= open[j][0]) break; [open[pj], open[j]] = [open[j], open[pj]]; j = pj; } };
  const pop = () => { const top = open[0]; const last = open.pop(); if (open.length) { open[0] = last; let j = 0; for (;;) { const l = 2 * j + 1, r = l + 1; let m = j; if (l < open.length && open[l][0] < open[m][0]) m = l; if (r < open.length && open[r][0] < open[m][0]) m = r; if (m === j) break; [open[m], open[j]] = [open[j], open[m]]; j = m; } } return top; };
  for (const [c, r] of from) { if (!inB(p, c, r) || occ[K(c, r)]) continue; const i = r * size + c; D[i] = 0; push(i, 0); }
  while (open.length) {
    const [d, i] = pop(); if (d > D[i]) continue; const c = i % size, r = Math.floor(i / size);
    if (goalSet.has(K(c, r))) { const path = []; let j = i; while (j >= 0) { path.push([j % size, Math.floor(j / size)]); j = P[j]; } return path.reverse(); }
    for (const [dx, dy] of N4) {
      const x = c + dx, y = r + dy; if (!inB(p, x, y) || occ[K(x, y)]) continue;
      const n = p.net[K(x, y)]; const has = n && n[kind] !== undefined;
      const step = has ? .2 : isWater(p, x, y) ? 4 : 1;
      const j = y * size + x; if (d + step < D[j]) { D[j] = d + step; P[j] = i; push(j, d + step); }
    }
  }
  return null;
}
export function accessTiles(p, b) { return around(p, b); }
export function routeCost(p, path, kind) { const c = { iron: 0 }; for (const [x, y] of path) { const n = p.net[K(x, y)]; if (n && n[kind] !== undefined) continue; c.iron += netCost(p, x, y, kind).iron; } return c; }
// Lay the cheapest road (or rail) from building b to the HQ network. Returns tiles laid or null.
export function autoRoute(p, b, kind = 'road', free = false) {
  const hq = hqOf(p); if (!hq || b === hq) return null;
  const goal = new Set(around(p, hq).map(([c, r]) => K(c, r)));
  if (kind === 'road') for (const [k, n] of Object.entries(p.net)) if (n.road === 1) goal.add(k);
  const path = findPath(p, around(p, b), goal, kind); if (!path) return null;
  const cost = routeCost(p, path, kind); if (!free && !canAfford(p, cost)) return null;
  for (const [x, y] of path) { const n = p.net[K(x, y)]; if (n && n[kind] !== undefined) { if (n[kind] === 0 && !free) { /* repair on the way */ const rc = netCost(p, x, y, kind); if (canAfford(p, rc)) { pay(p, rc); n[kind] = 1; } } continue; } lay(p, x, y, kind, free); }
  return path;
}

/* ---------------- CPU commander ---------------- */
function nearestSeams(p, kind, from, used) {
  const out = []; for (const [k, v] of Object.entries(p.map.seams)) if (v === kind && !used.has(k)) { const [c, r] = unK(k); out.push([Math.abs(c - from[0]) + Math.abs(r - from[1]), c, r]); }
  return out.sort((a, b) => a[0] - b[0]);
}
function tryPlaceNear(p, type, si, cx, cy, maxR = 8) {
  for (let rad = 1; rad <= maxR; rad++) {
    const cand = []; for (let dx = -rad; dx <= rad; dx++) for (let dy = -rad; dy <= rad; dy++) if (Math.max(Math.abs(dx), Math.abs(dy)) === rad) cand.push([cx + dx, cy + dy]);
    for (let i = cand.length - 1; i > 0; i--) { const j = ri(i + 1); [cand[i], cand[j]] = [cand[j], cand[i]]; }
    for (const [c, r] of cand) for (const rot of [0, 1]) {
      // leave a lane around buildings so roads can reach them
      const { tiles } = footprint(type, si, c, r, rot); const occ = occMap(p);
      if (tiles.some(([x, y]) => N4.some(([a, b]) => occ[K(x + a, y + b)]))) continue;
      if (placeCheck(p, type, si, c, r, rot).ok && canAfford(p, BT[type].cost[si])) return addBuilding(p, type, si, c, r, rot);
    }
  }
  return null;
}
export function aiDeploy(p) { // HQ placement
  const s = p.map.size;
  for (let t = 0; t < 400; t++) { const c = 2 + ri(s - 6), r = Math.floor(s * .45) + ri(Math.ceil(s * .5) - 3); if (placeCheck(p, 'hq', 0, c, r, 0).ok) { addBuilding(p, 'hq', 0, c, r, 0, true); return; } }
  for (let c = 0; c < s - 2; c++) for (let r = s - 3; r >= 0; r--) if (placeCheck(p, 'hq', 0, c, r, 0).ok) { addBuilding(p, 'hq', 0, c, r, 0, true); return; }
}
export function aiBuild(p, turn, warOn, diff) {
  const hq = hqOf(p); if (!hq || dead(hq)) return [];
  const acts = []; const hc = [hq.c + 1, hq.r + 1];
  collectAll(p);
  const count = t => p.b.filter(b => b.type === t && !dead(b)).length;
  const sTurn = MAPS[p.map.size].mob + (diff === 0 ? 9 : diff === 1 ? 3 : 2);
  const saving = warOn && turn >= sTurn && !p.b.some(b => b.type === 'siege');
  const want = (t, n, si = 0, near = hc, rad = 8) => { while (count(t) < n) { const b = tryPlaceNear(p, t, si, near[0], near[1], rad); if (!b) return false; acts.push({ kind: 'build', b }); autoRoute(p, b, 'road'); } return true; };
  // repairs first: broken supply lines, then damaged works, then the HQ
  for (const [c, r, kind] of brokenNet(p)) if (repairNet(p, c, r, kind)) acts.push({ kind: 'fixnet', c, r });
  // don't burn iron on shells nobody can fire
  const heavyOk = p.b.some(b => b.type === 'siege');
  for (const f of p.b.filter(b => b.type === 'factory')) f.mode = f.lvl >= 2 && heavyOk && p.res.heavy < 8 ? 'heavy' : p.res.shells > 30 ? 'idle' : 'he';
  // trucks first: rebuild a wrecked depot before anything else
  for (const d of p.b.filter(b => b.type === 'depot' && dead(b))) while (hurt(d) && repairSection(p, d)) acts.push({ kind: 'repair', b: d });
  if (p.report && p.report.stuck > 6 && count('depot') < 4 && canAfford(p, BT.depot.cost[0])) want('depot', count('depot') + 1, 0, hc, 6);
  if (heavyOk) { const f = p.b.filter(b => b.type === 'factory' && ready(b)).sort((a, b) => b.lvl - a.lvl)[0]; if (f && f.lvl < 2) { if (canAfford(p, upgradeCost(f))) { pay(p, upgradeCost(f)); f.lvl++; acts.push({ kind: 'upgrade', b: f }); } else return acts; } }
  const pri = ['factory', 'power', 'depot', 'station', 'coal', 'iron', 'siege', 'battery', 'airfield'];
  for (const b of p.b.filter(b => b.type !== 'hq' && hurt(b)).sort((a, b) => pri.indexOf(a.type) - pri.indexOf(b.type))) while (hurt(b) && p.res.iron > (saving ? 40 : 12) && repairSection(p, b)) acts.push({ kind: 'repair', b });
  if (diff > 0) { for (const L of ['core', 'conc', 'sand']) while (hq.hq[L] < HQ_MAX[L] && p.res.iron > 20 && fortify(p, L)) acts.push({ kind: 'fortify', L }); }
  // reconnect anything cut off
  const sup = supply(p);
  for (const b of p.b) if (b.type !== 'hq' && !dead(b) && !connected(sup, b)) { if (autoRoute(p, b, 'road')) acts.push({ kind: 'route', b }); }
  // base plan
  want('depot', 1, 0, hc, 4);
  const used = new Set(p.b.flatMap(b => b.tiles.map(([c, r]) => K(c, r))));
  for (const kind of ['coal', 'iron']) {
    const target = turn < 3 ? 2 : turn < 8 ? 3 : 4;
    for (const [, c, r] of nearestSeams(p, kind, hc, used)) {
      if (count(kind) >= target) break;
      if (!canAfford(p, BT[kind].cost[0])) break;
      if (placeCheck(p, kind, 0, c, r, 0).ok) { const b = addBuilding(p, kind, 0, c, r, 0); if (b) { acts.push({ kind: 'build', b }); used.add(K(c, r)); if (!autoRoute(p, b, 'road')) { /* unreachable for now */ } } }
    }
  }
  if (saving && p.res.iron < BT.siege.cost[0].iron + 6) { want('siege', 1, 0, hc, 9); return acts; }
  want('power', 1, turn > 4 ? 1 : 0, hc, 6);
  want('factory', 1, 0, hc, 6);
  if (p.res.coal > 40 && turn > 3) { const pw = p.b.find(b => b.type === 'power' && ready(b) && b.lvl < MAX_LEVEL); if (pw && canAfford(p, upgradeCost(pw))) { pay(p, upgradeCost(pw)); pw.lvl++; acts.push({ kind: 'upgrade', b: pw }); } else if (count('power') < 3 && p.res.coal > 80) want('power', count('power') + 1, 1, hc, 8); }
  want('battery', 2, 0, hc, 9);
  if (turn >= 2) want('airfield', 1, 0, hc, 9);
  if (turn >= 3) want('factory', 2, 0, hc, 7);
  if (turn >= 4) want('battery', 3, 0, hc, 10);
  if (turn >= 5 && p.map.size >= 30) { if (count('station') < 1 && want('station', 1, 0, hc, 5)) { const st = p.b.find(b => b.type === 'station'); const far = p.b.filter(b => b.type === 'coal' || b.type === 'iron').sort((a, b) => (Math.abs(b.c - hq.c) + Math.abs(b.r - hq.r)) - (Math.abs(a.c - hq.c) + Math.abs(a.r - hq.r)))[0]; if (st && far) { autoRoute(p, st, 'rail'); autoRoute(p, far, 'rail'); } } }
  if (warOn && turn >= sTurn) want('siege', 1, 0, hc, 9);
  if (warOn && p.res.heavy >= 4 && p.res.iron > 50) want('siege', 2, 0, hc, 10);
  for (const t of ['power', 'depot', 'airfield']) { const b = p.b.find(x => x.type === t && ready(x) && x.lvl < 2); if (b && turn > 6 && canAfford(p, upgradeCost(b)) && p.res.iron > upgradeCost(b).iron + 25) { pay(p, upgradeCost(b)); b.lvl++; acts.push({ kind: 'upgrade', b }); } }
  if (diff === 2) for (const b of p.b) if (!b.fit && (b.type === 'factory' || b.type === 'power') && ready(b) && canAfford(p, FITS.camo.cost) && p.res.iron > 30) { pay(p, FITS.camo.cost); b.fit = 'camo'; }
  // extra mines if trucks are idle and money allows
  if (turn > 6 && p.report && p.report.truckUse < .6 && p.res.iron > 40) want('depot', Math.min(3, count('depot') + 0), 0, hc, 4);
  if (p.report && p.report.stuck > 3 && p.res.iron > 10 && count('depot') < 4) want('depot', count('depot') + 1, 0, hc, 6);
  return acts;
}
export function aiRecon(A, D, turn, used, diff = 1) {
  if (diff === 0 && turn % 2) return [];
  const size = D.map.size; const R = MAPS[size].zone; const out = [];
  if (A.intel.hq && guns(A).sieges.length && flightsLeft(A, used) > 0 && A.res.coal >= 2 && !spotted(A, A.intel.hq.c + 1, A.intel.hq.r + 1, turn + 1)) { const res = recon(A, D, A.intel.hq.c + 1, A.intel.hq.r + 1, turn); if (res) out.push(res); }
  while (flightsLeft(A, used + out.length) > 0 && A.res.coal >= 3) {
    // fly where we know least, nudged toward known roads and the suspected HQ
    let best = null, bv = -1;
    for (let t = 0; t < 60; t++) {
      const c = R + ri(Math.max(1, size - 2 * R)), r = R + ri(Math.max(1, size - 2 * R));
      let v = 0; for (let x = c - R; x <= c + R; x += 2) for (let y = r - R; y <= r + R; y += 2) { const k = K(x, y); if (!A.intel.roads[k] && !A.shots[k]) v += 1; }
      if (A.intel.spots.some(s => Math.abs(s.c - c) < R && Math.abs(s.r - r) < R)) v *= .2;
      v += Object.keys(A.intel.roads).filter(k => { const [x, y] = unK(k); return Math.abs(x - c) <= R + 2 && Math.abs(y - r) <= R + 2 && Math.abs(x - c) > R; }).length * 2;
      if (A.ai.flownTo && A.ai.flownTo.some(([x, y]) => Math.abs(x - c) < R && Math.abs(y - r) < R)) v *= .3;
      if (v > bv) { bv = v; best = [c, r]; }
    }
    const res = recon(A, D, best[0], best[1], turn); if (!res) break;
    (A.ai.flownTo = A.ai.flownTo || []).push(best); if (A.ai.flownTo.length > 12) A.ai.flownTo.shift();
    out.push(res);
  }
  return out;
}
export function aiTargets(A, D, turn, diff) {
  const g = guns(A); const size = D.map.size; const plan = []; const taken = new Set();
  const add = (c, r, kind) => { if (c < 0 || r < 0 || c >= size || r >= size) return false; const k = K(c, r) + kind; if (taken.has(k)) return false; taken.add(k); plan.push({ c, r, kind }); return true; };
  const hq = A.intel.hq;
  // heavy shells: at a known HQ
  let hvShots = Math.min(g.sieges.length, A.res.heavy);
  if (hq) for (let i = 0; i < hvShots; i++) add(hq.c + 1 + (i % 3) - 1, hq.r + 1, 'heavy');
  else hvShots = 0;
  let heShots = Math.min(g.he + g.batteries.length, A.res.shells);
  const cands = [];
  const score = (c, r) => {
    const k = K(c, r); const s = A.shots[k]; let v = Math.random() * .5;
    if (s && s.res === 'miss' && turn - s.turn < 8) v -= 3;
    if (s && s.res === 'hit' && !s.destroyed) v += 6;
    if (s && s.res === 'hit' && s.destroyed) v -= 4;
    for (const b of A.intel.blobs) { const d = Math.abs(b.c - c) + Math.abs(b.r - r); if (d <= b.rad) v += (b.big ? 4 : 3) * (1 - d / (b.rad + 1)) * (turn - b.turn < 6 ? 1 : .4); }
    const n = A.intel.roads[k]; if (n && (n.road === 1 || n.rail === 1)) v += 1.5;
    // tiles beside known roads are where buildings sit
    if (!n) for (const [dx, dy] of N4) { const nn = A.intel.roads[K(c + dx, r + dy)]; if (nn) { v += 1.2; break; } }
    if (hq) { const dc = Math.abs(c - (hq.c + 1)), dr = Math.abs(r - (hq.r + 1)); if (dc <= 1 && dr <= 1) v += s && s.layer === 'deflect' ? -2 : 5; else if (dc <= 3 && dr <= 3 && n) v += 6; }
    if (diff === 0) v = Math.random() * 3 + v * .3;
    return v;
  };
  for (let c = 0; c < size; c++) for (let r = 0; r < size; r++) cands.push([score(c, r), c, r]);
  cands.sort((a, b) => b[0] - a[0]);
  for (const [, c, r] of cands) { if (heShots <= 0) break; if (add(c, r, 'he')) heShots--; }
  return plan.filter((s, i) => planOk(A, plan.slice(0, i + 1), g));
}
