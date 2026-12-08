import { LIBRARY, isCardio, activeDays, listedDays, capRest, capRange, cleanDayName, dayName } from "../data/program.js";
import { detailFor } from "./importProgram.js";
import { CUES } from "../data/cues.js";

/* Program changes a coach proposes in chat or a workout walkthrough (lifts, sets/reps/rest, the weight
   to start a lift at next time, and workout names). Nothing here touches saved data: applyChanges returns
   the would-be program plus plain-English lines for the confirm card, and errors for anything that
   doesn't match the lifter's actual program (so a confused model can't make a silent edit). */

const int = (v, lo, hi) => (v == null || v === "" || !Number.isFinite(+v) ? undefined : Math.min(hi, Math.max(lo, Math.round(+v))));
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
const words = (s) => String(s || "").toLowerCase().replace(/\bdeck\b/g, "dec").match(/[a-z0-9]+/g) || [];
/** Index in `list` of `name`: exact, else the only lift containing every word ("pec deck" → Machine Pec Dec). */
function findIn(list, name) {
  const exact = list.findIndex((e) => same(e.n, name));
  if (exact >= 0) return exact;
  const want = words(name);
  if (!want.length) return -1;
  const loose = list.map((e, i) => [words(e.n), i]).filter(([have]) => want.every((w) => have.includes(w)));
  return loose.length === 1 ? loose[0][1] : -1;
}
const fromLibrary = (name) => {
  const hit = LIBRARY[findIn(LIBRARY, name)];
  if (!hit) return null;
  const { g, ...ex } = hit; // eslint-disable-line no-unused-vars
  return ex;
};
const spec = (ex) => `${ex.sets} × ${ex.reps[0]}–${ex.reps[1]}${isCardio(ex.n) ? " min" : ""}, ${ex.rest}s rest`;

/** Resolves "push", "Push" or a renamed day's name to its key. */
function dayKey(program, day) {
  const keys = listedDays(program); // never the custom workout, or one that was deleted
  // Its shown name too ("Legs" for a slot saved as "."), since that's the name the coach reads.
  return keys.find((k) => same(k, day) || same(program[k].name, day) || same(dayName(program, k), day)) || null;
}

function withSpec(base, c) {
  let lo = int(c.rep_min, 1, 60) ?? base.reps[0];
  let hi = int(c.rep_max, 1, 60) ?? base.reps[1];
  if (lo > hi) [lo, hi] = [hi, lo];
  // A top over MAX_TOP comes down to it, whatever the coach proposed.
  const ex = capRange({ ...base, sets: int(c.sets, 1, 10) ?? base.sets, reps: [lo, hi], rest: capRest(base.n, int(c.rest_seconds, 15, 600) ?? base.rest) });
  if (!ex.cue && CUES[ex.n]) ex.cue = CUES[ex.n];
  return ex;
}

