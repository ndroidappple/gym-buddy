import { activeDays, baseOf, isCardio, isWarmup } from "../data/program.js";
import { muscleOf } from "./busy.js";
import { lifting, today, weekDates, iso } from "./util.js";

/* Weekly working sets per muscle group, for the live volume card on Progress.
   Uses the same Sunday-first week as Today, Nutrition and Week in Review, and the same
   primary-muscle mapping as Machine Busy and Fatigue (src/lib/busy.js) so every screen agrees.
   Pure functions only (no browser globals) so tests and server code can import it directly. */

export const MUSCLE_ORDER = [
  "chest", "back", "shoulders", "biceps", "triceps",
  "quads", "hamstrings", "glutes", "calves", "core",
];

export const MUSCLE_NAME = {
  chest: "Chest",
  back: "Back",
  shoulders: "Shoulders",
  biceps: "Biceps",
  triceps: "Triceps",
  quads: "Quads",
  hamstrings: "Hamstrings",
  glutes: "Glutes",
  calves: "Calves",
  core: "Core",
  other: "Other",
};

/** Hypertrophy reference range (hard working sets per muscle per week), matching coach prompts. */
export const GROWTH_ZONE = [10, 20];

const r1 = (x) => Math.round(x * 10) / 10;

function shiftDate(isoDate, deltaDays) {
  const d = new Date(isoDate + "T12:00:00");
  d.setDate(d.getDate() + deltaDays);
  return iso(d);
}

/** Sunday-first 7-day window containing `refDate`, shifted back by `weeksBack` weeks. */
export function muscleWeekWindow(refDate = today(), weeksBack = 0) {
  const base = weekDates(new Date(refDate + "T12:00:00"));
  const shift = -7 * Math.max(0, Math.floor(weeksBack || 0));
  const start = shift ? shiftDate(base[0], shift) : base[0];
  const end = shift ? shiftDate(base[6], shift) : base[6];
  return { start, end };
}

/** "Dec 20 – 26", or "Nov 29 – Dec 5" when the week crosses a month boundary. */
export function weekRangeLabel(start, end) {
  const a = new Date(start + "T12:00:00");
  const b = new Date(end + "T12:00:00");
  const m = (d) => d.toLocaleDateString("en-US", { month: "short" });
  return a.getMonth() === b.getMonth()
    ? `${m(a)} ${a.getDate()} – ${b.getDate()}`
    : `${m(a)} ${a.getDate()} – ${m(b)} ${b.getDate()}`;
}

/** Planned working sets per muscle across all active days of the program. */
export function plannedByMuscle(program) {
  const out = {};
  if (!program) return out;
  for (const d of activeDays(program)) {
    for (const ex of program[d]?.exercises || []) {
      if (!ex?.n || ex.kind === "cardio" || ex.warmup || isCardio(ex.n) || isWarmup(ex.n)) continue;
      const m = muscleOf(baseOf(ex.n));
      if (m === "cardio") continue;
      const sets = Math.max(0, Number(ex.sets) || 0);
      if (!sets) continue;
      const bucket = (out[m] ||= { sets: 0, lifts: new Map() });
      bucket.sets += sets;
      bucket.lifts.set(ex.n, (bucket.lifts.get(ex.n) || 0) + sets);
    }
  }
  return out;
}

/** Sets per muscle inside a single [start, end] date window. */
function tallyWindow(sessions, start, end) {
  const byMuscle = {};
  let totalSets = 0;
  let sessionCount = 0;
  for (const s of sessions || []) {
    if (!s?.date || s.date < start || s.date > end) continue;
    let hadLifting = false;
    for (const [name, raw] of Object.entries(s.sets || {})) {
      if (isCardio(name) || isWarmup(name)) continue;
      const count = lifting(raw).length;
      if (!count) continue;
      const m = muscleOf(baseOf(name));
      if (m === "cardio") continue;
      hadLifting = true;
      totalSets += count;
      const bucket = (byMuscle[m] ||= { sets: 0, lifts: new Map() });
      bucket.sets += count;
      const prev = bucket.lifts.get(name) || { name, sets: 0, sessions: 0 };
      prev.sets += count;
      prev.sessions += 1;
      bucket.lifts.set(name, prev);
    }
    if (hadLifting) sessionCount += 1;
  }
  return { byMuscle, totalSets, sessionCount };
}

/**
 * Live weekly sets per muscle group, with 4-week rolling averages over active prior weeks
 * and per-lift breakdowns so tapping a muscle shows what went into it.
 */
export function weeklyMuscleVolume({ sessions = [], program = null, refDate = today(), weeksBack = 0 } = {}) {
  const wb = Math.max(0, Math.floor(weeksBack || 0));
  const { start, end } = muscleWeekWindow(refDate, wb);
  const cur = tallyWindow(sessions, start, end);
  const planned = plannedByMuscle(program);

  // Average over the 4 prior weeks in which the lifter actually trained (matching weekReview.js).
  const priorActive = [1, 2, 3, 4]
    .map((k) => {
      const w = muscleWeekWindow(refDate, wb + k);
      return tallyWindow(sessions, w.start, w.end);
    })
    .filter((w) => w.sessionCount > 0);

  const hasEarlier = (sessions || []).some((s) => s?.date && s.date < start && Object.entries(s.sets || {}).some(([n, xs]) => !isCardio(n) && !isWarmup(n) && lifting(xs).length > 0));

  const keys = [...MUSCLE_ORDER];
  if (cur.byMuscle.other?.sets || planned.other?.sets || priorActive.some((w) => w.byMuscle.other?.sets)) {
    keys.push("other");
  }

  const rows = keys
    .map((id) => {
      const done = cur.byMuscle[id];
      const sets = done?.sets || 0;
      const plan = planned[id]?.sets || 0;
      const avg4 = priorActive.length
        ? r1(priorActive.reduce((a, w) => a + (w.byMuscle[id]?.sets || 0), 0) / priorActive.length)
        : null;
      const lifts = done
        ? [...done.lifts.values()].sort((a, b) => b.sets - a.sets || a.name.localeCompare(b.name))
        : [];
      const plannedLifts = planned[id]
        ? [...planned[id].lifts.entries()].map(([name, s]) => ({ name, sets: s })).sort((a, b) => b.sets - a.sets || a.name.localeCompare(b.name))
        : [];
      return { id, name: MUSCLE_NAME[id] || id, sets, planned: plan, avg4, lifts, plannedLifts };
    })
    .filter((r) => r.sets > 0 || r.planned > 0 || (r.avg4 != null && r.avg4 > 0));

  const scaleMax = Math.max(
    GROWTH_ZONE[1],
    ...rows.map((r) => Math.max(r.sets, r.planned || 0, Math.ceil(r.avg4 || 0))),
  );

  const label = wb === 0 ? "This week" : wb === 1 ? "Last week" : weekRangeLabel(start, end);
  return {
    start,
    end,
    weeksBack: wb,
    label,
    range: weekRangeLabel(start, end),
    totalSets: cur.totalSets,
    sessionCount: cur.sessionCount,
    hasEarlier,
    scaleMax,
    rows,
  };
}
