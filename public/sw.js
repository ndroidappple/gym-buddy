/* GymBuddy service worker.
   1. Notifications: it shows the pushes the server sends (a rest timer ending, api/rest-alert.js; the
      week in review being ready, api/review.js) and opens the app when one is tapped.
   2. The app shell, so the app opens with no signal, and at once on a slow one (audit 2026-11-28, P-07).
      The page comes from the network if it answers within SLOW_MS, so a launch is normally the newest
      version; past that, or offline, the saved copy opens, and the newer page is saved for next time.
      The app then runs from the phone's saved data (lib/store.js). Built files under /assets/ have
      their hash in the name, so they never change: cache-first, and dropped once neither the saved page
      nor the one before it needs them. Supabase and /api are never touched here. */

const SHELL = "gb-shell-v1";   // the page, icons, manifest
const ASSETS = "gb-assets-v1"; // hashed JS, CSS, fonts and WASM from the build
const KEEP = [SHELL, ASSETS];
const SLOW_MS = 800; // how long a launch waits for the network when there's a saved copy
const APP = ["/", "/index.html", "/oauth/consent"]; // the addresses that are the app; the legal pages aren't

self.addEventListener("install", (e) => {
  self.skipWaiting();
  // The first install happens after the page already loaded, so fetch the shell now rather than waiting
  // for the next launch to fill the cache.
  e.waitUntil(refreshShell().catch(() => {}));
});
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("gb-") && !KEEP.includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return;
    if (req.mode === "navigate") { if (APP.includes(url.pathname)) e.respondWith(page(req, e)); return; }
    if (url.pathname.startsWith("/assets/")) return e.respondWith(cacheFirst(req, ASSETS));
    if (url.pathname.startsWith("/icons/") || url.pathname === "/manifest.webmanifest") return e.respondWith(staleWhileRevalidate(req, SHELL, e));
  }
});

/** The page: the network's if it answers in time (saved for next time either way), else the saved copy. */
async function page(req, e) {
  const net = fetch(req);
  e.waitUntil(net.then((res) => {
    if (res.ok && (res.headers.get("content-type") || "").includes("text/html")) return saveShell(res.clone());
  }).catch(() => {}));
  const inTime = await Promise.race([net.catch(() => null), new Promise((ok) => setTimeout(ok, SLOW_MS, null))]);
  if (inTime) return inTime;
  return (await caches.match("/", { cacheName: SHELL, ignoreVary: true })) || net.catch(() => Response.error());
}

async function refreshShell() {
  const res = await fetch("/", { cache: "no-store" });
  if (res.ok) await saveShell(res);
}

/* Saves the page as the copy to open, once the build files it names are saved too (a copy missing its
   code would open blank), then drops files from older builds. The copy it replaces keeps its files one
   version longer: it may be the one on screen, still loading, when the newer page arrives. */
async function saveShell(res) {
  const shell = await caches.open(SHELL), assets = await caches.open(ASSETS);
  const html = await res.clone().text();
  const before = await (await shell.match("/", ANY))?.text() || "";
  const save = async (path) => {
    if (await assets.match(path, ANY)) return;
    const file = await fetch(path);
    if (!file.ok) throw new Error(`${path}: ${file.status}`);
    await assets.put(path, file);
  };
  for (const path of named(html)) await save(path);
  // And the screens that load after the launch (src/screens.js), so every one of them opens with no signal.
  for (const path of await filesOf(html, assets)) if (path.startsWith("/assets/screens-")) await save(path);
  await shell.put("/", res);
  const want = new Set([...await filesOf(html, assets), ...await filesOf(before, assets)]);
  for (const req of await assets.keys()) if (!want.has(new URL(req.url).pathname)) await assets.delete(req);
}

const named = (text) => [...text.matchAll(/\/assets\/[\w.-]+/g)].map((m) => m[0]);

/* Every build file a page can need: the ones its HTML names, and the ones those name in turn (lazy chunks,
   "./ponyfill-….js"; fonts, "/assets/lexend-….woff2"). Beyond the screens, those are cached when first used, not downloaded here:
   the barcode scanner alone is 1 MB of WASM. */
async function filesOf(html, assets) {
  const want = new Set(named(html));
  for (const path of want) { // grows as it goes
    if (!/\.(js|css)$/.test(path)) continue;
    const text = await (await assets.match(path, ANY))?.text() || "";
    for (const p of named(text)) want.add(p);
    for (const m of text.matchAll(/["'`]\.\/([\w.-]+\.(?:js|css|wasm))["'`]/g)) want.add(`/assets/${m[1]}`);
  }
  return want;
}

// Matched by URL alone: a module script asks with an Origin header the stored copy didn't have, and a
// Vary header on the response would otherwise make it a miss exactly when there's no network.
const ANY = { ignoreVary: true };

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req.url, ANY);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req.url, res.clone());
  return res;
}

async function staleWhileRevalidate(req, name, e) {
  const cache = await caches.open(name);
  const hit = await cache.match(req.url, ANY);
  const fresh = fetch(req).then((res) => { if (res.ok || res.type === "opaque") cache.put(req.url, res.clone()); return res; });
  if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
  return fresh.catch(() => Response.error());
}

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data?.json() || {}; } catch {}
  // iOS cancels a web app's push permission if a push shows nothing, so always show one.
  // One tag for every rest alert: each new one replaces the last instead of piling up.
  const shown = self.registration.showNotification(d.title || "Rest over", {
    body: d.body || "Time for your next set.",
    tag: d.tag || "rest",
    data: { url: d.url || "/" },
  });
  // A week in review waiting also puts a 1 on the home screen icon (iOS 16.4+ home screen apps, Android
  // Chrome). The app clears it once the review's been opened. Rest alerts are over in a minute: no badge.
  const badge = d.tag === "week-review" && self.navigator.setAppBadge ? self.navigator.setAppBadge(1).catch(() => {}) : null;
  e.waitUntil(Promise.all([shown, badge]));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const url = e.notification.data?.url || "/";
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (open[0]) {
      // A rest alert: the app is usually still open on the workout, so bring it forward as is.
      // Anything else (the week in review) goes where it points.
      if (e.notification.tag !== "rest") open[0].postMessage({ type: "open", url });
      return open[0].focus();
    }
    return self.clients.openWindow(url);
  })());
});
