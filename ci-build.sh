#!/usr/bin/env bash
set -euo pipefail

TARGET_ENV="${1:-${TARGET_ENV:-demo}}"
if [[ "$TARGET_ENV" != "demo" && "$TARGET_ENV" != "prod" ]]; then
  echo "Usage: $0 [demo|prod]"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

VERSION="$(node -p "require('./package.json').version")"
ARCH="$(uname -m)"
if [[ "$ARCH" == "aarch64" || "$ARCH" == "arm64" ]]; then
  AB_ARCH="arm64"
else
  AB_ARCH="x64"
fi

if [[ "$TARGET_ENV" == "demo" ]]; then
  APP_NAME="EduTime Demo"
  APP_EXE="EduTimeDemo.exe"
  OUT_NAME="EduTime-Demo-Setup.exe"
  INSTALL_FOLDER="EduTimeDemo"
  APP_GUID="9a7f22e1-4c8b-5a12-9d31-edutime0demo1"
  DEFAULT_SITE="https://demo.edutime.az"
  FEED_URL="https://cdn.edutime.az/demo"
  PRIMARY_PROTO="edutime-demo"
  PROTO_LIST='["edutime-demo", "edutime-lab"]'
else
  APP_NAME="EduTime"
  APP_EXE="EduTime.exe"
  OUT_NAME="EduTime-Setup.exe"
  INSTALL_FOLDER="EduTime"
  APP_GUID="3b88475e-45ae-59b1-98b1-4329b65eabe3"
  DEFAULT_SITE="https://edutime.az"
  FEED_URL="https://cdn.edutime.az"
  PRIMARY_PROTO="edutime"
  PROTO_LIST='["edutime", "edutime-lab"]'
fi

WORK_DIR="/tmp/edutime_ci_work_${TARGET_ENV}"
DIST_DIR="${SCRIPT_DIR}/dist"
STAGE_DIR="${WORK_DIR}/stage"
PLUGINS_DIR="${WORK_DIR}/nsis-plugins"
TOOLS_DIR="/tmp/edutime_ci_tools"
ZIP_7Z="${WORK_DIR}/app-64.7z"
NSI_FILE="${WORK_DIR}/installer.nsi"
OUT_EXE="${DIST_DIR}/${OUT_NAME}"
YML_FILE="${DIST_DIR}/latest.yml"

echo "=== [Desktop CI] env=${TARGET_ENV} version=${VERSION} arch=${AB_ARCH} -> ${OUT_NAME} ==="

rm -rf "$WORK_DIR" "$DIST_DIR"
mkdir -p "$WORK_DIR" "$DIST_DIR" "$STAGE_DIR" "$PLUGINS_DIR" "$TOOLS_DIR"

# 1. OS & Node build dependencies
if ! command -v makensis >/dev/null 2>&1 || ! command -v 7z >/dev/null 2>&1 || ! python3 -c "import boto3" >/dev/null 2>&1; then
  apt-get update -qq >/dev/null
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nsis p7zip-full curl python3-boto3 ca-certificates >/dev/null
fi

# Validate JS syntax
node --check main.js preload.js preload_pin.js autoUpdateHelper.js labDownloader.js labLauncher.js pcCheck.js siteSync.js offlineStore.js rhcsaChecks.js rhcsaStart.js aiProctor.js
node scripts/test-qemu-acceleration.js
node scripts/test-cks-bundle.js
node scripts/test-vnc-viewer.js
node scripts/test-rhcsa-checks.js
node -e '
const fs = require("fs");
const html = fs.readFileSync("launcher.html", "utf8");
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) throw new Error("No script tag in launcher.html");
new Function(m[1]);
'

# Runtime deps (electron-updater) for app.asar
npm ci --omit=dev --silent
if [[ ! -x "${TOOLS_DIR}/node_modules/app-builder-bin/linux/${AB_ARCH}/app-builder" || ! -x "${TOOLS_DIR}/node_modules/.bin/asar" ]]; then
  npm --prefix "$TOOLS_DIR" install --no-save --silent asar@3.2.0 app-builder-bin
