import { CUES, refreshCues } from "./cues.js";

/* Program definition — imported from Week2_Running_Log.xlsx. Cues live in cues.js. */
const BASE_PROGRAM = {
  push: { name: "Push", detail: "Chest + Triceps", exercises: [
    { n: "Incline Smith Press", sets: 4, reps: [6,10], rest: 150 },
    { n: "Flat DB Press", sets: 3, reps: [8,12], rest: 90 },
    { n: "Machine Pec Dec", sets: 3, reps: [10,15], rest: 90 },
    { n: "Cable Fly (Low to High)", sets: 3, reps: [12,15], rest: 60 },
    { n: "Tricep Pushdown (Rope)", sets: 3, reps: [10,15], rest: 60 },
    { n: "Overhead Tricep Extension", sets: 3, reps: [10,15], rest: 60 },
  ]},
  pull: { name: "Pull", detail: "Back + Biceps", exercises: [
    { n: "Lat Pulldown (Wide Grip)", sets: 4, reps: [8,12], rest: 120 },
    { n: "Seated Cable Row (Close Grip)", sets: 3, reps: [8,12], rest: 90 },
    { n: "Seated Row (Machine)", sets: 3, reps: [10,12], rest: 90 },
    { n: "Straight-Arm Pulldown", sets: 3, reps: [12,15], rest: 60 },
    { n: "Face Pulls", sets: 3, reps: [10,16], rest: 60 },
    { n: "Seated DB Curl", sets: 3, reps: [10,12], rest: 60 },
    { n: "Hammer Curl", sets: 3, reps: [10,12], rest: 60 },
  ]},
  legs: { name: "Legs", detail: "Quads + Hams + Glutes", exercises: [
    { n: "Leg Press (Heavy)", sets: 4, reps: [8,12], rest: 120 },
    { n: "Romanian Deadlift", sets: 3, reps: [10,12], rest: 120 },
    { n: "Bulgarian Split Squat", sets: 3, reps: [8,10], rest: 90 },
    { n: "Leg Extension", sets: 3, reps: [12,15], rest: 60 },
    { n: "Leg Curl", sets: 3, reps: [12,15], rest: 60 },
    { n: "Leg Adduction", sets: 2, reps: [10,16], rest: 60 },
  ]},
  shoulders: { name: "Shoulders", detail: "Delts + Arms", exercises: [
    { n: "Seated DB Shoulder Press", sets: 4, reps: [8,12], rest: 90 },
    { n: "Lateral Raise (Cable)", sets: 4, reps: [10,16], rest: 60 },
    { n: "Rear Delt Fly", sets: 3, reps: [10,16], rest: 60 },
    { n: "Upright Row (Cable)", sets: 3, reps: [12,15], rest: 60 },
    { n: "Incline DB Curl", sets: 3, reps: [10,12], rest: 60 },
    { n: "Skull Crushers", sets: 3, reps: [10,12], rest: 60 },
  ]},
};
/* A custom workout: starts empty, lifts are added for that session only. It lives in the program so
   names and colours resolve like any day, but it's never edited as a day, and it doesn't use up a
   day in the rotation (see nextDayAfter). */
export const CUSTOM = "custom";
const CUSTOM_DAY = { name: "Custom", detail: "Your pick of lifts", exercises: [], virtual: true };

/* The most rest a lift ever gets, in seconds. The timer, the program editor, setup styles and coach
   changes all stop here, and a saved program over it is brought down when it loads. */
export const MAX_REST = { "Incline Smith Press": 150, "Incline Barbell Press": 150 };
export const capRest = (n, sec) => (MAX_REST[n] != null && sec > MAX_REST[n] ? MAX_REST[n] : sec);
/** `program` with every lift's rest within its MAX_REST (the same object when nothing was over). */
function capRests(program) {
  const over = (ex) => capRest(ex.n, ex.rest) !== ex.rest;
  if (!Object.values(program).some((p) => p.exercises?.some(over))) return program;
  return Object.fromEntries(Object.entries(program).map(([day, p]) => [day,
    p.exercises?.some(over) ? { ...p, exercises: p.exercises.map((ex) => (over(ex) ? { ...ex, rest: capRest(ex.n, ex.rest) } : ex)) } : p]));
}

