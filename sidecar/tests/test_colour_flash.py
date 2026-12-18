"""Camera colour lock (colour_lock.py) and the screen flash (flash.py)."""

import cv2
import numpy as np
import pytest

from kyra_sidecar import flash, undertone_adapter
from kyra_sidecar.colour_lock import ColourLock
from tests.scene import mondrian, photograph, visitor

CONFIG = undertone_adapter.make_config(None, calibrated_white_balance=False)


class FakeCapture:
    """A camera's properties. accepts: which properties it lets the program set."""

    def __init__(self, accepts=("auto_wb", "wb", "auto_exposure", "exposure")):
        self.accepts = set(accepts)
        self.props = {cv2.CAP_PROP_AUTO_WB: 1.0, cv2.CAP_PROP_WB_TEMPERATURE: 4600.0,
                      cv2.CAP_PROP_AUTO_EXPOSURE: 0.75, cv2.CAP_PROP_EXPOSURE: -6.0}
        self.names = {cv2.CAP_PROP_AUTO_WB: "auto_wb", cv2.CAP_PROP_WB_TEMPERATURE: "wb",
                      cv2.CAP_PROP_AUTO_EXPOSURE: "auto_exposure", cv2.CAP_PROP_EXPOSURE: "exposure"}

    def set(self, prop, value):
        if self.names[prop] not in self.accepts:
            return False
        self.props[prop] = float(value)
        return True

    def get(self, prop):
        return self.props[prop]


def lock_for(platform="win32"):
    return ColourLock(settle_s=4, empty_s=2, relock_after_s=900, platform=platform)


def test_the_camera_colour_is_held_only_once_settled_on_an_empty_room():
    camera, lock = FakeCapture(), lock_for()
    lock.start(camera, 0.0)
    assert camera.props[cv2.CAP_PROP_AUTO_WB] == 1 and camera.props[cv2.CAP_PROP_AUTO_EXPOSURE] == 1.0
    assert lock.update(camera, 5.0, empty=False, busy=False) is None, "never while someone is there"
    assert lock.update(camera, 6.0, empty=True, busy=False) is None, "the room must be empty for a moment"
    assert lock.update(camera, 9.0, empty=True, busy=True) is None, "not while a visit waits for its photo"
    assert lock.update(camera, 9.5, empty=True, busy=False, brightness=100) == "locked"
    assert camera.props[cv2.CAP_PROP_AUTO_WB] == 0 and camera.props[cv2.CAP_PROP_WB_TEMPERATURE] == 4600
    assert camera.props[cv2.CAP_PROP_AUTO_EXPOSURE] == 0.0, "DirectShow's manual value"
    assert lock.report()["supported"] == {"whiteBalance": True, "exposure": True}
    # Held through a visit; re-settled on auto only after the relock period, again with the room empty.
    assert lock.update(camera, 500.0, empty=False, busy=False) is None
    assert lock.update(camera, 920.0, empty=False, busy=False) is None
    assert lock.update(camera, 925.0, empty=True, busy=False) is None
    assert lock.update(camera, 927.5, empty=True, busy=False) == "unlocked"
    assert camera.props[cv2.CAP_PROP_AUTO_WB] == 1
    assert lock.update(camera, 932.0, empty=True, busy=False) == "locked"


def test_a_camera_that_refuses_fixed_values_stays_on_auto():
    camera, lock = FakeCapture(accepts=()), lock_for(platform="darwin")
    lock.start(camera, 0.0)
    assert lock.update(camera, 2.0, empty=True, busy=False) is None
    assert lock.update(camera, 5.0, empty=True, busy=False) is None
    assert not lock.locked and lock.report()["supported"] == {"whiteBalance": False, "exposure": False}
    # Only exposure accepted: that much is held (V4L2/Media Foundation manual value).
    camera, lock = FakeCapture(accepts=("auto_exposure", "exposure")), lock_for(platform="linux")
    lock.start(camera, 0.0)
    lock.update(camera, 2.0, empty=True, busy=False)
    assert lock.update(camera, 5.0, empty=True, busy=False) == "locked"
    assert lock.report()["supported"] == {"whiteBalance": False, "exposure": True}
    assert camera.props[cv2.CAP_PROP_AUTO_EXPOSURE] == 0.25


