import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, Copy, CopyPlus, MessageCircle, Pencil, Trash2, TrendingUp, Wine, Search, Check } from "lucide-react";
import { alcoholOf, drinksLabel } from "../lib/wellness.js";
import Coach from "../components/Coach.jsx";
import CoachChat from "../components/CoachChat.jsx";
import { COACHES } from "../data/coaches.js";
import { InfoButton, Sheet, EmptyState, TitleSwitch, NavBar, LargeTitle, PopMenu } from "../components/ui.jsx";

import AddFood, { Portion, QuickAdd, amountLabel } from "../components/AddFood.jsx";
import { MEALS, totals, byDate, weekSummary, addDays } from "../lib/nutrition.js";
import { savedFoodFor } from "../lib/food.js";
import { href } from "../lib/router.js";
import { today, longDate, plural, vibrate } from "../lib/util.js";
import Roll from "../components/Roll.jsx";
import NutritionTrends, { TrendsDetail, TREND_DETAILS } from "./NutritionTrends.jsx";

/* The Nutrition tab with food tracking off: the pitch for turning it on. It sells how little it asks
   (say what you ate, the coach does the math) with one example, three short reasons and one button.
   The tab is there by default; anyone who doesn't want it hides it here or in Settings (prefs.nutritionTab). */
export function NutritionOff({ prefs, setPref, go, head }) {
  const who = COACHES[head]?.name || "Tank";
  const turnOn = () => {
    setPref("nutrition", { ...prefs.nutrition, on: true });
    if (!prefs.nutrition?.targets) go(href("nutrition", "setup"), { replace: true });
  };
  const hide = () => { setPref("nutritionTab", false); go(href("today"), { replace: true }); };
  return (
    <main className="screen has-tabs">
      <NavBar title="Nutrition" />
      <LargeTitle inline>Nutrition</LargeTitle>
      <div className="body pitch">
        <section className="pitch-hero">
          <h2 className="pitch-title">Log a meal in one sentence.</h2>
          <p className="pitch-sub">Type what you ate. {who} does the math.</p>
          {/* An example, not a control: what typing a meal gets you. */}
          <div className="pitch-demo" role="img" aria-label={`Example: you type "two eggs and toast" and ${who} logs it as 220 calories and 16 grams of protein.`}>
            <div className="pitch-type" aria-hidden="true"><Search size={18} strokeWidth={2.4} /><span className="pitch-typed">two eggs and toast</span><span className="pitch-caret" /></div>
            <div className="pitch-result" aria-hidden="true">
              <Coach id={head} mood="encourage" size={40} still decorative />
              <span className="pitch-result-text"><b>Logged to breakfast</b><span>220 kcal · 16 g protein</span></span>
              <Check size={20} strokeWidth={3} className="pitch-check" />
            </div>
          </div>
        </section>
        <ul className="pitch-list">
          <li><b>Protein, sorted.</b> See calories left and protein to go, every day.</li>
          <li><b>Bulk or cut on pace.</b> Set a weight goal. GymBuddy checks your real progress and suggests changes.</li>
          <li><b>One plan.</b> {who} coaches your food and your lifting together.</li>
        </ul>
        <button type="button" className="btn btn-ink pitch-cta" onClick={turnOn}>Start tracking food</button>
        <p className="pitch-foot">{prefs.nutrition?.targets ? "Your targets are still saved." : "About a minute to set up."}<br />Not for you? <button type="button" onClick={hide}>Hide this tab</button></p>
      </div>
    </main>
  );
}

/* The Nutrition tab has two views. Day (#/nutrition): one day at a time, today by default. Calories left
   and the three macros against target, then the day's meals with what's in them, then the week so far.
   Trends (#/nutrition/trends): eating against targets over weeks and months. It always opens on Day,
   since logging is the job here; Trends is a tap away, or from the week's See trends. */

const fmt = (n) => Math.round(n).toLocaleString();

