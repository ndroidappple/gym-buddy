/* Workouts done outside GymBuddy: a timed video workout, a class, a run, recorded in Google Health
   from the watch (api/google-health.js, action "workouts"). Today offers each one GymBuddy didn't log
   itself, and counting it saves an ordinary session with no sets: its day (Legs, say) moves the
   rotation on like any other, it fills the week, and its heart rate comes in the usual way
   (lib/heart.js). What Google knows about it rides along as `ext`; the lifter's own rating of how
   hard it was is `effort` (1-10), since Google doesn't share the watch's.

   Cardio is different: stairs, a treadmill, a bike or a run recorded on its own, before or after lifting
   or in the middle of it, is an add-on to the day, not the day. It's never offered as a program day and
   never mistaken for the watch's copy of a lifting session. It's kept on its own list (the account's
   `cardio`, newest first), shown on its date, left out of the rotation and the week's count, and taken
   out of a lifting session's heart rate when it happened inside it. */

export const OUTSIDE_DAYS = 14; // how far back Today looks for workouts to count (the server's limit)
// Going forward only: nothing recorded before the day this shipped is offered (that day itself is),
// nor anything from before the lifter connected Google Health.
export const OUTSIDE_START = "2026-11-27";
/** The first date whose workouts can be offered: the later of OUTSIDE_START and when they connected. */
export const outsideSince = (connected) => (connected && connected > OUTSIDE_START ? connected : OUTSIDE_START);
const PAD_MS = 5 * 60_000; // the watch's recording of a GymBuddy workout starts or ends a little apart from it
const MIN_MINS = 5;
// The watch records walks on its own; offering every one would bury the real workouts.
const PASSIVE = new Set(["WALKING"]);

/* Recorded as cardio: Google Health's exercise types for steady movement (STAIR_CLIMBING_MACHINE,
   TREADMILL, BIKING_STATIONARY, ROWING_MACHINE, ELLIPTICAL, RUNNING...). Strength, HIIT, classes, yoga
   and anything unknown stay workouts that can be a day. */
const CARDIO = /RUN|JOG|WALK|HIK|BIK|CYCL|SPINNING|ROWING|ELLIPTICAL|STAIR|STEP|TREADMILL|SWIM|SKI|SKAT|JUMP_ROPE|PADDL|KAYAK|CANOE|CARDIO/;
export const isCardioType = (type) => CARDIO.test(String(type || "").toUpperCase());

/** A recorded cardio workout as the account keeps it: Google's id, when, what, and what the watch measured. */
export const cardioOf = (w) => ({ id: w.id, date: w.date, start: w.start, end: w.end, type: w.type, name: w.name, mins: w.mins,
  ...(w.kcal ? { kcal: w.kcal } : {}), ...(w.hrAvg ? { hrAvg: w.hrAvg } : {}) });

/**
 * Recorded cardio not on the account yet: on or after `since`, long enough, not a walk (the watch records
 * those on its own), not already kept, not taken off (`removed`), and not counted as a day.
 */
export function newCardio(workouts = [], cardio = [], sessions = [], removed = [], since = OUTSIDE_START) {
  const have = new Set([...cardio.map((c) => c.id), ...removed, ...sessions.map((s) => s.ext?.gid).filter(Boolean)]);
  return workouts.filter((w) => isCardioType(w.type) && !PASSIVE.has(w.type) && w.date >= since && w.mins >= MIN_MINS && !have.has(w.id))
    .map(cardioOf).sort((a, b) => b.start - a.start);
}

/** The cardio inside a session, as [start, end] spans (ms): left out of its heart rate. */
export const cardioWithin = (cardio = [], s) => (s?.startedAt && s?.finishedAt
  ? cardio.filter((c) => c.start < s.finishedAt && c.end > s.startedAt).map((c) => [c.start, c.end]) : []);

/** "5 min stair climbing machine", for a toast. */
export const cardioPhrase = (c) => `${c.mins} min ${c.name.toLowerCase()}`;

/** A day's cardio in a line, for the coaches. */
export const cardioLine = (c) => `${c.name} (cardio, recorded on their watch, not part of the program): ${[`${c.mins} min`, c.kcal && `${c.kcal} kcal`, c.hrAvg && `avg heart rate ${c.hrAvg}`].filter(Boolean).join(", ")}`;

/**
 * The recorded workouts still to ask about, newest first: on or after `since` (YYYY-MM-DD), not already
 * counted, not skipped, long enough, not a walk, and not the watch's own recording of a workout logged
 * in GymBuddy (it overlaps one). Cardio is never asked about: it's kept as cardio instead (newCardio).
 */
export function pendingOutside(workouts = [], sessions = [], skipped = [], since = OUTSIDE_START) {
  const counted = new Set(sessions.map((s) => s.ext?.gid).filter(Boolean));
  const skip = new Set(skipped);
  const logged = sessions.filter((s) => !s.ext && s.startedAt && s.finishedAt);
  return workouts
    .filter((w) => !isCardioType(w.type) && w.date >= since && !counted.has(w.id) && !skip.has(w.id) && w.mins >= MIN_MINS && !PASSIVE.has(w.type)
      && !logged.some((s) => w.start < s.finishedAt + PAD_MS && w.end > s.startedAt - PAD_MS))
    .sort((a, b) => b.start - a.start);
}

/** The session a counted workout becomes: no sets, its times and what Google recorded, on `day`. */
export function outsideSession(w, day, id) {
  return {
    id, day, date: w.date, sets: {}, bw: null, note: null, startedAt: w.start, finishedAt: w.end,
    ext: { src: "google", gid: w.id, type: w.type, name: w.name, mins: w.mins, ...(w.kcal ? { kcal: w.kcal } : {}), ...(w.hrAvg ? { hrAvg: w.hrAvg } : {}) },
  };
}

export const isOutside = (s) => !!s?.ext;

/** How hard, in words, for a 1-10 rating (the same scale as Google Health's own question). */
export function effortWord(n) {
  if (!(n >= 1)) return null;
  return n <= 2 ? "Very easy" : n <= 4 ? "Easy" : n <= 6 ? "Moderate" : n <= 8 ? "Hard" : n === 9 ? "Very hard" : "All out";
}

/** "21 min · 180 kcal · avg 142 bpm": what Google recorded, for a card. */
export const outsideStats = (x) => [`${x.mins} min`, x.kcal && `${x.kcal.toLocaleString()} kcal`, x.hrAvg && `avg ${x.hrAvg} bpm`].filter(Boolean).join(" · ");

/** A counted workout in a line, for the coaches: what it was, since there are no sets to read. */
export function outsideLine(s) {
  const x = s.ext;
  const bits = [`${x.mins} min`, x.kcal && `${x.kcal} kcal`, x.hrAvg && `avg heart rate ${x.hrAvg}`, s.effort && `effort ${s.effort}/10 (${effortWord(s.effort).toLowerCase()}, their own rating)`].filter(Boolean);
  return `${x.name} done outside GymBuddy and recorded on their watch (no sets or weights logged): ${bits.join(", ")}`;
}

/** "Today 1:20 PM", "Yesterday 6:05 PM", "Mon 7:10 AM": when a recorded workout started. */
export function whenRecorded(ms, now = Date.now()) {
  const d = new Date(ms), n = new Date(now);
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(n) - day(d)) / 86400_000);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const label = days <= 0 ? "Today" : days === 1 ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "short" });
  return `${label} ${time}`;
}
