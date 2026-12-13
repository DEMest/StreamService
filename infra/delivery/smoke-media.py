#!/usr/bin/env python3
"""Проверяет тестовый публичный Stream с автоматической записью."""

import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


def fetch(url, size=None):
    with urllib.request.urlopen(url, timeout=5) as response:
        return response.read() if size is None else response.read(size)


def eventually(check, seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            result = check()
            if result:
                return result
        except (OSError, ValueError):
            pass
        time.sleep(0.4)
    raise RuntimeError("истёк срок проверки")


def playlist_files(url):
    content = fetch(url).decode()
    if not content.startswith("#EXTM3U"):
        return []
    return [
        urllib.parse.urljoin(url, line)
        for line in content.splitlines()
        if line and not line.startswith("#")
    ]


def stream_is_offline(base):
    try:
        fetch(base + "/stream")
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return True
        raise
    return False


def check_live(base):
    stream = json.loads(fetch(base + "/stream"))
    master = urllib.parse.urljoin(base + "/", stream["hlsUrl"])
    renditions = playlist_files(master)
    if not renditions:
        return False
    for rendition in renditions:
        segments = playlist_files(rendition)
        if not segments or not fetch(segments[-1], 188).startswith(b"\x47"):
            return False
    return len(renditions)


def publish(base, ingest_url, container):
    with subprocess.Popen(
        [
            "ffmpeg", "-nostdin", "-v", "error", "-re", "-f", "lavfi",
            "-i", "testsrc2=size=1280x720:rate=25", "-f", "lavfi",
            "-i", "sine=frequency=997:sample_rate=48000", "-t", "18", "-c:v",
            "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-g",
            "25", "-pix_fmt", "yuv420p", "-c:a", "aac", "-f", container, ingest_url,
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    ) as encoder:
        try:
            renditions = eventually(lambda: check_live(base), 15)
            if encoder.wait(timeout=24):
                raise RuntimeError("FFmpeg завершился с ошибкой")
            return renditions
        finally:
            if encoder.poll() is None:
                encoder.kill()


def main():
    if len(sys.argv) != 2:
        raise RuntimeError("передайте базовый URL публичного тестового Stream")
    base = sys.argv[1].rstrip("/")
    endpoints = {
        protocol: os.environ[f"SMOKE_{protocol}_URL"] for protocol in ("SRT", "RTMP")
    }
    if not stream_is_offline(base):
        raise RuntimeError("перед проверкой тестовый Stream должен быть свободен")

    def broadcasts():
        return json.loads(fetch(base + "/broadcasts"))

    known = {item["id"] for item in broadcasts()}
    for protocol, container in (("SRT", "mpegts"), ("RTMP", "flv")):
        renditions = publish(base, endpoints[protocol], container)
        eventually(lambda: stream_is_offline(base), 20)

        def ready_recording():
            for item in broadcasts():
                if item["id"] not in known and (item["recording"] or {}).get("status") == "ready":
                    master = urllib.parse.urljoin(base + "/", item["hlsUrl"])
                    variants = playlist_files(master)
                    if variants and playlist_files(variants[0]):
                        return item["id"]
            return None

        known.add(eventually(ready_recording, 75))
        time.sleep(3)
        print(f"{protocol}: {renditions} качеств HLS, плейлист готовой записи читается.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, KeyError, subprocess.SubprocessError) as error:
        if isinstance(error, RuntimeError):
            print(f"Проверка эфира: {error}", file=sys.stderr)
        else:
            print(f"Проверка эфира: {type(error).__name__}", file=sys.stderr)
        sys.exit(1)
