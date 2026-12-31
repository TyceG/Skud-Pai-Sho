// Skud Pai Sho vs SkudZero — the page (release app-3). Rules and SkudZero run in worker.js (WebAssembly).
// Looks and flow follow The Garden Gate (skudpaisho.com): its default art, tile libraries, harmony aids,
// accent-tile choice and Guest-chooses-the-opening start.
(() => {
'use strict';
const APP = window.SKUD_APP || 'app-4';
let LATEST = window.SKUD_LATEST || {};
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };

// ---------------- tiles ----------------
// kinds: 0-5 Rose, Chrysanthemum, Rhododendron, Jasmine, Lily, White Jade; 6 White Lotus; 7 Orchid; 8 Rock; 9 Wheel; 10 Knotweed; 11 Boat
const NAME = ['Rose (Red 3)', 'Chrysanthemum (Red 4)', 'Rhododendron (Red 5)', 'Jasmine (White 3)', 'Lily (White 4)', 'White Jade (White 5)', 'White Lotus', 'Orchid', 'Rock', 'Wheel', 'Knotweed', 'Boat'];
const SHORTNAME = ['Rose', 'Chrysanthemum', 'Rhododendron', 'Jasmine', 'Lily', 'White Jade', 'White Lotus', 'Orchid', 'Rock', 'Wheel', 'Knotweed', 'Boat'];
const FILE = ['R3', 'R4', 'R5', 'W3', 'W4', 'W5', 'L', 'O', 'R', 'W', 'K', 'B'];
const LIB_ORDER = [[0, 1, 2, 3, 4, 5], [8, 9, 10, 11, 6, 7]];   // The Garden Gate's library layout
const PLAYER = ['Host', 'Guest'];                                 // the Guest (player 1) moves first
const TURN_LIMIT = 240;
const ART = APP + '/art/';
const tileImg = (owner, kind) => ART + (owner === 0 ? 'H' : 'G') + FILE[kind] + '.webp';
function tileHelp(kind) {
  if (kind < 6) { const n = 3 + kind % 3, prev = (kind + 5) % 6, next = (kind + 1) % 6, clash = (kind + 3) % 6;
    return ['Basic Flower Tile', `Can move up to ${n} spaces`, `Forms Harmony with ${NAME[prev]} and ${NAME[next]}`, `Clashes with ${NAME[clash]}`]; }
  return {
    6: ['Special Flower', 'Can move up to 2 spaces', 'Forms Harmony with all Basic Flower Tiles of either player'],
    7: ['Special Flower', 'Can move up to 6 spaces', "Traps the opponent's surrounding Blooming Flower Tiles so they cannot move"],
    8: ['Accent Tile', 'Cancels Harmonies on the horizontal and vertical lines it lies on', 'Cannot be moved by a Wheel'],
    9: ['Accent Tile', 'Rotates all surrounding tiles one space clockwise (not off the board, onto or off a Gate, and not a Rock)'],
    10: ['Accent Tile', 'Drains surrounding Flower Tiles so they cannot form Harmony'],
    11: ['Accent Tile', 'Moves a Flower Tile to a surrounding space, or removes an Accent Tile'],
  }[kind];
}

// ---------------- engine worker ----------------
let worker, wid = 0; const waits = new Map();
function call(op, args = {}, transfer = []) { return new Promise((res, rej) => { const id = ++wid; waits.set(id, { res, rej }); worker.postMessage({ id, op, ...args }, transfer); }); }
async function fetchBytes(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); return await r.arrayBuffer(); }
let loadedNet = null;
async function startEngine(netFile) {
  worker = new Worker(APP + '/worker.js');
  worker.onmessage = e => { const w = waits.get(e.data.id); if (!w) return; waits.delete(e.data.id); e.data.ok ? w.res(e.data) : w.rej(new Error(e.data.error)); };
  const [wasm, net] = await Promise.all([fetchBytes(APP + '/webeng.wasm'), fetchBytes(netFile)]);
  const r = await call('init', { wasm, net }, [wasm, net]); if (!r.netOk) throw new Error('network file did not load');
  loadedNet = netFile;
}
async function useNet(netFile) { if (netFile === loadedNet) return; const net = await fetchBytes(netFile); const r = await call('net', { net }, [net]); if (!r.netOk) throw new Error('network file did not load'); loadedNet = netFile; }

// ---------------- ratings (kept in this browser) ----------------
const R0 = { r: 1000, games: 0, w: 0, l: 0, d: 0, hist: [] };
const getR = () => Object.assign({}, R0, LS.get('skud.rating', {}));
function rate(botElo, score) {
  const R = getR(); const k = R.games < 20 ? 40 : 20; const e = 1 / (1 + Math.pow(10, (botElo - R.r) / 400));
  const delta = Math.round(k * (score - e)); R.r += delta; R.games++; if (score === 1) R.w++; else if (score === 0) R.l++; else R.d++;
  R.hist.push({ t: Date.now(), bot: botElo, s: score, r: R.r }); if (R.hist.length > 200) R.hist.shift(); LS.set('skud.rating', R); return delta;
}
const levels = () => (LATEST.levels && LATEST.levels.length) ? LATEST.levels : [{ id: 'full', name: 'Full strength', sims: 400, elo: 1550 }];

