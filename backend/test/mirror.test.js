import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { fallbackOptions, enforceDesign } from '../src/lib/outfit-design.js';
import { buildPalette, fitGuidance } from '../src/lib/palette.js';
import { VISITOR_MESSAGES } from '../src/lib/mirror.js';
import { createLimiter } from '../src/lib/queue.js';
import { bundleFor, fakeSidecar, generatedImage, mirrorApp, waitFor, waitForRender } from './mirror-helpers.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tempDir } from './helpers.js';
import { loadWardrobe, matchPercent, matchWhy, wardrobeOptions, wardrobeProfile } from '../src/lib/wardrobe.js';
import { blendColours } from '../src/lib/palette.js';
import { loadReference, referencePalette } from '../src/lib/reference.js';

const DESIGN = {
  options: [
    {
      title: 'Earthy smart',
      summary: 'Olive overshirt with cream tee and chocolate trousers.',
      reasoning: 'Olive and cream suit a warm undertone.',
      items: [
        { category: 'top', name: 'Cotton crew tee', colorName: 'Cream', hex: '#EFE3C6', fit: 'regular', material: 'cotton' },
        { category: 'bottom', name: 'Pleated trousers', colorName: 'Chocolate', hex: '#5A3A24', fit: 'relaxed', material: 'wool' },
        { category: 'shoes', name: 'Suede loafers', colorName: 'Hot pink', hex: '#FF00AA', fit: '', material: 'suede' }
      ]
    },
    {
      title: 'Teal accent',
      summary: 'Teal knit polo with navy chinos.',
      reasoning: 'Teal flatters medium warm skin.',
      items: [
        { category: 'top', name: 'Knit polo', colorName: 'Teal', hex: '#1E7A73', fit: 'slim', material: 'knit' },
        { category: 'bottom', name: 'Chinos', colorName: 'Navy', hex: '#1F2A44', fit: 'straight', material: 'cotton' }
      ]
    },
    { title: 'Broken', summary: 'Only shoes.', reasoning: '', items: [{ category: 'shoes', name: 'Boots', colorName: 'Brown', hex: '#4E3423', fit: '', material: '' }] }
  ]
};

function sseResponse(chunks, delayMs) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      controller.close();
    }
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function mirrorOpenAI({ design = DESIGN, failDesign = false, stream = false, streamText = false, images } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    if (String(url).endsWith('/images/edits')) {
      const form = init.body;
      calls.push({ kind: 'image', prompt: form.get('prompt'), hasMask: Boolean(form.get('mask')), stream: form.get('stream'), images: form.getAll('image[]').map((f) => f.name) });
      const base64 = images ? await images(calls.filter((c) => c.kind === 'image').length) : await generatedImage();
      if (stream && form.get('stream') === 'true') {
        const partial = await generatedImage({ body: '#333333' });
        const body = [
          `event: image_edit.partial_image\ndata: ${JSON.stringify({ type: 'image_edit.partial_image', b64_json: partial, partial_image_index: 0 })}\n\n`,
          `event: image_edit.completed\ndata: ${JSON.stringify({ type: 'image_edit.completed', b64_json: base64 })}\n\n`
        ].join('');
        return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      return new Response(JSON.stringify({ data: [{ b64_json: base64 }] }), { status: 200 });
    }
    const payload = JSON.parse(init.body);
    calls.push({ kind: 'text', payload, text: payload.input[0].content[0].text });
    if (failDesign) {
      return new Response(JSON.stringify({ error: { message: 'upstream down' } }), { status: 500 });
    }
    if (streamText && payload.stream) {
      // Deliver the JSON in slices so option 1 completes well before the rest.
      const text = JSON.stringify(design);
      const cut = text.indexOf('{"title":"Teal accent"');
      const deltas = [text.slice(0, cut), text.slice(cut, cut + 40), text.slice(cut + 40)];
      return sseResponse(
        [...deltas.map((delta) => `data: ${JSON.stringify({ type: 'response.output_text.delta', delta })}\n\n`), `data: ${JSON.stringify({ type: 'response.completed' })}\n\n`],
        150
      );
    }
    return new Response(JSON.stringify({ output_text: JSON.stringify(design) }), { status: 200 });
  };
  return { fetchImpl, calls, callsOf: (kind) => calls.filter((call) => call.kind === kind) };
}

const startUpload = (app, extra = {}) =>
  app.inject({ method: 'POST', url: '/api/v2/sessions', payload: { style: 'smart casual', consent: true, imageDataUrl: 'PLACEHOLDER', ...extra } });

async function photo() {
  const buffer = await sharp({ create: { width: 600, height: 900, channels: 3, background: { r: 120, g: 110, b: 100 } } })
    .composite([{ input: await sharp({ create: { width: 200, height: 600, channels: 3, background: { r: 30, g: 40, b: 60 } } }).png().toBuffer(), left: 200, top: 200 }])
    .jpeg()
    .toBuffer();
  return `data:image/jpeg;base64,${buffer.toString('base64')}`;
}

test('palette rules: same profile always gives the same palette, and avoided colours are removed', () => {
  const warm = buildPalette({ skinUndertone: 'warm', skinDepth: 'medium' });
  assert.deepEqual(warm, buildPalette({ skinUndertone: 'warm', skinDepth: 'medium' }));
  assert.equal(warm.palette[0].name, 'Terracotta');
  const cool = buildPalette({ skinUndertone: 'cool', skinDepth: 'deep' });
  assert.notDeepEqual(cool.palette, warm.palette);
  const noOlive = buildPalette({ skinUndertone: 'warm', skinDepth: 'medium' }, ['olive', 'navy']);
  assert.equal(noOlive.allowed.some((c) => /olive|navy/i.test(c.name)), false);
  assert.equal(buildPalette({ skinUndertone: null, skinDepth: null }).basis.assumed, true);
  assert.match(fitGuidance({ heightImpression: 'petite', build: 'broad' }).join(' '), /High-rise[\s\S]*V-necks/i);
});

test('design enforcement snaps colours into the palette and drops incomplete outfits', () => {
  const palette = buildPalette({ skinUndertone: 'warm', skinDepth: 'medium' });
  const options = enforceDesign(DESIGN.options, palette.allowed);
  assert.equal(options.length, 2, 'option without top+bottom is dropped');
  const shoes = options[0].items.find((item) => item.category === 'shoes');
  assert.ok(palette.allowed.some((c) => c.hex === shoes.hex), 'hot pink snapped into palette');
  assert.equal(shoes.recoloured, true);
  const avoided = enforceDesign(DESIGN.options, palette.allowed, ['teal']);
  assert.equal(avoided.flatMap((o) => o.items).some((item) => /teal/i.test(item.colorName)), false);
});

test('incremental parser yields each option as soon as its JSON object closes', async () => {
  const { completeOptionObjects, designOptions } = await import('../src/lib/outfit-design.js');
  const text = JSON.stringify({ options: [{ title: 'a "quoted} brace', items: [] }, { title: 'b', items: [] }] });
  assert.equal(completeOptionObjects(text.slice(0, 20)).length, 0);
  assert.equal(completeOptionObjects(text.slice(0, text.indexOf('{"title":"b"'))).length, 1);
  assert.equal(JSON.parse(completeOptionObjects(text)[0]).title, 'a "quoted} brace');

  const seen = [];
  const full = JSON.stringify(DESIGN);
  const fakeOpenAI = {
    async respondStream({ onText }) {
      for (let end = 50; end < full.length; end += 50) {
        onText(full.slice(0, end));
        seen.push(`text:${end}`);
      }
      return full;
    }
  };
  const palette = buildPalette({ skinUndertone: 'warm', skinDepth: 'medium' });
  const options = await designOptions({
    openai: fakeOpenAI,
    onOption: (option) => seen.push(`option:${option.option}`),
    request: { style: 'casual', profile: {}, palette, fitLines: [], preferences: { avoidColors: [], modesty: 'standard' }, previous: [], feedback: '' }
  });
  assert.equal(options.length, 2);
  assert.ok(seen.indexOf('option:1') < seen.indexOf('option:2'));
  assert.ok(seen.indexOf('option:1') < seen.length - 5, 'option 1 arrives long before the stream ends');
});

