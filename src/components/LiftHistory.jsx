import React, { useMemo, useState } from "react";
import { ChevronRight, MessageCircle } from "lucide-react";
import { Sheet } from "./ui.jsx";
import Coach from "./Coach.jsx";
import { COACHES, coachFor } from "../data/coaches.js";
import { capRest } from "../data/program.js";
import { liftSeries, bestSet, e1rm, fmtW, num, fmtMax, shortDate, trend, lifting, setChange, weightStep } from "../lib/util.js";
import { placeIn, placeText } from "../lib/liftOrder.js";

const SHOWN = 6; // sessions in the set grid
const MAX_COLS = 5;
const hasVal = (v) => v !== "" && v != null;
const fmt = (s) => `${fmtW(s.w)}×${s.r}`;

/**
 * One lift's history over the workout, opened half way from its card (History, or "last time"):
 * the best set, est. max and what a PR takes; every set of the last few sessions side by side with
 * today's; the est. max chart with today's so far; and what keeps happening, from the coach.
 * A lift with variants (Barbell | Smith) shows one at a time, today's first.
 * `sessions`: the ones before this workout, newest first. `today`: this workout's rows for the lift.
 * `place`: where the lift comes in this workout ("3rd"), shown under each date for a fair comparison.
 */
export default function LiftHistory({ day, ex, sessions, today, place, docked, onAsk, onFull, onClose }) {
  const [shown, setShown] = useState(ex.n);
  const group = ex.variants || null;
  const isToday = shown === ex.n;
  const past = useMemo(() => sessions.filter((s) => lifting(s.sets[shown]).length), [sessions, shown]);
  const series = useMemo(() => liftSeries(past, shown), [past, shown]);
  const todayDone = isToday ? today.filter((r) => r.done && hasVal(r.w) && hasVal(r.r)).map((r) => ({ w: +r.w, r: +r.r })) : [];
  const counts = group && Object.fromEntries(group.map((v) => [v.n, sessions.filter((s) => lifting(s.sets[v.n]).length).length]));

  const best = bestSet(series.flatMap((x) => x.sets));
  const bestDate = best && series.find((x) => x.sets.includes(best))?.date;
  const bestOrm = series.length ? Math.max(...series.map((x) => x.orm)) : 0;
  const pct = trend(series.map((x) => x.orm));
  const pr = prTargets(shown, [...series.flatMap((x) => x.sets), ...todayDone], isToday ? today : [], past[0]?.sets[shown]);

  const coach = coachFor(shown);
  const label = group?.find((v) => v.n === shown)?.label;
  const sub = past.length ? `${past.length} session${past.length > 1 ? "s" : ""} · since ${shortDate(series[0].date)}` : "Nothing logged yet";

  return (
    <Sheet title={shown} labelledBy="lift-history-title" className={"lh" + (docked ? " docked" : "")} onClose={onClose} focusField={false} detent>
      <div data-day={day} style={{ display: "contents" }}>
        <div className="lh-meta">
          <span>{sub}</span>
          {group && (
            <div className="vseg" role="group" aria-label="Show history for">
              {group.map((v) => (
                <button key={v.n} type="button" aria-pressed={v.n === shown} onClick={() => setShown(v.n)} aria-label={`${v.label}, ${counts[v.n]} sessions`}>
                  {v.label}<small aria-hidden="true">{counts[v.n]}</small>
                </button>
              ))}
            </div>
          )}
        </div>
        {!past.length && <p className="lh-empty">{label ? `No ${label.toLowerCase()} sessions yet.` : "No sessions yet."} {isToday ? "Today's sets will be the first." : `Pick ${label} on the card to log one.`}</p>}

        {/* Every set, side by side, first: it's what "what did I do last time?" is asking. */}
        {(past.length > 0 || todayDone.length > 0) && <SetGrid past={past} name={shown} series={series} today={isToday ? today : null} place={place} />}
        {past.length > 0 && (
          <p className="lh-legend" aria-hidden="true"><span><span className="up">▲</span> more than the session before</span><span><span className="down">▼</span> less</span><span className="pr">Gold: a PR</span></p>
        )}

        {past.length > 0 && (
          <div className="lh-stats">
            <div className="lh-stat"><span className="lbl">Best set</span><b>{fmtW(best.w)} × {best.r}</b><span className="s">{shortDate(bestDate)}</span></div>
            <div className="lh-stat"><span className="lbl">Best est. max</span><b>{fmtMax(bestOrm)} lb</b>
              <span className="s">{pct == null ? `${series.length} session${series.length > 1 ? "s" : ""}`
                : Math.abs(pct) < 0.5 ? "Steady lately"
                : <><span className={pct > 0 ? "up" : "down"}>{pct > 0 ? "▲" : "▼"} {num(Math.abs(pct))}%</span> lately</>}</span></div>
            <div className="lh-stat"><span className="lbl">To set a PR</span>
              {pr ? <><b>{fmtW(pr[0].w)} × {pr[0].r}</b><span className="s">{pr[1] ? `or ${fmtW(pr[1].w)} × ${pr[1].r}` : " "}</span></> : <><b>—</b><span className="s">&nbsp;</span></>}</div>
          </div>
        )}

        {series.length + (todayDone.length ? 1 : 0) >= 2 && <Chart series={series} today={todayDone.length ? Math.max(...todayDone.map((s) => e1rm(s.w, s.r))) : null} />}

        {(() => {
          const line = pattern(past.map((s) => lifting(s.sets[shown])), capRest(ex.n, ex.rest), capRest(ex.n, Infinity));
          return line && (
            <div className="lh-coach" style={{ "--c": COACHES[coach].color }}>
              <Coach id={coach} mood="idle" size={40} decorative />
              <p className="coach-bubble">{line}</p>
            </div>
          );
        })()}
        <button type="button" className="ask-btn" style={{ alignSelf: "flex-start" }} onClick={onAsk}>
          <MessageCircle size={16} strokeWidth={2.6} aria-hidden="true" /> Ask {COACHES[coach].name} about this lift
        </button>
        {past.length > 0 && (
          <button type="button" className="lh-full" onClick={() => onFull(shown)}>
            Full history <span>Best by reps, every session <ChevronRight size={16} aria-hidden="true" /></span>
          </button>
        )}
      </div>
    </Sheet>
  );
}

