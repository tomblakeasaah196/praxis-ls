/**
 * Report a failure the app CAUGHT, when the cause is on our side.
 *
 * WHY THIS EXISTS. The audit of 08/12/2026 found about 730 places that show
 * "Could not save" or "Could not load" and never tell anyone. The global
 * listeners in error-reporting.ts hear only what nobody caught; everything a
 * screen caught and printed was invisible, so a broken endpoint looked like a
 * quiet week. Browser reports stopped arriving altogether after 03/12.
 *
 * THE RULE (owner's decision 2, final): report when the cause is ours.
 *
 *   Ours, reported            A server error, an answer we could not read
 *                             (a gateway's HTML page), a wrong response shape,
 *                             a timeout, a bug in our own code (a TypeError in a
 *                             handler).
 *   Not ours, never reported  A refusal or the person's own input (any 4xx: no
 *                             access, not found, validation, too many requests),
 *                             a cancelled request, the device being offline,
 *                             and a paid service the server has paused (the
 *                             server raised that fault itself).
 *
 * A lost connection is reported too, but ONCE per spell, on recovery, by
 * lib/connection.ts: reporting every failed request of a ten-minute outage
 * would be noise, and the spell's length is the useful fact.
 *
 * ONE REPORT PER ERROR OBJECT. The same thrown error passes through the api
 * client, the query cache and `errMsg` on every render. A WeakSet makes the
 * first of them the only one that sends.
 */
// api-client imports this module back (it reports unreadable answers itself),
// so nothing at the TOP LEVEL here may read an api-client binding: the cycle
// would meet it uninitialised. Literals below, api-client values in functions.
import { ApiError, isNetworkError } from "./api-client";
import {
  reportClientError,
  type ClientErrorReport,
  type ReportDetail,
  type ReportSeverity,
} from "./error-reporting";

/** A gateway or proxy answered with something that is not our JSON. */
export const BAD_RESPONSE = "BAD_RESPONSE";
/** We gave up waiting. */
export const TIMEOUT = "TIMEOUT";
/**
 * A service we pay for (Claude credit, storage, email, SMS) is down and the
 * server has paused the feature that needs it (owner's decision 4). The server
 * raised the fault and re-tests by itself every 15 minutes; the screen shows a
 * calm sentence on that feature only, offers no retry, and reports nothing.
 *
 * The contract agreed with the server chat (08/12/2026): HTTP 424 with
 * `Retry-After: 900`, body `{ error: { code: "SERVICE_PAUSED", message,
 * details: { service: "ai"|"storage"|"email"|"sms"|"transcription"|"ocr"|"push",
 * retryable: true, retry_after_s: 900, since? } } }`. Branch on the CODE.
 */
export const SERVICE_PAUSED = "SERVICE_PAUSED";
export const SERVICE_PAUSED_MESSAGE = "Temporarily unavailable, we're on it.";

/**
 * The server could not reach its database, usually for the few seconds of a
 * restart (24/12/2026). It answers 504, so the connection screen shows, or 500
 * when a change may already have been saved. An outage that lasts is one fault
 * the server files itself (src/shared/db/db-outage.js).
 */
export const DATABASE_UNAVAILABLE = "DATABASE_UNAVAILABLE";

/** Codes that are a decision, a cancel or a lock, never a fault. */
const NEVER_A_FAULT = new Set([
  "NETWORK_DOWN",
  DATABASE_UNAVAILABLE,
  SERVICE_PAUSED,
  "UPLOAD_ABORTED",
  "SESSION_LOCKED",
  "CONFIG_MISSING",
]);

export function isServicePaused(e: unknown): boolean {
  return e instanceof ApiError && e.code === SERVICE_PAUSED;
}

function isAbort(e: unknown): boolean {
  return (
    !!e &&
    typeof e === "object" &&
    (e as { name?: string }).name === "AbortError"
  );
}

function deviceOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * `null` when the failure is not ours to report; otherwise how loud it is.
 * Exported so a test can pin the rule without a network.
 */
