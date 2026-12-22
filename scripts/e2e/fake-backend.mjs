/* A stand-in for Supabase and the app's /api functions, for end-to-end tests (scripts/test-e2e.mjs).
   Playwright answers every request the app makes, so a test runs the real app, signed in, against
   data it controls: nothing reaches the real account, the databases or the AI, and every run is the same.

   Supabase is answered as PostgREST would: a table is an array of rows here, and the query string's
   filters (eq, gte, lte, like, order, limit) and upserts work on it. /api answers come from `api`
   handlers the test passes in, so each test decides what a food search or the coach says. */

import { createServer } from "node:http";

export const SUPABASE_URL = "https://e2e.supabase.co";
export const USER = { id: "00000000-0000-4000-8000-0000000000e2", email: "lifter@e2e.test" };

// The column(s) an upsert matches on, per table (the primary keys in supabase/migrations).
const KEYS = { storage_kv: ["user_id", "key"], coach_memory: ["user_id"], week_review_schedule: ["user_id"], google_health: ["user_id"] };
const keyOf = (table) => KEYS[table] || ["id"];

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const user = (meta) => ({ id: USER.id, aud: "authenticated", role: "authenticated", email: USER.email, app_metadata: { provider: "email" }, user_metadata: meta, created_at: "2026-01-01T00:00:00Z" });

/** A session the app reads as signed in (its token is never checked: every request it signs is answered here). */
function session(meta, ttl = 365 * 86400) {
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const access_token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, email: USER.email, role: "authenticated", aud: "authenticated", exp })}.e2e`;
  return { access_token, refresh_token: "e2e-refresh", token_type: "bearer", expires_in: ttl, expires_at: exp, user: user(meta) };
}

/** A saved sign-in, for tests that set up the phone themselves. */
export const savedSignIn = () => session({ name_asked: true, first_name: "Nick" });

/* An /api handler answers JSON by returning it. For anything else it returns one of these: text()
   for a body sent as is (the coach's text/plain answer, records and all), or streaming() for one that
   arrives in parts, the way the coach's answer comes in while the model writes. */
const RAW = Symbol("e2e raw answer");

/** A text body, sent whole. `wait`: ms, or a promise, to hold it back first (say, to see the coach typing). */
export const text = (body, { wait = 0, type = "text/plain; charset=utf-8", status = 200 } = {}) => ({ [RAW]: { body, wait, type, status } });

/**
 * An answer in parts: `first` is sent at once, then each send(part) when the test calls it, and end()
 * finishes it (with a last part, if given). Returns { answer (what the handler returns), send, end,
 * closed() (true once the page stopped reading, as Stop does) }.
 */
export function streaming(first = "") {
  const queue = [], waiting = [];
  const state = { closed: false };
  const push = (v) => (waiting.length ? waiting.shift()(v) : queue.push(v));
  const next = () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((ok) => waiting.push(ok)));
  if (first) push({ value: first });
  return {
    answer: { [RAW]: { parts: { [Symbol.asyncIterator]: () => ({ next }) }, state } },
    send: (part) => push({ value: part }),
    end: (part) => { if (part) push({ value: part }); push({ done: true }); },
    closed: () => state.closed,
  };
}

/* A route can only answer whole, so an answer in parts comes from a small local server instead: the
   request goes on to it (route.continue, which the page can't tell from the real thing), and it
   writes each part as the test hands it over. */
let streamServer = null;
const streams = new Map();
async function streamFrom(raw) {
  if (!streamServer) {
    streamServer = createServer(async (req, res) => {
      const s = streams.get(req.url);
      if (!s) { res.writeHead(404).end(); return; }
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      res.flushHeaders();
      req.on("close", () => { s.state.closed = true; });
      for await (const part of s.parts) { if (s.state.closed) break; res.write(part); }
      res.end();
    });
    await new Promise((ok) => streamServer.listen(0, "127.0.0.1", ok));
    streamServer.unref(); // the test run ends when its tests do
  }
  const path = `/stream/${streams.size + 1}`;
  streams.set(path, raw);
  return `http://127.0.0.1:${streamServer.address().port}${path}`;
}

/** PostgREST's filters, enough of them for this app: `col=op.value`. */
function matches(row, params) {
  for (const [col, expr] of params) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(col)) continue;
    const i = expr.indexOf(".");
    const op = expr.slice(0, i), v = expr.slice(i + 1), x = row[col];
    const ok = op === "eq" ? String(x) === v
      : op === "neq" ? String(x) !== v
      : op === "gte" ? String(x) >= v
      : op === "gt" ? String(x) > v
      : op === "lte" ? String(x) <= v
      : op === "lt" ? String(x) < v
      : op === "like" ? new RegExp(`^${v.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[*%]/g, ".*")}$`).test(String(x ?? ""))
      : op === "is" ? (v === "null" ? x == null : String(x) === v)
      : op === "in" ? v.replace(/^\(|\)$/g, "").split(",").includes(String(x))
      : true;
    if (!ok) return false;
  }
  return true;
}

