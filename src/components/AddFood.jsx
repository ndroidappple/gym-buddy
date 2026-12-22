import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Search, Plus, PenLine, Pencil, ChevronLeft, ChevronRight, Trash2, Check, ScanBarcode, ArrowUp, X, Camera, Mic, Square } from "lucide-react";
import Coach from "./Coach.jsx";
import { COACHES } from "../data/coaches.js";
import { useMealAnswer, MealAnswer } from "./TankMeal.jsx";
import ScanFood from "./ScanFood.jsx";
import { Sheet } from "./ui.jsx";
import { vibrate, plural } from "../lib/util.js";
import { MEALS, unitsFor, nutritionFor, defaultPortion, totals } from "../lib/nutrition.js";
import { yourFoods, pickYourFood, whenLabel, recentMeals } from "../lib/yourFoods.js";
import { readQuery, matchScore, portionFor, mealItems } from "../lib/foodQuery.js";
import { searchFoods, SEARCH_TROUBLE } from "../lib/foodSearch.js";
import { prepareMealPhoto, MAX_MEAL_PHOTOS } from "../lib/image.js";
import { canDictate, startDictation } from "../lib/voice.js";

/* Adding food: one box for everything. It searches your foods (one tap, then Add, ranked by what you
   have and when) and the food databases, and when what's typed reads as a meal in words, the head coach
   answers on the same page, above the matches, with it itemized into one food. Or scan a barcode, or enter it by hand. Every path shows exactly
   what will be logged before Add. `food` is the useFood() store; `meal` and `date` are where it goes. */

const fmt = (n) => Math.round(n).toLocaleString();
const g = (n) => `${Math.round(n)} g`;
/** "150 g" / "1 serving (170 g)" / "2 × breast (172 g)" for a list row. */
export const amountLabel = (e) => (e.unit === "g" || e.unit === "oz" ? `${+e.amount} ${e.unit}` : `${+e.amount === 1 ? "" : `${+e.amount} × `}${e.unit}`);

/** A food from any source (search hit, recent entry, saved food) as { name, brand, source, ref, basis }. */
const asFood = (x) => ({ name: x.name, brand: x.brand || null, source: x.source, ref: x.ref ?? x.source_ref ?? x.id ?? null, basis: x.basis || null });
/** A barcode match on this phone (see foodForBarcode) as a food. */
const scannedFood = ({ kind, item }) => (kind === "saved" ? asFood({ ...item, source: "custom" }) : asFood(item));
/** A food at an amount, as the entry to log. */
const entryFor = (f, amount, unit) => {
  const n = nutritionFor(f.basis, amount, unit);
  return { name: f.name, brand: f.brand, amount, unit, grams: n.grams, kcal: n.kcal, protein: n.protein, carbs: n.carbs, fat: n.fat,
    source: f.source, source_ref: f.ref ? String(f.ref).slice(0, 80) : null, basis: f.basis };
};
/** The amount a + logs: what the portion step would open at (last time's, else the food's default). */
const usualPortion = (f, prior = {}) => {
  const d = defaultPortion(f.basis);
  const unit = prior.unit && unitsFor(f.basis).some((u) => u.label === prior.unit) ? prior.unit : d.unit;
  return { amount: +prior.amount > 0 ? +prior.amount : d.amount, unit };
};

/* On a phone the sheet opens without focusing search: the keyboard rising while the sheet slides up
   reads as two motions fighting, and it covers what's tapped most (your foods, Scan). Tapping the
   search box brings the keyboard. With a real keyboard, search is ready at once. */
const touchScreen = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/** `head`: the head coach, who itemizes a described meal. `pickMeal`: the meal was guessed from the time
    of day (opened from Today), so it's shown as choices to change before anything is added. */
