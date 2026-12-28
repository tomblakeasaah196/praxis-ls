/**
 * Finance write-path helpers + option loaders. Thin typed wrappers over the
 * tenant() client for the Phase 1 posting endpoints, plus the master-data
 * lookups the forms need as dropdowns (entities, clients, dictionary items,
 * postable accounts). Kept out of the page files so the forms stay declarative.
 */
import { tenant, tenantWithProgress } from "@/lib/api-client";
import type { BooksDay } from "@/lib/books-day";
import type { CompanyVat } from "@/lib/vat";

/* ── option loaders (id + display) ── */
export type Option = { id: string; label: string; extra?: string };

export async function loadEntities(): Promise<Option[]> {
  const rows = await tenant<Record<string, unknown>[]>("/entities");
  return (rows || []).map((r) => ({
    id: String(r.entity_id),
    label: String(r.legal_name ?? r.code ?? r.entity_id),
    extra: r.code ? String(r.code) : undefined,
  }));
}

export async function loadClients(): Promise<Option[]> {
  const rows = await tenant<Record<string, unknown>[]>("/clients");
  return (rows || []).map((r) => ({
    id: String(r.client_id),
    label: String(r.name ?? r.client_id),
    extra: r.ref ? String(r.ref) : undefined,
  }));
}

export async function loadDictionaryItems(): Promise<Option[]> {
  const rows = await tenant<Record<string, unknown>[]>("/financial-dictionary");
  return (rows || []).map((r) => ({
    id: String(r.dictionary_item_id),
    label: String(r.label_fr ?? r.code ?? r.dictionary_item_id),
    extra: r.code ? String(r.code) : undefined,
  }));
}

/** Postable leaf accounts only — the ledger rejects non-postable codes. */
export async function loadPostableAccounts(): Promise<Option[]> {
  const rows = await tenant<Record<string, unknown>[]>("/chart-of-accounts");
  return (rows || [])
    .filter((r) => r.is_postable !== false)
    .map((r) => ({
      id: String(r.code),
      label: `${r.code} — ${r.label_fr ?? ""}`.trim(),
      extra: undefined,
    }));
}

/* ── write calls ── */
export type JournalLineInput = {
  account_code: string;
  debit?: number;
  credit?: number;
  dossier_id?: string;
  is_disbursement?: boolean;
};

export type PostJournalInput = {
  entity_id: string;
  journal_code: string;
  entry_date: string;
  description?: string;
  source_doc_ref?: string;
  validate?: boolean;
  lines: JournalLineInput[];
};

export const postJournalEntry = (body: PostJournalInput) =>
  tenant("/journal-entries", { method: "POST", body });

export type PayAdvanceInput = {
  entity_id: string;
  /** Whose advance it is: it is held on that client's own account. */
  client_id: string;
  /** What it is for: an invoice deducts the advances of its own file. */
  dossier_id: string;
  /** In francs: what an invoice deducts. Either of the two amounts gives the other at the day's rate. */
  amount?: number;
  /** What reached an account kept in another currency, in that currency. */
  account_amount?: number;
  treasury_coa?: string;
  entry_date: string;
  source_doc_ref: string;
};

export const payAdvance = (body: PayAdvanceInput) =>
  tenant("/proformas/pay", { method: "POST", body });

/** What a deposit pays for on its file, when its company counts VAT on its deposits. In francs. */
export type DepositCover =
  | { counted: false }
  | { counted: true; disbursement: number; /** Its VAT included. */ service: number; vat: number; /** More than the file's quotation. */ beyond: number };

/** What a company charges on a line whose charge names no VAT. */
export const getSalesVat = (entityId: string) =>
  tenant<CompanyVat>(`/final-invoices/sales-vat?entity_id=${encodeURIComponent(entityId)}`);

/** A charge paid for the client on a file, in francs with its supplier's VAT:
 *  what the accepted quotation says of it (null when it is not on it), what the
 *  file really paid, what its other invoices bill already, and what is left. */
