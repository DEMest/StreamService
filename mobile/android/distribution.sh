#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
changes=$(git status --porcelain)
[[ -z "$changes" ]] || { echo "Для сборки дистрибутива нужна чистая рабочая копия" >&2; exit 1; }
commit=$(git rev-parse HEAD)
bash release.sh "${1:?Укажите абсолютный путь к signing.properties}"
bash verify-release.sh --distribution
out=apps/liga-live/build/outputs
apk="$out/apk/release/liga-live-release.apk"
badging=$("$ANDROID_HOME/build-tools/35.0.0/aapt" dump badging "$apk")
version=$(sed -n "s/^package: .*versionCode='\([0-9]*\)' versionName='\([A-Za-z0-9._-]*\)'.*/\2-\1/p" <<< "$badging")
[[ "$version" =~ ^[A-Za-z0-9._-]+-[0-9]+$ ]]
name="liga-live-$version"
mkdir -p build/distribution
dir=$(mktemp -d "build/distribution/$name.XXXXXX")
mkdir "$dir/public" "$dir/internal"
cp "$apk" "$dir/public/$name.apk"
cp "$out/bundle/release/liga-live-release.aab" "$dir/internal/$name.aab"
cp "$out/mapping/release/mapping.txt" "$dir/internal/mapping.txt"
echo "$commit" > "$dir/internal/commit.txt"
for folder in public internal; do
  (cd "$dir/$folder" && shasum -a 256 * > SHA256SUMS && shasum -a 256 -c SHA256SUMS)
done
echo "$PWD/$dir"