test('fallback options are complete outfits from the palette', () => {
  const palette = buildPalette({ skinUndertone: 'cool', skinDepth: 'light' });
  const options = fallbackOptions({ style: 'wedding guest', gender: 'female', palette, preferences: { avoidColors: [] } });
  assert.equal(options.length, 3);
  // Shoes and an accessory each, and a body: a top and bottom, or (women's looks) a one-piece instead,
  // never both, so the visitor can mix pieces across the three.
  const count = (o, c) => o.items.filter((item) => item.category === c).length;
  assert.ok(options.every((o) => count(o, 'shoes') === 1 && count(o, 'accessory') === 1));
  assert.ok(options.every((o) => (count(o, 'onepiece') === 1 && !count(o, 'top') && !count(o, 'bottom')) || (!count(o, 'onepiece') && count(o, 'top') === 1 && count(o, 'bottom') === 1)));
  assert.ok(options.some((o) => count(o, 'onepiece') === 1), 'women\'s fallbacks include a dress or jumpsuit');
  assert.ok(options.flatMap((o) => o.items).every((item) => palette.allowed.some((c) => c.hex === item.hex)));
});

test('limiter runs at most N tasks and reports queue positions', async () => {
  const limiter = createLimiter(1);
  const positions = [];
  let release;
  const first = limiter.run(() => new Promise((resolve) => (release = resolve)));
  const second = limiter.run(async () => 'second', (position) => positions.push(position));
  assert.deepEqual(limiter.stats(), { running: 1, waiting: 1, concurrency: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  release('first');
  assert.equal(await first, 'first');
  assert.equal(await second, 'second');
  assert.equal(positions[0], 1, 'waits as number 1 in line');
  assert.equal(positions.at(-1), 0, 'then starts');
});

test('upload session: measured profile → palette → one structured design call → masked render with head pasted', async () => {
  const sidecar = fakeSidecar({ bundle: () => bundleFor() });
  const openai = mirrorOpenAI();
  const { app } = await mirrorApp({ openai, sidecar });

  const created = await startUpload(app, { imageDataUrl: await photo(), heightCm: 185 });
  assert.equal(created.statusCode, 201, created.body);
  const { session, render } = await waitForRender(app, created.json().sessionId);

  assert.equal(session.profile.skinUndertone, 'warm');
  assert.equal(session.profile.heightImpression, 'tall');
  assert.equal(session.profile.heightSource, 'visitor');
  assert.equal(session.palette[0].name, 'Terracotta');
  assert.equal(session.rounds[0].source, 'ai');
  assert.equal(session.rounds[0].options.length, 2);

  const textCalls = openai.callsOf('text');
  assert.equal(textCalls.length, 1, 'exactly one LLM call before the image');
  assert.equal(textCalls[0].payload.text.format.type, 'json_schema');
  assert.equal(textCalls[0].payload.input[0].content.length, 1, 'design call sends no image');
  assert.match(textCalls[0].text, /Terracotta #C8664A/);
  // 1000: the style spread line (relaxed, smart, statement) added ~15 tokens.
  assert.ok(textCalls[0].text.length < 1000, `design prompt stays short (${textCalls[0].text.length} chars)`);

  const image = openai.callsOf('image')[0];
  assert.equal(image.hasMask, false, 'unmasked by default');
  assert.match(image.prompt, /Keep pose, framing, body shape, face, hair and skin tone exactly/);

  assert.equal(render.status, 'done');
  assert.equal(render.faceCheck.headPasted, true);
  assert.equal(render.faceCheck.passed, true);
  assert.equal(render.faceCheck.method, 'sface-embedding');
  assert.deepEqual(render.faceCheck.handsPasted, ['left', 'right']);
  assert.equal(sidecar.callsTo('/compose').length, 1, 'one sidecar call aligns, pastes, blacks out and checks');

  const final = await sharp(Buffer.from(render.imageDataUrl.split(',')[1], 'base64')).raw().toBuffer({ resolveWithObject: true });
  const pixel = (x, y) => [...final.data.subarray((y * final.info.width + x) * final.info.channels, (y * final.info.width + x) * final.info.channels + 3)];
  // The render's background is #101010, so pure black proves the background was blacked out.
  assert.deepEqual(pixel(10, 10), [0, 0, 0], 'background is pure black');
  const headPixel = pixel(512, 200);
  assert.ok(Math.abs(headPixel[0] - 0xd8) < 12, `head comes from the original capture, got ${headPixel}`);
  const bodyPixel = pixel(512, 900);
  assert.ok(Math.abs(bodyPixel[0] - 0x6b) < 12 && Math.abs(bodyPixel[1] - 0x70) < 12, `body comes from the render (new clothes), got ${bodyPixel}`);
  await app.close();
});

test('RENDER_MASK=true sends the clothing mask and a mask-specific prompt', async () => {
  const openai = mirrorOpenAI();
  const { app } = await mirrorApp({ openai, sidecar: fakeSidecar({ bundle: () => bundleFor() }), env: { RENDER_MASK: 'true' } });
  const created = await startUpload(app, { imageDataUrl: await photo() });
  await waitForRender(app, created.json().sessionId);
  assert.equal(openai.callsOf('image')[0].hasMask, true);
  assert.match(openai.callsOf('image')[0].prompt, /Edit only the transparent mask area/);
  await app.close();
});

test('a render the sidecar cannot align keeps its own face, and with RENDER_RETRIES=1 a failed identity check regenerates once', async () => {
  const sidecar = fakeSidecar({
    bundle: () => bundleFor(),
    compose: (n) => ({ headPasted: false, handsPasted: [], warp: null, alignment: { shift: 0.2 }, similarity: n === 1 ? 0.2 : 0.8, samePerson: n !== 1, threshold: 0.363 })
  });
  const openai = mirrorOpenAI();
  const { app } = await mirrorApp({ openai, sidecar, env: { RENDER_RETRIES: '1' } });
  const created = await startUpload(app, { imageDataUrl: await photo() });
  const { render } = await waitForRender(app, created.json().sessionId);
  assert.equal(openai.callsOf('image').length, 2);
  assert.equal(render.faceCheck.headPasted, false);
  assert.equal(render.faceCheck.passed, true);
  assert.equal(render.faceCheck.attempts, 2);
  await app.close();
});

test('if the sidecar compose step fails, the render is finished locally (head paste + check)', async () => {
  const sidecar = fakeSidecar({ bundle: () => bundleFor(), composeFails: true });
  const { app } = await mirrorApp({ openai: mirrorOpenAI(), sidecar });
  const created = await startUpload(app, { imageDataUrl: await photo() });
  const { render } = await waitForRender(app, created.json().sessionId);
  assert.equal(render.status, 'done');
  assert.equal(render.faceCheck.headPasted, true);
  assert.equal(sidecar.callsTo('/segment').length, 1, 'local path segments for the black background');
  await app.close();
});

test('upload rejected when the sidecar cannot see a face, and 503 when the sidecar is down', async () => {
  const openai = mirrorOpenAI();
  const blocked = await mirrorApp({ openai, sidecar: fakeSidecar({ bundle: () => bundleFor({ guidance: 'face_hidden' }) }) });
  const rejected = await startUpload(blocked.app, { imageDataUrl: await photo() });
  assert.equal(rejected.statusCode, 422);
  assert.match(rejected.json().error, /Face the mirror/);
  await blocked.app.close();

  const down = await mirrorApp({ openai, sidecar: fakeSidecar({ down: true }) });
  assert.equal((await startUpload(down.app, { imageDataUrl: await photo() })).statusCode, 503);
  await down.app.close();
  assert.equal(openai.calls.length, 0);
});

test('AI outage falls back to rule-based options; budget cap gives text-only without images', async () => {
  const outage = mirrorOpenAI({ failDesign: true });
  const first = await mirrorApp({ openai: outage, sidecar: fakeSidecar({ bundle: () => bundleFor() }) });
  const created = await startUpload(first.app, { imageDataUrl: await photo() });
  const { session } = await waitForRender(first.app, created.json().sessionId);
  assert.equal(session.rounds[0].source, 'fallback');
  assert.equal(session.rounds[0].options.length, 3);
  await first.app.close();

  const capped = mirrorOpenAI();
  const second = await mirrorApp({ openai: capped, sidecar: fakeSidecar({ bundle: () => bundleFor() }), env: { DAILY_BUDGET_USD: '0.05' } });
  const id = (await startUpload(second.app, { imageDataUrl: await photo() })).json().sessionId;
  const result = await waitForRender(second.app, id);
  assert.equal(result.render.status, 'failed');
  assert.deepEqual(result.session.degraded, { mode: 'text-only', reason: 'budget', message: VISITOR_MESSAGES.budget });
  assert.equal(capped.callsOf('image').length, 0, 'no paid image call once the cap would be exceeded');
  const metrics = (await second.app.inject('/api/v2/metrics')).json();
  assert.equal(metrics.budget.calls.text, 1);
  await second.app.close();
});

test('redesign: feedback and earlier options go into one new design call; other options render on demand', async () => {
  const openai = mirrorOpenAI();
  const { app } = await mirrorApp({ openai, sidecar: fakeSidecar({ bundle: () => bundleFor() }) });
  const id = (await startUpload(app, { imageDataUrl: await photo() })).json().sessionId;
  await waitForRender(app, id);

  const second = await app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/render`, payload: { round: 1, option: 2 } });
  assert.equal(second.statusCode, 202);
  await waitForRender(app, id, '1.2');

  const redesign = await app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/redesign`, payload: { feedback: 'more colour', preferences: { avoidColors: ['navy'] } } });
  assert.equal(redesign.statusCode, 200, redesign.body);
  const text = openai.callsOf('text')[1].text;
  assert.match(text, /more colour/);
  assert.match(text, /Already shown, do not repeat:[\s\S]*Olive overshirt/);
  assert.doesNotMatch(text.split('; neutrals ')[1].split('\n')[0], /Navy/);
  await waitForRender(app, id, '2.1');
  assert.equal(openai.callsOf('image').length, 3);
  assert.equal((await app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/render`, payload: { round: 9, option: 1 } })).statusCode, 404);
  await app.close();
});

const piece = (category, name, colorName, hex) => ({ category, name, colorName, hex, fit: 'regular', material: 'cotton' });
const MIX_DESIGN = {
  options: [1, 2, 3].map((n) => ({
    title: `Look ${n}`,
    summary: `Outfit ${n}.`,
    reasoning: 'Palette colours.',
    items: [
      piece('top', ['Crew tee', 'Knit polo', 'Linen shirt'][n - 1], 'Cream', '#EFE3C6'),
      piece('bottom', ['Pleated trousers', 'Chinos', 'Straight jeans'][n - 1], 'Chocolate', '#5A3A24'),
      piece('shoes', ['Suede loafers', 'Leather sneakers', 'Desert boots'][n - 1], 'Chocolate', '#5A3A24'),
      piece('accessory', ['Leather watch', 'Woven belt', 'Canvas cap'][n - 1], 'Olive', '#6B7036')
    ]
  }))
};

test('mix: picked pieces from different outfits become one look; only the picked pieces change', async () => {
  const openai = mirrorOpenAI({ design: MIX_DESIGN });
  const { app } = await mirrorApp({ openai, sidecar: fakeSidecar({ bundle: () => bundleFor() }) });
  const id = (await startUpload(app, { imageDataUrl: await photo() })).json().sessionId;
  await waitForRender(app, id);
  assert.match(openai.callsOf('text')[0].text, /one each of top, bottom, shoes, accessory/);
  const mix = (picks) => app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/mix`, payload: { round: 1, picks } });

  // Just a top: a new one-look round that keeps the visitor's own clothes otherwise.
  const topOnly = await mix({ top: 2 });
  assert.equal(topOnly.statusCode, 202, topOnly.body);
  assert.deepEqual(topOnly.json(), { round: 2, option: 1 });
  await waitForRender(app, id, '2.1');
  const prompt = openai.callsOf('image').at(-1).prompt;
  assert.match(prompt, /Keep this person's own outfit/);
  assert.match(prompt, /top: Knit polo/);
  assert.doesNotMatch(prompt, /bottom:|shoes:|accessory:/);

  // All four from different outfits: dressed in them; the same picks again reuse that look.
  const full = await mix({ top: 1, bottom: 3, shoes: 2, accessory: 3 });
  assert.deepEqual(full.json(), { round: 3, option: 1 });
  await waitForRender(app, id, '3.1');
  const dressed = openai.callsOf('image').at(-1).prompt;
  assert.match(dressed, /^Dress this person in:/);
  assert.match(dressed, /top: Crew tee[\s\S]*bottom: Straight jeans[\s\S]*shoes: Leather sneakers[\s\S]*accessory: Canvas cap/);
  const images = openai.callsOf('image').length;
  assert.deepEqual((await mix({ top: 1, bottom: 3, shoes: 2, accessory: 3 })).json(), { round: 3, option: 1 });
  // Every piece of outfit 1 is outfit 1's own look.
  assert.deepEqual((await mix({ top: 1, bottom: 1, shoes: 1, accessory: 1 })).json(), { round: 1, option: 1 });
  assert.equal(openai.callsOf('image').length, images, 'no new pictures for looks already made');

  assert.equal((await mix({})).statusCode, 400);
  assert.equal((await app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/mix`, payload: { round: 9, picks: { top: 1 } } })).statusCode, 404);
  await app.close();
});

test('mix with skipTryOn: the look is made and shown with no picture and no try-on counted', async () => {
  const openai = mirrorOpenAI({ design: MIX_DESIGN });
  const { app } = await mirrorApp({ openai, sidecar: fakeSidecar({ bundle: () => bundleFor() }) });
  const id = (await startUpload(app, { imageDataUrl: await photo() })).json().sessionId;
  await waitForRender(app, id);
  const images = openai.callsOf('image').length;
  const mix = (picks, skipTryOn) => app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/mix`, payload: { round: 1, picks, skipTryOn } });

  const skipped = await mix({ top: 2, shoes: 3 }, true);
  assert.equal(skipped.statusCode, 202, skipped.body);
  assert.deepEqual(skipped.json(), { round: 2, option: 1, tryOn: false });
  // A whole outfit, and the same picks again: shown, still no picture.
  assert.deepEqual((await mix({ top: 3, bottom: 3, shoes: 3, accessory: 3 }, true)).json(), { round: 1, option: 3, tryOn: false });
  assert.deepEqual((await mix({ top: 2, shoes: 3 }, true)).json(), { round: 2, option: 1, tryOn: false });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(openai.callsOf('image').length, images, 'skipping the try-on makes no picture');
  const snapshot = (await app.inject({ method: 'GET', url: `/api/v2/sessions/${id}` })).json();
  assert.equal(snapshot.activeKey, '2.1', 'the skipped look is the one on screen');
  assert.equal(snapshot.rounds.length, 2, 'the mix is kept with the visit');

  // Trying the same picks on later does make its picture.
  assert.deepEqual((await mix({ top: 2, shoes: 3 })).json(), { round: 2, option: 1 });
  await waitForRender(app, id, '2.1');
  assert.equal(openai.callsOf('image').length, images + 1);
  await app.close();
});

const ANALYSIS = {
  palette: [
    { name: 'Rust', hex: '#A8471E', role: 'Accent', reason: 'Warm rust lights up your golden undertone.' },
    { name: 'Camel', hex: '#C19A6B', role: 'Core', reason: 'Soft camel blends with your warm skin.' },
    { name: 'Olive', hex: '#6B7036', role: 'Core', reason: 'Earthy olive echoes your warmth.' },
    { name: 'Teal', hex: '#1E7A73', role: 'Supporting', reason: 'A cool contrast warm skin carries well.' },
    { name: 'Navy', hex: '#1F2A44', role: 'Supporting', reason: 'Deep and calm next to warm tones.' }
  ],
  guides: {
    shoulders: { title: 'Balanced shoulders', piece: 'Wrap top', tip: 'A wrap top in Teal follows your shoulder line.' },
    bust: { title: 'Clean neckline', piece: 'V-neck blouse', tip: 'A V-neck in Camel opens the neckline.' },
    waist: { title: 'Defined waist', piece: 'Belted trousers', tip: 'Belted trousers in Olive mark your waist.' },
    hips: { title: 'Smooth hip line', piece: 'Straight jeans', tip: 'Straight jeans in Navy skim the hip.' },
    legs: { title: 'Longer legs', piece: 'High-rise trousers', tip: 'High-rise trousers in Camel lengthen the leg.' }
  },
  levers: [
    { category: 'Bottoms', title: 'High-rise trousers', colour: 'Camel', tip: 'Raise the waistline.' },
    { category: 'Footwear', title: 'Pointed flats', colour: 'Navy', tip: 'Extend the leg line.' },
    { category: 'Bottoms', title: 'Duplicate category', colour: 'Rust', tip: 'Dropped: one per category.' },
    { category: 'Accessories', title: 'Long pendant', colour: 'Rust', tip: 'Draws the eye down.' }
  ]
};

test('colour and fit analysis: one AI call gives the palette (with reasons), body-part guides and levers; outfits use that palette', async () => {
  const openai = mirrorOpenAI({ design: MIX_DESIGN });
  const fetchImpl = openai.fetchImpl;
  const analysisCalls = [];
  openai.fetchImpl = async (url, init) => {
    const text = String(url).endsWith('/responses') ? JSON.parse(init.body).input[0].content[0].text : '';
    if (text.startsWith('Colour and fit analysis')) {
      analysisCalls.push(text);
      return new Response(JSON.stringify({ output_text: JSON.stringify(ANALYSIS) }), { status: 200 });
    }
    return fetchImpl(url, init);
  };
  const { app } = await mirrorApp({ openai, sidecar: fakeSidecar({ bundle: () => bundleFor() }), env: { COLOUR_ANALYSIS: 'true' } });
  const id = (await startUpload(app, { imageDataUrl: await photo() })).json().sessionId;
  await waitForRender(app, id);
  assert.equal(analysisCalls.length, 1, 'one call for colour and fit');
  assert.match(analysisCalls[0], /warm undertone, medium skin/);
  const snap = (await app.inject(`/api/v2/sessions/${id}`)).json();
  assert.deepEqual(snap.palette.map((c) => `${c.role}:${c.name}`), ['Core:Camel', 'Core:Olive', 'Supporting:Teal', 'Supporting:Navy', 'Accent:Rust']);
  assert.match(snap.palette[0].reason, /camel/i);
  assert.equal(snap.analysis.guides.waist.mapping, 'WAIST → HIPS');
  assert.equal(snap.analysis.guides.legs.piece, 'High-rise trousers');
  assert.deepEqual(snap.analysis.levers.map((l) => `${l.category}:${l.color?.name}`), ['Bottoms:Camel', 'Footwear:Navy', 'Accessories:Rust']);
  // The outfits are designed in the AI's palette.
  assert.match(openai.callsOf('text').find((c) => c.text.includes('distinct outfits')).text, /Rust #A8471E/);
  await app.close();
});

test('colour and fit analysis failing: the rule palette, and no analysis', async () => {
  const openai = mirrorOpenAI();
  const { app } = await mirrorApp({ openai, sidecar: fakeSidecar({ bundle: () => bundleFor() }), env: { COLOUR_ANALYSIS: 'true' } });
  const id = (await startUpload(app, { imageDataUrl: await photo() })).json().sessionId;
  await waitForRender(app, id);
  const snap = (await app.inject(`/api/v2/sessions/${id}`)).json();
  assert.equal(snap.analysis, null, 'the fake answered with outfits, not an analysis');
  assert.equal(snap.palette[0].name, 'Terracotta', 'rules: warm, medium');
  await app.close();
});

// A small reference: warm level 5 only (others missing), and a female fit file.
function writeReference() {
  const dir = tempDir();
  mkdirSync(dir, { recursive: true });
  const c = (name, hex, role) => ({ name, hex, role, reason: `${name} suits your warm, medium skin.` });
  const warm5 = [c('Camel', '#C19A6B', 'Core'), c('Espresso', '#4B3621', 'Core'), c('Cream', '#F3E5C8', 'Core'), c('Olive', '#6B7036', 'Supporting'),
    c('Teal', '#1E7A73', 'Supporting'), c('Mustard', '#C9A227', 'Supporting'), c('Rust', '#A8471E', 'Accent'), c('Coral', '#F0806A', 'Accent'),
    c('Navy', '#1F2A44', 'Core'), c('Sage', '#9CAF88', 'Supporting')];
  writeFileSync(path.join(dir, 'colour-warm.json'), JSON.stringify({ undertone: 'warm', levels: { 5: warm5 } }));
  writeFileSync(path.join(dir, 'colour-cool.json'), '```json\n{ not json');
  writeFileSync(path.join(dir, 'fit-female.json'), JSON.stringify({ gender: 'female', parts: { waist: { defined: { title: 'Mark it', piece: 'Wrap dress', tip: 'Your {waist} cm waist in {core}.' } } }, levers: { lengthen: [{ category: 'Bottoms', title: 'High-rise trousers', tip: 'Raise the line.', colour_role: 'Core' }] } }));
  return dir;
}

test('colour and fit reference: the palette comes from undertone x MST with no AI call; pictures only on request; try-ons capped', async () => {
  const openai = mirrorOpenAI({ design: MIX_DESIGN });
  const { app } = await mirrorApp({ openai, sidecar: fakeSidecar({ bundle: () => bundleFor() }), env: { REFERENCE_DIR: writeReference(), RENDER_ON_CAPTURE: 'false', TRYON_MAX_PER_VISIT: '2' } });
  const id = (await startUpload(app, { imageDataUrl: await photo(), gender: 'female' })).json().sessionId;
  await waitFor(async () => (await app.inject(`/api/v2/sessions/${id}`)).json().rounds[0]?.options.length === 3);
  const snap = (await app.inject(`/api/v2/sessions/${id}`)).json();
  // Warm undertone, depth medium -> MST 5: the two best Core, two Supporting, one Accent first.
  assert.deepEqual(snap.palette.slice(0, 5).map((c) => `${c.role}:${c.name}`), ['Core:Camel', 'Core:Espresso', 'Supporting:Olive', 'Supporting:Teal', 'Accent:Rust']);
  assert.equal(snap.palette.length, 10, 'all ten go to the outfit design');
  assert.match(snap.palette[0].reason, /warm, medium/);
  assert.equal(snap.analysis.source, 'reference');
  assert.equal(snap.analysis.fitReference.parts.waist.defined.piece, 'Wrap dress');
  assert.equal(openai.callsOf('text').length, 1, 'one call: the outfit design');
  assert.match(openai.callsOf('text')[0].text, /Espresso #4B3621/);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(openai.callsOf('image').length, 0, 'no picture until the visitor asks');

  const mix = (picks) => app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/mix`, payload: { round: 1, picks } });
  assert.equal((await mix({ top: 1 })).statusCode, 202);
  assert.equal((await mix({ top: 2 })).statusCode, 202);
  const third = await mix({ top: 3 });
  assert.equal(third.statusCode, 429);
  assert.match(third.json().error, /2 try-ons/);
  assert.equal((await mix({ top: 1 })).statusCode, 202, 'a look already made is shown again');
  await app.close();
});

test('keep: only a requested look is saved, behind an unguessable link with a QR code', async () => {
  const { app } = await mirrorApp({ openai: mirrorOpenAI(), sidecar: fakeSidecar({ bundle: () => bundleFor() }) });
  const id = (await startUpload(app, { imageDataUrl: await photo() })).json().sessionId;
  await waitForRender(app, id);
  const kept = await app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/keep`, payload: { round: 1, option: 1 } });
  assert.equal(kept.statusCode, 200, kept.body);
  const { url, qrDataUrl } = kept.json();
  assert.match(url, /\/looks\/[0-9a-f]{32}$/);
  assert.match(qrDataUrl, /^data:image\/png;base64,/);
  const page = await app.inject(new URL(url).pathname);
  assert.match(page.body, /<img src="\/looks\/[0-9a-f]{32}\.png"/);
  const png = await app.inject(`${new URL(url).pathname}.png`);
  assert.equal(png.headers['content-type'], 'image/png');
  assert.equal((await app.inject('/looks/00000000000000000000000000000000')).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/keep`, payload: { round: 1, option: 3 } })).statusCode, 409);
  await app.close();
});

test('camera flow over live events: arm → capture event → options → partial previews → done → visitor leaves', async (t) => {
  const sidecar = fakeSidecar({ bundle: () => bundleFor({ heightCm: 172 }) });
  const openai = mirrorOpenAI({ stream: true, streamText: true });
  const { app } = await mirrorApp({ openai, sidecar, env: { PARTIAL_IMAGES: '2', LEAVE_GRACE_MS: '50' } });
  const controller = new AbortController();
  t.after(async () => {
    controller.abort();
    await app.close();
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  await waitFor(() => sidecar.connected());

  const seen = [];
  const response = await fetch(`${base}/api/v2/events`, { signal: controller.signal });
  (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        for (const block of buffer.split('\n\n').slice(0, -1)) {
          const data = block.split('\n').find((line) => line.startsWith('data:'));
          if (data) {
            seen.push(JSON.parse(data.slice(5)));
          }
        }
        buffer = buffer.slice(buffer.lastIndexOf('\n\n') + 2);
      }
    } catch {
      // aborted at the end of the test
    }
  })();
  await waitFor(() => seen.some((e) => e.type === 'hello'));

  const created = await fetch(`${base}/api/v2/sessions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ style: 'office', consent: true }) });
  const { sessionId, status } = await created.json();
  assert.equal(status, 'waiting_for_capture');
  assert.equal(sidecar.callsTo('/arm')[0].body.sessionId, sessionId);

  sidecar.emit({ type: 'state', state: 'too_close', message: 'Step back so I can see you from head to toe', ready: false });
  await waitFor(() => seen.some((e) => e.type === 'perception' && e.state === 'too_close'));

  sidecar.emit({ type: 'capture', sessionId, captureId: 'cap123' });
  const profile = await waitFor(() => seen.find((e) => e.type === 'session.profile'));
  assert.equal(profile.profile.heightCm, 172);
  assert.equal(profile.profile.heightSource, 'calibrated-camera');
  await waitFor(() => seen.find((e) => e.type === 'session.options'));
  const partial = await waitFor(() => seen.find((e) => e.type === 'session.render.partial'));
  assert.equal(partial.imageDataUrl, null, 'a stream not scoped to the session carries no visitor images');
  await waitFor(() => seen.find((e) => e.type === 'session.render.done'));
  assert.equal(openai.callsOf('image')[0].stream, 'true');
  assert.equal(sidecar.callsTo('/captures/cap123').filter((c) => c.method === 'DELETE').length, 1, 'capture deleted from the sidecar once fetched');

  sidecar.emit({ type: 'presence', present: false });
  await waitFor(() => seen.find((e) => e.type === 'session.leaving'));
  const ended = await waitFor(() => seen.find((e) => e.type === 'session.ended'));
  assert.equal(ended.reason, 'visitor_left');
  assert.equal((await fetch(`${base}/api/v2/sessions/${sessionId}`)).status, 404);

  const order = seen.filter((e) => e.sessionId === sessionId).map((e) => e.type);
  assert.ok(order.indexOf('session.profile') < order.indexOf('session.option'));
  assert.ok(order.indexOf('session.render.started') < order.indexOf('session.options'), 'option 1 renders while the rest is still being written');
  assert.equal(order.filter((type) => type === 'session.option').length, 2);
  assert.ok(order.indexOf('session.option') < order.indexOf('session.render.done'));
});

