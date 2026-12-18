"""Screen flash: the mirror's own screen as a known light, to read undertone without the room's light.

Experimental, off unless SKIN_SCREEN_FLASH=true. Right after the 3-2-1 countdown the kiosk shows a black screen,
then a white one (the sidecar asks for each phase through the event stream). The camera's exposure and white
balance are held (colour_lock.py), so subtracting the dark frames from the bright ones leaves only the light the
screen added: the room's lamps and windows cancel out. That difference image is then measured like any other
frame, with the light's colour taken from the whites of the eyes, which the screen lights too; failing that,
from the colour temperature the camera's white balance was held at (a display's white is about 6500 K).

What it can't fix: a screen too dim through the mirror glass to light the face measurably (checked: the face
must get at least MIN_SIGNAL brighter, otherwise the ordinary measurement is used), and depth (lightness),
which depends on how bright the screen is, so only the undertone (hue) is taken from it.
"""

from __future__ import annotations

import logging

import cv2
import numpy as np

from . import lighting, undertone_adapter
from .vendor.undertone.color import linear_to_srgb, srgb_to_linear

log = logging.getLogger("kyra.flash")

MIN_SIGNAL = 0.08         # the white screen must add this fraction of the face's brightness in the dark frame
FACE_TARGET_Y = 0.2       # the difference image is scaled so the face has this linear luminance (mid skin)
SCREEN_KELVIN = 6500.0    # a display's white point (sRGB, D65)
PHASES = ("dark", "light")


def _planck_uv(kelvin: float) -> np.ndarray:
    x, y = lighting._planck_xy(kelvin)
    rgb = lighting._XYZ_TO_LINEAR_SRGB @ np.array([x / y, 1.0, (1 - x - y) / y])
    return lighting.to_uv(np.maximum(rgb, 1e-6))


def screen_light_uv(wb_temperature: float | None) -> np.ndarray | None:
    """The screen's white as the camera records it, when the camera's white balance is held at a known colour
    temperature (Kelvin): D65 seen through a camera balanced for that temperature."""
    if not wb_temperature or not 2000 <= wb_temperature <= 12000:
        return None
    return _planck_uv(SCREEN_KELVIN) - _planck_uv(float(wb_temperature))


def _face_box(points: np.ndarray, shape: tuple[int, int]) -> tuple[int, int, int, int]:
    x0, y0 = points.min(axis=0)
    x1, y1 = points.max(axis=0)
    pad = 0.3 * (x1 - x0)
    h, w = shape
    return int(max(0, x0 - pad)), int(max(0, y0 - pad)), int(min(w, x1 + pad)), int(min(h, y1 + pad))


