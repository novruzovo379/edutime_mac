const { app, BrowserWindow, globalShortcut, session, ipcMain, screen, clipboard, powerMonitor, Menu, dialog, shell, safeStorage } = require('electron');
const { exec, execSync, spawn } = require('child_process');
const {
  setupAutoUpdater,
  pageShowsUpdates,
  checkForUpdatesManual,
  downloadUpdateManual,
  installUpdateManual,
  getUpdateState
} = require('./autoUpdateHelper');

// Google OAuth "This browser or app may not be secure" xətası verməsin deyə
// Electron nişanı olmayan təmiz Chrome User-Agent istifadə edirik.
try {
  app.userAgentFallback =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
} catch (e) {}
const path = require('path');
const os = require('os');
const fs = require('fs');
const pcCheck = require('./pcCheck');
const labDownloader = require('./labDownloader');
const cksPack = require('./cksPack');
const aiProctor = require('./aiProctor');
const labLauncher = require('./labLauncher');
const siteSync = require('./siteSync');
const offlineStore = require('./offlineStore');
const macShell = require('./macShell'); // yalnız macOS-da işləyir

let CLIENT_VERSION = '3.3.2';
try {
  CLIENT_VERSION = require('./package.json').version || CLIENT_VERSION;
} catch (_) {}

let DESKTOP_CFG = {
  channel: 'prod',
  appName: 'EduTime',
  defaultSiteUrl: 'https://edutime.az',
  feedUrl: 'https://cdn.edutime.az',
  protocols: ['edutime', 'edutime-lab']
};
try {
  const cfgFile = path.join(__dirname, 'desktop-config.json');
  if (fs.existsSync(cfgFile)) {
    DESKTOP_CFG = Object.assign(DESKTOP_CFG, JSON.parse(fs.readFileSync(cfgFile, 'utf8')));
  }
} catch (_) {}

try {
  app.setName(DESKTOP_CFG.appName || 'EduTime');
} catch (e) {}

const logFile = path.join(os.tmpdir(), DESKTOP_CFG.channel === 'demo' ? 'edutime-demo-debug.log' : 'edutime-debug.log');
// Log faylı limitsiz böyüməsin: limit keçiləndə köhnəsi "<log>.old" olur, yenisi başlayır.
const LOG_MAX_BYTES = 10 * 1024 * 1024;
let logFileBytes = 0;
try { logFileBytes = fs.statSync(logFile).size; } catch (e) {}
function rotateLogIfNeeded(nextBytes) {
  if (logFileBytes + nextBytes <= LOG_MAX_BYTES) return;
  try {
    if (logFileBytes > LOG_MAX_BYTES * 2) fs.unlinkSync(logFile); // əvvəlki versiyadan qalan nəhəng log
    else fs.renameSync(logFile, `${logFile}.old`);
  } catch (e) {}
  logFileBytes = 0;
}
function logDebug(...args) {
  const line = `[${new Date().toISOString()}] ${args.join(' ')}\n`;
  const lineBytes = Buffer.byteLength(line);
  rotateLogIfNeeded(lineBytes);
  try { fs.appendFileSync(logFile, line); logFileBytes += lineBytes; } catch (e) {}
  console.log(...args);
}
logDebug(`${DESKTOP_CFG.appName} v${CLIENT_VERSION} [${DESKTOP_CFG.channel}] started with argv:`, JSON.stringify(process.argv));
labLauncher.setLogger(logDebug);

let mainWindow = null;
let splashWindow = null;
let pinModalWindow = null;
let secondaryBlockWindows = [];
let watchdogInterval = null;
let keyboardHookProcess = null;
let isLockdownActive = false;
let isExamChromeHidden = false;
let isLabExamMode = false;
let pendingLabLockdownConfig = null;
let isLabStarting = false; // disk hazırlanır, maşının prosesi hələ yoxdur
let isPresenting = false; // müəllim mock-u dərsdə göstərir: kilid tam qalır, yalnız ekran paylaşımı qara olmur
let activeExitPin = '';
let lockdownStartTime = 0;
let activeExamUrl = '';
let canUnlockByNavigation = false;

// HARD-LOCK v3: yalnız "İmtahanı Bitir" (serverə uğurlu submit) ilə açılır.
let hookWatchdogInterval = null;
let submissionSeenAt = 0;
let pinAttempts = 0;
const MAX_PIN_ATTEMPTS = 5;
const SUBMISSION_UNLOCK_WINDOW_MS = 120000;
const HOOK_HEARTBEAT_PATH = path.join(os.tmpdir(), 'edutime-hook.heartbeat');
// HARD-LOCK v3.1: hook handshake faylları
const HOOK_READY_PATH = path.join(os.tmpdir(), 'edutime-hook.ready');
const HOOK_ERROR_PATH = path.join(os.tmpdir(), 'edutime-hook.error');
const HOOK_STALE_MS = 4000;
const HOOK_READY_TIMEOUT_MS = 4000;

// Single instance lock
const gotTheLock = app.requestSingleInstanceLock();
logDebug('gotTheLock result:', gotTheLock);
if (!gotTheLock) {
  logDebug('SingleInstanceLock failed! Quitting second instance.');
  app.quit();
  process.exit(0);
}

// ---------------------------------------------------------------------------
// SCRIPT PATH RESOLVER (Supports app.asar virtual and physical filesystem)
// ---------------------------------------------------------------------------
function getScriptPath(scriptName) {
  const localPath = path.join(__dirname, scriptName);
  if (localPath.includes('app.asar')) {
    const unpacked = localPath.replace('app.asar', 'app.asar.unpacked');
    if (fs.existsSync(unpacked)) return unpacked;
  }
  if (fs.existsSync(localPath)) return localPath;

  try {
    const tempFile = path.join(os.tmpdir(), `edutime-${scriptName}`);
    const content = fs.readFileSync(localPath);
    fs.writeFileSync(tempFile, content);
    return tempFile;
  } catch (e) {
    return localPath;
  }
}

// ---------------------------------------------------------------------------
// QAT 2: UNIFIED DEEP LINK PARSER (edutime:// AND edutime-lab://)
// ---------------------------------------------------------------------------
const isAllowedPortalHost = (host, includeLocal = false) => siteSync.isAllowedPortalHost(host, includeLocal);

function resolvePortalUrl(subPath = '') {
  const base = String(DESKTOP_CFG.defaultSiteUrl || 'https://edutime.az').replace(/\/+$/, '');
  if (!subPath) return base;
  return `${base}${subPath.startsWith('/') ? subPath : '/' + subPath}`;
}

function mapLabTargetToPortalUrl(cleanSiteBase, { examId = 'rhcsa-1', lesson = '', sessionId = '', token = '', autoEngine = true } = {}) {
  const base = String(cleanSiteBase || resolvePortalUrl()).replace(/\/+$/, '');
  const eid = String(examId || 'rhcsa-1').toLowerCase().trim();
  const q = new URLSearchParams();
  if (lesson) q.set('lab', lesson);
  if (sessionId) q.set('session', sessionId);
  if (token) q.set('authToken', token);
  if (autoEngine) q.set('desktopEngine', '1');

  const isRhcsaMock = eid === 'rhcsa-1' || eid === 'rhcsa-2' || eid === 'rhcsa-3';
  const isRhcsaLesson = /^rhcsa-(?:[1-9]|1[0-7])$/.test(lesson);
  if (isRhcsaMock && !isRhcsaLesson) {
    const qs = q.toString();
    return `${base}/app/exam-simulator/${eid}${qs ? `?${qs}` : ''}`;
  }
  if (eid === 'cks' || eid === 'cks-exam' || eid === 'cks-mock-01') {
    const qs = q.toString();
    return `${base}/app/exam-simulator/cks${qs ? `?${qs}` : ''}`;
  }
  if (eid === 'cka' || eid === 'cka-exam' || eid === 'cka-mock-01') {
    const qs = q.toString();
    return `${base}/app/exam-simulator/cka${qs ? `?${qs}` : ''}`;
  }
  if (eid === 'ckad' || eid === 'ckad-exam' || eid === 'ckad-mock-01') {
    const qs = q.toString();
    return `${base}/app/exam-simulator/ckad${qs ? `?${qs}` : ''}`;
  }
  const grp = eid === 'docker' ? 'docker' : (eid.includes('k8s') || eid.includes('cka') ? 'cka' : 'rhcsa');
  q.set('group', grp);
  return `${base}/app/exam-tasks?${q.toString()}`;
}