export default function Nutrition({ food, prefs, notify, sessions, weighins, program, name, head, coachChat, nutrition, onProgramChange, go, back, open, detail, well = null }) {
  const trends = open === "trends";
  const show = (v) => go(v === "trends" ? href("nutrition", "trends") : href("nutrition"), { replace: true });
  const [asking, setAsking] = useState(false);
  const n = prefs.nutrition || {};
  const t = n.targets;
  // null follows today: the home screen app can sleep for days, and a day picked when it opened
  // would go stale, logging food to yesterday while the coach reads today.
  const [picked, setPicked] = useState(null);
  const date = picked || today();
  const setDate = (d) => setPicked(d === today() ? null : d);
  const [, wake] = useState(0);
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === "visible") wake((x) => x + 1); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  const [adding, setAdding] = useState(null); // meal id
  const [editing, setEditing] = useState(null); // entry id
  const [options, setOptions] = useState(null); // entry id held: what can be done with it
  const lastHeld = useRef(null), heldRow = useRef(null); // the held entry (kept while its menu closes) and its row
  const days = useMemo(() => byDate(food.entries), [food.entries]);
  const dayEntries = days[date] || [];
  const sum = totals(dayEntries);
  const week = useMemo(() => weekSummary(food.entries, date), [food.entries, date]);
  const isToday = date === today();
  const yesterday = days[addDays(date, -1)] || [];

  if (!t) {
    return (
      <main className="screen has-tabs">
        <NavBar title="Nutrition" />
        <LargeTitle inline>Nutrition</LargeTitle>
        <div className="body">
          <EmptyState coach={head} title="Set your targets first" action={`Set up with ${COACHES[head].name}`} href={href("nutrition", "setup")}>
            {COACHES[head].name} works out your daily calories and protein, carbs and fat from your body, training and goal. About a minute.
          </EmptyState>
        </div>
      </main>
    );
  }

  // A scorecard tile, drilled into: its own screen, back to the scorecard.
  if (trends && TREND_DETAILS[detail]) {
    return (
      <main className="screen has-tabs nut-screen">
        <NavBar title={TREND_DETAILS[detail]}
          lead={<button className="icon-btn boxed" onClick={() => back(href("nutrition", "trends"))} aria-label="Back to trends"><ChevronLeft size={20} /></button>}
          trail={<InfoButton screen="nutritionTrends" />} />
        <div className="body">
          <TrendsDetail which={detail} food={food} prefs={prefs} sessions={sessions} weighins={weighins} well={well} />
        </div>
      </main>
    );
  }

  const copyMeal = (meal) => {
    const src = yesterday.filter((e) => e.meal === meal);
    const ids = src.map(({ id, created_at, updated_at, ...rest }) => food.addEntry({ ...rest, date })); // eslint-disable-line no-unused-vars
    notify(`Copied ${plural(src.length, "food")} from yesterday`, () => ids.forEach((id) => food.removeEntry(id)));
  };
  const remove = (e) => {
    food.removeEntry(e.id);
    setEditing(null);
    const { id, created_at, updated_at, ...rest } = e; // eslint-disable-line no-unused-vars
    notify(`${e.name} removed`, () => food.addEntry({ ...rest, id }));
  };
  // The same food again today, at the same meal and amount (from a past day: copied to today).
  const duplicate = (e) => {
    const { id, created_at, updated_at, ...rest } = e; // eslint-disable-line no-unused-vars
    const nid = food.addEntry({ ...rest, date: today() });
    const meal = MEALS.find((m) => m.id === e.meal)?.label.toLowerCase();
    notify(isToday ? `${e.name} duplicated` : `${e.name} added to today's ${meal}`, () => food.removeEntry(nid));
  };
  const move = (e, meal) => {
    food.updateEntry(e.id, { meal });
    notify(`${e.name} moved to ${MEALS.find((m) => m.id === meal)?.label}`, () => food.updateEntry(e.id, { meal: e.meal }));
  };
  const duplicateLabel = isToday ? "Duplicate" : "Copy to today";
  const entry = editing && food.entries.find((e) => e.id === editing);
  // The held food, kept through the menu's close so it doesn't empty as it shrinks away.
  const heldNow = options && food.entries.find((e) => e.id === options);
  if (heldNow) lastHeld.current = heldNow;
  const held = heldNow || lastHeld.current;
  const act = (fn) => () => { setOptions(null); fn(held); };
  const duplicateBtn = entry && (
    <button type="button" className="btn-quiet food-again" onClick={() => { duplicate(entry); setEditing(null); }}>
      <CopyPlus size={16} aria-hidden="true" style={{ verticalAlign: -3 }} /> {duplicateLabel}
    </button>
  );

  return (
    <main className="screen has-tabs nut-screen">
      <NavBar title="Nutrition" trail={<InfoButton screen={trends ? "nutritionTrends" : "nutrition"} />} />
      <div className="large-title inline" data-large-title>
        <TitleSwitch title="Nutrition" label="Nutrition view" value={trends ? "trends" : "day"} onPick={show}
          options={[{ key: "day", text: "Day" }, { key: "trends", text: "Trends" }]} />
      </div>
      <div className="body">
        {trends ? <NutritionTrends food={food} prefs={prefs} sessions={sessions} weighins={weighins} well={well} /> : <>
        <div className="day-switch" data-help="day">
          <button className="icon-btn" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day"><ChevronLeft size={20} /></button>
          <b>{isToday ? "Today" : date === addDays(today(), -1) ? "Yesterday" : longDate(date)}</b>
          <button className="icon-btn" onClick={() => setDate(addDays(date, 1))} disabled={isToday} aria-label="Next day"><ChevronRight size={20} /></button>
        </div>

        <Summary sum={sum} t={t} alcohol={well ? well.days[date] : null} />

        {/* The head coach answers food questions here, in the same conversation as the Coaches screen. */}
        <div className="ex-coach nut-ask" style={{ "--c": COACHES[head].color }} data-help="ask">
          <Coach id={head} size={48} mood="idle" />
          <button type="button" className="coach-bubble bubble-btn" onClick={() => setAsking(true)}>
            {isToday && sum.kcal < t.kcal && t.protein - sum.protein > 20
              ? `${Math.round(t.protein - sum.protein)} g protein to go today. Ask me what to eat.`
              : "Questions about food? Ask me."}
          </button>
          <button className="ask-btn compact" onClick={() => setAsking(true)} aria-label={`Ask ${COACHES[head].name}, your head coach`}><MessageCircle size={18} strokeWidth={2.6} aria-hidden="true" /><span>Ask</span></button>
        </div>

        {MEALS.map((m) => {
          const list = dayEntries.filter((e) => e.meal === m.id).sort((a, b) => (a.created_at || "").localeCompare(b.created_at || ""));
          const kcal = totals(list).kcal;
          const canCopy = !list.length && yesterday.some((e) => e.meal === m.id);
          return (
            <section key={m.id} className="section meal" data-help={m.id === "breakfast" ? "meal" : undefined}>
              <div className="section-head">
                <h2 className="lbl">{m.label}{list.length > 0 && <span className="meal-kcal"> · {fmt(kcal)} kcal</span>}</h2>
                <button type="button" className="chip meal-add" onClick={() => setAdding(m.id)} aria-label={`Add food to ${m.label}`}><Plus size={15} strokeWidth={2.8} aria-hidden="true" /> Add</button>
              </div>
              {list.length > 0 && (
                <div className="list">
                  {list.map((e) => (
                    <FoodRow key={e.id} onOpen={() => setEditing(e.id)} onHold={(row) => { heldRow.current = row; setOptions(e.id); }}>
                      <span className="name">{well && alcoholOf(e) > 0 && <Wine size={14} strokeWidth={2.6} className="food-drink" role="img" aria-label="Has alcohol" />}{e.name}<span className="sub detail">{[e.brand, e.source === "quick" ? null : amountLabel(e), `P ${Math.round(e.protein)} · C ${Math.round(e.carbs)} · F ${Math.round(e.fat)}`].filter(Boolean).join(" · ")}</span></span>
                      <span className="food-kcal">{fmt(e.kcal)}</span>
                    </FoodRow>
                  ))}
                </div>
              )}
              {canCopy && <button type="button" className="btn-quiet meal-copy" onClick={() => copyMeal(m.id)}><Copy size={15} aria-hidden="true" /> Copy yesterday's {m.label.toLowerCase()}</button>}
            </section>
          );
        })}

        <Week week={week} t={t} />
        <p className="small muted detail">Targets: {fmt(t.kcal)} kcal · {t.protein} g protein · {t.carbs} g carbs · {t.fat} g fat. <a href={href("nutrition", "setup")}>Change</a></p>
        </>}
      </div>

      {asking && (
        <CoachChat coach={head} head={head} name={name} topic="nutrition" day={date} {...coachChat} sessions={sessions} program={program} weighins={weighins} profile={prefs.profile} phase={prefs.phase}
          nutrition={nutrition} onProgramChange={onProgramChange} onClose={() => setAsking(false)} />
      )}
      {adding && <AddFood food={food} head={head} meal={adding} date={date} targets={t} notify={notify} onClose={() => setAdding(null)} />}
      {entry && (
        <Sheet title={entry.source === "quick" ? "Edit calories" : "Edit food"} onClose={() => setEditing(null)} labelledBy="edit-food-title" focusField={false}>
          {entry.basis
            ? <Portion item={entry} editName amount={entry.amount} unit={entry.unit} meal={entry.meal} onMeal={(meal) => food.updateEntry(entry.id, { meal })} action="Save"
                onSave={({ amount, unit, n: x, name }) => {
                  food.updateEntry(entry.id, { name, amount, unit, grams: x.grams, kcal: x.kcal, protein: x.protein, carbs: x.carbs, fat: x.fat });
                  // Logged from a saved food (e.g. one Tank made): keep the saved one's name in step.
                  const saved = savedFoodFor(food.foods, entry);
                  if (saved && name !== entry.name) food.updateFood(saved.id, { name });
                  setEditing(null);
                }}
                extra={duplicateBtn} onDelete={() => remove(entry)} />
            : <QuickAdd entry={entry} meal={entry.meal} onMeal={(meal) => food.updateEntry(entry.id, { meal })} action="Save"
                onSave={(row) => { food.updateEntry(entry.id, row); setEditing(null); }} extra={duplicateBtn} onDelete={() => remove(entry)} />}
        </Sheet>
      )}
      {/* Held: what can be done with it, without opening it, in a menu beside the row (iOS's context menu). */}
      <PopMenu open={!!heldNow} anchor={heldRow} beside onClose={() => setOptions(null)} label={held?.name}
        caption={held && [held.source === "quick" ? null : amountLabel(held), `${fmt(held.kcal)} kcal`].filter(Boolean).join(" · ")}>
        {held && <>
          <button type="button" role="menuitem" className="menu-item" onClick={act((h) => setEditing(h.id))}>
            <Pencil size={18} aria-hidden="true" /><span className="name">Edit</span></button>
          <button type="button" role="menuitem" className="menu-item" onClick={act(duplicate)}>
            <CopyPlus size={18} aria-hidden="true" /><span className="name">{duplicateLabel}</span></button>
          <div className="menu-sec" role="group" aria-labelledby="food-move-lbl">
            <span className="menu-sec-lbl" id="food-move-lbl">Move to</span>
            <div className="menu-chips">
              {MEALS.filter((m) => m.id !== held.meal).map((m) => (
                <button key={m.id} type="button" role="menuitem" className="menu-chip" onClick={act((h) => move(h, m.id))}>{m.label}</button>
              ))}
            </div>
          </div>
          <button type="button" role="menuitem" className="menu-item danger" onClick={act(remove)}>
            <Trash2 size={18} aria-hidden="true" /><span className="name">Remove</span></button>
        </>}
      </PopMenu>
    </main>
  );
}