test('events accept ?token= when API_TOKEN is set; metrics report step timings', async () => {
  const { app } = await mirrorApp({ openai: mirrorOpenAI(), sidecar: fakeSidecar({ bundle: () => bundleFor() }), env: { API_TOKEN: 'tok' } });
  assert.equal((await app.inject('/api/v2/metrics')).statusCode, 401);
  assert.equal((await app.inject('/api/v2/metrics?token=tok')).statusCode, 200);
  const auth = { authorization: 'Bearer tok' };
  const id = (await app.inject({ method: 'POST', url: '/api/v2/sessions', headers: auth, payload: { style: 'casual', consent: true, imageDataUrl: await photo() } })).json().sessionId;
  await waitFor(async () => (await app.inject({ url: `/api/v2/sessions/${id}`, headers: auth })).json().renders?.[0]?.status === 'done');
  const metrics = (await app.inject({ url: '/api/v2/metrics', headers: auth })).json();
  assert.ok(metrics.steps.design.count >= 1);
  assert.ok(metrics.steps.render_total.count >= 1);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/v2/sessions/${id}`, headers: auth })).statusCode, 200);
  await app.close();
});

// ---- Kyra-EtoE (Jetson measurement service) -------------------------------------------------------
import { depthFromMst, normalizeEtoe } from '../src/lib/etoe.js';

const ETOE_ANSWER = {
  height_cm: 172.4,
  height_source: 'calibrated_scale',
  height_reliable: true,
  skin_tone: { mst_category: 8, confidence: 0.58, ita_degrees: -57.1 },
  fit: { input_height_cm: 172.4, measurements: { chest_circumference: 96.23, waist_circumference: { value: 81.04, unit: 'cm' }, bad: 'n/a' } },
  warnings: []
};

function fakeEtoe({ answer = ETOE_ANSWER, down = false, status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const { pathname } = new URL(url);
    calls.push({ pathname, method: init.method || 'GET', body: init.body });
    if (down) {
      throw new TypeError('fetch failed');
    }
    if (pathname === '/health') {
      return new Response(JSON.stringify({ status: 'ok', fit_worker: 'ready' }), { status: 200 });
    }
    return new Response(JSON.stringify(status === 200 ? answer : { detail: 'No person detected.' }), { status });
  };
  return { fetchImpl, calls };
}

test('Kyra-EtoE: MST categories map to the palette depth words, and its answer is normalised', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(depthFromMst), ['fair', 'fair', 'light', 'light', 'medium', 'medium', 'tan', 'tan', 'deep', 'deep']);
  assert.equal(depthFromMst(0), null);
  assert.equal(depthFromMst('x'), null);
  const normal = normalizeEtoe(ETOE_ANSWER);
  assert.equal(normal.heightCm, 172.4);
  assert.equal(normal.heightReliable, true);
  assert.deepEqual(normal.mst, { category: 8, confidence: 0.58, itaDegrees: -57.1, depth: 'tan' });
  assert.deepEqual(normal.fit.measurements, { chest_circumference: 96.2, waist_circumference: 81 });
  assert.equal(normalizeEtoe(null), null);
  assert.equal(normalizeEtoe({ height_cm: null, skin_tone: null, fit: null }).fit, null);
});

test('Kyra-EtoE on: an upload is measured there too; its height, MST depth and body measurements reach the profile', async () => {
  const etoe = fakeEtoe();
  const sidecar = fakeSidecar({ bundle: () => bundleFor({ heightCm: 150 }) });
  const { app } = await mirrorApp({ openai: mirrorOpenAI(), sidecar, etoeFetch: etoe.fetchImpl, env: { ETOE_ENABLED: 'true' } });

  const created = await startUpload(app, { imageDataUrl: await photo() });
  assert.equal(created.statusCode, 201, created.body);
  const { session } = await waitForRender(app, created.json().sessionId);

  const analyze = etoe.calls.find((c) => c.pathname === '/analyze');
  assert.ok(analyze, 'the photo was sent to Kyra-EtoE');
  assert.equal(analyze.method, 'POST');
  assert.ok(analyze.body instanceof FormData && analyze.body.get('image') instanceof Blob, 'as a multipart upload in the "image" field');
  assert.equal(session.profile.heightCm, 172.4, 'A4-calibrated height wins over the sidecar reading');
  assert.equal(session.profile.heightSource, 'kyra-etoe');
  assert.equal(session.profile.skinDepth, 'tan', 'MST 8 sets the skin depth');
  assert.equal(session.profile.skinUndertone, 'warm', 'the undertone stays the sidecar\'s');
  assert.equal(session.profile.kyraEtoe.mst.category, 8);
  assert.deepEqual(session.profile.kyraEtoe.fit.measurements, { chest_circumference: 96.2, waist_circumference: 81 });

  const health = (await app.inject({ url: '/health' })).json();
  assert.equal(health.kyraEtoe.fit_worker, 'ready');
  await app.close();
});

test('Kyra-EtoE down or refusing: the visit carries on with the sidecar readings', async () => {
  for (const etoe of [fakeEtoe({ down: true }), fakeEtoe({ status: 422 })]) {
    const sidecar = fakeSidecar({ bundle: () => bundleFor({ heightCm: 150 }) });
    const { app } = await mirrorApp({ openai: mirrorOpenAI(), sidecar, etoeFetch: etoe.fetchImpl, env: { ETOE_ENABLED: 'true' } });
    const created = await startUpload(app, { imageDataUrl: await photo() });
    assert.equal(created.statusCode, 201, created.body);
    const { session, render } = await waitForRender(app, created.json().sessionId);
    assert.equal(render.status, 'done');
    assert.equal(session.profile.heightCm, 150);
    assert.equal(session.profile.heightSource, 'calibrated-camera');
    assert.equal(session.profile.skinDepth, 'medium');
    assert.equal(session.profile.kyraEtoe, null);
    await app.close();
  }
});

test('Kyra-EtoE calling its own height unreliable: the sidecar\'s height is used, its skin tone still counts', async () => {
  const answer = { ...ETOE_ANSWER, height_cm: 183.5, height_reliable: false, warnings: ['Person was not on the calibrated spot; height may be off.'] };
  const etoe = fakeEtoe({ answer });
  const sidecar = fakeSidecar({ bundle: () => bundleFor({ heightCm: 150 }) });
  const { app } = await mirrorApp({ openai: mirrorOpenAI(), sidecar, etoeFetch: etoe.fetchImpl, env: { ETOE_ENABLED: 'true' } });
  const created = await startUpload(app, { imageDataUrl: await photo() });
  const { session } = await waitForRender(app, created.json().sessionId);
  assert.equal(session.profile.heightCm, 150, 'not the unreliable 183.5');
  assert.equal(session.profile.heightSource, 'calibrated-camera');
  assert.equal(session.profile.skinDepth, 'tan', 'MST still sets the skin depth');
  assert.equal(session.profile.kyraEtoe.heightReliable, false);
  await app.close();
});

test('Kyra-EtoE off (the default): it is never called', async () => {
  const etoe = fakeEtoe();
  const { app } = await mirrorApp({ openai: mirrorOpenAI(), sidecar: fakeSidecar({ bundle: () => bundleFor() }), etoeFetch: etoe.fetchImpl });
  const created = await startUpload(app, { imageDataUrl: await photo() });
  await waitForRender(app, created.json().sessionId);
  assert.equal(etoe.calls.length, 0);
  assert.equal((await app.inject({ url: '/health' })).json().kyraEtoe, 'off');
  await app.close();
});

const WARDROBE_DIR = new URL('../wardrobe-dataset', import.meta.url).pathname;

test('wardrobe: outfits come from the dataset with pictures, no design call; try-on gets the pieces; new outfits are new', async () => {
  const openai = mirrorOpenAI();
  const { app } = await mirrorApp({ openai, sidecar: fakeSidecar({ bundle: () => bundleFor() }), env: { WARDROBE_OUTFITS: 'true', WARDROBE_DATASET_DIR: WARDROBE_DIR, RENDER_ON_CAPTURE: 'false' } });
  const id = (await startUpload(app, { imageDataUrl: await photo(), gender: 'female' })).json().sessionId;
  await waitFor(async () => (await app.inject(`/api/v2/sessions/${id}`)).json().rounds[0]?.options.length === 3);
  const snap = (await app.inject(`/api/v2/sessions/${id}`)).json();
  const options = snap.rounds[0].options;
  assert.equal(openai.callsOf('text').length, 0, 'no design call');
  // Women's first look is a one-piece (dress, jumpsuit, ethnic) with outerwear; the other two are separates.
  assert.deepEqual(options.map((o) => o.items.map((i) => i.category)), [
    ['onepiece', 'outerwear', 'shoes', 'accessory'],
    ['top', 'bottom', 'shoes', 'accessory'],
    ['top', 'bottom', 'shoes', 'accessory']
  ]);
  for (const option of options) {
    assert.ok(option.items.every((i) => /^F_[A-Z]+_\d{3}$/.test(i.wardrobeId) && i.image === `/wardrobe/${i.wardrobeId}.webp`), 'women\'s pieces with their image');
  }
  const ids = options.flatMap((o) => o.items.map((i) => i.wardrobeId));
  assert.equal(new Set(ids).size, ids.length, 'no piece twice');

  const picture = await app.inject(options[0].items[0].image);
  assert.equal(picture.statusCode, 200);
  assert.equal(picture.headers['content-type'], 'image/webp');
  assert.equal((await app.inject(`/wardrobe/thumbs/${options[0].items[0].wardrobeId}.webp`)).statusCode, 200);
  assert.equal((await app.inject('/wardrobe/..%2Fcatalogue.json')).statusCode, 404);
  assert.equal((await app.inject('/wardrobe/F_WARM_999.webp')).statusCode, 404);

  const photos = (await app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/product-photos`, payload: { round: 1, option: 1 } })).json();
  assert.deepEqual(photos.photos.map((p) => p.url), options[0].items.map((i) => i.image), 'the kiosk gets the pictures, nothing is made');

  assert.equal((await app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/render`, payload: { round: 1, option: 1 } })).statusCode, 202);
  await waitForRender(app, id, '1.1');
  const [tryOn] = openai.callsOf('image');
  assert.deepEqual(tryOn.images, ['visitor.jpg', ...options[0].items.map((i) => `${i.wardrobeId}.webp`)]);
  assert.match(tryOn.prompt, /image 2 is the onepiece, image 3 is the outerwear, image 4 is the shoes, image 5 is the accessory/);

  const next = await app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/redesign`, payload: {} });
  assert.ok(next.statusCode < 300, next.body);
  await waitFor(async () => (await app.inject(`/api/v2/sessions/${id}`)).json().rounds[1]?.options.length === 3);
  const again = (await app.inject(`/api/v2/sessions/${id}`)).json().rounds[1].options.flatMap((o) => o.items.map((i) => i.wardrobeId));
  assert.ok(again.every((i) => !ids.includes(i)), 'new outfits are new pieces');
  assert.equal(openai.callsOf('text').length, 0);
  await app.close();
});