export type RealCost = {
  dictionary_item_id: string;
  quoted: number | null;
  recorded: number;
  billed: number;
  left: number;
  /** The supplier's VAT in `left`, as far as a supplier bill says. */
  left_vat: number;
};
export const listRealCosts = (dossierId: string, invoiceId?: string | null) =>
  tenant<RealCost[]>(`/final-invoices/real-costs?dossier_id=${encodeURIComponent(dossierId)}${invoiceId ? `&invoice_id=${encodeURIComponent(invoiceId)}` : ""}`);

/** Whether a file can be invoiced: `why_not` is null once its reconciliation is settled. */
export type FileReady = { status: string; why_not: string | null };
export const fileReadyToInvoice = (dossierId: string) => tenant<FileReady>(`/invoice-packages/file-ready?dossier_id=${encodeURIComponent(dossierId)}`);

/** An invoice of the file that bills something already, credit notes deducted. It has no number until it is approved. */
export type BilledOn = { invoice_id: string; doc_number: string | null; status: string; day: string | null; amount: number };
/** What the file's other invoices bill of a charge already, one still in draft
 *  included. `quoted` is what the accepted quotation holds of it: null when it
 *  does not name it, or when this company does not compare the two. */
export type AlreadyBilled = { dictionary_item_id: string; billed: number; quoted: number | null; on: BilledOn[] };
export const listAlreadyBilled = (dossierId: string, invoiceId?: string | null) =>
  tenant<AlreadyBilled[]>(`/final-invoices/already-billed?dossier_id=${encodeURIComponent(dossierId)}${invoiceId ? `&invoice_id=${encodeURIComponent(invoiceId)}` : ""}`);

/** `container_type_ref_id` (0663) says which box the charge was for. Absent for
 *  the great majority of lines, which have no equipment dimension. */
export type InvoiceLineInput = {
  dictionary_item_id: string;
  /** The real shape: the server extends qty × unit_price. */
  qty?: number;
  unit_price?: number;
  /** @deprecated one unit at this price — use qty + unit_price. */
  amount?: number;
  /** The server goes by the charge's own nature (E2E-09); this is for a line that names none. */
  is_disbursement?: boolean;
  /** The supplier's VAT for the whole line, on a charge paid for the client. */
  supplier_vat_amount?: number | null;
  label?: string;
  container_type_ref_id?: string | null;
  /** 14130: the family this line prints under; null = the catalogue's. */
  client_heading?: string | null;
  /** Never on a disbursement: the server refuses the pair. Left out, the server takes the charge's own. */
  tax_code_id?: string | null;
  /** Why a service has no VAT. Empty: none was chosen, and the reason is still to come. */
  vat_reason?: string | null;
};

export const createInvoiceDraft = (body: {
  entity_id: string;
  client_id?: string;
  dossier_id?: string;
  lines?: InvoiceLineInput[];
  /** Why lines differ from the accepted quotation, once the refusal said the reader may write it (`may_explain`). */
  pricing_override?: { reason: string };
}) =>
  tenant<{ final_invoice_id?: string; id?: string }>("/final-invoices", {
    method: "POST",
    body,
  });

export const submitInvoice = (
  id: string,
  body: { entry_date: string; source_doc_ref?: string },
) => tenant(`/final-invoices/${id}/submit`, { method: "POST", body });

export type InvoiceDetail = {
  invoice_id: string;
  entity_id: string;
  client_id?: string | null;
  dossier_id?: string | null;
  status: string;
  /** `container_type_*` are joined from the registry on read (0663) — the id to
   *  send back on save, the names to display, `extra` to total the document's
   *  own TEU without a second round-trip. */
  lines?: Array<{
    dictionary_item_id?: string | null;
    label?: string | null;
    item_label_en?: string | null;
    item_label_fr?: string | null;
    line_ht?: number | string;
    qty?: number | string | null;
    unit_price?: number | string | null;
    is_disbursement?: boolean;
    supplier_vat_amount?: number | string | null;
    /** 14130: the family this line prints under, when moved on this invoice. */
    client_heading?: string | null;
    tax_code_id?: string | null;
    /** With no code: text, even empty, when no VAT was chosen; null when nobody said. */
    vat_reason?: string | null;
    /** The VAT its charge is sold at. */
    sale_tax_code_id?: string | null;
    sale_tax_rate_percent?: number | string | null;
    container_type_ref_id?: string | null;
    container_type_code?: string | null;
    container_type_en?: string | null;
    container_type_fr?: string | null;
    container_type_extra?: {
      teu?: number;
      size?: string;
      family?: string;
    } | null;
  }>;
  [k: string]: unknown;
};

