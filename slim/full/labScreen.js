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

// Windows tam ekranda öz "– ▢ ✕" düymələrini gizlədir. Səhifə onların yerini (sağda 148 px) onsuz da boş saxlayır: eynisini orada göstəririk
const BUTTONS = `(() => {
  const id = 'edutime-lab-buttons';
  document.getElementById(id)?.remove();
  if (!__SHOW__ || !window.eduTimeAPI?.labWindowButton) return;
  const box = document.createElement('div');
  box.id = id;
  box.style.cssText = 'position:fixed;top:0;right:0;z-index:2147483000;display:flex;height:36px;background:#0b1120;-webkit-app-region:no-drag';
  const icon = { minimize: 'M0 5.5h10', leave: 'M2.5 2.5v-2h7v7h-2M.5 2.5h7v7h-7z', close: 'M.5.5l9 9M9.5.5l-9 9' };
  for (const [action, title] of [['minimize', 'Kiçilt'], ['leave', 'Tam ekrandan çıx (F11)'], ['close', 'Bağla']]) {
    const b = document.createElement('button');
    b.type = 'button'; b.title = title; b.tabIndex = -1; b.setAttribute('aria-label', title);
    b.style.cssText = 'width:46px;height:36px;padding:0;border:0;border-radius:0;background:transparent;color:#94a3b8;display:flex;align-items:center;justify-content:center;cursor:default;-webkit-app-region:no-drag';
    b.innerHTML = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor"><path d="' + icon[action] + '"/></svg>';
    b.onmouseenter = () => { b.style.background = action === 'close' ? '#c42b1c' : 'rgba(255,255,255,.1)'; b.style.color = '#fff'; };
    b.onmouseleave = () => { b.style.background = 'transparent'; b.style.color = '#94a3b8'; };
    b.onclick = () => { b.onmouseleave(); window.eduTimeAPI.labWindowButton(action); };
    box.append(b);
  }
  document.body.append(box);
})()`;

function drawButtons() {
  if (!alive()) return;
  const on = opened && !deps.isLocked(); // isFullScreen() burada hələ köhnə cavabı verir: Windows xəbəri əvvəl göndərir
  win.webContents.executeJavaScript(BUTTONS.replace('__SHOW__', String(on))).catch(() => {});
}

function onButton(action) {
  if (!alive() || deps.isLocked() || !opened) return;
  if (action === 'minimize') win.minimize();
  else if (action === 'leave') leave();
  else if (action === 'close') win.close();
}

function leave() {
  opened = false;
  win.setFullScreen(false);
}

// F11: laboratoriyada tam ekranı bağlayır və yenidən açır
function onKey(event, input) {
  if (input.key !== 'F11' || input.type !== 'keyDown' || !alive() || deps.isLocked() || !inLab()) return false;
  event.preventDefault();
  if (!input.isAutoRepeat) {
    if (win.isFullScreen()) leave(); else show(true);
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
  w.on('enter-full-screen', drawButtons);
  w.on('leave-full-screen', () => { opened = false; drawButtons(); });
  w.webContents.on('dom-ready', drawButtons);
  w.webContents.on('did-navigate', (_e, url) => { change(() => { terminalOpen = false; }); onPage(url); });
  w.webContents.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) onPage(url); });
  w.on('closed', () => { if (win === w) win = null; });
}

module.exports = { attach, inLab, isOpen, isLabUrl, onButton, onKey, onPage, onPageChrome, onTerminal };
