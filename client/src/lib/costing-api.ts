/**
 * Costing API helpers — costing sheets, cost tracking (actuals), cash requests,
 * régie d'avance. Routes mirror src/modules/costing/*.
 */
import type { PendingApproval } from "@/lib/approval-state";
import type { SigningProof } from "@/lib/signing-proof";
import { tenant, tenantBlob, tenantDownload, uploadFile } from "./api-client";
import { langParam } from "./i18n";
import type { ShipmentDetails } from "./operations-api";
import { ALL_ACCOUNTS } from "./treasury-api";
import type { CompanyVat } from "./vat";

/* ── Costing sheets(/costings) ── */
/** `container_type_ref_id` (0663) records which box the charge was priced for.
 *  NULL for anything with no equipment dimension, which is most of the
 *  catalogue; the joined `container_type_*` fields are read-only display. */
export type CostingLine = {
  costing_line_id?: string;
  dictionary_item_id?: string;
  label?: string;
  qty?: number;
  /** Null in what a sheet sends: nobody has priced the charge yet. */
  unit_cost?: number | null;
  /** 15842: nobody has priced it yet, so `unit_cost` is a 0 that is no price. */
  price_missing?: boolean;
  is_disbursement?: boolean;
  /** The VAT we sell the service at. The quotation adds it; the costing neither
   *  shows nor counts it, and no screen sends it (16640). */
  tax_code_id?: string | null;
  /** Its rate, joined by the repo. */
  tax_rate_percent?: number | null;
  container_type_ref_id?: string | null;
  container_type_code?: string | null;
  container_type_en?: string | null;
  container_type_fr?: string | null;
  /** 12766 — the sheet's order. Lines used to read by uuid and reshuffle on
   *  every save; the server assigns this from the order lines are sent in. */
  line_no?: number;
  /** 12766 — the VAT the supplier bills us (the 19,250 in a 119,250 Maersk
   *  demurrage invoice). On a débours it is part of the planned cost; on a
   *  service of ours we recover it, so it is cash to pay and no cost (16640). */
  upstream_vat_amount?: number | null;
  /** The company recovers no VAT: this one is part of the cost (16642). */
  vat_not_recovered?: boolean;
  /** 12768 — the rate a débours was priced at (default TVA_STD 19.25). The
   *  amount above is derived from it; NULL means the amount was typed by hand
   *  or the supplier bills none. */
  upstream_vat_rate_percent?: number | null;
  /** 15600 (E2E-10): the tax code that rate was picked as, so the sheet shows
   *  back exactly the code chosen ("No VAT" and TVA_EXPORT are both 0%).
   *  Null = No VAT, a free amount, or a line saved before 15600. */
  upstream_vat_tax_code_id?: string | null;
  /** Joined for display: what the catalogue says about this charge. */
  item_code?: string | null;
  item_label_en?: string | null;
  item_label_fr?: string | null;
  unit_of_measure?: string | null;
  subcategory?: string | null;
  tax_code?: string | null;
  disbursement_vat_transparent?: boolean | null;
  varies_by_equipment?: boolean | null;
  /** 14130: the pricer's family override, and the catalogue's heading. */
  client_heading?: string | null;
  client_heading_code?: string | null;
  client_heading_fr?: string | null;
  client_heading_en?: string | null;
};
/** One time an approver sent the costing back: who, when, and what to correct. */
export type CostingReturn = { at: string | null; by_name: string | null; reason: string | null };

/** The request a file-less sheet prices (costing.repo requestForCosting). */
export type CostingRequestSource = {
  quote_request_id: string;
  ref: string | null;
  lead_id: string | null;
  client_id: string | null;
  client_name: string | null;
  service_type_id: string | null;
  service_type_key: string | null;
  service_name_en: string | null;
  service_name_fr: string | null;
};

export type Costing = {
  costing_id: string;
  /** What this company charges when a charge names no VAT; null once the sheet
   *  is no longer a draft (no line can be added then). */
  sales_vat?: CompanyVat | null;
  ref?: string | null;
  doc_number?: string | null;
  dossier_id?: string | null;
  currency?: string;
  /** DEPRECATED (§2.2): still present on historical rows; never written. */
  margin_percent?: number | null;
  total_cost?: number | null;
  total?: number | null;
  /** The whole footer. `total_ttc` is the planned cost: a service before VAT, a
   *  charge paid for the client with its supplier's VAT (16640). */
  totals?: {
    service_cost: number;
    disbursement_total: number;
    total_ht: number;
    vat_total: number;
    total_ttc: number;
    total_cost: number;
    /** The suppliers' VAT on what is paid for the client, all of `vat_total`. */
    upstream_vat_total: number;
    /** The suppliers' VAT on our own costs, which we recover: not in the cost. */
    recoverable_vat: number;
    /** What it takes to pay every supplier in full: the cost and that VAT. */
    cash_budget: number;
    /** The sheet converted at its own stored rate; the only figure any
     *  cross-costing sum may use. */
    total_ttc_xaf: number;
  };
  status: string;
  /** Its author can change it: a draft, and one an approver sent back. */
  correctable?: boolean;
  /** Every time an approver sent it back, oldest first. Kept once it is approved. */
  returns?: CostingReturn[];
  /** The next versions an approver refused, oldest first: the approved costing went on. */
  versions_rejected?: CostingReturn[];
  /** The return still to answer; null once it is submitted again. */
  sent_back?: CostingReturn | null;
  approved_by_name?: string | null;
  /** The same moment, on a row of the list. */
  sent_back_at?: string | null;
  created_at?: string;
  exchange_rate_to_xaf?: number | string | null;
  /** §3.3 — worksheet notes + the named validator (legacy save.php parity). */
  remarks?: string | null;
  validator_id?: string | null;
  validator_assigned_at?: string | null;
  /** Meeting 6, G2: the order this sheet's client families print in (heading
   *  keys); null = the registry's. Carried to the quotation priced from it. */
  family_order?: string[] | null;
  lines?: CostingLine[];
  /** Unlock audit trail (10718). Present once a reopening has been asked for. */
  unlock_reason?: string | null;
  unlock_requested_at?: string | null;
  unlocked_at?: string | null;
  /** 12766 — totals stored on the row, so the registry can show money without
   *  fetching every line of every sheet. `total`/`total_cost` above never
   *  existed as columns, which is why the registry's Total column was blank. */
  total_ht?: number | null;
  total_vat?: number | null;
  total_ttc?: number | null;
  total_ttc_xaf?: number | null;
  /** 16640: the totals an older costing was signed with, our own VAT counted.
   *  Its paper prints them; every screen shows the planned cost above. */
  paper_totals?: { total_ht: number; total_vat: number; total_ttc: number } | null;
  /** 12766 — who actually did it, and when. `validator_id` is who the sheet was
   *  addressed TO; `validated_by` is who validated it, and they differ whenever
   *  somebody stands in. */
  validated_by?: string | null;
  validated_at?: string | null;
  approver_id?: string | null;
  approved_at?: string | null;
  locked_at?: string | null;
  /** Joined by the registry query for the list columns. */
  dossier_ref?: string | null;
  /** ENG-04: the request a sheet with no file yet prices. */
  quote_request_id?: string | null;
  request_ref?: string | null;
  client_name?: string | null;
  service_type_key?: string | null;
  service_name_en?: string | null;
  service_name_fr?: string | null;
  /** 12766 — what moved since this sheet was last approved. Present only on a
   *  sheet approved before and since changed, which is exactly when somebody is
   *  about to be asked to approve it again. */
  amendment?: CostingAmendment | null;
  /** 15872: the version that waits for approval beside an approved sheet, and
   *  what it changes. The sheet stays in force until it is decided. */
  next_version?: CostingNextVersion | null;
  /** CST-39: what its author corrected since an approver refused it. Present only
   *  while the costing they sent again waits, and never for a refusal older than this. */
  since_refusal?: CostingCorrection | null;
  /** The operations file this sheet is costing. The worksheet renders from the
   *  RESPONSE (FRONTEND_GUIDE §3.11), because a sheet opened from a pasted link
   *  has a uuid and nothing else. Present on GET /costings/:id. */
  file?: CostingFile | null;
  /** ENG-04: a sheet priced for a request before any file names it here. */
  request?: CostingRequestSource | null;
  /** Whose answer it waits for, and whether the reader may give it: its approval,
   *  its next version's, or a request to open it again. */
  approval?: PendingApproval | null;
  /** ENG-04: the ask this sheet answers, if Operations price it from the queue. */
  costing_request?: {
    costing_request_id: string;
    status: "OPEN" | "IN_PROGRESS" | "PRICED" | "CANCELLED";
    due_at: string | null;
    priced_at: string | null;
    cancelled_at?: string | null;
    request_stage?: string | null;
  } | null;
  /** The file's equipment, one entry per container type with its count — the
   *  same rows marks & numbers is generated from. */
  containers?: {
    container_type_ref_id: string;
    qty: number;
    container_type_code?: string | null;
    container_type_en?: string | null;
    container_type_fr?: string | null;
  }[];
  /** The shipment facts, frozen if the sheet was approved and live if it is
   *  still being worked on — a pricer prices the SHIPMENT, not a list of codes. */
  shipment_details?: ShipmentDetails | null;
  /** Which of the two was used. A document that cannot tell you whether it is
   *  current or historic is how the legacy reprint problem went unnoticed. */
  shipment_details_source?: "SNAPSHOT" | "LIVE" | null;
};

/** The file a costing belongs to, as the sheet's header needs it. */
export type CostingFile = {
  dossier_id: string;
  ref: string;
  client_name?: string | null;
  service_type_id?: string | null;
  service_type_key?: string | null;
  service_name_en?: string | null;
  service_name_fr?: string | null;
  rate_provider_id?: string | null;
  rate_provider_name?: string | null;
};

/** One line in the amendment block, as the re-approver reads it. */
export type CostingAmendmentLine = {
  key: string;
  dictionary_item_id?: string | null;
  container_type_ref_id?: string | null;
  label: string;
  qty: number;
  unit_cost: number;
  is_disbursement: boolean;
  amount: number;
  /** Nobody has said what it costs now: the amount is no answer. */
  price_missing?: boolean;
  delta: number;
  was_qty?: number;
  was_unit_cost?: number;
  was_amount?: number;
};

