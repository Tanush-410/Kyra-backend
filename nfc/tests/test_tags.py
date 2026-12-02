"""Kyra tag reader: NDEF, the PN532 driver (byte for byte, against a simulated PN532), tag writing, the loop."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

import ndef  # noqa: E402
import ntag  # noqa: E402
import pn532  # noqa: E402
from main import Service  # noqa: E402
from mock import MockReader, MockTag  # noqa: E402

ID = ("aZ09" * 28)[:109]
URL = "https://kyra.style/c/" + ID


# ---- NDEF -----------------------------------------------------------------------------------------------
def test_a_130_character_kyra_url_takes_130_bytes_and_fits_an_ntag213():
    assert len(URL) == 130
    data = ndef.url_bytes(URL)
    assert len(data) == 130 <= 144
    assert data[:6] == bytes([0x03, 0x7F, 0xD1, 0x01, 0x7B, 0x55])
    assert data[6] == 0x04  # https://
    assert data[-1] == 0xFE
    assert ndef.first_uri(ndef.ndef_message(data)) == URL


def test_ndef_reading_cases():
    assert ndef.ndef_message(bytes([0x03, 0x00, 0xFE])) == b""  # blank
    assert ndef.ndef_message(bytes(16)) is None  # all NULL TLVs: no message
    lock = bytes([0x01, 0x03, 0xA0, 0x0C, 0x34])
    assert ndef.first_uri(ndef.ndef_message(lock + ndef.url_bytes("https://www.example.com/x"))) == "https://www.example.com/x"
    assert ndef.first_uri(ndef.uri_record("https://www.example.com/")) == "https://www.example.com/"
    long_url = "https://kyra.style/c/" + "x" * 300
    assert ndef.first_uri(ndef.ndef_message(ndef.url_bytes(long_url))) == long_url
    text_record = bytes([0xD1, 0x01, 0x03, 0x54, 0x02, 0x65, 0x6E])  # a Text record, not a URI
    assert ndef.first_uri(text_record) is None


# ---- the PN532 driver, against a simulated PN532 on a fake serial port ----------------------------------
class FakePN532Serial(object):
    """Speaks the PN532's HSU frames: ACK then the answer, for the commands the driver uses."""

    def __init__(self, reader):
        self.reader = reader  # a MockReader: the tag in the field
        self.out = b""
        self.commands = []

    def reset_input_buffer(self):
        self.out = b""

    def read(self, count):
        chunk, self.out = self.out[:count], self.out[count:]
        return chunk

    def write(self, data):
        start = data.find(b"\x00\xff")
        if start < 0 or data[start + 2:start + 4] == b"\x00\xff":
            return  # the wake-up preamble
        length, lcs = data[start + 2], data[start + 3]
        assert (length + lcs) & 0xFF == 0, "length checksum"
        body = data[start + 4:start + 4 + length]
        assert (sum(body) + data[start + 4 + length]) & 0xFF == 0, "data checksum"
        assert body[0] == 0xD4
        command, params = body[1], body[2:]
        self.commands.append(command)
        self.out += pn532.ACK + pn532.frame(bytes([0xD5, command + 1]) + self.answer(command, params))

    def answer(self, command, params):
        if command == pn532.CMD_GET_FIRMWARE:
            return bytes([0x32, 0x01, 0x06, 0x07])
        if command in (pn532.CMD_SAM_CONFIGURATION, pn532.CMD_RF_CONFIGURATION):
            return b""
        if command == pn532.CMD_IN_LIST_PASSIVE_TARGET:
            uid = self.reader.find_tag()
            if uid is None:
                return bytes([0x00])
            return bytes([0x01, 0x01, 0x00, 0x44, self.reader.sak or 0x00, len(uid)]) + uid
        if command == pn532.CMD_IN_DATA_EXCHANGE:
            op, page = params[1], params[2]
            try:
                if op == pn532.NTAG_READ:
                    return bytes([0x00]) + self.reader.read16(page)
                self.reader.write4(page, bytes(params[3:7]))
                return bytes([0x00])
            except pn532.TagLost:
                return bytes([0x01])  # timeout: the tag didn't answer
        raise AssertionError("unexpected command 0x%02x" % command)


def test_the_pn532_driver_reads_and_writes_a_tag_byte_for_byte():
    field = MockReader()
    serial = FakePN532Serial(field)
    reader = pn532.PN532Uart("/dev/null", serial_port=serial)
    assert reader.setup() == "PN532 firmware 1.6 over UART (/dev/null)"
    assert reader.find_tag() is None
    tag = MockTag()
    field.place(tag)
    assert reader.find_tag() == tag.uid
    ntag.write_url(reader, URL, tag.uid)
    assert ntag.inspect(reader).url == URL
    assert pn532.CMD_IN_DATA_EXCHANGE in serial.commands
    field.remove()
    try:
        reader.read16(4)
        raise AssertionError("expected TagLost")
    except pn532.TagLost:
        pass


