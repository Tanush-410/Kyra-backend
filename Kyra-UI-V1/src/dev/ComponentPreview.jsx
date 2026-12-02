import { useState } from "react";
import { useParams } from "react-router-dom";
import AppHeader from "../components/AppHeader.jsx";
import Dialog from "../components/Dialog.jsx";
import KyraLoader from "../components/KyraLoader.jsx";
import Toast from "../components/Toast.jsx";
import { COPY } from "../lib/guidanceCopy.js";
import { ConsentView } from "../screens/onboarding/ConsentScreen.jsx";
import { HoldStillView } from "../screens/onboarding/HoldStillScreen.jsx";
import { FitAnalysisView } from "../screens/results/FitAnalysisScreen.jsx";
import { SkinToneView } from "../screens/results/SkinToneScreen.jsx";
import { SuggestionsView } from "../screens/results/SuggestionsScreen.jsx";
import { TryOnView } from "../screens/results/TryOnScreen.jsx";
import { EditView } from "../screens/results/EditLookScreen.jsx";
import EndScreen from "../components/EndScreen.jsx";
import { AccountView } from "../screens/shop/AccountScreen.jsx";
import LookShortcut from "../components/LookShortcut.jsx";
import { paletteRoles } from "../lib/colourRoles.js";
import { fitValues } from "../lib/fitAnalysis.js";
import { RateView } from "../screens/results/RateLookScreen.jsx";
import { useRef } from "react";
import ShopHeader from "../components/ShopHeader.jsx";
import { useKyraSession } from "../context/KyraSessionContext.jsx";
import { usePinchDrop } from "../hooks/useHandSwipe.js";
import { addLookToCart } from "../lib/lookCart.js";
import { cartSubtotal } from "../state/sessionReducer.js";
import { backendUrl } from "../api/kyraClient.js";

const noop = () => {};

/**
 * Development only (npm run dev): the shared pieces on a blank screen, for screenshot checks against
 * Figma. Not in the production build. Open /dev/<name>: header, toast, error, dialog, menu, loader;
 * whole screens: consent, consent-noqr, consent-error, too-far, out-of-frame, too-close, camera-loading,
 * hold, count, flash, allset, skin-tone, skin-tone-mst, skin-analysing, fit, fit-measured, fit-noscan, fit-outline, fit-ai, skin-tone-ai, suggestions,
 * suggestions-2, suggestions-none, suggestions-busy, tryon, tryon-loading, tryon-failed, tryon-text,
 * edit-piece, edit-piece-male, edit-intent, edit-voice, edit-working, edit-busy, great, perfect, bye,
 * still-here, rate, rate-open (a change open: tap or pinch outside it to close).
 */

const SAMPLE_RATING = {
  score: 6.5,
  verdict: "A clean base: three small changes lift it.",
  changes: [
    { id: 1, category: "shoes", name: "White leather sneakers", points: 1, tags: ["Clean", "Casual"], why: ["Lightens the whole look."], hex: "#f2f0ea" },
    { id: 2, category: "accessory", name: "A thin gold chain", points: 1, tags: ["Warm"], why: ["Picks up your warm undertone."], hex: "#c9a25a" },
    { id: 3, category: "hair", name: "Hair tucked behind the ears", points: 0.5, tags: [], why: [], hex: "#3a2a20" },
  ],
};

function RateOpenPreview() {
  const [open, setOpen] = useState(1);
  return <RateView now={new Date(2026, 10, 13, 15, 20)} weather={null} rating={SAMPLE_RATING} seen={new Set([1])} open={open} onOpen={setOpen} onClose={() => setOpen(null)} photoFor={() => null} final={false} onFinal={noop} onDone={noop} onKeep={noop} />;
}