function parseEduTimeDeepLink(rawUrl) {
  const defaultBase = resolvePortalUrl();
  try {
    if (!rawUrl || typeof rawUrl !== 'string') return defaultBase;
    const cleaned = rawUrl.trim().replace(/^"+|"+$/g, '');

    if (
      cleaned.startsWith('edutime-lab://') ||
      cleaned.startsWith('edutime://lab') ||
      cleaned.startsWith('edutime-demo://lab')
    ) {
      const dummyUrl = cleaned
        .replace(/^edutime-lab:\/\//, 'http://localhost/')
        .replace(/^edutime-demo:\/\//, 'http://localhost/')
        .replace(/^edutime:\/\//, 'http://localhost/');
      const parsed = new URL(dummyUrl);

      const examId = parsed.searchParams.get('examId') || parsed.searchParams.get('exam') || 'rhcsa-1';
      const sessionId = parsed.searchParams.get('session') || parsed.searchParams.get('sessionId') || '';
      const token = parsed.searchParams.get('authToken') || parsed.searchParams.get('token') || '';
      const lesson = parsed.searchParams.get('lesson') || parsed.searchParams.get('lab') || '';
      const rawSiteUrl = parsed.searchParams.get('siteUrl') || parsed.searchParams.get('siteBase') || '';
      const cleanSiteBase = rawSiteUrl ? siteSync.sanitizeSiteBase(rawSiteUrl) : defaultBase;
      const forceOffline = parsed.searchParams.get('offline') === '1' || parsed.searchParams.get('mode') === 'manager';

      if (token) {
        try {
          siteSync.saveSessionFromClient({
            userDataDir: app.getPath('userData'),
            token,
            siteBase: cleanSiteBase || defaultBase
          });
        } catch (_) {}
      }

      if (forceOffline) {
        const q = new URLSearchParams({ examId });
        if (sessionId) q.set('session', sessionId);
        if (token) q.set('token', token);
        if (lesson) q.set('lesson', lesson);
        if (cleanSiteBase) q.set('siteUrl', cleanSiteBase);
        const offlineTarget = `launcher://lab?${q.toString()}`;
        logDebug('[DeepLink] Parsed Offline Lab target:', offlineTarget);
        return offlineTarget;
      }

      const hybridUrl = mapLabTargetToPortalUrl(cleanSiteBase, { examId, lesson, sessionId, token, autoEngine: true });
      logDebug('[DeepLink] Parsed Hybrid Portal Lab target:', hybridUrl);
      return hybridUrl;
    }

    if (!cleaned.startsWith('edutime://') && !cleaned.startsWith('edutime-demo://')) return defaultBase;

    const dummyUrl = cleaned
      .replace(/^edutime-demo:\/\//, 'http://localhost/')
      .replace(/^edutime:\/\//, 'http://localhost/');
    const parsed = new URL(dummyUrl);
    const rawSiteUrl = parsed.searchParams.get('siteUrl') || parsed.searchParams.get('siteBase') || '';
    const baseSite = rawSiteUrl ? siteSync.sanitizeSiteBase(rawSiteUrl) : defaultBase;

    let examId = parsed.searchParams.get('examId') || parsed.searchParams.get('testId') || parsed.searchParams.get('id');
    const token = parsed.searchParams.get('authToken') || parsed.searchParams.get('token');

    if (!examId) {
      const parts = parsed.pathname.split('/').map((p) => p.trim()).filter(Boolean);
      for (const p of parts) {
        const lower = p.toLowerCase();
        if (lower !== 'exam' && lower !== 'app' && lower !== 'teacher-test' && lower !== 'test' && lower !== 'sinaq' && p.length > 5) {
          examId = p;
          break;
        }
      }
    }

    if (!examId) return `${baseSite}/app/teacher-tests`;

    examId = examId.replace(/^[/?&]+/, '').split('&')[0].split('?')[0].trim();
    let targetUrl = `${baseSite}/app/teacher-test/${examId}`;
    if (token) {
      targetUrl += `?authToken=${encodeURIComponent(token)}`;
    }
    logDebug('[DeepLink] Parsed Portal target URL:', targetUrl);
    return targetUrl;
  } catch (err) {
    logDebug('[DeepLink] Error parsing deep link:', err);
    return `${defaultBase}/app/dashboard`;
  }
}

function getInitialTargetUrl(argv) {
  for (const arg of argv) {
    if (!arg) continue;
    for (const scheme of ['edutime-lab://', 'edutime-demo://', 'edutime://']) {
      if (arg.includes(scheme)) {
        const startIdx = arg.indexOf(scheme);
        const urlPart = arg.substring(startIdx).split(' ')[0];
        return parseEduTimeDeepLink(urlPart);
      }
    }
  }
  return DESKTOP_CFG.defaultSiteUrl || 'https://edutime.az';
}

function loadTarget(win, target) {
  if (!win || win.isDestroyed()) return;
  if (!target || target.startsWith('launcher://')) {
    const query = {};
    try {
      const u = new URL(target || 'launcher://home');
      u.searchParams.forEach((v, k) => { query[k] = v; });
    } catch (e) {}
    win.loadFile(path.join(__dirname, 'launcher.html'), { query });
    return;
  }
  win.loadURL(target);
}

// ---------------------------------------------------------------------------
// QAT 4: WIN32 TASKBAR HIDE / SHOW API (NEVER KILL EXPLORER.EXE!)
// ---------------------------------------------------------------------------
function setTaskbarVisibility(visible) {
  if (process.platform !== 'win32') return;
  const taskbarScript = getScriptPath('taskbar.ps1');
  const action = visible ? 'show' : 'hide';
  exec(`powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${taskbarScript}" -Action ${action}`, (err) => {
    if (err) console.warn('[Lockdown] setTaskbarVisibility error:', err.message);
    else logDebug(`[Lockdown] Taskbar visibility set to: ${action}`);
  });
}

function ensureExplorerRunning() {
  if (process.platform !== 'win32') return;
  exec('tasklist /FI "IMAGENAME eq explorer.exe" /NH', (_err, stdout) => {
    if (!stdout || !stdout.toLowerCase().includes('explorer.exe')) {
      try {
        const child = spawn('cmd.exe', ['/c', 'start', 'explorer.exe'], { detached: true, stdio: 'ignore' });
        if (child && typeof child.on === 'function') {
          child.on('error', (e) => console.warn('[Lockdown] Explorer spawn error:', e.message));
        }
        if (child && typeof child.unref === 'function') child.unref();
        logDebug('[Lockdown] Explorer shell started via failsafe');
      } catch (e) {
        console.warn('[Lockdown] Explorer start error:', e.message);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// QAT 5: TASK MANAGER & KEYBOARD HOOK SYSTEM PROTECTIONS
// ---------------------------------------------------------------------------
function disableTaskManager() {
  if (process.platform !== 'win32') return;
  // HARD-LOCK v3.1: DUAL registry policy (HKCU + HKLM). HKLM admin tələb edir -> uğursuzluq səssiz keçilir.
  try {
    const hives = [
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System',
      'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System'
    ];
    for (const hive of hives) {
      const regCmd = 'reg add "' + hive + '" /v DisableTaskMgr /t REG_DWORD /d 1 /f';
      exec(regCmd, (err) => {
        if (err) console.warn('[Lockdown] DisableTaskMgr error:', err.message);
        else logDebug('[Lockdown] Task Manager disabled in Registry:', hive.split('\\')[0]);
      });
    }
    exec('taskkill /F /IM taskmgr.exe', () => {});
  } catch (e) {
    console.error('[Lockdown] disableTaskManager failed:', e);
  }
}

function enableTaskManager() {
  if (process.platform !== 'win32') return;
  // HARD-LOCK v3.1: hər iki hive-dən silinir (boot + stopExamLockdown)
  try {
    const hives = [
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System',
      'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System'
    ];
    for (const hive of hives) {
      exec('reg delete "' + hive + '" /v DisableTaskMgr /f', () => {});
    }
    logDebug('[Lockdown] Task Manager re-enabled in Registry (HKCU + HKLM)');
  } catch (e) {
    console.error('[Lockdown] enableTaskManager failed:', e);
  }
}

function setHookLockdownState(enabled, labMode = false) {
  const flagPath = path.join(os.tmpdir(), 'edutime-lockdown.flag');
  const labFlagPath = path.join(os.tmpdir(), 'edutime-labmode.flag');
  try {
    if (enabled) {
      fs.writeFileSync(flagPath, '1');
    } else {
      if (fs.existsSync(flagPath)) fs.unlinkSync(flagPath);
    }
    if (enabled && labMode) {
      fs.writeFileSync(labFlagPath, '1');
    } else {
      if (fs.existsSync(labFlagPath)) fs.unlinkSync(labFlagPath);
    }
  } catch (e) {}

  if (keyboardHookProcess && keyboardHookProcess.stdin && !keyboardHookProcess.stdin.destroyed) {
    try {
      keyboardHookProcess.stdin.write(enabled ? "LOCKDOWN_ON\r\n" : "LOCKDOWN_OFF\r\n");
      keyboardHookProcess.stdin.write((enabled && labMode) ? "LABMODE_ON\r\n" : "LABMODE_OFF\r\n");
    } catch (e) {}
  }
}

function startKeyboardHook() {
  if (process.platform !== 'win32') return; // macOS: kiosk rejimi Electron setKiosk ilə təmin olunur
  if (keyboardHookProcess && keyboardHookProcess.exitCode === null && !keyboardHookProcess.killed) return;
  keyboardHookProcess = null;
  try {
    try { if (fs.existsSync(HOOK_HEARTBEAT_PATH)) fs.unlinkSync(HOOK_HEARTBEAT_PATH); } catch (e) {}
    try { if (fs.existsSync(HOOK_READY_PATH)) fs.unlinkSync(HOOK_READY_PATH); } catch (e2) {}
    try { if (fs.existsSync(HOOK_ERROR_PATH)) fs.unlinkSync(HOOK_ERROR_PATH); } catch (e2) {}
    const hookScriptPath = getScriptPath('hook.ps1');
    keyboardHookProcess = spawn('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy', 'Bypass',
      '-WindowStyle', 'Hidden',
      '-File', hookScriptPath
    ], {
      windowsHide: true,
      detached: false,
      stdio: ['pipe', 'ignore', 'ignore']
    });

    keyboardHookProcess.on('error', (err) => {
      console.warn('[Lockdown] Keyboard hook error:', err);
    });

    // HARD-LOCK v3: hook prosesi ölsə, dərhal yenidən qaldır (əvvəl heç vaxt bərpa olunmurdu)
    keyboardHookProcess.on('exit', (code, signal) => {
      logDebug('[Lockdown] Keyboard hook process exited. code:', code, 'signal:', signal);
      keyboardHookProcess = null;
      if (isLockdownActive) {
        setTimeout(() => { if (isLockdownActive) startKeyboardHook(); }, 250);
      }
    });

    logDebug('[Lockdown] Low-level keyboard hook spawned, PID:', keyboardHookProcess.pid);
  } catch (err) {
    console.error('[Lockdown] Failed to start keyboard hook:', err);
    if (isLockdownActive) setTimeout(() => { if (isLockdownActive) startKeyboardHook(); }, 500);
  }
}

// ---------------------------------------------------------------------------
// HARD-LOCK v3: HOOK WATCHDOG (heartbeat yoxlaması + avtomatik re-arm)
// ---------------------------------------------------------------------------
function isHookHealthy() {
  if (process.platform !== 'win32') return true;
  try {
    if (!fs.existsSync(HOOK_HEARTBEAT_PATH)) return false;
    const st = fs.statSync(HOOK_HEARTBEAT_PATH);
    return (Date.now() - st.mtimeMs) < HOOK_STALE_MS;
  } catch (e) {
    return false;
  }
}

function startHookWatchdog() {
  if (hookWatchdogInterval) clearInterval(hookWatchdogInterval);
  hookWatchdogInterval = setInterval(() => {
    if (!isLockdownActive) return;
    const alive = keyboardHookProcess && keyboardHookProcess.exitCode === null && !keyboardHookProcess.killed;
    if (!alive) {
      logDebug('[Lockdown] Watchdog: hook process not alive -> restarting');
      startKeyboardHook();
      setHookLockdownState(true);
      return;
    }
    if (!isHookHealthy()) {
      logDebug('[Lockdown] Watchdog: hook heartbeat stale -> restarting hook');
      try { exec(`taskkill /PID ${keyboardHookProcess.pid} /T /F`, () => {}); } catch (e) {}
      keyboardHookProcess = null;
      setTimeout(() => {
        if (!isLockdownActive) return;
        startKeyboardHook();
        setHookLockdownState(true);
      }, 200);
    }
  }, 1500);
}

function stopHookWatchdog() {
  if (hookWatchdogInterval) {
    clearInterval(hookWatchdogInterval);
    hookWatchdogInterval = null;
  }
}

function stopKeyboardHook() {
  const flagPath = path.join(os.tmpdir(), 'edutime-lockdown.flag');
  try {
    if (fs.existsSync(flagPath)) fs.unlinkSync(flagPath);
  } catch (e) {}

  if (keyboardHookProcess && keyboardHookProcess.pid) {
    try {
      exec(`taskkill /PID ${keyboardHookProcess.pid} /T /F`, () => {});
    } catch (e) {}
    keyboardHookProcess = null;
    logDebug('[Lockdown] Low-level keyboard hook terminated');
  }
}

// ---------------------------------------------------------------------------
// BLACKLISTED APPLICATIONS WATCHDOG
// ---------------------------------------------------------------------------
function killProhibitedApps(options = {}) {
  return new Promise((resolve) => {
    const useLabMode = typeof options.labMode === 'boolean' ? options.labMode : isLabExamMode;
    const list = useLabMode
      ? pcCheck.ALWAYS_FORBIDDEN_APPS
      : pcCheck.ALWAYS_FORBIDDEN_APPS.concat(pcCheck.NON_LAB_FORBIDDEN_VM_APPS);
    const names = list.join(',');
    if (process.platform === 'darwin') {
      exec(`pkill -9 -i -x ${list.map((n) => String(n).replace(/\.exe$/i, '').replace(/[^A-Za-z0-9._-]/g, '')).filter(Boolean).join(' -i -x ')} 2>/dev/null; true`, () => resolve());
      return;
    }
    if (process.platform !== 'win32') return resolve();
    exec(
      `powershell -NoProfile -WindowStyle Hidden -Command "Get-Process -Name ${names} -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue"`,
      () => resolve()
    );
  });
}

// ---------------------------------------------------------------------------
// PANIC SHORTCUT (Ctrl + Shift + K) & MODAL
// ---------------------------------------------------------------------------
const LOCKED_SHORTCUTS = [
  'Alt+Tab',
  'Alt+Shift+Tab',
  'Alt+Space',
  'Alt+F4',
  'Alt+Escape',
  'CommandOrControl+Escape',
  'CommandOrControl+Shift+Escape',
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
  'CommandOrControl+Shift+R',
  'CommandOrControl+Shift+I',
  'CommandOrControl+Shift+J',
  'CommandOrControl+Shift+N',
  'CommandOrControl+Shift+T',
  'CommandOrControl+Shift+W'
];

const NON_LAB_LOCKED_SHORTCUTS = [
  'CommandOrControl+Shift+C',
  'CommandOrControl+R',
  'CommandOrControl+N',
  'CommandOrControl+T',
  'CommandOrControl+W',
  'CommandOrControl+P',
  'CommandOrControl+S',
  'CommandOrControl+U',
  'CommandOrControl+O',
  'CommandOrControl+H',
  'CommandOrControl+J',
  'CommandOrControl+F',
  'CommandOrControl+L'
];

function showPanicPinDialog() {
  if (!isLockdownActive) return;
  if (pinModalWindow && !pinModalWindow.isDestroyed()) {
    pinModalWindow.focus();
    return;
  }

  logDebug('[Lockdown] Panic key pressed! Opening PIN unlock modal dialog...');

  const parentWin = (mainWindow && !mainWindow.isDestroyed()) ? mainWindow : null;

  pinModalWindow = new BrowserWindow({
    width: 440,
    height: 350,
    center: true,
    parent: parentWin,
    modal: true,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#0b1120',
    webPreferences: {
      preload: path.join(__dirname, 'preload_pin.js'),
      nodeIntegration: false,
      contextIsolation: true,
      devTools: false
    }
  });

  pinModalWindow.setAlwaysOnTop(true, 'screen-saver');
  pinModalWindow.loadFile(path.join(__dirname, 'pin_prompt.html'));

  pinModalWindow.on('closed', () => {
    pinModalWindow = null;
    if (mainWindow && !mainWindow.isDestroyed() && isLockdownActive) {
      mainWindow.focus();
    }
  });
}

function registerLockdownShortcuts() {
  // HARD-LOCK v3.1: OS tərəfindən rədd edilən sistem qısayolları görünən olsun
  const list = isLabExamMode ? LOCKED_SHORTCUTS : LOCKED_SHORTCUTS.concat(NON_LAB_LOCKED_SHORTCUTS);
  list.forEach((s) => {
    try {
      const ok = globalShortcut.register(s, () => {});
      if (!ok) logDebug('[Lockdown] Shortcut OS tərəfindən rədd edildi (hook qatına güvənirik):', s);
    } catch (e) {
      logDebug('[Lockdown] Shortcut register xətası:', s, e.message);
    }
  });

  try {
    const okK = globalShortcut.register('CommandOrControl+Shift+K', showPanicPinDialog);
    const okF12 = globalShortcut.register('CommandOrControl+F12', showPanicPinDialog);
    logDebug('[Lockdown] Panic shortcuts: Ctrl+Shift+K=' + okK + ' Ctrl+F12=' + okF12);
  } catch (e) {
    console.error('[Lockdown] Failed to register panic shortcuts:', e);
  }
}

function unregisterLockdownShortcuts() {
  LOCKED_SHORTCUTS.concat(NON_LAB_LOCKED_SHORTCUTS).forEach((s) => {
    try {
      globalShortcut.unregister(s);
    } catch (e) {}
  });
  try {
    globalShortcut.unregister('CommandOrControl+Shift+K');
    globalShortcut.unregister('CommandOrControl+F12');
  } catch (e) {}
}

// ---------------------------------------------------------------------------
// QAT 7: CRASH & STARTUP SELF-HEALING RECOVERY
// ---------------------------------------------------------------------------
function restoreSystemDefaults() {
  stopHookWatchdog();
  applyRegistryHardening(false);
  enableTaskManager();
  setTaskbarVisibility(true);
  ensureExplorerRunning();
  setHookLockdownState(false, false);
  stopKeyboardHook();
  unregisterLockdownShortcuts();
  try { labLauncher.stopLab(); } catch (e) {}
}

// ---------------------------------------------------------------------------
// HARD-LOCK v3: OS SƏVİYYƏLİ KLAVİATURA SƏRTLƏŞDİRMƏSİ
//   NoWinKeys=1        -> Windows düyməsi tamamilə söndürülür (Start menyusu yox)
//   LowLevelHooksTimeout=2000 -> Windows hook-u tez "atmasın"
// ---------------------------------------------------------------------------
function applyRegistryHardening(enable) {
  if (process.platform !== 'win32') return;
  try {
    if (enable) {
      exec('reg add "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer" /v NoWinKeys /t REG_DWORD /d 1 /f', () => {});
      exec('reg add "HKCU\\Control Panel\\Desktop" /v LowLevelHooksTimeout /t REG_DWORD /d 2000 /f', () => {});
      logDebug('[Lockdown] Registry hardening applied (NoWinKeys=1, LowLevelHooksTimeout=2000)');
    } else {
      exec('reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer" /v NoWinKeys /f', () => {});
      logDebug('[Lockdown] Registry hardening removed');
    }
  } catch (e) {
    console.error('[Lockdown] Registry hardening error:', e);
  }
}

app.on('will-quit', restoreSystemDefaults);
app.on('before-quit', (event) => {
  // Mac: Dock menyusu və ya sistem "Quit" göndərsə, imtahan zamanı pəncərə onsuz da bağlanmır (Windows-da Alt+F4 kimi).
  // VM-ləri söndürməyək, yoxsa app açıq qalır, imtahan isə yarımçıq kəsilir.
  if (process.platform === 'darwin' && isLockdownActive) {
    logDebug('[Lockdown] quit cehdi bloklandi');
    event.preventDefault();
    return;
  }
  restoreSystemDefaults();
});
process.on('exit', restoreSystemDefaults);
process.on('SIGINT', () => { restoreSystemDefaults(); process.exit(); });
process.on('SIGTERM', () => { restoreSystemDefaults(); process.exit(); });
process.on('uncaughtException', (err) => {
  console.error('[Lockdown] Uncaught Exception:', err);
  logDebug('[Lockdown] Uncaught Exception:', err?.stack || String(err));
});
process.on('unhandledRejection', (reason, promise) => {
  console.warn('[Lockdown] Unhandled Rejection at:', promise, 'reason:', reason);
});

app.whenReady().then(() => {
  if (powerMonitor) {
    powerMonitor.on('resume', () => {
      logDebug('[PowerMonitor] System resumed from sleep/standby');
      if (isLockdownActive && mainWindow && !mainWindow.isDestroyed()) {
        setTaskbarVisibility(false);
        disableTaskManager();
        mainWindow.setKiosk(true);
        mainWindow.setFullScreen(true);
        mainWindow.setAlwaysOnTop(true, 'screen-saver');
        mainWindow.focus();
      }
    });
  }
});

// ---------------------------------------------------------------------------
// HARD-LOCK v3.1: HOOK HANDSHAKE DOĞRULAMASI
//   hook.ps1 SetWindowsHookEx uğurlu olduqda %TEMP%\edutime-hook.ready yazır,
//   uğursuz olduqda %TEMP%\edutime-hook.error. Burada 4 saniyə ərzində yoxlanılır.
// ---------------------------------------------------------------------------
function verifyKeyboardHook() {
  const startedAt = Date.now();
  let finished = false;

  const readSafe = (p) => {
    try { return fs.readFileSync(p, 'utf8').trim(); } catch (e) { return ''; }
  };

  const check = () => {
    if (finished || !isLockdownActive) return;

    if (fs.existsSync(HOOK_READY_PATH)) {
      finished = true;
      logDebug('[Lockdown] WH_KEYBOARD_LL hook verified and active |', readSafe(HOOK_READY_PATH));
      return;
    }
    if (fs.existsSync(HOOK_ERROR_PATH)) {
      finished = true;
      logDebug('[Lockdown] HOOK ERROR: hook quraşdırılmadı ->', readSafe(HOOK_ERROR_PATH));
      return;
    }
    if (Date.now() - startedAt > HOOK_READY_TIMEOUT_MS) {
      finished = true;
      logDebug('[Lockdown] HOOK WARNING: ready handshake ' + HOOK_READY_TIMEOUT_MS + 'ms ərzində gəlmədi');
      return;
    }
    setTimeout(check, 100);
  };
  setTimeout(check, 100);
}

// ---------------------------------------------------------------------------
// QAT 3: FRAMELESS ZERO-FLICKER HARD KIOSK (START_EXAM_LOCKDOWN)
// ---------------------------------------------------------------------------
function startExamLockdown(config = {}) {
  if (isLockdownActive) return { success: true };
  isLockdownActive = true;
  isLabExamMode = Boolean(config?.labMode);
  canUnlockByNavigation = false;
  submissionSeenAt = 0;
  pinAttempts = 0;
  lockdownStartTime = Date.now();
  activeExitPin = String(config?.exitPin || '').trim();
  activeExamUrl = config?.targetUrl || config?.examUrl || (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getURL() : '');

  logDebug('[Lockdown] START_EXAM_LOCKDOWN initiating seamless hard kiosk...');

  // 0a. HARD-LOCK v3.3: konfiqurasiya (clipboard və s.)
  try {
    const _cfg = loadLockConfig();
    global.__eduTimeBlockClipboard = (_cfg.blockClipboard === true);
    logDebug('[Lockdown] config: blockClipboard=' + global.__eduTimeBlockClipboard);
  } catch (e) {}

  // 0. HARD-LOCK v3.1: RACE CONDITION SIFIRLAMA — flag faylı ən əvvəl yazılır.
  //    Hook poller 50ms-dir, ona görə pəncərə ~50ms-ə düşür.
  setHookLockdownState(true, isLabExamMode);

  // 1. Clear clipboard
  try { clipboard.clear(); } catch (e) {}

  // 2. Kill prohibited apps
  killProhibitedApps();

  // 3. Hide Taskbar via Win32 SW_HIDE (No explorer kill!)
  setTaskbarVisibility(false);

  // 4. Disable Task Manager in Registry
  disableTaskManager();

  // 5. Spawn low-level keyboard hook and register shortcuts
  applyRegistryHardening(true);
  startKeyboardHook();
  setHookLockdownState(true, isLabExamMode);
  startHookWatchdog();
  registerLockdownShortcuts();
  verifyKeyboardHook();

  // 6. Transition mainWindow into Born-Frameless Hard Kiosk (never call setBounds after fullscreen/kiosk!)
  const primaryDisplay = screen.getPrimaryDisplay();
  const { x, y, width, height } = primaryDisplay.bounds;

  macShell.rememberBounds();
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      mainWindow.setResizable(true);
      mainWindow.setBounds({ x, y, width, height });
    } catch (_) {}

    mainWindow.setContentProtection(!isPresenting); // Screen capture is 100% black, except when a teacher shows the mock in a lesson
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    mainWindow.setFullScreen(true);
    mainWindow.setKiosk(true);
    try {
      isExamChromeHidden = true;
      if (typeof mainWindow.setTitleBarOverlay === 'function') {
        mainWindow.setTitleBarOverlay({ height: 0, color: '#00000000', symbolColor: '#00000000' });
      }
    } catch (e) {}
    mainWindow.webContents.executeJavaScript(
      "document.documentElement && document.documentElement.classList.add('edutime-lockdown','edutime-exam-chrome-hidden');"
    ).catch(() => {});
    mainWindow.focus();

    // If an external targetUrl was explicitly provided and differs, navigate
    const targetUrl = config?.targetUrl || config?.examUrl;
    if (targetUrl && typeof targetUrl === 'string' && targetUrl.startsWith('http')) {
      const currentUrl = mainWindow.webContents.getURL();
      if (currentUrl !== targetUrl) {
        logDebug('[Lockdown] Navigating mainWindow to targetUrl:', targetUrl);
        mainWindow.loadURL(targetUrl);
      }
    }

    try {
      mainWindow.webContents.send('edutime:state-changed', { isLockdown: true });
    } catch (e) {}
    macShell.buildMenu();
    macShell.syncPage();
  }

  // 7. Secondary display blocking
  secondaryBlockWindows = [];
  const displays = screen.getAllDisplays();
  for (const display of displays) {
    if (display.id !== primaryDisplay.id) {
      try {
        const blocker = new BrowserWindow({
          x: display.bounds.x,
          y: display.bounds.y,
          width: display.bounds.width,
          height: display.bounds.height,
          frame: false,
          fullscreen: true,
          kiosk: true,
          alwaysOnTop: true,
          skipTaskbar: true,
          resizable: false,
          movable: false,
          minimizable: false,
          closable: false,
          backgroundColor: '#020617',
          webPreferences: { devTools: false }
        });
        blocker.setAlwaysOnTop(true, 'screen-saver');
        blocker.setContentProtection(true);
        blocker.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`
          <!DOCTYPE html>
          <html><body style="background:#020617;color:#ef4444;font-family:sans-serif;height:100vh;display:flex;align-items:center;justify-content:center;margin:0;">
            <div style="text-align:center;">
              <h1 style="font-size:32px;margin-bottom:10px;">⚠️ İkinci Monitor Bloklanıb</h1>
              <p style="color:#94a3b8;font-size:18px;">İmtahan zamanı əlavə ekranların istifadəsi qadağandır.</p>
            </div>
          </body></html>
        `));
        secondaryBlockWindows.push(blocker);
      } catch (e) {}
    }
  }

  // 8. Start High-Frequency Watchdog Scanner (800ms) - CKA / PSI Bridge Level
  let watchdogTick = 0;
  if (watchdogInterval) clearInterval(watchdogInterval);
  watchdogInterval = setInterval(() => {
    if (!isLockdownActive) return;
    watchdogTick++;

    // HARD-LOCK v3.3: performans üçün hər 3-cü tick-də (~2.4s) TƏK çağırış
    // (taskmgr + recorder + RemoteDesk hamısı bir PowerShell əmrində)
    if (watchdogTick % 3 === 0) killProhibitedApps();

    // Clipboard təmizliyi YALNIZ konfiqurasiyada blockClipboard=true olanda və Lab rejimi xaricində
    if (!isLabExamMode && global.__eduTimeBlockClipboard === true) {
      try { clipboard.clear(); } catch (e) {}
    }

    // Re-assert taskbar suppression periodically
    if (watchdogTick % 4 === 0) {
      setTaskbarVisibility(false);
    }

    // Check multiple monitors
    if (screen.getAllDisplays().length > 1) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('edutime:violation-detected', {
          type: 'MULTIPLE_MONITORS',
          details: 'İkinci monitor qoşulduğu aşkarlandı'
        });
      }
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
      mainWindow.setKiosk(true);
      if (!mainWindow.isFocused() && (!pinModalWindow || pinModalWindow.isDestroyed())) {
        mainWindow.focus();
      }
    }
  }, 800);

  return { success: true };
}

function applyExamTitleBarHidden(win, hidden) {
  const hide = Boolean(hidden);
  isExamChromeHidden = hide;
  macShell.onChromeHidden(hide);
  if (!win || win.isDestroyed()) return;
  try {
    if (hide) {
      if (typeof win.setTitleBarOverlay === 'function') {
        win.setTitleBarOverlay({ height: 0, color: '#00000000', symbolColor: '#00000000' });
      }
      win.webContents.executeJavaScript(
        "document.documentElement && document.documentElement.classList.add('edutime-exam-chrome-hidden');"
      ).catch(() => {});
    } else {
      win.webContents.executeJavaScript(
        "document.documentElement && document.documentElement.classList.remove('edutime-exam-chrome-hidden');"
      ).catch(() => {});
      if (!isLockdownActive) {
        applyNormalTitleBarOverlay(win);
      }
    }
  } catch (_) {}
}

function applyNormalTitleBarOverlay(win) {
  if (!win || win.isDestroyed() || isLockdownActive || isExamChromeHidden) return;
  try {
    if (typeof win.setTitleBarOverlay === 'function') {
      win.setTitleBarOverlay({ height: 36, color: '#0b1120', symbolColor: '#94a3b8' });
    }
  } catch (_) {}
}

// ---------------------------------------------------------------------------
// QAT 6: STOP EXAM LOCKDOWN (MULTI-TRIGGER AUTO-RESTORE)
// ---------------------------------------------------------------------------
function stopExamLockdown(redirectUrl = null) {
  pendingLabLockdownConfig = null;
  if (!isLockdownActive) return { success: true };
  logDebug('[Lockdown] stopExamLockdown initiated. RedirectUrl:', redirectUrl);
  isLockdownActive = false;
  isExamChromeHidden = false;
  isLabExamMode = false;
  canUnlockByNavigation = false;
  activeExamUrl = '';
  activeExitPin = '';
  pinAttempts = 0;

  // 0. Hook watchdog-u dayandır, OS sərtləşdirməsini götür
  stopHookWatchdog();
  applyRegistryHardening(false);

  // 1. Clear watchdog scanner
  if (watchdogInterval) {
    clearInterval(watchdogInterval);
    watchdogInterval = null;
  }

  // 2. Disengage hard lockdown in keyboard hook and unregister shortcuts
  setHookLockdownState(false);
  unregisterLockdownShortcuts();

  // 3. Re-enable Task Manager in Registry
  enableTaskManager();

  // 4. Restore Taskbar via Win32 SW_SHOW
  setTaskbarVisibility(true);

  // 5. Ensure explorer shell is running
  ensureExplorerRunning();

  // 6. Close secondary blocking windows
  if (secondaryBlockWindows && secondaryBlockWindows.length) {
    for (const b of secondaryBlockWindows) {
      try {
        if (!b.isDestroyed()) b.destroy();
      } catch (e) {}
    }
    secondaryBlockWindows = [];
  }

  // 7. Close panic PIN dialog if open
  if (pinModalWindow && !pinModalWindow.isDestroyed()) {
    try { pinModalWindow.close(); } catch (e) {}
    pinModalWindow = null;
  }

  // 8. Safely Restore regular mainWindow (1280x820 with window controls)
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.setContentProtection(false);
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setKiosk(false);
      mainWindow.setFullScreen(false);
      applyNormalTitleBarOverlay(mainWindow);

      const primaryDisplay = screen.getPrimaryDisplay();
      const normalWidth = 1280;
      const normalHeight = 820;
      const normalX = Math.round((primaryDisplay.bounds.width - normalWidth) / 2);
      const normalY = Math.round((primaryDisplay.bounds.height - normalHeight) / 2);
      if (!macShell.restoreAfterLab()) mainWindow.setBounds({ x: normalX, y: normalY, width: normalWidth, height: normalHeight });
      mainWindow.focus();

      mainWindow.webContents.executeJavaScript(
        "document.documentElement && document.documentElement.classList.remove('edutime-lockdown','edutime-exam-chrome-hidden');"
      ).catch(() => {});
      if (redirectUrl && typeof redirectUrl === 'string' && redirectUrl.startsWith('http') && !redirectUrl.includes('404')) {
        mainWindow.loadURL(redirectUrl);
      }
      mainWindow.webContents.send('edutime:state-changed', { isLockdown: false });
      macShell.buildMenu();
      macShell.syncPage();
    } catch (e) {
      console.warn('Error restoring mainWindow:', e);
    }
  }

  logDebug('[Lockdown] stopExamLockdown complete. Normal desktop restored.');
  return { success: true };
}

// ---------------------------------------------------------------------------
// IPC HANDLERS
// ---------------------------------------------------------------------------
ipcMain.handle('START_EXAM_LOCKDOWN', async (_event, config) => {
  return startExamLockdown(config);
});

ipcMain.handle('STOP_EXAM_LOCKDOWN', async (_event, options) => {
  const opts = (options && typeof options === 'object') ? options : {};
  const elapsed = Date.now() - lockdownStartTime;
  if (isLockdownActive && elapsed < 3000) {
    logDebug(`[Lockdown] Spurious STOP_EXAM_LOCKDOWN ignored (${elapsed}ms < 3000ms cooldown)`);
    return { success: false, ignored: true };
  }

  // HARD-LOCK v3: kilid YALNIZ imtahan serverə təqdim edildikdən sonra açılır.
  if (isLockdownActive) {
    const examCompleted = opts.examCompleted === true;
    const recentSubmission = submissionSeenAt > 0 && (Date.now() - submissionSeenAt) < SUBMISSION_UNLOCK_WINDOW_MS;
    if (!examCompleted && !recentSubmission) {
      logDebug('[Lockdown] STOP refused — imtahan hələ bitirilməyib (examCompleted:', examCompleted, ', recentSubmission:', recentSubmission, ')');
      return { success: false, refused: true, reason: 'EXAM_NOT_COMPLETED' };
    }
  }

  canUnlockByNavigation = true;
  const redirect = (typeof options === 'string') ? options : (opts.targetUrl || null);
  return stopExamLockdown(redirect);
});

ipcMain.handle('CHECK_EXAM_ENVIRONMENT', async (_event, options) => {
  return pcCheck.runPcCheck(screen, options || {});
});

ipcMain.handle('CHECK_SYSTEM_READINESS', async (_event, options) => {
  return pcCheck.runPcCheck(screen, Object.assign({ labMode: true }, options || {}));
});

ipcMain.handle('ENABLE_WHPX_FEATURE', async () => {
  return pcCheck.enableWindowsHypervisorPlatform();
});

ipcMain.handle('CLOSE_FORBIDDEN_APPS', async (_event, options) => {
  await killProhibitedApps(options || {});
  await new Promise((r) => setTimeout(r, 350));
  return { success: true };
});

ipcMain.handle('GET_DESKTOP_CONFIG', async () => {
  return Object.assign({ version: CLIENT_VERSION }, DESKTOP_CFG);
});

ipcMain.handle('GET_UPDATE_STATUS', async (_event, options) => {
  if (options?.notice === true) pageShowsUpdates();
  return getUpdateState();
});

ipcMain.handle('CHECK_FOR_UPDATES', async () => {
  return checkForUpdatesManual();
});

ipcMain.handle('DOWNLOAD_UPDATE', async () => {
  return downloadUpdateManual();
});

ipcMain.handle('INSTALL_UPDATE', async () => {
  return installUpdateManual();
});

ipcMain.handle('OPEN_PORTAL_URL', async (_event, targetUrl) => {
  try {
    const raw = String(targetUrl || '').trim();
    const u = raw.startsWith('/') ? new URL(raw, resolvePortalUrl()) : new URL(raw || resolvePortalUrl());
    const host = (u.hostname || '').toLowerCase();
    if (!isAllowedPortalHost(host, false)) return { success: false, error: 'Host blocked' };
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.loadURL(u.toString());
    }
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('OPEN_EXTERNAL_URL', async (_event, targetUrl) => {
  try {
    if (isLockdownActive) return { success: false, refused: true };
    const u = new URL(String(targetUrl || ''));
    if (!['https:', 'http:'].includes(u.protocol)) {
      return { success: false, error: 'Unsupported protocol' };
    }
    await shell.openExternal(u.toString());
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('OPEN_LAUNCHER', async (_event, options) => {
  if (isLockdownActive) return { success: false, refused: true };
  const opts = (options && typeof options === 'object') ? options : {};
  if (opts.offlineFallback === true || opts.directLauncher === true || opts.mode === 'manager') {
    const q = new URLSearchParams();
    if (opts.examId) q.set('examId', String(opts.examId));
    if (opts.lesson) q.set('lesson', String(opts.lesson));
    if (opts.siteUrl) q.set('siteUrl', String(opts.siteUrl));
    if (opts.mode) q.set('mode', String(opts.mode));
    if (opts.autoStart === true || String(opts.autoStart) === '1') q.set('autoStart', '1');
    if (opts.returnUrl) q.set('returnUrl', String(opts.returnUrl));
    loadTarget(mainWindow, `launcher://lab?${q.toString()}`);
    return { success: true, mode: 'launcher-fallback' };
  }
  const target = mapLabTargetToPortalUrl(opts.siteUrl ? siteSync.sanitizeSiteBase(opts.siteUrl) : resolvePortalUrl(), {
    examId: opts.examId || 'rhcsa-1',
    lesson: opts.lesson || '',
    autoEngine: true
  });
  loadTarget(mainWindow, target);
  return { success: true, mode: 'hybrid-site', target };
});

ipcMain.handle('CHECK_RUNTIME_STATUS', async () => {
  return labLauncher.getRuntimeStatus();
});

ipcMain.handle('ENSURE_RUNTIME', async () => {
  try {
    const res = await labLauncher.ensureRuntimeInstalled((st) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('edutime:download-progress', Object.assign({ status: st.status || 'downloading', phase: st.phase }, st, { examId: 'runtime' }));
      }
    });
    return { ok: true, ...res };
  } catch (err) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('edutime:download-progress', {
        status: 'error',
        phase: 'runtime_error',
        examId: 'runtime',
        error: err?.message || 'Runtime endirilə bilmədi'
      });
    }
    return { ok: false, ready: false, error: err?.message || 'Runtime endirilə bilmədi' };
  }
});

ipcMain.handle('START_LAB_DOWNLOAD', async (_event, options) => {
  const userDataDir = app.getPath('userData');
  const meta = labLauncher.resolvePackMeta(options?.examId || 'rhcsa-1');
  if (meta.hostUnavailable) {
    // Saytın səhifəsi nəticəni progress hadisəsindən oxuyur, launcher isə cavabdan
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('edutime:download-progress', {
        status: 'error', phase: 'unavailable', examId: meta.id, error: meta.hostUnavailableReason
      });
    }
    return { started: false, error: meta.hostUnavailableReason, packId: meta.id };
  }
  const isArmPack = meta.guestArch === 'arm64';
  const isX86Cks = meta.id === 'cks-exam' && !isArmPack;
  const imagesDir = labLauncher.getImagesDir();
  fs.mkdirSync(imagesDir, { recursive: true });
  const bundleExt = isX86Cks ? 'cks-exam.qcow2.zst' : meta.format === 'whpx-bundle'
    ? `${meta.installDirName || `${meta.slug}-whpx`}.tar.zst`
    : `${meta.slug}.qcow2.zst`;
  const destPath = isX86Cks
    ? path.join(imagesDir, bundleExt)
    : (options?.destPath || path.join(imagesDir, bundleExt));
  const rawUrl = String(options?.url || '').trim();
  // Older web pages still send the original RHCSA URL. Always use the fixed pack.
  const url = isArmPack ? meta.url : isX86Cks ? cksPack.ARCHIVE_URL :
    (meta.id === 'exam-tasks-rhcsa' && meta.overlayVersion) ||
    (meta.format === 'whpx-bundle' && (!rawUrl || rawUrl.endsWith('.qcow2.zst')))
    ? meta.url
    : (rawUrl || meta.url);
  const sendProgress = (payload) => {
    const out = { ...(payload || {}), examId: meta.id };
    if (isArmPack && out.status === 'error' && /HTTP (403|404)\b/.test(String(out.error || ''))) {
      out.error = `${meta.title}: Mac paketi (${meta.archiveName}) hələ serverə yüklənməyib. Fayl səndədirsə, qovluq düyməsi ilə lokal fayldan quraşdıra bilərsən.`;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('edutime:download-progress', out);
    }
  };
  const spaceError = labLauncher.packSpaceError(meta, { archivePath: destPath, download: true });
  if (spaceError) {
    sendProgress({ status: 'error', phase: 'disk-space', error: spaceError });
    return { started: false, error: spaceError, packId: meta.id };
  }
  labDownloader.start({ url, destPath, examId: meta.id, threads: options?.threads || 12 }, (progress) => {
    if (progress && progress.status === 'completed') {
      sendProgress({
        ...progress,
        status: 'unpacking',
        phase: 'unpacking',
        percent: 99,
        message: 'Arxiv açılır və lokal paket kimi qurulur...'
      });
      return;
    }
    sendProgress(progress);
  }).then(async (finalState) => {
    if (finalState && finalState.status === 'completed') {
      try {
        if (isX86Cks) await cksPack.verifyArchive(destPath);
        const unpacked = await labLauncher.unpackZstToPack({
          zstPath: destPath,
          examId: meta.id,
          userDataDir,
          onProgress: (p) => sendProgress(p)
        });
        sendProgress({
          ...finalState,
          status: 'completed',
          phase: 'installed',
          percent: 100,
          diskPath: unpacked.diskPath
        });
        macShell.notify('Paket hazırdır', `${meta.title} quraşdırıldı, başlada bilərsən.`);
      } catch (unpackErr) {
        sendProgress({
          ...finalState,
          status: 'error',
          error: unpackErr?.message || 'Arxiv açılma xətası'
        });
      }
    }
  }).catch((startErr) => {
    sendProgress({
      status: 'error',
      error: startErr?.message || 'Yükləmə başladıla bilmədi'
    });
  });
  return { started: true, destPath, url, packId: meta.id };
});

ipcMain.handle('PAUSE_LAB_DOWNLOAD', async () => {
  return labDownloader.pause();
});

ipcMain.handle('CANCEL_LAB_DOWNLOAD', async () => {
  return labDownloader.cancelAndWipe();
});

ipcMain.handle('GET_LAB_DOWNLOAD_STATE', async () => {
  return labDownloader.getState();
});

ipcMain.handle('AI_VERIFY_PROCTORING', async (_event, payload) => {
  return aiProctor.analyzeProctoringFrames(payload || {});
});

ipcMain.handle('MONITOR_PROCTOR_FRAME', async (_event, payload) => {
  return aiProctor.monitorContinuousFrame(payload || {});
});

ipcMain.handle('ENSURE_QEMU_ENGINE', async () => {
  return labLauncher.ensureQemuInstalled(app.getPath('userData'), (st) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('edutime:download-progress', Object.assign({ status: 'downloading', phase: st.phase }, st, { examId: 'runtime' }));
    }
  });
});

