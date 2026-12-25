# http {}. Записываем итоговый статус и реальные срабатывания лимитов,
# включая задержки успешных запросов и отказы с дефолтным статусом 503.
map "$status:$limit_req_status:$limit_conn_status" $edge_event {
  default 0;
  ~^(429|502): 1;
  ~:(REJECTED|DELAYED)(:|$) 1;
}
map $uri $edge_uri_route {
  default site;
  ~*^/(_next/static|static)/ static;
  ~*^/(api/)?v1/public/qoe$ qoe;
  ~*^/(api/)?v1/public/orgs/.+/hls/ hls;
  ~*^/hls/ hls;
  ~*^/(api|v1)/ api;
}
map $uri $edge_cdn_route {
  ~^/vod/v1/ vod_origin;
  default cdn_origin;
}
map $host $edge_route {
  hls-origin.liga-live.ru $edge_cdn_route;
  default $edge_uri_route;
}
# При ошибке соединения с upstream nginx тоже заполняет upstream_status.
map $upstream_status $edge_origin {
  "" local;
  default upstream;
}
log_format edge_events '$msec|$status|$edge_route|$edge_origin|$limit_req_status|$limit_conn_status';
