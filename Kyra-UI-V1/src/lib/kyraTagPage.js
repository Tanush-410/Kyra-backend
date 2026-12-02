// Kyra tags (nfc/README.md). A tag that already holds this mirror's https://kyra.style/c/<session id> is
// tapped on the reader again: the backend sends "nfc.open" with the page's path, and a kiosk with no visit
// in progress shows that page (served by this backend, so it works without the internet). The page has a
// "Back to the mirror" button and comes back here by itself. During a visit the event is ignored.

// The session ids the backend writes (A–Z, a–z, 0–9). The length is the backend's business.
const PAGE_PATH = /^\/c\/[A-Za-z0-9]{16,200}$/;

/** Where to go for an "nfc.open" event, or null (another event, a visit in progress, an odd path).
 *  apiBase: the backend's address ("" when the backend serves this UI, as on the mirror). */
export function kyraTagPageAddress(event, visitInProgress, apiBase = "") {
  if (!event || event.type !== "nfc.open" || visitInProgress) return null;
  const path = String(event.path || "");
  return PAGE_PATH.test(path) ? `${apiBase}${path}?kiosk=1` : null;
}
