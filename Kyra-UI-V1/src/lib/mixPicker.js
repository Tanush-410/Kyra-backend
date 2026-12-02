/**
 * Suggestions as mix and match: the round's three outfits are shown as three choices per piece (top,
 * bottom, shoes, accessory). The visitor picks only the pieces they want to change; "Virtual try-on" puts
 * those on them (backend POST .../mix) and everything not picked stays as they're wearing it.
 * Pure: unit-tested in lib.test.js.
 */

export const PIECES = [
  { category: "top", label: "Top", icon: "tops.png" },
  { category: "bottom", label: "Bottom", icon: "bottoms.png" },
  { category: "shoes", label: "Shoes", icon: "shoes.png" },
  { category: "accessory", label: "Accessory", icon: "glasses.png" },
];

/** A round made by the picker (mix) or Rate and changes (keepOwn) is a look, not a set to pick from. */
const isPickable = (options) => options?.length > 0 && options.every((o) => !o.mix && !o.keepOwn);

/** The designed sets of outfits, oldest first: [round numbers]. */
export function pickableRounds(session) {
  return Object.keys(session?.rounds || {})
    .map(Number)
    .filter((n) => isPickable(session.rounds[n]))
    .sort((a, b) => a - b);
}

/**
 * The rows: [{ category, label, icon, choices: [{ option, index, item }] }] for one round's outfits, in
 * outfit order. index: the item's place in its outfit (for its product photo). Rows with no choices are
 * left out (an outfit designed before every outfit had all four pieces).
 */
export function pieceRows(options = []) {
  return PIECES.map((piece) => ({
    ...piece,
    choices: options.flatMap((o) => {
      const index = o.items.findIndex((item) => item.category === piece.category);
      return index < 0 ? [] : [{ option: o.option, index, item: o.items[index] }];
    }),
  })).filter((row) => row.choices.length);
}

/** Tapping a choice: picks it, or unpicks it when it was already the pick. picks: { category: option }. */
export function togglePick(picks, category, option) {
  const next = { ...picks };
  if (next[category] === option) delete next[category];
  else next[category] = option;
  return next;
}

/** "Top from outfit 2 and shoes from outfit 1", for the button's caption. */
export function picksSummary(picks, rows = []) {
  const parts = PIECES.filter((p) => picks[p.category] != null).map((p) => {
    const choice = rows.find((r) => r.category === p.category)?.choices.find((c) => c.option === picks[p.category]);
    return choice ? choice.item.name : p.label;
  });
  if (!parts.length) return "";
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
