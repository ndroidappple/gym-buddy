/* What GymBuddy works out on its own (src/lib/knows.js): food logging habits, the real schedule,
   repeated swaps and program changes the lifter said no to.
   Run: node scripts/test-knows.mjs */
import { learnedNotes, foodHabit, schedule, swaps, muscleOf, withDeclined, withApplied, withForgotten, HIDE_DAYS } from "../src/lib/knows.js";
import { addDays } from "../src/lib/nutrition.js";
import { createServer } from "vite";
import { PROGRAM } from "../src/data/program.js";

// coachChat.js reaches the Supabase client through Vite's env, so load it the way the app does.
process.env.VITE_SUPABASE_URL ||= "https://example.supabase.co"; // nothing here talks to it
process.env.VITE_SUPABASE_ANON_KEY ||= "test";
const vite = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const { headContext, buildContext } = await vite.ssrLoadModule("/src/lib/coachChat.js");
await vite.close();

let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  ${detail}`}`); if (!ok) failed++; };

const TODAY = "2026-12-08"; // a Tuesday
const ex = (...names) => names.map((n) => ({ n, sets: 3, reps: [8, 12] }));
const program = {
  push: { name: "Push A", exercises: ex("Stair Climber (Warm-up)", "Incline Smith Press", "Flat DB Press", "Machine Pec Dec", "Cable Fly (Low to High)", "Overhead Tricep Extension") },
  pull: { name: "Pull", exercises: ex("Lat Pulldown (Wide Grip)", "Seated Cable Row (Close Grip)", "Face Pulls", "Seated DB Curl", "Incline DB Curl") },
  legs: { name: "Legs", exercises: ex("Leg Press (Heavy)", "Romanian Deadlift", "Leg Curl") },
  shoulders: { name: "Push B + Delts", exercises: ex("Chest Press (Machine)", "Lateral Raise (Cable)", "Tricep Pushdown (Rope)") },
};
const sets = (n = 3) => Array.from({ length: n }, () => ({ w: 50, r: 10 }));
const workout = (date, day, lifts) => ({ id: date + day, date, day, sets: Object.fromEntries(lifts.map((n) => [n, sets()])) });

// Six weeks of Mon (Push A) / Wed (Push B) / Fri (Legs) / Sat (Pull), with the rope pushdown in
// place of the overhead extension in the last two Push A workouts.
const sessions = [];
for (let w = 0; w < 6; w++) {
  const mon = addDays("2026-10-26", w * 7); // Mondays from Oct 26
  const lateSwap = w >= 4;
  sessions.push(workout(mon, "push", ["Incline Smith Press", "Flat DB Press", "Machine Pec Dec", "Cable Fly (Low to High)", lateSwap ? "Tricep Pushdown (Rope)" : "Overhead Tricep Extension"]));
  sessions.push(workout(addDays(mon, 2), "shoulders", ["Chest Press (Machine)", "Lateral Raise (Cable)", "Tricep Pushdown (Rope)"]));
  sessions.push(workout(addDays(mon, 4), "legs", ["Leg Press (Heavy)", "Romanian Deadlift", "Leg Curl"]));
  sessions.push(workout(addDays(mon, 5), "pull", ["Lat Pulldown (Wide Grip)", "Seated Cable Row (Close Grip)", "Face Pulls", w === 5 ? "Preacher Curl" : "Seated DB Curl", "Incline DB Curl"]));
}
sessions.push(workout("2026-12-07", "push", ["Incline Smith Press", "Flat DB Press", "Machine Pec Dec", "Tricep Pushdown (Rope)"]));

/* Schedule */
const sch = schedule({ sessions, program, today: TODAY });
check("finds the real training days, with the workout each lands on", sch?.text === "Usually trains Mon (Push A), Wed (Push B + Delts), Fri (Legs) and Sat (Pull) (last 6 weeks).", sch?.text);
check("too little history says nothing", schedule({ sessions: sessions.slice(-5), program, today: TODAY }) === null);

/* Swaps */
const sw = swaps({ sessions, program });
check("finds the repeated swap", sw.length === 1 && /In Push A, does Tricep Pushdown \(Rope\) instead of Overhead Tricep Extension \(3 of the last 3 times\)/.test(sw[0].text), JSON.stringify(sw));
check("a one-off swap isn't a pattern (preacher curl once)", !sw.some((x) => /Preacher/.test(x.text)));
check("triceps and chest flys are different muscles", muscleOf("Tricep Pushdown (Rope)") !== muscleOf("Cable Fly (Low to High)") && muscleOf("Leg Curl") !== muscleOf("Seated DB Curl"));
// Two chest lifts skipped as often as each other: too unclear to pair either with the extra one.
const tie = [1, 2].map((i) => workout(`2026-12-0${i}`, "push", ["Incline Smith Press", "Flat DB Press", "Overhead Tricep Extension", "Cable Crossover"]));
check("an unclear swap says nothing", !swaps({ sessions: tie, program }).length, JSON.stringify(swaps({ sessions: tie, program })));

