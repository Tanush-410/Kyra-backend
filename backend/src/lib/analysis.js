import { matchesAvoided } from './colors.js';
import { normalizeHex, normalizeString, promptText } from './normalize.js';

// Colour and fit analysis: ONE AI call per visit, made once the photo is measured (undertone from the
// sidecar, Monk Skin Tone and HMR body measurements from Kyra-EtoE). It returns what the Skin Tone and
// Fit Analysis screens show (Minal's design; her static stub is the shape):
//   palette: five colours for the detected undertone and depth, each with its role and why it suits them
//   guides:  per body part (shoulders, bust, waist, hips, legs), the fashion piece that suits it and why
//   levers:  the three styling levers that suit them best, each one of top / bottom / footwear / accessory,
//            in a palette colour
// The outfits are then designed in this palette. Without the AI (outage, budget, rehearsal without the
// mock), the rule-based palette (palette.js) and the kiosk's rule-based notes are used instead.

export const ROLES = ['Core', 'Supporting', 'Accent'];
export const PARTS = ['shoulders', 'bust', 'waist', 'hips', 'legs'];
export const LEVER_CATEGORIES = ['Tops', 'Bottoms', 'Footwear', 'Accessories'];
// The tag on the info card for each part (Minal's proportion guides)
export const PART_MAPPING = {
  shoulders: 'SHOULDERS → WAIST',
  bust: 'BUST → WAIST',
  waist: 'WAIST → HIPS',
  hips: 'HIPS → SHOULDERS',
  legs: 'HEIGHT → INSEAM'
};

const guide = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'piece', 'tip'],
  properties: { title: { type: 'string' }, piece: { type: 'string' }, tip: { type: 'string' } }
};
const lever = {
  type: 'object',
  additionalProperties: false,
  required: ['category', 'title', 'colour', 'tip'],
  properties: {
    category: { type: 'string', enum: LEVER_CATEGORIES },
    title: { type: 'string' },
    colour: { type: 'string' },
    tip: { type: 'string' }
  }
};

export const ANALYSIS_SCHEMA = {
  name: 'colour_fit_analysis',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['palette', 'guides', 'levers'],
    properties: {
      palette: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'hex', 'role', 'reason'],
          properties: {
            name: { type: 'string' },
            hex: { type: 'string' },
            role: { type: 'string', enum: ROLES },
            reason: { type: 'string' }
          }
        }
      },
      guides: {
        type: 'object',
        additionalProperties: false,
        required: PARTS,
        properties: Object.fromEntries(PARTS.map((part) => [part, guide]))
      },
      levers: { type: 'array', items: lever }
    }
  }
};

const round = (cm) => Math.round(cm);

/** The prompt: what was measured, and what to return. Short on purpose (it is paid per token). */
export function analysisPrompt({ profile, gender, style, avoidColors = [] }) {
  const skin = profile.skinMeasurement || {};
  const etoe = profile.kyraEtoe || {};
  const mst = etoe.mst?.category ? `Monk Skin Tone ${etoe.mst.category}/10` : '';
  const lab = skin.lab ? `skin CIELAB L*${round(skin.lab.L)} a*${round(skin.lab.a)} b*${round(skin.lab.b)}` : '';
  const measurements = Object.entries(etoe.fit?.measurements || {})
    .slice(0, 16)
    .map(([name, cm]) => `${promptText(name, 30)} ${round(cm)}`)
    .join(', ');
  const undertone = `${profile.olive ? 'olive ' : ''}${profile.skinUndertone || 'neutral'} undertone${profile.skinUndertoneSource === 'fallback' ? ' (unsure: suit all undertones)' : ''}`;
  return [
    'Colour and fit analysis for a smart-mirror stylist.',
    `Person: ${[gender, undertone, profile.skinDepth && `${profile.skinDepth} skin`, mst, lab, profile.heightCm && `${round(profile.heightCm)} cm tall`, profile.build && `${profile.build} build`].filter(Boolean).join(', ')}.`,
    measurements ? `Body measurements (cm): ${measurements}.` : 'No body measurements: give general guidance.',
    style ? `Looking for: ${promptText(style, 80)}.` : '',
    avoidColors.length ? `Never use: ${avoidColors.map((c) => promptText(c, 30)).join(', ')}.` : '',
    'palette: exactly 5 colours chosen for this undertone and depth (warm: golden, earthy; cool: blue-based, jewel; neutral: balanced, muted; olive: earthy greens, plums, bronzes), in order 2 Core (easy, wearable), 2 Supporting, 1 Accent (most vivid). Name, hex, and reason: why it suits this person, max 12 words.',
    'guides: for each body part, the one fashion piece that suits it (piece, max 5 words), a title (max 5 words) and a tip (max 28 words) using their proportions and a palette colour name.',
    'levers: the 3 styling levers that suit this person best, in 3 different categories out of Tops, Bottoms, Footwear, Accessories. title max 5 words, colour = a palette colour name, tip max 20 words.',
    'No comments on looks, weight, age or ethnicity.'
  ]
    .filter(Boolean)
    .join('\n');
}