/* The most reps the top of a lift's range asks for before the weight goes up. Past 16 it's hard to judge
   how close to failure a set is, and more weight for fewer reps builds the same muscle (see
   lib/repRange.js). A range over it comes down to a 6-rep spread under it (15–20 → 10–16), so a weight
   jump still lands in range. The program editor, coach changes and pasted programs all stop here, and a
   saved program over it is brought down when it loads. Cardio (minutes) and timed holds (seconds) aren't
   reps, so they're left alone. */
export const MAX_TOP = 16;
const TIMED = /plank|hold\b|carry|hang\b|wall sit/i;
/** Seconds, not reps: planks, holds, carries, hangs. */
export const isTimed = (name) => TIMED.test(String(name || ""));
/** A rep range brought within MAX_TOP: [lo, hi] as is when it already is. */
export const capReps = ([lo, hi]) => (hi > MAX_TOP ? [Math.min(lo, MAX_TOP - 6), MAX_TOP] : [lo, hi]);
// The top is checked first: the built-in program is read before isCardio's list exists, and never goes over.
const repsOver = (ex) => ex.reps?.[1] > MAX_TOP && !ex.warmup && ex.kind !== "cardio" && !isTimed(ex.n) && !isCardio(ex.n);
/** A lift with its range (and its setup style's original range, `base`) within MAX_TOP. */
export const capRange = (ex) => (!repsOver(ex) ? ex
  : { ...ex, reps: capReps(ex.reps), ...(ex.base?.reps ? { base: { ...ex.base, reps: capReps(ex.base.reps) } } : {}) });
function capAllReps(program) {
  if (!Object.values(program).some((p) => p.exercises?.some(repsOver))) return program;
  return Object.fromEntries(Object.entries(program).map(([day, p]) => [day,
    p.exercises?.some(repsOver) ? { ...p, exercises: p.exercises.map(capRange) } : p]));
}

/* Lifts renamed since they were first logged. Saved data still holding an old name (sessions, drafts,
   the program, pinned charts) reads as the new one: see renameLifts. "Incline Barbell / Smith Press" was
   one entry for two lifts; everything logged under it was done on the Smith machine. */
