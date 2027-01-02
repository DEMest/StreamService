#!/usr/bin/env bash
# Только для временных сборок на эмуляторе. Не использовать для публикации.
set -euo pipefail
umask 077
dir=${1:?Укажите новый каталог для тестового ключа вне проекта}
mkdir -m 700 "$dir"
cd "$dir"
password=$(openssl rand -hex 32)
printf '%s\n' "$password" > password
keytool -genkeypair -noprompt -storetype PKCS12 -keystore test.p12 \
  -storepass:file password -keyalg RSA -keysize 3072 -validity 7 \
  -alias test -dname 'CN=Liga Live Release Test'
printf 'storeFile=test.p12\nkeyAlias=test\nstorePassword=%s\nkeyPassword=%s\n' \
  "$password" "$password" > signing.properties
rm -f password