test('wardrobe: without a gender (or without the dataset) the AI designs, as before', async () => {
  const openai = mirrorOpenAI({ design: MIX_DESIGN });
  const { app } = await mirrorApp({ openai, sidecar: fakeSidecar({ bundle: () => bundleFor() }), env: { WARDROBE_OUTFITS: 'true', WARDROBE_DATASET_DIR: WARDROBE_DIR } });
  const id = (await startUpload(app, { imageDataUrl: await photo() })).json().sessionId;
  await waitFor(async () => (await app.inject(`/api/v2/sessions/${id}`)).json().rounds[0]?.options.length === 3);
  assert.equal(openai.callsOf('text').length, 1);
  await app.close();
  const missing = mirrorOpenAI({ design: MIX_DESIGN });
  const other = await mirrorApp({ openai: missing, sidecar: fakeSidecar({ bundle: () => bundleFor() }), env: { WARDROBE_OUTFITS: 'true', WARDROBE_DATASET_DIR: tempDir() } });
  const id2 = (await startUpload(other.app, { imageDataUrl: await photo(), gender: 'male' })).json().sessionId;
  await waitFor(async () => (await other.app.inject(`/api/v2/sessions/${id2}`)).json().rounds[0]?.options.length === 3);
  assert.equal(missing.callsOf('text').length, 1);
  await other.app.close();
});

