/**
 * Leads (MOD-20): the calls and the words the Lead 360 screens share
 * (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.2).
 *
 * One row per company. What it asks for is a REQUEST (`/quote-requests`), which
 * is also the deal; what happened is an ACTIVITY; what happens next is a dated
 * NEXT STEP. Every payload is validated by `@shared` lead / quoteRequest, the
 * same shapes the API parses with, so a form cannot accept what the route
 * refuses.
 */
import { lead as leadShape, quoteRequest } from "@shared";
import { tenant, tenantDownload, tenantObjectUrl, tenantPaged } from "@/lib/api-client";
import { tr, trc } from "@/lib/i18n";

/* ── shapes (src/modules/sales/lead, sales-360.service.js) ─────────────────── */

export type NextStep = {
  task_id: string;
  action: string;
  due_at: string | null;
  status?: string;
  assigned_to?: string | null;
  overdue?: boolean;
  /** The people who may still take it (user ids): a new lead nobody has yet. */
  offered_to?: string[];
};

export type LeadRow = {
  lead_id: string;
  company_name: string;
  contact_name?: string | null;
  email?: string | null;
  phone?: string | null;
  status: "OPEN" | "ARCHIVED" | string;
  is_client: boolean;
  client_id?: string | null;
  client_name?: string | null;
  owner_user_id?: string | null;
  owner_name?: string | null;
  source?: string | null;
  archived_reason?: string | null;
  next_step_action?: string | null;
  next_step_due_at?: string | null;
  next_step_overdue?: boolean;
  open_value?: number | string | null;
  open_currency?: string | null;
  open_requests?: number;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};

export type LeadTiles = {
  due_today: number;
  overdue: number;
  open_value: number | null;
  open_currency: string | null;
  money_visible: boolean;
};

export type LeadView = (typeof leadShape.VIEWS)[number];

export type LeadListQuery = {
  view?: LeadView | "";
  due?: "today" | "overdue" | "";
  has_value?: boolean;
  q?: string;
  sort?: string;
  limit?: number;
  offset?: number;
};

export type LeadPage = { rows: LeadRow[]; total: number; tiles: LeadTiles | null };

export async function listLeads(query: LeadListQuery): Promise<LeadPage> {
  const p = new URLSearchParams();
  if (query.view) p.set("view", query.view);
  if (query.due) p.set("due", query.due);
  if (query.has_value) p.set("has_value", "true");
  if (query.q && query.q.trim()) p.set("q", query.q.trim());
  if (query.sort) p.set("sort", query.sort);
  p.set("limit", String(query.limit ?? 50));
  p.set("offset", String(query.offset ?? 0));
  const res = await tenantPaged<LeadRow[]>(`/leads?${p.toString()}`);
  const tiles = (res.meta?.tiles as LeadTiles | undefined) ?? null;
  return { rows: res.data || [], total: res.total ?? (res.data || []).length, tiles };
}

export type Duplicate = {
  lead_id: string | null;
  client_id: string | null;
  company_name: string;
  is_client: boolean;
  status?: string | null;
  matched_on: ("email" | "phone" | "company")[];
  exact: boolean;
};

export async function findDuplicates(keys: { company_name?: string; email?: string; phone?: string }) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(keys)) if (v && v.trim()) p.set(k, v.trim());
  if (![...p.keys()].length) return { exact: [] as Duplicate[], similar: [] as Duplicate[] };
  return tenant<{ exact: Duplicate[]; similar: Duplicate[] }>(`/leads/duplicates?${p.toString()}`);
}

/** The company row of a client the duplicate check found without one. */
export const clientRow = (clientId: string) =>
  tenant<{ lead_id: string }>(`/leads/clients/${encodeURIComponent(clientId)}/row`, { method: "POST" });

export type ActivityItem = {
  type: "activity" | "meeting" | "mail" | "quotation" | "stage" | "costing";
  at: string;
  kind?: string | null;
  title?: string | null;
  body?: string | null;
  author_name?: string | null;
  quote_request_id?: string | null;
  count?: number;
  revoked?: boolean;
  /** A costing line: who was told, who could not be reached, and when (LED-07). */
  notice?: { at: string; told: string[]; missed: string[] } | null;
  /** Set while the costing is still to price: when it was last chased, and from when it can be again. */
  remind?: { last_at: string | null; last_by: string | null; from: string | null } | null;
  ref: { type: string; id: string };
};

