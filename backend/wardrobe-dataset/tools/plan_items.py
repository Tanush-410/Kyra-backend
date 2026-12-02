"""Plans the wardrobe: 6 collections (male / female x warm / cool / neutral): 50 garments per men's collection and 85
per women's (a richer range for the main customers), 405 items, written to
plan/items.plan.json. Deterministic, so item ids are stable: M_WARM_001 is always the same garment.

Each slot below is one garment: (category, subcategory, name, fit, fabric, pattern, styles, occasions, colour role).
Colours come from that collection's palette (config/palettes.json), round-robin within the role, so the 50
garments use the whole palette. The image prompt is written here too, so generation is reproducible.

    python tools/plan_items.py
"""

from __future__ import annotations

from common import CONFIG, PLAN, PREFIX, load_json, write_json

C, SC, SM = ["casual"], ["smart-casual"], ["formal"]
EVERYDAY, OFFICE, EVENING, FESTIVE, WEEKEND, WEDDING = ["everyday"], ["office"], ["evening"], ["festive"], ["weekend"], ["wedding"]

# (category, subcategory, name, fit, fabric, pattern, style, occasion, colour role)
MALE = [
    # T-shirts (5)
    ("t-shirt", "crew-neck", "crew-neck T-shirt", "regular", "cotton jersey", "solid", C, EVERYDAY, "accent"),
    ("t-shirt", "crew-neck", "slim crew-neck T-shirt", "slim", "cotton jersey", "solid", C, EVERYDAY, "neutral"),
    ("t-shirt", "v-neck", "V-neck T-shirt", "slim", "cotton jersey", "solid", C, EVERYDAY, "accent"),
    ("t-shirt", "oversized", "oversized T-shirt", "oversized", "heavyweight cotton", "solid", C, WEEKEND, "accent"),
    ("t-shirt", "henley", "henley T-shirt", "regular", "cotton slub", "solid", C, WEEKEND, "neutral"),
    # Shirts (6)
    ("shirt", "oxford", "Oxford button-down shirt", "slim", "cotton oxford", "solid", SC, OFFICE, "accent"),
    ("shirt", "linen", "linen shirt", "relaxed", "linen", "solid", C, WEEKEND, "neutral"),
    ("shirt", "camp-collar", "camp-collar short-sleeve shirt", "relaxed", "viscose", "solid", C, WEEKEND, "accent"),
    ("shirt", "denim", "denim shirt", "regular", "denim", "solid", C, EVERYDAY, "denim"),
    ("shirt", "flannel", "check flannel shirt", "regular", "brushed cotton flannel", "check", C, WEEKEND, "accent"),
    ("shirt", "dress-shirt", "formal dress shirt", "slim", "cotton poplin", "solid", SM, OFFICE, "neutral"),
    # Polos (2)
    ("t-shirt", "polo", "pique polo shirt", "regular", "cotton pique", "solid", SC, EVERYDAY, "accent"),
    ("t-shirt", "knit-polo", "knitted polo shirt", "slim", "fine-knit cotton", "solid", SC, EVENING, "neutral"),
    # Trousers (5)
    ("trousers", "chinos", "slim chinos", "slim", "cotton twill", "solid", SC, OFFICE, "neutral"),
    ("trousers", "chinos", "straight chinos", "straight", "cotton twill", "solid", C, EVERYDAY, "neutral"),
    ("trousers", "pleated", "pleated wide trousers", "wide-leg", "wool blend", "solid", SC, EVENING, "neutral"),
    ("trousers", "cargo", "cargo trousers", "relaxed", "cotton ripstop", "solid", C, WEEKEND, "accent"),
    ("trousers", "drawstring", "drawstring linen trousers", "relaxed", "linen", "solid", C, WEEKEND, "neutral"),
    # Jeans (4)
    ("jeans", "slim", "slim jeans", "slim", "stretch denim", "solid", C, EVERYDAY, "denim"),
    ("jeans", "straight", "straight-leg jeans", "straight", "rigid denim", "solid", C, EVERYDAY, "denim"),
    ("jeans", "tapered", "tapered jeans", "tapered", "denim", "solid", C, EVERYDAY, "denim"),
    ("jeans", "baggy", "baggy jeans", "baggy", "denim", "solid", C, WEEKEND, "denim"),
    # Shorts (1)
    ("shorts", "chino-shorts", "chino shorts", "regular", "cotton twill", "solid", C, WEEKEND, "neutral"),
    # Jackets (5)
    ("jacket", "bomber", "bomber jacket", "regular", "nylon", "solid", C, EVERYDAY, "accent"),
    ("jacket", "denim", "denim jacket", "regular", "denim", "solid", C, EVERYDAY, "denim"),
    ("jacket", "overshirt", "wool overshirt jacket", "relaxed", "wool blend", "solid", SC, WEEKEND, "accent"),
    ("jacket", "field", "field jacket", "regular", "cotton canvas", "solid", C, WEEKEND, "accent"),
    ("jacket", "leather", "leather jacket", "slim", "leather", "solid", C, EVENING, "neutral"),
    # Sweaters (4)
    ("sweater", "crew-neck", "crew-neck sweater", "regular", "merino wool", "solid", SC, EVERYDAY, "accent"),
    ("sweater", "cardigan", "button cardigan", "regular", "wool blend", "solid", SC, OFFICE, "neutral"),
    ("sweater", "quarter-zip", "quarter-zip sweater", "slim", "cotton knit", "solid", SC, EVERYDAY, "accent"),
    ("sweater", "cable-knit", "cable-knit sweater", "relaxed", "wool", "textured", C, WEEKEND, "neutral"),
    # Formal wear (5)
    ("formal", "blazer", "single-breasted blazer", "tailored", "wool", "solid", SM, OFFICE, "accent"),
    ("formal", "double-breasted-blazer", "double-breasted blazer", "tailored", "wool", "solid", SM, EVENING, "neutral"),
    ("formal", "suit-trousers", "suit trousers", "straight", "wool", "solid", SM, OFFICE, "neutral"),
    ("formal", "waistcoat", "waistcoat", "slim", "wool", "solid", SM, WEDDING, "accent"),
    ("formal", "overcoat", "overcoat", "tailored", "wool", "solid", SM, OFFICE, "neutral"),
    # Ethnic wear (6)
    ("ethnic", "kurta", "kurta", "regular", "cotton", "solid", ["ethnic"], FESTIVE, "accent"),
    ("ethnic", "short-kurta", "short kurta", "slim", "cotton", "solid", ["ethnic", "smart-casual"], EVERYDAY, "neutral"),
    ("ethnic", "nehru-jacket", "Nehru jacket", "tailored", "raw silk", "solid", ["ethnic", "formal"], WEDDING, "accent"),
    ("ethnic", "bandhgala", "bandhgala jacket", "tailored", "silk blend", "solid", ["ethnic", "formal"], WEDDING, "accent"),
    ("ethnic", "churidar", "churidar trousers", "slim", "cotton", "solid", ["ethnic"], FESTIVE, "neutral"),
    ("ethnic", "pathani", "pathani kurta", "relaxed", "cotton linen", "solid", ["ethnic"], FESTIVE, "neutral"),
    # Footwear (4)
    ("footwear", "sneakers", "leather sneakers", None, "leather", "solid", C, EVERYDAY, "neutral"),
    ("footwear", "loafers", "suede loafers", None, "suede", "solid", SC, OFFICE, "neutral"),
    ("footwear", "chelsea-boots", "Chelsea boots", None, "leather", "solid", SC, EVERYDAY, "neutral"),
    ("footwear", "derby", "derby shoes", None, "leather", "solid", SM, OFFICE, "neutral"),
    # Accessories (3)
    ("accessory", "belt", "leather belt", None, "leather", "solid", SC, EVERYDAY, "neutral"),
    ("accessory", "scarf", "wool scarf", None, "wool", "solid", C, EVERYDAY, "accent"),
    ("accessory", "cap", "baseball cap", None, "cotton twill", "solid", C, WEEKEND, "accent"),
]

