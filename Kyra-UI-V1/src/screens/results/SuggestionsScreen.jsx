import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { backendUrl } from "../../api/kyraClient.js";
import KyraLoader from "../../components/KyraLoader.jsx";
import OptionCard from "../../components/OptionCard.jsx";
import PositionBar from "../../components/PositionBar.jsx";
import PrivacyExitDialog from "../../components/PrivacyExitDialog.jsx";
import ShopHeader from "../../components/ShopHeader.jsx";
import Toast from "../../components/Toast.jsx";
import { SHOP_DEMO, SKIP_TRYON } from "../../config.js";
import { useKyraSession } from "../../context/KyraSessionContext.jsx";
import { firstAvailableSize, formatPrice, productFromItem } from "../../data/shopPlaceholders.js";
import { useAlternatives } from "../../hooks/useAlternatives.js";
import { useHandSwipe, usePinchDrop } from "../../hooks/useHandSwipe.js";
import { useProductPhotos } from "../../hooks/useProductPhotos.js";
import { useResultsSession } from "../../hooks/useResultsSession.js";
import { useToast } from "../../hooks/useToast.js";
import { flatLay } from "../../lib/flatLay.js";
import { carouselOutfits, firstOfRound, isolationList, MIX_PIECES, swappedItems, tryOnRequest } from "../../lib/outfitCarousel.js";
import { BYE_PATH, LOOK_PATH } from "../../lib/shopRoutes.js";
import { isDesigning, keyOf } from "../../state/sessionReducer.js";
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
const cap = (text) => (text ? String(text)[0].toUpperCase() + String(text).slice(1) : "");

/**
 * One piece of the outfit as a card: its colour swatch, then what it is (the try-on screen's text-only and
 * failed views list the look this way).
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

/** The outfit's pieces as cards (the try-on screen's text-only and failed views). */
export function OutfitItems({ items }) {
  return (
    <ul className="suggest__items">
      {items.map((item) => (
        <ItemCard key={`${item.category}-${item.name}`} item={item} />
      ))}
    </ul>
  );
}

// lib/flatLay.js has the export-2 frame's boxes (the outfit from y 731); the late-November Suggestion frame
// (2440:14516) draws the same flat lay 264px higher, just under the position bar.
const LAY_SHIFT = -264;

/** A piece's picture, or its colour with its category icon and name until the picture is made. */
function PiecePicture({ item, url }) {
  return url ? (
    <img className="flatlay__photo" src={url} alt="" />
  ) : (
    <span className={`flatlay__tile${isLight(item.hex) ? " flatlay__tile--light" : ""}`} style={{ background: item.hex || "#777" }}>
      <img src={icon(categoryOf(item).icon)} alt="" />
      <span className="flatlay__name">{item.name}</span>
    </span>
  );
}

/**
 * The outfit as a flat lay (lib/flatLay.js), each piece a button: tap it to isolate it. photoFor(index):
 * the piece's picture or null. isolated: the category on its own (the rest fades, and it isn't drawn here).
 */
export function FlatLay({ items, photoFor = () => null, onPiece = null, isolated = null, draggable = false }) {
  return (
    <div className={`flatlay${isolated ? " flatlay--faded" : ""}`} aria-hidden={isolated ? "true" : undefined}>
      {flatLay(items).map(({ item, index, slot, box }) => {
        const style = { left: box.left, top: box.top + LAY_SHIFT, width: box.width, height: box.height };
        const label = `${categoryOf(item).label}: ${item.colorName ? `${item.colorName} ` : ""}${item.name}`;
        if (item.category === isolated) return null;
        return (
          <button
            key={`${index}-${item.name}`}
            type="button"
            className={`flatlay__piece flatlay__piece--${slot}`}
            style={style}
            aria-label={label}
            data-piece={item.category}
            data-pinch-drag={draggable ? "" : undefined}
            onClick={() => onPiece?.(item.category, index)}
            tabIndex={isolated ? -1 : undefined}
          >
            <PiecePicture item={item} url={photoFor(index)} />
          </button>
        );
      })}
    </div>
  );
}

