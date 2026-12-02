# Colour and fit reference: how to make it

The mirror no longer asks the AI about colours and fit on every visit. It reads six files in this folder,
written once with ChatGPT and checked by the team:

| File | What it holds |
|---|---|
| `colour-warm.json` | MST 1–10 × 10 colours for warm undertones |
| `colour-cool.json` | the same for cool undertones |
| `colour-neutral.json` | the same for neutral undertones |
| `fit-female.json` | per body part and proportion: the piece that suits it; styling levers per goal |
| `fit-male.json` | the same for men |
| `fit-unisex.json` | the same, for visitors who didn't pick a gender |

Steps:
1. Paste each prompt below into a **new** ChatGPT chat (six chats in total).
2. If an answer stops halfway, reply `continue`, then join the two parts into one JSON.
   For a colour file you can instead ask for `levels 1 to 5 only`, then `levels 6 to 10 only`, and merge
   the two `levels` objects.
3. Save each answer as the file name given above its prompt, in `backend/reference/` (copy only the
   JSON, from `{` to the last `}`).
4. Read them through (colour names, hex codes, wording), then run `npm run check-reference` in
   `backend/` and fix what it lists.
5. Restart the backend. Anything still missing falls back to the built-in rules.

---

## 1. `colour-warm.json`

```
You are an expert personal colour analyst writing reference data for a fashion smart-mirror. Output data only.

UNDERTONE: warm. Warm means golden, peachy or yellow-based skin.

For each Monk Skin Tone (MST) level from 1 to 10 (1 = the lightest skin, 10 = the deepest), list exactly 10 clothing colours that flatter a person with a WARM undertone at that depth:
- exactly 4 "Core": wearable base colours a whole outfit can be built on (flattering neutrals and muted shades),
- exactly 4 "Supporting": medium-strength shades that pair well with the Core colours,
- exactly 2 "Accent": the most vivid, for small touches such as accessories or one top,
- within each role, best first.

Rules:
- Every colour must suit both the undertone and the depth. Lighter levels: softer, light-to-medium colours with gentle contrast. Deeper levels: richer, more saturated, higher-contrast colours. Change gradually from level to level; no two levels may have the same 10 colours.
- For warm: favour golden, earthy, yellow-based colours (camel, olive, terracotta, mustard, rust, warm teal, cream, chocolate and similar); avoid icy, blue-based pastels and stark pure white.
- "name": a colour name shoppers recognise, 1 to 3 words. "hex": an accurate #RRGGBB code for that exact colour. No two colours in one level share a hex code.
- "reason": why this colour suits them, spoken to them ("your ..."), at most 12 words, about their undertone and depth. Never mention beauty, weight, age, race or ethnicity.

Output ONLY valid JSON (no markdown, no comments, no text before or after), exactly in this shape, with all 10 levels and 10 colours in each:
{"undertone":"warm","levels":{"1":[{"name":"Camel","hex":"#C19A6B","role":"Core","reason":"Soft camel echoes the golden warmth of your light skin."}],"2":[],"3":[],"4":[],"5":[],"6":[],"7":[],"8":[],"9":[],"10":[]}}
```

## 2. `colour-cool.json`

