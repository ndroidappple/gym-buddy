import React, { useMemo, useState } from "react";
import { EmptyState } from "../components/ui.jsx";
import { Pencil, ChevronLeft, ChevronRight, ChevronDown, Wine, Cannabis, CircleDot, Check, Watch } from "lucide-react";
import { sumDays, dayLine, drinksLabel, alcoholOf, drinksFor, drinkKey, drinkName, drinkUnits, trackedPhrase, yourDrinks, STANDARD_DRINK } from "../lib/wellness.js";
import WellnessSheet from "../components/WellnessSheet.jsx";
import { WINDOW_DAYS } from "../lib/food.js";
import { allDays, CUSTOM, dayName } from "../data/program.js";
import { href } from "../lib/router.js";
import { outsideStats, effortWord } from "../lib/outside.js";
import { fmtSet, bestSet, byDateDesc, longDate, shortDate, weekDates, compact, sessionVolume, sessionSetCount, plural, priorSessions, allTimeBest, bestE1rm, e1rm, num, fmtMax, today, iso, daysBetween } from "../lib/util.js";

/** Progress → Workouts: every logged workout as a list or a month calendar, filterable by day.
    The list/calendar switch lives in the Progress header (`calendar`). */
export default function Workouts({ sessions, program, calendar, heart = false, well = null, calendarToggle = null, cardio = [], cardioOps = null }) {
  const [filter, setFilter] = useState(null);
  const sorted = useMemo(() => [...sessions].sort(byDateDesc), [sessions]);
  const shown = filter ? sorted.filter((s) => s.day === filter) : sorted;
  // Cardio from the watch sits among the workouts on its day (not under a day's filter: it isn't one).
  const listed = useMemo(() => (filter ? shown : [...shown, ...cardio.map((c) => ({ ...c, cardio: true, finishedAt: c.end }))].sort(byDateDesc)), [shown, cardio, filter]);

  // Per session, the lifts that set a record: which set did it, the new best est. max and the old one.
  const prs = useMemo(() => {
    const m = {};
    sessions.forEach((s) => {
      const prior = priorSessions(sessions, s);
      const hits = {};
      Object.entries(s.sets).forEach(([n, sets]) => {
        const was = allTimeBest(prior, n);
        const now = bestE1rm(sets);
        if (!was || now <= was + 0.05) return;
        const idx = sets.findIndex((x) => x.w != null && x.r != null && Math.abs(e1rm(x.w, x.r) - now) < 0.01);
        hits[n] = { idx, now, was };
      });
      m[s.id] = hits;
    });
    return m;
  }, [sessions]);

  return (
    <>
      {sessions.length === 0 ? (
        <EmptyState title="No workouts yet" action="Start your first workout" href="#/today">
          Every workout you log shows up here: sets, total weight lifted and any PRs. Tap the pencil on one to fix a mistake.
        </EmptyState>
      ) : (<>
      {/* The day filter scrolls; the list/calendar switch stays at its end. */}
      <div className="filters-row">
      <div className="filters" role="group" aria-label="Filter by day">
        <button className="chip" aria-pressed={!filter} onClick={() => setFilter(null)}>All</button>
        {[...allDays(program), CUSTOM].filter((d) => !program[d].off || sessions.some((x) => x.day === d)).filter((d) => d !== CUSTOM || sessions.some((x) => x.day === d)).map((d) => (
          <button key={d} className="chip" data-day={d} aria-pressed={filter === d} onClick={() => setFilter(filter === d ? null : d)}>
            <span className="dot" aria-hidden="true" />{dayName(program, d)}
          </button>
        ))}
      </div>
      {calendarToggle}
      </div>

      {calendar
        ? <MonthCalendar sessions={shown} program={program} prs={prs} heart={heart} well={well} cardio={filter ? [] : cardio} cardioOps={cardioOps} />
        : (
          <>
            {shown.length === 0 && <p className="muted">No {filter ? dayName(program, filter) : ""} sessions logged yet.</p>}
            {byWeek(listed).map((w, wi) => {
              const lifts = w.sessions.filter((s) => !s.cardio), extra = w.sessions.length - lifts.length;
              return (
                <section key={w.start} className="hist-week" aria-label={w.label}>
                  <h2 className="lbl hist-week-head"><span>{w.label}</span><span className="hist-week-n">{[lifts.length && plural(lifts.length, "workout"), extra && `${extra} cardio`].filter(Boolean).join(" · ")}</span></h2>
                  {w.sessions.map((s) => (s.cardio ? <CardioHistCard key={s.id} c={s} ops={cardioOps} />
                    : <HistCard key={s.id} s={s} program={program} prs={prs} heart={heart} defaultOpen={wi === 0 && s === lifts[0]} />))}
                </section>
              );
            })}
          </>
        )}
      </>)}
    </>
  );
}

