"""The Kyra tag reader service (nfc/README.md). Runs on the Jetson itself or on a Raspberry Pi.

A tag placed on the reader:
  - blank: if a visit was just completed ("I'm done"), the backend gives its https://kyra.style/c/<id> and
    it is written, read back and confirmed. With no completed visit waiting, the tag is left alone.
  - holding a Kyra URL (https://kyra.style/c/...): tapped again, so the backend opens that page on the
    mirror (when no visit is on).
  - anything else: left alone, never overwritten.
A tag left on the reader is handled once; lift it and place it again to retry.

Settings (environment variables):
  KYRA_BACKEND_URL     the backend (default http://127.0.0.1:3000)
  NFC_DEVICE_TOKEN     the reader token, or NFC_TOKEN_FILE: the backend's .runtime/secrets.json (nfcDeviceToken)
  NFC_READER           pn532 (default) or mock
  NFC_INTERFACE        i2c (default: the Jetson's pins 3 SDA / 5 SCL) or uart
  NFC_I2C_BUS          the I2C bus (8 for pins 3/5 on an AGX Xavier); unset: every bus is tried for the PN532
  NFC_SERIAL_PORT      with uart: the PN532's serial port (default /dev/ttyUSB0)
  NFC_BAUD             with uart: 115200
  NFC_PUBLIC_BASE_URL  https://kyra.style (only URLs under <this>/c/ are treated as Kyra tags)
  NFC_MOCK_CONTROL     with NFC_READER=mock: the control file (default /tmp/kyra-tag), see mock.py
"""
import binascii
import json
import logging
import os
import signal
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import ntag  # noqa: E402
from backend_client import Backend, BackendError  # noqa: E402
from pn532 import ReaderError, tag_kind  # noqa: E402

log = logging.getLogger("kyra-nfc")
PING_SECONDS = 10
# What a tag that isn't blank holds, as the backend's reason codes.
IGNORED = {"url": "tag_not_blank", "other": "tag_not_blank", "unformatted": "not_ndef_formatted", "read_only": "read_only"}


def short(uid):
    """A tag UID for logs: the first bytes only."""
    return binascii.hexlify(uid[:2]).decode().upper() + "..."


def setting(env, name, default=""):
    """An environment setting; empty counts as unset (start-kyra.sh passes empty values through)."""
    return env.get(name) or default


def reader_token(env, wait=True):
    """NFC_DEVICE_TOKEN, else nfcDeviceToken from NFC_TOKEN_FILE (the backend writes it on its first start
    with NFC_TAGS=true, so on the Jetson this waits for the backend)."""
    if setting(env, "NFC_DEVICE_TOKEN"):
        return env["NFC_DEVICE_TOKEN"]
    path = setting(env, "NFC_TOKEN_FILE")
    while path:
        try:
            with open(path) as f:
                token = json.load(f).get("nfcDeviceToken", "")
            if token or not wait:
                return token
        except (IOError, OSError, ValueError):
            if not wait:
                return ""
        log.info("Waiting for the backend to make the reader token in %s", path)
        time.sleep(3)
    return ""


def open_reader(env):
    if setting(env, "NFC_READER", "pn532") == "mock":
        from mock import MockReader

        return MockReader(control_file=setting(env, "NFC_MOCK_CONTROL", "/tmp/kyra-tag"))
    if setting(env, "NFC_INTERFACE", "i2c") == "uart":
        from pn532 import PN532Uart

        return PN532Uart(setting(env, "NFC_SERIAL_PORT", "/dev/ttyUSB0"), int(setting(env, "NFC_BAUD", "115200")))
    from pn532 import PN532I2C

    bus = setting(env, "NFC_I2C_BUS")
    return PN532I2C(int(bus) if bus else None)


def where(env):
    """Where the reader is looked for, for error messages."""
    if setting(env, "NFC_INTERFACE", "i2c") == "uart":
        return setting(env, "NFC_SERIAL_PORT", "/dev/ttyUSB0")
    bus = setting(env, "NFC_I2C_BUS")
    return "/dev/i2c-%s" % bus if bus else "any I2C bus"


