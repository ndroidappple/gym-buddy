/* End-to-end checks: the real app in a phone-sized Chromium, signed in, tapped through like a lifter
   would, against a fake Supabase and /api (scripts/e2e/). Nothing reaches the real account.
   Run: npm run test:e2e   (exits 1 on any failure; a failing test's screenshot goes to e2e-failures/)
   Needs a Chromium; set CHROMIUM_PATH if it isn't at /opt/pw-browsers/chromium. */
import { mkdirSync } from "node:fs";
import { startApp, launch, openApp } from "./e2e/app.mjs";
import { USER, text, streaming } from "./e2e/fake-backend.mjs";
import { account, SEARCH_RESULT, SET_UP, workout, day, entry } from "./e2e/fixtures.mjs";
import { buildWeekFacts, fallbackStory, latestReview, reviewPrefs, reviewKey } from "../src/lib/weekReview.js";
import { normalizeProgram, PROGRAM } from "../src/data/program.js";

const only = process.argv[2]; // a test's name, or part of it, to run just that one
const tests = [];
const test = (name, fn, seed = account()) => tests.push({ name, fn, seed }); // seed: the account it signs in to
const check = (what, ok, detail = "") => { if (!ok) throw new Error(`${what}${detail ? `\n    ${detail}` : ""}`); };

// What the app's /api functions answer in every test.
const apis = (seen) => ({
  "/api/food": (url) => { seen?.push(url.searchParams.get("q")); return { results: /smoothie/i.test(url.searchParams.get("q")) ? [SEARCH_RESULT] : [] }; },
  "/api/review": () => ({}), // no week in review written (the app says to try again later)
  "/api/rest-alert": () => ({ publicKey: null }), // Settings asks for the push key; no lock screen alerts in tests
});

/** Nutrition, then Add on a meal: the add-food sheet, open. */
async function openAddFood(page, meal = "Breakfast") {
  await page.goto(new URL("#/nutrition", page.url()).href);
  await page.getByRole("button", { name: `Add food to ${meal}` }).click();
  await page.getByRole("dialog").getByRole("heading", { name: `Add to ${meal}` }).waitFor();
}

test("add food: Back from 'How much?' keeps the search as it was", async ({ page }, seen) => {
  await openAddFood(page);
  const box = page.getByRole("searchbox", { name: /search foods/i });
  await box.fill("smoothie");
  const dbRow = page.getByRole("button", { name: /Strawberry smoothie/ });
  await dbRow.waitFor();

  await page.getByRole("button", { name: /^Banana Berry Smoothie/ }).click();
  await page.getByRole("heading", { name: "How much?" }).waitFor();
  check("the portion step shows the food", await page.getByText("Banana Berry Smoothie", { exact: true }).filter({ visible: true }).count() === 1);

  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("heading", { name: "Add to Breakfast" }).waitFor();
  check("what was typed is still in the box", (await box.inputValue()) === "smoothie", `got "${await box.inputValue()}"`);
  check("the database results are still there", await dbRow.isVisible());
  check("the search wasn't run again", seen.filter((q) => q === "smoothie").length === 1, `searched ${JSON.stringify(seen)}`);
});

