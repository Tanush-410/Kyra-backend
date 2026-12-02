/**
 * Fit Analysis (Minal's design, Kyra-UI-V1 master "fit analysis screens") with the visitor's own numbers.
 *
 * Everything here comes from Kyra-EtoE's HMR / SMPL fit (profile.kyraEtoe.fit: measurements in cm, scaled
 * to the A4-calibrated height). Her static stub is the reference for the shape of the data:
 *   - values:  { height, shoulder_width, chest_bust, waist, hips, inseam, ... } in cm (null: not measured)
 *   - guides:  one per section of the silhouette, { mapping: "SHOULDERS → WAIST", title, tip }, written
 *              from the measured proportions
 *   - levers:  three "styling levers" (Tops, Bottoms, Footwear) for the chosen goal, in palette colours
 * Pure: unit-tested in lib.test.js.
 */

/** The silhouette's sections, top to bottom (SilhouetteMeasurements' marks), and the guide each one shows. */
export const SECTIONS = [
  { id: "shoulder_width", label: "Shoulders", guide: "shoulders" },
  { id: "chest_bust", label: "Bust", guide: "bust" },
  { id: "waist", label: "Waist", guide: "shoulders" },
  { id: "hips", label: "Hips", guide: "hips" },
  { id: "inseam", label: "Inseam", guide: "legs" },
];
/** The section a value belongs to, for the height pill: height and inseam share the leg guide. */
export const GUIDE_OF = { ...Object.fromEntries(SECTIONS.map((s) => [s.id, s.guide])), height: "legs" };

export const GOALS = [
  { key: "longer", label: "Look longer" },
  { key: "balance", label: "Balance Width" },
  { key: "add", label: "Add Volume" },
  { key: "reduce", label: "Reduce Volume" },
];
export const GOAL_LABEL = Object.fromEntries(GOALS.map((g) => [g.key, g.label]));

// Kyra-EtoE's measurement names come from the fit worker, so each one is found by what its name says.
// prefer: among several matches, the one whose name also says this (a girth over a width, say).
const KEYS = [
  { id: "neck", label: "Neck", match: /neck/i },
  { id: "shoulder_width", label: "Shoulders", match: /shoulder/i, prefer: /width|breadth|across/i },
  { id: "chest_bust", label: "Bust", match: /chest|bust/i, not: /under/i, prefer: /circ|girth|around/i },
  { id: "underbust", label: "Underbust", match: /under.?bust/i },
  { id: "waist", label: "Waist", match: /waist/i, prefer: /circ|girth|around/i },
  { id: "hips", label: "Hips", match: /hip/i, prefer: /circ|girth|around/i },
  { id: "thigh", label: "Thigh", match: /thigh/i },
  { id: "calf", label: "Calf", match: /calf/i },
  { id: "inseam", label: "Inseam", match: /inseam|inside.?leg|crotch.?height|leg.?length/i },
  { id: "outseam", label: "Outseam", match: /outseam|outside.?leg/i },
  { id: "arm_length", label: "Arm length", match: /arm.?length|sleeve/i },
  { id: "bicep", label: "Bicep", match: /bicep|upper.?arm/i },
  { id: "wrist", label: "Wrist", match: /wrist/i },
];

const round = (cm) => Math.round(cm);

/**
 * The visitor's measurements in Minal's names: { height, shoulder_width, chest_bust, ... } in cm (one
 * decimal), null when the HMR fit didn't measure it. height: the height the fit was scaled to (Kyra-EtoE's
 * A4-calibrated height).
 */
export function fitValues(profile) {
  const etoe = profile?.kyraEtoe || null;
  const raw = etoe?.fit?.measurements && typeof etoe.fit.measurements === "object" ? etoe.fit.measurements : {};
  const list = Object.entries(raw).filter(([, cm]) => typeof cm === "number" && Number.isFinite(cm) && cm > 0);
  const values = {};
  for (const key of KEYS) {
    const hits = list.filter(([name]) => key.match.test(name) && !(key.not && key.not.test(name)));
    const best = (key.prefer && hits.find(([name]) => key.prefer.test(name))) || hits[0];
    values[key.id] = best ? Math.round(best[1] * 10) / 10 : null;
  }
  const height = Number(etoe?.fit?.inputHeightCm) || Number(etoe?.heightCm) || null;
  values.height = list.length && height > 0 ? Math.round(height * 10) / 10 : null;
  return values;
}

