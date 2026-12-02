"""Builds catalogue/catalogue.json (the metadata database) and REPORT.md from what exists:
the plan's generated images (catalogue/generated.json) and the imported assets (catalogue/imported.json).

For every asset it computes, from the image's measured colour:
  - compatible_palettes: palettes holding a colour within max_delta_e (config/palettes.json), nearest first;
  - mst_scores / mst_recommended: suitability for each Monk Skin Tone shade (common.mst_score);
and from its fit: fit_recommended_for (config/fit_rules.json). Every record is checked against the schema's
required fields and value rules; an invalid record stops the build.

    python tools/build_catalogue.py
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

from common import CATALOGUE, CONFIG, DUPLICATE_DELTA_E, DUPLICATE_HAMMING, LOGS, PLAN, ROOT, compatible_palettes, delta_e00, hamming, hex_to_lab, fit_recommended_for, load_json, mst_profile, nearest_named, palette_distances, write_json

SCHEMA = load_json(ROOT / "schema" / "item.schema.json")


def validate(record: dict) -> list[str]:
    problems = [f"missing {f}" for f in SCHEMA["required"] if f not in record]
    props = SCHEMA["properties"]
    for field, value in record.items():
        rule = props.get(field)
        if not rule:
            problems.append(f"unknown field {field}")
            continue
        if "enum" in rule and value not in rule["enum"]:
            problems.append(f"{field}={value!r} not in {rule['enum']}")
        if "pattern" in rule and isinstance(value, str) and not re.match(rule["pattern"], value):
            problems.append(f"{field}={value!r} doesn't match {rule['pattern']}")
        if field.endswith("_path") and isinstance(value, str) and not (ROOT / value).exists():
            problems.append(f"{field} file missing: {value}")
    return problems


def enrich(record: dict, palettes: dict, max_de: float, mst: dict, rules: dict) -> dict:
    hex_ = record["primary_color"]
    scores, recommended = mst_profile(hex_, mst["shades"], mst["recommend_threshold"])
    compatible = compatible_palettes(hex_, palettes, max_de)
    distances = palette_distances(hex_, palettes)
    record.setdefault("undertone_palette", min(distances, key=distances.get))
    if not compatible:  # nothing within the threshold: the nearest palette still counts
        compatible = [min(distances, key=distances.get)]
    record.update({
        "nearest_palette_color": nearest_named(hex_, palettes)[0],
        "compatible_palettes": compatible,
        "palette_distance": distances,
        "mst_scores": scores,
        "mst_recommended": recommended,
        "fit_recommended_for": fit_recommended_for(record.get("fit"), rules),
    })
    return record


def build():
    palettes_cfg = load_json(CONFIG / "palettes.json")
    palettes, max_de = palettes_cfg["palettes"], palettes_cfg["max_delta_e"]
    mst = load_json(CONFIG / "mst.json")
    rules = load_json(CONFIG / "fit_rules.json")
    plan = load_json(PLAN)["items"]
    generated = load_json(ROOT / "catalogue" / "generated.json") if (ROOT / "catalogue" / "generated.json").exists() else {}
    imported_doc = load_json(ROOT / "catalogue" / "imported.json") if (ROOT / "catalogue" / "imported.json").exists() else {"items": {}}

    records, missing = [], []
    for item in plan:
        made = generated.get(item["item_id"])
        if not made or not (ROOT / item["image_path"]).exists():
            missing.append(item)
            continue
        record = {k: item[k] for k in ("item_id", "gender_category", "undertone_palette", "category", "subcategory", "name",
                                       "fit", "fabric", "pattern", "style", "occasion", "color_name", "image_path", "thumb_path", "prompt")}
        record.update({
            "primary_color": made.get("measured_color") or item["primary_color"],
            "planned_color": item["primary_color"],
            "color_error_de00": made.get("color_error_de00"),
            "width": made["width"], "height": made["height"], "bytes": made["bytes"], "thumb_bytes": made["thumb_bytes"],
            "sha256": made["sha256"], "phash": made["phash"],
            "model": made.get("model"), "quality": made.get("quality"), "generated_at": made.get("generated_at"),
            "source": "synthetic",
            "commercial_usage_verified": True,
            "license_note": "Generated for Kyra with the configured image model; output rights per the provider's terms of use.",
        })
        records.append(enrich(record, palettes, max_de, mst, rules))
    for item in imported_doc["items"].values():
        records.append(enrich(dict(item), palettes, max_de, mst, rules))

    mark_duplicates(records)
    bad = {r["item_id"]: p for r in records if (p := validate(r))}
    if bad:
        for item_id, problems in list(bad.items())[:10]:
            print(item_id, problems)
        raise SystemExit(f"{len(bad)} invalid records; catalogue not written")
    records.sort(key=lambda r: r["item_id"])
    write_json(CATALOGUE, {
        "_about": "Kyra wardrobe catalogue (tools/build_catalogue.py). Paths are relative to the dataset folder. Query with api/catalogue.mjs.",
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "schema": "schema/item.schema.json",
        "count": len(records),
        "items": records,
    })
    write_report(records, missing, imported_doc, mst)
    print(f"catalogue: {len(records)} assets ({sum(r['source'] == 'synthetic' for r in records)} synthetic, "
          f"{sum(r['source'] == 'kyra-existing' for r in records)} imported); {len(missing)} planned items not generated yet")


def mark_duplicates(records: list[dict]):
    """A near-duplicate looks the same in shape AND colour as an earlier asset (synthetic first, then imported):
    it is kept but marked duplicate_of, and queries leave it out unless asked."""
    ordered = sorted(records, key=lambda r: (r["source"] != "synthetic", r["item_id"]))
    kept = []
    for r in ordered:
        lab = hex_to_lab(r["primary_color"])
        twin = next((k for k in kept if hamming(k["phash"], r["phash"]) <= DUPLICATE_HAMMING
                     and delta_e00(hex_to_lab(k["primary_color"]), lab) < DUPLICATE_DELTA_E), None)
        if twin:
            r["duplicate_of"] = twin["item_id"]
        else:
            kept.append(r)


def mb(n: int) -> str:
    return f"{n / 1e6:.1f} MB"


def write_report(records: list[dict], missing: list[dict], imported_doc: dict, mst: dict):
    synth = [r for r in records if r["source"] == "synthetic"]
    imported = [r for r in records if r["source"] == "kyra-existing"]
    image_bytes = sum(r["bytes"] for r in records)
    thumb_bytes = sum(r.get("thumb_bytes", 0) for r in records)
    catalogue_bytes = CATALOGUE.stat().st_size

    calls = []
    log = LOGS / "generation.jsonl"
    if log.exists():
        for line in log.read_text(encoding="utf-8").splitlines():
            try:
                calls.append(json.loads(line))
            except ValueError:
                pass
    ok = [c for c in calls if c.get("status") == "ok"]
    errors = [c for c in calls if c.get("status") == "error"]
    spent = sum(c.get("usd") or 0 for c in ok)
    by_quality = defaultdict(list)
    for c in ok:
        by_quality[c.get("quality")].append(c.get("usd") or 0)
    last_quality = ok[-1].get("quality") if ok else None
    # The cost to finish uses the price of the quality used last (what the next run would use).
    per_image = sum(by_quality[last_quality]) / len(by_quality[last_quality]) if ok else None

    lines = [
        "# Kyra wardrobe dataset: report",
        "",
        f"Built {datetime.now(timezone.utc).strftime('%d %B %Y, %H:%M UTC')} by `tools/build_catalogue.py`. Regenerate it after any change.",
        "",
        "## Item counts",
        "",
        "| Collection | Planned | Generated | Missing |",
        "|---|---|---|---|",
    ]
    planned = Counter((i["gender_category"], i["undertone_palette"]) for i in missing) + Counter((r["gender_category"], r["undertone_palette"]) for r in synth)
    made = Counter((r["gender_category"], r["undertone_palette"]) for r in synth)
    for g in ("male", "female"):
        for p in ("warm", "cool", "neutral"):
            lines.append(f"| {g.capitalize()} – {p} | {planned[(g, p)]} | {made[(g, p)]} | {planned[(g, p)] - made[(g, p)]} |")
    lines += [
        f"| **Total synthetic** | **{sum(planned.values())}** | **{len(synth)}** | **{len(missing)}** |",
        "",
        f"Plus **{len(imported)} imported** existing Kyra photos (male {sum(r['gender_category'] == 'male' for r in imported)}, "
        f"female {sum(r['gender_category'] == 'female' for r in imported)}), flagged `commercial_usage_verified: false`. "
        f"{len(imported_doc.get('duplicates_skipped', []))} identical copies were skipped and "
        f"{len(imported_doc.get('untagged', []))} photos without item data were left out.",
        "",
        "### By category (all assets)",
        "",
        "| Category | Male | Female |",
        "|---|---|---|",
    ]
    by_cat = Counter((r["category"], r["gender_category"]) for r in records)
    for cat in sorted({r["category"] for r in records} | {i["category"] for i in missing}):
        lines.append(f"| {cat} | {by_cat[(cat, 'male')]} | {by_cat[(cat, 'female')]} |")

    lines += ["", "## Storage", "",
              "| | Size |", "|---|---|",
              f"| Images (768 px WebP) | {mb(image_bytes)} ({image_bytes // max(1, len(records)) // 1024} KB average) |",
              f"| Thumbnails (256 px WebP) | {mb(thumb_bytes)} |",
              f"| Catalogue metadata | {catalogue_bytes // 1024} KB |",
              f"| **Total for the mirror** | **{mb(image_bytes + thumb_bytes + catalogue_bytes)}** |", "",
              "`cache/` (raw generated PNGs, kept so re-encoding never pays twice) and `logs/` are for development and are not needed on the mirror.", ""]
    if missing:
        est = per_image * len(missing) if per_image else None
        lines += ["## Missing (planned, not generated yet)", "",
                  f"{len(missing)} items" + (f", about **${est:.2f}** to generate at the measured {last_quality}-quality price of ${per_image:.4f} per image." if est else "."),
                  "", "| Collection | Categories still missing |", "|---|---|"]
        groups = defaultdict(Counter)
        for i in missing:
            groups[(i["gender_category"], i["undertone_palette"])][i["category"]] += 1
        for (g, p), cats in sorted(groups.items()):
            lines.append(f"| {g} / {p} | " + ", ".join(f"{c} {n}" for c, n in sorted(cats.items())) + " |")
        lines.append("")

    lines += ["## Generation cost", "",
              f"- API calls: {len(ok)} succeeded, {len(errors)} failed attempts (retried, or refused: see the log).",
              f"- Spent: **${spent:.2f}** in total, from the API's reported usage: "
              + ", ".join(f"{len(v)} at {q} quality (${sum(v) / len(v):.4f} each)" for q, v in by_quality.items()) + ".",
              "- Every call is in `logs/generation.jsonl`.", ""]

    drifted = [r for r in synth if (r.get("color_error_de00") or 0) > 15]
    dups = [r for r in records if r.get("duplicate_of")]
    lines += ["## Quality checks", "",
              f"- Colour accuracy: catalogue colours are measured from each image. {len(drifted)} synthetic images landed more than ΔE 15 from the planned colour"
              + (": " + ", ".join(r["item_id"] for r in drifted[:20]) if drifted else "") + ".",
              f"- Near-duplicates (same shape and colour): {len(dups)}" + (": " + ", ".join(f"{r['item_id']}≈{r['duplicate_of']}" for r in dups) if dups else "") + ".",
              ""]

    lines += ["## Skin-tone coverage (Monk Skin Tone 1–10)", "",
              "How many assets are recommended for each shade (mst_score ≥ "
              f"{mst['recommend_threshold']}). A low number is a gap to fill.", "",
              "| MST | " + " | ".join(str(s["mst"]) for s in mst["shades"]) + " |",
              "|---|" + "---|" * len(mst["shades"])]
    for g in ("male", "female"):
        counts = [sum(1 for r in records if r["gender_category"] == g and s["mst"] in r["mst_recommended"]) for s in mst["shades"]]
        lines.append(f"| {g} | " + " | ".join(map(str, counts)) + " |")
    lines += ["", "## Fit coverage", "", "Garments suitable for each build, height and goal (config/fit_rules.json).", "",
              "| | Male | Female |", "|---|---|---|"]
    for axis, values in (("build", ["slim", "medium", "broad"]), ("height", ["petite", "average", "tall"]), ("goals", ["longer", "balance", "add", "reduce"])):
        for v in values:
            lines.append(f"| {axis}: {v} | " + " | ".join(str(sum(1 for r in records if r['gender_category'] == g and v in r['fit_recommended_for'][axis])) for g in ("male", "female")) + " |")
    lines += ["", "## Licensing", "",
              f"- {sum(r['commercial_usage_verified'] for r in records)} assets verified for commercial use (synthetic).",
              f"- {sum(not r['commercial_usage_verified'] for r in records)} not verified (imported Kyra photos): confirm their origin, then set the flag, or leave them out with `verifiedOnly`.",
              "- Sources and decisions: `docs/SOURCES.md`.", ""]
    (ROOT / "REPORT.md").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    build()
