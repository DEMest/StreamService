"""Проверка production nginx на loopback без кластера. NGINX_BIN указывает путь к nginx."""
import http.client
import os
import re
import secrets
import socket
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

PROD = Path(__file__).resolve().parents[2] / "k8s/overlays/prod"
EXTERNAL = Path(__file__).resolve().parents[1] / "deploy/nginx-streamservice.conf"


def check_events(directory, request, path):
    events = directory / "edge-events.log"
    assert events.read_text() == ""
    request("/api" + path.replace("a.ts", "error.ts") + "?upstream=502&key=hidden", 502)
    request("/?upstream=429", 429)
    request("/v1/public/orgs?upstream=502", 502, "api.liga-live.ru")
    public_hls = "/api/v1/public/orgs/club/streams/mat/live/hls/master.m3u8?upstream=502"
    request(public_hls, 502, "hls-origin.liga-live.ru")
    request(public_hls, 502, "hls-origin.liga-live.ru.test")
    assert [line.split("|")[1:] for line in events.read_text().splitlines()] == [
        ["502", "hls", "upstream", "PASSED", "PASSED"],
        ["429", "site", "upstream", "PASSED", "PASSED"],
        ["502", "api", "upstream", "PASSED", "PASSED"],
        ["502", "cdn_origin", "upstream", "-", "-"],
        ["502", "hls", "upstream", "-", "-"],
    ]
    for _ in range(20):
        request("/api/v1/public/qoe", (200, 429))
        if "REJECTED" in events.read_text():
            break
    assert "|429|qoe|local|REJECTED|-" in events.read_text()