/**
 * The diff against the last approval. Unchanged lines are COUNTED, not listed —
 * the block's value is that an approver reads three rows rather than fourteen.
 */
export type CostingAmendment = {
  added: CostingAmendmentLine[];
  changed: CostingAmendmentLine[];
  removed: CostingAmendmentLine[];
  unchanged_count: number;
  /** Its planned cost as it was approved, and now. */
  total: { from: number; to: number };
  since_revision: number;
  approved_at: string;
};
/** What moves from one state of a costing to another. `total` is its planned cost
 *  in each; a changed line says every figure it had and has. */
export type CostingMoves = Pick<CostingAmendment, "added" | "removed" | "unchanged_count"> & {
  total: { from: number; to: number };
  currency: string;
  changed: (CostingAmendmentLine & { was: CostingLineFigures; is: CostingLineFigures })[];
};
/** The next version of an approved costing, as its approver reads it. */
export type CostingNextVersion = CostingMoves & {
  costing_version_id: string;
  reason: string;
  requested_at: string;
  requested_by: string | null;
  total_ttc: number;
  /** The sheet as approving the version would write it, each line with what
   *  changes on it (CST-18): null when nothing does. */
  lines: (CostingLine & { change: CostingLineChange | null })[];
  totals: NonNullable<Costing["totals"]>;
  /** The approved lines the version takes away. */
  dropped: string[];
};
/** What the approver of a new version is told on a line: it is new, or what it was. */
export type CostingLineChange =
  | { kind: "ADDED" }
  | { kind: "CHANGED"; was: CostingLineFigures };
/** The figures of a line that a comparison weighs; its name and family too, since a refusal (CST-39). */
export type CostingLineFigures = {
  qty: number;
  unit_cost: number;
  amount: number;
  supplier_vat: number;
  is_disbursement: boolean;
  label?: string;
  family?: string | null;
};
/** What the author of a costing changed since an approver refused it, and why
 *  they did. */
export type CostingCorrection = CostingReturn & CostingMoves & {
  has_changes: boolean;
  /** The one it was refused in, when it is no longer the same: the lines are then not compared. */
  was_currency: string | null;
  rate: { from: number; to: number } | null;
  remarks: boolean;
};

export type CostingInput = {
  dossier_id: string;
  currency?: string;
  exchange_rate_to_xaf?: number;
  remarks?: string | null;
  validator_id?: string | null;
  family_order?: string[] | null;
  lines?: CostingLine[];
};
/** Registry filter (12766) — mirrors legacy's list.php: a text search across
 *  reference / file / client, a status, a currency, and a date window. */
export type CostingListQuery = {
  dossier_id?: string;
  status?: string;
  currency?: string;
  q?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
};
const qs = (query: Record<string, unknown> = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
};

/** Counts by status and total TTC in XAF, over the SAME filter the page used —
 *  so "Approved: 3" means three matching sheets, not three on this page. */
export type CostingKpis = {
  total: number;
  draft: number;
  to_validate: number;
  to_approve: number;
  approved: number;
  unlock_requested: number;
  total_ttc_xaf: number;
  /** Only what an approver agreed to. */
  approved_ttc_xaf: number;
};
export const costingKpis = (query: CostingListQuery = {}) =>
  tenant<CostingKpis>(`/costings/kpis${qs(query as Record<string, unknown>)}`);

/* ── Suggest (12766) ── */

/** One proposed line. Nothing is saved until the person picks it. */
export type SuggestedLine = {
  dictionary_item_id: string;
  item_code: string;
  label: string;
  label_en?: string | null;
  label_fr?: string | null;
  subcategory?: string | null;
  unit_of_measure?: string | null;
  is_disbursement: boolean;
  is_billable: boolean;
  disbursement_vat_transparent: boolean;
  tier: "BASIC" | "ADVANCED" | "FULL";
  sort_order: number;
  container_type_ref_id: string | null;
  container_type_code: string | null;
  container_type_label: string | null;
  container_type_en?: string | null;
  container_type_fr?: string | null;
  /** null = nothing on the file can tell us (a per-day charge); the person types it. */
  qty: number | null;
  qty_basis:
    | "CONTAINERS"
    | "GROSS_WEIGHT"
    | "CHARGEABLE_WEIGHT"
    | "VOLUME"
    | "PACKAGES"
    | "DEFAULT"
    | "TYPED";
  needs_equipment?: boolean;
  /** null = no rate on file and no catalogue default — badged "needs a price". */
  unit_cost: number | null;
  currency: string | null;
  /** NO_FX: the rate on file is in a currency with no quote to XAF, so it was
   *  not converted into the sheet's currency — the figure is in source_*. */
  price_source: "EXPENSE_RATE" | "CATALOGUE_DEFAULT" | "NONE" | "NO_FX";
  /** When converted into the sheet's currency: what the rate card said. */
  source_unit_cost?: number | null;
  source_currency?: string | null;
  /** The line's value in XAF before rounding into the sheet's currency. */
  unit_cost_xaf?: number | null;
  price_note: string | null;
  expense_rate_id: string | null;
  effective_from: string | null;
  rate_scope: "CARRIER_AND_TYPE" | "CARRIER" | "TYPE" | "DEFAULT" | null;
  /** 14130: the family a client document prints this charge under. */
  client_heading_code?: string | null;
  client_heading_fr?: string | null;
  client_heading_en?: string | null;
  /** Meeting 6, F2: the service's fulfilment modes when it has several. The
   *  suggestion is the one the file presets; the dialog switches with a tap. */
  direction?: string;
  mode?: "billed" | "own" | "deposit" | "service" | null;
  siblings?: {
    dictionary_item_id: string;
    code: string;
    label_en: string | null;
    label_fr: string;
    direction: string;
    mode: "billed" | "own" | "deposit" | "service" | null;
    is_disbursement: boolean;
    /** The VAT this mode is sold at, or null for none. */
    tax_code_id?: string | null;
    tax_code?: string | null;
    tax_rate_percent?: number | null;
  }[];
  group_label_en?: string | null;
  group_label_fr?: string | null;
};

/**
 * The proposal, banded by tier.
 *
 * Banded rather than flat because the tiers NEST (BASIC ⊆ ADVANCED ⊆ FULL):
 * three tabs would show the same charge three times.
 */
export type CostingSuggestion = {
  file: {
    dossier_id: string;
    ref: string;
    client_name: string | null;
    service_type_id: string;
    service_type_key: string | null;
    service_name_en: string | null;
    service_name_fr: string | null;
    rate_provider_id: string | null;
    rate_provider_name: string | null;
    /** What the sibling question was preset from: a client's file is billed. */
    fulfilment?: "billed" | "own";
    containers: {
      container_type_ref_id: string;
      code: string;
      label: string;
      container_type_en?: string | null;
      container_type_fr?: string | null;
      qty: number;
    }[];
  };
  tier: "BASIC" | "ADVANCED" | "FULL";
  bands: { tier: "BASIC" | "ADVANCED" | "FULL"; lines: SuggestedLine[] }[];
  counts: {
    total: number;
    priced: number;
    needs_price: number;
    needs_quantity: number;
    disbursements: number;
  };
  defaults: {
    tax_code_id: string | null;
    tax_code: string | null;
    tax_rate_percent: number | null;
    /** False on the franchise regime, or once the VAT registration has ended. */
    charges_vat?: boolean;
    /** Surfaced so the wizard can say WHY no VAT is offered rather than looking
     *  broken on a franchise-regime entity. */
    vat_regime: string | null;
    priced_on: string;
  };
};

/** The sheet a price is put INTO — its currency and its one rate to XAF. */
export type SheetFx = { currency: string; exchangeRateToXaf: number };

/** From the file's service, or (ENG-04, no file yet) the request's. */
export const suggestCostingLines = (
  dossierId: string | null,
  tier: "BASIC" | "ADVANCED" | "FULL" = "FULL",
  sheet?: SheetFx,
  quoteRequestId?: string | null,
) =>
  tenant<CostingSuggestion>(
    `/costings/suggest${qs({
      dossier_id: dossierId || undefined,
      quote_request_id: dossierId ? undefined : quoteRequestId || undefined,
      tier,
      currency: sheet?.currency,
      exchange_rate_to_xaf: sheet?.exchangeRateToXaf,
    })}`,
  );

/** The rate a sheet in `currency` defaults to, from Currencies & FX. */
export type CostingFxRate = {
  currency: string;
  rate_to_xaf: number | null;
  as_of_date: string | null;
  source: string | null;
  found: boolean;
  /** A treaty parity (EUR → XAF 655.957): shown read-only, never typed. */
  fixed?: boolean;
  authority?: string | null;
};
export const costingFxRate = (currency: string) =>
  tenant<CostingFxRate>(`/costings/fx-rate${qs({ currency })}`);

/** One hand-picked line, priced by the same cascade Suggest uses (the file's
 *  carrier → the item's standard rate). Before this, "+ Add a line" arrived at
 *  0 even when Expense rates had a price (meeting 5). */
export type PricedLine = Pick<
  SuggestedLine,
  | "unit_cost" | "currency" | "price_source" | "price_note" | "expense_rate_id" | "effective_from"
  | "rate_scope" | "source_unit_cost" | "source_currency" | "unit_cost_xaf"
> & { dictionary_item_id: string; container_type_ref_id: string | null };
export const priceCostingLine = (opts: {
  dictionaryItemId: string;
  dossierId?: string | null;
  containerTypeRefId?: string | null;
  sheet?: SheetFx;
}) =>
  tenant<PricedLine>(
    `/costings/price-line${qs({
      dictionary_item_id: opts.dictionaryItemId,
      dossier_id: opts.dossierId || undefined,
      container_type_ref_id: opts.containerTypeRefId || undefined,
      currency: opts.sheet?.currency,
      exchange_rate_to_xaf: opts.sheet?.exchangeRateToXaf,
    })}`,
  );

