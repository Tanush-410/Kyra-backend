import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { useKyraSession } from "../context/KyraSessionContext.jsx";
import { OWN_CLICK, PINCH_EMPTY_EVENT, pinchBackTarget } from "../lib/pinchBack.js";
import { phaseOf } from "../state/sessionReducer.js";

export { PINCH_EMPTY_EVENT };

// Outside the provider (component previews), there is nowhere to go back to.
const BackContext = createContext({ target: null, goBack: () => {} });

/**
 * Where "back" goes from this screen: { target, goBack }. target is the screen back would land on, or null
 * where going back isn't allowed (the start, Bye, or into the screens before the photo once a visit has
 * started). The header's back arrow shows only when there is a target; goBack goes there.
 */
export function useBack() {
  return useContext(BackContext);
}

/**
 * "Back": the header's arrow, and a pinch, click or tap anywhere that isn't a button. Keeps its own list of
 * the screens visited (the browser's history can't be read) so it can tell where back would land, and
 * refuses where that would break a visit (lib/pinchBack.js).
 */
export default function PinchBack({ children = null }) {
  const navigate = useNavigate();
  const location = useLocation();
  const type = useNavigationType();
  const { state } = useKyraSession();
  const phase = phaseOf(state.session);
  const sessionActive = phase === "capture" || phase === "results";
  const stack = useRef([]);
  const [path, setPath] = useState(location.pathname);

  useEffect(() => {
    const here = location.pathname;
    const list = stack.current;
    if (type === "POP") {
      const at = list.lastIndexOf(here);
      if (at >= 0) list.length = at + 1;
      else list.push(here);
    } else if (type === "REPLACE" && list.length) list[list.length - 1] = here;
    else if (list[list.length - 1] !== here) list.push(here);
    if (here === "/") stack.current = ["/"]; // a new visit starts a new list
    setPath(`${location.key}:${here}`); // the list changed: work out the target again
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const live = useRef({ sessionActive });
  live.current = { sessionActive };

  const goBack = useCallback(
    (how = "back") => {
      const target = pinchBackTarget({
        stack: stack.current,
        sessionActive: live.current.sessionActive,
        modalOpen: Boolean(document.querySelector("[inert]")),
      });
      if (target) {
        console.log(`[kyra] ${how} -> back to`, target);
        navigate(-1);
      } else {
        console.log(`[kyra] ${how} -> no going back from here`);
      }
    },
    [navigate],
  );

  useEffect(() => {
    const onEmptyPinch = () => goBack("pinch on empty screen");

    // A click or tap on empty screen does the same. Not a click that ends a swipe (the cart's card).
    let down = null;
    const onDown = (e) => (down = { x: e.clientX, y: e.clientY });
    const onClick = (e) => {
      const swiped = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12;
      down = null;
      if (!e.isTrusted || e.button !== 0 || swiped) return; // a pinch's own clicks are handled by the pinch
      if (!(e.target instanceof Element) || e.target.closest(OWN_CLICK)) return;
      goBack("click on empty screen");
    };

    window.addEventListener(PINCH_EMPTY_EVENT, onEmptyPinch);
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener(PINCH_EMPTY_EVENT, onEmptyPinch);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("click", onClick);
    };
  }, [goBack]);

  // A dialog isn't counted here: while one is open the header behind it can't be pressed anyway.
  const target = useMemo(
    () => pinchBackTarget({ stack: stack.current, sessionActive, modalOpen: false }),
    [path, sessionActive], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const value = useMemo(() => ({ target, goBack: () => goBack("back arrow") }), [target, goBack]);

  return <BackContext.Provider value={value}>{children}</BackContext.Provider>;
}
