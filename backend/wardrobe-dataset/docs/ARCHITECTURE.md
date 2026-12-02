# Architecture: the Kyra synthetic wardrobe dataset

A self-contained, portable folder: images, metadata, the scripts that build it and a query API. The Kyra app reads
it; nothing in the app's code is changed by it. Every path in the catalogue is relative to this folder, so the
folder can be moved or copied to the mirror as one unit.

## Layout

```
synthetic-wardrobe-dataset/
├── README.md                    setup, querying, integration with the Kyra backend
├── REPORT.md                    generated: counts, storage, gaps, generation cost
├── docs/ARCHITECTURE.md         this file
├── docs/SOURCES.md              dataset discovery and licensing decisions
├── schema/item.schema.json      the metadata schema (JSON Schema)
├── config/
│   ├── palettes.json            warm / cool / neutral palettes (named colours with hex)
│   ├── mst.json                 Monk Skin Tone scale 1–10: swatches, CIELAB, Kyra depth groups
│   └── fit_rules.json           which fits suit which build / height / goal
├── plan/items.plan.json         the 405 planned garments (what to generate), from tools/plan_items.py
├── catalogue/catalogue.json     the metadata database: one record per asset, no image data
├── wardrobe/<gender>/<palette>/ images: <item_id>.webp (768 px) and thumbs/<item_id>.webp (256 px)
├── wardrobe/imported/<gender>/  the existing Kyra wardrobe photos, re-encoded, flagged "unverified"
├── logs/generation.jsonl        every image API call: item, status, tokens, cost
├── api/catalogue.mjs            query API (Node, no dependencies), for the Kyra backend
├── api/cli.mjs                  the same queries from a terminal
├── tools/*.py                   plan, generate, import, build catalogue + report (Python 3.9+, Pillow)
└── tests/                       Python and Node tests
```

## Pipeline (each step is re-runnable and skips work already done)

1. **Plan** (`tools/plan_items.py`): 6 collections, 50 garments per men's collection and 85 per women's (a richer
   range for the main customers), from a fixed taxonomy (category, subcategory, colour from that collection's
   palette, fit, fabric, style, occasion). Deterministic: the same plan every run, so item ids are stable; new
   garments are appended, never inserted.
2. **Look up before generating**: an item whose image exists is skipped; a planned item that matches an
   existing asset (same gender, category, near-identical colour) is reported as covered.
3. **Estimate** (`tools/generate.py --dry-run`): the number of images to make and their cost from the model's
   prices, before anything is spent.
4. **Generate** in batches with a retry limit, a per-run spending cap, and a log line per call. Each image is
   checked for near-duplicates (perceptual hash) and re-encoded small (WebP, transparency kept) with a thumbnail.
5. **Import** (`tools/import_existing.py`): the existing `wardrobe/` photos, de-duplicated, re-encoded and
   described, flagged `commercial_usage_verified: false`.
6. **Build** (`tools/build_catalogue.py`): computes each record's colour metadata (dominant colour, compatible
   palettes, MST suitability) and fit metadata, validates it against the schema, writes `catalogue.json` and
   `REPORT.md`.

## Metadata schema (one record per asset)

The spec's fields, plus three additions the mirror needs (marked ✚):

| Field | Example | Notes |
|---|---|---|
| `item_id` | `M_WARM_001` | stable; never reused |
| `gender_category` | `male` | `male` · `female` · `unisex` |
| `undertone_palette` | `warm` | the collection it belongs to |
| `category` / `subcategory` | `shirt` / `oxford` | category from the spec's list |
| `primary_color` / `color_name` | `#B87543` / `Camel` | |
| `compatible_palettes` | `["warm","neutral"]` | computed from colour distance to each palette, not hand-assigned |
| ✚ `mst_scores` / `mst_recommended` | `{"1":0.42,…,"10":0.91}` / `[4,5,…,10]` | suitability for each Monk Skin Tone shade, 0–1 |
| ✚ `fit` / `fit_recommended_for` | `slim` / `{"build":["slim","medium"],"height":[…],"goals":[…]}` | from `config/fit_rules.json` |
| `style`, `occasion`, `fabric`, `pattern` | `["smart-casual"]`, `["office"]`, `cotton` | |
| `image_path`, `thumb_path` | `wardrobe/male/warm/M_WARM_001.webp` | relative to the dataset folder |
| `width`, `height`, `bytes`, `sha256`, `phash` | | for storage reports and duplicate detection |
| `source`, `commercial_usage_verified`, `license_note` | `synthetic`, `true` | provenance |
| `prompt`, `model`, `generated_at` | | how a synthetic image was made (regenerable) |

## Skin: undertone × Monk Skin Tone

- **Undertone** (warm / cool / neutral) is what the Kyra sidecar already measures; it picks the collection.
- **Depth** uses the 10-shade Monk Skin Tone scale (CC BY 4.0, skintone.google). `config/mst.json` maps each MST
  shade to the sidecar's own depth groups (fair, light, medium, tan, deep), so the mirror's existing measurement
  converts to an MST shade (`mstFromLab()` in the API: nearest swatch in CIELAB).
- **MST suitability of a garment** is a transparent rule, not a model: a garment suits a skin shade when it
  contrasts enough in lightness *or* is saturated enough to stand apart, and it scores low when it is both close
  to the skin's lightness and muted (the "washed-out" case). Scores are 0–1 for each of the 10 shades.

## Fit analysis

Each garment has one fit from a fixed vocabulary per category (tops: slim, regular, relaxed, oversized,
tailored, cropped, fitted; bottoms: skinny, slim, straight, tapered, relaxed, wide-leg, baggy, high-rise, flared;
dresses: bodycon, fitted, A-line, shift, wrap, maxi, fit-and-flare; jumpsuits; skirts; etc.). `config/fit_rules.json` turns the mirror's measurements into recommendations, using its own
vocabulary: build (slim / medium / broad), height impression (petite / average / tall) and the Fit Analysis
goals (look longer, balance width, add volume, reduce volume). Queries can ask "fits that suit a broad build who
wants to look longer", and results are ranked by how many of those the garment's fit suits.

## Query API

`api/catalogue.mjs` loads `catalogue.json` on first use (metadata only, ~0.5 KB per item) and never reads
images. Filters: gender, undertone palette, compatible palette(s), category, subcategory, colour (hex with a
ΔE tolerance, or a colour name), occasion, style, fabric, fit, MST shade, build / height / goal, verified-only.
Results come back ranked and carry paths and metadata, never image bytes.

## Storage budget

768 px WebP with transparency (typically 40–90 KB) plus a 256 px thumbnail (5–15 KB): about 460 items ≈ 30–40 MB.
Exact numbers are in `REPORT.md` after each build.

## Cost control

Existing-asset lookup before generation, a hash cache, a dry-run estimate, a per-run spending cap
(`--max-usd`), batch size and retry limits, and an append-only usage log. An existing image is never regenerated
unless `--force` names it.
