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

previous=()
release_dir=
subject='Выкатка ОСТАНОВЛЕНА'
details='Не удалось подготовить выпуск. Проверьте кластер и предыдущую версию.'
finish() {
  local result=$?
  trap - EXIT
  set +e
  if [[ -n "$release_dir" ]]; then rm -rf -- "$release_dir"; fi
  # Тот же серверный отправитель, что у Compose. Ошибка почты не меняет результат CI.
  if [[ -x "$HOME/ops/notify.py" ]]; then
    if (( result == 0 )); then
      subject="Выкачено: $(git log -1 --format='%<(60,trunc)%s' "$sha" | sed 's/ *$//')"
      details="Выкатка в k3s прошла проверки. Режим выпуска — $component."
    fi
    {
      printf '%s\n\n' "$details"
      git log -1 --format='Коммит: %H — %s%nАвтор: %an' "$sha"
      printf 'Предыдущий выпуск: %s\n' "${previous[0]:-неизвестен}"
      printf 'Проверки: https://github.com/DEMest/StreamService/commit/%s/checks\n' "$sha"
    } | timeout 30 "$HOME/ops/notify.py" "[liga-live] $subject" >/dev/null 2>&1 ||
      echo '::warning::Не удалось отправить письмо о выкатке.' >&2
  fi
  exit "$result"
}
trap finish EXIT

context=$(kubectl config current-context)
[[ $(kubectl --context "$context" get node streamservice-hostkey-prod -o name) == node/streamservice-hostkey-prod ]]
old=()
for name in api web mediamtx; do
  image=$(kubectl --context "$context" -n streamservice get "deploy/$name" \
    -o "jsonpath={.spec.template.spec.containers[?(@.name==\"$name\")].image}")
  [[ -n "$image" ]]
  old+=("$image")
done

assistant=$(kubectl --context "$context" -n streamservice get deploy/studio-assistant --ignore-not-found \
  -o 'jsonpath={.spec.template.spec.containers[?(@.name=="studio-assistant")].image}')
