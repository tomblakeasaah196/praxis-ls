/**
 * Support & Feedback — the tenant→Praxis channel (PRD §11.2).
 *
 * One module for the API + the ticket vocabulary, because the raise modal,
 * the ticket list, the thread and the rail shortcut all speak the same kinds
 * and hit the same endpoints. The kind list here, the Zod enum in
 * src/modules/dashboard/support/support.validator.js and the CHECK in
 * platform migration 0105 are the three copies that must agree — keep them
 * together in review.
 *
 * ATTACHMENT BYTES ARE NEVER A PLAIN `src`. The read is scoped to this
 * tenant's ticket (or the caller's own in-flight upload), so it carries the
 * Bearer token: the same rule smartcomm applies to its chat media, fetched
 * to an object URL that the caller revokes.
 */
import { tenant, uploadFile, tenantObjectUrl } from "@/lib/api-client";
import { tr, trc } from "@/lib/i18n";

export type TicketKind =
  | "SUPPORT"
  | "BUG"
  | "FEATURE"
  | "BILLING"
  | "SECURITY"
  | "DATA"
  | "COMMS"
  | "URGENT"
  | "REQUEST";

export type TicketStatus = "NEW" | "TRIAGED" | "IN_PROGRESS" | "SHIPPED" | "DECLINED";

export type TicketAttachment = {
  attachment_id: string;
  file_name: string;
  mime_type: string;
  byte_size: number;
  created_at: string;
};

export type TicketReply = {
  reply_id: string;
  author_side: "TENANT" | "PRAXIS";
  /** The writer's email on the organisation's side; Praxis's own label otherwise. */
  author_label?: string | null;
  /** The organisation's writer by name, when the server could read it. */
  author_name?: string | null;
  body: string;
  is_internal: boolean;
  created_at: string;
  attachments: TicketAttachment[];
};

export type Ticket = {
  ticket_id: string;
  kind: TicketKind;
  title: string;
  body?: string | null;
  status: TicketStatus;
  /** Who raised it. Every person sees every ticket of their organisation
   *  (owner, 09/12/2026), so the list and the thread say whose it is. */
  raised_by_email?: string | null;
  raised_by_name?: string | null;
  csat?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
  /** List rows only: the last public reply, for "most recently active". */
  last_reply_at?: string | null;
  /** Detail fetches: the ticket's own images, then the thread. */
  attachments?: TicketAttachment[];
  replies?: TicketReply[];
};

/**
 * Dropdown order is triage order: the everyday kinds first, the rare ones last.
 *
 * WHY FOUR OF THESE ARE NOT TITLE CASE. §3.18 makes a select option chrome, so
 * an option that NAMES a kind is Title Case ("Billing & Account"). The first
 * four do not name a kind, they finish a sentence the person is saying about
 * themselves, and "Support: I Need Help" reads machine-written — which is the
 * complaint the no-dashes rule came from in the first place. The boundary is
 * written into §3.18: a name is Title Cased, a complete statement is left in
 * sentence case and says why.
 */
export const KIND_OPTIONS: { value: TicketKind; label: string }[] = [
  { value: "SUPPORT", label: "Support: I need help" }, // @prose:keep a statement, not a name
  { value: "BUG", label: "Bug: something's broken" }, // @prose:keep a statement, not a name
  { value: "FEATURE", label: "Feature: I'd like an improvement" }, // @prose:keep a statement, not a name
  { value: "URGENT", label: "Urgent: this is blocking us now" }, // @prose:keep a statement, not a name
  { value: "BILLING", label: "Billing & Account" },
  { value: "SECURITY", label: "Security & Access" },
  { value: "DATA", label: "Data & Import" },
  { value: "COMMS", label: "Communication & Notifications" },
  { value: "REQUEST", label: "Something Else" },
];

export const KIND_LABEL: Record<TicketKind, string> = {
  SUPPORT: "Support",
  // @french:keep a ticket's type, drawn by kindWords() with its own French
  BUG: "Bug",
  // @french:keep a ticket's type, drawn by kindWords() with its own French
  FEATURE: "Feature",
  URGENT: "Urgent",
  BILLING: "Billing",
  SECURITY: "Security",
  // @french:keep a ticket's type, drawn by kindWords() with its own French
  DATA: "Data",
  COMMS: "Comms",
  REQUEST: "Request",
};

