// VISITS IN SUPABASE (supabase/README.md): every visit that got as far as its photo is saved when it
// ends (I'm done, Exit, the bin, walking away, time out), with whatever it reached by then.
//
// One id per visitor, the visit's session id (a UUID), used everywhere:
//   table  kyra_visits            row id = <id>: MST, undertone, colours, every fit measurement, outfits,
//                                 the try-on, timings, and all of it again in "data" (jsonb)
//   bucket kyra-input/<id>.jpg     the photo taken after 3-2-1
//   bucket kyra-tryon/<id>.<ext>   the first virtual try-on (a second try-on doesn't replace it)
//   column nfc_id                  the 109-character id written on the visitor's Kyra tag, once written
//
// Nothing is kept on the Jetson's disk: saves wait in memory and are retried until Supabase takes them
// (the internet dropping for a while loses nothing; the backend being stopped before then does).
// The secret key never leaves the backend. Both buckets are private.

const MAX_QUEUE = 300; // visits waiting to be saved; beyond that the oldest is dropped (and logged)
const RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000, 120_000, 300_000];

/** A data: URL as { buffer, mime, ext }, or null. */
export function fromDataUrl(dataUrl) {
  const match = /^data:(image\/(jpeg|jpg|png|webp));base64,(.+)$/s.exec(String(dataUrl || ''));
  if (!match) {
    return null;
  }
  const ext = { jpeg: 'jpg', jpg: 'jpg', png: 'png', webp: 'webp' }[match[2]];
  return { buffer: Buffer.from(match[3], 'base64'), mime: match[1] === 'image/jpg' ? 'image/jpeg' : match[1], ext };
}

const num = (value) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : null);
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

/** The first try-on of the visit: the earliest render the visitor asked for that finished (else any). */
export function firstTryOn(session) {
  const done = [...(session.renders?.values() || [])].filter((entry) => entry.status === 'done' && entry.imageDataUrl);
  return done.find((entry) => !entry.prefetch) || done[0] || null;
}

/**
 * The table row for a visit, and its photos. Everything the visit reached by the time it ended:
 * a visitor who left right after the photo gets a row with the photo and little else.
 */
export function visitRecord(session, { reason, endedAt = Date.now(), analysis = null } = {}) {
  const profile = session.profile || null;
  const etoe = profile?.kyraEtoe || null;
  const skin = profile?.skinMeasurement || null;
  const palette = session.palette || null;
  // The photo after 3-2-1: the original upload (on the Jetson), else the camera capture's framed photo.
  const input = fromDataUrl(session.photoDataUrl) || fromDataUrl(session.capture?.render?.imageDataUrl);
  const tryOnEntry = firstTryOn(session);
  const tryOn = fromDataUrl(tryOnEntry?.imageDataUrl);
  const id = session.sessionId;
  const roundOf = (number) => session.rounds?.find((r) => r.round === number);
  const optionOf = (entry) => roundOf(entry.round)?.options?.find((o) => o.option === entry.option) || null;
  const tried = tryOnEntry ? optionOf(tryOnEntry) : null;

  const outfits = (session.rounds || [])
    .filter((round) => !round.discarded)
    .map((round) => ({
      round: round.round,
      source: round.source || 'ai',
      options: (round.options || []).map((o) => ({
        option: o.option,
        title: o.title,
        summary: o.summary,
        items: (o.items || []).map((i) => ({ category: i.category, name: i.name, colorName: i.colorName, hex: i.hex, fit: i.fit, material: i.material, wardrobeId: i.wardrobeId || null }))
      }))
    }));
  const tryOns = [...(session.renders?.values() || [])]
    .filter((entry) => !entry.prefetch)
    .map((entry) => ({ key: entry.key, round: entry.round, option: entry.option, status: entry.status, title: optionOf(entry)?.title || null, faceCheck: entry.faceCheck || null }));

  const row = {
    id,
    started_at: iso(session.createdAt),
    photo_at: iso(session.captureAt),
    ended_at: iso(endedAt),
    end_reason: reason || null,
    completed: Boolean(session.completedAt), // pressed "I'm done"
    mode: session.mode || null,
    source: session.source || null,
    gender: session.gender || null,
    style: session.style || null,
    // Skin
    mst: num(etoe?.mst?.category),
    mst_confidence: num(etoe?.mst?.confidence),
    mst_ita_degrees: num(etoe?.mst?.itaDegrees),
    undertone: profile?.skinUndertone || null,
    undertone_source: profile?.skinUndertoneSource || null,
    olive: profile ? Boolean(profile.olive) : null,
    skin_depth: profile?.skinDepth || null,
    skin_lab: skin?.lab || null,
    // Colour tone: the palette the visitor was given, and what it was built from
    colour_tone: palette?.basis ? [palette.basis.undertone, palette.basis.depthGroup].filter(Boolean).join(' / ') || null : null,
    palette_source: palette?.basis?.source || null,
    palette: palette?.palette || null,
    neutrals: palette?.neutrals || null,
    // Fit
    height_cm: num(profile?.heightCm),
    height_source: profile?.heightSource || null,
    height_impression: profile?.heightImpression || null,
    build: profile?.build || null,
    measurements: etoe?.fit?.measurements || null, // every measurement, in cm
    fit_guidance: session.fitLines?.length ? session.fitLines : null,
    analysis: analysis || null, // the Skin Tone and Fit Analysis screens' guides and levers
    // Outfits and try-on
    outfits: outfits.length ? outfits : null,
    try_ons: tryOns.length ? tryOns : null,
    tried_on: tried ? { round: tryOnEntry.round, option: tryOnEntry.option, title: tried.title, items: tried.items?.map((i) => i.name) || [] } : null,
    // Photos (the paths in the buckets: the same id)
    input_photo: input ? `${id}.${input.ext}` : null,
    tryon_photo: tryOn ? `${id}.${tryOn.ext}` : null,
    // Everything else, as it was
    data: {
      profile,
      scores: session.scores || null,
      hints: session.hints || null,
      preferences: session.preferences || null,
      paletteBasis: palette?.basis || null,
      timings: session.timings || null,
      variant: session.variant || null,
      degraded: session.degraded || null,
      consentAt: iso(session.consentAt)
    }
  };
  return { row, input, tryOn };
}

