#!/bin/bash
set -euo pipefail

STAGE="$(mktemp -d "${RUNNER_TEMP:-/tmp}/edutime-macos-runtime.XXXXXX")"
OUT_DIR="${RUNNER_TEMP:-/tmp}"
ZIP_PATH="$OUT_DIR/runtime-macos-arm64-v1.zip"
MANIFEST_PATH="$OUT_DIR/runtime-macos-arm64.json"

echo "[1/8] Installing build dependencies via Homebrew..."
brew install qemu zstd dylibbundler

QEMU_PREFIX="$(brew --prefix qemu)"
ZSTD_PREFIX="$(brew --prefix zstd)"
echo "QEMU_PREFIX=$QEMU_PREFIX ZSTD_PREFIX=$ZSTD_PREFIX STAGE=$STAGE"

echo "[2/8] Copying binaries..."
mkdir -p "$STAGE/bin" "$STAGE/lib" "$STAGE/share/qemu"
cp -L "$QEMU_PREFIX/bin/qemu-system-x86_64" "$STAGE/bin/qemu-system-x86_64"
cp -L "$QEMU_PREFIX/bin/qemu-system-aarch64" "$STAGE/bin/qemu-system-aarch64"
cp -L "$QEMU_PREFIX/bin/qemu-img" "$STAGE/bin/qemu-img"
cp -L "$ZSTD_PREFIX/bin/zstd" "$STAGE/bin/zstd"

echo "[3/8] Copying QEMU data files..."
QEMU_DATA_DIR="$(find -L "$QEMU_PREFIX" -name 'bios-256k.bin' -print 2>/dev/null | head -n 1 | xargs -I{} dirname {})"
if [ -z "$QEMU_DATA_DIR" ] || [ ! -d "$QEMU_DATA_DIR" ]; then
  echo "ERROR: QEMU data dir (bios-256k.bin) not found under $QEMU_PREFIX"
  exit 1
fi
cp -R "$QEMU_DATA_DIR/." "$STAGE/share/qemu/"
echo "Copied QEMU data from $QEMU_DATA_DIR ($(du -sh "$STAGE/share/qemu" | awk '{print $1}'))"

echo "[4/8] Copying QEMU modules (if any)..."
MODULE_DIR="$(find -L "$QEMU_PREFIX" -type d -path '*/lib/qemu' 2>/dev/null | head -n 1 || true)"
if [ -n "$MODULE_DIR" ] && [ -d "$MODULE_DIR" ]; then
  mkdir -p "$STAGE/lib/qemu"
  cp -R "$MODULE_DIR/." "$STAGE/lib/qemu/"
  echo "Copied QEMU modules from $MODULE_DIR"
else
  echo "No QEMU modules directory found (monolithic build)."
fi

echo "[5/8] Bundling dynamic libraries..."
dylibbundler -od -b \
  -x "$STAGE/bin/qemu-system-x86_64" \
  -x "$STAGE/bin/qemu-system-aarch64" \
  -x "$STAGE/bin/qemu-img" \
  -x "$STAGE/bin/zstd" \
  -d "$STAGE/lib" \
  -p "@executable_path/../lib"

echo "[6/8] Verifying no Homebrew paths remain in load commands..."
BAD_DEPS=0
for f in "$STAGE/bin/"* "$STAGE/lib/"*.dylib; do
  [ -f "$f" ] || continue
  if otool -L "$f" | grep -E '/opt/homebrew|/usr/local/(opt|Cellar)' >/dev/null; then
    echo "BAD DEPS in $f:"
    otool -L "$f" | grep -E '/opt/homebrew|/usr/local/(opt|Cellar)'
    BAD_DEPS=1
  fi
done
if [ "$BAD_DEPS" -ne 0 ]; then
  echo "ERROR: unresolved Homebrew dependencies in bundled runtime"
  exit 1
fi

echo "[7/8] Ad-hoc signing binaries, libraries and modules..."
chmod +x "$STAGE/bin/"*
find "$STAGE" -type f \( -perm -111 -o -name '*.dylib' -o -name '*.so' \) -print0 | while IFS= read -r -d '' f; do
  codesign --force --sign - --timestamp=none "$f" >/dev/null
done
echo "Signing done."

echo "[8/8] Smoke tests and packaging..."
export DYLD_LIBRARY_PATH="$STAGE/lib"
"$STAGE/bin/qemu-system-x86_64" --version
"$STAGE/bin/qemu-system-aarch64" --version
"$STAGE/bin/qemu-img" --version
"$STAGE/bin/zstd" --version
unset DYLD_LIBRARY_PATH

TMP_IMG="$OUT_DIR/runtime-smoke.qcow2"
rm -f "$TMP_IMG"
"$STAGE/bin/qemu-img" create -f qcow2 "$TMP_IMG" 8M
"$STAGE/bin/qemu-img" info "$TMP_IMG"
rm -f "$TMP_IMG"

rm -f "$ZIP_PATH" "$MANIFEST_PATH"
(cd "$STAGE" && ditto -c -k . "$ZIP_PATH")

SIZE="$(stat -f%z "$ZIP_PATH")"
SHA="$(shasum -a 256 "$ZIP_PATH" | awk '{print $1}')"
cat > "$MANIFEST_PATH" <<JSON
{
  "version": "1.0.0",
  "arch": "arm64",
  "url": "https://cdn.edutime.az/labs/runtime-macos-arm64-v1.zip",
  "filename": "runtime-macos-arm64-v1.zip",
  "size": ${SIZE},
  "sha256": "${SHA}",
  "files": [
    "bin/qemu-system-x86_64",
    "bin/qemu-system-aarch64",
    "bin/qemu-img",
    "bin/zstd"
  ],
  "builtAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
JSON

echo "ZIP_PATH=$ZIP_PATH SIZE=$SIZE SHA=$SHA"
cat "$MANIFEST_PATH"

if [ "${UPLOAD_RUNTIME:-0}" != "1" ]; then
  echo "[upload] Skipped (UPLOAD_RUNTIME != 1). Runtime saved as workflow artifact."
  exit 0
fi
if [ -z "${AWS_ACCESS_KEY_ID:-}" ] || [ -z "${AWS_SECRET_ACCESS_KEY:-}" ] || [ -z "${R2_ENDPOINT:-}" ]; then
  echo "::error::R2_ACCESS_KEY, R2_SECRET_KEY və R2_ENDPOINT GitHub Secrets-də təyin olunmayıb."
  exit 1
fi
command -v aws >/dev/null 2>&1 || brew install awscli

BUCKET="${R2_BUCKET:-edutime}"
echo "[upload] Uploading runtime zip to R2..."
aws s3 cp "$ZIP_PATH" "s3://${BUCKET}/labs/runtime-macos-arm64-v1.zip" --endpoint-url "$R2_ENDPOINT" \
  --content-type "application/octet-stream" --only-show-errors
echo "[upload] Uploading manifest to R2..."
aws s3 cp "$MANIFEST_PATH" "s3://${BUCKET}/labs/runtime-macos-arm64.json" --endpoint-url "$R2_ENDPOINT" \
  --content-type "application/json" --cache-control "no-cache, no-store, must-revalidate" --only-show-errors
echo "[upload] Runtime upload complete."
