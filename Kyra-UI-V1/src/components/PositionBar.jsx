import "./PositionBar.css";

/**
 * Where you are in a swipeable list. Figma "drag" (2429:13430: left / mid / right): one grey track with a
 * white thumb a 1/total of its length, at the item's place. Each item's stretch of the track can be tapped
 * or pinched to jump straight to it (transparent buttons over the track).
 *
 * top / left / width: px on the 1080 screen (default: the 850px product card's column at x 113).
 */
export default function PositionBar({ total, index, onSelect, top, left = 113, width = 850, label = "Position" }) {
  if (!total || total < 1) return null;
  const active = Math.min(Math.max(0, index), total - 1);
  const style = { left, width, ...(top != null ? { top } : {}) };
  return (
    <div className="posbar" style={style} role="tablist" aria-label={label}>
      <span className="posbar__track" aria-hidden="true">
        <span className="posbar__thumb" style={{ width: `${100 / total}%`, left: `${(100 * active) / total}%` }} />
      </span>
      {total > 1 &&
        Array.from({ length: total }, (_, i) => (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={i === active}
            aria-label={`Item ${i + 1} of ${total}`}
            className="posbar__seg"
            style={{ left: `${(100 * i) / total}%`, width: `${100 / total}%` }}
            onClick={() => onSelect?.(i)}
          />
        ))}
    </div>
  );
}