export const getInvoice = (id: string) =>
  tenant<InvoiceDetail>(`/final-invoices/${id}`);

export const updateInvoiceDraft = (
  id: string,
  body: { client_id?: string; dossier_id?: string; lines?: InvoiceLineInput[]; pricing_override?: { reason: string } },
) => tenant(`/final-invoices/${id}`, { method: "PATCH", body });

/* ── journal reversal(approve) ── */
export const reverseJournalEntry = (
  id: string,
  body: { reason?: string; entry_date?: string },
) => tenant(`/journal-entries/${id}/reverse`, { method: "POST", body });

/* ── accounting periods / guided close ── */
export type Period = {
  period_id: string;
  entity_id?: string | null;
  code: string;
  starts_on?: string;
  ends_on?: string;
  status: "OPEN" | "FROZEN" | "CLOSED" | string;
};

export const listPeriods = (entityId?: string) =>
  tenant<{ periods: Period[] }>(
    `/statements/periods${entityId ? `?entity_id=${entityId}` : ""}`,
  );

export const closePeriod = (body: {
  period_id: string;
  to: "FROZEN" | "CLOSED";
}) => tenant("/statements/periods/close", { method: "POST", body });

/* ── tax declarations / filing workflow ── */
export const TAX_KINDS = [
  "TVA",
  "IS",
  "MIN_TAX",
  "WHT",
  "DSF",
  "CNPS",
  "DIPE",
  "PATENTE",
] as const;
export type TaxKind = (typeof TAX_KINDS)[number];

export type TaxDeclaration = {
  declaration_id: string;
  entity_id?: string | null;
  kind: TaxKind | string;
  period_code: string;
  status: "DRAFT" | "COMPUTED" | "APPROVED" | "FILED" | string;
  amount?: number | string | null;
  due_on?: string | null;
  filed_ref?: string | null;
  filed_on?: string | null;
  created_at?: string | null;
  [k: string]: unknown;
};

export const listDeclarations = (entityId?: string) =>
  tenant<TaxDeclaration[]>(
    `/tax/declarations${entityId ? `?entity_id=${entityId}` : ""}`,
  );

export const getDeclaration = (id: string) =>
  tenant<TaxDeclaration>(`/tax/declarations/${id}`);

export type FileDeclarationInput = {
  entity_id?: string;
  kind: TaxKind;
  period_code: string;
  from?: string;
  to?: string;
  due_on?: string;
};

export const fileDeclaration = (body: FileDeclarationInput) =>
  tenant<TaxDeclaration>("/tax/declarations", { method: "POST", body });

export const approveDeclaration = (id: string) =>
  tenant<TaxDeclaration>(`/tax/declarations/${id}/approve`, {
    method: "POST",
    body: {},
  });

export const submitDeclaration = (id: string, body: { filed_ref?: string }) =>
  tenant<TaxDeclaration>(`/tax/declarations/${id}/submit`, {
    method: "POST",
    body,
  });

/* ── credit notes ── */
export type CreditNoteLineInput = {
  label: string;
  amount: number;
  dictionary_item_id?: string;
  is_disbursement?: boolean;
  /** 0663 — which container type the credited charge was for. */
  container_type_ref_id?: string | null;
};

/** A credit note is an invoice of its own kind, so its id is `invoice_id`. */
export type CreditNote = {
  invoice_id: string;
  entity_id: string;
  client_id?: string | null;
  client_name?: string | null;
  dossier_ref?: string | null;
  reverses_invoice_id?: string | null;
  /** The number of the invoice it credits, what that one was issued for, and what is credited of it so far. */
  original_number?: string | null;
  original_total?: number | string | null;
  original_credited?: number | string | null;
  status: string;
  doc_number?: string | null;
  total_ttc?: number | string | null;
  /** What a draft's lines add up to, before VAT. Null once it is posted. */
  lines_ht?: number | string | null;
  /** The day it is dated; for a draft, the day it was saved. */
  invoice_date?: string | null;
  created_at?: string | null;
  [k: string]: unknown;
};