// ---------------- state ----------------
let G = null, S = null, L = [], HARM = [];
let SETUP = null;    // {mode, level, human, step:'accents'|'opening', who, picks:[[],[]]}
let busy = false, sel = null, pend = null, bsel = null, lastTurn = null, info = null;
const save = () => { if (G) LS.set('skud.game', G); };
const toMove = () => S ? S[192] : 1;
const done = () => S && (S[193] === 1 || G.over);
const humanTurn = () => G && !done() && (G.mode === 'two' || toMove() === G.human);
const nameOf = o => G && G.mode === 'bot' ? (o === G.human ? 'You' : 'SkudZero') : PLAYER[o];
const loadOf = picks => [8, 9, 10, 11].map(k => picks.filter(x => x === k).length);

// ---------------- game start: accents, then the Guest's opening flower (the Host copies it) ----------------
async function beginSetup(opts) {
  try { const lt = await (await fetch('latest.json?t=' + Date.now(), { cache: 'no-store' })).json(); LATEST = lt; } catch (e) {}
  if (LATEST.app && LATEST.app !== APP) { LS.set('skud.game', null); LS.set('skud.pending', opts); location.reload(); return; }
  const human = opts.mode === 'two' ? -1 : opts.side === 'random' ? (Math.random() < .5 ? 0 : 1) : opts.side === 'host' ? 0 : 1;
  G = null; S = null; HARM = []; lastTurn = null; info = null;
  SETUP = { mode: opts.mode, level: opts.level, human, step: 'accents', who: opts.mode === 'two' ? 0 : human, picks: [[], []] };
  showGame(); render();
}
function setupClick(kind, owner) {
  if (!SETUP) return;
  if (SETUP.step === 'accents' && owner === SETUP.who && kind >= 8) {
    const p = SETUP.picks[owner]; const have = p.filter(k => k === kind).length;
    if (have >= 2 || p.length >= 4) { info = { heading: 'Accent Tiles', lines: ['Choose 4 Accent Tiles (at most 2 of each kind). Tap a chosen tile above to put it back.'] }; render(); return; }
    p.push(kind); render();
  } else if (SETUP.step === 'opening' && owner === 1 && kind < 6) startGame(kind);
}
function setupUnpick(i) { if (SETUP && SETUP.step === 'accents') { SETUP.picks[SETUP.who].splice(i, 1); render(); } }
function setupDone() {
  if (!SETUP || SETUP.picks[SETUP.who].length !== 4) return;
  if (SETUP.mode === 'bot') SETUP.picks[1 - SETUP.human] = SETUP.picks[SETUP.human].slice();   // SkudZero plays with the same accent tiles
  else if (SETUP.who === 0) { SETUP.who = 1; render(); return; }
  SETUP.step = 'opening';
  if (SETUP.mode === 'bot' && SETUP.human === 0) { startGame((Math.random() * 6) | 0); return; }   // SkudZero is the Guest: it picks the opening
  render();
}
async function startGame(opening) {
  const st = SETUP; SETUP = null;
  const net = (LATEST.net && LATEST.net.file) || loadedNet; await useNet(net);
  const seed = (Math.random() * 2 ** 31) | 0, load = [loadOf(st.picks[0]), loadOf(st.picks[1])];
  G = { mode: st.mode, level: st.level, human: st.human, opening, seed, load, turns: [], over: false, result: null, net, netName: (LATEST.net && LATEST.net.name) || '', app: APP, rated: st.mode === 'bot', started: Date.now() };
  const r = await call('new', { opening, seed, load }); S = r.state; L = r.turns; HARM = r.harm; sel = pend = bsel = null; lastTurn = null;
  info = { heading: 'Opening', lines: [`Both players start with a ${SHORTNAME[opening]} in their Gate. The Guest moves first.`] };
  save(); render(); afterChange();
}
async function resume(g) {
  if (!g.load) return false;   // a game from an older release
  G = g; await useNet(g.net);
  let r = await call('new', { opening: g.opening, seed: g.seed, load: g.load });
  for (const t of g.turns) { r = await call('play', { turn: t }); if (!r.legal) { G = null; LS.set('skud.game', null); return false; } lastTurn = t; }
  S = r.state; L = r.turns; HARM = r.harm; showGame(); render(); afterChange(); return true;
}
async function playTurn(t) {
  const r = await call('play', { turn: t }); if (!r.legal) { info = { heading: 'Not allowed', lines: ['That move is not legal.'] }; render(); return false; }
  G.turns.push(t); lastTurn = t; S = r.state; L = r.turns; HARM = r.harm; sel = pend = bsel = null; save(); afterChange(); return true;
}
function afterChange() {
  if (!G.over && (S[193] === 1 || S[196] >= TURN_LIMIT || (!L.length && !S[193]))) finish();
  render();
  if (!done() && G.mode === 'bot' && toMove() !== G.human) botMove();
}
async function botMove() {
  if (busy) return; busy = true; render();
  const lv = levels().find(l => l.id === G.level) || levels()[levels().length - 1];
  const t0 = performance.now(); let turn = null;
  if (lv.random && Math.random() < lv.random && L.length) turn = L[(Math.random() * L.length) | 0];
  else { const r = await call('think', { sims: lv.sims }); turn = r.turn; }
  const wait = 450 - (performance.now() - t0); if (wait > 0) await new Promise(r => setTimeout(r, wait));
  busy = false;
  if (!turn) { finish(); render(); return; }
  animate = true; await playTurn(turn);
}
function finish(resigned) {
  if (G.over) return; G.over = true;
  let w = S[194], how = S[195];
  if (resigned != null) { w = 1 - resigned; how = -1; }
  else if (S[193] !== 1) { w = 2; how = S[196] >= TURN_LIMIT ? 2 : 3; }
  G.result = { w, how };
  if (G.mode === 'bot' && G.rated && G.turns.length >= 2) {
    const lv = levels().find(l => l.id === G.level); const score = w === 2 ? .5 : w === G.human ? 1 : 0;
    G.result.delta = rate(lv ? lv.elo : 1500, score); G.result.botElo = lv ? lv.elo : null;
  }
  save();
}