export type RequestCard = {
  quote_request_id: string;
  public_ref?: string | null;
  title?: string | null;
  stage: string;
  intake_channel?: string | null;
  service_name_en?: string | null;
  service_name_fr?: string | null;
  service_category?: string | null;
  incoterm?: string | null;
  origin_location?: string | null;
  destination_location?: string | null;
  /** The card of its service: SEA, AIR… */
  service_mode?: string | null;
  /** The ends whose port is typed text, with no place behind it yet (PRT-05). */
  ports_to_confirm?: ("origin" | "destination")[];
  estimated_weight?: number | string | null;
  estimated_value?: number | string | null;
  currency?: string | null;
  lost_reason_code?: string | null;
  lost_reason?: string | null;
  settled_at?: string | null;
  dossier_id?: string | null;
  dossier_ref?: string | null;
  created_at?: string;
  quotations?: number;
};

export type QuotationRow = {
  quotation_id: string;
  doc_number?: string | null;
  status: string;
  currency?: string | null;
  total_ttc: number | string | null;
  valid_until?: string | null;
  costing_id?: string | null;
  sent_at?: string | null;
  viewed_at?: string | null;
  quote_request_id?: string | null;
  request_ref?: string | null;
  request_title?: string | null;
  created_at?: string;
};

export type LeadRecord = LeadRow & {
  country?: string | null;
  address?: string | null;
  niu?: string | null;
  rccm?: string | null;
  entity_id?: string | null;
  entity_name?: string | null;
  client_type_hint?: string | null;
  payment_terms_days?: number | null;
  service_interest?: string | null;
  created_at?: string;
};

export type LeadDossier = {
  lead: LeadRecord;
  next_step: NextStep | null;
  next_step_required: boolean;
  counts: { activity: number; requests: number; quotations: number };
  activity: ActivityItem[];
  requests: RequestCard[];
  quotations: QuotationRow[];
  kpis: { money_visible: boolean; open_requests?: number; open_value?: number | null };
  client: { client_id: string; name?: string | null } | null;
};

export const fetchDossier = (leadId: string) => tenant<LeadDossier>(`/leads/${encodeURIComponent(leadId)}/360`);

/** A conversation with the company, in whichever of our mailboxes it is (LED-03). */
export type LeadMailThread = {
  email_thread_id: string;
  subject?: string | null;
  mailbox_address: string;
  message_count: number;
  has_attachment: boolean;
  last_direction: "IN" | "OUT";
  last_from_address: string;
  last_from_name?: string | null;
  last_preview?: string | null;
  last_message_at: string;
  /** The reader has this mailbox: they can open it in Mail and answer. */
  can_open: boolean;
};
export type LeadMailMessage = {
  email_message_id: string;
  direction: "IN" | "OUT";
  from_address: string;
  from_name?: string | null;
  to_address: string[] | null;
  cc_address: string[] | null;
  subject?: string | null;
  body_html?: string | null;
  body_text?: string | null;
  received_at: string;
  attachments: { email_attachment_id: string; vault_id?: string | null; filename?: string | null; content_type?: string | null; size_bytes?: number | string | null; content_id?: string | null }[];
  /** The pictures the text draws that came with the email: a signature's logo, a screenshot. */
  inline_parts?: { email_attachment_id: string; filename?: string | null; content_id?: string | null }[];
  /** Mail's own rule for this sender: `trusted` pictures show at once. */
  image_trust?: { trusted: boolean; reason: string | null };
};
export type LeadMailDetail = Pick<LeadMailThread, "email_thread_id" | "subject" | "mailbox_address" | "can_open"> & {
  messages: LeadMailMessage[];
  names?: Record<string, string>;
};
export const fetchLeadMails = (leadId: string) => tenant<LeadMailThread[]>(`/leads/${encodeURIComponent(leadId)}/mails`);
export const fetchLeadMail = (leadId: string, threadId: string) =>
  tenant<LeadMailDetail>(`/leads/${encodeURIComponent(leadId)}/mails/${encodeURIComponent(threadId)}`);
/** A file out of one of those emails, for whoever may read the email. */
export const downloadLeadMailFile = (leadId: string, attachmentId: string, filename: string) =>
  tenantDownload(`/leads/${encodeURIComponent(leadId)}/mails/attachments/${encodeURIComponent(attachmentId)}`, filename);
