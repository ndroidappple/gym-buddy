import { e1rm, lifting, nextGoal, readyToIncrease, weightStep, daysBetween } from "./util.js";
import { BODYWEIGHT, workSets } from "./setCoach.js";
import { loadIn } from "./fatigue.js";
import { readiness } from "./recovery.js";
import { isCardio, isTimed } from "../data/program.js";

/* The miss rule: what to do when a lift keeps falling short of its target from one workout to the next.
   Once is a bad day, and the target stays. Twice in a row, the app offers about 5% less. Three times or
   more, about 10% less, to build back up past the sticking point. It only ever offers: the lifter taps
   to take it (views/Session.jsx), and until then the numbers don't move.

   A miss is a fair try at the target weight that got nothing past last time. These end the count,
   because the target wasn't really tested:
   - the weight wasn't tried (they went lighter on purpose, or took this offer)
   - 3+ weeks since the time before (the coach asks for a match then, not more)
   - a short or under-recovered night (same)
   - the lift came 3+ sets later in the workout than the time before
   Nothing is stored: the count is worked out from the log every time, so fixing an old set fixes it too.
   Tested by scripts/test-miss-rule.mjs. */

const LAYOFF_DAYS = 21; // as the set coach's (setCoach.js openingAdvice)
const LATER_SETS = 3;
const RECENT = 12; // workouts of the lift looked back over
/** Weight changes only come in plate steps, so on light lifts one step can be a big cut. The most each offer may take off. */
const MOST_OFF = { early: 0.1, late: 0.25 };

/** What `prev` set as the target for the workout after it: more weight if it was earned, else one better. */
function targetFrom(ex, prev) {
  const up = readyToIncrease(ex, prev);
  return up ? { w: up.to, r: ex.reps[0], up: true } : nextGoal(ex, prev);
}

/** How a workout did against that target: "hit", "miss", or null when the weight wasn't tried. */
function result(ex, target, prev, cur) {
  const at = (sets) => lifting(sets).filter((s) => +s.w >= target.w);
  const now = at(cur);
  if (!now.length) return null;
  const reps = (sets) => at(sets).reduce((a, s) => a + +s.r, 0);
  if (target.up) return now.some((s) => +s.r >= target.r) ? "hit" : "miss";
  // A target on a later set is judged on that set; any other, on the best one.
  const set = target.set > 1 ? workSets(cur)[target.set - 1] : null;
  const got = target.set > 1 ? !!set && +set.w >= target.w && +set.r >= target.r : now.some((s) => +s.r >= target.r);
  // More reps in total at the weight is progress too, whichever set it came on.
  return got || reps(cur) > reps(prev) ? "hit" : "miss";
}

/**
 * A lift's past workouts for the rule, newest first: { date, sets, load, low }. `load` is the work for the
 * same muscle done before it that day (lib/fatigue.js); `low`, a short or under-recovered night.
 */
export const missLog = (sessions, lift, recovery = null) => [...sessions].filter((s) => s.sets?.[lift]?.length)
  .sort((a, b) => b.date.localeCompare(a.date) || (b.finishedAt || 0) - (a.finishedAt || 0)).slice(0, RECENT)
  .map((s) => ({ date: s.date, sets: s.sets[lift], load: loadIn(s, lift), low: !!(recovery && readiness(recovery, s.date)?.low) }));

/** Misses in a row, counting back from log[from]: { misses, w }, w being the weight last missed at. */
export function missRun(ex, log, from = 0) {
  let misses = 0, w = null;
  for (let i = from; i + 1 < log.length; i++) {
    const cur = log[i], prev = log[i + 1];
    if (cur.low || daysBetween(prev.date, cur.date) >= LAYOFF_DAYS || cur.load - prev.load >= LATER_SETS) break;
    const target = targetFrom(ex, prev.sets);
    if (!target || !(target.w > 0) || result(ex, target, prev.sets, cur.sets) !== "miss") break;
    misses++;
    w ??= target.w;
  }
  return { misses, w };
}

/**
 * The lighter weight to offer, or null: { misses, from, to, r }. `r` is the reps to aim for there: what
 * their latest best set says they can do at it, less one, but never fewer than that set, within the lift's rep range.
 */
export function lighterOffer(ex, log, { bodyweight = 180 } = {}) {
  if (!ex?.reps || !log.length || isCardio(ex.n) || isTimed(ex.n)) return null;
  const { misses, w: from } = missRun(ex, log);
  if (misses < 2) return null;
  // Today's target is already under the weight they missed (their last workout came down on its own).
  const today = targetFrom(ex, log[0].sets);
  if (!today || today.w < from) return null;
  const step = weightStep(ex.n), late = misses >= 3;
  const to = from - step * Math.max(1, Math.round((from * (late ? 0.1 : 0.05)) / step));
  if (to <= 0 || (from - to) / from > (late ? MOST_OFF.late : MOST_OFF.early) + 1e-9) return null;
  // Bodyweight is part of the load on pull-ups and dips.
  const extra = BODYWEIGHT.test(ex.n) ? bodyweight : 0;
  const best = lifting(log[0].sets).map((s) => ({ r: +s.r, max: e1rm(+s.w + extra, +s.r) })).reduce((a, s) => (s.max > a.max ? s : a));
  const can = Math.floor(30 * (best.max / (to + extra) - 1) + 1e-9) - 1;
  return { misses, from, to, r: Math.min(ex.reps[1], Math.max(ex.reps[0], best.r, can)) };
}

/**
 * How many of the latest workouts came after the weight was brought down for repeated misses (0: it wasn't
 * lately). The set coach compares today only with those, so an older, heavier workout done at the same
 * point in the day can't pull the target straight back up to the weight that was stuck.
 */
export function sinceLighter(ex, log) {
  for (let i = 0; i < Math.min(log.length - 1, 6); i++) {
    const { misses, w } = missRun(ex, log, i + 1);
    if (misses >= 2 && lifting(log[i].sets).every((s) => +s.w < w)) return i + 1;
  }
  return 0;
}

const TIMES = ["", "", "two", "three", "four", "five", "six"];
/** "Short of the target at 100 lb two workouts in a row." */
export const missLine = ({ misses, from }, fmt = String) => `Short of the target at ${fmt(from)} lb ${TIMES[misses] || misses} workouts in a row.`;
