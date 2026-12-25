# Ответы 429, 502 и лимиты nginx в Grafana

Графики находятся внизу дашборда **StreamService → Эфир**. API читает
`edge-events.log` рядом с файлом из `NGINX_LOG_PATH` (обычно `capacity.log`) и отдаёт
счётчики на внутреннем `/metrics`. Prometheus опрашивает API каждые 15 секунд.

- `edge_nginx_responses_total{route,status,source}` считает итоговые 429 и 502.
  Источник `limit_req` или `limit_conn` означает отказ на этом nginx.
  У `upstream` заполнен `$upstream_status`, в том числе при сбое соединения
  с upstream. Остальные ответы без обращения к upstream помечены `local`.
- `edge_nginx_limits_total{route,limiter,action}` считает отказы `rejected`
  независимо от кода, включая стандартный 503, и задержки `delayed` от
  `limit_req`, даже при итоговом 200. Режим dry run исключён. Один запрос
  может попасть на оба графика. Складывать эти значения нельзя.
- `edge_nginx_log_readable` показывает, может ли API открыть и прочитать
  файл. При нуле графики событий скрыты. Единица не гарантирует, что nginx
  продолжает писать в файл или что подключены все нужные маршруты.

Метки маршрутов ограничены значениями `site`, `static`, `api`, `qoe`, `hls`,
`cdn_origin` и `vod_origin`. На `hls-origin.liga-live.ru` путь `/vod/v1/`
относится к `vod_origin`, остальные запросы — к `cdn_origin`. Сюда входят
прямые обращения к источнику. Обычный HLS основного домена остаётся в `hls`.
В журнал событий не попадают URL, IP, заголовки и ключи приватных трансляций.
Счётчики отражают только запросы, дошедшие до выбранного nginx. Ответы CDN
из кеша и отказы на самом CDN нужно смотреть на стороне провайдера.

Для [пилота архива](../infra/deploy/TIMEWEB-ARCHIVE.md) API отдельно измеряет
время проверки версии объекта `archive_cdn_head_seconds` с меткой `source`
(`playlist` или `origin`). Гистограмма `archive_cdn_origin_block_seconds`
учитывает запросы подписанных фрагментов на источнике, включая чтение и передачу.
Метка `result` содержит HTTP-статус или `aborted`. Счётчик
`archive_cdn_origin_bytes_total` растёт только после успешной передачи фрагмента.
В него не входят оборванные передачи, HEAD и прямой трафик S3.

## Внешний edge-nginx на HostKey

После подключения CDN проверьте маршруты. Выберите один nginx для тома API,
чтобы один ответ не считался дважды. Не заменяйте рабочий конфиг снимком из Git.

1. Проверьте общий том. Путь `/var/log/capacity` во внешнем nginx и
   `/var/log/nginx` (только чтение) в поде API должны указывать на один каталог.
   На HostKey это `/var/lib/docker/volumes/streamservice_nginx_logs/_data`.
   Если системной ротации нет, скопируйте [скрипт ротации](../infra/deploy/rotate-edge-events.sh)
   в `~/ops/streamservice-k3s-prod/edge/` и запускайте его из crontab владельца
   контейнера. Он хранит одну предыдущую копию при достижении 128 МиБ и
   сохраняет открытый nginx файловый дескриптор.

   ```cron
   */5 * * * * /usr/bin/docker exec -i edge-nginx sh < "$HOME/ops/streamservice-k3s-prod/edge/rotate-edge-events.sh"
   ```
2. Сохраните копию рабочего конфига вне `conf.d`. Скопируйте
   [edge-events.inc](../k8s/overlays/prod/edge-events.inc) как
   `~/edge/nginx/conf.d/01-streamservice-events.conf`. Внешний nginx подключает
   `conf.d/*.conf` в контексте `http`. Формат должен быть объявлен один раз
   перед всеми использующими его блоками `server`, включая HTTPS-источник Timeweb.

3. В публичных `server`, где основной журнал наследовался от `http`,
   **повторите прежний access_log** с его путём, форматом и параметрами.
   nginx наследует журналы только там, где нет собственных директив.
   Для основного журнала в stdout фрагмент выглядит так.

   ```nginx
   access_log /dev/stdout main;
   access_log /var/log/capacity/edge-events.log edge_events if=$edge_event;
   ```

   Подключите эти журналы также в HTTPS-блоке `server_name hls-origin.liga-live.ru`
   с сохранением прежнего основного журнала. [Источник Timeweb](../infra/deploy/TIMEWEB-HLS.md)
   отправляет live прямо в Web на порту 32300, а фрагменты архива — в API на порту 32301.
   Встроенный nginx k8s этих запросов не видит. В [маршруте архива](../infra/deploy/nginx-archive-cdn.inc)
   оставьте только `edge_events` без подписанных адресов. Сохраните правила эфиров.

   В обеих HLS-локациях основного домена уже есть собственные журналы. Добавьте последнюю
   строку и туда, сохранив прежние две. Аналогично проверьте прочие
   `location` с собственным `access_log`.

   ```nginx
   access_log /var/log/capacity/capacity.log capacity;
   access_log /dev/stdout main;
   access_log /var/log/capacity/edge-events.log edge_events if=$edge_event;
   ```

4. Проверьте `docker exec edge-nginx nginx -t`. При успехе выполните
   `docker exec edge-nginx nginx -s reload`. При ошибке восстановите конфиг
   до перезагрузки. Перезапуск контейнера не требуется.

## Встроенный nginx в k8s

В [prod overlay](../k8s/overlays/prod/) журнал подключён в обоих публичных
`server` и в `hls.inc`. Здесь nginx и API используют PVC `capacity-log`,
а `trim-capacity-log` проверяет оба файла каждые пять минут и обнуляет
каждый по достижении 128 МиБ. Этот CronJob не обслуживает отдельный том
внешнего nginx. Проверьте фактический mount API перед выбором конфигурации.

## Проверка после выкладки

Обновите API и [мониторинг k3s](../k8s/README.md#мониторинг). Проверьте в
Prometheus, что `up{job="api"}` и `edge_nginx_log_readable` равны 1.
После двух опросов должны быть видны нулевые ряды, даже если отказов ещё
не было. Сверьте следующее реальное событие в журнале с изменением счётчика
по маршруту, статусу и источнику. Для воспроизведения на loopback используйте
`NGINX_BIN=/путь/к/nginx python3 infra/delivery/test-edge.py`.

API читает до 256 КиБ за пять секунд. При всплеске график может запаздывать.
При старте API пропускает старые записи. События во время простоя, непрочитанный
хвост при ротации и события до первой выборки Prometheus могут не попасть
на график скорости.
