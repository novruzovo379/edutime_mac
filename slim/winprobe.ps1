# can this Windows runner start a virtual machine with WHPX?
$ErrorActionPreference = 'Continue'
Get-CimInstance Win32_Processor | Select-Object Name, NumberOfLogicalProcessors, VirtualizationFirmwareEnabled, SecondLevelAddressTranslationExtensions | Format-List
Get-CimInstance Win32_ComputerSystem | Select-Object HypervisorPresent, Model, TotalPhysicalMemory | Format-List
Get-PSDrive -PSProvider FileSystem | Select-Object Name, Used, Free | Format-Table
foreach ($f in 'HypervisorPlatform', 'VirtualMachinePlatform', 'Microsoft-Hyper-V') { $x = Get-WindowsOptionalFeature -Online -FeatureName $f -ErrorAction SilentlyContinue; "$f = $($x.State)" }
Test-Path C:\Windows\System32\WinHvPlatform.dll
$w = 'C:\probe'; New-Item -ItemType Directory -Force $w | Out-Null
curl.exe -sf -o $w\r.zip https://cdn.edutime.az/labs/runtime-win64-v1.zip; Expand-Archive $w\r.zip $w\rt -Force
$q = (Get-ChildItem $w\rt -Recurse -Filter qemu-system-x86_64.exe | Select-Object -First 1).FullName; "qemu: $q"; & $q --version
function Try-Whpx($label) {
  "== $label"; $p = Start-Process $q -ArgumentList '-machine', 'pc', '-accel', 'whpx', '-m', '512', '-smp', '2', '-display', 'none', '-serial', "file:$w\s.log", '-boot', 'd' -PassThru -RedirectStandardError $w\e.log -RedirectStandardOutput $w\o.log
  Start-Sleep 12; "still running: $(-not $p.HasExited)"; if (-not $p.HasExited) { "cpu seconds: $($p.CPU)"; Stop-Process $p -Force }; Get-Content $w\e.log -ErrorAction SilentlyContinue | Select-Object -First 8 }
Try-Whpx 'as it is'
if ((Get-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform).State -ne 'Enabled') { $r = Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All -NoRestart; "restart needed: $($r.RestartNeeded)"; Try-Whpx 'after enabling the feature' }
