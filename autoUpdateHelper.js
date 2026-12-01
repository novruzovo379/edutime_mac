const { app, dialog } = require('electron');

let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch (_) {}

function setupAutoUpdater({ feedUrl, logDebug = console.log, isLockdownFn = () => false, beforeInstallSync = () => {} }) {
  if (!autoUpdater || !app.isPackaged) {
    logDebug('[Updater] Skipped (not packaged or electron-updater unavailable)');
    return;
  }
  try {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;
    autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });

    autoUpdater.on('checking-for-update', () => logDebug('[Updater] Checking:', feedUrl));
    autoUpdater.on('update-available', (info) => logDebug('[Updater] Update available:', info?.version));
    autoUpdater.on('update-not-available', (info) => logDebug('[Updater] Up to date:', info?.version));
    autoUpdater.on('error', (err) => logDebug('[Updater] Error:', err?.message || err));

    autoUpdater.on('update-downloaded', async (info) => {
      logDebug('[Updater] Update downloaded:', info?.version);
      if (isLockdownFn()) return;
      try {
        const res = await dialog.showMessageBox({
          type: 'info',
          buttons: ['İndi Yenilə və Yenidən Başlat', 'Sonra'],
          defaultId: 0,
          cancelId: 1,
          title: 'Yeni Versiya Hazırdır',
          message: `${app.getName()} v${info?.version || ''} yeniləməsi yükləndi.`,
          detail: 'Proqramı yeniləyib yenidən başlatmaq istəyirsiniz?'
        });
        if (res.response === 0) {
          try { beforeInstallSync(); } catch (_) {}
          setImmediate(() => {
            autoUpdater.quitAndInstall(true, true);
          });
        }
      } catch (_) {}
    });

    setTimeout(() => {
      autoUpdater.checkForUpdatesAndNotify().catch((err) => {
        logDebug('[Updater] checkForUpdatesAndNotify err:', err?.message || err);
      });
    }, 3500);
  } catch (err) {
    logDebug('[Updater] Setup error:', err?.message || err);
  }
}

module.exports = { setupAutoUpdater };
