import React, { useMemo, useState } from "react";
import { ChevronLeft, Pin } from "lucide-react";
import { allDays, isCardio, dayName } from "../data/program.js";
import { href } from "../lib/router.js";
import { liftSeries, trend, repPRs, num, fmtMax, fmtW, fmtSet, cardioTotals, compact, shortDate, bestSet, byDateDesc, isIsolation } from "../lib/util.js";
import { InfoButton, LineChart, Trend, NavBar } from "../components/ui.jsx";
import { adjustedSeries, loadNote } from "../lib/fatigue.js";
import { placeIn, placeText, splitByPlace } from "../lib/liftOrder.js";
import { chartLifts, toggleChartLift, MAX_CHART_LIFTS } from "../lib/chartLifts.js";

const METRICS = [
  { key: "orm", label: "Est. max", fmt: fmtMax },
  { key: "top", label: "Top set", fmt: num },
  { key: "vol", label: "Volume", fmt: compact },
];

export default function Lift(props) {
  return isCardio(props.name) ? <CardioLog {...props} /> : <LiftDetail {...props} />;
}

/* Cardio has no e1RM: show totals and every logged entry, newest first. */
function CardioLog({ name, sessions, program, back }) {
  const logs = useMemo(() => [...sessions].sort(byDateDesc).filter((s) => s.sets[name]?.length), [sessions, name]);
  const t = cardioTotals(logs.flatMap((s) => s.sets[name]));
  return (
    <main className="screen has-tabs">
      <NavBar title={name} lead={<button className="icon-btn boxed" onClick={() => back("#/progress/trends")} aria-label="Back"><ChevronLeft size={20} /></button>}
        trail={<InfoButton screen="lift" />} />
      <div className="body">
        <h1 className="detail-title" data-large-title>{name}</h1>
        <div className="stats">
          <div className="stat"><b>{logs.length}</b><span>sessions</span></div>
          <div className="stat"><b>{num(t.min)}</b><span>minutes</span></div>
          <div className="stat"><b>{num(t.mi)}</b><span>miles</span></div>
        </div>
        <section className="section" data-help="sessions">
          <h2 className="lbl">Recent sessions</h2>
          <div>
            {logs.slice(0, 12).map((s) => (
              <a key={s.id} className="hist-line" href={href("session", s.day, s.id)} style={{ color: "inherit", textDecoration: "none" }} data-day={s.day}>
                <span className="name"><span className="dot" aria-hidden="true" style={{ marginRight: 8 }} />{shortDate(s.date)} · {dayName(program, s.day)}</span>
                <span className="sets">{s.sets[name].map(fmtSet).join(" + ")}</span>
              </a>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}

function LiftDetail({ name, sessions, program, back, prefs, setPref, notify }) {
  const iso = isIsolation(name);
  const [metric, setMetric] = useState(iso ? "top" : "orm");
  const [when, setWhen] = useState("any"); // "any" | "early" | "late": which workouts the page shows
  const all = useMemo(() => {
    // Each session's fatigue (work done before this lift), its fresh-equivalent est. max, and the lift's place in it.
    const adj = new Map(adjustedSeries(sessions, name).map((x) => [x.id, x]));
    const place = new Map(sessions.map((s) => [s.id, placeIn(s, name)]));
    return liftSeries(sessions, name).map((x) => ({ ...x, fresh: adj.get(x.id)?.fresh ?? x.orm, load: adj.get(x.id)?.load ?? 0, before: adj.get(x.id)?.before, place: place.get(x.id) }));
  }, [sessions, name]);
  const split = useMemo(() => {
    const ids = new Set(all.map((x) => x.id));
    return splitByPlace(sessions.filter((s) => ids.has(s.id)), name);
  }, [sessions, all, name]);
  // Nothing to compare until it's been done both early and late.
  const canSplit = split.early.length > 0 && split.late.length > 0;
  const shown = canSplit ? when : "any";
  const series = useMemo(() => (shown === "any" ? all : all.filter((x) => x.place && x.place.late === (shown === "late"))), [all, shown]);
  const anyLate = all.some((x) => x.load >= 3);
  const metrics = anyLate ? [...METRICS.slice(0, 1), { key: "fresh", label: "Fresh est.", fmt: num }, ...METRICS.slice(1)] : METRICS;
  const reps = useMemo(() => repPRs(shown === "any" ? sessions : split[shown], name), [sessions, split, shown, name]);
  const day = allDays(program).find((d) => program[d].exercises.some((e) => e.n === name)) || series[series.length - 1]?.day;
  const m = metrics.find((x) => x.key === metric) || metrics[0];

  const best = series.length ? Math.max(...series.map((x) => x.orm)) : 0;
  const bestTop = bestSet(series.flatMap((x) => x.sets));
  const pct = trend(series.map((x) => x.fresh)); // like with like: adjusted for fatigue
  const running = { orm: 0, top: 0, vol: 0, fresh: 0 }; // the best so far among the workouts shown
  const points = series.map((x) => {
    const v = x[metric];
    const pr = v > running[metric];
    running[metric] = Math.max(running[metric], v);
    return { label: shortDate(x.date), value: v, pr };
  });

  return (
    <main className="screen has-tabs" data-day={day}>
      <NavBar title={name} lead={<button className="icon-btn boxed" onClick={() => back("#/progress/trends")} aria-label="Back"><ChevronLeft size={20} /></button>}
        trail={<>
          {day && <span className="chip"><span className="dot" aria-hidden="true" />{dayName(program, day)}</span>}
          <ChartPin name={name} sessions={sessions} prefs={prefs} setPref={setPref} notify={notify} />
          <InfoButton screen="lift" />
        </>} />
      <div className="body">
        <h1 className="detail-title" data-large-title>{name}</h1>

        {series.length === 0 ? (
          <p className="muted">No sets logged yet. Its chart and records appear after the first session.</p>
        ) : (
          <>
            {canSplit && <WhenDone all={all} split={split} iso={iso} shown={shown} onPick={setWhen} />}
            {iso ? (
              // Isolation lifts lead with the best set itself; est. max stays one tap away in the chart.
              <section className="section" aria-label={`Best set${DONE[shown]} ${fmtW(bestTop.w)} by ${bestTop.r}`}>
                <span className="lbl">Best set{DONE[shown]}</span>
                <div className="hero-num">
                  <b>{fmtW(bestTop.w)} × {bestTop.r}</b>
                  <span className="mono small" style={{ paddingBottom: 6 }}>{pct != null && <Trend pct={pct} />}</span>
                </div>
              </section>
            ) : (
              <section className="section" aria-label={`Best estimated one-rep max${DONE[shown]}`}>
                <span className="lbl">Best est. max{DONE[shown]}</span>
                <div className="hero-num">
                  <b>{fmtMax(best)}</b>
                  <span className="mono small" style={{ paddingBottom: 6 }}>lb &nbsp;{pct != null && <Trend pct={pct} />}</span>
                </div>
              </section>
            )}

            <div className="section">
              <div className="segctl" data-help="metric" role="group" aria-label="Chart metric">
                {metrics.map((x) => <button key={x.key} aria-pressed={metric === x.key} onClick={() => setMetric(x.key)}>{x.label}</button>)}
              </div>
              {points.length >= 2
                ? <LineChart key={`${metric}-${shown}`} points={points} format={m.fmt} ariaLabel={`${m.label} over ${points.length} sessions, from ${m.fmt(points[0].value)} to ${m.fmt(points[points.length - 1].value)}`} />
                : <p className="small muted">One session so far. The chart appears after the second.</p>}
              <p className="mono small muted detail">{metric === "fresh" ? "Est. max as if done fresh: sets for the same muscle before it are counted as fatigue." : "Filled dots set a new best. Tap a dot, or hold and slide, to read it."}</p>
            </div>

            <section className="section" data-help="rep-records">
              <h2 className="lbl">Best by reps{DONE[shown]}</h2>
              <div>
                {reps.map((x) => (
                  <div key={x.r} className="table-row"><span>{x.r} rep{x.r > 1 ? "s" : ""}</span><b>{fmtW(x.w)}</b><span className="muted">{shortDate(x.date)}</span></div>
                ))}
              </div>
            </section>

            <section className="section" data-help="sessions">
              <h2 className="lbl">Recent sessions{DONE[shown]}</h2>
              <div>
                {[...series].reverse().slice(0, 8).map((x) => {
                  const b = bestSet(x.sets);
                  const context = [placeText(x.place), loadNote(x.load, name, x.before)].filter(Boolean).join(", ");
                  return (
                    <a key={x.id} className="hist-line" href={href("session", x.day, x.id)} style={{ color: "inherit", textDecoration: "none" }} data-day={x.day}>
                      <span className="name"><span className="dot" aria-hidden="true" style={{ marginRight: 8 }} />{shortDate(x.date)}{x.pr && <> <span className="stamp" style={{ marginLeft: 6 }}>PR</span></>}
                        {context && <span className="late-note">{context}</span>}</span>
                      <span className="sets">{x.sets.map((s) => `${fmtW(s.w)}×${s.r}`).join("  ")}<br />best {fmtW(b.w)} × {b.r}</span>
                    </a>
                  );
                })}
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}

/** Added to a heading when the page shows only some of the workouts. */
const DONE = { any: "", early: ", done early", late: ", done late" };

/* Early or late: the same lift is a different test after five others, so the page can be narrowed to
   the workouts where it came in the first half, or the second. The line under it compares the two. */
function WhenDone({ all, split, iso, shown, onPick }) {
  const best = (late) => {
    const xs = all.filter((x) => x.place && x.place.late === late);
    if (!iso) return `${fmtMax(Math.max(...xs.map((x) => x.orm)))} lb`;
    const b = bestSet(xs.flatMap((x) => x.sets));
    return `${fmtW(b.w)} × ${b.r}`;
  };
  const n = split.unknown.length;
  return (
    <div className="section" data-help="place">
      <div className="segctl small" role="group" aria-label="When you did it in the workout">
        {[["any", "Any time", all.length], ["early", "Early", split.early.length], ["late", "Late", split.late.length]].map(([key, label, count]) => (
          <button key={key} type="button" aria-pressed={shown === key} aria-label={`${label}, ${count} session${count === 1 ? "" : "s"}`} onClick={() => onPick(key)}>
            {label} <span className="seg-count">{count}</span>
          </button>
        ))}
      </div>
      <p className={"mono small muted" + (shown === "any" ? "" : " detail")}>
        {shown === "any" ? `Best ${iso ? "set" : "est. max"}: ${best(false)} done early, ${best(true)} done late.`
          : `Workouts where this came in the ${shown === "early" ? "first" : "second"} half of your lifts. Cardio isn't counted.`}
        {n > 0 && shown !== "any" && ` ${n} workout${n === 1 ? " has" : "s have"} no order saved.`}
      </p>
    </div>
  );
}

/* Pins this lift to the top card on Progress (a page of its own after bodyweight), or unpins it. */
function ChartPin({ name, sessions, prefs, setPref, notify }) {
  const list = chartLifts(prefs, sessions);
  const on = list.includes(name);
  const toggle = () => {
    const next = toggleChartLift(list, name);
    if (!next) return notify(`The chart holds ${MAX_CHART_LIFTS} lifts. Tap Edit under it on Progress to make room.`);
    const before = prefs.chartLifts ?? null;
    setPref("chartLifts", next);
    notify(on ? "Removed from your Progress chart" : "Pinned to your Progress chart", () => setPref("chartLifts", before));
  };
  return (
    // Visible words, not a bare pin: a filled pin alone could read as "pinned" or as "pin this".
    <button className="pill pin-btn" data-help="pin" onClick={toggle}
      aria-label={on ? "Unpin from the Progress chart" : "Pin to the Progress chart"}>
      <Pin size={16} strokeWidth={2.4} fill={on ? "currentColor" : "none"} aria-hidden="true" />{on ? "Unpin" : "Pin"}
    </button>
  );
}
