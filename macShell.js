'use strict';
// macShell.js — yalnız macOS: pəncərə düymələri üçün yer, menyu və qısayollar, pəncərənin ölçüsü/yeri,
// Mac-ın yatmaması, bildirişlər və "Problem bildir" faylı. Başqa sistemdə heç bir funksiya iş görmür.
const { app, Menu, BrowserWindow, Notification, dialog, powerSaveBlocker, screen, shell, webFrameMain } = require('electron');
const { execFile, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const isMac = process.platform === 'darwin';
const MIN_W = 500; // ekranın yarısına yerləşə bilsin
const MIN_H = 400;
const INSET = 84;               // üç düymənin tutduğu en (px)

let deps = null;                // main.js-dən: isLocked, isChromeHidden, logDebug, labLauncher, ...
let win = null;
let appFullScreen = false;
let boundsBeforeLab = null;

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function readState() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    if (![s.x, s.y, s.width, s.height].every(Number.isFinite)) return null;
    // Monitor çıxarılıbsa pəncərə görünməyən yerdə açılmasın
    const visible = screen.getAllDisplays().some(({ workArea: a }) =>
      s.x < a.x + a.width - 120 && s.x + s.width > a.x + 120 && s.y >= a.y - 5 && s.y < a.y + a.height - 60);
    const area = screen.getDisplayMatching(s).workArea;
    const size = { width: Math.max(MIN_W, Math.min(s.width, area.width)), height: Math.max(MIN_H, Math.min(s.height, area.height)) };
    return visible ? { x: s.x, y: s.y, ...size, maximized: Boolean(s.maximized) } : size;
  } catch (_) { return null; }
}

function busy() { return !deps || deps.isLocked() || deps.isChromeHidden(); }

