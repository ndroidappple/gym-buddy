import { createClient } from "@supabase/supabase-js";

const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

/* Every table needs a sign-in. But when the sign-in can't be renewed (no signal), supabase-js sends the
   request anyway with the public key, and row-level security answers "no rows" or "nothing to delete":
   a success, as far as the app can tell. It would clear the food log on the phone and drop queued
   deletes. So a data request without a sign-in fails here instead, and is tried again like any other. */
const signedInOnly = (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  if (url.includes("/rest/v1/") && new Headers(init?.headers).get("authorization") === `Bearer ${KEY}`) {
    return Promise.resolve(new Response(JSON.stringify({ code: "no_session", message: "Not signed in yet" }), { status: 401, headers: { "content-type": "application/json" } }));
  }
  return fetch(input, init);
};

export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, KEY, { global: { fetch: signedInOnly } });

/**
 * The sign-in saved on this phone, read without waiting (supabase.auth.getSession() goes to the
 * network when the hourly token has run out). Its token may be expired: use this to know whose saved
 * data to open, never to make a request. Null when signed out.
 */
export function storedSession() {
  try {
    const s = JSON.parse(localStorage.getItem(supabase.auth.storageKey));
    return s?.user?.id && s.access_token && s.refresh_token ? s : null;
  } catch { return null; }
}
export const storedUserId = () => storedSession()?.user.id ?? null;
