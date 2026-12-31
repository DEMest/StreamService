#!/usr/bin/env bash
# Рендерим реальные манифесты. Сценарии rollout работают только с заглушками.
set -euo pipefail
cd "$(dirname "$0")"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
images=()
for name in api web mediamtx minio; do
  images+=("registry.test/$name@sha256:$(printf '%064d' 1)")
done
# --rollout-only запускает только сценарии с заглушками, без установленного kubectl.
if [[ ${1:-} != --rollout-only ]]; then
  for phase in restore activate; do
    bash render-release.sh "$phase" "${images[@]}" > "$scratch/$phase"
    grep -q 'storage: 100Gi' "$scratch/$phase"
    grep -Fq "${images[3]}" "$scratch/$phase"
  done
  test "$(grep -c '^kind:' "$scratch/restore")" = 6
  if grep -Eq '^kind: (Ingress|Job|CronJob)|type: LoadBalancer|image: registry.test/(api|web|mediamtx)@' "$scratch/restore"; then
    echo 'В фазе восстановления обнаружены потребители трафика или фоновые задачи.' >&2
    exit 1
  fi
  for image in "${images[@]}"; do grep -Fq "$image" "$scratch/activate"; done
  grep -q 'host: api.liga-live.ru' "$scratch/activate"
  grep -Fxq '  LIVE_HLS_CDN_ORIGIN: https://vff2txu865.cdn.twcstorage.ru' "$scratch/activate"
  grep -q '^  ARCHIVE_CDN_BROADCASTS: ""$' "$scratch/activate"
  if grep -q 'ARCHIVE_CDN_SIGNING_KEY' "$scratch/activate"; then
    echo 'Секреты CDN должны оставаться вне рендера релиза.' >&2
    exit 1
  fi
fi

export RELEASE_CONNECT=127.0.0.1:28443
unset STUDIO_ASSISTANT_IMAGE STUDIO_ASSISTANT_MANIFEST
export state="$scratch/state"
export fixture_web="${images[1]}"
media="${images[2]}"
export failure=''
cat > "$scratch/kubectl" <<'STUB'
#!/usr/bin/env bash
set -eu
shift 4
echo "$*" >> "$state"
case "$*" in
  'get deployment/api '*) echo streamservice-api:dev ;;
  'get deployment/web '*|'get deploy/web '*) echo "$fixture_web" ;;
  'get deployment/mediamtx '*) echo streamservice-mediamtx:old ;;
  'get service/studio-assistant --ignore-not-found '*)
    if [[ "$failure" == foreign ]]; then echo 'other:'
    elif [[ -n "$existing" || "$failure" == incomplete ]]; then echo 'streamservice-release:'; fi ;;
  'get deployment/studio-assistant --ignore-not-found '*)
    if [[ -n "$existing" ]]; then echo "streamservice-release:$existing"; fi ;;
  'get deploy/api -o json')
    echo '{"spec":{"template":{"spec":{"containers":[{"name":"api","env":[{"name":"POSTGRES_PASSWORD"},{"name":"DATABASE_URL"},{"name":"JWT_SECRET"}],"envFrom":[{"secretRef":{"name":"streamservice-secrets"}}]}]}}}}' ;;
  'create -f -')
    input=$(cat)
    if [[ "$input" == *'"kind": "Pod"'* ]]; then
      echo "$input" > "$state.pod"
    else
      echo "$input" > "$state.manifest"
      [[ "$failure" != partial ]]
    fi ;;
  'wait pod/'*) [[ "$failure" != migration ]] ;;
  'delete pod '*|'delete deployment,service -l streamservice-release-id='*) ;;
  'set image deploy/studio-assistant '*) ;;
  'set image deploy/web '*) [[ "$failure" != broken_web || "$*" != *"web=$fixture_web "* ]] ;;
  'rollout status deployment/studio-assistant '*) [[ "$failure" != unready ]] ;;
  'exec deploy/web -c web -- node -e '*'http://studio-assistant:3001/v1/org/events/assistant/chat')
    [[ "$failure" != service ]] ;;
  'exec deploy/web -c web -- cat /app/apps/web/.next/BUILD_ID') echo build-id ;;
  'exec deploy/api '*|'exec deploy/mediamtx -- sh '*|'exec deploy/mediamtx -- rm '*) ;;
  'exec sts/postgres '*)
    if [[ "$*" != *count* ]]; then echo live/club/mat
    elif [[ "$failure" == busy ]]; then echo 1
    else echo 0; fi ;;
  *'/mediamtx/auth') echo 503 ;;
  *'/config/paths/list?'*)
    path=live/club/mat
    if [[ "$failure" == initial || "$failure" == broken_rollback ]] ||
       [[ "$failure" == paths && "$(grep -c '^set image' "$state")" == 1 ]]; then path=live/club/other; fi
    printf '{"pageCount":1,"itemCount":1,"items":[{"name":"%s"}]}' "$path" ;;
  *'/v3/paths/list?'*) echo '{"pageCount":1,"items":[{"ready":false}]}' ;;
  *'/conns/list') echo '{"itemCount":0}' ;;
  'create configmap '*|'delete configmap '*|'set image deploy/mediamtx '*|'rollout status '*) ;;
  *) echo "Unexpected kubectl: $*" >&2; exit 1 ;;
