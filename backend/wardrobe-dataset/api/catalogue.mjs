// The Kyra wardrobe catalogue: query garments by gender, palette, category, colour, occasion, style, fabric,
// fit, skin shade (Monk Skin Tone 1–10) and body (build / height / goal). Node 18+, no dependencies.
//
//   import { openCatalogue } from './api/catalogue.mjs';
//   const wardrobe = openCatalogue();                       // or openCatalogue('/path/to/synthetic-wardrobe-dataset')
//   wardrobe.query({ gender: 'male', category: 'shirt', palette: 'warm', mst: 7, build: 'broad', limit: 5 });
//   wardrobe.recommendFits({ group: 'bottom', build: 'slim', height: 'tall', goal: 'add' });
//   wardrobe.mstFromLab([62, 12, 20]);                      // the sidecar's skin L*a*b* -> MST shade
//
// Results carry metadata and paths (relative to the dataset folder, plus absolute ones), never image bytes.
// The catalogue is read on first use and re-read only when catalogue.json changes; images are never loaded.

import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const asList = (value) => (value == null ? [] : Array.isArray(value) ? value : [value]).map((v) => String(v).toLowerCase());
const GROUP_OF = { 't-shirt': 'top', top: 'top', shirt: 'top', sweater: 'top', jumpsuit: 'jumpsuit', trousers: 'bottom', jeans: 'bottom', shorts: 'bottom', skirt: 'skirt', dress: 'dress', jacket: 'outerwear', formal: 'outerwear', ethnic: 'ethnic' };

