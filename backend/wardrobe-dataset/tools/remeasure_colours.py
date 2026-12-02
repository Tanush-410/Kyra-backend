"""Re-measures the colour of every generated image (common.dominant_colour) into catalogue/generated.json, e.g.
after the measurement method changes. No API calls. Then run tools/build_catalogue.py.

    python tools/remeasure_colours.py
"""

from PIL import Image

from common import PLAN, ROOT, delta_e00, dominant_colour, hex_to_lab, load_json, write_json

registry_path = ROOT / "catalogue" / "generated.json"
registry = load_json(registry_path)
plan = {i["item_id"]: i for i in load_json(PLAN)["items"]}
for item_id, record in registry.items():
    item = plan[item_id]
    raw = ROOT / "cache" / "raw" / f"{record.get('cache_key')}.png"
    image = Image.open(raw if raw.exists() else ROOT / item["image_path"])
    record["measured_color"] = dominant_colour(image)
    record["color_error_de00"] = round(delta_e00(hex_to_lab(record["measured_color"]), hex_to_lab(item["primary_color"])), 1)
write_json(registry_path, registry)
print(f"re-measured {len(registry)} images; {sum(r['color_error_de00'] > 15 for r in registry.values())} are over ΔE 15 from their plan")
