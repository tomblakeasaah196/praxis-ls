/**
 * Compliance Flags (MOD-65): the board, waivers, and asking a client or
 * supplier for its missing documents by email. Server side:
 * src/modules/vault/compliance_flag/.
 */
import { tenant } from "@/lib/api-client";
import type { MailConversation } from "@/components/conversation-picker";

export type FlagAction = "document" | "record";
export type FlagArea = "documents" | "parties" | "staff" | "finance" | "signatures";

export type BoardFlag = {
  flag_id: string;
  rule_key: string;
  severity: string;
  created_at: string;
  /** The thing: the document's name, or the problem when the record is the thing. */
  title: string;
  /** What is wrong with it, short: "Missing", "Expires in 12 days". */
  problem: string | null;
  /** The engine's own sentence, when it adds an amount or a date. */
  detail: string | null;
  /** The charge that sentence is about, when it is about one. */
  charge?: { label_en: string | null; label_fr: string | null } | null;
  area: FlagArea;
  action: FlagAction;
  /** The 360 tab that fixes it, for a party flag. */
  tab: string | null;
  document_type_id: string | null;
  requested: boolean;
};

export type BoardRequest = {
  request_id: string;
  status: "OPEN" | "ANSWERED" | "CLOSED";
  from_address: string | null;
  to_addresses: string[];
  document_type_ids: string[];
  /** Papers asked for that have no type, described. */
  other_documents: string[];
  due_on: string | null;
  chase_count: number;
  last_sent_at: string;
  /** Once a day: the moment Chase Again can be used, null when it can be now. */
  chase_from?: string | null;
  last_reply_at: string | null;
  created_at: string;
};

export type BoardReceived = {
  received_id: string;
  request_id: string;
  filename: string | null;
  vault_id: string;
  from_address: string | null;
  suggested_document_type_id: string | null;
  created_at: string;
};

export type BoardCard = {
  entity_ref: string;
  kind: string;
  name: string;
  sub: string | null;
  url: string | null;
  party_kind: "client" | "supplier" | null;
  party_id: string | null;
  worst_severity: string;
  flag_count: number;
  flags: BoardFlag[];
  requests: BoardRequest[];
  received: BoardReceived[];
  portal_submitted: number;
};

export type BoardDocumentType = {
  document_type_id: string;
  name: string;
  applies_to: "CLIENT" | "SUPPLIER" | "BOTH" | "ALL";
  requires_expiry: boolean;
  requires_issuing_authority: boolean;
};

export type Board = {
  cards: BoardCard[];
  total: number;
  /** No `staff` count for a reader who cannot open Employees: their flags are hidden. */
  counts: Partial<Record<"all" | FlagArea, number>>;
  /** False when the reader cannot open Employees, so the Staff tab is not drawn. */
  can_see_staff?: boolean;
  /** The party document types, for re-typing a received file and for what Approve must ask. */
  document_types: BoardDocumentType[];
};

export type Waiver = {
  waiver_id: string;
  entity_ref: string;
  rule_key: string;
  title: string;
  problem: string | null;
  name: string;
  url: string | null;
  reason: string;
  waived_at: string;
  waived_by_name: string | null;
};

/** A document type this party can be asked for, and where it stands. */
export type RequestableDocument = {
  document_type_id: string;
  name: string;
  /** What is wrong with it: "Missing", "Expires in 12 days". */
  problem: string | null;
  requested: boolean;
  /** A flag is open about it: ticked when the window opens. */
  in_question: boolean;
  on_file: { until: string | null; verified: boolean } | null;
};

export type RequestOptions = {
  party: { kind: "client" | "supplier"; party_id: string; name: string };
  language: "en" | "fr";
  documents: RequestableDocument[];
  /** Who at this client is told by the portal. Empty: nobody. */
  portal_people: { name: string | null; email: string }[];
  contacts: { contact_id: string | null; name: string; title: string | null; email: string; is_primary: boolean }[];
  mailboxes: { email_connection_id: string; email_address: string; display_name: string | null; kind: string; is_default: boolean }[];
  defaults: Record<"en" | "fr", { subject: string; intro: string }>;
};

/** A file a client sent by email, waiting to become one of its documents. */
export type EmailPaper = {
  email_attachment_id: string;
  filename: string;
  content_type: string | null;
  size_bytes: number | null;
  received_at: string;
  answers_request: boolean;
  suggested_document_type_id: string | null;
  /** Null for a reader who may not open that email. */
  email: { thread_id: string; from: string; from_address: string; subject: string | null } | null;
};

/** What a queued email answers: when it leaves, and whether TEST held it. */
export type Queued = { release_at: string; undo_seconds: number; test_mode: boolean };