component=all
release_dir=$(mktemp -d "$ops/release.XXXXXX")
if [[ -f "$ledger" ]]; then
  while IFS= read -r line; do previous+=("$line"); done < "$ledger"
  [[ ( ${#previous[@]} == 4 || ${#previous[@]} == 5 ) && "${previous[0]}" =~ ^[a-f0-9]{40}$ ]]
  if ! git merge-base --is-ancestor "${previous[0]}" "$sha"; then
    if git merge-base --is-ancestor "$sha" "${previous[0]}"; then
      echo "В проде уже более свежий коммит ${previous[0]}."
      rmdir "$release_dir"
      trap - EXIT
      exit 0
    fi
    echo 'История main разошлась с последним успешным выпуском.' >&2
    exit 1
  fi

  # При расхождении с журналом нельзя решать, что можно оставить на месте.
  [[ "${previous[*]:1:3}" == "${old[*]}" && "${previous[4]:-}" == "$assistant" ]] || {
    echo 'Образы кластера расходятся с deployed-k3s.' >&2
    exit 1
  }
  base=${previous[0]}
  # С прошлого выпуска могли накопиться коммиты, исключённые фильтром paths в ci.yml.
  other=(. ':(exclude,glob)apps/web/**' ':(exclude,glob).github/workflows/**'
    ':(exclude,glob)services/telegram-github-issues-bot/**' ':(exclude).env.example'
    ':(exclude,glob)docs/**' ':(exclude,glob).claude/**' ':(exclude).github/CODEOWNERS'
    ':(exclude)LICENSE' ':(exclude)infra-diagram.html' ':(exclude,glob)infra/delivery/**'
    ':(exclude,glob)**/*.md')
  studio=(':(exclude,glob)apps/api/src/studio-assistant/**' ':(exclude)apps/api/openapi.json')
  if [[ ${#previous[@]} == 4 ]]; then
    # Только при первом подключении разрешены проверенные совместимые изменения
    # общих файлов. Сверяем обе версии каждого файла, включая миграцию и схему.
    git diff --quiet "$base" "$sha" -- apps/web/package.json infra/mediamtx docker-compose.yml || {
      echo 'Первое подключение помощника нужно выпускать отдельно от изменений медиасервисов и зависимостей.' >&2
      exit 1
    }
    git diff --raw --no-abbrev --no-renames "$base" "$sha" -- "${other[@]}" "${studio[@]}" \
      ':(exclude)k8s/overlays/prod/studio-assistant.yaml' > "$release_dir/shared"
    git show "$sha:infra/delivery/studio-bootstrap.lock" | cmp - "$release_dir/shared" || {
      echo 'Первый выпуск помощника содержит несогласованные изменения сервисов.' >&2
      exit 1
    }
    component=studio
  elif git diff --quiet "$base" "$sha" -- infra/mediamtx; then
    component=apps
    if git diff --quiet "$base" "$sha" -- apps/web/package.json docs/knowledge-base; then
      if git diff --quiet "$base" "$sha" -- "${other[@]}"; then
        component=web
      elif git diff --quiet "$base" "$sha" -- "${other[@]}" "${studio[@]}"; then
        component=studio
      fi
    fi
  fi
fi

for script in verify-release rollout-apps; do
  git show "$sha:infra/delivery/$script.sh" > "$release_dir/$script.sh"
done

if [[ -f "$ops/build.env" ]]; then
  # Только публичные параметры сборки Web. Файл принадлежит оператору HostKey.
  source "$ops/build.env"
fi

export STUDIO_ASSISTANT_UPSTREAM=http://studio-assistant:3001
export STUDIO_ASSISTANT_MANIFEST="$release_dir/studio-assistant.yaml"
git show "$sha:k8s/overlays/prod/studio-assistant.yaml" > "$STUDIO_ASSISTANT_MANIFEST"
images=("${old[@]}")
if [[ ${previous[0]:-} != "$sha" ]]; then
  details='Сборка, проверка или публикация образов не прошла. Приложения не обновлялись.'
  RELEASE_COMPONENT="$component" RELEASE_IMAGES_FILE="$release_dir/images" \
    bash "$release_dir/verify-release.sh" "$sha"
  built=()
  while IFS= read -r line; do built+=("$line"); done < "$release_dir/images"
  case "$component" in
    web) [[ ${#built[@]} == 1 ]]; images[1]=${built[0]} ;;
    studio) [[ ${#built[@]} == 2 ]]; assistant=${built[0]}; images[1]=${built[1]} ;;
    apps) [[ ${#built[@]} == 2 ]]; assistant=${built[0]}; images=("${built[@]}" "${old[2]}") ;;
    all) [[ ${#built[@]} == 3 ]]; assistant=${built[0]}; images=("${built[@]}") ;;
  esac
fi

export STUDIO_ASSISTANT_IMAGE=${assistant:?Нет проверенного образа помощника}
printf 'Выпуск %s, режим %s\n' "$sha" "$component"
rollout=("${images[@]}")
if [[ "$component" == web || "$component" == studio ]]; then
  rollout=(- "${images[1]}" -)
fi
details='Выкатка остановлена. Причину смотрите в журнале CI.'
bash "$release_dir/rollout-apps.sh" "$context" "$SITE_URL" "${rollout[@]}" || {
  result=$?
  case "$result" in
    3)
      subject='Выкатка требует вмешательства'
      details='Проверьте образы, пути MediaMTX и блокировки. Приём новых эфиров может быть закрыт.' ;;
    4)
      subject='ОТКАТ выкатки'
      details='Предыдущие образы восстановлены и проверены в кластере. Проверьте публичный сайт и API.' ;;
  esac
  exit "$result"
}
details='Приложения прошли проверки, но не удалось сохранить версию в deployed-k3s.'
printf '%s\n' "$sha" "${images[@]}" "$assistant" > "$release_dir/deployed"
mv "$release_dir/deployed" "$ledger"
printf 'Production проверен, выложен %s\n' "$sha"
