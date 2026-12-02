import { useEffect, useMemo, useState } from "react";
import { kyraApi } from "../api/kyraClient.js";
import { ALTERNATIVES_API, API_BASE } from "../config.js";
import { alternativesForPiece, normalizeAlternativeProduct } from "../data/shopPlaceholders.js";

const API_PIECE = {
  top: "top",
  outerwear: "top",
  onepiece: "top",
  bottom: "bottom",
  shoes: "shoes",
  accessory: "accessory",
};

/**
 * Loads alternative products for a single piece.
 * Uses Half A's GET /api/v2/sessions/:id/alternatives endpoint when available, and falls back to
 * deterministic placeholder products when disabled, offline, or when the mirror has no wardrobe dataset.
 */
export function useAlternatives({ sessionId, round, option, piece, lookKey }) {
  const pieceId = piece?.id || "";
  const pieceCategory = piece?.category || "";
  const pieceName = piece?.name || "";
  const placeholders = useMemo(
    () => (piece ? alternativesForPiece(piece, { lookKey }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pieceId, pieceCategory, pieceName, lookKey],
  );
  const [live, setLive] = useState(null);
  const [liveCurrent, setLiveCurrent] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLive(null);
    setLiveCurrent(null);
    if (!ALTERNATIVES_API || !sessionId || !pieceCategory || !round || !option?.option) {
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    kyraApi
      .alternatives(sessionId, {
        round,
        option: option.option,
        piece: API_PIECE[pieceCategory] || "top",
        limit: 6,
      })
      .then((data) => {
        if (cancelled) return;
        const resolveUrl = (item) =>
          API_BASE && item.photoUrl?.startsWith("/") && !item.photoUrl.startsWith("//")
            ? { ...item, photoUrl: `${API_BASE}${item.photoUrl}` }
            : item;
        const rawList = data?.alternatives || data?.products || data?.items || [];
        if (data?.available !== false && data?.current) {
          setLiveCurrent(resolveUrl(normalizeAlternativeProduct(data.current, piece, { lookKey, index: 0 })));
        }
        if (data?.available !== false && Array.isArray(rawList) && rawList.length > 0) {
          setLive(rawList.map((raw, index) => resolveUrl(normalizeAlternativeProduct(raw, piece, { lookKey, index }))));
        } else {
          setLive(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLive(null);
          setLiveCurrent(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, round, option?.option, pieceId, pieceCategory, lookKey]);

  const alternatives = live && live.length > 0 ? live : placeholders;
  const source = live && live.length > 0 ? "api" : "placeholder";
  return { alternatives, current: liveCurrent, loading, source };
}
