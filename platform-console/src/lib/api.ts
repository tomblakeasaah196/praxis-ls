// Typed client for /api/platform. Envelopes: success { data }, error
// { error: { code, message, fields? } }. Stateless Bearer token + refresh token:
// on a 401 the client transparently exchanges the refresh token for a fresh
// access token (POST /auth/refresh) and retries; only if THAT fails does it
// clear the session and bounce to login. Keeps an admin signed in past the short
// access TTL instead of getting kicked out on the next request.
import type { CompanyWall, DomainDnsRow, LoginResult, PaperFamily, PaperLanguage, PlatformUser, SupportAttachment, SupportTicket, TenantLanguages } from "./types";

import { reportReachable } from "./reachability";
import { reportCaught } from "./error-reporting";

const LS = { token: "praxis_pc_token", refresh: "praxis_pc_refresh", user: "praxis_pc_user" };

/**
 * Where the API is, decided when the console is BUILT, never typed by a person.
 *
 * Served by the main server (its fallback copy), the API is the same origin.
 * Served by the ops server (doc/OPS_ADMIN_CONSOLE.md), the build sets
 * VITE_PLATFORM_API_BASE to the main server's https://praxisls.com/api/platform:
 * the ops server has no API, and passing calls through it from Phoenix would
 * add a transatlantic round trip to every click.
 *
 * The login page used to carry an "API Endpoint" box whose value was saved in
 * the browser. Anyone at the keyboard could point the console, and the
 * password typed next, at another server. It is gone, and so is the saved
 * value: a console that remembered admin.praxisls.com/api/platform would call
 * the ops server for data after the move.
 */
const BUILT_BASE = (import.meta.env.VITE_PLATFORM_API_BASE || "").replace(/\/+$/, "");
try {
  localStorage.removeItem("praxis_pc_apibase");
} catch {
  /* @silent:storage: no storage means nothing old to forget */
}

function defaultBase(): string {
  return BUILT_BASE || window.location.origin + "/api/platform";
}

export const session = {
  base: defaultBase(),
  token: localStorage.getItem(LS.token),
  refresh: localStorage.getItem(LS.refresh),
  user: safeParse<PlatformUser>(localStorage.getItem(LS.user)),
};

function safeParse<T>(s: string | null): T | null {
  try {
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
}

/* ── Telling the screens the session changed ────────────────────────────────
 * A window whose token or user changes (here, or in another window) must draw
 * again: the menu is built from the user's capabilities, and the routes from
 * whether there is a token at all. */
const sessionListeners = new Set<() => void>();
let sessionVersion = 0;
function sessionChanged() {
  sessionVersion += 1;
  sessionListeners.forEach((l) => l());
}
export function subscribeSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}
export function getSessionVersion(): number {
  return sessionVersion;
}

/**
 * Is the person beside the token known? A token without them draws "? Signed
 * In" and a menu with every capability-gated page missing (3 Dec 2026: the
 * owner thought Monitoring, Users and Roles had been removed).
 */
export function hasUser(): boolean {
  return !!session.user && !!session.user.platform_user_id && Array.isArray(session.user.capabilities);
}

function storeUser(user: PlatformUser) {
  session.user = user;
  localStorage.setItem(LS.user, JSON.stringify(user));
  sessionChanged();
}

export function saveSession(token: string, refresh: string | null, user: PlatformUser) {
  session.token = token;
  session.refresh = refresh;
  session.user = user;
  localStorage.setItem(LS.token, token);
  if (refresh) localStorage.setItem(LS.refresh, refresh);
  else localStorage.removeItem(LS.refresh);
  localStorage.setItem(LS.user, JSON.stringify(user));
  sessionChanged();
}

export function clearSession() {
  session.token = null;
  session.refresh = null;
  session.user = null;
  localStorage.removeItem(LS.token);
  localStorage.removeItem(LS.refresh);
  localStorage.removeItem(LS.user);
  // The ops server's watch pass belongs to the same person: signing out ends it.
  localStorage.removeItem("praxis_pc_watch_pass");
  sessionChanged();
}

/** Does the signed-in platform user have a capability? (Root Admin gets all,
 *  reflected server-side in the login payload's capabilities.) */
export function can(cap: string): boolean {
  const caps = session.user?.capabilities;
  return Array.isArray(caps) ? caps.includes(cap) : false;
}

/* ── One sign-in shared by every window ─────────────────────────────────────
 *
 * The installed app and a browser tab on the same address share localStorage,
 * and so share one sign-in. On 3 Dec 2026 they did not share its RENEWAL: each
 * window refreshed with the same refresh token when its access token expired.
 * The server rotates refresh tokens and read the second use as a stolen copy,
 * so it ended the whole session; the window that lost cleared the storage, the
 * other kept a token in memory or none, and went on polling without one (58
 * unread-count and 27 errors/recent calls refused in 25 minutes) while every
 * save was refused with "Authorization header missing".
 *
 *   1. localStorage is the one truth. Every call re-reads it, so a token
 *      renewed by another window is used here at once.
 *   2. Renewing takes a lock shared by every window (navigator.locks). Inside
 *      it, a window first checks whether another one has already renewed; only
 *      the first actually calls /auth/refresh. The server also accepts a second
 *      use of the same refresh token for a few seconds (auth.service
 *      REFRESH_GRACE_MS), for browsers without the lock.
 *   3. A session that is really gone ends in every window at once: storage is
 *      cleared, each window hears it (`storage` event) and goes to sign-in, and
 *      no call is ever sent without a token.
 */

