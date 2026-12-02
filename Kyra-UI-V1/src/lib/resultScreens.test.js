import assert from "node:assert/strict";
import { test } from "node:test";
import { paletteRoles } from "./colourRoles.js";
import { colourReason, paletteCards, skinPills, temperatureOf } from "./colourReasons.js";
import { defaultGoal, fillTemplate, fitClasses, fitGoal, fitGuides, fitRows, fitValues, guideFor, hasMeasurements, leversFor, measuredLine, proportions, stylingLevers } from "./fitAnalysis.js";
import { pickableRounds, pieceRows, picksSummary, togglePick } from "./mixPicker.js";

const PALETTE = [
  { name: "Terracotta", hex: "#C8664A" },
  { name: "Olive", hex: "#6B7036" },
  { name: "Cream", hex: "#EFE3C6" },
  { name: "Teal", hex: "#1E7A73" },
  { name: "Chocolate", hex: "#5A3A24" },
];

test("colour reasons: warm or cool colour against the undertone, then the role; pills from the readings", () => {
  assert.equal(temperatureOf("#C8664A"), "warm");
  assert.equal(temperatureOf("#1F4E9E"), "cool");
  assert.equal(temperatureOf("#8C8C8C"), "neutral");
  const roles = paletteRoles(PALETTE);
  const terracotta = roles.find((c) => c.name === "Terracotta");
  assert.match(colourReason(terracotta, { undertone: "warm", depth: "medium" }), /Golden warmth that echoes your skin\./);
  assert.match(colourReason({ hex: "#1F4E9E", role: "Accent" }, { undertone: "cool" }), /^Cool tones .*small pop of colour\.$/);
  assert.match(colourReason({ hex: "#C8664A", role: "Core" }, { olive: true, undertone: "warm" }), /olive/);
  for (const c of roles) assert.ok(colourReason(c, { undertone: "neutral", depth: "deep" }).length <= 90, "short enough for the card");
  assert.deepEqual(
    skinPills({ undertone: "warm", olive: false, depth: "medium", clarity: "Soft", mst: { category: 6 } }).map((p) => `${p.label}:${p.value}`),
    ["Skin tone:MST-6", "Undertone:Warm", "Depth:Medium", "Clarity:Soft"]
  );
  assert.deepEqual(skinPills({ undertone: "cool", olive: true }).map((p) => p.value), ["Olive"], "unknowns left out");
});

const PROFILE = {
  kyraEtoe: {
    heightCm: 170,
    fit: { inputHeightCm: 168, measurements: { shoulder_width: 41, chest_circumference: 96, underbust_circumference: 80, waist_circumference: 72, hip_circumference: 100, inseam: 72, arm_length: 58 } },
  },
};

test("fit values come only from the HMR fit, matched by name; height is the height the fit was scaled to", () => {
  const v = fitValues(PROFILE);
  assert.deepEqual([v.height, v.shoulder_width, v.chest_bust, v.underbust, v.waist, v.hips, v.inseam, v.arm_length, v.neck], [168, 41, 96, 80, 72, 100, 72, 58, null]);
  assert.equal(hasMeasurements(v), true);
  assert.deepEqual(fitRows(v).map((r) => r.id), ["height", "shoulder_width", "chest_bust", "underbust", "waist", "hips", "inseam", "arm_length"]);
  const none = fitValues({ heightCm: 170, kyraEtoe: { heightCm: 170, fit: null } });
  assert.equal(hasMeasurements(none), false);
  assert.equal(none.height, null, "no HMR fit: nothing to show, not even the height");
});

test("fit guides explain each section from the measured proportions, with palette colours", () => {
  const v = fitValues(PROFILE);
  const p = proportions(v);
  assert.equal(Math.round(p.whr * 100), 72);
  assert.equal(p.bustDrop, 24);
  const guides = fitGuides(v, paletteRoles(PALETTE));
  assert.equal(guides.shoulders.mapping, "SHOULDERS → WAIST");
  assert.match(guides.shoulders.tip, /Shoulders 41 cm across, waist 72 cm around/);
  assert.match(guides.bust.title, /gentle curve/i);
  assert.match(guides.hips.tip, /ratio 0\.72/);
  assert.match(guides.hips.title, /curvy/i);
  assert.match(guides.legs.tip, /Inseam 72 cm at 168 cm tall \(43% leg\)/);
  assert.match(guides.legs.title, /Lengthen/);
  assert.equal(defaultGoal(v), "longer");
  assert.deepEqual(fitGuides(fitValues(null)), {});
  const levers = stylingLevers("balance", v, paletteRoles(PALETTE));
  assert.deepEqual(levers.map((l) => l.kind), ["top", "bottom", "shoes"]);
  assert.ok(levers.every((l) => l.color && l.short_tip.includes(l.color.name)));
});

const option = (n, cats) => ({ option: n, title: `Look ${n}`, items: cats.map((c) => ({ category: c, name: `${c} ${n}`, hex: "#777777", colorName: "Grey" })) });

