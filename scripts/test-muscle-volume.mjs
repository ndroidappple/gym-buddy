import assert from "node:assert/strict";
import { PROGRAM } from "../src/data/program.js";
import { weeklyMuscleVolume, muscleWeekWindow, plannedByMuscle, GROWTH_ZONE } from "../src/lib/muscleVolume.js";

const test = (name, fn) => { fn(); console.log("ok  ", name); };

const mkSets = (n, w = 100, r = 10) => Array.from({ length: n }, () => ({ w, r }));

test("Sunday-first week window handles mid-week date and weeksBack", () => {
  // 2026-12-22 is Tuesday -> Sun Dec 20 to Sat Dec 26
  const w0 = muscleWeekWindow("2026-12-22", 0);
  assert.equal(w0.start, "2026-12-20");
  assert.equal(w0.end, "2026-12-26");
  const w1 = muscleWeekWindow("2026-12-22", 1);
  assert.equal(w1.start, "2026-12-13");
  assert.equal(w1.end, "2026-12-19");
});

test("counts working lifting sets by muscle and excludes cardio and warm-ups", () => {
  const sessions = [
    {
      id: "s1",
      day: "push",
      date: "2026-12-21",
      sets: {
        "Stair Climber (Warm-up)": [{ min: 5 }],
        "Incline Smith Press": mkSets(4, 155, 8),
        "Flat DB Press": mkSets(3, 70, 10),
        "Tricep Pushdown (Rope)": mkSets(3, 55, 12),
        "Treadmill": [{ min: 15, mi: 1.2 }],
      },
    },
  ];
  const res = weeklyMuscleVolume({ sessions, program: PROGRAM, refDate: "2026-12-22" });
  assert.equal(res.label, "This week");
  assert.equal(res.totalSets, 10);
  assert.equal(res.sessionCount, 1);

  const chest = res.rows.find((r) => r.id === "chest");
  assert.equal(chest.sets, 7);
  assert.equal(chest.planned, 13); // 4 + 3 + 3 + 3 in default Push
  assert.deepEqual(chest.lifts.map((l) => [l.name, l.sets]), [
    ["Incline Smith Press", 4],
    ["Flat DB Press", 3],
  ]);

  const triceps = res.rows.find((r) => r.id === "triceps");
  assert.equal(triceps.sets, 3);
  assert.equal(triceps.planned, 9); // 3 + 3 on Push + 3 Skull Crushers on Shoulders

  // Cardio never shows as a muscle row
  assert.equal(res.rows.find((r) => r.id === "cardio"), undefined);
});

test("4-week average ignores empty off-weeks and averages only active prior weeks", () => {
  const sessions = [
    // 3 weeks ago: 12 chest sets
    { id: "p3", day: "push", date: "2026-12-01", sets: { "Flat Barbell Bench Press": mkSets(12) } },
    // 2 weeks ago: skipped (vacation)
    // 1 week ago: 8 chest sets
    { id: "p1", day: "push", date: "2026-12-15", sets: { "Flat Barbell Bench Press": mkSets(8) } },
    // This week: 4 chest sets so far
    { id: "c0", day: "push", date: "2026-12-21", sets: { "Flat Barbell Bench Press": mkSets(4) } },
  ];
  const res = weeklyMuscleVolume({ sessions, program: null, refDate: "2026-12-22" });
  const chest = res.rows.find((r) => r.id === "chest");
  assert.equal(chest.sets, 4);
  assert.equal(chest.avg4, 10); // (12 + 8) / 2 active prior weeks
  assert.equal(res.hasEarlier, true);

  // Stepping back 1 week shows Last week
  const prev = weeklyMuscleVolume({ sessions, program: null, refDate: "2026-12-22", weeksBack: 1 });
  assert.equal(prev.label, "Last week");
  assert.equal(prev.rows.find((r) => r.id === "chest").sets, 8);
  assert.equal(prev.rows.find((r) => r.id === "chest").avg4, 12);
  assert.equal(prev.hasEarlier, true);
});

test("combines multiple sessions in the same week for the same lift", () => {
  const sessions = [
    { id: "a", day: "push", date: "2026-12-20", sets: { "Lateral Raise (Cable)": mkSets(4, 20, 14) } },
    { id: "b", day: "shoulders", date: "2026-12-23", sets: { "Lateral Raise (Cable)": mkSets(4, 20, 15) } },
  ];
  const res = weeklyMuscleVolume({ sessions, program: null, refDate: "2026-12-24" });
  const delts = res.rows.find((r) => r.id === "shoulders");
  assert.equal(delts.sets, 8);
  assert.equal(delts.lifts.length, 1);
  assert.equal(delts.lifts[0].sets, 8);
  assert.equal(delts.lifts[0].sessions, 2);
});

test("plannedByMuscle ignores disabled days and tracks active program lifts", () => {
  const prog = {
    ...PROGRAM,
    legs: { ...PROGRAM.legs, off: true },
  };
  const planned = plannedByMuscle(prog);
  assert.equal(planned.quads, undefined);
  assert.equal(planned.hamstrings, undefined);
  assert.ok(planned.chest.sets > 0);
});

test("scaleMax stays at least GROWTH_ZONE upper bound and grows when volume exceeds it", () => {
  const small = weeklyMuscleVolume({ sessions: [], program: PROGRAM, refDate: "2026-12-22" });
  assert.equal(small.scaleMax, GROWTH_ZONE[1]);

  const big = weeklyMuscleVolume({
    sessions: [{ id: "x", day: "push", date: "2026-12-21", sets: { "Flat Barbell Bench Press": mkSets(24) } }],
    program: PROGRAM,
    refDate: "2026-12-22",
  });
  assert.equal(big.scaleMax, 24);
});

console.log("\nmuscle volume: all checks passed");