export type CreditNoteDetail = CreditNote & {
  dossier_id?: string | null;
  /** `container_type_*` are joined from the registry on read (0663). */
  lines?: Array<{
    dictionary_item_id?: string | null;
    label?: string | null;
    item_label_en?: string | null;
    item_label_fr?: string | null;
    amount?: number | string;
    line_ht?: number | string;
    is_disbursement?: boolean;
    container_type_ref_id?: string | null;
    container_type_code?: string | null;
    container_type_en?: string | null;
    container_type_fr?: string | null;
  }>;
};

export const listCreditNotes = () => tenant<CreditNote[]>("/credit-notes");

export const getCreditNote = (id: string) =>
  tenant<CreditNoteDetail>(`/credit-notes/${id}`);

export type CreateCreditNoteInput = {
  entity_id: string;
  client_id?: string;
  dossier_id?: string;
  reverses_invoice_id?: string;
  lines?: CreditNoteLineInput[];
};

export const createCreditNote = (body: CreateCreditNoteInput) =>
  tenant<CreditNote>("/credit-notes", { method: "POST", body });

export const updateCreditNote = (
  id: string,
  body: {
    client_id?: string;
    dossier_id?: string;
    reverses_invoice_id?: string;
    lines?: CreditNoteLineInput[];
  },
) => tenant<CreditNote>(`/credit-notes/${id}`, { method: "PATCH", body });

/** What posting a draft credit note would write, and why it cannot be posted yet. */
export type CreditNoteTotals = Pick<InvoiceTotals, "totals" | "line_count" | "missing" | "unnamed" | "books"> & {
  /** What is left to credit on its invoice; null for a note against none. */
  credit: { number: string | null; currency: string; total: number; open: number; above: boolean } | null;
};
export const getCreditNoteTotals = (id: string, entryDate?: string) =>
  tenant<CreditNoteTotals>(`/credit-notes/${id}/totals${entryDate ? `?entry_date=${entryDate}` : ""}`);

export const postCreditNote = (
  id: string,
  body: { entry_date?: string; source_doc_ref?: string },
) => tenant<CreditNote>(`/credit-notes/${id}/post`, { method: "POST", body });

/** Today as YYYY-MM-DD in local time — the default for date fields. */
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/* ══════════════ Smart Receivables (MOD-52) — ageing, receipts, dunning ══════════════ */
export type Ageing = {
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d90_plus: number;
  open_count: number;
};
export type Receipt = {
  receipt_id: string;
  client_id?: string | null;
  method: string;
  treasury_account_id?: string | null;
  amount: number | string;
  received_on: string;
  status: string;
  doc_number?: string | null;
  client_name?: string | null;
  /** The account the money landed in, and the company that holds it. */
  account_label?: string | null;
  /** What reached an account kept in another currency, and which one. */
  account_amount?: number | string | null;
  account_currency?: string | null;
  entity_name?: string | null;
  /** What a posted receipt has left once the invoices it paid are taken off. */
  left_to_use?: number;
};
export type ReceiptDetail = Receipt & {
  allocations?: {
    allocation_id?: string;
    invoice_id?: string;
    doc_number?: string | null;
    amount: number | string;
  }[];
  /** The client's unpaid invoices that what is left can go to. */
  open_invoices?: {
    invoice_id: string;
    doc_number: string | null;
    invoice_date: string;
    outstanding: number | string;
  }[];
};
export type Reminder = {
  invoice_id: string;
  doc_number?: string | null;
  client_id?: string | null;
  outstanding: number | string;
  days_overdue: number;
  level?: number | null;
  label?: string | null;
};
export type ReminderPlan = {
  as_of: string;
  count: number;
  reminders: Reminder[];
};

export const getAgeing = () => tenant<Ageing>("/receivables/ageing");
export const getReminders = () =>
  tenant<ReminderPlan>("/receivables/reminders");