ipcMain.handle('CHECK_LAB_WEB_READY', async (_event, options) => {
  const ports = Array.isArray(options?.ports) ? options.ports : [9095, 5055, 8088];
  const examId = options?.examId ? String(options.examId) : '';
  const res = await labLauncher.checkWebReady(ports, examId);
  if (res && res.crashed) {
    pendingLabLockdownConfig = null;
  } else if (res && res.ready && pendingLabLockdownConfig) {
    macShell.notifyVmReady();
    const cfg = pendingLabLockdownConfig;
    pendingLabLockdownConfig = null;
    startExamLockdown(cfg);
  } else if (res && res.ready) {
    macShell.notifyVmReady();
  }
  return res;
});

ipcMain.handle('EDUTIME_SITE_LOGIN', async (_event, payload) => {
  return siteSync.loginToSite({ ...(payload || {}), userDataDir: app.getPath('userData') });
});

ipcMain.handle('GET_SAVED_SITE_SESSION', async () => {
  return siteSync.loadSavedSession(app.getPath('userData'));
});

ipcMain.handle('SYNC_SITE_SESSION', async (_event, payload) => {
  const res = siteSync.saveSessionFromClient({
    ...(payload || {}),
    userDataDir: app.getPath('userData')
  });
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('edutime:session-synced', { authenticated: Boolean(res?.session?.token) });
    } catch (_) {}
  }
  return res;
});

