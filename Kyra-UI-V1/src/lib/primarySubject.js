// Several people in front of the mirror (an exhibition): follow ONE of them and treat everyone else as
// background noise. The subject is the biggest (nearest), most central person; once chosen they stay the
// subject, and it changes hands only when someone else is clearly bigger for several scans in a row, or the
// subject has been gone for a while. Poses are MediaPipe landmark lists in 0..1 image coordinates.
const L_SHOULDER = 11, R_SHOULDER = 12, L_HIP = 23, R_HIP = 24, NOSE = 0;
const MARGIN = 1.35;        // a challenger must be this much bigger than the subject...
const SWITCH_SCANS = 6;     // ...for this many scans in a row to take over
const LOST_SCANS = 12;      // the subject missing this many scans: whoever is best now is the subject
const MATCH_DISTANCE = 0.25; // the same person moved less than this (fraction of the frame) since the last scan

const visible = (p) => p && (p.visibility ?? 1) > 0.3;

/** Where a person is and how big they look: { x, y, size, score } (null when no torso is visible). */
export function describe(lm) {
  const pts = [lm[L_SHOULDER], lm[R_SHOULDER], lm[L_HIP], lm[R_HIP]].filter(visible);
  if (pts.length < 2) {
    const nose = lm[NOSE];
    return nose ? { x: nose.x, y: nose.y, size: 0.01, score: 0.01 } : null;
  }
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);
  const x = xs.reduce((a, b) => a + b, 0) / xs.length;
  const y = ys.reduce((a, b) => a + b, 0) / ys.length;
  const size = Math.max(width, height * 0.7);
  const centred = 1 - Math.min(1, Math.abs(x - 0.5) * 1.2); // 1 in the middle, less towards the sides
  return { x, y, size, score: size * (0.6 + 0.4 * centred) };
}

export function createSubjectPicker() {
  let last = null; // { x, y }
  let missing = 0;
  let challenger = 0;

  const reset = () => {
    last = null;
    missing = challenger = 0;
  };

  /** The one person to judge among this scan's poses: { pose, index, others } or null for an empty scene. */
  function pick(poses) {
    const people = (poses || []).map((pose, index) => ({ pose, index, ...describe(pose) })).filter((p) => p.score != null && p.x != null);
    if (people.length === 0) {
      missing += 1;
      if (missing > LOST_SCANS) reset();
      return null;
    }
    const best = people.reduce((a, b) => (b.score > a.score ? b : a));
    let chosen = best;
    if (last) {
      const near = people
        .map((p) => ({ p, d: Math.hypot(p.x - last.x, p.y - last.y) }))
        .sort((a, b) => a.d - b.d)[0];
      const same = near.d <= MATCH_DISTANCE ? near.p : null;
      if (same) {
        missing = 0;
        if (best !== same && best.score > MARGIN * same.score) {
          challenger += 1;
          chosen = challenger >= SWITCH_SCANS ? best : same;
        } else {
          challenger = 0;
          chosen = same;
        }
      } else {
        missing += 1;
        chosen = best; // nobody matches the last position: the best one
      }
    }
    if (chosen === best) challenger = 0;
    last = { x: chosen.x, y: chosen.y };
    return { pose: chosen.pose, index: chosen.index, others: people.length - 1, box: boxOf(chosen.pose) };
  }

  return { pick, reset };
}

/** A box around a person's visible landmarks, in 0..1 image coordinates. */
export function boxOf(lm) {
  const pts = lm.filter(visible);
  if (pts.length === 0) return null;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