export const listReceipts = () => tenant<Receipt[]>("/receivables");
export const getReceipt = (id: string) =>
  tenant<ReceiptDetail>(`/receivables/${id}`);
export const createReceipt = (body: {
  /** Who paid: the money goes to that client's own account. */
  client_id: string;
  method: string;
  treasury_account_id?: string;
  /** In francs: what it settles. Either of the two amounts gives the other at the day's rate. */
  amount?: number;
  /** What reached an account kept in another currency, in that currency. */
  account_amount?: number;
  received_on?: string;
}) => tenant<Receipt>("/receivables", { method: "POST", body });
export const postReceipt = (
  id: string,
  body: {
    /** Asked only for cash that names no till: an account says whose it is. */
    entity_id?: string;
    entry_date: string;
    source_doc_ref?: string;
  },
) => tenant<Receipt>(`/receivables/${id}/post`, { method: "POST", body });
/** Money received before its invoice: what a posted receipt has left goes on one of the client's invoices. */
export const allocateReceipt = (id: string, body: { invoice_id: string; amount?: number }) =>
  tenant<ReceiptDetail>(`/receivables/${id}/allocations`, { method: "POST", body });

/* ══════════════ Debt / financing (MOD-53) — engagements, drawdown, repay ══════════════ */
export type DebtEngagement = {
  debt_engagement_id: string;
  entity_id?: string | null;
  dossier_id?: string | null;
  lender_kind?: string | null;
  lender_name?: string | null;
  principal: number | string;
  currency?: string | null;
  interest_rate?: number | null;
  coa_code?: string | null;
  status: string;
  started_on?: string | null;
  due_on?: string | null;
};
export type DebtRepayment = {
  debt_repayment_id: string;
  principal_part: number | string;
  interest_part: number | string;
  paid_on: string;
};
/** One instalment of a loan's schedule, computed from its terms (§7.4). */
export type DebtInstalment = {
  no: number;
  due_on: string;
  payment: number;
  principal: number;
  interest: number;
  balance_after: number;
  status: "PAID" | "OVERDUE" | "DUE";
};
export type DebtDetail = DebtEngagement & {
  repayments?: DebtRepayment[];
  repaid?: { principal: number; interest: number };
  outstanding_principal?: number;
  schedule?: DebtInstalment[];
  /** Why there is no schedule: no start or due date, or no principal. */
  schedule_reason?: "NO_TERM" | "NO_PRINCIPAL" | null;
};
/** Financing's four KPIs, in the base currency (Transact restructure §7.4). */
export type FinancingSummary = {
  we_owe: number;
  owed_to_us: number;
  awaiting_approval: { count: number; amount: number };
  next_instalment: {
    debt_engagement_id: string;
    lender_name: string | null;
    lender_kind: string | null;
    due_on: string;
    payment: number;
    principal: number;
    interest: number;
    currency: string;
    overdue: boolean;
  } | null;
  active_count: number;
  /** Currencies with no rate today: their loans are left out of We Owe. */
  unconverted: string[];
};
export const financingSummary = () => tenant<FinancingSummary>("/financing/summary");
export type DebtInput = {
  entity_id: string;
  dossier_id?: string;
  lender_kind: string;
  lender_name?: string;
  principal: number;
  currency?: string;
  interest_rate?: number;
  coa_code?: string;
  started_on?: string;
  due_on?: string;
};

export const listDebt = () => tenant<DebtEngagement[]>("/financing");
export const getDebt = (id: string) => tenant<DebtDetail>(`/financing/${id}`);
export const createDebt = (body: DebtInput) =>
  tenant<DebtEngagement>("/financing", { method: "POST", body });
/** An edit: `null` clears a term, an absent key leaves it alone. */
export type DebtPatch = {
  [K in "lender_name" | "interest_rate" | "due_on" | "started_on" | "dossier_id"]?:
    | DebtInput[K]
    | null;
};
export const updateDebt = (id: string, body: DebtPatch) =>
  tenant<DebtEngagement>(`/financing/${id}`, { method: "PATCH", body });
