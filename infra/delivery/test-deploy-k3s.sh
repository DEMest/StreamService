#!/usr/bin/env bash
# Проверяем реальную классификацию Git diff, аргументы rollout и запись digest без сети и кластера.
set -euo pipefail
cd "$(dirname "$0")"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export HOME=$scratch
ops="$HOME/ops/streamservice-k3s-prod"
ledger="$ops/deployed-k3s"
mkdir -p "$ops/ops-bin" "$scratch/src/infra/delivery"
cp deploy-k3s.sh "$scratch/src/infra/delivery/"
cd "$scratch/src"
git init -q
git config user.name test
git config user.email test@example.invalid
save() {
  git add .
  git commit -qm fixture
  git update-ref refs/remotes/origin/main HEAD
  git rev-parse HEAD
}
cat > "$ops/ops-bin/kubectl" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  'config current-context') echo test ;;
  *'get node streamservice-hostkey-prod '*) echo node/streamservice-hostkey-prod ;;
  *'get deploy/api '*) echo old-api ;;
  *'get deploy/web '*) echo old-web ;;
  *'get deploy/mediamtx '*) echo old-media ;;
  *'get deploy/studio-assistant '*) printf '%s' "$current_studio" ;;
  *) exit 2 ;;
esac
STUB
chmod +x "$ops/ops-bin/kubectl"
cat > infra/delivery/verify-release.sh <<'STUB'
set -eu
test "$STUDIO_ASSISTANT_UPSTREAM" = http://studio-assistant:3001
echo "$RELEASE_COMPONENT" > "$HOME/mode"
{
  if [[ "$RELEASE_COMPONENT" != web ]]; then echo built-server; fi
  echo built-web
  if [[ "$RELEASE_COMPONENT" == all ]]; then echo built-media; fi
} > "$RELEASE_IMAGES_FILE"
STUB
cat > infra/delivery/rollout-apps.sh <<'STUB'
set -eu
test "$(cat "$STUDIO_ASSISTANT_MANIFEST")" = manifest
echo "$3 $4 $5 $STUDIO_ASSISTANT_IMAGE" > "$HOME/rollout"
exit "${rollout_status:-0}"
STUB
mkdir -p apps/web apps/api/src/studio-assistant infra/mediamtx k8s/overlays/prod prisma
echo original > prisma/schema.prisma
base=$(save)
initial() { printf '%s\n' "$base" old-api old-web old-media > "$ledger"; }
export current_studio=
initial
echo additive > prisma/schema.prisma
git add prisma
git diff --cached --raw --no-abbrev --no-renames "$base" -- prisma > infra/delivery/studio-bootstrap.lock
echo chat > apps/api/src/studio-assistant/main.ts
echo manifest > k8s/overlays/prod/studio-assistant.yaml
echo new > apps/web/page
studio=$(save)
deploy() { bash infra/delivery/deploy-k3s.sh "$1"; }
deploy "$studio"
test "$(cat "$HOME/mode")" = studio
test "$(cat "$HOME/rollout")" = '- built-web - built-server'
test "$(tr '\n' ' ' < "$ledger")" = "$studio old-api built-web old-media built-server "

if deploy "$studio"; then exit 1; fi
test "$(head -1 "$ledger")" = "$studio"
initial
if rollout_status=4 deploy "$studio"; then exit 1; fi
test "$(head -1 "$ledger")" = "$base"
test "$(wc -l < "$ledger")" -eq 4
# Непроверенные изменения схемы не должны попасть в первый выпуск мимо API.
echo other >> prisma/schema.prisma
if deploy "$(save)"; then exit 1; fi
test "$(head -1 "$ledger")" = "$base"

export current_studio=old-studio
check() {
  local mode=$1 expected=$2
  printf '%s\n' "$from" old-api old-web old-media old-studio > "$ledger"
  from=$(save)
  deploy "$from"
  test "$(cat "$HOME/mode")" = "$mode"
  test "$(cat "$HOME/rollout")" = "$expected"
}
from=$(git rev-parse HEAD)
echo later >> apps/web/page
check web '- built-web - old-studio'
mkdir -p docs/knowledge-base
echo article > docs/knowledge-base/help.md
check apps 'built-server built-web old-media built-server'
echo later >> apps/api/src/studio-assistant/main.ts
check studio '- built-web - built-server'
echo change >> apps/api/src/stream.ts
check apps 'built-server built-web old-media built-server'
echo new >> prisma/schema.prisma
check apps 'built-server built-web old-media built-server'
echo dependency >> apps/web/package.json
check apps 'built-server built-web old-media built-server'
echo media >> infra/mediamtx/config
check all 'built-server built-web built-media built-server'
echo 'Режимы выкладки и сохранение фактических версий проверены.'
