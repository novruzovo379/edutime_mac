const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const pcCheck = require('./pcCheck');
const MultiThreadDownloader = require('./labDownloader');

const RUNTIME_MANIFEST_URL = 'https://cdn.edutime.az/labs/runtime-manifest.json';
const FALLBACK_RUNTIME_MANIFEST = {
  version: '1.0.0',
  url: 'https://cdn.edutime.az/labs/runtime-win64-v1.zip',
  filename: 'runtime-win64-v1.zip',
  size: 50580497,
  sha256: '6ce1362aefcca7c63ada469ae5996956974f7b91cab50087784461d03e52ea56'
};

const PACK_REGISTRY = [
  {
    id: 'rhcsa-1',
    slug: 'rhcsa-exam1',
    group: 'rhcsa-mocks',
    title: 'RHCSA Sınaq İmtahanı 1',
    desc: 'Real EX200 Sınaq 1 (node1 + node2 klasteri · 3 Saat)',
    sizeLabel: '2.87 GB',
    url: 'https://cdn.edutime.az/labs/rhcsa-exam1.qcow2.zst',
    practiceMode: false
  },
  {
    id: 'rhcsa-2',
    slug: 'rhcsa-exam2',
    group: 'rhcsa-mocks',
    title: 'RHCSA Sınaq İmtahanı 2',
    desc: 'Real EX200 Sınaq 2 (node1 + node2 klasteri · 3 Saat)',
    sizeLabel: '2.94 GB',
    url: 'https://cdn.edutime.az/labs/rhcsa-exam2.qcow2.zst',
    practiceMode: false
  },
  {
    id: 'rhcsa-3',
    slug: 'rhcsa-exam3',
    group: 'rhcsa-mocks',
    title: 'RHCSA Sınaq İmtahanı 3',
    desc: 'Real EX200 Sınaq 3 (node1 + node2 klasteri · 3 Saat)',
    sizeLabel: '2.26 GB',
    url: 'https://cdn.edutime.az/labs/rhcsa-exam3.qcow2.zst',
    practiceMode: false
  },
  {
    id: 'exam-tasks-rhcsa',
    slug: 'exam-tasks-rhcsa',
    group: 'labs',
    title: 'RHCSA Exam Tasks (1–17)',
    desc: 'Rocky Linux 9 · 17 Modul / 400 Sual (Avtomatik Yoxlama)',
    sizeLabel: '996 MB',
    url: 'https://cdn.edutime.az/labs/exam-tasks-rhcsa.qcow2.zst',
    practiceMode: true
  },
  {
    id: 'exam-tasks-k8s',
    slug: 'exam-tasks-k8s',
    group: 'labs',
    title: 'Kubernetes CKA Laboratoriyaları (1–17)',
    desc: 'Real K3s v1.30 Klaster & kubectl Sandbox (17 Modul)',
    sizeLabel: '1.60 GB',
    url: 'https://cdn.edutime.az/labs/exam-tasks-k8s.qcow2.zst',
    practiceMode: true,
    defaultLesson: 'cka-1'
  },
  {
    id: 'docker',
    slug: 'exam-tasks-k8s',
    group: 'labs',
    title: 'Docker Konteynerləşdirmə (1–3)',
    desc: 'Real Docker Engine CLI Sandbox (3 Modul / 72 Sual)',
    sizeLabel: '1.60 GB',
    url: 'https://cdn.edutime.az/labs/exam-tasks-k8s.qcow2.zst',
    practiceMode: true,
    defaultLesson: 'docker-1'
  }
];

function resolvePackMeta(examId) {
  const norm = String(examId || 'rhcsa-1').toLowerCase().trim();
  const byId = PACK_REGISTRY.find((p) => p.id === norm);
  if (byId) return byId;
  if (norm.startsWith('docker')) return PACK_REGISTRY.find((p) => p.id === 'docker');
  if (norm.startsWith('cka') || norm.startsWith('ckad') || norm.startsWith('cks') || norm.includes('k8s')) {
    return PACK_REGISTRY.find((p) => p.id === 'exam-tasks-k8s');
  }
  if (norm.includes('exam-tasks-rhcsa') || norm.includes('tasks-rhcsa')) {
    return PACK_REGISTRY.find((p) => p.id === 'exam-tasks-rhcsa');
  }
  if (norm.includes('2')) return PACK_REGISTRY.find((p) => p.id === 'rhcsa-2');
  if (norm.includes('3')) return PACK_REGISTRY.find((p) => p.id === 'rhcsa-3');
  return PACK_REGISTRY.find((p) => p.id === 'rhcsa-1');
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function fetchJson(targetUrl, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const req = https.get(targetUrl, { timeout: timeoutMs, headers: { 'User-Agent': 'EduTimeDesktop/3.2.1', 'Cache-Control': 'no-cache' } }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      let raw = '';
      res.on('data', (c) => { raw += c.toString('utf8'); });
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('Timeout')); });
    req.on('error', reject);
  });
}

