import React, { useState } from "react";
import { ChevronLeft, ChevronRight, Pencil, ClipboardPaste, Plus } from "lucide-react";
import { Sheet, InfoButton } from "../components/ui.jsx";
import { activeDays, listedDays, dayName, cleanDayName, dayNameProblem, freeSlot, MAX_DAYS, DAY_NAME_MAX } from "../data/program.js";
import { href } from "../lib/router.js";
import { COACHES } from "../data/coaches.js";

/** Settings › Program: every workout day, adding one, renaming them all at once, and bringing in a program. */
export default function ProgramList({ program, sessions = [], drafts = {}, back, go, onRename, onAdd, head = "tank" }) {
  const who = COACHES[head].name;
  const [sheet, setSheet] = useState(null); // "rename" | "add"
  const off = listedDays(program).filter((d) => program[d].off);
  // Where a new workout would go; none when every slot holds a workout or past sessions (lib: freeSlot).
  const slot = onAdd ? freeSlot(program, sessions, drafts) : null;
  const add = (name) => {
    const key = onAdd(name);
    setSheet(null);
    // Straight to its editor, to add its lifts.
    if (key) go(href("settings", "program", key));
  };
  return (
    <main className="screen">
      <header className="top ruled">
        <button className="icon-btn boxed" onClick={() => back("#/settings")} aria-label="Back"><ChevronLeft size={20} /></button>
        <h1 className="top-title">Program</h1>
        <span className="spacer" />
        <InfoButton screen="programs" />
      </header>
      <div className="body" style={{ paddingTop: 12 }}>
        <section className="section">
          <h2 className="lbl">Workouts</h2>
          <div className="list" data-help="program">
            {activeDays(program).map((d) => (
              <a key={d} className="list-row" href={href("settings", "program", d)} data-day={d}>
                <span className="dot" aria-hidden="true" />
                <span className="name">{dayName(program, d)}<span className="sub detail">{program[d].exercises.length
                  ? `${program[d].detail} · ${program[d].exercises.length} lifts`
                  : "No lifts yet. It comes up once it has one."}</span></span>
                <ChevronRight size={18} aria-hidden="true" className="muted" />
              </a>
            ))}
          </div>
        </section>
        {/* Workouts taken out of the rotation (or never in it, for a 2- or 3-day split): apart from the ones
            you train, each a tap from being added back. */}
        {off.length > 0 && (
          <section className="section">
            <h2 className="lbl">Not in your rotation</h2>
            <div className="list off-days">
              {off.map((d) => (
                <a key={d} className="list-row" href={href("settings", "program", d)} data-day={d}>
                  <span className="dot" aria-hidden="true" />
                  <span className="name">{dayName(program, d)}<span className="sub detail">Tap to add it back</span></span>
                  <ChevronRight size={18} aria-hidden="true" className="muted" />
                </a>
              ))}
            </div>
          </section>
        )}
        <section className="section">
          <div className="list">
            {/* With no slot free it says why instead: seven workouts is the most, and a deleted workout's slot
                stays with its past sessions. */}
            {onAdd && (slot ? (
              <button className="list-row" data-help="add-workout" onClick={() => setSheet("add")}>
                <Plus size={18} aria-hidden="true" />
                <span className="name">Add a workout<span className="sub detail">Name it, then add its lifts.</span></span>
                <ChevronRight size={18} aria-hidden="true" className="muted" />
              </button>
            ) : (
              <div className="list-row add-full" data-help="add-workout">
                <Plus size={18} aria-hidden="true" className="muted" />
                <span className="name muted">Add a workout<span className="sub detail">{listedDays(program).length >= MAX_DAYS
                  ? `Your program is full: ${MAX_DAYS} workouts is the most.`
                  : "No room left: deleted workouts keep their place for their past sessions."}</span></span>
              </div>
            ))}
            <button className="list-row" data-help="rename" onClick={() => setSheet("rename")}>
              <Pencil size={18} aria-hidden="true" />
              <span className="name">Rename workouts<span className="sub detail">Call your days whatever you call them.</span></span>
              <ChevronRight size={18} aria-hidden="true" className="muted" />
            </button>
            {/* The head coach's paste-and-review steps on their own, for a lifter who's already set up. */}
            <a className="list-row" data-help="import" href={href("coaches", head, "import")}>
              <ClipboardPaste size={18} aria-hidden="true" />
              <span className="name">Bring in your own program<span className="sub detail">Paste a program you already run. {who} can review it.</span></span>
              <ChevronRight size={18} aria-hidden="true" className="muted" />
            </a>
          </div>
        </section>
      </div>
      {sheet === "rename" && <RenameSheet program={program} onRename={onRename} onClose={() => setSheet(null)} />}
      {sheet === "add" && <AddSheet program={program} onAdd={add} onClose={() => setSheet(null)} />}
    </main>
  );
}

