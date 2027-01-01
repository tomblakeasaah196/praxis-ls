/**
 * Quotations (MOD-27) — the calls the costing sheet and the quotation screens
 * share. Routes mirror src/modules/commercial/quotation.
 *
 * Meeting 6, PR 4 (owner decision G1): "Create quotation" on a costing prices
 * it on the server (quotation.pricing.js) — the client sends no
 * lines and no prices, only which request it answers and when it lapses
 * (`@praxis/shared` quotation.fromCosting).
 */
import type { ClientSignature, PaperSignature } from "@/lib/operations-api";
import { download, tenant, tenantBlobPost, tenantPaged, uploadFile } from "./api-client";
import type { MailConversation } from "@/components/conversation-picker";
import type { FromChoices } from "@/components/mail/use-email-sender";
import type { WhoMaySign } from "./signatory-api";
import type { PendingApproval } from "./approval-state";
import type { CompanyVat } from "./vat";
import type {
  DepositAsked,
  DepositBasis,
  QuotationAcceptanceInput,
  QuotationAcceptanceWay,
  QuotationFromCosting,
  QuotationApprovalState,
  QuotationFamilyMode,
  QuotationFamilyUnits,
  QuotationLanguage,
  QuotationOutput,
  QuotationSectionInput,
  QuotationSectionKey,
  QuotationSendInput,
  QuotationTemplateInput,
  QuotationMargin,
} from "@shared";

/** A charge the costing counts and no client is billed (E2E-75): our cost, by name. */
export type OwnCost = {
  label: string;
  item_label_en?: string | null;
  item_label_fr?: string | null;
  qty: number;
  unit_cost: number;
  amount: number;
};

export type FromCostingLine = {
  dictionary_item_id: string | null;
  label: string;
  /** The catalogue's names for it, when it came from the catalogue. */
  item_label_en?: string | null;
  item_label_fr?: string | null;
  qty: number;
  unit_cost: number;
  unit_price: number;
  /** The supplier's VAT on a charge paid for the client, for the whole line. */
  supplier_vat_amount: number | null;
  is_disbursement: boolean;
  tax_code_id: string | null;
  container_type_ref_id: string | null;
  container_type_code?: string | null;
  container_type_en?: string | null;
  container_type_fr?: string | null;
  client_heading: string | null;
  /** The catalogue's direction: REVENUE | DISBURSEMENT | … — null when unclassified. */
  cost_nature: string | null;
};

export type QuoteRequestOption = {
  quote_request_id: string;
  public_ref: string | null;
  /** The request's stage (NEW … LOST); the retired intake status is not sent. */
  stage: string;
  created_at: string;
  service_name_en: string | null;
  service_name_fr: string | null;
  /** A quotation already answers it. */
  answered: boolean;
};

export type FromCostingPreview = {
  costing: {
    costing_id: string;
    doc_number: string | null;
    dossier_id: string | null;
    dossier_ref: string | null;
    client_id: string | null;
    entity_id: string | null;
    currency: string;
    status: string;
  };
  /** Always 0: a quotation starts with no margin (owner, 17/12/2026). */
  target_margin_percent: number;
  lines: FromCostingLine[];
  own_costs: OwnCost[];
  /** The services billed against what we pay out of pocket (G1). */
  floor: { own_cost_total: number; service_total: number; covered: boolean; shortfall: number };
  totals: { total_ht: number; vat_total: number; total_ttc: number };
  /** Lines with no catalogue entry: priced as services, nature unknown. */
  unclassified: string[];
  quote_requests: QuoteRequestOption[];
  suggested_quote_request_id: string | null;
};

export type QuotationRow = {
  quotation_id: string;
  doc_number: string | null;
  status: string;
  client_id: string | null;
  client_name?: string | null;
  costing_id: string | null;
  quote_request_id: string | null;
  quote_request_ref?: string | null;
  currency: string;
  total_ht: number;
  total_ttc: number;
  margin_percent: number | null;
  created_from: string | null;
  own_cost_total: number | null;
  family_order: string[] | null;
  created_at: string;
};

/**
 * Quotation Settings (owner, 17/12/2026): the standard terms a new quotation
 * starts with, in English and French. Read with MOD-27 `view`, saved with
 * `approve`; the body is `@praxis/shared` quotation.termsSettings.
 */
