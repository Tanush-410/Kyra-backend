import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { matchesAvoided } from './colors.js';
import { blendColours } from './palette.js';
import { normalizeHex, normalizeString } from './normalize.js';

// The colour and fit reference: written once (ChatGPT drafts, the team reviews), read at start-up, and
// used for every visit instead of an AI call. Files in REFERENCE_DIR (backend/reference by default):
//
//   colour-warm.json, colour-cool.json, colour-neutral.json
//     { "undertone": "warm", "levels": { "1": [10 colours], ..., "10": [10 colours] } }
//     each colour { "name", "hex", "role": "Core" | "Supporting" | "Accent", "reason" }; levels are the Monk
//     Skin Tone (MST) 1 (lightest) to 10 (deepest); colours ranked best first within their role.
//
//   fit-female.json, fit-male.json, fit-unisex.json (unisex: visitors who didn't say)
//     { "gender": "female", "parts": { part: { class: { "title", "piece", "tip" } } }, "levers": { goal: [3 levers] } }
//     parts and classes: FIT_CLASSES below; each lever { "category", "title", "tip", "colour_role" }.
//     Tips may use placeholders the kiosk fills in: {shoulders} {bust} {waist} {hips} {inseam} {height}
//     (cm), {whr}, {leg_percent}, {core} {supporting} {accent} (palette colour names).
//
// A missing or broken file is skipped with a warning; the built-in rules cover what's missing.

export const UNDERTONES = ['warm', 'cool', 'neutral', 'olive'];
export const ROLES = ['Core', 'Supporting', 'Accent'];
export const FIT_CLASSES = {
  shoulders: ['v_taper', 'balanced', 'straight', 'general'],
  bust: ['defined', 'gentle', 'straight', 'general'],
  waist: ['defined', 'balanced', 'straight', 'general'],
  hips: ['hips_wider', 'balanced', 'shoulders_wider', 'general'],
  legs: ['long', 'balanced', 'short', 'general']
};
export const FIT_GOALS = ['lengthen', 'balance_shoulders', 'balance_hips', 'add_shape', 'streamline'];
export const LEVER_CATEGORIES = ['Tops', 'Bottoms', 'Footwear', 'Accessories'];
const GENDERS = ['female', 'male', 'unisex'];

const clip = (value, max) => normalizeString(value).slice(0, max);

function readJson(file, log) {
  if (!existsSync(file)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/^```(?:json)?\s*|\s*```\s*$/g, ''));
  } catch (error) {
    log?.warn({ file, error: error.message }, 'Reference file is not valid JSON; skipped');
    return null;
  }
}

/** One undertone's levels, checked: { 1: [colours], ... } with only usable colours, or null. */
export function normalizeColourLevels(raw) {
  const levels = {};
  for (let mst = 1; mst <= 10; mst += 1) {
    const seen = new Set();
    const list = (Array.isArray(raw?.levels?.[mst]) ? raw.levels[mst] : [])
      .map((c) => ({ name: clip(c?.name, 30), hex: normalizeHex(c?.hex), role: ROLES.includes(c?.role) ? c.role : 'Supporting', reason: clip(c?.reason, 140) }))
      .filter((c) => c.name && c.hex && !seen.has(c.hex) && seen.add(c.hex));
    if (list.length >= 5) {
      levels[mst] = list;
    }
  }
  return Object.keys(levels).length ? levels : null;
}

/** One gender's fit reference, checked: { parts, levers } with only usable entries, or null. */
export function normalizeFit(raw) {
  const parts = {};
  for (const [part, classes] of Object.entries(FIT_CLASSES)) {
    for (const name of classes) {
      const entry = raw?.parts?.[part]?.[name];
      const tip = clip(entry?.tip, 260);
      if (tip) {
        parts[part] ||= {};
        parts[part][name] = { title: clip(entry.title, 60), piece: clip(entry.piece, 60), tip };
      }
    }
  }
  const levers = {};
  for (const goal of FIT_GOALS) {
    const used = new Set();
    const list = (Array.isArray(raw?.levers?.[goal]) ? raw.levers[goal] : [])
      .filter((l) => LEVER_CATEGORIES.includes(l?.category) && clip(l?.title, 60) && !used.has(l.category) && used.add(l.category))
      .slice(0, 3)
      .map((l) => ({ category: l.category, title: clip(l.title, 60), tip: clip(l.tip, 200), colourRole: ROLES.includes(l.colour_role) ? l.colour_role : 'Core' }));
    if (list.length) {
      levers[goal] = list;
    }
  }
  return Object.keys(parts).length || Object.keys(levers).length ? { parts, levers } : null;
}

