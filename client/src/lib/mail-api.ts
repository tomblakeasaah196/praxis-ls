/**
 * Mail API (read-only) — per-purpose sender identities (Billing/Documents/
 * Notifications/Support) and the outbound send log. Each section sends from its
 * own verified identity; this surfaces what went out and its delivery state.
 */
import { tenant, tenantWithProgress } from "./api-client";
import { draftsChanged } from "./drafts-changed";
// The workflow/security half of the mail API. Imported for the types the core
// thread and message shapes reference; re-exported wholesale at the foot.
import type { AuthVerdict, Visibility, WorkStatus } from "./mail-api-work";

export type Sender = {
  email_identity_id: string;
  purpose: string;
  from_address: string;
  from_name: string;
  reply_to?: string | null;
  smtp_host?: string | null;
  smtp_port?: number | null;
  is_active: boolean;
  sections?: string[];
};
export type SentMail = {
  email_send_id: string;
  email_identity_id?: string | null;
  to_address: string;
  subject?: string | null;
  entity_ref?: string | null;
  status: string;
  provider_message_id?: string | null;
  error?: string | null;
  queued_at?: string | null;
  sent_at?: string | null;
  purpose?: string | null;
  from_address?: string | null;
  from_name?: string | null;
};

export const listSenders = () => tenant<Sender[]>("/mail/senders");
export const listSent = (identityId?: string) =>
  tenant<SentMail[]>(
    `/mail/sent${identityId ? `?identity_id=${identityId}` : ""}`,
  );

export type InboundMail = {
  email_inbound_id: string;
  email_identity_id?: string | null;
  from_address: string;
  to_address?: string | null;
  subject?: string | null;
  body_preview?: string | null;
  entity_ref?: string | null;
  is_read?: boolean;
  received_at?: string | null;
  purpose?: string | null;
};
export const listInbox = (identityId?: string) =>
  tenant<InboundMail[]>(
    `/mail/inbox${identityId ? `?identity_id=${identityId}` : ""}`,
  );

/* identity SMTP/from update, and messaging secrets via the settings store */
export const updateSender = (
  id: string,
  patch: Partial<
    Pick<
      Sender,
      "from_name" | "reply_to" | "smtp_host" | "smtp_port" | "is_active"
    >
  >,
) => tenant<Sender>(`/mail/senders/${id}`, { method: "PATCH", body: patch });
export const putSetting = (section: string, key: string, value: unknown) =>
  tenant<{ ok?: boolean }>(`/settings/${section}/${key}`, {
    method: "PUT",
    body: { value },
  });

export const upsertSender = (body: {
  purpose: string;
  from_address?: string;
  from_name?: string;
  reply_to?: string;
  smtp_host?: string;
  smtp_port?: number;
  is_active?: boolean;
  sections?: string[];
}) => tenant<Sender>("/mail/senders", { method: "POST", body });

// `archiveSender` was removed with the Section-senders table (review #25) —
// the Send points tab manages bindings and never archives an identity. The
// server route survives for API callers; a screen that needs archiving again
// re-adds the wrapper alongside its caller (tests/security/mail-client-api-wiring
// fails on any wrapper no screen calls).

/* ─────────────────────────────────────────────────────────────────────────
 * Provider-agnostic email engine (Phase 1–3): connections, threads, send/reply.
 * See doc/EMAIL_ENGINE_PLAN.md.
 * ──────────────────────────────────────────────────────────────────────── */

export type Provider = "imap_smtp" | "microsoft_graph" | "google_gmail";

/**
 * How the SENDING leg signs in.
 *
 * `"same"` — one username and password for receiving and sending, which is every
 * mailbox on a single host and the default. `"separate"` — the outgoing server
 * has its own sign-in, which is what a relay (SMTP2GO, SES, SendGrid) in front
 * of a cPanel mailbox needs.
 *
 * DERIVED SERVER-SIDE from whether a separate secret exists, never stored as a
 * mode of its own, so the form can reopen in the right state without the
 * password ever leaving the server. `has_smtp_credentials` is the same fact as a
 * boolean — the presence-only treatment the mailbox password already gets.
 */
export type SmtpAuthMode = "same" | "separate";

export type Connection = {
  email_connection_id: string;
  email_address: string;
  provider: Provider;
  display_name?: string | null;
  status: "PENDING" | "CONNECTED" | "ERROR" | "DISABLED" | "ARCHIVED";
  last_sync_at?: string | null;
  last_error?: string | null;
  imap_host?: string | null;
  imap_port?: number | null;
  smtp_host?: string | null;
  smtp_port?: number | null;
  auth_user?: string | null;
  smtp_user?: string | null;
  smtp_auth?: SmtpAuthMode;
  has_smtp_credentials?: boolean;
  owner_user_id?: string | null;
  is_default?: boolean;
  created_at?: string | null;
};

export const setDefaultMailbox = (id: string) =>
  tenant<{ email_connection_id: string; is_default: boolean }[]>(
    `/mail/connections/${id}/default`,
    { method: "POST" },
  );

export type Recipient = {
  type: "client" | "supplier" | "employee" | "lead";
  id: string;
  name: string;
  email: string;
};
export const searchRecipients = (q: string) =>
  tenant<Recipient[]>(`/mail/recipients?q=${encodeURIComponent(q)}`);

export type ThreadMsg = {
  email_inbound_id: string;
  email_connection_id?: string | null;
  thread_key?: string | null;
  direction: "IN" | "OUT";
  from_address: string;
  to_address?: string | null;
  subject?: string | null;
  body_preview?: string | null;
  body_html?: string | null;
  body_text?: string | null;
  entity_ref?: string | null;
  is_read?: boolean;
  received_at?: string | null;
};

export type Attachment = {
  email_attachment_id: string;
  vault_id?: string | null;
  filename?: string | null;
  content_type?: string | null;
  size_bytes?: number | null;
  /** RFC 2392: what a `cid:` in the body resolves against. Null for an ordinary file. */
  content_id?: string | null;
  /** `inline` for an image the body draws in place; such a part is not listed as a file. */
  disposition?: "attachment" | "inline" | null;
};

export type TestResult = {
  ok: boolean;
  error?: string;
  /** Which leg refused — "imap" (receiving) or "smtp" (sending). */
  stage?: string;
  code?: string;
  /** Which sending credential was offered, so a client can mark the right field. */
  smtp_auth?: SmtpAuthMode;
  /** Why a sign-in was refused, when the server knows: "wrong_password", "imap_disabled", "password_change". */
  cause?: string;
  /** Where the person signs in to their mail in a browser (Zoho: mail.zoho.com, mail.zoho.eu...). */
  sign_in_site?: string;
};

export type Autoconfig = {
  source: string;
  provider?: string;
  imap_host?: string;
  imap_port?: number;
  imap_secure?: boolean;
  smtp_host?: string;
  smtp_port?: number;
  smtp_secure?: boolean;
  oauth_hint?: "microsoft_graph" | "google_gmail";
};
export const autodiscover = (email: string) =>
  tenant<Autoconfig>(`/mail/autodiscover?email=${encodeURIComponent(email)}`);

// Connections
export const listConnections = () => tenant<Connection[]>("/mail/connections");
export const connectImap = (body: {
  email_address: string;
  display_name?: string;
  imap_host: string;
  imap_port?: number;
  imap_secure?: boolean;
  smtp_host: string;
  smtp_port?: number;
  smtp_secure?: boolean;
  auth_user?: string;
  password: string;
  /** Omit for "same as IMAP"; "separate" requires both fields below. */
  smtp_auth?: SmtpAuthMode;
  smtp_user?: string | null;
  smtp_password?: string;
  /** "Make this my default". Unticked, the current default stays. */
  make_default?: boolean;
}) =>
  tenant<Connection & { test?: TestResult }>("/mail/connections", {
    method: "POST",
    body,
  });
/**
 * "Sign in with Zoho": the address and its password, nothing else. The server
 * reads the domain's MX, picks the Zoho data centre and fills in every host,
 * port and username itself, then runs the same create-and-test as any other
 * mailbox. `make_default` is the "Make this my default" tick box.
 */
export const connectZoho = (body: {
  email_address: string;
  display_name?: string;
  password: string;
  make_default?: boolean;
}) =>
  tenant<Connection & { test?: TestResult }>("/mail/connections", {
    method: "POST",
    body: { ...body, provider: "imap_smtp", preset: "zoho" },
  });

