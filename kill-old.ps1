param(
  [string]$TargetNames = '',
  [string]$InstallDir = '',
  [int]$IncludeLabTools = 0
)

$ErrorActionPreference = 'SilentlyContinue'
$targetList = @()
if ($TargetNames) {
  $targetList = $TargetNames -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ }
}

$parentPid = 0
try {
  $selfProc = Get-CimInstance Win32_Process -Filter "ProcessId = $PID"
  if ($selfProc -and $selfProc.ParentProcessId) {
    $parentPid = [int]$selfProc.ParentProcessId
  }
} catch {}

$normInst = ''
if ($InstallDir) {
  $normInst = $InstallDir.TrimEnd('\', '/')
}

$procs = @()
try {
  $procs = Get-CimInstance Win32_Process
} catch {}

foreach ($proc in $procs) {
  $pidVal = [int]$proc.ProcessId
  if ($pidVal -eq $PID -or ($parentPid -gt 0 -and $pidVal -eq $parentPid)) {
    continue
  }

  $name = [string]$proc.Name
  $exePath = [string]$proc.ExecutablePath
  $cmdLine = [string]$proc.CommandLine

  $shouldKill = $false

  if ($targetList -contains $name) {
    $isInstallerArtifact = ($exePath -like '*\Downloads\*') -or ($exePath -like '*-Setup*.exe') -or ($exePath -like '*-updater\pending\*')
    if (-not $isInstallerArtifact) {
      $matchesInst = ($normInst -and $exePath -and $exePath.StartsWith($normInst, [System.StringComparison]::OrdinalIgnoreCase))
      $matchesKnownFolder = ($exePath -like '*\Programs\EduTime*') -or ($exePath -like '*\Programs\edutime-kiosk*') -or ($exePath -like '*\Program Files\EduTime*') -or ($exePath -like '*\Program Files (x86)\EduTime*')
      if ($matchesInst -or $matchesKnownFolder) {
        $shouldKill = $true
      }
    }
  } elseif ($name -eq 'powershell.exe' -and ($cmdLine -match 'hook\.ps1|taskbar\.ps1')) {
    $shouldKill = $true
  } elseif ($IncludeLabTools -eq 1 -and (
    $name -eq 'qemu-system-x86_64.exe' -or
    $name -eq 'zstd.exe' -or
    ($name -eq 'python.exe' -and ($exePath -like '*\EduTime\runtime\python\*' -or $cmdLine -match 'win_supervisor\.py|l2hub\.py|rhcsa_reposerver\.py'))
  )) {
    $shouldKill = $true
  }

  if ($shouldKill) {
    try { Stop-Process -Id $pidVal -Force -ErrorAction SilentlyContinue } catch {}
  }
}
