/* Workout names and adding a workout (src/data/program.js): the name rule (a letter or digit), the name
   shown for one saved before the rule, which slot a new workout takes, and the rotation skipping a
   workout with no lifts. Run: node scripts/test-workout-names.mjs */
import { PROGRAM, CUSTOM, activeDays, listedDays, isDeleted, cleanDayName, dayNameProblem, dayName, freeSlot, newDay, MAX_DAYS } from "../src/data/program.js";
import { applyChanges, describeProgram } from "../src/lib/programChange.js";
import { parseProgram } from "../src/lib/importProgram.js";
import { nextDayAfter, iso } from "../src/lib/util.js";
import { createServer } from "vite";

// The coach's context imports the Supabase client, so it loads through Vite (as test-coach-history does).
process.env.VITE_SUPABASE_URL ||= "https://example.supabase.co"; // nothing here talks to it
process.env.VITE_SUPABASE_ANON_KEY ||= "test";
const vite = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const { headContext } = await vite.ssrLoadModule("/src/lib/coachChat.js");
await vite.close();

let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  ${detail}`}`); if (!ok) failed++; };

// The rule: trimmed, up to 20 characters, at least one letter or digit in any script.
for (const junk of [".", "  .  ", "—", "...", "-", "!!", "🏋️", "", "   ", null, undefined]) check(`refuses ${JSON.stringify(junk)}`, cleanDayName(junk) === "");
for (const [typed, want] of [["Push", "Push"], ["  Upper  ", "Upper"], ["Day 1", "Day 1"], ["5", "5"], ["Día de piernas", "Día de piernas"], ["脚", "脚"], ["Ноги", "Ноги"], ["Legs 🦵", "Legs 🦵"], ["Upper   body", "Upper body"]]) {
  check(`keeps ${JSON.stringify(typed)}`, cleanDayName(typed) === want, JSON.stringify(cleanDayName(typed)));
}
check("cuts to 20 characters", cleanDayName("Upper Body Hypertrophy Day") === "Upper Body Hypertrop", cleanDayName("Upper Body Hypertrophy Day"));
check("never ends on a space after the cut", cleanDayName("Upper Body Strength X") === "Upper Body Strength", JSON.stringify(cleanDayName("Upper Body Strength X")));
check("says why for junk", /letter or number/.test(dayNameProblem(".")));
check("says why for blank", !!dayNameProblem("  "));
check("no problem with a real name", dayNameProblem("Arms") === null);

// Ed's program: legs and shoulders emptied, named "." and now deleted; one legs session logged as ".".
const ed = {
  ...PROGRAM,
  legs: { ...PROGRAM.legs, name: ".", off: true, exercises: [] },
  shoulders: { ...PROGRAM.shoulders, name: ".", off: true, exercises: [] },
};
const edSessions = [
  { id: "a", date: "2026-10-30", day: "push", sets: {} },
  { id: "b", date: "2026-10-31", day: "pull", sets: {} },
  { id: "c", date: "2026-11-02", day: "legs", sets: { "Leg Press (Heavy)": [{ w: 200, r: 10 }] } },
];
check("a junk-named built-in shows its own name", dayName(ed, "legs") === "Legs" && dayName(ed, "shoulders") === "Shoulders");
check("a real name shows as is", dayName(ed, "push") === "Push");
check("a renamed day keeps its name", dayName({ ...PROGRAM, push: { ...PROGRAM.push, name: "Chest Day" } }, "push") === "Chest Day");
check("an extra slot falls back to its number", dayName({ ...PROGRAM, day6: { name: "—", detail: "", exercises: [] } }, "day6") === "Workout 6");
check("an extra slot the program doesn't have", dayName(PROGRAM, "day5") === "Workout 5");
check("the custom workout", dayName(PROGRAM, CUSTOM) === "Custom" && dayName({ push: PROGRAM.push }, CUSTOM) === "Custom");
check("no program at all is safe", dayName(null, "legs") === "Legs" && dayName(undefined, "nope") === "Workout");

// The coach reads the fallback, never ".". (Within the last 30 days, which the coach reads session by session.)
const daysAgo = (n) => iso(new Date(Date.now() - n * 86400000));
const recent = edSessions.map((s, i) => ({ ...s, date: daysAgo(6 - i) }));
const ctx = headContext({ sessions: recent, program: ed, weighins: [], profile: {}, n: null, entries: [], foodDays: {}, notes: [] });
const legsLine = ctx.split("\n").find((l) => l.includes(recent[2].date)) || "";
check("the coach's history says Legs, not \".\"", /Legs: /.test(legsLine) && !/ \.: /.test(legsLine), legsLine);
check("and the last workout too", /Last workout: Legs/.test(ctx), (ctx.match(/Last workout.*/) || [""])[0]);
const named = { ...PROGRAM, legs: { ...PROGRAM.legs, name: "." } };
check("the coach's program says legs (Legs)", /^legs \(Legs\):/m.test(describeProgram(named)), describeProgram(named));