```
You are an expert personal colour analyst writing reference data for a fashion smart-mirror. Output data only.

UNDERTONE: cool. Cool means pink, rosy or blue-based skin.

For each Monk Skin Tone (MST) level from 1 to 10 (1 = the lightest skin, 10 = the deepest), list exactly 10 clothing colours that flatter a person with a COOL undertone at that depth:
- exactly 4 "Core": wearable base colours a whole outfit can be built on (flattering neutrals and muted shades),
- exactly 4 "Supporting": medium-strength shades that pair well with the Core colours,
- exactly 2 "Accent": the most vivid, for small touches such as accessories or one top,
- within each role, best first.

Rules:
- Every colour must suit both the undertone and the depth. Lighter levels: softer, light-to-medium colours with gentle contrast. Deeper levels: richer, more saturated, higher-contrast colours. Change gradually from level to level; no two levels may have the same 10 colours.
- For cool: favour blue-based, jewel and icy colours (navy, charcoal, cool grey, sapphire, emerald, plum, berry, raspberry, lavender, crisp white and similar); avoid orange, mustard, rust and golden browns.
- "name": a colour name shoppers recognise, 1 to 3 words. "hex": an accurate #RRGGBB code for that exact colour. No two colours in one level share a hex code.
- "reason": why this colour suits them, spoken to them ("your ..."), at most 12 words, about their undertone and depth. Never mention beauty, weight, age, race or ethnicity.

Output ONLY valid JSON (no markdown, no comments, no text before or after), exactly in this shape, with all 10 levels and 10 colours in each:
{"undertone":"cool","levels":{"1":[{"name":"Cool grey","hex":"#9AA3AD","role":"Core","reason":"Soft cool grey keeps your fair, rosy skin looking fresh."}],"2":[],"3":[],"4":[],"5":[],"6":[],"7":[],"8":[],"9":[],"10":[]}}
```

## 3. `colour-neutral.json`

```
You are an expert personal colour analyst writing reference data for a fashion smart-mirror. Output data only.

UNDERTONE: neutral. Neutral means a balance of warm and cool: neither clearly golden nor clearly pink.

For each Monk Skin Tone (MST) level from 1 to 10 (1 = the lightest skin, 10 = the deepest), list exactly 10 clothing colours that flatter a person with a NEUTRAL undertone at that depth:
- exactly 4 "Core": wearable base colours a whole outfit can be built on (flattering neutrals and muted shades),
- exactly 4 "Supporting": medium-strength shades that pair well with the Core colours,
- exactly 2 "Accent": the most vivid, for small touches such as accessories or one top,
- within each role, best first.

Rules:
- Every colour must suit both the undertone and the depth. Lighter levels: softer, light-to-medium colours with gentle contrast. Deeper levels: richer, more saturated, higher-contrast colours. Change gradually from level to level; no two levels may have the same 10 colours.
- For neutral: favour balanced, slightly muted colours that are neither strongly warm nor strongly cool (taupe, soft white, dusty rose, jade, teal, dusty blue, soft plum, mid blue and similar); avoid the extremes of both sides (neon, icy pastels, strong orange).
- "name": a colour name shoppers recognise, 1 to 3 words. "hex": an accurate #RRGGBB code for that exact colour. No two colours in one level share a hex code.
- "reason": why this colour suits them, spoken to them ("your ..."), at most 12 words, about their undertone and depth. Never mention beauty, weight, age, race or ethnicity.

Output ONLY valid JSON (no markdown, no comments, no text before or after), exactly in this shape, with all 10 levels and 10 colours in each:
{"undertone":"neutral","levels":{"1":[{"name":"Taupe","hex":"#A8998A","role":"Core","reason":"Soft taupe balances your light, neutral skin without washing it out."}],"2":[],"3":[],"4":[],"5":[],"6":[],"7":[],"8":[],"9":[],"10":[]}}
```

---

## 4–6. `fit-female.json`, `fit-male.json`, `fit-unisex.json`

Paste the same prompt three times, changing only the first line: `GENDER: female`, `GENDER: male`,
`GENDER: unisex`.

