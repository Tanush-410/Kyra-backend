import assert from "node:assert/strict";
import { test } from "node:test";
import { armText, nfcConsoleText } from "./nfcLog.js";

test("the NFC console lines: an error when the reader couldn't be armed, nothing otherwise", () => {
  const now = Date.parse("2026-11-16T10:00:00Z");
  const until = new Date(now + 180_000).toISOString();
  assert.equal(armText({ armed: true, until, readerOnline: true }, now), null, "the backend's own events say it");
  assert.match(armText({ armed: false, error: "Not found" }, now), / ERROR Error: .*Not found.*Nothing will be written/);
  assert.equal(armText({ armed: false, reason: "nfc_disabled" }, now), null);
  assert.equal(armText(null, now), null);
  assert.match(nfcConsoleText("ok", "OK: written"), /^\[kyra-nfc\] \d\d:\d\d:\d\d OK OK: written$/);
});