/** DRAFT-only, server-side. The screen has never called this; the worksheet
 *  in PR 2 does. */
export const updateCosting = (id: string, body: Partial<CostingInput>) =>
  tenant<Costing>(`/costings/${id}`, { method: "PATCH", body });
export const getCosting = (id: string, lang = langParam()) =>
  tenant<Costing>(`/costings/${id}${lang ? `?lang=${lang}` : ""}`);
export const createCosting = (body: CostingInput) =>
  tenant<Costing>("/costings", { method: "POST", body });
// The backend expects an ACTION verb under `to` (not a status under `status`):
// SUBMIT_APPROVAL → SUBMITTED_FOR_APPROVAL (into the approval chain),
// APPROVE → APPROVED_LOCKED, REJECT → REJECTED. SUBMIT_VALIDATION does the same
// as SUBMIT_APPROVAL since the validation step was retired (E2E-02).
export type CostingAction =
  "SUBMIT_VALIDATION" | "SUBMIT_APPROVAL" | "APPROVE" | "REJECT";
/** `proof` — the signer's fingerprint / face (useSigningProof); required to
 *  approve. Submitting is a hand-off and needs none. `reason` is required to
 *  reject: the costing goes back to its author, who reads it. */
export const setCostingStatus = (id: string, to: CostingAction, { proof, reason }: { proof?: SigningProof | null; reason?: string } = {}) =>
  tenant<Costing>(`/costings/${id}/status`, { method: "POST", body: { to, ...(proof ? { proof } : {}), ...(reason ? { reason } : {}) } });

/**
 * The unlock loop (10718) — the way out of APPROVED_LOCKED.
 *
 * A separate endpoint from `/status`, not a fifth `to` value: `setStatus`
 * refuses every transition out of a locked status by design, and unlock works
 * around that guard rather than through it.
 *
 * `reason` is required for REQUEST_UNLOCK and ignored for the two decisions.
 *
 * No invoice status blocks it (12766). A costing is a BUDGET, and what the
 * client was billed says nothing about whether what the file cost us is still
 * correctly stated — a carrier detention charge arriving a week after the
 * invoice has to land on the file's budget before it can be paid and re-billed.
 */
export type UnlockAction = "REQUEST_UNLOCK" | "UNLOCK" | "DENY_UNLOCK";
export const unlockCosting = (
  id: string,
  action: UnlockAction,
  reason?: string,
) =>
  tenant<Costing>(`/costings/${id}/unlock`, {
    method: "POST",
    body: reason ? { action, reason } : { action },
  });

/* ── Cost tracking(/cost-tracking) — actuals per dossier ── */
/** Where a recorded cost comes from: the charge it paid for, the supplier's
 *  invoice that brought it, or the paper a person named. `cost-words` says it. */
export type CostOrigin = {
  category?: string | null;
  dictionary_item_id?: string | null;
  item_code?: string | null;
  item_label_en?: string | null;
  item_label_fr?: string | null;
  supplier_invoice_id?: string | null;
  bill_number?: string | null;
  supplier_name?: string | null;
  document_ref?: string | null;
};
export type CostEntry = CostOrigin & {
  cost_entry_id?: string;
  dossier_id: string;
  /** In francs; below zero when it takes an earlier cost back. */
  amount: number;
  spent_on?: string | null;
  created_at?: string;
};
export type CostEntryInput = {
  dossier_id: string;
  dictionary_item_id?: string;
  /** What the company really paid: with the supplier's VAT for a charge paid for
   *  the client, before VAT for one of our own. */
  amount: number;
  category?: string;
  /** Analytic only since 15530: recording a cost posts nothing to the ledger.
   *  The money leaves, and is posted, through a payment request. */
  entry_date: string;
};
export const costEntriesByDossier = (dossierId: string) =>
  tenant<CostEntry[]>(`/cost-tracking/dossier/${dossierId}`);
/** One row of the portfolio sheet — a dossier with its budget, actual and coverage. */
export type CostPortfolioRow = {
  dossier_id: string;
  ref?: string | null;
  dossier_status?: string | null;
  bl_mawb?: string | null;
  eta?: string | null;
  ata?: string | null;
  pol?: string | null;
  pod?: string | null;
  client_name?: string | null;
  service_type?: string | null;
  budget: number;
  actual: number;
  variance: number;
  variance_percent: number | null;
  over_budget: boolean;
  advance_received: number;
  advance_applied: number;
  balance: number;
  coverage_percent: number | null;
  money: FileMoneyFigures;
};
/** In francs. With no approved costing there is no budget, so `budget` and `left` are null. */
export type FileMoneyFigures = {
  budget: number | null;
  paid_out: number;
  spent: number;
  left: number | null;
  over_budget: boolean;
};
/** One line of the budget, in the currency of the costing. */
export type FileMoneyLine = Pick<
  ReconLine,
  "costing_line_id" | "line_no" | "label" | "item_label_en" | "item_label_fr" | "container_type_code" | "container_type_en" | "container_type_fr" | "is_disbursement" | "document_count"
> & { budget: number; paid_out: number; spent: number; left: number };
export type FileMoney = {
  dossier_id: string;
  ref: string | null;
  client_name: string | null;
  currency: string;
  totals: FileMoneyFigures;
  /** Money on no budget line, in francs. */
  outside: { paid_out: number; spent: number };
  received: number;
  applied: number;
  lines: FileMoneyLine[];
};
/** What a file may cost, what was paid out, spent and is left, line by line (CST-26). */
export const fileMoney = (dossierId: string) =>
  tenant<FileMoney>(`/cost-tracking/dossier/${dossierId}/money`);
export type CostPortfolioKpis = {
  files_tracked: number;
  over_budget: number;
  total_budget: number;
  total_actual: number;
  total_variance: number;
  total_advance_received: number;
  total_balance: number;
  overall_coverage_percent: number | null;
  money: { budget: number; paid_out: number; spent: number; left: number; over_budget: number };
};
/** The figures of the portfolio-wide sheet (`/cost-tracking/portfolio`), over every file. */
export const costPortfolioKpis = () =>
  tenant<CostPortfolioKpis>("/cost-tracking/kpis");

export const recordCostEntry = (body: CostEntryInput) =>
  tenant<CostEntry>("/cost-tracking", { method: "POST", body });

/* ── §3.4 — master-ledger matrix, bulk entry, advances ─────────────── */
/** One column of the matrix: derived from the dictionary items that carry
 *  spend, never a fixed list (the legacy hardcoded 15 in PHP). */
export type MatrixItem = {
  dictionary_item_id: string | null;
  code: string;
  label: string;
};
export type MatrixRow = {
  dossier_id: string;
  ref?: string;
  client_name?: string | null;
  budget: number;
  actual: number;
  advance_received: number;
  balance: number;
  over_budget?: boolean;
  /** dictionary_item_id (or "OTHER") → actual spend for that item. */
  cells: Record<string, number>;
  total_spend: number;
  total_balance: number;
};
export const costMatrix = () =>
  tenant<{ items: MatrixItem[]; rows: MatrixRow[] }>("/cost-tracking/matrix");

export type BulkCostLine = {
  dictionary_item_id?: string | null;
  category?: string | null;
  amount: number;
};
/** The whole sheet in one transaction — never 15 round trips. */
export const bulkRecordCosts = (body: {
  dossier_id: string;
  entry_date: string;
  source_doc_ref: string;
  lines: BulkCostLine[];
}) =>
  tenant<{ recorded: number }>("/cost-tracking/bulk", {
    method: "POST",
    body,
  });

/** Advances are per FILE (owner-decided); allocation to an item is optional. */
export type AdvanceAllocation = {
  advance_allocation_id: string;
  dictionary_item_id: string;
  item_code?: string | null;
  item_label?: string | null;
  amount: number;
  note?: string | null;
};
export type DossierAdvance = {
  advance_id: string;
  amount: number;
  received_on?: string;
  applied_amount: number;
  allocations: AdvanceAllocation[];
};
export const dossierAdvances = (dossierId: string) =>
  tenant<DossierAdvance[]>(`/cost-tracking/dossier/${dossierId}/advances`);
export const allocateAdvance = (
  advanceId: string,
  body: { dictionary_item_id: string; amount: number; note?: string | null },
) =>
  tenant<AdvanceAllocation>(`/cost-tracking/advances/${advanceId}/allocations`, {
    method: "POST",
    body,
  });
export const removeAdvanceAllocation = (allocationId: string) =>
  tenant<AdvanceAllocation>(`/cost-tracking/allocations/${allocationId}`, {
    method: "DELETE",
  });

/* ── Budget Reconciliation (/costing/reconciliations) — MOD-76 ────────────
 *
 * ONE reconciliation per operations file, for ever (owner decision Q6). It does
 * not close; it settles, and re-opens when the costing is amended or more cash
 * goes out. Every amount is TTC (Q4) — the question is a CASH question: "we
 * disbursed 119 250, is that what you spent?"
 *
 * The grid is PROJECTED from the file's approved costing lines, so a line the
 * costing gained five minutes ago is already here and a line nobody has touched
 * still renders. There is no draft-it step and no create call. */

/** One budget line. `budget_ttc`, `committed` and `disbursed` are derived from
 *  the costing and the cash requests; only `actual_ttc`, `spent_on`,
 *  `variance_reason` and `returned_amount` are ever typed by a person. */
