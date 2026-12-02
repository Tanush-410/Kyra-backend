import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import Dialog from "../../components/Dialog.jsx";
import FigmaProductCard, { withLook } from "../../components/FigmaProductCard.jsx";
import KyraLoader from "../../components/KyraLoader.jsx";
import OptionCard from "../../components/OptionCard.jsx";
import ShopHeader from "../../components/ShopHeader.jsx";
import Toast from "../../components/Toast.jsx";
import { SHOP_DEMO, SKIP_TRYON } from "../../config.js";
import { useKyraSession } from "../../context/KyraSessionContext.jsx";
import { firstAvailableSize, productFromItem } from "../../data/shopPlaceholders.js";
import { useAlternatives } from "../../hooks/useAlternatives.js";
import { useHandSwipe, usePinchDrop } from "../../hooks/useHandSwipe.js";
import { useProductPhotos } from "../../hooks/useProductPhotos.js";
import { useResultsSession } from "../../hooks/useResultsSession.js";
import { useToast } from "../../hooks/useToast.js";
import { flatLay } from "../../lib/flatLay.js";
import { addLookToCart } from "../../lib/lookCart.js";
import { pickableRounds, pieceRows, picksSummary, togglePick } from "../../lib/mixPicker.js";
import { ALTERNATIVES_PATH, BYE_PATH, LOOK_PATH } from "../../lib/shopRoutes.js";
import { editsForLook, isDesigning, keyOf } from "../../state/sessionReducer.js";
import "./SuggestionsScreen.css";

const icon = (name) => `${import.meta.env.BASE_URL}assets/icons/${name}`;

// Category -> label and a neutral icon (public/assets/icons).
const CATEGORY = {
  top: { label: "Top", icon: "tops.png" },
  bottom: { label: "Bottom", icon: "bottoms.png" },
  onepiece: { label: "One-piece", icon: "tops.png" },
  outerwear: { label: "Layer", icon: "tops.png" },
  shoes: { label: "Shoes", icon: "shoes.png" },
  accessory: { label: "Accessory", icon: "glasses.png" },
};
/** Relative luminance above 0.55: a light colour. */
function isLight(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return false;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55;
}
const categoryOf = (item) => CATEGORY[item.category] || { label: item.category || "Piece", icon: "tops.png" };

/**
 * One piece of the outfit as a card: its colour swatch in place of a product photo (the backend has
 * no product images), then what it is. Figma: the "suggestion cards" items (2043:8144); styled like the
 * design's info cards until the Cart frames (export-2) give the exact item card.
 */
export function ItemCard({ item }) {
  const category = categoryOf(item);
  const tags = [item.fit, item.material].filter(Boolean);
  return (
    <li className="suggest__item">
      <span className={`suggest__swatch${isLight(item.hex) ? " suggest__swatch--light" : ""}`} style={{ background: item.hex || "#777" }}>
        <img src={icon(category.icon)} alt="" />
      </span>
      <div className="suggest__item-text">
        <span className="suggest__category">{category.label}</span>
        <span className="suggest__name">{item.name}</span>
        {item.colorName && (
          <span className="suggest__colour">
            <i style={{ background: item.hex }} />
            {item.colorName}
          </span>
        )}
        {tags.length > 0 && (
          <span className="suggest__tags">
            {tags.map((tag) => (
              <span key={tag}>{tag}</span>
            ))}
          </span>
        )}
      </div>
    </li>
  );
}

// The outfit area's top left on the screen (.suggest__outfit): flat lay boxes are given in screen px.
const OUTFIT_LEFT = 124;
const OUTFIT_TOP = 718;

/**
 * The outfit as a flat lay of product photos, placed as in Figma's Suggestion frame (lib/flatLay.js).
 * photoFor(index): the piece's product photo, or null until it's made (or when photos are off): then the
 * piece shows as its colour with its category icon and name, in the same place.
 */
