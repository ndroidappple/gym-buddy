/* The coach taking workouts out of the rotation and putting them back (src/lib/programChange.js).
   Run: node scripts/test-rotation.mjs */
import { PROGRAM, activeDays } from "../src/data/program.js";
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

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
