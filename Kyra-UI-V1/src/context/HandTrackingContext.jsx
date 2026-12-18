// import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
// import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
// import { useCamera } from "./CameraContext.jsx";

// // Files served from /public (see setup steps).
// const WASM_URL = "/mediapipe/wasm";
// const MODEL_URL = "/mediapipe/hand_landmarker.task";

// const PINCH_ON = 0.25;  // thumb-index gap / hand size below this = pinch
// const PINCH_OFF = 0.4;  // must open past this to release
// const SMOOTHING = 0.4;  // higher = snappier, lower = smoother

// const HandTrackingContext = createContext(null);

// async function assertServed(url) {
//   let res;
//   try {
//     res = await fetch(url, { cache: "no-store" });
//   } catch {
//     throw new Error(`cannot reach ${url}`);
//   }
//   const type = res.headers.get("content-type") || "";
//   if (!res.ok || type.includes("text/html")) {
//     throw new Error(`missing file: ${url} (HTTP ${res.status})`);
//   }
// }

// async function createLandmarker(say) {
//   say("Checking hand tracking files…");
//   await assertServed(`${WASM_URL}/vision_wasm_internal.js`);
//   await assertServed(`${WASM_URL}/vision_wasm_internal.wasm`);
//   await assertServed(MODEL_URL);

//   say("Loading hand tracking…");
//   const vision = await FilesetResolver.forVisionTasks(WASM_URL);
//   const make = (delegate) =>
//     HandLandmarker.createFromOptions(vision, {
//       baseOptions: { modelAssetPath: MODEL_URL, delegate },
//       runningMode: "VIDEO",
//       numHands: 1,
//     });
//   try {
//     return await make("GPU");
//   } catch (gpuErr) {
//     console.warn("[hand] GPU delegate failed, trying CPU", gpuErr);
//     return await make("CPU");
//   }
// }

// /**
//  * ONE hand detector for the whole app. Mount it once, inside <CameraProvider>
//  * and outside <Routes>, so it keeps running when screens change.
//  * It also renders the red/green hand cursor.
//  */
// export function HandTrackingProvider({ children, mirror = true }) {
//   const { videoRef } = useCamera();
//   const cursorRef = useRef(null);
//   const handlers = useRef(new Set());       // pinch listeners
//   const frameHandlers = useRef(new Set());  // per-frame listeners (e.g. wave detection)
//   const [status, setStatus] = useState("Loading hand tracking…");

//   const register = useCallback((fn) => {
//     handlers.current.add(fn);
//     return () => handlers.current.delete(fn);
//   }, []);

//   const registerFrame = useCallback((fn) => {
//     frameHandlers.current.add(fn);
//     return () => frameHandlers.current.delete(fn);
//   }, []);

//   useEffect(() => {
//     let landmarker = null;
//     let raf = 0;
//     let cancelled = false;
//     let lastVideoTime = -1;
//     let pinching = false;
//     let sx = null;
//     let sy = null;
//     let lastStatus = "";
//     let warnedMissing = false;

//     const say = (s) => {
//       if (s !== lastStatus) {
//         lastStatus = s;
//         setStatus(s);
//       }
//     };
//     const hideCursor = () => {
//       if (cursorRef.current) cursorRef.current.style.display = "none";
//     };

//     const tick = () => {
//       if (cancelled) return;

//       let video = videoRef?.current ?? null;
//       if (!video) {
//         video = Array.from(document.querySelectorAll("video")).find((v) => v.srcObject) ?? null;
//       }

//       if (!video) {
//         if (!warnedMissing) {
//           warnedMissing = true;
//           console.warn("[hand] no camera video found", {
//             videoElementsInDom: document.querySelectorAll("video").length,
//           });
//         }
//         say("Waiting for camera…");
//       } else if (video.readyState < 2) {
//         say("Waiting for camera video to start playing…");
//       } else if (video.currentTime !== lastVideoTime) {
//         lastVideoTime = video.currentTime;
//         const lm = landmarker.detectForVideo(video, performance.now()).landmarks?.[0];

//         if (lm) {
//           const thumb = lm[4];
//           const index = lm[8];

//           // Map the camera frame onto whichever screen is currently mounted.
//           const area = document.querySelector(".screen");
//           const rect = area?.getBoundingClientRect() ?? {
//             left: 0,
//             top: 0,
//             width: window.innerWidth,
//             height: window.innerHeight,
//           };

//           // Pointer = midpoint of thumb and index tips, so it stays put while pinching.
//           const nx = (thumb.x + index.x) / 2;
//           const px = mirror ? 1 - nx : nx;
//           const py = (thumb.y + index.y) / 2;
//           const tx = rect.left + px * rect.width;
//           const ty = rect.top + py * rect.height;
//           sx = sx === null ? tx : sx + (tx - sx) * SMOOTHING;
//           sy = sy === null ? ty : sy + (ty - sy) * SMOOTHING;

//           const vw = video.videoWidth || 1;
//           const vh = video.videoHeight || 1;
//           const gap = Math.hypot((thumb.x - index.x) * vw, (thumb.y - index.y) * vh);
//           const handSize = Math.hypot((lm[0].x - lm[9].x) * vw, (lm[0].y - lm[9].y) * vh) || 1;
//           const ratio = gap / handSize;