test("add food: a saved food is logged and reaches the account", async ({ page, backend }) => {
  await openAddFood(page, "Lunch");
  await page.getByRole("searchbox", { name: /search foods/i }).fill("banana");
  await page.getByRole("button", { name: /^Banana Berry Smoothie/ }).click();
  await page.getByRole("button", { name: "Add to Lunch" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  check("the meal shows the food", await page.getByText("Banana Berry Smoothie").first().isVisible());
  // The outbox sends it on; give it a moment.
  for (let i = 0; i < 20 && !backend.tables.food_entries.length; i++) await page.waitForTimeout(100);
  const row = backend.tables.food_entries[0];
  check("one entry saved to the account", backend.tables.food_entries.length === 1, JSON.stringify(backend.tables.food_entries));
  check("saved to lunch with the food's numbers", row.meal === "lunch" && row.name === "Banana Berry Smoothie" && Math.round(row.kcal) === 421, JSON.stringify(row));
});

// Meal prep: last night's dinner, ready to log again at lunch.
test("add food: last night's dinner is one tap at lunch", async ({ page, backend }) => {
  await openAddFood(page, "Lunch");
  const repeat = page.getByRole("button", { name: /Yesterday's dinner/ });
  check("leftovers row first, above yesterday's lunch", (await page.locator(".food-repeat .name").allTextContents()).join(" | ") === "Yesterday's dinnerSteak Pico Rice Bowl | Yesterday's lunchBlackened Chicken",
    (await page.locator(".food-repeat .name").allTextContents()).join(" | "));
  check("the bowl leads your foods", (await page.getByRole("dialog").locator(".food-row .name").first().textContent()).startsWith("Steak Pico Rice Bowl"));
  await repeat.click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  for (let i = 0; i < 20 && !backend.tables.food_entries.some((e) => e.date === day(0) && e.meal === "lunch"); i++) await page.waitForTimeout(100);
  const logged = backend.tables.food_entries.filter((e) => e.date === day(0) && e.meal === "lunch");
  check("logged once, at lunch today", logged.length === 1 && logged[0].meal === "lunch" && logged[0].name === "Steak Pico Rice Bowl", JSON.stringify(logged));
}, account({ entries: [
  ...[0, 1, 2, 3].map((d) => entry("Protein Latte", "breakfast", -d, { kcal: 130 })),
  entry("Blackened Chicken", "lunch", -1, { created_at: `${day(-1)}T17:00:00Z` }),
  entry("Steak Pico Rice Bowl", "dinner", -1, { created_at: `${day(-1)}T23:30:00Z` }),
] }));

test("add food: + logs at once, and the sheet stays open for more", async ({ page, backend }) => {
  await openAddFood(page, "Lunch");
  const dialog = page.getByRole("dialog");
  const order = async () => (await dialog.locator(".food-row .name").allTextContents()).join(" | ");
  const before = await order();
  await dialog.getByRole("button", { name: "Add Banana Berry Smoothie" }).click();
  const tray = dialog.locator(".food-tray");
  await tray.getByText("1 added · 421 kcal").waitFor();
  check("the list stays put under the next tap", (await order()) === before, `${before}\n    now ${await order()}`);
  await dialog.getByRole("button", { name: "Add Oatmeal with chia" }).click();
  await tray.getByText("2 added · 943 kcal").waitFor();
  await tray.getByRole("button", { name: "Undo" }).click();
  await tray.getByText("1 added · 421 kcal").waitFor();
  await tray.getByRole("button", { name: "Done" }).click();
  await dialog.waitFor({ state: "detached" });
  await page.locator(".toast", { hasText: "Banana Berry Smoothie added to Lunch" }).waitFor();
  for (let i = 0; i < 20 && backend.tables.food_entries.length !== 1; i++) await page.waitForTimeout(100);
  check("only the one left in the tray reaches the account", backend.tables.food_entries.length === 1 && backend.tables.food_entries[0].name === "Banana Berry Smoothie"
    && backend.tables.food_entries[0].meal === "lunch", JSON.stringify(backend.tables.food_entries.map((e) => [e.name, e.meal])));
});

test("nutrition: hold a food for its options", async ({ page, backend }) => {
  await page.goto(new URL("#/nutrition", page.url()).href);
  const row = page.getByRole("button", { name: /^Protein Latte/ });
  const lattes = (meal = "breakfast") => backend.tables.food_entries.filter((e) => e.name === "Protein Latte" && e.date === day(0) && e.meal === meal).length;
  const hold = async () => {
    const box = await row.first().boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
    return page.getByRole("menu", { name: "Protein Latte" });
  };
  let options = await hold();
  await options.waitFor();
  const lit = await row.first().getAttribute("data-menu-open");
  const [r, m] = [await row.first().boundingBox(), await page.locator(".pop-menu").boundingBox()];
  check("the menu opens beside the row (above it, this low), which stays in view and lit", lit !== null && (m.y >= r.y + r.height || m.y + m.height <= r.y), `row ${JSON.stringify(r)} menu ${JSON.stringify(m)}`);
  check("a hold doesn't log anything", backend.tables.food_entries.length === 1, String(backend.tables.food_entries.length));
  check("no edit form behind it", !(await page.getByRole("dialog", { name: "Edit food" }).count()));
  await options.getByRole("menuitem", { name: "Duplicate" }).click();
  await page.locator(".toast", { hasText: "Protein Latte duplicated" }).waitFor();
  for (let i = 0; i < 20 && lattes() < 2; i++) await page.waitForTimeout(100);
  check("two lattes at breakfast", lattes() === 2, String(lattes()));
  // Move one to snacks.
  options = await hold();
  await options.getByRole("menuitem", { name: "Snacks" }).click();
  await page.locator(".toast", { hasText: "Protein Latte moved to Snacks" }).waitFor();
  for (let i = 0; i < 20 && lattes("snacks") < 1; i++) await page.waitForTimeout(100);
  check("one at breakfast, one at snacks", lattes() === 1 && lattes("snacks") === 1, `${lattes()} / ${lattes("snacks")}`);
  // Edit from the options opens the edit sheet.
  options = await hold();
  await options.getByRole("menuitem", { name: "Edit" }).click();
  await page.getByRole("dialog", { name: "Edit food" }).waitFor();
  check("the row isn't left lit", (await row.first().getAttribute("data-menu-open")) === null);
}, account({ entries: [entry("Protein Latte", "breakfast", 0, { kcal: 130 })] }));

/** Logs a saved food to a meal, through the add-food sheet. */
async function logFood(page, meal, food) {
  await openAddFood(page, meal);
  await page.getByRole("searchbox", { name: /search foods/i }).fill(food.split(" ")[0]);
  await page.getByRole("button", { name: new RegExp(`^${food}`) }).click();
  await page.getByRole("button", { name: `Add to ${meal}` }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
}

/** Two foods logged, then the first removed from its edit sheet: its Undo toast, showing. */
async function removeWithUndo(page) {
  await logFood(page, "Breakfast", "Banana Berry Smoothie");
  await logFood(page, "Lunch", "Oatmeal with chia");
  await page.getByRole("button", { name: /^Banana Berry Smoothie/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  const toast = page.locator(".toast", { hasText: "Banana Berry Smoothie removed" });
  await toast.waitFor();
  await page.waitForTimeout(800); // past the grace a toast gets for the move that raised it
  check("the toast stays while nothing else happens", await toast.isVisible());
  return toast;
}

test("toast: opening another food puts the Undo away", async ({ page }) => {
  const toast = await removeWithUndo(page);
  await page.getByRole("button", { name: /^Oatmeal with chia/ }).click();
  await page.getByRole("dialog").getByRole("heading", { name: "Edit food" }).waitFor();
  await toast.waitFor({ state: "detached", timeout: 1000 }); // well before its own 5 s
});

test("toast: switching tabs puts the Undo away", async ({ page }) => {
  const toast = await removeWithUndo(page);
  await page.getByRole("button", { name: "Today" }).click();
  await toast.waitFor({ state: "detached", timeout: 1000 }); // well before its own 5 s
});

// Push last week, Pull since, Push again today: today's incline press beats last week's (one PR).
const trainedToday = account({ sessions: [
  workout("w1", "push", day(-7), { "Incline Barbell / Smith Press": [[135, 8]], "Flat DB Press": [[60, 10]] }),
  workout("w2", "pull", day(-3), { "Lat Pulldown (Wide Grip)": [[140, 10]] }),
  workout("w3", "push", day(0), { "Incline Barbell / Smith Press": [[145, 8], [145, 7]], "Flat DB Press": [[60, 9]] }),
] });

test("add food: an amount your saved meal can't take puts Ask Tank first", async ({ page }) => {
  await openAddFood(page);
  await page.getByRole("searchbox", { name: /search foods/i }).fill("3 cups of banana berry smoothie");
  const ask = page.getByRole("button", { name: /^Ask Tank about/ });
  await ask.waitFor();
  const mine = page.getByRole("button", { name: /^Banana Berry Smoothie/ });
  check("Ask Tank leads, above your foods", (await ask.boundingBox()).y < (await mine.boundingBox()).y);
  check("your food says it logs the usual, not what was typed", await mine.getByText(/^Your usual 1 \w+, not 3 cups$/).count() === 1);
});

test("add food: an amount your food can take keeps it first", async ({ page }) => {
  await openAddFood(page);
  // Their saved foods load after the sheet opens; until then no food of theirs can take "2", so the
  // coach leads for a moment. Judge the order once what they have is in.
  await page.waitForLoadState("networkidle");
  await page.getByRole("searchbox", { name: /search foods/i }).fill("2 banana berry smoothie");
  const mine = page.getByRole("button", { name: /^Banana Berry Smoothie/ });
  await mine.waitFor();
  const ask = page.getByRole("button", { name: /^Ask Tank about/ });
  check("your food leads, Ask Tank below it", (await mine.boundingBox()).y < (await ask.boundingBox()).y);
});

// Google Health connected (workouts only, so no heart rate or sleep calls), with a 21-minute video
// workout from two hours ago recorded on the watch and not logged in GymBuddy. Pull and Push are done,
// so Legs is up next.
const yt = { id: "yt-1", start: Date.now() - 2 * 3600_000, end: Date.now() - 2 * 3600_000 + 23 * 60_000, date: day(0), type: "STRENGTH_TRAINING", name: "Strength training", mins: 21, kcal: 180, hrAvg: 142 };
const watchWorkout = {
  ...account({
    sessions: [workout("w1", "push", day(-3), { "Flat DB Press": [[60, 10]] }), workout("w2", "pull", day(-2), { "Lat Pulldown (Wide Grip)": [[140, 10]] })],
    prefs: { googleHealth: { on: true, since: day(-30), heart: false, sleep: false, recovery: false } },
  }),
  api: { "/api/google-health": (url, body) => (body?.action === "workouts" ? { connected: true, allowed: true, workouts: [yt] } : { connected: true, sent: 0, removed: 0 }) },
};
const savedSessions = async (backend) => JSON.parse(backend.tables.storage_kv[0].value).sessions;
const until = async (fn, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };

test("today: a workout from the watch counts as the day up next in one tap", async ({ page, backend }) => {
  const card = page.getByRole("region", { name: "Strength training from Google Health" });
  await card.waitFor();
  check("it says what the watch recorded", await card.getByText("21 min · 180 kcal · avg 142 bpm").isVisible());
  check("it guesses the day up next", await card.getByText("Count it as your Legs day?", { exact: false }).isVisible());
  await card.getByRole("button", { name: "Count as Legs" }).click();
  await page.getByRole("region", { name: "Legs done today" }).waitFor();
  const headline = await page.getByRole("heading", { level: 1 }).innerText();
  check("Today recaps it: the week, and rest", /(this week|Week goal hit).*Rest up\.$/.test(headline), `got "${headline}"`);
  check("the rotation moved on", !(await page.getByText("Up next: Legs").count()) && await page.getByText(/^Up next: /).isVisible());
  check("the card is gone", !(await card.count()));
  const slider = page.getByRole("slider", { name: "How hard was it, 1 to 10" });
  check("how hard is asked, not assumed", await page.getByText("How hard was it?").isVisible());
  await slider.focus();
  for (let i = 0; i < 4; i++) await slider.press("ArrowRight");
  check("the rating reads back", await page.getByText("Very hard").isVisible());
  check("saved to the account as Legs, with what Google recorded and the rating",
    await until(async () => (await savedSessions(backend)).some((s) => s.day === "legs" && s.ext?.gid === "yt-1" && s.ext.mins === 21 && s.effort === 9 && !Object.keys(s.sets).length)));
}, watchWorkout);

test("today: a watch workout counts as a different day from a menu on the card", async ({ page, backend }) => {
  const card = page.getByRole("region", { name: "Strength training from Google Health" });
  await card.waitFor();
  await card.getByRole("button", { name: "Different day" }).click();
  const menu = page.getByRole("menu", { name: "Count Strength training as" });
  await menu.waitFor();
  check("Legs is marked up next", await menu.getByRole("menuitem", { name: /^Legs · up next/ }).isVisible());
  await menu.getByRole("menuitem", { name: /^Push/ }).click();
  check("saved as Push", await until(async () => (await savedSessions(backend)).some((s) => s.day === "push" && s.ext?.gid === "yt-1")));
  check("the card is gone", await until(async () => !(await card.count())));
}, watchWorkout);

test("today: skipping a watch workout leaves the rotation alone", async ({ page, backend }) => {
  const card = page.getByRole("region", { name: "Strength training from Google Health" });
  await card.waitFor();
  await card.getByRole("button", { name: "Skip" }).click();
  await until(async () => !(await card.count()));
  check("the card is gone", !(await card.count()));
  check("Legs is still up next", await page.getByRole("region", { name: "Up next: Legs" }).isVisible());
  check("remembered on the account, so other phones don't ask", await until(async () => (JSON.parse(backend.tables.storage_kv[0].value).prefs.outside?.skip || []).includes("yt-1")));
}, watchWorkout);

// Cardio recorded on the watch on its own (5 minutes on the stairs an hour ago): an add-on to the day,
// never offered as the program day (lib/outside.js). Pull and Push are done, so Legs is up next.
const stairs = { id: "st-1", start: Date.now() - 3600_000, end: Date.now() - 3600_000 + 5 * 60_000, date: day(0), type: "STAIR_CLIMBING_MACHINE", name: "Stair climbing machine", mins: 5, kcal: 45, hrAvg: 140 };
const watchCardio = (sessions = [workout("w1", "push", day(-3), { "Flat DB Press": [[60, 10]] }), workout("w2", "pull", day(-2), { "Lat Pulldown (Wide Grip)": [[140, 10]] })]) => ({
  ...account({ sessions, prefs: { googleHealth: { on: true, since: day(-30), heart: false, sleep: false, recovery: false } } }),
  api: { "/api/google-health": (url, body) => (body?.action === "workouts" ? { connected: true, allowed: true, workouts: [stairs] } : { connected: true, sent: 0, removed: 0 }) },
});
const savedCardio = (backend) => JSON.parse(backend.tables.storage_kv[0].value).cardio || [];

test("today: cardio from the watch is added as cardio, not offered as the day", async ({ page, backend }) => {
  const card = page.getByRole("region", { name: "Cardio today" });
  await card.waitFor();
  check("said in a toast", await page.getByText("Added 5 min stair climbing machine as cardio").isVisible());
  check("not asked as a program day", !(await page.getByRole("region", { name: "Stair climbing machine from Google Health" }).count()));
  check("it says what the watch recorded", await card.getByText("5 min · 45 kcal · avg 140 bpm").isVisible());
  check("Legs is still up next", await page.getByRole("region", { name: "Up next: Legs" }).isVisible());
  const headline = await page.getByRole("heading", { level: 1 }).innerText();
  // Only the strength sessions that fall in this (Sunday-first) week, whatever day the test runs.
  const lifted = [day(-3), day(-2)].filter((d) => d >= day(-new Date().getDay())).length;
  check("the week's count leaves it out", lifted ? new RegExp(`^${lifted} of`).test(headline) : !/^1 of/.test(headline), `got "${headline}", want ${lifted}`);
  check("nothing else done today, so the exception is offered quietly", await card.getByRole("button", { name: "Count as Legs" }).isVisible());
  check("saved to the account as cardio", await until(async () => savedCardio(backend).some((c) => c.id === "st-1" && c.mins === 5)));
  check("not saved as a workout", (await savedSessions(backend)).length === 2);
  await card.getByRole("button", { name: "Remove Stair climbing machine" }).click();
  await until(async () => !(await card.count()));
  check("removed, and stays off on the account", await until(async () => !savedCardio(backend).length
    && (JSON.parse(backend.tables.storage_kv[0].value).prefs.outside?.noCardio || []).includes("st-1")));
}, watchCardio());

test("today: cardio that was the day's workout counts as the day up next", async ({ page, backend }) => {
  const card = page.getByRole("region", { name: "Cardio today" });
  await card.waitFor();
  await card.getByRole("button", { name: "Count as Legs" }).click();
  await page.getByRole("region", { name: "Legs done today" }).waitFor();
  check("no longer cardio", !(await card.count()));
  check("saved as Legs, and off the cardio list", await until(async () => (await savedSessions(backend)).some((s) => s.day === "legs" && s.ext?.gid === "st-1") && !savedCardio(backend).length));
}, watchCardio());

test("today: cardio on a lifting day sits beside it, with no offer to count it", async ({ page, backend }) => {
  const card = page.getByRole("region", { name: "Cardio today" });
  await card.waitFor();
  check("the lifting stays the day", await page.getByRole("region", { name: "Push done today" }).isVisible());
  check("no offer to count it as a day", !(await card.getByRole("button", { name: /^Count as/ }).count()));
  await page.goto(new URL("#/progress/workouts", page.url()).href);
  const week = page.getByRole("region", { name: "This week" });
  await week.waitFor();
  check("the list counts it apart", await week.getByText("1 workout · 1 cardio").isVisible());
  check("and shows it", await week.getByText("Stair climbing machine").isVisible());
}, watchCardio([workout("w3", "push", day(0), { "Flat DB Press": [[60, 10]] })]));

test("today: after a workout, Today recaps it instead of the next one", async ({ page }) => {
  await page.getByRole("heading", { level: 1 }).waitFor();
  const headline = await page.getByRole("heading", { level: 1 }).innerText();
  check("the headline says to rest", /Rest up\.$/.test(headline), `got "${headline}"`);
  const card = page.getByRole("region", { name: "Push done today" });
  check("the card is today's workout", await card.isVisible());
  for (const pill of ["2 lifts", "3 sets", "60 min", "1 PR"]) check(`the card shows ${pill}`, await card.getByText(pill, { exact: true }).isVisible());
  check("no Start lifting", !(await page.getByRole("link", { name: "Start lifting" }).count()));
  check("the next workout is a line below", await page.getByText("Up next: Legs").isVisible());
  await card.getByRole("link", { name: "See summary" }).click();
  await page.waitForURL(/#\/summary\/w3/);
}, trainedToday);

test("summary: once the review's been opened, it stays opened after leaving and coming back", async ({ page, backend }) => {
  await page.goto(new URL("#/summary/w3", page.url()).href);
  await page.getByRole("button", { name: /Review this session/ }).click();
  await page.getByRole("button", { name: "Close the review" }).click(); // before it's even written
  check("saved on the workout", await until(async () => JSON.parse(backend.tables.storage_kv[0].value).sessions?.find((s) => s.id === "w3")?.walkedAt > 0));
  await page.reload();
  await page.getByRole("button", { name: /Review it again/ }).waitFor();
  check("not offered as new", !(await page.getByRole("button", { name: /Review this session/ }).count()));
}, { ...trainedToday, api: { "/api/coach": () => ({}) } });

test("today: the next workout can still be started after one's done", async ({ page }) => {
  await page.getByRole("link", { name: "Start Legs anyway" }).click();
  await page.waitForURL(/#\/session\/legs/);
  await page.goBack();
  await page.getByRole("button", { name: "Change" }).click();
  await page.getByRole("menu", { name: "Train something else" }).getByRole("menuitemradio", { name: /^Legs/ }).click();
  await page.getByRole("link", { name: "Start lifting" }).waitFor();
  check("picking a day brings its card back", await page.getByRole("region", { name: "Up next: Legs" }).isVisible());
}, trainedToday);

test("today: a workout from yesterday isn't 'done today'", async ({ page }) => {
  await page.getByRole("link", { name: "Start lifting" }).waitFor();
  check("no recap card", !(await page.getByText("Done today").count()));
}, account({ sessions: [workout("w1", "push", day(-1), { "Flat DB Press": [[60, 10]] })] }));

test("today: the food card adds to the meal picked in the sheet", async ({ page, backend }) => {
  const card = page.getByRole("region", { name: "Food today" });
  await card.waitFor();
  check("nothing logged yet, with the day's targets", await card.getByText("Nothing logged yet").isVisible() && await card.getByText("2,400 kcal and 180 g protein to go").isVisible());
  // The button is the meal for the time of day; whichever it is, the sheet offers the others.
  await card.getByRole("button", { name: /^Add food to / }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("group", { name: "Meal" }).getByRole("button", { name: "Dinner" }).click();
  await dialog.getByRole("heading", { name: "Add to Dinner" }).waitFor();
  await dialog.getByRole("button", { name: "Add Banana Berry Smoothie" }).click();
  await dialog.locator(".food-tray").getByText("1 added · 421 kcal").waitFor();
  check("the meal can't change once something's in", !(await dialog.getByRole("group", { name: "Meal" }).count()));
  await dialog.locator(".food-tray").getByRole("button", { name: "Done" }).click();
  await dialog.waitFor({ state: "detached" });
  await card.getByText("1,979 kcal left").waitFor();
  check("protein to go updates", await card.getByText(/g protein to go$/).isVisible());
  for (let i = 0; i < 20 && !backend.tables.food_entries.length; i++) await page.waitForTimeout(100);
  check("saved to dinner today", backend.tables.food_entries.length === 1 && backend.tables.food_entries[0].meal === "dinner" && backend.tables.food_entries[0].date === day(0),
    JSON.stringify(backend.tables.food_entries.map((e) => [e.name, e.meal, e.date])));
  await card.getByRole("link").click();
  await page.waitForURL(/#\/nutrition$/);
});

test("nutrition: trends live on Nutrition, and the old Progress link lands there", async ({ page }) => {
  await page.goto(new URL("#/progress/nutrition", page.url()).href);
  await page.waitForURL(/#\/nutrition\/trends$/);
  check("Trends is picked", await page.getByRole("group", { name: "Nutrition view" }).getByRole("button", { name: "Trends" }).getAttribute("aria-pressed") === "true");
  await page.getByRole("group", { name: "Nutrition view" }).getByRole("button", { name: "Day" }).click();
  await page.waitForURL(/#\/nutrition$/);
  await page.getByRole("link", { name: "See trends" }).click();
  await page.waitForURL(/#\/nutrition\/trends$/);
  await page.goto(new URL("#/progress", page.url()).href);
  const views = page.getByRole("group", { name: "Progress view" });
  await views.waitFor();
  check("Progress is lifts only", (await views.getByRole("button").allTextContents()).map((t) => t.replace(/ ·.*/, "")).join(",") === "Trends,Workouts",
    (await views.getByRole("button").allTextContents()).join(","));
});

test("nutrition: the trends scorecard fits one screen and each tile drills in and back", async ({ page }) => {
  await page.goto(new URL("#/nutrition/trends", page.url()).href);
  const tiles = page.locator(".sc-tile");
  await tiles.first().waitFor();
  check("four tiles", await tiles.count() === 4, `got ${await tiles.count()}`);
  const heights = await tiles.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  check("every tile the same height", new Set(heights).size === 1, heights.join(","));
  // Above the tab bar without scrolling: the carbs and fat row's bottom edge, against the dock's top,
  // once the screen's entrance has settled.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  const fits = await page.evaluate(() => document.querySelector(".sc-row").getBoundingClientRect().bottom <= document.querySelector(".tabbar").getBoundingClientRect().top + 1);
  check("the whole scorecard is on screen, above the tab bar", fits);
  // The period chip grows into a menu of the ranges, the current one checked.
  const chip = page.getByRole("button", { name: /^Period: / });
  await chip.click();
  const periods = page.getByRole("menu", { name: "Period" });
  check("the current range is checked", await periods.getByRole("menuitemradio", { name: "Last 4 weeks", checked: true }).isVisible());
  await periods.getByRole("menuitemradio", { name: "Last 2 weeks" }).click();
  await periods.waitFor({ state: "detached" });
  check("the chip follows the pick", (await chip.getAttribute("aria-label")) === "Period: Last 2 weeks", await chip.getAttribute("aria-label"));
  await page.getByRole("link", { name: /^Calories:/ }).click();
  await page.waitForURL(/#\/nutrition\/trends\/calories$/);
  await page.getByRole("heading", { name: "Calories", level: 1 }).waitFor();
  check("the day-by-day chart is there", await page.getByRole("img", { name: /Calories each day/ }).isVisible());
  await page.getByRole("button", { name: "Back to trends" }).click();
  await page.waitForURL(/#\/nutrition\/trends$/);
  await tiles.first().waitFor();
}, account({ entries: Array.from({ length: 12 }, (_, i) => entry("Chicken rice bowl", "lunch", -1 - i, { kcal: 2300, protein: 170, carbs: 240, fat: 70 })) }));

/* The keyboard, faked: iOS reports it through visualViewport only once its slide has finished, which a
   desktop browser never does. window.__kb(h) says the keyboard is now h tall (0: gone). */
async function fakeKeyboard(page, context) {
  await context.addInitScript(() => {
    // Read live: at document start the page hasn't applied its viewport tag yet.
    let kb = 0;
    const vv = new EventTarget();
    Object.assign(vv, { offsetTop: 0, offsetLeft: 0, pageTop: 0, scale: 1 });
    Object.defineProperty(vv, "width", { get: () => innerWidth });
    Object.defineProperty(vv, "height", { get: () => innerHeight - kb });
    Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
    window.__kb = (h) => { kb = h; vv.dispatchEvent(new Event("resize")); };
  });
  await page.reload();
}
const sheetHeight = (page) => page.evaluate(() => parseFloat(document.querySelector(".sheet-wrap").style.getPropertyValue("--vv-h")));

test("keyboard: a sheet moves once, with the keyboard, and goes straight back when it closes", async ({ page, context }) => {
  await fakeKeyboard(page, context);
  await openAddFood(page);
  const full = await page.evaluate(() => innerHeight);
  check("full height with no keyboard", await sheetHeight(page) === full, `${await sheetHeight(page)} vs ${full}`);
  const box = page.getByRole("searchbox", { name: /search foods/i });

  // First keyboard ever: nothing to predict from, so the sheet follows iOS's report, and learns the height.
  await box.tap();
  await page.evaluate(() => window.__kb(300));
  check("sits on the keyboard", await sheetHeight(page) === full - 300, String(await sheetHeight(page)));

  // Keyboard going: straight to full, and the short reports while it slides (or a stuck viewport) don't pull it back.
  await page.evaluate(() => document.activeElement.blur());
  check("back to full the moment the field lets go", await sheetHeight(page) === full, String(await sheetHeight(page)));
  await page.evaluate(() => window.__kb(140));
  check("a report mid-slide doesn't pull it back down", await sheetHeight(page) === full, String(await sheetHeight(page)));
  await page.evaluate(() => window.__kb(0));

  // Next time: it heads to the keyboard's height on the tap, before iOS says anything.
  await box.tap();
  check("goes to the remembered keyboard height on the tap", await sheetHeight(page) === full - 300, String(await sheetHeight(page)));
  await page.evaluate(() => window.__kb(300));
  check("iOS's report just confirms it", await sheetHeight(page) === full - 300, String(await sheetHeight(page)));
  check("the field isn't left moved", await box.evaluate((el) => !el.style.translate));
});

/* Edge swipe back: only in the home screen app, so the page says it is one. */
async function asHomeScreenApp(page, context) {
  await context.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true, configurable: true }));
  await page.reload();
}
async function swipe(page, context, { from = 4, to, y = 360, steps = 8, ms = 16 }) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from, y }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from + ((to - from) * i) / steps, y }] });
    await page.waitForTimeout(ms);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const screenMoved = (page) => page.evaluate(() => document.querySelector("main.screen").style.translate || "");

test("swipe back: from the left edge does what the back arrow does, and a short one springs back", async ({ page, context }) => {
  await asHomeScreenApp(page, context);
  await page.goto(new URL("#/nutrition/trends", page.url()).href);
  await page.locator(".sc-tile").first().click();
  await page.waitForURL(/#\/nutrition\/trends\/calories$/);

  await swipe(page, context, { to: 60, ms: 60 }); // not far, and slow: stays
  await page.waitForTimeout(400);
  check("a short swipe stays put", /\/calories$/.test(page.url()), page.url());
  check("and the screen springs back into place", await screenMoved(page) === "", await screenMoved(page));

  await swipe(page, context, { to: 300 });
  await page.waitForURL(/#\/nutrition\/trends$/);
  await page.locator(".sc-tile").first().waitFor();
  await page.waitForTimeout(700);
  // Trends and its detail are the same <main> to React: it mustn't be left slid off the edge.
  check("the screen behind is in place", await screenMoved(page) === "", await screenMoved(page));

  await swipe(page, context, { to: 300 });
  await page.waitForTimeout(500);
  check("a tab screen has nothing to go back to", /#\/nutrition\/trends$/.test(page.url()), page.url());
}, account({ entries: Array.from({ length: 5 }, (_, i) => entry("Chicken rice bowl", "lunch", -1 - i)) }));

test("swipe back: off a lift, like its arrow; a swipe that starts mid-screen does nothing", async ({ page, context }) => {
  await asHomeScreenApp(page, context);
  await page.goto(new URL(`#/lift/${encodeURIComponent("Flat DB Press")}`, page.url()).href);
  await page.getByRole("button", { name: "Back" }).waitFor();
  await swipe(page, context, { from: 120, to: 380 });
  await page.waitForTimeout(500);
  check("mid-screen isn't the edge", /#\/lift\//.test(page.url()), page.url());
  await swipe(page, context, { to: 320 });
  await page.waitForURL((u) => !/#\/lift\//.test(u)); // the arrow goes back in history: here, where the test started
}, account({ sessions: [workout("w1", "push", day(-2), { "Flat DB Press": [[60, 10]] })] }));

test("settings: Back from the AI assistants' Muse steps lands on Settings, shown and at the top", async ({ page }) => {
  await page.goto(new URL("#/settings", page.url()).href);
  await page.getByRole("heading", { name: "Settings" }).first().waitFor();
  await page.goto(new URL("#/settings/ai", page.url()).href);
  await page.getByRole("button", { name: "Muse", exact: true }).click();
  await page.mouse.wheel(0, 1500); // the Muse steps are the long ones
  await page.getByRole("button", { name: "Back" }).click();
  await page.waitForURL(/#\/settings$/);
  await page.waitForTimeout(1500); // longer than any screen change takes
  // Only the screen change: the coach's blink loops forever by design.
  const st = await page.evaluate(() => ({ y: scrollY, stuck: document.getAnimations().filter((a) => a.effect?.pseudoElement?.startsWith("::view-transition")).length, restore: history.scrollRestoration }));
  check("Settings is on screen", await page.getByRole("heading", { name: "Settings" }).first().isVisible());
  check("at the top, no screen change left running, scroll not restored by the browser", st.y === 0 && st.stuck === 0 && st.restore === "manual", JSON.stringify(st));
});

test("screen change: one that stalls (as iOS's did, leaving a blank screen) is ended, and the screen shows", async ({ page }) => {
  await page.goto(new URL("#/settings", page.url()).href);
  await page.goto(new URL("#/settings/ai", page.url()).href);
  await page.getByRole("button", { name: "Back" }).waitFor();
  await page.waitForTimeout(800);
  // The new screen's snapshot held invisible for a minute.
  await page.addStyleTag({ content: "::view-transition-new(root) { animation: vt-fade-in 60s linear both !important; }" });
  await page.getByRole("button", { name: "Back" }).click();
  const running = () => page.evaluate(() => document.getAnimations().filter((a) => a.effect?.pseudoElement?.startsWith("::view-transition")).length);
  await page.waitForTimeout(300);
  check("the stall really happened", await running() > 0);
  await page.waitForTimeout(1700);
  check("it was ended", await running() === 0);
  check("Settings shows", await page.getByRole("heading", { name: "Settings" }).first().isVisible());
});

test("help: a tap on the left goes back a card, anywhere else goes on", async ({ page }) => {
  await page.getByRole("button", { name: "About Today" }).click();
  const dialog = page.getByRole("dialog");
  const tap = dialog.locator(".help-tap");
  // click() waits for the sheet to finish sliding up before it measures.
  const at = async (fx) => { const b = await tap.boundingBox(); await tap.click({ position: { x: b.width * fx, y: b.height * 0.8 } }); };
  await at(0.1); // first card: nothing behind it, so on
  await dialog.getByText("2 of", { exact: false }).waitFor();
  await at(0.8);
  await dialog.getByText("3 of", { exact: false }).waitFor();
  await at(0.1);
  await dialog.getByText("2 of", { exact: false }).waitFor();
});

/* ── Wellness: drinks and cannabis ── */
const wellOn = { wellness: { on: true } };
const savedState = (backend) => JSON.parse(backend.tables.storage_kv[0].value);

// The line asks about the day you'd most likely be logging: before noon last night, after, today.
const target = () => (new Date().getHours() < 12 ? day(-1) : day(0));
const when = () => (target() === day(0) ? "today" : "last night");
// The sheet says the day in words; Change opens a week strip (oldest first, today last).
const dayShown = async (dialog) => dialog.locator(".subs-day").innerText();
const pickDay = async (dialog, back) => { await dialog.locator(".subs-day").click(); const b = dialog.getByRole("group", { name: "Day" }).getByRole("button"); await b.nth(6 - back).click(); };
const modelo = (days, extra = {}) => entry("Modelo", "dinner", days, { amount: 1, unit: "bottle", kcal: 144, protein: 1, carbs: 13, fat: 0,
  basis: { perServing: { kcal: 144, protein: 1, carbs: 13, fat: 0, alcohol: 14 }, servingLabel: "bottle" }, ...extra });

test("wellness: alcohol and cannabis logged on Today show on the week strip and the calendar", async ({ page, backend }) => {
  const card = page.getByRole("region", { name: "Food today" });
  const line = card.locator(".well-line");
  await line.getByText(`Alcohol or cannabis ${when()}?`).waitFor();
  await line.getByRole("button", { name: "Log it" }).click();
  const dialog = page.getByRole("dialog", { name: "Alcohol & cannabis" });
  check("it opens on the day the line asked about, in words", (await dayShown(dialog)).startsWith(target() === day(0) ? "Today" : "Last night"));
  await dialog.getByRole("button", { name: "Add a Beer" }).click();
  await dialog.getByRole("button", { name: "Add a Beer" }).click();
  await dialog.getByRole("button", { name: "One more Beer" }).click();
  await dialog.getByRole("button", { name: "One fewer Beer" }).click();
  await dialog.getByText("2 drinks · 196 kcal from alcohol").waitFor();
  check("the add buttons stayed put above the tally", (await dialog.getByRole("button", { name: "Add a Beer" }).boundingBox()).y < (await dialog.getByRole("group", { name: "Beer" }).boundingBox()).y);
  await dialog.getByRole("button", { name: "Cannabis", exact: true }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await dialog.waitFor({ state: "detached" });
  await line.getByText(`2 drinks · cannabis ${when()}`).waitFor();

  for (let i = 0; i < 30 && (backend.tables.food_entries.length < 2 || !savedState(backend).wellness?.[target()]); i++) await page.waitForTimeout(100);
  const beers = backend.tables.food_entries;
  check("two beers in the food log, each one drink", beers.length === 2 && beers.every((e) => e.name === "Beer" && e.date === target() && e.basis?.perServing?.alcohol === 14), JSON.stringify(beers.map((e) => [e.name, e.date, e.basis])));
  check("cannabis saved on the account", savedState(backend).wellness?.[target()]?.cannabis === true, JSON.stringify(savedState(backend).wellness));
  check("the week strip marks the day", await page.locator(".wd").filter({ has: page.locator(".cal-mark.drinks") }).count() === 1
    && /2 drinks · cannabis$/.test(await page.locator(".wd").filter({ has: page.locator(".cal-mark.weed") }).getAttribute("aria-label")));

  await page.goto(new URL("#/progress/workouts", page.url()).href);
  await page.getByRole("button", { name: "Show as a calendar" }).click();
  await page.getByRole("button", { name: /2 drinks · cannabis$/ }).click();
  const detail = page.getByRole("region", { name: /^Substances on / });
  await detail.getByText("Beer × 2 · 196 kcal from alcohol").waitFor();
  check("alcohol lit with its count", (await detail.getByRole("button", { name: /^Alcohol: 2 drinks/ }).getAttribute("aria-pressed")) === "true");
  check("cannabis lit", (await detail.getByRole("button", { name: "Cannabis", exact: true }).getAttribute("aria-pressed")) === "true");
  check("the month counts them", await page.getByText("1 drinking day (2 drinks) · 1 cannabis day").isVisible());
  await page.getByRole("group", { name: "Show on the calendar" }).getByRole("button", { name: "Alcohol" }).click();
  check("hiding alcohol takes its marks off the grid", !(await page.locator(".cal-mark.drinks").count()));
}, account({ sessions: [workout("w1", "push", day(-2), { "Flat DB Press": [[60, 10]] })], prefs: wellOn }));

test("wellness: your own drinks come first, and another is one tap", async ({ page, backend }) => {
  await page.locator(".well-line").getByRole("button", { name: "Log it" }).click();
  const dialog = page.getByRole("dialog", { name: "Alcohol & cannabis" });
  const names = await dialog.locator(".subs-group").first().locator(".subs-btn").allInnerTexts();
  check("Modelo leads, then the standard drinks", names.slice(0, 5).join(",") === "Modelo,Beer,Wine,Shot,Cocktail", names.join(","));
  await dialog.getByRole("button", { name: "Add a Modelo" }).click();
  for (let i = 0; i < 20 && !backend.tables.food_entries.some((e) => e.date === target()); i++) await page.waitForTimeout(100);
  const row = backend.tables.food_entries.find((e) => e.date === target());
  check("a copy of your Modelo, on the day", row && row.name === "Modelo" && row.kcal === 144 && row.unit === "bottle" && row.basis?.perServing?.alcohol === 14, JSON.stringify(row));
  await dialog.getByRole("button", { name: "One more Modelo" }).click();
  await dialog.getByText("2 drinks · 196 kcal from alcohol").waitFor();
}, account({ prefs: wellOn, entries: [modelo(-3), modelo(-5), modelo(-9)] }));

test("wellness: a meal with alcohol in it is listed, not stepped", async ({ page }) => {
  await page.locator(".well-line").getByRole("button", { name: "Log it" }).click();
  const dialog = page.getByRole("dialog", { name: "Alcohol & cannabis" });
  if (target() !== day(0)) await pickDay(dialog, 0);
  const meal = dialog.locator(".subs-row").filter({ hasText: "Steak & Two Beers" });
  await meal.waitFor();
  check("no stepper on the meal", !(await meal.locator(".well-stepper").count()));
  check("its drinks are counted", await dialog.getByText("2 drinks · 196 kcal from alcohol").isVisible());
}, account({ prefs: wellOn, entries: [entry("Steak & Two Beers", "dinner", 0, { kcal: 1100, protein: 70, carbs: 60, fat: 40,
  basis: { perServing: { kcal: 1100, protein: 70, carbs: 60, fat: 40, alcohol: 28 }, servingLabel: "meal" } })] }));

test("wellness: any day of the last week from Today, and further back from the calendar", async ({ page, backend }) => {
  await page.locator(".well-line").getByRole("button", { name: "Log it" }).click();
  const dialog = page.getByRole("dialog", { name: "Alcohol & cannabis" });
  await dialog.locator(".subs-day").click();
  const chips = dialog.getByRole("group", { name: "Day" }).getByRole("button");
  check("a week of days", (await chips.count()) === 7, String(await chips.count()));
  await chips.nth(3).click();
  check("picking a day closes the strip and says it", !(await dialog.getByRole("group", { name: "Day" }).count()));
  await dialog.getByRole("button", { name: "Cannabis", exact: true }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  for (let i = 0; i < 30 && !savedState(backend).wellness?.[day(-3)]; i++) await page.waitForTimeout(100);
  check("saved three days back", savedState(backend).wellness?.[day(-3)]?.cannabis === true, JSON.stringify(savedState(backend).wellness));

  // The calendar opens on the latest workout, ten days back: log that day from there.
  await page.goto(new URL("#/progress/workouts", page.url()).href);
  await page.getByRole("button", { name: "Show as a calendar" }).click();
  await page.getByRole("region", { name: /^Substances on / }).getByRole("button", { name: /^(Log with|Change) amounts$/ }).click();
  const sheet = page.getByRole("dialog", { name: "Alcohol & cannabis" });
  await sheet.locator(".subs-day").click();
  const days = sheet.getByRole("group", { name: "Day" });
  check("it opens on that day, in the week around it", (await days.getByRole("button").count()) === 7
    && (await days.getByRole("button").nth(3).getAttribute("aria-pressed")) === "true");
  await sheet.locator(".subs-day").click();
  await sheet.getByRole("button", { name: "Add a Wine" }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: /^Alcohol: 1 drink/ }).waitFor();
  for (let i = 0; i < 20 && !backend.tables.food_entries.length; i++) await page.waitForTimeout(100);
  check("the wine went on that day", backend.tables.food_entries.length === 1 && backend.tables.food_entries[0].date === day(-10) && backend.tables.food_entries[0].meal === "dinner",
    JSON.stringify(backend.tables.food_entries.map((e) => [e.name, e.date, e.meal])));
}, account({ sessions: [workout("w1", "push", day(-10), { "Flat DB Press": [[60, 10]] })], prefs: wellOn }));

test("substances: on the calendar, pick a day and tap to say yes", async ({ page, backend }) => {
  await page.goto(new URL("#/progress/workouts", page.url()).href);
  await page.getByRole("button", { name: "Show as a calendar" }).click();
  const panel = page.getByRole("region", { name: /^Substances on / });
  await panel.getByRole("button", { name: "Cannabis", exact: true }).click();
  for (let i = 0; i < 20 && !savedState(backend).wellness?.[day(-4)]?.cannabis; i++) await page.waitForTimeout(100);
  check("cannabis yes on the picked day", savedState(backend).wellness?.[day(-4)]?.cannabis === true, JSON.stringify(savedState(backend).wellness));
  await panel.getByRole("button", { name: "Alcohol: log a drink" }).click();
  await page.locator(".toast", { hasText: "Logged a Modelo (your usual)" }).waitFor();
  for (let i = 0; i < 20 && !backend.tables.food_entries.some((e) => e.date === day(-4)); i++) await page.waitForTimeout(100);
  check("your usual drink, on that day", backend.tables.food_entries.filter((e) => e.date === day(-4)).map((e) => e.name).join() === "Modelo",
    JSON.stringify(backend.tables.food_entries.map((e) => [e.name, e.date])));
  check("the day is marked on the grid", await page.locator(".cal-day.is-picked .cal-mark.drinks").count() === 1 && await page.locator(".cal-day.is-picked .cal-mark.weed").count() === 1);
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  for (let i = 0; i < 20 && backend.tables.food_entries.some((e) => e.date === day(-4)); i++) await page.waitForTimeout(100);
  check("Undo takes the drink back", !backend.tables.food_entries.some((e) => e.date === day(-4)));
  await panel.getByRole("button", { name: "Cannabis", exact: true }).click();
  for (let i = 0; i < 20 && savedState(backend).wellness?.[day(-4)]; i++) await page.waitForTimeout(100);
  check("a second tap takes the yes back", !savedState(backend).wellness?.[day(-4)]?.cannabis, JSON.stringify(savedState(backend).wellness));
}, account({ sessions: [workout("w1", "push", day(-4), { "Flat DB Press": [[60, 10]] })], prefs: wellOn, entries: [modelo(-8), modelo(-12)] }));

test("wellness: Something else opens Add food over the sheet, and closing it comes back", async ({ page }) => {
  await page.locator(".well-line").getByRole("button", { name: "Log it" }).click();
  const sheet = page.getByRole("dialog", { name: "Alcohol & cannabis" });
  await sheet.getByRole("button", { name: "Something else" }).click();
  const add = page.getByRole("dialog", { name: /^Add to / });
  await add.waitFor();
  check("the search box is there to describe it", await add.getByRole("searchbox", { name: /search foods/i }).isVisible());
  await add.getByRole("button", { name: "Close" }).click();
  await add.waitFor({ state: "detached" });
  check("back on the sheet", await sheet.getByRole("button", { name: "Done" }).isVisible());
}, account({ prefs: wellOn }));

test("wellness: before noon the line asks about last night, and the sheet says why", async ({ page }) => {
  const line = page.locator(".well-line");
  await line.getByText("Alcohol or cannabis last night?").waitFor();
  await line.getByRole("button", { name: "Log it" }).click();
  const dialog = page.getByRole("dialog", { name: "Alcohol & cannabis" });
  check("it says last night", (await dayShown(dialog)).startsWith("Last night"));
}, { ...account({ prefs: wellOn }), clock: "09:00" });

test("wellness: after noon the line asks about today", async ({ page }) => {
  const line = page.locator(".well-line");
  await line.getByText("Alcohol or cannabis today?").waitFor();
  await line.getByRole("button", { name: "Log it" }).click();
  const dialog = page.getByRole("dialog", { name: "Alcohol & cannabis" });
  check("it says today", (await dayShown(dialog)).startsWith("Today"));
}, { ...account({ prefs: wellOn }), clock: "15:00" });

test("wellness: None answers the question without opening anything", async ({ page, backend }) => {
  const line = page.locator(".well-line");
  await line.getByText(`Alcohol or cannabis ${when()}?`).waitFor();
  await line.getByRole("button", { name: "None" }).click();
  await line.getByText(`Nothing ${when()}`).waitFor();
  check("no dialog opened", !(await page.getByRole("dialog").count()));
  check("Edit to change it", await line.getByRole("button", { name: "Edit" }).isVisible());
  for (let i = 0; i < 20 && !savedState(backend).wellness?.[target()]?.none; i++) await page.waitForTimeout(100);
  check("the answer is kept on the account", savedState(backend).wellness?.[target()]?.none === true, JSON.stringify(savedState(backend).wellness));
}, account({ prefs: wellOn }));

test("wellness: before noon, something already logged today shows instead of an empty last night", async ({ page }) => {
  await page.locator(".well-line").getByText("cannabis today").waitFor();
  check("Edit, not Log it", await page.locator(".well-line").getByRole("button", { name: "Edit" }).isVisible());
}, { ...account({ prefs: wellOn, wellness: { [day(0)]: { cannabis: true } } }), clock: "09:00" });

test("wellness: Escape on Add food goes back to the sheet, which still holds the page", async ({ page }) => {
  await page.locator(".well-line").getByRole("button", { name: "Log it" }).click();
  const sheet = page.getByRole("dialog", { name: "Alcohol & cannabis" });
  await sheet.getByRole("button", { name: "Something else" }).click();
  const add = page.getByRole("dialog", { name: /^Add to / });
  await add.waitFor();
  await page.keyboard.press("Escape");
  await add.waitFor({ state: "detached" });
  check("the alcohol sheet is still open", await sheet.getByRole("button", { name: "Done" }).isVisible());
  check("the page behind stays locked", (await page.evaluate(() => document.body.style.overflow)) === "hidden");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  check("unlocked once the last sheet closes", (await page.evaluate(() => document.body.style.overflow)) === "");
}, account({ prefs: wellOn }));

test("wellness: a drink logged as several counts each, and − takes one off", async ({ page, backend }) => {
  await page.locator(".well-line").getByRole("button", { name: /Log it|Edit/ }).click();
  const dialog = page.getByRole("dialog", { name: "Alcohol & cannabis" });
  if (!(await dayShown(dialog)).startsWith("Today")) await pickDay(dialog, 0);
  const beer = dialog.getByRole("group", { name: "Beer" });
  await beer.getByText("3", { exact: true }).waitFor();
  await beer.getByRole("button", { name: "One fewer Beer" }).click();
  await beer.getByText("2", { exact: true }).waitFor();
  for (let i = 0; i < 20 && backend.tables.food_entries[0]?.amount !== 2; i++) await page.waitForTimeout(100);
  const e = backend.tables.food_entries[0];
  check("the entry is now two beers, with two beers' calories", backend.tables.food_entries.length === 1 && e.amount === 2 && e.kcal === 300, JSON.stringify(e));
}, account({ prefs: wellOn, entries: [entry("Beer", "dinner", 0, { amount: 3, unit: "drink", kcal: 450, protein: 4.8, carbs: 39, fat: 0,
  source: "custom", basis: { perServing: { kcal: 150, protein: 1.6, carbs: 13, fat: 0, alcohol: 14 }, servingLabel: "drink" } })] }));

const vodka = (name, days, n) => entry(name, "dinner", days, { kcal: 96 * n, protein: 0, carbs: 0, fat: 0,
  basis: { perServing: { kcal: 96 * n, protein: 0, carbs: 0, fat: 0, alcohol: 14 * n }, servingLabel: "meal" } });

test("wellness: Vodka Sodas and Vodka Soda are one row, counted in drinks, one at a time", async ({ page, backend }) => {
  await page.locator(".well-line").getByRole("button", { name: /Log it|Edit/ }).click();
  const dialog = page.getByRole("dialog", { name: "Alcohol & cannabis" });
  if (!(await dayShown(dialog)).startsWith("Today")) await pickDay(dialog, 0);
  const names = await dialog.locator(".subs-row .name").evaluateAll((els) => els.map((el) => el.firstChild.textContent));
  check("one Vodka Soda row", names.filter((n) => /vodka/i.test(n)).join(",") === "Vodka Soda", names.join(","));
  const row = dialog.getByRole("group", { name: "Vodka Soda" });
  await row.getByText("2", { exact: true }).waitFor(); // today's "2 Vodka Sodas" is two drinks
  await row.getByRole("button", { name: "One more Vodka Soda" }).click();
  await row.getByText("3", { exact: true }).waitFor();
  for (let i = 0; i < 20 && backend.tables.food_entries.filter((e) => e.date === day(0)).length < 2; i++) await page.waitForTimeout(100);
  const added = backend.tables.food_entries.find((e) => e.date === day(0) && e.name === "Vodka Soda");
  check("one more is one drink, named as one", added && added.kcal === 96, JSON.stringify(backend.tables.food_entries.filter((e) => e.date === day(0))));
  await row.getByRole("button", { name: "One fewer Vodka Soda" }).click(); // the single one comes off
  await row.getByRole("button", { name: "One fewer Vodka Soda" }).click(); // then the pair becomes one
  await row.getByText("1", { exact: true }).waitFor();
  for (let i = 0; i < 20 && backend.tables.food_entries.filter((e) => e.date === day(0)).length !== 1; i++) await page.waitForTimeout(100);
  const left = backend.tables.food_entries.filter((e) => e.date === day(0));
  check("the pair is now one drink's worth", left.length === 1 && left[0].kcal === 96, JSON.stringify(left));
  await dialog.getByRole("button", { name: "One more Vodka Soda" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.goto(new URL("#/progress/workouts", page.url()).href);
  await page.getByRole("button", { name: "Show as a calendar" }).click();
  await page.getByRole("button", { name: /2 drinks$/ }).first().click();
  check("the calendar groups them too", await page.getByRole("region", { name: /^Substances on / }).getByText(/^Vodka Soda × 2/).isVisible());
}, account({ prefs: wellOn, sessions: [workout("w1", "push", day(-1), { "Flat DB Press": [[60, 10]] })], entries: [vodka("2 Vodka Sodas", 0, 2), vodka("Vodka Soda", -3, 1), vodka("Vodka Sodas", -6, 2)] }));

test("wellness: a drink from Tank splits the day's calories into food and alcohol", async ({ page }) => {
  await page.goto(new URL("#/nutrition", page.url()).href);
  const split = page.locator(".nut-split");
  await split.waitFor();
  // The beers' own carbs and protein (100 kcal) count as food; only the alcohol is split out.
  check("food and alcohol, with the drinks", (await split.innerText()).replace(/\s+/g, " ") === "600 food · 196 alcohol (2 drinks)", await split.innerText());
  check("the drink is marked in its meal", await page.getByRole("img", { name: "Has alcohol" }).count() === 1);
}, account({ prefs: wellOn, entries: [
  entry("Chicken Bowl", "lunch", 0),
  entry("Two Modelos", "dinner", 0, { kcal: 296, protein: 2, carbs: 25, fat: 0, basis: { perServing: { kcal: 296, protein: 2, carbs: 25, fat: 0, alcohol: 28 }, servingLabel: "meal" } }),
] }));

test("wellness: off by default; only the Settings switch turns it on", async ({ page }) => {
  // A new account: no wellness prefs at all, and a drink plus a cannabis day already in the data.
  await page.getByRole("region", { name: "Food today" }).waitFor();
  check("no line on Today", !(await page.locator(".well-line").count()));
  await page.goto(new URL("#/nutrition", page.url()).href);
  await page.getByText("Two Modelos").waitFor();
  check("no split on Nutrition", !(await page.locator(".nut-split").count()));
  check("no drink marker", !(await page.getByRole("img", { name: "Has alcohol" }).count()));
  await page.getByRole("group", { name: "Nutrition view" }).getByRole("button", { name: "Trends" }).click();
  await page.waitForURL(/#\/nutrition\/trends$/);
  check("no Alcohol section in Trends", !(await page.locator("#nt-drinks").count()));
  await page.goto(new URL("#/progress/workouts", page.url()).href);
  await page.getByRole("button", { name: "Show as a calendar" }).click();
  await page.locator(".cal-grid").waitFor();
  check("no layers, marks or legend on the calendar", !(await page.locator(".cal-layers, .cal-mark, .cal-legend, .cal-well").count()));

  await page.goto(new URL("#/settings", page.url()).href);
  const alcohol = page.getByRole("switch", { name: /^Alcohol/ }), cannabis = page.getByRole("switch", { name: /^Cannabis/ });
  check("both switches start off", (await alcohol.getAttribute("aria-checked")) === "false" && (await cannabis.getAttribute("aria-checked")) === "false");
  await alcohol.click();
  await cannabis.click();
  await page.goto(new URL("#/today", page.url()).href);
  await page.locator(".well-line").getByText("2 drinks · cannabis today").waitFor();

  await page.goto(new URL("#/settings", page.url()).href);
  await page.getByRole("switch", { name: /^Alcohol/ }).click();
  await page.goto(new URL("#/today", page.url()).href);
  await page.locator(".well-line").getByText("cannabis today").waitFor();
  check("alcohol off: only cannabis counts", !(await page.locator(".well-line").getByText(/drink/).count()));

  await page.goto(new URL("#/settings", page.url()).href);
  await page.getByRole("switch", { name: /^Cannabis/ }).click();
  await page.goto(new URL("#/today", page.url()).href);
  await page.getByRole("region", { name: "Food today" }).waitFor();
  check("off again: the line is gone", !(await page.locator(".well-line").count()));
}, account({ sessions: [workout("w1", "push", day(-1), { "Flat DB Press": [[60, 10]] })], wellness: { [day(0)]: { cannabis: true } },
  entries: [entry("Two Modelos", "dinner", 0, { kcal: 296, protein: 2, carbs: 25, fat: 0, basis: { perServing: { kcal: 296, protein: 2, carbs: 25, fat: 0, alcohol: 28 }, servingLabel: "meal" } })] }));

test("substances: your own, added in Settings, logged from Today", async ({ page, backend }) => {
  await page.goto(new URL("#/settings", page.url()).href);
  await page.getByRole("button", { name: /^Add your own/i }).click();
  const add = page.getByRole("dialog", { name: "Add your own" });
  await add.getByRole("textbox", { name: "Name" }).fill("nicotine");
  await add.getByRole("button", { name: "Track nicotine" }).click();
  await add.waitFor({ state: "detached" });
  check("listed in Settings", await page.getByRole("button", { name: "Stop tracking Nicotine" }).isVisible());
  check("saved as tracked", JSON.stringify(savedState(backend).prefs?.wellness?.custom) === JSON.stringify([{ id: "nicotine", name: "Nicotine" }]) && savedState(backend).prefs.wellness.on === true,
    JSON.stringify(savedState(backend).prefs?.wellness));

  await page.goto(new URL("#/today", page.url()).href);
  const line = page.locator(".well-line");
  await line.getByText(`Nicotine ${when()}?`).waitFor();
  await line.getByRole("button", { name: "Log it" }).click();
  const sheet = page.getByRole("dialog", { name: "Nicotine" });
  check("only what's tracked: no alcohol or cannabis", !(await sheet.getByText("Alcohol", { exact: true }).count()) && !(await sheet.getByRole("button", { name: "Cannabis", exact: true }).count()));
  await sheet.getByRole("button", { name: "Add Nicotine" }).click();
  await sheet.getByRole("button", { name: "One more Nicotine" }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await line.getByText(`nicotine ×2 ${when()}`).waitFor();
  for (let i = 0; i < 20 && savedState(backend).wellness?.[target()]?.other?.nicotine !== 2; i++) await page.waitForTimeout(100);
  check("counted on the account", savedState(backend).wellness?.[target()]?.other?.nicotine === 2, JSON.stringify(savedState(backend).wellness));
  check("marked on the week strip", await page.locator(".wd .cal-mark.own").count() === 1);
}, account({ sessions: [workout("w1", "push", day(-2), { "Flat DB Press": [[60, 10]] })] }));

test("wellness: with food tracking off, drinks are a count", async ({ page, backend }) => {
  const line = page.locator(".well-line");
  await line.getByText(`Alcohol or cannabis ${when()}?`).waitFor();
  await line.getByRole("button", { name: "Log it" }).click();
  const dialog = page.getByRole("dialog");
  check("no Something else without a food log", !(await dialog.getByRole("button", { name: "Something else" }).count()));
  await dialog.getByRole("button", { name: "Add a drink" }).click();
  await dialog.getByRole("button", { name: "Add a drink" }).click();
  await dialog.getByRole("button", { name: "One more drink" }).click();
  await dialog.getByRole("button", { name: "One fewer drink" }).click();
  await dialog.locator(".subs-tally").getByText(/^2 drinks/).waitFor();
  await dialog.getByRole("button", { name: "Done" }).click();
  await line.getByText(`2 drinks ${when()}`).waitFor();
  for (let i = 0; i < 30 && !savedState(backend).wellness?.[target()]; i++) await page.waitForTimeout(100);
  check("the count is saved on the account", savedState(backend).wellness?.[target()]?.drinks === 2, JSON.stringify(savedState(backend).wellness));
  check("nothing went to a food log", backend.tables.food_entries.length === 0);
}, account({ prefs: { ...wellOn, nutrition: { on: false } } }));

test("week in review chip: the rainbow rim turns while it's new", async ({ page }) => {
  await page.getByRole("region", { name: "Food today" }).waitFor();
  // The chip only shows in a review week; the app's own CSS is what's under test, so put one on the page.
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<a class="review-chip glow" id="rv-test">Week in review</a>'));
  const angle = () => page.evaluate(() => getComputedStyle(document.getElementById("rv-test"), "::before").backgroundImage.match(/from ([\d.]+)deg/)?.[1] ?? "0"); // 0deg is written without a "from"
  const a = await angle();
  await page.waitForTimeout(600);
  const b = await angle();
  check("the gradient turns", a !== b, `${a} -> ${b}`);
}, account());

/* Google Health connected, a night for each of the last 40 days, and last week's review saved with its Sleep card. */
const sleepReview = (() => {
  const connected = { googleHealth: { on: true, sleep: true, since: day(-60) } };
  const sessions = [-3, -5, -8, -10, -12].map((d, i) => workout(`rv${i}`, "push", day(d), { "Flat DB Press": [[50 + i, 10], [50, 9]] }));
  const seed = account({ sessions, prefs: { ...connected, nutrition: { on: false } } });
  const kv = seed.tables.storage_kv[0], rec = JSON.parse(kv.value);
  rec.recovery = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [day(-i), { sleep: { asleep: 420 }, rhr: 58, hrv: 55 }]));
  kv.value = JSON.stringify(rec);
  const { weekEnd } = latestReview(reviewPrefs(rec.prefs), new Date());
  const facts = buildWeekFacts({ ...rec, program: normalizeProgram(PROGRAM), weekEnd });
  const story = { ...fallbackStory(facts), headline: "You slept well and lifted well." };
  seed.tables.storage_kv.push({ ...kv, key: reviewKey(weekEnd), value: JSON.stringify({ v: 1, weekEnd, start: facts.start, gens: 1, source: "ai", fingerprint: facts.fingerprint, facts, story }) });
  return { ...seed, weekEnd, api: { "/api/google-health": (url, body) => (body?.action === "disconnect" ? { connected: false } : { connected: true, nights: [], rhr: {}, hrv: {}, workouts: [], heart: {}, allowed: { weight: true, food: true, heart: true, sleep: true, workouts: true } }) } };
})();
const savedReview = (backend) => JSON.parse(backend.tables.storage_kv.find((r) => r.key === reviewKey(sleepReview.weekEnd)).value);

test("week in review: the Sleep card shows, and disconnecting Google Health takes sleep out of the saved review", async ({ page, backend }) => {
  await page.goto(new URL(`#/review/${sleepReview.weekEnd}`, page.url()).href);
  const review = page.getByRole("dialog", { name: /^Week in review/ });
  await review.getByText("You slept well and lifted well.").waitFor();
  check("nothing new, so no update offered", await review.getByText("There's more from this week now.", { exact: false }).count() === 0);
  const card = review.getByRole("region", { name: /: Sleep$/ });
  for (let i = 0; i < 8 && !(await card.count()); i++) await review.getByRole("button", { name: "Next card" }).click();
  check("the week's average, against their usual", await card.getByText("7h00 a night · usually 7h00").count() === 1, await review.innerText());
  check("nights tracked", /7\s*nights tracked/i.test(await card.innerText()), await card.innerText());
  await review.getByRole("button", { name: "Close week in review" }).click();

  await page.goto(new URL("#/settings", page.url()).href);
  await page.getByRole("button", { name: /^Manage Google Health/ }).click();
  await page.getByRole("button", { name: /^Disconnect/ }).click();
  await page.getByRole("dialog", { name: "Disconnect Google Health?" }).getByRole("button", { name: "Disconnect" }).click();
  check("the saved review has no sleep left", await until(async () => !/slept|asleep|"avgRhr"/.test(JSON.stringify(savedReview(backend)))), JSON.stringify(savedReview(backend)).slice(0, 600));
  check("the rest of it is still there", savedReview(backend).facts.training.count > 0);
  check("the nights are gone from the account, and nothing's left to do", await until(async () => { const x = savedState(backend); return !Object.keys(x.recovery || {}).length && x.prefs.sleepInReviews === null; }));
  await page.goto(new URL(`#/review/${sleepReview.weekEnd}`, page.url()).href);
  await review.waitFor();
  const labels = [];
  for (let i = 0; i < 9; i++) { labels.push(await review.locator(".review-card").getAttribute("aria-label")); const next = review.getByRole("button", { name: "Next card" }); if (await next.isDisabled()) break; await next.click(); }
  check("no Sleep card on this phone either", !labels.some((l) => /Sleep/.test(l)), labels.join(", "));
}, sleepReview);

// Incline press logged before Barbell and Smith were split: one name for both, all of it on the Smith.
test("keyboard: a sheet that opens typing hands the keyboard over without the page moving", async ({ page }) => {
  await page.goto(new URL("#/session/push", page.url()).href);
  const add = page.getByRole("button", { name: "Add a lift or cardio" });
  // The screen first finishes sliding in (a view transition, lib/router.js). Until then the browser
  // hands every tap to the transition's overlay, so Playwright's click kept retrying, scrolling the
  // button into view a different way each time: the page moved before the sheet had even opened, and
  // the measure below was already stale. The button is there once the transition has swapped screens.
  await add.waitFor();
  await page.waitForFunction(() => !document.activeViewTransition);
  // Lexend (font-display: swap) can land just after the screen: a line under the open card
  // rewraps and moves the button 19px down, so a click aimed before it hit the row above, and Playwright
  // scrolled the page to retry (about 1 run in 8). Measure and tap once it's in.
  await page.evaluate(() => Promise.all([400, 500, 600, 700, 800].map((w) => document.fonts.load(`${w} 16px Lexend`))).then(() => document.fonts.ready));
  await add.scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => scrollY);
  await add.click();
  // iPhone: a stand-in at the top has the keyboard while the sheet slides in (lib/keyboard.js, focusOnOpen).
  check("the stand-in has focus first", await page.evaluate(() => document.activeElement?.classList.contains("kb-proxy")));
  await page.keyboard.type("curl");
  const box = page.getByRole("searchbox", { name: /Search lifts/ });
  check("it shows in the field as it's typed", await box.inputValue() === "curl", await box.inputValue());
  await page.waitForFunction(() => document.activeElement?.id === "lift-search", null, { timeout: 2000 });
  check("what was typed meanwhile carried over", await box.inputValue() === "curl", await box.inputValue());
  check("the stand-in is gone", !(await page.locator(".kb-proxy").count()));
  await page.keyboard.type("s");
  check("typing goes on in the real field", await box.inputValue() === "curls");
  check("the page behind didn't move", await page.evaluate(() => scrollY) === y);
});

// Rest alerts on, in the home screen app with notifications allowed: the phone's push address is faked,
// and every alert the app schedules on the server is kept here to check its text.
const scheduled = [];
const alertsOn = {
  ...account(),
  localStorage: { "gymbuddy-rest-alerts": "on" },
  rpc: { schedule_rest_alert: (b) => { scheduled.push(b); return true; }, cancel_rest_alert: () => null, save_push_subscription: () => null },
  init: () => {
    Object.defineProperty(navigator, "standalone", { get: () => true });
    window.PushManager ||= function PushManager() {};
    window.Notification = { permission: "granted", requestPermission: async () => "granted" };
    const sub = { endpoint: "https://push.example/e2e", toJSON: () => ({ endpoint: "https://push.example/e2e", keys: { p256dh: "k", auth: "a" } }) };
    const reg = { pushManager: { getSubscription: async () => sub, subscribe: async () => sub } };
    Object.defineProperty(navigator, "serviceWorker", { value: { ready: Promise.resolve(reg), register: async () => reg, addEventListener() {}, removeEventListener() {}, getRegistration: async () => reg, controller: null } });
  },
};

test("rest alert: says the next set as it stands when changed during rest", async ({ page }) => {
  scheduled.length = 0;
  await page.goto(new URL("#/session/push", page.url()).href);
  await page.getByRole("spinbutton", { name: /^Weight/ }).first().fill("50");
  await page.getByRole("spinbutton", { name: /^Reps/ }).first().fill("10");
  await page.getByRole("button", { name: "Log set" }).click();
  check("scheduled when rest starts", await until(async () => scheduled.length === 1), JSON.stringify(scheduled));
  const first = scheduled[0].p_body;
  check("it names the next set", /^Next: .+ × \d+$/.test(first), first);
  // Rest is on; the next set's numbers changed before it's started.
  await page.getByRole("spinbutton", { name: /^Weight/ }).first().fill("45");
  await page.getByRole("spinbutton", { name: /^Reps/ }).first().fill("12");
  check("scheduled again with the new numbers", await until(async () => scheduled.at(-1)?.p_body?.endsWith("45 × 12")), JSON.stringify(scheduled.map((x) => x.p_body)));
  check("once the typing settled, not per keystroke", scheduled.length === 2, JSON.stringify(scheduled.map((x) => x.p_body)));
  check("still due when rest ends", Math.abs(scheduled[1].p_seconds - scheduled[0].p_seconds) <= 3, `${scheduled[0].p_seconds} then ${scheduled[1].p_seconds}`);
}, alertsOn);

const OLD_INCLINE = "Incline Barbell / Smith Press";
const inclineHistory = account({ sessions: [[-20, [[25, 10], [25, 8], [25, 7]]], [-13, [[30, 9], [30, 7], [30, 6]]], [-6, [[30, 11], [30, 7], [30, 5]]]]
  .map(([d, sets], i) => workout(`inc${i}`, "push", day(d), { [OLD_INCLINE]: sets })) });
/** Push today, its first lift open; logs set 1 as `w` × `r` and answers "Not now" to rest alerts. */
async function logInclineSet(page, w, r) {
  await page.goto(new URL("#/session/push", page.url()).href);
  await page.getByRole("spinbutton", { name: /^Weight/ }).fill(String(w));
  await page.getByRole("spinbutton", { name: /^Reps/ }).fill(String(r));
  await page.getByRole("button", { name: "Log set" }).click();
  await page.getByRole("button", { name: "Not now" }).click();
}

test("workout: the old incline history reads as Smith, and its history opens half way over the rest timer", async ({ page }) => {
  await logInclineSet(page, 30, 8);
  check("the lift is the Smith press, picked", await page.getByRole("group", { name: "Equipment today" }).getByRole("button", { name: "Smith", pressed: true }).count() === 1);
  check("last time comes from the old name's history", await page.getByRole("button", { name: /^Last time 30 by 7\. Open Incline Smith Press history/ }).count() === 1);
  await page.getByRole("button", { name: "Incline Smith Press history", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Incline Smith Press" });
  await sheet.waitFor();
  check("every past session is in it", await sheet.getByText("3 sessions", { exact: false }).count() === 1);
  check("today's set is the top row", await sheet.getByRole("row", { name: /^Today/ }).getByRole("cell", { name: /^30×8, down/ }).count() === 1);
  check("Barbell has none", await sheet.getByRole("button", { name: "Barbell, 0 sessions" }).count() === 1);
  const half = (await sheet.boundingBox()).height;
  check("it opens half way", half < page.viewportSize().height * 0.7, `height ${half}`);
  check("the rest timer stays on top, in reach", await page.getByRole("button", { name: "Skip", exact: true }).isVisible());
  await page.getByRole("button", { name: "Skip", exact: true }).click({ trial: true }); // not covered by the sheet
  await sheet.getByRole("button", { name: "Show all" }).click();
  await until(async () => (await sheet.boundingBox()).height > half + 100);
  await sheet.getByRole("button", { name: /^Full history/ }).waitFor();
}, inclineHistory);

/* The same press done 1st, last (after a cardio warm-up), and in a workout from before order was saved. */
const PRESS = "Flat DB Press", FLY = "Machine Pec Dec", ROPE = "Tricep Pushdown (Rope)", STAIRS = "Stair Climber (Warm-up)";
const pressDay = (id, d, sets, order) => {
  const w = workout(id, "push", day(d), { [PRESS]: sets, [FLY]: [[100, 10]], [ROPE]: [[50, 10]] });
  return { ...w, sets: { ...w.sets, [STAIRS]: [{ min: 10 }] }, ...(order ? { order: order.map((n, i) => ({ n, at: w.startedAt + i * 6e5 })) } : {}) };
};
const mixedOrder = account({ sessions: [
  pressDay("po1", -21, [[50, 10]], null),
  pressDay("po2", -14, [[70, 10]], [STAIRS, PRESS, FLY, ROPE]),
  pressDay("po3", -7, [[60, 10]], [STAIRS, ROPE, FLY, PRESS]),
] });

test("lift: Early and Late split its history by where it came in the workout", async ({ page }) => {
  await page.goto(new URL(`#/lift/${encodeURIComponent(PRESS)}`, page.url()).href);
  const when = page.getByRole("group", { name: "When you did it in the workout" });
  await when.waitFor();
  const rows = page.locator("a.hist-line");
  check("any time shows every workout", await rows.count() === 3);
  check("the line compares the two", await page.getByText("Best est. max: 93 lb done early, 80 lb done late.").count() === 1, await when.locator("xpath=..").innerText());
  check("the warm-up isn't counted", await rows.filter({ hasText: "1st of 3" }).count() === 1);
  check("no order saved: no place claimed", !/ of 3/.test(await rows.nth(2).innerText()), await rows.nth(2).innerText());
  await when.getByRole("button", { name: "Late, 1 session" }).click();
  check("late shows only the late one", await rows.count() === 1 && /3rd of 3/.test(await rows.innerText()));
  check("and its best", await page.getByRole("region", { name: "Best estimated one-rep max, done late" }).getByText("80", { exact: true }).count() === 1);
  await when.getByRole("button", { name: "Early, 1 session" }).click();
  check("early shows only the early one", await rows.count() === 1 && /1st of 3/.test(await rows.innerText()));
}, mixedOrder);

test("lift: no Early or Late until it's been done both ways", async ({ page }) => {
  await page.goto(new URL(`#/lift/${encodeURIComponent(FLY)}`, page.url()).href);
  await page.locator("a.hist-line").first().waitFor();
  check("nothing to pick", await page.getByRole("group", { name: "When you did it in the workout" }).count() === 0);
}, mixedOrder);

test("workout: the history sheet says where the lift came each time", async ({ page }) => {
  await logInclineSet(page, 30, 8); // something else first, so the press comes 2nd today
  await page.getByRole("button", { name: new RegExp(`^${PRESS}`) }).first().click();
  await page.getByRole("button", { name: `${PRESS} history`, exact: true }).click();
  const sheet = page.getByRole("dialog", { name: PRESS });
  await sheet.waitFor();
  check("today's place so far", await sheet.getByRole("rowheader", { name: /^Today.*2nd$/ }).count() === 1, await sheet.locator("tbody").innerText());
  check("past places", await sheet.getByRole("rowheader", { name: /3rd of 3$/ }).count() === 1 && await sheet.getByRole("rowheader", { name: /1st of 3$/ }).count() === 1);
}, mixedOrder);

test("workout: the lift shows its PR, gold when the numbers entered would beat it", async ({ page }) => {
  await page.goto(new URL("#/session/push", page.url()).href);
  const weight = page.getByRole("spinbutton", { name: /^Weight/ }), reps = page.getByRole("spinbutton", { name: /^Reps/ });
  const pr = page.locator(".ex-spec-row .lift-pr");
  await weight.fill("30");
  await reps.fill("11");
  check("the best set of every workout", (await pr.textContent()) === "PR 30 × 11", await pr.innerText());
  check("matching it isn't beating it", await page.locator(".lift-pr.beats").count() === 0);
  await reps.fill("12");
  check("one more rep turns it gold", await page.locator(".lift-pr.beats").count() === 1);
  check("and says so", await page.getByRole("button", { name: "Incline Smith Press, PR 30 by 11, these numbers would beat it, collapse" }).count() === 1);
  await weight.fill("35");
  await reps.fill("5");
  check("heavier but a lower est. max doesn't", await page.locator(".lift-pr.beats").count() === 0);
  await weight.fill("30");
  await reps.fill("12");
  await page.getByRole("button", { name: "Log set" }).click();
  await page.getByRole("button", { name: "Not now" }).click();
  check("the next set has the new one to beat", await until(async () => (await pr.textContent()) === "PR 30 × 12"), await pr.innerText());
}, inclineHistory);

test("workout: the open lift says each thing once, and the preview keeps the plan", async ({ page }) => {
  await page.goto(new URL("#/preview/push", page.url()).href);
  const card = page.getByRole("region", { name: "Incline Smith Press" });
  await card.waitFor();
  check("preview: sets, range and rest", /4 × 6–10 · 150s rest · PR 30 × 11/.test(await card.locator(".ex-spec").innerText()));
  check("preview: last time beside each set", await card.locator(".pending-row", { hasText: "last time" }).count() === 3, await card.innerText());

  await page.goto(new URL("#/session/push", page.url()).href);
  await page.getByRole("button", { name: "Log set" }).waitFor();
  check("the PR is the lift's, not a set's", await card.locator(".lift-pr").count() === 1 && await card.locator(".active-set .lift-pr").count() === 0);
  check("lifting: no plan line", await card.getByText("150s rest").count() === 0);
  check("the range is under the reps", await card.getByText("reps · aim 6–10").count() === 1);
  check("and read out with them", await page.locator("#r-0").getAttribute("aria-describedby") === "r-0-range");
  check("last time only on the set being entered", await card.getByText(/last time/).count() === 1);
  const cue = card.locator(".ex-cue");
  const whole = "Cue Feel your upper chest lift the bar, not your front delts.";
  check("the cue shows before the first set", await cue.innerText() === whole, await cue.innerText());
  await page.getByRole("button", { name: "Log set" }).click();
  await page.getByRole("button", { name: "Not now" }).click();
  check("and after it, never cut short", await until(async () => await cue.count() === 1) && await cue.innerText() === whole && await cue.evaluate((e) => e.scrollWidth <= e.clientWidth && getComputedStyle(e).textOverflow !== "ellipsis"));
}, inclineHistory);

test("workout: a lift never logged shows no PR", async ({ page }) => {
  await page.goto(new URL("#/session/push", page.url()).href);
  await page.getByRole("button", { name: "Log set" }).waitFor();
  check("no PR", await page.locator(".lift-pr").count() === 0);
});

// An iPhone: no navigator.vibrate, so buzzes are flips of a hidden switch (counted here).
const asIphone = `delete Navigator.prototype.vibrate; window.__ticks = 0;
  const click = HTMLLabelElement.prototype.click;
  HTMLLabelElement.prototype.click = function () { if (this.querySelector("input[switch]")) window.__ticks++; return click.call(this); };`;
test("PR: logging one buzzes on an iPhone and throws gold confetti that never blocks a tap", async ({ page }) => {
  await page.goto(new URL("#/session/push", page.url()).href);
  await page.getByRole("spinbutton", { name: /^Weight/ }).fill("35"); // last best 30 × 11
  await page.getByRole("spinbutton", { name: /^Reps/ }).fill("10");
  await page.getByRole("button", { name: "Log set" }).click();
  check("confetti over the screen", await until(async () => await page.locator("body > canvas").count() === 1));
  check("three buzzes", await until(async () => await page.evaluate(() => window.__ticks) === 3), `${await page.evaluate(() => window.__ticks)}`);
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Not now" }).click(); // through the confetti
  check("taps go through it", await page.getByRole("button", { name: "Not now" }).count() === 0);
  check("gone after a few seconds", await until(async () => await page.locator("body > canvas").count() === 0, 8000));
}, { ...inclineHistory, init: asIphone });

test("workout: Barbell on the card takes the logged set with it and keeps its own history", async ({ page, backend }) => {
  await logInclineSet(page, 30, 8);
  await page.getByRole("group", { name: "Equipment today" }).getByRole("button", { name: "Barbell" }).click();
  await page.getByRole("heading", { name: "Incline Barbell Press" }).or(page.getByText("Incline Barbell Press", { exact: true })).first().waitFor();
  check("barbell has no history to go on", await page.getByText("First time logging this one.", { exact: false }).count() === 1);
  check("the next set starts at the weight just used", await page.getByRole("spinbutton", { name: /^Weight/ }).inputValue() === "30");
  await page.getByRole("button", { name: /^Finish/ }).click();
  check("saved under the barbell press, nothing under the old name or the Smith", await until(async () => {
    const s = (await savedSessions(backend)).find((x) => !x.id.startsWith("inc"));
    return s && JSON.stringify(s.sets["Incline Barbell Press"]) === JSON.stringify([{ w: 30, r: 8, t: s.sets["Incline Barbell Press"]?.[0]?.t }]) && !s.sets["Incline Smith Press"];
  }));
  check("the old name is gone from the account", !backend.tables.storage_kv[0].value.includes(OLD_INCLINE));
}, inclineHistory);

/* Repeated misses on a lift (lib/missRule.js): Smith press stuck at 100 × 9, 8, 8, once a week. */
const stuckAt = (weeks, extra = {}) => account({ sessions: Array.from({ length: weeks }, (_, i) =>
  workout(`st${i}`, "push", day(-7 * (weeks - i)), { "Incline Smith Press": [[100, 9], [100, 8], [100, 8]] })), ...extra });
const weightBox = (page) => page.getByRole("spinbutton", { name: /^Weight/ });
const lighterCard = (page) => page.getByRole("status").filter({ hasText: /Short of the target|down from/ });

test("miss rule: two misses offer a little less, and nothing changes until it's taken", async ({ page, backend }) => {
  await page.goto(new URL("#/preview/push", page.url()).href);
  await page.getByRole("button", { name: "Start lifting" }).waitFor();
  check("a preview only shows the usual target", await lighterCard(page).count() === 0);
  await page.goto(new URL("#/session/push", page.url()).href);
  await page.getByText("Short of the target at 100 lb two workouts in a row. Drop to 95 and build back up?").waitFor();
  check("the usual target stands", await weightBox(page).inputValue() === "100");
  await page.getByRole("button", { name: "Use 95 lb" }).click();
  check("the set takes the lighter weight", await until(async () => await weightBox(page).inputValue() === "95"));
  check("it says what it did", await page.getByText("95 lb today, down from 100.").count() === 1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  check("Undo puts the target back", await until(async () => await weightBox(page).inputValue() === "100"));
  check("and the offer", await page.getByRole("button", { name: "Use 95 lb" }).count() === 1);
  await page.getByRole("button", { name: "Use 95 lb" }).click();
  await page.getByRole("button", { name: "Log set" }).click();
  check("gone once a set is logged", await until(async () => await lighterCard(page).count() === 0));
  check("the next set stays at the lighter weight", await weightBox(page).inputValue() === "95");
  await page.getByRole("button", { name: "Not now" }).click();
  await page.getByRole("button", { name: /^Finish/ }).click();
  check("logged at 95", await until(async () => (await savedSessions(backend)).find((x) => !x.id.startsWith("st"))?.sets["Incline Smith Press"][0].w === 95));
}, stuckAt(3));

test("miss rule: three misses offer about 10% less, kept through leaving and coming back", async ({ page }) => {
  await page.goto(new URL("#/session/push", page.url()).href);
  await page.getByRole("button", { name: "Use 90 lb" }).click();
  await page.waitForTimeout(700); // the draft's autosave
  await page.goto(new URL("#/today", page.url()).href);
  await page.goto(new URL("#/session/push", page.url()).href);
  check("still at 90", await until(async () => await weightBox(page).inputValue() === "90"));
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  check("Undo still works", await until(async () => await weightBox(page).inputValue() === "100"));
}, stuckAt(4));

test("miss rule: one miss offers nothing", async ({ page }) => {
  await page.goto(new URL("#/session/push", page.url()).href);
  await weightBox(page).waitFor();
  check("no offer after one miss", await lighterCard(page).count() === 0);
}, stuckAt(2));

/* A lift never logged opens on a marked guess (lib/startWeight.js). Here only the flat press has history. */
const onlyFlatPress = account({ sessions: [workout("g1", "push", day(-4), { "Flat DB Press": [[60, 10], [60, 9]] })] });
const openShoulders = async (page) => {
  await page.goto(new URL("#/session/shoulders", page.url()).href);
  await page.getByText("is a guess from your Flat DB Press.", { exact: false }).waitFor();
};

test("starting weight: a new lift opens on a marked guess, and Clear empties it", async ({ page }) => {
  await openShoulders(page);
  check("it's filled in", await weightBox(page).inputValue() === "30" && await page.getByRole("spinbutton", { name: /^Reps/ }).inputValue() === "12");
  check("in place of the first-time note", await page.getByText("First time logging this one.", { exact: false }).count() === 0);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  check("Clear empties the set", await until(async () => await weightBox(page).inputValue() === ""));
  check("and the usual note is back", await page.getByText("First time logging this one.", { exact: false }).count() === 1);
}, onlyFlatPress);

test("starting weight: typing over it drops the note; the coach goes by what was lifted", async ({ page, backend }) => {
  await openShoulders(page);
  await page.getByRole("spinbutton", { name: /^Reps/ }).fill("16");
  check("no longer called a guess", await until(async () => await page.getByText("is a guess from", { exact: false }).count() === 0));
  await page.getByRole("button", { name: "Log set" }).click();
  check("too light: the next set goes up", await until(async () => +(await weightBox(page).inputValue()) > 30), await weightBox(page).inputValue());
  check("a guess is never called a missed target", await page.getByText(/short of|past target/).count() === 0);
  await page.getByRole("button", { name: "Not now" }).click();
  await page.getByRole("button", { name: /^Finish/ }).click();
  check("only the logged set is saved", await until(async () => {
    const s = (await savedSessions(backend)).find((x) => x.id !== "g1");
    return s && JSON.stringify(Object.entries(s.sets).map(([n, x]) => [n, x.map((y) => [y.w, y.r])])) === JSON.stringify([["Seated DB Shoulder Press", [[30, 16]]]]);
  }));
}, onlyFlatPress);

/** The account with a workout in progress for `dayKey`, last touched `hoursAgo`, with `done` sets logged. */
function withDraft(dayKey, hoursAgo, done = 2) {
  const seed = account({ sessions: [workout("p1", "push", day(-4), { "Flat DB Press": [[60, 10]] })] });
  const kv = seed.tables.storage_kv[0];
  const rec = JSON.parse(kv.value);
  rec.drafts = { [dayKey]: { date: day(-Math.floor(hoursAgo / 24)), updatedAt: Date.now() - hoursAgo * 3600e3,
    grid: { "Leg Press (Heavy)": Array.from({ length: 4 }, (_, i) => ({ w: "200", r: "10", rir: "", done: i < done })) } } };
  kv.value = JSON.stringify(rec);
  return seed;
}

test("today: a workout left unfinished for days stops leading, and Discard clears it", async ({ page, backend }) => {
  const hero = page.locator(".hero-card");
  await hero.waitFor();
  check("the card is the day up next, not the old workout", await hero.getByRole("link", { name: "Start lifting" }).count() === 1);
  const line = page.locator(".up-next").filter({ hasText: "Legs isn't finished" });
  check("the old workout is a line of its own", await line.getByText("2 sets logged", { exact: false }).count() === 1);
  await line.getByRole("button", { name: "Discard" }).click();
  await page.getByText("Session discarded").waitFor();
  check("gone from the screen", await page.getByText("Legs isn't finished").count() === 0);
  check("gone from the account", await until(async () => !Object.keys(savedState(backend).drafts || {}).length));
}, withDraft("legs", 72));

test("today: a workout in progress leads, with a quiet Discard under Resume", async ({ page, backend }) => {
  const hero = page.locator(".hero-card");
  await hero.getByRole("link", { name: "Resume Legs" }).waitFor();
  await hero.getByRole("button", { name: "Discard" }).click();
  await page.getByText("Session discarded").waitFor();
  await hero.getByRole("link", { name: "Start lifting" }).waitFor();
  check("gone from the account", await until(async () => !Object.keys(savedState(backend).drafts || {}).length));
}, withDraft("legs", 1));

// Ed trains two days and named the other two "." to get past the editor: he takes them out of the
// rotation, they move to their own section, and one comes back with a tap.
test("program: a workout taken out of the rotation moves aside and comes back", async ({ page, backend }) => {
  await page.goto(new URL("#/settings/program", page.url()).href);
  const workouts = page.locator("section", { has: page.getByRole("heading", { name: "Workouts" }) });
  await workouts.getByRole("link", { name: /^Legs/ }).click();
  await page.getByRole("button", { name: "Take Legs out of your rotation" }).click();
  await page.getByRole("button", { name: "Take it out" }).click();
  await page.getByText("Legs taken out of your rotation").waitFor();
  await page.getByRole("button", { name: "Add back to your rotation" }).waitFor();
  check("saved as off", await until(() => savedState(backend).program?.legs?.off === true));

  await page.getByRole("button", { name: "Back", exact: true }).click();
  const offList = page.locator("section", { has: page.getByRole("heading", { name: "Not in your rotation" }) });
  await offList.getByRole("link", { name: /^Legs/ }).waitFor();
  check("gone from the workouts", !(await workouts.getByRole("link", { name: /^Legs/ }).count()));

  await offList.getByRole("link", { name: /^Legs/ }).click();
  await page.getByRole("button", { name: "Add back to your rotation" }).click();
  await page.getByText("Legs is back in your rotation").waitFor();
  check("saved as on", await until(() => !savedState(backend).program?.legs?.off));
});

// Ed's other way out: delete a workout for good. It's listed nowhere after, its slot stays for past
// sessions, and Undo on the toast puts it back as it was.
test("program: a deleted workout is gone from the program, and Undo brings it back", async ({ page, backend }) => {
  await page.goto(new URL("#/settings/program", page.url()).href);
  const workouts = page.locator("section", { has: page.getByRole("heading", { name: "Workouts" }) });
  await workouts.getByRole("link", { name: /^Shoulders/ }).click();
  await page.getByRole("button", { name: "Delete Shoulders" }).click();
  await page.getByRole("button", { name: "Delete workout" }).click();
  await page.getByText("Shoulders deleted").waitFor();
  await page.getByRole("heading", { name: "Program" }).waitFor(); // back on the list
  check("gone from the workouts", !(await workouts.getByRole("link", { name: /^Shoulders/ }).count()));
  check("and not set aside either", !(await page.getByRole("heading", { name: "Not in your rotation" }).count()));
  check("saved: out, no lifts, slot kept", await until(() => { const sh = savedState(backend).program?.shoulders; return sh?.off === true && sh.exercises.length === 0 && sh.name === "Shoulders"; }));

  await page.getByRole("button", { name: "Undo" }).click();
  await workouts.getByRole("link", { name: /^Shoulders/ }).waitFor();
  check("Undo: back with its lifts", await until(() => { const sh = savedState(backend).program?.shoulders; return sh && !sh.off && sh.exercises.length > 0; }));
});

/* The head coach chat (CoachChat). /api/coach answers as api/coach.js does: text/plain, the reply's
   text and then a record per line, each after a \u001E ({"replies": [...]}, {"rewrite": "..."}). */
const said = (reply, ...records) => reply + records.map((r) => `\u001E${JSON.stringify(r)}\n`).join("");
const savedChat = (backend) => backend.tables.coach_messages || [];

/** A test in the head coach chat: `answers` are what /api/coach says next, in turn, and `asked` the
    requests it got. With none queued it says "OK." */
function coachTest(name, fn, seed = {}) {
  const answers = [], asked = [];
  const coach = (url, body) => { asked.push(body); return answers.shift() ?? text(said("OK.")); };
  test(name, (ctx) => fn({ ...ctx, answers, asked }), { ...account({ prefs: SET_UP }), ...seed, api: { "/api/coach": coach } });
}

/** #/coaches with setup done: the chat with Tank, open. Returns the sheet. */
async function openCoachChat(page) {
  await page.goto(new URL("#/coaches", page.url()).href);
  const chat = page.getByRole("dialog");
  await chat.getByRole("textbox", { name: "Your message for Tank" }).waitFor();
  await chat.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished))); // slid all the way in
  // The screen change under it done too: until then the whole page is a picture, and a point on it hits nothing.
  await page.waitForFunction(() => !document.getAnimations().some((a) => a.effect?.pseudoElement?.startsWith("::view-transition")));
  return chat;
}
const starter = (chat, q) => chat.getByRole("group", { name: "Suggested questions" }).getByRole("button", { name: q });

coachTest("coach chat: Try again asks the same question, not a second copy of it", async ({ page, backend, answers, asked }) => {
  const nothing = () => text(said("", { status: "empty" }));
  answers.push(nothing(), nothing(), text(said("Use the rope."))); // an empty reply is asked for again once, on its own
  const chat = await openCoachChat(page);
  const box = chat.getByRole("textbox", { name: "Your message for Tank" });
  await box.fill("Rope or bar?");
  await chat.getByRole("button", { name: "Send" }).click();
  await chat.getByText("Lost my train of thought there.").waitFor();
  await chat.getByRole("button", { name: "Try again" }).click();
  await chat.locator(".bubble.them", { hasText: "Use the rope." }).waitFor();
  check("the question is there once", await chat.locator(".bubble.me", { hasText: "Rope or bar?" }).count() === 1);
  check("and was sent once", asked.length === 3 && asked[2].messages.filter((m) => m.content === "Rope or bar?").length === 1, JSON.stringify(asked.map((x) => x.messages)));
  check("and saved once", await until(async () => savedChat(backend).some((m) => m.content === "Use the rope.")) && savedChat(backend).filter((m) => m.content === "Rope or bar?").length === 1, JSON.stringify(savedChat(backend)));
});

coachTest("coach chat: a starter sends, Tank types, and the answer lands in bold with replies that send", async ({ page, answers, asked }) => {
  let release;
  answers.push(text(said("Strong month. **Bench is up 10 lb** since October.", { replies: ["What about squats?", "Plan my next week"] }), { wait: new Promise((ok) => (release = ok)) }));
  const chat = await openCoachChat(page);
  await starter(chat, "How's my training going?").click();
  await chat.locator(".bubble.me", { hasText: "How's my training going?" }).waitFor();
  const typing = chat.getByRole("img", { name: "Tank is typing" });
  await typing.waitFor();
  await chat.getByRole("button", { name: "Stop the answer" }).waitFor();
  check("asked the head coach the starter", await until(() => asked.length === 1) && asked[0].mode === "head" && asked[0].messages.at(-1).content === "How's my training going?",
    JSON.stringify(asked.map((a) => [a.mode, a.messages.at(-1)])));

  release();
  const answer = chat.locator(".bubble.them", { hasText: "Strong month." });
  await answer.waitFor();
  await typing.waitFor({ state: "detached" });
  check("**bold** shows as bold, without the asterisks", (await answer.locator("strong").allTextContents()).join("|") === "Bench is up 10 lb" && !(await answer.textContent()).includes("*"),
    await answer.innerHTML());
  await chat.getByRole("button", { name: "Send" }).waitFor(); // Stop is Send again

  const quick = chat.getByRole("group", { name: "Quick replies" });
  check("the coach's replies are the chips", (await quick.getByRole("button").allTextContents()).join("|") === "What about squats?|Plan my next week",
    (await quick.getByRole("button").allTextContents()).join("|"));
  answers.push(text(said("Squats are steady at 225.")));
  await quick.getByRole("button", { name: "What about squats?" }).click();
  await chat.locator(".bubble.me", { hasText: "What about squats?" }).waitFor();
  await chat.locator(".bubble.them", { hasText: "Squats are steady at 225." }).waitFor();
  const sent = asked[1]?.messages || [];
  check("the chip was sent, after the conversation so far", sent.at(-1)?.content === "What about squats?" && sent.some((m) => m.role === "assistant" && m.content.includes("Bench is up 10 lb")),
    JSON.stringify(sent));
});

coachTest("coach chat: a rewrite record replaces what streamed in", async ({ page, backend, answers }) => {
  const reply = streaming("Bench went up 10 lb. Let me check your squats.");
  answers.push(reply.answer);
  const chat = await openCoachChat(page);
  await starter(chat, "How's my training going?").click();
  const bubble = chat.locator(".bubble.them").last();
  await chat.locator(".bubble.them", { hasText: "Let me check your squats." }).waitFor();
  check("still answering while it streams", await chat.getByRole("button", { name: "Stop the answer" }).isVisible());

  const final = "Bench went up 10 lb, and squats are up 15 lb since last month.";
  reply.end(said("", { rewrite: final }));
  await chat.getByRole("button", { name: "Send" }).waitFor();
  check("the bubble reads as the rewrite, and only that", (await bubble.textContent()) === final, await bubble.textContent());
  check("the rewrite is what's saved", await until(() => savedChat(backend).some((r) => r.role === "assistant" && r.content === final)),
    JSON.stringify(savedChat(backend).map((r) => r.content)));
});

coachTest("coach chat: Stop keeps what came in so far, and with nothing in yet, takes the empty bubble away", async ({ page, backend, answers }) => {
  // Part of an answer in, the rest still coming: Stop keeps the part.
  const reply = streaming("Rest 2 to 3 minutes between");
  answers.push(reply.answer);
  const chat = await openCoachChat(page);
  await starter(chat, "How's my training going?").click();
  await chat.locator(".bubble.them", { hasText: "Rest 2 to 3 minutes between" }).waitFor();
  await chat.getByRole("button", { name: "Stop the answer" }).click();
  await chat.getByRole("button", { name: "Send" }).waitFor();
  const kept = chat.locator(".bubble.them").last();
  check("what came in stays as the answer", (await kept.textContent()) === "Rest 2 to 3 minutes between", await kept.textContent());
  check("no typing dots left", !(await chat.getByRole("img", { name: "Tank is typing" }).count()));
  check("the answer stopped coming", await until(() => reply.closed()));
  check("and what was kept is saved", await until(() => savedChat(backend).some((r) => r.role === "assistant" && r.content === "Rest 2 to 3 minutes between")),
    JSON.stringify(savedChat(backend).map((r) => r.content)));

  // Nothing in yet (the answer never comes): Stop takes the typing bubble away, the question stays.
  answers.push(text("", { wait: new Promise(() => {}) }));
  const bubbles = chat.locator(".bubble");
  const before = await bubbles.count();
  await chat.getByRole("textbox", { name: "Your message for Tank" }).fill("And my squats?");
  await chat.getByRole("button", { name: "Send" }).click();
  await chat.getByRole("img", { name: "Tank is typing" }).waitFor();
  check("the question and a typing bubble", await bubbles.count() === before + 2, String(await bubbles.count()));
  await chat.getByRole("button", { name: "Stop the answer" }).click();
  await chat.getByRole("img", { name: "Tank is typing" }).waitFor({ state: "detached" });
  check("the empty bubble is gone, the question stays", await bubbles.count() === before + 1 && (await bubbles.last().textContent()) === "And my squats?",
    (await bubbles.allTextContents()).join(" | "));
  check("nothing saved for the stopped answer", savedChat(backend).filter((r) => r.role === "assistant").length === 2, // the hello, and the kept part
    JSON.stringify(savedChat(backend).map((r) => [r.role, r.content])));
});

/* The keyboard comes up over the conversation, as in Claude and Messages: the conversation doesn't move,
   the message box rides up on the keyboard, and what it covers is a scroll away. Today's chat, long
   enough to scroll, so it opens on its newest message. */
const longChat = Array.from({ length: 16 }, (_, i) => {
  const at = new Date(Date.now() - (40 - i) * 60000).toISOString();
  return { id: `44444444-4444-4444-8444-0000000000${String(i).padStart(2, "0")}`, user_id: USER.id, coach: "tank", role: i % 2 ? "user" : "assistant",
    content: i % 2 ? `Question ${i} about my training this week?` : `Answer ${i}: keep the reps clean and add weight when the last set feels easy.`, meta: { chat: "chat-today" }, created_at: at, updated_at: at };
});
coachTest("coach chat: the keyboard comes up over the conversation without moving it", async ({ page, context }) => {
  await fakeKeyboard(page, context);
  await page.waitForLoadState("networkidle"); // today's chat loaded, so the chat opens on it rather than a new one
  const chat = await openCoachChat(page);
  await chat.getByText(/^Answer 14:/).waitFor();
  const tops = () => page.evaluate(() => [...document.querySelectorAll(".sheet-convo .bubble")].map((b) => Math.round(b.getBoundingClientRect().top)));
  const box = () => page.evaluate(() => Math.round(document.querySelector(".sheet-convo .chat-input").getBoundingClientRect().bottom));
  const before = await tops(), sheetTop = await page.evaluate(() => Math.round(document.querySelector(".sheet-convo").getBoundingClientRect().top));
  const full = await page.evaluate(() => innerHeight);

  await chat.getByRole("textbox", { name: "Your message for Tank" }).tap();
  await page.evaluate(() => window.__kb(300));
  await page.waitForTimeout(450); // the box's ride up on the keyboard's curve
  check("not one message moved", JSON.stringify(await tops()) === JSON.stringify(before), `${before} → ${await tops()}`);
  check("the sheet stayed where it was", await page.evaluate(() => Math.round(document.querySelector(".sheet-convo").getBoundingClientRect().top)) === sheetTop);
  const onKb = await box();
  const gap = full - 300 - onKb;
  check("the message box sits just above the keyboard", gap >= 4 && gap <= 16, `box bottom ${onKb}, keyboard top ${full - 300}`);

  // What the keyboard covers scrolls up above the box.
  await page.evaluate(() => { const l = document.querySelector(".sheet-convo .chat-list"); l.scrollTop = l.scrollHeight; });
  const last = await page.evaluate(() => Math.round(document.querySelector(".sheet-convo .bubble:last-of-type").getBoundingClientRect().bottom));
  check("the newest message can come up above the box", last <= onKb - 50, `message bottom ${last}, box bottom ${onKb}`);

  // Gone: the box goes back down with it.
  await page.evaluate(() => document.activeElement.blur());
  await page.evaluate(() => window.__kb(0));
  await page.waitForTimeout(450);
  check("the box is back at the bottom", (await box()) > full - 120, String(await box()));
}, { tables: { ...account({ prefs: SET_UP }).tables, coach_messages: longChat } });

/* Yesterday's chat with Tank: two from Tank, two from the lifter, one from Tank. */
const yesterday = (sec) => new Date(`${day(-1)}T18:00:${String(sec).padStart(2, "0")}`).toISOString();
const oldChat = [["assistant", "Ready for legs?"], ["assistant", "Squats first today."], ["user", "My knee's a bit sore."], ["user", "Should I swap anything?"], ["assistant", "Swap squats for leg press today."]]
  .map(([role, content], i) => ({ id: `33333333-3333-4333-8333-00000000000${i}`, user_id: USER.id, coach: "tank", role, content, meta: { chat: "chat-yesterday" }, created_at: yesterday(i * 5), updated_at: yesterday(i * 5) }));
const withOldChat = { tables: { ...account({ prefs: SET_UP }).tables, coach_messages: oldChat } };

coachTest("coach chat: past chats and back, bubbles grouped by speaker, and New chat starts over", async ({ page }) => {
  const chat = await openCoachChat(page);
  // Yesterday's chat went quiet, so this is a new one: the hello and the starters.
  await starter(chat, "How's my training going?").waitFor();
  check("nothing to start over yet", await chat.getByRole("button", { name: "New chat" }).isDisabled());

  await chat.getByRole("button", { name: "Past chats" }).click();
  const row = chat.getByRole("button", { name: /My knee's a bit sore\./ });
  await row.waitFor();
  check("the past chat says when and how long", /Yesterday.*5 messages/.test(await row.textContent()), await row.textContent());
  await chat.getByRole("button", { name: "Back to the chat" }).click();
  await starter(chat, "How's my training going?").waitFor();

  await chat.getByRole("button", { name: "Past chats" }).click();
  await row.click();
  const bubbles = chat.locator(".bubble");
  await bubbles.filter({ hasText: "Swap squats for leg press today." }).waitFor();
  const shape = await bubbles.evaluateAll((els) => els.map((el) => ["me", "them", "first", "tail"].filter((c) => el.classList.contains(c)).join(" ")));
  check("grouped by speaker, the tail on the last of each run",
    shape.join(" | ") === "them first | them tail | me first | me tail | them first tail", shape.join(" | "));
  check("a time where it starts", (await chat.locator(".chat-stamp").allTextContents()).length === 1 && (await chat.locator(".chat-stamp").textContent()).startsWith("Yesterday"));

  await chat.getByRole("button", { name: "New chat" }).click();
  await starter(chat, "How's my training going?").waitFor();
  check("a new chat holds just the hello", await bubbles.count() === 1 && !(await bubbles.filter({ hasText: "leg press" }).count()), (await bubbles.allTextContents()).join(" | "));
}, withOldChat);

/** A finger pulling straight down from (x, from) to (x, to). */
async function pull(page, context, { x, from, to, steps = 10, ms = 16 }) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: from + ((to - from) * i) / steps }] });
    await page.waitForTimeout(ms);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

coachTest("coach chat: a pull down on the header strip, off its buttons, closes it; one on the conversation doesn't", async ({ page, context }) => {
  const chat = await openCoachChat(page);
  // Beside the coach's name, under Past chats: none of the header's buttons, over the top of the conversation.
  const spot = await page.evaluate(() => {
    const head = document.querySelector(".sheet-convo .sheet-head").getBoundingClientRect();
    const past = document.querySelector("[aria-label='Past chats']").getBoundingClientRect();
    const who = document.querySelector(".convo-who").getBoundingClientRect();
    const x = Math.round((past.left + who.left) / 2), y = Math.round(past.bottom + (head.bottom - past.bottom) / 2);
    const at = document.elementFromPoint(x, y);
    return { x, y, strip: !!at?.closest(".sheet-head") && !at.closest("button, .convo-who"), at: at?.className };
  });
  check("the spot is the bare header strip", spot.strip, JSON.stringify(spot));

  // On the conversation (the hello), a pull is the conversation's own: the chat stays open.
  const hello = await chat.locator(".bubble.them").first().boundingBox();
  await pull(page, context, { x: hello.x + 20, from: hello.y + hello.height / 2, to: hello.y + 320 });
  check("a pull on the conversation leaves it open", await chat.isVisible() && /#\/coaches/.test(page.url()), page.url());

  await pull(page, context, { x: spot.x, from: spot.y, to: spot.y + 320 });
  await page.waitForURL(/#\/today/);
  await chat.getByRole("textbox", { name: "Your message for Tank" }).waitFor({ state: "detached" });
});

// A workout name needs a letter or number: "." read as a blank everywhere (Ed used it to hide two
// workouts). Save waits, and a line under the field says why, in both rename sheets.
test("program: a name with no letter or number (\".\") can't be saved, and says why", async ({ page, backend }) => {
  await page.goto(new URL("#/settings/program/push", page.url()).href);
  await page.getByRole("button", { name: "Rename Push" }).click();
  const field = page.getByRole("textbox", { name: "Workout name" });
  const save = page.getByRole("button", { name: "Save name" });
  await field.fill(".");
  await page.getByText("A name needs at least one letter or number.").waitFor();
  check("Save waits", await save.isDisabled());
  await field.press("Enter");
  check("Enter doesn't save it either", await field.isVisible() && await page.getByRole("heading", { name: "Push", exact: true }).count() === 1);
  await field.fill("Chest");
  check("the line clears with a real name", (await page.locator("#rename-day-note").innerText()) === "");
  await save.click();
  await page.getByRole("heading", { name: "Chest", exact: true }).waitFor();
  check("saved", await until(() => savedState(backend).program?.push?.name === "Chest"));

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: /^Rename workouts/ }).click();
  const pull = page.locator('.rename-field[data-day="pull"]');
  await pull.locator("input").fill("—");
  await pull.getByText("A name needs at least one letter or number.").waitFor();
  check("Save names waits", await page.getByRole("button", { name: "Save names" }).isDisabled());
  await pull.locator("input").fill("");
  check("blank keeps the old name, so it can save", await page.getByRole("button", { name: "Save names" }).isEnabled());
});

/** Ed's account: legs and shoulders emptied, named "." and deleted, with a legs session logged on the "." day. */
const { PROGRAM: BUILT_IN } = await import("../src/data/program.js");
function edAccount() {
  const seed = account({ sessions: [
    workout("ed1", "push", day(-6), { "Flat DB Press": [[60, 10]] }),
    workout("ed2", "pull", day(-5), { "Lat Pulldown (Wide Grip)": [[140, 10]] }),
    workout("ed3", "legs", day(-4), { "Leg Press (Heavy)": [[200, 10]] }),
  ] });
  const kv = seed.tables.storage_kv[0];
  const rec = JSON.parse(kv.value);
  rec.program = { ...BUILT_IN, legs: { ...BUILT_IN.legs, name: ".", off: true, exercises: [] }, shoulders: { ...BUILT_IN.shoulders, name: ".", off: true, exercises: [] } };
  kv.value = JSON.stringify(rec);
  return seed;
}

// The session on Ed's "." legs day reads as Legs in his history, not ".".
test("history: a session on a workout named \".\" shows the slot's own name", async ({ page }) => {
  await page.goto(new URL("#/progress/workouts", page.url()).href);
  await page.getByRole("button", { name: /^Legs workout on/ }).waitFor();
  check("no workout called \".\"", !(await page.getByRole("button", { name: /^\. workout on/ }).count()));
}, edAccount());

// Adding a workout: named with the same rule, it never takes a slot with past sessions (Ed's legs, which
// would rename that history), opens in its editor, and stays off Today until it has a lift.
test("program: a new workout skips a slot with past sessions, opens in its editor, and waits for a lift", async ({ page, backend }) => {
  await page.goto(new URL("#/settings/program", page.url()).href);
  await page.getByRole("button", { name: /^Add a workout/ }).click();
  const field = page.getByRole("textbox", { name: "Workout name" });
  const add = page.getByRole("button", { name: "Add workout" });
  check("nothing typed: Add waits", await add.isDisabled());
  await field.fill(".");
  await page.getByText("A name needs at least one letter or number.").waitFor();
  check("a junk name waits", await add.isDisabled());
  await field.fill("push");
  await page.getByText("You already have a workout called Push.").waitFor();
  check("a name in use waits", await add.isDisabled());
  await field.fill("Arms");
  await add.click();
  await page.getByText("Arms added to your rotation").waitFor();
  await page.getByRole("heading", { name: "Arms", exact: true }).waitFor();
  check("in its editor, on the free slot", page.url().endsWith("#/settings/program/shoulders"), page.url());
  await page.getByText("No lifts yet. Arms comes up on Today once it has one.").waitFor();
  check("saved: in the rotation, no lifts", await until(() => { const sh = savedState(backend).program?.shoulders; return sh?.name === "Arms" && !sh.off && sh.exercises.length === 0; }));
  const legs = savedState(backend).program.legs;
  check("Ed's legs slot, with its session, is untouched", legs.name === "." && legs.off === true && legs.exercises.length === 0, JSON.stringify(legs));

  await page.goto(new URL("#/today", page.url()).href);
  const hero = page.locator(".hero-card");
  await hero.waitFor();
  check("empty, it isn't up next", !(await hero.getByText("Arms").count()), await hero.innerText());
  await hero.getByRole("button", { name: "Change" }).click();
  const row = page.getByRole("menu", { name: "Train something else" }).locator('.menu-item[data-day="shoulders"]');
  await row.waitFor();
  check("in Change, it asks for lifts instead of opening empty", (await row.innerText()).includes("No lifts yet · Add some"), await row.innerText());
  await row.click();
  await page.getByRole("heading", { name: "Arms", exact: true }).waitFor();
  check("tapping it opens its editor", page.url().endsWith("#/settings/program/shoulders"), page.url());

  await page.goto(new URL("#/settings/program/shoulders", page.url()).href);
  await page.getByRole("button", { name: "Add a lift" }).click();
  await page.getByPlaceholder("Search or describe a lift").fill("Barbell Curl");
  await page.locator(".lib-row", { hasText: "Barbell Curl" }).first().click();
  await page.getByText("Barbell Curl added to Arms").waitFor();
  check("saved with its lift and a detail to match", await until(() => { const sh = savedState(backend).program?.shoulders; return sh?.exercises.length === 1 && sh.detail !== "No lifts yet"; }));

  await page.goto(new URL("#/today", page.url()).href);
  await hero.getByText("Arms", { exact: true }).waitFor(); // never done, so it's up next now
}, edAccount());

/* What GymBuddy knows: the head coach's notes and what the app works out from the log, in one list. */
const knowsSeed = (() => {
  const sessions = [];
  const lifts = {
    push: (late) => ({ "Incline Smith Press": [[30, 8]], "Flat DB Press": [[35, 10]], "Machine Pec Dec": [[60, 10]], "Tricep Pushdown (Rope)": [[65, 12]], [late ? "Skull Crushers" : "Overhead Tricep Extension"]: [[30, 12]] }),
    shoulders: () => ({ "Seated DB Shoulder Press": [[30, 10]], "Lateral Raise (Cable)": [[15, 12]] }),
    legs: () => ({ "Leg Press (Heavy)": [[200, 10]], "Leg Curl": [[90, 12]] }),
    pull: () => ({ "Lat Pulldown (Wide Grip)": [[120, 10]], "Face Pulls": [[55, 15]] }),
  };
  const byWeekday = { 1: "push", 3: "shoulders", 5: "legs", 6: "pull" }; // Mon, Wed, Fri, Sat
  for (let i = 41; i >= 1; i--) {
    const date = day(-i), key = byWeekday[new Date(date + "T12:00:00").getDay()];
    if (key) sessions.push(workout(`k${i}`, key, date, lifts[key](key === "push" && i <= 14)));
  }
  const seed = account({ sessions, entries: [entry("Toast", "breakfast", -2), entry("Toast", "breakfast", -9), entry("Toast", "breakfast", -16)],
    prefs: { knows: { declined: [{ text: "Push: replace Flat DB Press with Dips (Chest Lean)", at: day(-3) }] } } });
  seed.tables.coach_memory = [{ user_id: "00000000-0000-4000-8000-0000000000e2", notes: ["Left knee hurts on deep lunges"], updated_at: "2026-11-01T15:00:00Z" }];
  return seed;
})();
test("settings: Coach Memory lists chat notes and what it spotted in the log, and forgets one", async ({ page, backend }) => {
  await page.goto(new URL("#/settings", page.url()).href);
  const row = page.getByRole("button", { name: /^Coach Memory/ });
  await row.waitFor();
  check("the row counts both", await until(async () => /1 from your chats · 4 from your log/.test(await row.innerText())), await row.innerText());
  await row.click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("heading", { name: "Coach Memory" }).waitFor();
  const text = await sheet.innerText();
  check("the chat note", text.includes("Left knee hurts on deep lunges"));
  check("the real schedule", /Usually trains Mon \(Push\), Wed \(Shoulders\), Fri \(Legs\) and Sat \(Pull\)/.test(text), text);
  check("the food habit", /Logs food about 1 day a week, often only part of the day/.test(text), text);
  check("the coach's hint isn't shown", !/undereating/.test(text), text);
  check("the swap", /In Push, does Skull Crushers instead of Overhead Tricep Extension/.test(text), text);
  check("the change they said no to", /Said no to: Push: replace Flat DB Press with Dips/.test(text), text);
  check("says where each came from", (text.match(/From your log/g) || []).length === 4, text);
  if (process.env.KNOWS_SHOT) { await page.waitForTimeout(800); await sheet.screenshot({ path: process.env.KNOWS_SHOT }); }
  await sheet.getByRole("button", { name: /^Forget: Usually trains/ }).click();
  await page.getByText("Hidden for 60 days").waitFor();
  check("gone from the list", !(await sheet.innerText()).includes("Usually trains"));
  check("kept out on the account", await until(() => !!savedState(backend).prefs?.knows?.hidden?.schedule), JSON.stringify(savedState(backend).prefs?.knows));
}, knowsSeed);

/* Add food: snap/pick a meal photo, add an optional note, verify multimodal payload & follow-up, and log. */
coachTest("add food: a meal photo is prepped, sent to the coach with its note, refined, and logged", async ({ page, backend, answers, asked }) => {
  const bowl = (oz) => ({
    name: "Chicken Rice Bowl",
    items: [
      { food: "Grilled chicken breast", amount: `~${oz} oz cooked`, grams: oz * 28, kcal: oz * 46, protein: oz * 8.8, carbs: 0, fat: oz * 1, alcohol: 0, estimated: true },
      { food: "White rice", amount: "~1 cup cooked", grams: 160, kcal: 205, protein: 4, carbs: 45, fat: 0.4, alcohol: 0, estimated: true },
    ],
  });
  answers.push(
    text(said("Looks like grilled chicken and white rice.", { meal: bowl(6) })),
    text(said("Bumped the chicken up to 8 oz.", { meal: bowl(8) })),
  );

  await openAddFood(page, "Lunch");
  const dialog = page.getByRole("dialog");
  // A real 1x1 PNG buffer uploaded through the hidden file input (same path as camera/photo picker).
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await dialog.locator('input[type="file"]').setInputFiles({ name: "lunch.png", mimeType: "image/png", buffer: png });

  await dialog.getByText("Photo ready").waitFor();
  await dialog.getByRole("button", { name: /2nd photo/ }).waitFor();
  await dialog.getByLabel("Optional note about the meal").fill("double chicken, light oil");
  await dialog.getByRole("button", { name: "Ask Tank" }).click();

  await dialog.getByRole("group", { name: /Chicken Rice Bowl:/ }).waitFor();
  check("coach received mode food + JPEG data URL + note",
    asked.length === 1 && asked[0].mode === "food" && asked[0].messages[0].content === "double chicken, light oil"
    && /^data:image\/jpeg;base64,/.test(asked[0].messages[0].images?.[0] || ""),
    JSON.stringify({ mode: asked[0]?.mode, msg: asked[0]?.messages?.[0]?.content, img: asked[0]?.messages?.[0]?.images?.[0]?.slice(0, 32) }));
  check("answer card shows photo thumbnail", await dialog.locator(".meal-photos img").count() === 1);

  // Follow-up correction keeps the meal photo attached on the first turn.
  await dialog.getByRole("button", { name: "Bigger portion" }).click();
  await dialog.getByText("Bumped the chicken up to 8 oz.").waitFor();
  check("follow-up still sends the photo on turn 1",
    asked.length === 2 && /^data:image\/jpeg;base64,/.test(asked[1].messages[0].images?.[0] || "") && asked[1].messages.at(-1).content === "Bigger portion");

  await dialog.getByRole("button", { name: "Add to Lunch" }).click();
  await dialog.waitFor({ state: "detached" });
  for (let i = 0; i < 20 && !backend.tables.food_entries.length; i++) await page.waitForTimeout(100);
  const logged = backend.tables.food_entries[0];
  check("photo meal saved to lunch", logged && logged.meal === "lunch" && logged.name === "Chicken Rice Bowl" && logged.source === "ai", JSON.stringify(logged));
});

/* Progress: live weekly sets per muscle, tap-to-expand lift breakdown, and stepping back a week. */
test("progress: Sets per muscle shows this week's working sets, expands to lifts, and steps to last week", async ({ page }) => {
  await page.goto(new URL("#/progress", page.url()).href);
  const card = page.getByRole("region", { name: "Sets per muscle this week" });
  await card.waitFor();
  check("starts on This week", (await card.innerText()).includes("This week"));

  const chestBtn = card.getByRole("button", { name: /^Chest:/ });
  await chestBtn.waitFor();
  check("shows this week's chest sets", /Chest: 7 sets/.test(await chestBtn.getAttribute("aria-label") || ""));
  await chestBtn.click();
  await card.getByRole("link", { name: /Incline Smith Press/ }).waitFor();
  check("shows 4-week avg when expanded", (await card.innerText()).includes("4-wk avg 6"));

  await card.getByRole("button", { name: "Previous week" }).click();
  await card.getByText("Last week").waitFor();
  check("last week chest sets shown", /Chest: 6 sets/.test(await card.getByRole("button", { name: /^Chest:/ }).getAttribute("aria-label") || ""));
}, account({
  sessions: [
    workout("w-prev", "push", day(-7), {
      "Incline Smith Press": [[150, 8], [150, 8], [150, 7]],
      "Flat DB Press": [[65, 10], [65, 9], [65, 9]],
    }),
    workout("w-now", "push", day(0), {
      "Incline Smith Press": [[155, 8], [155, 8], [155, 8], [155, 7]],
      "Flat DB Press": [[70, 10], [70, 10], [70, 9]],
      "Tricep Pushdown (Rope)": [[55, 12], [55, 12], [55, 11]],
    }),
  ],
}));

/* Progress photos: private cloud upload, auto-stamped weight, Side-by-Side + Slider compare, and two-tap delete. */
test("progress: with no photos yet, the card's words and its button both fit", async ({ page }) => {
  await page.goto(new URL("#/progress/trends", page.url()).href);
  const card = page.locator(".photos-empty");
  await card.waitFor();
  const [box, copy, btn] = await Promise.all([card, card.locator(".photos-empty-copy"), card.getByRole("button", { name: "Add photo" })].map((x) => x.boundingBox()));
  check("the button stays inside the card", btn.x + btn.width <= box.x + box.width, JSON.stringify({ box, btn }));
  check("and off the words", copy.x + copy.width <= btn.x && copy.width > btn.width, JSON.stringify({ copy, btn }));
}, account({ sessions: [workout("w1", "push", day(-2), { "Flat DB Press": [[60, 10]] })] }));

test("progress: private cloud progress photos upload, compare side-by-side & slider, and delete cleanly", async ({ page, backend }) => {
  await page.goto(new URL("#/progress", page.url()).href);
  const section = page.getByRole("region", { name: "Progress photos" });
  await section.waitFor();

  // Seeded with one earlier Front photo (8 weeks ago at 188.4 lb); upload today's Front photo.
  await section.getByRole("button", { name: "Add photo" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Progress photos" }).waitFor();

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await dialog.locator('input[type="file"]').setInputFiles({ name: "front.png", mimeType: "image/png", buffer: png });
  await dialog.getByText("New progress photo").waitFor();
  // Auto-filled from today's weigh-in (182.2 lb).
  const weightInput = dialog.getByLabel("Weight (lb)");
  check("weight auto-filled from closest weigh-in", await weightInput.inputValue() === "182.2", await weightInput.inputValue());
  await dialog.getByLabel("Note (optional)").fill("Morning, fasted");
  await dialog.getByRole("button", { name: "Save privately" }).click();

  await dialog.getByRole("tab", { name: "Gallery (2)" }).waitFor();
  check("uploaded binary to user-scoped private bucket", Object.keys(backend.tables.__storage || {}).some((k) => k.startsWith(`progress-photos/${USER.id}/`) && k.endsWith(".jpg")));
  check("saved metadata row with note and weight", backend.tables.progress_photos.some((r) => r.note === "Morning, fasted" && r.weight_lb === 182.2));

  // Switch to Compare: shows 8 weeks apart · −6.2 lb in Side-by-Side and Slider modes.
  await dialog.getByRole("tab", { name: "Compare" }).click();
  await dialog.getByLabel("Side by side comparison").waitFor();
  check("compare banner shows span and weight delta", (await dialog.locator(".compare-delta").innerText()).includes("8 weeks apart · −6.2 lb"), await dialog.locator(".compare-delta").innerText());

  await dialog.getByRole("button", { name: "Slider" }).click();
  await dialog.getByLabel("Interactive comparison slider").waitFor();
  await dialog.getByRole("slider", { name: "Slide between before and after photos" }).fill("72");

  // Go back to Gallery, open detail on newest photo, and delete with two-tap confirm.
  await dialog.getByRole("tab", { name: "Gallery (2)" }).click();
  await dialog.locator(".photos-tile").first().click();
  await dialog.getByText("Morning, fasted").waitFor();
  await dialog.getByRole("button", { name: "Delete photo" }).click();
  await dialog.getByRole("button", { name: "Tap again to delete permanently" }).click();
  await dialog.getByRole("tab", { name: "Gallery (1)" }).waitFor();
  check("deleted photo row from database", backend.tables.progress_photos.length === 1);
}, (() => {
  const seed = account({ weighins: [{ date: day(-56), bw: 188.4 }, { date: day(0), bw: 182.2 }] });
  seed.tables.progress_photos = [{
    id: "00000000-0000-4000-8000-0000000000a1",
    user_id: USER.id,
    date: day(-56),
    pose: "front",
    storage_path: `${USER.id}/earlier.jpg`,
    weight_lb: 188.4,
    note: "Cut start",
    created_at: `${day(-56)}T08:00:00Z`,
  }];
  return seed;
})());

/* Opening on the phone's saved copy (lib/store.js loadLocal): the sign-in's hour is up and the signal is bad. */
const saved = (seed) => JSON.parse(seed.tables.storage_kv[0].value);
/** `seed` on a phone that has its copy (as `local`: { data, dirty, base }) while renewing the sign-in answers `token`. */
const phoneCopy = (seed, local, token, extra = {}) => ({ ...seed, expired: true, token, localStorage: { [`ironlog-v2:${USER.id}`]: { savedAt: 1, dirty: false, stamp: "2026-10-01T15:00:00Z", ...local }, ...extra } });
const lateToken = () => { let go; const held = new Promise((ok) => { go = ok; }); return { answer: () => held, go }; };
const OPEN_BASE = account({ sessions: [workout("w1", "push", day(-3), { "Bench Press": [[135, 8]] })] });
const moved = () => { // another device has since logged a workout and changed a setting
  const s = account({ sessions: [workout("w2", "pull", day(-1), { "Barbell Row": [[115, 8]] }), workout("w1", "push", day(-3), { "Bench Press": [[135, 8]] })], prefs: { headCoach: "brick" } });
  s.tables.storage_kv[0].updated_at = "2026-10-02T15:00:00Z";
  return s;
};

const stall = lateToken();
test("launch: opens on the phone's copy while the sign-in is still being renewed, then catches up", async ({ page, backend }) => {
  await page.locator(".tabbar, nav").first().waitFor();
  check("open before the account answered", !backend.requests.some((r) => r.path.startsWith("/rest/")));
  // An edit made before anything has synced.
  await page.goto(new URL("#/settings", page.url()).href);
  await page.getByRole("switch", { name: /Dark Mode/ }).click();
  stall.go(200);
  check("the edit reaches the account", await until(() => savedState(backend).prefs?.theme === "light"), JSON.stringify(savedState(backend).prefs));
  const s = savedState(backend);
  check("the other device's workout is kept", s.sessions.map((x) => x.id).sort().join() === "w1,w2", JSON.stringify(s.sessions.map((x) => x.id)));
  check("the other device's setting is kept", s.prefs.headCoach === "brick", s.prefs.headCoach);
}, phoneCopy(moved(), { data: saved(OPEN_BASE) }, stall.answer));

test("launch: nothing changed since, so the record isn't downloaded or saved again", async ({ page, backend }) => {
  await page.locator(".tabbar, nav").first().waitFor();
  const kv = () => backend.requests.filter((r) => r.path.endsWith("/storage_kv") && /ironlog-v2/.test(r.search + JSON.stringify(r.body || "")));
  check("asks when it was last written", await until(() => kv().length > 0));
  await page.waitForTimeout(500);
  check("and that's all", kv().every((r) => r.method === "GET" && !/select=value/.test(r.search)), kv().map((r) => r.method + r.search).join("\n"));
}, phoneCopy(OPEN_BASE, { data: saved(OPEN_BASE) }, null));

test("launch: edits left unsent when the app was closed don't undo what another device did", async ({ page, backend }) => {
  const s = () => savedState(backend);
  check("the edit reaches the account", await until(() => s().prefs?.sound === false), JSON.stringify(s().prefs));
  check("the other device's workout and setting are kept", s().sessions.length === 2 && s().prefs.headCoach === "brick", JSON.stringify(s().prefs));
}, phoneCopy(moved(), { data: { ...saved(OPEN_BASE), prefs: { ...saved(OPEN_BASE).prefs, headCoach: "tank", sound: false } }, base: { ...saved(OPEN_BASE), prefs: { ...saved(OPEN_BASE).prefs, headCoach: "tank" } }, dirty: true }, null));

let signal = "abort";
const kept = entry("Turkey Chili", "lunch", 0);
test("launch: no signal and an expired sign-in still open the app, with the food log and queued deletes intact", async ({ page, backend }) => {
  await page.locator(".tabbar, nav").first().waitFor();
  await page.goto(new URL("#/nutrition", page.url()).href);
  await page.getByText("Turkey Chili").first().waitFor();
  await page.clock.runFor(45_000); // past supabase-js's own retries
  await page.waitForTimeout(300);
  check("still in the app, not sent to sign in", !(await page.locator("#auth-email").count()));
  check("the food is still there", await page.getByText("Turkey Chili").first().isVisible());
  check("no data was asked for without a sign-in", !backend.requests.some((r) => r.path.startsWith("/rest/")), JSON.stringify(backend.requests));
  const food = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), `ironlog-food:${USER.id}`);
  check("the queued delete is still queued", food.outbox.length === 1, JSON.stringify(food.outbox));
  signal = 200;
  await page.clock.runFor(120_000);
  check("sent once the signal is back", await until(() => !backend.tables.food_entries.some((e) => e.name === "Old Snack")), JSON.stringify(backend.tables.food_entries.map((e) => e.name)));
}, (() => {
  const gone = entry("Old Snack", "snacks", 0);
  const seed = account({ entries: [kept, gone] });
  return { ...phoneCopy(seed, { data: saved(seed) }, async () => signal, { [`ironlog-food:${USER.id}`]: { entries: { [kept.id]: kept }, foods: {}, outbox: [{ table: "food_entries", op: "delete", id: gone.id }], history: null } }), ticking: true, errorsOk: /Failed to load resource/ };
})());

test("launch: a sign-in the server turns down goes to the sign-in screen", async ({ page }) => {
  await page.locator("#auth-email").waitFor();
}, { ...phoneCopy(OPEN_BASE, { data: saved(OPEN_BASE) }, async () => 400), errorsOk: /Failed to load resource|Invalid Refresh Token/ });

const run = tests.filter((t) => !only || t.name.includes(only));
const app = await startApp();
const browser = await launch();
let failed = 0;
for (const t of run) {
  const seen = [];
  const { page, backend, errors, context } = await openApp(browser, app.url, { ...t.seed, api: { ...apis(seen), ...t.seed.api } });
  page.setDefaultTimeout(5000);
  try {
    await t.fn({ page, backend, context }, seen);
    const bad = errors.filter((e) => !t.seed.errorsOk?.test(e)); // errorsOk: what a test without signal logs anyway
    check("no errors on the page", !bad.length, [...bad, ...backend.requests.filter((r) => r.path.startsWith("/api/") && !(r.path in apis()) && !(r.path in (t.seed.api || {}))).map((r) => `unfaked: ${r.method} ${r.path}${r.search}`)].join("\n    "));
    console.log(`✓ ${t.name}`);
  } catch (e) {
    failed++;
    mkdirSync("e2e-failures", { recursive: true });
    const shot = `e2e-failures/${t.name.replace(/\W+/g, "-").slice(0, 60)}.png`;
    await page.screenshot({ path: shot }).catch(() => {});
    console.error(`✗ ${t.name}\n    ${e.message.split("\n").join("\n    ")}\n    screenshot: ${shot}`);
  }
  await context.close();
}
await browser.close();
await app.close();
console.log(failed ? `e2e: ${failed} of ${run.length} failed` : `e2e: all ${run.length} passed`);
process.exit(failed ? 1 : 0);
