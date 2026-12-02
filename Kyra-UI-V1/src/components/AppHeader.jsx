import { useRef } from "react";
import { useNavigate } from "react-router-dom";
import { ACCOUNT_PATH } from "../lib/shopRoutes.js";
import { usePinchHold } from "../hooks/useHandSwipe.js";
import { useBack } from "./PinchBack.jsx";
import "./AppHeader.css";

const icon = (name) => `${import.meta.env.BASE_URL}assets/icons/${name}`;

/**
 * Top bar. Figma: "constant" (2393:14200, 1080 x 210) and "only where necessary" (2393:14201, 1080 x 362.6),
 * from the Demo Prototype frames of late November.
 *
 * Top row: back (famicons:arrow-back-circle, 125px in a 174px box) on the left, the Kyra star (164px) on the
 * right. The profile icon is gone: the star opens the account screen ("Discover KYRA Context"). Screens after
 * the analysis add the round tools under them ("only where necessary"): bin (end the visit) on the left,
 * cart and filter on the right. Each tool appears only when its handler is passed, so a screen shows just
 * what works there.
 *
 * onBack: what back does here. By default it goes back one screen, and the arrow shows only where going
 *   back is allowed (the same rules as a pinch on empty screen, lib/pinchBack.js). back={false} hides it.
 * onKyraClick: the star. By default it opens the account screen.
 * cartPulse: the cart shakes once to show something was just added to it (Figma note: "the cart icon
 * starts vibrating to catch attention"). Change the value (a counter) to shake it again.
 * cartCount: a badge with the number of items in the cart (hidden at 0).
 * onBinHold: a pinch held on the bin for 1.5 s (a ring fills) ends the visit with no dialog: the hold is
 *   the confirmation. A click (mouse, or a pinch elsewhere) still calls onBin.
 * The bin and the cart are also drop targets for the shop demo's pinch and drag (data-drop).
 */
export default function AppHeader({
  onBack,
  back = true,
  onKyraClick,
  onBin,
  onCart,
  onFilter,
  onBinHold,
  cartPulse = 0,
  cartCount = 0,
  paddingX = 18,
}) {
  const tools = Boolean(onBin || onCart || onFilter);
  const binRef = useRef(null);
  const navigate = useNavigate();
  const history = useBack();
  const goBack = onBack || (history.target ? history.goBack : null);
  const showBack = back && Boolean(goBack);
  const openKyra = onKyraClick || (() => navigate(ACCOUNT_PATH));
  usePinchHold(binRef, onBinHold);
  return (
    <header className={`app-header${tools ? " app-header--tools" : ""}`} style={{ paddingInline: paddingX }}>
      <div className="app-header__row app-header__row--top">
        {showBack ? (
          <button type="button" className="app-header__back" onClick={goBack} aria-label="Back">
            <img src={icon("header-back.svg")} alt="" width="125" height="125" />
          </button>
        ) : (
          <span className="app-header__back" aria-hidden="true" />
        )}
        <button type="button" className="app-header__kyra" onClick={openKyra} aria-label="Discover KYRA">
          <img src={icon("kyra-star.svg")} alt="" width="105.585" height="105.582" />
        </button>
      </div>
      {(onBin || onCart) && (
        <div className="app-header__row app-header__row--tools">
          {onBin && (
            <button
              ref={binRef}
              type="button"
              className="app-header__tool"
              onClick={onBin}
              aria-label="End my visit"
              data-drop="bin"
              data-pinch-hold={onBinHold ? "" : undefined}
            >
              <img src={icon("header-bin.svg")} alt="" width="156.6" height="156.6" />
            </button>
          )}
          {onCart && (
            <button
              type="button"
              key={cartPulse}
              className={`app-header__tool app-header__tool--end${cartPulse ? " app-header__tool--pulse" : ""}`}
              onClick={onCart}
              aria-label={cartCount ? `Cart, ${cartCount} items` : "Cart"}
              data-drop="cart"
            >
              <img src={icon("header-cart.svg")} alt="" width="156.6" height="156.6" />
              {cartCount > 0 && <span className="app-header__badge">{cartCount}</span>}
            </button>
          )}
        </div>
      )}
      {onFilter && (
        <div className="app-header__row app-header__row--tools">
          <button type="button" className="app-header__tool app-header__tool--end" onClick={onFilter} aria-label="Filters">
            <img src={icon("header-filter.svg")} alt="" width="156.6" height="156.6" />
          </button>
        </div>
      )}
    </header>
  );
}
