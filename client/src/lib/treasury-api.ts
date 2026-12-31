/**
 * Treasury master (MOD-09) — API types and fetchers for the extended
 * treasury_account + treasury_category + treasury-360 endpoints introduced by
 * the 0519 revamp.
 *
 * The old `TreasuryAccount` in `finance-api.ts` is intentionally kept as a
 * NARROW type ({ treasury_account_id, kind, label, coa_code }) — it feeds the
 * finance-hub cash-position donut and any other consumer that only needs
 * enough to render a row of the donut. This module carries the WIDE row
 * (with all the banking / cash / MoMo identity fields, category join, and
 * derived aggregates from the 360 endpoint) that the /master/treasury-accounts
 * pages render.
 */
import type { CompanyLetter } from "@/lib/finance-api";
import { tenant } from "./api-client";
import type { PendingChange, ChangeDecision } from "./masterdata-api";

/* ─────────────── categories (the user-editable registry) ─────────────── */

export type TreasuryCategory = {
  treasury_category_id: string;
  code: string; // 'BANK' | 'CASH' | 'PETTY_CASH' | 'MTN_MOMO' | 'ORANGE_MONEY' | tenant-added
  label: string;
  legacy_kind: "BANK" | "CASH" | "MOMO";
  coa_parent_code: string;
  requires_custodian: boolean;
  is_bank_identity: boolean;
  is_momo_identity: boolean;
  is_system: boolean;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
};

export const listCategories = () =>
  tenant<TreasuryCategory[]>("/treasury-categories?limit=200");

export const createCategory = (body: {
  code: string;
  label: string;
  legacy_kind: "BANK" | "CASH" | "MOMO";
  coa_parent_code: string;
  requires_custodian?: boolean;
  is_bank_identity?: boolean;
  is_momo_identity?: boolean;
}) =>
  tenant<TreasuryCategory>("/treasury-categories", { method: "POST", body });

/** Rename a custom category (D8). Built-in categories keep their code. */
export const updateCategory = (
  id: string,
  body: Partial<Pick<TreasuryCategory, "label" | "coa_parent_code" | "requires_custodian" | "is_bank_identity" | "is_momo_identity">>,
) =>
  tenant<TreasuryCategory>(`/treasury-categories/${id}`, { method: "PATCH", body });

/** The class 5 heading accounts a category may hang under (TF-06). */
export type CoaParent = { code: string; label_en: string | null; label_fr: string | null };
export const listCategoryParents = () =>
  tenant<CoaParent[]>("/treasury-categories/parents");

export const setCategoryActive = (id: string, active: boolean) =>
  tenant<TreasuryCategory>(`/treasury-categories/${id}/active`, {
    method: "POST",
    body: { active },
  });

/* ─────────────── treasury account (wide, with category join) ─────────────── */

export type TreasuryAccountRich = {
  treasury_account_id: string;
  entity_id: string;
  category_id: string | null;
  kind: "BANK" | "CASH" | "MOMO";
  label: string;
  coa_code: string;
  currency: string;
  is_active: boolean;
  is_primary: boolean;
  is_verified: boolean;
  verified_by: string | null;
  verified_at: string | null;
  /** List only: documents expired or expiring within 60 days. */
  docs_expiring?: number;

  // Banking identity
  bank_name: string | null;
  branch: string | null;
  account_number: string | null;
  iban: string | null;
  swift_bic: string | null;
  routing_code: string | null;
  holder_name: string | null;

  // Opening + statement
  opening_balance: string | number | null;
  opening_date: string | null;
  statement_day: number | null;

  // Cash / petty
  custodian_user_id: string | null;
  location: string | null;
  float_limit: string | number | null;

  // MoMo
  momo_number: string | null;
  momo_till: string | null;
  momo_agent: string | null;
  momo_network: string | null;
  momo_fee_account: string | null;

  // Category join
  category_code?: string | null;
  category_label?: string | null;
  category_requires_custodian?: boolean | null;
  category_is_bank_identity?: boolean | null;
  category_is_momo_identity?: boolean | null;
  category_coa_parent_code?: string | null;

  created_at?: string;
  updated_at?: string;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};

export const listAccounts = (
  params: {
    entity_id?: string;
    category_id?: string;
    kind?: string;
    search?: string;
    is_active?: boolean;
    is_verified?: boolean;
    is_primary?: boolean;
    limit?: number;
    offset?: number;
  } = {},
) => {
  const qs = new URLSearchParams();
  if (params.entity_id) qs.set("entity_id", params.entity_id);
  if (params.category_id) qs.set("category_id", params.category_id);
  if (params.kind) qs.set("kind", params.kind);
  if (params.search) qs.set("search", params.search);
  if (params.is_active !== undefined) qs.set("is_active", String(params.is_active));
  if (params.is_verified !== undefined) qs.set("is_verified", String(params.is_verified));
  if (params.is_primary !== undefined) qs.set("is_primary", String(params.is_primary));
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  if (params.offset !== undefined) qs.set("offset", String(params.offset));
  const s = qs.toString();
  return tenant<TreasuryAccountRich[]>(
    "/treasury-accounts" + (s ? "?" + s : ""),
  );
};

