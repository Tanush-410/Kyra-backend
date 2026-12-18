import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fitGoal, fitValues } from '../../../Kyra-UI-V1/src/lib/fitAnalysis.js';
import { nearestColor } from './colors.js';
import { mstLevel } from './reference.js';

// Outfits from the wardrobe dataset (synthetic-wardrobe-dataset: garment images + catalogue.json + its query
// API) instead of the AI designer: no design call, and every piece has a real product image to show.
//
// loadWardrobe(dir) opens the dataset's own API (api/catalogue.mjs); null when the folder isn't there (then the
// AI designs, as before). wardrobeOptions() picks three outfits of one top, bottom, shoes and accessory for the
// visitor's gender, undertone, Monk Skin Tone level, build, height and Fit Analysis goal, closest to their
// palette first. When too few pieces match, the filters are loosened one at a time (colour family, style, goal,
// build and height, skin level, undertone) rather than showing nothing.

export async function loadWardrobe(dir, log) {
  const api = dir ? path.join(dir, 'api', 'catalogue.mjs') : null;
  if (!api || !existsSync(api) || !existsSync(path.join(dir, 'catalogue', 'catalogue.json'))) {
    log?.info({ dir }, 'No wardrobe dataset: outfits are designed by the AI');
    return null;
  }
  try {
    const { openCatalogue } = await import(pathToFileURL(api).href);
    const catalogue = openCatalogue(dir);
    log?.info({ dir, items: catalogue.count() }, 'Wardrobe dataset loaded: outfits come from it (no design call)');
    return catalogue;
  } catch (error) {
    log?.warn({ dir, error: error.message }, 'Wardrobe dataset unreadable: outfits are designed by the AI');
    return null;
  }
}

// The dataset's categories for each of the mirror's pieces (lib/outfit-design.js PIECES).
const SOURCES = {
  top: { female: ['top', 't-shirt', 'shirt', 'sweater'], male: ['t-shirt', 'shirt', 'sweater'] },
  bottom: { female: ['trousers', 'jeans', 'skirt'], male: ['trousers', 'jeans', 'shorts'] },
  onepiece: { female: ['dress', 'jumpsuit', 'ethnic'], male: [] },
  outerwear: { female: ['jacket', 'formal'], male: ['jacket', 'formal'] },
  shoes: { female: ['footwear'], male: ['footwear'] },
  accessory: { female: ['accessory'], male: ['accessory'] }
};

const SEPARATES_ORDER = ['top', 'bottom', 'shoes', 'accessory'];
const ONEPIECE_ORDER = ['onepiece', 'outerwear', 'shoes', 'accessory'];

// Option 1 relaxed, 2 smart, 3 a bolder statement (like the AI's brief). family: a colourful or a neutral piece.
const LOOKS = [
  { title: 'Easy everyday', kind: 'onepiece', style: ['casual', 'smart-casual'], family: { onepiece: 'colour', shoes: 'neutral' } },
  { title: 'Smart edit', kind: 'separates', style: ['smart-casual', 'formal'], family: { bottom: 'neutral', shoes: 'neutral' } },
  { title: 'Bold statement', kind: 'separates', style: ['casual', 'smart-casual', 'evening'], family: { top: 'colour', accessory: 'colour' } }
];

// The kiosk's Fit Analysis goal (lib/fitAnalysis.js) in the dataset's words (config/fit_rules.json).
const CATALOGUE_PALETTES = ['warm', 'cool', 'neutral'];
const GOAL = { lengthen: 'longer', balance_shoulders: 'balance', balance_hips: 'balance', add_shape: 'add', streamline: 'reduce' };
const GOAL_TEXT = { longer: 'lengthen your line', balance: 'balance your proportions', add: 'add shape', reduce: 'keep lines clean' };
const GOAL_WHY = {
  balance_shoulders: 'Balances broader shoulders',
  balance_hips: 'Balances fuller hips',
  lengthen: 'Helps lengthen your line',
  add_shape: 'Adds shape and definition',
  streamline: 'Keeps lines clean and streamlined'
};