fi
chmod +x "${TOOLS_DIR}/node_modules/app-builder-bin/linux/${AB_ARCH}/app-builder"

# 2. Fetch immutable base Electron x64 binary & Nsis7z plugin
curl -fsSL "https://cdn.edutime.az/desktop-ci/electron-win32-x64-base.tar.gz" -o "${WORK_DIR}/base.tar.gz"
curl -fsSL "https://cdn.edutime.az/desktop-ci/nsis7z-plugins.tar.gz" -o "${WORK_DIR}/plugins.tar.gz"
tar -C "$STAGE_DIR" -xzf "${WORK_DIR}/base.tar.gz"
tar -C "$PLUGINS_DIR" -xzf "${WORK_DIR}/plugins.tar.gz"

if [[ "$APP_EXE" != "EduTime.exe" && -f "${STAGE_DIR}/EduTime.exe" ]]; then
  mv "${STAGE_DIR}/EduTime.exe" "${STAGE_DIR}/${APP_EXE}"
fi

# 3. Write target environment desktop-config.json & pack app.asar
cat > "${SCRIPT_DIR}/desktop-config.json" << EOF
{
  "channel": "${TARGET_ENV}",
  "appName": "${APP_NAME}",
  "defaultSiteUrl": "${DEFAULT_SITE}",
  "feedUrl": "${FEED_URL}",
  "protocols": ${PROTO_LIST}
}
EOF

rm -rf "${STAGE_DIR}/resources/app.asar" "${STAGE_DIR}/resources/app.asar.unpacked" "${STAGE_DIR}/resources/qemu" "${STAGE_DIR}/resources/bin"
"${TOOLS_DIR}/node_modules/.bin/asar" pack "$SCRIPT_DIR" "${STAGE_DIR}/resources/app.asar" --unpack "{*.ps1,node_modules/**/*.node}"
printf "provider: generic\nurl: %s\n" "$FEED_URL" > "${STAGE_DIR}/resources/app-update.yml"

# 4. Compress stage -> app-64.7z
(cd "$STAGE_DIR" && 7z a -t7z -m0=lzma2 -mx=6 -mmt=on "$ZIP_7Z" . >/dev/null)
7z t "$ZIP_7Z" >/dev/null

# 5. Generate NSIS script (clean legacy parallel installs, preserve %LOCALAPPDATA%\EduTime\runtime & images)
if [[ "$TARGET_ENV" == "demo" ]]; then
  LEGACY_CLEAN_NSI='
  ${If} ${FileExists} "$LOCALAPPDATA\Programs\EduTimeLab\Uninstall EduTimeLab.exe"
    nsExec::Exec '\''"$LOCALAPPDATA\Programs\EduTimeLab\Uninstall EduTimeLab.exe" /S'\''
  ${EndIf}
  RMDir /r "$LOCALAPPDATA\Programs\EduTimeLab"
  Delete "$DESKTOP\EduTimeLab.lnk"
  RMDir /r "$SMPROGRAMS\EduTimeLab"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EduTimeLab"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\c9d4e21a-7f3b-4e8a-9c12-edutime00lab1"
  DeleteRegKey HKCU "Software\EduTimeLab"
