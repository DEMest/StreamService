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

export RELEASE_CONNECT=127.0.0.1:28443
export state="$scratch/state"
export web="${images[1]}"
media="${images[2]}"
export failure=''
cat > "$scratch/kubectl" <<'STUB'
#!/usr/bin/env bash
set -eu
shift 4
echo "$*" >> "$state"
case "$*" in
  'get deployment/api '*) echo streamservice-api:dev ;;
  'get deployment/web '*|'get deploy/web '*) echo "$web" ;;
  'get deployment/mediamtx '*) echo streamservice-mediamtx:old ;;
  'exec deploy/web '*) echo build-id ;;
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
  bash rollout-apps.sh k3d-test https://liga-live.ru streamservice-api:dev "$web" "$media"
}
# Используем неизменный API, чтобы проверить изолированное обновление MediaMTX.
export ALLOW_LOCAL_RELEASE_IMAGES=1
failure=initial
: > "$state"
if bash rollout-apps.sh k3d-test https://liga-live.ru streamservice-api:dev "$web" streamservice-mediamtx:old > "$scratch/log" 2>&1; then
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
echo 'Проверки восстановления, Ingress и отката пройдены.'
