"""Проверка production nginx на loopback без кластера. NGINX_BIN указывает путь к nginx."""
import http.client
import os
import socket
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

PROD = Path(__file__).resolve().parents[2] / "k8s/overlays/prod"


class Origin(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(404 if "/private/wrong/" in self.path else 200)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(self.path.encode())

    def log_message(self, *_):
        pass


def check(directory, port):
    def request(path, status, host="liga-live.ru"):
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
        try:
            connection.request("GET", path, headers={"Host": host})
            response = connection.getresponse()
            response.read()
            assert response.status == status, (path, response.status)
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
    request("/api/v1/internal", 404)
    native = "api.liga-live.ru"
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
    log = (directory / "capacity.log").read_text()
    assert "|HIT|" in log and "/private/redacted/" in log and "example" not in log and "hidden" not in log


def main():
    with tempfile.TemporaryDirectory() as tmp, HTTPServer(("127.0.0.1", 0), Origin) as origin:
        directory = Path(tmp)
        threading.Thread(target=origin.serve_forever, daemon=True).start()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        upstream = f"127.0.0.1:{origin.server_port}"
        config = (PROD / "edge.conf").read_text().replace("listen 8081", f"listen 127.0.0.1:{port}")
        config = config.replace("/etc/nginx/conf.d/", tmp + "/").replace("/var/cache/nginx/hls", tmp + "/cache")
        for name, contents in [("edge.conf", config), ("hls.inc", (PROD / "hls.inc").read_text())]:
            contents = contents.replace("web:3000", upstream).replace("api:3001", upstream)
            (directory / name).write_text(contents.replace("/var/log/capacity/", tmp + "/"))
        (directory / "nginx.conf").write_text(
            "daemon off;\npid nginx.pid;\nerror_log stderr;\nevents {}\nhttp { include edge.conf; }\n"
        )
        (directory / "logs").mkdir()
        nginx = subprocess.Popen([os.environ.get("NGINX_BIN", "nginx"), "-p", tmp + "/", "-c", "nginx.conf"])
        try:
            check(directory, port)
        finally:
            nginx.terminate()
            nginx.wait(timeout=5)
            origin.shutdown()


if __name__ == "__main__":
    main()
