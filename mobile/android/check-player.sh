#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
case "${1:-}" in
  single|composite) mode=$1 ;;
  *) echo "Usage: bash mobile/android/check-player.sh single|composite" >&2; exit 2 ;;
esac

# Не сбрасываем чужой стенд. Пароль одноразового аккаунта не попадает в лог CI.
pnpm demo:start "$mode" | sed '/viewer@example.org/d'
trap 'pnpm demo:stop' EXIT
pnpm demo:check
(
  cd mobile/android
  export LIGA_TEST_API=http://127.0.0.1:3101/
  ./gradlew :apps:liga-live:testDebugUnitTest -PplayerDemo=true
  ./gradlew :apps:liga-live:connectedDebugAndroidTest -PplayerDemo=true \
    -Pandroid.testInstrumentationRunnerArguments.playerMode="$mode"
)
