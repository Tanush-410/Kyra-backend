import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import AppHeader from "../../components/AppHeader.jsx";
import KyraLoader from "../../components/KyraLoader.jsx";
import LookShortcut from "../../components/LookShortcut.jsx";
import OptionCard from "../../components/OptionCard.jsx";
import { useHandSwipe } from "../../hooks/useHandSwipe.js";
import { useProductPhotos } from "../../hooks/useProductPhotos.js";
import { useResultsSession } from "../../hooks/useResultsSession.js";
import { clarityOf } from "../../lib/colourRoles.js";
import { paletteCards, skinPills } from "../../lib/colourReasons.js";
import { allOutfits } from "../../lib/outfits.js";
import { FIT_PATH, SUGGESTIONS_PATH } from "../../lib/shopRoutes.js";
import { undertoneView } from "../../state/sessionReducer.js";
import "./SkinToneScreen.css";

// Shown under the cards until one is picked (the detector's own sentence is technical).
const UNDERTONE_LINES = {
  warm: "Golden, earthy shades bring out your glow.",
  cool: "Jewel tones and crisp, cool shades flatter you most.",
  neutral: "Lucky you: both warm and cool shades suit you.",
  olive: "Earthy greens, plums and bronzes flatter your olive skin.",
};

/** One colour of the fan (Minal's ColorCard): pressed, it rises and shows its hex, role and why it works. */
function ColorCard({ color, index, distance, selected, onSelect }) {
  return (
    <button
      type="button"
      className="skin-card"
      aria-pressed={selected}
      aria-label={`${color.name}, ${color.role}, ${color.hex}`}
      style={{ "--c": color.hex, "--i": index, "--d": distance }}
      onClick={() => onSelect(selected ? null : index)}
    >
      <span className="skin-card__hex">{color.hex.toUpperCase()}</span>
      <span className="skin-card__role">{color.role}</span>
      <span className="skin-card__why">{color.reason}</span>
    </button>
  );
}

/** The screen's heading, which shows for two seconds when the results appear and then goes. */
function SkinToneTitle() {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setShown(false), 2000);
    return () => clearTimeout(timer);
  }, []);
  return shown ? <h1 className="title">Skin Tone Analysis</h1> : null;
}

/**
 * Skin Tone Analysis (Minal's design, Kyra-UI-V1 master "skin tone analysis"): a plain screen, the pills
 * (Monk Skin Tone, undertone, depth, clarity) and the five colours as a fan of cards. Tapping a card raises
 * it and says why it works; a hand swipe moves along the fan. No undertone question or correction.
 *
 * view: undertoneView(session), or null while the profile is still being worked out ("Building your
 * profile"). selected / onSelect: the raised card (index or null).
 */
export function SkinToneView({ view, depth, mst = null, shortcut, onKnowFit, selected = null, onSelect = () => {} }) {
  // The short header ("constant": back and the star), as in the late-November Skin Tone frame.
  if (!view) {
    return (
      <div className="screen">
        <AppHeader />
        <div className="screen__content screen__content--analysing skin__analysing">
          <h1 className="title">Building your profile.</h1>
          <p className="screen__text">We’re analysing your skin tone and fit to personalise your recommendations.</p>
        </div>
        <KyraLoader label="Analysing" />
        <div className="skin__shortcut">{shortcut}</div>
      </div>
    );
  }

  const who = { undertone: view.undertone, olive: view.olive, depth };
  // The AI's colours with its reasons (or the rules' palette with rule-based ones).
  const colors = paletteCards(view.palette, who);
  const pills = skinPills({ ...who, clarity: clarityOf(view.palette), mst });
  const active = selected == null ? null : colors[selected] || null;
  const line = view.sure ? UNDERTONE_LINES[view.olive ? "olive" : view.undertone] || view.statement : "Colours picked to suit everyone.";
  const metals = view.sure && view.metals.length ? `Best metals: ${view.metals.join(", ")}.` : "";

  return (
    <div className="screen">
      <AppHeader />
      <div className="screen__content screen__content--result">
        <SkinToneTitle />

        <section className="skin-panel">
          <h2 className="skin-panel__title">Colors that complement you</h2>
          <div className="skin-pills">
            {pills.map((pill) => (
              <div className="skin-pill" key={pill.key}>
                {pill.dot && <i className="skin-pill__dot" style={{ background: pill.dot }} />}
                <span>{pill.label}</span>
                <b>{pill.value}</b>
              </div>
            ))}
          </div>

          <div className="skin-stage" role="group" aria-label="Recommended colors" style={{ "--n": colors.length }}>
            {colors.map((c, i) => (
              <ColorCard key={c.hex} color={c} index={i} distance={selected == null ? 0 : Math.abs(i - selected)} selected={i === selected} onSelect={onSelect} />
            ))}
          </div>

          <div className="skin-caption" aria-live="polite">
            {active ? (
              <>
                <div className="skin-caption__name">{active.name}</div>
                <div className="skin-caption__meta">{active.role} color</div>
              </>
            ) : (
              <>
                <div className="skin-caption__line">{line}</div>
                {metals && <div className="skin-caption__meta">{metals}</div>}
              </>
            )}
          </div>
          <p className="skin-hint">Tap a color to explore{colors.length > 1 ? " · swipe to move along" : ""}</p>
        </section>

        <div className="button-row skin__next">
          <OptionCard label="Continue" width="w840" onClick={onKnowFit} />
        </div>
        <div className="skin__shortcut">{shortcut}</div>
      </div>
    </div>
  );
}

export default function SkinToneScreen() {
  const navigate = useNavigate();
  const session = useResultsSession();
  const [selected, setSelected] = useState(null);
  // Start the first outfit's product photos now (about 10 s each, two at a time), so they're ready by
  // Suggestions. Only the first outfit: nothing is made for outfits the visitor may never open.
  useProductPhotos(allOutfits(session)[0] || null);
  const view = session ? undertoneView(session) : null;
  const count = view ? paletteCards(view.palette).length : 0;
  // A hand swipe scrolls the fan: right to the next colour, left to the previous one.
  useHandSwipe((direction) => {
    if (!count) return;
    setSelected((at) => {
      if (at == null) return direction === "right" ? 0 : count - 1;
      return Math.min(count - 1, Math.max(0, at + (direction === "right" ? 1 : -1)));
    });
  });
  if (!session) return null;

  return (
    <SkinToneView
      view={view}
      depth={session.profile?.skinDepth || session.skin?.skinDepth || null}
      mst={session.profile?.kyraEtoe?.mst || null}
      selected={selected}
      onSelect={setSelected}
      shortcut={<LookShortcut session={session} label="See my looks" onOpen={() => navigate(SUGGESTIONS_PATH)} />}
      onKnowFit={() => navigate(FIT_PATH)}
    />
  );
}