/** Pick and drop on the try-on picture with the real drop handling (the cart is the real cart state). */
function TryOnDragPreview() {
  const lookRef = useRef(null);
  const { state, addToCart } = useKyraSession();
  const [last, setLast] = useState("");
  usePinchDrop(lookRef, async (target) => {
    if (target === "cart") {
      const added = await addLookToCart({ option: { ...SAMPLE_OPTIONS[0], round: 1, option: 1 }, shop: state.shop, addToCart });
      setLast(`cart: ${added} pieces`);
    } else setLast(`bin`);
  });
  return (
    <>
      <TryOnView view={{ kind: "ready", option: SAMPLE_OPTIONS[0], render: { imageDataUrl: `${import.meta.env.BASE_URL}assets/brand/final_silhoutte.png` } }} actions={TRYON_ACTIONS} header={<ShopHeader onExit={noop} />} lookRef={lookRef} draggable />
      <output id="drag-result" data-last={last} data-cart={state.shop.cart.length} data-total={cartSubtotal(state.shop)} data-prices={state.shop.cart.map((i) => i.price).join(",")} />
    </>
  );
}

const PREVIEWS = {
  "tryon-drag": () => <TryOnDragPreview />,
  "rate-open": () => <RateOpenPreview />,
  rate: () => <RateView now={new Date(2026, 10, 13, 15, 20)} weather={{ temperatureC: 14, kind: "cloudy" }} rating={SAMPLE_RATING} seen={new Set()} open={null} onOpen={noop} onClose={noop} photoFor={() => null} final={false} onFinal={noop} onDone={noop} onKeep={noop} />,
  header: () => <AppHeader onBack={noop} onBin={noop} onCart={noop} />,
  "header-constant": () => <AppHeader onBack={noop} />,
  "header-filter": () => <AppHeader onBack={noop} onBin={noop} onCart={noop} onFilter={noop} />,
  toast: () => (
    <>
      <AppHeader onBin={noop} onCart={noop} />
      <Toast>Outfit added to cart</Toast>
    </>
  ),
  error: () => (
    <>
      <AppHeader onBin={noop} onCart={noop} />
      <Toast kind="error">Please try again</Toast>
    </>
  ),
  dialog: () => (
    <>
      <AppHeader onBin={noop} onCart={noop} />
      <Dialog
        title="Discard Item"
        actions={[
          { label: "Keep Item", onClick: noop },
          { label: "Remove from Cart", onClick: noop },
        ]}
      >
        <p>Are you sure you want to discard this item?</p>
      </Dialog>
    </>
  ),
  menu: () => (
    <>
      <AppHeader onBin={noop} onCart={noop} />
      <Dialog
        label="Options"
        actions={[
          { label: "Edit Outfit", onClick: noop },
          { label: "Virtual try-on", onClick: noop },
          { label: "More like this", onClick: noop },
        ]}
      />
    </>
  ),
  loader: () => (
    <>
      <AppHeader onBin={noop} onCart={noop} />
      <KyraLoader />
    </>
  ),
};

// A sample QR (any image works for a layout check; the real one comes from GET /api/v2/privacy).
const SAMPLE_QR = { url: "https://example.invalid/privacy", qrDataUrl: `${import.meta.env.BASE_URL}assets/brand/kyra-logo.png` };

