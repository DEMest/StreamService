# Деплой StreamService (liga-live.ru)

## Лимит прямого live HLS на liga-live.ru

При `LIVE_HLS_CDN_STREAM=*` публичные эфиры идут через [Timeweb](TIMEWEB-HLS.md).
Его источник `hls-origin.liga-live.ru` обращается к Web напрямую. Лимит зрителя
на этом хосте объединил бы множество клиентов одной точки CDN. Отдельная зона
на основном домене нужна для приватных эфиров и прямых ссылок, в том числе
при отключении CDN. Запросы архива остаются в прежней зоне.

При открытии четырёх камер Chrome отправил 26, 17 и 12 запросов за первые три
секунды. Лимит в 30 запросов в секунду на IP покрывает наблюдаемый пик.
С `burst=64 nodelay` новый клиент может сразу отправить все 55 запросов и
10 повторов. Зрители за одним NAT делят лимит плейлистов и сегментов.

1. Проверьте фактический маршрут. Сейчас на HostKey в `web-assets` идёт только
   статика. Если через него пойдёт HLS, проверьте, что IP зрителя передаёт
   доверенный прокси. Сохраните копию `~/edge/nginx/conf.d/streamservice.conf`
   вне `conf.d`. Из [снимка Compose](nginx-streamservice.conf) перенесите в
   контекст `http` только `limit_req_zone $binary_remote_addr zone=liga_live_hls:10m rate=30r/s;`.
2. На `liga-live.ru` в действующих блоках `.../live/hls/` для `.ts` и `.m3u8`
   замените `limit_req zone=global burst=20 nodelay;` на
   `limit_req zone=liga_live_hls burst=64 nodelay;`. Сохраните маршруты,
   ключи кэша, логи и `limit_conn`. Хост `hls-origin.liga-live.ru` не меняйте.
3. Если блоки кэша покрывают только именованные публичные потоки, добавьте
   после них отдельный блок для прежних путей без slug и приватного live HLS.
   Сохраните настройки проксирования из `location /` и не включайте кэш.

   ```nginx
   location ~* ^/api/v1/public/orgs/[^/]+/(?:streams/[^/]+/private/[^/]+/)?live/hls/.+\.(?:ts|m3u8)$ {
       limit_conn conns 30;
       limit_req zone=liga_live_hls burst=64 nodelay;
       set $upstream_web $streamservice_k8s_web;
       proxy_pass http://$upstream_web;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto https;
   }
   ```

4. Выполните `docker exec edge-nginx nginx -t`. Только при успехе выполните
   `docker exec edge-nginx nginx -s reload`. Проверьте четыре камеры напрямую,
   страницы и API без отказов лимитера, попадания в кэш и 404 при чужом
   приватном ключе. При ошибке верните копию, повторите проверку и reload.

## Grafana на HostKey

В серверном `.env` задайте `GRAFANA_ROOT_URL=https://grafana.liga-live.ru/`.
Grafana слушает `127.0.0.1:3002`. Для доступа из контейнера `edge-nginx`
служба systemd принимает соединения через Unix-сокет в его каталоге `conf.d`.
Сокет доступен группе рабочего процесса nginx (GID 101).

Копии конфигурации для восстановления лежат в [grafana](grafana/).
Установите `grafana-edge.socket` и `grafana-edge.service` в `/etc/systemd/system/`,
выполните `systemctl daemon-reload` и `systemctl enable --now grafana-edge.socket`.
Скопируйте `grafana-http.conf` в `~/edge/nginx/conf.d/`, проверьте `nginx -t`
в контейнере и перечитайте конфигурацию. Когда DNS указывает на HostKey,
добавьте имя в действующий сертификат по инструкции ниже, сохранив все его SAN.
После установки сертификата добавьте в тот же каталог `grafana-https.conf`,
снова проверьте конфигурацию и выполните `nginx -s reload` в контейнере.

При проверке снаружи страница `/login` отдаёт HTTP 200, а запрос без сессии
к `/api/dashboards/uid/streamservice-host` получает HTTP 401.

<a id="https-mss"></a>

## Мобильный HTTPS на HOSTKEY и TCP MSS 1200