/** True when the scan has body measurements (Kyra-EtoE's HMR fit ran). */
export const hasMeasurements = (values) => KEYS.some((k) => values?.[k.id] != null);

/** Every measured value as rows for the measurements grid: [{ id, label, value }]. */
export function fitRows(values) {
  return [{ id: "height", label: "Height" }, ...KEYS]
    .filter((k) => values?.[k.id] != null)
    .map((k) => ({ id: k.id, label: k.label, value: round(values[k.id]) }));
}

// Widths from girths: a body cross-section is roughly an ellipse about 0.7 as deep as it is wide, so its
// width is about the girth / 2.67. Used only to compare a width (shoulders) with a girth (waist, hips).
const widthOf = (girth) => girth / 2.67;

/**
 * Proportions from the values (null where a part is missing):
 *   taper: shoulder width / waist width (about 1.3-1.55 is a natural taper)
 *   bustDrop: bust - waist in cm
 *   whr: waist / hips (waist-to-hip ratio)
 *   hipToShoulder: hip width / shoulder width (above 1: the hips are the wider line)
 *   leg: inseam / height (about 0.44-0.47 is average)
 */
export function proportions(v = {}) {
  const ok = (...xs) => xs.every((x) => typeof x === "number" && x > 0);
  return {
    taper: ok(v.shoulder_width, v.waist) ? v.shoulder_width / widthOf(v.waist) : null,
    bustDrop: ok(v.chest_bust, v.waist) ? v.chest_bust - v.waist : null,
    whr: ok(v.waist, v.hips) ? v.waist / v.hips : null,
    hipToShoulder: ok(v.hips, v.shoulder_width) ? widthOf(v.hips) / v.shoulder_width : null,
    leg: ok(v.inseam, v.height) ? v.inseam / v.height : null,
  };
}

/** A palette colour's name for a tip ("in Olive"), or "" without a palette. */
const named = (colour) => (colour?.name ? ` in ${colour.name}` : "");

/**
 * The info panel for each section: { shoulders, bust, hips, legs } -> { mapping, title, tip } or null when
 * that part wasn't measured. colours: the palette with roles (paletteRoles), so tips can name a colour.
 */
export function fitGuides(values, colours = []) {
  const v = values || {};
  const p = proportions(v);
  const core = colours.find((c) => c.role === "Core");
  const support = colours.find((c) => c.role === "Supporting") || core;
  const accent = colours.find((c) => c.role === "Accent") || support;
  const guides = {};

  if (p.taper != null) {
    const nums = `Shoulders ${round(v.shoulder_width)} cm across, waist ${round(v.waist)} cm around`;
    guides.shoulders =
      p.taper >= 1.55
        ? { title: "A defined V-taper", tip: `${nums}: your shoulders are clearly the wider line. Soft, unstructured shoulders and tops${named(support)} that nip in at the waist keep the frame balanced.` }
        : p.taper >= 1.3
          ? { title: "Easy, balanced frame", tip: `${nums}: a natural taper. Softly structured or wrap tops${named(support)} that follow your shoulder line and taper into the waist work best.` }
          : { title: "Create some shape", tip: `${nums}: a fairly straight line. Structured shoulders and a tucked or belted waist${named(core)} add definition.` };
  } else if (v.shoulder_width != null) {
    guides.shoulders = { title: "Your shoulder line", tip: `Shoulders ${round(v.shoulder_width)} cm across. Tops that sit right on the shoulder seam keep your frame clean.` };
  }
  if (guides.shoulders) guides.shoulders.mapping = "SHOULDERS → WAIST";

  if (p.bustDrop != null) {
    const nums = `Bust ${round(v.chest_bust)} cm, waist ${round(v.waist)} cm: a ${round(p.bustDrop)} cm difference.`;
    guides.bust = {
      mapping: "BUST → WAIST",
      ...(p.bustDrop >= 25
        ? { title: "A defined waist", tip: `${nums} Wrap tops and V-necks${named(support)} follow that curve without adding bulk.` }
        : p.bustDrop >= 12
          ? { title: "A gentle curve", tip: `${nums} Open necklines and a light tuck show your waist.` }
          : { title: "A straight torso", tip: `${nums} V-necks, open collars and long necklaces${named(accent)} draw a clean vertical line.` }),
    };
  }

  if (p.whr != null) {
    const nums = `Waist ${round(v.waist)} cm, hips ${round(v.hips)} cm (ratio ${p.whr.toFixed(2)}).`;
    const base =
      p.whr < 0.75
        ? { title: "A curvy hip line", tip: `${nums} High-rise bottoms${named(core)} that skim the hip, with a tucked top, keep the curve balanced.` }
        : p.whr <= 0.85
          ? { title: "Bringing your outfit together", tip: `${nums} A balanced waist-to-hip line: high-rise straight legs with a tucked top look put-together.` }
          : { title: "A straight hip line", tip: `${nums} Straight or wide-leg bottoms and a defined waistline add shape.` };
    // HIPS → SHOULDERS (Minal's fourth guide), folded in when both are measured
    const balance =
      p.hipToShoulder == null
        ? ""
        : p.hipToShoulder > 1.05
          ? " Your hips are the wider line: detail near the neckline balances them."
          : p.hipToShoulder < 0.95
            ? " Your shoulders are the wider line: fuller bottoms balance them."
            : "";
    guides.hips = { mapping: "WAIST → HIPS", title: base.title, tip: base.tip + balance };
  }

  if (p.leg != null) {
    const nums = `Inseam ${round(v.inseam)} cm at ${round(v.height)} cm tall (${Math.round(p.leg * 100)}% leg).`;
    guides.legs = {
      mapping: "HEIGHT → INSEAM",
      ...(p.leg > 0.47
        ? { title: "A long leg line", tip: `${nums} Cropped, wide-leg and mid-rise trousers all suit your long legs.` }
        : p.leg >= 0.44
          ? { title: "Finding your ideal length", tip: `${nums} Most rises work; anchor bottoms at your true waist and keep hems clean at the shoe.` }
          : { title: "Lengthen the leg line", tip: `${nums} High-rise bottoms and hem-to-shoe tones${named(core)} visually lengthen your legs.` }),
    };
  } else if (v.height != null) {
    guides.legs = { mapping: "HEIGHT → INSEAM", title: "Your height", tip: `${round(v.height)} cm tall. Anchor bottoms at your true waist and keep hem-to-shoe tones cohesive.` };
  }
  return guides;
}