// The Figma card's example colours (sampled from design/export-1, Component 80).
const FIGMA_COLOURS = [["Olive", "#6D6A4C"], ["Camel", "#A28268"], ["Deep Teal", "#445D62"], ["Plum", "#7C536C"], ["Terracotta", "#B25F49"]].map(([name, hex]) => ({ name, hex }));
const SAMPLE_VIEW = { undertone: "neutral", sure: true, olive: false, skinHex: "#CAB8A6", palette: FIGMA_COLOURS, metals: ["silver", "rose gold"], statement: "" };
const SAMPLE_SESSION = { rounds: { 1: [{ option: 1, title: "Look 1", items: [] }] }, currentRound: 1, active: { round: 1, option: 1 }, renders: { "1.1": { status: "rendering" } } };
// A visitor measured by Kyra-EtoE (the Jetson): HMR body measurements scaled to the A4-calibrated height.
const SAMPLE_ETOE_PROFILE = {
  kyraEtoe: {
    heightCm: 168,
    fit: { inputHeightCm: 168, measurements: { shoulder_width: 39.5, chest_circumference: 92.4, waist_circumference: 76.1, hip_circumference: 98.3, inseam: 76.8, neck_circumference: 34.2, thigh_circumference: 55.1, arm_length: 57.3 } },
  },
};
const SAMPLE_FIT_VALUES = fitValues(SAMPLE_ETOE_PROFILE);
// The AI's colour and fit analysis (backend lib/analysis.js), as the kiosk receives it.
const SAMPLE_AI_PALETTE = [
  { name: "Camel", hex: "#C19A6B", role: "Core", reason: "Soft camel blends with your warm, golden skin." },
  { name: "Olive", hex: "#6B7036", role: "Core", reason: "Earthy olive echoes the warmth in your skin." },
  { name: "Teal", hex: "#1E7A73", role: "Supporting", reason: "A cool contrast your warm skin carries well." },
  { name: "Navy", hex: "#1F2A44", role: "Supporting", reason: "Deep, calm and easy next to warm tones." },
  { name: "Rust", hex: "#A8471E", role: "Accent", reason: "Rust lights up your golden undertone." },
];
const SAMPLE_ANALYSIS = {
  source: "ai",
  guides: {
    shoulders: { mapping: "SHOULDERS → WAIST", title: "Balanced shoulder line", piece: "Wrap top", tip: "Your 40 cm shoulders taper gently to the waist: a wrap top in Teal follows that line." },
    bust: { mapping: "BUST → WAIST", title: "Open the neckline", piece: "V-neck blouse", tip: "A V-neck in Camel draws a clean vertical line above your waist." },
    waist: { mapping: "WAIST → HIPS", title: "Mark your waist", piece: "Belted trousers", tip: "Belted high-rise trousers in Olive define your 76 cm waist." },
    hips: { mapping: "HIPS → SHOULDERS", title: "Smooth the hip line", piece: "Straight-leg jeans", tip: "Straight-leg jeans in Navy skim your hips and balance your shoulders." },
    legs: { mapping: "HEIGHT → INSEAM", title: "Lengthen your legs", piece: "High-rise trousers", tip: "At 168 cm with a 77 cm inseam, high-rise trousers in Camel lengthen the leg." },
  },
  levers: [
    { category: "Tops", title: "Structured shirt", color: { name: "Teal", hex: "#1E7A73" }, short_tip: "Adds definition above the waist." },
    { category: "Bottoms", title: "Wide-leg trousers", color: { name: "Camel", hex: "#C19A6B" }, short_tip: "Balances your hips with your shoulders." },
    { category: "Accessories", title: "Long pendant", color: { name: "Rust", hex: "#A8471E" }, short_tip: "Draws the eye down the centre." },
  ],
};
const SAMPLE_ROLES = paletteRoles(FIGMA_COLOURS);
const shortcut = (primary) => <LookShortcut session={SAMPLE_SESSION} primary={primary} statusBelow={primary} label={primary ? "Continue" : undefined} onOpen={noop} />;

// Three outfits shaped like the backend's options (outfit-design.js).
const item = (category, name, colorName, hex, fit, material) => ({ category, name, colorName, hex, fit, material });
const SAMPLE_OPTIONS = [
  { option: 1, title: "Terracotta casual", summary: "", items: [item("top", "Relaxed cotton shirt", "Terracotta", "#C8643B", "relaxed", "cotton"), item("bottom", "High-rise straight jeans", "Camel", "#C19A6B", "straight", "denim"), item("shoes", "Clean leather sneakers", "Cream", "#EFE3C6", "", "leather"), item("accessory", "Woven crossbody bag", "Chocolate", "#5B3A29", "", "leather")] },
  { option: 2, title: "Olive weekend", summary: "", items: [item("top", "Crew tee", "Olive", "#708238", "regular", "cotton"), item("bottom", "Wide-leg trousers", "Cream", "#EFE3C6", "wide", "linen"), item("shoes", "Loafers", "Brown", "#6B4423", "", "suede"), item("accessory", "Leather strap watch", "Camel", "#C19A6B", "", "leather")] },
  { option: 3, title: "Teal evening", summary: "", items: [item("top", "Silk shell top", "Teal", "#1F7A7A", "fitted", "silk"), item("bottom", "Tailored midi skirt", "Navy", "#1F2A44", "a-line", "crepe"), item("shoes", "Block heels", "Gold", "#C9A227", "", "leather"), item("accessory", "Small clutch", "Rust", "#B7410E", "", "leather")] },
];

