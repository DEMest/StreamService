#!/bin/sh
set -eu
umask 077

# Как и в API, Telegram необязателен. Без него инциденты видны в Prometheus.
cd /etc/alertmanager
chat_id=${TELEGRAM_CHAT_ID:-}
case "${chat_id#-}" in
  ''|0*|*[!0-9]*) chat_id='' ;;
esac
if [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "$chat_id" ] && [ "${#chat_id}" -le 18 ]; then
  printf '%s' "$TELEGRAM_BOT_TOKEN" > /tmp/telegram-token
  sed "s/__TELEGRAM_CHAT_ID__/$chat_id/" alertmanager.yml > /tmp/alertmanager.yml
else
  echo "Telegram не настроен. Alertmanager запущен без отправки уведомлений." >&2
  sed '/^    telegram_configs:/,$d' alertmanager.yml > /tmp/alertmanager.yml
fi
unset TELEGRAM_BOT_TOKEN
exec /bin/alertmanager --config.file=/tmp/alertmanager.yml --storage.path=/alertmanager --cluster.listen-address=