// ---------------- turn notation helpers ----------------
// "M fx fy tx ty" | "P kind gx gy", optionally followed by " | " and the bonus: S | A kind x y | X x y | B x y x2 y2 | P kind x y
const split = t => { const i = t.indexOf(' | '); return i < 0 ? [t, null] : [t.slice(0, i), t.slice(i + 3)]; };
const nums = s => s.split(' ').slice(1).map(Number);
function mainsFrom(s) {
  const out = new Map();
  for (const t of L) { const [m] = split(t); const a = m.split(' ');
    if (s.t === 'tile' && a[0] === 'M' && +a[1] === s.x && +a[2] === s.y) out.set(a[3] + ',' + a[4], m);
    if (s.t === 'plant' && a[0] === 'P' && +a[1] === s.k) out.set(a[2] + ',' + a[3], m); }
  return out;
}
function sourcesOnBoard() { const s = new Set(); for (const t of L) { const a = split(t)[0].split(' '); if (a[0] === 'M') s.add(a[1] + ',' + a[2]); } return s; }
function plantKinds() { const s = new Set(); for (const t of L) { const a = split(t)[0].split(' '); if (a[0] === 'P') s.add(+a[1]); } return s; }
function bonusKinds() {   // library kinds that have a bonus option: accents (8-11, the Boat is 11) and plants (0-7)
  const s = new Set(); if (!pend) return s;
  for (const b of pend.bonus) { const a = b.split(' '); if (a[0] === 'A' || a[0] === 'P') s.add(+a[1]); else if (a[0] === 'X' || a[0] === 'B') s.add(11); }
  return s;
}
function chooseMain(m) {
  const opts = L.filter(t => t === m || t.startsWith(m + ' | '));
  if (opts.includes(m)) { playTurn(m); return; }
  pend = { main: m, bonus: opts.map(t => split(t)[1]) }; sel = null; bsel = null;
  info = { heading: 'Harmony Bonus', lines: ['You formed a new Harmony! Choose a tile from your library to place as a bonus' + (pend.bonus.includes('S') ? ', or skip the bonus.' : '.')] };
  render();
}
function bonusTargets() {
  const out = new Map(); if (!pend || !bsel) return out;
  for (const b of pend.bonus) { const a = b.split(' '), n = nums(b);
    if (bsel.k !== 11 && (a[0] === 'A' || a[0] === 'P') && n[0] === bsel.k) out.set(n[1] + ',' + n[2], b);
    if (bsel.k === 11 && !bsel.src && (a[0] === 'X' || a[0] === 'B')) out.set(n[0] + ',' + n[1], a[0] === 'X' ? b : '@' + n[0] + ',' + n[1]);
    if (bsel.k === 11 && bsel.src && a[0] === 'B' && n[0] + ',' + n[1] === bsel.src) out.set(n[2] + ',' + n[3], b); }
  return out;
}

