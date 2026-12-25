#!/usr/bin/env bash
set -euo pipefail

demo="$(cd "$(dirname "$0")" && pwd)"
cd "$demo/../../../apps/api"
mode="${1:-single}"
if [[ $# -gt 1 || ( "$mode" != single && "$mode" != composite ) ]]; then
  echo 'Запуск: mobile/ios/demo/start.sh [single|composite]' >&2
  exit 1
fi

if [[ ! -x node_modules/.bin/prisma ]]; then
  echo 'Из корня проекта выполните pnpm install --frozen-lockfile и pnpm --filter api exec prisma generate' >&2
  exit 1
fi

if [[ -z "${PG_BIN:-}" ]]; then
  version=16.16.0-beta.19
  package="@embedded-postgres/$(node -p 'process.platform + "-" + process.arch')"
  cache="$PWD/node_modules/.cache/ios-demo/$version"
  PG_BIN="$cache/node_modules/$package/native/bin"
  if [[ ! -x "$PG_BIN/postgres" ]]; then
    npm install --prefix "$cache" --no-save --no-audit --no-fund --package-lock=false "$package@$version"
  fi
fi

# Закрытый каталог сокета, без TCP и без подключения к пользовательской БД.
run="$(mktemp -d /tmp/liga-ios.XXXXXXXX)"
cleanup() {
  if [[ -f "$run/data/postmaster.pid" ]]; then
    "$PG_BIN/pg_ctl" -D "$run/data" -m fast -w stop
  fi
  rm -rf "$run"
}
trap cleanup EXIT

echo "Готовим видео для четырёх ковров ($mode)…"
DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}" \
  xcrun swift "$demo/render.swift" "$run/media" "$mode"

"$PG_BIN/initdb" -D "$run/data" -U demo --no-locale -E UTF8 --auth-local=trust --auth-host=reject >/dev/null
"$PG_BIN/pg_ctl" -D "$run/data" -l "$run/postgres.log" -o "-h '' -k $run" -w start || {
  cat "$run/postgres.log" >&2
  exit 1
}
export DATABASE_URL="postgresql://demo@localhost/postgres?host=$run"
node_modules/.bin/prisma migrate deploy >/dev/null
env -i PATH="$PATH" HOME="$HOME" NODE_PATH="$PWD/node_modules" DATABASE_URL="$DATABASE_URL" \
  LIGA_NETWORK_TEST="${LIGA_NETWORK_TEST:-0}" node -r ts-node/register "$demo/server.cjs" "$run/media" "$mode"
