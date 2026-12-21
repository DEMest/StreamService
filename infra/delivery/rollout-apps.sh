#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 5 ]; then
  printf 'Usage: %s CONTEXT SITE_URL API_IMAGE WEB_IMAGE MEDIAMTX_IMAGE (or - WEB_IMAGE -)\n' "$0" >&2
  exit 2
fi
context=$1 site=$2 api=$3 web=$4 media=$5
site=${site%/}
if [[ "$site" != https://liga-live.ru && ! ( "$context" == k3d-* && "$site" =~ ^http://(localhost|127\.0\.0\.1):[0-9]+$ ) ]]; then
  echo 'Укажите https://liga-live.ru либо loopback-адрес локального k3d.' >&2
  exit 2
fi
: "${RELEASE_CONNECT:?Укажите адрес и порт Ingress проверяемого кластера, например 127.0.0.1:28443}"
if ! [[ "$RELEASE_CONNECT" =~ ^[a-zA-Z0-9.-]+:[0-9]+$ ]]; then exit 2; fi
timeout=${ROLLOUT_TIMEOUT:-180s}
publish_block=/hls/.streamservice-publish-blocked
registry_digest='^[a-z0-9.-]+(:[0-9]+)?/[a-z0-9./_-]+@sha256:[a-f0-9]{64}$'
assistant=${STUDIO_ASSISTANT_IMAGE:-}
manifest=${STUDIO_ASSISTANT_MANIFEST:-}
if [[ -n "$assistant" || -n "$manifest" ]]; then
  if [[ ! -f "$manifest" || ! "$assistant" =~ $registry_digest ]]; then
    echo 'Для помощника нужны манифест и образ по digest.' >&2
    exit 2
  fi
fi
if [[ "$web" = - ]]; then
  printf 'Нужен образ Web.\n' >&2
  exit 2
fi
if [[ "$api" = - || "$media" = - ]]; then
  if [[ "$api" != - || "$media" != - ]]; then
    printf 'Для выпуска только Web укажите «-» для API и MediaMTX одновременно.\n' >&2
    exit 2
  fi
fi
for image in "$api" "$web" "$media"; do
  if [[ "$image" = - ]]; then continue; fi
  if [[ "$image" =~ $registry_digest ]]; then
    continue
  fi
  if [[ "${ALLOW_LOCAL_RELEASE_IMAGES:-0}" = 1 && "$context" = k3d-* && "$image" =~ ^streamservice-(api|web|mediamtx):[a-z0-9-]+$ ]]; then
    continue
  fi
  printf 'Нужен образ по digest из реестра.\n' >&2
  exit 2
done

k() { kubectl --context "$context" -n streamservice "$@"; }
wait_for() { k rollout status "deployment/$1" --timeout="$timeout"; }
deployment_image() {
  k get "deployment/$1" -o "jsonpath={.spec.template.spec.containers[?(@.name==\"$1\")].image}"
}
assistant_image() {
  local service deployment owner='jsonpath={.metadata.labels.app\.kubernetes\.io/managed-by}{":"}'
  service=$(k get service/studio-assistant --ignore-not-found -o "$owner") || return 1
  deployment=$(k get deployment/studio-assistant --ignore-not-found -o "${owner}"'{.spec.template.spec.containers[?(@.name=="studio-assistant")].image}') || return 1
  if [[ -z "$service" && -z "$deployment" ]]; then return 0; fi
  if [[ "$service" != streamservice-release: || "$deployment" != streamservice-release:?* ]]; then
    echo 'Обнаружены чужие или неполные ресурсы studio-assistant.' >&2
    return 1
  fi
  echo "${deployment#*:}"
}
assistant_path=/v1/org/events/assistant/chat
verify_assistant_service() {
  k exec deploy/web -c web -- node -e '
    fetch(process.argv[1], {redirect: "manual", signal: AbortSignal.timeout(5000)}).then(res => {
      if (res.status !== 401) throw new Error("studio-assistant HTTP " + res.status)
    })' "http://studio-assistant:3001$assistant_path"
}
media_state() {
  k exec deploy/mediamtx -- curl -fsS --max-time 5 "http://127.0.0.1:9997/v3/$1/paths/list?itemsPerPage=1000"
}
media_exec() { k exec deploy/mediamtx -- "$@"; }
verify_gate() {
  local status
  status=$(media_exec curl -sS --max-time 5 -o /dev/null -w '%{http_code}' \
    -H 'Content-Type: application/json' --data '{"action":"publish","protocol":"srt"}' \
    http://api:3001/v1/internal/mediamtx/auth)
  [[ "$status" = 503 ]]
}
db_query() {
  k exec sts/postgres -- sh -ec 'psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"' sh "$1"
}
ensure_idle() {
  media_exec curl -fsS --max-time 5 'http://127.0.0.1:9997/v3/paths/list?itemsPerPage=1000' |
    python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(int(d["pageCount"]>1 or any(x["ready"] for x in d["items"])))' || return 1
  # Подключение может быть уже авторизовано, но ещё не иметь готового пути.
  local protocol
  for protocol in srt rtmp; do
    # Старые версии MediaMTX публиковали этот список без / между протоколом и conns.
    { media_exec curl -fs --max-time 5 "http://127.0.0.1:9997/v3/$protocol/conns/list" ||
      media_exec curl -fsS --max-time 5 "http://127.0.0.1:9997/v3/${protocol}conns/list"; } |
      python3 -c 'import json,sys; sys.exit(int(json.load(sys.stdin)["itemCount"]!=0))' || return 1
  done
  [ "$(db_query 'SELECT (SELECT count(*) FROM "Broadcast" WHERE "endedAt" IS NULL) + (SELECT count(*) FROM "Recording" WHERE status='"'"'processing'"'"');')" = 0 ]
}
candidate() {
  # Проверяем конкретный Ingress с исходными Host и TLS SNI, пока публичный DNS ещё ведёт на Compose.
  curl --noproxy '*' --connect-to "::$RELEASE_CONNECT" --max-time 10 -sS "$@"
}
expect_status() {
  local status
  status=$(candidate -o /dev/null -w '%{http_code}' -X "${3:-GET}" "$2") && [[ "$status" = "$1" ]]
}
public_get() {
  curl --noproxy '*' --max-time 10 -fsS --location --max-redirs 0 "$@"
}
verify() {
  local build actual url status expected_assistant=${1:-}
  k exec deploy/api -c api -- wget -qO /dev/null http://127.0.0.1:3001/health || return 1
  build=$(k exec deploy/web -c web -- cat /app/apps/web/.next/BUILD_ID) || return 1
  [[ "$build" =~ ^[a-zA-Z0-9_-]+$ ]] || return 1
  actual=$(candidate -f "$site/k3s-build.txt") || return 1
  [[ "$actual" = "$build" ]] || { echo 'Ingress отдаёт другую сборку Web.' >&2; return 1; }
  expect_status 200 "$site/" || return 1
  expect_status 200 "$site/_next/static/$build/_buildManifest.js" || return 1
  expect_status 200 "$site/api/v1/public/orgs" || return 1
  if [[ -n "$expected_assistant" ]]; then
    expect_status 401 "$site/api$assistant_path" || { echo 'Не прошла проверка маршрута помощника.' >&2; return 1; }
  fi
  if [[ "$site" = https://liga-live.ru ]]; then
    expect_status 404 "$site/api/metrics" || return 1
    expect_status 200 https://api.liga-live.ru/v1/public/orgs || return 1
    # Без защиты nginx существующий обработчик вернул бы 401.
    expect_status 404 https://api.liga-live.ru/v1/internal/mediamtx/restore-paths POST || return 1
    expect_status 404 "$site/api/v1/internal/mediamtx/restore-paths" POST || return 1
  fi
  if [[ "${RELEASE_VERIFY_PUBLIC:-0}" == 1 ]]; then
    # Статика нескольких сборок доступна одновременно. Версию проверяем у самого Web.
    actual=$(public_get "$site/k3s-build.txt") || return 1
    [[ "$actual" = "$build" ]] || { echo 'Публичный nginx отдаёт другую сборку Web.' >&2; return 1; }
    if [[ -n "$expected_assistant" ]]; then
      status=$(curl --noproxy '*' --max-time 10 -sS -o /dev/null -w '%{http_code}' "$site/api$assistant_path") || return 1
      [[ "$status" = 401 ]] || { echo "Публичный маршрут помощника вернул HTTP $status" >&2; return 1; }
    fi
    for url in "$site/events" "$site/_next/static/$build/_buildManifest.js"; do
      status=$(public_get -o /dev/null -w '%{http_code}' "$url") || return 1
      [[ "$status" = 200 ]] || { echo "$url вернул HTTP $status" >&2; return 1; }
    done
    public_get https://api.liga-live.ru/v1/openapi.json |
      python3 -c 'import json,sys; sys.exit(0 if json.load(sys.stdin).get("openapi") else 1)' || return 1
  fi
}
verify_paths() {
  local paths
  paths=$(db_query "SELECT 'live/' || o.slug || CASE WHEN s.slug = '' THEN '' ELSE '/' || s.slug END
    FROM \"Stream\" s JOIN \"Organization\" o ON o.id = s.\"orgId\"") || return 1
  media_state config | python3 -c '
import json, sys
d = json.load(sys.stdin)
expected = sorted(sys.argv[1].splitlines())
actual = sorted(item["name"] for item in d["items"])
if d["pageCount"] > 1 or d["itemCount"] != len(actual) or actual != expected:
    sys.exit("Пути MediaMTX расходятся с БД либо ответ неполный.")
' "$paths"
}

lock=streamservice-release-lock
check="migration-check-$(python3 -c 'import secrets; print(secrets.token_hex(6))')"
api_changed=0 web_changed=0 media_changed=0 check_created=0 gate_created=0
old_assistant='' assistant_changed=0
cleanup() {
  local result=$?
  trap - EXIT
  set +e
  if (( result != 0 && (api_changed || web_changed || media_changed || assistant_changed) )); then
    printf 'Выкатка прервана. Восстанавливаем предыдущие образы изменённых сервисов.\n' >&2
    local ok=0
    if (( web_changed )); then
      k set image deploy/web "web=$old_web" "publish-static=$old_web" && wait_for web || ok=1
    fi
    # Пока новый Web ещё принимает запросы, его upstream должен оставаться доступен.
    if (( assistant_changed && ok == 0 )); then
      if [[ -n "$old_assistant" ]]; then
        k set image deploy/studio-assistant "studio-assistant=$old_assistant" &&
          wait_for studio-assistant && verify_assistant_service || ok=1
      else
        # create мог успеть создать только Service. Удаляем лишь объекты этого запуска.
        k delete deployment,service -l "streamservice-release-id=$check" --timeout="$timeout" || ok=1
      fi
    fi
    if (( media_changed )); then
      # До смены образа приём уже закрыт на общем томе. Control API
      # неисправного пода для возврата предыдущего образа не требуется.
      k set image deploy/mediamtx "mediamtx=$old_media" || ok=1
    fi
    if (( api_changed )); then k set image deploy/api "api=$old_api" && wait_for api || ok=1; fi
    if (( media_changed )); then wait_for mediamtx || ok=1; fi
    if (( api_changed || media_changed )); then verify_gate && verify_paths || ok=1; fi
    # Сбой внешнего nginx или DNS не должен держать приём закрытым после
    # подтверждённого отката. Сам выпуск всё равно остаётся неуспешным.
    if (( ok == 0 )) && RELEASE_VERIFY_PUBLIC=0 verify "$old_assistant"; then
      printf 'Проверка предыдущих версий прошла.\n'
      result=4
    else
      printf 'Восстановление требует проверки оператора.\n' >&2
      result=3
    fi
  fi
  if (( check_created )); then k delete pod "$check" --ignore-not-found --wait=false >/dev/null; fi
  if (( result != 3 && gate_created )); then
    media_exec rm -- "$publish_block" || result=3
  fi
  if (( result != 3 )); then
    k delete configmap "$lock" --ignore-not-found >/dev/null || result=3
  fi
  exit "$result"
}
k create configmap "$lock" --from-literal="operation=$check" >/dev/null
trap cleanup EXIT
trap 'exit 130' INT TERM
old_api=$(deployment_image api)
old_web=$(deployment_image web)
old_media=$(deployment_image mediamtx)
[[ -n "$old_api" && -n "$old_web" && -n "$old_media" ]]
test "$(k get deploy/web -o 'jsonpath={.spec.template.spec.initContainers[?(@.name=="publish-static")].image}')" = "$old_web"
if [[ "$api" = - ]]; then
  api=$old_api media=$old_media
elif [[ "$api" = "$old_api" && "$media" = "$old_media" ]]; then
  # В том числе при проверке первого запуска с уже установленными digest.
  verify_paths
fi
verify
if [[ -n "$assistant" ]]; then old_assistant=$(assistant_image); fi

if [[ "$api" != "$old_api" || "$assistant" != "$old_assistant" ]]; then
  migration_image=$api
  if [[ "$assistant" != "$old_assistant" ]]; then
    if [[ "$api" != "$old_api" && "$api" != "$assistant" ]]; then
      echo 'При совместном обновлении API и помощника нужен один проверенный образ.' >&2
      exit 2
    fi
    migration_image=$assistant
  fi
  k get deploy/api -o json | python3 -c '
import json,sys
src=json.load(sys.stdin)["spec"]["template"]["spec"]
env=next(x for x in src["containers"] if x["name"]=="api")
pod={"apiVersion":"v1","kind":"Pod","metadata":{"name":sys.argv[1]},
     "spec":{"restartPolicy":"Never","automountServiceAccountToken":False,
             "imagePullSecrets":src.get("imagePullSecrets",[]),
             "containers":[{"name":"prisma","image":sys.argv[2],"imagePullPolicy":"IfNotPresent",
                            "env":env.get("env",[]),"envFrom":env.get("envFrom",[]),
                            "command":["pnpm","--filter","api","exec","prisma","migrate","status"]}]}}
if sys.argv[3]:
    prisma=pod["spec"]["containers"][0]
    prisma["env"]=[v for v in prisma["env"] if v["name"] in ("POSTGRES_PASSWORD","DATABASE_URL")]
    del prisma["envFrom"]
json.dump(pod,sys.stdout)
' "$check" "$migration_image" "$assistant" | k create -f - >/dev/null
  check_created=1
  k wait "pod/$check" --for='jsonpath={.status.phase}=Succeeded' --timeout="$timeout" || {
    printf 'Не удалось подтвердить совместимость схемы. Сначала примените миграции отдельной операцией.\n' >&2
    exit 1
  }
fi

if [[ "$api" != "$old_api" || "$media" != "$old_media" ]]; then
  # Запрещаем новые publish до проверки простоя, не отключая текущие сеансы.
  media_exec sh -ec 'set -C; : > "$1"' sh "$publish_block"
  gate_created=1
  if ! verify_gate; then
    printf 'API не подтвердил блокировку новых подключений. Выкатка остановлена.\n' >&2
    exit 1
  fi
  if ! ensure_idle; then
    printf 'Активен эфир, обрабатывается запись или статус недоступен. Выкатка остановлена.\n' >&2
    exit 1
  fi
  if [[ "$media" != "$old_media" ]]; then
    media_changed=1
    k set image deploy/mediamtx "mediamtx=$media"
    wait_for mediamtx
  fi
  if [[ "$api" != "$old_api" ]]; then
    api_changed=1
    k set image deploy/api "api=$api"
    wait_for api
  fi
  verify_gate
  verify_paths
fi

if [[ -n "$assistant" ]]; then
  if [[ "$assistant" != "$old_assistant" ]]; then
    assistant_changed=1
    if [[ -z "$old_assistant" ]]; then
      sed -e "s|STUDIO_ASSISTANT_IMAGE|$assistant|g" -e "s|RELEASE_ID|$check|g" "$manifest" | k create -f -
    else
      k set image deploy/studio-assistant "studio-assistant=$assistant"
    fi
  fi
  wait_for studio-assistant
  verify_assistant_service
fi

if [[ "$web" != "$old_web" ]]; then
  web_changed=1
  k set image deploy/web "web=$web" "publish-static=$web"
  wait_for web
fi
verify "$assistant"
printf 'Выкатка завершена. API и сайт отвечают.\n'
