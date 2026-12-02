"""Tests for the dataset tools. No network, no spending: the image API is replaced by a fake.

    python -m pytest tests -q
"""

import base64
import io
import json
import sys
import urllib.error
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))

import common  # noqa: E402
import generate  # noqa: E402
import plan_items  # noqa: E402

MST = common.load_json(common.CONFIG / "mst.json")
SHADE = {s["mst"]: s["hex"] for s in MST["shades"]}
RULES = common.load_json(common.CONFIG / "fit_rules.json")
PALETTES = common.load_json(common.CONFIG / "palettes.json")


def test_ciede2000_matches_the_reference_data():
    # Sharma, Wu & Dalal (2005), test pair 1.
    assert common.delta_e00((50.0, 2.6772, -79.7751), (50.0, 0.0, -82.7485)) == pytest.approx(2.0425, abs=1e-4)
    assert common.delta_e00((50.0, 0.0, 0.0), (50.0, 0.0, 0.0)) == 0


def test_skin_rule_rules_out_colours_that_wash_out_and_ranks_the_rest():
    beige = "#D8BF98"  # close to MST 5 and muted
    assert common.mst_score(beige, SHADE[5]) < 0.3
    assert common.mst_score("#1F4E9E", SHADE[5]) > 0.8, "a saturated colour stands apart"
    assert common.mst_score("#FAFAFA", SHADE[10]) > 0.9, "white on the deepest skin: strong contrast"
    assert common.mst_score("#FAFAFA", SHADE[1]) < MST["recommend_threshold"], "stark white on the fairest skin: little contrast"
    scores, recommended = common.mst_profile("#1F4E9E", MST["shades"], MST["recommend_threshold"])
    assert set(scores) == {str(i) for i in range(1, 11)} and recommended == list(range(1, 11))


def test_every_palette_colour_is_compatible_with_its_own_palette():
    for name, palette in PALETTES["palettes"].items():
        for colour in palette["colours"]:
            assert name in common.compatible_palettes(colour["hex"], PALETTES["palettes"], PALETTES["max_delta_e"]), colour


def test_fit_rules_recommend_baggy_slim_and_regular_where_they_suit():
    assert "broad" not in common.fit_recommended_for("skinny", RULES)["build"], "skinny fits are avoided for a broad build"
    baggy = common.fit_recommended_for("baggy", RULES)
    assert "tall" in baggy["height"] and "add" in baggy["goals"] and "petite" not in baggy["height"]
    slim = common.fit_recommended_for("slim", RULES)
    assert "petite" in slim["height"] and "reduce" in slim["goals"] and "broad" not in slim["build"]
    regular = common.fit_recommended_for("regular", RULES)
    assert set(regular["build"]) == {"slim", "medium", "broad"}, "regular suits every build"
    assert common.fit_recommended_for(None, RULES) == {"build": [], "height": [], "goals": []}


def test_the_plan_is_stable_items_in_six_collections_with_a_richer_womens_range():
    a, b = plan_items.plan(), plan_items.plan()
    assert a == b, "deterministic: the same ids every run"
    assert len(a) == 405 and len({i["item_id"] for i in a}) == 405
    from collections import Counter
    counts = Counter((i["gender_category"], i["undertone_palette"]) for i in a)
    assert {k: v for k, v in counts.items()} == {(g, p): (50 if g == "male" else 85) for g in ("male", "female") for p in ("warm", "cool", "neutral")}
    vocabulary = {f for fits in RULES["vocabulary"].values() for f in fits}
    for item in a:
        assert item["primary_color"] in item["prompt"] and "no text" in item["prompt"] and "no logo" in item["prompt"]
        assert item["fit"] is None or item["fit"] in vocabulary, item
        assert item["image_path"] == f"wardrobe/{item['gender_category']}/{item['undertone_palette']}/{item['item_id']}.webp"


def test_cost_from_reported_usage():
    usage = {"input_tokens": 120, "input_tokens_details": {"text_tokens": 120}, "output_tokens": 1056}
    assert generate.cost_from_usage("gpt-image-1.5", usage) == pytest.approx((120 * 5 + 1056 * 32) / 1e6)
    assert generate.cost_from_usage("unknown-model", usage) is None


# ---------- generation with a fake API ----------

def png_bytes(colour=(31, 78, 158)):
    from PIL import Image
    im = Image.new("RGBA", (64, 96), (0, 0, 0, 0))
    for x in range(12, 52):
        for y in range(10, 86):
            im.putpixel((x, y), (*colour, 255))
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