/** The same short form for a team address, through the shared-mailbox route. */
export const createZohoSharedMailbox = (body: {
  email_address: string;
  display_name?: string;
  password: string;
  catalogue_key?: string | null;
  department?: string | null;
}) => createSharedMailbox({ ...body, preset: "zoho" });

/** A new password for a Zoho mailbox whose test was refused; re-tests it. */
export const retryZohoPassword = (id: string, password: string) =>
  tenant<Connection & { test?: TestResult }>(`/mail/connections/${id}`, {
    method: "PATCH",
    body: { preset: "zoho", password },
  });

export const testConnection = (id: string) =>
  tenant<TestResult>(`/mail/connections/${id}/test`, { method: "POST" });
/**
 * Where a mailbox's Sync Now stands. A press joins one line shared by every
 * organisation, so a mailbox can wait behind others before it is read.
 */
export type SyncState = {
  state: "waiting" | "syncing" | "done" | "none";
  inserted?: number;
  fetched?: number;
  error?: string;
};

/**
 * Sync Now: joins the line (or the sync already in it) and answers at once.
 * Private: screens call `syncAndWait` or `syncConnection`, which follow it.
 */
const requestSync = (id: string) =>
  tenant<SyncState>(`/mail/connections/${id}/sync`, { method: "POST" });
const syncStatus = (id: string) =>
  tenant<SyncState>(`/mail/connections/${id}/sync`);
/**
 * Sync Now, answered when it is done (the composer's Retry Sync): the line is
 * waited through, so the answer is the count or the reason it failed.
 */
export const syncConnection = (id: string) => syncAndWait(id, () => undefined);

/**
 * Press Sync Now and follow it until it is done, telling `onState` each step
 * (waiting, syncing). Answers with the finished state: `inserted` new, or the
 * `error` that stopped it. `signal` stops following (the screen was left);
 * the sync itself carries on in the background.
 */
export async function syncAndWait(
  id: string,
  onState: (s: SyncState) => void,
  { everyMs = 3000, signal }: { everyMs?: number; signal?: AbortSignal } = {},
): Promise<SyncState> {
  let s = await requestSync(id);
  while (s.state === "waiting" || s.state === "syncing") {
    onState(s);
    await new Promise((r) => setTimeout(r, everyMs));
    if (signal?.aborted) return s;
    s = await syncStatus(id);
  }
  return s;
}

/**
 * Stop the sync and forget the credential.
 *
 * A POST, not a DELETE, because nothing is deleted: the mailbox is archived and
 * the stored password or token bundle is removed, and every message stays
 * exactly where it was. `archiveMailbox` below is the weaker half of this — it
 * stops the sync and leaves the credential on disk — and stays for the admin
 * "Retire" action, which is about the mailbox's place in the company rather
 * than about a password.
 */
export const disconnectMailbox = (id: string) =>
  tenant<Connection & { disconnected: boolean }>(
    `/mail/connections/${id}/disconnect`,
    { method: "POST" },
  );

/**
 * Query string from an object, skipping anything absent or empty.
 *
 * Lifted above its first caller when the OAuth start endpoints grew parameters:
 * it is used by the thread list far below as well, and a second copy beside
 * this one is the sort of helper that drifts into two slightly different
 * escaping rules.
 */
const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) {
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
};

/**
 * Which ways of connecting a mailbox this tenant may actually use.
 *
 * The chooser needs this BEFORE anyone picks anything. Microsoft OAuth has two
 * independent prerequisites — a per-tenant feature flag an administrator flips,
 * and an Entra app registration on the deployment whose client secret expires —
 * and they are reported separately because they are fixed by different people
 * in different places. `reason` is `NOT_ENABLED` or `NOT_CONFIGURED`.
 */
export type ConnectMethod = {
  available: boolean;
  enabled: boolean;
  configured: boolean;
  reason: "NOT_ENABLED" | "NOT_CONFIGURED" | null;
};
export type ConnectMethods = {
  imap_smtp: ConnectMethod;
  microsoft_graph: ConnectMethod;
  google_gmail: ConnectMethod;
};
export const connectMethods = () =>
  tenant<ConnectMethods>("/mail/connect-methods");

// OAuth — start returns the provider consent URL to redirect the browser to.
export const microsoftStartUrl = () => "/api/tenant/mail/oauth/microsoft/start";
export const googleStartUrl = () => "/api/tenant/mail/oauth/google/start";

/** Consent for the caller's OWN mailbox. MOD-72 `edit`. */
export const startMicrosoft = (opts: { display_name?: string; make_default?: boolean } = {}) =>
  tenant<{ url: string }>(`/mail/oauth/microsoft/start${qs(opts)}`);

/**
 * Consent for a TEAM address. A separate endpoint, not a flag on the one above,
 * because it is gated on MOD-72 `approve` rather than `edit` — standing up an
 * address the whole company sends from is a different right from connecting
 * your own mailbox.
 *
 * The address itself is NOT sent: it is whichever mailbox the operator signs in
 * as at Microsoft, and the server reads it back from Graph. What is sent is the
 * classification to apply to whatever comes back — which catalogue slot it
 * fills and which department owns it.
 */
export const startMicrosoftShared = (opts: {
  catalogue_key?: string | null;
  department?: string | null;
  display_name?: string | null;
} = {}) =>
  tenant<{ url: string }>(`/mail/oauth/microsoft/start/shared${qs(opts)}`);

/** Consent for the caller's OWN Gmail / Google Workspace mailbox. MOD-72 `edit`. */
export const startGoogle = (opts: { display_name?: string; make_default?: boolean } = {}) =>
  tenant<{ url: string }>(`/mail/oauth/google/start${qs(opts)}`);

/** Consent for a TEAM address over Google. MOD-72 `approve` — see startMicrosoftShared. */
export const startGoogleShared = (opts: {
  catalogue_key?: string | null;
  department?: string | null;
  display_name?: string | null;
} = {}) =>
  tenant<{ url: string }>(`/mail/oauth/google/start/shared${qs(opts)}`);

/**
 * The Entra admin-consent URL, fetched after an MS_CONSENT_REQUIRED refusal.
 * Opened in a new tab for the organisation's M365 administrator — the consent
 * is recorded in THEIR directory when they press Accept, and they need no
 * Praxis account. MOD-72 `edit`, like the connect it rescues.
 */
export const microsoftAdminConsent = () =>
  tenant<{ url: string }>("/mail/oauth/microsoft/admin-consent");

// Messages
export const listMsgAttachments = (id: string) =>
  tenant<Attachment[]>(`/mail/thread/${id}/attachments`);

/**
 * Open an inbound attachment (audit H-2).
 *
 * §5.4's download endpoint did not exist — no route, no handler, no client
 * call — so the reading pane could say a message HAD an attachment and offered
 * no way to open it. The server side is visibility-scoped: an attachment on a
 * conversation the caller cannot see answers 404, identical to one that does
 * not exist.
 *
 * `tenantDownload` rather than `tenant`, because the response is bytes and not
 * an envelope; it carries the session the same way and saves under the
 * filename the sender used.
 */
export async function downloadAttachment(attachmentId: string, filename?: string | null) {
  const { tenantDownload } = await import("./api-client");
  await tenantDownload(
    `/mail/attachments/${attachmentId}/download`,
    filename || "attachment",
  );
}

/**
 * An attachment's bytes as an object URL: an inline image for the reading pane,
 * or an image attachment's thumbnail. The caller revokes it (see
 * `fetchObjectUrl`).
 */
export async function attachmentObjectUrl(attachmentId: string, signal?: AbortSignal): Promise<string> {
  const { tenantObjectUrl } = await import("./api-client");
  return tenantObjectUrl(`/mail/attachments/${attachmentId}/download`, signal);
}

/**
 * One remote image in a message, fetched by OUR server and handed back as an
 * object URL, so the reader's browser never contacts the sender. The server
 * serves only a URL that message's body references (remote-image.service.js).
 */
export async function remoteImageObjectUrl(messageId: string, url: string, signal?: AbortSignal): Promise<string> {
  const { tenantObjectUrl } = await import("./api-client");
  return tenantObjectUrl(`/mail/thread/${messageId}/remote-image?url=${encodeURIComponent(url)}`, signal);
}

/* ── 14410: the body, repaired on open, and the original on request ─────── */

