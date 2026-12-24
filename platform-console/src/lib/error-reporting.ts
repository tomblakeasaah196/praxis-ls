/**
 * Browser crash reporting for the PLATFORM CONSOLE.
 *
 * Mirrors client/src/lib/error-reporting.ts. Two facts about this app made a
 * separate module worth it rather than a shared import:
 *
 *   1. The console has 37 source files, an ErrorBoundary that catches nothing,
 *      no window.onerror, no unhandledrejection handler, and no reporting
 *      client. If the console breaks, the error monitor it RENDERS cannot tell
 *      you (doc/ERROR_HANDLING.md §7).
 *
 *   2. `surface: "platform-console"` is the tag that makes a console bug
 *      filterable apart from a tenant-app bug. Without it, a console
 *      regression reads as a tenant regression and gets triaged wrong.
 *
 * The reporter has the same guarantees as the tenant version: cheap
 * client-side dedupe so a render loop cannot spend the origin's bandwidth,
 * sendBeacon on tab close so a crash before reload still lands, and it never
 * throws — a reporter that itself failed would be an infinite loop with a
 * network round-trip in it.
 */

/**
 * On the API's origin, not this page's. Served by the ops server
 * (doc/OPS_ADMIN_CONSOLE.md), this page's /api/* answers 410: a relative
 * address would have queued every crash report into a refusal, and
 * sendBeacon reports success at queueing, so nothing would ever have noticed.
 * Same origin when the main server serves the console.
 */
const API_ORIGIN = (() => {
  try {
    const base = import.meta.env.VITE_PLATFORM_API_BASE;
    return base ? new URL(base).origin : "";
  } catch {
    return "";
  }
})();
const ENDPOINT = API_ORIGIN + "/api/client-errors";
const SURFACE = "platform-console";

const DEDUPE_WINDOW_MS = 60_000;
/**
 * A ROLLING cap (audit 08/12/2026): at most RATE_MAX reports in any
 * RATE_WINDOW_MS. The old 50-per-page-load ceiling muted a console window
 * left open for days, which is exactly how this console is used.
 */
const RATE_WINDOW_MS = 10 * 60_000;
const RATE_MAX = 30;

const seen = new Map<string, number>();
let sentAt: number[] = [];

type Kind = "render" | "window" | "unhandledrejection" | "api" | "handled" | "worker";

/** Same levels as the tenant app: notice never emails, error is an Open Fault. */
export type ReportSeverity = "notice" | "warning" | "error";

export type ClientErrorReport = {
  message: string;
  name?: string;
  stack?: string;
  kind: Kind;
  route?: string;
  url?: string;
  componentStack?: string;
  fatal?: boolean;
  release?: string;
  severity?: ReportSeverity;
  detail?: Record<string, string | number | boolean | null | undefined>;
};

/** The commit this bundle was built from (Dockerfile passes it in). */
const RELEASE: string | undefined = import.meta.env.VITE_BUILD_SHA || undefined;

/**
 * The screen, not the document. Under HashRouter `location.pathname` is always
 * "/", so every console fault used to say it happened at "/" (audit 08/12/2026).
 */
export function currentRoute(): string | undefined {
  if (typeof location === "undefined") return undefined;
  const hash = location.hash.replace(/^#/, "").split("?")[0];
  return hash || location.pathname;
}

function withinRate(now: number): boolean {
  sentAt = sentAt.filter((t) => now - t < RATE_WINDOW_MS);
  if (sentAt.length >= RATE_MAX) return false;
  sentAt.push(now);
  return true;
}

function fingerprint(r: ClientErrorReport): string {
  const msg = r.message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/\b\d+\b/g, "<n>")
    .slice(0, 200);
  const frame = (r.stack || "").split("\n")[1]?.trim().slice(0, 120) ?? "";
  return `${r.name ?? "Error"}|${msg}|${frame}|${r.kind}`;
}

function send(body: ClientErrorReport & { surface: string }): void {
  try {
    const payload = JSON.stringify(body);
    // text/plain, not application/json: across origins (the ops server's
    // console reporting to the main server) a JSON type needs a CORS
    // preflight, which sendBeacon cannot make and a keepalive fetch may not.
    // A plain-text body is a "simple" request, and the endpoint reads it as JSON.
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const ok = navigator.sendBeacon(ENDPOINT, new Blob([payload], { type: "text/plain;charset=UTF-8" }));
      if (ok) return;
    }
    void fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: payload,
      keepalive: true,
      credentials: "omit",
    }).catch(() => {
      /* @silent:teardown — reporting must never surface an error of its own */
    });
  } catch {
    /* @silent:teardown — as above */
  }
}

