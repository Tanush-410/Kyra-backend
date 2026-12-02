import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import AppHeader from "../../components/AppHeader.jsx";
import { BUILD_PROFILE, SHOPFOR } from "../../lib/onboardingRoutes.js";
import OptionCard from "../../components/OptionCard.jsx";

const MALE_PICKS = "/welcome/looking-for-today/surpriseme/shopfor/malepicks";
const FEMALE_PICKS = "/welcome/looking-for-today/surpriseme/shopfor/femalepicks";

/** Figma: Onboarding / "What r u looking for" (2043:13023) */
export default function WhatAreYouLookingForScreen({ onOutfit, onPickAPiece }) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const [params] = useSearchParams();
  // "Who are we shopping for?" comes first now and sends the gender here.
  const gender = state?.gender ?? params.get("gender");
  const known = gender === "female" || gender === "male";
  // Outfit: straight to the analysis (through Build your profile). Pick a piece: menswear or womenswear.
  // const outfit = onOutfit || (() => navigate(BUILD_PROFILE));
  // const piece = onPickAPiece || (() => navigate(SHOPFOR));
  // With the gender known: Outfit carries it as "outfit-<gender>" (lib/visitIntent.js reads the gender from the
  // category); Pick a Piece goes straight to that gender's pieces, without asking menswear / womenswear again.
  const outfitId = known ? `outfit-${gender}` : null;
  const outfit = onOutfit || (() => (outfitId ? navigate(`${BUILD_PROFILE}?category=${outfitId}`, { state: { id: outfitId } }) : navigate(BUILD_PROFILE)));
  const piece = onPickAPiece || (() => (known ? navigate(gender === "female" ? FEMALE_PICKS : MALE_PICKS) : navigate(SHOPFOR)));
  return (
    <div className="screen">
      <AppHeader />
      <div className="screen__content" style={{ gap: 300 }}>
        <h1 className="title title--inset">What are you looking for?</h1>
        <div className="button-row">
          <OptionCard label="Outfit" width="w500" onClick={outfit} />
          <OptionCard label="Pick a Piece" width="w500" onClick={piece} />
        </div>
      </div>
    </div>
  );
}