export type ReconLine = {
  costing_line_id: string;
  /** Null until somebody has typed something against this line — the row is
   *  created on first edit, so the grid is wider than the stored table. */
  line_id: string | null;
  line_no: number;
  label: string;
  item_code?: string | null;
  item_label_en?: string | null;
  item_label_fr?: string | null;
  container_type_code?: string | null;
  container_type_en?: string | null;
  container_type_fr?: string | null;
  dictionary_item_id?: string | null;
  is_disbursement: boolean;
  qty: number;
  unit_cost: number;
  net: number;
  vat: number;
  budget_ttc: number;
  committed: number;
  pending: number;
  disbursed: number;
  /** The part of it a person took as a cash advance, and answers for. */
  advanced?: number;
  /** The part of the actual a supplier's bill, or another recorded cost, holds:
   *  the file's cash did not pay for it. */
  recorded_ttc?: number;
  actual_ttc: number;
  /** DERIVED = nobody has looked; the grid is showing what was disbursed as a
   *  hypothesis. CONFIRMED = a person agreed with it. OVERRIDDEN = replaced. */
  actual_source: "DERIVED" | "CONFIRMED" | "OVERRIDDEN";
  spent_on?: string | null;
  /** Positive = under budget. Negative is the overspend needing a reason. */
  variance: number;
  variance_reason?: string | null;
  /** Shared by every line one reason was applied to at once (Q12). */
  reason_group_id?: string | null;
  returned_amount: number;
  /** Disbursed − actual − returned: what the holder still has to account for. */
  outstanding: number;
  justification_required: boolean;
  document_count: number;
  funded: boolean;
  over_budget: boolean;
  reason_required: boolean;
  reason_missing: boolean;
  proof_missing: boolean;
  documents?: ReconDocument[];
  updated_at?: string | null;
  updated_by?: string | null;
};

/** Proof that a budget line was spent as claimed. MANY per line (Q8): the first
 *  demurrage invoice covers one day, the second covers two, and both belong. */
export type ReconDocument = {
  recon_document_id: string;
  line_id: string;
  doc_id: string;
  costing_line_id: string;
  /** The file's own name, when it was uploaded from a device. */
  original_name?: string | null;
  note?: string | null;
  /** What to call it, as the statement and its Excel do. Never a name of the machine. */
  name?: { en: string; fr: string } | null;
  /** What it proves of the line, in the sheet's currency. Null when nobody typed it. */
  amount?: number | string | null;
  /** A supplier's invoice, and not a receipt: whose, its number, its date and the VAT it shows for the line. */
  supplier_id?: string | null;
  supplier_name?: string | null;
  supplier_ref?: string | null;
  invoice_date?: string | null;
  vat_amount?: number | string | null;
  doc_type?: string | null;
  doc_status?: string | null;
  uploaded_by?: string | null;
  uploaded_by_name?: string | null;
  uploaded_at?: string;
};

/** What was spent and no entry carries: beyond the cash somebody took, and what no payment covers. */
export type NotInBooks = { spent_above_cash?: number; spent_unpaid?: number };

export type ReconTotals = {
  budget_ttc: number;
  committed: number;
  disbursed: number;
  actual_ttc: number;
  returned: number;
  outstanding: number;
} & NotInBooks & {
  variance: number;
  lines: number;
  lines_over_budget: number;
  reasons_missing: number;
  proofs_missing: number;
  /** Lines the books have no day for. */
  days_missing?: number;
  /** The one HT figure in the module — service costs, débours excluded,
   *  derived at read. A management indicator, not the number that settles. */
  actual_ht: number;
  margin_ht: number | null;
};

/** Three verdicts, because they come apart: a file executed well against a
 *  budget that was quoted too cheap is within budget AND a loss. */
export type ReconGrades = {
  execution: { key: string; label: string; percent: number | null };
  accountability: { key: string; label: string; amount: number };
  /** "Did the file make money?" Null when the reader's role hides margins. */
  margin: { key: string; label: string; percent: number | null } | null;
};

export type ReconBlocker = {
  /** Null for what the whole sheet lacks (RECEIPT). */
  costing_line_id: string | null;
  label: string | null;
  kind: "REASON" | "PROOF" | "DAY" | "RECEIPT" | "BOOKS";
  detail: string;
};

/** A payment request the sheet accounts for less of than the books already hold, and the lines that were lowered. */
export type ReconUnderBooks = {
  cash_request_id: string;
  cash_request_ref: string | null;
  justified: number;
  accounted: number;
  missing: number;
  costing_line_ids: string[];
};

export type ReconStatus = "OPEN" | "SUBMITTED" | "SETTLED";

/**
 * One row of the "Unaccounted spend" tray (guide §8.1, owner decision B).
 *
 * A cost posted on the file that the approved costing does not carry. The amount
 * is in francs, as every recorded cost is, and SIGNED: one that takes an earlier
 * cost back reads below zero.
 */
export type ReconUnaccounted = CostOrigin & {
  cost_entry_id: string;
  amount: number;
  spent_on?: string | null;
  created_at: string;
};

/** The tray row's journal link, fetched lazily when a row is expanded. */
export type ReconUnaccountedDetail = ReconUnaccounted & {
  journal: {
    entry_id: string;
    entry_date?: string | null;
    description?: string | null;
    status?: string | null;
  } | null;
};

export type ReconSheet = {
  dossier_id: string;
  reconciliation_id: string | null;
  status: ReconStatus;
  revision?: number;
  currency?: string;
  exchange_rate_to_xaf?: number;
  costing?: {
    costing_id: string;
    doc_number?: string | null;
    status: string;
    currency?: string;
  } | null;
  /** False when the file has no APPROVED_LOCKED costing — there is no budget to
   *  reconcile against, and `blocked_reason` says so in words. */
  can_reconcile: boolean;
  blocked_reason: string | null;
  /** No cash was given and no cost recorded on the file, and nobody started the sheet: it is read, not written. */
  nothing_paid?: boolean;
  lines: ReconLine[];
  documents?: ReconDocument[];
  settlements?: Array<{
    settlement_id: string; revision: number;
    budget_ttc: number; disbursed_ttc: number; actual_ttc: number; returned_ttc: number;
    settled_at?: string; settled_by?: string | null;
  }>;
  /** §8.1 (owner decision B): spend the approved costing does not carry.
   *  Submission is blocked until the list is empty. */
  unaccounted?: ReconUnaccounted[];
  /** Cash was spent, and no document on the sheet shows it. */
  receipt_missing?: boolean;
  /** Settled before for more than the sheet now says: it cannot go to Finance until it accounts for it. */
  under_books?: ReconUnderBooks[];
  /** How far over its budget a line may go without a reason, in the currency of the sheet. */
  allowance: { amount: number };
  blockers?: ReconBlocker[];
  totals: ReconTotals;
  grades: ReconGrades;
  submitted_by?: string | null;
  submitted_at?: string | null;
  settled_by?: string | null;
  settled_at?: string | null;
  returned_total?: number;
  reject_reason?: string | null;
  reopened_reason?: string | null;
};

/** Receipts a person owes — "Cash to account for". */
export type ReceiptsOwed = {
  count: number;
  /** In francs, as each item is: one person may hold cash in several currencies. */
  total_ttc: number;
  items: Array<{
    dossier_id: string;
    dossier_ref: string;
    costing_line_id: string;
    line_label: string;
    owed_by: string;
    owed_by_name?: string | null;
    reconciliation_id?: string | null;
    claimed_ttc: number;
  }>;
};

const RECON = "/costing/reconciliations";

export const getReconciliation = (dossierId: string) =>
  tenant<ReconSheet>(`${RECON}/${encodeURIComponent(dossierId)}`);

/** Record what was actually spent against one budget line. An omitted field is
 *  left alone; an explicit null clears it. */
export const patchReconLine = (
  dossierId: string,
  costingLineId: string,
  body: {
    actual_ttc?: number;
    spent_on?: string | null;
    variance_reason?: string | null;
    returned_amount?: number;
  },
) =>
  tenant<ReconSheet>(`${RECON}/${dossierId}/lines/${costingLineId}`, {
    method: "PATCH",
    body,
  });

/** One reason, several lines — a customs delay moves demurrage, port storage
 *  and yard occupancy together, and that is one sentence typed once (Q12). */
export const applyReconReason = (
  dossierId: string,
  reason: string,
  costingLineIds: string[],
) =>
  tenant<ReconSheet>(`${RECON}/${dossierId}/reasons`, {
    method: "POST",
    body: { reason, costing_line_ids: costingLineIds },
  });

/** One day for every line that cost something. */
export const setReconDay = (dossierId: string, day: string) =>
  tenant<ReconSheet>(`${RECON}/${dossierId}/day`, { method: "POST", body: { spent_on: day } });

/** How far over its budget a line may go before it needs a reason, in francs: the company's own rule. */
type ReconciliationRules = { overspend_allowance_amount?: number } & Record<string, unknown>;
export const getReconciliationRules = () => tenant<{ value?: ReconciliationRules } | null>("/settings/finance/reconciliation");
export const putReconciliationRules = (value: ReconciliationRules) =>
  tenant<unknown>("/settings/finance/reconciliation", { method: "PUT", body: { value } });

export type ProofInvoice = { supplier_id: string; supplier_ref: string; invoice_date?: string | null; vat_amount?: number | null };
/** A supplier's invoice typed in Payables for a line already paid for, on its way to that line (INV-61). */
export type InvoiceToAttach = {
  costing_line_id: string;
  supplier: { id: string; name: string };
  supplier_ref: string;
  invoice_date: string;
  amount: string;
  vat: string;
};
export const attachReconDocument = (
  dossierId: string,
  costingLineId: string,
  docId: string,
  note?: string,
  /** What this document proves of the line, in the sheet's currency. */
  amount?: number | null,
  invoice?: ProofInvoice,
) =>
  tenant<ReconSheet>(`${RECON}/${dossierId}/lines/${costingLineId}/documents`, {
    method: "POST",
    body: { doc_id: docId, note, amount, ...(invoice ? { invoice } : {}) },
  });

export const detachReconDocument = (
  dossierId: string,
  costingLineId: string,
  docId: string,
) =>
  tenant<ReconSheet>(`${RECON}/${dossierId}/lines/${costingLineId}/documents/${docId}`, {
    method: "DELETE",
  });

export const submitReconciliation = (dossierId: string, note?: string) =>
  tenant<ReconSheet>(`${RECON}/${dossierId}/submit`, { method: "POST", body: { note } });

/** §8.1 (owner decision B): one tray row's journal link — the lazy read, hit
 *  when the row is expanded, never by the sheet itself. */
