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
    await go(G); const normal = st(); shot('1-normal'); await go(G + '&lab=cka-1'); let s = st(); check('lesson opens in full screen', s.full && same(s.b, disp), s); shot('2-lesson'); say('overlay', await js('JSON.stringify({v:navigator.windowControlsOverlay.visible,r:navigator.windowControlsOverlay.getTitlebarAreaRect(),w:innerWidth,h:innerHeight})'));
    await js('history.back()'); await sleep(2500); s = st(); check('leaving gives the earlier window', !s.full && !s.max && same(s.b, normal.b), s);
    w.maximize(); await sleep(1500); const max = st(); await go(G + '&lab=cka-2'); s = st(); check('from a maximized window: full screen', s.full && same(s.b, disp), s); shot('3-lesson-from-maximized'); await go(G); s = st(); check('the maximized window is back', !s.full && s.max && same(s.b, max.b), s); shot('4-maximized-again');
    const h = w.webContents.navigationHistory; const urls = h.getAllEntries().map((e) => e.url.slice(21)); check('no lesson is left in the history', !urls.slice(0, h.getActiveIndex() + 1).some((u) => /lab=/.test(u)), urls);
    w.unmaximize(); await sleep(1500); check('the normal size is kept too', same(st().b, normal.b), st());
    await go(G + '&lab=cka-3'); for (const k of ['{ESC}', '{F11}', '{F11}']) { ps('keys.ps1', k); await sleep(2500); say('  key', k, st(), labScreen.isOpen()); if (k === '{ESC}') check('ESC stays in the lesson', st().full); } check('F11 opens it again', st().full && labScreen.isOpen(), keys);
    const bar = () => js("document.getElementById('edutime-lab-buttons')?.childElementCount||0");
    check('the three buttons are shown', await bar() === 3); ps('click.ps1', disp.width - 69, 18); await sleep(2500); s = st(); check('the middle button leaves the full screen', !s.full && same(s.b, normal.b) && await bar() === 0, s); shot('5-after-middle-button'); await js('history.back()'); await sleep(2000); check('leaving the lesson changes nothing more', same(st().b, normal.b), st());
    await go(G); await go(G + '&lab=cka-4'); ps('click.ps1', disp.width - 115, 18); await sleep(2500); check('the first button minimizes', w.isMinimized()); shot('7-after-first-button'); w.restore(); await sleep(2000); s = st(); check('back from the taskbar: full screen still', s.full && same(s.b, disp) && await bar() === 3, s); shot('8-restored'); await js('location.reload()'); await sleep(2500); check('after a reload: full screen with its buttons', st().full && await bar() === 3);
    labScreen.onTerminal(true); await go(G); check('Random terminal keeps it', st().full); labScreen.onTerminal(false); await sleep(2000); check('and closes it', !st().full, st());
  } catch (e) { bad++; say('FAILED', e.stack); }
  try { const w = BrowserWindow.getAllWindows()[0]; w.webContents.executeJavaScript("history.pushState({},'','/exam-tasks?group=cka&lab=cka-5')"); await sleep(2500); let closed = false; w.on('closed', () => { closed = true; }); app.on('window-all-closed', () => {}); ps('click.ps1', screen.getPrimaryDisplay().bounds.width - 23, 18); await sleep(2000); check('the last button closes', closed); } catch (e) { bad++; say('FAILED', e.message); }
  say(bad ? 'PROBLEMS ' + bad : 'ALL OK'); app.exit(bad ? 1 : 0);
});