test("mix picker: three choices per piece, picks toggle, and looks made from picks aren't sets", () => {
  const options = [option(1, ["top", "bottom", "shoes", "accessory"]), option(2, ["top", "bottom", "shoes", "accessory"]), option(3, ["top", "bottom", "shoes"])];
  const rows = pieceRows(options);
  assert.deepEqual(rows.map((r) => `${r.category}:${r.choices.length}`), ["top:3", "bottom:3", "shoes:3", "accessory:2"]);
  assert.deepEqual(rows[3].choices.map((c) => [c.option, c.index]), [[1, 3], [2, 3]]);
  let picks = togglePick({}, "top", 2);
  assert.deepEqual(picks, { top: 2 });
  picks = togglePick(picks, "shoes", 3);
  assert.equal(picksSummary(picks, rows), "top 2 and shoes 3");
  assert.deepEqual(togglePick(picks, "top", 2), { shoes: 3 }, "tapping the pick again unpicks it");
  assert.deepEqual(togglePick(picks, "top", 1), { top: 1, shoes: 3 });
  const session = { rounds: { 1: options, 2: [{ ...option(1, ["top"]), mix: { round: 1 } }], 3: [{ ...option(1, ["shoes"]), keepOwn: true }], 4: options } };
  assert.deepEqual(pickableRounds(session), [1, 4]);
});

test("the AI's analysis wins: its colours and reasons, its guide per body part, its levers per goal; rules otherwise", () => {
  const ai = [
    { name: "Camel", hex: "#C19A6B", role: "Core", reason: "Soft camel blends with your skin." },
    { name: "Olive", hex: "#6B7036", role: "Core", reason: "Earthy olive echoes your warmth." },
    { name: "Rust", hex: "#A8471E", role: "Accent", reason: "Rust lights you up." },
  ];
  assert.deepEqual(paletteCards(ai).map((c) => c.reason), ai.map((c) => c.reason));
  assert.match(paletteCards(PALETTE, { undertone: "warm" })[0].reason, /\./, "the rules' palette gets rule reasons");

  const analysis = {
    guides: { waist: { mapping: "WAIST → HIPS", title: "Mark your waist", piece: "Belted trousers", tip: "Belted trousers in Olive." } },
    levers: [{ category: "Accessories", title: "Long pendant", color: { name: "Rust", hex: "#A8471E" }, short_tip: "Draws the eye down." }],
  };
  const values = fitValues(PROFILE);
  const rules = fitGuides(values);
  assert.equal(guideFor("waist", analysis, rules).piece, "Belted trousers", "the waist has its own guide");
  assert.equal(guideFor("hips", analysis, rules).mapping, "WAIST → HIPS", "no AI guide: the rules'");
  assert.equal(guideFor("waist", null, rules).mapping, "SHOULDERS → WAIST");
  assert.deepEqual(leversFor(analysis, values).map((l) => l.kind), ["accessory"]);
  assert.deepEqual(leversFor(null, values).map((l) => l.kind), ["bottom", "top", "shoes"], "no AI levers: the rules' for their proportions");
});

test("the fit reference: each part's class from the proportions, placeholders filled, levers for the goal", () => {
  const values = fitValues(PROFILE); // whr 0.72, bust-waist 24, leg 43%
  const roles = paletteRoles(PALETTE);
  assert.deepEqual(fitClasses(values, "female"), { shoulders: "balanced", bust: "gentle", waist: "defined", hips: "shoulders_wider", legs: "short" });
  assert.equal(fitClasses(values, "male").waist, "defined", "men: under 0.85");
  assert.equal(fitClasses(fitValues(null)).legs, "general");
  assert.equal(fitGoal(values, "female"), "lengthen");
  assert.equal(fillTemplate("Your {waist} cm waist ({whr}) in {core}.", values, roles), "Your 72 cm waist (0.72) in Cream.");
  assert.equal(fillTemplate("A {unknown} skirt .", values, roles), "A skirt.");

  const analysis = {
    source: "reference",
    fitReference: {
      parts: { waist: { defined: { title: "Mark your waist", piece: "Wrap dress", tip: "Your {waist} cm waist suits a wrap dress in {supporting}." }, general: { title: "Waist", piece: "Belt", tip: "A belt." } } },
      levers: { lengthen: [{ category: "Footwear", title: "Pointed flats", tip: "In {core}.", colourRole: "Core" }] },
    },
  };
  const g = guideFor("waist", analysis, fitGuides(values), { values, colours: roles, gender: "female" });
  assert.deepEqual([g.mapping, g.piece, g.tip], ["WAIST → HIPS", "Wrap dress", "Your 72 cm waist suits a wrap dress in Olive."]);
  assert.equal(guideFor("hips", analysis, fitGuides(values), { values, colours: roles }).mapping, "WAIST → HIPS", "not in the reference: the rules'");
  const levers = leversFor(analysis, values, roles, "female");
  assert.deepEqual(levers.map((l) => [l.kind, l.color.name, l.short_tip]), [["shoes", "Cream", "In Cream."]]);
});

test("a reference tip without numbers is led by the visitor's own measurements", () => {
  const values = fitValues(PROFILE);
  const roles = paletteRoles(PALETTE);
  assert.equal(measuredLine("waist", values), "Waist 72 cm, hips 100 cm (ratio 0.72).");
  assert.equal(measuredLine("legs", values), "Inseam 72 cm at 168 cm tall (43% leg).");
  assert.equal(measuredLine("bust", fitValues(null)), "");
  const analysis = { source: "reference", fitReference: { parts: { legs: { short: { title: "Create longer leg lines", piece: "High-rise trousers", tip: "High-rise trousers raise your waistline." } } } } };
  const g = guideFor("inseam", analysis, fitGuides(values), { values, colours: roles, gender: "female" });
  assert.equal(g.tip, "Inseam 72 cm at 168 cm tall (43% leg). High-rise trousers raise your waistline.");
});