15 декабря 2026 года при двух подключениях с iPhone через мобильную сеть
TCP-соединение устанавливалось, но за минуту на HOSTKEY приходили только
1 388 из 1 535 байт первого сообщения TLS (ClientHello). В журнале HTTP-запросов
nginx обеих попыток не было. При ограничении MSS до 1200 с того же телефона
пришли обе части (1 188 и 347 байт), `/robots.txt` и главная вернули HTTP 200.
Где именно терялись данные, неизвестно.

На HOSTKEY служба `/etc/systemd/system/liga-https-mss.service` при загрузке
применяет правила из `/etc/liga-https-mss.nft`. Они ограничивают MSS сверху
до 1200 байт в SYN до DNAT и SYN-ACK после SNAT для новых соединений
на `158.255.7.195:443/tcp` через `enp39s0`. Это касается всех имён
на этом адресе, включая API и источник CDN. MTU интерфейса, SSH, SRT и RTMP
не меняются. При передаче того же объёма данных может вырасти число пакетов.
Выкатка приложения в k3s эти файлы не устанавливает. При смене хоста, IP
или интерфейса сверь привязки и повтори проверку.

На HOSTKEY проверь автозапуск, состояние службы и счётчики обоих правил.

```bash
systemctl is-enabled liga-https-mss.service
systemctl is-active liga-https-mss.service
sudo nft list table ip liga_https_mss
```

Ожидаются `enabled` и `active`. Для службы типа `oneshot` нормально состояние
`active (exited)`. Проверь и саму таблицу. Открой `https://liga-live.ru/robots.txt`
и главную с мобильного интернета без VPN. При новых соединениях с исходным MSS
выше 1200 счётчики должны расти. Существующие соединения сохраняют прежний MSS.

Для согласованного отката выполни `sudo systemctl disable --now liga-https-mss.service`.
Служба удалит только таблицу `ip liga_https_mss`. Для возврата настройки выполни
`sudo systemctl enable --now liga-https-mss.service` и повтори проверку.
Не очищай весь набор правил nftables, от него зависит сеть контейнеров.

## Ротация логов контейнеров

Docker хранит stdout и stderr через `json-file`. При достижении `max-size`
он открывает следующий файл и удаляет самый старый сверх `max-file`.
Лимит включает текущий файл. Логи nginx и файлы FFmpeg на томах считаются отдельно.

| Контейнер | Размер файла | Файлов | Бюджет на контейнер |
| --- | ---: | ---: | ---: |
| API, PostgreSQL | 200 МиБ | 5 | 1000 МиБ |
| Web, MinIO, MediaMTX, каждый сервис мониторинга | 50 МиБ | 3 | 150 МиБ |

Расчёт на 30 дней при среднем размере записи 300 байт с обвязкой JSON даёт
около 742 МиБ при одной записи в секунду и 124 МиБ при одной записи в шесть
секунд. Это ориентиры для двух групп, фактическое время хранения зависит от
нагрузки. При всплесках старые записи удалятся раньше. Суммарный бюджет
пяти контейнеров приложения и пяти контейнеров мониторинга с Alertmanager
составляет 3200 МиБ. Без Alertmanager он составляет 3050 МиБ.

Настройки применяются при пересоздании контейнера. Выкатка правок корневого
Compose перезапускает MediaMTX и допустима только при отсутствии эфиров.
PostgreSQL и MinIO штатная выкатка не пересоздаёт. Для них лимиты вступят
в силу при следующем плановом пересоздании. Проверить действующие параметры
можно командой `docker inspect --format '{{json .HostConfig.LogConfig}}' ИМЯ_КОНТЕЙНЕРА`.

## Резервная выкатка по SSH

Если домашний раннер недоступен, на отдельной Linux-машине проверить нужный
коммит из `main` через `pnpm install --frozen-lockfile`, `pnpm check:api`
и `pnpm check:web`. Сохранить полный SHA проверенного коммита.

На HostKey из каталога `/home/rootuser/StreamService`:

```bash
sha='ВСТАВИТЬ_ПРОВЕРЕННЫЙ_SHA'
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] \
  && git fetch origin main --quiet \
  && git merge-base --is-ancestor "$sha" origin/main \
  && script=$(git show "$sha:infra/deploy/deploy.sh") \
  && DEPLOY_SHA="$sha" bash -c "$script"
```