function saveState() {
  if (!win || win.isDestroyed() || busy() || win.isFullScreen() || win.isMinimized() || boundsBeforeLab) return;
  try { fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch (_) {}
}

function windowOptions() {
  if (!isMac) return {};
  const s = readState() || {};
  const area = screen.getPrimaryDisplay().workArea;
  const { maximized, ...b } = s;
  return {
    width: Math.min(1280, area.width), height: Math.min(820, area.height), ...b, center: !Number.isFinite(b.x),
    minWidth: MIN_W, minHeight: MIN_H,
    frame: true, titleBarStyle: 'hidden', titleBarOverlay: false, trafficLightPosition: { x: 16, y: 12 },
    fullscreenable: true, maximizable: true
  };
}

// Düymələr soldadır: başlıq sola yer verir, Windows üçün sağda saxlanan 148px isə götürülür.
const HEADERS = ['.app-header', '[data-edutime-header="true"]', '.admin-header-card', '.dmca-topbar', '.titlebar'];
const sel = (prefix) => HEADERS.map((h) => `${prefix} ${h}`).join(',\n');
const css = !isMac ? '' : `
  ${sel('html.edutime-desktop.edutime-mac')} { padding-right: 16px !important; padding-left: var(--edu-mac-inset, ${INSET}px) !important; }
  ${sel('html.edutime-desktop.edutime-mac.edutime-mac-fullscreen')} { padding-left: 16px !important; }
  html.edutime-desktop.edutime-mac.edutime-mac-fullscreen .admin-wrapper { padding-top: 0 !important; }
  /* "hidden" bu qatları ayrıca sürüşən sahəyə çevirir, yuxarı panel də onlarla birgə gedirdi */
  html.edutime-mac body, html.edutime-mac #root, html.edutime-mac .ant-layout:has(> [data-edutime-header="true"], > .app-header),
  html.edutime-mac #root div:has(> [data-edutime-header="true"], > header.app-header) { overflow-x: clip !important; }
  /* Yan menyunun loqosu pəncərə düymələrinin altında qalmasın */
  html.edutime-mac:not(.edutime-mac-fullscreen) .ant-layout-sider-children > div:first-child { padding-left: var(--edu-mac-inset, ${INSET}px) !important; }
  html.edutime-mac:not(.edutime-mac-fullscreen) #root aside[data-edu-mac-side] { padding-top: 44px !important; }
`;

async function syncPage() {
  if (!isMac || !win || win.isDestroyed()) return;
  const hidden = busy();
  try { win.setWindowButtonVisibility(!hidden); } catch (_) {}
  const zoom = win.webContents.getZoomFactor() || 1;
  try {
    const h = await win.webContents.executeJavaScript(`(() => {
      const c = document.documentElement.classList;
      c.add('edutime-desktop', 'edutime-mac');
      c.remove('edutime-desktop-maximized');
      c.toggle('edutime-mac-fullscreen', ${appFullScreen});
      document.documentElement.style.setProperty('--edu-mac-inset', '${Math.ceil(INSET / zoom)}px');
      for (const a of document.querySelectorAll('#root aside')) { const cs = getComputedStyle(a); if (cs.position === 'fixed' && cs.top === '0px' && cs.left === '0px') a.dataset.eduMacSide = '1'; }
      const el = [...document.querySelectorAll(${JSON.stringify(HEADERS.join(','))})].find((e) => { const r = e.getBoundingClientRect(); return r.height > 20 && r.top < 10 && r.bottom > 20; });
      return el ? el.getBoundingClientRect().bottom : 0;
    })()`);
    if (!hidden && !appFullScreen && win && !win.isDestroyed()) {
      win.setWindowButtonPosition({ x: 16, y: h ? Math.round(Math.max(10, Math.min(34, (h * zoom) / 2 - 7))) : 12 });
    }
  } catch (_) {}
}

// Laboratoriya açılanda main.js pəncərəni böyüdür. Bitəndə əvvəlki ölçü qayıdır.
function onChromeHidden(hidden) {
  if (!isMac || !win || win.isDestroyed()) return;
  if (hidden) rememberBounds();
  if (!hidden) restoreAfterLab();
  buildMenu();
  syncPage();
}

function rememberBounds() {
  if (!isMac || !win || win.isDestroyed() || boundsBeforeLab || win.isFullScreen()) return;
  boundsBeforeLab = { bounds: win.getNormalBounds(), maximized: win.isMaximized() };
}

function restoreAfterLab() {
  if (!isMac || !win || win.isDestroyed() || deps.isLocked()) return false;
  const b = boundsBeforeLab;
  boundsBeforeLab = null;
  if (!b) return false;
  const apply = () => {
    if (!win || win.isDestroyed() || busy()) return;
    try {
      if (win.isMaximized() && !b.maximized) win.unmaximize();
      if (!b.maximized) win.setBounds(b.bounds);
    } catch (_) {}
    syncPage();
  };
  // Tam ekrandan çıxış animasiyası bitməmiş verilən ölçünü macOS nəzərə almır
  if (win.isFullScreen() || win.isKiosk() || labFull) win.once('leave-full-screen', () => setTimeout(apply, 80));
  else apply();
  return true;
}

// --- Laboratoriya tam ekranda: girəndə açılır, çıxanda əvvəlki hala qayıdır ------------------------------------------
let labFull = false;            // tam ekranı biz açmışıq (istifadəçi özü açıbsa, çıxanda toxunmuruq)
let onLabPage = false;
function labScreen(on) {
  if (!isMac || !win || win.isDestroyed() || deps.isLocked()) return;
  if (on && !labFull && !win.isFullScreen()) {
    labFull = true;
    win.setFullScreen(true);
  } else if (!on && labFull) {
    labFull = false;
    win.setFullScreen(false);
  }
}

const isLabUrl = (url) => { try { const u = new URL(url); return /\/(exam-tasks|exam-tasklar|tasks)$/.test(u.pathname) && u.searchParams.has('lab'); } catch (_) { return false; } };

function onPage(url) {
  const lab = isLabUrl(url);
  if (onLabPage && !lab) dropLabFromHistory();
  if (lab !== onLabPage) labScreen(lab);
  onLabPage = lab;
}

// Dərsdən çıxanda sayt siyahını yeni səhifə kimi açır, dərs isə tarixçədə qalır: "geri" yenidən dərsə salırdı
function dropLabFromHistory() {
  try {
    const h = win.webContents.navigationHistory;
    const here = h.getEntryAtIndex(h.getActiveIndex()).url;
    let i = h.getActiveIndex() - 1;
    if (i < 0 || !isLabUrl(h.getEntryAtIndex(i).url)) return;
    while (i >= 0 && (isLabUrl(h.getEntryAtIndex(i).url) || h.getEntryAtIndex(i).url === here)) {
      if (!h.removeEntryAtIndex(i)) return;
      i--;
    }
  } catch (e) { deps.logDebug('[Mac] tarixçə:', e.message); }
}

// Random rejimin ayrıca ünvanı yoxdur: terminal açılanda və bağlananda səhifə özü xəbər verir
let siteTells = false;          // yeni sayt (setLabFullScreen) özü deyir, aşağıdakı köhnə əlamətə baxmaq lazım deyil
function onTerminal(on) {
  siteTells = true;
  if (on || !onLabPage) labScreen(on);
}

// Köhnə sayt bunu başlığı gizlətməklə bildirir
function onPageChrome(hidden) {
  if (!isMac || siteTells || !win || win.isDestroyed()) return;
  if (!hidden) { if (!onLabPage) labScreen(false); return; }
  if (/[?&]group=sandbox\b/.test(win.webContents.getURL())) labScreen(true);
}

function setZoom(step) {
  const w = BrowserWindow.getFocusedWindow() || win;
  if (!w || w.isDestroyed()) return;
  const lvl = step === 0 ? 0 : Math.max(-3, Math.min(5, w.webContents.getZoomLevel() + step));
  w.webContents.setZoomLevel(lvl);
  setTimeout(syncPage, 60);
}

async function quitFromMenu() {
  if (deps.isLocked()) return;
  if (deps.labLauncher.vmProcess && win && !win.isDestroyed()) {
    const r = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Geri qayıt', 'Bağla'], defaultId: 0, cancelId: 0,
      message: 'Laboratoriya açıqdır', detail: 'EduTime bağlansa, virtual maşın sönəcək və içində etdiklərin itəcək.'
    });
    if (r.response !== 1) return;
  }
  app.quit();
}

