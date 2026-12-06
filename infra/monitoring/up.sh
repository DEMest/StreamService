#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."

# Compose учитывает пути bind mounts, но для перечитывания provisioning
# и scrape-конфига контейнеры нужно обновлять и при смене содержимого.
MONITORING_CONFIG_REVISION=$(sha256sum infra/monitoring/prometheus/*.yml \
  infra/monitoring/grafana/provisioning/*/*.yml infra/monitoring/grafana/dashboards/*.json \
  | sha256sum | cut -d' ' -f1)
export MONITORING_CONFIG_REVISION

docker compose --env-file .env -p streamservice-monitoring -f infra/monitoring/compose.yml \
  up -d --wait --wait-timeout 90

# Дождаться первого сбора обоих экспортёров, включая данные именованных
# Docker-контейнеров. Сам cAdvisor может отвечать, видя лишь корневую cgroup.
query='count(up{job=~"node-exporter|cadvisor"} == 1) == 2
  and count(container_memory_working_set_bytes{job="cadvisor",name!="",image!=""}) > 0
  and count(node_network_receive_bytes_total{job="node-exporter",device!="lo"}) > 0'
deadline=$((SECONDS + 90))
until curl -fsS --max-time 3 http://127.0.0.1:3002/api/health >/dev/null \
  && curl -fsSG --max-time 3 --data-urlencode "query=$query" http://127.0.0.1:9090/api/v1/query \
    | python3 -c 'import json, sys; sys.exit(not json.load(sys.stdin)["data"]["result"])'; do
  if (( SECONDS >= deadline )); then
    echo "Мониторинг не готов. Проверьте Grafana на порту 3002 и http://127.0.0.1:9090/targets." >&2
    exit 1
  fi
  sleep 3
done
