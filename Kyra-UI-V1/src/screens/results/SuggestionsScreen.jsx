import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { backendUrl } from "../../api/kyraClient.js";
import KyraLoader from "../../components/KyraLoader.jsx";
import OptionCard from "../../components/OptionCard.jsx";
import PositionBar from "../../components/PositionBar.jsx";
import PrivacyExitDialog from "../../components/PrivacyExitDialog.jsx";
import ShopHeader from "../../components/ShopHeader.jsx";
import Toast from "../../components/Toast.jsx";
import { SHOP_DEMO } from "../../config.js";
import { useKyraSession } from "../../context/KyraSessionContext.jsx";
import { firstAvailableSize, formatPrice, productFromItem } from "../../data/shopPlaceholders.js";
import { useAlternatives } from "../../hooks/useAlternatives.js";
import { useHandSwipe, usePinchDrop } from "../../hooks/useHandSwipe.js";
import { useProductPhotos } from "../../hooks/useProductPhotos.js";
import { useResultsSession } from "../../hooks/useResultsSession.js";
import { useToast } from "../../hooks/useToast.js";
import { flatLay, stackLayout } from "../../lib/flatLay.js";
import { usePhotoTrims } from "../../hooks/usePhotoTrims.js";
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

// The header's icons reach y ~505 on the kiosk (bin and cart to 346, the filter under the cart to ~503), so
// the position bar sits below them at 540 (the Figma frame's 337 put it across the icons).
const BAR_TOP = 540;
// Where the outfit is laid out: under the bar, above the hint and the buttons (y 2420), well inside the side
// chevrons, never bigger than its pieces' own size (lib/flatLay.js stackLayout scales and centres it here).
const LAY_AREA = { left: 160, top: 640, width: 760, height: 1720 };
const LAY_FIT = { maxScale: 1 };
// The side chevrons, at the outfit's middle
const CHEVRON_TOP = LAY_AREA.top + LAY_AREA.height / 2 - 37;
// Isolation (a piece on its own): everything 140 lower than the frame, clear of the header's icons too
const ISO_CHEVRON_TOP = 1452;
const ISO_BAR_TOP = 2020;

/**
 * A piece's picture, or its colour with its category icon and name until the picture is made. trim: the
 * picture's visible part (hooks/usePhotoTrims.js): the picture is drawn so that part fills the piece's box,
 * so pieces touch instead of being kept apart by empty margins. "measuring": nothing yet (so it doesn't
 * jump); null or left out: the whole picture, fitted (the isolated piece, or one that couldn't be measured).
 */
function PiecePicture({ item, url, trim = null }) {
  if (url && trim === "measuring") return null;
  if (url && trim) {
    const { x0, y0, x1, y1 } = trim.crop;
    const style = {
      width: `${100 / (x1 - x0)}%`,
      height: `${100 / (y1 - y0)}%`,
      left: `${(-100 * x0) / (x1 - x0)}%`,
      top: `${(-100 * y0) / (y1 - y0)}%`,
    };
    return <img className="flatlay__photo flatlay__photo--trimmed" src={url} alt="" style={style} />;
  }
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
 * The outfit as a flat lay, the pieces touching and overlapping (lib/flatLay.js stackLayout), each piece a
 * button: tap it to isolate it. photoFor(index): the piece's picture or null. isolated: the category shown
 * on its own (<Isolation>): the rest of the outfit is hidden meanwhile.
 */
export function FlatLay({ items, photoFor = () => null, onPiece = null, isolated = null, draggable = false }) {
  const placed = flatLay(items);
  const urls = placed.map(({ index }) => photoFor(index));
  const trims = usePhotoTrims(urls);
  const shapes = Object.fromEntries(placed.map(({ slot }, i) => [slot, trims[urls[i]]?.shape]));
  return (
    <div className={`flatlay${isolated ? " flatlay--hidden" : ""}`} aria-hidden={isolated ? "true" : undefined}>
      {stackLayout(placed, shapes, LAY_AREA, LAY_FIT).map(({ item, index, slot, box }, i) => {
        const style = { left: box.left, top: box.top, width: box.width, height: box.height };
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
            <PiecePicture item={item} url={urls[i]} trim={urls[i] && !(urls[i] in trims) ? "measuring" : trims[urls[i]]} />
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
          <Chevron side="left" top={ISO_CHEVRON_TOP} label="Previous option" onClick={() => onMove(-1)} disabled={at === 0} />
          <Chevron side="right" top={ISO_CHEVRON_TOP} label="Next option" onClick={() => onMove(1)} disabled={at >= list.length - 1} />
        </>
      )}
      <PositionBar total={list.length} index={at} onSelect={(i) => onMove(i - at)} top={ISO_BAR_TOP} left={124.5} width={831} label="Options for this piece" />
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
export function SuggestionsView({ total, at, onMove, items, photoFor, onPiece, isolation = null, onTryOn, onMore, more = "Show me new outfits", busy = "", header, draggable = false }) {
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
          {!isolated && <PositionBar total={total} index={at} onSelect={(i) => onMove(i - at)} top={BAR_TOP} left={124.5} width={831} label="Outfits" />}
          {!isolated && at > 0 && <span className="suggest__shade suggest__shade--left" aria-hidden="true" />}
          {!isolated && at < total - 1 && <span className="suggest__shade suggest__shade--right" aria-hidden="true" />}
          <div className="suggest__outfit">
            <FlatLay items={items} photoFor={photoFor} onPiece={onPiece} isolated={isolated} draggable={draggable} />
          </div>
          {!isolated && total > 1 && (
            <>
              <Chevron side="left" top={CHEVRON_TOP} label="Previous outfit" onClick={() => onMove(-1)} disabled={at === 0} />
              <Chevron side="right" top={CHEVRON_TOP} label="Next outfit" onClick={() => onMove(1)} disabled={at >= total - 1} />
            </>
          )}
          {isolation ? (
            <Isolation {...isolation} />
          ) : (
            <div className="suggest__actions">
              <p className="suggest__hint">Tap a piece to see it on its own and swipe through other options.</p>
              <OptionCard label="Try this on" width="w840" onClick={onTryOn} />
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