/* Every workout's name in one place. Names are saved together on Save; a blank field keeps the old name.
   A name with no letter or number ("." or "—") holds Save, with the reason under its field. */
function RenameSheet({ program, onRename, onClose }) {
  const days = activeDays(program);
  const [names, setNames] = useState(() => Object.fromEntries(days.map((d) => [d, dayName(program, d)])));
  const problem = (d) => (names[d].trim() ? dayNameProblem(names[d]) : null);
  const blocked = days.some(problem);
  const save = (e) => {
    e.preventDefault();
    if (blocked) return;
    for (const d of days) onRename(d, names[d] || "");
    onClose();
  };
  return (
    <Sheet title="Rename workouts" sub="Past sessions show the new name too." onClose={onClose} labelledBy="rename-title">
      <form className="rename-form" onSubmit={save}>
        {days.map((d, i) => (
          <div key={d} className="field rename-field" data-day={d}>
            <label className="field">
              <span className="lbl"><span className="dot" aria-hidden="true" />Day {i + 1} · {program[d].detail}</span>
              <input className="input" value={names[d]} maxLength={DAY_NAME_MAX} enterKeyHint="done" placeholder={dayName(program, d)}
                aria-invalid={!!problem(d)} aria-describedby={`name-note-${d}`}
                onChange={(e) => setNames((n) => ({ ...n, [d]: e.target.value }))} />
            </label>
            <p id={`name-note-${d}`} className="name-note" aria-live="polite">{problem(d) || ""}</p>
          </div>
        ))}
        <button type="submit" className="btn btn-ink" disabled={blocked}>Save names</button>
      </form>
    </Sheet>
  );
}

/* A new workout: its name first (the same rule as renaming, and not one the program already uses), then
   its editor to add lifts. */
function AddSheet({ program, onAdd, onClose }) {
  const [value, setValue] = useState("");
  const clean = cleanDayName(value);
  const taken = clean && listedDays(program).find((d) => dayName(program, d).toLowerCase() === clean.toLowerCase());
  // Nothing typed yet says nothing; Save just waits.
  const problem = !value.trim() ? null : dayNameProblem(value) || (taken ? `You already have a workout called ${dayName(program, taken)}.` : null);
  return (
    <Sheet title="Add a workout" sub="Name it, then add its lifts. It comes up on Today once it has one." onClose={onClose} labelledBy="add-day-title">
      <form className="rename-form" onSubmit={(e) => { e.preventDefault(); if (clean && !problem) onAdd(clean); }}>
        <div className="field">
          <input className="input" value={value} maxLength={DAY_NAME_MAX} enterKeyHint="done" aria-label="Workout name" placeholder="Upper, Arms, Full Body…"
            aria-invalid={!!problem} aria-describedby="add-day-note" onChange={(e) => setValue(e.target.value)} />
          <p id="add-day-note" className="name-note" aria-live="polite">{problem || ""}</p>
        </div>
        <button type="submit" className="btn btn-ink" disabled={!clean || !!problem}>Add workout</button>
      </form>
    </Sheet>
  );
}