/** Supabase's REST and Storage APIs over plain HTTP (no SDK). New secret keys (sb_secret_…) go in the
 *  apikey header only; a legacy service_role key (a JWT) goes in apikey and Authorization. */
export function supabaseClient({ url, key, fetchImpl = (...args) => globalThis.fetch(...args), timeoutMs = 30_000 }) {
  const base = String(url || '').replace(/\/+$/, '');
  const auth = String(key).startsWith('sb_') ? { apikey: key } : { apikey: key, authorization: `Bearer ${key}` };
  const call = async (path, init) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${base}${path}`, { ...init, headers: { ...auth, ...init.headers }, signal: controller.signal });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        const error = new Error(`Supabase ${init.method || 'GET'} ${path.split('?')[0]}: ${response.status} ${text.slice(0, 300)}`);
        error.status = response.status;
        throw error;
      }
      return response;
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    /** Insert or update a row by id; only the columns given are changed. */
    upsert: (table, row) =>
      call(`/rest/v1/${table}?on_conflict=id`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(row)
      }),
    upload: (bucket, path, buffer, mime) =>
      call(`/storage/v1/object/${bucket}/${encodeURIComponent(path)}`, {
        method: 'POST',
        headers: { 'content-type': mime, 'x-upsert': 'true', 'cache-control': '31536000' },
        body: buffer
      }),
    /** Is the table there and the key right? (startup check) */
    check: (table) => call(`/rest/v1/${table}?select=id&limit=1`, { method: 'GET', headers: {} })
  };
}

/**
 * The queue of saves. save(): a visit that ended. setNfcId(): its tag was written (may come before or after
 * the visit's own save: each only changes its own columns). Off (every call a no-op) without URL and key.
 */
export function createVisitArchive({ config, log, metrics, fetchImpl, now = () => Date.now(), setTimer = setTimeout }) {
  const settings = config.supabase || {};
  const enabled = Boolean(settings.url && settings.key);
  const queue = [];
  let busy = false;
  let wake = null;
  const client = enabled ? supabaseClient({ url: settings.url, key: settings.key, fetchImpl }) : null;

  const schedule = (delay) => {
    if (wake) {
      return;
    }
    wake = setTimer(() => {
      wake = null;
      run();
    }, delay);
    wake?.unref?.();
  };

  async function attempt(job) {
    if (job.type === 'visit') {
      // Photos first, so a row never points at a photo that isn't there yet.
      if (job.input && !job.done.input) {
        await client.upload(settings.inputBucket, job.row.input_photo, job.input.buffer, job.input.mime);
        job.done.input = true;
      }
      if (job.tryOn && !job.done.tryOn) {
        await client.upload(settings.tryOnBucket, job.row.tryon_photo, job.tryOn.buffer, job.tryOn.mime);
        job.done.tryOn = true;
      }
      await client.upsert(settings.table, job.row);
    } else {
      await client.upsert(settings.table, { id: job.id, nfc_id: job.nfcId, nfc_written_at: job.at });
    }
  }

  async function run() {
    if (busy || !enabled) {
      return;
    }
    busy = true;
    try {
      while (queue.length) {
        // The oldest save that isn't waiting to retry: one that keeps failing doesn't hold up the others.
        const job = queue.find((j) => j.notBefore <= now());
        if (!job) {
          schedule(Math.max(50, Math.min(...queue.map((j) => j.notBefore)) - now()));
          return;
        }
        try {
          await attempt(job);
          queue.splice(queue.indexOf(job), 1);
          metrics?.count?.(job.type === 'visit' ? 'visits_saved' : 'visit_nfc_ids_saved');
          log?.info({ visit: job.id || job.row?.id, photos: job.type === 'visit' ? [job.input && 'input', job.tryOn && 'try-on'].filter(Boolean) : undefined }, job.type === 'visit' ? 'Visit saved to Supabase' : 'Kyra tag id saved to Supabase');
        } catch (error) {
          job.tries += 1;
          metrics?.count?.('visit_save_retries');
          const delay = RETRY_MS[Math.min(job.tries - 1, RETRY_MS.length - 1)];
          job.notBefore = now() + delay;
          log?.warn({ visit: job.id || job.row?.id, tries: job.tries, retryInS: delay / 1000, error: error.message }, 'Supabase save failed: retrying');
          // A row the database refuses (a missing column, a bad value) won't get better by waiting: after
          // a few tries it is retried with the core columns only (everything else goes into "data").
          if (job.type === 'visit' && error.status >= 400 && error.status < 500 && job.tries >= 3 && !job.slim) {
            job.slim = true;
            const { id, started_at: startedAt, ended_at: endedAt, end_reason: endReason, input_photo: inputPhoto, tryon_photo: tryonPhoto } = job.row;
            job.row = { id, started_at: startedAt, ended_at: endedAt, end_reason: endReason, input_photo: inputPhoto, tryon_photo: tryonPhoto, data: { ...job.row } };
          }
        }
      }
    } finally {
      busy = false;
    }
  }

  const add = (job) => {
    if (!enabled) {
      return false;
    }
    if (queue.length >= MAX_QUEUE) {
      const dropped = queue.shift();
      metrics?.count?.('visit_saves_dropped');
      log?.error({ visit: dropped.id || dropped.row?.id }, 'Too many visits waiting for Supabase: the oldest was dropped');
    }
    queue.push({ tries: 0, notBefore: 0, done: {}, ...job });
    run();
    return true;
  };

  return {
    enabled,
    pending: () => queue.length,

    /** A visit ended: saved if it got as far as its photo. */
    save(session, { reason, analysis } = {}) {
      if (!enabled || !(session?.capture || session?.photoDataUrl)) {
        return false;
      }
      const { row, input, tryOn } = visitRecord(session, { reason, endedAt: now(), analysis });
      return add({ type: 'visit', row, input, tryOn });
    },

    /** The visit's Kyra tag was written: its id in the nfc_id column. */
    setNfcId(sessionId, nfcId) {
      return add({ type: 'nfc', id: sessionId, nfcId, at: new Date(now()).toISOString() });
    },

    /** At startup: is the table there and the key right? Logs the answer, never throws. */
    async check() {
      if (!enabled) {
        log?.info('Supabase not set (SUPABASE_URL, SUPABASE_SECRET_KEY): visits are not saved');
        return false;
      }
      try {
        await client.check(settings.table);
        log?.info({ url: settings.url, table: settings.table, buckets: [settings.inputBucket, settings.tryOnBucket] }, 'Supabase connected: visits are saved when they end');
        return true;
      } catch (error) {
        log?.error({ error: error.message }, 'Supabase check failed (wrong URL or key, or the table not created: supabase/schema.sql). Saves will be retried');
        return false;
      }
    },

    /** Waits (up to timeoutMs) for the queue to empty, e.g. when the backend stops. */
    async flush(timeoutMs = 10_000) {
      const until = now() + timeoutMs;
      while (queue.length && now() < until) {
        queue.forEach((job) => {
          job.notBefore = 0;
        });
        await run();
        if (queue.length) {
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      }
      return queue.length;
    }
  };
}