/** The same file as an object URL, for a picture the email draws. The caller revokes it. */
export const leadMailPart = (leadId: string, attachmentId: string, signal?: AbortSignal) =>
  tenantObjectUrl(`/leads/${encodeURIComponent(leadId)}/mails/attachments/${encodeURIComponent(attachmentId)}`, signal);
/** One remote picture of one of those emails, fetched by our server, so the sender does not learn who opened it. */
export const leadMailImage = (leadId: string, messageId: string, url: string, signal?: AbortSignal) =>
  tenantObjectUrl(`/leads/${encodeURIComponent(leadId)}/mails/messages/${encodeURIComponent(messageId)}/remote-image?url=${encodeURIComponent(url)}`, signal);
/** Put it on a request as one of its documents: the same file, not a copy. */
export const fileMailOnRequest = (requestId: string, attachmentId: string) =>
  tenant(`/quote-requests/${encodeURIComponent(requestId)}/attachments/from-mail`, {
    method: "POST",
    body: quoteRequest.fromMail.parse({ email_attachment_id: attachmentId }),
  });

const post = <T = unknown>(path: string, body?: unknown, method = "POST") => tenant<T>(path, { method, body });
const at = (id: string) => `/leads/${encodeURIComponent(id)}`;

/** Request Documents: the client activation checklist and the email for the picked ones. */
export type DocumentRequest = {
  lead_id: string;
  to: string | null;
  language: "en" | "fr";
  documents: { document_type_id: string; code: string; name: string; on_file: boolean }[];
  picked: string[];
  email: { subject: string; html: string; text: string } | null;
  entity_ref: string;
};

export function fetchDocumentRequest(id: string, opts: { ids?: string[]; language?: "en" | "fr" } = {}) {
  const p = new URLSearchParams();
  if (opts.ids && opts.ids.length) p.set("ids", opts.ids.join(","));
  if (opts.language) p.set("language", opts.language);
  const q = p.toString();
  return tenant<DocumentRequest>(`${at(id)}/document-request${q ? `?${q}` : ""}`);
}

export const captureLead = (body: Record<string, unknown>) => post<LeadRecord>("/leads", body);
export const updateLead = (id: string, patch: Record<string, unknown>) => post<LeadRecord>(at(id), patch, "PATCH");
export const logActivity = (id: string, body: Record<string, unknown>) => post(`${at(id)}/activities`, body);
export const setNextStep = (id: string, step: Record<string, unknown>) => post(`${at(id)}/next-step`, step, "PUT");
export const completeNextStep = (id: string, body: Record<string, unknown>) => post(`${at(id)}/next-step/done`, body);
export const archiveLead = (id: string, body: Record<string, unknown>) => post(`${at(id)}/archive`, body);
export const reopenLead = (id: string, body: Record<string, unknown>) => post(`${at(id)}/reopen`, body);
export const makeClient = (id: string, body: Record<string, unknown>) => post(`${at(id)}/make-client`, body);

/* ── requests: the deal ─────────────────────────────────────────────────── */

/** One request as its panel reads it: its own columns, and WHOSE it is (E2E-45). */
export type RequestRow = Record<string, unknown> & {
  quote_request_id: string;
  stage?: string;
  public_ref?: string | null;
  lead_id?: string | null;
  lead_merged_into?: string | null;
  lead_company_name?: string | null;
  lead_client_id?: string | null;
  client_id?: string | null;
  client_name?: string | null;
  requester_company?: string | null;
  dossier_id?: string | null;
  /** Which of our companies answers it, and what already holds it there. */
  entity_id?: string | null;
  entity_name?: string | null;
  several_companies?: boolean;
  company_held_by?: "FILE" | "QUOTATION" | "COSTING" | null;
  /** The office the client asked for in the portal: a region, or TEAM (16030). */
  office_choice?: string | null;
};

/** What a win did, and what it could not do yet (quote_request.win.js). */
export type WinResult = {
  dossier_id: string | null;
  dossier_ref?: string | null;
  client_id?: string | null;
  file_pending?: { code: string; message: string } | null;
  client_pending?: { code: string; message: string } | null;
};

