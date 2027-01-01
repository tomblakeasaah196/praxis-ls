/**
 * API client. Thin fetch wrapper that:
 *   - prefixes /api (Vite proxies to the Node API; Host/tenant handled there),
 *   - attaches the Bearer access token and the X-Praxis-Env header,
 *   - on a 401, transparently tries ONE refresh (POST /api/tenant/auth/refresh)
 *     and retries — unless the caller opts out (auth calls do),
 *   - throws a typed ApiError { code, message, status } on non-2xx.
 * The tenant is resolved server-side from the Host header, so the browser never
 * needs to know the tenant subdomain — the dev proxy sets it (vite.config.ts).
 */
import { tokenStore } from "./token-store";
import { sessionClock } from "./session-clock";
import { activity } from "./activity";
import { tr, tv } from "./i18n";
import { serverWords } from "./server-words";
import { GATEWAY_DOWN, reportReachable, reportUnreachable } from "./connection";
import {
  BAD_RESPONSE,
  DATABASE_UNAVAILABLE,
  SERVICE_PAUSED,
  TIMEOUT,
  reportFailure,
} from "./fault-capture";
import { noteSave } from "./typed-window";
import { noteWrite } from "./write-signal";

/**
 * Field name -> the message(s) that failed for it.
 *
 * `string[]` is what zod's `flatten().fieldErrors` produces and what the server
 * sends. A bare `string` is admitted because the existing consumers already
 * handle both (`use-resource.ts`, `form.tsx`), and narrowing the type to
 * `string[]` alone would make the looser runtime behaviour a compile error
 * without making anything safer.
 */
export type FieldErrors = Record<string, string[] | string>;

export class ApiError extends Error {
  code: string;
  status: number;
  /**
   * Per-field validation messages, when the server sent any.
   *
   * API F-2. This used to be populated from `error.details`, which the server
   * emitted in exactly ONE file — the auth validator. Every other route (~700
   * of them) emits `error.fields`, so `details` was `undefined` and field-level
   * validation messages NEVER REACHED THE UI anywhere except login. The client
   * looked correct and silently dropped the useful half of every 422.
   *
   * Reads `fields` first now, falling back to `details` so a server that has
   * not been redeployed yet still works during a rolling deploy.
   */
  fields?: FieldErrors;
  /** @deprecated alias of `fields`; the server will stop sending it. */
  details?: unknown;
  /** The call that failed, so a fault report names the endpoint. */
  method?: string;
  path?: string;
  /** The server's X-Request-Id, which joins this report to its own log line. */
  requestId?: string;
  /** What the server wrote, in English. `message` is in the reader's language. */
  said?: string;
  constructor(
    code: string,
    message: string,
    status: number,
    fields?: FieldErrors,
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.fields = fields;
    this.details = fields;
  }
}

type Opts = Omit<RequestInit, "body"> & {
  body?: unknown;
  auth?: boolean;
  retry?: boolean;
};

/**
 * A request body that must travel as multipart rather than JSON.
 *
 * FormData is the ONLY body type here that must not be JSON-stringified and
 * must not carry an explicit Content-Type: the browser has to set that header
 * itself so it can append the multipart boundary, and a Content-Type we set by
 * hand would omit the boundary and make the body unparseable server-side.
 */
function isMultipart(body: unknown): body is FormData {
  return typeof FormData !== "undefined" && body instanceof FormData;
}
/** One piece of a large file, sent as the bytes it is (`tenantUploadPieces`). */
const isPiece = (body: unknown): body is Blob => typeof Blob !== "undefined" && body instanceof Blob;

let refreshing: Promise<boolean> | null = null;

/**
 * Fired once when a refresh fails mid-session, i.e. the session is dead
 * server-side and cannot be recovered without signing in again.
 *
 * WHY THIS EXISTS. `api()` used to try a refresh on a 401 and, if it failed,
 * simply fall through and throw the 401 — no token clear, no state change, no
 * redirect. The app went on believing it was authenticated while holding a dead
 * refresh token, so every subsequent action produced the same error and the user
 * sat looking at "token expired" indefinitely.
 *
 * auth-context listens and LOCKS the screen (blur + sign-in on top) when there
 * was a user, so they can prove who they are and carry on where they were.
 * `detail.reason` says why, so the lock screen can say it in words: the
 * two-hour ceiling, inactivity, or a session ended from another device.
 */
export const SESSION_ENDED_EVENT = "praxis:session-ended";

export type SessionEndReason =
  | "session_max_age"
  | "inactivity_timeout"
  | "revoked"
  | "unknown";