//           const wasPinching = pinching;
//           if (!pinching && ratio < PINCH_ON) pinching = true;
//           else if (pinching && ratio > PINCH_OFF) pinching = false;

//           const el = cursorRef.current;
//           if (el) {
//             el.style.display = "block";
//             el.style.transform = `translate(${sx - 24}px, ${sy - 24}px) scale(${pinching ? 0.7 : 1})`;
//             el.style.backgroundColor = pinching ? "#4CAF50" : "#ff4081";
//           }
//           say(pinching ? "Pinching" : "Hand detected: pinch to click");
//           frameHandlers.current.forEach((fn) => fn({ landmarks: lm }));

//           if (pinching && !wasPinching) {
//             handlers.current.forEach((fn) => fn({ x: sx, y: sy }));
//           }
//         } else {
//           pinching = false;
//           sx = sy = null;
//           hideCursor();
//           say("No hand detected. Hold your hand up.");
//           frameHandlers.current.forEach((fn) => fn({ landmarks: null }));
//         }
//       }
//       raf = requestAnimationFrame(tick);
//     };

//     (async () => {
//       try {
//         const lmk = await createLandmarker(say);
//         if (cancelled) {
//           lmk.close();
//           return;
//         }
//         landmarker = lmk;
//         say("Hand tracking ready");
//         tick();
//       } catch (err) {
//         console.error("[hand] startup failed:", err);
//         say(`Hand tracking error: ${err.message}`);
//       }
//     })();

//     return () => {
//       cancelled = true;
//       cancelAnimationFrame(raf);
//       landmarker?.close();
//     };
//   }, [videoRef, mirror]);

//   return (
//     <HandTrackingContext.Provider value={{ register, registerFrame, status }}>
//       {children}
//       <div
//         ref={cursorRef}
//         style={{
//           position: "fixed",
//           top: 0,
//           left: 0,
//           display: "none",
//           width: 48,
//           height: 48,
//           borderRadius: "50%",
//           border: "3px solid white",
//           backgroundColor: "#ff4081",
//           boxShadow: "0 0 12px rgba(0,0,0,0.4)",
//           pointerEvents: "none",
//           zIndex: 9999,
//           transition: "background-color 0.1s ease",
//         }}
//       />
//     </HandTrackingContext.Provider>
//   );
// }

// export function useHandTracking() {
//   const ctx = useContext(HandTrackingContext);
//   if (!ctx) throw new Error("useHandPointer must be used inside <HandTrackingProvider>");
//   return ctx;
// }

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import { useCamera } from "./CameraContext.jsx";
import {
  createSwipeDetector,
  dragStep,
  dropTargetAt,
  dropZonesFor,
  edgeDistance,
  growFactor,
  holdStep,
  latchHeld,
  MAGNET_KEEP,
  MAGNET_RADIUS,
  MAGNET_SWITCH_PX,
  magnetPick,
  magnetPoint,
  mainHand,
  palmPoint,
  pinchMeansBack,
  pinchStep,
  RELEASE_FRAMES,
  steadyForPinch,
  TAP_AREA_REACH,
} from "../lib/handGestures.js";
import { PINCH_EMPTY_EVENT } from "../lib/pinchBack.js";
import { pickDelegate } from "../lib/mediapipeDelegate.js";

// Files served from /public (see setup steps).
//const WASM_URL = "/mediapipe/wasm";
const WASM_URL = `${import.meta.env.BASE_URL}mediapipe/wasm`;
const MODEL_URL = `${import.meta.env.BASE_URL}mediapipe/hand_landmarker.task`;

const PINCH_ON = 0.25;  // thumb-index gap / hand size below this = pinch
const PINCH_OFF = 0.4;  // must open past this to release
const SMOOTHING = 0.4;  // cursor follow speed per screen frame: higher = snappier, lower = smoother

// ---- speed knobs (slow devices such as the Jetson Xavier) ----
// The hand model runs at most ~15x per second instead of on every animation frame; the cursor still
// glides every frame. Gestures (swipe, steady pinch, pinch-hold) are timed in ms, so they are unaffected.
const HAND_INTERVAL_MS = 66;   // at most ~15 detections per second
const HAND_BUSY_FACTOR = 1.5;  // if one call takes T ms, wait T*1.5 before the next one...
const HAND_MAX_WAIT_MS = 300;  // ...but never longer than this

const HandTrackingContext = createContext(null);

const CLICK_TOLERANCE = 40; // px around a header icon that still counts as dropping on it
// What the hand can latch onto: everything pinchable, and the position bar itself.
const TARGETS = 'button, a[href], [role="button"], [data-pinch], [data-pinch-slide]';
const GROW_MS = 160; // the latched button growing, and shrinking back
const DRAG_PX = 60; // a pinch that moves further than this before opening is a drag, not a click

/** Screen pixels per kiosk pixel: the 1080-wide frame is scaled to the display (ScreenFrame). */
const kioskScale = () => (document.querySelector(".screen")?.getBoundingClientRect().width || 1080) / 1080;