export default function AddFood({ food, head = "tank", meal: meal0, date, targets = null, onClose, notify, pickMeal = false }) {
  const who = COACHES[head].name;
  const [view, setView] = useState({ step: "find" }); // find (with the coach inside) | portion {food} | scan | manual {barcode?}
  // Find stays mounted under the other steps, so Back returns to what was typed, the coach's answer and
  // the results, scrolled where they were.
  const findRef = useRef(null);
  const findTop = useRef(0);
  const leaveFind = (next) => { findTop.current = findRef.current?.closest(".sheet-body")?.scrollTop || 0; setView(next); };
  useLayoutEffect(() => {
    const body = findRef.current?.closest(".sheet-body");
    if (body) body.scrollTop = view.step === "find" ? findTop.current : 0;
  }, [view.step]);
  const [meal, setMeal] = useState(meal0);
  const mealLabel = MEALS.find((m) => m.id === meal)?.label;
  /* A + logs at once and the sheet stays open, so a meal can be built from its parts. What's been added
     shows in a tray at the bottom (Undo takes back the last, Done closes); closing says what went in,
     with an Undo for all of it. The lists above stay as they were, so nothing jumps under the next tap. */
  const [added, setAdded] = useState([]); // { id, name, kcal }, oldest first
  const quick = (f, prior) => {
    const { amount, unit } = usualPortion(f, prior);
    const row = entryFor(f, amount, unit);
    const id = food.addEntry({ date, meal, ...row });
    vibrate(10);
    setAdded((xs) => [...xs, { id, name: row.name, kcal: row.kcal }]);
  };
  const undoLast = () => { const x = added[added.length - 1]; if (!x) return; food.removeEntry(x.id); setAdded(added.slice(0, -1)); };
  const done = () => {
    if (added.length) {
      const ids = added.map((x) => x.id);
      notify?.(`${added.length === 1 ? added[0].name : plural(added.length, "food")} added to ${mealLabel}`, () => ids.forEach((id) => food.removeEntry(id)));
    }
    onClose();
  };
  const addedIds = useMemo(() => new Set(added.map((x) => x.id)), [added]);
  const entries = useMemo(() => food.entries.filter((e) => !addedIds.has(e.id)), [food.entries, addedIds]);
  const add = (row, label) => {
    food.addEntry({ date, meal, ...row });
    notify?.(`${label} added to ${mealLabel}`);
    onClose();
  };
  // Everything a meal was, logged again in one tap ("Yesterday's dinner").
  const addMany = (rows, label) => {
    rows.forEach((row) => food.addEntry({ date, meal, ...row }));
    notify?.(`${label} added to ${mealLabel}`);
    onClose();
  };
  // Where the day stands, so what's picked is picked knowing it: "1,120 kcal left · 45 g protein to go".
  const left = useMemo(() => {
    if (!targets) return null;
    const t = totals(food.entries.filter((e) => e.date === date));
    return { kcal: Math.round(targets.kcal - t.kcal), protein: Math.round(targets.protein - t.protein) };
  }, [targets, food.entries, date]);
  const standing = left && [left.kcal >= 0 ? `${fmt(left.kcal)} kcal left` : `${fmt(-left.kcal)} kcal over`, left.protein > 0 ? `${fmt(left.protein)} g protein to go` : "protein done"].join(" · ");
  const addMeal = ({ meal: m, save }) => {
    // One food for the whole meal; its items ride along in the basis so the breakdown is kept.
    const basis = { perServing: m.total, servingLabel: "meal", items: m.items };
    const ref = save ? food.addFood({ name: m.name, basis }) : null;
    add({ name: m.name, amount: 1, unit: "meal", kcal: m.total.kcal, protein: m.total.protein, carbs: m.total.carbs, fat: m.total.fat, source: "ai", source_ref: ref, basis }, m.name);
  };
  const [editing, setEditing] = useState(null); // the saved food being renamed or deleted
  const saved = view.step === "portion" && ["custom", "ai"].includes(view.food.source) ? food.foods.find((f) => f.id === view.food.ref) || null : null;
  const picked = saved ? { ...view.food, name: saved.name } : view.food; // a rename shows (and logs) at once
  const title = view.step === "scan" ? "Scan a barcode" : view.step === "manual" ? (view.barcode ? "Enter from the label" : "Enter manually")
    : view.step === "portion" ? "How much?" : `Add to ${mealLabel}`;

  return (
    <Sheet title={title} sub={view.step === "find" ? (standing || `Search your foods, or describe what you ate and ${who} works it out.`) : null}
      onClose={done} labelledBy="add-food-title" className="sheet-tall" focusField={!touchScreen()}>
      {view.step !== "find" && (
        <button type="button" className="btn-quiet food-back" onClick={() => setView({ step: "find" })}><ChevronLeft size={16} aria-hidden="true" /> Back</button>
      )}
      {/* Once something's in, the meal stays put: what was added went to the one picked. */}
      {pickMeal && view.step === "find" && !added.length && <MealChips meal={meal} onMeal={setMeal} />}
      <div ref={findRef} style={{ display: view.step === "find" ? "contents" : "none" }}>
        <Find food={food} entries={entries} head={head} meal={meal} date={date} action={`Add to ${mealLabel}`} onMeal={addMeal} onRepeat={addMany}
          onPick={(f, prior) => leaveFind({ step: "portion", food: f, prior })} onQuick={quick} onScan={() => leaveFind({ step: "scan" })} onManual={() => leaveFind({ step: "manual" })}
          tray={added.length > 0 && (
            <div className="food-tray" role="status">
              <span className="food-tray-text"><b>{added.length} added · {fmt(added.reduce((t, x) => t + x.kcal, 0))} kcal</b>
                <span className="sub">{added.map((x) => x.name).join(" · ")}</span></span>
              <button type="button" className="btn-quiet" onClick={undoLast}>Undo</button>
              <button type="button" className="btn btn-ink" onClick={done}>Done</button>
            </div>
          )} />
      </div>
      {view.step === "scan" && <ScanFood food={food} toFood={scannedFood} onFound={(f) => setView({ step: "portion", food: f })} onManual={(barcode) => setView({ step: "manual", barcode })} />}
      {view.step === "portion" && (
        <>
        <Portion item={picked} amount={view.prior?.amount} unit={view.prior?.unit} meal={meal} onMeal={setMeal} action={`Add to ${mealLabel}`}
          onSave={({ amount, unit }) => add(entryFor(picked, amount, unit), picked.name)} />
        {/* Renaming or deleting a saved food lives here, not on every row of the list. */}
        {saved && <button type="button" className="btn-quiet food-edit" onClick={() => setEditing(saved)}><Pencil size={15} aria-hidden="true" /> Rename or delete this saved food</button>}
        {editing && <EditSavedFood food={food} item={editing} onClose={(gone) => { setEditing(null); if (gone) setView({ step: "find" }); }} />}
        </>
      )}
      {view.step === "manual" && (
        <ManualFood meal={meal} onMeal={setMeal} action={`Add to ${mealLabel}`} barcode={view.barcode}
          onSave={({ food: f, save }) => {
            const ref = save ? food.addFood(f) : null;
            const n = nutritionFor(f.basis, 1, unitsFor(f.basis)[0].label);
            add({ name: f.name, brand: f.brand, amount: 1, unit: unitsFor(f.basis)[0].label, grams: n.grams, kcal: n.kcal, protein: n.protein, carbs: n.carbs, fat: n.fat,
              source: save ? "custom" : "quick", source_ref: ref, basis: f.basis }, f.name);
          }} />
      )}
    </Sheet>
  );
}

const TOP = 8; // your foods shown before "Show all"
const MEAL_WORD = Object.fromEntries(MEALS.map((m) => [m.id, m.label.toLowerCase()]));

const AUTO_MS = 900; // a described meal is asked about once typing pauses this long (Return asks at once)

/* One box for everything (see the top of this file), answered like an AI overview above search results.
   When what's typed reads as a meal in words, the head coach's face takes the box's search icon and their
   answer builds in place under the box as soon as typing pauses: the items as understood (one of the
   lifter's own foods ticked, and handed to the coach so it uses their numbers), then the meal and its
   total with one-tap Add. Your foods and the databases stay below it. A correction or an answer to the
   coach's question goes in the box at the bottom, which only shows once there's an answer to change. */
