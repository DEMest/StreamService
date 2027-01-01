#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
case "${1:-}" in
  single|composite) mode=$1 ;;
  *) echo "Usage: bash mobile/android/check-player.sh single|composite" >&2; exit 2 ;;
esac

# Не сбрасываем чужой стенд. Пароль одноразового аккаунта не попадает в лог CI.
password=$(pnpm demo:start "$mode" | awk '/^viewer@example.org  / {print $2}')
trap 'pnpm demo:stop' EXIT
pnpm demo:check
(
  cd mobile/android
  export LIGA_TEST_API=http://127.0.0.1:3101/
  if [[ ${GITHUB_ACTIONS:-} == true ]]; then
    # Между прогонами эмулятор может погасить экран и заблокировать ввод.
    adb shell svc power stayon true
    adb shell input keyevent KEYCODE_WAKEUP
    adb shell wm dismiss-keyguard
  fi
  if [[ ${PLAYER_VARIANT:-debug} == releaseCheck ]]; then
    [[ "$password" =~ ^[a-f0-9]{16}$ ]]
    if [[ ${GITHUB_ACTIONS:-} == true ]]; then echo "::add-mask::$password"; fi
    export DEMO_VIEWER_PASSWORD="$password"
    ./gradlew :apps:liga-live:connectedReleaseCheckAndroidTest -PreleaseTests=true \
      -Pandroid.testInstrumentationRunnerArguments.playerMode="$mode"
    exit
  fi
  ./gradlew :apps:liga-live:testDebugUnitTest -PplayerDemo=true
  ./gradlew :apps:liga-live:connectedDebugAndroidTest -PplayerDemo=true \
    -Pandroid.testInstrumentationRunnerArguments.playerMode="$mode"
)