test('wardrobe: % Match counts only what is known about the visitor, and says why', () => {
  const item = {
    primary_color: '#174AB5',
    compatible_palettes: ['cool', 'neutral'],
    mst_scores: { 3: 1, 9: 0.5 },
    fit_recommended_for: { build: ['slim'], height: ['tall'], goals: ['longer'] }
  };
  const cobalt = [{ name: 'Cobalt', hex: '#1F4E9E' }];
  // Everything known and everything fits: 100.
  assert.equal(matchPercent(item, { palette: 'cool', mst: 3, build: 'slim', height: 'tall', goal: 'longer' }, [{ name: 'Cobalt', hex: '#174AB5' }]), 100);
  // Nothing known but the undertone: only the undertone counts (made for it = all of it).
  assert.equal(matchPercent(item, { palette: 'cool' }), 100);
  assert.equal(matchPercent(item, { palette: 'neutral' }), 60, 'works with it, not made for it: 15 of 25');
  assert.equal(matchPercent(item, { palette: 'warm' }), 0);
  // A half-matching skin shade and a build it isn't for pull it down.
  const mixed = matchPercent(item, { palette: 'cool', mst: 9, build: 'broad' });
  assert.ok(mixed > 0 && mixed < 100, `mixed signals land in between (${mixed})`);
  assert.equal(matchPercent(item, {}), null, 'nothing known: no number');
  assert.match(matchWhy(item, { palette: 'cool', mst: 3 }, cobalt), /^Close to your cobalt\. Made for cool undertones$/);
  assert.equal(matchWhy(item, { palette: 'warm' }), '', 'no reasons: no quote');
});