export type MessageBody = {
  email_message_id: string;
  body_html: string | null;
  body_policy: number | null;
  /** Which road the server took. Only `recleaned` and `provider` changed anything. */
  source: "stored" | "recleaned" | "provider" | "unavailable";
};

/**
 * The body of a message stored before formatting was kept, repaired if the
 * server can: re-cleaned from its original, or fetched once from the provider.
 * Never an error for a provider problem; `source: "unavailable"` says so.
 */
export const getMessageBody = (messageId: string) =>
  tenant<MessageBody>(`/mail/thread/${messageId}/body`);

/** The message as the provider holds it (RFC 822), as text, for View source. */
export async function messageSourceText(messageId: string, signal?: AbortSignal): Promise<string> {
  const { tenantBlob } = await import("./api-client");
  return (await tenantBlob(`/mail/thread/${messageId}/source`, signal)).text();
}

/** The same bytes, saved as an `.eml` that any mail client can open. */
export async function downloadMessageSource(messageId: string, filename: string) {
  const { tenantDownload } = await import("./api-client");
  await tenantDownload(`/mail/thread/${messageId}/source`, filename);
}

/* ── §5.6.3: whose remote images load without asking ──────────────────── */

export type ImageTrustEntry = { email_image_trust_id: string; sender_address: string; created_at: string };

export const listImageTrust = () => tenant<ImageTrustEntry[]>("/mail/image-trust");
export const trustImageSender = (sender: string) =>
  tenant<ImageTrustEntry>("/mail/image-trust", { method: "POST", body: { sender } });
export const untrustImageSender = (id: string) =>
  tenant<{ email_image_trust_id: string; removed: boolean }>(`/mail/image-trust/${id}`, { method: "DELETE" });
export const linkThread = (id: string, entity_ref: string) =>
  tenant<{ entity_ref: string }>(`/mail/thread/${id}/link`, {
    method: "POST",
    body: { entity_ref },
  });
export const clientTimeline = (clientId: string) =>
  tenant<ThreadMsg[]>(`/mail/client/${clientId}/timeline`);

export const updateImapConnection = (
  id: string,
  body: {
    email_address?: string;
    /** `null` clears the name. */
    display_name?: string | null;
    imap_host?: string;
    imap_port?: number;
    imap_secure?: boolean;
    smtp_host?: string;
    smtp_port?: number;
    smtp_secure?: boolean;
    auth_user?: string;
    password?: string;
    /**
     * Absent leaves the mailbox's current sending sign-in ALONE — which is what
     * a patch that only moves the SMTP host must do. `"same"` deletes the stored
     * SMTP secret; `"separate"` with a blank `smtp_password` keeps it, the same
     * convention `password` above has.
     */
    smtp_auth?: SmtpAuthMode;
    smtp_user?: string | null;
    smtp_password?: string;
  },
) =>
  tenant<Connection & { test?: TestResult }>(`/mail/connections/${id}`, {
    method: "PATCH",
    body,
  });

/* ── PR-0 foundation: mailboxes as organisational objects ──────────────────
 *
 * The types above describe mail as TRANSPORT — who sent what, and whether it
 * arrived. Everything below describes mail as ORGANISATION: whose mailbox this
 * is, which team address it fulfils, who may work it, and which part of the
 * product sends from it. Two different questions, kept visibly apart, because
 * conflating them is how "connection" came to mean four things.
 */

export type MailboxKind = "PERSONAL" | "SHARED" | "DELEGATED";
export type MemberRole = "VIEWER" | "AGENT" | "MANAGER";
export type HealthLevel = "OK" | "WARN" | "DOWN" | "PENDING" | "SYNCING" | "OFF" | "ARCHIVED";

export type MailboxHealth = {
  level: HealthLevel;
  reason: string;
  failures?: number;
  stale_hours?: number;
};

export type MailCapabilities = {
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_administer: boolean;
  is_ceo: boolean;
  /** The tenant's `mail.ai` switch. Off: Summarise, Write With AI and Dictate are not drawn. */
  mail_ai?: boolean;
  /** Does a long conversation open with its summary? The company's switch, in AI Settings (MLB-06). */
  mail_auto_summary?: boolean;
};

export type Mailbox = {
  email_connection_id: string;
  email_address: string;
  display_name?: string | null;
  provider: Provider;
  kind: MailboxKind;
  visibility?: string | null;
  status: string;
  catalogue_key?: string | null;
  catalogue_label?: string | null;
  catalogue_label_fr?: string | null;
  department?: string | null;
  entity_id?: string | null;
  owner_user_id?: string | null;
  owner_name?: string | null;
  is_default?: boolean;
  member_count?: number;
  last_sync_at?: string | null;
  last_success_at?: string | null;
  last_error?: string | null;
  consecutive_failures?: number;
  /** The most recent failed sync, kept after the mailbox recovers (14420). */
  last_failure_at?: string | null;
  last_failure_reason?: string | null;
  archived_at?: string | null;
  send_limit_hourly?: number | null;
  send_limit_daily?: number | null;
  sync_depth_days?: number | null;
  history_imported_at?: string | null;
  access_role?: MemberRole | "OWNER" | null;
  health: MailboxHealth;
  effective_limits?: {
    send_limit_hourly: number;
    send_limit_daily: number;
    sync_depth_days: number;
  };
};

export type CatalogueEntry = {
  catalogue_key: string;
  label_en: string;
  label_fr: string;
  description_en?: string | null;
  description_fr?: string | null;
  suggested_local_part: string;
  department?: string | null;
  feeds: string[];
  sort_order: number;
  is_system: boolean;
  is_enabled: boolean;
  /** True once a live mailbox fulfils this slot. */
  configured: boolean;
  email_connection_id?: string | null;
  email_address?: string | null;
  connection_status?: string | null;
};

export type MailboxMember = {
  email_connection_member_id: string;
  user_id: string;
  member_role: MemberRole;
  full_name?: string | null;
  email?: string | null;
  job_title?: string | null;
  department?: string | null;
  granted_at?: string | null;
  revoked_at?: string | null;
};

export type SendPointBinding = {
  mail_send_point_binding_id: string;
  entity_id?: string | null;
  entity_name?: string | null;
  email_identity_id?: string | null;
  identity_from?: string | null;
  identity_name?: string | null;
  email_connection_id?: string | null;
  connection_address?: string | null;
  connection_status?: string | null;
};

export type SendPoint = {
  send_point_key: string;
  module_key?: string | null;
  group_key: string;
  label_en: string;
  label_fr: string;
  description_en?: string | null;
  description_fr?: string | null;
  legacy_purpose?: string | null;
  default_catalogue_key?: string | null;
  /** False means nothing in the product sends through this yet — say so. */
  is_wired: boolean;
  sort_order: number;
  bindings: SendPointBinding[];
  resolved: {
    source:
      | "ENTITY_BINDING"
      | "TENANT_BINDING"
      | "LEGACY_SECTION"
      | "LEGACY_PURPOSE"
      | "FALLBACK";
    /** A sentence the screen shows verbatim. */
    why: string;
    from_address?: string | null;
    from_name?: string | null;
  };
};

export type SendAllowance = {
  allowed: boolean;
  reason?: string | null;
  limit?: number;
  used?: number | { hourly: number; daily: number };
  retryAt?: string | null;
  remaining_hour?: number;
  remaining_day?: number;
  limits?: { send_limit_hourly: number; send_limit_daily: number; sync_depth_days: number };
};

export type AccessAuditRow = {
  email_access_audit_id: string;
  email_connection_id?: string | null;
  action: string;
  subject_user_id?: string | null;
  subject_name?: string | null;
  actor_user_id?: string | null;
  actor_name?: string | null;
  detail?: Record<string, unknown>;
  created_at: string;
};

export type CpanelPreset = {
  email: string;
  domain: string;
  source: string;
  imap_host: string;
  imap_port: number;
  imap_secure: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: boolean;
  auth_user: string;
  note: string;
};

/* Capabilities + inventory */
export const mailCapabilities = () => tenant<MailCapabilities>("/mail/me");
export const myMailboxes = () => tenant<Mailbox[]>("/mail/mailboxes/mine");

