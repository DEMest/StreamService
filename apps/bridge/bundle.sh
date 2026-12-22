#!/usr/bin/env bash
# Сборка на Linux/macOS, без npm-зависимостей. Хеши официальной сборки Node:
# https://nodejs.org/dist/v22.23.2/SHASUMS256.txt
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist
out="$PWD/dist"
if command -v sha256sum >/dev/null; then
  checksum=(sha256sum)
else
  checksum=(shasum -a 256)
fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
node_version=v22.23.2
base="https://nodejs.org/dist/$node_version"
folder=Liga-Live-Bridge
mkdir "$work/$folder"
cp -R ui arena.mjs bridge.mjs local.mjs protocol.mjs simulator.mjs sync.mjs ../../LICENSE ../../docs/bridge.md "$work/$folder"
cd "$work"
download() {
  curl -fsSL --retry 3 "$base/$1" -o "$2"
  echo "$3  $2" | "${checksum[@]}" -c -
}
mac() {
  local platform="node-$node_version-darwin-$1"
  download "$platform.tar.gz" "$platform.tar.gz" "$2"
  tar xzf "$platform.tar.gz" "$platform/bin/node" "$platform/LICENSE"
  cp "$platform/bin/node" "$folder/node"
  cp "$platform/LICENSE" "$folder/NODE-LICENSE"
  tar czf "$out/liga-live-bridge-mac-$1.tar.gz" "$folder"
}
for app in bridge simulator; do
  printf '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec ./node %s.mjs --open\n' "$app" > "$folder/$app.command"
  chmod +x "$folder/$app.command"
done
mac arm64 61130f394c1630d211dd50aecc4353d379480f36d3ac913cd85dbba1aed585c6
mac x64 58e99022c2ff89395576cc7fd4d98cea24bb68081475d5f88b801ee8729fb026
mv "$folder" base
mkdir "$folder"
cp -R base/ui base/*.mjs base/LICENSE base/NODE-LICENSE base/bridge.md "$folder"
download win-x64/node.exe "$folder/node.exe" 0d0f5e39f9f3d9587bc19f73eab3c2c9c4903fd02d6dbf9c853dd81b3d95fad4
for app in bridge simulator; do
  printf '@echo off\r\ncd /d "%%~dp0"\r\n".\\node.exe" "%s.mjs" --open\r\nif errorlevel 1 pause\r\n' "$app" > "$folder/$app.cmd"
done
python3 -m zipfile -c "$out/liga-live-bridge-win-x64.zip" "$folder"
cd "$out"
"${checksum[@]}" liga-live-bridge-* > SHA256SUMS
