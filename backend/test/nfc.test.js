// Kyra tags (nfc/README.md): session ids, the 130-character URL, arming on "I'm done", the reader's API,
// the page, and opening it on the idle mirror.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createTagSessions, idLengthFor, isSessionId, newSessionId } from '../src/lib/nfc-sessions.js';
import { tempDir } from './helpers.js';
import { bundleFor, fakeSidecar, generatedImage, listenWithEvents, mirrorApp, waitFor } from './mirror-helpers.js';

const BASE = 'https://kyra.style';
const DEVICE = 'reader-token-for-tests';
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

test('session ids: 109 characters for a 130-character kyra.style URL, A-Z a-z 0-9, all different', () => {
  const length = idLengthFor(BASE, 130);
  assert.equal(length, 109);
  assert.equal(`${BASE}/c/`.length + length, 130);
  const ids = new Set();
  for (let i = 0; i < 2000; i += 1) {
    const id = newSessionId(length);
    assert.ok(isSessionId(id, length), id);
    ids.add(id);
  }
  assert.equal(ids.size, 2000);
  const all = [...ids].join('');
  for (const kind of [/[A-Z]/, /[a-z]/, /[0-9]/]) assert.match(all, kind);
  assert.throws(() => idLengthFor(BASE, 40), /needs 22 or more/);
});

test('ids are never repeated: a clash with any id ever issued (even before a restart) is skipped', () => {
  const dir = tempDir();
  const made = ['A'.repeat(30), 'B'.repeat(30), 'A'.repeat(30), 'C'.repeat(30)];
  let clock = 1000;
  const first = createTagSessions({ dir, idLength: 30, armMs: 60_000, now: () => clock, makeId: () => made.shift() });
  first.arm({ sessionId: 's1', resultsToken: 'r1', expiresAt: new Date(clock + 3_600_000).toISOString() });
  assert.equal(first.claim().id, 'A'.repeat(30));
  // A restart: the registry on disk still knows A…, so the next visit gets B…, never A… again.
  const again = createTagSessions({ dir, idLength: 30, armMs: 60_000, now: () => clock, makeId: () => made.shift() });
  again.arm({ sessionId: 's2', resultsToken: 'r2', expiresAt: new Date(clock + 3_600_000).toISOString() });
  assert.equal(again.claim().id, 'B'.repeat(30));
  again.arm({ sessionId: 's3', resultsToken: 'r3', expiresAt: new Date(clock + 3_600_000).toISOString() });
  assert.equal(again.claim().id, 'C'.repeat(30), 'A… came up again and was skipped');
  assert.deepEqual(readFileSync(path.join(dir, 'issued-ids.txt'), 'utf8').trim().split('\n'), ['A', 'B', 'C'].map((c) => c.repeat(30)));
});

test('arming: one id per visit, gone after its time, after a newer visit starts, or once written', () => {
  let clock = 10_000;
  const tags = createTagSessions({ dir: tempDir(), idLength: 109, armMs: 60_000, now: () => clock });
  const expiresAt = new Date(clock + 3_600_000).toISOString();
  assert.equal(tags.claim(), null, 'nothing armed: a blank tag is left alone');
  tags.arm({ sessionId: 's1', resultsToken: 'r1', expiresAt });
  const { id } = tags.claim(clock - 1);
  assert.equal(tags.claim(clock - 1).id, id, 'a retry (the tag was lifted too soon) gets the same id');
  tags.arm({ sessionId: 's1', resultsToken: 'r1', expiresAt });
  assert.equal(tags.claim().id, id, 'I\'m done twice: still the same id');
  assert.equal(tags.claim(clock + 1), null, 'a newer visit started: not this visitor\'s tag');

  tags.arm({ sessionId: 's2', resultsToken: 'r2', expiresAt });
  const second = tags.claim().id;
  assert.notEqual(second, id);
  assert.ok(tags.written(second, '04A1B2C3'));
  assert.equal(tags.claim(), null, 'written: the next blank tag isn\'t this visit\'s');

  tags.arm({ sessionId: 's3', resultsToken: 'r3', expiresAt });
  clock += 61_000;
  assert.equal(tags.claim(), null, 'NFC_ARM_SECONDS passed');
  assert.equal(tags.resolve(second).status, 'ok');
  assert.equal(tags.resolve('x'.repeat(109)).status, 'unknown');
});