/**
 * The mailbox a screen should open on when the person has not chosen one.
 *
 * The inbox is mailbox-scoped — folders, folder counts and the two stream
 * totals all belong to one connection — so "nothing selected" is not a neutral
 * state, it is an empty rail. The rail must therefore always be pointed at a
 * mailbox, and this is the one to point it at:
 *
 *   1. the mailbox the person marked as their default,
 *   2. their PERSONAL address — the one that is theirs rather than a shared
 *      mailbox they hold a grant on,
 *   3. one that is actually connected, over one that is broken or still
 *      pending,
 *   4. the first the server returned, which already orders personal first.
 *
 * The same order as `defaultConnectionFor` on the server, so the mailbox the
 * client opens on and the mailbox an unqualified API call answers for are the
 * same mailbox.
 */
export function primaryMailbox(mailboxes: Mailbox[]): Mailbox | null {
  if (!mailboxes.length) return null;
  return (
    mailboxes.find((m) => m.is_default) ??
    mailboxes.find((m) => m.kind === "PERSONAL") ??
    mailboxes.find((m) => m.status === "CONNECTED") ??
    mailboxes[0]
  );
}
export const allMailboxes = (q: { kind?: MailboxKind; include_archived?: boolean } = {}) => {
  const p = new URLSearchParams();
  if (q.kind) p.set("kind", q.kind);
  if (q.include_archived) p.set("include_archived", "true");
  const qs = p.toString();
  return tenant<Mailbox[]>(`/mail/mailboxes${qs ? `?${qs}` : ""}`);
};

/* Catalogue */
export const listCatalogue = (includeDisabled = false) =>
  tenant<CatalogueEntry[]>(`/mail/catalogue${includeDisabled ? "?include_disabled=true" : ""}`);
export const addCatalogueEntry = (body: Record<string, unknown>) =>
  tenant<CatalogueEntry>("/mail/catalogue", { method: "POST", body: body });
export const toggleCatalogueEntry = (key: string, isEnabled: boolean) =>
  tenant<CatalogueEntry>(`/mail/catalogue/${encodeURIComponent(key)}`, {
    method: "PATCH",
    body: { is_enabled: isEnabled },
  });

/* Mailbox lifecycle */
export const createSharedMailbox = (body: Record<string, unknown>) =>
  tenant<Mailbox>("/mail/mailboxes/shared", { method: "POST", body: body });
export const archiveMailbox = (id: string) =>
  tenant<Mailbox>(`/mail/mailboxes/${id}/archive`, { method: "POST" });
export const handoverMailbox = (id: string, body: { catalogue_key?: string | null; department?: string | null }) =>
  tenant<Mailbox>(`/mail/mailboxes/${id}/handover`, { method: "POST", body: body });
export const setMailboxLimits = (
  id: string,
  body: { send_limit_hourly?: number | null; send_limit_daily?: number | null; sync_depth_days?: number | null },
) => tenant<Mailbox>(`/mail/mailboxes/${id}/limits`, { method: "PATCH", body: body });
export const sendAllowance = (id: string, count = 1) =>
  tenant<SendAllowance>(`/mail/mailboxes/${id}/allowance?count=${count}`);

/* Access grants */
export const listMembers = (id: string, includeRevoked = false) =>
  tenant<MailboxMember[]>(`/mail/mailboxes/${id}/members${includeRevoked ? "?include_revoked=true" : ""}`);
export const grantMember = (id: string, userId: string, role: MemberRole) =>
  tenant<MailboxMember>(`/mail/mailboxes/${id}/members`, {
    method: "POST",
    body: { user_id: userId, member_role: role },
  });
export const revokeMember = (id: string, userId: string) =>
  tenant<{ revoked: boolean }>(`/mail/mailboxes/${id}/members/${userId}`, { method: "DELETE" });
export const accessLog = (connectionId?: string) =>
  tenant<AccessAuditRow[]>(`/mail/access-log${connectionId ? `?connection_id=${connectionId}` : ""}`);

/* Send-point routing */
export const listSendPoints = (entityId?: string) =>
  tenant<SendPoint[]>(`/mail/send-points${entityId ? `?entity_id=${entityId}` : ""}`);
export const bindSendPoint = (
  key: string,
  body: { entity_id?: string | null; email_identity_id?: string | null; email_connection_id?: string | null },
) => tenant<SendPointBinding>(`/mail/send-points/${encodeURIComponent(key)}`, {
  method: "PUT",
  body: body,
});
export const unbindSendPoint = (key: string, entityId?: string) =>
  tenant<{ removed: boolean }>(
    `/mail/send-points/${encodeURIComponent(key)}${entityId ? `?entity_id=${entityId}` : ""}`,
    { method: "DELETE" },
  );

/**
 * Is this address's mail on Zoho? Answered from the domain's MX, for any
 * domain. `zoho: false` also when DNS could not say, so a miss never blocks
 * anybody: they simply stay on the form they were on.
 */
export type ZohoPreset = {
  email: string;
  zoho: boolean;
  data_centre?: string;
  account?: "personal" | "organisation";
  imap_host?: string;
  smtp_host?: string;
};
export const zohoPreset = (email: string) =>
  tenant<ZohoPreset>(`/mail/zoho-preset?email=${encodeURIComponent(email)}`);

/* cPanel preset — the first tenant runs cPanel, so this is the fast path. */
export const cpanelPreset = (email: string) =>
  tenant<CpanelPreset>(`/mail/cpanel-preset?email=${encodeURIComponent(email)}`);

/* ── PR-1A: conversations ──────────────────────────────────────────────────
 *
 * The types above call a stored message a `ThreadMsg` and treat `thread_key` as
 * a loose grouping hint. Everything below is the real model: a CONVERSATION is a
 * row, a message belongs to one, and read state and stars belong to a PERSON
 * rather than to the mailbox. Two people working billing@ see different unread
 * counts from the same messages — that is the whole point, and it is why every
 * call here is scoped by the caller's session rather than taking a user id.
 *
 * The pre-PR-1A `listThread` / `getMessage` helpers stay until PR-1B replaces
 * their call sites; they read the same rows through the flat view.
 */

export type MailFolder =
  | "INBOX"
  | "SENT"
  | "DRAFTS"
  | "SPAM"
  | "ARCHIVE"
  | "TRASH";
export type MailStream = "HUMAN" | "SYSTEM";

export type Folder = {
  email_folder_id: string;
  email_connection_id: string;
  canonical: MailFolder | null;
  provider_path: string;
  display_name?: string | null;
  is_syncable: boolean;
  /** {uidvalidity, last_uid} for IMAP. Per folder — never shared. */
  sync_cursor?: Record<string, unknown> | null;
  last_sync_at?: string | null;
  last_error?: string | null;
  total: number;
  /** The CALLER's unread count, not the mailbox's. */
  unread_count: number;
};

export type Thread = {
  email_thread_id: string;
  email_connection_id: string;
  thread_key: string;
  subject?: string | null;
  participants: string[];
  message_count: number;
  has_attachment: boolean;
  stream: MailStream;
  /** A sentence explaining the classification. Shown verbatim. */
  stream_reason?: string | null;
  is_vip: boolean;
  entity_ref?: string | null;
  /**
   * Display name for the bound record ("Camrail SARL"), resolved server-side.
   * Null when unbound, when the record is gone, or when the caller may not read
   * that module — in which case the UI falls back to the ref, never to nothing.
   */
  entity_label?: string | null;
  first_message_at?: string | null;
  last_message_at?: string | null;
  mailbox_address?: string | null;
  mailbox_kind?: MailboxKind | null;
  unread_count: number;
  is_starred: boolean;
  preview?: string | null;
  last_from?: string | null;
  /** The display name on the latest incoming message, when it carried one. */
  last_from_name?: string | null;
  /**
   * Who wrote the newest message (MBX-02): which side, their name, and whether
   * it was the reader. The name is the one their mail carried, else the
   * colleague who sent it, else the name our records have for the address.
   */
  last_direction?: "IN" | "OUT" | null;
  last_sender_name?: string | null;
  last_sender_is_me?: boolean | null;
  /** Who the newest message was written to; only on a list arranged by To. */
  last_to_name?: string | null;

  /* ── PR-5 · How the thread is being WORKED ────────────────────────────────
   *
   * Optional on the type because they arrive only once the shared-inbox
   * features are on, and a mailbox with `mail.shared_inbox` off is a mailbox
   * where none of this exists. Rendering has to tolerate their absence rather
   * than treat it as "unassigned, open, no SLA" — those are claims. */
  assigned_to?: string | null;
  assigned_to_name?: string | null;
  work_status?: WorkStatus | null;
  visibility?: Visibility | null;
  sla_due_at?: string | null;
  sla_breached?: boolean | null;
  locked_by?: string | null;
  locked_by_name?: string | null;
  lock_expires_at?: string | null;
  /** Set once the thread has been turned into a record (§7.7). */
  converted_entity_ref?: string | null;
};