function buildMenu() {
  if (!isMac || !deps) return;
  const locked = deps.isLocked();
  const lab = deps.isChromeHidden();
  const edit = {
    label: 'Edit',
    submenu: [
      { role: 'undo', label: 'Geri al' }, { role: 'redo', label: 'Təkrar et' }, { type: 'separator' },
      { role: 'cut', label: 'Kəs' }, { role: 'copy', label: 'Kopyala' }, { role: 'paste', label: 'Yapışdır' },
      { role: 'selectAll', label: 'Hamısını seç' }
    ]
  };
  // İmtahan kilidində yalnız Edit qalır: Cmd+Q, W, M, H və tam ekrandan çıxmaq mümkün olmur.
  if (locked) {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'EduTime', submenu: [{ label: 'İmtahan gedir', enabled: false }] }, edit]));
    return;
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        { role: 'about', label: 'EduTime haqqında' },
        { label: 'Yeniləmələri yoxla', click: () => deps.checkForUpdates() },
        { type: 'separator' },
        { role: 'hide', label: 'EduTime-ı gizlət' }, { role: 'hideOthers', label: 'Digərlərini gizlət' }, { role: 'unhide', label: 'Hamısını göstər' },
        { type: 'separator' },
        { label: 'EduTime-dan çıx', accelerator: 'Cmd+Q', click: quitFromMenu }
      ]
    },
    edit,
    {
      label: 'View',
      submenu: [
        { label: 'Səhifəni yenilə', accelerator: 'Cmd+R', enabled: !lab, click: () => { const w = BrowserWindow.getFocusedWindow(); if (w) w.webContents.reload(); } },
        { type: 'separator' },
        { label: 'Böyüt', accelerator: 'Cmd+Plus', click: () => setZoom(0.5) },
        { label: 'Böyüt', accelerator: 'Cmd+=', visible: false, acceleratorWorksWhenHidden: true, click: () => setZoom(0.5) },
        { label: 'Kiçilt', accelerator: 'Cmd+-', click: () => setZoom(-0.5) },
        { label: 'Normal ölçü', accelerator: 'Cmd+0', click: () => setZoom(0) },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Tam ekran', accelerator: 'Ctrl+Cmd+F' }
      ]
    },
    {
      label: 'Window',
      role: 'window',
      submenu: [
        { role: 'minimize', label: 'Dock-a yığ' }, { role: 'zoom', label: 'Pəncərəni böyüt' },
        // Laboratoriyada Cmd+W pəncərəni bağlamasın: açıq VM-in içindəki iş itər
        { role: 'close', label: 'Pəncərəni bağla', enabled: !lab },
        { type: 'separator' }, { role: 'front', label: 'Hamısını önə gətir' }
      ]
    },
    {
      label: 'Help',
      role: 'help',
      submenu: [
        { label: 'Problem bildir...', click: () => reportProblem() },
        { label: 'EduTime saytı', click: () => shell.openExternal('https://edutime.az').catch(() => {}) }
      ]
    }
  ]));
}