const rq = (id: string) => `/quote-requests/${encodeURIComponent(id)}`;
export const fetchRequest = (id: string) => tenant<RequestRow>(rq(id));
export const moveStage = (id: string, body: Record<string, unknown>) => post(`${rq(id)}/stage`, body);
export const markWon = (id: string, body: Record<string, unknown> = {}) => post<WinResult>(`${rq(id)}/mark-won`, body);
/** The operations file of a request already won that has none (E2E-42). */
export const openRequestFile = (id: string, body: { entity_id?: string } = {}) => post<WinResult>(`${rq(id)}/open-file`, body);

/** The board's cards: one column's requests, newest first. */
export async function boardColumn(stage: string, q = "") {
  const p = new URLSearchParams({ stage, limit: "50", sort: "created_at" });
  if (q.trim()) p.set("q", q.trim());
  const out = await tenant<{ rows?: Record<string, unknown>[]; total?: number }>(`/quote-requests?${p.toString()}`);
  return { rows: out?.rows || [], total: out?.total ?? 0 };
}

/** Where an old opportunity's link lands: the request it became (14512). */
export async function requestForOpportunity(opportunityId: string) {
  const p = new URLSearchParams({ converted_opportunity_id: opportunityId, limit: "1" });
  const out = await tenant<{ rows?: Record<string, unknown>[] }>(`/quote-requests?${p.toString()}`);
  return (out?.rows || [])[0] || null;
}

/* ── meetings ───────────────────────────────────────────────────────────── */

export const scheduleMeeting = (body: Record<string, unknown>) => post<{ meeting_id: string }>("/meetings", body);

/* ── the words ──────────────────────────────────────────────────────────── */

export const STAGES = quoteRequest.STAGES;
export const OPEN_STAGES = quoteRequest.OPEN_STAGES;
export const LOST_REASONS = quoteRequest.LOST_REASONS;
export const ACTIVITY_KINDS = leadShape.ACTIVITY_KINDS;

const STAGE: Record<string, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  MEETING: "Meeting",
  QUOTED: "Quoted",
  WON: "Won",
  LOST: "Lost",
};
export const stageLabel = (s: string | null | undefined) => (s ? trc(STAGE[s] || s, "stage") : "");

const LOST: Record<string, string> = {
  PRICE: "Price",
  TIMING: "Timing",
  COMPETITOR: "Competitor",
  NO_RESPONSE: "No Response",
  OTHER: "Other",
};
export const lostReasonLabel = (s: string | null | undefined) => (s ? tr(LOST[s] || s) : "");

const KIND: Record<string, string> = {
  CALL: "Call",
  EMAIL: "Email",
  WHATSAPP: "WhatsApp",
  VISIT: "Visit",
  NOTE: "Note",
};
export const activityKindLabel = (s: string | null | undefined) => (s ? tr(KIND[s] || s) : "");

export const VIEW_LABEL: Record<LeadView, string> = {
  open: "All",
  mine: "Mine",
  prospects: "Prospects",
  clients: "Clients",
  archived: "Archived",
};

/* ── dates ──────────────────────────────────────────────────────────────── */

const pad = (n: number) => String(n).padStart(2, "0");

/** A local wall-clock moment as `DateTimeField` stores it: `YYYY-MM-DDTHH:mm`. */
export function localMoment(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The next step a form proposes, "Call back", in the reader's language: it goes into a box they can change. */
export const proposedNextStep = () => tr(leadShape.DEFAULT_NEXT_STEP_ACTION);

/** Tomorrow at 09:00, the default next step's date (§3.2). */
export function tomorrowAtNine(now = new Date()): string {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return localMoment(d);
}

/**
 * How urgent a next step is, for its colour: red when overdue, amber when due
 * today, nothing otherwise (§3.2).
 */
export function dueTone(dueAt: string | null | undefined, now = new Date()): "bad" | "warn" | null {
  if (!dueAt) return null;
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return null;
  if (due.getTime() < now.getTime()) return "bad";
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  return due.getTime() <= end.getTime() ? "warn" : null;
}

/** A phone number as a `tel:` / WhatsApp target: digits and a leading plus. */
export const dialable = (phone: string) => phone.replace(/[^\d+]/g, "");
export const whatsappHref = (phone: string) => `https://wa.me/${phone.replace(/\D/g, "")}`;
