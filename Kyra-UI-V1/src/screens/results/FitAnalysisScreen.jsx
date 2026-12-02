import { useState } from "react";
import { useNavigate } from "react-router-dom";
import AppHeader from "../../components/AppHeader.jsx";
import LookShortcut from "../../components/LookShortcut.jsx";
import SilhouetteMeasurements from "../../components/SilhouetteMeasurements.jsx";
import StylingLever from "../../components/StylingLever.jsx";
import { useCartTool } from "../../hooks/useCartTool.js";
import { useHandSwipe } from "../../hooks/useHandSwipe.js";
import { useResultsSession } from "../../hooks/useResultsSession.js";
import { paletteCards } from "../../lib/colourReasons.js";
import { fitGuides, fitRows, fitValues, guideFor, hasMeasurements, leversFor, SECTIONS } from "../../lib/fitAnalysis.js";
import { SUGGESTIONS_PATH } from "../../lib/shopRoutes.js";
import "./FitAnalysisScreen.css";

const DEFAULT_NOTE = {
  title: "Your fit, mapped out.",
  text: "Your scan is complete. Move down your silhouette, section by section, to see how your proportions work together and what they mean for your fit.",
};
const NO_SCAN_NOTE = {
  title: "Your fit, mapped out.",
  text: "Body measurements weren’t available for this scan, so these are general styling levers.",
};

/**
 * Fit Analysis (Minal's design, Kyra-UI-V1 master "fit analysis screens"), with the visitor's own HMR
 * measurements (Kyra-EtoE). Moving down the silhouette highlights one section at a time (shoulders, bust,
 * waist, hips, legs) and the info card explains that section from the numbers (lib/fitAnalysis.js).
 * The styling levers are the three that suit the visitor best.
 *
 * values: fitValues(profile); analysis: the AI's fit analysis (session.analysis) or null; colours: the
 * palette cards (paletteCards); female: the styling levers' shoe icon (a heel).
 * selected / onSelect: the section kept by a pinch (also moved by hand swipes).
 */
export function FitAnalysisView({ values, analysis = null, colours = [], female = true, gender = null, selected = null, onSelect = () => {}, shortcut }) {
  const cart = useCartTool();
  const [hoverAll, setHoverAll] = useState(false);
  const [hovered, setHovered] = useState(null);
  const [toggled, setToggled] = useState(false);

  const measured = hasMeasurements(values);
  const guides = fitGuides(values, colours);
  const rows = fitRows(values);
  const levers = leversFor(analysis, values, colours, gender);
  const active = hovered ?? selected;
  const showAll = measured && (hoverAll || toggled || active !== null);
  const guide = guideFor(active, analysis, guides, { values, colours, gender });
  const section = SECTIONS.find((s) => s.id === active);

  let info;
  if (guide) {
    info = (
      <>
        <span className="fit__tag">{guide.mapping}</span>
        <div className="fit__info-text">
          <p className="fit__info-title">{guide.title}</p>
          <p className="fit__info-copy">{guide.tip}</p>
          {guide.piece && (
            <p className="fit__info-piece">
              Suits you: <b>{guide.piece}</b>
            </p>
          )}
        </div>
      </>
    );
  } else if (section) {
    info = (
      <>
        <span className="fit__tag">{section.label.toUpperCase()}</span>
        <div className="fit__info-text">
          <p className="fit__info-title">Not measured this time</p>
          <p className="fit__info-copy">Your scan didn’t give a reliable {section.label.toLowerCase()} measurement. Stand fully in view, arms slightly away from your body, for the next one.</p>
        </div>
      </>
    );
  } else if (showAll && rows.length) {
    info = (
      <>
        <span className="fit__tag">MEASUREMENTS</span>
        <ul className="fit__grid">
          {rows.map((r) => (
            <li key={r.id} className={r.id === active ? "is-active" : undefined}>
              <span>{r.label}</span>
              <span>{r.value} cm</span>
            </li>
          ))}
        </ul>
      </>
    );
  } else {
    const note = measured ? DEFAULT_NOTE : NO_SCAN_NOTE;
    info = (
      <>
        <span className="fit__tag">FIT ANALYSIS</span>
        <div className="fit__info-text">
          <p className="fit__info-title">{note.title}</p>
          <p className="fit__info-copy">{note.text}</p>
        </div>
      </>
    );
  }

  return (
    <div className="screen fit">
      <AppHeader {...cart} />
      <div className="fit__content">
        <h1 className="title title--h4">Fit Analysis</h1>
        <div className="fit__card">
          <div className="fit__intro">
            <p className="fit__intro-title">See what loves you back</p>
            <p className="fit__intro-copy">Here’s how your measurements and proportions work together, and what they mean for your fit.</p>
          </div>

          <div className="fit__row">
            <SilhouetteMeasurements
              values={values}
              active={active}
              showAll={showAll}
              onHoverAll={setHoverAll}
              onHoverMark={setHovered}
              onSelectMark={(id) => onSelect(selected === id ? null : id)}
              onToggleAll={() => setToggled((t) => !t)}
            />

            <div className="fit__side">
              <div className="fit__info" aria-live="polite">
                <div className="fit__info-body">{info}</div>
              </div>
              <div className="fit__levers">
                <p className="fit__levers-title">Styling Levers</p>
                {levers.map((l) => (
                  <StylingLever key={l.title} {...l} female={female} />
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="fit__shortcut">{shortcut}</div>
      </div>
    </div>
  );
}

export default function FitAnalysisScreen() {
  const navigate = useNavigate();
  const session = useResultsSession();
  const values = fitValues(session?.profile);
  const analysis = session?.analysis || null;
  const [selected, setSelected] = useState(null);
  // A hand swipe steps through the sections: right goes down the body, left back up.
  useHandSwipe((direction) => {
    const at = SECTIONS.findIndex((s) => s.id === selected);
    const next = at < 0 ? (direction === "right" ? 0 : SECTIONS.length - 1) : Math.min(SECTIONS.length - 1, Math.max(0, at + (direction === "right" ? 1 : -1)));
    setSelected(SECTIONS[next].id);
  });
  if (!session) return null;
  return (
    <FitAnalysisView
      values={values}
      analysis={analysis}
      colours={paletteCards(session.palette || [])}
      female={session.gender === "female"}
      gender={session.gender || null}
      selected={selected}
      onSelect={setSelected}
      shortcut={<LookShortcut session={session} primary label="See my looks" onOpen={() => navigate(SUGGESTIONS_PATH)} />}
    />
  );
}
