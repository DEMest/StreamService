#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
apk=apps/liga-live/build/outputs/apk/release/liga-live-release.apk
package=ru.ligalive.android
adb="${ANDROID_HOME:?Укажите Android SDK}/platform-tools/adb"
# Никогда не заменяем установленный клиент и не удаляем данные пользователя.
test "$("$adb" shell getprop ro.kernel.qemu | tr -d '\r')" = 1
installed=$("$adb" shell pm list packages | tr -d '\r')
if grep -Fxq "package:$package" <<< "$installed"; then
  echo "Используйте эмулятор без $package" >&2
  exit 1
fi
echo "Android $("$adb" shell getprop ro.build.version.release) / API $("$adb" shell getprop ro.build.version.sdk)"
"$adb" install "$apk"
trap '"$adb" uninstall "$package" >/dev/null' EXIT
"$adb" shell am start -W -n "$package/.MainActivity"
for attempt in {1..15}; do
  ui=$("$adb" exec-out uiautomator dump /dev/tty 2>/dev/null || true)
  if [[ "$ui" == *"package=\"$package\""* && "$ui" == *'text="Вход"'* && "$ui" == *'text="Войти"'* ]]; then
    echo "Экран входа открыт"
    exit 0
  fi
  sleep 1
done
"$adb" logcat -b crash -d -t 60
echo 'Экран входа не появился' >&2
exit 1