export function reportClientError(r: ClientErrorReport): void {
  try {
    const fp = fingerprint(r);
    const now = Date.now();
    const last = seen.get(fp);
    if (last && now - last < DEDUPE_WINDOW_MS) return;
    if (!withinRate(now)) return;
    if (seen.size > 200) for (const [k, t] of seen) if (now - t >= DEDUPE_WINDOW_MS) seen.delete(k);
    seen.set(fp, now);
    send({
      ...r,
      surface: SURFACE,
      release: r.release || RELEASE,
      route: r.route ?? currentRoute(),
      url: r.url ?? (typeof location !== "undefined" ? location.href : undefined),
      stack: r.stack?.slice(0, 4000),
      componentStack: r.componentStack?.slice(0, 2000),
    });
  } catch {
    /* @silent:teardown — never let the reporter break the app */
  }
}

/**
 * Browser warnings that arrive through `window.onerror` but are not failures:
 * a ResizeObserver callback that changed the layout it watched, so the browser
 * deferred the rest to the next frame. Nothing breaks for the user. The server
 * drops the same messages (src/routes/client-errors.js `BROWSER_NOISE`).
 * Matched on the whole message, so a real error mentioning it still reports.
 */
const BROWSER_NOISE = /^(uncaught )?(error: )?resizeobserver loop (completed with undelivered notifications|limit exceeded)\.?$/i;

export function isBrowserNoise(message: string | undefined | null): boolean {
  return BROWSER_NOISE.test(String(message || "").trim());
}

/**
 * Attach the two global listeners React cannot see. Call ONCE, at boot,
 * BEFORE the app renders — a throw during module evaluation still lands here.
 */
/**
 * Report a failure a screen CAUGHT, when the cause is ours (owner's decision 2,
 * 08/12/2026). `useAsync` calls this for its 45 call sites, which until now
 * showed the error and told nobody.
 *
 *   reported   a server error (5xx, at notice: the server recorded its own
 *              fault), an answer we could not read, a bug in our code
 *   left out   refusals and input mistakes (4xx), a sign-in that ended, the
 *              main server unreachable (Ops Server shows that), a cancel, an
 *              offline device
 *
 * Duck-typed on the ApiError's shape rather than imported, so this module
 * stays free of api.ts (which imports nothing from here either).
 */
const caught = new WeakSet<object>();

export function reportCaught(e: unknown, where: string): void {
  try {
    if (!e || (typeof e === "object" && caught.has(e as object))) return;
    const err = e as { name?: string; message?: string; stack?: string; code?: string; status?: number; reauth?: boolean };
    if (err.name === "AbortError") return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    let severity: ReportSeverity | null = "error";
    if (err.name === "ApiError") {
      if (err.code === "BAD_RESPONSE") severity = "error";
      // DATABASE_UNAVAILABLE: a restart, or an outage the server files itself, once.
      else if (err.code === "MAIN_UNREACHABLE" || err.code === "SERVICE_PAUSED" || err.code === "DATABASE_UNAVAILABLE" || err.reauth) severity = null;
      else if (typeof err.status === "number" && err.status >= 500) severity = "notice";
      else severity = null;
    }
    if (!severity) return;
    if (typeof e === "object") caught.add(e as object);
    reportClientError({
      kind: err.name === "ApiError" ? "api" : "handled",
      name: err.name || "Error",
      message: String(err.message || e).slice(0, 500),
      stack: err.stack,
      severity,
      fatal: false,
      detail: { where: where.slice(0, 80), status: err.status, code: err.code },
    });
  } catch {
    /* @silent:teardown — never let the reporter break the screen */
  }
}

export function installGlobalErrorReporting(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("error", (e: ErrorEvent) => {
    if (!e.error && !e.message) return; // resource load failures are noise
    if (isBrowserNoise(e.message)) return;
    reportClientError({
      kind: "window",
      message: e.message || String(e.error),
      name: e.error?.name,
      stack: e.error?.stack,
      fatal: false,
    });
  });
  window.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) => {
    const reason = e.reason;
    reportClientError({
      kind: "unhandledrejection",
      message: reason?.message ?? String(reason),
      name: reason?.name ?? "UnhandledRejection",
      stack: reason?.stack,
      fatal: false,
    });
  });
}
