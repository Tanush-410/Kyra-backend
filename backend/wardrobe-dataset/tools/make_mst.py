"""Writes config/mst.json: the Monk Skin Tone scale (10 shades) with CIELAB, ITA and the matching Kyra sidecar
depth group for each shade, so the mirror's existing skin measurement maps onto MST 1-10.

Swatches: Monk, E. (2019). Monk Skin Tone Scale. skintone.google. CC BY 4.0.
"""

from common import CONFIG, hex_to_lab, ita, kyra_depth, write_json

SWATCHES = ["#F6EDE4", "#F3E7DB", "#F7EAD0", "#EADABA", "#D7BD96", "#A07E56", "#825C43", "#604134", "#3A312A", "#292420"]

shades = []
for i, hex_ in enumerate(SWATCHES, start=1):
    lab = hex_to_lab(hex_)
    shades.append({
        "mst": i,
        "hex": hex_,
        "lab": [round(v, 2) for v in lab],
        "ita": round(ita(lab), 1),
        "kyra_depth": kyra_depth(ita(lab)),
    })

write_json(CONFIG / "mst.json", {
    "_about": "Monk Skin Tone scale 1 (lightest) to 10 (deepest). kyra_depth: the Kyra sidecar's depth group for each swatch (ITA bands, sidecar color.py). recommend_threshold: a garment is recommended for a shade when its mst_score is at least this.",
    "attribution": "Monk, E. (2019). Monk Skin Tone Scale. skintone.google. Licensed under CC BY 4.0.",
    "recommend_threshold": 0.5,
    "shades": shades,
})
for s in shades:
    print(s["mst"], s["hex"], s["lab"], s["ita"], s["kyra_depth"])
