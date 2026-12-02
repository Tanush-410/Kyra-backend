// Checks the colour and fit reference files (backend/reference, or REFERENCE_DIR) before a restart:
// what will be used, and what is missing or wrong. Usage: npm run check-reference
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { backendRoot, loadLocalEnv } from '../src/config.js';
import { FIT_CLASSES, FIT_GOALS, loadReference, UNDERTONES } from '../src/lib/reference.js';

loadLocalEnv();
const dir = path.resolve(backendRoot, process.env.REFERENCE_DIR || 'reference');
const problems = [];
const quiet = { info() {}, warn: (o, msg) => problems.push(`${msg}: ${o.file} (${o.error})`) };
const ref = loadReference(dir, quiet);

console.log(`Reference folder: ${dir}\n`);
for (const u of UNDERTONES) {
  const file = path.join(dir, `colour-${u}.json`);
  const levels = ref.colour[u];
  if (!existsSync(file)) {
    console.log(`${`colour-${u}.json`.padEnd(22)}MISSING (the built-in rules are used for ${u})`);
    continue;
  }
  if (!levels) {
    console.log(`${`colour-${u}.json`.padEnd(22)}UNUSABLE (no level with 5+ valid colours)`);
    continue;
  }
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^```(?:json)?\s*|\s*```\s*$/g, ''));
  const notes = [];
  for (let mst = 1; mst <= 10; mst += 1) {
    const got = levels[mst];
    const sent = Array.isArray(raw?.levels?.[mst]) ? raw.levels[mst].length : 0;
    if (!got) notes.push(`MST ${mst} missing`);
    else {
      const roles = ['Core', 'Supporting', 'Accent'].map((r) => got.filter((c) => c.role === r).length).join('/');
      if (got.length !== 10 || roles !== '4/4/2') notes.push(`MST ${mst}: ${got.length} usable of ${sent}, roles ${roles} (want 10, 4/4/2)`);
      if (got.some((c) => !c.reason)) notes.push(`MST ${mst}: some colours have no reason`);
    }
  }
  console.log(`${`colour-${u}.json`.padEnd(22)}${Object.keys(levels).length}/10 levels${notes.length ? `\n  - ${notes.join('\n  - ')}` : ', all complete'}`);
}
console.log('');
for (const g of ['female', 'male', 'unisex']) {
  const fit = ref.fit[g];
  if (!existsSync(path.join(dir, `fit-${g}.json`))) {
    console.log(`${`fit-${g}.json`.padEnd(22)}MISSING${g === 'unisex' ? '' : ' (unisex is used, else the built-in rules)'}`);
    continue;
  }
  if (!fit) {
    console.log(`${`fit-${g}.json`.padEnd(22)}UNUSABLE`);
    continue;
  }
  const missing = [
    ...Object.entries(FIT_CLASSES).flatMap(([part, classes]) => classes.filter((c) => !fit.parts[part]?.[c]).map((c) => `${part}.${c}`)),
    ...FIT_GOALS.filter((goal) => (fit.levers[goal] || []).length !== 3).map((goal) => `levers.${goal} (${(fit.levers[goal] || []).length} of 3)`)
  ];
  console.log(`${`fit-${g}.json`.padEnd(22)}${missing.length ? `incomplete:\n  - ${missing.join('\n  - ')}` : 'complete'}`);
}
if (problems.length) console.log(`\nProblems:\n  - ${problems.join('\n  - ')}`);
console.log('\nRestart the backend (stop-kyra.sh, start-kyra.sh) to use changes.');