let sessionEndedAnnounced = false;
let lastEndReason: SessionEndReason = "unknown";
/**
 * The last refresh never reached the server. That is not the session ending,
 * and must not lock the screen: a wifi blip at the wrong second would otherwise
 * blur the app in front of someone mid-sentence. The caller gets the ordinary
 * offline error and the connection pill takes over.
 */
let lastRefreshOffline = false;

/**
 * Tear down a session the server has already rejected.
 *
 * Idempotent: a page mid-render can fire several failing requests at once, and
 * the user should see one lock, not a storm of them. The flag resets on a
 * successful refresh so a later session can end too.
 */
function endSession() {
  tokenStore.clear();
  sessionClock.clear();
  if (sessionEndedAnnounced) return;
  sessionEndedAnnounced = true;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(SESSION_ENDED_EVENT, { detail: { reason: lastEndReason } }),
    );
  }
}

/** A session is live again (sign-in, unlock) — a later end may announce. */
export function resetSessionEnded() {
  sessionEndedAnnounced = false;
  lastEndReason = "unknown";
}

function reasonFrom(body: unknown): SessionEndReason {
  const err =
    body && typeof body === "object" && "error" in body
      ? ((body as { error?: { code?: string; fields?: { reason?: string }; details?: { reason?: string } } }).error ?? {})
      : {};
  const reason = err.fields?.reason ?? err.details?.reason;
  if (reason === "session_max_age" || reason === "inactivity_timeout") return reason;
  if (err.code === "SESSION_REVOKED") return "revoked";
  return "unknown";
}

/**
 * Exchange the refresh token for a fresh access token.
 *
 * ONE REFRESH AT A TIME, ACROSS TABS. The server rotates the refresh token on
 * every use and treats a rotated-away token presented again as theft — it
 * revokes the whole session. Tabs share one token (localStorage), so two tabs
 * whose access tokens expired together used to refresh in parallel with the
 * same token, and the loser killed the session for all of them
 * (doc/AUTH_SESSIONS.md, Trap 2). Web Locks serialise the exchange across every
 * tab of the origin, and the token is read INSIDE the lock, so the second tab
 * presents the token the first one just received. Within a tab the promise is
 * still de-duped, so a burst of 401s shares one exchange.
 *
 * Also records how long the session has left until the sign-in length, and
 * the idle and pause limits, so every tab locks by the same numbers.
 *
 * REPORTS ACTIVITY. `idle_seconds` is how long ago the person last did
 * something in any tab (lib/activity.ts). The server judges the idle rule by
 * it, and past the sign-in length lets the session carry on only while it is
 * small: a person typing a long form for forty minutes makes no request, so
 * the time since the last refresh says nothing about them.
 */
async function refreshOnce(): Promise<boolean> {
  const refresh_token = tokenStore.getRefresh();
  lastRefreshOffline = false;
  if (!refresh_token) return false;
  try {
    const r = await fetch("/api/tenant/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token, idle_seconds: activity.idleSeconds() }),
    });
    const j = await r.json().catch(() => {
      /* @silent:parse — a body that is not JSON carries no reason; the status still decides. */
      return null;
    });
    if (GATEWAY_DOWN.has(r.status) || j?.error?.code === DATABASE_UNAVAILABLE) {
      // Nobody judged the session, so it has not ended: the connection screen,
      // not the sign-in page (a database restart, 24/12/2026).
      lastRefreshOffline = true;
      return false;
    }
    if (!r.ok) {
      lastEndReason = reasonFrom(j);
      return false;
    }
    // Unwrap { data: ... } if the endpoint wraps its payload.
    const d = j && typeof j === "object" && "data" in j ? j.data : j;
    if (d && d.access_token) {
      // A live session again — allow a future end-of-session to announce.
      sessionEndedAnnounced = false;
      tokenStore.setAccess(d.access_token);
      // Refresh-token rotation: persist the new one so the next refresh (in
      // this tab or another) presents the current token.
      if (d.refresh_token) tokenStore.setRefresh(d.refresh_token);
      sessionClock.apply(d);
      return true;
    }
    return false;
  } catch {
    /* @silent:teardown — a network failure is "not refreshed", flagged so the
       caller treats it as offline rather than as the session ending. */
    lastRefreshOffline = true;
    return false;
  }
}

function offlineError() {
  reportUnreachable();
  return new ApiError(NETWORK_DOWN, tr("Can't reach the server: you appear to be offline."), 0);
}