@pytest.fixture()
def sandbox(tmp_path, monkeypatch):
    monkeypatch.setattr(generate, "ROOT", tmp_path)
    monkeypatch.setattr(generate, "REGISTRY", tmp_path / "catalogue" / "generated.json")
    monkeypatch.setattr(generate, "CACHE", tmp_path / "cache" / "raw")
    monkeypatch.setattr(generate, "LOGS", tmp_path / "logs")
    monkeypatch.setattr(generate.time, "sleep", lambda s: None)
    item = dict(plan_items.plan()[0])
    args = type("Args", (), {"model": "gpt-image-1.5", "quality": "medium", "retries": 2, "timeout": 5, "max_usd": 1.0, "base_url": "x"})()
    return tmp_path, item, args


def test_an_image_is_made_once_saved_small_and_logged(sandbox, monkeypatch):
    root, item, args = sandbox
    calls = []

    def fake(*a, **k):
        calls.append(1)
        return png_bytes(), {"input_tokens": 100, "output_tokens": 1000}

    monkeypatch.setattr(generate, "call_api", fake)
    registry, spent = {}, {"usd": 0.0, "per_image": 0.04}
    assert generate.generate_one(item, args, "key", registry, spent).startswith("ok")
    assert (root / item["image_path"]).exists() and (root / item["thumb_path"]).exists()
    record = registry[item["item_id"]]
    assert record["measured_color"].startswith("#") and record["bytes"] > 0 and record["usd"] == pytest.approx(0.0325)
    assert spent["usd"] == pytest.approx(0.0325)
    log = [json.loads(line) for line in (root / "logs" / "generation.jsonl").read_text().splitlines()]
    assert log[-1]["status"] == "ok" and "key" not in json.dumps(log), "the API key never reaches the log"
    # The same prompt again (e.g. after deleting the WebP): from the cache, no API call.
    (root / item["image_path"]).unlink()
    assert generate.generate_one(item, args, "key", registry, spent).startswith("ok")
    assert len(calls) == 1


def http_error(code):
    return urllib.error.HTTPError("url", code, "err", {}, io.BytesIO(b'{"error":{"message":"nope"}}'))


def test_rate_limits_are_retried_but_a_refusal_is_not(sandbox, monkeypatch):
    root, item, args = sandbox
    attempts = []

    def flaky(*a, **k):
        attempts.append(1)
        if len(attempts) < 3:
            raise http_error(429)
        return png_bytes(), None

    monkeypatch.setattr(generate, "call_api", flaky)
    assert generate.generate_one(item, args, "key", {}, {"usd": 0.0, "per_image": 0.04}).startswith("ok")
    assert len(attempts) == 3

    refused = []
    monkeypatch.setattr(generate, "call_api", lambda *a, **k: refused.append(1) or (_ for _ in ()).throw(http_error(400)))
    other = dict(plan_items.plan()[1])
    spent = {"usd": 0.0, "per_image": 0.04}
    assert generate.generate_one(other, args, "key", {}, spent).startswith("failed (400")
    assert len(refused) == 1 and spent["usd"] == 0, "no retry, and nothing counted as spent"


def test_the_spending_cap_stops_new_calls(sandbox, monkeypatch):
    root, item, args = sandbox
    args.max_usd = 0.05
    monkeypatch.setattr(generate, "call_api", lambda *a, **k: pytest.fail("must not call the API"))
    assert generate.generate_one(item, args, "key", {}, {"usd": 0.03, "per_image": 0.04}) == "skipped (spending cap)"


def test_out_of_credits_stops_the_whole_run_without_retrying(sandbox, monkeypatch):
    root, item, args = sandbox
    calls = []

    def broke(*a, **k):
        calls.append(1)
        raise urllib.error.HTTPError("url", 429, "err", {}, io.BytesIO(b'{"error":{"message":"You have no credits remaining.","code":"insufficient_quota"}}'))

    monkeypatch.setattr(generate, "call_api", broke)
    spent = {"usd": 0.0, "per_image": 0.04}
    assert "out of credits" in generate.generate_one(item, args, "key", {}, spent)
    assert len(calls) == 1, "not retried"
    other = dict(plan_items.plan()[1])
    assert generate.generate_one(other, args, "key", {}, spent).startswith("skipped"), "the rest of the run doesn't call the API"
    assert len(calls) == 1 and spent["usd"] == 0