FEMALE = [
    # T-shirts and tops (5)
    ("t-shirt", "crew-neck", "crew-neck T-shirt", "regular", "cotton jersey", "solid", C, EVERYDAY, "accent"),
    ("t-shirt", "fitted", "fitted T-shirt", "slim", "cotton stretch jersey", "solid", C, EVERYDAY, "neutral"),
    ("t-shirt", "oversized", "oversized T-shirt", "oversized", "heavyweight cotton", "solid", C, WEEKEND, "accent"),
    ("t-shirt", "crop-top", "crop top", "cropped", "ribbed cotton", "solid", C, WEEKEND, "accent"),
    ("t-shirt", "tank", "tank top", "fitted", "ribbed cotton", "solid", C, EVERYDAY, "neutral"),
    # Shirts and blouses (6)
    ("shirt", "poplin", "poplin shirt", "relaxed", "cotton poplin", "solid", SC, OFFICE, "neutral"),
    ("shirt", "silk-blouse", "silk blouse", "regular", "silk", "solid", SC, EVENING, "accent"),
    ("shirt", "peplum", "peplum blouse", "fitted", "cotton", "solid", SC, OFFICE, "accent"),
    ("shirt", "wrap-blouse", "wrap blouse", "wrap", "crepe", "solid", SC, EVENING, "accent"),
    ("shirt", "linen", "linen shirt", "relaxed", "linen", "solid", C, WEEKEND, "neutral"),
    ("shirt", "satin", "satin shirt", "oversized", "satin", "solid", SC, EVENING, "accent"),
    # Trousers (5)
    ("trousers", "wide-leg", "wide-leg trousers", "wide-leg", "crepe", "solid", SC, OFFICE, "neutral"),
    ("trousers", "straight", "straight trousers", "straight", "wool blend", "solid", SC, OFFICE, "neutral"),
    ("trousers", "cigarette", "cigarette trousers", "slim", "stretch cotton", "solid", SC, OFFICE, "neutral"),
    ("trousers", "palazzo", "palazzo trousers", "wide-leg", "viscose", "solid", C, WEEKEND, "accent"),
    ("trousers", "cargo", "cargo trousers", "relaxed", "cotton twill", "solid", C, WEEKEND, "accent"),
    # Jeans (4)
    ("jeans", "mom", "high-rise mom jeans", "high-rise", "rigid denim", "solid", C, EVERYDAY, "denim"),
    ("jeans", "straight", "straight-leg jeans", "straight", "denim", "solid", C, EVERYDAY, "denim"),
    ("jeans", "skinny", "skinny jeans", "skinny", "stretch denim", "solid", C, EVERYDAY, "denim"),
    ("jeans", "wide-leg", "wide-leg jeans", "wide-leg", "denim", "solid", C, WEEKEND, "denim"),
    # Skirts (4)
    ("skirt", "a-line", "A-line skirt", "a-line", "cotton twill", "solid", SC, OFFICE, "accent"),
    ("skirt", "pleated-midi", "pleated midi skirt", "pleated", "satin", "solid", SC, EVENING, "accent"),
    ("skirt", "pencil", "pencil skirt", "pencil", "wool blend", "solid", SM, OFFICE, "neutral"),
    ("skirt", "mini", "denim mini skirt", "mini", "denim", "solid", C, WEEKEND, "denim"),
    # Dresses (6)
    ("dress", "wrap", "wrap dress", "wrap", "jersey", "solid", SC, EVERYDAY, "accent"),
    ("dress", "shift", "shift dress", "shift", "crepe", "solid", SC, OFFICE, "accent"),
    ("dress", "a-line-midi", "A-line midi dress", "a-line", "cotton", "solid", C, EVERYDAY, "accent"),
    ("dress", "maxi", "maxi dress", "maxi", "viscose", "solid", C, WEEKEND, "accent"),
    ("dress", "bodycon", "bodycon dress", "bodycon", "stretch knit", "solid", ["evening"], EVENING, "accent"),
    ("dress", "shirt-dress", "shirt dress", "relaxed", "cotton poplin", "solid", C, EVERYDAY, "neutral"),
    # Jackets and coats (4)
    ("jacket", "denim", "denim jacket", "regular", "denim", "solid", C, EVERYDAY, "denim"),
    ("jacket", "cropped", "cropped jacket", "cropped", "tweed", "textured", SC, EVENING, "accent"),
    ("jacket", "trench", "trench coat", "tailored", "cotton gabardine", "solid", SC, OFFICE, "neutral"),
    ("jacket", "biker", "leather biker jacket", "slim", "leather", "solid", C, EVENING, "neutral"),
    # Sweaters (4)
    ("sweater", "crew-neck", "crew-neck sweater", "regular", "merino wool", "solid", C, EVERYDAY, "accent"),
    ("sweater", "cardigan", "relaxed cardigan", "relaxed", "wool blend", "solid", C, EVERYDAY, "neutral"),
    ("sweater", "turtleneck", "turtleneck", "slim", "fine-knit wool", "solid", SC, OFFICE, "accent"),
    ("sweater", "chunky-knit", "oversized chunky knit", "oversized", "wool", "textured", C, WEEKEND, "neutral"),
    # Formal wear (3)
    ("formal", "blazer", "tailored blazer", "tailored", "wool blend", "solid", SM, OFFICE, "accent"),
    ("formal", "jumpsuit", "tailored jumpsuit", "fitted", "crepe", "solid", SM, EVENING, "accent"),
    ("formal", "sheath-dress", "sheath dress", "fitted", "crepe", "solid", SM, OFFICE, "neutral"),
    # Ethnic wear (6)
    ("ethnic", "kurta", "straight kurta", "regular", "cotton", "solid", ["ethnic"], EVERYDAY, "accent"),
    ("ethnic", "anarkali", "anarkali kurta", "a-line", "georgette", "solid", ["ethnic", "formal"], FESTIVE, "accent"),
    ("ethnic", "saree", "saree", "draped", "silk", "solid", ["ethnic", "formal"], WEDDING, "accent"),
    ("ethnic", "lehenga-skirt", "lehenga skirt", "a-line", "silk", "solid", ["ethnic", "formal"], WEDDING, "accent"),
    ("ethnic", "sharara", "sharara trousers", "wide-leg", "georgette", "solid", ["ethnic"], FESTIVE, "neutral"),
    ("ethnic", "short-kurti", "short kurti", "slim", "cotton", "solid", ["ethnic", "casual"], EVERYDAY, "neutral"),
    # Footwear (2)
    ("footwear", "sneakers", "leather sneakers", None, "leather", "solid", C, EVERYDAY, "neutral"),
    ("footwear", "block-heels", "block-heel sandals", None, "leather", "solid", SC, EVENING, "neutral"),
    # Accessories (1)
    ("accessory", "tote", "tote bag", None, "leather", "solid", SC, EVERYDAY, "neutral"),
]