/* A month grid (Sunday first, like Today's week) with a dot per workout in that day's colour.
   Tapping a day shows its workouts below, as the same cards the list uses. With wellness on, a row
   under the dots marks alcohol (with the drink count) and cannabis; chips above the grid hide any layer. */
const LAYERS_KEY = "ironlog-cal-layers";
const readLayers = () => { try { return { workouts: true, drinks: true, cannabis: true, other: true, ...JSON.parse(localStorage.getItem(LAYERS_KEY)) }; } catch { return { workouts: true, drinks: true, cannabis: true, other: true }; } };
function MonthCalendar({ sessions, program, prs, heart, well, cardio = [], cardioOps }) {
  const [layers, setLayers] = useState(readLayers);
  const [logging, setLogging] = useState(false); // the log sheet, for the picked day
  const flip = (k) => { const next = { ...layers, [k]: !layers[k] }; setLayers(next); try { localStorage.setItem(LAYERS_KEY, JSON.stringify(next)); } catch {} };
  const wd = well?.days || {};
  const tr = well?.track;
  const show = { workouts: !well || layers.workouts, drinks: !!tr?.alcohol && layers.drinks, cannabis: !!tr?.cannabis && layers.cannabis, other: !!tr?.custom.length && layers.other };
  const byDate = useMemo(() => {
    const m = {};
    sessions.forEach((s) => { (m[s.date] ||= []).push(s); });
    return m;
  }, [sessions]);
  const cardioBy = useMemo(() => {
    const m = {};
    cardio.forEach((c) => { (m[c.date] ||= []).push(c); });
    Object.values(m).forEach((l) => l.sort((a, b) => a.start - b.start));
    return m;
  }, [cardio]);
  const latest = sessions[0]?.date; // sessions arrive newest first
  const [picked, setPicked] = useState(latest || today());
  const [month, setMonth] = useState(() => (latest || today()).slice(0, 7)); // "YYYY-MM"

  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1, 12);
  const lead = first.getDay(); // days of the previous month before the 1st, Sunday-first
  const daysIn = new Date(y, m, 0).getDate();
  // Whole weeks: the first row starts on the Sunday before the 1st and the last ends on a Saturday, so
  // the days either side of the month (often the current week) stay visible and tappable.
  const cells = Array.from({ length: Math.ceil((lead + daysIn) / 7) * 7 }, (_, i) => iso(new Date(y, m - 1, 1 - lead + i, 12)));
  const inMonth = cells.filter((d) => d.startsWith(month));
  const shift = (n) => { const d = new Date(y, m - 1 + n, 1, 12); setMonth(iso(d).slice(0, 7)); };
  const t = today();
  const count = inMonth.filter((d) => byDate[d]).length;
  const monthWell = well ? sumDays(Object.fromEntries(inMonth.filter((d) => wd[d]).map((d) => [d, wd[d]]))) : null;
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2023, 11, 31 + i).toLocaleDateString(undefined, { weekday: "narrow" }));

  return (
    <>
      <section className="card cal" aria-label="Workout calendar">
        <div className="cal-head">
          <button className="icon-btn" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft size={20} /></button>
          <div className="cal-title">
            <b>{first.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</b>
            <span>{plural(count, "workout day")}</span>
            {monthWell && <span className="cal-well">{[
              tr.alcohol && <React.Fragment key="a">{plural(monthWell.drinkDays, "drinking day")}{monthWell.drinks ? <> <span className="nowrap">({drinksLabel(monthWell.drinks)})</span></> : ""}</React.Fragment>,
              tr.cannabis && <span key="c" className="nowrap">{plural(monthWell.cannabisDays, "cannabis day")}</span>,
              ...tr.custom.map((c) => <span key={c.id} className="nowrap">{c.name.toLowerCase()} {plural(monthWell.other[c.name]?.days || 0, "day")}</span>),
            ].filter(Boolean).map((x, i) => <React.Fragment key={i}>{i > 0 && " · "}{x}</React.Fragment>)}</span>}
          </div>
          <button className="icon-btn" onClick={() => shift(1)} aria-label="Next month" disabled={month >= t.slice(0, 7)}><ChevronRight size={20} /></button>
        </div>
        {well && (
          <div className="cal-layers" role="group" aria-label="Show on the calendar">
            <button type="button" className="chip" aria-pressed={layers.workouts} onClick={() => flip("workouts")}><span className="dot" aria-hidden="true" />Workouts</button>
            {tr.alcohol && <button type="button" className="chip cal-chip-drinks" aria-pressed={layers.drinks} onClick={() => flip("drinks")}><Wine size={14} strokeWidth={2.6} aria-hidden="true" />Alcohol</button>}
            {tr.cannabis && <button type="button" className="chip cal-chip-weed" aria-pressed={layers.cannabis} onClick={() => flip("cannabis")}><Cannabis size={14} strokeWidth={2.6} aria-hidden="true" />Cannabis</button>}
            {tr.custom.length > 0 && <button type="button" className="chip cal-chip-own" aria-pressed={layers.other} onClick={() => flip("other")}><CircleDot size={14} strokeWidth={2.6} aria-hidden="true" />{tr.custom.length === 1 ? tr.custom[0].name : "Your own"}</button>}
          </div>
        )}
        <div className={"cal-grid" + (well ? " with-well" : "")} role="grid">
          {weekdays.map((w, i) => <span key={i} className="cal-wd" aria-hidden="true">{w}</span>)}
          {cells.map((d) => {
            const day = byDate[d] || [];
            const runs = cardioBy[d] || [];
            const w = wd[d];
            const label = `${longDate(d)}${day.length ? `: ${day.map((s) => dayName(program, s.day)).join(", ")}` : ", no workout"}${runs.length ? `, cardio: ${runs.map((c) => c.name).join(", ")}` : ""}${w ? `, ${dayLine(w)}` : ""}`;
            return (
              <button key={d} type="button" className={"cal-day" + (d.startsWith(month) ? "" : " is-out") + (d === t ? " is-today" : "") + (d === picked ? " is-picked" : "") + (day.length ? " has" : "")}
                aria-label={label} aria-pressed={d === picked} disabled={d > t} onClick={() => setPicked(d)}>
                <span className="cal-num">{Number(d.slice(8))}</span>
                <span className="cal-dots" aria-hidden="true">
                  {show.workouts && day.slice(0, 3).map((s) => <i key={s.id} data-day={s.day} />)}
                  {show.workouts && runs.length > 0 && day.length < 3 && <i className="cal-cardio" />}
                </span>
                {well && (
                  <span className="cal-marks" aria-hidden="true">
                    {show.drinks && w?.drinks > 0 && <span className="cal-mark drinks"><Wine size={11} strokeWidth={2.8} />{w.drinks}</span>}
                    {show.cannabis && w?.cannabis && <span className="cal-mark weed"><Cannabis size={11} strokeWidth={2.8} /></span>}
                    {show.other && w?.other.length > 0 && <span className="cal-mark own"><CircleDot size={11} strokeWidth={2.8} />{w.other.length > 1 ? w.other.length : ""}</span>}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {(well || cardio.length > 0) && (
          <p className="cal-legend" aria-hidden="true">
            <span><i className="dot" />Workout</span>
            {cardio.length > 0 && <span><i className="dot cal-cardio" />Cardio</span>}
            {tr?.alcohol && <span className="drinks"><Wine size={13} strokeWidth={2.6} />Alcohol, with drink count</span>}
            {tr?.cannabis && <span className="weed"><Cannabis size={13} strokeWidth={2.6} />Cannabis</span>}
            {tr?.custom.length > 0 && <span className="own"><CircleDot size={13} strokeWidth={2.6} />{tr.custom.length === 1 ? tr.custom[0].name : "Your own (how many that day)"}</span>}
          </p>
        )}
      </section>

      {/* The picked day, named once: its workouts (titled by what they were, since the date is the heading),
          then its substances. */}
      <section className="section cal-day-panel" aria-labelledby="cal-day-head">
        <h2 className="lbl" id="cal-day-head">{longDate(picked)}</h2>
        {(byDate[picked] || []).length
          ? byDate[picked].map((s) => <HistCard key={s.id} s={s} program={program} prs={prs} heart={heart} defaultOpen inDay />)
          : <p className="cal-none">No workout this day.</p>}
        {(cardioBy[picked] || []).map((c) => <CardioHistCard key={c.id} c={c} ops={cardioOps} />)}
        {/* Substances: one tap each to say yes (audit 2026-11-28). Any day can be logged here, however far
            back; drinks only within the days of food the app has loaded (lib/food.js) while food tracking is
            on, since a drink added further back would drop out at the next sync. */}
        {well && picked <= t && <DayLog well={well} date={picked} day={wd[picked]} onDetails={() => setLogging(true)}
          canDrink={!well.foodOn || daysBetween(picked, t) < WINDOW_DAYS} />}
      </section>
      {logging && <WellnessSheet well={well} start={picked} onClose={() => setLogging(false)} />}
    </>
  );
}

/** What was drunk, the same drink grouped however it was written: "Vodka Soda × 3, Hazy IPA 16 oz (1.5 drinks)". */
function itemsLine(items) {
  const m = new Map();
  for (const e of items) {
    const k = drinkKey(e.name);
    const x = m.get(k) || { name: drinkName(e.name), n: 0, g: 0 };
    x.n += drinkUnits(e); x.g += alcoholOf(e);
    m.set(k, x);
  }
  return [...m.values()].map((x) => {
    const drinks = drinksFor(x.g);
    return `${x.name}${x.n > 1 ? ` × ${x.n}` : ""}${drinks !== x.n ? ` (${drinksLabel(drinks)})` : ""}`;
  }).join(", ");
}

/**
 * The picked day's substances, under the calendar: one button each, lit when the day has it. A tap says yes
 * for the day, and a tap on a lit one takes it back. Alcohol's yes is a drink, since a drink has calories:
 * one of your usual (or a standard drink), said in the toast with Undo, never logged silently. A lit
 * Alcohol opens the amounts instead. "Amounts and more" opens the full sheet on the day.
 */
function DayLog({ well, date, day, onDetails, canDrink }) {
  const tr = well.track, log = well.log[date] || {};
  const when = longDate(date);
  const drinks = day?.drinks || 0;
  const usual = useMemo(() => (well.foodOn ? yourDrinks(well.food.entries, 1)[0] || null : null), [well.foodOn, well.food]);
  const yesDrink = () => {
    if (!well.foodOn) {
      const was = log.drinks || 0;
      well.setDrinks(date, was + 1);
      return well.notify(`1 drink logged for ${when}`, () => well.setDrinks(date, was));
    }
    const id = usual ? well.addAgain(usual.template, date) : well.addDrink(STANDARD_DRINK, date);
    well.notify(usual ? `Logged a ${usual.name} (your usual) for ${when}` : `Logged 1 standard drink for ${when}`, () => well.removeDrink(id));
  };
  const setOwn = (c, n) => {
    const was = log.other?.[c.id] || 0;
    well.setOther(date, c.id, n);
    if (!n && was > 1) well.notify(`${c.name} cleared for ${when}`, () => well.setOther(date, c.id, was));
  };
  const any = drinks > 0 || !!log.cannabis || tr.custom.some((c) => log.other?.[c.id] > 0);
  const what = trackedPhrase(tr, " or ");
  return (
    <section className="card day-log" aria-label={`Substances on ${when}`}>
      <p className="day-log-ask">{any ? "Logged this day. Tap one to change it." : `${what ? `Any ${what.toLowerCase()}` : "Anything to log"}? Tap to log it.`}</p>
      <div className="day-log-btns">
        {tr.alcohol && (
          <button type="button" className="day-log-btn drinks" aria-pressed={drinks > 0} disabled={!drinks && !canDrink}
            onClick={drinks ? onDetails : yesDrink} aria-label={drinks ? `Alcohol: ${drinksLabel(drinks)}. Change the amounts` : "Alcohol: log a drink"}>
            {drinks ? <Check size={16} strokeWidth={3} aria-hidden="true" /> : <Wine size={16} strokeWidth={2.6} aria-hidden="true" />}
            {drinks ? drinksLabel(drinks) : "Alcohol"}{drinks > 0 && <ChevronRight size={15} strokeWidth={2.8} aria-hidden="true" />}
          </button>
        )}
        {tr.cannabis && (
          <button type="button" className="day-log-btn weed" aria-pressed={!!log.cannabis} onClick={() => well.setCannabis(date, !log.cannabis)} aria-label="Cannabis">
            {log.cannabis ? <Check size={16} strokeWidth={3} aria-hidden="true" /> : <Cannabis size={16} strokeWidth={2.6} aria-hidden="true" />}Cannabis
          </button>
        )}
        {tr.custom.map((c) => {
          const n = log.other?.[c.id] || 0;
          return (
            <button key={c.id} type="button" className="day-log-btn own" aria-pressed={n > 0} onClick={() => setOwn(c, n ? 0 : 1)} aria-label={c.name}>
              {n ? <Check size={16} strokeWidth={3} aria-hidden="true" /> : <CircleDot size={16} strokeWidth={2.6} aria-hidden="true" />}{c.name}{n > 1 ? ` ×${n}` : ""}
            </button>
          );
        })}
      </div>
      {day?.items?.length > 0 && <p className="day-log-detail">{itemsLine(day.items)}{well.foodOn ? ` · ${day.alcoholKcal.toLocaleString()} kcal from alcohol` : ""}</p>}
      {!canDrink && tr.alcohol && !drinks && <p className="day-log-detail">Drinks this far back go in from Nutrition, on the day.</p>}
      <button type="button" className="btn-quiet day-log-more" onClick={onDetails} aria-haspopup="dialog">{any ? "Change amounts" : "Log with amounts"}<ChevronRight size={16} strokeWidth={2.8} aria-hidden="true" /></button>
    </section>
  );
}

/** One logged workout: sets, volume, PRs (with the record set and what it beat) and an edit link. */
/* Workouts grouped by week (Sunday first, like Today's week), newest first: "This week", "Last week",
   then the dates. */
function byWeek(list) {
  const thisWeek = weekDates()[0];
  const out = [];
  for (const s of list) {
    const start = weekDates(new Date(s.date + "T12:00:00"))[0];
    let w = out[out.length - 1];
    if (!w || w.start !== start) {
      const ago = Math.round(daysBetween(start, thisWeek) / 7);
      const end = weekDates(new Date(s.date + "T12:00:00"))[6];
      w = { start, sessions: [], label: ago === 0 ? "This week" : ago === 1 ? "Last week" : `${shortDate(start)} – ${shortDate(end)}` };
      out.push(w);
    }
    w.sessions.push(s);
  }
  return out;
}

/* One workout: a row (date, day, sets, PRs) that opens in place to every lift's top set. Collapsed by
   default so a long history scrolls as a list, not page after page of sets (audit 2026-11-28, P-03). */
function HistCard({ s, program, prs, heart, defaultOpen = false, inDay = false }) {
  const hits = prs[s.id] || {};
  const n = Object.keys(hits).length;
  const [open, setOpen] = useState(defaultOpen);
  // Each lift shows its top set (the record set on a PR); every set is one tap away.
  const [all, setAll] = useState(false);
  if (s.ext) return <OutsideHistCard s={s} program={program} heart={heart} inDay={inDay} />;
  const name = dayName(program, s.day);
  return (
    <article className={"hist" + (open ? " open" : "")} data-help="workout" data-day={s.day}>
      <div className="hist-head">
        <h3 className="hist-h">
          <button type="button" className="hist-toggle" aria-expanded={open} onClick={() => setOpen(!open)}
            aria-label={`${name} workout on ${longDate(s.date)}${n ? `, ${plural(n, "PR")}` : ""}`}>
            <span className="hist-date">{inDay ? <><span className="dot" aria-hidden="true" />{name}</> : longDate(s.date)}</span>
            <span className="hist-meta hist-sum">
              {!inDay && <><span className="dot" aria-hidden="true" />{name} · </>}{plural(sessionSetCount(s), "set")}{sessionVolume(s) > 0 && ` · ${compact(sessionVolume(s))} lb`}{s.bw != null && open && ` · ${s.bw} lb bodyweight`}
            </span>
            {open && heart && s.hr && !s.hr.none && <span className="hist-meta">Heart rate avg {s.hr.avg} · peak {s.hr.max} bpm{s.hr.hard != null && ` · ${num(s.hr.hard)} min vigorous+`}</span>}
          </button>
        </h3>
        {n > 0 && <span className="stamp">PR{n > 1 ? ` ×${n}` : ""}</span>}
        <ChevronDown size={20} strokeWidth={2.6} aria-hidden="true" className="hist-chev" />
      </div>
      {open && <>
      {s.note && <p className="hist-note">{s.note}</p>}
      <div>
        {Object.entries(s.sets).map(([name, sets]) => {
          const pr = hits[name];
          return (
            <a key={name} className={"hist-line" + (pr ? " is-pr" : "")} href={href("lift", name)} style={{ color: "inherit", textDecoration: "none" }}>
              <span className="name">
                {pr && <span className="stamp pr-stamp">PR</span>}{name}
                {pr && <span className="pr-note">New best est. max {fmtMax(pr.now)} lb · was {fmtMax(pr.was)}</span>}
              </span>
              <span className="sets">
                {all ? sets.map((x, i) => (
                  <React.Fragment key={i}>{i > 0 && "  "}<span className={i === pr?.idx ? "pr-set" : undefined}>{fmtSet(x)}</span>{heart && x.hr && <span className="set-hr" title="Peak heart rate"> ♥{x.hr}</span>}</React.Fragment>
                )) : <TopSet sets={sets} pr={pr} />}
              </span>
            </a>
          );
        })}
      </div>
      <div className="hist-foot">
        <button className="btn-quiet hist-more" onClick={() => setAll(!all)} aria-expanded={all}>{all ? "Show top sets" : "Show all sets"}</button>
        <span className="spacer" />
        <a className="btn-quiet hist-more" data-help="edit" href={href("session", s.day, s.id)} aria-label={`Edit ${name} session on ${longDate(s.date)}`}><Pencil size={15} aria-hidden="true" />Edit</a>
        <a className="btn-quiet hist-more" href={href("summary", s.id, "view")} aria-label={`Open the ${name} recap for ${longDate(s.date)}`}>Recap<ChevronRight size={16} strokeWidth={2.6} aria-hidden="true" /></a>
      </div>
      </>}
    </article>
  );
}

/** Cardio recorded on the watch: what it was and what the watch measured. An add-on to its day, so it
    doesn't open a recap or count toward anything; it can be taken off. */
function CardioHistCard({ c, ops }) {
  return (
    <article className="hist cardio-hist">
      <div className="hist-head">
        <span className="hist-toggle">
          <span className="hist-date"><i className="dot cal-cardio" aria-hidden="true" />{c.name}</span>
          <span className="hist-meta hist-sum">{longDate(c.date)} · {outsideStats(c)}</span>
          <span className="hist-meta"><Watch size={13} strokeWidth={2.6} aria-hidden="true" /> Cardio from Google Health</span>
        </span>
        {ops && <button type="button" className="btn-quiet hist-more" onClick={() => ops.remove(c)} aria-label={`Remove ${c.name} on ${longDate(c.date)}`}>Remove</button>}
      </div>
    </article>
  );
}

/** A workout done outside GymBuddy and counted from Google Health: what the watch recorded, no sets. */
function OutsideHistCard({ s, program, heart, inDay = false }) {
  const day = dayName(program, s.day);
  const what = s.day === CUSTOM ? s.ext.name : `${day} · ${s.ext.name}`;
  const stats = `${outsideStats({ ...s.ext, hrAvg: (heart && s.hr && !s.hr.none && s.hr.avg) || s.ext.hrAvg })}${s.effort ? ` · effort ${s.effort}/10, ${effortWord(s.effort).toLowerCase()}` : ""}`;
  return (
    <article className="hist" data-day={s.day}>
      <a className="hist-head hist-open" href={href("summary", s.id, "view")} aria-label={`Open the ${s.ext.name} recap for ${longDate(s.date)}`}>
        <span className="hist-toggle">
          <span className="hist-date">{inDay ? <><span className="dot" aria-hidden="true" />{what}</> : longDate(s.date)}</span>
          <span className="hist-meta hist-sum">{inDay ? stats : <><span className="dot" aria-hidden="true" />{what}</>}</span>
          <span className="hist-meta">{inDay ? "From Google Health" : `${stats} · from Google Health`}</span>
        </span>
        <ChevronRight size={20} strokeWidth={2.6} aria-hidden="true" className="hist-chev" />
      </a>
      {s.note && <p className="hist-note">{s.note}</p>}
    </article>
  );
}

function TopSet({ sets, pr }) {
  const top = (pr && sets[pr.idx]) || bestSet(sets) || sets[0];
  return (
    <>
      <span className={"top-set" + (pr && sets[pr.idx] ? " pr-set" : "")}>{fmtSet(top)}</span>
      {sets.length > 1 && <span className="set-count">{plural(sets.length, "set")}</span>}
    </>
  );
}
