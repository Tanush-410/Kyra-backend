"""A simulated reader and NTAG213 tags, for the tests and for trying the service without hardware.

MockReader has the same methods as pn532.PN532Uart. Tests place and remove tags directly. With
NFC_READER=mock the service reads a control file instead (NFC_MOCK_CONTROL, /tmp/kyra-tag by default):
  echo blank > /tmp/kyra-tag    a new blank tag is on the reader
  echo last  > /tmp/kyra-tag    the last tag again (to try a re-tap)
  echo none  > /tmp/kyra-tag    nothing on the reader
"""
import os

from pn532 import TagLost


class MockTag(object):
    """An NTAG213: 45 pages of 4 bytes; capability container E1 10 12 00 (144-byte data area)."""

    def __init__(self, uid=b"\x04\xa1\xb2\xc3\xd4\xe5\xf6", read_only=False, formatted=True, content=None, sak=0x00):
        self.uid = uid
        self.sak = sak  # 0x00: NTAG; 0x08 would be a MIFARE Classic 1K
        self.pages = [bytearray(4) for _ in range(45)]
        if formatted:
            self.pages[3] = bytearray([0xE1, 0x10, 0x12, 0x0F if read_only else 0x00])
            self.pages[4] = bytearray([0x03, 0x00, 0xFE, 0x00])  # an empty NDEF message, as tags come
        if content:
            for i in range(0, len(content), 4):
                self.pages[4 + i // 4] = bytearray(content[i:i + 4].ljust(4, b"\x00"))
        self.read_only = read_only
        self.writes = 0
        self.fail_after_writes = None  # lifted after this many page writes


class MockReader(object):
    def __init__(self, control_file=None):
        self.tag = None
        self.sak = None
        self.control_file = control_file
        self._control = None
        self.last_tag = None

    def setup(self):
        return "Simulated PN532"

    def place(self, tag):
        self.tag = tag
        self.last_tag = tag

    def remove(self):
        self.tag = None

    def _follow_control(self):
        if not self.control_file:
            return
        try:
            with open(self.control_file) as f:
                wanted = f.read().strip()
        except (IOError, OSError):
            wanted = "none"
        if wanted == self._control:
            return
        self._control = wanted
        if wanted == "blank":
            self.place(MockTag(uid=os.urandom(7)))
        elif wanted == "last" and self.last_tag is not None:
            self.place(self.last_tag)
        else:
            self.remove()

    def find_tag(self):
        self._follow_control()
        self.sak = self.tag.sak if self.tag else None
        return self.tag.uid if self.tag else None

    def read16(self, page):
        if not self.tag:
            raise TagLost("No tag")
        return b"".join(bytes(self.tag.pages[(page + i) % 45]) for i in range(4))

    def write4(self, page, data):
        tag = self.tag
        if not tag:
            raise TagLost("No tag")
        if tag.fail_after_writes is not None and tag.writes >= tag.fail_after_writes:
            self.tag = None
            raise TagLost("Tag lifted mid-write")
        if tag.read_only or page < 4:
            raise TagLost("Write refused")
        tag.pages[page] = bytearray(data)
        tag.writes += 1
