import "./PositionBar.css";

/**
 * Segmented position bar under a swipeable product card.
 * Each segment represents one item and can be tapped/pinched to jump directly to it.
 */
export default function PositionBar({ total, index, onSelect, top, label = "Position" }) {
  if (!total || total < 1) return null;
  const active = Math.min(Math.max(0, index), total - 1);
  return (
    <div
      className="posbar"
      style={top != null ? { top } : undefined}
      role="tablist"
      aria-label={label}
    >
      {Array.from({ length: total }, (_, i) => (
        <button
          key={i}
          type="button"
          role="tab"
          aria-selected={i === active}
          aria-label={`Item ${i + 1} of ${total}`}
          className={`posbar__seg${i === active ? " is-active" : ""}`}
          onClick={() => onSelect?.(i)}
        />
      ))}
    </div>
  );
}