/** Can it be pinched: on the page, not greyed out, not behind an open dialog (marked inert)? */
const usable = (el) => Boolean(el?.isConnected) && !el.disabled && el.getAttribute("aria-disabled") !== "true" && !el.closest("[inert]");

/** Can the visitor see el from where the hand is? Tried at its point nearest (x, y), halfway in and its centre:
 *  a round button's nearest point can be a corner of its box, which isn't on the button. */
function inSight(el, rect, x, y) {
  const near = magnetPoint(rect, x, y, 2);
  const cx = (rect.left + rect.right) / 2;
  const cy = (rect.top + rect.bottom) / 2;
  return [near, { x: (near.x + cx) / 2, y: (near.y + cy) / 2 }, { x: cx, y: cy }].some((p) => {
    const hit = document.elementFromPoint(p.x, p.y);
    return Boolean(hit) && el.contains(hit);
  });
}

/**
 * The magnet: the element a hand at (x, y) is latched onto, or null. The one drawn on top right under the hand
 * wins (overlapping cards; a button inside a larger pinchable area); else the nearest visible one within reach
 * (lib/handGestures.js magnetPick). current: the one latched now, which is kept until another is clearly nearer.
 */
function pickTarget(x, y, current = null) {
  const at = document.elementFromPoint?.(x, y);
  const top = at?.closest(TARGETS);
  if (usable(top)) return top;
  const scale = kioskScale();
  // Where a pinch off every button does something itself (it closes the open change card), reach less far.
  const radius = (at?.closest("[data-pinch-tap]") ? TAP_AREA_REACH : MAGNET_RADIUS) * scale;
  const candidates = [];
  document.querySelectorAll(TARGETS).forEach((el) => {
    if (!usable(el)) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || edgeDistance(rect, x, y) > radius * MAGNET_KEEP) return;
    if (inSight(el, rect, x, y)) candidates.push({ key: el, rect });
  });
  return magnetPick(candidates, x, y, { current, radius, switchPx: MAGNET_SWITCH_PX * scale });
}

/**
 * Real .click() on target, the element the hand is latched onto. With nothing latched:
 *  - inside an element marked data-pinch-tap, it taps whatever is under it, like a finger (the open change
 *    card in Rate and changes: a pinch off the card closes it);
 *  - anywhere else it means "back": PinchBack (components/PinchBack.jsx) goes back one screen where that's
 *    safe. A stray pinch never taps a screen that moves on when tapped anywhere (the start screen).
 */
function clickAt(x, y, target, { back = true } = {}) {
  if (target) {
    console.log("[hand] pinch at", Math.round(x), Math.round(y), "-> clicking", target.textContent?.trim() || target.tagName);
    // An SVG shape has no .click(): the same event by hand.
    if (target.click) target.click();
    else target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
    return true;
  }
  const under = document.elementFromPoint(x, y);
  if (under && under.closest("[data-pinch-tap]") && !under.closest("[inert]")) {
    console.log("[hand] pinch at", Math.round(x), Math.round(y), "-> no button near; tapping", under.className || under.tagName);
    // A real click event (an SVG icon has no .click()); it bubbles like a finger's tap.
    under.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
    return true;
  }
  if (!back) {
    console.log("[hand] pinch at", Math.round(x), Math.round(y), "-> no button, hand low in the picture: ignored");
    return false;
  }
  console.log("[hand] pinch at", Math.round(x), Math.round(y), "-> no button near: back");
  window.dispatchEvent(new CustomEvent(PINCH_EMPTY_EVENT, { detail: { x, y } }));
  return false;
}

// Development only: fire a pinch at a point without a camera (browser checks of pinch behaviour).
if (import.meta.env.DEV && typeof window !== "undefined") window.__kyraPinchAt = (x, y, options) => clickAt(x, y, pickTarget(x, y), options);

async function assertServed(url) {
  let res;
  try {
    res = await fetch(url, { cache: "no-store" });
  } catch {
    throw new Error(`cannot reach ${url}`);
  }
  const type = res.headers.get("content-type") || "";
  if (!res.ok || type.includes("text/html")) {
    throw new Error(`missing file: ${url} (HTTP ${res.status})`);
  }
}

async function createLandmarker(say) {
  say("Checking hand tracking files…");
  await assertServed(`${WASM_URL}/vision_wasm_internal.js`);
  await assertServed(`${WASM_URL}/vision_wasm_internal.wasm`);
  await assertServed(MODEL_URL);

  say("Loading hand tracking…");
  const vision = await FilesetResolver.forVisionTasks(WASM_URL);
  const make = (delegate) =>
    HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: "VIDEO",
      numHands: 2, // then only the main hand counts (lib/handGestures.js mainHand)
    });
  // GPU only where WebGL is real hardware; on software WebGL (Firefox on the Jetson) the "GPU" path is
  // emulated on the CPU and freezes the page, so MediaPipe's own CPU path is used there.
  const { delegate } = pickDelegate();
  if (delegate === "GPU") {
    try {
      return { lmk: await make("GPU"), delegate: "GPU" };
    } catch (gpuErr) {
      console.warn("[hand] GPU delegate failed, trying CPU", gpuErr);
    }
  }
  return { lmk: await make("CPU"), delegate: "CPU" };
}

