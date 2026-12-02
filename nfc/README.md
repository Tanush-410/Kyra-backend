# Kyra tags (NFC)

A visitor who finishes a visit can take home an NFC tag holding a link. There is no tag screen on the
mirror. **For now the link is a pointer only:** nothing about the visitor is kept behind it, and
`/c/<id>` shows a placeholder page.

1. **The visit is complete.** "I'm done" (on the look, on Rate and changes, or at checkout) tells the
   backend before Bye, which *arms* the reader for `NFC_ARM_SECONDS` (180 s). The arming ends early if a
   new visit starts.
2. **The reader's log goes to the kiosk browser's console only**, never on the mirror (Bye looks as it
   always did): each step, then **OK** (written and read back, with the URL) or the **error**, as
   `[kyra-nfc] 16:05:04 OK …` lines. Open Firefox's console with Ctrl+Shift+K. The backend log has the
   same lines (`Kyra tag: …`).
3. **The tag is presented** to the reader, which is on the Jetson itself or on a Raspberry Pi. The
   reader sees a blank tag and asks the backend for the armed visit's URL:

   ```
   https://kyra.style/c/<session id>
   ```

   The session id is a new, never-repeated mix of A–Z, a–z and 0–9. Its length makes the **whole URL
   exactly 130 characters** (`NFC_URL_LENGTH`): `https://kyra.style/c/` is 21 characters, so the id is 109.
   The reader writes the URL (one URI record, nothing else) to the tag, reads it back from the same tag,
   and only then confirms it. **If anything fails, nothing is left on the tag:** the reader puts the tag's
   original bytes back. If the tag was lifted mid-write it still reads as blank. Place it again to retry.
4. **The tag is used again.** A phone opens the URL by itself. On the mirror's reader, the backend opens
   that page on the mirror, but only when no visit is on. The page has a "Back to the mirror" button and
   returns to the start screen by itself after 60 s.

A tag that holds anything else (a bus pass, another site) is never overwritten. A blank tag presented when
no visit is armed is left alone.

```
 kiosk                        backend (Jetson)                         reader (Jetson or Pi) + PN532
 "I'm done" ── POST …/nfc/arm ──►  armed: this visit, 180 s
                                   ◄── POST device/claim (blank tag) ──  blank tag on the reader
                                   ── { id, url } (130 characters) ──►   write, read back, compare
                                   ◄── POST device/written ───────────   confirmed
 idle kiosk ◄── "nfc.open" event ── ◄── POST device/scan { url } ─────── a written tag, tapped again
 shows /c/<id>?kiosk=1
 phone ── GET https://kyra.style/c/<id> ──► the visit's page
```

## Files

| Where | What |
|---|---|
| `backend/src/lib/nfc-sessions.js` | Session ids (random, never repeated: `.runtime/nfc/issued-ids.txt`), arming, id records |
| `backend/src/routes/nfc.js` | Kiosk, reader and public routes (`/c/:id`) |
| `backend/test/nfc.test.js` | Ids, the 130-character URL, arming, the reader API, the page, and an end-to-end run with `main.py` |
| `Kyra-UI-V1/src/hooks/useFinishVisit.js` | "I'm done": arm, then Bye |
| `Kyra-UI-V1/src/lib/nfcLog.js` | The NFC log lines in the browser console (printed by `context/KyraSessionContext.jsx`) |
| `Kyra-UI-V1/src/lib/kyraTagPage.js` | The idle kiosk opening a re-tapped tag's page |
| `nfc/main.py` | The reader service (its loop) |
| `nfc/pn532.py` | The PN532 over I2C (standard library only) or UART (pyserial) |
| `nfc/ntag.py`, `nfc/ndef.py` | Reading and writing NTAG213/215/216, NDEF URI records |
| `nfc/mock.py` | A simulated reader and tags (tests, and trying it without hardware) |
| `nfc/tests/` | Python tests: NDEF, the PN532 driver (I2C and UART) byte for byte, writing and refusals, the loop |

The tag's bytes: TLV `03 7F`, record `D1 01 7B 55`, the `https://` code `04` and 122 characters, terminator
`FE`. That makes **130 bytes**. NTAG213, the smallest common tag, holds 144.

## Hardware

- A **PN532** board (Elechouse PN532 V3, or Adafruit PN532) set to **I2C**: Elechouse switch 1 ON,
  switch 2 OFF; Adafruit SEL0 ON, SEL1 OFF.
- Blank **NTAG213/215/216** tags (NFC Forum Type 2, NDEF-formatted; most come that way). MIFARE Classic
  isn't supported.

**Wiring to the Jetson's 40-pin header** (the Jetson powers it; nothing else needed):

| PN532 | Jetson pin |
|---|---|
| VCC | **1** (3.3 V) |
| SDA | **3** |
| SCL | **5** |
| GND | **6** |

Pins 3/5 are I2C **bus 8** on an AGX Xavier (`/dev/i2c-8`). Check that the PN532 is seen at address
**24** with `sudo i2cdetect -y -r 8` (from `sudo apt install i2c-tools`). If it shows on another bus, set
`NFC_I2C_BUS` to that bus. Unset, the reader tries every bus.

