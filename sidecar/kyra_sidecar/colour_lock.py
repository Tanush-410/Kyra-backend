"""Fixes the camera's white balance and exposure while the mirror is in use.

A webcam left on auto re-balances for whatever fills the picture: a visitor in a red jumper turns the frame
cyan, one in black makes everything brighter. The lighting module (lighting.py) partly undoes that from the
room around them, but a fixed camera removes the problem at the source, and the screen-flash measurement
(flash.py) needs two frames taken with the same exposure.

So: the camera runs on auto while the room is empty, settles on the room's light, and its own choice is then
held (auto off, the values it chose set back). Every RELOCK_AFTER_S, again only when the room is empty and no
visit is waiting for a photo, it goes back to auto for a moment to follow daylight changing. Settings never
change while someone is in front of the mirror.

Not every camera or driver accepts this (DirectShow on Windows usually does; macOS AVFoundation does not). Each
step is checked by reading the setting back, and a camera that refuses simply stays on auto, as before.
"""

from __future__ import annotations

import logging
import sys

import cv2

log = logging.getLogger("kyra.camera")

# Right after locking, the picture's brightness should not move: a jump means the driver took the values back
# in different units. Checked between these times after the lock, and undone if it moved by more than this.
CHECK_AFTER_S = (0.5, 3.0)
MAX_BRIGHTNESS_JUMP = 0.35
# CAP_PROP_AUTO_EXPOSURE values differ per backend: V4L2 and Media Foundation use 0.25 (manual) / 0.75 (auto),
# DirectShow 0 / 1.
AUTO_EXPOSURE_VALUES = {"win32": (0.0, 1.0)}
DEFAULT_AUTO_EXPOSURE_VALUES = (0.25, 0.75)


class ColourLock:
    def __init__(self, *, enabled: bool = True, settle_s: float = 4.0, empty_s: float = 2.0,
                 relock_after_s: float = 900.0, platform: str = sys.platform):
        self.enabled = enabled
        self.settle_s = settle_s
        self.empty_s = empty_s
        self.relock_after_s = relock_after_s
        self.manual_exposure, self.auto_exposure = AUTO_EXPOSURE_VALUES.get(platform, DEFAULT_AUTO_EXPOSURE_VALUES)
        self.reset(0.0)

    def reset(self, now: float) -> None:
        """A newly opened camera starts on auto."""
        self.locked = False
        self.auto_since = now
        self.empty_since: float | None = None
        self.locked_at = 0.0
        self.supported = {"whiteBalance": None, "exposure": None}
        self.values: dict = {}
        self.brightness_at_lock: float | None = None
        self.checked = False

    def start(self, capture, now: float) -> None:
        self.reset(now)
        if self.enabled:
            self._auto(capture)

    def update(self, capture, now: float, *, empty: bool, busy: bool, brightness: float | None = None) -> str | None:
        """Called every frame. empty: nobody in front of the mirror; busy: a visit is waiting for its photo;
        brightness: the frame's mean level (0-255). Returns "locked", "unlocked" or "refused" when it changed
        something, else None."""
        if not self.enabled:
            return None
        if self.locked and not self.checked and brightness is not None and self.brightness_at_lock:
            since = now - self.locked_at
            if since >= CHECK_AFTER_S[1]:
                self.checked = True
            elif since >= CHECK_AFTER_S[0]:
                if abs(brightness - self.brightness_at_lock) > MAX_BRIGHTNESS_JUMP * self.brightness_at_lock:
                    log.warning("Camera picture changed when its colour was held (%.0f -> %.0f); back to auto",
                                self.brightness_at_lock, brightness)
                    self._auto(capture)
                    self.locked, self.supported = False, {"whiteBalance": False, "exposure": False}
                    self.auto_since = now + self.relock_after_s
                    return "refused"
        if not empty:
            self.empty_since = None
            return None
        self.empty_since = self.empty_since if self.empty_since is not None else now
        if now - self.empty_since < self.empty_s or busy:
            return None
        if not self.locked and now - self.auto_since >= self.settle_s:
            if not self._lock(capture, now):
                return None
            self.brightness_at_lock, self.checked = brightness, False
            return "locked"
        if self.locked and now - self.locked_at >= self.relock_after_s:
            self._auto(capture)
            self.locked, self.auto_since = False, now
            return "unlocked"
        return None

    def report(self) -> dict:
        return {"enabled": self.enabled, "locked": self.locked, "supported": dict(self.supported), **self.values}

    # ---- camera properties ----------------------------------------------------------------------

    def _auto(self, capture) -> None:
        capture.set(cv2.CAP_PROP_AUTO_WB, 1)
        capture.set(cv2.CAP_PROP_AUTO_EXPOSURE, self.auto_exposure)

    def _lock(self, capture, now: float) -> bool:
        """Holds what auto chose. True if at least one of white balance and exposure is now fixed."""
        temperature = capture.get(cv2.CAP_PROP_WB_TEMPERATURE)
        exposure = capture.get(cv2.CAP_PROP_EXPOSURE)

        wb_ok = False
        if temperature and temperature > 0 and capture.set(cv2.CAP_PROP_AUTO_WB, 0):
            capture.set(cv2.CAP_PROP_WB_TEMPERATURE, temperature)
            wb_ok = capture.get(cv2.CAP_PROP_AUTO_WB) == 0 and abs(capture.get(cv2.CAP_PROP_WB_TEMPERATURE) - temperature) <= 100
            if not wb_ok:
                capture.set(cv2.CAP_PROP_AUTO_WB, 1)

        exposure_ok = False
        if exposure and capture.set(cv2.CAP_PROP_AUTO_EXPOSURE, self.manual_exposure):
            capture.set(cv2.CAP_PROP_EXPOSURE, exposure)
            exposure_ok = abs(capture.get(cv2.CAP_PROP_EXPOSURE) - exposure) <= max(0.5, abs(exposure) * 0.1)
            if not exposure_ok:
                capture.set(cv2.CAP_PROP_AUTO_EXPOSURE, self.auto_exposure)

        first = self.supported["whiteBalance"] is None
        self.supported = {"whiteBalance": wb_ok, "exposure": exposure_ok}
        if wb_ok or exposure_ok:
            self.locked, self.locked_at = True, now
            self.values = {"wbTemperature": temperature if wb_ok else None, "exposure": exposure if exposure_ok else None}
            log.info("Camera colour held: white balance %s, exposure %s", temperature if wb_ok else "auto",
                     exposure if exposure_ok else "auto")
            return True
        # Refused: stay on auto, and don't ask again for a whole relock period.
        self.auto_since = now + self.relock_after_s
        if first:
            log.info("This camera keeps automatic white balance and exposure (it did not accept fixed values)")
        return False