export const deleteDebt = (id: string) =>
  tenant<{ ok: boolean }>(`/financing/${id}`, { method: "DELETE" });
export const drawdownDebt = (
  id: string,
  body: {
    entity_id?: string;
    entry_date: string;
    source_doc_ref?: string;
    treasury_coa?: string;
  },
) =>
  tenant<DebtEngagement>(`/financing/${id}/drawdown`, { method: "POST", body });
/* ══════════ Outflows (MOD-77, was Office Expenses; Transact restructure §6) ══════════ */
/**
 * Money that left the company for good: each request line paid directly, and
 * each receipt or write-off that retired a cash advance. Read-only; the one
 * write is Finance moving a line to another family, with a reason.
 */
export type OutflowFamily = "OPERATING" | "ADMINISTRATIVE" | "INVESTING" | "FINANCING";
export type OutflowRow = {
  row_id: string;
  line_key: string;
  kind: "PAYMENT" | "RECEIPT" | "WRITE_OFF";
  date: string;
  amount: number;
  entry_id: string;
  account_code: string | null;
  source_kind: string | null;
  origin: string | null;
  dossier_id: string | null;
  dossier_ref: string | null;
  cash_request_id: string | null;
  doc_number: string | null;
  payee: string | null;
  description: string | null;
  treasury_account_label: string | null;
  is_recoverable: boolean;
  passed_through_vat: number;
  family: OutflowFamily;
  sub_family: string;
  derived_family: OutflowFamily;
  derived_sub_family: string;
  basis: string;
  override: { reason: string; set_by_name: string | null; set_at: string } | null;
};
export type OutflowQuery = {
  from?: string;
  to?: string;
  family?: OutflowFamily;
  sub_family?: string;
  q?: string;
  limit?: number;
  offset?: number;
};
export type OutflowList = {
  period: { from: string; to: string };
  count: number;
  total: number;
  rows: OutflowRow[];
};
export type OutflowSummary = {
  period: { from: string; to: string };
  kpis: {
    out_this_month: number;
    out_this_year: number;
    held_in_advances: number;
    overdue_advances: number;
    overdue_advances_count: number;
    waiting_to_be_paid: number;
    waiting_to_be_paid_count: number;
  };
  total: number;
  by_family: Array<{
    family: OutflowFamily;
    total: number;
    sub_families: Array<{ sub_family: string; total: number }>;
  }>;
  by_month: Array<{ month: string } & Record<OutflowFamily, number>>;
  top_payees: Array<{ payee: string; amount: number }>;
};
export type OutflowReconciliation = {
  period: { from: string; to: string };
  sections: Array<{
    section: "operating" | "investing" | "financing";
    outflows: number;
    statement: number;
    explained: Array<{ reason: "AGED_ADVANCE" | "TRANSFER" | "OUTSIDE_REQUESTS"; amount: number; entries: number }>;
    unexplained: number;
  }>;
};

const outflowQs = (q: OutflowQuery = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "" && v !== null) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
export const listOutflows = (q: OutflowQuery = {}) =>
  tenant<OutflowList>(`/outflows${outflowQs(q)}`);
export const outflowSummary = (q: OutflowQuery = {}) =>
  tenant<OutflowSummary>(`/outflows/summary${outflowQs(q)}`);
export const outflowReconciliation = (q: OutflowQuery = {}) =>
  tenant<OutflowReconciliation>(`/outflows/reconciliation${outflowQs({ from: q.from, to: q.to })}`);
export const reclassifyOutflow = (
  lineKey: string,
  body: { family: OutflowFamily | null; sub_family?: string | null; reason: string },
) =>
  tenant<{ line_key: string }>(`/outflows/lines/${encodeURIComponent(lineKey)}/reclassify`, {
    method: "POST",
    body,
  });

