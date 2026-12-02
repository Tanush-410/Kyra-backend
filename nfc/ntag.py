"""Reading and writing a Kyra tag (NTAG213/215/216, NFC Forum Type 2) through any reader object.

inspect() says what a tag holds. write_url() writes a URL (one URI record, nothing else) to a blank tag,
then reads it back from the same tag: only an identical read-back counts as written. If anything goes wrong
the tag's original bytes are put back, so a failed write leaves nothing on it. A tag holding anything else
is never touched.
"""
import ndef

FIRST_DATA_PAGE = 4


class TagError(Exception):
    def __init__(self, code, message, restored=None):
        Exception.__init__(self, message)
        self.code = code
        self.restored = restored  # after a failed write: True if the tag was put back exactly as it was


class TagContent(object):
    """kind: 'blank' (formatted, nothing on it), 'url', 'other' (something else), 'unformatted', 'read_only'."""

    def __init__(self, kind, url=None, capacity=0):
        self.kind = kind
        self.url = url
        self.capacity = capacity

    def __repr__(self):
        return "TagContent(%s, %s, %d bytes)" % (self.kind, self.url, self.capacity)


def capability(reader):
    """(capacity in bytes, writable) from the capability container (page 3), or None if not NDEF-formatted."""
    cc = reader.read16(3)[:4]
    if cc[0] != 0xE1:
        return None
    return cc[2] * 8, (cc[3] & 0x0F) == 0x00  # write access: the low 4 bits, 0 = writable


def read_area(reader, capacity):
    """The data area from page 4, read only as far as the NDEF TLV goes."""
    area = b""
    page = FIRST_DATA_PAGE
    needed = 16
    while len(area) < min(needed, capacity):
        area += reader.read16(page)
        page += 4
        size = ndef.tlv_size_needed(area)
        needed = size if size is not None else (len(area) if ndef.TLV_TERMINATOR in area else capacity)
    return area[:capacity]


def inspect(reader):
    cc = capability(reader)
    if cc is None:
        return TagContent("unformatted")
    capacity, writable = cc
    try:
        message = ndef.ndef_message(read_area(reader, capacity))
    except ndef.NdefError:
        return TagContent("other", capacity=capacity)
    if not message:
        return TagContent("blank" if writable else "read_only", capacity=capacity)
    url = ndef.first_uri(message)
    return TagContent("url" if url else "other", url=url, capacity=capacity)


def write_url(reader, url, uid):
    """Writes url to the blank tag on the reader (uid), reads it back and checks it. Raises TagError."""
    content = inspect(reader)
    if content.kind == "unformatted":
        raise TagError("not_ndef_formatted", "The tag isn't NDEF-formatted")
    if content.kind == "read_only":
        raise TagError("read_only", "The tag is locked")
    if content.kind != "blank":
        raise TagError("tag_not_blank", "The tag already holds something: it's never overwritten")
    data = ndef.url_bytes(url)
    if len(data) > content.capacity:
        raise TagError("insufficient_capacity", "The URL needs %d bytes, the tag holds %d" % (len(data), content.capacity))
    data += b"\x00" * (-len(data) % 4)
    pages = [data[i:i + 4] for i in range(0, len(data), 4)]
    # The tag's bytes as they are now, to put back if anything goes wrong.
    original = b""
    while len(original) < len(data):
        original += reader.read16(FIRST_DATA_PAGE + len(original) // 4)
    before = [original[i:i + 4] for i in range(0, len(data), 4)]
    try:
        # First an empty NDEF message, then everything after page 4, then page 4 last: a tag lifted half way
        # through still reads as blank, never as a broken URL.
        reader.write4(FIRST_DATA_PAGE, bytes([ndef.TLV_NDEF, 0x00, ndef.TLV_TERMINATOR, 0x00]))
        for offset, page in enumerate(pages[1:], start=1):
            reader.write4(FIRST_DATA_PAGE + offset, page)
        reader.write4(FIRST_DATA_PAGE, pages[0])
        # Read back from the same tag.
        if reader.find_tag() != uid:
            raise TagError("tag_removed", "The tag left the reader before it could be checked")
        check = inspect(reader)
        if check.kind != "url" or check.url != url:
            raise TagError("verify_mismatch", "The tag didn't read back the same URL")
    except Exception as error:
        restored = restore(reader, uid, before)
        if isinstance(error, TagError):
            error.restored = restored
            raise
        raise TagError("reader", "%s (tag %s)" % (error, "put back as it was" if restored else "reads as blank"), restored)


def restore(reader, uid, before):
    """Puts back the bytes a failed write changed (empty message first). False if the tag is gone."""
    try:
        if reader.find_tag() != uid:
            return False
        reader.write4(FIRST_DATA_PAGE, bytes([ndef.TLV_NDEF, 0x00, ndef.TLV_TERMINATOR, 0x00]))
        for offset in range(len(before) - 1, -1, -1):  # page 4 (the start of the message) last
            reader.write4(FIRST_DATA_PAGE + offset, before[offset])
        return inspect(reader).kind == "blank"
    except Exception:
        return False
