const { app, dialog } = require('electron');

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

async function downloadUpdateManual() {
  if (!autoUpdater || !app.isPackaged) {
    return { success: false, unsupported: true, state: getUpdateState() };
  }
  try {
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
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;
    autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });

    autoUpdater.on('checking-for-update', () => {
      logDebug('[Updater] Checking:', feedUrl);
      emitStatus({ status: 'checking', error: '' });
    });

    autoUpdater.on('update-available', async (info) => {
      const nextVer = info?.version || '';
      logDebug('[Updater] Update available:', nextVer);
      emitStatus({ status: 'available', version: nextVer, percent: 0, error: '' });
      if (savedIsLockdownFn()) return;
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
      if (savedIsLockdownFn()) return;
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
  } catch (err) {
    logDebug('[Updater] Setup error:', err?.message || err);
  }
}

module.exports = {
  setupAutoUpdater,
  checkForUpdatesManual,
  downloadUpdateManual,
  installUpdateManual,
  getUpdateState
};