const post = <T>(path: string, body: unknown = {}) => tenant<T>(path, { method: "POST", body });

export const boardPath = (q: { area?: string; severity?: string; q?: string; offset?: number; limit?: number }) => {
  const p = new URLSearchParams();
  if (q.area) p.set("area", q.area);
  if (q.severity) p.set("severity", q.severity);
  if (q.q) p.set("q", q.q);
  p.set("limit", String(q.limit ?? 20));
  p.set("offset", String(q.offset ?? 0));
  return `/compliance/board?${p.toString()}`;
};

/** What Run Checks went through: the batch rules, then everyone. */
export type RunResult = {
  flags: unknown[];
  rechecked: { parties: number; party_failures: number; employees: number } | null;
};

export const getBoard = (q: Parameters<typeof boardPath>[0]) => tenant<Board>(boardPath(q));
export const waive = (flagId: string, reason: string) => post<{ closed: number }>(`/compliance/${flagId}/waive`, { reason });
export const revokeWaiver = (waiverId: string) => post(`/compliance/waivers/${waiverId}/revoke`);
export const syncParty = (kind: string, partyId: string) => post(`/compliance/parties/${kind}/${partyId}/sync`);
export const requestOptions = (kind: string, partyId: string) =>
  tenant<RequestOptions>(`/compliance/parties/${kind}/${partyId}/request-options`);
export const sendRequest = (
  kind: string,
  partyId: string,
  body: { document_type_ids: string[]; others?: string[]; due_on?: string; connection_id: string; to: string[]; cc: string[]; bcc?: string[]; conversation_id?: string | null; language: "en" | "fr"; subject?: string; intro?: string },
) => post<Queued & { request_id: string; portal_requests: number }>(`/compliance/parties/${kind}/${partyId}/requests`, body);
/** Asked in the client portal alone, by somebody with no mailbox: refused when nobody there would be told. */
export const requestOnPortal = (clientId: string, body: { items: ({ document_type_id: string } | { other: string })[]; note?: string; due_on?: string }) =>
  post<unknown[]>(`/portal/clients/${encodeURIComponent(clientId)}/document-requests`, body);
/** What the Chase Again window opens with: the request's own people, mailbox and conversation, and the words. */
export type ChaseOptions = {
  request_id: string;
  party: { kind: "client" | "supplier"; party_id: string };
  to: string[];
  cc: string[];
  contacts: RequestOptions["contacts"];
  mailboxes: RequestOptions["mailboxes"];
  mailbox: string | null;
  /** The request's own, null when this person cannot answer in it. */
  conversation: MailConversation | null;
  subject: string;
  /** The whole email: what is still outstanding, in its place. */
  message: string;
};
export type ChaseInput = { connection_id: string; to: string[]; cc: string[]; bcc?: string[]; conversation_id?: string; subject?: string; message?: string };
export const chaseOptions = (requestId: string) => tenant<ChaseOptions>(`/compliance/requests/${requestId}/chase`);
export const chase = (requestId: string, body: ChaseInput) => post<Queued>(`/compliance/requests/${requestId}/chase`, body);
export const approveReceived = (
  receivedId: string,
  body: { document_type_id: string; document?: { issued_on?: string; expires_on?: string; issuing_authority?: string } | null },
) => post<{ document_name: string }>(`/compliance/received/${receivedId}/approve`, body);
export const sendBack = (receivedId: string, reason: string) => post<Queued>(`/compliance/received/${receivedId}/send-back`, { reason });

/* "Received by Email" on a client's Documents tab. */
export const emailPapersPath = (clientId: string) => `/compliance/parties/client/${encodeURIComponent(clientId)}/email-papers`;
const emailPaperPath = (clientId: string, attachmentId: string) => `${emailPapersPath(clientId)}/${encodeURIComponent(attachmentId)}`;
/** The file for the preview window, read on the client's own grant instead of the vault's. */
export const emailPaperPreview = (clientId: string, p: EmailPaper) => ({
  doc_id: p.email_attachment_id, title: p.filename, filename: p.filename, base: emailPaperPath(clientId, p.email_attachment_id),
});
export const matchEmailPaper = (
  clientId: string,
  attachmentId: string,
  body: { document_type_id?: string; issued_on?: string; expires_on?: string; physical_ref?: string },
) => post<{ document_id: string; document_name: string; completed: boolean }>(`${emailPaperPath(clientId, attachmentId)}/match`, body);
export const dismissEmailPaper = (clientId: string, attachmentId: string) => post(`${emailPaperPath(clientId, attachmentId)}/dismiss`);