def test_a_picture_that_jumps_when_held_goes_back_to_auto():
    camera, lock = FakeCapture(), lock_for()
    lock.start(camera, 0.0)
    lock.update(camera, 2.0, empty=True, busy=False, brightness=100)
    assert lock.update(camera, 5.0, empty=True, busy=False, brightness=100) == "locked"
    assert lock.update(camera, 6.0, empty=True, busy=False, brightness=30) == "refused"
    assert not lock.locked and camera.props[cv2.CAP_PROP_AUTO_WB] == 1
    camera, lock = FakeCapture(), lock_for()
    lock.start(camera, 0.0)
    lock.update(camera, 2.0, empty=True, busy=False, brightness=100)
    lock.update(camera, 5.0, empty=True, busy=False, brightness=100)
    assert lock.update(camera, 6.0, empty=True, busy=False, brightness=104) is None and lock.locked


def test_the_flash_asks_for_dark_then_light_and_waits_for_the_screen():
    sequence, frame, face = flash.ScreenFlash(settle_s=0.4, frames=2, timeout_s=3), np.zeros((4, 4, 3), np.uint8), np.zeros((478, 2))
    assert sequence.start(0.0) == {"type": "flash", "phase": "dark"}
    assert sequence.step(frame, face, 0.2) == ("wait", None), "the kiosk is still repainting"
    assert sequence.step(frame, None, 0.5) == ("wait", None), "no face: not counted"
    assert sequence.step(frame, face, 0.5) == ("wait", None)
    assert sequence.step(frame, face, 0.6) == ("wait", {"type": "flash", "phase": "light"})
    assert sequence.step(frame, face, 0.8) == ("wait", None)
    sequence.step(frame, face, 1.1)
    assert sequence.step(frame, face, 1.2) == ("done", {"type": "flash", "phase": "off"})
    assert len(sequence.collected["dark"]) == 2 and len(sequence.collected["light"]) == 2
    stuck = flash.ScreenFlash(settle_s=0.4, frames=2, timeout_s=3)
    stuck.start(0.0)
    assert stuck.step(frame, None, 3.5) == ("abort", {"type": "flash", "phase": "off"})


def test_the_flash_keeps_the_frames_that_match_their_phase():
    sequence = flash.ScreenFlash(frames=3)
    level = lambda v: np.full((16, 16, 3), v, np.uint8)
    sequence.collected = {"dark": [level(40), level(120), level(42)], "light": [level(60), level(130), level(128)]}
    dark, light = sequence.frames_by_level()
    assert [int(f.mean()) for f in dark] == [40, 42] and [int(f.mean()) for f in light] == [130, 128]


@pytest.mark.parametrize("room_light", [(1.3, 1.0, 0.68), (0.88, 1.06, 0.9)], ids=["warm bulbs", "green-tinted"])
def test_the_screens_light_alone_reads_the_true_undertone(room_light):
    rng = np.random.default_rng(3)
    room = mondrian(rng, mean_tint=(1.3, 1.1, 0.7))  # a beige wall, to fool the background estimate
    skin = (62, 13, 24)
    reflectance, landmarks, _ = visitor(room, skin)
    ambient = np.array(room_light) * 0.45
    screen = np.array([1.0, 1.0, 1.0]) * 0.4
    dark = [photograph(reflectance, ambient, seed=s) for s in range(3)]
    light = [photograph(reflectance, ambient + screen, seed=10 + s) for s in range(3)]
    sample = flash.measure(dark, light, landmarks, CONFIG)
    assert sample["screenFlash"] and sample["ok"], sample.get("failures") or sample.get("reason")
    assert sample["flashLight"] == "eyes" and sample["signal"] > 0.5
    true_hue = float(np.degrees(np.arctan2(skin[2], skin[1])))
    assert sample["hue"] == pytest.approx(true_hue, abs=3.0)


