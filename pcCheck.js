const os = require('os');
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFile } = require('child_process');

const ALWAYS_FORBIDDEN_APPS = [
  'telegram',
  'discord',
  'whatsapp',
  'anydesk',
  'teamviewer',
  'rustdesk',
  'ultraviewer',
  'parsec',
  'obs64',
  'obs32',
  'snippingtool',
  'screensketch',
  'sharex',
  'lightshot',
  'bandicam',
  'taskmgr',
  'processhacker',
  'procexp',
  'procexp64'
];

const NON_LAB_FORBIDDEN_VM_APPS = [
  'vmware',
  'vmware-vmx',
  'virtualbox',
  'virtualboxvm',
  'vboxheadless',
  'qemu-system-x86_64'
];

const VM_SIGNATURES = [
  { pattern: /vmware/i, vendor: 'VMware' },
  { pattern: /virtualbox|vbox/i, vendor: 'VirtualBox' },
  { pattern: /qemu|bochs/i, vendor: 'QEMU / KVM' },
  { pattern: /\bkvm\b/i, vendor: 'KVM' },
  { pattern: /xen/i, vendor: 'Xen' },
  { pattern: /parallels/i, vendor: 'Parallels' }
];

function runPowerShellJson(psScript, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(null);
      return;
    }
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        try {
          resolve(JSON.parse(stdout.trim()));
        } catch (e) {
          resolve(null);
        }
      }
    );
  });
}

function measureHttpsLatency(targetUrl = 'https://cdn.edutime.az/EduTime-Setup.exe', timeoutMs = 4000) {
  return new Promise((resolve) => {
    const start = Date.now();
    try {
      const req = https.request(targetUrl, { method: 'HEAD', timeout: timeoutMs }, (res) => {
        res.resume();
        resolve({ online: res.statusCode > 0 && res.statusCode < 500, latencyMs: Date.now() - start, statusCode: res.statusCode });
      });
      req.on('timeout', () => {
        req.destroy();
        resolve({ online: false, latencyMs: null, error: 'timeout' });
      });
      req.on('error', (err) => {
        resolve({ online: false, latencyMs: null, error: err.message });
      });
      req.end();
    } catch (e) {
      resolve({ online: false, latencyMs: null, error: e.message });
    }
  });
}

function detectVmFromWmi(wmi) {
  if (!wmi) return { isVM: false, vmVendor: '' };

  const csManufacturer = String(wmi.csManufacturer || '');
  const csModel = String(wmi.csModel || '');
  const biosSerial = String(wmi.biosSerial || '');
  const biosVersion = String(wmi.biosVersion || '');
  const boardVendor = String(wmi.boardVendor || '');
  const boardProduct = String(wmi.boardProduct || '');
  const gpuNames = Array.isArray(wmi.gpus) ? wmi.gpus.join(' ') : String(wmi.gpus || '');

  const combined = `${csManufacturer} ${csModel} ${biosSerial} ${biosVersion} ${boardVendor} ${boardProduct} ${gpuNames}`;

  for (const sig of VM_SIGNATURES) {
    if (sig.pattern.test(combined)) {
      return { isVM: true, vmVendor: sig.vendor };
    }
  }

  // Hyper-V Guest specifically reports ComputerSystem Model = "Virtual Machine"
  if (/microsoft/i.test(csManufacturer) && /virtual machine/i.test(csModel)) {
    return { isVM: true, vmVendor: 'Microsoft Hyper-V' };
  }

  return { isVM: false, vmVendor: '' };
}