function query(rows, params) {
  let out = rows.filter((r) => matches(r, params));
  const order = params.find(([k]) => k === "order")?.[1];
  if (order) {
    const [col, dir] = order.split(",")[0].split(".");
    out = [...out].sort((a, b) => (String(a[col] ?? "") < String(b[col] ?? "") ? -1 : String(a[col] ?? "") > String(b[col] ?? "") ? 1 : 0) * (dir === "desc" ? -1 : 1));
  }
  const limit = params.find(([k]) => k === "limit")?.[1];
  if (limit) out = out.slice(0, +limit);
  const select = params.find(([k]) => k === "select")?.[1];
  if (select && select !== "*") {
    const cols = select.split(",").map((c) => c.trim());
    out = out.map((r) => Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, r[c]])));
  }
  return out;
}

/**
 * Answers the page's Supabase and /api requests. Call before page.goto.
 * seed: { tables: { name: rows[] }, userMeta, localStorage: { key: value } }; api: { "/api/food": (url, body) => json, or text() / streaming().answer };
 * rpc: { schedule_rest_alert: (body) => json } for database functions; init: a script run before the app's own.
 * expired: the saved sign-in's hour is up, so it's renewed first; token: async () => status answers that ("abort" for no signal, 200 by default).
 * Returns { tables, requests }: the live tables (what the app saved) and every request seen, to assert on.
 */
