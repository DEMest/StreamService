#!/usr/bin/env bash
set -euo pipefail

# Строит и проверяет один Git-коммит. Реестр и кластер для этого не нужны.
sha=${1:-}
if [[ ! "$sha" =~ ^[a-f0-9]{40}$ ]] || ! git cat-file -e "$sha^{commit}"; then
  printf 'Укажите полный SHA коммита из текущего репозитория.\n' >&2
  exit 2
fi
: "${SITE_URL:?Укажите SITE_URL стенда или production}"
component=${RELEASE_COMPONENT:-all}
case "$component" in
  all) components=(api web mediamtx) ;;
  apps|studio) components=(api web) ;;
  web) components=(web) ;;
  *) printf 'RELEASE_COMPONENT должен быть all, apps, studio или web.\n' >&2; exit 2 ;;
esac
if [ -n "${RELEASE_IMAGES_FILE:-}" ]; then
  : "${REGISTRY_PREFIX:?Укажите префикс реестра для публикации образов}"
  release_file=$(realpath -m "$RELEASE_IMAGES_FILE")
fi

source_dir=$(mktemp -d)
trap 'rm -rf -- "$source_dir"' EXIT
git archive --format=tar "$sha" | tar -xf - -C "$source_dir"
cd "$source_dir"

api="streamservice-api:$sha"
web="streamservice-web:$sha"
media="streamservice-mediamtx:$sha"
revision="org.opencontainers.image.revision=$sha"

if [[ "$component" != web ]]; then
  docker build --label "$revision" -t "$api" -f apps/api/Dockerfile .
  docker run --rm --network none --entrypoint pnpm "$api" --filter api test --runInBand
fi

docker build --label "$revision" -t "$web" -f apps/web/Dockerfile \
  --build-arg "SITE_URL=$SITE_URL" \
  --build-arg "STUDIO_ASSISTANT_UPSTREAM=${STUDIO_ASSISTANT_UPSTREAM:-}" \
  --build-arg "NEXT_PUBLIC_SOCKET_URL=$SITE_URL" \
  --build-arg "NEXT_PUBLIC_DEMO_VIDEO_URL=${NEXT_PUBLIC_DEMO_VIDEO_URL:-}" \
  --build-arg "GOOGLE_SITE_VERIFICATION=${GOOGLE_SITE_VERIFICATION:-}" \
  --build-arg "YANDEX_VERIFICATION=${YANDEX_VERIFICATION:-}" .
docker run --rm --network none --entrypoint pnpm "$web" --filter web exec tsc --noEmit

if [[ "$component" = all ]]; then
  docker build --label "$revision" -t "$media" infra/mediamtx
fi
printf 'Проверенные локальные образы:\n'
for name in "${components[@]}"; do printf 'streamservice-%s:%s\n' "$name" "$sha"; done

if [ -n "${release_file:-}" ]; then
  output=$(mktemp "${release_file}.XXXXXX")
  trap 'rm -rf -- "$source_dir"; rm -f -- "$output"' EXIT
  for component in "${components[@]}"; do
    repository="${REGISTRY_PREFIX%/}/streamservice-$component"
    target="$repository:$sha"
    docker tag "streamservice-$component:$sha" "$target"
    docker push "$target"
    docker image inspect "$target" --format '{{json .RepoDigests}}' |
      python3 -c 'import json,sys; print(next(x for x in json.load(sys.stdin) if x.startswith(sys.argv[1]+"@sha256:")))' "$repository" >> "$output"
  done
  mv -f -- "$output" "$release_file"
fi
