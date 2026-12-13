#!/usr/bin/env bash
# Вызывается из hostkey-ci-entrypoint.sh под общей серверной блокировкой.
set -euo pipefail
umask 077

sha=$1
ops="$HOME/ops/streamservice-k3s-prod"
ledger="$ops/deployed-k3s"
[[ "$sha" =~ ^[a-f0-9]{40}$ ]]
git merge-base --is-ancestor "$sha" origin/main
export PATH="$ops/ops-bin:$PATH"
export SITE_URL=https://liga-live.ru
export REGISTRY_PREFIX=127.0.0.1:25000/prod
export RELEASE_CONNECT=172.18.0.1:32443 RELEASE_VERIFY_PUBLIC=1

context=$(kubectl config current-context)
[[ $(kubectl --context "$context" get node streamservice-hostkey-prod -o name) == node/streamservice-hostkey-prod ]]
old=()
previous=()
for name in api web mediamtx; do
  image=$(kubectl --context "$context" -n streamservice get "deploy/$name" \
    -o "jsonpath={.spec.template.spec.containers[?(@.name==\"$name\")].image}")
  [[ -n "$image" ]]
  old+=("$image")
done

component=all
if [[ -f "$ledger" ]]; then
  mapfile -t previous < "$ledger"
  [[ ${#previous[@]} == 4 && "${previous[0]}" =~ ^[a-f0-9]{40}$ ]]
  if ! git merge-base --is-ancestor "${previous[0]}" "$sha"; then
    if git merge-base --is-ancestor "$sha" "${previous[0]}"; then
      echo "В проде уже более свежий коммит ${previous[0]}."
      exit 0
    fi
    echo 'История main разошлась с последним успешным выпуском.' >&2
    exit 1
  fi

  if [[ "${previous[*]:1}" == "${old[*]}" ]]; then
    if git diff --quiet "${previous[0]}" "$sha" -- infra/mediamtx; then
      component=apps
      # Остальные пути могут влиять на API или его сборку через общий репозиторий.
      if git diff --quiet "${previous[0]}" "$sha" -- . \
        ':(exclude,glob)apps/web/**' ':(exclude,glob).github/workflows/**' \
        ':(exclude,glob)infra/delivery/**' ':(exclude,glob)**/*.md'; then
        if git diff --quiet "${previous[0]}" "$sha" -- apps/web/package.json; then
          component=web
        fi
      fi
    fi
  fi
fi

release_dir=$(mktemp -d "$ops/release.XXXXXX")
trap 'rm -rf -- "$release_dir"' EXIT
for script in verify-release rollout-apps; do
  git show "$sha:infra/delivery/$script.sh" > "$release_dir/$script.sh"
done

if [[ -f "$ops/build.env" ]]; then
  # Только публичные параметры сборки Web. Файл принадлежит оператору HostKey.
  source "$ops/build.env"
fi

images=("${old[@]}")
if [[ ${previous[0]:-} != "$sha" || "${previous[*]:1}" != "${old[*]}" ]]; then
  RELEASE_COMPONENT="$component" RELEASE_IMAGES_FILE="$release_dir/images" \
    bash "$release_dir/verify-release.sh" "$sha"
  mapfile -t built < "$release_dir/images"
  case "$component" in
    web) [[ ${#built[@]} == 1 ]]; images[1]=${built[0]} ;;
    apps) [[ ${#built[@]} == 2 ]]; images=("${built[@]}" "${old[2]}") ;;
    all) [[ ${#built[@]} == 3 ]]; images=("${built[@]}") ;;
  esac
fi

printf 'Выпуск %s, режим %s\n' "$sha" "$component"
if [[ "${images[0]}" == "${old[0]}" && "${images[2]}" == "${old[2]}" && "${images[1]}" != "${old[1]}" ]]; then
  bash "$release_dir/rollout-apps.sh" "$context" "$SITE_URL" - "${images[1]}" -
else
  bash "$release_dir/rollout-apps.sh" "$context" "$SITE_URL" "${images[@]}"
fi
printf '%s\n' "$sha" "${images[@]}" > "$release_dir/deployed"
mv "$release_dir/deployed" "$ledger"
printf 'Production проверен, выложен %s\n' "$sha"