// ---- colour (sRGB -> CIELAB, CIEDE2000), the same maths as tools/common.py ----
function hexToLab(hex) {
  const h = String(hex).replace('#', '');
  const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [0, 2, 4].map((i) => lin(parseInt(h.slice(i, i + 2), 16)));
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const fy = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const fz = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function deltaE00([L1, a1, b1], [L2, a2, b2]) {
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h1p = ((Math.atan2(b1, a1p) / rad) + 360) % 360;
  const h2p = ((Math.atan2(b2, a2p) / rad) + 360) % 360;
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) dhp = Math.abs(h2p - h1p) <= 180 ? h2p - h1p : h2p - h1p > 180 ? h2p - h1p - 360 : h2p - h1p + 360;
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lbp = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hbp = h1p + h2p;
  if (C1p * C2p !== 0) hbp = Math.abs(h1p - h2p) <= 180 ? (h1p + h2p) / 2 : h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  const T = 1 - 0.17 * Math.cos((hbp - 30) * rad) + 0.24 * Math.cos(2 * hbp * rad) + 0.32 * Math.cos((3 * hbp + 6) * rad) - 0.2 * Math.cos((4 * hbp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp;
  const Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

export function openCatalogue(datasetDir = DEFAULT_DIR) {
  const file = path.join(datasetDir, 'catalogue', 'catalogue.json');
  const readJson = (rel) => JSON.parse(readFileSync(path.join(datasetDir, rel), 'utf8'));
  let cache = null; // { mtimeMs, items, byId }
  let configs = null;

  function load() {
    const { mtimeMs } = statSync(file);
    if (!cache || cache.mtimeMs !== mtimeMs) {
      const items = readJson('catalogue/catalogue.json').items;
      cache = { mtimeMs, items, byId: new Map(items.map((i) => [i.item_id, i])), labs: new Map() };
    }
    return cache;
  }
  const config = () => (configs ||= { mst: readJson('config/mst.json'), fit: readJson('config/fit_rules.json') });
  const labOf = (item) => {
    const c = load();
    if (!c.labs.has(item.item_id)) c.labs.set(item.item_id, hexToLab(item.primary_color));
    return c.labs.get(item.item_id);
  };
  const withPaths = (item, score) => ({
    ...item,
    ...(score !== undefined ? { score: Math.round(score * 1000) / 1000 } : {}),
    image_file: path.join(datasetDir, item.image_path),
    thumb_file: path.join(datasetDir, item.thumb_path),
  });

  /**
   * filters (all optional; lists mean "any of"):
   *   gender                'male' | 'female' (unisex items always match)
   *   palette               the collection: 'warm' | 'cool' | 'neutral'
   *   compatibleWith        palette(s) the garment must suit, all of them, e.g. ['warm', 'neutral']
   *   category, subcategory, occasion, style, fit
   *   fabric                matches part of the fabric, e.g. 'linen'
   *   color                 a hex ('#B87543', within colorTolerance ΔE00, default 15) or a colour word ('olive')
   *   colorFamily           'neutral' (low-saturation colours) | 'colour'
   *   mst                   1–10: only garments recommended for that skin shade, ranked by its score
   *   build, height, goal   'slim'|'medium'|'broad', 'petite'|'average'|'tall', 'longer'|'balance'|'add'|'reduce'
   *   verifiedOnly          leave out assets whose commercial use isn't verified (use in production)
   *   includeDuplicates     near-duplicates are left out unless true
   *   limit (20), offset (0)
   * -> { total, items: [...metadata, score, image_file, thumb_file] }, best first.
   */
  function query(filters = {}) {
    const f = filters;
    const want = (key) => asList(f[key]);
    const gender = want('gender');
    const palette = want('palette');
    const compatibleWith = want('compatibleWith');
    const [category, subcategory, occasion, style, fit] = ['category', 'subcategory', 'occasion', 'style', 'fit'].map(want);
    const fabric = f.fabric ? String(f.fabric).toLowerCase() : null;
    const colorHex = typeof f.color === 'string' && /^#?[0-9a-f]{6}$/i.test(f.color) ? hexToLab(f.color.startsWith('#') ? f.color : `#${f.color}`) : null;
    const colorWord = f.color && !colorHex ? String(f.color).toLowerCase() : null;
    const tolerance = Number(f.colorTolerance) || 15;
    const mst = f.mst != null ? Number(f.mst) : null;

    const matches = load().items.filter((item) => {
      if (gender.length && item.gender_category !== 'unisex' && !gender.includes(item.gender_category)) return false;
      if (palette.length && !palette.includes(item.undertone_palette)) return false;
      if (compatibleWith.length && !compatibleWith.every((p) => item.compatible_palettes.includes(p))) return false;
      if (category.length && !category.includes(item.category)) return false;
      if (subcategory.length && !subcategory.includes(String(item.subcategory).toLowerCase())) return false;
      if (occasion.length && !item.occasion.some((o) => occasion.includes(o.toLowerCase()))) return false;
      if (style.length && !item.style.some((s) => style.includes(s.toLowerCase()))) return false;
      if (fit.length && !fit.includes(String(item.fit).toLowerCase())) return false;
      if (fabric && !String(item.fabric || '').toLowerCase().includes(fabric)) return false;
      if (colorHex && deltaE00(labOf(item), colorHex) > tolerance) return false;
      if (colorWord && !`${item.color_name} ${item.nearest_palette_color}`.toLowerCase().includes(colorWord)) return false;
      if (f.colorFamily) {
        const [, a, b] = labOf(item);
        const neutral = Math.hypot(a, b) < 18;
        if ((f.colorFamily === 'neutral') !== neutral) return false;
      }
      if (mst && !item.mst_recommended.includes(mst)) return false;
      // Shoes and accessories have no fit: they suit any body, so body filters never leave them out.
      if (item.fit) {
        if (f.build && !item.fit_recommended_for.build.includes(f.build)) return false;
        if (f.height && !item.fit_recommended_for.height.includes(f.height)) return false;
        if (f.goal && !item.fit_recommended_for.goals.includes(f.goal)) return false;
      }
      if (f.verifiedOnly && !item.commercial_usage_verified) return false;
      if (!f.includeDuplicates && item.duplicate_of) return false;
      return true;
    });

    // Rank: skin shade fit, palette fit (first compatible palette = the closest), colour closeness, verified.
    const scored = matches.map((item) => {
      let score = 0;
      if (mst) score += item.mst_scores[String(mst)] ?? 0;
      const target = palette[0] || compatibleWith[0];
      if (target) score += item.compatible_palettes[0] === target ? 0.5 : item.compatible_palettes.includes(target) ? 0.25 : 0;
      if (colorHex) score += Math.max(0, 1 - deltaE00(labOf(item), colorHex) / tolerance) * 0.5;
      if (item.commercial_usage_verified) score += 0.05;
      return { item, score };
    });
    scored.sort((a, b) => b.score - a.score || a.item.item_id.localeCompare(b.item.item_id));
    const offset = Number(f.offset) || 0;
    const limit = f.limit === 0 ? scored.length : Number(f.limit) || 20;
    return { total: scored.length, items: scored.slice(offset, offset + limit).map(({ item, score }) => withPaths(item, score)) };
  }

  /** One asset by id, with paths; null if unknown. */
  function get(itemId) {
    const item = load().byId.get(itemId);
    return item ? withPaths(item) : null;
  }

  /**
   * Fit analysis: which fits to recommend for a person, best first, with the reasons.
   * group: 'top' | 'bottom' | 'dress' | 'skirt' | 'outerwear' | 'ethnic', or a category ('jeans' -> bottom).
   * build, height, goal: as in query(). -> [{ fit, score, reasons, avoid }]
   */
  function recommendFits({ group = 'top', build, height, goal } = {}) {
    const rules = config().fit;
    const g = GROUP_OF[group] || group;
    const vocabulary = rules.vocabulary[g] || [];
    const axes = [['build', build, rules.build], ['height', height, rules.height], ['goal', goal, rules.goals]].filter(([, value]) => value);
    return vocabulary
      .map((fit) => {
        let score = 0;
        const reasons = [];
        let avoid = false;
        for (const [axis, value, table] of axes) {
          const rule = table[value];
          if (!rule) continue;
          if ((rule.avoid || []).includes(fit)) {
            avoid = true;
            reasons.push(`${axis} ${value}: avoid. ${rule.reason}`);
          } else if (rule.all_unless_avoided || (rule.good || []).includes(fit)) {
            score += 1;
            reasons.push(`${axis} ${value}: ${rule.reason}`);
          }
        }
        return { fit, score: avoid ? -1 : score, avoid, reasons };
      })
      .sort((a, b) => b.score - a.score || vocabulary.indexOf(a.fit) - vocabulary.indexOf(b.fit));
  }

  /** The Monk Skin Tone shade (1–10) nearest a measured skin colour: CIELAB [L, a, b] (as the sidecar reports it). */
  function mstFromLab(lab) {
    const shades = config().mst.shades;
    let best = shades[0];
    let bestD = Infinity;
    for (const s of shades) {
      const d = deltaE00(lab, s.lab);
      if (d < bestD) [best, bestD] = [s, d];
    }
    return best.mst;
  }

  const mstFromHex = (hex) => mstFromLab(hexToLab(hex));
  /** The MST shades whose swatches fall in a Kyra sidecar depth group ('fair' … 'deep'). */
  const mstForDepth = (depth) => config().mst.shades.filter((s) => s.kyra_depth === depth).map((s) => s.mst);

  return { query, get, recommendFits, mstFromLab, mstFromHex, mstForDepth, count: () => load().items.length, datasetDir };
}
