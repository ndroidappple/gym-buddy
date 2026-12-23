import { e1rm, lifting, weightStep, daysBetween, byDateDesc } from "./util.js";
import { RATIOS, NOVICE, BAR, FULL_BAR } from "../data/liftRatios.js";

/* A first weight for a lift never logged, so it doesn't open on two empty boxes. It comes from the most
   alike lifts in the log (data/liftRatios.js), else a light one from bodyweight. It's a guess and the app
   says so (views/Session.jsx): it leans light, one tap clears it, and from the first set on the set coach
   works from what the lifter did. Nothing is guessed for a lift the table doesn't know (their own lifts,
   Smith and plate-loaded machines), one done with bodyweight, or when the log's lifts disagree.
   Tested by scripts/test-start-weight.mjs. */

const RECENT_DAYS = 180; // older than this says little about today
const RUSTY_DAYS = 42; // the set coach's long layoff: 10% lighter
const SESSIONS = 3; // a source lift's best over its latest few workouts, so one off day doesn't count
const MAX_REPS = 20; // past this, reps say more about stamina than strength
const OVER = 1.05; // rounding may go this far over
const DISAGREE = 1.6; // sources further apart than this: something's logged differently, so no guess

/** The estimated max a lift's recent sets show ({ max, date }), its whole load for bodyweight lifts, or null. */
function shown(sessions, lift, bodyweight, date) {
  const body = RATIOS[lift][2] === "body";
  if (body && !bodyweight) return null;
  const recent = sessions.filter((s) => s.sets?.[lift]?.length && s.date <= date && daysBetween(s.date, date) <= RECENT_DAYS).sort(byDateDesc).slice(0, SESSIONS);
  const maxes = recent.flatMap((s) => lifting(s.sets[lift])).filter((s) => +s.r >= 1 && +s.r <= MAX_REPS && (body || +s.w > 0))
    .map((s) => e1rm(+s.w + (body ? bodyweight : 0), +s.r));
  return maxes.length ? { max: Math.max(...maxes) * (daysBetween(recent[0].date, date) >= RUSTY_DAYS ? 0.9 : 1), date: recent[0].date } : null;
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/**
 * A guess for `ex`'s first set ever: { w, r, from, more } or null. `from` is the lift it's based on (null:
 * bodyweight), `more` whether others like it counted too. `r` is the top of the rep range, so the set shows
 * where they are. `sessions` are the ones before today; `bodyweight` is in lb, null when it's not known.
 */
export function startingGuess(ex, sessions, { bodyweight = null, date }) {
  const t = RATIOS[ex.n];
  if (!t || t[2] === "body" || !ex.reps) return null;
  const [group, pattern, gear, ratio] = t;
  const found = Object.keys(RATIOS).filter((n) => n !== ex.n && RATIOS[n][0] === group).map((n) => {
    const s = shown(sessions, n, bodyweight, date);
    if (!s) return null;
    const [, p, g, r] = RATIOS[n];
    const alike = p === pattern, same = g === gear;
    // The less alike, the lighter the guess. Free weights carry over to each other better than to a stack.
    const keep = alike ? (same ? 0.95 : g === "stack" || gear === "stack" ? 0.85 : 0.9) : 0.8;
    return { n, date: s.date, rank: (alike ? 2 : 0) + (same ? 1 : 0), est: (s.max / r) * ratio * keep };
  }).filter(Boolean);

  let est, from = null, more = false;
  if (found.length) {
    const top = Math.max(...found.map((x) => x.rank));
    const best = found.filter((x) => x.rank === top).sort((a, b) => b.date.localeCompare(a.date));
    const ests = best.map((x) => x.est);
    if (Math.max(...ests) / Math.min(...ests) > DISAGREE) return null;
    est = median(ests); from = best[0].n; more = best.length > 1;
  } else if (bodyweight > 0) est = bodyweight * NOVICE[group] * ratio;
  else return null;

  // The weight that max gives for the top of the range, to the lift's nearest step, but never much over it.
  // Barbells load from the bar up: just under it the bar is close enough, well under it's too heavy to suggest.
  const [, hi] = ex.reps, step = weightStep(ex.n), raw = est / (1 + hi / 30), start = FULL_BAR.has(ex.n) ? BAR : 0;
  if (raw < start * 0.9) return null;
  const near = start + Math.max(0, Math.round((raw - start) / step)) * step;
  const w = near > raw * OVER && near > start ? near - step : near;
  return w > 0 ? { w, r: hi, from, more } : null;
}

/** "95 lb is a guess from your Flat DB Press." */
export const guessLine = ({ w, from, more }, fmt = String) =>
  `${fmt(w)} lb is a ${from ? `guess from ${more ? "lifts like your" : "your"} ${from}` : "light guess from your bodyweight"}.`;
