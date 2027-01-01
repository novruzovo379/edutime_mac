param([string]$Disk = 'cks-exam-slim-v1', [int]$Runs = 2, [int]$Limit = 1200)
$ErrorActionPreference = 'Stop'; $w = 'D:\t'; New-Item -ItemType Directory -Force $w, D:\EduTime\images, D:\EduTime\runtime | Out-Null
New-Item -ItemType Junction -Path "$env:LOCALAPPDATA\EduTime" -Target D:\EduTime | Out-Null
"cpu: $((Get-CimInstance Win32_Processor).Name)"; Set-Location $w
curl.exe -sf -o s.exe https://cdn.edutime.az/demo/EduTime-Demo-Setup.exe; 7z e -y s.exe '$PLUGINSDIR/app-64.7z' | Out-Null; 7z x -y app-64.7z -oapp | Out-Null
curl.exe -sf -o rt.zip https://cdn.edutime.az/labs/runtime-win64-v1.zip; Expand-Archive rt.zip rt -Force; $z = (Get-ChildItem rt -Recurse -Filter zstd.exe | Select-Object -First 1).FullName
curl.exe -sf --retry 3 -o d.zst "https://cdn.edutime.az/labs/$Disk.qcow2.zst"; & $z -d -q -f --long=31 d.zst -o D:\EduTime\images\cks-exam.qcow2; Remove-Item d.zst
"disk: $((Get-Item D:\EduTime\images\cks-exam.qcow2).Length)"; $e = (Get-ChildItem app -Filter EduTimeDemo.exe | Select-Object -First 1).FullName; "program: $((Get-Item $e).VersionInfo.ProductVersion)"
node "$PSScriptRoot\wintest.js" $e $Runs $Limit