export const getReconUnaccounted = (dossierId: string, costEntryId: string) =>
  tenant<ReconUnaccountedDetail>(`${RECON}/${encodeURIComponent(dossierId)}/unaccounted/${costEntryId}`);

/** Map an unaccounted spend entry to a budget line: the fix that clears the
 *  tray. Returns the whole sheet — grid and tray together. */
export const mapReconUnaccounted = (dossierId: string, costEntryId: string, costingLineId: string) =>
  tenant<ReconSheet>(`${RECON}/${encodeURIComponent(dossierId)}/unaccounted/${costEntryId}/map`, {
    method: "POST",
    body: { costing_line_id: costingLineId },
  });

export const rejectReconciliation = (dossierId: string, reason: string) =>
  tenant<ReconSheet>(`${RECON}/${dossierId}/reject`, { method: "POST", body: { reason } });

/**
 * Finance settles: records what came back to the vault, stamps the file and
 * signs its statement. `proof` is their confirmation, once the server asks
 * (`sendSigning`).
 */
export const settleReconciliation = (
  dossierId: string,
  returned?: Record<string, number>,
  proof?: SigningProof,
) =>
  tenant<ReconSheet>(`${RECON}/${dossierId}/settle`, { method: "POST", body: { returned, proof } });

/** Who would still have cash to account for once the file is settled. */
export type SettlementPreview = {
  currency: string;
  /** By payment request and by person: it stays open on their cash advance. */
  held: Array<{
    cash_request_id: string;
    cash_request_ref: string | null;
    holder_user_id: string;
    holder_name: string | null;
    amount: number;
  }>;
  /** Paid without a cash advance: nobody is held to it. */
  unheld: number;
} & NotInBooks;

/** The same answer the settlement would leave behind. Nothing is written. */
export const previewSettlement = (dossierId: string, returned: Record<string, number>) =>
  tenant<SettlementPreview>(`${RECON}/${dossierId}/settle/preview`, { method: "POST", body: { returned } });

export const myReceiptsOwed = () => tenant<ReceiptsOwed>(`${RECON}/owed`);
export const allReceiptsOwed = () => tenant<ReceiptsOwed>(`${RECON}/owed/all`);

/* ══════════════════ The picture & the statement (PR 3) ══════════════════ */

/** One day's net spend against the approved costing (TTC, per the line VAT
 *  ratio). `day` is ISO — dd/mm/yyyy is the screen's job. */
export type ReconTimelineDay = { day: string; actual_ttc: number };

export type ReconTimeline = {
  days: ReconTimelineDay[];
  budget_ttc: number;
  currency: string;
  grades: ReconGrades | null;
};

/** Spend across the life of the file — the Full view's third chart (§6.2).
 *  A separate GET from the sheet: the drawer asks for it when it opens. */
export const getReconTimeline = (dossierId: string) =>
  tenant<ReconTimeline>(`${RECON}/${encodeURIComponent(dossierId)}/timeline`);

/* ── Variance over time: every settled file at once ── */

/** The sums over a set of files. `files` is how many they are based on. */
export type VarianceTotals = {
  files: number;
  quoted: number;
  budget: number;
  actual: number;
  /** Quoted less budget: what the price promised. */
  planned_margin: number;
  planned_margin_percent: number | null;
  /** Quoted less spent: what the files earned. */
  actual_margin: number;
  actual_margin_percent: number | null;
  /** Spent less budget. Negative when the work cost less than planned. */
  overspend: number;
};
export type VarianceMonth = VarianceTotals & { month: string };
/** `key` null is the files with no service (or client) recorded. */
export type VarianceGroup = VarianceTotals & {
  key: string | null;
  name_en: string | null;
  name_fr: string | null;
};
/** PRICE sold below its budget · SPEND cost more than its budget · BOTH. */
export type VarianceCause = "PRICE" | "SPEND" | "BOTH";
export type VarianceFile = {
  dossier_id: string;
  ref: string;
  title: string | null;
  client_name: string | null;
  service_en: string | null;
  service_fr: string | null;
  settled_at: string;
  quoted: number;
  budget: number;
  actual: number;
  planned_margin: number;
  actual_margin: number;
  actual_margin_percent: number | null;
  overspend: number;
  cause: VarianceCause | null;
};
export type VarianceReport = {
  currency: string;
  months: number;
  /** Every settled file in the window, compared or not. */
  settled: number;
  /** Settled files with nothing to compare, and why. */
  left_out: { no_quotation: number; no_rate: number; no_costing: number };
  totals: VarianceTotals;
  by_month: VarianceMonth[];
  by_service: VarianceGroup[];
  by_client: VarianceGroup[];
  losses_total: number;
  losses: VarianceFile[];
};

export const getVarianceOverTime = (months: number) =>
  tenant<VarianceReport>(`${RECON}/variance?months=${months}`);

export type ReconSendResult = {
  doc_id: string;
  message_id: string;
  target: "channel" | "direct";
  group: { group_id: string; kind?: string; name?: string | null };
};

const statementPath = (dossierId: string, format: "pdf" | "xlsx") => `/costing/reconciliations/${encodeURIComponent(dossierId)}/statement?format=${format}`;
/** The statement as it prints (Q19). `export` grant, enforced server-side. */
export const fetchReconStatement = (dossierId: string, signal?: AbortSignal) => tenantBlob(statementPath(dossierId, "pdf"), signal);
/** The same figures, in Excel. */
export const downloadReconStatement = (dossierId: string, filename: string) => tenantDownload(statementPath(dossierId, "xlsx"), filename);

/** Post the statement into the file's Smart Comms conversation — the dossier
 *  thread by default, a DIRECT message when a person is picked. The
 *  attachment is a vault ID, never bytes (Q19-C). */
export const sendReconStatement = (
  dossierId: string,
  body: { target: "channel" | "direct"; user_id?: string; note?: string },
) =>
  tenant<ReconSendResult>(`${RECON}/${encodeURIComponent(dossierId)}/statement/send`, {
    method: "POST",
    body,
  });

/* ── The budget a costing authorises (/costings/:id/budget) ── */

/**
 * One budget line and what is left of it (12771).
 *
 * `remaining` MAY BE NEGATIVE: a costing line amended below what is already
 * committed reads over-consumed rather than clamping at zero, because the clamp
 * would hide the one row somebody has to act on.
 *
 * `disbursed` is APPORTIONED — instalments are paid against the request, not
 * its lines — so it is a display figure and nothing is gated on it.
 */
export type BudgetLine = {
  costing_line_id: string;
  line_no: number;
  label: string;
  item_code?: string | null;
  dictionary_item_id?: string | null;
  container_type_code?: string | null;
  container_type_en?: string | null;
  container_type_fr?: string | null;
  is_disbursement?: boolean;
  qty: number;
  unit_cost: number;
  net: number;
  /** The supplier's VAT, and what of it we recover. */
  vat: number;
  recoverable_vat?: number;
  /** What the line costs, and the cash it takes: `cost` plus the VAT we recover. */
  cost?: number;
  budget: number;
  committed: number;
  pending: number;
  disbursed: number;
  remaining: number;
  over_committed: boolean;
};

export type CostingBudget = {
  costing_id: string;
  doc_number?: string | null;
  dossier_id?: string | null;
  status: string;
  revision: number;
  currency: string;
  exchange_rate_to_xaf: number;
  /** APPROVED_LOCKED. The gate a cash request applies, answered here so the
   *  screen can explain itself before the user meets a 403. */
  can_fund: boolean;
  lines: BudgetLine[];
  totals: {
    cost?: number;
    recoverable_vat?: number;
    budget: number;
    committed: number;
    pending: number;
    disbursed: number;
    remaining: number;
    over_committed_lines: number;
  };
};

/**
 * The budget ledger for one costing.
 *
 * `for_cash_request` leaves THAT request out of every total — the difference
 * between "how much was available to me" and "how much is left now". Without
 * it an approved request is measured against a balance it is itself inside.
 */
/* ── The costing gate (12774) ──────────────────────────────────────────────
 *
 * Everything the cash-request dialog needs to answer "can this file be funded,
 * and if not, who is holding it up?" — in ONE call made the moment a file is
 * picked. Three round trips to paint a status line is how a dialog comes to
 * feel slow.
 */
export type CostingGate = {
  dossier_id: string;
  /** `null` when the file has no costing at all — a real answer, not an error. */
  costing: {
    costing_id: string;
    doc_number: string | null;
    status: string;
    /** When an approver sent it back, until it is submitted again. */
    sent_back_at?: string | null;
    status_words: { fr: string; en: string };
    total_ttc: number | null;
    currency: string | null;
  } | null;
  can_fund?: boolean;
  /** The sheet is a DRAFT with nobody named to validate it; submitting refuses
   *  without one, so the screen asks first rather than showing a button that
   *  fails. */
  needs_validator?: boolean;
  stage?: "VALIDATION" | "APPROVAL" | null;
  awaiting?: {
    user_id: string | null;
    name: string | null;
    role_id: string | null;
    role_name: string | null;
  } | null;
  nudges_used?: number;
  nudges_remaining?: number;
  nudge_limit?: number;
};
export const costingGate = (dossierId: string) =>
  tenant<CostingGate>(`/costings/gate?dossier_id=${encodeURIComponent(dossierId)}`);

/** What a reminder send answers with — including what is left of today's quota. */
export type NudgeResult = {
  sent: number;
  stage: "VALIDATION" | "APPROVAL";
  nudges_used: number;
  nudges_remaining: number;
  nudge_limit: number;
};
/** Chase whoever is holding a pending costing. Three a day (12774); the server
 *  answers 429 rather than silently doing nothing. */
export const nudgeCosting = (id: string) =>
  tenant<NudgeResult>(`/costings/${id}/nudge`, { method: "POST", body: {} });

export const getCostingBudget = (costingId: string, forCashRequest?: string) =>
  tenant<CostingBudget>(
    `/costings/${costingId}/budget${forCashRequest ? `?for_cash_request=${forCashRequest}` : ""}`,
  );

