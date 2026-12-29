/**
 * The purge console's calls and shapes (PRG-01 to PRG-04). The server decides
 * everything; these types only say what it answers.
 */
import { ApiError, api, apiUpload, session } from "@/lib/api";

/** Every kind of record a purge can remove (types.js on the server). Several of any kind go in one request. */
export type RecordType =
  | "quote_request" | "costing" | "quotation" | "deposit_invoice" | "invoice" | "contact_enquiry"
  | "dossier" | "transit_order" | "delivery_note"
  | "purchase_request" | "purchase_order" | "goods_received_note" | "supplier_invoice"
  | "cash_request" | "regie_advance" | "treasury_transfer" | "debt_engagement" | "reconciliation" | "cash_count" | "company_letter"
  | "hr_contract" | "salary_advance_request"
  | "client" | "supplier" | "lead" | "client_application" | "client_document" | "supplier_document" | "entity_document"
  // Records without a number.
  | "extra_charge_simulation"
  | "vacancy" | "job_applicant" | "talent_pool"
  | "leave_request" | "attendance_day" | "appraisal_cycle" | "training" | "onboarding_checklist"
  | "meeting" | "task" | "calendar_event"
  | "vehicle" | "driver_license" | "fleet_dispatch" | "work_order" | "asset" | "office_expense"
  | "library_document" | "comms_group";
/** A person is removed alone, with a handover. */
export type PurgeType = RecordType | "person";

/** How New Purge lists them (a server test compares it with GROUPS in types.js). */
export const TYPE_GROUPS: { key: string; label: string; types: PurgeType[] }[] = [
  { key: "sales", label: "Sales", types: ["quote_request", "costing", "quotation", "deposit_invoice", "invoice", "contact_enquiry"] },
  { key: "operations", label: "Operations", types: ["dossier", "transit_order", "delivery_note", "extra_charge_simulation"] },
  { key: "buying", label: "Buying", types: ["purchase_request", "purchase_order", "goods_received_note", "supplier_invoice"] },
  { key: "money", label: "Money", types: ["cash_request", "regie_advance", "treasury_transfer", "debt_engagement", "reconciliation", "cash_count", "company_letter"] },
  { key: "people", label: "People", types: ["person", "hr_contract", "salary_advance_request"] },
  { key: "recruitment", label: "Recruitment", types: ["vacancy", "job_applicant", "talent_pool"] },
  { key: "time", label: "Time and Training", types: ["leave_request", "attendance_day", "appraisal_cycle", "training", "onboarding_checklist"] },
  { key: "planner", label: "Meetings and Tasks", types: ["meeting", "task", "calendar_event"] },
  { key: "fleet", label: "Fleet, Assets and Office", types: ["vehicle", "driver_license", "fleet_dispatch", "work_order", "asset", "office_expense"] },
  { key: "library", label: "Library and Chat", types: ["library_document", "comms_group"] },
  { key: "parties", label: "Clients and Suppliers", types: ["client", "supplier", "lead", "client_application", "client_document", "supplier_document", "entity_document"] },
];

/** Test parties (PRG-07). Their emails are deleted with them unless the admin says otherwise. */
export type PartyType = "client" | "supplier" | "lead";
export const PARTY_TYPES: PartyType[] = ["client", "supplier", "lead"];
export const isParty = (t: PurgeType): t is PartyType => (PARTY_TYPES as PurgeType[]).includes(t);

/**
 * The emails about what goes: deleted with it, or kept in the mailbox and
 * unlinked. Clients, suppliers and leads start on delete; with any other record
 * among them, on keep.
 */
export type MailChoice = "delete" | "unlink";
export const defaultMail = (types: PurgeType[]): MailChoice => (types.length > 0 && types.every(isParty) ? "delete" : "unlink");
export const MAIL_LABEL: Record<MailChoice, string> = {
  delete: "Delete Their Emails Too",
  unlink: "Keep the Emails, Unlink Them",
};

export type PurgeStatus = "awaiting_ceo" | "approved" | "declined" | "executed" | "cancelled" | "expired" | "failed";

export type SearchHit = { id: string; what: string; label?: string | null; number?: string | null; status?: string | null; date?: string | null; amount?: string | number | null; currency?: string | null; client?: string | null; has_login?: boolean; staff_no?: string | null; also_supplier?: boolean; also_client?: boolean };