class FakePN532I2C(object):
    """The PN532 on I2C: every read starts with a status byte (1 = an answer is ready), then the frame."""

    def __init__(self, reader):
        self.chip = FakePN532Serial(reader)  # the same command handling as over UART
        self.pending = []
        self.path = "/dev/i2c-8"

    def write(self, data):
        if data == b"\x00":
            return  # wake-up
        self.chip.write(data)
        out = self.chip.out
        self.chip.out = b""
        self.pending = [out[:len(pn532.ACK)], out[len(pn532.ACK):]]

    def read(self, count):
        if count == 1:
            return bytes([0x01 if self.pending else 0x00])
        chunk = self.pending.pop(0) if self.pending else b""
        return (bytes([0x01]) + chunk + bytes(count))[:count]  # padded, like the chip


def test_the_pn532_over_i2c_reads_and_writes_a_tag_byte_for_byte():
    field = MockReader()
    device = FakePN532I2C(field)
    reader = pn532.PN532I2C(device=device)
    assert reader.setup() == "PN532 firmware 1.6 over I2C (/dev/i2c-8)"
    assert reader.find_tag() is None
    tag = MockTag()
    field.place(tag)
    assert reader.find_tag() == tag.uid
    ntag.write_url(reader, URL, tag.uid)
    assert ntag.inspect(reader).url == URL


def test_frames_with_bad_checksums_are_refused():
    good = pn532.frame(bytes([0xD5, 0x03, 0x32, 0x01, 0x06, 0x07]))
    assert pn532.parse_frame(b"\x00" + good) == bytes([0xD5, 0x03, 0x32, 0x01, 0x06, 0x07])
    assert pn532.parse_frame(pn532.ACK) is None
    broken = bytearray(good)
    broken[-2] ^= 0xFF
    for bad in (bytes(broken), good[:6]):
        try:
            pn532.parse_frame(bad)
            raise AssertionError("expected ReaderError")
        except pn532.ReaderError:
            pass


# ---- writing ---------------------------------------------------------------------------------------------
def placed(tag):
    reader = MockReader()
    reader.place(tag)
    return reader


def test_a_blank_tag_is_written_and_read_back():
    tag = MockTag()
    reader = placed(tag)
    assert ntag.inspect(reader).kind == "blank"
    ntag.write_url(reader, URL, tag.uid)
    content = ntag.inspect(reader)
    assert (content.kind, content.url, content.capacity) == ("url", URL, 144)


def expect_refusal(tag, code, url=URL):
    try:
        ntag.write_url(placed(tag), url, tag.uid)
    except ntag.TagError as error:
        assert error.code == code, error.code
        return
    raise AssertionError("expected " + code)


def test_tags_that_are_not_blank_or_not_writable_are_never_overwritten():
    expect_refusal(MockTag(content=ndef.url_bytes("https://example.com/my-bus-pass")), "tag_not_blank")
    expect_refusal(MockTag(read_only=True), "read_only")
    expect_refusal(MockTag(formatted=False), "not_ndef_formatted")
    expect_refusal(MockTag(), "insufficient_capacity", url="https://kyra.style/c/" + "x" * 200)


def test_a_tag_lifted_mid_write_still_reads_blank_so_it_can_be_tapped_again():
    tag = MockTag()
    tag.fail_after_writes = 5
    reader = placed(tag)
    try:
        ntag.write_url(reader, URL, tag.uid)
        raise AssertionError("expected TagError")
    except ntag.TagError as error:
        assert error.code == "reader" and error.restored is False  # lifted: it couldn't be put back
    reader.place(tag)
    assert ntag.inspect(reader).kind == "blank"
    tag.fail_after_writes = None
    ntag.write_url(reader, URL, tag.uid)
    assert ntag.inspect(reader).url == URL


# ---- the loop, with a fake backend -----------------------------------------------------------------------
class FakeBackend(object):
    def __init__(self, armed=True):
        self.armed = armed
        self.calls = []

    def ping(self):
        self.calls.append("ping")

    def claim(self, uid):
        self.calls.append("claim")
        return {"id": ID, "url": URL} if self.armed else None

    def written(self, session_id, uid):
        self.calls.append("written")
        self.armed = False

    def scan(self, url, uid):
        self.calls.append("scan")
        return "opened"

    def report(self, event, uid, code=None, message=None):
        self.calls.append(event + ":" + str(code))


