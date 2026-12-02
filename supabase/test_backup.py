"""Tests for kyra-backup.py against a stand-in Supabase.  Run: python3 -m unittest supabase/test_backup.py"""
import importlib.util
import json
import os
import re
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

os.environ["no_proxy"] = "127.0.0.1,localhost"
spec = importlib.util.spec_from_file_location("kb", Path(__file__).with_name("kyra-backup.py"))
kb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(kb)

DAY = "2026-11-17"
START, END = kb.day_bounds(DAY)


class Fake(BaseHTTPRequestHandler):
    store = None

    def log_message(self, *a):
        pass

    def send(self, code, body=b"", ctype="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.end_headers()
        self.wfile.write(body)

    def authed(self):
        if self.headers.get("apikey") != "sb_secret_test":
            self.send(401, b'{"message":"no"}')
            return False
        return True

    def do_GET(self):
        if not self.authed():
            return
        u = urlparse(self.path)
        s = self.store
        if u.path == "/rest/v1/kyra_visits":
            f = parse_qs(u.query)["or"][0]
            lo, hi = re.findall(r"started_at\.gte\.([^,)]+)", f)[0], re.findall(r"started_at\.lt\.([^,)]+)", f)[0]
            lo, hi = datetime.fromisoformat(lo.replace(" ", "+")), datetime.fromisoformat(hi.replace(" ", "+"))
            rows = [r for r in s["rows"] if r.get("started_at") and lo <= datetime.fromisoformat(r["started_at"]) < hi]
            return self.send(200, json.dumps(rows).encode())
        m = re.match(r"/storage/v1/object/info/([^/]+)/(.+)", u.path)
        if m:
            blob = s["files"].get((m[1], unquote(m[2])))
            return self.send(404) if blob is None else self.send(200, json.dumps({"size": s["lie"] or len(blob)}).encode())
        m = re.match(r"/storage/v1/object/([^/]+)/(.+)", u.path)
        if m:
            blob = s["files"].get((m[1], unquote(m[2])))
            return self.send(404, b'{"message":"not found"}') if blob is None else self.send(200, blob, "image/jpeg")
        self.send(404)

    def do_DELETE(self):
        if not self.authed():
            return
        u = urlparse(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        s = self.store
        if u.path == "/rest/v1/kyra_visits":
            ids = parse_qs(u.query)["id"][0][4:-1].split(",")
            s["rows"] = [r for r in s["rows"] if r["id"] not in ids]
            return self.send(204)
        m = re.match(r"/storage/v1/object/([^/]+)$", u.path)
        if m:
            for name in json.loads(self.rfile.read(n))["prefixes"]:
                s["files"].pop((m[1], name), None)
            return self.send(200, b"[]")
        self.send(404)


class BackupTest(unittest.TestCase):
    def setUp(self):
        mid = START + timedelta(hours=5)
        self.store = {
            "lie": None,
            "rows": [
                {"id": "a1", "started_at": mid.isoformat(), "mst": 5, "measurements": {"waist": 80}, "input_photo": "kyra-input/a1.jpg", "tryon_photo": "kyra-tryon/a1.png"},
                {"id": "b2", "started_at": (mid + timedelta(hours=1)).isoformat(), "mst": None, "measurements": None, "input_photo": "kyra-input/b2.jpg", "tryon_photo": None},
                {"id": "old", "started_at": (START - timedelta(hours=3)).isoformat(), "input_photo": None, "tryon_photo": None},
            ],
            "files": {("kyra-input", "a1.jpg"): b"x" * 5000, ("kyra-tryon", "a1.png"): b"y" * 7000, ("kyra-input", "b2.jpg"): b"z" * 100},
        }
        Fake.store = self.store
        self.server = HTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.client = kb.Supabase(f"http://127.0.0.1:{self.server.server_port}", "sb_secret_test")
        self.out = tempfile.mkdtemp()

    def tearDown(self):
        self.server.shutdown()

    def run_main(self, *args):
        return kb.main(["--date", DAY, "--out", self.out, *args], client=self.client)

    def test_download_only_keeps_supabase_untouched(self):
        self.assertEqual(self.run_main(), 0)
        folder = Path(self.out) / DAY
        self.assertEqual((folder / "input" / "a1.jpg").read_bytes(), b"x" * 5000)
        self.assertEqual((folder / "tryon" / "a1.png").read_bytes(), b"y" * 7000)
        self.assertEqual([r["id"] for r in json.loads((folder / "visits.json").read_text())], ["a1", "b2"])
        csv_text = (folder / "visits.csv").read_text(encoding="utf-8-sig")
        self.assertIn('{"waist": 80}', csv_text.replace('""', '"'))
        self.assertEqual(len(self.store["rows"]), 3)
        self.assertEqual(len(self.store["files"]), 3)

    def test_delete_removes_only_that_day(self):
        self.assertEqual(self.run_main("--delete", "--yes"), 0)
        self.assertEqual([r["id"] for r in self.store["rows"]], ["old"])
        self.assertEqual(self.store["files"], {})

    def test_nothing_deleted_when_a_photo_is_missing(self):
        del self.store["files"][("kyra-tryon", "a1.png")]
        self.assertEqual(self.run_main("--delete", "--yes"), 1)
        self.assertEqual(len(self.store["rows"]), 3)
        self.assertEqual(len(self.store["files"]), 2)

    def test_nothing_deleted_when_sizes_disagree(self):
        self.store["lie"] = 1
        self.assertEqual(self.run_main("--delete", "--yes"), 1)
        self.assertEqual(len(self.store["rows"]), 3)

    def test_wrong_key_stops(self):
        bad = kb.Supabase(self.client.url, "sb_secret_wrong")
        with self.assertRaises(SystemExit):
            kb.main(["--date", DAY, "--out", self.out], client=bad)

    def test_empty_day(self):
        self.assertEqual(kb.main(["--date", "2026-01-01", "--out", self.out], client=self.client), 0)


if __name__ == "__main__":
    unittest.main()