export const getAccount = (id: string) =>
  tenant<TreasuryAccountRich>(`/treasury-accounts/${id}`);

/**
 * Every account at once, for a form that offers those of one company or one
 * kind: as many as the API sends in one answer. Asked with no limit it sends
 * the first 50 of all the companies, and a form then offered none of another's.
 */
export const ALL_ACCOUNTS = "/treasury-accounts?limit=200";

/** The chip counts, over the whole register rather than one page (T-02). */
export type AccountSummary = { total: number; by_category: Record<string, number>; uncategorised: number };
export const accountSummary = () =>
  tenant<AccountSummary>("/treasury-accounts/summary");

/**
 * Transact › Treasury › Accounts, the position board (TRX-61). Read from the
 * ledger exactly as each account's 360 reads its balance; nothing is stored.
 */
export type AccountPosition = {
  treasury_account_id: string;
  label: string;
  kind: "BANK" | "CASH" | "MOMO" | string;
  category_label: string | null;
  coa_code: string | null;
  currency: string;
  bank_name: string | null;
  momo_network: string | null;
  is_primary: boolean;
  float_limit: number | null;
  balance: number;
  /** The overdraft its bank agreed (Financing), 0 without one. */
  overdraft_limit?: number;
  /** The latest approved reconciliation, or a cash box's latest attested count. */
  last_reconciled_on: string | null;
  /** The gap left at that date; null when never reconciled. */
  reconciled_gap: number | null;
  /** Sent from this account and not yet arrived, in its currency (Transfers, MOD-82). */
  in_transit_out?: number;
  /** Sent to this account and not yet arrived, in its currency. */
  in_transit_in?: number;
};
export type Positions = {
  accounts: AccountPosition[];
  /** Cash handed to people as advances, still the company's (581). */
  held_in_advances: number;
  /** Money between two of the company's accounts (585). */
  in_transit: number;
};
export const accountPositions = () => tenant<Positions>("/treasury-accounts/positions");

/**
 * What a governed action answers in LIVE (owner decision D2): Verify, a bank
 * identity change, Set Primary and Deactivate wait for the Treasury chain.
 * `sentForApproval()` in features/masterdata/pending-changes reads it.
 */
export type MaybePending<T> = T & {
  pending?: boolean;
  pending_changes?: { change_request_id: string; change_type: string; summary: string }[];
};

export type CreateAccountBody = {
  entity_id: string;
  category_id: string;
  label: string;
  currency?: string;
  bank_name?: string;
  branch?: string;
  account_number?: string;
  iban?: string;
  swift_bic?: string;
  routing_code?: string;
  holder_name?: string;
  opening_balance?: number;
  opening_date?: string;
  statement_day?: number;
  custodian_user_id?: string;
  location?: string;
  float_limit?: number;
  momo_number?: string;
  momo_till?: string;
  momo_agent?: string;
  momo_network?: string;
  momo_fee_account?: string;
};

export const createAccount = (body: CreateAccountBody) =>
  tenant<TreasuryAccountRich>("/treasury-accounts", { method: "POST", body });

/**
 * PATCH body. Deliberately NOT `Partial<CreateAccountBody>`:
 *
 *   – `entity_id` and `category_id` are absent, because the service refuses
 *     them (the CoA leaf is already minted under the category's parent).
 *   – the optional identity fields accept `null`, because a correction often
 *     means "this field should be empty" — and `undefined` would leave the
 *     wrong value sitting in the row. The server validator marks the same
 *     fields `.nullable()`.
 *   – `opening_balance` and `currency` stay non-nullable: they are numeric /
 *     ISO-code columns with defaults, so they can be corrected but not blanked.
 */
export type UpdateAccountBody = {
  label?: string;
  /** D8: picked once, on an account that has none. */
  category_id?: string;
  /** TF-01: why an opening balance on an account with entries is corrected. */
  opening_balance_reason?: string | null;
  currency?: string;
  bank_name?: string | null;
  branch?: string | null;
  account_number?: string | null;
  iban?: string | null;
  swift_bic?: string | null;
  routing_code?: string | null;
  holder_name?: string | null;
  opening_balance?: number;
  opening_date?: string | null;
  statement_day?: number | null;
  custodian_user_id?: string | null;
  location?: string | null;
  float_limit?: number | null;
  momo_number?: string | null;
  momo_till?: string | null;
  momo_agent?: string | null;
  momo_network?: string | null;
  momo_fee_account?: string | null;
};