/**
 * What the server stores as the sender of a message whose sender could not be
 * read (src/modules/mail/mail/sender.js). Never an address to show or answer:
 * the screens say "Unknown sender" and Reply leaves To for the reader to fill.
 */
const UNKNOWN_SENDER = "unknown@unknown";

export const isUnknownSender = (address?: string | null): boolean =>
  String(address || "").trim().toLowerCase() === UNKNOWN_SENDER;

export type Message = {
  email_message_id: string;
  email_thread_id: string;
  email_connection_id: string;
  external_message_id?: string | null;
  message_id_header?: string | null;
  direction: "IN" | "OUT";
  folder: MailFolder;
  provider_folder?: string | null;
  from_address: string;
  from_name?: string | null;
  /** The name our records have for `from_address`, sent only when the mail carried no name. */
  from_party_name?: string | null;
  to_address: string[];
  cc_address: string[];
  /** Only on what this mailbox sent: nobody else ever receives a Bcc. */
  bcc_address?: string[] | null;
  /** The colleague who sent it from here, when it is ours. */
  origin_user_name?: string | null;
  subject?: string | null;
  body_preview?: string | null;
  body_html?: string | null;
  body_text?: string | null;
  in_reply_to?: string | null;
  references_header?: string[] | null;
  size_bytes?: number | null;
  has_attachment: boolean;
  /** PR-0 origin tag: PRAXIS, or the device that actually sent it. */
  sent_via?: string | null;
  origin_user_id?: string | null;
  origin_send_point?: string | null;
  received_at?: string | null;
  is_read: boolean;
  is_starred: boolean;

  /* ── PR-5 §9.7 · Anti-spoof ───────────────────────────────────────────────
   *
   * Stamped on INBOUND messages at ingest. Absent means the verdict has not
   * been computed — not that the sender is fine — so the banner renders
   * nothing rather than a green tick. */
  auth_verdict?: AuthVerdict | null;
  auth_detail?: Record<string, unknown> | null;

  /**
   * Which sanitizer produced `body_html`. Null: stored before formatting was
   * kept (14410), so the pane asks `getMessageBody` to repair it on open.
   */
  body_policy?: number | null;
  /** Whether this reader sees this message's remote images without asking, and why. */
  image_trust?: ImageTrust;
};

export type ImageTrust = {
  trusted: boolean;
  /**
   * `sender` the reader's own list · `party` a client, supplier or employee ·
   * `contact` a saved contact person at one of them · `written_to` this reader
   * or this mailbox has written to them · `own_domain` one of our mailbox
   * domains · `sent` we sent it · `held` the sender failed verification, so
   * nothing is trusted · null a stranger.
   */
  reason: "sender" | "party" | "contact" | "written_to" | "own_domain" | "sent" | "held" | null;
};

export type ThreadDetail = Thread & {
  messages: Message[];
  /** The name behind an address of this conversation (lower case), where one is known. */
  names?: Record<string, string>;
};

export type BulkOp =
  | "read"
  | "unread"
  | "star"
  | "unstar"
  | "move"
  /**
   * Permanent, retention-aware deletion.
   *
   * `mail.validator.threadBulk` has accepted `"delete"` and `threads.bulk` has
   * routed it to `remove()` since H-1; this type left it out, so no screen
   * could ask for it. A message sealed into the compliance archive is retained
   * and REPORTED rather than silently skipped — see `deleteThreads` below.
   */
  | "delete";
export type BulkResult = {
  op: BulkOp;
  succeeded: number;
  failed: { email_thread_id: string; error: string }[];
  /** `delete` only: messages removed, and messages kept because they are sealed into the compliance archive. */
  deleted_messages?: number;
  retained_archived?: number;
  /** `read` only: how many of the reader's alerts about them left the bell. */
  alerts?: number;
};

export type ThreadQuery = {
  /** The search box, verbatim: `from:maersk has:attachment demurrage`. */
  q?: string;
  connection_id?: string;
  /** One conversation, as the row it has in the list the rest describes. */
  thread_id?: string;
  folder?: MailFolder;
  stream?: MailStream;
  entity_ref?: string;
  /** One address on the thread, exactly: a candidate's mail trail (14760). */
  participant?: string;
  unread?: boolean;
  starred?: boolean;
  vip?: boolean;
  has_attachment?: boolean;
  /** Emails that write "@name" to the reader. */
  mentioned?: boolean;
  /** The order, over the whole folder. Absent: newest first. */
  sort?: "date" | "from" | "to" | "subject" | "attachment";
  dir?: "asc" | "desc";
  /** Start a list arranged by a name or a subject at this letter. */
  starts_at?: string;
  /** Cursor: the `last_message_at` of the oldest row you already have. */
  before?: string;
  limit?: number;
};

/**
 * Coerce an address list into an array, whatever the server sent.
 *
 * The server is supposed to send arrays and now does — `citext[]` is cast to
 * `text[]` at every read, and a CI gate keeps it that way. This is the second
 * line, and it exists because of what the first failure cost: a single column
 * arriving as the Postgres literal `"{a@b.cm,c@d.cm}"` instead of an array made
 * `.filter` throw inside a row renderer, and the error boundary took the ENTIRE
 * Mailbox screen — folder rail, list, reading pane, all of it — for one bad
 * field on one conversation.
 *
 * A workspace should not be that brittle. Parsing the literal here means the
 * worst case degrades to one row looking odd, which someone can report, instead
 * of a screen nobody can open.
 */
