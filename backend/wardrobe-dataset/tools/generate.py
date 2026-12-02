"""Generates the planned garment images that don't exist yet, with the configured OpenAI image model.

    python tools/generate.py --dry-run                      # what would be made, and the estimated cost
    python tools/generate.py --limit 6 --max-usd 0.50       # a pilot
    python tools/generate.py --collection male/warm --max-usd 3
    python tools/generate.py --ids M_WARM_006 --force       # regenerate one on purpose

Cost control (the brief, section 9):
  - an item whose image exists is never regenerated (unless --force names it: then the API is called again, since
    the cached image is the one being replaced);
  - raw images are cached under cache/raw by a hash of model + settings + prompt, so re-encoding or rebuilding
    never pays twice;
  - --dry-run estimates the cost first; --max-usd stops the run before it would pass the cap;
  - failures retry at most --retries times, only when retrying can help (rate limits, server errors, timeouts);
  - every API call is appended to logs/generation.jsonl (item, status, tokens, cost, time; never the API key).
Each new image gets a perceptual hash (near-duplicates are marked when the catalogue is built) and is saved as a
small WebP plus a thumbnail.

The API key comes from OPENAI_API_KEY, or from --env-file (e.g. ../backend/.env). It is never printed or logged.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from common import LOGS, PLAN, ROOT, dhash, dominant_colour, hex_to_lab, delta_e00, load_json, save_webp, sha256_file, write_json

REGISTRY = ROOT / "catalogue" / "generated.json"  # item_id -> how its image was made
CACHE = ROOT / "cache" / "raw"
IMAGE_PX, THUMB_PX, WEBP_QUALITY = 768, 256, 82

# USD per 1M tokens, as the Kyra backend uses them (backend/src/lib/usage.js, checked there 6 Nov 2026).
PRICES = {"gpt-image-1.5": {"textInput": 5.0, "imageOutput": 32.0}}
# Image output tokens per 1024x1024 image by quality: the published gpt-image figures. Only for the estimate:
# real usage from the API replaces it once logs/generation.jsonl has successful calls.
OUTPUT_TOKENS = {"low": 272, "medium": 1056, "high": 4160}
RETRYABLE = {408, 409, 429, 500, 502, 503, 504}


def out_of_credits(code: int, detail: str, error_code: str = "") -> bool:
    """A 429 that no retry can fix: the account has no credits or quota left. The whole run stops."""
    text = f"{error_code} {detail}".lower()
    return code == 429 and any(word in text for word in ("insufficient_quota", "no credits", "quota", "billing"))

lock = threading.Lock()


def read_env_file(path: str) -> dict:
    values = {}
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def log(entry: dict):
    LOGS.mkdir(parents=True, exist_ok=True)
    with lock, open(LOGS / "generation.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps({"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), **entry}) + "\n")


def measured_cost_per_image(model: str, quality: str) -> float | None:
    """Average real cost of successful calls with these settings, from the log."""
    path = LOGS / "generation.jsonl"
    if not path.exists():
        return None
    costs = []
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if e.get("status") == "ok" and e.get("model") == model and e.get("quality") == quality and e.get("usd") is not None:
            costs.append(e["usd"])
    return sum(costs) / len(costs) if costs else None


def estimate_cost(model: str, quality: str, prompt: str) -> float:
    price = PRICES.get(model)
    if not price:
        return float("nan")
    return (len(prompt) / 4 * price["textInput"] + OUTPUT_TOKENS[quality] * price["imageOutput"]) / 1e6


def cost_from_usage(model: str, usage: dict | None) -> float | None:
    price = PRICES.get(model)
    if not price or not usage:
        return None
    details = usage.get("input_tokens_details") or {}
    text_in = details.get("text_tokens", usage.get("input_tokens", 0))
    out = usage.get("output_tokens", 0)
    return round((text_in * price["textInput"] + out * price["imageOutput"]) / 1e6, 6)


def cache_key(model: str, quality: str, prompt: str) -> str:
    return hashlib.sha256(f"{model}|{quality}|1024x1024|transparent|{prompt}".encode()).hexdigest()[:32]


def call_api(base_url: str, api_key: str, model: str, quality: str, prompt: str, timeout: int) -> tuple[bytes, dict | None]:
    body = json.dumps({"model": model, "prompt": prompt, "size": "1024x1024", "n": 1, "quality": quality, "background": "transparent"}).encode()
    request = urllib.request.Request(f"{base_url}/images/generations", data=body, method="POST",
                                     headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        payload = json.loads(response.read())
    data = (payload.get("data") or [{}])[0]
    if not data.get("b64_json"):
        raise RuntimeError("the API returned no image")
    return base64.b64decode(data["b64_json"]), payload.get("usage")


def process(item: dict, png: bytes, registry: dict, meta: dict) -> dict:
    from PIL import Image

    image = Image.open(io.BytesIO(png))
    image.load()
    out, thumb = ROOT / item["image_path"], ROOT / item["thumb_path"]
    width, height = save_webp(image, out, IMAGE_PX, WEBP_QUALITY)
    save_webp(image, thumb, THUMB_PX, 75)
    phash = dhash(image)
    measured = dominant_colour(image)
    colour_error = round(delta_e00(hex_to_lab(measured), hex_to_lab(item["primary_color"])), 1)
    return {
        **meta,
        "sha256": sha256_file(out),
        "phash": phash,
        "width": width,
        "height": height,
        "bytes": out.stat().st_size,
        "thumb_bytes": thumb.stat().st_size,
        "measured_color": measured,
        "color_error_de00": colour_error,
    }


def generate_one(item: dict, args, api_key: str, registry: dict, spent: dict) -> str:
    key = cache_key(args.model, args.quality, item["prompt"])
    cached = CACHE / f"{key}.png"
    meta = {"model": args.model, "quality": args.quality, "cache_key": key}
    if cached.exists() and not getattr(args, "force", False):
        png = cached.read_bytes()
        meta.update({"generated_at": registry.get(item["item_id"], {}).get("generated_at"), "usd": 0.0, "from_cache": True})
        log({"item_id": item["item_id"], "status": "cache", "model": args.model, "quality": args.quality, "usd": 0.0})
    else:
        with lock:
            if spent.get("stop"):
                return f"skipped ({spent['stop']})"
            estimate = spent["per_image"]
            if spent["usd"] + estimate > args.max_usd:
                return "skipped (spending cap)"
            spent["usd"] += estimate  # reserved; corrected with the real cost below
        png = None
        for attempt in range(1, args.retries + 2):
            started = time.time()
            try:
                png, usage = call_api(args.base_url, api_key, args.model, args.quality, item["prompt"], args.timeout)
                usd = cost_from_usage(args.model, usage)
                with lock:
                    spent["usd"] += (usd if usd is not None else estimate) - estimate
                log({"item_id": item["item_id"], "status": "ok", "attempt": attempt, "model": args.model, "quality": args.quality,
                     "usage": usage, "usd": usd, "seconds": round(time.time() - started, 1)})
                meta.update({"generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "usd": usd})
                break
            except urllib.error.HTTPError as error:
                detail, error_code = "", ""
                try:
                    body = json.loads(error.read() or b"{}").get("error", {})
                    detail, error_code = str(body.get("message", ""))[:200], str(body.get("code") or body.get("type") or "")
                except ValueError:
                    pass
                log({"item_id": item["item_id"], "status": "error", "attempt": attempt, "model": args.model, "http": error.code, "error": detail})
                if out_of_credits(error.code, detail, error_code):
                    with lock:
                        spent["usd"] -= estimate
                        spent["stop"] = "the API account is out of credits"
                    return "failed (the API account is out of credits: run stopped)"
                if error.code not in RETRYABLE or attempt > args.retries:
                    with lock:
                        spent["usd"] -= estimate
                    return f"failed ({error.code}: {detail or 'error'})"
            except (urllib.error.URLError, TimeoutError, RuntimeError, OSError) as error:
                log({"item_id": item["item_id"], "status": "error", "attempt": attempt, "model": args.model, "error": str(error)[:200]})
                if attempt > args.retries:
                    with lock:
                        spent["usd"] -= estimate
                    return f"failed ({error})"
            time.sleep(min(30, 2 ** attempt))
        CACHE.mkdir(parents=True, exist_ok=True)
        cached.write_bytes(png)
    record = process(item, png, registry, meta)
    with lock:
        registry[item["item_id"]] = record
        write_json(REGISTRY, registry)
    return f"ok, {record['bytes'] // 1024} KB, colour off by ΔE {record['color_error_de00']}"


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--dry-run", action="store_true", help="show what would be generated and the estimated cost; spend nothing")
    p.add_argument("--collection", action="append", default=[], help="gender/palette, e.g. male/warm (repeatable)")
    p.add_argument("--category", action="append", default=[], help="only these categories (repeatable)")
    p.add_argument("--ids", nargs="*", default=[], help="only these item ids")
    p.add_argument("--limit", type=int, default=0, help="at most this many images this run")
    p.add_argument("--spread", action="store_true", help="with --limit: take items round-robin across the collections")
    p.add_argument("--force", action="store_true", help="regenerate the --ids given even if their images exist")
    p.add_argument("--max-usd", type=float, default=1.0, help="stop before this run's spending would pass this (default 1.00)")
    p.add_argument("--quality", choices=["low", "medium", "high"], default="medium")
    p.add_argument("--workers", type=int, default=3, help="parallel API calls (default 3)")
    p.add_argument("--retries", type=int, default=2)
    p.add_argument("--timeout", type=int, default=180, help="seconds per API call")
    p.add_argument("--env-file", help="read OPENAI_API_KEY / OPENAI_IMAGE_MODEL / OPENAI_BASE_URL from this file")
    args = p.parse_args()

    env = dict(os.environ)
    if args.env_file:
        env.update(read_env_file(args.env_file))
    args.model = env.get("OPENAI_IMAGE_MODEL") or "gpt-image-1.5"
    args.base_url = (env.get("OPENAI_BASE_URL") or "https://api.openai.com/v1").rstrip("/")
    api_key = env.get("OPENAI_API_KEY", "")

    items = load_json(PLAN)["items"]
    registry = load_json(REGISTRY) if REGISTRY.exists() else {}
    if args.collection:
        wanted = {tuple(c.split("/")) for c in args.collection}
        items = [i for i in items if (i["gender_category"], i["undertone_palette"]) in wanted]
    if args.category:
        items = [i for i in items if i["category"] in args.category]
    if args.ids:
        items = [i for i in items if i["item_id"] in args.ids]
    exists = lambda i: (ROOT / i["image_path"]).exists()
    todo = [i for i in items if not exists(i) or (args.force and i["item_id"] in args.ids)]
    missing = len(todo)
    if args.spread:
        groups = {}
        for i in todo:
            groups.setdefault((i["gender_category"], i["undertone_palette"]), []).append(i)
        todo = [g[n] for n in range(max(map(len, groups.values()), default=0)) for g in groups.values() if n < len(g)]
    if args.limit:
        todo = todo[: args.limit]
    cached = sum(1 for i in todo if (CACHE / f"{cache_key(args.model, args.quality, i['prompt'])}.png").exists())
    paid = len(todo) - cached

    measured = measured_cost_per_image(args.model, args.quality)
    per_image = measured if measured is not None else (estimate_cost(args.model, args.quality, todo[0]["prompt"]) if todo else 0.0)
    basis = "measured from earlier calls" if measured is not None else "estimated from published token counts"
    print(f"Model {args.model}, quality {args.quality}. {len(items)} items selected, {len(items) - missing} already have images, {missing} missing.")
    print(f"To make this run: {len(todo)} ({cached} from cache, free; {paid} new API calls).")
    print(f"Estimated cost: ${paid * per_image:.2f} (${per_image:.4f} per image, {basis}). Cap this run: ${args.max_usd:.2f}.")
    if args.dry_run or not todo:
        return
    if paid and not api_key:
        sys.exit("No OPENAI_API_KEY (set it, or pass --env-file ../backend/.env).")

    spent = {"usd": 0.0, "per_image": per_image}
    results = {}
    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futures = {pool.submit(generate_one, item, args, api_key, registry, spent): item["item_id"] for item in todo}
        for future, item_id in futures.items():
            try:
                results[item_id] = future.result()
            except Exception as error:  # one bad image must not stop the batch
                results[item_id] = f"failed ({error})"
                log({"item_id": item_id, "status": "error", "error": str(error)[:200]})
            print(f"  {item_id}: {results[item_id]}", flush=True)
    ok = sum(1 for r in results.values() if r.startswith("ok"))
    print(f"Done: {ok} of {len(todo)} made. This run spent about ${spent['usd']:.2f}.")
    if spent.get("stop"):
        print(f"Stopped early: {spent['stop']}. Add credits, then run the same command again: finished images are skipped.")


if __name__ == "__main__":
    main()