/** A ticket's type and status in the reader's language. A ticket is masculine in French, a type is a name of its own. */
export const kindWords = (kind: TicketKind): string => (KIND_LABEL[kind] ? trc(KIND_LABEL[kind], "ticket") : kind);
export const statusWords = (status: TicketStatus): string => (STATUS_LABEL[status] ? tr(STATUS_LABEL[status]) : status);

export const KIND_TONE: Record<TicketKind, "ok" | "warn" | "bad" | "blue" | "orange" | "mute"> = {
  SUPPORT: "blue",
  BUG: "bad",
  FEATURE: "orange",
  URGENT: "bad",
  BILLING: "warn",
  SECURITY: "warn",
  DATA: "blue",
  COMMS: "blue",
  REQUEST: "mute",
};

/**
 * The words a person reads, which are not the codes (owner, 09/12/2026).
 * SHIPPED is Praxis's word for "the fix is out", and to people who ship
 * containers all day it read as a shipment; TRIAGED is Praxis's sorting step,
 * which to the person who wrote in means only that it was received. The codes,
 * the console and the database are unchanged.
 */
export const STATUS_LABEL: Record<TicketStatus, string> = {
  NEW: "New",
  TRIAGED: "Received",
  IN_PROGRESS: "In Progress",
  SHIPPED: "Resolved",
  DECLINED: "Declined",
};

export const STATUS_TONE: Record<TicketStatus, "ok" | "warn" | "bad" | "blue" | "orange" | "mute"> = {
  NEW: "warn",
  TRIAGED: "blue",
  IN_PROGRESS: "blue",
  SHIPPED: "ok",
  DECLINED: "bad",
};

export const isResolved = (s: TicketStatus) => s === "SHIPPED" || s === "DECLINED";

/** Who raised a ticket, as a person reads it: the name, else the email. */
export const raiserOf = (t: Pick<Ticket, "raised_by_name" | "raised_by_email">) =>
  t.raised_by_name || t.raised_by_email || "";

export type TicketContext = Record<string, unknown>;

export const listTickets = (status?: string) =>
  tenant<Ticket[]>(`/support/tickets${status ? `?status=${status}` : ""}`);

export const getTicket = (id: string) =>
  tenant<Ticket>(`/support/tickets/${encodeURIComponent(id)}`);

export const createTicket = (body: {
  kind: TicketKind;
  title: string;
  body?: string;
  context?: TicketContext;
  attachmentIds?: string[];
}) =>
  tenant<Ticket>("/support/tickets", {
    method: "POST",
    body: {
      kind: body.kind,
      title: body.title,
      body: body.body,
      context: body.context,
      attachment_ids: body.attachmentIds && body.attachmentIds.length ? body.attachmentIds : undefined,
    },
  });

export const postReply = (id: string, body: { body: string; attachmentIds?: string[] }) =>
  tenant<TicketReply>(`/support/tickets/${encodeURIComponent(id)}/replies`, {
    method: "POST",
    body: {
      body: body.body,
      attachment_ids: body.attachmentIds && body.attachmentIds.length ? body.attachmentIds : undefined,
    },
  });

export const postCsat = (id: string, csat: number) =>
  tenant<Ticket>(`/support/tickets/${encodeURIComponent(id)}/csat`, {
    method: "POST",
    body: { csat },
  });

/**
 * One screenshot, up on its own request — the id goes onto the ticket or
 * reply that follows. `profile: "document"` is deliberate: a bug screenshot
 * must keep matching the screen, never a tonally-corrected version of it.
 */
export const uploadTicketImage = (
  file: File,
  ctx: { onProgress: (percent: number) => void; signal: AbortSignal },
) =>
  uploadFile<TicketAttachment>("/tenant/support/attachments", file, {
    field: "file",
    onProgress: ctx.onProgress,
    signal: ctx.signal,
  });

/** Bytes of one attachment, as an object URL for an <img> (caller revokes). */
export const ticketAttachmentUrl = (attachmentId: string, signal?: AbortSignal) =>
  tenantObjectUrl(`/support/attachments/${encodeURIComponent(attachmentId)}`, signal);
