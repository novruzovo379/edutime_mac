# can a running WHPX machine be frozen with its memory and continued later in a new process?
$ErrorActionPreference = 'Continue'
Get-CimInstance Win32_Processor | Select-Object Name, NumberOfLogicalProcessors | Format-List
$w = 'C:\probe'; New-Item -ItemType Directory -Force $w | Out-Null
curl.exe -sf -o $w\r.zip https://cdn.edutime.az/labs/runtime-win64-v1.zip; Expand-Archive $w\r.zip $w\rt -Force
$q = (Get-ChildItem $w\rt -Recurse -Filter qemu-system-x86_64.exe | Select-Object -First 1).FullName; $img = Join-Path (Split-Path $q) 'qemu-img.exe'; & $q --version | Select-Object -First 1
if (-not (Test-Path $img)) { "no qemu-img next to qemu"; Get-ChildItem $w\rt -Recurse -Filter '*.exe' | Select-Object -ExpandProperty Name }
function Ask($cmd, $sec = 5) { # one command to the machine's monitor
  try { $c = New-Object Net.Sockets.TcpClient('127.0.0.1', 4444); $s = $c.GetStream(); $s.ReadTimeout = 1000; Start-Sleep -Milliseconds 400
    $b = [Text.Encoding]::ASCII.GetBytes("$cmd`n"); $s.Write($b, 0, $b.Length); $out = ''; $end = (Get-Date).AddSeconds($sec); $buf = New-Object byte[] 65536
    while ((Get-Date) -lt $end) { if ($s.DataAvailable) { $n = $s.Read($buf, 0, 65536); $out += [Text.Encoding]::ASCII.GetString($buf, 0, $n) } else { Start-Sleep -Milliseconds 100 } }
    $c.Close(); "[$cmd]"; ($out -replace "\x1b\[[0-9;]*[A-Za-z]", '') -split "`r?`n" | Where-Object { $_ -and $_ -notmatch '^QEMU .* monitor' } | Select-Object -Last 14 } catch { "[$cmd] monitor does not answer: $_" } }
function Run($label, $accel, $more) {
  "== $label ($accel)"; $a = @('-machine', 'pc,hpet=off', '-accel', $accel, '-cpu', 'Nehalem', '-m', '1024', '-smp', '4', '-display', 'none', '-drive', "file=$w\d.qcow2,format=qcow2,if=virtio", '-netdev', 'user,id=n0', '-device', 'virtio-net-pci,netdev=n0', '-monitor', 'tcp:127.0.0.1:4444,server,nowait') + $more
  $script:p = Start-Process $q -ArgumentList $a -PassThru -RedirectStandardError $w\e.log -RedirectStandardOutput $w\o.log; Start-Sleep 10; "running: $(-not $p.HasExited)"; Get-Content $w\e.log -ErrorAction SilentlyContinue | Select-Object -First 8 }
function End { if (-not $p.HasExited) { Stop-Process $p -Force }; Start-Sleep 2; Get-Content $w\e.log -ErrorAction SilentlyContinue | Select-Object -Last 8 }
foreach ($accel in 'whpx,kernel-irqchip=off', 'whpx') {
  Remove-Item $w\d.qcow2 -ErrorAction SilentlyContinue; & $img create -q -f qcow2 $w\d.qcow2 4G
  Run 'first start' $accel @(); Ask 'info status'; Ask 'info migrate -a' 3; Ask 'savevm ready' 25; Ask 'info snapshots'; Ask 'info registers' 2 | Select-Object -Last 6; Ask 'loadvm ready' 15; Ask 'info status'; End
  Run 'continue in a new process' $accel @('-loadvm', 'ready'); Ask 'info status'; Ask 'info registers' 2 | Select-Object -Last 6; End }