export const updateAccount = (id: string, patch: UpdateAccountBody) =>
  tenant<MaybePending<TreasuryAccountRich>>(`/treasury-accounts/${id}`, {
    method: "PATCH",
    body: patch,
  });

/**
 * Activate or deactivate. Deactivating the PRIMARY account names the account
 * that takes over (`replacement_account_id`) or confirms there will be none
 * (`force_clear_primary`): owner decision D1.
 */
export const setAccountActive = (
  id: string,
  active: boolean,
  handover: { replacement_account_id?: string | null; force_clear_primary?: boolean } = {},
) =>
  tenant<MaybePending<TreasuryAccountRich>>(`/treasury-accounts/${id}/active`, {
    method: "POST",
    body: { active, ...handover },
  });

export const setAccountPrimary = (id: string) =>
  tenant<MaybePending<TreasuryAccountRich>>(`/treasury-accounts/${id}/primary`, {
    method: "POST",
  });

export const verifyAccount = (id: string) =>
  tenant<MaybePending<TreasuryAccountRich>>(`/treasury-accounts/${id}/verify`, {
    method: "POST",
  });

/** Decide a pending change from the account's 360 (D2). */
export const decideAccountChange = (
  id: string,
  changeRequestId: string,
  action: "approve" | "reject",
  body: ChangeDecision = {},
) =>
  tenant(`/treasury-accounts/${id}/change-requests/${changeRequestId}/${action}`, {
    method: "POST",
    body,
  });

export const unverifyAccount = (id: string) =>
  tenant<TreasuryAccountRich>(`/treasury-accounts/${id}/unverify`, {
    method: "POST",
  });

/* ─────────────── documents and signatories (PR-03) ─────────────── */

export type TreasuryDocument = {
  document_id: string;
  treasury_account_id: string;
  document_type: "BANK_RIB" | "BANK_MANDATE" | "KYC_DOCUMENT" | "SIGNATURE_CARD" | "ACCOUNT_LETTER" | "OTHER";
  title: string;
  document_number: string | null;
  vault_id: string | null;
  file_name: string | null;
  file_size: number | null;
  mime_type: string | null;
  issue_date: string | null;
  expiry_date: string | null;
  upload_status: "PENDING_UPLOAD" | "COMPLETED" | "FAILED";
  is_verified: boolean;
  verified_by: string | null;
  verified_at: string | null;
  notes: string | null;
  created_at: string;
  /** Where the expiry sits (corporate-entity renewal ladder); null without one. */
  renewal_state?: "OK" | "APPROACHING" | "DUE" | "EXPIRED" | null;
  days_remaining?: number | null;
  /** The letter of ours it is, opened on its own page (SIG-08). */
  letter_id?: string | null;
};

export type TreasurySignatory = {
  signatory_id: string;
  treasury_account_id: string;
  user_id: string | null;
  person_id: string | null;
  full_name: string;
  email: string | null;
  phone: string | null;
  role_title: string | null;
  signatory_type: "PRIMARY" | "JOINT";
  rule_type: "SINGLE_SIGNATURE" | "JOINT_REQUIRED";
  limit_amount: number | null;
  currency: string;
  effective_from: string;
  effective_to: string | null;
  is_active: boolean;
  signature_card_doc_id: string | null;
  notes: string | null;
  created_at: string;
};

export const listDocuments = (accountId: string) =>
  tenant<TreasuryDocument[]>(`/treasury-accounts/${accountId}/documents`);

export const addDocument = (accountId: string, body: Partial<TreasuryDocument>) =>
  tenant<TreasuryDocument>(`/treasury-accounts/${accountId}/documents`, { method: "POST", body });

export const removeDocument = (accountId: string, documentId: string) =>
  tenant<{ deleted: boolean; trashed?: boolean; vault_id?: string | null }>(`/treasury-accounts/${accountId}/documents/${documentId}`, { method: "DELETE" });

export const verifyDocument = (accountId: string, documentId: string) =>
  tenant<TreasuryDocument>(`/treasury-accounts/${accountId}/documents/${documentId}/verify`, { method: "POST" });

/** Link a file already in the vault to a document record (upload first). */
export const attachDocumentScan = (
  accountId: string,
  documentId: string,
  body: { vault_id: string; file_name?: string | null; file_size?: number | null; mime_type?: string | null },
) =>
  tenant<TreasuryDocument>(`/treasury-accounts/${accountId}/documents/${documentId}/scan`, { method: "POST", body });

/**
 * Generate the signatory authorisation letter for the bank (meeting 5) from the
 * account's active signatories. It goes to its approver, and is filed under the
 * account's documents once it is approved.
 */
export const generateAuthorisationLetter = (accountId: string, body: { signed_by?: string | null } = {}) =>
  tenant<CompanyLetter>(`/treasury-accounts/${accountId}/authorisation-letter`, { method: "POST", body });

