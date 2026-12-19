import React, { useMemo, useRef, useState } from "react";
import { InfoButton, PopMenu } from "../components/ui.jsx";
import { Scale, ArrowLeftRight, Check, X, Moon, Watch, Plus, Wine, Cannabis, CircleDot } from "lucide-react";
import { outsideStats, whenRecorded, isOutside } from "../lib/outside.js";
import Effort from "../components/Effort.jsx";
import { readiness, lowLine } from "../lib/recovery.js";
import { DAYS, CUSTOM, activeDays, readyDays, dayName } from "../data/program.js";
import { href } from "../lib/router.js";
import { COACHES, coachesFor } from "../data/coaches.js";
import SetupCard from "../components/SetupCard.jsx";
import { nextCoachToMeet } from "../lib/setup.js";
import { weighInEvery, phaseStatus, statusLine, PHASE_TYPES } from "../lib/phase.js";
import Coach from "../components/Coach.jsx";
import Face from "../components/Face.jsx";
import AddFood from "../components/AddFood.jsx";
import { WellnessLine } from "../components/WellnessSheet.jsx";
import { dayLine } from "../lib/wellness.js";
import { MEALS, mealForNow } from "../lib/nutrition.js";
import { ReviewChip } from "../components/WeekReviewIntro.jsx";
import { collapse } from "../lib/motion.js";
import { byDateDesc, bestSet, fmtW, num, shortDate, weekDates, today, nextDayAfter, bodyweightSeries, daysBetween, plural, readyToIncrease, nextGoal, fmtGoal, sessionSetCount, countRecords } from "../lib/util.js";

/* A workout untouched this long stops leading Today (the same 12 hours after which Session treats
   picking it back up as a new start). It's still kept, on a line of its own, until it's finished or discarded. */
const STALE_DRAFT = 12 * 3600e3;