/** Reads the reference folder: { colour: { warm: levels, ... }, fit: { female, male, unisex }, summary }. */
export function loadReference(dir, log) {
  const colour = {};
  const fit = {};
  for (const undertone of UNDERTONES) {
    const levels = normalizeColourLevels(readJson(path.join(dir, `colour-${undertone}.json`), log));
    if (levels) {
      colour[undertone] = levels;
    }
  }
  for (const gender of GENDERS) {
    const entry = normalizeFit(readJson(path.join(dir, `fit-${gender}.json`), log));
    if (entry) {
      fit[gender] = entry;
    }
  }
  const summary = {
    dir,
    colour: Object.fromEntries(Object.entries(colour).map(([u, levels]) => [u, Object.keys(levels).length])),
    fit: Object.keys(fit)
  };
  log?.info(summary, 'Colour and fit reference loaded (missing parts use the built-in rules)');
  return { colour, fit, summary };
}

// Skin depth words (sidecar) -> an MST level, when Kyra-EtoE didn't measure one.
const DEPTH_MST = { fair: 2, light: 4, medium: 5, tan: 7, deep: 9 };

/** The visitor's MST level: Kyra-EtoE's reading, else from the skin depth, else the middle (5). */
export function mstLevel(profile) {
  const measured = Number(profile?.kyraEtoe?.mst?.category);
  if (Number.isInteger(measured) && measured >= 1 && measured <= 10) {
    return measured;
  }
  return DEPTH_MST[profile?.skinDepth] || 5;
}

/**
 * The visitor's colours from the reference (avoided colours left out), in display order: the best 2 Core,
 * 2 Supporting and 1 Accent first (the five on the Skin Tone screen), then the rest (also used for outfits).
 * Null when the reference has nothing for this undertone (then the rules are used).
 */
export function referencePalette(reference, profile, avoidColors = []) {
  const undertone = profile?.olive ? 'olive' : UNDERTONES.includes(profile?.skinUndertone) ? profile.skinUndertone : 'neutral';
  const levels = reference?.colour?.[undertone] || (undertone === 'olive' ? reference?.colour?.neutral : null);
  if (!levels) {
    return null;
  }
  const level = mstLevel(profile);
  // The nearest level the file has (normally the exact one).
  const nearest = Object.keys(levels).map(Number).sort((a, b) => Math.abs(a - level) - Math.abs(b - level))[0];
  const colours = levels[nearest].filter((c) => !matchesAvoided(c, avoidColors));
  if (colours.length < 3) {
    return null;
  }
  const ranked = rank(colours);
  // On the boundary between two undertones: the neighbour's best colours (same MST level) are blended in.
  const lean = undertone !== 'olive' && profile?.undertoneLean !== undertone ? profile?.undertoneLean : null;
  const neighbour = lean && reference?.colour?.[lean];
  if (neighbour) {
    const near = Object.keys(neighbour).map(Number).sort((a, b) => Math.abs(a - level) - Math.abs(b - level))[0];
    const theirs = rank(neighbour[near].filter((c) => !matchesAvoided(c, avoidColors)));
    return { undertone, lean, level: nearest, colours: blendColours(ranked, theirs) };
  }
  return { undertone, level: nearest, colours: ranked };
}

// Two Core, two Supporting and one Accent first (the five shown), then the rest in order.
function rank(colours) {
  const take = (role, n) => colours.filter((c) => c.role === role).slice(0, n);
  const first = [...take('Core', 2), ...take('Supporting', 2), ...take('Accent', 1)];
  const rest = colours.filter((c) => !first.includes(c));
  // Fewer than five in the right roles: fill the five from the rest, in order.
  while (first.length < 5 && rest.length) {
    first.push(rest.shift());
  }
  return [...first, ...rest];
}

/** The fit reference for a visitor: their gender's file, else the unisex one, else null. */
export const fitReferenceFor = (reference, gender) => reference?.fit?.[gender] || reference?.fit?.unisex || null;