export async function installFakeBackend(context, { tables: seed = {}, userMeta = { name_asked: true }, localStorage: local = {}, api = {}, rpc: rpcs = {}, init = null, expired = false, token = null } = {}) {
  const tables = Object.fromEntries(Object.entries(seed).map(([k, rows]) => [k, rows.map((r) => ({ ...r }))]));
  const requests = [];
  let meta = { ...userMeta };

  // Signed in before the app's first line runs: supabase-js keeps its session in localStorage.
  const ref = new URL(SUPABASE_URL).hostname.split(".")[0];
  await context.addInitScript(([key, s, extra]) => {
    if (sessionStorage.getItem("e2e-seeded")) return; // a reload keeps what the app saved
    sessionStorage.setItem("e2e-seeded", "1");
    localStorage.setItem(key, JSON.stringify(s));
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
  }, [`sb-${ref}-auth-token`, session(meta, expired ? -60 : undefined), local]);

  if (init) await context.addInitScript(init);

  const json = (route, status, body, headers = {}) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", ...headers }, body: body === undefined ? "" : JSON.stringify(body) });

  await context.route(`${SUPABASE_URL}/**`, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    }
    const url = new URL(req.url());

    // Storage: private buckets (upload, batch signed URLs, private object fetch, delete).
    if (url.pathname.startsWith("/storage/v1/")) {
      const storage = (tables.__storage ||= {});
      // Batch createSignedUrls: POST /storage/v1/object/sign/:bucket
      const signMatch = url.pathname.match(/^\/storage\/v1\/object\/sign\/([^/]+)$/);
      if (signMatch && req.method() === "POST") {
        const b = req.postData() ? JSON.parse(req.postData()) : {};
        const paths = Array.isArray(b.paths) ? b.paths : [];
        requests.push({ method: req.method(), path: url.pathname, search: url.search, body: b });
        return json(route, 200, paths.map((p) => ({
          error: null,
          path: p,
          signedURL: `/object/sign/${signMatch[1]}/${p}?token=e2e-signed`,
        })));
      }
      // Signed download: GET /storage/v1/object/sign/:bucket/:path...
      const dlMatch = url.pathname.match(/^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/);
      if (dlMatch && req.method() === "GET") {
        const key = `${dlMatch[1]}/${dlMatch[2]}`;
        const buf = storage[key] || Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
        return route.fulfill({ status: 200, contentType: "image/jpeg", headers: { "access-control-allow-origin": "*" }, body: buf });
      }
      // Delete objects: DELETE /storage/v1/object/:bucket
      const delMatch = url.pathname.match(/^\/storage\/v1\/object\/([^/]+)$/);
      if (delMatch && req.method() === "DELETE") {
        const b = req.postData() ? JSON.parse(req.postData()) : {};
        requests.push({ method: req.method(), path: url.pathname, search: url.search, body: b });
        for (const p of (b.prefixes || [])) delete storage[`${delMatch[1]}/${p}`];
        return json(route, 200, []);
      }
      // Upload object: POST/PUT /storage/v1/object/:bucket/:path...
      const upMatch = url.pathname.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
      if (upMatch && (req.method() === "POST" || req.method() === "PUT")) {
        const key = `${upMatch[1]}/${upMatch[2]}`;
        const raw = req.postDataBuffer() || Buffer.alloc(0);
        storage[key] = raw;
        requests.push({ method: req.method(), path: url.pathname, search: url.search, bytes: raw.length });
        return json(route, 200, { Key: key, Id: upMatch[2] });
      }
      return json(route, 404, { message: `e2e: no storage fake for ${url.pathname}` });
    }

    const body = req.postData() ? JSON.parse(req.postData()) : null;
    requests.push({ method: req.method(), path: url.pathname, search: url.search, body });

    // Auth: the one signed-in lifter.
    if (url.pathname === "/auth/v1/user") {
      if (req.method() === "PUT") meta = { ...meta, ...(body?.data || {}) };
      return json(route, 200, user(meta));
    }
    if (url.pathname === "/auth/v1/token") {
      const status = (await token?.()) ?? 200;
      if (status === "abort") return route.abort().catch(() => {});
      if (status !== 200) return json(route, status, { code: "refresh_token_not_found", error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
      return json(route, 200, session(meta));
    }
    if (url.pathname === "/auth/v1/logout") return json(route, 204);

    // Database functions: nothing to report (no history, no push subscriptions).
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (rpc) return json(route, 200, rpcs[rpc[1]] ? await rpcs[rpc[1]](body) : rpc[1] === "food_daily_totals" ? [] : null);

    const table = url.pathname.match(/^\/rest\/v1\/(\w+)$/)?.[1];
    if (!table) return json(route, 404, { message: `e2e: no fake for ${url.pathname}` });
    const rows = (tables[table] ||= []);
    const params = [...url.searchParams.entries()];
    const one = (req.headers().accept || "").includes("vnd.pgrst.object");
    const prefer = req.headers().prefer || "";
    const reply = (out) => {
      if (one) return out.length === 1 ? json(route, 200, out[0]) : json(route, 406, { code: "PGRST116", message: `e2e: ${out.length} rows` });
      return json(route, 200, out);
    };

    if (req.method() === "GET" || req.method() === "HEAD") return reply(query(rows, params));
    if (req.method() === "DELETE") {
      const gone = rows.filter((r) => matches(r, params));
      tables[table] = rows.filter((r) => !gone.includes(r));
      return prefer.includes("return=representation") ? reply(gone) : json(route, 204);
    }
    if (req.method() === "PATCH") {
      const hit = rows.filter((r) => matches(r, params));
      hit.forEach((r) => Object.assign(r, body));
      return prefer.includes("return=representation") ? reply(query(hit, params.filter(([k]) => k === "select"))) : json(route, 204);
    }
    if (req.method() === "POST") {
      const keys = keyOf(table);
      const now = new Date().toISOString();
      const saved = (Array.isArray(body) ? body : [body]).map((r) => {
        const at = rows.find((x) => keys.every((k) => String(x[k]) === String(r[k])));
        if (at) return Object.assign(at, r, r.updated_at ? {} : { updated_at: now });
        const row = { created_at: now, updated_at: now, ...r };
        rows.push(row);
        return row;
      });
      return prefer.includes("return=representation") ? reply(query(saved, params.filter(([k]) => k === "select"))) : json(route, 201);
    }
    return json(route, 405, { message: `e2e: ${req.method()} not faked` });
  });

  // The app's own server functions (Vercel in production): each test says what they answer.
  await context.route((u) => u.pathname.startsWith("/api/"), async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const body = req.postData() ? (() => { try { return JSON.parse(req.postData()); } catch { return req.postData(); } })() : null;
    requests.push({ method: req.method(), path: url.pathname, search: url.search, body });
    const handler = api[url.pathname];
    if (!handler) return json(route, 503, { error: `e2e: ${url.pathname} isn't faked in this test` });
    const out = await handler(url, body);
    const raw = out?.[RAW];
    if (!raw) return json(route, 200, out);
    if (raw.parts) return route.continue({ url: await streamFrom(raw) });
    await (typeof raw.wait === "number" ? new Promise((ok) => setTimeout(ok, raw.wait)) : raw.wait);
    // The page may have given up on it meanwhile (Stop, or the chat closed): nothing to answer then.
    return route.fulfill({ status: raw.status, contentType: raw.type, headers: { "access-control-allow-origin": "*" }, body: raw.body }).catch(() => {});
  });

  return { tables, requests };
}