// Outfits from the wardrobe dataset (backend lib/wardrobe.js): each piece shows its picture from the backend.
const WARDROBE_OPTIONS = [{"option": 1, "title": "Easy everyday", "summary": "Cognac relaxed cardigan with denim mini skirt.", "items": [{"category": "top", "name": "Relaxed cardigan", "colorName": "Cognac", "hex": "#89421D", "wardrobeId": "F_WARM_036"}, {"category": "bottom", "name": "Denim mini skirt", "colorName": "Indigo denim", "hex": "#424458", "wardrobeId": "F_COOL_024"}, {"category": "shoes", "name": "Leather sneakers", "colorName": "Charcoal", "hex": "#474447", "wardrobeId": "F_COOL_048"}, {"category": "accessory", "name": "Crossbody bag", "colorName": "Chocolate brown", "hex": "#502F27", "wardrobeId": "F_WARM_084"}]}, {"option": 2, "title": "Smart edit", "summary": "Burnt orange satin shirt with moss green paperbag-waist trousers.", "items": [{"category": "top", "name": "Satin shirt", "colorName": "Burnt orange", "hex": "#AA2A04", "wardrobeId": "F_WARM_011"}, {"category": "bottom", "name": "Paperbag-waist trousers", "colorName": "Moss green", "hex": "#6F6A50", "wardrobeId": "F_WARM_070"}, {"category": "shoes", "name": "Ankle boots", "colorName": "Graphite", "hex": "#575352", "wardrobeId": "F_NEUTRAL_082"}, {"category": "accessory", "name": "Silk scarf", "colorName": "Rust", "hex": "#B51C0E", "wardrobeId": "F_WARM_085"}]}, {"option": 3, "title": "Bold statement", "summary": "Olive corset top with cognac cigarette trousers.", "items": [{"category": "top", "name": "Corset top", "colorName": "Olive", "hex": "#646843", "wardrobeId": "F_WARM_052"}, {"category": "bottom", "name": "Cigarette trousers", "colorName": "Cognac", "hex": "#8B4923", "wardrobeId": "F_WARM_014"}, {"category": "shoes", "name": "Leather sneakers", "colorName": "Cognac", "hex": "#B96645", "wardrobeId": "F_WARM_048"}, {"category": "accessory", "name": "Crossbody bag", "colorName": "Navy", "hex": "#3B3C4A", "wardrobeId": "F_COOL_084"}]}];
const wardrobePhoto = (option, index) => {
  const id = WARDROBE_OPTIONS.find((o) => o.option === option)?.items[index]?.wardrobeId;
  return id ? backendUrl(`/wardrobe/${id}.webp`) : null;
};

/**
 * Suggestions with a working carousel and isolation: the arrows move between outfits; tap a piece to see it
 * on its own, the arrows there go through its options (here: the same piece from the other outfits, with
 * sample % Match), and the option shown takes the piece's place in the outfit.
 */
