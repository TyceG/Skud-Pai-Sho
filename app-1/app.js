// Skud Pai Sho vs SkudZero — the page. The rules and SkudZero run in worker.js (WebAssembly).
(() => {
'use strict';
const APP = window.SKUD_APP || 'app-1';
let LATEST = window.SKUD_LATEST || {};
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };

// ---------------- names ----------------
const KIND = ['Rose', 'Chrysanthemum', 'Rhododendron', 'Jasmine', 'Lily', 'White Jade', 'White Lotus', 'Orchid', 'Rock', 'Wheel', 'Knot', 'Boat'];
const SHORT = ['R3', 'R4', 'R5', 'W3', 'W4', 'W5', 'Lo', 'Or', 'Rk', 'Wh', 'Kn', 'Bt'];
const PLAYER = ['Host', 'Guest'];           // player 1 (Guest) moves first
const HOW = ['completed a Harmony Ring', 'won on Harmonies when the last basic flower was planted', 'reached the turn limit', 'had no legal move'];
const TURN_LIMIT = 240;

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
// Bot ratings are fixed (anchored on the Champion = 1500); a player's rating moves with ordinary Elo against them.
const R0 = { r: 1000, games: 0, w: 0, l: 0, d: 0, hist: [] };
const getR = () => Object.assign({}, R0, LS.get('skud.rating', {}));
function rate(botElo, score) {
  const R = getR(); const k = R.games < 20 ? 40 : 20; const e = 1 / (1 + Math.pow(10, (botElo - R.r) / 400));
  const delta = Math.round(k * (score - e)); R.r += delta; R.games++; if (score === 1) R.w++; else if (score === 0) R.l++; else R.d++;
  R.hist.push({ t: Date.now(), bot: botElo, s: score, r: R.r }); if (R.hist.length > 200) R.hist.shift(); LS.set('skud.rating', R); return delta;
}
function levels() { return (LATEST.levels && LATEST.levels.length) ? LATEST.levels : [{ id: 'full', name: 'Full strength', sims: 400, elo: 1550 }]; }

// ---------------- game state ----------------
let G = null;        // {mode, level, human, opening, seed, turns[], over, result, net, app, rated}
let S = null, L = [];// engine state array and legal turns for the side to move
let busy = false;
let sel = null;      // {t:'tile',x,y} | {t:'plant',k}
let pend = null;     // {main, bonus[]} while choosing the bonus
let bsel = null;     // {cat:'A'|'P'|'boat', k, src}
let lastTurn = null; // last played turn (for highlighting)

const save = () => { if (G) LS.set('skud.game', G); };
const toMove = () => S ? S[192] : 1;
const done = () => S && (S[193] === 1 || G.over);
const humanTurn = () => G && !done() && (G.mode === 'two' || toMove() === G.human);

async function newGame(opts) {
  try { const lt = await (await fetch('latest.json?t=' + Date.now(), { cache: 'no-store' })).json(); LATEST = lt; } catch (e) {}
  if (LATEST.app && LATEST.app !== APP) { LS.set('skud.game', null); LS.set('skud.pending', opts); location.reload(); return; }
  const net = (LATEST.net && LATEST.net.file) || loadedNet;
  await useNet(net);
  const seed = (Math.random() * 2 ** 31) | 0, opening = (Math.random() * 6) | 0;
  let human = opts.side === 'random' ? (Math.random() < .5 ? 0 : 1) : opts.side === 'host' ? 0 : 1;
  G = { mode: opts.mode, level: opts.level, human, opening, seed, turns: [], over: false, result: null, net, netName: (LATEST.net && LATEST.net.name) || '', app: APP, rated: opts.mode === 'bot', started: Date.now() };
  const r = await call('new', { opening, seed }); S = r.state; L = r.turns; sel = pend = bsel = null; lastTurn = null;
  save(); showGame(); afterChange();
}
async function resume(g) {
  G = g; await useNet(g.net);
  let r = await call('new', { opening: g.opening, seed: g.seed });
  for (const t of g.turns) { r = await call('play', { turn: t }); if (!r.legal) { G = null; LS.set('skud.game', null); return false; } lastTurn = t; }
  S = r.state; L = r.turns; showGame(); afterChange(); return true;
}
async function playTurn(t) {
  const r = await call('play', { turn: t }); if (!r.legal) { flash('That move is not legal.'); return false; }
  G.turns.push(t); lastTurn = t; S = r.state; L = r.turns; sel = pend = bsel = null; save(); afterChange(); return true;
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
  const wait = 450 - (performance.now() - t0); if (wait > 0) await new Promise(r => setTimeout(r, wait));   // never snap back instantly
  busy = false;
  if (!turn) { finish(); render(); return; }
  await playTurn(turn);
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
function mainsFrom(selection) {
  const out = new Map();
  for (const t of L) { const [m] = split(t); const a = m.split(' ');
    if (selection.t === 'tile' && a[0] === 'M' && +a[1] === selection.x && +a[2] === selection.y) out.set(a[3] + ',' + a[4], m);
    if (selection.t === 'plant' && a[0] === 'P' && +a[1] === selection.k) out.set(a[2] + ',' + a[3], m); }
  return out;   // "x,y" -> main
}
function sourcesOnBoard() { const s = new Set(); for (const t of L) { const a = split(t)[0].split(' '); if (a[0] === 'M') s.add(a[1] + ',' + a[2]); } return s; }
function plantKinds() { const s = new Set(); for (const t of L) { const a = split(t)[0].split(' '); if (a[0] === 'P') s.add(+a[1]); } return s; }
function chooseMain(m) {
  const opts = L.filter(t => t === m || t.startsWith(m + ' | '));
  if (opts.includes(m)) { playTurn(m); return; }
  pend = { main: m, bonus: opts.map(t => split(t)[1]) }; sel = null; bsel = null;
  const only = pend.bonus.filter(b => b !== 'S');
  render();
}
function bonusTargets() {
  const out = new Map(); if (!pend || !bsel) return out;
  for (const b of pend.bonus) { const a = b.split(' '), n = nums(b);
    if (bsel.cat === 'A' && a[0] === 'A' && n[0] === bsel.k) out.set(n[1] + ',' + n[2], b);
    if (bsel.cat === 'P' && a[0] === 'P' && n[0] === bsel.k) out.set(n[1] + ',' + n[2], b);
    if (bsel.cat === 'boat' && !bsel.src && (a[0] === 'X' || a[0] === 'B')) out.set(n[0] + ',' + n[1], a[0] === 'X' ? b : '@' + n[0] + ',' + n[1]);
    if (bsel.cat === 'boat' && bsel.src && a[0] === 'B' && n[0] + ',' + n[1] === bsel.src) out.set(n[2] + ',' + n[3], b); }
  return out;
}

// ---------------- board drawing ----------------
const NS = 'http://www.w3.org/2000/svg';
function validPt(x, y) { const ay = Math.abs(y), ax = Math.abs(x), w = ay <= 4 ? 8 : 12 - ay; return ay <= 8 && ax <= w; }
const isGate = (x, y) => (Math.abs(x) === 8 && y === 0) || (Math.abs(y) === 8 && x === 0);
function garden(x, y) { const ax = Math.abs(x), ay = Math.abs(y); if (!x || !y || ax + ay > 6) return -1; return x * y > 0 ? 0 : 1; }   // 0 red, 1 white
let boardBase = null;
function baseSvg() {
  if (boardBase) return boardBase;
  let h = `<circle cx="0" cy="0" r="9.35" fill="#c9a66b"/><circle cx="0" cy="0" r="9.05" fill="#dcbf86"/>`;
  for (let y = -8; y <= 8; y++) for (let x = -8; x <= 8; x++) { if (!validPt(x, y)) continue; const g = garden(x, y);
    if (g >= 0) h += `<rect x="${x - .5}" y="${-y - .5}" width="1" height="1" fill="${g ? '#efe7d4' : '#c96a5a'}" opacity=".85"/>`; }
  for (let y = -8; y <= 8; y++) { const w = Math.abs(y) <= 4 ? 8 : 12 - Math.abs(y); h += `<line x1="${-w}" y1="${-y}" x2="${w}" y2="${-y}" stroke="#7a6440" stroke-width=".035"/>`; }
  for (let x = -8; x <= 8; x++) { const w = Math.abs(x) <= 4 ? 8 : 12 - Math.abs(x); h += `<line x1="${x}" y1="${-w}" x2="${x}" y2="${w}" stroke="#7a6440" stroke-width=".035"/>`; }
  for (const [x, y] of [[8, 0], [-8, 0], [0, 8], [0, -8]]) h += `<circle cx="${x}" cy="${-y}" r=".48" fill="#e9d9b0" stroke="#7a6440" stroke-width=".06"/>`;
  h += `<line x1="-8.6" y1="0" x2="8.6" y2="0" stroke="#7a6440" stroke-width=".07" opacity=".45"/><line x1="0" y1="-8.6" x2="0" y2="8.6" stroke="#7a6440" stroke-width=".07" opacity=".45"/>`;
  return boardBase = h;
}
const FILL = ['#c8423a', '#d9662f', '#b52d55', '#f4f0e4', '#f3ead0', '#e8f0e6', '#f6d1e0', '#c9b6e8', '#8a8a85', '#9c7a52', '#6d8a6a', '#5f7f9c'];
function tileSvg(owner, kind, x, y, extra = '') {
  const ring = owner === 0 ? '#9a7b2e' : '#2f4e6b', dark = kind >= 3 && kind <= 7;
  const label = kind < 6 ? String(3 + kind % 3) : SHORT[kind];
  return `<g transform="translate(${x},${-y})" ${extra}><circle r=".44" fill="${FILL[kind]}" stroke="${ring}" stroke-width=".11"/>` +
    (kind < 6 ? `<circle r=".3" fill="none" stroke="${kind < 3 ? '#fff' : '#b0463a'}" stroke-width=".03" opacity=".55"/>` : '') +
    `<text y=".13" text-anchor="middle" font-size="${kind < 6 ? .4 : .32}" font-weight="700" fill="${dark ? '#3a2a20' : '#fff'}" font-family="system-ui,sans-serif">${label}</text></g>`;
}
function tilesFromState(st, previewMain) {
  const tiles = [];
  for (let id = 0; id < 48; id++) { const o = 4 * id; if (st[o + 3] === 0) tiles.push({ id, owner: id >= 24 ? 1 : 0, kind: st[o + 2], x: st[o], y: st[o + 1] }); }
  if (previewMain) { const a = previewMain.split(' ').map((v, i) => i ? +v : v); const p = toMove();
    if (a[0] === 'M') { for (let i = tiles.length - 1; i >= 0; i--) if (tiles[i].x === a[3] && tiles[i].y === a[4]) tiles.splice(i, 1); const t = tiles.find(t => t.x === a[1] && t.y === a[2]); if (t) { t.x = a[3]; t.y = a[4]; t.moved = true; } }
    else tiles.push({ id: -1, owner: p, kind: a[1], x: a[2], y: a[3], moved: true }); }
  return tiles;
}
function render() {
  if (!G || !S) return;
  const svg = $('#board'); if (!svg) return;
  const tiles = tilesFromState(S, pend && pend.main);
  let h = baseSvg();
  if (lastTurn && !pend) { const [m, b] = split(lastTurn); const a = m.split(' ').map(Number);
    const pts = m[0] === 'M' ? [[a[1], a[2]], [a[3], a[4]]] : [[a[2], a[3]]];
    if (b) { const n = nums(b); if (b[0] === 'A' || b[0] === 'P') pts.push([n[1], n[2]]); else if (b[0] === 'X') pts.push([n[0], n[1]]); else if (b[0] === 'B') pts.push([n[0], n[1]], [n[2], n[3]]); }
    for (const [x, y] of pts) h += `<circle cx="${x}" cy="${-y}" r=".55" fill="#ffe28a" opacity=".55"/>`; }
  for (const t of tiles) h += tileSvg(t.owner, t.kind, t.x, t.y);
  const mine = humanTurn() && !busy;
  if (mine && !pend) {
    if (!sel) for (const k of sourcesOnBoard()) { const [x, y] = k.split(',').map(Number); h += `<circle cx="${x}" cy="${-y}" r=".5" fill="none" stroke="#fff" stroke-width=".05" opacity=".35"/>`; }
    if (sel) { if (sel.t === 'tile') h += `<circle cx="${sel.x}" cy="${-sel.y}" r=".55" fill="none" stroke="#ffd54a" stroke-width=".12"/>`;
      for (const k of mainsFrom(sel).keys()) { const [x, y] = k.split(',').map(Number); h += `<circle cx="${x}" cy="${-y}" r=".2" fill="#2e9e5b" stroke="#fff" stroke-width=".05"/>`; } }
  }
  if (mine && pend) { for (const [k, v] of bonusTargets()) { const [x, y] = k.split(',').map(Number); h += `<circle cx="${x}" cy="${-y}" r=".24" fill="#e0952f" stroke="#fff" stroke-width=".05"/>`; }
    if (bsel && bsel.src) { const [x, y] = bsel.src.split(',').map(Number); h += `<circle cx="${x}" cy="${-y}" r=".55" fill="none" stroke="#ffd54a" stroke-width=".12"/>`; } }
  svg.innerHTML = h;
  renderSide();
}
function reserveOf(owner) {
  const c = {}; for (let id = owner * 24; id < owner * 24 + 24; id++) { const o = 4 * id; if (S[o + 3] === 1) c[S[o + 2]] = (c[S[o + 2]] || 0) + 1; } return c;
}
function chip(owner, kind, n, cls = '', attr = '') {
  return `<div class="res ${cls}" ${attr} title="${KIND[kind]}"><svg viewBox="-.5 -.5 1 1">${tileSvg(owner, kind, 0, 0)}</svg>${n > 1 ? '×' + n : ''}</div>`;
}
function renderSide() {
  const p = toMove(), mine = humanTurn() && !busy;
  const pk = mine && !pend ? plantKinds() : new Set();
  const names = G.mode === 'bot' ? (o => o === G.human ? 'You' : 'SkudZero') : (o => PLAYER[o]);
  let h = '';
  for (const o of [1 - (G.mode === 'bot' ? G.human : 1), G.mode === 'bot' ? G.human : 1]) {
    const res = reserveOf(o); let chips = '';
    for (const k of Object.keys(res).map(Number).sort((a, b) => a - b)) {
      const can = o === p && pk.has(k); chips += chip(o, k, res[k], can ? 'can' + (sel && sel.t === 'plant' && sel.k === k ? ' on' : '') : '', can ? `data-plant="${k}"` : '');
    }
    h += `<div class="card" style="margin:0;padding:12px"><div class="who"><span class="dot ${o ? 'guest' : 'host'}"></span>${esc(names(o))} <span class="muted">· ${PLAYER[o]}${p === o && !done() ? ' · to move' : ''}</span></div><div class="reserve">${chips || '<span class="muted small">nothing left to plant</span>'}</div></div>`;
  }
  $('#players').innerHTML = h;
  // status + bonus tray
  let st = '', tray = '';
  if (done()) {
    const r = G.result || {}; const w = r.w;
    const who = w === 2 ? null : (G.mode === 'bot' ? (w === G.human ? 'You' : 'SkudZero') : PLAYER[w]);
    st = `<div class="over">${w === 2 ? 'Draw' : who + (who === 'You' ? ' win!' : ' wins')}</div><div class="muted">${r.how === -1 ? (w === 2 ? '' : (G.mode === 'bot' ? (w === G.human ? 'SkudZero resigned.' : 'You resigned.') : PLAYER[1 - w] + ' resigned.')) : w === 2 ? (r.how === 2 ? 'The turn limit was reached.' : 'Both completed a ring at once.') : HOW[r.how] || ''}</div>`;
    if (r.delta != null) st += `<div class="small" style="margin-top:6px">Rating ${r.delta >= 0 ? '+' : ''}${r.delta} → <b>${getR().r}</b></div>`;
  } else if (busy) st = `<span class="thinking"></span>SkudZero is thinking…`;
  else if (mine) {
    if (pend) {
      st = 'You made a Harmony. Choose a bonus' + (pend.bonus.includes('S') ? ', or skip it.' : '.');
      const cats = new Map();
      for (const b of pend.bonus) { const a = b.split(' ');
        if (a[0] === 'A') cats.set('A' + a[1], { cat: 'A', k: +a[1], label: KIND[+a[1]] });
        else if (a[0] === 'P') cats.set('P' + a[1], { cat: 'P', k: +a[1], label: 'Plant ' + KIND[+a[1]] });
        else if (a[0] === 'X' || a[0] === 'B') cats.set('boat', { cat: 'boat', label: 'Boat' }); }
      for (const [key, c] of cats) tray += `<button data-bcat="${key}" class="${bsel && (bsel.cat + (bsel.k ?? '')) === (c.cat + (c.k ?? '')) ? 'sel' : ''}">${esc(c.label)}</button>`;
      if (pend.bonus.includes('S')) tray += `<button data-bskip="1">Skip bonus</button>`;
      tray += `<button data-cancel="1">Back</button>`;
      if (bsel) st += bsel.cat === 'boat' ? (bsel.src ? ' Now choose where the flower goes.' : ' Tap the tile to move or remove with the Boat.') : ' Tap a highlighted point.';
    } else st = sel ? 'Tap a green point to move there, or another tile.' : (G.mode === 'bot' ? 'Your move. Tap a tile, or a flower to plant.' : PLAYER[p] + ' to move.');
  } else st = 'Waiting…';
  $('#status').innerHTML = st; $('#tray').innerHTML = tray;
  $('#btnUndo').hidden = G.mode !== 'two'; $('#btnUndo').disabled = !G.turns.length || busy;
  $('#btnResign').hidden = done(); $('#btnResign').disabled = busy;
  $('#info').innerHTML = G.mode === 'bot' ? `${esc((levels().find(l => l.id === G.level) || {}).name || '')} · SkudZero ${esc(G.netName)} · opening ${esc(KIND[G.opening])}` : `Two players · opening ${esc(KIND[G.opening])}`;
  $('#hist').textContent = G.turns.map((t, i) => `${i + 1}. ${t}`).join('\n');
  renderRating();
}
function renderRating() { const R = getR(); const el = $('#rating'); if (el) el.innerHTML = `Rating <b>${R.r}</b>${R.games < 20 ? ' <span class="muted">(' + R.games + '/20)</span>' : ''}`; }

// ---------------- input ----------------
function pointFromEvent(ev) {
  const svg = $('#board'); const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse()); const x = Math.round(p.x), y = Math.round(-p.y);
  return Math.hypot(p.x - x, -p.y - y) < .55 && validPt(x, y) ? { x, y } : null;
}
function onBoard(ev) {
  if (!humanTurn() || busy) return; const q = pointFromEvent(ev); if (!q) return; const key = q.x + ',' + q.y;
  if (pend) {
    if (!bsel) return; const tg = bonusTargets(); const v = tg.get(key); if (!v) return;
    if (v[0] === '@') { bsel.src = v.slice(1); render(); return; }
    playTurn(pend.main + ' | ' + v); return;
  }
  if (sel) { const m = mainsFrom(sel).get(key); if (m) { chooseMain(m); return; } }
  if (sourcesOnBoard().has(key)) { sel = { t: 'tile', x: q.x, y: q.y }; render(); return; }
  sel = null; render();
}
function onSide(ev) {
  const b = ev.target.closest('[data-plant],[data-bcat],[data-bskip],[data-cancel]'); if (!b || !humanTurn() || busy) return;
  if (b.dataset.plant != null) { const k = +b.dataset.plant; sel = sel && sel.t === 'plant' && sel.k === k ? null : { t: 'plant', k }; render(); }
  else if (b.dataset.bcat) { const key = b.dataset.bcat; bsel = key === 'boat' ? { cat: 'boat' } : { cat: key[0], k: +key.slice(1) }; render(); }
  else if (b.dataset.bskip) playTurn(pend.main + ' | S');
  else if (b.dataset.cancel) { pend = bsel = null; render(); }
}
let flashT = 0; function flash(t) { const f = $('#flash'); if (!f) return; f.textContent = t; f.hidden = false; clearTimeout(flashT); flashT = setTimeout(() => f.hidden = true, 2600); }

// ---------------- screens ----------------
function showHome() {
  const R = getR(); const lv = levels(); const pick = LS.get('skud.pick', { level: lv[Math.min(2, lv.length - 1)].id, side: 'random' });
  $('main').innerHTML = `
  <div class="card"><h2>Play SkudZero</h2>
    <div class="muted">SkudZero taught itself Skud Pai Sho by playing millions of positions against itself. Pick a level; your rating changes when you finish a game.</div>
    <div class="levels">${lv.map(l => `<button data-level="${esc(l.id)}" class="${l.id === pick.level ? 'sel' : ''}">${esc(l.name)}<small>about ${l.elo} rating</small></button>`).join('')}</div>
    <div class="row" style="margin-bottom:12px"><span class="muted">You play</span>
      ${[['random', 'Random'], ['guest', 'Guest (move first)'], ['host', 'Host']].map(([v, t]) => `<button data-side="${v}" class="${pick.side === v ? 'sel' : ''}">${t}</button>`).join('')}</div>
    <button class="primary" id="goBot">Start game</button>
  </div>
  <div class="card"><h2>Two players</h2><div class="muted" style="margin-bottom:10px">Play a friend on this device. Not rated.</div><button id="goTwo">Start two-player game</button></div>
  <div class="card small muted">Your rating: <b style="color:var(--ink)">${R.r}</b> after ${R.games} rated game${R.games === 1 ? '' : 's'} (${R.w} won, ${R.l} lost, ${R.d} drawn). It is kept in this browser.
    Bot ratings are anchored on a fixed rule-based engine at 1500 and are still being calibrated. Current SkudZero network: ${esc((LATEST.net && LATEST.net.name) || '')}.</div>
  <details class="card"><summary>How to play</summary><div class="small" style="margin-top:8px">
    Skud Pai Sho is played on a round board with four gates. On your turn either <b>plant</b> a flower from your reserve into an open gate, or <b>move</b> one of your flowers on the board.
    Flowers that line up with a matching flower along a line, with nothing between, form a <b>Harmony</b>; forming a new Harmony earns a bonus (an accent tile, a special flower, or a basic flower planted).
    Red flowers can't stand in white gardens and white flowers can't stand in red gardens. A ring of Harmonies around the centre wins at once; otherwise, when a player plants their last basic flower,
    the player with more Harmonies crossing the centre lines wins.
    Tap a tile to see where it can go (green dots), or tap a flower in your reserve to plant it.</div></details>`;
  $('main').onclick = ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.level) { pick.level = b.dataset.level; LS.set('skud.pick', pick); showHome(); }
    else if (b.dataset.side) { pick.side = b.dataset.side; LS.set('skud.pick', pick); showHome(); }
    else if (b.id === 'goBot') newGame({ mode: 'bot', level: pick.level, side: pick.side });
    else if (b.id === 'goTwo') newGame({ mode: 'two', side: 'guest' });
  };
  renderRating();
}
function showGame() {
  $('main').onclick = null;
  $('main').innerHTML = `
  <div id="newer"></div>
  <div class="game">
    <div><div class="boardwrap"><svg class="board" id="board" viewBox="-9.5 -9.5 19 19"></svg></div></div>
    <div class="side" id="side">
      <div id="players" class="side"></div>
      <div class="card" style="margin:0;padding:12px"><div class="status" id="status"></div><div class="tray" id="tray"></div><div id="flash" class="muted small" hidden></div></div>
      <div class="row"><button id="btnUndo" hidden>Undo</button><button id="btnResign">Resign</button><button id="btnHome">Menu</button></div>
      <div class="muted small" id="info"></div>
      <details><summary class="small">Moves</summary><div class="hist" id="hist"></div></details>
    </div>
  </div>`;
  $('#board').addEventListener('click', onBoard);
  $('#side').addEventListener('click', onSide);
  $('#btnHome').onclick = () => { if (!done() && G.turns.length && G.mode === 'bot' && !confirm('Leave this game? It will count as a loss.')) return; if (!done() && G.mode === 'bot' && G.turns.length >= 2) { finish(G.human); } else if (!done()) { G.over = true; } save(); showHome(); };
  $('#btnResign').onclick = () => { if (busy || done()) return; if (!confirm('Resign this game?')) return; finish(G.mode === 'bot' ? G.human : toMove()); render(); };
  $('#btnUndo').onclick = async () => { if (busy || !G.turns.length) return; const turns = G.turns.slice(0, -1); G.over = false; G.result = null; G.turns = []; const r0 = await call('new', { opening: G.opening, seed: G.seed }); let r = r0; lastTurn = null; for (const t of turns) { r = await call('play', { turn: t }); G.turns.push(t); lastTurn = t; } S = r.state; L = r.turns; sel = pend = bsel = null; save(); render(); };
  render();
}
async function checkNewer() {
  try { const lt = await (await fetch('latest.json?t=' + Date.now(), { cache: 'no-store' })).json();
    const el = $('#newer'); if (!el || !G) return;
    if ((lt.net && lt.net.file !== G.net) || lt.app !== APP) el.innerHTML = `<div class="banner">A stronger SkudZero (${esc(lt.net ? lt.net.name : '')}) is available. Your current game keeps the version it started with; the new one is used from your next game.</div>`;
  } catch (e) {}
}

// ---------------- start ----------------
(async () => {
  document.body.innerHTML = `<header><h1>Skud Pai Sho <small>vs SkudZero</small></h1><div class="rating" id="rating"></div></header><main><div class="card">Loading SkudZero…</div></main>`;
  const saved = LS.get('skud.game', null);
  try { await startEngine(saved && !saved.over && saved.net ? saved.net : (LATEST.net && LATEST.net.file)); }
  catch (e) { $('main').innerHTML = `<div class="card">Could not start SkudZero: ${esc(e.message)}. Your browser may be too old (it needs WebAssembly SIMD).</div>`; return; }
  if (saved && !saved.over && await resume(saved)) {} else showHome();
  const pend0 = LS.get('skud.pending', null); if (pend0) { LS.set('skud.pending', null); newGame(pend0); }
  setInterval(checkNewer, 5 * 60 * 1000);
})();
})();