/* ── Cash requests(/cash-requests) ── */
export type CashLine = {
  /** 12771 — round-tripped so an edit is unambiguous even when the label and
   *  the amount both change. Absent means a new line. */
  cash_request_line_id?: string;
  /** 12771 — the BUDGET LINE this claim draws down. Required on every line of
   *  an OPS request before it can be submitted: no money leaves without a
   *  costing. NULL on an overhead request, which has no operations file. */
  costing_line_id?: string | null;
  dictionary_item_id?: string | null;
  label?: string;
  /** 12771 — the legacy line shape, back. `budget_amount` alone still works
   *  and is read as 1 × that amount. */
  qty?: number;
  unit_cost?: number;
  budget_amount?: number;
  spent_amount?: number;
  /** Set only by CLOSE_BALANCE: this line's share of what was actually paid. */
  settled_amount?: number | null;
  is_disbursement?: boolean;
  source?: "IMPORTED" | "MANUAL";
  /** §3.5 — legacy per-line VAT % and "Just. Req?" (10746). */
  vat_percent?: number | null;
  justification_required?: boolean;
  /** 15530: the account a direct payment debits for this line (§2.2). */
  settle_account?: string | null;
  /** The receipt for what this line spent (a vault document). */
  proof_vault_id?: string | null;
};
export type DisbursementMethod = "CASH" | "BANK" | "CHEQUE" | "MOMO";
export type CashRequestStatus =
  | "DRAFT" | "SUBMITTED" | "VALIDATED" | "APPROVED"
  | "PARTIALLY_DISBURSED" | "DISBURSED" | "CLOSED_SHORT"
  | "JUSTIFIED" | "REJECTED";

export type CashRequest = {
  cash_request_id: string;
  /** Somebody else's to do: pay what this reader approved, approve what they asked for. */
  barred?: "PAY" | "APPROVE" | null;
  /** 15570: the requester submitted what they spent, for Finance to check.
   *  Nothing posts until Finance confirms; cleared when Finance sends it back. */
  justification_submitted_at?: string | null;
  justification_submitted_by?: string | null;
  justification_returned_at?: string | null;
  justification_return_reason?: string | null;
  /** The cash advance this request was paid out as, if it was one. */
  regie_advance_id?: string | null;
  ref?: string | null;
  /** Given at the final approval (owner, 31/12/2026); `requestName` says what it is called before. */
  doc_number?: string | null;
  dossier_id?: string | null;
  dossier_ref?: string | null;
  costing_id?: string | null;
  status: string;
  total_budget?: number | null;
  /** Σ of the payment rows (10719). Derived server-side, never set by hand. */
  disbursed_amount?: number | null;
  amount?: number | null;
  beneficiary?: string | null;
  category?: string | null;
  cost_center?: string | null;
  overhead_justification?: string | null;
  remarks?: string | null;
  /** §3.5 — how the money leaves (10746); details are method-specific. */
  disbursement_method?: DisbursementMethod | null;
  disbursement_details?: Record<string, string> | null;
  /** §3.5 — the voucher footer, derived server-side on GET /:id. */
  totals?: { subtotal: number; vat_total: number; total_payable: number };
  /** 12771 — the money unit. An OPS request inherits the costing's. */
  currency?: string | null;
  exchange_rate_to_xaf?: number | null;
  amount_xaf?: number | null;
  /** 12771 — attribution the row never carried. */
  approved_at?: string | null;
  rejected_at?: string | null;
  rejection_reason?: string | null;
  over_budget_reason?: string | null;
  settled_at?: string | null;
  settlement_reason?: string | null;
  costing_revision?: number | null;
  /** 15530: what asked for this money, and whether it is a cash advance. */
  source_kind?: string | null;
  source_id?: string | null;
  is_cash_advance?: boolean;
  treasury_account_id?: string | null;
  paid_after_the_fact?: boolean;
  /** The day it has to be paid by, read from what asked for it: a bill's due date, a loan instalment's (BIL-09). */
  due_on?: string | null;
  created_at?: string;
  /**
   * The step of its approval chain that waits: the answer goes to that step
   * (INV-42). Null with no chain: it is validated and approved on the request.
   */
  approval?: PendingApproval | null;
};

/**
 * What a validator and an approver read before they act (12771, owner Q20).
 *
 * Finance validates against the budget, so "is this file budgeted for, and is
 * this request inside it?" has to be answerable on the screen the decision is
 * taken on. Null on an overhead request, which has no costing — and null if the
 * ledger could not be read, because an unreadable budget must not make the
 * request unreadable.
 */
export type BudgetControl = {
  costing_id: string | null;
  costing_doc_number: string | null;
  costing_status: string | null;
  can_fund?: boolean;
  currency?: string;
  budget_total: number;
  committed_elsewhere: number;
  /** Already on a supplier's invoice in Payables, so not left to ask for here. */
  invoiced?: { costing_line_id: string; label: string | null; bill: string; supplier_invoice_id: string; amount: number }[];
  remaining_before: number;
  claimed_here: number;
  remaining_after: number;
  unbudgeted_line_count: number;
  breaches: {
    costing_line_id: string;
    label: string | null;
    claim: number;
    remaining: number;
    excess: number;
  }[];
  is_over_budget: boolean;
};

/** One instalment. The receipt is per tranche: each is handed over separately. */
export type CashPayment = {
  cash_request_payment_id: string;
  amount: number;
  paid_on: string;
  memo?: string | null;
  regie_advance_id?: string | null;
  treasury_account_id?: string | null;
  /** The account it left, and what left it, in that account's currency. */
  account_label?: string | null;
  account_currency?: string | null;
  account_amount?: number | null;
  /** Who the money was handed to: in the app, only they say it was received. */
  receiver_user_id?: string | null;
  receiver_name?: string | null;
  received_by?: string | null;
  received_at?: string | null;
  received_ack_kind?: "IN_APP" | "WET_SCAN" | null;
  created_at?: string;
};
export type CashRequestInput = {
  dossier_id?: string;
  costing_id?: string;
  requested_by?: string;
  beneficiary?: string;
  category?: "OPS" | "OVH";
  cost_center?: string;
  overhead_justification?: string;
  remarks?: string;
  disbursement_method?: DisbursementMethod;
  disbursement_details?: Record<string, string>;
  /** 12771 — an OPS request INHERITS the costing's currency; these are for an
   *  overhead request, which has no costing to inherit from. */
  currency?: string;
  exchange_rate_to_xaf?: number;
  /** TRX-31: set for money handed to a person who comes back with receipts. */
  is_cash_advance?: boolean;
  lines?: CashLine[];
};
export const createCashRequest = (body: CashRequestInput) =>
  tenant<CashRequest>("/cash-requests", { method: "POST", body });
/** Import the budget lines from the linked APPROVED_LOCKED costing (10720). */
export const importCostingLines = (id: string) =>
  tenant<CashRequestDetail>(`/cash-requests/${id}/import-costing`, {
    method: "POST",
    body: {},
  });
/**
 * Advance the request one step. 12771 adds two arguments and one destination:
 *
 *   `reason`             REQUIRED to reject — a rejection with no explanation
 *                        is the one thing the requester cannot act on.
 *   `over_budget_reason` REQUIRED to submit a claim over what the budget has
 *                        left. It may still not be APPROVED: the reason tells
 *                        the approver to go and amend the costing.
 *   `"DRAFT"`            reopens a rejected request, keeping its reference.
 */
export const transitionCashRequest = (
  id: string,
  to: "SUBMITTED" | "VALIDATED" | "APPROVED" | "REJECTED" | "DRAFT",
  extra: {
    entity_id?: string;
    date?: string;
    reason?: string;
    over_budget_reason?: string;
    /** Required to approve: the approver's fingerprint / face. */
    proof?: SigningProof;
  } = {},
) =>
  tenant<CashRequest>(`/cash-requests/${id}/transition`, {
    method: "POST",
    body: { to, ...extra },
  });

/** One cash request with its lines and payments. */
export const getCashRequest = (id: string) =>
  tenant<CashRequestDetail>(`/cash-requests/${id}`);

export type CashRequestDetail = CashRequest & {
  requested_by?: string | null;
  regie_advance_id?: string | null;
  amount?: number | null;
  lines?: CashLine[];
  payments?: CashPayment[];
  /** 12771 — the budgetary control block. Null for an overhead request. */
  budget_control?: BudgetControl | null;
  /** The reader may approve, and may pay: each is a right and the Signing Authority together. */
  may_sign?: boolean;
  may_pay?: boolean;
  /** The record this request pays, when a source raised it (TRX-30). */
  source?: { kind: string; id: string | null; label: string } | null;
};

/**
 * Disburse an APPROVED request, in full or as one instalment (10719).
 *
 * `amount` is optional and defaults server-side to the whole outstanding
 * balance. The PAYING ACCOUNT is required (TRX-01, TRX-32): it alone decides
 * the account credited, so a payment out of the cash box can no longer leave
 * the bank in the books. A cash advance issues its own advance per instalment
 * (Dr 581); any other request posts straight to the account it settles
 * (Transact restructure §2.2).
 */
export const disburseCashRequest = (
  id: string,
  body: {
    /** Omit to pay the whole outstanding balance (the common case). */
    amount?: number;
    /** What left the account, in its own currency, when the bank did not use the day's rate. */
    account_amount?: number;
    entity_id?: string;
    entry_date: string;
    treasury_account_id: string;
    holder_user_id?: string | null;
    memo?: string;
  },
) =>
  tenant<{
    cash_request: CashRequest;
    regie_advance_id: string | null;
    entry_id?: string | null;
    outstanding?: number;
    /** Set when the payment is dated before the books start: recorded, with no ledger entry (PAY-08). */
    not_posted?: { books_start: string } | null;
    warning?: { code: string; message: string } | null;
  }>(`/cash-requests/${id}/disburse`, { method: "POST", body });

/** A bank, cash box or Mobile Money account money can be paid from, with its ledger balance. */
export type PayingAccount = {
  treasury_account_id: string;
  label: string;
  kind: string;
  currency?: string | null;
  coa_code: string;
  balance: number;
  /** How far below zero its bank lets it go (Financing). */
  overdraft_limit?: number;
  float_limit?: number | null;
  is_primary?: boolean;
};
export const listPayingAccounts = () =>
  tenant<PayingAccount[]>("/cash-requests/paying-accounts");

