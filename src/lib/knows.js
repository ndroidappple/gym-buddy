import { activeDays, isCardio, baseOf } from "../data/program.js";
import { coachFor } from "../data/coaches.js";
import { lifting, daysBetween, today as todayIso } from "./util.js";
import { addDays } from "./nutrition.js";

/* What GymBuddy knows without being told: patterns worked out here, in code, from the lifter's own
   log, shown in Settings (What GymBuddy knows) next to the head coach's notes and read by every
   coach. Nothing is stored but the lifter's "no"s: each note is worked out again from the data, so
   one that stops being true drops off on its own.

   prefs.knows = {
     declined: [{ text, at }],  program changes the lifter said no to (newest last)
     hidden: { key: "YYYY-MM-DD" },  notes the lifter deleted, kept out for HIDE_DAYS
   } */

export const HIDE_DAYS = 60;
const DECLINE_DAYS = 180; // a "no" counts for about six months
const MAX_DECLINED = 8;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekday = (d) => new Date(d + "T12:00:00").getDay();
const list = (xs) => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/* Each note: { key, text (shown and sent to the coaches), why (shown: the evidence), hint? (sent only) }. */

/* ---- Food: how completely they log, so a half-logged day isn't read as a crash diet. ---- */
const FOOD_DAYS = 28;
/** entries: the food log's entries ({ date, kcal }). targets: { kcal }. */
export function foodHabit({ entries = [], targets, today = todayIso() }) {
  if (!targets?.kcal) return null;
  const from = addDays(today, -FOOD_DAYS), to = addDays(today, -1); // today is still going
  const kcal = {};
  for (const e of entries) if (e.date >= from && e.date <= to) kcal[e.date] = (kcal[e.date] || 0) + (+e.kcal || 0);
  const logged = Object.keys(kcal);
  if (!logged.length) return null; // tracking but nothing logged at all: nothing to say yet
  const partial = logged.filter((d) => kcal[d] < targets.kcal * 0.5);
  const perWeek = Math.max(1, Math.round((logged.length / FOOD_DAYS) * 7));
  const sparse = logged.length < FOOD_DAYS * 0.6;
  const halfDays = partial.length >= 2 && partial.length / logged.length >= 0.25;
  if (!sparse && !halfDays) return null;
  const often = `${perWeek} day${perWeek === 1 ? "" : "s"} a week`;
  return {
    key: "food",
    text: sparse && halfDays ? `Logs food about ${often}, often only part of the day (last 4 weeks).`
      : sparse ? `Logs food about ${often} (last 4 weeks).`
      : `Often logs only part of the day: ${partial.length} of ${logged.length} logged days under half the calorie target (last 4 weeks).`,
    hint: "A missing or low day is most likely meals not logged, not undereating: judge intake on complete days.",
    why: `${logged.length} of ${FOOD_DAYS} days logged${partial.length ? `, ${partial.length} under ${Math.round(targets.kcal / 2)} kcal` : ""}`,
  };
}

/* ---- Schedule: the days they really train, over the last 6 weeks. ---- */
const SCHEDULE_WEEKS = 6;
export function schedule({ sessions = [], program = {}, today = todayIso() }) {
  const from = addDays(today, -SCHEDULE_WEEKS * 7);
  const recent = sessions.filter((s) => s.date >= from && s.date <= today);
  const weekOf = (d) => Math.floor(daysBetween(from, d) / 7);
  const weeks = new Set(recent.map((s) => weekOf(s.date)));
  if (recent.length < 8 || weeks.size < 3) return null;
  // A weekday counts when it was trained in at least half the weeks with any training.
  const seen = WEEKDAYS.map(() => new Set());
  for (const s of recent) seen[weekday(s.date)].add(weekOf(s.date));
  const days = [1, 2, 3, 4, 5, 6, 0].filter((d) => seen[d].size >= Math.max(2, weeks.size / 2));
  if (!days.length) return null;
  // A workout that keeps landing on the same weekday (3+ times, 60%+ of the time).
  const anchor = {}; // weekday -> the workout that lands on it
  for (const key of activeDays(program)) {
    const ds = recent.filter((s) => s.day === key).map((s) => weekday(s.date));
    if (ds.length < 3) continue;
    const top = [0, 1, 2, 3, 4, 5, 6].map((d) => [d, ds.filter((x) => x === d).length]).sort((a, b) => b[1] - a[1])[0];
    if (top[1] >= 3 && top[1] / ds.length >= 0.6 && !anchor[top[0]]) anchor[top[0]] = program[key].name;
  }
  return {
    key: "schedule",
    text: `Usually trains ${list(days.map((d) => WEEKDAYS[d] + (anchor[d] ? ` (${anchor[d]})` : "")))} (last ${SCHEDULE_WEEKS} weeks).`,
    why: `${recent.length} workouts in ${weeks.size} of the last ${SCHEDULE_WEEKS} weeks`,
  };
}

