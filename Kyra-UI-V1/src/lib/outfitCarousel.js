/**
 * Suggestions as a carousel (Figma "Suggestion", 2440:14516, late November): one whole outfit at a time,
 * swiped left and right, with a position bar. Tapping a piece isolates it ("Edit outfit" / "item isolation",
 * 2414:9136) and swiping there goes through that piece's alternatives from the wardrobe; the one swiped to
 * takes the piece's place in the outfit ("Outfit options"). "Try this on" puts the outfit, with any swapped
 * pieces, on the visitor (backend POST .../mix: a swapped piece is { wardrobeId }).
 * Pure: tested in lib.test.js.
 */
import { pickableRounds } from "./mixPicker.js";

/** The pieces the backend can mix (lib/mirror.js PIECES). */
export const MIX_PIECES = ["top", "bottom", "shoes", "accessory"];

/** Every outfit to swipe through, oldest set first: [{ round, option, outfit }]. */
export function carouselOutfits(session) {
  return pickableRounds(session).flatMap((round) => (session.rounds[round] || []).map((outfit) => ({ round, option: outfit.option, outfit })));
}

/** Where a new set of outfits starts in the carousel (its first outfit), or -1. */
export function firstOfRound(list, round) {
  return list.findIndex((entry) => entry.round === round);
}

/**
 * The outfit as shown: its pieces with any swapped ones in their place. swaps: { category: piece }, a piece
 * as GET .../alternatives gives it ({ category, name, colorName, hex, wardrobeId, image, ... }).
 */
export function swappedItems(outfit, swaps = {}) {
  return (outfit?.items || []).map((item) => {
    const swap = swaps[item.category];
    return swap ? { ...item, ...pieceOf(swap), swapped: true } : item;
  });
}

// What an alternative brings into the outfit (not its match or card text).
const pieceOf = (alt) => ({
  category: alt.category,
  name: alt.name,
  colorName: alt.colorName,
  hex: alt.hex,
  fit: alt.fit,
  material: alt.material,
  wardrobeId: alt.wardrobeId,
  image: alt.image,
  thumb: alt.thumb,
});

/**
 * What to ask the backend for to put this outfit on:
 *   { kind: "outfit" }: nothing swapped, the outfit's own look (render it)
 *   { kind: "mix", picks }: picks for POST .../mix ({ category: option | { wardrobeId } })
 *   { kind: "none" }: a swapped piece the backend can't dress (a one-piece or a layer: not mixable)
 */
export function tryOnRequest(entry, swaps = {}) {
  const swapped = Object.keys(swaps).filter((category) => swaps[category]);
  if (!swapped.length) return { kind: "outfit" };
  const items = entry.outfit.items || [];
  if (items.some((item) => !MIX_PIECES.includes(item.category))) return { kind: "none" };
  const picks = {};
  for (const item of items) {
    const swap = swaps[item.category];
    picks[item.category] = swap?.wardrobeId ? { wardrobeId: swap.wardrobeId } : entry.option;
  }
  return { kind: "mix", picks };
}

/**
 * The isolated piece's list to swipe through: the piece now in the outfit first, then the alternatives
 * (best match first), without repeats. current: the backend's card for the piece on screen (or null).
 */
export function isolationList(original, current, alternatives = []) {
  const first = { ...original, ...(current || {}), original: true };
  const seen = new Set([first.wardrobeId].filter(Boolean));
  const rest = alternatives.filter((alt) => {
    if (!alt.wardrobeId || seen.has(alt.wardrobeId)) return false;
    seen.add(alt.wardrobeId);
    return true;
  });
  return [first, ...rest];
}
