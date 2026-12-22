import "./storage-polyfill.js"; // must run before App.jsx touches window.storage
import "./fonts.css";
import "./styles.css";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import AuthGate from "./Auth.jsx";
import OAuthConsent from "./OAuthConsent.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import { applySavedTheme } from "./lib/theme.js";
import { applySavedIcon } from "./lib/icons.js";
import { applySavedView } from "./lib/view.js";
import { registerServiceWorker } from "./lib/restAlerts.js";
import { installMotion } from "./lib/motion.js";
import { installKeyboardWatch } from "./lib/keyboard.js";
import { installEdgeBack } from "./lib/edgeBack.js";

// Before first paint: this device's theme (dark by default), detail level and home screen icon.
applySavedTheme();
applySavedView();
applySavedIcon();
installMotion(); // the spring easings styles.css animates with
registerServiceWorker(); // shows rest alerts and keeps a copy of the app
installKeyboardWatch(); // keeps the rest timer and other bottom bars clear of the keyboard and on the bottom edge
installEdgeBack(); // swipe from the left edge to go back, in the home screen app

// iOS Safari ignores user-scalable=no; block pinch-zoom so it behaves like a native app.
["gesturestart", "gesturechange"].forEach((t) => document.addEventListener(t, (e) => e.preventDefault(), { passive: false }));
// iOS only shows :active press styles when the page listens for touches.
document.addEventListener("touchstart", () => {}, { passive: true });
document.addEventListener("touchmove", (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

// /oauth/consent: approving a connection from an AI app (api/mcp.js). Sign-in first, then only the consent screen.
const consent = location.pathname === "/oauth/consent";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <AuthGate>
      <ErrorBoundary>
        {consent ? <OAuthConsent /> : <App />}
      </ErrorBoundary>
    </AuthGate>
  </React.StrictMode>
);