function findLocalHypervisorPaths(extraUserDataDir = '') {
  const localAppRoot = process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'EduTime')
    : path.join(os.homedir(), '.edutime');
  const isMac = process.platform === 'darwin';
  const runtimeQemu = isMac
    ? path.join(localAppRoot, 'runtime', 'bin', 'qemu-system-x86_64')
    : path.join(localAppRoot, 'runtime', 'qemu-system-x86_64.exe');
  const runtimeNestedQemu = isMac
    ? path.join(localAppRoot, 'runtime', 'qemu-system-x86_64')
    : path.join(localAppRoot, 'runtime', 'qemu', 'qemu-system-x86_64.exe');
  const userDataQemu = extraUserDataDir
    ? path.join(extraUserDataDir, 'qemu', isMac ? 'qemu-system-x86_64' : 'qemu-system-x86_64.exe')
    : '';
  const candidates = {
    vboxManage: [
      'C:\\Program Files\\Oracle\\VirtualBox\\VBoxManage.exe',
      'C:\\Program Files (x86)\\Oracle\\VirtualBox\\VBoxManage.exe'
    ],
    qemu: [
      runtimeQemu,
      runtimeNestedQemu,
      path.join(process.resourcesPath || '', 'qemu', isMac ? 'qemu-system-x86_64' : 'qemu-system-x86_64.exe'),
      userDataQemu,
      isMac ? '/opt/homebrew/bin/qemu-system-x86_64' : '',
      isMac ? '/usr/local/bin/qemu-system-x86_64' : '',
      'C:\\Program Files\\qemu\\qemu-system-x86_64.exe'
    ].filter(Boolean),
    vmware: [
      'C:\\Program Files (x86)\\VMware\\VMware Workstation\\vmware.exe',
      'C:\\Program Files\\VMware\\VMware Player\\vmplayer.exe'
    ]
  };

  const firstExisting = (list) => {
    for (const p of list) {
      try {
        if (p && fs.existsSync(p)) return p;
      } catch (e) {}
    }
    return '';
  };

  const vboxManagePath = firstExisting(candidates.vboxManage);
  const qemuPath = firstExisting(candidates.qemu);
  const vmwarePath = firstExisting(candidates.vmware);

  return {
    virtualbox: Boolean(vboxManagePath),
    vboxManagePath,
    qemu: Boolean(qemuPath),
    qemuPath,
    vmware: Boolean(vmwarePath),
    vmwarePath,
    anyInstalled: Boolean(vboxManagePath || qemuPath || vmwarePath)
  };
}

async function collectWindowsDiagnostics(targetDriveLetter = 'C') {
  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$cs = Get-CimInstance Win32_ComputerSystem | Select-Object -First 1 Manufacturer, Model, HypervisorPresent, TotalPhysicalMemory
$bios = Get-CimInstance Win32_BIOS | Select-Object -First 1 SerialNumber, SMBIOSBIOSVersion
$board = Get-CimInstance Win32_BaseBoard | Select-Object -First 1 Manufacturer, Product
$cpus = @(Get-CimInstance Win32_Processor)
$gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name })
$drive = Get-PSDrive -Name '${String(targetDriveLetter || 'C').replace(/[^A-Za-z]/g, '').slice(0, 1) || 'C'}'
$procs = @(Get-Process | Select-Object -ExpandProperty ProcessName -Unique)
$cams = @(Get-CimInstance Win32_PnPEntity | Where-Object { ($_.PNPClass -eq 'Camera' -or $_.PNPClass -eq 'Image') -and $_.Status -eq 'OK' })
$mics = @(Get-CimInstance Win32_PnPEntity | Where-Object { $_.PNPClass -eq 'AudioEndpoint' -and $_.Status -eq 'OK' -and $_.DeviceID -like '*{0.0.1.*' })

$vtFirmware = $false
foreach ($c in $cpus) {
  if ($c.VirtualizationFirmwareEnabled -eq $true) { $vtFirmware = $true }
}

