# RFC. CDN для публичных записей трансляций

**25 декабря 2026 года.** Код готов, пилот по умолчанию выключен.
Для архива используем [действующий CDN эфиров](../../infra/deploy/TIMEWEB-HLS.md).
[Инструкция по запуску и откату](../../infra/deploy/TIMEWEB-ARCHIVE.md).
Продолжение [RFC об инфраструктуре и CDN](002-infrastructure-and-cdn.md).
[Карта изменений](#карта-изменений) · [Проверки](#проверки) · [Включение и откат](#включение-и-откат)

## Что хотим ускорить

Зритель открывает запись турнира и перематывает к своей схватке. Важны время
до первого кадра и задержка до первого кадра после перемотки. Когда несколько
зрителей смотрят один участок записи, хотелось бы один раз прочитать его
из хранилища и отдавать следующие копии из ближайшего узла CDN.

Пилот начинается с **одной готовой публичной записи целого эфира**.
Сайт сохраняет прежний адрес master. В `vod.m3u8` API заменяет диапазоны
одного MP4 адресами фрагментов на том же домене, что раздаёт эфиры.
Копировать архив и менять настройки общего ресурса не требуется.

На открытии добавится один запрос метаданных в S3 и вырастет размер
плейлиста. Зато плеер сможет запрашивать фрагменты сразу с CDN.
На холодном узле чтение пойдёт через API. При редких просмотрах это
может увеличить задержку и нагрузку. [Порог расширения](#как-оценить-результат)
проверяем отдельно для старта и перемотки.

## Как плеер получает запись

1. [Каталог](../../apps/api/src/public/public.service.ts#L476) возвращает
   сведения о записях. [getOrgBroadcasts](../../apps/api/src/public/public.service.ts#L436)
   выдаёт адрес `hlsUrl` для конкретного канала. Статус готовности проверяется
   отдельно. Само наличие ссылки готовность не подтверждает.
2. [RecordingController](../../apps/api/src/recording/recording.controller.ts#L47)
   принимает четыре варианта адреса, с именем канала и без него,
   с приватным ключом и без него. API читает `master.m3u8` и `vod.m3u8`
   из S3 и отдаёт их текстом. Относительные URI разрешаются от адреса API.
3. [Медиаплейлист](../../apps/api/src/recording/hls-vod.ts#L54) задаёт
   `EXT-X-MAP` для инициализации и `EXT-X-BYTERANGE` для фрагментов одного
   файла. [Склейка и индекс](../../apps/api/src/recording/recording.service.ts#L151)
   уже есть у готовых записей. Сохраняем один MP4, все смещения и длительности.
4. По умолчанию каждый запрос к `…/recording/hls/download.mp4` проходит
   [проверку доступа](../../apps/api/src/stream/stream-access.ts#L51).
   API отвечает `302` со [ссылкой S3 на 300 секунд](../../apps/api/src/storage/s3.service.ts#L185).
   Плеер переносит `Range`, хранилище отвечает `206 Partial Content`.

25 декабря на одной публичной записи ответ на `Range: bytes=0-1247` занял
821 мс с учётом соединений, из них 460 мс до завершения перенаправления.
Пришло 1 248 байт из 3 858 898 625. Это один HTTP-запрос из одной сети.
Он не измеряет время до первого кадра и не позволяет предсказать выигрыш.

## Маршрут через общий CDN

```text
Плеер → API          GET …/recording/hls/master.m3u8 → vod.m3u8
Плеер → API          GET …/recording/hls/vod.m3u8 → проверка доступа, HEAD MP4
Плеер ← API          200 VOD с абсолютными адресами init и фрагментов
Плеер → Timeweb      GET /vod/v1/<broadcastId>/<version>/<start>-<end>/<signature>.m4s
        ├─ HIT       готовый фрагмент на узле
        └─ MISS      hls-origin → API → проверка подписи, доступа и версии → Range из S3
Плеер ← Timeweb      200 video/mp4 с байтами ровно одного фрагмента
```

### Почему подходит ресурс прямых эфиров

Общий ресурс `liga-live` обслуживает все публичные эфиры при
[выборе `*`](../../k8s/overlays/prod/kustomization.yaml#L65).
[Приватные эфиры](../../apps/api/src/stream/stream-access.ts#L71)
остаются на основном домене. Дополнительная проверка Secure token на всём
ресурсе затронула бы ссылки прямых эфиров. Для [кэширования целых файлов](https://timeweb.cloud/docs/cdn/settings/cache)
достаточно отдельного адреса для каждого фрагмента. CDN видит небольшой
файл и не должен загружать гигабайтный MP4 или поддерживать нарезку Range.

25 декабря на существующем домене Timeweb проверили один синтетический
фрагмент размером 293 806 байт. Первый и повторный GET вернули те же
байты, CORS сайта и один идентификатор запроса nginx. Через 8 секунд
идентификатор изменился при `max-age=0, s-maxage=5, must-revalidate`.
После снятия временных маршрутов проверили `404`. Это проверка кэша с
одной точки, без замера старта реальной записи. Пользовательские записи
в проверку на CDN не передавались.

## Карта изменений

### Выбор и сборка плейлиста

| Точка | Что делает |
|---|---|
| [Входы API](../../apps/api/src/recording/recording.controller.ts#L47) и [общий обработчик](../../apps/api/src/recording/recording.controller.ts#L113) | Для именованных и старых каналов проверяет организацию, канал, ID и [видимость медиа](../../apps/api/src/stream/stream-access.ts#L51) до выдачи плейлиста |
| [getReadyRecording](../../apps/api/src/recording/recording.service.ts#L392), [модель](../../prisma/schema.prisma#L278) | Возвращает префикс, размер и срок хранения только готовой записи. Старый [getRecordingKeyPrefix](../../apps/api/src/recording/recording.service.ts#L388) сохраняет свой контракт |
| [Выбор CDN](../../apps/api/src/recording/recording.controller.ts#L161) | Только `vod.m3u8` публичного завершённого эфира, `slotIndex=1`, `expiresAt=null` и явный ID. Приватный путь, временный архив, старые сегменты, MP4 и просмотр при откате сохраняют маршрут S3 |
| [readConfig](../../apps/api/src/recording/archive-cdn.service.ts#L10) и [регистрация](../../apps/api/src/recording/recording.module.ts#L12) | Использует `LIVE_HLS_CDN_ORIGIN`. Требует точные ID и собственный ключ API. `LIVE_HLS_CDN_STREAM=*` не включает архив |
| [parseVod](../../apps/api/src/recording/archive-cdn.service.ts#L38) и [генератор](../../apps/api/src/recording/hls-vod.ts#L54) | Проверяет init, явные смещения, порядок, пределы файла и завершение VOD. Сохраняет время, длительности и разрывы между несмежными диапазонами |
| [playlist](../../apps/api/src/recording/archive-cdn.service.ts#L102) и [HeadObject](../../apps/api/src/storage/s3.service.ts#L108) | Сверяет размер с `Recording.fileSize`, берёт сильный ETag, выдаёт весь плейлист с подписанными адресами и `private, no-store` |
| [Обработка старых архивов](../../apps/api/src/recording/recording.service.ts#L624) | Плейлисты `slot-1/index.m3u8` остаются доступны. CDN не запускает пересборку |

Клиенты с поддержкой gzip получают [сжатый плейлист](../../apps/api/src/recording/recording.controller.ts#L174).
На стенде с 1 897 фрагментами и отдельным init через Next.js передано
88 550 байт вместо 266 530 байт с теми же локальными адресами без gzip.
Размер меняется с длиной адресов, числом фрагментов и содержимым подписей.
Исходный плейлист S3 на этой записи занимает 120 959 байт.

Поддерживаем исходный плейлист до 1 МиБ, до 12 тысяч медиафрагментов,
до 16 МиБ на один фрагмент, включая init. Весь плейлист остаётся на S3,
если формат или размер не подходит, конфигурация неполна, отсутствует
сильный ETag или проверка версии временно недоступна. Бюджет HEAD
составляет 500 мс. При несовпадении размера вернуть `502`. При `403`,
`404` или `412` от S3 вернуть `404` без выдачи новой ссылки.

### Выдача одного фрагмента

1. Адрес `/vod/v1/<broadcastId>/<version>/<start>-<end>/<signature>.m4s`
   включает base64url от ETag с кавычками. Обе границы входят в диапазон.
   Для init `1248@0` границы равны `0-1247`, для `16715@1248` — `1248-17962`.
   Подпись HMAC-SHA256 связывает точный путь до диапазона включительно
   с ключом API. Смена ETag при том же размере меняет все адреса.
   Для одной версии и одного диапазона путь одинаков у разных зрителей.
2. [Маршрут общего источника](../../infra/deploy/nginx-archive-cdn.inc)
   принимает GET и HEAD только с [каноническим путём](../../infra/deploy/nginx-archive-cdn.conf).
   Передаёт запрос напрямую API. Заголовки зрителя, Range, Cookie,
   Authorization и параметры запроса не определяют байты ответа. nginx
   отключает свой кэш и буферизацию, ограничивает общее число чтений до восьми.
3. [Внутренний контроллер](../../apps/api/src/recording/archive-cdn.controller.ts#L40)
   сверяет исходный URL и [подпись](../../apps/api/src/recording/archive-cdn.service.ts#L80)
   до обращения к БД. [В запросе Prisma](../../apps/api/src/recording/archive-cdn.controller.ts#L64)
   повторно проверяются готовность, публичность, активность организации и окончание
   эфира. Путь строится только по записи БД. Внешний доступ к `/v1/internal`
   закрыт. Префикс исключён из [открытого контракта](../../apps/api/src/common/api/openapi.ts#L35).
4. [openObjectRange](../../apps/api/src/storage/s3.service.ts#L117) выполняет
   [GetObject с IfMatch](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)
   по версии из подписанного пути. Для GET второго HEAD нет. Проверяются
   `206`, ETag, длина, Content-Range и отсутствие сжатия. При несовпадении
   версии старая ссылка не получит новый MP4. HEAD проверяет метаданные
   и возвращает размер одного фрагмента.
5. [Проверка потока](../../apps/api/src/recording/archive-cdn.controller.ts#L17)
   удерживает последнюю порцию до подтверждения конца тела. При разрыве
   соединения и после 20 секунд чтение отменяется. Размер видео не влияет
   на объём памяти через буферизацию всего MP4. До расширения проверить
   память и нагрузку [единственной реплики API](../../k8s/base/api.yaml#L26).

### Доступ и кэш

Подпись ограничивает диапазон. Она не имеет срока действия и сама по себе
не даёт доступа к закрытой записи. На каждом промахе кэша источник проверяет
актуальное право просмотра. Долгая пауза не ломает публичное воспроизведение.
**На попадании в кэш повторной проверки нет.** Узел может выдать ранее
полученный фрагмент ещё до пяти секунд с момента кэширования. Учитывайте
также запросы, начатые до закрытия, и уже загруженный буфер плеера.
При повторном открытии канала старые адреса той же версии могут снова
работать, если ID остался в списке. Подписанные ссылки S3 по-прежнему живут
до 300 секунд. При требовании мгновенного отзыва включать пилот нельзя.

Только успешный GET фрагмента на источнике получает
`public, max-age=0, s-maxage=5, must-revalidate`. На ошибках и HEAD
источник возвращает `no-store`. Не наследуем
[immutable из S3](../../apps/api/src/storage/s3.service.ts#L21).
Журнал событий источника не содержит адресов. Автоматический обход CDN при временной
ошибке HEAD сохраняет те же проверки прав.

### Плеер и повтор

[MatPlayer](../../apps/web/src/components/MatPlayer.tsx#L374) ограничивает
повторы загрузки на странице записи и передаёт фатальную ошибку
[в ArchiveView](../../apps/web/src/components/ArchiveView.tsx#L131).
Кнопка «Повторить» открывает публичный master с
[`?delivery=s3`](../../apps/web/src/components/ArchiveView.tsx#L123).
[Обработчик API](../../apps/api/src/recording/recording.controller.ts#L163)
переносит параметр в URI `vod.m3u8`. Вариант восстанавливает прежние
`BYTERANGE` и выдачу через S3. Параметр не меняет права.
[usePlayback](../../apps/web/src/components/PlayerControls.tsx#L107)
и [useArchivePosition](../../apps/web/src/components/afisha/progress.ts#L43)
сохраняют выбранную камеру и момент повтора. Для приватного пути
исходный URL не меняется, позиция остаётся в памяти вкладки.
Обновлены [справка о записях](../knowledge-base/recordings.md)
и [приватности](../knowledge-base/privacy.md).

### Конфигурация и мониторинг

| Точка | Действие |
|---|---|
| [.env.example](../../.env.example#L73) и [API Compose](../../docker-compose.yml#L113) | Добавить список точных ID `ARCHIVE_CDN_BROADCASTS` и ключ API `ARCHIVE_CDN_SIGNING_KEY`. Значения по умолчанию пустые |
| [ConfigMap](../../k8s/base/configmap.yaml#L35), [production overlay](../../k8s/overlays/prod/kustomization.yaml#L68), [шаблон Secret](../../k8s/overlays/prod/secret.example.yaml#L25), [envFrom API](../../k8s/base/api.yaml#L66) | ID идут в ConfigMap, ключ только в Secret. Нового домена нет |
| [Источник эфиров](../../infra/deploy/TIMEWEB-HLS.md#источник-публичных-эфиров), [установка](../../infra/deploy/TIMEWEB-ARCHIVE.md#установка-на-hostkey), [внешний nginx](../../infra/deploy/nginx-streamservice.conf#L233), [встроенный nginx](../../k8s/overlays/prod/edge.conf#L34) | Подключить `/vod/v1/` на источнике, сохранить приватные ограничения, запрет внутренних путей и возможность вернуть плейлисты S3 |
| [Метрики API](../../apps/api/src/recording/archive-cdn.metrics.ts), [классификация nginx](../../k8s/overlays/prod/edge-events.inc#L16), [обработчик](../../apps/api/src/capacity/edge.metrics.ts#L6), [описание](../edge-metrics.md) | Измерить HEAD, время и объём чтения. Разделить `vod_origin` и `cdn_origin` по пути одного хоста. Не добавлять ID или URL в метрики |
| [Метрики эфиров](../../apps/api/src/capacity/nginx-log.ts#L46) и [QoE live](../../apps/web/src/hooks/useQoeBeacon.ts#L42) | Не использовать их для выводов о скорости архива. Сведения о попаданиях в кэш брать у провайдера и сверять со счётчиками источника |

## Что оставить совместимым

| Где проверить | Ожидаемое поведение |
|---|---|
| [Каталог](../../apps/web/src/app/archive/ArchiveFeed.tsx#L16), [обложка](../../apps/web/src/components/catalog/RecordingPoster.tsx#L33), [ссылки](../../apps/web/src/lib/watch-path.ts#L8), [поиск](../../apps/web/src/components/SearchView.tsx#L173) | Сохраняются ссылки на страницу архива и `?broadcast=`. CDN-домен в карточки не вставляем |
| [Именованный канал](../../apps/web/src/app/watch/%5BorgSlug%5D/%5BstreamSlug%5D/archive/page.tsx#L54), [канал без slug](../../apps/web/src/app/watch/%5BorgSlug%5D/archive/page.tsx#L51) → [ArchiveView](../../apps/web/src/components/ArchiveView.tsx#L69) | Сохраняются `hlsUrl`, выбор записи, обработка `?key=`, `t`, `cam` и обновление во время обработки. Повтор явно запрашивает S3 |
| [Peek.previewSource](../../apps/web/src/components/afisha/Peek.tsx#L31), [позиция просмотра](../../apps/web/src/components/afisha/progress.ts#L43) | Предпросмотр получает тот же адрес, отсекает приватные записи, перематывает к нужному кадру. Новые адреса не сбрасывают позицию |
| [MatPlayer, ветка isArchive](../../apps/web/src/components/MatPlayer.tsx#L369), [video и canvas](../../apps/web/src/components/MatPlayer.tsx#L619) | Проверить hls.js и нативный HLS на iOS, в том числе кадрирование composite. Менять `crossOrigin` только при воспроизводимой проблеме с проверкой приватного S3 |
| [Правила медиа-URL](../api-contract.md#где-лежит-контракт), [внешний nginx](../../infra/deploy/nginx-streamservice.conf#L661), [nginx в k3s](../../k8s/overlays/prod/edge.conf#L71) | Сохранить `307` с мобильного API на сайт, относительный адрес master и перенос Range на S3 при откате |
| [Кнопка «Скачать»](../../apps/web/src/app/dashboard/streams/%5Bid%5D/page.tsx#L634) → [downloadRecording](../../apps/api/src/recording/recording.controller.ts#L321), [превью](../../apps/api/src/public/public.controller.ts#L109) | Остаются проверка роли и организации, имя вложения, подписанное скачивание и текущая выдача картинок |
| [Финализация](../../apps/api/src/recording/recording.service.ts#L267), [повтор](../../apps/api/src/recording/recording.service.ts#L452), [зеркало](../../infra/deploy/ARCHIVE-MIRROR.md) | Без миграции БД, пересборки старых MP4 и зависимости готовности от CDN. Порядок прежний — S3, статус ready, очистка |

### Клипы схваток

У [BoutRecording](../../prisma/schema.prisma#L808) отдельный жизненный цикл.
[Контроллер](../../apps/api/src/event/event-feed.controller.ts#L105) и
[recordingForPlayback](../../apps/api/src/event/event-feed.service.ts#L316)
проверяют публикацию турнира, привязку к схватке и время финиша.
[Сборщик](../../apps/api/src/recording/bout-recording.service.ts#L105)
создаёт отдельный файл, возможен [частичный клип](../../apps/api/src/recording/bout-recording-path.ts#L12).
Сохраняем `private, no-store`, выдачу тайминга и отзыв после
[отмены финиша](../../apps/api/src/org/studio-scoreboard.service.ts#L317).
Общая подмена домена в S3Service или MatPlayer задела бы и этот сценарий.

Если брать клипы следующим этапом, начать с
[recordingMedia](../../apps/api/src/event/event-feed.service.ts#L99),
[HTTP-теста смены доступа и отмены результата](../../apps/api/src/org/studio-scoreboard.http.spec.ts#L297)
и цепочки [boutMedia](../../apps/web/src/lib/bout-media.ts#L13) →
[BoutCardMedia](../../apps/web/src/components/BoutCardMedia.tsx#L138) →
[VenueVideo](../../apps/web/src/components/VenueVideo.tsx#L91).
Отдельно согласовать допустимый срок доступа к отозванному клипу.

## Проверки

В [сетевой проверке](../../infra/delivery/smoke-archive-cdn.py)
сравнить плейлисты, контрольные суммы init, первого, среднего и последнего
фрагмента, отказ для ложной подписи, CORS и возврат на S3
[по инструкции](../../infra/deploy/TIMEWEB-ARCHIVE.md#проверка-по-сети).
[smoke-media.py](../../infra/delivery/smoke-media.py#L98) публикует эфир,
для проверки одного архива он не нужен.

| Сценарий | Результат |
|---|---|
| Одна запись в двух вкладках | Одинаковые адреса. Два запроса одного фрагмента на одном узле за пять секунд требуют одного чтения из S3 |
| Другой ID, та же длина, другая версия, другой диапазон | Раздельные адреса. Подмена любой части без новой подписи даёт отказ |
| Чужая организация, чужой канал, неверный ключ или удаление | `404`. На прогретом узле проверить отзыв после истечения TTL |
| Ошибка S3, обрыв CDN, пауза дольше TTL, перемотка за 2 ГиБ | Нет выдачи всего файла или неполного кэшированного фрагмента. Просмотр возобновляется с нужного места |
| Откат и выключение пилота | Исходный VOD и S3. Приватная запись, live, клипы и скачивание остаются рабочими |

Точки для тестов отзыва — [StreamService.updateConfig и ротация ключа](../../apps/api/src/stream/stream.service.ts#L917),
[отключение и удаление организации](../../apps/api/src/admin/admin.service.ts#L140),
[удаление эфира](../../apps/api/src/org/org.service.ts#L180) и
[удаление канала](../../apps/api/src/stream/stream.service.ts#L891).
Сохраняем [очистку S3 до каскада](../../apps/api/src/recording/recording.service.ts#L413).
Очистка CDN не должна блокировать закрытие канала или удаление записи.

### Где разместить автоматические проверки

- API — [контроллер и приватные пути](../../apps/api/src/recording/recording.controller.spec.ts#L305),
  [готовность записи](../../apps/api/src/recording/recording.service.spec.ts#L387),
  [S3](../../apps/api/src/storage/s3.service.spec.ts#L101),
  [плейлисты](../../apps/api/src/recording/hls-vod.spec.ts) и
  [контракт списка](../../apps/api/src/public/public.service.spec.ts#L599).
  [Подпись и настройки](../../apps/api/src/recording/archive-cdn.service.spec.ts) тестируются отдельно.
  [HTTP-тесты](../../apps/api/src/recording/archive-cdn.http.spec.ts) проходят оба маршрута с PostgreSQL и подменой S3,
  включая прерывание чтения. Проверить [исключение из OpenAPI](../../apps/api/src/common/api/openapi.spec.ts#L17).
- Зависимость RecordingController от сервиса CDN учтена в тестах. См.
  [ручное создание контроллера](../../apps/api/src/recording/recording.controller.spec.ts#L66)
  и два тестовых модуля — [лента турнира](../../apps/api/src/event/event-feed.http.spec.ts#L47)
  и [права исполнителя](../../apps/api/src/stream/executor-stream.http.spec.ts#L92).
  Для второго задать `TEST_DATABASE_URL` изолированного PostgreSQL
  [как в CI](../../.github/workflows/ci.yml#L75), иначе Jest его пропустит.
- Инфраструктура — [test-edge.py](../../infra/delivery/test-edge.py#L97)
  проверяет общий HTTPS-хост, прежние TTL live, защиту внутренних маршрутов,
  отключение лишних заголовков и откат. [test-release.sh](../../infra/delivery/test-release.sh#L25)
  проверяет конфигурацию. [Тесты сетевой проверки](../../infra/delivery/test-archive-cdn.py)
  не обращаются к внешним доменам.
- Web — [страница архива](../../apps/web/src/components/ViewerPages.spec.tsx#L131),
  [предпросмотр](../../apps/web/src/components/afisha/Peek.spec.ts#L47),
  [позиция](../../apps/web/src/components/afisha/progress.spec.tsx#L28)
  и [плеер](../../apps/web/src/components/MatPlayer.spec.tsx#L45).
  При изменении общих компонентов проверить также
  [ленту](../../apps/web/src/components/BoutFeed.spec.tsx) и
  [повторы](../../apps/web/src/components/BoutReplays.spec.tsx).
  Проверить повтор после ошибки в мобильном и полноэкранном режимах.

Для HTTP-тестов архива и исполнителя задайте `TEST_DATABASE_URL` изолированного PostgreSQL.
Из корня репозитория выполните следующие проверки.

```bash
pnpm --filter api exec jest --runInBand --runTestsByPath \
  src/recording/archive-cdn.service.spec.ts src/recording/archive-cdn.http.spec.ts \
  src/recording/recording.controller.spec.ts src/recording/recording.service.spec.ts \
  src/recording/hls-vod.spec.ts src/storage/s3.service.spec.ts src/public/public.service.spec.ts \
  src/event/event-feed.http.spec.ts src/stream/executor-stream.http.spec.ts \
  src/capacity/edge.metrics.spec.ts src/common/api/openapi.spec.ts src/stream/stream-access.spec.ts \
  src/org/studio-knowledge.spec.ts
python3 -B infra/delivery/test-archive-cdn.py
python3 infra/delivery/test-edge.py
bash infra/delivery/test-release.sh
pnpm --filter web exec jest --runInBand --runTestsByPath \
  src/components/ViewerPages.spec.tsx src/components/MatPlayer.spec.tsx \
  src/components/afisha/Peek.spec.ts src/components/afisha/progress.spec.tsx \
  src/components/BoutFeed.spec.tsx src/components/BoutReplays.spec.tsx \
  src/app/dashboard/help/search.spec.ts src/app/dashboard/help/page.spec.tsx
pnpm --filter web exec tsc --noEmit
pnpm --filter web build
```

## Как оценить результат

Сравнить S3, холодный CDN и прогретый CDN на одной записи в одних сетях.
Для холодного запроса выберите новый путь или выждите истечение TTL.
Затем запросите тот же фрагмент за пять секунд с того же узла. Проверяйте
фактическую нагрузку на источник. Не очищайте общий кэш эфиров.

| Что измерить | Как сравнить |
|---|---|
| Запуск и перемотка | От действия зрителя до первого показанного кадра и от перемотки до кадра в нужной позиции. Разнести время API, HEAD, перенаправления и чтения видео. Сравнить медиану и p95 |
| Стабильность | Доля неуспешных запусков, остановки на минуту просмотра, 4xx/5xx, память API и p95 остальных запросов. Ошибки не выкидывать из отчёта |
| Нагрузка | Число байтов с источника на минуту просмотра, трафик CDN к зрителям, доля HIT. Учитывать лишние байты, которые CDN забрал при перемотке |
| Стоимость | У архива и live один [пакет Timeweb](https://timeweb.cloud/docs/cdn/billing). Сравните дополнительный трафик, риск выхода за пакет, запросы и нагрузку источника |

**Предлагаемый критерий расширения.** Провести от 100 запусков и перемоток
на вариант в каждой выбранной сети, чередуя варианты. Считать результат
положительным, если на прогретом кэше p95 старта или перемотки снизился
хотя бы на 15%, второй показатель и холодный p95 ухудшились не более чем
на 5%, трафик источника при повторных просмотрах снизился, а доля ошибок
и задержки остального API не выросли. Это пороги для пилота. При шумных
результатах повторить замер. Любое нарушение доступа или несовпадение
байтов останавливает включение независимо от скорости.

## Включение и откат

1. Выпустить API и Web с пустым списком ID. В Compose изменение `docker-compose.yml`
   требует окна для MediaMTX и может оборвать приём эфиров. В k3s дождаться
   [проверки простоя](../../infra/delivery/rollout-apps.sh#L260).
2. Подключить новый путь на имеющемся источнике и проверить live. Добавить
   ключ только в Secret API. [Порядок действий](../../infra/deploy/TIMEWEB-ARCHIVE.md).
3. Включить один тестовый ID, проверить байты, отзыв доступа, клиентские
   платформы и скорость. Добавлять реальные записи только по результатам.
4. Для возврата на S3 использовать [ограниченный архивом откат](../../infra/deploy/TIMEWEB-ARCHIVE.md#откат).
   Ресурс Timeweb и распределение прямых эфиров оставить включёнными.