/* ══════════════ Chart of accounts (MOD-58) — SYSCOHADA/OHADA ══════════════ */
export type Account = {
  code: string;
  parent_code?: string | null;
  label_fr: string;
  label_en?: string | null;
  class: number;
  normal_balance: "D" | "C";
  is_postable: boolean;
  requires_analytic: boolean;
  is_active: boolean;
  is_system?: boolean;
  entity_id?: string | null;
};
export type AccountInput = {
  code: string;
  parent_code?: string;
  label_fr: string;
  label_en?: string;
  class: number;
  normal_balance: "D" | "C";
  is_postable?: boolean;
  requires_analytic?: boolean;
};
export const listAccounts = () => tenant<Account[]>("/chart-of-accounts");
export const createAccount = (body: AccountInput) =>
  tenant<Account>("/chart-of-accounts", { method: "POST", body });
export const updateAccount = (
  code: string,
  body: Partial<Omit<AccountInput, "code" | "class">> & { is_active?: boolean },
) => tenant<Account>(`/chart-of-accounts/${code}`, { method: "PATCH", body });

/* ══════════════ Finance command-center feeds (trial balance + the 4 chip lists) ══════════════ */
export type TrialBalanceRow = {
  account_code: string;
  debit: number | string;
  credit: number | string;
};
export type TrialBalance = {
  rows: TrialBalanceRow[];
  totals: { debit: number; credit: number; balanced: boolean };
};
export const getTrialBalance = () =>
  tenant<TrialBalance>("/statements/trial-balance");

export type InvoiceRow = {
  invoice_id: string;
  doc_number?: string | null;
  client_id?: string | null;
  dossier_id?: string | null;
  total_ttc?: number | string | null;
  payment_due_on?: string | null;
  /** The day it is dated; for a draft, the day it was saved. */
  invoice_date?: string | null;
  /** What is left to pay, once it is posted. */
  owed?: number | string | null;
  status: string;
};
export const listInvoices = () => tenant<InvoiceRow[]>("/final-invoices");
export type ProformaRow = {
  advance_id: string;
  client_id?: string | null;
  amount?: number | string | null;
  applied_amount?: number | string | null;
  status?: string | null;
  created_at?: string;
};
export const listProformas = () => tenant<ProformaRow[]>("/proformas/advances");
export type JournalRow = {
  entry_id: string;
  entry_no?: number | null;
  entry_date?: string | null;
  description?: string | null;
  source_doc_ref?: string | null;
  status: string;
  source?: string | null;
};
/** One page of ledger entries. `entity_id` (filter added server-side for the
 *  corporate-entity dossier's Journal drill) is the only filter here besides the
 *  module's own `q`; the shared `page()` helper caps `limit` at 200. */
export const listJournals = (
  params: { entity_id?: string; q?: string; status?: string; limit?: number } = {},
) => {
  const p = new URLSearchParams();
  if (params.entity_id) p.set("entity_id", params.entity_id);
  if (params.q) p.set("q", params.q);
  if (params.status) p.set("status", params.status);
  if (params.limit) p.set("limit", String(params.limit));
  const qs = p.toString();
  return tenant<JournalRow[]>("/journal-entries" + (qs ? `?${qs}` : ""));
};

/* treasury accounts — for the cash-position donut (kind → coa_code → balance) */
export type TreasuryAccount = {
  treasury_account_id: string;
  /** The company whose account it is. */
  entity_id: string;
  is_active?: boolean;
  /** The company's main account. */
  is_primary?: boolean;
  kind: string;
  label: string;
  coa_code: string;
  currency?: string | null;
};
export const listTreasuryAccounts = () =>
  tenant<TreasuryAccount[]>("/treasury-accounts");

/** A line billed already on other invoices: `billed` there, of the `quoted` the client accepted. */
export type BilledAgain = { line_no: number; label: string; quoted: number; billed: number; on: BilledOn[] };