# A richer women's range (women are expected to be most of the mirror's visitors): 35 more garments per
# collection, appended after the first 50 so existing item ids never change.
FEMALE += [
    # Tops (6) and a blouse
    ("top", "cami", "silk cami top", "fitted", "silk satin", "solid", SC, EVENING, "accent"),
    ("top", "corset", "corset top", "fitted", "cotton twill", "solid", ["evening"], EVENING, "accent"),
    ("top", "ruched", "ruched long-sleeve top", "fitted", "stretch jersey", "solid", SC, EVERYDAY, "accent"),
    ("top", "off-shoulder", "off-shoulder top", "regular", "cotton", "solid", C, WEEKEND, "neutral"),
    ("top", "halter", "halter-neck top", "fitted", "crepe", "solid", ["evening"], EVENING, "accent"),
    ("top", "knit-tank", "knitted tank top", "fitted", "fine-knit cotton", "solid", C, EVERYDAY, "neutral"),
    ("shirt", "bow-blouse", "bow-neck blouse", "regular", "crepe de chine", "solid", SC, OFFICE, "accent"),
    # Dresses (6)
    ("dress", "slip", "satin slip dress", "fitted", "satin", "solid", ["evening"], EVENING, "accent"),
    ("dress", "fit-and-flare", "fit-and-flare dress", "fit-and-flare", "cotton", "solid", SC, EVERYDAY, "accent"),
    ("dress", "tiered-midi", "tiered midi dress", "a-line", "cotton voile", "solid", C, WEEKEND, "accent"),
    ("dress", "sweater-dress", "knitted sweater dress", "relaxed", "wool blend", "solid", C, EVERYDAY, "neutral"),
    ("dress", "sundress", "strappy sundress", "a-line", "linen", "solid", C, WEEKEND, "accent"),
    ("dress", "halter-maxi", "halter-neck maxi dress", "maxi", "chiffon", "solid", ["evening"], EVENING, "accent"),
    # Skirts (3)
    ("skirt", "wrap", "wrap skirt", "wrap", "viscose", "solid", C, EVERYDAY, "accent"),
    ("skirt", "satin-midi", "satin midi skirt", "a-line", "satin", "solid", SC, EVENING, "neutral"),
    ("skirt", "tiered-maxi", "tiered maxi skirt", "maxi", "cotton", "solid", C, WEEKEND, "accent"),
    # Jumpsuits (2)
    ("jumpsuit", "wide-leg", "wide-leg jumpsuit", "wide-leg", "crepe", "solid", SC, EVENING, "accent"),
    ("jumpsuit", "playsuit", "short-sleeve playsuit", "relaxed", "linen", "solid", C, WEEKEND, "accent"),
    # Trousers (2) and jeans (2)
    ("trousers", "flared", "flared trousers", "flared", "stretch crepe", "solid", SC, OFFICE, "neutral"),
    ("trousers", "paperbag", "paperbag-waist trousers", "high-rise", "linen blend", "solid", SC, EVERYDAY, "accent"),
    ("jeans", "flared", "flared jeans", "flared", "stretch denim", "solid", C, EVERYDAY, "denim"),
    ("jeans", "barrel", "barrel-leg jeans", "baggy", "rigid denim", "solid", C, WEEKEND, "denim"),
    # Outerwear (4)
    ("formal", "longline-blazer", "longline blazer", "tailored", "wool blend", "solid", SM, OFFICE, "neutral"),
    ("jacket", "wool-coat", "wool coat", "tailored", "wool", "solid", SC, EVERYDAY, "accent"),
    ("sweater", "cropped-cardigan", "cropped cardigan", "cropped", "fine-knit wool", "solid", C, EVERYDAY, "accent"),
    ("jacket", "puffer", "puffer jacket", "relaxed", "nylon", "solid", C, EVERYDAY, "neutral"),
    # Ethnic wear (4)
    ("ethnic", "choli", "choli blouse", "fitted", "silk", "solid", ["ethnic", "formal"], WEDDING, "accent"),
    ("ethnic", "ethnic-jacket", "embroidered ethnic jacket", "regular", "silk blend", "solid", ["ethnic", "smart-casual"], FESTIVE, "accent"),
    ("ethnic", "salwar", "salwar trousers", "relaxed", "cotton", "solid", ["ethnic"], EVERYDAY, "neutral"),
    ("ethnic", "kaftan-kurta", "kaftan kurta", "relaxed", "georgette", "solid", ["ethnic", "casual"], FESTIVE, "accent"),
    # Footwear (3) and accessories (2)
    ("footwear", "ballet-flats", "ballet flats", None, "leather", "solid", C, EVERYDAY, "neutral"),
    ("footwear", "ankle-boots", "ankle boots", None, "suede", "solid", SC, EVERYDAY, "neutral"),
    ("footwear", "mules", "heeled mules", None, "leather", "solid", SC, EVENING, "neutral"),
    ("accessory", "crossbody", "crossbody bag", None, "leather", "solid", C, EVERYDAY, "neutral"),
    ("accessory", "silk-scarf", "silk scarf", None, "silk", "solid", SC, EVERYDAY, "accent"),
]