function SuggestionsPreview({ options = SAMPLE_OPTIONS, photo = () => null, start = 0, isolate = null, isolateAt = 0, busy = "" }) {
  const [at, setAt] = useState(start);
  const [iso, setIso] = useState(isolate);
  const [isoAt, setIsoAt] = useState(isolateAt);
  const outfit = options[at];
  let items = outfit.items;
  let isolation = null;
  if (iso) {
    const pairs = items.filter((i) => i.category !== iso).map(({ category, name, hex }) => ({ category, name, hex }));
    const list = options.map((o, k) => {
      const index = o.items.findIndex((i) => i.category === iso);
      return { ...o.items[index], photoUrl: photo(o.option, index), pairs, match: [null, 88, 74][k], quote: ["", "Close to your camel. Made for warm undertones", "Works with your olive"][k], brand: "Placeholder brand", price: 2999 };
    });
    items = items.map((item, i) => (item.category === iso && isoAt > 0 ? { ...list[isoAt], swappedFrom: i } : item));
    isolation = { category: iso, list, at: isoAt, onMove: (by) => setIsoAt((v) => Math.max(0, Math.min(list.length - 1, v + by))), onCart: noop, onClose: () => setIso(null), photoRef: null, loading: false, note: "Prices and brands are placeholders" };
  }
  return (
    <SuggestionsView
      total={options.length}
      at={at}
      onMove={(by) => setAt((v) => Math.max(0, Math.min(options.length - 1, v + by)))}
      items={busy ? null : items}
      photoFor={(i) => items[i]?.photoUrl ?? photo(outfit.option, i)}
      onPiece={(category) => {
        setIso(category);
        setIsoAt(0);
      }}
      isolation={isolation}
      onTryOn={noop}
      onSkipTryOn={noop}
      onMore={noop}
      busy={busy}
      header={<AppHeader onBin={noop} onCart={noop} onBack={iso ? () => setIso(null) : noop} />}
    />
  );
}

/** Skin Tone Analysis with a working fan (tap a colour). */
function SkinPreview({ mst = null, start = null, view = SAMPLE_VIEW }) {
  const [selected, setSelected] = useState(start);
  return <SkinToneView view={view} depth="medium"  mst={mst} shortcut={shortcut(false)} onKnowFit={noop} selected={selected} onSelect={setSelected} />;
}

/** Fit Analysis with working sections. */
function FitPreview({ values = SAMPLE_FIT_VALUES, female = true, start = null, analysis = null }) {
  const [selected, setSelected] = useState(start);
  return <FitAnalysisView values={values} analysis={analysis} colours={analysis ? SAMPLE_AI_PALETTE : SAMPLE_ROLES} female={female} selected={selected} onSelect={setSelected} shortcut={shortcut(true)} />;
}

const TRYON_ACTIONS = { onMenu: noop, onRetry: noop, onAnother: noop, onSuggestions: noop };
const EDIT_ACTIONS = { onPiece: noop, onIntent: noop, onBack: noop };

