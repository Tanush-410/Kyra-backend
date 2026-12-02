import assert from "node:assert/strict";
import { test } from "node:test";
import { productFromItem } from "../data/shopPlaceholders.js";
import { carouselOutfits, firstOfRound, isolationList, swappedItems, tryOnRequest } from "./outfitCarousel.js";

const piece = (category, name, wardrobeId) => ({ category, name, colorName: "Navy", hex: "#1F2A44", wardrobeId });
const outfit = (option, tag) => ({ option, title: `Outfit ${option}`, items: [piece("top", `Top ${tag}`, `F_COOL_00${option}`), piece("bottom", `Trousers ${tag}`), piece("shoes", `Boots ${tag}`), piece("accessory", `Bag ${tag}`)] });

test("Suggestions carousel: every designed outfit, oldest set first; a mix or a rated look isn't one", () => {
  const session = {
    rounds: {
      1: [outfit(1, "a"), outfit(2, "b"), outfit(3, "c")],
      2: [{ ...outfit(1, "mix"), mix: { round: 1, picks: { top: 2 } } }],
      3: [outfit(1, "d"), outfit(2, "e"), outfit(3, "f")],
    },
  };
  const list = carouselOutfits(session);
  assert.deepEqual(list.map((e) => `${e.round}.${e.option}`), ["1.1", "1.2", "1.3", "3.1", "3.2", "3.3"]);
  assert.equal(firstOfRound(list, 3), 3, "a new set opens at its first outfit");
  assert.equal(firstOfRound(list, 9), -1);
  assert.deepEqual(carouselOutfits(null), []);
});

test("a swiped-to alternative takes its piece's place; trying it on asks for a mix with its wardrobe id", () => {
  const entry = { round: 1, option: 2, outfit: outfit(2, "b") };
  const alt = { ...piece("top", "Silk shirt", "F_WARM_011"), image: "/wardrobe/F_WARM_011.webp", match: 91, brand: "Demo", price: 1999 };

  const shown = swappedItems(entry.outfit, { top: alt });
  assert.equal(shown[0].name, "Silk shirt");
  assert.equal(shown[0].swapped, true);
  assert.equal(shown[0].image, "/wardrobe/F_WARM_011.webp");
  assert.equal(shown[0].price, undefined, "the outfit takes the garment, not the card's shop fields");
  assert.equal(shown[1].name, "Trousers b", "the rest stays");
  assert.deepEqual(swappedItems(entry.outfit), entry.outfit.items);

  assert.deepEqual(tryOnRequest(entry, {}), { kind: "outfit" }, "nothing swapped: the outfit's own look");
  assert.deepEqual(tryOnRequest(entry, { top: alt }), { kind: "mix", picks: { top: { wardrobeId: "F_WARM_011" }, bottom: 2, shoes: 2, accessory: 2 } });
  const dress = { round: 1, option: 1, outfit: { option: 1, items: [piece("onepiece", "Wrap dress"), piece("shoes", "Flats")] } };
  assert.deepEqual(tryOnRequest(dress, { shoes: alt }), { kind: "none" }, "a dress can't be mixed");
});

test("isolation: the piece now in the outfit first, then its alternatives without repeats", () => {
  const original = piece("top", "Top a", "F_COOL_001");
  const list = isolationList(original, { ...original, match: 80 }, [piece("top", "One", "F_WARM_001"), piece("top", "Top a again", "F_COOL_001"), piece("top", "One again", "F_WARM_001"), piece("top", "Placeholder")]);
  assert.deepEqual(list.map((p) => p.name), ["Top a", "One"]);
  assert.equal(list[0].original, true);
  assert.equal(list[0].match, 80, "the backend's card for the piece on screen");
  assert.deepEqual(isolationList(original, null, []).map((p) => p.name), ["Top a"]);
});

test("% Match is never made up: a placeholder product has none unless the backend scored the piece", () => {
  assert.equal(productFromItem({ category: "top", name: "Crew tee" }).match, null);
  assert.equal(productFromItem({ category: "top", name: "Crew tee", match: 73 }).match, 73);
});
