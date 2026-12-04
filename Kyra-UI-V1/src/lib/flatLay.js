/**
 * Where each piece of an outfit sits in the Suggestions flat lay. Figma: Suggestion (2043:8151, design/
 * export-2/frames/outfit-card.png). Boxes are the frame's, in px from the screen's top left:
 *   top 181-733 x 731-1172, bracelet 657-849 x 1078-1176, bag 575-905 x 1295-1665,
 *   trousers 125-720 x 1190-2635, boots 565-905 x 2205-2620.
 * A one-piece takes the top and the trousers' space. A layer (outerwear) and up to two accessories take the
 * bag's and the bracelet's places; anything more isn't drawn (the card in the cart still lists it).
 * Pure: tested in lib.test.js.
 */
export const SLOTS = {
  top: { left: 181, top: 731, width: 552, height: 441 },
  onepiece: { left: 150, top: 731, width: 600, height: 1880 },
  bottom: { left: 125, top: 1190, width: 595, height: 1445 },
  shoes: { left: 565, top: 2205, width: 340, height: 415 },
  sideBig: { left: 575, top: 1295, width: 330, height: 370 }, // the bag's place
  sideSmall: { left: 657, top: 1040, width: 192, height: 170 }, // the bracelet's place
};

/** [{ item, index, slot }] for the pieces that get a place, in drawing order (bottoms first, top last). */
export function flatLay(items = []) {
  const placed = [];
  const taken = new Set();
  const put = (item, index, name) => {
    if (taken.has(name)) return false;
    taken.add(name);
    placed.push({ item, index, slot: name, box: SLOTS[name] });
    return true;
  };
  const sides = ["sideBig", "sideSmall"];
  items.forEach((item, index) => {
    const category = item.category;
    if (category === "onepiece") put(item, index, "onepiece") && taken.add("top").add("bottom");
    else if (category === "top" || category === "bottom" || category === "shoes") put(item, index, category);
  });
  // Layers before accessories, so a coat gets the bigger place.
  for (const category of ["outerwear", "accessory"]) {
    items.forEach((item, index) => {
      if (item.category === category) {
        const free = sides.find((name) => !taken.has(name));
        if (free) put(item, index, free);
      }
    });
  }
  const order = ["onepiece", "bottom", "shoes", "sideBig", "top", "sideSmall"];
  return placed.sort((a, b) => order.indexOf(a.slot) - order.indexOf(b.slot));
}

// ---- A close, overlapping flat lay (the pieces touch, like clothes laid out together) ----

/**
 * The visible part of a picture: the box around its pixels that aren't transparent, as fractions of the
 * picture ({ x0, y0, x1, y1 }), or null if nothing shows. The wardrobe's cut-outs are about half empty
 * margin, which kept the pieces far apart. rgba: canvas ImageData.data, width x height.
 */
export function trimBox(rgba, width, height, { alpha = 24 } = {}) {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (rgba[(y * width + x) * 4 + 3] > alpha) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  return { x0: x0 / width, y0: y0 / height, x1: (x1 + 1) / width, y1: (y1 + 1) / height };
}

/** Shape (width / height) of a piece's visible part until its picture is measured, by slot. */
export const DEFAULT_SHAPE = { top: 1.05, onepiece: 0.42, bottom: 0.48, shoes: 1.25, sideBig: 1.1, sideSmall: 1.4 };

// The most room each piece gets before the whole outfit is fitted to the screen (px on the 1080 screen).
const ROOM = {
  top: { width: 540, height: 560 },
  onepiece: { width: 560, height: 1450 },
  bottom: { width: 470, height: 1000 },
  shoes: { width: 290, height: 270 },
  sideBig: { width: 300, height: 320 },
  sideSmall: { width: 190, height: 150 },
};

// How much the pieces overlap (fractions of the piece named)
const TUCK = 0.1; // the bottom starts this far up the top: the top's hem lies over the waistband
const SHOES_IN = 0.55; // shoes: this much of their width over the bottom's right edge...
const SHOES_UP = 0.4; // ...and of their height over its hem
const BAG_IN = 0.45; // the bag (or a layer): this much of its width over the bottom's left edge
const BAG_DOWN = 0.12; // its top, this far down the bottom
const SMALL_IN = 0.35; // the bracelet: this much of its width over the top's right edge
const SMALL_DOWN = 0.55; // its top, this far down the top (at most 330 px)

const sizeIn = (room, shape) => (shape >= room.width / room.height ? { width: room.width, height: room.width / shape } : { width: room.height * shape, height: room.height });

/**
 * Where each piece goes so they touch and overlap: the top, the bottom tucked under its hem, the shoes over
 * the bottom's hem on the right, the bag over its left edge, the bracelet over the top's right edge (a
 * one-piece takes the top and bottom's place). Then the whole outfit is scaled (at most maxScale) and
 * centred in area. placed: flatLay(items); shapes: { slot: width / height of the visible part }.
 * -> placed with each box replaced: { left, top, width, height } in px on the screen.
 */
export function stackLayout(placed, shapes = {}, area = { left: 100, top: 430, width: 880, height: 1950 }, { maxScale = 1.15 } = {}) {
  const size = {};
  for (const { slot } of placed) size[slot] = sizeIn(ROOM[slot], shapes[slot] > 0 ? shapes[slot] : DEFAULT_SHAPE[slot]);
  const rect = {};
  const centred = (s, top) => ({ left: -s.width / 2, top, ...s });
  if (size.onepiece) rect.onepiece = centred(size.onepiece, 0);
  if (size.top && !size.onepiece) rect.top = centred(size.top, 0);
  if (size.bottom && !size.onepiece) rect.bottom = centred(size.bottom, rect.top ? rect.top.height * (1 - TUCK) : 0);
  const lowest = rect.onepiece || rect.bottom || rect.top;
  const upper = rect.onepiece || rect.top || rect.bottom;
  const right = (r) => r.left + r.width;
  const bottom = (r) => r.top + r.height;
  if (size.shoes) {
    const s = size.shoes;
    rect.shoes = lowest ? { left: right(lowest) - SHOES_IN * s.width, top: bottom(lowest) - SHOES_UP * s.height, ...s } : centred(s, 0);
  }
  if (size.sideBig) {
    const s = size.sideBig;
    const by = rect.bottom || rect.onepiece || rect.top;
    rect.sideBig = by ? { left: by.left - (1 - BAG_IN) * s.width, top: by.top + by.height * BAG_DOWN, ...s } : centred(s, 0);
  }
  if (size.sideSmall) {
    const s = size.sideSmall;
    rect.sideSmall = upper ? { left: right(upper) - SMALL_IN * s.width, top: upper.top + Math.min(upper.height * SMALL_DOWN, 330), ...s } : centred(s, 0);
  }
  const boxes = Object.values(rect);
  if (!boxes.length) return [];
  const x0 = Math.min(...boxes.map((r) => r.left));
  const y0 = Math.min(...boxes.map((r) => r.top));
  const x1 = Math.max(...boxes.map(right));
  const y1 = Math.max(...boxes.map(bottom));
  const scale = Math.min(maxScale, area.width / (x1 - x0), area.height / (y1 - y0));
  const dx = area.left + (area.width - (x1 - x0) * scale) / 2 - x0 * scale;
  const dy = area.top + (area.height - (y1 - y0) * scale) / 2 - y0 * scale;
  const round = (v) => Math.round(v * 10) / 10;
  return placed.map((p) => {
    const r = rect[p.slot];
    return { ...p, box: { left: round(dx + r.left * scale), top: round(dy + r.top * scale), width: round(r.width * scale), height: round(r.height * scale) } };
  });
}
