/**
 * Laboratoriya tam ekranda açılır, çıxanda pəncərə əvvəlki halına qayıdır.
 * Sınağın kilidi ayrıca işdir: kilid aktiv olanda bura heç nəyə toxunmur.
 */
let win = null;
let deps = { isLocked: () => false, logDebug: () => {} };
let opened = false;       // tam ekranı biz açmışıq (istifadəçi özü açıbsa, çıxanda toxunmuruq)
let onLabPage = false;    // dərs səhifəsi (?lab=...)
let terminalOpen = false; // Random rejimin terminalı: onun ayrıca ünvanı yoxdur, səhifə özü xəbər verir
let siteTells = false;    // sayt yeni xəbəri (setLabFullScreen) göndərir, köhnə əlamətə baxmaq lazım deyil

const alive = () => Boolean(win && !win.isDestroyed());
const inLab = () => onLabPage || terminalOpen;
const isOpen = () => opened;

function show(on) {
  if (!alive() || deps.isLocked()) return;
  if (on && !opened && !win.isFullScreen()) {
    opened = true;
    win.setFullScreen(true);
  } else if (!on && opened) {
    opened = false;
    win.setFullScreen(false);
  }
}

function change(fn) {
  const before = inLab();
  fn();
  if (inLab() !== before) show(inLab());
}

function isLabUrl(url) {
  try {
    const u = new URL(url);
    return /\/(exam-tasks|exam-tasklar|tasks)$/.test(u.pathname) && u.searchParams.has('lab');
  } catch (_) { return false; }
}

function onPage(url) {
  const lab = isLabUrl(url);
  if (onLabPage && !lab) dropLabFromHistory();
  change(() => { onLabPage = lab; });
}

// Dərsdən çıxanda sayt siyahını yeni səhifə kimi açırdı, dərs isə tarixçədə qalırdı: "geri" yenidən dərsə salırdı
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
  } catch (e) { deps.logDebug('[Lab] tarixçə:', e.message); }
}

// Yeni sayt: Random rejimin terminalı açıldı / bağlandı
function onTerminal(on) {
  siteTells = true;
  change(() => { terminalOpen = Boolean(on); });
}

// Köhnə sayt bunu başlığı gizlətməklə bildirir
function onPageChrome(hidden) {
  if (siteTells || !alive()) return;
  const sandbox = /[?&]group=sandbox\b/.test(win.webContents.getURL());
  change(() => { terminalOpen = Boolean(hidden) && sandbox; });
}

// F11: laboratoriyada tam ekranı bağlayır və yenidən açır
function onKey(event, input) {
  if (input.key !== 'F11' || input.type !== 'keyDown' || !alive() || deps.isLocked() || !inLab()) return false;
  event.preventDefault();
  if (!input.isAutoRepeat) {
    if (win.isFullScreen()) { opened = false; win.setFullScreen(false); } else show(true);
  }
  return true;
}

function attach(w, d) {
  win = w;
  deps = { ...deps, ...d };
  opened = false;
  onLabPage = false;
  terminalOpen = false;
  siteTells = false;
  w.on('leave-full-screen', () => { opened = false; });
  w.webContents.on('did-navigate', (_e, url) => { change(() => { terminalOpen = false; }); onPage(url); });
  w.webContents.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) onPage(url); });
  w.on('closed', () => { if (win === w) win = null; });
}

module.exports = { attach, inLab, isOpen, isLabUrl, onKey, onPage, onPageChrome, onTerminal };