/* A logged food: a tap opens it, a hold shows what can be done with it (onHold). The row presses in for the whole hold,
   like a finished set in a workout; moving off it (a scroll) cancels. */
const HOLD_MS = 450;
function FoodRow({ onOpen, onHold, children }) {
  const [holding, setHolding] = useState(false);
  const g = useRef(null), row = useRef(null);
  useEffect(() => () => clearTimeout(g.current?.timer), []);
  const stop = () => { clearTimeout(g.current?.timer); setHolding(false); };
  const down = (e) => {
    if (e.button) return;
    const t = { x: e.clientX, y: e.clientY, held: false };
    t.timer = setTimeout(() => { t.held = true; setHolding(false); vibrate(15); onHold(row.current); }, HOLD_MS);
    g.current = t;
    setHolding(true);
  };
  const move = (e) => { const t = g.current; if (t && !t.held && Math.hypot(e.clientX - t.x, e.clientY - t.y) > 8) { stop(); g.current = null; } };
  const click = () => { const t = g.current; g.current = null; if (!t?.held) onOpen(); };
  return (
    <button ref={row} type="button" className={"list-row food-row" + (holding ? " holding" : "")} onClick={click} onContextMenu={(e) => e.preventDefault()}
      onPointerDown={down} onPointerMove={move} onPointerUp={stop} onPointerCancel={() => { stop(); g.current = null; }}>
      {children}
    </button>
  );
}

