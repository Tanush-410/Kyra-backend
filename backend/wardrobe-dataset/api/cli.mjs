#!/usr/bin/env node
// Query the wardrobe from a terminal.
//
//   node api/cli.mjs --gender male --category shirt --palette warm
//   node api/cli.mjs --gender female --category formal --compatibleWith cool
//   node api/cli.mjs --category jacket --colorFamily neutral --style casual --compatibleWith warm,neutral
//   node api/cli.mjs --gender male --mst 8 --build broad --goal longer --limit 5
//   node api/cli.mjs fits --group bottom --build slim --height tall --goal add
//   node api/cli.mjs mst --hex "#A07E56"
//   node api/cli.mjs examples                      # the brief's example queries
//   add --json for machine-readable output

import { openCatalogue } from './catalogue.mjs';

const argv = process.argv.slice(2);
const command = argv[0] && !argv[0].startsWith('--') ? argv.shift() : 'query';
const opts = {};
for (let i = 0; i < argv.length; i += 1) {
  if (!argv[i].startsWith('--')) continue;
  const key = argv[i].slice(2);
  const next = argv[i + 1];
  if (next === undefined || next.startsWith('--')) opts[key] = true;
  else {
    opts[key] = next.includes(',') ? next.split(',') : next;
    i += 1;
  }
}
const json = Boolean(opts.json);
delete opts.json;
const wardrobe = openCatalogue();

function show(result, title) {
  if (json) return console.log(JSON.stringify(result, null, 2));
  if (title) console.log(`\n${title}`);
  console.log(`${result.total} match${result.total === 1 ? '' : 'es'}${result.total > result.items.length ? ` (showing ${result.items.length})` : ''}`);
  for (const i of result.items) {
    const flag = i.commercial_usage_verified ? '' : '  [unverified]';
    const label = i.name.toLowerCase().includes(String(i.color_name).split(' ')[0].toLowerCase()) ? i.name : `${i.color_name} ${i.name}`;
    console.log(`  ${i.item_id.padEnd(14)} ${label.padEnd(44)} ${String(i.fit ?? '–').padEnd(9)} ${i.primary_color}  ${i.compatible_palettes.join('/').padEnd(20)} MST ${i.mst_recommended.join(',') || '–'}  ${i.image_path}${flag}`);
  }
}

if (command === 'fits') {
  const fits = wardrobe.recommendFits(opts);
  if (json) console.log(JSON.stringify(fits, null, 2));
  else for (const f of fits) console.log(`${f.avoid ? 'avoid   ' : `score ${f.score} `} ${f.fit.padEnd(10)} ${f.reasons.join(' | ')}`);
} else if (command === 'mst') {
  const shade = opts.hex ? wardrobe.mstFromHex(opts.hex) : wardrobe.mstFromLab([Number(opts.L), Number(opts.a), Number(opts.b)]);
  console.log(json ? JSON.stringify({ mst: shade }) : `MST ${shade}`);
} else if (command === 'examples') {
  show(wardrobe.query({ gender: 'male', category: 'shirt', compatibleWith: 'warm', limit: 5 }), 'Male shirts suitable for warm undertones');
  show(wardrobe.query({ gender: 'female', category: 'formal', compatibleWith: 'cool', limit: 5 }), 'Female formal wear compatible with cool undertones');
  show(wardrobe.query({ category: 'jacket', colorFamily: 'neutral', style: 'casual', compatibleWith: ['warm', 'neutral'], limit: 5 }), 'Neutral-coloured casual jackets suitable for warm and neutral palettes');
} else {
  for (const n of ['mst', 'limit', 'offset', 'colorTolerance']) if (opts[n] !== undefined) opts[n] = Number(opts[n]);
  show(wardrobe.query(opts));
}
