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
  shoes: { female: ['footwear'], male: ['footwear'] },
  accessory: { female: ['accessory'], male: ['accessory'] }
};
const PIECE_ORDER = ['top', 'bottom', 'shoes', 'accessory'];

// Option 1 relaxed, 2 smart, 3 a bolder statement (like the AI's brief). family: a colourful or a neutral piece.
const LOOKS = [
  { title: 'Easy everyday', style: ['casual'], family: { top: 'colour', bottom: 'neutral', shoes: 'neutral' } },
  { title: 'Smart edit', style: ['smart-casual', 'formal'], family: { bottom: 'neutral', shoes: 'neutral' } },
  { title: 'Bold statement', style: ['casual', 'smart-casual', 'evening'], family: { top: 'colour', accessory: 'colour' } }
];

// The kiosk's Fit Analysis goal (lib/fitAnalysis.js) in the dataset's words (config/fit_rules.json).
const GOAL = { lengthen: 'longer', balance_shoulders: 'balance', balance_hips: 'balance', add_shape: 'add', streamline: 'reduce' };
const GOAL_TEXT = { longer: 'lengthen your line', balance: 'balance your proportions', add: 'add shape', reduce: 'keep lines clean' };

/** What the wardrobe needs to know about a visitor, from the session's profile. */
export function wardrobeProfile(profile, gender) {
  const values = fitValues(profile);
  const measured = Object.values(values).some((v) => v != null);
  return {
    gender,
    palette: profile?.olive ? 'neutral' : ['warm', 'cool', 'neutral'].includes(profile?.skinUndertone) ? profile.skinUndertone : 'neutral',
    mst: mstLevel(profile),
    build: ['slim', 'medium', 'broad'].includes(profile?.build) ? profile.build : null,
    height: ['petite', 'average', 'tall'].includes(profile?.heightImpression) ? profile.heightImpression : null,
    goal: measured ? GOAL[fitGoal(values, gender)] || null : null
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
    const base = { gender, category: SOURCES[piece][gender], verifiedOnly: true, limit: 0 };
    // Strictest first; each step drops one filter.
    const steps = [
      { compatibleWith: who.palette, mst: who.mst, build: who.build, height: who.height, goal: who.goal, style: look.style, colorFamily: look.family[piece] },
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
    const items = [];
    for (const piece of PIECE_ORDER) {
      const item = pick(piece, look);
      if (item) {
        used.add(item.item_id);
        items.push(toPiece(piece, item));
      }
    }
    if (!items.some((i) => i.category === 'top') || !items.some((i) => i.category === 'bottom')) {
      continue;
    }
    const [top, bottom] = [items.find((i) => i.category === 'top'), items.find((i) => i.category === 'bottom')];
    options.push({
      option: options.length + 1,
      title: look.title,
      summary: `${described(top)} with ${lower(described(bottom))}.`.slice(0, 160),
      reasoning: `Picked for your ${who.palette} undertone and skin tone${who.goal ? `, to ${GOAL_TEXT[who.goal]}` : ''}.`,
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