// ---------------- board ----------------
// The board image is 18 squares across; points are the line crossings, so point (x, y) is drawn at (x, -y).
function validPt(x, y) { const ay = Math.abs(y), ax = Math.abs(x), w = ay <= 4 ? 8 : 12 - ay; return ay <= 8 && ax <= w; }
const DEFS = `<defs>
  <filter id="glow" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation=".09"/></filter>
  <radialGradient id="sel"><stop offset="50%" stop-color="#e070e0" stop-opacity="0"/><stop offset="78%" stop-color="#e070e0" stop-opacity="1"/><stop offset="100%" stop-color="#e070e0" stop-opacity="0"/></radialGradient>
  <radialGradient id="last"><stop offset="50%" stop-color="#fff6c8" stop-opacity="0"/><stop offset="80%" stop-color="#fff6c8" stop-opacity=".85"/><stop offset="100%" stop-color="#fff6c8" stop-opacity="0"/></radialGradient>
</defs>`;
function tilesFromState(st, previewMain) {
  const tiles = [];
  if (!st) return tiles;
  for (let id = 0; id < 48; id++) { const o = 4 * id; if (st[o + 3] === 0) tiles.push({ id, owner: id >= 24 ? 1 : 0, kind: st[o + 2], x: st[o], y: st[o + 1] }); }
  if (previewMain) { const a = previewMain.split(' ').map((v, i) => i ? +v : v); const p = toMove();
    if (a[0] === 'M') { for (let i = tiles.length - 1; i >= 0; i--) if (tiles[i].x === a[3] && tiles[i].y === a[4]) tiles.splice(i, 1); const t = tiles.find(t => t.x === a[1] && t.y === a[2]); if (t) { t.x = a[3]; t.y = a[4]; } }
    else tiles.push({ id: 100 + p, owner: p, kind: a[1], x: a[2], y: a[3] }); }
  return tiles;
}
function harmonyPoints() {
  const pts = new Map();
  for (let i = 0; i + 5 <= HARM.length; i += 5) {
    const o = HARM[i], x1 = HARM[i + 1], y1 = HARM[i + 2], x2 = HARM[i + 3], y2 = HARM[i + 4];
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1); let x = x1 + dx, y = y1 + dy;
    while (x !== x2 || y !== y2) { const k = x + ',' + y; pts.set(k, (pts.get(k) || 0) | (1 << o)); x += dx; y += dy; }
  }
  return pts;
}
// where the player can tap right now: "x,y" -> what happens
function targets() {
  const t = new Map(); if (SETUP || !S || !humanTurn() || busy) return t;
  if (pend) { for (const [k, v] of bonusTargets()) t.set(k, { bonus: v }); return t; }
  if (sel) for (const [k, m] of mainsFrom(sel)) t.set(k, { main: m });
  return t;
}
let prevPos = new Map(), animate = false;
function marker(x, y, occupied) {   // a clear "you can go here" mark that shows on every colour of the board
  return occupied ? `<circle cx="${x}" cy="${-y}" r=".5" fill="none" stroke="#fff" stroke-width=".09"/><circle cx="${x}" cy="${-y}" r=".5" fill="none" stroke="#1a0f08" stroke-width=".03"/>`
    : `<circle cx="${x}" cy="${-y}" r=".24" fill="#fff" fill-opacity=".92" stroke="#1a0f08" stroke-width=".05"/>`;
}
function render() {
  const svg = $('#board'); if (!svg) return;
  let h = DEFS + `<image href="${ART}board.webp" x="-9" y="-9" width="18" height="18"/>`;
  const tiles = SETUP ? [] : tilesFromState(S, pend && pend.main);
  if (!SETUP && S) {
    if (LS.get('skud.aids', true)) for (const [k, b] of harmonyPoints()) { const [x, y] = k.split(',').map(Number); const c = b === 3 ? '#77A2E6' : b === 1 ? '#6cc' : '#87f';
      h += `<circle cx="${x}" cy="${-y}" r=".13" fill="${c}" filter="url(#glow)"/><circle cx="${x}" cy="${-y}" r=".05" fill="${c}"/>`; }
    if (lastTurn && !pend) { const [m, b] = split(lastTurn); const a = m.split(' ').map(Number);
      const to = m[0] === 'M' ? [[a[3], a[4]]] : [[a[2], a[3]]];
      if (m[0] === 'M') h += `<circle cx="${a[1]}" cy="${-a[2]}" r=".16" fill="none" stroke="#fff6c8" stroke-width=".07" opacity=".9"/>`;   // where it came from
      if (b) { const n = nums(b); if (b[0] === 'A' || b[0] === 'P') to.push([n[1], n[2]]); else if (b[0] === 'B') to.push([n[2], n[3]]); }
      for (const [x, y] of to) h += `<circle cx="${x}" cy="${-y}" r=".72" fill="url(#last)"/>`; }
    if (humanTurn() && !busy && sel && sel.t === 'tile' && !pend) h += `<circle cx="${sel.x}" cy="${-sel.y}" r=".78" fill="url(#sel)"/>`;
    if (pend && bsel && bsel.src) { const [x, y] = bsel.src.split(',').map(Number); h += `<circle cx="${x}" cy="${-y}" r=".78" fill="url(#sel)"/>`; }
    for (const t of tiles) { const p = prevPos.get(t.id); const from = animate && p && (p.x !== t.x || p.y !== t.y) ? p : null;
      const at = from || t;
      h += `<image class="tl" data-id="${t.id}" data-x="${t.x}" data-y="${-t.y}" href="${tileImg(t.owner, t.kind)}" x="-.5" y="-.5" width="1" height="1" style="transform:translate(${at.x}px,${-at.y}px)${!p && animate && t.id < 100 ? ';opacity:0' : ''}"/>`; }
    const occ = new Set(tiles.map(t => t.x + ',' + t.y));
    for (const k of targets().keys()) { const [x, y] = k.split(',').map(Number); h += marker(x, y, occ.has(k)); }
  }
  svg.innerHTML = h;
  if (animate) { requestAnimationFrame(() => requestAnimationFrame(() => { for (const el of svg.querySelectorAll('image.tl')) { el.style.transition = 'transform .28s ease-out, opacity .28s'; el.style.transform = `translate(${el.dataset.x}px,${el.dataset.y}px)`; el.style.opacity = 1; } })); }
  if (!pend) prevPos = new Map(tiles.map(t => [t.id, { x: t.x, y: t.y }]));
  animate = false;
  renderPanels();
}