ipcMain.handle('CLEAR_SITE_SESSION', async () => {
  const res = siteSync.clearSession(app.getPath('userData'));
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('edutime:session-synced', { authenticated: false });
    } catch (_) {}
  }
  return res;
});

ipcMain.handle('SYNC_LAB_RESULT_TO_SITE', async (_event, payload) => {
  return siteSync.syncLabResultToSite({ ...(payload || {}), userDataDir: app.getPath('userData') });
});

ipcMain.handle('LIST_EXAM_PACKS', async () => {
  return labLauncher.listPacksStatus(app.getPath('userData'));
});

ipcMain.handle('DELETE_EXAM_PACK', async (_event, examId) => {
  return labLauncher.deletePack(examId, app.getPath('userData'));
});

ipcMain.handle('UNPACK_EXAM_PACK', async (_event, options) => {
  const meta = labLauncher.resolvePackMeta(options?.examId || 'rhcsa-1');
  return labLauncher.unpackZstToPack({
    ...(options || {}),
    userDataDir: app.getPath('userData'),
    onProgress: (p) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('edutime:download-progress', { ...(p || {}), examId: meta.id });
      }
    }
  });
});

ipcMain.handle('PICK_LOCAL_PACK_FILE', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Hazır RHCSA / Lab Disk və ya WHPX Paket Faylını Seçin (.tar.zst, .qcow2.zst, .qcow2)',
    properties: ['openFile'],
    filters: [
      { name: 'VM Disk və Arxivlər', extensions: ['zst', 'qcow2', 'raw'] },
      { name: 'Bütün Fayllar', extensions: ['*'] }
    ]
  });
  if (res.canceled || !res.filePaths || !res.filePaths.length) {
    return { canceled: true };
  }
  return { canceled: false, filePath: res.filePaths[0] };
});