Скрипт принимает один запуск за раз, проверяет активные эфиры и здоровье
сервисов. После завершения сверить `.deployed` с этим SHA и проверить сайт снаружи.

## 1. Сертификаты

Сейчас это **Let's Encrypt с автопродлением**, а не ручная установка из панели
регистратора: `~/edge/renew-certs.sh` (копия — [`renew-certs.sh`](renew-certs.sh))
запускается из crontab дважды в сутки. certbot поднимается standalone в
контейнере `acme-responder` на сети `edge`, а nginx проксирует на него
`/.well-known/acme-challenge/` **до** редиректа на https. Готовая пара
копируется в `/etc/ssl/regru/{cert,key}.pem` — туда, где nginx её уже читает,
чтобы не заводить новый том и не пересоздавать `edge-nginx` с обрывом
соединений у зрителей.

Первоначальная установка (исторически — сертификат от рег.ру) выглядела так:

```bash
sudo mkdir -p /etc/ssl/regru
cat сертификат.crt корневой.crt | sudo tee /etc/ssl/regru/cert.pem > /dev/null
sudo cp ключ.key /etc/ssl/regru/key.pem
sudo chmod 600 /etc/ssl/regru/*.pem
```

**Добавить имя в сертификат** нельзя правкой скрипта: он вызывает `certbot
renew`, а тот лишь продлевает существующий lineage. Перечня доменов нет ни в
скрипте, ни в `/etc/letsencrypt/renewal/liga-live.ru.conf` (в certbot 5.x строки
`domains` там не бывает) — набор имён `renew` берёт из текущего сертификата и
воспроизводит как есть.

Новое имя добавляется разовым `certonly --expand` с **полным** перечнем `-d`.
Сверяйте этот перечень с SAN действующего сертификата перед выпуском.

```bash
openssl x509 -in /etc/ssl/regru/cert.pem -noout -text | grep -A1 "Subject Alternative Name"
```

> Известное несоответствие: письмо об ошибке `nginx -t` называет резервную
> копию в `~/edge/ssl-backup/`, но сам скрипт её не делает — пишет `.new` и
> двигает поверх. Либо копию заводить, либо убирать обещание из письма.

## 2. Остановить arbitrage

```bash
cd ~/arbitrage
docker compose stop
```

## 3. DNS (reg.ru)

| Тип | Имя | Значение |
|-----|-----|----------|
| A   | @   | IP сервера |

### Поддомен API для нативных приложений

После ручной настройки production REST доступен на `https://api.liga-live.ru/v1/…`,
а транспорт Socket.IO на `https://api.liga-live.ru/socket.io/`. Оба идут напрямую
в `streamservice-api:3001`. Сайт и PWA продолжают использовать `/api` и
`/socket.io/` на своём домене. HLS и запись используют основной домен или
абсолютный адрес CDN из DTO. Запрос HLS к `/v1/.../hls/` на новом имени получает
`307` на соответствующий `/api/v1/.../hls/` основного домена с исходным путём и
query. Доступ к приватному видео по-прежнему проверяет существующий обработчик
по ключу в пути.

1. В Рег.ру добавьте A-запись `api` на тот же IPv4, что у `@`
   (`158.255.7.195` по сверке 10 декабря 2026). Проверьте ответ обоих
   авторитетных NS и дождитесь появления записи на публичных резолверах.
2. На HostKey сохраните копию `~/edge/nginx/conf.d/streamservice.conf` вне
   `conf.d` и добавьте в конец живого файла только секцию между
   `# BEGIN api.liga-live.ru` и `# END api.liga-live.ru` из
   [`nginx-streamservice.conf`](nginx-streamservice.conf). Живой файл содержит
   собственные маршруты и логи HLS. Выполните `docker exec edge-nginx nginx -t`
   и затем `docker exec edge-nginx nginx -s reload`. При ошибке проверки
   восстановите файл из копии. После reload HTTP-01 для нового имени
   проксируется к `acme-responder`. TLS для `api.liga-live.ru` пройдёт проверку
   имени после установки расширенного сертификата.
