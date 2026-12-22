/* Launch checks for the service worker (public/sw.js), which the end-to-end tests turn off: the real build,
   signed out, from a local server that can be slow, unplugged, or on a newer version, with vercel.json's headers.
   Run: npm run test:launch   (needs a Chromium; set CHROMIUM_PATH if it isn't at /opt/pw-browsers/chromium) */
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname } from "node:path";
import { build } from "vite";
import { launch } from "./e2e/app.mjs";
import { USER, savedSignIn } from "./e2e/fake-backend.mjs";
import { account } from "./e2e/fixtures.mjs";

process.env.VITE_SUPABASE_URL = "https://e2e.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "e2e-anon-key";
const dir = mkdtempSync(join(tmpdir(), "gymbuddy-launch-"));
await build({ logLevel: "error", build: { outDir: dir, emptyOutDir: true } });

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json" };
const rules = JSON.parse(readFileSync("vercel.json", "utf8")).headers;
const main = readFileSync(join(dir, "index.html"), "utf8").match(/\/assets\/index-[\w-]+\.js/)[0];
const screens = readFileSync(join(dir, main), "utf8").match(/screens-[\w-]+\.js/)[0]; // the screens that load after the launch
let slow = 0, version = 1, hits = [];
// Version 2: the same code under new names, as a deployment does.
const NEWER = "/assets/index-newer123.js", NEWER_SCREENS = "/assets/screens-newer123.js";
const renamed = (text) => text.replaceAll(main.split("/").pop(), NEWER.split("/").pop()).replaceAll(screens, NEWER_SCREENS.split("/").pop());
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  hits.push(path);
  const file = join(dir, path === "/" ? "index.html" : path === NEWER ? main : path === NEWER_SCREENS ? `/assets/${screens}` : path);
  // A deployment serves only its own files: the other version's code is gone.
  const gone = (version === 1 ? [NEWER, NEWER_SCREENS] : [main, `/assets/${screens}`]).includes(path);
  if (path === "/") await new Promise((ok) => setTimeout(ok, slow));
  if (gone || !existsSync(file)) { res.writeHead(404).end(); return; }
  const headers = { "content-type": TYPES[extname(file)] || "text/plain", "cache-control": "public, max-age=0, must-revalidate" };
  for (const r of rules) if (new RegExp(`^${r.source}$`).test(path)) for (const h of r.headers) headers[h.key.toLowerCase()] = h.value;
  let body = readFileSync(file);
  if (version === 2 && (path === "/" || path.endsWith(".js"))) body = renamed(body.toString());
  res.writeHead(200, headers).end(body);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await launch();
const context = await browser.newContext();
let failed = 0;
const check = (what, ok, detail = "") => { if (!ok) failed++; console.log(`${ok ? "✓" : "✗"} ${what}${ok || !detail ? "" : `\n    ${detail}`}`); };
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
/** Opens the app as a fresh launch; resolves once its first screen (sign-in) shows. */
async function open() {
  const page = await context.newPage();
  const at = Date.now();
  await page.goto(url);
  await page.locator("#auth-email").waitFor({ timeout: 10000 });
  const code = await page.evaluate(() => [...document.scripts].map((s) => s.src).find((s) => s.includes("/assets/")));
  return { page, ms: Date.now() - at, code: new URL(code).pathname };
}
const cached = (page) => page.evaluate(async () => {
  const shell = await (await caches.open("gb-shell-v1")).match("/");
  return { html: shell ? await shell.text() : "", files: (await (await caches.open("gb-assets-v1")).keys()).map((r) => new URL(r.url).pathname) };
});