ipcMain.handle('IMPORT_LOCAL_PACK', async (_event, options) => {
  try {
    const meta = labLauncher.resolvePackMeta(options?.examId || 'rhcsa-1');
    const res = await labLauncher.importLocalPack({
      filePath: options?.filePath,
      examId: meta.id,
      userDataDir: app.getPath('userData'),
      onProgress: (p) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('edutime:download-progress', { ...(p || {}), examId: meta.id });
        }
      }
    });
    macShell.notify('Paket hazırdır', `${meta.title} quraşdırıldı, başlada bilərsən.`);
    return { ok: true, ...res };
  } catch (err) {
    return { ok: false, error: err?.message || 'Lokal fayl quraşdırıla bilmədi' };
  }
});

ipcMain.handle('SANDBOX_LIST_DISKS', async (_event, options) => {
  return labLauncher.listSandboxDisks(options?.examId || 'exam-tasks-rhcsa', app.getPath('userData'));
});

ipcMain.handle('SANDBOX_ADD_DISK', async (_event, options) => {
  return labLauncher.addSandboxDisk(options?.examId || 'exam-tasks-rhcsa', options?.sizeGB || 5, app.getPath('userData'));
});

ipcMain.handle('SANDBOX_RESET_ALL', async (_event, options) => {
  return labLauncher.resetSandboxAll(options?.examId || 'exam-tasks-rhcsa', app.getPath('userData'));
});

ipcMain.handle('GET_VM_STATUS', async () => {
  return labLauncher.getVmStatus();
});

ipcMain.handle('START_SECOND_VM', async (_event, options) => {
  return labLauncher.startSecondVm(options || {});
});

ipcMain.handle('STOP_SECOND_VM', async () => {
  return labLauncher.stopSecondVm();
});

ipcMain.handle('GET_SECOND_VM_STATUS', async () => {
  return labLauncher.getSecondVmStatus();
});

ipcMain.handle('OPEN_BROWSER_WINDOW', async (_event, targetUrl) => {
  try {
    if (isLockdownActive) return { success: false, refused: true };
    const u = new URL(String(targetUrl || 'https://www.google.com'));
    if (!['https:', 'http:'].includes(u.protocol)) {
      return { success: false, error: 'Unsupported protocol' };
    }
    const win = new BrowserWindow({
      width: 1120,
      height: 760,
      center: true,
      frame: true,
      autoHideMenuBar: true,
      title: 'EduTime Brauzer',
      backgroundColor: '#0f172a',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true
      }
    });
    win.loadURL(u.href);
    return { success: true, url: u.href };
  } catch (err) {
    return { success: false, error: err?.message || 'Brauzer pəncərəsi açılmadı' };
  }
});

ipcMain.handle('LIST_PENDING_RESULTS', () => siteSync.listPendingResults(app.getPath('userData')));

ipcMain.handle('CHECK_OFFLINE_ACCESS', async (_event, options) => {
  return siteSync.checkOfflineAccess({ ...(options || {}), userDataDir: app.getPath('userData') });
});

ipcMain.handle('WIPE_LAB_ARTIFACTS', async () => {
  return labLauncher.wipeLabArtifacts(labLauncher.getSessionsDir(app.getPath('userData')));
});

ipcMain.handle('SET_EXAM_CHROME_HIDDEN', async (_event, hidden) => {
  applyExamTitleBarHidden(mainWindow, Boolean(hidden));
  macShell.onPageChrome(Boolean(hidden));
  return { ok: true };
});

// Random rejimin terminalı açılanda və bağlananda səhifə bildirir: pəncərə tam ekrana keçir və geri qayıdır
ipcMain.handle('SET_LAB_FULL_SCREEN', async (_event, on) => {
  macShell.onTerminal(Boolean(on));
  return { ok: true };
});

ipcMain.handle('START_LOCAL_LAB_EXAM', async (_event, options) => {
  isPresenting = false;
  isLabStarting = true;
  try {
    const opts = Object.assign({
      userDataDir: app.getPath('userData'),
      onProgress: (p) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('edutime:download-progress', p);
        }
      }
    }, options || {});
    const meta = labLauncher.resolvePackMeta(opts.examId);
    const isPractice = opts.practiceMode !== undefined
      ? Boolean(opts.practiceMode)
      : Boolean(meta && meta.practiceMode);
    const stopReason = await macShell.preflight(meta);
    if (stopReason) return { success: false, cancelled: true, error: stopReason };
    if (!isPractice) {
      // İnternet varsa icazəni sayt yoxlayır; yoxdursa kompüterdə saxlanmış icazəyə baxılır
      const access = await siteSync.checkOfflineAccess({ userDataDir: opts.userDataDir });
      if (access.offline && !offlineStore.permits(access, meta ? meta.id : opts.examId)) {
        return { success: false, error: access.reason || 'Bu sınaq üçün hesabınıza icazə verilməyib.' };
      }
      // Hesabın müəllim və ya admin olduğunu server deyir, səhifədən gələn sözə baxılmır
      isPresenting = Boolean(access.canPresent);
    }
    // Praktikada pəncərə düymələri qalır; yalnız mock imtahanda gizlənir
    applyExamTitleBarHidden(mainWindow, !isPractice);
    // Mac-da praktika onsuz da tam ekranda açılır (macShell.labScreen)
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMaximized() && !(macShell.isMac && isPractice)) {
      try { mainWindow.maximize(); } catch (_) {}
    }
    const labInfo = await labLauncher.prepareAndStartLab(opts);
    if (!isPractice) {
      // Engage lockdown only once VM HTTP/env endpoints are actually ready (prevents kiosk freeze during 45-60s QEMU boot)
      pendingLabLockdownConfig = {
        labMode: true,
        exitPin: opts.exitPin || '123456'
      };
    } else {
      pendingLabLockdownConfig = null;
    }
    return { success: true, lab: labInfo };
  } catch (err) {
    isPresenting = false;
    pendingLabLockdownConfig = null;
    applyExamTitleBarHidden(mainWindow, false);
    return { success: false, error: err.message || 'Lab başlatma xətası' };
  } finally {
    isLabStarting = false;
  }
});

// Gözləmə vaxtı bitəndə səhifə bildirir: saniyə və son mərhələ jurnalda qalsın
ipcMain.handle('NOTE_LAB_WAIT_LIMIT', async () => {
  labLauncher.noteWaitLimit();
  return { ok: true };
});

ipcMain.handle('STOP_LOCAL_LAB_EXAM', async (_event, options) => {
  isPresenting = false;
  pendingLabLockdownConfig = null;
  const shouldWipe = options?.wipeFiles !== false;
  const sessionsDir = labLauncher.getSessionsDir(app.getPath('userData'));
  const syncMeta = options?.syncMeta && typeof options.syncMeta === 'object' ? options.syncMeta : null;
  const userDataDir = app.getPath('userData');

  let syncResult = null;
  if (syncMeta && syncMeta.labId) {
    const shouldAutoGrade = syncMeta.autoGradeIfMissing === true;
    const waitMs = shouldAutoGrade ? 220000 : 6000;
    const raceMs = shouldAutoGrade ? 230000 : 8000;
    try {
      syncResult = await Promise.race([
        siteSync.syncLabResultToSite({
          ...syncMeta,
          autoGradeIfMissing: shouldAutoGrade,
          allowPartial: true,
          maxGradeWaitMs: waitMs,
          userDataDir
        }).catch((err) => ({ ok: false, error: err?.message })),
        new Promise((r) => setTimeout(() => r({ ok: false, timeout: true }), raceMs))
      ]);
    } catch (_) {}
  }

  let wipeRes = { stopped: true };
  try {
    const skipGuestStop = Boolean(options?.skipGuestStop || (syncMeta?.autoGradeIfMissing && syncResult));
    wipeRes = await labLauncher.stopLab({ wipeFiles: shouldWipe, skipGuestStop, sessionsDir });
  } catch (err) {
    logDebug('[Lab] stopLab error:', err?.message || err);
  }
  canUnlockByNavigation = true;
  stopExamLockdown();
  applyExamTitleBarHidden(mainWindow, false);
  return { success: true, syncResult, ...wipeRes };
});

ipcMain.handle('REPORT_PROBLEM', () => macShell.reportProblem());

ipcMain.handle('QUIT_APP', () => {
  if (isLockdownActive) {
    logDebug('[Lockdown] QUIT_APP refused — imtahan aktivdir');
    return { success: false, refused: true };
  }
  stopExamLockdown();
  setTimeout(() => {
    restoreSystemDefaults();
    app.quit();
  }, 300);
});

ipcMain.handle('VERIFY_PANIC_PIN', async (_event, enteredPin) => {
  const pin = String(enteredPin || '').trim();
  if (!pin) return { success: false, message: 'PIN daxil edin.' };

  if (pinAttempts >= MAX_PIN_ATTEMPTS) {
    logDebug('[Lockdown] PANIC PIN locked: too many attempts =', pinAttempts);
    return { success: false, locked: true, message: 'Çox sayda yanlış cəhd. Çıxış kilidləndi.' };
  }

  // HARD-LOCK v3: master PIN / fallback PIN YOXDUR. Yalnız serverin verdiyi exitPin.
  const target = String(activeExitPin || '').trim();
  if (!target) {
    pinAttempts++;
    logDebug('[Lockdown] PANIC PIN rejected: no exitPin configured for this exam');
    return { success: false, message: 'Bu imtahanda fövqəladə çıxış kodu təyin edilməyib.' };
  }

  if (pin === target) {
    logDebug('[Lockdown] Correct PIN entered! Unlocking system...');
    pinAttempts = 0;
    if (pinModalWindow && !pinModalWindow.isDestroyed()) {
      pinModalWindow.close();
      pinModalWindow = null;
    }
    canUnlockByNavigation = true;
    stopExamLockdown(resolvePortalUrl('/app/dashboard'));
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('edutime:panic-unlocked');
    }
    return { success: true };
  }

  pinAttempts++;
  logDebug('[Lockdown] Wrong PIN. attempts =', pinAttempts);
  return {
    success: false,
    attemptsLeft: Math.max(0, MAX_PIN_ATTEMPTS - pinAttempts),
    message: 'Yanlış PIN kod! Zəhmət olmasa müəllimdən aldığınız 6 rəqəmli kodu daxil edin.'
  };
});

ipcMain.handle('CLOSE_PANIC_PIN_MODAL', async () => {
  if (pinModalWindow && !pinModalWindow.isDestroyed()) {
    pinModalWindow.close();
    pinModalWindow = null;
  }
  if (mainWindow && !mainWindow.isDestroyed() && isLockdownActive) {
    mainWindow.focus();
  }
  return { success: true };
});

