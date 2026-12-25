"""Проверка smoke-archive-cdn.py без сети и реальных ключей."""
import importlib.util
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location("smoke", Path(__file__).with_name("smoke-archive-cdn.py"))
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)
SITE = "https://site.test"
CDN = "https://cdn.test"
MASTER = "/api/v1/public/orgs/club/broadcasts/b1/recording/hls/master.m3u8"
URL = CDN + "/vod/v1/b1/ImEi/0-2/" + "a" * 43 + ".m4s"


def response(status, **headers):
    item = Mock(status=status)
    item.getheader.side_effect = headers.get
    return item


class ArchiveProbeTest(unittest.TestCase):
    def setUp(self):
        self.probe = smoke.Probe(MASTER, SITE, CDN, True)
        self.client = patch.object(smoke.http.client, "HTTPSConnection").start()
        self.addCleanup(patch.stopall)
        self.reply = self.client.return_value.getresponse

    def test_ranges(self):
        vod = ('#EXT-X-MAP:URI="download.mp4",BYTERANGE="1200@0"\n'
               '#EXT-X-BYTERANGE:123@1200\ndownload.mp4\n'
               '#EXT-X-BYTERANGE:100@3000000000\ndownload.mp4\n#EXT-X-ENDLIST\n')
        ranges = smoke.samples(vod)
        self.assertEqual(ranges["init"], (0, 1199))
        self.assertEqual(ranges["first"], (1200, 1322))
        self.assertEqual(ranges["last"], (3000000000, 3000000099))
        self.assertEqual(ranges["block"], (1048544, 1048607))
        self.assertGreater(ranges["large"][0], 2**31)
        with self.assertRaises(smoke.CheckError):
            smoke.samples(vod.replace("download.mp4", "../download.mp4"))

    def test_unexpected_hosts_and_private_paths(self):
        for url in (MASTER + "?key=hidden", MASTER.replace("/broadcasts", "/private/k/broadcasts"),
                    "https://other.test" + MASTER):
            with self.assertRaises(smoke.CheckError):
                smoke.Probe(url, SITE, CDN, True)
        self.client.assert_not_called()
        for target in ("https://cdn.test.other/hidden", "https://cdn.test@other.test/hidden", "http://cdn.test"):
            self.reply.return_value = response(302, Location=target)
            with self.assertRaises(smoke.CheckError) as error:
                self.probe.read("init", (0, 1))
            self.assertNotIn("hidden", str(error.exception))
        self.assertEqual(self.client.call_count, 3)

    def test_does_not_read_full_mp4(self):
        for status in (200, 206):
            item = response(status, **{"Content-Length": "3000000000"})
            self.reply.return_value = item
            with self.assertRaises(smoke.CheckError):
                self.probe.request(URL, [206], length=3)
            item.read.assert_not_called()

    def test_fragment_structure_matches_original(self):
        original = ('#EXT-X-MAP:URI="download.mp4",BYTERANGE="3@0"\n'
                    '#EXTINF:6.000,\n#EXT-X-BYTERANGE:10@3000000000\ndownload.mp4\n#EXT-X-ENDLIST\n')
        media = URL.replace("/0-2/", "/3000000000-3000000009/")
        playlist = f'#EXT-X-MAP:URI="{URL}"\n#EXTINF:6.000,\n{media}\n#EXT-X-ENDLIST\n'
        self.assertEqual(self.probe.fragments(playlist, original)["first"], (media, 10))
        for source, change in [(CDN, "https://other.invalid"), ("3000000009", "3000000008"),
                               ("/b1/", "/b2/"), ("6.000", "6.001"), (media, media.replace("ImEi", "ImJi"))]:
            with self.assertRaises(smoke.CheckError):
                self.probe.fragments(playlist.replace(source, change), original)
        self.client.assert_not_called()

    def test_rejects_bad_and_unsigned_fragments(self):
        self.reply.side_effect = [response(404, **{"Cache-Control": "no-store"}) for _ in range(2)]
        output = StringIO()
        with redirect_stdout(output):
            self.probe.guards(URL)
        self.assertEqual(self.reply.call_count, 2)
        self.assertNotIn("a" * 43, output.getvalue())

    def test_does_not_accept_cached_errors(self):
        self.reply.return_value = response(404, **{"Cache-Control": "public"})
        with self.assertRaises(smoke.CheckError):
            self.probe.guards(URL)


if __name__ == "__main__":
    unittest.main()