// ---------------- player bars and status ----------------
function libraryCounts(owner) {
  const c = new Map();
  if (SETUP) { if (SETUP.step === 'accents') { for (const k of [8, 9, 10, 11]) c.set(k, owner === SETUP.who ? 2 - SETUP.picks[owner].filter(x => x === k).length : 0); } else if (owner === 1) for (let k = 0; k < 6; k++) c.set(k, 3); return c; }
  if (!S) return c;
  for (let id = owner * 24; id < owner * 24 + 24; id++) { const o = 4 * id; if (S[o + 3] === 1) c.set(S[o + 2], (c.get(S[o + 2]) || 0) + 1); }
  return c;
}
function libraryHtml(owner) {
  const c = libraryCounts(owner), mine = !SETUP && humanTurn() && !busy && toMove() === owner;
  const bon = mine && pend ? bonusKinds() : null;
  let h = '';
  for (const row of LIB_ORDER) { let r = '';
    for (const k of row) { const n = c.get(k) || 0; if (!n) continue; r += `<span class="slot">`;
      for (let i = 0; i < n; i++) {
        let cls = 'tile';
        if (SETUP) { if ((SETUP.step === 'accents' && owner === SETUP.who && k >= 8) || (SETUP.step === 'opening' && owner === 1 && k < 6)) cls += ' can'; }
        else if (bon) cls += bon.has(k) ? ' can' : ' off';
        if (!SETUP && i === n - 1 && toMove() === owner && ((sel && sel.t === 'plant' && sel.k === k) || (bsel && bsel.k === k))) cls += ' picked';
        r += `<img class="${cls}" src="${tileImg(owner, k)}" alt="${esc(SHORTNAME[k])}" data-k="${k}" data-o="${owner}">`;
      }
      r += '</span>'; }
    if (r) h += `<div class="librow">${r}</div>`; }
  return h || '<div class="muted small">All tiles played</div>';
}
function barHtml(owner, mine) {
  const who = G ? nameOf(owner) : SETUP && SETUP.mode === 'bot' ? (owner === SETUP.human ? 'You' : 'SkudZero') : PLAYER[owner];
  const turn = !SETUP && S && !done() && toMove() === owner;
  const thinking = turn && busy;
  return `<div class="pbar${mine ? ' mine' : ''}${turn ? ' turn' : ''}"><div class="pname"><span class="dot ${owner ? 'guest' : 'host'}"></span>${esc(who)} <span class="muted">${PLAYER[owner]}</span>${thinking ? '<span class="think"><span class="thinking"></span>thinking</span>' : turn ? '<span class="tm">to move</span>' : ''}</div><div class="lib">${libraryHtml(owner)}</div></div>`;
}
function statusHtml() {
  let head = '', sub = '', btn = '';
  if (SETUP) {
    if (SETUP.step === 'accents') { const p = SETUP.picks[SETUP.who];
      head = (SETUP.mode === 'two' ? PLAYER[SETUP.who] + ': c' : 'C') + `hoose 4 Accent Tiles <span class="muted">(${p.length}/4)</span>`;
      sub = 'Tap them in your tiles below, at most 2 of each.' + (SETUP.mode === 'bot' ? ' SkudZero uses the same set.' : '') + ' Tap a chosen one to put it back.';
      btn = `<span class="chosen">${p.map((k, i) => `<img class="tile can" src="${tileImg(SETUP.who, k)}" data-unpick="${i}" alt="${esc(SHORTNAME[k])}">`).join('')}</span><button class="primary" data-act="accDone" ${p.length === 4 ? '' : 'disabled'}>Done</button>`;
    } else { head = 'Guest: choose the opening flower'; sub = 'Tap a Basic Flower below. Both players start with it in their Gate; the Guest moves first.'; }
  } else if (done()) {
    const r = G.result || {}, w = r.w, wn = w === 2 ? null : nameOf(w);
    head = w === 2 ? 'Draw' : wn + (wn === 'You' ? ' win!' : ' wins!');
    sub = r.how === -1 ? (G.mode === 'bot' ? (w === G.human ? 'SkudZero resigned.' : 'You resigned.') : PLAYER[1 - w] + ' resigned.')
      : w === 2 ? (r.how === 2 ? 'The turn limit was reached.' : 'Both players completed a Harmony Ring at once.')
      : r.how === 0 ? 'Harmony Ring completed.' : r.how === 1 ? 'The last Basic Flower was planted; more Harmonies crossing the center lines.' : `${PLAYER[1 - w]} had no legal move.`;
    if (r.delta != null) sub += ` Rating ${r.delta >= 0 ? '+' : ''}${r.delta} → <b>${getR().r}</b>`;
    btn = `<button class="primary" data-act="again">Play again</button><button data-act="menu">Menu</button>`;
  } else if (busy) { head = 'SkudZero is thinking…'; }
  else if (humanTurn()) {
    const who = G.mode === 'bot' ? 'Your turn' : PLAYER[toMove()] + "'s turn";
    if (pend) {
      head = 'Harmony! Choose a bonus';
      const kinds = [...bonusKinds()].sort((a, b) => (a >= 8 ? a - 20 : a) - (b >= 8 ? b - 20 : b));
      btn = kinds.map(k => `<button class="tb${bsel && bsel.k === k ? ' on' : ''}" data-bk="${k}"><img src="${tileImg(toMove(), k)}" alt="">${esc(SHORTNAME[k])}</button>`).join('');
      if (pend.bonus.includes('S')) btn += `<button data-act="skip">Skip</button>`;
      btn += `<button data-act="back">Cancel move</button>`;
      sub = bsel ? (bsel.k === 11 ? (bsel.src ? 'Now tap where the flower goes.' : 'Tap the tile the Boat will move or remove.') : 'Tap a marked point to place it.') : '';
    } else if (sel) { head = who; sub = sel.t === 'plant' ? 'Tap a marked Gate to plant.' : 'Tap a marked point to move there.'; btn = `<button data-act="desel">Cancel</button>`; }
    else { head = who; sub = 'Tap one of your tiles on the board, or a flower below to plant it.'; }
  } else head = 'Waiting…';
  return `<div class="shead">${head}</div>${sub ? `<div class="ssub">${sub}</div>` : ''}${btn ? `<div class="tray">${btn}</div>` : ''}`;
}
function renderPanels() {
  if (!$('#status')) return;
  const me = G ? (G.mode === 'bot' ? G.human : 1) : SETUP ? (SETUP.mode === 'bot' ? SETUP.human : 1) : 1;
  $('#top').innerHTML = barHtml(1 - me, false);
  $('#mine').innerHTML = barHtml(me, true);
  $('#status').innerHTML = statusHtml();
  const inGame = !!G && !SETUP;
  $('#btnUndo').hidden = !inGame || G.mode !== 'two'; $('#btnUndo').disabled = !inGame || !G.turns.length || busy;
  $('#btnResign').hidden = !inGame || done(); $('#btnResign').disabled = busy;
  $('#gameInfo').innerHTML = inGame ? (G.mode === 'bot' ? `${esc((levels().find(l => l.id === G.level) || {}).name || '')} · SkudZero ${esc(G.netName)} · opening ${esc(SHORTNAME[G.opening])}` : `Two players · opening ${esc(SHORTNAME[G.opening])}`) : '';
  $('#hist').textContent = inGame ? G.turns.map((t, i) => `${i + 1}. ${t}`).join('\n') : '';
  $('#aids').checked = LS.get('skud.aids', true);
  renderRating();
}
function renderRating() { const R = getR(); const el = $('#rating'); if (el) el.innerHTML = `Rating <b>${R.r}</b>${R.games < 20 ? ' <span class="muted">(' + R.games + '/20)</span>' : ''}`; }

