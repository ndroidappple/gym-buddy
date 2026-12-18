/* Checks the goal the coach opens a lift with (lib/setCoach.js openingAdvice): it carries a `goal` for
   the lift's badge, so the badge, the pre-filled first set and the coach's line name the same target,
   even when the coach builds on an older session done at the same point in the workout.
   Run: npm run test:coach   (exits 1 on any failure) */
import { openingAdvice } from "../src/lib/setCoach.js";
import { DEFAULT_K } from "../src/lib/fatigue.js";

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`✗ ${name}\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`); }
};
const S = (...xs) => xs.map(([w, r]) => ({ w, r }));
const press = { n: "Seated DB Shoulder Press", sets: 4, reps: [8, 12] };

// Fresh today; the latest session came after 6 shoulder sets, the one before it was fresh.
const history = [S([30, 10], [30, 8], [30, 8], [30, 7]), S([30, 13], [30, 9], [30, 6], [25, 8])];
const fresh = openingAdvice({ ex: press, history, firstLift: true, fatigue: { k: DEFAULT_K, now: 0, past: [6, 0] } });
// 30 × 13, 9, 6 there: set 1 held the top, set 2 fell short of the 11 that earns more weight.
eq("builds on the fresh session: set 1 at the top", [fresh.w, fresh.r], [30, 12]);
eq("badge goal is set 2, one more rep", fresh.goal, { w: 30, r: 10, sets: 1, set: 2 });
eq("line names the set", fresh.line.endsWith("Beat that: 30 × 10 on set 2."), true);

// No fatigue difference: the plain goal from the latest session, same in badge and first set.
const plain = openingAdvice({ ex: press, history, firstLift: false });
eq("plain goal", plain.goal, { w: 30, r: 11, sets: 1 });
eq("plain first set", [plain.w, plain.r], [30, 11]);

// A short night: match last time's best, and the badge says Match.
const easy = openingAdvice({ ex: press, history, firstLift: false, easy: "Short night." });
eq("easy: match", easy.goal, { w: 30, r: 10, sets: 1, match: true });

// Every return with numbers carries a goal that agrees with them (walkthrough weight aside). A goal on a
// later set (goal.set) shares the first set's weight; its reps are that set's.
for (const [name, o] of [["fresh", fresh], ["plain", plain], ["easy", easy],
  ["layoff", openingAdvice({ ex: press, history, firstLift: false, daysSince: 25 })],
  ["long layoff", openingAdvice({ ex: press, history, firstLift: false, daysSince: 50 })]]) {
  eq(`${name}: goal agrees`, [o.goal?.w, o.goal?.set > 1 ? o.r : o.goal?.r], [o.w, o.r]);
}

/* Set 1 never opens under last session's first work set. Nick's Pull day, 2026-12-15. */
const straight = { n: "Straight-Arm Pulldown", sets: 3, reps: [12, 15] };
// 70 × 16 last time is past the top of 12-15: set 1 used to be capped to 70 × 15.
const sa = openingAdvice({ ex: straight, history: [S([70, 16], [70, 12], [70, 10], [65, 12])], firstLift: true, fatigue: { k: 0, now: 0, past: [8] } });
eq("over the top last time: set 1 repeats it", [sa.w, sa.r], [70, 16]);
eq("over the top: goal stays on set 2", sa.goal, { w: 70, r: 13, sets: 1, set: 2 });

const row = { n: "Seated Cable Row (Close Grip)", sets: 3, reps: [8, 12] };
const rowHist = [S([115, 10], [115, 8], [115, 9], [115, 8]), S([115, 13], [115, 10], [115, 11], [115, 9]), S([115, 8], [105, 10], [105, 11], [105, 9])];
// Today after 8 back sets. The session at the same point (3rd back, 115 × 8) would ask 115 × 9, and
// scaling last week's goal for fatigue would ask 115 × 8. Both are under last week's 115 × 10.
const rw = openingAdvice({ ex: row, history: rowHist, firstLift: false, fatigue: { k: 0.0206, now: 8, past: [4, 4, 8] } });
eq("later than last time: set 1 holds last week's first set", [rw.w, rw.r], [115, 10]);
eq("later: goal agrees", rw.goal, { w: 115, r: 10, sets: 1 });
eq("later: line says match, not 'same effort'", rw.line.endsWith("matching 115 × 10 is a win."), true);

// A short night still matches, but never under last week's first set.
const pd = { n: "Lat Pulldown (Wide Grip)", sets: 4, reps: [8, 12] };
const ez = openingAdvice({ ex: pd, history: [S([130, 9], [120, 14], [120, 10])], firstLift: false, easy: "Short night." });
eq("easy: match at least last week's set 1", [ez.w, ez.r], [130, 9]);

// A first set under the bottom of the range last time sets no floor: 130 × 6 isn't worth repeating.
const low = openingAdvice({ ex: pd, history: [S([130, 6], [120, 10], [120, 9])], firstLift: false });
eq("under-range first set: no floor", [low.w, low.r], [120, 11]);

/* An older session can't pull the weight more than a step over last time. Nick's Push A, 2026-12-18:
   Cable Fly 25 × 10, 9, 8, 8 in September (done late), then 12.5 and 10 lb since. Opened at 25 × 11. */
const fly = { n: "Cable Fly (Low to High)", sets: 3, reps: [12, 15] };
const flyHist = [S([10, 10], [10, 7], [10, 6]), S([12.5, 10], [12.5, 10], [12.5, 7]), S([25, 10], [25, 9], [25, 8], [25, 8])];
const cf = openingAdvice({ ex: fly, history: flyHist, firstLift: false, daysSince: 18, fatigue: { k: 0.0206, now: 11, past: [4, 3, 11], nowSets: { chest: 7, triceps: 4 } } });
eq("dropped since: builds on last time's weight", cf.w, 10);
eq("dropped since: goal agrees", cf.goal.w, 10);
eq("dropped since: line quotes last time, not September", cf.line.startsWith("Last time 10 × 10, 7, 6"), true);
// More tired than last time (11 sets vs 4): the 12-rep range floor isn't sold as "the same effort" as 11.
eq("more tired: plain goal, not the range floor", [cf.w, cf.r], [10, 11]);
eq("more tired: no 'same effort' claim", cf.line, "Last time 10 × 10, 7, 6. Beat it by one: 10 × 11.");
// A step over is still fine: the older session at the same point stays the comparison.
const near = openingAdvice({ ex: fly, history: [S([20, 12], [20, 10]), S([25, 12], [25, 11], [25, 10])], firstLift: false, fatigue: { k: 0.0206, now: 11, past: [3, 11] } });
eq("a step over: older session still used", near.line.startsWith("Last time you did it"), true);

// A long layoff still eases back in under last time.
const lay = openingAdvice({ ex: pd, history: [S([130, 9], [130, 8])], firstLift: false, daysSince: 50 });
eq("long layoff: lighter is fine", lay.w < 130, true);

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("opening goal: all checks passed");