def test_the_loop_writes_a_blank_tag_once_then_a_re_tap_opens_its_page():
    reader = MockReader()
    backend = FakeBackend()
    service = Service(reader, backend)
    assert service.step() is None  # nothing on the reader
    tag = MockTag()
    reader.place(tag)
    assert service.step() == "written"
    assert service.step() is None, "left on the reader: handled once"
    reader.remove()
    service.step()
    reader.place(tag)
    assert service.step() == "scan:opened"
    assert backend.calls.count("written") == 1


def test_a_blank_tag_with_no_completed_visit_or_a_foreign_tag_is_left_alone():
    reader = MockReader()
    service = Service(reader, FakeBackend(armed=False))
    reader.place(MockTag())
    assert service.step() == "idle"
    reader.remove()
    service.step()
    reader.place(MockTag(content=ndef.url_bytes("https://example.com/c/" + ID)))
    assert service.step() == "ignored:url"


def test_a_failed_write_is_retried_by_placing_the_tag_again():
    reader = MockReader()
    backend = FakeBackend()
    service = Service(reader, backend)
    tag = MockTag()
    tag.fail_after_writes = 3
    reader.place(tag)
    assert service.step() == "failed:reader"
    assert "failed:reader" in backend.calls, "the mirror's log hears about it"
    tag.fail_after_writes = None
    reader.place(tag)
    service.last_uid = None  # lifted and placed again
    assert service.step() == "written"


def test_the_mock_reader_follows_its_control_file(tmp_path):
    control = tmp_path / "kyra-tag"
    reader = MockReader(control_file=str(control))
    assert reader.find_tag() is None
    control.write_text("blank\n")
    first = reader.find_tag()
    assert first is not None
    control.write_text("none\n")
    assert reader.find_tag() is None
    control.write_text("last\n")
    assert reader.find_tag() == first


def test_the_reader_token_comes_from_the_setting_or_the_backends_secrets_file(tmp_path):
    from main import reader_token

    assert reader_token({"NFC_DEVICE_TOKEN": "abc"}) == "abc"
    secrets = tmp_path / "secrets.json"
    secrets.write_text('{"apiToken": "kiosk", "nfcDeviceToken": "reader"}')
    assert reader_token({"NFC_DEVICE_TOKEN": "", "NFC_TOKEN_FILE": str(secrets)}) == "reader"
    assert reader_token({"NFC_TOKEN_FILE": str(tmp_path / "missing.json")}, wait=False) == ""


class FlakyWrites(MockReader):
    """A reader whose 3rd page write fails once, with the tag still on it (a bad contact)."""

    def __init__(self):
        MockReader.__init__(self)
        self.page_writes = 0

    def write4(self, page, data):
        self.page_writes += 1
        if self.page_writes == 3:
            raise pn532.TagLost("write failed")
        MockReader.write4(self, page, data)


def test_a_failed_write_with_the_tag_still_there_puts_back_exactly_what_was_on_it():
    tag = MockTag()
    before = [bytes(p) for p in tag.pages]
    reader = FlakyWrites()
    reader.place(tag)
    try:
        ntag.write_url(reader, URL, tag.uid)
        raise AssertionError("expected TagError")
    except ntag.TagError as error:
        assert error.restored is True
    assert [bytes(p) for p in tag.pages] == before, "nothing left on the tag"


def test_only_one_uri_record_is_written_and_a_non_blank_tag_is_reported():
    tag = MockTag()
    ntag.write_url(placed(tag), URL, tag.uid)
    message = ndef.ndef_message(b"".join(bytes(p) for p in tag.pages[4:]))
    assert message[0] & 0x40, "ME: the first record is the last (only) one"
    assert message == ndef.uri_record(URL)
    reader = MockReader()
    backend = FakeBackend()
    reader.place(MockTag(content=ndef.url_bytes("https://example.com/pass")))
    assert Service(reader, backend).step() == "ignored:url"
    assert "ignored:tag_not_blank" in backend.calls


def test_a_mifare_classic_card_is_named_and_left_alone():
    reader = MockReader()
    backend = FakeBackend()
    reader.place(MockTag(uid=b"\x81\xb4\x12\x34", sak=0x08))
    assert Service(reader, backend).step() == "ignored:unsupported"
    assert "ignored:unsupported_tag" in backend.calls
    assert "claim" not in backend.calls, "nothing is asked for, nothing written"
    assert pn532.tag_kind(0x08) == "MIFARE Classic 1K (SAK 0x08)"


def test_the_pn532_driver_reads_the_tags_sak():
    field = MockReader()
    reader = pn532.PN532Uart("/dev/null", serial_port=FakePN532Serial(field))
    reader.setup()
    field.place(MockTag(uid=b"\x81\xb4\x12\x34", sak=0x08))
    assert reader.find_tag() == b"\x81\xb4\x12\x34"
    assert reader.sak == 0x08
