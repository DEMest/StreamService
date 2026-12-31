#!/usr/bin/env bash
# Устанавливается на HostKey как forced command SSH-ключа production CI.
set -euo pipefail

if [[ ! "${SSH_ORIGINAL_COMMAND:-}" =~ ^deploy-k3s\ ([a-f0-9]{40})$ ]]; then
  echo 'Допустимая команда CI: deploy-k3s с полным Git SHA.' >&2
  exit 2
fi
sha=${BASH_REMATCH[1]}
cd "$HOME/StreamService"
exec 9>"$(git rev-parse --git-path streamservice-deploy.lock)"
flock -w 120 9
[[ $(cat "$HOME/ops/streamservice-runtime") == kubernetes ]]
git fetch --quiet origin main
git merge-base --is-ancestor "$sha" origin/main
git show "$sha:infra/delivery/deploy-k3s.sh" | bash -s -- "$sha"