export const listSignatories = (accountId: string) =>
  tenant<TreasurySignatory[]>(`/treasury-accounts/${accountId}/signatories`);

export const addSignatory = (accountId: string, body: Partial<TreasurySignatory>) =>
  tenant<TreasurySignatory>(`/treasury-accounts/${accountId}/signatories`, { method: "POST", body });

export const updateSignatory = (accountId: string, signatoryId: string, body: Partial<TreasurySignatory>) =>
  tenant<TreasurySignatory>(`/treasury-accounts/${accountId}/signatories/${signatoryId}`, { method: "PATCH", body });

export const removeSignatory = (accountId: string, signatoryId: string) =>
  tenant<{ deleted: boolean }>(`/treasury-accounts/${accountId}/signatories/${signatoryId}`, { method: "DELETE" });

/* ─────────────── 360 dossier ─────────────── */

export type Kpis = {
  opening_balance: number;
  posted_net: number;
  balance: number;
  currency: string;
  debit_total: number;
  credit_total: number;
  mtd: { debit: number; credit: number; net: number };
  ytd: { debit: number; credit: number; net: number };
  unreconciled_count: number | null;
};

export type MovementLine = {
  line_id: string;
  entry_id: string;
  entry_date: string;
  entry_no: number;
  description: string | null;
  journal_code: string;
  source_doc_ref: string | null;
  debit: string | number;
  credit: string | number;
  currency: string;
  dossier_id: string | null;
  status: string;
  corrects_entry_id?: string | null;
  reversed_by_entry_no?: number | null;
  reversed_by_entry_id?: string | null;
  reverses_entry_no?: number | null;
};

export type MonthlyPoint = {
  period_code: string;
  debit: number;
  credit: number;
  net: number;
};

export type ReadinessItem = {
  key: string;
  label: string;
  ok: boolean;
  hint: string | null;
};
export type Readiness = {
  items: ReadinessItem[];
  done: number;
  total: number;
  percent: number;
};

export type Dossier = {
  account: TreasuryAccountRich;
  category: TreasuryCategory | null;
  coa_leaf: {
    code: string;
    parent_code: string;
    label_fr: string;
    label_en: string;
    class: number;
    is_postable: boolean;
    is_active: boolean;
  } | null;
  custodian: {
    user_id: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    is_active: boolean;
  } | null;
  verifier: { user_id: string; full_name: string; email: string | null } | null;
  kpis: Kpis;
  last_debit: {
    amount: string | number;
    entry_date: string;
    description: string | null;
    entry_no: number;
    journal_code: string;
  } | null;
  last_credit: {
    amount: string | number;
    entry_date: string;
    description: string | null;
    entry_no: number;
    journal_code: string;
  } | null;
  monthly_series: MonthlyPoint[];
  recent_lines: MovementLine[];
  documents: TreasuryDocument[];
  /** The letter to the bank that waits for its approver, or was refused last. */
  letters?: CompanyLetter[];
  signatories?: TreasurySignatory[];
  timeline: {
    audit_id: string;
    action: string;
    actor_user_id: string | null;
    actor_name?: string | null;
    actor_email?: string | null;
    before_snapshot: unknown;
    after_snapshot: unknown;
    occurred_at: string;
  }[];
  readiness: Readiness;
  /** What Verify still needs, by the form's labels (TD-02). */
  verify_missing?: string[];
  /** Changes waiting on the Treasury chain (D2). */
  pending_changes?: PendingChange[];
};

export const getDossier = (id: string) =>
  tenant<Dossier>(`/treasury-accounts/${id}/360`);

/* ── The lines behind the 360's movement tiles (GET /:id/lines) ─────────────
 * Validated ledger lines on the account's GL leaf — the rows the Debits,
 * Credits, This month and This year figures are added up from. One page at a
 * time; read with `useListPaged`, passing `side` / `period` as its filters. */
export type TreasuryLineSide = "debit" | "credit";
export type TreasuryLinePeriod = "all" | "mtd" | "ytd";
export const treasuryLinesPath = (id: string) =>
  `/treasury-accounts/${encodeURIComponent(id)}/lines`;
export type TreasuryLine = {
  line_id: string;
  entry_id: string;
  entry_date: string;
  entry_no: number;
  description: string | null;
  source_doc_ref: string | null;
  journal_code: string;
  debit: string | number;
  credit: string | number;
  currency: string;
  dossier_id: string | null;
  dossier_ref: string | null;
};

export const reverseEntry = (accountId: string, entryId: string, reason: string) =>
  tenant<{ reversal_entry_id: string; entry: unknown }>(
    `/treasury-accounts/${encodeURIComponent(accountId)}/reverse-entry`,
    { method: "POST", body: { entry_id: entryId, reason } },
  );
