# Photon для поиска адресов в Студии

Photon 1.3.0 использует встроенный OpenSearch и готовый индекс России от
GraphHopper для Photon 1.x. Контейнер запускается отдельно от StreamService.
Он принимает запросы на `http://photon:2322/api` только внутри выделенной
Docker-сети, к которой подключается Nest API. Лимиты контейнера — 2 vCPU и
4 ГиБ памяти без swap, из них до 2 ГиБ отведено под Java heap. Индекс
от 8 декабря занимает 4,94 ГиБ после распаковки. Для двух копий индекса,
нового архива и запаса по мере роста данных предусмотрите 25 ГиБ на SSD.

[Релиз Photon](https://github.com/komoot/photon/releases/tag/1.3.0) ·
[Архивы России](https://download1.graphhopper.com/public/europe/russia/index.html) ·
[Атрибуция OpenStreetMap](https://www.openstreetmap.org/copyright)

## Подготовка отдельного проекта

Команды рассчитаны на запуск Photon на том же Linux-хосте, что и Nest API.
Скопируйте оба Compose-файла в постоянный каталог вне рабочего checkout.
При выкатке Git обновляет checkout, а серверная конфигурация остаётся в
каталоге Photon.

```bash
photon_dir="$HOME/ops/streamservice-photon"
mkdir -p "$photon_dir"
cp infra/photon/compose{,.api}.yml "$photon_dir/"
cd "$photon_dir"

curl -fSL --retry 3 https://github.com/komoot/photon/releases/download/1.3.0/photon-1.3.0.jar \
  -o photon-1.3.0.jar.download &&
  echo 'a89707c0045e4807b2a1180e132e68e108d998709f48b6c94b98a6e281f571a5  photon-1.3.0.jar.download' | sha256sum -c &&
  mv -T photon-1.3.0.jar.download photon-1.3.0.jar

cat > photon.env <<EOF
PHOTON_UID=$(id -u)
PHOTON_GID=$(id -g)
PHOTON_JAR=$PWD/photon-1.3.0.jar
PHOTON_INDEX_DIR=$PWD/current
EOF
```

Запускайте команды от непривилегированного пользователя с доступом к Docker.
Предварительно проверьте `vm.max_map_count` для OpenSearch, свободное место
на SSD и свободную память хоста. При обновлении одновременно нужны два
распакованных индекса и место под скачиваемый архив. Перед загрузкой
нового кандидата проверьте через `readlink -f current`, какой каталог
обслуживает Photon, и удалите резервную копию от предыдущего обновления.

## Загрузка индекса и запуск

Выберите датированный файл `photon-db-russia-release-*.tar.bz2` версии 1.x
из каталога GraphHopper. Ниже зафиксирован архив от 8 декабря 2026 года
размером 3,38 ГБ. На время обновления прежний индекс остаётся доступен.

```bash
set -e
archive=photon-db-russia-release-261206.tar.bz2
index_dir=$(mktemp -d "$PWD/index-${archive%.tar.bz2}.XXXXXXXX")
base=https://download1.graphhopper.com/public/europe/russia
curl -fSL --retry 3 "$base/$archive" -o "$archive"
curl -fsSL --retry 3 "$base/$archive.md5" -o "$archive.md5"
md5sum -c "$archive.md5"
ionice -c 3 nice -n 15 tar -xjf "$archive" -C "$index_dir"
test -d "$index_dir/photon_data"
du -sh "$index_dir"
```

При повторной попытке удалите только каталог неудавшейся распаковки.
`mktemp` выделит новый каталог для кандидата.

При первом запуске создайте ссылку на подготовленный каталог и внутреннюю
сеть. Docker сохраняет сеть при пересоздании контейнера API. Если сеть уже
существует, `docker network inspect -f '{{.Internal}}' streamservice-geocoder`
должен вернуть `true`.

```bash
ln -sT "$index_dir" current
docker network create --internal streamservice-geocoder
docker compose --env-file photon.env -p streamservice-photon -f compose.yml \
  up -d --wait --wait-timeout 120 photon
```

Выполните проверку из того же каталога. У обоих запросов ожидается адрес
в указанном городе с номером дома и координатами. Русские названия доступны
через язык по умолчанию. Параметр `lang=ru` с этим дампом возвращает `400`.

```bash
for address in 'Новосибирск, Красный проспект 36' 'Москва, Тверская улица 13'; do
  docker compose --env-file photon.env -p streamservice-photon -f compose.yml \
    exec -T photon curl -fsS --max-time 3 -G http://127.0.0.1:2322/api \
    --data-urlencode "q=$address" --data-urlencode limit=5
  echo
done
```

## Подключение Nest API

На сервере настройте `.env` checkout StreamService. Укажите фактический
абсолютный путь к скопированному оверлею. Если `COMPOSE_FILE` уже задан,
добавьте оверлей в конец имеющегося списка.

```dotenv
COMPOSE_FILE=docker-compose.yml:/home/rootuser/ops/streamservice-photon/compose.api.yml
GEOCODER_URL=http://photon:2322/api
```

`infra/deploy/deploy.sh` переходит в checkout и вызывает `docker compose`
без `-f` при сборке, пересоздании и откате API. Compose каждый раз читает
эти значения из серверного `.env`. В скрипте мониторинга свой `-f`.

В отдельном сеансе из checkout возьмите замок штатной выкатки и
подготовьте копию `.env` с исходными правами. Добавьте настройки в эту
копию. Держите замок до проверки включения и возможного отката.

```bash
exec 9>"$(git rev-parse --git-path streamservice-deploy.lock)"
flock -n 9 || exit 1
env_candidate=$(mktemp .env.photon.XXXXXXXX.local)
cp -p .env "$env_candidate"
```

После редактирования копии проверьте, как Compose объединяет конфигурацию.

```bash
docker compose --env-file "$env_candidate" config --format json |
  python3 -c 'import json,sys; api=json.load(sys.stdin)["services"]["api"]; assert api["environment"]["GEOCODER_URL"]=="http://photon:2322/api"; assert set(api["networks"]) >= {"default","edge","geocoder"}'
```

После успешной проверки сохраните исходный `.env` через `cp -p` в
каталог вне checkout и замените его подготовленной копией через `mv -T`.
Если выкатка версии API с исправлением языка запроса ещё впереди,
снимите замок через `exec 9>&-` и дождитесь штатной выкатки. Если этот
образ уже выкачен, примените настройки пересозданием API в том же сеансе
с открытым замком. Пауза API затрагивает раздачу HLS. Сверьте ID и время
запуска контейнера MediaMTX до и после операции.

```bash
docker compose up -d --no-deps --no-build api
```

Проверьте оба адреса по `GET /api/v1/org/geo/geocode?q=...` в разрешённой
сессии организатора. Запрос без сессии должен вернуть `401`, а при
недоступном Photon авторизованный запрос возвращает
`503 GEOCODER_UNAVAILABLE` и предлагает ручной ввод. Проверку отказа
выполняйте на стенде.

Для отката под тем же замком скопируйте резервный файл через `cp -p`
во временный файл `.env.photon.XXXXXXXX.local` рядом с `.env`, замените
`.env` через `mv -T` и пересоздайте API той же командой. После проверки
снимите замок через `exec 9>&-`.

## Обновление индекса

Подготовьте новый архив в отдельном каталоге по процедуре выше.
Запомните результат `readlink current` для отката. На время переключения
Photon перестаёт отвечать, поэтому API предлагает ручной ввод координат.

```bash
# index_dir — каталог нового распакованного индекса.
ln -sfnT "$index_dir" current.next &&
  docker compose --env-file photon.env -p streamservice-photon -f compose.yml stop photon &&
  mv -Tf current.next current &&
  docker compose --env-file photon.env -p streamservice-photon -f compose.yml \
  up -d --force-recreate --wait --wait-timeout 120 photon
```

Повторите оба поисковых запроса. При сбое повторите переключение со старым
каталогом. После успешной проверки сохраните предыдущий индекс до следующего
обновления и удалите скачанный архив, чтобы освободить место.
