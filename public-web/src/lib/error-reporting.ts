/**
 * Browser fault reporting for the public site and the external portal.
 *
 * WHY THIS EXISTS (audit 08/12/2026). public-web reported NOTHING. The crash
 * boundary only wrote to the console, there were no window listeners and no
 * chunk recovery, so a stranger who hit a white page after typing their name
 * into a quote form was a lost enquiry nobody ever heard about.
 *
 * KEPT IN STEP WITH client/src/lib/error-reporting.ts and fault-capture.ts.
 * Its first-paint half (the stale-chunk reload, the hand-offs) is lib/report.ts;
 * this file is a chunk of its own, fetched at boot.
 * This app installs only its own dependencies in CI and cannot import from
 * client/ (CLAUDE.md, the uploads rule says the same of the upload engine), so
 * this is a copy of the same rules, smaller. Change one, change the other.
 *
 *   Same endpoint      POST /api/client-errors, same origin (the public CSP's
 *                      `connect-src 'self'` already allows it).
 *   Same body          kind, severity, detail, release, `surface: "public-web"`.
 *   Same rule          report when the cause is ours (owner's decision 2): a
 *                      server error, an answer we could not read, a bug.
 *                      A visitor's own input, a refusal, a cancel and an
 *                      offline device stay out.
 *   Same hygiene       60 s dedupe, a rolling cap, never throws.
 */

const ENDPOINT = "/api/client-errors";
const SURFACE = "public-web";
const DEDUPE_WINDOW_MS = 60_000;
const RATE_WINDOW_MS = 10 * 60_000;
const RATE_MAX = 30;

const seen = new Map<string, number>();
let sentAt: number[] = [];

type Kind =
  | "render"
  | "window"
  | "unhandledrejection"
  | "api"
  | "handled"
  | "chunk"
  | "worker";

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

const RELEASE: string | undefined =
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_BUILD_SHA || undefined;

/** Same normalisation as the server, so the two agree on what "identical" means. */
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
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      if (navigator.sendBeacon(ENDPOINT, new Blob([payload], { type: "application/json" }))) return;
    }
    void fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {
      /* @silent:teardown — reporting must never surface an error of its own */
    });
  } catch {
    /* @silent:teardown — as above */
  }
}

/** Report a client-side error. Safe to call from anywhere, never throws. */
export function reportClientError(r: ClientErrorReport): void {
  try {
    const fp = fingerprint(r);
    const now = Date.now();
    const last = seen.get(fp);
    if (last && now - last < DEDUPE_WINDOW_MS) return;
    sentAt = sentAt.filter((t) => now - t < RATE_WINDOW_MS);
    if (sentAt.length >= RATE_MAX) return;
    sentAt.push(now);
    if (seen.size > 200) for (const [k, t] of seen) if (now - t >= DEDUPE_WINDOW_MS) seen.delete(k);
    seen.set(fp, now);
    send({
      ...r,
      surface: SURFACE,
      release: r.release || RELEASE,
      route: r.route ?? (typeof location !== "undefined" ? location.pathname : undefined),
      url: r.url ?? (typeof location !== "undefined" ? location.href : undefined),
      stack: r.stack?.slice(0, 4000),
      componentStack: r.componentStack?.slice(0, 2000),
    });
  } catch {
    /* @silent:teardown — never let the reporter break the page */
  }
}

/** The answer we could not read, a timeout: always ours. */
const OURS = new Set(["BAD_RESPONSE", "TIMEOUT"]);
/**
 * A decision, a cancel, the device offline, a paused paid service, or the
 * server's database restarting (an outage that lasts is its own to report).
 */
const NEVER = new Set(["NETWORK_ERROR", "OFFLINE", "SERVICE_PAUSED", "UPLOAD_ABORTED", "DATABASE_UNAVAILABLE"]);