function Find({ food, entries, head, meal, date, action, onMeal, onRepeat, onPick, onQuick, onScan, onManual, tray }) {
  const who = COACHES[head].name;
  const [q, setQ] = useState("");
  const [reply, setReply] = useState(""); // a follow-up to the coach, typed at the bottom
  const [typing, setTyping] = useState(false); // the box at the top has the keyboard
  const a = useMealAnswer({ coach: head, mealSlot: meal });
  const [state, setState] = useState({ status: "idle", results: [] }); // idle | loading | done | error
  const [all, setAll] = useState(false); // every one of your foods, not just the top
  const [lookUp, setLookUp] = useState(false); // search the databases for a description after all
  // Photo meal staging: 1-2 photos + optional short hint before asking the coach.
  const [stagedPhotos, setStagedPhotos] = useState([]); // [{ id, dataUrl }]
  const [photoNote, setPhotoNote] = useState("");
  const [preppingPhoto, setPreppingPhoto] = useState(false);
  const [photoErr, setPhotoErr] = useState("");
  // Voice dictation: targets "search" | "photo" | "follow" | null.
  const dictateOk = useMemo(() => canDictate(), []);
  const [listening, setListening] = useState(null);
  const [voiceErr, setVoiceErr] = useState("");
  const micRef = useRef(null);
  const fileInput = useRef(null);
  const abort = useRef(null);
  const input = useRef(null);
  useEffect(() => () => micRef.current?.stop(), []);
  const ranked = useMemo(() => yourFoods(entries, food.foods, { meal, date }), [entries, food.foods, meal, date]);
  // What's typed: a search, an amount and a food, or a meal in words for the coach (lib/foodQuery.js).
  // A name of one of their own foods is a search for it, however list-like it reads.
  const known = useMemo(() => q.trim() && ranked.some((x) => matchScore(x, q) >= 2), [ranked, q]);
  const read = useMemo(() => readQuery(q, { known }), [q, known]);
  const describing = read.kind === "describe";
  const term = read.kind === "empty" ? "" : read.food;
  // Their own foods first, best match first, then most used.
  const mine = useMemo(() => {
    if (!term) return ranked;
    return ranked.map((x) => ({ x, m: matchScore(x, term) })).filter((r) => r.m > 0).sort((a, b) => b.m - a.m).map((r) => r.x);
  }, [ranked, term]);
  useEffect(() => { setAll(false); setLookUp(false); }, [term]);

  // A described meal, item by item, each matched to one of their own foods where it clearly is one.
  const items = useMemo(() => (describing ? mealItems(q).map((it) => {
    const own = it.food.length >= 3 ? ranked.map((x) => ({ x, m: matchScore(x, it.food) })).filter((r) => r.m >= 2).sort((a, b) => b.m - a.m || b.x.score - a.x.score)[0]?.x : null;
    return { ...it, own };
  }) : []), [describing, q, ranked]);
  const formatKnown = (x) => {
    const p = pickYourFood(x);
    const n = nutritionFor(p.food.basis, p.amount || 1, p.unit || unitsFor(p.food.basis)[0].label);
    return `${p.food.name}: ${p.amount || 1} ${p.unit || "serving"} = ${fmt(n.kcal)} kcal, ${Math.round(n.protein)} g protein, ${Math.round(n.carbs)} g carbs, ${Math.round(n.fat)} g fat`;
  };
  // What the coach is told about those foods: their usual amount and its numbers.
  const knownLines = (its) => [...new Set(its.filter((it) => it.own).map((it) => formatKnown(it.own)))];
  // For meal photos, pass the lifter's top regular foods so the coach recognizes their usual shake or bowl.
  const topKnownLines = () => [...new Set(ranked.slice(0, 12).map(formatKnown))];

  // The food databases, as they type, after a short pause; a newer search cancels the one in flight.
  // A description doesn't go to them (its words would only find pieces of it) unless asked.
  const dbTerm = describing && !lookUp ? "" : term;
  useEffect(() => {
    abort.current?.abort();
    if (dbTerm.length < 2) { setState({ status: "idle", results: [] }); return; }
    const ctl = new AbortController();
    abort.current = ctl;
    setState((s) => ({ ...s, status: "loading" }));
    const t = setTimeout(() => {
      searchFoods({ q: dbTerm, signal: ctl.signal })
        .then((r) => setState({ status: "done", results: r.results || [], partial: r.partial }))
        .catch((e) => { if (e.name !== "AbortError") setState({ status: "error", results: [], kind: e.kind }); });
    }, 350);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [dbTerm]);
  // A database food that's already one of theirs shows once, as theirs.
  const mineKeys = useMemo(() => new Set(mine.map((x) => `${x.name}|${x.brand || ""}`.toLowerCase())), [mine]);
  const results = state.results.filter((x) => !mineKeys.has(`${x.name}|${x.brand || ""}`.toLowerCase()));

  // Earlier meals to log again in one tap: for lunch, last night's dinner (leftovers) and yesterday's lunch.
  const repeats = useMemo(() => recentMeals(entries, { meal, date }), [entries, date, meal]);

  // Whether one of their own foods can take the amount typed. A food saved as a whole meal (one Tank made,
  // "1 meal") has no piece size, so "5 pieces of bacon" can't be counted out of it. A plain count still
  // can ("2 smoothies" is two of the usual).
  const fits = (x) => read.kind !== "amount" || !read.unit || !!portionFor(unitsFor(pickYourFood(x).food.basis), read.amount, read.unit);
  const typedAmount = read.kind === "amount" && read.unit ? `${fmtAmount(read.amount)} ${read.unit}${read.amount !== 1 && !/s$/.test(read.unit) ? "s" : ""}` : "";
  // An amount typed with the food starts its portion there: "200g chicken breast" opens at 200 g.
  const mineAt = (x) => {
    const p = pickYourFood(x);
    const at = read.kind === "amount" && fits(x) ? portionFor(unitsFor(p.food.basis), read.amount, read.unit) : null;
    return [p.food, at ? { amount: at.unit ? at.amount : at.amount * (p.unit && p.amount ? p.amount : 1), unit: at.unit || p.unit } : { amount: p.amount, unit: p.unit }];
  };
  const pickMine = (x) => onPick(...mineAt(x));
  // The row's + logs it at that amount without leaving the list; it ticks for a moment to say so.
  const [ticked, setTicked] = useState(null);
  const tick = useRef(null);
  useEffect(() => () => clearTimeout(tick.current), []);
  const quickMine = (x) => {
    onQuick(...mineAt(x));
    setTicked(x.key);
    clearTimeout(tick.current);
    tick.current = setTimeout(() => setTicked(null), 1200);
  };
  const pickResult = (x) => {
    const at = read.kind === "amount" ? portionFor(unitsFor(x.basis), read.amount, read.unit) : null;
    onPick(x, at || undefined);
  };
  // The answer sits right under the box: back to the top to see it.
  const toAnswer = () => input.current?.closest(".sheet-body")?.scrollTo({ top: 0, behavior: "smooth" });
  const askCoach = (text) => {
    setStagedPhotos([]);
    setPhotoNote("");
    a.ask(text, knownLines(mealItems(text).map((it) => ({ ...it, own: items.find((x) => x.text === it.text)?.own }))));
    toAnswer();
  };

  // Pick 1-2 photos (camera or library), prep on the phone, and open the photo composer.
  const onPickPhotos = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    setPhotoErr("");
    setVoiceErr("");
    const room = MAX_MEAL_PHOTOS - stagedPhotos.length;
    if (room <= 0) return;
    setPreppingPhoto(true);
    try {
      const next = [];
      for (const f of files.slice(0, room)) {
        const prepared = await prepareMealPhoto(f);
        next.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, dataUrl: prepared.dataUrl });
      }
      if (next.length) {
        // Carry over anything already typed in the top box as the optional photo note.
        if (q.trim() && !photoNote.trim()) { setPhotoNote(q.trim()); setQ(""); }
        setStagedPhotos((prev) => [...prev, ...next].slice(0, MAX_MEAL_PHOTOS));
        if (a.status !== "idle") a.reset();
        toAnswer();
      }
    } catch (err) {
      setPhotoErr(err?.message || "Couldn't read that photo. Try another one.");
    } finally {
      setPreppingPhoto(false);
    }
  };

  const removeStagedPhoto = (id) => {
    setStagedPhotos((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (!next.length) setPhotoNote("");
      return next;
    });
  };

  const analyzePhotos = (e) => {
    e?.preventDefault();
    if (!stagedPhotos.length || preppingPhoto) return;
    if (listening) { micRef.current?.stop(); setListening(null); }
    const images = stagedPhotos.map((p) => p.dataUrl);
    const note = photoNote.trim();
    setStagedPhotos([]);
    setPhotoNote("");
    setPhotoErr("");
    a.askPhoto({ images, note, known: topKnownLines() });
    toAnswer();
  };

  const toggleVoice = (target) => {
    setVoiceErr("");
    if (listening) {
      const was = listening;
      micRef.current?.stop();
      setListening(null);
      if (was === target) return;
    }
    setListening(target);
    vibrate(10);
    micRef.current = startDictation({
      onInterim: (text) => {
        if (target === "search") setQ(text);
        else if (target === "photo") setPhotoNote(text);
        else if (target === "follow") setReply(text);
      },
      onFinal: (text) => {
        if (target === "search") {
          setQ(text);
          const r = readQuery(text, { known: ranked.some((x) => matchScore(x, text) >= 2) });
          if (r.kind === "describe") askCoach(r.text);
        } else if (target === "photo") {
          setPhotoNote(text);
        } else if (target === "follow") {
          setReply(text);
        }
      },
      onError: (msg) => setVoiceErr(msg),
      onEnd: () => setListening((cur) => (cur === target ? null : cur)),
    });
  };

  // A described meal is asked about once typing pauses; something else typed drops the answer (a newer
  // description asks again, and an answer already given comes back without asking).
  // Photo answers stay put while the search box is empty.
  const hasPhotoAnswer = a.photos.length > 0;
  useEffect(() => {
    if (!read.text) { if (!hasPhotoAnswer) a.reset(); return; }
    if (!describing) { if (a.asked && a.asked !== read.text && !hasPhotoAnswer) a.reset(); return; }
    if (read.text === a.asked) return;
    const t = setTimeout(() => askCoach(read.text), AUTO_MS);
    return () => clearTimeout(t);
  }, [read.text, describing, hasPhotoAnswer]); // eslint-disable-line react-hooks/exhaustive-deps
  const pending = describing && read.text !== a.asked && !stagedPhotos.length;
  const answered = !pending && a.status !== "idle";
  // The box at the bottom is for changing an answer, so it waits for one (or for a follow-up's), and
  // steps aside while the box at the top is being typed in.
  const canFollow = answered && (a.status !== "working" || !!a.earlier) && !typing && !stagedPhotos.length;
  const follow = (text) => { a.follow(text); setReply(""); toAnswer(); };
  // Return: a description is asked about now, and so is an amount none of their foods can take; an amount
  // opens the best match; a search just closes the keyboard.
  const submit = (e) => {
    e.preventDefault();
    if (describing) { input.current?.blur(); if (pending) askCoach(read.text); return; }
    if (coachFirst && read.kind === "amount") { input.current?.blur(); return askCoach(read.text); }
    if (read.kind === "amount" && mine[0]) return pickMine(mine[0]);
    if (read.kind === "amount" && results[0]) return pickResult(results[0]);
    input.current?.blur();
  };

  // "4× · usually breakfast · yesterday": why it's here, so the list's order makes sense.
  const why = (x) => [x.brand, x.count > 1 && `${x.count}×`, MEAL_WORD[x.usual] && `usually ${MEAL_WORD[x.usual]}`, x.lastDate ? whenLabel(x.lastDate) : "saved"].filter(Boolean).join(" · ");
  // An amount none of their own foods can take: the usual portion would be wrong.
  const usual = (x) => { const p = pickYourFood(x); return `${fmtAmount(p.amount || 1)} ${p.unit || "serving"}`; };
  const shown = all ? mine : mine.slice(0, term ? 5 : TOP);
  const more = mine.length - shown.length;

  // Asking the coach is never last: it goes above the databases (the weakest match for whole foods like
  // "bacon"), and to the top when none of their own foods can take what was typed as it is.
  const offerCoach = read.kind !== "empty" && !describing && !answered && !stagedPhotos.length;
  const coachFirst = offerCoach && !(mine.length && fits(mine[0]));
  const coachRow = (
    <button type="button" className={"tank-row" + (coachFirst ? " lead" : "")} onClick={() => askCoach(read.text)}>
      <Coach id={head} size={28} still decorative />
      <span className="tank-row-text"><b>Ask {who} about <q>{read.text}</q></b><small>{who} works out the macros from what you typed.</small></span>
      <ChevronRight size={18} aria-hidden="true" className="muted" />
    </button>
  );

  const box = (
    <form className="food-search" role="search" onSubmit={submit}>
      {describing ? <span className="food-search-coach" aria-hidden="true"><Coach id={head} size={22} still decorative /></span> : <Search size={18} aria-hidden="true" />}
      <label htmlFor="food-q" className="sr-only">Search foods, or describe a meal</label>
      <input id="food-q" ref={input} type="search" autoFocus={!touchScreen()} value={q} onChange={(e) => setQ(e.target.value)}
        onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
        placeholder={listening === "search" ? "Listening…" : "Search or describe a meal"}
        enterKeyHint={describing || (coachFirst && read.kind === "amount") ? "send" : read.kind === "amount" ? "go" : "search"} autoComplete="off" />
      <div className="food-actions">
        {dictateOk && (
          <button type="button" className={"icon-btn food-act mic-btn" + (listening === "search" ? " live" : "")}
            onClick={() => toggleVoice("search")} aria-pressed={listening === "search"}
            aria-label={listening === "search" ? "Stop voice input" : "Speak a meal"}>
            {listening === "search" ? <Square size={15} fill="currentColor" strokeWidth={2.4} /> : <Mic size={19} />}
          </button>
        )}
        <button type="button" className="icon-btn food-act" onClick={() => fileInput.current?.click()}
          disabled={preppingPhoto || stagedPhotos.length >= MAX_MEAL_PHOTOS} aria-label="Log meal from photo">
          <Camera size={20} />
        </button>
        <button type="button" className="icon-btn food-act food-scan" onClick={onScan} aria-label="Scan a barcode">
          <ScanBarcode size={20} />
        </button>
      </div>
      <input ref={fileInput} type="file" accept="image/*" multiple onChange={onPickPhotos} className="sr-only" aria-label="Choose meal photo" />
    </form>
  );

  return (
    <>
      {/* The box stays at the top while the list scrolls under it. */}
      <div className="food-box">
        {box}
        {(voiceErr || photoErr) && (
          <p className="food-hint" role="alert">
            <span>{photoErr || voiceErr}</span>
            <button type="button" className="btn-quiet" onClick={() => { setPhotoErr(""); setVoiceErr(""); }}>Dismiss</button>
          </p>
        )}
      </div>

      {/* Staged meal photo(s): add an optional note or 2nd photo (drink / label), then ask the coach. */}
      {(preppingPhoto || stagedPhotos.length > 0) && (
        <form className="photo-draft" onSubmit={analyzePhotos} aria-label="Meal photo ready to analyze">
          <div className="photo-draft-head">
            <Coach id={head} size={26} mood="focused" still decorative />
            <b>{preppingPhoto ? "Preparing photo…" : `${stagedPhotos.length === 1 ? "Photo ready" : "2 photos ready"}`}</b>
            <button type="button" className="btn-quiet photo-cancel" onClick={() => { setStagedPhotos([]); setPhotoNote(""); setPhotoErr(""); }}>Cancel</button>
          </div>
          <div className="photo-thumbs">
            {stagedPhotos.map((p, idx) => (
              <div key={p.id} className="photo-thumb">
                <img src={p.dataUrl} alt={`Selected meal photo ${idx + 1}`} />
                <button type="button" className="photo-rm" onClick={() => removeStagedPhoto(p.id)} aria-label={`Remove photo ${idx + 1}`}>
                  <X size={14} strokeWidth={3} aria-hidden="true" />
                </button>
              </div>
            ))}
            {stagedPhotos.length < MAX_MEAL_PHOTOS && !preppingPhoto && (
              <button type="button" className="photo-add" onClick={() => fileInput.current?.click()}>
                <Plus size={18} strokeWidth={2.6} aria-hidden="true" />
                <span>2nd photo</span>
                <small>Drink or label</small>
              </button>
            )}
          </div>
          <div className="photo-note-row">
            <label htmlFor="photo-note" className="sr-only">Optional note about the meal</label>
            <input id="photo-note" className="photo-note-in" value={photoNote} onChange={(e) => setPhotoNote(e.target.value)}
              placeholder={listening === "photo" ? "Listening…" : "Optional note (e.g. double chicken, light oil)"}
              autoComplete="off" enterKeyHint="send" />
            {dictateOk && (
              <button type="button" className={"icon-btn mic-btn" + (listening === "photo" ? " live" : "")}
                onClick={() => toggleVoice("photo")} aria-pressed={listening === "photo"}
                aria-label={listening === "photo" ? "Stop voice note" : "Speak a note"}>
                {listening === "photo" ? <Square size={14} fill="currentColor" strokeWidth={2.4} /> : <Mic size={18} />}
              </button>
            )}
          </div>
          <button type="submit" className="btn btn-ink photo-go" disabled={!stagedPhotos.length || preppingPhoto}>
            Ask {who}
          </button>
        </form>
      )}

      {/* The coach's answer, first, like an overview above the results. */}
      {(pending || answered) && !stagedPhotos.length && (
        <MealAnswer a={a} pending={pending} coach={head} action={action} onAdd={onMeal} onManual={onManual} onFollow={follow}
          onDismiss={hasPhotoAnswer ? () => a.reset() : null}
          items={items.map((it) => ({ amount: it.amount != null ? `${fmtAmount(it.amount)}${it.unit ? ` ${it.unit}` : ""}` : null, label: it.own ? it.own.name : it.food, own: !!it.own }))} />
      )}

      {coachFirst && coachRow}

      {(mine.length > 0 || read.kind === "empty") && (
        <section className="section food-group" aria-labelledby="your-foods-lbl">
          <h3 className="lbl" id="your-foods-lbl">Your foods</h3>
          {read.kind === "empty" && repeats.map((r) => (
            <button key={r.date + r.meal} type="button" className="food-repeat" onClick={() => onRepeat(r.entries.map(copyEntry), r.label[0].toUpperCase() + r.label.slice(1))}>
              <span className="name">{r.label[0].toUpperCase() + r.label.slice(1)}<span className="sub detail">{r.entries.map((e) => e.name).join(" · ")}</span></span>
              <span className="food-kcal">{fmt(totals(r.entries).kcal)}<small> kcal</small></span>
              <Plus size={18} aria-hidden="true" className="muted" />
            </button>
          ))}
          {mine.length ? (
            <div className="list">
              {shown.map((x) => (
                <div key={x.key} className="list-row food-row food-row-wrap">
                  <button type="button" className="food-row-main" onClick={() => pickMine(x)}>
                    <span className="name">{x.name}<span className="sub detail">{fits(x) ? why(x) : `Your usual ${usual(x)}, not ${typedAmount}`}</span></span>
                    {x.kcal != null && <span className="food-kcal">{fmt(x.kcal)}<small> kcal</small></span>}
                  </button>
                  <button type="button" className={"icon-btn food-quick" + (ticked === x.key ? " ticked" : "")} onClick={() => quickMine(x)} aria-label={`Add ${x.name}`}>
                    {ticked === x.key ? <Check size={18} strokeWidth={3} /> : <Plus size={18} />}
                  </button>
                </div>
              ))}
              {more > 0 && <button type="button" className="list-row food-more" onClick={() => setAll(true)}>Show all {mine.length}</button>}
            </div>
          ) : (
            // Nothing logged yet: the box itself is the way in, so say what it can do.
            <div className="food-first">
              <Coach id={head} size={40} still decorative />
              <p>Snap a photo, speak or type what you ate (like <q>2 eggs and toast</q>), and {who} works out the macros. Or search, or scan a barcode.</p>
            </div>
          )}
        </section>
      )}

      {offerCoach && !coachFirst && coachRow}

      {describing && !lookUp && term.length >= 2 && (
        <button type="button" className="btn-quiet food-lookup" onClick={() => setLookUp(true)}><Search size={15} aria-hidden="true" /> Search the food database instead</button>
      )}

      {dbTerm.length >= 2 && (
        <section className="section food-group" aria-labelledby="food-db-lbl" aria-busy={state.status === "loading"}>
          <h3 className="lbl food-db-lbl" id="food-db-lbl">Food database<span className="detail">USDA · Open Food Facts</span></h3>
          {state.status === "loading" && (
            <div className="list food-skel" aria-label="Searching">{[0, 1, 2].map((k) => <div key={k} className="list-row"><i /><i /></div>)}</div>
          )}
          {state.status === "error" && <p className="setup-hint" role="alert">{SEARCH_TROUBLE[state.kind] || SEARCH_TROUBLE.busy}</p>}
          {state.status === "done" && (
            results.length
              ? <div className="list food-results">{results.map((x) => (
                <div key={x.id} className="list-row food-row food-row-wrap">
                  <button type="button" className="food-row-main" onClick={() => pickResult(x)}>
                    <span className="name">{x.name}<span className="sub">{[x.brand, serving(x)].filter(Boolean).join(" · ")}</span></span>
                    <ChevronRight size={18} aria-hidden="true" className="muted" />
                  </button>
                </div>
              ))}</div>
              : <p className="small muted">Nothing found for <q>{dbTerm}</q>{state.partial ? " (one food database didn't answer, so try again in a moment)" : ""}. Try fewer words, or describe it to {who}.</p>
          )}
        </section>
      )}

      {<button type="button" className="btn-quiet food-manual" onClick={onManual}><PenLine size={15} aria-hidden="true" /> Enter manually</button>}

      {/* What's been added with +, until Done; it steps aside while the answer is being corrected. */}
      {!canFollow && tray}
      {/* Once there's an answer: correct it, add to it, or answer the coach's question, here at the bottom. */}
      {canFollow && (
        <form className="chat-input answer-follow" onSubmit={(e) => { e.preventDefault(); if (reply.trim() && a.status !== "working") follow(reply.trim()); }} aria-busy={a.status === "working"}>
          <label htmlFor="food-more" className="sr-only">{a.status === "asking" ? `Answer ${who}` : `Correct it or add more`}</label>
          <input id="food-more" className="lift-reply-input" value={reply} onChange={(e) => setReply(e.target.value)} autoComplete="off" enterKeyHint="send"
            placeholder={listening === "follow" ? "Listening…" : a.status === "asking" ? `Answer ${who}` : "Correct it or add more"} />
          {dictateOk && (
            <button type="button" className={"icon-btn follow-mic mic-btn" + (listening === "follow" ? " live" : "")}
              onClick={() => toggleVoice("follow")} aria-pressed={listening === "follow"}
              aria-label={listening === "follow" ? "Stop voice correction" : "Speak a correction"}>
              {listening === "follow" ? <Square size={14} fill="currentColor" strokeWidth={2.4} /> : <Mic size={18} />}
            </button>
          )}
          <button type="submit" aria-label="Send" disabled={!reply.trim() || a.status === "working"}><ArrowUp size={20} strokeWidth={2.8} /></button>
        </form>
      )}
    </>
  );
}

