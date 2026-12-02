// Tests for the query API (api/catalogue.mjs) on a small made-up catalogue.
//   node --test tests/
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deltaE00, openCatalogue } from '../api/catalogue.mjs';

const DATASET = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fits = (build, height, goals) => ({ build, height, goals });
const mst = (rec) => ({ scores: Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => [String(n), rec.includes(n) ? 0.8 : 0.2])), rec });
const item = (id, o) => {
  const m = mst(o.mst ?? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  return {
    item_id: id, gender_category: 'male', undertone_palette: 'warm', category: 'shirt', subcategory: 'oxford', name: 'Shirt',
    primary_color: '#C19A6B', color_name: 'Camel', nearest_palette_color: 'Camel', compatible_palettes: ['warm', 'neutral'],
    mst_scores: m.scores, mst_recommended: m.rec, fit: 'slim', fit_recommended_for: fits(['slim', 'medium'], ['petite', 'average'], ['reduce']),
    style: ['smart-casual'], occasion: ['office'], fabric: 'cotton oxford', image_path: `wardrobe/x/${id}.webp`, thumb_path: `wardrobe/x/thumbs/${id}.webp`,
    source: 'synthetic', commercial_usage_verified: true, ...o, ...(o.mst ? { mst_scores: m.scores, mst_recommended: m.rec } : {})
  };
};

function fixture(items) {
  const dir = mkdtempSync(path.join(tmpdir(), 'wardrobe-'));
  mkdirSync(path.join(dir, 'catalogue'));
  cpSync(path.join(DATASET, 'config'), path.join(dir, 'config'), { recursive: true });
  writeFileSync(path.join(dir, 'catalogue', 'catalogue.json'), JSON.stringify({ items }));
  return openCatalogue(dir);
}

const ITEMS = [
  item('M_WARM_001', {}),
  item('M_COOL_001', { undertone_palette: 'cool', primary_color: '#1F4E9E', color_name: 'Cobalt', nearest_palette_color: 'Cobalt', compatible_palettes: ['cool'], fit: 'regular', fit_recommended_for: fits(['slim', 'medium', 'broad'], ['petite', 'average', 'tall'], ['balance', 'reduce']) }),
  item('F_WARM_001', { gender_category: 'female', category: 'formal', subcategory: 'blazer', style: ['formal'], fabric: 'wool blend' }),
  item('M_WARM_002', { category: 'jacket', primary_color: '#D8C3A5', color_name: 'Beige', style: ['casual'], fit: 'relaxed', fit_recommended_for: fits(['slim', 'medium'], ['average', 'tall'], ['add']), mst: [1, 2, 3, 6, 7, 8, 9, 10] }),
  item('M_WARM_003', { category: 'footwear', subcategory: 'sneakers', fit: null, fit_recommended_for: fits([], [], []) }),
  item('M_EXT_001', { source: 'kyra-existing', commercial_usage_verified: false }),
  item('M_WARM_004', { duplicate_of: 'M_WARM_001' })
];

test('filters: gender, palette, category, compatible palettes, occasion, style, fabric', () => {
  const w = fixture(ITEMS);
  assert.deepEqual(w.query({ gender: 'male', category: 'shirt', palette: 'warm' }).items.map((i) => i.item_id), ['M_WARM_001', 'M_EXT_001']);
  assert.deepEqual(w.query({ gender: 'female', category: 'formal', compatibleWith: 'warm' }).items.map((i) => i.item_id), ['F_WARM_001']);
  assert.equal(w.query({ compatibleWith: ['warm', 'neutral'], category: 'shirt', palette: 'cool' }).total, 0, 'must suit every palette asked for');
  assert.equal(w.query({ fabric: 'WOOL' }).total, 1);
  assert.equal(w.query({ occasion: 'office', style: 'formal' }).total, 1);
});

test('colour: a hex within tolerance, a colour word, or the neutral family', () => {
  const w = fixture(ITEMS);
  assert.deepEqual(w.query({ color: '#1E50A0' }).items.map((i) => i.item_id), ['M_COOL_001']);
  assert.equal(w.query({ color: 'cobalt' }).total, 1);
  assert.deepEqual(w.query({ category: 'jacket', colorFamily: 'neutral', style: 'casual', compatibleWith: ['warm', 'neutral'] }).items.map((i) => i.item_id), ['M_WARM_002'],
    "the brief's example: neutral-coloured casual jackets for warm and neutral palettes");
});

test('skin shade and body: MST, build, height and goal; shoes always pass body filters', () => {
  const w = fixture(ITEMS);
  assert.equal(w.query({ mst: 4 }).items.some((i) => i.item_id === 'M_WARM_002'), false, 'not recommended for MST 4');
  const broad = w.query({ gender: 'male', build: 'broad' }).items.map((i) => i.item_id);
  assert.deepEqual(broad.sort(), ['M_COOL_001', 'M_WARM_003'], 'a slim shirt is left out for a broad build; the sneakers stay');
  assert.deepEqual(w.query({ goal: 'add', category: 'jacket' }).items.map((i) => i.item_id), ['M_WARM_002']);
});

test('verified only, duplicates, paths, ranking and paging', () => {
  const w = fixture(ITEMS);
  assert.equal(w.query({ verifiedOnly: true }).items.some((i) => i.item_id === 'M_EXT_001'), false);
  assert.equal(w.query({}).items.some((i) => i.item_id === 'M_WARM_004'), false, 'near-duplicates left out by default');
  assert.equal(w.query({ includeDuplicates: true }).total, ITEMS.length);
  const first = w.query({ palette: 'warm', limit: 1 });
  assert.equal(first.items.length, 1);
  assert.ok(first.items[0].image_file.endsWith(first.items[0].image_path) && !('image' in first.items[0]), 'paths, never image bytes');
  assert.equal(w.get('M_COOL_001').category, 'shirt');
  assert.equal(w.get('NOPE'), null);
});

test('fit analysis recommends baggy, slim or regular with reasons, and says what to avoid', () => {
  const w = fixture(ITEMS);
  const bottoms = w.recommendFits({ group: 'jeans', build: 'slim', height: 'tall', goal: 'add' });
  assert.deepEqual(bottoms.slice(0, 2).map((f) => f.fit).sort(), ['relaxed', 'wide-leg']);
  assert.ok(bottoms.find((f) => f.fit === 'baggy').score >= 2);
  assert.equal(bottoms.find((f) => f.fit === 'skinny').avoid, true);
  const petite = w.recommendFits({ group: 'bottom', height: 'petite' });
  assert.equal(petite.find((f) => f.fit === 'baggy').avoid, true);
  assert.ok(petite.find((f) => f.fit === 'slim').score > 0);
  assert.ok(petite[0].reasons.length > 0);
});

test('Monk Skin Tone: a measured skin colour maps to its shade; depth groups map to shades', () => {
  const w = fixture(ITEMS);
  assert.equal(w.mstFromHex('#A07E56'), 6);
  assert.equal(w.mstFromHex('#2A2420'), 10);
  assert.deepEqual(w.mstForDepth('deep'), [7, 8, 9, 10]);
  assert.ok(Math.abs(deltaE00([50, 2.6772, -79.7751], [50, 0, -82.7485]) - 2.0425) < 1e-4, 'CIEDE2000 reference pair');
});