const toAddressList = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v !== "string" || v === "") return [];
  // A Postgres array literal: {a@b.cm,"quoted, value"}
  if (v.startsWith("{") && v.endsWith("}")) {
    return (v.slice(1, -1).match(/"(?:[^"\\]|\\.)*"|[^,]+/g) || [])
      .map((x) => x.trim().replace(/^"|"$/g, "").replace(/\\"/g, '"'))
      .filter(Boolean);
  }
  return [v];
};

/** Normalise the array-shaped fields on a conversation as it comes off the wire. */
const normaliseThread = (t: Thread): Thread => ({
  ...t,
  participants: toAddressList(t.participants),
});

const normaliseMessage = (m: Message): Message => ({
  ...m,
  to_address: toAddressList(m.to_address),
  cc_address: toAddressList(m.cc_address),
});

export const listThreads = (q: ThreadQuery = {}) =>
  tenant<Thread[]>(`/mail/threads${qs(q)}`).then((rows) => (rows || []).map(normaliseThread));
export const getThread = (id: string) =>
  tenant<ThreadDetail>(`/mail/threads/${id}`).then((t) => ({
    ...normaliseThread(t),
    messages: (t.messages || []).map(normaliseMessage),
  }));

/** `alerts`: how many of the reader's alerts about it left the bell with it. */
export const setThreadRead = (id: string, on = true) =>
  tenant<{ email_thread_id: string; messages: number; is_read: boolean; alerts?: number }>(
    `/mail/threads/${id}/read`,
    { method: "POST", body: { on } },
  );
export const setThreadStarred = (id: string, on = true) =>
  tenant<{ email_thread_id: string; messages: number; is_starred: boolean }>(
    `/mail/threads/${id}/star`,
    { method: "POST", body: { on } },
  );
export const moveThread = (id: string, folder: MailFolder) =>
  tenant<{ email_thread_id: string; folder: MailFolder; messages: number }>(
    `/mail/threads/${id}/move`,
    { method: "POST", body: { folder } },
  );
/** Correct the classifier. Recorded as a human decision so no later pass undoes it. */
export const setThreadStream = (id: string, stream: MailStream) =>
  tenant<Thread>(`/mail/threads/${id}/stream`, {
    method: "POST",
    body: { stream },
  });
export const bulkThreads = (body: {
  ids: string[];
  op: BulkOp;
  folder?: MailFolder;
}) =>
  tenant<BulkResult>("/mail/threads/bulk", {
    method: "POST",
    body: body,
  });

/* ── Deletion (H-1) ────────────────────────────────────────────────────────
 *
 * Both endpoints were built — retention-aware, ledgered, and told to the mail
 * server so a deleted message does not come back on the next sync — and neither
 * had a wrapper here. Which is also why `mail-client-api-wiring.test.js` never
 * flagged them: that gate walks the wrappers in this file and asks who calls
 * them, so an endpoint with no wrapper at all is invisible to it. The whole
 * feature was unreachable and nothing said so.
 *
 * `retained_archived` is the field that must never be dropped on the floor. A
 * message sealed into `email_archive` is under retention and stays; reporting
 * "deleted" over a partial result would tell somebody their correspondence is
 * gone when it is not, which is the opposite of what a retention control is
 * for.
 */
export type ThreadDeletion = {
  email_thread_id: string;
  deleted: number;
  retained_archived: number;
  thread_removed: boolean;
};
export const deleteThread = (id: string) =>
  tenant<ThreadDeletion>(`/mail/threads/${id}`, { method: "DELETE" });

export type FolderEmptied = {
  folder: MailFolder;
  connection_id?: string;
  threads: number;
  /** Conversations removed whole. `deleted` and `retained_archived` count MESSAGES. */
  threads_deleted?: number;
  deleted: number;
  retained_archived: number;
  /** Drafts thrown away in another program, taken off the Trash screen. */
  old_drafts: number;
  failed: { email_thread_id: string; error: string }[];
};
/**
 * TRASH and SPAM only, the server refuses anything else by name, and only in
 * ONE mailbox: the one on screen (audit M1). Without `connection_id` this used
 * to empty the folder in every mailbox the person could open, shared ones too.
 */
export const emptyFolder = (folder: "TRASH" | "SPAM", connectionId: string) =>
  tenant<FolderEmptied>("/mail/folders/empty", {
    method: "POST",
    body: { folder, connection_id: connectionId },
  });

/**
 * The rail, in one call: folders with the CALLER's unread counts, plus the two
 * stream totals. One request rather than two, because the halves are drawn as
 * one thing and arriving separately makes the numbers visibly disagree for a
 * frame.
 */
export type FolderRailData = {
  folders: Folder[];
  streams: { HUMAN: number; SYSTEM: number };
  /** How many drafts the Drafts row opens on: the caller's own, and the mailbox's written in Outlook or on a phone. */
  drafts?: number;
  /**
   * Which mailbox the rail is describing. Echoed back because a call that names
   * no mailbox is answered for the caller's default one rather than with
   * nothing, and the caller has to be able to show which that was.
   */
  connection_id?: string | null;
};
export const listFolders = (connectionId?: string) =>
  tenant<FolderRailData>(`/mail/folders${qs({ connection_id: connectionId })}`);

/** What is unread in one mailbox's Inbox: mail from people, and automatic notices. */
export type MailboxUnread = { HUMAN: number; SYSTEM: number };
/**
 * What is unread in every mailbox the caller may open, in one request (MLB-03).
 * `all` is the mail from people across them: the rows of All Unread (MLB-04).
 */
export type UnreadMail = { all: number; mailboxes: Record<string, MailboxUnread> };
export const unreadMail = () => tenant<UnreadMail>("/mail/unread");

/* ── PR-1B: composing ──────────────────────────────────────────────────────
 *
 * Sending is a QUEUE, and the API says so. `sendMessage` returns a queue id and
 * a release time rather than a sent message, because at that moment nothing has
 * been sent — that gap is what makes undo possible, and a client that pretends
 * otherwise will show a confirmation for a message it can still recall.
 */

/** TipTap's document shape. Structural only — the server's serializer is the authority. */
export type EditorDoc = {
  type?: string;
  content?: unknown[];
  [k: string]: unknown;
};

export type Draft = {
  email_draft_id: string;
  user_id: string;
  email_connection_id?: string | null;
  email_thread_id?: string | null;
  reply_to_message_id?: string | null;
  kind: "NEW" | "REPLY" | "REPLY_ALL" | "FORWARD";
  to_address: string[];
  cc_address: string[];
  bcc_address: string[];
  subject?: string | null;
  body_json?: EditorDoc | null;
  /** What WOULD be sent, produced by the server. Never fed back into the editor. */
  body_html?: string | null;
  body_text?: string | null;
  send_point_key?: string | null;
  /** The record it was started from, such as `lead:<id>`. */
  entity_ref?: string | null;
  updated_at?: string | null;
  /** Oversized message, image with no description — worth showing while there is still time. */
  warnings?: string[];
  /** The draft of the mailbox it goes on from, when it was begun outside Praxis (MAI-33). */
  continues?: DraftContinues | null;
};

/** What a Praxis draft goes on from: a draft in the mailbox itself. */
export type DraftContinues = {
  email_server_draft_id: string;
  /** "Outlook", when the draft says so. */
  written_in: string | null;
  /** LIVE: in the mailbox's Drafts. TRASHED: thrown away there. GONE: no longer in it. */
  status: "LIVE" | "TRASHED" | "GONE";
  /** Saved again in that program after it was opened here. */
  changed: boolean;
  sent_at: string | null;
  sent_by_name: string | null;
  /** The text already ends with the program's own signature, so Praxis adds none. */
  own_signature: boolean;
};

/** A draft in the mailbox that was written outside Praxis. One row for all its saves. */
export type ServerDraft = {
  email_server_draft_id: string;
  email_connection_id: string;
  mailbox_address: string;
  subject: string | null;
  to_address: string[];
  cc_address: string[];
  body_preview: string | null;
  attachment_names: string[];
  written_in: string | null;
  saved_at: string | null;
  status: "LIVE" | "TRASHED" | "GONE";
  /** Sent from Praxis, though the mailbox still holds a newer save of it. */
  sent_at: string | null;
  sent_by_name: string | null;
  /** Colleagues who opened it in Praxis to finish it. */
  continued_by: string[];
  versions: number;
  may_send: boolean;
};

/** An outside draft opened in Praxis: the draft, and what the composer needs to draw it. */
export type ContinuedDraft = {
  draft: Draft;
  /** The pictures in its text, by the id the text names them with, as data addresses. */
  pictures: Record<string, string>;
  /** How many of its files could not be brought along, and the names known. */
  files_missing: number;
  missing_names: string[];
};

export type MailAttachment = {
  email_attachment_id: string;
  email_draft_id?: string | null;
  email_message_id?: string | null;
  vault_id?: string | null;
  filename?: string | null;
  content_type?: string | null;
  size_bytes?: number | null;
  direction: "IN" | "OUT";
  disposition: "attachment" | "inline";
  content_id?: string | null;
};

export type AttachmentTray = {
  attachments: MailAttachment[];
  total_bytes: number;
  limit_bytes: number;
  /** Past 10 MB the composer offers a secure link instead — PR-5 wires it. */
  offer_secure_link: boolean;
};

export type QueuedSend = {
  email_send_queue_id: string;
  release_at: string;
  undo_seconds: number;
  status: "HELD" | "QUEUED" | "SENDING" | "SENT" | "FAILED" | "CANCELLED";
  warnings?: string[];
};

export type OutboxEntry = {
  email_send_queue_id: string;
  status: QueuedSend["status"];
  release_at: string;
  attempts: number;
  last_error?: string | null;
  error_code?: string | null;
  payload: { to?: string[]; subject?: string | null };
  created_at: string;
};

export type CommandDescriptor = {
  key: string;
  label: string;
  description: string;
  params: string[];
  module_key: string | null;
  /** /document names a file to attach; everything else inserts data. */
  attaches: boolean;
  available: boolean;
  /** Why not, in the user's words. A greyed command with no reason is worse than none. */
  unavailable_reason: string | null;
};

export type CommandResult = {
  key: string;
  node: EditorDoc;
  attach: { vault_id: string | null } | null;
};

/* Drafts */

/** The caller's own drafts; with a mailbox, the ones its Drafts row holds (one with no mailbox is with their own). */
export const listDrafts = (connectionId?: string) =>
  tenant<Draft[]>(`/mail/drafts${qs({ connection_id: connectionId, limit: 200 })}`);
export const getDraft = (id: string) => tenant<Draft>(`/mail/drafts/${id}`);
export const saveDraft = async (body: Partial<Draft> & { email_draft_id?: string }) => {
  const saved = await tenant<Draft>("/mail/drafts", { method: "POST", body: body });
  // The autosaves after the first one write the same draft.
  return body.email_draft_id ? saved : draftsChanged(saved);
};
export const discardDraft = (id: string) =>
  tenant<{ discarded: boolean }>(`/mail/drafts/${id}`, { method: "DELETE" }).then(draftsChanged);

/** The mailbox's own drafts, written outside Praxis: the current ones, or the ones thrown away. */
export const listServerDrafts = ({ status, connectionId }: { status: "LIVE" | "TRASHED"; connectionId?: string }) =>
  tenant<ServerDraft[]>(`/mail/server-drafts${qs({ status, connection_id: connectionId })}`);

/**
 * Go on writing one in Praxis. Opened before, it is the same Praxis draft.
 * `anyway` answers the warning about a colleague; `fresh` throws the reader's
 * own copy away and takes the newest save from the mailbox.
 */
export const continueServerDraft = (id: string, body: { anyway?: boolean; fresh?: boolean } = {}) =>
  tenant<ContinuedDraft>(`/mail/server-drafts/${id}/continue`, { method: "POST", body: body });

/* Attachments */
export const draftAttachments = (draftId: string) =>
  tenant<AttachmentTray>(`/mail/drafts/${draftId}/attachments`);
export const uploadAttachment = (
  file: File,
  fields: {
    email_draft_id: string;
    disposition?: "attachment" | "inline";
    content_id?: string;
  },
  onProgress?: (percent: number) => void,
) => {
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("email_draft_id", fields.email_draft_id);
  if (fields.disposition) form.append("disposition", fields.disposition);
  if (fields.content_id) form.append("content_id", fields.content_id);
  return tenantWithProgress<
    MailAttachment & { total_bytes: number; offer_secure_link: boolean }
  >("/mail/attachments/upload", form, onProgress || (() => {}));
};
export const attachFromVault = (body: {
  email_draft_id: string;
  vault_id: string;
  filename?: string;
  disposition?: "attachment" | "inline";
}) => tenant<MailAttachment>("/mail/attachments/from-vault", { method: "POST", body: body });
export const removeAttachment = (draftId: string, attachmentId: string) =>
  tenant<{ removed: boolean }>(`/mail/drafts/${draftId}/attachments/${attachmentId}`, { method: "DELETE" });

/* Sending */

/**
 * How a message from a SHARED mailbox is signed: as the team alone (the
 * default), or as the team with a "Sent by <sender>" line. Ignored for a
 * personal mailbox.
 */
export type SignAs = "TEAM" | "TEAM_AND_ME";

export const sendMessage = (body: {
  connectionId: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string | null;
  body_json?: EditorDoc | null;
  email_draft_id?: string | null;
  email_thread_id?: string | null;
  reply_to_message_id?: string | null;
  /** The record it was written from. A conversation with no link yet is linked to it. */
  entity_ref?: string | null;
  in_reply_to?: string | null;
  references?: string[];
  quoted_html?: string | null;
  quoted_text?: string | null;
  undo_seconds?: number;
  idempotency_key?: string;
  sign_as?: SignAs;
  /** The sender has read that a colleague sent it, or that it changed in Outlook, and sends it. */
  send_anyway?: boolean;
}) => tenant<QueuedSend>("/mail/send", { method: "POST", body: body });

export const cancelSend = (queueId: string) =>
  tenant<{ status: "CANCELLED" }>(`/mail/send/${queueId}/cancel`, { method: "POST" });

/**
 * Send a failed message again, after the operator fixed what refused it.
 *
 * The row is requeued with its frozen payload, so this is not a second message:
 * same queue id, same Message-ID, same attachments. 409 when the row is not
 * FAILED any more — another tab pressed it first, or the flusher picked it up.
 */
export const retrySend = (queueId: string, body: { send_anyway?: boolean } = {}) =>
  tenant<{
    email_send_queue_id: string;
    status: OutboxEntry["status"];
    release_at: string;
    attempts: number;
  }>(`/mail/send/${queueId}/retry`, { method: "POST", body: body });

/** One mailbox's unsent mail: each mailbox's Outbox lists its own (MBX-06). */
export const listOutbox = (connectionId?: string) =>
  tenant<OutboxEntry[]>(`/mail/outbox${qs({ connection_id: connectionId })}`);

/* Slash commands */
export const listCommands = (lang?: string) =>
  tenant<CommandDescriptor[]>(`/mail/commands${qs({ lang })}`);
export const runCommand = (key: string, body: {
  params?: Record<string, string | number>;
  lang?: string;
  entity_ref?: string | null;
  email_thread_id?: string | null;
}) => tenant<CommandResult>(`/mail/commands/${encodeURIComponent(key)}`, {
  method: "POST", body: body,
});

/* ── PR-2: signatures ──────────────────────────────────────────────────── */

export type SignatureTemplate = {
  signature_template_id: string;
  key: string;
  name: string;
  description?: string | null;
  layout: Record<string, unknown>;
  copy_en: Record<string, unknown>;
  copy_fr: Record<string, unknown>;
  scope_kind: "TENANT" | "DEPARTMENT" | "ENTITY";
  scope_value?: string | null;
  is_default: boolean;
  is_system: boolean;
  is_active: boolean;
};

export type SignatureProfile = {
  person: {
    user_id?: string;
    user_full_name?: string | null;
    employee_full_name?: string | null;
    /** The name the signature prints: the signatory name, else the full name. */
    signature_name?: string | null;
    job_title?: string | null;
    department?: string | null;
  } | null;
  profile: {
    phone_desk?: string | null;
    phone_mobile?: string | null;
    whatsapp?: string | null;
    credentials?: string | null;
    booking_url?: string | null;
    language?: "en" | "fr" | null;
    is_enabled?: boolean;
    signature_template_id?: string | null;
  } | null;
  preview: { html?: string; text?: string; language?: string } | null;
};

export const getSignatureProfile = () => tenant<SignatureProfile>("/mail/signature");
export const saveSignatureProfile = (body: Record<string, unknown>) =>
  tenant("/mail/signature", { method: "PUT", body: body });
export const previewSignature = (lang?: string) =>
  tenant<{ html: string; text: string }>(`/mail/signature/preview${lang ? `?lang=${lang}` : ""}`);
export const listSignatureTemplates = () => tenant<SignatureTemplate[]>("/mail/signature/templates");

/** MOD-70 `edit`. The server refuses to deactivate a seeded template. */
export const updateSignatureTemplate = (
  id: string,
  patch: Partial<Pick<SignatureTemplate, "name" | "is_default" | "is_active">>,
) =>
  tenant<SignatureTemplate>(`/mail/signature/templates/${id}`, {
    method: "PATCH",
    body: patch,
  });

export type SignatureMotto = {
  signature_template_id: string;
  name: string;
  /** Empty string means "no motto", which is a value, not a missing record. */
  en: string;
  fr: string;
};

/**
 * The motto/slogan on one template, per language.
 *
 * A pair of its own rather than a slice of the template PATCH, because the
 * motto lives inside the `copy_en` / `copy_fr` blobs and writing it through
 * those means read-modify-write — get it wrong and the confidentiality notice
 * in the same object is erased. The server does the merge; this sends strings.
 */
export const getSignatureMotto = (templateId: string) =>
  tenant<SignatureMotto>(`/mail/signature/templates/${templateId}/motto`);

export const saveSignatureMotto = (
  templateId: string,
  body: { en?: string; fr?: string },
) =>
  tenant<SignatureMotto>(`/mail/signature/templates/${templateId}/motto`, {
    method: "POST",
    body,
  });

/** How long Send waits before a message cannot be taken back, company-wide. */
export type UndoWindow = { seconds: number; choices: number[]; default: number };

export const getUndoWindow = () => tenant<UndoWindow>("/mail/settings/undo-window");

export const saveUndoWindow = (seconds: number) =>
  tenant<UndoWindow>("/mail/settings/undo-window", { method: "PUT", body: { seconds } });

/** The two notices printed as live text under the card, per language. */
export type SignatureNotices = {
  signature_template_id: string;
  notice: { en: string; fr: string };
  confidentiality: { en: string; fr: string };
};

export const getSignatureNotices = (templateId: string) =>
  tenant<SignatureNotices>(`/mail/signature/templates/${templateId}/notices`);

export const saveSignatureNotices = (
  templateId: string,
  body: Partial<Pick<SignatureNotices, "notice" | "confidentiality">>,
) =>
  tenant<SignatureNotices>(`/mail/signature/templates/${templateId}/notices`, {
    method: "POST",
    body,
  });

/** One of the entity's addresses, and whether and how the signature shows it. */
export type SignatureAddress = {
  address_id: string;
  type: string;
  text: string;
  on_signature: boolean;
  label_en: string;
  label_fr: string;
};

export type SignatureAddresses = {
  entity: { entity_id: string; name: string | null };
  addresses: SignatureAddress[];
};

export const getSignatureAddresses = () =>
  tenant<SignatureAddresses>("/mail/signature/addresses");

export const saveSignatureAddresses = (body: {
  entity_id: string;
  addresses: Pick<SignatureAddress, "address_id" | "on_signature" | "label_en" | "label_fr">[];
}) => tenant<SignatureAddresses>("/mail/signature/addresses", { method: "PUT", body });

/** The whole signature as sent mail carries it: card image plus notices. */
export type SignatureForUse = { html: string; text: string; language: string };

/** The caller's own, for pasting into Outlook or Gmail. */
export const getSignatureForUse = (lang: string) =>
  tenant<SignatureForUse>(`/mail/signature/copy?lang=${encodeURIComponent(lang)}`);

/** A colleague's, for an administrator (MOD-70 view). */
export const getStaffSignatureForUse = (userId: string, lang: string) =>
  tenant<SignatureForUse>(
    `/mail/signature/staff/${encodeURIComponent(userId)}/copy?lang=${encodeURIComponent(lang)}`,
  );

/** Email a colleague their own signature from the caller's mailbox (MOD-70 edit). */
export const sendSignatureToStaff = (userId: string, language: string) =>
  tenant<{ to: string; from: string }>(
    `/mail/signature/staff/${encodeURIComponent(userId)}/send`,
    { method: "POST", body: { language } },
  );

export async function downloadSignaturePng(opts: { language?: string; scale?: 1 | 2 | 3 } = {}) {
  const q = new URLSearchParams();
  if (opts.language) q.set("lang", opts.language);
  if (opts.scale) q.set("scale", String(opts.scale));
  const { tenantDownload } = await import("./api-client");
  await tenantDownload(`/mail/signature/png?${q.toString()}`, `signature-${opts.scale || 1}x.png`);
}

/** One blank field on the signature, and where to go and fill it. */
export type SignatureGap = {
  key: string;
  label: string;
  /** "you", "HR", "an administrator" — who can fill it. */
  owner: string;
  hint: string;
  scope: "self" | "hr" | "entity" | "brand" | "template";
  /**
   * Null for either of two reasons, and they mean different things: the caller
   * has no grant on the surface that owns the field, OR the server could not
   * build a link that lands on the control (see `precise`). A link is never
   * degraded to "somewhere near it".
   */
  href: string | null;
  actionable: boolean;
  /** The path in words — "Master data → Corporate entities → …". Always set. */
  where: string | null;
  /** True when `href` lands on the field itself. False means there is no href. */
  precise: boolean;
};

export type SignatureCard = {
  kind: string;
  gaps?: SignatureGap[];
  /** The full HTML document the PNG renderer screenshots. Null for the
   *  non-card layouts, which have no separate card document. */
  document: string | null;
  html?: string;
  width: number;
  height: number;
  language?: string;
  /** What the law makes the company print under the signature, as text. Null for most countries. */
  legal_line?: string | null;
  legal_language?: string | null;
};

/** The card exactly as it will be rendered to PNG. See signature.service.cardPreview. */
export const getSignatureCard = (lang?: string) =>
  tenant<SignatureCard>(`/mail/signature/card${lang ? `?lang=${lang}` : ""}`);

/**
 * A brand colour, by NAME. These are the five colour fields Appearance stores,
 * and they are the only values the card's role mapping accepts — there is no
 * hex on this wire in either direction that was not resolved from one of them.
 */
export type BrandColorKey =
  | "primary"
  | "secondary"
  | "accent"
  | "accentDeep"
  | "accentGlow";

/** One card role: what it paints, which brand colour it is pointed at, and the
 *  hex that produces. `source` is the live answer, `default_source` what it
 *  would be with no re-point — the two differ exactly when `is_repointed`. */
export type SignatureRole = {
  role: "ink" | "glow" | "warm";
  paints: string;
  /** "custom" when the role carries a colour of the signature's own. */
  source: BrandColorKey | "custom";
  default_source: BrandColorKey;
  is_repointed: boolean;
  is_custom: boolean;
  hex: string;
};

export type SignaturePalette = {
  template: {
    signature_template_id: string;
    name: string;
    /** "card" is the only layout these colours reach. */
    kind: string;
    is_system: boolean;
    is_default: boolean;
    scope_kind: "TENANT" | "DEPARTMENT" | "ENTITY";
    scope_value?: string | null;
  };
  /** `is_set` false means the tenant has not chosen that colour and is
   *  rendering the Praxis default — worth saying rather than presenting a
   *  borrowed colour as theirs. */
  brand: { key: BrandColorKey; hex: string; is_set: boolean }[];
  roles: SignatureRole[];
};

/**
 * Which of the tenant's brand colours paints which part of the card.
 *
 * MOD-70, and stored on the TEMPLATE, so it moves everyone rendering with it.
 * Not a colour picker: the only values it takes are the names of brand colours
 * already set in Appearance, so the brand keeps one definition and the card
 * follows it. `null` for a role hands it back to the default mapping.
 */
export const getSignaturePalette = () =>
  tenant<SignaturePalette>("/mail/signature/palette");

/** A brand key, a `#rrggbb` of the signature's own, or `null` for the default. */
export const saveSignaturePalette = (
  templateId: string,
  roles: Partial<Record<"ink" | "glow" | "warm", BrandColorKey | string | null>>,
) =>
  tenant<SignaturePalette>(`/mail/signature/templates/${templateId}/palette`, {
    method: "PUT",
    body: roles,
  });

/** The caller's own staff record. `/employees/mine` — no grant, no id. */
export type MyEmployee = {
  linked: boolean;
  employee: null | {
    employee_id: string;
    full_name: string | null;
    job_title: string | null;
    department: string | null;
    email: string | null;
    phone_desk: string | null;
    phone_mobile: string | null;
    entity_id: string | null;
    is_active: boolean | null;
  };
};

export const getMyEmployee = () => tenant<MyEmployee>("/employees/mine");

/** Only the caller's own phones are writable here; the server allow-lists. */
export const updateMyEmployee = (patch: {
  phone_desk?: string | null;
  phone_mobile?: string | null;
}) => tenant<MyEmployee>("/employees/mine", { method: "PATCH", body: patch });

export type SignatureStaff = {
  user_id: string;
  full_name: string;
  job_title: string | null;
  department: string | null;
  email: string | null;
  has_profile: boolean;
};

export const listSignatureStaff = (q?: string) =>
  tenant<SignatureStaff[]>(`/mail/signature/staff${q ? `?q=${encodeURIComponent(q)}` : ""}`);

/** One ZIP of PNGs for the selected staff. MOD-70 `edit`. */
export async function downloadSignatureBatch(body: {
  user_ids: string[];
  language?: string;
  scale?: 1 | 2 | 3;
}) {
  const stamp = new Date().toISOString().slice(0, 10);
  const { tenantDownloadPost } = await import("./api-client");
  await tenantDownloadPost("/mail/signature/batch", body, `signatures-${stamp}.zip`);
}

export type SignatureDiagnosticStep = {
  step: string;
  ok: boolean;
  why?: string;
  [detail: string]: unknown;
};

export type SignatureDiagnostics = {
  ok: boolean;
  /** The step to fix. The ones after it are usually consequences. */
  first_failure: string | null;
  renderer_version: number;
  steps: SignatureDiagnosticStep[];
};

/**
 * Run the card-delivery chain and report the first broken link. MOD-70 `view`.
 *
 * `write: true` also stores one throwaway object, which is the only way to
 * prove the storage leg rather than infer it.
 */
export const diagnoseSignature = (write = false) =>
  tenant<SignatureDiagnostics>(`/mail/signature/diagnose${write ? "?write=true" : ""}`);

/* ── PR-3, PR-4, PR-5 ──────────────────────────────────────────────────────
 *
 * Binding, the dossier drawer, action cards, notes, conversion, document
 * intake, the AI layer, triage, SLA, secure links, visibility, anti-spoof and
 * the archive all live in `mail-api-work.ts`.
 *
 * Split because this file passed a thousand lines and that section — the newest
 * and least exercised third of the mail API — was the part nobody could see the
 * shape of. Re-exported here so every existing `import * as api from
 * "@/lib/mail-api"` keeps working; new code may import either.
 */
export * from "./mail-api-work";