/** "2", "½", "1.5" for a chip. */
const fmtAmount = (n) => ({ 0.5: "½", 0.25: "¼", 0.75: "¾" }[n] ?? String(Math.round(n * 100) / 100));
/** A logged entry, as a new entry to log again (any date and meal). */
const copyEntry = (e) => ({ name: e.name, brand: e.brand ?? null, amount: e.amount, unit: e.unit, grams: e.grams ?? null, kcal: e.kcal, protein: e.protein, carbs: e.carbs, fat: e.fat,
  source: e.source, source_ref: e.source_ref ?? null, basis: e.basis ?? null });

/** A database food's usual serving and its calories ("1 cup (240 g) · 170 kcal"), else per 100 g. */
function serving(x) {
  const b = x.basis;
  if (!b) return "";
  if (b.perServing) return `${b.servingLabel || "serving"} · ${fmt(b.perServing.kcal)} kcal`;
  const p = (b.portions || []).find((u) => u.grams > 0);
  if (p) return `${p.label} · ${fmt(nutritionFor(b, 1, p.label).kcal)} kcal`;
  return `${fmt(b.per100.kcal)} kcal / 100 g`;
}

function MealChips({ meal, onMeal }) {
  return (
    <div className="setup-choices food-meals" role="group" aria-label="Meal">
      {MEALS.map((m) => <button key={m.id} type="button" className="chip" aria-pressed={meal === m.id} onClick={() => onMeal(m.id)}>{m.label}</button>)}
    </div>
  );
}