/** What a person reads when a call fails because the sign-in is gone. */
export const SIGNED_OUT_MESSAGE = "Your sign-in expired, please sign in again.";
export const SESSION_ENDED = "SESSION_ENDED";

/** Take up whatever another window last wrote. */
let lastStored = "";
function syncFromStorage() {
  const token = localStorage.getItem(LS.token);
  const refresh = localStorage.getItem(LS.refresh);
  const u = localStorage.getItem(LS.user);
  session.token = token;
  session.refresh = refresh;
  session.user = u ? safeParse<PlatformUser>(u) : null;
  const now = `${token}|${refresh}|${u}`;
  if (now !== lastStored) {
    const first = lastStored === "";
    lastStored = now;
    if (!first) sessionChanged();
  }
}

/**
 * To sign-in, from anywhere. Ops Server too: a signed-in person there sees the
 * console's frame and menu, which must not stay up after the session ends
 * (someone using it with only a watch pass has no session to end).
 */
function goToSignIn() {
  if ((window.location.hash || "").startsWith("#/login")) return;
  window.location.hash = "#/login";
}

/** The session is gone: every window signs out together, and polling stops. */
function endSession(): ApiError {
  clearSession();
  goToSignIn();
  const e = new ApiError(SIGNED_OUT_MESSAGE);
  e.code = SESSION_ENDED;
  e.status = 401;
  e.reauth = true;
  return e;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (ev) => {
    if (ev.key !== null && !ev.key.startsWith("praxis_pc_")) return;
    const had = !!session.token;
    syncFromStorage();
    if (had && !session.token) goToSignIn(); // signed out in another window
    else if (!had && session.token && (window.location.hash || "").startsWith("#/login")) {
      window.location.hash = "#/overview"; // signed in in another window
    }
  });
}

type Renewal = "renewed" | "refused" | "unreachable" | "failed";

/** One /auth/refresh call with the newest refresh token. */
async function callRefresh(refreshToken: string): Promise<Renewal> {
  let r: Response;
  try {
    r = await fetch(session.base + "/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
  } catch {
    return "unreachable";
  }
  // A refusal means the session is over; anything else (a rate limit, a
  // server error) is not a reason to sign anyone out.
  if (r.status === 401 || r.status === 403) return "refused";
  if (!r.ok) return "failed";
  const txt = await r.text();
  const j = txt ? safeParse<{ data?: LoginResult }>(txt) : null;
  const d = j && j.data;
  if (!d || !d.access_token) return "failed";
  session.token = d.access_token;
  localStorage.setItem(LS.token, d.access_token);
  if (d.refresh_token) {
    session.refresh = d.refresh_token;
    localStorage.setItem(LS.refresh, d.refresh_token);
  }
  // A renewal carries the person too: keeping it repairs a window that lost them.
  if (d.user && Array.isArray(d.user.capabilities)) storeUser(d.user);
  else sessionChanged();
  return "renewed";
}

/**
 * Renew after `stale` was refused. Under the lock every window shares: if the
 * stored token is no longer `stale`, another window (or an earlier call here)
 * already renewed, and that token is used without calling the server.
 */
let inWindow: Promise<Renewal> | null = null;
async function renew(stale: string | null): Promise<Renewal> {
  const run = async (): Promise<Renewal> => {
    syncFromStorage();
    if (session.token && session.token !== stale) return "renewed";
    if (!session.refresh) return "refused";
    return callRefresh(session.refresh);
  };
  const locks = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (locks && typeof locks.request === "function") return (await locks.request("praxis-pc-refresh", run)) as Renewal;
  // No shared lock in this browser: at least one renewal per window at a time.
  if (!inWindow) inWindow = run().finally(() => (inWindow = null));
  return inWindow;
}

export class ApiError extends Error {
  code?: string;
  status?: number;
  fields?: Record<string, string[]>;
  reauth?: boolean;
  constructor(message: string) {
    super(message);
    this.name = "ApiError";
  }
}

type ReqOpts = { method?: string; body?: unknown; retry?: boolean };

/** What nginx says when the API behind it is not running. */
const GATEWAY_DOWN = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);

/**
 * A body that is not the JSON we expected (audit 08/12/2026). `safeParse`
 * turned it into null, so a 2xx with an HTML page in it rendered as "nothing
 * here" and a failed one lost its reason. Now it is an ApiError(BAD_RESPONSE)
 * with the real status, reported once as ours.
 */
function badResponse(status: number, path: string): ApiError {
  const e = new ApiError(`The main server sent an answer this screen could not read (status ${status}).`);
  e.code = "BAD_RESPONSE";
  e.status = status;
  reportCaught(e, `api ${path.split("?")[0]}`.slice(0, 80));
  return e;
}

/** Errors carrying this code mean the main server did not answer at all. */
export const MAIN_UNREACHABLE = "MAIN_UNREACHABLE";

function mainUnreachable(status = 0): ApiError {
  reportReachable(false);
  const e = new ApiError("The main server is not answering. Ops Server still shows whether it is up and the backups held on the second server.");
  e.code = MAIN_UNREACHABLE;
  e.status = status;
  return e;
}

export function isMainUnreachable(e: unknown): boolean {
  return e instanceof ApiError && e.code === MAIN_UNREACHABLE;
}

const isAuthPath = (path: string) => path.startsWith("/auth/");

