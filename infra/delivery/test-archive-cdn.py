"""Проверка smoke-archive-cdn.py без сети, реальных ключей и ожидания TTL."""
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
URL = CDN + "/md5(aaaaaaaaaaaaaaaaaaaaaa,1800000030)/vod/v1/b1/ImEi/download.mp4"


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

    @patch.object(smoke.time, "sleep")
    @patch.object(smoke.time, "time", return_value=1800000000)
    def test_rejects_bad_unsigned_expired_tokens_on_both_ranges(self, _, sleep):
        self.probe.size = 50
        headers = {"Access-Control-Allow-Origin": SITE, "Cache-Control": "private, no-store"}
        self.reply.side_effect = [
            response(204, **headers, **{"Access-Control-Allow-Headers": "Range", "Access-Control-Allow-Methods": "GET"}),
            response(200, **headers, **{"Content-Length": "50"}),
            *(response(code, **headers) for code in (403, 403, 410, 410, 403, 403)),
        ]
        output = StringIO()
        with redirect_stdout(output):
            self.probe.guards(URL, [(0, 1), (12, 14)])
        sleep.assert_called_once_with(32)
        self.assertEqual(self.reply.call_count, 8)
        self.assertNotIn("md5(", output.getvalue())


if __name__ == "__main__":
    unittest.main()