/** Calories left (or over) inside a ring, and beside it a bar per macro against its target. */
function Summary({ sum, t, alcohol = null }) {
  const left = t.kcal - sum.kcal;
  const pct = Math.min(1, sum.kcal / t.kcal);
  const R = 42, C = 2 * Math.PI * R;
  const macro = (key, label) => {
    const v = sum[key], target = t[key];
    return (
      <div className="macro" data-macro={key}>
        <div className="macro-top"><span>{label}</span><b><Roll value={Math.round(v)} /><small> / {target} g</small></b></div>
        <div className="macro-bar" role="progressbar" aria-label={`${label}: ${Math.round(v)} of ${target} grams`} aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.round(v)}>
          <i style={{ width: `${Math.min(100, (v / target) * 100)}%` }} />
        </div>
      </div>
    );
  };
  return (
    <section className="nut-card" data-help="summary" aria-label={`${fmt(sum.kcal)} of ${fmt(t.kcal)} calories eaten`}>
      <div className="nut-top">
        <svg viewBox="0 0 100 100" className="nut-ring" aria-hidden="true">
          <circle cx="50" cy="50" r={R} className="ring-bg" />
          <circle cx="50" cy="50" r={R} className={"ring-fg" + (left < 0 ? " over" : "")} strokeDasharray={`${pct * C} ${C}`} transform="rotate(-90 50 50)" />
        </svg>
        <div className="nut-left">
          <span className="big"><Roll value={fmt(Math.abs(left))} /></span>
          <span className="lbl">{left >= 0 ? "kcal left" : "kcal over"}</span>
        </div>
      </div>
      <div className="macros">
        <span className="nut-eaten">{fmt(sum.kcal)} eaten of {fmt(t.kcal)}</span>
        {/* Wellness on and drinks today: the calories split into food and alcohol. */}
        {alcohol?.alcoholKcal > 0 && <span className="nut-split"><b>{fmt(sum.kcal - alcohol.alcoholKcal)}</b> food · <b className="drinks">{fmt(alcohol.alcoholKcal)}</b> alcohol ({drinksLabel(alcohol.drinks)})</span>}
        {macro("protein", "Protein")}{macro("carbs", "Carbs")}{macro("fat", "Fat")}
      </div>
    </section>
  );
}

