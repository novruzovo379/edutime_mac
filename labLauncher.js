const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const net = require('net');
const crypto = require('crypto');
const { spawn, execFile, execFileSync } = require('child_process');
const pcCheck = require('./pcCheck');
const MultiThreadDownloader = require('./labDownloader');
const cksPack = require('./cksPack');
const { applyRhcsaChecks } = require('./rhcsaChecks');
const { applyRhcsaFirstStart } = require('./rhcsaStart');
const { selectQemuAcceleration, guestBootFault, bootFallbackReason, qemuForwarding, availableLoopbackPort } = require('./qemuAcceleration');

let CLIENT_VERSION = '3.3.3';
try {
  CLIENT_VERSION = require('./package.json').version || CLIENT_VERSION;
} catch (_) {}

const RUNTIME_MANIFEST_URL = 'https://cdn.edutime.az/labs/runtime-manifest.json';
const MACOS_RUNTIME_MANIFEST_URL = 'https://cdn.edutime.az/labs/runtime-macos-arm64.json';
const FALLBACK_MACOS_RUNTIME_MANIFEST = {
  version: '1.0.0',
  arch: 'arm64',
  url: 'https://cdn.edutime.az/labs/runtime-macos-arm64-v1.zip',
  filename: 'runtime-macos-arm64-v1.zip',
  size: 33620843,
  sha256: 'b7b799d4e3c92eab48640726d2c8d302b29563479c7b100508be491d0e39f25b',
  files: ['bin/qemu-system-x86_64', 'bin/qemu-system-aarch64', 'bin/qemu-img', 'bin/zstd']
};
const FALLBACK_RUNTIME_MANIFEST = {
  version: '1.0.0',
  url: 'https://cdn.edutime.az/labs/runtime-win64-v1.zip',
  filename: 'runtime-win64-v1.zip',
  size: 50580497,
  sha256: '6ce1362aefcca7c63ada469ae5996956974f7b91cab50087784461d03e52ea56',
  python: {
    version: '1.0.0',
    url: 'https://cdn.edutime.az/labs/python-win64-v1.zip',
    filename: 'python-win64-v1.zip',
    size: 18642751,
    sha256: '0f0bebd0d2f582338e301dd7f6faf2c57e479564c10a44ce61f78a2c37124bfb'
  }
};

const WHPX_BUNDLE_PORTS = [9095, 6080, 6081, 14001, 14002, 14100, 14201, 14202, 18080, 18443, 2201, 2202, 2211, 2212, 2213, 2214, 2215];
const K8S_MOCK_IDS = ['cks-exam', 'cka-exam', 'ckad-exam'];

// Paket arxivinin SHA-256 yoxlaması məcburi olan platformalar.
// Windows-un hazırkı davranışı dəyişməsin deyə 'win32' siyahıda yoxdur; açmaq üçün əlavə etmək kifayətdir.
const PACK_SHA256_PLATFORMS = ['darwin'];

const PACK_REGISTRY = [
  {
    id: 'rhcsa-1',
    slug: 'rhcsa-exam1',
    group: 'rhcsa-mocks',
    format: 'whpx-bundle',
    installDirName: 'rhcsa-exam1-whpx',
    title: 'RHCSA Sınaq İmtahanı 1',
    desc: 'Real EX200 Sınaq 1 (node1 + node2 WHPX · 3 Saat)',
    sizeLabel: '2.35 GB',
    url: 'https://cdn.edutime.az/labs/rhcsa-exam1-whpx.tar.zst',
    arm64Url: 'https://cdn.edutime.az/mac/labs/rhcsa-exam1-arm64-v1.tar.zst',
    arm64UnpackedSizeBytes: 2502049792,
    arm64ImageVersion: 'arm64-v1',
    arm64InstallDirName: 'rhcsa-exam1-arm64',
    arm64Desc: 'Real EX200 Sınaq 1 (node1 + node2 · Apple Silicon · 3 Saat)',
    arm64SizeLabel: '0.67 GB',
    arm64ArchiveSizeBytes: 721072622,
    arm64ArchiveSha256: '19DC743EAB1D18E755AEB8A83B4B254427480A88F171B10218881616521EE498',
    practiceMode: false
  },
  {
    id: 'rhcsa-2',
    slug: 'rhcsa-exam2',
    group: 'rhcsa-mocks',
    format: 'whpx-bundle',
    installDirName: 'rhcsa-exam2-whpx',
    title: 'RHCSA Sınaq İmtahanı 2',
    desc: 'Real EX200 Sınaq 2 (node1 + node2 WHPX · 3 Saat)',
    sizeLabel: '2.46 GB',
    url: 'https://cdn.edutime.az/labs/rhcsa-exam2-whpx.tar.zst',
    arm64Url: 'https://cdn.edutime.az/mac/labs/rhcsa-exam2-arm64-v1.tar.zst',
    arm64UnpackedSizeBytes: 2502049792,
    arm64ImageVersion: 'arm64-v1',
    arm64InstallDirName: 'rhcsa-exam2-arm64',
    arm64Desc: 'Real EX200 Sınaq 2 (node1 + node2 · Apple Silicon · 3 Saat)',
    arm64SizeLabel: '0.68 GB',
    arm64ArchiveSizeBytes: 733424186,
    arm64ArchiveSha256: '7D23ABC0542F3D4D42F2CCA5600D9F7BE8F8EB8DBA1DFC90F3FCFBFCAD204A6F',
    practiceMode: false
  },
  {
    id: 'rhcsa-3',
    slug: 'rhcsa-exam3',
    group: 'rhcsa-mocks',
    format: 'whpx-bundle',
    installDirName: 'rhcsa-exam3-whpx',
    title: 'RHCSA Sınaq İmtahanı 3',
    desc: 'Real EX200 Sınaq 3 (node1 + node2 WHPX · 3 Saat)',
    sizeLabel: '1.64 GB',
    url: 'https://cdn.edutime.az/labs/rhcsa-exam3-whpx.tar.zst',
    arm64Url: 'https://cdn.edutime.az/mac/labs/rhcsa-exam3-arm64-v1.tar.zst',
    arm64UnpackedSizeBytes: 2502049792,
    arm64ImageVersion: 'arm64-v1',
    arm64InstallDirName: 'rhcsa-exam3-arm64',
    arm64Desc: 'Real EX200 Sınaq 3 (node1 + node2 · Apple Silicon · 3 Saat)',
    arm64SizeLabel: '0.67 GB',
    arm64ArchiveSizeBytes: 721170139,
    arm64ArchiveSha256: 'C6098E7B97CE7BB48B6ECD380642CD4CFF18511C0DC79DC8CE66EBC894E8EC21',
    practiceMode: false
  },
  {
    id: 'exam-tasks-rhcsa',
    slug: 'exam-tasks-rhcsa-tools-v7',
    overlayVersion: 'tools-v7',
    group: 'labs',
    title: 'RHCSA Exam Tasks (1–17)',
    desc: 'Rocky Linux 9 · 17 Modul / 400 Sual (Avtomatik Yoxlama)',
    sizeLabel: '1.18 GB',
    url: 'https://cdn.edutime.az/labs/exam-tasks-rhcsa-tools-v7.qcow2.zst',
    imageVersion: 'tools-v7',
    archiveSizeBytes: 1266918886,
    archiveSha256: 'F6D75E95F8DA77A4C93EDD74D60012957BB8089D1622DB2DDA7C0849C41A5277',
    arm64Url: 'https://cdn.edutime.az/mac/labs/exam-tasks-rhcsa-arm64-v3.qcow2.zst',
    arm64UnpackedSizeBytes: 4659216384,
    arm64Slug: 'exam-tasks-rhcsa',
    arm64ImageVersion: 'arm64-v3', // nmtui/nmcli, rd.break, VNC konsolu
    arm64Lan: true, // VM1-VM2 şəbəkəsi diskdə sazlanıb (192.168.50.10/20)
    arm64SizeLabel: '1.23 GB',
    arm64ArchiveSizeBytes: 1322797639,
    arm64ArchiveSha256: '8A13BD4C49C3956CE28A46CF21AF30552882DBBBE690E3BAD68BE89C8D4C76F8',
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
    arm64Url: 'https://cdn.edutime.az/mac/labs/exam-tasks-k8s-arm64-v2.qcow2.zst',
    arm64UnpackedSizeBytes: 5619253248,
    arm64ImageVersion: 'arm64-v2', // v1-dən fərqi: k3s açılışda və dərs sıfırlananda boş gözləmir (ilk əmrə qədər ~34 s əvəzinə ~13 s)
    arm64CompatibleImageVersions: ['arm64-v1'],
    arm64SizeLabel: '1.43 GB',
    arm64ArchiveSizeBytes: 1531570713,
    arm64ArchiveSha256: 'FCE53FD40DAAC3F2054B1400841F1B515E46065E2CA42CA563A679E263FF4353',
    practiceMode: true,
    defaultLesson: 'cka-1'
  },
  {
    id: 'cks-exam',
    slug: 'cks-exam-bundled-v4',
    overlayVersion: 'ui-v4',
    group: 'k8s-mocks',
    category: 'mocks',
    title: 'CKS Real Sınaq İmtahanı',
    desc: 'Real CKS hands-on (3-node Kind klasteri · 2 Saat)',
    sizeLabel: '12.89 GB',
    url: cksPack.ARCHIVE_URL,
    arm64Url: 'https://cdn.edutime.az/mac/labs/cks-exam-arm64-v2.qcow2.zst',
    arm64UnpackedSizeBytes: 21181693952,
    arm64ImageVersion: 'arm64-v2',
    arm64Slug: 'cks-exam',
    arm64SizeLabel: '3.14 GB',
    arm64ArchiveSizeBytes: 3368801162,
    arm64ArchiveSha256: '3775CAABBD1BF53CBDCEA6A5945B02EFD016ECAE7AB04DE22049EFB200220304',
    imageFile: 'cks-exam.qcow2',
    ramMb: 6144,
    cpus: 4,
    practiceMode: false
  },
  {
    id: 'cka-exam',
    slug: 'cka-exam',
    overlayVersion: 'ui-v3',
    group: 'k8s-mocks',
    category: 'mocks',
    title: 'CKA Real Sınaq İmtahanı',
    desc: 'Real CKA hands-on (3-node Kind klasteri · 2 Saat)',
    sizeLabel: '12.78 GB',
    url: 'https://cdn.edutime.az/labs/cka-exam.qcow2.zst',
    arm64Url: 'https://cdn.edutime.az/mac/labs/cka-exam-arm64-v2.qcow2.zst',
    arm64UnpackedSizeBytes: 21805596672,
    arm64ImageVersion: 'arm64-v2',
    arm64SizeLabel: '3.28 GB',
    arm64ArchiveSizeBytes: 3520769707,
    arm64ArchiveSha256: '1B13FA98F42E76214E50ACDAE1FC3EA694869E788C106F241EDFC4560BE10E9D',
    archiveSizeBytes: 13720574384,
    archiveSha256: '44CDBEC39759B80B2CE1DA116A175E03F81D369347DC8957176CD928A4337BF9',
    imageFile: 'cka-exam.qcow2',
    imageSizeBytes: 39343554560,
    imageSha256: '29834EC6E61B9AAE5150AFF95CEDF763FD33335209FABF1C948797F8278D69F0',
    ramMb: 6144,
    cpus: 4,
    practiceMode: false
  },
  {
    id: 'ckad-exam',
    slug: 'ckad-exam',
    group: 'k8s-mocks',
    category: 'mocks',
    title: 'CKAD Real Sınaq İmtahanı',
    desc: 'Real CKAD hands-on (1-node K3s klasteri · 2 Saat)',
    sizeLabel: '5.50 GB',
    url: 'https://cdn.edutime.az/labs/ckad-exam.qcow2.zst',
    arm64Url: 'https://cdn.edutime.az/mac/labs/ckad-exam-arm64-v1.qcow2.zst',
    arm64UnpackedSizeBytes: 6157762560,
    arm64ImageVersion: 'arm64-v1',
    arm64SizeLabel: '1.75 GB',
    arm64ArchiveSizeBytes: 1881829039,
    arm64ArchiveSha256: 'AF67C514DE8AB71453B4913D498079ADE190300FCD8627042BE18A4A8E385B1A',
    archiveSizeBytes: 5902960250,
    archiveSha256: '81764AD409D3DE9BE6A5B4959765355410348D8AAFE4007D4D2001057E722E25',
    imageFile: 'ckad-exam.qcow2',
    imageSizeBytes: 16592338944,
    imageSha256: 'F2BCD74AEE2B2012F59C9F09292602FB718CEC07BF6264C1B56B94AF160E2BAB',
    ramMb: 4096,
    cpus: 4,
    practiceMode: false
  },
  {
    id: 'docker',
    slug: 'exam-tasks-k8s',
    group: 'labs',
    title: 'Docker Konteynerləşdirmə (1–3)',
    desc: 'Real Docker Engine CLI Sandbox (3 Modul / 72 Sual)',
    sizeLabel: '1.60 GB',
    url: 'https://cdn.edutime.az/labs/exam-tasks-k8s.qcow2.zst',
    arm64Url: 'https://cdn.edutime.az/mac/labs/exam-tasks-k8s-arm64-v2.qcow2.zst',
    arm64UnpackedSizeBytes: 5619253248,
    arm64ImageVersion: 'arm64-v2', // v1-dən fərqi: k3s açılışda və dərs sıfırlananda boş gözləmir (ilk əmrə qədər ~34 s əvəzinə ~13 s)
    arm64CompatibleImageVersions: ['arm64-v1'],
    arm64SizeLabel: '1.43 GB',
    arm64ArchiveSizeBytes: 1531570713,
    arm64ArchiveSha256: 'FCE53FD40DAAC3F2054B1400841F1B515E46065E2CA42CA563A679E263FF4353',
    practiceMode: true,
    defaultLesson: 'docker-1'
  }
];

function applyHostPackOverrides(pack) {
  if (!pack) return pack;
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return pack;
  if (!pack.arm64Url) {
    // x86 imic Apple Silicon-da işləmir: "Endir" əvəzinə səbəbi göstəririk
    return {
      ...pack,
      hostUnavailable: true,
      hostUnavailableReason: `${pack.title} hələ Mac (Apple Silicon) üçün hazır deyil. Hazır olanda app yeniləməsi ilə açılacaq.`
    };
  }
  return {
    ...pack,
    url: pack.arm64Url,
    archiveName: pack.arm64Url.split('/').pop(),
    imageVersion: pack.arm64ImageVersion || pack.imageVersion,
    sizeLabel: pack.arm64SizeLabel || pack.sizeLabel,
    archiveSizeBytes: pack.arm64ArchiveSizeBytes || 0,
    archiveSha256: pack.arm64ArchiveSha256 || '',
    unpackedSizeBytes: pack.arm64UnpackedSizeBytes || 0,
    // Windows-a aid disk adı/overlay versiyası Mac-da quraşdırılmış paketi köhnəlmiş göstərməsin
    slug: pack.arm64Slug || pack.slug,
    overlayVersion: undefined,
    // Bu versiyalar da işləyir: quraşdırılıbsa, silinmir və yenidən yükləmə tələb olunmur
    compatibleImageVersions: pack.arm64CompatibleImageVersions || [],
    installDirName: pack.arm64InstallDirName || pack.installDirName,
    desc: pack.arm64Desc || pack.desc,
    guestArch: 'arm64'
  };
}

function resolvePackMeta(examId) {
  const norm = String(examId || 'rhcsa-1').toLowerCase().trim();
  const byId = PACK_REGISTRY.find((p) => p.id === norm);
  if (byId) return applyHostPackOverrides(byId);
  if (norm === 'cks' || norm === 'cks-exam' || norm === 'cks-mock-01') {
    return applyHostPackOverrides(PACK_REGISTRY.find((p) => p.id === 'cks-exam'));
  }
  if (norm === 'cka' || norm === 'cka-exam' || norm === 'cka-mock-01') {
    return applyHostPackOverrides(PACK_REGISTRY.find((p) => p.id === 'cka-exam'));
  }
  if (norm === 'ckad' || norm === 'ckad-exam' || norm === 'ckad-mock-01') {
    return applyHostPackOverrides(PACK_REGISTRY.find((p) => p.id === 'ckad-exam'));
  }
  if (norm.startsWith('docker')) return applyHostPackOverrides(PACK_REGISTRY.find((p) => p.id === 'docker'));
  if (norm.startsWith('cka') || norm.startsWith('ckad') || norm.includes('k8s')) {
    return applyHostPackOverrides(PACK_REGISTRY.find((p) => p.id === 'exam-tasks-k8s'));
  }
  if (norm.includes('exam-tasks-rhcsa') || norm.includes('tasks-rhcsa')) {
    return applyHostPackOverrides(PACK_REGISTRY.find((p) => p.id === 'exam-tasks-rhcsa'));
  }
  if (norm.includes('2')) return applyHostPackOverrides(PACK_REGISTRY.find((p) => p.id === 'rhcsa-2'));
  if (norm.includes('3')) return applyHostPackOverrides(PACK_REGISTRY.find((p) => p.id === 'rhcsa-3'));
  return applyHostPackOverrides(PACK_REGISTRY.find((p) => p.id === 'rhcsa-1'));
}