class LocalLabOrchestrator {
  constructor() {
    this.vmProcess = null;
    this.vmType = null;
    this.vmName = 'EduTime-RHCSA-Lab';
    this.status = 'stopped';
    this.activeZstPath = '';
    this.activeDiskPath = '';
    this.activeOverlayPath = '';
    this.activeLabsDir = '';
    this.activeBaseSlug = '';
    this.lastAccel = '';
    this.lastVmError = '';
    this.vmStartedAt = 0;
    this._runtimeInstallPromise = null;
  }

  /**
   * Persistent %LOCALAPPDATA%\EduTime directory — untouched during EduTime.exe NSIS auto-updates!
   */
  getLocalEduTimeDir() {
    if (process.platform === 'win32') {
      const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      return path.join(localApp, 'EduTime');
    }
    return path.join(os.homedir(), '.edutime');
  }

  getRuntimeDir() {
    return path.join(this.getLocalEduTimeDir(), 'runtime');
  }

  getImagesDir() {
    return path.join(this.getLocalEduTimeDir(), 'images');
  }

  getPacksDir(_userDataDir) {
    return this.getImagesDir();
  }

  getSessionsDir(_userDataDir) {
    return path.join(this.getLocalEduTimeDir(), 'sessions');
  }

  _getAllSearchDirs(userDataDir) {
    const dirs = [
      this.getImagesDir(),
      path.join(this.getLocalEduTimeDir(), 'packs'),
      path.join(this.getLocalEduTimeDir(), 'labs'),
      userDataDir ? path.join(String(userDataDir), 'images') : '',
      userDataDir ? path.join(String(userDataDir), 'packs') : '',
      userDataDir ? path.join(String(userDataDir), 'labs') : ''
    ];
    const roots = [];
    if (userDataDir) roots.push(path.dirname(String(userDataDir)));
    if (process.env.APPDATA) roots.push(process.env.APPDATA);
    if (process.env.LOCALAPPDATA) roots.push(process.env.LOCALAPPDATA);
    for (const root of [...new Set(roots.filter(Boolean))]) {
      dirs.push(path.join(root, 'EduTimeLab', 'packs'));
      dirs.push(path.join(root, 'EduTimeLab', 'labs'));
      dirs.push(path.join(root, 'EduTimeLab', 'images'));
      dirs.push(path.join(root, 'EduTime', 'packs'));
      dirs.push(path.join(root, 'EduTime', 'labs'));
      dirs.push(path.join(root, 'EduTime', 'images'));
      dirs.push(path.join(root, 'EduTime Demo', 'packs'));
    }
    try {
      const home = os.homedir();
      if (home) {
        dirs.push(path.join(home, 'Downloads'));
        dirs.push(path.join(home, 'Desktop'));
      }
    } catch (_) {}
    return [...new Set(dirs.filter(Boolean))];
  }

  _getCandidateBaseNames(examId, meta) {
    const names = [meta.slug, meta.id];
    const norm = String(examId || '').toLowerCase().trim();
    if (norm) names.push(norm);
    if (meta.slug === 'exam-tasks-rhcsa') {
      names.push('rhcsa-tasks', 'tasks-rhcsa', 'rhcsa-exam-tasks');
    } else if (meta.slug === 'exam-tasks-k8s') {
      names.push('k8s-tasks', 'tasks-k8s', 'cka-tasks', 'docker-tasks');
    } else if (meta.slug && meta.slug.startsWith('rhcsa-exam')) {
      names.push(meta.slug.replace('rhcsa-exam', 'rhcsa-'));
    }
    return [...new Set(names.filter(Boolean))];
  }

  findInstalledBaseDisk(examId, userDataDir) {
    const meta = resolvePackMeta(examId);
    const baseNames = this._getCandidateBaseNames(examId, meta);
    for (const dir of this._getAllSearchDirs(userDataDir)) {
      for (const name of baseNames) {
        for (const candidate of [
          path.join(dir, `${name}.qcow2`),
          path.join(dir, name, `${name}.qcow2`),
          path.join(dir, name, 'disk.qcow2')
        ]) {
          try {
            if (fs.existsSync(candidate) && fs.statSync(candidate).size > 50 * 1024 * 1024) {
              return candidate;
            }
          } catch (_) {}
        }
      }
    }
    return '';
  }

  findLocalZstArchive(examId, userDataDir) {
    const meta = resolvePackMeta(examId);
    const baseNames = this._getCandidateBaseNames(examId, meta);
    for (const dir of this._getAllSearchDirs(userDataDir)) {
      for (const name of baseNames) {
        for (const candidate of [
          path.join(dir, `${name}.qcow2.zst`),
          path.join(dir, name, `${name}.qcow2.zst`)
        ]) {
          try {
            if (fs.existsSync(candidate) && fs.statSync(candidate).size > 50 * 1024 * 1024) {
              return candidate;
            }
          } catch (_) {}
        }
      }
    }
    return '';
  }

