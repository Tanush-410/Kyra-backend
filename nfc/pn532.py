"""PN532 for Kyra tags, over I2C (the default) or UART: just what NTAG tags need.

I2C, wired to the Jetson's 40-pin header (the PN532's switches set to I2C: Elechouse V3 switch 1 ON,
switch 2 OFF; Adafruit SEL0 ON, SEL1 OFF):
    PN532 VCC -> pin 1 (3.3 V)    PN532 SDA -> pin 3    PN532 SCL -> pin 5    PN532 GND -> pin 6
Pins 3/5 are I2C bus 8 on an AGX Xavier (/dev/i2c-8; bus 1 on a Raspberry Pi). NFC_I2C_BUS picks the bus;
unset, every /dev/i2c-* is tried for the PN532 at address 0x24. Standard library only (Linux i2c-dev).

UART (NFC_INTERFACE=uart): a USB-to-serial adapter (/dev/ttyUSB0) or a board's UART, switches both OFF.
Needs pyserial.

Any reader object with setup(), find_tag(), read16(page) and write4(page, data) works with ntag.py; see
mock.py for the simulated one used in tests. Runs on Python 3.6 and up (any JetPack).
"""
import glob
import os
import time

ACK = bytes([0x00, 0x00, 0xFF, 0x00, 0xFF, 0x00])
HOST_TO_PN532 = 0xD4
PN532_TO_HOST = 0xD5
I2C_ADDRESS = 0x24
I2C_SLAVE = 0x0703  # Linux i2c-dev ioctl: talk to this address

CMD_GET_FIRMWARE = 0x02
CMD_SAM_CONFIGURATION = 0x14
CMD_RF_CONFIGURATION = 0x32
CMD_IN_DATA_EXCHANGE = 0x40
CMD_IN_LIST_PASSIVE_TARGET = 0x4A

NTAG_READ = 0x30
NTAG_WRITE = 0xA2


class ReaderError(IOError):
    pass


class TagLost(ReaderError):
    """The tag left the field (or didn't answer) during a read or write."""


def frame(data):
    """A PN532 normal information frame around data (TFI, command, parameters)."""
    length = len(data)
    return bytes([0x00, 0x00, 0xFF, length, (-length) & 0xFF]) + bytes(data) + bytes([(-sum(data)) & 0xFF, 0x00])


def parse_frame(buffer):
    """The data of the first frame in buffer (bytes after 00 FF), None for an ACK. Raises ReaderError."""
    start = buffer.find(b"\x00\xff")
    if start < 0 or len(buffer) < start + 4:
        raise ReaderError("No frame from the PN532")
    length, checksum = buffer[start + 2], buffer[start + 3]
    if length == 0x00 and checksum == 0xFF:
        return None
    if (length + checksum) & 0xFF:
        raise ReaderError("Bad length checksum from the PN532")
    data = buffer[start + 4:start + 4 + length]
    if len(data) < length or len(buffer) < start + 5 + length:
        raise ReaderError("Short frame from the PN532")
    if (sum(data) + buffer[start + 4 + length]) & 0xFF:
        raise ReaderError("Bad data checksum from the PN532")
    return bytes(data)


# SAK values of common ISO 14443A tags. Only 0x00 (NFC Forum Type 2: NTAG213/215/216, Ultralight) is
# what Kyra tags use: phones (iPhone included) read the link on those by themselves.
TAG_KINDS = {0x00: "NTAG / Ultralight", 0x08: "MIFARE Classic 1K", 0x09: "MIFARE Mini", 0x18: "MIFARE Classic 4K",
             0x10: "MIFARE Plus", 0x11: "MIFARE Plus", 0x20: "DESFire / ISO-DEP", 0x28: "MIFARE Classic (emulated)"}


def tag_kind(sak):
    """A name for a tag's SAK, e.g. 'MIFARE Classic 1K (SAK 0x08)'."""
    return "%s (SAK 0x%02x)" % (TAG_KINDS.get(sak, "an unknown tag type"), sak)


def check_answer(data, command):
    if data is None or len(data) < 2 or data[0] != PN532_TO_HOST or data[1] != command + 1:
        raise ReaderError("Unexpected answer from the PN532")
    return data[2:]


class PN532(object):
    """The commands, whatever the connection. Subclasses provide call() and wake()."""

    name = "PN532"

    def call(self, command, params=b"", timeout=1.0):
        raise NotImplementedError

    def wake(self):
        pass

    def setup(self):
        """Wakes the PN532, turns its SAM off (normal mode), and makes tag searches return quickly."""
        self.wake()
        self.call(CMD_SAM_CONFIGURATION, [0x01, 0x14, 0x01])
        # MxRtyATR, MxRtyPSL, MxRtyPassiveActivation: a search tries a couple of times, then says "none".
        self.call(CMD_RF_CONFIGURATION, [0x05, 0xFF, 0x01, 0x02])
        return "%s over %s" % (self.firmware(), self.name)

    def firmware(self):
        ic, version, revision, _support = self.call(CMD_GET_FIRMWARE)[:4]
        return "PN5%02x firmware %d.%d" % (ic, version, revision)

    sak = None  # the last tag's SAK (SEL_RES): what kind of tag it is

    def find_tag(self):
        """The UID (bytes) of an ISO 14443A tag in the field, or None. Keeps its SAK in self.sak."""
        answer = self.call(CMD_IN_LIST_PASSIVE_TARGET, [0x01, 0x00], timeout=1.0)
        if not answer or answer[0] == 0:
            return None
        # NbTg, Tg, SENS_RES (2), SEL_RES, NFCIDLength, NFCID
        self.sak = answer[4]
        uid_length = answer[5]
        return bytes(answer[6:6 + uid_length])

    def _exchange(self, data):
        answer = self.call(CMD_IN_DATA_EXCHANGE, [0x01] + list(data), timeout=1.0)
        if not answer or answer[0] & 0x3F:
            raise TagLost("Tag didn't answer (status 0x%02x)" % (answer[0] if answer else 0xFF))
        return answer[1:]

    def read16(self, page):
        """16 bytes: pages page..page+3."""
        data = self._exchange([NTAG_READ, page])
        if len(data) < 16:
            raise TagLost("Short read")
        return bytes(data[:16])

    def write4(self, page, data):
        if len(data) != 4:
            raise ValueError("A page is 4 bytes")
        self._exchange([NTAG_WRITE, page] + list(data))