/* Sessions as rows, sets as columns, today on top. Each set is marked up or down against the same
   set the session before (today against last time), the way the card marks a logged set. */
function SetGrid({ past, name, series, today, place }) {
  const rows = past.slice(0, SHOWN).map((s, i) => {
    const sets = lifting(s.sets[name]);
    const prev = lifting(past[i + 1]?.sets[name]);
    const sx = series.find((x) => x.id === s.id);
    // The session's best set, when it set a record (the first session ever doesn't count as one).
    const prSet = sx?.pr && series[0] !== sx ? bestSet(sets) : null;
    return { key: s.id, label: shortDate(s.date), place: placeText(placeIn(s, name)), cells: sets.map((x, k) => ({ text: fmt(x), dir: setChange(x, prev[k])?.dir, pr: x === prSet })) };
  });
  if (today) {
    const last = lifting(past[0]?.sets[name]);
    const nowIdx = today.findIndex((r) => !r.done);
    rows.unshift({ key: "today", label: "Today", place, today: true, cells: today.map((r, k) => {
      if (r.done && hasVal(r.w) && hasVal(r.r)) { const x = { w: +r.w, r: +r.r }; return { text: fmt(x), dir: setChange(x, last[k])?.dir }; }
      if (k === nowIdx) return { text: hasVal(r.w) && hasVal(r.r) ? `${fmtW(+r.w)}×${r.r}` : "—", now: true };
      return { text: "—", pend: true };
    }) });
  }
  const cols = Math.min(MAX_COLS, Math.max(...rows.map((r) => r.cells.length)));
  return (
    <div className="lh-grid">
      <table>
        <caption className="sr-only">Every set of the last {rows.length} sessions</caption>
        <thead><tr><th scope="col"><span className="sr-only">Date</span></th>{Array.from({ length: cols }, (_, k) => <th key={k} scope="col">Set {k + 1}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={r.today ? "today" : undefined}>
              <th scope="row">{r.label}{r.place && <span className="place"><span className="sr-only">, done </span>{r.place}</span>}</th>
              {Array.from({ length: cols }, (_, k) => {
                const c = r.cells[k];
                if (!c) return <td key={k} />;
                const cls = [c.pend && "pend", c.now && "now", c.dir > 0 && "up", c.dir < 0 && "down", c.pr && "pr"].filter(Boolean).join(" ");
                const say = c.now ? `${c.text}, up next` : c.pend ? "not done yet" : `${c.text}${c.pr ? ", a record" : ""}${c.dir > 0 ? ", up" : c.dir < 0 ? ", down" : ""}`;
                return (
                  <td key={k} className={cls || undefined} aria-label={say}>
                    <span className="v">{c.text}</span>{c.dir > 0 && <span className="dir" aria-hidden="true">▲</span>}{c.dir < 0 && <span className="dir" aria-hidden="true">▼</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* Est. max per session, with today's best so far as a dashed point after the last. */
function Chart({ series, today }) {
  const pts = series.slice(-10).map((x) => ({ v: x.orm, label: shortDate(x.date), pr: x.pr }));
  const vals = [...pts.map((p) => p.v), ...(today != null ? [today] : [])];
  const W = 320, H = 120, L = 30, R = today != null ? 28 : 10, T = 10, B = 20;
  const step = Math.max(5, Math.ceil((Math.max(...vals) - Math.min(...vals)) / 3 / 5) * 5);
  const lo = Math.floor(Math.min(...vals) / step) * step, hi = Math.max(lo + step, Math.ceil(Math.max(...vals) / step) * step);
  const ticks = []; for (let t = lo; t <= hi + 1e-9; t += step) ticks.push(t);
  const n = pts.length + (today != null ? 1 : 0);
  const x = (i) => L + (n === 1 ? (W - L - R) / 2 : (i / (n - 1)) * (W - L - R));
  const y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const line = pts.map((p, i) => `${x(i)},${y(p.v)}`).join(" ");
  const last = pts.length - 1;
  return (
    <div className="lh-chart">
      <div className="lbl"><span>Est. max</span>{today != null && <span>Today so far: {fmtMax(today)}</span>}</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Est. max over ${pts.length} sessions, ${num(pts[0]?.v ?? today)} to ${num(pts[last]?.v ?? today)}${today != null ? `; today so far ${num(today)}` : ""}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - 4} y1={y(t)} y2={y(t)} style={{ stroke: "var(--rule)", strokeWidth: 1 }} />
            <text x={L - 6} y={y(t) + 3.5} textAnchor="end" style={{ fill: "var(--mute)", fontSize: 10, fontWeight: 600 }}>{num(t)}</text>
          </g>
        ))}
        {pts.length > 1 && <path d={`M${x(0)},${H - B} L${line.replace(/ /g, " L")} L${x(last)},${H - B} Z`} style={{ fill: "var(--day, var(--ink))", opacity: 0.12 }} />}
        {pts.length > 1 && <polyline points={line} style={{ fill: "none", stroke: "var(--day, var(--ink))", strokeWidth: 3.5, strokeLinejoin: "round", strokeLinecap: "round" }} />}
        {today != null && pts.length > 0 && <line x1={x(last)} y1={y(pts[last].v)} x2={x(n - 1)} y2={y(today)} style={{ stroke: "var(--day, var(--ink))", strokeWidth: 2.5, strokeDasharray: "4 5", strokeLinecap: "round" }} />}
        {pts.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.v)} r={p.pr && i ? 4.5 : 3.5} style={{ fill: p.pr && i ? "var(--day, var(--ink))" : "var(--surface)", stroke: "var(--day, var(--ink))", strokeWidth: 2 }} />)}
        {today != null && <>
          <circle cx={x(n - 1)} cy={y(today)} r="5" style={{ fill: "var(--surface)", stroke: "var(--day, var(--ink))", strokeWidth: 2, strokeDasharray: "3 2.4" }} />
          <text x={x(n - 1)} y={Math.min(H - 2, y(today) + 18)} textAnchor="middle" style={{ fill: "var(--day-ink, var(--ink))", fontSize: 10, fontWeight: 800 }}>today</text>
        </>}
        {pts.length > 0 && <text x={x(0)} y={H - 4} style={{ fill: "var(--mute)", fontSize: 10, fontWeight: 600 }}>{pts[0].label}</text>}
        {pts.length > 1 && <text x={x(last)} y={H - 4} textAnchor={today != null ? "middle" : "end"} style={{ fill: "var(--mute)", fontSize: 10, fontWeight: 600 }}>{pts[last].label}</text>}
      </svg>
    </div>
  );
}

/**
 * What beats the best est. max (history plus today so far): the fewest reps at the weight in play
 * (the set up next today, else last time's top weight), and at one step heavier. Null without history.
 */
export function prTargets(name, sets, todayRows, lastSets) {
  const best = Math.max(0, ...lifting(sets).map((s) => e1rm(s.w, s.r)));
  if (!best) return null;
  const next = todayRows.find((r) => !r.done && hasVal(r.w) && +r.w > 0);
  const w = next ? +next.w : Math.max(0, ...lifting(lastSets).map((s) => s.w));
  if (!w) return null;
  const reps = (wt) => { for (let r = 1; r <= 20; r++) if (e1rm(wt, r) > best + 0.05) return r; return null; };
  const out = [[w, reps(w)], [w + weightStep(name), reps(w + weightStep(name))]].filter(([, r]) => r).map(([wt, r]) => ({ w: wt, r }));
  return out.length ? out : null;
}

/**
 * A set that keeps falling off: in at least 3 of the last 4 sessions, the same set loses 2+ reps
 * from the one before it at the same weight. Says which and by how much; suggests more rest only
 * when the lift's rest has room to grow. Null when there's no such pattern.
 */
export function pattern(recent, rest, maxRest) {
  const last = recent.slice(0, 4);
  if (last.length < 3) return null;
  let found = null;
  for (let k = 1; k < MAX_COLS; k++) {
    const drops = last.map((sets) => (sets[k] && sets[k - 1] && sets[k].w === sets[k - 1].w ? sets[k - 1].r - sets[k].r : null)).filter((d) => d != null && d >= 2);
    if (drops.length >= 3 && (!found || drops.reduce((a, b) => a + b) / drops.length > found.avg)) {
      found = { k, lo: Math.min(...drops), hi: Math.max(...drops), avg: drops.reduce((a, b) => a + b) / drops.length };
    }
  }
  if (!found) return null;
  const by = found.lo === found.hi ? `${found.lo}` : `${found.lo}–${found.hi}`;
  const more = rest < maxRest ? ` A longer rest before it (you're on ${rest}s) may hold more of them.` : "";
  return `Set ${found.k + 1} drops ${by} reps from set ${found.k} most sessions.${more}`;
}
