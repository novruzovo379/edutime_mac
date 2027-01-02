const { contextBridge, ipcRenderer } = require('electron');

let CLIENT_VERSION = '3.3.2';
try {
  CLIENT_VERSION = require('./package.json').version || CLIENT_VERSION;
} catch (_) {}

function markDesktopDomReady() {
  try {
    if (document.documentElement) {
      document.documentElement.classList.add('edutime-desktop');
    }
    window.dispatchEvent(new CustomEvent('edutime:desktop-ready', { detail: { version: CLIENT_VERSION } }));
  } catch (_) {}
}

// Earliest-stage sync before any React script executes
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  try {
    if (document.documentElement) {
      document.documentElement.classList.add('edutime-desktop');
    } else if (typeof MutationObserver === 'function') {
      const obs = new MutationObserver(() => {
        if (document.documentElement) {
          document.documentElement.classList.add('edutime-desktop');
          obs.disconnect();
        }
      });
      obs.observe(document, { childList: true });
    }
    window.addEventListener('DOMContentLoaded', markDesktopDomReady, { once: true });
    document.addEventListener('readystatechange', () => {
      if (document.documentElement) {
        document.documentElement.classList.add('edutime-desktop');
      }
    });
  } catch (_) {}
}

const createSubscribedListener = (channel) => (callback) => {
  const handler = (_event, data) => {
    if (typeof callback === 'function') callback(data);
  };
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

const api = {
  isDesktop: true,
  isLabClient: true,
  version: CLIENT_VERSION,
  enableLockdown: (config) => ipcRenderer.invoke('START_EXAM_LOCKDOWN', config || {}),
  disableLockdown: (options) => ipcRenderer.invoke('STOP_EXAM_LOCKDOWN', options || {}),
  getEnvironmentStatus: (options) => ipcRenderer.invoke('CHECK_EXAM_ENVIRONMENT', options || {}),
  getSystemReadiness: (options) => ipcRenderer.invoke('CHECK_SYSTEM_READINESS', options || {}),
  enableWhpxFeature: () => ipcRenderer.invoke('ENABLE_WHPX_FEATURE'),
  closeForbiddenApps: (options) => ipcRenderer.invoke('CLOSE_FORBIDDEN_APPS', options || {}),
  openPortal: (targetUrl) => ipcRenderer.invoke('OPEN_PORTAL_URL', targetUrl || ''),
  openLauncher: (options) => ipcRenderer.invoke('OPEN_LAUNCHER', options || {}),
  openExternal: (url) => ipcRenderer.invoke('OPEN_EXTERNAL_URL', url || ''),
  setExamChromeHidden: (hidden) => ipcRenderer.invoke('SET_EXAM_CHROME_HIDDEN', Boolean(hidden)),
  setLabFullScreen: (on) => ipcRenderer.invoke('SET_LAB_FULL_SCREEN', Boolean(on)),
  quitApp: () => ipcRenderer.invoke('QUIT_APP'),
  platform: process.platform,
  reportProblem: () => ipcRenderer.invoke('REPORT_PROBLEM'),
  getDesktopConfig: () => ipcRenderer.invoke('GET_DESKTOP_CONFIG'),
  getUpdateStatus: (options) => ipcRenderer.invoke('GET_UPDATE_STATUS', { notice: options?.notice === true }),
  checkForUpdates: () => ipcRenderer.invoke('CHECK_FOR_UPDATES'),
  downloadUpdate: () => ipcRenderer.invoke('DOWNLOAD_UPDATE'),
  installUpdate: () => ipcRenderer.invoke('INSTALL_UPDATE'),
  onUpdateStatus: createSubscribedListener('edutime:update-status'),

  // Runtime & Background Lab Downloader APIs
  checkRuntimeStatus: () => ipcRenderer.invoke('CHECK_RUNTIME_STATUS'),
  ensureRuntime: () => ipcRenderer.invoke('ENSURE_RUNTIME'),
  ensureQemuEngine: () => ipcRenderer.invoke('ENSURE_RUNTIME'),
  startLabDownload: (options) => ipcRenderer.invoke('START_LAB_DOWNLOAD', options || {}),
  pauseLabDownload: () => ipcRenderer.invoke('PAUSE_LAB_DOWNLOAD'),
  cancelLabDownload: () => ipcRenderer.invoke('CANCEL_LAB_DOWNLOAD'),
  getLabDownloadState: () => ipcRenderer.invoke('GET_LAB_DOWNLOAD_STATE'),
  onDownloadProgress: createSubscribedListener('edutime:download-progress'),

  // Lab Orchestration & Sync APIs
  verifyProctoringFrames: (payload) => ipcRenderer.invoke('AI_VERIFY_PROCTORING', payload || {}),
  monitorProctorFrame: (payload) => ipcRenderer.invoke('MONITOR_PROCTOR_FRAME', payload || {}),
  checkLabWebReady: (options) => ipcRenderer.invoke('CHECK_LAB_WEB_READY', options || {}),
  noteLabWaitLimit: () => ipcRenderer.invoke('NOTE_LAB_WAIT_LIMIT'),
  wipeLabArtifacts: () => ipcRenderer.invoke('WIPE_LAB_ARTIFACTS'),
  startLocalLabExam: (options) => ipcRenderer.invoke('START_LOCAL_LAB_EXAM', options || {}),
  stopLocalLabExam: (options) => ipcRenderer.invoke('STOP_LOCAL_LAB_EXAM', options || {}),
  listExamPacks: () => ipcRenderer.invoke('LIST_EXAM_PACKS'),
  deleteExamPack: (examId) => ipcRenderer.invoke('DELETE_EXAM_PACK', examId),
  unpackExamPack: (options) => ipcRenderer.invoke('UNPACK_EXAM_PACK', options || {}),
  pickLocalPackFile: () => ipcRenderer.invoke('PICK_LOCAL_PACK_FILE'),
  importLocalPack: (options) => ipcRenderer.invoke('IMPORT_LOCAL_PACK', options || {}),
  listSandboxDisks: (options) => ipcRenderer.invoke('SANDBOX_LIST_DISKS', options || {}),
  addSandboxDisk: (options) => ipcRenderer.invoke('SANDBOX_ADD_DISK', options || {}),
  resetSandboxAll: (options) => ipcRenderer.invoke('SANDBOX_RESET_ALL', options || {}),
  getVmStatus: () => ipcRenderer.invoke('GET_VM_STATUS'),
  startSecondVm: (options) => ipcRenderer.invoke('START_SECOND_VM', options || {}),
  stopSecondVm: () => ipcRenderer.invoke('STOP_SECOND_VM'),
  getSecondVmStatus: () => ipcRenderer.invoke('GET_SECOND_VM_STATUS'),
  openBrowserWindow: (url) => ipcRenderer.invoke('OPEN_BROWSER_WINDOW', url || ''),
  listPendingResults: () => ipcRenderer.invoke('LIST_PENDING_RESULTS'),
  checkOfflineAccess: (options) => ipcRenderer.invoke('CHECK_OFFLINE_ACCESS', options || {}),
  siteLogin: (payload) => ipcRenderer.invoke('EDUTIME_SITE_LOGIN', payload || {}),
  getSavedSiteSession: () => ipcRenderer.invoke('GET_SAVED_SITE_SESSION'),
  syncSiteSession: (payload) => ipcRenderer.invoke('SYNC_SITE_SESSION', payload || {}),
  saveSiteSession: (payload) => ipcRenderer.invoke('SYNC_SITE_SESSION', payload || {}),
  clearSiteSession: () => ipcRenderer.invoke('CLEAR_SITE_SESSION'),
  syncLabResultToSite: (payload) => ipcRenderer.invoke('SYNC_LAB_RESULT_TO_SITE', payload || {}),

  // Backwards compatibility & reactive event hooks
  startLockdown: (options) => ipcRenderer.invoke('START_EXAM_LOCKDOWN', options || {}),
  stopLockdown: (options) => ipcRenderer.invoke('STOP_EXAM_LOCKDOWN', options || {}),
  onStateChange: createSubscribedListener('edutime:state-changed'),
  onPanicUnlocked: createSubscribedListener('edutime:panic-unlocked'),
  onViolationDetected: createSubscribedListener('edutime:violation-detected'),
  onPaymentCompleted: createSubscribedListener('edutime:payment-completed'),
  onSessionSynced: createSubscribedListener('edutime:session-synced')
};

contextBridge.exposeInMainWorld('__IS_EDUTIME_DESKTOP__', true);
contextBridge.exposeInMainWorld('__IS_EDUTIME_LAB__', true);
contextBridge.exposeInMainWorld('__EDUTIME_CLIENT_VERSION__', CLIENT_VERSION);
contextBridge.exposeInMainWorld('eduTimeAPI', api);
contextBridge.exposeInMainWorld('eduTimeLabAPI', api);
contextBridge.exposeInMainWorld('edutimeDesktop', api);

markDesktopDomReady();

for (const channel of [
  'edutime:violation-detected',
  'edutime:state-changed',
  'edutime:payment-completed',
  'edutime:session-synced',
  'edutime:panic-unlocked',
  'edutime:download-progress',
  'edutime:update-status'
]) {
  ipcRenderer.on(channel, (_event, data) => {
    try {
      window.dispatchEvent(new CustomEvent(channel, { detail: data || {} }));
    } catch (_) {}
  });
}

window.addEventListener('message', (event) => {
  if (!event || !event.data) return;
  if (event.data.type === 'EDUTIME_START_LOCKDOWN' || event.data.type === 'START_EXAM_LOCKDOWN') {
    ipcRenderer.invoke('START_EXAM_LOCKDOWN', event.data.options || event.data.config || {});
  } else if (event.data.type === 'EDUTIME_STOP_LOCKDOWN' || event.data.type === 'STOP_EXAM_LOCKDOWN') {
    ipcRenderer.invoke('STOP_EXAM_LOCKDOWN', event.data.options || {});
  } else if (event.data.type === 'EDUTIME_SYNC_SITE_SESSION' || event.data.type === 'EDUTIME_SAVE_SITE_SESSION') {
    ipcRenderer.invoke('SYNC_SITE_SESSION', event.data.payload || {});
  } else if (event.data.type === 'EDUTIME_CLEAR_SITE_SESSION') {
    ipcRenderer.invoke('CLEAR_SITE_SESSION');
  } else if (event.data.type === 'EDUTIME_OPEN_EXTERNAL' && event.data.url) {
    ipcRenderer.invoke('OPEN_EXTERNAL_URL', event.data.url);
  } else if (event.data.type === 'EDUTIME_QUIT_APP' || event.data.type === 'QUIT_APP') {
    ipcRenderer.invoke('QUIT_APP');
  }
});