export async function tryRefresh(): Promise<boolean> {
  if (!tokenStore.getRefresh()) return false;
  if (!refreshing) {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    const run = locks?.request
      ? locks.request("praxis-auth-refresh", () => refreshOnce())
      : refreshOnce();
    refreshing = Promise.resolve(run)
      .catch(() => {
        /* @silent:teardown — a lock manager that throws is "not refreshed"; refreshOnce reports its own outcomes. */
        return false;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

/** Thrown locally, with no request made, for an authenticated call while locked. */
export const SESSION_LOCKED = "SESSION_LOCKED";

function lockedError() {
  return new ApiError(SESSION_LOCKED, tr("Your session is locked. Sign in to continue."), 401);
}

/**
 * A response body plus the pagination metadata that rides in the headers.
 *
 * `total` is the number of rows matching the filter BEFORE the server's
 * `LIMIT` — null when the endpoint does not report one (most don't). It comes
 * from `X-Total-Count`; see src/shared/http/paged.js on the API side.
 */
export type Paged<T> = {
  data: T;
  total: number | null;
  /**
   * The window this page represents, when the server reported one.
   *
   * API F-26. Every list endpoint returned a bare array and `page()` clamps to
   * 50 rows, so every list screen in the app showed at most the 50 most recent
   * rows AND PRESENTED THEM AS THE COMPLETE SET — a tenant with 300 clients saw
   * 50 with no indication of the rest. The server now sends `meta` alongside
   * `data`; `hasMore` is the flag a list screen needs to stop lying.
   */
  limit: number | null;
  offset: number | null;
  hasMore: boolean;
  /**
   * The raw `meta` object from the response, or `null` when the server did
   * not send one.
   *
   * The typed fields above (`total`, `limit`, `offset`, `hasMore`) cover what
   * a paginated list wants; endpoints that need MORE meta — e.g.
   * `/audit/my-feed` reports `window: '24h' | 'all_time'` so the widget can
   * label its section head honestly — read it from here instead of every
   * caller re-fetching the response.
   *
   * `unknown` on the values because different endpoints ship different meta
   * shapes and this is the escape hatch, not a schema.
   */
  meta: Record<string, unknown> | null;
};

/**
 * The `code` on an `ApiError` that means "we never got an answer".
 *
 * Status is 0, because there was no HTTP status — nothing came back. Everything
 * downstream (`isNetworkError`, the connection screen, the outbox) keys off
 * this rather than sniffing for `TypeError`, whose message text differs across
 * every browser ("Failed to fetch", "NetworkError when attempting to fetch
 * resource.", "Load failed") and is therefore not something to match on.
 */
export const NETWORK_DOWN = "NETWORK_DOWN";

/**
 * Read a response body as JSON, without letting a gateway's HTML page turn
 * into "Unexpected token '<'".
 *
 * THE FAILURE (audit 08/12/2026). This was a bare `JSON.parse(text)`. Behind
 * Cloudflare and nginx, a 502/503/504/52x or a challenge page arrives as HTML,
 * the parse threw a SyntaxError, and the status was lost with it: the outbox
 * rethrew instead of queueing (the write was LOST), the clock showed
 * "Unexpected token '<'", and nothing was reported.
 *
 * Now an unreadable body is `ApiError(BAD_RESPONSE, status)` carrying the real
 * status, so `isNetworkError` still sees a gateway status and the outbox queues.
 * It is reported here, once, because the server never saw the request.
 */
function parseBody(text: string, status: number, method: string, path: string, requestId?: string): any {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const err = new ApiError(
      BAD_RESPONSE,
      GATEWAY_DOWN.has(status)
        ? tv("The server did not answer (status {{status}}). Try again in a moment.", { status })
        : tv("The server sent an answer this screen could not read (status {{status}}).", { status }),
      status,
    );
    err.method = method;
    err.path = path;
    err.requestId = requestId;
    reportFailure(err, {
      where: "api-client",
      // A gateway page during an outage belongs to the unreachable spell's one
      // report; only an unreadable answer from a LIVE server is an error here.
      severity: GATEWAY_DOWN.has(status) ? "notice" : "error",
      detail: { body_start: text.slice(0, 80) },
    });
    throw err;
  }
}

/**
 * True when the failure was the connection, not a decision the server made.
 *
 * THE DISTINCTION IS THE WHOLE POINT. A 403 and a dead wifi both used to render
 * the same red "Something went wrong." box; only one of them is fixed by
 * waiting, and only one of them should ever show the connection screen. A 500
 * is deliberately NOT a network error — the server answered, so the network is
 * demonstrably fine, and telling the user their internet is down when we have a
 * bug sends them to reboot a router that is working perfectly.
 */
export function isNetworkError(e: unknown): boolean {
  return (
    e instanceof ApiError &&
    // A paused paid service (424, Retry-After 900) is the app up and answering:
    // never the connection screen, never queued for replay. Its status keeps it
    // out of GATEWAY_DOWN; the code check says so in words, whatever the status.
    e.code !== SERVICE_PAUSED &&
    (e.code === NETWORK_DOWN || GATEWAY_DOWN.has(e.status))
  );
}

/**
 * `fetch`, with the connection monitor wired to the outcome.
 *
 * A rejected fetch is the ONLY signal a browser gives that a request never
 * landed — there is no status, no body, and no way from here to tell "the wifi
 * died" from "DNS failed" from "the request left and the response was lost on
 * the way back". That last case is why the outbox stores an idempotency key
 * rather than simply re-sending: this layer honestly cannot promise the write
 * did not happen, so the server is given what it needs to make the replay safe.
 */
export async function send(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (cause) {
    // An aborted request is the caller changing its mind (a cancelled query, an
    // unmounted screen), not the network failing. Reporting it as a drop would
    // put the whole app on the offline screen every time someone navigated away
    // from a slow list.
    if (cause instanceof DOMException && cause.name === "AbortError")
      throw cause;
    reportUnreachable();
    throw new ApiError(
      NETWORK_DOWN,
      tr("Can't reach the server: you appear to be offline."),
      0,
    );
  }
  if (GATEWAY_DOWN.has(res.status)) {
    // A 502/503/504 comes from the proxy in front of the app, which means the
    // browser's connection is fine but ours is not. Same user experience, same
    // recovery, so it takes the same path — but the real status is preserved on
    // the error so a support conversation can tell the two apart.
    reportUnreachable(res.status);
  } else {
    reportReachable();
  }
  return res;
}

/**
 * Read an answer's body, with the connection monitor wired to the outcome.
 *
 * THE FAILURE (fault e48e2849, 22/12/2026). `send` covers a request that never
 * got an answer. An answer whose headers arrive and whose body is then cut off
 * passes `send`, and `res.text()` rejects with the browser's own bare
 * `TypeError: Failed to fetch`: the person read "Something went wrong." with
 * nothing to bring the screen back, the outbox did not queue the write, and it
 * was filed as a bug in our code. It is the same event as a request that never
 * landed, so it is the same error: the connection screen, and a reload by
 * itself once the server answers again (owner's decision, 23/12/2026).
 *
 * @example const text = await readBody(() => res.text());
 */
export async function readBody<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (cause) {
    // The caller changed its mind, as in `send`.
    if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
    throw offlineError();
  }
}

/**
 * The full request, returning headers as well as the unwrapped body.
 *
 * `api()` is this with the metadata dropped. List screens that need to page
 * want the count, so it cannot simply be discarded here — but every existing
 * caller expects the bare payload, hence the two entry points.
 */
export async function apiPaged<T = unknown>(
  path: string,
  opts: Opts = {},
): Promise<Paged<T>> {
  const { body, auth = true, retry = true, headers, ...rest } = opts;
  // Locked: nothing behind the blur may act, and a locked tab must not spend
  // the next hour firing polls that 401.
  if (auth && tokenStore.isLocked()) throw lockedError();
  const h = new Headers(headers);
  if (body !== undefined) h.set("Content-Type", "application/json");
  h.set("X-Praxis-Env", tokenStore.getEnv());
  if (auth) {
    const t = tokenStore.getAccess();
    if (t) h.set("Authorization", `Bearer ${t}`);
  }

  const res = await send(`/api${path}`, {
    ...rest,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (res.status === 401 && auth && retry) {
    const ok = await tryRefresh();
    if (ok) return apiPaged<T>(path, { ...opts, retry: false });
    if (lastRefreshOffline) throw offlineError();
    // Refresh failed: the session is gone (idle timeout, revoked, or the refresh
    // token no longer valid). Ending it here is what stops the app sitting on a
    // dead token showing "token expired" until the user signs out by hand.
    // The error still throws, so the caller's own handling is unchanged.
    endSession();
  }

  const method = String(rest.method || "GET").toUpperCase();
  const requestId = res.headers.get("X-Request-Id") || undefined;
  const text = await readBody(() => res.text());
  const json = parseBody(text, res.status, method, path, requestId);

  if (!res.ok) {
    const err = (json && json.error) || {};
    const e = new ApiError(
      err.code || "ERROR",
      serverWords(err.message) || res.statusText || tv("Request failed (status {{status}})", { status: res.status }),
      res.status,
      err.fields ?? err.details,
    );
    e.method = method;
    e.path = path;
    e.requestId = requestId;
    e.said = err.message;
    // A 5xx the server answered: recorded at `notice` (the server has its own
    // fault). Refusals and input mistakes (4xx) are filtered out inside.
    reportFailure(e, { where: "api-client" });
    throw e;
  }
  if (method !== "GET") {
    noteSave();
    noteWrite(path);
  }
  // Endpoints wrap payloads as { data: ... }; unwrap when present.
  //
  // Envelope-aware: the ~25 action endpoints wrapped with withResult() speak
  // { ok, changed, data?, message? } — for those, hand the envelope back
  // WHOLE so useAction can distinguish changed:true from changed:false. Any
  // response with an `ok` AND a `changed` key is such an envelope; that pair
  // was not a shape any pre-envelope endpoint returned, so this is safe.
  // useAction (client/src/lib/use-action.ts) does its own envelope unwrapping
  // downstream.
  const isEnvelope =
    json && typeof json === "object" && "ok" in json && "changed" in json;
  const data = (
    isEnvelope ? (json as unknown) : json && "data" in json ? json.data : json
  ) as T;

  // API F-26: `meta` in the body is the primary source now. The header is kept
  // as a fallback because it is absent CROSS-ORIGIN unless the API lists it in
  // CORS `exposedHeaders`, and because endpoints that do not go through the
  // shared CRUD kit send neither — in which case `total` is null and the caller
  // falls back to a single page rather than breaking.
  const meta = (json && json.meta) || null;
  const raw = res.headers.get("X-Total-Count");
  const parsed = raw === null ? NaN : Number(raw);
  const headerTotal = Number.isFinite(parsed) ? parsed : null;
  const total = typeof meta?.total === "number" ? meta.total : headerTotal;

  return {
    data,
    total,
    limit: typeof meta?.limit === "number" ? meta.limit : null,
    offset: typeof meta?.offset === "number" ? meta.offset : null,
    // Only ever true when the server actually said so. Inferring "more" from a
    // full-looking page would guess wrong on a list whose length happens to
    // equal the limit, and a pager that offers a next page that does not exist
    // is worse than no pager.
    hasMore: meta?.has_more === true,
    // Escape hatch for endpoints whose meta carries fields beyond the four
    // typed above (`/audit/my-feed` uses this for its `window` flag). See the
    // `Paged<T>.meta` doc — this is intentionally raw, not schematised.
    meta:
      meta && typeof meta === "object"
        ? (meta as Record<string, unknown>)
        : null,
  };
}

export async function api<T = unknown>(
  path: string,
  opts: Opts = {},
): Promise<T> {
  return (await apiPaged<T>(path, opts)).data;
}

/**
 * How long an upload may go without a single byte of progress, or without an
 * answer once the bytes are all sent, before it is stopped. NOT a total limit:
 * a big scan on a slow corridor link may take minutes and must be allowed to,
 * so the clock restarts on every progress event (audit 08/12/2026: there was no
 * timeout at all, and a stalled upload sat at 40% forever).
 */
export const UPLOAD_STALL_MS = 90_000;

/** A sentence for an upload the server refused without our JSON. */
function uploadFailureMessage(status: number): string {
  if (status === 413) return tr("That file is too large for the server to accept.");
  if (GATEWAY_DOWN.has(status))
    return tv("The server did not answer in time (status {{status}}). Try the upload again.", { status });
  return tv("The upload did not go through (status {{status}}). Try again.", { status });
}

/**
 * JSON request with real browser upload progress. `fetch` deliberately does not
 * expose upload progress, so file uploads use XHR while keeping the same auth,
 * tenant header, response unwrapping and one-time refresh semantics as `api()`.
 */
export async function apiWithProgress<T = unknown>(
  path: string,
  opts: Opts = {},
  onProgress?: (percent: number) => void,
): Promise<T> {
  const { body, auth = true, retry = true, headers, signal, ...rest } = opts;
  const method = String(rest.method || "GET");
  const multipart = isMultipart(body);
  if (auth && tokenStore.isLocked()) throw lockedError();

  // An upload in progress is the person working, however long it takes on a
  // slow link: the screen must not lock under it (lib/activity.ts).
  const release = activity.hold();
  let stall: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timedOut = false;
    const armStall = () => {
      clearTimeout(stall);
      stall = setTimeout(() => {
        timedOut = true;
        xhr.abort();
      }, UPLOAD_STALL_MS);
    };
    xhr.open(method, `/api${path}`);
    const h = new Headers(headers);
    // Multipart sets its own Content-Type, boundary included — see isMultipart.
    if (isPiece(body)) h.set("Content-Type", "application/octet-stream");
    else if (body !== undefined && !multipart) h.set("Content-Type", "application/json");
    h.set("X-Praxis-Env", tokenStore.getEnv());
    if (auth) {
      const t = tokenStore.getAccess();
      if (t) h.set("Authorization", `Bearer ${t}`);
    }
    h.forEach((value, key) => xhr.setRequestHeader(key, value));

    onProgress?.(0);
    armStall();
    xhr.upload.onprogress = (event) => {
      armStall();
      if (event.lengthComputable)
        onProgress?.(
          Math.min(99, Math.round((event.loaded / event.total) * 100)),
        );
    };
    xhr.onerror = () => {
      clearTimeout(stall);
      reportUnreachable();
      reject(
        new ApiError(
          NETWORK_DOWN,
          tr("Can't reach the server: you appear to be offline."),
          0,
        ),
      );
    };
    xhr.onabort = () => {
      clearTimeout(stall);
      if (!timedOut) {
        reject(new ApiError("UPLOAD_ABORTED", tr("The upload was cancelled."), 0));
        return;
      }
      const err = new ApiError(
        TIMEOUT,
        tr("The upload stopped making progress, so it was stopped. Check the connection and try again."),
        0,
      );
      err.method = method;
      err.path = path;
      reportFailure(err, { where: "upload", kind: "upload" });
      reject(err);
    };
    xhr.onload = async () => {
      clearTimeout(stall);
      const text = xhr.responseText || "";
      const requestId = xhr.getResponseHeader("X-Request-Id") || undefined;
      let json: unknown = null;
      let unreadable = false;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* @silent:parse — a gateway's HTML page; handled as BAD_RESPONSE below */
        unreadable = true;
      }

      if (xhr.status === 401 && auth && retry) {
        const ok = await tryRefresh();
        if (!ok && lastRefreshOffline) {
          reject(offlineError());
          return;
        }
        if (ok) {
          try {
            resolve(
              await apiWithProgress<T>(
                path,
                { ...opts, retry: false },
                onProgress,
              ),
            );
          } catch (e) {
            reject(e);
          }
          return;
        }
        endSession();
      }

      if (unreadable) {
        if (GATEWAY_DOWN.has(xhr.status)) reportUnreachable(xhr.status);
        const err = new ApiError(BAD_RESPONSE, uploadFailureMessage(xhr.status), xhr.status);
        err.method = method;
        err.path = path;
        err.requestId = requestId;
        reportFailure(err, {
          where: "upload",
          kind: "upload",
          // 413 is a size limit we set ourselves (nginx), still worth knowing.
          severity: GATEWAY_DOWN.has(xhr.status) ? "notice" : "error",
          detail: { body_start: text.slice(0, 80) },
        });
        reject(err);
        return;
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        reportReachable();
        onProgress?.(100);
        noteSave();
        noteWrite(path);
        const data = (
          json && typeof json === "object" && "data" in json
            ? (json as { data: T }).data
            : json
        ) as T;
        resolve(data);
        return;
      }

      const err =
        json && typeof json === "object" && "error" in json
          ? (
              json as {
                error?: {
                  code?: string;
                  message?: string;
                  fields?: FieldErrors;
                };
              }
            ).error || {}
          : {};
      const failure = new ApiError(
        err.code || "ERROR",
        serverWords(err.message) || xhr.statusText || uploadFailureMessage(xhr.status),
        xhr.status,
        err.fields,
      );
      failure.method = method;
      failure.path = path;
      failure.requestId = requestId;
      failure.said = err.message;
      reportFailure(failure, { where: "upload", kind: "upload" });
      reject(failure);
    };

    // Cancellation. An upload is the one request a user genuinely wants to be
    // able to stop — they picked the wrong file, or it is taking too long on a
    // bad connection — and without this the bytes keep going regardless of what
    // the UI shows.
    if (signal) {
      if (signal.aborted) {
        clearTimeout(stall);
        xhr.abort();
        return;
      }
      signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }

    xhr.send(
      body === undefined
        ? undefined
        : multipart || isPiece(body)
          ? (body as FormData | Blob)
          : JSON.stringify(body),
    );
  }).finally(() => {
    clearTimeout(stall);
    release();
  });
}

/**
 * Upload one file as multipart/form-data, with real progress.
 *
 * `fields` are sent alongside the file as ordinary form fields; values are
 * stringified, and an object or array is JSON-encoded so a route can carry
 * structured metadata beside the bytes without a second request.
 */
export function uploadFile<T = unknown>(
  path: string,
  file: File,
  {
    field = "file",
    fields = {},
    onProgress,
    signal,
    auth,
    headers,
  }: {
    field?: string;
    fields?: Record<string, unknown>;
    onProgress?: (percent: number) => void;
    signal?: AbortSignal;
    /** `auth: false` with a credential of its own in `headers` (a call's key). */
    auth?: boolean;
    headers?: HeadersInit;
  } = {},
): Promise<T> {
  const form = new FormData();
  form.append(field, file, file.name);
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    form.append(
      key,
      typeof value === "object" ? JSON.stringify(value) : String(value),
    );
  }
  return apiWithProgress<T>(
    path,
    { method: "POST", body: form, signal, auth, headers },
    onProgress,
  );
}

