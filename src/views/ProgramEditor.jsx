import React, { useState } from "react";
import { ChevronLeft, ChevronUp, ChevronDown, Trash2, Plus, Pencil, Flame } from "lucide-react";
import { InfoButton, ConfirmSheet, Sheet } from "../components/ui.jsx";
import ExercisePicker from "../components/ExercisePicker.jsx";
import { isCardio, isWarmup, specLine, cardioLibrary, WARMUP_MIN, PROGRAM, allDays, activeDays, capRest, isTimed, MAX_TOP, dayName, dayNameProblem, DAY_NAME_MAX } from "../data/program.js";
import { checkRange } from "../lib/repRange.js";

export default function ProgramEditor({ day, program, back, ops, head = "tank" }) {
  const p = program[day];
  const name = dayName(program, day); // its saved name, or the slot's own when that has no letter or digit
  const [open, setOpen] = useState(null);
  const [sheet, setSheet] = useState(null);
  const hasWarmup = p.exercises.some((e) => isWarmup(e.n));

  return (
    <main className="screen" data-day={day}>
      <header className="top ruled">
        <button className="icon-btn boxed" onClick={() => back("#/settings/program")} aria-label="Back"><ChevronLeft size={20} /></button>
        <h1 className="top-title" data-day={day}>{name}</h1>
        <button className="icon-btn" onClick={() => setSheet("rename")} aria-label={`Rename ${name}`}><Pencil size={17} /></button>
        <span className="spacer" />
        <span className="mono small muted">{p.exercises.length} lifts</span>
        <InfoButton screen="program" />
      </header>
      <div className="body" style={{ paddingTop: 12 }}>
        {/* Out of the rotation: it says so first, with the way back in. */}
        {p.off ? (
          <div className="card rotation-note">
            <p><b>Not in your rotation.</b> {name} won't come up on Today or count toward your week.</p>
            <button className="btn btn-ink" onClick={() => ops.rotation(day, true)}>Add back to your rotation</button>
          </div>
        ) : !p.exercises.length ? <p className="small muted detail">No lifts yet. {name} comes up on Today once it has one.</p>
          : <p className="small muted detail">Changes apply to future {name} sessions. Past sessions keep what you logged.</p>}
        <div>
          {p.exercises.map((ex, i) => (
            <div key={ex.n} className="prog">
              <div className="prog-row" data-help={i === 0 ? "prog-lift" : undefined}>
                <button className="main" onClick={() => setOpen(open === ex.n ? null : ex.n)} aria-expanded={open === ex.n}>
                  <span className="name">{ex.n}{ex.custom && !isWarmup(ex.n) && <span className="ex-tag">added</span>}</span>
                  <span className="sub">{specLine(ex)}</span>
                </button>
                <button className="icon-btn" disabled={i === 0} style={{ opacity: i === 0 ? 0.3 : 1 }} onClick={() => ops.move(day, ex.n, -1)} aria-label={`Move ${ex.n} up`}><ChevronUp size={19} /></button>
                <button className="icon-btn" disabled={i === p.exercises.length - 1} style={{ opacity: i === p.exercises.length - 1 ? 0.3 : 1 }} onClick={() => ops.move(day, ex.n, 1)} aria-label={`Move ${ex.n} down`}><ChevronDown size={19} /></button>
              </div>
              {open === ex.n && <EditLift ex={ex} onChange={(patch) => ops.update(day, ex.n, patch)} onRemove={() => { setOpen(null); ops.remove(day, ex.n); }} />}
            </div>
          ))}
        </div>
        <button className="btn btn-ghost" data-help="add-lift" onClick={() => setSheet("picker")}><Plus size={18} aria-hidden="true" /> Add a lift</button>
        {!hasWarmup && <button className="btn btn-ghost" onClick={() => setSheet("warmup")}><Flame size={18} aria-hidden="true" /> Add a cardio warm-up</button>}
        {/* A workout added here started empty: there are no original lifts to go back to. */}
        {!p.own && (p.orig || PROGRAM[day]) && <button className="btn-quiet" onClick={() => setSheet("restore")}>Restore {name} to its original lifts</button>}
        {/* Fewer workouts than the four slots (a 2- or 3-day split): take one out. Never the last one, and
            never one with no lifts: out of the rotation and empty is deleted, so Delete says it plainly. */}
        {!p.off && p.exercises.length > 0 && activeDays(program).length > 1 && <button className="btn-quiet" onClick={() => setSheet("rotation")}>Take {name} out of your rotation</button>}
        {/* Gone for good, from the rotation or set aside. Never the last workout in the rotation. */}
        {(p.off || activeDays(program).length > 1) && <button className="btn-quiet danger" onClick={() => setSheet("delete")}>Delete {name}</button>}
      </div>

      {sheet === "picker" && (
        <ExercisePicker title={`Add to ${name}`} sub="Search, or describe what you want."
          coach={head} known={allDays(program).flatMap((d) => program[d].exercises).filter((e) => !isCardio(e.n))}
          context={`Adding to their ${name} workout (${p.detail}) in their plan.`}
          existingNames={p.exercises.map((e) => e.n)} onClose={() => setSheet(null)}
          onPick={(ex) => { ops.add(day, ex); setSheet(null); }} />
      )}
      {sheet === "warmup" && (
        <Sheet title="Cardio warm-up" sub={`${name} starts with ${WARMUP_MIN} easy minutes. It's logged on its own, so a cardio finisher on the same machine stays separate.`} onClose={() => setSheet(null)} labelledBy="warmup-title">
          <div className="section">
            {cardioLibrary().map((e) => (
              <button key={e.n} className="lib-row" onClick={() => { ops.addWarmup(day, e.n); setSheet(null); }}>
                <span style={{ flex: 1 }}><span className="name">{e.n}</span><span className="sub">Warm-up · {WARMUP_MIN} min</span></span>
                <Plus size={18} aria-hidden="true" />
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {sheet === "rename" && <RenameDay name={name} onSave={(n) => ops.rename(day, n)} onClose={() => setSheet(null)} />}
      {sheet === "rotation" && (
        <ConfirmSheet title={`Take ${name} out of your rotation?`} body={`It won't come up on Today or count toward your week. Its lifts and past sessions stay, and you can add it back here.`}
          confirm="Take it out" onClose={() => setSheet(null)} onConfirm={() => ops.rotation(day, false)} />
      )}
      {sheet === "delete" && (
        <ConfirmSheet title={`Delete ${name}?`} body={`It comes out of your program for good, with its lifts. Past ${name} sessions stay in your history.`}
          confirm="Delete workout" onClose={() => setSheet(null)} onConfirm={() => { ops.deleteDay(day); back("#/settings/program"); }} />
      )}
      {sheet === "restore" && (
        <ConfirmSheet title={`Restore ${name}?`} body={`${name} goes back to its original lifts, sets and rest times. Other days are not changed.`}
          confirm="Restore" onClose={() => setSheet(null)} onConfirm={() => ops.restore(day)} />
      )}
    </main>
  );
}

function RenameDay({ name, onSave, onClose }) {
  const [value, setValue] = useState(name);
  // Blank, or no letter or number ("."): Save waits, and the line under the field says why.
  const problem = dayNameProblem(value);
  return (
    <Sheet title={`Rename ${name}`} sub="Past sessions show the new name too." onClose={onClose} labelledBy="rename-day-title">
      <form className="rename-form" onSubmit={(e) => { e.preventDefault(); if (problem) return; onSave(value); onClose(); }}>
        <div className="field">
          <input className="input" value={value} maxLength={DAY_NAME_MAX} enterKeyHint="done" aria-label="Workout name"
            aria-invalid={!!problem} aria-describedby="rename-day-note" onChange={(e) => setValue(e.target.value)} />
          <p id="rename-day-note" className="name-note" aria-live="polite">{problem || ""}</p>
        </div>
        <button type="submit" className="btn btn-ink" disabled={!!problem}>Save name</button>
      </form>
    </Sheet>
  );
}

function EditLift({ ex, onChange, onRemove }) {
  // A range far from what suits this kind of lift gets a note (advice only), and no top goes past MAX_TOP.
  const flag = checkRange(ex);
  // No lift's range tops out past MAX_TOP reps; timed holds are seconds, so they're free.
  const top = isTimed(ex.n) ? Infinity : MAX_TOP;
  const numField = (key, label, get, put) => (
    <label className="field"><span className="lbl">{label}</span>
      {/* Keyed by its value, so a change made elsewhere (Use 10–16 below) shows in the field. */}
      <input key={get} id={`${ex.n}-${key}`} className="input tn" type="number" inputMode="numeric" defaultValue={get}
        onBlur={(e) => {
          const v = parseInt(e.target.value);
          if (!(v > 0)) { e.target.value = get; return; }
          const out = put(v);
          onChange(out);
          // Show what was kept when a cap brought it down (20 reps → 16, rest past its max).
          const kept = key === "min" ? out.reps?.[0] : key === "max" ? out.reps?.[1] : key === "rest" ? out.rest : null;
          if (kept != null) e.target.value = kept;
        }} /></label>
  );
  return (
    <div className="prog-edit">
      {isCardio(ex.n) ? (
        <div className="grid-2">
          {numField("min", "Min minutes", ex.reps[0], (v) => ({ reps: [v, Math.max(v, ex.reps[1])] }))}
          {numField("max", "Max minutes", ex.reps[1], (v) => ({ reps: [Math.min(v, ex.reps[0]), v] }))}
        </div>
      ) : (
        <div className="grid-4">
          {numField("sets", "Sets", ex.sets, (v) => ({ sets: v }))}
          {numField("min", "Min reps", ex.reps[0], (v) => { const m = Math.min(v, top); return { reps: [m, Math.max(m, ex.reps[1])] }; })}
          {numField("max", "Max reps", ex.reps[1], (v) => { const m = Math.min(v, top); return { reps: [Math.min(m, ex.reps[0]), m] }; })}
          {numField("rest", "Rest (sec)", ex.rest, (v) => ({ rest: capRest(ex.n, Math.max(15, v)) }))}
        </div>
      )}
      {flag && (
        <p className="range-note" role="status">
          <span>{flag.line}</span>
          <button type="button" className="chip" onClick={() => onChange({ reps: flag.suggest })}>Use {flag.suggest[0]}–{flag.suggest[1]}</button>
        </p>
      )}
      <label className="field"><span className="lbl">Cue</span>
        <textarea id={`${ex.n}-cue`} className="textarea" style={{ minHeight: 64 }} defaultValue={ex.cue || ""} placeholder="Form reminder you want to see mid-set"
          onBlur={(e) => onChange({ cue: e.target.value.trim() })} /></label>
      <button className="btn-quiet danger" onClick={onRemove} style={{ alignSelf: "flex-start" }}><Trash2 size={16} aria-hidden="true" style={{ verticalAlign: -3 }} /> Remove from program</button>
    </div>
  );
}