const MACROS = [["kcal", "kcal"], ["protein", "protein"], ["carbs", "carbs"], ["fat", "fat"]];
const macroValue = (k, v) => (k === "kcal" ? fmt(v) : g(v));

/** The totals. With `onShow` (a meal with a breakdown), each is a button picking what the breakdown lists. */
function Macros({ n, shown, onShow }) {
  return (
    <div className="food-macros" aria-live="polite" role={onShow ? "group" : undefined} aria-label={onShow ? "Show per ingredient" : undefined}>
      {MACROS.map(([k, label]) => onShow
        ? <button key={k} type="button" aria-pressed={shown === k} onClick={() => onShow(k)}><b>{macroValue(k, n[k])}</b><span>{label}</span></button>
        : <div key={k}><b>{macroValue(k, n[k])}</b><span>{label}</span></div>)}
    </div>
  );
}

/** Amount and unit for a food with a known basis, with the result shown live. Also used to edit an entry. */
/** `extra`: more actions under the main one, before Remove (Log again, when editing an entry). */
export function Portion({ item, amount: a0, unit: u0, meal, onMeal, action, onSave, onDelete, extra = null, editName = false }) {
  const [name, setName] = useState(item.name);
  const units = unitsFor(item.basis);
  const d = defaultPortion(item.basis);
  const [amount, setAmount] = useState(String(a0 ?? d.amount));
  const [unit, setUnit] = useState(u0 && units.some((u) => u.label === u0) ? u0 : d.unit);
  const n = nutritionFor(item.basis, amount, unit);
  const ok = +amount > 0 && +amount < 100000;
  // A meal's ingredients, scaled to the amount, showing whichever total was tapped last.
  const items = item.basis?.items ?? [];
  const [shown, setShown] = useState("kcal");
  const scale = item.basis?.perServing ? Math.max(0, +amount || 0) : 1;
  const step = unit === "g" ? 10 : unit === "oz" ? 1 : 0.5;
  // Switching unit keeps the same amount of food: 170 g becomes 6 oz or 1 serving (170 g).
  const switchUnit = (u) => {
    if (u.label === unit) return;
    setUnit(u.label);
    if (!u.grams || !n.grams) return;
    const v = n.grams / u.grams;
    setAmount(String(u.label === "g" ? Math.round(v) : u.label === "oz" ? Math.round(v * 10) / 10 : Math.max(0.25, Math.round(v * 4) / 4)));
  };
  const bump = (dir) => setAmount((v) => String(Math.max(step, Math.round(((+v || 0) + dir * step) * 100) / 100)));
  return (
    <form className="food-form" onSubmit={(e) => { e.preventDefault(); if (ok) onSave({ amount: +amount, unit, n, name: name.trim() || item.name }); }}>
      {editName
        ? <NameField value={name} onChange={setName} />
        : <div className="food-title"><b>{item.name}</b>{item.brand && <span className="muted small">{item.brand}</span>}</div>}
      {items.length > 0 && (
        <ul className="meal-breakdown" aria-label={`Per ingredient: ${shown}`}>
          <li className="meal-breakdown-head">{shown}</li>
          {items.map((x, i) => <li key={i}>{x.food} · {x.estimated && !String(x.amount).startsWith("~") ? "~" : ""}{x.amount}<span>{macroValue(shown, (x[shown] || 0) * scale)}</span></li>)}
        </ul>
      )}
      <div className="food-amount">
        <button type="button" className="icon-btn boxed" onClick={() => bump(-1)} aria-label="Less">−</button>
        <input className="input tn" type="number" inputMode="decimal" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount" />
        <button type="button" className="icon-btn boxed" onClick={() => bump(1)} aria-label="More">+</button>
      </div>
      <div className="setup-choices" role="group" aria-label="Unit">
        {units.map((u) => <button key={u.label} type="button" className="chip" aria-pressed={unit === u.label} onClick={() => switchUnit(u)}>{u.label}</button>)}
      </div>
      <Macros n={n} shown={shown} onShow={items.length > 0 ? setShown : undefined} />
      {onMeal && <MealChips meal={meal} onMeal={onMeal} />}
      <div className="food-cta"><button type="submit" className="btn btn-ink" disabled={!ok}><Check size={18} strokeWidth={3} aria-hidden="true" /> {action}</button></div>
      {extra}
      {onDelete && <button type="button" className="btn-quiet danger" onClick={onDelete}><Trash2 size={16} aria-hidden="true" style={{ verticalAlign: -3 }} /> Remove</button>}
    </form>
  );
}

