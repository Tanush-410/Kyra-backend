import { useEffect, useState } from "react";
import { trimBox } from "../lib/flatLay.js";

// url -> { shape, crop } once measured (null: couldn't be measured, show the whole picture). Kept for the
// whole visit: swiping back to an outfit doesn't measure its pieces again.
const measured = new Map();
const pending = new Map();
const SAMPLE = 160; // px: the picture is measured at this size, plenty for its outline

/** Measures a picture's visible part (lib/flatLay.js trimBox): { shape: width / height, crop } or null. */
function measure(url) {
  if (measured.has(url)) return Promise.resolve(measured.get(url));
  if (pending.has(url)) return pending.get(url);
  const job = (async () => {
    let result = null;
    try {
      const img = new Image();
      img.decoding = "async";
      img.src = url;
      await img.decode();
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const scale = Math.min(1, SAMPLE / Math.max(w, h));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const crop = trimBox(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      if (crop) result = { crop, shape: ((crop.x1 - crop.x0) * w) / ((crop.y1 - crop.y0) * h) };
    } catch {
      result = null; // not loadable, or from another site (can't be read): the whole picture, uncropped
    }
    measured.set(url, result);
    pending.delete(url);
    return result;
  })();
  pending.set(url, job);
  return job;
}

/**
 * The visible part of each picture: { [url]: { shape, crop } | null }; a url still being measured is
 * missing. Re-renders as each one is measured.
 */
export function usePhotoTrims(urls) {
  const key = urls.filter(Boolean).join("\n");
  const [, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    for (const url of key ? key.split("\n") : []) {
      if (!measured.has(url)) measure(url).then(() => live && setVersion((v) => v + 1));
    }
    return () => {
      live = false;
    };
  }, [key]);
  const trims = {};
  for (const url of urls) if (url && measured.has(url)) trims[url] = measured.get(url);
  return trims;
}
