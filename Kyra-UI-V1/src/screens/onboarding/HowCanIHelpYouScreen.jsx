import { useNavigate } from "react-router-dom";
import AppHeader from "../../components/AppHeader.jsx";
import { SHOPFOR, SPECIFIC_SCREEN, WHAT_ARE_YOU_LOOKING_FOR } from "../../lib/onboardingRoutes.js";
import OptionCard from "../../components/OptionCard.jsx";

/** Figma: Onboarding / "How can i help you" (variant B, 2043:8322) */
export default function HowCanIHelpYouScreen({ onJustBrowsing, onKnowWhatIWant }) {
  const navigate = useNavigate();
  const browse = onJustBrowsing || (() => navigate(WHAT_ARE_YOU_LOOKING_FOR));
  const specific = onKnowWhatIWant || (() => navigate(SPECIFIC_SCREEN));
  // Continue: "Who are we shopping for?" first, then "What are you looking for?" (Outfit / Pick a Piece).
  const shopFor = () => navigate(SHOPFOR);
  return (
    <div className="screen">
      <AppHeader />
      <div className="screen__content" style={{ gap: 251, marginTop: 184 }}>
        {/* <h1 className="title title--inset">How can I help you today?</h1> */}
        <h1 className="title title--inset">I am going to help you build an outfit for you.</h1>
        <div className="button-stack">
          {/* Speech isn't used: the two choices are replaced by one "Continue" (the "I'm just browsing" path).
          <OptionCard label="I’m just browsing" width="auto" onClick={browse} />
          <OptionCard label="I know what I’m looking for" width="auto" onClick={specific} />
          */}
          <OptionCard label="Continue" width="auto" onClick={shopFor} />
        </div>
      </div>
    </div>
  );
}