// --- Yatmamaq: imtahanda ekran da sönmür, laboratoriyada yalnız Mac yatmır -----------------------------------------
let blocker = null;
let blockerType = '';
function syncPower() {
  if (!isMac || !deps) return;
  const type = deps.isLocked() ? 'prevent-display-sleep' : (deps.labLauncher.vmProcess ? 'prevent-app-suspension' : '');
  if (type === blockerType) return;
  if (blocker !== null) { try { powerSaveBlocker.stop(blocker); } catch (_) {} blocker = null; }
  if (type) blocker = powerSaveBlocker.start(type);
  blockerType = type;
  deps.logDebug('[Mac] yatmama rejimi:', type || 'söndürüldü');
}

// --- İmtahandan əvvəl yoxlama: macOS versiyası, boş yaddaş, boş yer ------------------------------------------------
const GB = 1024 ** 3;
const sys = {
  totalMem: () => os.totalmem(),
  // macOS-un öz göstəricisi: lazım olanda boşaldıla bilən yaddaş da daxil, boş faizi
  freeMem: () => run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level']).then((v) => (Number(v) > 0 ? os.totalmem() * Number(v) / 100 : 0)),
  freeDisk: () => deps.labLauncher.freeDiskBytes(),
  darwinMajor: () => Number(os.release().split('.')[0]),
  ask: (opts) => dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, opts)
};

async function preflightIssue(meta) {
  const gb = (b) => (b / GB).toFixed(1);
  if (sys.darwinMajor() < 24) {
    return {
      message: 'macOS köhnədir',
      detail: 'Laboratoriyalar macOS 15 (Sequoia) və daha yeni versiya üçün yığılıb. Bu Mac-da daha köhnə versiya var, ona görə virtual maşın açılmaya bilər.\n\nYeniləmək üçün: Sistem Ayarları → Ümumi → Proqram Yeniləməsi.'
    };
  }
  const need = deps.labLauncher.macVmRamMb(meta.id, sys.totalMem()) * 1024 ** 2;
  const free = await sys.freeMem();
  if (free && free < need * 0.85) {
    const small = sys.totalMem() < 15 * GB && ['cka-exam', 'cks-exam', 'ckad-exam'].includes(meta.id);
    return {
      message: 'Yaddaş (RAM) azdır',
      detail: `${meta.title} üçün təxminən ${gb(need)} GB boş yaddaş lazımdır, hazırda ${gb(free)} GB var. Belə başlasan, mühit yavaş işləyə və ya dona bilər.\n\n` +
        'Nə etməli: Chrome, Telegram, Zoom kimi açıq proqramları tam bağla (Cmd+Q), sonra "Yenidən yoxla" düyməsinə bas.' +
        (small ? '\n\nBu Mac-da 8 GB yaddaş var. Kubernetes imtahanları üçün 16 GB daha rahatdır.' : '')
    };
  }
  const disk = sys.freeDisk();
  const needDisk = (['cka-exam', 'cks-exam', 'ckad-exam'].includes(meta.id) ? 5 : 3) * GB;
  if (disk && disk < needDisk) {
    return {
      message: 'Diskdə yer azdır',
      detail: `İmtahan zamanı müvəqqəti fayllar üçün ən azı ${gb(needDisk)} GB boş yer lazımdır, hazırda ${gb(disk)} GB var. Yer bitsə, mühit dayanar.\n\nNə etməli: lazımsız faylları sil, Zibil qutusunu təmizlə, sonra "Yenidən yoxla" düyməsinə bas.`
    };
  }
  return null;
}

// Boş sətir = başlamaq olar; əks halda niyə başlamadığı
async function preflight(meta) {
  if (!isMac || !deps || !meta) return '';
  for (;;) {
    let issue = null;
    try { issue = await preflightIssue(meta); } catch (e) { deps.logDebug('[Mac] əvvəlcədən yoxlama xətası:', e.message); }
    if (!issue) return '';
    deps.logDebug('[Mac] əvvəlcədən yoxlama:', issue.message);
    const r = await sys.ask({ type: 'warning', buttons: ['Yenidən yoxla', 'Yenə də başlat', 'Ləğv et'], defaultId: 0, cancelId: 2, ...issue });
    if (r.response === 1) return '';
    if (r.response === 2) return `Başladılmadı: ${issue.message}. Hazır olanda yenidən başlat.`;
  }
}

