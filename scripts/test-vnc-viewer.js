// Konsol səhifəsinin skripti saxta DOM və WebSocket ilə işlədilir
const assert = require('node:assert/strict');
const vm = require('node:vm');
const launcher = require('../labLauncher');
const html = launcher._buildVncViewerHtml();
const code = /<script>([\s\S]*)<\/script>/.exec(html)[1];

function page() {
  const els = {}, win = {}, sockets = [], timers = [];
  const el = () => { const l = {}; return { l, style: {}, clientWidth: 1600, clientHeight: 900, width: 800, height: 600, hidden: false,
    addEventListener: (t, f) => (l[t] ||= []).push(f), fire: (t, e = {}) => (l[t] || []).forEach((f) => f({ preventDefault() {}, stopPropagation() {}, ...e })),
    getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }), focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) }; };
  class WS { constructor() { this.readyState = 1; this.sent = []; sockets.push(this); } send(b) { this.sent.push([...b]); } close() { this.readyState = 3; } }
  const ctx = { document: { getElementById: (id) => (els[id] ||= el()) }, window: { addEventListener: (t, f) => (win[t] ||= []).push(f) },
    location: { protocol: 'http:', host: 'x' }, WebSocket: WS, ResizeObserver: class { constructor(f) { this.f = f; } observe() { this.f(); } },
    navigator: { platform: 'MacIntel', clipboard: { readText: async () => 'aB' } }, fetch: () => Promise.reject(new Error('yox')), Uint8Array, console,
    setTimeout: (f, ms) => timers.push({ f, ms }), clearTimeout: (n) => { if (n) timers[n - 1] = null; }, setInterval: () => 1, clearInterval() {} };
  vm.runInNewContext(code, ctx);
  return { els, win, sockets, timers };
}
const keys = (ws) => ws.sent.filter((b) => b[0] === 4 && b.length === 8).map((b) => [b[1], (b[4] << 24 | b[5] << 16 | b[6] << 8 | b[7]) >>> 0]);

(async () => {
  let p = page(); const [a] = p.sockets;
  p.els.reconnectBtn.fire('click');
  assert.equal(p.sockets.length, 2);
  a.onclose(); a.onerror(); a.onmessage({ data: new Uint8Array(12).buffer }); // köhnə soketin gecikmiş hadisələri
  assert.equal(p.timers.filter(Boolean).length, 0, 'yeni qoşulma planlanmamalıdır');
  assert.equal(p.sockets.length, 2); assert.equal(p.sockets[1].readyState, 1); assert.equal(p.sockets[1].sent.length, 0);
  p.sockets[1].onclose(); p.sockets[1].onclose();
  assert.equal(p.timers.filter(Boolean).length, 1, 'real kəsilmədə bir dəfə qoşulur');

  p = page(); const ws = p.sockets[0], c = p.els.screen;
  c.fire('keydown', { key: 'Control', code: 'ControlLeft' }); c.fire('keydown', { key: 'A', code: 'KeyA', shiftKey: true });
  c.fire('keyup', { key: 'a', code: 'KeyA' });
  assert.deepEqual(keys(ws), [[1, 0xffe3], [1, 65], [0, 65]]);
  c.fire('blur'); p.win.blur.forEach((f) => f());
  assert.deepEqual(keys(ws).slice(3), [[0, 0xffe3]], 'fokus itəndə bir dəfə buraxılır');
  c.fire('keydown', { ctrlKey: true, shiftKey: true, key: 'V', code: 'KeyV' });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(keys(ws).slice(4), [[1, 97], [0, 97], [1, 66], [0, 66]], 'Ctrl+Shift+V');
  c.fire('keydown', { metaKey: true, key: 'v', code: 'KeyV' });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(keys(ws).slice(8), [[1, 97], [0, 97], [1, 66], [0, 66]], 'Mac: Cmd+V');
  assert.equal(c.style.height, '900px'); assert.equal(c.style.width, '1200px');
  console.log('VNC konsol testləri keçdi'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