export async function api<T = unknown>(path: string, opts: ReqOpts = {}): Promise<T> {
  syncFromStorage();
  // Never call without a token: that is a certain refusal, and a window
  // polling that way is what the session loss on 3 Dec 2026 looked like.
  if (!session.token && !isAuthPath(path)) throw endSession();
  const sent = session.token;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (sent) headers["Authorization"] = "Bearer " + sent;

  let res: Response;
  try {
    res = await fetch(session.base + path, {
      method: opts.method || "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    // No answer at all: the network, or the main server is down. Say which
    // server, so a screen shows "unreachable" rather than "Failed to fetch".
    throw mainUnreachable();
  }
  if (GATEWAY_DOWN.has(res.status) && !(res.headers.get("content-type") || "").includes("application/json")) {
    // nginx answering for an API that is not there (502/503/504 as HTML).
    throw mainUnreachable(res.status);
  }
  reportReachable(true);

  // Access token expired: renew (once, shared by every window) and retry.
  if (res.status === 401 && !isAuthPath(path)) {
    const r = opts.retry === false ? "refused" : await renew(sent);
    if (r === "renewed") return api<T>(path, { ...opts, retry: false });
    if (r === "unreachable") throw mainUnreachable();
    if (r === "refused") throw endSession();
  }

  const txt = await res.text();
  const json = txt ? safeParse<{ data?: T; error?: { code?: string; message?: string; fields?: Record<string, string[]> } }>(txt) : null;
  if (txt && json === null) throw badResponse(res.status, path);

  if (!res.ok) {
    const err = (json && json.error) || {};
    // The server is up and its database is not: nothing here would load, so it
    // is said the same way, and clears the same way, as the server being away.
    if (res.status === 504 && err.code === "DATABASE_UNAVAILABLE") throw mainUnreachable(504);
    const e = new ApiError(err.message || `Request failed (${res.status})`);
    e.code = err.code;
    e.status = res.status;
    e.fields = err.fields;
    throw e;
  }
  return (json ? (json.data as T) : (null as T));
}

/**
 * Multipart upload with the same auth + one-shot refresh as api(). FormData
 * sets its own Content-Type (boundary included), so no JSON header — the same
 * rule the client's apiWithProgress follows. Used by the support-ticket
 * screenshot path (0105); this console had no uploads before it.
 */
export async function apiUpload<T = unknown>(path: string, file: File, field = "file", fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append(field, file, file.name);
  syncFromStorage();
  if (!session.token) throw endSession();
  const sent = session.token;
  const headers: Record<string, string> = { Accept: "application/json", Authorization: "Bearer " + sent };

  let res: Response;
  try {
    res = await fetch(session.base + path, { method: "POST", headers, body: form });
  } catch {
    throw mainUnreachable();
  }

  if (res.status === 401) {
    const r = await renew(sent);
    if (r === "renewed") return apiUpload<T>(path, file, field, fields);
    if (r === "unreachable") throw mainUnreachable();
    if (r === "refused") throw endSession();
  }

  const txt = await res.text();
  const json = txt ? safeParse<{ data?: T; error?: { code?: string; message?: string } }>(txt) : null;
  if (txt && json === null) throw badResponse(res.status, path);
  if (!res.ok) {
    const err = (json && json.error) || {};
    const e = new ApiError(err.message || `Upload failed (${res.status})`);
    e.code = err.code;
    e.status = res.status;
    throw e;
  }
  return (json ? (json.data as T) : (null as T));
}

/**
 * Bytes of one support attachment, as an object URL for an <img>.
 *
 * An attachment read is capability-gated (support.read), so it carries the
 * Bearer token — which an `src` attribute cannot. Fetch to a blob the way the
 * client's fetchObjectUrl does; the caller revokes.
 */
export async function fetchSupportAttachmentUrl(id: string, signal?: AbortSignal): Promise<string> {
  const headers: Record<string, string> = { Accept: "image/*" };
  if (session.token) headers["Authorization"] = "Bearer " + session.token;
  const res = await fetch(session.base + `/support/attachments/${encodeURIComponent(id)}`, { headers, signal });
  if (!res.ok) throw new ApiError(`Could not load that image (${res.status})`);
  return URL.createObjectURL(await res.blob());
}

/**
 * A token with no known person: ask the main server who it belongs to and keep
 * the answer. Only a REFUSAL (401 or 403) ends the session, in every window.
 * No answer at all is "unreachable"; anything else (a rate limit, a server
 * error, a console newer than the API that has no /me yet) is "failed" and is
 * tried again: none of those says the sign-in is over.
 */
export async function restoreUser(): Promise<"ok" | "unreachable" | "failed" | "ended"> {
  try {
    const u = await api<PlatformUser>("/me");
    if (!u || !u.platform_user_id || !Array.isArray(u.capabilities)) return "failed";
    storeUser(u);
    return "ok";
  } catch (e) {
    if (isMainUnreachable(e)) return "unreachable";
    if (e instanceof ApiError && e.code === SESSION_ENDED) return "ended"; // api() already signed every window out
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
      endSession();
      return "ended";
    }
    return "failed";
  }
}

// Endpoint helpers ----------------------------------------------------------
/** GET /settings/network/turn/effective. */
export type TurnEffective = {
  editable: { host: string; port_tcp: number; transports: string; stun_urls: string };
  host_owned: {
    realm: string;
    external_ip: string;
    listening_ip: string;
    port_udp: number;
    tls_port: number;
    secret_set: boolean;
  };
  configured: boolean;
  source: "vault" | "env";
  /** The shared secret's shape — never the secret. */
  secret: {
    /** `vault` means the console owns it and can rotate it. */
    source: "vault" | "env";
    secret_set: boolean;
    /** True while a previous secret is still being accepted by the relay. */
    rotating: boolean;
    previous_valid_until: string | null;
    last4: string | null;
  };
};

export const platform = {
  login: (email: string, password: string) =>
    api<LoginResult>("/auth/login", { method: "POST", body: { email, password } }),

  tenants: () => api("/tenants"),
  tenant: (slug: string) => api(`/tenants/${encodeURIComponent(slug)}`),
  provision: (body: { slug: string; name: string; plan?: string; subdomain?: string }) =>
    api("/tenants", { method: "POST", body }),
  createAdmin: (slug: string, body: { email: string; name?: string; password: string; role?: string }) =>
    api(`/tenants/${encodeURIComponent(slug)}/admin`, { method: "POST", body }),

  suspend: (slug: string) => api(`/tenants/${encodeURIComponent(slug)}/suspend`, { method: "POST" }),
  resume: (slug: string) => api(`/tenants/${encodeURIComponent(slug)}/resume`, { method: "POST" }),
  goLive: (slug: string) => api(`/tenants/${encodeURIComponent(slug)}/go-live`, { method: "POST" }),
  migrate: (slug: string) => api(`/tenants/${encodeURIComponent(slug)}/migrate`, { method: "POST" }),
  wipeSandbox: (slug: string) => api(`/tenants/${encodeURIComponent(slug)}/sandbox/wipe`, { method: "POST" }),
  seedSandboxDemo: (slug: string) => api(`/tenants/${encodeURIComponent(slug)}/sandbox/seed`, { method: "POST" }),
  setPlan: (slug: string, plan: string) =>
    api(`/tenants/${encodeURIComponent(slug)}/plan`, { method: "PATCH", body: { plan } }),
  setCapacity: (slug: string, tier: string) =>
    api(`/tenants/${encodeURIComponent(slug)}/capacity`, { method: "PATCH", body: { tier } }),
  setSandbox: (slug: string, days: number) =>
    api(`/tenants/${encodeURIComponent(slug)}/sandbox`, { method: "PATCH", body: { days } }),

  // The languages the organisation's papers may be in, per family of papers, and its website with its client portal.
  languages: (slug: string) => api<TenantLanguages>(`/tenants/${encodeURIComponent(slug)}/languages`),
  setLanguages: (slug: string, changed: { papers: Partial<Record<PaperFamily, PaperLanguage[]>>; website?: PaperLanguage[] }) =>
    api<TenantLanguages>(`/tenants/${encodeURIComponent(slug)}/languages`, { method: "PUT", body: changed }),

  // The host travels in the body, not the path: a hostname is full of dots, and
  // a half-encoded path parameter is a 404 nobody can read.
  addDomain: (slug: string, host: string, surface: "erp" | "public") =>
    api(`/tenants/${encodeURIComponent(slug)}/domains`, { method: "POST", body: { host, surface } }),
  // Refused by the server for the primary (sign-in) host and the tenant's last one.
  removeDomain: (slug: string, host: string) =>
    api(`/tenants/${encodeURIComponent(slug)}/domains`, { method: "DELETE", body: { host } }),
  setDomainSurface: (slug: string, host: string, surface: "erp" | "public") =>
    api(`/tenants/${encodeURIComponent(slug)}/domains`, { method: "PATCH", body: { host, surface } }),
  setDomainBase: (slug: string, host: string, base: string) =>
    api(`/tenants/${encodeURIComponent(slug)}/domains/base`, { method: "PATCH", body: { host, base } }),
  // Read-only, safe to repeat: resolves each registered host and reports
  // whether it points at PUBLIC_INGRESS_IP yet.
  domainDns: (slug: string) =>
    api<DomainDnsRow[]>(`/tenants/${encodeURIComponent(slug)}/domains/dns`),

  companyWall: (slug: string) => api<CompanyWall>(`/tenants/${encodeURIComponent(slug)}/company-wall`),
  features: (slug: string) => api(`/tenants/${encodeURIComponent(slug)}/features`),
  setFeature: (slug: string, key: string, state: "on" | "off") =>
    api(`/tenants/${encodeURIComponent(slug)}/features/${encodeURIComponent(key)}`, { method: "PATCH", body: { state } }),
  clearFeature: (slug: string, key: string) =>
    api(`/tenants/${encodeURIComponent(slug)}/features/${encodeURIComponent(key)}`, { method: "DELETE" }),

  plans: () => api("/plans"),
  createPlan: (body: { code: string; name: string; price_setup_xaf?: number; price_yearly_xaf?: number }) =>
    api("/plans", { method: "POST", body }),
  updatePlan: (id: string, body: { name?: string; price_setup_xaf?: number; price_yearly_xaf?: number }) =>
    api(`/plans/${encodeURIComponent(id)}`, { method: "PATCH", body }),
  planFeatures: (id: string) => api(`/plans/${encodeURIComponent(id)}/features`),
  setPlanFeatures: (id: string, features: { feature_key: string; included: boolean }[]) =>
    api(`/plans/${encodeURIComponent(id)}/features`, { method: "PUT", body: { features } }),
  deletePlan: (id: string, replacement?: string) =>
    api(`/plans/${encodeURIComponent(id)}`, { method: "DELETE", body: { replacement } }),

  // RBAC roles + permission matrix
  capabilities: () => api("/catalogue/capabilities"),
  roles: () => api("/roles"),
  createRole: (body: { code: string; name: string; capabilities?: string[] }) =>
    api("/roles", { method: "POST", body }),
  setRolePermissions: (id: string, capabilities: string[]) =>
    api(`/roles/${encodeURIComponent(id)}/permissions`, { method: "PUT", body: { capabilities } }),
  deleteRole: (id: string) => api(`/roles/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Platform users
  users: () => api("/users"),
  createUser: (body: { email: string; full_name?: string; password: string; role?: string }) =>
    api("/users", { method: "POST", body }),
  updateUser: (id: string, body: { full_name?: string; role?: string; is_active?: boolean }) =>
    api(`/users/${encodeURIComponent(id)}`, { method: "PATCH", body }),
  setUserPassword: (id: string, password: string) =>
    api(`/users/${encodeURIComponent(id)}/password`, { method: "POST", body: { password } }),
  deleteUser: (id: string) => api(`/users/${encodeURIComponent(id)}`, { method: "DELETE" }),

  modules: () => api("/catalogue/modules"),
  catalogueFeatures: () => api("/catalogue/features"),

  // Added this session (BE: GET /api/platform/audit).
  audit: (params?: { tenant?: string; limit?: number }) => {
    const q = new URLSearchParams();
    if (params?.tenant) q.set("tenant", params.tenant);
    if (params?.limit) q.set("limit", String(params.limit));
    const qs = q.toString();
    return api(`/audit${qs ? "?" + qs : ""}`);
  },

  // Support & Feedback triage (BE: /api/platform/support/*).
  supportTickets: (params?: { status?: string; kind?: string; tenant?: string }) => {
    const q = new URLSearchParams();
    if (params?.status) q.set("status", params.status);
    if (params?.kind) q.set("kind", params.kind);
    if (params?.tenant) q.set("tenant", params.tenant);
    const qs = q.toString();
    return api(`/support/tickets${qs ? "?" + qs : ""}`);
  },
  setTicketStatus: (id: string, status: string) =>
    api(`/support/tickets/${encodeURIComponent(id)}`, { method: "PATCH", body: { status } }),

  // The conversation (0105): the detail fetch carries the thread + images;
  // a reply answers (or, with internal, keeps it between the team), and a
  // screenshot goes up on its own request for the reply to link.
  supportTicket: (id: string) =>
    api<SupportTicket>(`/support/tickets/${encodeURIComponent(id)}`),
  supportReply: (
    id: string,
    body: { body: string; internal?: boolean; attachment_ids?: string[] },
  ) =>
    api<{ told?: string[]; problem?: string | null }>(`/support/tickets/${encodeURIComponent(id)}/replies`, { method: "POST", body }),
  uploadSupportAttachment: (id: string, file: File) =>
    apiUpload<SupportAttachment>(`/support/tickets/${encodeURIComponent(id)}/attachments`, file),

  // Deploy-wide integrations (S3 / Geoapify / VAPID). Secrets are write-only:
  // reads return presence + last4, writes send { value?, secret? }.
  settings: () => api<PlatformSetting[]>("/settings"),
  /**
   * The call relay as it actually stands: the half the API reads (settable
   * here) and the half coturn was started with (read-only). Both together,
   * because the point of the panel is to see the whole relay without SSH.
   */
  turnEffective: () => api<TurnEffective>("/settings/network/turn/effective"),
  /** Mint a new shared secret. The old one keeps working for one call's
   *  length, so nothing in progress loses its relay. */
  turnRotate: () => api<{ rotated: boolean; previous_valid_until: string }>(
    "/settings/network/turn/rotate", { method: "POST" },
  ),
  putSetting: (section: string, key: string, body: { value?: Record<string, unknown>; secret?: string }) =>
    api<PlatformSetting>(`/settings/${encodeURIComponent(section)}/${encodeURIComponent(key)}`, { method: "PUT", body }),
  /** A ten-minute permission for one switch of the live copy (doc/STANDBY_RUNBOOK.md),
   *  handed to the ops server's watch service, which acts on it. ops.restore. */
  standbyToken: (action: "switch-now" | "switch-back-now") =>
    api<{ token: string; expires_at: string }>("/ops/standby/token", { method: "POST", body: { action } }),
  testSetting: (section: string, key: string) =>
    api<SettingTestResult>(`/settings/${encodeURIComponent(section)}/${encodeURIComponent(key)}/test`, { method: "POST" }),
  generateVapid: (subject?: string) =>
    api<{ public_key: string; subject: string }>("/settings/push/vapid/generate", { method: "POST", body: { subject } }),

  // Deploy-wide AI vendor keys — one shared set every tenant's AI runtime uses.
  aiVendors: () => api<AiVendor[]>("/ai-vendors"),
  setAiVendor: (vendor: string, body: AiVendorInput) =>
    api<AiVendor>(`/ai-vendors/${encodeURIComponent(vendor)}`, { method: "PUT", body }),
  testAiVendor: (vendor: string) =>
    api<SettingTestResult>(`/ai-vendors/${encodeURIComponent(vendor)}/test`, { method: "POST" }),
  // Which chat vendor every tenant's AI tries first. Idempotent PUT, no body.
  setAiChatPrimary: (vendor: string) =>
    api<AiVendor>(`/ai-vendors/${encodeURIComponent(vendor)}/chat-primary`, { method: "PUT" }),
  /** Does the configured Gemini model still exist at Google (calls audit N3)? */
  geminiModelCheck: (refresh = false) =>
    api<GeminiModelCheck>(`/ai-vendors/gemini/model-check${refresh ? "?refresh=1" : ""}`),
  /** The model the dictionary posting suggestion chose for itself (meeting 6, F7). Read-only. */
  dictionaryPostingModel: (refresh = false) =>
    api<PostingModel>(`/ai-vendors/gemini/dictionary-posting-model${refresh ? "?refresh=1" : ""}`),
};

export type PostingModel = {
  status: "ok" | "fallback" | "unconfigured";
  model: string | null;
  fallback_model: string | null;
  chosen_from?: "models.list" | "platform";
  checked_at: string;
  detail?: string | null;
};

export type GeminiModelCheck = {
  status: "ok" | "missing" | "unusable" | "unconfigured" | "error";
  model: string | null;
  checked_at: string;
  detail?: string | null;
  http_status?: number | null;
};

export type AiVendor = {
  vendor: string;
  display_name: string | null;
  endpoint_url: string | null;
  default_model: string | null;
  current_model: string | null;
  is_active: boolean;
  has_key: boolean;
  last_rotated_at: string | null;
  /** The one chat vendor the runtime tries first (at most one row). */
  is_chat_primary: boolean;
  /** Answers /chat/completions, so CAN be primary. Computed by the API from the runtime's list. */
  chat_capable: boolean;
  /** When this vendor last answered a real call (kept 14 days), or null. */
  last_ok_at?: string | null;
  /** The last real call it failed, in the vendor's own words, or null. */
  last_failure?: AiVendorFailure | null;
};
export type AiVendorFailure = { at: string; status: number | null; message: string; streaming: boolean };
/** `null` clears a column; absent leaves it alone. */
export type AiVendorInput = { api_key?: string; display_name?: string | null; endpoint_url?: string | null; default_model?: string | null; current_model?: string | null; is_active?: boolean };

export type PlatformSetting = {
  section: string;
  key: string;
  value: Record<string, unknown>;
  secret_set: boolean;
  last4: string | null;
  version: number;
  updated_at: string;
};
export type SettingTestResult = { ok: boolean; error?: string; status?: number } & Record<string, unknown>;

/* ── Help videos (doc/HELP_CENTER.md §7, §9) ──────────────────────────────── */

export type HelpVideoState = "none" | "draft" | "published" | "stale" | "orphan";
export type HelpVideoFileKind = "video" | "captions_en" | "captions_fr" | "poster";
export type HelpVideoRow = {
  slug: string;
  title: { fr: string; en: string } | null;
  series: string | null;
  part: number | null;
  parts: number | null;
  /** Seconds, as this release's manifest says. */
  duration: number | null;
  audience: string | null;
  routes: string[];
  chapters: number;
  /** The chapters' names, which the folder search looks through. */
  chapter_titles: { fr: string; en: string }[];
  cues: number;
  /** The file names this release expects, from its manifest. */
  files: Record<HelpVideoFileKind, string> | null;
  state: HelpVideoState;
  uploading: boolean;
  file: { revision_id: string; duration: number; video_bytes: number; uploaded_at: string } | null;
  published_at: string | null;
};
/**
 * The folders (doc/HELP_CENTER.md §7.5): Getting Started, then each family of the
 * top bar with every module in it, empty ones included, each with its videos.
 * Worked out from the chapters that link to each video: nothing is set here.
 */
export type HelpVideoFolder = { key: string; label: string; modules: { key: string; label: string; slugs: string[] }[] };
export type HelpRevision = { revision_id: string; piece_bytes: number; limits: Record<HelpVideoFileKind, number>; files: Record<HelpVideoFileKind, string> };
export type HelpUpload = { upload_id: string; kind: HelpVideoFileKind; piece_bytes: number; piece_count: number };
export type HelpMedia = { video: string; captions: { en: string; fr: string }; poster: string; expires_in: number };
export type HelpPreview = {
  slug: string;
  title: { fr: string; en: string };
  duration: number;
  chapters: { n: number; title: { fr: string; en: string }; start: number; end: number }[];
  state: HelpVideoState;
  media: HelpMedia;
};

/**
 * The address a ticketed help file is loaded from. The media route is on the
 * main server beside /api/platform, so it is resolved against the API's own
 * origin: on the ops server the console's own origin has no API.
 */
export function helpMediaUrl(path: string): string {
  return new URL(path, session.base).toString();
}

/** No byte of a piece moved for this long: the connection is gone, so the piece is sent again. */
export const PIECE_STALL_MS = 60_000;
/** The piece is all sent and the server has not answered for this long (nginx gives up at 120 s). */
export const PIECE_ANSWER_MS = 150_000;
/** Sends of one piece before the upload stops and asks for Retry. */
export const PIECE_TRIES = 4;
const PIECE_WAIT_MS = [1_000, 3_000, 9_000];

class PieceLost extends Error {}

/**
 * One send of a piece, over XMLHttpRequest because fetch cannot report the
 * bytes of an upload: a 5 MB piece on a slow line otherwise shows 0 % for
 * minutes, which reads as frozen. A send whose bytes stop moving, or whose
 * answer never comes, is abandoned rather than waited on forever.
 */
function sendPiece(url: string, piece: Blob, token: string, signal: AbortSignal | undefined, onBytes: (n: number) => void) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const finish = (then: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      then();
    };
    const arm = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        xhr.abort();
        finish(() => reject(new PieceLost()));
      }, ms);
    };
    function onAbort() {
      xhr.abort();
      finish(() => reject(new DOMException("The upload was cancelled.", "AbortError")));
    }
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort);
    xhr.open("PUT", url);
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("Authorization", "Bearer " + token);
    xhr.upload.onprogress = (e) => {
      onBytes(e.loaded);
      arm(PIECE_STALL_MS);
    };
    xhr.upload.onload = () => {
      onBytes(piece.size);
      arm(PIECE_ANSWER_MS);
    };
    xhr.onload = () => finish(() => resolve({ status: xhr.status, text: xhr.responseText }));
    xhr.onerror = () => finish(() => reject(new PieceLost()));
    arm(PIECE_STALL_MS);
    xhr.send(piece);
  });
}

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new DOMException("The upload was cancelled.", "AbortError"));
    }, { once: true });
  });

/**
 * One piece of a file, as raw bytes, with the same auth and one-shot refresh as
 * api(). A <video> file is sent in pieces of 5 MiB so a 100 MB upload never
 * rides on one request, and so a lost piece is sent again alone: R2 keeps the
 * last copy of a part number, so a second send of the same piece is harmless.
 */
async function apiPiece<T = unknown>(path: string, piece: Blob, signal?: AbortSignal, onBytes: (n: number) => void = () => {}): Promise<T> {
  let renewed = false;
  for (let attempt = 1; ; attempt += 1) {
    syncFromStorage();
    if (!session.token) throw endSession();
    const sent = session.token;
    let res: { status: number; text: string } | null = null;
    try {
      res = await sendPiece(session.base + path, piece, sent, signal, onBytes);
    } catch (e) {
      if (signal?.aborted || !(e instanceof PieceLost)) throw e;
    }
    if (res && res.status === 401 && !renewed) {
      renewed = true;
      const r = await renew(sent);
      if (r === "renewed") { attempt -= 1; continue; }
      if (r === "unreachable") throw mainUnreachable();
      if (r === "refused") throw endSession();
    }
    // Lost on the way, or the server or the proxy in front of it failed: send it again.
    if (!res || res.status === 502 || res.status === 503 || res.status === 504) {
      onBytes(0);
      if (attempt >= PIECE_TRIES) {
        const e = new ApiError(`A piece of this file did not get through after ${PIECE_TRIES} tries. Check the connection, then press Retry.`);
        e.code = "PIECE_LOST";
        e.status = res ? res.status : 0;
        throw e;
      }
      await pause(PIECE_WAIT_MS[attempt - 1] ?? 9_000, signal);
      continue;
    }
    const json = res.text ? safeParse<{ data?: T; error?: { code?: string; message?: string } }>(res.text) : null;
    if (res.status < 200 || res.status >= 300) {
      const err = (json && json.error) || {};
      const e = new ApiError(err.message || `Upload failed (${res.status})`);
      e.code = err.code;
      e.status = res.status;
      throw e;
    }
    return json ? (json.data as T) : (null as T);
  }
}

type SendContext = { onProgress: (percent: number) => void; signal: AbortSignal };

/**
 * A whole file, piece after piece. One at a time: R2 wants every piece but the
 * last the same size, and order keeps it simple. The bar follows the bytes as
 * they leave, not only the pieces the server has taken.
 */
async function sendPieces(file: File, up: { piece_bytes: number; piece_count: number }, pathOf: (n: number) => string, ctx: SendContext) {
  let done = 0;
  for (let n = 1; n <= up.piece_count; n += 1) {
    const piece = file.slice((n - 1) * up.piece_bytes, Math.min(file.size, n * up.piece_bytes));
    await apiPiece(pathOf(n), piece, ctx.signal, (bytes) => ctx.onProgress(((done + bytes) / file.size) * 100));
    done += piece.size;
    ctx.onProgress((done / file.size) * 100);
  }
}

const hv = (slug: string) => `/help-videos/${encodeURIComponent(slug)}`;

export const helpVideos = {
  list: () => api<HelpVideoRow[]>("/help-videos"),
  folders: () => api<HelpVideoFolder[]>("/help-videos/folders"),
  preview: (slug: string) => api<HelpPreview>(`${hv(slug)}/preview`),
  startRevision: (slug: string) => api<HelpRevision>(`${hv(slug)}/revisions`, { method: "POST" }),
  finishRevision: (slug: string, revisionId: string) =>
    api<HelpVideoRow>(`${hv(slug)}/revisions/${revisionId}/finish`, { method: "POST" }),
  setState: (slug: string, state: "draft" | "published") => api<HelpVideoRow>(hv(slug), { method: "PATCH", body: { state } }),
  remove: (slug: string) => api<{ slug: string; removed: true }>(hv(slug), { method: "DELETE" }),

  /**
   * One file of a revision, start to finish: open it, send its pieces in
   * order, then ask the server to check it. Progress counts the bytes as they
   * are sent; the engine holds it under 100 until the check has passed.
   */
  async uploadFile(
    slug: string,
    revisionId: string,
    kind: HelpVideoFileKind,
    file: File,
    ctx: SendContext,
  ) {
    const up = await api<HelpUpload>(`${hv(slug)}/revisions/${revisionId}/uploads`, {
      method: "POST",
      body: { kind, bytes: file.size, name: file.name },
    });
    await sendPieces(file, up, (n) => `${hv(slug)}/uploads/${up.upload_id}/pieces/${n}`, ctx);
    return api<{ kind: HelpVideoFileKind; bytes: number; duration?: number }>(`${hv(slug)}/uploads/${up.upload_id}/finish`, { method: "POST" });
  },
};

/* Learning: the official texts every company reads (doc/DOCUMENT_LIBRARY.md §12). */

export type ReferenceLanguage = "fr" | "en" | "both";
export type ReferenceFile = {
  file_id: string;
  /** People read it now; one that is not live waits for Publish. */
  live: boolean;
  file_name: string;
  bytes: number;
  pages: number | null;
  language: ReferenceLanguage | null;
  /** The language its own words are in, as the app read them. */
  language_found: ReferenceLanguage | null;
  source_name: string | null;
  source_url: string | null;
  right_to_share: "official" | "permission" | null;
  permission_note: string | null;
  words_state: "reading" | "ready" | "scan" | "locked" | "failed";
  /** The reading of the pages that are pictures; null when there is none. `left_ms`: null until the first is done. */
  scan: { state: "reading" | "ready" | "skipped" | "failed"; total: number; done: number; hard: number; left_ms: number | null } | null;
};
export type ReferenceEdition = {
  edition_id: string;
  label: string | null;
  text_date: string | null;
  state: "draft" | "published" | "replaced";
  files: ReferenceFile[];
};
export type ReferenceMissing = "label" | "text_date" | "file" | "reading" | "locked" | "language" | "source" | "right" | "permission" | "both_alone" | "twice";
export type ReferenceDocument = {
  document_id: string;
  title_en: string | null;
  title_fr: string | null;
  topic: string;
  region: string;
  /** What every company reads, or null when nothing is published. */
  edition: ReferenceEdition | null;
  /** The next edition, being prepared. */
  draft: ReferenceEdition | null;
  earlier: ReferenceEdition[];
  /** What still stands before Publish, worked out by the server. */
  missing: ReferenceMissing[];
};
export type ReferenceShelf = {
  documents: ReferenceDocument[];
  topics: { key: string; name: string }[];
  regions: { code: string; name: string; group: string }[];
  max_bytes: number;
};
export type ReferenceDetails = Pick<ReferenceDocument, "title_en" | "title_fr" | "topic" | "region">;
export type ReferenceFileFacts = Partial<Pick<ReferenceFile, "source_name" | "source_url" | "right_to_share" | "permission_note"> & { language: ReferenceLanguage }>;

const rl = "/reference-library";
export const referenceLibrary = {
  list: () => api<ReferenceShelf>(rl),
  get: (id: string) => api<ReferenceDocument>(`${rl}/${id}`),
  create: (body: ReferenceDetails) => api<ReferenceDocument>(`${rl}/`, { method: "POST", body }),
  change: (id: string, body: Partial<ReferenceDetails>) => api<ReferenceDocument>(`${rl}/${id}`, { method: "PATCH", body }),
  newEdition: (id: string) => api<ReferenceDocument>(`${rl}/${id}/editions`, { method: "POST" }),
  unpublish: (id: string) => api<ReferenceDocument>(`${rl}/${id}/unpublish`, { method: "POST" }),
  remove: (id: string) => api<{ deleted: true }>(`${rl}/${id}`, { method: "DELETE" }),
  changeEdition: (id: string, body: { label?: string | null; text_date?: string | null }) =>
    api<ReferenceDocument>(`${rl}/editions/${id}`, { method: "PATCH", body }),
  /** Give up an edition being prepared; a document with nothing else goes with it (`deleted`). */
  dropDraft: (id: string) => api<{ deleted?: boolean }>(`${rl}/editions/${id}`, { method: "DELETE" }),
  /** `askAgainBy`: whoever had to read the edition it replaces, in any company, is asked to read this one by that day. */
  publish: (id: string, askAgainBy?: string | null) => api<ReferenceDocument>(`${rl}/editions/${id}/publish`, { method: "POST", body: askAgainBy ? { ask_again_by: askAgainBy } : {} }),
  changeFile: (id: string, body: ReferenceFileFacts) => api<ReferenceDocument>(`${rl}/files/${id}`, { method: "PATCH", body }),
  removeFile: (id: string) => api<ReferenceDocument>(`${rl}/files/${id}`, { method: "DELETE" }),
  readAgain: (id: string) => api<ReferenceDocument>(`${rl}/files/${id}/read`, { method: "POST" }),
  /** Skip the reading of a scan, or have it made searchable after all. */
  setScan: (id: string, on: boolean) => api<ReferenceDocument>(`${rl}/files/${id}/scan`, { method: "POST", body: { on } }),

  /** One PDF into an edition: opened, sent in pieces, then checked and filed by the server. */
  async uploadFile(editionId: string, file: File, ctx: SendContext) {
    const up = await api<{ upload_id: string; piece_bytes: number; piece_count: number }>(`${rl}/editions/${editionId}/files`, {
      method: "POST",
      body: { name: file.name, bytes: file.size },
    });
    await sendPieces(file, up, (n) => `${rl}/uploads/${up.upload_id}/pieces/${n}`, ctx);
    return api<ReferenceDocument>(`${rl}/uploads/${up.upload_id}/finish`, { method: "POST" });
  },

  /** The PDF as an address this window can open. The caller lets go of it. */
  async fileUrl(id: string): Promise<string> {
    const headers: Record<string, string> = { Accept: "application/pdf" };
    if (session.token) headers["Authorization"] = "Bearer " + session.token;
    const res = await fetch(session.base + `${rl}/files/${id}?as=download`, { headers });
    if (!res.ok) throw new ApiError(`Could not open that file (${res.status})`);
    return URL.createObjectURL(await res.blob());
  },
};
