/* The app's own API routes (coach, food, review, google-health) are for GymBuddy itself, not for
   AI apps connected through /api/mcp.

   An AI app's OAuth access token is a normal Supabase token with a `client_id` claim, and
   supabase.auth.getUser() accepts it (Supabase lets those tokens read the user on purpose). So
   without this check, a connected app could spend the AI credit through the coach, or read sleep
   and heart data and disconnect Google Health through google-health. Call this after getUser has
   accepted the token: by then the signature is checked, so reading the claims is enough.

   The database refuses these tokens on its own (supabase/migrations/20261220000100_ai_apps_read_only.sql);
   this covers what the routes do with server-side secrets. */

/** The token's claims, or {} if it doesn't parse. Unverified: only use on a token getUser accepted. */
export function claimsOf(token) {
  try {
    return JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8")) || {};
  } catch {
    return {};
  }
}

/** True for an access token issued to a connected AI app. */
export const isAiAppToken = (token) => !!claimsOf(token).client_id;

export const AI_APP_REFUSED = "AI apps connected to GymBuddy can only read the log, through /api/mcp.";
