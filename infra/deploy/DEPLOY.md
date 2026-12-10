# Деплой StreamService (liga-live.ru)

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