/** What the wardrobe needs to know about a visitor, from the session's profile. */
export function wardrobeProfile(profile, gender) {
  const values = fitValues(profile);
  const measured = Object.values(values).some((v) => v != null);
  const fitGoalKey = measured ? fitGoal(values, gender) : null;
  return {
    gender,
    // The catalogue's pieces are tagged warm, cool or neutral only. Olive skin (a green-yellow cast) is matched
    // with the neutral pieces, as before 18 Dec; 'olive' asked for pieces no item has, so every filter was
    // dropped. undertone is what the visitor is told.
    palette: CATALOGUE_PALETTES.includes(profile?.skinUndertone) && !profile?.olive ? profile.skinUndertone : 'neutral',
    undertone: profile?.olive ? 'olive' : CATALOGUE_PALETTES.includes(profile?.skinUndertone) ? profile.skinUndertone : 'neutral',
    mst: mstLevel(profile),
    build: ['slim', 'medium', 'broad'].includes(profile?.build) ? profile.build : null,
    height: ['petite', 'average', 'tall'].includes(profile?.heightImpression) ? profile.heightImpression : null,
    goal: fitGoalKey ? GOAL[fitGoalKey] || null : null,
    goalKey: fitGoalKey
  };
}

/**
 * Three outfits from the wardrobe, or [] when the gender is unknown or too few pieces exist.
 * shown: a Set of item ids already shown this visit (updated here), so "new outfits" are new.
 * palette: the visitor's colours ({ hex }), to prefer pieces close to them. avoid: colour words to leave out.
 */
export function wardrobeOptions({ wardrobe, profile, gender, palette = [], shown = new Set(), avoid = [] }) {
  if (!wardrobe || (gender !== 'female' && gender !== 'male')) {
    return [];
  }
  const who = wardrobeProfile(profile, gender);
  const avoidWords = avoid.map((word) => String(word).toLowerCase()).filter(Boolean);
  const used = new Set(shown);

  const pick = (piece, look) => {
    const categories = SOURCES[piece]?.[gender] || [];
    if (!categories.length) {
      return null;
    }
    const base = { gender, category: categories, verifiedOnly: true, limit: 0 };
    // Strictest first; each step drops one filter.
    const steps = [
      { compatibleWith: who.palette, mst: who.mst, build: who.build, height: who.height, goal: who.goal, style: look.style, colorFamily: look.family?.[piece] },
      { compatibleWith: who.palette, mst: who.mst, build: who.build, height: who.height, goal: who.goal, style: look.style },
      { compatibleWith: who.palette, mst: who.mst, build: who.build, height: who.height, goal: who.goal },
      { compatibleWith: who.palette, mst: who.mst, build: who.build, height: who.height },
      { compatibleWith: who.palette, mst: who.mst },
      { compatibleWith: who.palette },
      {}
    ];
    for (const step of steps) {
      const filters = Object.fromEntries(Object.entries({ ...base, ...step }).filter(([, v]) => v != null));
      const candidates = wardrobe
        .query(filters)
        .items.filter((item) => !used.has(item.item_id))
        .filter((item) => !avoidWords.some((word) => `${item.color_name} ${item.nearest_palette_color}`.toLowerCase().includes(word)))
        .map((item) => ({ item, rank: item.score + closeness(item.primary_color, palette) }))
        .sort((a, b) => b.rank - a.rank);
      if (candidates.length) {
        return candidates[0].item;
      }
    }
    return null;
  };

  const options = [];
  for (const look of LOOKS) {
    const wantsOnepiece = look.kind === 'onepiece' && gender === 'female';
    const order = wantsOnepiece ? ONEPIECE_ORDER : SEPARATES_ORDER;
    const items = [];
    for (const piece of order) {
      const item = pick(piece, look);
      if (item) {
        used.add(item.item_id);
        items.push(toPiece(piece, item));
      }
    }

    const onepiece = items.find((i) => i.category === 'onepiece');
    const top = items.find((i) => i.category === 'top');
    const bottom = items.find((i) => i.category === 'bottom');
    const hasBody = onepiece || (top && bottom);
    if (!hasBody) {
      continue;
    }

    const lead = onepiece || top;
    const pair = onepiece ? items.find((i) => i.category === 'outerwear') || items.find((i) => i.category === 'shoes') : bottom;
    options.push({
      option: options.length + 1,
      title: look.title,
      summary: (pair ? `${described(lead)} with ${lower(described(pair))}.` : `${described(lead)}.`).slice(0, 160),
      reasoning: `Picked for your ${who.undertone || who.palette} undertone and skin tone${who.goal ? `, to ${GOAL_TEXT[who.goal]}` : ''}.`,
      source: 'wardrobe',
      items
    });
  }
  if (options.length < 3) {
    return [];
  }
  for (const option of options) {
    for (const item of option.items) {
      shown.add(item.wardrobeId);
    }
  }
  return options;
}

