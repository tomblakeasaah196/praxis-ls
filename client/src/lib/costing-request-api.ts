/**
 * Costing requests (ENG-04): Sales asks Operations to price a request before
 * any operations file exists. Operations price it in the Costing editor (a
 * costing with no file, linked to the request) and send it back; Sales quotes
 * from it; a win moves it onto the file the win opens.
 *
 * Routes: src/modules/costing/costing_request. Sales asks and withdraws (MOD-20
 * edit); Operations work the queue (MOD-46). Payloads are parsed with the API's
 * own `@shared` costingRequest shapes first.
 */
import { costingRequest as shape } from "@shared";
import { tenant, tenantPaged } from "@/lib/api-client";
import { tr, tv } from "@/lib/i18n";
import { dateFmt } from "@/lib/format";
import type { DetailForm } from "@/lib/operations-api";
import type { Tone } from "@/components/ui/pill";

export type CostingRequestStatus = "OPEN" | "IN_PROGRESS" | "PRICED" | "CANCELLED";
export type CostingRequestView = (typeof shape.VIEWS)[number];

export type CostingRequest = {
  costing_request_id: string;
  quote_request_id: string;
  lead_id: string | null;
  status: CostingRequestStatus;
  note: string | null;
  due_at: string;
  requested_by: string | null;
  requested_by_name?: string | null;
  assigned_to: string | null;
  assigned_to_name?: string | null;
  watchers?: { user_id: string; name: string | null }[];
  task_id: string | null;
  costing_id: string | null;
  costing_doc_number?: string | null;
  costing_status?: string | null;
  /** When an approver sent its costing back, until it is submitted again. */
  costing_sent_back_at?: string | null;
  /** Who sent it back and why, in their words. Unknown for one refused before decisions were kept. */
  costing_sent_back_by_name?: string | null;
  costing_sent_back_reason?: string | null;
  cancelled_at?: string | null;
  priced_at: string | null;
  priced_by_name?: string | null;
  created_at: string;
  public_ref: string | null;
  request_title: string | null;
  request_stage: string | null;
  service_name_en: string | null;
  service_name_fr: string | null;
  origin_location?: string | null;
  destination_location?: string | null;
  collection_location?: string | null;
  delivery_location?: string | null;
  cargo_description?: string | null;
  incoterm?: string | null;
  /** The cargo in numbers and the containers (15610), so Operations price what was asked. */
  estimated_weight?: number | string | null;
  package_count?: number | null;
  package_sizes?: unknown;
  volume_cbm?: number | string | null;
  containers_en?: string | null;
  containers_fr?: string | null;
  company_name: string | null;
  client_id?: string | null;
};

/** A fact of the client's request that the form's value replaces on screen. */
export type CostingCovered = "origin" | "destination" | "collection" | "delivery" | "weight" | "volume" | "packages" | "cargo" | "incoterm";
/** What Sales chose in the Request Costing form, in the form's own words and order. */
export type CostingFileFact = { key: string; label: string; value: string; data_type: string; fact?: CostingCovered | null };
/** A paper filed on the client's request. */
export type CostingRequestDocument = { doc_id: string; name: string | null; kind: string | null; document_kind: string | null; created_at: string };

/** One ask in full: what the queue's row carries, the file details and the papers. */
export type CostingRequestDetail = CostingRequest & {
  file: { facts: CostingFileFact[]; covers: CostingCovered[] };
  documents: CostingRequestDocument[];
};

export type CostingRequestTiles = {
  new: number;
  due_today: number;
  overdue: number;
  priced_this_week: number;
  open: number;
};

export type Officer = { user_id: string; name: string };
/**
 * Who a request can be given to. `team_empty`: nobody on the Operations team
 * can price, so a request needs a named person, and `can_grant` names who can
 * give someone the right.
 */
export type WhoCanPrice = { officers: Officer[]; team_empty: boolean; can_grant: Officer[] };

export const VIEW_LABEL: Record<CostingRequestView, string> = {
  open: "To Price",
  mine: "Mine",
  priced: "Priced",
  all: "All",
};

export const STATUS_LABEL: Record<CostingRequestStatus, string> = {
  OPEN: "Requested",
  IN_PROGRESS: "Being Priced",
  PRICED: "Priced",
  CANCELLED: "Withdrawn",
};

export const statusLabel = (s: string | null | undefined) =>
  tr(STATUS_LABEL[s as CostingRequestStatus] || s || "");

export function statusTone(s: string | null | undefined): Tone {
  if (s === "PRICED") return "ok";
  if (s === "IN_PROGRESS") return "blue";
  if (s === "OPEN") return "warn";
  return "mute";
}

export const isLive = (r: Pick<CostingRequest, "status"> | null | undefined) =>
  Boolean(r) && (r!.status === "OPEN" || r!.status === "IN_PROGRESS");

type Ask = Pick<CostingRequest, "status" | "costing_sent_back_at">;

