// Typed client for /api/platform. Envelopes: success { data }, error
// { error: { code, message, fields? } }. Stateless Bearer token + refresh token:
// on a 401 the client transparently exchanges the refresh token for a fresh
// access token (POST /auth/refresh) and retries; only if THAT fails does it
// clear the session and bounce to login. Keeps an admin signed in past the short
// access TTL instead of getting kicked out on the next request.
import type { DomainDnsRow, LoginResult, PlatformUser, SupportAttachment, SupportTicket } from "./types";

import { reportReachable } from "./reachability";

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

export function saveSession(token: string, refresh: string | null, user: PlatformUser) {
  session.token = token;
  session.refresh = refresh;
  session.user = user;
  localStorage.setItem(LS.token, token);
  if (refresh) localStorage.setItem(LS.refresh, refresh);
  else localStorage.removeItem(LS.refresh);
  localStorage.setItem(LS.user, JSON.stringify(user));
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
}

/** Does the signed-in platform user have a capability? (Root Admin gets all,
 *  reflected server-side in the login payload's capabilities.) */
export function can(cap: string): boolean {
  const caps = session.user?.capabilities;
  return Array.isArray(caps) ? caps.includes(cap) : false;
}

// De-duped refresh: concurrent 401s share ONE /auth/refresh network call.
let refreshing: Promise<boolean> | null = null;
async function tryRefresh(): Promise<boolean> {
  if (!session.refresh) return false;
  if (!refreshing) {
    refreshing = fetch(session.base + "/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ refresh_token: session.refresh }),
    })
      .then(async (r) => {
        if (!r.ok) return false;
        const txt = await r.text();
        const j = txt ? safeParse<{ data?: LoginResult }>(txt) : null;
        const d = j && j.data;
        if (d && d.access_token) {
          session.token = d.access_token;
          localStorage.setItem(LS.token, d.access_token);
          if (d.refresh_token) {
            session.refresh = d.refresh_token;
            localStorage.setItem(LS.refresh, d.refresh_token);
          }
          return true;
        }
        return false;
      })
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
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
const GATEWAY_DOWN = new Set([502, 503, 504]);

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

export async function api<T = unknown>(path: string, opts: ReqOpts = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (session.token) headers["Authorization"] = "Bearer " + session.token;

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

  // Access token expired: transparently refresh ONCE and retry before giving up.
  if (res.status === 401 && session.token && opts.retry !== false && !path.startsWith("/auth/")) {
    const ok = await tryRefresh();
    if (ok) return api<T>(path, { ...opts, retry: false });
  }

  const txt = await res.text();
  const json = txt ? safeParse<{ data?: T; error?: { code?: string; message?: string; fields?: Record<string, string[]> } }>(txt) : null;

  if (!res.ok) {
    const err = (json && json.error) || {};
    const e = new ApiError(err.message || `Request failed (${res.status})`);
    e.code = err.code;
    e.status = res.status;
    e.fields = err.fields;
    if (res.status === 401 && session.token) {
      clearSession();
      e.reauth = true;
    }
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
export async function apiUpload<T = unknown>(path: string, file: File, field = "file"): Promise<T> {
  const form = new FormData();
  form.append(field, file, file.name);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (session.token) headers["Authorization"] = "Bearer " + session.token;

  const res = await fetch(session.base + path, { method: "POST", headers, body: form });

  if (res.status === 401 && session.token) {
    const ok = await tryRefresh();
    if (ok) return apiUpload<T>(path, file, field);
  }

  const txt = await res.text();
  const json = txt ? safeParse<{ data?: T; error?: { code?: string; message?: string } }>(txt) : null;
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
    api(`/support/tickets/${encodeURIComponent(id)}/replies`, { method: "POST", body }),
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
};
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
