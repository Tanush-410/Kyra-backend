"""Shared helpers for the wardrobe dataset tools: paths, colour maths (sRGB -> CIELAB, CIEDE2000), the Monk
Skin Tone suitability rule, palette compatibility, fit recommendations and duplicate detection.

Pure Python apart from Pillow (only the image helpers need it), Python 3.9+.
"""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "config"
PLAN = ROOT / "plan" / "items.plan.json"
CATALOGUE = ROOT / "catalogue" / "catalogue.json"
WARDROBE = ROOT / "wardrobe"
LOGS = ROOT / "logs"

GENDERS = ("male", "female")
PALETTES = ("warm", "cool", "neutral")
PREFIX = {"male": "M", "female": "F", "unisex": "U"}


def load_json(path: Path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def write_json(path: Path, data, indent=2):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=indent, ensure_ascii=False)
        f.write("\n")
    tmp.replace(path)  # never leave half a file


# ---------- colour ----------

def hex_to_rgb(hex_: str) -> tuple[int, int, int]:
    h = hex_.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def rgb_to_hex(rgb) -> str:
    return "#{:02X}{:02X}{:02X}".format(*(max(0, min(255, round(c))) for c in rgb))


def hex_to_lab(hex_: str) -> tuple[float, float, float]:
    def lin(c):
        c /= 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (lin(c) for c in hex_to_rgb(hex_))
    x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
    y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b
    z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883

    def f(t):
        return t ** (1 / 3) if t > 216 / 24389 else (24389 / 27 * t + 16) / 116

    fx, fy, fz = f(x), f(y), f(z)
    return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)


def delta_e00(lab1, lab2) -> float:
    """CIEDE2000 colour difference."""
    L1, a1, b1 = lab1
    L2, a2, b2 = lab2
    C1, C2 = math.hypot(a1, b1), math.hypot(a2, b2)
    Cbar = (C1 + C2) / 2
    G = 0.5 * (1 - math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)))
    a1p, a2p = (1 + G) * a1, (1 + G) * a2
    C1p, C2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    h1p = math.degrees(math.atan2(b1, a1p)) % 360
    h2p = math.degrees(math.atan2(b2, a2p)) % 360
    dLp = L2 - L1
    dCp = C2p - C1p
    if C1p * C2p == 0:
        dhp = 0
    elif abs(h2p - h1p) <= 180:
        dhp = h2p - h1p
    elif h2p - h1p > 180:
        dhp = h2p - h1p - 360
    else:
        dhp = h2p - h1p + 360
    dHp = 2 * math.sqrt(C1p * C2p) * math.sin(math.radians(dhp / 2))
    Lbp = (L1 + L2) / 2
    Cbp = (C1p + C2p) / 2
    if C1p * C2p == 0:
        hbp = h1p + h2p
    elif abs(h1p - h2p) <= 180:
        hbp = (h1p + h2p) / 2
    elif h1p + h2p < 360:
        hbp = (h1p + h2p + 360) / 2
    else:
        hbp = (h1p + h2p - 360) / 2
    T = (1 - 0.17 * math.cos(math.radians(hbp - 30)) + 0.24 * math.cos(math.radians(2 * hbp))
         + 0.32 * math.cos(math.radians(3 * hbp + 6)) - 0.20 * math.cos(math.radians(4 * hbp - 63)))
    dtheta = 30 * math.exp(-(((hbp - 275) / 25) ** 2))
    Rc = 2 * math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7))
    Sl = 1 + (0.015 * (Lbp - 50) ** 2) / math.sqrt(20 + (Lbp - 50) ** 2)
    Sc = 1 + 0.045 * Cbp
    Sh = 1 + 0.015 * Cbp * T
    Rt = -math.sin(math.radians(2 * dtheta)) * Rc
    return math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh))


def chroma(lab) -> float:
    return math.hypot(lab[1], lab[2])


def ita(lab) -> float:
    """Individual Typology Angle, as the Kyra sidecar computes it (color.py describe_lab)."""
    L, _, b = lab
    return math.degrees(math.atan((L - 50) / max(b, 1e-3)))


def kyra_depth(ita_value: float) -> str:
    """The Kyra sidecar's depth groups (color.py classify_depth): Chardon / Del Bino ITA bands."""
    if ita_value > 55:
        return "fair"
    if ita_value > 41:
        return "light"
    if ita_value > 28:
        return "medium"
    if ita_value > 10:
        return "tan"
    return "deep"


# ---------- skin suitability (Monk Skin Tone scale) ----------

def mst_score(garment_hex: str, skin_hex: str) -> float:
    """0..1: how well a garment colour sits against a skin shade.

    A transparent styling heuristic, not a model. The one firm rule: a colour close to the skin itself and muted
    washes the wearer out. Everything else is wearable; contrast and saturation decide how striking it is:
      - base 0.35 for any colour that isn't close to the skin;
      - plus up to 0.65 for lightness contrast (full at 35 L*) or saturation (full at chroma 60, scaled by a
        little contrast);
      - a colour within ΔE00 14 of the skin and with chroma under 30 is scaled down towards 0.
    """
    g, s = hex_to_lab(garment_hex), hex_to_lab(skin_hex)
    contrast = abs(g[0] - s[0])
    c = chroma(g)
    by_contrast = min(1.0, contrast / 35)
    by_chroma = min(1.0, c / 60) * (0.55 + 0.45 * min(1.0, contrast / 20))
    score = 0.35 + 0.65 * max(by_contrast, by_chroma)
    near_skin = delta_e00(g, s)
    if near_skin < 14 and c < 30:
        score *= near_skin / 14
    return round(max(0.0, min(1.0, score)), 3)


