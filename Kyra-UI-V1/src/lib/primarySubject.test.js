import test from "node:test";
import assert from "node:assert/strict";
import { createSubjectPicker } from "./primarySubject.js";

// A person as MediaPipe landmarks: only the torso points matter. cx = centre, w = shoulder width.
const person = (cx, w, cy = 0.5) => {
  const lm = Array.from({ length: 33 }, () => ({ x: cx, y: cy, visibility: 0 }));
  lm[0] = { x: cx, y: cy - w, visibility: 1 };
  lm[11] = { x: cx - w / 2, y: cy - w / 2, visibility: 1 };
  lm[12] = { x: cx + w / 2, y: cy - w / 2, visibility: 1 };
  lm[23] = { x: cx - w / 3, y: cy + w, visibility: 1 };
  lm[24] = { x: cx + w / 3, y: cy + w, visibility: 1 };
  return lm;
};

test("one person: that person", () => {
  const picker = createSubjectPicker();
  const a = person(0.5, 0.3);
  assert.equal(picker.pick([a]).pose, a);
});

test("two people: the bigger (nearer) one is followed, the other ignored", () => {
  const picker = createSubjectPicker();
  const near = person(0.5, 0.3), far = person(0.8, 0.1);
  const got = picker.pick([far, near]);
  assert.equal(got.pose, near);
  assert.equal(got.others, 1);
});

test("the subject is kept when someone slightly bigger walks in, and changes only for a clearly nearer person", () => {
  const picker = createSubjectPicker();
  const me = person(0.4, 0.3);
  picker.pick([me]);
  const slightly = person(0.75, 0.33);
  for (let i = 0; i < 10; i += 1) assert.equal(picker.pick([me, slightly]).pose, me);
  const muchNearer = person(0.75, 0.6);
  let chosen;
  for (let i = 0; i < 8; i += 1) chosen = picker.pick([me, muchNearer]).pose;
  assert.equal(chosen, muchNearer);
});

test("a person passing behind does not steal the visit, and an empty scene returns null", () => {
  const picker = createSubjectPicker();
  const me = person(0.5, 0.3);
  picker.pick([me]);
  assert.equal(picker.pick([me, person(0.1, 0.12)]).pose, me);
  assert.equal(picker.pick([]), null);
});