PER_COLLECTION = {"male": 50, "female": 85}

# How each category is photographed: on an invisible mannequin, or laid flat / standing alone.
FLAT = {"footwear", "accessory"}


def prompt_for(gender: str, name: str, colour: str, hex_: str, fit: str | None, fabric: str, pattern: str, category: str) -> str:
    who = "men's" if gender == "male" else "women's"
    fit_text = f", {fit} fit" if fit and fit not in ("draped",) else ""
    pattern_text = "" if pattern == "solid" else f", {pattern} pattern in {colour.lower()} tones"
    pose = ("the item alone, shown whole and centred, three-quarter front view, standing on nothing"
            if category in FLAT else
            "shown whole and centred on an invisible ghost mannequin, front view, nothing cut off at the edges")
    return (
        f"E-commerce product photograph of a single {who} {colour.lower()} {name}{fit_text}, in {fabric}{pattern_text}. "
        f"Main colour {colour.lower()} ({hex_}), accurate to that colour. {pose[0].upper()}{pose[1:]}. "
        "No person, no body parts, no hanger, no text, no logo, no brand marks, no watermark, no props. "
        "Transparent background, soft even studio light, realistic fabric texture, sharp focus."
    )


def plan() -> list[dict]:
    palettes = load_json(CONFIG / "palettes.json")["palettes"]
    items = []
    for gender, slots in (("male", MALE), ("female", FEMALE)):
        assert len(slots) == PER_COLLECTION[gender], f"{gender}: {len(slots)} slots, expected {PER_COLLECTION[gender]}"
        for palette in ("warm", "cool", "neutral"):
            by_role = {}
            for c in palettes[palette]["colours"]:
                by_role.setdefault(c["role"], []).append(c)
            used = {role: 0 for role in by_role}
            for n, (category, sub, name, fit, fabric, pattern, style, occasion, role) in enumerate(slots, start=1):
                options = by_role[role]
                colour = options[used[role] % len(options)]
                used[role] += 1
                item_id = f"{PREFIX[gender]}_{palette.upper()}_{n:03d}"
                items.append({
                    "item_id": item_id,
                    "gender_category": gender,
                    "undertone_palette": palette,
                    "category": category,
                    "subcategory": sub,
                    "name": name[0].upper() + name[1:],
                    "fit": fit,
                    "fabric": fabric,
                    "pattern": pattern,
                    "style": list(style),
                    "occasion": list(occasion),
                    "color_name": colour["name"],
                    "primary_color": colour["hex"],
                    "image_path": f"wardrobe/{gender}/{palette}/{item_id}.webp",
                    "thumb_path": f"wardrobe/{gender}/{palette}/thumbs/{item_id}.webp",
                    "prompt": prompt_for(gender, name, colour["name"], colour["hex"], fit, fabric, pattern, category),
                })
    return items


if __name__ == "__main__":
    items = plan()
    write_json(PLAN, {"_about": "Planned garments (tools/plan_items.py). Generated images land at image_path.", "count": len(items), "items": items})
    from collections import Counter
    print(f"{len(items)} items planned")
    print(dict(Counter((i["gender_category"], i["undertone_palette"]) for i in items)))
    print(dict(Counter(i["category"] for i in items)))