export default function Today({ name, sessions, program, drafts, weighins, prefs, go, onWeighin, foodToday, food, notify, well, review, head, recovery, outside = [], outsideOps, cardio = [], cardioOps, onDiscardDraft }) {
  const sorted = useMemo(() => [...sessions].sort(byDateDesc), [sessions]);
  const fresh = (d) => drafts[d] && Date.now() - (drafts[d].updatedAt || 0) < STALE_DRAFT;
  const draftDay = [...activeDays(program), CUSTOM].find(fresh);
  const t = today();
  const [pick, setPick] = useState(loadPick);
  const [choosing, setChoosing] = useState(false);
  const changeBtn = useRef(null); // the Change button the swap menu grows out of (on the hero card, or the up-next line once done)
  // A swapped day holds for today only, until the next session is logged.
  const picked = pick && pick.date === t && pick.after === sessions.length && program[pick.day] ? pick.day : null;
  const suggested = nextDayAfter(sessions, program);
  const cardioToday = useMemo(() => cardio.filter((c) => c.date === t).sort((a, b) => a.start - b.start), [cardio, t]);
  // A workout in progress leads unless the lifter picked another day; that draft stays saved.
  const fallback = draftDay || suggested;
  const day = picked || fallback;
  const p = program[day];
  const pName = dayName(program, day);
  const draft = drafts[day];
  const lastOfDay = sorted.find((s) => s.day === day);
  // Trained today, and nothing else picked or under way: until midnight Today is a recap of that
  // workout, and the next one is a line under it (still there to start for a second session).
  const doneToday = sorted.filter((s) => s.date === t);
  const done = !picked && !draftDay && doneToday[0] ? doneToday[0] : null;
  // Last night was short or under-recovered for this lifter (Google Health): said once, before training today.
  const nightNote = prefs.googleHealth?.on && !sessions.some((s) => s.date === t) ? lowLine(readiness(recovery, t)) : null;
  const choose = (d) => {
    // After a workout even the day that's up next is a pick: it trades the recap for that day's card.
    const next = d === fallback && !done ? null : { date: t, day: d, after: sessions.length };
    setPick(next);
    try { next ? localStorage.setItem(PICK_KEY, JSON.stringify(next)) : localStorage.removeItem(PICK_KEY); } catch {}
    setChoosing(false);
  };
  // Tapping the card anywhere but its buttons looks through the day's lifts before starting.
  const canPreview = day !== CUSTOM && p.exercises.length > 0;
  const openPreview = (e) => { if (canPreview && !e.target.closest("a, button")) go(href("preview", day)); };
  const HeroText = canPreview ? "a" : "div";

  const weigh = useWeighIn(sessions, weighins, prefs?.phase);
  const lastDone = (d) => { const last = sorted.find((s) => s.day === d); return last ? `last done ${shortDate(last.date)}` : "not done yet"; };

  const loggedIn = (dr) => Object.values(dr?.grid || {}).reduce((a, rows) => a + rows.filter((r) => r.done).length, 0);
  const setsLogged = loggedIn(draft);
  // An old workout never finished, for another day than the card's: kept out of the way, not in charge.
  const staleDay = [...activeDays(program), CUSTOM].find((d) => d !== day && drafts[d] && !fresh(d));
  const plannedSets = p.exercises.reduce((a, e) => a + e.sets, 0);
  const crew = useMemo(() => coachesFor(p.exercises.map((e) => e.n)), [p]);
  const daysOff = sorted[0] ? daysBetween(sorted[0].date, t) : null;
  // The coach up top is the head coach: tapping them opens your conversation.
  const lead = head || crew[0];

  /* Typical length of this day, from sessions with both start and finish times. */
  const usualMins = useMemo(() => {
    const mins = sessions.filter((s) => s.day === day && s.startedAt && s.finishedAt)
      .map((s) => (s.finishedAt - s.startedAt) / 60000).filter((m) => m >= 5 && m <= 240);
    return mins.length ? Math.round(mins.reduce((a, m) => a + m, 0) / mins.length) : null;
  }, [sessions, day]);

  // Lifts that earned more weight lead the list; the rest show the set that beats last time's best.
  // After a short or under-recovered night the targets are last time's best, as the workout will be.
  const easy = !!nightNote;
  const targets = useMemo(() => p.exercises.map((ex) => {
    const prior = sorted.find((s) => s.sets[ex.n]?.length);
    const best = prior && bestSet(prior.sets[ex.n]);
    if (!best) return null;
    return easy
      ? { n: ex.n, best, next: ex.next, bump: null, goal: { w: best.w, r: best.r, sets: 1 } }
      : { n: ex.n, best, next: ex.next, bump: readyToIncrease(ex, prior.sets[ex.n]), goal: nextGoal(ex, prior.sets[ex.n]) };
  }).filter(Boolean).sort((a, b) => !!(b.next || b.bump) - !!(a.next || a.bump)).slice(0, 3), [p, sorted, easy]);

  const week = weekDates();
  const byDate = useMemo(() => {
    const m = {};
    sessions.forEach((s) => { m[s.date] ||= s.day; });
    return m;
  }, [sessions]);
  const doneThisWeek = week.filter((d) => byDate[d]).length;

  // The coach up top (lead, below) is shown once: the card's "on deck" row names the rest of the day's crew.
  const deck = crew.filter((id) => id !== (head || crew[0]));
  const names = deck.map((id) => COACHES[id].name);
  const onDeck = names.length <= 2 ? names.join(" & ") : `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
  // The name appears once: in the headline on odd days, in the coach's hello on even days (and
  // always in the hello when a workout's in progress, since that headline has no name).
  const nameInTitle = !draft && Math.floor(new Date(t + "T12:00:00").getTime() / 864e5) % 2 === 1;
  const to = name && nameInTitle ? `, ${name}` : "";
  const doneName = done && (done.day === CUSTOM ? (done.ext?.name || "Workout") : (program[done.day] ? dayName(program, done.day) : "Workout"));
  /* The headline says what the card under it doesn't: where the week stands. The card already names the
     day, what's in progress and what was done (audit 2026-11-28: "Push" twice in the first 450pt). */
  const aim = prefs?.profile?.days || readyDays(program).length;
  const goalHit = doneThisWeek >= aim;
  const next = doneThisWeek + (byDate[t] ? 0 : 1); // the week's count once today's workout is in (a second one today adds no day)
  const headline = draft ? (goalHit ? `Finish this one${to}. It's a bonus.` : `Finish this one${to} and that's ${next} of ${aim} this week.`)
    : done ? (goalHit ? `Week goal hit${to}. Rest up.` : `${doneThisWeek} of ${aim} this week${to}. Rest up.`)
    : daysOff != null && daysOff >= 5 ? `${daysOff} days off${to}. Back to it.`
    : sessions.length === 0 ? `First workout${to}. Let's lift.`
    : goalHit ? `Week goal hit${to}. Anything now is a bonus.`
    : doneThisWeek === 0 ? `New week${to}. Let's get the first one in.`
    : `${doneThisWeek} of ${aim} this week${to}. Let's make it ${next}.`;

  return (
    <main className="screen has-tabs">
      <header className="top today-top">
        <div className="today-row">
          <span className="lbl">{new Date(t + "T12:00:00").toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}</span>
          {/* The coach and their hello read as one unit; the hello also shows the coach is tappable.
              When the week in review is out, the coach hands it over instead of saying hello. */}
          <div className="today-coach" style={{ "--c": COACHES[lead]?.color }}>
            {review
              ? <ReviewChip weekEnd={review.weekEnd} glow={review.glow} />
              : <a className="coach-hello" href="#/coaches" aria-hidden="true" tabIndex={-1}>{greeting(nameInTitle ? null : name, daysOff)}</a>}
            <a className="coach-link" href="#/coaches" aria-label={nextCoachToMeet(prefs) ? "Meet your coaches" : "Talk to your head coach"}>
              {/* 5+ days away and the lead coach misses you. */}
              <Face id={lead} mood={daysOff != null && daysOff >= 5 ? "sleepy" : "idle"} size={34} badge decorative />
            </a>
          </div>
          <InfoButton screen="today" />
        </div>
        <h1>{headline}</h1>
      </header>

      <div className="body" data-day={done ? done.day : day}>
        {sessions.length === 0 && <SetupCard prefs={prefs} glow />}
        {/* A workout recorded on the watch that GymBuddy didn't log: one tap counts it as the day it most
            likely was (the one up next), so the rotation moves on. Newest first, one at a time. */}
        {outside[0] && outsideOps && <OutsideCard key={outside[0].id} w={outside[0]} more={outside.length - 1} guess={suggested} program={program} ops={outsideOps} />}
        {done ? (isOutside(done)
          ? <OutsideDoneCard session={done} name={doneName} detail={done.day === CUSTOM ? null : program[done.day]?.detail} onEffort={(n) => outsideOps?.effort(done, n)} />
          : <DoneCard session={done} sessions={sessions} name={doneName} detail={done.day === CUSTOM ? null : program[done.day]?.detail} />) : (
        <section className={"hero-card" + (canPreview ? " can-preview" : "")} aria-label={draft ? `${pName} in progress` : `Up next: ${pName}`} onClick={openPreview}>
          <div className="hero-top">
            <span className="pill day-lbl">{draft ? `In progress · ${plural(setsLogged, "set")} logged` : day === CUSTOM ? "Today · Custom workout" : `${picked ? "Today" : "Up next"} · Day ${readyDays(program).indexOf(day) + 1 || activeDays(program).indexOf(day) + 1}`}</span>
            <button ref={changeBtn} type="button" className="pill hero-switch" data-help="change" onClick={() => setChoosing(true)} aria-haspopup="menu" aria-expanded={choosing}>
              <ArrowLeftRight size={14} strokeWidth={2.6} aria-hidden="true" />Change
            </button>
          </div>
          {/* The day's name is the link for keyboards and screen readers; a tap anywhere on the card works too. */}
          <HeroText className="hero-text" {...(canPreview ? { href: href("preview", day), "data-help": "preview" } : {})}>
            <span className={"hero-day" + (pName.length > 6 ? " long" : "")}>{pName}</span>
            <span className="hero-meta">{p.detail}{lastOfDay ? ` · last done ${shortDate(lastOfDay.date)}` : ""}</span>
          </HeroText>
          {p.exercises.length > 0 && (
            <>
              <div className="hero-pills">
                <span className="pill">{plural(p.exercises.length, "lift")}</span>
                <span className="pill">{plannedSets} sets</span>
                {usualMins && <span className="pill">~{usualMins} min</span>}
              </div>
              {deck.length > 0 && (
                <div className="hero-coaches">
                  <span className="coach-stack">{deck.slice(0, 3).map((id) => <span key={id} className="coach-chip"><Coach id={id} size={32} still badge decorative /></span>)}</span>
                  <span>{onDeck} {deck.length === 1 ? "is" : "are"} on deck</span>
                </div>
              )}
            </>
          )}
          <a className="btn hero-cta" data-help="start" href={href("session", day)}>{draft ? `Resume ${pName}` : "Start lifting"}</a>
          {/* The exception, asked quietly: most workouts in progress get finished. Undo is in the toast. */}
          {draft && <p className="hero-quiet">Not finishing it? <button type="button" onClick={() => onDiscardDraft(day)}>Discard</button></p>}
        </section>
        )}

        {staleDay && (
          <div className="card up-next" data-day={staleDay}>
            <span className="dot" aria-hidden="true" />
            <span className="name">{staleDay === CUSTOM ? "Custom workout" : dayName(program, staleDay)} isn't finished
              <span className="sub">{drafts[staleDay].date ? `${shortDate(drafts[staleDay].date)} · ` : ""}{plural(loggedIn(drafts[staleDay]), "set")} logged</span></span>
            <button type="button" className="pill" onClick={() => onDiscardDraft(staleDay)}>Discard</button>
            <a className="pill up-next-go" href={href("session", staleDay)}>Resume</a>
          </div>
        )}

        {done && (
          <div className="card up-next" data-day={day}>
            <span className="dot" aria-hidden="true" />
            <span className="name">Up next: {pName}<span className="sub detail">{day === CUSTOM ? "Custom workout" : p.detail}</span></span>
            <button ref={changeBtn} type="button" className="pill" data-help="change" onClick={() => setChoosing(true)} aria-haspopup="menu" aria-expanded={choosing}>Change</button>
            <a className="pill up-next-go" data-help="start" href={href("session", day)} aria-label={`Start ${pName} anyway`}>Start</a>
          </div>
        )}

        {/* Cardio recorded on the watch today: added on its own, never the day's workout unless they say so. */}
        {cardioOps && cardioToday.length > 0 && <CardioCard list={cardioToday} ops={cardioOps}
          countAs={!draftDay && !doneToday.length && cardioToday.length === 1 && suggested ? { day: suggested, name: suggested === CUSTOM ? "a workout" : dayName(program, suggested) } : null} />}

        {/* Food tracking on: where the day stands, and the meal that fits the time one tap away. The full log is on Nutrition. */}
        {/* Alcohol and cannabis on: one quiet line that asks about last night (before noon) or today, and says
            what's logged once there's something. The food card's second row, or on its own with food tracking off. */}
        {foodToday && food && <FoodCard day={foodToday} food={food} head={head} notify={notify} footer={well ? <WellnessLine well={well} inCard /> : null} />}
        {well && !(foodToday && food) && <WellnessLine well={well} />}

        {/* Change: the options grow out of the button as a menu (a sheet was a long trip for one tap). */}
        <PopMenu open={choosing} anchor={changeBtn} onClose={() => setChoosing(false)} label="Train something else"
          caption={draftDay ? `Your ${dayName(program, draftDay)} workout in progress stays saved. Tap it to pick back up.` : "Your rotation picks back up after you log it."}>
              {[...activeDays(program), CUSTOM].map((d) => d !== CUSTOM && !program[d].exercises?.length ? (
                /* Added in Settings, no lifts yet: there's nothing to train, so the row says so and opens it to fill in. */
                <button key={d} type="button" role="menuitem" className="menu-item" data-day={d} data-empty onClick={() => { setChoosing(false); go(href("settings", "program", d)); }}>
                  <span className="dot" aria-hidden="true" />
                  <span className="name">{dayName(program, d)}
                    <span className="sub detail">No lifts yet · Add some</span></span>
                </button>
              ) : (
                <button key={d} type="button" role="menuitemradio" className="menu-item" data-day={d} aria-checked={d === day} onClick={() => choose(d)}>
                  <span className="dot" aria-hidden="true" />
                  <span className="name">{d === CUSTOM ? "Custom workout" : dayName(program, d)}{drafts[d] ? " · in progress" : d === suggested ? " · up next" : ""}
                    <span className="sub detail">{d === CUSTOM ? "Start empty and add any lifts or cardio." : `${program[d].detail} · ${lastDone(d)}`}</span></span>
                  {d === day && <Check size={18} strokeWidth={2.6} aria-hidden="true" />}
                </button>
              ))}
        </PopMenu>

        {/* After a short or under-recovered night only: one quiet line, never a warning. */}
        {nightNote && <p className="night-note"><Moon size={15} aria-hidden="true" /><span>{nightNote} Match last time today; save the PR for a better night.</span></p>}

        {/* One nudge at a time under the hero: a due weigh-in, then coach setup, then the bulk/cut line. */}
        {weigh.due ? <WeighIn {...weigh} onSave={onWeighin} />
          : sessions.length > 0 && nextCoachToMeet(prefs) ? <SetupCard prefs={prefs} />
          : prefs?.phase ? <PhaseLine phase={prefs.phase} sessions={sessions} weighins={weighins} />
          : null}

        {targets.length > 0 && !done && (
          <section className="section">
            <h2 className="lbl">Today's targets</h2>
            <div className="card-list">
              {targets.map((x) => (
                <a key={x.n} className="card-row" href={href("lift", x.n)}>
                  <span className="name">{x.n}</span>
                  {/* A weight taken from the coach's walkthrough comes first. */}
                  {x.next
                    ? <span className={x.next.w > x.best.w ? "v up" : "v"} aria-label={`Start at ${fmtW(x.next.w)} pounds`}>{x.next.w > x.best.w ? "↑ " : x.next.w < x.best.w ? "↓ " : ""}{fmtW(x.next.w)} lb</span>
                    : x.bump
                    ? <span className="v up" aria-label={`Go up to ${fmtW(x.bump.to)} pounds`}>↑ {fmtW(x.bump.to)} lb</span>
                    : <span className="v">{fmtGoal(x.goal)}</span>}
                </a>
              ))}
            </div>
          </section>
        )}

        <section className="section">
          {/* The count is in the headline; the strip shows which days. */}
          <div className="section-head"><h2 className="lbl">This week</h2></div>
          <div className="week" data-help="week">
            {week.map((d) => {
              const dd = byDate[d];
              const label = new Date(d + "T12:00:00").toLocaleDateString(undefined, { weekday: "narrow" });
              const w = well?.days[d]; // alcohol and cannabis on: marked under the day
              return (
                <div key={d} className={"wd" + (d === t ? " now" : "")} data-day={dd || undefined}
                  aria-label={`${new Date(d + "T12:00:00").toLocaleDateString(undefined, { weekday: "long" })}: ${dd ? dayName(program, dd) : "rest"}${w ? `, ${dayLine(w)}` : ""}`}>
                  <i className={dd ? "on" : ""} />{label}
                  {well && (
                    <span className="wd-marks" aria-hidden="true">
                      {w?.drinks > 0 && <span className="cal-mark drinks"><Wine size={11} strokeWidth={2.8} />{w.drinks}</span>}
                      {w?.cannabis && <span className="cal-mark weed"><Cannabis size={11} strokeWidth={2.8} /></span>}
                      {w?.other.length > 0 && <span className="cal-mark own"><CircleDot size={11} strokeWidth={2.8} />{w.other.length > 1 ? w.other.length : ""}</span>}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </main>
  );
}

/** Today's food in one row: calories left (or over) and protein to go, tapped through to Nutrition, and a button
    for the meal that fits the time of day. Add food opens over Today with that meal picked and the others a tap away. */
function FoodCard({ day, food, head, notify, footer = null }) {
  const [adding, setAdding] = useState(null); // meal id
  const { sum, targets: t } = day;
  const left = Math.round(t.kcal - sum.kcal);
  const protein = Math.round(t.protein - sum.protein);
  const empty = sum.kcal <= 0;
  const fmt = (n) => n.toLocaleString();
  const status = empty ? "Nothing logged yet" : left >= 0 ? `${fmt(left)} kcal left` : `${fmt(-left)} kcal over`;
  const sub = empty ? `${fmt(t.kcal)} kcal and ${t.protein} g protein to go` : protein > 0 ? `${protein} g protein to go` : "Protein done for today";
  const meal = mealForNow();
  const label = MEALS.find((m) => m.id === meal)?.label;
  const R = 16, C = 2 * Math.PI * R, pct = Math.min(1, Math.max(0, sum.kcal / t.kcal));
  return (
    <section className="card food-card" data-help="food" aria-label="Food today">
      <div className="food-card-main">
      <a className="food-card-link" href={href("nutrition")}>
        <svg viewBox="0 0 40 40" className="food-card-ring" aria-hidden="true">
          <circle cx="20" cy="20" r={R} className="ring-bg" />
          {pct > 0 && <circle cx="20" cy="20" r={R} className={"ring-fg" + (left < 0 ? " over" : "")} strokeDasharray={`${pct * C} ${C}`} transform="rotate(-90 20 20)" />}
        </svg>
        <span className="food-card-text"><b>{status}</b><span>{sub}</span></span>
      </a>
      <button type="button" className="btn btn-ink food-card-add" onClick={() => setAdding(meal)} aria-label={`Add food to ${label}`}>
        <Plus size={16} strokeWidth={3} aria-hidden="true" />{label}
      </button>
      </div>
      {footer}
      {adding && <AddFood food={food} head={head} meal={adding} date={today()} targets={t} notify={notify} pickMeal onClose={() => setAdding(null)} />}
    </section>
  );
}

/** Today's finished workout, in place of the next one: what was done, and the way back to its summary. */
function DoneCard({ session, sessions, name, detail }) {
  const mins = session.startedAt && session.finishedAt ? Math.max(1, Math.round((session.finishedAt - session.startedAt) / 60000)) : null;
  const lifts = Object.values(session.sets).filter((v) => v.length).length;
  const prs = countRecords(sessions, session);
  return (
    <section className="hero-card" aria-label={`${name} done today`}>
      <div className="hero-top">
        <span className="pill day-lbl"><Check size={14} strokeWidth={3} aria-hidden="true" />Done today</span>
      </div>
      <a className="hero-text" href={href("summary", session.id)}>
        <span className={"hero-day" + (name.length > 6 ? " long" : "")}>{name}</span>
        {detail && <span className="hero-meta">{detail}</span>}
      </a>
      <div className="hero-pills">
        <span className="pill">{plural(lifts, "lift")}</span>
        <span className="pill">{plural(sessionSetCount(session), "set")}</span>
        {mins && <span className="pill">{mins} min</span>}
        {prs > 0 && <span className="pill">{plural(prs, "PR")}</span>}
      </div>
      <a className="btn hero-cta" href={href("summary", session.id)}>See summary</a>
    </section>
  );
}

/** A workout from Google Health to count: what the watch recorded, a guess at the day with one tap to
    take it, and quieter ways to pick another day or leave it out. */
function OutsideCard({ w, more, guess, program, ops }) {
  const [choosing, setChoosing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const card = useRef(null), other = useRef(null);
  // Counted or skipped, the card folds away so what's below slides up (the next one, if any, takes its place).
  const fold = async (then) => { if (leaving) return; setLeaving(true); setChoosing(false); await collapse(card.current); then(); };
  const gName = dayName(program, guess);
  return (
    <section ref={card} className="card outside-card" data-day={guess} aria-label={`${w.name} from Google Health`} inert={leaving ? "" : undefined}>
      <span className="outside-src"><Watch size={14} strokeWidth={2.6} aria-hidden="true" />From Google Health · {whenRecorded(w.start)}{more > 0 ? ` · ${more} more` : ""}</span>
      <div className="outside-what">
        <b>{w.name}</b>
        <span>{outsideStats(w)}</span>
      </div>
      <p className="outside-ask">Not logged in GymBuddy. Count it as your {gName} day?</p>
      <button type="button" className="btn btn-day outside-count" onClick={() => fold(() => ops.count(w, guess))}>Count as {gName}</button>
      <div className="outside-quiet">
        <button ref={other} type="button" className="btn-quiet" onClick={() => setChoosing(true)} aria-haspopup="menu" aria-expanded={choosing}>Different day</button>
        <button type="button" className="btn-quiet" onClick={() => fold(() => ops.skip(w))}>Skip</button>
      </div>
      <PopMenu open={choosing} anchor={other} onClose={() => setChoosing(false)} label={`Count ${w.name} as`}
        caption="It moves your rotation on like a logged workout. Other counts it without using up a day.">
        {[...activeDays(program), CUSTOM].map((d) => (
          <button key={d} type="button" role="menuitem" className="menu-item" data-day={d} onClick={() => fold(() => ops.count(w, d))}>
            <span className="dot" aria-hidden="true" />
            <span className="name">{d === CUSTOM ? "Other" : dayName(program, d)}{d === guess ? " · up next" : ""}
              <span className="sub detail">{d === CUSTOM ? "Counts as a workout, doesn't use up a day" : program[d].detail}</span></span>
          </button>
        ))}
      </PopMenu>
    </section>
  );
}

/** Today's cardio from the watch: what it was, a way to take it off, and (only when nothing else was done
    today) the exception asked quietly: was it the day's workout? */
function CardioCard({ list, ops, countAs }) {
  return (
    <section className="card cardio-card" aria-label="Cardio today">
      <span className="outside-src"><Watch size={14} strokeWidth={2.6} aria-hidden="true" />Cardio today · from Google Health</span>
      {list.map((c) => (
        <div key={c.id} className="cardio-row">
          <span className="cardio-what"><b>{c.name}</b><span>{outsideStats(c)}</span></span>
          <button type="button" className="btn-quiet" onClick={() => ops.remove(c)} aria-label={`Remove ${c.name}`}>Remove</button>
        </div>
      ))}
      <p className="cardio-note">Extra to your program: it doesn't count toward the week.</p>
      {countAs && <p className="cardio-ask">Was this your workout today? <button type="button" onClick={() => ops.count(list[0], countAs.day)}>Count as {countAs.name}</button></p>}
    </section>
  );
}

/** Today's counted outside workout: what the watch recorded, and how hard it felt (Google doesn't share
    its own rating, so it's asked here). The rating is optional and can be changed. */
function OutsideDoneCard({ session, name, detail, onEffort }) {
  const x = session.ext;
  return (
    <section className="hero-card" aria-label={`${name} done today`}>
      <div className="hero-top">
        <span className="pill day-lbl"><Check size={14} strokeWidth={3} aria-hidden="true" />Done today</span>
      </div>
      <a className="hero-text" href={href("summary", session.id)}>
        <span className={"hero-day" + (name.length > 6 ? " long" : "")}>{name}</span>
        <span className="hero-meta">{[x.name !== name && x.name, detail].filter(Boolean).join(" · ") || "From Google Health"}</span>
      </a>
      <div className="hero-pills">
        <span className="pill">{x.mins} min</span>
        {x.kcal && <span className="pill">{x.kcal.toLocaleString()} kcal</span>}
        {(session.hr?.avg || x.hrAvg) && <span className="pill">avg {session.hr?.avg || x.hrAvg} bpm</span>}
      </div>
      <Effort value={session.effort} onSave={onEffort} />
      <a className="btn hero-cta" href={href("summary", session.id)}>See summary</a>
    </section>
  );
}

/** Weekly nudge: shows when the last bodyweight (weigh-in or session) is 7+ days old, or there is none. */
const PICK_KEY = "ironlog-today-pick";
/** The top-right coach's hello: by time of day, or "missed you" after 5+ days off (the sleepy face). */
function greeting(name, daysOff) {
  const who = name ? `, ${name}` : "";
  if (daysOff != null && daysOff >= 5) return name ? `Missed you${who}` : "Missed you!";
  const h = new Date().getHours();
  return h < 12 ? `Morning${who}!` : h < 17 ? (name ? `Hey ${name}!` : "Hey there!") : `Evening${who}!`;
}

const SKIP_KEY = "ironlog-weigh-skip"; // the Sunday of the skipped week, or "d:<date>" for a skip during a phase
function loadPick() {
  try { return JSON.parse(localStorage.getItem(PICK_KEY)) || null; } catch { return null; }
}

/** Whether the weigh-in nudge is due, and what it needs. Today uses `due` to pick the one nudge it shows. */
function useWeighIn(sessions, weighins, phase) {
  const series = useMemo(() => bodyweightSeries(sessions, weighins), [sessions, weighins]);
  const last = series[series.length - 1];
  const t = today();
  // Weekly normally; every few days during a bulk or cut (never daily, though daily logging works).
  const every = weighInEvery(phase);
  // ✕ skips until next Sunday, or for a couple of days during a phase.
  const week = weekDates()[0];
  const skipMark = phase ? `d:${t}` : week;
  const [skipped, setSkipped] = useState(() => {
    try {
      const v = localStorage.getItem(SKIP_KEY);
      return v === week || (!!phase && !!v?.startsWith("d:") && daysBetween(v.slice(2), t) < 2);
    } catch { return false; }
  });
  const skip = () => {
    try { localStorage.setItem(SKIP_KEY, skipMark); } catch {}
    setSkipped(true);
  };
  return { due: !skipped && !(last && daysBetween(last.date, t) < every), last, skip };
}

function WeighIn({ last, skip, onSave }) {
  const t = today();
  const [bw, setBw] = useState("");
  const ago = last ? daysBetween(last.date, t) : null;
  const value = parseFloat(bw);
  const valid = value > 0 && value < 1000;
  // Saved or skipped, the card folds away so what's below slides up, then it's gone.
  const card = useRef(null);
  const [closing, setClosing] = useState(false);
  const fold = async (then) => { setClosing(true); await collapse(card.current); then(); };
  const save = (e) => {
    e.preventDefault();
    if (!valid || closing) return;
    const w = Math.round(value * 10) / 10;
    fold(() => { onSave(t, w); setBw(""); });
  };
  return (
    <form ref={card} className="weigh" data-help="weigh" onSubmit={save} aria-label="Weekly weigh-in" inert={closing ? "" : undefined}>
      <span className="weigh-icon" aria-hidden="true"><Scale size={22} /></span>
      <div className="weigh-text">
        <b>Weigh-in due</b>
        <span className="small muted">{last ? `Last: ${num(last.bw)} lb · ${plural(ago, "day")} ago` : "Log your bodyweight to start the chart"}</span>
      </div>
      {/* Field and Save wrap together, so Save never ends up on a line of its own. */}
      <span className="weigh-act">
        <label className="weigh-field">
          <span className="sr-only">Bodyweight in pounds</span>
          <input id="weigh-bw" type="number" inputMode="decimal" step="0.1" placeholder={last ? num(last.bw) : "—"} value={bw} onChange={(e) => setBw(e.target.value)} />
          <span className="u">lb</span>
        </label>
        <button type="submit" className="btn weigh-save" disabled={!valid}>Save</button>
      </span>
      <button type="button" className="weigh-skip" onClick={() => !closing && fold(skip)} aria-label="Skip this week's weigh-in"><X size={14} strokeWidth={3} aria-hidden="true" /></button>
    </form>
  );
}

/** One quiet line about the bulk or cut; the detail lives on Progress. */
function PhaseLine({ phase, sessions, weighins }) {
  const s = phaseStatus(phase, sessions, weighins);
  return (
    <a className="card phase-line" href={href("progress", "trends")}>
      <b>{PHASE_TYPES[phase.type].label} · week {s.week} of {s.weeks}</b>
      <span>{statusLine(phase, s)}</span>
    </a>
  );
}