/**
 * The visitor's own numbers for one body part ("Waist 72 cm, hips 100 cm (ratio 0.72)."), or "" when that
 * part wasn't measured. Put in front of a reference tip that doesn't already quote their numbers.
 */
export function measuredLine(part, values) {
  const v = values || {};
  const p = proportions(v);
  if (part === "shoulders" && v.shoulder_width != null) return v.waist != null ? `Shoulders ${round(v.shoulder_width)} cm across, waist ${round(v.waist)} cm around.` : `Shoulders ${round(v.shoulder_width)} cm across.`;
  if (part === "bust" && p.bustDrop != null) return `Bust ${round(v.chest_bust)} cm, waist ${round(v.waist)} cm: a ${round(p.bustDrop)} cm difference.`;
  if (part === "waist" && p.whr != null) return `Waist ${round(v.waist)} cm, hips ${round(v.hips)} cm (ratio ${p.whr.toFixed(2)}).`;
  if (part === "hips" && v.hips != null) return v.shoulder_width != null ? `Hips ${round(v.hips)} cm around, shoulders ${round(v.shoulder_width)} cm across.` : `Hips ${round(v.hips)} cm around.`;
  if (part === "legs") {
    if (p.leg != null) return `Inseam ${round(v.inseam)} cm at ${round(v.height)} cm tall (${Math.round(p.leg * 100)}% leg).`;
    if (v.height != null) return `${round(v.height)} cm tall.`;
  }
  return "";
}

const NUMBER_PLACEHOLDER = /\{(shoulders|bust|waist|hips|inseam|height|whr|leg_percent)\}/;

/** The goal picked first, from the proportions: short legs -> longer; a wider line -> balance; straight -> add. */
export function defaultGoal(values) {
  const p = proportions(values);
  if ((p.leg != null && p.leg < 0.44) || (values?.height != null && values.height < 160)) return "longer";
  if ((p.taper != null && p.taper >= 1.55) || (p.hipToShoulder != null && p.hipToShoulder > 1.05)) return "balance";
  if (p.whr != null && p.whr > 0.85 && (p.bustDrop ?? 99) < 12) return "add";
  return "longer";
}