export type QuotationSettings = { terms_en: string | null; terms_fr: string | null };
export const getQuotationSettings = () => tenant<QuotationSettings>("/quotations/settings");
export const saveQuotationSettings = (body: QuotationSettings) =>
  tenant<QuotationSettings>("/quotations/settings", { method: "PUT", body });

export const quotationFromCostingPreview = (costingId: string) =>
  tenant<FromCostingPreview>(`/quotations/from-costing/${encodeURIComponent(costingId)}`);

export const createQuotationFromCosting = (costingId: string, body: QuotationFromCosting) =>
  tenant<QuotationRow & { floor: FromCostingPreview["floor"]; unclassified: string[] }>(
    `/quotations/from-costing/${encodeURIComponent(costingId)}`,
    { method: "POST", body },
  );

export const listQuotations = (q: { costing_id?: string; client_id?: string; quote_request_id?: string; status?: string; source_proposal_id?: string } = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
  const qs = p.toString();
  return tenant<QuotationRow[]>(`/quotations${qs ? `?${qs}` : ""}`);
};

/* ── the Quotations list (lean revamp §3.4) ───────────────────────────────── */

export type QuotationListRow = QuotationRow & {
  title: string | null;
  lead_id: string | null;
  lead_name: string | null;
  quote_request_title: string | null;
  valid_until: string | null;
  viewed_at: string | null;
  sent_at: string | null;
  version: number;
  /** Null when the reader may not see money (§3.4: the total is money-gated). */
  total_ttc: number;
  /** What it earns, before VAT. Null when the reader may not see margins, and
   *  when the quotation has no charge yet. */
  figures: QuotationFigures | null;
  /** When the client answered. */
  answered_at?: string | null;
  /** Why it was declined, in both languages, and what the client wrote beside it. */
  decline?: { label_en: string; label_fr: string; note: string | null } | null;
};

/** `uncosted` counts what has no cost: charges on one quotation, quotations in a total. */
export type QuotationFigures = QuotationMargin & { uncosted: number };

export type QuotationPage = {
  rows: QuotationListRow[];
  total: number;
  moneyVisible: boolean;
  marginVisible: boolean;
  /** Under the list's own filters, one per currency, the most used first. */
  totals: (QuotationFigures & { currency: string; quotations: number })[];
};

export async function listQuotationPage(q: { status?: string; reason?: string; months?: string; q?: string; sort?: string; offset?: number; limit?: number }): Promise<QuotationPage> {
  const p = new URLSearchParams();
  if (q.status) p.set("status", q.status);
  // One reason of the refusals, over the months they are counted in.
  if (q.reason) {
    p.set("reason", q.reason);
    if (q.months) p.set("months", q.months);
  }
  if (q.q && q.q.trim()) p.set("q", q.q.trim());
  if (q.sort) p.set("sort", q.sort);
  p.set("figures", "1");
  p.set("limit", String(q.limit ?? 50));
  p.set("offset", String(q.offset ?? 0));
  const res = await tenantPaged<QuotationListRow[]>(`/quotations?${p.toString()}`);
  const rows = res.data || [];
  return {
    rows,
    total: res.total ?? rows.length,
    moneyVisible: res.meta?.money_visible !== false,
    marginVisible: res.meta?.margin_visible === true,
    totals: (res.meta?.totals as QuotationPage["totals"] | null | undefined) ?? [],
  };
}

/* ── Sales & CRM, Margins ─────────────────────────────────────────────────── */

type MarginSums = QuotationFigures & { quotations: number };
export type QuotationMarginGroup = MarginSums & { key: string | null; name_en: string | null; name_fr: string | null };
export type QuotationMarginReport = {
  currency: string;
  /** Every currency quoted in over the period, the most used first. */
  currencies: { currency: string; quotations: number }[];
  months: number;
  status: string | null;
  totals: MarginSums;
  by_status: (MarginSums & { status: string })[];
  by_month: (MarginSums & { month: string })[];
  by_service: QuotationMarginGroup[];
  by_client: QuotationMarginGroup[];
};

export function getQuotationMargins(q: { months: number; status?: string; currency?: string | null }) {
  const p = new URLSearchParams({ months: String(q.months) });
  if (q.status) p.set("status", q.status);
  if (q.currency) p.set("currency", q.currency);
  return tenant<QuotationMarginReport>(`/quotations/margins?${p.toString()}`);
}

/* ── why clients decline (QUO-12) ─────────────────────────────────────────── */

