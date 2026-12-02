import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import AppHeader from "../../components/AppHeader.jsx";
import { useCartTool } from "../../hooks/useCartTool.js";
import KyraLoader from "../../components/KyraLoader.jsx";
import OptionCard from "../../components/OptionCard.jsx";
import Toast from "../../components/Toast.jsx";
import { useKyraSession } from "../../context/KyraSessionContext.jsx";
import { useResultsSession } from "../../hooks/useResultsSession.js";
import { useToast } from "../../hooks/useToast.js";
import { editFeedback, editPieces, INTENTS } from "../../lib/editFeedback.js";
import { SUGGESTIONS_PATH } from "../../lib/shopRoutes.js";
import { activeOption, isDesigning } from "../../state/sessionReducer.js";
import "./EditLookScreen.css";

const asset = (path) => `${import.meta.env.BASE_URL}${path}`;
/**
 * Figma: "Edit" (2043:13659). step: "piece" (What would you like to edit?) -> "intent" (What's on your
 * mind?, Demo Prototype "Surprise me" 2427:7455: Something similar / Something different) -> "working"
 * (Let's find what you're looking for). busy: a round is already being designed, so choices wait.
 * Back is the header's arrow (onBack): a step back, or out to Suggestions from the first step.
 */
export function EditView({ step, gender, outfit, busy, onPiece, onIntent, onBack }) {
  const pieces = editPieces(gender);
  const cart = useCartTool();
  return (
    <div className="screen edit">
      <AppHeader {...cart} onBack={step === "working" ? undefined : onBack} back={step !== "working"} />
      {step === "working" && (
        <>
          <div className="screen__content">
            <h1 className="title">Let’s find what you’re looking for</h1>
          </div>
          <KyraLoader label="Designing new looks" />
        </>
      )}
      {step === "piece" && (
        <div className="screen__content edit__content">
          <h1 className="title">What would you like to edit?</h1>
          <p className="edit__outfit">{outfit}</p>
          <div className="option-grid">
            {pieces.map((p, i) => (
              <div key={p.key} className={i === pieces.length - 1 && pieces.length % 2 ? "option-grid__span" : undefined}>
                <OptionCard label={p.label} icon={asset(p.icon)} iconWidth={p.iconWidth} width="w500" onClick={() => onPiece(p.key)} disabled={busy} />
              </div>
            ))}
          </div>
        </div>
      )}
      {step === "intent" && (
        <div className="edit__intent">
          <h1 className="title edit__intent-title">What’s on your mind?</h1>
          <div className="edit__intent-actions">
            {INTENTS.map((intent) => (
              <OptionCard key={intent.key} label={intent.label} width="w633" onClick={() => onIntent(intent)} disabled={busy} />
            ))}
          </div>
        </div>
      )}
      {busy && step !== "working" && <p className="edit__busy">Kyra is still designing your last request…</p>}
    </div>
  );
}

export default function EditLookScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const session = useResultsSession();
  const { state, redesigning, redesign } = useKyraSession();
  const { toast, showToast } = useToast();
  // A product card can open this for one piece (state.piece), and "Find something different" goes
  // straight to the redesign (state.intent "different").
  const startPiece = location.state?.piece || null;
  const [step, setStep] = useState(startPiece ? "intent" : "piece");
  const [piece, setPiece] = useState(startPiece);
  const auto = useRef(false);
  useEffect(() => {
    if (auto.current || !session || !startPiece || location.state?.intent !== "different") return;
    auto.current = true;
    submit("different"); // eslint-disable-line no-use-before-define
  }); // eslint-disable-line react-hooks/exhaustive-deps
  if (!session) return null;

  // The outfit being edited: the one Suggestions opened this for, else the look on screen.
  const target = location.state?.round ? session.rounds[location.state.round]?.find((o) => o.option === location.state.option) : null;
  const option = target || activeOption(session);
  const busy = isDesigning(state.session, redesigning);

  // One redesign: a new round of three, its first look rendered. The context drops a second one.
  const submit = async (intentKey) => {
    if (!option || busy) return;
    setStep("working");
    const answer = await redesign(editFeedback({ option, piece, intent: intentKey }));
    if (answer) {
      navigate(SUGGESTIONS_PATH, { replace: true, state: { edited: true } });
      return;
    }
    setStep("intent");
    showToast("Please try again", "error");
  };
  const back = () => {
    if (step === "piece") navigate(SUGGESTIONS_PATH);
    else setStep("piece");
  };

  return (
    <div className="edit-wrap">
      <EditView
        step={step}
        gender={session.gender}
        outfit={option ? `Editing “${option.title}”` : ""}
        busy={busy && step !== "working"}
        onPiece={(key) => {
          setPiece(key);
          setStep("intent");
        }}
        onIntent={(chosen) => submit(chosen.key)}
        onBack={back}
      />
      <Toast toast={toast} />
    </div>
  );
}