// ---------------------------------------------------------------------------
// UNIFIED PROTOCOL REGISTRATION
// ---------------------------------------------------------------------------
for (const proto of (Array.isArray(DESKTOP_CFG.protocols) ? DESKTOP_CFG.protocols : ['edutime', 'edutime-lab'])) {
  try { app.setAsDefaultProtocolClient(proto); } catch (_) {}
}

// ---------------------------------------------------------------------------
// QAT 1: NORMAL MAINWINDOW & LAZY LOCKDOWN ENTRYPOINT
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// HARD-LOCK v3.1: URL AUTO-LOCKDOWN (sayt IPC göndərməsə belə ehtiyat qoruma)
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// HARD-LOCK v3.3: OPT-IN AUTO-LOCKDOWN
//   Adi imtahan səhifəsi KİLİDLƏNMİR. Kilid yalnız bu hallarda başlayır:
//     1) URL-də ?lockdown=1 (və ya #lockdown) varsa
//     2) İmtahan ID-si %APPDATA%\EduTime\lockdown.json içindəki siyahıdadırsa
//     3) URL konfiqurasiyadakı autoLockPattern-ə uyğundursa
//   Konfiqurasiya nümunəsi:
//     { "autoLockUrlParam": "lockdown",
//       "autoLockExamIds": ["6ae46b61da1ce438cc142a35"],
//       "autoLockPattern": "" }
// ---------------------------------------------------------------------------
function loadLockConfig() {
  const defaults = { autoLockUrlParam: 'lockdown', autoLockExamIds: [], autoLockPattern: '' };
  try {
    const cfgPath = path.join(app.getPath('userData'), 'lockdown.json');
    if (!global.__eduTimeCfgLogged) { global.__eduTimeCfgLogged = true; logDebug('[AutoLock] config path:', cfgPath); }
    if (fs.existsSync(cfgPath)) {
      return Object.assign(defaults, JSON.parse(fs.readFileSync(cfgPath, 'utf8')));
    }
  } catch (e) {}
  return defaults;
}

function maybeAutoLockExam(url) {
  if (isLockdownActive || !url) return false;
  try {
    const u = new URL(url);
    const p = (u.pathname || '').toLowerCase();
    const cfg = loadLockConfig();

    const idMatch = p.match(/\/app\/teacher-test\/([a-z0-9-]+)/);
    const examId = idMatch ? idMatch[1] : '';
    const isExamPage = !!examId || /\/(taking|take|attempt|session)(\/|$)/.test(p);
    if (!isExamPage) return false;

    const param = String(cfg.autoLockUrlParam || 'lockdown').toLowerCase();
    const hasParam = u.searchParams.get(param) === '1' || (u.hash || '').toLowerCase().includes(param);
    const idListed = !!examId && Array.isArray(cfg.autoLockExamIds) && cfg.autoLockExamIds.indexOf(examId) !== -1;
    let patternHit = false;
    if (cfg.autoLockPattern) {
      try { patternHit = new RegExp(cfg.autoLockPattern, 'i').test(url); } catch (e) {}
    }

    if (hasParam || idListed || patternHit) {
      logDebug('[AutoLock] KILID TIPLI SINAV -> lockdown baslayir | examId=' + examId +
               ' param=' + hasParam + ' listed=' + idListed + ' pattern=' + patternHit);
      startExamLockdown({ targetUrl: url });
      return true;
    }
    logDebug('[AutoLock] imtahan sehifesi, amma kilid tipi deyil -> KILID YOX | examId=' + examId);
  } catch (e) {}
  return false;
}

function createSplashWindow() {
  logDebug('createSplashWindow: creating splash...');
  splashWindow = new BrowserWindow({
    width: 480,
    height: 360,
    center: true,
    frame: false,
    resizable: false,
    show: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    backgroundColor: '#0f1113',
    webPreferences: {
      devTools: false,
      nodeIntegration: false
    }
  });

  const splashPath = path.join(__dirname, 'splash.html');
  splashWindow.loadFile(splashPath);
  splashWindow.focus();
}