/**
 * 0–100: how well one garment suits this visitor (the product card's "% Match"). Each signal the mirror
 * knows about the visitor is worth points: skin shade (Monk Skin Tone score, 40), undertone (25: made for
 * it, or 15: also works with it), build, height and Fit Analysis goal (20 between them), and how close the
 * colour is to the visitor's palette (15, ΔE00 under 30 counts). A signal that isn't known for this visitor
 * doesn't count against the garment: the total is out of what could be known. null when nothing is known.
 */
export function matchPercent(item, who, palette = []) {
  let got = 0;
  let out = 0;
  if (who.mst) {
    out += 40;
    got += 40 * clamp01(item.mst_scores?.[String(who.mst)] ?? 0);
  }
  if (who.palette) {
    const suits = item.compatible_palettes || [];
    out += 25;
    got += suits[0] === who.palette ? 25 : suits.includes(who.palette) ? 15 : 0;
  }
  const body = [['build', who.build], ['height', who.height], ['goals', who.goal]].filter(([, value]) => value);
  for (const [axis, value] of body) {
    out += 20 / 3;
    if ((item.fit_recommended_for?.[axis] || []).includes(value)) got += 20 / 3;
  }
  if (palette.length && /^#[0-9a-f]{6}$/i.test(item.primary_color || '')) {
    out += 15;
    got += 15 * clamp01(1 - nearestColor(item.primary_color, palette).distance / 30);
  }
  return out ? Math.round((100 * got) / out) : null;
}

/** A line or two on why a garment suits this visitor (the product card's quote), from the strongest signals. */
export function matchWhy(item, who, palette = []) {
  const reasons = [];
  const near = palette.length && /^#[0-9a-f]{6}$/i.test(item.primary_color || '') ? nearestColor(item.primary_color, palette) : null;
  if (near?.color?.name && near.distance < 15) reasons.push(`Close to your ${near.color.name.toLowerCase()}`);
  const told = who.undertone || who.palette;
  if (who.palette && told === who.palette && item.compatible_palettes?.[0] === who.palette) reasons.push(`Made for ${who.palette} undertones`);
  else if (who.palette && item.compatible_palettes?.includes(who.palette)) reasons.push(`Works with your ${told} undertone`);
  if (who.mst && (item.mst_scores?.[String(who.mst)] ?? 0) >= 0.8) reasons.push('Flatters your skin tone');
  if (who.goal && item.fit_recommended_for?.goals?.includes(who.goal)) reasons.push(GOAL_WHY[who.goalKey] || `Helps ${GOAL_TEXT[who.goal]}`);
  return reasons.slice(0, 2).join('. ');
}

/**
 * Other garments for one piece of an outfit (the Suggestions screen's "swipe through alternatives"), best
 * match first. outfit: { items } as shown (pieces from toPiece, or the AI's pieces without a wardrobeId).
 * -> { piece, current, alternatives }, or null without a wardrobe, for an unknown piece or gender.
 * Each entry is the piece as the kiosk shows it plus match (0–100), why, and pairs (the outfit's other
 * pieces). current is the piece now in the outfit (its match only when it came from the wardrobe).
 */