/** Sunday to Saturday: a bar per day against the calorie target, and the averages over logged days. */
function Week({ week, t }) {
  const max = Math.max(t.kcal * 1.25, ...week.rows.map((r) => r.kcal));
  return (
    <section className="section" data-help="week">
      <div className="section-head"><h2 className="lbl">This week</h2>
        <span className="lbl">{week.loggedDays ? `avg ${fmt(week.avgKcal)} kcal · ${week.avgProtein} g protein` : "nothing logged yet"}</span></div>
      <div className="card nut-week" role="img" aria-label={week.rows.map((r) => `${new Date(r.date + "T12:00:00").toLocaleDateString(undefined, { weekday: "long" })}: ${r.logged ? `${fmt(r.kcal)} kcal` : "nothing logged"}`).join(". ")}>
        <div className="nut-bars" aria-hidden="true">
          <span className="nut-target" style={{ bottom: `${(t.kcal / max) * 100}%` }} />
          {week.rows.map((r) => (
            <div key={r.date} className="nut-col"><i className={r.kcal > t.kcal * 1.05 ? "over" : ""} style={{ height: `${(r.kcal / max) * 100}%` }} /></div>
          ))}
        </div>
        <div className="nut-days" aria-hidden="true">
          {week.rows.map((r) => <span key={r.date} className={r.date === today() ? "now" : ""}>{new Date(r.date + "T12:00:00").toLocaleDateString(undefined, { weekday: "narrow" })}</span>)}
        </div>
      </div>
      <a className="btn-quiet nut-trends-link" href={href("nutrition", "trends")}><TrendingUp size={15} aria-hidden="true" /> See trends</a>
    </section>
  );
}

