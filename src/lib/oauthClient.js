/* Where an AI app's access goes, for the consent screen (src/OAuthConsent.jsx).

   Any app can register itself with Supabase Auth under any name, "Claude" included (dynamic client
   registration, which MCP apps need). The name is the app's own claim; the redirect address is
   where the token actually lands. So the screen shows that address, and flags one that isn't a
   known AI app's or an app on this device. */

// Hosts of the AI apps GymBuddy is meant for. A subdomain of one counts too.
export const KNOWN_HOSTS = ["claude.ai", "claude.com", "chatgpt.com", "chat.openai.com"];
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** { host, kind }: kind is "known" (a listed AI app), "local" (an app on this device, like Claude Code) or "unknown". */
export function redirectTarget(uri) {
  let url;
  try { url = new URL(uri); } catch { return { host: String(uri || "an unknown address"), kind: "unknown" }; }
  const host = url.hostname.toLowerCase();
  if (LOCAL.has(host)) return { host, kind: "local" };
  const known = url.protocol === "https:" && KNOWN_HOSTS.some((k) => host === k || host.endsWith("." + k));
  return { host, kind: known ? "known" : "unknown" };
}
