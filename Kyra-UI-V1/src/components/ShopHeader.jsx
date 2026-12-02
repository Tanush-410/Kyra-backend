import { useNavigate } from "react-router-dom";
import { SHOP_DEMO } from "../config.js";
import { useKyraSession } from "../context/KyraSessionContext.jsx";
import { CART_PATH, FILTER_PATH, RESULTS_PATH } from "../lib/shopRoutes.js";
import { cartCount } from "../state/sessionReducer.js";
import AppHeader from "./AppHeader.jsx";

/**
 * The shop's top bar: the Figma header (AppHeader) wired to the kiosk routes. Bin = exit (onExit),
 * cart and filter go to their screens; back and the Kyra star (the account screen) as in AppHeader. The cart shows how many items
 * it holds and shakes when that changes. Cart and filter appear while the shop is on (VITE_SHOP_DEMO, on unless "false").
 * onExitHold: a pinch held on the bin (no dialog: the hold is the confirmation).
 * onBack: what the back arrow does here (by default, back one screen; see AppHeader).
 */
export default function ShopHeader({ onBack, onExit, onExitHold, onCart, onFilter, showCart = SHOP_DEMO, showFilter = SHOP_DEMO }) {
  const navigate = useNavigate();
  const { state } = useKyraSession();
  const count = cartCount(state.shop);
  return (
    <AppHeader
      onBack={onBack}
      onBin={onExit || (() => navigate(RESULTS_PATH))}
      onBinHold={onExitHold}
      onCart={SHOP_DEMO && showCart ? onCart || (() => navigate(CART_PATH)) : undefined}
      onFilter={SHOP_DEMO && showFilter ? onFilter || (() => navigate(FILTER_PATH)) : undefined}
      cartCount={count}
      cartPulse={count}
    />
  );
}
