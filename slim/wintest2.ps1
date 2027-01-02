param([string]$Exam, [int]$Runs = 1)
$ErrorActionPreference = 'Stop'; $w = 'D:\t'; New-Item -ItemType Directory -Force $w, D:\EduTime\images | Out-Null
New-Item -ItemType Junction -Path "$env:LOCALAPPDATA\EduTime" -Target D:\EduTime | Out-Null
"cpu: $((Get-CimInstance Win32_Processor).Name)"; Set-Location $w
try { Set-DisplayResolution -Width 1920 -Height 1080 -Force } catch { "display: $_" }
curl.exe -sf -o s.exe https://cdn.edutime.az/demo/EduTime-Demo-Setup.exe; 7z e -y s.exe '$PLUGINSDIR/app-64.7z' | Out-Null; 7z x -y app-64.7z -oapp | Out-Null
$e = (Get-ChildItem app -Filter EduTimeDemo.exe | Select-Object -First 1).FullName
if (Test-Path "$PSScriptRoot\journal.on") { $a = (Get-ChildItem app -Recurse -Filter app.asar | Select-Object -First 1).FullName; npx --yes @electron/asar extract $a x; node "$PSScriptRoot\addlog.js" x; npx --yes @electron/asar pack x $a; "packed again" }
node "$PSScriptRoot\wintest2.js" $e $Exam $Runs
