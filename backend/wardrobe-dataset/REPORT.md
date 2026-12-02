# Kyra wardrobe dataset: report

Built 15 November 2026, 16:41 UTC by `tools/build_catalogue.py`. Regenerate it after any change.

## Item counts

| Collection | Planned | Generated | Missing |
|---|---|---|---|
| Male – warm | 50 | 50 | 0 |
| Male – cool | 50 | 50 | 0 |
| Male – neutral | 50 | 50 | 0 |
| Female – warm | 85 | 85 | 0 |
| Female – cool | 85 | 85 | 0 |
| Female – neutral | 85 | 85 | 0 |
| **Total synthetic** | **405** | **405** | **0** |

Plus **57 imported** existing Kyra photos (male 42, female 15), flagged `commercial_usage_verified: false`. 6 identical copies were skipped and 14 photos without item data were left out.

### By category (all assets)

| Category | Male | Female |
|---|---|---|
| accessory | 9 | 9 |
| dress | 0 | 36 |
| ethnic | 18 | 30 |
| footwear | 26 | 18 |
| formal | 15 | 12 |
| jacket | 19 | 21 |
| jeans | 17 | 19 |
| jumpsuit | 0 | 6 |
| shirt | 28 | 25 |
| shorts | 3 | 0 |
| skirt | 0 | 22 |
| sweater | 13 | 15 |
| t-shirt | 26 | 16 |
| top | 0 | 18 |
| trousers | 18 | 23 |

## Storage

| | Size |
|---|---|
| Images (768 px WebP) | 36.0 MB (76 KB average) |
| Thumbnails (256 px WebP) | 3.7 MB |
| Catalogue metadata | 1080 KB |
| **Total for the mirror** | **40.8 MB** |

`cache/` (raw generated PNGs, kept so re-encoding never pays twice) and `logs/` are for development and are not needed on the mirror.

## Generation cost

- API calls: 406 succeeded, 412 failed attempts (retried, or refused: see the log).
- Spent: **$6.27** in total, from the API's reported usage: 6 at medium quality ($0.0442 each), 400 at low quality ($0.0150 each).
- Every call is in `logs/generation.jsonl`.

## Quality checks

- Colour accuracy: catalogue colours are measured from each image. 14 synthetic images landed more than ΔE 15 from the planned colour: F_COOL_007, F_COOL_039, F_COOL_053, F_COOL_078, F_NEUTRAL_047, F_NEUTRAL_048, F_WARM_058, M_COOL_006, M_COOL_029, M_NEUTRAL_037, M_WARM_010, M_WARM_017, M_WARM_046, M_WARM_049.
- Near-duplicates (same shape and colour): 4: M_EXT_032≈M_EXT_004, M_NEUTRAL_021≈M_NEUTRAL_019, M_WARM_019≈M_COOL_015, M_WARM_021≈M_COOL_020.

## Skin-tone coverage (Monk Skin Tone 1–10)

How many assets are recommended for each shade (mst_score ≥ 0.5). A low number is a gap to fill.

| MST | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|
| male | 155 | 151 | 155 | 142 | 148 | 159 | 175 | 170 | 157 | 157 |
| female | 223 | 218 | 225 | 214 | 224 | 223 | 243 | 244 | 230 | 240 |

## Fit coverage

Garments suitable for each build, height and goal (config/fit_rules.json).

| | Male | Female |
|---|---|---|
| build: slim | 115 | 178 |
| build: medium | 157 | 243 |
| build: broad | 115 | 157 |
| height: petite | 121 | 151 |
| height: average | 157 | 243 |
| height: tall | 118 | 166 |
| goals: longer | 63 | 125 |
| goals: balance | 97 | 127 |
| goals: add | 36 | 101 |
| goals: reduce | 121 | 109 |

## Licensing

- 405 assets verified for commercial use (synthetic).
- 57 not verified (imported Kyra photos): confirm their origin, then set the flag, or leave them out with `verifiedOnly`.
- Sources and decisions: `docs/SOURCES.md`.
