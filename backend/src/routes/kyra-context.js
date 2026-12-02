import QRCode from 'qrcode';
import { webUrl } from './privacy.js';

// The account screen (the Kyra star in the header): "Discover KYRA Context and claim your tokens now",
// with a QR code to the venue's KYRA Context page ("Scan the QR code to experience the demo").
//
// GET /api/v2/kyra-context                  for the kiosk: { url, qrDataUrl }, or { url: null } when
//                                           KYRA_CONTEXT_URL isn't set (or isn't an http/https address);
//                                           the screen then shows the visit's own results QR instead.
// GET /api/v2/kyra-context?session=<id>     the same, for that visit: the link carries the visit's claim
//                                           code, KYRA_CONTEXT_URL?visit=<sessionToken> (15 random letters
//                                           and digits, lib/session-token.js), so KYRA Context can tell
//                                           which visit claims its tokens. Nothing else about the visitor is
//                                           in the link. An unknown or ended visit gets the plain link.

const MAX_CACHED = 50; // QR images kept for visits' links (the newest), so asking again is instant

export default async function kyraContextRoutes(app, { config, mirror }) {
  const target = webUrl(config.kyraContextUrl) || null;
  const cache = new Map(); // link -> QR data URL

  const qrFor = async (url) => {
    if (!cache.has(url)) {
      cache.set(url, await QRCode.toDataURL(url, { margin: 1, width: 525 }));
      if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
    }
    return cache.get(url);
  };

  // The visit's claim code, or null for an unknown or ended visit.
  const tokenOf = (sessionId) => {
    if (!sessionId || !mirror) return null;
    try {
      return mirror.get(String(sessionId)).sessionToken || null;
    } catch {
      return null;
    }
  };

  app.get('/api/v2/kyra-context', async (request) => {
    if (!target) return { url: null };
    const token = tokenOf(request.query?.session);
    let url = target;
    if (token) {
      const link = new URL(target);
      link.searchParams.set('visit', token);
      url = link.toString();
    }
    return { url, qrDataUrl: await qrFor(url), ...(token ? { visit: token } : {}) };
  });
}
