import { isCardio } from "../data/program.js";

/* Where a lift came in its workout: opened it, or done near the end. Machines are busy, so the same
   workout is rarely done in the same order twice, and a lift done 6th isn't the lift done 1st.

   Only a saved order counts (session.order, written as each lift's first set is logged). Older
   workouts have none and read as unknown: unlike the fatigue estimate (fatigue.js), nothing here
   falls back to the program's order, because the screen would be stating a guess as a fact.
   Cardio is left out, so a warm-up on the stairs doesn't make the opening lift 2nd.
   Tested by scripts/test-lift-order.mjs. */

/**
 * A lift's place in a saved workout: { n, of, late }, or null when it isn't known. `n` counts from 1
 * and `of` is how many lifts were done. `late`: at least half of the workout's lifts came before it.
 */
export function placeIn(session, lift) {
  if (isCardio(lift) || !session?.sets?.[lift] || !session.order?.length) return null;
  const i = startedOrder(session.order).filter((n) => session.sets[n]).indexOf(lift);
  if (i < 0) return null; // added in an edit afterwards: when it was done was never recorded
  const of = Object.keys(session.sets).filter((n) => !isCardio(n)).length;
  return { n: i + 1, of, late: i / of >= 0.5 };
}

/** Lift names in the order they were started, cardio left out. */
export const startedOrder = (order) => (order || []).map((o) => o.n).filter((n) => !isCardio(n));

/** A lift's place in the workout going on now: its own if it's started, else the next one up. */
export function placeToday(order, lift) {
  const started = startedOrder(order), i = started.indexOf(lift);
  return i < 0 ? started.length + 1 : i + 1;
}

/** 1 -> "1st", 12 -> "12th", 22 -> "22nd". */
export function ordinal(n) {
  const tens = n % 100;
  return `${n}${tens >= 11 && tens <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;
}

/** "2nd of 6", or null when the place isn't known. */
export const placeText = (place) => (place ? (place.of === 1 ? "Only lift" : `${ordinal(place.n)} of ${place.of}`) : null);

/** The workouts with this lift, split by its place in them: { early, late, unknown }. */
export function splitByPlace(sessions, lift) {
  const out = { early: [], late: [], unknown: [] };
  for (const s of sessions) {
    if (!s.sets?.[lift]?.length) continue;
    const p = placeIn(s, lift);
    out[!p ? "unknown" : p.late ? "late" : "early"].push(s);
  }
  return out;
}