/** `reason_code` null: no reason was recorded. `amounts` null: the reader may not see money. */
export type QuotationRefusal = { reason_code: string | null; label_en: string | null; label_fr: string | null; quotations: number; amounts: { currency: string; total: number }[] | null };
export type QuotationRefusalReport = { months: number; since: string; refused: number; money_visible: boolean; reasons: QuotationRefusal[] };

export const getQuotationRefusals = (months: string) => tenant<QuotationRefusalReport>(`/quotations/refusals?months=${encodeURIComponent(months)}`);

/* ── one quotation: the editor (§3.4) ─────────────────────────────────────── */

export type QuotationLine = {
  quotation_line_id?: string;
  dictionary_item_id: string | null;
  label: string;
  /** The catalogue's names for it, when it came from the catalogue. */
  item_label_en?: string | null;
  item_label_fr?: string | null;
  qty: number | string;
  unit_price: number | string;
  /** What the line costs us (from the costing, or typed); never printed. */
  unit_cost?: number | string | null;
  /** The supplier's VAT on a charge paid for the client, for the whole line. */
  supplier_vat_amount?: number | string | null;
  /** What the line comes to, before our VAT: in a family sold at one price, its share of it. */
  line_ht?: number | string | null;
  /** Its cost is the one the costing says, not one somebody typed. */
  cost_from_costing?: boolean;
  is_disbursement: boolean;
  tax_code_id: string | null;
  /** Why this service has no VAT; never printed. */
  vat_reason?: string | null;
  /** The VAT its charge is sold at: at 0 % there, no VAT needs no reason. */
  sale_tax_rate_percent?: number | string | null;
  container_type_ref_id?: string | null;
  container_type_code?: string | null;
  container_type_en?: string | null;
  container_type_fr?: string | null;
  client_heading?: string | null;
  client_heading_code?: string | null;
  client_heading_fr?: string | null;
  client_heading_en?: string | null;
};

export type QuotationSection = {
  section_key: QuotationSectionKey;
  enabled: boolean;
  body_en: string | null;
  body_fr: string | null;
  story_ids: string[];
};

export type QuotationView = {
  kind: "VIEW" | "DOWNLOAD" | string;
  via: string | null;
  opened_at: string;
  agent_label: string | null;
};

export type Quotation = QuotationListRow & {
  entity_id: string | null;
  quote_model: "HT_ON_TOP" | "TTC";
  language: QuotationLanguage | null;
  default_output: QuotationOutput;
  template_id: string | null;
  supersedes_id: string | null;
  decline?: QuotationListRow["decline"];
  /** The one this version replaces, by its number. */
  replaces?: { quotation_id: string; doc_number: string | null; version: number } | null;
  superseded_at: string | null;
  share_active: boolean;
  share_expires_at: string | null;
  share_revoked_at: string | null;
  sent_to: string | null;
  sent_cc: string[] | null;
  sent_subject: string | null;
  answered_via: string | null;
  answered_by_name: string | null;
  answered_by_email: string | null;
  /** How the client accepted and what proves it (QUO-8). Null online, and before it was asked. */
  acceptance_how?: QuotationAcceptanceWay | null;
  acceptance_document_id?: string | null;
  acceptance_order_number?: string | null;
  acceptance_email?: { email_message_id: string; subject: string | null; from: string; received_at: string } | null;
  decline_reason: string | null;
  /** The worksheet (owner, 17/12/2026). */
  notes: string | null;
  terms: string | null;
  payment_terms_days: number | null;
  family_billing: Record<string, QuotationFamilyMode> | null;
  /** The price typed for each family that prints as One Price, before VAT. */
  family_prices?: Record<string, number> | null;
  /** How many of each family, and the price for one typed with it. */
  family_units?: QuotationFamilyUnits | null;
  /** Where the draft stands with the Quotation approval chain. */
  approval_state: QuotationApprovalState | null;
  /** Whose answer it waits for, on its own page alone; null when nothing waits. */
  approval?: PendingApproval | null;
  /** What its costing counted and nobody is billed, by name. Null when there is
   *  none, or nobody recorded which (`own_cost_total` still says how much). */
  own_costs: OwnCost[] | null;
  approval_note: string | null;
  /** Why it was sent for approval at or below its cost. Null when it earns something. */
  loss_reason: string | null;
  approval_requested_at: string | null;
  approval_decided_at: string | null;
  /** Who signed it for us, given when it was approved (QUO-7), and for the client when they did it online. */
  our_signature?: PaperSignature | null;
  client_signature?: ClientSignature | null;
  /** Approved, and it cannot leave before somebody signs it for us. */
  awaits_our_signature?: boolean;
  lines: QuotationLine[];
  sections: QuotationSection[];
  quote_request: { quote_request_id: string; public_ref: string | null; stage: string; title: string | null; lead_id: string | null } | null;
  /** `notes` is what our own people wrote on it: for the team, never printed. */
  costing: { costing_id: string; doc_number: string | null; status: string; notes?: string | null } | null;
  lead: { lead_id: string; company_name: string | null; client_id: string | null } | null;
  views: QuotationView[];
  open_revision_id: string | null;
  languages: ("EN" | "FR")[];
  /** The language the client writes in, on a draft; null when nobody knows. */
  client_language?: string | null;
  /** What this company charges when a charge names no VAT; null once it is no
   *  longer a draft. */
  sales_vat?: CompanyVat | null;
  /** In another currency, the francs one unit is worth on its invoice: today's on a draft, the
   *  one it was sent with after. Null in francs, and when no rate is on file. */
  exchange?: { rate: number; fixed: boolean } | null;
  /** The operations file it is for, once there is one. */
  dossier_id?: string | null;
  /** What its pro forma asks the client to pay now (BIL-01). Null until the client has accepted. */
  deposit_asked?: DepositAsked | null;
  updated_at: string | null;
};

