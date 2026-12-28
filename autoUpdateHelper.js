const { app, dialog, shell } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');

let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch (_) {}

let updateState = {
  status: 'idle',
  version: '',
  currentVersion: '',
  percent: 0,
  bytesPerSecond: 0,
  transferred: 0,
  total: 0,
  error: ''
};

let statusListener = null;
let savedBeforeInstallSync = () => {};
let savedLogDebug = console.log;
let savedIsLockdownFn = () => false;
let promptedAvailableVersion = '';
let isInitialized = false;
// Sayt yeniləməni üstdə "Update et" düyməsi ilə göstərirsə, ayrıca sual pəncərəsi açılmır
let shownByPage = false;

function pageShowsUpdates() { shownByPage = true; }
let macInfo = null;
let macFeedUrl = '';
let macDmgPath = '';

function emitStatus(patch) {
  updateState = Object.assign({}, updateState, patch, {
    currentVersion: app.getVersion ? app.getVersion() : updateState.currentVersion
  });
  if (typeof statusListener === 'function') {
    try { statusListener(Object.assign({}, updateState)); } catch (_) {}
  }
}

function getUpdateState() {
  return Object.assign({}, updateState, {
    currentVersion: app.getVersion ? app.getVersion() : updateState.currentVersion
  });
}

async function checkForUpdatesManual() {
  if (!autoUpdater || !app.isPackaged) {
    return { success: false, unsupported: true, state: getUpdateState() };
  }
  try {
    await autoUpdater.checkForUpdates();
    return { success: true, state: getUpdateState() };
  } catch (err) {
    emitStatus({ status: 'error', error: err?.message || String(err) });
    return { success: false, error: err?.message || String(err), state: getUpdateState() };
  }
}

