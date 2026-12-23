/* Checks the miss rule (src/lib/missRule.js): when repeated misses count, when they don't, and the lighter
   weight offered. Run: npm run test:coach   (exits 1 on any failure) */
import { missLog, missRun, lighterOffer, sinceLighter, missLine } from "../src/lib/missRule.js";

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`✗ ${name}\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`); }
};
const bench = { n: "Flat Barbell Bench Press", sets: 3, reps: [8, 12] };
const S = (...xs) => xs.map(([w, r]) => ({ w, r }));
const dateBack = (d) => new Date(Date.UTC(2026, 11, 20) - d * 864e5).toISOString().slice(0, 10);
/** A log, newest first, one workout a week; each is its sets, or { sets, ...overrides }. */
const L = (...xs) => xs.map((x, i) => ({ date: dateBack(i * 7), load: 0, low: false, ...(Array.isArray(x) ? { sets: x } : x) }));
const at = (w, ...rs) => S(...rs.map((r) => [w, r]));
const run = (ex, ...xs) => missRun(ex, L(...xs)).misses;
const to = (ex, ...xs) => { const o = lighterOffer(ex, L(...xs)); return o && [o.misses, o.from, o.to]; };

// Counting
eq("one workout: nothing to miss", run(bench, at(100, 9, 8, 8)), 0);
eq("one miss", run(bench, at(100, 9, 8, 8), at(100, 9, 8, 8)), 1);
eq("two misses", run(bench, at(100, 9, 8, 8), at(100, 9, 8, 8), at(100, 9, 8, 8)), 2);
eq("sliding back counts", run(bench, at(100, 7, 6, 6), at(100, 8, 7, 7), at(100, 9, 8, 8)), 2);
eq("a hit ends the run", run(bench, at(100, 9, 8, 8), at(100, 9, 8, 8), at(100, 8, 8, 8), at(100, 8, 8, 8)), 1);
eq("one more rep on a later set is progress", run(bench, at(100, 9, 9, 8), at(100, 9, 8, 8), at(100, 9, 8, 8)), 0);
eq("a goal on set 3 is met on set 3", run(bench, at(100, 12, 11, 9), at(100, 12, 11, 8)), 0);
eq("a goal on set 3, missed", run(bench, at(100, 12, 10, 8), at(100, 12, 11, 8)), 1);
eq("earned weight, then short of the range on it", run(bench, at(105, 6, 6, 5), at(100, 12, 11, 10)), 1);
eq("earned weight, and made it", run(bench, at(105, 8, 7, 7), at(100, 12, 11, 10)), 0);
eq("earned weight not tried: no miss", run(bench, at(100, 11, 10, 10), at(100, 12, 11, 10)), 0);

// What doesn't count
const flat = at(100, 9, 8, 8);
eq("went lighter on purpose", run(bench, at(90, 9, 8, 8), flat, flat), 0);
eq("a short night ends the run", run(bench, { sets: flat, low: true }, flat, flat), 0);
eq("a short night in between", run(bench, flat, { sets: flat, low: true }, flat, flat), 1);
eq("a month off", missRun(bench, [{ date: "2026-12-20", sets: flat, load: 0 }, { date: "2026-11-22", sets: flat, load: 0 }, { date: "2026-11-15", sets: flat, load: 0 }]).misses, 0);
eq("done much later in the workout", run(bench, { sets: flat, load: 6 }, { sets: flat, load: 0 }, flat), 0);
eq("done later both times: a fair comparison", run(bench, { sets: flat, load: 6 }, { sets: flat, load: 6 }), 1);

// The offer
eq("one miss: no offer", to(bench, flat, flat), null);
eq("two: about 5% less", to(bench, flat, flat, flat), [2, 100, 95]);
eq("three: about 10% less", to(bench, flat, flat, flat, flat), [3, 100, 90]);
eq("still offered after three", to(bench, flat, flat, flat, flat, flat, flat), [5, 100, 90]);
const press = { n: "Leg Press (Heavy)", sets: 3, reps: [8, 12] };
eq("big leg lifts move in 10s", to(press, at(300, 9, 8), at(300, 9, 8), at(300, 9, 8), at(300, 9, 8)), [3, 300, 270]);
const curl = { n: "Seated DB Curl", sets: 3, reps: [10, 12] };
eq("light weight: 5 off 25 is too much after two", to(curl, at(25, 10), at(25, 10), at(25, 10)), null);
eq("light weight: offered after three", to(curl, at(25, 10), at(25, 10), at(25, 10), at(25, 10)), [3, 25, 20]);
eq("very light: never a third off", to(curl, at(15, 10), at(15, 10), at(15, 10), at(15, 10)), null);
eq("off a 27.5: steps from the weight in use", to(curl, at(27.5, 10), at(27.5, 10), at(27.5, 10), at(27.5, 10)), [3, 27.5, 22.5]);
eq("bodyweight only: nothing to take off", to({ n: "Pull-Up", sets: 3, reps: [6, 10] }, at(0, 7), at(0, 7), at(0, 7), at(0, 7)), null);
eq("planks: no", to({ n: "Plank", sets: 3, reps: [30, 60] }, at(25, 30), at(25, 30), at(25, 30), at(25, 30)), null);
eq("already came down on its own", to(bench, S([105, 6], [100, 8]), S([105, 6], [105, 6]), at(100, 12, 11, 10)), null);

// Reps to aim for: what 100 × 9 is worth at 90, less one, inside the range.
eq("reps at the lighter weight", lighterOffer(bench, L(flat, flat, flat, flat)).r, 12);
eq("never under the range", lighterOffer(bench, L(at(100, 5), at(100, 5), at(100, 5))).r, 8);
const dips = { n: "Dips (Chest Lean)", sets: 3, reps: [6, 12] };
eq("bodyweight counts in the load", lighterOffer(dips, L(at(50, 7), at(50, 7), at(50, 7), at(50, 7)), { bodyweight: 180 }).r, 7);

// After taking it, the count starts over, and the coach stops looking at the heavier workouts.
const stuck = [flat, flat, flat, flat];
eq("took it: no more misses", run(bench, at(90, 12, 11, 10), ...stuck), 0);
eq("took it: no new offer", to(bench, at(90, 12, 11, 10), ...stuck), null);
eq("one workout since", sinceLighter(bench, L(at(90, 11, 10, 9), ...stuck)), 1);
eq("two workouts since", sinceLighter(bench, L(at(90, 12, 11, 10), at(90, 11, 10, 9), ...stuck)), 2);
eq("not lately", sinceLighter(bench, L(at(100, 10, 9, 9), flat, flat)), 0);
eq("went lighter with nothing missed: not this rule", sinceLighter(bench, L(at(90, 11), at(100, 10), at(100, 9))), 0);

// From real sessions
const sessions = [0, 7, 14].map((d, i) => ({ id: `s${i}`, date: dateBack(d), finishedAt: 1, sets: { [bench.n]: flat, "Cable Fly (Low to High)": at(30, 12) } }));
eq("missLog: newest first", missLog(sessions, bench.n).map((x) => x.date), [dateBack(0), dateBack(7), dateBack(14)]);
eq("missLog: a lift never done", missLog(sessions, "Barbell Squat"), []);
eq("missLog: a 4-hour night", missLog(sessions, bench.n, { [dateBack(0)]: { sleep: { asleep: 240 } } })[0].low, true);
eq("line", missLine({ misses: 2, from: 100 }), "Short of the target at 100 lb two workouts in a row.");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("miss rule: all checks passed");