// --- Bildiriş ------------------------------------------------------------------------------------------------------
let vmReadyFor = 0;
function notifyVmReady() {
  // Hər açılış üçün bir dəfə və yalnız istifadəçi başqa proqramdadırsa (app öndədirsə, onsuz da görür)
  if (!isMac || !deps || !deps.labLauncher.vmStartedAt || vmReadyFor === deps.labLauncher.vmStartedAt) return;
  vmReadyFor = deps.labLauncher.vmStartedAt;
  if (win && !win.isDestroyed() && win.isFocused()) return;
  const meta = deps.labLauncher.resolvePackMeta(deps.labLauncher.activeExamId);
  notify('Mühit hazırdır', `${meta.title} açıldı, başlaya bilərsən.`);
}

function notify(title, body) {
  if (!isMac || !deps || deps.isLocked()) return;
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, silent: false });
    n.on('click', () => { if (win && !win.isDestroyed()) { win.show(); win.focus(); } });
    n.on('failed', (_e, err) => deps.logDebug('[Mac] bildiriş göstərilmədi:', err));
    n.show();
    if (win && !win.isDestroyed() && !win.isFocused() && app.dock) app.dock.bounce('informational');
  } catch (e) { deps.logDebug('[Mac] bildiriş xətası:', e.message); }
}

// --- Problem bildir ------------------------------------------------------------------------------------------------
function scrub(text) {
  const home = os.homedir();
  const user = (() => { try { return os.userInfo().username; } catch (_) { return ''; } })();
  let t = String(text).split(home).join('~');
  t = t.replace(/\/Users\/[^/\s"']+/g, '/Users/***');
  t = t.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '***@***');
  t = t.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, '***');
  t = t.replace(/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, '$1 ***');
  t = t.replace(/(["']?(?:[\w-]*(?:token|password|passwd|parol|secret|api[_-]?key|authorization|cookie|session(?:id|key)?|exitpin|email|username|fullname|phone)[\w-]*|\bpin|\botp)["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s&,;}\]]+)/gi, '$1***');
  t = t.replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, '$1?***');
  t = t.replace(/(edutime[\w-]*:\/\/[^\s?#"']*)[?#][^\s"']*/g, '$1?***');
  t = t.replace(/\b[A-Fa-f0-9]{32,}\b/g, '***').replace(/\b[A-Za-z0-9_-]{40,}\b/g, '***');
  if (user.length > 2) t = t.split(user).join('***');
  const host = os.hostname().replace(/\.local$/, '');
  if (host.length > 3) t = t.split(host).join('***');
  return t;
}

const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: 5000 }, (_e, out) => resolve(String(out || '').trim())));

async function buildReport() {
  const gb = (b) => (b / 1024 ** 3).toFixed(1) + ' GB';
  const [ver, build, chip, vm, swap, df] = await Promise.all([
    run('/usr/bin/sw_vers', ['-productVersion']), run('/usr/bin/sw_vers', ['-buildVersion']),
    run('/usr/sbin/sysctl', ['-n', 'machdep.cpu.brand_string']), run('/usr/bin/memory_pressure', ['-Q']),
    run('/usr/sbin/sysctl', ['-n', 'vm.swapusage']), run('/bin/df', ['-g', os.homedir()])
  ]);
  const lab = deps.labLauncher;
  let status = {};
  try { status = lab.getVmStatus(); } catch (_) {}
  let packs = [];
  try { packs = lab.listPacksStatus(app.getPath('userData')).filter((p) => p.installed).map((p) => `  ${p.id}: ${p.installedSizeGB || '?'} GB`); } catch (_) {}
  let tail = '';
  try {
    const f = deps.logFile;
    const size = fs.statSync(f).size;
    const fd = fs.openSync(f, 'r');
    const buf = Buffer.alloc(Math.min(size, 400 * 1024));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    fs.closeSync(fd);
    tail = buf.toString('utf8');
  } catch (e) { tail = 'Log oxunmadı: ' + e.message; }
  const free = (df.split('\n')[1] || '').trim().split(/\s+/)[3];
  return scrub([
    'EduTime problem hesabatı',
    'Bu fayl heç yerə göndərilməyib. Parol, token, e-poçt və istifadəçi adı çıxarılıb.',
    '',
    `Tarix: ${new Date().toISOString()}`,
    `EduTime: ${app.getVersion()} (${deps.channel}), Electron ${process.versions.electron}`,
    `macOS: ${ver} (${build})`,
    `Prosessor: ${chip}, ${os.cpus().length} nüvə`,
    `RAM: ${gb(os.totalmem())}. ${vm.split('\n').pop()}`,
    `Swap: ${swap}`,
    `Boş yer: ${free || '?'} GB`,
    '',
    'VM vəziyyəti:',
    `  status=${status.status || '?'} növ=${status.vmType || '-'} imtahan=${lab.activeExamId || '-'} sürət=${lab.lastAccel || '-'} yaddaş=${lab._lastQemuLaunch?.ramMb || '-'} MB`,
    `  son xəta: ${lab.lastVmError || 'yoxdur'}`,
    'Quraşdırılmış paketlər:', ...(packs.length ? packs : ['  yoxdur']),
    '', '--- Log (son hissə) ---', ''
  ].join('\n')) + scrub(tail);
}