export function faultSeverity(e: unknown): ReportSeverity | null {
  if (e === undefined || e === null) return null;
  if (isAbort(e)) return null;
  if (e instanceof ApiError) {
    if (NEVER_A_FAULT.has(e.code)) return null;
    // A gateway status means we never reached the app: the unreachable spell
    // reports that once, on recovery, and only when it lasted as long as a
    // real outage (lib/connection.ts). Asked BEFORE the unreadable answer
    // below, because a gateway's error page IS an unreadable answer: asked
    // after, every request caught by an update going live was filed as its
    // own fault (faults dbb44dfe and 00507861, 14/12/2026, one Cloudflare 502
    // page each), whatever the 30 s rule said.
    if (isNetworkError(e)) return null;
    if (e.code === BAD_RESPONSE) return "error";
    if (e.code === TIMEOUT) return "warning";
    // The server answered 5xx, so it has recorded its own fault already. The
    // browser's half (which screen) is kept at `notice`, which never emails.
    if (e.status >= 500) return "notice";
    return null;
  }
  // A plain fetch that never reached anything, on a device with no network.
  if (e instanceof TypeError && deviceOffline()) return null;
  // Anything else thrown is our own code going wrong.
  return "error";
}

const reported = new WeakSet<object>();

/** Has this exact error object already been sent? */
export function alreadyReported(e: unknown): boolean {
  return !!e && typeof e === "object" && reported.has(e as object);
}

/** Record that `e` was sent, by a caller that reports by its own rule (useAction). */
export function markReported(e: unknown): void {
  if (e && typeof e === "object") reported.add(e as object);
}

// @french:keep for the people who read the fault log
function describe(e: unknown): { message: string; name: string; stack?: string } {
  if (e instanceof ApiError) {
    // Named after the CALL, so the same failure from two screens is one fault
    // and two endpoints failing are two. The server strips ids and numbers.
    const call = e.path ? `${e.method || "GET"} ${e.path}` : "request";
    const what = e.code === BAD_RESPONSE ? "unreadable answer" : e.code;
    return {
      name: "ApiError",
      message: `${call} failed: ${e.status || "no status"} ${what}`.slice(0, 500),
      stack: e.stack,
    };
  }
  if (e instanceof Error) return { message: e.message || String(e), name: e.name || "Error", stack: e.stack };
  return { message: typeof e === "string" ? e : safeString(e), name: "NonErrorThrown" };
}

function safeString(v: unknown): string {
  try {
    return JSON.stringify(v)?.slice(0, 300) ?? String(v);
  } catch {
    return String(v);
  }
}

export type FailureContext = {
  /** Where it was caught: "query", "mutation", "errMsg", "outbox", a screen. */
  where: string;
  kind?: ClientErrorReport["kind"];
  /** Force a level, for a caller that knows better than the default rule. */
  severity?: ReportSeverity;
  detail?: ReportDetail;
  /**
   * Send even if this error was reported already. For a consequence worse than
   * the first report said: the api client filed a 5xx at `notice`, and then the
   * outbox gave up on the write, so somebody's work is lost.
   */
  evenIfReported?: boolean;
};

/**
 * Report a caught failure if it is ours. Safe to call from anywhere, any
 * number of times with the same error; never throws.
 */
export function reportFailure(e: unknown, ctx: FailureContext): void {
  try {
    if (alreadyReported(e) && !ctx.evenIfReported) return;
    const severity = faultSeverity(e);
    if (!severity) return;
    markReported(e);
    const d = describe(e);
    const api = e instanceof ApiError ? e : null;
    reportClientError({
      kind: ctx.kind ?? (api ? "api" : "handled"),
      message: d.message,
      name: d.name,
      stack: d.stack,
      severity: ctx.severity ?? severity,
      fatal: false,
      detail: {
        where: ctx.where.slice(0, 80),
        ...(api
          ? {
              status: api.status,
              code: api.code,
              method: api.method,
              path: api.path,
              request_id: api.requestId,
              server_message: (api.said ?? api.message)?.slice(0, 200),
            }
          : {}),
        ...ctx.detail,
      },
    });
  } catch {
    /* @silent:teardown — the reporter must never break the screen it reports on */
  }
}

/**
 * Report something that is wrong but was not thrown: an answer of the wrong
 * shape, a feature that quietly fell back. Once per `key` per page, so a list
 * that re-renders every second files one report, not sixty.
 */
const onceKeys = new Set<string>();
export function reportOnce(key: string, r: ClientErrorReport): void {
  if (onceKeys.has(key)) return;
  onceKeys.add(key);
  reportClientError(r);
}

/** Test seam. */
export function __resetFaultCapture(): void {
  onceKeys.clear();
}
