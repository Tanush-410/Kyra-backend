import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateUniqueSessionToken, SESSION_TOKEN_ALPHABET, SESSION_TOKEN_LENGTH, SESSION_TOKEN_PATTERN } from '../src/lib/session-token.js';
import { createSessionStore } from '../src/lib/sessions.js';
import { mockOpenAI } from './helpers.js';
import { bundleFor, fakeSidecar, generatedImage, mirrorApp } from './mirror-helpers.js';

test('generateUniqueSessionToken produces 15-char alphanumeric tokens and retries collisions', () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    const token = generateUniqueSessionToken((t) => seen.has(t));
    assert.equal(token.length, SESSION_TOKEN_LENGTH);
    assert.match(token, SESSION_TOKEN_PATTERN);
    assert.equal(seen.has(token), false);
    for (const ch of token) {
      assert.equal(SESSION_TOKEN_ALPHABET.includes(ch), true);
    }
    seen.add(token);
  }

  let checks = 0;
  const retryToken = generateUniqueSessionToken(() => {
    checks += 1;
    return checks <= 2;
  });
  assert.equal(checks, 3);
  assert.match(retryToken, SESSION_TOKEN_PATTERN);

  assert.throws(() => generateUniqueSessionToken(() => true, 4), /Could not generate a unique session token/);
});

test('createSessionStore assigns unique 15-char tokens and persists them across gets without regeneration', () => {
  const store = createSessionStore({ ttlMs: 60_000 });
  const s1 = store.create({ style: 'casual' });
  const s2 = store.create({ style: 'formal' });

  assert.match(s1.sessionToken, SESSION_TOKEN_PATTERN);
  assert.match(s2.sessionToken, SESSION_TOKEN_PATTERN);
  assert.notEqual(s1.sessionToken, s2.sessionToken);

  const fetched1 = store.get(s1.sessionId);
  const fetchedAgain = store.get(s1.sessionId);
  assert.equal(fetched1.sessionToken, s1.sessionToken);
  assert.equal(fetchedAgain.sessionToken, s1.sessionToken);

  assert.equal(store.getByToken(s1.sessionToken)?.sessionId, s1.sessionId);
  assert.equal(store.getByToken(s2.sessionToken)?.sessionId, s2.sessionId);

  store.delete(s1.sessionId);
  assert.equal(store.getByToken(s1.sessionToken), null);
});

test('v2 mirror sessions generate unique 15-char tokens and keep the same token on retrieval', async (t) => {
  const bundle = await bundleFor();
  const openai = mockOpenAI();
  const sidecar = fakeSidecar({ bundle: () => bundle });
  const { app } = await mirrorApp({ openai, sidecar });
  t.after(() => app.close());

  const create1 = await app.inject({
    method: 'POST',
    url: '/api/v2/sessions',
    payload: { style: 'casual', consent: true }
  });
  assert.equal(create1.statusCode, 201);
  const session1 = create1.json();
  assert.match(session1.sessionToken, SESSION_TOKEN_PATTERN);

  const get1 = await app.inject({ method: 'GET', url: `/api/v2/sessions/${session1.sessionId}` });
  assert.equal(get1.statusCode, 200);
  assert.equal(get1.json().sessionToken, session1.sessionToken);

  const create2 = await app.inject({
    method: 'POST',
    url: '/api/v2/sessions',
    payload: { style: 'formal', consent: true }
  });
  assert.equal(create2.statusCode, 201);
  const session2 = create2.json();
  assert.match(session2.sessionToken, SESSION_TOKEN_PATTERN);
  assert.notEqual(session2.sessionToken, session1.sessionToken);
});
