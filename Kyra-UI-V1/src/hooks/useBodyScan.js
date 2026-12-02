import { useEffect, useRef, useState } from "react";
import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import { pickDelegate } from "../lib/mediapipeDelegate.js";
import { createSubjectPicker } from "../lib/primarySubject.js";

// Files served from /public (see setup steps in the README).
// const WASM_URL = "/mediapipe/wasm";
// const MODEL_URL = "/mediapipe/pose_landmarker_lite.task";
const WASM_URL = `${import.meta.env.BASE_URL}mediapipe/wasm`;
const MODEL_URL = `${import.meta.env.BASE_URL}mediapipe/pose_landmarker_lite.task`;
// ---- tuning knobs ----
const SCREEN_ASPECT = 1080 / 3840; // the camera feed is shown "cover" inside this portrait screen
const MIN_VISIBILITY = 0.5;        // how sure the model must be that a body point is visible
const EDGE_MARGIN = 0.01;          // body points this close to the edge count as cut off
// Head-to-ankle height as a fraction of what is shown; lower = "too far". 0.55 suits a laptop webcam. A fixed
// mirror camera with a calibrated standing spot (the Jetson: A4 height calibration) sees people smaller from
// that spot, so it sets VITE_MIN_BODY_HEIGHT lower: otherwise visitors are told to step off the spot.
const MIN_BODY_HEIGHT = (() => {
  const value = Number.parseFloat(import.meta.env.VITE_MIN_BODY_HEIGHT);
  return Number.isFinite(value) && value > 0 && value < 1 ? value : 0.55;
})();
const TOO_CLOSE_TORSO = 0.3;       // shoulders-to-hips height; bigger while cut off = too close
const SETTLE_MS = 400;             // a new verdict must hold this long before the message changes
const STILL_MS = 1000;             // full body must stay in position this long before counting down
const COUNT_FROM = 3;
// ---- speed knobs (slow devices such as the Jetson) ----
const POSE_INTERVAL_MS = 100;      // run pose at most ~10x per second; the preview keeps full speed in between
const POSE_BUSY_FACTOR = 1.5;      // if one pose call takes T ms, wait T*1.5 before the next one...
const POSE_MAX_WAIT_MS = 400;      // ...but never longer than this
const NUM_POSES = 2;               // looks for up to 2 people; the nearest is followed and the other ignored (1 is faster)

const NOSE = 0, L_SHOULDER = 11, R_SHOULDER = 12, L_HIP = 23, R_HIP = 24, L_ANKLE = 27, R_ANKLE = 28;

async function assertServed(url) {
  let res;
  try {
    res = await fetch(url, { cache: "no-store" });
  } catch {
    throw new Error(`cannot reach ${url}`);
  }
  const type = res.headers.get("content-type") || "";
  if (!res.ok || type.includes("text/html")) throw new Error(`missing file: ${url} (HTTP ${res.status})`);
}

async function createLandmarker() {
  await assertServed(`${WASM_URL}/vision_wasm_internal.js`);
  await assertServed(MODEL_URL);
  const vision = await FilesetResolver.forVisionTasks(WASM_URL);
  const make = (delegate) =>
    PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: "VIDEO",
      numPoses: NUM_POSES,
    });
  const { delegate } = pickDelegate();
  if (delegate === "GPU") {
    try {
      return { lmk: await make("GPU"), delegate: "GPU" };
    } catch (err) {
      console.warn("[body scan] GPU delegate failed, using CPU:", err?.message ?? err);
    }
  }
  return { lmk: await make("CPU"), delegate: "CPU" };
}

/** Decide what to tell the person, based on one frame of pose landmarks. */
function judge(poses, video) {
  // `poses` is the ONE person being followed (lib/primarySubject.js): anyone else in view is ignored.
  if (!poses || poses.length === 0) return "no-person";
  const lm = poses[0];

  // The part of the camera frame that is actually visible on the portrait screen.
  const videoAspect = (video.videoWidth || 4) / (video.videoHeight || 3);
  let x0 = 0, x1 = 1, y0 = 0, y1 = 1;
  if (videoAspect > SCREEN_ASPECT) {
    x0 = (1 - SCREEN_ASPECT / videoAspect) / 2;
    x1 = 1 - x0;
  } else {
    y0 = (1 - videoAspect / SCREEN_ASPECT) / 2;
    y1 = 1 - y0;
  }
  const nx = (p) => (p.x - x0) / (x1 - x0);
  const ny = (p) => (p.y - y0) / (y1 - y0);
  const inView = (p) =>
    (p.visibility ?? 1) > MIN_VISIBILITY &&
    nx(p) > EDGE_MARGIN && nx(p) < 1 - EDGE_MARGIN &&
    ny(p) > EDGE_MARGIN && ny(p) < 1 - EDGE_MARGIN;

  const head = lm[NOSE], lA = lm[L_ANKLE], rA = lm[R_ANKLE];
  const fullBodyShown = inView(head) && inView(lA) && inView(rA);

  if (!fullBodyShown) {
    const shoulderY = (ny(lm[L_SHOULDER]) + ny(lm[R_SHOULDER])) / 2;
    const hipY = (ny(lm[L_HIP]) + ny(lm[R_HIP])) / 2;
    return hipY - shoulderY > TOO_CLOSE_TORSO ? "too-close" : "out-of-frame";
  }

  const bodyHeight = (ny(lA) + ny(rA)) / 2 - ny(head);
  return bodyHeight < MIN_BODY_HEIGHT ? "too-far" : "ok";
}