const numField = (label, value, set, props = {}) => (
  <label className="field"><span className="lbl">{label}</span>
    <input className="input tn" type="number" inputMode="decimal" step="any" min="0" value={value} onChange={(e) => set(e.target.value)} {...props} /></label>
);

/** Calories (and macros if known) with no food behind them: a restaurant meal, a label at hand. Also edits one. */
export function QuickAdd({ entry, meal, onMeal, action, onSave, onDelete, extra = null }) {
  const [name, setName] = useState(entry?.name ?? "");
  const [kcal, setKcal] = useState(entry ? String(Math.round(entry.kcal)) : "");
  const [p, setP] = useState(entry?.protein ? String(entry.protein) : "");
  const [c, setC] = useState(entry?.carbs ? String(entry.carbs) : "");
  const [f, setF] = useState(entry?.fat ? String(entry.fat) : "");
  const ok = +kcal > 0 && +kcal < 20000;
  return (
    <form className="food-form" onSubmit={(e) => { e.preventDefault(); if (ok) onSave({ name: name.trim() || "Quick add", kcal: Math.round(+kcal), protein: +p || 0, carbs: +c || 0, fat: +f || 0 }); }}>
      <label className="field"><span className="lbl">Name (optional)</span>
        <input className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="e.g. Chipotle bowl" /></label>
      {numField("Calories", kcal, setKcal, { autoFocus: !entry, required: true })}
      <div className="grid-3">{numField("Protein g", p, setP)}{numField("Carbs g", c, setC)}{numField("Fat g", f, setF)}</div>
      {onMeal && <MealChips meal={meal} onMeal={onMeal} />}
      <div className="food-cta"><button type="submit" className="btn btn-ink" disabled={!ok}><Check size={18} strokeWidth={3} aria-hidden="true" /> {action}</button></div>
      {extra}
      {onDelete && <button type="button" className="btn-quiet danger" onClick={onDelete}><Trash2 size={16} aria-hidden="true" style={{ verticalAlign: -3 }} /> Remove</button>}
    </form>
  );
}

