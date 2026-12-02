// Visits saved in Supabase (lib/visit-archive.js, supabase/README.md), against a fake Supabase.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createVisitArchive, visitRecord } from '../src/lib/visit-archive.js';
import { bundleFor, fakeSidecar, generatedImage, listenWithEvents, mirrorApp, waitFor } from './mirror-helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SUPABASE = { SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_test' };
const DESIGN = {
  options: [1, 2, 3].map((n) => ({
    title: `Look ${n}`,
    summary: `Look ${n}.`,
    reasoning: 'Suits a warm undertone.',
    items: [
      { category: 'top', name: 'Crew tee', colorName: 'Cream', hex: '#EFE3C6', fit: 'regular', material: 'cotton' },
      { category: 'bottom', name: 'Chinos', colorName: 'Navy', hex: '#1F2A44', fit: 'straight', material: 'cotton' }
    ]
  }))
};
const openai = {
  fetchImpl: async (url) =>
    String(url).endsWith('/images/edits')
      ? new Response(JSON.stringify({ data: [{ b64_json: await generatedImage() }] }), { status: 200 })
      : new Response(JSON.stringify({ output_text: JSON.stringify(DESIGN) }), { status: 200 })
};

/** A fake Supabase: records uploads and rows; fail(n) makes the next n requests answer 503. */
function fakeSupabase() {
  const uploads = [];
  const rows = new Map();
  const requests = [];
  let failures = 0;
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    requests.push({ method: init.method, path: u.pathname, headers: init.headers });
    if (failures > 0) {
      failures -= 1;
      return new Response('{"message":"unavailable"}', { status: 503 });
    }
    if (u.pathname.startsWith('/storage/v1/object/')) {
      const [bucket, file] = u.pathname.slice('/storage/v1/object/'.length).split('/');
      uploads.push({ bucket, file: decodeURIComponent(file), type: init.headers['content-type'], bytes: init.body.length });
      return new Response('{}', { status: 200 });
    }
    if (u.pathname === '/rest/v1/kyra_visits' && init.method === 'POST') {
      const row = JSON.parse(init.body);
      rows.set(row.id, { ...(rows.get(row.id) || {}), ...row }); // merge-duplicates
      return new Response(null, { status: 201 });
    }
    if (u.pathname === '/rest/v1/kyra_visits' && init.method === 'GET') {
      return new Response('[]', { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  return { fetchImpl, uploads, rows, requests, fail: (n) => (failures = n) };
}

async function startVisit(t, supabase, env = {}) {
  const sidecar = fakeSidecar({ bundle: () => bundleFor() });
  const { app } = await mirrorApp({ openai, sidecar, supabaseFetch: supabase.fetchImpl, env: { ...SUPABASE, RENDER_ON_CAPTURE: 'false', ...env } });
  const { base, seen } = await listenWithEvents(app, t);
  await waitFor(() => sidecar.connected());
  const post = (p, body = {}) => fetch(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { sessionId } = await (await post('/api/v2/sessions', { style: 'office', consent: true, gender: 'female' })).json();
  sidecar.emit({ type: 'capture', sessionId, captureId: 'cap123' });
  await waitFor(() => seen.find((e) => e.type === 'session.options' || e.type === 'session.profile'));
  return { app, base, seen, sessionId, post, end: () => fetch(`${base}/api/v2/sessions/${sessionId}`, { method: 'DELETE' }) };
}

test('a full visit: I\'m done, then one row and its two photos, all under the visit\'s id', async (t) => {
  const supabase = fakeSupabase();
  const { seen, sessionId, post, end, base } = await startVisit(t, supabase);
  await waitFor(() => seen.find((e) => e.type === 'session.options'));
  await post(`/api/v2/sessions/${sessionId}/render`, { round: 1, option: 1 });
  await waitFor(() => seen.find((e) => e.type === 'session.render.done'));
  await post(`/api/v2/sessions/${sessionId}/render`, { round: 1, option: 2 }); // a second try-on: not stored
  await waitFor(() => seen.filter((e) => e.type === 'session.render.done').length >= 2);
  await post(`/api/v2/sessions/${sessionId}/nfc/arm`); // "I'm done" (tags off here: it still marks it complete)
  await end();

  const row = await waitFor(() => supabase.rows.get(sessionId));
  assert.equal(row.completed, true);
  assert.equal(row.end_reason, 'ended_by_visitor');
  assert.equal(row.input_photo, `${sessionId}.jpg`);
  assert.match(row.tryon_photo, new RegExp(`^${sessionId}\\.(png|jpg|webp)$`));
  assert.equal(row.tried_on.option, 1, 'the first try-on, not the second');
  assert.equal(row.try_ons.length, 2);
  assert.equal(row.undertone, 'warm');
  assert.ok(row.palette.length >= 3);
  assert.ok(row.outfits[0].options.length === 3);
  assert.ok(row.data.profile);
  assert.deepEqual(
    supabase.uploads.map((u) => [u.bucket, u.file]),
    [['kyra-input', `${sessionId}.jpg`], ['kyra-tryon', row.tryon_photo]],
    'one photo per bucket, named with the row\'s id'
  );
  assert.ok(supabase.uploads.every((u) => u.bytes > 100));
  // The secret key goes in the apikey header only (new sb_secret_ keys aren't JWTs).
  const upload = supabase.requests.find((r) => r.path.startsWith('/storage/'));
  assert.equal(upload.headers.apikey, 'sb_secret_test');
  assert.equal(upload.headers.authorization, undefined);
  assert.ok(base);
});

test('someone who leaves right after the photo: the photo and a row with what there was', async (t) => {
  const supabase = fakeSupabase();
  const { sessionId, end } = await startVisit(t, supabase);
  await end(); // Exit / the bin
  const row = await waitFor(() => supabase.rows.get(sessionId));
  assert.equal(row.completed, false);
  assert.equal(row.input_photo, `${sessionId}.jpg`);
  assert.equal(row.tryon_photo, null);
  assert.deepEqual(supabase.uploads.map((u) => u.bucket), ['kyra-input']);
});

test('a visit with no photo yet is not saved; Supabase not set: nothing is sent', async (t) => {
  const supabase = fakeSupabase();
  const sidecar = fakeSidecar({ bundle: () => bundleFor() });
  const { app } = await mirrorApp({ openai, sidecar, supabaseFetch: supabase.fetchImpl, env: SUPABASE });
  const { base } = await listenWithEvents(app, t);
  await waitFor(() => sidecar.connected());
  const { sessionId } = await (await fetch(`${base}/api/v2/sessions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ style: 'office', consent: true }) })).json();
  await fetch(`${base}/api/v2/sessions/${sessionId}`, { method: 'DELETE' });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(supabase.rows.size, 0);
  assert.equal(supabase.uploads.length, 0);

  const off = createVisitArchive({ config: { supabase: {} }, fetchImpl: () => assert.fail('no request') });
  assert.equal(off.enabled, false);
  assert.equal(off.save({ capture: {} }), false);
});

test('the Kyra tag\'s id goes into the same row\'s nfc_id, before or after the visit is saved', async (t) => {
  const supabase = fakeSupabase();
  const DEVICE = 'reader-token';
  const { sessionId, post, end, base } = await startVisit(t, supabase, { NFC_TAGS: 'true', NFC_DEVICE_TOKEN: DEVICE });
  await post(`/api/v2/sessions/${sessionId}/nfc/arm`);
  const device = (route, body) => fetch(`${base}/api/v2/nfc/device/${route}`, { method: 'POST', headers: { authorization: `Bearer ${DEVICE}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await end(); // Bye ends the visit, then the tag is placed
  const { id } = await (await device('claim', { tagUid: '04A1B2C3D4E5F6' })).json();
  await device('written', { id, tagUid: '04A1B2C3D4E5F6' });
  const row = await waitFor(() => supabase.rows.get(sessionId)?.nfc_id && supabase.rows.get(sessionId));
  assert.equal(row.nfc_id, id);
  assert.equal(row.nfc_id.length, 109);
  assert.ok(row.nfc_written_at);
  assert.equal(row.completed, true);
  assert.equal(row.input_photo, `${sessionId}.jpg`, 'the same row as the visit and its photo');
});

test('Supabase unreachable for a while: saves wait in memory and are retried', async () => {
  const supabase = fakeSupabase();
  let clock = 0;
  const timers = [];
  const archive = createVisitArchive({
    config: { supabase: { url: 'https://abc.supabase.co', key: 'legacy.jwt.key', table: 'kyra_visits', inputBucket: 'kyra-input', tryOnBucket: 'kyra-tryon' } },
    fetchImpl: supabase.fetchImpl,
    now: () => clock,
    setTimer: (fn, ms) => timers.push({ fn, at: clock + ms })
  });
  const photo = `data:image/jpeg;base64,${Buffer.from('jpeg bytes').toString('base64')}`;
  supabase.fail(3);
  archive.save({ sessionId: '11111111-1111-4111-8111-111111111111', capture: { render: { imageDataUrl: photo } }, renders: new Map() }, { reason: 'visitor_left' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(archive.pending(), 1, 'waiting to retry');
  for (let i = 0; i < 5 && archive.pending(); i += 1) {
    const next = timers.shift();
    clock = next.at;
    next.fn();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(archive.pending(), 0);
  assert.equal(supabase.rows.get('11111111-1111-4111-8111-111111111111').end_reason, 'visitor_left');
  // A legacy service_role key (a JWT) also goes in the Authorization header.
  assert.equal(supabase.requests.at(-1).headers.authorization, 'Bearer legacy.jwt.key');
});

test('every column the backend writes exists in supabase/schema.sql', () => {
  const sql = readFileSync(path.join(here, '..', '..', 'supabase', 'schema.sql'), 'utf8');
  const body = sql.slice(sql.indexOf('create table'), sql.indexOf(');', sql.indexOf('create table')));
  const columns = new Set([...body.matchAll(/^\s+([a-z_]+)\s+(uuid|text|timestamptz|boolean|smallint|real|jsonb)/gm)].map((m) => m[1]));
  const { row } = visitRecord({ sessionId: 'x', capture: {}, renders: new Map() }, { reason: 'timeout' });
  for (const key of [...Object.keys(row), 'nfc_id', 'nfc_written_at']) {
    assert.ok(columns.has(key), `column ${key} missing from schema.sql`);
  }
});

test('on the Jetson (photo uploads): the photo kept is the original after 3-2-1, byte for byte', async (t) => {
  const sharp = (await import('sharp')).default;
  const supabase = fakeSupabase();
  const sidecar = fakeSidecar({ bundle: () => bundleFor() });
  const { app } = await mirrorApp({ openai, sidecar, supabaseFetch: supabase.fetchImpl, env: { ...SUPABASE, RENDER_ON_CAPTURE: 'false' } });
  const { base } = await listenWithEvents(app, t);
  await waitFor(() => sidecar.connected());
  const original = await sharp({ create: { width: 600, height: 900, channels: 3, background: { r: 120, g: 110, b: 100 } } })
    .composite([{ input: await sharp({ create: { width: 200, height: 600, channels: 3, background: { r: 30, g: 40, b: 60 } } }).png().toBuffer(), left: 200, top: 200 }])
    .jpeg()
    .toBuffer();
  const created = await (await fetch(`${base}/api/v2/sessions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ style: 'office', consent: true, imageDataUrl: `data:image/jpeg;base64,${original.toString('base64')}` }) })).json();
  assert.ok(created.sessionId, JSON.stringify(created));
  await fetch(`${base}/api/v2/sessions/${created.sessionId}`, { method: 'DELETE' });
  await waitFor(() => supabase.rows.get(created.sessionId));
  const [upload] = supabase.uploads;
  assert.deepEqual([upload.bucket, upload.file, upload.type], ['kyra-input', `${created.sessionId}.jpg`, 'image/jpeg']);
  assert.equal(upload.bytes, original.length, 'the uncropped original');
});