$obj = [ordered]@{
  csManufacturer = [string]$cs.Manufacturer
  csModel = [string]$cs.Model
  hypervisorPresent = [bool]$cs.HypervisorPresent
  totalMemoryBytes = [double]$cs.TotalPhysicalMemory
  biosSerial = [string]$bios.SerialNumber
  biosVersion = [string]$bios.SMBIOSBIOSVersion
  boardVendor = [string]$board.Manufacturer
  boardProduct = [string]$board.Product
  gpus = $gpus
  vtFirmware = [bool]$vtFirmware
  diskFreeBytes = if ($drive) { [double]$drive.Free } else { 0 }
  diskUsedBytes = if ($drive) { [double]$drive.Used } else { 0 }
  processes = $procs
  cameraCount = $cams.Count
  audioEndpointCount = $mics.Count
}
$obj | ConvertTo-Json -Compress -Depth 3
`;
  return runPowerShellJson(psScript);
}

async function runPcCheck(screen, options = {}) {
  const profile = options?.profile || (options?.labMode ? 'lab_proctored' : 'lockdown_mcq');
  const labMode = Boolean(options?.labMode || profile === 'lab_proctored');
  const minRamGB = Number(options?.minRamGB || 8);
  const minDiskGB = Number(options?.minDiskGB || 25);
  const minCpuCores = Number(options?.minCpuCores || 2);

  const displays = screen ? screen.getAllDisplays() : [];
  const monitorCount = displays.length || 1;
  const hasMultipleMonitors = monitorCount > 1;

  const localDataDir = process.env.LOCALAPPDATA || os.homedir() || 'C:\\';
  const driveMatch = String(localDataDir).match(/^([A-Za-z]):/);
  const driveLetter = driveMatch ? driveMatch[1].toUpperCase() : 'C';

  const [wmi, network] = await Promise.all([
    collectWindowsDiagnostics(driveLetter),
    measureHttpsLatency()
  ]);

  const vmResult = detectVmFromWmi(wmi);

  const runningProcs = Array.isArray(wmi?.processes) ? wmi.processes : [];
  const blacklist = labMode
    ? ALWAYS_FORBIDDEN_APPS
    : ALWAYS_FORBIDDEN_APPS.concat(NON_LAB_FORBIDDEN_VM_APPS);

  const forbiddenApps = [];
  const seen = new Set();
  for (const proc of runningProcs) {
    const lower = String(proc || '').toLowerCase();
    if (blacklist.includes(lower) && !seen.has(lower)) {
      seen.add(lower);
      forbiddenApps.push(proc);
    }
  }

  const cpus = os.cpus() || [];
  const cpuCores = cpus.length || 1;
  const cpuModel = cpus[0]?.model || '';
  const arch = process.arch;

  const totalMemBytes = wmi?.totalMemoryBytes > 0 ? wmi.totalMemoryBytes : os.totalmem();
  const ramTotalGB = Math.round((totalMemBytes / (1024 ** 3)) * 10) / 10;
  const ramFreeGB = Math.round((os.freemem() / (1024 ** 3)) * 10) / 10;

  // wmi yalnız Windows-dadır; Mac-da boş yeri fayl sistemindən oxuyuruq
  let macDisk = null;
  if (process.platform === 'darwin') {
    try { macDisk = fs.statfsSync(os.homedir()); } catch (_) {}
  }
  const diskFreeBytes = macDisk ? macDisk.bavail * macDisk.bsize : Number(wmi?.diskFreeBytes || 0);
  const diskTotalBytes = macDisk ? macDisk.blocks * macDisk.bsize : diskFreeBytes + Number(wmi?.diskUsedBytes || 0);
  const diskFreeGB = Math.round((diskFreeBytes / (1024 ** 3)) * 10) / 10;
  const diskTotalGB = Math.round((diskTotalBytes / (1024 ** 3)) * 10) / 10;

  // On Windows 11 with Hyper-V/WSL2 active, VirtualizationFirmwareEnabled may read false while HypervisorPresent is true
  const isMacHost = process.platform === 'darwin';
  const firmwareEnabled = Boolean(wmi?.vtFirmware);
  const hypervisorPresent = Boolean(wmi?.hypervisorPresent);
  const virtualizationEnabled = isMacHost
    ? true
    : (process.platform === 'win32' ? (wmi ? (firmwareEnabled || hypervisorPresent) : null) : null);

  const archSupported = isMacHost ? (arch === 'arm64' || arch === 'x64') : arch === 'x64';
  const hypervisor = findLocalHypervisorPaths();
  const cameraCount = Number(wmi?.cameraCount ?? 0);
  const micCount = Number(wmi?.audioEndpointCount ?? 0);

  const checks = [
    {
      id: 'monitors',
      title: 'Ekran sayı',
      status: hasMultipleMonitors ? 'fail' : 'pass',
      requiredForLockdown: true,
      requiredForLab: true,
      detail: hasMultipleMonitors
        ? `${monitorCount} monitor qoşuludur — əlavə monitoru ayırın`
        : 'Tək monitor təsdiqləndi'
    },
    {
      id: 'anti_vm',
      title: 'Fiziki kompüter (Anti-VM)',
      status: vmResult.isVM ? 'fail' : 'pass',
      requiredForLockdown: true,
      requiredForLab: true,
      detail: vmResult.isVM
        ? `Virtual maşın (${vmResult.vmVendor}) daxilindən giriş qadağandır`
        : 'Fiziki cihaz təsdiqləndi'
    },
    {
      id: 'forbidden_apps',
      title: 'Arxa plan proqramları',
      status: forbiddenApps.length > 0 ? 'fail' : 'pass',
      requiredForLockdown: true,
      requiredForLab: true,
      detail: forbiddenApps.length > 0
        ? `Bağlanmalı proqramlar: ${forbiddenApps.join(', ')}`
        : 'Qadağan olunmuş proqram işləmir'
    },
    {
      id: 'arch_cpu',
      title: 'Prosessor (x64 & Nüvə)',
      status: !archSupported || cpuCores < minCpuCores ? 'fail' : (cpuCores < 4 ? 'warn' : 'pass'),
      requiredForLockdown: false,
      requiredForLab: true,
      detail: `${cpuCores} nüvə (${arch}) — ${cpuModel || 'CPU'}`
    },
    {
      id: 'ram',
      title: 'Operativ yaddaş (RAM)',
      status: ramTotalGB < minRamGB ? 'fail' : (ramTotalGB < 12 ? 'warn' : 'pass'),
      requiredForLockdown: false,
      requiredForLab: true,
      detail: `${ramTotalGB} GB ümumi / ${ramFreeGB} GB boş (Lab üçün min ${minRamGB} GB, tövsiyə 12+ GB)`
    },
    {
      id: 'disk',
      title: macDisk ? 'Disk boş yeri' : `Disk boş yeri (${driveLetter}:)`,
      status: process.platform !== 'win32' && !macDisk ? 'warn' : (diskFreeGB < minDiskGB ? 'fail' : 'pass'),
      requiredForLockdown: false,
      requiredForLab: true,
      detail: process.platform !== 'win32' && !macDisk
        ? 'Yalnız Windows mühitində ölçülür'
        : `${diskFreeGB} GB boş yer (Min ${minDiskGB} GB tələb olunur)`
    },
    {
      id: 'virtualization',
      title: 'BIOS Virtuallaşdırma (VT-x / AMD-V)',
      status: isMacHost ? 'pass' : (virtualizationEnabled === true
        ? (hypervisorPresent ? 'pass' : 'warn')
        : (virtualizationEnabled === false ? 'fail' : 'warn')),
      requiredForLockdown: false,
      requiredForLab: true,
      detail: isMacHost
        ? (arch === 'arm64'
            ? 'Apple Silicon — Hypervisor.framework (HVF) aktivdir'
            : 'Intel Mac — HVF hardware virtualization')
        : (virtualizationEnabled === true
            ? (hypervisorPresent
                ? 'Aktivdir (Hyper-V / WHPX aktiv)'
                : 'BIOS VT-x aktivdir, lakin Windows Hypervisor Platform (WHPX) deaktivdir (yavaş TCG rejimi)')
            : (virtualizationEnabled === false
                ? 'BIOS-da Virtualization (VT-x / AMD-V) bağlıdır — aktivləşdirin'
                : 'Yoxlanıla bilmədi'))
    },
    {
      id: 'network',
      title: 'İnternet bağlantısı',
      status: network.online ? 'pass' : 'fail',
      requiredForLockdown: false,
      requiredForLab: true,
      detail: network.online
        ? `Bağlantı aktivdir (${network.latencyMs} ms)`
        : `Serverə qoşulma xətası (${network.error || 'offline'})`
    }
  ];

  const readyForLockdown = checks
    .filter((c) => c.requiredForLockdown)
    .every((c) => c.status !== 'fail');

  const readyForLab = checks
    .filter((c) => c.requiredForLab)
    .every((c) => c.status !== 'fail');

  return {
    // Existing ExamLockdownShield contract (backwards-compatible)
    hasMultipleMonitors,
    monitorCount,
    isVM: vmResult.isVM,
    vmVendor: vmResult.vmVendor,
    forbiddenApps,

    // Extended PC Readiness contract
    profile,
    readyForLockdown,
    readyForLab,
    hardware: {
      cpuCores,
      cpuModel,
      arch,
      ramTotalGB,
      ramFreeGB,
      diskFreeGB,
      diskTotalGB,
      drive: driveLetter
    },
    virtualization: {
      enabled: virtualizationEnabled,
      firmwareEnabled,
      hypervisorPresent: isMacHost ? true : hypervisorPresent,
      whpxMissing: process.platform === 'win32' && Boolean(wmi) && !hypervisorPresent,
      ...hypervisor
    },
    devices: {
      cameraCount,
      micCount
    },
    network,
    checks,
    checkedAt: new Date().toISOString()
  };
}

function enableWindowsHypervisorPlatform() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      return resolve({ ok: false, error: 'Yalnız Windows əməliyyat sistemində dəstəklənir.' });
    }
    const innerScript = [
      'try {',
      '  Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All -NoRestart -ErrorAction Stop | Out-Null',
      '  exit 0',
      '} catch {',
      '  $p = Start-Process -FilePath dism.exe -ArgumentList "/Online","/Enable-Feature","/FeatureName:HypervisorPlatform","/All","/NoRestart" -Wait -PassThru -WindowStyle Hidden',
      '  exit $p.ExitCode',
      '}'
    ].join('; ');
    const encodedInner = Buffer.from(innerScript, 'utf16le').toString('base64');
    const outerScript = [
      '$ErrorActionPreference = "Stop"',
      `try { $proc = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList @("-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-EncodedCommand","${encodedInner}"); exit $proc.ExitCode }`,
      'catch { Write-Error $_.Exception.Message; exit 1 }'
    ].join('; ');
    const encodedOuter = Buffer.from(outerScript, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedOuter],
      { timeout: 180000, windowsHide: true },
      (err, _stdout, stderr) => {
        if (err) {
          const msg = String(stderr || err.message || 'İcazə verilmədi və ya xəta baş verdi');
          return resolve({ ok: false, error: msg.trim() });
        }
        resolve({
          ok: true,
          restartRequired: true,
          message: 'Windows Hypervisor Platform (WHPX) aktivləşdirildi. Tətbiqin sürətli işləməsi üçün kompüteri 1 dəfə Restart edin.'
        });
      }
    );
  });
}

module.exports = {
  ALWAYS_FORBIDDEN_APPS,
  NON_LAB_FORBIDDEN_VM_APPS,
  runPcCheck,
  detectVmFromWmi,
  findLocalHypervisorPaths,
  enableWindowsHypervisorPlatform
};
