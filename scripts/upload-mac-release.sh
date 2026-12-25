#!/bin/bash
# DMG, ZIP və latest-mac.yml fayllarını R2-də mac/ qovluğuna yükləyir (x86/Windows faylları ilə qarışmır).
# Köhnə Mac app-ləri yeniləməni kök qovluqdakı latest-mac.yml-də axtarır: onun nüsxəsi də yazılır, ünvanları mac/ ilə başlayır.
# Açarlar yalnız GitHub Secrets-dən gəlir: R2_ACCESS_KEY, R2_SECRET_KEY, R2_ENDPOINT (və istəyə görə R2_BUCKET).
set -euo pipefail

if [ -z "${AWS_ACCESS_KEY_ID:-}" ] || [ -z "${AWS_SECRET_ACCESS_KEY:-}" ] || [ -z "${R2_ENDPOINT:-}" ]; then
  echo "::error::R2_ACCESS_KEY, R2_SECRET_KEY və R2_ENDPOINT GitHub Secrets-də təyin olunmayıb. Build artifact kimi saxlanılıb."
  exit 1
fi
command -v aws >/dev/null 2>&1 || brew install awscli

VERSION="$(node -p "require('./package.json').version")"
BASE="EduTime-${VERSION}-mac-arm64"
BUCKET="${R2_BUCKET:-edutime}"
PREFIX=""
[ "${CHANNEL:-prod}" = "demo" ] && PREFIX="demo/"

upload() { # lokal fayl, açar, content-type
  aws s3 cp "$1" "s3://${BUCKET}/${PREFIX}$2" --endpoint-url "$R2_ENDPOINT" --content-type "$3" \
    --cache-control "no-cache, no-store, must-revalidate" --only-show-errors
  echo "Uploaded: https://cdn.edutime.az/${PREFIX}$2"
}

upload "dist/${BASE}.dmg" "mac/${BASE}.dmg" "application/octet-stream"
upload "dist/${BASE}.zip" "mac/${BASE}.zip" "application/octet-stream"
# Saytdakı "Mac üçün yüklə" düyməsi üçün: versiya dəyişsə də, link eyni qalır
upload "dist/${BASE}.dmg" "mac/EduTime-mac-arm64.dmg" "application/octet-stream"
# latest-mac.yml həmişə sonda: app yeniləməni görəndə fayllar artıq yerində olsun
upload "dist/latest-mac.yml" "mac/latest-mac.yml" "text/yaml; charset=utf-8"
sed -E "s#(url|path): (EduTime-)#\\1: mac/\\2#" dist/latest-mac.yml > dist/latest-mac-root.yml
upload "dist/latest-mac-root.yml" "latest-mac.yml" "text/yaml; charset=utf-8"
