import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from "react";
import { ChevronLeft, Check, Plus, Minus, Trash2, Bell, BellOff, Play, History } from "lucide-react";
import { BorderBeam } from "border-beam";
import { fmtSet, plural, uid, e1rm, fmtW, today, shortDate, mmss, byDateDesc, priorSessions, allTimeBest, bestSet, vibrate, readyToIncrease, nextGoal, workingSet, fmtGoal, weightStep, bodyweightSeries, daysBetween, setChange, lifting, num } from "../lib/util.js";
import { readiness, lowLine } from "../lib/recovery.js";
import { primeAudio, chime } from "../lib/sound.js";
import { celebrate } from "../lib/confetti.js";
import { restAlertState, scheduleRestAlert, cancelRestAlert, enableRestAlerts, declineRestAlerts, warmRestAlerts } from "../lib/restAlerts.js";
import { Sheet, ConfirmSheet } from "../components/ui.jsx";
import ExercisePicker from "../components/ExercisePicker.jsx";
import Coach, { MOODS } from "../components/Coach.jsx";
import CoachChat from "../components/CoachChat.jsx";
import { useReducedMotion, usePresence, collapse, reducedMotion, rollField, EXIT_EASE } from "../lib/motion.js";
import Roll from "../components/Roll.jsx";
import { useTheme } from "../lib/theme.js";
import { MessageCircle } from "lucide-react";
import { nextSetAdvice, openingAdvice } from "../lib/setCoach.js";
import { missLog, lighterOffer, sinceLighter, missLine } from "../lib/missRule.js";
import { startingGuess, guessLine } from "../lib/startWeight.js";
import { checkRange } from "../lib/repRange.js";
import { anchorOf, doInstead, swapsFor } from "../lib/busy.js";
import { loadParts, partsIn, learnK, adjustedSeries } from "../lib/fatigue.js";
import { placeIn, placeToday, placeText, ordinal } from "../lib/liftOrder.js";
import BusySheet from "../components/BusySheet.jsx";
import { COACHES, coachFor } from "../data/coaches.js";
import { isCardio, specLine, allDays, capRest, variantsOf, dayName } from "../data/program.js";
import LiftHistory from "../components/LiftHistory.jsx";
import { href } from "../lib/router.js";

const hasVal = (v) => v !== "" && v != null;
/** The rest alert's text: the next set of the lift just done, with the numbers in its row now, or what the
    timer says (the next lift, or just time for the next set). */
function restAlertBody(timer, grid) {
  if (!timer.lift) return timer.alert || "Time for your next set.";
  const rows = grid[timer.lift] || [];
  const nx = rows.findIndex((r, j) => j > timer.after && !r.done);
  const row = rows[nx >= 0 ? nx : rows.findIndex((r) => !r.done)];
  if (!row) return "Time for your next set.";
  const val = (v, f) => (hasVal(v) && Number.isFinite(f(v)) ? f(v) : null);
  const w = val(row.w, parseFloat), r = val(row.r, (v) => parseInt(v));
  const numbers = w != null && r != null ? ` ${fmtW(w)} × ${r}` : r != null ? ` × ${r}` : "";
  return `Next: ${timer.lift}${numbers}`;
}
/** The guess a lift opens on (lib/startWeight.js), until a set is logged or the lifter types their own numbers. */
const openGuess = (rows) => (rows[0]?.guess && !rows.some((r) => r.done || r.touched) ? rows[0].guess : null);
// A draft untouched this long is a new workout when lifting picks back up (a set tapped days ago isn't when it started).
const RESUME_GAP = 12 * 3600e3;

/** `preview`: the same screen, read-only, opened from Today's card to look through the lifts before
    starting. Lifts open and the coach can be asked, but nothing logs or saves until Start. */
