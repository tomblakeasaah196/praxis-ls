import { StrictMode } from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router-dom";
import App from "@/App";
import { ToastProvider } from "@/components/Toast";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { installGlobalErrorReporting } from "@/lib/error-reporting";
import { resyncAlerts, startPwa } from "@/lib/pwa";
// The JBS Praxis faces (JBS Praxis docs/BRAND.md section 8), self-hosted from
// the same @fontsource packages and versions the JBS Praxis platform ships:
// Plus Jakarta Sans does the work, Newsreader speaks (page titles and headline
// figures). JetBrains Mono stays only for stack traces. Montserrat is retired
// from the brand and from this app.
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/newsreader";
import "@fontsource-variable/jetbrains-mono";
import "@/styles.css";

// doc/ERROR_HANDLING.md §7 — the console had ZERO error reporting before
// this. If the console broke, the error monitor it RENDERS could not tell
// you. Same two listeners as the tenant app, installed FIRST so a throw
// during module evaluation still lands here. Every report is tagged
// `surface: "platform-console"` so a console bug is filterable apart from
// a tenant-app bug.
installGlobalErrorReporting();

// The installed app: service worker, update prompt, install offer, and a
// device that was getting alerts re-registers itself (see lib/pwa.ts).
startPwa();
void resyncAlerts();

// HashRouter (not BrowserRouter): the console is served as a static bundle at the
// admin host root with no server-side SPA fallback for deep paths, so hash routing
// keeps every route resolvable without extra nginx/Express config.
ReactDOM.createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* Outermost boundary: a render throw anywhere below used to blank the
        whole console. The boundary catches it, reports as fatal to the
        error monitor, and shows a recoverable fallback with a "Try again"
        that clears the error state without a full reload. */}
    <ErrorBoundary name="Platform console">
      <HashRouter>
        <ToastProvider>
          <App />
        </ToastProvider>
      </HashRouter>
    </ErrorBoundary>
  </StrictMode>,
);