esac
STUB
cat > "$scratch/curl" <<'STUB'
#!/usr/bin/env bash
set -eu
if [[ "$*" == *'/api/v1/org/events/assistant/chat' ]]; then
  if [[ "$*" == *"--connect-to ::$RELEASE_CONNECT "* ]]; then
    echo 'assistant ingress' >> "$state"
    if [[ "$failure" == route || "$failure" == broken_web ]]; then echo 404; else echo 401; fi
  else
    echo 'assistant public' >> "$state"
    if [[ "$failure" == public ]]; then echo 502; else echo 401; fi
  fi
  exit 0
fi
if [[ "$*" != *"--connect-to ::$RELEASE_CONNECT "* ]]; then
  if [[ "$failure" == outage ]] && grep -q '^set image' "$state"; then exit 22; fi
  case "$*" in
    *'/k3s-build.txt') if [[ "$failure" == public_stale ]]; then echo old; else echo build-id; fi ;;
    *'/events'|*'/_buildManifest.js') if [[ "$failure" == redirect ]]; then echo 302; else echo 200; fi ;;
    *'/v1/openapi.json') if [[ "$failure" == invalid_api ]]; then echo '{}'; else echo '{"openapi":"3.0.0"}'; fi ;;
    *) exit 1 ;;
  esac
  exit 0
fi
case "$*" in
  *'/k3s-build.txt') if [[ "$failure" == stale ]]; then echo compose; else echo build-id; fi ;;
  *'/api/metrics') if [[ "$failure" == metrics ]]; then echo 200; else echo 404; fi ;;
  *'POST '*'/internal/mediamtx/restore-paths') if [[ "$failure" == internal ]]; then echo 401; else echo 404; fi ;;
  *'/_buildManifest.js'|*'/v1/public/orgs'|*'https://liga-live.ru/') echo 200 ;;
  *) exit 1 ;;
esac
STUB
chmod +x "$scratch/kubectl" "$scratch/curl"
export PATH="$scratch:$PATH"
rollout() {
  : > "$state"
  bash rollout-apps.sh k3d-test https://liga-live.ru streamservice-api:dev "$fixture_web" "$media"
}
# Используем неизменный API, чтобы проверить изолированное обновление MediaMTX.
export ALLOW_LOCAL_RELEASE_IMAGES=1
failure=initial
: > "$state"
if bash rollout-apps.sh k3d-test https://liga-live.ru streamservice-api:dev "$fixture_web" streamservice-mediamtx:old > "$scratch/log" 2>&1; then
  exit 1
fi
grep -q 'Пути MediaMTX расходятся' "$scratch/log"
export RELEASE_VERIFY_PUBLIC=1
for failure in stale metrics internal public_stale redirect invalid_api busy paths outage broken_rollback none; do
  result=0
  rollout > "$scratch/log" 2>&1 || result=$?
  changes=$(grep -c '^set image' "$state" || true)
  if [[ "$failure" == broken_rollback ]]; then
    test "$result:$changes" = 3:2
    if grep -Eq '^delete configmap|^exec deploy/mediamtx -- rm' "$state"; then exit 1; fi
    continue
  fi
  grep -q '^delete configmap' "$state"
  if grep -q '^exec deploy/mediamtx -- sh' "$state"; then
    grep -q '^exec deploy/mediamtx -- rm -- /hls/.streamservice-publish-blocked' "$state"
  fi
  case "$failure" in
    none) test "$result:$changes" = 0:1 ;;
    paths|outage)
      test "$result:$changes" = 4:2
      grep -q '^set image deploy/mediamtx mediamtx=streamservice-mediamtx:old' "$state"
      grep -q 'Проверка предыдущих версий прошла' "$scratch/log" ;;
    *) test "$result:$changes" = 1:0 ;;
  esac
done

