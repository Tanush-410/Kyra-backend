import { useEffect, useState } from "react";
import { useKyraSession } from "../context/KyraSessionContext.jsx";

// Longest a phase may stay on screen if the "off" never arrives (the sidecar's whole flash takes about 1.5 s).
const MAX_PHASE_MS = 3000;

const STYLE = {
  position: "fixed",
  inset: 0,
  zIndex: 20000,
  pointerEvents: "none",
};

/**
 * The screen flash for the skin reading (sidecar flash.py, SKIN_SCREEN_FLASH=true): straight after the 3-2-1
 * countdown the whole screen goes black, then white, so the camera can see the face lit by the screen alone.
 * Outside the scaled kiosk frame so it covers the entire display.
 */
export default function ScreenFlash() {
  const { state } = useKyraSession();
  const flash = state.flash;
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    setExpired(false);
    if (!flash) return undefined;
    const timer = setTimeout(() => setExpired(true), MAX_PHASE_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  if (!flash || expired) return null;
  return <div aria-hidden="true" data-screen-flash={flash.phase} style={{ ...STYLE, background: flash.phase === "light" ? "#fff" : "#000" }} />;
}
