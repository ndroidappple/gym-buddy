import React, { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, ChevronDown } from "lucide-react";
import { weeklyMuscleVolume, GROWTH_ZONE } from "../lib/muscleVolume.js";
import { href } from "../lib/router.js";
import { plural } from "../lib/util.js";

/* Live weekly sets per muscle on Progress. Shows working lifting sets in the selected Sun–Sat week
   against a subtle 10–20 set growth zone and the lifter's own 4-week active average. Tapping any
   muscle reveals which lifts made up those sets (or which planned lifts are still coming up). */
export default function MuscleVolume({ sessions, program }) {
  const [weeksBack, setWeeksBack] = useState(0);
  const [open, setOpen] = useState(null);

  const data = useMemo(
    () => weeklyMuscleVolume({ sessions, program, weeksBack }),
    [sessions, program, weeksBack],
  );

  if (!data.rows.length) return null;

  const zoneLeft = (GROWTH_ZONE[0] / data.scaleMax) * 100;
  const zoneWidth = ((GROWTH_ZONE[1] - GROWTH_ZONE[0]) / data.scaleMax) * 100;
  const hasAvg = data.rows.some((r) => r.avg4 != null && r.avg4 > 0);

  const stepWeek = (delta) => {
    setWeeksBack((w) => Math.max(0, w + delta));
    setOpen(null);
  };

  return (
    <section className="section" data-help="volume" aria-label="Sets per muscle this week">
      <div className="section-head">
        <h2 className="lbl">Sets per muscle</h2>
        <div className="vol-nav" role="group" aria-label="Choose week">
          <button type="button" className="icon-btn vol-step" disabled={!data.hasEarlier}
            onClick={() => stepWeek(1)} aria-label="Previous week">
            <ChevronLeft size={18} strokeWidth={2.5} aria-hidden="true" />
          </button>
          <span className="vol-week">{data.label}</span>
          <button type="button" className="icon-btn vol-step" disabled={weeksBack === 0}
            onClick={() => stepWeek(-1)} aria-label="Next week">
            <ChevronRight size={18} strokeWidth={2.5} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="card vol-card">
        <div className="vol-summary">
          <span className="vol-range">{data.range}</span>
          <span className="vol-total">
            {data.totalSets > 0
              ? `${plural(data.totalSets, "set")} · ${plural(data.sessionCount, "workout")}`
              : "No lifting logged yet"}
          </span>
        </div>

        <div className="vol-list">
          {data.rows.map((r) => {
            const expanded = open === r.id;
            const fillPct = Math.min(100, (r.sets / data.scaleMax) * 100);
            const avgPct = r.avg4 != null && r.avg4 > 0 ? Math.min(100, (r.avg4 / data.scaleMax) * 100) : null;
            const meta = [
              r.avg4 != null ? `4-wk avg ${r.avg4}` : null,
              r.planned > 0 ? `Plan ${plural(r.planned, "set")}/wk` : null,
            ].filter(Boolean).join(" · ");

            return (
              <div key={r.id} className={"vol-item" + (expanded ? " open" : "")}>
                <button
                  type="button"
                  className="vol-row"
                  aria-expanded={expanded}
                  aria-label={`${r.name}: ${plural(r.sets, "set")}${r.planned ? ` of ${r.planned} planned` : ""}${r.avg4 != null ? `, 4-week average ${r.avg4}` : ""}`}
                  onClick={() => setOpen(expanded ? null : r.id)}
                >
                  <span className="vol-name">{r.name}</span>
                  <span className="vol-track" aria-hidden="true">
                    <span className="vol-zone" style={{ left: `${zoneLeft}%`, width: `${zoneWidth}%` }} />
                    {r.sets > 0 && <span className="vol-fill" style={{ width: `${fillPct}%` }} />}
                    {avgPct != null && <span className="vol-avg" style={{ left: `${avgPct}%` }} />}
                  </span>
                  <span className="vol-count">
                    <b>{r.sets}</b>
                    {r.planned > 0 && <span className="vol-plan">/{r.planned}</span>}
                  </span>
                  <ChevronDown size={15} strokeWidth={2.4} className="vol-chev" aria-hidden="true" />
                </button>

                {expanded && (
                  <div className="vol-detail">
                    {meta && <p className="vol-meta">{meta}</p>}
                    {r.lifts.length > 0 ? (
                      <ul className="vol-lifts">
                        {r.lifts.map((l) => (
                          <li key={l.name}>
                            <a href={href("lift", l.name)} className="vol-lift">
                              <span>{l.name}</span>
                              <b>{plural(l.sets, "set")}{l.sessions > 1 ? ` · ${l.sessions}×` : ""}</b>
                            </a>
                          </li>
                        ))}
                      </ul>
                    ) : r.plannedLifts.length > 0 ? (
                      <p className="vol-empty">
                        In your plan: {r.plannedLifts.map((l) => `${l.name} (${l.sets})`).join(", ")}
                      </p>
                    ) : (
                      <p className="vol-empty">No lifts logged for {r.name.toLowerCase()} this week.</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="vol-legend">
          <span><i className="vol-swatch" aria-hidden="true" />{GROWTH_ZONE[0]}–{GROWTH_ZONE[1]} sets/wk zone</span>
          {hasAvg && <span><i className="vol-tick" aria-hidden="true" />4-wk avg</span>}
          <span>Tap for lifts</span>
        </div>
      </div>
    </section>
  );
}