/** Whole screens (they draw their own .screen). */
const SCREENS = {
  consent: () => <ConsentView qr={SAMPLE_QR} onContinue={noop} />,
  "consent-noqr": () => <ConsentView qr={null} onContinue={noop} />,
  "consent-error": () => <ConsentView qr={SAMPLE_QR} error="The mirror’s camera isn’t available right now." onContinue={noop} />,
  "too-far": () => <HoldStillView view={{ kind: "guide", copy: COPY["too-far"] }} />,
  "out-of-frame": () => <HoldStillView view={{ kind: "guide", copy: COPY["out-of-frame"] }} />,
  "too-close": () => <HoldStillView view={{ kind: "guide", copy: COPY["too-close"] }} />,
  "camera-loading": () => <HoldStillView view={{ kind: "loading" }} />,
  hold: () => <HoldStillView view={{ kind: "hold" }} />,
  count: () => <HoldStillView view={{ kind: "count", count: 3 }} />,
  flash: () => <HoldStillView view={{ kind: "flash" }} />,
  allset: () => <HoldStillView view={{ kind: "allset" }} />,
  "skin-tone": () => <SkinPreview />,
  "skin-tone-mst": () => <SkinPreview mst={{ category: 6 }} start={2} />,
  "skin-analysing": () => <SkinToneView view={null} shortcut={shortcut(false)} />,
  fit: () => <FitPreview />,
  "fit-measured": () => <FitPreview start="hips" />,
  "fit-noscan": () => <FitPreview values={fitValues(null)} />,
  suggestions: () => <SuggestionsPreview start={1} />,
  "suggestions-wardrobe": () => <SuggestionsPreview options={WARDROBE_OPTIONS} photo={wardrobePhoto} />,
  "suggestions-isolated": () => <SuggestionsPreview options={WARDROBE_OPTIONS} photo={wardrobePhoto} isolate="top" isolateAt={1} />,
  "suggestions-isolated-tiles": () => <SuggestionsPreview isolate="shoes" />,
  "suggestions-busy": () => <SuggestionsPreview busy="Designing new outfits…" />,
  "tryon": () => <TryOnView view={{ kind: "ready", option: SAMPLE_OPTIONS[0], render: { imageDataUrl: `${import.meta.env.BASE_URL}assets/brand/final_silhoutte.png` } }} actions={TRYON_ACTIONS} header={<AppHeader onBin={noop} />} />,
  "tryon-loading": () => <TryOnView view={{ kind: "loading", caption: "Your look is next in line…" }} actions={TRYON_ACTIONS} header={<AppHeader onBin={noop} />} />,
  "tryon-failed": () => <TryOnView view={{ kind: "failed", option: SAMPLE_OPTIONS[1], message: "I couldn’t create this picture. Try another look." }} actions={TRYON_ACTIONS} header={<AppHeader onBin={noop} />} />,
  "tryon-text": () => <TryOnView view={{ kind: "text", option: SAMPLE_OPTIONS[2], message: "Pictures are unavailable right now, so here is your look in words." }} actions={TRYON_ACTIONS} header={<AppHeader onBin={noop} />} />,
  "edit-piece": () => <EditView step="piece" gender="female" outfit="Editing “Olive weekend”" {...EDIT_ACTIONS} />,
  "edit-piece-male": () => <EditView step="piece" gender={null} outfit="Editing “Olive weekend”" {...EDIT_ACTIONS} />,
  "edit-intent": () => <EditView step="intent" {...EDIT_ACTIONS} />,
  "edit-working": () => <EditView step="working" {...EDIT_ACTIONS} />,
  "edit-busy": () => <EditView step="intent" busy {...EDIT_ACTIONS} />,
  account: () => <AccountView view={{ kind: "context", qr: SAMPLE_QR }} header={<AppHeader onBack={noop} />} />,
  "account-results": () => <AccountView view={{ kind: "results", qr: { ...SAMPLE_QR, expiresAt: "2026-12-03T18:00:00Z" } }} header={<AppHeader onBack={noop} />} />,
  "account-waiting": () => <AccountView view={{ kind: "message", text: "Your skin tone and fit results appear here once Kyra has taken your photo." }} header={<AppHeader onBack={noop} />} />,
  great: () => <EndScreen title="Great" text="You look beautiful today" onTap={noop} />,
  perfect: () => <EndScreen title="Perfect" text="You look gorgeous!" onTap={noop} />,
  bye: () => <EndScreen title="Bye" text="Have a nice day." />,
  "still-here-away": () => <EndScreen title="Still here?" text="We’ll delete your session in 30 seconds." note="I can’t see you. Step in front of the mirror to stay." actions={[{ label: "Still Here", onClick: noop }, { label: "Delete Session", onClick: noop }]} />,
  "still-here": () => <EndScreen title="Still here?" text="We’ll delete your session in 30 seconds." actions={[{ label: "Still Here", onClick: noop }, { label: "Delete Session", onClick: noop }]} />,
  "fit-outline": () => <FitPreview female={false} start="shoulder_width" />,
  "fit-ai": () => <FitPreview analysis={SAMPLE_ANALYSIS} start="waist" />,
  "skin-tone-ai": () => <SkinPreview view={{ ...SAMPLE_VIEW, undertone: "warm", palette: SAMPLE_AI_PALETTE }} mst={{ category: 5 }} start={4} />,
};

export default function ComponentPreview() {
  const { name } = useParams();
  if (SCREENS[name]) {
    const Screen = SCREENS[name];
    return <Screen />;
  }
  const Preview = PREVIEWS[name] || PREVIEWS.header;
  return (
    <div className="screen">
      <Preview />
    </div>
  );
}