try {
  // The first visit.
  let { page } = await open();
  check("first visit: nothing is fetched from another site before the app shows", !(await page.evaluate(() => performance.getEntriesByType("resource").some((r) => new URL(r.name).origin !== location.origin))));
  check("first visit: Lexend is in", await page.evaluate(() => document.fonts.ready.then(() => [...document.fonts].some((f) => f.family.includes("Lexend") && f.status === "loaded"))));
  check("first visit: saving a copy waits until the app is up", !hits.includes("/sw.js"));
  check("first visit: then the copy is saved", await until(async () => (await cached(page)).html));
  check("first visit: with every screen in it, not only the ones opened", (await cached(page)).files.includes(`/assets/${screens}`), (await cached(page)).files.join(", "));
  const twice = hits.filter((p, i) => p.startsWith("/assets/") && hits.indexOf(p) !== i);
  check("first visit: no build file is downloaded twice", !twice.length, twice.join(", "));
  await page.close();

  // Slow signal: the saved copy, and no waiting for the server.
  slow = 5000;
  let a = await open();
  check("slow signal: opens on the saved copy", a.ms < 3500, `${a.ms} ms`);
  await a.page.close();

  // A new version, still slow: today's launch is the old one, and keeps working; the next is the new one.
  version = 2; slow = 2500; hits = [];
  a = await open();
  check("new version, slow signal: opens on the saved one", a.code === main, a.code);
  check("new version: saved for next time", await until(async () => (await cached(a.page)).html.includes(NEWER)));
  let c = await cached(a.page);
  check("new version: the files of the one on screen are kept", c.files.includes(main) && c.files.includes(NEWER), c.files.join(", "));
  await a.page.close();
  slow = 0;
  a = await open();
  check("next launch: the new version", a.code === NEWER, a.code);
  check("next launch: the old version's files are dropped", await until(async () => !(await cached(a.page)).files.includes(main)));

  // The legal pages aren't the app.
  await a.page.goto(new URL("/privacy.html", url).href);
  await a.page.waitForTimeout(500);
  check("the privacy page doesn't replace the saved app", (await cached(a.page)).html.includes(NEWER));
  await a.page.close();

  // No signal at all.
  await new Promise((ok) => { server.close(ok); server.closeAllConnections(); });
  a = await open();
  check("no signal: opens on the saved copy, in Lexend", a.code === NEWER && await a.page.evaluate(() => document.fonts.load('16px Lexend').then((f) => f.length > 0)));
  await a.page.close();

  // Signed in, still no signal: a screen never opened on this phone opens. (Supabase can't be reached either.)
  const seed = account(), data = JSON.parse(seed.tables.storage_kv[0].value);
  const signIn = (c) => c.addInitScript(([s, id, d]) => {
    localStorage.setItem("sb-e2e-auth-token", JSON.stringify(s));
    localStorage.setItem(`ironlog-v2:${id}`, JSON.stringify({ data: d, savedAt: 1, dirty: false, stamp: "2026-10-01T15:00:00Z" }));
  }, [savedSignIn(), USER.id, data]);
  const offSupabase = (c) => c.route("https://e2e.supabase.co/**", (r) => r.abort());
  await signIn(context); await offSupabase(context);
  const p = await context.newPage();
  await p.goto(url);
  await p.getByRole("navigation", { name: "Main" }).waitFor();
  await p.getByRole("navigation", { name: "Main" }).getByText("Progress").click();
  check("no signal: a screen never opened before opens", await until(async () => /progress/.test(p.url()) && await p.getByRole("heading", { name: "Progress" }).count() > 0));
  await p.close();

  // A first launch signed in, tapping before the other screens are down; and one where they never come.
  version = 1;
  await new Promise((ok) => server.listen(new URL(url).port, "127.0.0.1", ok));
  for (const [what, held] of [["late", 1500], ["never", null]]) {
    const c = await browser.newContext({ serviceWorkers: "block" });
    await signIn(c); await offSupabase(c);
    await c.route(`**/assets/${screens}`, async (r) => { if (held == null) return r.abort(); await new Promise((ok) => setTimeout(ok, held)); return r.continue(); });
    const q = await c.newPage();
    const uncaught = [];
    q.on("pageerror", (e) => uncaught.push(e.message));
    await q.goto(url);
    const nav = q.getByRole("navigation", { name: "Main" });
    await nav.waitFor();
    if (what === "late") check("launch: Today shows without waiting for the other screens", !(await q.evaluate(() => performance.getEntriesByType("resource").some((r) => /screens-/.test(r.name) && r.responseEnd > 0))));
    await nav.getByText("Settings").click();
    if (what === "late") check("an early tap: the screen opens once it's down", await until(() => q.getByText("Dark Mode").count()));
    else {
      check("screens that can't be downloaded say so, with a reload", await until(() => q.getByText(/hasn't finished downloading/).count()) && await q.getByRole("button", { name: "Reload GymBuddy" }).isVisible());
      await q.getByRole("button", { name: "Back to Today" }).click();
      check("and Today still works", await until(async () => !(await q.getByText(/hasn't finished downloading/).count()) && await q.locator("main.screen").count() > 0));
    }
    check(`${what}: no uncaught errors`, !uncaught.length, uncaught.join("; "));
    await c.close();
  }
} catch (e) { failed++; console.error("✗", e.message); }
await browser.close();
server.close();
rmSync(dir, { recursive: true, force: true });
console.log(failed ? `launch: ${failed} failed` : "launch: all passed");
process.exit(failed ? 1 : 0);