export const RENAMED = { "Incline Barbell / Smith Press": "Incline Smith Press" };
const RENAME_RE = new RegExp(Object.keys(RENAMED).map((k) => JSON.stringify(k).replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|"), "g");
/** Account data with every old lift name swapped for its new one (the same object when there's none).
    Only whole names match: a key or a value that is exactly the old name, never a mention inside a note. */
export function renameLifts(data) {
  if (!data) return data;
  const raw = JSON.stringify(data);
  if (!RENAME_RE.test(raw)) return data;
  RENAME_RE.lastIndex = 0;
  return JSON.parse(raw.replace(RENAME_RE, (m) => JSON.stringify(RENAMED[JSON.parse(m)])));
}

/* Equipment variants of one lift: they share a slot in the program but keep separate history, since
   30 lb on a Smith machine isn't 30 lb on a barbell. The workout card's toggle picks today's; the
   program holds whichever the lift was set up with, and a new workout starts on the one used last. */
export const VARIANTS = [
  [{ label: "Barbell", n: "Incline Barbell Press" }, { label: "Smith", n: "Incline Smith Press" }],
];
/** The variant group a lift belongs to ([{ label, n }]), or null. */
export const variantsOf = (n) => VARIANTS.find((g) => g.some((v) => v.n === n)) || null;

/** Normalises a saved program: current cues, rests and rep ranges within their max, and the custom day present. */
export const normalizeProgram = (p) => { const q = capAllReps(capRests(refreshCues(p))); return q[CUSTOM] ? q : { ...q, [CUSTOM]: CUSTOM_DAY }; };

export const PROGRAM = normalizeProgram(BASE_PROGRAM);
/** The four built-in day slots. A day can be switched off (`off: true`), e.g. a 3-day split. */
export const DAYS = ["push", "pull", "legs", "shoulders"];
/** Extra slots, only present in a program that uses them (a pasted-in program with 5+ workouts).
    Each has its own colour in styles.css. */
export const EXTRA_DAYS = ["day5", "day6", "day7"];
export const MAX_DAYS = DAYS.length + EXTRA_DAYS.length;
/** Every day slot this program has, in rotation order (never the custom workout). */
export const allDays = (program) => [...DAYS, ...EXTRA_DAYS.filter((d) => program?.[d])];
/** The days in the rotation right now, in order. */
export const activeDays = (program) => allDays(program).filter((d) => program?.[d] && !program[d].off);
/** The days in the rotation that have at least one lift: what counts toward the week and gets a day
    number. A workout just added in Settings is in the rotation but empty until it gets its first lift,
    and until then it's a plan, not a training day. With none ready (never in practice), every active day. */
export const readyDays = (program) => {
  const active = activeDays(program);
  const ready = active.filter((d) => program[d].exercises?.length);
  return ready.length ? ready : active;
};
/** A workout deleted from the program: out of the rotation with no lifts (setup and import keep the
    lifts on a slot they set aside, so only Delete leaves one empty). The slot itself stays, so past
    sessions logged on it keep their name. */
export const isDeleted = (day) => !!day?.off && !day.exercises?.length;
/** The program's workouts, in the rotation or set aside, without deleted ones. */
export const listedDays = (program) => allDays(program).filter((d) => program?.[d] && !isDeleted(program[d]));

/* Workout names. A name needs at least one letter or digit, in any script: "." or "—" reads as a blank
   on Today and in history, and a lifter once used "." to hide workouts he couldn't delete. Every place a
   name is set (the editor, the rename sheet, a coach's rename, a pasted program, a new workout) goes
   through cleanDayName, and every place one is shown goes through dayName, so names saved before the
   rule still read as something. */
export const DAY_NAME_MAX = 20; // so it fits the Today card
const HAS_WORD = /[\p{L}\p{N}]/u;
/** `name` as it would be saved: trimmed and cut to DAY_NAME_MAX, or "" when it has no letter or digit. */
export function cleanDayName(name) {
  const n = Array.from(String(name ?? "").replace(/\s+/g, " ").trim()).slice(0, DAY_NAME_MAX).join("").trim();
  return HAS_WORD.test(n) ? n : "";
}
/** Why a typed workout name can't be saved, for the line under the field, or null when it can. */
export const dayNameProblem = (name) => (!String(name ?? "").trim() ? "Give it a name."
  : cleanDayName(name) ? null : "A name needs at least one letter or number.");
/** The name a slot falls back to when its saved one has no letter or digit: the built-in day's
    ("Legs"), "Workout 5" for an extra slot, "Custom" for the custom workout. */
export const defaultDayName = (key) => PROGRAM[key]?.name
  || (EXTRA_DAYS.includes(key) ? `Workout ${DAYS.length + EXTRA_DAYS.indexOf(key) + 1}` : "Workout");
/** A workout's name to show (on screen, in history, to a coach): its saved name, or its fallback when
    that has no letter or digit. Safe for a slot the program doesn't have. */
export function dayName(program, key) {
  const n = program?.[key]?.name;
  return typeof n === "string" && HAS_WORD.test(n) ? n.trim() : defaultDayName(key);
}

/* Adding a workout. A slot whose past sessions show its name can't take a new one (that history would
   read as the new workout), so a new workout goes in a deleted slot with no sessions, a built-in one
   first, then in the next extra slot the program doesn't have yet. */
/** The slot a new workout would go in, or null when every slot is in use or holds past sessions. A
    workout in progress (`drafts`) holds its slot too, or it would open as the new workout's. */
export function freeSlot(program, sessions = [], drafts = {}) {
  const logged = new Set([...sessions.map((s) => s.day), ...Object.keys(drafts || {})]);
  return [...DAYS, ...EXTRA_DAYS].find((d) => !logged.has(d) && (program?.[d] ? isDeleted(program[d]) : EXTRA_DAYS.includes(d))) || null;
}
/** A new workout: in the rotation, no lifts yet. `own` marks one added in the app, so its detail line
    follows its lifts (detailFor in lib/importProgram.js) and there are no original lifts to restore. */
export const newDay = (name) => ({ name: cleanDayName(name), detail: "No lifts yet", exercises: [], own: true });

/* A cardio warm-up: any cardio done at the start of a day, e.g. "Stair Climber (Warm-up)". It's its own
   entry so a day can open with 5 easy minutes and still finish on the same machine: sessions key sets
   by name, and the warm-up's history stays separate from the finisher's. */
export const WARMUP_SUFFIX = " (Warm-up)";
export const WARMUP_MIN = 5;
export const WARMUP_CUE = "Easy pace, you could hold a conversation. Just getting warm, not a workout.";
export const isWarmup = (name) => typeof name === "string" && name.endsWith(WARMUP_SUFFIX);
/** "Stair Climber (Warm-up)" → "Stair Climber". */
export const baseOf = (name) => (isWarmup(name) ? name.slice(0, -WARMUP_SUFFIX.length) : name);
/** The program entry for a warm-up on this cardio machine. */
export const warmupOf = (cardioName) => ({
  n: baseOf(cardioName) + WARMUP_SUFFIX, kind: "cardio", warmup: true,
  sets: 1, reps: [WARMUP_MIN, WARMUP_MIN], rest: 0, cue: WARMUP_CUE,
});

/** Cardio entries log minutes (+ optional miles) instead of weight × reps. Warm-ups are cardio too. */
export const isCardio = (name) => CARDIO.has(baseOf(name));
/** Cardio that isn't a warm-up: a finisher or a cardio day. */
export const isFinisherCardio = (name) => isCardio(name) && !isWarmup(name);
/** The library's cardio machines, for picking a warm-up. */
export const cardioLibrary = () => LIBRARY.filter((e) => e.kind === "cardio");

/* Searchable library for adding lifts. Defaults are starting points — edit on add. */
const BASE_LIBRARY = [
  // Chest
  { n: "Flat Barbell Bench Press", g: "Chest", sets: 4, reps: [6,10], rest: 120 },
  { n: "Incline Smith Press", g: "Chest", sets: 4, reps: [6,10], rest: 150 },
  { n: "Incline Barbell Press", g: "Chest", sets: 4, reps: [6,10], rest: 150 },
  { n: "Incline DB Press", g: "Chest", sets: 3, reps: [8,12], rest: 90 },
  { n: "Decline Press", g: "Chest", sets: 3, reps: [8,12], rest: 90 },
  { n: "Cable Fly (High to Low)", g: "Chest", sets: 3, reps: [12,15], rest: 60 },
  { n: "Cable Crossover", g: "Chest", sets: 3, reps: [12,15], rest: 60 },
  { n: "Chest Press (Machine)", g: "Chest", sets: 3, reps: [8,12], rest: 90 },
  { n: "Dips (Chest Lean)", g: "Chest", sets: 3, reps: [8,12], rest: 90 },
  { n: "Push-Up", g: "Chest", sets: 3, reps: [10,16], rest: 60 },
  // Back
  { n: "Pull-Up", g: "Back", sets: 4, reps: [6,10], rest: 120 },
  { n: "Chin-Up", g: "Back", sets: 3, reps: [6,10], rest: 120 },
  { n: "Barbell Row", g: "Back", sets: 4, reps: [8,10], rest: 120 },
  { n: "Single-Arm DB Row", g: "Back", sets: 3, reps: [8,12], rest: 90 },
  { n: "T-Bar Row", g: "Back", sets: 3, reps: [8,12], rest: 90 },
  { n: "Chest-Supported Row", g: "Back", sets: 3, reps: [10,12], rest: 90 },
  { n: "Lat Pulldown (Neutral Grip)", g: "Back", sets: 3, reps: [8,12], rest: 90 },
  { n: "Lat Pulldown (Underhand)", g: "Back", sets: 3, reps: [8,12], rest: 90 },
  { n: "Straight-Arm Pulldown", g: "Back", sets: 3, reps: [12,15], rest: 60 },
  { n: "Pullover (Cable or DB)", g: "Back", sets: 3, reps: [10,15], rest: 60 },
  { n: "Shrugs", g: "Back", sets: 3, reps: [10,15], rest: 60 },
  { n: "Deadlift", g: "Back", sets: 3, reps: [4,6], rest: 180 },
  // Shoulders
  { n: "Overhead Press (Barbell)", g: "Shoulders", sets: 4, reps: [6,10], rest: 120 },
  { n: "Arnold Press", g: "Shoulders", sets: 3, reps: [8,12], rest: 90 },
  { n: "Lateral Raise (DB)", g: "Shoulders", sets: 4, reps: [10,16], rest: 60 },
  { n: "Lateral Raise (Machine)", g: "Shoulders", sets: 3, reps: [10,16], rest: 60 },
  { n: "Front Raise", g: "Shoulders", sets: 3, reps: [12,15], rest: 60 },
  { n: "Reverse Pec Dec", g: "Shoulders", sets: 3, reps: [10,16], rest: 60 },
  { n: "Cable Y-Raise", g: "Shoulders", sets: 3, reps: [12,15], rest: 60 },
  // Arms
  { n: "Barbell Curl", g: "Arms", sets: 3, reps: [8,12], rest: 60 },
  { n: "EZ-Bar Curl", g: "Arms", sets: 3, reps: [8,12], rest: 60 },
  { n: "Preacher Curl", g: "Arms", sets: 3, reps: [10,12], rest: 60 },
  { n: "Cable Curl", g: "Arms", sets: 3, reps: [10,15], rest: 60 },
  { n: "Concentration Curl", g: "Arms", sets: 3, reps: [10,12], rest: 60 },
  { n: "Hammer Curl", g: "Arms", sets: 3, reps: [10,12], rest: 60 },
  { n: "Rope Hammer Curl", g: "Arms", sets: 3, reps: [10,15], rest: 60 },
  { n: "Reverse Curl", g: "Arms", sets: 3, reps: [12,15], rest: 60 },
  { n: "Close-Grip Bench Press", g: "Arms", sets: 3, reps: [8,10], rest: 90 },
  { n: "Tricep Pushdown (Bar)", g: "Arms", sets: 3, reps: [10,15], rest: 60 },
  { n: "Single-Arm Cable Extension", g: "Arms", sets: 3, reps: [12,15], rest: 60 },
  { n: "Dips (Upright)", g: "Arms", sets: 3, reps: [8,12], rest: 90 },
  { n: "Wrist Curl", g: "Arms", sets: 3, reps: [10,16], rest: 45 },
  // Legs
  { n: "Back Squat", g: "Legs", sets: 4, reps: [6,10], rest: 180 },
  { n: "Front Squat", g: "Legs", sets: 3, reps: [6,10], rest: 150 },
  { n: "Hack Squat", g: "Legs", sets: 3, reps: [8,12], rest: 120 },
  { n: "Goblet Squat", g: "Legs", sets: 3, reps: [10,15], rest: 90 },
  { n: "Walking Lunge", g: "Legs", sets: 3, reps: [10,12], rest: 90 },
  { n: "Step-Up", g: "Legs", sets: 3, reps: [10,12], rest: 90 },
  { n: "Hip Thrust", g: "Legs", sets: 3, reps: [8,12], rest: 120 },
  { n: "Good Morning", g: "Legs", sets: 3, reps: [10,12], rest: 90 },
  { n: "Seated Leg Curl", g: "Legs", sets: 3, reps: [12,15], rest: 60 },
  { n: "Lying Leg Curl", g: "Legs", sets: 3, reps: [12,15], rest: 60 },
  { n: "Nordic Curl", g: "Legs", sets: 3, reps: [6,10], rest: 90 },
  { n: "Leg Abduction", g: "Legs", sets: 3, reps: [10,16], rest: 60 },
  { n: "Standing Calf Raise", g: "Legs", sets: 4, reps: [10,16], rest: 60 },
  { n: "Seated Calf Raise", g: "Legs", sets: 3, reps: [10,16], rest: 60 },
  // Cardio: logged as minutes + miles instead of weight × reps. reps = the minutes target.
  { n: "Treadmill Run", g: "Cardio", kind: "cardio", sets: 1, reps: [20, 30], rest: 0 },
  { n: "Incline Walk", g: "Cardio", kind: "cardio", sets: 1, reps: [20, 30], rest: 0 },
  { n: "Outdoor Run", g: "Cardio", kind: "cardio", sets: 1, reps: [20, 40], rest: 0 },
  { n: "Stationary Bike", g: "Cardio", kind: "cardio", sets: 1, reps: [15, 30], rest: 0 },
  { n: "Rower", g: "Cardio", kind: "cardio", sets: 1, reps: [10, 20], rest: 0 },
  { n: "Stair Climber", g: "Cardio", kind: "cardio", sets: 1, reps: [10, 20], rest: 0 },
  { n: "Elliptical", g: "Cardio", kind: "cardio", sets: 1, reps: [15, 30], rest: 0 },
  { n: "Jump Rope", g: "Cardio", kind: "cardio", sets: 1, reps: [5, 15], rest: 0 },
  // Core
  { n: "Cable Crunch", g: "Core", sets: 3, reps: [10,16], rest: 60 },
  { n: "Hanging Leg Raise", g: "Core", sets: 3, reps: [10,15], rest: 60 },
  { n: "Plank", g: "Core", sets: 3, reps: [30,60], rest: 60 },
  { n: "Ab Wheel Rollout", g: "Core", sets: 3, reps: [8,12], rest: 60 },
  { n: "Pallof Press", g: "Core", sets: 3, reps: [12,15], rest: 60 },
  { n: "Russian Twist", g: "Core", sets: 3, reps: [10,16], rest: 45 },
];
export const LIBRARY = BASE_LIBRARY.map((e) => (CUES[e.n] ? { ...e, cue: CUES[e.n] } : e));

/* Each day wears an IWF competition-plate color. Color identifies the day only — never good/bad. */
export const PLATES = {
  push: { kg: 25, short: "Push" },
  pull: { kg: 20, short: "Pull" },
  legs: { kg: 15, short: "Legs" },
  shoulders: { kg: 10, short: "Shldr" },
};

const CARDIO = new Set(LIBRARY.filter((e) => e.kind === "cardio").map((e) => e.n));

const minRange = (r) => (r[0] === r[1] ? `${r[0]}` : `${r[0]}–${r[1]}`);
/** "4 × 8–12 · 90s rest" for lifts, "Cardio · 20–30 min" for cardio, "Warm-up · 5 min" for a warm-up. */
export const specLine = (ex) => (isWarmup(ex.n) ? `Warm-up · ${minRange(ex.reps)} min`
  : isCardio(ex.n) ? `Cardio · ${minRange(ex.reps)} min`
  : `${ex.sets} × ${ex.reps[0]}–${ex.reps[1]} · ${ex.rest}s rest`);