export const tenant = <T = unknown>(p: string, o?: Opts) =>
  api<T>(`/tenant${p}`, o);
export const tenantWithProgress = <T = unknown>(
  p: string,
  body: unknown,
  onProgress: (percent: number) => void,
  /** POST unless told otherwise. An amend — a re-stated licence, a corrected
   *  number — is a PATCH, and sending it as a POST would open a second row for
   *  the same card rather than updating the one on file. */
  method: "POST" | "PATCH" | "PUT" = "POST",
) => apiWithProgress<T>(`/tenant${p}`, { method, body }, onProgress);
export const tenantPaged = <T = unknown>(p: string, o?: Opts) =>
  apiPaged<T>(`/tenant${p}`, o);
export const platform = <T = unknown>(p: string, o?: Opts) =>
  api<T>(`/platform${p}`, o);

/** A failed file request, named and reported like any other call (5xx only). */
function fileFailure(code: string, message: string, res: Response, method: string, path: string, fields?: FieldErrors): ApiError {
  const e = new ApiError(code, message || tv("Request failed (status {{status}})", { status: res.status }), res.status, fields);
  e.method = method;
  e.path = path;
  e.requestId = res.headers.get("X-Request-Id") || undefined;
  reportFailure(e, { where: "file" });
  return e;
}

