// KYRA TAGS (2 of 2, with lib/nfc-sessions.js): the HTTP side. The whole system is in nfc/README.md.
//
// Kiosk (kiosk token, like every /api route):
//   POST /api/v2/sessions/:sessionId/nfc/arm   "I'm done": the visit is complete, the next blank tag is its
//                                              -> { armed, until, readerOnline }
//   GET  /api/v2/nfc/status                    { enabled, readerOnline, armed, urlLength, idLength }
// Tag reader (on this Jetson or a Raspberry Pi; the device token, never given to the kiosk):
//   GET  /api/v2/nfc/device/ping               "I'm here" every few seconds -> { armed }
//   POST /api/v2/nfc/device/claim              a blank tag is on the reader -> { id, url } or 204 (nothing to write)
//   POST /api/v2/nfc/device/written            { id, tagUid }: written and read back the same -> { ok }
//   POST /api/v2/nfc/device/report             { event, code?, message?, tagUid? }: what the reader saw, for the log
//   POST /api/v2/nfc/device/scan               { url }: a written tag was tapped again -> { status }
//                                              ('opened' on the idle kiosk, 'busy' during a visit, 'unknown')
// Public: GET /c/:id   a placeholder page for now (?kiosk=1 on the mirror: a Back button, back by itself).
//
// Every step is also an "nfc.log" event ({ level: 'info' | 'ok' | 'error', message }), printed in the kiosk
// browser's console ("[kyra-nfc] …", never on the mirror), and written to the backend log.
import { timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { MirrorError } from '../lib/mirror.js';
import { createTagSessions, idLengthFor, isSessionId } from '../lib/nfc-sessions.js';

const READER_ONLINE_MS = 30_000;
const KIOSK_PAGE_SECONDS = 60; // a page opened on the mirror goes back to the start after this

// The reader's failure codes (nfc/ntag.py, nfc/main.py) in plain words.
const REASONS = {
  not_ndef_formatted: 'the tag isn’t NDEF-formatted (use NTAG213/215/216)',
  read_only: 'the tag is locked (read-only)',
  tag_not_blank: 'the tag already holds something (it is never overwritten)',
  unsupported_tag: 'it isn’t an NTAG213/215/216 tag',
  insufficient_capacity: 'the tag is too small for the URL',
  tag_removed: 'the tag was lifted before it could be checked',
  verify_mismatch: 'the tag didn’t read back the same URL',
  reader: 'the reader lost the tag (lifted too soon, or held at an angle)',
  backend: 'the reader couldn’t reach the mirror’s backend'
};

const sameToken = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};
const bearer = (request) => {
  const header = String(request.headers.authorization || '');
  return header.startsWith('Bearer ') ? header.slice(7) : '';
};
const plainPage = (title, text) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · KYRA</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#3a3a3a;font:16px/1.5 -apple-system,system-ui,sans-serif}
main{max-width:420px;padding:28px 24px;border-radius:6px;background:linear-gradient(160deg,#f6f1ea,#efe7de);color:#3b3532;text-align:center}
h1{font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:26px;margin:0 0 8px}p{margin:0;color:#7d7268}</style></head>
<body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

// On the mirror (?kiosk=1): a Back button, and back to the start by itself (the page's policy allows no
// script, so a meta refresh does it).
function forKiosk(html, home) {
  const style = '<style>body{zoom:1.5}.kyra-back{position:fixed;left:50%;bottom:48px;transform:translateX(-50%);z-index:9;padding:16px 36px;border-radius:40px;background:#f6f1ea;color:#3b3532;font:20px/1 -apple-system,system-ui,sans-serif;text-decoration:none;box-shadow:0 6px 24px rgba(0,0,0,.35)}</style>';
  const back = `<a class="kyra-back" href="${home}">Back to the mirror</a>`;
  return html
    .replace('<head>', `<head><meta http-equiv="refresh" content="${KIOSK_PAGE_SECONDS};url=${home}">${style}`)
    .replace(/<body([^>]*)>/, `<body$1>${back}`);
}

const shortUid = (uid) => (uid ? `${String(uid).slice(0, 4).toUpperCase()}…` : '');

export default async function nfcRoutes(app, { config, mirror, events, metrics, archive }) {
  const nfc = config.nfc;
  // "I'm done" marks the visit complete (its Supabase row: completed = true), with or without tags.
  const complete = (sessionId) => mirror.complete(sessionId); // throws MirrorError for an unknown visit
  if (!nfc?.enabled) {
    app.post('/api/v2/sessions/:sessionId/nfc/arm', async (request) => {
      try {
        complete(request.params.sessionId);
      } catch {
        // an unknown visit: nothing to mark
      }
      return { armed: false, reason: 'nfc_disabled' };
    });
    app.get('/api/v2/nfc/status', async () => ({ enabled: false }));
    return;
  }
  const base = nfc.publicBaseUrl;
  const idLength = idLengthFor(base, nfc.urlLength);
  const tags = createTagSessions({ dir: path.join(config.runtimeDir || config.artifactsDir, 'nfc'), idLength, armMs: nfc.armMs });
  const urlFor = (id) => `${base}/c/${id}`;
  const isDevice = (request) => Boolean(nfc.deviceToken) && sameToken(bearer(request), nfc.deviceToken);
  let readerSeenAt = 0;
  const readerOnline = () => Date.now() - readerSeenAt < READER_ONLINE_MS;
  const started = () => mirror.lastStartedAt?.() || 0;

  // One line of the NFC log: the kiosk's browser console prints it, the backend log keeps it.
  const note = (level, message, extra = {}) => {
    events.publish({ type: 'nfc.log', level, message, ...extra });
    app.log[level === 'error' ? 'warn' : 'info']({ nfc: level, ...extra }, `Kyra tag: ${message}`);
  };

  app.log.info({ base, urlLength: nfc.urlLength, idLength, issued: tags.issuedCount() }, 'Kyra tags on: complete visits get a tag URL');
  if (!nfc.deviceToken) {
    app.log.warn('NFC_TAGS is on but there is no reader token (NFC_DEVICE_TOKEN=off): the tag reader can\'t connect');
  }

  // ---- kiosk ----
  app.post('/api/v2/sessions/:sessionId/nfc/arm', async (request, reply) => {
    const { sessionId } = request.params;
    try {
      complete(sessionId); // only a visit that exists
    } catch (error) {
      if (error instanceof MirrorError) {
        return reply.code(error.status).send({ armed: false, error: error.message });
      }
      throw error;
    }
    const armed = tags.arm({ sessionId });
    const online = readerOnline();
    note('info', `Visit complete. Place the NFC tag on the reader (waiting ${Math.round(nfc.armMs / 1000)} s).`);
    if (!online) {
      note('error', 'The tag reader isn’t connected: see backend/.runtime/logs/kyra-nfc.log.');
    }
    return { ...armed, readerOnline: online };
  });

  app.get('/api/v2/nfc/status', async () => ({
    enabled: true,
    readerOnline: readerOnline(),
    armed: tags.armed(started()),
    urlLength: nfc.urlLength,
    idLength
  }));

  // ---- the tag reader ----
  app.addHook('preHandler', async (request, reply) => {
    if (request.url.startsWith('/api/v2/nfc/device/')) {
      if (!isDevice(request)) {
        return reply.code(401).send({ error: 'Reader token required.' });
      }
      readerSeenAt = Date.now();
    }
  });

  app.get('/api/v2/nfc/device/ping', async () => ({ armed: tags.armed(started()), urlLength: nfc.urlLength }));

  app.post('/api/v2/nfc/device/claim', async (request, reply) => {
    const uid = shortUid(request.body?.tagUid);
    const claimed = tags.claim(started());
    if (!claimed) {
      note('error', `Blank tag ${uid} on the reader, but no completed visit is waiting: nothing written.`, { stage: 'idle' });
      return reply.code(204).send();
    }
    note('info', `Blank tag ${uid} detected. Writing ${nfc.urlLength} characters: ${urlFor(claimed.id).slice(0, 34)}…`, { stage: 'writing' });
    return { id: claimed.id, url: urlFor(claimed.id) };
  });

  app.post('/api/v2/nfc/device/written', async (request, reply) => {
    const { id, tagUid } = request.body || {};
    const record = tags.written(String(id || ''), String(tagUid || '').slice(0, 32));
    if (!record) {
      return reply.code(404).send({ error: 'Unknown session id.' });
    }
    // The visit's Supabase row gets the tag's id (nfc_id), whether the visit itself is saved yet or not.
    if (record.sessionId) {
      archive?.setNfcId(record.sessionId, record.id);
    }
    metrics?.count?.('nfc_tags_written');
    note('ok', `OK: tag ${shortUid(tagUid)} written and read back. URL: ${urlFor(id)}`, { stage: 'written', url: urlFor(id) });
    return { ok: true };
  });

  app.post('/api/v2/nfc/device/report', async (request) => {
    const { event, code, message, tagUid } = request.body || {};
    const uid = shortUid(tagUid);
    if (event === 'failed') {
      metrics?.count?.('nfc_tag_failures');
      note('error', `Error: tag ${uid} not written: ${REASONS[code] || message || code}. Nothing was left on the tag. Lift it and place it again.`, { stage: 'failed', code: String(code || '') });
    } else if (event === 'ignored') {
      const kind = code === 'unsupported_tag' && message ? ` (it’s a ${String(message).slice(0, 60)}; use NTAG213/215/216 tags)` : '';
      note('error', `Error: tag ${uid} not written: ${REASONS[code] || code}${kind}. Nothing was changed on it.`, { stage: 'ignored', code: String(code || '') });
    } else if (event === 'detected') {
      note('info', `Tag ${uid} detected.`);
    }
    return { ok: true };
  });

  app.post('/api/v2/nfc/device/scan', async (request) => {
    const url = String(request.body?.url || '');
    const prefix = `${base}/c/`;
    const id = url.startsWith(prefix) ? url.slice(prefix.length) : '';
    if (!isSessionId(id, idLength) || tags.resolve(id).status !== 'ok') {
      note('error', 'A tag with an unknown Kyra URL was tapped: nothing opened.');
      return { status: 'unknown' };
    }
    if (mirror.size() > 0) {
      note('info', 'A written Kyra tag was tapped during a visit: not opened (the visit isn’t interrupted).');
      return { status: 'busy' }; // a visitor is using the mirror: their visit isn't interrupted
    }
    events.publish({ type: 'nfc.open', path: `/c/${id}` });
    metrics?.count?.('nfc_pages_opened');
    note('ok', 'A written Kyra tag was tapped again: opening its page.');
    return { status: 'opened' };
  });

  // ---- public: what the tag points to (a placeholder for now) ----
  app.get('/c/:id', async (request, reply) => {
    const id = String(request.params.id || '');
    const kiosk = request.query?.kiosk === '1';
    const page = (code, body) => reply.code(code).type('text/html; charset=utf-8').header('cache-control', 'private, no-store').send(kiosk ? forKiosk(body, config.frontendPath || '/') : body);
    if (!isSessionId(id, idLength) || tags.resolve(id).status !== 'ok') {
      return page(404, plainPage('Not found', 'This Kyra link isn’t valid. Please check the address.'));
    }
    return page(200, plainPage('Your Kyra tag works', 'Thank you for visiting KYRA. Your personal page is coming soon.'));
  });
}
