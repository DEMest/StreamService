"""Чтение публичного HLS-VOD. Не публикует эфир и не печатает адреса или токены."""
import argparse
import base64
import hashlib
import http.client
import json
import re
import sys
import time
from pathlib import Path
from urllib.parse import urljoin, urlsplit

MASTER = re.compile(r"/api/v1/public/orgs/[\w-]+/(?:streams/[\w-]+/)?broadcasts/([\w-]+)/recording/hls/master\.m3u8", re.ASCII)
TOKEN = re.compile(r"/md5\(([\w-]{22}),([0-9]{10})\)/vod/v1/([\w-]+)/([\w-]{4,174})/download\.mp4", re.ASCII)
MAX_BYTES = 32 * 1024 * 1024


class CheckError(Exception):
    pass


def check(ok, message):
    if not ok:
        raise CheckError(message)


def https(url):
    parts = urlsplit(url)
    check(parts.scheme == "https" and parts.hostname and not parts.fragment and
          not parts.username and not parts.password and "@" not in parts.netloc and
          not re.search(r"[\s\\]", url), "Нужен корректный адрес HTTPS")
    return parts


def samples(playlist):
    init = re.search(r'^#EXT-X-MAP:URI="download\.mp4",BYTERANGE="(\d+)@0"$', playlist, re.M)
    chunks = re.findall(r"^#EXT-X-BYTERANGE:(\d+)@(\d+)\ndownload\.mp4$", playlist, re.M)
    check(init and chunks and "#EXT-X-ENDLIST" in playlist and
          len(chunks) == playlist.count("#EXT-X-BYTERANGE:"), "Нужен готовый VOD с явными диапазонами MP4")
    result = {"init": (0, int(init[1]) - 1)}
    for label, (length, offset) in zip(("first", "seek", "last"), (chunks[0], chunks[len(chunks)//2], chunks[-1])):
        result[label] = (int(offset), int(offset) + int(length) - 1)
    for label, boundary in [("block", 1024**2), ("large", 2**31 + 1)]:
        if result["last"][1] >= boundary + 31:
            start = boundary - 32 if label == "block" else boundary
            result[label] = (start, boundary + 31)
    for start, end in result.values():
        check(0 < end - start + 1 <= MAX_BYTES, "Диапазон пуст или превысил 32 МиБ")
    return result


class Probe:
    def __init__(self, master, site, delivery, cdn, mobile=None):
        for value in (site, delivery, mobile):
            if value:
                parsed = https(value)
                check(value == "https://" + parsed.netloc, "Укажите домен без пути")
        self.site = site
        self.master = urljoin(site, master)
        path = https(self.master).path
        match = MASTER.fullmatch(path)
        check(match and self.master == site + path, "Нужен публичный hlsUrl на домене сайта")
        self.broadcast = match[1]
        self.delivery = delivery
        self.cdn = cdn
        self.mobile = mobile
        self.count = 0
        self.size = None
        self.version = None

    def request(self, url, expected, headers=None, length=None, method="GET"):
        parts = https(url)
        check("https://" + parts.netloc in (self.site, self.delivery, self.mobile), "Посторонний домен")
        conn = http.client.HTTPSConnection(parts.netloc, timeout=15)
        self.count += 1
        try:
            path = parts.path + ("?" + parts.query if parts.query else "")
            conn.request(method, path, headers=headers or {})
            response = conn.getresponse()
            check(response.status in expected, f"Неожиданный статус HTTP {response.status}")
            check(response.getheader("X-Archive-Origin") is None, "В ответ попал служебный заголовок")
            data = b""
            if response.status == 206:
                check(response.getheader("Content-Length") == str(length), "Некорректный Content-Length")
                check(not response.getheader("Content-Encoding"), "MP4 пришёл в сжатом виде")
                data = response.read(length + 1)
                check(len(data) == length, "Неверная длина блока")
            elif response.status == 200 and method == "GET":
                data = response.read(2 * 1024 * 1024 + 1)
                check(len(data) <= 2 * 1024 * 1024, "Слишком большой плейлист")
            return response, data
        finally:
            conn.close()

    def api(self, file, status, headers=None):
        target = urljoin(self.master, file)
        if self.mobile:
            redirect, _ = self.request(self.mobile + https(target).path.removeprefix("/api"), [307], headers)
            check(redirect.getheader("Location") == target, "Неверный переход с мобильного API")
        return self.request(target, [status], headers)

    def target(self, byte_range):
        response, _ = self.api("download.mp4", 302, {"Range": byte_range})
        url = response.getheader("Location")
        check(url and "https://" + https(url).netloc == self.delivery, "Неожиданный адрес выдачи MP4")
        if self.cdn:
            token = TOKEN.fullmatch(https(url).path)
            check(token and not https(url).query and token[3] == self.broadcast, "Неожиданный путь CDN")
            check(0 < int(token[2]) - time.time() <= 32, "Проверьте TTL и часы")
            check(self.version in (None, token[4]), "Версия MP4 изменилась во время теста")
            self.version = token[4]
            check(response.getheader("Cache-Control") == "private, no-store", "302 может остаться в кэше")
        return url

    def cors(self, response):
        check(response.getheader("Access-Control-Allow-Origin") in (self.site, "*"), "Проверьте CORS")
        if response.status == 206:
            exposed = header_list(response, "Access-Control-Expose-Headers")
            check("*" in exposed or {"content-range", "accept-ranges", "etag"} <= exposed,
                  "CORS скрывает заголовки видео")

    def read(self, label, bounds, url=None):
        start, end = bounds
        byte_range = f"bytes={start}-{end}"
        before = time.monotonic()
        url = url or self.target(byte_range)
        redirected = time.monotonic()
        response, data = self.request(url, [206], {"Range": byte_range, "Origin": self.site}, end - start + 1)
        elapsed = time.monotonic() - redirected
        received = re.fullmatch(rf"bytes {start}-{end}/(\d+)", response.getheader("Content-Range", ""))
        check(received and int(received[1]) > end, "Диапазон ответа не совпал с запросом")
        check(self.size in (None, int(received[1])), "Изменился размер записи")
        self.size = int(received[1])
        if self.cdn:
            self.cors(response)
            check({"private", "no-store"} <= header_list(response, "Cache-Control"), "Кэш зрителя не отключён")
            check(response.getheader("Accept-Ranges") == "bytes", "Источник не поддерживает Range")
            etag = response.getheader("ETag", "").encode()
            check(base64.urlsafe_b64encode(etag).decode().rstrip("=") == self.version, "Версия не совпала с ETag")
        print(f"{label} 206 {len(data)}/{self.size} B, API {(redirected-before)*1000:.0f} ms, MP4 {elapsed*1000:.0f} ms",
              flush=True)
        return url, hashlib.sha256(data).hexdigest()

    def guards(self, url, ranges):
        token = TOKEN.fullmatch(https(url).path)
        expiry = int(token[2])
        bad = url.replace("/md5(" + token[1], "/md5(" + ("A" if token[1][0] != "A" else "B") + token[1][1:])
        unsigned = self.delivery + "/vod/v1/" + url.split("/vod/v1/", 1)[1]
        headers = {"Origin": self.site, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "range"}
        options, _ = self.request(url, [200, 204], headers, method="OPTIONS")
        self.cors(options)
        check(header_list(options, "Access-Control-Allow-Headers") & {"*", "range"}, "CORS запрещает Range")
        check(header_list(options, "Access-Control-Allow-Methods") & {"*", "get"}, "CORS запрещает GET")
        head, _ = self.request(url, [200], {"Origin": self.site}, method="HEAD")
        self.cors(head)
        check(head.getheader("Content-Length") == str(self.size), "HEAD вернул неверный размер MP4")
        check({"private", "no-store"} <= header_list(head, "Cache-Control"), "Кэшируется ответ HEAD")

        def denied(target):
            for start, end in ranges:
                response, _ = self.request(target, [403, 410], {"Range": f"bytes={start}-{end}", "Origin": self.site})
                self.cors(response)
                check("no-store" in header_list(response, "Cache-Control"), "Кэшируется отказ CDN")
                print(f"Доступ запрещён, HTTP {response.status}")

        denied(bad)
        denied(unsigned)
        check(time.time() < expiry, "За время проверки подпись успела истечь")
        time.sleep(max(0, expiry + 2 - time.time()))
        denied(url)

    def run(self):
        master = self.api("master.m3u8", 200)[1].decode().splitlines()
        check([line for line in master if line and not line.startswith("#")] == ["vod.m3u8"], "Неверный master")
        ranges = samples(self.api("vod.m3u8", 200)[1].decode().replace("\r\n", "\n"))
        first, digest = self.read("init", ranges["init"])
        if self.cdn:
            time.sleep(1.05)
            second, repeated = self.read("init-2", ranges["init"])
            check(first != second and digest == repeated, "Нужны разные подписи и одинаковые байты")
        hashes = {"init": digest}
        for name in ("seek", "first", "last", "block", "large"):
            if name in ranges:
                hashes[name] = self.read(name, ranges[name])[1]
        if self.cdn:
            fresh, repeated = self.read("init-3", ranges["init"])
            check(repeated == digest, "Блок изменился после перемотки")
            self.guards(fresh, (ranges["init"], ranges["seek"]))
        print(f"Запросов {self.count}")
        return {"size": self.size, "sha256": hashes}


def header_list(response, name):
    return {entry.strip().lower() for entry in response.getheader(name, "").split(",")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("hls_url", help="публичный hlsUrl плейлиста master.m3u8")
    parser.add_argument("--site", default="https://liga-live.ru")
    parser.add_argument("--mobile", help="дополнительно пройти через 307 с мобильного API")
    delivery = parser.add_mutually_exclusive_group(required=True)
    delivery.add_argument("--s3", help="ожидаемый HTTPS origin S3 с портом")
    delivery.add_argument("--cdn", help="ожидаемый HTTPS origin CDN")
    report = parser.add_mutually_exclusive_group()
    report.add_argument("--save", type=Path, help="записать эталон S3 без адресов и токенов")
    report.add_argument("--compare", type=Path, help="сверить диапазоны с эталоном")
    args = parser.parse_args()
    check(not args.cdn or args.compare, "Для CDN нужен эталон S3 через --compare")
    baseline = json.loads(args.compare.read_text()) if args.compare else None
    result = Probe(args.hls_url, args.site, args.cdn or args.s3, bool(args.cdn), args.mobile).run()
    if args.save:
        with args.save.open("x") as output:
            json.dump(result, output)
    if args.compare:
        check(result == baseline, "Байты или размер отличаются от S3")
        print("Проверенные диапазоны совпали с S3")


if __name__ == "__main__":
    try:
        main()
    except CheckError as error:
        sys.exit(str(error))
    except Exception as error:
        # HTTPException и ошибки разбора URL могут содержать подписанные адреса.
        sys.exit("Проверка прервана, " + type(error).__name__)
