import { storedUserId } from "../supabase-client.js";
import { merge3 } from "./merge.js";

export const STORE_KEY = "ironlog-v2";

/* Every save lands on this phone first (localStorage, per user), then syncs to the
   account. A copy that hasn't reached the account yet is marked dirty, so a
   killed app or dead gym wifi never loses a session.

   The account copy is one JSON blob, written whole. So that a device holding old data (the home
   screen app asleep in the background, a forgotten browser tab) can't overwrite what another
   device saved since, every copy remembers the `stamp` (server write time) of the account copy
   it builds on. A save checks the stamp first; if another device wrote in between, the two are
   merged rather than one replacing the other. */

function localKey() {
  const id = storedUserId();
  return id ? `${STORE_KEY}:${id}` : null;
}

function readLocal(key) {
  try { const raw = key && localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch { return null; }
}

function writeLocal(key, rec) {
  try { if (key) localStorage.setItem(key, JSON.stringify(rec)); } catch {}
}

const unwrap = ({ savedAt, ...data }) => data;
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

async function readRemote() {
  const r = await window.storage.get(STORE_KEY);
  if (!r?.value) return null;
  const raw = JSON.parse(r.value);
  return { data: unwrap(raw), savedAt: raw.savedAt || 0, stamp: r.stamp ?? null };
}

/**
 * This phone's copy, right now: { data, base } like loadState, or null when it has none (a
 * new phone or account). The app opens on it, and the saver's refresh() then catches up with the account.
 */
export function loadLocal() {
  const local = readLocal(localKey()); // { data, savedAt, dirty, stamp, base }
  if (!local?.data) return null;
  // Changes that never reached the account differ from their base, so the saver sends them (merged if the account moved on).
  return { data: local.data, base: { data: local.dirty ? local.base ?? null : local.data, stamp: local.stamp ?? null } };
}

/**
 * The account's { sessions, program, drafts, weighins, prefs }, for a phone with no copy of its own yet.
 * Resolves { data, base }: data is null only when the account is confirmed empty; base ({ data, stamp })
 * is the account copy this state builds on, for createSaver().start(). Throws when the account can't be
 * reached, so the caller never mistakes a network error for a new account.
 */
export async function loadState() {
  const remote = await readRemote();
  if (!remote) return { data: null, base: { data: null, stamp: null } };
  const key = localKey();
  if (!readLocal(key)?.dirty) writeLocal(key, { data: remote.data, savedAt: remote.savedAt, dirty: false, stamp: remote.stamp });
  return { data: remote.data, base: { data: remote.data, stamp: remote.stamp } };
}

/**
 * Returns { start(base), save(data), retry(), refresh() }. onStatus receives "pending" | "synced" | "offline".
 * onLive() runs whenever this device is known to be up to date with the account (checked, or saved to it).
 * onRemote(data, basis) hands over newer account data (merged with this device's edits where both
 * changed); `basis` is the state it was merged against, so the caller can keep edits made since.
 * shape(data) turns account data into app state (defaults filled in), so merges compare like with like.
 * Writes are serialized; only the newest state is sent after an in-flight write.
 */
export function createSaver(onStatus, onRemote, shape = (d) => d, onLive) {
  const key = localKey();
  let base = { data: null, stamp: null };
  let latest = null;
  let running = false;
  let refreshing = false;
  let live = false; // checked against the account since the app opened
  const nowLive = () => { live = true; onLive?.(); };

  async function flush() {
    if (running || !latest) return;
    running = true;
    const rec = latest;
    latest = null;
    try {
      let data = rec.data;
      // Only download the account copy when another device wrote since this copy's base.
      const stamp = window.storage.stamp ? await window.storage.stamp(STORE_KEY) : base.stamp;
      if (stamp && stamp !== base.stamp) {
        const remote = await readRemote();
        if (remote) data = merge3(base.data ?? undefined, rec.data, shape(remote.data));
      }
      const res = await window.storage.set(STORE_KEY, JSON.stringify({ ...data, savedAt: rec.savedAt }));
      base = { data, stamp: res?.stamp ?? null };
      if (!same(data, rec.data)) {
        // Edits made while this write was in flight build on rec, not on the merge: fold them in too.
        if (latest) latest = { ...latest, data: merge3(rec.data, latest.data, data) };
        onRemote?.(data, rec.data);
      }
      nowLive();
      if (!latest) { writeLocal(key, { data, savedAt: rec.savedAt, dirty: false, stamp: base.stamp }); onStatus("synced"); }
    } catch {
      if (!latest) latest = rec;
      running = false;
      onStatus("offline");
      return;
    }
    running = false;
    flush();
  }

  return {
    start(b) { base = b || { data: null, stamp: null }; },
    save(data) {
      if (!latest && !running && same(data, base.data)) return; // nothing new, e.g. just loaded
      const rec = { data, savedAt: Date.now(), dirty: true, stamp: base.stamp, base: base.data }; // base: what these edits were made to, so an app closed before they're sent still merges only them
      writeLocal(key, rec);
      latest = rec;
      onStatus("pending");
      flush();
    },
    retry() { return latest ? flush() : this.refresh(); },
    /** Picks up another device's saves: just after opening on this phone's copy, and when the app comes back to the foreground. */
    async refresh() {
      if (refreshing || running || latest || !window.storage.stamp) return;
      refreshing = true; // waking fires both visibilitychange and focus
      try {
        const stamp = await window.storage.stamp(STORE_KEY);
        if (running || latest) return; // a save is on its way, and does the same check
        if (!stamp || stamp === base.stamp) { nowLive(); onStatus("synced"); return; }
        const remote = await readRemote();
        if (!remote || running || latest) return;
        const was = base.data;
        base = { data: shape(remote.data), stamp: remote.stamp };
        writeLocal(key, { data: remote.data, savedAt: remote.savedAt, dirty: false, stamp: remote.stamp });
        onRemote?.(base.data, was);
        nowLive();
        onStatus("synced");
      } catch { // no signal: said when the app has just opened on its saved copy; the next save, resume or retry tries again
        if (!live && !running && !latest) onStatus("offline");
      } finally { refreshing = false; }
    },
  };
}