# ---- I2C ---------------------------------------------------------------------------------------------------
class I2CDevice(object):
    """Raw I2C reads and writes to one address through Linux's /dev/i2c-<bus>."""

    def __init__(self, bus, address=I2C_ADDRESS):
        import fcntl

        self.path = "/dev/i2c-%d" % bus
        self.fd = os.open(self.path, os.O_RDWR)
        fcntl.ioctl(self.fd, I2C_SLAVE, address)

    def read(self, count):
        return os.read(self.fd, count)

    def write(self, data):
        os.write(self.fd, bytes(data))

    def close(self):
        os.close(self.fd)


def find_i2c_bus(address=I2C_ADDRESS):
    """The first /dev/i2c-* bus where something answers at address (the PN532), or None."""
    buses = sorted(int(p.rsplit("-", 1)[1]) for p in glob.glob("/dev/i2c-*") if p.rsplit("-", 1)[1].isdigit())
    for bus in buses:
        try:
            device = I2CDevice(bus, address)
        except (IOError, OSError):
            continue
        try:
            device.read(1)
            return bus
        except (IOError, OSError):
            pass
        finally:
            device.close()
    return None


class PN532I2C(PN532):
    # Each I2C read starts with a status byte: bit 0 set when the PN532 has an answer ready.
    READ_SIZE = 64

    def __init__(self, bus=None, device=None):
        if device is None:
            if bus is None:
                bus = find_i2c_bus()
                if bus is None:
                    raise ReaderError("No PN532 at address 0x24 on any I2C bus (check the wiring and the I2C switches)")
            device = I2CDevice(bus)
        self.device = device
        self.name = "I2C (%s)" % getattr(device, "path", "bus %s" % bus)

    def wake(self):
        # The PN532 can miss the first transfer while it wakes up: retried.
        for _ in range(3):
            try:
                self.device.write(b"\x00")
                break
            except (IOError, OSError):
                time.sleep(0.05)
        time.sleep(0.05)

    def _wait_ready(self, deadline):
        while True:
            try:
                if self.device.read(1)[0] & 0x01:
                    return
            except (IOError, OSError, IndexError):
                pass
            if time.time() > deadline:
                raise ReaderError("PN532 didn't answer over I2C")
            time.sleep(0.005)

    def _read(self, count, deadline):
        self._wait_ready(deadline)
        try:
            data = self.device.read(count + 1)
        except (IOError, OSError) as error:
            raise ReaderError("I2C read failed: %s" % error)
        return data[1:]  # without the status byte

    def call(self, command, params=b"", timeout=1.0):
        try:
            self.device.write(frame(bytes([HOST_TO_PN532, command]) + bytes(params)))
        except (IOError, OSError) as error:
            raise ReaderError("I2C write failed: %s" % error)
        deadline = time.time() + timeout
        if parse_frame(self._read(len(ACK), deadline)) is not None:
            raise ReaderError("PN532 didn't acknowledge")
        return check_answer(parse_frame(self._read(self.READ_SIZE, deadline)), command)


# ---- UART --------------------------------------------------------------------------------------------------
class PN532Uart(PN532):
    def __init__(self, port, baudrate=115200, serial_port=None):
        if serial_port is None:
            import serial  # pyserial

            serial_port = serial.Serial(port, baudrate, timeout=0.02)
        self.serial = serial_port
        self.port = port
        self.name = "UART (%s)" % port

    def wake(self):
        self.serial.write(b"\x55\x55" + b"\x00" * 14)  # HSU wake-up
        time.sleep(0.05)

    def _read_exact(self, count, deadline):
        out = b""
        while len(out) < count:
            if time.time() > deadline:
                raise ReaderError("PN532 didn't answer")
            out += self.serial.read(count - len(out))
        return out

    def _read_frame(self, deadline):
        # Skip to the start code 00 FF.
        previous = None
        while True:
            byte = self._read_exact(1, deadline)[0]
            if previous == 0x00 and byte == 0xFF:
                break
            previous = byte
        length, checksum = self._read_exact(2, deadline)
        if length == 0x00 and checksum == 0xFF:
            self._read_exact(1, deadline)  # postamble
            return None  # an ACK
        if (length + checksum) & 0xFF:
            raise ReaderError("Bad length checksum from the PN532")
        data = self._read_exact(length, deadline)
        dcs, _post = self._read_exact(2, deadline)
        if (sum(data) + dcs) & 0xFF:
            raise ReaderError("Bad data checksum from the PN532")
        return data

    def call(self, command, params=b"", timeout=1.0):
        """Sends a command and returns the response's parameters (after D5 and command+1)."""
        self.serial.reset_input_buffer()
        self.serial.write(frame(bytes([HOST_TO_PN532, command]) + bytes(params)))
        deadline = time.time() + timeout
        if self._read_frame(deadline) is not None:
            raise ReaderError("PN532 didn't acknowledge")
        return check_answer(self._read_frame(deadline), command)