// The three levers per goal: [category, title, tip, colour role]. Balance depends on which line is wider.
const LEVERS = {
  longer: [
    ["Bottoms", "High-rise straight-leg bottoms", "Sit higher at the waist to create a clean line through your outfit and lengthen your legs.", "Core"],
    ["Tops", "Tucked or cropped tops", "Show your waist so your legs read longer.", "Supporting"],
    ["Footwear", "Pointed-toe shoes", "Extend the line from your hem to the floor for a sleeker silhouette.", "Core"],
  ],
  balanceShoulders: [
    ["Tops", "V-neck tops", "Draw the eye down and in, softening a wide shoulder line.", "Supporting"],
    ["Bottoms", "Wide-leg or A-line bottoms", "Add volume below to balance your shoulders.", "Core"],
    ["Footwear", "Block-heel or chunky shoes", "Give the lower half visual weight.", "Core"],
  ],
  balanceHips: [
    ["Tops", "Detailed necklines", "Collars, prints or texture up top balance your hip curve.", "Accent"],
    ["Bottoms", "Dark straight-leg bottoms", "A clean, darker line below keeps the eye up.", "Core"],
    ["Footwear", "Pointed-toe shoes", "Lengthen the leg line from hip to floor.", "Core"],
  ],
  add: [
    ["Tops", "Layered or textured tops", "Knits, layers and texture add dimension to a straight frame.", "Supporting"],
    ["Bottoms", "Pleated or wide-leg trousers", "Volume at the hip creates shape.", "Core"],
    ["Footwear", "Chunky sneakers or boots", "Give the outfit weight at the base.", "Core"],
  ],
  reduce: [
    ["Tops", "Tonal V-neck tops", "One colour top to toe streamlines your shape.", "Core"],
    ["Bottoms", "Straight dark bottoms", "A clean vertical line without extra volume.", "Core"],
    ["Footwear", "Sleek low-profile shoes", "Keep the line clean down to the floor.", "Supporting"],
  ],
};

/**
 * The three Styling Levers for a goal: [{ category, kind, title, color, short_tip }]. kind picks the icon
 * (top, bottom, shoes); color is a palette colour ({ name, hex }) or null.
 */
export function stylingLevers(goal, values, colours = []) {
  const p = proportions(values);
  const key = goal === "balance" ? (p.hipToShoulder != null && p.hipToShoulder > 1.05 ? "balanceHips" : "balanceShoulders") : LEVERS[goal] ? goal : "longer";
  const byRole = (role) => colours.find((c) => c.role === role) || colours[0] || null;
  return LEVERS[key].map(([category, title, tip, role]) => {
    const color = byRole(role);
    return {
      category,
      kind: category === "Tops" ? "top" : category === "Bottoms" ? "bottom" : "shoes",
      title,
      color: color ? { name: color.name, hex: color.hex } : null,
      short_tip: color ? `${tip} Try it in ${color.name}.` : tip,
    };
  });
}

// ---- The AI's fit analysis (backend lib/analysis.js, the same call as the colours) ----
// Each section of the silhouette has its own body part (the rules share some: GUIDE_OF).
export const PART_OF = { shoulder_width: "shoulders", chest_bust: "bust", waist: "waist", hips: "hips", inseam: "legs", height: "legs" };
const KIND_OF = { Tops: "top", Bottoms: "bottom", Footwear: "shoes", Accessories: "accessory" };

// ---- The fit reference (backend/reference/fit-<gender>.json, written once and reviewed) ----
// The backend sends the visitor's gender's file; here their proportions pick the class of each body part
// and the goal of the levers, and the placeholders are filled with their numbers and palette colours.
export const PART_MAPPING = {
  shoulders: "SHOULDERS → WAIST",
  bust: "BUST → WAIST",
  waist: "WAIST → HIPS",
  hips: "HIPS → SHOULDERS",
  legs: "HEIGHT → INSEAM",
};

/** The class of each body part from the proportions ("general" when not measured). gender: waist ratios differ. */
export function fitClasses(values, gender = null) {
  const p = proportions(values);
  const male = gender === "male";
  return {
    shoulders: p.taper == null ? "general" : p.taper >= 1.55 ? "v_taper" : p.taper >= 1.3 ? "balanced" : "straight",
    bust: p.bustDrop == null ? "general" : p.bustDrop >= 25 ? "defined" : p.bustDrop >= 12 ? "gentle" : "straight",
    waist: p.whr == null ? "general" : p.whr < (male ? 0.85 : 0.75) ? "defined" : p.whr <= (male ? 0.95 : 0.85) ? "balanced" : "straight",
    hips: p.hipToShoulder == null ? "general" : p.hipToShoulder > 1.05 ? "hips_wider" : p.hipToShoulder < 0.95 ? "shoulders_wider" : "balanced",
    legs: p.leg == null ? "general" : p.leg > 0.47 ? "long" : p.leg >= 0.44 ? "balanced" : "short",
  };
}

