# Kyra synthetic wardrobe dataset

A reusable, local library of garment images for the Kyra smart mirror, so outfit suggestions and product photos
come from stored assets instead of new image-generation calls. It is self-contained: images, a metadata
catalogue, a query API, and the scripts that build it. Nothing in the Kyra app is changed by it.

- **6 collections**: male and female × warm, cool and neutral undertones: 50 garments per men's collection and
  **85 per women's** (women are expected to be most visitors), 405 in all. Women's include tops (cami, corset,
  halter …), 12 dress styles, 7 skirts, jumpsuits, flared and wide-leg cuts, outerwear, ethnic wear, shoes and bags.
- **Skin**: every garment is scored for each of the 10 **Monk Skin Tone** shades (1 lightest to 10 deepest) and
  matched to the undertone palettes it suits (not only its own).
- **Fit analysis**: every garment's fit (slim, regular, relaxed, baggy, wide-leg, tailored …) is mapped to the
  builds, heights and Fit Analysis goals it suits, and `recommendFits()` tells you which fits to suggest for a
  person, with the reasons.
- **Small**: 768 px WebP images with transparency plus 256 px thumbnails, about 40–70 KB per garment.

Status and numbers (items per collection, storage, what's still missing, cost so far): **[REPORT.md](REPORT.md)**.
Design: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Where images may come from, and why: [docs/SOURCES.md](docs/SOURCES.md).

## Query it

Node 18+, no install needed.

```bash
node api/cli.mjs examples                                             # the brief's three example queries
node api/cli.mjs --gender male --category shirt --compatibleWith warm
node api/cli.mjs --gender female --category formal --compatibleWith cool
node api/cli.mjs --category jacket --colorFamily neutral --style casual --compatibleWith warm,neutral
node api/cli.mjs --gender male --mst 8 --build broad --goal longer --limit 5
node api/cli.mjs fits --group bottom --build slim --height tall --goal add      # baggy? slim? regular?
node api/cli.mjs mst --hex "#A07E56"                                  # a skin colour -> MST shade
```

From code:

```js
import { openCatalogue } from './api/catalogue.mjs';
const wardrobe = openCatalogue();            // or openCatalogue('/path/to/synthetic-wardrobe-dataset')

const { total, items } = wardrobe.query({
  gender: 'male', category: ['shirt', 't-shirt'], compatibleWith: 'warm',
  mst: 7, build: 'broad', height: 'average', goal: 'balance', occasion: 'office',
  verifiedOnly: true, limit: 5,
});
// items[i]: all metadata + score + image_file / thumb_file (absolute) and image_path / thumb_path (relative)

wardrobe.recommendFits({ group: 'jeans', build: 'slim', height: 'tall', goal: 'add' });
// [{ fit: 'relaxed', score: 3, reasons: [...] }, { fit: 'wide-leg', … }, …, { fit: 'skinny', avoid: true, … }]
```

Filters: `gender`, `palette` (the collection), `compatibleWith` (all listed palettes), `category`, `subcategory`,
`occasion`, `style`, `fit`, `fabric` (part of the word), `color` (a hex within `colorTolerance` ΔE, default 15,
or a colour word), `colorFamily` (`neutral` / `colour`), `mst` (1–10), `build`, `height`, `goal`,
`verifiedOnly`, `includeDuplicates`, `limit`, `offset`. Lists mean "any of". Shoes and accessories have no fit,
so body filters never leave them out.

Over HTTP, for services not in Node: `node api/server.mjs --port 4100`, then
`GET /items?gender=male&category=shirt&mst=7`, `GET /items/M_WARM_006`, `GET /fits?group=bottom&build=slim`,
`GET /mst?hex=%23A07E56`. It listens on 127.0.0.1 only and returns JSON, never image bytes.

## Integrating with the Kyra backend

The mirror already measures everything a query needs. In the backend, after the capture
(`session.profile`, built in `backend/src/lib/mirror.js` `profileFrom`):

```js
const p = session.profile;
const lab = p.skinMeasurement?.lab;                                    // { L, a, b } from the sidecar
const mst = lab ? wardrobe.mstFromLab([lab.L, lab.a, lab.b])
                : wardrobe.mstForDepth(p.skinDepth || 'medium')[0];     // fallback: the depth group's lightest shade
const palette = p.olive ? 'neutral' : p.skinUndertone;                 // olive: neutral, which suits warm too

const pick = (category) => wardrobe.query({
  gender: session.gender, category, compatibleWith: palette, mst,
  build: p.build, height: p.heightImpression, verifiedOnly: true, limit: 3,
}).items;
const outfit = { top: pick(['shirt', 't-shirt'])[0], bottom: pick(['trousers', 'jeans'])[0], shoes: pick('footwear')[0] };
```

- **Product photos**: serve `item.image_file` (or `thumb_file` in lists) instead of generating one; the
  backend's product-photo route already serves files by key.
- **Fit Analysis screen**: `recommendFits({ group, build: p.build, height: p.heightImpression, goal })` gives
  the fits to suggest and the reason to show.
- **Gender**: queries need `gender`. The kiosk only knows it on some onboarding paths today; ask
  (Menswear / Womenswear) on the others, or fall back to the AI designer.

## Deploying to the mirror

The mirror needs only `api/`, `config/`, `catalogue/catalogue.json`, `schema/` and `wardrobe/`. Leave out
`cache/` (raw PNGs kept for development), `logs/`, `plan/`, `tools/` and `tests/`. Paths in the catalogue are
relative, so the folder can live anywhere.

## Building and extending it

Python 3.9+ with Pillow (`pip install -r requirements.txt`).

```bash
python tools/plan_items.py                       # the 405 planned garments -> plan/items.plan.json
python tools/generate.py --dry-run               # what's missing and what it would cost; spends nothing
python tools/generate.py --collection male/warm --max-usd 3 --env-file ../.env   # backend/.env (in the repo: backend/wardrobe-dataset)
python tools/import_existing.py                  # the project's existing wardrobe photos (flagged unverified)
python tools/build_catalogue.py                  # catalogue/catalogue.json + REPORT.md
python -m pytest tests -q && node --test tests/api.test.mjs
swiftc -O tools/check_text.swift -o /tmp/check_text && ls wardrobe/*/*/*.webp | /tmp/check_text   # text / logos (macOS)
```

- **Adding garments**: add slots to `MALE` / `FEMALE` in `tools/plan_items.py`. New ids are appended per
  collection, so existing ids never change. Then dry-run, generate, build.
- **Generation never repeats work**: existing images are skipped, raw images are cached by prompt, `--max-usd`
  caps each run, failures retry only when it can help, every call is logged to `logs/generation.jsonl`. To
  remake an image on purpose: `--ids M_WARM_006 --force`.
- **Colours**: the catalogue stores the colour **measured** from each image (`primary_color`: the median of its
  lit mid-tones) next to the one asked for (`planned_color`, `color_error_de00`); palette and skin scores use the
  measured one. After changing the measurement: `python tools/remeasure_colours.py`, then build.
- **Text and logos**: the prompts forbid them, but a model can still draw one (it happened once: a made-up brand
  name on a saree, since regenerated). `tools/check_text.swift` finds them with Apple's text recognition.
- **Tuning**: palettes in `config/palettes.json`, fit rules in `config/fit_rules.json` (the reasons are
  visitor-facing text), the skin rule in `tools/common.py` `mst_score`. Rebuild the catalogue after a change.
- **Licensing**: `commercial_usage_verified` is `true` only for synthetic images. Imported Kyra photos are
  `false` until their origin is confirmed; use `verifiedOnly: true` in production.

Monk Skin Tone scale: Monk, E. (2019). *Monk Skin Tone Scale*. skintone.google. Licensed under CC BY 4.0.