export function FlatLay({ items, photoFor = () => null }) {
  return (
    <span className="flatlay">
      {flatLay(items).map(({ item, index, slot, box }) => {
        const url = photoFor(index);
        const style = { left: box.left - OUTFIT_LEFT, top: box.top - OUTFIT_TOP, width: box.width, height: box.height };
        return (
          <span key={`${index}-${item.name}`} className={`flatlay__piece flatlay__piece--${slot}`} style={style}>
            {url ? (
              <img className="flatlay__photo" src={url} alt={`${item.colorName ? `${item.colorName} ` : ""}${item.name}`} />
            ) : (
              <span className={`flatlay__tile${isLight(item.hex) ? " flatlay__tile--light" : ""}`} style={{ background: item.hex || "#777" }}>
                <img src={icon(categoryOf(item).icon)} alt="" />
                <span className="flatlay__name">{item.name}</span>
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** The outfit's pieces as cards (also the try-on screen's text-only and failed views). */
export function OutfitItems({ items }) {
  return (
    <ul className="suggest__items">
      {items.map((item) => (
        <ItemCard key={`${item.category}-${item.name}`} item={item} />
      ))}
    </ul>
  );
}

/** One choice in a row: the piece's product photo (or its colour with the category icon), name and colour. */
function PieceCard({ choice, category, picked, dimmed, photo, onPick, onInspect, draggable }) {
  const { item } = choice;
  return (
    <div className="mix__card-wrap">
      <button
        type="button"
        className={`mix__card${picked ? " mix__card--picked" : ""}${dimmed ? " mix__card--dimmed" : ""}`}
        aria-pressed={picked}
        aria-label={`${categoryOf(item).label} from outfit ${choice.option}: ${item.colorName ? `${item.colorName} ` : ""}${item.name}`}
        data-piece={`${category}:${choice.option}`}
        data-pinch-drag={draggable ? "" : undefined}
        onClick={onPick}
      >
        {photo ? (
          <img className="mix__photo" src={photo} alt="" />
        ) : (
          <span className={`mix__tile${isLight(item.hex) ? " mix__tile--light" : ""}`} style={{ background: item.hex || "#777" }}>
            <img src={icon(categoryOf(item).icon)} alt="" />
          </span>
        )}
        <span className="mix__name">{item.name}</span>
        {item.colorName && (
          <span className="mix__colour">
            <i style={{ background: item.hex }} />
            {item.colorName}
          </span>
        )}
        {picked && <img className="mix__tick" src={icon("tick.svg")} alt="" width="56" height="56" />}
      </button>
      {onInspect && (
        <button
          type="button"
          className="mix__inspect"
          aria-label={`View ${item.name} card`}
          onClick={(e) => {
            e.stopPropagation();
            onInspect();
          }}
        >
          i
        </button>
      )}
    </div>
  );
}

/**
 * Suggestions as mix and match: three choices each of top, bottom, shoes and accessory (the round's three
 * outfits, lib/mixPicker.js). The visitor picks only what they want to change: a picked choice is
 * highlighted, tapping it again unpicks it, and "Virtual try-on" puts the picks on them; everything not
 * picked stays as they're wearing it.
 *
 * rows: pieceRows(options); picks: { category: option }; photoFor(option, index): product photo or null.
 * set: { at, of } when there is more than one set of outfits (onSet(step) moves between them).
 */
export function MixView({ rows, picks, onPick, onInspect = null, faded = false, onTryOn, onSkipTryOn = null, onMore, more = "Show me new outfits", busy = "", photoFor = () => null, header, set = null, onSet = () => {}, gridRef = null, draggable = false }) {
  const summary = picksSummary(picks, rows);
  return (
    <div className="screen mix">
      {header}
      {busy || !rows.length ? (
        <div className="suggest__busy">
          <KyraLoader label={busy || "Designing your looks"} />
          <p className="screen__text suggest__busy-text">{busy || "Kyra is designing your looks…"}</p>
        </div>
      ) : (
        <div className={`mix__content${faded ? " mix__content--faded" : ""}`} inert={faded ? "" : undefined}>
          <h1 className="title title--h4">Build your look</h1>
          <p className="mix__lede">Pick the pieces you’d like to try. Anything you skip stays as you’re wearing it.</p>
          {set && (
            <div className="mix__sets">
              <button type="button" className="mix__set-arrow" aria-label="Previous set" disabled={set.at === 0} onClick={() => onSet(-1)}>
                <img src={icon("arrow-left.svg")} alt="" width="56" height="56" />
              </button>
              <span>
                Set {set.at + 1} of {set.of}
              </span>
              <button type="button" className="mix__set-arrow" aria-label="Next set" disabled={set.at >= set.of - 1} onClick={() => onSet(1)}>
                <img src={icon("arrow-right.svg")} alt="" width="56" height="56" />
              </button>
            </div>
          )}
          <div className="mix__rows" ref={gridRef}>
            {rows.map((row) => (
              <section key={row.category} className="mix__row" aria-label={row.label}>
                <h2 className="mix__row-title">
                  {row.label}
                  {picks[row.category] == null && <span> · keeping yours</span>}
                </h2>
                <div className="mix__choices">
                  {row.choices.map((choice) => (
                    <PieceCard
                      key={`${row.category}-${choice.option}`}
                      choice={choice}
                      category={row.category}
                      picked={picks[row.category] === choice.option}
                      dimmed={picks[row.category] != null && picks[row.category] !== choice.option}
                      photo={photoFor(choice.option, choice.index)}
                      onPick={() => onPick(row.category, choice.option)}
                      onInspect={onInspect ? () => onInspect(row.category, choice) : null}
                      draggable={draggable}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
          <p className="mix__summary" aria-live="polite">
            {summary ? `Trying on: ${summary}` : "Tap a piece to pick it"}
          </p>
          <OptionCard label="Virtual try-on" width="w840" disabled={!summary} onClick={onTryOn} />
          {onSkipTryOn && (
            <button type="button" className="outline-button mix__more" onClick={onSkipTryOn} disabled={!summary}>
              Skip try-on, just show my outfit
            </button>
          )}
          <button type="button" className="outline-button mix__more" onClick={onMore} disabled={Boolean(busy)}>
            {more}
          </button>
        </div>
      )}
    </div>
  );
}

/** Faded-background product card overlay when a piece is tapped/inspected on Suggestions. */
function PieceOverlay({ sessionId, round, option, item, index, photoUrl, edits, onAddToCart, onAlternatives, onClose }) {
  const photoRef = useRef(null);
  const [qty, setQty] = useState(1);
  const [size, setSize] = useState(null);
  const [qtyOpen, setQtyOpen] = useState(false);
  const [sizeOpen, setSizeOpen] = useState(false);
  const lookKey = keyOf(round, option.option);
  const base = edits?.[item.category]
    ? { ...edits[item.category], category: item.category }
    : productFromItem(item, { lookKey, index });
  const { current: liveCurrent } = useAlternatives({ sessionId, round, option, piece: base, lookKey });
  const product = withLook(liveCurrent || base, option, photoUrl || liveCurrent?.photoUrl || base.photoUrl);
  const chosenSize = size || firstAvailableSize(product);

  usePinchDrop(photoRef, (target) => {
    if (target === "cart") onAddToCart(product, { size: chosenSize, qty });
    else if (target === "bin") onClose();
  });

  return (
    <div className="piece-overlay" role="dialog" aria-modal="true" aria-label={`${product.name} details`}>
      <button type="button" className="piece-overlay__backdrop" aria-label="Close product card" onClick={onClose} />
      <div style={{ position: "absolute", top: 160, left: 0, width: 1080 }}>
        <FigmaProductCard
          product={product}
          qty={qty}
          size={chosenSize}
          photoRef={photoRef}
          onPhoto={() => onAddToCart(product, { size: chosenSize, qty })}
          onQty={() => setQtyOpen(true)}
          onSize={() => setSizeOpen(true)}
        />
      </div>
      <div className="fpc-buttons" style={{ top: 1750 }}>
        {SHOP_DEMO && <OptionCard label="Add to cart" width="w840" onClick={() => onAddToCart(product, { size: chosenSize, qty })} />}
        {SHOP_DEMO && <OptionCard label="Swipe alternatives" width="w840" onClick={() => onAlternatives(product)} />}
        <button type="button" className="outline-button mix__more" onClick={onClose}>
          Back
        </button>
      </div>
      {qtyOpen && (
        <Dialog
          title="Quantity"
          actions={Array.from({ length: Math.max(1, Math.min(5, product.stock || 1)) }, (_, i) => ({
            label: String(i + 1),
            onClick: () => {
              setQty(i + 1);
              setQtyOpen(false);
            },
          }))}
        />
      )}
      {sizeOpen && (
        <Dialog
          title="Size"
          actions={product.sizes.map((s) => {
            const unavailable = (product.outOfStockSizes || []).includes(s);
            return {
              label: unavailable ? `${s} · Out of stock` : s,
              disabled: unavailable,
              onClick: () => {
                setSize(s);
                setSizeOpen(false);
              },
            };
          })}
        />
      )}
    </div>
  );
}

export default function SuggestionsScreen() {
  const navigate = useNavigate();
  const session = useResultsSession();
  const { state, redesigning, tryMix, redesign, addToCart } = useKyraSession();
  const gridRef = useRef(null);
  const { toast, showToast } = useToast();
  const [exitOpen, setExitOpen] = useState(false);
  const [asked, setAsked] = useState(false); // new outfits on their way
  const [picksBySet, setPicksBySet] = useState({}); // round -> { category: option }
  const [inspected, setInspected] = useState(null); // { option, item, index, round }
  const sets = pickableRounds(session);
  const [setAt, setSetAt] = useState(null); // null: the newest set
  const at = setAt == null ? sets.length - 1 : Math.min(setAt, sets.length - 1);
  const round = sets[at] ?? null;
  const options = (round != null && session?.rounds[round]) || [];
  const rows = pieceRows(options);
  const picks = picksBySet[round] || {};

  // A new set arrives (Show me new outfits): open it.
  const newest = sets[sets.length - 1];
  useEffect(() => {
    setSetAt(null);
    setAsked(false);
  }, [newest]);

  // Product photos for all three outfits (hooks in a fixed number).
  const photos = [useProductPhotos(options[0] ? { ...options[0], round } : null), useProductPhotos(options[1] ? { ...options[1], round } : null), useProductPhotos(options[2] ? { ...options[2], round } : null)];
  const photoFor = (option, index) => photos[options.findIndex((o) => o.option === option)]?.(index) ?? null;

  const step = (by) => sets.length > 1 && setSetAt(Math.min(sets.length - 1, Math.max(0, at + by)));
  // Hand swipes move between sets of outfits, when there is more than one.
  useHandSwipe((direction) => !exitOpen && !inspected && step(direction === "right" ? 1 : -1));

  // Shop demo: a piece pinched and dragged onto the cart goes in (placeholder product); onto the bin, it's unpicked.
  useEffect(() => {
    const listener = async (e) => {
      const card = e.target instanceof Element ? e.target.closest("[data-piece]") : null;
      if (!SHOP_DEMO || !card || !gridRef.current?.contains(card)) return;
      const [category, optionText] = card.getAttribute("data-piece").split(":");
      const option = options.find((o) => o.option === Number(optionText));
      const index = option?.items.findIndex((item) => item.category === category) ?? -1;
      if (!option || index < 0) return;
      if (e.detail?.target === "cart") {
        const added = await addLookToCart({ option: { ...option, round, items: [option.items[index]] }, shop: state.shop, addToCart, photoFor: () => photoFor(option.option, index) });
        showToast(added ? "Added to cart" : "This piece is out of stock");
      } else if (e.detail?.target === "bin" && picks[category] === option.option) {
        setPicksBySet((all) => ({ ...all, [round]: togglePick(picks, category, option.option) }));
      }
    };
    document.addEventListener("pinchdrop", listener);
    return () => document.removeEventListener("pinchdrop", listener);
  });

  if (!session) return null;
  const designing = isDesigning(state.session, redesigning);

  const tryOn = async () => {
    if (round == null || !Object.keys(picks).length) return;
    const look = await tryMix(round, picks);
    if (look) navigate(LOOK_PATH);
    else showToast("Please try again", "error");
  };
  // "Skip try-on": the same look, shown as a list of pieces with no picture (no OpenAI call).
  const skipTryOn = async () => {
    if (round == null || !Object.keys(picks).length) return;
    const look = await tryMix(round, picks, { skipTryOn: true });
    if (look) navigate(LOOK_PATH);
    else showToast("Please try again", "error");
  };
  const more = async () => {
    if (designing) return;
    setAsked(true);
    const answer = await redesign("Three new outfits, each a top, bottom, shoes and accessory, different from the ones shown.");
    if (!answer) {
      setAsked(false);
      showToast("Please try again", "error");
    }
  };

  const inspectPiece = (category, choice) => {
    const option = options.find((o) => o.option === choice.option);
    if (!option) return;
    setInspected({ option, item: choice.item, index: choice.index, round });
  };
  const addInspectedToCart = (product, { size, qty }) => {
    if (!product.stock) {
      showToast("This piece is out of stock", "error");
      return;
    }
    addToCart(product, { size, qty });
    showToast("Added to cart");
  };

  return (
    <div className="suggest-wrap">
      <div inert={exitOpen || inspected ? "" : undefined}>
        <MixView
          rows={rows}
          picks={picks}
          onPick={(category, option) => setPicksBySet((all) => ({ ...all, [round]: togglePick(all[round] || {}, category, option) }))}
          onInspect={inspectPiece}
          faded={Boolean(inspected)}
          onTryOn={tryOn}
          onSkipTryOn={SKIP_TRYON ? skipTryOn : null}
          onMore={more}
          more={designing ? "Designing new outfits…" : "Show me new outfits"}
          busy={asked ? "Designing new outfits…" : ""}
          photoFor={photoFor}
          set={sets.length > 1 ? { at, of: sets.length } : null}
          onSet={step}
          gridRef={gridRef}
          draggable={SHOP_DEMO}
          header={
            <ShopHeader
              onExit={() => setExitOpen(true)}
              // Pinch and hold on the bin: the hold is the confirmation.
              onExitHold={() => navigate(BYE_PATH, { replace: true })} // Bye ends the visit
            />
          }
        />
      </div>
      {inspected && (
        <PieceOverlay
          sessionId={session.id}
          round={inspected.round}
          option={inspected.option}
          item={inspected.item}
          index={inspected.index}
          photoUrl={photoFor(inspected.option.option, inspected.index)}
          edits={editsForLook(state.shop, keyOf(inspected.round, inspected.option.option))}
          onAddToCart={addInspectedToCart}
          onAlternatives={(product) => {
            setInspected(null);
            navigate(ALTERNATIVES_PATH, {
              state: {
                round: inspected.round,
                option: inspected.option.option,
                pieceIndex: inspected.index,
                product,
              },
            });
          }}
          onClose={() => setInspected(null)}
        />
      )}
      <Toast toast={toast} />
      {session.actionError && <Toast kind="error">{session.actionError}</Toast>}
      {exitOpen && (
        <Dialog
          title="Exit"
          actions={[
            { label: "Keep looking", onClick: () => setExitOpen(false) },
            { label: "Exit", onClick: () => navigate(BYE_PATH, { replace: true }) }, // Bye ends the visit
          ]}
        >
          <p>Are you sure you want to exit? Your photo and looks will be forgotten.</p>
        </Dialog>
      )}
    </div>
  );
}