const clip = (value, max) => normalizeString(value).slice(0, max);
const ROLE_ORDER = { Core: 0, Supporting: 1, Accent: 2 };

/**
 * The AI's answer, checked: null when the palette isn't usable (then the rules are used). Colours the
 * visitor wants to avoid are dropped; roles are put in display order (Core, Supporting, Accent).
 */
export function normalizeAnalysis(raw, { avoidColors = [] } = {}) {
  const seen = new Set();
  const palette = (Array.isArray(raw?.palette) ? raw.palette : [])
    .map((c) => ({ name: clip(c?.name, 30), hex: normalizeHex(c?.hex), role: ROLES.includes(c?.role) ? c.role : 'Supporting', reason: clip(c?.reason, 140) }))
    .filter((c) => c.name && c.hex && !seen.has(c.hex) && seen.add(c.hex) && !matchesAvoided(c, avoidColors))
    .slice(0, 5)
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
  if (palette.length < 3) {
    return null;
  }
  const colourByName = (name) => palette.find((c) => c.name.toLowerCase() === String(name || '').trim().toLowerCase()) || null;

  const guides = {};
  for (const part of PARTS) {
    const g = raw?.guides?.[part];
    const tip = clip(g?.tip, 220);
    if (tip) {
      guides[part] = { mapping: PART_MAPPING[part], title: clip(g?.title, 60) || clip(g?.piece, 60), piece: clip(g?.piece, 60), tip };
    }
  }

  const used = new Set();
  const levers = (Array.isArray(raw?.levers) ? raw.levers : [])
    .filter((l) => LEVER_CATEGORIES.includes(l?.category) && clip(l?.title, 60) && !used.has(l.category) && used.add(l.category))
    .slice(0, 3)
    .map((l) => {
      const colour = colourByName(l.colour);
      return { category: l.category, title: clip(l.title, 60), color: colour ? { name: colour.name, hex: colour.hex } : null, short_tip: clip(l.tip, 180) };
    });

  return { source: 'ai', palette, guides, levers };
}

/** Asks the AI (one call). Resolves to the checked analysis, or null on any failure or after timeoutMs. */
export async function analyseColourAndFit({ openai, profile, gender, style, avoidColors = [], timeoutMs = 30000, onUsage, log }) {
  let timer;
  try {
    const raw = await Promise.race([
      openai.respondJson({ text: analysisPrompt({ profile, gender, style, avoidColors }), schema: ANALYSIS_SCHEMA, kind: 'analysis', onUsage }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${timeoutMs} ms`)), timeoutMs);
      })
    ]);
    const analysis = normalizeAnalysis(raw, { avoidColors });
    if (!analysis) {
      log?.warn('Colour and fit analysis returned no usable palette; using the rules');
    }
    return analysis;
  } catch (error) {
    log?.warn({ error: error.message }, 'Colour and fit analysis failed; using the rules');
    return null;
  } finally {
    clearTimeout(timer);
  }
}
