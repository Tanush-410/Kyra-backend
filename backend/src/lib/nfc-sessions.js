// KYRA TAGS (1 of 2, with routes/nfc.js; the whole system is described in nfc/README.md).
//
// When a visit is complete ("I'm done"), the mirror is "armed" for a few minutes: the next blank NFC tag
// held to the reader gets the visit's URL, https://kyra.style/c/<session id>. The whole URL is exactly
// NFC_URL_LENGTH characters (130 by default), so the session id fills what's left after the fixed part:
// 130 - "https://kyra.style/c/".length = 109 characters of A-Z, a-z and 0-9.
//
// Session ids are cryptographically random and never repeated: every id ever issued is appended to
// RUNTIME_DIR/nfc/issued-ids.txt (never swept), and a new id is checked against that list before use.
// Each id has one small JSON file (there is no database), RUNTIME_DIR/nfc/c/<id>.json:
// { id, sessionId, createdAt, tagUid, writtenAt }. For now the URL is a pointer only: nothing about the visitor
// is shown behind it, and /c/<id> shows a placeholder page. The visit itself is saved in Supabase under its
// session id, with this id in its nfc_id column (lib/visit-archive.js).
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
// 22 characters of 62 are about 131 bits: below that an id could be guessed, so the URL would be too short.
export const MIN_ID_LENGTH = 22;

/** The session id's length for a URL of urlLength characters on base (e.g. https://kyra.style). */
export function idLengthFor(base, urlLength) {
  const length = urlLength - `${base}/c/`.length;
  if (!Number.isInteger(length) || length < MIN_ID_LENGTH) {
    throw new Error(`NFC_URL_LENGTH=${urlLength} leaves ${length} characters for the session id after ${base}/c/ (needs ${MIN_ID_LENGTH} or more)`);
  }
  return length;
}

/** A random id of A-Z, a-z, 0-9 (rejection sampling: every character equally likely). */
export function newSessionId(length) {
  const limit = 256 - (256 % ID_ALPHABET.length); // bytes at or above this would favour the first letters
  let id = '';
  while (id.length < length) {
    for (const byte of randomBytes(length + 16)) {
      if (byte < limit && id.length < length) {
        id += ID_ALPHABET[byte % ID_ALPHABET.length];
      }
    }
  }
  return id;
}

export const isSessionId = (id, length) => typeof id === 'string' && id.length === length && /^[A-Za-z0-9]+$/.test(id);

export function createTagSessions({ dir, idLength, armMs, now = () => Date.now(), makeId = newSessionId }) {
  const pagesDir = path.join(dir, 'c');
  const registry = path.join(dir, 'issued-ids.txt');
  mkdirSync(pagesDir, { recursive: true });
  const issued = new Set(existsSync(registry) ? readFileSync(registry, 'utf8').split('\n').filter(Boolean) : []);
  let armed = null; // { sessionId, at, until, id? }

  const fileFor = (id) => path.join(pagesDir, `${id}.json`);
  const read = (id) => {
    if (!isSessionId(id, idLength) || !existsSync(fileFor(id))) {
      return null;
    }
    try {
      return JSON.parse(readFileSync(fileFor(id), 'utf8'));
    } catch {
      return null;
    }
  };
  const write = (record) => writeFileSync(fileFor(record.id), JSON.stringify(record));

  // A new id, never issued before (on this mirror, ever). Written to the registry before it's used.
  const mint = () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const id = makeId(idLength);
      if (isSessionId(id, idLength) && !issued.has(id)) {
        appendFileSync(registry, `${id}\n`);
        issued.add(id);
        return id;
      }
    }
    throw new Error('Could not make a new session id');
  };

  // The armed visit, unless its time is up or a newer visit has started (that visitor's tag isn't theirs).
  const current = (lastStartedAt = 0) => {
    if (!armed || now() > armed.until || lastStartedAt > armed.at) {
      armed = null;
    }
    return armed;
  };

  return {
    idLength,
    issuedCount: () => issued.size,

    /** "I'm done": the next blank tag (within armMs) is for this visit. A later call replaces it. */
    arm({ sessionId }) {
      const keep = armed && armed.sessionId === sessionId ? armed.id : undefined; // the same visit keeps its id
      armed = { sessionId, at: now(), until: now() + armMs, ...(keep ? { id: keep } : {}) };
      return { armed: true, until: new Date(armed.until).toISOString() };
    },

    armed: (lastStartedAt) => Boolean(current(lastStartedAt)),

    /** A blank tag is on the reader: the armed visit's { id, sessionId } (made once per visit), or null. */
    claim(lastStartedAt) {
      const visit = current(lastStartedAt);
      if (!visit) {
        return null;
      }
      if (!visit.id) {
        const id = mint();
        write({ id, sessionId: visit.sessionId, createdAt: new Date(now()).toISOString(), tagUid: null, writtenAt: null });
        visit.id = id;
      }
      return { id: visit.id, sessionId: visit.sessionId };
    },

    /** The reader wrote the tag and read the same URL back from it: done, the reader is free again.
     *  Returns the updated record (with the visit's sessionId), or null for an unknown id. */
    written(id, tagUid) {
      const record = read(id);
      if (!record) {
        return null;
      }
      const updated = { ...record, tagUid: tagUid || null, writtenAt: new Date(now()).toISOString() };
      write(updated);
      if (armed?.id === id) {
        armed = null;
      }
      return updated; // with the visit's sessionId (its Supabase row)
    },

    /** { status: 'ok' | 'unknown', record } for an id from a URL or a tag. */
    resolve(id) {
      const record = read(id);
      return record ? { status: 'ok', record } : { status: 'unknown', record: null };
    }
  };
}
