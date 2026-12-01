const { contextBridge, ipcRenderer } = require('electron');

const api = {
  isDesktop: true,
  isLabClient: true,
  version: '3.2.0',
  enableLockdown: (config) => ipcRenderer.invoke('START_EXAM_LOCKDOWN', config || {}),
  disableLockdown: (options) => ipcRenderer.invoke('STOP_EXAM_LOCKDOWN', options || {}),
  getEnvironmentStatus: (options) => ipcRenderer.invoke('CHECK_EXAM_ENVIRONMENT', options || {}),
  getSystemReadiness: (options) => ipcRenderer.invoke('CHECK_SYSTEM_READINESS', options || {}),
  enableWhpxFeature: () => ipcRenderer.invoke('ENABLE_WHPX_FEATURE'),
  closeForbiddenApps: (options) => ipcRenderer.invoke('CLOSE_FORBIDDEN_APPS', options || {}),
  openPortal: (targetUrl) => ipcRenderer.invoke('OPEN_PORTAL_URL', targetUrl || 'https://edutime.az'),
  openLauncher: (options) => ipcRenderer.invoke('OPEN_LAUNCHER', options || {}),
  quitApp: () => ipcRenderer.invoke('QUIT_APP'),
  getDesktopConfig: () => ipcRenderer.invoke('GET_DESKTOP_CONFIG'),

  // Runtime & Background Lab Downloader APIs
  checkRuntimeStatus: () => ipcRenderer.invoke('CHECK_RUNTIME_STATUS'),
  ensureRuntime: () => ipcRenderer.invoke('ENSURE_RUNTIME'),
  ensureQemuEngine: () => ipcRenderer.invoke('ENSURE_RUNTIME'),
  startLabDownload: (options) => ipcRenderer.invoke('START_LAB_DOWNLOAD', options || {}),
  pauseLabDownload: () => ipcRenderer.invoke('PAUSE_LAB_DOWNLOAD'),
  cancelLabDownload: () => ipcRenderer.invoke('CANCEL_LAB_DOWNLOAD'),
  getLabDownloadState: () => ipcRenderer.invoke('GET_LAB_DOWNLOAD_STATE'),
  onDownloadProgress: (callback) => {
    const handler = (_event, state) => {
      if (typeof callback === 'function') callback(state);
    };
    ipcRenderer.on('edutime:download-progress', handler);
    return () => ipcRenderer.removeListener('edutime:download-progress', handler);
  },

  // Lab Orchestration & Sync APIs
  verifyProctoringFrames: (payload) => ipcRenderer.invoke('AI_VERIFY_PROCTORING', payload || {}),
  monitorProctorFrame: (payload) => ipcRenderer.invoke('MONITOR_PROCTOR_FRAME', payload || {}),
  checkLabWebReady: (options) => ipcRenderer.invoke('CHECK_LAB_WEB_READY', options || {}),
  wipeLabArtifacts: () => ipcRenderer.invoke('WIPE_LAB_ARTIFACTS'),
  startLocalLabExam: (options) => ipcRenderer.invoke('START_LOCAL_LAB_EXAM', options || {}),
  stopLocalLabExam: (options) => ipcRenderer.invoke('STOP_LOCAL_LAB_EXAM', options || {}),
  listExamPacks: () => ipcRenderer.invoke('LIST_EXAM_PACKS'),
  deleteExamPack: (examId) => ipcRenderer.invoke('DELETE_EXAM_PACK', examId),
  unpackExamPack: (options) => ipcRenderer.invoke('UNPACK_EXAM_PACK', options || {}),
  pickLocalPackFile: () => ipcRenderer.invoke('PICK_LOCAL_PACK_FILE'),
  importLocalPack: (options) => ipcRenderer.invoke('IMPORT_LOCAL_PACK', options || {}),
  getVmStatus: () => ipcRenderer.invoke('GET_VM_STATUS'),
  checkOfflineAccess: (options) => ipcRenderer.invoke('CHECK_OFFLINE_ACCESS', options || {}),
  siteLogin: (payload) => ipcRenderer.invoke('EDUTIME_SITE_LOGIN', payload || {}),
  getSavedSiteSession: () => ipcRenderer.invoke('GET_SAVED_SITE_SESSION'),
  syncLabResultToSite: (payload) => ipcRenderer.invoke('SYNC_LAB_RESULT_TO_SITE', payload || {}),

  // Backwards compatibility methods
  startLockdown: (options) => ipcRenderer.invoke('START_EXAM_LOCKDOWN', options || {}),
  stopLockdown: (options) => ipcRenderer.invoke('STOP_EXAM_LOCKDOWN', options || {}),
  onStateChange: (callback) => {
    ipcRenderer.on('edutime:state-changed', (_event, state) => {
      if (typeof callback === 'function') callback(state);
    });
  },
  onPanicUnlocked: (callback) => {
    ipcRenderer.on('edutime:panic-unlocked', (_event) => {
      if (typeof callback === 'function') callback();
    });
  },
  onViolationDetected: (callback) => {
    ipcRenderer.on('edutime:violation-detected', (_event, data) => {
      if (typeof callback === 'function') callback(data);
    });
  }
};

contextBridge.exposeInMainWorld('eduTimeAPI', api);
contextBridge.exposeInMainWorld('eduTimeLabAPI', api);
contextBridge.exposeInMainWorld('edutimeDesktop', api);

ipcRenderer.on('edutime:violation-detected', (_event, data) => {
  try {
    window.dispatchEvent(new CustomEvent('edutime:violation-detected', { detail: data || {} }));
  } catch (e) {}
});

ipcRenderer.on('edutime:state-changed', (_event, state) => {
  try {
    window.dispatchEvent(new CustomEvent('edutime:state-changed', { detail: state || {} }));
  } catch (e) {}
});

window.addEventListener('message', (event) => {
  if (!event || !event.data) return;
  if (event.data.type === 'EDUTIME_START_LOCKDOWN' || event.data.type === 'START_EXAM_LOCKDOWN') {
    ipcRenderer.invoke('START_EXAM_LOCKDOWN', event.data.options || event.data.config || {});
  } else if (event.data.type === 'EDUTIME_STOP_LOCKDOWN' || event.data.type === 'STOP_EXAM_LOCKDOWN') {
    ipcRenderer.invoke('STOP_EXAM_LOCKDOWN', event.data.options || {});
  } else if (event.data.type === 'EDUTIME_QUIT_APP' || event.data.type === 'QUIT_APP') {
    ipcRenderer.invoke('QUIT_APP');
  }
});
