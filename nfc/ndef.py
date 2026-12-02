"""NDEF for Kyra tags: one URI record in an NFC Forum Type 2 tag (NTAG213/215/216).

Pure functions, no hardware. A 130-character https://kyra.style/c/... URL becomes 130 bytes on the tag:
TLV 03 7F, record D1 01 7B 55, the https:// prefix code 04 and 122 characters, terminator FE. NTAG213, the
smallest common tag, holds 144.
"""

# NFC Forum URI prefix codes (URI RTD, table 3). The longest match is used when writing.
URI_PREFIXES = [
    "", "http://www.", "https://www.", "http://", "https://", "tel:", "mailto:",
    "ftp://anonymous:anonymous@", "ftp://ftp.", "ftps://", "sftp://", "smb://", "nfs://", "ftp://", "dav://",
    "news:", "telnet://", "imap:", "rtsp://", "urn:", "pop:", "sip:", "sips:", "tftp:", "btspp://",
    "btl2cap://", "btgoep://", "tcpobex://", "irdaobex://", "file://", "urn:epc:id:", "urn:epc:tag:",
    "urn:epc:pat:", "urn:epc:raw:", "urn:epc:", "urn:nfc:",
]

TLV_NULL = 0x00
TLV_NDEF = 0x03
TLV_TERMINATOR = 0xFE


class NdefError(ValueError):
    pass


def uri_record(url):
    """One NDEF record of type U (well known) holding url."""
    data = url.encode("utf-8")
    code = 0
    for index, prefix in enumerate(URI_PREFIXES):
        if prefix and url.startswith(prefix) and len(prefix) > len(URI_PREFIXES[code]):
            code = index
    payload = bytes([code]) + data[len(URI_PREFIXES[code].encode("utf-8")):]
    if len(payload) <= 255:
        # MB ME SR, TNF 1 (well known); type length 1; payload length (1 byte); type "U"
        return bytes([0xD1, 0x01, len(payload)]) + b"U" + payload
    return bytes([0xC1, 0x01]) + len(payload).to_bytes(4, "big") + b"U" + payload


def tlv_for(message):
    """The bytes written from page 4: the NDEF TLV holding message, then the terminator."""
    if len(message) < 0xFF:
        return bytes([TLV_NDEF, len(message)]) + message + bytes([TLV_TERMINATOR])
    return bytes([TLV_NDEF, 0xFF]) + len(message).to_bytes(2, "big") + message + bytes([TLV_TERMINATOR])


def url_bytes(url):
    """What writing url puts on the tag (its size is what must fit)."""
    return tlv_for(uri_record(url))


def ndef_message(area):
    """The NDEF message in a tag's data area (bytes from page 4).

    Returns None when there is no NDEF TLV, b"" for an empty one (a blank, formatted tag), else the message.
    Lock control (01), memory control (02) and proprietary (FD) TLVs are skipped.
    """
    i = 0
    while i < len(area):
        kind = area[i]
        if kind == TLV_NULL:
            i += 1
            continue
        if kind == TLV_TERMINATOR:
            return None
        if i + 1 >= len(area):
            raise NdefError("TLV cut short")
        length = area[i + 1]
        start = i + 2
        if length == 0xFF:
            if i + 3 >= len(area):
                raise NdefError("TLV cut short")
            length = int.from_bytes(area[i + 2:i + 4], "big")
            start = i + 4
        if kind == TLV_NDEF:
            if start + length > len(area):
                raise NdefError("NDEF message longer than the data read")
            return bytes(area[start:start + length])
        i = start + length
    return None


def tlv_size_needed(area_head):
    """From the first bytes of the data area: how many bytes to read to hold the whole NDEF TLV (or None)."""
    i = 0
    while i < len(area_head):
        kind = area_head[i]
        if kind == TLV_NULL:
            i += 1
            continue
        if kind == TLV_TERMINATOR or i + 1 >= len(area_head):
            return None
        length = area_head[i + 1]
        start = i + 2
        if length == 0xFF:
            if i + 3 >= len(area_head):
                return None
            length = int.from_bytes(area_head[i + 2:i + 4], "big")
            start = i + 4
        if kind == TLV_NDEF:
            return start + length + 1
        i = start + length
    return None


def first_uri(message):
    """The URL in the message's first record if it is a URI record, else None."""
    if len(message) < 3:
        return None
    header = message[0]
    tnf = header & 0x07
    short = bool(header & 0x10)
    has_id = bool(header & 0x08)
    type_length = message[1]
    i = 2
    if short:
        payload_length = message[i]
        i += 1
    else:
        if len(message) < i + 4:
            return None
        payload_length = int.from_bytes(message[i:i + 4], "big")
        i += 4
    id_length = 0
    if has_id:
        id_length = message[i]
        i += 1
    record_type = message[i:i + type_length]
    i += type_length + id_length
    payload = message[i:i + payload_length]
    if tnf != 0x01 or record_type != b"U" or len(payload) != payload_length or not payload:
        return None
    code = payload[0]
    if code >= len(URI_PREFIXES):
        return None
    try:
        return URI_PREFIXES[code] + payload[1:].decode("utf-8")
    except UnicodeDecodeError:
        return None
