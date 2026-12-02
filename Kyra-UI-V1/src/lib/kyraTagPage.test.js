import assert from "node:assert/strict";
import { test } from "node:test";
import { kyraTagPageAddress } from "./kyraTagPage.js";

const ID = "aZ09".repeat(27) + "x"; // 109 characters, like a 130-character https://kyra.style/c/ URL

test("a re-tapped Kyra tag opens its page only when no visit is on", () => {
  const event = { type: "nfc.open", path: `/c/${ID}` };
  assert.equal(kyraTagPageAddress(event, false), `/c/${ID}?kiosk=1`);
  assert.equal(kyraTagPageAddress(event, false, "http://jetson:3000"), `http://jetson:3000/c/${ID}?kiosk=1`);
  assert.equal(kyraTagPageAddress(event, true), null); // a visitor is using the mirror
  assert.equal(kyraTagPageAddress({ type: "session.ended" }, false), null);
  assert.equal(kyraTagPageAddress({ type: "nfc.open", path: "https://evil.example/c/abc" }, false), null);
  assert.equal(kyraTagPageAddress({ type: "nfc.open", path: `/c/${ID}/../x` }, false), null);
  assert.equal(kyraTagPageAddress({ type: "nfc.open", path: "/c/short" }, false), null);
});
