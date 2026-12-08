/* The coach taking workouts out of the rotation, putting them back and deleting them (src/lib/programChange.js).
   Run: node scripts/test-rotation.mjs */
import { PROGRAM, activeDays, allDays, listedDays, isDeleted, readyDays } from "../src/data/program.js";
import { planFor } from "../src/lib/setup.js";
import { applyChanges, describeProgram } from "../src/lib/programChange.js";

let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  ${detail}`}`); if (!ok) failed++; };

// Ed's case: two real workouts, two placeholder ones he filled with "."
const ed = { ...PROGRAM, legs: { ...PROGRAM.legs, name: "." }, shoulders: { ...PROGRAM.shoulders, name: "." } };

let r = applyChanges(ed, [{ action: "remove_workout", day: "legs" }, { action: "remove_workout", day: "shoulders" }]);
check("drops both placeholder workouts", !r.errors.length && r.program.legs.off && r.program.shoulders.off, JSON.stringify(r.errors));
check("leaves the real two in the rotation", activeDays(r.program).join() === "push,pull", activeDays(r.program).join());
check("says what it did", r.lines.length === 2 && r.lines.every((l) => /out of your rotation/.test(l)), JSON.stringify(r.lines));
check("keeps their lifts", r.program.legs.exercises.length === ed.legs.exercises.length);

const off = r.program;
r = applyChanges(off, [{ action: "remove_workout", day: "legs" }]);
check("won't take out one that's already out", r.errors.length === 1 && /already out/.test(r.errors[0]), JSON.stringify(r.errors));

r = applyChanges(off, [{ action: "remove_workout", day: "push" }, { action: "remove_workout", day: "pull" }]);
check("keeps at least one workout", r.errors.some((e) => /only workout/.test(e)) && activeDays(r.program).length === 1, JSON.stringify(r.errors));

r = applyChanges(off, [{ action: "restore_workout", day: "legs" }]);
check("puts one back", !r.errors.length && !r.program.legs.off && /back in your rotation/.test(r.lines[0]), JSON.stringify(r));
r = applyChanges(ed, [{ action: "restore_workout", day: "legs" }]);
check("won't restore one that's in", r.errors.length === 1, JSON.stringify(r.errors));

const d = describeProgram(off);
check("the coach sees which are out", /Not in the rotation/.test(d) && /legs \(/.test(d) && /shoulders \(/.test(d), d.slice(-200));
check("and doesn't list them as workouts", !d.split("\n").some((l) => /^legs \(/.test(l)), d);

// Deleting: gone for good. Ed's two "." workouts, already out of the rotation and emptied.
r = applyChanges(off, [{ action: "delete_workout", day: "legs" }, { action: "delete_workout", day: "shoulders" }]);
check("deletes both", !r.errors.length && r.lines.length === 2 && r.lines.every((l) => /^Delete /.test(l)), JSON.stringify(r));
check("deleted: out of the rotation, no lifts", isDeleted(r.program.legs) && isDeleted(r.program.shoulders));
check("deleted: not in the program's list", listedDays(r.program).join() === "push,pull", listedDays(r.program).join());
check("deleted: the slot stays for past sessions", r.program.legs.name === "." && allDays(r.program).includes("legs"));
const gone = describeProgram(r.program);
check("the coach no longer sees them", !/Not in the rotation/.test(gone) && !/legs \(/.test(gone), gone);
r = applyChanges(r.program, [{ action: "rename", day: "legs", new_name: "Legs" }]);
check("a deleted one can't be changed", r.errors.length === 1 && /no "legs" day/.test(r.errors[0]), JSON.stringify(r.errors));

// Ed's data as saved: out of the rotation with no lifts already. That's deleted, with nothing to do.
const edNow = { ...ed, legs: { ...ed.legs, off: true, exercises: [] }, shoulders: { ...ed.shoulders, off: true, exercises: [] } };
check("Ed's emptied ones are already gone from the list", listedDays(edNow).join() === "push,pull");

// One in the rotation can be deleted straight away, but never the last one.
r = applyChanges(ed, [{ action: "delete_workout", day: "legs" }]);
check("deletes one in the rotation", !r.errors.length && isDeleted(r.program.legs) && activeDays(r.program).join() === "push,pull,shoulders");
r = applyChanges({ ...off, pull: { ...off.pull, off: true } }, [{ action: "delete_workout", day: "push" }]);
check("never the last workout", r.errors.length === 1 && /only workout/.test(r.errors[0]) && !isDeleted(r.program.push), JSON.stringify(r.errors));

// A 4-day split after Shoulders was deleted brings back the built-in Shoulders day, not an empty one.
const fourDay = planFor({ ...PROGRAM, shoulders: { ...PROGRAM.shoulders, off: true, exercises: [] } }, { days: 4 }).program;
check("4 days after deleting Shoulders: Shoulders has its lifts", !fourDay.shoulders.off && fourDay.shoulders.exercises.length > 0, JSON.stringify(fourDay.shoulders));

// A workout just added (in the rotation, no lifts yet) is listed and active, but doesn't count toward the week until it has a lift.
const added = { ...PROGRAM, day5: { name: "Arms", detail: "", exercises: [], own: true } };
check("a new empty workout is in the rotation", activeDays(added).includes("day5"));
check("but isn't a training day yet", !readyDays(added).includes("day5") && readyDays(added).length === activeDays(PROGRAM).length, readyDays(added).join());
check("its first lift makes it one", readyDays({ ...added, day5: { ...added.day5, exercises: [{ n: "Curl", s: 3, r: "10" }] } }).includes("day5"));
check("with none ready, every active day counts", readyDays({ push: { name: "Push", exercises: [] } }).join() === "push");

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
