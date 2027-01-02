"cards check"; $ErrorActionPreference = 'Stop'; $w = 'D:\t'; New-Item -ItemType Directory -Force $w, D:\o | Out-Null; $here = $PSScriptRoot; Set-Location $w
curl.exe -sf -o s.exe https://cdn.edutime.az/demo/EduTime-Demo-Setup.exe; 7z e -y s.exe '$PLUGINSDIR/app-64.7z' | Out-Null; 7z x -y app-64.7z -oapp | Out-Null
$e = (Get-ChildItem app -Filter EduTimeDemo.exe | Select-Object -First 1).FullName; $res = (Get-ChildItem app -Recurse -Filter app.asar | Select-Object -First 1).DirectoryName
node "$here\cards.js" $e demo; node "$here\..\addlog.js" $res prod; node "$here\cards.js" $e prod
