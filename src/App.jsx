import React, { Suspense, useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from "react";
import { PROGRAM, allDays, activeDays, listedDays, CUSTOM, normalizeProgram, warmupOf, baseOf, renameLifts, cleanDayName, dayName, freeSlot, newDay } from "./data/program.js";
import { detailFor } from "./lib/importProgram.js";
import { useRoute, href } from "./lib/router.js";
import { Toast, TabBar, Boot, LoadError, SyncNote, SHEET_OPEN } from "./components/ui.jsx";
import { loadLocal, loadState, createSaver } from "./lib/store.js";
import { merge3 } from "./lib/merge.js";
import { DEFAULT_PREFS } from "./lib/prefs.js";
import { today, uid } from "./lib/util.js";
import { pendingOutside, outsideSession, outsideSince, newCardio, cardioWithin, cardioPhrase } from "./lib/outside.js";
import { applyIcon } from "./lib/icons.js";
import { applyTheme } from "./lib/theme.js";
import { applyView } from "./lib/view.js";
import { setHaptics } from "./lib/util.js";
import { setSound } from "./lib/sound.js";
import Today from "./views/Today.jsx";
import { later, loadScreens } from "./lib/later.jsx";
import { useFood } from "./lib/food.js";
import { useCoachThread } from "./lib/coachThread.js";
import { withTargetHistory } from "./lib/nutritionTrends.js";
import { headContext } from "./lib/coachChat.js";
import { learnedNotes, withDeclined, withApplied, withForgotten } from "./lib/knows.js";
import { headCoach } from "./data/coaches.js";
import { wellnessDays, drinkEntry, againEntry, tracked, tracksAny } from "./lib/wellness.js";
import { coachFoodContext, totals, nutritionFor } from "./lib/nutrition.js";
import NamePrompt from "./components/NamePrompt.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import Welcome from "./components/Welcome.jsx";
import WeekReviewIntro from "./components/WeekReviewIntro.jsx";
import { reviewState, reviewPrefs, fingerprint, latestReview } from "./lib/weekReview.js";
import { cachedReview, loadReview, requestReview, syncSchedule, dropCachedSleep, removeSleepFromReviews } from "./lib/reviews.js";
import { phoneState, ensureSubscribed } from "./lib/push.js";
import { useGoogleHealthSync, useHeartRate, useRecovery, useRecordedWorkouts } from "./lib/googleHealth.js";
import { mergeRecovery } from "./lib/recovery.js";
import { summarize, withHeart, maxHrFor, estimatedBounds, hasHeart, withoutHeart, clearCurves, cachedCurve } from "./lib/heart.js";
import { useTabFade } from "./lib/tabFade.js";

// Every screen but Today comes in a second file, just after the launch (src/screens.js).
const [Session, Summary, OutsideSummary, Progress, Lift, Settings, ProgramEditor, ProgramList, Export, AiAssistants, Coaches, Nutrition, NutritionOff, NutritionSetup, WeekReview] =
  ["Session", "Summary", "OutsideSummary", "Progress", "Lift", "Settings", "ProgramEditor", "ProgramList", "Export", "AiAssistants", "Coaches", "Nutrition", "NutritionOff", "NutritionSetup", "WeekReview"].map(later);

const TAB_VIEWS = ["today", "nutrition", "progress", "settings", "lift"];
const TOAST_GRACE = 600; // ms a new toast survives a screen change or sheet opening that came with it

/** Saved account data as app state, with defaults filled in (and renamed lifts under their new names). */
const fromData = (saved) => { const data = renameLifts(saved); return {
  sessions: data?.sessions || [],
  program: data?.program ? normalizeProgram(data.program) : PROGRAM,
  drafts: data?.drafts || {},
  weighins: data?.weighins || [],
  prefs: { ...DEFAULT_PREFS, ...data?.prefs },
  // Sleep and recovery from Google Health, a summary per morning (lib/recovery.js).
  recovery: data?.recovery || {},
  // Cannabis (and drinks with food tracking off), a day at a time (lib/wellness.js).
  wellness: data?.wellness || {},
  // Cardio recorded on the watch (stairs, treadmill, a run): an add-on to its day, not a program day (lib/outside.js).
  cardio: data?.cardio || [],
}; };

export default function App() {
  const [ready, setReady] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [live, setLive] = useState(false); // checked against the account since opening; until then it's this phone's copy
  const [sync, setSync] = useState("synced"); // synced | pending | offline
  const [sessions, setSessions] = useState([]);
  const [program, setProgram] = useState(PROGRAM);
  const [drafts, setDrafts] = useState({});
  const [weighins, setWeighins] = useState([]);
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  const [recovery, setRecovery] = useState({});
  const [wellness, setWellness] = useState({});
  const [cardio, setCardio] = useState([]);
  const [name, setName] = useState(null); // first name from the account, once known
  const [nameSettled, setNameSettled] = useState(false); // the name prompt is done, so the welcome can show
  const onNameSettled = useCallback(() => setNameSettled(true), []);
  const [toast, setToast] = useState(null);
  const { route, go, back } = useRoute();
  // Food log: its own tables, loaded only while tracking is on (see lib/food.js).
  const nutritionOn = !!prefs.nutrition?.on;
  const food = useFood(ready && nutritionOn);
  // The head coach conversation and memory: their own tables too (see lib/coachThread.js).
  const thread = useCoachThread(ready);

  const load = useCallback(async () => {
    setLoadFailed(false);
    const open = ({ data, base }) => {
      const s = fromData(data);
      setSessions(s.sessions);
      setProgram(s.program);
      setDrafts(s.drafts);
      setWeighins(s.weighins);
      setPrefs(s.prefs);
      setRecovery(s.recovery);
      setWellness(s.wellness);
      setCardio(s.cardio);
      // In the same shape as app state, so a merge only sees real edits (not filled-in defaults).
      saver.current.start({ ...base, data: base.data && fromData(base.data) });
      setReady(true);
    };
    // This phone's copy opens at once, whatever the signal. Then the account is asked if anything changed.
    try {
      const local = loadLocal();
      if (local) {
        open(local);
        saver.current.refresh(); // steps aside for the save below when there are unsent changes
        return;
      }
    } catch (e) { console.error("this phone's copy wouldn't open", e); }
    try {
      // A confirmed-empty account is a new user: start with no history.
      open(await loadState());
      setLive(true);
    } catch {
      setLoadFailed(true);
    }
  }, []);
  useLayoutEffect(() => { load(); }, [load]); // before the first paint, so opening on the saved copy never flashes the splash

  // The other screens, once this one is on screen: ready before the first tap.
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(loadScreens, 100);
    return () => clearTimeout(t);
  }, [ready]);

  /* Another device saved since this one loaded. Take its changes, keeping anything changed here
     since `basis` (the state the merge was made against). */
  const onRemote = (data, basis) => {
    const next = fromData(data), was = fromData(basis);
    setSessions((cur) => merge3(was.sessions, cur, next.sessions));
    setProgram((cur) => merge3(was.program, cur, next.program));
    setDrafts((cur) => merge3(was.drafts, cur, next.drafts));
    setWeighins((cur) => merge3(was.weighins, cur, next.weighins));
    setPrefs((cur) => merge3(was.prefs, cur, next.prefs));
    setRecovery((cur) => merge3(was.recovery, cur, next.recovery));
    setWellness((cur) => merge3(was.wellness, cur, next.wellness));
    setCardio((cur) => merge3(was.cardio, cur, next.cardio));
  };
  const saver = useRef(null);
  if (!saver.current) saver.current = createSaver(setSync, onRemote, fromData, () => setLive(true));

  useEffect(() => {
    if (ready) saver.current.save({ sessions, program, drafts, weighins, prefs, recovery, wellness, cardio });
  }, [sessions, program, drafts, weighins, prefs, recovery, wellness, cardio, ready]);

  /* The icon choice follows the account, so a fresh Safari sign-in offers the same icon to Add to Home Screen. */
  useEffect(() => { if (ready) applyIcon(prefs.icon); }, [ready, prefs.icon]);
  useEffect(() => { if (ready) applyTheme(prefs.theme); }, [ready, prefs.theme]);
  useEffect(() => { if (ready) applyView(prefs.view); }, [ready, prefs.view]);
  useEffect(() => { setHaptics(prefs.haptics); setSound(prefs.sound); }, [prefs.haptics, prefs.sound]);
  const setPref = useCallback((k, v) => setPrefs((p) => ({ ...p, [k]: v })), []);

  /* The home screen app can sleep in the background for days: on waking, catch up with any other device's saves. */
  useEffect(() => {
    if (!ready) return;
    const refresh = () => { if (document.visibilityState === "visible") saver.current.refresh(); };
    document.addEventListener("visibilitychange", refresh);
    addEventListener("focus", refresh);
    return () => { document.removeEventListener("visibilitychange", refresh); removeEventListener("focus", refresh); };
  }, [ready]);

  /* A save that hasn't reached the account after a few seconds (gym wifi with one bar) is said, quietly:
     it's safe on the phone either way. Quick saves never show anything. */
  const [slowSync, setSlowSync] = useState(false);
  useEffect(() => {
    if (sync !== "pending" && food.status !== "pending") { setSlowSync(false); return; }
    const t = setTimeout(() => setSlowSync(true), 3000);
    return () => clearTimeout(t);
  }, [sync, food.status]);

  /* Retry unsynced changes when the connection comes back, the app returns to the foreground, or every 30 s. */
  useEffect(() => {
    if (sync !== "offline") return;
    const retry = () => saver.current.retry();
    const onVis = () => { if (document.visibilityState === "visible") retry(); };
    addEventListener("online", retry);
    document.addEventListener("visibilitychange", onVis);
    const id = setInterval(retry, 30000);
    return () => { removeEventListener("online", retry); document.removeEventListener("visibilitychange", onVis); clearInterval(id); };
  }, [sync]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.undo ? 5000 : 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const notify = useCallback((msg, undo) => setToast({ msg, undo, at: Date.now() }), []);

  /* A toast is about what was just done: moving on (another screen, or a sheet opening) puts it away,
     Undo and all. One raised by the move itself (a sheet's Save that also closes it) gets a moment first. */
  const dropToast = useCallback(() => setToast((t) => (t && Date.now() - t.at > TOAST_GRACE ? null : t)), []);
  const routeKey = JSON.stringify(route);
  useEffect(dropToast, [routeKey, dropToast]);
  useEffect(() => {
    addEventListener(SHEET_OPEN, dropToast);
    return () => removeEventListener(SHEET_OPEN, dropToast);
  }, [dropToast]);

  useEffect(() => { window.scrollTo(0, 0); }, [route.name, route.day, route.id, route.lift]);

  /* ── week in review ── */
  const foodLog = nutritionOn ? food.entries : null;
  const rp = reviewPrefs(prefs);
  // The review comes out at a set hour: look at the clock again when the app comes back to the
  // front, and every few minutes while it's open.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") setClock(Date.now()); };
    document.addEventListener("visibilitychange", tick);
    const id = setInterval(tick, 5 * 60_000);
    return () => { document.removeEventListener("visibilitychange", tick); clearInterval(id); };
  }, []);
  const review = ready ? reviewState({ prefs, now: new Date(clock), sessions, food: foodLog }) : null;
  /* The home screen icon carries a 1 while a week in review is waiting to be opened (the push sets it too,
     before the app is opened), and nothing otherwise. */
  const reviewWaiting = !!review?.glow;
  useEffect(() => {
    if (!ready || !("setAppBadge" in navigator)) return;
    (reviewWaiting ? navigator.setAppBadge(1) : navigator.clearAppBadge()).catch(() => {});
  }, [ready, reviewWaiting]);
  const latest = latestReview(rp, new Date(clock));
  /* The schedule lives on the account too, so the server writes the review at its time (and sends
     the notification) with the app closed. */
  useEffect(() => { if (live) syncSchedule(rp).catch(() => {}); }, [live, rp.on, rp.day, rp.hour, rp.notify]); // eslint-disable-line react-hooks/exhaustive-deps
  // A phone that already allowed notifications gets the review's too, without asking again.
  useEffect(() => { if (live && rp.on && rp.notify && phoneState() === "on") ensureSubscribed().catch(() => {}); }, [live, rp.on, rp.notify]);
  /* Backup for the scheduled run: if 20 minutes after it's out there's still no review saved (the
     run failed, or it was turned on just now), the app asks for it, once everything has synced. */
  const prefetched = useRef(null);
  const reviewWeek = review?.weekEnd;
  const synced = live && sync === "synced" && (!nutritionOn || food.status === "synced");
  useEffect(() => {
    if (!reviewWeek || !synced || prefetched.current === reviewWeek) return;
    if (reviewWeek === latest.weekEnd && clock < latest.at + 20 * 60_000) return;
    prefetched.current = reviewWeek;
    (async () => {
      if (await cachedReview(reviewWeek).catch(() => null)) return;
      if (await loadReview(reviewWeek).catch(() => null)) return;
      requestReview(reviewWeek).catch(() => {});
    })();
  }, [reviewWeek, synced, clock, latest.weekEnd, latest.at]);
  /* Google Health: what's logged goes there once it's saved to the account (the server sends it from there). */
  const ghGone = () => { setPref("googleHealth", null); notify("Google Health disconnected. Connect again in Settings."); };
  useGoogleHealthSync({ on: ready && !!prefs.googleHealth?.on, synced, sessions, weighins, food: foodLog, onGone: ghGone });
  /* Not connected (disconnected here, on another phone, or access taken away in their Google
     account): heart rate comes off every workout and this phone's readings go. Reconnecting fills the
     last 30 days back in. */
  const ghOn = !!prefs.googleHealth?.on;
  useEffect(() => { if (ready && !ghOn) { clearCurves(); dropCachedSleep(); } }, [ready, ghOn]);
  // Whenever a workout with heart rate turns up while not connected (also one arriving later, from an
  // older copy of the account), not only at the moment of disconnecting.
  const stale = ready && !ghOn && sessions.some(hasHeart);
  useEffect(() => { if (stale) setSessions((prev) => prev.map(withoutHeart)); }, [stale, sessions]);
  // Sleep and recovery go too, and come out of the weeks in review already written. Those are saved one by
  // one, so a note on the account keeps it due until it's done (tried again each time the app comes back).
  const staleSleep = ready && !ghOn && Object.keys(recovery).length > 0;
  useEffect(() => { if (staleSleep) { setRecovery({}); setPref("sleepInReviews", "remove"); } }, [staleSleep]); // eslint-disable-line react-hooks/exhaustive-deps
  const sleepDue = ready && synced && prefs.sleepInReviews === "remove";
  useEffect(() => {
    if (sleepDue) removeSleepFromReviews().then(() => setPref("sleepInReviews", null)).catch(() => {});
  }, [sleepDue, clock]); // eslint-disable-line react-hooks/exhaustive-deps
  // Each morning's sleep, resting heart rate and HRV, for the coaches and Today's quiet note.
  useRecovery({ on: live && ghOn && prefs.googleHealth.recovery !== false, sleep: !!prefs.googleHealth?.sleep, since: prefs.googleHealth?.since, recovery, onGone: ghGone,
    onAllowed: () => setPrefs((p) => (p.googleHealth ? { ...p, googleHealth: { ...p.googleHealth, recovery: false } } : p)),
    onNights: (r, to) => setRecovery((cur) => mergeRecovery(cur, r, to)) });
  // Heart rate from their watch: each recent workout's intensity, worked out against their age's max.
  const maxHr = maxHrFor(prefs.nutrition?.age);
  const cardioRef = useRef(cardio);
  cardioRef.current = cardio;
  useHeartRate({ on: live && !!prefs.googleHealth?.on && prefs.googleHealth.heart !== false, sessions, onGone: ghGone,
    onAllowed: () => setPrefs((p) => (p.googleHealth ? { ...p, googleHealth: { ...p.googleHealth, heart: false } } : p)),
    // Google's own zones for the lifter when it has them, else estimated from their age.
    // Never allowed to break the app: a workout it can't work out stays as it was (and is tried again).
    onReadings: (id, readings, zones) => setSessions((prev) => prev.map((s) => {
      if (s.id !== id) return s;
      try {
        return withHeart(s, summarize(readings, s, { bounds: zones || estimatedBounds(maxHr), source: zones ? "google" : maxHr ? "age" : null, maxHr, exclude: cardioWithin(cardioRef.current, s) }));
      } catch (e) {
        console.error("heart rate not worked out for", id, e);
        return s;
      }
    })) });
  // Workouts recorded in Google Health that GymBuddy didn't log (a video workout tracked on the watch):
  // Today offers to count each one as a day (lib/outside.js).
  // Going forward only: nothing from before this shipped, or before they connected (lib/outside.js).
  const since = outsideSince(prefs.googleHealth?.since);
  const recorded = useRecordedWorkouts({ on: live && ghOn && prefs.googleHealth.workouts !== false, since, onGone: ghGone,
    onAllowed: () => setPrefs((p) => (p.googleHealth ? { ...p, googleHealth: { ...p.googleHealth, workouts: false } } : p)) });
  const outsideSkip = prefs.outside?.skip;
  const outside = useMemo(() => pendingOutside(recorded, sessions, outsideSkip, since), [recorded, sessions, outsideSkip, since]);
  const skipOutside = useCallback((gid) => setPrefs((p) => ({ ...p, outside: { ...p.outside, skip: [gid, ...(p.outside?.skip || []).filter((x) => x !== gid)].slice(0, 60) } })), []);
  const unskipOutside = useCallback((gid) => setPrefs((p) => ({ ...p, outside: { ...p.outside, skip: (p.outside?.skip || []).filter((x) => x !== gid) } })), []);
  const outsideOps = {
    count: (w, day) => {
      const s = outsideSession(w, day, uid());
      upsertSession(s);
      notify(`Counted as ${day === CUSTOM || !program[day] ? "a workout" : dayName(program, day)}`, () => setSessions((p) => p.filter((x) => x.id !== s.id)));
    },
    skip: (w) => { skipOutside(w.id); notify("Skipped", () => unskipOutside(w.id)); },
    // Taken back out: it stays skipped, so Today doesn't offer it again.
    remove: (s) => {
      setSessions((p) => p.filter((x) => x.id !== s.id));
      if (s.ext?.gid) skipOutside(s.ext.gid);
      notify("Workout removed", () => { upsertSession(s); if (s.ext?.gid) unskipOutside(s.ext.gid); });
      go(href("today"), { replace: true });
    },
    effort: (s, effort) => upsertSession({ ...s, effort }),
  };

  /* Cardio from the watch goes straight onto its day, said in a toast with Undo (taking one off keeps it
     off). Nothing to answer: it's never a program day unless they say so (countCardio). */
  const cardioOff = prefs.outside?.noCardio;
  const fresh = useMemo(() => newCardio(recorded, cardio, sessions, cardioOff, since), [recorded, cardio, sessions, cardioOff, since]);
  const offCardio = useCallback((ids, on = true) => setPrefs((p) => {
    const was = p.outside?.noCardio || [];
    return { ...p, outside: { ...p.outside, noCardio: on ? [...ids, ...was.filter((x) => !ids.includes(x))].slice(0, 120) : was.filter((x) => !ids.includes(x)) } };
  }), []);
  useEffect(() => {
    if (!fresh.length) return;
    setCardio((cur) => [...fresh.filter((c) => !cur.some((x) => x.id === c.id)), ...cur].sort((a, b) => b.start - a.start));
    const ids = fresh.map((c) => c.id);
    notify(fresh.length === 1 ? `Added ${cardioPhrase(fresh[0])} as cardio` : `Added ${fresh.length} cardio workouts`,
      () => { setCardio((cur) => cur.filter((x) => !ids.includes(x.id))); offCardio(ids); });
  }, [fresh, notify, offCardio]);
  // Cardio inside a lifting session comes out of its heart rate: worked out again from this phone's readings.
  useEffect(() => {
    if (!cardio.length) return;
    setSessions((prev) => {
      let changed = false;
      const next = prev.map((s) => {
        if (!s.hr || s.hr.none || s.ext) return s;
        const spans = cardioWithin(cardio, s);
        const out = spans.length ? Math.round(spans.reduce((n, [a, b]) => n + Math.min(b, s.finishedAt) - Math.max(a, s.startedAt), 0) / 60_000) : undefined;
        if ((s.hr.cardioOut || undefined) === (out || undefined)) return s;
        const curve = cachedCurve(s.id);
        if (!curve) return s;
        try {
          const r = summarize(curve, s, { bounds: s.hr.bounds || null, source: s.hr.source || null, maxHr: s.hr.maxHr || null, exclude: spans });
          if (!r) return s;
          changed = true;
          return withHeart(s, r, s.hr.at);
        } catch { return s; }
      });
      return changed ? next : prev;
    });
  }, [cardio]);
  const cardioOps = {
    // Taken off: it stays off, so it isn't added again.
    remove: (c) => {
      setCardio((cur) => cur.filter((x) => x.id !== c.id));
      offCardio([c.id]);
      notify("Cardio removed", () => { setCardio((cur) => [c, ...cur.filter((x) => x.id !== c.id)].sort((a, b) => b.start - a.start)); offCardio([c.id], false); });
    },
    // The exception: this cardio was the day's workout. It becomes a counted workout like any other.
    count: (c, day) => {
      const s = outsideSession(c, day, uid());
      setCardio((cur) => cur.filter((x) => x.id !== c.id));
      upsertSession(s);
      notify(`Counted as ${day === CUSTOM || !program[day] ? "a workout" : dayName(program, day)}`, () => {
        setSessions((p) => p.filter((x) => x.id !== s.id));
        setCardio((cur) => [c, ...cur.filter((x) => x.id !== c.id)].sort((a, b) => b.start - a.start));
      });
    },
  };
  // Opening this week's review stops the glow; the button stays for the rest of the day.
  const opening = route.name === "review" && review?.glow && route.id === reviewWeek;
  useEffect(() => {
    if (opening) setPrefs((p) => ({ ...p, weekReview: { ...reviewPrefs(p), opened: reviewWeek, openedOn: today() } }));
  }, [opening, reviewWeek]);
  // Tapping the "ready" notification with the app open: the service worker hands over where to go.
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMsg = (e) => { if (e.data?.type === "open" && typeof e.data.url === "string") location.hash = new URL(e.data.url, location.origin).hash; };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, []);

  /* ── weigh-ins ── */
  const logWeighin = useCallback((date, bw) => {
    let before;
    setWeighins((ws) => { before = ws; return [...ws.filter((w) => w.date !== date), { date, bw }]; });
    notify(`${bw} lb logged`, () => setWeighins(before));
  }, [notify]);

  /* ── drafts ── */
  const saveDraft = useCallback((day, draft) => {
    setDrafts((d) => ({ ...d, [day]: { ...draft, updatedAt: Date.now() } }));
  }, []);
  const discardDraft = useCallback((day) => {
    let snapshot;
    setDrafts((d) => { snapshot = d[day]; const c = { ...d }; delete c[day]; return c; });
    notify("Session discarded", () => setDrafts((d) => ({ ...d, [day]: snapshot })));
  }, [notify]);

  /* ── sessions ── */
  const upsertSession = useCallback((s) => {
    setSessions((prev) => {
      const i = prev.findIndex((x) => x.id === s.id);
      if (i >= 0) { const c = [...prev]; c[i] = s; return c; }
      return [...prev, s];
    });
  }, []);

  const finishSession = useCallback((s) => {
    upsertSession(s);
    // A weight for next time (from a walkthrough) is used up once the lift is logged.
    setProgram((p) => (p[s.day]?.exercises?.some((e) => e.next && s.sets[e.n]?.length)
      ? { ...p, [s.day]: { ...p[s.day], exercises: p[s.day].exercises.map(({ next, ...e }) => (next && !s.sets[e.n]?.length ? { ...e, next } : e)) } }
      : p));
    setDrafts((d) => { const c = { ...d }; delete c[s.day]; return c; });
    go(href("summary", s.id), { replace: true });
  }, [upsertSession, go]);

  const deleteSession = useCallback((s) => {
    setSessions((p) => p.filter((x) => x.id !== s.id));
    notify("Session deleted", () => upsertSession(s));
  }, [notify, upsertSession]);

  /* ── program ── */
  // A workout added in the app (`own`) has no fixed description, so its detail line follows its lifts.
  const patchDay = (day, fn) => setProgram((p) => {
    const exercises = fn(p[day].exercises);
    return { ...p, [day]: { ...p[day], exercises, ...(p[day].own ? { detail: detailFor(exercises) } : {}) } };
  });
  const programOps = {
    add: (day, ex) => { patchDay(day, (xs) => [...xs, { ...ex, custom: true }]); notify(`${ex.n} added to ${dayName(program, day)}`); },
    // A cardio warm-up goes first in the day, so it's the first card a session opens on.
    addWarmup: (day, cardioName) => {
      const w = warmupOf(cardioName);
      patchDay(day, (xs) => [w, ...xs.filter((e) => e.n !== w.n)]);
      notify(`${baseOf(w.n)} warm-up added to ${dayName(program, day)}`);
    },
    remove: (day, name) => {
      const xs = program[day].exercises;
      const i = xs.findIndex((e) => e.n === name);
      const ex = xs[i];
      patchDay(day, (list) => list.filter((e) => e.n !== name));
      notify(`${name} removed`, () => patchDay(day, (list) => { const c = [...list]; c.splice(i, 0, ex); return c; }));
    },
    // A name with no letter or digit ("." or "—") is never saved: the sheets block it, and this is the backstop.
    rename: (day, name) => {
      const n = cleanDayName(name);
      if (!n || n === program[day].name) return;
      setProgram((p) => ({ ...p, [day]: { ...p[day], name: n } }));
    },
    // A new workout, in the rotation with no lifts (the rotation skips it until it has one; see nextDayAfter).
    // It never takes a slot with past sessions, which would show under its name (freeSlot). Returns the
    // slot, for its editor, or null when there's no room or no name. Undo takes it back out.
    addDay: (name) => {
      const n = cleanDayName(name);
      const key = freeSlot(program, sessions, drafts);
      if (!n || !key) return null;
      const before = program[key];
      setProgram((p) => ({ ...p, [key]: newDay(n) }));
      notify(`${n} added to your rotation`, () => setProgram((p) => {
        const c = { ...p };
        if (before) c[key] = before; else delete c[key];
        return c;
      }));
      return key;
    },
    // In or out of the rotation: an out workout keeps its lifts and history, and can be put back. The last
    // workout in the rotation can't go.
    rotation: (day, on) => {
      const name = dayName(program, day);
      if (!on && activeDays(program).filter((d) => d !== day).length === 0) return;
      setProgram((p) => ({ ...p, [day]: { ...p[day], off: !on } }));
      notify(on ? `${name} is back in your rotation` : `${name} taken out of your rotation`, () => setProgram((p) => ({ ...p, [day]: { ...p[day], off: on } })));
    },
    // Gone for good: out of the rotation with its lifts cleared, so it's listed nowhere (isDeleted). The
    // slot stays, so past sessions logged on it keep their name. Undo puts it back as it was.
    deleteDay: (day) => {
      const before = program[day];
      if (!before.off && activeDays(program).filter((d) => d !== day).length === 0) return;
      setProgram((p) => ({ ...p, [day]: { ...p[day], off: true, exercises: [] } }));
      notify(`${dayName(program, day)} deleted`, () => setProgram((p) => ({ ...p, [day]: before })));
    },
    update: (day, name, patch) => patchDay(day, (xs) => xs.map((e) => (e.n === name ? { ...e, ...patch } : e))),
    move: (day, name, dir) => patchDay(day, (xs) => {
      const i = xs.findIndex((e) => e.n === name), j = i + dir;
      if (j < 0 || j >= xs.length) return xs;
      const c = [...xs]; [c[i], c[j]] = [c[j], c[i]]; return c;
    }),
    // Back to the lifts the day started with: the lifter's imported ones if they brought their own program.
    // The day keeps its name and whether it's in the rotation.
    restore: (day) => {
      const before = program[day];
      setProgram((p) => ({ ...p, [day]: before.orig ? { ...p[day], exercises: before.orig } : { ...PROGRAM[day], name: p[day].name, off: p[day].off } }));
      notify(`${dayName(program, day)} restored`, () => setProgram((p) => ({ ...p, [day]: before })));
    },
  };

  useTabFade(ready ? route : null, TAB_VIEWS);

  if (loadFailed) return <LoadError onRetry={load} />;
  if (!ready) return <Boot />;

  // A coach's program edit the lifter confirmed in chat. Returns an undo that restores the program as it was.
  const applyCoachProgram = (next) => {
    const before = program;
    setProgram(next);
    return () => setProgram(before);
  };
  // A coach's first chat finished: their lifts (and, for Tank, goals, days and weight) are in.
  const finishSetup = ({ coach, program: next, profile, weight }) => {
    if (next) setProgram(next);
    setPrefs((p) => ({
      ...p,
      welcomed: true,
      profile: profile ? { ...p.profile, ...profile } : p.profile,
      coachSetup: { ...p.coachSetup, [coach]: Date.now() },
    }));
    if (weight) setWeighins((ws) => [...ws.filter((w) => w.date !== today()), { date: today(), bw: weight }]);
  };
  // Tank's answers as they're given, so closing setup part way keeps them. Tank stays unmet until the plan step.
  const saveSetupProgress = ({ profile, weight, program: next }) => {
    if (next) setProgram(next);
    if (profile) setPrefs((p) => ({ ...p, profile: { ...p.profile, ...profile } }));
    if (weight) setWeighins((ws) => [...ws.filter((w) => w.date !== today()), { date: today(), bw: weight }]);
  };
  // What the coaches see about food: targets, what's eaten today and each day of the past week.
  const nutrition = nutritionOn && prefs.nutrition.targets ? coachFoodContext(prefs.nutrition, food.entries) : null;
  const foodToday = nutrition ? { sum: totals(food.entries.filter((e) => e.date === today())), targets: prefs.nutrition.targets } : null;
  // The head coach reads 30 days of training and food in full, older history summarized, and their own notes, fresh for every message.
  const head = headCoach(prefs);
  // `day`: the date open on the Nutrition tab when the chat was opened there (today otherwise).
  /* Substances (Settings → Substances): drinks from the food log (or the day's count with food tracking off),
     cannabis days and the lifter's own substances, each only while tracked. Food entries are loaded for the
     last 120 days, so drinks older than that don't show. */
  const track = tracked(prefs);
  const wellnessOn = tracksAny(track);
  // Plain (not memoized): this is past the early returns above, where hooks can't go. It's one pass over the entries.
  const wellDays = wellnessOn ? wellnessDays({ entries: nutritionOn && track.alcohol ? food.entries : null, wellness, track }) : null;
  const setWellDay = (date, patch) => setWellness((w) => {
    const next = { ...(w[date] || {}), ...patch };
    Object.keys(next).forEach((k) => { if (!next[k]) delete next[k]; });
    const out = { ...w };
    if (Object.keys(next).length) out[date] = next; else delete out[date];
    return out;
  });
  // One of the lifter's own substances on a day: a count, 0 to clear it.
  const setOther = (date, id, n) => setWellness((w) => {
    const other = { ...(w[date]?.other || {}), [id]: Math.max(0, n) };
    if (!other[id]) delete other[id];
    const next = { ...(w[date] || {}), other };
    if (!Object.keys(other).length) delete next.other;
    const out = { ...w };
    if (Object.keys(next).length) out[date] = next; else delete out[date];
    return out;
  });
  const well = wellnessOn ? {
    days: wellDays, foodOn: nutritionOn, log: wellness, track,
    setCannabis: (date, on) => setWellDay(date, { cannabis: on }),
    setOther,
    setNone: (date, on) => setWellDay(date, { none: on }), // Today's "None": the day answered, with nothing
    setDrinks: (date, n) => setWellDay(date, { drinks: Math.max(0, n) }), // food tracking off only
    addDrink: (preset, date) => food.addEntry(drinkEntry(preset, date)),
    addAgain: (entry, date) => food.addEntry(againEntry(entry, date, nutritionFor)), // one more of a drink you've logged before
    removeDrink: (id) => food.removeEntry(id),
    updateDrink: (id, patch) => food.updateEntry(id, patch), // one fewer of an entry logged as several
    // For the sheet's "Something else": Add food, with Tank, over it.
    food: nutritionOn ? food : null, head, notify, targets: nutritionOn ? prefs.nutrition?.targets || null : null,
  } : null;
  // What GymBuddy works out from the log on its own (lib/knows.js): read by every coach, listed in Settings.
  const knows = prefs.knows || {};
  const learned = learnedNotes({ sessions, program, nutrition: nutritionOn ? prefs.nutrition : null, entries: nutritionOn ? food.entries : [], knows });
  const knowsOps = {
    declined: (lines) => setPrefs((p) => ({ ...p, knows: withDeclined(p.knows, lines) })),
    applied: (lines) => setPrefs((p) => ({ ...p, knows: withApplied(p.knows, lines) })),
    forget: (note) => setPrefs((p) => ({ ...p, knows: withForgotten(p.knows, note) })),
  };
  const buildHead = (day) => headContext({ sessions, program, weighins, profile: prefs.profile, phase: prefs.phase,
    n: nutritionOn ? prefs.nutrition : null, entries: nutritionOn ? food.entries : [], foodDays: nutritionOn ? food.history : {}, notes: thread.notes, learned, day, recovery,
    wellness: wellnessOn ? { entries: nutritionOn && track.alcohol ? food.entries : null, log: wellness, track } : null, cardio });
  const coachChat = { thread, buildHead, foodLog: nutritionOn ? food : null, recovery, learned, knowsOps };
  // `food`: the food log store while tracking is on (Today's quick add, Nutrition, Export), null while it's off.
  const common = { sessions, program, drafts, weighins, prefs, setPref, name, go, back, notify, onWeighin: logWeighin, onProgramChange: applyCoachProgram, nutrition, foodToday, food: nutritionOn ? food : null, well,
    head, coachNotes: thread.notes, coachLearned: learned, knowsOps, recovery, outside, outsideOps, cardio, cardioOps, onDiscardDraft: discardDraft };
  let view;
  switch (route.name) {
    case "session": {
      if (!allDays(program).includes(route.day) && route.day !== CUSTOM) { view = <Today {...common} />; break; }
      const existing = route.id ? sessions.find((s) => s.id === route.id) : null;
      if (route.id && !existing) { view = <Today {...common} />; break; }
      view = (
        <Session key={route.day + (route.id || "new")} {...common} day={route.day} existing={existing}
          draft={existing ? null : drafts[route.day]}
          onSaveDraft={saveDraft} onDiscardDraft={discardDraft}
          onFinish={finishSession} onUpdate={upsertSession} onDelete={deleteSession} />
      );
      break;
    }
    case "preview": {
      // The workout screen read-only, opened from Today's card: nothing logs until Start.
      if (!allDays(program).includes(route.day) || !program[route.day].exercises.length) { view = <Today {...common} />; break; }
      view = <Session key={"preview" + route.day} {...common} day={route.day} draft={drafts[route.day]} preview />;
      break;
    }
    case "review": {
      const current = route.id === latest.weekEnd;
      view = (
        <>
          <Today {...common} review={review} />
          <Suspense fallback={null}>
            <WeekReview key={route.id} weekEnd={route.id} current={current}
              fingerprint={fingerprint({ sessions, weighins, food: foodLog, recovery: ghOn ? recovery : null }, route.id)}
              head={head}
              onClose={() => back(href("today"))} />
          </Suspense>
        </>
      );
      break;
    }
    case "summary": {
      const s = sessions.find((x) => x.id === route.id);
      view = !s ? <Today {...common} />
        : s.ext ? <OutsideSummary key={s.id} {...common} session={s} past={route.past} coachChat={coachChat} onUpdate={upsertSession} onRemove={outsideOps.remove} />
        : <Summary key={s.id} {...common} session={s} past={route.past} coachChat={coachChat} onUpdate={upsertSession} />;
      break;
    }
    case "progress": view = <Progress key={route.open || "p"} {...common} open={route.open} />; break;
    case "lift": view = <Lift {...common} name={route.lift} />; break;
    case "settings": view = <Settings {...common} thread={thread} onRename={programOps.rename} />; break;
    case "program": view = listedDays(program).includes(route.day) ? <ProgramEditor {...common} day={route.day} ops={programOps} /> : <ProgramList {...common} onRename={programOps.rename} onAdd={programOps.addDay} />; break;
    case "export": view = <Export {...common} />; break;
    case "ai": view = <AiAssistants {...common} />; break;
    case "nutrition": {
      // Off: the tab explains itself and turns it on. Setup opens over the tab and returns to it.
      if (!nutritionOn && route.open !== "setup") { view = <NutritionOff {...common} />; break; }
      const closeSetup = () => go(href("nutrition"), { replace: true });
      view = (
        <>
          <Nutrition {...common} food={food} coachChat={coachChat} open={route.open} detail={route.detail} />
          {route.open === "setup" && (
            <NutritionSetup coach={head} prefs={prefs} program={program} sessions={sessions} weighins={weighins} name={name}
              onWeighin={(bw) => setWeighins((ws) => [...ws.filter((w) => w.date !== today()), { date: today(), bw }])}
              onSave={(n) => { setPref("nutrition", withTargetHistory(prefs.nutrition, n)); closeSetup(); notify("Targets saved"); }} onClose={closeSetup} />
          )}
        </>
      );
      break;
    }
    case "coaches": view = <Coaches key={(route.coach || "grid") + (route.mode || "")} {...common} coachChat={coachChat} openCoach={route.coach} openMode={route.mode} onSetupDone={finishSetup} onSetupProgress={saveSetupProgress} />; break;
    default: view = <Today {...common} review={review} />;
  }

  const showTabs = TAB_VIEWS.includes(route.name);
  const selectTab = (key) => go(href(key), { replace: true });
  const activeTab = route.name === "lift" ? "progress" : route.name;
  return (
    <div className="app">
      <ErrorBoundary resetKey={location.hash}><Suspense fallback={<Boot />}>{view}</Suspense></ErrorBoundary>
      {showTabs && <TabBar active={activeTab} onSelect={selectTab} nutrition={prefs.nutritionTab !== false} />}
      <SyncNote state={sync === "offline" || food.status === "offline" ? "offline" : slowSync ? "slow" : null} raised={showTabs} />
      <NamePrompt onName={setName} onSettled={onNameSettled} />
      {/* Meeting the week in review: once, on Today, after the welcome and a first workout or setup. */}
      {nameSettled && prefs.welcomed && !reviewPrefs(prefs).intro && route.name === "today" && (sessions.length > 0 || prefs.profile?.doneAt) && (
        <WeekReviewIntro settings={reviewPrefs(prefs)} onSave={(v) => { setPref("weekReview", v); if (!v.on) notify("Week in review off. Turn it on in Settings."); }} />
      )}
      {nameSettled && !prefs.welcomed && route.name !== "coaches" && (
        <Welcome name={name} onStart={(head) => { setPrefs((p) => ({ ...p, welcomed: true, headCoach: head })); go(href("coaches", head)); }} onLater={() => setPref("welcomed", true)} />
      )}
      <Toast toast={toast} onDismiss={() => setToast(null)} raised={route.name === "session"} />
    </div>
  );
}