async function reportProblem({ quiet = false } = {}) {
  if (!isMac || !deps) return { ok: false, error: 'Yalnız Mac üçündür' };
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  let file = path.join(app.getPath('desktop'), `EduTime-problem-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.txt`);
  try {
    const text = await buildReport();
    try {
      await fs.promises.writeFile(file, text);
    } catch (e) {
      if (quiet || !['EPERM', 'EACCES'].includes(e.code)) throw e;
      // İstifadəçi macOS-un "Masaüstü" icazəsini rədd edibsə: yeri özü seçir
      const s = await dialog.showSaveDialog(win && !win.isDestroyed() ? win : undefined, { defaultPath: path.join(app.getPath('home'), path.basename(file)) });
      if (s.canceled || !s.filePath) return { ok: false, error: 'Ləğv edildi' };
      file = s.filePath;
      await fs.promises.writeFile(file, text);
    }
    if (!quiet && !deps.isLocked()) {
      const r = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
        type: 'info', buttons: ['Tamam', 'Finder-də göstər'], defaultId: 0, cancelId: 0,
        message: path.dirname(file) === app.getPath('desktop') ? 'Hesabat Masaüstündədir' : 'Hesabat yazıldı', detail: `${path.basename(file)}\n\nFayl heç yerə göndərilməyib. Müəllimə özün göndərə bilərsən.`
      });
      if (r.response === 1) shell.showItemInFolder(file);
    }
    return { ok: true, file };
  } catch (e) {
    deps.logDebug('[Mac] hesabat yazılmadı:', e.message);
    if (!quiet) dialog.showErrorBox('Hesabat yazılmadı', e.message);
    return { ok: false, error: e.message };
  }
}

// --- Klaviatura: terminal və konsol --------------------------------------------------------------------------------
// Cmd Mac-a aiddir (kopyala/yapışdır), Ctrl isə olduğu kimi VM-ə gedir. noVNC Cmd-ni Alt kimi göndərirdi.
const KEYS_JS = `(() => {
  if (window.__eduMacKeys) return; window.__eduMacKeys = true;
  const vnc = Boolean(document.getElementById('noVNC_container') || document.querySelector('.noVNC_container'));
  if (vnc) {
    let last = '', rfb = null;
    const find = async () => {
      if (rfb) return rfb;
      try { const m = await import(new URL('app/ui.js', location.href).href); rfb = m.default && m.default.rfb; } catch (_) {}
      if (!rfb && window.UI) rfb = window.UI.rfb;
      if (rfb && !rfb.__eduClip) { rfb.__eduClip = true; rfb.addEventListener('clipboard', (e) => { last = e.detail.text || last; }); rfb.addEventListener('disconnect', () => { rfb = null; }); }
      return rfb;
    };
    setInterval(find, 1500); find();
    const desktop = location.pathname.includes('/desktop');
    const type = (v, sym, down) => v.sendKey(sym, null, down);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const paste = async () => {
      const v = await find(); if (!v) return;
      const text = (await navigator.clipboard.readText()).replace(/\\r\\n?/g, '\\n'); if (!text) return;
      if (desktop) { // qrafik masaüstü: mətn VM-in buferinə, sonra Shift+Insert
        v.clipboardPasteFrom(text); await wait(150);
        type(v, 0xffe1, true); type(v, 0xff63); type(v, 0xffe1, false); return;
      }
      for (const ch of text) { // mətn konsolu: hərf-hərf yazılır
        const c = ch.codePointAt(0);
        const sym = ch === '\\n' ? 0xff0d : ch === '\\t' ? 0xff09 : c < 0x100 ? c : 0x01000000 + c;
        const shift = /[A-Z~!@#$%^&*()_+{}|:"<>?]/.test(ch);
        if (shift) type(v, 0xffe1, true); type(v, sym); if (shift) type(v, 0xffe1, false);
        await wait(8);
      }
    };
    const on = (e) => {
      if (!e.metaKey && e.key !== 'Meta') return;
      e.stopImmediatePropagation();
      if (e.type !== 'keydown' || e.repeat) return;
      if (e.code === 'KeyV') { e.preventDefault(); paste().catch(() => {}); }
      if (e.code === 'KeyC') { e.preventDefault(); find().then(() => { if (last) navigator.clipboard.writeText(last); }); }
    };
    for (const t of ['keydown', 'keyup', 'keypress']) window.addEventListener(t, on, true);
    return;
  }
})()`;

