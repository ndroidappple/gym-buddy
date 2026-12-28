/* Checks the coach's reply stream (toReplyStream in api/coach.js) over a real multi-step streamText run
   with a mock model, set up like the head coach: a lookup step lets the SDK run another step, and the
   model may write its whole answer in the lookup step, then write it again in the next one. The lifter
   should see it once, and text a later step really adds (the answer after a lookup) still comes through.
   Run: node scripts/test-reply-stream.mjs   (exits 1 on any failure)
        node scripts/test-reply-stream.mjs --delay   (also prints how much of each later step's text
        was held back before the lifter saw any of it) */
import { streamText, stepCountIs, tool, jsonSchema } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { toReplyStream, eventRow, PROPOSAL_MARK, COACH_TOOLS, FOOD_LOG_TOOLS, MEMORY_TOOL, replyDone, laterSteps, NO_REPEAT, ANSWER_NOW, restates } from "../api/coach.js";

let failed = 0;
const ok = (name, cond, detail = "") => { if (!cond) { failed++; console.error(`✗ ${name}${detail ? `\n    ${String(detail).slice(0, 1500)}` : ""}`); } };
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`);

// The log lines toReplyStream writes, kept for the checks below instead of printed.
const logs = [];
for (const level of ["log", "warn"]) {
  const real = console[level];
  console[level] = (...args) => (typeof args[0] === "string" && args[0].startsWith("coach ") ? logs.push(args) : real(...args));
}

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 10, text: 10, reasoning: 0 } };
let callId = 0;
/** One model step: text (streamed in small pieces, like a real model), then tool calls. */
const step = (text, calls = []) => [
  { type: "stream-start", warnings: [] },
  { type: "response-metadata", id: "r", modelId: "mock-model", timestamp: new Date(0) },
  ...(text ? [{ type: "text-start", id: "t" }, ...(text.match(/.{1,7}/gs) || []).map((delta) => ({ type: "text-delta", id: "t", delta })), { type: "text-end", id: "t" }] : []),
  ...calls.map(([toolName, input]) => ({ type: "tool-call", toolCallId: `c${++callId}`, toolName, input: JSON.stringify(input) })),
  { type: "finish", finishReason: { unified: calls.length ? "tool-calls" : "stop", raw: undefined }, usage },
];
/** A model stream that hands over one part at a time, letting everything downstream catch up in
    between, so the test can see how much a step had written when its text first reached the app. */
const paced = (parts, seen) => new ReadableStream({
  async start(c) {
    for (const p of parts) { await new Promise((r) => setImmediate(r)); seen(p); c.enqueue(p); }
    c.close();
  },
});
const wordCount = (text) => (text.match(/[A-Za-z0-9]+(?:'[a-z]+)?/g) || []).length;

/** Runs the head coach's tools and step rules over the given steps; returns what the app gets. */
async function run(steps, { prepareStep, keep } = {}) {
  let n = 0;
  const lookups = [];
  // Per model step: characters of text written so far, and whether its text is done.
  const wrote = [];
  const ended = [];
  const model = new MockLanguageModelV4({
    doStream: async () => {
      const k = n++;
      wrote[k] = 0;
      return { stream: paced(steps[Math.min(k, steps.length - 1)], (p) => { if (p.type === "text-delta") wrote[k] += p.delta.length; if (p.type === "text-end") ended[k] = true; }) };
    },
  });
  // The real lookups go to USDA and the web; these answer at once, like a found label.
  const stub = (name) => tool({ description: name, inputSchema: jsonSchema({ type: "object", properties: { query: { type: "string" } } }), execute: async ({ query }) => { lookups.push(query); return { found: true, name: query, kcal: 150, protein: 15 }; } });
  const result = streamText({
    model,
    messages: [{ role: "user", content: "Can you list my workouts?" }],
    tools: { ...COACH_TOOLS, ...FOOD_LOG_TOOLS, ...MEMORY_TOOL, look_up_food: stub("look_up_food"), search_web: stub("search_web") },
    stopWhen: [stepCountIs(5), replyDone],
    ...(prepareStep ? { instructions: "BASE", prepareStep } : {}),
  });
  logs.length = 0;
  const reader = toReplyStream(result, "mock-model", keep).getReader();
  const dec = new TextDecoder();
  let raw = "";
  // For each step, how much of its text had been written when the first of it reached the app.
  const firstOut = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = dec.decode(value, { stream: true });
    const k = n - 1;
    if (!raw.includes(PROPOSAL_MARK) && chunk.split(PROPOSAL_MARK)[0].trim() && wrote[k] > 0 && firstOut[k] === undefined) firstOut[k] = ended[k] ? "end" : wrote[k];
    raw += chunk;
  }
  const [text, ...rest] = raw.split(PROPOSAL_MARK);
  const records = rest.map((l) => JSON.parse(l));
  // What the app shows once the reply is in (askCoach): a rewrite, else the streamed text.
  const shown = records.filter((r) => typeof r.rewrite === "string").map((r) => r.rewrite).pop() ?? text;
  // What each model call was told: its instructions (the system message).
  const told = model.doStreamCalls.map((c) => c.prompt.filter((m) => m.role === "system").map((m) => m.content).join("\n"));
  // Each later step that wrote: how much of it was held back before any of it showed.
  const held = steps.slice(1, n).map((parts, i) => {
    const k = i + 1;
    const all = parts.filter((p) => p.type === "text-delta").map((p) => p.delta).join("");
    if (!all.trim()) return null;
    const at = firstOut[k] === undefined ? null : firstOut[k] === "end" ? all.length : firstOut[k];
    return { step: k, chars: at, words: at === null ? null : wordCount(all.slice(0, at)), total: all.length, totalWords: wordCount(all), whole: firstOut[k] === "end" };
  }).filter(Boolean);
  // The tools each model call could use.
  const could = model.doStreamCalls.map((c) => (c.tools || []).map((t) => t.name));
  return { text, shown, records, modelCalls: n, lookups, told, could, held, logs: logs.slice() };
}

const ANSWER = "You've got two workouts in your program: Workout A (push) and Workout B (pull).";
const REPLIES = ["offer_replies", { replies: ["Swap a lift", "Add a leg day"] }];

// The bug: the answer, a lookup in the same step, then the same answer again after it.
{
  const r = await run([step(ANSWER, [["look_up_food", { query: "workouts" }]]), step(ANSWER, [REPLIES])]);
  eq("repeat after a lookup: two model steps ran", r.modelCalls, 2);
  eq("repeat after a lookup: the answer shows once", r.text, ANSWER);
  ok("repeat after a lookup: the reply chips still arrive", r.records.some((x) => x.replies?.length === 2), JSON.stringify(r.records));
  ok("repeat after a lookup: not flagged empty", !r.records.some((x) => x.status), JSON.stringify(r.records));
}

// Why the repeat came with no chips the first time: a step that also calls a tool with no execute
// (remember, a proposal), or that offers buttons with its answer, ends the reply, so only a lookup-only step gets a second step.
{
  const r = await run([step(ANSWER, [["look_up_food", { query: "workouts" }], REPLIES]), step(ANSWER, [REPLIES])]);
  eq("lookup plus chips in one step: no second step", r.modelCalls, 1);
  eq("lookup plus chips in one step: the answer once", r.text, ANSWER);
}

// Buttons and no answer (GPT-5.2, Dec 28 2026: "Lost my train of thought", every time it was asked): it goes on to answer.
{
  const all = Object.keys({ ...COACH_TOOLS, ...FOOD_LOG_TOOLS, ...MEMORY_TOOL, look_up_food: 1, search_web: 1 });
  const r = await run([step("", [REPLIES]), step(ANSWER)], { prepareStep: laterSteps("BASE", ["offer_replies"], all) });
  eq("buttons only: a second step runs", r.modelCalls, 2);
  eq("buttons only: the answer comes through", r.text, ANSWER);
  ok("buttons only: the buttons still arrive, once", r.records.filter((x) => x.replies).length === 1, JSON.stringify(r.records));
  ok("buttons only: not flagged empty", !r.records.some((x) => x.status), JSON.stringify(r.records));
  eq("buttons only: the second step is told to answer", r.told[1], `BASE\n\n${ANSWER_NOW}`);
  eq("buttons only: with every tool but the buttons", r.could[1].slice().sort(), all.filter((n) => n !== "offer_replies").sort());

  const p = await run([step("", [REPLIES]), step("Swapped.", [["propose_program_change", { changes: [{ action: "remove", day: "push", lift: "x" }] }]])], { prepareStep: laterSteps("BASE", ["offer_replies"], all) });
  ok("buttons only: the second step can still propose a change", p.text === "Swapped." && p.records.some((x) => x.changes?.length === 1), JSON.stringify(p.records));

  const e = await run([step("", [REPLIES]), step("")], { prepareStep: laterSteps("BASE", ["offer_replies"], all) });
  ok("buttons, then still nothing: stops, and says it's empty", e.modelCalls === 2 && e.records.some((x) => x.status === "empty"), JSON.stringify([e.modelCalls, e.records]));

  const f = await run([step(ANSWER, [REPLIES]), step(ANSWER)]);
  eq("an answer with its buttons: one step, as before", f.modelCalls, 1);
}

// A lookup and the buttons in one step, with no answer yet: it goes on to answer from the lookup.
{
  const r = await run([step("", [["look_up_food", { query: "x" }], REPLIES]), step(ANSWER)]);
  ok("lookup plus buttons, no answer: a second step answers", r.modelCalls === 2 && r.text === ANSWER, JSON.stringify([r.modelCalls, r.text]));
}

// The same repeat with different spacing (a line break where there was a space) still counts.
{
  const r = await run([step(ANSWER, [["search_web", { query: "x" }]]), step(`\n${ANSWER.replace(": ", ":\n\n")}`, [REPLIES])]);
  eq("repeat with other whitespace: shows once", r.text, ANSWER);
}

// The legit case: look a product up first, then answer and propose the edit.
{
  const fix = "Ratio ProFiber is 150 kcal and 15 g protein a cup, so I swapped it in.";
  const edits = [{ action: "update", entry: 2, items: [{ name: "Ratio ProFiber Yogurt", kcal: 150, protein: 15, carbs: 12, fat: 3 }] }];
  const r = await run([step("", [["look_up_food", { query: "Ratio ProFiber yogurt" }]]), step(fix, [["edit_food_log", { edits }], REPLIES])]);
  eq("lookup then answer: the lookup ran", r.lookups, ["Ratio ProFiber yogurt"]);
  eq("lookup then answer: the answer comes through", r.text, fix);
  ok("lookup then answer: the food edit arrives", r.records.some((x) => x.foodEdits?.length === 1), JSON.stringify(r.records));
}

// A sentence before the lookup, then the answer: both, a space apart.
{
  const r = await run([step("Let me check that label.", [["look_up_food", { query: "Fairlife Core Power" }]]), step("Core Power is 170 kcal and 26 g protein a bottle.", [REPLIES])]);
  eq("note then answer: both, spaced", r.text, "Let me check that label. Core Power is 170 kcal and 26 g protein a bottle.");
}

// The next step repeats the note, then adds the answer: only the new part is added.
{
  const r = await run([step("Let me check that label.", [["look_up_food", { query: "q" }]]), step("Let me check that label. Found it: 170 kcal, 26 g protein.", [REPLIES])]);
  eq("note repeated then answer: the note once", r.text, "Let me check that label. Found it: 170 kcal, 26 g protein.");
}

// A later step that starts like the last one but says something new is kept whole.
{
  const r = await run([step("Checking the label.", [["look_up_food", { query: "q" }]]), step("Checking the web gave 170 kcal a bottle.", [REPLIES])]);
  eq("same opening, new sentence: kept", r.text, "Checking the label. Checking the web gave 170 kcal a bottle.");
}

// Memory and proposals are untouched by any of this, and a one-step answer streams as written.
{
  const r = await run([step(ANSWER, [["remember", { notes: ["Trains at home"] }], REPLIES])]);
  eq("one step: one model call", r.modelCalls, 1);
  eq("one step: the answer", r.text, ANSWER);
  ok("one step: memory record", r.records.some((x) => x.memory?.[0] === "Trains at home"), JSON.stringify(r.records));
}

// Three steps: a note, a second lookup, then the whole reply repeated with the answer on the end.
{
  const r = await run([
    step("Checking USDA.", [["look_up_food", { query: "q" }]]),
    step("Nothing there, trying the web.", [["search_web", { query: "q" }]]),
    step("Checking USDA. Nothing there, trying the web. Found it: 170 kcal.", [REPLIES]),
  ]);
  eq("three steps: each sentence once", r.text, "Checking USDA. Nothing there, trying the web. Found it: 170 kcal.");
}

// The same answer in other words after a lookup: one answer on screen, the later version (it read
// the lookup), and the chips still arrive.
{
  const reworded = "Two workouts in your program right now: Workout A, your push day, and Workout B, your pull day.";
  const r = await run([step(ANSWER, [["look_up_food", { query: "workouts" }]]), step(reworded, [REPLIES])]);
  eq("reworded repeat: nothing more streamed", r.text, ANSWER);
  eq("reworded repeat: the app shows the later version once", r.shown, reworded);
  ok("reworded repeat: the chips still arrive", r.records.some((x) => x.replies?.length === 2), JSON.stringify(r.records));
}

// A guess, then the label: said again with the real numbers. The corrected one stays.
{
  const guess = "Logged the Core Power shake at about 160 kcal and 25 g protein.";
  const fixed = "Core Power is 170 kcal and 26 g protein a bottle, so that's what I logged for the shake.";
  const r = await run([step(guess, [["look_up_food", { query: "Fairlife Core Power" }]]), step(fixed, [REPLIES])]);
  eq("guess then label: the label's numbers stay", r.shown, fixed);
}

// A short note, then a long real answer: new, so it streams (no rewrite), and nothing's lost.
{
  const long = "Found it on the maker's site: 170 kcal, 26 g protein, 8 g carbs and 4.5 g fat a bottle, which puts you at 142 g protein for the day with dinner still to go.";
  const r = await run([step("Let me check that label.", [["look_up_food", { query: "q" }]]), step(long, [REPLIES])]);
  eq("note then long answer: both, streamed", r.text, `Let me check that label. ${long}`);
  ok("note then long answer: no rewrite", !r.records.some((x) => "rewrite" in x), JSON.stringify(r.records));
}

// Records come after all the text, even when a later step's text was held back while its records came in.
{
  const reworded = "Two workouts in your program right now: Workout A, your push day, and Workout B, your pull day.";
  const r = await run([step(ANSWER, [["look_up_food", { query: "q" }]]), step(reworded, [["remember", { notes: ["Trains 2 days"] }], REPLIES])]);
  ok("held text: no text after the first record", !r.records.some((x) => x === null), JSON.stringify(r.records));
  ok("held text: memory record kept", r.records.some((x) => x.memory?.[0] === "Trains 2 days"), JSON.stringify(r.records));
}

// The logs: how many steps, each step's tools and whether it wrote, and repeats and rewrites, so
// Vercel's logs show how often these happen. Never the text itself.
{
  const line = (r, label) => { const l = r.logs.find((x) => x[0] === label); return l ? JSON.parse(l[1]) : null; };
  const dropped = await run([step(ANSWER, [["look_up_food", { query: "workouts" }]]), step(ANSWER, [REPLIES])]);
  const a = line(dropped, "coach answered");
  eq("log: a dropped repeat, the reply's shape", [a?.steps, a?.tools, a?.text, a?.repeats, a?.rewrote], [2, [["look_up_food"], ["offer_replies"]], [true, true], 1, 0]);
  eq("log: a dropped repeat, the warning's shape", line(dropped, "coach repeat dropped"), { asked: "mock-model", repeats: 1, rewrote: 0, steps: 2, tools: [["look_up_food"], ["offer_replies"]], text: [true, true] });
  const reworded = await run([step(ANSWER, [["look_up_food", { query: "q" }]]), step("Two workouts in your program right now: Workout A, your push day, and Workout B, your pull day.", [REPLIES])]);
  eq("log: a rewrite is counted", line(reworded, "coach answered")?.rewrote, 1);
  const one = await run([step(ANSWER, [REPLIES])]);
  const o = line(one, "coach answered");
  eq("log: one step", [o?.steps, o?.tools, o?.text, o?.repeats, o?.rewrote], [1, [["offer_replies"]], [true], 0, 0]);
  ok("log: no message text in any line", ![...dropped.logs, ...reworded.logs, ...one.logs].some((l) => /workout|push|pull/i.test(JSON.stringify(l))), JSON.stringify(dropped.logs));
}

// The same entry, kept in coach_events: handed to keep() once per reply, as a row with no text. A slow or
// failing save never costs the lifter the reply, and holds its end up 1.5 seconds at most.
{
  const kept = [];
  const r = await run([step(ANSWER, [["look_up_food", { query: "workouts" }]]), step(ANSWER, [REPLIES])], { keep: async (e) => { kept.push(e); } });
  eq("keep: called once per reply", kept.length, 1);
  const row = eventRow("head", kept[0]);
  eq("keep: the row", [row.mode, row.asked, row.steps, row.tools, row.text, row.repeats, row.rewrote, row.status], ["head", "mock-model", 2, [["look_up_food"], ["offer_replies"]], [true, true], 1, 0, null]);
  ok("keep: no message text in the row", !/workout|push|pull/i.test(JSON.stringify(row)), JSON.stringify(row));
  eq("keep: no mode reads as crew", eventRow(undefined, {}).mode, "crew");
  eq("keep: an oversized routing note is dropped", eventRow("head", { routing: { x: "y".repeat(4000) } }).routing, null);
  ok("keep: the reply still arrives", r.text.includes("two workouts"), r.text);
  const failing = await run([step(ANSWER, [REPLIES])], { keep: async () => { throw new Error("offline"); } });
  ok("keep: a failed save still ends the reply", failing.text.includes("two workouts") && failing.logs.some((l) => l[0] === "coach event not kept"), JSON.stringify(failing.logs));
  const t0 = Date.now();
  await run([step(ANSWER, [REPLIES])], { keep: () => new Promise(() => {}) });
  const waited = Date.now() - t0;
  ok("keep: a save that never answers holds the end 1.5 s at most", waited < 2500, `${waited} ms`);
}

// Prevention: once the model has written something, the next step is told not to say it again.
{
  const r = await run([step(ANSWER, [["look_up_food", { query: "q" }]]), step("", [REPLIES])], { prepareStep: laterSteps("BASE", ["offer_replies"]) });
  ok("no-repeat note: not on the first step", !r.told[0].includes(NO_REPEAT), r.told[0]);
  ok("no-repeat note: on the step after a reply was written", r.told[1]?.includes("BASE") && r.told[1].includes(NO_REPEAT), r.told[1]);
  const q = await run([step("", [["look_up_food", { query: "q" }]]), step(ANSWER, [REPLIES])], { prepareStep: laterSteps("BASE", ["offer_replies"]) });
  ok("no-repeat note: not after a silent lookup", !q.told[1].includes(NO_REPEAT), q.told[1]);
  eq("no-repeat note: the answer after a silent lookup", q.text, ANSWER);
}

// The restatement test itself: the same point in other words, yes; a follow-up on the same topic, no.
ok("restates: reworded answer", restates("Two workouts in your program right now: Workout A, your push day, and Workout B, your pull day.", ANSWER));
ok("restates: not a follow-up on the same lift", !restates("Core Power protein: 170 kcal and 26 g protein a bottle.", "Let me look up Core Power protein."));
ok("restates: not a different answer", !restates("Add a leg day: squats, leg curls and calf raises on Fridays.", ANSWER));

/* Restatements against real follow-ups. A later step (after a lookup) that says the earlier text again
   should replace it ({rewrite}); one that adds to it should come after it, with nothing lost. When in
   doubt keep both: a repeat on screen is a nuisance, an answer that vanishes is a bug. Each pair:
   [name, earlier step's text, later step's text]. */
const RESTATEMENTS = [
  ["workouts reworded", ANSWER, "Two workouts in your program right now: Workout A, your push day, and Workout B, your pull day."],
  ["guess then the label", "Logged the Core Power shake at about 160 kcal and 25 g protein.", "Core Power is 170 kcal and 26 g protein a bottle, so that's what I logged for the shake."],
  ["yogurt, reordered", "Ratio yogurt is 170 kcal and 25 g protein a cup.", "A cup of Ratio yogurt has 25 g protein and 170 kcal."],
  ["shake, from the label", "Fairlife Core Power has 26 g protein and 170 kcal a bottle, a good pick after training.", "Per the label, a bottle of Fairlife Core Power is 170 kcal with 26 g protein, a good pick after training."],
  ["rotation reworded", "Your workouts are Push, Pull and Legs, in that order.", "You've got three workouts in your rotation: Push, then Pull, then Legs."],
  ["milk swap reworded", "Swapped your milk for Fairlife: 2 cups, 160 kcal and 26 g protein.", "Your milk is now 2 cups of Fairlife, which comes to 160 kcal and 26 g protein."],
  ["yogurt swap reworded", "Ratio ProFiber is 150 kcal and 15 g protein a cup, so I swapped it in.", "I swapped in Ratio ProFiber: 150 kcal and 15 g protein per cup."],
  ["4 days, number as a word", "You train 4 days: Upper A, Lower A, Upper B and Lower B.", "Four workouts in your program, so 4 days a week: Upper A, Lower A, Upper B and Lower B."],
  ["two sentences, label found", "Core Power is about 160 kcal and 25 g protein a bottle.", "Found it. Core Power is 170 kcal and 26 g protein a bottle."],
];
const FOLLOW_UPS = [
  ["note then the answer", "Let me check that label.", "Core Power is 170 kcal and 26 g protein a bottle."],
  ["note naming the product, then the answer", "Let me look up Core Power protein.", "Core Power protein: 170 kcal and 26 g protein a bottle."],
  ["longer note, then the answer", "Let me look up Fairlife Core Power for you.", "Fairlife Core Power is 170 kcal and 26 g protein per bottle, a solid pick after training."],
  ["answer then another idea", ANSWER, "Add a leg day: squats, leg curls and calf raises on Fridays."],
  ["guess then a correction", "Core Power is about 160 kcal and 25 g protein.", "Correction from the label: Core Power is 170 kcal and 26 g protein."],
  ["guess then 'actually'", "Core Power is about 160 kcal and 25 g protein a bottle.", "Actually Core Power is 170 kcal and 26 g protein a bottle."],
  ["two products, then a detail", "Core Power has 26 g protein. Ratio yogurt has 25 g protein.", "Ratio yogurt also has less sugar than Core Power."],
  ["a swap, then another option", "Swap the Ratio yogurt for Greek yogurt to save 50 kcal.", "Or keep the Ratio yogurt and skip the granola to save 50 kcal."],
  ["workouts, then what's next", "Your program has Push, Pull and Legs, three workouts in the rotation.", "Legs is next in the rotation, then Push and Pull."],
  ["list my workouts, then the order", ANSWER, "Workout A (push) is next, then Workout B (pull)."],
  ["list my workouts, then a question", ANSWER, "Want a third workout? Workout A (push) and Workout B (pull) leave legs out of your program."],
  ["one product, then a second", "Core Power is 170 kcal and 26 g protein a bottle.", "Core Power Elite is 230 kcal and 42 g protein a bottle."],
  ["answer then extra detail", "Ratio yogurt is 170 kcal and 25 g protein a cup.", "Ratio yogurt has 25 g protein a cup, plus 7 g sugar and 3 g fat."],
  ["answer then what it means today", "Ratio yogurt is 170 kcal and 25 g protein a cup.", "That puts you at 142 g protein today, 18 short of your 160 target."],
  ["answer then a longer plan", "Ratio yogurt is 170 kcal and 25 g protein a cup.", "With dinner still to go you're at 142 g protein, so a 6 oz chicken breast or a second Ratio yogurt tonight clears your 160 g target."],
];
const delays = [];
for (const [name, earlier, later] of RESTATEMENTS) {
  ok(`restates: ${name}`, restates(later, earlier));
  const r = await run([step(earlier, [["look_up_food", { query: "q" }]]), step(later, [REPLIES])]);
  eq(`restatement, ${name}: only the first version streams`, r.text, earlier);
  eq(`restatement, ${name}: the app shows the later version`, r.shown, later);
  delays.push({ name, kind: "restatement", ...r.held[0] });
}
for (const [name, earlier, later] of FOLLOW_UPS) {
  ok(`not a restatement: ${name}`, !restates(later, earlier));
  const r = await run([step(earlier, [["look_up_food", { query: "q" }]]), step(later, [REPLIES])]);
  eq(`follow-up, ${name}: both, in order`, r.text, `${earlier} ${later}`);
  ok(`follow-up, ${name}: no rewrite`, !r.records.some((x) => "rewrite" in x), JSON.stringify(r.records));
  delays.push({ name, kind: "follow-up", ...r.held[0] });
}

/* How long a later step's text waits: the share of it written before the lifter sees any of it.
   A restatement is held to its step's end by design (it may be swapped for the whole reply); a
   follow-up should show as soon as it can't be one. */
const followUps = delays.filter((d) => d.kind === "follow-up");
const heldFor = (name) => delays.find((d) => d.name === name);
// After a one-line note only a word-for-word repeat can apply: the answer shows at once.
ok("delay: after a note, the answer shows within 3 words", heldFor("note then the answer").words <= 3, JSON.stringify(heldFor("note then the answer")));
// A follow-up that leans on the earlier text shows once its first word is in.
for (const name of ["guess then a correction", "guess then 'actually'", "a swap, then another option", "answer then what it means today"]) {
  ok(`delay: ${name}: shows within 4 words`, heldFor(name).words <= 4, JSON.stringify(heldFor(name)));
}
// A new name (another product) shows once the name is in.
ok("delay: a second product shows by its name", heldFor("one product, then a second").words <= 5, JSON.stringify(heldFor("one product, then a second")));
// Clearly new text shows mid-step, well before its end.
for (const name of ["answer then another idea", "longer note, then the answer", "answer then a longer plan"]) {
  const d = heldFor(name);
  ok(`delay: ${name}: shows before the step ends`, !d.whole && d.words <= 12, JSON.stringify(d));
}
if (process.argv.includes("--delay")) {
  console.log("\nHeld before release (later step, after a lookup):");
  for (const d of delays) console.log(`  ${d.kind === "follow-up" ? "follow-up  " : "restatement"}  ${String(d.words ?? "-").padStart(2)} of ${String(d.totalWords).padStart(2)} words, ${String(d.chars ?? "-").padStart(3)} of ${String(d.total).padStart(3)} chars${d.whole ? " (whole step)" : ""}  ${d.name}`);
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  console.log(`  follow-ups: ${sum(followUps.map((d) => d.words))} of ${sum(followUps.map((d) => d.totalWords))} words held in all; ${followUps.filter((d) => d.whole).length} of ${followUps.length} held to the step's end`);
}

if (failed) { console.error(`\n${failed} reply stream check(s) failed`); process.exit(1); }
console.log("reply stream: all checks passed");