/**
 * Fetch a binary endpoint (auth + env headers) and trigger a browser download.
 * Used for file exports (csv/xlsx/pdf) where the response is a blob, not JSON —
 * a plain <a href> can't carry the Bearer token, so this fetches then saves.
 */
export async function download(path: string, filename: string): Promise<void> {
  const headers = () => {
    const h = new Headers();
    h.set("X-Praxis-Env", tokenStore.getEnv());
    const t = tokenStore.getAccess();
    if (t) h.set("Authorization", `Bearer ${t}`);
    return h;
  };
  let res = await send(`/api${path}`, { headers: headers() });
  // An access token lasts fifteen minutes. `api()` refreshes on a 401 and asks
  // again; a download did not, so the first click after a quiet spell failed
  // and the second (after some other call had refreshed it) worked (B-08).
  if (res.status === 401 && (await tryRefresh())) {
    res = await send(`/api${path}`, { headers: headers() });
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "" /* @silent:parse — no body to read; the status still names the failure */);
    let message = res.statusText;
    try {
      const j = body ? JSON.parse(body) : null;
      message = serverWords(j?.error?.message) || message;
    } catch {
      /* @silent:parse — non-JSON body */
    }
    throw fileFailure("DOWNLOAD_FAILED", message, res, "GET", path);
  }
  const blob = await readBody(() => res.blob());
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Not revoked on the spot: the click only STARTS the download, and Firefox
  // and Safari read the blob after it returns, so a URL revoked in the same
  // tick can cancel the file that was asked for (B-08).
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export const tenantDownload = (p: string, filename: string) =>
  download(`/tenant${p}`, filename);