/** The Figma chevron ("iconamoon:arrow-up-2-bold", 46 x 74): a grey 15 x 31 V. */
function Chevron({ side, onClick, disabled, label, top }) {
  return (
    <button type="button" className={`suggest__arrow suggest__arrow--${side}`} style={{ top }} onClick={onClick} disabled={disabled} aria-label={label}>
      <svg width="46" height="74" viewBox="0 0 46 74" aria-hidden="true">
        <path d={side === "left" ? "M29.5 21.5 L17 37 L29.5 52.5" : "M16.5 21.5 L29 37 L16.5 52.5"} fill="none" stroke="#8f8f8f" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

/**
 * The isolated piece's card (Figma "Edit outfit": "top after click", the card above the piece): brand, name
 * and price, chips, the cart, the "why", "Pairs with" and % Match. The wardrobe has no brands or prices: they
 * show only in the shop demo, as its placeholders (said so under the bar). % Match only when it is real.
 */
export function PieceInfoCard({ piece, onCart = null }) {
  const tags = [piece.material && `Material : ${cap(piece.material)}`, piece.fit && `Fit : ${cap(piece.fit)}`, piece.colorName && `Colour : ${piece.colorName}`].filter(Boolean);
  return (
    <article className="piece-card">
      <div className="piece-card__head">
        <div>
          {piece.brand && <span className="piece-card__brand">{piece.brand}</span>}
          <h2 className="piece-card__name">{piece.name}</h2>
        </div>
        {piece.price != null && <span className="piece-card__price">{formatPrice(piece.price)}</span>}
      </div>
      <div className="piece-card__row">
        <ul className="piece-card__tags">
          {tags.map((tag) => (
            <li key={tag}>{tag}</li>
          ))}
        </ul>
        {onCart && (
          <button type="button" className="piece-card__cart" onClick={onCart} aria-label={`Add ${piece.name} to cart`}>
            <img src={icon("header-cart.svg")} alt="" />
          </button>
        )}
      </div>
      {piece.quote && <p className="piece-card__quote">“{piece.quote}”</p>}
      <div className="piece-card__foot">
        {piece.pairs?.length > 0 && (
          <div className="piece-card__pairs">
            <span>Pairs with</span>
            <ul>
              {piece.pairs.slice(0, 6).map((pair, i) => (
                <li key={`${pair.category}-${i}`} title={pair.name} style={{ background: pair.hex || "#777" }} className={isLight(pair.hex) ? "piece-card__pair--light" : undefined}>
                  <img src={icon(categoryOf(pair).icon)} alt={pair.name} />
                </li>
              ))}
            </ul>
          </div>
        )}
        {piece.match != null && (
          <span className="piece-card__match" aria-label={`${Math.round(piece.match)}% match`}>
            <b>{Math.round(piece.match)}%</b>
            Match
          </span>
        )}
      </div>
    </article>
  );
}

/**
 * The isolated piece (Figma "item isolation" and "Swipe left and right", 2429:13983): its card, the piece
 * big, and the position bar for its alternatives. list: [the piece now in the outfit, ...alternatives].
 */
function Isolation({ list, at, onMove, onCart, onClose, photoRef, loading, note }) {
  const piece = list[at] || list[0];
  return (
    <div className="isolation">
      <button type="button" className="isolation__backdrop" aria-label="Back to the whole outfit" onClick={onClose} />
      <div className="isolation__card">
        <PieceInfoCard piece={piece} onCart={onCart} />
      </div>
      <button type="button" ref={photoRef} className="isolation__piece" aria-label={`${piece.name}${onCart ? ": pinch and drag to the cart" : ""}`} data-pinch-drag={onCart ? "" : undefined} onClick={onClose}>
        <PiecePicture item={piece} url={piece.photoUrl} />
      </button>
      {list.length > 1 && (
        <>
          <Chevron side="left" top={1312} label="Previous option" onClick={() => onMove(-1)} disabled={at === 0} />
          <Chevron side="right" top={1312} label="Next option" onClick={() => onMove(1)} disabled={at >= list.length - 1} />
        </>
      )}
      <PositionBar total={list.length} index={at} onSelect={(i) => onMove(i - at)} top={1880} left={124.5} width={831} label="Options for this piece" />
      <p className="isolation__note" aria-live="polite">
        {loading ? "Finding other options…" : list.length > 1 ? `${at + 1} of ${list.length} · swipe for other options` : "No other options for this piece on this mirror"}
        {note && (
          <>
            <br />
            {note}
          </>
        )}
      </p>
    </div>
  );
}

/**
 * Suggestions (Figma "Suggestion", 2440:14516): one whole outfit at a time, swiped left and right, with the
 * position bar under the header and the arrows and side shades when there are more outfits that way.
 * Tapping a piece isolates it (isolation: the props for <Isolation>). Pure: the dev previews use it.
 */
export function SuggestionsView({ total, at, onMove, items, photoFor, onPiece, isolation = null, onTryOn, onSkipTryOn = null, onMore, more = "Show me new outfits", busy = "", header, draggable = false }) {
  const isolated = isolation ? isolation.category : null;
  return (
    <div className="screen suggest">
      {header}
      {busy || !items ? (
        <div className="suggest__busy">
          <KyraLoader />
          <p className="screen__text suggest__busy-text">{busy || "Kyra is designing your looks…"}</p>
        </div>
      ) : (
        <>
          {!isolated && <PositionBar total={total} index={at} onSelect={(i) => onMove(i - at)} top={337} left={124.5} width={831} label="Outfits" />}
          {!isolated && at > 0 && <span className="suggest__shade suggest__shade--left" aria-hidden="true" />}
          {!isolated && at < total - 1 && <span className="suggest__shade suggest__shade--right" aria-hidden="true" />}
          <div className="suggest__outfit">
            <FlatLay items={items} photoFor={photoFor} onPiece={onPiece} isolated={isolated} draggable={draggable} />
          </div>
          {!isolated && total > 1 && (
            <>
              <Chevron side="left" top={1016} label="Previous outfit" onClick={() => onMove(-1)} disabled={at === 0} />
              <Chevron side="right" top={1016} label="Next outfit" onClick={() => onMove(1)} disabled={at >= total - 1} />
            </>
          )}
          {isolation ? (
            <Isolation {...isolation} />
          ) : (
            <div className="suggest__actions">
              <p className="suggest__hint">Tap a piece to see it on its own and swipe through other options.</p>
              <OptionCard label="Try this on" width="w840" onClick={onTryOn} />
              {onSkipTryOn && <OptionCard label="Skip try-on, just show my outfit" width="w840" onClick={onSkipTryOn} />}
              <button type="button" className="outline-button suggest__more" onClick={onMore} disabled={more !== "Show me new outfits"}>
                {more}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function SuggestionsScreen() {
  const navigate = useNavigate();
  const session = useResultsSession();
  const { state, redesigning, tryOn, tryMix, redesign, addToCart } = useKyraSession();
  const { toast, showToast } = useToast();
  const [exitOpen, setExitOpen] = useState(false);
  const [asked, setAsked] = useState(false); // new outfits on their way
  const [atChoice, setAtChoice] = useState(null); // null: the newest set's first outfit
  const [swapsByOutfit, setSwapsByOutfit] = useState({}); // "round.option" -> { category: alternative }
  const [isolated, setIsolated] = useState(null); // { category, index } of the piece on its own
  const [isoAt, setIsoAt] = useState(0);
  const photoRef = useRef(null);
  const dragStart = useRef(null);

  const list = carouselOutfits(session);
  const newest = list.length ? list[list.length - 1].round : null;
  const at = list.length ? Math.min(Math.max(0, atChoice ?? firstOfRound(list, newest)), list.length - 1) : 0;
  const entry = list[at] || null;
  const key = entry ? keyOf(entry.round, entry.option) : null;
  const swaps = (key && swapsByOutfit[key]) || {};
  const items = entry ? swappedItems(entry.outfit, swaps) : null;

  // A new set arrives (Show me new outfits): open its first outfit.
  useEffect(() => {
    setAtChoice(null);
    setAsked(false);
  }, [newest]);

  const photos = useProductPhotos(entry ? { ...entry.outfit, round: entry.round } : null);
  const photoFor = (index) => {
    const item = items?.[index];
    if (item?.swapped) return item.image ? backendUrl(item.image) : null;
    return photos(index);
  };

  // The isolated piece and its alternatives (live wardrobe garments only: a swap has to be wearable).
  const original = isolated && entry ? entry.outfit.items[isolated.index] : null;
  const base = original ? productFromItem(original, { lookKey: key, index: isolated.index }) : null;
  const { alternatives, current, loading } = useAlternatives({
    sessionId: session?.id,
    round: entry?.round,
    option: entry?.outfit,
    piece: base,
    lookKey: key,
    placeholders: false,
  });
  const isoList = base ? isolationList({ ...base, photoUrl: photos(isolated.index) }, current && { ...current, photoUrl: photos(isolated.index) || current.photoUrl }, alternatives) : [];
  const isoIndex = Math.min(isoAt, Math.max(0, isoList.length - 1));

  // Opening a piece: start on what's in the outfit now (a piece swapped earlier, if it's in the list).
  useEffect(() => {
    if (!isolated) return;
    const swap = swaps[isolated.category];
    const found = swap ? isoList.findIndex((p) => p.wardrobeId === swap.wardrobeId) : 0;
    setIsoAt(found > 0 ? found : 0);
  }, [isolated?.category, key, isoList.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const designing = isDesigning(state.session, redesigning);

  const moveOutfit = (by) => {
    if (!list.length) return;
    setIsolated(null);
    setAtChoice(Math.min(list.length - 1, Math.max(0, at + by)));
  };
  // Swiping in isolation: the option swiped to takes the piece's place in the outfit (the first is the original).
  const moveOption = (by) => {
    if (!isolated || isoList.length < 2) return;
    const next = Math.min(isoList.length - 1, Math.max(0, isoIndex + by));
    setIsoAt(next);
    setSwapsByOutfit((all) => {
      const mine = { ...(all[key] || {}) };
      if (next === 0) delete mine[isolated.category];
      else mine[isolated.category] = isoList[next];
      return { ...all, [key]: mine };
    });
  };
  const move = (by) => (isolated ? moveOption(by) : moveOutfit(by));

  const modal = exitOpen;
  useHandSwipe((direction) => !modal && move(direction === "right" ? 1 : -1));

  const addPiece = (piece) => {
    const product = { ...productFromItem(piece, { lookKey: key, index: isolated?.index ?? 0 }), ...(piece.wardrobeId ? { id: `wardrobe:${piece.wardrobeId}`, wardrobeId: piece.wardrobeId } : {}), photoUrl: piece.photoUrl || null };
    if (!product.stock) {
      showToast("This piece is out of stock", "error");
      return;
    }
    addToCart(product, { size: firstAvailableSize(product), qty: 1 });
    showToast("Added to cart");
  };
  const isoPiece = isoList[isoIndex] || null;
  usePinchDrop(photoRef, (target) => {
    if (target === "cart" && SHOP_DEMO && isoPiece) addPiece(isoPiece);
    else if (target === "bin") setIsolated(null);
  });

  // A piece of the outfit pinched and dragged onto the cart goes in (shop demo).
  useEffect(() => {
    const listener = (e) => {
      const card = e.target instanceof Element ? e.target.closest("[data-piece]") : null;
      if (!SHOP_DEMO || !card || !items || e.detail?.target !== "cart") return;
      const index = items.findIndex((item) => item.category === card.getAttribute("data-piece"));
      if (index >= 0) addPiece({ ...items[index], photoUrl: photoFor(index) });
    };
    document.addEventListener("pinchdrop", listener);
    return () => document.removeEventListener("pinchdrop", listener);
  });

  const putOn = async ({ skipTryOn = false } = {}) => {
    if (!entry) return;
    const request = tryOnRequest(entry, swaps);
    let look = null;
    if (request.kind === "none") {
      showToast("That swap can’t be tried on with this outfit", "error");
      return;
    }
    if (request.kind === "outfit" && !skipTryOn) {
      look = await tryOn(entry.round, entry.option);
    } else {
      // Skip try-on with nothing swapped: every piece of this outfit, which the backend shows as the outfit itself.
      const picks = request.kind === "mix" ? request.picks : Object.fromEntries(entry.outfit.items.filter((i) => MIX_PIECES.includes(i.category)).map((i) => [i.category, entry.option]));
      look = await tryMix(entry.round, picks, { skipTryOn });
    }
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

  // A finger drag left or right does what a hand swipe does.
  const onPointerDown = (event) => {
    dragStart.current = event.clientX;
  };
  const onPointerUp = (event) => {
    const start = dragStart.current;
    dragStart.current = null;
    if (start == null || modal) return;
    const scale = event.currentTarget.getBoundingClientRect().width / event.currentTarget.offsetWidth || 1;
    const delta = (event.clientX - start) / scale;
    if (Math.abs(delta) > 80) move(delta < 0 ? 1 : -1);
  };

  const shopNote = SHOP_DEMO && isoPiece?.price != null ? "Prices and brands are placeholders" : "";
  const isolation =
    isolated && isoPiece
      ? {
          category: isolated.category,
          list: isoList.map((p) => (SHOP_DEMO ? p : { ...p, brand: undefined, price: undefined })),
          at: isoIndex,
          onMove: moveOption,
          onCart: SHOP_DEMO ? () => addPiece(isoPiece) : null,
          onClose: () => setIsolated(null),
          photoRef,
          loading,
          note: shopNote,
        }
      : null;

  if (!session) return null;
  return (
    <div className="suggest-wrap" onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={() => (dragStart.current = null)}>
      <div inert={exitOpen ? "" : undefined}>
        <SuggestionsView
          total={list.length}
          at={at}
          onMove={moveOutfit}
          items={designing && !list.length ? null : items}
          photoFor={photoFor}
          onPiece={(category, index) => setIsolated({ category, index })}
          isolation={isolation}
          onTryOn={() => putOn()}
          onSkipTryOn={SKIP_TRYON ? () => putOn({ skipTryOn: true }) : null}
          onMore={more}
          more={designing ? "Designing new outfits…" : "Show me new outfits"}
          busy={asked ? "Designing new outfits…" : ""}
          draggable={SHOP_DEMO}
          header={
            <ShopHeader
              onBack={isolated ? () => setIsolated(null) : undefined}
              onExit={() => setExitOpen(true)}
              // Pinch and hold on the bin: the hold is the confirmation.
              onExitHold={() => navigate(BYE_PATH, { replace: true })} // Bye ends the visit
            />
          }
        />
      </div>
      <Toast toast={toast} />
      {session.actionError && <Toast kind="error">{session.actionError}</Toast>}
      {exitOpen && <PrivacyExitDialog onKeep={() => setExitOpen(false)} onDelete={() => navigate(BYE_PATH, { replace: true })} />}
    </div>
  );
}