'
else
  LEGACY_CLEAN_NSI='
  ${If} ${FileExists} "$LOCALAPPDATA\Programs\EduTimeLab\Uninstall EduTimeLab.exe"
    nsExec::Exec '\''"$LOCALAPPDATA\Programs\EduTimeLab\Uninstall EduTimeLab.exe" /S'\''
  ${EndIf}
  RMDir /r "$LOCALAPPDATA\Programs\EduTimeLab"
  Delete "$DESKTOP\EduTimeLab.lnk"
  RMDir /r "$SMPROGRAMS\EduTimeLab"

  ${If} ${FileExists} "$LOCALAPPDATA\Programs\edutime-kiosk\Uninstall EduTime.exe"
    nsExec::Exec '\''"$LOCALAPPDATA\Programs\edutime-kiosk\Uninstall EduTime.exe" /S'\''
  ${EndIf}
  RMDir /r "$LOCALAPPDATA\Programs\edutime-kiosk"

  ${If} ${FileExists} "$PROGRAMFILES64\EduTime\Uninstall EduTime.exe"
    nsExec::Exec '\''"$PROGRAMFILES64\EduTime\Uninstall EduTime.exe" /S'\''
  ${EndIf}

  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EduTime"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\edutime-kiosk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EduTimeLab"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\c9d4e21a-7f3b-4e8a-9c12-edutime00lab1"
  DeleteRegKey HKCU "Software\EduTimeLab"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_GUID}"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\c9d4e21a-7f3b-4e8a-9c12-edutime00lab1"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\EduTime"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\EduTimeLab"
'
fi

cat > "$NSI_FILE" << EOF
Unicode True
!addplugindir "${PLUGINS_DIR}"
!include "MUI2.nsh"
!include "LogicLib.nsh"

!define APP_NAME "${APP_NAME}"
!define APP_EXE "${APP_EXE}"
!define APP_VERSION "${VERSION}"
!define APP_GUID "${APP_GUID}"
!define APP_PUBLISHER "EduTime"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\\\${APP_GUID}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=1033 "FileDescription" "${APP_NAME} Secure Exam & On-Demand Lab Desktop"
VIAddVersionKey /LANG=1033 "CompanyName" "EduTime"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Copyright (C) 2026 EduTime"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "OriginalFilename" "${OUT_NAME}"
VIAddVersionKey /LANG=1033 "InternalName" "${APP_NAME}"

Name "\${APP_NAME} \${APP_VERSION}"
OutFile "${OUT_EXE}"
InstallDir "\$LOCALAPPDATA\Programs\\${INSTALL_FOLDER}"
InstallDirRegKey HKCU "Software\\${INSTALL_FOLDER}" "InstallDir"
RequestExecutionLevel user
SetCompressor zlib

!define MUI_ICON "${SCRIPT_DIR}/edutime.ico"
!define MUI_UNICON "${SCRIPT_DIR}/edutime.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "\$INSTDIR\\\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "${APP_NAME}-i indi baslat"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Section "\${APP_NAME}" SecMain
  InitPluginsDir
  SetOutPath "\$PLUGINSDIR"
  File "/oname=\$PLUGINSDIR\kill-old.ps1" "${SCRIPT_DIR}/kill-old.ps1"
  SetCompress off
  File "/oname=\$PLUGINSDIR\app-64.7z" "${ZIP_7Z}"
  SetCompress auto

  nsExec::Exec 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "\$PLUGINSDIR\kill-old.ps1" -TargetNames "${APP_EXE},edutime-kiosk.exe,EduTimeLab.exe" -InstallDir "\$INSTDIR" -IncludeLabTools 1'
  Sleep 800

