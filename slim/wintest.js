// starts the published Windows program, opens the CKS exam several times from a clean state and measures the time
const { spawn, execSync } = require('child_process'); const fs = require('fs'); const path = require('path'); const os = require('os');
const [exe, runs, limit, mode] = [process.argv[2], Number(process.argv[3] || 3), Number(process.argv[4] || 900), process.argv[5] || 'api'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);
class Page {
  static async open(port) { for (let i = 0; i < 90; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const p = l.find((x) => x.type === 'page'); if (p) { const o = new Page(); await o.connect(p.webSocketDebuggerUrl); return o; } } catch (_) {} await sleep(1000); } throw new Error('no window'); }
  connect(u) { this.n = 0; this.w = new Map(); this.ws = new WebSocket(u); this.ws.onmessage = (m) => { const d = JSON.parse(m.data); const f = this.w.get(d.id); if (f) { this.w.delete(d.id); f(d); } }; return new Promise((ok, no) => { this.ws.onopen = ok; this.ws.onerror = no; }); }
  send(method, params = {}) { const id = ++this.n; return new Promise((ok, no) => { const t = setTimeout(() => no(new Error('timeout ' + method)), 900000); this.w.set(id, (d) => { clearTimeout(t); ok(d.result || d); }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  async js(expression) { const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; }
  async shot(file) { const r = await this.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); }
}
module.exports = { Page, sleep, log };
async function main() {
  const dbg = path.join(os.tmpdir(), 'edutime-demo-debug.log'); try { fs.unlinkSync(dbg); } catch (_) {}
  const child = spawn(exe, ['--remote-debugging-port=9222', '--no-sandbox'], { stdio: 'ignore' }); child.on('exit', (c) => log('program ended', c));
  let page = await Page.open(9222); await sleep(8000); log('window:', await page.js('location.href'));
  await page.js("window.eduTimeAPI.openLauncher({directLauncher:true,mode:'manager'})").catch((e) => log(e.message)); await sleep(5000); page = await Page.open(9222); log('window:', (await page.js('location.href')).replace(/.*\//, ''));
  log('version', JSON.stringify(await page.js('window.eduTimeAPI.getDesktopConfig()')).slice(0, 200)); log('runtime', JSON.stringify(await page.js('window.eduTimeAPI.ensureRuntime()')).slice(0, 200));
  const pack = (await page.js('window.eduTimeAPI.listExamPacks()')); const c = (Array.isArray(pack) ? pack : pack.packs || []).find((p) => p.id === 'cks-exam'); log('pack', JSON.stringify(c).slice(0, 500));
  const secs = [];
  for (let n = 1; n <= runs; n++) {
    const t0 = Date.now(); const r = await page.js("window.eduTimeAPI.startLocalLabExam({examId:'cks-exam',practiceMode:true})"); log(`run ${n}:`, JSON.stringify(r).slice(0, 300)); if (!r.success) throw new Error(r.error);
    let p, last = ''; for (;;) { p = await page.js("window.eduTimeAPI.checkLabWebReady({ports:[5055,8088],examId:'cks-exam'})"); const s = `${p.accel || ''} ${p.statusText || ''}`; if (s !== last) { last = s; log(`  ${Math.round((Date.now() - t0) / 1000)}s ${s}`); } if (p.ready || p.crashed || Date.now() - t0 > limit * 1000) break; await sleep(1200); }
    const s = Math.round((Date.now() - t0) / 1000); secs.push(p.ready ? s : `>${s}`); log(`run ${n}: ready=${p.ready} after ${s}s accel=${p.accel} ${p.error || ''}`);
    if (p.ready) for (const q of ['8088/', '5055/status?examId=cks']) try { const x = await fetch('http://127.0.0.1:' + q); log('  ', q, x.status); } catch (e) { log('  ', q, e.message); }
    await page.js('window.eduTimeAPI.stopLocalLabExam({wipeFiles:true})'); await sleep(6000);
  }
  log('SECONDS', secs.join(' ')); console.log(fs.readFileSync(dbg, 'utf8').split('\n').filter((l) => /\[Lab\]/.test(l)).map((l) => l.slice(0, 260)).join('\n'));
  try { execSync(`taskkill /F /T /PID ${child.pid}`, { stdio: 'ignore' }); } catch (_) {} process.exit(0);
}
if (require.main === module) main().catch((e) => { console.log('FAILED', e.message); try { console.log(fs.readFileSync(path.join(os.tmpdir(), 'edutime-demo-debug.log'), 'utf8').slice(-4000)); } catch (_) {} process.exit(1); });