/** The levers' goal from the classes: lengthen, balance_shoulders, balance_hips, add_shape or streamline. */
export function fitGoal(values, gender = null) {
  const c = fitClasses(values, gender);
  const p = proportions(values);
  const short = values?.height != null && values.height < (gender === "male" ? 170 : 160);
  if (c.legs === "short" || short) return "lengthen";
  if (c.shoulders === "v_taper" || c.hips === "shoulders_wider") return "balance_shoulders";
  if (c.hips === "hips_wider") return "balance_hips";
  if (p.whr != null && p.whr >= 1) return "streamline";
  if (c.waist === "straight" && c.shoulders === "straight") return "add_shape";
  return "lengthen";
}

const colourOf = (colours, role) => colours.find((c) => c.role === role) || colours[0] || null;

/** Fills {waist}, {core} ... in a reference text; unknown or unmeasured placeholders are dropped. */
export function fillTemplate(text, values = {}, colours = []) {
  const p = proportions(values);
  const cm = (v) => (v != null ? String(Math.round(v)) : null);
  const vars = {
    shoulders: cm(values.shoulder_width),
    bust: cm(values.chest_bust),
    waist: cm(values.waist),
    hips: cm(values.hips),
    inseam: cm(values.inseam),
    height: cm(values.height),
    whr: p.whr != null ? p.whr.toFixed(2) : null,
    leg_percent: p.leg != null ? String(Math.round(p.leg * 100)) : null,
    core: colourOf(colours, "Core")?.name || null,
    supporting: colourOf(colours, "Supporting")?.name || null,
    accent: colourOf(colours, "Accent")?.name || null,
  };
  return String(text || "")
    .replace(/\{(\w+)\}/g, (_, key) => vars[key] ?? "")
    .replace(/\s+([.,;:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * The info card for a highlighted section, best source first: the AI's guide (COLOUR_ANALYSIS=true), the fit
 * reference for the part's class (filled in), the built-in rules. -> { mapping, title, tip, piece? } or null.
 * ctx: { values, colours, gender }.
 */
export function guideFor(section, analysis, ruleGuides = {}, { values = {}, colours = [], gender = null } = {}) {
  if (!section) return null;
  const part = PART_OF[section];
  const ai = analysis?.guides?.[part];
  if (ai?.tip) return ai;
  const parts = analysis?.fitReference?.parts?.[part];
  if (parts) {
    const entry = parts[fitClasses(values, gender)[part]] || parts.general;
    if (entry?.tip) {
      // The reference is written once for everyone: lead with the visitor's own numbers unless it quotes them.
      const own = NUMBER_PLACEHOLDER.test(entry.tip) ? "" : measuredLine(part, values);
      const tip = fillTemplate(entry.tip, values, colours);
      return { mapping: PART_MAPPING[part], title: fillTemplate(entry.title, values, colours), piece: fillTemplate(entry.piece, values, colours), tip: own ? `${own} ${tip}` : tip };
    }
  }
  return ruleGuides[GUIDE_OF[section]] || null;
}

/**
 * The three Styling Levers, best source first: the AI's, the fit reference's for the visitor's goal (in their
 * palette colours), the built-in rules.
 */
export function leversFor(analysis, values, colours = [], gender = null) {
  const ai = analysis?.levers;
  if (Array.isArray(ai) && ai.length) {
    return ai.map((l) => ({ category: l.category, kind: KIND_OF[l.category] || "top", title: l.title, color: l.color || null, short_tip: l.short_tip }));
  }
  const ref = analysis?.fitReference?.levers;
  const list = ref?.[fitGoal(values, gender)] || ref?.lengthen;
  if (Array.isArray(list) && list.length) {
    return list.map((l) => {
      const colour = colourOf(colours, l.colourRole);
      return { category: l.category, kind: KIND_OF[l.category] || "top", title: fillTemplate(l.title, values, colours), color: colour ? { name: colour.name, hex: colour.hex } : null, short_tip: fillTemplate(l.tip, values, colours) };
    });
  }
  return stylingLevers(defaultGoal(values), values, colours);
}