export type PlanNode = { key: string; table: string; id: string; via: string; phase: string; parent: string | null; what: string; number: string | null; status: string | null; date?: string | null; amount?: string | number | null; currency?: string | null };
export type Candidate = { key: string; type: string; role: "child" | "related"; ticked: boolean; why: string; parent: string | null; what: string; number: string | null; status: string | null };
export type NumberOutcome = { key: string; what: string; number: string; outcome: "freed" | "gap"; reason: string };
export type Issue = { code: string; message: string; item?: string; item_label?: string };
export type Category = { key: string; label: string; count: number; items: { what: string; label: string | null }[]; handover_to: string | null; handover_name: string | null; outcome: string };
export type AttachedRow = { table: string; what: string; outcome: "goes" | "link cleared" | "kept"; count: number };
export type Colleague = { user_id: string; full_name: string; email: string };

/** One record of a request of several (PRG-07), with its own plan. */
export type BatchItem = { key: string; type: PurgeType; id: string; label: string; covered_by: string | null; plan: Plan };
export type MailCounts = { choice: MailChoice; threads: number; messages: number; attachments: number };

export type Plan = {
  kind?: "person" | "batch";
  // Several records (PRG-07)
  items?: BatchItem[];
  // The emails about what goes, for every kind but a person.
  mail?: MailCounts;
  party?: boolean;
  covered?: boolean;
  /** What each table is called where a person reads it, [one, many] (labels.js on the server). */
  labels?: Record<string, [string, string]>;
  root: { type: string; id: string; what: string; number: string | null; status?: string | null; email?: string };
  candidates?: Candidate[];
  nodes: PlanNode[];
  unlink: { key: string; table: string; column: string; what?: string }[];
  journal: { entry_id: string; entry_no?: number | null; date?: string | null }[];
  files?: { key: string; doc_id: string; name: string; pending: boolean; version_of?: string }[];
  numbers: NumberOutcome[];
  counts: Record<string, number>;
  total: number;
  warnings: Issue[];
  /** Said, and asked about by nobody: what stays of a chat, who was hired. */
  notes?: Issue[];
  blockers: Issue[];
  hash: string;
  dry_run?: { ok: boolean; skipped?: boolean; message?: string; total?: number; items?: { key: string; ok: boolean; covered?: boolean; label?: string; message?: string }[] };
  // A person (PRG-03)
  person?: { full_name: string; email: string | null; status: string | null; roles: string[]; employee_status: string | null; has_login?: boolean; staff_no?: string | null };
  // A person who never signed in (PRG-06): deleted whole, or set Terminated when history hangs on them.
  employee?: { mode: "delete" | "terminate"; history: { key: string; label: string; count: number }[]; attached: AttachedRow[]; sentences: string[] };
  categories?: Category[];
  handover?: Record<string, string | null>;
  mailbox_access?: string[];
  colleagues?: Colleague[];
};

export type Handover = Partial<Record<"files" | "tasks" | "clients" | "approvals" | "mailbox" | "documents", string | null>>;
export type RecordItem = { type: RecordType; id: string; exclude?: string[]; include?: string[] };
/** One record (type and id), or several at once (items and one choice for their emails). */
export type Selection =
  | { type: PurgeType; id: string; exclude?: string[]; include?: string[]; handover?: Handover; mail?: MailChoice }
  | { items: RecordItem[]; mail: MailChoice };

export type QuarantinedFile = { doc_id: string; name: string | null; quarantine_key: string | null; outcome: string };

export type PurgeRequest = {
  purge_id: string;
  ref: string;
  status: PurgeStatus;
  kind: "record" | "person";
  root_type: string;
  root_label: string;
  reason: string;
  plan: Plan;
  requested_by_name: string;
  ceo_name: string | null;
  ceo_email: string | null;
  approval_expires_at: string | null;
  approval_sent_at: string | null;
  approved_via: "link" | "document" | null;
  approved_at: string | null;
  approved_by_name: string | null;
  approval_doc_name: string | null;
  declined_at: string | null;
  decline_note: string | null;
  executed_at: string | null;
  result: {
    counts: Record<string, number>;
    total: number;
    numbers: NumberOutcome[];
    journal: unknown[];
    files: QuarantinedFile[];
    snapshot_sha256: string;
    actor_name: string;
    mirrored: boolean;
    outcome?: Record<string, Record<string, number>>;
    account?: { login: string; sessions_killed: number; employee: string };
  } | null;
  failure: string | null;
  quarantine_until: string | null;
  quarantine_cleared_at: string | null;
  created_at: string;
  tenant_slug?: string;
  tenant_name?: string;
  approval_email_sent?: boolean;
  ceo_on_file?: boolean;
};