// QEMU hostfwd portunu tuta bilməyəndə stderr belə olur:
//   Could not set up host forwarding rule 'tcp:127.0.0.1:2222-:22'
function parseHostPortConflict(stderrText) {
  const m = /Could not set up host forwarding rule '(?:tcp|udp):[^']*?:(\d+)-/i.exec(String(stderrText || ''));
  return m ? Number(m[1]) : 0;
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
    const req = https.get(targetUrl, { timeout: timeoutMs, headers: { 'User-Agent': `EduTimeDesktop/${CLIENT_VERSION}`, 'Cache-Control': 'no-cache' } }, (res) => {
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

// Mac: VM yaddaşı kompüterin RAM-ına görə seçilir (MB). 8 GB Mac-da macOS-a da yer qalmalıdır.
function macVmRamMb(meta, totalBytes = os.totalmem()) {
  const gb = totalBytes / (1024 ** 3);
  if (!meta) return 3072;
  if (meta.format === 'whpx-bundle') return 2 * 1536;                       // node1 + node2
  if (meta.id === 'cka-exam' || meta.id === 'cks-exam') return gb >= 15 ? 6144 : 5120;
  if (meta.id === 'ckad-exam') return gb >= 15 ? 4096 : 3584;
  if (meta.id === 'exam-tasks-rhcsa') return gb >= 10 ? 3072 : 2560;
  return 3072;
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
    this.activeSessionDir = '';
    this.activeLabsDir = '';
    this.activeBaseSlug = '';
    this.lastAccel = '';
    this.lastVmError = '';
    this.vmStartedAt = 0;
    this._qemuBootPlan = null;
    this._labStartQueue = Promise.resolve();
    this._runtimeInstallPromise = null;
    this._proxyServer = null;
    this._proxyPort = 0;
    this._proxyTargetPort = 0;
    this._envProbeInFlight = false;
    this._envReadyState = null;
    this._logDebug = null;
    this._lastLoggedEnvSig = '';
  }

  setLogger(fn) {
    this._logDebug = typeof fn === 'function' ? fn : null;
  }

  _log(...args) {
    if (this._logDebug) {
      try { this._logDebug('[Lab]', ...args); } catch (_) {}
    }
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
    if (meta.id === 'cks-exam' && meta.guestArch !== 'arm64') return ['cks-exam'];
    // The previous RHCSA image contains an incompatible PTY dependency.
    // Keep its files intact and only discover the repaired package.
    if (meta.id === 'exam-tasks-rhcsa' && meta.overlayVersion) return [meta.slug];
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

  _purgeLegacyRhcsaExam1(userDataDir) {
    if (this._legacyExam1Purged) return;
    this._legacyExam1Purged = true;
    const LEGACY_QCOW2_SIZES = new Set([9764995072, 9777971200, 10907484160, 10921902080]);
    const LEGACY_ZST_SIZES = new Set([3081242720, 2734543291, 2910246694]);
    const baseNames = ['rhcsa-exam1', 'rhcsa-1', 'rhcsa-exam2', 'rhcsa-2', 'rhcsa-exam3', 'rhcsa-3'];
    const homeDir = (() => { try { return os.homedir(); } catch (_) { return ''; } })();
    const localEduDir = path.resolve(this.getLocalEduTimeDir());
    const skipDeleteRoots = [
      homeDir ? path.resolve(path.join(homeDir, 'Downloads')) : '',
      homeDir ? path.resolve(path.join(homeDir, 'Desktop')) : ''
    ].filter(Boolean);

    for (const dir of this._getAllSearchDirs(userDataDir)) {
      const resolvedDir = path.resolve(dir);
      const isUserFolder = skipDeleteRoots.some((r) => resolvedDir === r || resolvedDir.startsWith(r + path.sep));
      const isEduOwned = resolvedDir === localEduDir || resolvedDir.startsWith(localEduDir + path.sep);
      if (isUserFolder) continue;
      for (const name of baseNames) {
        const isExam1 = name === 'rhcsa-exam1' || name === 'rhcsa-1';
        const qcow2Candidates = [
          path.join(dir, `${name}.qcow2`),
          path.join(dir, name, `${name}.qcow2`),
          path.join(dir, name, 'disk.qcow2')
        ];
        for (const p of qcow2Candidates) {
          try {
            if (fs.existsSync(p)) {
              const sz = fs.statSync(p).size;
              if ((isExam1 && LEGACY_QCOW2_SIZES.has(sz)) || (isEduOwned && sz > 500 * 1024 * 1024)) {
                this.safeUnlink(p);
              }
            }
          } catch (_) {}
        }
        const zstCandidates = [
          path.join(dir, `${name}.qcow2.zst`),
          path.join(dir, name, `${name}.qcow2.zst`)
        ];
        for (const p of zstCandidates) {
          try {
            if (fs.existsSync(p)) {
              const sz = fs.statSync(p).size;
              if ((isExam1 && LEGACY_ZST_SIZES.has(sz)) || (isEduOwned && sz > 500 * 1024 * 1024)) {
                this.safeUnlink(p);
                this.safeUnlink(`${p}.part`);
                this.safeUnlink(`${p}.meta.json`);
              }
            }
          } catch (_) {}
        }
      }
    }
  }

  _isWhpxBundleDirValid(bundleDir) {
    if (!bundleDir) return false;
    try {
      const node1 = path.join(bundleDir, 'disks', 'node1.qcow2');
      const node2 = path.join(bundleDir, 'disks', 'node2-base.qcow2');
      const sup = path.join(bundleDir, 'app', 'win_supervisor.py');
      if (!fs.existsSync(node1) || !fs.existsSync(node2) || !fs.existsSync(sup)) return false;
      return fs.statSync(node1).size > 50 * 1024 * 1024 && fs.statSync(node2).size > 50 * 1024 * 1024;
    } catch (_) {
      return false;
    }
  }

  // Paketin içindəki bundle.json: { arch, version, exam }. Windows paketlərində bu fayl yoxdur.
  _readBundleInfo(bundleDir) {
    return this._readJsonSafe(path.join(String(bundleDir || ''), 'bundle.json')) || {};
  }

  _getDirSizeBytes(dirPath) {
    let total = 0;
    const walk = (d) => {
      try {
        for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
          const full = path.join(d, ent.name);
          if (ent.isDirectory()) walk(full);
          else if (ent.isFile()) {
            try { total += fs.statSync(full).size; } catch (_) {}
          }
        }
      } catch (_) {}
    };
    walk(dirPath);
    return total;
  }

  findInstalledWhpxBundle(examId, userDataDir) {
    const meta = resolvePackMeta(examId);
    const isArm = meta.guestArch === 'arm64';
    const dirNames = isArm ? [meta.installDirName] : [
      meta.installDirName,
      `${meta.slug}-whpx`,
      meta.slug
    ].filter(Boolean);
    for (const dir of this._getAllSearchDirs(userDataDir)) {
      for (const name of [...new Set(dirNames)]) {
        const candidate = path.join(dir, name);
        if (this._isWhpxBundleDirValid(candidate) && (!isArm || this._readBundleInfo(candidate).arch === 'aarch64')) {
          return candidate;
        }
      }
    }
    return '';
  }

  findInstalledBaseDisk(examId, userDataDir) {
    this._purgeLegacyRhcsaExam1(userDataDir);
    const meta = resolvePackMeta(examId);
    if (meta.format === 'whpx-bundle') {
      return this.findInstalledWhpxBundle(examId, userDataDir);
    }
    const baseNames = this._getCandidateBaseNames(examId, meta);
    for (const dir of this._getAllSearchDirs(userDataDir)) {
      for (const name of baseNames) {
        for (const candidate of [
          path.join(dir, `${name}.qcow2`),
          path.join(dir, name, `${name}.qcow2`),
          path.join(dir, name, 'disk.qcow2')
        ]) {
          try {
            if (fs.existsSync(candidate)) {
              const st = fs.statSync(candidate);
              if (meta.slug === 'rhcsa-exam1' && st.size === 9764995072) continue;
              if (st.size > 50 * 1024 * 1024) return candidate;
            }
          } catch (_) {}
        }
      }
    }
    return '';
  }

  findLocalZstArchive(examId, userDataDir) {
    this._purgeLegacyRhcsaExam1(userDataDir);
    const meta = resolvePackMeta(examId);
    if (meta.hostUnavailable) return '';
    if (meta.guestArch === 'arm64') {
      // Adı fərqli olsa belə, x86 arxivi ARM paketi kimi təklif olunmasın: ölçü də tutuşdurulur
      const ownNames = meta.format === 'whpx-bundle'
        ? [meta.archiveName, `${meta.installDirName}.tar.zst`]
        : [meta.archiveName, ...this._getCandidateBaseNames(examId, meta).map((n) => `${n}.qcow2.zst`)];
      for (const dir of this._getAllSearchDirs(userDataDir)) {
        for (const name of [...new Set(ownNames.filter(Boolean))]) {
          const candidate = path.join(dir, name);
          try {
            const size = fs.statSync(candidate).size;
            if (size > 50 * 1024 * 1024 && (!meta.archiveSizeBytes || size === meta.archiveSizeBytes)) return candidate;
          } catch (_) {}
        }
      }
      return '';
    }
    if (meta.format === 'whpx-bundle') {
      const bundleNames = [
        meta.installDirName,
        `${meta.slug}-whpx`
      ].filter(Boolean);
      for (const dir of this._getAllSearchDirs(userDataDir)) {
        for (const name of [...new Set(bundleNames)]) {
          for (const candidate of [
            path.join(dir, `${name}.tar.zst`),
            path.join(dir, name, `${name}.tar.zst`)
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
    const baseNames = this._getCandidateBaseNames(examId, meta);
    for (const dir of this._getAllSearchDirs(userDataDir)) {
      for (const name of baseNames) {
        for (const candidate of [
          path.join(dir, `${name}.qcow2.zst`),
          path.join(dir, name, `${name}.qcow2.zst`)
        ]) {
          try {
            if (fs.existsSync(candidate)) {
              const st = fs.statSync(candidate);
              if (meta.slug === 'rhcsa-exam1' && st.size === 3081242720) continue;
              if (st.size > 50 * 1024 * 1024) return candidate;
            }
          } catch (_) {}
        }
      }
    }
    return '';
  }

  _getPackVersionMarkerPath(slug) {
    return path.join(this.getImagesDir(), `${slug}.version.json`);
  }

  _readPackVersionMarker(slug) {
    try {
      const p = this._getPackVersionMarkerPath(slug);
      if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (_) {}
    return null;
  }

  _writePackVersionMarker(slug, imageVersion) {
    if (!imageVersion) return;
    try {
      const p = this._getPackVersionMarkerPath(slug);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, JSON.stringify({ imageVersion, updatedAt: new Date().toISOString() }, null, 2));
    } catch (_) {}
  }

  _isPackImageOutdated(meta, diskPath) {
    if (meta?.format === 'whpx-bundle') {
      return Boolean(meta.guestArch === 'arm64' && meta.imageVersion && diskPath &&
        this._isWhpxBundleDirValid(diskPath) && this._readBundleInfo(diskPath).version !== meta.imageVersion);
    }
    if (!meta || !meta.imageVersion || !diskPath || !diskPath.endsWith('.qcow2')) return false;
    const marker = this._readPackVersionMarker(meta.slug);
    if (marker && (meta.compatibleImageVersions || []).includes(marker.imageVersion)) return false;
    return !marker || marker.imageVersion !== meta.imageVersion;
  }

  listPacksStatus(userDataDir) {
    return PACK_REGISTRY.map((rawPack) => {
      const p = applyHostPackOverrides(rawPack);
      if (p.hostUnavailable) {
        return {
          ...p, url: '', installed: false, updateRequired: false, installedImageVersion: '',
          latestImageVersion: '', diskPath: '', localZstPath: '', installedSizeGB: 0
        };
      }
      const diskPath = this.findInstalledBaseDisk(p.id, userDataDir);
      const outdated = Boolean(diskPath && this._isPackImageOutdated(p, diskPath));
      const localZstPath = !diskPath ? this.findLocalZstArchive(p.id, userDataDir) : '';
      let sizeBytes = 0;
      if (diskPath) {
        try {
          const st = fs.statSync(diskPath);
          sizeBytes = st.isDirectory() ? this._getDirSizeBytes(diskPath) : st.size;
        } catch (_) {}
      } else if (localZstPath) {
        try { sizeBytes = fs.statSync(localZstPath).size; } catch (_) {}
      }
      const marker = outdated ? this._readPackVersionMarker(p.slug) : null;
      return {
        ...p,
        installed: Boolean(diskPath && !outdated),
        updateRequired: outdated,
        installedImageVersion: marker?.imageVersion || '',
        latestImageVersion: p.imageVersion || '',
        diskPath: outdated ? '' : diskPath,
        localZstPath,
        installedSizeGB: sizeBytes > 0 ? Number((sizeBytes / (1024 ** 3)).toFixed(2)) : 0
      };
    });
  }

  getBundledZstdPath() {
    const rt = this.getRuntimeDir();
    const candidates = process.platform === 'darwin'
      ? [
          path.join(rt, 'bin', 'zstd'),
          path.join(rt, 'zstd'),
          path.join(process.resourcesPath || '', 'bin', 'zstd'),
          path.join(__dirname, 'bin', 'zstd'),
          '/opt/homebrew/bin/zstd',
          '/usr/local/bin/zstd'
        ]
      : [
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
    const candidates = process.platform === 'darwin'
      ? [
          path.join(rt, 'bin', 'qemu-system-x86_64'),
          path.join(rt, 'qemu-system-x86_64'),
          '/opt/homebrew/bin/qemu-system-x86_64',
          '/usr/local/bin/qemu-system-x86_64'
        ]
      : [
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

  getRuntimeQemuAarch64Path() {
    const rt = this.getRuntimeDir();
    const candidates = process.platform === 'darwin'
      ? [
          path.join(rt, 'bin', 'qemu-system-aarch64'),
          path.join(rt, 'qemu-system-aarch64'),
          '/opt/homebrew/bin/qemu-system-aarch64',
          '/usr/local/bin/qemu-system-aarch64'
        ]
      : [
          path.join(rt, 'qemu-system-aarch64.exe'),
          path.join(rt, 'qemu', 'qemu-system-aarch64.exe')
        ];
    for (const p of candidates) {
      try {
        if (p && fs.existsSync(p) && fs.statSync(p).size > 1024) return p;
      } catch (_) {}
    }
    return '';
  }

  getArm64FirmwarePaths(qemuPath) {
    const rt = this.getRuntimeDir();
    const qemuDir = qemuPath ? path.dirname(qemuPath) : '';
    const shareDirs = [
      qemuDir ? path.resolve(qemuDir, '..', 'share', 'qemu') : '',
      path.join(rt, 'share', 'qemu'),
      '/opt/homebrew/share/qemu',
      '/usr/local/share/qemu',
      '/usr/share/AAVMF'
    ].filter(Boolean);
    const codeNames = ['edk2-aarch64-code.fd', 'AAVMF_CODE.fd'];
    const varsNames = ['edk2-aarch64-vars.fd', 'edk2-arm-vars.fd', 'AAVMF_VARS.fd'];
    let codeFd = '';
    let varsFd = '';
    for (const dir of shareDirs) {
      if (!codeFd) {
        for (const name of codeNames) {
          const p = path.join(dir, name);
          try { if (fs.existsSync(p) && fs.statSync(p).size > 1024 * 1024) { codeFd = p; break; } } catch (_) {}
        }
      }
      if (!varsFd) {
        for (const name of varsNames) {
          const p = path.join(dir, name);
          try { if (fs.existsSync(p) && fs.statSync(p).size > 1024 * 1024) { varsFd = p; break; } } catch (_) {}
        }
      }
      if (codeFd && varsFd) break;
    }
    return { codeFd, varsFd };
  }

  getRuntimePythonPath() {
    const rt = this.getRuntimeDir();
    if (process.platform === 'darwin') {
      const candidates = [
        path.join(rt, 'python', 'bin', 'python3'),
        path.join(rt, 'python', 'python3')
      ];
      for (const p of candidates) {
        try {
          if (p && fs.existsSync(p) && fs.statSync(p).size > 1024) return p;
        } catch (_) {}
      }
      return '';
    }
    const candidates = [
      path.join(rt, 'python', 'python.exe'),
      path.join(rt, 'python.exe')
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

  getPythonMetaPath() {
    return path.join(this.getRuntimeDir(), 'python', '.python-version.json');
  }

  _readJsonSafe(filePath) {
    try {
      if (filePath && fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
      }
    } catch (_) {}
    return null;
  }

  readInstalledRuntimeMeta() {
    return this._readJsonSafe(this.getRuntimeMetaPath());
  }

  readInstalledPythonMeta() {
    return this._readJsonSafe(this.getPythonMetaPath());
  }

  getRuntimeStatus() {
    const runtimeDir = this.getRuntimeDir();
    const imagesDir = this.getImagesDir();
    const isMac = process.platform === 'darwin';
    const qemuPath = this.getRuntimeQemuPath() || pcCheck.findLocalHypervisorPaths().qemuPath;
    const zstdPath = this.getBundledZstdPath();
    const pythonPath = this.getRuntimePythonPath();
    const meta = this.readInstalledRuntimeMeta();
    const pyMeta = this.readInstalledPythonMeta();
    const installed = isMac ? Boolean(qemuPath && zstdPath) : Boolean(qemuPath && zstdPath && pythonPath);
    const macManifest = FALLBACK_MACOS_RUNTIME_MANIFEST;
    const totalExpected = isMac
      ? Number(macManifest.size || 0)
      : Number(FALLBACK_RUNTIME_MANIFEST.size || 0) + Number(FALLBACK_RUNTIME_MANIFEST.python?.size || 0);
    return {
      installed,
      ready: installed,
      platform: process.platform,
      arch: process.arch,
      version: meta?.version || (installed ? (isMac ? macManifest.version : FALLBACK_RUNTIME_MANIFEST.version) : ''),
      pythonVersion: pyMeta?.version || (pythonPath ? FALLBACK_RUNTIME_MANIFEST.python?.version : ''),
      sha256: meta?.sha256 || '',
      runtimeDir,
      imagesDir,
      qemuPath,
      zstdPath,
      pythonPath,
      expectedSizeMB: totalExpected > 0 ? Math.round((totalExpected / (1024 * 1024)) * 10) / 10 : 0
    };
  }

  async fetchRuntimeManifest() {
    if (process.platform === 'darwin') {
      try {
        const remote = await fetchJson(MACOS_RUNTIME_MANIFEST_URL, 6000);
        if (remote && remote.url) {
          return {
            version: String(remote.version || FALLBACK_MACOS_RUNTIME_MANIFEST.version),
            url: String(remote.url),
            filename: String(remote.filename || FALLBACK_MACOS_RUNTIME_MANIFEST.filename),
            size: Number(remote.size || FALLBACK_MACOS_RUNTIME_MANIFEST.size),
            sha256: String(remote.sha256 || '').toLowerCase()
          };
        }
      } catch (_) {}
      return { ...FALLBACK_MACOS_RUNTIME_MANIFEST };
    }
    try {
      const remote = await fetchJson(RUNTIME_MANIFEST_URL, 6000);
      if (remote && remote.url && remote.sha256) {
        return {
          version: String(remote.version || FALLBACK_RUNTIME_MANIFEST.version),
          url: String(remote.url),
          filename: String(remote.filename || 'runtime-win64-v1.zip'),
          size: Number(remote.size || FALLBACK_RUNTIME_MANIFEST.size),
          sha256: String(remote.sha256).toLowerCase(),
          python: remote.python && remote.python.url
            ? {
                version: String(remote.python.version || '1.0.0'),
                url: String(remote.python.url),
                filename: String(remote.python.filename || 'python-win64-v1.zip'),
                size: Number(remote.python.size || FALLBACK_RUNTIME_MANIFEST.python.size),
                sha256: String(remote.python.sha256 || '').toLowerCase()
              }
            : { ...FALLBACK_RUNTIME_MANIFEST.python }
        };
      }
    } catch (_) {}
    return {
      ...FALLBACK_RUNTIME_MANIFEST,
      python: { ...FALLBACK_RUNTIME_MANIFEST.python }
    };
  }

  async _extractZip(zipPath, targetDir) {
    fs.mkdirSync(targetDir, { recursive: true });
    if (process.platform === 'darwin') {
      await new Promise((resolve, reject) => {
        execFile('/usr/bin/ditto', ['-x', '-k', zipPath, targetDir], { timeout: 300000 }, (err, _out, stderr) => {
          if (!err) return resolve();
          execFile('/usr/bin/unzip', ['-q', '-o', zipPath, '-d', targetDir], { timeout: 300000 }, (err2, _out2, stderr2) => {
            if (err2) return reject(new Error(stderr2 || stderr || err2.message));
            resolve();
          });
        });
      });
      return;
    }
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

  /**
   * Download, verify SHA-256, and extract a runtime zip archive into a staging directory.
   */
  async _downloadVerifyAndStageZip({ pkgManifest, label, localRoot, stagingDir, emit }) {
    const zipName = pkgManifest.filename || 'runtime.zip';
    const zipDest = path.join(localRoot, zipName);

    emit({
      status: 'downloading',
      phase: 'downloading_runtime',
      percent: 0,
      totalBytes: pkgManifest.size || 0,
      downloadedBytes: 0,
      message: `${label} endirilir...`
    });

    let needDownload = true;
    if (fs.existsSync(zipDest) && pkgManifest.sha256) {
      try {
        const preSha = await sha256File(zipDest);
        if (preSha.toLowerCase() === String(pkgManifest.sha256).toLowerCase()) {
          needDownload = false;
        } else {
          this.safeUnlink(zipDest);
        }
      } catch (_) {}
    }

    if (needDownload) {
      const dlRes = await MultiThreadDownloader.start(
        { url: pkgManifest.url, destPath: zipDest, threads: 8, diskHeadroomBytes: 256 * 1024 * 1024 },
        (p) => {
          emit({
            status: p.status === 'error' ? 'error' : 'downloading',
            phase: 'downloading_runtime',
            percent: p.percent || 0,
            downloadedBytes: p.downloadedBytes || 0,
            totalBytes: p.totalBytes || pkgManifest.size || 0,
            speedMBps: p.speedMBps || 0,
            etaSeconds: p.etaSeconds ?? null,
            activeThreads: p.activeThreads || 0,
            message: `${label} endirilir: ${p.percent || 0}%`,
            error: p.error || ''
          });
        }
      );
      if (dlRes.status !== 'completed' || !fs.existsSync(zipDest)) {
        throw new Error(dlRes.error || `${label} arxivi endirilə bilmədi.`);
      }
    }

    if (pkgManifest.sha256) {
      emit({
        status: 'unpacking',
        phase: 'verifying_runtime',
        percent: 96,
        message: `${label} SHA-256 təhlükəsizlik yoxlaması aparılır...`
      });
      const actualSha = await sha256File(zipDest);
      if (actualSha.toLowerCase() !== String(pkgManifest.sha256).toLowerCase()) {
        MultiThreadDownloader.cleanupFiles(zipDest);
        throw new Error(`${label} faylının SHA-256 imzası uyğun gəlmədi (fayl zədələnib). Yenidən cəhd edin.`);
      }
    }

    emit({
      status: 'unpacking',
      phase: 'extracting_runtime',
      percent: 98,
      message: `${label} çıxarılır...`
    });

    try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
    await this._extractZip(zipDest, stagingDir);
    return zipDest;
  }

  _swapDirectoryAtomically(stagingDir, targetDir, backupDir) {
    try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch (_) {}
    if (fs.existsSync(targetDir)) {
      try {
        fs.renameSync(targetDir, backupDir);
      } catch (_) {
        fs.rmSync(targetDir, { recursive: true, force: true });
      }
    }
    fs.renameSync(stagingDir, targetDir);
    try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch (_) {}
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

  _isMetaUpToDate(installedMeta, remotePkg) {
    if (!installedMeta || !remotePkg || !remotePkg.version) return true;
    if (installedMeta.version !== String(remotePkg.version)) return false;
    const remoteSha = String(remotePkg.sha256 || '').toLowerCase();
    return !remoteSha || String(installedMeta.sha256 || '').toLowerCase() === remoteSha;
  }

  _prepareMacRuntimePermissions(runtimeDir) {
    try {
      const walk = (dir) => {
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
        for (const ent of entries) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            walk(full);
          } else if (ent.isFile()) {
            const lower = ent.name.toLowerCase();
            if (lower.endsWith('.dylib') || lower.endsWith('.so') || full.includes(`${path.sep}bin${path.sep}`) || lower === 'qemu-system-x86_64' || lower === 'qemu-img' || lower === 'zstd') {
              try { fs.chmodSync(full, 0o755); } catch (_) {}
            }
          }
        }
      };
      walk(runtimeDir);
    } catch (_) {}
    try {
      execFile('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', runtimeDir], { timeout: 15000 }, () => {});
    } catch (_) {}
  }

  async _doEnsureDarwinRuntimeInstalled(onStatus) {
    const runtimeDir = this.getRuntimeDir();
    const localRoot = this.getLocalEduTimeDir();
    fs.mkdirSync(localRoot, { recursive: true });
    fs.mkdirSync(this.getImagesDir(), { recursive: true });

    const emit = (payload) => {
      if (typeof onStatus === 'function') {
        try { onStatus(payload); } catch (_) {}
      }
    };

    if (process.arch !== 'arm64') {
      const reason = 'macOS Intel (x64) üçün QEMU runtime hələ hazırlanmayıb. Apple Silicon (M1/M2/M3/M4) lazımdır.';
      emit({ status: 'error', phase: 'runtime_error', percent: 0, message: reason });
      return { ready: false, runtimeDir, qemuPath: '', zstdPath: '', pythonPath: '', reason };
    }

    const manifest = await this.fetchRuntimeManifest();
    const existingQemu = this.getRuntimeQemuPath();
    const existingZstd = this.getBundledZstdPath();
    const installedMeta = this.readInstalledRuntimeMeta();

    const baseUpToDate = Boolean(existingQemu && existingZstd) &&
      (!manifest || !manifest.version || this._isMetaUpToDate(installedMeta, manifest));

    if (baseUpToDate) {
      this._prepareMacRuntimePermissions(runtimeDir);
      return {
        ready: true,
        source: 'cached',
        version: installedMeta?.version || manifest.version || '1.0.0',
        runtimeDir,
        qemuPath: existingQemu,
        zstdPath: existingZstd,
        pythonPath: this.getRuntimePythonPath()
      };
    }

    const activeManifest = manifest;
    if (!activeManifest || !activeManifest.url) {
      throw new Error('macOS QEMU runtime manifest-i tapılmadı.');
    }

    const stagingDir = path.join(localRoot, 'runtime.tmp');
    const zipDest = await this._downloadVerifyAndStageZip({
      pkgManifest: activeManifest,
      label: 'macOS QEMU + zstd runtime',
      localRoot,
      stagingDir,
      emit
    });

    const qemuCandidates = [
      path.join(stagingDir, 'bin', 'qemu-system-x86_64'),
      path.join(stagingDir, 'qemu-system-x86_64')
    ];
    const zstdCandidates = [
      path.join(stagingDir, 'bin', 'zstd'),
      path.join(stagingDir, 'zstd')
    ];
    const stagedQemu = qemuCandidates.find((p) => fs.existsSync(p)) || '';
    const stagedZstd = zstdCandidates.find((p) => fs.existsSync(p)) || '';
    if (!stagedQemu || !stagedZstd) {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
      throw new Error('Runtime arxivində bin/qemu-system-x86_64 və ya bin/zstd tapılmadı.');
    }

    this._prepareMacRuntimePermissions(stagingDir);
    this._swapDirectoryAtomically(stagingDir, runtimeDir, path.join(localRoot, 'runtime.old'));
    this._prepareMacRuntimePermissions(runtimeDir);
    try {
      fs.writeFileSync(
        this.getRuntimeMetaPath(),
        JSON.stringify({
          version: activeManifest.version || '1.0.0',
          sha256: activeManifest.sha256 || '',
          size: activeManifest.size || 0,
          arch: 'arm64',
          platform: 'darwin',
          installedAt: new Date().toISOString()
        }, null, 2),
        'utf8'
      );
    } catch (_) {}
    MultiThreadDownloader.cleanupFiles(zipDest);

    const finalQemu = this.getRuntimeQemuPath();
    const finalZstd = this.getBundledZstdPath();

    emit({
      status: 'completed',
      phase: 'runtime_ready',
      percent: 100,
      message: 'macOS QEMU + zstd runtime hazırdır!'
    });

    return {
      ready: true,
      source: 'downloaded',
      version: activeManifest.version || '1.0.0',
      runtimeDir,
      qemuPath: finalQemu,
      zstdPath: finalZstd,
      pythonPath: this.getRuntimePythonPath()
    };
  }

  async _doEnsureRuntimeInstalled(onStatus) {
    if (process.platform === 'darwin') {
      return this._doEnsureDarwinRuntimeInstalled(onStatus);
    }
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
    const existingPython = this.getRuntimePythonPath();
    const installedMeta = this.readInstalledRuntimeMeta();
    const installedPyMeta = this.readInstalledPythonMeta();

    let manifest = null;
    try {
      manifest = await fetchJson(RUNTIME_MANIFEST_URL, 5000);
    } catch (_) {}

    const baseUpToDate = Boolean(existingQemu && existingZstd) &&
      (!manifest || !manifest.version || this._isMetaUpToDate(installedMeta, manifest));
    const pyManifestRemote = manifest?.python && manifest.python.url ? manifest.python : null;
    const pythonUpToDate = Boolean(existingPython) &&
      (!pyManifestRemote || this._isMetaUpToDate(installedPyMeta, pyManifestRemote));

    if (baseUpToDate && pythonUpToDate) {
      return {
        ready: true,
        source: manifest ? 'cached' : 'offline-cached',
        version: installedMeta?.version || FALLBACK_RUNTIME_MANIFEST.version,
        runtimeDir,
        qemuPath: existingQemu,
        zstdPath: existingZstd,
        pythonPath: existingPython
      };
    }

    if (process.platform !== 'win32') {
      return { ready: false, runtimeDir, qemuPath: '', zstdPath: '', pythonPath: '', reason: 'Yalnız Windows mühitində runtime endirilir' };
    }

    const activeManifest = (manifest && manifest.url) ? manifest : { ...FALLBACK_RUNTIME_MANIFEST };
    const activePyManifest = pyManifestRemote || { ...FALLBACK_RUNTIME_MANIFEST.python };

    if (!baseUpToDate) {
      const stagingDir = path.join(localRoot, 'runtime.tmp');
      const zipDest = await this._downloadVerifyAndStageZip({
        pkgManifest: activeManifest,
        label: 'QEMU + zstd runtime',
        localRoot,
        stagingDir,
        emit
      });

      const stagedQemu = path.join(stagingDir, 'qemu-system-x86_64.exe');
      const stagedZstd = path.join(stagingDir, 'zstd.exe');
      if (!fs.existsSync(stagedQemu) || !fs.existsSync(stagedZstd)) {
        try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
        throw new Error('Runtime arxivində qemu-system-x86_64.exe və ya zstd.exe tapılmadı.');
      }

      // Preserve existing python subdirectory if base runtime is being replaced
      const existingPyDir = path.join(runtimeDir, 'python');
      const stagedPyDir = path.join(stagingDir, 'python');
      if (fs.existsSync(existingPyDir) && !fs.existsSync(stagedPyDir)) {
        try { fs.renameSync(existingPyDir, stagedPyDir); } catch (_) {}
      }

      this._swapDirectoryAtomically(stagingDir, runtimeDir, path.join(localRoot, 'runtime.old'));
      try {
        fs.writeFileSync(
          this.getRuntimeMetaPath(),
          JSON.stringify({
            version: activeManifest.version || '1.0.0',
            sha256: activeManifest.sha256 || '',
            size: activeManifest.size || 0,
            installedAt: new Date().toISOString()
          }, null, 2),
          'utf8'
        );
      } catch (_) {}
      MultiThreadDownloader.cleanupFiles(zipDest);
    }

    // Ensure Python 3.12 embeddable runtime in %LOCALAPPDATA%\EduTime\runtime\python\
    if (!this.getRuntimePythonPath() || !pythonUpToDate) {
      fs.mkdirSync(runtimeDir, { recursive: true });
      const pyDir = path.join(runtimeDir, 'python');
      const pyStaging = path.join(runtimeDir, 'python.tmp');
      const pyZipDest = await this._downloadVerifyAndStageZip({
        pkgManifest: activePyManifest,
        label: 'Python 3.12 runtime',
        localRoot,
        stagingDir: pyStaging,
        emit
      });

      const stagedPyExe = path.join(pyStaging, 'python.exe');
      if (!fs.existsSync(stagedPyExe)) {
        try { fs.rmSync(pyStaging, { recursive: true, force: true }); } catch (_) {}
        throw new Error('Python runtime arxivində python.exe tapılmadı.');
      }

      this._swapDirectoryAtomically(pyStaging, pyDir, path.join(runtimeDir, 'python.old'));
      try {
        fs.writeFileSync(
          this.getPythonMetaPath(),
          JSON.stringify({
            version: activePyManifest.version || '1.0.0',
            sha256: activePyManifest.sha256 || '',
            size: activePyManifest.size || 0,
            installedAt: new Date().toISOString()
          }, null, 2),
          'utf8'
        );
      } catch (_) {}
      MultiThreadDownloader.cleanupFiles(pyZipDest);
    }

    const finalQemu = this.getRuntimeQemuPath() || path.join(runtimeDir, 'qemu-system-x86_64.exe');
    const finalZstd = this.getBundledZstdPath() || path.join(runtimeDir, 'zstd.exe');
    const finalPython = this.getRuntimePythonPath() || path.join(runtimeDir, 'python', 'python.exe');

    emit({
      status: 'completed',
      phase: 'runtime_ready',
      percent: 100,
      message: 'QEMU + Python + zstd runtime hazırdır!'
    });

    return {
      ready: true,
      source: 'downloaded',
      version: activeManifest.version || '1.0.0',
      runtimeDir,
      qemuPath: finalQemu,
      zstdPath: finalZstd,
      pythonPath: finalPython
    };
  }

  async ensureQemuInstalled(_userDataDir, onStatus) {
    return this.ensureRuntimeInstalled(onStatus);
  }

  _extractTarZstWithZstdAndTar(zstPath, stagingDir, longFlag = '--long=29', onProgress = null) {
    return new Promise((resolve, reject) => {
      const zstdExe = this.getBundledZstdPath();
      if (!zstdExe) {
        return reject(new Error('zstd.exe tapılmadı (%LOCALAPPDATA%\\EduTime\\runtime\\zstd.exe)'));
      }
      let zstBytes = 0;
      try { zstBytes = fs.statSync(zstPath).size; } catch (_) {}

      const zstdArgs = ['-d', '-T0'];
      if (longFlag) zstdArgs.push(longFlag);
      zstdArgs.push('-f', zstPath, '-c');

      const tarExe = process.platform === 'win32' ? 'tar.exe' : 'tar';
      const zstdProc = spawn(zstdExe, zstdArgs, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const tarProc = spawn(tarExe, ['-xf', '-', '-C', stagingDir], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });

      zstdProc.stdout.pipe(tarProc.stdin);

      let stderrTail = '';
      let settled = false;
      const appendErr = (buf) => {
        stderrTail = (stderrTail + buf.toString('utf8')).slice(-1000);
      };
      if (zstdProc.stderr) zstdProc.stderr.on('data', appendErr);
      if (tarProc.stderr) tarProc.stderr.on('data', appendErr);

      const pollTimer = setInterval(() => {
        if (settled) return;
        const outBytes = this._getDirSizeBytes(stagingDir);
        if (typeof onProgress === 'function') {
          const outGB = (outBytes / (1024 ** 3)).toFixed(2);
          const zstGB = zstBytes > 0 ? (zstBytes / (1024 ** 3)).toFixed(2) : '?';
          onProgress({
            status: 'unpacking',
            phase: 'unpacking',
            percent: 99,
            extractedBytes: outBytes,
            message: `İmtahan paketi açılır (${outGB} GB çıxarıldı / ${zstGB} GB arxivdən)...`
          });
        }
      }, 700);

      const killTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          clearInterval(pollTimer);
          try { zstdProc.kill('SIGKILL'); } catch (_) {}
          try { tarProc.kill('SIGKILL'); } catch (_) {}
          reject(new Error('WHPX paketi açılması zaman aşımına düşdü (45 dəq).'));
        }
      }, 2700000);

      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearInterval(pollTimer);
        clearTimeout(killTimer);
        try { zstdProc.kill('SIGKILL'); } catch (_) {}
        try { tarProc.kill('SIGKILL'); } catch (_) {}
        reject(err);
      };

      zstdProc.once('error', fail);
      tarProc.once('error', fail);
      tarProc.stdin.on('error', () => {});

      let zstdCode = null;
      let tarCode = null;
      const maybeDone = () => {
        if (settled || zstdCode === null || tarCode === null) return;
        settled = true;
        clearInterval(pollTimer);
        clearTimeout(killTimer);
        if (zstdCode !== 0 || tarCode !== 0) {
          return reject(new Error(stderrTail.trim() || `zstd=${zstdCode}, tar=${tarCode}`));
        }
        resolve(stagingDir);
      };

      zstdProc.once('exit', (code) => {
        zstdCode = code;
        if (code !== 0) {
          try { tarProc.stdin.end(); } catch (_) {}
        }
        maybeDone();
      });
      tarProc.once('exit', (code) => {
        tarCode = code;
        maybeDone();
      });
    });
  }

  // Arxivi açmazdan əvvəl PACK_REGISTRY-dəki archiveSha256 ilə tutuşdurur.
  // Uyğun gəlməsə, yalnız app-in öz images qovluğundakı fayl silinir (istifadəçinin öz faylına toxunulmur).
  async _verifyPackArchive(zstSource, meta, onProgress) {
    const expected = String(meta?.archiveSha256 || '').trim().toLowerCase();
    if (!expected || !PACK_SHA256_PLATFORMS.includes(process.platform)) return;

    if (typeof onProgress === 'function') {
      onProgress({
        status: 'unpacking',
        phase: 'verifying_pack',
        percent: 99,
        message: 'Paketin SHA-256 təhlükəsizlik yoxlaması aparılır...'
      });
    }

    const actual = (await sha256File(zstSource)).toLowerCase();
    if (actual === expected) {
      this._log(`Pack SHA-256 ok: ${meta.id}`);
      return;
    }

    this._log(`Pack SHA-256 mismatch: ${meta.id} expected=${expected} actual=${actual} file=${zstSource}`);
    const relToImages = path.relative(path.resolve(this.getImagesDir()), path.resolve(zstSource));
    if (relToImages && !relToImages.startsWith('..') && !path.isAbsolute(relToImages)) {
      this.safeUnlink(zstSource);
      this.safeUnlink(`${zstSource}.part`);
      this.safeUnlink(`${zstSource}.meta.json`);
    }
    throw new Error(`${meta.title || meta.id} paketinin SHA-256 yoxlaması uyğun gəlmədi (fayl zədələnib və ya başqa versiyadır). Paketi yenidən endirin.`);
  }

  async unpackBundleTarZst({ zstPath, examId, userDataDir, onProgress }) {
    if (!this.getBundledZstdPath()) {
      await this.ensureRuntimeInstalled(onProgress);
    }
    const meta = resolvePackMeta(examId);
    const imagesDir = this.getImagesDir();
    fs.mkdirSync(imagesDir, { recursive: true });
    const installName = meta.installDirName || `${meta.slug}-whpx`;
    const targetDir = path.join(imagesDir, installName);
    const stagingDir = path.join(imagesDir, `${installName}.unpacking`);
    const zstSource = zstPath || this.findLocalZstArchive(examId, userDataDir);

    if (this._isWhpxBundleDirValid(targetDir) && (!zstSource || !fs.existsSync(zstSource))) {
      return { ok: true, bundleDir: targetDir, diskPath: targetDir, slug: meta.slug };
    }
    if (!zstSource || !fs.existsSync(zstSource)) {
      throw new Error('Arxiv faylı tapılmadı: ' + (zstSource || installName));
    }
    const spaceError = this.packSpaceError(meta);
    if (spaceError) throw new Error(spaceError);
    await this._verifyPackArchive(zstSource, meta, onProgress);

    try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
    fs.mkdirSync(stagingDir, { recursive: true });

    let lastErr = null;
    for (const flag of ['--long=29', '--long=31', '']) {
      try {
        await this._extractTarZstWithZstdAndTar(zstSource, stagingDir, flag, onProgress);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
        fs.mkdirSync(stagingDir, { recursive: true });
      }
    }
    if (lastErr) {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
      throw lastErr;
    }

    // Handle archives wrapped in a single top-level directory (e.g. rhcsa-exam1-whpx/disks/...)
    if (!this._isWhpxBundleDirValid(stagingDir)) {
      const entries = fs.readdirSync(stagingDir, { withFileTypes: true }).filter((e) => e.isDirectory());
      const nestedValid = entries.find((e) => this._isWhpxBundleDirValid(path.join(stagingDir, e.name)));
      if (nestedValid) {
        const nestedPath = path.join(stagingDir, nestedValid.name);
        for (const item of fs.readdirSync(nestedPath)) {
          fs.renameSync(path.join(nestedPath, item), path.join(stagingDir, item));
        }
        try { fs.rmdirSync(nestedPath); } catch (_) {}
      }
    }

    if (!this._isWhpxBundleDirValid(stagingDir)) {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
      throw new Error('Çıxarılan WHPX paketi natamamdır (disks/node1.qcow2, disks/node2-base.qcow2 və ya app/win_supervisor.py tapılmadı).');
    }

    if (meta.guestArch === 'arm64' && this._readBundleInfo(stagingDir).arch !== 'aarch64') {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
      throw new Error(`Bu fayl Windows (x86) paketidir, Mac-da işləmir. Mac üçün ${meta.archiveName} faylı lazımdır.`);
    }

    this._swapDirectoryAtomically(stagingDir, targetDir, path.join(imagesDir, `${installName}.old`));

    const inOwnImages = path.resolve(zstSource).startsWith(path.resolve(imagesDir));
    if (inOwnImages) {
      this.safeUnlink(zstSource);
      this.safeUnlink(`${zstSource}.part`);
      this.safeUnlink(`${zstSource}.meta.json`);
    }

    return { ok: true, bundleDir: targetDir, diskPath: targetDir, slug: meta.slug };
  }

  macVmRamMb(examId, totalBytes) {
    return macVmRamMb(resolvePackMeta(examId), totalBytes);
  }

  freeDiskBytes(dir = this.getImagesDir()) {
    try {
      const st = fs.statfsSync(fs.existsSync(dir) ? dir : os.homedir());
      return Number(st.bavail) * Number(st.bsize);
    } catch (_) { return 0; }
  }

  // Yükləmədən/quraşdırmadan əvvəl: arxivin qalan hissəsi + açılmış disk + imtahanın özü üçün 2 GB.
  // Yalnız açılmış ölçüsü məlum olan (Mac) paketlərdə yoxlanır; yer çatmırsa sadə dildə səbəb qaytarır.
  packSpaceError(meta, { archivePath = '', download = false } = {}) {
    if (!meta || !meta.unpackedSizeBytes) return '';
    const free = this.freeDiskBytes();
    if (!free) return '';
    let archiveLeft = 0;
    if (download) {
      let have = 0;
      for (const f of [archivePath, `${archivePath}.part`]) {
        try { have = Math.max(have, fs.statSync(f).blocks * 512); } catch (_) {}
      }
      archiveLeft = Math.max(0, (meta.archiveSizeBytes || 0) - have);
    }
    const need = archiveLeft + meta.unpackedSizeBytes + 2 * 1024 ** 3;
    if (free >= need) return '';
    const gb = (b) => (Math.ceil(b / 1024 ** 3 * 10) / 10).toFixed(1);
    return `${meta.title} üçün diskdə ${gb(need)} GB boş yer lazımdır, hazırda ${(free / 1024 ** 3).toFixed(1)} GB var. ` +
      `Ən azı ${gb(need - free)} GB yer boşalt (məsələn, lazımsız faylları sil və Zibil qutusunu təmizlə), sonra yenidən cəhd et.`;
  }

  async unpackZstToPack({ zstPath, examId, userDataDir, onProgress }) {
    const meta = resolvePackMeta(examId);
    if (meta.format === 'whpx-bundle' || String(zstPath || '').toLowerCase().endsWith('.tar.zst')) {
      return this.unpackBundleTarZst({ zstPath, examId, userDataDir, onProgress });
    }
    if (!this.getBundledZstdPath()) {
      await this.ensureRuntimeInstalled(onProgress);
    }
    const imagesDir = this.getImagesDir();
    fs.mkdirSync(imagesDir, { recursive: true });
    const diskName = meta.id === 'cks-exam' && meta.guestArch !== 'arm64' ? 'cks-exam' : meta.slug;
    const targetDisk = path.join(imagesDir, `${diskName}.qcow2`);
    const tmpDisk = path.join(imagesDir, `${diskName}.qcow2.unpacking`);
    const zstSource = zstPath || this.findLocalZstArchive(examId, userDataDir);

    if (fs.existsSync(targetDisk) && fs.statSync(targetDisk).size > 50 * 1024 * 1024 && (!zstSource || !fs.existsSync(zstSource))) {
      return { ok: true, diskPath: targetDisk, slug: meta.slug };
    }
    if (!zstSource || !fs.existsSync(zstSource)) {
      throw new Error('Arxiv faylı tapılmadı: ' + (zstSource || meta.slug));
    }
    const spaceError = this.packSpaceError(meta);
    if (spaceError) throw new Error(spaceError);
    await this._verifyPackArchive(zstSource, meta, onProgress);

    this.safeUnlink(tmpDisk);

    try {
      await this.decompressZst(zstSource, tmpDisk, '--long=31', onProgress);
    } catch (_err31) {
      this.safeUnlink(tmpDisk);
      try {
        await this.decompressZst(zstSource, tmpDisk, '--long=29', onProgress);
      } catch (_err29) {
        this.safeUnlink(tmpDisk);
        await this.decompressZst(zstSource, tmpDisk, '', onProgress);
      }
    }

    if (!fs.existsSync(tmpDisk) || fs.statSync(tmpDisk).size < 50 * 1024 * 1024) {
      this.safeUnlink(tmpDisk);
      throw new Error('Çıxarılan VM diski yarımçıq və ya boşdur.');
    }

    if (fs.existsSync(targetDisk)) this.safeUnlink(targetDisk);
    fs.renameSync(tmpDisk, targetDisk);

    // Clear stale persistent sandbox overlay so updated base image takes effect immediately
    try {
      const stateDir = this.getSandboxStateDir();
      const staleOverlay = path.join(stateDir, `os_${meta.id}.qcow2`);
      if (fs.existsSync(staleOverlay)) this.safeUnlink(staleOverlay);
    } catch (_) {}
    if (meta.imageVersion) {
      this._writePackVersionMarker(meta.slug, meta.imageVersion);
    }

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
    if (meta.hostUnavailable) throw new Error(meta.hostUnavailableReason);
    const imagesDir = this.getImagesDir();
    fs.mkdirSync(imagesDir, { recursive: true });
    const targetDisk = path.join(imagesDir, `${meta.id === 'cks-exam' && meta.guestArch !== 'arm64' ? 'cks-exam' : meta.slug}.qcow2`);

    if (src.toLowerCase().endsWith('.tar.zst') || meta.format === 'whpx-bundle') {
      if (!src.toLowerCase().endsWith('.zst')) {
        throw new Error('Bu paket üçün yalnız .tar.zst arxivi dəstəklənir.');
      }
      return this.unpackBundleTarZst({ zstPath: src, examId: meta.id, userDataDir, onProgress });
    }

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

    throw new Error('Yalnız .tar.zst, .qcow2.zst və ya .qcow2 faylları dəstəklənir.');
  }

  async deletePack(examId, userDataDir) {
    const meta = resolvePackMeta(examId);
    const imagesDir = this.getImagesDir();
    const legacyPacksDir = userDataDir ? path.join(String(userDataDir), 'packs') : '';
    const legacyLabsDir = userDataDir ? path.join(String(userDataDir), 'labs') : '';
    const dirs = [imagesDir, legacyPacksDir, legacyLabsDir].filter(Boolean);
    const targets = [];
    const dirTargets = [];
    const installName = meta.installDirName || `${meta.slug}-whpx`;
    for (const d of dirs) {
      if (meta.guestArch !== 'arm64' && (meta.id === 'cks-exam' || meta.id === 'cka-exam')) {
        const track = meta.id === 'cks-exam' ? 'cks' : 'cka';
        targets.push(
          path.join(d, `${track}-exam.qcow2`),
          path.join(d, `${track}-exam.qcow2.unpacking`),
          path.join(d, `${track}-exam.qcow2.zst`),
          path.join(d, `${track}-exam.qcow2.zst.part`),
          path.join(d, `${track}-exam.qcow2.zst.meta.json`),
          path.join(d, cksPack.bundleName(track)),
          path.join(d, cksPack.bundleName(track) + '.json')
        );
      }
      dirTargets.push(
        path.join(d, installName),
        path.join(d, `${installName}.unpacking`),
        path.join(d, `${installName}.old`)
      );
      targets.push(
        path.join(d, `${installName}.tar.zst`),
        path.join(d, `${installName}.tar.zst.part`),
        path.join(d, `${installName}.tar.zst.meta.json`),
        path.join(d, `${meta.slug}.qcow2`),
        path.join(d, `${meta.slug}.qcow2.unpacking`),
        path.join(d, `${meta.slug}.qcow2.zst`),
        path.join(d, `${meta.slug}.qcow2.zst.part`),
        path.join(d, `${meta.slug}.qcow2.zst.meta.json`)
      );
    }
    let deleted = 0;
    for (const dt of dirTargets) {
      try {
        if (fs.existsSync(dt)) {
          fs.rmSync(dt, { recursive: true, force: true });
          deleted++;
        }
      } catch (_) {}
    }
    for (const t of targets) {
      if (this.safeUnlink(t)) deleted++;
    }
    return { ok: true, deleted };
  }

  getSandboxStateDir() {
    return path.join(this.getLocalEduTimeDir(), 'sandbox-state');
  }

  getSandboxDisksDir(examId) {
    const meta = resolvePackMeta(examId);
    return path.join(this.getSandboxStateDir(), `disks_${meta.id}`);
  }

  _getSandboxDiskPaths(examId) {
    const dir = this.getSandboxDisksDir(examId);
    if (!fs.existsSync(dir)) return [];
    try {
      return fs.readdirSync(dir)
        .filter((f) => /^disk_\d+\.qcow2$/i.test(f))
        .sort()
        .map((f) => path.join(dir, f));
    } catch (_) {
      return [];
    }
  }

  listSandboxDisks(examId) {
    const paths = this._getSandboxDiskPaths(examId);
    return paths.map((p, idx) => {
      let sizeBytes = 0;
      try { sizeBytes = fs.statSync(p).size; } catch (_) {}
      const letter = String.fromCharCode(98 + idx); // b, c, d... -> /dev/vdb, /dev/vdc
      return {
        name: path.basename(p),
        devHint: `/dev/vd${letter}`,
        fileSizeMB: Math.round((sizeBytes / (1024 * 1024)) * 10) / 10,
        path: p
      };
    });
  }

  async addSandboxDisk(examId, sizeGB = 5, userDataDir = '') {
    const qemuPath = this.getRuntimeQemuPath() || pcCheck.findLocalHypervisorPaths().qemuPath;
    if (!qemuPath) return { ok: false, error: 'QEMU runtime quraşdırılmayıb.' };
    const qemuImg = path.join(path.dirname(qemuPath), process.platform === 'win32' ? 'qemu-img.exe' : 'qemu-img');
    if (!fs.existsSync(qemuImg)) return { ok: false, error: 'qemu-img tapılmadı.' };

    const dir = this.getSandboxDisksDir(examId);
    fs.mkdirSync(dir, { recursive: true });
    const existing = this._getSandboxDiskPaths(examId);
    if (existing.length >= 6) {
      return { ok: false, error: 'Maksimum 6 əlavə disk qoşula bilər (/dev/vdb - /dev/vdg).' };
    }
    const nextIdx = existing.length + 1;
    const diskPath = path.join(dir, `disk_${nextIdx}_${Math.max(1, Number(sizeGB) || 5)}g.qcow2`);
    const cleanPath = path.join(dir, `disk_${nextIdx}.qcow2`);
    const finalPath = fs.existsSync(cleanPath) ? diskPath : cleanPath;
    const sz = Math.max(1, Math.min(100, Number(sizeGB) || 5));

    return new Promise((resolve) => {
      execFile(
        qemuImg,
        ['create', '-f', 'qcow2', finalPath, `${sz}G`],
        { timeout: 15000, windowsHide: true },
        (err) => {
          if (err || !fs.existsSync(finalPath)) {
            return resolve({ ok: false, error: err?.message || 'Disk yaradıla bilmədi' });
          }
          resolve({ ok: true, disk: finalPath, sizeGB: sz, disks: this.listSandboxDisks(examId) });
        }
      );
    });
  }

  async resetSandboxAll(examId, userDataDir = '') {
    const meta = resolvePackMeta(examId);
    try {
      await this.stopLab({ wipeFiles: false, skipGuestStop: true });
    } catch (_) {}
    const stateDir = this.getSandboxStateDir();
    const osOverlay = path.join(stateDir, `os_${meta.overlayVersion ? meta.id + "-" + meta.overlayVersion : meta.id}.qcow2`);
    const disksDir = this.getSandboxDisksDir(meta.id);
    const vm2Overlay = path.join(this.getImagesDir(), '_vm2', 'exam-tasks-rhcsa-vm2.qcow2');
    if (fs.existsSync(osOverlay)) {
      await this.waitAndUnlink(osOverlay, 12, 350);
    }
    if (fs.existsSync(vm2Overlay)) {
      await this.waitAndUnlink(vm2Overlay, 12, 350);
    }
    if (fs.existsSync(disksDir)) {
      await this.waitAndRmDir(disksDir, 12, 350);
    }
    return { ok: true };
  }

  createOrReusePersistentOverlay(qemuPath, baseDiskPath, examId) {
    const meta = resolvePackMeta(examId);
    const stateDir = this.getSandboxStateDir();
    fs.mkdirSync(stateDir, { recursive: true });
    const overlayPath = path.join(stateDir, `os_${meta.overlayVersion ? meta.id + "-" + meta.overlayVersion : meta.id}.qcow2`);
    if (fs.existsSync(overlayPath) && fs.statSync(overlayPath).size > 65536) {
      return Promise.resolve(overlayPath);
    }
    const qemuImg = path.join(path.dirname(qemuPath), process.platform === 'win32' ? 'qemu-img.exe' : 'qemu-img');
    if (!fs.existsSync(qemuImg)) return Promise.resolve('');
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

  _cleanupWindowsPortsAndOrphans(ports = WHPX_BUNDLE_PORTS, sessionDirHint = '') {
    if (process.platform !== 'win32') return Promise.resolve();
    const portList = (Array.isArray(ports) ? ports : []).map((p) => Number(p)).filter((p) => p > 0);
    const hintEscaped = String(sessionDirHint || '').replace(/'/g, "''");
    const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$selfPid = $PID
$ports = @(${portList.join(',')})
$killed = New-Object System.Collections.Generic.HashSet[int]
if ($ports.Count -gt 0) {
  $conns = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ports -contains [int]$_.LocalPort }
  foreach ($c in $conns) {
    $ownPid = [int]$c.OwningProcess
    if ($ownPid -gt 4 -and $ownPid -ne $selfPid -and $killed.Add($ownPid)) {
      Stop-Process -Id $ownPid -Force -ErrorAction SilentlyContinue
    }
  }
}
$procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
foreach ($p in $procs) {
  $pn = [string]$p.Name
  $cmd = [string]$p.CommandLine
  $exe = [string]$p.ExecutablePath
  $pidVal = [int]$p.ProcessId
  if ($pidVal -le 4 -or $pidVal -eq $selfPid) { continue }
  $matchSession = ('${hintEscaped}' -and $cmd -and $cmd.IndexOf('${hintEscaped}', [System.StringComparison]::OrdinalIgnoreCase) -ge 0)
  $matchEduSess = ($cmd -and $cmd -match 'EduTime[\\\\/]sessions[\\\\/]sess_')
  if (($pn -eq 'qemu-system-x86_64.exe' -and ($matchSession -or $matchEduSess)) -or ($pn -eq 'python.exe' -and ($matchSession -or ($exe -like '*\\EduTime\\runtime\\python\\*' -and $cmd -match 'win_supervisor\\.py|l2hub\\.py|rhcsa_reposerver\\.py|websockify')))) {
    Stop-Process -Id $pidVal -Force -ErrorAction SilentlyContinue
  }
}
`;
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        { timeout: 12000, windowsHide: true },
        () => resolve()
      );
    });
  }

  _findBusyPorts(ports) {
    return Promise.all(ports.map((port) => availableLoopbackPort(port).then((free) => (free ? 0 : port))))
      .then((list) => list.filter(Boolean));
  }

  // Əvvəlki sessiyadan (app çökübsə) qalan VM və köməkçi prosesləri söndürür.
  // Yalnız əmr sətrində bizim sessions/ qovluğu və ya quraşdırılmış imtahan paketi olan proseslərə toxunur.
  async _cleanupMacOrphans(sessionsDir) {
    if (process.platform !== 'darwin') return;
    const sessMark = path.join(path.resolve(sessionsDir), 'sess_');
    const imagesMark = path.resolve(this.getImagesDir()) + path.sep;
    const listPids = () => new Promise((resolve) => {
      execFile('/bin/ps', ['-axww', '-o', 'pid=,command='], { timeout: 8000, maxBuffer: 16 * 1024 * 1024 }, (_err, out) => {
        const pids = [];
        for (const line of String(out || '').split('\n')) {
          const m = /^\s*(\d+)\s+(.*)$/.exec(line);
          if (!m || Number(m[1]) === process.pid) continue;
          const cmd = m[2];
          const isVm = cmd.includes('qemu-system-') && cmd.includes(sessMark);
          const isHelper = cmd.includes(imagesMark) && /\/app\/(win_supervisor|l2hub|rhcsa_reposerver|backend|virsh)\.py|-m websockify/.test(cmd);
          if (isVm || isHelper) pids.push(Number(m[1]));
        }
        resolve(pids);
      });
    });
    for (const signal of ['SIGTERM', 'SIGKILL']) {
      let pids = await listPids();
      if (!pids.length) return;
      this._log(`Leftover exam processes, ${signal}: ${pids.join(', ')}`);
      for (const pid of pids) {
        try { process.kill(pid, signal); } catch (_) {}
      }
      for (let i = 0; i < 20 && pids.length; i++) {
        await new Promise((r) => setTimeout(r, 200));
        pids = await listPids();
      }
      if (!pids.length) return;
    }
  }

  // Mac-da supervisor-u VM-ləri özü söndürə bilsin deyə SIGTERM ilə dayandırır, alınmasa bütün qrupu öldürür
  async _stopMacSupervisor(child) {
    const exited = child.exitCode !== null || child.signalCode !== null
      ? Promise.resolve(true)
      : new Promise((resolve) => child.once('exit', () => resolve(true)));
    try { child.kill('SIGTERM'); } catch (_) {}
    const clean = await Promise.race([exited, new Promise((r) => setTimeout(() => r(false), 14000))]);
    if (!clean) this._log('Supervisor did not stop in time, killing its process group');
    try { process.kill(-child.pid, 'SIGKILL'); } catch (_) {}
  }

  // App bağlananda (before-quit) gözləmək olmur: siqnalı göndərib supervisor-un sönməsini qısa müddət bloklayaraq gözləyir.
  // Vaxt çatmasa, paketin içindəki mac_watchdog.py qalan VM-ləri özü söndürür.
  stopMacBundleSync(maxMs = 6000) {
    const child = this._macSupervisor;
    this._macSupervisor = null;
    if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (this.vmProcess === child) this.vmProcess = null;
    try { child.kill('SIGTERM'); } catch (_) {}
    try {
      const steps = Math.ceil(maxMs / 200);
      // Bitmiş proses Node onu oxuyana qədər "Z" (zombie) görünür, ona görə vəziyyəti ps ilə yoxlayırıq
      execFileSync('/bin/sh', ['-c',
        `i=0; while [ $i -lt ${steps} ]; do s=$(/bin/ps -o stat= -p ${child.pid}); case "$s" in ''|Z*) exit 0;; esac; sleep 0.2; i=$((i+1)); done; exit 1`
      ], { timeout: maxMs + 2000, stdio: 'ignore' });
    } catch (_) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch (_) {}
    }
  }

  _patchInstalledWhpxBundle(bundleDir, { isRhcsa = true } = {}) {
    if (!bundleDir) return;
    const appDir = path.join(bundleDir, 'app');
    if (!fs.existsSync(appDir)) return;

    // Cavab yoxlamalarının düzəlişləri: paket yenidən yüklənmir, köhnə fayllar yerində əvəz olunur
    if (isRhcsa) {
      try {
        applyRhcsaChecks(appDir);
        if (!applyRhcsaFirstStart(appDir)) this._log('[labLauncher]', 'RHCSA first-start fix not applied: unknown pack files');
      } catch (e) {
        console.warn('[labLauncher] RHCSA checks patch error:', e?.message || e);
      }
    }

    // 1. Patch virsh.py: resilient Windows overlay deletion + conditional orphan QEMU cleanup on destroy/rebuild
    try {
      const virshPath = path.join(appDir, 'virsh.py');
      if (fs.existsSync(virshPath)) {
        let virshSrc = fs.readFileSync(virshPath, 'utf8');
        if (!virshSrc.includes('_EDUTIME_VIRSH_REBUILD_FIX_V2')) {
          let changed = false;

          const oldOverlayRe = /        if recreate and os\.path\.exists\(overlay_file\):[\s\S]*?        if not os\.path\.isfile\(overlay_file\):/;
          const newOverlayBlock = [
            '        if recreate and os.path.exists(overlay_file):',
            '            # _EDUTIME_VIRSH_REBUILD_FIX_V2',
            '            _ps_swept = False',
            '            for _attempt in range(30):',
            '                try:',
            '                    os.remove(overlay_file)',
            '                    break',
            '                except OSError:',
            '                    if IS_WIN and not _ps_swept:',
            '                        _ps_swept = True',
            '                        try:',
            '                            _run_leaf = os.path.basename(os.path.normpath(RUN_DIR)).replace("\'", "\'\'")',
            '                            _vm_tag = str(vm_name).replace("\'", "\'\'")',
            '                            _ps_cmd = (',
            '                                "Get-CimInstance Win32_Process -Filter \\"Name LIKE \'qemu%\'\\" "',
            '                                "| Where-Object { $_.CommandLine -like \'*" + _run_leaf + "*\' -and $_.CommandLine -like \'*" + _vm_tag + "*\' } "',
            '                                "| ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"',
            '                            )',
            '                            subprocess.run(',
            '                                ["powershell", "-NoProfile", "-Command", _ps_cmd],',
            '                                capture_output=True,',
            '                                timeout=6,',
            '                                creationflags=CREATE_NO_WINDOW,',
            '                            )',
            '                        except Exception:',
            '                            pass',
            '                    time.sleep(0.25)',
            '            if os.path.exists(overlay_file):',
            '                _stale_overlay = f"{overlay_file}.stale.{int(time.time() * 1000)}"',
            '                try:',
            '                    os.replace(overlay_file, _stale_overlay)',
            '                except OSError:',
            '                    pass',
            '            if os.path.exists(overlay_file):',
            '                raise RuntimeError(f"Overlay disk is locked and could not be replaced: {overlay_file}")',
            '        if not os.path.isfile(overlay_file):'
          ].join('\n');
          if (oldOverlayRe.test(virshSrc)) {
            virshSrc = virshSrc.replace(oldOverlayRe, newOverlayBlock);
            changed = true;
          }

          const oldDestroyBlockRe = /        for _ in range\(25\):\r?\n            if not _is_pid_alive\(pid\):\r?\n                break\r?\n            time\.sleep\(0\.1\)(?:\r?\n    if IS_WIN:[\s\S]*?except Exception:\r?\n            pass)?\r?\n    if os\.path\.exists\(cfg\["pid"\]\):/;
          const destroyWinCleanup = [
            '        for _ in range(25):',
            '            if not _is_pid_alive(pid):',
            '                break',
            '            time.sleep(0.1)',
            '    if IS_WIN and (not pid or _is_pid_alive(pid)):',
            '        try:',
            '            _run_leaf = os.path.basename(os.path.normpath(RUN_DIR)).replace("\'", "\'\'")',
            '            _vm_tag = str(vm_name).replace("\'", "\'\'")',
            '            _ps_cmd = (',
            '                "Get-CimInstance Win32_Process -Filter \\"Name LIKE \'qemu%\'\\" "',
            '                "| Where-Object { $_.CommandLine -like \'*" + _run_leaf + "*\' -and $_.CommandLine -like \'*" + _vm_tag + "*\' } "',
            '                "| ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"',
            '            )',
            '            subprocess.run(',
            '                ["powershell", "-NoProfile", "-Command", _ps_cmd],',
            '                capture_output=True,',
            '                timeout=6,',
            '                creationflags=CREATE_NO_WINDOW,',
            '            )',
            '            time.sleep(0.2)',
            '        except Exception:',
            '            pass',
            '    if os.path.exists(cfg["pid"]):'
          ].join('\n');
          if (oldDestroyBlockRe.test(virshSrc)) {
            virshSrc = virshSrc.replace(oldDestroyBlockRe, destroyWinCleanup);
            changed = true;
          }

          if (changed) {
            fs.writeFileSync(virshPath, virshSrc, 'utf8');
          }
        }
      }
    } catch (e) {
      console.warn('[labLauncher] virsh.py patch error:', e?.message || e);
    }

    // 2. Patch backend.py: reboot before RHCSA check, sync flush, live wait, and rebuild SSH/error/log handling
    try {
      const backendPath = path.join(appDir, 'backend.py');
      if (fs.existsSync(backendPath)) {
        let backendSrc = fs.readFileSync(backendPath, 'utf8');
        if (!backendSrc.includes('_EDUTIME_BACKEND_REBOOT_REBUILD_V2')) {
          let changed = false;

          if (isRhcsa) {
            const rebootFlagRe = /REBOOT_BEFORE_CHECK\s*=\s*os\.environ\.get\("RHCSA_REBOOT_BEFORE_CHECK",\s*"[01]"\)\s*==\s*"1"(?:[^\r\n]*)?/;
            if (rebootFlagRe.test(backendSrc)) {
              backendSrc = backendSrc.replace(
                rebootFlagRe,
                'REBOOT_BEFORE_CHECK = os.environ.get("RHCSA_REBOOT_BEFORE_CHECK", "1") == "1"  # _EDUTIME_BACKEND_REBOOT_REBUILD_V2'
              );
              changed = true;
            }

            const oldRebootFnsRe = /def _reboot_vm_now\(sid, vm_id\):[\s\S]*?return False/;
            const newRebootFns = [
              'def _reboot_vm_now(sid, vm_id):',
              '    # _EDUTIME_BACKEND_REBOOT_REBUILD_V2',
              '    vm_name = VM_NAMES.get(vm_id, vm_id)',
              '    _emit_progress(sid, vm_id, f"[{vm_name}] Disk keşi yazılır (sync)...")',
              '    try:',
              '        _serial_run_and_read(None, vm_id, "sync; sleep 1", marker_end="__EDUSYNC_DONE__", timeout=12)',
              '    except Exception:',
              '        pass',
              '    _emit_progress(sid, vm_id, f"[{vm_name}] Reboot edilir (persistent config audit)...")',
              '    r = _call_virsh("reset", vm_name, timeout=20)',
              '    if r["rc"] != 0:',
              '        _call_virsh("destroy", vm_name, timeout=20)',
              '        _call_virsh("start", vm_name, timeout=20)',
              '    if vm_id in _readiness_state:',
              '        _readiness_state[vm_id]["ssh_ok"] = False',
              '        _readiness_state[vm_id]["serial_ok"] = False',
              '    eventlet.sleep(6)',
              '',
              '',
              'def _serial_wait_ready(_sid, vm_id, timeout=180):',
              '    vm_name = VM_NAMES.get(vm_id, vm_id)',
              '    deadline = time.time() + timeout',
              '    while time.time() < deadline:',
              '        if _probe_serial_prompt_nonblocking(vm_id):',
              '            if vm_id in _readiness_state:',
              '                _readiness_state[vm_id]["serial_ok"] = True',
              '            _emit_progress(_sid, vm_id, f"[{vm_name}] Sistem açıldı! Tapşırıqlar yoxlanılır...")',
              '            eventlet.sleep(2)',
              '            return True',
              '        _rem = max(0, int(deadline - time.time()))',
              '        _emit_progress(_sid, vm_id, f"[{vm_name}] Reboot tamamlanması gözlənilir... ({_rem}s)")',
              '        eventlet.sleep(2)',
              '    return False'
            ].join('\n');
            if (oldRebootFnsRe.test(backendSrc)) {
              backendSrc = backendSrc.replace(oldRebootFnsRe, newRebootFns);
              changed = true;
            }
          }

          const oldRebuildRe = /    if action == "rebuild":\r?\n(?:        .*\r?\n){1,28}?        \}/;
          const newRebuildBlock = [
            '    if action == "rebuild":',
            '        # _EDUTIME_BACKEND_REBOOT_REBUILD_V2',
            '        ex = str(EXAM_ID)',
            '        for _k in [k for k in list(sessions) if k.endswith(f":{vm_id}")]:',
            '            try:',
            '                sessions[_k].close()',
            '            except Exception:',
            '                pass',
            '            sessions.pop(_k, None)',
            '        if vm_id in _readiness_state:',
            '            _readiness_state[vm_id]["ssh_ok"] = False',
            '            _readiness_state[vm_id]["serial_ok"] = False',
            '        with _revert_lock:',
            '            mode = _restore_vm(vm_name, ex)',
            '        print(f"[rebuild] vm={vm_name} exam={ex} mode={mode}", flush=True)',
            '        if mode == "error":',
            '            return {',
            '                "ok": False,',
            '                "mode": mode,',
            '                "msg": f"{vm_name} rebuild edilə bilmədi (disk kilidi və ya snapshot xətası). Yenidən cəhd edin.",',
            '            }',
            '        _vm_states[vm_id] = "running"',
            '        return {',
            '            "ok": True,',
            '            "mode": mode,',
            '            "msg": f"{vm_name} Exam {ex} üçün sıfır (0) vəziyyətinə gətirildi. SSH ~30-60 san ərzində hazır olacaq.",',
            '        }'
          ].join('\n');
          if (oldRebuildRe.test(backendSrc)) {
            backendSrc = backendSrc.replace(oldRebuildRe, newRebuildBlock);
            changed = true;
          }

          const oldExamReset = [
            '    try:',
            '        with _revert_lock:',
            '            _restore_both_parallel(ex)',
            '    finally:',
            '        _env_preparing[0] = False',
            '    _vm_states["vm1"] = "running"',
            '    _vm_states["vm2"] = "running"',
            '    with _bulk_results_lock:',
            '        _bulk_results.clear()',
            '        _save_bulk_results()',
            '    return jsonify({',
            '        "ok": True,',
            '        "msg": f"Hər iki VM (node1 və node2) Exam {ex} üçün sıfır (0) vəziyyətinə gətirildi. SSH ~1 dəqiqəyə hazır olacaq.",',
            '    })'
          ].join('\n');
          const oldExamResetCrlf = oldExamReset.replace(/\n/g, '\r\n');
          const newExamReset = [
            '    for _k in list(sessions):',
            '        try:',
            '            sessions[_k].close()',
            '        except Exception:',
            '            pass',
            '        sessions.pop(_k, None)',
            '    _reset_res = {}',
            '    try:',
            '        with _revert_lock:',
            '            _reset_res = _restore_both_parallel(ex) or {}',
            '    finally:',
            '        _env_preparing[0] = False',
            '    if "error" in _reset_res.values():',
            '        return jsonify({"ok": False, "msg": "VM-lər sıfırlanarkən xəta baş verdi. Zəhmət olmasa yenidən cəhd edin."}), 500',
            '    _vm_states["vm1"] = "running"',
            '    _vm_states["vm2"] = "running"',
            '    with _bulk_results_lock:',
            '        _bulk_results.clear()',
            '        _save_bulk_results()',
            '    return jsonify({',
            '        "ok": True,',
            '        "msg": f"Hər iki VM (node1 və node2) Exam {ex} üçün sıfır (0) vəziyyətinə gətirildi. SSH ~30-60 san ərzində hazır olacaq.",',
            '    })'
          ].join('\n');
          if (backendSrc.includes(oldExamReset)) {
            backendSrc = backendSrc.replace(oldExamReset, newExamReset);
            changed = true;
          } else if (backendSrc.includes(oldExamResetCrlf)) {
            backendSrc = backendSrc.replace(oldExamResetCrlf, newExamReset);
            changed = true;
          }

          if (changed) {
            fs.writeFileSync(backendPath, backendSrc, 'utf8');
          }
        }
      }
    } catch (e) {
      console.warn('[labLauncher] backend.py patch error:', e?.message || e);
    }

    // 3. Patch app/public/index.html directly on disk so native confirm()/exit never run even on proxy fallback or 304 cache
    try {
      const indexHtmlPath = path.join(appDir, 'public', 'index.html');
      if (fs.existsSync(indexHtmlPath)) {
        const rawHtml = fs.readFileSync(indexHtmlPath, 'utf8');
        const { html: patchedHtml, patched } = this._patchSimulatorHtml(rawHtml);
        if (patched) {
          fs.writeFileSync(indexHtmlPath, patchedHtml, 'utf8');
        }
      }
    } catch (e) {
      console.warn('[labLauncher] public/index.html disk patch error:', e?.message || e);
    }
  }

  _spawnWhpxSupervisor({ pythonPath, bundleDir, sessDir, qemuPath, qemuImgPath, repoCacheDir, examId }) {
    const eidLower = String(examId || '').toLowerCase();
    const isRhcsa = !eidLower || eidLower.startsWith('rhcsa');
    try {
      this._patchInstalledWhpxBundle(bundleDir, { isRhcsa });
    } catch (e) {
      console.warn('[labLauncher] bundle patch skipped:', e?.message || e);
    }
    const supervisorScript = path.join(bundleDir, 'app', 'win_supervisor.py');
    const isMac = process.platform === 'darwin';
    const firmware = isMac ? this.getArm64FirmwarePaths(qemuPath) : null;
    const env = Object.assign({}, process.env, {
      RHCSA_RUN_DIR: sessDir,
      RHCSA_DISKS_DIR: path.join(bundleDir, 'disks'),
      RHCSA_QEMU_EXE: qemuPath,
      RHCSA_QEMU_IMG: qemuImgPath,
      RHCSA_REPO_CACHE: repoCacheDir,
      FRONTEND_PORT: '9095',
      PYTHONUNBUFFERED: '1',
      RHCSA_EXAM_ID: String(examId || 'rhcsa-1'),
      ...(isRhcsa ? { RHCSA_REBOOT_BEFORE_CHECK: '1' } : {}),
      ...(isMac ? {
        RHCSA_EFI_CODE: firmware.codeFd,
        RHCSA_EFI_VARS: firmware.varsFd,
        PYTHONDONTWRITEBYTECODE: '1'
      } : {})
    });

    this.lastVmError = '';
    return new Promise((resolve, reject) => {
      const child = spawn(pythonPath, [supervisorScript], {
        // Mac: ayrıca proses qrupu ki, stopLab bütün VM ağacını bir yerdə söndürə bilsin
        detached: isMac,
        windowsHide: true,
        cwd: bundleDir,
        env,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      if (isMac) this._macSupervisor = child;
      let logTail = '';
      let settled = false;
      const appendOut = (buf) => {
        const text = buf.toString('utf8');
        logTail = (logTail + text).slice(-1200);
        for (const line of text.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (trimmed) this._log('[supervisor]', trimmed);
        }
      };
      if (child.stdout) child.stdout.on('data', appendOut);
      if (child.stderr) child.stderr.on('data', appendOut);

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(child);
        }
      }, 2500);

      child.once('error', (err) => {
        clearTimeout(timer);
        this.lastVmError = err.message || 'WHPX supervisor işə düşmədi';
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
        const msg = logTail.trim() || `WHPX supervisor dayandı (exit code ${code})`;
        if (!settled) {
          settled = true;
          reject(new Error(msg));
        } else if (!isMac || this.vmProcess === child) {
          if (this.status === 'running') {
            this.lastVmError = msg;
          }
          this.status = 'stopped';
          this.vmProcess = null;
        }
      });
    });
  }

  _httpRequestJson(urlStr, method = 'GET', timeoutMs = 4000) {
    return new Promise((resolve) => {
      const parsed = new URL(urlStr);
      const req = http.request(
        {
          hostname: parsed.hostname,
          port: parsed.port,
          path: parsed.pathname + parsed.search,
          method,
          timeout: timeoutMs
        },
        (resp) => {
          let body = '';
          resp.on('data', (c) => { body += c.toString('utf8'); });
          resp.on('end', () => {
            let data = null;
            try { data = JSON.parse(body); } catch (_) {}
            resolve({ status: resp.statusCode || 0, data, raw: body });
          });
        }
      );
      req.on('timeout', () => { req.destroy(); resolve({ status: 0, data: null, raw: '' }); });
      req.on('error', () => resolve({ status: 0, data: null, raw: '' }));
      req.end();
    });
  }

  async _spawnQemu(qemuPath, diskPath, ramMb, cpus, accelMode, extraDisks = [], cpuProfile = 'Nehalem', guestArch = 'x86_64') {
    const isMac = process.platform === 'darwin';
    const isArm64Guest = guestArch === 'arm64';
    const isWhpx = accelMode === 'whpx';
    const isHvf = accelMode === 'hvf';
    const machineArg = isArm64Guest ? 'virt' : (isWhpx ? 'pc,hpet=off' : 'pc');
    let accelArgs;
    if (isArm64Guest) {
      if (isHvf) {
        accelArgs = ['-accel', 'hvf', '-cpu', 'host'];
      } else {
        accelArgs = ['-accel', 'tcg,thread=multi', '-cpu', 'max'];
      }
    } else if (isWhpx) {
      accelArgs = ['-accel', 'whpx,kernel-irqchip=off', '-cpu', cpuProfile];
    } else if (isHvf) {
      accelArgs = ['-accel', 'hvf', '-cpu', 'host'];
    } else {
      accelArgs = ['-accel', 'tcg,thread=multi', '-cpu', 'Nehalem'];
    }

    const firmwareArgs = [];
    if (isArm64Guest) {
      const { codeFd, varsFd } = this.getArm64FirmwarePaths(qemuPath);
      if (!codeFd || !varsFd) {
        throw new Error('ARM64 UEFI firmware (edk2-aarch64-code.fd / edk2-aarch64-vars.fd) tapılmadı.');
      }
      const varsCopyDir = path.join(this.getImagesDir(), '_efi');
      fs.mkdirSync(varsCopyDir, { recursive: true });
      const varsCopyPath = path.join(varsCopyDir, 'edk2-aarch64-vars.fd');
      if (!fs.existsSync(varsCopyPath) || fs.statSync(varsCopyPath).size < 1024 * 1024) {
        fs.copyFileSync(varsFd, varsCopyPath);
      }
      firmwareArgs.push(
        '-drive', `if=pflash,format=raw,readonly=on,file=${codeFd}`,
        '-drive', `if=pflash,format=raw,file=${varsCopyPath}`
      );
    }

    const extraDriveArgs = [];
    for (const d of (Array.isArray(extraDisks) ? extraDisks : [])) {
      if (d && fs.existsSync(d)) {
        extraDriveArgs.push('-drive', `file=${d},format=qcow2,if=virtio`);
      }
    }

    const qemuDir = path.dirname(qemuPath);
    const macDataDir = isMac ? path.resolve(qemuDir, '..', 'share', 'qemu') : '';
    const macModuleDir = isMac ? path.resolve(qemuDir, '..', 'lib', 'qemu') : '';
    const dataArgs = (macDataDir && fs.existsSync(path.join(macDataDir, 'bios-256k.bin')))
      ? ['-L', macDataDir]
      : [];
    const network = await qemuForwarding(port => this._log(`Optional QEMU forwarding port ${port} already in use; skipped`));
    const isRhcsaTasks = String(this.activeExamId || '').includes('exam-tasks-rhcsa') || String(diskPath || '').toLowerCase().includes('exam-tasks-rhcsa');
    const lanArgs = isRhcsaTasks && this._guestHasLan(guestArch)
      ? [
          '-netdev', 'socket,id=lan0,listen=127.0.0.1:14300',
          '-device', 'virtio-net-pci,netdev=lan0,mac=52:54:00:12:34:10'
        ]
      : [];
    // ARM UEFI hər açılışda ~5 s "Esc bas" gözləyir və şəbəkədən yükləmə ROM-unu oxuyur; laboratoriyaya heç biri lazım deyil
    const fastBootArgs = isMac && isArm64Guest
      ? ['-boot', 'menu=on,splash-time=0', '-global', 'virtio-net-pci.romfile=']
      : [];
    const vncDisplay = await this._pickVncDisplay(0);
    const args = [
      '-machine', machineArg,
      '-m', String(ramMb),
      '-smp', accelMode === 'whpx' && cpuProfile === 'host'
        ? `${cpus},sockets=1,cores=${cpus},threads=1` : String(cpus),
      ...accelArgs,
      ...fastBootArgs,
      ...dataArgs,
      ...firmwareArgs,
      '-drive', `file=${diskPath},format=${diskPath.endsWith('.qcow2') ? 'qcow2' : 'raw'},if=virtio`,
      ...extraDriveArgs,
      '-netdev', network,
      '-device', 'virtio-net-pci,netdev=net0,mac=52:54:00:12:34:56',
      ...lanArgs,
      ...this._arm64ConsoleArgs(isArm64Guest),
      '-display', 'none',
      '-vnc', `127.0.0.1:${vncDisplay}`,
      '-qmp', 'tcp:127.0.0.1:14400,server=on,wait=off',
      '-monitor', 'none',
      '-serial', accelMode === 'whpx' ? 'stdio' : 'none'
    ];

    const spawnEnv = Object.assign({}, process.env);
    if (macModuleDir && fs.existsSync(macModuleDir)) {
      spawnEnv.QEMU_MODULE_DIR = macModuleDir;
    }
    this._lastQemuLaunch = { qemuPath, diskPath, ramMb, cpus, accelMode, cpuProfile, guestArch };
    this._vm1VncPort = 5900 + vncDisplay;
    this._ensureVncProxy(this._vm1VncPort, 6085, 14400).catch(() => {});

    this.lastVmError = '';
    return new Promise((resolve, reject) => {
      const child = spawn(qemuPath, args, {
        detached: false,
        windowsHide: true,
        cwd: qemuDir,
        env: spawnEnv,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let stderrTail = '';
      let settled = false;
      let serialTail = '';
      child.lastSerialAt = Date.now();
      if (child.stdout) child.stdout.on('data', (buf) => {
        child.lastSerialAt = Date.now();
        serialTail = (serialTail + buf.toString('utf8')).slice(-8192);
        if (/\blogin:\s|Reached target Multi-User System/i.test(serialTail)) child.guestBootReached = true;
        const fault = guestBootFault(serialTail);
        if (fault && !child.bootFault) {
          child.bootFault = fault;
          this._log(`QEMU serial boot fault: ${fault}`);
        }
      });

      if (child.stderr) {
        child.stderr.on('data', (buf) => {
          stderrTail = (stderrTail + buf.toString('utf8')).slice(-4000);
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
        this._log(`QEMU spawn error: ${err?.message || err}`);
        this.lastVmError = err.message || 'QEMU işə düşmədi';
        if (!settled) {
          settled = true;
          reject(err);
        } else if (this.vmProcess === child) {
          this.status = 'stopped';
          this.vmProcess = null;
        }
      });

      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        const stderrText = stderrTail.trim();
        const busyPort = parseHostPortConflict(stderrText);
        const msg = busyPort
          ? `VM açılmadı: kompüterdə ${busyPort} portu məşğuldur (başqa proqram və ya əvvəlki VM istifadə edir). Həmin proqramı bağlayıb yenidən cəhd edin.`
          : (stderrText || `QEMU dayandı (exit code ${code}, signal ${signal || 'none'})`);
        this._log(`QEMU exited: code=${code} signal=${signal || 'none'} stderr=${stderrText || '(empty)'}`);
        if (!settled) {
          settled = true;
          const exitErr = new Error(msg);
          if (busyPort) exitErr.code = 'HOST_PORT_BUSY';
          reject(exitErr);
        } else if (this.vmProcess === child) {
          if (this.status === 'running') {
            this.lastVmError = msg;
          }
          if (this.vmProcess === child) {
            this.status = 'stopped';
            this.vmProcess = null;
          }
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

  prepareAndStartLab(options = {}) {
    const start = this._labStartQueue.then(() => this._prepareAndStartLab(options));
    this._labStartQueue = start.catch(() => {});
    return start;
  }

  async _prepareAndStartLab(options = {}) {
    if (this._qemuBootPlan?.restartPromise) {
      await this._qemuBootPlan.restartPromise.catch(() => {});
    }
    if (this._stoppingPromise) {
      try { await this._stoppingPromise; } catch (_) {}
    }
    const userDataDir = String(options.userDataDir || '');
    const examId = String(options.examId || 'rhcsa-1');
    const meta = resolvePackMeta(examId);
    if (meta.hostUnavailable) throw new Error(meta.hostUnavailableReason);

    // Ensure on-demand runtime (QEMU + Python + zstd) exists in %LOCALAPPDATA%\EduTime\runtime\
    const rt = await this.ensureRuntimeInstalled(options.onProgress);
    const qemuPath = rt.qemuPath || pcCheck.findLocalHypervisorPaths(userDataDir).qemuPath;
    if (!qemuPath) {
      throw new Error('QEMU mühərriki quraşdırıla bilmədi. İnternet bağlantısını yoxlayın.');
    }

    // If same pack VM/supervisor is already running, reuse it immediately
    if (this.vmProcess && !this.vmProcess.killed && this.activeBaseSlug === meta.slug && !options.forceRestart) {
      if (this.vmType === 'whpx-bundle') {
        return {
          started: true,
          reused: true,
          engine: 'whpx-bundle',
          accel: this.lastAccel || 'whpx',
          sshPort: 2201,
          webPort: 9095,
          webUrl: 'http://127.0.0.1:9095',
          diskPath: this.activeDiskPath
        };
      }
      const isTasks = meta.slug.includes('exam-tasks') || Boolean(meta.practiceMode);
      this._ensureVncProxy(this._vm1VncPort || 5900, 6085, 14400).catch(() => {});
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
    this._envProbeInFlight = false;
    this._envReadyState = null;

    let imagePath = String(options.imagePath || '');
    if (!imagePath || !fs.existsSync(imagePath)) {
      const installed = this.findInstalledBaseDisk(examId, userDataDir);
      if (installed) imagePath = installed;
    }
    if (imagePath && fs.existsSync(imagePath) && this._isPackImageOutdated(meta, imagePath)) {
      this._log(`Outdated image detected for ${meta.id} (expected ${meta.imageVersion}); removing old image so fresh copy downloads`);
      try { await this.deletePack(meta.id, userDataDir); } catch (_) {}
      this.safeUnlink(this._getPackVersionMarkerPath(meta.slug));
      try {
        const stateDir = this.getSandboxStateDir();
        this.safeUnlink(path.join(stateDir, `os_${meta.id}.qcow2`));
      } catch (_) {}
      const what = meta.id === 'exam-tasks-rhcsa' ? 'imajı yenilənib (nmtui/NetworkManager daxil)' : 'paketi yenilənib';
      throw new Error(`${meta.title || meta.id} ${what}. Köhnə imaj silindi — zəhmət olmasa yenidən "Endir" düyməsini basın.`);
    }
    if (!imagePath || !fs.existsSync(imagePath)) {
      const zstCandidate = this.findLocalZstArchive(examId, userDataDir);
      if (zstCandidate) imagePath = zstCandidate;
    }

    const lowerImg = (imagePath || meta.slug).toLowerCase();
    this.activeZstPath = imagePath.endsWith('.zst') ? imagePath : '';
    this.activeLabsDir = this.getSessionsDir(userDataDir);

    let baseDiskPath = imagePath;
    if (imagePath && imagePath.endsWith('.zst') && fs.existsSync(imagePath)) {
      this.status = 'decompressing';
      const unpacked = await this.unpackZstToPack({ zstPath: imagePath, examId, userDataDir, onProgress: options.onProgress });
      baseDiskPath = unpacked.diskPath;
    }

    if (meta.guestArch !== 'arm64' && (meta.id === 'cks-exam' || meta.id === 'cka-exam') && baseDiskPath && fs.existsSync(baseDiskPath)) {
      const track = meta.id === 'cks-exam' ? 'cks' : 'cka';
      if (path.basename(baseDiskPath).toLowerCase() === cksPack.bundleName(track)) {
        baseDiskPath = path.join(path.dirname(baseDiskPath), `${track}-exam.qcow2`);
      }
      baseDiskPath = await cksPack.ensurePatchedBase(baseDiskPath, options.onProgress, track);
    }
    if (!baseDiskPath || !fs.existsSync(baseDiskPath)) {
      throw new Error('Lab / imtahan disk faylı tapılmadı. Əvvəlcə paketi yükləyin və ya hazır faylı seçin.');
    }

    const isWhpxBundle = meta.format === 'whpx-bundle' || this._isWhpxBundleDirValid(baseDiskPath);
    if (isWhpxBundle) {
      if (!this._isWhpxBundleDirValid(baseDiskPath)) {
        throw new Error('WHPX imtahan paketi natamamdır (disks/node1.qcow2, disks/node2-base.qcow2 və ya app/win_supervisor.py tapılmadı).');
      }
      const isMac = process.platform === 'darwin';
      // Mac paketi öz Python-unu gətirir (python/bin/python3), ayrıca runtime endirmək lazım deyil
      const bundlePython = path.join(baseDiskPath, 'python', 'bin', 'python3');
      const pythonPath = (isMac && fs.existsSync(bundlePython) ? bundlePython : '') || rt.pythonPath || this.getRuntimePythonPath();
      if (!pythonPath) {
        throw new Error(isMac
          ? 'Paketin içində Python tapılmadı (python/bin/python3). Paketi silib yenidən quraşdırın.'
          : 'Python 3.12 runtime tapılmadı (%LOCALAPPDATA%\\EduTime\\runtime\\python\\python.exe).');
      }
      const bundleQemuPath = isMac ? this.getRuntimeQemuAarch64Path() : qemuPath;
      if (!bundleQemuPath) {
        throw new Error('qemu-system-aarch64 tapılmadı. Apple Silicon ARM64 runtime paketini yeniləyin.');
      }
      const qemuDir = path.dirname(bundleQemuPath);
      const qemuImgPath = path.join(qemuDir, process.platform === 'win32' ? 'qemu-img.exe' : 'qemu-img');
      if (!fs.existsSync(qemuImgPath)) {
        throw new Error('qemu-img tapılmadı.');
      }

      if (isMac) {
        await this._cleanupMacOrphans(this.getSessionsDir(userDataDir));
        const busyPorts = await this._findBusyPorts(WHPX_BUNDLE_PORTS);
        if (busyPorts.length) {
          throw new Error(`İmtahan açılmadı: kompüterdə ${busyPorts.join(', ')} portu məşğuldur (başqa proqram istifadə edir). Həmin proqramı bağlayıb yenidən cəhd edin.`);
        }
      }
      await this._cleanupWindowsPortsAndOrphans(WHPX_BUNDLE_PORTS, this.getSessionsDir(userDataDir));

      const sessDir = path.join(this.getSessionsDir(userDataDir), `sess_${Date.now().toString(36)}`);
      const repoCacheDir = path.join(this.getLocalEduTimeDir(), 'cache', 'rhcsa-repo');
      fs.mkdirSync(sessDir, { recursive: true });
      fs.mkdirSync(repoCacheDir, { recursive: true });

      this.activeOverlayPath = '';
      this.activeSessionDir = sessDir;
      this.activeDiskPath = baseDiskPath;
      this.activeBaseSlug = meta.slug;
      this.vmType = 'whpx-bundle';
      this.status = 'running';
      this.vmStartedAt = Date.now();
      this._bootReady = false;
      this._bootPhase = '';
      this.lastAccel = process.env.RHCSA_QEMU_ACCEL || (isMac ? 'hvf' : 'whpx');
      this._lastLoggedEnvSig = '';
      this._log(`Launching WHPX bundle supervisor: examId=${examId} bundle=${baseDiskPath} sess=${sessDir}`);

      this.vmProcess = await this._spawnWhpxSupervisor({
        pythonPath,
        bundleDir: baseDiskPath,
        sessDir,
        qemuPath: bundleQemuPath,
        qemuImgPath,
        repoCacheDir,
        examId
      });
      this._log(`WHPX supervisor started (pid=${this.vmProcess?.pid || '?'})`);

      return {
        started: true,
        engine: 'whpx-bundle',
        accel: this.lastAccel,
        sshPort: 2201,
        webPort: 9095,
        webUrl: 'http://127.0.0.1:9095',
        diskPath: baseDiskPath,
        sessionDir: sessDir
      };
    }

    let defaultRamMb = os.totalmem() >= 10 * (1024 ** 3) ? 4096 : 3072;
    let defaultCpus = process.platform === 'darwin'
      ? Math.min(4, Math.max(2, (os.cpus() || []).length || 2))
      : 2;
    if (meta.ramMb) {
      defaultRamMb = meta.ramMb;
    } else if (lowerImg.includes('exam-tasks-k8s')) {
      defaultRamMb = os.totalmem() >= 8 * (1024 ** 3) ? 3072 : 2560;
    } else if (lowerImg.includes('exam-tasks-rhcsa')) {
      defaultRamMb = os.totalmem() >= 10 * (1024 ** 3) ? 3072 : 2560;
    }
    if (meta.cpus) {
      defaultCpus = meta.cpus;
    }
    if (process.platform === 'darwin' && meta.guestArch === 'arm64') defaultRamMb = macVmRamMb(meta);
    const ramMb = Number(options.ramMb || defaultRamMb);
    const cpus = Number(options.cpus || defaultCpus);
    this.activeExamId = meta.id;

    let bootDiskPath = baseDiskPath;
    this.activeOverlayPath = '';
    this.activeSessionDir = '';
    const isSandbox = Boolean(options.sandboxMode);
    const extraDisks = isSandbox ? this._getSandboxDiskPaths(meta.id) : [];
    if (baseDiskPath.endsWith('.qcow2')) {
      if (isSandbox) {
        const persistentOverlay = await this.createOrReusePersistentOverlay(qemuPath, baseDiskPath, meta.id);
        if (!persistentOverlay) {
          throw new Error(`${meta.title || meta.id} üçün sandbox overlay diski yaradıla bilmədi.`);
        }
        bootDiskPath = persistentOverlay;
      } else {
        const overlay = await this.createSessionOverlay(qemuPath, baseDiskPath, userDataDir);
        if (!overlay) {
          throw new Error(`${meta.title || meta.id} üçün təmiz sessiya overlay diski yaradıla bilmədi.`);
        }
        bootDiskPath = overlay;
        this.activeOverlayPath = overlay;
      }
    } else if (K8S_MOCK_IDS.includes(meta.id)) {
      throw new Error(`${meta.title || meta.id} üçün qcow2 əsas disk tələb olunur.`);
    }
    this.activeBaseDiskPath = baseDiskPath;
    this.activeDiskPath = bootDiskPath;
    this.activeBaseSlug = meta.slug;

    this.vmType = 'qemu';
    this.status = 'running';
    this.vmStartedAt = Date.now();
    this._bootReady = false;
    this._bootPhase = '';
    this._lastLoggedEnvSig = '';
    const guestArch = meta.guestArch === 'arm64' ? 'arm64' : 'x86_64';
    const launchQemuPath = guestArch === 'arm64'
      ? (this.getRuntimeQemuAarch64Path() || qemuPath)
      : qemuPath;
    if (guestArch === 'arm64' && !/qemu-system-aarch64/i.test(path.basename(launchQemuPath || ''))) {
      throw new Error('qemu-system-aarch64 tapılmadı. Apple Silicon ARM64 runtime paketini yeniləyin.');
    }
    this._log(`Launching QEMU: examId=${examId} slug=${meta.slug} arch=${guestArch} ram=${ramMb}MB cpus=${cpus} sandbox=${isSandbox} extraDisks=${extraDisks.length} disk=${bootDiskPath}`);
    if (process.platform === 'darwin') {
      this._qemuBootPlan = null;
      const accelCandidates = (guestArch === 'arm64' && process.arch === 'arm64') || (guestArch === 'x86_64' && process.arch === 'x64')
        ? ['hvf', 'tcg']
        : ['tcg'];
      let lastSpawnErr = null;
      for (const accel of accelCandidates) {
        try {
          this.vmProcess = await this._spawnQemu(launchQemuPath, bootDiskPath, ramMb, cpus, accel, extraDisks, 'Nehalem', guestArch);
          this.lastAccel = accel;
          lastSpawnErr = null;
          break;
        } catch (spawnErr) {
          lastSpawnErr = spawnErr;
          this._log(`QEMU accel=${accel} failed (${spawnErr?.message || spawnErr})`);
          if (spawnErr?.code === 'HOST_PORT_BUSY') break; // port məşğuldursa, başqa accel ilə təkrar cəhd eyni xətanı verəcək
        }
      }
      if (lastSpawnErr) {
        this.status = 'stopped';
        throw lastSpawnErr;
      }
    } else {
      const acceleration = selectQemuAcceleration();
      if (acceleration.reason) this._log(acceleration.reason);
      this._qemuBootPlan = acceleration.retryGuestBoot ? {
        profile: acceleration, qemuPath, bootDiskPath, ramMb, cpus, extraDisks,
        startedAt: Date.now(), guestAlive: false, ready: false, attempted: false
      } : null;
      try {
        this.vmProcess = await this._spawnQemu(qemuPath, bootDiskPath, ramMb, cpus, acceleration.mode, extraDisks, acceleration.cpu);
        this.lastAccel = acceleration.mode;
      } catch (error) {
        if (acceleration.mode !== 'whpx') throw error;
        if (acceleration.fallbackCpu) {
          try {
            this._log(`Native WHPX profile failed; retrying ${acceleration.fallbackCpu}`);
            this.vmProcess = await this._spawnQemu(qemuPath, bootDiskPath, ramMb, cpus, 'whpx', extraDisks, acceleration.fallbackCpu);
            this.lastAccel = 'whpx';
          } catch (_) {}
        }
        if (!this.vmProcess) {
          this._log(`WHPX failed (${error?.message || error}), falling back to accel=tcg`);
          this._qemuBootPlan = null;
          this.vmProcess = await this._spawnQemu(qemuPath, bootDiskPath, ramMb, cpus, 'tcg', extraDisks);
          this.lastAccel = 'tcg';
        }
      }
    }
    this._log(`QEMU started with accel=${this.lastAccel} (pid=${this.vmProcess?.pid || '?'})`);

    const isK8sMock = K8S_MOCK_IDS.includes(meta.id);
    const isTasks = lowerImg.includes('exam-tasks') || Boolean(meta.practiceMode);
    const webPort = isK8sMock ? 8088 : (isTasks ? 5055 : 9095);
    const webUrl = isK8sMock
      ? 'http://127.0.0.1:8088/'
      : (isTasks ? 'http://127.0.0.1:5055' : 'http://127.0.0.1:9095');
    return {
      started: true,
      engine: `qemu-${this.lastAccel}`,
      accel: this.lastAccel,
      sshPort: 2222,
      webPort,
      webUrl,
      fallbackWebUrl: 'http://127.0.0.1:8088/',
      diskPath: bootDiskPath
    };
  }

  async _retryQemuGuestBoot(reason) {
    const plan = this._qemuBootPlan;
    if (!plan || plan.ready || this._stoppingPromise) return false;
    if (plan.restartPromise) return plan.restartPromise;
    if (plan.attempted) return false;
    plan.attempted = true;
    this._log(`WHPX guest boot failed (${reason}); retrying with TCG`);
    plan.restartPromise = (async () => {
      const old = this.vmProcess;
      if (old && old.exitCode == null && old.signalCode == null) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Previous QEMU did not stop')), 10000);
          old.once('exit', () => { clearTimeout(timer); resolve(); });
          try { old.kill('SIGKILL'); } catch (error) { clearTimeout(timer); reject(error); }
        });
      }
      if (this._qemuBootPlan !== plan || this._stoppingPromise) return false;
      this.vmProcess = null;
      this._closeSanitizerProxy();
      this.vmStartedAt = Date.now();
      this._bootReady = false;
      this._bootPhase = '';
      const child = await this._spawnQemu(plan.qemuPath, plan.bootDiskPath, plan.ramMb, plan.cpus, 'tcg', plan.extraDisks);
      if (this._qemuBootPlan !== plan || this._stoppingPromise) {
        child.kill('SIGKILL');
        return false;
      }
      this.vmProcess = child;
      this.status = 'running';
      this.lastAccel = 'tcg';
      return true;
    })().catch(error => {
      this.lastVmError = error.message || 'TCG retry failed';
      this.status = 'stopped';
      this._log(this.lastVmError);
      return false;
    }).finally(() => {
      if (this._qemuBootPlan === plan) this._qemuBootPlan = null;
    });
    return plan.restartPromise;
  }

  async _recoverBootIfNeeded() {
    const plan = this._qemuBootPlan;
    if (plan?.restartPromise) return plan.restartPromise;
    if (this.lastAccel !== 'whpx') return false;
    const reason = bootFallbackReason(plan, this.vmProcess);
    return reason ? this._retryQemuGuestBoot(reason) : false;
  }

  _closeSanitizerProxy() {
    if (this._proxyServer) {
      try { this._proxyServer.close(); } catch (_) {}
      this._proxyServer = null;
    }
    this._proxyPort = 0;
    this._proxyTargetPort = 0;
    this._envProbeInFlight = false;
    this._envReadyState = null;
    this._lastLoggedEnvSig = '';
  }

  _closeVncProxy() {
    if (this._vncProxies instanceof Map) {
      for (const srv of this._vncProxies.values()) {
        try { srv.close(); } catch (_) {}
      }
      this._vncProxies.clear();
    }
    if (this._vncProxyServer) {
      try { this._vncProxyServer.close(); } catch (_) {}
      this._vncProxyServer = null;
    }
    this._vncProxyPort = 0;
    this._vncTargetPort = 0;
  }

  // arm64-v2 diskində VM1-VM2 şəbəkəsinin (lan0) sazlaması yoxdur: kart qoşulanda sistem onu 2 dəqiqə gözləyir
  // (açılış 11 s əvəzinə 131 s). arm64-v3-dən disk bu şəbəkəni tanıyır, ona görə paketdə arm64Lan: true yazılıb.
  _guestHasLan(guestArch) {
    if (guestArch !== 'arm64') return true;
    return PACK_REGISTRY.find((p) => p.id === 'exam-tasks-rhcsa')?.arm64Lan === true;
  }

  // ARM "virt" maşınında standart ekran və klaviatura yoxdur, onlarsız VNC konsolu boş qalır.
  _arm64ConsoleArgs(isArm64Guest) {
    return isArm64Guest
      ? ['-device', 'virtio-gpu-pci', '-device', 'qemu-xhci', '-device', 'usb-kbd', '-device', 'usb-tablet']
      : [];
  }

  // Mac: 5900 portunu Screen Sharing tuta bilər, onda QEMU ümumiyyətlə açılmır. Boş ekran nömrəsi seçilir.
  async _pickVncDisplay(preferred) {
    if (process.platform !== 'darwin') return preferred;
    const busy = (port, host) => new Promise((resolve) => {
      const sock = net.createConnection({ host, port });
      const done = (v) => { try { sock.destroy(); } catch (_) {} resolve(v); };
      sock.setTimeout(400, () => done(true));
      sock.once('connect', () => done(true));
      sock.once('error', () => done(false));
    });
    for (const d of [preferred, ...Array.from({ length: 20 }, (_, i) => 10 + preferred * 20 + i)]) {
      if (!(await busy(5900 + d, '127.0.0.1')) && !(await busy(5900 + d, '::1'))) return d;
    }
    return preferred;
  }

  getSecondVmStatus() {
    const alive = Boolean(this.vm2Process && !this.vm2Process.killed && this.vm2Status === 'running');
    return {
      running: alive,
      status: alive ? 'running' : (this.vm2Status || 'stopped'),
      vncUrl: 'http://127.0.0.1:6086/vnc.html',
      httpPort: 5057,
      wsPort: 5058,
      sshPort: 2223,
      lanPeer: '127.0.0.1:14300',
      mac: '52:54:00:12:34:20',
      error: this.lastVm2Error || ''
    };
  }

  async stopSecondVm() {
    if (this.vm2Process) {
      const pid = this.vm2Process.pid;
      try { this.vm2Process.kill('SIGKILL'); } catch (_) {}
      if (process.platform === 'win32' && pid) {
        await new Promise((res) => {
          execFile('taskkill', ['/F', '/PID', String(pid), '/T'], { windowsHide: true }, () => res());
        });
      }
      this.vm2Process = null;
    }
    if (this._vncProxies instanceof Map && this._vncProxies.has(6086)) {
      try { this._vncProxies.get(6086).close(); } catch (_) {}
      this._vncProxies.delete(6086);
    }
    this.vm2Status = 'stopped';
    return { stopped: true };
  }

  async startSecondVm(options = {}) {
    if (this.vm2Process && !this.vm2Process.killed && this.vm2Status === 'running') {
      return { ok: true, alreadyRunning: true, ...this.getSecondVmStatus() };
    }
    if (!this._lastQemuLaunch || !this._lastQemuLaunch.qemuPath || !this.activeBaseDiskPath) {
      return { ok: false, error: 'Əvvəlcə əsas VM (VM 1) başladılmalıdır.' };
    }
    const { qemuPath, accelMode, cpuProfile, guestArch } = this._lastQemuLaunch;
    if (!this._guestHasLan(guestArch)) {
      return { ok: false, error: 'İkinci VM Mac diskində hələ yoxdur. Digər tapşırıqlar adi qaydada işləyir.' };
    }
    const baseDisk = this.activeBaseDiskPath;
    if (!fs.existsSync(baseDisk) || !baseDisk.endsWith('.qcow2')) {
      return { ok: false, error: 'VM 2 üçün əsas qcow2 disk faylı tapılmadı.' };
    }
    const ramMb = Number(options.ramMb || Math.min(2048, this._lastQemuLaunch.ramMb || 2048));
    const cpus = Number(options.cpus || Math.min(2, this._lastQemuLaunch.cpus || 2));

    const vm2Dir = path.join(this.getImagesDir(), '_vm2');
    fs.mkdirSync(vm2Dir, { recursive: true });
    const vm2Overlay = path.join(vm2Dir, 'exam-tasks-rhcsa-vm2.qcow2');
    // Mac: əsas disk yenilənibsə, köhnə VM 2 qatı ona uyğun gəlmir, yenisi yaradılır.
    if (process.platform === 'darwin' && fs.existsSync(vm2Overlay)
      && fs.statSync(baseDisk).mtimeMs > fs.statSync(vm2Overlay).birthtimeMs) {
      try { fs.unlinkSync(vm2Overlay); } catch (_) {}
    }
    if (!fs.existsSync(vm2Overlay)) {
      const imgExe = path.join(path.dirname(qemuPath), process.platform === 'win32' ? 'qemu-img.exe' : 'qemu-img');
      await new Promise((resolve) => {
        execFile(
          imgExe,
          ['create', '-f', 'qcow2', '-F', 'qcow2', '-b', baseDisk, vm2Overlay],
          { timeout: 20000, windowsHide: true },
          () => resolve()
        );
      });
    }
    if (!fs.existsSync(vm2Overlay)) {
      return { ok: false, error: 'VM 2 overlay diski yaradıla bilmədi.' };
    }
    this.vm2OverlayPath = vm2Overlay;

    const isArm64Guest = guestArch === 'arm64';
    const machineArg = isArm64Guest ? 'virt' : (accelMode === 'whpx' ? 'pc,hpet=off' : 'pc');
    let accelArgs;
    if (accelMode === 'whpx') {
      accelArgs = ['-accel', 'whpx,kernel-irqchip=off', '-cpu', cpuProfile || 'Nehalem'];
    } else if (accelMode === 'hvf') {
      accelArgs = ['-accel', 'hvf', '-cpu', 'host'];
    } else {
      accelArgs = ['-accel', 'tcg,thread=multi', '-cpu', isArm64Guest ? 'max' : 'Nehalem'];
    }

    const firmwareArgs = [];
    if (isArm64Guest) {
      const { codeFd, varsFd } = this.getArm64FirmwarePaths(qemuPath);
      if (!codeFd || !varsFd) {
        return { ok: false, error: 'ARM64 UEFI firmware tapılmadı.' };
      }
      const varsCopyDir = path.join(this.getImagesDir(), '_efi');
      fs.mkdirSync(varsCopyDir, { recursive: true });
      const varsCopyPath = path.join(varsCopyDir, 'edk2-aarch64-vars-vm2.fd');
      if (!fs.existsSync(varsCopyPath) || fs.statSync(varsCopyPath).size < 1024 * 1024) {
        fs.copyFileSync(varsFd, varsCopyPath);
      }
      firmwareArgs.push(
        '-drive', `if=pflash,format=raw,readonly=on,file=${codeFd}`,
        '-drive', `if=pflash,format=raw,file=${varsCopyPath}`
      );
    }

    const qemuDir = path.dirname(qemuPath);
    const isMac = process.platform === 'darwin';
    const macDataDir = isMac ? path.resolve(qemuDir, '..', 'share', 'qemu') : '';
    const macModuleDir = isMac ? path.resolve(qemuDir, '..', 'lib', 'qemu') : '';
    const dataArgs = (macDataDir && fs.existsSync(path.join(macDataDir, 'bios-256k.bin'))) ? ['-L', macDataDir] : [];
    const spawnEnv = Object.assign({}, process.env);
    if (macModuleDir && fs.existsSync(macModuleDir)) spawnEnv.QEMU_MODULE_DIR = macModuleDir;
    const vncDisplay = await this._pickVncDisplay(1);

    const args = [
      '-machine', machineArg,
      '-m', String(ramMb),
      '-smp', accelMode === 'whpx' && cpuProfile === 'host'
        ? `${cpus},sockets=1,cores=${cpus},threads=1` : String(cpus),
      ...accelArgs,
      ...dataArgs,
      ...firmwareArgs,
      '-drive', `file=${vm2Overlay},format=qcow2,if=virtio`,
      '-netdev', 'user,id=net0,hostfwd=tcp:127.0.0.1:2223-:22,hostfwd=tcp:127.0.0.1:5057-:5055,hostfwd=tcp:127.0.0.1:5058-:5056',
      '-device', 'virtio-net-pci,netdev=net0,mac=52:54:00:12:34:56',
      '-netdev', 'socket,id=lan0,connect=127.0.0.1:14300',
      '-device', 'virtio-net-pci,netdev=lan0,mac=52:54:00:12:34:20',
      ...this._arm64ConsoleArgs(isArm64Guest),
      '-display', 'none',
      '-vnc', `127.0.0.1:${vncDisplay}`,
      '-qmp', 'tcp:127.0.0.1:14401,server=on,wait=off',
      '-monitor', 'none',
      '-serial', 'none'
    ];

    this.lastVm2Error = '';
    this.vm2Status = 'starting';
    await this._ensureVncProxy(5900 + vncDisplay, 6086, 14401).catch(() => {});

    return new Promise((resolve) => {
      const child = spawn(qemuPath, args, {
        detached: false,
        windowsHide: true,
        cwd: qemuDir,
        env: spawnEnv,
        stdio: ['ignore', 'ignore', 'pipe']
      });
      this.vm2Process = child;
      let stderrTail = '';
      let settled = false;
      if (child.stderr) {
        child.stderr.on('data', (buf) => { stderrTail = (stderrTail + buf.toString('utf8')).slice(-2000); });
      }
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.vm2Status = 'running';
          resolve({ ok: true, ...this.getSecondVmStatus() });
        }
      }, 2600);
      child.once('error', (err) => {
        clearTimeout(timer);
        this.lastVm2Error = err?.message || 'VM 2 işə düşmədi';
        this.vm2Status = 'stopped';
        this.vm2Process = null;
        if (!settled) {
          settled = true;
          resolve({ ok: false, error: this.lastVm2Error });
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        const msg = stderrTail.trim() || `VM 2 dayandı (exit ${code})`;
        this.lastVm2Error = msg;
        this.vm2Status = 'stopped';
        if (this.vm2Process === child) this.vm2Process = null;
        if (!settled) {
          settled = true;
          resolve({ ok: false, error: msg });
        }
      });
    });
  }

  _buildVncViewerHtml() {
    return `<!DOCTYPE html>
<html lang="az">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>EduTime Konsol</title>
<style>
  *{box-sizing:border-box}
  html,body{margin:0;height:100%;background:#0b0f17;color:#e2e8f0;font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;overflow:hidden;display:flex;flex-direction:column}
  .bar{height:38px;background:#111827;border-bottom:1px solid #1f2937;padding:0 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0}
  .title{display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:700}
  .dot{width:8px;height:8px;border-radius:50%;background:#64748b}
  .dot.ok{background:#10b981;box-shadow:0 0 8px #10b981}
  .dot.err{background:#ef4444}
  .btns{display:flex;align-items:center;gap:6px}
  button{background:#1f2937;border:1px solid #374151;color:#e5e7eb;border-radius:6px;padding:4px 10px;font-size:11.5px;font-weight:600;cursor:pointer}
  button:hover{background:#374151}
  .stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;background:#000;position:relative;overflow:hidden}
  canvas{display:block;flex:none;outline:none;cursor:text}
  .badge{position:absolute;bottom:10px;right:12px;background:rgba(15,23,42,.85);border:1px solid #334155;color:#cbd5e1;font-size:11px;padding:4px 8px;border-radius:6px;pointer-events:none}
</style>
</head>
<body>
<div class="bar">
  <div class="title"><span id="dot" class="dot"></span><span id="status">Konsola qoşulur...</span></div>
  <div class="btns">
    <button id="rebootBtn" title="VM-i GRUB menyusuna yenidən başlat (rd.break / root şifrə sıfırlama üçün)">Yenidən Başlat (GRUB)</button>
    <button id="cadBtn" title="Ctrl+Alt+Del göndər">Ctrl+Alt+Del</button>
    <button id="reconnectBtn">Yenidən qoşul</button>
  </div>
</div>
<div class="stage" id="stage">
  <canvas id="screen" tabindex="0" width="800" height="600"></canvas>
  <div class="badge">root (şifrəsiz) · VM1: 192.168.50.10 · VM2: 192.168.50.20 · RHCSA konteyner: rhcsa</div>
</div>
<script>
(function(){
  const canvas = document.getElementById('screen');
  const stage = document.getElementById('stage');
  const ctx = canvas.getContext('2d', { alpha: false });
  const dot = document.getElementById('dot');
  const statusEl = document.getElementById('status');
  let ws = null, buf = new Uint8Array(0), phase = 'ver', fbW = 800, fbH = 600;
  let imgData = null, reconnectTimer = null, pollTimer = null;
  const held = new Map(); // basılı düymələr: e.code -> göndərilmiş keysym

  function setStatus(txt, cls){ statusEl.textContent = txt; dot.className = 'dot ' + (cls || ''); }
  function appendBuf(chunk){
    const c = new Uint8Array(chunk);
    const n = new Uint8Array(buf.length + c.length);
    n.set(buf, 0); n.set(c, buf.length); buf = n;
  }
  function take(n){ const s = buf.subarray(0, n); buf = buf.subarray(n); return s; }
  function u16(a, o){ return (a[o]<<8) | a[o+1]; }
  function u32(a, o){ return ((a[o]<<24)>>>0) + (a[o+1]<<16) + (a[o+2]<<8) + a[o+3]; }
  function sendBytes(arr){ if (ws && ws.readyState === 1) ws.send(new Uint8Array(arr)); }
  function requestUpdate(inc){
    if (!ws || ws.readyState !== 1) return;
    const b = new Uint8Array(10);
    b[0] = 3; b[1] = inc ? 1 : 0;
    b[2] = 0; b[3] = 0; b[4] = 0; b[5] = 0;
    b[6] = (fbW >> 8) & 255; b[7] = fbW & 255;
    b[8] = (fbH >> 8) & 255; b[9] = fbH & 255;
    ws.send(b);
  }
  function sendKey(keysym, down){
    if (!ws || ws.readyState !== 1 || !keysym) return;
    const b = new Uint8Array(8);
    b[0] = 4; b[1] = down ? 1 : 0;
    b[4] = (keysym >>> 24) & 255; b[5] = (keysym >>> 16) & 255;
    b[6] = (keysym >>> 8) & 255; b[7] = keysym & 255;
    ws.send(b);
  }
  function sendPointer(x, y, mask){
    if (!ws || ws.readyState !== 1) return;
    const b = new Uint8Array(6);
    b[0] = 5; b[1] = mask & 255;
    b[2] = (x >> 8) & 255; b[3] = x & 255;
    b[4] = (y >> 8) & 255; b[5] = y & 255;
    ws.send(b);
  }
  function keyToSym(e){
    const map = {
      Backspace:0xff08, Tab:0xff09, Enter:0xff0d, Escape:0xff1b,
      Insert:0xff63, Delete:0xffff, Home:0xff50, End:0xff57,
      PageUp:0xff55, PageDown:0xff56,
      ArrowLeft:0xff51, ArrowUp:0xff52, ArrowRight:0xff53, ArrowDown:0xff54,
      Shift:0xffe1, Control:0xffe3, Alt:0xffe9, Meta:0xffe7, CapsLock:0xffe5,
      F1:0xffbe, F2:0xffbf, F3:0xffc0, F4:0xffc1, F5:0xffc2, F6:0xffc3,
      F7:0xffc4, F8:0xffc5, F9:0xffc6, F10:0xffc7, F11:0xffc8, F12:0xffc9
    };
    if (e.code === 'ShiftRight') return 0xffe2;
    if (e.code === 'ControlRight') return 0xffe4;
    if (e.code === 'AltRight') return 0xffea;
    if (map[e.key]) return map[e.key];
    if (e.key && e.key.length === 1) {
      const code = e.key.charCodeAt(0);
      if (code >= 0x20 && code <= 0x7e) return code;
      if (code >= 0xa0 && code <= 0xff) return code;
      return 0x01000000 | code;
    }
    return 0;
  }
  // Ekran pəncərə ilə birgə böyüyür və kiçilir, nisbət pozulmur
  function fitCanvas(){
    const k = Math.min(stage.clientWidth / canvas.width, stage.clientHeight / canvas.height);
    if (!(k > 0)) return;
    canvas.style.width = Math.floor(canvas.width * k) + 'px';
    canvas.style.height = Math.floor(canvas.height * k) + 'px';
  }
  new ResizeObserver(fitCanvas).observe(stage);
  function resizeCanvas(w, h){
    if (!w || !h) return;
    fbW = w; fbH = h;
    canvas.width = fbW; canvas.height = fbH;
    fitCanvas();
    imgData = ctx.createImageData(fbW, fbH);
    setStatus('Qoşuldu · ' + fbW + 'x' + fbH + ' (root)', 'ok');
  }
  function process(){
    while (true){
      if (phase === 'ver'){
        if (buf.length < 12) return;
        take(12);
        sendBytes([82,70,66,32,48,48,51,46,48,48,56,10]);
        phase = 'sec_types';
      } else if (phase === 'sec_types'){
        if (buf.length < 1) return;
        const n = buf[0];
        if (n === 0){ setStatus('Bağlantı rədd edildi', 'err'); ws.close(); return; }
        if (buf.length < 1 + n) return;
        const types = Array.from(take(1 + n).subarray(1));
        if (types.includes(1)){
          sendBytes([1]);
          phase = 'sec_res';
        } else {
          setStatus('Konsol parol tələb edir', 'err');
          ws.close(); return;
        }
      } else if (phase === 'sec_res'){
        if (buf.length < 4) return;
        const res = u32(take(4), 0);
        if (res !== 0){ setStatus('Bağlantı xətası', 'err'); ws.close(); return; }
        sendBytes([1]);
        phase = 'server_init';
      } else if (phase === 'server_init'){
        if (buf.length < 24) return;
        const nameLen = u32(buf, 20);
        if (buf.length < 24 + nameLen) return;
        const hdr = take(24 + nameLen);
        resizeCanvas(u16(hdr, 0), u16(hdr, 2));
        sendBytes([0,0,0,0, 32,24,0,1, 0,255,0,255,0,255, 16,8,0, 0,0,0]);
        sendBytes([2,0, 0,3, 0,0,0,0, 0,0,0,1, 255,255,255,33]);
        phase = 'running';
        canvas.focus();
        requestUpdate(false);
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = setInterval(() => { if (phase === 'running') requestUpdate(true); }, 1000);
      } else if (phase === 'running'){
        if (buf.length < 1) return;
        const mtype = buf[0];
        if (mtype === 0){
          if (buf.length < 4) return;
          const nrects = u16(buf, 2);
          let off = 4;
          let resized = false;
          for (let i = 0; i < nrects; i++){
            if (buf.length < off + 12) return;
            const rx = u16(buf, off), ry = u16(buf, off+2);
            const rw = u16(buf, off+4), rh = u16(buf, off+6);
            const enc = u32(buf, off+8);
            off += 12;
            if (enc === 0xFFFFFF21){
              resizeCanvas(rw, rh);
              resized = true;
            } else if (enc === 0){
              const bytesLen = rw * rh * 4;
              if (buf.length < off + bytesLen) return;
              const src = buf.subarray(off, off + bytesLen);
              const dst = imgData.data;
              let s = 0;
              for (let y = 0; y < rh; y++){
                let d = ((ry + y) * fbW + rx) * 4;
                for (let x = 0; x < rw; x++){
                  dst[d]   = src[s+2];
                  dst[d+1] = src[s+1];
                  dst[d+2] = src[s];
                  dst[d+3] = 255;
                  d += 4; s += 4;
                }
              }
              off += bytesLen;
            } else if (enc === 1){
              if (buf.length < off + 4) return;
              const sx = u16(buf, off), sy = u16(buf, off+2);
              off += 4;
              ctx.putImageData(imgData, 0, 0);
              const tmp = ctx.getImageData(sx, sy, rw, rh);
              ctx.putImageData(tmp, rx, ry);
              imgData = ctx.getImageData(0, 0, fbW, fbH);
            } else {
              setStatus('Naməlum ekran kodlaması: ' + enc, 'err');
              ws.close();
              return;
            }
          }
          take(off);
          ctx.putImageData(imgData, 0, 0);
          setTimeout(() => requestUpdate(!resized), 25);
        } else if (mtype === 1){
          if (buf.length < 6) return;
          const ncolors = u16(buf, 4);
          if (buf.length < 6 + ncolors * 6) return;
          take(6 + ncolors * 6);
        } else if (mtype === 2){
          take(1);
        } else if (mtype === 3){
          if (buf.length < 8) return;
          const clen = u32(buf, 4);
          if (buf.length < 8 + clen) return;
          take(8 + clen);
        } else {
          return;
        }
      }
    }
  }
  function scheduleReconnect(){
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, 600);
  }
  function connect(){
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    const old = ws; ws = null;
    if (old) { try { old.close(); } catch(_){} }
    held.clear();
    buf = new Uint8Array(0); phase = 'ver';
    setStatus('Konsola qoşulur...', '');
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const sock = new WebSocket(proto + '//' + location.host + '/websockify');
    ws = sock;
    sock.binaryType = 'arraybuffer';
    // Köhnə soketin gecikmiş hadisələri yeni bağlantıya toxunmur
    sock.onmessage = (ev) => { if (ws !== sock) return; appendBuf(ev.data); process(); };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      phase = 'ver';
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      setStatus('VM konsolu gözlənilir (avtomatik qoşulur)...', 'err');
      scheduleReconnect();
    };
    sock.onerror = () => { if (ws !== sock) return; setStatus('Konsol gözlənilir...', 'err'); };
  }
  // Pəncərə fokusunu itirəndə "buraxıldı" hadisəsi gəlmir, düymə VM-də basılı qalır
  function releaseKeys(){
    for (const sym of held.values()) sendKey(sym, false);
    held.clear();
  }
  stage.addEventListener('click', () => canvas.focus());
  canvas.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyV') { e.preventDefault(); e.stopPropagation(); releaseKeys(); pasteText(); return; }
    if (/Mac/.test(navigator.platform) && (e.metaKey || e.key === 'Meta')) {
      if (e.code === 'KeyV') { e.preventDefault(); releaseKeys(); pasteText(); }
      return;
    }
    const sym = keyToSym(e);
    if (!sym) return;
    e.preventDefault(); e.stopPropagation();
    held.set(e.code, sym);
    sendKey(sym, true);
  });
  canvas.addEventListener('keyup', (e) => {
    const sym = held.get(e.code) || keyToSym(e);
    held.delete(e.code);
    if (!sym) return;
    e.preventDefault(); e.stopPropagation();
    sendKey(sym, false);
  });
  canvas.addEventListener('blur', releaseKeys);
  window.addEventListener('blur', releaseKeys);
  let btnMask = 0;
  function coords(e){
    const r = canvas.getBoundingClientRect();
    return [
      Math.max(0, Math.min(fbW-1, Math.round((e.clientX - r.left) * fbW / r.width))),
      Math.max(0, Math.min(fbH-1, Math.round((e.clientY - r.top) * fbH / r.height)))
    ];
  }
  canvas.addEventListener('mousedown', (e) => { canvas.focus(); btnMask |= (1 << e.button); const [x,y]=coords(e); sendPointer(x,y,btnMask); });
  canvas.addEventListener('mouseup', (e) => { btnMask &= ~(1 << e.button); const [x,y]=coords(e); sendPointer(x,y,btnMask); });
  canvas.addEventListener('mousemove', (e) => { const [x,y]=coords(e); sendPointer(x,y,btnMask); });
  document.getElementById('reconnectBtn').addEventListener('click', () => connect());
  async function pasteText(){
    try {
      const txt = await navigator.clipboard.readText();
      for (const ch of (txt || '')) {
        const sym = ch === '\\n' ? 0xff0d : (ch === '\\t' ? 0xff09 : ch.charCodeAt(0));
        if (sym) { sendKey(sym, true); sendKey(sym, false); }
      }
      canvas.focus();
    } catch (_) {}
  }
  document.getElementById('rebootBtn').addEventListener('click', () => {
    setStatus('VM GRUB menyusuna yenidən başladılır (menyu görünəndə e basın)...', '');
    fetch('/reset', { method: 'POST' }).catch(() => {});
    canvas.focus();
  });
  document.getElementById('cadBtn').addEventListener('click', () => {
    sendKey(0xffe3, true); sendKey(0xffe9, true); sendKey(0xffff, true);
    sendKey(0xffff, false); sendKey(0xffe9, false); sendKey(0xffe3, false);
    canvas.focus();
  });
  connect();
})();
</script>
</body>
</html>`;
  }

  _encodeWsBinaryFrame(payload) {
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x82;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x82;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x82;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    return Buffer.concat([header, payload]);
  }

  _sendQmpReset(qmpPort) {
    return new Promise((resolve) => {
      if (!qmpPort) return resolve(false);
      const sock = net.createConnection({ host: '127.0.0.1', port: qmpPort });
      let step = 0;
      const done = (ok) => { try { sock.destroy(); } catch (_) {} resolve(ok); };
      const timer = setTimeout(() => done(false), 3000);
      sock.on('data', () => {
        if (step === 0) {
          step = 1;
          try { sock.write('{"execute":"qmp_capabilities"}\n'); } catch (_) { clearTimeout(timer); done(false); }
        } else if (step === 1) {
          step = 2;
          try { sock.write('{"execute":"system_reset"}\n'); } catch (_) { clearTimeout(timer); done(false); }
        } else {
          clearTimeout(timer);
          done(true);
        }
      });
      sock.on('error', () => { clearTimeout(timer); done(false); });
    });
  }

  _ensureVncProxy(targetPort = 5900, listenPort = 6085, qmpPort = 14400) {
    if (!(this._vncProxies instanceof Map)) this._vncProxies = new Map();
    if (!(this._vncTargets instanceof Map)) this._vncTargets = new Map();
    this._vncTargets.set(listenPort, targetPort);
    if (this._vncProxies.has(listenPort)) {
      return Promise.resolve(`http://127.0.0.1:${listenPort}/vnc.html`);
    }
    return new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        const p = String(req.url || '/').split('?')[0];
        if (req.method === 'OPTIONS') {
          res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
          res.end();
          return;
        }
        if (p === '/health') {
          res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: true, vncPort: targetPort, qmpPort, wsUrl: `ws://127.0.0.1:${listenPort}/websockify` }));
          return;
        }
        if (p === '/reset' && req.method === 'POST') {
          this._sendQmpReset(qmpPort).then((ok) => {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ ok }));
          });
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(this._buildVncViewerHtml());
      });

      server.on('upgrade', (req, socket) => {
        const p = String(req.url || '/').split('?')[0];
        if (p !== '/websockify') {
          socket.destroy();
          return;
        }
        const key = req.headers['sec-websocket-key'];
        if (!key) {
          socket.destroy();
          return;
        }
        const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
        socket.write(
          'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
        );

        const tcp = net.createConnection({ host: '127.0.0.1', port: this._vncTargets.get(listenPort) || targetPort });
        const cleanup = () => {
          try { tcp.destroy(); } catch (_) {}
          try { socket.destroy(); } catch (_) {}
        };
        tcp.on('data', (chunk) => {
          if (socket.destroyed) return;
          try { socket.write(this._encodeWsBinaryFrame(chunk)); } catch (_) { cleanup(); }
        });
        tcp.on('error', cleanup);
        tcp.on('close', cleanup);

        let wsBuf = Buffer.alloc(0);
        socket.on('data', (chunk) => {
          wsBuf = Buffer.concat([wsBuf, chunk]);
          while (wsBuf.length >= 2) {
            const opcode = wsBuf[0] & 0x0f;
            const masked = (wsBuf[1] & 0x80) !== 0;
            let len = wsBuf[1] & 0x7f;
            let off = 2;
            if (len === 126) {
              if (wsBuf.length < 4) return;
              len = wsBuf.readUInt16BE(2);
              off = 4;
            } else if (len === 127) {
              if (wsBuf.length < 10) return;
              len = Number(wsBuf.readBigUInt64BE(2));
              off = 10;
            }
            const maskLen = masked ? 4 : 0;
            if (wsBuf.length < off + maskLen + len) return;
            const mask = masked ? wsBuf.subarray(off, off + 4) : null;
            const payload = Buffer.from(wsBuf.subarray(off + maskLen, off + maskLen + len));
            wsBuf = wsBuf.subarray(off + maskLen + len);
            if (mask) {
              for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
            }
            if (opcode === 0x8) { cleanup(); return; }
            if (opcode === 0x9) {
              try { socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); } catch (_) {}
              continue;
            }
            if (opcode === 0x2 || opcode === 0x1) {
              if (!tcp.destroyed) tcp.write(payload);
            }
          }
        });
        socket.on('error', cleanup);
        socket.on('close', cleanup);
      });

      server.on('error', () => resolve(''));
      server.listen(listenPort, '127.0.0.1', () => {
        if (!(this._vncProxies instanceof Map)) this._vncProxies = new Map();
        this._vncProxies.set(listenPort, server);
        this._vncProxyServer = server;
        this._vncProxyPort = listenPort;
        this._vncTargetPort = targetPort;
        resolve(`http://127.0.0.1:${listenPort}/vnc.html`);
      });
    });
  }

  _patchSimulatorHtml(html, targetPort = 0) {
    let out = String(html || '');
    let patched = false;

    if (Number(targetPort) === 5055) {
      // Fix xterm.js convertEol on real PTY so vim/top/less/nano render cleanly
      if (/convertEol\s*:\s*true/.test(out)) {
        out = out.replace(/convertEol\s*:\s*true/g, 'convertEol: false');
        patched = true;
      }
      // Keep terminal dimensions synced with container on fullscreen/iframe resize
      if (out.includes('terminalContainer') && !out.includes('__EDUTIME_TERM_FIT_FIX__')) {
        const termFixScript = `<script>
window.__EDUTIME_TERM_FIT_FIX__ = true;
(function(){
  function triggerFit(){ try { window.dispatchEvent(new Event('resize')); } catch(e){} }
  function bindObs(){
    var el = document.getElementById('terminalContainer');
    if (!el || typeof ResizeObserver !== 'function') return;
    var t = null;
    new ResizeObserver(function(){
      clearTimeout(t);
      t = setTimeout(triggerFit, 40);
    }).observe(el);
    setTimeout(triggerFit, 180);
    setTimeout(triggerFit, 600);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindObs);
  else bindObs();
})();
</script>`;
        out = out.includes('</body>') ? out.replace('</body>', termFixScript + '</body>') : (out + termFixScript);
        patched = true;
      }
      // Mac: pəncərə 960 px-ə qədər kiçilə bilir, yuxarı zolaq iki sətrə düşüb kəsilməsin
      if (process.platform === 'darwin' && out.includes('</head>') && !out.includes('__edutime_mac_topbar__')) {
        out = out.replace('</head>', `<style id="__edutime_mac_topbar__">
@media (max-width: 1240px) {
  .topbar { gap: 8px !important; padding: 0 10px !important; flex-wrap: nowrap !important; }
  .topbar .brand { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; font-size: 13px !important; }
  .topbar .brand .badge, .topbar .brand .pill { display: none !important; }
  .topbar .controls { flex: 0 0 auto; flex-wrap: nowrap !important; gap: 6px !important; }
  .topbar .controls > * { white-space: nowrap; font-size: 12px !important; padding-left: 9px !important; padding-right: 9px !important; }
  .topbar .controls select { max-width: 190px; }
  .qnav { max-height: 124px !important; }
}
</style></head>`);
        patched = true;
      }
      // Add Exit button in Exam Tasks topbar so fullscreen hides OS chrome cleanly without trapping user
      if (out.includes('submitResults') && !out.includes('__EDUTIME_TASKS_EXIT_BTN__')) {
        const exitTasksScript = `<script>
window.__EDUTIME_TASKS_EXIT_BTN__ = true;
(function(){
  function addExitBtn(){
    var controls = document.querySelector('.topbar .controls');
    if (!controls || document.getElementById('edutimeTasksExitBtn')) return;
    var btn = document.createElement('button');
    btn.id = 'edutimeTasksExitBtn';
    btn.className = 'btn';
    btn.style.cssText = 'border-color:rgba(239,68,68,0.45);color:#fca5a5;background:rgba(239,68,68,0.12);';
    btn.textContent = '← Çıxış';
    btn.onclick = function(){
      try { window.parent.postMessage({ type: 'EDUTIME_MOCK_EXIT' }, '*'); } catch(e){}
    };
    controls.appendChild(btn);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addExitBtn);
  else addExitBtn();
})();
</script>`;
        out = out.includes('</body>') ? out.replace('</body>', exitTasksScript + '</body>') : (out + exitTasksScript);
        patched = true;
      }
      return { html: out, patched };
    }

    const isCksTarget = Number(targetPort) === 8088 || (
      K8S_MOCK_IDS.includes(this.activeExamId) &&
      !out.includes('exam-win') &&
      !out.includes('finish-dlg') &&
      !out.includes('vcpAct')
    );
    if (isCksTarget && !out.includes('__EDUTIME_CKS_BRIDGE_V1__')) {
      const k8sExamIdLiteral = JSON.stringify(K8S_MOCK_IDS.includes(this.activeExamId) ? this.activeExamId : 'cks-exam');
      const cksBridgeScript = `<script>
window.__EDUTIME_CKS_BRIDGE_V1__ = true;
(function () {
  if (window.__edutimeCksBridgeInit) return;
  window.__edutimeCksBridgeInit = true;
  var ACTIVE_K8S_EXAM_ID = ${k8sExamIdLiteral};

  var isGraded = false;
  var lastPostedFp = '';
  var exitInProgress = false;
  var pollTimer = null;

  function fetchJsonSafe(url, timeoutMs) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var t = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, timeoutMs || 3500) : null;
    return fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      if (t) clearTimeout(t);
      if (!r.ok) return null;
      return r.json().catch(function () { return null; });
    }).catch(function () {
      if (t) clearTimeout(t);
      return null;
    });
  }

  function postGradedIfChanged(stateStr, resData) {
    var earned = (resData && (resData.earned !== undefined ? resData.earned : resData.earnedPoints));
    var total = (resData && (resData.total !== undefined ? resData.total : resData.maxPoints));
    var list = (resData && (resData.questions || resData.verdicts || resData.results || resData.tasks)) || [];
    var fp = String(stateStr || '') + ':' + String(earned) + ':' + String(total) + ':' + String(Array.isArray(list) ? list.length : 0);
    if (fp === lastPostedFp) return;
    lastPostedFp = fp;
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: 'EDUTIME_MOCK_GRADED',
          examId: ACTIVE_K8S_EXAM_ID
        }, '*');
      }
    } catch (e) {}
  }

  var checking = false;
  function checkCksStateAndResults() {
    if (checking) return;
    checking = true;
    Promise.resolve().then(function () {
      return fetchJsonSafe('/api/session', 3000).then(function (s) {
        return s || fetchJsonSafe('/simulator/api/session', 3000);
      });
    }).then(function (sess) {
      return fetchJsonSafe('/api/results', 3500).then(function (r) {
        return r || fetchJsonSafe('/simulator/api/results', 3500);
      }).then(function (resData) {
        var stateStr = sess && sess.state ? String(sess.state).toLowerCase() : '';
        var endedState = stateStr === 'stopped' || stateStr === 'ended' || stateStr === 'finished' || stateStr === 'completed';
        var hasNumericResult = Boolean(resData && typeof resData === 'object' && (
          typeof resData.earned === 'number' ||
          typeof resData.total === 'number' ||
          typeof resData.earnedPoints === 'number' ||
          typeof resData.maxPoints === 'number'
        ));
        if (endedState || hasNumericResult) {
          isGraded = true;
          postGradedIfChanged(stateStr, resData);
          ensureButtons();
        }
      });
    }).catch(function () {}).then(function () {
      checking = false;
    });
  }

  function doCksExit(completed) {
    if (exitInProgress) return;
    exitInProgress = true;
    var b1 = document.getElementById('edutime-cks-topbar-exit');
    var b2 = document.getElementById('edutime-cks-results-exit');
    [b1, b2].forEach(function (b) {
      if (b) {
        b.disabled = true;
        b.textContent = 'Çıxılır...';
        b.style.opacity = '0.7';
      }
    });
    if (window.parent && window.parent !== window) {
      try {
        window.parent.postMessage({
          type: 'EDUTIME_MOCK_EXIT',
          examId: ACTIVE_K8S_EXAM_ID,
          completed: Boolean(completed)
        }, '*');
      } catch (e) {}
      return;
    }
    if (window.eduTimeAPI && typeof window.eduTimeAPI.stopLocalLabExam === 'function') {
      try { window.eduTimeAPI.stopLocalLabExam({ wipeFiles: true }); } catch (e) {}
    }
  }

  function ensureExitModal() {
    var root = document.getElementById('edutime-cks-exit-modal');
    if (root) return root;
    root = document.createElement('div');
    root.id = 'edutime-cks-exit-modal';
    root.style.cssText = 'position:fixed;inset:0;z-index:2147483600;background:rgba(2,6,23,0.82);backdrop-filter:blur(6px);display:none;align-items:center;justify-content:center;padding:20px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;';
    root.innerHTML =
      '<div style="width:100%;max-width:420px;background:#0f172a;border:1px solid rgba(148,163,184,0.35);border-radius:14px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.75);color:#f8fafc;">' +
        '<h3 style="margin:0 0 10px;font-size:17px;font-weight:700;color:#fff;">İmtahandan Çıxış</h3>' +
        '<p style="margin:0 0 20px;font-size:13.5px;line-height:1.55;color:#cbd5e1;">İmtahandan çıxmaq istəyirsiniz? Virtual maşın bağlanacaq və sayta qayıdacaqsınız.</p>' +
        '<div style="display:flex;gap:10px;justify-content:flex-end;">' +
          '<button id="edutime-cks-modal-no" type="button" style="padding:8px 18px;border-radius:8px;border:1px solid #334155;background:#1e293b;color:#e2e8f0;font-size:13px;font-weight:600;cursor:pointer;">Xeyr</button>' +
          '<button id="edutime-cks-modal-yes" type="button" style="padding:8px 20px;border-radius:8px;border:1px solid #ef4444;background:#dc2626;color:#fff;font-size:13px;font-weight:700;cursor:pointer;">Bəli, Çıx</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(root);
    var noBtn = document.getElementById('edutime-cks-modal-no');
    var yesBtn = document.getElementById('edutime-cks-modal-yes');
    if (noBtn) noBtn.addEventListener('click', function () { root.style.display = 'none'; });
    if (yesBtn) yesBtn.addEventListener('click', function () {
      root.style.display = 'none';
      doCksExit(false);
    });
    return root;
  }

  function requestCksExit() {
    if (isGraded) {
      doCksExit(true);
      return;
    }
    var m = ensureExitModal();
    m.style.display = 'flex';
  }

  function isResultsViewVisible() {
    if (isGraded) return true;
    try {
      var loc = (window.location.pathname || '') + ' ' + (window.location.hash || '');
      if (/result/i.test(loc)) return true;
      var txt = (document.body && document.body.innerText) ? document.body.innerText.slice(0, 4000) : '';
      if (/\\bexam\\s*results\\b|\\bnəticə(lər)?\\b/i.test(txt) && /\\bscore\\b|\\\/\\s*100\\b|\\bbal\\b/i.test(txt)) return true;
    } catch (e) {}
    return false;
  }

  function ensureButtons() {
    if (!document.body) return;
    // 1. Compact Exit button next to CKS green "Finish Exam" button
    var buttons = document.querySelectorAll('button');
    var finishBtn = null;
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      if (!b || b.id === 'edutime-cks-topbar-exit' || b.id === 'edutime-cks-results-exit') continue;
      var label = (b.textContent || '').trim();
      if (/finish\\s*exam|imtahanı\\s*bitir/i.test(label)) {
        finishBtn = b;
        break;
      }
    }
    if (finishBtn && finishBtn.parentElement) {
      var topExit = document.getElementById('edutime-cks-topbar-exit');
      if (!topExit) {
        topExit = document.createElement('button');
        topExit.id = 'edutime-cks-topbar-exit';
        topExit.type = 'button';
        topExit.style.cssText = 'margin-left:8px;padding:0 12px;height:30px;border-radius:6px;border:1px solid rgba(248,113,113,0.55);background:rgba(220,38,38,0.88);color:#fff;font-size:12.5px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;';
        topExit.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          requestCksExit();
        });
        if (finishBtn.nextSibling) {
          finishBtn.parentElement.insertBefore(topExit, finishBtn.nextSibling);
        } else {
          finishBtn.parentElement.appendChild(topExit);
        }
      }
      var cs = null;
      try { cs = window.getComputedStyle(finishBtn); } catch (e) {}
      if (cs && cs.height && parseFloat(cs.height) >= 22 && parseFloat(cs.height) <= 44) {
        topExit.style.height = cs.height;
      }
      if (!exitInProgress) {
        topExit.textContent = isGraded ? 'Sayta Qayıt' : 'Çıx';
        topExit.style.background = isGraded ? 'linear-gradient(135deg,#10b981,#059669)' : 'rgba(220,38,38,0.88)';
        topExit.style.borderColor = isGraded ? '#34d399' : 'rgba(248,113,113,0.55)';
      }
    }

    // 2. Prominent bottom-right Exit button on results screen
    var showResBtn = isResultsViewVisible();
    var resBtn = document.getElementById('edutime-cks-results-exit');
    if (showResBtn) {
      if (!resBtn) {
        resBtn = document.createElement('button');
        resBtn.id = 'edutime-cks-results-exit';
        resBtn.type = 'button';
        resBtn.textContent = 'Sayta Qayıt / İmtahandan Çıx';
        resBtn.style.cssText = 'position:fixed;right:22px;bottom:22px;z-index:2147483500;padding:11px 20px;border-radius:10px;border:1px solid rgba(52,211,153,0.7);background:linear-gradient(135deg,#10b981 0%,#0284c7 100%);color:#fff;font-size:13.5px;font-weight:800;cursor:pointer;box-shadow:0 10px 28px rgba(0,0,0,0.55);font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;';
        resBtn.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          doCksExit(isGraded);
        });
        document.body.appendChild(resBtn);
      }
      resBtn.style.display = 'inline-flex';
    } else if (resBtn) {
      resBtn.style.display = 'none';
    }
  }

  // Wrap fetch to catch finish/stop/submit calls quickly
  if (typeof window.fetch === 'function' && !window.fetch.__edutimeCksWrapped) {
    var origFetch = window.fetch;
    window.fetch = function (input) {
      var urlStr = '';
      try { urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : ''); } catch (e) {}
      var p = origFetch.apply(this, arguments);
      if (/\\/(finish|stop|submit|grade|session)\\b/i.test(urlStr)) {
        p.then(function () {
          setTimeout(checkCksStateAndResults, 1200);
          setTimeout(checkCksStateAndResults, 3500);
          setTimeout(checkCksStateAndResults, 7000);
        }).catch(function () {});
      }
      return p;
    };
    window.fetch.__edutimeCksWrapped = true;
  }

  // Intercept links/buttons trying to navigate to /app/exam-simulators inside iframe
  document.addEventListener('click', function (ev) {
    try {
      var el = ev.target && ev.target.closest ? ev.target.closest('a,button') : null;
      if (!el) return;
      var href = el.getAttribute && el.getAttribute('href') ? el.getAttribute('href') : '';
      if (href && href.indexOf('/app/exam-simulators') !== -1) {
        ev.preventDefault();
        ev.stopPropagation();
        doCksExit(isGraded);
      }
    } catch (e) {}
  }, true);

  // Override window.close() inside iframe
  try {
    window.close = function () { doCksExit(isGraded); };
  } catch (e) {}

  // Ensure any vnc.html iframe uses resize=remote
  function ensureVncRemoteResize() {
    try {
      var resizeMode = 'remote';
      var iframes = document.querySelectorAll('iframe');
      for (var i = 0; i < iframes.length; i++) {
        var ifr = iframes[i];
        var src = ifr && ifr.getAttribute ? (ifr.getAttribute('src') || '') : '';
        if (!src || src.indexOf('vnc') === -1) continue;
        var nextSrc = src;
        if (/([?&])resize=[^&]*/i.test(nextSrc)) {
          nextSrc = nextSrc.replace(/([?&])resize=[^&]*/i, '$1resize=' + resizeMode);
        } else {
          nextSrc += (nextSrc.indexOf('?') === -1 ? '?' : '&') + 'resize=' + resizeMode;
        }
        if (nextSrc !== src) {
          ifr.setAttribute('src', nextSrc);
        }
      }
    } catch (e) {}
  }

  function init() {
    ensureButtons();
    ensureVncRemoteResize();
    checkCksStateAndResults();
    try {
      var obs = new MutationObserver(function () { ensureButtons(); ensureVncRemoteResize(); });
      obs.observe(document.documentElement || document.body, { childList: true, subtree: true });
    } catch (e) {}
    setInterval(function () { ensureButtons(); ensureVncRemoteResize(); }, 1000);
    if (!pollTimer) pollTimer = setInterval(checkCksStateAndResults, 3000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
</script>`;
      if (out.includes('</body>')) {
        out = out.replace('</body>', cksBridgeScript + '</body>');
      } else {
        out += cksBridgeScript;
      }
      patched = true;
      return { html: out, patched };
    }
    // Fix broken rhcsa-exam1.qcow2 build string: new URLSearchParams(...).'1' -> .get('exam') || '1'
    const fixedParams = out.replace(
      /new\s+URLSearchParams\(([^)]+)\)\s*\.\s*['"]1['"]/g,
      "new URLSearchParams($1).get('exam') || '1'"
    );
    if (fixedParams !== out) {
      out = fixedParams;
      patched = true;
    }
    if ((out.includes('exam-win') || out.includes('examWin')) && !out.includes('__EDUTIME_AUTO_OPEN_WIN__')) {
      const autoOpenScript = `<script>window.__EDUTIME_AUTO_OPEN_WIN__=true;window.addEventListener('DOMContentLoaded',function(){setTimeout(function(){try{var ew=document.getElementById('exam-win');var tw=document.getElementById('term-win');if(ew&&!ew.classList.contains('open')&&(!tw||!tw.classList.contains('open'))){if(typeof toggleWin==='function'){toggleWin('exam-win');}else{ew.classList.add('open');}}}catch(e){}},120);});</script>`;
      if (out.includes('</body>')) {
        out = out.replace('</body>', autoOpenScript + '</body>');
      } else {
        out += autoOpenScript;
      }
      patched = true;
    }
    if ((out.includes('exam-win') || out.includes('finish-dlg') || out.includes('vcpAct')) && !out.includes('__EDUTIME_RHCSA_PATCH_V3__')) {
      // Remove any older V2 injected script block cleanly before appending V3
      const oldV2Re = /<script>\s*window\.__EDUTIME_RHCSA_PATCH_V2__\s*=\s*true;[\s\S]*?<\/script>/g;
      if (oldV2Re.test(out)) {
        out = out.replace(oldV2Re, '');
        patched = true;
      }

      // Directly strip native confirm() calls in vcpAct('rebuild'), resetAllVMsToZero(), and switchExamDirect()
      if (out.includes('if(!confirm(`⚠️ ${_nodeName} VM-i')) {
        out = out.replace(
          /if\(!confirm\(`⚠️ \$\{_nodeName\} VM-i[^`]*`\)\)return;/g,
          "if(typeof window.__edutimeHandleRebuild==='function'){window.__edutimeHandleRebuild(_vmId);return;}"
        );
        patched = true;
      }
      if (out.includes('if(!confirm("⚠️ Hər iki VM-i')) {
        out = out.replace(
          /if\(!confirm\("⚠️ Hər iki VM-i[^"]*"\)\)\s*return;/g,
          "if(typeof window.__edutimeHandleResetAll==='function'){window.__edutimeHandleResetAll();return;}"
        );
        patched = true;
      }
      if (out.includes('if (!confirm(`RHCSA Exam ${num}-ə keçmək')) {
        out = out.replace(
          /if\s*\(!confirm\(`RHCSA Exam \$\{num\}-ə keçmək[^`]*`\)\)\s*\{\s*return;\s*\}/g,
          "if(!window.__edutimeBypassSwitchConfirm && typeof window.__edutimeHandleSwitchExam==='function'){window.__edutimeHandleSwitchExam(num);return;}"
        );
        patched = true;
      }

      const rhcsaFixScript = `<script>
window.__EDUTIME_RHCSA_PATCH_V3__ = true;
(function () {
  if (window.__edutimeRhcsaPatchedV3) return;
  window.__edutimeRhcsaPatchedV3 = true;

  var _modalHandlers = { onConfirm: null, onCancel: null };

  function ensureModalRoot() {
    var root = document.getElementById('edutime-safe-dialog');
    if (root) return root;
    root = document.createElement('div');
    root.id = 'edutime-safe-dialog';
    root.style.cssText = 'position:fixed;inset:0;z-index:2147483000;pointer-events:auto;background:rgba(2,6,23,0.82);backdrop-filter:blur(6px);display:none;align-items:center;justify-content:center;padding:20px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;';
    root.innerHTML =
      '<div style="width:100%;max-width:440px;background:#0f172a;border:1px solid rgba(148,163,184,0.32);border-radius:14px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.75);color:#f8fafc;pointer-events:auto;">' +
        '<h3 id="edutime-sd-title" style="margin:0 0 10px;font-size:17px;font-weight:700;color:#fff;"></h3>' +
        '<p id="edutime-sd-msg" style="margin:0 0 20px;font-size:13.5px;line-height:1.55;color:#cbd5e1;white-space:pre-line;"></p>' +
        '<div style="display:flex;gap:10px;justify-content:flex-end;">' +
          '<button id="edutime-sd-cancel" type="button" style="padding:8px 18px;border-radius:8px;border:1px solid #334155;background:#1e293b;color:#e2e8f0;font-size:13px;font-weight:600;cursor:pointer;">Xeyr</button>' +
          '<button id="edutime-sd-ok" type="button" style="padding:8px 20px;border-radius:8px;border:1px solid #ef4444;background:#dc2626;color:#fff;font-size:13px;font-weight:700;cursor:pointer;">Bəli</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(root);

    var okBtn = document.getElementById('edutime-sd-ok');
    var cancelBtn = document.getElementById('edutime-sd-cancel');
    if (okBtn) {
      okBtn.addEventListener('click', function (ev) {
        if (ev) { ev.preventDefault(); ev.stopPropagation(); }
        root.style.display = 'none';
        var cb = _modalHandlers.onConfirm;
        _modalHandlers.onConfirm = null;
        _modalHandlers.onCancel = null;
        if (typeof cb === 'function') cb();
      });
    }
    if (cancelBtn) {
      cancelBtn.addEventListener('click', function (ev) {
        if (ev) { ev.preventDefault(); ev.stopPropagation(); }
        root.style.display = 'none';
        var cb = _modalHandlers.onCancel;
        _modalHandlers.onConfirm = null;
        _modalHandlers.onCancel = null;
        if (typeof cb === 'function') cb();
      });
    }
    return root;
  }

  function showSafeModal(opts) {
    var root = ensureModalRoot();
    var titleEl = document.getElementById('edutime-sd-title');
    var msgEl = document.getElementById('edutime-sd-msg');
    var cancelBtn = document.getElementById('edutime-sd-cancel');
    var okBtn = document.getElementById('edutime-sd-ok');
    titleEl.textContent = opts.title || 'Bildiriş';
    msgEl.textContent = opts.message || '';
    cancelBtn.style.display = opts.confirm ? 'inline-flex' : 'none';
    cancelBtn.textContent = opts.cancelLabel || 'Xeyr';
    okBtn.textContent = opts.okLabel || (opts.confirm ? 'Bəli' : 'OK');
    okBtn.style.background = opts.danger === false ? '#2563eb' : '#dc2626';
    okBtn.style.borderColor = opts.danger === false ? '#3b82f6' : '#ef4444';
    _modalHandlers.onConfirm = opts.onConfirm || null;
    _modalHandlers.onCancel = opts.onCancel || null;
    root.style.display = 'flex';
  }

  // Override native window.alert so Kiosk alwaysOnTop screen-lock never freezes behind OS alerts
  window.alert = function (msg) {
    try {
      showSafeModal({ title: 'Sistem Bildirişi', message: String(msg || ''), confirm: false, danger: false });
    } catch (e) {}
  };

  function copyTextToClipboard(text) {
    if (!text) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); });
        return;
      }
    } catch (e) {}
    fallbackCopy(text);
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    } catch (e) {}
  }

  function attachEduTermHandlers(tabId) {
    try {
      var st = typeof tabs !== 'undefined' ? tabs[tabId] : null;
      var term = st && st.term;
      if (!term || term.__edutimeKeysBound) return;
      term.__edutimeKeysBound = true;

      var lastNativePasteAt = 0;
      if (term.textarea) {
        term.textarea.addEventListener('paste', function () {
          lastNativePasteAt = Date.now();
        });
      }

      term.attachCustomKeyEventHandler(function (e) {
        if (!e) return true;
        // Mac: Cmd+C/V/A Mac buferi üçündür, Ctrl isə olduğu kimi VM-ə gedir
        if (/Mac/.test(navigator.platform)) {
          if (e.metaKey) {
            if (e.type === 'keydown' && !e.repeat && e.code === 'KeyC') {
              e.preventDefault();
              copyTextToClipboard(term.getSelection());
            } else if (e.type === 'keydown' && !e.repeat && e.code === 'KeyV') {
              e.preventDefault();
              navigator.clipboard.readText().then(function (txt) { if (txt) term.paste(txt); }).catch(function () {});
            } else if (e.type === 'keydown' && e.code === 'KeyA') {
              e.preventDefault();
              term.selectAll();
            }
            return false;
          }
          if (e.ctrlKey && !e.altKey) return true;
        }
        if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return false;
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].indexOf(e.key) !== -1) {
          if (e.type === 'keydown') e.preventDefault();
          return true;
        }
        var ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
        var code = e.code || '';
        var keyLower = String(e.key || '').toLowerCase();
        var isKeyC = (code === 'KeyC' || keyLower === 'c');
        var isKeyV = (code === 'KeyV' || keyLower === 'v');

        // Ctrl+Shift+C: Copy selection (never send SIGINT)
        if (ctrl && e.shiftKey && isKeyC) {
          if (e.type === 'keydown') {
            e.preventDefault();
            e.stopPropagation();
            var sel = typeof term.getSelection === 'function' ? term.getSelection() : '';
            if (sel) copyTextToClipboard(sel);
          }
          return false;
        }

        // Ctrl+C (without Shift): Always allow SIGINT (^C) in both local and SSH modes
        if (ctrl && !e.shiftKey && isKeyC) {
          return true;
        }

        // Ctrl+V / Ctrl+Shift+V: Allow clipboard paste cleanly in both SSH and local modes
        if (ctrl && isKeyV) {
          if (e.type === 'keydown') {
            setTimeout(function () {
              if (Date.now() - lastNativePasteAt > 35) {
                try {
                  if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
                    navigator.clipboard.readText().then(function (txt) {
                      if (txt && typeof term.paste === 'function') term.paste(txt);
                    }).catch(function () {});
                  }
                } catch (err) {}
              }
            }, 30);
          }
          return false;
        }

        return true;
      });
    } catch (e) {}
  }

  function pollVmAfterRebuild(vmId, nodeName) {
    var attempts = 0;
    var timer = setInterval(function () {
      attempts++;
      fetch((typeof BACKEND !== 'undefined' ? BACKEND : '') + '/api/env/ready', { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          var isUp = vmId === 'vm1' ? Boolean(d && d.vm1) : Boolean(d && d.vm2);
          if (isUp) {
            clearInterval(timer);
            var bodyEl = document.getElementById('vma-body');
            if (bodyEl) {
              bodyEl.textContent = '✅ ' + nodeName + ' yenidən başladı və SSH hazırdır!';
            }
          } else if (attempts >= 45) {
            clearInterval(timer);
          }
        })
        .catch(function () {
          if (attempts >= 45) clearInterval(timer);
        });
    }, 2000);
  }

  function disconnectVmTab(vmId) {
    try {
      var st = typeof vmState !== 'undefined' ? vmState[vmId] : null;
      var tabId = typeof vmTabMap !== 'undefined' ? vmTabMap[vmId] : null;
      if (tabId && typeof tabs !== 'undefined' && tabs[tabId]) {
        tabs[tabId].connected = false;
        tabs[tabId].mode = 'local';
        if (typeof setTabDot === 'function') setTabDot(tabId, 'disc');
        if (tabs[tabId].term) {
          tabs[tabId].term.writeln('\\r\\n\\x1b[33m[' + (vmId === 'vm1' ? 'node1' : 'node2') + ' → 0 vəziyyətinə qaytarıldı, VM açılır...]\\x1b[0m');
          if (typeof showPrompt === 'function') showPrompt(tabId);
        }
      }
      if (st) st.connected = false;
      if (typeof setSt === 'function') setSt(vmId, 'disc');
    } catch (e) {}
  }

  window.__edutimeHandleRebuild = function (vmId) {
    var boxEl = document.getElementById('vcp-box');
    var _vmId = vmId || (boxEl && boxEl.dataset && boxEl.dataset.vmid) || (typeof _vcpActiveVm !== 'undefined' ? _vcpActiveVm : 'vm1') || 'vm1';
    var _nodeName = _vmId === 'vm1' ? 'node1' : 'node2';
    if (typeof closeDlg === 'function') closeDlg('vm-ctrl-dlg');
    showSafeModal({
      title: 'VM Rebuild (Sıfırla)',
      message: '⚠️ ' + _nodeName + ' VM-i imtahanın ilkin (0) vəziyyətinə qaytarmaq istəyirsiniz?\\nBütün dəyişikliklər sıfırlanacaq!',
      confirm: true,
      okLabel: 'Bəli',
      cancelLabel: 'Xeyr',
      onConfirm: function () {
        if (typeof showVMActionMsg === 'function') {
          showVMActionMsg('Rebuild', '⏳ ' + _nodeName + ' 0 vəziyyətinə qaytarılır...');
        }
        var backendBase = typeof BACKEND !== 'undefined' ? BACKEND : '';
        var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        var reqTimer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 95000) : null;
        fetch(backendBase + '/api/vm/' + _vmId + '/rebuild', {
          method: 'POST',
          signal: ctrl ? ctrl.signal : undefined
        })
          .then(function (r) { return r.json(); })
          .then(function (data) {
            if (reqTimer) clearTimeout(reqTimer);
            var bodyEl = document.getElementById('vma-body');
            if (data && data.ok) {
              disconnectVmTab(_vmId);
              if (bodyEl) {
                bodyEl.textContent = '✅ ' + data.msg + '\\n\\n⏳ VM-in açılması gözlənilir...';
              }
              pollVmAfterRebuild(_vmId, _nodeName);
            } else {
              if (bodyEl) bodyEl.textContent = '❌ ' + ((data && data.msg) || 'Rebuild uğursuz oldu');
            }
          })
          .catch(function (err) {
            if (reqTimer) clearTimeout(reqTimer);
            var bodyEl = document.getElementById('vma-body');
            var msg = (err && err.name === 'AbortError')
              ? 'Rebuild sorğusu vaxt aşımına düşdü (95s). Zəhmət olmasa yenidən cəhd edin.'
              : (err && err.message ? err.message : 'Server xətası');
            if (bodyEl) bodyEl.textContent = '❌ ' + msg;
          });
      }
    });
  };

  window.__edutimeHandleResetAll = function () {
    showSafeModal({
      title: 'Bütün VM-ləri Sıfırla',
      message: '⚠️ Hər iki VM-i (node1 və node2) imtahanın ilkin (0) vəziyyətinə qaytarmaq istəyirsiniz?\\nBütün dəyişikliklər sıfırlanacaq!',
      confirm: true,
      okLabel: 'Bəli',
      cancelLabel: 'Xeyr',
      onConfirm: function () {
        if (typeof closeDlg === 'function') closeDlg('vm-sel-dlg');
        if (typeof showVMActionMsg === 'function') showVMActionMsg('Reset All', '⏳ Hər iki VM 0 vəziyyətinə qaytarılır...');
        var backendBase = typeof BACKEND !== 'undefined' ? BACKEND : '';
        var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        var reqTimer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 125000) : null;
        fetch(backendBase + '/api/exam/reset', {
          method: 'POST',
          signal: ctrl ? ctrl.signal : undefined
        })
          .then(function (r) { return r.json(); })
          .then(function (data) {
            if (reqTimer) clearTimeout(reqTimer);
            var bodyEl = document.getElementById('vma-body');
            if (bodyEl) bodyEl.textContent = (data && data.ok) ? ('✅ ' + data.msg) : ('❌ ' + ((data && data.msg) || 'Xəta'));
            if (data && data.ok) {
              disconnectVmTab('vm1');
              disconnectVmTab('vm2');
            }
          })
          .catch(function (err) {
            if (reqTimer) clearTimeout(reqTimer);
            var bodyEl = document.getElementById('vma-body');
            if (bodyEl) bodyEl.textContent = '❌ ' + (err && err.message ? err.message : 'Server xətası');
          });
      }
    });
  };

  window.__edutimeHandleSwitchExam = function (num) {
    showSafeModal({
      title: 'İmtahanı Dəyiş',
      message: 'RHCSA Exam ' + num + '-ə keçmək istəyirsiniz? Node 1 və Node 2 Exam ' + num + ' təmiz snapshot-una qaytarılacaq.',
      confirm: true,
      okLabel: 'Bəli',
      cancelLabel: 'Xeyr',
      onConfirm: function () {
        if (typeof window.__edutimeOrigSwitchExam === 'function') {
          window.__edutimeBypassSwitchConfirm = true;
          try { window.__edutimeOrigSwitchExam(num); } finally { window.__edutimeBypassSwitchConfirm = false; }
        }
      }
    });
  };

  // Capture-phase interceptor on #vcp-row-rebuild so native confirm() can NEVER be triggered
  if (!window.__edutimeRebuildCaptureBound) {
    window.__edutimeRebuildCaptureBound = true;
    document.addEventListener('click', function (ev) {
      var row = ev && ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('#vcp-row-rebuild') : null;
      if (!row) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
      var boxEl = document.getElementById('vcp-box');
      var vmId = (boxEl && boxEl.dataset && boxEl.dataset.vmid) || (typeof _vcpActiveVm !== 'undefined' ? _vcpActiveVm : 'vm1') || 'vm1';
      window.__edutimeHandleRebuild(vmId);
    }, true);
  }

  function installOverrides() {
    // 1. Wrap initTermTab & bind existing tabs for Ctrl+C / Ctrl+Shift+C / Ctrl+V
    if (typeof window.initTermTab === 'function' && !window.initTermTab.__edutimeWrapped) {
      var origInit = window.initTermTab;
      window.initTermTab = function (tabId) {
        var r = origInit.apply(this, arguments);
        attachEduTermHandlers(tabId);
        return r;
      };
      window.initTermTab.__edutimeWrapped = true;
    }
    try {
      if (typeof tabs === 'object' && tabs) {
        Object.keys(tabs).forEach(function (tId) { attachEduTermHandlers(tId); });
      }
    } catch (e) {}

    // 2. Wrap vcpAct('rebuild')
    if (typeof window.vcpAct === 'function' && !window.vcpAct.__edutimeWrapped) {
      var origVcpAct = window.vcpAct;
      window.vcpAct = function (action, vmId) {
        if (action === 'rebuild') {
          window.__edutimeHandleRebuild(vmId);
          return;
        }
        return origVcpAct.apply(this, arguments);
      };
      window.vcpAct.__edutimeWrapped = true;
    }

    // 3. Wrap resetAllVMsToZero()
    if (typeof window.resetAllVMsToZero === 'function' && !window.resetAllVMsToZero.__edutimeWrapped) {
      window.resetAllVMsToZero = function () {
        window.__edutimeHandleResetAll();
      };
      window.resetAllVMsToZero.__edutimeWrapped = true;
    }

    // 4. Wrap switchExamDirect(num)
    if (typeof window.switchExamDirect === 'function' && !window.switchExamDirect.__edutimeWrapped) {
      window.__edutimeOrigSwitchExam = window.switchExamDirect;
      window.switchExamDirect = function (num) {
        var cur = new URLSearchParams(window.location.search).get('exam') || '1';
        if (cur === String(num)) return;
        window.__edutimeHandleSwitchExam(num);
      };
      window.switchExamDirect.__edutimeWrapped = true;
    }

    // 5. Keep .finish-btn crisp & readable in RHCSA top bar + update finish copy + add compact Exit button
    var finishBtn = document.querySelector('.finish-btn');
    if (finishBtn) {
      finishBtn.style.flexShrink = '0';
      finishBtn.style.whiteSpace = 'nowrap';
      if (finishBtn.parentElement && !document.getElementById('edutime-rhcsa-topbar-exit')) {
        var topExitBtn = document.createElement('button');
        topExitBtn.id = 'edutime-rhcsa-topbar-exit';
        topExitBtn.type = 'button';
        topExitBtn.textContent = 'Çıx';
        topExitBtn.style.cssText = 'margin-left:8px;padding:0 12px;height:28px;border-radius:6px;border:1px solid rgba(248,113,113,0.55);background:rgba(220,38,38,0.88);color:#fff;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;';
        topExitBtn.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          showSafeModal({
            title: 'İmtahandan Çıxış',
            message: 'İmtahandan çıxmaq istəyirsiniz? Virtual maşın bağlanacaq və sayta qayıdacaqsınız.',
            okText: 'Bəli, Çıx',
            cancelText: 'Xeyr',
            onConfirm: function () {
              if (typeof window.handleExitExam === 'function') {
                window.handleExitExam();
              }
            }
          });
        });
        if (finishBtn.nextSibling) {
          finishBtn.parentElement.insertBefore(topExitBtn, finishBtn.nextSibling);
        } else {
          finishBtn.parentElement.appendChild(topExitBtn);
        }
      }
    }
    var finishConfirmP = document.querySelector('#finish-confirm p');
    if (finishConfirmP && !finishConfirmP.dataset.eduUpdated) {
      finishConfirmP.dataset.eduUpdated = '1';
      finishConfirmP.textContent = 'Node 1 və Node 2 əvvəlcə reboot ediləcək (qalıcı konfiqurasiyaları yoxlamaq üçün), sonra bütün tapşırıqlar avtomatlaşdırılmış testlərlə yoxlanılacaq və RHCSA hesabatı göstəriləcək.';
    }

    if (typeof window.renderResultsDashboard === 'function' && !window.renderResultsDashboard.__edutimeWrapped) {
      var origRender = window.renderResultsDashboard;
      window.renderResultsDashboard = function (resultsMap) {
        var out = origRender.apply(this, arguments);
        try {
          if (window.parent && window.parent !== window) {
            var exN = new URLSearchParams(window.location.search).get('exam') || '1';
            window.parent.postMessage({
              type: 'EDUTIME_MOCK_GRADED',
              examId: 'rhcsa-' + exN
            }, '*');
          }
        } catch (e) {}
        return out;
      };
      window.renderResultsDashboard.__edutimeWrapped = true;
    }

    // Fix Finish Results Exit button: NEVER load /app/exam-simulators inside the 127.0.0.1 iframe!
    window.handleExitExam = async function () {
      var btn = document.getElementById('rhcsa-exit-btn');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Çıxılır...';
        btn.style.opacity = '0.7';
      }
      var exN = new URLSearchParams(window.location.search).get('exam') || '1';
      var backendBase = typeof BACKEND !== 'undefined' ? BACKEND : '';
      try { sessionStorage.removeItem('exam_completed'); } catch (e) {}
      try { sessionStorage.removeItem('rhcsa_entered_exam' + exN); } catch (e) {}
      try {
        fetch(backendBase + '/api/session/end?exam=' + exN, { method: 'POST', keepalive: true }).catch(function () {});
      } catch (e) {}
      try { if (typeof socket !== 'undefined' && socket) socket.disconnect(); } catch (e) {}

      if (window.parent && window.parent !== window) {
        try {
          window.parent.postMessage({
            type: 'EDUTIME_MOCK_EXIT',
            examId: 'rhcsa-' + exN,
            completed: true
          }, '*');
        } catch (e) {}
        return;
      }

      if (window.eduTimeAPI && typeof window.eduTimeAPI.stopLocalLabExam === 'function') {
        try {
          await window.eduTimeAPI.stopLocalLabExam('rhcsa-' + exN, null);
        } catch (e) {}
        return;
      }
      try { window.close(); } catch (e) {}
    };
  }

  // Run synchronously right away, plus on DOMContentLoaded & short delay as safety
  try { installOverrides(); } catch (e) {}
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', installOverrides);
  }
  setTimeout(installOverrides, 250);
})();
</script>`;
      if (out.includes('</body>')) {
        out = out.replace('</body>', rhcsaFixScript + '</body>');
      } else {
        out += rhcsaFixScript;
      }
      patched = true;
    }
    return { html: out, patched };
  }

  _ensureSanitizerProxy(targetPort) {
    if (this._proxyServer && this._proxyPort && this._proxyTargetPort === targetPort) {
      return Promise.resolve(`http://127.0.0.1:${this._proxyPort}`);
    }
    this._closeSanitizerProxy();

    return new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        const rawUrl = String(req.url || '/');
        const rawPath = rawUrl.split('?')[0].toLowerCase();
        const resizeMode = 'remote';

        // Force resize=remote on /desktop/vnc.html (or /vnc.html) via 302 so window.location.search inside noVNC has resize=remote
        if (Number(targetPort) === 8088 && req.method === 'GET' && rawPath.endsWith('/vnc.html')) {
          if (new URL(rawUrl, 'http://localhost').searchParams.get('resize') !== resizeMode) {
            let redirectUrl = rawUrl;
            if (/([?&])resize=[^&]*/i.test(redirectUrl)) {
              redirectUrl = redirectUrl.replace(/([?&])resize=[^&]*/i, '$1resize=' + resizeMode);
            } else {
              redirectUrl += (redirectUrl.includes('?') ? '&' : '?') + 'resize=' + resizeMode;
            }
            res.writeHead(302, { Location: redirectUrl, 'Cache-Control': 'no-store' });
            res.end();
            return;
          }
        }

        const isJsAsset = rawPath.endsWith('.js');
        const isStaticAsset = /\.(js|css|png|jpe?g|gif|svg|ico|woff2?|ttf|eot|map|json|wasm)$/.test(rawPath);
        const isApiOrWs = rawPath.startsWith('/api/') || rawPath.startsWith('/simulator/api/') || rawPath.startsWith('/websockify');
        const isHtmlCandidate = req.method === 'GET' && (
          !req.url ||
          req.url === '/' ||
          req.url.startsWith('/?') ||
          req.url === '/exam' ||
          req.url.startsWith('/exam?') ||
          req.url === '/slots' ||
          req.url.includes('.html') ||
          (Number(targetPort) === 8088 && !isApiOrWs && !isStaticAsset)
        );
        const isVncPatchCandidate = Number(targetPort) === 8088 && req.method === 'GET' && (isHtmlCandidate || isJsAsset);
        const fwdHeaders = Object.assign({}, req.headers, {
          host: `127.0.0.1:${targetPort}`
        });
        if (isHtmlCandidate || isVncPatchCandidate) {
          fwdHeaders['accept-encoding'] = 'identity';
          fwdHeaders['cache-control'] = 'no-cache';
          delete fwdHeaders['if-none-match'];
          delete fwdHeaders['if-modified-since'];
        }
        const upReq = http.request(
          {
            hostname: '127.0.0.1',
            port: targetPort,
            path: req.url || '/',
            method: req.method,
            headers: fwdHeaders
          },
          (upRes) => {
            const ctype = String(upRes.headers['content-type'] || '').toLowerCase();
            if ((isHtmlCandidate && ctype.includes('text/html')) || (isVncPatchCandidate && (ctype.includes('text/html') || ctype.includes('javascript')))) {
              const chunks = [];
              upRes.on('data', (c) => chunks.push(c));
              upRes.on('end', () => {
                let text = Buffer.concat(chunks).toString('utf8');
                if (Number(targetPort) === 8088) {
                  text = text
                    .replace(/resize=(?:scale|remote)\b/gi, 'resize=' + resizeMode)
                    .replace(/resize\s*:\s*(['"])(?:scale|remote)\1/gi, 'resize:$1' + resizeMode + '$1')
                    .replace(/vnc\.html\?(?!resize=)/gi, 'vnc.html?resize=' + resizeMode + '&')
                    .replace(/vnc\.html(["'])/gi, 'vnc.html?resize=' + resizeMode + '$1');
                }
                const cleanBody = ctype.includes('text/html')
                  ? this._patchSimulatorHtml(text, targetPort).html
                  : text;
                const buf = Buffer.from(cleanBody, 'utf8');
                const outHeaders = Object.assign({}, upRes.headers);
                delete outHeaders['content-encoding'];
                delete outHeaders['transfer-encoding'];
                delete outHeaders['etag'];
                delete outHeaders['last-modified'];
                outHeaders['content-length'] = String(buf.length);
                outHeaders['cache-control'] = 'no-store';
                res.writeHead(upRes.statusCode || 200, outHeaders);
                res.end(buf);
              });
              return;
            }
            res.writeHead(upRes.statusCode || 200, upRes.headers);
            upRes.pipe(res);
          }
        );
        upReq.on('error', (err) => {
          if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
          }
          res.end('Upstream VM error: ' + (err?.message || 'unavailable'));
        });
        req.pipe(upReq);
      });

      server.on('upgrade', (req, socket, head) => {
        const upstream = net.connect(targetPort, '127.0.0.1', () => {
          let rawReq = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
          for (let i = 0; i < req.rawHeaders.length; i += 2) {
            const k = req.rawHeaders[i];
            const v = k.toLowerCase() === 'host' ? `127.0.0.1:${targetPort}` : req.rawHeaders[i + 1];
            rawReq += `${k}: ${v}\r\n`;
          }
          rawReq += '\r\n';
          upstream.write(rawReq);
          if (head && head.length) upstream.write(head);
          socket.pipe(upstream);
          upstream.pipe(socket);
        });
        upstream.on('error', () => { try { socket.destroy(); } catch (_) {} });
        socket.on('error', () => { try { upstream.destroy(); } catch (_) {} });
      });

      server.on('error', () => {
        resolve(`http://127.0.0.1:${targetPort}`);
      });

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        this._proxyServer = server;
        this._proxyTargetPort = targetPort;
        this._proxyPort = addr && addr.port ? addr.port : targetPort;
        resolve(`http://127.0.0.1:${this._proxyPort}`);
      });
    });
  }

  _formatEnvStatusText(ej) {
    if (!ej || typeof ej !== 'object') {
      return 'Lab mühiti hazırlanır (node1/node2 yoxlanılır)...';
    }
    const phase = String(ej.phase || '');
    const vm1 = Boolean(ej.vm1);
    const vm2 = Boolean(ej.vm2);
    if (phase === 'qemu_up') {
      return this.vmType === 'whpx-bundle'
        ? 'node1 və node2 WHPX VM-ləri açılır...'
        : 'Lab sistemi açılır...';
    }
    if (phase === 'restoring') return 'node1 və node2 snapshot bərpa olunur...';
    if (phase === 'ssh_wait') {
      if (vm1 && !vm2) return 'node1 hazırdır · node2 SSH gözlənilir...';
      if (!vm1 && vm2) return 'node2 hazırdır · node1 SSH gözlənilir...';
      return 'node1 və node2 SSH mühiti hazırlanır...';
    }
    if (ej.preparing) return 'Lab mühiti hazırlanır (node1/node2 bərpa olunur)...';
    if (vm1 && !vm2) return 'node1 hazırdır · node2 SSH gözlənilir...';
    if (!vm1 && vm2) return 'node2 hazırdır · node1 SSH gözlənilir...';
    return 'VM açıldı, node1/node2 SSH mühiti hazırlanır...';
  }

  _startBackgroundEnvProbe(port) {
    if (this._envProbeInFlight) return;
    if (this._envReadyState && this._envReadyState.port === port && this._envReadyState.ready) return;
    this._envProbeInFlight = true;
    let settled = false;
    const finish = (state) => {
      if (settled) return;
      settled = true;
      this._envProbeInFlight = false;
      this._envReadyState = state;
      const sig = `${state.port}:${state.ready}:${state.phase || ''}:${state.preparing}:${state.vm1Ready}:${state.vm2Ready}:${state.envError || ''}`;
      if (sig !== this._lastLoggedEnvSig) {
        this._lastLoggedEnvSig = sig;
        const sec = this.vmStartedAt ? Math.floor((Date.now() - this.vmStartedAt) / 1000) : 0;
        this._log(`/api/env/ready [${sec}s]:`, JSON.stringify({
          port: state.port,
          ready: state.ready,
          preparing: state.preparing,
          phase: state.phase || '',
          vm1: Boolean(state.vm1Ready),
          vm2: Boolean(state.vm2Ready),
          err: state.envError || ''
        }));
      }
    };
    const envReq = http.get(`http://127.0.0.1:${port}/api/env/ready`, { timeout: 6000 }, (envRes) => {
      let envBody = '';
      envRes.on('data', (c) => { envBody += c.toString('utf8'); });
      envRes.on('end', () => {
        if (envRes.statusCode === 404) {
          return finish({ port, ready: true, phase: 'ready', preparing: false, vm1Ready: true, vm2Ready: true, statusText: '' });
        }
        if (envRes.statusCode === 200) {
          try {
            const ej = JSON.parse(envBody);
            if (ej && (ej.ready === false || ej.ready === 0 || ej.envReady === false)) {
              return finish({
                port,
                ready: false,
                preparing: Boolean(ej.preparing),
                phase: String(ej.phase || ''),
                vm1Ready: Boolean(ej.vm1),
                vm2Ready: Boolean(ej.vm2),
                statusText: this._formatEnvStatusText(ej)
              });
            }
            return finish({
              port,
              ready: true,
              preparing: false,
              phase: 'ready',
              vm1Ready: Boolean(ej?.vm1 ?? true),
              vm2Ready: Boolean(ej?.vm2 ?? true),
              statusText: ''
            });
          } catch (_) {
            return finish({ port, ready: false, preparing: false, phase: 'parse_error', vm1Ready: false, vm2Ready: false, envError: 'bad_json', statusText: 'Lab mühiti hazırlanır (node1/node2 yoxlanılır)...' });
          }
        }
        return finish({ port, ready: false, preparing: false, phase: `http_${envRes.statusCode}`, vm1Ready: false, vm2Ready: false, envError: `http_${envRes.statusCode}`, statusText: 'Lab mühiti hazırlanır (node1/node2 yoxlanılır)...' });
      });
    });
    envReq.on('timeout', () => {
      envReq.destroy();
      finish({ port, ready: false, preparing: false, phase: 'timeout', vm1Ready: false, vm2Ready: false, envError: 'timeout', statusText: 'Lab mühiti hazırlanır (node1/node2 yoxlanılır)...' });
    });
    envReq.on('error', (err) => {
      finish({ port, ready: false, preparing: false, phase: 'conn_error', vm1Ready: false, vm2Ready: false, envError: err?.message || 'err', statusText: 'Lab mühiti hazırlanır (node1/node2 yoxlanılır)...' });
    });
  }

  _probeSinglePort(port) {
    return new Promise((resolve) => {
      const probePath = port === 5055 ? '/health' : '/';
      const req = http.get(`http://127.0.0.1:${port}${probePath}`, { timeout: 900 }, (resp) => {
        let body = '';
        resp.on('data', (c) => {
          if (body.length < 4096) body += c.toString('utf8');
        });
        resp.on('end', () => {
          if (port === 5055) {
            try {
              const j = JSON.parse(body);
              return resolve({ port, reachable: Boolean(j && j.ok), ok: Boolean(j && j.ok && (j.track !== 'k8s' || j.k8sReady)), statusText: j?.k8sReady === false ? 'Kubernetes klasteri hazırlanır...' : '' });
            } catch (_) {
              return resolve({ port, ok: false, statusText: 'VM başladılır (QEMU boot)...' });
            }
          }
          const htmlOk = resp.statusCode >= 200 && resp.statusCode < 400 && (body.includes('<html') || body.includes('<!DOCTYPE') || body.length > 50);
          if (!htmlOk) {
            return resolve({ port, ok: false, statusText: 'VM başladılır (QEMU boot)...' });
          }
          if (this._envReadyState && this._envReadyState.port === port && this._envReadyState.ready) {
            return resolve({ port, reachable: true, ok: true });
          }
          // Non-blocking background /api/env/ready probe so IPC never stalls for 18s+
          this._startBackgroundEnvProbe(port);
          return resolve({
            port,
            reachable: true,
            ok: false,
            preparing: Boolean(this._envReadyState && this._envReadyState.port === port && this._envReadyState.preparing),
            phase: (this._envReadyState && this._envReadyState.port === port && this._envReadyState.phase) || 'qemu_up',
            vm1Ready: Boolean(this._envReadyState && this._envReadyState.port === port && this._envReadyState.vm1Ready),
            vm2Ready: Boolean(this._envReadyState && this._envReadyState.port === port && this._envReadyState.vm2Ready),
            envError: (this._envReadyState && this._envReadyState.port === port && this._envReadyState.envError) || '',
            statusText: (this._envReadyState && this._envReadyState.port === port && this._envReadyState.statusText)
              ? this._envReadyState.statusText
              : 'Lab mühiti hazırlanır (node1/node2 yoxlanılır)...'
          });
        });
      });
      req.on('timeout', () => { req.destroy(); resolve({ port, ok: false, statusText: 'VM başladılır (QEMU boot)...' }); });
      req.on('error', () => resolve({ port, ok: false, statusText: 'VM başladılır (QEMU boot)...' }));
    });
  }

  checkWebReady(ports = [9095, 5055, 8088], examId = '') {
    return new Promise(async (resolve) => {
      if (await this._recoverBootIfNeeded()) {
        return resolve({ ready: false, crashed: false, accel: 'tcg', statusText: 'WHPX uyğunluğu: TCG ilə yenidən açılır...' });
      }
      if ((this.vmType === 'qemu' || this.vmType === 'whpx-bundle') && !this.vmProcess) {
        this._log(`VM crashed/stopped unexpectedly: ${this.lastVmError || 'no process'}`);
        return resolve({
          ready: false,
          crashed: true,
          error: this.lastVmError || 'Virtual maşın prosesi gözlənilmədən dayandı.'
        });
      }
      const resolvedId = examId ? resolvePackMeta(examId)?.id : this.activeExamId;
      if (K8S_MOCK_IDS.includes(resolvedId)) {
        const shortK8s = resolvedId === 'cka-exam' ? 'cka' : (resolvedId === 'ckad-exam' ? 'ckad' : 'cks');
        const [statusRes, webRes] = await Promise.all([
          this._httpRequestJson(`http://127.0.0.1:5055/status?examId=${shortK8s}`, 'GET', 2000),
          this._httpRequestJson('http://127.0.0.1:8088/', 'GET', 2000)
        ]);
        const agentReady = Boolean(statusRes.data && statusRes.data.ready === true && statusRes.data.isReady === true);
        const uiReady = webRes.status === 200;
        if (this._qemuBootPlan && (statusRes.status === 200 || uiReady)) this._qemuBootPlan.guestAlive = true;
        const sec = this.vmStartedAt ? Math.floor((Date.now() - this.vmStartedAt) / 1000) : 0;
        if (agentReady && uiReady) {
          if (this._qemuBootPlan) this._qemuBootPlan.ready = true;
          const proxiedUrl = await this._ensureSanitizerProxy(8088);
          const finalUrl = proxiedUrl.endsWith('/') ? proxiedUrl : `${proxiedUrl}/`;
          this._bootReady = true;
          this._log(`${shortK8s.toUpperCase()} exam ready on ${finalUrl} -> http://127.0.0.1:8088/ (elapsed=${sec}s, accel=${this.lastAccel})`);
          return resolve({
            ready: true,
            port: 8088,
            url: finalUrl,
            directUrl: 'http://127.0.0.1:8088/',
            accel: this.lastAccel,
            activeBaseSlug: this.activeBaseSlug || '',
            uptimeSec: sec
          });
        }
        const statusText = agentReady
          ? 'Facilitator UI gözlənilir...'
          : (shortK8s === 'ckad' ? 'CKAD K3s klasteri açılır...' : `${shortK8s.toUpperCase()} 3-node Kind klasteri açılır...`);
        this._bootPhase = `${statusText} [agent=${statusRes.status || 'no answer'}, page=${webRes.status || 'no answer'}]`;
        return resolve({
          ready: false,
          crashed: false,
          statusText,
          accel: this.lastAccel,
          activeBaseSlug: this.activeBaseSlug || '',
          uptimeSec: sec,
          url: ''
        });
      }
      const results = await Promise.all(ports.map((p) => this._probeSinglePort(p)));
      if (this._qemuBootPlan && results.some(r => r.reachable)) this._qemuBootPlan.guestAlive = true;
      for (const port of ports) {
        const hit = results.find((r) => r.port === port && r.ok);
        if (hit) {
          if (this._qemuBootPlan) this._qemuBootPlan.ready = true;
          let finalUrl = `http://127.0.0.1:${port}`;
          if (port === 9095 || port === 8088 || port === 5055) {
            finalUrl = await this._ensureSanitizerProxy(port);
          }
          const sec = this.vmStartedAt ? Math.floor((Date.now() - this.vmStartedAt) / 1000) : 0;
          this._bootReady = true;
          this._log(`Lab web+env ready on port ${port} -> ${finalUrl} (elapsed=${sec}s, accel=${this.lastAccel})`);
          return resolve({
            ready: true,
            port,
            url: finalUrl,
            directUrl: `http://127.0.0.1:${port}`,
            accel: this.lastAccel,
            activeBaseSlug: this.activeBaseSlug || '',
            uptimeSec: sec
          });
        }
      }
      const statusHit = results.find((r) => r.statusText && (r.statusText.includes('hazırlanır') || r.statusText.includes('bərpa') || r.statusText.includes('açılır')))
        || results.find((r) => r.statusText);
      this._bootPhase = statusHit ? statusHit.statusText : '';
      resolve({
        ready: false,
        crashed: false,
        statusText: statusHit ? statusHit.statusText : '',
        preparing: Boolean(statusHit?.preparing),
        phase: statusHit?.phase || '',
        vm1Ready: Boolean(statusHit?.vm1Ready),
        vm2Ready: Boolean(statusHit?.vm2Ready),
        envError: statusHit?.envError || '',
        accel: this.lastAccel,
        activeBaseSlug: this.activeBaseSlug || '',
        uptimeSec: this.vmStartedAt ? Math.floor((Date.now() - this.vmStartedAt) / 1000) : 0,
        url: ''
      });
    });
  }

  async waitAndRmDir(dirPath, maxAttempts = 12, intervalMs = 400) {
    if (!dirPath) return false;
    for (let i = 0; i < maxAttempts; i++) {
      if (!fs.existsSync(dirPath)) return true;
      try {
        fs.rmSync(dirPath, { recursive: true, force: true });
        if (!fs.existsSync(dirPath)) return true;
      } catch (_) {}
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    return !fs.existsSync(dirPath);
  }

  async wipeLabArtifacts(explicitDir = '') {
    const targets = new Set();
    const dirTargets = new Set();
    if (this.activeOverlayPath) targets.add(this.activeOverlayPath);
    if (this.activeSessionDir) dirTargets.add(this.activeSessionDir);
    const dirs = [explicitDir, this.activeLabsDir, this.getSessionsDir()].filter(Boolean);
    for (const d of dirs) {
      try {
        if (fs.existsSync(d)) {
          for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
            const full = path.join(d, ent.name);
            if (ent.isDirectory() && ent.name.startsWith('sess_')) {
              dirTargets.add(full);
            } else if (/\.(qcow2|raw|zst|part|json|ova)$/i.test(ent.name)) {
              targets.add(full);
            }
          }
        }
      } catch (e) {}
    }
    for (const t of targets) {
      await this.waitAndUnlink(t, 12, 350);
    }
    for (const dt of dirTargets) {
      await this.waitAndRmDir(dt, 12, 350);
    }
    this.activeOverlayPath = '';
    this.activeSessionDir = '';
    this.activeDiskPath = '';
    this.activeZstPath = '';
    this.activeBaseSlug = '';
    return { wipedCount: targets.size + dirTargets.size };
  }

  _bootNote() {
    const sec = this.vmStartedAt ? Math.floor((Date.now() - this.vmStartedAt) / 1000) : 0;
    return `elapsed=${sec}s, phase=${this._bootPhase || 'machine is starting'}, accel=${this.lastAccel || '?'}`;
  }

  // Gözləmə vaxtı bitib, maşın isə işləməyə davam edir
  noteWaitLimit() {
    if (this.vmProcess && !this._bootReady) this._log(`${this.activeExamId || this.activeBaseSlug} wait limit reached, not ready yet (${this._bootNote()})`);
  }

  async stopLab(options = {}) {
    if (this._stoppingPromise) {
      return this._stoppingPromise;
    }
    if (this.vmProcess && !this._bootReady) this._log(`${this.activeExamId || this.activeBaseSlug} stopped before it was ready (${this._bootNote()})`);
    const bootRetry = this._qemuBootPlan?.restartPromise;
    this._qemuBootPlan = null;
    this._stoppingPromise = (async () => {
      if (bootRetry) await bootRetry.catch(() => {});
      const prevSessionDir = this.activeSessionDir;
      const prevVmType = this.vmType;
      const prevExamId = this.activeExamId;
      let cksResults = null;
      if (K8S_MOCK_IDS.includes(prevExamId) && this.vmProcess && !options.skipGuestStop) {
        try {
          await this._httpRequestJson('http://127.0.0.1:5055/stop', 'POST', 6000);
          const res = await this._httpRequestJson('http://127.0.0.1:8088/api/results', 'GET', 4000);
          if (res && res.status === 200 && res.data) {
            cksResults = res.data;
          }
        } catch (_) {}
      }
      this.status = 'stopped';
      this.vmStartedAt = 0;
      this.activeExamId = '';
      this._envProbeInFlight = false;
      this._envReadyState = null;
      this._closeSanitizerProxy();
      this._closeVncProxy();
      await this.stopSecondVm();
      const shouldWipe = options.wipeFiles !== false;

      if (this.vmProcess) {
        const pid = this.vmProcess.pid;
        if (process.platform === 'darwin' && prevVmType === 'whpx-bundle') {
          const child = this.vmProcess;
          this.vmProcess = null;
          await this._stopMacSupervisor(child);
        } else {
          try { this.vmProcess.kill('SIGKILL'); } catch (e) {}
        }
        if (process.platform === 'win32' && pid) {
          await new Promise((res) => {
            execFile('taskkill', ['/F', '/PID', String(pid), '/T'], { windowsHide: true }, () => res());
          });
        }
        this.vmProcess = null;
      }
      if (process.platform === 'win32' && (prevVmType === 'whpx-bundle' || prevSessionDir)) {
        await this._cleanupWindowsPortsAndOrphans(WHPX_BUNDLE_PORTS, prevSessionDir);
      }
      if (process.platform === 'darwin' && prevVmType === 'whpx-bundle') {
        await this._cleanupMacOrphans(this.getSessionsDir());
      }
      this.vmType = null;

      let wiped = { wipedCount: 0 };
      if (shouldWipe) {
        wiped = await this.wipeLabArtifacts(options.sessionsDir || options.labsDir || '');
      }
      return { stopped: true, wiped: shouldWipe, results: cksResults, ...wiped };
    })().finally(() => {
      this._stoppingPromise = null;
    });
    return this._stoppingPromise;
  }
}

const instance = new LocalLabOrchestrator();
instance.PACK_REGISTRY = PACK_REGISTRY;
instance.resolvePackMeta = resolvePackMeta;
module.exports = instance;
