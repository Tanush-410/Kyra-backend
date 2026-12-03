import { useEffect, useRef, useState } from "react";
import { slideFraction, slideIndex, slideThumbLeft } from "../lib/handGestures.js";
import "./PositionBar.css";

/**
 * Where you are in a swipeable list. Figma "drag" (2429:13430: left / mid / right): one grey track with a
 * white thumb a 1/total of its length, at the item's place.
 *
 * Pinch and drag: pinch anywhere on the bar and move the hand sideways. The thumb follows the hand and the
 * list moves to each item as the thumb passes over it; letting go leaves it on that item. A mouse or a finger
 * drags it the same way, and a tap (or a pinch that doesn't move) jumps straight to the item there. The hand
 * tracker sends the pinch as "pinchslide" events (context/HandTrackingContext.jsx, data-pinch-slide).
 *
 * top / left / width: px on the 1080 screen (default: the 850px product card's column at x 113).
 */
export default function PositionBar({ total, index, onSelect, top, left = 113, width = 850, label = "Position" }) {
  const barRef = useRef(null);
  const [dragAt, setDragAt] = useState(null); // 0..1 along the bar while a hand or pointer drags the thumb
  // The latest values for the event listeners, which are added once.
  const live = useRef({});
  live.current = { total, index, onSelect };

  // A drag at screen x: the thumb goes there, and the list moves when it reaches another item.
  const dragTo = (x) => {
    const { total: n, index: at, onSelect: select } = live.current;
    const fraction = slideFraction(barRef.current?.getBoundingClientRect(), x);
    setDragAt(fraction);
    const next = slideIndex(fraction, n);
    if (next !== Math.min(Math.max(0, at), n - 1)) select?.(next);
  };

  useEffect(() => {
    const el = barRef.current;
    if (!el) return undefined;
    const onSlide = (e) => {
      const { phase, x } = e.detail || {};
      if (live.current.total < 2) return;
      if (phase === "end") setDragAt(null);
      else dragTo(x);
    };
    el.addEventListener("pinchslide", onSlide);
    return () => el.removeEventListener("pinchslide", onSlide);
  }, [total > 1]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!total || total < 1) return null;
  const active = Math.min(Math.max(0, index), total - 1);
  const style = { left, width, ...(top != null ? { top } : {}) };
  const thumbLeft = dragAt == null ? active / total : slideThumbLeft(dragAt, total);

  // Mouse and touch: press, drag, let go (the pointer is captured, so it may leave the bar while dragging).
  const pointer =
    total > 1
      ? {
          onPointerDown: (e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            dragTo(e.clientX);
          },
          onPointerMove: (e) => {
            if (dragAt != null) dragTo(e.clientX);
          },
          onPointerUp: () => setDragAt(null),
          onPointerCancel: () => setDragAt(null),
        }
      : {};

  return (
    <div
      ref={barRef}
      className={`posbar${dragAt != null ? " posbar--dragging" : ""}`}
      style={style}
      role="tablist"
      aria-label={label}
      data-pinch-slide={total > 1 ? "" : undefined}
      {...pointer}
    >
      <span className="posbar__track" aria-hidden="true">
        <span className="posbar__thumb" style={{ width: `${100 / total}%`, left: `${100 * thumbLeft}%` }} />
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
            // Keyboard (Enter / Space); a pointer or a pinch is handled by the bar above.
            onClick={(e) => {
              if (e.detail === 0) onSelect?.(i);
            }}
          />
        ))}
    </div>
  );
}