export type RequestRow = Pick<PurgeRequest, "purge_id" | "ref" | "status" | "kind" | "root_type" | "root_label" | "reason" | "requested_by_name" | "ceo_name" | "approved_via" | "approved_by_name" | "approved_at" | "approval_expires_at" | "executed_at" | "created_at" | "quarantine_until"> & {
  tenant_slug: string;
  tenant_name: string;
  total: number | null;
};

export type LogRow = { log_id: string; purge_id: string; ref: string; tenant_slug: string; kind: string; root_type: string; root_label: string; reason: string; actor_name: string; approval: { via?: string; by?: string }; counts: Record<string, number>; snapshot_sha256: string; created_at: string };

const q = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
const enc = encodeURIComponent;

export const purge = {
  search: (slug: string, type: PurgeType, text: string, from?: string, to?: string) =>
    api<SearchHit[]>(`/purge/tenants/${enc(slug)}/search${q({ type, q: text, from, to })}`),
  preview: (slug: string, sel: Selection) => api<Plan>(`/purge/tenants/${enc(slug)}/preview`, { method: "POST", body: sel }),
  request: (slug: string, sel: Selection, reason: string) =>
    api<PurgeRequest>("/purge/requests", { method: "POST", body: { slug, ...sel, reason } }),
  list: (o: { slug?: string; status?: PurgeStatus } = {}) => api<RequestRow[]>(`/purge/requests${q(o)}`),
  get: (id: string) => api<PurgeRequest>(`/purge/requests/${enc(id)}`),
  resend: (id: string) => api<PurgeRequest>(`/purge/requests/${enc(id)}/resend`, { method: "POST", body: {} }),
  cancel: (id: string) => api<PurgeRequest>(`/purge/requests/${enc(id)}/cancel`, { method: "POST", body: {} }),
  attach: (id: string, file: File, signedBy: string, ctx?: { onProgress: (p: number) => void; signal: AbortSignal }) =>
    ctx ? uploadWithProgress<PurgeRequest>(`/purge/requests/${enc(id)}/approval-document`, file, { signed_by: signedBy }, ctx)
      : apiUpload<PurgeRequest>(`/purge/requests/${enc(id)}/approval-document`, file, "file", { signed_by: signedBy }),
  sendCode: (id: string) => api<{ sent_to: string; expires_in_minutes: number }>(`/purge/requests/${enc(id)}/code`, { method: "POST", body: {} }),
  run: (id: string, body: { password: string; code: string; acknowledge_sent?: boolean }) =>
    api<PurgeRequest>(`/purge/requests/${enc(id)}/run`, { method: "POST", body }),
  log: (o: { slug?: string } = {}) => api<LogRow[]>(`/purge/log${q(o)}`),
};

/** A multipart upload that reports its percentage (useUpload's contract). */
function uploadWithProgress<T>(path: string, file: File, fields: Record<string, string>, ctx: { onProgress: (p: number) => void; signal: AbortSignal }): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append("file", file, file.name);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", session.base + path);
    xhr.setRequestHeader("Accept", "application/json");
    if (session.token) xhr.setRequestHeader("Authorization", "Bearer " + session.token);
    xhr.upload.onprogress = (e) => e.lengthComputable && ctx.onProgress((e.loaded / e.total) * 100);
    xhr.onerror = () => reject(new ApiError("The upload did not reach the server."));
    xhr.onabort = () => reject(new ApiError("The upload was stopped."));
    xhr.onload = () => {
      let json: { data?: T; error?: { code?: string; message?: string } } | null = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        json = null; // @silent:parse: a non-JSON answer is reported by its status below
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(json?.data as T);
      const e = new ApiError(json?.error?.message || (xhr.status === 401 ? "Your sign-in expired, please sign in again." : `Upload failed (${xhr.status})`));
      e.code = json?.error?.code;
      e.status = xhr.status;
      reject(e);
    };
    ctx.signal.addEventListener("abort", () => xhr.abort());
    xhr.send(form);
  });
}