/** What may raise a payment request from its own screen (TRX-33). */
export type PaymentSourceKind =
  | "SUPPLIER_INVOICE" | "PURCHASE_ORDER" | "PAYROLL" | "SALARY_ADVANCE" | "LOAN_REPAYMENT"
  | "TAX" | "CLIENT_REFUND" | "DEPOSIT_REFUND" | "ASSET_PURCHASE";

/**
 * One click from a source: raise (or reuse) the payment request for what it
 * still owes and submit it to Finance. The money leaves only when Finance
 * disburses it (BUILD_CONVENTIONS §1.1).
 */
export const requestPayment = (body: {
  source_kind: PaymentSourceKind;
  source_id: string;
  amount?: number;
  principal_part?: number;
  interest_part?: number;
}) =>
  tenant<CashRequest>("/cash-requests/from-source", { method: "POST", body });

/** A supplier invoice whose payment is asked for and not made yet: its newest request, and what nobody asked for (BIL-09). */
export type AskedBill = {
  source_id: string;
  cash_request_id: string;
  doc_number: string | null;
  status: string;
  left: number;
};
/** Every one of them, read once for a whole list of bills. */
export const ASKED_BILLS_PATH = "/cash-requests/asked-bills";

/** Finance may change whether a request is a cash advance until it is approved (TRX-31). */
export const setCashAdvance = (id: string, is_cash_advance: boolean) =>
  tenant<CashRequest>(`/cash-requests/${id}/cash-advance`, {
    method: "POST",
    body: { is_cash_advance },
  });

/**
 * Justify a DISBURSED request: record actual spend per line and RETIRE the
 * linked régie advance in the same transaction.
 *
 * Since Landing A this is the only thing that closes the advance. If the
 * remainder is still open the server refuses with ADVANCE_NOT_CLEARED — the
 * holder returns the unspent cash on the advance itself first.
 */
/**
 * Settle a part-paid request at what actually moved (12771, owner Q15).
 *
 * Releases the unpaid commitment back to the file's budget — without it a
 * request holds budget for ever against cash that will never move. A decision,
 * so the server demands a written reason.
 */
export const closeCashRequestBalance = (id: string, reason: string) =>
  tenant<CashRequest & { paid: number; released_to_budget: number }>(
    `/cash-requests/${id}/close-balance`,
    { method: "POST", body: { reason } },
  );

/**
 * The régie holder acknowledging that they took ONE instalment — the third
 * signature on the voucher (owner Q13).
 *
 * Per payment, not per request: each tranche is handed over separately, and the
 * legacy's single `disbursed_time` on the header is the shape that cannot say
 * who took the second one.
 */
export const acknowledgeCashReceipt = (
  id: string,
  paymentId: string,
  body: { ack_kind?: "IN_APP" | "WET_SCAN"; received_by?: string | null } = {},
) =>
  tenant<CashPayment>(`/cash-requests/${id}/payments/${paymentId}/receipt`, {
    method: "POST",
    body,
  });

/** Edit a DRAFT request. The route has existed since the module shipped and had
 *  no caller at all until the worksheet (12771). */
export const updateCashRequest = (
  id: string,
  body: Partial<CashRequestInput> & { lines?: CashLine[] },
) => tenant<CashRequestDetail>(`/cash-requests/${id}`, { method: "PATCH", body });

/** The KPI strip, over the same filter the page used — so "Approved: 3" means
 *  three matching requests, not three on this page. */
export const cashRequestKpis = (q = "") =>
  tenant<{
    total: number; draft: number; to_validate: number; to_approve: number;
    to_disburse: number; partially_disbursed: number; disbursed: number;
    justified: number; rejected: number;
    /** 15570: justifications waiting for Finance to check. */
    to_check?: number;
    /** Paid as a cash advance and not accounted for. */
    advances?: number;
    to_validate_xaf?: number; to_approve_xaf?: number;
    disbursed_total_xaf: number; outstanding_xaf: number;
    /** TRX-37: the Finance queue's three figures. */
    waiting_approval_xaf?: number; approved_not_paid_xaf?: number; paid_this_month_xaf?: number;
  }>(`/cash-requests/kpis${q ? `?q=${encodeURIComponent(q)}` : ""}`);

/** The Finance queue's stage tabs (TRX-37); `advances` still waits on receipts,
 *  and `to-check` (15570) holds justifications a requester submitted. */
export type CashRequestStage = "all" | "to-validate" | "to-approve" | "to-disburse" | "advances" | "to-check";
/** Every stage, so an address can name one (`?stage=to-disburse`). */
export const CASH_REQUEST_STAGES: CashRequestStage[] = ["all", "to-validate", "to-approve", "to-disburse", "advances", "to-check"];

/** 15570: Finance confirms a submitted justification, which posts it. The
 *  server refuses the requester, the submitter and the advance's holder. */
export const confirmCashRequestJustification = (id: string, body: { entry_date?: string } = {}) =>
  tenant<CashRequestDetail>(`/cash-requests/${id}/justification/confirm`, { method: "POST", body });

/** 15570: Finance sends a submitted justification back, with the reason. */
export const returnCashRequestJustification = (id: string, reason: string) =>
  tenant<CashRequest>(`/cash-requests/${id}/justification/return`, { method: "POST", body: { reason } });

export const justifyCashRequest = (
  id: string,
  body: { lines: CashLine[]; entity_id?: string; entry_date?: string },
) =>
  tenant<CashRequestDetail>(`/cash-requests/${id}/justify`, {
    method: "POST",
    body,
  });

/* ── Régie d'avance(/regie) ── */
export type Regie = {
  regie_advance_id: string;
  ref?: string | null;
  doc_number?: string | null;
  holder_user_id?: string | null;
  amount?: number | null;
  state?: string | null;
  status?: string | null;
  issued_on?: string | null;
  created_at?: string;
  /** Frozen onto the row at issue from `finance.regie.policy_window_days`, so a
   *  later change to the tenant default cannot retroactively age advances
   *  already in flight. Always read the ROW, never a constant. */
  policy_window_days?: number | null;
  currency?: string | null;
  exchange_rate_to_xaf?: number | null;
  justified_amount?: number | null;
  returned_amount?: number | null;
  /** 15570: what the holder declared and Finance has not yet checked. */
  pending_claims?: number | null;
  holder_name?: string | null;
  /** The payment request its cash was paid on, and that request's file. */
  cash_request_id?: string | null;
  request_number?: string | null;
  dossier_id?: string | null;
  dossier_ref?: string | null;
  /** What is not accounted for yet, and the days left to do it. */
  open_balance?: number;
  days_to_window?: number;
  is_aged?: boolean;
};

/** 15570: a receipt or returned cash the holder declared. PENDING posts
 *  nothing; Finance CONFIRMS it (the retirement posts) or RETURNS it. */
export type RegieClaim = {
  regie_claim_id: string;
  regie_advance_id: string;
  kind: "RECEIPT" | "CASH_RETURN";
  amount: number;
  dossier_id?: string | null;
  proof_vault_id?: string | null;
  treasury_account_id?: string | null;
  memo?: string | null;
  status: "PENDING" | "CONFIRMED" | "RETURNED";
  submitted_by: string;
  submitted_by_name?: string | null;
  submitted_at: string;
  decided_by?: string | null;
  decided_by_name?: string | null;
  decided_at?: string | null;
  decision_reason?: string | null;
};

export const confirmRegieClaim = (claimId: string, body: { entry_date?: string } = {}) =>
  tenant<RegieDetail>(`/regie/claims/${claimId}/confirm`, { method: "POST", body });
export const returnRegieClaim = (claimId: string, reason: string) =>
  tenant<RegieDetail>(`/regie/claims/${claimId}/return`, { method: "POST", body: { reason } });

/** One row of the retirement ledger — `regie_retirement` (10717). */
export type RegieRetirement = {
  regie_retirement_id: string;
  regie_advance_id: string;
  kind: RegieRetirementKind;
  dossier_id?: string | null;
  dossier_ref?: string | null;
  amount: number;
  proof_vault_id?: string | null;
  entry_id?: string | null;
  memo?: string | null;
  retired_on?: string | null;
  created_at?: string;
};

export type RegieRetirementKind = "RECEIPT" | "CASH_RETURN" | "WRITE_OFF";

/**
 * `GET /regie/:id`. Everything below `retirements` is DERIVED SERVER-SIDE and
 * must be rendered as given.
 *
 * `open_balance` in particular is `amount - justified - returned`, the number
 * aging keys off; recomputing it in TSX would put a second implementation of
 * the balance next to the one the ledger actually posts against. Likewise
 * `next` is the server's `NEXT[state]` — the client renders the actions the
 * state machine permits instead of keeping its own copy of the machine.
 */
export type RegieDetail = Regie & {
  retirements?: RegieRetirement[];
  claims?: RegieClaim[];
  amount_xaf?: number;
  is_due_soon?: boolean;
  next?: string[];
};

/** A watchlist row: open, and at or near its own policy window. */
export type RegieWatch = Regie;

/** Body of `POST /regie/:id/retire`. `dossier_id` is required for a RECEIPT
 *  (4731 is `requires_analytic`); the server refines the same rule. */
export type RegieRetireInput = {
  kind: Exclude<RegieRetirementKind, "CASH_RETURN">;
  amount: number;
  dossier_id?: string;
  proof_vault_id?: string;
  memo?: string;
  entity_id?: string;
  entry_date?: string;
};

export const listRegie = (q?: string) =>
  tenant<Regie[]>(`/regie${q ? `?${q}` : ""}`);
export const getRegie = (id: string) => tenant<RegieDetail>(`/regie/${id}`);
export const regieWatchlist = () => tenant<RegieWatch[]>("/regie/watchlist");

/** The caller's OWN open advances. Self-scoped server-side from the session —
 *  it takes no holder argument, deliberately, so it cannot be aimed at someone
 *  else's float. Needs no MOD-49 grant. */
