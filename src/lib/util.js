import { DAYS, isCardio, activeDays } from "../data/program.js";

export const uid = () => Math.random().toString(36).slice(2, 10);
export const e1rm = (w, r) => (r <= 1 ? w : w * (1 + r / 30));
export const num = (n) => (Math.round(n * 10) / 10).toString();
export const fmtW = (w) => (w === 0 ? "BW" : num(w));
/* An estimated max is an estimate: whole pounds, never "122.7 lb". */
export const fmtMax = (v) => String(Math.round(v));
export const iso = (d) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};
export const today = () => iso(new Date());
export const shortDate = (s) => new Date(s + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const longDate = (s) => new Date(s + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
export const mmss = (t) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
export const compact = (n) => (n >= 10000 ? `${num(n / 1000)}k` : Math.round(n).toLocaleString());

export const byDateAsc = (a, b) => a.date.localeCompare(b.date) || (a.finishedAt || 0) - (b.finishedAt || 0);
export const byDateDesc = (a, b) => -byDateAsc(a, b);

/* Cardio entries ({ min, mi }) share the sets map with lifts; strength maths only ever sees lifting sets. */
export const isCardioSet = (x) => x?.min != null;
export const lifting = (sets) => (sets || []).filter((x) => !isCardioSet(x));
export const fmtSet = (x) => (isCardioSet(x) ? `${num(x.min)} min${x.mi != null ? ` · ${num(x.mi)} mi` : ""}` : `${fmtW(x.w)}×${x.r}`);
export const cardioTotals = (sets) => (sets || []).filter(isCardioSet).reduce((t, x) => ({ min: t.min + x.min, mi: t.mi + (x.mi || 0) }), { min: 0, mi: 0 });

/**
 * A logged set against the same set last time, in plain words: { text, dir, label }.
 * text: "+1 rep", "+5 lb", "+10 lb · −2 reps", "same". dir: 1 up, 0 even, -1 down. When weight and
 * reps move opposite ways, the estimated max decides which way it went. Null when there's no set
 * to compare with (a first time, or more sets than last time).
 */
export function setChange(now, last) {
  if (!now || !last || isCardioSet(now) !== isCardioSet(last)) return null;
  const parts = [], words = [];
  // unit: [one, many] for the chip; say: (amount, up) -> words for screen readers.
  const part = (d, [one, many], say) => {
    if (Math.abs(d) < 0.05) return 0;
    const n = num(Math.abs(d));
    parts.push(`${d > 0 ? "+" : "−"}${n} ${Math.abs(d) === 1 ? one : many}`);
    words.push(say(n, d > 0));
    return Math.sign(d);
  };
  const plural = (n, w) => `${n} ${n === "1" ? w : `${w}s`}`;
  let moves;
  if (isCardioSet(now)) {
    moves = [
      part(now.min - last.min, ["min", "min"], (n, up) => `${plural(n, "minute")} ${up ? "longer" : "shorter"}`),
      now.mi != null && last.mi != null ? part(now.mi - last.mi, ["mi", "mi"], (n, up) => `${plural(n, "mile")} ${up ? "further" : "less"}`) : 0,
    ];
  } else {
    moves = [
      part(now.w - last.w, ["lb", "lb"], (n, up) => `${n} lb ${up ? "heavier" : "lighter"}`),
      part(now.r - last.r, ["rep", "reps"], (n, up) => plural(n, up ? "more rep" : "fewer rep")),
    ];
  }
  if (!parts.length) return { text: "same", dir: 0, label: "Same as last time" };
  const ups = moves.filter((m) => m > 0).length, downs = moves.filter((m) => m < 0).length;
  // Mixed weight and reps: the estimated max decides. Cardio stays even when time and distance disagree.
  let dir = ups && !downs ? 1 : downs && !ups ? -1 : 0;
  if (ups && downs && !isCardioSet(now)) {
    const d = e1rm(now.w, now.r) - e1rm(last.w, last.r);
    dir = Math.abs(d) <= 0.05 ? 0 : Math.sign(d);
  }
  return { text: parts.join(" · "), dir, label: `${words.join(", ")} than last time`.replace(/^./, (c) => c.toUpperCase()) };
}

export const bestSet = (sets) => {
  const l = lifting(sets);
  return l.length ? l.reduce((b, s) => (e1rm(s.w, s.r) > e1rm(b.w, b.r) ? s : b)) : null;
};
export const bestE1rm = (sets) => { const l = lifting(sets); return l.length ? Math.max(...l.map((s) => e1rm(s.w, s.r))) : 0; };
export const volume = (sets) => lifting(sets).reduce((a, x) => a + x.w * x.r, 0);
export const sessionVolume = (s) => Object.values(s.sets).reduce((a, v) => a + volume(v), 0);
export const sessionSetCount = (s) => Object.values(s.sets).reduce((a, v) => a + v.length, 0);

/** Sessions other than `current` that come before it in time. */
export function priorSessions(sessions, current) {
  return sessions.filter((s) => s.id !== current.id && byDateAsc(s, current) < 0);
}

/** Best e1RM for a lift across the given sessions. */
export function allTimeBest(sessions, lift) {
  let best = 0;
  sessions.forEach((s) => { if (s.sets[lift]) best = Math.max(best, bestE1rm(s.sets[lift])); });
  return best;
}

/** How many lifts in session `s` beat their best from before it (PRs). */
export function countRecords(sessions, s) {
  const prior = priorSessions(sessions, s);
  return Object.entries(s.sets).filter(([n, sets]) => {
    const at = allTimeBest(prior, n);
    return at && bestE1rm(sets) > at + 0.05;
  }).length;
}

/** Per-session series for a lift, oldest first, with PR flags. */
export function liftSeries(sessions, lift) {
  let running = 0;
  return [...sessions].sort(byDateAsc).filter((s) => lifting(s.sets[lift]).length).map((s) => {
    const sets = lifting(s.sets[lift]);
    const orm = bestE1rm(sets);
    const pr = orm > running;
    running = Math.max(running, orm);
    return { id: s.id, date: s.date, day: s.day, sets, orm, top: Math.max(...sets.map((x) => x.w)), vol: volume(sets), pr };
  });
}

/** Best of the last k sessions vs best of the k before — smooths single-session noise. */
export function trend(values) {
  if (values.length < 2) return null;
  const k = Math.min(3, Math.floor(values.length / 2));
  const recent = Math.max(...values.slice(-k));
  const before = Math.max(...values.slice(-2 * k, -k));
  if (!before) return null;
  return ((recent - before) / before) * 100;
}

/**
 * A lift's long-term trend from its liftSeries(): where it started to where it is now. Each end is
 * the average of up to 3 sessions, so one great or bad day doesn't decide it (the best of them would
 * pick the third session as the start of a lift that climbed from day one, and understate it). `perMonth` puts lifts
 * started at different times on one scale (null until there are 3 weeks of history).
 * Returns { pct, perMonth, days, from, start, now } or null (fewer than 2 sessions, or bodyweight-only).
 */
export function longTrend(series) {
  if (!series || series.length < 2) return null;
  const k = Math.min(3, Math.floor(series.length / 2));
  const mean = (xs) => xs.reduce((a, x) => a + x.orm, 0) / xs.length;
  const start = mean(series.slice(0, k));
  const now = mean(series.slice(-k));
  if (!start) return null;
  const days = daysBetween(series[0].date, series[series.length - 1].date);
  const pct = ((now - start) / start) * 100;
  return { pct, perMonth: days >= 21 ? (pct / days) * 30 : null, days, from: series[0].date, start, now };
}

export function repPRs(sessions, lift) {
  const m = {};
  sessions.forEach((s) => lifting(s.sets[lift]).forEach((x) => {
    if (!m[x.r] || x.w > m[x.r].w) m[x.r] = { w: x.w, date: s.date };
  }));
  return Object.entries(m).map(([r, v]) => ({ r: +r, ...v })).sort((a, b) => a.r - b.r);
}

/** Sunday-first dates of the current week. */
export function weekDates(ref = new Date()) {
  const d = new Date(ref);
  const offset = d.getDay(); // Sunday is 0
  d.setDate(d.getDate() - offset);
  return Array.from({ length: 7 }, (_, i) => { const x = new Date(d); x.setDate(d.getDate() + i); return iso(x); });
}

/** The next day in the rotation: the day done longest ago, so every other day comes around before
    one repeats. Days never done come first, in program order; ties go to program order too.
    Custom workouts don't use up a day. A workout with no lifts yet (one just added in Settings) is
    skipped until it has one, so Today never leads with an empty card; never done, it would come first. */
export function nextDayAfter(sessions, program) {
  const active = program ? activeDays(program) : DAYS;
  const ready = program ? active.filter((d) => program[d].exercises?.length) : active;
  const days = ready.length ? ready : active;
  const last = {}; // day -> its place in history, higher is more recent
  [...sessions].sort(byDateAsc).forEach((s, i) => { last[s.day] = i; });
  return days.reduce((best, d) => ((last[d] ?? -1) < (last[best] ?? -1) ? d : best), days[0]);
}

/** Bodyweight over time from weekly weigh-ins and session entries, oldest first, one point per date (a weigh-in wins). */
export function bodyweightSeries(sessions, weighins = []) {
  const m = {};
  sessions.forEach((s) => { if (s.bw != null) m[s.date] = s.bw; });
  weighins.forEach((w) => { m[w.date] = w.bw; });
  return Object.entries(m).sort(([a], [b]) => a.localeCompare(b)).map(([date, bw]) => ({ date, bw }));
}

/** Whole days between two ISO dates. */
export const daysBetween = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000);

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/* Haptics follow the Settings switch (App calls setHaptics from prefs). */
let haptics = true;
export const setHaptics = (on) => { haptics = on !== false; };
export const canVibrate = () => typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
/* Vibrates where the browser can (Android). iPhone Safari has no vibrate(), but since iOS 18 flipping a
   switch control plays the system's tap haptic, so there each buzz of the pattern is one flip of a hidden
   switch. Only works from a tap (or just after one), which is when the app buzzes anyway. */
let tick = null;
function iosTick() {
  if (!tick) {
    tick = document.createElement("label");
    tick.ariaHidden = "true";
    tick.style.display = "none";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.setAttribute("switch", "");
    tick.appendChild(box);
    tick.addEventListener("click", (e) => e.stopPropagation()); // never reaches the app's tap-outside handlers
    document.body.appendChild(tick);
  }
  tick.click();
}
export function vibrate(pattern) {
  if (!haptics) return;
  try {
    if (typeof navigator.vibrate === "function") { navigator.vibrate(pattern); return; }
    if (typeof document === "undefined") return;
    // [on, off, on, …]: one tick at the start of each buzz.
    const steps = Array.isArray(pattern) ? pattern : [pattern];
    let at = 0;
    steps.forEach((ms, i) => { if (i % 2 === 0) { if (at) setTimeout(iosTick, at); else iosTick(); } at += ms; });
  } catch {}
}

/* Estimated max suits big multi-joint lifts. For isolation work (curls, raises, flyes, cable
   extensions) the best set itself is the honest number, so Progress and Lift show that instead. */
const COMPOUND = /press|squat|deadlift|\brows?\b|pulldown|pull-?ups?|chin-?ups?|\bdips?\b|lunge|thrust|clean|snatch|good morning/i;
export const isIsolation = (lift) => /straight-arm/i.test(lift) || !COMPOUND.test(lift);

/* Double progression. Each lift has its own rep range: add reps at a weight until the first set reaches
   the top of the range with the planned sets behind it holding up, then add weight (and work back up).

   "Holding up" allows the normal set-to-set fatigue drop instead of demanding the top on every set:
   at 1-2 reps in reserve, straight sets lose about 8% of their reps a set (12, 11, 10, 9 on an 8-12 lift;
   16, 14, 13, 12 on 10-16). Asking for the top on every set means the first sets end 3+ reps short of
   failure, which the set coach (rightly) never asks for, so the weight would never go up. */
const BIG_LOWER = /leg press|squat|deadlift|romanian|hip thrust|good morning/i;
export const weightStep = (lift) => (BIG_LOWER.test(lift) ? 10 : 5);
/** Reps the k-th set at the working weight (0 = first) needs for the weight to go up: the top of the range,
    less the usual fatigue drop (about 8% a set), never under the bottom of the range. */
export const repsToEarn = (ex, k) => Math.max(ex.reps[0], Math.floor(ex.reps[1] * (1 - 0.08 * k) + 1e-9));

/** The set to build on from one session: the most reps at the heaviest weight that reached the bottom
    of the rep range (the heaviest weight, when none did). By weight, not estimated max: 110 × 14 scores
    above 120 × 10, but growing means owning 120, not piling reps onto 110. */
export function workingSet(ex, sets) {
  const l = lifting(sets);
  if (!l.length) return null;
  const lo = ex?.reps?.[0] ?? 0;
  const pool = l.some((s) => s.r >= lo) ? l.filter((s) => s.r >= lo) : l;
  const w = Math.max(...pool.map((s) => +s.w));
  return pool.filter((s) => +s.w === w).reduce((b, s) => (s.r > b.r ? s : b));
}

/** What to aim for when a lift isn't ready for more weight, from last time's sets. Below the top of the
    rep range: the working set (see workingSet) plus one rep (which beats it; a matched set is only a
    match). At the top: the first set at that weight that fell short of what earns more weight (see
    repsToEarn) gets one more rep, or the set still missing from the plan comes up to the weight. `idx`
    is the set to put the goal on. `set` (the work set's number, warm-ups left out) is there when the goal
    is on a later set and the first work set is already at the weight: that first set repeats last time,
    and the goal says which set to beat. */
export function nextGoal(ex, sets) {
  const l = lifting(sets);
  const best = workingSet(ex, l);
  if (!best) return null;
  const top = ex?.reps?.[1];
  if (!top || best.r < top) return { w: best.w, r: best.r + 1, idx: l.indexOf(best), sets: 1 };
  const at = l.filter((s) => +s.w === +best.w);
  const k = at.findIndex((s, i) => s.r < repsToEarn(ex, i));
  if (k >= 0) {
    const idx = l.indexOf(at[k]);
    const warm = l.slice(0, idx).filter((s) => +s.w < +best.w * 0.8);
    const set = idx - warm.length + 1;
    const firstWork = l.find((s) => +s.w >= +best.w * 0.8);
    return { w: best.w, r: at[k].r + 1, idx, sets: 1, ...(set > 1 && +firstWork.w === +best.w ? { set } : {}) };
  }
  // Every set there held up but one's missing: the next set not at the weight comes up to it, with the
  // reps its place in the order needs (a first set needs the top).
  const j = l.findIndex((s) => +s.w !== +best.w);
  const idx = j >= 0 ? j : l.length;
  return { w: best.w, r: repsToEarn(ex, l.slice(0, idx).filter((s) => +s.w === +best.w).length), idx, sets: 1 };
}
// Weight × reps first, like every set in the app; a goal over several sets says how many after it.
export const fmtGoal = (g) => `${fmtW(g.w)} × ${g.r}${g.sets > 1 ? ` · ${g.sets} sets` : g.set > 1 ? ` · set ${g.set}` : ""}`;

/** { from, to, sets, reps } when `sets` (one session's sets for `ex`) earned a weight increase, else null. */
export function readyToIncrease(ex, sets) {
  if (!ex || !sets?.length || isCardio(ex.n)) return null;
  const top = Math.max(...sets.map((s) => +s.w || 0));
  if (!(top > 0)) return null; // bodyweight moves progress by reps, not plates
  // The planned sets at the top weight, in order: the first at the top of the range, the rest within
  // the usual fatigue drop of it (see repsToEarn).
  const at = sets.filter((s) => +s.w === top).slice(0, ex.sets);
  if (at.length < ex.sets || at.some((s, k) => +s.r < repsToEarn(ex, k))) return null;
  return { from: top, to: top + weightStep(ex.n), sets: ex.sets, reps: ex.reps[1], line: at.map((s) => s.r).join(", ") };
}