3. Сверьте SAN `/etc/ssl/regru/cert.pem` и `~/edge/letsencrypt/live/liga-live.ru/fullchain.pem`
   через `sudo openssl x509 -in <файл> -noout -ext subjectAltName`.
   Сохраните все текущие имена в команде ниже и выполняйте её вне прогона
   `renew-certs.sh`, который использует тот же контейнер `acme-responder`.
   По сверке 10 декабря 2026 новый полный список такой.

   ```bash
   docker run --rm --name acme-responder --network edge \
     -v /home/rootuser/edge/letsencrypt:/etc/letsencrypt \
     -v /home/rootuser/edge/letsencrypt-lib:/var/lib/letsencrypt \
     certbot/certbot certonly --standalone --non-interactive --expand --cert-name liga-live.ru \
     -d liga-live.ru -d www.liga-live.ru -d admin.liga-live.ru -d ads.liga-live.ru \
     -d bot.liga-live.ru -d grafana.liga-live.ru -d hls-origin.liga-live.ru -d api.liga-live.ru
   ```

4. Проверьте SAN выпущенного `fullchain.pem` и совпадение публичных ключей
   `fullchain.pem` и `privkey.pem` из этого lineage. Сохраните резервную копию
   пары `/etc/ssl/regru/{cert,key}.pem` в каталоге, доступном только root.
   Скопируйте новую пару в `cert.pem.new` и `key.pem.new` с правами `0600`,
   замените оба рабочих файла и выполните `nginx -t` и затем `reload` теми же
   командами. При ошибке `nginx -t` верните прежнюю пару до следующего reload.
   `renew-certs.sh` сравнивает fingerprint lineage до и после `renew`, поэтому
   ручной выпуск требует ручной установки файлов. Для следующих продлений
   сохраняйте A-запись и HTTP-01 локацию нового имени, пока оно входит в SAN.
5. Проверьте TLS для всех имён из SAN. На `api.liga-live.ru` ждите `200` от
   `/v1/public/events?limit=1` и `/v1/openapi.json`, `401` от `/v1/auth/me`
   без токена и `404` от `/v1/admin/orgs`, `/v1/internal/mediamtx/auth`,
   `/health` и `/api/v1/public/events`. Для Socket.IO проверьте ответ Engine.IO
   на `/socket.io/?EIO=4&transport=polling` и ответ `101` на WebSocket upgrade
   по `/socket.io/?EIO=4&transport=websocket`. Сравните с исходным состоянием
   сайта, чата и входа на admin/ads. Проверьте HLS тестового эфира и архив,
   включая `404` для приватного медиа без ключа и с неверным ключом.

До расширения сертификата для отката достаточно вернуть сохранённый конфиг,
проверить его через `nginx -t`, сделать `reload` и удалить новую A-запись.
После расширения сохраняйте HTTP-01 и DNS нового имени для продления общего
сертификата. Чтобы закрыть REST и Socket.IO, можно убрать только его блок `443`
и выполнить `nginx -t` и `reload`. Изменения Compose и перезапуск контейнеров
для этой настройки не требуются.

## 4. Запустить StreamService

```bash
cd ~/streamservice
docker compose up -d --build
```

## 5. Проверить

```bash
docker compose ps
docker exec streamservice-nginx nginx -t
curl -I https://liga-live.ru
```

## 6. Файрвол

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 8890/udp
```

## Восстановить arbitrage

```bash
cd ~/streamservice && docker compose down
cd ~/arbitrage && docker compose start
```

## Админка на поддомене (admin.liga-live.ru)

Админка суперадмина живёт **только** на `admin.liga-live.ru`; на основном
домене `/admin` и `/api/v1/admin/` отдают 404.

Причина — cookie. `access_token`/`refresh_token` ставятся без атрибута
`domain`, то есть host-only, поэтому на разных именах это разные наборы: вход
под организацией на `liga-live.ru` и вход под суперадмином на поддомене больше
не затирают друг друга в одном браузере. Пока админка была на том же домене,
второй вход просто перезаписывал cookie первого.

### Где на самом деле живёт nginx

Этот файл — **эталон, а не рабочая копия**. Живой конфиг лежит в отдельном
стеке: `/home/rootuser/edge/nginx/conf.d/streamservice.conf` (контейнер
`edge-nginx`, свой `docker-compose.yml` в `~/edge/`). Он не смонтирован из
репозитория и не обновляется автодеплоем — `deploy.sh` работает только с
`docker compose` сервисов приложения. Правки переносятся руками, и потому две
копии умеют разъезжаться: сверяйте перед изменением.

На 2 сентября 2026 файл синхронизирован с сервером один в один. До этого он
разошёлся в обе стороны и успел стать ловушкой: в нём стоял `proxy_pass
http://web:3000` — алиас из compose-сети проекта, который в сети `edge` не
резолвится, — так что восстановление конфига отсюда положило бы сайт на 502.