The user running the reader needs the I2C bus: `sudo usermod -aG i2c $USER`, then log out and in (or reboot).

*UART instead* (`NFC_INTERFACE=uart`): switches both OFF, TX/RX crossed to a USB-serial adapter
(`/dev/ttyUSB0`, `NFC_SERIAL_PORT`) or a board's UART, plus `python3 -m pip install --user pyserial` and
membership of `dialout`.

## Set up on the Jetson (reader on the Jetson)

In `backend/.env`:

```
NFC_TAGS=true
NFC_READER_ON_JETSON=true
NFC_INTERFACE=i2c
NFC_I2C_BUS=8
```

Then `./jetson/start-kyra.sh start` as usual. It starts the reader in the background, the reader picks up its
token from `backend/.runtime/secrets.json`, and logs go to `backend/.runtime/logs/kyra-nfc.log`. A working
reader logs `Reader ready: PN532 firmware 1.6 over I2C (/dev/i2c-8)`. If the reader isn't found it says
so and tries again every 5 s, so it starts by itself once the wiring is fixed.

**Without the hardware:** add `NFC_READER=mock` and drive a simulated tag from a second terminal:

```
echo blank > /tmp/kyra-tag     # a blank tag on the reader (do this within 3 minutes of "I'm done")
echo none  > /tmp/kyra-tag     # lifted
echo last  > /tmp/kyra-tag     # the same tag again: its page opens on the idle mirror
```

## Set up on a Raspberry Pi (reader on the Pi)

The Jetson's backend must be reachable from the Pi. Set `HOST=0.0.0.0` and add the Jetson's address to
`ALLOWED_HOSTS` in `backend/.env`, and leave `NFC_READER_ON_JETSON` unset. Wire the PN532 to the Pi's pins
1/3/5/6 the same way (I2C bus 1, turned on in `sudo raspi-config`, Interface Options, I2C). Then on the Pi:

```
sudo useradd -r -m -G i2c kyra
sudo mkdir -p /opt/kyra && sudo cp -r nfc /opt/kyra/          # this folder
sudo cp /opt/kyra/nfc/kyra-nfc.env.example /etc/kyra-nfc.env && sudo chmod 600 /etc/kyra-nfc.env
sudo nano /etc/kyra-nfc.env       # KYRA_BACKEND_URL, NFC_DEVICE_TOKEN (nfcDeviceToken from the Jetson's secrets.json)
sudo cp /opt/kyra/nfc/kyra-nfc.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now kyra-nfc && journalctl -u kyra-nfc -f
```

## kyra.style must reach this backend

The tag holds `https://kyra.style/c/<id>`, so **phones** can open it only if kyra.style (over HTTPS) is
forwarded to this backend's `/c/*`. Until then the URL is a dummy pointer: phones show a "can't reach" page. A Cloudflare Tunnel or a reverse proxy
on the domain can do that. The backend already accepts the kyra.style host name when `NFC_TAGS=true`. On
the mirror itself none of this is needed, because a re-tapped tag opens the page from the backend directly.

## Settings (`backend/.env`)

| Setting | Default | |
|---|---|---|
| `NFC_TAGS` | `false` | Turns tags on |
| `NFC_PUBLIC_BASE_URL` | `https://kyra.style` | Before `/c/<id>` |
| `NFC_URL_LENGTH` | `130` | The whole URL's length; the id fills the rest (at least 22 characters) |
| `NFC_ARM_SECONDS` | `180` | How long after "I'm done" a blank tag gets that visit's URL |
| `NFC_DEVICE_TOKEN` | generated | The reader's token; empty: made once, kept as `nfcDeviceToken` in `.runtime/secrets.json` |
| `NFC_READER_ON_JETSON` | unset | `true`: `start-kyra.sh` starts the reader on the Jetson |
| `NFC_INTERFACE` | `i2c` | `i2c` (pins 3/5) or `uart` |
| `NFC_I2C_BUS` | every bus tried | `8` for pins 3/5 on an AGX Xavier |
| `NFC_SERIAL_PORT` | `/dev/ttyUSB0` | With `uart`: the PN532's serial port |
| `NFC_READER` | `pn532` | `mock`: the simulated reader |

## Notes

- **Bearer links:** whoever has the tag or the URL can open the page. The 109-character id can't be guessed.
- **Ids are never reused:** every id ever issued stays in `.runtime/nfc/issued-ids.txt`, including after
  the page expires. Keep that file when moving the mirror.
- **The page** is a placeholder for now ("Your Kyra tag works"). Nothing about the visitor is kept for
  the tag: only the id, when it was made, and the tag's UID once it's written.
- **Not tested on real hardware yet.** The PN532 driver (I2C and UART) is tested byte for byte against a simulated PN532,
  and the whole flow runs end to end against the simulated reader. Before an event: write a tag, tap it on
  an iPhone and an Android phone, tap it on the mirror's reader, and try a non-blank tag (it must be left
  alone).

## Tests

```
cd backend && node --test test/nfc.test.js
cd nfc && python3 -m pytest tests -q
```