/* Food */
const targets = { kcal: 2300 };
const entries = [];
const day = (date, kcal) => entries.push({ id: date + kcal, date, kcal });
// 4 weeks back: full days on Mon/Tue, a half-logged day most Fridays, nothing else.
for (let i = 1; i <= 28; i++) {
  const d = addDays(TODAY, -i), wd = new Date(d + "T12:00:00").getDay();
  if (wd === 1 || wd === 2) { day(d, 1400); day(d, 900); }
  if (wd === 5) day(d, 600);
}
day(TODAY, 300); // today is still going: doesn't count as a half day
const fh = foodHabit({ entries, targets, today: TODAY });
check("sees sparse, half-logged days", fh?.text === "Logs food about 3 days a week, often only part of the day (last 4 weeks).", fh?.text);
check("with the evidence", fh.why === "12 of 28 days logged, 4 under 1150 kcal", fh.why);
check("tells the coach how to read them", /not undereating/.test(fh.hint));
const halfOnly = foodHabit({ entries: Array.from({ length: 28 }, (_, i) => ({ date: addDays(TODAY, -i - 1), kcal: i % 3 ? 2250 : 700 })), targets, today: TODAY });
check("logs daily but often partly", /^Often logs only part of the day: 10 of 28 logged days/.test(halfOnly?.text), halfOnly?.text);
const full = Array.from({ length: 28 }, (_, i) => ({ date: addDays(TODAY, -i - 1), kcal: 2250 }));
check("complete logging says nothing", foodHabit({ entries: full, targets, today: TODAY }) === null);
check("food tracking off says nothing", !learnedNotes({ sessions, program, nutrition: null, entries, today: TODAY }).some((n) => n.key === "food"));

/* Program changes they said no to */
let knows = withDeclined({}, ["Push A: replace Overhead Tricep Extension with Skull Crusher"], "2026-12-01");
let all = learnedNotes({ sessions, program, nutrition: { targets }, entries, knows, today: TODAY });
const no = all.find((n) => n.declined);
check("remembers a change they turned down", no?.text === "Said no to: Push A: replace Overhead Tricep Extension with Skull Crusher (Dec 1).", no?.text);
check("and tells the coach not to push it", /Don't suggest it again/.test(no.hint));
check("a no fades after about six months", !learnedNotes({ sessions, program, knows, today: "2027-07-01" }).some((n) => n.declined));
check("applying it later takes the no back", !withApplied(knows, ["Push A: replace Overhead Tricep Extension with Skull Crusher"]).declined.length);
knows = withDeclined(knows, ["Push A: replace Overhead Tricep Extension with Skull Crusher"], "2026-12-05");
check("the same no twice is kept once, with the newer date", knows.declined.length === 1 && knows.declined[0].at === "2026-12-05");

/* Deleting a note */
check("everything shows together", ["schedule", "food"].every((k) => all.some((n) => n.key === k)) && all.some((n) => n.key.startsWith("swap:")), all.map((n) => n.key).join());
const sched = all.find((n) => n.key === "schedule");
let k2 = withForgotten(knows, sched, TODAY);
check("a deleted note stays gone", !learnedNotes({ sessions, program, knows: k2, today: TODAY }).some((n) => n.key === "schedule"));
check(`and comes back after ${HIDE_DAYS} days if it's still true`, learnedNotes({ sessions, program, knows: { hidden: { schedule: addDays(TODAY, -HIDE_DAYS) } }, today: TODAY }).some((n) => n.key === "schedule"));
k2 = withForgotten(k2, no, TODAY);
check("deleting a no forgets it", !k2.declined.length);

/* The coaches read them */
const learned = learnedNotes({ sessions, program, nutrition: { targets }, entries, knows, today: TODAY });
const head = headContext({ sessions: [], program: PROGRAM, weighins: [], notes: ["Left knee hurts on deep lunges"], learned });
check("the head coach reads them after its own notes", head.indexOf("What GymBuddy has worked out") > head.indexOf("Left knee"), head.slice(0, 400));
check("with the hint only the coach sees", /not undereating/.test(head) && /Don't suggest it again/.test(head));
check("and is told not to copy them into its notes", /don't copy them into remember/.test(head));
const crew = buildContext({ coach: "tank", sessions: [], program: PROGRAM, weighins: [], learned });
check("the crew coaches read them too", /Usually trains Mon/.test(crew));

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nknows: all checks passed");