export const myRegie = () => tenant<RegieWatch[]>("/regie/mine");

/**
 * There is no "issue an advance" call (15530): an advance is paid out only by
 * disbursing a payment request marked as a cash advance (BUILD_CONVENTIONS
 * §1.1). Unspent cash comes back to a cash box the holder names, debited at
 * that box's own ledger account (TRX-41).
 */
export const returnRegieCash = (
  id: string,
  body: {
    amount: number;
    /** What reached the account, in its own currency, when it is not the day's rate. */
    account_amount?: number;
    treasury_account_id: string;
    entry_date?: string;
    memo?: string;
  },
) => tenant<RegieDetail>(`/regie/${id}/return-cash`, { method: "POST", body });

/** TRX-43: the advances headline, over every open advance. */
export type RegieKpis = {
  held: number;
  overdue: number;
  overdue_count: number;
  due_this_week: number;
  due_this_week_count: number;
  /** 15570: declarations from holders, waiting for Finance. */
  claims_to_check?: number;
  /** How many advances each total opens: every one, the open ones, those with something to check. */
  total?: number;
  held_count?: number;
  to_check_count?: number;
};
export const regieKpis = () => tenant<RegieKpis>("/regie/kpis");

/** Recording a receipt / returned cash. `edit`, not `approve`: gating
 *  justification harder is what produces aged advances in the first place. */
export const retireRegie = (id: string, body: RegieRetireInput) =>
  tenant<RegieDetail>(`/regie/${id}/retire`, { method: "POST", body });

/** A hold, not a verdict — QUERIED exits both ways (write off, or justify). */
export const queryRegie = (id: string, reason: string) =>
  tenant<Regie>(`/regie/${id}/query`, { method: "POST", body: { reason } });

/** Dr 658 / Cr 581. Only reachable from QUERIED, and may open an approval
 *  chain, so the response can come back pending rather than posted. */
export const writeOffRegie = (
  id: string,
  body: { amount?: number; memo?: string; entity_id?: string; entry_date?: string },
) => tenant<Regie>(`/regie/${id}/write-off`, { method: "POST", body });

/** Reverse an aging reclassification (Dr 581 / Cr 4211) after a late
 *  justification. Advances aged before 10717 have no `aged_entry_id` and the
 *  server refuses rather than posting a second, unlinked entry. */
export const unageRegie = (
  id: string,
  body: { reason?: string; entry_date?: string },
) => tenant<Regie>(`/regie/${id}/unage`, { method: "POST", body });

/* ── My Requests (/payment-requests/mine, /regie/mine) ──────────────────────
 *
 * My Workspace › My Requests (Transact restructure §8, TRX-70 to TRX-73): the
 * person signed in raises and follows their own payment requests, and answers
 * for the cash advances they hold, with no MOD-49 grant. Every call below is
 * self-scoped on the server, which reads the owner from the session: none takes
 * a user id, so none can be aimed at someone else's request.
 */
const MINE = "/payment-requests/mine";

/** The files the person works on, which is what a request of theirs may be for: given to
 *  `<OperationsFilePicker path>`, searched and paged as `/operations` is. */
export const MY_FILES = `${MINE}/files`;
export const myRequestKpis = () =>
  tenant<{
    total: number;
    draft: number;
    to_validate: number;
    to_approve: number;
    to_disburse: number;
    partially_disbursed: number;
    disbursed: number;
    justified: number;
    rejected: number;
    waiting_approval_xaf: number;
    approved_not_paid_xaf: number;
  }>(`${MINE}/kpis`);

/** A cash box a holder may bring money back to. Names only, never a balance. */
export type CashBox = { treasury_account_id: string; label?: string | null; coa_code?: string | null; kind?: string | null; currency?: string | null };

/**
 * One surface's way to the payment request endpoints. Finance's queue and My
 * Requests open the same form, worksheet and justification (the guide's "reuse
 * the request form and lines, do not fork them"); what differs is which routes
 * they call and which steps they may take. `self` is My Requests: the person's
 * own request, submitted or reopened by them and decided by Finance.
 */
export type CashRequestPort = {
  self: boolean;
  create: (body: CashRequestInput) => Promise<CashRequest>;
  gate: (dossierId: string) => Promise<CostingGate>;
  get: (id: string) => Promise<CashRequestDetail>;
  update: (id: string, body: { lines: CashLine[] } & Partial<CashRequestInput>) => Promise<CashRequestDetail>;
  importCosting: (id: string) => Promise<CashRequestDetail>;
  transition: typeof transitionCashRequest;
  acknowledge: (id: string, paymentId: string) => Promise<CashPayment>;
  justify: typeof justifyCashRequest;
  budget: (request: CashRequest) => Promise<CostingBudget | null>;
  /** 15570, My Requests only: file a receipt against the request before
   *  submitting its justification. Finance records justifications directly. */
  uploadReceipt?: (
    id: string,
    file: File,
    ctx: { onProgress?: (percent: number) => void; signal?: AbortSignal },
  ) => Promise<{ doc_id: string }>;
};

export const FINANCE_REQUESTS: CashRequestPort = {
  self: false,
  create: createCashRequest,
  gate: costingGate,
  get: getCashRequest,
  update: updateCashRequest,
  importCosting: importCostingLines,
  transition: transitionCashRequest,
  acknowledge: (id, paymentId) => acknowledgeCashReceipt(id, paymentId),
  justify: justifyCashRequest,
  budget: (r) =>
    r.costing_id ? getCostingBudget(r.costing_id, r.cash_request_id) : Promise.resolve(null),
};

export const MY_REQUESTS: CashRequestPort = {
  self: true,
  create: (body) => tenant<CashRequest>(MINE, { method: "POST", body }),
  gate: (dossierId) => tenant<CostingGate>(`${MINE}/files/${dossierId}/costing`),
  get: (id) => tenant<CashRequestDetail>(`${MINE}/${id}`),
  update: (id, body) => tenant<CashRequestDetail>(`${MINE}/${id}`, { method: "PATCH", body }),
  importCosting: (id) =>
    tenant<CashRequestDetail>(`${MINE}/${id}/import-costing`, { method: "POST", body: {} }),
  transition: (id, to, extra = {}) =>
    tenant<CashRequest>(`${MINE}/${id}/transition`, {
      method: "POST",
      body: { to, entity_id: extra.entity_id, date: extra.date, over_budget_reason: extra.over_budget_reason },
    }),
  acknowledge: (id, paymentId) =>
    tenant<CashPayment>(`${MINE}/${id}/payments/${paymentId}/receipt`, { method: "POST", body: {} }),
  // Submits for Finance to check; posts nothing (15570). Only what each line
  // spent and its receipt: the date and entity are Finance's.
  justify: (id, body) =>
    tenant<CashRequestDetail>(`${MINE}/${id}/justify`, {
      method: "POST",
      body: {
        lines: body.lines.map((l) => ({
          cash_request_line_id: l.cash_request_line_id,
          spent_amount: Number(l.spent_amount || 0),
          proof_vault_id: l.proof_vault_id || null,
        })),
      },
    }),
  uploadReceipt: (id, file, ctx) =>
    uploadFile<{ doc_id: string }>(`/tenant${MINE}/${id}/receipts`, file, {
      onProgress: ctx.onProgress,
      signal: ctx.signal,
    }),
  budget: (r) =>
    r.costing_id ? tenant<CostingBudget | null>(`${MINE}/${r.cash_request_id}/budget`) : Promise.resolve(null),
};

/** The same idea for a cash advance: Finance's register, or the holder's own. */
export type RegiePort = {
  self: boolean;
  get: (id: string) => Promise<RegieDetail>;
  retire: (id: string, body: RegieRetireInput) => Promise<RegieDetail>;
  returnCash: typeof returnRegieCash;
  cashBoxes: () => Promise<CashBox[]>;
  /** File the receipt in the vault; the retirement then names the returned id. */
  uploadProof: (
    id: string,
    file: File,
    fields: { dossier_id?: string },
    ctx: { onProgress?: (percent: number) => void; signal?: AbortSignal },
  ) => Promise<{ doc_id: string }>;
};

export const FINANCE_ADVANCES: RegiePort = {
  self: false,
  get: getRegie,
  retire: retireRegie,
  returnCash: returnRegieCash,
  cashBoxes: async () =>
    (await tenant<CashBox[]>(ALL_ACCOUNTS))
      .filter((b) => b.coa_code)
      // Cash boxes first: that is where returned notes go.
      .sort((x, y) => Number(/CASH/.test(y.kind || "")) - Number(/CASH/.test(x.kind || ""))),
  uploadProof: (_id, file, fields, ctx) =>
    uploadFile<{ doc_id: string }>("/tenant/documents", file, {
      fields: { ...fields, doc_type: "COST_PROOF", original_name: file.name },
      onProgress: ctx.onProgress,
      signal: ctx.signal,
    }),
};

export const MY_ADVANCES: RegiePort = {
  self: true,
  get: (id) => tenant<RegieDetail>(`/regie/mine/${id}`),
  // The holder DECLARES (15570): nothing posts until Finance confirms, so no
  // date or entity of theirs is sent.
  retire: (id, body) =>
    tenant<RegieDetail>(`/regie/mine/${id}/claims`, {
      method: "POST",
      body: { kind: "RECEIPT", amount: body.amount, dossier_id: body.dossier_id, proof_vault_id: body.proof_vault_id, memo: body.memo },
    }),
  returnCash: (id, body) =>
    tenant<RegieDetail>(`/regie/mine/${id}/claims`, {
      method: "POST",
      body: { kind: "CASH_RETURN", amount: body.amount, treasury_account_id: body.treasury_account_id, memo: body.memo },
    }),
  cashBoxes: () => tenant<CashBox[]>("/regie/mine/cash-boxes"),
  uploadProof: (id, file, fields, ctx) =>
    uploadFile<{ doc_id: string }>(`/tenant/regie/mine/${id}/proof`, file, {
      fields,
      onProgress: ctx.onProgress,
      signal: ctx.signal,
    }),
};