export default function Session({ day, existing, draft, preview, sessions, program, weighins, prefs, go, back, notify, onSaveDraft, onDiscardDraft, onFinish, onUpdate, onDelete, onProgramChange, nutrition, head, coachNotes, coachLearned, knowsOps, recovery }) {
  const dayProgram = program[day];
  const dayLabel = dayName(program, day);
  const [extras, setExtras] = useState(() => draft?.extras || []);
  const [skipped, setSkipped] = useState(() => draft?.skipped || []);
  // Machine busy: lifts put off until later (shown last), and lifts swapped for another today ({ orig: swap }).
  const [later, setLater] = useState(() => draft?.later || []);
  const [swaps, setSwaps] = useState(() => draft?.swaps || {});
  // Barbell or Smith (see VARIANTS): the variant picked today for a lift that has them, { programName: pickedName }.
  const [variant, setVariant] = useState(() => draft?.variant || {});
  // Lighter weights taken today after repeated misses (lib/missRule.js): lift -> { misses, from, to, r, rows },
  // rows being the sets as they were, for Undo.
  const [lighter, setLighter] = useState(() => draft?.lighter || {});
  const [history, setHistory] = useState(null); // the lift whose history sheet is open
  // The order lifts were actually done in: [{ n, at }] as each lift's first set is logged.
  const [order, setOrder] = useState(() => draft?.order || existing?.order || []);
  const [busy, setBusy] = useState(null); // the lift whose machine is taken, while its sheet is open
  const [date, setDate] = useState(existing?.date || draft?.date || today());
  // A short or under-recovered night (Google Health, lib/recovery.js): today's numbers match last time
  // instead of chasing a PR. Only for a workout being done now, and never over the lifter's own picks.
  const night = !existing && prefs.googleHealth?.on ? readiness(recovery, date) : null;
  const easy = night?.low ? lowLine(night) : null;
  const [bw, setBw] = useState(existing?.bw != null ? String(existing.bw) : draft?.bw ?? "");
  const [note, setNote] = useState(existing?.note || draft?.note || "");
  const [startedAt, setStartedAt] = useState(existing?.startedAt || draft?.startedAt || null);
  // The session is dated the day lifting started (its first set), unless the lifter set the date in Session details.
  const [datePicked, setDatePicked] = useState(!!draft?.datePicked);
  const restart = useRef(!!draft?.restart || (!!draft?.updatedAt && Date.now() - draft.updatedAt > RESUME_GAP));
  const markStart = () => {
    if (existing || (startedAt && !restart.current)) return;
    restart.current = false;
    setStartedAt(Date.now());
    if (!datePicked) setDate(today());
  };
  const [timer, setTimer] = useState(() => (!preview && draft?.timer?.endsAt > Date.now() ? draft.timer : null));
  const [sheet, setSheet] = useState(null); // "picker" | "details" | "delete"
  const [restOpen, setRestOpen] = useState(false); // the rest timer full screen
  const [chat, setChat] = useState(null); // {coach, exercise} being asked
  const [flash, setFlash] = useState(null); // {ex, i} — the set that was just logged
  const [reaction, setReaction] = useState(null); // {ex, mood} — the coach's brief reaction to a logged set
  // The coach's call after each logged set, per lift: { w, r, line, kind } (see lib/setCoach.js).
  const [advice, setAdvice] = useState(() => draft?.advice || {});
  const [editing, setEditing] = useState(false); // numbers being adjusted on the active set
  const reactionTimer = useRef(null);
  useEffect(() => () => clearTimeout(reactionTimer.current), []);

  /* Re-render when rest ends so the coach wakes from "recovering". */
  const [, setTick] = useState(0);
  useEffect(() => {
    const ms = timer ? timer.endsAt - Date.now() : 0;
    if (ms <= 0) return;
    const h = setTimeout(() => setTick((x) => x + 1), ms + 50);
    return () => clearTimeout(h);
  }, [timer]);
  const resting = !!timer && timer.endsAt > Date.now();

  /* The moment this session sits at, for "what came before". */
  const here = useMemo(() => ({ id: existing?.id || "new", date, finishedAt: existing?.finishedAt || Date.now() }), [existing, date]);
  const before = useMemo(() => priorSessions(sessions, here).sort(byDateDesc), [sessions, here]);
  const lastFor = useCallback((lift) => before.find((s) => s.sets[lift]?.length) || null, [before]);
  /** This lift's sets from earlier sessions, newest first (for the coach's read on fatigue and form). */
  const historyFor = useCallback((lift) => before.filter((s) => s.sets[lift]?.length).map((s) => s.sets[lift]), [before]);
  /** This lift's past workouts for the miss rule, with the nights before them when Google Health is on. */
  const missLogFor = (lift) => missLog(before, lift, prefs.googleHealth?.on ? recovery : null);
  /** Fatigue for a lift: what's been done before it today, how it's been done before, this lifter's rate. */
  const fatigueFor = (lift) => {
    // Lifts started before this one (all logged lifts, if this one hasn't started yet).
    const mine = order.findIndex((o) => o.n === lift);
    const earlier = (mine >= 0 ? order.slice(0, mine) : order).map((o) => o.n)
      .map((n) => ({ n, sets: (grid[n] || []).filter((r) => r.done && hasVal(r.w) && hasVal(r.r)).map((r) => ({ w: +r.w, r: +r.r })) }));
    const past = before.filter((s) => s.sets[lift]?.length);
    const k = learnK(past, lift);
    const fresh = adjustedSeries(past, lift, k);
    const now = loadParts(earlier, lift), then = past.map((s) => partsIn(s, lift));
    return { now: now.load, nowSets: now.sets, past: then.map((x) => x.load), pastSets: then.map((x) => x.sets), k, best: fresh.length ? Math.max(...fresh.map((x) => x.fresh)) : 0 };
  };
  // Bodyweight counts in the load for pull-ups and dips: today's entry, else the latest on record.
  const knownBw = useMemo(() => (bw !== "" && +bw > 0 ? +bw : bodyweightSeries(sessions, weighins).at(-1)?.bw || null), [bw, sessions, weighins]);
  const bodyweight = knownBw || 180;

  /* A lift with variants is logged as the one picked today; before it's picked, the one this session
     already holds (editing a past workout), else the one done most recently, else the program's. */
  const variantFor = useCallback((n) => {
    const group = variantsOf(n);
    if (!group) return n;
    if (variant[n]) return variant[n];
    const inExisting = group.find((v) => existing?.sets?.[v.n]);
    if (inExisting) return inExisting.n;
    const recent = before.find((s) => group.some((v) => s.sets[v.n]?.length));
    return recent ? group.find((v) => recent.sets[v.n]?.length).n : n;
  }, [variant, existing, before]);

  const exercises = useMemo(() => {
    const planned = dayProgram.exercises.map((e) => {
      const group = variantsOf(e.n);
      if (!group) return e;
      const n = variantFor(e.n);
      return { ...e, n, variants: group, slot: e.n };
    });
    const list = [...planned, ...extras.map((e) => ({ ...e, today: true }))];
    const known = new Set(list.map((e) => e.n));
    Object.keys(existing?.sets || {}).forEach((n) => {
      if (!known.has(n)) list.push({ n, sets: existing.sets[n].length, reps: [8, 12], rest: 90, cue: "", orphan: true });
    });
    return list;
  }, [dayProgram, extras, existing, variantFor]);

  const buildRows = useCallback((ex) => {
    const prev = existing?.sets?.[ex.n];
    if (isCardio(ex.n)) {
      if (prev) return prev.map((s) => ({ min: String(s.min ?? ""), mi: s.mi != null ? String(s.mi) : "", done: true, saved: true, t: s.t }));
      const ref = lastFor(ex.n)?.sets[ex.n] || [];
      return Array.from({ length: Math.max(1, ex.sets) }, (_, i) => ({
        min: String(ref[i]?.min ?? ex.reps[0]), mi: ref[i]?.mi != null ? String(ref[i].mi) : "", done: false,
      }));
    }
    if (prev) return prev.map((s) => ({ w: String(s.w), r: String(s.r), rir: s.rir != null ? String(s.rir) : "", done: true, saved: true, t: s.t, hr: s.hr, hrRest: s.hrRest }));
    const ref = lastFor(ex.n)?.sets[ex.n] || [];
    // A weight the lifter took from their coach's walkthrough: every set starts there, at the bottom of the
    // range (what the coach asks for after a jump), so hitting it is still one tap.
    const floor = String(ex.reps[0]);
    if (ex.next?.w) return Array.from({ length: Math.max(1, ex.sets) }, () => ({ w: String(ex.next.w), r: floor, rir: "", done: false, asked: { w: ex.next.w, r: ex.reps[0] } }));
    // Never logged: a marked guess from lifts like it, until the first set says where they are.
    const guess = existing || ref.length ? null : startingGuess(ex, before, { bodyweight: knownBw, date });
    if (guess) return Array.from({ length: Math.max(1, ex.sets) }, () => ({ w: String(guess.w), r: String(guess.r), rir: "", done: false, asked: null, guess }));
    // Earned a weight increase last time: every set starts at the new weight, at the bottom of the range.
    const bump = easy ? null : readyToIncrease(ex, ref);
    if (bump) return Array.from({ length: ex.sets }, () => ({ w: String(bump.to), r: floor, rir: "", done: false, asked: { w: bump.to, r: ex.reps[0] } }));
    const count = Math.max(ex.sets, ref.length);
    const lastW = ref.length ? String(ref[ref.length - 1].w) : "";
    // Last time's numbers, with the goal (see nextGoal) filled into its set: logging as-is makes progress.
    const goal = easy ? null : nextGoal(ex, ref);
    // A set lighter than the working weight that already reached the top of the range is too light to
    // grow from: it comes up to the working weight, at the reps done there.
    const work = easy ? null : workingSet(ex, ref);
    return Array.from({ length: count }, (_, i) => {
      const s = ref[i];
      const light = work && s && +s.w < +work.w && s.r >= ex.reps[1];
      const w = goal && i === goal.idx ? String(goal.w) : light ? String(work.w) : s ? String(s.w) : lastW;
      const r = goal && i === goal.idx ? String(goal.r) : light ? String(work.r) : s ? String(s.r) : "";
      return { w, r, rir: "", done: false, asked: w !== "" && r !== "" ? { w: +w, r: +r } : null };
    });
  }, [existing, lastFor, easy, before, knownBw, date]);

  const [grid, setGrid] = useState(() => {
    const g = {};
    exercises.forEach((ex) => { g[ex.n] = draft?.grid?.[ex.n] || buildRows(ex); });
    return g;
  });

  useEffect(() => {
    setGrid((g) => {
      if (exercises.every((ex) => g[ex.n])) return g;
      const next = { ...g };
      exercises.forEach((ex) => { next[ex.n] ||= buildRows(ex); });
      return next;
    });
  }, [exercises, buildRows]);

  // Lifts put off for a busy machine come after the rest, in the order they were put off.
  // A swap stands where the lift it replaced was.
  const ordered = useMemo(() => {
    const base = [];
    for (const e of exercises.filter((x) => !x.swappedFor)) {
      base.push(e);
      const sw = exercises.find((x) => x.swappedFor === e.n);
      if (sw) base.push(sw);
    }
    for (const e of exercises) if (e.swappedFor && !base.includes(e)) base.push(e);
    return [...base.filter((e) => !later.includes(e.n)), ...later.map((n) => base.find((e) => e.n === n)).filter(Boolean)];
  }, [exercises, later]);
  const anchor = useMemo(() => anchorOf(dayProgram.exercises), [dayProgram]);
  /** The next lift to open after `n`: the next one still to do in the working order. */
  const nextAfter = (n) => { const i = ordered.findIndex((e) => e.n === n); return [...ordered.slice(i + 1), ...ordered.slice(0, i)].find((e) => e.n !== n && isPending(e.n)) || null; };
  const isPending = (n) => !skipped.includes(n) && (grid[n] || []).some((r) => !r.done);
  const [focus, setFocus] = useState(() => (existing ? null : exercises.find((e) => isPending(e.n))?.n ?? null));
  /** The coach's plan before a lift's first set (last time, today's goal, warm-ups, fatigue), or null. */
  const openingFor = (ex, rows) => {
    if (existing || isCardio(ex.n) || rows.some((r) => r.done)) return null;
    if (openGuess(rows)) return { line: "Set 1 finds your weight. Stop about 2 reps short of failure and I'll adjust from there.", guess: true };
    const last = lastFor(ex.n);
    // A cardio warm-up doesn't count: the first lift after it still gets its warm-up sets.
    const firstLift = !Object.entries(grid).some(([n, rs]) => n !== ex.n && !isCardio(n) && rs.some((r) => r.done));
    return openingAdvice({ ex, history: historyFor(ex.n), firstLift, daysSince: last ? daysBetween(last.date, date) : null, fatigue: sinceLighterOnly(ex, fatigueFor(ex.n)), easy, lighter: lighter[ex.n] || null });
  };
  /** Once a weight has come down for misses, only the workouts since then set today's target. */
  const sinceLighterOnly = (ex, fat) => {
    const n = sinceLighter(ex, missLogFor(ex.n));
    return n ? { ...fat, past: fat.past.slice(0, n), pastSets: fat.pastSets.slice(0, n) } : fat;
  };
  /** The lighter weight to offer before a lift's first set, or null. Not on a day that already asks for
      less (a short night, 3+ weeks off), nor over a weight from the coach's walkthrough. */
  const offerFor = (ex, rows) => {
    if (existing || preview || easy || ex.next?.w || lighter[ex.n] || rows.some((r) => r.done)) return null;
    const last = lastFor(ex.n);
    return last && daysBetween(last.date, date) < 21 ? lighterOffer(ex, missLogFor(ex.n), { bodyweight }) : null;
  };
  const takeLighter = (ex, offer) => {
    const rows = grid[ex.n];
    setLighter((l) => ({ ...l, [ex.n]: { ...offer, rows } }));
    setGrid((g) => ({ ...g, [ex.n]: g[ex.n].map((r) => ({ ...r, w: String(offer.to), r: String(offer.r), touched: false, asked: { w: offer.to, r: offer.r } })) }));
  };
  const clearGuess = (ex) => setGrid((g) => ({ ...g, [ex.n]: g[ex.n].map(({ guess, ...r }) => (r.done ? r : { ...r, w: "", r: "" })) })); // eslint-disable-line no-unused-vars
  const undoLighter = (ex) => {
    const { rows } = lighter[ex.n];
    setGrid((g) => ({ ...g, [ex.n]: rows }));
    setLighter(({ [ex.n]: _, ...rest }) => rest);
  };
  // When a lift opens, its first set takes the coach's opening numbers (which count today's fatigue),
  // unless the lifter already typed their own.
  useEffect(() => {
    const ex = focus && exercises.find((e) => e.n === focus);
    if (!ex) return;
    const o = openingFor(ex, grid[ex.n] || []);
    const first = (grid[ex.n] || [])[0];
    if (!o || o.guess || !first || first.touched || (first.asked && +first.asked.w === o.w && +first.asked.r === o.r)) return;
    setGrid((g) => ({ ...g, [ex.n]: g[ex.n].map((r, j) => (j === 0 ? { ...r, w: String(o.w), r: String(o.r), asked: { w: o.w, r: o.r } } : r)) }));
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const [activeIdx, setActiveIdx] = useState(null);
  // Remember which card just closed so it can animate shut, then glide the newly opened card into view.
  const prevFocus = useRef(focus);
  const closed = useRef(null);
  if (prevFocus.current !== focus) { closed.current = prevFocus.current; prevFocus.current = focus; }
  const reducedMotion = useReducedMotion();
  useEffect(() => {
    if (!focus) return;
    const id = requestAnimationFrame(() => {
      const el = document.querySelector("section.ex");
      if (!el) return;
      // Where the card sits once its opening animation settles: offsets ignore the transform it starts
      // with (lower and smaller), which would otherwise leave it tucked under the header.
      let y = 0;
      for (let n = el; n; n = n.offsetParent) y += n.offsetTop;
      const head = document.querySelector(".sticky")?.offsetHeight ?? 0;
      const top = y - scrollY;
      // Only move the page when the card starts under the header or runs well past the fold.
      if (top < head || top + el.offsetHeight > innerHeight * 0.95) scrollTo({ top: y - head - 10, behavior: reducedMotion ? "auto" : "smooth" });
    });
    return () => cancelAnimationFrame(id);
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  // Once rest starts (after the card has moved, if a new lift opened), the set to log and its Log
  // button come up clear of the rest dock instead of sitting under it.
  useEffect(() => {
    if (!timer?.id || existing) return;
    const t = setTimeout(() => revealActiveSet(!reducedMotion), 420);
    return () => clearTimeout(t);
  }, [timer?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = exercises.filter((e) => !skipped.includes(e.n));
  const totalSlots = active.reduce((a, e) => a + (grid[e.n]?.length || 0), 0);
  const doneSlots = active.reduce((a, e) => a + (grid[e.n]?.filter((r) => r.done).length || 0), 0);
  const allDone = !existing && totalSlots > 0 && doneSlots === totalSlots;
  // What's docked at the bottom, kept a moment after it goes so it can slide away.
  const [restShown, restLeaving] = usePresence(!allDone && timer);
  const [finishShown, finishLeaving] = usePresence(allDone && doneSlots);

  const dirty = useMemo(() =>
    bw !== "" || note.trim() !== "" || extras.length > 0 || skipped.length > 0 || Object.keys(lighter).length > 0 ||
    Object.values(grid).some((rows) => rows.some((r) => r.done)),
  [grid, bw, note, extras, skipped, lighter]);

  const collectSets = useCallback(() => {
    const sets = {};
    Object.entries(grid).forEach(([n, rows]) => {
      if (skipped.includes(n)) return;
      if (isCardio(n)) {
        const entries = rows.filter((r) => (r.done || r.saved) && hasVal(r.min)).map((r) => ({
          min: parseFloat(r.min) || 0, ...(hasVal(r.mi) ? { mi: parseFloat(r.mi) || 0 } : {}), ...(r.t ? { t: r.t } : {}),
        }));
        if (entries.length) sets[n] = entries;
        return;
      }
      const valid = rows.filter((r) => (r.done || r.saved) && hasVal(r.w) && hasVal(r.r)).map((r) => ({
        w: parseFloat(r.w) || 0, r: parseInt(r.r) || 0,
        ...(hasVal(r.rir) ? { rir: parseFloat(r.rir) } : {}),
        // When it was done, so the watch's heart rate can be matched to it, and its peak and recovery once known.
        ...(r.t ? { t: r.t } : {}), ...(r.hr ? { hr: r.hr } : {}), ...(r.hrRest ? { hrRest: r.hrRest } : {}),
      }));
      if (valid.length) sets[n] = valid;
    });
    return sets;
  }, [grid, skipped]);

  /* ── autosave: drafts for new sessions, straight write-back for edits ── */
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; }
    if (preview || (!existing && !dirty)) return;
    const t = setTimeout(() => {
      if (existing) {
        const sets = collectSets();
        if (Object.keys(sets).length) onUpdate({ ...existing, date, bw: bw !== "" ? parseFloat(bw) : null, note: note.trim() || null, sets });
      } else {
        onSaveDraft(day, { grid, date, datePicked, restart: restart.current, bw, note, extras, skipped, timer, startedAt, advice, later, swaps, order, variant, lighter });
      }
    }, 500);
    return () => clearTimeout(t);
  }, [grid, date, datePicked, bw, note, extras, skipped, timer, startedAt, advice, later, swaps, order, variant, lighter]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── rest alerts: a push when rest is over, sent by the server so it arrives with the phone locked ──
     Scheduled when rest starts, moved by +15/−15, cancelled by Skip, Finish or Discard, and not sent
     after the last set. `alertSet` drives the dock's bell: true set, false couldn't (offline). */
  const [alerts, setAlerts] = useState(restAlertState);
  const [alertSet, setAlertSet] = useState(null);
  const alertPending = useRef(false);
  // The alert's text: the next set as it stands in the grid now (the coach's numbers, or the lifter's own
  // once they've changed them), so it says what they'll actually lift.
  const alertBody = timer ? restAlertBody(timer, grid) : null;
  const sentAlert = useRef(null); // { endsAt, body } last scheduled
  useEffect(() => {
    if (existing) return;
    const ms = timer ? timer.endsAt - Date.now() : 0;
    if (ms <= 0 || allDone || alerts !== "on") {
      if (alertPending.current) cancelRestAlert();
      alertPending.current = false;
      sentAlert.current = null;
      setAlertSet(null);
      return;
    }
    const was = sentAlert.current;
    const sameRest = was?.endsAt === timer.endsAt;
    if (sameRest && was.body === alertBody) return;
    // Only the text changed: wait for the typing to settle, and leave it be in the last seconds, when the
    // alert has been handed to the chime on screen (RestDock) and scheduling again would bring it back.
    if (sameRest && ms < 6000) return;
    let alive = true;
    const send = () => {
      sentAlert.current = { endsAt: timer.endsAt, body: alertBody };
      alertPending.current = true;
      scheduleRestAlert({ seconds: (timer.endsAt - Date.now()) / 1000, title: "Rest over", body: alertBody, url: "/" + location.hash })
        .then((ok) => { if (alive) setAlertSet(ok); });
    };
    const t = sameRest ? setTimeout(send, 800) : (send(), null);
    return () => { alive = false; clearTimeout(t); };
  }, [timer?.endsAt, allDone, alerts, alertBody]); // eslint-disable-line react-hooks/exhaustive-deps
  const [askAlerts, setAskAlerts] = useState(false); // the one-time "turn on rest alerts?" card
  const [askShown, askLeaving] = usePresence(askAlerts && !!timer && !allDone);
  useEffect(() => { if (timer && alerts === "ask" && !existing) { setAskAlerts(true); warmRestAlerts().catch(() => {}); } }, [timer, alerts, existing]);
  const turnOnAlerts = async () => {
    try {
      const s = await enableRestAlerts();
      setAlerts(s);
      if (s === "on") notify("Rest alerts on. Using a Focus? Allow GymBuddy in it.");
    } catch {
      notify("Couldn't turn on rest alerts. Check your connection, then try in Settings.");
    }
    setAskAlerts(false);
  };
  const skipAlerts = () => { declineRestAlerts(); setAlerts("off"); setAskAlerts(false); };
  // Escape answers "Not now", like closing any other dialog (a sheet open over it answers Escape first).
  useEffect(() => {
    if (!askAlerts) return;
    const onKey = (e) => { if (e.key === "Escape" && !document.querySelector(".sheet-wrap")) skipAlerts(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [askAlerts]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── keep the screen awake while training ── */
  useEffect(() => {
    if (preview) return;
    let lock = null;
    const req = async () => { try { lock = await navigator.wakeLock?.request("screen"); } catch {} };
    const onVis = () => { if (document.visibilityState === "visible") req(); };
    req();
    document.addEventListener("visibilitychange", onVis);
    return () => { document.removeEventListener("visibilitychange", onVis); lock?.release?.().catch(() => {}); };
  }, []);

  /* ── editing ── */
  const setRow = (n, i, patch) => setGrid((g) => {
    const rows = [...g[n]];
    rows[i] = { ...rows[i], ...patch };
    return { ...g, [n]: rows };
  });

  /** The set to beat for a PR: the best est. max from earlier workouts and today's other sets, or null. */
  const prSoFar = (n, exceptIdx) => {
    const todays = (grid[n] || []).filter((r, j) => j !== exceptIdx && r.done && hasVal(r.w) && hasVal(r.r)).map((r) => ({ w: +r.w, r: +r.r }));
    return bestSet([...before.flatMap((s) => s.sets[n] || []), ...todays]);
  };
  const bestSoFar = (n, exceptIdx) => {
    const b = prSoFar(n, exceptIdx);
    return b ? e1rm(b.w, b.r) : 0;
  };

  /* Cardio: no rest timer and no PRs; the coach cheers if you went longer or further than last time. */
  const logCardio = (ex, i) => {
    const row = grid[ex.n][i];
    if (!hasVal(row.min)) return;
    primeAudio();
    const beat = setChange({ min: +row.min, mi: hasVal(row.mi) ? +row.mi : null }, lastFor(ex.n)?.sets[ex.n]?.[i])?.dir > 0;
    setGrid((g) => { const rows = [...g[ex.n]]; rows[i] = { ...rows[i], done: true, ...(existing ? {} : { t: Date.now() }) }; return { ...g, [ex.n]: rows }; });
    markStart();
    setFlash({ ex: ex.n, i });
    vibrate(20);
    setActiveIdx(null);
    setEditing(false);
    setReaction({ ex: ex.n, mood: beat ? "proud" : "hyped" });
    clearTimeout(reactionTimer.current);
    reactionTimer.current = setTimeout(() => setReaction(null), 2400);
    if (!grid[ex.n].some((r, j) => j !== i && !r.done)) setFocus(nextAfter(ex.n)?.n ?? null);
  };

  const noteOrder = (n) => setOrder((o) => (o.some((x) => x.n === n) ? o : [...o, { n, at: Date.now() }]));
  const logSet = (ex, i) => {
    if (!existing) noteOrder(ex.n);
    if (isCardio(ex.n)) { logCardio(ex, i); return; }
    const row = grid[ex.n][i];
    if (!hasVal(row.w) || !hasVal(row.r)) return;
    primeAudio();
    const score = e1rm(parseFloat(row.w) || 0, parseInt(row.r) || 0);
    const prevBest = bestSoFar(ex.n, i);
    const pr = prevBest > 0 && score > prevBest + 0.05;
    const lastSets = lastFor(ex.n)?.sets[ex.n];
    // Down on the same set last time (the "▼" the row will show): the coach encourages.
    const below = !pr && setChange({ w: +row.w, r: +row.r }, lastSets?.[i])?.dir < 0;

    // The coach reads the set (vs what was asked, earlier sets today, and history) and calls the next one.
    const doneToday = grid[ex.n].map((r, j) => (j === i ? r : r.done ? r : null)).filter((r) => r && hasVal(r.w) && hasVal(r.r))
      .map((r) => ({ w: +r.w, r: +r.r, rir: hasVal(r.rir) ? +r.rir : null }));
    const left = grid[ex.n].filter((r, j) => j !== i && !r.done).length;
    const fat = existing ? null : fatigueFor(ex.n);
    const call = existing ? null : nextSetAdvice({ ex, done: doneToday, asked: row.asked, left, history: historyFor(ex.n), best: fat.best || allTimeBest(before, ex.n), pr, bodyweight, load: fat.now, loadSets: fat.nowSets, k: fat.k, lighter: !!lighter[ex.n] });
    if (call) setAdvice((a) => ({ ...a, [ex.n]: call }));

    setGrid((g) => {
      const rows = [...g[ex.n]];
      rows[i] = { ...rows[i], done: true, pr, ...(existing ? {} : { t: Date.now() }) };
      const nx = rows.findIndex((r, j) => j > i && !r.done);
      // The next set takes the coach's numbers, unless the lifter already typed their own.
      if (nx >= 0 && call?.w != null && !rows[nx].touched) rows[nx] = { ...rows[nx], w: String(call.w), r: String(call.r), asked: { w: call.w, r: call.r } };
      else if (nx >= 0 && !hasVal(rows[nx].w)) rows[nx] = { ...rows[nx], w: row.w };
      return { ...g, [ex.n]: rows };
    });
    // Finishing the planned sets with the first at the top of the range (the rest holding up) earns more weight.
    const doneNow = grid[ex.n].map((r, j) => (j === i ? { ...r, done: true } : r)).filter((r) => r.done && hasVal(r.w) && hasVal(r.r));
    const earned = doneNow.length >= ex.sets && readyToIncrease(ex, doneNow.map((r) => ({ w: +r.w, r: +r.r })));
    if (earned && !call) notify(`${ex.n}: ${earned.line} at ${fmtW(earned.from)}. Go up to ${fmtW(earned.to)} lb next time.`); // the coach's wrap-up says it otherwise
    markStart();
    setFlash({ ex: ex.n, i });
    vibrate(pr ? [40, 60, 40, 60, 80] : 20);
    if (pr && !existing) celebrate(); // live, not when fixing up a past workout
    // What the lock-screen alert says when this rest is over: the next set of this lift (its numbers read
    // from the grid when it's scheduled, so changing them during rest changes the alert), or the next lift.
    const more = grid[ex.n].some((r, j) => j !== i && !r.done);
    const upNext = more ? null : nextAfter(ex.n)?.n;
    const alert = more ? null : upNext ? `Next up: ${upNext}` : "Time for your next set.";
    const rest = capRest(ex.n, ex.rest);
    setTimer({ id: Date.now(), endsAt: Date.now() + rest * 1000, total: rest, coach: coachFor(ex.n), alert, ...(more ? { lift: ex.n, after: i } : {}) });
    setActiveIdx(null);
    setEditing(false);
    // The coach reacts first, then settles into recovering while the rest timer runs.
    const mood = pr ? "pr" : below ? "encourage" : "hyped";
    setReaction({ ex: ex.n, mood });
    clearTimeout(reactionTimer.current);
    reactionTimer.current = setTimeout(() => setReaction(null), pr ? 3200 : below ? 3000 : 2200);

    const stillPending = grid[ex.n].some((r, j) => j !== i && !r.done);
    if (!stillPending) setFocus(nextAfter(ex.n)?.n ?? null);
  };

  const reopen = (n, i) => {
    setRow(n, i, { done: false, pr: false });
    setAdvice((a) => { const c = { ...a }; delete c[n]; return c; }); // re-read once it's logged again
    setFocus(n);
    setActiveIdx(i);
  };

  const addSet = (n) => {
    setGrid((g) => {
      const rows = g[n];
      const last = rows[rows.length - 1];
      const row = isCardio(n) ? { min: last?.min ?? "", mi: "", done: false } : { w: last?.w ?? "", r: last?.r ?? "", rir: "", done: false };
      return { ...g, [n]: [...rows, row] };
    });
    setFocus(n);
    setActiveIdx(grid[n].length);
  };

  const removeSet = (n, i) => {
    const snapshot = grid[n];
    setGrid((g) => ({ ...g, [n]: g[n].filter((_, j) => j !== i) }));
    setActiveIdx(null);
    notify(`Set ${i + 1} removed`, () => setGrid((g) => ({ ...g, [n]: snapshot })));
  };

  const skip = (n) => {
    setSkipped((s) => [...s, n]);
    setFocus(nextAfter(n)?.n ?? null);
    notify(`Skipped ${n} for today`, () => { setSkipped((s) => s.filter((x) => x !== n)); setFocus(n); });
  };

  /* ── machine busy ── */
  const putOff = (n) => setLater((l) => [...l.filter((x) => x !== n), n]);
  const busyDoNow = (n, other) => { putOff(n); setBusy(null); setFocus(other); setActiveIdx(null); notify(`${n} moved to later. Back to it when the machine frees up.`); };
  const busyLater = (n) => {
    putOff(n); setBusy(null);
    const pending = ordered.filter((e) => e.n !== n && isPending(e.n)).map((e) => e.n);
    setFocus(doInstead(n, pending, anchor)[0]?.n ?? null);
    setActiveIdx(null);
  };
  // Swap for today: the stand-in takes the lift's sets, reps and rest; the original sits out today.
  const busySwap = (n, sw) => {
    const orig = exercises.find((e) => e.n === n);
    setExtras((xs) => [...xs, { ...sw, sets: orig.sets, reps: orig.reps, rest: orig.rest, swappedFor: n }]);
    setSkipped((s) => [...s.filter((x) => x !== n), n]);
    setSwaps((s) => ({ ...s, [n]: sw.n }));
    setBusy(null); setFocus(sw.n); setActiveIdx(null);
    notify(`${sw.n} instead of ${n} today`, () => {
      setExtras((xs) => xs.filter((e) => e.n !== sw.n)); setSkipped((s) => s.filter((x) => x !== n));
      setSwaps((s) => { const c = { ...s }; delete c[n]; return c; }); setFocus(n);
    });
  };

  const removeExtra = (n) => {
    const ex = extras.find((e) => e.n === n);
    const rows = grid[n];
    setExtras((xs) => xs.filter((e) => e.n !== n));
    setGrid((g) => { const c = { ...g }; delete c[n]; return c; });
    setFocus(null);
    notify(`${n} removed`, () => { setExtras((xs) => [...xs, ex]); setGrid((g) => ({ ...g, [n]: rows })); });
  };

  /* Barbell ↔ Smith on the card. Sets already logged were done on the one picked now, so they move
     with it; the sets still to do start from that variant's own last time. */
  const pickVariant = (ex, to) => {
    if (to === ex.n) return;
    const from = ex.n;
    const fresh = buildRows({ ...ex, n: to });
    const rows = grid[from] || [];
    // With nothing logged on it before, the sets to do start at the weight just used (as after any logged set).
    const lastW = [...rows].reverse().find((r) => r.done && hasVal(r.w))?.w;
    const moved = [...rows.map((r, i) => (r.done ? r : fresh[i] || { ...r, w: "", r: "", asked: null, touched: false })), ...fresh.slice(rows.length)]
      .map((r) => (!r.done && !hasVal(r.w) && lastW ? { ...r, w: lastW } : r));
    const rename = (n) => (n === from ? to : n);
    setGrid((g) => { const c = { ...g, [to]: moved }; delete c[from]; return c; });
    setVariant((v) => ({ ...v, [ex.slot]: to }));
    setAdvice((a) => { const c = { ...a }; delete c[from]; return c; });
    setLighter((l) => { const c = { ...l }; delete c[from]; return c; }); // it was for the other one's weight
    setOrder((o) => o.map((x) => ({ ...x, n: rename(x.n) })));
    setLater((l) => l.map(rename));
    setSkipped((sk) => sk.map(rename));
    setFocus(to);
    setActiveIdx(null);
  };

  const finish = () => {
    const sets = collectSets();
    if (!Object.keys(sets).length) return;
    cancelRestAlert();
    // The order lifts were done in, and any swaps, travel with the session (for fair comparisons later).
    const done = order.filter((o) => sets[o.n]);
    onFinish({ id: uid(), day, date, bw: bw !== "" ? parseFloat(bw) : null, note: note.trim() || null, sets, startedAt: startedAt || Date.now(), finishedAt: Date.now(),
      ...(done.length ? { order: done } : {}), ...(Object.keys(swaps).length ? { swaps } : {}) });
  };

  /* Rest full screen: the set coming up after this rest (the open lift's next set, else the next lift
     still to do), editable so it's ready when rest ends. Closing it opens that lift and brings the set up. */
  const restEx = timer ? exercises.find((e) => e.n === focus && isPending(e.n)) || ordered.find((e) => isPending(e.n)) : null;
  const restRows = restEx ? grid[restEx.n] || [] : [];
  const restIdx = restEx?.n === focus && activeIdx != null && restRows[activeIdx] && !restRows[activeIdx].done ? activeIdx : restRows.findIndex((r) => !r.done);
  const closeRest = () => {
    setRestOpen(false);
    if (restEx && focus !== restEx.n) { setFocus(restEx.n); setActiveIdx(null); }
    setTimeout(() => revealActiveSet(!reducedMotion), 420);
  };
  useEffect(() => { if (!timer || allDone) setRestOpen(false); }, [timer, allDone]);

  // A weigh-in already logged for the session's day is its bodyweight (it's what the chart uses for
  // that day), so it shows here rather than "Add bodyweight". Typing one in still sets the session's own.
  const dayWeigh = weighins.find((w) => w.date === date);
  const shownBw = bw !== "" ? bw : dayWeigh ? num(dayWeigh.bw) : "";
  const metaBits = [shortDate(date), shownBw !== "" ? `${shownBw} lb bodyweight` : null, note.trim() ? "note" : null].filter(Boolean);

  return (
    <main className="screen" data-day={day}>
      <div className="sticky">
        <header className="top">
          <button className="icon-btn boxed" onClick={() => back()} aria-label="Back"><ChevronLeft size={20} /></button>
          <h1 className="top-title" data-day={day}>{dayLabel}</h1>
          <span className="spacer" />
          {preview ? <span className="pill sets-pill">Preview · {doneSlots ? `${doneSlots} of ` : ""}{totalSlots} sets</span>
            : <span className="pill sets-pill" aria-live="polite"><Roll value={doneSlots} /> of {totalSlots} sets</span>}
          {existing && <button className="icon-btn" onClick={() => setSheet("delete")} aria-label="Delete session"><Trash2 size={18} /></button>}
        </header>
      </div>

      <div className="body" style={{ gap: 10 }}>
        {ordered.map((ex) => {
          const rows = grid[ex.n] || [];
          const last = lastFor(ex.n);
          const target = bestSet(last?.sets[ex.n]);
          const bump = easy || lighter[ex.n] ? null : readyToIncrease(ex, last?.sets[ex.n]);
          // Before the first set: last time, today's goal, and warm-ups if it's the first lift of the day.
          // Its goal counts today's fatigue (it may build on an older session done at the same point), so
          // the badge shows it too; the plain goal from the latest session is the fallback.
          const opening = openingFor(ex, rows);
          const goal = bump || isCardio(ex.n) ? null
            : opening?.goal || (easy ? matchGoal(last?.sets[ex.n]) : nextGoal(ex, last?.sets[ex.n]));
          const call = advice[ex.n];
          if (focus === ex.n) {
            const pendingIdx = activeIdx != null && rows[activeIdx] && !rows[activeIdx].done ? activeIdx : rows.findIndex((r) => !r.done);
            return (
              <ExerciseCard key={ex.n} preview={preview} ex={ex} rows={rows} target={target} goal={goal} targetDate={last?.date} bump={bump} call={call} opening={opening}
                refSets={last?.sets[ex.n] || []} activeIdx={preview ? -1 : pendingIdx} pr={last && !isCardio(ex.n) ? prSoFar(ex.n, pendingIdx) : null} flash={flash?.ex === ex.n ? flash.i : null}
                mood={reaction?.ex === ex.n ? reaction.mood : resting ? "resting" : editing ? "focused" : "idle"}
                onEdit={(i, patch) => { setRow(ex.n, i, { ...patch, touched: true }); setEditing(true); }} onLog={(i) => logSet(ex, i)}
                onPick={(i) => { setActiveIdx(i); setEditing(false); }} onReopen={(i) => reopen(ex.n, i)}
                onAddSet={() => addSet(ex.n)} onRemoveSet={(i) => removeSet(ex.n, i)}
                onHint={() => notify("Hold a set to edit it, or swipe left to delete it.")}
                onSkip={ex.today ? () => removeExtra(ex.n) : ex.orphan ? null : () => skip(ex.n)} skipLabel={ex.today ? "Remove" : "Skip today"}
                onBusy={existing || !isPending(ex.n) ? null : () => setBusy(ex.n)}
                showRir={prefs.rir} onAsk={() => setChat({ coach: coachFor(ex.n), exercise: ex.n })} onCollapse={() => setFocus(null)}
                offer={offerFor(ex, rows)} lighter={preview || rows.some((r) => r.done) ? null : lighter[ex.n]}
                onClearGuess={preview ? null : () => clearGuess(ex)}
                onLighter={(o) => takeLighter(ex, o)} onUndoLighter={() => undoLighter(ex)}
                onVariant={preview ? null : (to) => pickVariant(ex, to)} onHistory={isCardio(ex.n) ? null : () => setHistory(ex.n)} />
            );
          }
          return <Collapsed key={ex.n} ex={ex} rows={rows} goal={goal} bump={bump} call={call} later={later.includes(ex.n) && isPending(ex.n)} swappedTo={swaps[ex.n]} skipped={skipped.includes(ex.n)} justClosed={closed.current === ex.n}
            onOpen={() => { if (!preview && skipped.includes(ex.n)) setSkipped((s) => s.filter((x) => x !== ex.n)); setFocus(ex.n); setActiveIdx(null); }} />;
        })}

        {!preview && <button className="btn btn-ghost" onClick={() => setSheet("picker")}><Plus size={18} aria-hidden="true" /> Add a lift or cardio</button>}

        {!preview && <div className="finish">
          <button className="meta-chip" onClick={() => setSheet("details")}>
            <span className="spacer"><b>{metaBits[0]}</b>{metaBits.slice(1).map((b) => ` · ${b}`)}</span>
            <span>{shownBw === "" ? "Add bodyweight" : "Edit"}</span>
          </button>

          {existing ? (
            <>
              <button className="btn btn-day" onClick={() => back()}><Check size={20} strokeWidth={3} aria-hidden="true" /> Done editing</button>
            </>
          ) : (
            <>
              {!allDone && <button className="btn btn-day" onClick={finish} disabled={!doneSlots}>Finish · {doneSlots}/{totalSlots} sets</button>}
              {!doneSlots && <p className="small muted" style={{ textAlign: "center" }}>Log at least one set to finish.</p>}
              {dirty && <button className="btn-quiet danger" onClick={() => { cancelRestAlert(); onDiscardDraft(day); back(); }}>Discard this session</button>}
            </>
          )}
        </div>}
        <div style={{ height: preview || timer || allDone ? (askAlerts && timer && !allDone ? 250 : 120) : 16 }} />
      </div>

      {/* Start replaces the preview in history, so Back from the workout goes to Today. */}
      {preview && (
        <div className="dock finish-dock">
          <button className="btn btn-day" onClick={() => go(href("session", day), { replace: true })}>
            <Play size={20} strokeWidth={2.6} fill="currentColor" aria-hidden="true" /> {draft ? `Resume ${dayLabel}` : "Start lifting"}
          </button>
        </div>
      )}

      {/* Every set in: Finish takes the dock's place, so it's one tap away instead of a scroll.
          Each slides off the bottom as it goes; Finish rises as the rest timer leaves. */}
      {finishShown && <FinishDock sets={finishShown} onFinish={finish} leaving={finishLeaving} after={restLeaving} />}
      {/* The one-time "lock-screen alerts?" ask is a row inside the rest bar: it used to float over the set
          card and cover the next Log set (audit 2026-11-28, P-05). */}
      {restShown && <RestDock timer={restShown} setTimer={setTimer} alertSet={alertSet} leaving={restLeaving} onOpen={() => setRestOpen(true)} raised={!!history}
        ask={askShown && !askLeaving ? { yes: turnOnAlerts, no: skipAlerts } : null} />}
      {restOpen && timer && !allDone && (
        <RestFull day={day} timer={timer} setTimer={setTimer} ex={restEx} row={restRows[restIdx]} idx={restIdx}
          first={!restRows.some((r) => r.done)} last={restEx ? lastFor(restEx.n)?.sets[restEx.n]?.[restIdx] : null}
          onEdit={(patch) => setRow(restEx.n, restIdx, { ...patch, touched: true })} onClose={closeRest} />
      )}

      {sheet === "picker" && (
        <ExercisePicker title="Add for today" sub={`Adds to this ${dayLabel} session only. Change the program in Settings.`}
          coach={head} known={allDays(program).flatMap((d) => program[d].exercises).filter((e) => !isCardio(e.n))}
          context={`Adding to today's ${dayLabel} workout (${dayProgram.detail}), mid-session.`}
          existingNames={exercises.map((e) => e.n)} onClose={() => setSheet(null)}
          onPick={(ex) => { setExtras((xs) => [...xs, ex]); setFocus(ex.n); setActiveIdx(null); setSheet(null); }} />
      )}
      {sheet === "details" && (
        <Sheet title="Session details" onClose={() => setSheet(null)}>
          <div className="grid-2">
            <label className="field"><span className="lbl">Date</span>
              <input id="sess-date" className="input" type="date" value={date} onChange={(e) => { setDate(e.target.value || today()); setDatePicked(true); }} /></label>
            <label className="field"><span className="lbl">Bodyweight (lb)</span>
              <input id="sess-bw" className="input tn" type="number" inputMode="decimal" placeholder={dayWeigh ? num(dayWeigh.bw) : "—"} value={bw} onChange={(e) => setBw(e.target.value)} />
              {dayWeigh && bw === "" && <span className="small muted">From your weigh-in</span>}</label>
          </div>
          <label className="field"><span className="lbl">Note</span>
            <textarea id="sess-note" className="textarea" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Energy, niggles, gym conditions, anything worth remembering." /></label>
          <button className="btn btn-ink" onClick={() => setSheet(null)}>Done</button>
        </Sheet>
      )}
      {busy && (
        <BusySheet lift={busy} isAnchor={busy === anchor} started={grid[busy]?.some((r) => r.done)}
          doNow={doInstead(busy, ordered.filter((e) => e.n !== busy && isPending(e.n)).map((e) => e.n), anchor).slice(0, 3)}
          swaps={swapsFor(busy, { program, sessions, exclude: exercises.map((e) => e.n), limit: 4 })}
          onDoNow={(n) => busyDoNow(busy, n)} onSwap={(sw) => busySwap(busy, sw)} onLater={() => busyLater(busy)} onClose={() => setBusy(null)} />
      )}
      {history && (() => {
        const ex = exercises.find((e) => e.n === history);
        if (!ex) return null;
        return <LiftHistory day={day} ex={ex} sessions={before} place={existing ? placeText(placeIn(existing, ex.n)) : ordinal(placeToday(order, ex.n))} today={grid[ex.n] || []} docked={!!restShown && !allDone}
          onAsk={() => { setHistory(null); setChat({ coach: coachFor(ex.n), exercise: ex.n }); }}
          onFull={(n) => { setHistory(null); go(href("lift", n)); }} onClose={() => setHistory(null)} />;
      })()}
      {chat && <CoachChat key={`${chat.coach}|${chat.exercise}`} coach={chat.coach} exercise={chat.exercise} sessions={sessions} program={program} weighins={weighins} profile={prefs.profile} phase={prefs.phase} nutrition={nutrition}
        head={head} notes={coachNotes} learned={coachLearned} knowsOps={knowsOps} recovery={recovery} live={liveContext(exercises, grid, advice, chat.exercise)} onProgramChange={onProgramChange} onClose={() => setChat(null)} />}
      {sheet === "delete" && (
        <ConfirmSheet title="Delete session?" body={`${dayLabel} on ${shortDate(existing.date)} and all its sets will be removed.`}
          confirm="Delete" onClose={() => setSheet(null)} onConfirm={() => { onDelete(existing); back("#/progress/workouts"); }} />
      )}
    </main>
  );
}

/** This workout so far, for the coach chat: each lift's logged sets and the coach's current call. */
function liveContext(exercises, grid, advice, current) {
  // The lift they asked from comes first and is named as the one they're on, so "should my arms be
  // parallel?" is answered for that lift, not whichever one was logged last.
  const cur = exercises.find((e) => e.n === current);
  const head = cur ? [
    `RIGHT NOW the lifter is on: ${cur.n} (plan ${cur.sets}x${cur.reps[0]}-${cur.reps[1]}${isCardio(cur.n) ? " min" : ""}, ${(grid[cur.n] || []).filter((r) => r.done).length} of ${(grid[cur.n] || []).length} sets done${cur.cue ? `; form cue: ${cur.cue}` : ""}).`,
    `Their question is about ${cur.n} unless they name another lift. Name ${cur.n} in form answers.`,
    ...(openGuess(grid[cur.n] || []) ? [`They've never logged it. The app's starting guess: ${guessLine(openGuess(grid[cur.n]), fmtW)}`] : []),
  ] : [];
  const lines = exercises.map((ex) => {
    const done = (grid[ex.n] || []).filter((r) => r.done && !isCardio(ex.n) && hasVal(r.w) && hasVal(r.r));
    if (!done.length) return null;
    const sets = done.map((r) => `${fmtW(+r.w)}x${r.r}${hasVal(r.rir) ? ` RIR ${r.rir}` : ""}${r.asked && (+r.asked.w !== +r.w || +r.asked.r !== +r.r) ? ` (asked ${fmtW(r.asked.w)}x${r.asked.r})` : ""}`).join(", ");
    return `- ${ex.n} (plan ${ex.sets}x${ex.reps[0]}-${ex.reps[1]}): ${sets}${advice[ex.n] ? `. Your call for the next set: ${advice[ex.n].line}` : ""}`;
  }).filter(Boolean);
  return [...head, ...(lines.length ? [`In today's workout so far:`, ...lines] : [])].join("\n");
}

/** Last time's best set, to match after a short night: { w, r, idx, sets: 1, match: true }. */
function matchGoal(sets) {
  const l = lifting(sets || []);
  const b = bestSet(l);
  return b ? { w: b.w, r: b.r, idx: l.indexOf(b), sets: 1, match: true } : null;
}

/** The small tag after a lift's name: a swap, a lift put off for a busy machine, or an add-on for today. */
const Tag = ({ ex, later }) => (ex.swappedFor ? <span className="ex-tag" title={`Instead of ${ex.swappedFor} today`}>swap</span>
  : later ? <span className="ex-tag later">come back</span>
  : ex.today ? <span className="ex-tag">today</span> : null);

function Collapsed({ ex, rows, goal, bump, call, later, swappedTo, skipped, justClosed, onOpen }) {
  const done = rows.filter((r) => r.done);
  const complete = rows.length > 0 && done.length === rows.length;
  const prs = done.filter((r) => r.pr).length;
  const best = bestSet(done.filter((r) => hasVal(r.w) && hasVal(r.r)).map((r) => ({ w: +r.w, r: +r.r })));
  const cardio = isCardio(ex.n);
  const count = done.length ? `${done.length}/${rows.length} sets` : plural(rows.length, "set"); // the ring already says none are done
  let sub;
  if (skipped && swappedTo) sub = `Swapped for ${swappedTo} today`;
  else if (skipped) sub = "Skipped today · tap to add back";
  else if (cardio) sub = done.length ? done.map((r) => fmtSet({ min: +r.min, mi: hasVal(r.mi) ? +r.mi : null })).join(" + ") : specLine(ex);
  else if (complete) sub = `${done.length} sets · top set ${fmtW(best.w)} × ${best.r}`;
  else if (call?.w != null && done.length) sub = `${done.length}/${rows.length} sets · next ${fmtW(call.w)} × ${call.r}`;
  else if (ex.next?.w && !done.length) sub = `${rows.length} sets · start at ${fmtW(ex.next.w)} lb`;
  else if (bump) sub = `${count} · go up to ${fmtW(bump.to)} lb`;
  else if (openGuess(rows)) sub = `${rows.length} sets · start near ${fmtW(openGuess(rows).w)} lb`;
  else if (goal) sub = `${count} · ${goal.match ? "match" : "try"} ${fmtGoal(goal)}`;
  else sub = count;
  return (
    <button className={"ex-collapsed" + (skipped ? " skipped" : complete ? "" : " pending") + (justClosed ? " just-closed" : "")} onClick={onOpen}>
      <SetRing done={done.length} total={rows.length} skipped={skipped} />
      <span className="name">{ex.n}<Tag ex={ex} later={later} /><span className="sub">{sub}</span></span>
      {prs > 0 && !skipped && <span className="stamp">PR{prs > 1 ? ` ×${prs}` : ""}</span>}
    </button>
  );
}

/* Sets done as a ring in the day's colour; a check once every set is in, a dash when skipped. */
function SetRing({ done, total, skipped }) {
  const C = 2 * Math.PI * 15;
  const complete = total > 0 && done === total;
  return (
    <span className={"set-ring" + (complete && !skipped ? " complete" : "")} aria-hidden="true">
      {complete && !skipped ? <Check size={16} strokeWidth={3.4} /> : skipped ? <Minus size={16} strokeWidth={3} /> : (
        <svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" className="set-ring-trk" />
          <circle cx="18" cy="18" r="15" className="set-ring-val" strokeDasharray={C} strokeDashoffset={C * (1 - (total ? done / total : 0))} transform="rotate(-90 18 18)" /></svg>
      )}
    </span>
  );
}

function ExerciseCard({ preview, ex, showRir, rows, target, goal, targetDate, onHint, bump, call, opening, refSets, pr, activeIdx, flash, mood, onAsk, onEdit, onLog, onPick, onReopen, onAddSet, onRemoveSet, onSkip, skipLabel, onBusy, onCollapse, offer, lighter, onLighter, onUndoLighter, onClearGuess, onVariant, onHistory }) {
  const guess = openGuess(rows);
  const id = coachFor(ex.n);
  const coach = COACHES[id];
  // Calm moods read the form cue; reactions say their own line. Until the first set is logged,
  // a lift that earned more weight gets the coach telling you to go up instead.
  // The coach's call after a set stays up until the next one; before the first set, the opening plan.
  // The face still reacts (PR, hyped, encourage); the words are always the coaching.
  const calm = mood === "idle" || mood === "focused";
  const started = rows.some((r) => r.done);
  // A range far off for this kind of lift: said before the first set, every session until it's
  // changed (or kept on purpose). The coaching after that works in their range as usual.
  const flag = !started && !isCardio(ex.n) ? checkRange(ex) : null;
  const line = started && call ? call.line
    : flag ? `Heads up: ${flag.line} Change it in your program if that wasn't on purpose.`
    : opening ? opening.line
    : bump && !started ? `You hit ${bump.sets} × ${bump.reps} at ${fmtW(bump.from)} lb. Go up to ${fmtW(bump.to)} today.`
    : calm && ex.cue ? ex.cue : MOODS[mood].line;
  const cardio = isCardio(ex.n);
  // Before the first set only: after that it's a tap away, whole, on the rest screen.
  const showCue = ex.cue && line !== ex.cue && (preview || !started);
  // Mid-workout the sets are listed below, the rep range is under the reps and the rest timer runs itself,
  // so the plan's own line is for looking through a workout (and cardio, whose range shows nowhere else).
  const plan = preview || cardio ? specLine(ex) : null;
  // The lift's PR, under its name: it's the lift's, not any one set's. Gold while the numbers entered
  // would beat it, by the same test logSet marks a PR with.
  const best = pr && e1rm(pr.w, pr.r) > 0 ? pr : null;
  const now = rows[activeIdx];
  const beats = !!best && !!now && hasVal(now.w) && hasVal(now.r) && e1rm(parseFloat(now.w) || 0, parseInt(now.r) || 0) > e1rm(best.w, best.r) + 0.05;
  const spec = (plan || best) && (
    <div className="ex-spec">{plan}{plan && best && " · "}{best && <span className={"lift-pr" + (beats ? " beats" : "")}>PR {fmtW(best.w)} × {best.r}{beats && <span className="sr-only">, these numbers would beat it</span>}</span>}</div>
  );
  const lastEntry = cardio ? refSets[0] : null;
  // In a preview, sets already logged (a workout in progress) can't be held to edit or swiped away.
  const Done = preview ? StaticRow : DoneRow;
  const Pending = preview ? "div" : "button";
  return (
    <section className="ex" aria-label={ex.n}>
      {/* Comic layout: the bubble's tail points down at the coach who says it. */}
      {/* One row: the coach, their line (the bubble's tail points at them), and Ask. Kept tight so
          the whole card fits on a phone screen mid-set. */}
      <div className="ex-coach" style={{ "--c": coach.color }}>
        <Coach id={id} mood={mood} size={46} />
        {/* The whole bubble is a big target for asking; the Ask button stays the keyboard path. */}
        <button type="button" className="coach-bubble bubble-btn" tabIndex={-1} onClick={onAsk}><span aria-live="polite">{line}</span></button>
        <button className="ask-btn compact" onClick={onAsk} aria-label={`Ask ${coach.name}, your ${coach.group.toLowerCase()} coach`}>
          <MessageCircle size={18} strokeWidth={2.6} aria-hidden="true" /><span>Ask</span>
        </button>
      </div>
      <div className="ex-head">
        <button style={{ flex: 1, textAlign: "left", minWidth: 0 }} onClick={onCollapse} aria-label={`${ex.n}${best ? `, PR ${fmtW(best.w)} by ${best.r}${beats ? ", these numbers would beat it" : ""}` : ""}, collapse`}>
          <div className="ex-name">{ex.n}<Tag ex={ex} />{ex.orphan && <span className="ex-tag">off program</span>}</div>
          {!ex.variants && spec}
        </button>
        {/* Today's numbers are already in the coach's line and filled into the set, so the head keeps a
            way into this lift's history instead of saying them a third time. Cardio keeps its last entry. */}
        {cardio
          ? lastEntry && <span className="target" title={`Last time, ${shortDate(targetDate)}`}>Last · {fmtSet(lastEntry)}</span>
          : onHistory && <button type="button" className="pill hist-pill" onClick={onHistory} aria-label={`${ex.n} history`}><History size={16} strokeWidth={2.6} aria-hidden="true" />History</button>}
      </div>
      {ex.variants && (
        <div className="ex-spec-row">
          {spec}
          {/* Which one today: each keeps its own history, so last time and the coach's numbers follow the pick. */}
          <div className="vseg" role="group" aria-label="Equipment today">
            {ex.variants.map((v) => <button key={v.n} type="button" aria-pressed={v.n === ex.n} disabled={!onVariant} onClick={() => onVariant?.(v.n)}>{v.label}</button>)}
          </div>
        </div>
      )}
      {!(cardio ? lastEntry : target) && !guess && <p className="target-none">First time logging this one. Today sets the baseline.</p>}
      {showCue && <p className="ex-cue"><b>Cue</b> {ex.cue}</p>}
      {/* Only after repeated misses, and only until the first set: the usual target stands unless it's taken. */}
      {(offer || lighter) && (
        <div className="weight-note" role="status">
          <p>{offer ? `${missLine(offer, fmtW)} Drop to ${fmtW(offer.to)} and build back up?`
            : `${fmtW(lighter.to)} lb today, down from ${fmtW(lighter.from)}.`}</p>
          {offer ? <button type="button" className="chip" onClick={() => onLighter(offer)}>Use {fmtW(offer.to)} lb</button>
            : <button type="button" className="btn-quiet" onClick={onUndoLighter}>Undo</button>}
        </div>
      )}

      {guess && (
        <div className="weight-note" role="status">
          <p>First time here. {guessLine(guess, fmtW)}</p>
          {onClearGuess && <button type="button" className="btn-quiet" onClick={onClearGuess}>Clear</button>}
        </div>
      )}

      <div>
        {rows.map((r, i) => {
          if (r.done && cardio) {
            const label = fmtSet({ min: +r.min, mi: hasVal(r.mi) ? +r.mi : null });
            return (
              <Done key={i} className="done-row" label={`Entry ${i + 1}: ${label}. Hold to edit, swipe left to delete.`}
                canDelete={rows.length > 1} onEdit={() => onReopen(i)} onDelete={() => onRemoveSet(i)} onHint={onHint}>
                <span className="n">{i + 1}</span>
                <span className="w">{label}<Change now={{ min: +r.min, mi: hasVal(r.mi) ? +r.mi : null }} last={refSets[i]} /></span>
                <span />
                <span className={"ck" + (flash === i ? " fill" : "")} aria-hidden="true"><Check size={18} strokeWidth={3} /></span>
              </Done>
            );
          }
          if (r.done) {
            // PR sets get the animated gold rim (.pr-rim), bolder than the rest timer's line beam.
            return (
              <Done key={i} className={"done-row" + (r.pr ? " pr-rim" : "")} label={`Set ${i + 1}: ${fmtW(+r.w)} by ${r.r}${r.pr ? ", personal record" : ""}. Hold to edit, swipe left to delete.`}
                canDelete={rows.length > 1} onEdit={() => onReopen(i)} onDelete={() => onRemoveSet(i)} onHint={onHint}>
                <span className="n">{i + 1}</span>
                <span className="w">{fmtW(+r.w)} × {r.r}{r.pr ? <span className={"stamp" + (flash === i ? " hit" : "")}>PR</span> : <Change now={{ w: +r.w, r: +r.r }} last={refSets[i]} />}</span>
                <span className="small muted">{showRir && hasVal(r.rir) ? `RIR ${r.rir}` : ""}</span>
                <span className={"ck" + (flash === i ? " fill" : "")} aria-hidden="true"><Check size={18} strokeWidth={3} /></span>
              </Done>
            );
          }
          if (i === activeIdx && cardio) {
            return <CardioSet key={i} i={i} ex={ex} row={r} last={refSets[i]} canRemove={rows.length > 1}
              onEdit={(patch) => onEdit(i, patch)} onLog={() => onLog(i)} onRemove={() => onRemoveSet(i)} />;
          }
          if (i === activeIdx) {
            return <ActiveSet key={i} i={i} ex={ex} showRir={showRir} row={r} last={refSets[i]} canRemove={rows.length > 1}
              onEdit={(patch) => onEdit(i, patch)} onLog={() => onLog(i)} onRemove={() => onRemoveSet(i)} onHistory={onHistory} />;
          }
          return (
            <Pending key={i} className="pending-row" {...(preview ? {} : { onClick: () => onPick(i), "aria-label": `${cardio ? "Entry" : "Set"} ${i + 1}, not logged. Tap to enter.` })}>
              <span>{i + 1}</span>
              <span>{cardio ? `${hasVal(r.min) ? r.min : "—"} min` : `${hasVal(r.w) ? fmtW(+r.w) : "—"} × ${hasVal(r.r) ? r.r : "—"}`}</span>
              {/* What was done last time is on the set being entered; here it mostly repeats the target. */}
              <span>{preview && refSets[i] ? `last time ${cardio ? fmtSet(refSets[i]) : `${fmtW(refSets[i].w)} × ${refSets[i].r}`}` : ""}</span>
            </Pending>
          );
        })}
      </div>

      {!preview && <div className="ex-foot">
        <button className="btn-quiet" onClick={onAddSet}><Plus size={16} aria-hidden="true" style={{ verticalAlign: -3 }} /> {cardio ? "Add interval" : "Add set"}</button>
        <span className="spacer" />
        {onBusy && <button className="btn-quiet" onClick={onBusy}>Machine busy?</button>}
        {onSkip && <button className="btn-quiet" onClick={onSkip}>{skipLabel}</button>}
      </div>}
    </section>
  );
}

function CardioSet({ i, ex, row, last, canRemove, onEdit, onLog, onRemove }) {
  const bump = (field, step, digits) => {
    const next = Math.max(0, (parseFloat(row[field]) || 0) + step);
    onEdit({ [field]: String(Math.round(next * 10 ** digits) / 10 ** digits) });
  };
  return (
    <div className="active-set">
      <div className="set-head">
        <span>{i ? `Interval ${i + 1}` : "Today"}</span><span className="spacer" />
        {last && <span className="lbl">last time {fmtSet(last)}</span>}
        {canRemove && <button className="set-remove" onClick={onRemove} aria-label="Remove this interval"><Trash2 size={16} strokeWidth={2.4} /></button>}
      </div>
      <div className="steppers">
        <Stepper id={`min-${i}`} label="Minutes" unit="min" value={row.min} mode="decimal" placeholder={`${ex.reps[0]}–${ex.reps[1]}`}
          onChange={(v) => onEdit({ min: v })} onDec={() => bump("min", -5, 0)} onInc={() => bump("min", 5, 0)} step="5 minutes" />
        <Stepper id={`mi-${i}`} label="Distance" unit="miles" value={row.mi} mode="decimal" placeholder="optional"
          onChange={(v) => onEdit({ mi: v })} onDec={() => bump("mi", -0.1, 1)} onInc={() => bump("mi", 0.1, 1)} step="a tenth of a mile" />
      </div>
      <button className="btn btn-day" onClick={() => (hasVal(row.min) ? onLog() : document.getElementById(`min-${i}`)?.focus())}>Log cardio</button>
    </div>
  );
}

/* Logged from the keyboard (Enter on Log set, or Enter in Reps): the next set's Log set takes focus when it
   mounts, so the next set is one keypress instead of a dozen Tabs from the top (audit 2026-11-28). A tap
   leaves focus alone, so touch users get no ring and no scroll jump. */
let refocusLog = false;

function ActiveSet({ i, ex, showRir, row, last, canRemove, onEdit, onLog, onRemove, onHistory }) {
  const step = weightStep(ex.n);
  const logBtn = useRef(null);
  useEffect(() => { if (refocusLog) { refocusLog = false; logBtn.current?.focus(); } }, []);
  // The flag only lasts the moment it takes the next set to mount: logging the last set leaves nothing to focus.
  const logFromKeys = () => { refocusLog = true; setTimeout(() => { refocusLog = false; }, 1000); onLog(); };
  const bump = (field, step) => {
    const cur = parseFloat(row[field]) || 0;
    const next = Math.max(0, Math.round((cur + step) * 10) / 10);
    onEdit({ [field]: String(next) });
  };
  const ready = hasVal(row.w) && hasVal(row.r);
  // The button always says what it does. With a number missing (a lift with no history), a tap goes to it.
  const log = (e) => {
    if (!ready) { document.getElementById(hasVal(row.w) ? `r-${i}` : `w-${i}`)?.focus(); return; }
    if (e.detail === 0) logFromKeys(); else onLog();
  };
  return (
    <div className="active-set">
      <div className="set-head">
        <span>Set {i + 1}</span><span className="spacer" />
        {/* "What did I do last time?" leads straight into the rest of the history. */}
        {last && (onHistory
          ? <button type="button" className="lbl last-link" onClick={onHistory} aria-label={`Last time ${fmtW(last.w)} by ${last.r}. Open ${ex.n} history`}>last time {fmtW(last.w)} × {last.r}</button>
          : <span className="lbl">last time {fmtW(last.w)} × {last.r}</span>)}
        {canRemove && <button className="set-remove" onClick={onRemove} aria-label="Remove this set"><Trash2 size={16} strokeWidth={2.4} /></button>}
      </div>
      <div className="steppers">
        <Stepper id={`w-${i}`} label="Weight" unit={row.w === "0" ? "bodyweight" : "lb"} value={row.w} mode="decimal"
          onChange={(v) => onEdit({ w: v })} onDec={() => bump("w", -step)} onInc={() => bump("w", step)} step={`${step} pounds`} stepText={step} />
        <Stepper id={`r-${i}`} label="Reps" unit="reps" range={hasVal(row.r) ? ex.reps : null} value={row.r} mode="numeric" placeholder={`${ex.reps[0]}–${ex.reps[1]}`}
          onChange={(v) => onEdit({ r: v })} onDec={() => bump("r", -1)} onInc={() => bump("r", 1)} step="1 rep"
          onEnter={() => { if (ready) logFromKeys(); }} />
      </div>
      {showRir && (
        <div className="rir" role="group" aria-label="Reps in reserve (optional)">
          <span className="lbl">RIR</span>
          {["0", "1", "2", "3", "4"].map((v) => (
            <button key={v} aria-pressed={row.rir === v} onClick={() => onEdit({ rir: row.rir === v ? "" : v })}>{v === "4" ? "4+" : v}</button>
          ))}
        </div>
      )}
      <button ref={logBtn} className="btn btn-day" onClick={log}>Log set</button>
    </div>
  );
}

const UNIT_WORD = { lb: "pounds", min: "minutes" };
function Stepper({ id, label, unit, range, value, mode, placeholder, onChange, onDec, onInc, step, stepText, onEnter }) {
  // Stepped with − / + (or filled in for the next set), the number rolls to its new value. Typed, it doesn't.
  const field = useRef(null);
  const shown = useRef(value);
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = value;
    if (was === value || was === "" || value === "" || document.activeElement === field.current) return;
    rollField(field.current, String(was), Number(value) >= Number(was) ? 1 : -1);
  }, [value]);
  return (
    <div className="stepper">
      <label htmlFor={id}>
        <span className="sr-only">{label}</span>
        {/* Named once ("Weight, pounds", "Reps"), not "Reps reps" from the label plus the unit. */}
        <input ref={field} id={id} type="number" inputMode={mode} value={value} placeholder={placeholder}
          aria-label={[unit, UNIT_WORD[unit]].some((u) => u?.toLowerCase() === label.toLowerCase()) ? label
            : unit === "bodyweight" ? `${label}, bodyweight only` : `${label}, ${UNIT_WORD[unit] || unit}`}
          aria-describedby={range ? `${id}-range` : undefined}
          enterKeyHint={onEnter ? "done" : undefined}
          onKeyDown={onEnter ? (e) => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } } : undefined}
          onChange={(e) => onChange(e.target.value)} onFocus={(e) => e.target.select()} />
        <span className="u" aria-hidden="true">{unit}{range && ` · aim ${range[0]}–${range[1]}`}</span>
        {range && <span id={`${id}-range`} hidden>Aim for {range[0]} to {range[1]}</span>}
      </label>
      <div className="stepper-btns">
        {/* A weight step is spelled out (−10 / +10) since it differs from lift to lift. */}
        <button onClick={onDec} aria-label={`${label} down ${step}`}>{stepText ? `−${stepText}` : <Minus size={20} />}</button>
        <button onClick={onInc} aria-label={`${label} up ${step}`}>{stepText ? `+${stepText}` : <Plus size={20} />}</button>
      </div>
    </div>
  );
}

/** A logged set shown as-is, for a preview. */
const StaticRow = ({ className, label, children }) => <div className="swipe"><div className={className} role="img" aria-label={label.replace(/ Hold to edit.*$/, "")}>{children}</div></div>;

/* A logged set. Hold to edit, swipe left to delete: a plain tap only says how, so brushing the
   screen mid-workout never reopens a set. Enter or Space still edits from a keyboard. */
const HOLD_MS = 450, SWIPE_DELETE = 96;
function DoneRow({ className, label, canDelete, onEdit, onDelete, onHint, children }) {
  const [dx, setDx] = useState(0);
  const [gone, setGone] = useState(false); // swiped away: sliding off, then closing up
  const [holding, setHolding] = useState(false); // finger down and still: the row presses in until the hold fires
  const g = useRef(null); // the gesture in progress
  const hold = useRef(null);
  const wrap = useRef(null);
  const btn = useRef(null);
  const deleted = useRef(false);
  useEffect(() => () => clearTimeout(hold.current), []);
  // Rows are keyed by position, so after a delete this same row shows the next set: undo the exit.
  useLayoutEffect(() => {
    if (!deleted.current) return;
    deleted.current = false;
    wrap.current?.getAnimations({ subtree: true }).forEach((a) => a.cancel());
    if (wrap.current) wrap.current.style.overflow = "";
    setGone(false);
    setDx(0);
  });
  // Finish the swipe off the left edge, close the gap so the sets below glide up, then delete.
  const remove = async (from) => {
    if (reducedMotion() || !btn.current?.animate) { setDx(0); onDelete(); return; }
    setGone(true);
    await btn.current.animate([{ transform: `translateX(${from}px)` }, { transform: "translateX(-105%)" }],
      { duration: 160, easing: EXIT_EASE, fill: "forwards" }).finished.catch(() => {});
    await collapse(wrap.current);
    deleted.current = true;
    onDelete();
  };
  const down = (e) => {
    if (gone) return;
    g.current = { x: e.clientX, y: e.clientY, dx: 0, moved: false, swiping: false, held: false };
    clearTimeout(hold.current);
    setHolding(true);
    hold.current = setTimeout(() => {
      setHolding(false);
      if (g.current && !g.current.moved) { g.current.held = true; vibrate(15); onEdit(); }
    }, HOLD_MS);
  };
  const move = (e) => {
    const t = g.current;
    if (!t) return;
    const mx = e.clientX - t.x, my = e.clientY - t.y;
    if (!t.moved && Math.hypot(mx, my) > 8) {
      t.moved = true;
      clearTimeout(hold.current);
      setHolding(false);
      t.swiping = canDelete && mx < 0 && Math.abs(mx) > Math.abs(my);
      if (t.swiping) e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    if (t.swiping) { t.dx = Math.min(0, mx); setDx(t.dx); }
  };
  const up = () => {
    const t = g.current;
    g.current = null;
    clearTimeout(hold.current);
    setHolding(false);
    if (!(t?.swiping && t.dx < -SWIPE_DELETE)) setDx(0);
    if (!t) return;
    if (t.swiping) { if (t.dx < -SWIPE_DELETE) remove(t.dx); return; }
    if (!t.moved && !t.held) onHint();
  };
  const cancel = () => { g.current = null; clearTimeout(hold.current); setHolding(false); setDx(0); };
  return (
    <div ref={wrap} className={"swipe" + (dx || gone ? " swiping" : "")}>
      {(dx < 0 || gone) && <span className="swipe-del" aria-hidden="true"><Trash2 size={18} strokeWidth={2.4} />{gone ? null : dx < -SWIPE_DELETE ? "Release" : "Delete"}</span>}
      <button ref={btn} className={className + (holding ? " holding" : "")} style={dx ? { transform: `translateX(${dx}px)`, transition: "none" } : undefined}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}
        onClick={(e) => { if (e.detail === 0) onEdit(); }} onContextMenu={(e) => e.preventDefault()}
        aria-label={label}>
        {children}
      </button>
    </div>
  );
}

function FinishDock({ sets, onFinish, leaving, after }) {
  // Coming in as the rest timer leaves: wait for it to clear the spot (decided once, on arrival).
  const [late] = useState(after);
  return (
    <div className={"dock finish-dock" + (late ? " late" : "") + (leaving ? " leaving" : "")} inert={leaving ? "" : undefined}>
      <button className="btn btn-day" onClick={onFinish}><Check size={20} strokeWidth={3} aria-hidden="true" /> Finish workout · {sets} sets</button>
    </div>
  );
}

/** How a logged set compares with the same set last time: "▲ +1 rep", "same", "▼ −5 lb". Ink when up, muted otherwise. */
function Change({ now, last }) {
  const c = setChange(now, last);
  if (!c) return null;
  return <span className={"chg" + (c.dir > 0 ? " up" : "")} aria-label={c.label}>{c.dir > 0 ? "▲ " : c.dir < 0 ? "▼ " : ""}{c.text}</span>;
}

/** ±15 s on the rest under way: never into the past, never under 15 s in all. */
const adjustRest = (setTimer, d) => setTimer((t) => ({ ...t, endsAt: Math.max(Date.now(), t.endsAt + d * 1000), total: Math.max(15, t.total + d) }));

/** Scrolls just enough that the set being logged, Log button included, sits clear of the dock at the
    bottom (and of the sticky header, when the set is above it). */
function revealActiveSet(smooth) {
  const set = document.querySelector(".active-set");
  if (!set) return;
  const r = set.getBoundingClientRect();
  const head = document.querySelector(".sticky")?.getBoundingClientRect().bottom ?? 0;
  const dock = document.querySelector(".dock");
  // Where the dock rests once it has slid in (its box mid-slide would read lower).
  const floor = dock ? innerHeight - parseFloat(getComputedStyle(dock).bottom) - dock.offsetHeight : innerHeight;
  const dy = r.bottom + 12 > floor ? r.bottom + 12 - floor : r.top < head + 10 ? r.top - head - 10 : 0;
  if (Math.abs(dy) > 2) scrollTo({ top: scrollY + dy, behavior: smooth ? "smooth" : "auto" });
}

function RestDock({ timer, setTimer, alertSet, leaving, onOpen, ask = null, raised = false }) {
  const [now, setNow] = useState(Date.now());
  const alerted = useRef(false);
  const handedOff = useRef(false);
  useEffect(() => { alerted.current = timer.endsAt <= Date.now(); handedOff.current = false; }, [timer.endsAt]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
  const over = left === 0;
  useEffect(() => {
    if (over && !alerted.current && !leaving) { alerted.current = true; chime(); vibrate([200, 100, 200]); }
  }, [over, leaving]);
  // On screen near the end: the chime will do, so call off the lock-screen alert. 4 s covers the
  // server sending up to 3 s early; locking the phone inside those 4 s means no alert this time.
  useEffect(() => {
    if (!over && !leaving && left <= 4 && alertSet && !handedOff.current && document.visibilityState === "visible") { handedOff.current = true; cancelRestAlert(); }
  }, [left, over, alertSet, leaving]);
  const adjust = (d) => adjustRest(setTimer, d);
  const reduced = useReducedMotion();
  // The coach and the clock open the full-screen timer while resting.
  const Face = over ? "div" : "button";
  const theme = useTheme();
  return (
    // The dock moves in and out; the beam inside can pause its own animations, so it doesn't carry them.
    // Raised: above a sheet opened mid-rest (a lift's history), so the clock and Skip stay in reach.
    <div className={"dock" + (leaving ? " leaving" : "") + (raised ? " raised" : "")} inert={leaving ? "" : undefined}>
    {/* Line beam runs only while resting (a 60–120 s wait); the line type ignores reduced motion, so gate it here. */}
    <BorderBeam size="line" theme={theme} active={!over && !reduced} className="rest-beam">
      <div className={"rest" + (over ? " over" : "") + (ask && !over ? " asking" : "")} role="timer" aria-label="Rest timer">
        {ask && !over && (
          <div className="rest-ask" role="group" aria-labelledby="rest-ask-q">
            <Bell size={16} strokeWidth={2.6} aria-hidden="true" />
            <span id="rest-ask-q">Lock-screen alert when rest ends?</span>
            <button type="button" className="rest-ask-no" onClick={ask.no}>Not now</button>
            <button type="button" className="rest-ask-yes" onClick={ask.yes}>Turn on</button>
          </div>
        )}
        <Face className="rest-open" {...(over ? {} : { type: "button", onClick: onOpen })}>
        {/* No coach here: the same coach is on the open card, a few inches up. */}
        <div className="rest-text">
          <span className="rest-line">
            {!over && alertSet === true && <Bell size={12} strokeWidth={2.5} className="rest-bell" aria-label="Lock-screen alert set" />}
            {!over && alertSet === false && <BellOff size={12} strokeWidth={2.5} className="rest-bell" aria-label="No lock-screen alert: no connection. Keep GymBuddy open." />}
            {/* The next set's weight and reps are already on screen (the coach's call and the set card). */}
            {over ? "Rest over. Next set!" : "Rest"}
          </span>
          <span className="clock" aria-live={over ? "assertive" : "off"} aria-label={over ? "Rest over" : `${mmss(left)} of ${mmss(timer.total)} rest left`}>{over ? "Go" : <Roll value={mmss(left)} />}</span>
          {!over && <span className="sr-only">Open full screen</span>}
        </div>
        </Face>
        {!over && <button className="rb" onClick={() => adjust(-15)} aria-label="Remove 15 seconds">−15</button>}
        {!over && <button className="rb" onClick={() => adjust(15)} aria-label="Add 15 seconds">+15</button>}
        <button className="rb primary" onClick={() => setTimer(null)}>{over ? "Dismiss" : "Skip"}</button>
      </div>
    </BorderBeam>
    </div>
  );
}

/* Rest, full screen (tap the rest dock): the countdown big enough to read from the bench, the next
   set ready to adjust, and one form cue. Nothing to read up on or log: it's still rest. The dock
   underneath keeps time (chime, lock-screen alert); this only shows it. */
function RestFull({ day, timer, setTimer, ex, row, idx, first, last, onEdit, onClose }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(id); }, []);
  const left = Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
  const over = left === 0;
  const soon = !over && left <= 10;
  // One buzz with 10 s to go, so you're set up when it ends rather than watching it.
  const buzzed = useRef(left <= 10);
  useEffect(() => {
    if (left > 10) buzzed.current = false;
    else if (!over && !buzzed.current) { buzzed.current = true; vibrate(30); }
  }, [left, over]);
  // Over: "Go" for a moment, then back to the set.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!over) return;
    const id = setTimeout(() => close.current(), 1500);
    return () => clearTimeout(id);
  }, [over]);
  const C = 2 * Math.PI * 92;
  const frac = timer.total ? Math.min(1, Math.max(0, (timer.endsAt - now) / 1000 / timer.total)) : 0;
  const cardio = ex && isCardio(ex.n);
  const step = ex ? weightStep(ex.n) : 5;
  const bump = (field, by) => onEdit({ [field]: String(Math.max(0, Math.round(((parseFloat(row[field]) || 0) + by) * 10) / 10)) });
  const coach = ex ? coachFor(ex.n) : timer.coach || "tank";
  return (
    <Sheet title="Rest" onClose={onClose} labelledBy="rest-title" className="sheet-rest" focusField={false}>
      <div className="rest-full" data-day={day}>
        <div className={"rest-ring" + (soon ? " soon" : "") + (over ? " over" : "")} role="timer" aria-live={over ? "assertive" : "off"}
          aria-label={over ? "Rest over" : `${mmss(left)} of ${mmss(timer.total)} rest left`}>
          <svg viewBox="0 0 200 200" aria-hidden="true"><circle className="trk" cx="100" cy="100" r="92" />
            <circle className="val" cx="100" cy="100" r="92" strokeDasharray={C} strokeDashoffset={C * (1 - frac)} transform="rotate(-90 100 100)" /></svg>
          <span className="rest-ring-text" aria-hidden="true">
            <b>{over ? "Go" : <Roll value={mmss(left)} />}</b>
            <span>{over ? (row && !cardio ? `${fmtW(+row.w)} × ${row.r}` : "Next set") : `of ${mmss(timer.total)}`}</span>
          </span>
        </div>

        {ex && row && (
          <section className="rest-next" aria-label="Up next">
            <div className="rest-next-head"><span className="lbl">Up next</span><b>{ex.n}</b></div>
            <div className="set-head">
              <span>{first ? "First set" : `${cardio ? "Interval" : "Set"} ${idx + 1}`}</span><span className="spacer" />
              {last && <span className="lbl">last time {cardio ? fmtSet(last) : `${fmtW(last.w)} × ${last.r}`}</span>}
            </div>
            {cardio ? <p className="rest-cardio">{hasVal(row.min) ? row.min : "—"} min</p> : (
              <div className="steppers">
                <Stepper id="rest-w" label="Weight" unit={row.w === "0" ? "bodyweight" : "lb"} value={row.w} mode="decimal"
                  onChange={(v) => onEdit({ w: v })} onDec={() => bump("w", -step)} onInc={() => bump("w", step)} step={`${step} pounds`} stepText={step} />
                <Stepper id="rest-r" label="Reps" unit="reps" value={row.r} mode="numeric" placeholder={`${ex.reps[0]}–${ex.reps[1]}`}
                  onChange={(v) => onEdit({ r: v })} onDec={() => bump("r", -1)} onInc={() => bump("r", 1)} step="1 rep" />
              </div>
            )}
          </section>
        )}

        {ex?.cue && <p className="rest-cue" style={{ "--c": COACHES[coach].color }}><Coach id={coach} mood="resting" size={40} decorative /><span>{ex.cue}</span></p>}

        <div className="rest-full-ctrls">
          <button type="button" onClick={() => adjustRest(setTimer, -15)} disabled={over} aria-label="Remove 15 seconds">−15</button>
          <button type="button" onClick={() => adjustRest(setTimer, 15)} disabled={over} aria-label="Add 15 seconds">+15</button>
          <button type="button" className="primary" onClick={() => { if (!over) setTimer(null); onClose(); }}>{over ? "Back to the set" : "Skip rest"}</button>
        </div>
      </div>
    </Sheet>
  );
}
