import React from "react";

/* The screens that load after the launch (src/screens.js). App asks for them once Today is up, so by the
   first tap they're normally here and open at once, like any component. Before that, opening one waits
   for the file (the Suspense around the view in App.jsx). React.lazy would do the waiting too, but it
   also waits a beat when the file is already here, which would flash the splash mid-transition. */
let screens = null, loading = null, failed = null;

/** Loads the screens (again, if the last try failed). Resolves (never rejects) once they're here or couldn't be; null when they already are. */
export function loadScreens() {
  if (screens) return null;
  if (!loading) {
    failed = null; // a fresh try
    loading = import("../screens.js").then((m) => { screens = m; }, (e) => { failed = e; loading = null; });
  }
  return loading;
}

/** A stand-in for the screen exported as `name`: draws it, waiting for the file if need be. */
export const later = (name) => function Later(props) {
  if (!screens) {
    // Not downloaded and no signal: App's ErrorBoundary says so, with Reload. (Browsers may remember a failed import until then.)
    if (failed) throw new Error("This screen hasn't finished downloading. Check your signal, then reload.");
    throw loadScreens();
  }
  const Screen = screens[name];
  return <Screen {...props} />;
};