/** A download behind the Bearer token: fetched to a blob, then saved. */
export async function download(path: string, name: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (session.token) headers["Authorization"] = "Bearer " + session.token;
  const res = await fetch(session.base + path, { headers });
  if (!res.ok) throw new ApiError(`Could not download it (${res.status})`);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/* The CEO's page has no console session: plain calls, no token. */

export type ApprovalView = {
  ref: string;
  status: PurgeStatus;
  kind: "record" | "person";
  organisation: string | null;
  record: string;
  reason: string;
  asked_by: string;
  asked_at: string;
  ceo_name: string | null;
  expires_at: string | null;
  counts: Record<string, number>;
  summary: string;
  documents: { what: string; number: string | null; status: string | null }[];
  categories: { label: string; count: number; outcome: string }[];
  journal_entries: number;
  numbers: { number: string; outcome: "freed" | "gap" }[];
  warnings: string[];
  // Money an approved bank reconciliation or cash count had counted.
  counted?: string[];
  // What the preview adds without asking anything.
  notes?: string[];
  // Several records (PRG-07): one line each.
  items?: string[];
  // What happens to the emails.
  mail?: MailCounts & { sentence: string };
};

async function publicCall<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(session.base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { code?: string; message?: string } } | null;
  if (!res.ok) {
    const e = new ApiError((json && json.error && json.error.message) || `Request failed (${res.status})`);
    e.code = json?.error?.code;
    e.status = res.status;
    throw e;
  }
  return json?.data as T;
}

export const approval = {
  view: (token: string) => publicCall<ApprovalView>(`/purge-approval/${enc(token)}`),
  decide: (token: string, body: { decision: "approve" | "decline"; name: string; note?: string }) =>
    publicCall<{ status: string; ref: string }>(`/purge-approval/${enc(token)}`, body),
};

/** "ACTIVE" is read "Active", "IN_PROGRESS" "In Progress": a status is chrome, not a shout. */
export function statusLabel(s?: string | null): string {
  return String(s ?? "").toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

export const STATUS_LABEL: Record<PurgeStatus, string> = {
  awaiting_ceo: "Awaiting CEO",
  approved: "Approved",
  declined: "Declined",
  executed: "Done",
  cancelled: "Cancelled",
  expired: "Link Expired",
  failed: "Failed",
};
export const STATUS_TONE: Record<PurgeStatus, "ok" | "warn" | "bad" | "info" | "mute" | "accent"> = {
  awaiting_ceo: "warn",
  approved: "info",
  declined: "bad",
  executed: "ok",
  cancelled: "mute",
  expired: "mute",
  failed: "bad",
};
export const TYPE_LABEL: Record<PurgeType, string> = {
  quote_request: "Quote Request",
  costing: "Costing",
  quotation: "Quotation",
  deposit_invoice: "Deposit Invoice",
  invoice: "Invoice",
  contact_enquiry: "Website Enquiry",
  dossier: "Operation File",
  transit_order: "Transit Order",
  delivery_note: "Delivery Note",
  purchase_request: "Purchase Request",
  purchase_order: "Purchase Order",
  goods_received_note: "Goods Received Note",
  supplier_invoice: "Supplier Invoice",
  cash_request: "Payment Request",
  regie_advance: "Cash Advance",
  treasury_transfer: "Treasury Transfer",
  debt_engagement: "Loan or Bank Credit",
  reconciliation: "Bank Reconciliation",
  cash_count: "Cash Count",
  company_letter: "Bank Letter or Payment Reminder",
  person: "Person",
  hr_contract: "HR Contract",
  salary_advance_request: "Salary Advance Request",
  client: "Client",
  supplier: "Supplier",
  lead: "Lead",
  client_application: "Account Opening Application",
  client_document: "Client Document",
  supplier_document: "Supplier Document",
  entity_document: "Company Document",
  extra_charge_simulation: "Extra Charge Simulation",
  vacancy: "Vacancy",
  job_applicant: "Applicant",
  talent_pool: "Talent Pool Entry",
  leave_request: "Leave Request",
  attendance_day: "Attendance Day",
  appraisal_cycle: "Appraisal Cycle",
  training: "Training",
  onboarding_checklist: "Onboarding Checklist",
  meeting: "Meeting",
  task: "Task",
  calendar_event: "Calendar Event",
  vehicle: "Vehicle",
  driver_license: "Driving Licence",
  fleet_dispatch: "Dispatch",
  work_order: "Work Order",
  asset: "Asset",
  office_expense: "Office Expense",
  library_document: "Library Document",
  comms_group: "Chat Group",
};

/** What the preview warns about: what is already outside, and what an approved check already counted. */
export function warningsOf(plan: Pick<Plan, "warnings">): { outside: Issue[]; counted: Issue[] } {
  return { outside: plan.warnings.filter((w) => w.code !== "counted"), counted: plan.warnings.filter((w) => w.code === "counted") };
}

/** "3 email conversations (5 emails, 2 attachments)", or null when there are none. */
export function mailCountsText(m?: MailCounts | null): string | null {
  if (!m || !m.threads) return null;
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return `${n(m.threads, "email conversation", "email conversations")} (${n(m.messages, "email", "emails")}, ${n(m.attachments, "attachment", "attachments")})`;
}
