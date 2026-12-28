# Kubernetes (k3s)

Манифесты для запуска StreamService в Kubernetes вместо `docker-compose.yml`.
На HostKey production работает в одноузловом k3s со встроенным Traefik.
Автодеплой обновляет образы приложений. Изменения ресурсов кластера
применяются отдельно.

## Что внутри

```
k8s/
  base/             общие манифесты: postgres, minio, mediamtx, api, web, тома, Ingress
  overlays/
    local/          локальный стенд в k3d: http://localhost:8080, игрушечные секреты
    prod/           ЧЕРНОВИК боевого оверлея: домены, TLS, Traefik middleware
  monitoring/       Prometheus, экспортёры, Grafana и Alertmanager
  photon/           отдельный поиск адресов Студии на HostKey
  cluster/          ставится один раз на кластер: настройка Traefik и ClusterIssuer
```

Для поиска площадок в Студии отдельно подготовьте [Photon и индекс России](../infra/photon/README.md#k3s-на-hostkey).
В локальной конфигурации доступен ручной ввод координат.

Имена сервисов (`postgres`, `minio`, `mediamtx`, `api`, `web`) намеренно те же,
что в compose: на них завязаны `mediamtx.yml` (`http://api:3001`), `on-ready.sh`
и build-arg `API_UPSTREAM` образа web. Не переименовывать.

`base/mediamtx.yml` повторяет `infra/mediamtx/mediamtx.yml` и дополнительно
включает внутренние метрики. При изменении приёма и вебхуков сверяй оба файла.

## Локальный прогон

Нужны Docker Desktop, `kubectl` и `k3d` (например, `scoop install k3d kubectl`
или `choco install k3d kubernetes-cli`). Команды — из корня репозитория.

```bash
# 1. Кластер. Порт 8080 вместо 80, чтобы не конфликтовать с чем-то на машине.
k3d cluster create stream \
  -p "8080:80@loadbalancer" \
  -p "1935:1935@loadbalancer" \
  -p "8890:8890/udp@loadbalancer"

# 2. Образы. NEXT_PUBLIC_* зашиваются в web на сборке, поэтому адрес — сейчас.
docker build -f apps/api/Dockerfile -t streamservice-api:dev .
docker build -f apps/web/Dockerfile \
  --build-arg NEXT_PUBLIC_SOCKET_URL=http://localhost:8080 \
  -t streamservice-web:dev .
docker build -t streamservice-mediamtx:dev ./infra/mediamtx

# 3. Загрузить образы в кластер (из реестра они не тянутся).
k3d image import streamservice-api:dev streamservice-web:dev streamservice-mediamtx:dev -c stream

# 3a. Подготовить используемый в Compose образ MinIO, содержащий /usr/bin/mc.
# На машине с копией образа:
docker tag minio/minio:latest streamservice-minio:dev
k3d image import streamservice-minio:dev -c stream

# 4. Применить.
kubectl apply -k k8s/overlays/local

# 5. Дождаться готовности (api стартует дольше всех: миграции и seed).
kubectl -n streamservice get pods -w
```

Проверка:

- `http://localhost:8080` открывает сайт, `http://localhost:8080/login` — вход
  (`admin` / `adminpass`, это игрушечный пароль локального оверлея).
- `kubectl -n streamservice exec deploy/api -- wget -qO- localhost:3001/health`
  отвечает `{"status":"ok"}`.
- Чат: на странице эфира сообщение уходит и приходит (проверка `/socket.io`).
- Приём потока: в кабинете организации возьми адрес и ключ эфира и отправь
  тестовый поток на `rtmp://localhost:1935/...` (или SRT на `localhost:8890`).
- Архив (presigned-ссылки открывает браузер): держи открытым
  `kubectl -n streamservice port-forward svc/minio 9000:9000`, локальный оверлей
  уже указывает `S3_PUBLIC_ENDPOINT` на `http://localhost:9000`.

Логи: `kubectl -n streamservice logs deploy/api`, `deploy/mediamtx`, `deploy/web`.
Убрать всё: `k3d cluster delete stream`.

На отдельном стенде k3s v1.35.2 проверены запуск текущего приложения,
`/health`, доступ через Traefik, входящие SRT и RTMP и сохранение записи в MinIO.
Плейлист готового архива открылся через API. На двух репликах Web с маршрутом
через Kubernetes Service и отключённым повторным использованием соединений
получили 442 ответа `200` во время двух перезапусков и откатов. Проверка
использовала один образ. При последующем обновлении и откате между двумя версиями
получили 277 ответов `200` от HTML и 4 914 ответов `200` от статических файлов.
Проверка запрашивала файлы обеих версий в течение переключения.

При смене версии Web каждый новый под сначала публикует `.next/static` из
своего образа в общий том. Отдельный nginx отдаёт `/_next/static` с этого тома,
в том числе ресурсы предыдущей версии. При смене образа обновляй одновременно
`web` и `publish-static` либо применяй отрендеренный манифест, который
заменяет оба образа. Том рассчитан на одноузловой k3s. Следи за его размером
и сохраняй файлы текущего релиза и версии для отката.

Web масштабируется от 2 до 4 реплик при средней загрузке основного
контейнера выше 70% от CPU request. Для этого нужен Metrics Server,
который входит в k3s. Проверка — `kubectl -n streamservice get hpa web`.
API остаётся одним экземпляром из-за фоновых задач и состояния в памяти.
Распределение эфиров и FFmpeg между узлами пока не реализовано.

### Если что-то не стартует

- `ErrImagePull` / `ImagePullBackOff` на образах из реестров: DNS внутри k3d-ноды
  (часто при включённом VPN). Выключить VPN, прописать DNS в Docker Desktop
  (`"dns": ["8.8.8.8", "1.1.1.1"]` в Docker Engine), перезапустить кластер.
- `docker build` падает на `apk add` или `corepack`: та же причина, помогает
  `docker build --network=host ...`.
- `k3d image import` пишет `content digest ... not found` (Docker Desktop с
  containerd-хранилищем): загрузить образ напрямую в ноду:
  `docker save --platform linux/amd64 <образ> -o x.tar`, затем
  `docker cp x.tar k3d-stream-server-0:/tmp/x.tar` и
  `docker exec k3d-stream-server-0 ctr -n k8s.io images import /tmp/x.tar`.
- Образы с тегом `latest` Kubernetes по умолчанию тянет всегда, а не берёт
  импортированный: в манифестах MinIO для этого стоит `imagePullPolicy: IfNotPresent`.
- Job `minio-init` неизменяем: перед повторным `apply` его нужно удалить
  (`kubectl -n streamservice delete job minio-init`).

## Секреты

В репозитории нет ни одного боевого секрета. Локальный оверлей генерирует
игрушечные значения. Для прода шаблон ключей лежит в
`overlays/prod/secret.example.yaml`: скопируй вне репозитория, заполни из
боевого `.env`, примени вручную. Способ хранения секретов на постоянку
(SealedSecrets, SOPS, внешнее хранилище) не выбран.

## Мониторинг

После запуска приложения установи мониторинг в том же контексте. В файле
`$grafana_password_file` должен быть пароль администратора без перевода строки.
Храни его вне репозитория. Секрет нужен при создании базы Grafana.

```bash
kubectl -n streamservice create secret generic grafana-admin \
  --from-file=password="$grafana_password_file" --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -k k8s/monitoring
kubectl -n streamservice rollout status deployment/streamservice-prometheus
kubectl -n streamservice rollout status deployment/grafana
# В отдельных терминалах
kubectl -n streamservice port-forward svc/prometheus 9090:9090
kubectl -n streamservice port-forward svc/grafana 3002:3000
```

В Grafana на localhost:3002 открой папку StreamService. Источник Prometheus
и дашборды Node.js, эфира, зрителей и «Kubernetes — поды и узел» подключаются автоматически.
В Prometheus на localhost:9090 проверь Targets и реальные ряды после двух опросов.
Для графиков ответов 429, 502 и срабатываний лимитов в «Эфире» проверь
[подключение журнала публичного nginx](../docs/edge-metrics.md).

- Kubelet отдаёт cAdvisor по HTTPS с проверкой CA и токена. Prometheus обнаруживает
  узлы и сохраняет CPU, рабочую память и сеть подов из namespace `streamservice`.
  Нужны маршрутизация до kubelet, доверенный сертификат на адрес узла и доступ
  `get nodes/metrics`. Если `up{job="cadvisor"}` равен 0, проверь TLS и RBAC.
  Проверь `count by (pod) (container_memory_working_set_bytes{container!=""})`.
- kube-state-metrics читает только поды приложения. Проверь
  `kube_pod_status_ready{condition="true"}` и `kube_pod_container_status_restarts_total`.
  Новые реплики попадают в графики автоматически. Метрики самого приложения
  требуют отдельной цели. Сейчас это API и MediaMTX с одной репликой каждый.
- Node Exporter читает корневую ФС узла только для чтения. Сеть показывается
  по подам. `probe_success` проверяет Web, API и MinIO изнутри кластера.
  Доступность CDN и всего узла проверяй извне.
- В Alerts проверь правила потери метрик, диска, OOM, отставания FFmpeg и
  подвисаний плеера. `QoeStallShareHigh` открывается после двух минутных
  замеров выше 5% и закрывается после трёх подряд без превышения. Пока
  работает старый детектор API, возможны два уведомления.
  Повторные OOM видны при наличии `container_oom_events_total`. Отдельное
  правило реагирует на последнее завершение OOMKilled за 15 минут.
  Срок хранения Prometheus ограничен 14 днями и размером блоков 1 GB.

Внешних Ingress у мониторинга нет. По умолчанию Alertmanager запускается без
отправки. Для Telegram создай Secret `streamservice-alertmanager` с ключами
`TELEGRAM_BOT_TOKEN` и `TELEGRAM_CHAT_ID` из защищённого хранилища. Для webhook
вместо них задай ключ `alertmanager.yml` с полной конфигурацией по примеру
`monitoring/alerts/alertmanager.example.yml`. После смены Secret перезапусти
только `deployment/streamservice-alertmanager`. Настройки и история Compose
автоматически не переносятся.

На ранее поднятом стенде обнови манифесты с текущими digest в окно без
эфиров. Для метрик MediaMTX нужен обновлённый конфиг и явный перезапуск
его пода, а для проверки Ingress нужен новый шаблон Deployment Web.
Одна замена образов не применяет настройки этих Deployment.

## Автодеплой на HostKey

После зелёных проверок API и Web в `main` GitHub Actions передаёт точный SHA
через SSH-ключ окружения `production`. Ключ выполняет только
`deploy-k3s <SHA>`. На HostKey оператор устанавливает
`infra/delivery/hostkey-ci-entrypoint.sh` как forced command, например
`restrict,command="/home/rootuser/ops/streamservice-k3s-prod/ci-entrypoint"`.
Production-окружение GitHub ограничивается веткой `main`.

Точка входа работает под серверной блокировкой, проверяет SHA в истории
`origin/main` и запускает `deploy-k3s.sh` из этого коммита. Скрипт использует
маркер `~/ops/streamservice-runtime` со значением `kubernetes`, клиент
`~/ops/streamservice-k3s-prod/ops-bin/kubectl` с kubeconfig production и
локальный реестр `127.0.0.1:25000/prod`. Публичные параметры сборки Web
можно экспортировать в серверном `build.env` рядом с клиентом.

В `deployed-k3s` сохраняются SHA последнего успешного выпуска и четыре
фактически выложенных digest в порядке API, Web, MediaMTX, studio-assistant.
Если журнал расходится с кластером, выкладка остановится до сверки версий.
Выкладка сверяет BUILD_ID через Ingress и публичный nginx, проверяет
страницу событий, статику и документ OpenAPI мобильного API.
Изменение только Web сохраняет процессы API и MediaMTX. При активном эфире
или обработке записи обновление API и MediaMTX останавливается с ошибкой.
После завершения эфира повторно запусти CI для `main`.

### Тестовый магазин Студии

Перед выпуском проверьте резервную копию, простой и историю миграций. Примените
недостающие миграции отдельной операцией до штатного выпуска API.
`20261228064000_studio_test_plans` добавляет тариф и счётчик ответов. У прежних
тестов без тарифа сохраняется срок табло, бессрочный доступ к ИИ не выдаётся.
`20261228073700_studio_test_renewal` добавляет в `StudioTestPayment` два необязательных
поля для продлений, `accessId` и `answerLimit`. Для уже оплаченных пакетов данные
берутся из текущего заказа и его тарифа. Переносить записи вручную не требуется.

`20261228082100_executor_assistant` добавляет в `ExecutorEvent` разрешение
`canUseAssistant` со значением `false` и создаёт пустую таблицу `StudioExecutorChat`.
Примените миграцию до обновления API и `studio-assistant`. Проверьте, что у прежних
назначений право выключено. Выпуск не требует выдачи дополнительных секретов.

В `streamservice-secrets` для основного API укажите ID одной организации
`YOOKASSA_TEST_ORG_ID`, номер тестового магазина `YOOKASSA_TEST_SHOP_ID`
и его ключ `YOOKASSA_TEST_SECRET_KEY` с префиксом `test_`. Проверьте
`SITE_URL=https://liga-live.ru` в `streamservice-config`. Действующему
`studio-assistant` отдельно добавьте ссылки на оба ID и `SITE_URL` из
[манифеста](overlays/prod/studio-assistant.yaml). Секретный ключ чату не нужен.
Для отключения тестового доступа уберите ID организации и обновите оба процесса.

### Вход по коду из письма

До выпуска с `20261228040000_email_login` проверьте восстановление свежей
копии, простой и точный список миграций. Примените только проверенную миграцию
до `prisma migrate status` в `rollout-apps.sh`. Для новой версии API нужен
отдельный `AUTH_EMAIL_SECRET` в `streamservice-secrets`. Обновление схемы
само по себе сохраняет текущие способы входа. Защиту подключают по группам.
[Порядок выпуска, сверки и остановки](../docs/email-login-rollout.md).

### Доступы исполнителей

Перед первым выпуском с `20261219190000_studio_access` примените миграцию
отдельно после [проверки резервной копии и простоя](../docs/world-catalog.md#выпуск-и-восстановление).
До миграции запишите число назначений и ссылок в `Event`, после неё сравните
с числом связей в `ExecutorEvent`. Миграция
сохраняет право назначать секретарей и объединяет турниры одного аккаунта
внутри организации. В `ExecutorStream` после переноса нет записей. Доступ
к ключам выдаёт организатор. После переноса старые поля назначений пусты.
Ограничение БД запрещает старому API создать вторую действующую копию ссылки.
До обновления API и при откате на предыдущую версию делегирование недоступно.
Назначения остаются в новых таблицах до возврата на совместимую версию.

### Каталог турниров и спортсменов

Первый выпуск с `20261218170000_world_catalog` требует отдельного применения
миграции перед проверкой `prisma migrate status` в `rollout-apps.sh`. После CI
проверьте основную БД, восстановление свежей резервной копии на отдельном
экземпляре и точный список изменений. Миграция добавляет необязательные поля
и три таблицы. Старый API может продолжать работу с обновлённой схемой.
[Порядок выпуска, проверки и откат](../docs/world-catalog.md#выпуск-и-восстановление).

Без `CATALOG_UWW_ENABLED=true` и `CATALOG_HISTORICAL_ENABLED=true` работают
публичные данные Liga Live. Флаги независимы. В base оба выключены.
Замена образа сама по себе не обновляет ConfigMap. Для разрешённого источника
меняйте настройки API при плановом развёртывании, не затрагивая MediaMTX.

### Чаты Студии

При первом переходе с четырёхстрочного журнала на пятистрочный скрипт
сверяет изменения общих файлов с [проверенным списком Git](../infra/delivery/studio-bootstrap.lock).
Список фиксирует обе версии каждого общего файла, включая схему и миграцию
`20261216020000_studio_assistant_chat`. Её применяют отдельно после резервной
копии. Для сохранённых чатов перед обычным выпуском API применяют
`20261216040000_studio_assistant_sessions` после проверки резервной копии.
Миграция добавляет таблицу. Прежняя переписка читается из старой таблицы,
права организаций сохраняются. Каждая следующая смена схемы снова требует
обычного выпуска API.

В режиме `studio` новый серверный образ запускается только в
[`studio-assistant`](overlays/prod/studio-assistant.yaml). У этого процесса
своя точка входа, проверки готовности и доступ к БД. Он не запускает seed,
планировщик и обработку видео. Скрипт проверяет миграции, создаёт внутренний
Service и Deployment, дожидается готовности и проверяет отказ гостю. Затем
обновляет Web по одной реплике. При ошибке сначала возвращает предыдущий Web.
Образы API и MediaMTX сохраняются, приём новых подключений остаётся открытым.

Последующие изменения в `apps/api/src/studio-assistant/` вместе с Web
и генерируемым контрактом можно выпускать тем же способом. Для обновления
только Web сохраняется текущий образ помощника. При обычном выпуске API
оба серверных процесса получают новый образ после проверки простоя. Изменения
самого манифеста после создания ресурсов применяют отдельно.

О результате выкатки сообщает прежний серверный `~/ops/notify.py`.
Настройки почты остаются в `~/ops/notify.env`. Сбой почты не меняет результат CI.
При откате скрипт проверяет возвращённые версии внутри кластера. Если эти
проверки прошли, приём открывается даже при сбое публичного nginx. CI остаётся
красным и приходит письмо об откате. Если восстановление или снятие блокировок
не подтверждено, в письме будет указано, что требуется вмешательство.

## Сборка и выпуск из любого CI

`infra/delivery/verify-release.sh` принимает полный SHA и строит образы из
этого коммита. Автодеплой запускает сборку на HostKey. Для отдельной
проверки подойдёт любой Linux-узел с Docker без доступа к Kubernetes и production SSH.

```bash
SITE_URL=http://localhost:8080 bash infra/delivery/verify-release.sh "$sha"
```

Для production собрать Web с его публичным адресом и при необходимости
параметрами верификации сайта из Dockerfile. В режиме CI скрипт после
успешных проверок сам публикует образы в доступный кластеру реестр и записывает
их digest в порядке API, Web, MediaMTX. Учётные данные реестра задаются
исполнителю заранее:

```bash
SITE_URL=https://liga-live.ru REGISTRY_PREFIX="$registry_project" \
  RELEASE_IMAGES_FILE="$PWD/images.txt" bash infra/delivery/verify-release.sh "$sha"
mapfile -t images < images.txt
```

Для первого развёртывания отрендерить манифест с отдельно проверенным образом
MinIO. Перенос данных описан в [порядке переключения](CUTOVER.md).

```bash
bash infra/delivery/render-release.sh restore "${images[@]}" "$minio_image" > restore.yaml
bash infra/delivery/render-release.sh activate "${images[@]}" "$minio_image" > activate.yaml
```

Применяй `restore.yaml` только в пустом окружении. После проверки перенесённых
данных разрешается применить `activate.yaml`. Для следующих релизов укажи
прямой адрес Ingress проверяемого кластера. Пример для локального туннеля
к HTTPS-порту Traefik с действующим сертификатом на оба домена. Для
локального HTTP-оверлея подойдут `http://localhost:8080` и `127.0.0.1:8080`.

```bash
export RELEASE_CONNECT=127.0.0.1:28443
bash infra/delivery/rollout-apps.sh "$context" "$site_url" "${images[@]}"
```

Если в кластере уже работает отдельный чат, перед сборкой Web укажи
`export STUDIO_ASSISTANT_UPSTREAM=http://studio-assistant:3001`.
Автодеплой на HostKey делает это сам. На этот адрес идут
`/api/v1/org/events/assistant/chat` и вложенные маршруты `/chat/sessions`
для списка и отдельных чатов.

Для коммита, меняющего только Web и совместимого с уже установленным API,
собери один образ. В вызове выкладки два аргумента `-` сохраняют текущие
образы API и MediaMTX. Этот выпуск работает и во время эфира.

```bash
SITE_URL=https://liga-live.ru REGISTRY_PREFIX="$registry_project" \
  RELEASE_COMPONENT=web RELEASE_IMAGES_FILE="$PWD/web-image.txt" \
  bash infra/delivery/verify-release.sh "$sha"
bash infra/delivery/rollout-apps.sh "$context" "$site_url" - "$(cat web-image.txt)" -
```

Для обновления API или MediaMTX исполнитель проверяет совместимость схемы,
закрывает новые публикации через файл `/hls/.streamservice-publish-blocked`
на общем томе, затем проверяет соединения, эфиры и обработку записей.
MediaMTX обновляется первым и становится готов после восстановления путей API.
В случае ошибки при закрытом приёме восстанавливаются предыдущие
образы и повторяется проверка. Изменение схемы, сетевых настроек и томов
выполняется отдельной операцией с сохранением данных.

Один выпуск на кластер защищён блокировкой
`ConfigMap/streamservice-release-lock`. Если восстановление требует оператора
или процесс завершился аварийно, проверь образы, API и пути MediaMTX. После
восстановления перед повторной попыткой убери файл блокировки публикаций
и ConfigMap. До этого новые публикации остаются закрыты.

После выкатки на стенде запусти `infra/delivery/smoke-media.py` с базовым
URL выделенного публичного тестового Stream. Нужны FFmpeg и автоматическая
запись в настройках этого Stream. Исполнитель передаёт полные адреса приёма
через секреты `SMOKE_SRT_URL` и `SMOKE_RTMP_URL`. Проверка по очереди
отправляет синтетический SRT и RTMP, читает сегменты всех объявленных качеств
HLS и проверяет статус и плейлист новой записи.

## Проверки без рабочего кластера

```bash
bash infra/delivery/test-release.sh
bash infra/delivery/test-deploy-k3s.sh
python3 infra/delivery/test-edge.py
promtool check config --syntax-only k8s/monitoring/prometheus.yml
promtool test rules k8s/monitoring/tests.yml infra/monitoring/tests/streams.yml infra/monitoring/tests/qoe.yml
kubectl kustomize k8s/monitoring > /dev/null
```

Для тестов нужны kubectl с Kustomize, Python 3.9+, Node.js 20+ и nginx с поддержкой кеша
(путь к бинарнику можно задать через `NGINX_BIN`). В тесте выпуска реальный
рендеринг, а запросы к кластеру и HTTP при обновлении образов имитируются.

## До переключения production

На HostKey перед NodePort стоит внешний nginx. Для GeoIP используйте
[отдельный Secret и каталог MMDB](../docs/rfcs/003-public-ids-rollout.md#подключение-на-hostkey).
Применение патча Deployment перезапустит API. Смена образа не подключает том.
При смене маршрута сначала проверьте, где перезаписывается адрес клиента.

В манифестах prod Traefik завершает TLS и передаёт основной сайт и api.liga-live.ru в nginx
на порту 8081. Чат идёт напрямую в API. nginx закрывает служебные маршруты,
перенаправляет HLS мобильного API на сайт, кеширует live-плейлисты на секунду,
сегменты на пять секунд и пишет статистику без ключей в общий с API том.
Для admin и ads действует X-Robots-Tag. Перед переносом проверь на стенде
с настоящим Traefik следующие условия.

- Проверить приоритеты маршрутов, WebSocket, передачу реального IP от доверенного
  прокси и лимиты под ожидаемой нагрузкой зрителей за одним NAT.
- Проверить сертификат всех пяти имён, продление HTTP-01 и S3 на 9443 с
  подписанной ссылкой. Сравнить метрики трафика и кеша при тестовом эфире.
- Проверить приём TCP и UDP через servicelb и общий доступ к томам на одном узле.
  Подтвердить свободное место под архив, запись и временную копию данных.

- **Образ MinIO.** Загрузка `cgr.dev/chainguard/minio` и `minio-client` на стенде
  вернула `403`. Локальный оверлей принимает тот же образ MinIO, что и Compose.
  Если на машине его нет, перенесите проверенный образ через `docker save`
  и `docker load`. На стенде проверен образ
  `minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e`.
  Для production нужен доступный из кластера реестр с закреплённым образом.