/** Being priced, and an approver sent the costing back: Operations are correcting it. */
export const isSentBack = (r: Ask | null | undefined) => Boolean(r && r.status === "IN_PROGRESS" && r.costing_sent_back_at);
/** Where an ask stands, in a word and its colour. */
export const askLabel = (r: Ask) => (isSentBack(r) ? tr("Sent Back") : statusLabel(r.status));
export const askTone = (r: Ask): Tone => (isSentBack(r) ? "bad" : statusTone(r.status));

/** Why nothing is left to price on an ask that stopped; null while it goes on. */
export function stoppedWords(r: { status: string; cancelled_at?: string | null; request_stage?: string | null } | null | undefined): string | null {
  if (!r || r.status !== "CANCELLED") return null;
  if (r.request_stage === "WON") return tr("This request is won. There is nothing left to price.");
  if (r.request_stage === "LOST") return tr("This request is lost. There is nothing left to price.");
  return tv("Sales withdrew this request on {{date}}. There is nothing left to price.", { date: dateFmt(r.cancelled_at) });
}

/* ── Operations' queue (MOD-46) ─────────────────────────────────────────────── */

export async function listCostingRequests(query: { view?: CostingRequestView; q?: string; sort?: string; limit?: number; offset?: number }) {
  const p = new URLSearchParams();
  if (query.view) p.set("view", query.view);
  if (query.q && query.q.trim()) p.set("q", query.q.trim());
  if (query.sort) p.set("sort", query.sort);
  p.set("limit", String(query.limit ?? 50));
  p.set("offset", String(query.offset ?? 0));
  const res = await tenantPaged<CostingRequest[]>(`/costing-requests?${p.toString()}`);
  const tiles = (res.meta?.tiles as CostingRequestTiles | undefined) ?? null;
  return { rows: res.data || [], total: res.total ?? (res.data || []).length, tiles };
}

export const costingRequestKpis = () => tenant<CostingRequestTiles>("/costing-requests/kpis");
export const getCostingRequest = (id: string, lang = "en") => tenant<CostingRequestDetail>(`/costing-requests/${id}?lang=${lang}`);

/**
 * Where the viewer reads a request's paper from (`base`, lib/vault-file.ts).
 * Operations have no Leads, and these papers are Sales' in the vault, so the
 * queue serves them on its own right to read the request.
 */
export const costingRequestDocumentBase = (id: string, docId: string) => `/api/tenant/costing-requests/${id}/documents/${docId}`;

export const assignCostingRequest = (id: string, assignedTo: string | null) =>
  tenant<CostingRequest>(`/costing-requests/${id}/assign`, {
    method: "POST",
    body: shape.assign.parse({ assigned_to: assignedTo }),
  });

/** Start pricing: makes (or finds) the request's costing and answers it. */
export const startCostingRequest = (id: string) =>
  tenant<CostingRequest & { costing_id: string }>(`/costing-requests/${id}/start`, { method: "POST", body: {} });

/* ── Sales' side (MOD-20) ───────────────────────────────────────────────────── */

export const leadCostingRequests = (leadId: string) =>
  tenant<CostingRequest[]>(`/costing-requests/for-lead/${leadId}`);

export const costingOfficers = () => tenant<Officer[]>("/costing-requests/officers");
export const whoCanPrice = () => tenant<WhoCanPrice>("/costing-requests/who-can-price");

export const costingFileForm = (quoteRequestId: string, lang: string) =>
  tenant<{ form: DetailForm | null; values: Record<string, unknown>; client_id?: string | null }>(
    `/costing-requests/file-form?quote_request_id=${encodeURIComponent(quoteRequestId)}&lang=${encodeURIComponent(lang)}`,
  );

export type CostingRequestInput = {
  quote_request_id: string;
  due_at: string;
  assigned_to?: string | null;
  watcher_ids?: string[];
  note?: string;
  file_details?: Record<string, unknown>;
};

export function requestCosting(input: CostingRequestInput) {
  return tenant<CostingRequest>("/costing-requests", { method: "POST", body: shape.create.parse(input) });
}

export const withdrawCostingRequest = (id: string) =>
  tenant<CostingRequest>(`/costing-requests/${id}/cancel`, { method: "POST", body: {} });

/** Remind whoever has it to price, by bell and by chat (LED-07). Once every few hours per request. */
export const remindCostingRequest = (id: string) =>
  tenant<{ costing_request_id: string; reminded: number; reminded_names: string[]; you: boolean; reminded_at: string | null; remind_from: string | null }>(
    `/costing-requests/${id}/remind`,
    { method: "POST", body: {} },
  );

/**
 * The default deadline: two working days from now at 17:00 local, skipping
 * Saturday and Sunday (shared DEFAULT_DAYS).
 */
export function defaultDeadline(now = new Date()): string {
  const d = new Date(now);
  let left = shape.DEFAULT_DAYS;
  while (left > 0) {
    d.setDate(d.getDate() + 1);
    const day = d.getDay();
    if (day !== 0 && day !== 6) left -= 1;
  }
  d.setHours(17, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