function installKeys(frame) {
  if (!frame || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(frame.url)) return;
  frame.executeJavaScript(KEYS_JS).catch(() => {});
}

function init(d) {
  if (!isMac) return;
  deps = d;
  buildMenu();
  const t = setInterval(syncPower, 2000);
  if (t.unref) t.unref();
}

function attach(w) {
  if (!isMac) return;
  win = w;
  appFullScreen = false;
  labFull = false;
  onLabPage = false;
  siteTells = false;
  boundsBeforeLab = null;
  const s = readState();
  if (s && s.maximized) win.once('show', () => { try { win.maximize(); } catch (_) {} });
  let t = null;
  const later = () => { clearTimeout(t); t = setTimeout(() => { saveState(); syncPage(); }, 250); };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize', 'restore']) win.on(ev, later);
  win.on('close', saveState);
  // Yer yalnız düymələr görünəndə saxlanır: tam ekranda onlar gizlənir, ona görə boşluq da götürülür
  win.on('enter-full-screen', () => { appFullScreen = true; syncPage(); });
  win.on('leave-full-screen', () => { appFullScreen = false; labFull = false; syncPage(); });
  const wc = win.webContents;
  for (const ev of ['dom-ready', 'did-finish-load']) wc.on(ev, syncPage);
  wc.on('did-navigate', (_e, url) => onPage(url));
  wc.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) onPage(url); setTimeout(syncPage, 150); setTimeout(syncPage, 900); });
  wc.on('did-frame-finish-load', (_e, _main, pid, rid) => { try { installKeys(webFrameMain.fromId(pid, rid)); } catch (_) {} });
  win.on('closed', () => { if (win === w) win = null; });
}

// İnternetsiz iş faylı üçün şifrələmə. Electron-un safeStorage-i Mac-da Keychain-ə yazır: app Apple imzası ilə
// imzalanmadığı üçün hər yeniləmədən sonra macOS istifadəçidən parol istəyərdi. Açar bu Mac-ın öz nömrəsindən alınır.
let fileKey = null;
function keyOfThisMac() {
  if (!fileKey) {
    const out = execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 5000 });
    const id = /"IOPlatformUUID" = "([^"]+)"/.exec(out);
    if (!id) throw new Error('IOPlatformUUID tapılmadı');
    fileKey = crypto.createHash('sha256').update(`edutime-offline|${id[1]}`).digest();
  }
  return fileKey;
}
const fileCrypt = {
  isEncryptionAvailable() { return Boolean(keyOfThisMac()); },
  encryptString(text) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', keyOfThisMac(), iv);
    const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
    return Buffer.concat([Buffer.from('mac1'), iv, c.getAuthTag(), body]);
  },
  decryptString(raw) {
    if (raw.subarray(0, 4).toString() !== 'mac1') throw new Error('naməlum fayl');
    const d = crypto.createDecipheriv('aes-256-gcm', keyOfThisMac(), raw.subarray(4, 16));
    d.setAuthTag(raw.subarray(16, 32));
    return Buffer.concat([d.update(raw.subarray(32)), d.final()]).toString('utf8');
  }
};

module.exports = { isMac, fileCrypt, css, init, attach, windowOptions, syncPage, buildMenu, onChromeHidden, onPageChrome, onTerminal, rememberBounds, restoreAfterLab, notify, notifyVmReady, preflight, sys, reportProblem, syncPower, scrub, buildReport };