/** Enter a food by hand: from a label, or just the calories. Saving it to your foods is optional;
    with a weight, it can later be logged in g and oz too. With a `barcode` (a scan no database
    knew), the food keeps it, so the next scan finds it; saving is on by default then. */
function ManualFood({ meal, onMeal, action, onSave, barcode }) {
  const [name, setName] = useState("");
  const [serving, setServing] = useState("serving");
  const [grams, setGrams] = useState("");
  const [kcal, setKcal] = useState("");
  const [p, setP] = useState(""), [c, setC] = useState(""), [f, setF] = useState("");
  const [save, setSave] = useState(!!barcode);
  const ok = +kcal > 0 && +kcal < 20000;
  const submit = (e) => {
    e.preventDefault();
    if (!ok) return;
    const per = { kcal: Math.round(+kcal), protein: +p || 0, carbs: +c || 0, fat: +f || 0 };
    const label = serving.trim() || "serving";
    const w = +grams;
    const basis = w > 0
      ? { per100: Object.fromEntries(Object.entries(per).map(([k, v]) => [k, Math.round((v / w) * 1000) / 10])), portions: [{ label: `${label} (${w} g)`, grams: w }] }
      : { perServing: per, servingLabel: label };
    if (barcode) basis.barcode = barcode;
    onSave({ food: { name: name.trim() || "Quick add", brand: null, basis }, save: save && !!name.trim() });
  };
  return (
    <form className="food-form" onSubmit={submit}>
      {barcode && <p className="setup-hint">Barcode {barcode}. Copy the label's serving and nutrition; the weight lets you log it in grams too.</p>}
      <label className="field"><span className="lbl">Name</span>
        <input className="input" autoFocus value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="e.g. Chipotle bowl" /></label>
      {numField("Calories", kcal, setKcal, { required: true })}
      <div className="grid-3">{numField("Protein g", p, setP)}{numField("Carbs g", c, setC)}{numField("Fat g", f, setF)}</div>
      <div className="grid-2">
        <label className="field"><span className="lbl">Serving</span><input className="input" value={serving} maxLength={40} onChange={(e) => setServing(e.target.value)} placeholder="e.g. 1 slice" /></label>
        {numField("Weight g (optional)", grams, setGrams)}
      </div>
      <label className="check-row"><input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} disabled={!name.trim()} />
        <span>Save to my foods<small>{!name.trim() ? "Give it a name to save it." : barcode ? "Scanning it next time finds it." : "One tap to log it next time."}</small></span></label>
      <MealChips meal={meal} onMeal={onMeal} />
      <div className="food-cta"><button type="submit" className="btn btn-ink" disabled={!ok}><Check size={18} strokeWidth={3} aria-hidden="true" /> {action}</button></div>
    </form>
  );
}