// ---------------- tile info: long-press (or hover with a mouse), never in the way ----------------
let toastT = 0;
function showInfo(kind, owner) {
  const el = $('#toast'); if (!el) return;
  el.innerHTML = `<img src="${tileImg(owner, kind)}" alt=""><div><b>${esc(NAME[kind])}</b> <span class="muted">${PLAYER[owner]}'s tile</span><div>${tileHelp(kind).join(' · ')}</div></div>`;
  el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 4500);
}
function hideInfo() { const el = $('#toast'); if (el) el.hidden = true; }

// ---------------- input ----------------
function svgPoint(ev) { const svg = $('#board'); const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY; const p = pt.matrixTransform(svg.getScreenCTM().inverse()); return { x: p.x, y: -p.y }; }
function nearest(p, keys, maxD) { let best = null, bd = maxD; for (const k of keys) { const [x, y] = k.split(',').map(Number); const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = k; } } return best; }
function tileAt(x, y) { return tilesFromState(S).find(t => t.x === x && t.y === y); }
let pressT = 0, pressed = false;
function onPressStart(ev, getTile) { clearTimeout(pressT); pressed = false; const t = getTile(ev); if (!t) return; pressT = setTimeout(() => { pressed = true; showInfo(t.kind, t.owner); if (navigator.vibrate) navigator.vibrate(10); }, 450); }
function onPressEnd() { clearTimeout(pressT); }
function boardTileFromEvent(ev) { if (!S || SETUP) return null; const p = svgPoint(ev); const k = nearest(p, tilesFromState(S).map(t => t.x + ',' + t.y), .55); if (!k) return null; const [x, y] = k.split(',').map(Number); return tileAt(x, y); }
function onBoard(ev) {
  if (pressed) { pressed = false; return; }
  if (SETUP || !S) return; hideInfo();
  const p = svgPoint(ev), mine = humanTurn() && !busy;
  if (mine) {
    // a tap snaps to the nearest place you can actually use, so small points on a phone are easy to hit
    const tg = targets(); const k = nearest(p, tg.keys(), 1.15);
    if (k) { const v = tg.get(k); if (v.main) { animate = true; chooseMain(v.main); } else if (v.bonus[0] === '@') { bsel.src = v.bonus.slice(1); render(); } else { animate = true; playTurn(pend.main + ' | ' + v.bonus); } return; }
    if (!pend) { const s = nearest(p, sourcesOnBoard(), .75); if (s) { const [x, y] = s.split(',').map(Number); sel = sel && sel.t === 'tile' && sel.x === x && sel.y === y ? null : { t: 'tile', x, y }; render(); return; } }
  }
  const t = boardTileFromEvent(ev);
  if (t) showInfo(t.kind, t.owner);   // a tile that can't move right now: show what it is
  if (!pend) { sel = null; render(); }
}
function onPanel(ev) {
  if (pressed) { pressed = false; return; }
  const a = ev.target.closest('[data-act]');
  if (a) { const act = a.dataset.act;
    if (act === 'accDone') setupDone();
    else if (act === 'skip' && pend) { animate = true; playTurn(pend.main + ' | S'); }
    else if (act === 'back') { pend = bsel = null; render(); }
    else if (act === 'desel') { sel = null; render(); }
    else if (act === 'again') beginSetup({ mode: G.mode, level: G.level, side: LS.get('skud.pick', {}).side || 'random' });
    else if (act === 'menu') { save(); showHome(); }
    return; }
  const bk = ev.target.closest('[data-bk]'); if (bk && pend) { const k = +bk.dataset.bk; bsel = bsel && bsel.k === k ? null : { k }; render(); return; }
  const u = ev.target.closest('[data-unpick]'); if (u) { setupUnpick(+u.dataset.unpick); return; }
  const tEl = ev.target.closest('img[data-k]'); if (!tEl) return; const k = +tEl.dataset.k, o = +tEl.dataset.o;
  if (SETUP) { setupClick(k, o); return; }
  const mine = humanTurn() && !busy && toMove() === o;
  if (mine && pend && bonusKinds().has(k)) { bsel = bsel && bsel.k === k ? null : { k }; render(); return; }
  if (mine && !pend && plantKinds().has(k)) { sel = sel && sel.t === 'plant' && sel.k === k ? null : { t: 'plant', k }; render(); return; }
  showInfo(k, o);
}