def measure(dark: list[np.ndarray], light: list[np.ndarray], face_landmarks: np.ndarray, config,
            wb_temperature: float | None = None) -> dict:
    """dark / light: RGB frames (uint8, same size) under the black and the white screen; face_landmarks: (478, 2)
    normalised, from a light frame. Returns a skin sample (as undertone_adapter.measure_frame) marked
    screenFlash, with ok False when the screen added too little light or no light reference was found."""
    h, w = light[0].shape[:2]
    points = face_landmarks * [w, h]
    x0, y0, x1, y1 = _face_box(points, (h, w))
    lin = lambda frames: np.median(np.stack([srgb_to_linear(f[y0:y1, x0:x1].astype(np.float64) / 255.0) for f in frames]), axis=0)
    dark_lin, light_lin = lin(dark), lin(light)
    diff = np.clip(light_lin - dark_lin, 0.0, None)

    # How much light the screen added on the face (cheeks and forehead: the mesh's inner points).
    face = np.zeros((y1 - y0, x1 - x0), np.uint8)
    cv2.fillPoly(face, [cv2.convexHull((points - [x0, y0]).astype(np.int32))], 1)
    face = cv2.erode(face, np.ones((9, 9), np.uint8)).astype(bool)
    if face.sum() < 100:
        return {"screenFlash": True, "ok": False, "reason": "no_face", "signal": 0.0}
    added = float(np.median(diff[face] @ lighting.LUMA))
    ambient = max(float(np.median(dark_lin[face] @ lighting.LUMA)), 1e-4)
    signal = added / ambient
    if signal < MIN_SIGNAL or added < 0.004:
        return {"screenFlash": True, "ok": False, "reason": "screen_too_dim", "signal": round(signal, 3)}

    image = np.round(linear_to_srgb(np.clip(diff * (FACE_TARGET_Y / added), 0, 1)) * 255).astype(np.uint8)
    crop_landmarks = (points - [x0, y0]) / [x1 - x0, y1 - y0]
    everyone = np.ones(image.shape[:2], np.float32)  # no background statistics: only the face is lit
    sample = undertone_adapter.measure_frame(image, crop_landmarks, everyone, None, config, people_mask=everyone)
    source = "eyes"
    if sample is not None and (sample.get("lighting") or {}).get("confidence", 0) < undertone_adapter.LIGHTING_TRUSTED:
        uv = screen_light_uv(wb_temperature)
        if uv is not None:
            grey = np.round(linear_to_srgb(lighting.gains_for(-uv) * 0.18) * 255).tolist()  # a grey card under it
            sample = undertone_adapter.measure_frame(image, crop_landmarks, everyone, grey, config, people_mask=everyone)
            source = "white-balance"
        else:
            sample = {**sample, "ok": False, "failures": [*sample.get("failures", []), "no_light_reference"]}
    if sample is None:
        return {"screenFlash": True, "ok": False, "reason": "not_measured", "signal": round(signal, 3)}
    return {**sample, "screenFlash": True, "whiteBalance": "screen-flash", "flashLight": source,
            "signal": round(signal, 3)}


class ScreenFlash:
    """The flash sequence across camera frames: dark, then light, SETTLE_S after each request (the kiosk needs a
    moment to repaint), FRAMES frames each. step() is fed every frame and returns what to do next."""

    def __init__(self, *, settle_s: float = 0.45, frames: int = 3, timeout_s: float = 3.0):
        self.settle_s, self.frames, self.timeout_s = settle_s, frames, timeout_s
        self.phase = "dark"
        self.started = self.phase_at = 0.0
        self.collected: dict[str, list[np.ndarray]] = {"dark": [], "light": []}
        self.landmarks: np.ndarray | None = None

    def start(self, now: float) -> dict:
        self.started = self.phase_at = now
        return {"type": "flash", "phase": "dark"}

    def step(self, rgb: np.ndarray, face_landmarks: np.ndarray | None, now: float) -> tuple[str, dict | None]:
        """Returns ("wait", event or None) while running, ("done", off event) with all frames in, or
        ("abort", off event) on timeout. The event, if any, is published to the kiosk."""
        if now - self.started > self.timeout_s:
            return "abort", {"type": "flash", "phase": "off"}
        if now - self.phase_at < self.settle_s:
            return "wait", None
        if face_landmarks is None:
            return "wait", None
        self.collected[self.phase].append(rgb)
        if self.phase == "light":
            self.landmarks = face_landmarks
        if len(self.collected[self.phase]) < self.frames:
            return "wait", None
        if self.phase == "dark":
            self.phase, self.phase_at = "light", now
            return "wait", {"type": "flash", "phase": "light"}
        return "done", {"type": "flash", "phase": "off"}

    def frames_by_level(self) -> tuple[list[np.ndarray], list[np.ndarray]]:
        """The dark and light frames, keeping in each the ones that agree with the phase (a late repaint leaves
        a bright frame among the dark ones): the darker half of the dark frames, the brighter half of the light."""
        level = lambda f: float(f[::8, ::8].mean())
        dark = sorted(self.collected["dark"], key=level)
        light = sorted(self.collected["light"], key=level, reverse=True)
        keep = lambda frames: frames[: max(1, (len(frames) + 1) // 2)]
        return keep(dark), keep(light)
