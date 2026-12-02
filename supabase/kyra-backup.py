#!/usr/bin/env python3
"""KYRA daily backup: copy one day of visits from Supabase to THIS computer, then (only if you say so) delete that day
from Supabase. Run it on any laptop/PC with Python 3.8+, nothing to install. NOT on the Jetson.

  python3 kyra-backup.py                       yesterday (this computer's calendar day): download + check, deletes nothing
  python3 kyra-backup.py --date 2026-11-17     a chosen day
  python3 kyra-backup.py --delete              after everything is downloaded AND checked, ask "delete from Supabase?"
  python3 kyra-backup.py --out D:\\KyraBackups  where to save (default: a KyraBackups folder in your home folder)

It asks for the Supabase address and the secret key the first time (or reads SUPABASE_URL / SUPABASE_SECRET_KEY).
Each day gets its own folder:  <out>/<date>/  visits.csv  visits.json  input/<id>.jpg  tryon/<id>.<ext>
Nothing is deleted unless every row was saved and every photo it names was downloaded and has the right size.
"""
import argparse
import csv
import getpass
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

TABLE = "kyra_visits"
BUCKETS = (("input_photo", "kyra-input", "input"), ("tryon_photo", "kyra-tryon", "tryon"))


class Supabase:
    def __init__(self, url, key, timeout=60):
        self.url = url.rstrip("/")
        self.timeout = timeout
        self.headers = {"apikey": key}
        if key.startswith("eyJ"):  # the old JWT-style keys also go in Authorization; sb_secret_ keys never do
            self.headers["Authorization"] = f"Bearer {key}"

    def call(self, method, path, body=None, extra=None):
        data = json.dumps(body).encode() if body is not None else None
        headers = {**self.headers, **(extra or {})}
        if data is not None:
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(self.url + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            detail = error.read()[:300].decode("utf-8", "replace")
            raise RuntimeError(f"{method} {path.split('?')[0]} failed: {error.code} {detail}") from None
        except urllib.error.URLError as error:
            raise RuntimeError(f"Can't reach Supabase ({error.reason}). Check the internet and the address.") from None

    def rows(self, start, end):
        """Every visit that started (or, if it has no start time, was saved) in [start, end), oldest first."""
        s, e = start.isoformat(), end.isoformat()
        flt = f"(and(started_at.gte.{s},started_at.lt.{e}),and(started_at.is.null,saved_at.gte.{s},saved_at.lt.{e}))"
        found, offset = [], 0
        while True:
            query = urllib.parse.urlencode({"select": "*", "or": flt, "order": "started_at.asc.nullsfirst,id.asc", "limit": 500, "offset": offset})
            page = json.loads(self.call("GET", f"/rest/v1/{TABLE}?{query}") or b"[]")
            found += page
            if len(page) < 500:
                return found
            offset += 500

    def download(self, bucket, name):
        return self.call("GET", f"/storage/v1/object/{bucket}/{urllib.parse.quote(name)}")

    def object_size(self, bucket, name):
        """Size in bytes the bucket holds for a file (the check that the download is complete)."""
        request = urllib.request.Request(f"{self.url}/storage/v1/object/info/{bucket}/{urllib.parse.quote(name)}", headers=self.headers)
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                info = json.loads(response.read())
        except Exception:
            return None
        size = info.get("size") or (info.get("metadata") or {}).get("size")
        return int(size) if size is not None else None

    def delete_files(self, bucket, names):
        if names:
            self.call("DELETE", f"/storage/v1/object/{bucket}", {"prefixes": names})

    def delete_rows(self, ids):
        for i in range(0, len(ids), 50):
            chunk = ",".join(ids[i:i + 50])
            self.call("DELETE", f"/rest/v1/{TABLE}?id=in.({chunk})")


def day_bounds(day):
    """This computer's calendar day as two UTC moments."""
    start = datetime.strptime(day, "%Y-%m-%d").astimezone()  # local midnight
    return start.astimezone(timezone.utc), (start + timedelta(days=1)).astimezone(timezone.utc)


def photo_name(path_value):
    return os.path.basename(str(path_value)) if path_value else ""


def write_tables(folder, rows):
    (folder / "visits.json").write_text(json.dumps(rows, indent=2, ensure_ascii=False), encoding="utf-8")
    columns = []
    for row in rows:
        columns += [c for c in row if c not in columns]
    with open(folder / "visits.csv", "w", newline="", encoding="utf-8-sig") as handle:  # utf-8-sig: Excel opens it right
        writer = csv.writer(handle)
        writer.writerow(columns)
        for row in rows:
            writer.writerow([json.dumps(row.get(c), ensure_ascii=False) if isinstance(row.get(c), (dict, list)) else row.get(c, "") for c in columns])


def backup(client, day, out, say=print):
    """Download one day. Returns (folder, ids, {bucket: [names]}, problems)."""
    start, end = day_bounds(day)
    rows = client.rows(start, end)
    folder = Path(out).expanduser() / day
    folder.mkdir(parents=True, exist_ok=True)
    say(f"{len(rows)} visit(s) found for {day}.")
    problems, names = [], {bucket: [] for _, bucket, _ in BUCKETS}
    for column, bucket, sub in BUCKETS:
        (folder / sub).mkdir(exist_ok=True)
        for row in rows:
            name = photo_name(row.get(column))
            if not name:
                continue
            target = folder / sub / name
            try:
                blob = client.download(bucket, name)
                target.write_bytes(blob)
                expected = client.object_size(bucket, name)
                if len(blob) == 0 or target.stat().st_size != len(blob) or (expected is not None and expected != len(blob)):
                    problems.append(f"{bucket}/{name}: size doesn't match")
                else:
                    names[bucket].append(name)
                    say(f"  saved {sub}/{name} ({len(blob) // 1024} KB)")
            except RuntimeError as error:
                problems.append(f"{bucket}/{name}: {error}")
    write_tables(folder, rows)
    saved = json.loads((folder / "visits.json").read_text(encoding="utf-8"))
    if len(saved) != len(rows):
        problems.append("visits.json doesn't hold every row")
    return folder, [str(r["id"]) for r in rows], names, problems


def main(argv=None, client=None):
    parser = argparse.ArgumentParser(description="Save a day of KYRA visits from Supabase on this computer.")
    parser.add_argument("--date", help="the day, YYYY-MM-DD (default: yesterday)")
    parser.add_argument("--out", default=str(Path.home() / "KyraBackups"), help="where to save")
    parser.add_argument("--delete", action="store_true", help="after a clean download, offer to delete that day from Supabase")
    parser.add_argument("--yes", action="store_true", help="with --delete: don't ask (for people who know what this does)")
    args = parser.parse_args(argv)
    day = args.date or (datetime.now().astimezone() - timedelta(days=1)).strftime("%Y-%m-%d")
    try:
        datetime.strptime(day, "%Y-%m-%d")
    except ValueError:
        sys.exit("The date must look like 2026-11-17.")
    if client is None:
        url = os.environ.get("SUPABASE_URL") or input("Supabase address (https://xxxx.supabase.co): ").strip()
        key = os.environ.get("SUPABASE_SECRET_KEY") or getpass.getpass("Supabase secret key (typing is hidden): ").strip()
        client = Supabase(url, key)
    try:
        folder, ids, names, problems = backup(client, day, args.out)
    except RuntimeError as error:
        sys.exit(f"Stopped: {error}")
    if not ids:
        print("Nothing to save or delete for that day.")
        return 0
    if problems:
        print("\nSOMETHING DID NOT COPY. Nothing was deleted from Supabase:")
        for problem in problems:
            print("  -", problem)
        return 1
    print(f"\nAll {len(ids)} visit(s) and {sum(len(v) for v in names.values())} photo(s) are saved in:\n  {folder}")
    if not args.delete:
        print("Nothing was deleted from Supabase. To delete this day there, run again with --delete.")
        return 0
    if not args.yes and input(f"\nDelete these {len(ids)} visit(s) and their photos from Supabase? Type yes: ").strip().lower() != "yes":
        print("Not deleted.")
        return 0
    try:
        for _, bucket, _ in BUCKETS:
            client.delete_files(bucket, names[bucket])
        client.delete_rows(ids)
    except RuntimeError as error:
        sys.exit(f"Stopped while deleting: {error}. What was saved on this computer is safe.")
    print("Deleted from Supabase. The only copy now is on this computer: copy the folder somewhere safe too.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