const at = (id: string) => `/quotations/${encodeURIComponent(id)}`;
const post = <T,>(path: string, body: unknown, method: "POST" | "PATCH" | "PUT" = "POST") => tenant<T>(path, { method, body });

export const getQuotation = (id: string) => tenant<Quotation>(at(id));

export const createQuotation = (body: { lead_id?: string | null; client_id?: string | null; quote_request_id?: string | null; entity_id?: string | null }) =>
  post<Quotation>("/quotations", body);

export type QuotationPatch = {
  title?: string | null;
  language?: QuotationLanguage;
  default_output?: QuotationOutput;
  template_id?: string | null;
  currency?: string;
  quote_model?: "HT_ON_TOP" | "TTC";
  valid_until?: string | null;
  margin_percent?: number | null;
  costing_id?: string | null;
  quote_request_id?: string | null;
  entity_id?: string | null;
  family_order?: string[] | null;
  notes?: string | null;
  terms?: string | null;
  payment_terms_days?: number | null;
  family_billing?: Record<string, QuotationFamilyMode>;
  family_prices?: Record<string, number>;
  family_units?: QuotationFamilyUnits;
  sections?: QuotationSectionInput[];
  lines?: Omit<QuotationLine, "quotation_line_id" | "client_heading_code" | "client_heading_fr" | "client_heading_en">[];
};
/** The draft as it would print were it saved now; the server keeps nothing. */
export type UnsavedQuotation = Required<Pick<QuotationPatch, "lines" | "family_order" | "family_billing" | "family_prices" | "family_units">>;
export const previewUnsavedQuotation = (id: string, language: QuotationLanguage, body: UnsavedQuotation, signal?: AbortSignal) =>
  tenantBlobPost(`${at(id)}/preview`, { ...body, language }, signal);

export const updateQuotation = (id: string, patch: QuotationPatch) => post<Quotation>(at(id), patch, "PATCH");

export const downloadQuotationPdf = (id: string, language: "EN" | "FR", name: string) =>
  download(`/tenant${at(id)}/pdf?language=${language}`, `${name}-${language.toLowerCase()}.pdf`);

export const quotationViews = (id: string) => tenant<QuotationView[]>(`${at(id)}/views`);

export type SendResult = {
  quotation: Quotation;
  /** Null in TEST, which sends no email and hands out no client link. */
  link: { url: string; expires_at: string | null } | null;
  mail: { delivered: boolean; suppressed: boolean; reason: string | null; attached: boolean; to: string; cc: string[]; from: string | null; conversation: { subject: string } | null };
};
/** What the Send window opens on. */
export type QuotationSendDefaults = {
  contacts: { name: string; email: string }[];
  /** Who may accept it for the client; when nobody, the window asks for one (SIG-23). */
  signatories?: WhoMaySign;
  /** What the email says when nobody changes it, in each language. */
  message?: { EN: string; FR: string };
  from: FromChoices;
  /** Null for a sender with no mailbox; `suggested` is the one about its operations file. */
  conversation: { suggested: MailConversation | null } | null;
};
export const quotationSendDefaults = (id: string) => tenant<QuotationSendDefaults>(`${at(id)}/send-defaults`);
export const sendQuotation = (id: string, body: QuotationSendInput) => post<SendResult>(`${at(id)}/send`, body);