export STUDIO_ASSISTANT_IMAGE="${images[0]}"
export STUDIO_ASSISTANT_MANIFEST=../../k8s/overlays/prod/studio-assistant.yaml
new_web="registry.test/web@sha256:$(printf '%064d' 2)"
export existing=''
# В совместном выпуске с API эфир по-прежнему блокирует смену любых образов.
failure=busy
: > "$state"
if bash rollout-apps.sh k3d-test https://liga-live.ru "$STUDIO_ASSISTANT_IMAGE" "$new_web" streamservice-mediamtx:old > "$scratch/log" 2>&1; then
  exit 1
fi
grep -q 'Активен эфир' "$scratch/log"
grep -q '^exec deploy/mediamtx -- rm -- /hls/.streamservice-publish-blocked' "$state"
test "$(grep -c '^create -f' "$state")" = 1
if grep -q '^set image' "$state"; then exit 1; fi

assistant_rollout() {
  failure=$1
  local result=0
  : > "$state"
  bash rollout-apps.sh k3d-test https://liga-live.ru - "$new_web" - > "$scratch/log" 2>&1 || result=$?
  if [[ "$result" != "$2" ]] || grep -Eq '^exec (deploy/mediamtx|sts/postgres)|^set image deploy/(api|mediamtx)' "$state"; then
    echo "Ошибка сценария $failure, результат $result" >&2
    cat "$scratch/log" "$state" >&2
    exit 1
  fi
  if [[ "$result" != 3 ]]; then grep -q '^delete configmap' "$state"; fi
}
assistant_rollout none 0
grep -Fq "image: $STUDIO_ASSISTANT_IMAGE" "$state.manifest"
grep -Fq '/app/apps/api/dist/studio-assistant/main.js' "$state.manifest"
grep -Fq 'connection_limit=3' "$state.manifest"
if grep -Eq 'envFrom:|volumeMounts:|initContainers:|RELEASE_ID' "$state.manifest"; then exit 1; fi
python3 - "$state.pod" <<'PY'
import json, os, sys
with open(sys.argv[1]) as f:
    check = json.load(f)["spec"]["containers"][0]
assert check["image"] == os.environ["STUDIO_ASSISTANT_IMAGE"]
assert check["command"][-3:] == ["prisma", "migrate", "status"]
assert "envFrom" not in check and [v["name"] for v in check["env"]] == ["POSTGRES_PASSWORD", "DATABASE_URL"]
PY
test "$(grep -E '^wait pod/|^create -f|^rollout status|^exec deploy/web .*node|^set image|^assistant ' "$state" | cut -d' ' -f1 | paste -sd ' ' -)" = 'create wait create rollout exec set rollout assistant assistant'
for failure in foreign incomplete migration; do
  assistant_rollout "$failure" 1
  if grep -Eq '^set image|^delete deployment' "$state"; then exit 1; fi
  if [[ "$failure" == migration ]]; then grep -q '^delete pod' "$state"
  elif grep -q '^create -f' "$state"; then exit 1; fi
done
for failure in partial unready service route; do
  assistant_rollout "$failure" 4
  release_id=$(sed -n 's/^create configmap .*operation=//p' "$state")
  test "$(grep -c "streamservice-release-id: $release_id" "$state.manifest")" = 2
  grep -Fq "delete deployment,service -l streamservice-release-id=$release_id " "$state"
  if [[ "$failure" == route ]]; then
    test "$(grep -E '^set image|^delete deployment' "$state" | cut -d' ' -f1 | paste -sd ' ' -)" = 'set set delete'
    grep -Fq "set image deploy/web web=$fixture_web publish-static=$fixture_web" "$state"
  elif grep -q '^set image' "$state"; then exit 1; fi
done
assistant_rollout broken_web 3
if grep -Eq '^delete (deployment|configmap)' "$state"; then exit 1; fi

existing="registry.test/api@sha256:$(printf '%064d' 3)"
assistant_rollout public 4
test "$(grep '^set image' "$state" | cut -d' ' -f3 | paste -sd ' ' -)" = 'deploy/studio-assistant deploy/web deploy/web deploy/studio-assistant'
grep -Fq "set image deploy/studio-assistant studio-assistant=$existing" "$state"
if grep -q '^delete deployment' "$state"; then exit 1; fi
existing=$STUDIO_ASSISTANT_IMAGE
assistant_rollout none 0
if grep -Eq '^create -f|^set image deploy/studio-assistant' "$state"; then exit 1; fi
grep -q '^assistant public' "$state"
echo 'Проверки выкладки, маршрутов и отката пройдены.'
