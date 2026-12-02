import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { kyraApi } from "../../api/kyraClient.js";
import KyraLoader from "../../components/KyraLoader.jsx";
import AppHeader from "../../components/AppHeader.jsx";
import { useKyraSession } from "../../context/KyraSessionContext.jsx";
import { phaseOf } from "../../state/sessionReducer.js";
import "./AccountScreen.css";

/**
 * The account screen: the Kyra star in the header opens it. Figma: "Account" (2295:8388, Demo Prototype,
 * late November), with the short header ("constant": back and the star).
 *
 * With KYRA_CONTEXT_URL set on the backend: "Discover KYRA Context and claim your tokens now.", its QR,
 * and "Scan the QR code to experience the demo." During a visit the link ends ?visit=<claim code> (GET
 * /api/v2/kyra-context?session=<id>). Without KYRA_CONTEXT_URL, the same layout shows the visit's own
 * results QR (POST /api/v2/sessions/:id/results: undertone, colours, fit notes, and a look only if the
 * visitor took it home; private link, deleted after KEEP_HOURS), so that page stays reachable now that the
 * header has no profile icon.
 *
 * view: { kind: "context", qr } | { kind: "results", qr } | { kind: "loading", label } | { kind: "message", text }
 *   | { kind: "starting" } (still asking the backend which QR this mirror shows: nothing yet)
 */
export function AccountView({ view, header }) {
  const results = view.kind !== "context";
  return (
    <div className="screen account">
      {header}
      <div className="account__card" hidden={view.kind === "starting"}>
        <h1 className="account__title">{results ? "Scan the QR code to get more info" : "Discover KYRA Context and claim your tokens now."}</h1>
        {(view.kind === "context" || view.kind === "results") && (
          <div className="account__qr-block">
            <img
              className="account__qr"
              src={view.qr.qrDataUrl}
              alt={results ? "QR code: your results" : "QR code: KYRA Context"}
              width="525"
              height="525"
            />
            <p className="account__caption">
              {results
                ? "Get more information on your skin tone and fit analysis by scanning the above QR code."
                : "Scan the QR code to experience the demo."}
            </p>
            {results && view.qr.expiresAt && (
              <p className="account__expiry">
                The page is deleted on {new Date(view.qr.expiresAt).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}.
              </p>
            )}
          </div>
        )}
      </div>
      {view.kind === "loading" && <KyraLoader label={view.label} />}
      {view.kind === "message" && <p className="account__message">{view.text}</p>}
    </div>
  );
}

export default function AccountScreen() {
  const navigate = useNavigate();
  const { state } = useKyraSession();
  const session = state.session;
  const phase = phaseOf(session);
  const ready = phase === "results" && Boolean(session?.profile);
  // undefined: not asked yet; null: not set on this mirror (show the visit's results instead)
  const [context, setContext] = useState(undefined);
  const [qr, setQr] = useState(null);
  const [error, setError] = useState("");

  // During a visit the QR carries its claim code (the backend's session token), so KYRA Context knows
  // which visit claims its tokens; with no visit, the plain link.
  const visitId = session && phase !== "none" && phase !== "ended" ? session.id : null;
  useEffect(() => {
    let live = true;
    kyraApi
      .kyraContext(visitId)
      .then((answer) => live && setContext(answer?.url ? answer : null))
      .catch(() => live && setContext(null));
    return () => {
      live = false;
    };
  }, [visitId]);

  useEffect(() => {
    if (context !== null || !ready || qr) return undefined;
    let live = true;
    kyraApi
      .results(session.id)
      .then((answer) => live && setQr(answer))
      .catch((err) => live && setError(err.message));
    return () => {
      live = false;
    };
    // a new page when a look is taken home (session.kept changes)
  }, [context, ready, session?.id, session?.kept?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  let view;
  if (context === undefined) view = { kind: "starting" };
  else if (context) view = { kind: "context", qr: context };
  else if (!session || phase === "none" || phase === "ended") view = { kind: "message", text: "Your skin tone and fit results appear here once Kyra has taken your photo." };
  else if (!ready) view = { kind: "message", text: "Kyra is still working out your results. Try again in a moment." };
  else if (error) view = { kind: "message", text: error };
  else if (qr) view = { kind: "results", qr };
  else view = { kind: "loading", label: "Preparing your results" };

  // Back always returns to the screen the star was pressed on (even mid-visit: nothing is skipped or undone).
  return <AccountView view={view} header={<AppHeader onBack={() => navigate(-1)} onKyraClick={() => {}} />} />;
}