// Mac app-i Apple imzası ilə imzalanmayıb, macOS belə app-in özünü əvəz etməsinə icazə vermir.
// Ona görə yeni DMG app-in içində yüklənir (yoxlama cəmi ilə), açılır və istifadəçi onu Applications-a sürükləyir.
function fetchToFile(url, dest, onChunk) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha512');
    const req = https.get(url, { timeout: 30000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode}`)); return; }
      const total = Number(res.headers['content-length'] || 0);
      const out = fs.createWriteStream(dest);
      let got = 0;
      res.on('data', (c) => { hash.update(c); got += c.length; onChunk(got, total); });
      res.on('error', reject);
      out.on('error', reject);
      out.on('finish', () => (total && got !== total ? reject(new Error('Fayl yarımçıq yükləndi')) : resolve(hash.digest('base64'))));
      res.pipe(out);
    });
    req.on('timeout', () => req.destroy(new Error('İnternet cavab vermir')));
    req.on('error', reject);
  });
}

async function downloadMacUpdate() {
  if (updateState.status === 'downloading') return { success: true, state: getUpdateState() };
  const file = (macInfo?.files || []).find((f) => /\.dmg$/i.test(f.url));
  if (!file) throw new Error('Yeni versiyanın DMG faylı tapılmadı');
  const dir = path.join(app.getPath('userData'), 'updates');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, path.basename(file.url));
  const t0 = Date.now();
  let lastPct = -1;
  emitStatus({ status: 'downloading', percent: 0, error: '' });
  const sha = await fetchToFile(new URL(file.url, macFeedUrl.replace(/\/*$/, '/')).href, dest, (got, total) => {
    const percent = total ? Math.floor((got / total) * 100) : 0;
    if (percent === lastPct) return;
    lastPct = percent;
    emitStatus({ status: 'downloading', percent, transferred: got, total, bytesPerSecond: Math.round(got / Math.max(0.5, (Date.now() - t0) / 1000)) });
  });
  if (!file.sha512 || sha !== file.sha512) {
    fs.rmSync(dest, { force: true });
    throw new Error('Yüklənən faylın yoxlama cəmi uyğun gəlmədi');
  }
  macDmgPath = dest;
  emitStatus({ status: 'downloaded', version: macInfo.version, percent: 100, error: '' });
  if (!savedIsLockdownFn()) await installMacUpdate();
  return { success: true, state: getUpdateState() };
}

async function installMacUpdate() {
  if (!macDmgPath || !fs.existsSync(macDmgPath)) return { success: false, error: 'Yeni versiya hələ yüklənməyib' };
  const res = await dialog.showMessageBox({
    type: 'info', buttons: ['Bağla və quraşdır', 'Sonra'], defaultId: 0, cancelId: 1,
    message: `EduTime ${macInfo?.version || ''} yükləndi`,
    detail: 'EduTime bağlanacaq və bir pəncərə açılacaq. Orada EduTime ikonunu Applications qovluğunun üstünə sürüklə və "Replace" (Əvəz et) seç. Sonra EduTime-ı yenidən aç.\n\nYüklədiyin laboratoriya paketləri qalır.'
  });
  if (res.response !== 0) return { success: true };
  const err = await shell.openPath(macDmgPath);
  if (err) return { success: false, error: err };
  try { savedBeforeInstallSync(); } catch (_) {}
  setTimeout(() => app.quit(), 400);
  return { success: true };
}

async function downloadUpdateManual() {
  if (!autoUpdater || !app.isPackaged) {
    return { success: false, unsupported: true, state: getUpdateState() };
  }
  try {
    if (process.platform === 'darwin') return await downloadMacUpdate();
    emitStatus({ status: 'downloading', percent: updateState.percent || 0, error: '' });
    await autoUpdater.downloadUpdate();
    return { success: true, state: getUpdateState() };
  } catch (err) {
    emitStatus({ status: 'error', error: err?.message || String(err) });
    return { success: false, error: err?.message || String(err), state: getUpdateState() };
  }
}

function installUpdateManual() {
  if (!autoUpdater || !app.isPackaged) return { success: false, unsupported: true };
  if (savedIsLockdownFn()) return { success: false, error: 'Lockdown aktivdir' };
  if (process.platform === 'darwin') { installMacUpdate().catch((e) => savedLogDebug('[Updater] Mac:', e.message)); return { success: true }; }
  try { savedBeforeInstallSync(); } catch (_) {}
  setImmediate(() => {
    autoUpdater.quitAndInstall(true, true);
  });
  return { success: true };
}

function setupAutoUpdater({
  feedUrl,
  logDebug = console.log,
  isLockdownFn = () => false,
  beforeInstallSync = () => {},
  onStatusChange = null
}) {
  savedLogDebug = logDebug;
  savedIsLockdownFn = isLockdownFn;
  savedBeforeInstallSync = beforeInstallSync;
  statusListener = onStatusChange;

  if (!autoUpdater || !app.isPackaged) {
    logDebug('[Updater] Skipped (not packaged or electron-updater unavailable)');
    return;
  }
  if (isInitialized) return;
  isInitialized = true;

  try {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = process.platform !== 'darwin';
    macFeedUrl = feedUrl;
    autoUpdater.allowDowngrade = false;
    autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });

    autoUpdater.on('checking-for-update', () => {
      logDebug('[Updater] Checking:', feedUrl);
      emitStatus({ status: 'checking', error: '' });
    });

    autoUpdater.on('update-available', async (info) => {
      const nextVer = info?.version || '';
      macInfo = info;
      logDebug('[Updater] Update available:', nextVer);
      emitStatus({ status: 'available', version: nextVer, percent: 0, error: '' });
      if (savedIsLockdownFn() || shownByPage) return;
      if (nextVer && promptedAvailableVersion === nextVer) return;
      promptedAvailableVersion = nextVer;
      try {
        const res = await dialog.showMessageBox({
          type: 'info',
          buttons: ['İndi Yenilə', 'Sonra'],
          defaultId: 0,
          cancelId: 1,
          title: 'Yeni Versiya Mövcuddur',
          message: `${app.getName()} v${nextVer} versiyası çıxıb.`,
          detail: 'Yeni versiyanı indi yükləyib yeniləmək istəyirsiniz?'
        });
        if (res.response === 0) {
          downloadUpdateManual();
        }
      } catch (_) {}
    });

    autoUpdater.on('update-not-available', (info) => {
      logDebug('[Updater] Up to date:', info?.version);
      emitStatus({ status: 'not-available', version: info?.version || '', error: '' });
    });

    autoUpdater.on('download-progress', (progress) => {
      emitStatus({
        status: 'downloading',
        percent: Math.max(0, Math.min(100, Math.round(progress?.percent || 0))),
        bytesPerSecond: progress?.bytesPerSecond || 0,
        transferred: progress?.transferred || 0,
        total: progress?.total || 0,
        error: ''
      });
    });

    autoUpdater.on('error', (err) => {
      const msg = err?.message || String(err);
      logDebug('[Updater] Error:', msg);
      emitStatus({ status: 'error', error: msg });
    });

    autoUpdater.on('update-downloaded', async (info) => {
      const nextVer = info?.version || updateState.version || '';
      logDebug('[Updater] Update downloaded:', nextVer);
      emitStatus({ status: 'downloaded', version: nextVer, percent: 100, error: '' });
      if (savedIsLockdownFn() || shownByPage) return;
      try {
        const res = await dialog.showMessageBox({
          type: 'info',
          buttons: ['İndi Yenilə və Yenidən Başlat', 'Sonra'],
          defaultId: 0,
          cancelId: 1,
          title: 'Yeni Versiya Hazırdır',
          message: `${app.getName()} v${nextVer} yeniləməsi yükləndi.`,
          detail: 'Proqramı yeniləyib yenidən başlatmaq istəyirsiniz?'
        });
        if (res.response === 0) {
          installUpdateManual();
        }
      } catch (_) {}
    });

    setTimeout(() => {
      autoUpdater.checkForUpdates().catch((err) => {
        logDebug('[Updater] checkForUpdates err:', err?.message || err);
      });
    }, 3500);
    // Proqram saatlarla açıq qalanda da yeni versiya görünsün; imtahan və yükləmə vaxtı yoxlanmır
    setInterval(() => {
      if (savedIsLockdownFn() || ['checking', 'downloading', 'downloaded'].includes(updateState.status)) return;
      autoUpdater.checkForUpdates().catch(() => {});
    }, 60 * 60 * 1000).unref();
  } catch (err) {
    logDebug('[Updater] Setup error:', err?.message || err);
  }
}

module.exports = {
  setupAutoUpdater,
  pageShowsUpdates,
  checkForUpdatesManual,
  downloadUpdateManual,
  installUpdateManual,
  getUpdateState
};