function createWindow() {
  logDebug('createWindow: start');
  if (!macShell.isMac) { try { Menu.setApplicationMenu(null); } catch (e) {} }
  restoreSystemDefaults();
  startKeyboardHook();
  setHookLockdownState(false);

  createSplashWindow();

  const initialUrl = getInitialTargetUrl(process.argv);
  logDebug('createWindow: initialUrl is', initialUrl);
  const splashStartTime = Date.now();
  let hasMainWindowShown = false;

  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    try {
      const u = new URL(details.url);
      const host = (u.hostname || '').toLowerCase();
      if (isAllowedPortalHost(host, false)) {
        details.requestHeaders['User-Agent'] =
          `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 EduTimeDesktop/${CLIENT_VERSION}`;
        details.requestHeaders['X-EduTime-Desktop'] = CLIENT_VERSION;
      } else if (
        host.endsWith('google.com') ||
        host.endsWith('gstatic.com') ||
        host.endsWith('googleusercontent.com') ||
        host.endsWith('googleapis.com')
      ) {
        // Keep pure Chrome User-Agent for Google OAuth so security check never rejects embedded client
        details.requestHeaders['User-Agent'] =
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
      }
    } catch (_) {}
    callback({ cancel: false, requestHeaders: details.requestHeaders });
  });

  // Allow real internet websites inside Sandbox Browser and satisfy local VM CORS + Private Network Access
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ['http://*/*', 'https://*/*', 'ws://127.0.0.1/*', 'ws://localhost/*'] },
    (details, callback) => {
      const responseHeaders = Object.assign({}, details.responseHeaders || {});
      const u = String(details.url || '');
      const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)|^ws:\/\/(127\.0\.0\.1|localhost)/i.test(u);
      if (isLocal) {
        if (!responseHeaders['access-control-allow-origin'] && !responseHeaders['Access-Control-Allow-Origin']) {
          responseHeaders['Access-Control-Allow-Origin'] = ['*'];
        }
        responseHeaders['Access-Control-Allow-Private-Network'] = ['true'];
        if (!responseHeaders['access-control-allow-methods'] && !responseHeaders['Access-Control-Allow-Methods']) {
          responseHeaders['Access-Control-Allow-Methods'] = ['GET, POST, PUT, DELETE, OPTIONS'];
        }
        if (!responseHeaders['access-control-allow-headers'] && !responseHeaders['Access-Control-Allow-Headers']) {
          responseHeaders['Access-Control-Allow-Headers'] = ['Content-Type, Authorization, X-Requested-With'];
        }
      }
      if (details.resourceType === 'subFrame' && !isLocal && !isLockdownActive) {
        for (const k of Object.keys(responseHeaders)) {
          const kl = k.toLowerCase();
          if (kl === 'x-frame-options') {
            delete responseHeaders[k];
          } else if (kl === 'content-security-policy' && Array.isArray(responseHeaders[k])) {
            responseHeaders[k] = responseHeaders[k].map((val) =>
              String(val).replace(/frame-ancestors[^;]*(;|$)/gi, '').trim()
            );
          }
        }
      }
      callback({ cancel: false, responseHeaders });
    }
  );

  // HARD-LOCK v3: imtahan təqdimatını (submit) şəbəkə səviyyəsində tut.
  // Yalnız bundan sonra kilid açıla bilər.
  session.defaultSession.webRequest.onCompleted({ urls: ['*://*/*'] }, (details) => {
    try {
      const u = String(details.url || '').toLowerCase();
      const method = String(details.method || '').toUpperCase();
      const status = Number(details.statusCode || 0);
      const isSuccess = status >= 200 && status < 300;
      if (!isSuccess) return;

      const isTeacherTestSubmit = method === 'POST' && /\/teacher-?tests\/[a-z0-9_-]+\/submissions/.test(u);
      const isCourseAssessmentSubmit = (method === 'POST' || method === 'PUT') && /\/assessments\/[a-z0-9_-]+\/submissions/.test(u);
      const isCertOrSimSubmit = method === 'POST' && (/\/cert-exams\/submit/.test(u) || /\/simulators\/log-activity/.test(u));

      if (isTeacherTestSubmit || isCourseAssessmentSubmit || isCertOrSimSubmit) {
        submissionSeenAt = Date.now();
        const lockAgeMs = Date.now() - lockdownStartTime;
        logDebug('[Lockdown] Exam submission detected (network):', details.url, status,
                 '| lockdownAge=' + Math.round(lockAgeMs / 1000) + 's');
        // HARD-LOCK v3.3: ilk 30 saniyədəki POST = avtomatik yadda saxlama (saymırıq).
        // Sonrakı POST = real təhvil -> kilidi aç (nəticə səhifəsini saxla).
        if (isTeacherTestSubmit && isLockdownActive && lockAgeMs > 30000) {
          logDebug('[Lockdown] Real teacherTest submission -> kilid acilir');
          setTimeout(() => {
            if (isLockdownActive) stopExamLockdown(null);
          }, 800);
        }
      }
    } catch (e) {}
  });

  // FRAMELESS ARCHITECTURE (Native Window Controls Overlay)
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 500,
    minHeight: 400,
    center: true,
    frame: false,               // Born with 0 OS frame, 100% immune to Windows Taskbar frame bug
    titleBarStyle: 'hidden',    // Embeds native minimize, maximize, close controls
    titleBarOverlay: {
      color: '#0b1120',
      symbolColor: '#94a3b8',
      height: 36
    },
    title: DESKTOP_CFG.channel === 'demo' ? 'EduTime Demo (test)' : 'EduTime Desktop',
    fullscreen: false,
    kiosk: false,
    alwaysOnTop: false,
    skipTaskbar: false,
    movable: true,
    resizable: true,
    minimizable: true,
    closable: true,
    autoHideMenuBar: true,
    show: false,
    backgroundColor: '#0b0f19',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      devTools: false,
      nodeIntegration: false,
      contextIsolation: true,
      webviewTag: true
    },
    ...macShell.windowOptions()
  });
  macShell.attach(mainWindow);

  // Harden embedded <webview> sandbox browser: no Node/preload access, http(s) only, target=_blank loads inside webview
  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload;
    delete webPreferences.preloadURL;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    const src = String(params.src || '');
    if (src && !/^https?:\/\//i.test(src) && src !== 'about:blank') {
      event.preventDefault();
    }
  });
  mainWindow.webContents.on('did-attach-webview', (_event, wc) => {
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(String(url || ''))) {
        wc.loadURL(url).catch(() => {});
      }
      return { action: 'deny' };
    });
  });

  logDebug('createWindow: loading target', initialUrl);
  loadTarget(mainWindow, initialUrl);

  const transitionToMainWindow = () => {
    if (hasMainWindowShown || !mainWindow || mainWindow.isDestroyed()) return;
    hasMainWindowShown = true;
    logDebug('transitionToMainWindow: switching from splash to main normal window');

    const elapsed = Date.now() - splashStartTime;
    const minSplashDuration = 1200;
    const delay = Math.max(0, minSplashDuration - elapsed);

    setTimeout(() => {
      if (splashWindow && !splashWindow.isDestroyed()) {
        try { splashWindow.close(); } catch (e) {}
        splashWindow = null;
      }

      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
        logDebug('transitionToMainWindow: normal desktop window displayed and focused');
      }
    }, delay);
  };

  let insertedCssKey = null;
  const ensureDesktopCss = async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      if (insertedCssKey) {
        await mainWindow.webContents.removeInsertedCSS(insertedCssKey).catch(() => {});
        insertedCssKey = null;
      }
      insertedCssKey = await mainWindow.webContents.insertCSS(`
        ::-webkit-scrollbar { width: 6px; height: 6px; }
        ::-webkit-scrollbar-track { background: rgba(15, 23, 42, 0.6); }
        ::-webkit-scrollbar-thumb { background: rgba(100, 116, 139, 0.5); border-radius: 4px; }
        ::-webkit-scrollbar-thumb:hover { background: rgba(148, 163, 184, 0.8); }
        html.edutime-desktop .app-header,
        html.edutime-desktop [data-edutime-header="true"],
        html.edutime-desktop .admin-header-card,
        html.edutime-desktop .dmca-topbar {
          padding-right: 148px !important;
          -webkit-app-region: drag;
        }
        html.edutime-desktop .admin-wrapper {
          padding-top: 44px !important;
        }
        html.edutime-desktop .app-header button,
        html.edutime-desktop .app-header a,
        html.edutime-desktop .app-header input,
        html.edutime-desktop .app-header [role="button"],
        html.edutime-desktop .app-header .ant-btn,
        html.edutime-desktop .app-header .ant-dropdown-trigger,
        html.edutime-desktop [data-edutime-header="true"] button,
        html.edutime-desktop [data-edutime-header="true"] a,
        html.edutime-desktop [data-edutime-header="true"] input,
        html.edutime-desktop [data-edutime-header="true"] [role="button"],
        html.edutime-desktop [data-edutime-header="true"] .ant-btn,
        html.edutime-desktop [data-edutime-header="true"] .ant-dropdown-trigger,
        html.edutime-desktop .admin-header-card button,
        html.edutime-desktop .admin-header-card a,
        html.edutime-desktop .admin-header-card input,
        html.edutime-desktop .admin-header-card [role="button"],
        html.edutime-desktop .admin-header-card .ant-btn,
        html.edutime-desktop .dmca-topbar button,
        html.edutime-desktop .dmca-topbar a,
        html.edutime-desktop .dmca-topbar select,
        html.edutime-desktop .no-drag {
          -webkit-app-region: no-drag;
        }
        html.edutime-desktop-maximized:not(.edutime-lockdown):not(.edutime-exam-chrome-hidden),
        html.edutime-desktop-maximized:not(.edutime-lockdown):not(.edutime-exam-chrome-hidden) body {
          padding-left: 8px !important;
          padding-right: 8px !important;
          box-sizing: border-box !important;
        }
        html.edutime-lockdown,
        html.edutime-lockdown body,
        html.edutime-exam-chrome-hidden,
        html.edutime-exam-chrome-hidden body {
          padding: 0 !important;
          margin: 0 !important;
          width: 100vw !important;
          height: 100vh !important;
          overflow: hidden !important;
        }
        html.edutime-lockdown .app-header,
        html.edutime-lockdown [data-edutime-header="true"],
        html.edutime-exam-chrome-hidden .app-header,
        html.edutime-exam-chrome-hidden [data-edutime-header="true"] {
          display: none !important;
          height: 0 !important;
          visibility: hidden !important;
        }
      ` + macShell.css);
    } catch (_) {}
  };

  const syncWindowStateToDom = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const isMax = !macShell.isMac && Boolean(mainWindow.isMaximized());
    mainWindow.webContents.executeJavaScript(`
      window.__IS_EDUTIME_DESKTOP__ = true;
      window.__IS_EDUTIME_LAB__ = true;
      window.__EDUTIME_CLIENT_VERSION__ = ${JSON.stringify(CLIENT_VERSION)};
      window.__EDUTIME_DESKTOP_MAXIMIZED__ = ${isMax};
      if (document.documentElement) {
        document.documentElement.classList.add('edutime-desktop');
        document.documentElement.classList.toggle('edutime-desktop-maximized', ${isMax});
        document.documentElement.classList.toggle('edutime-lockdown', ${Boolean(isLockdownActive)});
        document.documentElement.classList.toggle('edutime-exam-chrome-hidden', ${Boolean(isExamChromeHidden || isLockdownActive)});
      }
      try { window.dispatchEvent(new CustomEvent('edutime:desktop-ready', { detail: { version: ${JSON.stringify(CLIENT_VERSION)} } })); } catch(e) {}
    `).catch(() => {});
  };

  mainWindow.webContents.on('dom-ready', () => {
    logDebug('mainWindow: dom-ready fired');
    ensureDesktopCss();
    syncWindowStateToDom();
    transitionToMainWindow();
  });

  mainWindow.once('ready-to-show', () => {
    logDebug('mainWindow: ready-to-show fired');
    transitionToMainWindow();
  });

  setTimeout(() => {
    if (!hasMainWindowShown) {
      logDebug('mainWindow: failsafe timer triggered after 3s');
      transitionToMainWindow();
    }
  }, 3000);

  mainWindow.webContents.on('did-finish-load', () => {
    logDebug('mainWindow: did-finish-load fired');

    // QA: canlı lockdown testi (yalnız --edutime-qa-lockdown arqumenti ilə)
    const qaFlag = process.argv.find((a) => a.startsWith('--edutime-qa-lockdown'));
    if (qaFlag && !global.__eduTimeQaStarted) {
      global.__eduTimeQaStarted = true;
      const qaArg = process.argv.find((a) => a.startsWith('--edutime-qa-lockdown-seconds='));
      const qaSeconds = qaArg ? parseInt(qaArg.split('=')[1], 10) : 90;
      setTimeout(() => {
        logDebug('[QA] Live lockdown test starting; auto-stop in', qaSeconds, 's');
        startExamLockdown({ exitPin: '123456', targetUrl: resolvePortalUrl() });
        setTimeout(() => {
          if (isLockdownActive) {
            logDebug('[QA] Live lockdown test stopping');
            stopExamLockdown(resolvePortalUrl());
          }
        }, (Number.isFinite(qaSeconds) ? qaSeconds : 90) * 1000);
      }, 5000);
    }
    transitionToMainWindow();
    ensureDesktopCss();
    try {
      const upd = getUpdateState();
      if (upd && ['available', 'downloading', 'downloaded'].includes(upd.status) && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('edutime:update-status', upd);
      }
    } catch (_) {}
    syncWindowStateToDom();
  });

  mainWindow.on('maximize', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    applyNormalTitleBarOverlay(mainWindow);
    if (macShell.isMac) return;
    mainWindow.webContents.executeJavaScript(
      "document.documentElement && document.documentElement.classList.add('edutime-desktop-maximized');"
    ).catch(() => {});
  });
  mainWindow.on('unmaximize', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    applyNormalTitleBarOverlay(mainWindow);
    mainWindow.webContents.executeJavaScript(
      "document.documentElement && document.documentElement.classList.remove('edutime-desktop-maximized');"
    ).catch(() => {});
  });
  mainWindow.on('restore', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    applyNormalTitleBarOverlay(mainWindow);
    syncWindowStateToDom();
  });

  // HARD-LOCK v3.1: ESC ilə tam ekrandan çıxmağın qarşısı
  //   Chromium ESC düyməsini "fullscreen-dən çıx" kimi emal edir -> kiosk qaçış deşiyi.
  // HARD-LOCK v3.2: HTML5 fullscreen izləmə (səhifə özü requestFullscreen edəndə
  // Electron isFullScreen() false qaytarır -> ESC qoruması işə düşmürdü)
  let htmlFullscreen = false;
  mainWindow.on('enter-html-full-screen', () => {
    htmlFullscreen = true;
    logDebug('[Lockdown] enter-html-full-screen | lockdown=' + isLockdownActive);
    if (isLockdownActive && mainWindow && !mainWindow.isDestroyed()) {
      // HTML5 fullscreen ESC ilə çıxarıla bilir -> native kiosk-a çevir
      mainWindow.webContents.executeJavaScript(
        'document.exitFullscreen && document.exitFullscreen().catch(function(){})'
      ).catch(function () {});
      try {
        mainWindow.setKiosk(true);
        mainWindow.setFullScreen(true);
        mainWindow.setAlwaysOnTop(true, 'screen-saver');
        mainWindow.focus();
        logDebug('[Lockdown] HTML5 fullscreen -> native kiosk cevrildi');
      } catch (e) {}
    }
  });
  mainWindow.on('leave-html-full-screen', () => {
    htmlFullscreen = false;
    logDebug('[Lockdown] leave-html-full-screen | lockdown=' + isLockdownActive);
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    // HARD-LOCK v3.2: kilid/tam ekran (HTML5 daxil) rejimində ESC + F1-F12 bloklanır
    // Mac-da yaşıl düymənin tam ekranı imtahan deyil: orada ESC və F1-F12 adi qaydada işləyir
    const kioskLike = isLockdownActive || mainWindow.isKiosk() || (!macShell.isMac && mainWindow.isFullScreen()) || htmlFullscreen;
    if (!kioskLike) return;
    const k = String(input.key || '');
    const keyLower = k.toLowerCase();
    const isCtrl = Boolean(input.control || input.meta);
    const isShift = Boolean(input.shift);
    const isAlt = Boolean(input.alt);
    const isFn = /^F([1-9]|1[0-2])$/.test(k);
    const isEsc = (k === 'Escape' || k === 'Esc');
    if (isEsc && (!isLabExamMode || isCtrl || isAlt || isShift)) {
      logDebug('[Lockdown] Tus bloklandi:', k, '| lockdown=' + isLockdownActive +
               ' kiosk=' + mainWindow.isKiosk() + ' fullscreen=' + mainWindow.isFullScreen() +
               ' htmlFull=' + htmlFullscreen);
      event.preventDefault();
      return;
    }
    if (isFn || (isCtrl && isShift && keyLower === 'c' && !isLabExamMode)) {
      if (isFn) {
        logDebug('[Lockdown] Tus bloklandi:', k, '| lockdown=' + isLockdownActive);
        event.preventDefault();
      }
    }
  });

  // HARD-LOCK v3.1: Alt+F4 / pəncərə bağlanması imtahan zamanı bloklanır
  mainWindow.on('close', (e) => {
    if (isLockdownActive) {
      logDebug('[Lockdown] close cehdi bloklandi (Alt+F4)');
      e.preventDefault();
    }
  });

  mainWindow.on('leave-full-screen', () => {
    if (!isLockdownActive) return;
    logDebug('[Lockdown] leave-full-screen askarlandi -> kiosk berpa olunur');
    try {
      mainWindow.setKiosk(true);
      mainWindow.setFullScreen(true);
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
      mainWindow.focus();
    } catch (e) {}
  });

  mainWindow.on('minimize', (e) => {
    if (!isLockdownActive) return;
    logDebug('[Lockdown] minimize cehdi bloklandi');
    try { e.preventDefault(); } catch (er) {}
    setTimeout(() => { try { mainWindow.restore(); mainWindow.focus(); } catch (er) {} }, 100);
  });

  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    logDebug('mainWindow: did-fail-load', errorCode, errorDescription, validatedURL, 'mainFrame=' + isMainFrame);
    if (!isMainFrame || errorCode === -3) return;
    if (String(validatedURL || '').startsWith('http')) {
      setTimeout(() => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const currentUrl = mainWindow.webContents.getURL() || '';
        if (!currentUrl || currentUrl.startsWith('chrome-error://') || !hasMainWindowShown) {
          logDebug('mainWindow: portal unreachable -> switching to offline launcher fallback');
          loadTarget(mainWindow, 'launcher://home?offline=1');
          transitionToMainWindow();
        }
      }, 1500);
    }
  });

  // Focus trap during lockdown
  mainWindow.on('blur', () => {
    if (isLockdownActive && mainWindow && !mainWindow.isDestroyed()) {
      if (pinModalWindow && !pinModalWindow.isDestroyed()) {
        return; // Do not steal focus from Panic PIN prompt!
      }
      mainWindow.setKiosk(true);
      mainWindow.setFullScreen(true);
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
      mainWindow.moveTop();
      mainWindow.focus();
    }
  });

  const classifyLockdownUrl = (url) => {
    const parsed = new URL(url);
    const host = (parsed.hostname || '').toLowerCase();
    const isLocalLabHost = isLabExamMode && (host === '127.0.0.1' || host === 'localhost');
    const allowedHost = isAllowedPortalHost(host, isLocalLabHost);
    const pathname = (parsed.pathname || '').toLowerCase();
    const isResultOrFinish =
      pathname.includes('/results') ||
      pathname.includes('/result') ||
      pathname.includes('/exam-result') ||
      pathname.includes('/lab-results') ||
      pathname.includes('/completed');
    const isExamTaking =
      pathname.includes('/teacher-test') ||
      pathname.includes('/app/test/') ||
      pathname.includes('/test/') ||
      pathname.includes('/app/sinaq/') ||
      pathname.includes('/sinaq/') ||
      pathname.includes('/taking') ||
      pathname.includes('/simulator/') ||
      pathname.includes('/exam-simulator/') ||
      pathname.includes('/exam-simulators/') ||
      pathname.includes('/simulyator/') ||
      pathname.includes('/cert-exam') ||
      pathname.includes('/cert-imtahani') ||
      pathname.includes('/cert-sim') ||
      (pathname.includes('/course/') && (pathname.includes('/exam/') || pathname.includes('/assignment/') || pathname.includes('/assessment/'))) ||
      (isLabExamMode && pathname.includes('/exam-tasks'));
    return { allowedHost, isResultOrFinish, isExamTaking };
  };

  // Handle in-app deep links (edutime-lab:// or edutime://) and strict exam sandbox
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isLockdownActive && url && (url.startsWith('edutime-lab://') || url.startsWith('edutime://') || url.startsWith('edutime-demo://'))) {
      event.preventDefault();
      loadTarget(mainWindow, parseEduTimeDeepLink(url));
      return;
    }
    if (!isLockdownActive) return;
    if (url && url.startsWith('file://') && url.includes('launcher.html')) return;
    let info = null;
    try { info = classifyLockdownUrl(url); } catch (e) { event.preventDefault(); return; }
    if (!info.allowedHost) {
      logDebug('[Lockdown] Blocked external navigation:', url);
      event.preventDefault();
      return;
    }
    if (!canUnlockByNavigation && !info.isResultOrFinish && !info.isExamTaking) {
      logDebug('[Lockdown] Blocked will-navigate attempt away from active exam to:', url);
      event.preventDefault();
    }
  });

  // Block Mouse Hardware Navigation (Browser Back/Forward thumb buttons 4 & 5)
  mainWindow.webContents.on('app-command', (e, cmd) => {
    if (isLockdownActive && (cmd === 'browser-backward' || cmd === 'browser-forward')) {
      logDebug('[Lockdown] Blocked mouse hardware back/forward button:', cmd);
      e.preventDefault();
    }
  });

  // Automatic Navigation Handler (ONLY genuine Exam Submission / Results can unlock)
  const handlePageNavigation = (url) => {
    if (!isLockdownActive) return;
    if (url && url.startsWith('file://') && url.includes('launcher.html')) return;
    const elapsed = Date.now() - lockdownStartTime;
    if (elapsed < 3000) return; // Cooldown: ignore initial navigation

    let info = null;
    try { info = classifyLockdownUrl(url); } catch (e) { return; }
    const submissionRecent = submissionSeenAt > 0 && (Date.now() - submissionSeenAt) < SUBMISSION_UNLOCK_WINDOW_MS;

    if (!info.allowedHost) {
      logDebug('[Lockdown] External host navigation detected. Forcing back to exam:', url);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.clearHistory();
        if (activeExamUrl) mainWindow.loadURL(activeExamUrl);
      }
      return;
    }

    if (canUnlockByNavigation || (info.isResultOrFinish && submissionRecent)) {
      logDebug('[Lockdown] Auto-Unlock triggered by Exam Completion (Results URL):', url);
      stopExamLockdown(url);
    } else if (!info.isExamTaking) {
      logDebug('[Lockdown] SPA navigation escaped exam! Clearing history and forcing back to exam:', url);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.clearHistory();
        if (activeExamUrl) {
          mainWindow.loadURL(activeExamUrl);
        }
      }
    }
  };

  mainWindow.webContents.on('did-navigate', (_event, url) => { handlePageNavigation(url); });
  mainWindow.webContents.on('did-navigate-in-page', (_event, url) => { handlePageNavigation(url); });

  // Disable Right-Click Context Menu during Exam Lockdown
  mainWindow.webContents.on('context-menu', (e) => {
    if (isLockdownActive) {
      e.preventDefault();
    }
  });

  // Chromium-level strict key interceptor:
  //   - In LabMode: allow ONLY Ctrl+C, Ctrl+Shift+C, Ctrl+V, Ctrl+Shift+V (plus Panic Ctrl+Shift+K and bare Esc)
  //   - Outside LabMode: block ALL Ctrl/Alt/Fn/Nav keys (except Panic Ctrl+Shift+K)
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (!isLockdownActive) return;
    const key = (input.key || '').toLowerCase();
    const code = (input.code || '').toLowerCase();
    if (['control', 'shift', 'alt', 'meta'].includes(key)) return;

    const isCtrl = Boolean(input.control || input.meta);
    const isShift = Boolean(input.shift);
    const isAlt = Boolean(input.alt);

    // Allow Panic PIN shortcut: Ctrl + Shift + K
    if (isCtrl && isShift && (key === 'k' || code === 'keyk')) return;

    // Block Browser Navigation, PrintScreen, ContextMenu
    if (['browserback', 'browserforward', 'printscreen', 'contextmenu'].includes(key) || (isAlt && ['arrowleft', 'arrowright'].includes(key))) {
      event.preventDefault();
      return;
    }

    // Block all Function keys F1 - F12
    if (/^f(1[0-2]|[1-9])$/.test(key)) {
      event.preventDefault();
      return;
    }

    // Mac: bəzi klaviatura dillərində [ ] { } | \\ @ yalnız Option ilə yazılır, laboratoriyada onlar lazımdır
    if (macShell.isMac && isLabExamMode && isAlt && !isCtrl && String(input.key || '').length === 1) return;

    // Block all Alt combinations
    if (isAlt) {
      event.preventDefault();
      return;
    }

    // Strict Ctrl whitelist:
    //   - In LabMode (RHCSA/CKS/CKA/CKAD mocks & labs): allow terminal/editor Ctrl+A..Z (Ctrl+X/O/Z/C/V/D/L/W/K/U/R/A/E/etc.),
    //     Ctrl+[/\/], and Ctrl+Shift+C/V/X; keep DevTools/browser escape combos (Ctrl+Shift+I/J/N/T/W/R, Ctrl+Tab, Ctrl+Esc) blocked.
    if (isCtrl) {
      const isPlainLetter = !isShift && (/^[a-z]$/.test(key) || /^key[a-z]$/.test(code));
      const isTermPunct = !isShift && (['[', '\\', ']', '^', '_'].includes(key) || ['bracketleft', 'backslash', 'bracketright'].includes(code));
      const isLabShiftCopyPasteCut = isShift && (
        key === 'c' || code === 'keyc' ||
        key === 'v' || code === 'keyv' ||
        key === 'x' || code === 'keyx'
      );
      if (isLabExamMode && (isPlainLetter || isTermPunct || isLabShiftCopyPasteCut)) {
        return;
      }
      event.preventDefault();
      return;
    }
  });

  // Smart Popup & External Window Handler
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isLockdownActive) {
      logDebug('[Lockdown] Blocked popup/window.open attempt during exam to:', url);
      return { action: 'deny' };
    }
    if (url && (url.startsWith('edutime-lab://') || url.startsWith('edutime://') || url.startsWith('edutime-demo://'))) {
      loadTarget(mainWindow, parseEduTimeDeepLink(url));
      return { action: 'deny' };
    }

    // Print / blank popups
    if (!url || url === 'about:blank') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          frame: true,
          autoHideMenuBar: true,
          modal: false,
          alwaysOnTop: false,
          width: 960,
          height: 760,
          webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            devTools: false,
            nodeIntegration: false,
            contextIsolation: true
          }
        }
      };
    }

    let parsed = null;
    try {
      const current = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getURL() : '';
      parsed = url.startsWith('/') ? new URL(url, current || resolvePortalUrl()) : new URL(url);
    } catch (_) {
      return { action: 'deny' };
    }

    const host = (parsed.hostname || '').toLowerCase();
    const isInternalPortal = isAllowedPortalHost(host, true);
    const isGoogleOAuth =
      host === 'accounts.google.com' ||
      host.endsWith('.google.com');
    const isPaymentPopup =
      host.includes('payriff') ||
      host.includes('epoint') ||
      host.includes('epayment') ||
      host.includes('kapitalbank') ||
      host.includes('pashabank') ||
      host.includes('3ds') ||
      host.includes('acs');

    if (isInternalPortal) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          frame: true,
          autoHideMenuBar: true,
          modal: false,
          alwaysOnTop: false,
          width: 1280,
          height: 820,
          minWidth: 500,
          minHeight: 400,
          backgroundColor: '#0b0f19',
          webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            devTools: false,
            nodeIntegration: false,
            contextIsolation: true
          }
        }
      };
    }

    if (isGoogleOAuth || isPaymentPopup) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          frame: true,
          autoHideMenuBar: true,
          modal: false,
          alwaysOnTop: false,
          width: isGoogleOAuth ? 520 : 960,
          height: isGoogleOAuth ? 680 : 740,
          backgroundColor: '#ffffff',
          webPreferences: {
            devTools: false,
            nodeIntegration: false,
            contextIsolation: true
          }
        }
      };
    }

    // 3rd-party links (YouTube, Google Drive, external PDFs/docs, etc.) open in system browser
    if (['https:', 'http:'].includes(parsed.protocol)) {
      shell.openExternal(parsed.toString()).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-create-window', (childWindow, details) => {
    const notifyPaymentIfMatched = (targetUrl) => {
      try {
        const lower = String(targetUrl || '').toLowerCase();
        if (
          lower.includes('payment-result') ||
          lower.includes('paymentresult') ||
          lower.includes('/payment/success') ||
          lower.includes('/payment/result') ||
          lower.includes('orderid=')
        ) {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('edutime:payment-completed', { url: targetUrl });
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.focus();
          }
        }
      } catch (_) {}
    };

    childWindow.webContents.setWindowOpenHandler(({ url: childTarget }) => {
      try {
        const u = new URL(childTarget);
        if (['https:', 'http:'].includes(u.protocol) && !isAllowedPortalHost(u.hostname, true)) {
          shell.openExternal(u.toString()).catch(() => {});
          return { action: 'deny' };
        }
      } catch (_) {}
      return { action: 'allow' };
    });

    childWindow.webContents.on('did-navigate', (_e, navUrl) => notifyPaymentIfMatched(navUrl));
    childWindow.webContents.on('did-redirect-navigation', (_e, navUrl) => notifyPaymentIfMatched(navUrl));
    childWindow.on('closed', () => {
      const initialChildUrl = String(details?.url || '').toLowerCase();
      if (initialChildUrl.includes('payriff') || initialChildUrl.includes('epoint') || initialChildUrl.includes('payment')) {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('edutime:payment-completed', { url: details?.url || '' });
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        }
      }
    });
  });
}

