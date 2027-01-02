#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
signing=${1:?"Укажите абсолютный путь к файлу параметров подписи"}
[[ "$signing" = /* && -f "$signing" ]] || { echo "Не найден файл подписи" >&2; exit 1; }
./gradlew --no-configuration-cache :apps:liga-live:assembleRelease :apps:liga-live:bundleRelease \
  :apps:liga-live:lintRelease :apps:liga-live:testReleaseUnitTest -PligaSigningFile="$signing"
bash verify-release.sh
