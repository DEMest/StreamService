#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
apk=apps/liga-live/build/outputs/apk/release/liga-live-release.apk
package=ru.ligalive.android
adb="${ANDROID_HOME:?Укажите Android SDK}/platform-tools/adb"
# Никогда не заменяем установленный клиент и не удаляем данные пользователя.
mode=${1:---emulator}
qemu=$("$adb" shell getprop ro.kernel.qemu | tr -d '\r')
case "$mode" in
  --device)
    [[ -n "${ANDROID_SERIAL:-}" && "$ANDROID_SERIAL" != emulator-* && "$qemu" != 1 ]] || {
      echo "Укажите ANDROID_SERIAL физического устройства" >&2
      exit 1
    }
    bash verify-release.sh --distribution
    ;;
  --emulator) test "$qemu" = 1 ;;
  *) exit 2 ;;
esac
installed=$("$adb" shell pm list packages | tr -d '\r')
if grep -Fxq "package:$package" <<< "$installed"; then
  echo "Используйте устройство без $package" >&2
  exit 1
fi
echo "Android $("$adb" shell getprop ro.build.version.release) / API $("$adb" shell getprop ro.build.version.sdk)"
"$adb" install "$apk"
if [[ "$mode" == --emulator ]]; then
  trap '"$adb" uninstall "$package" >/dev/null' EXIT
fi
"$adb" shell am start -W -n "$package/.MainActivity"
for attempt in {1..15}; do
  ui=$("$adb" exec-out uiautomator dump /dev/tty 2>/dev/null || true)
  if [[ "$ui" == *"package=\"$package\""* && "$ui" == *'text="Вход"'* && "$ui" == *'text="Войти"'* ]]; then
    echo "Экран входа открыт"
    exit 0
  fi
  sleep 1
done
if [[ "$mode" == --emulator ]]; then "$adb" logcat -b crash -d -t 60; fi
echo 'Экран входа не появился' >&2
exit 1