test('wardrobe: alternatives for one piece, best match first, with the outfit\'s other pieces to pair with', async () => {
  const { app } = await mirrorApp({ openai: mirrorOpenAI(), sidecar: fakeSidecar({ bundle: () => bundleFor() }), env: { WARDROBE_OUTFITS: 'true', WARDROBE_DATASET_DIR: WARDROBE_DIR, RENDER_ON_CAPTURE: 'false', KYRA_CONTEXT_URL: 'https://context.example/claim?from=mirror' } });
  const id = (await startUpload(app, { imageDataUrl: await photo(), gender: 'female' })).json().sessionId;
  await waitFor(async () => (await app.inject(`/api/v2/sessions/${id}`)).json().rounds[0]?.options.length === 3);

  // The account screen's KYRA Context QR for this visit carries its claim code (the session token).
  const token = (await app.inject(`/api/v2/sessions/${id}`)).json().sessionToken;
  assert.match(token, /^[A-Za-z0-9]{15}$/);
  const context = (await app.inject(`/api/v2/kyra-context?session=${id}`)).json();
  assert.equal(context.url, `https://context.example/claim?from=mirror&visit=${token}`);
  assert.equal(context.visit, token);
  assert.match(context.qrDataUrl, /^data:image\/png;base64,/);
  // Outfit 1 is a one-piece look for women; outfit 2 has separates, so a top to swap.
  const outfit = (await app.inject(`/api/v2/sessions/${id}`)).json().rounds[0].options[1];
  const ask = (query) => app.inject(`/api/v2/sessions/${id}/alternatives?${query}`);

  const answer = await ask('round=1&option=2&piece=top&limit=5');
  assert.equal(answer.statusCode, 200);
  const { available, piece, current, alternatives } = answer.json();
  assert.equal(available, true);
  assert.equal(piece, 'top');
  assert.equal(current.wardrobeId, outfit.items.find((i) => i.category === 'top').wardrobeId, 'current: the top on screen');
  assert.equal(alternatives.length, 5);
  const inOutfit = new Set(outfit.items.map((i) => i.wardrobeId));
  for (const alt of alternatives) {
    assert.equal(alt.category, 'top');
    assert.match(alt.wardrobeId, /^F_[A-Z]+_\d{3}$/, 'women\'s garments only');
    assert.ok(!inOutfit.has(alt.wardrobeId), 'not a piece already in the outfit');
    assert.ok(Number.isInteger(alt.match) && alt.match >= 0 && alt.match <= 100, `match 0-100 (${alt.match})`);
    assert.equal(alt.image, `/wardrobe/${alt.wardrobeId}.webp`);
    assert.deepEqual(alt.pairs.map((p) => p.category), ['bottom', 'shoes', 'accessory'], 'pairs with the other pieces');
    assert.equal(alt.brand, undefined, 'no made-up brand');
    assert.equal(alt.price, undefined, 'no made-up price');
  }
  const matches = alternatives.map((a) => a.match);
  assert.deepEqual(matches, [...matches].sort((a, b) => b - a), 'best match first');
  assert.equal((await app.inject(alternatives[0].image)).statusCode, 200, 'its picture is served');

  const dresses = (await ask('round=1&option=1&piece=onepiece&limit=3')).json();
  assert.equal(dresses.alternatives.length, 3);
  for (const alt of dresses.alternatives) {
    assert.equal(alt.category, 'onepiece');
    assert.deepEqual(alt.pairs.map((p) => p.category), ['outerwear', 'shoes', 'accessory'], 'a dress pairs with the look\'s other pieces');
  }

  assert.equal((await ask('round=1&option=1&piece=hat')).statusCode, 400);
  assert.equal((await ask('round=9&option=1&piece=top')).statusCode, 404);
  assert.equal((await app.inject('/api/v2/sessions/nope/alternatives?round=1&option=1&piece=top')).statusCode, 404);

  // Trying an alternative on: outfit 2 with the swiped-to top (mix with { wardrobeId }).
  const mix = (picks) => app.inject({ method: 'POST', url: `/api/v2/sessions/${id}/mix`, payload: { round: 1, picks, skipTryOn: true } });
  const rest = Object.fromEntries(outfit.items.filter((i) => i.category !== 'top').map((i) => [i.category, 2]));
  const swapped = await mix({ ...rest, top: { wardrobeId: alternatives[0].wardrobeId } });
  assert.equal(swapped.statusCode, 202, swapped.body);
  const look = swapped.json();
  assert.equal(look.tryOn, false);
  assert.notDeepEqual([look.round, look.option], [1, 2], 'a new look, not outfit 2 itself');
  const made = (await app.inject(`/api/v2/sessions/${id}`)).json().rounds.find((r) => r.round === look.round) || (await app.inject(`/api/v2/sessions/${id}`)).json().rounds[look.round - 1];
  const items = made.options[0].items;
  assert.equal(items.find((i) => i.category === 'top').wardrobeId, alternatives[0].wardrobeId, 'the alternative is the top');
  assert.equal(items.find((i) => i.category === 'bottom').wardrobeId, outfit.items.find((i) => i.category === 'bottom').wardrobeId, 'the rest is outfit 2');
  assert.equal(made.options[0].keepOwn, undefined, 'all four pieces: dressed in them, nothing of their own kept');
  assert.deepEqual((await mix({ ...rest, top: { wardrobeId: alternatives[0].wardrobeId } })).json(), look, 'the same swap again: the same look');
  assert.equal((await mix({ top: { wardrobeId: 'F_COOL_999' } })).statusCode, 400, 'an unknown garment');
  const shoe = (await ask('round=1&option=1&piece=shoes&limit=1')).json().alternatives[0].wardrobeId;
  assert.equal((await mix({ top: { wardrobeId: shoe } })).statusCode, 400, 'shoes are not a top');
  assert.equal((await mix({ top: { wardrobeId: '../etc' } })).statusCode, 400, 'only wardrobe ids');
  await app.close();

  // Without the wardrobe (the AI designs the outfits) there is nothing to offer.
  const ai = await mirrorApp({ openai: mirrorOpenAI({ design: MIX_DESIGN }), sidecar: fakeSidecar({ bundle: () => bundleFor() }), env: { WARDROBE_OUTFITS: 'true', WARDROBE_DATASET_DIR: tempDir() } });
  const aiId = (await startUpload(ai.app, { imageDataUrl: await photo(), gender: 'female' })).json().sessionId;
  await waitFor(async () => (await ai.app.inject(`/api/v2/sessions/${aiId}`)).json().rounds[0]?.options.length === 3);
  const none = (await ai.app.inject(`/api/v2/sessions/${aiId}/alternatives?round=1&option=1&piece=top`)).json();
  assert.deepEqual({ available: none.available, alternatives: none.alternatives }, { available: false, alternatives: [] });
  await ai.app.close();
});