/* read-only VAT/total preview for a draft invoice (HT / débours / TVA / TTC, and the advance it will deduct) */
export type InvoiceTotals = {
  /** Null until every line names its charge, which says its VAT. */
  totals: {
    subtotal_ht: number;
    disbursement_total: number;
    tax_total: number;
    total: number;
  } | null;
  /** What posting will deduct of the client's advances on its file. */
  advance_applied: number;
  /** The VAT in it, declared when the money arrived (0 when none was counted). */
  advance_vat?: number;
  /** What is then left to pay. */
  net_due: number;
  line_count: number;
  /** What it still needs before it can be submitted. */
  missing?: ("client_id" | "dossier_id")[];
  /** Lines typed by hand, whose charge is still to be chosen. */
  unnamed?: { line_no: number; label: string }[];
  /** Services with no VAT that do not say why yet. */
  vat_reasons?: { line_no: number; label: string }[];
  /** Lines that only their price ties to a line of the accepted quotation. */
  by_price?: { line_no: number; label: string; quoted_as: string }[];
  /** Lines the file's other invoices bill already, above what was quoted, with no reason given (E2E-117). */
  billed_again?: BilledAgain[];
  /** Set when the books have no open month for the date asked: it cannot be submitted on that day. */
  books?: BooksDay | null;
  /** The client has no tax number (NIU) on record. It is said, and the invoice can still be submitted. */
  tax_number_missing?: {
    client_id: string;
    client: string;
    country: string;
    /** They are recorded as having none. */
    declared_none: boolean;
    /** One was typed already, and waits for its approval. */
    waiting: boolean;
  } | null;
};
export const getInvoiceTotals = (id: string, entryDate?: string) =>
  tenant<InvoiceTotals>(
    `/final-invoices/${id}/totals${entryDate ? `?entry_date=${entryDate}` : ""}`,
  );

/* attach a scanned slip / reference document to a receipt (vault upload, base64 data-url) */
export const uploadReceiptSlip = (
  receiptId: string,
  dataUrl: string,
  onProgress?: (percent: number) => void,
) => {
  const body = {
    data_url: dataUrl,
    doc_type: "RECEIPT_SLIP",
    entity_ref: `payment_receipt:${receiptId}`,
  };
  return onProgress
    ? tenantWithProgress<{ vault_id?: string }>("/documents", body, onProgress)
    : tenant<{ vault_id?: string }>("/documents", { method: "POST", body });
};

/* ══════════════ Fixed assets (MOD-54) — register, depreciation, disposal ══════════════ */
export type Asset = {
  asset_id: string;
  entity_id?: string | null;
  label: string;
  tag?: string | null;
  acquisition_cost: number | string;
  residual_value?: number | string | null;
  method?: string | null;
  useful_life_months?: number | null;
  acquired_on?: string | null;
  status: string;
  disposed_on?: string | null;
  coa_asset_code?: string | null;
  coa_depr_code?: string | null;
};
export type AssetScheduleRow = {
  depreciation_id: string;
  period_code: string;
  amount: number | string;
  posted: boolean;
  entry_id?: string | null;
};
export type AssetDetail = Asset & {
  schedule?: AssetScheduleRow[];
  accumulated_depreciation?: number;
  net_book_value?: number;
};
export type AssetInput = {
  entity_id: string;
  label: string;
  tag?: string;
  coa_asset_code?: string;
  coa_depr_code?: string;
  acquisition_cost: number;
  residual_value?: number;
  method?: "LINEAR" | "DECLINING";
  useful_life_months: number;
  acquired_on: string;
};

export const listAssets = () => tenant<Asset[]>("/assets");
export const getAsset = (id: string) => tenant<AssetDetail>(`/assets/${id}`);
export const createAsset = (body: AssetInput) =>
  tenant<Asset>("/assets", { method: "POST", body });
export const updateAsset = (
  id: string,
  body: Partial<
    Pick<AssetInput, "label" | "tag" | "coa_asset_code" | "coa_depr_code">
  >,
) => tenant<Asset>(`/assets/${id}`, { method: "PATCH", body });
export const depreciateAsset = (id: string, period_code: string) =>
  tenant<{ depreciation: AssetScheduleRow; posted_to_gl?: boolean; already_posted?: boolean }>(
    `/assets/${id}/depreciate`,
    { method: "POST", body: { period_code } },
  );
export const disposeAsset = (
  id: string,
  body: { disposed_on?: string; proceeds?: number },
) =>
  tenant<{
    asset: Asset;
    net_book_value: number;
    proceeds: number;
    gain_loss: number;
  }>(`/assets/${id}/dispose`, { method: "POST", body });
