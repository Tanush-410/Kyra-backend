"""Imports the Kyra project's existing wardrobe photos (wardrobe/Male, wardrobe/Female) as reusable assets,
described from the backend's item data (backend/data/male.json, female.json).

    python tools/import_existing.py          # finds <project>/wardrobe and backend/data itself

- identical files saved twice are imported once;
- photos with no item data are not imported (listed in the report as untagged);
- outfit collages are not imported: the dataset holds individual garments;
- every imported asset is flagged commercial_usage_verified: false, source "kyra-existing", until someone confirms
  where the photos came from. Queries with verifiedOnly leave them out.
Writes wardrobe/imported/<gender>/<item_id>.webp (+ thumbs/) and catalogue/imported.json.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from common import PREFIX, ROOT, dhash, dominant_colour, load_json, save_webp, sha256_file, write_json

REGISTRY = ROOT / "catalogue" / "imported.json"
TOPS = {"t-shirt": "t-shirt", "polo shirt": "t-shirt", "polo": "t-shirt", "tank top": "t-shirt", "shirt": "shirt", "blouse": "shirt",
        "sweater": "sweater", "sweatshirt": "sweater", "hoodie": "sweater", "cardigan": "sweater"}
BOTTOMS = {"jeans": "jeans", "shorts": "shorts", "skirt": "skirt"}
OCCASION = {"casual day out": (["casual"], ["everyday"]), "business casual": (["smart-casual"], ["office"])}
FITS = {"regular", "relaxed", "slim", "oversized", "fitted", "straight", "wide-leg", "skinny", "tapered", "cropped"}


def category_of(item: dict) -> tuple[str, str]:
    cat = str(item.get("category", "")).lower()
    sub = str(item.get("subcategory", "")).lower()
    if cat == "top":
        return TOPS.get(sub, "shirt"), sub or "top"
    if cat == "bottom":
        return BOTTOMS.get(sub, "trousers"), sub or "trousers"
    if cat == "footwear":
        return "footwear", sub or "shoes"
    if cat == "outerwear":
        return "jacket", sub or "jacket"
    return "accessory", sub or cat or "item"


def dominant_hex(item: dict) -> str | None:
    codes = sorted(item.get("color_hex_codes") or [], key=lambda c: -(c.get("percentage") or 0))
    return codes[0]["hex"].upper() if codes and str(codes[0].get("hex", "")).startswith("#") else None


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    # The project root: this folder lives in backend/wardrobe-dataset in the repo (or at the root on its own).
    project = ROOT.parent.parent if ROOT.parent.name == "backend" else ROOT.parent
    p.add_argument("--wardrobe", default=str(project / "wardrobe"))
    p.add_argument("--data", default=str(project / "backend" / "data"))
    args = p.parse_args()
    from PIL import Image

    registry, untagged, duplicates = {}, [], []
    for gender, folder in (("male", "Male"), ("female", "Female")):
        items = {i["filename"]: i for i in load_json(Path(args.data) / f"{gender}.json")}
        files = sorted(Path(args.wardrobe, folder).glob("*.png"), key=lambda f: (len(f.name), f.name))
        seen = {}
        n = 0
        for f in files:
            if f.name not in items:
                untagged.append(f"{folder}/{f.name}")
                continue
            digest = sha256_file(f)
            if digest in seen:
                duplicates.append(f"{folder}/{f.name} = {seen[digest]}")
                continue
            seen[digest] = f"{folder}/{f.name}"
            n += 1
            item = items[f.name]
            item_id = f"{PREFIX[gender]}_EXT_{n:03d}"
            image = Image.open(f)
            image.load()
            rel = f"wardrobe/imported/{gender}/{item_id}.webp"
            thumb = f"wardrobe/imported/{gender}/thumbs/{item_id}.webp"
            width, height = save_webp(image, ROOT / rel, 768, 82)
            save_webp(image, ROOT / thumb, 256, 75)
            category, sub = category_of(item)
            style, occasion = OCCASION.get(str(item.get("occasion", "")).lower(), (["casual"], ["everyday"]))
            fit = str(item.get("fit", "")).lower()
            registry[item_id] = {
                "item_id": item_id,
                "gender_category": gender,
                "category": category,
                "subcategory": sub.replace(" ", "-"),
                "name": str(item.get("article_name") or sub).strip(),
                "fit": None if category in ("footwear", "accessory") else (fit if fit in FITS else "regular"),
                "fabric": str(item.get("material") or "").strip() or None,
                "pattern": str(item.get("pattern") or "solid").strip(),
                "style": style,
                "occasion": occasion,
                "color_name": str(item.get("basic_color") or "").strip(),
                "primary_color": dominant_hex(item) or dominant_colour(image),
                "image_path": rel,
                "thumb_path": thumb,
                "width": width,
                "height": height,
                "bytes": (ROOT / rel).stat().st_size,
                "thumb_bytes": (ROOT / thumb).stat().st_size,
                "sha256": sha256_file(ROOT / rel),
                "phash": dhash(image),
                "source": "kyra-existing",
                "source_file": f"wardrobe/{folder}/{f.name}",
                "commercial_usage_verified": False,
                "license_note": "Existing Kyra wardrobe photo; origin and rights not yet confirmed.",
            }
    write_json(REGISTRY, {"items": registry, "untagged": untagged, "duplicates_skipped": duplicates})
    print(f"imported {len(registry)} (male {sum(1 for r in registry.values() if r['gender_category'] == 'male')}, "
          f"female {sum(1 for r in registry.values() if r['gender_category'] == 'female')}); "
          f"{len(duplicates)} identical copies skipped; {len(untagged)} untagged photos left out")


if __name__ == "__main__":
    main()
