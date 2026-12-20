import { useEffect, useState } from "react";
import { supabase } from "./supabase-client.js";
import { Boot } from "./components/ui.jsx";
import { redirectTarget } from "./lib/oauthClient.js";

/* The consent screen for connecting GymBuddy to an AI app (Claude, ChatGPT, any MCP app), at
   /oauth/consent. Supabase Auth sends the lifter here with ?authorization_id=… after the app asks to connect;
   AuthGate has already made sure they're signed in. Approving hands the app a token for this
   account only, read through api/mcp.js. The signed-in email is front and centre so nobody
   approves on a phone that's signed in as someone else. The app's name is its own claim (any app
   can register as "Claude"), so the screen also says where access goes, and warns when that isn't
   a known AI app (lib/oauthClient.js). Read-only is enforced by the database, not by this screen
   (supabase/migrations/20261220000100_ai_apps_read_only.sql). */

const WHAT = ["Workouts, sets and lift history", "Your program and goals", "Food log and nutrition targets", "Bodyweight", "Weeks in review"];

export default function OAuthConsent() {
  const id = new URLSearchParams(location.search).get("authorization_id");
  const [details, setDetails] = useState(null);
  const [error, setError] = useState(id ? "" : "This link is missing its request. Start connecting again from your AI app.");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!id) return;
    supabase.auth.oauth.getAuthorizationDetails(id).then(({ data, error }) => {
      if (error) return setError(`${error.message}. Start connecting again from your AI app.`);
      // Approved before: Supabase sends back the redirect straight away.
      if (data && !("authorization_id" in data) && data.redirect_url) return location.assign(data.redirect_url);
      setDetails(data);
    });
  }, [id]);

  async function decide(approve) {
    setBusy(true);
    const fn = approve ? supabase.auth.oauth.approveAuthorization : supabase.auth.oauth.denyAuthorization;
    const { data, error } = await fn.call(supabase.auth.oauth, id, { skipBrowserRedirect: true });
    if (error) { setBusy(false); return setError(error.message); }
    location.assign(data.redirect_url);
  }

  if (!details && !error) return <Boot />;
  const client = details?.client?.name || "An app";
  const target = details ? redirectTarget(details.redirect_uri) : null;

  return (
    <main className="auth" data-day="push">
      <h1>Gym<br />Buddy</h1>
      {error ? <p className="err" role="alert">{error}</p> : (
        <div className="section" style={{ gap: 14 }}>
          <p style={{ fontSize: 18 }}><b>{client}</b> wants to read your GymBuddy log.</p>
          {target.kind === "unknown" ? (
            <p className="err" role="alert">
              <b>Unrecognized app.</b> It calls itself {client}, but access goes to <b>{target.host}</b>. Only allow it if you set it up yourself.
            </p>
          ) : (
            <p className="muted">Access goes to <b>{target.kind === "local" ? "an app on this device" : target.host}</b>.</p>
          )}
          <p>Signed in as <b>{details.user?.email}</b>. It will see this account's data, nobody else's.</p>
          <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 4 }}>{WHAT.map((w) => <li key={w}>{w}</li>)}</ul>
          <p className="muted">Read-only: it can't log, edit or delete anything.</p>
          <div className="btn-row" style={{ flexDirection: "column", gap: 10 }}>
            <button className="btn btn-day" disabled={busy} onClick={() => decide(true)}>{busy ? "Connecting…" : "Allow"}</button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => decide(false)}>Deny</button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => supabase.auth.signOut()}>Not you? Sign out</button>
          </div>
        </div>
      )}
    </main>
  );
}