/* ---- Swaps: a planned lift they keep replacing with another for the same muscle. ---- */
/** The muscle a lift trains, finer than its coach where one coach covers two (chest and triceps). */
export function muscleOf(n) {
  const x = n.toLowerCase();
  if (/leg curl|leg extension/.test(x)) return "legs";
  if (/tricep|skull|pushdown|close-grip|dips \(upright\)|extension/.test(x)) return "triceps";
  if (/curl/.test(x)) return "biceps";
  if (/fly|pec dec|crossover/.test(x) && !/rear|reverse/.test(x)) return "chest-fly";
  return coachFor(n);
}
const SWAP_LOOK = 3; // the last 3 times each workout was done
export function swaps({ sessions = [], program = {} }) {
  const out = [];
  for (const key of activeDays(program)) {
    const planned = program[key].exercises.map((e) => e.n).filter((n) => !isCardio(n));
    const last = sessions.filter((s) => s.day === key && !s.ext).sort((a, b) => b.date.localeCompare(a.date)).slice(0, SWAP_LOOK);
    if (last.length < 2) continue;
    const counts = new Map(); // "skipped|done" -> times
    for (const s of last) {
      const done = Object.keys(s.sets).filter((n) => lifting(s.sets[n]).length && !isCardio(n));
      const extras = done.filter((n) => !planned.includes(n));
      const skipped = planned.filter((n) => !done.includes(n));
      for (const x of extras) for (const y of skipped) if (muscleOf(x) === muscleOf(y)) counts.set(`${y}|${x}`, (counts.get(`${y}|${x}`) || 0) + 1);
    }
    // Each extra lift pairs with the planned lift it replaced most often; a tie is too unclear to say.
    const byExtra = new Map();
    for (const [k, n] of counts) {
      if (n < 2) continue;
      const [y, x] = k.split("|");
      const cur = byExtra.get(x);
      if (!cur || n > cur.n) byExtra.set(x, { y, n, tie: false });
      else if (n === cur.n) cur.tie = true;
    }
    for (const [x, { y, n, tie }] of byExtra) {
      if (tie) continue;
      out.push({
        key: `swap:${key}:${baseOf(y)}:${baseOf(x)}`,
        text: `In ${program[key].name}, does ${x} instead of ${y} (${n} of the last ${last.length} times).`,
        why: `${n} of the last ${last.length} ${program[key].name} workouts`,
      });
    }
  }
  return out;
}

/* ---- Program changes they said no to. ---- */
export function declinedNotes(declined = [], today = todayIso()) {
  return declined.filter((d) => d?.text && daysBetween(d.at, today) <= DECLINE_DAYS).map((d) => ({
    key: `no:${d.text}`,
    text: `Said no to: ${d.text} (${new Date(d.at + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}).`,
    hint: "Don't suggest it again unless they ask.",
    why: "You turned this down in a chat",
    declined: d.text,
  }));
}
/** prefs.knows after a program change was turned down (lines: what it would have done). */
export function withDeclined(knows = {}, lines = [], today = todayIso()) {
  const text = lines.join("; ").slice(0, 160);
  if (!text) return knows;
  const declined = [...(knows.declined || []).filter((d) => d.text !== text), { text, at: today }].slice(-MAX_DECLINED);
  return { ...knows, declined };
}
/** prefs.knows after a program change was applied: a change they took isn't one they said no to. */
export function withApplied(knows = {}, lines = []) {
  const text = lines.join("; ").slice(0, 160);
  return knows.declined?.some((d) => d.text === text) ? { ...knows, declined: knows.declined.filter((d) => d.text !== text) } : knows;
}
/** prefs.knows after the lifter deleted a note in Settings. */
export function withForgotten(knows = {}, note, today = todayIso()) {
  if (note.declined) return { ...knows, declined: (knows.declined || []).filter((d) => d.text !== note.declined) };
  return { ...knows, hidden: { ...(knows.hidden || {}), [note.key]: today } };
}

/**
 * Everything GymBuddy has worked out, newest data in: [{ key, text, why }]. `nutrition` is
 * prefs.nutrition while food tracking is on (null when off), `entries` the food log's entries.
 */
export function learnedNotes({ sessions = [], program = {}, nutrition = null, entries = [], knows = {}, today = todayIso() }) {
  const hidden = knows.hidden || {};
  const shown = (n) => !(hidden[n.key] && daysBetween(hidden[n.key], today) < HIDE_DAYS);
  return [
    schedule({ sessions, program, today }),
    nutrition ? foodHabit({ entries, targets: nutrition.targets, today }) : null,
    ...swaps({ sessions, program }),
    ...declinedNotes(knows.declined, today),
  ].filter(Boolean).filter(shown);
}