/** Applies coach-proposed `changes` to `program`. Returns { program, lines, errors }. */
export function applyChanges(program, changes) {
  let next = program;
  const lines = [];
  const errors = [];
  for (const c of Array.isArray(changes) ? changes : []) {
    const key = dayKey(next, c?.day);
    if (!key) { errors.push(`There's no "${c?.day}" day in your program.`); continue; }
    const day = next[key];
    const label = dayName(next, key); // its saved name, or the slot's own when that has no letter or digit
    // A whole workout in or out of the rotation: it keeps its lifts and history either way.
    if (c.action === "remove_workout") {
      if (day.off) { errors.push(`${label} is already out of your rotation.`); continue; }
      if (!activeDays(next).some((k) => k !== key)) { errors.push(`${label} is your only workout. Keep at least one.`); continue; }
      next = { ...next, [key]: { ...day, off: true } };
      lines.push(`Take ${label} out of your rotation`);
      continue;
    }
    // Gone for good: out of the rotation and its lifts cleared. Past sessions keep its name.
    if (c.action === "delete_workout") {
      if (!day.off && !activeDays(next).some((k) => k !== key)) { errors.push(`${label} is your only workout. Keep at least one.`); continue; }
      next = { ...next, [key]: { ...day, off: true, exercises: [] } };
      lines.push(`Delete ${label} from your program`);
      continue;
    }
    if (c.action === "restore_workout") {
      if (!day.off) { errors.push(`${label} is already in your rotation.`); continue; }
      next = { ...next, [key]: { ...day, off: false } };
      lines.push(`Put ${label} back in your rotation`);
      continue;
    }
    if (c.action === "rename") {
      const typed = String(c.new_name || "").trim();
      if (!typed) { errors.push(`Rename ${label} to what?`); continue; }
      // The app's rule for every workout name: "." or "—" would read as a blank on Today and in history.
      const name = cleanDayName(typed);
      if (!name) { errors.push(`"${typed}" can't be a workout name: it needs at least one letter or number.`); continue; }
      if (same(name, day.name)) { errors.push(`${label} already has that name.`); continue; }
      const taken = activeDays(next).find((k) => k !== key && same(dayName(next, k), name));
      if (taken) { errors.push(`Another workout is already called ${dayName(next, taken)}.`); continue; }
      next = { ...next, [key]: { ...day, name } };
      lines.push(`Rename ${label} to ${name}`);
      continue;
    }
    const xs = day.exercises;
    const i = findIn(xs, c.exercise);
    // A workout added in the app has no fixed description: its detail line follows its lifts.
    const put = (list) => { next = { ...next, [key]: { ...day, exercises: list, ...(day.own ? { detail: detailFor(list) } : {}) } }; };

    if (c.action === "add") {
      const name = String(c.exercise || "").trim();
      if (!name) { errors.push("A lift to add needs a name."); continue; }
      const ex = withSpec(fromLibrary(name) || { n: name, sets: 3, reps: [8, 12], rest: 90, custom: true }, c);
      const dup = i >= 0 ? i : xs.findIndex((e) => same(e.n, ex.n));
      if (dup >= 0) { errors.push(`${xs[dup].n} is already on ${label}.`); continue; }
      put([...xs, ex]);
      lines.push(`Add ${ex.n} to ${label}: ${spec(ex)}`);
    } else if (i < 0) {
      errors.push(`${c.exercise || "That lift"} isn't on ${label}.`);
    } else if (c.action === "remove") {
      put(xs.filter((_, j) => j !== i));
      lines.push(`Remove ${xs[i].n} from ${label}`);
    } else if (c.action === "replace") {
      const name = String(c.new_exercise || "").trim();
      if (!name) { errors.push(`Swap ${xs[i].n} for what?`); continue; }
      const old = xs[i];
      const ex = withSpec(fromLibrary(name) || { n: name, sets: old.sets, reps: old.reps, rest: old.rest, custom: true }, c);
      if (xs.some((e, j) => j !== i && same(e.n, ex.n))) { errors.push(`${ex.n} is already on ${label}.`); continue; }
      put(xs.map((e, j) => (j === i ? ex : e)));
      lines.push(`Swap ${old.n} for ${ex.n} on ${label}: ${spec(ex)}`);
    } else if (c.action === "weight") {
      // The weight to start a lift at next time (from a coach's walkthrough). Kept on the lift as `next`
      // until a workout logs it; the session fills every set with it.
      const old = xs[i];
      const w = Number.isFinite(+c.weight) && +c.weight > 0 && +c.weight <= 2000 ? Math.round(+c.weight * 2) / 2 : null;
      if (isCardio(old.n) || w == null) { errors.push(`What weight for ${old.n}?`); continue; }
      if (old.next?.w === w) { errors.push(`${old.n} already starts at ${w} lb next time.`); continue; }
      put(xs.map((e, j) => (j === i ? { ...e, next: { w } } : e)));
      lines.push(`${old.n} on ${label}: start at ${w} lb next time`);
    } else if (c.action === "update") {
      const old = xs[i];
      const ex = withSpec(old, c);
      if (spec(ex) === spec(old)) { errors.push(`${old.n} already is ${spec(old)}.`); continue; }
      put(xs.map((e, j) => (j === i ? ex : e)));
      lines.push(`${old.n} on ${label}: ${spec(old)} → ${spec(ex)}`);
    } else {
      errors.push("The coach sent a change the app doesn't understand.");
    }
  }
  return { program: next, lines, errors };
}

/** One line per day, for the coach's context: day key, name, and each lift's plan. */
export function describeProgram(program) {
  const lines = activeDays(program).map((k) => [k, program[k]]).map(([k, d]) =>
    `${k} (${dayName(program, k)}): ${d.exercises.map((e) => `${e.n} ${e.sets}x${e.reps[0]}-${e.reps[1]}${isCardio(e.n) ? "min" : ""} ${e.rest}s${e.next ? ` (start at ${e.next.w} lb next time)` : ""}`).join("; ")}`,
  );
  // Workouts out of the rotation still show in the app's program list, so the lifter may ask about them.
  const off = listedDays(program).filter((k) => program[k].off);
  if (off.length) lines.push(`Not in the rotation (the lifter doesn't train these now; still listed in the app): ${off.map((k) => `${k} (${dayName(program, k)}, ${program[k].exercises.length} lifts)`).join(", ")}`);
  return lines.join("\n");
}
