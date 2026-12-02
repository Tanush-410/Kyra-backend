import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { API_BASE, CAMERA_SOURCE, getToken } from "../config.js";
import { startMjpegStream } from "../lib/mjpegStream.js";

const CameraContext = createContext(null);

// Browser camera only: how the physical camera is mounted. The Jetson's camera sits on its side, so its raw
// 1280x720 frame is turned into an upright 720x1280 frame once, here, so the preview, the pose check, hand
// tracking and the uploaded photo all agree (and match Kyra-EtoE's A4 height calibration).
// VITE_CAMERA_ROTATE in .env.local: none (default) | ccw90 | cw90 | 180
const ROTATE = String(import.meta.env.VITE_CAMERA_ROTATE || "none").toLowerCase();
const SWAP = ROTATE === "ccw90" || ROTATE === "cw90";

// Sets the canvas transform so drawImage(video, 0, 0) lands rotated. w, h: the RAW video size.
function setRotation(ctx, w, h) {
  if (ROTATE === "ccw90") ctx.setTransform(0, -1, 1, 0, 0, w);
  else if (ROTATE === "cw90") ctx.setTransform(0, 1, -1, 0, h, 0);
  else if (ROTATE === "180") ctx.setTransform(-1, 0, 0, -1, w, h);
  else ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/**
 * Opens this browser's webcam (1280x720 ideal) and, when VITE_CAMERA_ROTATE says the camera is mounted
 * turned, returns a rotated stream drawn through a canvas. Returns { stream, stop }.
 */
async function openBrowserCamera(rawVideo) {
  const raw = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  if (ROTATE === "none" || !rawVideo) {
    return { stream: raw, stop: () => raw.getTracks().forEach((t) => t.stop()) };
  }

  rawVideo.srcObject = raw;
  await rawVideo.play().catch(() => {});
  if (rawVideo.readyState < 2) {
    await new Promise((resolve) => rawVideo.addEventListener("loadeddata", resolve, { once: true }));
  }

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  let raf = 0;
  let stopped = false;
  const draw = () => {
    if (stopped) return;
    const w = rawVideo.videoWidth;
    const h = rawVideo.videoHeight;
    if (rawVideo.readyState >= 2 && w && h) {
      const cw = SWAP ? h : w;
      const ch = SWAP ? w : h;
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw; // resizing resets the transform
        canvas.height = ch;
      }
      setRotation(ctx, w, h);
      ctx.drawImage(rawVideo, 0, 0);
    }
    raf = requestAnimationFrame(draw);
  };
  draw(); // size the canvas before capturing the stream
  const rotated = canvas.captureStream(30);

  return {
    stream: rotated,
    stop: () => {
      stopped = true;
      cancelAnimationFrame(raf);
      raw.getTracks().forEach((t) => t.stop());
      rotated.getTracks().forEach((t) => t.stop());
      // React StrictMode (npm run dev) runs the effect twice and both runs share this element: only clear
      // it if it still plays this run's stream, or the cancelled first run would blank the second.
      if (rawVideo.srcObject === raw) rawVideo.srcObject = null;
    },
  };
}

/**
 * One camera stream for the whole app (hand tracking, wave detection, the camera feed), kept alive across
 * screens in a hidden <video>.
 *
 * source "backend" (default): the KYRA backend owns the camera (its sidecar measures and captures the
 *   visitor). This shows the backend's live preview, which is already mirrored. One owner means no
 *   "camera in use" errors (Windows allows only one program per camera).
 * source "browser": this browser's own webcam (VITE_CAMERA_SOURCE=browser). Not mirrored.
 *
 * value: { videoRef, streamRef, mirrored, source, status, error }
 *   mirrored: the frames are already mirror images, so nothing should flip them again.
 */
export function CameraProvider({ children, source = CAMERA_SOURCE }) {
  const videoRef = useRef(null);
  const rawRef = useRef(null); // browser camera with VITE_CAMERA_ROTATE: plays the raw, unrotated stream
  const streamRef = useRef(null);
  const [status, setStatus] = useState("connecting");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let stop = () => {};

    const attach = async (stream) => {
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    };

    if (source === "backend") {
      const token = getToken();
      const preview = startMjpegStream({
        url: `${API_BASE}/api/v2/preview.mjpg`,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        onStatus: (next, message = "") => {
          if (cancelled) return;
          setStatus(next);
          setError(message);
        },
      });
      stop = preview.stop;
      attach(preview.stream);
    } else {
      (async () => {
        try {
          const camera = await openBrowserCamera(rawRef.current);
          if (cancelled) {
            // StrictMode runs this effect twice in dev; don't leak the first stream.
            camera.stop();
            return;
          }
          stop = camera.stop;
          setStatus("running");
          await attach(camera.stream);
        } catch (err) {
          console.error("Global camera access failed:", err);
          if (!cancelled) {
            setStatus("error");
            setError(err.message);
          }
        }
      })();
    }

    return () => {
      cancelled = true;
      stop();
      streamRef.current = null;
    };
  }, [source]);

  const value = { videoRef, streamRef, mirrored: source === "backend", source, status, error };

  return (
    <CameraContext.Provider value={value}>
      {/* Kept off-screen rather than display:none, which can stop frame decoding. */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        style={{
          position: "fixed",
          left: -9999,
          top: 0,
          width: 640,
          height: 480,
          opacity: 0,
          pointerEvents: "none",
        }}
      />
      {/* The raw camera (only with VITE_CAMERA_ROTATE): after the main video, so "the first <video> with a stream" stays the rotated one. */}
      <video
        ref={rawRef}
        autoPlay
        playsInline
        muted
        style={{ position: "fixed", left: -9999, top: 0, width: 640, height: 480, opacity: 0, pointerEvents: "none" }}
      />
      {children}
    </CameraContext.Provider>
  );
}

export function useCamera() {
  const ctx = useContext(CameraContext);
  if (!ctx) throw new Error("useCamera must be used inside <CameraProvider>");
  return ctx;
}