/**
 * `null` when the failure is not ours; otherwise how loud. Duck-typed on
 * `code` and `status`, which both PublicApiError and PortalError carry.
 */
export function faultSeverity(e: unknown): ReportSeverity | null {
  if (!e) return null;
  const err = e as { name?: string; code?: unknown; status?: unknown };
  if (err.name === "AbortError") return null;
  if (typeof err.code === "string" && typeof err.status === "number") {
    if (NEVER.has(err.code)) return null;
    if (OURS.has(err.code)) return "error";
    // The server answered 5xx and recorded its own fault: this adds the page.
    if (err.status >= 500) return "notice";
    return null;
  }
  if (e instanceof TypeError && typeof navigator !== "undefined" && navigator.onLine === false) return null;
  return "error";
}

const reported = new WeakSet<object>();

/**
 * Report a failure a page CAUGHT, if it is ours. Any number of calls with the
 * same error object send once.
 */
export function reportFailure(
  e: unknown,
  ctx: { where: string; kind?: Kind; severity?: ReportSeverity },
): void {
  try {
    if (e && typeof e === "object" && reported.has(e as object)) return;
    const severity = faultSeverity(e);
    if (!severity) return;
    if (e && typeof e === "object") reported.add(e as object);
    const err = e as { name?: string; message?: string; stack?: string; code?: string; status?: number; requestId?: string | null };
    reportClientError({
      kind: ctx.kind ?? (typeof err.code === "string" ? "api" : "handled"),
      name: err.name || "Error",
      message: String(err.message || e).slice(0, 500),
      stack: err.stack,
      severity: ctx.severity ?? severity,
      fatal: false,
      detail: {
        where: ctx.where.slice(0, 80),
        code: err.code,
        status: err.status,
        request_id: err.requestId ?? undefined,
      },
    });
  } catch {
    /* @silent:teardown — the reporter must never break the page it reports on */
  }
}

/** The crash screen: a render throw the error boundary caught (fatal, the visitor is stuck). */
export function reportRender(error: Error, componentStack?: string | null): void {
  reportClientError({
    kind: "render",
    message: error.message,
    name: error.name,
    stack: error.stack,
    componentStack: componentStack ?? undefined,
    fatal: true,
  });
}

/** Browser warnings that are not failures. Same list as the tenant app. */
const BROWSER_NOISE = /^(uncaught )?(error: )?resizeobserver loop (completed with undelivered notifications|limit exceeded)\.?$/i;

const STYLES_FAILED = /^Unable to preload CSS for (\S+)$/;

/**
 * A page's stylesheet did not arrive: ask for it once more, and show the page
 * either way.
 *
 * Vite loads a lazy page's styles before its code, and one failed file rejects
 * the whole page: the visitor got the crash screen in place of a page that was
 * otherwise all there. Six faults of 19 to 22/12/2026 were this, every one a
 * search engine's or an AI's crawler (Bing, OpenAI, Meta) that had skipped one
 * file and then read our crash screen as the page. `preventDefault` is Vite's
 * own way to say "carry on without it". Only for styles: without its CODE there
 * is no page to show, and `recoverChunk` below deals with that.
 */
function recoverStyles(e: Event): void {
  const err = (e as Event & { payload?: unknown }).payload;
  const file = err instanceof Error ? STYLES_FAILED.exec(err.message)?.[1] : undefined;
  if (!file) return;
  e.preventDefault();
  const link = document.createElement("link");
  link.rel = "stylesheet";
  // A new address, so the failed answer is not the one we are given again.
  link.href = `${file}?again`;
  link.onerror = () =>
    reportClientError({
      kind: "chunk",
      name: "StylesLoadFailed",
      message: "A page's styles would not load, even on a second try: it was shown without them",
      severity: "warning",
      fatal: false,
      detail: { file, online: navigator.onLine },
    });
  document.head.appendChild(link);
}

