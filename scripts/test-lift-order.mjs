/* Checks a lift's place in its workout (lib/liftOrder.js): the saved order decides, cardio doesn't
   count, and a workout with no saved order is unknown, never guessed.
   Run: npm run test:coach   (exits 1 on any failure) */
import assert from "node:assert/strict";
import { placeIn, placeToday, placeText, ordinal, splitByPlace } from "../src/lib/liftOrder.js";

const test = (name, fn) => { fn(); console.log("ok  ", name); };
const lift = () => [{ w: 100, r: 10 }];
/** A workout whose sets were saved as `saved` (program order) and done as `done`. */
const workout = (saved, done = null) => ({
  sets: Object.fromEntries(saved.map((n) => [n, /Stair/.test(n) ? [{ min: 10 }] : lift()])),
  ...(done ? { order: done.map((n, i) => ({ n, at: i })) } : {}),
});
const PRESS = "Flat DB Press", FLY = "Machine Pec Dec", CABLE = "Cable Fly (High to Low)", ROPE = "Tricep Pushdown (Rope)", STAIRS = "Stair Climber (Warm-up)";

test("the order done wins over the order saved", () => {
  const s = workout([PRESS, FLY, CABLE, ROPE], [ROPE, CABLE, FLY, PRESS]);
  assert.deepEqual(placeIn(s, PRESS), { n: 4, of: 4, late: true });
  assert.deepEqual(placeIn(s, ROPE), { n: 1, of: 4, late: false });
});
test("a cardio warm-up doesn't push the opening lift to 2nd", () => {
  const s = workout([PRESS, FLY, STAIRS], [STAIRS, PRESS, FLY]);
  assert.deepEqual(placeIn(s, PRESS), { n: 1, of: 2, late: false });
  assert.equal(placeIn(s, STAIRS), null);
});
test("early is under half the lifts done before it; the middle one of an odd number is early", () => {
  const s = workout([PRESS, FLY, CABLE, ROPE], [PRESS, FLY, CABLE, ROPE]);
  assert.deepEqual([PRESS, FLY, CABLE, ROPE].map((n) => placeIn(s, n).late), [false, false, true, true]);
  const odd = workout([PRESS, FLY, CABLE], [PRESS, FLY, CABLE]);
  assert.deepEqual([PRESS, FLY, CABLE].map((n) => placeIn(odd, n).late), [false, false, true]);
});
test("no saved order is unknown, not guessed from the program", () => {
  assert.equal(placeIn(workout([PRESS, FLY]), PRESS), null);
  assert.equal(placeIn(workout([PRESS, FLY], [PRESS]), FLY), null, "added in an edit");
  assert.equal(placeIn(workout([PRESS]), FLY), null, "not in the workout");
});
test("a lift whose sets were removed in an edit leaves no gap", () => {
  assert.deepEqual(placeIn(workout([FLY, CABLE], [PRESS, FLY, CABLE]), FLY), { n: 1, of: 2, late: false });
});
test("today: its own place once started, the next one up before that", () => {
  const order = [STAIRS, PRESS, FLY].map((n) => ({ n }));
  assert.equal(placeToday(order, FLY), 2);
  assert.equal(placeToday(order, ROPE), 3);
  assert.equal(placeToday([], ROPE), 1);
});
test("wording", () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"]);
  assert.equal(placeText({ n: 2, of: 6 }), "2nd of 6");
  assert.equal(placeText({ n: 1, of: 1 }), "Only lift");
  assert.equal(placeText(null), null);
});
test("split: every workout with the lift lands in one group", () => {
  const a = workout([PRESS, FLY], [PRESS, FLY]), b = workout([PRESS, FLY], [FLY, PRESS]), c = workout([PRESS, FLY]), d = workout([FLY], [FLY]);
  assert.deepEqual(splitByPlace([a, b, c, d], PRESS), { early: [a], late: [b], unknown: [c] });
});