  listPacksStatus(userDataDir) {
    return PACK_REGISTRY.map((p) => {
      const diskPath = this.findInstalledBaseDisk(p.id, userDataDir);
      const localZstPath = !diskPath ? this.findLocalZstArchive(p.id, userDataDir) : '';
      let sizeBytes = 0;
      if (diskPath) {
        try { sizeBytes = fs.statSync(diskPath).size; } catch (_) {}
      } else if (localZstPath) {
        try { sizeBytes = fs.statSync(localZstPath).size; } catch (_) {}
      }
      return {
        ...p,
        installed: Boolean(diskPath),
        diskPath,
        localZstPath,
        installedSizeGB: sizeBytes > 0 ? Number((sizeBytes / (1024 ** 3)).toFixed(2)) : 0
      };
    });
  }

  getBundledZstdPath() {
    const rt = this.getRuntimeDir();
    const candidates = [
      path.join(rt, 'zstd.exe'),
      path.join(rt, 'bin', 'zstd.exe'),
      path.join(process.resourcesPath || '', 'bin', 'zstd.exe'),
      path.join(__dirname, 'bin', 'zstd.exe'),
      'C:\\Program Files\\zstd\\zstd.exe'
    ];
    for (const p of candidates) {
      try {
        if (p && fs.existsSync(p) && fs.statSync(p).size > 1024) return p;
      } catch (e) {}
    }
    return '';
  }

  getRuntimeQemuPath() {
    const rt = this.getRuntimeDir();
    const candidates = [
      path.join(rt, 'qemu-system-x86_64.exe'),
      path.join(rt, 'qemu', 'qemu-system-x86_64.exe')
    ];
    for (const p of candidates) {
      try {
        if (p && fs.existsSync(p) && fs.statSync(p).size > 1024) return p;
      } catch (_) {}
    }
    return '';
  }

  getRuntimeMetaPath() {
    return path.join(this.getRuntimeDir(), '.runtime-version.json');
  }

  readInstalledRuntimeMeta() {
    try {
      const p = this.getRuntimeMetaPath();
      if (fs.existsSync(p)) {
        return JSON.parse(fs.readFileSync(p, 'utf8'));
      }
    } catch (_) {}
    return null;
  }

  getRuntimeStatus() {
    const runtimeDir = this.getRuntimeDir();
    const imagesDir = this.getImagesDir();
    const qemuPath = this.getRuntimeQemuPath() || pcCheck.findLocalHypervisorPaths().qemuPath;
    const zstdPath = this.getBundledZstdPath();
    const meta = this.readInstalledRuntimeMeta();
    const installed = Boolean(qemuPath && zstdPath);
    return {
      installed,
      ready: installed,
      version: meta?.version || (installed ? FALLBACK_RUNTIME_MANIFEST.version : ''),
      sha256: meta?.sha256 || '',
      runtimeDir,
      imagesDir,
      qemuPath,
      zstdPath,
      expectedSizeMB: Math.round((FALLBACK_RUNTIME_MANIFEST.size / (1024 * 1024)) * 10) / 10
    };
  }

  async fetchRuntimeManifest() {
    try {
      const remote = await fetchJson(RUNTIME_MANIFEST_URL, 6000);
      if (remote && remote.url && remote.sha256) {
        return {
          version: String(remote.version || FALLBACK_RUNTIME_MANIFEST.version),
          url: String(remote.url),
          filename: String(remote.filename || 'runtime-win64-v1.zip'),
          size: Number(remote.size || FALLBACK_RUNTIME_MANIFEST.size),
          sha256: String(remote.sha256).toLowerCase()
        };
      }
    } catch (_) {}
    return { ...FALLBACK_RUNTIME_MANIFEST };
  }