/** Attach the listeners React cannot see. Call once, before render. */
export function installGlobalErrorReporting(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("vite:preloadError", recoverStyles);
  window.addEventListener("error", (e: ErrorEvent) => {
    if (!e.error && !e.message) return; // a broken image is noise
    if (BROWSER_NOISE.test(String(e.message || "").trim())) return;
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
    if (reason?.name === "AbortError") return;
    reportClientError({
      kind: "unhandledrejection",
      message: reason?.message ?? String(reason),
      name: reason?.name ?? "UnhandledRejection",
      stack: reason?.stack,
      fatal: false,
    });
  });
}

/* ── stale chunks after a deploy ─────────────────────────────────────────────
 * Same recovery as client/src/lib/chunk-reload.ts. Every page here is lazy, and
 * a visitor holding a tab across a deploy otherwise lands on the crash screen.
 * One automatic reload per window (a timestamp, never cleared at boot, so a
 * stale shell cannot loop), reported before it happens. Reached through
 * lib/report.ts's withChunkReload, which wraps every lazy route.
 */
const CHUNK_FLAG = "praxis.public.chunk-reloaded";
const CHUNK_RETRY_WINDOW_MS = 10 * 60_000;
/* The last one is Vite's own, for a stylesheet that failed before this file was
 * in to hear of it (see recoverStyles, which otherwise deals with those). */
const STALE =
  /dynamically imported module|Importing a module script failed|'text\/html' is not a valid JavaScript MIME type|Unable to preload CSS/i;

/**
 * Code failed to load. Reload once if it is a stale chunk; if that was tried,
 * show the page without the piece (see `Missing` in lib/report.ts).
 *
 * Only a whole page is worth the crash screen. On 22/12/2026 (fault 34babcc4) a
 * visitor's phone lost one small file of the homepage's header, twice in five
 * seconds, and was shown "This page stopped working" in place of the homepage.
 */
export function recoverChunk<T>(err: unknown, missing?: Missing): Promise<T> {
  if (!STALE.test(err instanceof Error ? `${err.name}: ${err.message}` : String(err))) return Promise.reject(err);
  let tried = true;
  try {
    const at = Number(sessionStorage.getItem(CHUNK_FLAG));
    tried = at > 1 && Date.now() - at < CHUNK_RETRY_WINDOW_MS;
    if (!tried) sessionStorage.setItem(CHUNK_FLAG, String(Date.now()));
  } catch {
    /* @silent:storage — no storage: never reload, a loop is worse than the crash screen */
  }
  reportChunk(err, tried, missing);
  if (tried) return missing === 1 ? Promise.reject(err) : Promise.resolve({ default: missing ? Nothing : MissingPiece } as T);
  window.location.reload();
  return new Promise<T>(() => {});
}

/**
 * `tried`: a reload inside the window already happened and the code still would
 * not load, so the visitor is on the crash screen, or on a page without a piece.
 */
function reportChunk(err: unknown, tried: boolean, missing?: Missing): void {
  const detail = { error: (err instanceof Error ? err.message : String(err)).slice(0, 200) };
  if (!tried) {
    // Not a fault (owner's decision, 10/12/2026, fault 47a11d6a): a page opened
    // before an update asks for code the update replaced, and the reload that
    // follows is the whole cure. A reload that did not help is the fault.
    console.info(`[chunk-reload] a newer version is live: reloading (${detail.error.slice(0, 120)})`);
    return;
  }
  reportClientError({
    kind: "chunk",
    name: "ChunkLoadFailed",
    message:
      missing === 1
        ? "A page's code would not load, even after a reload"
        : "Part of a page would not load, even after a reload: the page was shown without it",
    severity: missing === 1 ? "error" : "warning",
    fatal: false,
    detail,
  });
}

/** Test seam. */
export function __resetClientErrorReporting(): void {
  seen.clear();
  sentAt = [];
}import type { Missing } from "./report";
import { MissingPiece, Nothing } from "./missing-piece";