На 10 декабря 2026 в `nginx.conf` стека `edge` заданы `limit_req_zone`
(`global`, `auth`), `limit_conn_zone` (`conns`),
`map $http_upgrade $connection_upgrade` и `log_format capacity`. В живых
HLS-локациях для публичных именованных потоков включён лог
`/var/log/capacity/capacity.log`. Телеметрия `/api/v1/public/qoe` делит
общий лимит 10 запросов в секунду с навигацией.

С 14 декабря файлы `/_next/static/` на основном домене используют отдельную
зону `liga_next_static` внешнего nginx. Для каждого IP действует лимит
30 запросов в секунду с `burst=48 delay=24`. Браузер может одновременно
загрузить файлы интерфейса и запросить данные турнира. Лимиты страниц,
API, авторизации и HLS остались прежними.

В k3s сохраните `set $upstream_web $streamservice_k8s_web` для страниц и
статики. Ingress направляет статику в `web-assets`. В примере для Compose
оба пути используют `streamservice-web:3000`. Перед правкой сохраните копию
рабочего файла вне `conf.d`, проверьте `docker exec edge-nginx nginx -t`
и только после успешной проверки выполните `docker exec edge-nginx nginx -s reload`.

Сертификат продлевается `/home/rootuser/edge/renew-certs.sh` (cron, дважды в
день). Схема не webroot: скрипт поднимает контейнер `acme-responder`, а nginx
проксирует на него `/.well-known/acme-challenge/`. Каталога `/var/www/certbot`
на сервере нет.

Каждое имя общего сертификата должно направлять HTTP-01 к `acme-responder`.
Сверяйте эти локации с живым конфигом перед переносом правок.

### Порядок настройки

Важно: **сначала сервер, потом мерж кода.** Код и конфиг едут разными путями —
`apps/web` пересобирается автодеплоем при мерже, а nginx ждёт ручного шага.
Если сделать наоборот, между мержем и настройкой останется окно, где ссылки
уже ведут на поддомен, которого ещё нет.

1. **DNS** (reg.ru → панель хостинга, управление записями зоны):

   | Тип | Имя | Значение |
   |-----|-----|----------|
   | A   | admin.liga-live.ru. | тот же IP, что у `liga-live.ru` |

2. **Конфиг** — перенести изменения в `~/edge/nginx/conf.d/streamservice.conf`,
   `nginx -t`, `reload`.

3. **Сертификат.** Добавьте `admin.liga-live.ru` в общий сертификат через
   `certonly --expand` с полным набором SAN. Установите новую пару
   `/etc/ssl/regru/{cert,key}.pem`, проверьте `nginx -t` и выполните `reload`.

4. **Мерж PR** — только теперь. К этому моменту поддомен уже отвечает.

> **Сертификат идёт после конфига, а не до.** Выпустить его первым невозможно:
> пока нет `server`-блока с `server_name admin.liga-live.ru`, HTTP-01 проверка
> уходит в default-сервер и проваливается. Обратный порядок безопасен — оба
> блока читают один и тот же уже существующий файл, `nginx -t` проходит,
> основной сайт не замечает ничего, а на поддомене до шага 3 будет лишь
> предупреждение браузера о несовпадении имени.
>
> **nginx только `reload`, никогда `restart`.** Этот же nginx раздаёт live-HLS:
> перезагрузка конфига незаметна, перезапуск рвёт зрителям текущие соединения.

## Кабинет рекламного менеджера (ads.liga-live.ru)