def mst_profile(garment_hex: str, mst: list[dict], threshold: float) -> tuple[dict, list[int]]:
    scores = {str(m["mst"]): mst_score(garment_hex, m["hex"]) for m in mst}
    recommended = [int(k) for k, v in scores.items() if v >= threshold]
    return scores, recommended


# ---------- palettes ----------

def palette_distances(hex_: str, palettes: dict) -> dict[str, float]:
    lab = hex_to_lab(hex_)
    out = {}
    for name, pal in palettes.items():
        colours = pal["colours"]
        out[name] = round(min(delta_e00(lab, hex_to_lab(c["hex"])) for c in colours), 2)
    return out


def compatible_palettes(hex_: str, palettes: dict, max_delta: float) -> list[str]:
    """Palettes holding a colour within max_delta (CIEDE2000) of this one, nearest first."""
    dist = palette_distances(hex_, palettes)
    return [name for name, d in sorted(dist.items(), key=lambda kv: kv[1]) if d <= max_delta]


def nearest_named(hex_: str, palettes: dict) -> tuple[str, str]:
    """(colour name, palette) of the closest named palette colour."""
    lab = hex_to_lab(hex_)
    best = (math.inf, "", "")
    for name, pal in palettes.items():
        for c in pal["colours"]:
            d = delta_e00(lab, hex_to_lab(c["hex"]))
            if d < best[0]:
                best = (d, c["name"], name)
    return best[1], best[2]


# ---------- fit ----------

def fit_recommended_for(fit: str | None, rules: dict) -> dict:
    """Which builds, heights and goals a garment's fit suits (config/fit_rules.json, inverted)."""
    if not fit:
        return {"build": [], "height": [], "goals": []}
    out = {}
    for axis, key in (("build", "build"), ("height", "height"), ("goals", "goals")):
        suits = []
        for value, rule in rules[key].items():
            good, avoid = set(rule.get("good", [])), set(rule.get("avoid", []))
            if fit in avoid:
                continue
            if rule.get("all_unless_avoided") or fit in good:
                suits.append(value)
        out[axis] = suits
    return out


# ---------- files ----------

def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def pixels_of(image) -> list:
    """All pixels as tuples (Pillow 13 renamed getdata; old Pillow on Python 3.9 has only getdata)."""
    getter = getattr(image, "get_flattened_data", None) or image.getdata
    return list(getter())


# Near-duplicates: shapes this close (out of 256 bits) AND colours this close (CIEDE2000). Tuned on the pilot:
# two "different" jeans the model drew identically scored 9 / ΔE 0; different garments scored 20-110.
DUPLICATE_HAMMING, DUPLICATE_DELTA_E = 12, 5


def dhash(image, size: int = 16) -> str:
    """Perceptual difference hash (size*size bits, hex) of a PIL image, on a white background."""
    from PIL import Image

    flat = Image.new("RGB", image.size, (255, 255, 255))
    flat.paste(image.convert("RGBA"), mask=image.convert("RGBA").split()[-1])
    small = flat.convert("L").resize((size + 1, size), Image.LANCZOS)
    px = pixels_of(small)
    bits = 0
    for row in range(size):
        for col in range(size):
            left, right = px[row * (size + 1) + col], px[row * (size + 1) + col + 1]
            bits = (bits << 1) | (1 if left > right else 0)
    return f"{bits:0{size * size // 4}x}"


def hamming(a: str, b: str) -> int:
    return bin(int(a, 16) ^ int(b, 16)).count("1") if len(a) == len(b) else 1 << 16


def dominant_colour(image) -> str:
    """The garment's colour as a viewer sees it: the median of its lit mid-tones.

    Opaque pixels sorted by brightness; the darkest 35% (folds, shadows) and the brightest 15% (shine on satin,
    highlights) are left out, and the median of the rest is the colour. Taking the most common colour instead
    reported satin and deep colours far too dark (42 of 405 images over ΔE 15 from their plan, against 14).
    """
    from PIL import Image

    rgba = image.convert("RGBA").resize((128, 128), Image.LANCZOS)
    pixels = [p for p in pixels_of(rgba) if p[3] > 200] or pixels_of(rgba)
    pixels.sort(key=lambda p: 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2])
    lo = int(len(pixels) * 0.35)
    mid = pixels[lo:max(int(len(pixels) * 0.85), lo + 1)]
    median = lambda i: sorted(p[i] for p in mid)[len(mid) // 2]
    return rgb_to_hex((median(0), median(1), median(2)))


def save_webp(image, path: Path, longest: int, quality: int) -> tuple[int, int]:
    """Writes a WebP (transparency kept) scaled to `longest` px on its longest side. -> (width, height)."""
    from PIL import Image

    im = image.convert("RGBA")
    scale = min(1.0, longest / max(im.size))
    if scale < 1:
        im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))), Image.LANCZOS)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp.webp")
    im.save(tmp, "WEBP", quality=quality, method=6)
    tmp.replace(path)
    return im.width, im.height
