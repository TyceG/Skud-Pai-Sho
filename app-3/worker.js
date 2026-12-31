// SkudZero engine worker: the rules and SkudZero's search run here so the page never freezes.
// Messages in:  {id, op:'init', wasm, net} | {id, op:'net', net} | {id, op:'new', opening, seed} | {id, op:'turns'}
//               {id, op:'play', turn} | {id, op:'think', sims} | {id, op:'state'}
// Messages out: {id, ok, ...result}
let E = null, mem = null;
const dec = new TextDecoder(), enc = new TextEncoder();

function load(bytes) {
  const dv = () => new DataView(mem.buffer);
  const wasi = {
    clock_time_get: (id, pr, ptr) => { dv().setBigUint64(ptr, BigInt(Math.round(performance.now() * 1e6)), true); return 0; },
    clock_res_get: (id, p) => { dv().setBigUint64(p, 1000n, true); return 0; },
    fd_close: () => 0, fd_seek: () => 0, fd_read: () => 0, fd_fdstat_get: () => 0, fd_prestat_get: () => 8, fd_prestat_dir_name: () => 8,
    fd_write: (fd, iov, n, nw) => { const d = dv(); let t = 0; for (let i = 0; i < n; i++) t += d.getUint32(iov + 8 * i + 4, true); d.setUint32(nw, t, true); return 0; },
    proc_exit: () => { throw new Error('exit'); },
    environ_get: () => 0, environ_sizes_get: (a, b) => { dv().setUint32(a, 0, true); dv().setUint32(b, 0, true); return 0; },
    args_get: () => 0, args_sizes_get: (a, b) => { dv().setUint32(a, 0, true); dv().setUint32(b, 0, true); return 0; },
    random_get: (p, n) => { crypto.getRandomValues(new Uint8Array(mem.buffer, p, n)); return 0; },
    path_open: () => 44, sched_yield: () => 0,
  };
  const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), { wasi_snapshot_preview1: wasi });
  E = inst.exports; mem = E.memory; E._initialize && E._initialize();
}
function setNet(bytes) { const p = E.web_netbuf(bytes.byteLength); new Uint8Array(mem.buffer, p, bytes.byteLength).set(new Uint8Array(bytes)); return E.web_netload() === 1; }
function outStr(n) { return dec.decode(new Uint8Array(mem.buffer, E.web_out(), n)); }
function putStr(s) { const b = enc.encode(s); const p = E.web_in(b.length); new Uint8Array(mem.buffer, p, b.length + 1).set([...b, 0]); return p; }
function turns() { const n = E.web_turns(); if (!n) return []; const u = new Uint8Array(mem.buffer, E.web_out(), 1 << 20); let e = u.indexOf(0); if (e < 0) e = u.length; return dec.decode(u.subarray(0, e)).split('\n').filter(Boolean); }
function state() { const p = E.web_state(); return Array.from(new Int32Array(mem.buffer, p, 200)); }
function harmonies() { const p = E.web_harmonies(); const n = new Int32Array(mem.buffer, p, 1)[0]; return Array.from(new Int32Array(mem.buffer, p + 4, 5 * n)); }

onmessage = (ev) => {
  const m = ev.data; let r = {};
  try {
    if (m.op === 'init') { load(m.wasm); r.netOk = setNet(m.net); }
    else if (m.op === 'net') r.netOk = setNet(m.net);
    else if (m.op === 'new') { if (m.load) E.web_new2(m.opening, m.seed >>> 0, ...m.load[0], ...m.load[1]); else E.web_new(m.opening, m.seed >>> 0); r.state = state(); r.turns = turns(); r.harm = harmonies(); }
    else if (m.op === 'turns') r.turns = turns();
    else if (m.op === 'play') { r.legal = E.web_play(putStr(m.turn)) === 1; r.state = state(); r.turns = turns(); r.harm = harmonies(); }
    else if (m.op === 'think') { const t0 = performance.now(); const n = E.web_think(m.sims); r.turn = n ? outStr(n) : null; r.ms = performance.now() - t0; }
    else if (m.op === 'state') r.state = state();
    postMessage({ id: m.id, ok: true, ...r });
  } catch (e) { postMessage({ id: m.id, ok: false, error: String(e && e.message || e) }); }
};