Рекламой на платформе может заниматься человек, который не администрирует её
целиком. У него своя роль (`ad_manager`), свой аккаунт и своё имя. Страница —
та же самая `/admin/ads`, что у суперадмина, но содержимое разное: менеджеру
отдаётся вся реклама платформы, суперадмину — только заведённая им самим.

Отдельное имя нужно ровно затем же, зачем `admin.`: cookie host-only, поэтому
три сессии живут в одном браузере, не выбивая друг друга.

### Аккаунт

Создаётся **сам** при старте API, если в таблице `User` нет никого с ролью
`ad_manager` (`apps/api/src/ads/ad-manager.bootstrap.ts`). Логин — `admanager`,
пароль генерируется. Оба уходят письмом на `MAIL_TO` и печатаются баннером в
логе `api`.

Пароль показывается **один раз** и в открытом виде нигде не хранится — в БД
только bcrypt-хеш. Забыли или нужно сменить:

```sql
DELETE FROM "User" WHERE role = 'ad_manager';
```

и перезапустить `api` — он создаст аккаунт заново и пришлёт новый пароль. Это
единственный предусмотренный способ смены: формы «сменить пароль» нет.

> Аккаунт, удалённый насовсем, вернётся при следующем же старте API. Так и
> задумано: перевозя сайт на новый сервер, разворачивать рекламный кабинет
> руками не придётся.

Переменных окружения у всего этого нет намеренно. Логин — константа в коде:
любая правка `docker-compose.yml` тянет за собой перезапуск MediaMTX с разрывом
ингеста (`deploy.sh` смотрит на имя файла, а не на секцию), и настраиваемый
логин такой цены не стоит. Переименовать аккаунт можно прямо в БД.

### Порядок настройки

Тот же принцип, что и с `admin.`: **сначала сервер, потом мерж.**

1. **DNS** (reg.ru → панель хостинга, управление записями зоны):

   | Тип | Имя | Значение |
   |-----|-----|----------|
   | A   | ads.liga-live.ru. | тот же IP, что у `liga-live.ru` |

2. **Конфиг** — перенести два новых `server`-блока в
   `~/edge/nginx/conf.d/streamservice.conf`, `nginx -t`, `reload`.
   Никогда `restart`: этот же nginx раздаёт live-HLS.

   Внутри блока `:443` обратите внимание на пару правил, уводящих `/` и
   `/admin` в `/admin/ads`. Без них голое имя и привычный `/admin` уходят в
   catch-all на основной домен, а тот `/admin` отправляет на `admin.<домен>`:
   поддомен рекламы приводит в чужую админку, и войти в кабинет по имени
   нельзя вовсе.

3. **Сертификат.** Добавьте `ads.liga-live.ru` в общий сертификат через
   `certonly --expand` с полным набором SAN. Установите новую пару
   `/etc/ssl/regru/{cert,key}.pem`, проверьте `nginx -t` и выполните `reload`.

4. **Мерж PR** — только теперь. Автодеплой перезапустит API, тот заведёт
   аккаунт и пришлёт письмо.

Шаги 1–3 — разовые. На последующих выкатках руками делать нечего.

## Схема

```
Интернет
  │
  ├── :80  ──► nginx (redirect → 443)
  ├── :443 ──► nginx ──┬── liga-live.ru ──┬── /chat/  → api:3001
  │                     │                   ├── /hls/   → web:3000
  │                     │                   ├── /admin → 301 на поддомен
  │                     │                   ├── /api/v1/admin → 404
  │                     │                   └── /*      → web:3000
  │                     │
  │                     ├── admin.liga-live.ru ──┬── /admin, /login → web:3000
  │                     │                         ├── /api/v1/{auth,admin}/ → web:3000
  │                     │                         └── /* → 301 на основной домен
  │                     │
  │                     └── ads.liga-live.ru ──┬── /admin/ads, /login → web:3000
  │                                             ├── /api/v1/{auth,admin/ads} → web:3000
  │                                             ├── /api/v1/public/{ads,feedback} → web:3000
  │                                             └── /* → 301 на основной домен
  │
  └── :8890/udp ──► mediamtx (SRT-инжест)
```