/**
 * Fetch a gated binary endpoint and return an object URL for it.
 *
 * WHY THIS EXISTS AND `<img src>` DOES NOT. Auth here is a Bearer token in a
 * header, and a plain `src` attribute cannot carry one — the browser issues its
 * own credential-free request and gets a 401. Public assets (a tenant logo, an
 * avatar) are served unauthenticated under /media and need none of this; a
 * private conversation's attachments are the opposite, so the bytes are
 * fetched like any other API call and handed to the element as a blob.
 *
 * The caller MUST revoke the returned URL when it is done, or the whole blob
 * stays pinned in memory for the life of the document — on a thread somebody
 * scrolls through all day that is a leak with teeth. `useObjectUrl` in the chat
 * feature is the hook that does it.
 *
 * Server-side `Cache-Control: private, max-age=…` still applies, so scrolling a
 * photo back into view re-reads the HTTP cache rather than the network.
 */
export async function fetchObjectUrl(path: string, signal?: AbortSignal): Promise<string> {
  return URL.createObjectURL(await fetchBlob(path, signal));
}

/**
 * As `fetchObjectUrl`, but hands back the BLOB rather than a URL for it.
 *
 * Because a caller sometimes has to know what actually arrived. An object URL
 * is opaque: hand one to an <audio> and a server that answered 200 with the
 * SPA's index.html — an auth redirect, a proxy rule, a route that stopped
 * matching — is indistinguishable from a codec this browser lacks. Both render
 * as "can't play this", which is the sentence that has sent people hunting the
 * wrong fault for weeks.
 *
 * `res.ok` does not cover it either: the failure being guarded against here is
 * a 200 whose body is the wrong KIND of thing, and only the bytes can say so.
 * See `features/comms/chat/clip-source.ts`, which sniffs the container.
 */