def test_a_screen_too_dim_through_the_glass_is_not_used():
    rng = np.random.default_rng(4)
    reflectance, landmarks, _ = visitor(mondrian(rng), (55, 15, 17))
    ambient = np.array([1.0, 1.0, 1.0]) * 0.6
    dark = [photograph(reflectance, ambient, seed=s) for s in range(3)]
    light = [photograph(reflectance, ambient * 1.02, seed=10 + s) for s in range(3)]
    sample = flash.measure(dark, light, landmarks, CONFIG)
    assert not sample["ok"] and sample["reason"] == "screen_too_dim"


def test_without_eyes_the_held_white_balance_gives_the_screens_colour():
    # A camera held at 6500 K sees the screen's D65 white as neutral; at 4000 K, bluish.
    assert np.allclose(flash.screen_light_uv(6500), 0, atol=1e-6)
    cool = flash.screen_light_uv(4000)
    assert cool[1] > 0 > cool[0], "more blue, less red"
    assert flash.screen_light_uv(None) is None and flash.screen_light_uv(-6) is None
    rng = np.random.default_rng(5)
    skin = (62, 13, 24)
    reflectance, landmarks, _ = visitor(mondrian(rng), skin, eyes=False)
    ambient = np.array([1.3, 1.0, 0.68]) * 0.45
    dark = [photograph(reflectance, ambient, seed=s) for s in range(3)]
    light = [photograph(reflectance, ambient + 0.4, seed=10 + s) for s in range(3)]
    unsure = flash.measure(dark, light, landmarks, CONFIG)
    assert not unsure["ok"], "no eyes and no known white balance: no reference for the screen's colour"
    sample = flash.measure(dark, light, landmarks, CONFIG, wb_temperature=6500)
    assert sample["ok"] and sample["flashLight"] == "white-balance"
    assert sample["hue"] == pytest.approx(float(np.degrees(np.arctan2(skin[2], skin[1]))), abs=3.0)


def test_a_used_flash_decides_the_undertone_but_not_the_depth():
    def ambient(hue):
        return {"ok": True, "lab": [55, 10 * np.cos(np.radians(hue)) * 2.6, 10 * np.sin(np.radians(hue)) * 2.6],
                "hue": hue, "hueStd": 1.0, "regions": 4, "pixels": 3000, "confidence": 0.8, "failures": [],
                "flushing": False, "makeupSuspected": False, "whiteBalance": "auto", "facePx": 200.0,
                "lighting": {"method": "scene", "confidence": 0.1, "cast": "warm", "castUV": [0.3, -0.4],
                             "exposure": 1.0, "cues": {}}}
    flashed = {**ambient(49.0), "lab": [80, 5, 7], "screenFlash": True, "whiteBalance": "screen-flash",
               "flashLight": "eyes", "signal": 0.9,
               "lighting": {"method": "sclera", "confidence": 0.6, "cast": "neutral", "castUV": [0, 0], "exposure": 1.0, "cues": {}}}
    room_only = undertone_adapter.aggregate([ambient(66.0)] * 6, CONFIG)
    assert room_only["skinUndertone"] == "warm" and room_only["confidence"] == "low", "bulbs: a guess"
    both = undertone_adapter.aggregate([ambient(66.0)] * 6 + [flashed], CONFIG)
    assert both["skinUndertone"] == "cool" and both["hueAngle"] == pytest.approx(49.0, abs=0.1)
    assert both["confidence"] != "low" and both["whiteBalance"] == "screen-flash"
    assert both["lab"]["L"] == room_only["lab"]["L"], "depth from the ordinary frames"
    assert both["screenFlash"] == {"used": True, "signal": 0.9, "reason": None, "light": "eyes", "ambientHue": 66.0}
    unused = undertone_adapter.aggregate([ambient(66.0)] * 6 + [{"screenFlash": True, "ok": False, "reason": "screen_too_dim", "signal": 0.02}], CONFIG)
    assert unused["skinUndertone"] == "warm" and unused["screenFlash"]["used"] is False
    assert unused["screenFlash"]["reason"] == "screen_too_dim"