class Service(object):
    def __init__(self, reader, backend, public_base="https://kyra.style"):
        self.reader = reader
        self.backend = backend
        self.prefix = public_base.rstrip("/") + "/c/"
        self.last_uid = None
        self.last_ping = 0.0

    def report(self, event, uid, code=None, message=None):
        """Tells the backend what happened, for the NFC log (browser console, backend log). Never stops the reader."""
        try:
            self.backend.report(event, binascii.hexlify(uid).decode(), code, message)
        except BackendError as error:
            log.warning("%s", error)

    def handle(self, uid):
        """One tag placed on the reader. Returns what happened (for logs and tests)."""
        sak = getattr(self.reader, "sak", None)
        if sak is not None and sak != 0x00:
            # Not an NFC Forum Type 2 tag (e.g. the MIFARE Classic card and key fob sold with PN532 boards):
            # it can't hold a link phones open by themselves. Never touched.
            kind = tag_kind(sak)
            log.info("Tag %s left alone: %s, not an NTAG213/215/216", short(uid), kind)
            self.report("ignored", uid, "unsupported_tag", kind)
            return "ignored:unsupported"
        content = ntag.inspect(self.reader)
        if content.kind == "url" and content.url.startswith(self.prefix):
            status = self.backend.scan(content.url, binascii.hexlify(uid).decode())
            log.info("Kyra tag %s tapped again: %s", short(uid), status)
            return "scan:" + str(status)
        if content.kind != "blank":
            log.info("Tag %s left alone (%s)", short(uid), content.kind)
            self.report("ignored", uid, IGNORED.get(content.kind, "tag_not_blank"))
            return "ignored:" + content.kind
        claim = self.backend.claim(binascii.hexlify(uid).decode())
        if not claim:
            log.info("Blank tag %s: no completed visit is waiting for a tag", short(uid))
            return "idle"
        try:
            ntag.write_url(self.reader, claim["url"], uid)
        except ntag.TagError as error:
            log.warning("Tag %s not written: %s (%s; tag %s). Lift it and place it again.", short(uid), error.code, error,
                        "put back as it was" if error.restored else "left blank")
            self.report("failed", uid, error.code, str(error))
            return "failed:" + error.code
        self.backend.written(claim["id"], binascii.hexlify(uid).decode())
        log.info("Kyra tag %s written and checked (%d-character URL)", short(uid), len(claim["url"]))
        return "written"

    def step(self):
        """One pass of the loop: keep in touch with the backend, look for a tag, handle a new one."""
        now = time.time()
        if now - self.last_ping >= PING_SECONDS:
            self.last_ping = now
            try:
                self.backend.ping()
            except BackendError as error:
                log.warning("%s", error)
        uid = self.reader.find_tag()
        if uid is None:
            self.last_uid = None
            return None
        if uid == self.last_uid:
            return None  # still the same tag: handled already
        self.last_uid = uid
        try:
            return self.handle(uid)
        except BackendError as error:
            log.warning("Tag %s: %s", short(uid), error)
            return "failed:backend"
        except ReaderError as error:
            log.warning("Tag %s: %s", short(uid), error)
            self.report("failed", uid, "reader", str(error))
            return "failed:reader"


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    env = os.environ
    token = reader_token(env)
    if not token:
        log.error("No reader token: set NFC_DEVICE_TOKEN, or NFC_TOKEN_FILE to the backend's .runtime/secrets.json")
        return 2
    backend = Backend(setting(env, "KYRA_BACKEND_URL", "http://127.0.0.1:3000"), token)
    # No reader yet (unplugged, wiring, permissions): tried again every 5 s, so it starts once it's fixed.
    while True:
        try:
            reader = open_reader(env)
            log.info("Reader ready: %s", reader.setup())
            break
        except (ReaderError, OSError) as error:
            log.error("Tag reader not found on %s: %s. Trying again in 5 s.", where(env), error)
            time.sleep(5)
    service = Service(reader, backend, setting(env, "NFC_PUBLIC_BASE_URL", "https://kyra.style"))
    running = [True]
    signal.signal(signal.SIGTERM, lambda *_: running.__setitem__(0, False))
    signal.signal(signal.SIGINT, lambda *_: running.__setitem__(0, False))
    while running[0]:
        try:
            service.step()
        except (ReaderError, OSError) as error:
            log.warning("Reader: %s", error)
            time.sleep(1)
        time.sleep(0.15)
    log.info("Stopped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
