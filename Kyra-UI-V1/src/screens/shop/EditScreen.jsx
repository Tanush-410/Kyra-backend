import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import OptionCard from "../../components/OptionCard.jsx";
import ProductCard from "../../components/ProductCard.jsx";
import ShopHeader from "../../components/ShopHeader.jsx";
import Toast from "../../components/Toast.jsx";
import { useKyraSession } from "../../context/KyraSessionContext.jsx";
import {
  categoryLabel,
  productFromItem,
  productsForLook,
  replacementProduct,
} from "../../data/shopPlaceholders.js";
import { useSessionGuard } from "../../hooks/useSessionGuard.js";
import { useToast } from "../../hooks/useToast.js";
import { RESULTS_PATH, SHOP_PATH } from "../../lib/shopRoutes.js";
import { activeOption, editsForLook, keyOf } from "../../state/sessionReducer.js";
import "./shop.css";

const CATEGORIES = [
  { key: "top", label: "Tops", icon: "tops" },
  { key: "bottom", label: "Bottoms", icon: "bottoms" },
  { key: "onepiece", label: "Dresses", icon: "dress-women" },
  { key: "shoes", label: "Shoes", icon: "shoes" },
  { key: "accessory", label: "Accessories", icon: "bag-women" },
];

// Figma "What's on your mind?" (Demo Prototype "Surprise me", 2427:7455): two choices; the spoken
// "Suggest changes" / "I know what I want" of the earlier frame are gone.
const THOUGHTS = [
  { id: "similar", label: "Something similar" },
  { id: "different", label: "Something different" },
];

const SINGULAR = { top: "top", bottom: "bottom", onepiece: "dress", shoes: "shoe", accessory: "accessory" };

/** Figma: "Edit" — three steps per piece. Replacements are placeholders until the catalogue exists. */
export default function EditScreen() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const session = useSessionGuard();
  const { state, editPiece } = useKyraSession();
  const { toast, showToast } = useToast();

  const queryCategory = searchParams.get("category");
  const initialCategory = CATEGORIES.some((entry) => entry.key === queryCategory) ? queryCategory : null;
  const [category, setCategory] = useState(initialCategory);
  const [step, setStep] = useState(initialCategory ? 2 : 1);
  const [mode, setMode] = useState(null);
  const [variant, setVariant] = useState(0);

  const option = activeOption(session);
  const round = session?.active?.round ?? session?.currentRound ?? 0;
  const lookKey = option ? keyOf(round, option.option) : null;
  const products = option ? productsForLook(option, lookKey, editsForLook(state.shop, lookKey)) : [];
  const baseProduct =
    (category && products.find((product) => product.category === category)) ||
    (category
      ? productFromItem(
          { category, name: categoryLabel(category), colorName: "Neutral" },
          { lookKey: lookKey || "edit", index: 99 },
        )
      : null);
  const variantOffset = mode === "different" ? 1 : 0;
  const replacement = baseProduct ? replacementProduct(baseProduct, variant + variantOffset) : null;

  const chooseCategory = (key) => {
    setCategory(key);
    setMode(null);
    setVariant(0);
    setStep(2);
  };

  const chooseThought = (id) => {
    setVariant(0);
    setMode(id);
    setStep(3);
  };

  const pick = () => {
    if (!lookKey || !category || !replacement) {
      showToast("This look isn't ready yet", "error");
      return;
    }
    editPiece({ key: lookKey, category, product: replacement });
    showToast("Piece updated");
    navigate(SHOP_PATH);
  };

  // The header's back arrow: a step back, and out to the look from the first step.
  const back = () => {
    if (step === 3) setStep(2);
    else if (step === 2) setStep(1);
    else navigate(RESULTS_PATH);
  };

  if (!session) return <div className="screen" />;

  return (
    <div className="screen">
      <ShopHeader onBack={back} />
      <main className="screen__content shop">
        {step === 1 && (
          <>
            <h1 className="title title--h4">What would you like to edit?</h1>
            <p className="edit__intro">Pick the piece you want to change. You'll choose how in the next step.</p>
            <div className="option-grid">
              {CATEGORIES.map((entry, index) => (
                <div key={entry.key} className={index === CATEGORIES.length - 1 ? "option-grid__span" : undefined}>
                  <OptionCard
                    label={entry.label}
                    icon={`${import.meta.env.BASE_URL}assets/icons/${entry.icon}.png`}
                    iconWidth={150}
                    width="w500"
                    onClick={() => chooseCategory(entry.key)}
                  />
                </div>
              ))}
            </div>
            <button type="button" className="shop-button shop-button--ghost" onClick={() => navigate(RESULTS_PATH)}>
              Cancel
            </button>
          </>
        )}

        {step === 2 && (
          <>
            <h1 className="title title--h4">What's on your mind?</h1>
            <p className="edit__intro">Editing: {categoryLabel(category)}</p>
            <div className="edit__thoughts">
              {THOUGHTS.map((thought) => (
                <OptionCard key={thought.id} label={thought.label} width="w633" onClick={() => chooseThought(thought.id)} />
              ))}
            </div>
          </>
        )}


        {step === 3 && replacement && (
          <>
            <h1 className="title title--h4">A new {SINGULAR[category] || "piece"}</h1>
            <p className="edit__intro">
              This is a placeholder replacement for the piece in your look.
            </p>
            <ProductCard product={replacement} wide />
            <p className="edit__note">
              Replacement pieces are placeholders until the store catalogue is connected. Nothing is sent to a shop yet.
            </p>
            <div className="shop__actions">
              <button type="button" className="shop-button" onClick={pick}>
                Pick options
              </button>
              <button type="button" className="shop-button shop-button--ghost" onClick={() => setVariant((current) => current + 1)}>
                Find something different
              </button>
              <button type="button" className="shop-button shop-button--ghost" onClick={back}>
                Back
              </button>
            </div>
          </>
        )}
      </main>
      <Toast toast={toast} />
    </div>
  );
}
