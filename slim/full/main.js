// A window like the one of the program: a practice page opens in full screen and the window comes back as it was.
const { app, BrowserWindow, screen, ipcMain } = require('electron'); const { execFileSync } = require('child_process'); const fs = require('fs'); const http = require('http'); const path = require('path');
const labScreen = require('./labScreen'); const out = process.env.OUT; let bad = 0; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => fs.appendFileSync(path.join(out, 'result.txt'), a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' ') + '\n');
const check = (n, ok, more = '') => { if (!ok) bad++; say(ok ? 'OK  ' : 'BAD ', n, more); };
const ps = (f, ...a) => execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, f), ...a.map(String)], { encoding: 'utf8', timeout: 30000 });
const shot = (n) => { try { ps('shot.ps1', path.join(out, n + '.png')); } catch (e) { say('no picture', e.message.slice(0, 200)); } };
app.whenReady().then(async () => {
  try {
    say('electron', process.versions.electron, 'screen', screen.getPrimaryDisplay().bounds, 'work', screen.getPrimaryDisplay().workArea);
    http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<body style="margin:0;background:#15324a;color:#fff;font:20px sans-serif;height:3000px"><div style="position:sticky;top:0;background:#0b1120;padding:18px">top bar</div>page<input autofocus></body>'); }).listen(8123);
    const w = new BrowserWindow({ width: 900, height: 600, minWidth: 500, minHeight: 400, center: true, frame: false, titleBarStyle: 'hidden', titleBarOverlay: { color: '#0b1120', symbolColor: '#94a3b8', height: 36 }, autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.js') } }); ipcMain.handle('B', (_e, a) => { say('  button', a); labScreen.onButton(a); });
    labScreen.attach(w, { isLocked: () => false, logDebug: say }); const keys = [];
    w.webContents.on('before-input-event', (e, i) => { keys.push(i.key); labScreen.onKey(e, i); }); for (const n of ['enter-full-screen', 'leave-full-screen', 'maximize', 'unmaximize', 'minimize', 'restore']) w.on(n, () => say('  event', n));
    const B = 'http://127.0.0.1:8123/exam-tasks', G = B + '?group=cka'; await w.loadURL(B); w.focus(); const js = (c) => w.webContents.executeJavaScript(c, true); const go = async (u) => { await js(`history.pushState({},'','${u}')`); await sleep(2500); };
    const st = () => ({ full: w.isFullScreen(), max: w.isMaximized(), b: w.getBounds() }); const same = (a, b) => JSON.stringify(a) === JSON.stringify(b); const disp = screen.getPrimaryDisplay().bounds;
    const bar = () => w.setTitleBarOverlay({ height: 36, color: '#0b1120', symbolColor: '#94a3b8' });
    const trace = async (name) => { for (const t of [100, 400, 1000, 2500]) { await sleep(t); say('   ', name, t, st(), 'opened', labScreen.isOpen()); } };
    await go(G); w.maximize(); await sleep(1500); const max = st(); say('maximized', max);
    for (const [name, on] of [['plain', null], ['the buttons are set again on "maximize", as the program does', bar], ['the same, 400 ms later', () => setTimeout(bar, 400)]]) {
      w.removeAllListeners('maximize'); w.on('maximize', () => { say('  event maximize'); if (on) on(); });
      await js(`history.pushState({},'','${G}&lab=cka-1')`); await trace(name); check(name + ': full screen', st().full && same(st().b, disp), st());
      await js('history.back()'); await sleep(2500); check(name + ': maximized again', same(st(), max), st()); if (!st().max) { w.maximize(); await sleep(1500); }
    }
    w.removeAllListeners('maximize'); await js(`history.pushState({},'','${G}&lab=cka-1')`); await sleep(2500); bar(); await trace('the buttons are set while in full screen'); check('setting the buttons in full screen keeps it', st().full && same(st().b, disp), st());
  } catch (e) { bad++; say('FAILED', e.stack); }
  say(bad ? 'PROBLEMS ' + bad : 'ALL OK'); app.exit(bad ? 1 : 0);
});