```
GENDER: female

You are an expert fashion stylist writing reference data for a fashion smart-mirror that measures a person's body (shoulder width, bust or chest, waist, hips, inseam, height) and gives fit advice. Output data only.

Write advice for this gender. For "male", "bust" means the chest. For "unisex", suggest garments anyone could wear. Garments must be generic (no brands, no shops) and can be Western or Indian wear where it fits naturally.

PART 1 - "parts": for each body part and each class below, the one fashion piece that suits that part best, and why.
- shoulders (shoulder width compared with the waist):
  "v_taper" = shoulders clearly wider than the waist; "balanced" = a natural taper; "straight" = shoulders and waist close in width; "general" = not measured.
- bust (bust or chest compared with the waist):
  "defined" = 25 cm or more larger than the waist; "gentle" = 12 to 25 cm larger; "straight" = less than 12 cm larger; "general" = not measured.
- waist (waist-to-hip ratio):
  "defined" = a clearly smaller waist than hips; "balanced" = a moderate difference; "straight" = waist close to the hips; "general" = not measured.
- hips (hip width compared with shoulder width):
  "hips_wider" = hips are the wider line; "balanced" = about equal; "shoulders_wider" = shoulders are the wider line; "general" = not measured.
- legs (inseam as a share of height):
  "long" = more than 47 percent; "balanced" = 44 to 47 percent; "short" = less than 44 percent; "general" = not measured.
Each entry has:
- "title": at most 5 words, the idea (for example "Mark your waist"),
- "piece": at most 5 words, the one garment that suits it (for example "Wrap top"),
- "tip": at most 30 words, spoken to them, why and how to wear it.
Tips may use these placeholders, which the mirror fills in: {shoulders} {bust} {waist} {hips} {inseam} {height} (numbers in cm: write "cm" after them), {whr} (waist-to-hip ratio such as 0.78), {leg_percent} (a number: write "%" after it), {core} {supporting} {accent} (the names of their best colours). Use them only where they read naturally. "general" entries must not use the number placeholders.

PART 2 - "levers": for each goal below, exactly 3 styling levers in 3 DIFFERENT categories chosen from "Tops", "Bottoms", "Footwear", "Accessories".
- "lengthen" = look longer and taller,
- "balance_shoulders" = the shoulders are the wider line: add balance lower down,
- "balance_hips" = the hips are the wider line: draw the eye up,
- "add_shape" = a straight frame: create shape and structure,
- "streamline" = a fuller middle: clean vertical lines, no bulk.
Each lever has:
- "category": one of the four categories,
- "title": at most 5 words, a generic garment (for example "High-rise straight trousers"),
- "tip": at most 20 words, why it helps; may use {core} {supporting} {accent},
- "colour_role": "Core", "Supporting" or "Accent": which of their colours it should be in.

Never mention beauty, attractiveness, weight loss, age, race or ethnicity. Keep the tone positive.

Output ONLY valid JSON (no markdown, no comments, no text before or after), exactly in this shape:
{"gender":"female","parts":{"shoulders":{"v_taper":{"title":"","piece":"","tip":""},"balanced":{"title":"","piece":"","tip":""},"straight":{"title":"","piece":"","tip":""},"general":{"title":"","piece":"","tip":""}},"bust":{"defined":{},"gentle":{},"straight":{},"general":{}},"waist":{"defined":{},"balanced":{},"straight":{},"general":{}},"hips":{"hips_wider":{},"balanced":{},"shoulders_wider":{},"general":{}},"legs":{"long":{},"balanced":{},"short":{},"general":{}}},"levers":{"lengthen":[{"category":"Bottoms","title":"","tip":"","colour_role":"Core"},{},{}],"balance_shoulders":[{},{},{}],"balance_hips":[{},{},{}],"add_shape":[{},{},{}],"streamline":[{},{},{}]}}
Every {} above must be filled in the same way as the first one of its kind.
```

---

## How the mirror uses them

- **Colours:** the visitor's undertone (warm, cool or neutral, from the sidecar) and MST level (from
  Kyra-EtoE; if missing, from the skin depth) pick one list of 10. The Skin Tone screen shows the best
  2 Core, 2 Supporting and 1 Accent with their reasons. The outfits are designed in all 10, plus neutrals.
- **Fit:** the visitor's measurements decide each part's class. Hovering a part shows that entry with
  their numbers and colours filled in. The levers come from the goal their proportions point to
  (short legs: lengthen; wider shoulders: balance_shoulders; wider hips: balance_hips; waist at least
  as wide as the hips: streamline; straight frame: add_shape).
- Edit a file, run `npm run check-reference`, restart the backend.