export async function fetchBlob(path: string, signal?: AbortSignal, body?: unknown): Promise<Blob> {
  const res = await fileResponse(path, { signal, body });
  return readBody(() => res.blob());
}

/** A file route's answer once it is a good one: signed in, refreshed once, and a refusal in the server's words. */
async function fileResponse(path: string, { signal, body, range }: { signal?: AbortSignal; body?: unknown; range?: string }): Promise<Response> {
  const method = body === undefined ? "GET" : "POST";
  const ask = () => {
    const h = new Headers();
    if (body !== undefined) h.set("Content-Type", "application/json");
    if (range) h.set("Range", range);
    h.set("X-Praxis-Env", tokenStore.getEnv());
    const t = tokenStore.getAccess();
    if (t) h.set("Authorization", `Bearer ${t}`);
    return send(`/api${path}`, { method, headers: h, signal, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  };
  let res = await ask();
  // As `download`: a preview opened after a long spell of typing has a token
  // that ran out meanwhile.
  if (res.status === 401 && (await tryRefresh())) res = await ask();
  if (!res.ok) {
    // What the server says is wrong with a page made from unsaved work is the
    // one thing its writer can act on.
    const said = await res.json().catch(() => null /* @silent:parse, a file route may answer without words */);
    const { code, message, fields } = (said && said.error) || {};
    throw fileFailure(code || "FETCH_FAILED", message || res.statusText || tr("Could not load that file"), res, method, path, fields);
  }
  return res;
}

/**
 * The bytes from `from` up to `to` (not included) of a stored file, so a long
 * PDF is read a few pages at a time. The server may answer with less than was
 * asked (send-range.js caps a slice), or with the whole file where something on
 * the way dropped the range.
 */
export async function tenantRange(path: string, from: number, to: number, signal?: AbortSignal): Promise<Uint8Array> {
  const out = new Uint8Array(to - from);
  let have = 0;
  while (have < out.length) {
    const res = await fileResponse(`/tenant${path}`, { signal, range: `bytes=${from + have}-${to - 1}` });
    const got = new Uint8Array(await readBody(() => res.arrayBuffer()));
    if (res.status !== 206) return got.slice(from, to);
    if (!got.length) break;
    out.set(got.subarray(0, out.length - have), have);
    have += got.length;
  }
  return out;
}
export const tenantBlob = (p: string, signal?: AbortSignal) => fetchBlob(`/tenant${p}`, signal);
/** As `tenantBlob`, for a file made from what is on screen and not saved yet: the body is posted. */
export const tenantBlobPost = (p: string, body: unknown, signal?: AbortSignal) => fetchBlob(`/tenant${p}`, signal, body);
export const tenantObjectUrl = (p: string, signal?: AbortSignal) =>
  fetchObjectUrl(`/tenant${p}`, signal);

/**
 * As `download`, but POSTs a JSON body first.
 *
 * `download` covers the usual export: a GET whose parameters fit in a query
 * string. This is for the case where the thing being exported IS the payload —
 * the assistant's Excel export sends the table rows it lifted out of an answer,
 * which are far too large for a URL and are not addressable by an id because
 * they were never persisted anywhere.
 *
 * Deliberately a sibling rather than an option on `download`: the two differ in
 * method, body and content-type, and the call sites read better naming which
 * one they mean than passing a flag.
 */
export async function downloadPost(
  path: string,
  body: unknown,
  filename: string,
): Promise<void> {
  const h = new Headers({ "Content-Type": "application/json" });
  h.set("X-Praxis-Env", tokenStore.getEnv());
  const t = tokenStore.getAccess();
  if (t) h.set("Authorization", `Bearer ${t}`);
  const res = await send(`/api${path}`, {
    method: "POST",
    headers: h,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const raw = await res.text().catch(() => "" /* @silent:parse — no body to read; the status still names the failure */);
    let message = res.statusText;
    try {
      const j = raw ? JSON.parse(raw) : null;
      message = serverWords(j?.error?.message) || message;
    } catch {
      /* @silent:parse — non-JSON body; keep the status text */
    }
    throw fileFailure("DOWNLOAD_FAILED", message, res, "POST", path);
  }
  const url = URL.createObjectURL(await readBody(() => res.blob()));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** `downloadPost` on the tenant API, mirroring `tenantDownload` over `download`. */
export const tenantDownloadPost = (
  p: string,
  body: unknown,
  filename: string,
) => downloadPost(`/tenant${p}`, body, filename);
