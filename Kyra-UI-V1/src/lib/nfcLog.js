// Kyra tags (nfc/README.md): the reader's log in the browser console (not on the mirror), so staff can see
// whether NFC works. The backend sends each step as an "nfc.log" event; KyraSessionContext prints them.

const clock = (ms) => new Date(ms).toTimeString().slice(0, 8);

/** "[kyra-nfc] 16:05:04 OK OK: tag 04A1… written and read back. URL: https://kyra.style/c/…" */
export const nfcConsoleText = (level, message, at = Date.now()) => `[kyra-nfc] ${clock(at)} ${String(level || "info").toUpperCase()} ${message}`;

/** "I'm done"'s answer (POST …/nfc/arm) as a console line when the reader couldn't be armed, else null
 *  (armed: the backend's own "nfc.log" events say so; tags off: nothing to say). */
export function armText(nfc, now = Date.now()) {
  if (!nfc || nfc.armed || nfc.reason === "nfc_disabled") return null;
  return nfcConsoleText("error", `Error: the tag reader wasn't started (${nfc.error || "no answer"}). Nothing will be written.`, now);
}
