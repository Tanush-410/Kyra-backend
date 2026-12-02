import QRCode from 'qrcode';
import { webUrl } from './privacy.js';

// The account screen (the Kyra star in the header): "Discover KYRA Context and claim your tokens now",
// with a QR code to the venue's KYRA Context page ("Scan the QR code to experience the demo").
//
// GET /api/v2/kyra-context   for the kiosk: { url, qrDataUrl }, or { url: null } when KYRA_CONTEXT_URL isn't
//                            set (or isn't an http/https address); the screen then shows the visit's own
//                            results QR instead. Nothing about the visitor is in the link.

export default async function kyraContextRoutes(app, { config }) {
  const target = webUrl(config.kyraContextUrl) || null;
  let qr = null;

  app.get('/api/v2/kyra-context', async () => {
    if (!target) return { url: null };
    qr ||= await QRCode.toDataURL(target, { margin: 1, width: 525 });
    return { url: target, qrDataUrl: qr };
  });
}
