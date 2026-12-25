"""Чтение публичного HLS-VOD. Не публикует эфир и не печатает адреса или токены."""
import argparse
import hashlib
import http.client
import json
import re
import sys
import time
from pathlib import Path
from urllib.parse import urljoin, urlsplit

MASTER = re.compile(r"/api/v1/public/orgs/[\w-]+/(?:streams/[\w-]+/)?broadcasts/([\w-]+)/recording/hls/master\.m3u8", re.ASCII)
FRAGMENT = re.compile(r"/vod/v1/([\w-]+)/([\w-]{4,174})/(\d+)-(\d+)/([\w-]{43})\.m4s", re.ASCII)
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
            data = b""
            if length is not None:
                check(0 < length <= MAX_BYTES, "Недопустимый размер ответа")
                check(response.getheader("Content-Length") == str(length), "Некорректный Content-Length")
                check(not response.getheader("Content-Encoding"), "MP4 пришёл в сжатом виде")
                data = response.read(length + 1)
                check(len(data) == length, "Неверная длина блока")
            elif response.status == 200 and method == "GET":
                data = response.read(6 * 1024 * 1024 + 1)
                check(len(data) <= 6 * 1024 * 1024, "Слишком большой плейлист")
            return response, data
        finally:
            conn.close()

    def api(self, file, status, headers=None):
        target = urljoin(self.master, file)
        if self.mobile:
            redirect, _ = self.request(self.mobile + target.removeprefix(self.site + "/api"), [307], headers)
            check(redirect.getheader("Location") == target, "Неверный переход с мобильного API")
        return self.request(target, [status], headers)

    def target(self, byte_range):
        response, _ = self.api("download.mp4", 302, {"Range": byte_range})
        url = response.getheader("Location")
        check(url and "https://" + https(url).netloc == self.delivery, "Неожиданный адрес выдачи MP4")
        return url

    def read(self, label, bounds):
        start, end = bounds
        byte_range = f"bytes={start}-{end}"
        before = time.monotonic()
        url = self.target(byte_range)
        redirected = time.monotonic()
        response, data = self.request(url, [206], {"Range": byte_range, "Origin": self.site}, end - start + 1)
        elapsed = time.monotonic() - redirected
        received = re.fullmatch(rf"bytes {start}-{end}/(\d+)", response.getheader("Content-Range", ""))
        check(received and int(received[1]) > end, "Диапазон ответа не совпал с запросом")
        check(self.size in (None, int(received[1])), "Изменился размер записи")
        self.size = int(received[1])
        print(f"{label} 206 {len(data)}/{self.size} B, API {(redirected-before)*1000:.0f} ms, MP4 {elapsed*1000:.0f} ms",
              flush=True)
        return hashlib.sha256(data).hexdigest()

    def fragments(self, playlist, original):
        urls = []
        version = None

        def restore(url, init):
            nonlocal version
            parts = https(url)
            match = FRAGMENT.fullmatch(parts.path)
            check(match and url == self.delivery + parts.path and match[1] == self.broadcast,
                  "Неожиданный адрес фрагмента")
            check(version in (None, match[2]), "В плейлисте смешаны версии")
            version = match[2]
            start, end = int(match[3]), int(match[4])
            length = end - start + 1
            check(0 < length <= 16 * 1024 * 1024, "Недопустимый размер фрагмента")
            urls.append((url, length))
            if init:
                return f'#EXT-X-MAP:URI="download.mp4",BYTERANGE="{length}@{start}"'
            return f"#EXT-X-BYTERANGE:{length}@{start}\ndownload.mp4"

        lines = []
        for line in playlist.splitlines():
            init = re.fullmatch(r'#EXT-X-MAP:URI="([^"]+)"', line)
            if init:
                lines.append(restore(init[1], True))
            elif line and not line.startswith("#"):
                lines.append(restore(line, False))
            else:
                check("BYTERANGE" not in line, "Смешаны две схемы адресации")
                lines.append(line)
        check(len(urls) >= 2 and "\n".join(lines).strip() == original.strip(), "Содержимое VOD разошлось с S3")
        return {"init": urls[0], "first": urls[1], "seek": urls[1 + (len(urls)-1)//2], "last": urls[-1]}

    def fragment(self, label, url, length):
        before = time.monotonic()
        response, data = self.request(url, [200], {"Origin": self.site}, length)
        check(response.getheader("Access-Control-Allow-Origin") in (self.site, "*"), "Проверьте CORS")
        check({"max-age=0", "s-maxage=5", "must-revalidate"} <= header_list(response, "Cache-Control"),
              "Неожиданное время кэширования")
        check(response.getheader("Content-Type") == "video/mp4" and not response.getheader("Content-Range"),
              "Фрагмент должен быть самостоятельным MP4")
        print(f"{label} 200 {len(data)} B, CDN {(time.monotonic()-before)*1000:.0f} ms", flush=True)
        return hashlib.sha256(data).hexdigest()

    def guards(self, url):
        signature = FRAGMENT.fullmatch(https(url).path)[5]
        wrong = ("B" if signature.startswith("A") else "A") + signature[1:]
        for name in (wrong, "unsigned"):
            bad = url.rsplit("/", 1)[0] + "/" + name + ".m4s"
            response, _ = self.request(bad, [404], {"Origin": self.site})
            check("no-store" in header_list(response, "Cache-Control"), "Кэшируется отказ CDN")
            print("Недействительный адрес отклонён, HTTP 404")

    def run(self):
        master = self.api("master.m3u8", 200)[1].decode().splitlines()
        check([line for line in master if line and not line.startswith("#")] == ["vod.m3u8"], "Неверный master")
        response, body = self.api("vod.m3u8", 200)
        playlist = body.decode().replace("\r\n", "\n")
        if self.cdn:
            check("no-store" in header_list(response, "Cache-Control"), "Кэшируется плейлист с подписями")
            direct = self.api("master.m3u8?delivery=s3", 200)[1].decode().splitlines()
            check([line for line in direct if line and not line.startswith("#")] == ["vod.m3u8?delivery=s3"],
                  "Повтор не переключён на S3")
            original = self.api("vod.m3u8?delivery=s3", 200)[1].decode().replace("\r\n", "\n")
            samples(original)
            files = self.fragments(playlist, original)
            first = self.fragment("init", *files["init"])
            check(first == self.fragment("init-repeat", *files["init"]), "Байты при повторе не совпали")
            hashes = {"init": first}
            for name in ("first", "seek", "last"):
                hashes[name] = self.fragment(name, *files[name])
            self.guards(files["init"][0])
        else:
            hashes = {name: self.read(name, bounds) for name, bounds in samples(playlist).items()}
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
    delivery.add_argument("--cdn", help="HTTPS-домен действующего CDN эфиров")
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
        if args.cdn:
            check(all(baseline["sha256"].get(label) == value for label, value in result["sha256"].items()),
                  "Байты CDN отличаются от S3")
        else:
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