export function wardrobeAlternatives({ wardrobe, profile, gender, palette = [], outfit, piece, limit = 6 }) {
  if (!wardrobe || !SOURCES[piece] || (gender !== 'female' && gender !== 'male')) {
    return null;
  }
  const who = wardrobeProfile(profile, gender);
  const items = outfit?.items || [];
  const shown = items.find((item) => item.category === piece) || null;
  const pairs = items.filter((item) => item !== shown).map(({ category, name, hex }) => ({ category, name, hex }));
  const inOutfit = new Set(items.map((item) => item.wardrobeId).filter(Boolean));
  const card = (item) => ({ ...toPiece(piece, item), match: matchPercent(item, who, palette), why: matchWhy(item, who, palette), pairs });

  const ranked = wardrobe
    .query({ gender, category: SOURCES[piece][gender], verifiedOnly: true, limit: 0 })
    .items.filter((item) => !inOutfit.has(item.item_id))
    .map((item) => ({ item, match: matchPercent(item, who, palette) ?? 0 }))
    .sort((a, b) => b.match - a.match || a.item.item_id.localeCompare(b.item.item_id))
    .slice(0, Math.max(1, Math.min(20, Number(limit) || 6)));

  const own = shown?.wardrobeId ? wardrobe.get(shown.wardrobeId) : null;
  const current = shown ? (own ? card(own) : { ...shown, match: null, why: '', pairs }) : null;
  return { piece, current, alternatives: ranked.map(({ item }) => card(item)) };
}

const allowedCategoriesFor = (piece, gender) => {
  const byGender = SOURCES[piece]?.[gender];
  if (byGender?.length) return byGender;
  return [...new Set([...(SOURCES[piece]?.female || []), ...(SOURCES[piece]?.male || [])])];
};

const clamp01 = (n) => Math.max(0, Math.min(1, Number(n) || 0));

// 0 to 0.5: how close a piece's colour is to the nearest of the visitor's colours (ΔE00 under 30 counts).
function closeness(hex, palette) {
  if (!palette.length || !/^#[0-9a-f]{6}$/i.test(hex || '')) {
    return 0;
  }
  const { distance } = nearestColor(hex, palette);
  return Math.max(0, 1 - distance / 30) * 0.5;
}

const lower = (text) => String(text || '').toLowerCase();

// "Cognac relaxed cardigan", but "Denim mini skirt" for Indigo denim (no colour word twice).
function described(piece) {
  const name = String(piece.name || '');
  const repeats = lower(piece.colorName).split(/\s+/).some((word) => word.length > 3 && lower(name).includes(word));
  return repeats ? name : `${piece.colorName} ${lower(name)}`;
}

// A wardrobe garment as an outfit piece: what the kiosk shows, the try-on prompt uses, and its images.
function toPiece(category, item) {
  return {
    category,
    name: item.name,
    colorName: item.color_name,
    hex: item.primary_color,
    fit: item.fit || '',
    material: item.fabric || '',
    wardrobeId: item.item_id,
    image: wardrobeUrl(item.item_id),
    thumb: wardrobeUrl(item.item_id, 'thumb')
  };
}

/**
 * One garment as an outfit piece, for trying on an alternative (mix with { wardrobeId }): null without a
 * wardrobe, for an unknown id, or when the garment isn't that piece for this gender (a skirt as shoes).
 */
export function wardrobePiece({ wardrobe, gender, piece, id }) {
  if (!wardrobe || !SOURCES[piece] || !WARDROBE_ID.test(String(id))) {
    return null;
  }
  const item = wardrobe.get(String(id));
  const allowed = allowedCategoriesFor(piece, gender);
  if (!item || !allowed.includes(item.category)) {
    return null;
  }
  if (item.gender_category !== 'unisex' && (gender === 'female' || gender === 'male') && item.gender_category !== gender) {
    return null;
  }
  return toPiece(piece, item);
}

export const WARDROBE_ID = /^[A-Z]_[A-Z]+_\d{3}$/;
export const wardrobeUrl = (id, size = 'image') => `/wardrobe/${size === 'thumb' ? 'thumbs/' : ''}${id}.webp`;

/** The file of one garment's image ('image', 768 px) or thumbnail ('thumb', 256 px); null if unknown. */
export function wardrobeFile(wardrobe, id, size = 'image') {
  if (!wardrobe || !WARDROBE_ID.test(String(id))) {
    return null;
  }
  const item = wardrobe.get(id);
  if (!item) {
    return null;
  }
  const file = size === 'thumb' ? item.thumb_file : item.image_file;
  return existsSync(file) ? file : null;
}
