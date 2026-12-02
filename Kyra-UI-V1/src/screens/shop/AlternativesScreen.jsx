import { useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Dialog from "../../components/Dialog.jsx";
import FigmaProductCard, { withLook } from "../../components/FigmaProductCard.jsx";
import OptionCard from "../../components/OptionCard.jsx";
import PositionBar from "../../components/PositionBar.jsx";
import ShopHeader from "../../components/ShopHeader.jsx";
import Toast from "../../components/Toast.jsx";
import { useKyraSession } from "../../context/KyraSessionContext.jsx";
import { applyFilters, firstAvailableSize, productsForLook } from "../../data/shopPlaceholders.js";
import { useAlternatives } from "../../hooks/useAlternatives.js";
import { useHandSwipe, usePinchDrop } from "../../hooks/useHandSwipe.js";
import { useSessionGuard } from "../../hooks/useSessionGuard.js";
import { useToast } from "../../hooks/useToast.js";
import { EDIT_LOOK_PATH, FILTER_PATH, RESULTS_PATH, SHOP_PATH } from "../../lib/shopRoutes.js";
import { activeOption, DEFAULT_PRICE_RANGE, editsForLook, keyOf } from "../../state/sessionReducer.js";
import "./shop.css";
import "./figma-shop.css";

const icon = (name) => `${import.meta.env.BASE_URL}assets/icons/${name}`;
const CARD_TOP = 370;
const BUTTONS_TOP = 1960;
const SWIPE_PX = 80;

/**
 * Swipe alternatives: swipe through other products for a single piece, each with its product card
 * and the segmented position bar. Uses placeholder products until Half A's endpoint is ready.
 */
export default function AlternativesScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const session = useSessionGuard();
  const { state, addToCart, clearFilters, editPiece } = useKyraSession();
  const { toast, showToast } = useToast();
  const photoRef = useRef(null);
  const dragStart = useRef(null);

  const [index, setIndex] = useState(0);
  const [picks, setPicks] = useState({});
  const [menu, setMenu] = useState(false);
  const [qtyOpen, setQtyOpen] = useState(false);
  const [sizeOpen, setSizeOpen] = useState(false);
  const [outOfStock, setOutOfStock] = useState(null);
  const [exitOpen, setExitOpen] = useState(false);

  const look = activeOption(session);
  const round = location.state?.round ?? session?.active?.round ?? session?.currentRound ?? 0;
  const optionNumber = location.state?.option ?? look?.option;
  const roundOption = session?.rounds?.[round]?.find((o) => o.option === optionNumber) || look;
  const option = roundOption ? { ...roundOption, round } : null;
  const lookKey = option ? keyOf(round, option.option) : null;

  const lookProducts = option ? productsForLook(option, lookKey, editsForLook(state.shop, lookKey)) : [];
  const pieceIndex = Number.isInteger(location.state?.pieceIndex) ? location.state.pieceIndex : 0;
  const base = location.state?.product || lookProducts[Math.min(pieceIndex, Math.max(0, lookProducts.length - 1))] || null;

  const { alternatives, loading, source } = useAlternatives({
    sessionId: session?.id,
    round,
    option,
    piece: base,
    pieceIndex,
    lookKey,
  });

  const visible = applyFilters(alternatives, state.shop.filters);
  const at = Math.min(index, Math.max(0, visible.length - 1));
  const currentRaw = visible[at] || null;
  const current = currentRaw ? withLook(currentRaw, option, currentRaw.photoUrl || null) : null;
  const pick = current ? { qty: 1, size: firstAvailableSize(current), ...picks[current.id] } : null;

  const isFiltered = state.shop.filters.from !== DEFAULT_PRICE_RANGE.from || state.shop.filters.to !== DEFAULT_PRICE_RANGE.to;
  const modalOpen = menu || qtyOpen || sizeOpen || Boolean(outOfStock) || exitOpen;

  const move = (by) => setIndex((i) => Math.min(visible.length - 1, Math.max(0, i + by)));
  const choose = (patch) => current && setPicks((all) => ({ ...all, [current.id]: { ...pick, ...patch } }));

  const backToPiece = () => navigate(SHOP_PATH, { state: { pieceIndex } });

  const selectPiece = () => {
    setMenu(false);
    if (!current || !lookKey) return;
    if (!current.stock) {
      setOutOfStock(current);
      return;
    }
    editPiece({ key: lookKey, category: current.category, product: current });
    showToast("Piece updated");
    navigate(SHOP_PATH, { state: { pieceIndex } });
  };

  const add = () => {
    setMenu(false);
    if (!current) return;
    if (!current.stock) {
      setOutOfStock(current);
      return;
    }
    addToCart(current, { size: pick.size, qty: pick.qty });
    showToast("Added to cart");
  };

  const onPointerDown = (event) => {
    dragStart.current = event.clientX;
  };
  const onPointerUp = (event) => {
    const start = dragStart.current;
    dragStart.current = null;
    if (start == null) return;
    const scale = event.currentTarget.getBoundingClientRect().width / event.currentTarget.offsetWidth || 1;
    const delta = (event.clientX - start) / scale;
    if (Math.abs(delta) > SWIPE_PX) move(delta < 0 ? 1 : -1);
  };

  useHandSwipe((direction) => !modalOpen && move(direction === "right" ? 1 : -1));
  usePinchDrop(photoRef, (target) => {
    if (target === "cart") add();
    else if (target === "bin") {
      showToast("Item discarded");
      move(1);
    }
  });

  if (!session) return <div className="screen" />;

  return (
    <div
      className="screen"
      onKeyDown={(e) => {
        if (modalOpen) return;
        if (e.key === "ArrowRight") move(1);
        else if (e.key === "ArrowLeft") move(-1);
      }}
    >
      <ShopHeader onExit={() => setExitOpen(true)} />
      <main className="shop-figma" inert={modalOpen ? "" : undefined}>
        {base && (
          <p
            style={{
              position: "absolute",
              top: 280,
              left: 113,
              width: 850,
              margin: 0,
              textAlign: "center",
              fontSize: 32,
              lineHeight: 1.25,
              color: "rgba(255, 255, 255, 0.78)",
            }}
          >
            Alternatives for {base.name}
          </p>
        )}

        {!current ? (
          <div className="shop__empty" style={{ position: "absolute", top: 900, left: 113, width: 850 }}>
            <p>{loading ? "Finding alternatives…" : "No alternatives found."}</p>
            {!loading && isFiltered && <p>No alternatives for this piece match that price range.</p>}
            <div className="fpc-buttons" style={{ position: "static", alignItems: "center" }}>
              {isFiltered && <OptionCard label="Clear filters" width="w840" onClick={clearFilters} />}
              <OptionCard label="Edit filters" width="w840" onClick={() => navigate(FILTER_PATH)} />
              <OptionCard label="Back to piece" width="w840" onClick={backToPiece} />
            </div>
          </div>
        ) : (
          <>
            {at > 0 && <span className="fpc-shade fpc-shade--left" style={{ top: CARD_TOP + 330 }} aria-hidden="true" />}
            {at < visible.length - 1 && <span className="fpc-shade fpc-shade--right" style={{ top: CARD_TOP + 330 }} aria-hidden="true" />}
            <div
              style={{ position: "absolute", top: CARD_TOP, left: 0, width: 1080 }}
              onPointerDown={onPointerDown}
              onPointerUp={onPointerUp}
              onPointerCancel={() => (dragStart.current = null)}
            >
              <FigmaProductCard
                product={current}
                qty={pick.qty}
                size={pick.size}
                photoRef={photoRef}
                onPhoto={() => setMenu(true)}
                onQty={() => setQtyOpen(true)}
                onSize={() => setSizeOpen(true)}
              />
            </div>
            <button
              type="button"
              className="fpc-arrow fpc-arrow--left"
              style={{ top: CARD_TOP + 268 }}
              aria-label="Previous alternative"
              onClick={() => move(-1)}
              disabled={at === 0}
            >
              <img src={icon("arrow-left.svg")} alt="" width="74" height="74" />
            </button>
            <button
              type="button"
              className="fpc-arrow fpc-arrow--right"
              style={{ top: CARD_TOP + 268 }}
              aria-label="Next alternative"
              onClick={() => move(1)}
              disabled={at >= visible.length - 1}
            >
              <img src={icon("arrow-right.svg")} alt="" width="74" height="74" />
            </button>

            <PositionBar
              total={visible.length}
              index={at}
              onSelect={setIndex}
              top={CARD_TOP + 1348}
              label="Alternative position"
            />
            <p className="fpc-note" style={{ top: CARD_TOP + 1384 }} aria-live="polite">
              {at + 1} of {visible.length} · {source === "api" ? "Live alternatives" : "Placeholder alternatives"}
            </p>

            <div className="fpc-buttons" style={{ top: BUTTONS_TOP }}>
              <OptionCard label="Select this piece" width="w840" onClick={selectPiece} />
              <OptionCard label="Back to piece" width="w840" onClick={backToPiece} />
            </div>
          </>
        )}
      </main>
      <Toast toast={toast} />

      {menu && current && (
        <Dialog
          label={`${current.name}: options`}
          top={860}
          actions={[
            { label: "Select this piece", onClick: selectPiece },
            { label: "Add to cart", onClick: add },
            {
              label: "Edit outfit",
              onClick: () =>
                navigate(EDIT_LOOK_PATH, {
                  state: { round, option: option?.option, piece: current.category === "outerwear" ? "top" : current.category },
                }),
            },
            { label: "Back", onClick: () => setMenu(false) },
          ]}
        />
      )}
      {qtyOpen && current && (
        <Dialog
          title="Quantity"
          actions={[
            ...Array.from({ length: Math.max(1, Math.min(5, current.stock || 1)) }, (_, i) => ({
              label: String(i + 1),
              onClick: () => {
                choose({ qty: i + 1 });
                setQtyOpen(false);
              },
            })),
          ]}
        />
      )}
      {sizeOpen && current && (
        <Dialog
          title="Size"
          actions={current.sizes.map((size) => {
            const unavailable = (current.outOfStockSizes || []).includes(size);
            return {
              label: unavailable ? `${size} · Out of stock` : size,
              disabled: unavailable,
              onClick: () => {
                choose({ size });
                setSizeOpen(false);
              },
            };
          })}
        />
      )}
      {outOfStock && (
        <Dialog
          title="Out of stock"
          actions={[
            {
              label: "Next alternative",
              onClick: () => {
                setOutOfStock(null);
                move(1);
              },
            },
            { label: "Continue shopping", onClick: () => setOutOfStock(null) },
          ]}
        >
          <p>We are sorry to inform that the item is out of stock</p>
        </Dialog>
      )}
      {exitOpen && (
        <Dialog
          title="Exit"
          actions={[
            { label: "Continue shopping", onClick: () => setExitOpen(false) },
            { label: "Exit", onClick: () => navigate(RESULTS_PATH) },
          ]}
        >
          <p>Are you sure you want to exit?</p>
        </Dialog>
      )}
    </div>
  );
}