async function visit(env, t) {
  const sidecar = fakeSidecar({ bundle: () => bundleFor() });
  const { app } = await mirrorApp({ openai, sidecar, env: { KEEP_HOURS: '24', NFC_TAGS: 'true', NFC_DEVICE_TOKEN: DEVICE, ...env } });
  const { base, seen } = await listenWithEvents(app, t);
  await waitFor(() => sidecar.connected());
  const { sessionId } = await (await fetch(`${base}/api/v2/sessions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ style: 'office', consent: true }) })).json();
  sidecar.emit({ type: 'capture', sessionId, captureId: 'cap123' });
  await waitFor(() => seen.find((e) => e.type === 'session.profile'));
  const device = (route, body) =>
    fetch(`${base}/api/v2/nfc/device/${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${DEVICE}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  return { base, seen, sessionId, device };
}

test('a visit: I\'m done arms the reader, a blank tag gets the 130-character URL, a re-tap opens the page on the idle mirror', async (t) => {
  const { base, seen, sessionId, device } = await visit({}, t);
  assert.equal((await device('claim', {})).status, 204, 'before "I\'m done" there is nothing to write');

  const armed = await (await fetch(`${base}/api/v2/sessions/${sessionId}/nfc/arm`, { method: 'POST' })).json();
  assert.equal(armed.armed, true);
  assert.equal(armed.readerOnline, true, 'the reader called just before');
  const waiting = await waitFor(() => seen.find((e) => e.type === 'nfc.log' && /Place the NFC tag on the reader/.test(e.message)));
  assert.equal(waiting.level, 'info');
  const status = await (await fetch(`${base}/api/v2/nfc/status`)).json();
  assert.deepEqual([status.armed, status.urlLength, status.idLength], [true, 130, 109]);

  const claimed = await (await device('claim', { tagUid: '04A1B2C3D4E5F6' })).json();
  assert.equal(claimed.url.length, 130);
  assert.equal(claimed.url, `https://kyra.style/c/${claimed.id}`);
  assert.match(claimed.id, /^[A-Za-z0-9]{109}$/);
  // A failed try first: the Bye screen's log says so (nothing is written), the visit stays armed.
  await device('report', { event: 'failed', code: 'reader', tagUid: '04A1B2C3D4E5F6' });
  const failed = await waitFor(() => seen.find((e) => e.type === 'nfc.log' && e.stage === 'failed'));
  assert.equal(failed.level, 'error');
  assert.match(failed.message, /^Error: tag 04A1… not written: .*Nothing was left on the tag/);
  assert.equal((await device('claim', { tagUid: '04A1B2C3D4E5F6' })).status, 200, 'still armed: try again');
  assert.equal((await device('written', { id: claimed.id, tagUid: '04A1B2C3D4E5F6' })).status, 200);
  const ok = await waitFor(() => seen.find((e) => e.type === 'nfc.log' && e.stage === 'written'));
  assert.equal(ok.level, 'ok');
  assert.equal(ok.url, claimed.url);
  assert.equal((await device('claim', {})).status, 204, 'one tag per visit');

  // The page, as a phone opening https://kyra.style/c/<id> through the forwarded address gets it.
  const page = await fetch(`${base}/c/${claimed.id}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Your Kyra tag works/, 'a placeholder for now');
  assert.doesNotMatch(html, /palette|undertone/i, 'nothing about the visitor behind the pointer');
  assert.doesNotMatch(html, /Back to the mirror/);
  const onMirror = await (await fetch(`${base}/c/${claimed.id}?kiosk=1`)).text();
  assert.match(onMirror, /Back to the mirror/);
  assert.match(onMirror, /http-equiv="refresh" content="60;url=\/Kyra-UI-V1\/"/);
  assert.equal((await fetch(`${base}/c/${'Z'.repeat(109)}`)).status, 404);
  assert.equal((await fetch(`${base}/c/short`)).status, 404);

  // Tapped again during the visit: busy (the visitor isn't interrupted). After it: the idle mirror opens it.
  assert.equal((await (await device('scan', { url: claimed.url })).json()).status, 'busy');
  await fetch(`${base}/api/v2/sessions/${sessionId}`, { method: 'DELETE' });
  assert.equal((await (await device('scan', { url: claimed.url })).json()).status, 'opened');
  const opened = await waitFor(() => seen.find((e) => e.type === 'nfc.open'));
  assert.equal(opened.path, `/c/${claimed.id}`);
  assert.equal((await (await device('scan', { url: 'https://kyra.style.evil.com/c/abc' })).json()).status, 'unknown');
  assert.equal((await (await device('scan', { url: `https://other.site/c/${claimed.id}` })).json()).status, 'unknown');
});

test('the reader\'s API needs the reader token, not the kiosk\'s; tags off: nothing armed', async (t) => {
  const { base, sessionId } = await visit({}, t);
  assert.equal((await fetch(`${base}/api/v2/nfc/device/claim`, { method: 'POST' })).status, 401);
  assert.equal((await fetch(`${base}/api/v2/nfc/device/ping`, { headers: { authorization: 'Bearer nope' } })).status, 401);
  assert.equal((await fetch(`${base}/c/${'a'.repeat(109)}`)).status, 404);
  assert.equal((await fetch(`${base}/api/v2/sessions/not-a-visit/nfc/arm`, { method: 'POST' })).status, 404);
  assert.ok(sessionId);

  const off = await visit({ NFC_TAGS: 'false' }, t);
  assert.deepEqual(await (await fetch(`${off.base}/api/v2/sessions/${off.sessionId}/nfc/arm`, { method: 'POST' })).json(), { armed: false, reason: 'nfc_disabled' });
  assert.equal((await fetch(`${off.base}/api/v2/nfc/device/ping`, { headers: { authorization: `Bearer ${DEVICE}` } })).status, 404);
});

test('end to end: the real reader service (simulated PN532) writes the tag, and a re-tap opens the page', async (t) => {
  const { spawnSync, spawn } = await import('node:child_process');
  const { writeFileSync } = await import('node:fs');
  if (spawnSync('python3', ['--version']).status !== 0) {
    t.skip('python3 not installed');
    return;
  }
  const { base, seen, sessionId } = await visit({}, t);
  await fetch(`${base}/api/v2/sessions/${sessionId}/nfc/arm`, { method: 'POST' });
  const control = path.join(tempDir(), 'kyra-tag');
  writeFileSync(control, 'none\n');
  const service = spawn('python3', [path.resolve('..', 'nfc', 'main.py')], {
    env: { ...process.env, NFC_READER: 'mock', NFC_MOCK_CONTROL: control, KYRA_BACKEND_URL: base, NFC_DEVICE_TOKEN: DEVICE },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let log = '';
  service.stderr.on('data', (chunk) => {
    log += chunk;
  });
  t.after(() => service.kill());
  const status = async () => (await fetch(`${base}/api/v2/nfc/status`)).json();
  await waitFor(async () => (await status()).readerOnline, { timeoutMs: 8000 });

  writeFileSync(control, 'blank\n'); // a blank tag on the reader
  await waitFor(() => /written and checked \(130-character URL\)/.test(log), { timeoutMs: 8000 });
  assert.equal((await status()).armed, false, 'written: the reader is free');
  writeFileSync(control, 'none\n'); // lifted
  await fetch(`${base}/api/v2/sessions/${sessionId}`, { method: 'DELETE' });
  await new Promise((resolve) => setTimeout(resolve, 600)); // the reader sees it lifted

  writeFileSync(control, 'last\n'); // the same tag, tapped again on the idle mirror
  const opened = await waitFor(() => seen.find((e) => e.type === 'nfc.open'), { timeoutMs: 8000 }).catch((error) => {
    throw new Error(`${error.message}; reader log:\n${log}`);
  });
  assert.match(opened.path, /^\/c\/[A-Za-z0-9]{109}$/);
  assert.equal((await fetch(`${base}${opened.path}?kiosk=1`)).status, 200);
});