// A coach's rename: same rule, with an error the coach can pass on.
let r = applyChanges(PROGRAM, [{ action: "rename", day: "push", new_name: "." }]);
check("a coach can't rename to \".\"", r.errors.length === 1 && /letter or number/.test(r.errors[0]) && r.program.push.name === "Push", JSON.stringify(r.errors));
r = applyChanges(PROGRAM, [{ action: "rename", day: "push", new_name: "  Chest   Day " }]);
check("a coach's rename is tidied", !r.errors.length && r.program.push.name === "Chest Day", JSON.stringify(r));
r = applyChanges(named, [{ action: "rename", day: "Legs", new_name: "Lower" }]);
check("a coach can find a junk-named day by its shown name", !r.errors.length && r.program.legs.name === "Lower" && r.lines[0] === "Rename Legs to Lower", JSON.stringify(r));
r = applyChanges(PROGRAM, [{ action: "rename", day: "push", new_name: "pull" }]);
check("still no two workouts with one name", r.errors.length === 1 && /already called Pull/.test(r.errors[0]), JSON.stringify(r.errors));

// A pasted program: a heading with no letter or digit is numbered instead.
const pasted = parseProgram("---\nLeg Press 3x10\n\nUpper:\nBench Press 3x8");
check("a junk heading becomes Workout 1", pasted.workouts[0]?.name === "Workout 1", JSON.stringify(pasted.workouts.map((w) => w.name)));
check("a real heading is kept", pasted.workouts[1]?.name === "Upper", JSON.stringify(pasted.workouts.map((w) => w.name)));

// Where a new workout goes: never a slot with sessions (they'd show under its name).
check("Ed: not legs (a session is logged there), shoulders", freeSlot(ed, edSessions) === "shoulders", freeSlot(ed, edSessions));
check("a deleted built-in with no sessions comes first", freeSlot(ed, []) === "legs");
check("a workout in progress holds its slot", freeSlot(ed, [], { legs: { grid: {} } }) === "shoulders");
check("nothing deleted: the next extra slot", freeSlot(PROGRAM, []) === "day5");
const withDay5 = { ...PROGRAM, day5: { name: "Arms", detail: "", exercises: [{ n: "Barbell Curl", sets: 3, reps: [8, 12], rest: 60 }] } };
check("then the one after", freeSlot(withDay5, []) === "day6");
const deleted5 = { ...withDay5, day5: { ...withDay5.day5, off: true, exercises: [] } };
check("a deleted extra slot with no sessions is reused", freeSlot(deleted5, []) === "day5");
check("but not one with sessions", freeSlot(deleted5, [{ day: "day5", date: "2026-01-01", sets: {} }]) === "day6");
const lift = [{ n: "Barbell Curl", sets: 3, reps: [8, 12], rest: 60 }];
const full = { ...PROGRAM, day5: { name: "A", detail: "", exercises: lift }, day6: { name: "B", detail: "", exercises: lift }, day7: { name: "C", detail: "", exercises: lift } };
check("seven workouts: no room", freeSlot(full, []) === null && listedDays(full).length === MAX_DAYS);
const held = { ...full, day7: { ...full.day7, off: true, exercises: [] } };
check("a deleted slot with sessions doesn't count as room", freeSlot(held, [{ day: "day7", date: "2026-01-01", sets: {} }]) === null);

// The new workout: in the rotation, no lifts, listed, not deleted.
const added = { ...ed, shoulders: newDay(" Arms ") };
check("a new workout is named, in the rotation and listed", added.shoulders.name === "Arms" && activeDays(added).includes("shoulders") && listedDays(added).includes("shoulders") && !isDeleted(added.shoulders));
check("Ed's legs history still reads Legs", dayName(added, "legs") === "Legs");

// The rotation skips a workout with no lifts, so Today never leads with an empty card.
check("an empty workout is never up next", nextDayAfter(edSessions, added) === "push", nextDayAfter(edSessions, added));
check("never done and empty: still skipped", nextDayAfter([], { ...PROGRAM, day5: newDay("Arms") }) === "push");
const armed = { ...added, shoulders: { ...added.shoulders, exercises: lift } };
check("once it has a lift it comes up (never done goes first)", nextDayAfter(edSessions, armed) === "shoulders", nextDayAfter(edSessions, armed));
const allEmpty = { ...PROGRAM, push: { ...PROGRAM.push, exercises: [] }, pull: { ...PROGRAM.pull, off: true }, legs: { ...PROGRAM.legs, off: true }, shoulders: { ...PROGRAM.shoulders, off: true } };
check("only empty workouts left: still names one", nextDayAfter([], allEmpty) === "push");

// A coach adding a lift to a new workout updates its detail line.
r = applyChanges(added, [{ action: "add", day: "Arms", exercise: "Barbell Curl" }]);
check("a coach can add to a new workout", !r.errors.length && r.program.shoulders.exercises.length === 1, JSON.stringify(r.errors));
check("its detail follows its lifts", r.program.shoulders.detail !== "No lifts yet" && r.program.shoulders.detail.length > 0, r.program.shoulders.detail);
r = applyChanges(PROGRAM, [{ action: "add", day: "push", exercise: "Barbell Curl" }]);
check("a built-in day's detail stays as it was", r.program.push.detail === PROGRAM.push.detail);

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