// ---------------- screens ----------------
function showHome() {
  G = null; SETUP = null;
  const R = getR(); const lv = levels(); const pick = LS.get('skud.pick', { level: lv[Math.min(2, lv.length - 1)].id, side: 'random' });
  $('main').innerHTML = `
  <div class="card"><h2>Play SkudZero</h2>
    <div class="muted">SkudZero taught itself Skud Pai Sho by playing millions of positions against itself. Pick a level; your rating changes when you finish a game.</div>
    <div class="levels">${lv.map(l => `<button data-level="${esc(l.id)}" class="${l.id === pick.level ? 'sel' : ''}">${esc(l.name)}<small>about ${l.elo} rating</small></button>`).join('')}</div>
    <div class="row" style="margin-bottom:12px"><span class="muted">You play</span>
      ${[['random', 'Random'], ['guest', 'Guest (moves first)'], ['host', 'Host']].map(([v, t]) => `<button data-side="${v}" class="${pick.side === v ? 'sel' : ''}">${t}</button>`).join('')}</div>
    <button class="primary" id="goBot">Start game</button>
  </div>
  <div class="card"><h2>Two players</h2><div class="muted" style="margin-bottom:10px">Play a friend on this device. Not rated.</div><button id="goTwo">Start two-player game</button></div>
  <div class="card small muted">Your rating: <b style="color:var(--ink)">${R.r}</b> after ${R.games} rated game${R.games === 1 ? '' : 's'} (${R.w} won, ${R.l} lost, ${R.d} drawn). It is kept in this browser.
    Bot ratings are anchored on a fixed rule-based engine at 1500 and are still being calibrated. Current SkudZero network: ${esc((LATEST.net && LATEST.net.name) || '')}.<br>
    Rules: <a href="https://skudpaisho.com/site/games/skud-pai-sho/" target="_blank" rel="noopener">Skud Pai Sho at The Garden Gate</a>. Tile and board art: The Garden Gate (<a href="https://skudpaisho.com" target="_blank" rel="noopener">skudpaisho.com</a>), GPL-3.0 (<a href="${ART}CREDITS.txt" target="_blank">credits</a>).</div>`;
  $('main').onclick = ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.level) { pick.level = b.dataset.level; LS.set('skud.pick', pick); showHome(); }
    else if (b.dataset.side) { pick.side = b.dataset.side; LS.set('skud.pick', pick); showHome(); }
    else if (b.id === 'goBot') beginSetup({ mode: 'bot', level: pick.level, side: pick.side });
    else if (b.id === 'goTwo') beginSetup({ mode: 'two' });
  };
  renderRating();
}
function showGame() {
  $('main').onclick = null;
  $('main').innerHTML = `
  <div id="newer"></div>
  <div class="game">
    <div class="g-top" id="top"></div>
    <div class="g-board"><div class="boardwrap"><svg class="board" id="board" viewBox="-9.15 -9.15 18.3 18.3"></svg><div class="toast" id="toast" hidden></div></div></div>
    <div class="g-status" id="status"></div>
    <div class="g-mine" id="mine"></div>
    <div class="g-more">
      <div class="row"><button id="btnUndo" hidden>Undo</button><button id="btnResign">Resign</button><button id="btnHome">Menu</button>
        <label class="small muted aidl"><input type="checkbox" id="aids"> Harmony aids</label></div>
      <div class="muted small" id="gameInfo"></div>
      <div class="muted small">Tip: press and hold any tile to see what it does.</div>
      <details><summary class="small">Moves</summary><div class="hist" id="hist"></div></details>
    </div>
  </div>`;
  const board = $('#board');
  board.addEventListener('click', onBoard);
  board.addEventListener('pointerdown', e => onPressStart(e, boardTileFromEvent));
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) board.addEventListener(ev, onPressEnd);
  board.addEventListener('contextmenu', e => e.preventDefault());
  for (const id of ['#top', '#status', '#mine']) { const el = $(id); el.addEventListener('click', onPanel);
    el.addEventListener('pointerdown', e => { const t = e.target.closest('img[data-k]'); if (t) onPressStart(e, () => ({ kind: +t.dataset.k, owner: +t.dataset.o })); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, onPressEnd);
    el.addEventListener('contextmenu', e => e.preventDefault()); }
  $('#toast').onclick = hideInfo;
  $('#aids').onchange = e => { LS.set('skud.aids', e.target.checked); render(); };
  $('#btnHome').onclick = () => {
    if (G && !done() && G.mode === 'bot' && G.turns.length >= 2) { if (!confirm('Leave this game? It will count as a loss.')) return; finish(G.human); }
    else if (G && !done()) G.over = true;
    save(); showHome(); };
  $('#btnResign').onclick = () => { if (busy || !G || done()) return; if (!confirm('Resign this game?')) return; finish(G.mode === 'bot' ? G.human : toMove()); render(); };
  $('#btnUndo').onclick = async () => { if (busy || !G || !G.turns.length) return; const turns = G.turns.slice(0, -1); G.over = false; G.result = null; G.turns = [];
    let r = await call('new', { opening: G.opening, seed: G.seed, load: G.load }); lastTurn = null; for (const t of turns) { r = await call('play', { turn: t }); G.turns.push(t); lastTurn = t; }
    S = r.state; L = r.turns; HARM = r.harm; sel = pend = bsel = null; save(); render(); };
}
async function checkNewer() {
  try { const lt = await (await fetch('latest.json?t=' + Date.now(), { cache: 'no-store' })).json();
    const el = $('#newer'); if (!el || !G) return;
    if ((lt.net && lt.net.file !== G.net) || lt.app !== APP) el.innerHTML = `<div class="banner">A newer SkudZero (${esc(lt.net ? lt.net.name : '')}) is available. Your current game keeps the version it started with; the new one is used from your next game.</div>`;
  } catch (e) {}
}

// ---------------- start ----------------
(async () => {
  document.body.innerHTML = `<header><h1>Skud Pai Sho <small>vs SkudZero</small></h1><div class="rating" id="rating"></div></header><main><div class="card">Loading SkudZero…</div></main>`;
  for (let o = 0; o < 2; o++) for (let k = 0; k < 12; k++) { const im = new Image(); im.src = tileImg(o, k); }
  const saved = LS.get('skud.game', null);
  try { await startEngine(saved && !saved.over && saved.net ? saved.net : (LATEST.net && LATEST.net.file)); }
  catch (e) { $('main').innerHTML = `<div class="card">Could not start SkudZero: ${esc(e.message)}. Your browser may be too old (it needs WebAssembly SIMD).</div>`; return; }
  if (!(saved && !saved.over && await resume(saved))) showHome();
  const p0 = LS.get('skud.pending', null); if (p0) { LS.set('skud.pending', null); beginSetup(p0); }
  setInterval(checkNewer, 5 * 60 * 1000);
})();
})();
