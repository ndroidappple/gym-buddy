import React, { useEffect, useRef, useState } from "react";
import { Sheet } from "./ui.jsx";
import Coach from "./Coach.jsx";
import { Portrait } from "./Face.jsx";
import { COACHES } from "../data/coaches.js";
import { usePortrait, savePortrait, clearPortrait, drawPortrait } from "../lib/portrait.js";

/* Settings → Head coach look: the lifter describes a look in their own words and the coach is drawn
   to match (api/avatar.js). No presets or suggestions: whatever they type is the brief. A new drawing
   is a draft until they keep it; typing again changes the draft (or the saved look) rather than
   starting over, unless they describe a different character. */
export default function PortraitSheet({ coach, onClose, notify }) {
  const c = COACHES[coach] || COACHES.tank;
  const saved = usePortrait(coach);
  const [draft, setDraft] = useState(null);
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null); // a refusal or an error, in place of the status line
  const abort = useRef(null);
  useEffect(() => () => abort.current?.abort(), []);

  const shown = draft || saved;
  const draw = async (e) => {
    e?.preventDefault();
    const words = ask.trim();
    if (!words || busy) return;
    abort.current = new AbortController();
    setBusy(true); setNote(null);
    try {
      const out = await drawPortrait({ coach, ask: words, base: shown, signal: abort.current.signal });
      if (out.refused) setNote(out.refused);
      else { setDraft(out); setAsk(""); }
    } catch (err) {
      if (err.name !== "AbortError") setNote(err.message);
    } finally { setBusy(false); }
  };
  const keep = async () => {
    try { await savePortrait(coach, draft); notify?.(`${c.name}'s new look is saved`); onClose(); }
    catch { setNote("Couldn't save it. Check your connection and try again."); }
  };
  const reset = async () => {
    try { await clearPortrait(coach); setDraft(null); notify?.(`${c.name} is back to the original`); }
    catch { setNote("Couldn't switch back. Check your connection and try again."); }
  };

  const status = busy ? `Drawing ${c.name}… this takes about 15 seconds.`
    : draft ? "Here's the new look. Keep it, or describe a change."
    : saved ? `${c.name}'s custom look.`
    : `${c.name}'s original look.`;

  return (
    <Sheet title={`${c.name}'s look`} sub="Describe any look in your own words and it's drawn for you." onClose={onClose} labelledBy="portrait-title" focusField={false}>
      <div className={`portrait-stage${busy ? " busy" : ""}`} style={{ "--c": c.color }}>
        {shown?.img ? <Portrait src={shown.img} mood={busy ? "focused" : draft ? "hyped" : "idle"} label={`${c.name}${draft ? ", new look" : ""}`} /> : <Coach id={coach} mood={busy ? "focused" : "idle"} size={120} badge />}
      </div>
      <p className={`portrait-status${note ? " note" : ""}`} role="status" aria-live="polite">{note || status}</p>
      {/* A draft's answer comes first; describing another change is the quieter way on. */}
      {draft && !busy && (
        <div className="portrait-actions">
          <button type="button" className="btn btn-ink" onClick={keep}>Keep this look</button>
          <button type="button" className="btn btn-ghost" onClick={() => { setDraft(null); setNote(null); }}>Discard</button>
        </div>
      )}

      <form className="portrait-ask" onSubmit={draw}>
        <textarea className="textarea" rows={2} maxLength={400} value={ask} onChange={(e) => setAsk(e.target.value)} disabled={busy}
          aria-label={shown ? `Describe a change to ${c.name}` : `Describe a look for ${c.name}`}
          placeholder={shown ? "Describe a change, like \u201Cgive him aviator sunglasses\u201D" : "Describe a look, like \u201Ca grizzly bear in a red headband\u201D"}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) draw(e); }} />
        <button type="submit" className={`btn ${draft ? "btn-ghost" : "btn-ink"}`} disabled={busy || !ask.trim()}>{busy ? "Drawing…" : shown ? "Change it" : "Draw it"}</button>
      </form>

      {!draft && saved && !busy && (
        <p className="portrait-foot">Miss the original {c.name}? <button type="button" className="btn-quiet" onClick={reset}>Switch back</button></p>
      )}
      <p className="portrait-foot">The other coaches keep their usual look in the gym. Real people and famous characters can't be drawn.</p>
    </Sheet>
  );
}