/**
 * Guides someone into position, counts down, and takes a photo.
 *
 * state: "loading" | "no-person" | "out-of-frame" | "too-far" | "too-close" | "multiple"
 *        | "hold" (in position, waiting a moment) | "countdown" | "captured" | "error"
 * count: 3, 2, 1 during the countdown, otherwise null
 * onCapture(photoDataUrl): called once with a JPEG data URL
 *
 * Pose runs at most every POSE_INTERVAL_MS (longer if calls are slow, capped at
 * POSE_MAX_WAIT_MS), not on every video frame, so the page keeps drawing the preview.
 * Live stats for debugging: window.__kyraPose
 */
export function useBodyScan({ videoRef, onCapture, enabled = true }) {
  const [state, setState] = useState("loading");
  const [count, setCount] = useState(null);
  const [error, setError] = useState(null);
  const captureRef = useRef(onCapture);
  captureRef.current = onCapture;

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let raf = 0;
    let landmarker = null;
    let lastVideoTime = -1;
    let nextPoseAt = 0;
    const subjects = createSubjectPicker();

    let committed = "loading";
    let pending = "loading";
    let pendingSince = 0;
    let phase = "guiding"; // guiding | countdown | captured
    let okSince = null;
    let countStart = 0;

    const stats = { delegate: null, loadMs: 0, firstCallMs: 0, calls: 0, avgMs: 0, lastMs: 0, waitMs: POSE_INTERVAL_MS };
    window.__kyraPose = stats;

    const getVideo = () =>
      videoRef?.current ?? Array.from(document.querySelectorAll("video")).find((v) => v.srcObject) ?? null;

    const capture = (video) => {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d").drawImage(video, 0, 0);
      phase = "captured";
      setCount(null);
      setState("captured");
      captureRef.current?.(canvas.toDataURL("image/jpeg", 0.92));
    };

    const tick = () => {
      if (cancelled || phase === "captured") return;
      const video = getVideo();

      if (
        video &&
        video.readyState >= 2 &&
        video.currentTime !== lastVideoTime &&
        performance.now() >= nextPoseAt
      ) {
        lastVideoTime = video.currentTime;
        const now = performance.now();
        const poses = landmarker.detectForVideo(video, now).landmarks;
        const ms = performance.now() - now;

        stats.calls += 1;
        stats.lastMs = ms;
        if (stats.calls === 1) {
          // The first call includes one-time warm-up; don't let it set the pace.
          stats.firstCallMs = ms;
          nextPoseAt = performance.now() + POSE_INTERVAL_MS;
        } else {
          stats.avgMs = stats.calls === 2 ? ms : stats.avgMs * 0.9 + ms * 0.1;
          const wait = Math.min(POSE_MAX_WAIT_MS, Math.max(POSE_INTERVAL_MS, ms * POSE_BUSY_FACTOR));
          stats.waitMs = wait;
          nextPoseAt = now + wait;
        }

        // Several people in view: follow the nearest, most central one and ignore the rest.
        const subject = subjects.pick(poses);
        stats.people = poses.length;
        stats.subjectBox = subject?.box ?? null;
        const verdict = judge(subject ? [subject.pose] : [], video);

        if (verdict !== pending) {
          pending = verdict;
          pendingSince = now;
        }
        if (pending !== committed && now - pendingSince >= SETTLE_MS) committed = pending;

        if (phase === "guiding") {
          if (committed === "ok") {
            setState("hold");
            okSince = okSince ?? now;
            if (now - okSince >= STILL_MS) {
              phase = "countdown";
              countStart = now;
              setState("countdown");
              setCount(COUNT_FROM);
            }
          } else {
            okSince = null;
            setState(committed);
          }
        } else if (phase === "countdown") {
          if (committed !== "ok") {
            // they moved out of position: cancel and guide again
            phase = "guiding";
            okSince = null;
            setCount(null);
            setState(committed);
          } else {
            const n = COUNT_FROM - Math.floor((now - countStart) / 1000);
            if (n <= 0) {
              capture(video);
              return;
            }
            setCount(n);
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };

    (async () => {
      try {
        const t0 = performance.now();
        const { lmk, delegate } = await createLandmarker();
        if (cancelled) {
          lmk.close();
          return;
        }
        landmarker = lmk;
        stats.delegate = delegate;
        stats.loadMs = Math.round(performance.now() - t0);
        console.info(`[body scan] pose delegate: ${delegate}, model loaded in ${stats.loadMs} ms`);
        tick();
      } catch (err) {
        console.error("[body scan] startup failed:", err);
        setError(err.message);
        setState("error");
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      landmarker?.close();
    };
  }, [videoRef, enabled]);

  return { state, count, error };
}
