import { useState } from "react";
import "./SilhouetteMeasurements.css";

/**
 * The silhouette with its measurement lines (Minal's design, Kyra-UI-V1 master "fit analysis screens").
 * Coordinates are inside the 266 x 988 measurement overlay from the Figma design.
 *
 * Section by section: the figure is split into bands, one per line (shoulders, bust, waist, hips, legs).
 * Moving the hand (or mouse) down the body highlights each section in turn (onHoverMark); a pinch or tap
 * keeps it (onSelectMark). A pinch elsewhere on the figure shows or hides every value (onToggleAll).
 *
 * values: { shoulder_width, chest_bust, waist, hips, inseam, height } in cm (null: not measured, no pill).
 * The figure is the unisex silhouette (public/assets/brand/final_silhoutte.png) for everyone; if the image
 * is missing, the lines are drawn on their own.
 */
// Fitted to the unisex figure (final_silhoutte.png, 309 x 1073: head top at y 56, feet at y 953, centred
// on x 158): the lines sit on its shoulders, chest, waist, hips and crotch.
const MARKS = [
  { id: "shoulder_width", label: "Shoulders", y: 185, cx: 134, w: 205, band: [140, 225] },
  { id: "chest_bust", label: "Bust", y: 262, cx: 133, w: 152, band: [225, 300] },
  { id: "waist", label: "Waist", y: 335, cx: 133.5, w: 125, band: [300, 400] },
  { id: "hips", label: "Hips", y: 455, cx: 133, w: 170, band: [400, 485] },
  { id: "inseam", label: "Inseam", y: 492, cx: 133, w: 150, band: [485, 900] },
];

const HEAD_Y = 10;
const FEET_Y = 907;
const CENTER_X = 133;
const OVERLAY_W = 266;

const edge = (m) => ({ l: m.cx - m.w / 2, r: m.cx + m.w / 2 });
const byId = Object.fromEntries(MARKS.map((m) => [m.id, m]));

export const SILHOUETTE_SRC = `${import.meta.env.BASE_URL}assets/brand/final_silhoutte.png`;

// Where the figure came from, in the browser console (F12): the full address it was fetched from and its
// size, or that it couldn't be loaded (then only the lines are drawn).
function logLoaded(e) {
  const img = e.currentTarget;
  console.info(`[fit] silhouette loaded from ${img.currentSrc || img.src} (${img.naturalWidth} x ${img.naturalHeight})`);
}
function logMissing(e) {
  console.warn(`[fit] silhouette NOT found at ${e.currentTarget.currentSrc || e.currentTarget.src}: drawing the lines only. Put the image in Kyra-UI-V1/public/assets/brand/ and run npm run build.`);
}

export default function SilhouetteMeasurements({ values = {}, active, showAll, onHoverAll = () => {}, onHoverMark = () => {}, onSelectMark = () => {}, onToggleAll = () => {} }) {
  // The shaded part for the active section (as in the design): shoulders and waist share the
  // shoulders-to-waist trapezoid; height and inseam the legs.
  let topMark = null;
  let bottomMark = null;
  let legs = false;
  if (active === "shoulder_width" || active === "waist") [topMark, bottomMark] = [byId.shoulder_width, byId.waist];
  else if (active === "chest_bust") [topMark, bottomMark] = [byId.chest_bust, byId.waist];
  else if (active === "hips") [topMark, bottomMark] = [byId.waist, byId.hips];
  else if (active === "height" || active === "inseam") legs = true;

  const [missing, setMissing] = useState(false);
  const cm = (v) => `${Math.round(v)} cm`;
  return (
    <div className={`sil${missing ? " sil--lines" : ""}`} data-pinch onMouseEnter={() => onHoverAll(true)} onMouseLeave={() => onHoverAll(false)} onClick={onToggleAll}>
      {!missing && (
        <img
          className="sil__img"
          src={SILHOUETTE_SRC}
          alt=""
          onLoad={logLoaded}
          onError={(e) => {
            logMissing(e);
            setMissing(true);
          }}
        />
      )}

      <div className="sil__overlay">
        <svg className="sil__svg" viewBox="0 0 266 988" aria-hidden="true">
          {topMark && bottomMark && (
            <polygon
              className="sil__fill"
              points={`${edge(topMark).l},${topMark.y} ${edge(topMark).r},${topMark.y} ${edge(bottomMark).r},${bottomMark.y} ${edge(bottomMark).l},${bottomMark.y}`}
            />
          )}
          {legs && <rect className="sil__fill" x={CENTER_X - 70} y={byId.inseam.y} width={140} height={FEET_Y - byId.inseam.y} />}

          <line className="sil__center" x1={CENTER_X} y1={HEAD_Y} x2={CENTER_X} y2={FEET_Y} />
          <circle className="sil__dot" cx={CENTER_X} cy={HEAD_Y} r="4" />
          <circle className="sil__dot" cx={CENTER_X} cy={FEET_Y} r="4" />

          {MARKS.map((m) => {
            const { l, r } = edge(m);
            return (
              <g key={m.id} className={`sil__mark${active === m.id ? " is-active" : ""}`}>
                <line x1={l} y1={m.y} x2={r} y2={m.y} />
                <circle cx={l} cy={m.y} r="4" />
                <circle cx={r} cy={m.y} r="4" />
              </g>
            );
          })}
        </svg>

        {MARKS.filter((m) => values[m.id] != null).map((m) => (
          <span key={m.id} className={`sil__pill${showAll ? " is-on" : ""}${active === m.id ? " is-active" : ""}`} style={{ left: m.cx, top: m.y }}>
            {cm(values[m.id])}
          </span>
        ))}
        {values.height != null && (
          <span className={`sil__pill${showAll ? " is-on" : ""}${active === "height" || active === "inseam" ? " is-active" : ""}`} style={{ left: CENTER_X, top: FEET_Y - 40 }}>
            {cm(values.height)} tall
          </span>
        )}

        {/* One band per section, across the whole figure, so moving down the body steps through them */}
        {MARKS.map((m) => (
          <button
            key={m.id}
            type="button"
            className="sil__zone"
            aria-label={`${m.label}${values[m.id] != null ? `: ${cm(values[m.id])}` : ""}`}
            style={{ left: 0, top: m.band[0], width: OVERLAY_W, height: m.band[1] - m.band[0] }}
            onMouseEnter={() => onHoverMark(m.id)}
            onMouseLeave={() => onHoverMark(null)}
            onFocus={() => onHoverMark(m.id)}
            onBlur={() => onHoverMark(null)}
            onClick={(e) => {
              e.stopPropagation();
              onSelectMark(m.id);
            }}
          />
        ))}
      </div>
    </div>
  );
}