test('wardrobe: olive skin is matched with the neutral pieces (the catalogue has no olive tag) and told olive', async () => {
  const who = wardrobeProfile({ olive: true, skinUndertone: 'warm' }, 'female');
  assert.equal(who.palette, 'neutral', 'catalogue key');
  assert.equal(who.undertone, 'olive', 'what the visitor is told');
  const wardrobe = await loadWardrobe(WARDROBE_DIR);
  const options = wardrobeOptions({ wardrobe, profile: { olive: true, skinUndertone: 'warm', skinDepth: 'medium' }, gender: 'female' });
  assert.equal(options.length, 3);
  assert.match(options[0].reasoning, /your olive undertone/);
  const pieces = options.flatMap((o) => o.items).map((i) => wardrobe.get(i.wardrobeId));
  assert.ok(pieces.every((item) => item.compatible_palettes.includes('neutral')), 'every piece suits a neutral palette: the filter is used, not dropped');
  assert.equal(matchWhy({ compatible_palettes: ['neutral'] }, who), 'Works with your olive undertone');
});

test('palette: a reading on the boundary blends in the neighbouring undertone\'s best colours', () => {
  const own = buildPalette({ skinUndertone: 'warm', skinDepth: 'medium' });
  const leaning = buildPalette({ skinUndertone: 'warm', skinDepth: 'medium', undertoneLean: 'neutral' });
  const neutral = buildPalette({ skinUndertone: 'neutral', skinDepth: 'medium' });
  assert.equal(leaning.basis.undertone, 'warm');
  assert.equal(leaning.basis.lean, 'neutral');
  assert.equal(own.basis.lean, undefined);
  assert.deepEqual(leaning.palette.slice(0, 4), own.palette.slice(0, 4), 'the measured undertone leads');
  const borrowed = neutral.palette.filter((c) => !own.palette.some((o) => o.name === c.name || o.hex === c.hex)).slice(0, 2);
  assert.deepEqual(leaning.palette.slice(4, 6), borrowed, 'then the neighbour\'s best two it doesn\'t already have');
  assert.equal(leaning.palette.length, own.palette.length + 2);
  assert.ok(leaning.allowed.some((c) => c.hex === borrowed[0].hex), 'the designer may use them');
  // Olive keeps its own palette; an unknown lean is ignored.
  assert.equal(buildPalette({ skinUndertone: 'warm', olive: true, undertoneLean: 'neutral' }).basis.lean, undefined);
  assert.equal(buildPalette({ skinUndertone: 'warm', undertoneLean: 'purple' }).basis.lean, undefined);
  assert.deepEqual(blendColours([{ name: 'A', hex: '#1' }], [{ name: 'A', hex: '#1' }, { name: 'B', hex: '#2' }]).map((c) => c.name), ['A', 'B'], 'no colour twice');

  const reference = loadReference(new URL('../reference', import.meta.url).pathname);
  const plain = referencePalette(reference, { skinUndertone: 'cool', skinDepth: 'light' });
  const blended = referencePalette(reference, { skinUndertone: 'cool', skinDepth: 'light', undertoneLean: 'neutral' });
  const theirs = referencePalette(reference, { skinUndertone: 'neutral', skinDepth: 'light' });
  assert.equal(blended.lean, 'neutral');
  assert.deepEqual(blended.colours.slice(0, 4), plain.colours.slice(0, 4));
  assert.ok(theirs.colours.slice(0, 3).some((c) => blended.colours.slice(4, 6).some((b) => b.hex === c.hex)), 'the neighbour\'s best colours come next');
});
