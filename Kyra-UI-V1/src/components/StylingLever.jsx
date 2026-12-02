import { useState } from "react";

const asset = (path) => `${import.meta.env.BASE_URL}assets/${path}`;

// The design's ringed icons (Minal's Fit Analysis). The heel is a woman's shoe: everyone else gets the
// empty ring with the neutral shoe icon inside.
function layersFor(kind, female) {
  if (kind === "top") return [{ src: asset("brand/lever-top.png"), size: 73 }];
  if (kind === "bottom") return [{ src: asset("brand/lever-trouser.png"), size: 73 }];
  if (kind === "accessory") {
    return [
      { src: asset("brand/lever-shoe-ring.png"), size: 71 },
      { src: asset("icons/glasses.png"), size: 41, left: 15, top: 15 },
    ];
  }
  if (female) return [{ src: asset("brand/lever-shoe.png"), size: 71 }];
  return [
    { src: asset("brand/lever-shoe-ring.png"), size: 71 },
    { src: asset("icons/shoes.png"), size: 41, left: 15, top: 15 },
  ];
}

/**
 * One row of "Styling Levers" (Minal's StylingLever): a ringed icon and the lever, in its palette colour.
 * Hovering (hand or mouse) swaps the label for the tip; a pinch or tap keeps the tip showing.
 */
export default function StylingLever({ title, short_tip, color, kind = "top", female = true }) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const showTip = (hovered || pinned) && short_tip;
  return (
    <div
      className={`lever${showTip ? " lever--tip" : ""}`}
      data-pinch
      role="button"
      tabIndex={0}
      aria-pressed={pinned}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => setPinned((p) => !p)}
    >
      <div className="lever__icon" style={{ width: 73, height: 73 }}>
        {layersFor(kind, female).map((l) => (
          <img key={l.src} src={l.src} alt="" style={{ left: l.left ?? 0, top: l.top ?? 0, width: l.size, height: l.size }} />
        ))}
      </div>
      <p className="lever__label">
        {showTip ? (
          short_tip
        ) : (
          <>
            {title}
            {color && (
              <span className="lever__colour">
                <i style={{ background: color.hex }} />
                {color.name}
              </span>
            )}
          </>
        )}
      </p>
    </div>
  );
}