// Second instance handler (handle deep links clicked while app running)
app.on('second-instance', (event, commandLine) => {
  if (isLockdownActive) {
    logDebug('[Lockdown] Second instance ignored: Exam lockdown is active!');
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.focus();
    }
    return;
  }

  // Maşın açılanda və ya işləyəndə səhifə yenilənsə, gözləmə itir: yalnız pəncərə önə gəlir
  if (isLabStarting || pendingLabLockdownConfig || labLauncher.vmProcess) {
    logDebug('second-instance: the lab machine is starting or running, the page stays as it is');
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    return;
  }

  const target = getInitialTargetUrl(commandLine);
  logDebug('second-instance event received! Target URL:', target);

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (target) loadTarget(mainWindow, target);
    mainWindow.show();
    mainWindow.focus();
  }
});

function cleanupBeforeQuitSync() {
  isLockdownActive = false;
  try { restoreSystemDefaults(); } catch (_) {}
  try {
    const flagPath = path.join(os.tmpdir(), 'edutime-lockdown.flag');
    if (fs.existsSync(flagPath)) fs.unlinkSync(flagPath);
  } catch (_) {}
  if (keyboardHookProcess && keyboardHookProcess.pid) {
    try { execSync(`taskkill /PID ${keyboardHookProcess.pid} /T /F`, { windowsHide: true, timeout: 3000 }); } catch (_) {}
    keyboardHookProcess = null;
  }
  if (process.platform === 'darwin' && labLauncher) labLauncher.stopMacBundleSync();
  if (process.platform !== 'win32' && labLauncher?.vm2Process?.pid) {
    try { process.kill(labLauncher.vm2Process.pid, 'SIGKILL'); } catch (_) {}
    labLauncher.vm2Process = null;
  }
  if (labLauncher && labLauncher.vmProcess && labLauncher.vmProcess.pid) {
    try {
      if (process.platform === 'win32') execSync(`taskkill /PID ${labLauncher.vmProcess.pid} /T /F`, { windowsHide: true, timeout: 3000 });
      else process.kill(labLauncher.vmProcess.pid, 'SIGKILL');
    } catch (_) {}
    labLauncher.vmProcess = null;
  }
  if (process.platform === 'win32') {
    try {
      const cleanupPs = `
$ErrorActionPreference = 'SilentlyContinue'
Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -eq 'powershell.exe' -and $_.CommandLine -match 'hook\\.ps1|taskbar\\.ps1') -or
  ($_.Name -eq 'qemu-system-x86_64.exe' -and $_.CommandLine -match 'EduTime[\\\\/]sessions[\\\\/]sess_') -or
  ($_.Name -eq 'python.exe' -and ($_.ExecutablePath -like '*\\EduTime\\runtime\\python\\*' -or $_.CommandLine -match 'win_supervisor\\.py|l2hub\\.py|rhcsa_reposerver\\.py'))
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
`;
      const enc = Buffer.from(cleanupPs, 'utf16le').toString('base64');
      execSync(`powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${enc}`, {
        windowsHide: true,
        timeout: 4500
      });
    } catch (_) {}
  }
  if (labLauncher && labLauncher.activeSessionDir) {
    try { fs.rmSync(labLauncher.activeSessionDir, { recursive: true, force: true }); } catch (_) {}
    labLauncher.activeSessionDir = '';
  }
}

app.whenReady().then(() => {
  logDebug('app.whenReady triggered!');
  offlineStore.useEncryption(macShell.isMac ? macShell.fileCrypt : safeStorage);
  // İnternetsiz bitən imtahanların nəticəsi internet gələn kimi sayta yazılır
  setInterval(() => {
    const dir = app.getPath('userData');
    if (!offlineStore.pendingResults(dir).length) return;
    siteSync.flushPendingResults(dir).then((sent) => {
      if (sent) logDebug('[Offline] sayta göndərilən nəticə:', sent);
    });
  }, 60000);
  restoreSystemDefaults();
  macShell.init({
    isLocked: () => isLockdownActive, isChromeHidden: () => isExamChromeHidden, logDebug, logFile, labLauncher,
    channel: DESKTOP_CFG.channel, checkForUpdates: () => checkForUpdatesManual()
  });
  createWindow();
  setupAutoUpdater({
    // Mac faylları CDN-də ayrıca mac/ qovluğundadır
    feedUrl: (DESKTOP_CFG.feedUrl || 'https://cdn.edutime.az').replace(/\/+$/, '') + (process.platform === 'darwin' ? '/mac' : ''),
    logDebug,
    isLockdownFn: () => isLockdownActive,
    beforeInstallSync: cleanupBeforeQuitSync,
    onStatusChange: (statusPayload) => {
      try {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('edutime:update-status', statusPayload);
        }
      } catch (_) {}
    }
  });
});

// Mac: pəncərə bağlanıb, app isə Dock-dadır. İkona basanda pəncərə yenidən açılır.
app.on('activate', () => {
  if (!macShell.isMac || !app.isReady()) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    return;
  }
  createWindow();
});

app.on('before-quit', () => {
  if (!isLockdownActive) cleanupBeforeQuitSync();
});

app.on('will-quit', () => {
  cleanupBeforeQuitSync();
});

app.on('window-all-closed', async () => {
  try {
    await labLauncher.stopLab({ wipeFiles: true, sessionsDir: labLauncher.getSessionsDir() });
  } catch (e) {}
  cleanupBeforeQuitSync();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