class Origin(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.forwarded = (self.headers.get_all("X-Real-IP"), self.headers.get_all("X-GeoIP-Proxy-Token"))
        if "?upstream=429" in self.path:
            self.send_response(429)
        elif "?upstream=502" in self.path:
            self.send_response(502)
        else:
            self.send_response(404 if "/private/wrong/" in self.path else 200)
        self.send_header("Cache-Control", "no-store")
        # Даже если upstream отразит служебный заголовок, nginx должен убрать его.
        if self.headers.get("X-GeoIP-Proxy-Token"):
            self.send_header("X-GeoIP-Proxy-Token", self.headers["X-GeoIP-Proxy-Token"])
        self.end_headers()
        self.wfile.write(self.path.encode())

    def log_message(self, *_):
        pass


def check_limits(request):
    def exhaust(path):
        for _ in range(100):
            if request(path, (200, 429)).status == 429:
                return
        raise AssertionError(f"Нет ограничения частоты запросов для {path}")

    streams = "/api/v1/public/orgs/club/streams"
    for i in range(55):
        filename = "index.m3u8" if (i // 4) % 2 == 0 else f"seg{i:05}.ts"
        request(f"{streams}/mat{i % 4}/live/hls/hd/{filename}", 200)
    request("/api/v1/public/orgs/club/live/hls/master.m3u8", 200)
    exhaust(f"{streams}/mat0/live/hls/hd/seg00004.ts")
    request("/", 200)
    request("/api/v1/public/orgs", 200)
    request(f"{streams}/mat0/broadcasts/1/recording/hls/master.m3u8", 200)
    exhaust("/api/v1/public/orgs")


def check(directory, port, external, origin, token):
    def request(path, status, host="liga-live.ru", headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
        try:
            connection.request("GET", path, headers={"Host": host, **(headers or {})})
            response = connection.getresponse()
            response.read()
            expected = (status,) if isinstance(status, int) else status
            assert response.status in expected, (path, response.status)
            return response
        finally:
            connection.close()

    for _ in range(50):
        try:
            request("/", 200)
            break
        except ConnectionRefusedError:
            time.sleep(0.1)
    request("/api/metrics", 404)
    request("/API/METRICS", 404)
    if not external:
        request("/api/v1/internal", 404)
    native = "api.liga-live.ru"
    if external:
        forged = {"X-Real-IP": "192.0.2.1", "X-GeoIP-Proxy-Token": secrets.token_hex(32)}
        for host, prefix in [("liga-live.ru", "/api"), (native, "")]:
            for path in ["/v1/auth/id-countries", "/v1/public/profiles/051112648271931",
                         "/v1/public/profiles/051112648271931/avatar?x=1"]:
                response = request(prefix + path, 200, host, forged)
                assert origin.forwarded == (["127.0.0.1"], [token] if token else None)
                assert response.getheader("X-GeoIP-Proxy-Token") is None
            request(prefix + "/v1/public/orgs?next=/v1/auth/id-countries", 200, host, forged)
            assert origin.forwarded == (["127.0.0.1"], None)
    request("/v1/public/orgs", 200, native)
    request("/v1/admin", 404, native)
    request("/v1/Internal/test", 404, native)
    request("/metrics", 404, native)
    path = "/v1/public/orgs/club/streams/mat/private/example/live/hls/hd/a.ts"
    redirect = request(path, 307, native)
    assert redirect.getheader("Location") == "https://liga-live.ru/api" + path
    for ext in ["ts", "m3u8"]:
        url = "/api" + path.replace("a.ts", "a." + ext)
        assert request(url, 200).getheader("X-Cache-Status") == "MISS"
        assert request(url, 200).getheader("X-Cache-Status") == "HIT"
        request(url.replace("example", "wrong"), 404)
    request("/api" + path.replace("private", "Private") + "?key=hidden", 200)
    if not external:
        check_events(directory, request, path)
        log = (directory / "capacity.log").read_text()
        assert "|HIT|" in log and "/private/redacted/" in log and "example" not in log and "hidden" not in log
    check_limits(request)


def external_config(tmp, port, upstream):
    config = EXTERNAL.read_text().replace("listen 443 ssl;", f"listen 127.0.0.1:{port};")
    config = config.replace("listen 80;", f"listen unix:{tmp}/http.sock;")
    config = config.replace("listen 9443 ssl;", f"listen unix:{tmp}/minio.sock;")
    config = re.sub(r"^ +ssl_.*$", "", config, flags=re.MULTILINE)
    config = config.replace("streamservice-web:3000", upstream).replace("streamservice-api:3001", upstream)
    return """
limit_req_zone $binary_remote_addr zone=global:10m rate=10r/s;
limit_conn_zone $binary_remote_addr zone=conns:10m;
limit_req_status 429;
map $http_upgrade $connection_upgrade { default upgrade; "" close; }
""" + config


def main(external, authenticated=False):
    with tempfile.TemporaryDirectory() as tmp, HTTPServer(("127.0.0.1", 0), Origin) as origin:
        directory = Path(tmp)
        threading.Thread(target=origin.serve_forever, daemon=True).start()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        upstream = f"127.0.0.1:{origin.server_port}"
        token = None
        if external:
            config = external_config(tmp, port, upstream)
            if authenticated:
                token = configure_proxy(directory)
        else:
            config = (PROD / "edge.conf").read_text().replace("listen 8081", f"listen 127.0.0.1:{port}")
            # Внешний HTTPS origin проксирует прямо в Web. На loopback воспроизводим только выбор Host.
            config += f"""
server {{
  listen 127.0.0.1:{port};
  server_name hls-origin.liga-live.ru hls-origin.liga-live.ru.test;
  access_log {tmp}/edge-events.log edge_events if=$edge_event;
  location / {{ proxy_pass http://{upstream}; }}
}}
"""
            (directory / "edge-events.inc").write_text((PROD / "edge-events.inc").read_text())
        config = config.replace("/etc/nginx/conf.d/", tmp + "/").replace("/var/cache/nginx/hls", tmp + "/cache")
        for name, contents in [("edge.conf", config), ("hls.inc", (PROD / "hls.inc").read_text())]:
            contents = contents.replace("web:3000", upstream).replace("api:3001", upstream)
            (directory / name).write_text(contents.replace("/var/log/capacity/", tmp + "/"))
        (directory / "nginx.conf").write_text(
            "daemon off;\npid nginx.pid;\nerror_log stderr;\nevents {}\nhttp { include edge.conf; }\n"
        )
        (directory / "logs").mkdir()
        command = [os.environ.get("NGINX_BIN", "nginx"), "-p", tmp + "/", "-c", "nginx.conf"]
        subprocess.run(command + ["-t"], check=True)
        nginx = subprocess.Popen(command)
        try:
            check(directory, port, external, origin, token)
        finally:
            nginx.terminate()
            nginx.wait(timeout=5)
            origin.shutdown()


def configure_proxy(directory):
    dest = directory / "geoip"
    command = ["node", str(PROD.parents[2] / "scripts/geoip/configure-proxy.mjs"), str(dest)]
    result = subprocess.run(command, capture_output=True, check=True)
    env = dest / "geoip-proxy.env"
    token = env.read_text().strip().removeprefix("GEOIP_PROXY_TOKEN=")
    assert re.fullmatch("[a-f0-9]{64}", token)
    assert token.encode() not in result.stdout + result.stderr
    for path in [dest, env, dest / "geoip-proxy.map"]:
        assert path.stat().st_mode & 0o077 == 0
    assert subprocess.run(command, capture_output=True).returncode != 0
    assert env.read_text().strip() == f"GEOIP_PROXY_TOKEN={token}"
    return token


if __name__ == "__main__":
    main(external=False)
    main(external=True)
    main(external=True, authenticated=True)
