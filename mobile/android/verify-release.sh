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
wc -c "$apk" "$bundle"
