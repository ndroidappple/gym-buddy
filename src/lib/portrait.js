import { useEffect, useSyncExternalStore } from "react";
import { supabase } from "../supabase-client.js";

/* A coach's drawn portrait (api/avatar.js), one per coach, so switching head coach keeps each one's
   look. Stored as its own storage_kv row (portrait:<coach>) rather than in prefs: the image is ~30 KB
   and prefs are written whole on every change. A copy on the phone shows it instantly on launch.
   { img: data URL (webp, 384 px), look: the text description the next change builds on, at } */

const rowKey = (id) => `portrait:${id}`;
const cache = new Map(); // coach id → portrait, or null for none; missing = not read yet
const subs = new Set();
const emit = () => subs.forEach((f) => f());
const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };

async function phoneKey(id) {
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user?.id;
  return user ? `gb-portrait:${user}:${id}` : null;
}
const readPhone = (key) => { try { const v = key && localStorage.getItem(key); return v ? JSON.parse(v) : undefined; } catch { return undefined; } };
const writePhone = (key, p) => { try { if (!key) return; if (p) localStorage.setItem(key, JSON.stringify(p)); else localStorage.removeItem(key); } catch {} };

const loading = new Set();
async function load(id) {
  if (loading.has(id) || cache.has(id)) return;
  loading.add(id);
  const key = await phoneKey(id);
  const local = readPhone(key);
  if (local !== undefined) { cache.set(id, local); emit(); }
  try {
    const r = await window.storage?.get(rowKey(id));
    const remote = r?.value ? JSON.parse(r.value) : null;
    if ((remote?.at || 0) !== (local?.at || 0)) { cache.set(id, remote); writePhone(key, remote); emit(); }
    else if (!cache.has(id)) { cache.set(id, null); emit(); }
  } catch {
    if (!cache.has(id)) { cache.set(id, null); emit(); } // offline: the drawn coach until it can be read
  } finally { loading.delete(id); }
}

/** The coach's saved portrait, or null (the drawn SVG coach). */
export function usePortrait(id) {
  useEffect(() => { if (id) load(id); }, [id]);
  return useSyncExternalStore(subscribe, () => cache.get(id) || null);
}

export async function savePortrait(id, p) {
  const next = { ...p, at: Date.now() };
  cache.set(id, next); emit();
  writePhone(await phoneKey(id), next);
  await window.storage.set(rowKey(id), JSON.stringify(next));
}

export async function clearPortrait(id) {
  cache.set(id, null); emit();
  writePhone(await phoneKey(id), null);
  await window.storage.delete(rowKey(id));
}

/** Shrinks a drawing to a small square webp (~30 KB), the size it's stored and sent back as a reference at. */
export function shrink(src, px = 384) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = c.height = px;
      const s = Math.min(img.width, img.height);
      c.getContext("2d").drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, px, px);
      const out = c.toDataURL("image/webp", 0.86);
      resolve(out.startsWith("data:image/webp") ? out : c.toDataURL("image/jpeg", 0.86)); // Safari before 17 can't write webp
    };
    img.onerror = reject;
    img.src = src;
  });
}

/**
 * Asks api/avatar.js to draw the coach from the lifter's words. `base` is the portrait the change
 * builds on (a draft or the saved one), or null for a first drawing.
 * Resolves to { img, look } or { refused }; throws with a message the sheet can show.
 */
export async function drawPortrait({ coach, ask, base, signal }) {
  if (!navigator.onLine) throw new Error("You're offline. Try again when you're back online.");
  const { data } = await supabase.auth.getSession();
  let res;
  try {
    res = await fetch("/api/avatar", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${data.session?.access_token || ""}` },
      body: JSON.stringify({ coach, ask, look: base?.look || "", image: base?.img || null }),
      signal,
    });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new Error("Couldn't reach GymBuddy. Check your connection and try again.");
  }
  const out = await res.json().catch(() => ({}));
  if (out.refused) return { refused: out.refused };
  if (!res.ok || !out.image) throw new Error(out.error || "The drawing didn't come through. Try again in a moment.");
  return { img: await shrink(out.image), look: out.look || "" };
}