  async _extractZip(zipPath, targetDir) {
    fs.mkdirSync(targetDir, { recursive: true });
    // Prefer built-in Windows 10/11 tar.exe (libarchive handles .zip quickly)
    try {
      await new Promise((resolve, reject) => {
        execFile('tar.exe', ['-xf', zipPath, '-C', targetDir], { timeout: 180000, windowsHide: true }, (err, _out, stderr) => {
          if (err) return reject(new Error(stderr || err.message));
          resolve();
        });
      });
      return;
    } catch (_) {}

    // Fallback to PowerShell Expand-Archive
    await new Promise((resolve, reject) => {
      const cmd = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${targetDir.replace(/'/g, "''")}' -Force`;
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd],
        { timeout: 240000, windowsHide: true },
        (err, _out, stderr) => {
          if (err) return reject(new Error(stderr || err.message));
          resolve();
        }
      );
    });
  }

  async ensureRuntimeInstalled(onStatus) {
    if (this._runtimeInstallPromise) {
      return this._runtimeInstallPromise;
    }
    this._runtimeInstallPromise = this._doEnsureRuntimeInstalled(onStatus).finally(() => {
      this._runtimeInstallPromise = null;
    });
    return this._runtimeInstallPromise;
  }

  async _doEnsureRuntimeInstalled(onStatus) {
    const runtimeDir = this.getRuntimeDir();
    const localRoot = this.getLocalEduTimeDir();
    fs.mkdirSync(localRoot, { recursive: true });
    fs.mkdirSync(this.getImagesDir(), { recursive: true });

    const emit = (payload) => {
      if (typeof onStatus === 'function') {
        try { onStatus(payload); } catch (_) {}
      }
    };

    const existingQemu = this.getRuntimeQemuPath();
    const existingZstd = this.getBundledZstdPath();
    const installedMeta = this.readInstalledRuntimeMeta();

    let manifest = null;
    try {
      manifest = await fetchJson(RUNTIME_MANIFEST_URL, 5000);
    } catch (_) {}

    if (existingQemu && existingZstd) {
      // Offline or no remote manifest update -> reuse local runtime immediately
      if (!manifest || !manifest.version) {
        return {
          ready: true,
          source: 'offline-cached',
          version: installedMeta?.version || FALLBACK_RUNTIME_MANIFEST.version,
          runtimeDir,
          qemuPath: existingQemu,
          zstdPath: existingZstd
        };
      }
      const remoteVer = String(manifest.version);
      const remoteSha = String(manifest.sha256 || '').toLowerCase();
      if (
        installedMeta &&
        installedMeta.version === remoteVer &&
        (!remoteSha || String(installedMeta.sha256 || '').toLowerCase() === remoteSha)
      ) {
        return {
          ready: true,
          source: 'cached',
          version: remoteVer,
          runtimeDir,
          qemuPath: existingQemu,
          zstdPath: existingZstd
        };
      }
    }

    if (process.platform !== 'win32') {
      return { ready: false, runtimeDir, qemuPath: '', zstdPath: '', reason: 'Yalnız Windows mühitində runtime endirilir' };
    }

    const activeManifest = (manifest && manifest.url) ? manifest : { ...FALLBACK_RUNTIME_MANIFEST };
    const zipName = activeManifest.filename || 'runtime-win64-v1.zip';
    const zipDest = path.join(localRoot, zipName);
    const stagingDir = path.join(localRoot, 'runtime.tmp');

    emit({
      status: 'downloading',
      phase: 'downloading_runtime',
      percent: 0,
      totalBytes: activeManifest.size || 0,
      downloadedBytes: 0,
      message: 'Lab mühərriki (QEMU + zstd) endirilir...'
    });

    // If previous complete zip exists and matches SHA-256, reuse it directly
    let needDownload = true;
    if (fs.existsSync(zipDest) && activeManifest.sha256) {
      try {
        const preSha = await sha256File(zipDest);
        if (preSha.toLowerCase() === String(activeManifest.sha256).toLowerCase()) {
          needDownload = false;
        } else {
          this.safeUnlink(zipDest);
        }
      } catch (_) {}
    }

    if (needDownload) {
      const dlRes = await MultiThreadDownloader.start(
        { url: activeManifest.url, destPath: zipDest, threads: 8, diskHeadroomBytes: 256 * 1024 * 1024 },
        (p) => {
          emit({
            status: p.status === 'error' ? 'error' : 'downloading',
            phase: 'downloading_runtime',
            percent: p.percent || 0,
            downloadedBytes: p.downloadedBytes || 0,
            totalBytes: p.totalBytes || activeManifest.size || 0,
            speedMBps: p.speedMBps || 0,
            etaSeconds: p.etaSeconds ?? null,
            activeThreads: p.activeThreads || 0,
            message: `QEMU + zstd runtime endirilir: ${p.percent || 0}%`,
            error: p.error || ''
          });
        }
      );
      if (dlRes.status !== 'completed' || !fs.existsSync(zipDest)) {
        throw new Error(dlRes.error || 'Runtime arxivi endirilə bilmədi.');
      }
    }

    // Verify SHA-256 before extraction
    if (activeManifest.sha256) {
      emit({
        status: 'unpacking',
        phase: 'verifying_runtime',
        percent: 96,
        message: 'Runtime SHA-256 təhlükəsizlik yoxlaması aparılır...'
      });
      const actualSha = await sha256File(zipDest);
      if (actualSha.toLowerCase() !== String(activeManifest.sha256).toLowerCase()) {
        MultiThreadDownloader.cleanupFiles(zipDest);
        throw new Error('Runtime faylının SHA-256 imzası uyğun gəlmədi (fayl zədələnib). Yenidən cəhd edin.');
      }
    }

    emit({
      status: 'unpacking',
      phase: 'extracting_runtime',
      percent: 98,
      message: 'QEMU + zstd %LOCALAPPDATA%\\EduTime\\runtime qovluğuna çıxarılır...'
    });

    try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
    await this._extractZip(zipDest, stagingDir);

    const stagedQemu = path.join(stagingDir, 'qemu-system-x86_64.exe');
    const stagedZstd = path.join(stagingDir, 'zstd.exe');
    if (!fs.existsSync(stagedQemu) || !fs.existsSync(stagedZstd)) {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
      throw new Error('Runtime arxivində qemu-system-x86_64.exe və ya zstd.exe tapılmadı.');
    }

    // Replace runtime directory cleanly
    const backupDir = path.join(localRoot, 'runtime.old');
    try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch (_) {}
    if (fs.existsSync(runtimeDir)) {
      try {
        fs.renameSync(runtimeDir, backupDir);
      } catch (_) {
        fs.rmSync(runtimeDir, { recursive: true, force: true });
      }
    }
    fs.renameSync(stagingDir, runtimeDir);
    try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch (_) {}

    const metaRecord = {
      version: activeManifest.version || '1.0.0',
      sha256: activeManifest.sha256 || '',
      size: activeManifest.size || 0,
      installedAt: new Date().toISOString()
    };
    try {
      fs.writeFileSync(this.getRuntimeMetaPath(), JSON.stringify(metaRecord, null, 2), 'utf8');
    } catch (_) {}

    MultiThreadDownloader.cleanupFiles(zipDest);

    emit({
      status: 'completed',
      phase: 'runtime_ready',
      percent: 100,
      message: 'QEMU + zstd runtime hazırdır!'
    });

    return {
      ready: true,
      source: 'downloaded',
      version: metaRecord.version,
      runtimeDir,
      qemuPath: path.join(runtimeDir, 'qemu-system-x86_64.exe'),
      zstdPath: path.join(runtimeDir, 'zstd.exe')
    };
  }

  async ensureQemuInstalled(_userDataDir, onStatus) {
    return this.ensureRuntimeInstalled(onStatus);
  }

  async unpackZstToPack({ zstPath, examId, userDataDir, onProgress }) {
    if (!this.getBundledZstdPath()) {
      await this.ensureRuntimeInstalled(onProgress);
    }
    const meta = resolvePackMeta(examId);
    const imagesDir = this.getImagesDir();
    fs.mkdirSync(imagesDir, { recursive: true });
    const targetDisk = path.join(imagesDir, `${meta.slug}.qcow2`);
    const tmpDisk = path.join(imagesDir, `${meta.slug}.qcow2.unpacking`);
    const zstSource = zstPath || this.findLocalZstArchive(examId, userDataDir);

    if (fs.existsSync(targetDisk) && fs.statSync(targetDisk).size > 50 * 1024 * 1024 && (!zstSource || !fs.existsSync(zstSource))) {
      return { ok: true, diskPath: targetDisk, slug: meta.slug };
    }
    if (!zstSource || !fs.existsSync(zstSource)) {
      throw new Error('Arxiv faylı tapılmadı: ' + (zstSource || meta.slug));
    }

    this.safeUnlink(tmpDisk);

    try {
      await this.decompressZst(zstSource, tmpDisk, '--long=29', onProgress);
    } catch (err) {
      this.safeUnlink(tmpDisk);
      await this.decompressZst(zstSource, tmpDisk, '', onProgress);
    }

    if (!fs.existsSync(tmpDisk) || fs.statSync(tmpDisk).size < 50 * 1024 * 1024) {
      this.safeUnlink(tmpDisk);
      throw new Error('Çıxarılan VM diski yarımçıq və ya boşdur.');
    }

    if (fs.existsSync(targetDisk)) this.safeUnlink(targetDisk);
    fs.renameSync(tmpDisk, targetDisk);

    const inOwnImages = path.resolve(zstSource).startsWith(path.resolve(imagesDir));
    if (inOwnImages) {
      this.safeUnlink(zstSource);
      this.safeUnlink(`${zstSource}.part`);
      this.safeUnlink(`${zstSource}.meta.json`);
    }

    return { ok: true, diskPath: targetDisk, slug: meta.slug };
  }

  async importLocalPack({ filePath, examId, userDataDir, onProgress }) {
    const src = String(filePath || '').trim();
    if (!src || !fs.existsSync(src)) {
      throw new Error('Seçilən fayl tapılmadı.');
    }
    const meta = resolvePackMeta(examId);
    const imagesDir = this.getImagesDir();
    fs.mkdirSync(imagesDir, { recursive: true });
    const targetDisk = path.join(imagesDir, `${meta.slug}.qcow2`);

    if (src.toLowerCase().endsWith('.zst')) {
      return this.unpackZstToPack({ zstPath: src, examId: meta.id, userDataDir, onProgress });
    }

    if (src.toLowerCase().endsWith('.qcow2') || src.toLowerCase().endsWith('.raw')) {
      if (typeof onProgress === 'function') {
        onProgress({ status: 'unpacking', phase: 'unpacking', percent: 95, message: 'Lokal disk faylı kopyalanır...' });
      }
      const tmpCopy = `${targetDisk}.copying`;
      await fs.promises.copyFile(src, tmpCopy);
      if (fs.existsSync(targetDisk)) this.safeUnlink(targetDisk);
      fs.renameSync(tmpCopy, targetDisk);
      return { ok: true, diskPath: targetDisk, slug: meta.slug };
    }

    throw new Error('Yalnız .qcow2.zst və ya .qcow2 faylları dəstəklənir.');
  }

  async deletePack(examId, userDataDir) {
    const meta = resolvePackMeta(examId);
    const imagesDir = this.getImagesDir();
    const legacyPacksDir = userDataDir ? path.join(String(userDataDir), 'packs') : '';
    const legacyLabsDir = userDataDir ? path.join(String(userDataDir), 'labs') : '';
    const dirs = [imagesDir, legacyPacksDir, legacyLabsDir].filter(Boolean);
    const targets = [];
    for (const d of dirs) {
      targets.push(
        path.join(d, `${meta.slug}.qcow2`),
        path.join(d, `${meta.slug}.qcow2.unpacking`),
        path.join(d, `${meta.slug}.qcow2.zst`),
        path.join(d, `${meta.slug}.qcow2.zst.part`),
        path.join(d, `${meta.slug}.qcow2.zst.meta.json`)
      );
    }
    let deleted = 0;
    for (const t of targets) {
      if (this.safeUnlink(t)) deleted++;
    }
    return { ok: true, deleted };
  }

  createSessionOverlay(qemuPath, baseDiskPath, userDataDir) {
    const qemuDir = path.dirname(qemuPath);
    const qemuImg = path.join(qemuDir, process.platform === 'win32' ? 'qemu-img.exe' : 'qemu-img');
    if (!fs.existsSync(qemuImg)) return '';
    const sessDir = this.getSessionsDir(userDataDir);
    fs.mkdirSync(sessDir, { recursive: true });
    const overlayPath = path.join(sessDir, `sess_${Date.now().toString(36)}.qcow2`);
    return new Promise((resolve) => {
      execFile(
        qemuImg,
        ['create', '-f', 'qcow2', '-F', 'qcow2', '-b', baseDiskPath, overlayPath],
        { timeout: 20000, windowsHide: true },
        (err) => {
          if (err || !fs.existsSync(overlayPath)) resolve('');
          else resolve(overlayPath);
        }
      );
    });
  }

  decompressZst(zstPath, outPath, longFlag = '--long=29', onProgress = null) {
    return new Promise((resolve, reject) => {
      const zstdExe = this.getBundledZstdPath();
      if (!zstdExe) {
        return reject(new Error('zstd.exe tapılmadı (%LOCALAPPDATA%\\EduTime\\runtime\\zstd.exe)'));
      }
      let zstBytes = 0;
      try { zstBytes = fs.statSync(zstPath).size; } catch (_) {}

      const args = ['-d', '-T0'];
      if (longFlag) args.push(longFlag);
      args.push('-f', zstPath, '-o', outPath);

      const child = spawn(zstdExe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let stderrTail = '';
      let settled = false;

      if (child.stderr) {
        child.stderr.on('data', (buf) => {
          stderrTail = (stderrTail + buf.toString('utf8')).slice(-1000);
        });
      }

      const pollTimer = setInterval(() => {
        if (settled) return;
        let outBytes = 0;
        try {
          if (fs.existsSync(outPath)) outBytes = fs.statSync(outPath).size;
        } catch (_) {}
        if (typeof onProgress === 'function') {
          const outGB = (outBytes / (1024 ** 3)).toFixed(2);
          const zstGB = zstBytes > 0 ? (zstBytes / (1024 ** 3)).toFixed(2) : '?';
          onProgress({
            status: 'unpacking',
            phase: 'unpacking',
            percent: 99,
            extractedBytes: outBytes,
            message: `Arxiv açılır (${outGB} GB çıxarıldı / ${zstGB} GB arxivdən)...`
          });
        }
      }, 600);

      const killTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          clearInterval(pollTimer);
          try { child.kill('SIGKILL'); } catch (_) {}
          reject(new Error('Arxiv açılması zaman aşımına düşdü (45 dəq).'));
        }
      }, 2700000);

      child.once('error', (err) => {
        if (settled) return;
        settled = true;
        clearInterval(pollTimer);
        clearTimeout(killTimer);
        reject(err);
      });

      child.once('exit', (code) => {
        if (settled) return;
        settled = true;
        clearInterval(pollTimer);
        clearTimeout(killTimer);
        if (code !== 0) {
          return reject(new Error(stderrTail.trim() || `zstd çıxış kodu: ${code}`));
        }
        resolve(outPath);
      });
    });
  }

  safeUnlink(filePath) {
    if (!filePath) return false;
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        return true;
      }
    } catch (e) {}
    return false;
  }

  async waitAndUnlink(filePath, maxAttempts = 12, intervalMs = 400) {
    if (!filePath) return;
    for (let i = 0; i < maxAttempts; i++) {
      if (!fs.existsSync(filePath)) return;
      if (this.safeUnlink(filePath)) return;
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  _spawnQemu(qemuPath, diskPath, ramMb, cpus, accelMode) {
    const accelArgs = accelMode === 'whpx'
      ? ['-accel', 'whpx,kernel-irqchip=off']
      : ['-accel', 'tcg,thread=multi', '-cpu', 'qemu64'];

    const args = [
      '-machine', 'pc',
      '-m', String(ramMb),
      '-smp', String(cpus),
      ...accelArgs,
      '-drive', `file=${diskPath},format=${diskPath.endsWith('.qcow2') ? 'qcow2' : 'raw'},if=virtio`,
      '-netdev', 'user,id=net0,hostfwd=tcp:127.0.0.1:2222-:22,hostfwd=tcp:127.0.0.1:5055-:5055,hostfwd=tcp:127.0.0.1:5056-:5056,hostfwd=tcp:127.0.0.1:8088-:80,hostfwd=tcp:127.0.0.1:9095-:9095,hostfwd=tcp:127.0.0.1:6080-:6080,hostfwd=tcp:127.0.0.1:6081-:6081',
      '-device', 'virtio-net-pci,netdev=net0',
      '-display', 'none',
      '-serial', 'none'
    ];

    this.lastVmError = '';
    return new Promise((resolve, reject) => {
      const child = spawn(qemuPath, args, {
        detached: false,
        windowsHide: true,
        cwd: path.dirname(qemuPath),
        stdio: ['ignore', 'ignore', 'pipe']
      });
      let stderrTail = '';
      let settled = false;

      if (child.stderr) {
        child.stderr.on('data', (buf) => {
          stderrTail = (stderrTail + buf.toString('utf8')).slice(-800);
        });
      }

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(child);
        }
      }, 2800);

      child.once('error', (err) => {
        clearTimeout(timer);
        this.lastVmError = err.message || 'QEMU işə düşmədi';
        if (!settled) {
          settled = true;
          reject(err);
        } else {
          this.status = 'stopped';
          this.vmProcess = null;
        }
      });

      child.once('exit', (code) => {
        clearTimeout(timer);
        const msg = stderrTail.trim() || `QEMU dayandı (exit code ${code})`;
        if (!settled) {
          settled = true;
          reject(new Error(msg));
        } else {
          if (this.status === 'running') {
            this.lastVmError = msg;
          }
          this.status = 'stopped';
          this.vmProcess = null;
        }
      });
    });
  }

  getVmStatus() {
    return {
      status: this.status,
      vmType: this.vmType,
      activeBaseSlug: this.activeBaseSlug || '',
      alive: Boolean(this.vmProcess && !this.vmProcess.killed),
      accel: this.lastAccel,
      uptimeSec: this.vmStartedAt ? Math.floor((Date.now() - this.vmStartedAt) / 1000) : 0,
      lastError: this.lastVmError
    };
  }

  async prepareAndStartLab(options = {}) {
    const userDataDir = String(options.userDataDir || '');
    const examId = String(options.examId || 'rhcsa-1');
    const meta = resolvePackMeta(examId);

    // Ensure on-demand runtime (QEMU + zstd) exists in %LOCALAPPDATA%\EduTime\runtime\
    const rt = await this.ensureRuntimeInstalled(options.onProgress);
    const qemuPath = rt.qemuPath || pcCheck.findLocalHypervisorPaths(userDataDir).qemuPath;
    if (!qemuPath) {
      throw new Error('QEMU mühərriki quraşdırıla bilmədi. İnternet bağlantısını yoxlayın.');
    }

    // If same pack QEMU VM is already running, reuse it immediately
    if (this.vmProcess && !this.vmProcess.killed && this.activeBaseSlug === meta.slug && !options.forceRestart) {
      const isTasks = meta.slug.includes('exam-tasks') || Boolean(meta.practiceMode);
      return {
        started: true,
        reused: true,
        engine: `qemu-${this.lastAccel || 'whpx'}`,
        accel: this.lastAccel || 'whpx',
        sshPort: 2222,
        webPort: isTasks ? 5055 : 9095,
        webUrl: isTasks ? 'http://127.0.0.1:5055' : 'http://127.0.0.1:9095',
        fallbackWebUrl: 'http://127.0.0.1:8088',
        diskPath: this.activeDiskPath
      };
    }

    if (this.vmProcess) {
      await this.stopLab({ wipeFiles: true, sessionsDir: this.getSessionsDir(userDataDir) });
    }

    let imagePath = String(options.imagePath || '');
    if (!imagePath || !fs.existsSync(imagePath)) {
      const installed = this.findInstalledBaseDisk(examId, userDataDir);
      if (installed) imagePath = installed;
    }
    if (!imagePath || !fs.existsSync(imagePath)) {
      const zstCandidate = this.findLocalZstArchive(examId, userDataDir);
      if (zstCandidate) imagePath = zstCandidate;
    }

    const lowerImg = (imagePath || meta.slug).toLowerCase();
    let defaultRamMb = os.totalmem() >= 10 * (1024 ** 3) ? 4096 : 3072;
    if (lowerImg.includes('exam-tasks-k8s')) {
      defaultRamMb = os.totalmem() >= 8 * (1024 ** 3) ? 3072 : 2560;
    } else if (lowerImg.includes('exam-tasks-rhcsa')) {
      defaultRamMb = 2048;
    }
    const ramMb = Number(options.ramMb || defaultRamMb);
    const cpus = Number(options.cpus || 2);

    this.activeZstPath = imagePath.endsWith('.zst') ? imagePath : '';
    this.activeLabsDir = this.getSessionsDir(userDataDir);

    let baseDiskPath = imagePath;
    if (imagePath && imagePath.endsWith('.zst') && fs.existsSync(imagePath)) {
      this.status = 'decompressing';
      const unpacked = await this.unpackZstToPack({ zstPath: imagePath, examId, userDataDir, onProgress: options.onProgress });
      baseDiskPath = unpacked.diskPath;
    }

    if (!baseDiskPath || !fs.existsSync(baseDiskPath)) {
      throw new Error('Lab / imtahan disk faylı tapılmadı. Əvvəlcə paketi yükləyin və ya hazır faylı seçin.');
    }

    let bootDiskPath = baseDiskPath;
    this.activeOverlayPath = '';
    if (baseDiskPath.endsWith('.qcow2')) {
      const overlay = await this.createSessionOverlay(qemuPath, baseDiskPath, userDataDir);
      if (overlay) {
        bootDiskPath = overlay;
        this.activeOverlayPath = overlay;
      }
    }
    this.activeDiskPath = bootDiskPath;
    this.activeBaseSlug = meta.slug;

    this.vmType = 'qemu';
    this.status = 'running';
    this.vmStartedAt = Date.now();
    try {
      this.vmProcess = await this._spawnQemu(qemuPath, bootDiskPath, ramMb, cpus, 'whpx');
      this.lastAccel = 'whpx';
    } catch (whpxErr) {
      this.vmProcess = await this._spawnQemu(qemuPath, bootDiskPath, ramMb, cpus, 'tcg');
      this.lastAccel = 'tcg';
    }

    const isTasks = lowerImg.includes('exam-tasks') || Boolean(meta.practiceMode);
    return {
      started: true,
      engine: `qemu-${this.lastAccel}`,
      accel: this.lastAccel,
      sshPort: 2222,
      webPort: isTasks ? 5055 : 9095,
      webUrl: isTasks ? 'http://127.0.0.1:5055' : 'http://127.0.0.1:9095',
      fallbackWebUrl: 'http://127.0.0.1:8088',
      diskPath: bootDiskPath
    };
  }

  checkWebReady(ports = [9095, 5055, 8088]) {
    return new Promise(async (resolve) => {
      if (this.vmType === 'qemu' && !this.vmProcess) {
        return resolve({
          ready: false,
          crashed: true,
          error: this.lastVmError || 'QEMU virtual maşını gözlənilmədən dayandı.'
        });
      }
      for (const port of ports) {
        const probePath = port === 5055 ? '/health' : '/';
        const ok = await new Promise((res) => {
          const req = http.get(`http://127.0.0.1:${port}${probePath}`, { timeout: 2000 }, (resp) => {
            let body = '';
            resp.on('data', (c) => { body += c.toString('utf8'); });
            resp.on('end', () => {
              if (port === 5055) {
                try {
                  const j = JSON.parse(body);
                  return res(Boolean(j && j.ok && (j.track !== 'k8s' || j.k8sReady)));
                } catch (_) {
                  return res(false);
                }
              }
              res(resp.statusCode >= 200 && resp.statusCode < 500);
            });
          });
          req.on('timeout', () => { req.destroy(); res(false); });
          req.on('error', () => res(false));
        });
        if (ok) {
          return resolve({
            ready: true,
            port,
            url: `http://127.0.0.1:${port}`,
            accel: this.lastAccel,
            activeBaseSlug: this.activeBaseSlug || ''
          });
        }
      }
      resolve({
        ready: false,
        crashed: false,
        accel: this.lastAccel,
        activeBaseSlug: this.activeBaseSlug || '',
        uptimeSec: this.vmStartedAt ? Math.floor((Date.now() - this.vmStartedAt) / 1000) : 0,
        url: ''
      });
    });
  }

  async wipeLabArtifacts(explicitDir = '') {
    const targets = new Set();
    if (this.activeOverlayPath) targets.add(this.activeOverlayPath);
    const dirs = [explicitDir, this.activeLabsDir, this.getSessionsDir()].filter(Boolean);
    for (const d of dirs) {
      try {
        if (fs.existsSync(d)) {
          for (const f of fs.readdirSync(d)) {
            if (/\.(qcow2|raw|zst|part|json|ova)$/i.test(f)) {
              targets.add(path.join(d, f));
            }
          }
        }
      } catch (e) {}
    }
    for (const t of targets) {
      await this.waitAndUnlink(t, 12, 350);
    }
    this.activeOverlayPath = '';
    this.activeDiskPath = '';
    this.activeZstPath = '';
    this.activeBaseSlug = '';
    return { wipedCount: targets.size };
  }

  async stopLab(options = {}) {
    this.status = 'stopped';
    this.vmStartedAt = 0;
    const shouldWipe = options.wipeFiles !== false;

    if (this.vmProcess) {
      const pid = this.vmProcess.pid;
      try { this.vmProcess.kill('SIGKILL'); } catch (e) {}
      if (process.platform === 'win32' && pid) {
        await new Promise((res) => {
          execFile('taskkill', ['/F', '/PID', String(pid), '/T'], { windowsHide: true }, () => res());
        });
      }
      this.vmProcess = null;
    }
    this.vmType = null;

    let wiped = { wipedCount: 0 };
    if (shouldWipe) {
      wiped = await this.wipeLabArtifacts(options.sessionsDir || options.labsDir || '');
    }
    return { stopped: true, wiped: shouldWipe, ...wiped };
  }
}

const instance = new LocalLabOrchestrator();
instance.PACK_REGISTRY = PACK_REGISTRY;
instance.resolvePackMeta = resolvePackMeta;
module.exports = instance;
