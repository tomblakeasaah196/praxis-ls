import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "@/app/auth/auth-context";
import { BrandingProvider } from "@/app/branding/branding-context";
import { QueryClientProvider } from "@tanstack/react-query";
import { initThemeMode } from "@/lib/theme-mode";
import { installGlobalErrorReporting } from "@/lib/error-reporting";
import { installStrayDropGuard } from "@/lib/stray-drop";
import { initDensity } from "@/lib/density";
// i18n bootstraps before the first render so the initial paint is already in
// the right language (PRD §605 — full EN/FR UI).
import "@/lib/i18n";
// Zod 3's default wording on Zod 4 ("Required" under an empty field): see packages/shared/zod-messages.js.
import "@praxis/shared/zod-messages";
import { queryClient } from "@/lib/query-client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ToastProvider } from "@/components/ui/toast";
import { EnvElsewhereNotice } from "@/components/env-elsewhere-notice";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { App } from "@/app/app";
// Self-hosted variable Inter. Imported here (not via a CDN <link> in index.html)
// so Vite emits the woff2 into dist/assets, where the service worker's
// `**/*.woff2` precache glob picks it up — the app keeps its typography
// offline, which the Google-Fonts link could not do (audit F17).
import "@fontsource-variable/inter";
import "./index.css";
import { clearChunkReloadFlag } from "@/lib/chunk-reload";
import { pruneDrafts } from "@/lib/form-draft";
import { captureCallIntent } from "@/features/comms/call/call-intent";

// OBS-E2: window 'error' and 'unhandledrejection' — the two failure modes React
// never sees (event handlers, timers, un-awaited promises). Installed FIRST so a
// throw during module evaluation or boot is still captured; that is the case
// that produces a white screen with nothing in any log.
installGlobalErrorReporting();

// A file dropped anywhere but on a dropzone would otherwise NAVIGATE the tab
// to that file, replacing the app — and any open form — with the browser's own
// viewer. See lib/stray-drop.
installStrayDropGuard();

// The .dark class and the cached --titlebar-bg / theme-color are already set
// by the INLINE script in index.html's <head>, before first paint — main.tsx is
// a `type="module"` script and modules are deferred, so anything set here
// happens AFTER the body has painted once and is a flash of the wrong theme.
// initThemeMode() is still called (idempotent, and it wires the OS-preference
// change listener that live-updates "system"), just no longer as the FIRST
// place `.dark` is applied.
initThemeMode();
// Same for row density — writes a data attribute on <html>, so setting it
// before createRoot means the first paint is already correct.
initDensity();

// BrandingProvider paints the tenant's white-label colour (default until the
// public /branding fetch resolves) and sits OUTSIDE auth so the login is branded
// pre-login. AuthProvider handles the session.
// QueryClientProvider wraps everything (audit F8): the shared server-state cache
// backing lib/use-resource. It sits outside BrandingProvider because the public
// /branding fetch is itself a candidate for caching.
// The pre-boot bar has done its job the moment the shell can draw its own.
// Removed rather than hidden so assistive technology never finds two title bars.
document.getElementById("pre-boot-titlebar")?.remove();

// The app is loading, so whatever stale build a previous session recovered from
// is behind us. Cleared here rather than inside the recovery itself: leaving the
// flag set would mean the NEXT deploy's stale chunk goes straight to the error
// screen, having "already retried" in a session that succeeded hours ago.
clearChunkReloadFlag();

// A tapped ring notification (`/comms?ring=<id>&act=…`): kept before the
// router runs, because a login redirect keeps the path and drops the query.
captureCallIntent(window.location.search);

// Expired form drafts, dropped once per boot. Cheap (a scan of our own
// localStorage prefix) and it keeps the origin's storage budget available for
// the outbox, which is the half of this pair that must never fail to write.
pruneDrafts();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {/* Outermost: a render throw anywhere below used to blank the whole SPA —
        white page, no message, and any unsaved form gone (F12). */}
    <ErrorBoundary name="Praxis LS">
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <EnvElsewhereNotice />
          <TooltipProvider>
            {/* v7_startTransition: routes are lazy (app/app.tsx), and without
                this every navigation would unmount the current screen and paint
                the Suspense skeleton while the next chunk downloads. Routing
                inside a transition instead keeps the screen you are on until the
                new one is ready — so a cached chunk navigates with no visible
                loading state at all. */}
            <BrowserRouter future={{ v7_startTransition: true }}>
              <BrandingProvider>
                <AuthProvider>
                  <App />
                </AuthProvider>
              </BrandingProvider>
            </BrowserRouter>
          </TooltipProvider>
        </ToastProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
