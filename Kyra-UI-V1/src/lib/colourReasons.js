import { hexToLab, MST_SWATCHES, paletteRoles } from "./colourRoles.js";

/**
 * Why each colour on the Skin Tone Analysis screen works for the visitor: one short line per colour card
 * (Minal's design: hex, role, then the reason). Normally the AI's colour analysis writes these (backend
 * lib/analysis.js, see paletteCards); these rules are the fallback when it couldn't (outage, budget):
 * the colour (warm or cool, light or deep, vivid or muted), the visitor's undertone and depth, and the
 * colour's role. Pure: unit-tested in resultScreens.test.js.
 */

/** Hue angle (0-360, CIELAB), chroma and lightness of a hex colour, or null. */
export function colourTraits(hex) {
  const lab = hexToLab(hex);
  if (!lab) return null;
  const chroma = Math.hypot(lab.a, lab.b);
  const hue = (Math.atan2(lab.b, lab.a) * 180) / Math.PI;
  return { L: lab.L, chroma, hue: hue < 0 ? hue + 360 : hue };
}

/** "warm" (reds, oranges, golds, browns), "cool" (blues, purples, blue-greens, pinks with a blue base), or "neutral". */
export function temperatureOf(hex) {
  const t = colourTraits(hex);
  if (!t || t.chroma < 12) return "neutral";
  if (t.hue >= 25 && t.hue < 110) return "warm";
  if (t.hue >= 110 && t.hue < 150) return "neutral"; // greens sit between
  return "cool";
}

const LIGHT_SKIN = new Set(["fair", "light"]);
const DEEP_SKIN = new Set(["tan", "deep"]);

const ROLE_LINES = {
  Core: "Build whole outfits on it.",
  Supporting: "Pairs well with your core shades.",
  Accent: "Best as a small pop of colour.",
};

/** The first sentence: how the colour meets the undertone (or the depth, for neutrals). */
function fitLine(hex, { undertone, olive, depth }) {
  const t = colourTraits(hex);
  if (!t) return "";
  const temp = temperatureOf(hex);
  if (temp === "neutral" && t.chroma < 12) {
    if (t.L > 82) return LIGHT_SKIN.has(depth) ? "A soft light neutral that won’t wash you out." : "A bright neutral that lifts your skin.";
    if (t.L < 32) return LIGHT_SKIN.has(depth) ? "A deep neutral that frames your fair skin." : "A rich dark neutral that grounds a look.";
    return "An easy neutral that goes with everything.";
  }
  if (olive) return temp === "cool" ? "Muted depth that flatters your olive skin." : "Earthy warmth that suits your olive skin.";
  if (undertone === "warm") return temp === "warm" ? "Golden warmth that echoes your skin." : "A fresh contrast your warm skin carries well.";
  if (undertone === "cool") return temp === "cool" ? "Cool tones that mirror your rosy undertone." : "A soft warm note that suits cool skin.";
  // neutral (or unknown): balanced shades, then depth decides
  if (DEEP_SKIN.has(depth) && t.chroma > 35) return "Saturated colour that glows on deeper skin.";
  if (LIGHT_SKIN.has(depth) && t.chroma < 30) return "A gentle, muted shade that suits light skin.";
  return "A balanced shade for your neutral undertone.";
}

/** One or two short sentences for a colour card. colour: { hex, role }; who: { undertone, olive, depth }. */
export function colourReason(colour, who = {}) {
  const first = fitLine(colour?.hex, who);
  const second = ROLE_LINES[colour?.role] || "";
  return [first, second].filter(Boolean).join(" ");
}

const ROLES = new Set(["Core", "Supporting", "Accent"]);

/**
 * The colour cards: [{ name, hex, role, reason }]. The AI's colour analysis (backend lib/analysis.js) sends
 * each colour with its role and why it suits the visitor: used as they are. Without it (the rules'
 * palette), roles come from the colours (paletteRoles) and the reasons from colourReason.
 */
export function paletteCards(palette = [], who = {}) {
  const fromAi = palette.length >= 3 && palette.every((c) => ROLES.has(c?.role) && c?.reason && hexToLab(c?.hex));
  if (fromAi) return palette.slice(0, 5).map(({ name, hex, role, reason }) => ({ name, hex, role, reason }));
  return paletteRoles(palette).map((c) => ({ ...c, reason: colourReason(c, who) }));
}

const capitalise = (text) => (text ? text[0].toUpperCase() + text.slice(1) : "");

/**
 * The pills under "Colors that complement you" (Minal: label and value): the Monk Skin Tone reading when
 * Kyra-EtoE measured it (with its swatch), then undertone, depth and clarity. Unknown values are left out.
 */
export function skinPills({ undertone, olive, depth, clarity, mst = null }) {
  const category = Number(mst?.category);
  const hasMst = Number.isInteger(category) && category >= 1 && category <= 10;
  return [
    hasMst && { key: "mst", label: "Skin tone", value: `MST-${category}`, dot: MST_SWATCHES[category - 1] },
    undertone && { key: "undertone", label: "Undertone", value: olive ? "Olive" : capitalise(undertone) },
    depth && { key: "depth", label: "Depth", value: capitalise(depth) },
    clarity && { key: "clarity", label: "Clarity", value: clarity },
  ].filter(Boolean);
}