/** A name field that looks editable: used wherever a food's name can be changed. */
export function NameField({ value, onChange, label = "Name" }) {
  return (
    <label className="field name-field"><span className="lbl">{label}</span>
      <span className="name-input"><input className="input" value={value} maxLength={60} onChange={(e) => onChange(e.target.value)} enterKeyHint="done" />
        <Pencil size={16} aria-hidden="true" /></span></label>
  );
}

/** Rename or delete one of your saved foods. Past log entries keep the name they were logged with. */
function EditSavedFood({ food, item, onClose }) {
  const [name, setName] = useState(item.name);
  const [confirm, setConfirm] = useState(false);
  const save = (e) => { e.preventDefault(); if (name.trim()) food.updateFood(item.id, { name: name.trim() }); onClose(false); };
  return (
    <Sheet title="Your food" sub="Renaming changes it for next time; past entries keep their name." onClose={() => onClose(false)} labelledBy="saved-food-title">
      <form className="food-form" onSubmit={save}>
        <NameField value={name} onChange={setName} />
        <button type="submit" className="btn btn-ink" disabled={!name.trim()}>Save name</button>
        {confirm
          ? <button type="button" className="btn btn-danger" onClick={() => { food.removeFood(item.id); onClose(true); }}>Delete {item.name}</button>
          : <button type="button" className="btn-quiet danger" onClick={() => setConfirm(true)}><Trash2 size={16} aria-hidden="true" style={{ verticalAlign: -3 }} /> Delete from your foods</button>}
      </form>
    </Sheet>
  );
}
