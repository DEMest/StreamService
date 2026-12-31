# Timeweb CDN для live HLS

Настройка для [#121](https://github.com/DEMest/StreamService/issues/121). Ресурс Timeweb `liga-live` использует источник `hls-origin.liga-live.ru` и технический домен `vff2txu865.cdn.twcstorage.ru`.

## Источник публичных эфиров

На HostKey внешний `edge-nginx` принимает запросы к `hls-origin.liga-live.ru`. Для этого имени нужна A-запись на HostKey. Шаблон подключается в контексте `http`, зона `hls_cache` уже объявлена. Адрес `$upstream_web` должен вести к Web в текущем окружении.

Для эфиров источник пропускает только файлы публичного live HLS, включая старые пути без `/streams/<slug>`. API проверяет видимость потока при чтении с диска. Путь с `/private/<key>` и обычные адреса архива здесь закрыты. Для [пилота архива](TIMEWEB-ARCHIVE.md) отдельно подключается только `/vod/v1/` с проверкой подписанных фрагментов. Без пилота пропустите строку `include` этого маршрута.

```nginx
map $status:$uri:$http_range $cdn_pilot_cache_control {
  default "no-store";
  ~^200:.*\.m3u8:$ "public, max-age=0, s-maxage=1";
  ~^200:.*\.ts:$ "public, max-age=0, s-maxage=5";
}

server {
  listen 80;
  server_name hls-origin.liga-live.ru;
  resolver 127.0.0.11 valid=30s ipv6=off;

  location /.well-known/acme-challenge/ {
    set $acme_upstream http://acme-responder:80;
    proxy_pass $acme_upstream;
    proxy_set_header Host $host;
  }

  location / {
    return 301 https://hls-origin.liga-live.ru$request_uri;
  }
}

server {
  listen 443 ssl;
  server_name hls-origin.liga-live.ru;
  ssl_certificate /etc/ssl/regru/cert.pem;
  ssl_certificate_key /etc/ssl/regru/key.pem;
  resolver 127.0.0.11 valid=30s ipv6=off;

  set $upstream_web 172.18.0.1:32300;
  proxy_set_header Host liga-live.ru;
  proxy_set_header Authorization "";
  proxy_set_header Cookie "";
  proxy_set_header Origin "";
  proxy_set_header Range $http_range;
  proxy_set_header If-Range $http_if_range;
  proxy_hide_header Access-Control-Allow-Origin;
  proxy_hide_header Cache-Control;
  proxy_hide_header Expires;
  proxy_hide_header Pragma;
  proxy_hide_header Set-Cookie;
  proxy_hide_header Vary;
  proxy_cache_key "cdn-pilot|$uri";
  proxy_cache_bypass $http_range;
  proxy_no_cache $http_range;
  proxy_ignore_headers Cache-Control Expires Set-Cookie;
  proxy_cache_lock on;
  add_header Cache-Control $cdn_pilot_cache_control always;

  # Только после установки обоих файлов из TIMEWEB-ARCHIVE.md.
  include /etc/nginx/conf.d/nginx-archive-cdn.inc;

  location ~ ^/api/v1/public/orgs/[A-Za-z0-9_-]+(?:/streams/[a-z0-9-]+)?/live/hls/(master\.m3u8|(hd|p720|p480|p240)/index\.m3u8)$ {
    limit_except GET { deny all; }
    proxy_pass http://$upstream_web$uri;
    proxy_cache hls_cache;
    proxy_cache_valid 200 1s;
  }

  location ~ ^/api/v1/public/orgs/[A-Za-z0-9_-]+(?:/streams/[a-z0-9-]+)?/live/hls/(hd|p720|p480|p240)/seg([0-9]+|-[a-f0-9-]+-[0-9]+)\.ts$ {
    limit_except GET { deny all; }
    proxy_pass http://$upstream_web$uri;
    proxy_cache hls_cache;
    proxy_cache_valid 200 5s;
  }

  location / {
    return 404;
  }
}
```

1. Сделать резервную копию действующей пары TLS на HostKey с доступом только у владельца. Проверить конфиг через `nginx -t` и применить через `reload`, чтобы активировать ACME-маршрут нового имени.
2. Расширить действующий lineage сертификата через `certonly --expand` по [DEPLOY.md](DEPLOY.md). Перед выпуском сверить SAN действующего сертификата. На 19 ноября 2026 полный список для расширения включает `liga-live.ru`, `www.liga-live.ru`, `admin.liga-live.ru`, `ads.liga-live.ru`, `bot.liga-live.ru` и `hls-origin.liga-live.ru`.
3. После ручного выпуска отдельно установить новую пару из lineage в уже смонтированный `/etc/ssl/regru`, предварительно проверив совпадение публичных ключей. Обычный `renew-certs.sh` сравнивает fingerprint lineage до и после `renew`, поэтому первый запуск после `certonly` может пропустить копирование. Выполнить `nginx -t`, затем `reload` и проверить TLS всех шести имён. Если проверка конфигурации не проходит, восстановить сохранённую пару до следующего reload. Дальше `certbot renew` использует SAN обновлённого lineage.
4. Проверить HLS через новый источник. Имена `seg-<uuid>-00000.ts` уникальны для каждого подключения. Старые `seg00000.ts` разрешены для отката.

## Настройки Timeweb

| Настройка | Значение |
| --- | --- |
| Источник | `hls-origin.liga-live.ru` по HTTPS, с Host этого источника |
| Технический домен | `vff2txu865.cdn.twcstorage.ru` по HTTPS |
| CDN-кэш | Учитывать `Cache-Control` источника. Успешный ответ для сегмента кэшируется 5 секунд, для плейлиста — 1 секунду. Диапазонные ответы и ошибки получают `no-store` |
| Кэш браузера | Опцию переопределения выключить |
| «Всегда онлайн» | Выключить, чтобы плейлист не отдавался после истечения TTL |
| CORS | `liga-live.ru`, включая ответы с ошибками |
| Лимит исходящего трафика | Проверить тариф и лимит перед включением всех эфиров. Для пилота рекомендовался 1 ГБ |

[Кэширование Timeweb](https://timeweb.cloud/docs/cdn/settings/cache) · [HTTP-заголовки и CORS](https://timeweb.cloud/docs/cdn/settings/http-headers)

## Включение и откат

1. Сохранить копию конфигурации источника, проверить изменения через `nginx -t` и перечитать конфигурацию. Проверить ответы `404` для главной страницы, архива и пути `private` с фиктивным ключом.
2. На выделенном тестовом эфире проверить через источник и Timeweb главный плейлист, плейлисты качеств и сегменты. Проверить CORS с `Origin: https://liga-live.ru`, рост `MEDIA-SEQUENCE` и попадание в кэш при повторном запросе сегмента.
3. В ConfigMap `streamservice-config` задать `LIVE_HLS_CDN_ORIGIN=https://vff2txu865.cdn.twcstorage.ru` и `LIVE_HLS_CDN_STREAM="*"`. В таком режиме новые публичные эфиры подключаются автоматически. Для выборочного запуска указать список пар через запятую, например `cdn-test/test-live,club/court-a`. Пустое значение возвращает ссылки на основной домен.
4. Переменные читаются при запуске API. Штатный выпуск меняет образы, поэтому обновить ConfigMap до выпуска API в окно без эфиров. Проверить `hlsUrl` в публичном API и воспроизведение. Для отката очистить `LIVE_HLS_CDN_STREAM`, применить конфигурацию к API и проверить ссылки до отключения ресурса.

После перевода эфира в приватный режим новые сегменты доступны только с ключом на основном домене. Ранее опубликованные данные могут оставаться в кэшах до истечения TTL. При необходимости очистить кэш CDN.