${LEGACY_CLEAN_NSI}

  CreateDirectory "\$INSTDIR"
  Delete "\$INSTDIR\\\${APP_EXE}"
  Delete "\$INSTDIR\resources\app.asar"
  Delete "\$INSTDIR\resources\app-update.yml"
  RMDir /r "\$INSTDIR\resources\app.asar.unpacked"
  RMDir /r "\$INSTDIR\resources\qemu"
  RMDir /r "\$INSTDIR\resources\bin"

  SetOutPath "\$INSTDIR"
  Nsis7z::ExtractWithDetails "\$PLUGINSDIR\app-64.7z" "Fayllar cixarilir %s..."

  \${IfNot} \${FileExists} "\$INSTDIR\\\${APP_EXE}"
    MessageBox MB_ICONSTOP|MB_OK "Qurasdirma xetasi: \${APP_EXE} cixarilmadi (\$INSTDIR)." /SD IDOK
    Abort
  \${EndIf}
  ClearErrors
  FileOpen \$0 "\$INSTDIR\\\${APP_EXE}" r
  \${If} \${Errors}
    MessageBox MB_ICONSTOP|MB_OK "Qurasdirma xetasi: \${APP_EXE} acila bilmedi." /SD IDOK
    Abort
  \${EndIf}
  FileSeek \$0 0 END \$1
  FileClose \$0
  \${If} \$1 < 1048576
    MessageBox MB_ICONSTOP|MB_OK "Qurasdirma xetasi: \${APP_EXE} natamam cixarildi (\$1 bayt)." /SD IDOK
    Abort
  \${EndIf}

  WriteRegStr HKCU "Software\\${INSTALL_FOLDER}" "InstallDir" "\$INSTDIR"
  WriteRegStr HKCU "Software\\${INSTALL_FOLDER}" "Version" "\${APP_VERSION}"

  DeleteRegKey HKCU "Software\Classes\\${PRIMARY_PROTO}"
  WriteRegStr HKCU "Software\Classes\\${PRIMARY_PROTO}" "" "URL:${APP_NAME} Protocol"
  WriteRegStr HKCU "Software\Classes\\${PRIMARY_PROTO}" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\\${PRIMARY_PROTO}\DefaultIcon" "" "\$INSTDIR\\\${APP_EXE},0"
  WriteRegStr HKCU "Software\Classes\\${PRIMARY_PROTO}\shell\open\command" "" '"\$INSTDIR\\\${APP_EXE}" "%1"'

  DeleteRegKey HKCU "Software\Classes\edutime-lab"
  WriteRegStr HKCU "Software\Classes\edutime-lab" "" "URL:EduTime Lab Protocol"
  WriteRegStr HKCU "Software\Classes\edutime-lab" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\edutime-lab\DefaultIcon" "" "\$INSTDIR\\\${APP_EXE},0"
  WriteRegStr HKCU "Software\Classes\edutime-lab\shell\open\command" "" '"\$INSTDIR\\\${APP_EXE}" "%1"'

  CreateDirectory "\$SMPROGRAMS\\\${APP_NAME}"
  CreateShortCut "\$SMPROGRAMS\\\${APP_NAME}\\\${APP_NAME}.lnk" "\$INSTDIR\\\${APP_EXE}" "" "\$INSTDIR\\\${APP_EXE}" 0
  CreateShortCut "\$SMPROGRAMS\\\${APP_NAME}\Uninstall \${APP_NAME}.lnk" "\$INSTDIR\Uninstall \${APP_NAME}.exe"
  CreateShortCut "\$DESKTOP\\\${APP_NAME}.lnk" "\$INSTDIR\\\${APP_EXE}"

  WriteUninstaller "\$INSTDIR\Uninstall \${APP_NAME}.exe"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "DisplayName" "\${APP_NAME}"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "DisplayVersion" "\${APP_VERSION}"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "Publisher" "\${APP_PUBLISHER}"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "InstallLocation" "\$INSTDIR"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "UninstallString" '"\$INSTDIR\Uninstall \${APP_NAME}.exe"'
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "DisplayIcon" "\$INSTDIR\\\${APP_EXE}"
  WriteRegDWORD HKCU "\${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "\${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  InitPluginsDir
  File "/oname=\$PLUGINSDIR\kill-old.ps1" "${SCRIPT_DIR}/kill-old.ps1"
  nsExec::Exec 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "\$PLUGINSDIR\kill-old.ps1" -TargetNames "\${APP_EXE}" -InstallDir "\$INSTDIR" -IncludeLabTools 1'
  Sleep 500
  Delete "\$DESKTOP\\\${APP_NAME}.lnk"
  RMDir /r "\$SMPROGRAMS\\\${APP_NAME}"
  DeleteRegKey HKCU "Software\Classes\\${PRIMARY_PROTO}"
  DeleteRegKey HKCU "Software\\${INSTALL_FOLDER}"
  DeleteRegKey HKCU "\${UNINSTALL_KEY}"
  RMDir /r "\$INSTDIR"
SectionEnd
EOF

makensis -V2 "$NSI_FILE"
"${TOOLS_DIR}/node_modules/app-builder-bin/linux/${AB_ARCH}/app-builder" blockmap --input="$OUT_EXE" --output="${OUT_EXE}.blockmap"

python3 - << PYEOF
import hashlib, base64, os
from datetime import datetime, timezone
p = "${OUT_EXE}"
h = hashlib.sha512()
with open(p, "rb") as f:
    for c in iter(lambda: f.read(1024*1024), b""):
        h.update(c)
sha512_b64 = base64.b64encode(h.digest()).decode()
size = os.path.getsize(p)
dt = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
yml = f"""version: ${VERSION}
files:
  - url: ${OUT_NAME}
    sha512: {sha512_b64}
    size: {size}
path: ${OUT_NAME}
sha512: {sha512_b64}
releaseDate: '{dt}'
"""
open("${YML_FILE}", "w").write(yml)
print("Built:", p, "size=", size)
print(yml)
PYEOF

# 6. Upload to Cloudflare R2 if CI credentials are present
if [[ -n "${R2_ACCESS_KEY:-}" && -n "${R2_SECRET_KEY:-}" && -n "${R2_ENDPOINT:-}" ]]; then
  python3 - << PYEOF
import boto3, os
from boto3.s3.transfer import TransferConfig

s3 = boto3.client(
    "s3",
    endpoint_url=os.environ["R2_ENDPOINT"],
    aws_access_key_id=os.environ["R2_ACCESS_KEY"],
    aws_secret_access_key=os.environ["R2_SECRET_KEY"],
    region_name="auto",
)
bucket = os.environ.get("R2_BUCKET", "edutime")
cfg = TransferConfig(multipart_threshold=32*1024*1024, multipart_chunksize=32*1024*1024, max_concurrency=8)

out_exe = "${OUT_EXE}"
out_bm = "${OUT_EXE}.blockmap"
out_yml = "${YML_FILE}"

if "${TARGET_ENV}" == "demo":
    uploads = [
        (out_exe, "demo/EduTime-Demo-Setup.exe", "application/vnd.microsoft.portable-executable", True),
        (out_bm, "demo/EduTime-Demo-Setup.exe.blockmap", "application/octet-stream", False),
        (out_yml, "demo/latest.yml", "text/yaml; charset=utf-8", False),
    ]
else:
    uploads = [
        (out_exe, "EduTime-Setup.exe", "application/vnd.microsoft.portable-executable", True),
        (out_exe, "downloads/EduTime-Setup.exe", "application/vnd.microsoft.portable-executable", True),
        (out_exe, "labs/EduTime-Setup.exe", "application/vnd.microsoft.portable-executable", True),
        (out_exe, "EduTime.exe", "application/vnd.microsoft.portable-executable", True),
        (out_bm, "EduTime-Setup.exe.blockmap", "application/octet-stream", False),
        (out_bm, "EduTime.exe.blockmap", "application/octet-stream", False),
        (out_bm, "labs/EduTime-Setup.exe.blockmap", "application/octet-stream", False),
        (out_yml, "latest.yml", "text/yaml; charset=utf-8", False),
        (out_yml, "labs/latest.yml", "text/yaml; charset=utf-8", False),
    ]

for local_p, key, ctype, is_attach in uploads:
    extra = {"ContentType": ctype, "CacheControl": "no-cache, no-store, must-revalidate"}
    if is_attach:
        extra["ContentDisposition"] = f'attachment; filename="{os.path.basename(key)}"'
    s3.upload_file(local_p, bucket, key, ExtraArgs=extra, Config=cfg)
    h = s3.head_object(Bucket=bucket, Key=key)
    print(f"Uploaded R2: https://cdn.edutime.az/{key} ({h['ContentLength']} bytes)")
PYEOF
else
  echo "INFO: R2_ACCESS_KEY/R2_SECRET_KEY/R2_ENDPOINT not set in CI variables — build kept in desktop/dist/ artifacts."
fi

ls -lh "$DIST_DIR"
