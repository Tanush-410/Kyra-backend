import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { kyraApi } from "../api/kyraClient.js";
import { useKyraSession } from "../context/KyraSessionContext.jsx";
import { armText } from "../lib/nfcLog.js";
import { BYE_PATH } from "../lib/shopRoutes.js";

// The longest "I'm done" waits for the backend before going on to Bye anyway.
const ARM_WAIT_MS = 2500;

/**
 * "I'm done" (the look, Rate and changes, checkout): the visit is complete.
 *
 * Kyra tags (nfc/README.md): there is no tag screen. The backend is told the visit is complete
 * (POST …/nfc/arm) while the visit still exists; a blank tag held to the reader in the next few minutes
 * then gets this visit's https://kyra.style/c/<session id> (a pointer only for now).
 * Then Bye ends the visit exactly as before. What the reader does is logged in the browser console only
 * ("[kyra-nfc] …", lib/nfcLog.js). A backend without tags (NFC_TAGS=false), or one that doesn't answer
 * quickly, never holds up Bye.
 */
export function useFinishVisit() {
  const navigate = useNavigate();
  const { state } = useKyraSession();
  const sessionId = state.session && !state.session.ended ? state.session.id : null;
  return useCallback(async () => {
    if (sessionId) {
      const nfc = await Promise.race([
        kyraApi.nfcArm(sessionId).catch((error) => ({ armed: false, error: error.message })),
        new Promise((resolve) => setTimeout(() => resolve({ armed: false, error: "The backend didn't answer in time." }), ARM_WAIT_MS)),
      ]);
      const line = armText(nfc); // the browser console only, never on the mirror
      if (line) console.log(line);
    }
    navigate(BYE_PATH, { replace: true }); // Bye ends the visit
  }, [sessionId, navigate]);
}
