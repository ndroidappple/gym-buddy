/* Checks the first guess for a lift never logged (src/lib/startWeight.js): where it comes from, that it
   leans light, and when there isn't one. Run: npm run test:coach   (exits 1 on any failure) */
import { startingGuess, guessLine } from "../src/lib/startWeight.js";
import { RATIOS, NOVICE } from "../src/data/liftRatios.js";
import { LIBRARY, PROGRAM, isCardio } from "../src/data/program.js";
import { weightStep, e1rm } from "../src/lib/util.js";

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`✗ ${name}\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`); }
};
const lifts = new Map([...LIBRARY, ...Object.values(PROGRAM).flatMap((d) => d.exercises)].filter((e) => !isCardio(e.n)).map((e) => [e.n, e]));
const TODAY = "2026-12-20";
const back = (d) => new Date(Date.parse(`${TODAY}T12:00:00Z`) - d * 864e5).toISOString().slice(0, 10);
const did = (days, sets) => ({ date: back(days), sets: Object.fromEntries(Object.entries(sets).map(([n, xs]) => [n, xs.map(([w, r]) => ({ w, r }))])) });
const guess = (n, sessions, bodyweight = null) => startingGuess(lifts.get(n) || { n, sets: 3, reps: [8, 12] }, sessions, { bodyweight, date: TODAY });
const from = (g) => g && [g.w, g.r, g.from, g.more];

// From lifts like it
eq("dumbbell press to barbell bench", from(guess("Flat Barbell Bench Press", [did(3, { "Flat DB Press": [[60, 10], [60, 9]] })])), [135, 10, "Flat DB Press", false]);
eq("the same movement beats another one", guess("Incline DB Press", [did(3, { "Flat DB Press": [[60, 10]], "Seated DB Shoulder Press": [[20, 10]] })]).from, "Flat DB Press");
eq("only a cousin: used, lighter", guess("Seated DB Shoulder Press", [did(3, { "Flat DB Press": [[60, 10]] })]).w, 30);
eq("two like it: both count", from(guess("Lat Pulldown (Neutral Grip)", [did(3, { "Lat Pulldown (Wide Grip)": [[120, 12]] }), did(9, { "Lat Pulldown (Underhand)": [[120, 12]] })])), [115, 12, "Lat Pulldown (Wide Grip)", true]);
eq("one off day doesn't drag it down", guess("Incline DB Press", [did(2, { "Flat DB Press": [[40, 8]] }), did(9, { "Flat DB Press": [[60, 10]] })]).w, guess("Incline DB Press", [did(9, { "Flat DB Press": [[60, 10]] })]).w);
eq("pull-ups count bodyweight", guess("Lat Pulldown (Wide Grip)", [did(3, { "Pull-Up": [[0, 8]] })], 180).from, "Pull-Up");
eq("pull-ups with no bodyweight: can't say", guess("Lat Pulldown (Wide Grip)", [did(3, { "Pull-Up": [[0, 8]] })]), null);
eq("6+ weeks since: lighter", guess("Flat Barbell Bench Press", [did(60, { "Flat DB Press": [[60, 10]] })]).w < 135, true);

// When there isn't one
eq("nothing like it, bodyweight unknown", guess("Flat Barbell Bench Press", [did(3, { "Leg Curl": [[90, 12]] })]), null);
eq("too long ago", guess("Flat Barbell Bench Press", [did(200, { "Flat DB Press": [[60, 10]] })]), null);
eq("only lifts after today (fixing up an old workout)", guess("Flat Barbell Bench Press", [did(-3, { "Flat DB Press": [[60, 10]] })]), null);
eq("lifts that disagree", guess("Seated DB Curl", [did(3, { "Incline DB Curl": [[50, 10]], "Concentration Curl": [[20, 10]] })]), null);
eq("a Smith press gives nothing", guess("Flat Barbell Bench Press", [did(3, { "Incline Smith Press": [[30, 10]] })]), null);
eq("nor gets anything", guess("Incline Smith Press", [did(3, { "Flat DB Press": [[60, 10]] })], 180), null);
eq("bodyweight lifts start at bodyweight", guess("Pull-Up", [did(3, { "Lat Pulldown (Wide Grip)": [[120, 12]] })], 180), null);
eq("their own lift", guess("Landmine Thing", [did(3, { "Flat DB Press": [[60, 10]] })], 180), null);
eq("sets of 30 don't count", guess("Incline DB Press", [did(3, { "Flat DB Press": [[20, 30]] })]), null);

// From bodyweight
eq("bodyweight: light", from(guess("Flat Barbell Bench Press", [], 180)), [55, 10, null, false]);
eq("never under an empty bar", guess("Overhead Press (Barbell)", [], 130), null);

// The table: every name is a real lift, every group has a novice share, and a guess is always loadable,
// never over what the lift it came from shows they can do.
eq("table names exist", Object.keys(RATIOS).filter((n) => !lifts.has(n)), []);
eq("every group has a novice share", [...new Set(Object.values(RATIOS).map((r) => r[0]))].filter((g) => !NOVICE[g]), []);
for (const [src, [g, , gear, ratio]] of Object.entries(RATIOS)) for (const w of [10, 35, 90, 225]) for (const n of Object.keys(RATIOS)) {
  if (n === src || RATIOS[n][0] !== g) continue;
  const x = guess(n, [did(3, { [src]: [[w, 10]] })], 180);
  if (!x) continue;
  const can = (e1rm(w + (gear === "body" ? 180 : 0), 10) / ratio) * RATIOS[n][3] / (1 + x.r / 30), step = weightStep(n);
  if (x.w % 5 || (x.w > Math.max(can, step) && !(x.w === 45 && can >= 45 * 0.9))) { failed++; console.error(`✗ ${src} ${w} × 10 -> ${n}: ${x.w}, can do ${can.toFixed(1)}`); }
}

eq("line: one lift", guessLine({ w: 95, from: "Flat DB Press", more: false }), "95 lb is a guess from your Flat DB Press.");
eq("line: several", guessLine({ w: 95, from: "Flat DB Press", more: true }), "95 lb is a guess from lifts like your Flat DB Press.");
eq("line: bodyweight", guessLine({ w: 55, from: null }), "55 lb is a light guess from your bodyweight.");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("starting weights: all checks passed");
