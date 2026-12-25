# Только внутри HTTPS server для hls-origin.liga-live.ru. Шаблон для k3s на HostKey.
location ^~ /vod/v1/ {
  access_log /var/log/capacity/edge-events.log edge_events if=$edge_event;
  add_header Cache-Control $archive_cache_control always;
  if ($archive_origin_path = "") { return 404; }
  if ($request_method !~ ^(GET|HEAD)$) { return 405; }
  limit_conn archive_origin 8;
  limit_conn_status 429;

  set $archive_upstream_api 172.18.0.1:32301;
  proxy_pass http://$archive_upstream_api$archive_origin_path;
  proxy_cache off;
  proxy_buffering off;
  proxy_next_upstream off;
  # У каждого фрагмента свой URL. Range зрителя не должен менять байты заполнения кэша.
  max_ranges 0;
  proxy_pass_request_headers off;
  proxy_pass_request_body off;
  proxy_set_header Content-Length "";
  proxy_hide_header Cache-Control;
  proxy_hide_header Expires;
  proxy_hide_header Vary;
  proxy_hide_header Set-Cookie;
  proxy_hide_header Access-Control-Allow-Origin;
  proxy_hide_header Access-Control-Allow-Credentials;
}