export const shareQuotation = (id: string) =>
  post<{ url: string; path: string; expires_at: string | null }>(`${at(id)}/share`, {});
export const revokeQuotationLink = (id: string) => post<Quotation>(`${at(id)}/share/revoke`, {});
export const reviseQuotation = (id: string) => post<Quotation>(`${at(id)}/revise`, {});
/** Send for approval on the Quotation chain (CEO first), and take it back to change it. */
export const submitQuotationForApproval = (id: string, lossReason: string | null = null) =>
  post<Quotation>(`${at(id)}/submit-for-approval`, lossReason ? { loss_reason: lossReason } : {});
export const withdrawQuotationApproval = (id: string) => post<Quotation>(`${at(id)}/withdraw-approval`, {});

/** One email the client sent, as Record Acceptance finds it. */
export type AcceptanceEmail = {
  email_message_id: string;
  subject: string | null;
  from_name: string | null;
  from_address: string;
  received_at: string;
  /** Our mailbox it was received in. */
  mailbox: string;
  preview: string | null;
};
export const acceptanceEmailsPath = (id: string) => `${at(id)}/acceptance-emails`;
/** The copy they signed, or their order: kept on the quotation, and named when the acceptance is recorded. */
export const uploadAcceptanceFile = (
  id: string,
  how: "SIGNED_COPY" | "PURCHASE_ORDER",
  file: File,
  ctx?: { onProgress?: (percent: number) => void; signal?: AbortSignal },
) => uploadFile<{ doc_id: string }>(`/tenant${at(id)}/acceptance-file`, file, { fields: { how }, ...ctx });
export const recordAcceptance = (id: string, body: QuotationAcceptanceInput) =>
  post<{ quotation: Quotation; invoice_id: string | null }>(`${at(id)}/accept`, body);
export const declineQuotation = (id: string, body: { reason_code: string; note?: string | null }) =>
  post<Quotation>(`${at(id)}/decline`, body);
export const transitionQuotation = (id: string, to: "SENT" | "REJECTED" | "EXPIRED") => post<Quotation>(`${at(id)}/transition`, { to });
/** The deposit its pro forma asks for. It books nothing and sends nothing. */
export const askDeposit = (id: string, body: { basis: DepositBasis; value: number | null }) => post<Quotation>(`${at(id)}/deposit`, body, "PUT");
/** The pro forma, on the page that shows, prints and sends it. */
export const proFormaHref = (id: string) => `/documents/PRO_FORMA/${encodeURIComponent(id)}`;
export const convertQuotation = (id: string) => post<{ quotation: Quotation; invoice_id: string }>(`${at(id)}/convert`, {});

export type DeclineReason = { reason_code: string; label_en: string; label_fr: string };
export const declineReasons = () => tenant<DeclineReason[]>("/quotations/decline-reasons");

/* ── templates: the leanest builder (§3.5) ────────────────────────────────── */

export type TemplateSection = { enabled: boolean; body_en?: string; body_fr?: string };
export type QuotationTemplate = {
  template_id: string;
  name: string;
  service_type_ids: string[];
  is_default: boolean;
  active: boolean;
  sections: Record<QuotationSectionKey, TemplateSection>;
};

export const listTemplates = () => tenant<QuotationTemplate[]>("/quotations/templates");
export const createTemplate = (body: QuotationTemplateInput) => post<QuotationTemplate>("/quotations/templates", body);
export const updateTemplate = (id: string, patch: Partial<QuotationTemplateInput> & { active?: boolean }) =>
  post<QuotationTemplate>(`/quotations/templates/${encodeURIComponent(id)}`, patch, "PATCH");
export const previewTemplate = (id: string, language: "EN" | "FR") =>
  tenant<{ html: string; language: string }>(`/quotations/templates/${encodeURIComponent(id)}/preview?language=${language}`);

/** Where a quotation opens in the staff app: its editor (§3.4). */
export const quotationHref = (id: string) => `/sales/quotations/${encodeURIComponent(id)}`;