/**
 * ONE hand detector for the whole app. Mount it once, inside <CameraProvider>
 * and outside <Routes>, so it keeps running when screens change.
 * It also renders the red/green hand cursor.
 */
// mirror: flip the pointer left-right. By default only when the camera frames aren't mirror images
// already (the backend's preview is; a browser webcam isn't).
export function HandTrackingProvider({ children, mirror }) {
  const { videoRef, mirrored } = useCamera();
  const flip = mirror ?? !mirrored;
  const cursorRef = useRef(null);
  const handlers = useRef(new Set());       // pinch listeners
  const frameHandlers = useRef(new Set());  // per-frame listeners (e.g. wave detection)
  const swipeHandlers = useRef(new Set());  // swipe listeners (only Suggestions): no listener, no swipes
  const [status, setStatus] = useState("Loading hand tracking…");

  const register = useCallback((fn) => {
    handlers.current.add(fn);
    return () => handlers.current.delete(fn);
  }, []);

  const registerFrame = useCallback((fn) => {
    frameHandlers.current.add(fn);
    return () => frameHandlers.current.delete(fn);
  }, []);

  const registerSwipe = useCallback((fn) => {
    swipeHandlers.current.add(fn);
    return () => swipeHandlers.current.delete(fn);
  }, []);

  // Development only (npm run dev): window.__kyraHand.swipe("left" | "right") for checks without a camera.
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    window.__kyraHand = { swipe: (direction) => swipeHandlers.current.forEach((fn) => fn(direction)) };
    return () => delete window.__kyraHand;
  }, []);

  useEffect(() => {
    let landmarker = null;
    let raf = 0;
    let cancelled = false;
    let lastVideoTime = -1;
    let nextDetectAt = 0;
    let pinching = false;
    let closeFrames = 0; // frames running the fingers have looked closed (pinchStep)
    let handVisible = false;
    let tx = null; // latest detected pointer position
    let ty = null;
    let sx = null; // smoothed pointer position drawn on screen
    let sy = null;
    let hovered = null; // the button the hand is latched onto, marked data-hand-hovered: a pinch presses it
    let grown = null; // { el, animation }: the latched button's growth
    const latch = { closingSince: null }; // latchHeld
    let ox = 0; // how far the cursor is drawn from the hand: snapped onto the latched button
    let oy = 0;
    let lastStatus = "";
    let warnedMissing = false;
    const stats = { delegate: null, loadMs: 0, firstCallMs: 0, calls: 0, avgMs: 0, lastMs: 0, waitMs: HAND_INTERVAL_MS };
    window.__kyraHandStats = stats; // live numbers for checking speed in the console
    const swipe = createSwipeDetector();
    let lastSwipeAt = -Infinity;
    let history = []; // recent { t, x, y } of the pointer, for "is the hand steady?"
    let hold = null; // { el, start }: pinch and hold on [data-pinch-hold] (the bin)
    let drag = null; // pinch and drag from [data-pinch-drag] (an outfit to the cart or bin): see beginDrag
    let slide = null; // pinch and slide along a [data-pinch-slide] (the position bar): see beginSlide
    // The end of a pinch-and-hold on [data-pinch-hold] (the bin). Restored: commit 779a420 removed this
    // function but still calls it, so the first frame without a hand threw "endHold is not defined" and
    // stopped hand tracking for good.
    const endHold = (fired) => {
      if (!hold) return;
      hold.el.removeAttribute("data-holding");
      hold.el.style.removeProperty("--hold-progress");
      if (fired) hold.el.dispatchEvent(new CustomEvent("pinchhold", { bubbles: true }));
      hold = null;
    };

    // ---- Pick and drop ----
    // Pinch on a [data-pinch-drag] element and move: a small copy follows the hand (the original fades,
    // data-dragging), and big zones appear down the sides, the bin on the left, the cart on the right (lib/
    // handGestures.js dropZonesFor). Letting go over one sends "pinchdrop" to the element and the copy flies
    // into that icon; anywhere else, it floats back. Letting go needs the pinch open for a few frames, and the
    // hand can leave the camera's view for a moment (dragStep). A pinch that doesn't move is a plain click.
    const GHOST_MAX = { w: 220, h: 320 }; // screen pixels
    const ZONE_TEXT = { bin: ["Discard", "Let go to discard"], cart: ["Add to cart", "Let go to add"] };
    const iconFor = (type) => document.querySelector(`[data-drop="${type}"]:not(.drop-zone)`);

    const makeGhost = (el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      const k = Math.min(1, GHOST_MAX.w / r.width, GHOST_MAX.h / r.height);
      const imgs = el.querySelectorAll("img");
      let node;
      if (imgs.length === 1) {
        node = document.createElement("img");
        node.src = imgs[0].currentSrc || imgs[0].src;
        node.alt = "";
        Object.assign(node.style, { width: `${r.width * k}px`, height: `${r.height * k}px`, objectFit: "cover" });
      } else {
        node = el.cloneNode(true);
        node.removeAttribute("data-pinch-drag");
        node.removeAttribute("data-dragging");
        node.removeAttribute("id");
        Object.assign(node.style, { width: `${r.width}px`, height: `${r.height}px`, margin: "0", transformOrigin: "top left" });
      }
      node.className = `${node.className || ""} drag-ghost`.trim();
      node.setAttribute("aria-hidden", "true");
      node.inert = true;
      document.body.appendChild(node);
      return { node, w: r.width * k, h: r.height * k, scale: imgs.length === 1 ? 1 : k };
    };
    const placeGhost = (ghost, x, y, extraScale = 1) => {
      ghost.node.style.transform = `translate(${x - ghost.w / 2}px, ${y - ghost.h / 2}px) scale(${ghost.scale * extraScale})`;
    };
    // The end of a drag: the copy flies to (x, y) shrinking and fading, then goes.
    const flyGhost = (ghost, x, y, extraScale) => {
      if (!ghost) return;
      ghost.node.classList.add("drag-ghost--flying");
      requestAnimationFrame(() => {
        placeGhost(ghost, x, y, extraScale);
        ghost.node.style.opacity = "0";
      });
      setTimeout(() => ghost.node.remove(), 450);
    };

    const makeZones = () => {
      const area = document.querySelector(".screen")?.getBoundingClientRect();
      if (!area) return [];
      const types = [...new Set([...document.querySelectorAll("[data-drop]")].map((d) => d.dataset.drop))];
      const scale = area.width / 1080; // the kiosk frame's scale (ScreenFrame): text sized like the screens'
      return dropZonesFor(types, area).map((zone) => {
        const node = document.createElement("div");
        node.className = `drop-zone drop-zone--${zone.type}`;
        node.dataset.drop = zone.type;
        node.setAttribute("aria-hidden", "true");
        node.style.setProperty("--zone-scale", String(scale));
        Object.assign(node.style, {
          left: `${zone.rect.left}px`,
          top: `${zone.rect.top}px`,
          width: `${zone.rect.right - zone.rect.left}px`,
          height: `${zone.rect.bottom - zone.rect.top}px`,
        });
        const icon = iconFor(zone.type)?.querySelector("img");
        if (icon) {
          const img = document.createElement("img");
          img.src = icon.currentSrc || icon.src;
          img.alt = "";
          node.appendChild(img);
        }
        const label = document.createElement("span");
        label.textContent = ZONE_TEXT[zone.type]?.[0] || zone.type;
        node.appendChild(label);
        document.body.appendChild(node);
        requestAnimationFrame(() => node.classList.add("drop-zone--shown"));
        return { ...zone, node, label };
      });
    };

    const beginDrag = (el, x, y) => {
      drag = { el, x, y, ghost: null, zones: [], over: null, openFrames: 0, lostAt: null };
      el.setAttribute("data-dragging", "");
    };
    // The hand moved, still pinched.
    const updateDrag = (x, y) => {
      if (!drag.ghost && Math.hypot(x - drag.x, y - drag.y) >= DRAG_PX) {
        drag.ghost = makeGhost(drag.el);
        drag.zones = makeZones();
      }
      if (!drag.ghost) return;
      const icons = [...document.querySelectorAll("[data-drop]:not(.drop-zone)")].map((d) => ({ type: d.dataset.drop, rect: d.getBoundingClientRect() }));
      const over = dropTargetAt(x, y, drag.zones, icons, CLICK_TOLERANCE);
      drag.over = over; // what a let-go drops on: decided while still pinched (opening the fingers drifts)
      for (const zone of drag.zones) {
        const on = zone.type === over;
        zone.node.toggleAttribute("data-over", on);
        zone.label.textContent = ZONE_TEXT[zone.type]?.[on ? 1 : 0] || zone.type;
      }
      document.querySelectorAll("[data-drop]:not(.drop-zone)").forEach((d) => d.toggleAttribute("data-drop-hover", d.dataset.drop === over));
      placeGhost(drag.ghost, x, y, over ? 0.6 : 1); // shrinks over a target: "let go here"
    };
    // how: "drop" (let go) or "cancel" (the hand left).
    const finishDrag = (how) => {
      if (!drag) return;
      const { el, ghost, zones, over } = drag;
      drag = null;
      el.removeAttribute("data-dragging");
      document.querySelectorAll("[data-drop-hover]").forEach((d) => d.removeAttribute("data-drop-hover"));
      for (const zone of zones) {
        zone.node.classList.remove("drop-zone--shown");
        setTimeout(() => zone.node.remove(), 250);
      }
      if (!ghost) {
        if (how === "drop") el.click(); // it never moved: a plain pinch
        return;
      }
      if (how === "drop" && over) {
        const icon = iconFor(over)?.getBoundingClientRect();
        if (icon) flyGhost(ghost, icon.left + icon.width / 2, icon.top + icon.height / 2, 0.12);
        else flyGhost(ghost, ...ghostCentre(ghost), 0.2);
        console.log("[hand] dropped on", over);
        el.dispatchEvent(new CustomEvent("pinchdrop", { bubbles: true, detail: { target: over } }));
      } else {
        const home = el.getBoundingClientRect();
        flyGhost(ghost, home.left + home.width / 2, home.top + home.height / 2, 1.4); // back where it came from
        console.log("[hand] drag", how === "drop" ? "let go away from the cart and bin" : "cancelled: hand lost");
      }
    };
    const ghostCentre = (ghost) => {
      const r = ghost.node.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    };

    // ---- Pinch and slide ----
    // Pinch on a [data-pinch-slide] element (the position bar) and move sideways: it gets "pinchslide"
    // events, detail { phase: "start" | "move" | "end", x, y } in screen pixels, and does the rest itself
    // (components/PositionBar.jsx). Letting go, or the hand leaving the camera's view for more than a
    // moment, ends it. No swipes while sliding: the sideways move is the slide.
    const sendSlide = (phase, x, y) => {
      slide.el.dispatchEvent(new CustomEvent("pinchslide", { bubbles: true, detail: { phase, x, y } }));
    };
    const beginSlide = (el, x, y) => {
      slide = { el, x, openFrames: 0, lostAt: null };
      console.log("[hand] slide started at", Math.round(x));
      sendSlide("start", x, y);
    };
    const moveSlide = (x, y) => {
      if (Math.abs(x - slide.x) < 1) return; // only when the hand has moved: the bar may re-render
      slide.x = x;
      sendSlide("move", x, y);
    };
    const endSlide = (x, y) => {
      if (!slide) return;
      sendSlide("end", x ?? slide.x, y ?? 0);
      console.log("[hand] slide ended at", Math.round(x ?? slide.x));
      slide = null;
    };

    // Development only: a pinch-drag from one point to another without a camera (browser checks of pick and
    // drop). The same steps as a hand: pick up, move pinched, let go (open for a few frames).
    if (import.meta.env.DEV) {
      // window.__kyraSlide(x0, y, x1): pinch on the bar at x0, slide to x1, let go (screen pixels).
      window.__kyraSlide = async (x0, y, x1, { steps = 12 } = {}) => {
        const el = pickTarget(x0, y)?.closest("[data-pinch-slide]");
        if (!el) return "no slider there";
        beginSlide(el, x0, y);
        for (let i = 1; i <= steps; i += 1) {
          moveSlide(x0 + ((x1 - x0) * i) / steps, y);
          await new Promise((r) => setTimeout(r, 25));
        }
        endSlide(x1, y);
        return "slid";
      };
      window.__kyraDrag = async (x0, y0, x1, y1, { steps = 12, holdOpenFrames = RELEASE_FRAMES } = {}) => {
        const target = pickTarget(x0, y0);
        if (!target?.hasAttribute("data-pinch-drag")) return "nothing draggable there";
        beginDrag(target, x0, y0);
        let ghostSeen = false;
        let zonesSeen = 0;
        for (let i = 1; i <= steps; i += 1) {
          updateDrag(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps);
          ghostSeen ||= Boolean(drag.ghost?.node.isConnected);
          zonesSeen = Math.max(zonesSeen, drag.zones.length);
          await new Promise((r) => setTimeout(r, 25));
        }
        const over = drag.over;
        for (let i = 0; i < holdOpenFrames; i += 1) {
          if (dragStep(drag, { hand: true, pinching: false, now: performance.now() }) === "drop") finishDrag("drop");
          if (!drag) break;
        }
        return `${ghostSeen ? "copy followed" : "no copy"}, ${zonesSeen} zones, over ${over || "nothing"}, ${drag ? "still dragging" : "let go"}`;
      };
    }

    const say = (s) => {
      if (s !== lastStatus) {
        lastStatus = s;
        setStatus(s);
      }
    };
    const hideCursor = () => {
      if (cursorRef.current) cursorRef.current.style.display = "none";
    };
    const drawCursor = () => {
      const el = cursorRef.current;
      if (!el || sx === null) return;
      // Latched: the cursor sits on the button. Free while dragging or sliding, where the hand itself matters.
      const free = drag || slide || !hovered?.isConnected;
      const goal = free ? { x: sx, y: sy } : magnetPoint(hovered.getBoundingClientRect(), sx, sy);
      ox += (goal.x - sx - ox) * SMOOTHING;
      oy += (goal.y - sy - oy) * SMOOTHING;
      el.style.display = "block";
      el.style.transform = `translate(${sx + ox - 24}px, ${sy + oy - 24}px) scale(${pinching ? 0.2 : 0.5})`;
      el.style.backgroundColor = pinching ? "#010d01" : "#f6ecf0";
    };
    // The hand moving from one button to another is a mouse moving there too: React's onMouseEnter and
    // onMouseLeave (built on mouseover / mouseout) fire, so hover effects work with the hand (the Fit
    // Analysis sections, the colour cards, the styling levers).
    const pointerMoved = (from, to, x, y) => {
      const init = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y };
      from?.dispatchEvent(new MouseEvent("mouseout", { ...init, relatedTarget: to }));
      to?.dispatchEvent(new MouseEvent("mouseover", { ...init, relatedTarget: from }));
    };
    // The latched button grows a little, on the CSS `scale` property so it adds to whatever transform or
    // animation the element has of its own. The position bar only thickens: its length is what the hand reads.
    const currentScale = (el) => {
      const scale = getComputedStyle(el).scale;
      return !scale || scale === "none" ? "1" : scale;
    };
    const shrink = () => {
      if (!grown) return;
      const { el, animation } = grown;
      grown = null;
      const from = currentScale(el);
      animation.cancel();
      if (el.isConnected) el.animate([{ scale: from }, { scale: "1" }], { duration: GROW_MS, easing: "ease-out" });
    };
    const grow = (hit) => {
      const bar = hit?.closest("[data-pinch-slide]");
      const el = bar || hit;
      if (el === grown?.el) return; // another step of the same bar
      shrink();
      if (!(el instanceof HTMLElement)) return; // SVG shapes (the body sections) light up by themselves
      const r = el.getBoundingClientRect();
      const k = kioskScale();
      const factor = growFactor(r.width / k, r.height / k);
      const to = bar ? "1 1.4" : String(factor);
      if (!bar && factor === 1) return;
      const animation = el.animate([{ scale: currentScale(el) }, { scale: to }], { duration: GROW_MS, easing: "ease-out", fill: "forwards" });
      grown = { el, animation };
    };
    // Latches the hand onto a button (data-hand-hovered). held: the fingers are closing or closed, keep the one
    // that is showing. Touches the DOM only when the latched button changes.
    const updateHover = (x, y, held = false) => {
      if (held && usable(hovered)) return;
      const hit = pickTarget(x, y, hovered);
      if (hit === hovered) return;
      hovered?.removeAttribute("data-hand-hovered");
      hit?.setAttribute("data-hand-hovered", "true");
      grow(hit);
      pointerMoved(hovered, hit, x, y);
      hovered = hit;
    };
    const clearHover = () => {
      hovered?.removeAttribute("data-hand-hovered");
      shrink();
      pointerMoved(hovered, null, 0, 0);
      hovered = null;
    };
    // Development: move the "hand" over a point from the console or a browser test (null: hand gone).
    if (import.meta.env.DEV) window.__kyraHoverAt = (x, y) => (x == null ? clearHover() : updateHover(x, y));

    const tick = () => {
      if (cancelled) return;

      let video = videoRef?.current ?? null;
      if (!video) {
        video = Array.from(document.querySelectorAll("video")).find((v) => v.srcObject) ?? null;
      }

      if (!video) {
        if (!warnedMissing) {
          warnedMissing = true;
          console.warn("[hand] no camera video found", {
            videoElementsInDom: document.querySelectorAll("video").length,
          });
        }
        say("Waiting for camera…");
      } else if (video.readyState < 2) {
        say("Waiting for camera video to start playing…");
      } else if (video.currentTime !== lastVideoTime && performance.now() >= nextDetectAt) {
        lastVideoTime = video.currentTime;
        const now = performance.now();
        const detected = landmarker.detectForVideo(video, now).landmarks || [];
        const ms = performance.now() - now;
        stats.calls += 1;
        stats.lastMs = ms;
        if (stats.calls === 1) {
          // The first call includes one-time warm-up; don't let it set the pace.
          stats.firstCallMs = ms;
          nextDetectAt = performance.now() + HAND_INTERVAL_MS;
        } else {
          stats.avgMs = stats.calls === 2 ? ms : stats.avgMs * 0.9 + ms * 0.1;
          const wait = Math.min(HAND_MAX_WAIT_MS, Math.max(HAND_INTERVAL_MS, ms * HAND_BUSY_FACTOR));
          stats.waitMs = wait;
          nextDetectAt = now + wait;
        }
        // Only the main hand counts: the largest in view, big enough, not at the picture's edge.
        const lm = mainHand(detected, {
          vw: video.videoWidth || 1,
          vh: video.videoHeight || 1,
        });

        if (lm) {
          const thumb = lm[4];
          const index = lm[8];

          // Map the camera frame onto whichever screen is currently mounted.
          const area = document.querySelector(".screen");
          const rect = area?.getBoundingClientRect() ?? {
            left: 0,
            top: 0,
            width: window.innerWidth,
            height: window.innerHeight,
          };

          // Pointer = midpoint of thumb and index tips, so it stays put while pinching.
          const nx = (thumb.x + index.x) / 2;
          const px = flip ? 1 - nx : nx;
          const py = (thumb.y + index.y) / 2;
          tx = rect.left + px * rect.width;
          ty = rect.top + py * rect.height;
          if (sx === null) {
            sx = tx;
            sy = ty;
          }

          const vw = video.videoWidth || 1;
          const vh = video.videoHeight || 1;
          const gap = Math.hypot((thumb.x - index.x) * vw, (thumb.y - index.y) * vh);
          const handSize = Math.hypot((lm[0].x - lm[9].x) * vw, (lm[0].y - lm[9].y) * vh) || 1;
          const ratio = gap / handSize;

          const wasPinching = pinching;
          // Closed for 2 frames running to start a pinch: one noisy frame can't press anything.
          ({ pinching, closeFrames } = pinchStep({ pinching, closeFrames }, ratio, { on: PINCH_ON, off: PINCH_OFF }));

          handVisible = true;
          updateHover(sx, sy, latchHeld(latch, { pinching, ratio, open: PINCH_OFF, now }));
          say(pinching ? "Pinching" : "Hand detected: pinch to click");
          frameHandlers.current.forEach((fn) => fn({ landmarks: lm }));

          // Swipes, only while a screen listens (Suggestions).
          // Not while dragging or holding: a sideways drag to the cart isn't "next outfit".
          if (swipeHandlers.current.size && !drag && !hold && !slide) {
            const direction = swipe.feed({ t: now, ...palmPoint(lm, { mirror: flip }) });
            if (direction) {
              lastSwipeAt = now;
              swipeHandlers.current.forEach((fn) => fn(direction));
            }
          } else {
            swipe.feed(null);
          }
          history = [...history.filter((h) => now - h.t <= 300), { t: now, x: px, y: py }];

          if (pinching && !wasPinching && !drag && !slide) {
            // A pinch while the hand sweeps (a swipe) presses nothing.
            const ignored = !steadyForPinch(history, now, { lastSwipeAt });
            const target = ignored ? null : hovered;
            // The position bar: its tap areas are buttons, but a pinch there grabs the whole bar.
            const slider = target?.closest("[data-pinch-slide]");
            if (ignored) {
              console.log("[hand] pinch ignored: the hand is moving");
            } else if (slider) {
              beginSlide(slider, sx, sy);
            } else if (target?.hasAttribute("data-pinch-hold")) {
              hold = { el: target, start: now }; // the bin: hold to confirm
              target.setAttribute("data-holding", "");
            } else if (target?.hasAttribute("data-pinch-drag")) {
              beginDrag(target, sx, sy); // maybe a drag to the cart or bin
            } else {
              handlers.current.forEach((fn) => fn({ x: sx, y: sy }));
              clickAt(sx, sy, target, { back: pinchMeansBack(py) }); // a pinch is a click: fires the element's normal onClick
            }
          }
          if (hold) {
            const inside = edgeDistance(hold.el.getBoundingClientRect(), sx, sy) <= MAGNET_RADIUS * MAGNET_KEEP * kioskScale();
            const step = holdStep(hold, { pinching, inside, now });
            if (step.done) endHold(true);
            else if (step.cancelled) endHold(false);
            else hold.el.style.setProperty("--hold-progress", step.progress.toFixed(3));
          }
          if (drag) {
            if (pinching) updateDrag(sx, sy);
            if (dragStep(drag, { hand: true, pinching, now }) === "drop") finishDrag("drop");
          }
          // Let go of the bar: it stays where the hand left it (the place decided while still pinched).
          if (slide && dragStep(slide, { hand: true, pinching, now }) === "drop") endSlide();
        } else {
          pinching = false;
          closeFrames = 0;
          handVisible = false;
          tx = ty = sx = sy = null;
          ox = oy = 0;
          latch.closingSince = null;
          endHold(false);
          // A drag survives the hand leaving the camera's view for a moment.
          if (drag && dragStep(drag, { hand: false, pinching: false, now: performance.now() }) === "cancel") finishDrag("cancel");
          if (slide && dragStep(slide, { hand: false, pinching: false, now: performance.now() }) === "cancel") endSlide();
          swipe.feed(null);
          history = [];
          hideCursor();
          clearHover();
          say("No hand detected. Hold your hand up.");
          frameHandlers.current.forEach((fn) => fn({ landmarks: null }));
        }
      }

      // Glide the cursor toward the latest hand position on every screen frame, between detections, and
      // the dragged picture with it (pick and drop), so neither jumps at the detection rate.
      if (handVisible && tx !== null) {
        sx += (tx - sx) * SMOOTHING;
        sy += (ty - sy) * SMOOTHING;
        drawCursor();
        if (drag?.ghost && pinching) placeGhost(drag.ghost, sx, sy, drag.over ? 0.6 : 1);
        if (slide && pinching) moveSlide(sx, sy); // the bar's thumb glides with the cursor
      }

      raf = requestAnimationFrame(tick);
    };

    (async () => {
      try {
        const t0 = performance.now();
        const { lmk, delegate } = await createLandmarker(say);
        if (cancelled) {
          lmk.close();
          return;
        }
        landmarker = lmk;
        stats.delegate = delegate;
        stats.loadMs = Math.round(performance.now() - t0);
        console.info(`[hand] delegate: ${delegate}, model loaded in ${stats.loadMs} ms`);
        say("Hand tracking ready");
        tick();
      } catch (err) {
        console.error("[hand] startup failed:", err);
        say(`Hand tracking error: ${err.message}`);
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      if (slide?.el.isConnected) endSlide();
      clearHover();
      landmarker?.close();
    };
  }, [videoRef, flip]);

  return (
    <HandTrackingContext.Provider value={{ register, registerFrame, registerSwipe, status }}>
      {children}
      <div
        ref={cursorRef}
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          display: "none",
          width: 48,
          height: 48,
          borderRadius: "50%",
          border: "3px solid white",
          backgroundColor: "#ddd5d7",
          boxShadow: "0 0 12px rgba(0,0,0,0.4)",
          pointerEvents: "none",
          zIndex: 9999,
          transition: "background-color 0.1s ease",
        }}
      />
    </HandTrackingContext.Provider>
  );
}

export function useHandTracking() {
  const ctx = useContext(HandTrackingContext);
  if (!ctx) throw new Error("useHandPointer must be used inside <HandTrackingProvider>");
  return ctx;
}