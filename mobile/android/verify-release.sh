#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
out=apps/liga-live/build/outputs
apk="$out/apk/release/liga-live-release.apk"
bundle="$out/bundle/release/liga-live-release.aab"
tools="${ANDROID_HOME:?Укажите Android SDK}/build-tools/35.0.0"
test -s "$out/mapping/release/mapping.txt"
"$tools/zipalign" -c -P 16 4 "$apk"
signature=$("$tools/apksigner" verify --verbose --print-certs "$apk")
echo "$signature"
grep -q 'Verified using v2 scheme .*: true' <<< "$signature"
grep -q 'Verified using v3 scheme .*: true' <<< "$signature"
manifest=$("$tools/aapt" dump xmltree "$apk" AndroidManifest.xml)
grep -Eq 'android:usesCleartextTraffic.*0x0$' <<< "$manifest"
grep -Eq 'android:allowBackup.*0x0$' <<< "$manifest"
# Проверяем содержимое обоих пакетов без вывода найденных значений в CI.
python3 - "$apk" "$bundle" <<'PYTHON'
import re
import sys
import zipfile

markers = re.compile(rb'http://(?:10\.0\.2\.2|127\.0\.0\.1|localhost):(?:3000|3001|3101)\b'
                     rb'|viewer@example\.org|android-player-demo|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----')
for path in sys.argv[1:]:
    with zipfile.ZipFile(path) as package:
        for name in package.namelist():
            if name.lower().endswith(('.jks', '.p12', '.keystore', '/.env', 'signing.properties')):
                sys.exit('В релиз попал файл конфигурации или ключей')
            if markers.search(package.read(name)):
                sys.exit('В релизе найден маркер стенда или закрытого ключа')
PYTHON
badging=$("$tools/aapt" dump badging "$apk")
grep -q "^package: name='ru.ligalive.android' " <<< "$badging"
grep -q "^sdkVersion:'26'" <<< "$badging"
grep -q "^targetSdkVersion:'36'" <<< "$badging"
if grep -q '^application-debuggable' <<< "$badging"; then
  echo 'APK собран с отладкой' >&2
  exit 1
fi

jarsigner -J-Duser.language=en -verify "$bundle" | grep 'jar verified'
apk_cert=$(awk '/^Signer #1 certificate SHA-256 digest:/ {print $NF}' <<< "$signature")
bundle_cert=$(keytool -printcert -jarfile "$bundle" -rfc | openssl x509 -noout -fingerprint -sha256 |
  cut -d= -f2 | tr -d ':' | tr '[:upper:]' '[:lower:]')
test -n "$apk_cert" && test "$apk_cert" = "$bundle_cert" || {
  echo 'Подписи APK и AAB различаются' >&2
  exit 1
}
if [[ "${1:-}" == --distribution ]]; then
  grep -Eq 'android:autoVerify.*0xffffffff$' <<< "$manifest"
  python3 - "$apk_cert" <<'PYTHON'
import json
import sys
from pathlib import Path

links = json.loads(Path('../../apps/web/public/.well-known/assetlinks.json').read_text())
for link in links:
    target = link['target']
    if (target.get('namespace') == 'android_app' and target.get('package_name') == 'ru.ligalive.android'
            and 'delegate_permission/common.handle_all_urls' in link['relation']
            and sys.argv[1] in [fp.replace(':', '').lower() for fp in target['sha256_cert_fingerprints']]):
        break
else:
    sys.exit('Подпись не разрешена для распространения')
PYTHON
fi
wc -c "$apk" "$bundle"
