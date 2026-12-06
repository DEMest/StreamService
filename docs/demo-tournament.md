# Тестовый турнир для показов

На отдельном стенде с применёнными миграциями скрипт создаёт организацию
`demo-tournament` и публикует турнир `demo-tournament-132` под названием
«[Тест] Показательный турнир». В расписании десять схваток: четыре идут,
одна недавно закончилась, пять ждут начала. У части вымышленных спортсменов
есть синтетические портреты в S3, у остальных видны инициалы.

| Ковёр | Источник |
|---|---|
| 1 | Полный кадр потока `mat-1` |
| 2 | Верхняя левая четверть потока `composite` |
| 3 | Верхняя правая четверть того же потока |
| 4 | Только табло |

## Подготовка стенда

Из корня репозитория запустите команду в **уже работающем API тестового
стенда**. В примерах используются имя проекта `streamservice-test` и файл
`.env.test`. Подставьте имя и файл вашего стенда. Скрипт использует настройки
PostgreSQL, S3 и MediaMTX из окружения API-контейнера.

```bash
docker compose -p streamservice-test --env-file .env.test exec -T api \
  node apps/api/dist/event/demo-tournament.js publish
```

Повторный `publish` сохраняет идентификаторы и ключи потоков, обновляет
дату турнира и возвращает демонстрационные счёт и статусы. MediaMTX
добавляет только отсутствующие пути.

## Подача видео

Получите ключи в локальном терминале. Используйте их только для подключения
кодеров на стенде.

```bash
docker compose -p streamservice-test --env-file .env.test exec -T api \
  node apps/api/dist/event/demo-tournament.js keys
```

В двух терминалах задайте `INGEST_HOST` и `RTMP_PORT` для вашего стенда.
Считайте соответствующий ключ в переменную `TEST_KEY` без отображения
в терминале командой `read -rs TEST_KEY`. Вставьте значение и нажмите Enter.

Для ковра 1 запустите:

```bash
ffmpeg -re -f lavfi -i 'testsrc2=size=1280x720:rate=25' \
  -re -f lavfi -i 'sine=frequency=440:sample_rate=48000' \
  -c:v libx264 -preset veryfast -tune zerolatency -g 50 -c:a aac -f flv \
  "rtmp://${INGEST_HOST}:${RTMP_PORT}/live/demo-tournament/mat-1?key=${TEST_KEY}"
```

Для ковров 2 и 3 запустите второй FFmpeg с ключом `composite`. Красная и
синяя рамки выделяют разные четверти общего кадра.

```bash
ffmpeg -re -f lavfi -i 'testsrc2=size=1280x720:rate=25' \
  -re -f lavfi -i 'sine=frequency=660:sample_rate=48000' \
  -vf 'drawbox=x=0:y=0:w=640:h=360:color=red:t=12,drawbox=x=640:y=0:w=640:h=360:color=blue:t=12' \
  -c:v libx264 -preset veryfast -tune zerolatency -g 50 -c:a aac -f flv \
  "rtmp://${INGEST_HOST}:${RTMP_PORT}/live/demo-tournament/composite?key=${TEST_KEY}"
```

После запуска обоих кодеров откройте ленту на стенде и выберите
«[Тест] Показательный турнир». Когда на стенде доступен
[API ленты](https://github.com/DEMest/StreamService/issues/131), задайте
`SITE_URL` с адресом стенда и проверьте ответы:

```bash
curl -fsS "$SITE_URL/api/v1/public/events/demo-tournament-132"
curl -fsS "$SITE_URL/api/v1/public/events/demo-tournament-132/bouts?limit=3"
```

В ответе по турниру должно быть четыре ковра, три адреса HLS и четверти
`1` и `2` у ковров 2 и 3. Ответ ленты схваток должен содержать три записи
и курсор продолжения. Ковёр 4 показывает табло.

## Скрытие и удаление

На том же стенде выполните команду с действием `hide`, чтобы убрать турнир
из ленты и закрыть прямую ссылку. Действие `delete` удаляет турнир, его
ковры и схватки. Организация, потоки и профили спортсменов с портретами
сохраняются для следующего показа. Остановите оба FFmpeg через Ctrl+C,
если показ закончился. Повторный `publish` возвращает турнир в ленту.
